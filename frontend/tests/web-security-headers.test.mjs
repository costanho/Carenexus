import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const hydrationModule = 'globalThis.__EXPO_ROUTER_HYDRATE__=true;';
const routeModule = '\nglobalThis.routeInitialized = true;\n';

test('both web packages allow only the exported inline script hashes and keep inline styles', t => {
  const fixture = mkdtempSync(join(tmpdir(), 'carenexus-web-csp-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  for (const folder of ['scripts', 'docker', 'config']) {
    cpSync(new URL(`../${folder}`, import.meta.url), join(fixture, folder), { recursive: true });
  }
  mkdirSync(join(fixture, 'dist/dashboard/call'), { recursive: true });
  const bootstrap = `<script type="module">${hydrationModule}</script><script src="/entry.js" defer></script>`;
  writeFileSync(join(fixture, 'dist/index.html'), bootstrap);
  writeFileSync(join(fixture, 'dist/dashboard/call/[appointmentId].html'),
    `${bootstrap}<script type="module">${routeModule.replaceAll('\n', '\r\n')}</script>`);

  execFileSync(process.execPath, ['scripts/vercel-build-output.mjs'], {
    cwd: fixture,
    env: {
      ...process.env,
      EXPO_PUBLIC_API_URL: 'https://api.example.com',
      CSP_CONNECT_SRC: 'wss://video.example.com',
      CARENEXUS_IOS_LINK_APP_ID: '',
      CARENEXUS_ANDROID_PACKAGE: '',
      CARENEXUS_ANDROID_LINK_FINGERPRINTS: '',
    },
  });
  const { routes } = JSON.parse(readFileSync(join(fixture, '.vercel/output/config.json'), 'utf8'));
  const policy = routes.find(route => route.headers?.['Content-Security-Policy']).headers['Content-Security-Policy'];
  const hashes = [hydrationModule, routeModule]
    .map(script => `'sha256-${createHash('sha256').update(script).digest('base64')}'`)
    .sort();
  assert.deepEqual(policy.match(/(?:^|;\s*)script-src ([^;]+)/)[1].split(' '), ["'self'", ...hashes]);
  assert.match(policy, /(?:^|;\s*)style-src 'self' 'unsafe-inline'(?:;|$)/);
  assert.match(policy, /connect-src 'self' https:\/\/api\.example\.com wss:\/\/video\.example\.com/);

  const nginxTemplate = execFileSync(process.execPath, [
    'scripts/render-web-security-headers.mjs', 'dist', 'docker/security-headers.inc.template',
  ], { cwd: fixture, encoding: 'utf8' });
  const nginxPolicy = nginxTemplate.match(/^add_header Content-Security-Policy "([^"]+)" always;$/m)[1];
  assert.equal(nginxPolicy.replace('${CSP_CONNECT_SRC}', 'https://api.example.com wss://video.example.com'), policy);
});
