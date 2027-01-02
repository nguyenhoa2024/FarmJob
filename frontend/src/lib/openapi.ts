export interface ResolvedParameter {
  name: string;
  location: string;
  required: boolean;
  typeLabel: string;
  description: string;
}

export interface SchemaFieldRow {
  path: string;
  typeLabel: string;
  required: boolean;
  constraints: string;
  description: string;
}

export interface ResolvedResponseDoc {
  status: string;
  description: string;
  contentType: string | null;
  schema: Record<string, unknown> | null;
  fields: SchemaFieldRow[];
}

export interface ApiOperationDoc {
  id: string;
  path: string;
  method: string;
  summary: string;
  authKind: 'public' | 'device' | 'session';
  role: string;
  parameters: ResolvedParameter[];
  requestContentType: string | null;
  requestSchema: Record<string, unknown> | null;
  requestFields: SchemaFieldRow[];
  requestExample: string | null;
  responses: ResolvedResponseDoc[];
  responseExample: string | null;
  errorCodes: string[];
}

export interface ApiPathGroup {
  path: string;
  operations: ApiOperationDoc[];
}

const HTTP_METHODS = ['get', 'post', 'patch', 'put', 'delete'] as const;

export function isDeviceModulePath(apiPath: string): boolean {
  return (
    apiPath.startsWith('/device') ||
    apiPath.startsWith('/enrollment-codes')
  );
}

function lookupPointer(root: Record<string, unknown>, ref: string): unknown {
  if (!ref.startsWith('#/')) return undefined;
  const parts = ref
    .slice(2)
    .split('/')
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = root;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function resolveOpenApiNode(
  node: unknown,
  root: Record<string, unknown>,
  seenRefs: Set<string> = new Set(),
): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    return node.map((item) => resolveOpenApiNode(item, root, seenRefs));
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.$ref === 'string') {
    const ref = obj.$ref;
    if (seenRefs.has(ref)) {
      return { type: 'object', description: `Circular ref ${ref}` };
    }
    const target = lookupPointer(root, ref);
    if (target === undefined) {
      return { type: 'unknown', description: `Unresolved ref ${ref}` };
    }
    const nextSeen = new Set(seenRefs);
    nextSeen.add(ref);
    const resolvedTarget = resolveOpenApiNode(target, root, nextSeen);
    const restEntries = Object.entries(obj).filter(([k]) => k !== '$ref');
    if (
      restEntries.length > 0 &&
      resolvedTarget &&
      typeof resolvedTarget === 'object' &&
      !Array.isArray(resolvedTarget)
    ) {
      const overrides = Object.fromEntries(
        restEntries.map(([k, v]) => [k, resolveOpenApiNode(v, root, nextSeen)]),
      );
      return { ...(resolvedTarget as Record<string, unknown>), ...overrides };
    }
    return resolvedTarget;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = resolveOpenApiNode(v, root, seenRefs);
  }
  return out;
}

export function describeSchemaType(schema: Record<string, unknown> | null | undefined): string {
  if (!schema) return 'any';
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((v) => String(v)).join(' | ');
  }
  if (Array.isArray(schema.oneOf)) {
    return schema.oneOf
      .map((s) =>
        s && typeof s === 'object'
          ? describeSchemaType(s as Record<string, unknown>)
          : 'unknown',
      )
      .join(' | ');
  }
  const rawType = schema.type;
  if (Array.isArray(rawType)) {
    return rawType.map(String).join(' | ');
  }
  if (rawType === 'array') {
    const items =
      schema.items && typeof schema.items === 'object'
        ? describeSchemaType(schema.items as Record<string, unknown>)
        : 'any';
    return `${items}[]`;
  }
  if (typeof rawType === 'string') {
    if (typeof schema.format === 'string') {
      return `${rawType} (${schema.format})`;
    }
    return rawType;
  }
  if (schema.properties && typeof schema.properties === 'object') {
    return 'object';
  }
  return 'object';
}

