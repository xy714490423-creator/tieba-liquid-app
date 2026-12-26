import { GUEST_FEED_BARS } from '../constants/defaultBars';
import type {
  TiebaBarHotDays,
  TiebaBarHotResult,
  TiebaBarHotWindowMatch,
  TiebaBarInfo,
  TiebaContentSegment,
  TiebaHotTopic,
  TiebaMessageItem,
  TiebaPostFloor,
  TiebaSavedThread,
  TiebaSession,
  TiebaSignSummary,
  TiebaSubPost,
  TiebaThreadDetail,
  TiebaThreadItem,
  TiebaUploadedImage,
  TiebaUserPostItem,
  TiebaUserProfile,
} from '../types/tieba';

export type { TiebaBarHotDays, TiebaBarHotResult, TiebaBarHotWindowMatch };
import { signTiebaParams } from './md5';
import { getBjtDayKey, resolvePortraitUrl, upgradeHttps } from './tiebaHelpers';

const TIEBA_CLIENT_BASE = 'https://c.tieba.baidu.com';
const TIEBA_WEB_BASE = 'https://tieba.baidu.com';
const TIEBA_CLIENT_VERSION = '12.52.1.0';
const TIEBA_PB_CLIENT_VERSION = '22.15.1.0';
const TIEBA_UA = `bdtb for Android ${TIEBA_CLIENT_VERSION}`;

export class TiebaApiError extends Error {
  readonly code?: string;
  readonly isAuthError: boolean;
  readonly needsWebVerify: boolean;

  constructor(
    message: string,
    options?: { code?: string; isAuthError?: boolean; needsWebVerify?: boolean }
  ) {
    super(message);
    this.name = 'TiebaApiError';
    this.code = options?.code;
    this.isAuthError = Boolean(options?.isAuthError);
    this.needsWebVerify = Boolean(options?.needsWebVerify);
  }
}

interface RawUserRecord {
  id?: string | number;
  name?: string;
  name_show?: string;
  portrait?: string;
  level_id?: string | number;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asArr<T = Record<string, unknown>>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/**
 * Strictly filter out short videos, livestreams, and ad/commercial cards
 * so only clean text & image threads appear in feeds and bars.
 */
export function isPureTextImageThread(raw: Record<string, unknown>): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const tid = String(raw.id || raw.tid || '').trim();
  if (!tid || tid === '0') return false;

  // Reject ads / commercial promos
  if (raw.is_ad === 1 || raw.is_ad === '1' || raw.ad_id || raw.ad_param) return false;
  if (raw.is_livepost === 1 || raw.is_livepost === '1') return false;
  if (raw.live_status && Number(raw.live_status) > 0) return false;
  if (raw.ala_info && Object.keys(asObj(raw.ala_info)).length > 0) return false;

  // Reject short-video threads
  const videoInfo = asObj(raw.video_info);
  if (videoInfo.video_url || videoInfo.video_md5 || Number(videoInfo.video_duration || 0) > 0) {
    return false;
  }
  const threadType = Number(raw.thread_type || 0);
  if (threadType === 40 || threadType === 41) return false;

  const media = asArr<Record<string, unknown>>(raw.media);
  if (media.some((m) => Number(m?.type) === 5)) {
    return false;
  }

  const title = String(raw.title || '').trim();
  const absArr = asArr<Record<string, unknown>>(raw.abstract);
  const absText = absArr.map((a) => String(a?.text || '')).join('').trim();
  if (!title && !absText) return false;

  return true;
}

function buildUserMap(rawUsers: unknown): Map<string, RawUserRecord> {
  const map = new Map<string, RawUserRecord>();
  for (const u of asArr<RawUserRecord>(rawUsers)) {
    if (u && u.id !== undefined) {
      map.set(String(u.id), u);
    }
  }
  return map;
}

function extractMediaImages(rawMedia: unknown): { urls: string[]; total: number } {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const m of asArr<Record<string, unknown>>(rawMedia)) {
    if (!m || Number(m.type) !== 3) continue;
    const url = upgradeHttps(
      String(m.src_pic || m.origin_pic || m.big_pic || m.dynamic_pic || '')
    );
    if (url && !seen.has(url)) {
      seen.add(url);
      all.push(url);
    }
  }
  return { urls: all.slice(0, 3), total: all.length };
}

function cleanSubPostSegments(segments: TiebaContentSegment[]): TiebaContentSegment[] {
  if (segments.length === 0) return segments;
  const first = segments[0];
  if (first.type === 'text' && first.text) {
    const stripped = first.text.replace(/^\s*[:：]\s*/, '');
    if (stripped !== first.text) {
      if (!stripped) return segments.slice(1);
      return [{ ...first, text: stripped }, ...segments.slice(1)];
    }
  }
  return segments;
}

export function parseContentSegments(rawContent: unknown): TiebaContentSegment[] {
  const segments: TiebaContentSegment[] = [];
  for (const item of asArr<Record<string, unknown>>(rawContent)) {
    if (!item) continue;
    const t = Number(item.type ?? 0);
    if (t === 0) {
      const text = String(item.text || '');
      if (text) segments.push({ type: 'text', text });
    } else if (t === 1) {
      const link = upgradeHttps(String(item.link || item.text || ''));
      const text = String(item.text || link);
      if (text || link) segments.push({ type: 'link', text, link });
    } else if (t === 2 || t === 11) {
      const emojiName = String(item.text || '').trim();
      const emojiLabel = String(item.c || emojiName).trim();
      segments.push({ type: 'emoji', emojiName, emojiLabel });
    } else if (t === 3 || t === 20) {
      const imageUrl = upgradeHttps(
        String(
          item.cdn_src_active ||
            item.big_cdn_src ||
            item.cdn_src ||
            item.origin_src ||
            item.src ||
            ''
        )
      );
      const originUrl = upgradeHttps(String(item.origin_src || imageUrl));
      let width: number | undefined;
      let height: number | undefined;
      const bsize = String(item.bsize || '');
      const parts = bsize.split(',');
      if (parts.length === 2) {
        const w = Number(parts[0]);
        const h = Number(parts[1]);
        if (w > 0 && h > 0) {
          width = w;
          height = h;
        }
      }
      if (imageUrl) {
        segments.push({ type: 'image', imageUrl, originUrl, width, height });
      }
    } else if (t === 4) {
      const text = String(item.text || '');
      if (text) segments.push({ type: 'at', text, uid: String(item.uid || '') });
    } else if (t === 5) {
      segments.push({ type: 'video_filtered', text: '[短视频内容已按纯净模式过滤]' });
    } else if (item.text) {
      segments.push({ type: 'text', text: String(item.text) });
    }
  }
  return segments;
}

