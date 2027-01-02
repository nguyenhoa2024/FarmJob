import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { onDataChanged, useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient, triggerCsvDownload } from '../lib/api.ts';
import {
  canDeleteAccounts,
  canEditAccounts,
  canExportAccounts,
  canImportAccounts,
  canManageGroups,
} from '../lib/permissions.ts';
import { buildRoute } from '../lib/router.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type {
  AccessStatus,
  Account,
  AccountSortField,
  Group,
  ManagedPage,
  SortOrder,
  Source,
} from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { AccountGroupsDialog } from '../components/AccountGroupsDialog.tsx';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { FilterChips, type FilterChip } from '../components/FilterChips.tsx';
import { ImportWizardDialog } from '../components/ImportWizardDialog.tsx';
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
  accessStatusTone,
  checkStatusTone,
} from '../components/ui.tsx';
import {
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconEdit,
  IconFolder,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconUpload,
} from '../components/icons.tsx';

const VALID_STATUSES = new Set<AccessStatus>([
  'AUTHORIZED',
  'PENDING',
  'EXPIRED',
  'REVOKED',
]);
const VALID_SOURCES = new Set<Source>(['manual', 'import', 'api']);
const VALID_SORTS = new Set<AccountSortField>([
  'updated_at',
  'created_at',
  'synced_at',
  'name',
  'uid',
  'pages_count',
]);