function describeConstraints(schema: Record<string, unknown>): string {
  const parts: string[] = [];
  if (schema.default !== undefined) parts.push(`default=${JSON.stringify(schema.default)}`);
  if (typeof schema.minLength === 'number') parts.push(`minLen=${schema.minLength}`);
  if (typeof schema.maxLength === 'number') parts.push(`maxLen=${schema.maxLength}`);
  if (typeof schema.minimum === 'number') parts.push(`min=${schema.minimum}`);
  if (typeof schema.maximum === 'number') parts.push(`max=${schema.maximum}`);
  if (typeof schema.minItems === 'number') parts.push(`minItems=${schema.minItems}`);
  if (typeof schema.maxItems === 'number') parts.push(`maxItems=${schema.maxItems}`);
  if (typeof schema.pattern === 'string') parts.push(`pattern=${schema.pattern}`);
  return parts.join(', ');
}

export function flattenSchemaFields(
  schema: Record<string, unknown> | null | undefined,
  prefix = '',
  depth = 0,
): SchemaFieldRow[] {
  if (!schema || depth > 3) return [];

  // Unwrap object inside array or oneOf
  if (schema.type === 'array' && schema.items && typeof schema.items === 'object') {
    const itemSchema = schema.items as Record<string, unknown>;
    return flattenSchemaFields(itemSchema, prefix ? `${prefix}[]` : '[]', depth + 1);
  }

  const props =
    schema.properties && typeof schema.properties === 'object'
      ? (schema.properties as Record<string, unknown>)
      : null;

  if (!props) return [];

  const requiredSet = new Set<string>(
    Array.isArray(schema.required) ? schema.required.map(String) : [],
  );

  const rows: SchemaFieldRow[] = [];
  for (const [propName, propVal] of Object.entries(props)) {
    if (!propVal || typeof propVal !== 'object') continue;
    const propSchema = propVal as Record<string, unknown>;
    const fieldPath = prefix ? `${prefix}.${propName}` : propName;
    rows.push({
      path: fieldPath,
      typeLabel: describeSchemaType(propSchema),
      required: requiredSet.has(propName),
      constraints: describeConstraints(propSchema),
      description: typeof propSchema.description === 'string' ? propSchema.description : '',
    });

    if (
      (propSchema.properties && typeof propSchema.properties === 'object') ||
      (propSchema.type === 'array' &&
        propSchema.items &&
        typeof propSchema.items === 'object' &&
        (propSchema.items as Record<string, unknown>).properties)
    ) {
      rows.push(...flattenSchemaFields(propSchema, fieldPath, depth + 1));
    }
  }
  return rows;
}

