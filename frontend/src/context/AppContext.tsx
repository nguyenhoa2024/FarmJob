import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, apiClient } from '../lib/api.ts';
import { applyOpenAlertList, reconcileAlertBatch, type AlertsSince } from '../lib/alertNotifications.ts';
import {
  formatDocumentTitle,
  getStoredEnvironment,
  persistEnvironment,
  resolveEnvironment,
} from '../lib/environment.ts';
import {
  adoptInitialLocationIfNeeded,
  parseHashRoute,
  sanitizeNextRoute,
  type ParsedRoute,
} from '../lib/router.ts';
import { SharedSse } from '../lib/sharedSse.ts';
import {
  applyThemeToDocument,
  getStoredThemeMode,
  getSystemPrefersDark,
  resolveTheme,
  type ResolvedTheme,
  type ThemeMode,
} from '../lib/theme.ts';
import {
  formatDateTime,
  formatRelativeTime,
  formatShortDateTime,
  formatShortTime,
  getInitialLanguage,
  persistLanguage,
  translate,
  translateErrorCode,
  type Language,
  type TranslationKey,
} from '../i18n/index.ts';
import type {
  AppEnvironment,
  Session,
  SseBatchPatch,
  SseConnectionState,
} from '../types/api.ts';
import type { ToastAction, ToastItem } from '../components/ToastViewport.tsx';

export interface AppContextValue {
  // Routing
  route: ParsedRoute;
  navigate: (to: string, opts?: { replace?: boolean }) => void;

  // Auth & Modules
  authReady: boolean;
  session: Session | null;
  devicesEnabled: boolean;
  environment: AppEnvironment;
  isStaging: boolean;
  sessionExpiredNotice: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;

  // Alerts notifications
  openAlertsCount: number;
  notifyAlertAcked: (alertId: string) => void;

  // I18n
  lang: Language;
  setLang: (next: Language) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  tError: (err: unknown) => string;
  fmtDateTime: (iso: string | null | undefined) => string;
  fmtShortTime: (iso: string | null | undefined) => string;
  fmtShortDateTime: (iso: string | null | undefined) => string;
  fmtRelative: (iso: string | null | undefined) => string;

  // Theme
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setThemeMode: (next: ThemeMode) => void;

  // Toasts
  toasts: ToastItem[];
  pushToast: (opts: {
    kind: 'success' | 'error' | 'warning' | 'info';
    message: string;
    requestId?: string | null;
    role?: 'status' | 'alert';
    action?: ToastAction;
    durationMs?: number;
  }) => number;
  dismissToast: (id: number) => void;

  // SSE Realtime
  sseState: SseConnectionState;
  reconnectSse: () => void;
  subscribeSseBatch: (listener: (patch: SseBatchPatch) => void) => () => void;
  /** `poll`: no new connection, only the periodic refresh while the stream is down. */
  subscribeSseReconnect: (listener: (poll: boolean) => void) => () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  useState(() => {
    adoptInitialLocationIfNeeded();
    return true;
  });

