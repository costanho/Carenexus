/* global __dirname */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const lib = join(__dirname, '../src/lib');
function load(moduleName) {
  const filename = join(lib, moduleName + '.ts');
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  function resolve(id) {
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
