import type { PrevPageLanding } from '../types/tieba';

export function getBjtDayKey(nowMs = Date.now()): string {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const d = new Date(safeMs + 8 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatTiebaTime(unixSec: number, nowMs = Date.now()): string {
  if (!unixSec || !Number.isFinite(unixSec) || unixSec <= 0) return '';
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const normalizedSec = unixSec >= 1e11 ? Math.floor(unixSec / 1000) : Math.floor(unixSec);
  const diffSec = Math.floor(safeNowMs / 1000) - normalizedSec;
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}天前`;
  const d = new Date(normalizedSec * 1000);
  const y = d.getFullYear();
  const nowY = new Date(safeNowMs).getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return y === nowY ? `${mm}-${dd} ${hh}:${mi}` : `${y}-${mm}-${dd}`;
}

export function formatCount(num?: number): string {
  if (!num || !Number.isFinite(num)) return '0';
  if (num >= 100000000) return `${(num / 100000000).toFixed(1)}亿`;
  if (num >= 10000) return `${(num / 10000).toFixed(1)}万`;
  return String(num);
}

export function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function resolvePortraitUrl(portrait?: string): string | undefined {
  if (!portrait) return undefined;
  const clean = portrait.trim();
  if (!clean) return undefined;
  if (clean.startsWith('//')) return `https:${clean}`;
  if (/^http:\/\//i.test(clean)) return clean.replace(/^http:\/\//i, 'https://');
  if (/^https:\/\//i.test(clean)) return clean.replace(/^https:\/\//i, 'https://');
  return `https://gss0.bdstatic.com/6LZ1dD3d1sgCo2Kml5_Y_D3/sys/portrait/item/${clean}`;
}

export function resolveTiebaEmojiUrl(name?: string): string | undefined {
  if (!name) return undefined;
  const clean = name.trim().toLowerCase();
  if (!clean) return undefined;
  if (clean === 'image_emoticon') {
    return 'https://gsp0.baidu.com/5aAHeD3nKhI2p27j8IqW0jdnxx1xbK/tb/editor/images/client/image_emoticon1.png';
  }
  if (/^image_emoticon\d+$/.test(clean)) {
    return `https://gsp0.baidu.com/5aAHeD3nKhI2p27j8IqW0jdnxx1xbK/tb/editor/images/client/${clean}.png`;
  }
  return undefined;
}

export function upgradeHttps(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'https://');
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, 'https://');
  return trimmed;
}

function safeDecodeCookieValue(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function isValidCookieToken(val: string): boolean {
  if (!val) return false;
  // Strictly printable ASCII excluding whitespace, control chars, semicolons, and non-ASCII
  return /^[\x21-\x3a\x3c-\x7e]+$/.test(val);
}

export function parseBaiduCookie(raw: string): { bduss: string; stoken?: string } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const bdussMatch = cleaned.match(/(?:^|[;\r\n\s])BDUSS=([^\s;]+)/i);
  const stokenMatch = cleaned.match(/(?:^|[;\r\n\s])STOKEN=([^\s;]+)/i);
  if (bdussMatch?.[1]) {
    const bduss = safeDecodeCookieValue(bdussMatch[1]);
    if (!isValidCookieToken(bduss)) return null;
    if (stokenMatch?.[1]) {
      const stoken = safeDecodeCookieValue(stokenMatch[1]);
      if (!isValidCookieToken(stoken)) return null;
      return { bduss, stoken };
    }
    return { bduss, stoken: undefined };
  }
  // Allow pasting raw BDUSS token directly if no key=val format and token is strictly safe ASCII
  if (!cleaned.includes('=') && cleaned.length >= 40 && isValidCookieToken(cleaned)) {
    return { bduss: cleaned };
  }
  return null;
}

export function extractTidFromInput(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const parsed = parseTiebaInternalLink(t);
  if (parsed?.kind === 'thread') return parsed.tid;
  if (/^\d{6,15}$/.test(t)) return t;
  return null;
}

export type TiebaInternalLink =
  | { kind: 'thread'; tid: string; page?: number }
  | { kind: 'bar'; kw: string }
  | { kind: 'topic'; topicId: string; topicName: string };

function safeDecode(val: string): string {
  let cur = val;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(cur);
      if (next === cur) break;
      cur = next;
    } catch {
      break;
    }
  }
  return cur;
}

function isAllowedTiebaHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h.startsWith('.') || h.includes('..')) return false;
  return (
    h === 'tieba.baidu.com' ||
    h.endsWith('.tieba.baidu.com') ||
    h === 'tiebac.baidu.com' ||
    h === 'wapp.baidu.com' ||
    h === 'jump2.bdimg.com'
  );
}

function isBaiduDomainHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h.startsWith('.') || h.includes('..')) return false;
  return isAllowedTiebaHost(h) || h === 'baidu.com' || h.endsWith('.baidu.com');
}

function parseOptionalPositivePage(raw?: string | number | null): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
}

/**
 * Extracts a Baidu / Tieba short redirect URL (e.g. https://mr.baidu.com/r/xxxx)
 * from mixed WeChat/QQ share text when the URL requires HTTP 301/302 resolution to reveal tid.
 * Strictly validates protocol, hostname whitelist, absence of userinfo/custom ports to prevent SSRF.
 */
export function extractTiebaShortRedirectUrl(rawInput?: string): string | null {
  if (!rawInput) return null;
  const matches = rawInput.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'*+,;=%]+/gi);
  if (!matches) return null;
  for (const candidate of matches) {
    const cleaned = candidate.replace(/[,.!?;:)]+$/, '');
    if (!cleaned || /\\/.test(cleaned)) continue;
    if (parseTiebaInternalLink(cleaned)) continue;
    let parsed: URL;
    try {
      parsed = new URL(cleaned);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    if (parsed.username || parsed.password || parsed.port) continue;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    const pathLower = parsed.pathname.toLowerCase();
    const isShortRedirect =
      ((host === 'mr.baidu.com' || host === 'mbd.baidu.com') && parsed.pathname.length > 1) ||
      (host === 'tieba.baidu.com' && pathLower.startsWith('/mo/q/'));
    if (isShortRedirect) {
      return parsed.href;
    }
  }
  return null;
}

export function buildTiebaRouteFromLink(target: TiebaInternalLink): string {
  if (target.kind === 'thread') {
    return target.page && target.page > 1
      ? `/thread/${target.tid}?page=${target.page}`
      : `/thread/${target.tid}`;
  }
  if (target.kind === 'bar') {
    return `/bar/${encodeURIComponent(target.kw)}`;
  }
  return `/topic/${encodeURIComponent(target.topicId)}?name=${encodeURIComponent(target.topicName)}`;
}

