import { type Href, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { AccountPage, PageText, SIGN_IN_ROUTE, useAccountSession } from '@/app/auth/forgot-password/web/forgot-password-web';
import { PrivacyDataCard } from '@/components/web/account';
import { Banner, Button, LoadingView } from '@/components/web/ui';
import { logout } from '@/lib/auth/auth.service';
import { CHANGE_PASSWORD_ROUTE } from '@/lib/auth/auth.types';
import { accountDeletionHref, accountDeletionRole, rememberReturnTo } from '@/lib/nav/return-to';

export default function AccountDeletionPage() {
  const router = useRouter();
  const session = useAccountSession();
  const { role } = useLocalSearchParams<{ role?: string }>();
  const requestedRole = accountDeletionRole(role ?? (
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('role')
  ));
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');

  function continueTo(path: string) {
    rememberReturnTo(accountDeletionHref(requestedRole));
    router.replace(path as Href);
  }

  async function switchAccount() {
    setSwitching(true);
    setError('');
    try {
      await logout();
      continueTo(SIGN_IN_ROUTE);
    } catch {
      setError('Could not switch accounts. Please try again.');
      setSwitching(false);
    }
  }

  const user = session.status === 'signed-in' ? session.user : null;
  const wrongRole = user && requestedRole && user.role !== requestedRole;

  return (
    <AccountPage
      title="Account deletion"
      heading="Delete your CareNexus account"
      role={user?.role}
      intro="Request account deletion, download your data or close your account."
      icon="shield-checkmark-outline"
      wide
    >
      {session.status === 'checking' ? <LoadingView compact /> : null}
      {session.status === 'signed-out' ? (
        <>
          <PageText>Sign in with the CareNexus account you want to manage. You can complete the request here in your browser.</PageText>
          <Button label="Sign in to manage your account" onPress={() => continueTo(SIGN_IN_ROUTE)} />
        </>
      ) : null}
      {user ? (
        <>
          <PageText>{wrongRole
            ? 'This browser is signed in with a different CareNexus role. Switch to the account you use in the app.'
            : `Signed in as ${user.email || user.name}.`}</PageText>
          {error ? <Banner tone="danger" text={error} /> : null}
          <Button label="Switch browser account" variant="secondary" loading={switching} onPress={() => { void switchAccount(); }} />
        </>
      ) : null}
      {session.status === 'signed-in' && !wrongRole && session.flags.mustChangePassword ? (
        <Button label="Change your password to continue" onPress={() => continueTo(CHANGE_PASSWORD_ROUTE)} />
      ) : null}
      {session.status === 'signed-in' && !wrongRole && !session.flags.mustChangePassword ? (
        <PrivacyDataCard role={session.user.role} />
      ) : null}
    </AccountPage>
  );
}
