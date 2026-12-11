import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { recordNativeBundles } from '../scripts/record-native-bundles.mjs';

const commit = 'a'.repeat(40);
const ios = '_expo/static/js/ios/entry-example.hbc';
const android = '_expo/static/js/android/entry-example.hbc';

function fixture(t, androidFile = android, androidContents = 'android bundle') {
  const dir = mkdtempSync(join(tmpdir(), 'carenexus-native-evidence-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  for (const [file, contents] of [[ios, 'ios bundle'], [android, androidContents]]) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), contents);
  }
  writeFileSync(join(dir, 'metadata.json'), JSON.stringify({
    bundler: 'metro',
    fileMetadata: { ios: { bundle: ios }, android: { bundle: androidFile } },
  }));
  return dir;
}

test('release evidence identifies the commit and the exported bundle for each platform', t => {
  const recorded = recordNativeBundles(fixture(t), commit);
  assert.equal(recorded.commit, commit);
  assert.equal(recorded.synthetic, true);
  assert.equal(recorded.bundles.ios.path, ios);
  assert.equal(recorded.bundles.android.path, android);
  assert.equal(recorded.bundles.ios.bytes, Buffer.byteLength('ios bundle'));
  assert.equal(recorded.bundles.ios.sha256, createHash('sha256').update('ios bundle').digest('hex'));
  assert.equal(recorded.bundles.android.bytes, Buffer.byteLength('android bundle'));
  assert.equal(recorded.bundles.android.sha256, createHash('sha256').update('android bundle').digest('hex'));
});

test('release evidence rejects a missing, misplaced or empty platform bundle', t => {
  assert.throws(() => recordNativeBundles(fixture(t, '_expo/static/js/android/missing.hbc'), commit), /missing\.hbc/);
  assert.throws(() => recordNativeBundles(fixture(t, ios), commit), /Android bundle path/);
  assert.throws(() => recordNativeBundles(fixture(t, android, ''), commit), /Android bundle is empty/);
});
