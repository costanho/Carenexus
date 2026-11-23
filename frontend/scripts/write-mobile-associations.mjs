import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const accountPaths = JSON.parse(readFileSync(new URL('../config/mobile-account-paths.json', import.meta.url), 'utf8'));

export function writeMobileAssociations(output, environment = process.env) {
  const ios = environment.CARENEXUS_IOS_LINK_APP_ID?.trim();
  const android = environment.CARENEXUS_ANDROID_PACKAGE?.trim();
  const fingerprints = environment.CARENEXUS_ANDROID_LINK_FINGERPRINTS?.split(',')
    .map(value => value.trim().toUpperCase())
    .filter(Boolean) ?? [];

  if (ios && !/^[A-Z0-9]{10}\.[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/.test(ios)) {
    throw new Error('CARENEXUS_IOS_LINK_APP_ID must combine the Apple app-identifier prefix and bundle ID.');
  }
  if ((android || fingerprints.length) && (
    !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(android ?? '') ||
    fingerprints.length === 0 ||
    fingerprints.some(value => !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(value))
  )) {
    throw new Error('Set CARENEXUS_ANDROID_PACKAGE and valid SHA-256 CARENEXUS_ANDROID_LINK_FINGERPRINTS together.');
  }

  const directory = join(output, '.well-known');
  const appleFile = join(directory, 'apple-app-site-association');
  const androidFile = join(directory, 'assetlinks.json');
  if (ios || android) mkdirSync(directory, { recursive: true });
  if (ios) {
    writeFileSync(appleFile, JSON.stringify({
      applinks: {
        details: [{ appIDs: [ios], components: accountPaths.map(path => ({ '/': path })) }],
      },
    }));
  } else {
    rmSync(appleFile, { force: true });
  }
  if (android) {
    writeFileSync(androidFile, JSON.stringify([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: android,
        sha256_cert_fingerprints: [...new Set(fingerprints)],
      },
    }]));
  } else {
    rmSync(androidFile, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Supply the directory containing the web export.');
  writeMobileAssociations(process.argv[2]);
}
