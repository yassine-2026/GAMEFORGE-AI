export interface TrustedOriginOptions {
  allowCloudPreviewOrigins?: boolean;
  isDesktopRuntime?: boolean;
}

export function isTrustedOrigin(
  origin: string | undefined,
  hostHeader: string | undefined,
  options?: TrustedOriginOptions,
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

  // Cloud preview iframe origins (.googleusercontent.com, .run.app, .ai.studio)
  // are rejected in desktop/Tauri contexts and only trusted in web mode when explicitly opted in.
  const isDesktop =
    options?.isDesktopRuntime ??
    Boolean(
      (typeof globalThis !== 'undefined' &&
        (globalThis as { window?: { __TAURI_INTERNALS__?: unknown } }).window?.__TAURI_INTERNALS__) ||
        (typeof process !== 'undefined' &&
          (process.env.TAURI_ENV_PLATFORM || process.env.GAMEFORGE_DESKTOP === 'true')),
    );
  const allowCloudPreview =
    options?.allowCloudPreviewOrigins ??
    (typeof process !== 'undefined' && process.env.ALLOW_CLOUD_PREVIEW_ORIGINS === 'true');

  if (
    !isDesktop &&
    allowCloudPreview &&
    (originHost.endsWith('.googleusercontent.com') ||
      originHost.endsWith('.run.app') ||
      originHost.endsWith('.ai.studio'))
  ) {
    return parsed.protocol === 'https:';
  }

  return false;
}
