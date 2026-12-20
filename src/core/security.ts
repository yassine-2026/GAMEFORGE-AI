export function isTrustedOrigin(
  origin: string | undefined,
  hostHeader: string | undefined,
): boolean {
  if (!origin) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const hostOnly = (hostHeader ?? '').split(':')[0].toLowerCase();
  const originHost = parsed.hostname.toLowerCase();

  if (
    originHost === 'localhost' ||
    originHost === '127.0.0.1' ||
    originHost === '::1' ||
    originHost === 'tauri.localhost'
  ) {
    return true;
  }

  if (hostOnly && originHost === hostOnly) {
    return true;
  }

  // Allow AI Studio / Cloud Run preview iframe origins when explicitly hosted there
  if (
    originHost.endsWith('.googleusercontent.com') ||
    originHost.endsWith('.run.app') ||
    originHost.endsWith('.ai.studio')
  ) {
    return parsed.protocol === 'https:';
  }

  return false;
}
