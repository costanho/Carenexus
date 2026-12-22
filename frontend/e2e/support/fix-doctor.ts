import { expect, type Locator, type Page } from '@playwright/test';
import { type Api, harareLocal } from './api';
import { JAMES, THOMAS } from './env';
import { futureDay } from './smoke';

// Helpers for fix-doctor.spec.ts. Test data carries the "e2e-fix-" prefix in its reason text, so
// afterAll here and the global e2e cleanup (scripts/dev-reset-e2e-data.sh) can find it.

export const FIX_PREFIX = 'e2e-fix-';

export function fixTag(): string {
  return `${FIX_PREFIX}doctor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export interface Slot { days: number; hour24: number; minute: number }

/** Clinic wall clock "YYYY-MM-DDTHH:MM" of a slot. */
export function slotKey(s: Slot): string {
  return `${futureDay(s.days).iso}T${String(s.hour24).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`;
}

/** The slot's start as a UTC instant (Africa/Harare is UTC+2 all year). */
export function slotUtc(s: Slot): Date {
  const [y, m, d] = futureDay(s.days).iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, s.hour24 - 2, s.minute));
}

/** Today's clinic date (Africa/Harare) as YYYY-MM-DD. */
export function clinicToday(): string {
  return harareLocal(new Date()).slice(0, 10);
}

/** Ask as Thomas so leave, split shifts and both participants' active appointments count. */
export async function freeSlots(thomas: Api, count: number): Promise<Slot[]> {
  const out: Slot[] = [];
  for (let days = 30; days < 90; days++) {
    const path = `/api/appointments/doctor/${JAMES.systemId}/slots?date=${futureDay(days).iso}&durationMinutes=30`;
    const day = await thomas.ok(thomas.get<{ slots: { start: string; available: boolean }[] }>(path), 'free slots');
    for (const slot of day.slots) {
      if (!slot.available) continue;
      const [hour24, minute] = slot.start.slice(11, 16).split(':').map(Number);
      out.push({ days, hour24, minute });
      if (out.length === count) return out;
    }
  }
  throw new Error(`Dr. Banda and Thomas do not have ${count} free start times in the test range.`);
}

/** Thomas books a 30-minute appointment with Dr. Banda at `slot`; returns the appointment id. */
export async function bookWithJames(thomas: Api, slot: Slot, type: 'IN_PERSON' | 'VIDEO', reason: string): Promise<number> {
  const body = await thomas.ok(thomas.post('/api/appointments', {
    patientSystemId: THOMAS.systemId, doctorSystemId: JAMES.systemId,
    scheduledAt:     `${slotKey(slot)}:00`,
    durationMinutes: 30, type, reasonForVisit: reason,
  }), `book ${type}`);
  return body.appointmentId as number;
}

/** Cancels every active appointment of Thomas whose reason starts with the fix prefix. */
export async function cancelFixAppointments(thomas: Api): Promise<void> {
  const list = await thomas.get<any[]>(`/api/appointments/patient/${THOMAS.systemId}`);
  for (const a of (list.body ?? []) as any[]) {
    const reason = String(a.reasonForVisit ?? '');
    if (reason.startsWith(FIX_PREFIX) && (a.status === 'SCHEDULED' || a.status === 'RESCHEDULED')) {
      await thomas.del(`/api/appointments/${a.appointmentId}`);
    }
  }
}

/** The innermost element that holds `reason` and the given control (one appointment card). */
export function cardOf(page: Page, reason: string, control: Locator): Locator {
  return page.locator('div').filter({ has: page.getByText(reason, { exact: true }) }).filter({ has: control }).last();
}

/** Selects a day in a CalendarPicker inside `scope` (shared with the smoke suite). */
export { pickDate } from './smoke';

/** Patient > My Appointments: reveals (pages through "Show N more") the card for `reason`. */
export async function revealPatientAppointment(page: Page, reason: string): Promise<Locator> {
  // Scoped to the list: the "Upcoming appointment" side panel can show the same reason when it is the next visit.
  const list = page.getByRole('main', { name: 'My Appointments', exact: true });
  const text = list.getByText(reason, { exact: true });
  for (let i = 0; i < 30 && !(await text.isVisible()); i++) {
    await page.getByRole('button', { name: /^Show (\d+ )?more appointments?$/ }).click();
  }
  await expect(text).toBeVisible();
  return list.locator('div')
    .filter({ has: page.getByText(reason, { exact: true }) })
    .filter({ has: page.getByRole('button', { name: /Show details|Show less/ }) })
    .last();
}
