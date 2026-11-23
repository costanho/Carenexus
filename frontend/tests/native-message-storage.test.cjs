/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const storePath = path.join(__dirname, '../src/lib/communications/storage.native.ts');
const source = ts.transpileModule(fs.readFileSync(storePath, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const namespace = 'carenexus.msgstore.v1';

function loadStorage(seed = new Map(), options = {}) {
  const secure = new Map(seed);
  const appListeners = [];
  const timers = [];
  const storage = {
    getItem: key => secure.get(key) ?? null,
    getItemAsync: async key => secure.get(key) ?? null,
    setItemAsync: async (key, value) => secure.set(key, value),
    deleteItemAsync: async key => {
      if (options.failDelete?.(key)) throw Error('interrupted deletion');
      secure.delete(key);
    },
  };
  const appState = {
    currentState: 'active',
    addEventListener: (_, callback) => appListeners.push(callback),
  };
  const imports = id => id === 'react-native' ? { AppState: appState } : storage;
  const outputs = {};
  new Function('require', 'exports', 'setTimeout', source)(imports, outputs, callback => timers.push(callback));
  return { store: outputs.messagingStorage(), secure, timers, appState, appListeners };
}

async function settle(flushTimers = []) {
  const callbacks = flushTimers.splice(0);
  for (const callback of callbacks) callback();
  await new Promise(resolve => setImmediate(resolve));
}

test('a background draft write can reach SecureStore without a JS timer', async () => {
  const device = loadStorage();
  device.appState.currentState = 'background';
  device.appListeners.forEach(listener => listener('background'));
  device.store.setItem('user-a.draft', 'unfinished message');
  await settle();

  const reopened = loadStorage(device.secure);
  assert.equal(reopened.store.getItem('user-a.draft'), 'unfinished message');
});

test('restart cleanup removes all chunks of a large uncommitted legacy value', async () => {
  const seed = new Map([[`${namespace}.reserved`, '2']]);
  for (let i = 0; i < 70; i++) seed.set(`${namespace}.d1.${i}`, 'data');
  const device = loadStorage(seed);
  await settle(device.timers);
  assert.deepEqual(Array.from(device.secure.keys()).filter(key => key.startsWith(`${namespace}.d1.`)), []);
});

test('interrupted removal stays recoverable when the device process restarts', async () => {
  const seed = new Map([[`${namespace}.reserved`, '2']]);
  for (let i = 0; i < 70; i++) seed.set(`${namespace}.d1.${i}`, 'data');
  const first = loadStorage(seed, { failDelete: key => key === `${namespace}.d1.65` });
  await settle(first.timers);
  assert.equal(first.secure.has(`${namespace}.d1.64`), false);
  assert.equal(first.secure.has(`${namespace}.d1.65`), true);
  const restarted = loadStorage(first.secure);
  await settle(restarted.timers);
  assert.deepEqual(Array.from(restarted.secure.keys()).filter(key => key.startsWith(`${namespace}.d1.`)), []);
});
