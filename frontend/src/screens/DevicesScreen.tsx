import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { hasDataChange, useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient, triggerCsvDownload } from '../lib/api.ts';
import {
  canExportDevices,
  canManageEnrollmentCodes,
  canModifyDevice,
  canSeeDeviceIp,
} from '../lib/permissions.ts';
import { buildRoute } from '../lib/router.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import { formatBattery, formatDiskMb } from '../lib/version.ts';
import { shortenId } from '../lib/importUtils.ts';
import type {
  Approval,
  Device,
  DeviceSortField,
  DeviceStatus,
  Group,
  SortOrder,
} from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { Dialog } from '../components/Dialog.tsx';
import { FilterChips, type FilterChip } from '../components/FilterChips.tsx';
import {
  Badge,
  Button,
  CollapsibleFilterBar,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  InlineCopyButton,
  PANEL_CLS,
  Pagination,
  SELECT_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import {
  IconColumns,
  IconDownload,
  IconEdit,
  IconKey,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
} from '../components/icons.tsx';

type OptionalColumnKey =
  | 'deviceId'
  | 'model'
  | 'ios'
  | 'appVersion'
  | 'group'
  | 'status'
  | 'lastSeen'
  | 'note'
  | 'battery'
  | 'disk'
  | 'network'
  | 'lastIp'
  | 'installId'
  | 'lastSync'
  | 'syncPages'
  | 'accountUid';

const ALL_OPTIONAL_COLUMNS: Array<{
  key: OptionalColumnKey;
  labelKey: TranslationKey;
  defaultVisible: boolean;
}> = [
  { key: 'deviceId', labelKey: 'devices.col.deviceId', defaultVisible: true },
  { key: 'model', labelKey: 'devices.col.model', defaultVisible: true },
  { key: 'ios', labelKey: 'devices.col.ios', defaultVisible: true },
  { key: 'appVersion', labelKey: 'devices.col.appVersion', defaultVisible: true },
  { key: 'group', labelKey: 'devices.col.group', defaultVisible: true },
  { key: 'status', labelKey: 'devices.col.status', defaultVisible: true },
  { key: 'lastSeen', labelKey: 'devices.col.lastSeen', defaultVisible: true },
  { key: 'note', labelKey: 'devices.col.note', defaultVisible: true },
  { key: 'battery', labelKey: 'devices.col.battery', defaultVisible: false },
  { key: 'disk', labelKey: 'devices.col.disk', defaultVisible: false },
  { key: 'network', labelKey: 'devices.col.network', defaultVisible: false },
  { key: 'lastIp', labelKey: 'devices.col.lastIp', defaultVisible: false },
  { key: 'installId', labelKey: 'devices.col.installId', defaultVisible: false },
  { key: 'lastSync', labelKey: 'devices.col.lastSync', defaultVisible: false },
  { key: 'syncPages', labelKey: 'devices.col.syncPages', defaultVisible: false },
  { key: 'accountUid', labelKey: 'devices.col.accountUid', defaultVisible: false },
];

const DEFAULT_VISIBLE_SET = new Set<OptionalColumnKey>(
  ALL_OPTIONAL_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key),
);

function loadVisibleColumns(): Set<OptionalColumnKey> {
  if (typeof window === 'undefined') return new Set(DEFAULT_VISIBLE_SET);
  try {
    const raw = window.localStorage.getItem('fj_device_cols_v2');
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
    window.localStorage.setItem('fj_device_cols_v2', JSON.stringify(Array.from(cols)));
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
  'os_version',
  'model',
]);

