import type { DataKind, ImportFormat } from '../types/api.ts';

export const MAX_IMPORT_CONTENT_LENGTH = 5_000_000;

export function detectImportFormat(fileName: string): ImportFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.txt')) return 'txt';
  return null;
}

export interface Utf8DecodeResult {
  ok: true;
  text: string;
}

export interface Utf8DecodeError {
  ok: false;
  reason: 'INVALID_UTF8' | 'TOO_LARGE';
}

export function decodeUtf8Bytes(
  bytes: Uint8Array,
): Utf8DecodeResult | Utf8DecodeError {
  // Reject UTF-16 BOMs or embedded NUL bytes (binary/UTF-16 files)
  if (
    (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff)
  ) {
    return { ok: false, reason: 'INVALID_UTF8' };
  }
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x00) {
      return { ok: false, reason: 'INVALID_UTF8' };
    }
  }
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = decoder.decode(bytes);
    // Strip UTF-8 BOM if present
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    if (text.length > MAX_IMPORT_CONTENT_LENGTH) {
      return { ok: false, reason: 'TOO_LARGE' };
    }
    return { ok: true, text };
  } catch {
    return { ok: false, reason: 'INVALID_UTF8' };
  }
}

export async function readFileAsUtf8(
  file: File,
): Promise<Utf8DecodeResult | Utf8DecodeError> {
  if (file.size > MAX_IMPORT_CONTENT_LENGTH + 4) {
    return { ok: false, reason: 'TOO_LARGE' };
  }
  const buf = await file.arrayBuffer();
  return decodeUtf8Bytes(new Uint8Array(buf));
}

export function buildImportTemplate(
  kind: DataKind,
  format: ImportFormat,
): { filename: string; content: string; mimeType: string } {
  if (kind === 'accounts') {
    if (format === 'txt') {
      return {
        filename: 'accounts-template.txt',
        mimeType: 'text/plain;charset=utf-8;',
        content: [
          '100001234567890|Primary Brand Account',
          '100009876543210|Regional Support Account',
        ].join('\n'),
      };
    }
    if (format === 'json') {
      return {
        filename: 'accounts-template.json',
        mimeType: 'application/json;charset=utf-8;',
        content: JSON.stringify(
          [
            {
              uid: '100001234567890',
              name: 'Primary Brand Account',
              status: 'AUTHORIZED',
              group: 'Main Team',
              note: 'Verified owner record',
            },
            {
              uid: '100009876543210',
              name: 'Regional Support Account',
              status: 'PENDING',
              group: 'Support',
              note: '',
            },
          ],
          null,
          2,
        ),
      };
    }
    return {
      filename: 'accounts-template.csv',
      mimeType: 'text/csv;charset=utf-8;',
      content: [
        'uid,name,status,group,note',
        '100001234567890,Primary Brand Account,AUTHORIZED,Main Team,Verified owner record',
        '100009876543210,Regional Support Account,PENDING,Support,',
      ].join('\n'),
    };
  }

  // Pages templates
  if (format === 'txt') {
    return {
      filename: 'pages-template.txt',
      mimeType: 'text/plain;charset=utf-8;',
      content: [
        '200001234567890|Official Store Page',
        '200009876543210|Customer Care Page',
      ].join('\n'),
    };
  }
  if (format === 'json') {
    return {
      filename: 'pages-template.json',
      mimeType: 'application/json;charset=utf-8;',
      content: JSON.stringify(
        [
          {
            uid: '200001234567890',
            name: 'Official Store Page',
            status: 'AUTHORIZED',
            account_uid: '100001234567890',
            note: 'Primary storefront',
          },
          {
            uid: '200009876543210',
            name: 'Customer Care Page',
            status: 'PENDING',
            account_uid: '',
            note: '',
          },
        ],
        null,
        2,
      ),
    };
  }
  return {
    filename: 'pages-template.csv',
    mimeType: 'text/csv;charset=utf-8;',
    content: [
      'uid,name,status,account_uid,note',
      '200001234567890,Official Store Page,AUTHORIZED,100001234567890,Primary storefront',
      '200009876543210,Customer Care Page,PENDING,,',
    ].join('\n'),
  };
}

export function formatDurationSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function shortenId(value: string | null | undefined, head = 8, tail = 4): string {
  if (!value) return '—';
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}
