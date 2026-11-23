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
  },
};

export function nativeNotificationTarget(url: string | null | undefined, role: Role): NativeDestination | null {
  // In-app notification actions are relative and must never launch an external origin.
  if (typeof url !== 'string' || !url.startsWith('/dashboard/')) return null;
  const action = parseActionUrl(url);
  if (!action?.section || action.role !== role) return null;

  const { tab, patient } = action.params;
  const nativeLabs = role === 'proxy' && action.section === 'documents-results' && tab === 'labs';
  // A web-only tab (such as record corrections or dose logging) is informational on native.
  if (tab && !nativeLabs) return null;
  const sections = SECTIONS[role];
  const section = nativeLabs ? 'documents' : Object.prototype.hasOwnProperty.call(sections, action.section)
    ? sections[action.section]
    : null;
  if (!section) return null;
  if (patient) {
    if (role !== 'proxy' || !/^PAT-\d{5,16}$/.test(patient)) return null;
    return { section, patientSystemId: patient };
  }
  return { section };
}
