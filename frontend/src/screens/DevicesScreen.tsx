import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient, triggerCsvDownload } from '../lib/api.ts';
import { canExportDevices, canSeeDeviceIp } from '../lib/permissions.ts';
import { buildRoute } from '../lib/router.ts';
import { formatBattery, formatDiskMb } from '../lib/version.ts';
import type {
  Approval,
  Device,
  DeviceSortField,
  DeviceStatus,
  SortOrder,
} from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  Pagination,
  SELECT_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import {
  IconColumns,
  IconDownload,
  IconRefresh,
  IconSearch,
} from '../components/icons.tsx';

type OptionalColumnKey =
  | 'status'
  | 'approval'
  | 'model'
  | 'appVersion'
  | 'battery'
  | 'disk'
  | 'network'
  | 'lastIp'
  | 'lastSeen'
  | 'installId';

const ALL_OPTIONAL_COLUMNS: Array<{
  key: OptionalColumnKey;
  labelKey: TranslationKey;
  defaultVisible: boolean;
}> = [
  { key: 'status', labelKey: 'devices.col.status', defaultVisible: true },
  { key: 'approval', labelKey: 'devices.col.approval', defaultVisible: true },
  { key: 'model', labelKey: 'devices.col.model', defaultVisible: true },
  { key: 'appVersion', labelKey: 'devices.col.appVersion', defaultVisible: true },
  { key: 'battery', labelKey: 'devices.col.battery', defaultVisible: true },
  { key: 'disk', labelKey: 'devices.col.disk', defaultVisible: true },
  { key: 'network', labelKey: 'devices.col.network', defaultVisible: false },
  { key: 'lastIp', labelKey: 'devices.col.lastIp', defaultVisible: false },
  { key: 'lastSeen', labelKey: 'devices.col.lastSeen', defaultVisible: true },
  { key: 'installId', labelKey: 'devices.col.installId', defaultVisible: false },
];

const DEFAULT_VISIBLE_SET = new Set<OptionalColumnKey>(
  ALL_OPTIONAL_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key),
);

function loadVisibleColumns(): Set<OptionalColumnKey> {
  if (typeof window === 'undefined') return new Set(DEFAULT_VISIBLE_SET);
  try {
    const raw = window.localStorage.getItem('fj_device_cols');
    if (!raw) return new Set(DEFAULT_VISIBLE_SET);
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const validKeys = new Set(ALL_OPTIONAL_COLUMNS.map((c) => c.key));
      const filtered = parsed.filter(
        (k): k is OptionalColumnKey =>
          typeof k === 'string' && validKeys.has(k as OptionalColumnKey),
      );
      return new Set(filtered);
    }
  } catch {
    // Ignore storage errors
  }
  return new Set(DEFAULT_VISIBLE_SET);
}

function saveVisibleColumns(cols: Set<OptionalColumnKey>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('fj_device_cols', JSON.stringify(Array.from(cols)));
  } catch {
    // Ignore storage errors
  }
}

const VALID_SORTS = new Set<DeviceSortField>([
  'name',
  'last_seen_at',
  'created_at',
  'app_version',
  'battery_level',
]);

