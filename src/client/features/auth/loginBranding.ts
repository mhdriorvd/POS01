import { useEffect, useState } from 'react';
import { authApi, type LoginBrandingDto } from '../../lib/api';

export const LOGIN_BRANDING_STORAGE_KEY = 'pos01_login_branding_v1';

function isBranding(value: unknown): value is LoginBrandingDto {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === 'string' &&
    candidate.name.trim().length > 0 &&
    (candidate.logoUrl === null || typeof candidate.logoUrl === 'string')
  );
}

export function readCachedLoginBranding(): LoginBrandingDto | null {
  try {
    const raw = window.localStorage.getItem(LOGIN_BRANDING_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isBranding(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedLoginBranding(branding: LoginBrandingDto | null): void {
  try {
    if (branding) {
      window.localStorage.setItem(LOGIN_BRANDING_STORAGE_KEY, JSON.stringify(branding));
    } else {
      window.localStorage.removeItem(LOGIN_BRANDING_STORAGE_KEY);
    }
  } catch {
    // Private mode or full storage: the login screen falls back to the product name.
  }
}

/**
 * Outlet name and logo for the login screen. Starts from the last known value so the
 * tablet still shows the cafe identity while offline, then refreshes from the server.
 */
export function useLoginBranding(): LoginBrandingDto | null {
  const [branding, setBranding] = useState<LoginBrandingDto | null>(readCachedLoginBranding);

  useEffect(() => {
    let cancelled = false;
    authApi
      .branding()
      .then((result) => {
        if (cancelled) return;
        const next = isBranding(result.branding) ? result.branding : null;
        writeCachedLoginBranding(next);
        setBranding(next);
      })
      .catch(() => {
        // Offline or server unreachable: keep the cached branding.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return branding;
}
