import type { Row } from './db.ts'
import { fail } from './routes/context.ts'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const sensitive = /password|passwd|passphrase|pass|pwd|matkhau|cookie|token|2fa|totp|secret|session|phiendangnhap|cuser|datr|authcode|twofactor|mabaomat|khoabimat|authorization|otp/
export function guard(s: unknown) {
  if (typeof s !== 'string') return
  if (/(?:c_user|xs|datr|fr|sessionid)\s*=|EAA[\w-]{10,}|\b[A-Z2-7]{24,}\b|[a-zA-Z0-9+/_-]{32,}={0,2}|eyJ[\w-]+\.[\w-]+\./i.test(s)
    || /\b(password|pass|pwd|mat\s*khau|cookie|token|2fa|secret|session|otp)\s*[:=]/.test(fold(s))) fail(400, 'FORBIDDEN_FIELD')
}
function records(text: string, sep: string) {
  const rows: string[][] = [], lines: number[] = []
  let line = 1, firstLine = 1
  let row: string[] = [], value = '', quoted = false, closed = false
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n'
    if (c === '\r' || c === '\n' && text[i-1] !== '\r') line++
    if (quoted) {
      if (c !== '"') value += c
      else if (text[i + 1] === '"') { value += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (c === sep || c === '\n' || c === '\r') {
      row.push(value); value = ''; closed = false
      if (c !== sep) {
        if (row.length > 1 || row[0]) {
          rows.push(row)
          lines.push(firstLine)
        }
        firstLine = line
        row = []
        if (c === '\r' && text[i + 1] === '\n') i++
      }
    } else if (closed || c === '"' && value) fail(400, 'UNREADABLE_FILE')
    else if (c === '"') quoted = true
    else value += c
    if (rows.length > 20001) fail(400, 'TOO_MANY_ROWS')
  }
  if (quoted) fail(400, 'UNREADABLE_FILE')
  return { rows, lines }
}
export function parseImport({ content, kind, format, file_name }: Row) {
  guard(file_name)
  const text = content.replace(/^\uFEFF/, '')
  const link = kind === 'accounts' ? 'group' : 'account_uid'
  const allowed = ['uid', 'name', 'status', 'note', link]
  function header(k: string) {
    if (sensitive.test(fold(k).replace(/[^a-z0-9]/g, ''))) fail(400, 'FORBIDDEN_FIELD')
  }
  let rows: Row[], numbers: number[] = []
  if (format === 'json') {
    // Inspect every literal, including overwritten keys and invalid nested rows.
    for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) {
      let value: string
      try { value = JSON.parse(match[0].replace(/:$/, '')) } catch { fail(400, 'UNREADABLE_FILE') }
      if (match[1]) header(value)
      guard(value)
    }
    try { rows = JSON.parse(text) } catch { fail(400, 'UNREADABLE_FILE') }
    if (!Array.isArray(rows)) fail(400, 'UNREADABLE_FILE')
  } else {
    const csv = format === 'csv'
    const { rows: data, lines } = records(text, csv ? text.split(/[\r\n]/, 1)[0].match(/[,;\t]/)?.[0] ?? ',' : '|')
    numbers = lines
    if (!csv && data.length && !/^\d+$/.test(data[0][0].trim())) data[0].forEach(header)
    const keys = csv ? (data.shift() ?? []).map(s => s.trim().toLowerCase()) : ['uid', 'name']
    keys.forEach(header)
    for (const cells of data) cells.forEach(guard)
    if (csv) {
      numbers.shift()
      if (!keys.includes('uid') || new Set(keys).size !== keys.length) fail(400, 'UNREADABLE_FILE')
      if (keys.some(k => !allowed.includes(k))) fail(400, 'UNKNOWN_FIELD')
    }
    rows = data.map(cells => {
      if (cells.length > keys.length) fail(400, csv ? 'UNKNOWN_FIELD' : 'UNREADABLE_FILE')
      return Object.fromEntries(cells.map((v, i) => [keys[i], csv ? v.replace(/^'(?='*\s*[=+@-])/, '') : v.trim()]))
    })
  }
  if (!rows.length) fail(400, 'UNREADABLE_FILE')
  if (rows.length > 20000) fail(400, 'TOO_MANY_ROWS')
  const seen = new Set<string>()
  return rows.map((row, i) => {
    const line = numbers[i] ?? i + 1
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      guard(row)
      return { line, uid: null, code: 'INVALID_ROW', row: {} as Row }
    }
    if (Object.keys(row).some(k => !allowed.includes(k))) fail(400, 'UNKNOWN_FIELD')
    const uid = typeof row.uid === 'string' && /^\d{5,20}$/.test(row.uid) ? row.uid : null
    const bad = (k: string, n: number) => k in row && (typeof row[k] !== 'string' || [...row[k]].length > n)
    const code = !uid ? 'INVALID_UID' : seen.has(uid) ? 'DUPLICATE_IN_FILE' : bad('name', 120) ? 'INVALID_NAME' :
      bad('note', 500) ? 'INVALID_NOTE' : bad('group', 60) ? 'INVALID_GROUP' :
        'status' in row && !['AUTHORIZED', 'REVOKED', 'PENDING', 'EXPIRED'].includes(row.status) ? 'INVALID_STATUS' :
          'account_uid' in row && typeof row.account_uid !== 'string' ? 'INVALID_ROW' : null
    if (uid) seen.add(uid)
    return { line, uid, code, row }
  })
}
