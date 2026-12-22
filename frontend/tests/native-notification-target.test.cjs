/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const lib = path.join(__dirname, '../src/lib');
function load(moduleName) {
  const filename = path.join(lib, moduleName + '.ts');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', compiled)(id => load(id.startsWith('@/lib/') ? id.slice(6) : path.posix.join(path.posix.dirname(moduleName), id)), exports);
  return exports;
}

const { nativeNotificationTarget } = load('nav/native-notification-target');

test('native notifications map to sections implemented for the current role', () => {
  assert.deepEqual(nativeNotificationTarget('/dashboard/patient?section=my-appointments&id=3', 'patient'), { section: 'appointments' });
  assert.deepEqual(nativeNotificationTarget('/dashboard/doctor?section=labs&id=7', 'doctor'), { section: 'labs' });
  assert.deepEqual(nativeNotificationTarget('/dashboard/patient?section=my-proxies', 'patient'), { section: 'caregiver-access' });
});

test('caregiver notification uses only a valid patient context', () => {
  assert.deepEqual(nativeNotificationTarget('/dashboard/proxy?section=documents-results&tab=labs&patient=PAT-00042', 'proxy'), {
    section: 'documents', patientSystemId: 'PAT-00042',
  });
  assert.equal(nativeNotificationTarget('/dashboard/proxy?section=medications&patient=DOC-00001', 'proxy'), null);
  assert.equal(nativeNotificationTarget('/dashboard/proxy?section=medications&patient=..%2F..', 'proxy'), null);
});

test('native notifications leave external, wrong-role and web-only pages informational', () => {
  for (const action of [
    'https://external.example/dashboard/patient?section=medical-records',
    '//external.example/dashboard/patient?section=medical-records',
    '/dashboard/doctor?section=medical-records',
    '/dashboard/patient?section=medical-records&tab=corrections',
    '/dashboard/patient?section=billing',
    '/dashboard/patient?section=__proto__',
    '/dashboard/patient',
  ]) {
    assert.equal(nativeNotificationTarget(action, 'patient'), null, action);
  }
});

test('caregiver links cannot silently reuse the open patient when a notification omits the patient', () => {
  for (const target of ['appointments&id=8', 'medications', 'health-summary', 'care-plans', 'documents-results&tab=labs', 'documents-results&tab=records']) {
    assert.equal(nativeNotificationTarget('/dashboard/proxy?section=' + target, 'proxy'), null, target);
  }
  assert.deepEqual(nativeNotificationTarget('/dashboard/proxy?section=documents-results&tab=records&patient=PAT-00042&id=8', 'proxy'), {
    section: 'medical-records', patientSystemId: 'PAT-00042',
  });
  assert.deepEqual(nativeNotificationTarget('/dashboard/proxy?section=care-plans&patient=PAT-00042', 'proxy'), {
    section: 'care-plans', patientSystemId: 'PAT-00042',
  });
  assert.equal(nativeNotificationTarget('/dashboard/proxy?section=documents-results&tab=records&patient=DOC-00001', 'proxy'), null);
  assert.equal(nativeNotificationTarget('/dashboard/proxy?section=documents-results&tab=corrections&patient=PAT-00042', 'proxy'), null);
});
