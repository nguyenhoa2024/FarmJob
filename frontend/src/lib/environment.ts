import type { AppEnvironment } from '../types/api.ts';

export const ENVIRONMENT_STORAGE_KEY = 'fj_environment';

export function resolveEnvironment(value?: string | null): AppEnvironment {
  return value === 'staging' ? 'staging' : 'production';
}

export function getStoredEnvironment(): AppEnvironment {
  if (typeof window === 'undefined') return 'production';
  try {
    return resolveEnvironment(window.localStorage.getItem(ENVIRONMENT_STORAGE_KEY));
  } catch {
    return 'production';
  }
}

export function persistEnvironment(env: AppEnvironment): void {
  if (typeof window === 'undefined') return;
  try {
    if (env === 'staging') {
      window.localStorage.setItem(ENVIRONMENT_STORAGE_KEY, 'staging');
    } else {
      window.localStorage.removeItem(ENVIRONMENT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage write errors
  }
}

export function formatDocumentTitle(
  baseTitle: string,
  env: AppEnvironment,
  stagingLabel: string,
): string {
  return env === 'staging' ? `[${stagingLabel}] ${baseTitle}` : baseTitle;
}
