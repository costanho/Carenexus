/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const shared = { patientSystemId: 'PAT-00001', patientName: 'Shared', canViewLabResults: true };
const other = { patientSystemId: 'PAT-00002', patientName: 'Other', canViewLabResults: true };
const loadPage = () => Promise.resolve({ content: [], totalPages: 0, totalElements: 0 });

function fixture({ error = null, loading = false, groupStatus = 'ready', items = [] } = {}) {
  const requests = [];
  const modules = {
    '@/hooks/use-caregiver-dependents': {
      useCaregiverDependents: () => ({ dependents: [shared, other], error, loading, refetch: () => {} }),
    },
    '@/hooks/use-dependent-records': {
      useDependentRecords: (scope, flag, fetch, filters) => {
        requests.push({ ids: scope.map(dep => dep.patientSystemId), flag, fetch, filters });
        return { loading: false, total: 0, groups: scope.map(dependent => ({
          dependent, patientSystemId: dependent.patientSystemId, status: groupStatus, items,
        })) };
      },
    },
  };
  const filename = path.join(__dirname, '../src/components/mobile/proxy/patient/use-scoped-caregiver-records.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', source)(name => {
    if (!Object.hasOwn(modules, name)) throw new Error('Unexpected module ' + name);
    return modules[name];
  }, exports);
  return { request: exports.useScopedCaregiverRecords, requests };
}

test('a selected dependent only requests that dependent and forwards the canonical filter', () => {
  const { request, requests } = fixture();
  request('PAT-00001', 'canViewLabResults', loadPage, ['COMPLETED']);
  assert.deepEqual(requests, [{
    ids: ['PAT-00001'], flag: 'canViewLabResults', fetch: loadPage, filters: ['COMPLETED'],
  }]);
});

test('a lost grant or errored grant refresh never broadens a selected scope', () => {
  const { request, requests } = fixture();
  const missing = request('PAT-12345', 'canViewLabResults', loadPage, []);
  assert.equal(missing.unavailable, true);
  assert.deepEqual(requests[0].ids, []);

  const failed = fixture({ error: 'Grant request failed' });
  failed.request('PAT-00001', 'canViewLabResults', loadPage, []);
  assert.deepEqual(failed.requests[0].ids, []);
});

test('switching patients immediately scopes records to the new patient, even if the response mixes patients', () => {
  const a = { patientSystemId: shared.patientSystemId, recordId: 1 };
  const b = { patientSystemId: other.patientSystemId, recordId: 2 };
  const { request, requests } = fixture({ items: [a, b] });
  const select = id => request(id, 'canViewRecords', loadPage, []).items;
  assert.deepEqual(select(shared.patientSystemId), [a]);
  assert.deepEqual(select(other.patientSystemId), [b]);
  assert.deepEqual(requests.map(r => r.ids), [[shared.patientSystemId], [other.patientSystemId]]);
});

test('missing, old aggregate and unverified selections never request records', () => {
  for (const id of [null, undefined, '', 'all', 'PAT-99999']) {
    const { request, requests } = fixture();
    const result = request(id, 'canViewRecords', loadPage, []);
    assert.equal(result.unavailable, true);
    assert.deepEqual(requests[0].ids, []);
  }
  const { request, requests } = fixture({ loading: true });
  const result = request(shared.patientSystemId, 'canViewRecords', loadPage, []);
  assert.deepEqual(requests[0].ids, []);
  assert.equal(result.selected, null);
});

test('revocation or denial hides cached rows for the same patient', () => {
  for (const groupStatus of ['denied', 'ended', 'not-shared']) {
    const { request } = fixture({ groupStatus, items: [{ patientSystemId: shared.patientSystemId, recordId: 1 }] });
    const result = request(shared.patientSystemId, 'canViewRecords', loadPage, []);
    assert.deepEqual(result.items, []);
    assert.equal(result.notShared.length, 1);
  }
});

function accessFixture() {
  const state = { data: null, loading: false, error: null, errorStatus: null };
  const scopes = [];
  const cleanups = [];
  const modules = {
    react: {
      useRef: current => ({ current }),
      useCallback: callback => callback,
      useLayoutEffect: run => cleanups.push(run()),
    },
    '@/hooks/use-page-active': { usePolling: () => {} },
    '@/hooks/use-resource': {
      useResource: (_, deps) => {
        scopes.push(deps);
        return state;
      },
    },
    '@/lib/caregiver/api': { fetchDependents: () => {}, fetchDependentProfile: () => {} },
    '@/lib/caregiver/permissions': { isGrantActive: row => !row.revokedAt },
  };
  const filename = path.join(__dirname, '../src/components/mobile/proxy/patient/use-patient-access.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', source)(name => modules[name], exports);
  return { ...exports, state, scopes, unmount: () => cleanups.forEach(fn => fn()) };
}

test('switching in the same section rechecks grants and refuses stale or revoked grants', () => {
  const { usePatientGrants, state, scopes } = accessFixture();
  state.data = [shared, { ...other, revokedAt: '2026-01-01' }];
  assert.deepEqual(usePatientGrants('dashboard', shared.patientSystemId, true).people, [shared]);
  state.loading = true;
  assert.deepEqual(usePatientGrants('dashboard', other.patientSystemId, true).people, []);
  assert.deepEqual(scopes, [['dashboard', shared.patientSystemId], ['dashboard', other.patientSystemId]]);
  state.loading = false;
  state.error = 'Could not check access';
  assert.deepEqual(usePatientGrants('dashboard', other.patientSystemId, true).people, []);
});

test('health and profile reads discard cached fields on a denial or mismatched patient', () => {
  const { state, usePatientProfile: readProfile } = accessFixture();
  state.data = { systemId: shared.patientSystemId, patientSystemId: shared.patientSystemId, bloodType: 'O+' };
  assert.equal(readProfile(shared.patientSystemId).data, state.data);
  assert.equal(readProfile(other.patientSystemId).data, null);
  state.data.patientSystemId = other.patientSystemId;
  assert.equal(readProfile(shared.patientSystemId).data, null);
  state.data.patientSystemId = shared.patientSystemId;
  for (const status of [403, 404]) {
    state.errorStatus = status;
    const result = readProfile(shared.patientSystemId);
    assert.equal(result.unavailable, true);
    assert.equal(result.data, null);
  }
});

test('a late care-team thread lookup cannot navigate after leaving that patient', () => {
  const { usePatientThread, unmount } = accessFixture();
  const opened = [];
  const open = usePatientThread(id => opened.push(id));
  open(11);
  unmount();
  open(22);
  assert.deepEqual(opened, [11]);
});
