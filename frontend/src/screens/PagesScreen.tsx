import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { onDataChanged, useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient, triggerCsvDownload } from '../lib/api.ts';
import {
  canDeletePages,
  canEditPages,
  canExportPages,
  canImportPages,
} from '../lib/permissions.ts';
import { buildRoute } from '../lib/router.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type {
  AccessStatus,
  CheckStatus,
  Device,
  InteractionStatsResponse,
  ManagedPage,
  ManagedPageSortField,
  SortOrder,
  Source,
} from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { AccountPicker, type AccountOption } from '../components/AccountPicker.tsx';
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
  SELECT_CLS,
  TableSkeleton,
  accessStatusTone,
  checkStatusTone,
} from '../components/ui.tsx';
import {
  IconDownload,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconUpload,
} from '../components/icons.tsx';
import { DataGrid, type DataGridColumn } from '../components/DataGrid.tsx';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu.tsx';

const INTERACTION_ACTIONS = [
  'fb_like', 'fb_comment', 'fb_follow', 'fb_share',
  'fb_reaction', 'check_page',
] as const;
type InteractionAction = typeof INTERACTION_ACTIONS[number];

const INTERACTION_LABELS: Record<InteractionAction, string> = {
  fb_like: 'Like',
  fb_comment: 'Comment',
  fb_follow: 'Follow',
  fb_share: 'Share',
  fb_reaction: 'Reaction',
  check_page: 'Kiểm tra Page',
};

const DEFAULT_REWARDS: Record<InteractionAction, number> = {
  fb_like: 400,
  fb_comment: 500,
  fb_follow: 600,
  fb_share: 500,
  fb_reaction: 400,
  check_page: 0,
};

const VALID_STATUSES = new Set<AccessStatus>([
  'AUTHORIZED',
  'PENDING',
  'EXPIRED',
  'REVOKED',
]);
const VALID_SOURCES = new Set<Source>(['manual', 'import', 'api']);
const VALID_SORTS = new Set<ManagedPageSortField>([
  'updated_at',
  'created_at',
  'synced_at',
  'name',
  'uid',
]);

