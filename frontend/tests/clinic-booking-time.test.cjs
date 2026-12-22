/* global __dirname */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const lib = join(__dirname, '../src/lib');
function load(moduleName, imports = {}) {
  const filename = join(lib, moduleName + '.ts');
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  function resolve(id) {
    if (id in imports) return imports[id];
    if (id.startsWith('@/lib/')) return load(id.slice(6));
    if (id.startsWith('./')) return load(join(dirname(moduleName), id));
    return require(id);
  }
  new Function('require', 'exports', compiled)(resolve, exports);
  return exports;
}

test('the configured clinic zone determines the first booking day near midnight', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-20T22:30:00Z') });
  const { bookingWindow, dayClosedReason, DEFAULT_BOOKING_RULES } = load('appointments/rules');
  const rules = { ...DEFAULT_BOOKING_RULES, timeZone: 'Africa/Lagos' };
  assert.equal(bookingWindow(rules).firstDay, '2026-11-20');
  assert.equal(dayClosedReason('2026-11-20', rules), null);
});

test('booking and rescheduling validate future slots in the configured clinic zone', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-20T14:30:00Z') });
  const { bookingFormSchema, rescheduleFormSchema } = load('validation/appointment');
  const move = { date: '2026-11-20', slotStart: '2026-11-20T16:00:00' };
  const booking = {
    ...move, doctorSystemId: 'DOC-00001', type: 'IN_PERSON', durationMinutes: 30,
    facilityId: null, contactPhone: '', reasonForVisit: 'Annual checkup', notes: '',
  };
  assert.equal(rescheduleFormSchema('Africa/Lagos').safeParse(move).success, true);
  assert.equal(bookingFormSchema('Africa/Lagos').safeParse(booking).success, true);
  assert.equal(rescheduleFormSchema('Africa/Harare').safeParse(move).success, false);
});

test("the doctor's consultation length joins valid presets once, independent of start interval", () => {
  const { durationOptions, DEFAULT_BOOKING_RULES } = load('appointments/rules');
  assert.deepEqual(durationOptions(DEFAULT_BOOKING_RULES, 25), [15, 25, 30, 45, 60]);
  assert.deepEqual(durationOptions(DEFAULT_BOOKING_RULES, 45), [15, 30, 45, 60]);
  assert.deepEqual(durationOptions(DEFAULT_BOOKING_RULES, 240), [15, 30, 45, 60, 240]);
  assert.deepEqual(durationOptions({ ...DEFAULT_BOOKING_RULES, minDurationMinutes: 30 }, 25), [30, 45, 60]);
});

test('patient and doctor pickers exclude the current, occupied and elapsed starts in clinic time', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-20T14:30:00Z') });
  const { availableClinicSlots } = load('appointments/rules');
  const day = {
    timeZone: 'Africa/Lagos',
    slots: [
      { start: '2026-11-20T15:30:00', available: true },
      { start: '2026-11-20T15:40:00', available: false },
      { start: '2026-11-20T15:50:00', available: true },
      { start: '2026-11-20T16:00:00', available: true },
    ],
  };
  assert.deepEqual(availableClinicSlots(null), []);
  assert.deepEqual(availableClinicSlots(day), day.slots.slice(2));
  assert.deepEqual(availableClinicSlots(day, '2026-11-20T14:50:00Z'), [day.slots[3]]);
});

test('new bookings ask for the default, caregiver moves check both calendars with the existing duration', async () => {
  const requests = [];
  const date = '2026-11-20';
  const { getDoctorSlots } = load('appointments/api', {
    '@/lib/api/idempotency': {},
    '@/lib/api/paged': {},
    '@/lib/auth/auth.interceptor': { api: { get: async (url, { params }) => {
      requests.push({ url, params });
      return { data: { date, consultationMinutes: 25, slotMinutes: 10, durationMinutes: params.durationMinutes ?? 25, slots: [] } };
    } } },
  });
  const url = '/api/appointments/doctor/DOC-00001/slots';
  const initial = await getDoctorSlots('DOC-00001', date);
  assert.equal(initial.durationMinutes, 25);
  const move = { durationMinutes: 40, patientSystemId: 'PAT-00001', excludeAppointmentId: 33 };
  const moved = await getDoctorSlots('DOC-00001', date, move);
  assert.equal(moved.durationMinutes, 40);
  assert.deepEqual(requests, [{ url, params: { date } }, { url, params: { date, ...move } }]);
});