export function DevicesScreen() {
  const {
    route,
    navigate,
    session,
    devicesEnabled,
    t,
    tError,
    fmtRelative,
    fmtDateTime,
    pushToast,
  } = useApp();

  const isMobile = useIsMobileLayout();
  const role = session?.user.role;
  const allowModify = canModifyDevice(role);
  const allowExport = canExportDevices(role);
  const allowEnroll = canManageEnrollmentCodes(role);
  const showIpValues = canSeeDeviceIp(role);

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
  const groupParam = route.query.get('group_id') ?? '';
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
  const [groups, setGroups] = useState<Group[]>([]);
  const [exporting, setExporting] = useState(false);

  // Persistent selection across pages
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkGroupId, setBulkGroupId] = useState<string>('');
  const [bulkConfirm, setBulkConfirm] = useState<'approve' | 'revoke' | 'delete' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Add device dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addIp, setAddIp] = useState('');
  const [addModel, setAddModel] = useState('');
  const [addNote, setAddNote] = useState('');
  const [addGroupId, setAddGroupId] = useState('');
  const [addSaving, setAddSaving] = useState(false);
  const [addErr, setAddErr] = useState<unknown>(null);

  // Single delete confirm
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Show deleted devices toggle
  const [showDeleted, setShowDeleted] = useState(false);

  // LAN scan
  type ScanItem = { name: string; ip: string; port: number; service: string; model: string; os_version: string; battery: number; engine_version: string; already_added: boolean };
  const [scanOpen, setScanOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanResults, setScanResults] = useState<ScanItem[]>([]);
  const [scanAddingIp, setScanAddingIp] = useState<string | null>(null);

  // Inline edit name/note/group dialog
  const [editTarget, setEditTarget] = useState<Device | null>(null);
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editGroupId, setEditGroupId] = useState<string>('');
  const [editSaving, setEditSaving] = useState(false);
  const [editErr, setEditErr] = useState<unknown>(null);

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
        group_id: string;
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
      const nextGroup = overrides.group_id !== undefined ? overrides.group_id : groupParam;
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
        group_id: nextGroup || undefined,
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
      groupParam,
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
    if (!devicesEnabled) return;
    const trimmed = searchInput.trim();
    if (trimmed === qParam) return;
    const handle = window.setTimeout(() => {
      updateUrlParams({ q: trimmed, page: 1 }, true);
    }, 220);
    return () => window.clearTimeout(handle);
  }, [devicesEnabled, searchInput, qParam, updateUrlParams]);

  const fetchPage = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        apiClient.getDevices(
          {
            q: qParam || undefined,
            approval: approvalParam || undefined,
            status: statusParam || undefined,
            group_id: groupParam || undefined,
            outdated: outdatedParam,
            sort: sortParam,
            order: orderParam,
            page: pageParam,
            page_size: pageSizeParam,
            deleted: showDeleted || undefined,
          },
          signal,
        ),
        apiClient.getGroups('device', signal),
      ]),
    [
      qParam,
      approvalParam,
      statusParam,
      groupParam,
      outdatedParam,
      sortParam,
      orderParam,
      pageParam,
      pageSizeParam,
      showDeleted,
    ],
  );

  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    devicesEnabled,
    fetchPage,
    ([res, grpRes]) => {
      setItems(res.items);
      setTotal(res.total);
      setGroups(grpRes.items);
    },
    (patch) => {
      if (patch.devices.size > 0) {
        setItems((prev) =>
          prev.some((row) => patch.devices.has(row.id))
            ? prev.map((row) => patch.devices.get(row.id) ?? row)
            : prev,
        );
        return 600;
      }
      if (hasDataChange(patch, ['devices', 'groups'])) return 300;
      return null;
    },
  );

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

  const groupNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of groups) m.set(g.id, g.name);
    return m;
  }, [groups]);

  if (!devicesEnabled) {
    return null;
  }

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

  const pageIds = items.map((d) => d.id);
  const allOnPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const someOnPageSelected =
    pageIds.some((id) => selectedIds.has(id)) && !allOnPageSelected;

  const toggleSelectAllPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const id of pageIds) next.delete(id);
      } else {
        for (const id of pageIds) next.add(id);
      }
      return next;
    });
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExport = async (onlySelected = false) => {
    setExporting(true);
    try {
      if (onlySelected) {
        const ids = Array.from(selectedIds);
        if (ids.length > 100) {
          pushToast({ kind: 'warning', message: t('common.exportLimitHint') });
          return;
        }
        const { csvText, filename } = await apiClient.exportDevicesCsv({
          ids: ids.join(','),
        });
        triggerCsvDownload(csvText, filename);
      } else {
        const { csvText, filename } = await apiClient.exportDevicesCsv({
          q: qParam || undefined,
          approval: approvalParam || undefined,
          status: statusParam || undefined,
          group_id: groupParam || undefined,
          outdated: outdatedParam,
          sort: sortParam,
          order: orderParam,
        });
        triggerCsvDownload(csvText, filename);
      }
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

  const handleBulkSetGroup = async () => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiClient.bulkDevices({
        ids: Array.from(selectedIds),
        action: 'set_group',
        group_id: bulkGroupId === '' ? null : bulkGroupId,
      });
      pushToast({
        kind: 'success',
        message: t('common.bulkResult', { changed: res.changed, skipped: res.skipped }),
      });
      setSelectedIds(new Set());
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkApproveOrRevoke = async () => {
    if (!bulkConfirm || selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiClient.bulkDevices({
        ids: Array.from(selectedIds),
        action: bulkConfirm,
      });
      pushToast({
        kind: 'success',
        message: t('common.bulkResult', { changed: res.changed, skipped: res.skipped }),
      });
      setBulkConfirm(null);
      setSelectedIds(new Set());
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
      setBulkConfirm(null);
    } finally {
      setBulkBusy(false);
    }
  };

  const openInlineEdit = (dev: Device) => {
    setEditTarget(dev);
    setEditName(dev.name);
    setEditNote(dev.note);
    setEditGroupId(dev.group_id ?? '');
    setEditErr(null);
  };

  const handleSaveInlineEdit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!editTarget) return;
    setEditSaving(true);
    setEditErr(null);
    try {
      const updated = await apiClient.patchDevice(editTarget.id, {
        name: editName.trim(),
        note: editNote,
        group_id: editGroupId === '' ? null : editGroupId,
      });
      setItems((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setEditTarget(null);
      pushToast({ kind: 'success', message: t('deviceDetail.savedToast') });
    } catch (err) {
      setEditErr(err);
    } finally {
      setEditSaving(false);
    }
  };

  const handleAddDevice = async (ev: FormEvent) => {
    ev.preventDefault();
    setAddSaving(true);
    setAddErr(null);
    try {
      await apiClient.addManualDevice({
        name: addName.trim(),
        ip: addIp.trim() || undefined,
        model: addModel.trim() || undefined,
        note: addNote.trim() || undefined,
        group_id: addGroupId === '' ? null : addGroupId,
      });
      pushToast({ kind: 'success', message: t('devices.addedToast') });
      setAddOpen(false);
      setAddName('');
      setAddIp('');
      setAddModel('');
      setAddNote('');
      setAddGroupId('');
      reload(true);
    } catch (err) {
      setAddErr(err);
    } finally {
      setAddSaving(false);
    }
  };

  const handleDeleteDevice = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await apiClient.deleteDevice(deleteTarget.id);
      pushToast({ kind: 'success', message: t('devices.deletedToast') });
      setDeleteTarget(null);
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
      setDeleteTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRestoreDevice = async (id: string) => {
    try {
      await apiClient.restoreDevice(id);
      pushToast({ kind: 'success', message: t('devices.restoredToast') });
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiClient.bulkDevices({
        ids: Array.from(selectedIds),
        action: 'delete',
      });
      pushToast({
        kind: 'success',
        message: t('common.bulkResult', { changed: res.changed, skipped: res.skipped }),
      });
      setBulkConfirm(null);
      setSelectedIds(new Set());
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
      setBulkConfirm(null);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleScanLan = async () => {
    setScanning(true);
    setScanResults([]);
    setScanOpen(true);
    try {
      const res = await apiClient.scanLanDevices(5000);
      setScanResults(res.items);
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
    } finally {
      setScanning(false);
    }
  };

  const handleScanAdd = async (item: ScanItem) => {
    setScanAddingIp(item.ip);
    try {
      await apiClient.addManualDevice({ name: item.name, ip: item.ip, model: item.model || undefined });
      pushToast({ kind: 'success', message: t('devices.addedToast') });
      setScanResults((prev) => prev.map((r) => r.ip === item.ip ? { ...r, already_added: true } : r));
      reload();
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
    } finally {
      setScanAddingIp(null);
    }
  };

  const filterChips: FilterChip[] = [];
  if (qParam) {
    filterChips.push({
      key: 'q',
      label: t('common.filters'),
      value: qParam,
      onRemove: () => {
        setSearchInput('');
        updateUrlParams({ q: '', page: 1 });
      },
    });
  }
  if (statusParam) {
    filterChips.push({
      key: 'status',
      label: t('devices.filterStatus'),
      value: t(`status.${statusParam}`),
      onRemove: () => updateUrlParams({ status: '', page: 1 }),
    });
  }
  if (approvalParam) {
    filterChips.push({
      key: 'approval',
      label: t('devices.filterApproval'),
      value: t(`approval.${approvalParam}`),
      onRemove: () => updateUrlParams({ approval: '', page: 1 }),
    });
  }
  if (groupParam) {
    filterChips.push({
      key: 'group_id',
      label: t('devices.filterGroup'),
      value:
        groupParam === 'none'
          ? t('common.noGroup')
          : groupNameMap.get(groupParam) ?? groupParam,
      onRemove: () => updateUrlParams({ group_id: '', page: 1 }),
    });
  }
  if (outdatedParam !== '') {
    filterChips.push({
      key: 'outdated',
      label: t('devices.filterOutdated'),
      value: outdatedParam ? t('devices.outdatedOnly') : t('devices.upToDateOnly'),
      onRemove: () => updateUrlParams({ outdated: '', page: 1 }),
    });
  }

  const activeFilterCount =
    filterChips.length +
    (sortParam !== 'created_at' ? 1 : 0) +
    (orderParam !== 'desc' ? 1 : 0);

  const resetAllFilters = () => {
    setSearchInput('');
    navigate('/devices');
  };

  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));
  usePageInRange(ready, pageParam, totalPages, (p) => updateUrlParams({ page: p }, true));

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('devices.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('devices.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {allowModify ? (
            <>
              <Button
                variant="primary"
                onClick={() => { setAddOpen(true); setAddErr(null); }}
                data-testid="add-device-btn"
              >
                <IconPlus width={14} height={14} />
                <span>{t('devices.addDevice')}</span>
              </Button>
              <Button
                onClick={() => void handleScanLan()}
                data-testid="scan-lan-btn"
              >
                <IconSearch width={14} height={14} />
                <span>{t('devices.scanLan')}</span>
              </Button>
            </>
          ) : null}

          {allowEnroll ? (
            <Button
              onClick={() => navigate('/enrollment-codes')}
              data-testid="open-enrollment-codes-btn"
            >
              <IconKey width={14} height={14} />
              <span>{t('devices.enrollmentCodesBtn')}</span>
            </Button>
          ) : null}

          {!isMobile ? (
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
                  className="absolute right-0 mt-1.5 z-30 w-60 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 shadow-lg"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2 pb-1.5 mb-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                      {t('devices.columns')}
                    </span>
                    <button
                      type="button"
                      onClick={resetColumns}
                      className="min-h-10 lg:min-h-7 px-1.5 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      {t('devices.resetColumns')}
                    </button>
                  </div>
                  <div className="space-y-0.5 max-h-72 overflow-y-auto">
                    {ALL_OPTIONAL_COLUMNS.map((col) => {
                      const checked = visibleCols.has(col.key);
                      return (
                        <label
                          key={col.key}
                          className="flex min-h-10 lg:min-h-8 items-center gap-2 rounded px-2 text-[13px] text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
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
          ) : null}

          {allowExport ? (
            <Button disabled={exporting} onClick={() => void handleExport(false)}>
              <IconDownload width={14} height={14} />
              <span>{exporting ? t('common.exporting') : t('common.exportCsv')}</span>
            </Button>
          ) : null}

          {allowModify ? (
            <label className="flex min-h-10 lg:min-h-8 items-center gap-1.5 text-[13px] text-[var(--fg-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={showDeleted}
                onChange={() => setShowDeleted((v) => !v)}
                className="accent-[var(--accent)]"
              />
              <span>{t('devices.showDeleted')}</span>
            </label>
          ) : null}

          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <CollapsibleFilterBar
        activeCount={activeFilterCount}
        toggleLabel={t('common.filters')}
        resetLabel={t('common.resetFilters')}
        onReset={resetAllFilters}
      >
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center">
          <div className="relative md:min-w-48 md:flex-1">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[var(--fg-muted)]">
              <IconSearch width={15} height={15} />
            </span>
            <input
              type="search"
              aria-label={t('devices.searchPlaceholder')}
              placeholder={t('devices.searchPlaceholder')}
              maxLength={100}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={`${INPUT_CLS} pl-9`}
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
            className={`${SELECT_CLS} w-full md:w-auto`}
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
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('devices.filterApproval')}: {t('common.all')}
            </option>
            <option value="APPROVED">{t('approval.APPROVED')}</option>
            <option value="PENDING">{t('approval.PENDING')}</option>
            <option value="REVOKED">{t('approval.REVOKED')}</option>
          </select>

          <select
            aria-label={t('devices.filterGroup')}
            value={groupParam}
            onChange={(e) =>
              updateUrlParams({ group_id: e.target.value, page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('devices.filterGroup')}: {t('common.all')}
            </option>
            <option value="none">{t('common.noGroup')}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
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
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('devices.filterOutdated')}: {t('common.all')}
            </option>
            <option value="true">{t('devices.outdatedOnly')}</option>
            <option value="false">{t('devices.upToDateOnly')}</option>
          </select>

          <select
            aria-label={t('devices.sortBy')}
            value={sortParam}
            onChange={(e) =>
              updateUrlParams({
                sort: e.target.value as DeviceSortField,
                page: 1,
              })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="created_at">
              {t('devices.sortBy')}: {t('devices.sort.created_at')}
            </option>
            <option value="last_seen_at">
              {t('devices.sortBy')}: {t('devices.sort.last_seen_at')}
            </option>
            <option value="name">
              {t('devices.sortBy')}: {t('devices.sort.name')}
            </option>
            <option value="model">
              {t('devices.sortBy')}: {t('devices.sort.model')}
            </option>
            <option value="os_version">
              {t('devices.sortBy')}: {t('devices.sort.os_version')}
            </option>
            <option value="app_version">
              {t('devices.sortBy')}: {t('devices.sort.app_version')}
            </option>
            <option value="battery_level">
              {t('devices.sortBy')}: {t('devices.sort.battery_level')}
            </option>
          </select>

          <select
            aria-label={t('devices.orderLabel')}
            value={orderParam}
            onChange={(e) =>
              updateUrlParams({
                order: e.target.value as SortOrder,
                page: 1,
              })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="desc">{t('devices.order.desc')}</option>
            <option value="asc">{t('devices.order.asc')}</option>
          </select>
        </div>
      </CollapsibleFilterBar>

      <FilterChips
        chips={filterChips}
        resetLabel={t('common.resetFilters')}
        removeAriaFormatter={(label) => t('common.removeFilter', { label })}
        onResetAll={resetAllFilters}
      />

      {/* Bulk Action Bar (operator+) */}
      {allowModify && selectedIds.size > 0 ? (
        <div
          data-testid="devices-bulk-bar"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--fg-primary)] tabular-nums">
              {t('common.selectedCount', { count: selectedIds.size })}
            </span>
            <Button compact variant="ghost" onClick={() => setSelectedIds(new Set())}>
              {t('common.clearSelection')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t('devices.bulk.setGroup')}
              value={bulkGroupId}
              onChange={(e) => setBulkGroupId(e.target.value)}
              className={SELECT_CLS}
            >
              <option value="">{t('common.noGroup')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <Button
              compact
              disabled={bulkBusy}
              onClick={() => void handleBulkSetGroup()}
            >
              {t('devices.bulk.applyGroup')}
            </Button>
            <Button
              compact
              variant="primary"
              disabled={bulkBusy}
              onClick={() => setBulkConfirm('approve')}
            >
              {t('devices.bulk.approve')}
            </Button>
            <Button
              compact
              variant="danger"
              disabled={bulkBusy}
              onClick={() => setBulkConfirm('revoke')}
            >
              {t('devices.bulk.revoke')}
            </Button>
            <Button
              compact
              variant="danger"
              disabled={bulkBusy}
              onClick={() => setBulkConfirm('delete')}
            >
              <IconTrash width={13} height={13} />
              <span>{t('devices.bulk.delete')}</span>
            </Button>
            {allowExport ? (
              <Button
                compact
                disabled={exporting || bulkBusy}
                onClick={() => void handleExport(true)}
              >
                <IconDownload width={13} height={13} />
                <span>{t('common.exportSelected')}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Error State */}
      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : null}

      {/* Data Panel */}
      <div className={PANEL_CLS} {...view}>
        {loading && items.length === 0 ? (
          <TableSkeleton rows={6} cols={isMobile ? 2 : 7} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('devices.emptyTitle')}
            description={t('devices.emptyDesc')}
            action={
              activeFilterCount > 0 ? (
                <Button onClick={resetAllFilters}>{t('common.resetFilters')}</Button>
              ) : allowEnroll ? (
                <Button variant="primary" onClick={() => navigate('/enrollment-codes')}>
                  <IconKey width={14} height={14} />
                  <span>{t('devices.enrollmentCodesBtn')}</span>
                </Button>
              ) : undefined
            }
          />
        ) : isMobile ? (
          /* Mobile List of Rows (< 768px) */
          <div className="divide-y divide-[var(--border-subtle)]" data-testid="devices-mobile-list">
            {items.map((dev, idx) => {
              const stt = (pageParam - 1) * pageSizeParam + idx + 1;
              let approvalTone: 'success' | 'warning' | 'danger' = 'success';
              if (dev.approval === 'PENDING') approvalTone = 'warning';
              else if (dev.approval === 'REVOKED') approvalTone = 'danger';
              const checked = selectedIds.has(dev.id);

              return (
                <div
                  key={dev.id}
                  data-device-row={dev.id}
                  className={`p-3.5 space-y-2 hover:bg-[var(--bg-hover)] ${
                    checked ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {allowModify ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={t('common.selectRow', { name: dev.name })}
                          onChange={() => toggleSelectRow(dev.id)}
                          className="h-5 w-5 accent-[var(--accent)] shrink-0"
                        />
                      ) : null}
                      <span className="font-mono text-xs text-[var(--fg-muted)] tabular-nums">
                        #{stt}
                      </span>
                      <a
                        href={`#/devices/${encodeURIComponent(dev.id)}`}
                        onClick={(ev) => {
                          ev.preventDefault();
                          navigate(`/devices/${encodeURIComponent(dev.id)}`);
                        }}
                        className="inline-flex min-h-10 items-center text-sm font-semibold text-[var(--accent)] hover:underline break-words"
                      >
                        {dev.name}
                      </a>
                    </div>
                    {allowModify ? (
                      <Button
                        compact
                        variant="ghost"
                        aria-label={`${t('common.edit')} ${dev.name}`}
                        onClick={() => openInlineEdit(dev)}
                      >
                        <IconEdit width={14} height={14} />
                      </Button>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={dev.status === 'ONLINE' ? 'success' : 'neutral'}>
                      {t(`status.${dev.status}`)}
                    </Badge>
                    <Badge tone={approvalTone}>{t(`approval.${dev.approval}`)}</Badge>
                    {dev.outdated ? (
                      <Badge tone="warning">{t('device.outdatedBadge')}</Badge>
                    ) : null}
                    {dev.group_name ? (
                      <Badge tone="neutral">{dev.group_name}</Badge>
                    ) : null}
                  </div>

                  {dev.install_id ? (
                    <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)] font-mono">
                      <span title={dev.install_id}>{shortenId(dev.install_id)}</span>
                      <InlineCopyButton
                        value={dev.install_id}
                        copyLabel={t('common.copy')}
                        copiedLabel={t('common.copied')}
                      />
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[var(--fg-secondary)]">
                    <span>
                      {dev.model ?? '—'}{dev.os_version ? ` · iOS ${dev.os_version}` : ''}
                    </span>
                    <span className="font-mono tabular-nums">
                      {dev.app_version ? `v${dev.app_version}` : '—'}{dev.app_build ? ` (${dev.app_build})` : ''}
                    </span>
                  </div>

                  {dev.note ? (
                    <p className="text-xs text-[var(--fg-muted)] break-words">{dev.note}</p>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-muted)] tabular-nums">
                    <span>
                      {t('devices.col.battery')}: {formatBattery(dev.battery_level)} ·{' '}
                      {t('devices.col.disk')}: {formatDiskMb(dev.free_disk_mb)}
                    </span>
                    <span>{fmtRelative(dev.last_seen_at)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Desktop Dense Table (>= 768px) */
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  {allowModify ? (
                    <th className="w-10 px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={t('common.selectAllPage')}
                        checked={allOnPageSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someOnPageSelected;
                        }}
                        onChange={toggleSelectAllPage}
                        className="accent-[var(--accent)]"
                      />
                    </th>
                  ) : null}
                  <th className="w-12 px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('common.stt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('devices.col.name')}
                  </th>
                  {visibleCols.has('deviceId') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.deviceId')}
                    </th>
                  ) : null}
                  {visibleCols.has('model') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.model')}
                    </th>
                  ) : null}
                  {visibleCols.has('ios') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.ios')}
                    </th>
                  ) : null}
                  {visibleCols.has('appVersion') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.appVersion')}
                    </th>
                  ) : null}
                  {visibleCols.has('group') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.group')}
                    </th>
                  ) : null}
                  {visibleCols.has('status') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.status')}
                    </th>
                  ) : null}
                  {visibleCols.has('lastSeen') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.lastSeen')}
                    </th>
                  ) : null}
                  {visibleCols.has('note') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.note')}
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
                  {visibleCols.has('installId') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.installId')}
                    </th>
                  ) : null}
                  {visibleCols.has('lastSync') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.lastSync')}
                    </th>
                  ) : null}
                  {visibleCols.has('syncPages') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.syncPages')}
                    </th>
                  ) : null}
                  {visibleCols.has('accountUid') ? (
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {t('devices.col.accountUid')}
                    </th>
                  ) : null}
                  {allowModify ? (
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                      {t('common.actions')}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((dev, idx) => {
                  const stt = (pageParam - 1) * pageSizeParam + idx + 1;
                  let approvalTone: 'success' | 'warning' | 'danger' = 'success';
                  if (dev.approval === 'PENDING') approvalTone = 'warning';
                  else if (dev.approval === 'REVOKED') approvalTone = 'danger';
                  const checked = selectedIds.has(dev.id);

                  return (
                    <tr
                      key={dev.id}
                      data-device-row={dev.id}
                      className={`hover:bg-[var(--bg-hover)] ${
                        checked ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                    >
                      {allowModify ? (
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            aria-label={t('common.selectRow', { name: dev.name })}
                            onChange={() => toggleSelectRow(dev.id)}
                            className="accent-[var(--accent)]"
                          />
                        </td>
                      ) : null}

                      <td className="px-3 py-2.5 font-mono text-xs tabular-nums text-[var(--fg-muted)]">
                        {stt}
                      </td>

                      <td className="px-3 py-2.5 max-w-56">
                        <a
                          href={`#/devices/${encodeURIComponent(dev.id)}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            navigate(`/devices/${encodeURIComponent(dev.id)}`);
                          }}
                          title={dev.name}
                          className="inline-flex min-h-7 max-w-full items-center font-medium text-[var(--accent)] hover:underline"
                        >
                          <span className="truncate">{dev.name}</span>
                        </a>
                      </td>

                      {visibleCols.has('deviceId') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {dev.install_id ? (
                            <div className="inline-flex items-center gap-1">
                              <span
                                className="font-mono text-xs text-[var(--fg-secondary)]"
                                title={dev.install_id}
                              >
                                {shortenId(dev.install_id)}
                              </span>
                              <InlineCopyButton
                                value={dev.install_id}
                                copyLabel={t('common.copy')}
                                copiedLabel={t('common.copied')}
                              />
                            </div>
                          ) : (
                            <span className="text-xs text-[var(--fg-muted)]">—</span>
                          )}
                        </td>
                      ) : null}

                      {visibleCols.has('model') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-secondary)]">
                          {dev.model}
                        </td>
                      ) : null}

                      {visibleCols.has('ios') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-[var(--fg-secondary)]">
                          {dev.os_version}
                        </td>
                      ) : null}

                      {visibleCols.has('appVersion') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="font-mono tabular-nums text-[var(--fg-primary)]">
                            {dev.app_version}
                          </span>
                          <span className="ml-1 font-mono text-xs text-[var(--fg-muted)]">
                            ({dev.app_build})
                          </span>
                          {dev.outdated ? (
                            <Badge tone="warning" className="ml-1.5">
                              {t('device.outdatedBadge')}
                            </Badge>
                          ) : null}
                        </td>
                      ) : null}

                      {visibleCols.has('group') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-secondary)]">
                          {dev.group_name ? (
                            <Badge tone="neutral">{dev.group_name}</Badge>
                          ) : (
                            <span className="text-[var(--fg-muted)]">{t('common.none')}</span>
                          )}
                        </td>
                      ) : null}

                      {visibleCols.has('status') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Badge tone={dev.status === 'ONLINE' ? 'success' : 'neutral'}>
                              {t(`status.${dev.status}`)}
                            </Badge>
                            {dev.approval !== 'APPROVED' ? (
                              <Badge tone={approvalTone}>
                                {t(`approval.${dev.approval}`)}
                              </Badge>
                            ) : null}
                          </div>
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

                      {visibleCols.has('note') ? (
                        <td
                          className="px-3 py-2.5 max-w-44 truncate text-xs text-[var(--fg-muted)]"
                          title={dev.note || undefined}
                        >
                          {dev.note || t('common.none')}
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

                      {visibleCols.has('installId') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-[var(--fg-muted)]">
                          {dev.install_id}
                        </td>
                      ) : null}

                      {visibleCols.has('lastSync') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                          {fmtDateTime(dev.last_sync_at)}
                        </td>
                      ) : null}

                      {visibleCols.has('syncPages') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-secondary)]">
                          {dev.sync_page_count}
                        </td>
                      ) : null}

                      {visibleCols.has('accountUid') ? (
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-[var(--fg-secondary)]">
                          {dev.account_uid ?? '—'}
                        </td>
                      ) : null}

                      {allowModify ? (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {dev.deleted_at ? (
                              <Button
                                compact
                                variant="primary"
                                aria-label={`${t('devices.restoreBtn')} ${dev.name}`}
                                onClick={() => void handleRestoreDevice(dev.id)}
                              >
                                <span>{t('devices.restoreBtn')}</span>
                              </Button>
                            ) : (
                              <>
                                <Button
                                  compact
                                  variant="ghost"
                                  aria-label={`${t('common.edit')} ${dev.name}`}
                                  onClick={() => openInlineEdit(dev)}
                                >
                                  <IconEdit width={13} height={13} />
                                  <span>{t('common.edit')}</span>
                                </Button>
                                <Button
                                  compact
                                  variant="ghost"
                                  aria-label={`${t('devices.deleteBtn')} ${dev.name}`}
                                  onClick={() => setDeleteTarget(dev)}
                                >
                                  <IconTrash width={13} height={13} />
                                </Button>
                              </>
                            )}
                          </div>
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
          onPageSizeChange={(nextSize) => updateUrlParams({ page_size: nextSize, page: 1 })}
        />
      </div>

      {/* Inline Rename / Group / Note Dialog */}
      <Dialog
        open={editTarget !== null}
        title={t('deviceDetail.editTitle')}
        closeLabel={t('common.close')}
        busy={editSaving}
        onClose={() => setEditTarget(null)}
      >
        <form onSubmit={(e) => void handleSaveInlineEdit(e)} className="space-y-3">
          {editErr ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {tError(editErr)}
            </div>
          ) : null}

          <div>
            <label
              htmlFor="inline-dev-name"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('deviceDetail.nameLabel')}
            </label>
            <input
              id="inline-dev-name"
              type="text"
              required
              minLength={1}
              maxLength={80}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label
              htmlFor="inline-dev-group"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('deviceDetail.groupLabel')}
            </label>
            <select
              id="inline-dev-group"
              value={editGroupId}
              onChange={(e) => setEditGroupId(e.target.value)}
              className={`${SELECT_CLS} w-full`}
            >
              <option value="">{t('common.noGroup')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="inline-dev-note"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('deviceDetail.noteLabel')}
            </label>
            <textarea
              id="inline-dev-note"
              rows={3}
              maxLength={500}
              placeholder={t('deviceDetail.notePlaceholder')}
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              className={`${INPUT_CLS} py-2`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={editSaving} onClick={() => setEditTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={editSaving}>
              {editSaving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Bulk Approve / Revoke / Delete Confirm Dialog */}
      <Dialog
        open={bulkConfirm !== null}
        title={
          bulkConfirm === 'approve'
            ? t('devices.bulk.approveTitle', { count: selectedIds.size })
            : bulkConfirm === 'delete'
              ? t('devices.bulk.deleteTitle', { count: selectedIds.size })
              : t('devices.bulk.revokeTitle', { count: selectedIds.size })
        }
        description={
          bulkConfirm === 'approve'
            ? t('devices.bulk.approveDesc')
            : bulkConfirm === 'delete'
              ? t('devices.bulk.deleteDesc')
              : t('devices.bulk.revokeDesc')
        }
        closeLabel={t('common.close')}
        busy={bulkBusy}
        onClose={() => setBulkConfirm(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={bulkBusy} onClick={() => setBulkConfirm(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={bulkConfirm === 'approve' ? 'primary' : 'danger'}
            disabled={bulkBusy}
            onClick={() => {
              if (bulkConfirm === 'delete') void handleBulkDelete();
              else void handleBulkApproveOrRevoke();
            }}
          >
            {bulkConfirm === 'approve'
              ? t('devices.bulk.approve')
              : bulkConfirm === 'delete'
                ? t('devices.bulk.delete')
                : t('devices.bulk.revoke')}
          </Button>
        </div>
      </Dialog>

      {/* Add Device Dialog */}
      <Dialog
        open={addOpen}
        title={t('devices.addDeviceTitle')}
        closeLabel={t('common.close')}
        busy={addSaving}
        onClose={() => setAddOpen(false)}
      >
        <form onSubmit={(e) => void handleAddDevice(e)} className="space-y-3">
          {addErr ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {tError(addErr)}
            </div>
          ) : null}

          <div>
            <label htmlFor="add-dev-name" className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]">
              {t('devices.addDeviceNameLabel')}
            </label>
            <input
              id="add-dev-name"
              type="text"
              required
              minLength={1}
              maxLength={80}
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label htmlFor="add-dev-ip" className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]">
              {t('devices.addDeviceIpLabel')}
            </label>
            <input
              id="add-dev-ip"
              type="text"
              maxLength={45}
              placeholder={t('devices.addDeviceIpPlaceholder')}
              value={addIp}
              onChange={(e) => setAddIp(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label htmlFor="add-dev-model" className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]">
              {t('devices.addDeviceModelLabel')}
            </label>
            <input
              id="add-dev-model"
              type="text"
              maxLength={80}
              placeholder={t('devices.addDeviceModelPlaceholder')}
              value={addModel}
              onChange={(e) => setAddModel(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label htmlFor="add-dev-group" className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]">
              {t('deviceDetail.groupLabel')}
            </label>
            <select
              id="add-dev-group"
              value={addGroupId}
              onChange={(e) => setAddGroupId(e.target.value)}
              className={`${SELECT_CLS} w-full`}
            >
              <option value="">{t('common.noGroup')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={addSaving} onClick={() => setAddOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={addSaving}>
              {addSaving ? t('common.saving') : t('devices.addDevice')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Scan LAN Dialog — XXTouch style */}
      <Dialog
        open={scanOpen}
        title={t('devices.scanLanTitle')}
        closeLabel={t('common.close')}
        busy={scanning}
        onClose={() => setScanOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        {scanning ? (
          <div className="space-y-3 py-6">
            <div className="flex items-center justify-center gap-3">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-[var(--border)] border-t-[var(--accent)]" />
              <p className="text-sm font-medium text-[var(--fg-secondary)]">{t('devices.scanLanDesc')}</p>
            </div>
            <div className="mx-auto h-1.5 w-64 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div className="h-full animate-pulse rounded-full bg-[var(--accent)]" style={{width:'60%'}} />
            </div>
          </div>
        ) : scanResults.length === 0 ? (
          <p className="py-6 text-center text-sm text-[var(--fg-secondary)]">{t('devices.scanLanEmpty')}</p>
        ) : (
          <>
            <p className="mb-3 text-sm text-[var(--fg-secondary)]">
              {t('devices.scanLanFound').replace('{count}', String(scanResults.length))}
            </p>
            <div className="max-h-[400px] space-y-2 overflow-y-auto">
              {scanResults.map((item) => {
                const batColor = item.battery > 50 ? 'text-[var(--status-ok)]' : item.battery > 20 ? 'text-[var(--status-warn)]' : 'text-[var(--status-err)]';
                return (
                  <div
                    key={item.ip}
                    className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 ${
                      item.already_added
                        ? 'border-[var(--status-ok-border)] bg-[var(--status-ok-bg)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    {/* Device icon */}
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-lg">
                      📱
                    </div>
                    {/* Info */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-[var(--fg-primary)] truncate">{item.name}</span>
                        <Badge tone="neutral">{item.model || item.service}</Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-xs text-[var(--fg-muted)]">
                        <span className="font-mono">{item.ip}:{item.port}</span>
                        {item.os_version ? <span>iOS {item.os_version}</span> : null}
                        {item.engine_version ? <span>Engine {item.engine_version}</span> : null}
                        {item.battery >= 0 ? (
                          <span className={batColor}>🔋 {item.battery}%</span>
                        ) : null}
                      </div>
                    </div>
                    {/* Action */}
                    <div className="shrink-0">
                      {item.already_added ? (
                        <Badge tone="success">✓ Đã thêm</Badge>
                      ) : (
                        <Button
                          compact
                          variant="primary"
                          disabled={scanAddingIp === item.ip}
                          onClick={() => void handleScanAdd(item)}
                        >
                          {scanAddingIp === item.ip ? '…' : t('devices.scanLanAdd')}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-3">
          <Button onClick={() => setScanOpen(false)}>{t('common.close')}</Button>
          {!scanning && (
            <Button variant="primary" onClick={() => void handleScanLan()}>
              <IconRefresh width={14} height={14} />
              <span>{t('devices.scanLan')}</span>
            </Button>
          )}
        </div>
      </Dialog>

      {/* Single Delete Confirm Dialog */}
      <Dialog
        open={deleteTarget !== null}
        title={t('devices.deleteTitle')}
        description={t('devices.deleteDesc')}
        closeLabel={t('common.close')}
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={deleteBusy}
            onClick={() => void handleDeleteDevice()}
          >
            {t('devices.deleteBtn')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
