import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import {
  describeSchemaType,
  extractApiPathGroups,
  type SchemaFieldRow,
} from '../lib/openapi.ts';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import {
  IconChevronDown,
  IconRefresh,
  IconSearch,
} from '../components/icons.tsx';

function CodeBlock({ code, label, copyLabel, copiedLabel }: { code: string; label: string; copyLabel: string; copiedLabel: string }) {
  return (
    <div className="relative rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border-subtle)]">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">{label}</span>
        <CopyButton value={code} copyLabel={copyLabel} copiedLabel={copiedLabel} />
      </div>
      <pre className="p-3 text-[12px] font-mono text-[var(--fg-secondary)] overflow-x-auto max-h-48 whitespace-pre">{code}</pre>
    </div>
  );
}

function methodTone(method: string): 'accent' | 'success' | 'warning' | 'danger' | 'neutral' {
  if (method === 'GET') return 'accent';
  if (method === 'POST') return 'success';
  if (method === 'PATCH' || method === 'PUT') return 'warning';
  if (method === 'DELETE') return 'danger';
  return 'neutral';
}

function SchemaFieldsTable({
  fields,
  fieldLabel,
  typeLabel,
  requiredLabel,
  descLabel,
  yesLabel,
  noLabel,
}: {
  fields: SchemaFieldRow[];
  fieldLabel: string;
  typeLabel: string;
  requiredLabel: string;
  descLabel: string;
  yesLabel: string;
  noLabel: string;
}) {
  if (fields.length === 0) return null;

  return (
    <div className="overflow-x-auto rounded border border-[var(--border-subtle)]">
      <table className="w-full text-left text-[13px]">
        <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--fg-muted)]">
          <tr>
            <th className="px-3 py-2 font-semibold">{fieldLabel}</th>
            <th className="px-3 py-2 font-semibold">{typeLabel}</th>
            <th className="px-3 py-2 font-semibold">{requiredLabel}</th>
            <th className="px-3 py-2 font-semibold">{descLabel}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)]">
          {fields.map((f) => (
            <tr key={f.path}>
              <td className="px-3 py-2 font-mono text-[var(--fg-primary)] whitespace-nowrap">
                {f.path}
              </td>
              <td className="px-3 py-2 font-mono text-xs text-[var(--fg-secondary)]">
                {f.typeLabel}
              </td>
              <td className="px-3 py-2 text-xs">
                {f.required ? (
                  <Badge tone="warning">{yesLabel}</Badge>
                ) : (
                  <span className="text-[var(--fg-muted)]">{noLabel}</span>
                )}
              </td>
              <td className="px-3 py-2 text-xs text-[var(--fg-muted)]">
                {[f.description, f.constraints].filter(Boolean).join(' · ') || '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ApiDocsScreen() {
  const { devicesEnabled, t, tError } = useApp();

  const [rawDoc, setRawDoc] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [collapsedOps, setCollapsedOps] = useState<Set<string>>(() => new Set());

  const loadSpec = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const doc = await apiClient.getOpenApiSpec();
      setRawDoc(doc);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setLoadErr(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSpec();
  }, [loadSpec]);

  const parsed = useMemo(
    () =>
      extractApiPathGroups(rawDoc, {
        devicesEnabled,
        search,
      }),
    [rawDoc, devicesEnabled, search],
  );

  const allOperationIds = useMemo(
    () => parsed.groups.flatMap((g) => g.operations.map((op) => op.id)),
    [parsed.groups],
  );

  const toggleOp = (opId: string) => {
    setCollapsedOps((prev) => {
      const next = new Set(prev);
      if (next.has(opId)) next.delete(opId);
      else next.add(opId);
      return next;
    });
  };

  const expandAll = () => setCollapsedOps(new Set());
  const collapseAll = () => setCollapsedOps(new Set(allOperationIds));
  const allExpanded =
    allOperationIds.length === 0 ||
    allOperationIds.every((id) => !collapsedOps.has(id));
  const allCollapsed =
    allOperationIds.length === 0 ||
    allOperationIds.every((id) => collapsedOps.has(id));

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight">
              {t('apiDocs.title')}
            </h1>
            {rawDoc ? (
              <Badge tone="neutral">
                {parsed.title} v{parsed.version}
              </Badge>
            ) : null}
          </div>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('apiDocs.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button compact disabled={allExpanded} onClick={expandAll}>
            {t('apiDocs.expandAll')}
          </Button>
          <Button compact disabled={allCollapsed} onClick={collapseAll}>
            {t('apiDocs.collapseAll')}
          </Button>
          <Button onClick={() => void loadSpec()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {/* Search bar */}
      <div className={`p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between ${PANEL_CLS}`}>
        <div className="relative flex-1">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[var(--fg-muted)]">
            <IconSearch width={15} height={15} />
          </span>
          <input
            type="search"
            aria-label={t('apiDocs.searchPlaceholder')}
            placeholder={t('apiDocs.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${INPUT_CLS} pl-9`}
          />
        </div>
        <span className="text-xs font-medium text-[var(--fg-muted)] tabular-nums px-1">
          {t('apiDocs.operationsCount', { count: parsed.totalOperations })}
        </span>
      </div>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadSpec()}
        />
      ) : loading && !rawDoc ? (
        <div className="space-y-3" role="status" aria-busy="true">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : parsed.groups.length === 0 ? (
        <div className={PANEL_CLS}>
          <EmptyState
            title={t('apiDocs.emptyTitle')}
            description={t('apiDocs.emptyDesc')}
            action={
              search.trim() ? (
                <Button onClick={() => setSearch('')}>
                  {t('common.resetFilters')}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-4">
          {parsed.groups.map((group) => (
            <section
              key={group.path}
              data-api-path={group.path}
              className={PANEL_CLS}
            >
              <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 flex items-center justify-between gap-2">
                <h2 className="font-mono text-[13px] font-semibold text-[var(--fg-primary)] break-all">
                  {parsed.baseUrl}
                  {group.path}
                </h2>
                <Badge tone="neutral">{group.operations.length}</Badge>
              </div>

              <div className="divide-y divide-[var(--border-subtle)]">
                {group.operations.map((op) => {
                  const isOpen = !collapsedOps.has(op.id);
                  return (
                    <article key={op.id} className="p-4 space-y-3">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleOp(op.id)}
                        className="flex min-h-10 lg:min-h-8 w-full items-start justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={methodTone(op.method)}>{op.method}</Badge>
                            <code className="font-mono text-[13px] font-semibold text-[var(--fg-primary)] break-all">
                              {op.path}
                            </code>
                            <CopyButton value={`${parsed.baseUrl}${op.path}`} copyLabel={t('common.copy')} copiedLabel={t('common.copied')} />
                            <Badge tone="neutral">
                              {t(`apiDocs.auth.${op.authKind}`)}
                            </Badge>
                            {op.role && op.role !== 'none' && op.role !== 'device' ? (
                              <Badge tone={op.role === 'admin' ? 'danger' : op.role === 'operator' ? 'warning' : 'accent'}>
                                {op.role}
                              </Badge>
                            ) : null}
                          </div>
                          {op.summary ? (
                            <p className="text-[13px] text-[var(--fg-secondary)]">
                              {op.summary}
                            </p>
                          ) : null}
                        </div>
                        <IconChevronDown
                          width={16}
                          height={16}
                          className={`mt-1 shrink-0 text-[var(--fg-muted)] transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {isOpen ? (
                        <div className="space-y-3 pt-1">
                          {/* Parameters */}
                          <div className="space-y-1.5">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                              {t('apiDocs.parameters')}
                            </h3>
                            {op.parameters.length === 0 ? (
                              <p className="text-xs text-[var(--fg-muted)]">
                                {t('apiDocs.noParameters')}
                              </p>
                            ) : (
                              <div className="overflow-x-auto rounded border border-[var(--border-subtle)]">
                                <table className="w-full text-left text-[13px]">
                                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--fg-muted)]">
                                    <tr>
                                      <th className="px-3 py-2 font-semibold">
                                        {t('apiDocs.col.field')}
                                      </th>
                                      <th className="px-3 py-2 font-semibold">
                                        {t('apiDocs.col.in')}
                                      </th>
                                      <th className="px-3 py-2 font-semibold">
                                        {t('apiDocs.col.type')}
                                      </th>
                                      <th className="px-3 py-2 font-semibold">
                                        {t('apiDocs.col.required')}
                                      </th>
                                      <th className="px-3 py-2 font-semibold">
                                        {t('apiDocs.col.description')}
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[var(--border-subtle)]">
                                    {op.parameters.map((p) => (
                                      <tr key={`${p.location}:${p.name}`}>
                                        <td className="px-3 py-2 font-mono text-[var(--fg-primary)] whitespace-nowrap">
                                          {p.name}
                                        </td>
                                        <td className="px-3 py-2 font-mono text-xs text-[var(--fg-secondary)]">
                                          {p.location}
                                        </td>
                                        <td className="px-3 py-2 font-mono text-xs text-[var(--fg-secondary)]">
                                          {p.typeLabel}
                                        </td>
                                        <td className="px-3 py-2 text-xs">
                                          {p.required ? (
                                            <Badge tone="warning">
                                              {t('common.yes')}
                                            </Badge>
                                          ) : (
                                            <span className="text-[var(--fg-muted)]">
                                              {t('common.no')}
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-2 text-xs text-[var(--fg-muted)]">
                                          {p.description || '—'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>

                          {/* Request Body */}
                          {op.requestSchema ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-2">
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                                  {t('apiDocs.requestBody')}
                                </h3>
                                {op.requestContentType ? (
                                  <code className="font-mono text-xs text-[var(--fg-muted)]">
                                    {op.requestContentType}
                                  </code>
                                ) : null}
                              </div>
                              {op.requestFields.length > 0 ? (
                                <SchemaFieldsTable
                                  fields={op.requestFields}
                                  fieldLabel={t('apiDocs.col.field')}
                                  typeLabel={t('apiDocs.col.type')}
                                  requiredLabel={t('apiDocs.col.required')}
                                  descLabel={t('apiDocs.col.description')}
                                  yesLabel={t('common.yes')}
                                  noLabel={t('common.no')}
                                />
                              ) : (
                                <p className="font-mono text-xs text-[var(--fg-secondary)]">
                                  {describeSchemaType(op.requestSchema)}
                                </p>
                              )}
                            </div>
                          ) : null}

                          {/* Examples */}
                          {op.requestExample || op.responseExample ? (
                            <div className="grid gap-3 sm:grid-cols-2">
                              {op.requestExample ? (
                                <CodeBlock code={op.requestExample} label={t('apiDocs.requestExample')} copyLabel={t('common.copy')} copiedLabel={t('common.copied')} />
                              ) : null}
                              {op.responseExample ? (
                                <CodeBlock code={op.responseExample} label={t('apiDocs.responseExample')} copyLabel={t('common.copy')} copiedLabel={t('common.copied')} />
                              ) : null}
                            </div>
                          ) : null}

                          {/* Responses */}
                          <div className="space-y-2">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                              {t('apiDocs.responses')}
                            </h3>
                            <div className="space-y-2">
                              {op.responses.map((resp) => {
                                const codeNum = Number(resp.status);
                                let statusTone: 'success' | 'warning' | 'danger' | 'neutral' =
                                  'neutral';
                                if (codeNum >= 200 && codeNum < 300) {
                                  statusTone = 'success';
                                } else if (codeNum >= 400 && codeNum < 500) {
                                  statusTone = 'warning';
                                } else if (codeNum >= 500) {
                                  statusTone = 'danger';
                                }

                                return (
                                  <div
                                    key={resp.status}
                                    className="rounded border border-[var(--border-subtle)] p-3 space-y-2"
                                  >
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Badge tone={statusTone}>{resp.status}</Badge>
                                      {resp.contentType ? (
                                        <code className="font-mono text-xs text-[var(--fg-muted)]">
                                          {resp.contentType}
                                        </code>
                                      ) : null}
                                      {resp.description ? (
                                        <span className="text-[13px] text-[var(--fg-secondary)]">
                                          {resp.description}
                                        </span>
                                      ) : null}
                                    </div>
                                    {resp.fields.length > 0 ? (
                                      <SchemaFieldsTable
                                        fields={resp.fields}
                                        fieldLabel={t('apiDocs.col.field')}
                                        typeLabel={t('apiDocs.col.type')}
                                        requiredLabel={t('apiDocs.col.required')}
                                        descLabel={t('apiDocs.col.description')}
                                        yesLabel={t('common.yes')}
                                        noLabel={t('common.no')}
                                      />
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Error Codes */}
                          {op.errorCodes.length > 0 ? (
                            <div className="space-y-1.5">
                              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                                {t('apiDocs.errorCodes')}
                              </h3>
                              <div className="flex flex-wrap gap-1.5">
                                {op.errorCodes.map((code) => (
                                  <Badge key={code} tone="warning">{code}</Badge>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
