const accountPaths = require('./config/mobile-account-paths.json');

function required(name, input, pattern) {
  const value = input?.trim();
  if (!value || !pattern.test(value)) {
    throw new Error(`Set a valid ${name} for the CareNexus mobile build.`);
  }
  return value;
}

function httpsOrigin(name, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Set ${name} to the approved HTTPS origin for this mobile build.`);
  }
  if ((value !== url.origin && value !== `${url.origin}/`) || url.protocol !== 'https:' || url.port) {
    throw new Error(`Set ${name} to a bare HTTPS origin on the default port.`);
  }
  return url;
}

module.exports = ({ config }) => {
  const environment = process.env.CARENEXUS_MOBILE_ENVIRONMENT || 'development';
  if (environment === 'development') return config;
  if (environment !== 'staging' && environment !== 'production') {
    throw new Error('CARENEXUS_MOBILE_ENVIRONMENT must be development, staging or production.');
  }

  httpsOrigin('EXPO_PUBLIC_API_URL', process.env.EXPO_PUBLIC_API_URL);
  const web = httpsOrigin('EXPO_PUBLIC_WEB_URL', process.env.EXPO_PUBLIC_WEB_URL);
  const bundleIdentifier = required('CARENEXUS_IOS_BUNDLE_ID', process.env.CARENEXUS_IOS_BUNDLE_ID,
    /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/);
  const androidPackage = required('CARENEXUS_ANDROID_PACKAGE', process.env.CARENEXUS_ANDROID_PACKAGE,
    /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
  if (bundleIdentifier === 'com.anonymous.frontend' || androidPackage === 'com.anonymous.frontend') {
    throw new Error('Use the app identifiers registered to the CareNexus release accounts.');
  }
  const projectIdInput = process.env.CARENEXUS_EAS_PROJECT_ID?.trim();
  const projectId = projectIdInput && required('CARENEXUS_EAS_PROJECT_ID', projectIdInput,
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
  const staging = environment === 'staging';
  const googleServicesFile = process.env.CARENEXUS_ANDROID_GOOGLE_SERVICES_FILE?.trim();

  return {
    ...config,
    name: staging ? 'CareNexus Staging' : 'CareNexus',
    slug: 'carenexus',
    scheme: staging ? 'carenexus-staging' : 'carenexus',
    ios: { ...config.ios, bundleIdentifier, associatedDomains: [`applinks:${web.hostname}`] },
    android: {
      ...config.android,
      package: androidPackage,
      ...(googleServicesFile ? { googleServicesFile } : {}),
      intentFilters: [{
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: accountPaths.map(path => ({ scheme: 'https', host: web.hostname, path })),
      }],
    },
    extra: projectId ? { ...config.extra, eas: { ...config.extra?.eas, projectId } } : config.extra,
  };
};