export function PagesScreen() {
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
  const allowEdit = canEditPages(role);
  const allowImport = canImportPages(role);
  const allowExport = canExportPages(role);
  const allowDelete = canDeletePages(role);

  const qParam = route.query.get('q') ?? '';
  const statusRaw = route.query.get('status') ?? '';
  const statusParam: AccessStatus | '' = VALID_STATUSES.has(statusRaw as AccessStatus)
    ? (statusRaw as AccessStatus)
    : '';
  const sourceRaw = route.query.get('source') ?? '';
  const sourceParam: Source | '' = VALID_SOURCES.has(sourceRaw as Source)
    ? (sourceRaw as Source)
    : '';
  const accountIdParam = route.query.get('account_id') ?? '';
  const checkStatusParam = (route.query.get('check_status') ?? '') as CheckStatus | '';
  const sortRaw = route.query.get('sort') ?? 'updated_at';
  const sortParam: ManagedPageSortField = VALID_SORTS.has(sortRaw as ManagedPageSortField)
    ? (sortRaw as ManagedPageSortField)
    : 'updated_at';
  const orderParam: SortOrder = route.query.get('order') === 'asc' ? 'asc' : 'desc';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100, 200, 500].includes(sizeRaw) ? sizeRaw : 25;

  const [searchInput, setSearchInput] = useState(qParam);
  useEffect(() => setSearchInput(qParam), [qParam]);

  // Resolve active account_id filter label via GET /accounts/:id when present in URL
  const [filterAccountOption, setFilterAccountOption] = useState<AccountOption | null>(null);
  useEffect(() => {
    if (!accountIdParam || accountIdParam === 'none') {
      setFilterAccountOption(null);
      return;
    }
    const ac = new AbortController();
    void apiClient
      .getAccount(accountIdParam, ac.signal)
      .then((acc) => {
        if (!ac.signal.aborted) {
          setFilterAccountOption({ id: acc.id, uid: acc.uid, name: acc.name });
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          setFilterAccountOption({ id: accountIdParam, uid: '', name: accountIdParam });
        }
      });
    return () => ac.abort();
  }, [accountIdParam]);

  const [items, setItems] = useState<ManagedPage[]>([]);
  const [total, setTotal] = useState(0);
  const [exporting, setExporting] = useState(false);

  // Selection surviving paging
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const selectedPagesCache = useRef(new Map<string, ManagedPage>());
  const [bulkAccount, setBulkAccount] = useState<AccountOption | null>(null);
  const [bulkStatus, setBulkStatus] = useState<AccessStatus>('AUTHORIZED');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  // Create / Edit dialog
  const [formMode, setFormMode] = useState<'create' | ManagedPage | null>(null);
  const [formUid, setFormUid] = useState('');
  const [formName, setFormName] = useState('');
  const [formAccount, setFormAccount] = useState<AccountOption | null>(null);
  const [formStatus, setFormStatus] = useState<AccessStatus>('PENDING');
  const [formNote, setFormNote] = useState('');
  const [formNote2, setFormNote2] = useState('');
  const [formNote3, setFormNote3] = useState('');
  const [formErr, setFormErr] = useState<unknown>(null);
  const [formSaving, setFormSaving] = useState(false);

  // Delete & Import dialogs
  const [deleteTarget, setDeleteTarget] = useState<ManagedPage | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // Interaction job creation dialog
  const [interactionOpen, setInteractionOpen] = useState(false);
  const [interactionAction, setInteractionAction] = useState<InteractionAction>('fb_like');
  const [interactionDeviceId, setInteractionDeviceId] = useState('');
  const [interactionComment, setInteractionComment] = useState('');
  const [interactionPostUrl, setInteractionPostUrl] = useState('');
  const [interactionPriority, setInteractionPriority] = useState(0);
  const [interactionBusy, setInteractionBusy] = useState(false);
  const [interactionDevices, setInteractionDevices] = useState<Device[]>([]);

  // Context menu
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; page: ManagedPage } | null>(null);

  // Interaction stats
  const [iStats, setIStats] = useState<InteractionStatsResponse | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    apiClient.getInteractionStats(ac.signal).then(setIStats).catch(() => {});
    return () => ac.abort();
  }, []);

  const updateUrl = useCallback(
    (
      overrides: Partial<{
        q: string;
        status: AccessStatus | '';
        source: Source | '';
        account_id: string;
        check_status: CheckStatus | '';
        sort: ManagedPageSortField;
        order: SortOrder;
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextQ = overrides.q !== undefined ? overrides.q : qParam;
      const nextStatus = overrides.status !== undefined ? overrides.status : statusParam;
      const nextSource = overrides.source !== undefined ? overrides.source : sourceParam;
      const nextAcc =
        overrides.account_id !== undefined ? overrides.account_id : accountIdParam;
      const nextCheckStatus =
        overrides.check_status !== undefined ? overrides.check_status : checkStatusParam;
      const nextSort = overrides.sort !== undefined ? overrides.sort : sortParam;
      const nextOrder = overrides.order !== undefined ? overrides.order : orderParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/pages', {
          q: nextQ || undefined,
          status: nextStatus || undefined,
          source: nextSource || undefined,
          account_id: nextAcc || undefined,
          check_status: nextCheckStatus || undefined,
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
      sourceParam,
      accountIdParam,
      checkStatusParam,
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

  const fetchPages = useCallback(
    (signal: AbortSignal) =>
      apiClient.getPages(
        {
          q: qParam || undefined,
          status: statusParam || undefined,
          source: sourceParam || undefined,
          account_id: accountIdParam || undefined,
          check_status: checkStatusParam || undefined,
          sort: sortParam,
          order: orderParam,
          page: pageParam,
          page_size: pageSizeParam,
        },
        signal,
      ),
    [qParam, statusParam, sourceParam, accountIdParam, checkStatusParam, sortParam, orderParam, pageParam, pageSizeParam],
  );

  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    true,
    fetchPages,
    (res) => {
      setItems(res.items);
      setTotal(res.total);
    },
    onDataChanged(['pages', 'accounts']),
  );

  for (const p of items) selectedPagesCache.current.set(p.id, p);

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); selectedPagesCache.current.delete(id); }
      else next.add(id);
      return next;
    });
  };

  const openCreateDialog = () => {
    setFormMode('create');
    setFormUid('');
    setFormName('');
    setFormAccount(null);
    setFormStatus('PENDING');
    setFormNote('');
    setFormNote2('');
    setFormNote3('');
    setFormErr(null);
  };

  const openEditDialog = (pg: ManagedPage) => {
    setFormMode(pg);
    setFormUid(pg.uid);
    setFormName(pg.name);
    setFormAccount(
      pg.account_id
        ? {
            id: pg.account_id,
            uid: pg.account_uid ?? '',
            name: pg.account_name ?? pg.account_id,
          }
        : null,
    );
    setFormStatus(pg.status);
    setFormNote(pg.note);
    setFormNote2(pg.note2 ?? '');
    setFormNote3(pg.note3 ?? '');
    setFormErr(null);
  };

  const handleSaveForm = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!formMode) return;
    setFormSaving(true);
    setFormErr(null);
    try {
      if (formMode === 'create') {
        await apiClient.createPage({
          uid: formUid.trim(),
          name: formName.trim(),
          account_id: formAccount?.id ?? null,
          status: formStatus,
          note: formNote,
          note2: formNote2,
          note3: formNote3,
        });
        pushToast({ kind: 'success', message: t('pages.createdToast') });
      } else {
        await apiClient.patchPage(formMode.id, {
          name: formName.trim(),
          account_id: formAccount?.id ?? null,
          status: formStatus,
          note: formNote,
          note2: formNote2,
          note3: formNote3,
        });
        pushToast({ kind: 'success', message: t('pages.updatedToast') });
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
      await apiClient.deletePage(deleteTarget.id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(deleteTarget.id);
        return next;
      });
      setDeleteTarget(null);
      pushToast({ kind: 'success', message: t('pages.deletedToast') });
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
    action: 'set_account' | 'set_status' | 'delete',
  ) => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiClient.bulkPages({
        ids: Array.from(selectedIds),
        action,
        account_id: action === 'set_account' ? (bulkAccount?.id ?? null) : undefined,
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
        const { csvText, filename } = await apiClient.exportPagesCsv({
          ids: ids.join(','),
        });
        triggerCsvDownload(csvText, filename);
      } else {
        const { csvText, filename } = await apiClient.exportPagesCsv({
          q: qParam || undefined,
          status: statusParam || undefined,
          source: sourceParam || undefined,
          account_id: accountIdParam || undefined,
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

  const openInteractionDialog = async () => {
    setInteractionOpen(true);
    setInteractionAction('fb_like');
    setInteractionComment('');
    setInteractionPostUrl('');
    setInteractionPriority(0);
    setInteractionDeviceId('');
    try {
      const res = await apiClient.getDevices({ approval: 'APPROVED', page_size: 100 });
      setInteractionDevices(res.items);
      if (res.items.length > 0) setInteractionDeviceId(res.items[0].id);
    } catch { setInteractionDevices([]); }
  };

  const handleCreateInteractions = async (ev: FormEvent) => {
    ev.preventDefault();
    if (selectedIds.size === 0 || !interactionDeviceId) return;
    setInteractionBusy(true);
    try {
      const selectedPages = Array.from(selectedIds).map(id => selectedPagesCache.current.get(id)).filter((p): p is ManagedPage => !!p);
      let created = 0;
      for (const page of selectedPages) {
        const payload: Record<string, unknown> = {};
        if (interactionPostUrl) payload.post_url = interactionPostUrl;
        if (interactionAction === 'fb_comment' && interactionComment) payload.comment = interactionComment;
        if (interactionAction === 'fb_reaction') payload.reaction = 'LIKE';
        payload.page_uid = page.uid;
        payload.page_name = page.name;

        await apiClient.createJob({
          device_id: interactionDeviceId,
          account_uid: page.account_uid ?? undefined,
          page_uid: page.uid,
          action: interactionAction,
          payload,
          priority: interactionPriority,
          max_retries: 2,
          reward: DEFAULT_REWARDS[interactionAction],
        });
        created++;
      }
      pushToast({ kind: 'success', message: t('pages.interaction.createdToast', { count: created }) });
      setInteractionOpen(false);
      setSelectedIds(new Set());
      selectedPagesCache.current.clear();
      apiClient.getInteractionStats().then(setIStats).catch(() => {});
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setInteractionBusy(false);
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
        updateUrl({ q: '', page: 1 });
      },
    });
  }
  if (statusParam) {
    filterChips.push({
      key: 'status',
      label: t('pages.filterStatus'),
      value: t(`accessStatus.${statusParam}` as TranslationKey),
      onRemove: () => updateUrl({ status: '', page: 1 }),
    });
  }
  if (sourceParam) {
    filterChips.push({
      key: 'source',
      label: t('pages.filterSource'),
      value: t(`source.${sourceParam}` as TranslationKey),
      onRemove: () => updateUrl({ source: '', page: 1 }),
    });
  }
  if (accountIdParam) {
    filterChips.push({
      key: 'account_id',
      label: t('pages.filterAccount'),
      value:
        accountIdParam === 'none'
          ? t('common.noAccount')
          : filterAccountOption?.name ?? accountIdParam,
      onRemove: () => updateUrl({ account_id: '', page: 1 }),
    });
  }
  if (checkStatusParam) {
    filterChips.push({
      key: 'check_status',
      label: t('pages.filterCheckStatus'),
      value: t(`pages.checkStatus.${checkStatusParam}` as TranslationKey),
      onRemove: () => updateUrl({ check_status: '', page: 1 }),
    });
  }

  const activeFilterCount =
    filterChips.length +
    (sortParam !== 'updated_at' ? 1 : 0) +
    (orderParam !== 'desc' ? 1 : 0);

  const resetAllFilters = () => {
    setSearchInput('');
    navigate('/pages');
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));
  usePageInRange(ready, pageParam, totalPages, (p) => updateUrl({ page: p }, true));

  const handleInlineNoteEdit = useCallback(async (pg: ManagedPage, field: 'note' | 'note2' | 'note3', value: string) => {
    try {
      await apiClient.patchPage(pg.id, { [field]: value });
      reload(true);
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
    }
  }, [reload, pushToast, tError]);

  const handleGridSelection = useCallback((ids: Set<string>) => {
    setSelectedIds(ids);
    for (const pg of items) {
      if (ids.has(pg.id)) selectedPagesCache.current.set(pg.id, pg);
    }
  }, [items]);

  const gridColumns = useMemo((): DataGridColumn<ManagedPage>[] => [
    {
      key: 'uid',
      header: t('pages.col.uid'),
      width: 150,
      minWidth: 100,
      sortable: true,
      render: (pg) => (
        <div className="inline-flex items-center gap-1">
          <span className="font-mono text-xs">{pg.uid}</span>
          <InlineCopyButton value={pg.uid} copyLabel={t('common.copy')} copiedLabel={t('common.copied')} />
        </div>
      ),
    },
    {
      key: 'name',
      header: t('pages.col.name'),
      width: 200,
      minWidth: 120,
      sortable: true,
      render: (pg) => (
        <a
          href={`#/pages/${encodeURIComponent(pg.id)}`}
          onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); navigate(`/pages/${encodeURIComponent(pg.id)}`); }}
          className="font-medium text-[var(--accent)] hover:underline truncate block"
        >
          {pg.name}
        </a>
      ),
    },
    {
      key: 'account',
      header: t('pages.col.account'),
      width: 160,
      minWidth: 100,
      render: (pg) => pg.account_id ? (
        <a
          href={`#/accounts/${encodeURIComponent(pg.account_id)}`}
          onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); navigate(`/accounts/${encodeURIComponent(pg.account_id!)}`); }}
          className="text-[var(--accent)] hover:underline truncate block"
        >
          {pg.account_name ?? pg.account_uid}
        </a>
      ) : <span className="text-[var(--fg-muted)]">—</span>,
    },
    {
      key: 'check_status',
      header: t('pages.checkStatus'),
      width: 100,
      minWidth: 80,
      render: (pg) => <Badge tone={checkStatusTone(pg.check_status)}>{t(`pages.checkStatus.${pg.check_status}` as TranslationKey)}</Badge>,
    },
    {
      key: 'status',
      header: t('pages.col.status'),
      width: 110,
      minWidth: 80,
      render: (pg) => <Badge tone={accessStatusTone(pg.status)}>{t(`accessStatus.${pg.status}` as TranslationKey)}</Badge>,
    },
    {
      key: 'note',
      header: `${t('pages.col.note')} 1`,
      width: 150,
      minWidth: 80,
      editable: allowEdit,
      onEdit: (pg, value) => void handleInlineNoteEdit(pg, 'note', value),
      render: (pg) => <span className="text-xs text-[var(--fg-muted)]">{pg.note || '—'}</span>,
    },
    {
      key: 'note2',
      header: `${t('pages.col.note')} 2`,
      width: 150,
      minWidth: 80,
      editable: allowEdit,
      onEdit: (pg, value) => void handleInlineNoteEdit(pg, 'note2', value),
      render: (pg) => <span className="text-xs text-[var(--fg-muted)]">{pg.note2 || '—'}</span>,
    },
    {
      key: 'note3',
      header: `${t('pages.col.note')} 3`,
      width: 150,
      minWidth: 80,
      editable: allowEdit,
      onEdit: (pg, value) => void handleInlineNoteEdit(pg, 'note3', value),
      render: (pg) => <span className="text-xs text-[var(--fg-muted)]">{pg.note3 || '—'}</span>,
    },
    {
      key: 'source',
      header: t('pages.col.source'),
      width: 80,
      minWidth: 60,
      render: (pg) => <Badge tone="neutral">{t(`source.${pg.source}` as TranslationKey)}</Badge>,
    },
    {
      key: 'synced_at',
      header: t('pages.sort.synced_at'),
      width: 120,
      minWidth: 80,
      sortable: true,
      render: (pg) => (
        <span className="tabular-nums text-xs text-[var(--fg-muted)]" title={pg.synced_at ? fmtDateTime(pg.synced_at) : undefined}>
          {pg.synced_at ? fmtRelative(pg.synced_at) : '—'}
        </span>
      ),
    },
    {
      key: 'updated_at',
      header: t('pages.col.updatedAt'),
      width: 120,
      minWidth: 80,
      sortable: true,
      render: (pg) => (
        <span className="tabular-nums text-xs text-[var(--fg-muted)]" title={fmtDateTime(pg.updated_at)}>
          {fmtRelative(pg.updated_at)}
        </span>
      ),
    },
  ], [t, navigate, allowEdit, handleInlineNoteEdit, fmtRelative, fmtDateTime]);

  const ctxMenuItems = useMemo((): ContextMenuItem[] => {
    if (!ctxMenu) return [];
    const pg = ctxMenu.page;
    const list: ContextMenuItem[] = [];
    if (allowEdit) {
      list.push({ key: 'edit', label: t('common.edit'), icon: <IconEdit width={14} height={14} />, onClick: () => openEditDialog(pg) });
    }
    list.push({ key: 'copy-uid', label: `${t('common.copy')} UID`, onClick: () => void navigator.clipboard.writeText(pg.uid) });
    if (allowEdit) {
      list.push({ key: 'interact', label: t('pages.interaction.createBtn'), icon: <IconPlus width={14} height={14} />, onClick: () => {
        setSelectedIds(new Set([pg.id]));
        selectedPagesCache.current.set(pg.id, pg);
        void openInteractionDialog();
      } });
    }
    if (allowExport) {
      list.push({ key: 'export', label: t('common.exportCsv'), icon: <IconDownload width={14} height={14} />, onClick: () => {
        setSelectedIds(new Set([pg.id]));
        void handleExport(true);
      } });
    }
    if (allowDelete) {
      list.push({ key: 'div-del', label: '', divider: true, onClick: () => {} });
      list.push({ key: 'delete', label: t('common.delete'), icon: <IconTrash width={14} height={14} />, danger: true, onClick: () => setDeleteTarget(pg) });
    }
    return list;
  }, [ctxMenu, allowEdit, allowDelete, allowExport, t]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Context Menu */}
      {ctxMenu ? <ContextMenu x={ctxMenu.x} y={ctxMenu.y} items={ctxMenuItems} onClose={() => setCtxMenu(null)} /> : null}

      {/* KPI Bar */}
      {iStats ? (
        <div className="flex flex-wrap gap-4 text-sm px-4 py-2 shrink-0">
          <span className="tabular-nums"><b>{iStats.stats.total_jobs}</b> jobs</span>
          <span className="tabular-nums text-[var(--status-ok)]"><b>{iStats.stats.success_count}</b> OK</span>
          <span className="tabular-nums text-[var(--status-err)]"><b>{iStats.stats.failed_count}</b> fail</span>
          <span className="tabular-nums text-[var(--status-warn)]"><b>{iStats.stats.pending_count}</b> pending</span>
          <span className="tabular-nums font-bold text-[var(--accent)]">{iStats.stats.total_reward.toLocaleString()}đ</span>
          <span className="tabular-nums text-[var(--fg-muted)]">{iStats.stats.unique_pages} pages</span>
        </div>
      ) : null}

      {/* Interaction Log — realtime console view */}
      {iStats && iStats.recent.length > 0 ? (
        <section className={`${PANEL_CLS} mx-4 shrink-0`}>
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              Log tương tác
            </h2>
            <Button compact onClick={() => {
              const ac = new AbortController();
              apiClient.getInteractionStats(ac.signal).then(setIStats).catch(() => {});
            }}>
              <IconRefresh width={12} height={12} />
            </Button>
          </div>
          <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="sticky top-0 bg-[var(--bg-subtle)] text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-2 py-1.5 w-16">Điểm</th>
                  <th className="px-2 py-1.5 w-14">Action</th>
                  <th className="px-2 py-1.5">Page UID</th>
                  <th className="px-2 py-1.5">Account</th>
                  <th className="px-2 py-1.5 w-20">Status</th>
                  <th className="px-2 py-1.5 w-20">Thời gian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {iStats.recent.map((row) => {
                  const isOk = row.status === 'SUCCESS';
                  const isFail = row.status === 'FAILED';
                  const isPending = !isOk && !isFail;
                  const actionShort = row.action.replace('fb_', '').toUpperCase();
                  const ts = row.completed_at || row.created_at || '';
                  const timeStr = ts ? ts.slice(11, 19) : '';
                  return (
                    <tr
                      key={row.id}
                      className={`${
                        isOk ? 'bg-[var(--status-ok-bg)]' :
                        isFail ? 'bg-[var(--status-err-bg)]' :
                        isPending ? 'bg-[var(--status-warn-bg)]' : ''
                      } hover:brightness-95`}
                    >
                      <td className={`px-2 py-1 tabular-nums font-bold ${isOk ? 'text-[var(--status-ok)]' : 'text-[var(--fg-muted)]'}`}>
                        {row.reward > 0 ? `+${row.reward}` : '0'}
                      </td>
                      <td className="px-2 py-1 font-semibold">
                        {actionShort}
                      </td>
                      <td className="px-2 py-1 tabular-nums text-[var(--fg-primary)]">
                        {row.page_uid || '—'}
                      </td>
                      <td className="px-2 py-1 tabular-nums text-[var(--fg-secondary)]">
                        {row.account_uid || '—'}
                      </td>
                      <td className="px-2 py-1">
                        <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          isOk ? 'bg-[var(--status-ok)] text-white' :
                          isFail ? 'bg-[var(--status-err)] text-white' :
                          'bg-[var(--status-warn)] text-white'
                        }`}>
                          {row.status}
                        </span>
                      </td>
                      <td className="px-2 py-1 tabular-nums text-[var(--fg-muted)]">
                        {timeStr}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Header */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between px-4 py-2 shrink-0">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('pages.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('pages.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {allowEdit ? (
            <Button variant="primary" onClick={openCreateDialog} data-testid="create-page-btn">
              <IconPlus width={14} height={14} />
              <span>{t('pages.createBtn')}</span>
            </Button>
          ) : null}
          {allowImport ? (
            <Button onClick={() => setImportOpen(true)} data-testid="import-pages-btn">
              <IconUpload width={14} height={14} />
              <span>{t('common.import')}</span>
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
      <div className="px-4 shrink-0">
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
              aria-label={t('pages.searchPlaceholder')}
              placeholder={t('pages.searchPlaceholder')}
              maxLength={100}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={`${INPUT_CLS} pl-9`}
            />
          </div>

          <select
            aria-label={t('pages.filterStatus')}
            value={statusParam}
            onChange={(e) =>
              updateUrl({ status: e.target.value as AccessStatus | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('pages.filterStatus')}: {t('common.all')}
            </option>
            <option value="AUTHORIZED">{t('accessStatus.AUTHORIZED')}</option>
            <option value="PENDING">{t('accessStatus.PENDING')}</option>
            <option value="EXPIRED">{t('accessStatus.EXPIRED')}</option>
            <option value="REVOKED">{t('accessStatus.REVOKED')}</option>
          </select>

          <select
            aria-label={t('pages.filterSource')}
            value={sourceParam}
            onChange={(e) =>
              updateUrl({ source: e.target.value as Source | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('pages.filterSource')}: {t('common.all')}
            </option>
            <option value="manual">{t('source.manual')}</option>
            <option value="import">{t('source.import')}</option>
            <option value="api">{t('source.api')}</option>
          </select>

          <div className="w-full md:w-56">
            <AccountPicker
              label={t('pages.filterAccount')}
              value={accountIdParam && accountIdParam !== 'none' ? filterAccountOption : null}
              unassignedSelected={accountIdParam === 'none'}
              allowUnassignedToken
              onSelectUnassigned={() => updateUrl({ account_id: 'none', page: 1 })}
              onChange={(acc) => updateUrl({ account_id: acc ? acc.id : '', page: 1 })}
              placeholder={`${t('pages.filterAccount')}: ${t('common.all')}`}
              testId="pages-filter-account-picker"
            />
          </div>

          <select
            aria-label={t('pages.filterCheckStatus')}
            value={checkStatusParam}
            onChange={(e) =>
              updateUrl({ check_status: e.target.value as CheckStatus | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('pages.filterCheckStatus')}: {t('common.all')}
            </option>
            <option value="LIVE">{t('pages.checkStatus.LIVE')}</option>
            <option value="DIE">{t('pages.checkStatus.DIE')}</option>
            <option value="UNKNOWN">{t('pages.checkStatus.UNKNOWN')}</option>
            <option value="PERMISSION_DENIED">{t('pages.checkStatus.PERMISSION_DENIED')}</option>
            <option value="RATE_LIMITED">{t('pages.checkStatus.RATE_LIMITED')}</option>
          </select>

          <select
            aria-label={t('pages.sortBy')}
            value={sortParam}
            onChange={(e) =>
              updateUrl({ sort: e.target.value as ManagedPageSortField, page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="updated_at">
              {t('pages.sortBy')}: {t('pages.sort.updated_at')}
            </option>
            <option value="created_at">
              {t('pages.sortBy')}: {t('pages.sort.created_at')}
            </option>
            <option value="synced_at">
              {t('pages.sortBy')}: {t('pages.sort.synced_at')}
            </option>
            <option value="name">
              {t('pages.sortBy')}: {t('pages.sort.name')}
            </option>
            <option value="uid">
              {t('pages.sortBy')}: {t('pages.sort.uid')}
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
      </div>

      {/* Bulk Bar */}
      {allowEdit && selectedIds.size > 0 ? (
        <div
          data-testid="pages-bulk-bar"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5 mx-4 shrink-0"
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
            <div className="w-52">
              <AccountPicker
                label={t('pages.bulk.setAccount')}
                value={bulkAccount}
                onChange={setBulkAccount}
                testId="pages-bulk-account-picker"
              />
            </div>
            <Button
              compact
              disabled={bulkBusy}
              onClick={() => void handleBulkAction('set_account')}
            >
              {t('pages.bulk.setAccount')}
            </Button>

            <select
              aria-label={t('pages.bulk.setStatus')}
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
              {t('pages.bulk.setStatus')}
            </Button>

            <Button
              compact
              variant="primary"
              disabled={bulkBusy}
              onClick={() => void openInteractionDialog()}
            >
              <IconPlus width={13} height={13} />
              <span>{t('pages.interaction.createBtn')}</span>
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
        <div className="px-4 shrink-0">
          <ErrorState
            message={tError(loadErr)}
            requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
            retryLabel={t('common.retry')}
            requestIdLabel={t('common.requestId')}
            onRetry={() => reload()}
          />
        </div>
      ) : null}

      {/* Data Table / Mobile Rows */}
      {isMobile ? (
        <div className={`${PANEL_CLS} mx-4 flex-1 overflow-y-auto`} {...view}>
          {loading && items.length === 0 ? (
            <TableSkeleton rows={5} cols={2} />
          ) : items.length === 0 ? (
            <EmptyState
              title={t('pages.emptyTitle')}
              description={t('pages.emptyDesc')}
              action={
                activeFilterCount > 0 ? (
                  <Button onClick={resetAllFilters}>{t('common.resetFilters')}</Button>
                ) : allowEdit ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="primary" onClick={openCreateDialog}>
                      <IconPlus width={14} height={14} />
                      <span>{t('pages.createBtn')}</span>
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
          ) : (
          <div className="divide-y divide-[var(--border-subtle)]" data-testid="pages-mobile-list">
            {items.map((pg, idx) => {
              const stt = (pageParam - 1) * pageSizeParam + idx + 1;
              const checked = selectedIds.has(pg.id);
              return (
                <div
                  key={pg.id}
                  data-page-row={pg.id}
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
                          aria-label={t('common.selectRow', { name: pg.name })}
                          onChange={() => toggleSelectRow(pg.id)}
                          className="h-5 w-5 accent-[var(--accent)] shrink-0"
                        />
                      ) : null}
                      <span className="font-mono text-xs text-[var(--fg-muted)] tabular-nums">
                        #{stt}
                      </span>
                      <a
                        href={`#/pages/${encodeURIComponent(pg.id)}`}
                        onClick={(ev) => {
                          ev.preventDefault();
                          navigate(`/pages/${encodeURIComponent(pg.id)}`);
                        }}
                        className="inline-flex min-h-10 items-center text-sm font-semibold text-[var(--accent)] hover:underline break-words"
                      >
                        {pg.name}
                      </a>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 font-mono text-xs text-[var(--fg-secondary)]">
                    <span>{pg.uid}</span>
                    <InlineCopyButton
                      value={pg.uid}
                      copyLabel={t('common.copy')}
                      copiedLabel={t('common.copied')}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={checkStatusTone(pg.check_status)}>
                      {t(`pages.checkStatus.${pg.check_status}` as TranslationKey)}
                    </Badge>
                    <Badge tone={accessStatusTone(pg.status)}>
                      {t(`accessStatus.${pg.status}` as TranslationKey)}
                    </Badge>
                    <Badge tone="neutral">
                      {t(`source.${pg.source}` as TranslationKey)}
                    </Badge>
                  </div>

                  <div className="text-xs text-[var(--fg-secondary)]">
                    {t('pages.col.account')}:{' '}
                    {pg.account_id ? (
                      <a
                        href={`#/accounts/${encodeURIComponent(pg.account_id)}`}
                        onClick={(ev) => {
                          ev.preventDefault();
                          navigate(`/accounts/${encodeURIComponent(pg.account_id!)}`);
                        }}
                        className="font-medium text-[var(--accent)] hover:underline"
                      >
                        {pg.account_name ?? pg.account_uid}
                      </a>
                    ) : (
                      <span className="text-[var(--fg-muted)]">{t('common.none')}</span>
                    )}
                  </div>

                  {(pg.note || pg.note2 || pg.note3) ? (
                    <p className="text-xs text-[var(--fg-muted)] break-words">
                      {[pg.note, pg.note2, pg.note3].filter(Boolean).join(' | ')}
                    </p>
                  ) : null}

                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--fg-muted)] tabular-nums">
                    <span>{fmtRelative(pg.updated_at)}</span>
                    <div className="flex items-center gap-1.5">
                      {allowEdit ? (
                        <Button compact onClick={() => openEditDialog(pg)}>
                          {t('common.edit')}
                        </Button>
                      ) : null}
                      {allowDelete ? (
                        <Button
                          compact
                          variant="danger"
                          onClick={() => setDeleteTarget(pg)}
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
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 border-t border-[var(--border-subtle)]" {...view}>
          <DataGrid<ManagedPage>
            columns={gridColumns}
            data={items}
            rowKey={(pg) => pg.id}
            total={total}
            page={pageParam}
            pageSize={pageSizeParam}
            onPageChange={(p) => updateUrl({ page: p })}
            onPageSizeChange={(s) => updateUrl({ page_size: s, page: 1 })}
            sortField={sortParam}
            sortOrder={orderParam}
            onSort={(field, order) => updateUrl({ sort: field as ManagedPageSortField, order, page: 1 })}
            selectedIds={allowEdit ? selectedIds : undefined}
            onSelectionChange={allowEdit ? handleGridSelection : undefined}
            loading={loading}
            onRowContextMenu={(pg, e) => setCtxMenu({ x: e.clientX, y: e.clientY, page: pg })}
            emptyMessage={t('pages.emptyTitle')}
            pageSizeOptions={[25, 50, 100, 200, 500]}
            className="h-full"
          />
        </div>
      )}

      {/* Create / Edit Page Dialog */}
      <Dialog
        open={formMode !== null}
        title={formMode === 'create' ? t('pages.createTitle') : t('pages.editTitle')}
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
              htmlFor="page-form-uid"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.uid')}
            </label>
            <input
              id="page-form-uid"
              type="text"
              required
              pattern="^[0-9]{5,20}$"
              disabled={formMode !== 'create' || formSaving}
              value={formUid}
              onChange={(e) => setFormUid(e.target.value)}
              className={`${INPUT_CLS} font-mono`}
            />
          </div>

          <div>
            <label
              htmlFor="page-form-name"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.name')}
            </label>
            <input
              id="page-form-name"
              type="text"
              required
              minLength={1}
              maxLength={120}
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label
              htmlFor="page-form-account"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.account')}
            </label>
            <AccountPicker
              id="page-form-account"
              label={t('pages.field.account')}
              value={formAccount}
              onChange={setFormAccount}
              disabled={formSaving}
              testId="page-form-account-picker"
            />
          </div>

          <div>
            <label
              htmlFor="page-form-status"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.status')}
            </label>
            <select
              id="page-form-status"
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

          <div>
            <label
              htmlFor="page-form-note"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.note')}
            </label>
            <input
              id="page-form-note"
              maxLength={500}
              value={formNote}
              onChange={(e) => setFormNote(e.target.value)}
              className={`${INPUT_CLS}`}
            />
          </div>

          <div>
            <label
              htmlFor="page-form-note2"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.note')} 2
            </label>
            <input
              id="page-form-note2"
              maxLength={500}
              value={formNote2}
              onChange={(e) => setFormNote2(e.target.value)}
              className={`${INPUT_CLS}`}
            />
          </div>

          <div>
            <label
              htmlFor="page-form-note3"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.note')} 3
            </label>
            <input
              id="page-form-note3"
              maxLength={500}
              value={formNote3}
              onChange={(e) => setFormNote3(e.target.value)}
              className={`${INPUT_CLS}`}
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

      <ConfirmDeleteDialog
        open={deleteTarget !== null}
        title={t('pages.deleteTitle', { name: deleteTarget?.name ?? '' })}
        description={t('pages.deleteDesc')}
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteSingle}
      />

      <ConfirmDeleteDialog
        open={bulkDeleteOpen}
        title={t('pages.bulkDeleteTitle', { count: selectedIds.size })}
        description={t('pages.bulkDeleteDesc')}
        busy={bulkBusy}
        onClose={() => setBulkDeleteOpen(false)}
        onConfirm={() => handleBulkAction('delete')}
      />

      <ImportWizardDialog
        open={importOpen}
        kind="pages"
        onClose={() => setImportOpen(false)}
        onCompleted={() => reload(true)}
      />

      {/* Interaction Job Creation Dialog */}
      <Dialog
        open={interactionOpen}
        onClose={() => setInteractionOpen(false)}
        title={t('pages.interaction.title')}
        closeLabel={t('common.close')}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={(ev) => void handleCreateInteractions(ev)} className="space-y-4">
          <p className="text-[13px] text-[var(--fg-muted)]">
            {t('pages.interaction.desc', { count: selectedIds.size })}
          </p>

          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium">{t('pages.interaction.action')}</label>
            <select
              value={interactionAction}
              onChange={e => setInteractionAction(e.target.value as InteractionAction)}
              className={`${SELECT_CLS} w-full`}
            >
              {INTERACTION_ACTIONS.map(a => (
                <option key={a} value={a}>{INTERACTION_LABELS[a]}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium">{t('pages.interaction.device')}</label>
            {interactionDevices.length === 0 ? (
              <p className="text-xs text-[var(--status-err)]">{t('pages.interaction.noDevices')}</p>
            ) : (
              <select
                value={interactionDeviceId}
                onChange={e => setInteractionDeviceId(e.target.value)}
                className={`${SELECT_CLS} w-full`}
              >
                {interactionDevices.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name} — {d.model || 'N/A'} {d.status === 'ONLINE' ? '🟢' : '⚪'}
                  </option>
                ))}
              </select>
            )}
          </div>

          {interactionAction === 'fb_comment' ? (
            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium">{t('pages.interaction.comment')}</label>
              <textarea
                value={interactionComment}
                onChange={e => setInteractionComment(e.target.value)}
                rows={3}
                className={`${INPUT_CLS} w-full`}
                placeholder={t('pages.interaction.commentPlaceholder')}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium">{t('pages.interaction.postUrl')}</label>
            <input
              type="text"
              value={interactionPostUrl}
              onChange={e => setInteractionPostUrl(e.target.value)}
              className={`${INPUT_CLS} w-full`}
              placeholder="https://facebook.com/..."
            />
            <p className="text-xs text-[var(--fg-muted)]">{t('pages.interaction.postUrlHint')}</p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium">{t('pages.interaction.priority')}</label>
            <select
              value={interactionPriority}
              onChange={e => setInteractionPriority(Number(e.target.value))}
              className={`${SELECT_CLS} w-full`}
            >
              <option value={0}>{t('pages.interaction.priorityNormal')}</option>
              <option value={1}>{t('pages.interaction.priorityHigh')}</option>
              <option value={2}>{t('pages.interaction.priorityUrgent')}</option>
            </select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Button type="button" onClick={() => setInteractionOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={interactionBusy || !interactionDeviceId || selectedIds.size === 0}
            >
              {interactionBusy
                ? t('pages.interaction.creating')
                : t('pages.interaction.createBtn')}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
