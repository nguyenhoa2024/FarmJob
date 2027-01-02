import test from 'node:test'
import assert from 'node:assert/strict'
import { guard, parseImport } from '../src/import.ts'
import { csv } from '../src/routes/context.ts'

const parse = (content: string, format = 'csv') => parseImport({ content, format, kind: 'accounts' })
test('CSV BOM, CRLF, quoted separators, newlines, accents and literal formula escapes', () => {
  for (const sep of [',', ';', '\t']) {
    const [a, b] = parse('\uFEFFuid' + sep + 'name\r\n00001' + sep + '"Mẫu ""A""' + sep + '\r\nB"\r\n00001' + sep + 'B')
    assert.equal(a.uid, '00001')
    assert.equal(a.row.name, 'Mẫu "A"' + sep + '\r\nB')
    assert.equal(b.code, 'DUPLICATE_IN_FILE')
  }
  for (const name of ['=2+3', ' @a', '-1', '+x', "'=2", "''+1"]) {
    const text = csv([{ uid: '00001', name }], ['uid', 'name'])
    assert.match(text, /,"'/)
    assert.equal(parse(text)[0].row.name, name)
  }
  assert.throws(() => parse('uid,name\n00123,"bad'), /UNREADABLE_FILE/)
  assert.throws(() => parse('12345|A|B', 'txt'), /UNREADABLE_FILE/)
  assert.equal(parse('[{"uid":12345}]', 'json')[0].code, 'INVALID_UID')
})
test('20,000 records and cap', () => {
  const text = Array.from({ length: 20000 }, (_, i) => String(10000 + i)).join('\r\n')
  assert.equal(parse(text, 'txt').length, 20000)
  assert.throws(() => parse(text + '\n12345', 'txt'), /TOO_MANY_ROWS/)
})
test('forbidden columns or values reject the whole file', () => {
  for (const key of ['password', 'Pass', 'Mật khẩu', 'mat_khau', 'cookie', 'access-token', '2fa', 'secret', 'session']) {
    assert.throws(() => parse('uid,name,' + key + '\n12345,A,B'), /FORBIDDEN_FIELD/)
    assert.throws(() => parse(JSON.stringify([{ uid: '12345', [key]: 'x' }]), 'json'), /FORBIDDEN_FIELD/)
  }
  for (const v of ['c_user=1', 'xs=s', 'datr=x', 'EAA' + 'x'.repeat(24), 'ABCD2345'.repeat(4), 'aB91+/'.repeat(8)]) {
    assert.throws(() => parse('uid,name\n00123,A\n12345,' + v), /FORBIDDEN_FIELD/)
  }
  guard('Đã bàn giao cho chị Hương ngày 12/3, chờ xác nhận nhóm B.')
})