function parseSingleTiebaUrl(rawUrl: string, depth: number): TiebaInternalLink | null {
  const url = rawUrl.trim();
  if (!url) return null;

  // Handle our own app scheme: tiebaliquidapp://thread/123456 or tiebaliquidapp://bar/xxx
  const selfThread = url.match(/^tiebaliquidapp:\/\/thread\/(\d{6,15})/i);
  if (selfThread?.[1]) {
    const pnM = url.match(/[?&](?:page|pn)=(\d+)/i);
    return {
      kind: 'thread',
      tid: selfThread[1],
      page: parseOptionalPositivePage(pnM?.[1]),
    };
  }
  const selfBar = url.match(/^tiebaliquidapp:\/\/bar\/([^/?#]+)/i);
  if (selfBar?.[1]) {
    const kw = safeDecode(selfBar[1]).trim();
    if (kw) return { kind: 'bar', kw };
  }

  // 0. Official Baidu Tieba wakeup URI schemes:
  //    com.baidu.tieba://unidispatch/pb?tid=9123456789 or params=%7B%22tid%22%3A%229123456789%22%2C%22pn%22%3A2%7D
  //    com.baidu.tieba://unidispatch/frs?kw=%E5%AD%99%E7%AC%91%E5%B7%9D
  //    tieba://pb/9123456789 | tbpb://tieba.baidu.com/tid=9123456789 | tbfrs://...
  if (/^(?:com\.baidu\.tieba|tieba|tbpb|tbfrs):\/\//i.test(url)) {
    const decodedWhole = safeDecode(url);

    // Parse embedded JSON params={"tid":...,"pn":2,"kw":...} when present
    let jsonParams: Record<string, unknown> | null = null;
    const rawParamsMatch = url.match(/[?&]params=([^&#]+)/i);
    if (rawParamsMatch?.[1]) {
      let candidate = rawParamsMatch[1];
      for (let i = 0; i < 3; i++) {
        try {
          const parsedJson: unknown = JSON.parse(candidate);
          if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
            jsonParams = parsedJson as Record<string, unknown>;
            break;
          }
        } catch {
          // Try decoding one URL-encoded layer at a time
        }
        try {
          const next = decodeURIComponent(candidate.replace(/\+/g, ' '));
          if (next === candidate) break;
          candidate = next;
        } catch {
          break;
        }
      }
    }

    const jsonTidRaw = jsonParams
      ? String(jsonParams.tid ?? jsonParams.kz ?? jsonParams.thread_id ?? '').trim()
      : '';
    const jsonTid = /^\d{6,15}$/.test(jsonTidRaw) ? jsonTidRaw : undefined;

    const directSchemeTid =
      jsonTid ||
      url.match(/[?&/](?:tid|kz|thread_id)=(\d{6,15})(?:$|[&#/?])/i)?.[1] ||
      decodedWhole.match(/(?:[?&/]|["'])(?:tid|kz|thread_id)(?:["']\s*:\s*["']?|=)(\d{6,15})/i)?.[1] ||
      decodedWhole.match(/(?:\/pb\/|\/p\/)(\d{6,15})(?:$|[&#/?])/i)?.[1];
    if (directSchemeTid) {
      const jsonPn = jsonParams ? parseOptionalPositivePage(jsonParams.pn as string | number | undefined) ?? parseOptionalPositivePage(jsonParams.page as string | number | undefined) : undefined;
      const pnMatch =
        decodedWhole.match(/[?&](?:pn|page)=(\d+)/i)?.[1] ||
        decodedWhole.match(/["'](?:pn|page)["']\s*:\s*["']?(\d+)["']?/i)?.[1];
      return {
        kind: 'thread',
        tid: directSchemeTid,
        page: jsonPn ?? parseOptionalPositivePage(pnMatch),
      };
    }

    const jsonKwRaw = jsonParams
      ? [jsonParams.kw, jsonParams.fname, jsonParams.word, jsonParams.forum_name]
          .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
          .find(Boolean) || ''
      : '';
    if (jsonKwRaw) {
      return { kind: 'bar', kw: jsonKwRaw };
    }

    const rawQueryKw = url.match(/[?&/](?:kw|fname|word|forum_name)=([^&#]+)/i)?.[1];
    if (rawQueryKw) {
      const kw = safeDecode(rawQueryKw.replace(/\+/g, ' ')).trim();
      if (kw) return { kind: 'bar', kw };
    }

    const decodedJsonKw = decodedWhole
      .match(/["'](?:kw|fname|word|forum_name)["']\s*:\s*["']([^"']+)["']/i)?.[1]
      ?.trim();
    if (decodedJsonKw) {
      return { kind: 'bar', kw: decodedJsonKw };
    }
    return null;
  }

  // Relative /p/<tid> path (no host)
  if (/^\/p\/\d{6,15}(?:$|[/?#])/i.test(url)) {
    const relMatch = url.match(/^\/p\/(\d{6,15})/i);
    if (relMatch?.[1]) {
      const pnM = url.match(/[?&](?:pn|page)=(\d+)/i);
      return {
        kind: 'thread',
        tid: relMatch[1],
        page: parseOptionalPositivePage(pnM?.[1]),
      };
    }
  }

  // Strictly parse HTTP/HTTPS URLs with `new URL()` and verify hostname boundaries
  if (!/^https?:\/\//i.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');

  // Unwrap Baidu checkurl / safecheck redirect wrappers ONLY under Baidu domains, with max recursion depth 3
  if (
    depth < 3 &&
    isBaiduDomainHost(host) &&
    /(?:checkurl|safecheck|mo\/q\/checkurl)/i.test(parsed.pathname)
  ) {
    const nested =
      parsed.searchParams.get('url') ||
      parsed.searchParams.get('target') ||
      parsed.searchParams.get('u');
    if (nested) {
      const allowedSchemeRe =
        /^(?:https?|com\.baidu\.tieba|tiebaliquidapp|tieba|tbpb|tbfrs):\/\//i;
      let decoded = nested.trim();
      for (let i = 0; i < 2 && !allowedSchemeRe.test(decoded); i++) {
        try {
          const next = decodeURIComponent(decoded).trim();
          if (next === decoded) break;
          decoded = next;
        } catch {
          break;
        }
      }
      if (allowedSchemeRe.test(decoded)) {
        return parseSingleTiebaUrl(decoded, depth + 1);
      }
    }
  }

  if (!isAllowedTiebaHost(host)) return null;

  const pageFromQuery = parseOptionalPositivePage(
    parsed.searchParams.get('pn') || parsed.searchParams.get('page')
  );

  // 1. Thread URL: /p/12345678
  const pMatch = parsed.pathname.match(/(?:^|\/)p\/(\d{6,15})(?:\/|$)/i);
  if (pMatch?.[1]) {
    return {
      kind: 'thread',
      tid: pMatch[1],
      page: pageFromQuery,
    };
  }

  // Thread query: ?kz= / ?tid= / ?z=
  const kzRaw = (
    parsed.searchParams.get('kz') ||
    parsed.searchParams.get('tid') ||
    parsed.searchParams.get('z') ||
    ''
  ).trim();
  if (/^\d{6,15}$/.test(kzRaw)) {
    return {
      kind: 'thread',
      tid: kzRaw,
      page: pageFromQuery,
    };
  }

  // 2. Hot topic link
  if (/\/hottopic\/browse\/hottopic/i.test(parsed.pathname)) {
    const topicId = safeDecode(parsed.searchParams.get('topic_id') || '').trim();
    const topicName = safeDecode(parsed.searchParams.get('topic_name') || '').trim();
    if (topicId || topicName) {
      return { kind: 'topic', topicId: topicId || topicName, topicName: topicName || topicId };
    }
  }

  // 3. Bar / Forum link: /f?kw=xxx or ?fname=xxx or ?word=xxx
  const kwRaw =
    parsed.searchParams.get('kw') ||
    parsed.searchParams.get('fname') ||
    parsed.searchParams.get('word');
  if (kwRaw) {
    const kw = safeDecode(kwRaw).trim();
    if (kw) return { kind: 'bar', kw };
  }

  return null;
}

/**
 * Parse internal Tieba links, official Baidu Tieba wakeup schemes (com.baidu.tieba://, tieba://, tbpb://, tbfrs://),
 * mobile share pages (c.tieba.baidu.com, jump2.bdimg.com, wapp.baidu.com), and mixed WeChat/QQ share copy-text
 * so shared links open directly inside our app instead of redirecting to Baidu's APK download page.
 */
export function parseTiebaInternalLink(rawUrl?: string): TiebaInternalLink | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Direct parse when input is a single URL or relative path without whitespace
  if (!/\s/.test(trimmed)) {
    const direct = parseSingleTiebaUrl(trimmed, 0);
    if (direct) return direct;
  }

  // Mixed text with one or multiple embedded URLs: scan ALL candidate URLs in order
  const candidates = trimmed.match(
    /(?:com\.baidu\.tieba|tiebaliquidapp|tieba|tbpb|tbfrs|https?):\/\/[^\s"'<>【】（）()，。！？、；：《》“”‘’]+/gi
  );
  if (candidates) {
    for (const rawCandidate of candidates) {
      const cleaned = rawCandidate.replace(/[，。！？、；：,.!?;:）)]+$/, '');
      const parsed = parseSingleTiebaUrl(cleaned, 0);
      if (parsed) return parsed;
    }
  }

  return null;
}

export function resolveSwipePageTarget(
  dx: number,
  vx: number,
  currentPage: number,
  totalPages: number
): number | null {
  const isSwipeNext = dx <= -56 || (dx <= -28 && vx <= -0.35);
  const isSwipePrev = dx >= 56 || (dx >= 28 && vx >= 0.35);
  if (isSwipeNext && currentPage < totalPages) return currentPage + 1;
  if (isSwipePrev && currentPage > 1) return currentPage - 1;
  return null;
}

export function resolveCyclicSwipeIndex(
  dx: number,
  vx: number,
  currentIndex: number,
  count: number
): { nextIndex: number; direction: 1 | -1 } | null {
  if (count <= 1) return null;
  const safeCur = ((currentIndex % count) + count) % count;
  const isSwipeNext = dx <= -52 || (dx <= -26 && vx <= -0.32);
  const isSwipePrev = dx >= 52 || (dx >= 26 && vx >= 0.32);
  if (isSwipeNext) return { nextIndex: (safeCur + 1) % count, direction: 1 };
  if (isSwipePrev) return { nextIndex: (safeCur - 1 + count) % count, direction: -1 };
  return null;
}

export function computeDialedPage(rawDigits: string, currentPage: number, totalPages: number): number {
  const safeTotal = Math.max(1, totalPages || 1);
  const cleaned = rawDigits.replace(/\D/g, '');
  if (!cleaned) return Math.max(1, Math.min(safeTotal, currentPage || 1));
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(safeTotal, Math.floor(n));
}

export function isThreadScrollAtBottom(
  offsetY: number,
  layoutHeight: number,
  contentHeight: number,
  threshold = 56
): boolean {
  if (layoutHeight <= 0 || contentHeight <= 0) return false;
  if (contentHeight <= layoutHeight + 28) return true;
  return offsetY + layoutHeight >= contentHeight - threshold;
}

export interface VerticalPullEvaluation {
  mode: 'next' | 'prev' | 'refresh' | 'first_boundary';
  ready: boolean;
  targetPage: number | null;
  landing?: PrevPageLanding;
}

export function evaluateVerticalPull(opts: {
  edge: 'top' | 'bottom';
  pullDistance: number;
  startedAtEdge: boolean;
  currentPage: number;
  totalPages: number;
  prevPageLanding?: PrevPageLanding;
}): VerticalPullEvaluation {
  const safeTotal = Math.max(1, opts.totalPages || 1);
  const safePage = Math.max(1, Math.min(safeTotal, opts.currentPage || 1));
  const threshold = opts.startedAtEdge ? 64 : 86;
  const ready = opts.pullDistance >= threshold;

  if (opts.edge === 'bottom') {
    if (safePage < safeTotal) {
      return { mode: 'next', ready, targetPage: safePage + 1 };
    }
    return { mode: 'refresh', ready, targetPage: safePage };
  }

  if (safePage > 1) {
    return {
      mode: 'prev',
      ready,
      targetPage: safePage - 1,
      landing: opts.prevPageLanding === 'top' ? 'top' : 'bottom',
    };
  }
  return { mode: 'first_boundary', ready: false, targetPage: null };
}

export function matchesBlockedKeyword(text: string, blockedKeywords: string[]): boolean {
  if (!blockedKeywords.length || !text) return false;
  const lower = text.toLowerCase();
  return blockedKeywords.some((kw) => {
    const k = kw.trim().toLowerCase();
    return k.length > 0 && lower.includes(k);
  });
}

function toPositivePicDimension(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.round(n));
}

export function formatTiebaPicTag(picId: string, width = 800, height = 600): string {
  const cleanId = String(picId || '')
    .trim()
    .replace(/[\s,()#]+/g, '');
  if (!cleanId) return '';
  const w = toPositivePicDimension(width, 800);
  const h = toPositivePicDimension(height, 600);
  return `#(pic,${cleanId},${w},${h})`;
}

export function appendTiebaPicturesToContent(
  content: string,
  pics: Array<{ picId: string; width: number; height: number }>
): string {
  const trimmed = content.trim();
  if (!pics.length) return trimmed;
  const picTags = pics
    .map((p) => formatTiebaPicTag(p.picId, p.width, p.height))
    .filter(Boolean)
    .join('\n');
  if (!picTags) return trimmed;
  return trimmed ? `${trimmed}\n${picTags}` : picTags;
}

export function buildTiebaReportUrl(params: {
  tid: string;
  pid?: string;
  spid?: string;
  fid?: string;
}): string {
  const q = new URLSearchParams();
  if (params.tid) q.set('tid', params.tid);
  if (params.pid) q.set('pid', params.pid);
  if (params.spid) q.set('cid', params.spid);
  if (params.fid) q.set('fid', params.fid);
  return `https://tieba.baidu.com/mo/q/complaint?${q.toString()}`;
}

export function resolveBarFilterVisibility(params: {
  currentVisible: boolean;
  y: number;
  dy: number;
  contentHeight: number;
  layoutHeight: number;
}): boolean {
  if (params.contentHeight <= params.layoutHeight + 28) {
    return true;
  }
  if (params.y <= 24) {
    return true;
  }
  if (params.dy >= 14 && params.y > 40) {
    return false;
  }
  if (params.dy <= -10) {
    return true;
  }
  return params.currentVisible;
}
