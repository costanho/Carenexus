import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button, UiThemeProvider } from '@/components/web/ui';
import { EmptyState, ErrorState } from '@/components/web/proxy/patient/proxy-states';
import { type CaregiverDependent } from '@/hooks/use-caregiver-dependents';
import { usePatientGrants, usePatientThread } from './patient/use-patient-access';
import { effectivePermissions } from '@/lib/caregiver/permissions';
import { DependentPicker } from './patient/patient-proxy-mobile-shared';
import { ProxyWebAction } from './patient/proxy-web-action';
import { MobileMessagingProvider } from '../messages/messaging-actions';
import { PatientProxyBottomNavbar } from './patient/patient-bottom-navbar';
import { PatientProxyMainDashboardMobile } from './patient/patient-proxy-main-dashboard';
import { PatientProxyTopNavMobile } from './patient/patient-proxy-topnav';
import { BarInsets } from '../layout/bar-insets';

const MobileAddDependent  = lazy(() => import('./patient/patient-proxy-mobile-add-dependent'));
const MobilePatientProfile = lazy(() => import('./patient/patient-proxy-mobile-profile'));
const MobileAppointments   = lazy(() => import('./patient/patient-proxy-mobile-appointments'));
const MobileMedications    = lazy(() => import('./patient/patient-proxy-mobile-medications'));
const MobileDocuments      = lazy(() => import('./patient/patient-proxy-mobile-documents'));
const MobileMedicalRecords = lazy(() => import('./patient/patient-proxy-mobile-medical-records'));
const MobileHealthSummary  = lazy(() => import('./patient/patient-proxy-mobile-health-summary'));
const MobileCarePlans      = lazy(() => import('./patient/patient-proxy-mobile-care-plans'));
const MobileSettings       = lazy(() => import('./patient/patient-proxy-mobile-settings'));
const MobileMessagesScreen = lazy(() =>
  import('../messages/mobile-messages-screen').then(m => ({ default: m.MobileMessagesScreen })));
const MobileNotificationsScreen = lazy(() =>
  import('../notifications/mobile-notifications-screen').then(m => ({ default: m.MobileNotificationsScreen })));

const PROXY_THEME = { accent: '#7C3AED', accentBg: '#F5F3FF' };
/** Full-screen sections with their own header (no top navbar above them). */
const FULL_SCREEN = new Set(['messages', 'notifications']);

function Loader() {
  return (
    <View style={styles.loader}>
      <ActivityIndicator size="large" color="#7C3AED" />
    </View>
  );
}

function PatientMessaging({ children, onOpenThread, onOpenMessages }: {
  children: React.ReactNode;
  onOpenThread: (threadId: number) => void;
  onOpenMessages: () => void;
}) {
  const openThread = usePatientThread(onOpenThread);
  return (
    <MobileMessagingProvider role="CAREGIVER" onOpenThread={openThread} onOpenMessages={onOpenMessages}>
      {children}
    </MobileMessagingProvider>
  );
}

