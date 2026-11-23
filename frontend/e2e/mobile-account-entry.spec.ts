import { expect, type Page, test } from '@playwright/test';

const LOGIN = '/auth/login/mobile/login-mobile';
const REGISTER = '/auth/register/mobile/register-mobile';
const EMAIL = 'mobile-account@carenexus.test';
const PASSWORD = 'MobileTest_123!';

// The mobile route components also render in the browser export. Intercept only the account API so these
// checks exercise the real screens and router without creating accounts or delivering email.
async function accountApi(
  page: Page,
  path: string,
  respond: (body: Record<string, unknown>) => { status?: number; json: unknown },
) {
  await page.route(`**${path}`, route => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = route.request().postDataJSON() ?? {};
    return route.fulfill({ ...respond(body), headers: cors });
  });
}

async function signIn(page: Page) {
  await page.goto(LOGIN);
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

const session = {
  user: { user_id: 42, system_id: 'PAT-00042', name: 'Test Mobile', email: EMAIL, role: 'patient' },
  tokens: {
    accessToken: ['a', Buffer.from(JSON.stringify({ userId: 42 })).toString('base64url'), 'b'].join('.'),
    refreshToken: crypto.randomUUID(),
    expiresIn: 900,
  },
  flags: { mustChangePassword: true },
};

test.use({ viewport: { width: 390, height: 844 } });

test('mobile forgot password opens the shared recovery form', async ({ page }) => {
  await page.goto(LOGIN);
  await page.getByText('Forgot password?', { exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/forgot-password$/);
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
});

test('mobile sign-in offers verification resend for the attempted address', async ({ page }) => {
  await accountApi(page, '/api/auth/login', () => ({
    status: 403, json: { code: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email address before signing in.' },
  }));
  await accountApi(page, '/api/auth/email/resend', body => {
    expect(body).toEqual({ email: EMAIL });
    return { json: { message: 'Check your inbox for a new verification link.' } };
  });
  await signIn(page);
  await page.getByRole('button', { name: 'Resend verification email' }).click();
  await expect(page.getByText('Check your inbox for a new verification link.')).toBeVisible();
});

test('mobile MFA supports recovery codes and honours the next required account step', async ({ page }) => {
  await accountApi(page, '/api/auth/login', () => ({
    json: { user: null, tokens: null, challenge: { type: 'MFA', token: 'fixture-challenge', expiresInSeconds: 300 } },
  }));
  await accountApi(page, '/api/auth/mfa/verify', body => {
    expect(body).toEqual({ challengeToken: 'fixture-challenge', recoveryCode: 'ABCDE-FGHJK' });
    return { json: session };
  });
  await signIn(page);
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code', { exact: true }).fill('abcde-fghjk');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/auth\/change-password$/);
});

test('mobile MFA enrollment displays recovery codes before continuing', async ({ page }) => {
  await accountApi(page, '/api/auth/login', () => ({
    json: { user: null, tokens: null, challenge: { type: 'MFA_SETUP', token: 'fixture-setup', expiresInSeconds: 300 } },
  }));
  await accountApi(page, '/api/auth/mfa/setup/start', body => {
    expect(body).toEqual({ challengeToken: 'fixture-setup' });
    return { json: { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/CareNexus?secret=JBSWY3DPEHPK3PXP' } };
  });
  await accountApi(page, '/api/auth/mfa/setup/confirm', body => {
    expect(body).toEqual({ challengeToken: 'fixture-setup', code: '012345' });
    return { json: { session, recoveryCodes: ['ABCDE-FGHJK'] } };
  });
  await signIn(page);
  await expect(page.getByText('JBSW Y3DP EHPK 3PXP')).toBeVisible();
  await page.getByLabel('Authentication code', { exact: true }).fill('012345');
  await page.getByRole('button', { name: 'Turn on and sign in' }).click();
  await expect(page.getByText('ABCDE-FGHJK', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/auth\/login\/mobile\/login-mobile$/);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/auth\/change-password$/);
});

test('mobile clinician registration sends licence data and the current legal versions', async ({ page }) => {
  await accountApi(page, '/api/legal/current', () => ({
    json: { terms: { version: 'terms-v3' }, privacy: { version: 'privacy-v4' } },
  }));
  await accountApi(page, '/api/auth/register', body => {
    expect(body).toMatchObject({
      email: EMAIL,
      role: 'DOCTOR',
      licenseNo: 'MC-1234',
      specialization: 'General medicine',
      acceptedTermsVersion: 'terms-v3',
      acceptedPrivacyVersion: 'privacy-v4',
    });
    return { status: 201, json: { user: { email: EMAIL }, tokens: null } };
  });
  await page.goto(REGISTER);
  await page.getByRole('radio', { name: 'Doctor' }).click();
  await page.getByLabel('First Name').fill('Test');
  await page.getByLabel('Last Name').fill('Clinician');
  await page.getByLabel('Email Address').fill(EMAIL);
  await page.getByPlaceholder('Phone number').fill('771234567');
  await page.getByLabel('Licence number').fill('MC-1234');
  await page.getByLabel('Specialization').fill('General medicine');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm Password', { exact: true }).fill(PASSWORD);
  await expect(page.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/legal/terms');
  await expect(page.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/legal/privacy');
  await page.getByRole('checkbox', { name: 'I agree to the Terms of Service and Privacy Policy' }).click();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
});

test('an existing session returns to legal acceptance when the server requires a newer version', async ({ page }) => {
  await page.addInitScript(({ user, tokens }) => {
    sessionStorage.setItem('carenexus_user', JSON.stringify(user));
    sessionStorage.setItem('carenexus_access_token', tokens.accessToken);
  }, session);
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path === '/api/users/me/legal') {
      return route.fulfill({
        headers,
        json: { actionRequired: true, accepted: [], pending: [
          { docType: 'TERMS', title: 'Terms of Service', version: '2', effectiveAt: '2026-11-01T00:00:00Z' },
        ] },
      });
    }
    if (path === '/api/legal/documents/terms') {
      return route.fulfill({
        headers, json: { docType: 'TERMS', title: 'Terms of Service', version: '2', contentMd: 'Updated terms.' },
      });
    }
    return route.fulfill({
      status: 403,
      headers,
      json: { code: 'LEGAL_ACCEPTANCE_REQUIRED', message: 'Review the current terms and privacy policy to continue.' },
    });
  });
  await page.goto('/dashboard/patient');
  await expect(page).toHaveURL(/\/auth\/accept-terms$/);
  await expect(page.getByRole('heading', { name: 'Review and accept to continue' })).toBeVisible();
});

test('mobile account deletion handoff returns after web sign-in even when terms are pending', async ({ page }) => {
  await accountApi(page, '/api/auth/login', body => {
    expect(body.email).toBe(EMAIL);
    return { json: {
      ...session,
      user: { ...session.user, role: 'doctor', system_id: 'DOC-00042' },
      flags: { legalActionRequired: true },
    } };
  });
  await accountApi(page, '/api/auth/logout', () => ({ json: {} }));
  await accountApi(page, '/api/users/me/data-export', () => ({ json: [] }));
  await accountApi(page, '/api/users/me/deletion-request', () => ({ json: [] }));

  await page.goto('/legal/account-deletion?role=doctor');
  await expect(page.getByRole('heading', { name: 'Delete your CareNexus account' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request account deletion' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in to manage your account' }).click();
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/legal\/account-deletion\?role=doctor$/);
  await expect(page.getByText(`Signed in as ${EMAIL}.`, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request account deletion' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close account' })).toBeVisible();
  await page.getByRole('button', { name: 'Switch browser account' }).click();
  await expect(page).toHaveURL(/\/auth\/login\/web\/login-web$/);
  await expect(page.getByRole('button', { name: 'Request account deletion' })).toHaveCount(0);
});

test('a handoff does not show actions for a different role already signed in on the web', async ({ page }) => {
  await page.addInitScript(({ user, tokens }) => {
    sessionStorage.setItem('carenexus_user', JSON.stringify(user));
    sessionStorage.setItem('carenexus_access_token', tokens.accessToken);
  }, session);
  let dataRequests = 0;
  await page.route('**/api/users/me/**', route => {
    dataRequests += 1;
    return route.abort();
  });

  await page.goto('/legal/account-deletion?role=proxy');
  await expect(page.getByRole('button', { name: 'Switch browser account' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request account deletion' })).toHaveCount(0);
  expect(dataRequests).toBe(0);
});

test('account deletion handoff returns after a required password change', async ({ page }) => {
  await page.addInitScript(({ user, tokens }) => {
    sessionStorage.setItem('carenexus_user', JSON.stringify(user));
    sessionStorage.setItem('carenexus_access_token', tokens.accessToken);
    sessionStorage.setItem('carenexus_session_flags', JSON.stringify({
      mustChangePassword: true, legalActionRequired: true,
    }));
  }, session);
  await accountApi(page, '/api/users/me/password', () => ({ json: {} }));
  await accountApi(page, '/api/users/me/data-export', () => ({ json: [] }));
  await accountApi(page, '/api/users/me/deletion-request', () => ({ json: [] }));

  await page.goto('/legal/account-deletion?role=patient');
  await page.getByRole('button', { name: 'Change your password to continue' }).click();
  await expect(page).toHaveURL(/\/auth\/change-password$/);
  await page.getByLabel('Current (temporary) password').fill(PASSWORD);
  await page.getByLabel('New password', { exact: true }).fill('FreshMobile_987!');
  await page.getByLabel('Confirm new password').fill('FreshMobile_987!');
  await page.getByRole('button', { name: 'Save password and continue' }).click();
  await expect(page).toHaveURL(/\/legal\/account-deletion\?role=patient$/);
  await expect(page.getByRole('button', { name: 'Request account deletion' })).toBeVisible();
});
