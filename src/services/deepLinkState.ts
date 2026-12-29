import {
  buildTiebaRouteFromLink,
  extractTiebaShortRedirectUrl,
  parseTiebaInternalLink,
  type TiebaInternalLink,
} from '@/services/tiebaHelpers';
import { resolveRedirectUrlNative } from '../../modules/tieba-cookie-bridge';

const DEFAULT_DEDUP_WINDOW_MS = 3500;
const recentHandledRoutes = new Map<string, number>();
const inFlightResolutions = new Map<
  string,
  Promise<{ target: TiebaInternalLink; route: string } | null>
>();

function safeDecodeSegment(raw: string): string {
  let current = raw;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

/**
 * Strictly validates and canonicalizes external DeepLink routes.
 * Only `/thread/^\d+$/`, `/bar/<kw>`, and `/topic/<id>` are permitted after
 * path-traversal normalization (no `..`, no `/web-view`, `/compose`, `/login`, `/keywords`, etc.).
 */
export function sanitizeExternalDeepLinkRoute(rawPath: string): string | null {
  const trimmed = (rawPath || '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F\\]/.test(trimmed)) {
    return null;
  }

  // Strip fragment and separate pathname & query
  const hashIdx = trimmed.indexOf('#');
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const qIdx = withoutHash.indexOf('?');
  const rawPathname = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
  const rawQuery = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '';

  // Reject protocol-relative paths, raw traversal tokens, or encoded slashes/backslashes/dots
  if (!rawPathname.startsWith('/') || rawPathname.startsWith('//')) {
    return null;
  }
  if (/(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c/i.test(rawPathname)) {
    return null;
  }

  const segments = rawPathname.split('/').filter(Boolean);
  if (segments.length !== 2) {
    return null;
  }

  const [kind, rawParam] = segments;
  if (!rawParam) return null;

  // Reject traversal or separator characters after decoding
  const decodedParam = safeDecodeSegment(rawParam);
  if (
    !decodedParam.trim() ||
    decodedParam === '.' ||
    decodedParam === '..' ||
    decodedParam.includes('..') ||
    decodedParam.includes('/') ||
    decodedParam.includes('\\') ||
    /%2e|%2f|%5c/i.test(decodedParam) ||
    /[\u0000-\u001F\u007F]/.test(decodedParam)
  ) {
    return null;
  }

  const searchParams = new URLSearchParams(rawQuery);

  if (kind === 'thread') {
    if (!/^\d{1,20}$/.test(decodedParam)) {
      return null;
    }
    const pageRaw = searchParams.get('page');
    const pageNum = pageRaw && /^\d{1,6}$/.test(pageRaw) ? Number(pageRaw) : 1;
    return pageNum > 1 ? `/thread/${decodedParam}?page=${pageNum}` : `/thread/${decodedParam}`;
  }

  if (kind === 'bar') {
    const kw = decodedParam.trim();
    if (!kw || kw.length > 100) return null;
    return `/bar/${encodeURIComponent(kw)}`;
  }

  if (kind === 'topic') {
    const topicId = decodedParam.trim();
    if (!topicId || topicId.length > 120) return null;
    const rawName = (searchParams.get('name') || '').trim();
    const safeName =
      rawName && !/[\u0000-\u001F\u007F]/.test(rawName) ? rawName.slice(0, 120) : '';
    return safeName
      ? `/topic/${encodeURIComponent(topicId)}?name=${encodeURIComponent(safeName)}`
      : `/topic/${encodeURIComponent(topicId)}`;
  }

  return null;
}

function canonicalizeRouteKey(route: string): string {
  return sanitizeExternalDeepLinkRoute(route) || route.trim();
}

export function markAndCheckDuplicateTiebaRoute(
  route: string,
  windowMs = DEFAULT_DEDUP_WINDOW_MS
): boolean {
  const key = canonicalizeRouteKey(route);
  if (!key) return true;

  const now = Date.now();
  const pruneBefore = now - Math.max(windowMs * 2, 10000);
  for (const [entryKey, ts] of recentHandledRoutes.entries()) {
    if (ts < pruneBefore) {
      recentHandledRoutes.delete(entryKey);
    }
  }

  const prevTs = recentHandledRoutes.get(key);
  if (prevTs !== undefined && now - prevTs < windowMs) {
    return true;
  }
  recentHandledRoutes.set(key, now);
  return false;
}

export async function resolveIncomingTiebaTarget(
  rawInput: string
): Promise<{ target: TiebaInternalLink; route: string } | null> {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const existing = inFlightResolutions.get(trimmed);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    const direct = parseTiebaInternalLink(trimmed);
    if (direct) {
      const safeRoute = sanitizeExternalDeepLinkRoute(buildTiebaRouteFromLink(direct));
      return safeRoute ? { target: direct, route: safeRoute } : null;
    }

    const shortUrl = extractTiebaShortRedirectUrl(trimmed);
    if (shortUrl) {
      const resolvedUrl = await resolveRedirectUrlNative(shortUrl);
      if (resolvedUrl && resolvedUrl !== shortUrl) {
        const fromRedirect = parseTiebaInternalLink(resolvedUrl);
        if (fromRedirect) {
          const safeRoute = sanitizeExternalDeepLinkRoute(
            buildTiebaRouteFromLink(fromRedirect)
          );
          return safeRoute ? { target: fromRedirect, route: safeRoute } : null;
        }
      }
    }

    return null;
  })();

  inFlightResolutions.set(trimmed, task);
  try {
    return await task;
  } finally {
    if (inFlightResolutions.get(trimmed) === task) {
      inFlightResolutions.delete(trimmed);
    }
  }
}
