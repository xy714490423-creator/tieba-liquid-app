import type { PrevPageLanding } from '../types/tieba';

export function getBjtDayKey(nowMs = Date.now()): string {
  const d = new Date(nowMs + 8 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatTiebaTime(unixSec: number, nowMs = Date.now()): string {
  if (!unixSec || !Number.isFinite(unixSec)) return '';
  const diffSec = Math.floor(nowMs / 1000) - unixSec;
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}天前`;
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const nowY = new Date(nowMs).getFullYear();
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

export function resolvePortraitUrl(portrait?: string): string | undefined {
  if (!portrait) return undefined;
  const clean = portrait.trim();
  if (!clean) return undefined;
  if (clean.startsWith('http://')) return clean.replace(/^http:\/\//i, 'https://');
  if (clean.startsWith('https://')) return clean;
  return `https://gss0.bdstatic.com/6LZ1dD3d1sgCo2Kml5_Y_D3/sys/portrait/item/${clean}`;
}

export function resolveTiebaEmojiUrl(name?: string): string | undefined {
  if (!name) return undefined;
  const clean = name.trim();
  if (!clean) return undefined;
  if (/^image_emoticon$/i.test(clean)) {
    return 'https://gsp0.baidu.com/5aAHeD3nKhI2p27j8IqW0jdnxx1xbK/tb/editor/images/client/image_emoticon1.png';
  }
  if (/^image_emoticon\d+$/i.test(clean)) {
    return `https://gsp0.baidu.com/5aAHeD3nKhI2p27j8IqW0jdnxx1xbK/tb/editor/images/client/${clean}.png`;
  }
  return undefined;
}

export function upgradeHttps(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://')) return trimmed.replace(/^http:\/\//i, 'https://');
  return trimmed;
}

export function parseBaiduCookie(raw: string): { bduss: string; stoken?: string } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const bdussMatch = cleaned.match(/(?:^|;\s*)BDUSS=([^;\s]+)/i);
  const stokenMatch = cleaned.match(/(?:^|;\s*)STOKEN=([^;\s]+)/i);
  if (bdussMatch?.[1]) {
    return {
      bduss: decodeURIComponent(bdussMatch[1]),
      stoken: stokenMatch?.[1] ? decodeURIComponent(stokenMatch[1]) : undefined,
    };
  }
  // Allow pasting raw BDUSS token directly if no key=val format
  if (!cleaned.includes('=') && cleaned.length >= 40) {
    return { bduss: cleaned };
  }
  return null;
}

