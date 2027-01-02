import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export interface DataGridColumn<T> {
  key: string;
  header: string;
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  sortable?: boolean;
  resizable?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  align?: 'left' | 'center' | 'right';
  render: (row: T, index: number) => ReactNode;
  editable?: boolean;
  onEdit?: (row: T, value: string) => void;
}

export interface DataGridProps<T> {
  columns: DataGridColumn<T>[];
  data: T[];
  rowKey: (row: T) => string;
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  sortField?: string;
  sortOrder?: 'asc' | 'desc';
  onSort?: (field: string, order: 'asc' | 'desc') => void;
  selectedIds?: Set<string>;
  onSelectionChange?: (ids: Set<string>) => void;
  loading?: boolean;
  toolbar?: ReactNode;
  onRowContextMenu?: (row: T, e: React.MouseEvent) => void;
  onRowClick?: (row: T) => void;
  onRowDoubleClick?: (row: T, columnKey: string) => void;
  emptyMessage?: string;
  pageSizeOptions?: number[];
  stickyHeader?: boolean;
  className?: string;
}

const DEFAULT_PAGE_SIZES = [25, 50, 100, 200, 500];

export function DataGrid<T>({
  columns,
  data,
  rowKey,
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  sortField,
  sortOrder,
  onSort,
  selectedIds,
  onSelectionChange,
  loading = false,
  toolbar,
  onRowContextMenu,
  onRowClick,
  onRowDoubleClick,
  emptyMessage = 'Không có dữ liệu',
  pageSizeOptions = DEFAULT_PAGE_SIZES,
  className = '',
}: DataGridProps<T>) {
  const tableRef = useRef<HTMLDivElement>(null);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [resizingCol, setResizingCol] = useState<string | null>(null);
  const [lastClickedIndex, setLastClickedIndex] = useState<number | null>(null);
  const [editingCell, setEditingCell] = useState<{ rowId: string; colKey: string } | null>(null);
  const [editValue, setEditValue] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);

  const visibleColumns = useMemo(() => columns.filter(c => !c.hidden), [columns]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const startRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(page * pageSize, total);
  const selectedCount = selectedIds?.size ?? 0;

  const allRowIds = useMemo(() => new Set(data.map(rowKey)), [data, rowKey]);
  const allSelected = selectedIds ? allRowIds.size > 0 && [...allRowIds].every(id => selectedIds.has(id)) : false;
  const someSelected = selectedIds ? [...allRowIds].some(id => selectedIds.has(id)) && !allSelected : false;

  const handleSelectAll = useCallback(() => {
    if (!onSelectionChange || !selectedIds) return;
    if (allSelected) {
      const next = new Set(selectedIds);
      allRowIds.forEach(id => next.delete(id));
      onSelectionChange(next);
    } else {
      const next = new Set(selectedIds);
      allRowIds.forEach(id => next.add(id));
      onSelectionChange(next);
    }
  }, [allSelected, allRowIds, selectedIds, onSelectionChange]);

  const handleRowSelect = useCallback((id: string, index: number, shiftKey: boolean, ctrlKey: boolean) => {
    if (!onSelectionChange || !selectedIds) return;
    const next = new Set(selectedIds);

    if (shiftKey && lastClickedIndex !== null) {
      const start = Math.min(lastClickedIndex, index);
      const end = Math.max(lastClickedIndex, index);
      for (let i = start; i <= end; i++) {
        if (data[i]) next.add(rowKey(data[i]));
      }
    } else if (ctrlKey) {
      if (next.has(id)) next.delete(id);
      else next.add(id);
    } else {
      next.clear();
      next.add(id);
    }

    setLastClickedIndex(index);
    onSelectionChange(next);
  }, [selectedIds, onSelectionChange, lastClickedIndex, data, rowKey]);

  const handleSort = useCallback((field: string) => {
    if (!onSort) return;
    if (sortField === field) {
      onSort(field, sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      onSort(field, 'asc');
    }
  }, [onSort, sortField, sortOrder]);

  const startResize = useCallback((colKey: string, startX: number) => {
    setResizingCol(colKey);
    const col = visibleColumns.find(c => c.key === colKey);
    if (!col) return;
    const startWidth = columnWidths[colKey] ?? col.width ?? 150;

    const onMouseMove = (e: MouseEvent) => {
      const diff = e.clientX - startX;
      const newWidth = Math.max(col.minWidth ?? 50, Math.min(col.maxWidth ?? 800, startWidth + diff));
      setColumnWidths(prev => ({ ...prev, [colKey]: newWidth }));
    };

    const onMouseUp = () => {
      setResizingCol(null);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [visibleColumns, columnWidths]);

  const startEdit = useCallback((rowId: string, colKey: string, currentValue: string) => {
    setEditingCell({ rowId, colKey });
    setEditValue(currentValue);
  }, []);

  useEffect(() => {
    if (editingCell && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingCell]);

  const commitEdit = useCallback(() => {
    if (!editingCell) return;
    const col = visibleColumns.find(c => c.key === editingCell.colKey);
    const row = data.find(r => rowKey(r) === editingCell.rowId);
    if (col?.onEdit && row) col.onEdit(row, editValue);
    setEditingCell(null);
  }, [editingCell, editValue, visibleColumns, data, rowKey]);

  const cancelEdit = useCallback(() => setEditingCell(null), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!tableRef.current?.contains(document.activeElement)) return;
      if (e.key === 'a' && (e.ctrlKey || e.metaKey) && !editingCell) {
        e.preventDefault();
        if (onSelectionChange) {
          const all = new Set(data.map(rowKey));
          onSelectionChange(all);
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [data, rowKey, onSelectionChange, editingCell]);

  const getColWidth = (col: DataGridColumn<T>) => columnWidths[col.key] ?? col.width ?? 150;

  const paginationButtons = useMemo(() => {
    const buttons: (number | '...')[] = [];
    const maxVisible = 7;
    if (totalPages <= maxVisible) {
      for (let i = 1; i <= totalPages; i++) buttons.push(i);
    } else {
      buttons.push(1);
      if (page > 3) buttons.push('...');
      const start = Math.max(2, page - 1);
      const end = Math.min(totalPages - 1, page + 1);
      for (let i = start; i <= end; i++) buttons.push(i);
      if (page < totalPages - 2) buttons.push('...');
      buttons.push(totalPages);
    }
    return buttons;
  }, [page, totalPages]);

  return (
    <div className={`flex flex-col h-full ${className}`} ref={tableRef} tabIndex={-1}>
      {/* Toolbar */}
      {toolbar ? (
        <div className="flex items-center gap-2 flex-wrap px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]" style={{ minHeight: 'var(--toolbar-height)' }}>
          {toolbar}
        </div>
      ) : null}

      {/* Table Container */}
      <div className="flex-1 overflow-auto relative">
        {loading ? (
          <div className="absolute inset-0 bg-[var(--bg-surface)]/60 z-10 flex items-center justify-center">
            <div className="flex items-center gap-2 text-[13px] text-[var(--fg-muted)]">
              <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
              </svg>
              Đang tải...
            </div>
          </div>
        ) : null}

        <table className="w-full border-collapse text-[13px]" style={{ minWidth: 'max-content' }}>
          <thead className="sticky top-0 z-10">
            <tr className="bg-[var(--table-header-bg)]">
              {/* Checkbox header */}
              {onSelectionChange ? (
                <th className="sticky left-0 z-20 bg-[var(--table-header-bg)] w-10 px-2 text-center border-b border-r border-[var(--border-subtle)]" style={{ height: 'var(--row-height)' }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    ref={el => { if (el) el.indeterminate = someSelected; }}
                    onChange={handleSelectAll}
                    className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--accent)] cursor-pointer"
                  />
                </th>
              ) : null}
              {/* STT header */}
              <th className={`${onSelectionChange ? '' : 'sticky left-0 z-20 bg-[var(--table-header-bg)]'} w-12 px-2 text-center text-[13px] font-semibold text-[var(--fg-primary)] border-b border-r border-[var(--border-subtle)] select-none`} style={{ height: 'var(--row-height)' }}>
                STT
              </th>
              {visibleColumns.map((col) => (
                <th
                  key={col.key}
                  className={`relative px-3 text-[13px] font-semibold text-[var(--fg-primary)] border-b border-r border-[var(--border-subtle)] select-none whitespace-nowrap ${
                    col.sortable ? 'cursor-pointer hover:bg-[var(--bg-hover)]' : ''
                  } ${col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left'}`}
                  style={{ width: getColWidth(col), minWidth: col.minWidth ?? 50, height: 'var(--row-height)' }}
                  onClick={col.sortable ? () => handleSort(col.key) : undefined}
                >
                  <div className="flex items-center gap-1">
                    <span className="truncate">{col.header}</span>
                    {col.sortable && sortField === col.key ? (
                      <span className="shrink-0 text-[var(--accent)]">
                        {sortOrder === 'asc' ? '↑' : '↓'}
                      </span>
                    ) : null}
                  </div>
                  {col.resizable !== false ? (
                    <div
                      className={`absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-[var(--accent)] ${
                        resizingCol === col.key ? 'bg-[var(--accent)]' : ''
                      }`}
                      onMouseDown={(e) => { e.preventDefault(); startResize(col.key, e.clientX); }}
                    />
                  ) : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.length === 0 && !loading ? (
              <tr>
                <td
                  colSpan={visibleColumns.length + (onSelectionChange ? 2 : 1)}
                  className="text-center py-12 text-[var(--fg-muted)] text-sm"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : null}
            {data.map((row, index) => {
              const id = rowKey(row);
              const isSelected = selectedIds?.has(id) ?? false;
              const globalIndex = (page - 1) * pageSize + index + 1;

              return (
                <tr
                  key={id}
                  className={`border-b border-[var(--border-subtle)] transition-colors ${
                    isSelected
                      ? 'bg-[var(--table-selected-row)]'
                      : 'hover:bg-[var(--bg-hover)]'
                  }`}
                  onClick={(e) => {
                    if (onSelectionChange) handleRowSelect(id, index, e.shiftKey, e.ctrlKey || e.metaKey);
                    onRowClick?.(row);
                  }}
                  onContextMenu={(e) => {
                    if (onRowContextMenu) { e.preventDefault(); onRowContextMenu(row, e); }
                  }}
                  onDoubleClick={() => {}}
                >
                  {onSelectionChange ? (
                    <td className="sticky left-0 z-10 w-10 px-2 text-center border-r border-[var(--border-subtle)]" style={{ height: 'var(--row-height)', backgroundColor: isSelected ? 'var(--table-selected-row)' : 'var(--bg-surface)' }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleRowSelect(id, index, false, false)}
                        onClick={(e) => e.stopPropagation()}
                        className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--accent)] cursor-pointer"
                      />
                    </td>
                  ) : null}
                  <td className={`${onSelectionChange ? '' : 'sticky left-0 z-10'} w-12 px-2 text-center text-[12px] text-[var(--fg-muted)] tabular-nums border-r border-[var(--border-subtle)]`} style={{ height: 'var(--row-height)', backgroundColor: isSelected ? 'var(--table-selected-row)' : 'var(--bg-surface)' }}>
                    {globalIndex}
                  </td>
                  {visibleColumns.map((col) => {
                    const isEditing = editingCell?.rowId === id && editingCell?.colKey === col.key;

                    return (
                      <td
                        key={col.key}
                        className={`px-3 border-r border-[var(--border-subtle)] ${
                          col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : ''
                        }`}
                        style={{ width: getColWidth(col), minWidth: col.minWidth ?? 50, height: 'var(--row-height)' }}
                        onDoubleClick={() => {
                          if (col.editable && col.onEdit) {
                            const currentText = (row as Record<string, unknown>)[col.key] as string ?? '';
                            startEdit(id, col.key, currentText);
                          }
                          onRowDoubleClick?.(row, col.key);
                        }}
                      >
                        {isEditing ? (
                          <input
                            ref={editInputRef}
                            type="text"
                            value={editValue}
                            onChange={(e) => setEditValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitEdit();
                              else if (e.key === 'Escape') cancelEdit();
                            }}
                            onBlur={commitEdit}
                            className="w-full h-7 px-1.5 text-[13px] border border-[var(--accent)] rounded bg-[var(--bg-surface)] text-[var(--fg-primary)] outline-none"
                          />
                        ) : (
                          <div className="truncate">{col.render(row, index)}</div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Status Bar */}
      <div
        className="flex items-center justify-between gap-2 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12px] text-[var(--fg-secondary)] shrink-0 select-none"
        style={{ height: 'var(--statusbar-height)' }}
      >
        {/* Left: selection info */}
        <div className="flex items-center gap-3 shrink-0">
          {onSelectionChange ? (
            <span>Đã chọn: <strong className="text-[var(--fg-primary)]">{selectedCount}</strong></span>
          ) : null}
          <span>
            Hiển thị: <strong className="text-[var(--fg-primary)]">{startRow}–{endRow}</strong> / {total}
          </span>
        </div>

        {/* Center: pagination */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(1)}
            className="h-7 w-7 inline-flex items-center justify-center rounded text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Trang đầu"
          >
            ⟪
          </button>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="h-7 w-7 inline-flex items-center justify-center rounded text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Trang trước"
          >
            ‹
          </button>
          {paginationButtons.map((btn, i) =>
            btn === '...' ? (
              <span key={`dots-${i}`} className="px-1 text-[var(--fg-muted)]">…</span>
            ) : (
              <button
                key={btn}
                type="button"
                onClick={() => onPageChange(btn as number)}
                className={`h-7 min-w-7 px-1.5 inline-flex items-center justify-center rounded text-xs font-medium cursor-pointer transition-colors ${
                  page === btn
                    ? 'bg-[var(--accent-solid)] text-white'
                    : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {btn}
              </button>
            )
          )}
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            className="h-7 w-7 inline-flex items-center justify-center rounded text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Trang tiếp"
          >
            ›
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(totalPages)}
            className="h-7 w-7 inline-flex items-center justify-center rounded text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Trang cuối"
          >
            ⟫
          </button>
        </div>

        {/* Right: page size + status */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5">
            <span>Số dòng:</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12px] text-[var(--fg-primary)] px-1 cursor-pointer"
            >
              {pageSizeOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}
