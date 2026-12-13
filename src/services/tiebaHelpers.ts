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
  const urlMatch = t.match(/(?:tieba\.baidu\.com|jump2\.bdimg\.com|tiebac\.baidu\.com)\/p\/(\d{7,14})/i);
  if (urlMatch?.[1]) return urlMatch[1];
  const kzMatch = t.match(/[?&](?:kz|tid)=(\d{7,14})/i);
  if (kzMatch?.[1] && /tieba\.baidu\.com|bdimg\.com/i.test(t)) return kzMatch[1];
  if (/^\d{8,14}$/.test(t)) return t;
  return null;
}

export type TiebaInternalLink =
  | { kind: 'thread'; tid: string; page?: number }
  | { kind: 'bar'; kw: string }
  | { kind: 'topic'; topicId: string; topicName: string };

/**
 * Parse internal Tieba links (thread, bar, hot topic, safecheck redirect wrappers)
 * so tapping in-app links navigates natively instead of launching an external browser.
 */
export function parseTiebaInternalLink(rawUrl?: string): TiebaInternalLink | null {
  if (!rawUrl) return null;
  let url = rawUrl.trim();
  if (!url) return null;

  // Unwrap Baidu checkurl / safecheck redirect wrappers if they contain a URL query param
  try {
    if (/checkurl|safecheck/i.test(url)) {
      const m = url.match(/[?&]url=([^&#]+)/i);
      if (m?.[1]) {
        const decoded = decodeURIComponent(m[1]);
        if (/^https?:\/\//i.test(decoded)) {
          url = decoded;
        }
      }
    }
  } catch {
    // ignore malformed percent encoding
  }

  // 1. Thread URL: /p/12345678 or ?kz=12345678
  const pMatch = url.match(
    /(?:^|\/\/[^/]*(?:tieba\.baidu\.com|bdimg\.com|tiebac\.baidu\.com))\/p\/(\d{6,14})/i
  );
  if (pMatch?.[1]) {
    const pnMatch = url.match(/[?&]pn=(\d+)/i);
    return {
      kind: 'thread',
      tid: pMatch[1],
      page: pnMatch?.[1] ? Math.max(1, Number(pnMatch[1]) || 1) : undefined,
    };
  }

  const isTiebaHost = /(?:^|\/\/)[^/]*(?:tieba\.baidu\.com|tiebac\.baidu\.com|wapp\.baidu\.com)/i.test(
    url
  );
  if (isTiebaHost) {
    const kzMatch = url.match(/[?&](?:kz|tid)=(\d{6,14})/i);
    if (kzMatch?.[1]) {
      const pnMatch = url.match(/[?&]pn=(\d+)/i);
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
      const topicId = idM?.[1] ? decodeURIComponent(idM[1]) : '';
      const topicName = nameM?.[1] ? decodeURIComponent(nameM[1].replace(/\+/g, ' ')) : '';
      if (topicId || topicName) {
        return { kind: 'topic', topicId: topicId || topicName, topicName: topicName || topicId };
      }
    }

    // 3. Bar / Forum link: /f?kw=xxx
    const kwMatch = url.match(/[?&]kw=([^&#]+)/i);
    if (kwMatch?.[1]) {
      try {
        const kw = decodeURIComponent(kwMatch[1].replace(/\+/g, ' ')).trim();
        if (kw) return { kind: 'bar', kw };
      } catch {
        // ignore
      }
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