export function extractTidFromInput(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const parsed = parseTiebaInternalLink(t);
  if (parsed?.kind === 'thread') return parsed.tid;
  if (/^\d{8,14}$/.test(t)) return t;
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

/**
 * Extracts a Baidu / Tieba short redirect URL (e.g. https://mr.baidu.com/r/xxxx)
 * from mixed WeChat/QQ share text when the URL requires HTTP 301/302 resolution to reveal tid.
 */
export function extractTiebaShortRedirectUrl(rawInput?: string): string | null {
  if (!rawInput) return null;
  const matches = rawInput.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'*+,;=%]+/gi);
  if (!matches) return null;
  for (const candidate of matches) {
    const cleaned = candidate.replace(/[,.!?;:)]+$/, '');
    if (parseTiebaInternalLink(cleaned)) continue;
    if (
      /^https?:\/\/(?:mr\.baidu\.com|mbd\.baidu\.com|dwz\.cn|tieba\.baidu\.com\/mo\/q\/)/i.test(
        cleaned
      )
    ) {
      return cleaned;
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

/**
 * Parse internal Tieba links, official Baidu Tieba wakeup schemes (com.baidu.tieba://, tieba://, tbpb://, tbfrs://),
 * mobile share pages (c.tieba.baidu.com, jump2.bdimg.com, wapp.baidu.com), and mixed WeChat/QQ share copy-text
 * so shared links open directly inside our app instead of redirecting to Baidu's APK download page.
 */
export function parseTiebaInternalLink(rawUrl?: string): TiebaInternalLink | null {
  if (!rawUrl) return null;
  let url = rawUrl.trim();
  if (!url) return null;

  // If input is mixed share text (e.g. "【百度贴吧】神贴 https://tieba.baidu.com/p/9123456789?share=9105 快看"),
  // extract the embedded scheme or http(s) URL first.
  if (/\s/.test(url) || (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && url.includes('://'))) {
    const embedded = url.match(
      /(?:com\.baidu\.tieba|tiebaliquidapp|tieba|tbpb|tbfrs|https?):\/\/[^\s"'<>【】（）()，。！？、；：《》“”‘’]+/i
    );
    if (embedded?.[0]) {
      url = embedded[0].replace(/[，。！？、；：,.!?;:）)]+$/, '');
    }
  }

  // Handle our own app scheme: tiebaliquidapp://thread/123456 or tiebaliquidapp://bar/xxx
  const selfThread = url.match(/^tiebaliquidapp:\/\/thread\/(\d{6,15})/i);
  if (selfThread?.[1]) {
    const pnM = url.match(/[?&]page=(\d+)/i);
    return {
      kind: 'thread',
      tid: selfThread[1],
      page: pnM?.[1] ? Math.max(1, Number(pnM[1]) || 1) : undefined,
    };
  }
  const selfBar = url.match(/^tiebaliquidapp:\/\/bar\/([^/?#]+)/i);
  if (selfBar?.[1]) {
    const kw = safeDecode(selfBar[1]).trim();
    if (kw) return { kind: 'bar', kw };
  }

  // 0. Official Baidu Tieba wakeup URI schemes:
  //    com.baidu.tieba://unidispatch/pb?tid=9123456789 or params=%7B%22tid%22%3A%229123456789%22%7D
  //    com.baidu.tieba://unidispatch/frs?kw=%E5%AD%99%E7%AC%91%E5%B7%9D
  //    tieba://pb/9123456789 | tbpb://tieba.baidu.com/tid=9123456789 | tbfrs://...
  if (/^(?:com\.baidu\.tieba|tieba|tbpb|tbfrs):\/\//i.test(url)) {
    const decodedWhole = safeDecode(url);

    const directSchemeTid =
      url.match(/[?&](?:tid|kz|thread_id)=(\d{6,15})/i)?.[1] ||
      decodedWhole.match(/(?:[?&]|["'])(?:tid|kz|thread_id)(?:["']\s*:\s*["']?|=)(\d{6,15})/i)?.[1] ||
      decodedWhole.match(/(?:\/pb\/|\/p\/)(\d{6,15})/i)?.[1];
    if (directSchemeTid) {
      const pnMatch = decodedWhole.match(/[?&](?:pn|page)=(\d+)/i);
      return {
        kind: 'thread',
        tid: directSchemeTid,
        page: pnMatch?.[1] ? Math.max(1, Number(pnMatch[1]) || 1) : undefined,
      };
    }

    const schemeKwRaw =
      url.match(/[?&](?:kw|fname|word|forum_name)=([^&#]+)/i)?.[1] ||
      decodedWhole.match(/["'](?:kw|fname|forum_name)["']\s*:\s*["']([^"']+)["']/i)?.[1];
    if (schemeKwRaw) {
      const kw = safeDecode(schemeKwRaw.replace(/\+/g, ' ')).trim();
      if (kw) return { kind: 'bar', kw };
    }
  }

  // Unwrap Baidu checkurl / safecheck / jump redirect wrappers if they contain a nested url/target param
  try {
    if (/checkurl|safecheck|mo\/q\/checkurl/i.test(url)) {
      const m = url.match(/[?&](?:url|target|u)=([^&#]+)/i);
      if (m?.[1]) {
        const decoded = safeDecode(m[1]);
        if (/^(?:https?|com\.baidu\.tieba|tieba):\/\//i.test(decoded)) {
          return parseTiebaInternalLink(decoded);
        }
      }
    }
  } catch {
    // ignore malformed percent encoding
  }

  // 1. Thread URL: /p/12345678 across tieba.baidu.com, c.tieba.baidu.com, tiebac.baidu.com, jump2.bdimg.com, wapp.baidu.com
  const pMatch = url.match(
    /(?:^|\/\/[^/]*(?:tieba\.baidu\.com|bdimg\.com|tiebac\.baidu\.com|wapp\.baidu\.com))\/p\/(\d{6,15})/i
  );
  if (pMatch?.[1]) {
    const pnMatch = url.match(/[?&](?:pn|page)=(\d+)/i);
    return {
      kind: 'thread',
      tid: pMatch[1],
      page: pnMatch?.[1] ? Math.max(1, Number(pnMatch[1]) || 1) : undefined,
    };
  }

  const isTiebaHost =
    /(?:^|\/\/)[^/]*(?:tieba\.baidu\.com|tiebac\.baidu\.com|wapp\.baidu\.com|bdimg\.com)/i.test(
      url
    );
  if (isTiebaHost) {
    const kzMatch = url.match(/[?&](?:kz|tid|z)=(\d{6,15})/i);
    if (kzMatch?.[1]) {
      const pnMatch = url.match(/[?&](?:pn|page)=(\d+)/i);
      return {
        kind: 'thread',
        tid: kzMatch[1],
        page: pnMatch?.[1] ? Math.max(1, Number(pnMatch[1]) || 1) : undefined,
      };
    }

    // 2. Hot topic link
    if (/\/hottopic\/browse\/hottopic/i.test(url)) {
      const idM = url.match(/[?&]topic_id=([^&#]+)/i);
      const nameM = url.match(/[?&]topic_name=([^&#]+)/i);
      const topicId = idM?.[1] ? safeDecode(idM[1]) : '';
      const topicName = nameM?.[1] ? safeDecode(nameM[1].replace(/\+/g, ' ')) : '';
      if (topicId || topicName) {
        return { kind: 'topic', topicId: topicId || topicName, topicName: topicName || topicId };
      }
    }

    // 3. Bar / Forum link: /f?kw=xxx or ?fname=xxx
    const kwMatch = url.match(/[?&](?:kw|fname|word)=([^&#]+)/i);
    if (kwMatch?.[1]) {
      const kw = safeDecode(kwMatch[1].replace(/\+/g, ' ')).trim();
      if (kw) return { kind: 'bar', kw };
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

export function formatTiebaPicTag(picId: string, width = 800, height = 600): string {
  const cleanId = picId.trim();
  const w = Math.max(1, Math.round(Number(width) || 800));
  const h = Math.max(1, Math.round(Number(height) || 600));
  return `#(pic,${cleanId},${w},${h})`;
}

export function appendTiebaPicturesToContent(
  content: string,
  pics: Array<{ picId: string; width: number; height: number }>
): string {
  const trimmed = content.trim();
  if (!pics.length) return trimmed;
  const picTags = pics.map((p) => formatTiebaPicTag(p.picId, p.width, p.height)).join('\n');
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
