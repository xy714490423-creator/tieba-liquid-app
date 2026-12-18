import {
  markAndCheckDuplicateTiebaRoute,
  resolveIncomingTiebaTarget,
} from '@/services/deepLinkState';

const INTERNAL_ROUTE_PREFIXES = [
  '/(tabs)',
  '/thread/',
  '/bar/',
  '/topic/',
  '/user/',
  '/compose',
  '/keywords',
  '/web-view',
  '/login',
];

export async function redirectSystemPath({
  path,
}: {
  path: string;
  initial: boolean;
}): Promise<string> {
  try {
    const raw = (path || '').trim();
    if (!raw || raw === '/') return '/';

    if (INTERNAL_ROUTE_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
      markAndCheckDuplicateTiebaRoute(raw);
      return raw;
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
