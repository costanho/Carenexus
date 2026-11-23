/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const shared = { patientSystemId: 'PAT-00001', patientName: 'Shared', canViewLabResults: true };
const other = { patientSystemId: 'PAT-00002', patientName: 'Other', canViewLabResults: true };
const loadPage = () => Promise.resolve({ content: [], totalPages: 0, totalElements: 0 });

function fixture({ error = null, groupStatus = 'ready' } = {}) {
  const requests = [];
  const modules = {
    react: { useState: initial => [initial, () => {}] },
    '@/hooks/use-caregiver-dependents': {
      useCaregiverDependents: () => ({ dependents: [shared, other], error, loading: false, refetch: () => {} }),
    },
    '@/hooks/use-dependent-records': {
      useDependentRecords: (scope, flag, fetch, filters) => {
        requests.push({ ids: scope.map(dep => dep.patientSystemId), flag, fetch, filters });
        return { loading: false, total: 0, groups: scope.map(dependent => ({
          dependent, patientSystemId: dependent.patientSystemId, status: groupStatus, items: [],
        })) };
      },
    },
    './patient-proxy-mobile-shared': { ALL: 'all' },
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