export function DevicesScreen() {
  const {
    route,
    navigate,
    session,
    t,
    tError,
    fmtRelative,
    fmtDateTime,
    pushToast,
    subscribeSseBatch,
    subscribeSseReconnect,
  } = useApp();

  // Parse active filters strictly from URL
  const qParam = route.query.get('q') ?? '';
  const approvalRaw = route.query.get('approval') ?? '';
  const approvalParam: Approval | '' =
    approvalRaw === 'PENDING' || approvalRaw === 'APPROVED' || approvalRaw === 'REVOKED'
      ? approvalRaw
      : '';
  const statusRaw = route.query.get('status') ?? '';
  const statusParam: DeviceStatus | '' =
    statusRaw === 'ONLINE' || statusRaw === 'OFFLINE' ? statusRaw : '';
  const outdatedRaw = route.query.get('outdated') ?? '';
  const outdatedParam: boolean | '' =
    outdatedRaw === 'true' ? true : outdatedRaw === 'false' ? false : '';
  const sortRaw = route.query.get('sort') ?? 'created_at';
  const sortParam: DeviceSortField = VALID_SORTS.has(sortRaw as DeviceSortField)
    ? (sortRaw as DeviceSortField)
    : 'created_at';
  const orderRaw = route.query.get('order') ?? 'desc';
  const orderParam: SortOrder = orderRaw === 'asc' ? 'asc' : 'desc';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;

  const [searchInput, setSearchInput] = useState(qParam);
  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  const [items, setItems] = useState<Device[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ msg: string; reqId: string | null } | null>(null);
  const [exporting, setExporting] = useState(false);

  const [visibleCols, setVisibleCols] = useState<Set<OptionalColumnKey>>(() =>
    loadVisibleColumns(),
  );
  const [colsOpen, setColsOpen] = useState(false);
  const colsMenuRef = useRef<HTMLDivElement | null>(null);

  const updateUrlParams = useCallback(
    (
      overrides: Partial<{
        q: string;
        approval: Approval | '';
        status: DeviceStatus | '';
        outdated: boolean | '';
        sort: DeviceSortField;
        order: SortOrder;
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextQ = overrides.q !== undefined ? overrides.q : qParam;
      const nextApproval =
        overrides.approval !== undefined ? overrides.approval : approvalParam;
      const nextStatus = overrides.status !== undefined ? overrides.status : statusParam;
      const nextOutdated =
        overrides.outdated !== undefined ? overrides.outdated : outdatedParam;
      const nextSort = overrides.sort !== undefined ? overrides.sort : sortParam;
      const nextOrder = overrides.order !== undefined ? overrides.order : orderParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      const target = buildRoute('/devices', {
        q: nextQ || undefined,
        approval: nextApproval || undefined,
        status: nextStatus || undefined,
        outdated: nextOutdated === '' ? undefined : nextOutdated,
        sort: nextSort !== 'created_at' ? nextSort : undefined,
        order: nextOrder !== 'desc' ? nextOrder : undefined,
        page: nextPage > 1 ? nextPage : undefined,
        page_size: nextSize !== 25 ? nextSize : undefined,
      });
      navigate(target, { replace });
    },
    [
      qParam,
      approvalParam,
      statusParam,
      outdatedParam,
      sortParam,
      orderParam,
      pageParam,
      pageSizeParam,
      navigate,
    ],
  );

  // Debounce search query -> URL without losing input focus
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === qParam) return;
    const handle = window.setTimeout(() => {
      updateUrlParams({ q: trimmed, page: 1 }, true);
    }, 220);
    return () => window.clearTimeout(handle);
  }, [searchInput, qParam, updateUrlParams]);

  const fetchDevices = useCallback(
    async (silent = false, signal?: AbortSignal) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await apiClient.getDevices(
          {
            q: qParam || undefined,
            approval: approvalParam || undefined,
            status: statusParam || undefined,
            outdated: outdatedParam,
            sort: sortParam,
            order: orderParam,
            page: pageParam,
            page_size: pageSizeParam,
          },
          signal,
        );
        setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (err instanceof ApiError && err.status === 401) return;
        setError({
          msg: tError(err),
          reqId: err instanceof ApiError ? err.requestId : null,
        });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [
      qParam,
      approvalParam,
      statusParam,
      outdatedParam,
      sortParam,
      orderParam,
      pageParam,
      pageSizeParam,
      tError,
    ],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchDevices(false, ctrl.signal);
    return () => ctrl.abort();
  }, [fetchDevices]);

  // Refetch quietly on SSE reconnect without unmounting table or losing focus
  useEffect(() => {
    return subscribeSseReconnect(() => {
      void fetchDevices(true);
    });
  }, [subscribeSseReconnect, fetchDevices]);

  // Patch existing device rows in-place on SSE device.updated
  useEffect(() => {
    return subscribeSseBatch((patch) => {
      if (patch.devices.size === 0) return;
      setItems((prev) => {
        let changed = false;
        const next = prev.map((row) => {
          const updated = patch.devices.get(row.id);
          if (!updated) return row;
          changed = true;
          return updated;
        });
        return changed ? next : prev;
      });
    });
  }, [subscribeSseBatch]);

  // Close column visibility popover on outside click / Escape
  useEffect(() => {
    if (!colsOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (colsMenuRef.current && !colsMenuRef.current.contains(ev.target as Node)) {
        setColsOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setColsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [colsOpen]);

  const toggleColumn = (key: OptionalColumnKey) => {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveVisibleColumns(next);
      return next;
    });
  };

  const resetColumns = () => {
    const defaults = new Set(DEFAULT_VISIBLE_SET);
    setVisibleCols(defaults);
    saveVisibleColumns(defaults);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const { csvText, filename } = await apiClient.exportDevicesCsv({
        q: qParam || undefined,
        approval: approvalParam || undefined,
        status: statusParam || undefined,
        outdated: outdatedParam,
        sort: sortParam,
        order: orderParam,
      });
      triggerCsvDownload(csvText, filename);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setExporting(false);
    }
  };

  const role = session?.user.role;
  const allowExport = canExportDevices(role);
  const showIpValues = canSeeDeviceIp(role);

  const hasActiveFilters =
    Boolean(qParam) ||
    Boolean(approvalParam) ||
    Boolean(statusParam) ||
    outdatedParam !== '' ||
    sortParam !== 'created_at' ||
    orderParam !== 'desc';

  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('devices.title')}</h1>
          <p className="text-xs text-[var(--fg-muted)]">{t('devices.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Column visibility menu */}
          <div ref={colsMenuRef} className="relative">
            <Button
              aria-expanded={colsOpen}
              aria-haspopup="true"
              onClick={() => setColsOpen((o) => !o)}
            >
              <IconColumns width={14} height={14} />
              <span>{t('devices.columns')}</span>
            </Button>
            {colsOpen ? (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 z-30 w-56 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 shadow-lg"
              >
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2 pb-1.5 mb-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    {t('devices.columns')}
                  </span>
                  <button
                    type="button"
                    onClick={resetColumns}
                    className="min-h-10 lg:min-h-6 px-1 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {t('devices.resetColumns')}
                  </button>
                </div>
                <div className="space-y-0.5 max-h-64 overflow-y-auto">
                  {ALL_OPTIONAL_COLUMNS.map((col) => {
                    const checked = visibleCols.has(col.key);
                    return (
                      <label
                        key={col.key}
                        className="flex min-h-10 lg:min-h-7 items-center gap-2 rounded px-2 text-xs text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumn(col.key)}
                          className="accent-[var(--accent)]"
                        />
                        <span>{t(col.labelKey)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          {allowExport ? (
            <Button disabled={exporting} onClick={() => void handleExport()}>
              <IconDownload width={14} height={14} />
              <span>{exporting ? t('common.exporting') : t('common.exportCsv')}</span>
            </Button>
          ) : null}

          <Button onClick={() => void fetchDevices(false)} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} />
          </Button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className={`p-3 ${PANEL_CLS}`}>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-12">
          <div className="relative sm:col-span-2 xl:col-span-3">
            <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[var(--fg-muted)]">
              <IconSearch width={14} height={14} />
            </span>
            <input
              type="search"
              aria-label={t('devices.searchPlaceholder')}
              placeholder={t('devices.searchPlaceholder')}
              maxLength={100}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={`${INPUT_CLS} pl-8`}
            />
          </div>

          <select
            aria-label={t('devices.filterStatus')}
            value={statusParam}
            onChange={(e) =>
              updateUrlParams({
                status: e.target.value as DeviceStatus | '',
                page: 1,
              })
            }
            className={`${SELECT_CLS} xl:col-span-2`}
          >
            <option value="">
              {t('devices.filterStatus')}: {t('common.all')}
            </option>
            <option value="ONLINE">{t('status.ONLINE')}</option>
            <option value="OFFLINE">{t('status.OFFLINE')}</option>
          </select>

          <select
            aria-label={t('devices.filterApproval')}
            value={approvalParam}
            onChange={(e) =>
              updateUrlParams({
                approval: e.target.value as Approval | '',
                page: 1,
              })
            }
            className={`${SELECT_CLS} xl:col-span-2`}
          >
            <option value="">
              {t('devices.filterApproval')}: {t('common.all')}
            </option>
            <option value="APPROVED">{t('approval.APPROVED')}</option>
            <option value="PENDING">{t('approval.PENDING')}</option>
            <option value="REVOKED">{t('approval.REVOKED')}</option>
          </select>

          <select
            aria-label={t('devices.filterOutdated')}
            value={outdatedParam === '' ? '' : String(outdatedParam)}
            onChange={(e) => {
              const v = e.target.value;
              updateUrlParams({
                outdated: v === 'true' ? true : v === 'false' ? false : '',
                page: 1,
              });
            }}
            className={`${SELECT_CLS} xl:col-span-2`}
          >
            <option value="">
              {t('devices.filterOutdated')}: {t('common.all')}
            </option>
            <option value="true">{t('devices.outdatedOnly')}</option>
            <option value="false">{t('devices.upToDateOnly')}</option>
          </select>

          <div className="grid grid-cols-2 gap-2 sm:col-span-2 xl:col-span-3">
            <select
              aria-label={t('devices.sortBy')}
              value={sortParam}
              onChange={(e) =>
                updateUrlParams({
                  sort: e.target.value as DeviceSortField,
                  page: 1,
                })
              }
              className={`${SELECT_CLS} min-w-0 w-full`}
            >
              <option value="created_at">{t('devices.sort.created_at')}</option>
              <option value="last_seen_at">{t('devices.sort.last_seen_at')}</option>
              <option value="name">{t('devices.sort.name')}</option>
              <option value="app_version">{t('devices.sort.app_version')}</option>
              <option value="battery_level">{t('devices.sort.battery_level')}</option>
            </select>
            <select
              aria-label="Order"
              value={orderParam}
              onChange={(e) =>
                updateUrlParams({
                  order: e.target.value as SortOrder,
                  page: 1,
                })
              }
              className={`${SELECT_CLS} min-w-0 w-full`}
            >
              <option value="desc">{t('devices.order.desc')}</option>
              <option value="asc">{t('devices.order.asc')}</option>
            </select>
          </div>
        </div>

        {hasActiveFilters ? (
          <div className="mt-2.5 flex justify-end">
            <Button
              compact
              variant="ghost"
              onClick={() => {
                setSearchInput('');
                navigate('/devices');
              }}
            >
              {t('common.resetFilters')}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Error State */}
      {error ? (
        <ErrorState
          message={error.msg}
          requestId={error.reqId}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void fetchDevices(false)}
        />
      ) : null}

      {/* Table Panel */}
      <div className={PANEL_CLS}>
        {loading && items.length === 0 ? (
          <TableSkeleton rows={6} cols={6} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('devices.emptyTitle')}
            description={t('devices.emptyDesc')}
            action={
              hasActiveFilters ? (
                <Button
                  onClick={() => {
                    setSearchInput('');
                    navigate('/devices');
                  }}
                >
                  {t('common.resetFilters')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('devices.col.name')}
                  </th>
                  {visibleCols.has('status') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.status')}
                    </th>
                  ) : null}
                  {visibleCols.has('approval') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.approval')}
                    </th>
                  ) : null}
                  {visibleCols.has('model') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.model')}
                    </th>
                  ) : null}
                  {visibleCols.has('appVersion') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.appVersion')}
                    </th>
                  ) : null}
                  {visibleCols.has('battery') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.battery')}
                    </th>
                  ) : null}
                  {visibleCols.has('disk') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.disk')}
                    </th>
                  ) : null}
                  {visibleCols.has('network') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.network')}
                    </th>
                  ) : null}
                  {visibleCols.has('lastIp') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.lastIp')}
                    </th>
                  ) : null}
                  {visibleCols.has('lastSeen') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.lastSeen')}
                    </th>
                  ) : null}
                  {visibleCols.has('installId') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.installId')}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((dev) => {
                  let approvalTone: 'success' | 'warning' | 'danger' = 'success';
                  if (dev.approval === 'PENDING') approvalTone = 'warning';
                  else if (dev.approval === 'REVOKED') approvalTone = 'danger';

                  return (
                    <tr
                      key={dev.id}
                      data-device-row={dev.id}
                      className="hover:bg-[var(--bg-hover)]"
                    >
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <a
                          href={`#/devices/${encodeURIComponent(dev.id)}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            navigate(`/devices/${encodeURIComponent(dev.id)}`);
                          }}
                          className="inline-flex min-h-10 lg:min-h-6 items-center font-medium text-[var(--accent)] hover:underline"
                        >
                          {dev.name}
                        </a>
                        {dev.note ? (
                          <p className="max-w-52 truncate text-[11px] text-[var(--fg-muted)]">
                            {dev.note}
                          </p>
                        ) : null}
                      </td>

                      {visibleCols.has('status') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <Badge tone={dev.status === 'ONLINE' ? 'success' : 'neutral'}>
                            {t(`status.${dev.status}`)}
                          </Badge>
                        </td>
                      ) : null}

                      {visibleCols.has('approval') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <Badge tone={approvalTone}>
                            {t(`approval.${dev.approval}`)}
                          </Badge>
                        </td>
                      ) : null}

                      {visibleCols.has('model') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-secondary)]">
                          <span>{dev.model}</span>
                          <span className="ml-1.5 font-mono text-[11px] text-[var(--fg-muted)]">
                            iOS {dev.os_version}
                          </span>
                        </td>
                      ) : null}

                      {visibleCols.has('appVersion') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="font-mono tabular-nums text-[var(--fg-primary)]">
                            {dev.app_version}
                          </span>
                          <span className="ml-1 font-mono text-[11px] text-[var(--fg-muted)]">
                            ({dev.app_build})
                          </span>
                          {dev.outdated ? (
                            <Badge tone="warning" className="ml-1.5">
                              {t('device.outdatedBadge')}
                            </Badge>
                          ) : null}
                        </td>
                      ) : null}

                      {visibleCols.has('battery') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono tabular-nums text-[var(--fg-secondary)]">
                          {formatBattery(dev.battery_level)}
                        </td>
                      ) : null}

                      {visibleCols.has('disk') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono tabular-nums text-[var(--fg-secondary)]">
                          {formatDiskMb(dev.free_disk_mb)}
                        </td>
                      ) : null}

                      {visibleCols.has('network') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-secondary)]">
                          {dev.network ?? t('common.none')}
                        </td>
                      ) : null}

                      {visibleCols.has('lastIp') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[var(--fg-secondary)]">
                          {showIpValues
                            ? dev.last_ip ?? t('common.none')
                            : t('deviceDetail.field.lastIpRedacted')}
                        </td>
                      ) : null}

                      {visibleCols.has('lastSeen') ? (
                        <td
                          className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-muted)] tabular-nums"
                          title={fmtDateTime(dev.last_seen_at)}
                        >
                          {fmtRelative(dev.last_seen_at)}
                        </td>
                      ) : null}

                      {visibleCols.has('installId') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] text-[var(--fg-muted)]">
                          {dev.install_id}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={pageParam}
          pageSize={pageSizeParam}
          total={total}
          summaryText={
            total === 0
              ? t('pagination.empty')
              : t('pagination.summary', { from: fromIdx, to: toIdx, total })
          }
          pageOfText={t('pagination.pageOf', { page: pageParam, totalPages })}
          prevLabel={t('pagination.prev')}
          nextLabel={t('pagination.next')}
          perPageFormatter={(sz) => t('pagination.perPage', { size: sz })}
          onPageChange={(nextPage) => updateUrlParams({ page: nextPage })}
          onPageSizeChange={(nextSize) =>
            updateUrlParams({ page_size: nextSize, page: 1 })
          }
        />
      </div>
    </div>
  );
}
