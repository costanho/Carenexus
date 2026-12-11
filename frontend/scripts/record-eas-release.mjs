import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const COMMIT = /^[a-f0-9]{40}$/;

function httpsArchive(url) {
  return typeof url === 'string' && URL.canParse(url) && new URL(url).protocol === 'https:';
}

export function recordEasRelease(builds, { commit, profile, projectId, iosBundleId, androidPackage }) {
  if (profile !== 'staging' && profile !== 'production') throw new Error('Select staging or production');
  if (!COMMIT.test(commit ?? '')) throw new Error('Supply the full source commit SHA');
  if (!UUID.test(projectId ?? '') || !iosBundleId?.trim() || !androidPackage?.trim()) {
    throw new Error('Set the approved Expo project and the two app identifiers');
  }

  const ios = builds.find(build => build?.platform === 'IOS');
  const android = builds.find(build => build?.platform === 'ANDROID');
  if (builds.length !== 2 || !ios || !android || ios.id === android.id) {
    throw new Error('Supply one iOS and one Android EAS build');
  }

  const distribution = profile === 'staging' ? 'INTERNAL' : 'STORE';
  const evidence = {};
  for (const [platform, build, appIdentifier] of [['ios', ios, iosBundleId], ['android', android, androidPackage]]) {
    const requireBuildField = (valid, message) => {
      if (!valid) throw new Error(`${platform}: ${message}`);
    };
    requireBuildField(UUID.test(build.id ?? '') && build.status === 'FINISHED', 'a finished EAS build is required');
    requireBuildField(platform !== 'ios' || build.isForIosSimulator === false,
      'a physical iOS device build is required and simulator builds are rejected');
    requireBuildField(build.gitCommitHash === commit, 'source commit does not match');
    requireBuildField(build.app?.id === projectId, 'Expo project does not match');
    requireBuildField(build.buildProfile === profile, 'build profile does not match');
    requireBuildField(build.distribution === distribution, 'distribution does not match the selected profile');
    requireBuildField(build.appIdentifier === appIdentifier, 'app identifier does not match');
    requireBuildField(httpsArchive(build.artifacts?.applicationArchiveUrl ?? build.artifacts?.buildUrl),
      'an HTTPS application archive link is required');
    requireBuildField(typeof build.appVersion === 'string' && build.appVersion.trim() &&
      typeof build.appBuildVersion === 'string' && build.appBuildVersion.trim(), 'build version information is missing');

    evidence[platform] = { id: build.id, appIdentifier, version: build.appVersion, buildVersion: build.appBuildVersion };
  }
  return { commit, profile, distribution, projectId, builds: evidence };
}

function readBuild(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Could not read EAS build JSON. Use `eas build:view <id> --json`.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [profile, commit, iosFile, androidFile] = process.argv.slice(2);
  if (!iosFile || !androidFile) {
    throw new Error('Usage: node scripts/record-eas-release.mjs <profile> <commit> <ios.json> <android.json>');
  }
  const receipt = recordEasRelease([readBuild(iosFile), readBuild(androidFile)], {
    commit,
    profile,
    projectId: process.env.CARENEXUS_EAS_PROJECT_ID,
    iosBundleId: process.env.CARENEXUS_IOS_BUNDLE_ID,
    androidPackage: process.env.CARENEXUS_ANDROID_PACKAGE,
  });
  console.log(JSON.stringify(receipt, null, 2));
}
