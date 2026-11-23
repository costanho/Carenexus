import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function recordNativeBundles(exportDir, commit) {
  if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw new Error('Supply the full source commit SHA');

  const { fileMetadata } = JSON.parse(readFileSync(join(exportDir, 'metadata.json'), 'utf8'));
  const bundles = {};
  for (const [platform, label] of [['ios', 'iOS'], ['android', 'Android']]) {
    const path = fileMetadata?.[platform]?.bundle;
    const expectedPath = new RegExp(`^_expo/static/js/${platform}/[A-Za-z0-9_-]+\\.hbc$`);
    if (!expectedPath.test(path ?? '')) throw new Error(`${label} bundle path missing or invalid`);

    const contents = readFileSync(join(exportDir, path));
    if (!contents.length) throw new Error(`${label} bundle is empty`);
    bundles[platform] = {
      path,
      bytes: contents.length,
      sha256: createHash('sha256').update(contents).digest('hex'),
    };
  }
  return { commit, kind: 'expo-hermes-export', synthetic: true, bundles };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [exportDir, commit] = process.argv.slice(2);
  if (!exportDir) throw new Error('Usage: node scripts/record-native-bundles.mjs <export directory> <commit SHA>');
  console.log(JSON.stringify(recordNativeBundles(exportDir, commit), null, 2));
}
