/** A same-origin HTTPS address for handing a native workflow to the CareNexus web app. */
export function publicWebUrl(relativePath: string): string | null {
  const configured = process.env.EXPO_PUBLIC_WEB_URL;
  if (!configured || !relativePath.startsWith('/') || relativePath.startsWith('//')) return null;
  try {
    const base = new URL(configured);
    if (base.protocol !== 'https:' || base.username || base.password) return null;
    const target = new URL(relativePath, base.origin);
    return target.origin === base.origin && !target.username && !target.password ? target.href : null;
  } catch {
    return null;
  }
}