function parseThreadRow(
  raw: Record<string, unknown>,
  userMap: Map<string, RawUserRecord>,
  defaultForumName: string,
  defaultForumAvatar?: string,
  defaultFid?: string
): TiebaThreadItem {
  const inlineAuthor = asObj(raw.author) as RawUserRecord;
  const authorId = String(raw.author_id || inlineAuthor.id || '0');
  const mappedUser = userMap.get(authorId);
  const authorName = String(
    inlineAuthor.name_show ||
      inlineAuthor.name ||
      mappedUser?.name_show ||
      mappedUser?.name ||
      (authorId !== '0' ? `吧友 ${authorId.slice(-4)}` : '匿名吧友')
  );
  const portrait = String(inlineAuthor.portrait || mappedUser?.portrait || '');
  const levelRaw = inlineAuthor.level_id ?? mappedUser?.level_id;
  const absArr = asArr<Record<string, unknown>>(raw.abstract);
  const abstractText = absArr
    .map((a) => String(a?.text || ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const title = String(raw.title || '').trim() || abstractText.slice(0, 48) || '无标题帖子';
  const imgs = extractMediaImages(raw.media);
  const forumInfo = asObj(raw.forum_info);
  const forumObj = asObj(raw.forum);
  const forumName = String(
    raw.fname ||
      raw.forum_name ||
      forumInfo.name ||
      forumObj.name ||
      defaultForumName ||
      ''
  ).trim();
  const forumAvatar =
    upgradeHttps(
      String(
        raw.forum_avatar ||
          forumInfo.avatar ||
          forumObj.avatar ||
          defaultForumAvatar ||
          ''
      )
    ) || undefined;
  const agreeObj = asObj(raw.agree);
  const agreeNum = Number(raw.agree_num ?? agreeObj.agree_num ?? 0) || 0;

  return {
    tid: String(raw.id || raw.tid || ''),
    fid: String(raw.fid || raw.forum_id || forumInfo.id || forumObj.id || defaultFid || ''),
    forumName,
    forumAvatar,
    title,
    abstractText: abstractText && abstractText !== title ? abstractText : undefined,
    authorId,
    authorName,
    authorAvatar: resolvePortraitUrl(portrait),
    authorLevel: levelRaw !== undefined ? Number(levelRaw) || undefined : undefined,
    replyNum: Number(raw.reply_num || 0) || 0,
    agreeNum,
    createTime: Number(raw.create_time || 0) || 0,
    lastTime: Number(raw.last_time_int || raw.create_time || 0) || 0,
    isTop: Number(raw.is_top || 0) === 1,
    isGood: Number(raw.is_good || 0) === 1,
    previewImages: imgs.urls,
    totalImageCount: imgs.total,
  };
}

export function parseFrsPagePayload(payload: Record<string, unknown>, fallbackKw: string): {
  bar: TiebaBarInfo;
  threads: TiebaThreadItem[];
  hasMore: boolean;
} {
  const f = asObj(payload.forum);
  const pageObj = asObj(payload.page);
  const userMap = buildUserMap(payload.user_list);
  const bar: TiebaBarInfo = {
    id: String(f.id || ''),
    name: String(f.name || fallbackKw),
    avatar: upgradeHttps(String(f.avatar || '')) || undefined,
    slogan: String(f.slogan || '').trim() || undefined,
    memberNum: Number(f.member_num || 0) || undefined,
    postNum: Number(f.post_num || 0) || undefined,
    levelId: Number(f.level_id || f.user_level || 0) || undefined,
    levelName: String(f.level_name || '').trim() || undefined,
    curScore: Number(f.cur_score || 0) || undefined,
    isLiked: Number(f.is_like || 0) === 1,
    isSigned: Number(asObj(f.sign_in_info).user_info && asObj(asObj(f.sign_in_info).user_info).is_sign_in) === 1,
  };

  const rawList = asArr<Record<string, unknown>>(payload.thread_list);
  const threads = rawList
    .filter((row) => {
      if (!isPureTextImageThread(row)) return false;
      // Guard against Baidu injecting cross-bar promo/recommendation threads into a bar's FRS list
      const rowFid = String(row.fid || row.forum_id || '').trim();
      if (bar.id && rowFid && rowFid !== '0' && rowFid !== bar.id) {
        return false;
      }
      return true;
    })
    .map((row) => parseThreadRow(row, userMap, bar.name, bar.avatar, bar.id));

  const hasMore =
    Number(pageObj.has_more ?? 0) === 1 ||
    (rawList.length >= 12 && Number(pageObj.current_page || 1) < Number(pageObj.total_page || 999));

  return { bar, threads, hasMore };
}

export function hasOfficialBarHotTab(payload: Record<string, unknown>): boolean {
  const tabs = asArr<Record<string, unknown>>(asObj(payload?.nav_tab_info).tab);
  return tabs.some(
    (t) =>
      Number(t?.tab_type) === 13 ||
      String(t?.tab_name || '').trim() === '热门'
  );
}

export function computeBarThreadHotScore(item: TiebaThreadItem, inOfficialHot = false): number {
  return (Number(item.replyNum) || 0) * 2.2 + (Number(item.agreeNum) || 0) * 1.0 + (inOfficialHot ? 10 : 0);
}

export function rankBarHotThreads(params: {
  pools: Array<{ threads: TiebaThreadItem[]; isOfficialHot?: boolean }>;
  days: TiebaBarHotDays;
  nowSec?: number;
}): { threads: TiebaThreadItem[]; windowMatch: TiebaBarHotWindowMatch } {
  const mergedMap = new Map<string, TiebaThreadItem>();
  const officialHotSet = new Set<string>();
  const pinnedTids = new Set<string>();

  for (const pool of params.pools) {
    if (!pool || !Array.isArray(pool.threads)) continue;
    for (const item of pool.threads) {
      if (!item) continue;
      const tid = String(item.tid || '').trim();
      if (!tid || tid === '0') continue;

      if (item.isTop === true) {
        pinnedTids.add(tid);
        mergedMap.delete(tid);
        officialHotSet.delete(tid);
        continue;
      }
      if (pinnedTids.has(tid)) continue;

      if (pool.isOfficialHot) {
        officialHotSet.add(tid);
      }

      const existing = mergedMap.get(tid);
      if (!existing) {
        const previewImages = Array.isArray(item.previewImages) ? [...item.previewImages] : [];
        mergedMap.set(tid, {
          ...item,
          tid,
          replyNum: Number(item.replyNum) || 0,
          agreeNum: Number(item.agreeNum) || 0,
          createTime: Number(item.createTime) || 0,
          lastTime: Number(item.lastTime) || 0,
          previewImages,
          totalImageCount: Math.max(Number(item.totalImageCount) || 0, previewImages.length),
        });
      } else {
        const nextPreview =
          (item.previewImages?.length || 0) > (existing.previewImages?.length || 0)
            ? [...item.previewImages]
            : existing.previewImages;
        const createTime =
          existing.createTime > 0
            ? existing.createTime
            : (Number(item.createTime) || 0) > 0
              ? Number(item.createTime)
              : 0;
        mergedMap.set(tid, {
          ...existing,
          fid: existing.fid || item.fid,
          forumName: existing.forumName || item.forumName,
          forumAvatar: existing.forumAvatar || item.forumAvatar,
          title: existing.title || item.title,
          abstractText: existing.abstractText || item.abstractText,
          authorId: existing.authorId && existing.authorId !== '0' ? existing.authorId : item.authorId,
          authorName: existing.authorName || item.authorName,
          authorAvatar: existing.authorAvatar || item.authorAvatar,
          authorLevel: existing.authorLevel ?? item.authorLevel,
          replyNum: Math.max(existing.replyNum || 0, Number(item.replyNum) || 0),
          agreeNum: Math.max(existing.agreeNum || 0, Number(item.agreeNum) || 0),
          createTime,
          lastTime: Math.max(existing.lastTime || 0, Number(item.lastTime) || 0),
          isGood: existing.isGood || item.isGood ? true : (existing.isGood ?? item.isGood),
          previewImages: nextPreview,
          totalImageCount: Math.max(
            existing.totalImageCount || 0,
            Number(item.totalImageCount) || 0,
            nextPreview.length
          ),
        });
      }
    }
  }

  const candidates = Array.from(mergedMap.values());
  const wallNow = params.nowSec ?? Math.floor(Date.now() / 1000);
  const maxAllowedTs = wallNow + 86400;
  let maxValidTs = 0;
  for (const c of candidates) {
    if (c.createTime > 0 && c.createTime <= maxAllowedTs && c.createTime > maxValidTs) {
      maxValidTs = c.createTime;
    }
    if (c.lastTime > 0 && c.lastTime <= maxAllowedTs && c.lastTime > maxValidTs) {
      maxValidTs = c.lastTime;
    }
  }
  const refNow = Math.max(wallNow, maxValidTs || 0);
  const cutoff = refNow - params.days * 86400;

  const sortByHot = (list: TiebaThreadItem[]): TiebaThreadItem[] =>
    [...list].sort((a, b) => {
      const scoreDiff =
        computeBarThreadHotScore(b, officialHotSet.has(b.tid)) -
        computeBarThreadHotScore(a, officialHotSet.has(a.tid));
      if (Math.abs(scoreDiff) > 1e-9) return scoreDiff;
      if (b.replyNum !== a.replyNum) return b.replyNum - a.replyNum;
      if (b.agreeNum !== a.agreeNum) return b.agreeNum - a.agreeNum;
      return (b.lastTime || b.createTime || 0) - (a.lastTime || a.createTime || 0);
    });

  const createdInWindow = candidates.filter((t) => t.createTime > 0 && t.createTime >= cutoff);
  const createdWithEngagement = createdInWindow.filter((t) => t.replyNum > 0 || t.agreeNum > 0);
  const primary = createdWithEngagement.length > 0 ? createdWithEngagement : createdInWindow;

  if (primary.length > 0) {
    return { threads: sortByHot(primary), windowMatch: 'created' };
  }

  const activeInWindow = candidates.filter((t) => {
    const activeTs = Math.max(t.lastTime || 0, t.createTime || 0);
    return activeTs > 0 && activeTs >= cutoff;
  });
  const activeWithEngagement = activeInWindow.filter((t) => t.replyNum > 0 || t.agreeNum > 0);
  const activePick = activeWithEngagement.length > 0 ? activeWithEngagement : activeInWindow;

  if (activePick.length > 0) {
    return { threads: sortByHot(activePick), windowMatch: 'active' };
  }

  const anyEngaged = candidates.filter((t) => t.replyNum > 0 || t.agreeNum > 0);
  return {
    threads: sortByHot(anyEngaged.length > 0 ? anyEngaged : candidates),
    windowMatch: 'all',
  };
}

const BAR_HOT_POOL_CACHE_TTL_MS = 90_000;
const BAR_HOT_POOL_CACHE_MAX_ENTRIES = 15;

const barHotPoolCache = new Map<
  string,
  {
    expiresAt: number;
    bar: TiebaBarInfo;
    officialHotSupported: boolean;
    pools: Array<{ threads: TiebaThreadItem[]; isOfficialHot?: boolean }>;
  }
>();

function mergeBarMetadata(bars: TiebaBarInfo[], fallbackKw: string): TiebaBarInfo {
  const merged: TiebaBarInfo = {
    id: '',
    name: fallbackKw,
  };
  for (const b of bars) {
    if (!b) continue;
    if (!merged.id && b.id) merged.id = b.id;
    if (b.name && (merged.name === fallbackKw || !merged.name)) {
      merged.name = b.name;
    }
    if (!merged.avatar && b.avatar) merged.avatar = b.avatar;
    if (!merged.slogan && b.slogan) merged.slogan = b.slogan;
    if (b.memberNum && b.memberNum > (merged.memberNum || 0)) merged.memberNum = b.memberNum;
    if (b.postNum && b.postNum > (merged.postNum || 0)) merged.postNum = b.postNum;
    if (b.levelId && b.levelId > (merged.levelId || 0)) merged.levelId = b.levelId;
    if (!merged.levelName && b.levelName) merged.levelName = b.levelName;
    if (b.curScore && b.curScore > (merged.curScore || 0)) merged.curScore = b.curScore;
    if (b.isLiked !== undefined) merged.isLiked = Boolean(merged.isLiked || b.isLiked);
    if (b.isSigned !== undefined) merged.isSigned = Boolean(merged.isSigned || b.isSigned);
  }
  return merged;
}

export function parsePersonalizedFeedPayload(payload: Record<string, unknown>): TiebaThreadItem[] {
  const userMap = buildUserMap(payload.user_list);
  const forumMap = new Map<string, { name: string; avatar?: string }>();
  for (const f of [
    ...asArr<Record<string, unknown>>(payload.forum_list),
    ...asArr<Record<string, unknown>>(payload.forum_info_list),
  ]) {
    if (!f) continue;
    const id = String(f.id || f.forum_id || f.fid || '');
    const name = String(f.name || f.forum_name || f.fname || '').trim();
    if (id && name) {
      forumMap.set(id, {
        name,
        avatar: upgradeHttps(String(f.avatar || f.forum_avatar || '')) || undefined,
      });
    }
  }

  const rawList = asArr<Record<string, unknown>>(payload.thread_list);
  return rawList
    .filter((row) => isPureTextImageThread(row))
    .map((row) => {
      const fid = String(row.fid || row.forum_id || asObj(row.forum_info).id || '');
      const mappedForum = fid ? forumMap.get(fid) : undefined;
      const fallbackName = String(
        row.fname ||
          row.forum_name ||
          asObj(row.forum_info).name ||
          asObj(row.forum).name ||
          mappedForum?.name ||
          ''
      ).trim();
      const fallbackAvatar =
        upgradeHttps(
          String(
            row.forum_avatar ||
              asObj(row.forum_info).avatar ||
              asObj(row.forum).avatar ||
              mappedForum?.avatar ||
              ''
          )
        ) || undefined;
      return parseThreadRow(row, userMap, fallbackName, fallbackAvatar, fid || undefined);
    });
}

export function parsePbPagePayload(payload: Record<string, unknown>, fallbackTid: string): TiebaThreadDetail {
  const t = asObj(payload.thread);
  const f = asObj(payload.forum);
  const p = asObj(payload.page);
  const userMap = buildUserMap(payload.user_list);
  const lzAuthorId = String(asObj(t.author).id || t.author_id || '');

  const posts: TiebaPostFloor[] = asArr<Record<string, unknown>>(payload.post_list).map((row) => {
    const inlineAuthor = asObj(row.author) as RawUserRecord;
    const authorId = String(row.author_id || inlineAuthor.id || '0');
    const u = userMap.get(authorId);
    const authorName = String(
      inlineAuthor.name_show ||
        inlineAuthor.name ||
        u?.name_show ||
        u?.name ||
        (authorId !== '0' ? `吧友 ${authorId.slice(-4)}` : '匿名吧友')
    );
    const portrait = String(inlineAuthor.portrait || u?.portrait || '');
    const levelRaw = inlineAuthor.level_id ?? u?.level_id;
    const agreeObj = asObj(row.agree);

    const subContainer = asObj(row.sub_post_list);
    const rawSubs = asArr<Record<string, unknown>>(subContainer.sub_post_list);
    const subPosts: TiebaSubPost[] = rawSubs.map((sub) => {
      const subInline = asObj(sub.author) as RawUserRecord;
      const subUid = String(sub.author_id || subInline.id || '0');
      const subU = userMap.get(subUid);
      const subLevelRaw = subInline.level_id ?? subU?.level_id;
      return {
        spid: String(sub.id || ''),
        authorId: subUid,
        authorName: String(
          subInline.name_show ||
            subInline.name ||
            subU?.name_show ||
            subU?.name ||
            `吧友 ${subUid.slice(-4)}`
        ),
        authorAvatar: resolvePortraitUrl(String(subInline.portrait || subU?.portrait || '')),
        authorLevel: subLevelRaw !== undefined ? Number(subLevelRaw) || undefined : undefined,
        content: cleanSubPostSegments(parseContentSegments(sub.content)),
        time: Number(sub.time || 0) || 0,
      };
    });

    const rawFloor = row.floor !== undefined && row.floor !== null ? Number(row.floor) : 0;
    const floorNum = Number.isFinite(rawFloor) ? rawFloor : 0;
    const isLz = Boolean(lzAuthorId && authorId === lzAuthorId) || floorNum === 1;

    return {
      pid: String(row.id || ''),
      floor: floorNum,
      authorId,
      authorName,
      authorAvatar: resolvePortraitUrl(portrait),
      authorLevel: levelRaw !== undefined ? Number(levelRaw) || undefined : undefined,
      isLz,
      time: Number(row.time || 0) || 0,
      agreeNum: Number(agreeObj.agree_num ?? row.agree_num ?? 0) || 0,
      content: parseContentSegments(row.content),
      subPostCount: Number(row.sub_post_number || subPosts.length || 0) || 0,
      subPosts,
    };
  });

  const currentPage = Math.max(1, Number(p.current_page || 1) || 1);
  const totalPage = Math.max(currentPage, Number(p.total_page || p.new_total_page || 1) || 1);
  const hasMore = Number(p.has_more || 0) === 1 || currentPage < totalPage;

  const sortInfoArr = asArr<Record<string, unknown>>(payload.pb_sort_info);
  const retSortNum = Number(payload.sort_type);
  const supportsHotSort =
    sortInfoArr.length > 0
      ? sortInfoArr.some((s) => Number(s?.sort_type) === 2)
      : retSortNum === 2;
  const actualSortMode: 'hot' | 'asc' | 'desc' =
    retSortNum === 2 && supportsHotSort ? 'hot' : retSortNum === 1 ? 'desc' : 'asc';

  return {
    tid: String(t.id || fallbackTid),
    title: String(t.title || '帖子详情'),
    forumId: String(f.id || ''),
    forumName: String(f.name || ''),
    forumAvatar: upgradeHttps(String(f.avatar || '')) || undefined,
    lzAuthorId: lzAuthorId || posts[0]?.authorId || '',
    replyNum: Number(t.reply_num || 0) || 0,
    currentPage,
    totalPage,
    hasMore,
    supportsHotSort,
    actualSortMode,
    posts,
  };
}

export function parseSubFloorPayload(payload: Record<string, unknown>): {
  subPosts: TiebaSubPost[];
  currentPage: number;
  totalPage: number;
  totalCount: number;
} {
  const p = asObj(payload.page);
  const rawList = asArr<Record<string, unknown>>(payload.subpost_list);
  const subPosts: TiebaSubPost[] = rawList.map((sub) => {
    const a = asObj(sub.author) as RawUserRecord;
    const uid = String(a.id || sub.author_id || '0');
    return {
      spid: String(sub.id || ''),
      authorId: uid,
      authorName: String(a.name_show || a.name || `吧友 ${uid.slice(-4)}`),
      authorAvatar: resolvePortraitUrl(String(a.portrait || '')),
      authorLevel: a.level_id !== undefined ? Number(a.level_id) || undefined : undefined,
      content: parseContentSegments(sub.content),
      time: Number(sub.time || 0) || 0,
    };
  });
  return {
    subPosts,
    currentPage: Math.max(1, Number(p.current_page || 1) || 1),
    totalPage: Math.max(1, Number(p.total_page || 1) || 1),
    totalCount: Number(p.total_count || subPosts.length) || 0,
  };
}

export function parseCloudBookmarksPayload(payload: Record<string, unknown>): TiebaSavedThread[] {
  const rawList = asArr<Record<string, unknown>>(payload.store_thread);
  return rawList
    .filter((item) => item && (item.thread_id || item.tid))
    .map((item) => {
      const tid = String(item.thread_id || item.tid || '');
      const media = asArr<Record<string, unknown>>(item.media);
      const firstPic = media.find((m) => Number(m?.type) === 3);
      const previewImage =
        upgradeHttps(
          String(
            firstPic?.src_pic ||
              firstPic?.big_pic ||
              item.media_pic ||
              ''
          )
        ) || undefined;
      const authorObj = asObj(item.author);
      return {
        tid,
        title: String(item.title || '无标题').trim() || '无标题',
        forumName: String(item.forum_name || item.fname || '贴吧'),
        authorName: String(
          authorObj.name_show || authorObj.name || item.author_name || '吧友'
        ),
        previewImage,
        savedAt: (Number(item.last_time || item.create_time || 0) || Math.floor(Date.now() / 1000)) * 1000,
        isCloud: true,
        hasNewReply: Number(item.mark_status || 0) === 1 || Number(item.count || 0) > 0,
        lastPostPid: String(item.last_pid || item.max_pid || item.mark_pid || ''),
      };
    });
}

function decodeHtmlText(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseHotTopicRelateThreads(
  payload: Record<string, unknown>,
  fallbackTopicName: string
): { threads: TiebaThreadItem[]; hasMore: boolean } {
  const data = asObj(payload.data);
  const rawList = asArr<Record<string, unknown>>(data.thread_list);
  const pageObj = asObj(data.page);

  const threads: TiebaThreadItem[] = [];
  for (const row of rawList) {
    if (!row || typeof row !== 'object') continue;
    const tid = String(row.tid || row.id || '').trim();
    if (!tid || tid === '0') continue;

    // Filter out ads, livestreams, and short-video threads
    if (row.is_ad === 1 || row.is_ad === '1' || row.is_livepost === 1) continue;
    const videoInfo = asObj(row.video_info);
    if (videoInfo.video_url || Number(videoInfo.video_duration || 0) > 0) continue;
    const threadType = Number(row.thread_type || 0);
    if (threadType === 40 || threadType === 41) continue;
    const rawMedia = asArr<Record<string, unknown>>(row.media);
    if (rawMedia.some((m) => Number(m?.type) === 5)) continue;

    const title = String(row.title || '').trim();
    let abstractText = '';
    if (typeof row.abstract === 'string') {
      abstractText = row.abstract.trim();
    } else if (Array.isArray(row.abstract)) {
      abstractText = row.abstract
        .map((a) => String(asObj(a).text || ''))
        .join('')
        .trim();
    }
    if (!title && !abstractText) continue;

    const author = asObj(row.author) as RawUserRecord & { avatar?: string };
    const agreeObj = asObj(row.agree);
    const { urls: previewImages, total: totalImageCount } = extractMediaImages(rawMedia);

    threads.push({
      tid,
      forumName: String(row.forum_name || row.fname || fallbackTopicName || '贴吧热议'),
      title: title || abstractText.slice(0, 60),
      abstractText: abstractText && abstractText !== title ? abstractText.slice(0, 140) : undefined,
      authorId: String(author.id || row.author_id || '0'),
      authorName: String(author.name_show || author.name || '热议吧友'),
      authorAvatar:
        upgradeHttps(String(author.avatar || '')) ||
        resolvePortraitUrl(String(author.portrait || '')),
      authorLevel: author.level_id !== undefined ? Number(author.level_id) || undefined : undefined,
      replyNum: Number(row.reply_num || 0) || 0,
      agreeNum: Number(agreeObj.agree_num ?? row.agree_num ?? 0) || 0,
      createTime: Number(row.create_time || row.last_time_int || 0) || 0,
      lastTime: Number(row.last_time_int || row.create_time || 0) || 0,
      isTop: Number(row.is_top || 0) === 1,
      isGood: Number(row.is_good || 0) === 1,
      previewImages,
      totalImageCount,
    });
  }

  const hasMore =
    Number(pageObj.has_more ?? 0) === 1 ||
    (rawList.length >= 10 &&
      Number(pageObj.current_page || 1) < Number(pageObj.total_page || 999));

  return { threads, hasMore };
}

export function parseHotTopicHtmlThreads(html: string, topicName: string): TiebaThreadItem[] {
  const items: TiebaThreadItem[] = [];
  const seen = new Set<string>();
  if (!html) return items;

  // 1. Try structured JSON thread blocks embedded in Tieba's hot topic page
  const threadRegex =
    /"tid"\s*:\s*"?(\d{6,14})"?[\s\S]{0,600}?"title"\s*:\s*"([^"]{2,180})"/g;
  let m: RegExpExecArray | null;
  while ((m = threadRegex.exec(html)) !== null && items.length < 30) {
    const tid = m[1];
    if (seen.has(tid)) continue;
    const rawTitle = m[2].replace(/\\u([0-9a-fA-F]{4})/g, (_, h) =>
      String.fromCharCode(parseInt(h, 16))
    );
    const title = decodeHtmlText(rawTitle.replace(/\\\//g, '/'));
    if (!title || title.length < 2) continue;
    seen.add(tid);
    const snippet = html.slice(Math.max(0, m.index - 200), Math.min(html.length, m.index + 800));
    const fnameMatch = snippet.match(/"(?:forum_name|fname)"\s*:\s*"([^"]{1,40})"/);
    const fname = fnameMatch
      ? fnameMatch[1].replace(/\\u([0-9a-fA-F]{4})/g, (_, h) =>
          String.fromCharCode(parseInt(h, 16))
        )
      : topicName;
    const replyMatch = snippet.match(/"reply_num"\s*:\s*"?(\d+)"?/);
    const authorMatch = snippet.match(/"(?:name_show|author_name)"\s*:\s*"([^"]{1,40})"/);
    const author = authorMatch
      ? authorMatch[1].replace(/\\u([0-9a-fA-F]{4})/g, (_, h) =>
          String.fromCharCode(parseInt(h, 16))
        )
      : '热议吧友';
    items.push({
      tid,
      forumName: fname,
      title,
      authorId: '0',
      authorName: author,
      replyNum: replyMatch ? Number(replyMatch[1]) || 0 : 0,
      agreeNum: 0,
      createTime: 0,
      lastTime: 0,
      previewImages: [],
      totalImageCount: 0,
    });
  }

  // 2. Fallback: extract curated /p/<tid> anchor links from HTML markup
  const anchorRegex =
    /<a[^>]+href=["'](?:https?:\/\/tieba\.baidu\.com)?\/p\/(\d{6,14})[^"']*["'][^>]*>([\s\S]{2,260}?)<\/a>/gi;
  while ((m = anchorRegex.exec(html)) !== null && items.length < 35) {
    const tid = m[1];
    if (seen.has(tid)) continue;
    const title = decodeHtmlText(m[2]);
    if (!title || title.length < 4 || /^\d+$/.test(title)) continue;
    seen.add(tid);
    items.push({
      tid,
      forumName: topicName,
      title,
      authorId: '0',
      authorName: '热议吧友',
      replyNum: 0,
      agreeNum: 0,
      createTime: 0,
      lastTime: 0,
      previewImages: [],
      totalImageCount: 0,
    });
  }

  return items;
}

export function parseUserProfilePayload(
  payload: Record<string, unknown>,
  fallbackUid: string
): { profile: TiebaUserProfile; initialPosts: TiebaUserPostItem[] } {
  const u = asObj(payload.user);
  const uid = String(u.id || fallbackUid || '').trim();
  const username = String(u.name || '').trim();
  const nickname = String(u.name_show || username || (uid ? `吧友 ${uid.slice(-4)}` : '吧友')).trim();
  const portrait = String(u.portrait || '').trim() || undefined;
  const agreeObj = asObj(payload.user_agree_info);
  const profile: TiebaUserProfile = {
    uid,
    username,
    nickname,
    portrait,
    avatar: resolvePortraitUrl(portrait),
    tbAge: u.tb_age !== undefined && String(u.tb_age).trim() ? String(u.tb_age).trim() : undefined,
    ipAddress: String(u.ip_address || '').trim() || undefined,
    intro: String(u.intro || '').trim() || undefined,
    sex: Number(u.sex || 0) || undefined,
    postNum: Number(u.post_num || 0) || 0,
    threadNum: Number(u.thread_num || 0) || 0,
    concernNum: Number(u.concern_num || 0) || 0,
    fansNum: Number(u.fans_num || 0) || 0,
    totalAgreeNum: Number(u.total_agree_num ?? agreeObj.total_agree_num ?? 0) || 0,
    hasConcerned: Number(u.has_concerned || 0) === 1,
  };
  const initialPosts = parseUserPostListPayload(payload, true);
  return { profile, initialPosts };
}

export function parseUserPostListPayload(
  payload: Record<string, unknown>,
  threadsOnly = false
): TiebaUserPostItem[] {
  const rawList = asArr<Record<string, unknown>>(payload.post_list);
  const items: TiebaUserPostItem[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const row = rawList[i];
    if (!row || typeof row !== 'object') continue;
    const tid = String(row.thread_id || row.tid || '').trim();
    if (!tid || tid === '0') continue;

    // Filter out short-video threads cleanly in pure text/image mode
    const videoInfo = asObj(row.video_info);
    if (videoInfo.video_url || Number(videoInfo.video_duration || 0) > 0) continue;
    const rawMedia = asArr<Record<string, unknown>>(row.media);
    if (rawMedia.some((m) => Number(m?.type) === 5)) continue;

    const isThread = Number(row.is_thread ?? (threadsOnly ? 1 : 0)) === 1;
    if (threadsOnly && !isThread) continue;

    let contentText = '';
    const firstPostContent = asArr<Record<string, unknown>>(row.first_post_content);
    const contentArr = asArr<Record<string, unknown>>(row.content);
    if (firstPostContent.length > 0) {
      contentText = firstPostContent
        .map((c) => String(asObj(c).text || ''))
        .join('')
        .trim();
    } else if (contentArr.length > 0) {
      const chunks: string[] = [];
      for (const entry of contentArr) {
        const inner = asArr<Record<string, unknown>>(asObj(entry).post_content);
        if (inner.length > 0) {
          chunks.push(inner.map((x) => String(asObj(x).text || '')).join('').trim());
        } else if (entry.text) {
          chunks.push(String(entry.text).trim());
        }
      }
      contentText = chunks.filter(Boolean).join('\n').trim();
    } else if (typeof row.abstract === 'string') {
      contentText = row.abstract.trim();
    }

    const { urls: previewImages } = extractMediaImages(rawMedia);
    const pid = String(row.post_id || row.pid || '').trim() || undefined;
    const title = String(row.title || contentText.slice(0, 48) || '贴吧发言').trim();

    items.push({
      id: `${tid}_${pid || i}_${row.create_time || i}`,
      tid,
      pid,
      forumName: String(row.forum_name || row.fname || '').trim(),
      title,
      contentText: contentText && contentText !== title ? contentText.slice(0, 180) : undefined,
      replyNum: Number(row.reply_num || 0) || 0,
      createTime: Number(row.create_time || 0) || 0,
      isThread,
      previewImages,
    });
  }
  return items;
}

export type TiebaSearchSort = 'relevance' | 'latest' | 'hot';

export function parseMoSearchThreadsPayload(
  payload: Record<string, unknown>,
  fallbackKw = ''
): { threads: TiebaThreadItem[]; hasMore: boolean } {
  const data = asObj(payload.data);
  const rawList = asArr<Record<string, unknown>>(data.post_list);
  const seen = new Set<string>();
  const threads: TiebaThreadItem[] = [];

  for (const row of rawList) {
    if (!row || typeof row !== 'object') continue;
    const tid = String(row.tid || row.id || '').trim();
    if (!tid || tid === '0' || seen.has(tid)) continue;

    // Filter out ads, livestreams, and short-video threads cleanly
    if (row.is_ad === 1 || row.is_ad === '1' || row.is_livepost === 1 || row.is_livepost === '1') {
      continue;
    }
    if (Number(row.duration || 0) > 0 || Number(asObj(row.video_info).video_duration || 0) > 0) {
      continue;
    }
    const threadType = Number(row.thread_type || 0);
    if (threadType === 40 || threadType === 41) continue;

    const rawMedia = asArr<Record<string, unknown>>(row.media);
    if (
      rawMedia.some(
        (m) =>
          m?.type === 'flash' ||
          m?.type === 'video' ||
          Number(m?.type) === 5
      )
    ) {
      continue;
    }

    const title = decodeHtmlText(String(row.title || ''));
    const abstractRaw = decodeHtmlText(String(row.content || ''));
    if (!title && !abstractRaw) continue;

    const picUrls: string[] = [];
    const picSeen = new Set<string>();
    for (const m of rawMedia) {
      if (!m) continue;
      if (m.type !== 'pic' && Number(m.type) !== 3) continue;
      const u = upgradeHttps(
        String(m.small_pic || m.water_pic || m.big_pic || m.src_pic || m.origin_pic || '')
      );
      if (u && !picSeen.has(u)) {
        picSeen.add(u);
        picUrls.push(u);
      }
    }

    const fInfo = asObj(row.forum_info);
    const rawForumName = decodeHtmlText(
      String(row.forum_name || fInfo.forum_name || row.fname || fallbackKw || '')
    ).replace(/吧$/, '');
    const forumAvatar =
      upgradeHttps(String(fInfo.avatar || row.forum_avatar || '')) || undefined;
    const fid = String(row.forum_id || row.fid || '').trim() || undefined;

    const u = asObj(row.user || row.author);
    const authorId = String(u.user_id || u.id || row.author_id || '0').trim() || '0';
    const authorName =
      decodeHtmlText(
        String(u.show_nickname || u.name_show || u.user_name || u.name || '吧友')
      ) || '吧友';
    const authorAvatar = resolvePortraitUrl(
      String(u.portrait || u.portraith || '')
    );

    const createTime = Number(row.create_time || row.time || 0) || 0;
    const lastTime = Number(row.modified_time || row.time || row.create_time || 0) || 0;

    seen.add(tid);
    threads.push({
      tid,
      fid,
      forumName: rawForumName,
      forumAvatar,
      title: title || abstractRaw.slice(0, 56) || '无标题帖子',
      abstractText: abstractRaw && abstractRaw !== title ? abstractRaw : undefined,
      authorId,
      authorName,
      authorAvatar,
      replyNum: Number(row.post_num ?? row.reply_num ?? 0) || 0,
      agreeNum: Number(row.like_num ?? row.agree_num ?? 0) || 0,
      createTime,
      lastTime,
      previewImages: picUrls.slice(0, 3),
      totalImageCount: picUrls.length,
    });
  }

  const hasMore = Number(data.has_more ?? 0) === 1;
  return { threads, hasMore };
}

export function parseClientSearchPostPayload(
  payload: Record<string, unknown>,
  fallbackKw = ''
): { threads: TiebaThreadItem[]; hasMore: boolean } {
  const list = asArr<Record<string, unknown>>(payload.post_list);
  const pageObj = asObj(payload.page);
  const seen = new Set<string>();
  const threads: TiebaThreadItem[] = [];

  for (const r of list) {
    if (!r) continue;
    const tid = String(r.tid || '').trim();
    if (!tid || tid === '0' || seen.has(tid)) continue;
    if (Number(r.thread_type || 0) === 40 || Number(r.thread_type || 0) === 41) continue;

    const title = decodeHtmlText(String(r.title || ''));
    const content = decodeHtmlText(String(r.content || ''));
    if (!title && !content) continue;

    const a = asObj(r.author);
    const authorId = String(a.id || a.user_id || '0').trim() || '0';
    const authorName =
      decodeHtmlText(String(a.name_show || a.name || '吧友')) || '吧友';
    const forumName = decodeHtmlText(String(r.fname || fallbackKw || '')).replace(/吧$/, '');
    const ts = Number(r.time || 0) || 0;

    seen.add(tid);
    threads.push({
      tid,
      forumName,
      title: title || content.slice(0, 56) || '无标题帖子',
      abstractText: content && content !== title ? content : undefined,
      authorId,
      authorName,
      authorAvatar: resolvePortraitUrl(String(a.portrait || '')),
      replyNum: Number(r.post_num ?? r.reply_num ?? 0) || 0,
      agreeNum: Number(r.like_num ?? r.agree_num ?? 0) || 0,
      createTime: ts,
      lastTime: ts,
      previewImages: [],
      totalImageCount: 0,
    });
  }

  const hasMore =
    Number(pageObj.has_more ?? 0) === 1 ||
    (list.length >= 15 &&
      Number(pageObj.current_page || 1) < Number(pageObj.total_page || 1));
  return { threads, hasMore };
}

export function parseHotTopicsPayload(payload: Record<string, unknown>): TiebaHotTopic[] {
  const list = asArr<Record<string, unknown>>(asObj(asObj(payload.data).bang_topic).topic_list);
  return list
    .filter((item) => item && item.topic_name)
    .map((item) => ({
      topicId: String(item.topic_id || ''),
      topicName: String(item.topic_name || '').trim(),
      topicDesc: String(item.topic_desc || '').trim() || undefined,
      discussNum: Number(item.discuss_num || 0) || 0,
      tag: Number(item.tag || 0) || undefined,
      topicPic: upgradeHttps(String(item.topic_pic || '')) || undefined,
    }));
}

async function postTiebaClient(
  path: string,
  params: Record<string, string | number | undefined>,
  session?: TiebaSession | null
): Promise<Record<string, unknown>> {
  const bodyObj: Record<string, string> = {
    _client_type: '2',
    _client_version: TIEBA_CLIENT_VERSION,
  };
  if (session?.bduss) {
    bodyObj.BDUSS = session.bduss;
  }
  if (session?.stoken) {
    bodyObj.stoken = session.stoken;
  }
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      bodyObj[k] = String(v);
    }
  }
  bodyObj.sign = signTiebaParams(bodyObj);

  const encoded = Object.entries(bodyObj)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    'User-Agent': TIEBA_UA,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Pragma: 'no-cache',
  };
  if (session?.bduss) {
    headers.Cookie = session.stoken
      ? `BDUSS=${session.bduss}; STOKEN=${session.stoken}`
      : `BDUSS=${session.bduss}`;
  }

  const res = await fetch(`${TIEBA_CLIENT_BASE}${path}`, {
    method: 'POST',
    headers,
    body: encoded,
    cache: 'no-store',
  });

  const text = await res.text();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new TiebaApiError(`贴吧接口返回非 JSON 数据 (${res.status})`);
  }

  const errCode = String(parsed.error_code ?? '0');
  if (errCode !== '0' && errCode !== '') {
    const errMsg = String(parsed.error_msg || `贴吧接口错误 (${errCode})`);
    const isAuthError = errCode === '1' || errCode === '6' || errMsg.includes('登录');
    const needsWebVerify =
      errCode === '5' ||
      errCode === '220034' ||
      errCode === '230308' ||
      errCode === '340011' ||
      /验证|滑块|安全|频繁|vcode/i.test(errMsg) ||
      Boolean(asObj(parsed.info).need_vcode);
    throw new TiebaApiError(errMsg, { code: errCode, isAuthError, needsWebVerify });
  }
  return parsed;
}

