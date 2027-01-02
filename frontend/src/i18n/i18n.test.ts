import { describe, expect, it } from 'vitest';
import { vi } from './vi.ts';
import { en } from './en.ts';
import {
  formatDateTime,
  formatRelativeTime,
  translate,
  translateErrorCode,
  type TranslationKey,
} from './index.ts';

function extractTokens(text: string): string[] {
  const matches = Array.from(text.matchAll(/\{([a-zA-Z0-9_]+)\}/g));
  return matches.map((m) => m[1]!).sort();
}

describe('i18n VI & EN dictionaries', () => {
  it('has identical keys in VI and EN with no empty strings', () => {
    const viKeys = Object.keys(vi).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys).toEqual(viKeys);
    expect(viKeys.length).toBeGreaterThan(150);

    for (const key of viKeys as TranslationKey[]) {
      expect(vi[key].trim().length, `VI key ${key} empty`).toBeGreaterThan(0);
      expect(en[key].trim().length, `EN key ${key} empty`).toBeGreaterThan(0);
    }
  });

  it('preserves identical interpolation placeholders across VI and EN', () => {
    for (const key of Object.keys(vi) as TranslationKey[]) {
      expect(extractTokens(en[key]), `Placeholder mismatch on ${key}`).toEqual(
        extractTokens(vi[key]),
      );
    }
  });

  it('contains zero out-of-scope legacy farm keywords', () => {
    const banned = /\b(facebook|farmkit|addcookiefb|live\/die|lua engine)\b/i;
    for (const key of Object.keys(vi) as TranslationKey[]) {
      expect(banned.test(vi[key]), `VI key ${key} has banned term`).toBe(false);
      expect(banned.test(en[key]), `EN key ${key} has banned term`).toBe(false);
    }
  });

  it('interpolates parameters and translates all documented OpenAPI error codes', () => {
    expect(
      translate('vi', 'pagination.summary', { from: 1, to: 25, total: 80 }),
    ).toContain('1–25');
    expect(
      translate('en', 'pagination.summary', { from: 1, to: 25, total: 80 }),
    ).toBe('Showing 1–25 of 80');

    const codes = [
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
    ];
    for (const code of codes) {
      const viMsg = translateErrorCode('vi', code);
      const enMsg = translateErrorCode('en', code);
      expect(viMsg).not.toBe(translate('vi', 'error.UNKNOWN_ERROR'));
      expect(enMsg).not.toBe(translate('en', 'error.UNKNOWN_ERROR'));
    }
    expect(translateErrorCode('en', 'NON_EXISTENT_CODE')).toBe(
      translate('en', 'error.UNKNOWN_ERROR'),
    );
  });

  it('formats locale dates and relative times cleanly', () => {
    const now = new Date('2027-01-02T12:00:00.000Z').getTime();
    const fiveMinAgo = new Date(now - 5 * 60_000).toISOString();
    expect(formatDateTime(fiveMinAgo, 'vi')).toContain('2027');
    expect(formatDateTime(fiveMinAgo, 'en')).toContain('2027');
    expect(formatRelativeTime(fiveMinAgo, 'en', now)).toContain('5');
    expect(formatRelativeTime(null, 'vi', now)).toBe(translate('vi', 'common.never'));
  });
});
