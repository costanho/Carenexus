import { expect, test } from '@playwright/test';
import { loginAdmin, registerAccount } from './support/accounts';
import { Api } from './support/api';
import { ADMIN, runTag } from './support/env';
import { type MonitoredPage, signedInPage } from './support/smoke';
import { apiLogin, openAt, uniqueSurname } from './flows/clinical-helpers';

// Flow: guardian verification (V72).
// A caregiver who adds a dependant claims to be the parent or legal guardian. Until an administrator verifies the
// claim the caregiver sees only the dependant's profile: records are refused and the profile says why. The
// administrator finds the claim under Guardian verification, verifies one claim on the web and the caregiver gets
// the access they chose; the administrator rejects a second claim with a reason and the caregiver's access ends.
//
// Tables written (for scripts/dev-reset-e2e-data.sh): users and patients (two managed dependants named "e2e…"),
// dependent_access (their grants), consent_records (GRANTED, GUARDIAN_VERIFIED, GUARDIAN_REJECTED), notifications
// and outbound_messages (admin queue notices and caregiver decisions), idempotency_keys, audit_log.

test.describe('flow: guardian verification', () => {
  test.describe.configure({ mode: 'serial' });

  const tag = runTag();
  const reason = `${tag} no proof of guardianship was provided.`;
  const pages: MonitoredPage[] = [];
  let carer: Awaited<ReturnType<typeof registerAccount>>;
  let capi: Api;
  let admin: Api;
  let verified: { accessId: number; patientSystemId: string; name: string };
  let rejected: { accessId: number; patientSystemId: string; name: string };

  async function addDependant(firstName: string): Promise<{ accessId: number; patientSystemId: string; name: string }> {
    const lastName = uniqueSurname('Ward');
    const dep = await capi.ok(capi.post<any>('/api/caregiver/dependents', {
      firstName: `${tag} ${firstName}`, lastName,
      relationship: 'Mother', accessLevel: 'FULL_ACCESS', guardianAttested: true,
      dateOfBirth: '2018-04-02', gender: 'FEMALE', bloodType: 'O+',
    }), `add dependant ${firstName}`);
    expect(dep.guardianVerificationStatus, 'a new dependant waits for guardian verification').toBe('PENDING_VERIFICATION');
    expect(dep.patientBloodType, 'health details hidden while pending').toBeNull();
    return { accessId: dep.accessId, patientSystemId: dep.patientSystemId, name: `${tag} ${firstName} ${lastName}` };
  }

  async function recordsStatus(patientSystemId: string): Promise<number> {
    const r = await capi.get(`/api/medical-records?patientSystemId=${encodeURIComponent(patientSystemId)}&page=0&size=1`);
    return r.status;
  }

  test.beforeAll(async () => {
    carer = await registerAccount({ role: 'proxy', lastName: uniqueSurname('Guardian') });
    capi = await apiLogin(carer);
    admin = await loginAdmin();
    verified = await addDependant('Verified');
    rejected = await addDependant('Rejected');
  });
  test.afterAll(async () => {
    for (const p of pages) await p.context.close().catch(() => {});
    await capi?.dispose();
    await admin?.dispose();
  });

  test('pending: the caregiver sees only the profile, and the profile says why', async ({ browser }) => {
    expect(await recordsStatus(verified.patientSystemId), 'records refused while pending').toBe(403);
    const profile = await capi.get<any>(`/api/profile/user/${encodeURIComponent(verified.patientSystemId)}`);
    expect(profile.status, 'the profile stays visible while pending').toBe(200);

    const cg = await signedInPage(browser, carer);
    pages.push(cg);
    await openAt(cg.page, 'proxy', 'patient-profile', 'Patient Profile', { patient: verified.patientSystemId });
    await expect(cg.page.getByText(/^Waiting for guardian verification\. CareNexus is checking that you are /)).toBeVisible();
    cg.monitor.expectClean('pending profile');
  });

  test('admin verifies one claim on the web; the caregiver gets the access they chose', async ({ browser }) => {
    const queue = await admin.ok(admin.get<any>('/api/admin/guardian-claims?status=PENDING_VERIFICATION&page=0&size=100'), 'queue');
    const ids = (queue.content as any[]).map(c => c.accessId);
    expect(ids, 'both claims are in the queue').toEqual(expect.arrayContaining([verified.accessId, rejected.accessId]));

    const ad = await signedInPage(browser, ADMIN);
    pages.push(ad);
    const { page } = ad;
    await openAt(page, 'admin', 'guardian-claims', 'Guardian verification', { id: verified.accessId });
    const panel = page.getByRole('dialog', { name: `Guardian claim #${verified.accessId}` });
    await expect(panel.getByText(carer.systemId, { exact: true })).toBeVisible();
    await expect(panel.getByText(verified.patientSystemId, { exact: true })).toBeVisible();
    const done = page.waitForResponse(r => r.url().endsWith(`/api/admin/guardian-claims/${verified.accessId}/verify`));
    await panel.getByRole('button', { name: 'Verify guardian', exact: true }).click();
    // The confirmation is a browser dialog on web; signedInPage accepts it.
    expect((await done).status(), 'verify').toBe(200);
    await expect(panel.getByText(/^The claim was verified\./)).toBeVisible();
    ad.monitor.expectClean('verify claim');

    expect(await recordsStatus(verified.patientSystemId), 'records shared once verified').toBe(200);
    const deps = await capi.ok(capi.get<any[]>('/api/caregiver/dependents'), 'dependents');
    const dep = deps.find(d => d.accessId === verified.accessId);
    expect(dep.guardianVerificationStatus).toBe('VERIFIED');
    expect(dep.patientBloodType, 'health details shown once verified').toBe('O+');
  });

  test('admin rejects the other claim with a reason; the caregiver loses access', async ({ browser }) => {
    const ad = await signedInPage(browser, ADMIN);
    pages.push(ad);
    const { page } = ad;
    await openAt(page, 'admin', 'guardian-claims', 'Guardian verification', { id: rejected.accessId });
    const panel = page.getByRole('dialog', { name: `Guardian claim #${rejected.accessId}` });
    await panel.getByRole('button', { name: 'Reject', exact: true }).click();
    await panel.getByLabel('Reason for rejecting').fill(reason);
    const done = page.waitForResponse(r => r.url().endsWith(`/api/admin/guardian-claims/${rejected.accessId}/reject`));
    await panel.getByRole('button', { name: 'Reject claim', exact: true }).click();
    expect((await done).status(), 'reject').toBe(200);
    await expect(panel.getByText(reason, { exact: true })).toBeVisible();
    ad.monitor.expectClean('reject claim');

    expect(await recordsStatus(rejected.patientSystemId), 'records still refused').toBe(403);
    const deps = await capi.ok(capi.get<any[]>('/api/caregiver/dependents'), 'dependents');
    expect(deps.some(d => d.accessId === rejected.accessId), 'the rejected grant is no longer listed').toBe(false);

    const claim = await admin.ok(admin.get<any>(`/api/admin/guardian-claims/${rejected.accessId}`), 'claim');
    expect(claim.status).toBe('REJECTED');
    expect(claim.grantActive).toBe(false);
    expect(claim.decisionReason).toBe(reason);
  });
});
