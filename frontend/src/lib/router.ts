export interface ParsedRoute {
  path: string;
  segments: string[];
  query: URLSearchParams;
  fullRoute: string;
}

export function normalizeRouteString(raw: string): string {
  let cleaned = raw.trim();
  if (cleaned.startsWith('#')) {
    cleaned = cleaned.slice(1);
  }
  if (!cleaned || cleaned === '/') {
    return '/overview';
  }
  if (!cleaned.startsWith('/')) {
    cleaned = `/${cleaned}`;
  }
  return cleaned;
}

export function parseHashRoute(hashOrRoute: string): ParsedRoute {
  const fullRoute = normalizeRouteString(hashOrRoute);
  const qIndex = fullRoute.indexOf('?');
  const rawPath = qIndex >= 0 ? fullRoute.slice(0, qIndex) : fullRoute;
  const rawQuery = qIndex >= 0 ? fullRoute.slice(qIndex + 1) : '';
  const trimmedPath =
    rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  const segments = trimmedPath.split('/').filter(Boolean);
  return {
    path: trimmedPath || '/overview',
    segments,
    query: new URLSearchParams(rawQuery),
    fullRoute: rawQuery ? `${trimmedPath || '/overview'}?${rawQuery}` : trimmedPath || '/overview',
  };
}

export function buildRoute(
  path: string,
  params?: Record<string, string | number | boolean | null | undefined>,
): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (!params) return cleanPath;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `${cleanPath}?${qs}` : cleanPath;
}

export function sanitizeNextRoute(next: string | null | undefined): string {
  if (!next) return '/overview';
  const trimmed = next.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/overview';
  }
  if (trimmed === '/login' || trimmed.startsWith('/login?')) {
    return '/overview';
  }
  return trimmed;
}

export function adoptInitialLocationIfNeeded(): void {
  if (typeof window === 'undefined') return;
  const { pathname, search, hash } = window.location;
  if (!hash && pathname && pathname !== '/' && !pathname.startsWith('/api')) {
    window.history.replaceState(null, '', `/#${pathname}${search}`);
  }
}
