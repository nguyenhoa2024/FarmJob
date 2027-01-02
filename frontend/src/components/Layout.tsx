import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { canManageUsers } from '../lib/permissions.ts';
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
  IconClose,
  IconDevices,
  IconLock,
  IconLogout,
  IconMenu,
  IconMonitor,
  IconMoon,
  IconOverview,
  IconPages,
  IconServer,
  IconSettings,
  IconSun,
  IconUsers,
} from './icons.tsx';

interface NavItem {
  path: string;
  labelKey: TranslationKey;
  icon: (props: { width?: number; height?: number }) => ReactNode;
  visible: boolean;
}

interface AdminMenuItem {
  path: string;
  labelKey: TranslationKey;
  icon: (props: { width?: number; height?: number }) => ReactNode;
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
    <div className={`flex items-center gap-1.5 ${fullWidth ? 'w-full justify-between' : ''}`}>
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
              className={`min-h-7 min-w-7 rounded px-1.5 text-xs font-semibold uppercase transition-colors cursor-pointer ${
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
              className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded px-1.5 transition-colors cursor-pointer ${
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

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [adminDropdownOpen, setAdminDropdownOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const adminDropdownRef = useRef<HTMLDivElement | null>(null);
  const userDropdownRef = useRef<HTMLDivElement | null>(null);

  const narrow = useIsMobileLayout();

  useEffect(() => {
    setMobileMenuOpen(false);
    setAdminDropdownOpen(false);
    setUserDropdownOpen(false);
  }, [route.fullRoute]);

  useEffect(() => {
    if (!narrow) setMobileMenuOpen(false);
  }, [narrow]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prevOverflow; };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!adminDropdownOpen && !userDropdownOpen) return;
    const onClick = (e: MouseEvent) => {
      if (adminDropdownOpen && adminDropdownRef.current && !adminDropdownRef.current.contains(e.target as Node)) {
        setAdminDropdownOpen(false);
      }
      if (userDropdownOpen && userDropdownRef.current && !userDropdownRef.current.contains(e.target as Node)) {
        setUserDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [adminDropdownOpen, userDropdownOpen]);

  const role = session?.user.role;

  type IconFn = (props: { width?: number; height?: number }) => ReactNode;
  const mainNavItems: NavItem[] = ([
    { path: '/accounts', labelKey: 'nav.accounts' as const, icon: ((p: Parameters<IconFn>[0]) => <IconAccount {...p} />) as IconFn, visible: true },
    { path: '/pages', labelKey: 'nav.pages' as const, icon: ((p: Parameters<IconFn>[0]) => <IconPages {...p} />) as IconFn, visible: true },
    { path: '/devices', labelKey: 'nav.devices' as const, icon: ((p: Parameters<IconFn>[0]) => <IconDevices {...p} />) as IconFn, visible: devicesEnabled },
    { path: '/jobs', labelKey: 'nav.jobs' as const, icon: ((p: Parameters<IconFn>[0]) => <IconActivity {...p} />) as IconFn, visible: true },
    { path: '/activity', labelKey: 'nav.activity' as const, icon: ((p: Parameters<IconFn>[0]) => <IconActivity {...p} />) as IconFn, visible: true },
    { path: '/overview', labelKey: 'nav.stats' as const, icon: ((p: Parameters<IconFn>[0]) => <IconOverview {...p} />) as IconFn, visible: true },
    { path: '/settings', labelKey: 'nav.settings' as const, icon: ((p: Parameters<IconFn>[0]) => <IconSettings {...p} />) as IconFn, visible: true },
  ] satisfies NavItem[]).filter(i => i.visible);

  const adminMenuItems: AdminMenuItem[] = ([
    { path: '/users', labelKey: 'nav.users' as const, icon: ((p: Parameters<IconFn>[0]) => <IconUsers {...p} />) as IconFn, visible: canManageUsers(role) },
    { path: '/servers', labelKey: 'nav.servers' as const, icon: ((p: Parameters<IconFn>[0]) => <IconServer {...p} />) as IconFn, visible: role === 'admin' },
    { path: '/alerts', labelKey: 'nav.alerts' as const, icon: ((p: Parameters<IconFn>[0]) => <IconBell {...p} />) as IconFn, visible: true },
  ] satisfies AdminMenuItem[]).filter(i => i.visible);

  const isActivePath = (itemPath: string) => {
    if (itemPath === '/devices') return route.path === '/devices' || route.path.startsWith('/devices/');
    if (itemPath === '/accounts') return route.path === '/accounts' || route.path.startsWith('/accounts/');
    if (itemPath === '/pages') return route.path === '/pages' || route.path.startsWith('/pages/');
    return route.path === itemPath;
  };

  let sseTone: 'success' | 'warning' | 'danger' | 'neutral' = 'neutral';
  let sseDotCls = 'bg-[var(--fg-muted)]';
  if (sseState === 'connected') { sseTone = 'success'; sseDotCls = 'bg-[var(--status-ok)]'; }
  else if (sseState === 'connecting' || sseState === 'reconnecting' || sseState === 'rate_limited') { sseTone = 'warning'; sseDotCls = 'bg-[var(--status-warn)]'; }
  else { sseTone = 'danger'; sseDotCls = 'bg-[var(--status-err)]'; }

  return (
    <div className="h-screen w-full max-w-full bg-[var(--bg-canvas)] text-[var(--fg-primary)] flex flex-col overflow-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-[var(--accent-solid)] focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-white"
      >
        {t('shell.skipToContent')}
      </a>

      {/* Horizontal Top Menu Bar */}
      <header
        className="sticky top-0 z-40 flex items-center h-[var(--topbar-height)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 gap-1"
        style={{ minHeight: 'var(--topbar-height)' }}
      >
        {/* Logo */}
        <a
          href="#/overview"
          onClick={(e) => { e.preventDefault(); navigate('/overview'); }}
          className="flex items-center gap-2 shrink-0 mr-2 lg:mr-4"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--accent-solid)] text-xs font-bold text-white">
            PH
          </span>
          <span className="hidden sm:inline text-sm font-bold tracking-tight text-[var(--fg-primary)]">
            PageHub
          </span>
          {isStaging ? (
            <Badge tone="warning" data-testid="staging-badge">
              {t('env.stagingBadge')}
            </Badge>
          ) : null}
        </a>

        {/* Desktop Nav Items */}
        <nav aria-label={t('shell.mainNav')} className="hidden lg:flex items-center gap-0.5 min-w-0 flex-1">
          {mainNavItems.map((item) => {
            const active = isActivePath(item.path);
            return (
              <a
                key={item.path}
                href={`#${item.path}`}
                onClick={(e) => { e.preventDefault(); navigate(item.path); }}
                aria-current={active ? 'page' : undefined}
                className={`relative flex items-center gap-1.5 px-3 h-[var(--topbar-height)] text-[13px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'text-[var(--accent)]'
                    : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="shrink-0">{item.icon({ width: 15, height: 15 })}</span>
                <span>{t(item.labelKey)}</span>
                {active ? (
                  <span className="absolute bottom-0 left-2 right-2 h-0.5 bg-[var(--accent)] rounded-full" />
                ) : null}
              </a>
            );
          })}

          {/* Admin Dropdown */}
          {adminMenuItems.length > 0 ? (
            <div ref={adminDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setAdminDropdownOpen(!adminDropdownOpen)}
                className={`flex items-center gap-1 px-3 h-[var(--topbar-height)] text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  adminMenuItems.some(i => isActivePath(i.path))
                    ? 'text-[var(--accent)]'
                    : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span>▾</span>
              </button>
              {adminDropdownOpen ? (
                <div className="absolute top-full left-0 mt-1 min-w-48 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-lg py-1 z-50">
                  {adminMenuItems.map((item) => (
                    <a
                      key={item.path}
                      href={`#${item.path}`}
                      onClick={(e) => { e.preventDefault(); navigate(item.path); setAdminDropdownOpen(false); }}
                      className={`flex items-center gap-2 px-3 py-2 text-[13px] transition-colors ${
                        isActivePath(item.path)
                          ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                      }`}
                    >
                      <span className="shrink-0">{item.icon({ width: 14, height: 14 })}</span>
                      <span>{t(item.labelKey)}</span>
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </nav>

        {/* Right Side Controls */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          {/* SSE Status */}
          <div className="hidden sm:flex items-center" data-testid="sse-status">
            <Badge tone={sseTone}>
              <span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${sseDotCls}`} />
              <span className="text-xs">{t(`sse.${sseState}`)}</span>
            </Badge>
            {sseState === 'reconnecting' || sseState === 'disconnected' || sseState === 'rate_limited' ? (
              <Button compact onClick={reconnectSse} className="ml-1">
                {t('sse.reconnectNow')}
              </Button>
            ) : null}
          </div>

          {/* Alerts Bell */}
          <a
            href="#/alerts"
            onClick={(e) => { e.preventDefault(); navigate('/alerts'); }}
            aria-label={t('alerts.headerBellLabel', { count: openAlertsCount })}
            title={t('alerts.headerBellLabel', { count: openAlertsCount })}
            data-testid="header-alerts-bell"
            className={`relative inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              route.path === '/alerts'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
            }`}
          >
            <IconBell width={16} height={16} />
            {openAlertsCount > 0 ? (
              <span
                data-testid="nav-alerts-count"
                className="absolute -top-0.5 -right-0.5 inline-flex min-w-4 h-4 items-center justify-center rounded-full bg-[var(--status-err)] px-1 text-[10px] font-bold text-white"
              >
                {openAlertsCount > 99 ? '99+' : openAlertsCount}
              </span>
            ) : null}
          </a>

          {/* Theme & Lang */}
          <div className="hidden md:block">
            <ThemeLangControls />
          </div>

          {/* User Avatar Dropdown */}
          {session ? (
            <div ref={userDropdownRef} className="relative hidden lg:block">
              <button
                type="button"
                onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                className="flex items-center gap-1.5 h-8 px-2 rounded-md text-[13px] font-medium text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer transition-colors"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-solid)] text-[10px] font-bold text-white uppercase">
                  {session.user.username.charAt(0)}
                </span>
                <span className="max-w-24 truncate">{session.user.username}</span>
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" className="shrink-0">
                  <path d="M2.5 4L5 6.5L7.5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>
              {userDropdownOpen ? (
                <div className="absolute top-full right-0 mt-1 min-w-44 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-lg py-1 z-50">
                  <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
                    <p className="text-[13px] font-semibold text-[var(--fg-primary)]">{session.user.username}</p>
                    <p className="text-xs text-[var(--fg-muted)]">{t(`role.${session.user.role}`)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setUserDropdownOpen(false); setPasswordOpen(true); }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-[13px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <IconLock width={14} height={14} />
                    <span>{t('shell.changePassword')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setUserDropdownOpen(false); void logout(); }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-[13px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-err)] cursor-pointer"
                  >
                    <IconLogout width={14} height={14} />
                    <span>{t('shell.logout')}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Mobile hamburger */}
          <button
            ref={menuBtnRef}
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label={t('shell.openMenu')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] lg:hidden cursor-pointer"
          >
            <IconMenu width={18} height={18} />
          </button>
        </div>
      </header>

      {/* Rate limited banner */}
      {sseState === 'rate_limited' ? (
        <div
          role="status"
          data-testid="sse-rate-limited-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 text-xs text-[var(--status-warn)]"
        >
          <span>{t('sse.rateLimitedBanner')}</span>
          <Button compact onClick={reconnectSse}>{t('sse.reconnectNow')}</Button>
        </div>
      ) : null}

      {/* Mobile Slide-over Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="presentation">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-black/50"
            onClick={() => { setMobileMenuOpen(false); menuBtnRef.current?.focus(); }}
          />
          <div
            ref={mobileMenuRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="relative z-10 flex h-full w-72 max-w-[86vw] flex-col bg-[var(--bg-surface)] border-r border-[var(--border-subtle)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2 min-h-[var(--topbar-height)]">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--accent-solid)] text-xs font-bold text-white">PH</span>
                <span className="text-sm font-bold">PageHub</span>
              </div>
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); menuBtnRef.current?.focus(); }}
                aria-label={t('shell.closeMenu')}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <IconClose width={18} height={18} />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
              {mainNavItems.map((item) => {
                const active = isActivePath(item.path);
                return (
                  <a
                    key={item.path}
                    href={`#${item.path}`}
                    onClick={(e) => { e.preventDefault(); navigate(item.path); }}
                    aria-current={active ? 'page' : undefined}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-md text-[13px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                    }`}
                  >
                    <span className="shrink-0">{item.icon({ width: 16, height: 16 })}</span>
                    <span>{t(item.labelKey)}</span>
                  </a>
                );
              })}
              {adminMenuItems.length > 0 ? (
                <>
                  <div className="border-t border-[var(--border-subtle)] my-2" />
                  <p className="px-3 pb-1 text-xs font-semibold uppercase text-[var(--fg-muted)]">
                    {t('nav.section.system')}
                  </p>
                  {adminMenuItems.map((item) => {
                    const active = isActivePath(item.path);
                    return (
                      <a
                        key={item.path}
                        href={`#${item.path}`}
                        onClick={(e) => { e.preventDefault(); navigate(item.path); }}
                        aria-current={active ? 'page' : undefined}
                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-md text-[13px] font-medium transition-colors ${
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                        }`}
                      >
                        <span className="shrink-0">{item.icon({ width: 16, height: 16 })}</span>
                        <span>{t(item.labelKey)}</span>
                      </a>
                    );
                  })}
                </>
              ) : null}
            </nav>

            <div className="shrink-0 border-t border-[var(--border-subtle)] px-3 py-2.5">
              <ThemeLangControls fullWidth />
            </div>

            {session ? (
              <div className="shrink-0 border-t border-[var(--border-subtle)] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 px-1 pb-1">
                  <span className="text-[13px] font-semibold">{session.user.username}</span>
                  <Badge tone="neutral">{t(`role.${session.user.role}`)}</Badge>
                </div>
                <Button className="w-full justify-start" onClick={() => { setMobileMenuOpen(false); setPasswordOpen(true); }}>
                  <IconLock width={14} height={14} />
                  <span>{t('shell.changePassword')}</span>
                </Button>
                <Button className="w-full justify-start" onClick={() => { setMobileMenuOpen(false); void logout(); }}>
                  <IconLogout width={14} height={14} />
                  <span>{t('shell.logout')}</span>
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main Content — full width, no sidebar constraint */}
      <main
        id="main-content"
        tabIndex={-1}
        className="min-w-0 flex-1 w-full overflow-hidden"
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

      <ChangePasswordDialog
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
      />
    </div>
  );
}
