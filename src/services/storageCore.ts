import {
  clampCardOpacity,
  DEFAULT_BACKGROUND_PREF,
  DEFAULT_CARD_OPACITY,
  type BackgroundPreference,
} from '../constants/tiebaTheme';
import type {
  PrevPageLanding,
  ThemeMode,
  TiebaBarInfo,
  TiebaFavoriteSticker,
  TiebaHistoryItem,
  TiebaSavedThread,
  TiebaSession,
  TiebaSignSummary,
} from '../types/tieba';

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const KEYS = {
  SESSION: 'tieba_session_v1',
  THEME: 'tieba_theme_v1',
  BG_PREF: 'tieba_bg_pref_v1',
  CARD_OPACITY: 'tieba_card_opacity_v1',
  AUTO_SIGN: 'tieba_auto_sign_v1',
  SIGN_SUMMARY: 'tieba_sign_summary_v1',
  VISITED_BARS: 'tieba_visited_bars_v1',
  HISTORY: 'tieba_history_v1',
  SAVED_THREADS: 'tieba_saved_threads_v1',
  BLOCKED_KEYWORDS: 'tieba_blocked_kw_v1',
  BLOCKED_BARS: 'tieba_blocked_bars_v1',
  BLOCKED_AUTHORS: 'tieba_blocked_authors_v1',
  DISLIKED_TIDS: 'tieba_disliked_tids_v1',
  MSG_READ_TS: 'tieba_msg_read_ts_v1',
  UPDATE_CUSTOM_MIRROR: 'tieba_update_custom_mirror_v1',
  FAVORITE_STICKERS: 'tieba_favorite_stickers_v1',
  PREV_PAGE_LANDING: 'tieba_prev_page_landing_v1',
};

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function createTiebaStorage(kv: KeyValueStorage) {
  return {
    async loadSession(): Promise<TiebaSession | null> {
      return safeJsonParse<TiebaSession | null>(await kv.getItem(KEYS.SESSION), null);
    },
    async saveSession(session: TiebaSession): Promise<void> {
      await kv.setItem(KEYS.SESSION, JSON.stringify(session));
    },
    async clearSession(): Promise<void> {
      await kv.removeItem(KEYS.SESSION);
    },

    async loadThemeMode(): Promise<ThemeMode> {
      const v = await kv.getItem(KEYS.THEME);
      return v === 'light' ||
        v === 'dark' ||
        v === 'system' ||
        v === 'warm-light' ||
        v === 'warm-dark'
        ? v
        : 'system';
    },
    async saveThemeMode(mode: ThemeMode): Promise<void> {
      await kv.setItem(KEYS.THEME, mode);
    },

    async loadBackgroundPref(): Promise<BackgroundPreference> {
      const parsed = safeJsonParse<BackgroundPreference | null>(
        await kv.getItem(KEYS.BG_PREF),
        null
      );
      if (parsed && (parsed.kind === 'preset' || parsed.kind === 'custom')) {
        return parsed;
      }
      return DEFAULT_BACKGROUND_PREF;
    },
    async saveBackgroundPref(pref: BackgroundPreference): Promise<void> {
      await kv.setItem(KEYS.BG_PREF, JSON.stringify(pref));
    },

    async loadCardOpacity(): Promise<number> {
      const raw = await kv.getItem(KEYS.CARD_OPACITY);
      if (!raw) return DEFAULT_CARD_OPACITY;
      return clampCardOpacity(Number(raw));
    },
    async saveCardOpacity(opacity: number): Promise<void> {
      await kv.setItem(KEYS.CARD_OPACITY, String(clampCardOpacity(opacity)));
    },

    async loadAutoSign(): Promise<boolean> {
      const v = await kv.getItem(KEYS.AUTO_SIGN);
      return v === null ? true : v === '1';
    },
    async saveAutoSign(enabled: boolean): Promise<void> {
      await kv.setItem(KEYS.AUTO_SIGN, enabled ? '1' : '0');
    },

    async loadSignSummary(): Promise<TiebaSignSummary | null> {
      return safeJsonParse<TiebaSignSummary | null>(await kv.getItem(KEYS.SIGN_SUMMARY), null);
    },
    async saveSignSummary(summary: TiebaSignSummary): Promise<void> {
      await kv.setItem(KEYS.SIGN_SUMMARY, JSON.stringify(summary));
    },

    async loadVisitedBars(): Promise<TiebaBarInfo[]> {
      return safeJsonParse<TiebaBarInfo[]>(await kv.getItem(KEYS.VISITED_BARS), []);
    },
    async recordVisitedBar(bar: TiebaBarInfo): Promise<TiebaBarInfo[]> {
      const prev = await this.loadVisitedBars();
      const filtered = prev.filter((b) => b.name !== bar.name);
      const next = [bar, ...filtered].slice(0, 16);
      await kv.setItem(KEYS.VISITED_BARS, JSON.stringify(next));
      return next;
    },
    async clearVisitedBars(): Promise<void> {
      await kv.removeItem(KEYS.VISITED_BARS);
    },

    async loadHistory(): Promise<TiebaHistoryItem[]> {
      return safeJsonParse<TiebaHistoryItem[]>(await kv.getItem(KEYS.HISTORY), []);
    },
    async recordHistory(item: TiebaHistoryItem): Promise<TiebaHistoryItem[]> {
      const prev = await this.loadHistory();
      const next = [item, ...prev.filter((h) => h.tid !== item.tid)].slice(0, 120);
      await kv.setItem(KEYS.HISTORY, JSON.stringify(next));
      return next;
    },
    async removeHistory(tid: string): Promise<TiebaHistoryItem[]> {
      const prev = await this.loadHistory();
      const next = prev.filter((h) => h.tid !== tid);
      await kv.setItem(KEYS.HISTORY, JSON.stringify(next));
      return next;
    },
    async clearHistory(): Promise<void> {
      await kv.removeItem(KEYS.HISTORY);
    },

    async loadSavedThreads(): Promise<TiebaSavedThread[]> {
      return safeJsonParse<TiebaSavedThread[]>(await kv.getItem(KEYS.SAVED_THREADS), []);
    },
    async toggleSavedThread(item: TiebaSavedThread): Promise<TiebaSavedThread[]> {
      const prev = await this.loadSavedThreads();
      const exists = prev.some((s) => s.tid === item.tid);
      const next = exists
        ? prev.filter((s) => s.tid !== item.tid)
        : [item, ...prev].slice(0, 200);
      await kv.setItem(KEYS.SAVED_THREADS, JSON.stringify(next));
      return next;
    },

    async loadBlockedKeywords(): Promise<string[]> {
      return safeJsonParse<string[]>(await kv.getItem(KEYS.BLOCKED_KEYWORDS), []);
    },
    async saveBlockedKeywords(keywords: string[]): Promise<void> {
      const clean = [...new Set(keywords.map((k) => k.trim()).filter(Boolean))];
      await kv.setItem(KEYS.BLOCKED_KEYWORDS, JSON.stringify(clean));
    },

    async loadBlockedBars(): Promise<string[]> {
      return safeJsonParse<string[]>(await kv.getItem(KEYS.BLOCKED_BARS), []);
    },
    async saveBlockedBars(bars: string[]): Promise<void> {
      const clean = [...new Set(bars.map((b) => b.trim()).filter(Boolean))];
      await kv.setItem(KEYS.BLOCKED_BARS, JSON.stringify(clean));
    },

    async loadBlockedAuthors(): Promise<string[]> {
      return safeJsonParse<string[]>(await kv.getItem(KEYS.BLOCKED_AUTHORS), []);
    },
    async saveBlockedAuthors(authors: string[]): Promise<void> {
      const clean = [...new Set(authors.map((a) => a.trim()).filter(Boolean))];
      await kv.setItem(KEYS.BLOCKED_AUTHORS, JSON.stringify(clean));
    },

    async loadDislikedTids(): Promise<string[]> {
      return safeJsonParse<string[]>(await kv.getItem(KEYS.DISLIKED_TIDS), []);
    },
    async saveDislikedTids(tids: string[]): Promise<void> {
      const clean = [...new Set(tids.map((t) => t.trim()).filter(Boolean))].slice(0, 300);
      await kv.setItem(KEYS.DISLIKED_TIDS, JSON.stringify(clean));
    },

    async loadMsgReadTs(): Promise<number> {
      const raw = await kv.getItem(KEYS.MSG_READ_TS);
      return raw ? Number(raw) || 0 : 0;
    },
    async saveMsgReadTs(ts: number): Promise<void> {
      await kv.setItem(KEYS.MSG_READ_TS, String(ts));
    },

    async loadCustomUpdateMirror(): Promise<string> {
      return ((await kv.getItem(KEYS.UPDATE_CUSTOM_MIRROR)) || '').trim();
    },
    async saveCustomUpdateMirror(mirror: string): Promise<void> {
      const clean = mirror.trim();
      if (!clean) {
        await kv.removeItem(KEYS.UPDATE_CUSTOM_MIRROR);
        return;
      }
      await kv.setItem(KEYS.UPDATE_CUSTOM_MIRROR, clean);
    },

    async loadFavoriteStickers(): Promise<TiebaFavoriteSticker[]> {
      return safeJsonParse<TiebaFavoriteSticker[]>(
        await kv.getItem(KEYS.FAVORITE_STICKERS),
        []
      );
    },
    async saveFavoriteStickers(stickers: TiebaFavoriteSticker[]): Promise<void> {
      await kv.setItem(KEYS.FAVORITE_STICKERS, JSON.stringify(stickers.slice(0, 120)));
    },

    async loadPrevPageLanding(): Promise<PrevPageLanding> {
      const raw = await kv.getItem(KEYS.PREV_PAGE_LANDING);
      return raw === 'top' ? 'top' : 'bottom';
    },
    async savePrevPageLanding(pref: PrevPageLanding): Promise<void> {
      await kv.setItem(KEYS.PREV_PAGE_LANDING, pref === 'top' ? 'top' : 'bottom');
    },
  };
}
