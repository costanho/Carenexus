import type { Role } from '@/lib/auth/auth.types';
import { parseActionUrl } from './action-url';

interface NativeDestination {
  section: string;
  patientSystemId?: string;
}

// The server uses web section names. Native notifications can only open screens the role shell actually renders.
const SECTIONS: Record<Role, Partial<Record<string, string>>> = {
  patient: {
    'my-appointments': 'appointments',
    'consultation-history': 'consultation-history',
    'prescriptions': 'prescriptions',
    'lab-results': 'lab-results',
    'imaging-results': 'imaging-results',
    'medical-records': 'records',
    'my-proxies': 'caregiver-access',
  },
  doctor: {
    appointments: 'appointments',
    consultations: 'consultations',
    prescriptions: 'prescriptions',
    labs: 'labs',
    'medical-records': 'medical-records',
    patients: 'patients',
  },
  proxy: {
    appointments: 'schedule',
    medications: 'medications',
    'health-summary': 'health-summary',
    'care-plans': 'care-plans',
  },
};

export function nativeNotificationTarget(url: string | null | undefined, role: Role): NativeDestination | null {
  // In-app notification actions are relative and must never launch an external origin.
  if (typeof url !== 'string' || !url.startsWith('/dashboard/')) return null;
  const action = parseActionUrl(url);
  if (!action?.section || action.role !== role) return null;

  const { tab, patient } = action.params;
  // Every clinical caregiver notification must identify its own patient. Otherwise keep it informational.
  if (role === 'proxy' && (!patient || !/^PAT-\d{5,16}$/.test(patient))) return null;
  if (role !== 'proxy' && patient) return null;
  if (role === 'proxy' && action.section === 'documents-results') {
    if (tab === 'labs') return { section: 'documents', patientSystemId: patient };
    if (tab === 'records') return { section: 'medical-records', patientSystemId: patient };
    return null;
  }
  // A web-only tab (such as record corrections or dose logging) is informational on native.
  if (tab) return null;
  const sections = SECTIONS[role];
  if (!Object.prototype.hasOwnProperty.call(sections, action.section)) return null;
  const section = sections[action.section];
  if (!section) return null;
  return patient ? { section, patientSystemId: patient } : { section };
}
