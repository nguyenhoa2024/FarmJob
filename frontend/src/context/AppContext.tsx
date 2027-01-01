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
  Session,
  SseBatchPatch,
  SseConnectionState,
} from '../types/api.ts';
import type { ToastItem } from '../components/ToastViewport.tsx';

export interface AppContextValue {
  // Routing
  route: ParsedRoute;
  navigate: (to: string, opts?: { replace?: boolean }) => void;

  // Auth & Modules
  authReady: boolean;
  session: Session | null;
  devicesEnabled: boolean;
  sessionExpiredNotice: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;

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
    kind: 'success' | 'error' | 'info';
    message: string;
    requestId?: string | null;
  }) => void;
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
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);

  const [lang, setLangState] = useState<Language>(() => getInitialLanguage());
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => getStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getStoredThemeMode(), getSystemPrefersDark()),
  );

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeqRef = useRef(1);

  const [sseState, setSseState] = useState<SseConnectionState>('disconnected');
  const sseRef = useRef<SharedSse | null>(null);
  const batchListenersRef = useRef(new Set<(patch: SseBatchPatch) => void>());
  const reconnectListenersRef = useRef(new Set<(poll: boolean) => void>());

  const devicesEnabled = Boolean(session?.modules?.devices);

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
  }, [navigate]);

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
        route.path === '/enrollment-codes';
      if (isDevRoute) {
        navigate('/overview', { replace: true });
      }
    }
  }, [authReady, session, devicesEnabled, route.path, navigate]);

  // SSE lifecycle tied to active session
  useEffect(() => {
    if (!session) {
      sseRef.current?.stop();
      sseRef.current = null;
      setSseState('disconnected');
      return;
    }

    const triggerActiveRefetch = (poll: boolean) => {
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
            setSession((prev) =>
              prev &&
              prev.user.role === fresh.user.role &&
              prev.csrf_token === fresh.csrf_token &&
              Boolean(prev.modules?.devices) === Boolean(fresh.modules?.devices)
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
      client.stop();
      if (sseRef.current === client) {
        sseRef.current = null;
      }
    };
  }, [session?.user.id, session?.csrf_token, handleUnauthorized]);

  // Language & Theme effects
  const setLang = useCallback((next: Language) => {
    persistLanguage(next);
    setLangState(next);
  }, []);

  useEffect(() => {
    persistLanguage(lang);
  }, [lang]);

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

  // Toasts
  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (opts: {
      kind: 'success' | 'error' | 'info';
      message: string;
      requestId?: string | null;
    }) => {
      const id = toastSeqRef.current++;
      setToasts((prev) => [...prev.slice(-3), { id, ...opts }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4500);
    },
    [],
  );

  // Auth actions
  const login = useCallback(
    async (username: string, password: string) => {
      const nextSession = await apiClient.login(username, password);
      setSessionExpiredNotice(false);
      setSession(nextSession);
      const rawNext = sanitizeNextRoute(routeRef.current.query.get('next'));
      const devEnabled = Boolean(nextSession.modules?.devices);
      const targetIsDevice =
        rawNext === '/devices' ||
        rawNext.startsWith('/devices?') ||
        rawNext.startsWith('/devices/') ||
        rawNext === '/enrollment-codes' ||
        rawNext.startsWith('/enrollment-codes?');
      navigate(!devEnabled && targetIsDevice ? '/overview' : rawNext, {
        replace: true,
      });
    },
    [navigate],
  );

  const refreshSession = useCallback(async () => {
    const fresh = await apiClient.getMe(false);
    setSession(fresh);
  }, []);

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
      sessionExpiredNotice,
      login,
      logout,
      refreshSession,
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
      sessionExpiredNotice,
      login,
      logout,
      refreshSession,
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
