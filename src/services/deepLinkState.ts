import {
  buildTiebaRouteFromLink,
  extractTiebaShortRedirectUrl,
  parseTiebaInternalLink,
  type TiebaInternalLink,
} from '@/services/tiebaHelpers';
import { resolveRedirectUrlNative } from '../../modules/tieba-cookie-bridge';

let lastHandledRoute = '';
let lastHandledAt = 0;

export function markAndCheckDuplicateTiebaRoute(route: string, windowMs = 2600): boolean {
  const now = Date.now();
  if (route === lastHandledRoute && now - lastHandledAt < windowMs) {
    return true;
  }
  lastHandledRoute = route;
  lastHandledAt = now;
  return false;
}

export async function resolveIncomingTiebaTarget(
  rawInput: string
): Promise<{ target: TiebaInternalLink; route: string } | null> {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const direct = parseTiebaInternalLink(trimmed);
  if (direct) {
    return { target: direct, route: buildTiebaRouteFromLink(direct) };
  }

  const shortUrl = extractTiebaShortRedirectUrl(trimmed);
  if (shortUrl) {
    const resolvedUrl = await resolveRedirectUrlNative(shortUrl);
    if (resolvedUrl && resolvedUrl !== shortUrl) {
      const fromRedirect = parseTiebaInternalLink(resolvedUrl);
      if (fromRedirect) {
        return { target: fromRedirect, route: buildTiebaRouteFromLink(fromRedirect) };
      }
    }
  }

  return null;
}