export function PatientProxyDashboardMobile() {
  const [activeKey, setActiveKey] = useState('dashboard');
  // Keep the requested id, not a copy of a grant. Never silently switch away from a revoked grant.
  const [requestedId, setPatientId] = useState<string | null>(null);
  const [initialId, setInitialId] = useState<string | null>(null);
  const patientId = requestedId ?? initialId;
  const [fromProfile, setFromProfile] = useState(false);
  const [openThreadId, setOpenThreadId] = useState<number | null>(null);
  const patientScreen = !FULL_SCREEN.has(activeKey) && activeKey !== 'profile' && activeKey !== 'add-dependent';
  const grants = usePatientGrants(activeKey, requestedId, patientScreen);
  const { people } = grants;
  const selected = people.find(d => d.patientSystemId === patientId);
  const first = people[0]?.patientSystemId;
  useEffect(() => {
    if (patientId === null && first) setInitialId(first);
  }, [patientId, first]);

  function navigate(section: string, target?: string) {
    if (target) setPatientId(target);
    setFromProfile(false);
    setActiveKey(section);
  }

  const openThread = useCallback((threadId: number) => {
    setFromProfile(false);
    setOpenThreadId(threadId);
    setActiveKey('messages');
  }, []);
  const clearOpenThread = useCallback(() => setOpenThreadId(null), []);
  const openMessages = useCallback(() => { setFromProfile(false); setActiveKey('messages'); }, []);

  const backTo = fromProfile ? 'patient-profile' : 'dashboard';
  useEffect(() => {
    if (activeKey === 'dashboard' || activeKey === 'add-dependent') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setFromProfile(false);
      setActiveKey(backTo);
      return true;
    });
    return () => sub.remove();
  }, [activeKey, backTo]);

  function patientContent(dependent: CaregiverDependent) {
    const onBack = () => navigate(backTo);
    switch (activeKey) {
      case 'patient-profile':
        return (
          <MobilePatientProfile
            dependent={dependent}
            onBack={() => navigate('dashboard')}
            onOpenRecord={key => { setFromProfile(true); setActiveKey(key); }}
            onDependentChange={updated => {
              grants.setData(rows => rows?.map(row => row.accessId === updated.accessId ? updated : row) ?? null);
              grants.refetch();
            }}
          />
        );
      case 'schedule':
        return <MobileAppointments dependent={dependent} onBack={fromProfile ? onBack : undefined} />;
      case 'medications':
        return <MobileMedications patientSystemId={dependent.patientSystemId} onBack={onBack} />;
      case 'documents':
        return <MobileDocuments patientSystemId={dependent.patientSystemId} onBack={onBack} />;
      case 'medical-records':
        return <MobileMedicalRecords patientSystemId={dependent.patientSystemId} onBack={onBack} />;
      case 'health-summary':
        return <MobileHealthSummary dependent={dependent} onBack={onBack} />;
      case 'care-plans':
        return <MobileCarePlans dependent={dependent} onBack={onBack} />;
      default:
        return <PatientProxyMainDashboardMobile dependent={dependent} onNavigate={navigate} />;
    }
  }

  function renderContent() {
    if (activeKey === 'messages') {
      return (
        <Suspense fallback={<Loader />}>
          <MobileMessagesScreen mode="CAREGIVER" theme={PROXY_THEME} openThreadId={openThreadId} onOpenThreadHandled={clearOpenThread} />
        </Suspense>
      );
    }
    if (activeKey === 'notifications') {
      return (
        <Suspense fallback={<Loader />}>
          <MobileNotificationsScreen
            theme={PROXY_THEME}
            role="proxy"
            onOpenThread={openThread}
            onOpenSection={navigate}
          />
        </Suspense>
      );
    }
    if (activeKey === 'add-dependent') {
      return (
        <Suspense fallback={<Loader />}>
          <MobileAddDependent
            onDone={id => navigate('dashboard', id)}
            onCancel={() => navigate('dashboard')}
          />
        </Suspense>
      );
    }
    if (activeKey === 'profile') {
      return (
        <Suspense fallback={<Loader />}>
          <MobileSettings onNavigate={navigate} onSelectPatient={dep => navigate('patient-profile', dep.patientSystemId)} />
        </Suspense>
      );
    }
    if (grants.loading || (!grants.error && !patientId && first)) return <Loader />;
    if (grants.error) {
      return <ErrorState message="Could not check your caregiver access." onRetry={grants.refetch} />;
    }
    if (!people.length) {
      return (
        <View style={styles.empty}>
          <EmptyState compact icon="people-outline" title={patientId ? 'This patient is no longer linked' : 'No patients linked yet'} />
          <Button label="Add a loved one" icon="add" onPress={() => navigate('add-dependent')} fullWidth />
          <ProxyWebAction destination="requests" label="Request caregiver access on the web" />
        </View>
      );
    }

    // A switch or change of permissions starts a fresh tree, including drafts and in-flight clinical reads.
    return (
      <>
        <DependentPicker dependents={people} value={patientId} onChange={setPatientId} />
        {selected ? (
          <Suspense key={`${selected.patientSystemId}:${selected.accessId}:${JSON.stringify(effectivePermissions(selected))}`} fallback={<Loader />}>
            <PatientMessaging onOpenThread={openThread} onOpenMessages={openMessages}>
              {patientContent(selected)}
            </PatientMessaging>
          </Suspense>
        ) : (
          <EmptyState icon="lock-closed-outline" title="This patient is unavailable" sub="Choose another patient above." />
        )}
      </>
    );
  }

  return (
    <SafeAreaProvider>
      <View style={styles.container}>
        {!FULL_SCREEN.has(activeKey) && <PatientProxyTopNavMobile onOpenNotifications={() => navigate('notifications')} />}
        <BarInsets topBar={!FULL_SCREEN.has(activeKey)}><UiThemeProvider role="proxy">{renderContent()}</UiThemeProvider></BarInsets>
        <PatientProxyBottomNavbar activeKey={activeKey} onNavigate={navigate} />
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  empty:     { padding: 16, gap: 12 },
  loader:    { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
