import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { canManageIntegrations, canManageUsers, isAdmin } from '../lib/permissions.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { ThemeMode } from '../lib/theme.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { ChangePasswordDialog } from './ChangePasswordDialog.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { Badge, Button } from './ui.tsx';
import {
  IconAccount,
  IconActivity,
  IconBell,
  IconBook,
  IconChart,
  IconClose,
  IconDatabase,
  IconDevices,
  IconFolder,
  IconHistory,
  IconLink,
  IconLock,
  IconLogout,
  IconMenu,
  IconMonitor,
  IconMoon,
  IconOverview,
  IconPages,
  IconRefresh,
  IconServer,
  IconSettings,
  IconShield,
  IconSidebarToggle,
  IconSun,
  IconUsers,
} from './icons.tsx';

type NavSectionId = 'overview' | 'management' | 'integrations' | 'system';

interface NavItem {
  path: string;
  labelKey: TranslationKey;
  icon: (props: { width?: number; height?: number }) => ReactNode;
  section: NavSectionId;
  visible: boolean;
}

export function ThemeLangControls({ fullWidth = false }: { fullWidth?: boolean }) {
  const { lang, setLang, themeMode, setThemeMode, t } = useApp();

  const themeOptions: Array<{
    mode: ThemeMode;
    label: string;
    icon: ReactNode;
  }> = [
    { mode: 'light', label: t('theme.light'), icon: <IconSun width={14} height={14} /> },
    { mode: 'dark', label: t('theme.dark'), icon: <IconMoon width={14} height={14} /> },
    {
      mode: 'system',
      label: t('theme.system'),
      icon: <IconMonitor width={14} height={14} />,
    },
  ];

  return (
    <div className={`flex items-center gap-2 ${fullWidth ? 'w-full justify-between' : ''}`}>
      <div
        role="group"
        aria-label={t('shell.language')}
        className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
      >
        {(['vi', 'en'] as const).map((code) => {
          const active = lang === code;
          return (
            <button
              key={code}
              type="button"
              onClick={() => setLang(code)}
              aria-pressed={active}
              className={`min-h-10 min-w-10 lg:min-h-7 lg:min-w-8 rounded px-2.5 text-xs font-semibold uppercase transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-xs'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
              }`}
            >
              {code}
            </button>
          );
        })}
      </div>

      <div
        role="group"
        aria-label={t('shell.theme')}
        className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
      >
        {themeOptions.map((opt) => {
          const active = themeMode === opt.mode;
          return (
            <button
              key={opt.mode}
              type="button"
              onClick={() => setThemeMode(opt.mode)}
              aria-pressed={active}
              aria-label={opt.label}
              title={opt.label}
              className={`inline-flex min-h-10 min-w-10 lg:min-h-7 lg:min-w-8 items-center justify-center rounded px-2 transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-xs'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
              }`}
            >
              {opt.icon}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const {
    route,
    navigate,
    session,
    devicesEnabled,
    isStaging,
    openAlertsCount,
    logout,
    t,
    sseState,
    reconnectSse,
  } = useApp();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('fj_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('fj_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    setDrawerOpen(false);
  }, [route.fullRoute]);

  const narrow = useIsMobileLayout();
  useEffect(() => {
    if (!narrow) setDrawerOpen(false);
  }, [narrow]);

  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const firstBtn = drawerRef.current?.querySelector<HTMLElement>('button, a');
    firstBtn?.focus();

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setDrawerOpen(false);
        menuBtnRef.current?.focus();
        return;
      }
      if (ev.key === 'Tab' && drawerRef.current) {
        const els = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled])',
          ),
        );
        if (els.length === 0) return;
        const first = els[0]!;
        const last = els[els.length - 1]!;
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen]);

  const role = session?.user.role;

  const allNavItems: NavItem[] = [
    // TỔNG QUAN
    {
      path: '/overview',
      labelKey: 'nav.overview',
      icon: (p) => <IconOverview {...p} />,
      section: 'overview',
      visible: true,
    },
    {
      path: '/stats',
      labelKey: 'nav.stats',
      icon: (p) => <IconChart {...p} />,
      section: 'overview',
      visible: true,
    },
    {
      path: '/activity',
      labelKey: 'nav.activity',
      icon: (p) => <IconActivity {...p} />,
      section: 'overview',
      visible: true,
    },
    // QUẢN LÝ
    {
      path: '/devices',
      labelKey: 'nav.devices',
      icon: (p) => <IconDevices {...p} />,
      section: 'management',
      visible: devicesEnabled,
    },
    {
      path: '/accounts',
      labelKey: 'nav.accounts',
      icon: (p) => <IconAccount {...p} />,
      section: 'management',
      visible: true,
    },
    {
      path: '/pages',
      labelKey: 'nav.pages',
      icon: (p) => <IconPages {...p} />,
      section: 'management',
      visible: true,
    },
    {
      path: '/device-groups',
      labelKey: 'nav.deviceGroups',
      icon: (p) => <IconFolder {...p} />,
      section: 'management',
      visible: devicesEnabled,
    },
    {
      path: '/sync',
      labelKey: 'nav.sync',
      icon: (p) => <IconRefresh {...p} />,
      section: 'management',
      visible: true,
    },
    {
      path: '/jobs',
      labelKey: 'nav.jobs',
      icon: (p) => <IconActivity {...p} />,
      section: 'management',
      visible: true,
    },
    {
      path: '/page-sync-history',
      labelKey: 'nav.pageSyncHistory',
      icon: (p) => <IconHistory {...p} />,
      section: 'management',
      visible: true,
    },
    // TÍCH HỢP
    {
      path: '/servers',
      labelKey: 'nav.servers',
      icon: (p) => <IconLink {...p} />,
      section: 'integrations',
      visible: role === 'admin',
    },
    {
      path: '/integrations',
      labelKey: 'nav.integrations',
      icon: (p) => <IconLink {...p} />,
      section: 'integrations',
      visible: canManageIntegrations(role),
    },
    {
      path: '/sync-history',
      labelKey: 'nav.syncHistory',
      icon: (p) => <IconHistory {...p} />,
      section: 'integrations',
      visible: true,
    },
    {
      path: '/api-docs',
      labelKey: 'nav.apiDocs',
      icon: (p) => <IconBook {...p} />,
      section: 'integrations',
      visible: true,
    },
    // HỆ THỐNG
    {
      path: '/users',
      labelKey: 'nav.users',
      icon: (p) => <IconUsers {...p} />,
      section: 'system',
      visible: canManageUsers(role),
    },
    {
      path: '/permissions',
      labelKey: 'nav.permissions',
      icon: (p) => <IconShield {...p} />,
      section: 'system',
      visible: true,
    },
    {
      path: '/settings',
      labelKey: 'nav.settings',
      icon: (p) => <IconSettings {...p} />,
      section: 'system',
      visible: true,
    },
    {
      path: '/backups',
      labelKey: 'nav.backups',
      icon: (p) => <IconDatabase {...p} />,
      section: 'system',
      visible: isAdmin(role),
    },
    {
      path: '/system',
      labelKey: 'nav.system',
      icon: (p) => <IconServer {...p} />,
      section: 'system',
      visible: true,
    },
    {
      path: '/audit',
      labelKey: 'nav.audit',
      icon: (p) => <IconLock {...p} />,
      section: 'system',
      visible: true,
    },
  ];
  const navItems = allNavItems.filter((i) => i.visible);

  const isActivePath = (itemPath: string) => {
    if (itemPath === '/devices') {
      return (
        route.path === '/devices' ||
        route.path.startsWith('/devices/') ||
        route.path === '/enrollment-codes'
      );
    }
    if (itemPath === '/accounts') {
      return route.path === '/accounts' || route.path.startsWith('/accounts/');
    }
    if (itemPath === '/pages') {
      return route.path === '/pages' || route.path.startsWith('/pages/');
    }
    if (itemPath === '/api-docs') {
      return route.path === '/api-docs' || route.path.includes('api');
    }
    return route.path === itemPath;
  };

  const renderNavLinks = (isCollapsedRail: boolean) => {
    const sections: Array<{ id: NavSectionId; title: string }> = [
      { id: 'overview', title: t('nav.section.overview') },
      { id: 'management', title: t('nav.section.management') },
      { id: 'integrations', title: t('nav.section.integrations') },
      { id: 'system', title: t('nav.section.system') },
    ];

    return (
      <nav
        aria-label={t('shell.mainNav')}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3"
      >
        {sections.map((sec) => {
          const items = navItems.filter((i) => i.section === sec.id);
          if (items.length === 0) return null;
          return (
            <div key={sec.id} className="space-y-0.5">
              {!isCollapsedRail ? (
                <p className="px-2.5 pb-1 text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                  {sec.title}
                </p>
              ) : null}
              {items.map((item) => {
                const active = isActivePath(item.path);
                const label = t(item.labelKey);
                return (
                  <a
                    key={item.path}
                    href={`#${item.path}`}
                    onClick={(ev) => {
                      ev.preventDefault();
                      navigate(item.path);
                    }}
                    title={isCollapsedRail ? label : undefined}
                    aria-label={isCollapsedRail ? label : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-10 lg:min-h-8 items-center rounded-md text-[13px] font-medium transition-colors ${
                      isCollapsedRail ? 'justify-center px-1' : 'gap-2.5 px-2.5'
                    } ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                    }`}
                  >
                    <span className="shrink-0">{item.icon({ width: 15, height: 15 })}</span>
                    {!isCollapsedRail ? <span className="truncate">{label}</span> : null}
                  </a>
                );
              })}
            </div>
          );
        })}
      </nav>
    );
  };

  let sseTone: 'success' | 'warning' | 'danger' | 'neutral' = 'neutral';
  let sseDotCls = 'bg-[var(--fg-muted)]';
  if (sseState === 'connected') {
    sseTone = 'success';
    sseDotCls = 'bg-[var(--status-ok)]';
  } else if (
    sseState === 'connecting' ||
    sseState === 'reconnecting' ||
    sseState === 'rate_limited'
  ) {
    sseTone = 'warning';
    sseDotCls = 'bg-[var(--status-warn)]';
  } else {
    sseTone = 'danger';
    sseDotCls = 'bg-[var(--status-err)]';
  }

  const alertsActive = route.path === '/alerts';

  return (
    <div className="min-h-screen w-full max-w-full bg-[var(--bg-canvas)] text-[var(--fg-primary)] flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-[var(--accent-solid)] focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-white"
      >
        {t('shell.skipToContent')}
      </a>

      {/* Desktop Collapsible Sidebar */}
      <aside
        aria-label={t('shell.sidebar')}
        className={`hidden lg:flex lg:flex-col lg:shrink-0 lg:sticky lg:top-0 lg:h-screen border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-[width] duration-150 ${
          collapsed ? 'lg:w-14' : 'lg:w-60'
        }`}
      >
        <div
          className={`flex min-h-12 shrink-0 items-center border-b border-[var(--border-subtle)] px-3 py-2 ${
            collapsed ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          {!collapsed ? (
            <div className="flex flex-col gap-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[var(--accent-solid)] text-xs font-bold text-white">
                  FJ
                </span>
                <span className="truncate text-sm font-semibold tracking-tight">
                  {t('app.name')}
                </span>
              </div>
              {isStaging ? (
                <Badge tone="warning" className="self-start" data-testid="staging-badge">
                  {t('env.stagingBadge')}
                </Badge>
              ) : null}
            </div>
          ) : null}
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')}
            title={collapsed ? t('shell.expandSidebar') : t('shell.collapseSidebar')}
            className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <IconSidebarToggle width={16} height={16} />
          </button>
        </div>

        {renderNavLinks(collapsed)}

        {session ? (
          <div className="shrink-0 border-t border-[var(--border-subtle)] p-2 space-y-1">
            {!collapsed ? (
              <div className="flex items-center justify-between gap-2 px-2 py-1">
                <span className="truncate text-[13px] font-semibold text-[var(--fg-primary)]">
                  {session.user.username}
                </span>
                <Badge tone="neutral">{t(`role.${session.user.role}`)}</Badge>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => setPasswordOpen(true)}
              title={collapsed ? t('shell.changePassword') : undefined}
              aria-label={collapsed ? t('shell.changePassword') : undefined}
              className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer ${
                collapsed ? 'justify-center px-0' : ''
              }`}
            >
              <IconLock width={14} height={14} />
              {!collapsed ? <span>{t('shell.changePassword')}</span> : null}
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              title={collapsed ? t('shell.logout') : undefined}
              aria-label={collapsed ? t('shell.logout') : undefined}
              className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-err)] cursor-pointer ${
                collapsed ? 'justify-center px-0' : ''
              }`}
            >
              <IconLogout width={14} height={14} />
              {!collapsed ? <span>{t('shell.logout')}</span> : null}
            </button>
          </div>
        ) : null}
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="presentation">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-black/50"
            onClick={() => {
              setDrawerOpen(false);
              menuBtnRef.current?.focus();
            }}
          />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label={t('app.name')}
            className="relative z-10 flex h-full w-76 max-w-[86vw] flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            <div className="flex min-h-13 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[var(--accent-solid)] text-xs font-bold text-white">
                  FJ
                </span>
                <span className="truncate text-sm font-semibold">
                  {t('app.name')}
                </span>
                {isStaging ? (
                  <Badge tone="warning" data-testid="staging-badge">
                    {t('env.stagingBadge')}
                  </Badge>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  menuBtnRef.current?.focus();
                }}
                aria-label={t('shell.closeMenu')}
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <IconClose width={18} height={18} />
              </button>
            </div>

            {renderNavLinks(false)}

            <div className="shrink-0 border-t border-[var(--border-subtle)] px-3 py-2.5">
              <ThemeLangControls fullWidth />
            </div>

            {session ? (
              <div className="shrink-0 border-t border-[var(--border-subtle)] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 px-1 pb-1">
                  <span className="truncate text-[13px] font-semibold">
                    {session.user.username}
                  </span>
                  <Badge tone="neutral">{t(`role.${session.user.role}`)}</Badge>
                </div>
                <Button
                  className="w-full justify-start"
                  onClick={() => {
                    setDrawerOpen(false);
                    setPasswordOpen(true);
                  }}
                >
                  <IconLock width={14} height={14} />
                  <span>{t('shell.changePassword')}</span>
                </Button>
                <Button
                  className="w-full justify-start"
                  onClick={() => {
                    setDrawerOpen(false);
                    void logout();
                  }}
                >
                  <IconLogout width={14} height={14} />
                  <span>{t('shell.logout')}</span>
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-12 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={t('shell.openMenu')}
              className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] lg:hidden cursor-pointer"
            >
              <IconMenu width={18} height={18} />
            </button>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 lg:hidden">
              <span className="truncate text-sm font-semibold">
                {t('app.name')}
              </span>
              {isStaging ? (
                <Badge tone="warning" data-testid="staging-badge">
                  {t('env.stagingBadge')}
                </Badge>
              ) : null}
            </div>
            {collapsed && isStaging ? (
              <div className="hidden lg:flex items-center gap-2 min-w-0">
                <span className="truncate text-sm font-semibold tracking-tight">
                  {t('app.name')}
                </span>
                <Badge tone="warning" data-testid="staging-badge">
                  {t('env.stagingBadge')}
                </Badge>
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {/* Alerts Bell Link in Header (keeps data-testid="nav-alerts-count") */}
            <a
              href="#/alerts"
              onClick={(ev) => {
                ev.preventDefault();
                navigate('/alerts');
              }}
              aria-label={t('alerts.headerBellLabel', { count: openAlertsCount })}
              aria-current={alertsActive ? 'page' : undefined}
              title={t('alerts.headerBellLabel', { count: openAlertsCount })}
              data-testid="header-alerts-bell"
              className={`relative inline-flex min-h-10 min-w-10 lg:min-h-8 lg:min-w-8 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors ${
                alertsActive
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
              }`}
            >
              <IconBell width={15} height={15} />
              {openAlertsCount > 0 ? (
                <span
                  data-testid="nav-alerts-count"
                  aria-label={t('alerts.navOpenCount', { count: openAlertsCount })}
                  className="inline-flex min-w-5 items-center justify-center rounded-full border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-1.5 text-xs font-semibold tabular-nums text-[var(--status-err)]"
                >
                  {openAlertsCount > 99 ? '99+' : openAlertsCount}
                </span>
              ) : null}
            </a>

            {/* Realtime SSE Connection Status */}
            <div className="flex items-center gap-1.5" data-testid="sse-status">
              <Badge tone={sseTone}>
                <span
                  aria-hidden="true"
                  className={`inline-block h-2 w-2 rounded-full ${sseDotCls}`}
                />
                <span>{t(`sse.${sseState}`)}</span>
              </Badge>
              {sseState === 'reconnecting' ||
              sseState === 'disconnected' ||
              sseState === 'rate_limited' ? (
                <Button compact onClick={reconnectSse} className="hidden sm:inline-flex">
                  {t('sse.reconnectNow')}
                </Button>
              ) : null}
            </div>

            <div className="hidden md:block">
              <ThemeLangControls />
            </div>
          </div>
        </header>

        {sseState === 'rate_limited' ? (
          <div
            role="status"
            data-testid="sse-rate-limited-banner"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 text-xs text-[var(--status-warn)] sm:px-6"
          >
            <span>{t('sse.rateLimitedBanner')}</span>
            <Button compact onClick={reconnectSse}>
              {t('sse.reconnectNow')}
            </Button>
          </div>
        ) : null}

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 px-3 py-4 sm:px-6 sm:py-5 max-w-[1600px] w-full mx-auto"
        >
          <ErrorBoundary
            resetKey={route.fullRoute}
            title={t('errorBoundary.title')}
            description={t('errorBoundary.desc')}
            resetLabel={t('errorBoundary.reset')}
            backLabel={t('common.backToOverview')}
            onGoOverview={() => navigate('/overview')}
          >
            {children}
          </ErrorBoundary>
        </main>
      </div>

      <ChangePasswordDialog
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
      />
    </div>
  );
}
