import assert from 'node:assert/strict';
import test from 'node:test';
import { recordEasRelease } from '../scripts/record-eas-release.mjs';

const expected = {
  commit: 'c'.repeat(40),
  profile: 'staging',
  projectId: '1203382d-2f9d-4ba2-acb3-9739d0135f24',
  iosBundleId: 'org.carenexus.ios.staging',
  androidPackage: 'org.carenexus.android.staging',
};

function buildPair() {
  const base = {
    status: 'FINISHED',
    distribution: 'INTERNAL',
    buildProfile: expected.profile,
    gitCommitHash: expected.commit,
    app: { id: expected.projectId },
    appVersion: '1.0.0',
    appBuildVersion: '12',
    artifacts: { applicationArchiveUrl: 'https://artifacts.example.test/private/temporary-link' },
    logFiles: ['https://artifacts.example.test/private/temporary-log'],
  };
  return [
    { ...base, platform: 'ANDROID', id: '64c3e9a2-667d-4a24-ad2c-87044d0e23f1', appIdentifier: expected.androidPackage },
    { ...base, platform: 'IOS', id: 'c36838a2-7e43-4eab-9d80-1a0d5a97a733',
      appIdentifier: expected.iosBundleId, isForIosSimulator: false },
  ];
}

test('the receipt ties one finished physical-device build per platform to the approved release', () => {
  const pair = buildPair();
  const record = recordEasRelease(pair, expected);
  assert.deepEqual(record, {
    commit: expected.commit,
    profile: 'staging',
    distribution: 'INTERNAL',
    projectId: expected.projectId,
    builds: {
      ios: { id: pair[1].id, appIdentifier: expected.iosBundleId, version: '1.0.0', buildVersion: '12' },
      android: { id: pair[0].id, appIdentifier: expected.androidPackage, version: '1.0.0', buildVersion: '12' },
    },
  });
  assert.doesNotMatch(JSON.stringify(record), /artifacts\.example|temporary/);
});

test('rejects simulator, unfinished, misidentified and wrongly sourced builds', () => {
  for (const [change, reason] of [
    [{ isForIosSimulator: true }, /simulator/],
    [{ isForIosSimulator: undefined }, /device build/],
    [{ status: 'IN_PROGRESS' }, /finished/],
    [{ gitCommitHash: 'd'.repeat(40) }, /source commit/],
    [{ app: { id: '3a9d77cd-70f9-4e5b-a546-778c60d70bb6' } }, /Expo project/],
    [{ buildProfile: 'production' }, /build profile/],
    [{ appIdentifier: 'org.unrelated.staging' }, /app identifier/],
    [{ appIdentifier: expected.androidPackage }, /app identifier/],
    [{ distribution: 'STORE' }, /distribution/],
    [{ artifacts: null }, /application archive/],
  ]) {
    const pair = buildPair();
    Object.assign(pair[1], change);
    assert.throws(() => recordEasRelease(pair, expected), reason);
  }
});

test('rejects duplicate platforms and requires store distribution for production', () => {
  const pair = buildPair();
  assert.throws(() => recordEasRelease([pair[0], pair[0]], expected), /one iOS and one Android/);
  const store = pair.map(build => ({ ...build, buildProfile: 'production', distribution: 'STORE' }));
  assert.equal(recordEasRelease(store, { ...expected, profile: 'production' }).distribution, 'STORE');
});
