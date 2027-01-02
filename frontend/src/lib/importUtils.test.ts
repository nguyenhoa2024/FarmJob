import { describe, expect, it } from 'vitest';
import {
  buildImportTemplate,
  decodeUtf8Bytes,
  detectImportFormat,
  formatDurationSeconds,
  shortenId,
} from './importUtils.ts';
import { hasDataChange, onDataChanged } from './useLiveLoad.ts';
import type { SseBatchPatch } from '../types/api.ts';

describe('importUtils', () => {
  it('detects txt, csv, and json formats from file names', () => {
    expect(detectImportFormat('accounts.CSV')).toBe('csv');
    expect(detectImportFormat('list.txt')).toBe('txt');
    expect(detectImportFormat('pages.json')).toBe('json');
    expect(detectImportFormat('sheet.xlsx')).toBeNull();
  });

  it('decodes valid UTF-8 and rejects invalid byte sequences and UTF-16 BOM', () => {
    const valid = new TextEncoder().encode('\uFEFFuid,name\n100001,Trang chính\n');
    const okRes = decodeUtf8Bytes(valid);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.text.startsWith('uid,name')).toBe(true);
      expect(okRes.text).toContain('Trang chính');
    }

    // Invalid UTF-8 continuation bytes
    const badUtf8 = new Uint8Array([0xff, 0xfe, 0x31, 0x00]);
    expect(decodeUtf8Bytes(badUtf8)).toEqual({ ok: false, reason: 'INVALID_UTF8' });

    const brokenMultiByte = new Uint8Array([0x75, 0x69, 0x64, 0xc3, 0x28]);
    expect(decodeUtf8Bytes(brokenMultiByte)).toEqual({ ok: false, reason: 'INVALID_UTF8' });

    const nulByte = new Uint8Array([0x31, 0x30, 0x00, 0x32]);
    expect(decodeUtf8Bytes(nulByte)).toEqual({ ok: false, reason: 'INVALID_UTF8' });
  });

  it('generates safe browser templates with zero credential fields', () => {
    const forbidden = /\b(password|cookie|token|2fa|secret|c_user)\b/i;
    for (const kind of ['accounts', 'pages'] as const) {
      for (const fmt of ['txt', 'csv', 'json'] as const) {
        const tpl = buildImportTemplate(kind, fmt);
        expect(tpl.filename).toBe(`${kind}-template.${fmt}`);
        expect(tpl.content.length).toBeGreaterThan(10);
        expect(forbidden.test(tpl.content)).toBe(false);
        if (fmt === 'json') {
          const parsed = JSON.parse(tpl.content) as unknown[];
          expect(Array.isArray(parsed)).toBe(true);
          expect(parsed.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('formats connection durations and shortens device IDs cleanly', () => {
    expect(formatDurationSeconds(45)).toBe('45s');
    expect(formatDurationSeconds(125)).toBe('2m 5s');
    expect(formatDurationSeconds(7260)).toBe('2h 1m');
    expect(formatDurationSeconds(90_000)).toBe('1d 1h');
    expect(shortenId('00000000-0000-4000-8000-000000000001')).toBe('00000000…0001');
    expect(shortenId('short-id')).toBe('short-id');
  });

  it('matches data.changed patches cleanly via hasDataChange and onDataChanged', () => {
    const patch: SseBatchPatch = {
      devices: new Map(),
      alerts: new Map(),
      activities: [],
      metricsSample: null,
      overview: null,
      dataChanges: new Set(['accounts', 'sync']),
    };
    expect(hasDataChange(patch, ['accounts'])).toBe(true);
    expect(hasDataChange(patch, ['pages', 'groups'])).toBe(false);
    expect(onDataChanged(['pages', 'sync'], 250)(patch)).toBe(250);
    expect(onDataChanged(['devices'], 250)(patch)).toBeNull();
  });
});
