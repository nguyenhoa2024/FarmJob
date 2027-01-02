import { useCallback, useMemo, useState } from 'react';
import { useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { Permission, PermissionKey, Role } from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import {
  Badge,
  Button,
  ErrorState,
  PANEL_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconCheck, IconRefresh } from '../components/icons.tsx';

type PermArea = 'devices' | 'accounts' | 'pages' | 'sync' | 'system';

const AREA_ORDER: PermArea[] = ['devices', 'accounts', 'pages', 'sync', 'system'];
const ROLES: Role[] = ['admin', 'operator', 'viewer'];

function areaForPermission(key: PermissionKey): PermArea {
  if (key.startsWith('devices.') || key.startsWith('enrollment.') || key.startsWith('groups.')) {
    return 'devices';
  }
  if (key.startsWith('accounts.')) return 'accounts';
  if (key.startsWith('pages.')) return 'pages';
  if (key.startsWith('sync.') || key.startsWith('integrations.')) return 'sync';
  return 'system';
}

export function PermissionsScreen() {
  const { session, t, tError } = useApp();
  const isMobile = useIsMobileLayout();
  const currentRole = session?.user.role;

  const [items, setItems] = useState<Permission[]>([]);

  const fetchPerms = useCallback(
    (signal: AbortSignal) => apiClient.getPermissions(signal),
    [],
  );

  const { loading, loadErr, reload } = useLiveLoad(true, fetchPerms, (res) =>
    setItems(res.items),
  );

  const grouped = useMemo(() => {
    const map = new Map<PermArea, Permission[]>();
    for (const a of AREA_ORDER) map.set(a, []);
    for (const p of items) {
      map.get(areaForPermission(p.key))?.push(p);
    }
    return map;
  }, [items]);

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('permissions.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('permissions.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {currentRole ? (
            <Badge tone="accent">
              {t('permissions.yourRole', { role: t(`role.${currentRole}`) })}
            </Badge>
          ) : null}
          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : loading && items.length === 0 ? (
        <div className={PANEL_CLS}>
          <TableSkeleton rows={8} cols={4} />
        </div>
      ) : (
        <div className="space-y-4">
          {AREA_ORDER.map((area) => {
            const perms = grouped.get(area) ?? [];
            if (perms.length === 0) return null;

            return (
              <section key={area} className={PANEL_CLS} data-permission-area={area}>
                <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-secondary)]">
                    {t(`permissions.area.${area}` as TranslationKey)}
                  </h2>
                </div>

                {isMobile ? (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {perms.map((p) => (
                      <div key={p.key} className="p-3.5 space-y-2">
                        <div>
                          <p className="text-[13px] font-medium text-[var(--fg-primary)]">
                            {t(`perm.${p.key}` as TranslationKey)}
                          </p>
                          <code className="font-mono text-xs text-[var(--fg-muted)]">
                            {p.key}
                          </code>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {ROLES.map((r) => {
                            const has = p.roles.includes(r);
                            return (
                              <Badge key={r} tone={has ? 'success' : 'neutral'}>
                                {t(`role.${r}`)}:{' '}
                                {has ? t('common.yes') : t('common.no')}
                              </Badge>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="overflow-x-auto max-w-full">
                    <table className="w-full text-left text-[13px]">
                      <thead className="border-b border-[var(--border-subtle)] text-xs text-[var(--fg-muted)]">
                        <tr>
                          <th className="px-4 py-2 font-semibold">
                            {t('permissions.col.permission')}
                          </th>
                          {ROLES.map((r) => (
                            <th
                              key={r}
                              className={`w-36 px-3 py-2 text-center font-semibold ${
                                currentRole === r ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : ''
                              }`}
                            >
                              <span>{t(`role.${r}`)}</span>
                              {currentRole === r ? (
                                <span className="ml-1 text-xs">
                                  ({t('permissions.currentRoleBadge')})
                                </span>
                              ) : null}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {perms.map((p) => (
                          <tr key={p.key} className="hover:bg-[var(--bg-hover)]">
                            <td className="px-4 py-2.5">
                              <span className="font-medium text-[var(--fg-primary)]">
                                {t(`perm.${p.key}` as TranslationKey)}
                              </span>
                              <code className="ml-2 font-mono text-xs text-[var(--fg-muted)]">
                                {p.key}
                              </code>
                            </td>
                            {ROLES.map((r) => {
                              const has = p.roles.includes(r);
                              return (
                                <td
                                  key={r}
                                  className={`px-3 py-2.5 text-center ${
                                    currentRole === r ? 'bg-[var(--accent-soft)]/50' : ''
                                  }`}
                                >
                                  {has ? (
                                    <span
                                      aria-label={t('permissions.allowed')}
                                      title={t('permissions.allowed')}
                                      className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--status-ok-bg)] text-[var(--status-ok)] border border-[var(--status-ok-border)]"
                                    >
                                      <IconCheck width={13} height={13} />
                                    </span>
                                  ) : (
                                    <span
                                      aria-label={t('permissions.denied')}
                                      className="text-[var(--fg-muted)]"
                                    >
                                      {t('common.none')}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
