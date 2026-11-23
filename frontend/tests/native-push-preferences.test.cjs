/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function fixture({ provider = 'expo', permission = true } = {}) {
  const events = [];
  const values = new Map();
  let user = 'PAT-00001';
  const dependencies = {
    'expo-constants': { __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'c89c207e-e254-442e-9af1-fdf797415040' } } } }, ExecutionEnvironment: { StoreClient: 'storeClient' } },
    'expo-device': { isDevice: true },
    'expo-notifications': {
      AndroidImportance: { DEFAULT: 3 },
      IosAuthorizationStatus: { PROVISIONAL: 3 },
      setNotificationChannelAsync: async () => events.push('channel'),
      getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }),
      requestPermissionsAsync: async () => {
        events.push('prompt');
        return { granted: permission };
      },
      getExpoPushTokenAsync: async () => {
        events.push('token');
        return { data: 'ExpoPushToken[synthetic_test_token]' };
      },
    },
    'expo-secure-store': {
      getItemAsync: async key => values.get(key) ?? null,
      setItemAsync: async (key, value) => { values.set(key, value); },
      deleteItemAsync: async key => { values.delete(key); },
    },
    'react-native': { Platform: { OS: 'android' } },
    '@/lib/auth/auth.interceptor': {
      BASE_URL: 'https://api.example.test',
      api: {
        post: async (route, body) => {
          events.push(route.endsWith('/unregister') ? 'unregister' : 'register');
          assert.equal(body.token, 'ExpoPushToken[synthetic_test_token]');
          assert(values.size, 'pending registration must be persisted before request');
        },
      },
    },
    '@/lib/auth/auth.storage': {
      getUser: async () => user ? { system_id: user } : null,
    },
    '@/lib/settings/api': {
      getNotificationChannels: async () => ({ push: { provider, available: true } }),
    },
  };
  const filename = path.join(__dirname, '../src/lib/notifications/device-push.native.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', source)(name => {
    if (!Object.hasOwn(dependencies, name)) throw new Error('Unexpected module ' + name);
    return dependencies[name];
  }, exports);
  return { push: exports, events, switchAccount: next => { user = next; } };
}

test('checking push status is silent and opt-in registers only after approval', async () => {
  const { push, events } = fixture();
  assert.equal(await push.devicePushStatus(), 'disabled');
  assert.deepEqual(events, []);
  await push.enableDevicePush();
  assert.deepEqual(events, ['channel', 'prompt', 'token', 'register']);
  assert.equal(await push.devicePushStatus(), 'enabled');
  await push.disableDevicePush();
  assert.deepEqual(events, ['channel', 'prompt', 'token', 'register', 'unregister']);
  assert.equal(await push.devicePushStatus(), 'disabled');
});

test('unavailable provider and denied permission prevent registration', async () => {
  const unsupported = fixture({ provider: 'local' });
  await assert.rejects(unsupported.push.enableDevicePush(), /unavailable/i);
  assert.deepEqual(unsupported.events, []);
  const denied = fixture({ permission: false });
  await assert.rejects(denied.push.enableDevicePush(), /notification permission/i);
  assert.deepEqual(denied.events, ['channel', 'prompt']);
});

test('sign-out cleanup cannot remove another account registration', async () => {
  const { push, events, switchAccount } = fixture();
  await push.enableDevicePush();
  switchAccount('PAT-00002');
  assert.equal(await push.devicePushStatus(), 'disabled');
  await push.disableDevicePush();
  assert(!events.includes('unregister'));
  switchAccount('PAT-00001');
  await push.disableDevicePush();
  assert.equal(events.at(-1), 'unregister');
});
