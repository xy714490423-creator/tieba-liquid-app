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

function safeJsonParseObject<T extends object>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
    return null;
  } catch {
    return null;
  }
}

function safeJsonParseArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function safeJsonParseStringArray(raw: string | null): string[] {
  return safeJsonParseArray<unknown>(raw).filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0
  );
}

function parseValidSession(raw: string | null): TiebaSession | null {
  const parsed = safeJsonParseObject<TiebaSession>(raw);
  if (!parsed || typeof parsed.bduss !== 'string' || !parsed.bduss.trim()) {
    return null;
  }
  return parsed;
}

async function safeGetItem(store: KeyValueStorage, key: string): Promise<string | null> {
  try {
    return await store.getItem(key);
  } catch {
    return null;
  }
}

async function safeSetItem(store: KeyValueStorage, key: string, value: string): Promise<boolean> {
  try {
    await store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

async function safeRemoveItem(store: KeyValueStorage, key: string): Promise<boolean> {
  try {
    await store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function createTiebaStorage(kv: KeyValueStorage, secureKv?: KeyValueStorage) {
  // Per-key serialization queues prevent concurrent read-modify-write lost updates
  const keyQueues = new Map<string, Promise<unknown>>();

  function runSerialized<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = keyQueues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    const cleanup = next.finally(() => {
      if (keyQueues.get(key) === cleanup) {
        keyQueues.delete(key);
      }
    });
    keyQueues.set(key, cleanup);
    return next;
  }

  return {
    async loadSession(): Promise<TiebaSession | null> {
      return runSerialized(KEYS.SESSION, async () => {
        if (secureKv) {
          const secureRaw = await safeGetItem(secureKv, KEYS.SESSION);
          const secureSession = parseValidSession(secureRaw);
          const legacyRaw = await safeGetItem(kv, KEYS.SESSION);

          if (secureSession) {
            // Wipe any lingering plaintext copy of BDUSS/STOKEN/tbs from AsyncStorage
            if (legacyRaw !== null) {
              await safeRemoveItem(kv, KEYS.SESSION);
            }
            return secureSession;
          }

          // Auto-migrate legacy plaintext session into hardware-backed AndroidKeyStore
          const legacySession = parseValidSession(legacyRaw);
          if (legacySession) {
            const migrated = await safeSetItem(
              secureKv,
              KEYS.SESSION,
              JSON.stringify(legacySession)
            );
            if (migrated) {
              await safeRemoveItem(kv, KEYS.SESSION);
            }
            return legacySession;
          }

          if (legacyRaw !== null) {
            await safeRemoveItem(kv, KEYS.SESSION);
          }
          return null;
        }

        return parseValidSession(await safeGetItem(kv, KEYS.SESSION));
      });
    },

    async saveSession(session: TiebaSession): Promise<void> {
      return runSerialized(KEYS.SESSION, async () => {
        const payload = JSON.stringify(session);
        if (secureKv) {
          const ok = await safeSetItem(secureKv, KEYS.SESSION, payload);
          if (ok) {
            // Ensure no plaintext copy remains in AsyncStorage
            await safeRemoveItem(kv, KEYS.SESSION);
            return;
          }
          // KeyStore write failed: remove any stale secure session first so an older
          // account cannot resurrect on next launch before falling back to AsyncStorage.
          await safeRemoveItem(secureKv, KEYS.SESSION);
        }
        await safeSetItem(kv, KEYS.SESSION, payload);
      });
    },

    async clearSession(): Promise<void> {
      return runSerialized(KEYS.SESSION, async () => {
        if (secureKv) {
          await safeRemoveItem(secureKv, KEYS.SESSION);
        }
        await safeRemoveItem(kv, KEYS.SESSION);
      });
    },

    async loadThemeMode(): Promise<ThemeMode> {
      const v = await safeGetItem(kv, KEYS.THEME);
      return v === 'light' ||
        v === 'dark' ||
        v === 'system' ||
        v === 'warm-light' ||
        v === 'warm-dark'
        ? v
        : 'system';
    },
    async saveThemeMode(mode: ThemeMode): Promise<void> {
      await runSerialized(KEYS.THEME, async () => {
        await safeSetItem(kv, KEYS.THEME, mode);
      });
    },

    async loadBackgroundPref(): Promise<BackgroundPreference> {
      const parsed = safeJsonParseObject<BackgroundPreference>(
        await safeGetItem(kv, KEYS.BG_PREF)
      );
      if (parsed && (parsed.kind === 'preset' || parsed.kind === 'custom')) {
        return parsed;
      }
      return DEFAULT_BACKGROUND_PREF;
    },
    async saveBackgroundPref(pref: BackgroundPreference): Promise<void> {
      await runSerialized(KEYS.BG_PREF, async () => {
        await safeSetItem(kv, KEYS.BG_PREF, JSON.stringify(pref));
      });
    },

    async loadCardOpacity(): Promise<number> {
      const raw = await safeGetItem(kv, KEYS.CARD_OPACITY);
      if (!raw) return DEFAULT_CARD_OPACITY;
      return clampCardOpacity(Number(raw));
    },
    async saveCardOpacity(opacity: number): Promise<void> {
      await runSerialized(KEYS.CARD_OPACITY, async () => {
        await safeSetItem(kv, KEYS.CARD_OPACITY, String(clampCardOpacity(opacity)));
      });
    },

    async loadAutoSign(): Promise<boolean> {
      const v = await safeGetItem(kv, KEYS.AUTO_SIGN);
      return v === null ? true : v === '1';
    },
    async saveAutoSign(enabled: boolean): Promise<void> {
      await runSerialized(KEYS.AUTO_SIGN, async () => {
        await safeSetItem(kv, KEYS.AUTO_SIGN, enabled ? '1' : '0');
      });
    },

    async loadSignSummary(): Promise<TiebaSignSummary | null> {
      return safeJsonParseObject<TiebaSignSummary>(await safeGetItem(kv, KEYS.SIGN_SUMMARY));
    },
    async saveSignSummary(summary: TiebaSignSummary): Promise<void> {
      await runSerialized(KEYS.SIGN_SUMMARY, async () => {
        await safeSetItem(kv, KEYS.SIGN_SUMMARY, JSON.stringify(summary));
      });
    },

    async loadVisitedBars(): Promise<TiebaBarInfo[]> {
      return runSerialized(KEYS.VISITED_BARS, async () =>
        safeJsonParseArray<TiebaBarInfo>(await safeGetItem(kv, KEYS.VISITED_BARS))
      );
    },
    async recordVisitedBar(bar: TiebaBarInfo): Promise<TiebaBarInfo[]> {
      return runSerialized(KEYS.VISITED_BARS, async () => {
        const prev = safeJsonParseArray<TiebaBarInfo>(await safeGetItem(kv, KEYS.VISITED_BARS));
        const filtered = prev.filter((b) => b && b.name !== bar.name);
        const next = [bar, ...filtered].slice(0, 16);
        await safeSetItem(kv, KEYS.VISITED_BARS, JSON.stringify(next));
        return next;
      });
    },
    async clearVisitedBars(): Promise<void> {
      await runSerialized(KEYS.VISITED_BARS, async () => {
        await safeRemoveItem(kv, KEYS.VISITED_BARS);
      });
    },

    async loadHistory(): Promise<TiebaHistoryItem[]> {
      return runSerialized(KEYS.HISTORY, async () =>
        safeJsonParseArray<TiebaHistoryItem>(await safeGetItem(kv, KEYS.HISTORY))
      );
    },
    async recordHistory(item: TiebaHistoryItem): Promise<TiebaHistoryItem[]> {
      return runSerialized(KEYS.HISTORY, async () => {
        const prev = safeJsonParseArray<TiebaHistoryItem>(await safeGetItem(kv, KEYS.HISTORY));
        const next = [item, ...prev.filter((h) => h && h.tid !== item.tid)].slice(0, 120);
        await safeSetItem(kv, KEYS.HISTORY, JSON.stringify(next));
        return next;
      });
    },
    async removeHistory(tid: string): Promise<TiebaHistoryItem[]> {
      return runSerialized(KEYS.HISTORY, async () => {
        const prev = safeJsonParseArray<TiebaHistoryItem>(await safeGetItem(kv, KEYS.HISTORY));
        const next = prev.filter((h) => h && h.tid !== tid);
        await safeSetItem(kv, KEYS.HISTORY, JSON.stringify(next));
        return next;
      });
    },
    async clearHistory(): Promise<void> {
      await runSerialized(KEYS.HISTORY, async () => {
        await safeRemoveItem(kv, KEYS.HISTORY);
      });
    },

    async loadSavedThreads(): Promise<TiebaSavedThread[]> {
      return runSerialized(KEYS.SAVED_THREADS, async () =>
        safeJsonParseArray<TiebaSavedThread>(await safeGetItem(kv, KEYS.SAVED_THREADS))
      );
    },
    async toggleSavedThread(item: TiebaSavedThread): Promise<TiebaSavedThread[]> {
      return runSerialized(KEYS.SAVED_THREADS, async () => {
        const prev = safeJsonParseArray<TiebaSavedThread>(
          await safeGetItem(kv, KEYS.SAVED_THREADS)
        );
        const exists = prev.some((s) => s && s.tid === item.tid);
        const next = exists
          ? prev.filter((s) => s && s.tid !== item.tid)
          : [item, ...prev].slice(0, 200);
        await safeSetItem(kv, KEYS.SAVED_THREADS, JSON.stringify(next));
        return next;
      });
    },

    async loadBlockedKeywords(): Promise<string[]> {
      return runSerialized(KEYS.BLOCKED_KEYWORDS, async () =>
        safeJsonParseStringArray(await safeGetItem(kv, KEYS.BLOCKED_KEYWORDS))
      );
    },
    async saveBlockedKeywords(keywords: string[]): Promise<void> {
      await runSerialized(KEYS.BLOCKED_KEYWORDS, async () => {
        const clean = [...new Set(keywords.map((k) => k.trim()).filter(Boolean))];
        await safeSetItem(kv, KEYS.BLOCKED_KEYWORDS, JSON.stringify(clean));
      });
    },

    async loadBlockedBars(): Promise<string[]> {
      return runSerialized(KEYS.BLOCKED_BARS, async () =>
        safeJsonParseStringArray(await safeGetItem(kv, KEYS.BLOCKED_BARS))
      );
    },
    async saveBlockedBars(bars: string[]): Promise<void> {
      await runSerialized(KEYS.BLOCKED_BARS, async () => {
        const clean = [...new Set(bars.map((b) => b.trim()).filter(Boolean))];
        await safeSetItem(kv, KEYS.BLOCKED_BARS, JSON.stringify(clean));
      });
    },

    async loadBlockedAuthors(): Promise<string[]> {
      return runSerialized(KEYS.BLOCKED_AUTHORS, async () =>
        safeJsonParseStringArray(await safeGetItem(kv, KEYS.BLOCKED_AUTHORS))
      );
    },
    async saveBlockedAuthors(authors: string[]): Promise<void> {
      await runSerialized(KEYS.BLOCKED_AUTHORS, async () => {
        const clean = [...new Set(authors.map((a) => a.trim()).filter(Boolean))];
        await safeSetItem(kv, KEYS.BLOCKED_AUTHORS, JSON.stringify(clean));
      });
    },

    async loadDislikedTids(): Promise<string[]> {
      return runSerialized(KEYS.DISLIKED_TIDS, async () =>
        safeJsonParseStringArray(await safeGetItem(kv, KEYS.DISLIKED_TIDS))
      );
    },
    async saveDislikedTids(tids: string[]): Promise<void> {
      await runSerialized(KEYS.DISLIKED_TIDS, async () => {
        const clean = [...new Set(tids.map((t) => t.trim()).filter(Boolean))].slice(0, 300);
        await safeSetItem(kv, KEYS.DISLIKED_TIDS, JSON.stringify(clean));
      });
    },

    async loadMsgReadTs(): Promise<number> {
      const raw = await safeGetItem(kv, KEYS.MSG_READ_TS);
      const parsed = raw ? Number(raw) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    },
    async saveMsgReadTs(ts: number): Promise<void> {
      await runSerialized(KEYS.MSG_READ_TS, async () => {
        const safeTs = Number.isFinite(ts) && ts > 0 ? ts : 0;
        await safeSetItem(kv, KEYS.MSG_READ_TS, String(safeTs));
      });
    },

    async loadCustomUpdateMirror(): Promise<string> {
      return ((await safeGetItem(kv, KEYS.UPDATE_CUSTOM_MIRROR)) || '').trim();
    },
    async saveCustomUpdateMirror(mirror: string): Promise<void> {
      await runSerialized(KEYS.UPDATE_CUSTOM_MIRROR, async () => {
        const clean = mirror.trim();
        if (!clean) {
          await safeRemoveItem(kv, KEYS.UPDATE_CUSTOM_MIRROR);
          return;
        }
        await safeSetItem(kv, KEYS.UPDATE_CUSTOM_MIRROR, clean);
      });
    },

    async loadFavoriteStickers(): Promise<TiebaFavoriteSticker[]> {
      return runSerialized(KEYS.FAVORITE_STICKERS, async () =>
        safeJsonParseArray<TiebaFavoriteSticker>(await safeGetItem(kv, KEYS.FAVORITE_STICKERS))
      );
    },
    async saveFavoriteStickers(stickers: TiebaFavoriteSticker[]): Promise<void> {
      await runSerialized(KEYS.FAVORITE_STICKERS, async () => {
        await safeSetItem(
          kv,
          KEYS.FAVORITE_STICKERS,
          JSON.stringify(Array.isArray(stickers) ? stickers.slice(0, 120) : [])
        );
      });
    },

    async loadPrevPageLanding(): Promise<PrevPageLanding> {
      const raw = await safeGetItem(kv, KEYS.PREV_PAGE_LANDING);
      return raw === 'top' ? 'top' : 'bottom';
    },
    async savePrevPageLanding(pref: PrevPageLanding): Promise<void> {
      await runSerialized(KEYS.PREV_PAGE_LANDING, async () => {
        await safeSetItem(kv, KEYS.PREV_PAGE_LANDING, pref === 'top' ? 'top' : 'bottom');
      });
    },
  };
}
