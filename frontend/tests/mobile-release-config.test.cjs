const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { afterEach, beforeEach, test } = require('node:test');
const { dirname, join, relative } = require('node:path');
const { getConfig } = require('@expo/config');
const { build } = require('../eas.json');
const { version: expoVersion } = require('expo/package.json');

const root = join(dirname(module.filename), '..');
const keys = [
  'CARENEXUS_MOBILE_ENVIRONMENT',
  'CARENEXUS_IOS_BUNDLE_ID',
  'CARENEXUS_ANDROID_PACKAGE',
  'CARENEXUS_ANDROID_GOOGLE_SERVICES_FILE',
  'EXPO_PUBLIC_API_URL',
  'EXPO_PUBLIC_WEB_URL',
];

let originalEnvironment;
beforeEach(() => {
  originalEnvironment = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
});
afterEach(() => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function releaseEnvironment(environment) {
  process.env.CARENEXUS_MOBILE_ENVIRONMENT = environment;
  process.env.CARENEXUS_IOS_BUNDLE_ID = 'com.example.carenexus';
  process.env.CARENEXUS_ANDROID_PACKAGE = 'com.example.carenexus';
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com';
  process.env.EXPO_PUBLIC_WEB_URL = 'https://app.example.com';
}

test('a production bundle requires an explicit HTTPS API origin', () => {
  releaseEnvironment('production');
  delete process.env.EXPO_PUBLIC_API_URL;
  assert.throws(() => getConfig(root), /EXPO_PUBLIC_API_URL/);
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:9000';
  assert.throws(() => getConfig(root), /EXPO_PUBLIC_API_URL/);
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com/api';
  assert.throws(() => getConfig(root), /EXPO_PUBLIC_API_URL/);
});

test('a staging bundle uses the approved identifiers and limits Android account links', () => {
  releaseEnvironment('staging');
  const { exp } = getConfig(root);
  assert.equal(exp.name, 'CareNexus Staging');
  assert.equal(exp.scheme, 'carenexus-staging');
  assert.equal(exp.ios.bundleIdentifier, 'com.example.carenexus');
  assert.deepEqual(exp.ios.associatedDomains, ['applinks:app.example.com']);
  assert.equal(exp.android.package, 'com.example.carenexus');
  assert.equal(exp.android.googleServicesFile, undefined);
  assert.equal(exp.android.intentFilters[0].autoVerify, true);
  const links = exp.android.intentFilters[0].data;
  assert(links.some(link => link.host === 'app.example.com' && link.path === '/auth/reset-password'));
  assert(links.every(link => link.scheme === 'https' && link.path?.startsWith('/auth/')));
});

test('a release build only accepts Firebase Android configuration for its package', t => {
  releaseEnvironment('production');
  const directory = mkdtempSync(join(tmpdir(), 'carenexus-google-services-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'google-services.json');
  process.env.CARENEXUS_ANDROID_GOOGLE_SERVICES_FILE = file;
  assert.throws(() => getConfig(root), /readable Firebase Android configuration/);

  const packageConfig = packageName => ({ client_info: { android_client_info: { package_name: packageName } } });
  writeFileSync(file, JSON.stringify({ client: [packageConfig('com.example.other')] }));
  assert.throws(() => getConfig(root), /matches CARENEXUS_ANDROID_PACKAGE/);

  writeFileSync(file, 'truncated JSON');
  assert.throws(() => getConfig(root), /readable Firebase Android configuration/);

  writeFileSync(file, JSON.stringify({ client: [packageConfig('com.example.other'), packageConfig('com.example.carenexus')] }));
  assert.equal(getConfig(root).exp.android.googleServicesFile, file);

  const relativeFile = relative(root, file);
  process.env.CARENEXUS_ANDROID_GOOGLE_SERVICES_FILE = relativeFile;
  assert.equal(getConfig(root).exp.android.googleServicesFile, relativeFile);
});

test('both release profiles pin the official native template for the installed Expo SDK', () => {
  const sdk = expoVersion.split('.')[0];
  const template = new RegExp(`^prebuild --template expo-template-bare-minimum@${sdk}\\.\\d+\\.\\d+$`);
  assert.match(build.staging.prebuildCommand ?? '', template);
  assert.equal(build.production.prebuildCommand, build.staging.prebuildCommand);
});