function generateExample(schema: Record<string, unknown> | null | undefined, depth = 0): unknown {
  if (!schema || depth > 3) return null;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  const t = schema.type;
  if (t === 'string') {
    if (schema.format === 'date-time') return '2027-01-01T00:00:00.000Z';
    if (typeof schema.pattern === 'string' && schema.pattern.includes('\\d')) return '1234567890';
    return '';
  }
  if (t === 'integer' || t === 'number') return typeof schema.default === 'number' ? schema.default : 1;
  if (t === 'boolean') return typeof schema.default === 'boolean' ? schema.default : false;
  if (t === 'array') {
    const items = schema.items && typeof schema.items === 'object' ? schema.items as Record<string, unknown> : null;
    const item = generateExample(items, depth + 1);
    return item !== null ? [item] : [];
  }
  if (schema.properties && typeof schema.properties === 'object') {
    const obj: Record<string, unknown> = {};
    const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
    for (const [k, v] of Object.entries(schema.properties as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const ps = v as Record<string, unknown>;
      if (/password|secret|token|cipher/i.test(k)) continue;
      if (required.has(k) || Object.keys(schema.properties as object).length <= 6) {
        obj[k] = generateExample(ps, depth + 1);
      }
    }
    return obj;
  }
  return null;
}

const ROLE_MAP: Record<string, string> = {};

function detectRole(path: string, method: string): string {
  if (path.startsWith('/integrations') || (method === 'delete' && path !== '/groups/{id}') || path === '/system/backups' || path.startsWith('/users') || path === '/activity/export.csv' || (path === '/settings' && method === 'patch')) return 'admin';
  if (path === '/imports' || path === '/enrollment-codes' || path.endsWith('/export.csv') || (method !== 'get' && /^\/(accounts|pages|groups|devices|alerts)/.test(path))) return 'operator';
  return 'viewer';
}

export function extractApiPathGroups(
  rawDoc: unknown,
  options: { devicesEnabled: boolean; search?: string },
): {
  title: string;
  version: string;
  baseUrl: string;
  groups: ApiPathGroup[];
  totalOperations: number;
} {
  if (!rawDoc || typeof rawDoc !== 'object') {
    return {
      title: 'OpenAPI',
      version: '',
      baseUrl: '/api/v1',
      groups: [],
      totalOperations: 0,
    };
  }

  const doc = rawDoc as Record<string, unknown>;
  const info = (doc.info as Record<string, unknown> | undefined) ?? {};
  const servers = Array.isArray(doc.servers) ? doc.servers : [];
  const firstServer = (servers[0] as Record<string, unknown> | undefined) ?? {};
  const defaultSecurity = Array.isArray(doc.security) ? doc.security : [];

  const title = typeof info.title === 'string' ? info.title : 'FarmJob Console API';
  const version = typeof info.version === 'string' ? info.version : '1.1.0';
  const baseUrl = typeof firstServer.url === 'string' ? firstServer.url : '/api/v1';

  const pathsObj =
    doc.paths && typeof doc.paths === 'object'
      ? (doc.paths as Record<string, unknown>)
      : {};

  const needle = (options.search ?? '').trim().toLowerCase();
  const groups: ApiPathGroup[] = [];
  let totalOperations = 0;

  for (const [apiPath, rawPathItem] of Object.entries(pathsObj)) {
    if (!options.devicesEnabled && isDeviceModulePath(apiPath)) {
      continue;
    }
    if (!rawPathItem || typeof rawPathItem !== 'object') continue;

    const resolvedPathItem = resolveOpenApiNode(rawPathItem, doc) as Record<
      string,
      unknown
    >;
    const pathParams = Array.isArray(resolvedPathItem.parameters)
      ? (resolvedPathItem.parameters as Array<Record<string, unknown>>)
      : [];

    const operations: ApiOperationDoc[] = [];

    for (const method of HTTP_METHODS) {
      const rawOp = resolvedPathItem[method];
      if (!rawOp || typeof rawOp !== 'object') continue;
      const op = rawOp as Record<string, unknown>;

      const opParams = Array.isArray(op.parameters)
        ? (op.parameters as Array<Record<string, unknown>>)
        : [];

      // Merge path & operation parameters by (in, name)
      const paramMap = new Map<string, ResolvedParameter>();
      for (const p of [...pathParams, ...opParams]) {
        if (!p || typeof p !== 'object') continue;
        const name = typeof p.name === 'string' ? p.name : '';
        const loc = typeof p.in === 'string' ? p.in : 'query';
        if (!name) continue;
        const pSchema =
          p.schema && typeof p.schema === 'object'
            ? (p.schema as Record<string, unknown>)
            : null;
        const constraints = pSchema ? describeConstraints(pSchema) : '';
        const rawDesc = typeof p.description === 'string' ? p.description : '';
        paramMap.set(`${loc}:${name}`, {
          name,
          location: loc,
          required: Boolean(p.required) || loc === 'path',
          typeLabel: describeSchemaType(pSchema),
          description: [rawDesc, constraints].filter(Boolean).join(' · '),
        });
      }

      const secList = Array.isArray(op.security)
        ? (op.security as Array<Record<string, unknown>>)
        : (defaultSecurity as Array<Record<string, unknown>>);

      let authKind: 'public' | 'device' | 'session' = 'session';
      if (secList.length === 0) {
        authKind = 'public';
      } else if (secList[0] && 'device' in secList[0]) {
        authKind = 'device';
      }

      // Request body
      let requestContentType: string | null = null;
      let requestSchema: Record<string, unknown> | null = null;
      if (op.requestBody && typeof op.requestBody === 'object') {
        const rb = op.requestBody as Record<string, unknown>;
        if (rb.content && typeof rb.content === 'object') {
          const contentEntries = Object.entries(
            rb.content as Record<string, unknown>,
          );
          if (contentEntries[0]) {
            requestContentType = contentEntries[0][0];
            const media = contentEntries[0][1] as Record<string, unknown> | undefined;
            if (media?.schema && typeof media.schema === 'object') {
              requestSchema = media.schema as Record<string, unknown>;
            }
          }
        }
      }
      const requestFields = flattenSchemaFields(requestSchema);

      // Responses
      const responses: ResolvedResponseDoc[] = [];
      if (op.responses && typeof op.responses === 'object') {
        for (const [status, rawResp] of Object.entries(
          op.responses as Record<string, unknown>,
        )) {
          if (!rawResp || typeof rawResp !== 'object') continue;
          const respObj = rawResp as Record<string, unknown>;
          const description =
            typeof respObj.description === 'string' ? respObj.description : '';
          let contentType: string | null = null;
          let respSchema: Record<string, unknown> | null = null;
          if (respObj.content && typeof respObj.content === 'object') {
            const entries = Object.entries(
              respObj.content as Record<string, unknown>,
            );
            if (entries[0]) {
              contentType = entries[0][0];
              const media = entries[0][1] as Record<string, unknown> | undefined;
              if (media?.schema && typeof media.schema === 'object') {
                respSchema = media.schema as Record<string, unknown>;
              }
            }
          }
          responses.push({
            status,
            description,
            contentType,
            schema: respSchema,
            fields: flattenSchemaFields(respSchema),
          });
        }
      }

      const summary = typeof op.summary === 'string' ? op.summary.trim() : '';
      const parameters = Array.from(paramMap.values());

      if (needle) {
        const searchable = [
          apiPath,
          method.toUpperCase(),
          summary,
          ...parameters.map((p) => `${p.name} ${p.description} ${p.typeLabel}`),
          ...requestFields.map((f) => `${f.path} ${f.typeLabel} ${f.description}`),
          ...responses.flatMap((r) => [
            r.status,
            r.description,
            ...r.fields.map((f) => `${f.path} ${f.typeLabel}`),
          ]),
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(needle)) {
          continue;
        }
      }

      const role = authKind === 'session' ? detectRole(apiPath, method) : authKind === 'device' ? 'device' : 'none';
      const reqEx = requestSchema ? generateExample(requestSchema) : null;
      const requestExample = reqEx !== null ? JSON.stringify(reqEx, null, 2) : null;
      const successResp = responses.find(r => r.status.startsWith('2') && r.schema);
      const respEx = successResp?.schema ? generateExample(successResp.schema) : null;
      const responseExample = respEx !== null ? JSON.stringify(respEx, null, 2) : null;
      const errorCodes = responses.filter(r => Number(r.status) >= 400).map(r => `${r.status} ${r.description}`).filter(Boolean);

      operations.push({
        id: `${method.toUpperCase()} ${apiPath}`,
        path: apiPath,
        method: method.toUpperCase(),
        summary,
        authKind,
        role,
        parameters,
        requestContentType,
        requestSchema,
        requestFields,
        requestExample,
        responses,
        responseExample,
        errorCodes,
      });
    }

    if (operations.length > 0) {
      totalOperations += operations.length;
      groups.push({ path: apiPath, operations });
    }
  }

  return { title, version, baseUrl, groups, totalOperations };
}