export const tiebaApi = {
  async fetchBarThreads(params: {
    kw: string;
    page?: number;
    sortType?: 0 | 1 | 3; // 0=最新回复, 1=最新发布, 3=热门 (sort_type=5 is Baidu cross-bar recommendation feed!)
    goodOnly?: boolean;
    session?: TiebaSession | null;
  }) {
    const payload = await postTiebaClient(
      '/c/f/frs/page',
      {
        kw: params.kw,
        pn: params.page || 1,
        rn: 25,
        sort_type: params.sortType ?? 0,
        is_good: params.goodOnly ? 1 : 0,
      },
      params.session
    );
    return parseFrsPagePayload(payload, params.kw);
  },

  async fetchBarHotThreads(params: {
    kw: string;
    days?: TiebaBarHotDays;
    session?: TiebaSession | null;
    forceRefresh?: boolean;
  }): Promise<TiebaBarHotResult> {
    const cleanKw = (params.kw || '').trim();
    const days: TiebaBarHotDays = params.days ?? 1;
    const cacheKey = `${cleanKw.toLowerCase()}::${params.session?.uid || 'guest'}`;
    const nowMs = Date.now();

    if (!params.forceRefresh) {
      const cached = barHotPoolCache.get(cacheKey);
      if (cached && cached.expiresAt > nowMs) {
        const { threads, windowMatch } = rankBarHotThreads({
          pools: cached.pools,
          days,
        });
        return {
          bar: cached.bar,
          threads,
          windowMatch,
          officialHotSupported: cached.officialHotSupported,
        };
      }
      if (cached) {
        barHotPoolCache.delete(cacheKey);
      }
    }

    const fetchSpecs: Array<{ sort_type: 0 | 1 | 3; pn: number; rn: number }> = [
      { sort_type: 3, pn: 1, rn: 50 },
      { sort_type: 3, pn: 2, rn: 60 },
      { sort_type: 0, pn: 1, rn: 50 },
      { sort_type: 0, pn: 2, rn: 60 },
      { sort_type: 0, pn: 3, rn: 60 },
      { sort_type: 1, pn: 1, rn: 50 },
      { sort_type: 1, pn: 2, rn: 60 },
    ];

    const settled = await Promise.allSettled(
      fetchSpecs.map((spec) =>
        postTiebaClient(
          '/c/f/frs/page',
          {
            kw: cleanKw,
            pn: spec.pn,
            rn: spec.rn,
            sort_type: spec.sort_type,
            is_good: 0,
          },
          params.session
        )
      )
    );

    const fulfilled: Array<{
      spec: { sort_type: 0 | 1 | 3; pn: number; rn: number };
      payload: Record<string, unknown>;
    }> = [];
    let firstRejection: unknown;
    let hasRejection = false;

    for (let i = 0; i < settled.length; i++) {
      const res = settled[i];
      if (res.status === 'fulfilled') {
        fulfilled.push({ spec: fetchSpecs[i], payload: res.value });
      } else if (!hasRejection) {
        hasRejection = true;
        firstRejection = res.reason;
      }
    }

    if (fulfilled.length === 0) {
      if (hasRejection) {
        throw firstRejection;
      }
      throw new TiebaApiError('加载吧内热帖失败');
    }

    const officialHotSupported = fulfilled.some(({ payload }) =>
      hasOfficialBarHotTab(payload)
    );

    const parsedBars: TiebaBarInfo[] = [];
    const pools: Array<{ threads: TiebaThreadItem[]; isOfficialHot?: boolean }> = [];

    for (const { spec, payload } of fulfilled) {
      const parsed = parseFrsPagePayload(payload, cleanKw);
      parsedBars.push(parsed.bar);
      pools.push({
        threads: parsed.threads,
        isOfficialHot: spec.sort_type === 3 ? officialHotSupported : false,
      });
    }

    const bar = mergeBarMetadata(parsedBars, cleanKw);

    // Prune expired entries & cap cache size at BAR_HOT_POOL_CACHE_MAX_ENTRIES (15)
    barHotPoolCache.delete(cacheKey);
    for (const [k, entry] of barHotPoolCache.entries()) {
      if (entry.expiresAt <= Date.now()) {
        barHotPoolCache.delete(k);
      }
    }
    while (barHotPoolCache.size >= BAR_HOT_POOL_CACHE_MAX_ENTRIES) {
      const oldestKey = barHotPoolCache.keys().next().value;
      if (oldestKey !== undefined) {
        barHotPoolCache.delete(oldestKey);
      } else {
        break;
      }
    }
    barHotPoolCache.set(cacheKey, {
      expiresAt: Date.now() + BAR_HOT_POOL_CACHE_TTL_MS,
      bar,
      officialHotSupported,
      pools,
    });

    const { threads, windowMatch } = rankBarHotThreads({
      pools,
      days,
    });

    return {
      bar,
      threads,
      windowMatch,
      officialHotSupported,
    };
  },

  async searchThreads(params: {
    word: string;
    kw?: string;
    page?: number;
    sort?: TiebaSearchSort;
    session?: TiebaSession | null;
  }): Promise<{ threads: TiebaThreadItem[]; hasMore: boolean }> {
    const word = params.word.trim();
    const kw = (params.kw || '').trim().replace(/吧$/, '');
    const page = Math.max(1, params.page || 1);
    const sort: TiebaSearchSort = params.sort || 'relevance';
    if (!word) return { threads: [], hasMore: false };

    // 1. Primary: Tieba rich mobile thread search (/mo/q/search/thread) with images, avatars, reply & like counts
    try {
      const st = sort === 'latest' ? '1' : sort === 'hot' ? '2' : '5';
      const qs = new URLSearchParams({
        st,
        tt: '1',
        ct: '2',
        cv: TIEBA_CLIENT_VERSION,
        fname: kw,
        word,
        pn: String(page),
        rn: '20',
        _t: String(Date.now()),
      });
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        'Cache-Control': 'no-cache',
      };
      if (params.session?.bduss) {
        headers.Cookie = params.session.stoken
          ? `BDUSS=${params.session.bduss}; STOKEN=${params.session.stoken}`
          : `BDUSS=${params.session.bduss}`;
      }
      const res = await fetch(`${TIEBA_WEB_BASE}/mo/q/search/thread?${qs.toString()}`, {
        headers,
        cache: 'no-store',
      });
      if (res.ok) {
        const json = (await res.json()) as Record<string, unknown>;
        if (Number(json.no ?? -1) === 0 && json.data && typeof json.data === 'object') {
          return parseMoSearchThreadsPayload(json, kw);
        }
      }
    } catch {
      // Fall through cleanly to signed client /c/s/searchpost fallback
    }

    // 2. Fallback: signed Tieba client /c/s/searchpost endpoint
    const payload = await postTiebaClient(
      '/c/s/searchpost',
      {
        word,
        kw: kw || undefined,
        pn: page,
        rn: 20,
        only_thread: 1,
        sm: sort === 'latest' ? 1 : sort === 'hot' ? 2 : 0,
      },
      params.session
    );
    return parseClientSearchPostPayload(payload, kw);
  },

  async searchThreadsInBar(params: {
    kw: string;
    word: string;
    page?: number;
    session?: TiebaSession | null;
  }): Promise<TiebaThreadItem[]> {
    const res = await tiebaApi.searchThreads({
      word: params.word,
      kw: params.kw,
      page: params.page,
      sort: 'relevance',
      session: params.session,
    });
    return res.threads;
  },

  async fetchSmartRecommendedFeed(params: {
    page?: number;
    session?: TiebaSession | null;
    followedBarNames?: string[];
  }): Promise<TiebaThreadItem[]> {
    const page = params.page || 1;
    // 1. Logged-in personalized pure text+image feed
    if (params.session?.bduss) {
      try {
        const payload = await postTiebaClient(
          '/c/f/excellent/personalized',
          {
            load_type: page === 1 ? 1 : 2,
            page_thread_count: 20,
            pn: page,
            tag_code: 0,
          },
          params.session
        );
        const items = parsePersonalizedFeedPayload(payload);
        if (items.length >= 4) {
          return items;
        }
      } catch {
        // Fall through cleanly to followed/curated pure text+image aggregation
      }
    }

    // 2. Fallback / Guest mode: aggregate pure text+image threads from followed or curated active bars
    const sourceBars =
      params.followedBarNames && params.followedBarNames.length >= 2
        ? params.followedBarNames.slice(0, 6)
        : GUEST_FEED_BARS;

    const results = await Promise.allSettled(
      sourceBars.map((kw) =>
        postTiebaClient('/c/f/frs/page', { kw, pn: page, rn: 12, sort_type: 0 }, params.session).then(
          (p) => parseFrsPagePayload(p, kw).threads
        )
      )
    );

    const buckets: TiebaThreadItem[][] = [];
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.length > 0) {
        buckets.push(r.value.filter((t) => !t.isTop));
      }
    }

    // Round-robin interleave so every bar gets fresh, balanced exposure
    const merged: TiebaThreadItem[] = [];
    const seen = new Set<string>();
    const maxLen = buckets.reduce((m, b) => Math.max(m, b.length), 0);
    for (let i = 0; i < maxLen; i++) {
      for (const b of buckets) {
        const item = b[i];
        if (item && !seen.has(item.tid)) {
          seen.add(item.tid);
          merged.push(item);
        }
      }
    }
    return merged;
  },

  async fetchHotTopics(): Promise<TiebaHotTopic[]> {
    const res = await fetch(`${TIEBA_WEB_BASE}/hottopic/browse/topicList?_t=${Date.now()}`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Cache-Control': 'no-cache' },
      cache: 'no-store',
    });
    const json = (await res.json()) as Record<string, unknown>;
    return parseHotTopicsPayload(json);
  },

  async fetchHotTopicThreads(params: {
    topicId?: string;
    topicName: string;
    page?: number;
    sortType?: 0 | 1; // 0=综合热门(默认,同官方App), 1=最新发布
    session?: TiebaSession | null;
  }): Promise<{ threads: TiebaThreadItem[]; hasMore: boolean }> {
    const page = params.page || 1;
    const sortType = params.sortType ?? 0;

    // 1. Primary: Tieba's official hot topic curated JSON API (same feed as official Tieba App)
    try {
      const qs = new URLSearchParams();
      if (params.topicId && /^\d+$/.test(params.topicId)) {
        qs.set('topic_id', params.topicId);
      }
      qs.set('topic_name', params.topicName.trim());
      qs.set('sort_type', String(sortType));
      qs.set('page_no', String(page));
      qs.set('page_size', '20');
      qs.set('_t', String(Date.now()));

      const res = await fetch(`${TIEBA_WEB_BASE}/hottopic/browse/getTopicRelateThread?${qs.toString()}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'Cache-Control': 'no-cache',
        },
        cache: 'no-store',
      });
      if (res.ok) {
        const json = (await res.json()) as Record<string, unknown>;
        const parsed = parseHotTopicRelateThreads(json, params.topicName);
        if (parsed.threads.length > 0 || page > 1) {
          return parsed;
        }
      }
    } catch {
      // Fall through cleanly to global search fallback
    }

    // 2. Fallback: global search across all bars sorted by relevance (sm=0) if topic_id API returned empty
    try {
      const payload = await postTiebaClient(
        '/c/s/searchpost',
        {
          word: params.topicName.trim(),
          pn: page,
          rn: 20,
          only_thread: 1,
          sm: sortType === 1 ? 1 : 0,
        },
        params.session
      );
      const list = asArr<Record<string, unknown>>(payload.post_list);
      const threads: TiebaThreadItem[] = list
        .filter((r) => r && r.tid && r.title)
        .map((r) => ({
          tid: String(r.tid),
          forumName: String(r.fname || '贴吧热议'),
          title: String(r.title || '无标题').replace(/<\/?em>/gi, '').trim(),
          abstractText: String(r.content || '').replace(/<\/?em>/gi, '').trim() || undefined,
          authorId: '0',
          authorName: String(asObj(r.author).name_show || asObj(r.author).name || '吧友'),
          replyNum: Number(r.reply_num || 0) || 0,
          agreeNum: 0,
          createTime: Number(r.time || 0) || 0,
          lastTime: Number(r.time || 0) || 0,
          previewImages: [],
          totalImageCount: 0,
        }));
      return { threads, hasMore: threads.length >= 10 };
    } catch {
      return { threads: [], hasMore: false };
    }
  },

  async searchBars(keyword: string): Promise<TiebaBarInfo[]> {
    const q = keyword.trim();
    if (!q) return [];
    const res = await fetch(
      `${TIEBA_WEB_BASE}/suggestion?query=${encodeURIComponent(q)}&ie=utf-8&_t=${Date.now()}`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, cache: 'no-store' }
    );
    const json = (await res.json()) as Record<string, unknown>;
    const list = asArr<Record<string, unknown>>(asObj(json.query_match).search_data);
    return list
      .filter((item) => item && item.fname)
      .map((item) => ({
        id: String(item.forum_id || ''),
        name: String(item.fname || ''),
        avatar: upgradeHttps(String(item.fpic || '')) || undefined,
        slogan: String(item.forum_desc || '').trim() || undefined,
        memberNum: Number(item.member_num || 0) || undefined,
        postNum: Number(item.thread_num || 0) || undefined,
      }));
  },

  async fetchThreadDetail(params: {
    tid: string;
    page?: number;
    lzOnly?: boolean;
    reverse?: boolean;
    sortMode?: 'hot' | 'asc' | 'desc';
    session?: TiebaSession | null;
  }): Promise<TiebaThreadDetail> {
    const requestedPage = params.page || 1;
    const rParam =
      params.sortMode === 'hot'
        ? 2
        : params.sortMode === 'desc'
          ? 1
          : params.sortMode === 'asc'
            ? 0
            : params.reverse
              ? 1
              : 0;
    const payload = await postTiebaClient(
      '/c/f/pb/page',
      {
        _client_version: TIEBA_PB_CLIENT_VERSION,
        kz: params.tid,
        pn: requestedPage,
        rn: 25,
        lz: params.lzOnly ? 1 : 0,
        r: rParam,
        with_floor: 1,
        floor_rn: 4,
      },
      params.session
    );
    const parsed = parsePbPagePayload(payload, params.tid);

    // Baidu's server returns empty post_list on pn >= 2 when r=2 is requested on a thread
    // that does not support hot sorting (pb_sort_info lacks sort_type=2). Fall back to r=0 cleanly!
    if (rParam === 2 && parsed.posts.length === 0 && (requestedPage > 1 || parsed.supportsHotSort === false)) {
      const fallbackPayload = await postTiebaClient(
        '/c/f/pb/page',
        {
          _client_version: TIEBA_PB_CLIENT_VERSION,
          kz: params.tid,
          pn: requestedPage,
          rn: 25,
          lz: params.lzOnly ? 1 : 0,
          r: 0,
          with_floor: 1,
          floor_rn: 4,
        },
        params.session
      );
      return parsePbPagePayload(fallbackPayload, params.tid);
    }

    return parsed;
  },

  async fetchSubFloor(params: {
    tid: string;
    pid: string;
    page?: number;
    session?: TiebaSession | null;
  }) {
    const payload = await postTiebaClient(
      '/c/f/pb/floor',
      {
        _client_version: TIEBA_PB_CLIENT_VERSION,
        kz: params.tid,
        pid: params.pid,
        pn: params.page || 1,
      },
      params.session
    );
    return parseSubFloorPayload(payload);
  },

  async verifyLogin(bduss: string, stoken?: string): Promise<TiebaSession> {
    const tempSession: TiebaSession = { bduss, stoken, updatedAt: Date.now() };
    const payload = await postTiebaClient('/c/s/login', { bdusstoken: bduss }, tempSession);
    const user = asObj(payload.user);
    const anti = asObj(payload.anti);
    const uid = String(user.id || '');
    const portrait = String(user.portrait || '');
    const username = String(user.name_show || user.name || (uid ? `贴吧用户 ${uid}` : '贴吧用户'));
    return {
      bduss,
      stoken,
      tbs: String(anti.tbs || ''),
      uid,
      username,
      portrait,
      avatar: resolvePortraitUrl(portrait),
      updatedAt: Date.now(),
    };
  },

  async fetchFollowedBars(session: TiebaSession): Promise<TiebaBarInfo[]> {
    const all: TiebaBarInfo[] = [];
    const seen = new Set<string>();
    for (let pageNo = 1; pageNo <= 5; pageNo++) {
      const payload = await postTiebaClient(
        '/c/f/forum/like',
        {
          friend_uid: session.uid || '',
          page_no: pageNo,
          page_size: 100,
        },
        session
      );
      const forumList = asObj(payload.forum_list);
      const batch = [
        ...asArr<Record<string, unknown>>(forumList['non-gconforum']),
        ...asArr<Record<string, unknown>>(forumList.gconforum),
      ];
      if (batch.length === 0) break;
      for (const f of batch) {
        const name = String(f.name || '').trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        all.push({
          id: String(f.id || ''),
          name,
          avatar: upgradeHttps(String(f.avatar || '')) || undefined,
          slogan: String(f.slogan || '').trim() || undefined,
          levelId: Number(f.level_id || 1) || 1,
          levelName: String(f.level_name || '').trim() || undefined,
          curScore: Number(f.cur_score || 0) || 0,
          isLiked: true,
          isSigned: Number(f.is_sign || 0) === 1,
        });
      }
      if (Number(payload.has_more || 0) !== 1) break;
    }
    return all.sort((a, b) => (b.curScore || 0) - (a.curScore || 0));
  },

  async fetchTbs(session: TiebaSession): Promise<string> {
    if (session.tbs) return session.tbs;
    const res = await fetch(`${TIEBA_WEB_BASE}/dc/common/tbs`, {
      headers: {
        Cookie: `BDUSS=${session.bduss}`,
        'User-Agent': 'Mozilla/5.0',
      },
      cache: 'no-store',
    });
    const j = (await res.json()) as Record<string, unknown>;
    return String(j.tbs || '');
  },

  async signBar(
    session: TiebaSession,
    kw: string,
    tbs?: string
  ): Promise<'signed' | 'already' | 'ratelimit' | 'auth' | 'failed'> {
    try {
      const resolvedTbs = tbs || (await tiebaApi.fetchTbs(session));
      await postTiebaClient(
        '/c/c/forum/sign',
        { kw, tbs: resolvedTbs },
        session
      );
      return 'signed';
    } catch (err) {
      if (err instanceof TiebaApiError) {
        if (err.code === '160002' || err.message.includes('已经签过')) {
          return 'already';
        }
        if (err.isAuthError) {
          return 'auth';
        }
        if (
          err.needsWebVerify ||
          err.code === '340011' ||
          err.code === '160004' ||
          err.code === '110002' ||
          /频繁|过快|验证|限制/.test(err.message)
        ) {
          return 'ratelimit';
        }
      }
      return 'failed';
    }
  },

  async signAllBars(
    session: TiebaSession,
    bars: TiebaBarInfo[],
    onProgress?: (done: number, total: number, currentBar: string) => void
  ): Promise<TiebaSignSummary> {
    const tbs = await tiebaApi.fetchTbs(session).catch(() => session.tbs || '');
    let signed = 0;
    let alreadySigned = 0;
    let failed = 0;
    let skippedAlready = 0;
    let consecutiveFails = 0;
    let stoppedReason: string | undefined;

    const batch = bars.slice(0, 60);
    const pending: TiebaBarInfo[] = [];
    for (const b of batch) {
      if (b.isSigned) {
        skippedAlready++;
        alreadySigned++;
      } else {
        pending.push(b);
      }
    }

    for (let i = 0; i < pending.length; i++) {
      const b = pending[i];
      onProgress?.(i + 1, pending.length, b.name);
      const outcome = await tiebaApi.signBar(session, b.name, tbs);
      if (outcome === 'signed') {
        signed++;
        consecutiveFails = 0;
      } else if (outcome === 'already') {
        alreadySigned++;
        consecutiveFails = 0;
      } else if (outcome === 'auth') {
        failed++;
        stoppedReason = '登录凭证已失效，已自动停止签到以保护账号';
        break;
      } else if (outcome === 'ratelimit') {
        failed++;
        stoppedReason = '检测到贴吧频率限制/验证提示，已自动熔断停止';
        break;
      } else {
        failed++;
        consecutiveFails++;
        if (consecutiveFails >= 3) {
          stoppedReason = '连续失败 3 次，已自动停止剩余签到以防风控';
          break;
        }
      }

      if (i + 1 < pending.length) {
        // Human-like randomized 900–1600ms delay between sequential signs
        const delayMs = 900 + Math.floor(Math.random() * 700);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    return {
      total: batch.length,
      signed,
      alreadySigned,
      failed,
      skippedAlready,
      stoppedReason,
      dayKey: getBjtDayKey(),
      updatedAt: Date.now(),
    };
  },

  async fetchCloudBookmarks(
    session: TiebaSession,
    offset = 0,
    rn = 30
  ): Promise<TiebaSavedThread[]> {
    const payload = await postTiebaClient(
      '/c/f/post/threadstore',
      {
        offset,
        rn,
        user_id: session.uid || '',
      },
      session
    );
    return parseCloudBookmarksPayload(payload);
  },

  async addCloudBookmark(session: TiebaSession, tid: string, pid = '0'): Promise<void> {
    const tbs = await tiebaApi.fetchTbs(session);
    await postTiebaClient(
      '/c/c/post/addstore',
      {
        tbs,
        data: JSON.stringify([{ tid, pid: pid || '0', status: 1 }]),
      },
      session
    );
  },

  async removeCloudBookmark(session: TiebaSession, tid: string): Promise<void> {
    const tbs = await tiebaApi.fetchTbs(session);
    await postTiebaClient(
      '/c/c/post/rmstore',
      {
        tbs,
        tid,
      },
      session
    );
  },

  async resolveForumId(kw: string, session?: TiebaSession | null): Promise<string> {
    const res = await postTiebaClient(
      '/c/f/frs/page',
      { kw, pn: 1, rn: 1, sort_type: 0 },
      session
    );
    return String(asObj(res.forum).id || '');
  },

  async uploadPicture(params: {
    session: TiebaSession;
    uri: string;
    fileName?: string;
    mimeType?: string;
    fid?: string;
    width?: number;
    height?: number;
  }): Promise<TiebaUploadedImage> {
    if (!params.session?.bduss) {
      throw new TiebaApiError('上传图片需要登录百度贴吧账号', { isAuthError: true });
    }
    const tbs = await tiebaApi.fetchTbs(params.session);
    const rawExt = (params.fileName || params.uri).toLowerCase();
    const mime =
      params.mimeType ||
      (rawExt.includes('.png')
        ? 'image/png'
        : rawExt.includes('.gif')
          ? 'image/gif'
          : rawExt.includes('.webp')
            ? 'image/webp'
            : 'image/jpeg');
    const ext =
      mime === 'image/png'
        ? 'png'
        : mime === 'image/gif'
          ? 'gif'
          : mime === 'image/webp'
            ? 'webp'
            : 'jpg';
    const fileName = params.fileName || `tieba_${Date.now()}.${ext}`;
    const cookieHeader = params.session.stoken
      ? `BDUSS=${params.session.bduss}; STOKEN=${params.session.stoken}`
      : `BDUSS=${params.session.bduss}`;

    const form = new FormData();
    form.append('file', {
      uri: params.uri,
      name: fileName,
      type: mime,
    } as unknown as Blob);

    const uploadUrl =
      `https://uploadphotos.baidu.com/upload/pic?tbs=${encodeURIComponent(tbs)}` +
      `&fid=${encodeURIComponent(params.fid || '0')}&save_yun_album=1`;

    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        Referer: 'https://tieba.baidu.com/',
        Origin: 'https://tieba.baidu.com',
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      },
      body: form,
    });

    const text = await res.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new TiebaApiError(`百度图床返回异常 (${res.status})`, { needsWebVerify: true });
    }

    const errNo = Number(parsed.err_no ?? parsed.error_code ?? 0);
    const info = asObj(parsed.info || parsed.data);
    const picId = String(info.pic_id_encode || info.pic_id || '').trim();
    if (errNo !== 0 || !picId) {
      const errMsg = String(
        parsed.err_msg || parsed.error_msg || `图片上传未通过 (code=${errNo})`
      );
      throw new TiebaApiError(errMsg, {
        code: String(errNo),
        needsWebVerify: true,
      });
    }

    const width = Math.max(1, Math.round(Number(info.fullpic_width || info.width || params.width || 800)));
    const height = Math.max(1, Math.round(Number(info.fullpic_height || info.height || params.height || 600)));
    const previewUrl =
      upgradeHttps(String(info.pic_water || info.fullpic_url || '')) ||
      `https://tiebapic.baidu.com/tieba/pic/item/${picId}.jpg`;

    return {
      picId,
      width,
      height,
      previewUrl,
    };
  },

  async createThread(params: {
    session: TiebaSession;
    kw: string;
    fid?: string;
    title: string;
    content: string;
  }): Promise<{ tid?: string }> {
    const tbs = await tiebaApi.fetchTbs(params.session);
    const fid = params.fid || (await tiebaApi.resolveForumId(params.kw, params.session));
    if (!fid) {
      throw new TiebaApiError(`未找到「${params.kw}吧」信息，请重试`);
    }
    const payload = await postTiebaClient(
      '/c/c/thread/add',
      {
        anonymous: 1,
        can_no_forum: 0,
        content: params.content,
        fid,
        from: 'tieba',
        is_feedback: 0,
        is_ntitle: 0,
        kw: params.kw,
        tbs,
        title: params.title,
        vcode_tag: 12,
      },
      params.session
    );
    return { tid: payload.tid ? String(payload.tid) : undefined };
  },

  async replyToThread(params: {
    session: TiebaSession;
    kw: string;
    fid?: string;
    tid: string;
    content: string;
  }): Promise<{ pid?: string }> {
    const tbs = await tiebaApi.fetchTbs(params.session);
    const fid = params.fid || (await tiebaApi.resolveForumId(params.kw, params.session));
    const payload = await postTiebaClient(
      '/c/c/post/add',
      {
        anonymous: 1,
        content: params.content,
        fid,
        is_ad: 0,
        kw: params.kw,
        tbs,
        tid: params.tid,
        vcode_tag: 12,
      },
      params.session
    );
    return { pid: payload.pid ? String(payload.pid) : undefined };
  },

  async replyToSubFloor(params: {
    session: TiebaSession;
    kw: string;
    fid?: string;
    tid: string;
    quotePid: string;
    replySpid?: string;
    replyToAuthor?: string;
    content: string;
  }): Promise<{ pid?: string }> {
    const tbs = await tiebaApi.fetchTbs(params.session);
    const fid = params.fid || (await tiebaApi.resolveForumId(params.kw, params.session));
    const bodyText =
      params.replyToAuthor && !params.content.startsWith('回复 ')
        ? `回复 ${params.replyToAuthor} :${params.content}`
        : params.content;
    const payload = await postTiebaClient(
      '/c/c/post/add',
      {
        anonymous: 1,
        content: bodyText,
        fid,
        is_ad: 0,
        kw: params.kw,
        quote_id: params.quotePid,
        repostid: params.replySpid || params.quotePid,
        tbs,
        tid: params.tid,
        vcode_tag: 12,
      },
      params.session
    );
    return { pid: payload.pid ? String(payload.pid) : undefined };
  },

  /**
   * Best-effort cloud dislike feedback to Baidu's personalized feed engine.
   * Local hiding/blocking is always enforced immediately regardless of network outcome.
   */
  async submitDislike(params: {
    session: TiebaSession;
    tid: string;
    fid?: string;
    reason?: 'dislike' | 'block_bar' | 'block_author';
  }): Promise<void> {
    const dislikeIds = params.reason === 'block_bar' ? '2' : '1';
    const dislikePayload = JSON.stringify([
      {
        tid: params.tid,
        dislike_ids: dislikeIds,
        fid: params.fid || '0',
        click_time: Math.floor(Date.now() / 1000),
      },
    ]);
    await postTiebaClient(
      '/c/c/excellent/submitDislike',
      {
        dislike: dislikePayload,
        dislike_from: 'homepage',
      },
      params.session
    );
  },

  async fetchMessages(
    session: TiebaSession,
    kind: 'reply' | 'at',
    page = 1
  ): Promise<TiebaMessageItem[]> {
    const path = kind === 'reply' ? '/c/u/feed/replyme' : '/c/u/feed/atme';
    const payload = await postTiebaClient(path, { pn: page }, session);
    const list = asArr<Record<string, unknown>>(
      kind === 'reply' ? payload.reply_list : payload.at_list
    );
    return list.map((item, idx) => {
      const replyer = asObj(item.replyer || item.quote_user) as RawUserRecord;
      return {
        id: `${kind}_${item.post_id || item.thread_id || idx}_${item.time || idx}`,
        kind,
        tid: String(item.thread_id || ''),
        pid: item.post_id ? String(item.post_id) : undefined,
        forumName: String(item.fname || ''),
        title: String(item.title || '帖子回复'),
        content: String(item.content || '').trim(),
        authorId: replyer.id ? String(replyer.id) : undefined,
        authorName: String(replyer.name_show || replyer.name || '吧友'),
        authorAvatar: resolvePortraitUrl(String(replyer.portrait || '')),
        time: Number(item.time || 0) || 0,
      };
    });
  },

  async fetchUserProfile(
    uid: string,
    session?: TiebaSession | null
  ): Promise<{ profile: TiebaUserProfile; initialPosts: TiebaUserPostItem[] }> {
    const payload = await postTiebaClient(
      '/c/u/user/profile',
      {
        uid,
        need_post_count: 1,
        has_plist: 1,
        pn: 1,
        rn: 20,
      },
      session
    );
    return parseUserProfilePayload(payload, uid);
  },

  async fetchUserPosts(params: {
    uid: string;
    isThread: boolean;
    page?: number;
    session?: TiebaSession | null;
  }): Promise<TiebaUserPostItem[]> {
    const payload = await postTiebaClient(
      '/c/u/feed/userpost',
      {
        uid: params.uid,
        is_thread: params.isThread ? 1 : 0,
        pn: params.page || 1,
        rn: 20,
        need_content: 1,
      },
      params.session
    );
    return parseUserPostListPayload(payload, params.isThread);
  },

  async toggleFollowUser(params: {
    session: TiebaSession;
    portrait: string;
    follow: boolean;
  }): Promise<void> {
    const tbs = await tiebaApi.fetchTbs(params.session);
    const path = params.follow ? '/c/c/user/follow' : '/c/c/user/unfollow';
    await postTiebaClient(
      path,
      {
        portrait: params.portrait,
        tbs,
        in_live: 0,
        from_type: 1,
      },
      params.session
    );
  },
};