export function AccountsScreen() {
  const {
    route,
    navigate,
    session,
    t,
    tError,
    fmtRelative,
    fmtDateTime,
    pushToast,
  } = useApp();

  const isMobile = useIsMobileLayout();
  const role = session?.user.role;
  const allowEdit = canEditAccounts(role);
  const allowImport = canImportAccounts(role);
  const allowExport = canExportAccounts(role);
  const allowDelete = canDeleteAccounts(role);
  const allowGroups = canManageGroups(role);

  // URL filters
  const qParam = route.query.get('q') ?? '';
  const statusRaw = route.query.get('status') ?? '';
  const statusParam: AccessStatus | '' = VALID_STATUSES.has(statusRaw as AccessStatus)
    ? (statusRaw as AccessStatus)
    : '';
  const groupParam = route.query.get('group_id') ?? '';
  const sourceRaw = route.query.get('source') ?? '';
  const sourceParam: Source | '' = VALID_SOURCES.has(sourceRaw as Source)
    ? (sourceRaw as Source)
    : '';
  const hasPagesRaw = route.query.get('has_pages') ?? '';
  const hasPagesParam: boolean | '' =
    hasPagesRaw === 'true' ? true : hasPagesRaw === 'false' ? false : '';
  const sortRaw = route.query.get('sort') ?? 'updated_at';
  const sortParam: AccountSortField = VALID_SORTS.has(sortRaw as AccountSortField)
    ? (sortRaw as AccountSortField)
    : 'updated_at';
  const orderParam: SortOrder = route.query.get('order') === 'asc' ? 'asc' : 'desc';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;

  const [searchInput, setSearchInput] = useState(qParam);
  useEffect(() => setSearchInput(qParam), [qParam]);

  const [items, setItems] = useState<Account[]>([]);
  const [total, setTotal] = useState(0);
  const [groups, setGroups] = useState<Group[]>([]);
  const [exporting, setExporting] = useState(false);

  // Selection surviving paging
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkGroupId, setBulkGroupId] = useState('');
  const [bulkStatus, setBulkStatus] = useState<AccessStatus>('AUTHORIZED');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  // Create / Edit dialog
  const [formMode, setFormMode] = useState<'create' | Account | null>(null);
  const [formUid, setFormUid] = useState('');
  const [formName, setFormName] = useState('');
  const [formGroupId, setFormGroupId] = useState('');
  const [formStatus, setFormStatus] = useState<AccessStatus>('PENDING');
  const [formNote, setFormNote] = useState('');
  const [formErr, setFormErr] = useState<unknown>(null);
  const [formSaving, setFormSaving] = useState(false);

  // Single delete dialog
  const [deleteTarget, setDeleteTarget] = useState<Account | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Secondary dialogs
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // Expandable pages per account
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [expandedPages, setExpandedPages] = useState<Map<string, ManagedPage[]>>(() => new Map());

  const updateUrl = useCallback(
    (
      overrides: Partial<{
        q: string;
        status: AccessStatus | '';
        group_id: string;
        source: Source | '';
        has_pages: boolean | '';
        sort: AccountSortField;
        order: SortOrder;
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextQ = overrides.q !== undefined ? overrides.q : qParam;
      const nextStatus = overrides.status !== undefined ? overrides.status : statusParam;
      const nextGroup = overrides.group_id !== undefined ? overrides.group_id : groupParam;
      const nextSource = overrides.source !== undefined ? overrides.source : sourceParam;
      const nextHasPages =
        overrides.has_pages !== undefined ? overrides.has_pages : hasPagesParam;
      const nextSort = overrides.sort !== undefined ? overrides.sort : sortParam;
      const nextOrder = overrides.order !== undefined ? overrides.order : orderParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/accounts', {
          q: nextQ || undefined,
          status: nextStatus || undefined,
          group_id: nextGroup || undefined,
          source: nextSource || undefined,
          has_pages: nextHasPages === '' ? undefined : nextHasPages,
          sort: nextSort !== 'updated_at' ? nextSort : undefined,
          order: nextOrder !== 'desc' ? nextOrder : undefined,
          page: nextPage > 1 ? nextPage : undefined,
          page_size: nextSize !== 25 ? nextSize : undefined,
        }),
        { replace },
      );
    },
    [
      qParam,
      statusParam,
      groupParam,
      sourceParam,
      hasPagesParam,
      sortParam,
      orderParam,
      pageParam,
      pageSizeParam,
      navigate,
    ],
  );

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === qParam) return;
    const handle = window.setTimeout(() => {
      updateUrl({ q: trimmed, page: 1 }, true);
    }, 220);
    return () => window.clearTimeout(handle);
  }, [searchInput, qParam, updateUrl]);

  const fetchAll = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        apiClient.getAccounts(
          {
            q: qParam || undefined,
            status: statusParam || undefined,
            group_id: groupParam || undefined,
            source: sourceParam || undefined,
            has_pages: hasPagesParam,
            sort: sortParam,
            order: orderParam,
            page: pageParam,
            page_size: pageSizeParam,
          },
          signal,
        ),
        apiClient.getGroups('account', signal),
      ]),
    [
      qParam,
      statusParam,
      groupParam,
      sourceParam,
      hasPagesParam,
      sortParam,
      orderParam,
      pageParam,
      pageSizeParam,
    ],
  );

  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    true,
    fetchAll,
    ([res, grpRes]) => {
      setItems(res.items);
      setTotal(res.total);
      setGroups(grpRes.items);
    },
    onDataChanged(['accounts', 'groups', 'pages']),
  );

  const groupNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of groups) m.set(g.id, g.name);
    return m;
  }, [groups]);

  const pageIds = items.map((a) => a.id);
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

  const openCreateDialog = () => {
    setFormMode('create');
    setFormUid('');
    setFormName('');
    setFormGroupId('');
    setFormStatus('PENDING');
    setFormNote('');
    setFormErr(null);
  };

  const openEditDialog = (acc: Account) => {
    setFormMode(acc);
    setFormUid(acc.uid);
    setFormName(acc.name);
    setFormGroupId(acc.group_id ?? '');
    setFormStatus(acc.status);
    setFormNote(acc.note);
    setFormErr(null);
  };

  const handleSaveForm = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!formMode) return;
    setFormSaving(true);
    setFormErr(null);
    try {
      if (formMode === 'create') {
        await apiClient.createAccount({
          uid: formUid.trim(),
          name: formName.trim(),
          group_id: formGroupId === '' ? null : formGroupId,
          status: formStatus,
          note: formNote,
        });
        pushToast({ kind: 'success', message: t('accounts.createdToast') });
      } else {
        await apiClient.patchAccount(formMode.id, {
          name: formName.trim(),
          group_id: formGroupId === '' ? null : formGroupId,
          status: formStatus,
          note: formNote,
        });
        pushToast({ kind: 'success', message: t('accounts.updatedToast') });
      }
      setFormMode(null);
      reload(true);
    } catch (err) {
      setFormErr(err);
    } finally {
      setFormSaving(false);
    }
  };

  const handleDeleteSingle = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await apiClient.deleteAccount(deleteTarget.id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(deleteTarget.id);
        return next;
      });
      setDeleteTarget(null);
      pushToast({ kind: 'success', message: t('accounts.deletedToast') });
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

  const handleBulkAction = async (
    action: 'set_group' | 'set_status' | 'delete',
  ) => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiClient.bulkAccounts({
        ids: Array.from(selectedIds),
        action,
        group_id: action === 'set_group' ? (bulkGroupId === '' ? null : bulkGroupId) : undefined,
        status: action === 'set_status' ? bulkStatus : undefined,
      });
      pushToast({
        kind: 'success',
        message: t('common.bulkResult', { changed: res.changed, skipped: res.skipped }),
      });
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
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

  const handleExport = async (onlySelected = false) => {
    setExporting(true);
    try {
      if (onlySelected) {
        const ids = Array.from(selectedIds);
        if (ids.length > 100) {
          pushToast({ kind: 'warning', message: t('common.exportLimitHint') });
          return;
        }
        const { csvText, filename } = await apiClient.exportAccountsCsv({
          ids: ids.join(','),
        });
        triggerCsvDownload(csvText, filename);
      } else {
        const { csvText, filename } = await apiClient.exportAccountsCsv({
          q: qParam || undefined,
          status: statusParam || undefined,
          group_id: groupParam || undefined,
          source: sourceParam || undefined,
          has_pages: hasPagesParam,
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

  const toggleExpand = async (accId: string) => {
    const next = new Set(expandedIds);
    if (next.has(accId)) {
      next.delete(accId);
    } else {
      next.add(accId);
      if (!expandedPages.has(accId)) {
        try {
          const res = await apiClient.getAccountPages(accId);
          setExpandedPages((prev) => new Map(prev).set(accId, res.items));
        } catch {
          /* ignore — row stays empty */
        }
      }
    }
    setExpandedIds(next);
  };

  const filterChips: FilterChip[] = [];
  if (qParam) {
    filterChips.push({
      key: 'q',
      label: t('common.filters'),
      value: qParam,
      onRemove: () => {
        setSearchInput('');
        updateUrl({ q: '', page: 1 });
      },
    });
  }
  if (statusParam) {
    filterChips.push({
      key: 'status',
      label: t('accounts.filterStatus'),
      value: t(`accessStatus.${statusParam}` as TranslationKey),
      onRemove: () => updateUrl({ status: '', page: 1 }),
    });
  }
  if (groupParam) {
    filterChips.push({
      key: 'group_id',
      label: t('accounts.filterGroup'),
      value:
        groupParam === 'none'
          ? t('common.noGroup')
          : groupNameMap.get(groupParam) ?? groupParam,
      onRemove: () => updateUrl({ group_id: '', page: 1 }),
    });
  }
  if (sourceParam) {
    filterChips.push({
      key: 'source',
      label: t('accounts.filterSource'),
      value: t(`source.${sourceParam}` as TranslationKey),
      onRemove: () => updateUrl({ source: '', page: 1 }),
    });
  }
  if (hasPagesParam !== '') {
    filterChips.push({
      key: 'has_pages',
      label: t('accounts.filterHasPages'),
      value: hasPagesParam ? t('accounts.hasPagesYes') : t('accounts.hasPagesNo'),
      onRemove: () => updateUrl({ has_pages: '', page: 1 }),
    });
  }

  const activeFilterCount =
    filterChips.length +
    (sortParam !== 'updated_at' ? 1 : 0) +
    (orderParam !== 'desc' ? 1 : 0);

  const resetAllFilters = () => {
    setSearchInput('');
    navigate('/accounts');
  };

  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));
  usePageInRange(ready, pageParam, totalPages, (p) => updateUrl({ page: p }, true));

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('accounts.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('accounts.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {allowEdit ? (
            <Button variant="primary" onClick={openCreateDialog} data-testid="create-account-btn">
              <IconPlus width={14} height={14} />
              <span>{t('accounts.createBtn')}</span>
            </Button>
          ) : null}
          {allowImport ? (
            <Button onClick={() => setImportOpen(true)} data-testid="import-accounts-btn">
              <IconUpload width={14} height={14} />
              <span>{t('common.import')}</span>
            </Button>
          ) : null}
          {allowGroups ? (
            <Button onClick={() => setGroupsOpen(true)} data-testid="manage-account-groups-btn">
              <IconFolder width={14} height={14} />
              <span>{t('groups.manageAccountGroups')}</span>
            </Button>
          ) : null}
          {allowExport ? (
            <Button disabled={exporting} onClick={() => void handleExport(false)}>
              <IconDownload width={14} height={14} />
              <span>{exporting ? t('common.exporting') : t('common.exportCsv')}</span>
            </Button>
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
              aria-label={t('accounts.searchPlaceholder')}
              placeholder={t('accounts.searchPlaceholder')}
              maxLength={100}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={`${INPUT_CLS} pl-9`}
            />
          </div>

          <select
            aria-label={t('accounts.filterStatus')}
            value={statusParam}
            onChange={(e) =>
              updateUrl({ status: e.target.value as AccessStatus | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('accounts.filterStatus')}: {t('common.all')}
            </option>
            <option value="AUTHORIZED">{t('accessStatus.AUTHORIZED')}</option>
            <option value="PENDING">{t('accessStatus.PENDING')}</option>
            <option value="EXPIRED">{t('accessStatus.EXPIRED')}</option>
            <option value="REVOKED">{t('accessStatus.REVOKED')}</option>
          </select>

          <select
            aria-label={t('accounts.filterGroup')}
            value={groupParam}
            onChange={(e) => updateUrl({ group_id: e.target.value, page: 1 })}
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('accounts.filterGroup')}: {t('common.all')}
            </option>
            <option value="none">{t('common.noGroup')}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>

          <select
            aria-label={t('accounts.filterSource')}
            value={sourceParam}
            onChange={(e) =>
              updateUrl({ source: e.target.value as Source | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('accounts.filterSource')}: {t('common.all')}
            </option>
            <option value="manual">{t('source.manual')}</option>
            <option value="import">{t('source.import')}</option>
            <option value="api">{t('source.api')}</option>
          </select>

          <select
            aria-label={t('accounts.filterHasPages')}
            value={hasPagesParam === '' ? '' : String(hasPagesParam)}
            onChange={(e) => {
              const v = e.target.value;
              updateUrl({
                has_pages: v === 'true' ? true : v === 'false' ? false : '',
                page: 1,
              });
            }}
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('accounts.filterHasPages')}: {t('common.all')}
            </option>
            <option value="true">{t('accounts.hasPagesYes')}</option>
            <option value="false">{t('accounts.hasPagesNo')}</option>
          </select>

          <select
            aria-label={t('accounts.sortBy')}
            value={sortParam}
            onChange={(e) =>
              updateUrl({ sort: e.target.value as AccountSortField, page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="updated_at">
              {t('accounts.sortBy')}: {t('accounts.sort.updated_at')}
            </option>
            <option value="created_at">
              {t('accounts.sortBy')}: {t('accounts.sort.created_at')}
            </option>
            <option value="synced_at">
              {t('accounts.sortBy')}: {t('accounts.sort.synced_at')}
            </option>
            <option value="name">
              {t('accounts.sortBy')}: {t('accounts.sort.name')}
            </option>
            <option value="uid">
              {t('accounts.sortBy')}: {t('accounts.sort.uid')}
            </option>
            <option value="pages_count">
              {t('accounts.sortBy')}: {t('accounts.sort.pages_count')}
            </option>
          </select>

          <select
            aria-label={t('devices.orderLabel')}
            value={orderParam}
            onChange={(e) => updateUrl({ order: e.target.value as SortOrder, page: 1 })}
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

      {/* Bulk Bar */}
      {allowEdit && selectedIds.size > 0 ? (
        <div
          data-testid="accounts-bulk-bar"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold tabular-nums">
              {t('common.selectedCount', { count: selectedIds.size })}
            </span>
            <Button compact variant="ghost" onClick={() => setSelectedIds(new Set())}>
              {t('common.clearSelection')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t('accounts.bulk.setGroup')}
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
              onClick={() => void handleBulkAction('set_group')}
            >
              {t('accounts.bulk.setGroup')}
            </Button>

            <select
              aria-label={t('accounts.bulk.setStatus')}
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value as AccessStatus)}
              className={SELECT_CLS}
            >
              <option value="AUTHORIZED">{t('accessStatus.AUTHORIZED')}</option>
              <option value="PENDING">{t('accessStatus.PENDING')}</option>
              <option value="EXPIRED">{t('accessStatus.EXPIRED')}</option>
              <option value="REVOKED">{t('accessStatus.REVOKED')}</option>
            </select>
            <Button
              compact
              disabled={bulkBusy}
              onClick={() => void handleBulkAction('set_status')}
            >
              {t('accounts.bulk.setStatus')}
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

            {allowDelete ? (
              <Button
                compact
                variant="danger"
                disabled={bulkBusy}
                onClick={() => setBulkDeleteOpen(true)}
              >
                <IconTrash width={13} height={13} />
                <span>{t('common.delete')}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : null}

      {/* Data Table / Mobile Rows */}
      <div className={PANEL_CLS} {...view}>
        {loading && items.length === 0 ? (
          <TableSkeleton rows={5} cols={isMobile ? 2 : 8} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('accounts.emptyTitle')}
            description={t('accounts.emptyDesc')}
            action={
              activeFilterCount > 0 ? (
                <Button onClick={resetAllFilters}>{t('common.resetFilters')}</Button>
              ) : allowEdit ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="primary" onClick={openCreateDialog}>
                    <IconPlus width={14} height={14} />
                    <span>{t('accounts.createBtn')}</span>
                  </Button>
                  {allowImport ? (
                    <Button onClick={() => setImportOpen(true)}>
                      <IconUpload width={14} height={14} />
                      <span>{t('common.import')}</span>
                    </Button>
                  ) : null}
                </div>
              ) : undefined
            }
          />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]" data-testid="accounts-mobile-list">
            {items.map((acc, idx) => {
              const stt = (pageParam - 1) * pageSizeParam + idx + 1;
              const checked = selectedIds.has(acc.id);
              return (
                <div
                  key={acc.id}
                  data-account-row={acc.id}
                  className={`p-3.5 space-y-2 hover:bg-[var(--bg-hover)] ${
                    checked ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {allowEdit ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={t('common.selectRow', { name: acc.name })}
                          onChange={() => toggleSelectRow(acc.id)}
                          className="h-5 w-5 accent-[var(--accent)] shrink-0"
                        />
                      ) : null}
                      <span className="font-mono text-xs text-[var(--fg-muted)] tabular-nums">
                        #{stt}
                      </span>
                      <a
                        href={`#/accounts/${encodeURIComponent(acc.id)}`}
                        onClick={(ev) => {
                          ev.preventDefault();
                          navigate(`/accounts/${encodeURIComponent(acc.id)}`);
                        }}
                        className="inline-flex min-h-10 items-center text-sm font-semibold text-[var(--accent)] hover:underline break-words"
                      >
                        {acc.name}
                      </a>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 font-mono text-xs text-[var(--fg-secondary)]">
                    <span>{acc.uid}</span>
                    <InlineCopyButton
                      value={acc.uid}
                      copyLabel={t('common.copy')}
                      copiedLabel={t('common.copied')}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={accessStatusTone(acc.status)}>
                      {t(`accessStatus.${acc.status}` as TranslationKey)}
                    </Badge>
                    <Badge tone="neutral">
                      {t(`source.${acc.source}` as TranslationKey)}
                    </Badge>
                    {acc.group_name ? (
                      <Badge tone="neutral">{acc.group_name}</Badge>
                    ) : null}
                    <a
                      href={`#/pages?account_id=${encodeURIComponent(acc.id)}`}
                      onClick={(ev) => {
                        ev.preventDefault();
                        navigate(`/pages?account_id=${encodeURIComponent(acc.id)}`);
                      }}
                      className="inline-flex min-h-8 items-center text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      {acc.pages_count} {t('accounts.col.pagesCount')}
                    </a>
                    {acc.live_count > 0 ? <Badge tone="success">{acc.live_count} L</Badge> : null}
                    {acc.die_count > 0 ? <Badge tone="danger">{acc.die_count} D</Badge> : null}
                    {acc.unknown_count > 0 ? <Badge tone="neutral">{acc.unknown_count} U</Badge> : null}
                  </div>

                  {acc.device_name ? (
                    <div className="text-xs text-[var(--fg-muted)]">
                      {t('accounts.deviceName')}: {acc.device_name}
                    </div>
                  ) : null}

                  {acc.note ? (
                    <p className="text-xs text-[var(--fg-muted)] break-words">{acc.note}</p>
                  ) : null}

                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--fg-muted)] tabular-nums">
                    <span>{fmtRelative(acc.updated_at)}</span>
                    <div className="flex items-center gap-1.5">
                      {allowEdit ? (
                        <Button compact onClick={() => openEditDialog(acc)}>
                          {t('common.edit')}
                        </Button>
                      ) : null}
                      {allowDelete ? (
                        <Button
                          compact
                          variant="danger"
                          onClick={() => setDeleteTarget(acc)}
                        >
                          {t('common.delete')}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  {allowEdit ? (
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
                    {t('accounts.col.uid')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.col.name')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.deviceName')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.col.group')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.col.status')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.col.pagesCount')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.liveCount')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.dieCount')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.unknownCount')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.col.source')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.col.updatedAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('accounts.col.note')}
                  </th>
                  {allowEdit || allowDelete ? (
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                      {t('common.actions')}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((acc, idx) => {
                  const stt = (pageParam - 1) * pageSizeParam + idx + 1;
                  const checked = selectedIds.has(acc.id);
                  return (
                    <Fragment key={acc.id}>
                    <tr
                      data-account-row={acc.id}
                      className={`hover:bg-[var(--bg-hover)] ${
                        checked ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                    >
                      {allowEdit ? (
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            aria-label={t('common.selectRow', { name: acc.name })}
                            onChange={() => toggleSelectRow(acc.id)}
                            className="accent-[var(--accent)]"
                          />
                        </td>
                      ) : null}
                      <td className="px-3 py-2.5 font-mono text-xs tabular-nums text-[var(--fg-muted)]">
                        {stt}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <span className="font-mono text-xs text-[var(--fg-primary)]">
                            {acc.uid}
                          </span>
                          <InlineCopyButton
                            value={acc.uid}
                            copyLabel={t('common.copy')}
                            copiedLabel={t('common.copied')}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 max-w-52">
                        <button
                          type="button"
                          className="mr-1 inline-flex items-center text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                          onClick={() => toggleExpand(acc.id)}
                          aria-label={expandedIds.has(acc.id) ? t('accounts.collapsePages') : t('accounts.expandPages')}
                        >
                          {expandedIds.has(acc.id)
                            ? <IconChevronDown width={14} height={14} />
                            : <IconChevronRight width={14} height={14} />}
                        </button>
                        <a
                          href={`#/accounts/${encodeURIComponent(acc.id)}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            navigate(`/accounts/${encodeURIComponent(acc.id)}`);
                          }}
                          className="inline-flex min-h-7 max-w-full items-center font-medium text-[var(--accent)] hover:underline"
                        >
                          <span className="truncate">{acc.name}</span>
                        </a>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-xs text-[var(--fg-muted)]">
                        {acc.device_name ?? t('common.none')}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {acc.group_name ? (
                          <Badge tone="neutral">{acc.group_name}</Badge>
                        ) : (
                          <span className="text-[var(--fg-muted)]">{t('common.none')}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={accessStatusTone(acc.status)}>
                          {t(`accessStatus.${acc.status}` as TranslationKey)}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                        <a
                          href={`#/pages?account_id=${encodeURIComponent(acc.id)}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            navigate(`/pages?account_id=${encodeURIComponent(acc.id)}`);
                          }}
                          className="font-mono font-medium text-[var(--accent)] hover:underline"
                        >
                          {acc.pages_count}
                        </a>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-center">
                        {acc.live_count > 0 ? (
                          <Badge tone="success">{acc.live_count}</Badge>
                        ) : (
                          <span className="text-[var(--fg-muted)]">0</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-center">
                        {acc.die_count > 0 ? (
                          <Badge tone="danger">{acc.die_count}</Badge>
                        ) : (
                          <span className="text-[var(--fg-muted)]">0</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-center">
                        {acc.unknown_count > 0 ? (
                          <Badge tone="neutral">{acc.unknown_count}</Badge>
                        ) : (
                          <span className="text-[var(--fg-muted)]">0</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone="neutral">
                          {t(`source.${acc.source}` as TranslationKey)}
                        </Badge>
                      </td>
                      <td
                        className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]"
                        title={fmtDateTime(acc.updated_at)}
                      >
                        {fmtRelative(acc.updated_at)}
                      </td>
                      <td
                        className="px-3 py-2.5 max-w-44 truncate text-xs text-[var(--fg-muted)]"
                        title={acc.note || undefined}
                      >
                        {acc.note || t('common.none')}
                      </td>
                      {allowEdit || allowDelete ? (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {allowEdit ? (
                              <Button
                                compact
                                variant="ghost"
                                aria-label={`${t('common.edit')} ${acc.name}`}
                                onClick={() => openEditDialog(acc)}
                              >
                                <IconEdit width={13} height={13} />
                              </Button>
                            ) : null}
                            {allowDelete ? (
                              <Button
                                compact
                                variant="ghost"
                                aria-label={`${t('common.delete')} ${acc.name}`}
                                onClick={() => setDeleteTarget(acc)}
                                className="hover:text-[var(--status-err)]"
                              >
                                <IconTrash width={13} height={13} />
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                    {expandedIds.has(acc.id) ? (
                      <tr className="bg-[var(--bg-subtle)]">
                        <td colSpan={99} className="px-6 py-3">
                          {(() => {
                            const pgs = expandedPages.get(acc.id);
                            if (!pgs) return <span className="text-xs text-[var(--fg-muted)]">Loading…</span>;
                            if (pgs.length === 0)
                              return <span className="text-xs text-[var(--fg-muted)]">{t('accounts.detail.linkedPagesEmpty')}</span>;
                            return (
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-xs uppercase text-[var(--fg-muted)]">
                                    <th className="px-2 py-1 text-left">{t('pages.col.uid')}</th>
                                    <th className="px-2 py-1 text-left">{t('pages.col.name')}</th>
                                    <th className="px-2 py-1 text-left">{t('pages.checkStatus')}</th>
                                    <th className="px-2 py-1 text-left">{t('pages.col.status')}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {pgs.map((pg) => (
                                    <tr key={pg.id} className="hover:bg-[var(--bg-hover)]">
                                      <td className="px-2 py-1 font-mono text-xs">{pg.uid}</td>
                                      <td className="px-2 py-1">
                                        <a
                                          href={`#/pages/${encodeURIComponent(pg.id)}`}
                                          onClick={(ev) => {
                                            ev.preventDefault();
                                            navigate(`/pages/${encodeURIComponent(pg.id)}`);
                                          }}
                                          className="text-[var(--accent)] hover:underline"
                                        >
                                          {pg.name}
                                        </a>
                                      </td>
                                      <td className="px-2 py-1">
                                        <Badge tone={checkStatusTone(pg.check_status)}>
                                          {t(`pages.checkStatus.${pg.check_status}` as TranslationKey)}
                                        </Badge>
                                      </td>
                                      <td className="px-2 py-1">
                                        <Badge tone={accessStatusTone(pg.status as 'AUTHORIZED' | 'PENDING' | 'EXPIRED' | 'REVOKED')}>
                                          {t(`accessStatus.${pg.status}` as TranslationKey)}
                                        </Badge>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            );
                          })()}
                        </td>
                      </tr>
                    ) : null}
                    </Fragment>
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
          onPageChange={(nextPage) => updateUrl({ page: nextPage })}
          onPageSizeChange={(nextSize) => updateUrl({ page_size: nextSize, page: 1 })}
        />
      </div>

      {/* Create / Edit Account Dialog */}
      <Dialog
        open={formMode !== null}
        title={formMode === 'create' ? t('accounts.createTitle') : t('accounts.editTitle')}
        closeLabel={t('common.close')}
        busy={formSaving}
        onClose={() => setFormMode(null)}
      >
        <form onSubmit={(e) => void handleSaveForm(e)} className="space-y-3">
          {formErr ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {tError(formErr)}
            </div>
          ) : null}

          <div>
            <label
              htmlFor="acc-form-uid"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('accounts.field.uid')}
            </label>
            <input
              id="acc-form-uid"
              type="text"
              required
              pattern="^[0-9]{5,20}$"
              disabled={formMode !== 'create' || formSaving}
              value={formUid}
              onChange={(e) => setFormUid(e.target.value)}
              className={`${INPUT_CLS} font-mono`}
            />
            {formMode === 'create' ? (
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                {t('accounts.field.uidHint')}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="acc-form-name"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('accounts.field.name')}
            </label>
            <input
              id="acc-form-name"
              type="text"
              required
              minLength={1}
              maxLength={120}
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="acc-form-group"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('accounts.field.group')}
              </label>
              <select
                id="acc-form-group"
                value={formGroupId}
                onChange={(e) => setFormGroupId(e.target.value)}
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
                htmlFor="acc-form-status"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('accounts.field.status')}
              </label>
              <select
                id="acc-form-status"
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value as AccessStatus)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="AUTHORIZED">{t('accessStatus.AUTHORIZED')}</option>
                <option value="PENDING">{t('accessStatus.PENDING')}</option>
                <option value="EXPIRED">{t('accessStatus.EXPIRED')}</option>
                <option value="REVOKED">{t('accessStatus.REVOKED')}</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="acc-form-note"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('accounts.field.note')}
            </label>
            <textarea
              id="acc-form-note"
              rows={3}
              maxLength={500}
              value={formNote}
              onChange={(e) => setFormNote(e.target.value)}
              className={`${INPUT_CLS} py-2`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={formSaving} onClick={() => setFormMode(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={formSaving}>
              {formSaving
                ? t('common.saving')
                : formMode === 'create'
                  ? t('common.create')
                  : t('common.save')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Single Delete Dialog (Admin) */}
      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        title={t('accounts.deleteTitle', { name: deleteTarget?.name ?? '' })}
        description={t('accounts.deleteDesc')}
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteSingle}
      />

      {/* Bulk Delete Dialog (Admin) */}
      <ConfirmDeleteDialog
        open={bulkDeleteOpen}
        title={t('accounts.bulkDeleteTitle', { count: selectedIds.size })}
        description={t('accounts.bulkDeleteDesc')}
        busy={bulkBusy}
        onClose={() => setBulkDeleteOpen(false)}
        onConfirm={() => handleBulkAction('delete')}
      />

      {/* Account Groups Management Dialog */}
      <AccountGroupsDialog
        open={groupsOpen}
        groups={groups}
        onClose={() => setGroupsOpen(false)}
        onChanged={() => reload(true)}
      />

      {/* Import Wizard */}
      <ImportWizardDialog
        open={importOpen}
        kind="accounts"
        onClose={() => setImportOpen(false)}
        onCompleted={() => reload(true)}
      />
    </div>
  );
}
