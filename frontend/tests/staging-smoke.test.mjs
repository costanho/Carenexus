import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const smoke = fileURLToPath(new URL('../scripts/staging-smoke.mjs', import.meta.url));

async function runSmoke(t, handler) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method, url: request.url });
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(
    run(process.execPath, [smoke, '--api-only'], {
      timeout: 8_000,
      env: {
        ...process.env,
        SMOKE_API: origin,
        SMOKE_WEB: origin,
        SMOKE_ENV_FILE: '',
        SMOKE_ADMIN_EMAIL: '',
        SMOKE_ADMIN_PASSWORD: '',
        SMOKE_ADMIN_TOTP_SECRET: '',
      },
    }),
    { code: 1 },
  );
  return requests;
}

for (const [failure, corsStatus, docsStatus] of [['CORS rejects preflight', 403, 404], ['API docs return 503', 204, 503]]) {
  test(`staging smoke performs no account writes when ${failure}`, async (t) => {
    const requests = await runSmoke(t, (request, response) => {
      if (request.url === '/actuator/health') {
        response.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"UP"}');
      } else if (request.method === 'OPTIONS') {
        const expectedOrigin = request.headers.origin === `http://${request.headers.host}`;
        if (expectedOrigin) response.setHeader('access-control-allow-origin', request.headers.origin);
        response.writeHead(expectedOrigin ? corsStatus : 403).end();
      } else if (request.url === '/api/users/me') {
        response.writeHead(401).end();
      } else if (request.url === '/v3/api-docs') {
        response.writeHead(docsStatus).end();
      } else {
        response.writeHead(404).end();
      }
    });
    assert.ok(requests.some(({ method }) => method === 'OPTIONS'));
    assert.ok(requests.every(({ method }) => method === 'GET' || method === 'OPTIONS'));
  });
}

test('staging smoke refuses a redirected API response', async (t) => {
  const requests = await runSmoke(t, (request, response) => {
    if (request.url === '/actuator/health') {
      response.writeHead(307, { location: '/unexpected-target' }).end();
    } else {
      response.writeHead(404).end();
    }
  });
  assert.deepEqual(requests, [{ method: 'GET', url: '/actuator/health' }]);
});
