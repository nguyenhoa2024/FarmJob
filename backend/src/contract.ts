import { parse } from 'yaml'
import { readFileSync } from 'node:fs'
import { Ajv } from 'ajv'
import formats from 'ajv-formats'
import type { Row } from './db.ts'
export const spec = parse(readFileSync(new URL('../../docs/openapi.yaml', import.meta.url), 'utf8'))
const validator = new Ajv({ strict: false, allowUnionTypes: true })
formats.default(validator)
export function expand(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema
  if (schema.$ref) return expand(schema.$ref.split('/').slice(1).reduce((o: Row, k: string) => o[k], spec))
  if (Array.isArray(schema)) return schema.map(expand)
  return Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, expand(v)]))
}
export const validEvent = validator.compile<Row>(spec.components.schemas.DeviceEvent)
export function validation(path: string, method: string) {
  const op = expand(spec.paths[path][method])
  const body = op.requestBody?.content['application/json'].schema
  if (path.endsWith('/batch')) body.properties.events.items = {}
  const check = body && validator.compile(body)
  const props: Row = {}
  const source = path.endsWith('/export.csv') ? expand(spec.paths[path.split('/export')[0]].get) : op
  for (const p of source.parameters ?? []) if (p.in === 'query') props[p.name] = p.schema
  const query = validator.compile({ type: 'object', properties: props, additionalProperties: false })
  return (b: unknown, q: Row) => {
    for (const k of Object.keys(q)) {
      if (typeof q[k] !== 'string') return false
      if (props[k]?.type === 'integer' && /^\d+$/.test(q[k])) q[k] = Number(q[k])
      if (props[k]?.type === 'boolean' && ['true', 'false'].includes(q[k])) q[k] = q[k] === 'true'
    }
    return query(q) && (check ? check(b) : b === undefined)
  }
}
