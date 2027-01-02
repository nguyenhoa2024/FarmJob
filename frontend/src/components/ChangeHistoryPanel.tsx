import { useApp } from '../context/AppContext.tsx';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { Change } from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { Badge, EmptyState, PANEL_CLS, Pagination } from './ui.tsx';

export function ChangeHistoryPanel({
  title,
  emptyTitle,
  items,
  total,
  page,
  pageSize,
  onPageChange,
}: {
  title: string;
  emptyTitle: string;
  items: Change[];
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}) {
  const { navigate, t, fmtDateTime } = useApp();
  const isMobile = useIsMobileLayout();

  const fromIdx = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toIdx = Math.min(total, page * pageSize);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const renderDiffs = (entry: Change) => {
    if (entry.changes.length === 0) {
      return <span className="text-xs text-[var(--fg-muted)]">{t('common.none')}</span>;
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {entry.changes.map((c, idx) => (
          <span
            key={`${c.field}-${idx}`}
            className="inline-flex flex-wrap items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-xs"
          >
            <span className="font-medium text-[var(--fg-secondary)]">
              {t(`history.field.${c.field}` as TranslationKey)}:
            </span>
            <span className="text-[var(--fg-muted)] line-through">
              {c.old ?? t('common.none')}
            </span>
            <span aria-hidden="true" className="text-[var(--fg-muted)]">
              →
            </span>
            <span className="font-medium text-[var(--fg-primary)]">
              {c.new ?? t('common.none')}
            </span>
          </span>
        ))}
      </div>
    );
  };

  return (
    <section className={PANEL_CLS} data-testid="change-history-panel">
      <div className="border-b border-[var(--border-subtle)] px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>

      {items.length === 0 ? (
        <EmptyState title={emptyTitle} />
      ) : isMobile ? (
        <div className="divide-y divide-[var(--border-subtle)]">
          {items.map((item) => (
            <div key={item.id} className="p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Badge tone="neutral">
                    {t(`history.action.${item.action}` as TranslationKey)}
                  </Badge>
                  <span className="text-[13px] font-medium text-[var(--fg-primary)]">
                    {item.actor_name}
                  </span>
                </div>
                <span className="text-xs text-[var(--fg-muted)] tabular-nums">
                  {fmtDateTime(item.at)}
                </span>
              </div>
              {renderDiffs(item)}
              {item.run_id ? (
                <a
                  href={`#/sync-history?run_id=${encodeURIComponent(item.run_id)}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    navigate(`/sync-history?run_id=${encodeURIComponent(item.run_id!)}`);
                  }}
                  className="inline-flex min-h-8 items-center font-mono text-xs text-[var(--accent)] hover:underline"
                >
                  {t('history.viewRun', { id: item.run_id })}
                </a>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto max-w-full">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                  {t('activity.col.at')}
                </th>
                <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                  {t('activity.col.actor')}
                </th>
                <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                  {t('activity.col.action')}
                </th>
                <th className="px-3 py-2.5 font-semibold">{t('common.details')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {items.map((item) => (
                <tr key={item.id} className="hover:bg-[var(--bg-hover)]">
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                    {fmtDateTime(item.at)}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap font-medium text-[var(--fg-primary)]">
                    {item.actor_name}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Badge tone="neutral">
                        {t(`history.action.${item.action}` as TranslationKey)}
                      </Badge>
                      {item.run_id ? (
                        <a
                          href={`#/sync-history?run_id=${encodeURIComponent(item.run_id)}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            navigate(`/sync-history?run_id=${encodeURIComponent(item.run_id!)}`);
                          }}
                          className="font-mono text-xs text-[var(--accent)] hover:underline"
                        >
                          {item.run_id}
                        </a>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">{renderDiffs(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > pageSize ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          summaryText={t('pagination.summary', { from: fromIdx, to: toIdx, total })}
          pageOfText={t('pagination.pageOf', { page, totalPages })}
          prevLabel={t('pagination.prev')}
          nextLabel={t('pagination.next')}
          onPageChange={onPageChange}
        />
      ) : null}
    </section>
  );
}
