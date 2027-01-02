import { vi, type TranslationKey } from './vi.ts';
import { en } from './en.ts';

export type Language = 'vi' | 'en';
export type { TranslationKey };

export const dictionaries: Record<Language, Record<TranslationKey, string>> = {
  vi,
  en,
};

export function getInitialLanguage(): Language {
  if (typeof window === 'undefined') return 'vi';
  try {
    const saved = window.localStorage.getItem('fj_lang');
    if (saved === 'en' || saved === 'vi') return saved;
  } catch {
    // Ignore storage read errors
  }
  return 'vi';
}

export function persistLanguage(lang: Language): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem('fj_lang', lang);
    } catch {
      // Ignore storage write errors
    }
  }
}

export function translate(
  lang: Language,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = dictionaries[lang] ?? vi;
  const template = dict[key] ?? vi[key] ?? key;
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, token: string) => {
    const val = params[token];
    return val !== undefined ? String(val) : `{${token}}`;
  });
}

const KNOWN_ERROR_CODES = new Set<string>([
  'VALIDATION',
  'INVALID_CREDENTIALS',
  'WRONG_PASSWORD',
  'INVALID_STATE',
  'INVALID_CODE',
  'ALREADY_ENROLLED',
  'DEVICE_UNAUTHORIZED',
  'DEVICE_PENDING',
  'ID_CONFLICT',
  'INVALID_EVENT',
  'VERSION_CONFLICT',
  'USERNAME_TAKEN',
  'NAME_TAKEN',
  'UID_EXISTS',
  'FORBIDDEN_FIELD',
  'UNKNOWN_FIELD',
  'UNREADABLE_FILE',
  'TOO_MANY_ROWS',
  'NOT_CONFIGURED',
  'SYNC_RUNNING',
  'TOKEN_EXPIRED',
  'LAST_ADMIN',
  'BACKUP_RUNNING',
  'MODULE_DISABLED',
  'UNAUTHORIZED',
  'SESSION_EXPIRED',
  'CSRF',
  'CSRF_INVALID',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'NOT_READY',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
  'NETWORK_ERROR',
  'UNKNOWN_ERROR',
]);

export function translateErrorCode(lang: Language, code: string | undefined | null): string {
  const normalized = (code ?? '').trim().toUpperCase();
  if (KNOWN_ERROR_CODES.has(normalized)) {
    return translate(lang, `error.${normalized}` as TranslationKey);
  }
  return translate(lang, 'error.UNKNOWN_ERROR');
}

function getLocaleTag(lang: Language): string {
  return lang === 'vi' ? 'vi-VN' : 'en-US';
}

export function formatDateTime(iso: string | null | undefined, lang: Language): string {
  if (!iso) return translate(lang, 'common.none');
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(getLocaleTag(lang), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatShortTime(iso: string | null | undefined, lang: Language): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(getLocaleTag(lang), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatShortDateTime(iso: string | null | undefined, lang: Language): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(getLocaleTag(lang), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatRelativeTime(
  iso: string | null | undefined,
  lang: Language,
  nowMs: number = Date.now(),
): string {
  if (!iso) return translate(lang, 'common.never');
  const d = new Date(iso);
  const ts = d.getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.round((ts - nowMs) / 1000);
  const absSec = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(getLocaleTag(lang), { numeric: 'auto' });
  if (absSec < 60) return rtf.format(diffSec, 'second');
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute');
  const diffHour = Math.round(diffMin / 60);
  if (Math.abs(diffHour) < 48) return rtf.format(diffHour, 'hour');
  const diffDay = Math.round(diffHour / 24);
  return rtf.format(diffDay, 'day');
}
