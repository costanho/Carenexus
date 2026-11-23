import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const fingerprint = Array(32).fill('AB').join(':');

test('the website export serves association data for the signed apps and keeps missing files out of the SPA fallback', t => {
  const fixture = mkdtempSync(join(tmpdir(), 'carenexus-mobile-links-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  for (const folder of ['scripts', 'docker', 'config']) {
    cpSync(new URL(`../${folder}`, import.meta.url), join(fixture, folder), { recursive: true });
  }
  mkdirSync(join(fixture, 'dist/dashboard/call'), { recursive: true });
  writeFileSync(join(fixture, 'dist/index.html'), '<main>CareNexus</main>');
  writeFileSync(join(fixture, 'dist/dashboard/call/[appointmentId].html'), '<main>Call</main>');

  execFileSync(process.execPath, ['scripts/vercel-build-output.mjs'], {
    cwd: fixture,
    env: {
      ...process.env,
      EXPO_PUBLIC_API_URL: 'https://api.example.com',
      CSP_CONNECT_SRC: 'wss://video.example.com',
      CARENEXUS_IOS_LINK_APP_ID: 'TEAM123456.com.example.carenexus',
      CARENEXUS_ANDROID_PACKAGE: 'com.example.carenexus',
      CARENEXUS_ANDROID_LINK_FINGERPRINTS: fingerprint,
    },
  });

  const output = join(fixture, '.vercel/output');
  const readJson = file => JSON.parse(readFileSync(join(output, file), 'utf8'));
  const apple = readJson('static/.well-known/apple-app-site-association');
  assert.deepEqual(apple.applinks.details[0].appIDs, ['TEAM123456.com.example.carenexus']);
  const accountPaths = apple.applinks.details[0].components.map(component => component['/']);
  assert.deepEqual(accountPaths, [
    '/auth/verify-email', '/auth/reset-password', '/auth/confirm-email-change',
  ]);
  const [android] = readJson('static/.well-known/assetlinks.json');
  assert.equal(android.target.package_name, 'com.example.carenexus');
  assert.deepEqual(android.target.sha256_cert_fingerprints, [fingerprint]);
  const { routes } = readJson('config.json');
  const links = routes.filter(route => route.src && new RegExp(route.src).test('/.well-known/apple-app-site-association'));
  assert(links.some(route => route.headers?.['Content-Type'] === 'application/json'));
  assert(links.some(route => route.status === 404));
  for (const path of accountPaths) {
    assert(routes.some(route => route.src && new RegExp(route.src).test(path)
      && route.headers?.['Referrer-Policy'] === 'no-referrer'));
  }
});
