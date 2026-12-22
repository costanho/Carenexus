/* global __dirname */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const ts = require('typescript');

// Load the editor's pure helpers without booting the Expo authentication and network stack.
function load(file, imports) {
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'exports', compiled)(name => imports[name] ?? {}, exports);
  return exports;
}

const {
  availabilityServerIssues, blocksOfDay, breakStart, copyToEmptyWeekdays, lastWholeDay, newBlockDraft,
  timeOffSchema, toAvailabilityRequest, toTimeOffRequest, validateAvailability,
} = load('hooks/use-doctor-availability.ts', {
  zod: require('zod'),
  '@/lib/time/clinic': load('lib/time/clinic.ts', {}),
});
const clinic = { openHour: 8, closeHour: 18, allowWeekends: false, timeZone: 'Africa/Harare' };

test('each period must fit a full consultation regardless of the start interval', () => {
  const shift = newBlockDraft(1, '08:00', '08:30');
  assert.equal(validateAvailability(60, 30, [shift], clinic).valid, true);
  assert.match(validateAvailability(15, 45, [shift], clinic).blocks[shift.id].endTime, /45 minutes/);
  assert.equal(validateAvailability(15, 0, [shift], clinic).valid, false);
  assert.equal(validateAvailability(15, 12, [shift], clinic).valid, false);
  assert.equal(validateAvailability(245, 30, [shift], clinic).valid, false);
  const { body } = toAvailabilityRequest(15, 30, [shift]);
  assert.deepEqual(body, { slotMinutes: 15, consultationMinutes: 30, blocks: [
    { dayOfWeek: 1, startTime: '08:00', endTime: '08:30', isActive: true },
  ] });
  const refused = availabilityServerIssues({ message: 'consultationMinutes: invalid length' }, [shift]);
  assert.equal(refused.issues.consultationMinutes, 'Invalid length');
});

test('copying preserves protected work periods and leaves existing days and weekends untouched', () => {
  const blocks = [
    newBlockDraft(1, '08:30', '10:00'), newBlockDraft(1, '10:00', '12:00', false),
    newBlockDraft(4, '11:00', '14:00'),
  ];
  const week = copyToEmptyWeekdays(blocks, 1);
  assert.equal(week.length, 9);
  assert.equal(new Set(week.map(b => b.id)).size, 9);
  assert.equal(validateAvailability(15, 45, week, clinic).valid, true);
  assert.deepEqual(blocksOfDay(week, 2).map(b => [b.startTime, b.endTime, b.isActive]), [
    ['08:30', '10:00', true], ['10:00', '12:00', false],
  ]);
  assert.deepEqual(blocksOfDay(week, 4), [blocks[2]]);
  assert.equal(validateAvailability(15, 45, week.concat(newBlockDraft(1, '11:00', '13:00')), clinic).valid, false);
});

test('a 30-minute break only fits if both shifts still fit one consultation', () => {
  const shift = newBlockDraft(1, '08:00', '10:00');
  assert.equal(breakStart(shift, 45), 8 * 60 + 45);
  assert.equal(breakStart(shift, 50), null);
  assert.equal(breakStart(newBlockDraft(1, '08:00', '10:05'), 45), 8 * 60 + 45);
});

test('whole-day leave includes the last calendar date and handles year boundaries', () => {
  const request = toTimeOffRequest({
    allDay: true, startDate: '2026-12-30', endDate: '2026-12-31', startTime: '', endTime: '', reason: '  ',
  });
  assert.deepEqual(request, { startsAt: '2026-12-30T00:00:00', endsAt: '2027-01-01T00:00:00', reason: null });
  assert.equal(lastWholeDay(request.endsAt), '2026-12-31');
});

test('partial leave uses the configured clinic clock and rejects reversed and expired periods', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T14:30:00Z') });
  const values = {
    allDay: false, startDate: '2026-12-01', startTime: '14:00', endDate: '2026-12-01', endTime: '16:00', reason: '  Teaching  ',
  };
  const schema = timeOffSchema('Africa/Lagos');
  assert.equal(schema.safeParse(values).success, true);
  assert.equal(timeOffSchema('Africa/Harare').safeParse(values).success, false);
  assert.equal(schema.safeParse({ ...values, startTime: '16:00' }).success, false);
  assert.equal(schema.safeParse({ ...values, endDate: '2028-12-01' }).success, false);
  assert.deepEqual(toTimeOffRequest(values), {
    startsAt: '2026-12-01T14:00:00', endsAt: '2026-12-01T16:00:00', reason: 'Teaching',
  });
});
