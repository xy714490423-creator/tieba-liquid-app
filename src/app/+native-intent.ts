import {
  markAndCheckDuplicateTiebaRoute,
  resolveIncomingTiebaTarget,
  sanitizeExternalDeepLinkRoute,
} from '@/services/deepLinkState';

export async function redirectSystemPath({
  path,
}: {
  path: string;
  initial: boolean;
}): Promise<string> {
  try {
    const raw = (path || '').trim();
    if (!raw || raw === '/') return '/';

    // Allow only strictly validated, normalized external routes (/thread/^\d+$/, /bar/..., /topic/...)
    const safeDirectRoute = sanitizeExternalDeepLinkRoute(raw);
    if (safeDirectRoute) {
      markAndCheckDuplicateTiebaRoute(safeDirectRoute);
      return safeDirectRoute;
    }

    const resolved = await resolveIncomingTiebaTarget(raw);
    if (resolved) {
      markAndCheckDuplicateTiebaRoute(resolved.route);
      return resolved.route;
    }

    return '/';
  } catch {
    return '/';
  }
}
