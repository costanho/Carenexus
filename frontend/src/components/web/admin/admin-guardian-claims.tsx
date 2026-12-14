import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';
import {
  ariaLevel, Banner, Button, Card, colors, ErrorView, fontSize, FormActions, FormError, InfoRow, LoadingView,
  PagedList, Screen, SelectField, SidePanel, space, StatusBadge, Tabs, TextField, type SelectOption, type TabItem,
} from '@/components/web/ui';
import { useAction } from '@/hooks/use-action';
import { useAdminGuardianClaim, useAdminGuardianClaims } from '@/hooks/use-admin-guardian-claims';
import { useSectionNav } from '@/hooks/use-section-nav';
import {
  claimCaregiverName, claimPatientName, DEPENDANT_EMAIL_REQUIRED_CODE, ENDED_CLAIM_NOTE, ENDED_MEANWHILE_MESSAGE, GUARDIAN_CLAIM_STATEMENT, GUARDIAN_CLAIM_STATUS_LABEL, needsDependantEmail, verifiedNotice, verifyConfirmText,
  verifyEndedClaimSchema, type VerifyEndedClaimValues,
  GUARDIAN_CLAIM_STATUSES, guardianClaimState, isClaimDecidable, isGuardianClaimStatus, rejectGuardianClaim, rejectGuardianClaimSchema,
  verifyGuardianClaim, type AdminGuardianClaim, type GuardianClaimStatus, type RejectGuardianClaimValues,
} from '@/lib/admin/guardian-claims';
import { formatInstant } from '@/lib/admin/ops-types';
import { applyFieldErrors } from '@/lib/api/form-errors';
import { ROLE_THEME, type SectionProps } from '@/lib/nav/sections';
import { formatDateOnly } from '@/lib/ui/date-only';
import { confirmAction } from '@/lib/ui/dialogs';

// Admin section `guardian-claims` (V72): caregivers who created a dependant and claim to be the parent or legal
// guardian. Until a claim is verified the caregiver sees only the dependant's profile. `?id=<accessId>` (the link of
// the admin notification) opens that claim's panel.

type ClaimsTab = 'queue' | 'all';

const TABS: readonly TabItem<ClaimsTab>[] = [
  { key: 'queue', label: 'Waiting for verification' },
  { key: 'all',   label: 'All claims' },
];

type StatusChoice = GuardianClaimStatus | 'ALL';

const STATUS_OPTIONS: readonly SelectOption<StatusChoice>[] = [
  { value: 'ALL', label: 'All statuses' },
  ...GUARDIAN_CLAIM_STATUSES.map(status => ({ value: status, label: GUARDIAN_CLAIM_STATUS_LABEL[status] })),
];