  const [route, setRoute] = useState<ParsedRoute>(() =>
    parseHashRoute(typeof window !== 'undefined' ? window.location.hash : '#/overview'),
  );
  const routeRef = useRef(route);
  routeRef.current = route;

  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [environment, setEnvironment] = useState<AppEnvironment>(() =>
    getStoredEnvironment(),
  );
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);

  const [lang, setLangState] = useState<Language>(() => getInitialLanguage());
  const langRef = useRef(lang);
  langRef.current = lang;
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => getStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getStoredThemeMode(), getSystemPrefersDark()),
  );

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeqRef = useRef(1);

  const [openAlertsCount, setOpenAlertsCount] = useState(0);
  const openAlertsCountRef = useRef(0);
  openAlertsCountRef.current = openAlertsCount;
  const knownOpenAlertIdsRef = useRef<Set<string>>(new Set());
  const alertsSinceRef = useRef<AlertsSince | null>(null); // only while a list is on its way

  const [sseState, setSseState] = useState<SseConnectionState>('disconnected');
  const sseRef = useRef<SharedSse | null>(null);
  const batchListenersRef = useRef(new Set<(patch: SseBatchPatch) => void>());
  const reconnectListenersRef = useRef(new Set<(poll: boolean) => void>());

  const devicesEnabled = Boolean(session?.modules?.devices);
  const isStaging = environment === 'staging';

  const applySessionEnvironment = useCallback((nextSession: Session) => {
    const nextEnv = resolveEnvironment(nextSession.environment);
    persistEnvironment(nextEnv);
    setEnvironment(nextEnv);
  }, []);

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const clean = to.startsWith('#') ? to.slice(1) : to;
    const normalized = clean.startsWith('/') ? clean : `/${clean}`;
    const nextHash = `#${normalized}`;
    if (typeof window !== 'undefined') {
      if (opts?.replace) {
        window.history.replaceState(null, '', nextHash);
        setRoute(parseHashRoute(nextHash));
      } else if (window.location.hash !== nextHash) {
        window.location.hash = nextHash;
      } else {
        setRoute(parseHashRoute(nextHash));
      }
    }
  }, []);

  useEffect(() => {
    const syncRoute = () => {
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  const handleUnauthorized = useCallback(() => {
    sseRef.current?.stop();
    setSession(null);
    knownOpenAlertIdsRef.current = new Set();
    openAlertsCountRef.current = 0;
    setOpenAlertsCount(0);
    const current = routeRef.current;
    if (current.path !== '/login') {
      setSessionExpiredNotice(true);
      const nextParam = encodeURIComponent(sanitizeNextRoute(current.fullRoute));
      navigate(`/login?next=${nextParam}`, { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    apiClient.setUnauthorizedHandler(handleUnauthorized);
    return () => {
      apiClient.setUnauthorizedHandler(undefined);
    };
  }, [handleUnauthorized]);

  // Initial /auth/me check
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const me = await apiClient.getMe(true);
        if (cancelled) return;
        applySessionEnvironment(me);
        setSession(me);
        if (routeRef.current.path === '/login') {
          const next = sanitizeNextRoute(routeRef.current.query.get('next'));
          navigate(next, { replace: true });
        }
      } catch {
        if (cancelled) return;
        setSession(null);
        if (routeRef.current.path !== '/login') {
          const nextParam = encodeURIComponent(
            sanitizeNextRoute(routeRef.current.fullRoute),
          );
          navigate(`/login?next=${nextParam}`, { replace: true });
        }
      } finally {
        if (!cancelled) {
          setAuthReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate, applySessionEnvironment]);

  // Guard protected routes when unauthenticated after authReady
  useEffect(() => {
    if (!authReady) return;
    if (!session && route.path !== '/login') {
      const nextParam = encodeURIComponent(sanitizeNextRoute(route.fullRoute));
      navigate(`/login?next=${nextParam}`, { replace: true });
    } else if (session && route.path === '/login') {
      const next = sanitizeNextRoute(route.query.get('next'));
      navigate(next, { replace: true });
    }
  }, [authReady, session, route.path, route.fullRoute, route.query, navigate]);

  // Redirect device-module routes to Overview when Session.modules.devices === false
  useEffect(() => {
    if (!authReady || !session) return;
    if (!devicesEnabled) {
      const isDevRoute =
        route.path === '/devices' ||
        route.path.startsWith('/devices/') ||
        route.path === '/device-groups' ||
        route.path === '/enrollment-codes';
      if (isDevRoute) {
        navigate('/overview', { replace: true });
      }
    }
  }, [authReady, session, devicesEnabled, route.path, navigate]);

  // Toasts
  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (opts: {
      kind: 'success' | 'error' | 'warning' | 'info';
      message: string;
      requestId?: string | null;
      role?: 'status' | 'alert';
      action?: ToastAction;
      durationMs?: number;
    }) => {
      const id = toastSeqRef.current++;
      const { durationMs = 4500, ...item } = opts;
      setToasts((prev) => [...prev.slice(-3), { id, ...item }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((toastItem) => toastItem.id !== id));
      }, durationMs);
      return id;
    },
    [],
  );

  // What one person was told must not stay on screen for the next one.
  useEffect(() => () => setToasts([]), [session?.user.id]);

  const notifyAlertAcked = useCallback((alertId: string) => {
    alertsSinceRef.current?.open.set(alertId, false);
    if (knownOpenAlertIdsRef.current.has(alertId)) {
      knownOpenAlertIdsRef.current.delete(alertId);
      const next = Math.max(0, openAlertsCountRef.current - 1);
      openAlertsCountRef.current = next;
      setOpenAlertsCount(next);
    }
  }, []);

  // SSE lifecycle & live open alerts tracking tied to active session
  useEffect(() => {
    if (!session) {
      sseRef.current?.stop();
      sseRef.current = null;
      setSseState('disconnected');
      knownOpenAlertIdsRef.current = new Set();
      openAlertsCountRef.current = 0;
      setOpenAlertsCount(0);
      return;
    }

    let disposed = false;
    let alertsAc: AbortController | null = null;

    const syncOpenAlerts = () => {
      alertsAc?.abort();
      const ac = new AbortController();
      alertsAc = ac;
      const since: AlertsSince = { open: new Map(), gotTotal: false };
      alertsSinceRef.current = since;
      void apiClient
        .getAlerts({ state: 'OPEN', page: 1, page_size: 100 }, ac.signal)
        .then((res) => {
          if (disposed || ac.signal.aborted) return;
          const next = applyOpenAlertList(res, since, openAlertsCountRef.current);
          knownOpenAlertIdsRef.current = next.ids;
          openAlertsCountRef.current = next.count;
          setOpenAlertsCount(next.count);
        })
        .catch(() => {
          // Ignore aborts/401/transient errors; resynced on SSE reconnect
        })
        .finally(() => {
          if (alertsSinceRef.current === since) alertsSinceRef.current = null;
        });
    };

    syncOpenAlerts();

    const triggerActiveRefetch = (poll: boolean) => {
      syncOpenAlerts();
      for (const fn of reconnectListenersRef.current) {
        fn(poll);
      }
    };

    const client = new SharedSse(session.csrf_token, {
      url: '/api/v1/stream',
      headers: { 'X-CSRF-Token': session.csrf_token },
      throttleMs: 150,
      onStateChange: (nextState) => {
        setSseState(nextState);
      },
      onBatch: (patch) => {
        if (patch.alerts.size > 0 || patch.overview !== null) {
          const since = alertsSinceRef.current;
          if (since) {
            for (const a of patch.alerts.values()) since.open.set(a.id, a.state === 'OPEN');
            if (patch.overview !== null) since.gotTotal = true;
          }
          const reconciled = reconcileAlertBatch(
            knownOpenAlertIdsRef.current,
            openAlertsCountRef.current,
            patch,
          );
          knownOpenAlertIdsRef.current = reconciled.nextOpenIds;
          openAlertsCountRef.current = reconciled.nextCount;
          setOpenAlertsCount(reconciled.nextCount);

          for (const alert of reconciled.newlyOpened) {
            const curLang = langRef.current;
            const target =
              alert.device_name ||
              alert.device_id ||
              translate(curLang, 'alerts.hostTarget');
            const alertTypeLabel = translate(
              curLang,
              `alerts.type.${alert.type}` as TranslationKey,
            );
            const routeTarget = `/alerts?state=OPEN&highlight=${encodeURIComponent(alert.id)}`;
            let createdToastId = 0;
            createdToastId = pushToast({
              kind: alert.severity === 'critical' ? 'error' : 'warning',
              role: 'status',
              durationMs: 8000,
              message: translate(curLang, 'alerts.toastOpened', {
                type: alertTypeLabel,
                target,
              }),
              action: {
                label: translate(curLang, 'alerts.toastView'),
                href: `#${routeTarget}`,
                onClick: () => {
                  navigate(routeTarget);
                  if (createdToastId) dismissToast(createdToastId);
                },
              },
            });
          }
        }

        for (const fn of batchListenersRef.current) {
          fn(patch);
        }
      },
      onReconnected: () => triggerActiveRefetch(false),
      onFallbackPoll: () => triggerActiveRefetch(true),
      onUnauthorized: handleUnauthorized,
      onStreamError: () => {
        void apiClient
          .getMe(false)
          .then((fresh) => {
            applySessionEnvironment(fresh);
            setSession((prev) =>
              prev &&
              prev.user.role === fresh.user.role &&
              prev.csrf_token === fresh.csrf_token &&
              Boolean(prev.modules?.devices) === Boolean(fresh.modules?.devices) &&
              resolveEnvironment(prev.environment) === resolveEnvironment(fresh.environment)
                ? prev
                : fresh,
            );
          })
          .catch(() => {
            // 401 is handled by apiClient unauthorized hook
          });
      },
    });

    sseRef.current = client;
    client.start();

    return () => {
      disposed = true;
      alertsAc?.abort();
      client.stop();
      if (sseRef.current === client) {
        sseRef.current = null;
      }
    };
  }, [
    session?.user.id,
    session?.csrf_token,
    handleUnauthorized,
    applySessionEnvironment,
    pushToast,
    dismissToast,
    navigate,
  ]);

  // Language, Theme & Document Title effects
  const setLang = useCallback((next: Language) => {
    persistLanguage(next);
    setLangState(next);
  }, []);

  useEffect(() => {
    persistLanguage(lang);
  }, [lang]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = formatDocumentTitle(
        translate(lang, 'app.name'),
        environment,
        translate(lang, 'env.stagingBadge'),
      );
    }
  }, [lang, environment]);

  const setThemeMode = useCallback((next: ThemeMode) => {
    const resolved = applyThemeToDocument(next);
    setThemeModeState(next);
    setResolvedTheme(resolved);
  }, []);

  useEffect(() => {
    const resolved = applyThemeToDocument(themeMode);
    setResolvedTheme(resolved);

    if (themeMode !== 'system' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const nextResolved = applyThemeToDocument('system');
      setResolvedTheme(nextResolved);
    };
    mql.addEventListener('change', onChange);
    return () => {
      mql.removeEventListener('change', onChange);
    };
  }, [themeMode]);

  // Auth actions
  const login = useCallback(
    async (username: string, password: string) => {
      const nextSession = await apiClient.login(username, password);
      setSessionExpiredNotice(false);
      applySessionEnvironment(nextSession);
      setSession(nextSession);
      const rawNext = sanitizeNextRoute(routeRef.current.query.get('next'));
      const devEnabled = Boolean(nextSession.modules?.devices);
      const targetIsDevice =
        rawNext === '/devices' ||
        rawNext.startsWith('/devices?') ||
        rawNext.startsWith('/devices/') ||
        rawNext === '/device-groups' ||
        rawNext.startsWith('/device-groups?') ||
        rawNext === '/enrollment-codes' ||
        rawNext.startsWith('/enrollment-codes?');
      navigate(!devEnabled && targetIsDevice ? '/overview' : rawNext, {
        replace: true,
      });
    },
    [navigate, applySessionEnvironment],
  );

  const refreshSession = useCallback(async () => {
    const fresh = await apiClient.getMe(false);
    applySessionEnvironment(fresh);
    setSession(fresh);
  }, [applySessionEnvironment]);

  // I18n helpers
  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(lang, key, params),
    [lang],
  );

  const tError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError) {
        return translateErrorCode(lang, err.code);
      }
      return translateErrorCode(lang, 'UNKNOWN_ERROR');
    },
    [lang],
  );

  const logout = useCallback(async () => {
    try {
      await apiClient.logout();
    } catch (err) {
      // 401 means that the session is already over. Anything else: the server still has it, so stay signed in and say so.
      if (!(err instanceof ApiError && err.status === 401)) {
        pushToast({ kind: 'error', message: tError(err) });
        return;
      }
    }
    sseRef.current?.stop();
    setSession(null);
    setSessionExpiredNotice(false);
    knownOpenAlertIdsRef.current = new Set();
    openAlertsCountRef.current = 0;
    setOpenAlertsCount(0);
    navigate('/login', { replace: true });
  }, [navigate, pushToast, tError]);

  const fmtDateTime = useCallback(
    (iso: string | null | undefined) => formatDateTime(iso, lang),
    [lang],
  );
  const fmtShortTime = useCallback(
    (iso: string | null | undefined) => formatShortTime(iso, lang),
    [lang],
  );
  const fmtShortDateTime = useCallback(
    (iso: string | null | undefined) => formatShortDateTime(iso, lang),
    [lang],
  );
  const fmtRelative = useCallback(
    (iso: string | null | undefined) => formatRelativeTime(iso, lang),
    [lang],
  );

  const reconnectSse = useCallback(() => {
    sseRef.current?.reconnectNow();
  }, []);

  const subscribeSseBatch = useCallback(
    (listener: (patch: SseBatchPatch) => void) => {
      batchListenersRef.current.add(listener);
      return () => {
        batchListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const subscribeSseReconnect = useCallback((listener: (poll: boolean) => void) => {
    reconnectListenersRef.current.add(listener);
    return () => {
      reconnectListenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      route,
      navigate,
      authReady,
      session,
      devicesEnabled,
      environment,
      isStaging,
      sessionExpiredNotice,
      login,
      logout,
      refreshSession,
      openAlertsCount,
      notifyAlertAcked,
      lang,
      setLang,
      t,
      tError,
      fmtDateTime,
      fmtShortTime,
      fmtShortDateTime,
      fmtRelative,
      themeMode,
      resolvedTheme,
      setThemeMode,
      toasts,
      pushToast,
      dismissToast,
      sseState,
      reconnectSse,
      subscribeSseBatch,
      subscribeSseReconnect,
    }),
    [
      route,
      navigate,
      authReady,
      session,
      devicesEnabled,
      environment,
      isStaging,
      sessionExpiredNotice,
      login,
      logout,
      refreshSession,
      openAlertsCount,
      notifyAlertAcked,
      lang,
      setLang,
      t,
      tError,
      fmtDateTime,
      fmtShortTime,
      fmtShortDateTime,
      fmtRelative,
      themeMode,
      resolvedTheme,
      setThemeMode,
      toasts,
      pushToast,
      dismissToast,
      sseState,
      reconnectSse,
      subscribeSseBatch,
      subscribeSseReconnect,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