function parseId(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function relationshipText(claim: AdminGuardianClaim): string {
  return claim.relationship ? claim.relationship.toLowerCase().replace(/_/g, ' ') : 'relationship not given';
}

function ClaimRow({ claim, onOpen }: { claim: AdminGuardianClaim; onOpen: () => void }) {
  const state = guardianClaimState(claim);
  const caregiver = claimCaregiverName(claim);
  const patient = claimPatientName(claim);
  const pending = isClaimDecidable(claim);
  return (
    <Card style={styles.row}>
      <View style={styles.rowHead}>
        <View style={styles.rowTitles}>
          <Text style={styles.rowTitle} accessibilityRole="header" {...ariaLevel(2)}>{`${caregiver} for ${patient}`}</Text>
          <Text style={styles.rowSub}>
            {[relationshipText(claim), claim.caregiverSystemId, claim.patientSystemId].join(' · ')}
          </Text>
        </View>
        <StatusBadge label={state.label} tone={state.tone} />
      </View>
      <Text style={styles.meta}>
        {claim.guardianAttestedAt
          ? `Guardian attestation ${formatInstant(claim.guardianAttestedAt, 'at an unknown time')}`
          : 'No guardian attestation (dependant created with their own sign-in details)'}
      </Text>
      <View style={styles.rowActions}>
        <Button
          label={pending ? 'Review' : 'View details'}
          icon={pending ? 'clipboard-outline' : 'eye-outline'}
          variant={pending ? 'primary' : 'secondary'}
          size="sm"
          onPress={onOpen}
          accessibilityLabel={`${pending ? 'Review' : 'View details of'} the guardian claim of ${caregiver} for ${patient}`}
        />
      </View>
    </Card>
  );
}

function ClaimPanel({ accessId, onClose, onChanged }: {
  accessId:  number;
  onClose:   () => void;
  onChanged: (next: AdminGuardianClaim) => void;
}) {
  const detail = useAdminGuardianClaim(accessId);
  // Set when verifying answers DEPENDANT_EMAIL_REQUIRED: the caregiver's access ended after this panel loaded, so the
  // email field appears at once, before the reloaded claim arrives.
  const [endedMeanwhile, setEndedMeanwhile] = useState(false);
  const claim = detail.data && endedMeanwhile && detail.data.grantActive
    ? { ...detail.data, grantActive: false }
    : detail.data;

  const [notice, setNotice] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const verify = useAction((dependantEmail?: string) => verifyGuardianClaim(accessId, undefined, dependantEmail), {
    errorMessage: 'The claim could not be verified.',
  });
  const emailForm = useForm<VerifyEndedClaimValues>({
    resolver: zodResolver(verifyEndedClaimSchema),
    defaultValues: { dependantEmail: '' },
  });
  const reject = useAction((reason: string) => rejectGuardianClaim(accessId, reason), {
    errorMessage: 'The claim could not be rejected.',
  });
  const { control, handleSubmit, setError, reset } = useForm<RejectGuardianClaimValues>({
    resolver: zodResolver(rejectGuardianClaimSchema),
    defaultValues: { reason: '' },
  });
  const busy = verify.pending || reject.pending;

  const applied = (next: AdminGuardianClaim, message: string) => {
    detail.setData(next);
    onChanged(next);
    setRejecting(false);
    setFormError(null);
    reset({ reason: '' });
    setNotice(message);
  };

  const verifyWith = async (dependantEmail?: string) => {
    if (!claim) return;
    const confirmed = await confirmAction(
      `Verify ${claimCaregiverName(claim)} as guardian of ${claimPatientName(claim)}?`,
      verifyConfirmText(claim, dependantEmail),
      'Verify guardian',
    );
    if (!confirmed) return;
    setNotice(null);
    const result = await verify.run(dependantEmail);
    if (result.ok) {
      emailForm.reset({ dependantEmail: '' });
      applied(result.data, verifiedNotice(claim, dependantEmail));
    } else if (result.error) {
      if (result.error.code === DEPENDANT_EMAIL_REQUIRED_CODE) {
        setEndedMeanwhile(true);
        verify.reset();
        emailForm.setError('dependantEmail', { message: ENDED_MEANWHILE_MESSAGE });
        detail.refetch();
        return;
      }
      if (dependantEmail) applyFieldErrors(result.error, emailForm.setError, ['dependantEmail']);
      if (result.error.status === 404 || (result.error.status === 409 && !dependantEmail)) detail.refetch();
    }
  };
  // An ended claim of a dependant with a password: the link goes only to the address the administrator enters.
  const onVerify = claim && needsDependantEmail(claim)
    ? emailForm.handleSubmit(({ dependantEmail }) => verifyWith(dependantEmail.trim().toLowerCase()))
    : () => verifyWith();

  const onReject = handleSubmit(async ({ reason }) => {
    setFormError(null);
    setNotice(null);
    const result = await reject.run(reason.trim());
    if (result.ok) {
      applied(result.data, 'The claim was rejected and the caregiver\'s access ended. They were told, with your reason.');
    } else if (result.error) {
      setFormError(applyFieldErrors(result.error, setError, ['reason']));
      if (result.error.status === 409 || result.error.status === 404) {
        setRejecting(false);
        detail.refetch();
      }
    }
  });

  const cancelReject = () => {
    setRejecting(false);
    setFormError(null);
    reject.reset();
    reset({ reason: '' });
  };

  let body;
  if (detail.loading) {
    body = <LoadingView label="Loading the claim…" />;
  } else if (!claim) {
    body = <ErrorView message={detail.error ?? 'The guardian claim could not be loaded.'} onRetry={detail.refetch} />;
  } else {
    const state = guardianClaimState(claim);
    const pending = isClaimDecidable(claim);
    body = (
      <>
        {notice ? <Banner tone="success" text={notice} onDismiss={() => setNotice(null)} /> : null}
        {verify.error ? <Banner tone="danger" text={verify.error} onDismiss={verify.reset} /> : null}
        {!rejecting && formError ? <Banner tone="danger" text={formError} onDismiss={() => setFormError(null)} /> : null}
        {detail.error ? <Banner tone="danger" text={detail.error} action={{ label: 'Retry', onPress: detail.refetch }} /> : null}

        <StatusBadge label={state.label} tone={state.tone} />
        <View>
          <Text style={styles.groupTitle} accessibilityRole="header" {...ariaLevel(3)}>Caregiver</Text>
          <InfoRow label="Name" value={claimCaregiverName(claim)} />
          <InfoRow label="Account ID" value={claim.caregiverSystemId} />
          <InfoRow label="Email" value={claim.caregiverEmail} emptyText="None on file" />
          <InfoRow label="Phone" value={claim.caregiverPhone} emptyText="None on file" />
          <InfoRow label="Relationship" value={claim.relationship ? relationshipText(claim) : null} emptyText="Not given" />
          <InfoRow
            label="Guardian attestation"
            value={claim.guardianAttestedAt ? formatInstant(claim.guardianAttestedAt) : null}
            emptyText="None (dependant created with their own sign-in details)"
          />
        </View>
        <View>
          <Text style={styles.groupTitle} accessibilityRole="header" {...ariaLevel(3)}>Dependant</Text>
          <InfoRow label="Name" value={claimPatientName(claim)} />
          <InfoRow label="Patient ID" value={claim.patientSystemId} />
          <InfoRow label="Date of birth" value={formatDateOnly(claim.patientDateOfBirth, undefined, '')} emptyText="Not given" />
          <InfoRow label="Gender" value={claim.patientGender} emptyText="Not given" />
          <InfoRow label="Account" value={claim.managed ? 'Managed by the caregiver (no password)' : 'Has their own sign-in details'} />
        </View>
        <View>
          <Text style={styles.groupTitle} accessibilityRole="header" {...ariaLevel(3)}>Access</Text>
          <InfoRow label="Access chosen" value={claim.accessLevel} emptyText="Not set" />
          <InfoRow label="Grant" value={claim.grantActive ? 'Active' : 'Ended'} />
          {claim.decidedAt ? <InfoRow label="Decided" value={formatInstant(claim.decidedAt)} /> : null}
          {claim.decidedAt ? (
            <InfoRow label="Decided by" value={claim.decidedBySystemId} emptyText="Marked verified when guardian checks began" />
          ) : null}
          {claim.decisionReason ? (
            <InfoRow label={claim.status === 'REJECTED' ? 'Reason for rejection' : 'Note'} value={claim.decisionReason} />
          ) : null}
        </View>

        {pending ? (
          <View style={styles.decision}>
            <Text style={styles.decisionTitle} accessibilityRole="header" {...ariaLevel(3)}>Decision</Text>
            <Banner tone="warning" text={GUARDIAN_CLAIM_STATEMENT} />
            {!claim.grantActive ? <Banner tone="info" text={ENDED_CLAIM_NOTE} /> : null}
            {!rejecting && needsDependantEmail(claim) ? (
              <TextField
                control={emailForm.control}
                name="dependantEmail"
                label="Dependant's own email address"
                required
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                maxLength={255}
                hint={claim.patientEmail
                  ? `The caregiver entered ${claim.patientEmail}. Confirm the dependant's own address with them; the link to set their password goes only here.`
                  : 'Confirm the address with the dependant. The link to set their password goes only here.'}
                disabled={verify.pending}
              />
            ) : null}
            {rejecting ? (
              <View style={styles.form}>
                <FormError message={formError} />
                <TextField
                  control={control}
                  name="reason"
                  label="Reason for rejecting"
                  required
                  multiline
                  rows={4}
                  maxLength={500}
                  showCount
                  hint="The caregiver sees this reason. Their access to the dependant ends."
                  disabled={reject.pending}
                />
                <FormActions
                  submitLabel="Reject claim"
                  destructive
                  onSubmit={() => { void onReject(); }}
                  onCancel={cancelReject}
                  cancelLabel="Back"
                  submitting={reject.pending}
                />
              </View>
            ) : (
              <View style={styles.rowActions}>
                <Button
                  label="Verify guardian" icon="checkmark-circle-outline" variant="primary"
                  onPress={() => { void onVerify(); }} loading={verify.pending}
                />
                <Button
                  label="Reject" icon="close-circle-outline" variant="secondary"
                  onPress={() => { verify.reset(); setFormError(null); setRejecting(true); }} disabled={busy}
                />
              </View>
            )}
          </View>
        ) : null}
      </>
    );
  }

  return (
    <SidePanel
      open
      title={`Guardian claim #${accessId}`}
      onClose={onClose}
      dismissOnBackdrop={!rejecting}
      busy={busy}
    >
      {body}
    </SidePanel>
  );
}

export default function AdminGuardianClaims({ theme, params }: Partial<SectionProps>) {
  const nav = useSectionNav();
  const look = theme ?? ROLE_THEME.admin;
  const urlParams = params ?? nav.params;

  const tab: ClaimsTab = urlParams.tab === 'all' ? 'all' : 'queue';
  const status: GuardianClaimStatus | undefined = tab === 'queue'
    ? 'PENDING_VERIFICATION'
    : isGuardianClaimStatus(urlParams.status) ? urlParams.status : undefined;
  const list = useAdminGuardianClaims(status);
  const openId = parseId(urlParams.id);

  const onChanged = (next: AdminGuardianClaim) => {
    list.setItems(prev => prev.map(c => (c.accessId === next.accessId ? next : c)));
    if (status && next.status !== status) list.refetch();
  };

  const filtered = tab === 'all' && !!status;

  return (
    <Screen
      title="Guardian verification"
      subtitle="Caregivers who added a dependant and say they are the parent or legal guardian. They see only the dependant's profile until you verify the claim."
      theme={look}
    >
      <Tabs<ClaimsTab>
        tabs={TABS}
        active={tab}
        label="Guardian claim views"
        onChange={next => nav.setParams({ tab: next === 'all' ? 'all' : undefined, status: undefined })}
      />

      <PagedList
        state={list}
        label={tab === 'queue' ? 'Guardian claims waiting for verification' : 'Guardian claims'}
        keyOf={c => c.accessId}
        header={tab === 'all' ? (
          <View style={styles.filters}>
            <View style={styles.filter}>
              <SelectField<StatusChoice>
                label="Status"
                value={status ?? 'ALL'}
                options={STATUS_OPTIONS}
                onChange={value => nav.setParams({ status: value === 'ALL' ? undefined : value })}
              />
            </View>
          </View>
        ) : null}
        renderItem={claim => (
          <ClaimRow claim={claim} onOpen={() => nav.setParams({ id: claim.accessId })} />
        )}
        empty={tab === 'queue'
          ? {
              icon: 'checkmark-done-outline',
              title: 'No guardian claims are waiting',
              sub: 'New claims appear here and in your notifications.',
            }
          : filtered
            ? { icon: 'search-outline', title: 'No claims match', sub: 'Change the status filter.' }
            : { icon: 'file-tray-outline', title: 'No guardian claims yet', sub: 'Claims are listed here once caregivers add dependants.' }}
      />

      {openId != null ? (
        <ClaimPanel
          key={openId}
          accessId={openId}
          onClose={() => nav.setParams({ id: undefined })}
          onChanged={onChanged}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: space.md },
  filter:  { flexGrow: 1, flexShrink: 1, flexBasis: 200, minWidth: 0, maxWidth: 320 },

  row:        { gap: space.sm },
  rowHead:    { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.sm },
  rowTitles:  { flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0, gap: 2 },
  rowTitle:   { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  rowSub:     { fontSize: fontSize.sm, color: colors.textMuted, lineHeight: 19 },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  meta:       { fontSize: fontSize.sm, color: colors.textMuted },

  groupTitle:    { fontSize: fontSize.md, fontWeight: '700', color: colors.text, marginBottom: space.xs },
  decision:      { gap: space.md, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.md },
  decisionTitle: { fontSize: fontSize.lg, fontWeight: '700', color: colors.text },
  form:          { gap: space.md },
});
