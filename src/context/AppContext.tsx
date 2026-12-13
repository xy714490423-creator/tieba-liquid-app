import { File } from 'expo-file-system';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, useColorScheme } from 'react-native';

import {
  buildTiebaPalette,
  clampCardOpacity,
  DEFAULT_BACKGROUND_PREF,
  DEFAULT_CARD_OPACITY,
  type BackgroundPreference,
  type ResolvedThemeTone,
  type TiebaPalette,
} from '@/constants/tiebaTheme';
import { tiebaStorage } from '@/services/storage';
import { tiebaApi } from '@/services/tiebaApi';
import { getBjtDayKey } from '@/services/tiebaHelpers';
import type {
  PrevPageLanding,
  ThemeMode,
  TiebaBarInfo,
  TiebaFavoriteSticker,
  TiebaHistoryItem,
  TiebaSavedThread,
  TiebaSession,
  TiebaSignSummary,
} from '@/types/tieba';
import {
  clearNativeCookies,
  downloadImageToLocalNative,
} from '../../modules/tieba-cookie-bridge';

interface AppContextValue {
  isHydrated: boolean;
  session: TiebaSession | null;
  themeMode: ThemeMode;
  themeTone: ResolvedThemeTone;
  isDark: boolean;
  isWarm: boolean;
  palette: TiebaPalette;
  backgroundPref: BackgroundPreference;
  cardOpacity: number;
  prevPageLanding: PrevPageLanding;
  autoSignEnabled: boolean;
  signSummary: TiebaSignSummary | null;
  signingAll: boolean;
  signProgressText: string | null;
  followedBars: TiebaBarInfo[];
  visitedBars: TiebaBarInfo[];
  history: TiebaHistoryItem[];
  savedThreads: TiebaSavedThread[];
  cloudSavedThreads: TiebaSavedThread[];
  cloudBookmarksLoading: boolean;
  blockedKeywords: string[];
  blockedBars: string[];
  blockedAuthors: string[];
  dislikedTids: string[];
  msgReadTs: number;
  unreadMsgCount: number;
  favoriteStickers: TiebaFavoriteSticker[];
  setSession: (session: TiebaSession) => Promise<void>;
  logout: () => Promise<void>;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  setBackgroundPref: (pref: BackgroundPreference) => Promise<void>;
  setCardOpacity: (opacity: number, persist?: boolean) => void;
  setPrevPageLanding: (pref: PrevPageLanding) => Promise<void>;
  setAutoSignEnabled: (enabled: boolean) => Promise<void>;
  refreshFollowedBars: () => Promise<TiebaBarInfo[]>;
  refreshCloudBookmarks: () => Promise<TiebaSavedThread[]>;
  runSignAllBars: (silent?: boolean) => Promise<TiebaSignSummary | null>;
  recordVisitedBar: (bar: TiebaBarInfo) => Promise<void>;
  clearVisitedBars: () => Promise<void>;
  recordHistory: (item: TiebaHistoryItem) => Promise<void>;
  removeHistory: (tid: string) => Promise<void>;
  clearHistory: () => Promise<void>;
  toggleSavedThread: (
    item: TiebaSavedThread
  ) => Promise<{ saved: boolean; syncedCloud: boolean; error?: string }>;
  isThreadSaved: (tid: string) => boolean;
  addBlockedKeyword: (kw: string) => Promise<void>;
  removeBlockedKeyword: (kw: string) => Promise<void>;
  addBlockedBar: (barName: string, tid?: string, fid?: string) => Promise<void>;
  removeBlockedBar: (barName: string) => Promise<void>;
  addBlockedAuthor: (authorName: string, tid?: string, fid?: string) => Promise<void>;
  removeBlockedAuthor: (authorName: string) => Promise<void>;
  dislikeThread: (tid: string, fid?: string) => Promise<void>;
  clearDislikedTids: () => Promise<void>;
  markMessagesRead: (latestTs?: number) => void;
  syncUnreadFromTimestamps: (timestamps: number[]) => void;
  addFavoriteSticker: (
    source: string,
    meta?: { width?: number; height?: number }
  ) => Promise<{ sticker: TiebaFavoriteSticker; duplicate: boolean }>;
  removeFavoriteSticker: (id: string) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [isHydrated, setIsHydrated] = useState(false);
  const [session, setSessionState] = useState<TiebaSession | null>(null);
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  const [backgroundPref, setBackgroundPrefState] =
    useState<BackgroundPreference>(DEFAULT_BACKGROUND_PREF);
  const [cardOpacity, setCardOpacityState] = useState<number>(DEFAULT_CARD_OPACITY);
  const [prevPageLanding, setPrevPageLandingState] = useState<PrevPageLanding>('bottom');
  const [autoSignEnabled, setAutoSignEnabledState] = useState(true);
  const [signSummary, setSignSummary] = useState<TiebaSignSummary | null>(null);
  const [signingAll, setSigningAll] = useState(false);
  const [signProgressText, setSignProgressText] = useState<string | null>(null);
  const [followedBars, setFollowedBars] = useState<TiebaBarInfo[]>([]);
  const [visitedBars, setVisitedBars] = useState<TiebaBarInfo[]>([]);
  const [history, setHistory] = useState<TiebaHistoryItem[]>([]);
  const [savedThreads, setSavedThreads] = useState<TiebaSavedThread[]>([]);
  const [cloudSavedThreads, setCloudSavedThreads] = useState<TiebaSavedThread[]>([]);
  const [cloudBookmarksLoading, setCloudBookmarksLoading] = useState(false);
  const [blockedKeywords, setBlockedKeywords] = useState<string[]>([]);
  const [blockedBars, setBlockedBars] = useState<string[]>([]);
  const [blockedAuthors, setBlockedAuthors] = useState<string[]>([]);
  const [dislikedTids, setDislikedTids] = useState<string[]>([]);
  const [msgReadTs, setMsgReadTs] = useState(0);
  const [unreadMsgCount, setUnreadMsgCount] = useState(0);
  const [favoriteStickers, setFavoriteStickers] = useState<TiebaFavoriteSticker[]>([]);

  const signingRef = useRef(false);
  const autoSignDayAttemptedRef = useRef<string>('');

  const themeTone: ResolvedThemeTone = useMemo(() => {
    if (themeMode === 'warm-light') return 'warm-light';
    if (themeMode === 'warm-dark') return 'warm-dark';
    if (themeMode === 'dark') return 'dark';
    if (themeMode === 'light') return 'light';
    return systemScheme === 'dark' ? 'dark' : 'light';
  }, [themeMode, systemScheme]);

  const isDark = themeTone === 'dark' || themeTone === 'warm-dark';
  const isWarm = themeTone === 'warm-light' || themeTone === 'warm-dark';

  const palette = useMemo(
    () => buildTiebaPalette(themeTone, cardOpacity),
    [themeTone, cardOpacity]
  );

  // Hydrate persisted state on startup
  useEffect(() => {
    let active = true;
    Promise.all([
      tiebaStorage.loadSession(),
      tiebaStorage.loadThemeMode(),
      tiebaStorage.loadBackgroundPref(),
      tiebaStorage.loadCardOpacity(),
      tiebaStorage.loadAutoSign(),
      tiebaStorage.loadSignSummary(),
      tiebaStorage.loadVisitedBars(),
      tiebaStorage.loadHistory(),
      tiebaStorage.loadSavedThreads(),
      tiebaStorage.loadBlockedKeywords(),
      tiebaStorage.loadBlockedBars(),
      tiebaStorage.loadBlockedAuthors(),
      tiebaStorage.loadDislikedTids(),
      tiebaStorage.loadMsgReadTs(),
      tiebaStorage.loadFavoriteStickers(),
      tiebaStorage.loadPrevPageLanding(),
    ])
      .then(
        ([
          savedSession,
          savedTheme,
          savedBg,
          savedOp,
          savedAutoSign,
          savedSignSummary,
          savedVisited,
          savedHist,
          savedFavs,
          savedBlocked,
          savedBlockedBars,
          savedBlockedAuthors,
          savedDislikedTids,
          savedReadTs,
          savedStickers,
          savedPrevLanding,
        ]) => {
          if (!active) return;
          setSessionState(savedSession);
          setThemeModeState(savedTheme);
          setBackgroundPrefState(savedBg);
          setCardOpacityState(savedOp);
          setAutoSignEnabledState(savedAutoSign);
          setSignSummary(savedSignSummary);
          setVisitedBars(savedVisited);
          setHistory(savedHist);
          setSavedThreads(savedFavs);
          setBlockedKeywords(savedBlocked);
          setBlockedBars(savedBlockedBars);
          setBlockedAuthors(savedBlockedAuthors);
          setDislikedTids(savedDislikedTids);
          setMsgReadTs(savedReadTs);
          setFavoriteStickers(savedStickers);
          setPrevPageLandingState(savedPrevLanding);
          setIsHydrated(true);
        }
      )
      .catch(() => {
        if (active) setIsHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshFollowedBars = useCallback(async (): Promise<TiebaBarInfo[]> => {
    if (!session?.bduss) return [];
    try {
      const bars = await tiebaApi.fetchFollowedBars(session);
      setFollowedBars(bars);
      return bars;
    } catch {
      return [];
    }
  }, [session]);

  const refreshCloudBookmarks = useCallback(async (): Promise<TiebaSavedThread[]> => {
    if (!session?.bduss) {
      setCloudSavedThreads([]);
      return [];
    }
    setCloudBookmarksLoading(true);
    try {
      const list = await tiebaApi.fetchCloudBookmarks(session, 0, 40);
      setCloudSavedThreads(list);
      return list;
    } catch {
      return [];
    } finally {
      setCloudBookmarksLoading(false);
    }
  }, [session]);

  const runSignAllBars = useCallback(
    async (silent = false): Promise<TiebaSignSummary | null> => {
      if (!session?.bduss || signingRef.current) return null;
      signingRef.current = true;
      setSigningAll(true);
      try {
        // Always refresh followed bars before signing so we know which ones are already signed today
        const bars = await tiebaApi.fetchFollowedBars(session).catch(() => followedBars);
        if (bars.length > 0) setFollowedBars(bars);
        if (bars.length === 0) return null;
        const summary = await tiebaApi.signAllBars(session, bars, (done, total, kw) => {
          if (!silent) {
            setSignProgressText(`拟人安全签到 (${done}/${total}) ${kw}吧`);
          }
        });
        setSignSummary(summary);
        await tiebaStorage.saveSignSummary(summary);
        return summary;
      } catch {
        return null;
      } finally {
        signingRef.current = false;
        setSigningAll(false);
        setSignProgressText(null);
      }
    },
    [session, followedBars]
  );

  // Sync followed bars + cloud bookmarks + silent auto-sign + unread check when logged in
  useEffect(() => {
    if (!isHydrated || !session?.bduss) return;
    let active = true;
    const syncAll = async () => {
      const bars = await tiebaApi.fetchFollowedBars(session).catch(() => []);
      if (!active) return;
      if (bars.length > 0) setFollowedBars(bars);

      // Sync cloud bookmarks in background
      tiebaApi
        .fetchCloudBookmarks(session, 0, 40)
        .then((list) => {
          if (active) setCloudSavedThreads(list);
        })
        .catch(() => undefined);

      // Background unread badge check
      tiebaApi
        .fetchMessages(session, 'reply', 1)
        .then((items) => {
          if (!active) return;
          const cnt = items.filter((m) => m.time > msgReadTs).length;
          setUnreadMsgCount(cnt);
        })
        .catch(() => undefined);

      // Silent auto-sign once per Beijing day
      const todayKey = getBjtDayKey();
      if (
        autoSignEnabled &&
        bars.length > 0 &&
        signSummary?.dayKey !== todayKey &&
        autoSignDayAttemptedRef.current !== todayKey &&
        !signingRef.current
      ) {
        autoSignDayAttemptedRef.current = todayKey;
        signingRef.current = true;
        setSigningAll(true);
        try {
          const summary = await tiebaApi.signAllBars(session, bars);
          if (active) {
            setSignSummary(summary);
            await tiebaStorage.saveSignSummary(summary);
          }
        } catch {
          // ignore silent failures
        } finally {
          signingRef.current = false;
          if (active) setSigningAll(false);
        }
      }
    };

    syncAll();

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        const todayKey = getBjtDayKey();
        if (autoSignEnabled && signSummary?.dayKey !== todayKey) {
          syncAll();
        }
      }
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [isHydrated, session, autoSignEnabled, signSummary?.dayKey, msgReadTs]);

  const setSession = useCallback(async (next: TiebaSession) => {
    setSessionState(next);
    await tiebaStorage.saveSession(next);
  }, []);

  const logout = useCallback(async () => {
    setSessionState(null);
    setFollowedBars([]);
    setCloudSavedThreads([]);
    setUnreadMsgCount(0);
    await tiebaStorage.clearSession();
    await clearNativeCookies().catch(() => undefined);
  }, []);

  const setThemeMode = useCallback(async (mode: ThemeMode) => {
    setThemeModeState(mode);
    await tiebaStorage.saveThemeMode(mode);
  }, []);

  const setBackgroundPref = useCallback(async (pref: BackgroundPreference) => {
    setBackgroundPrefState(pref);
    await tiebaStorage.saveBackgroundPref(pref);
  }, []);

  const setCardOpacity = useCallback((opacity: number, persist = true) => {
    const clamped = clampCardOpacity(opacity);
    setCardOpacityState(clamped);
    if (persist) {
      tiebaStorage.saveCardOpacity(clamped).catch(() => undefined);
    }
  }, []);

  const setAutoSignEnabled = useCallback(async (enabled: boolean) => {
    setAutoSignEnabledState(enabled);
    await tiebaStorage.saveAutoSign(enabled);
  }, []);

  const setPrevPageLanding = useCallback(async (pref: PrevPageLanding) => {
    const safe: PrevPageLanding = pref === 'top' ? 'top' : 'bottom';
    setPrevPageLandingState(safe);
    await tiebaStorage.savePrevPageLanding(safe);
  }, []);

  const recordVisitedBar = useCallback(async (bar: TiebaBarInfo) => {
    const next = await tiebaStorage.recordVisitedBar(bar);
    setVisitedBars(next);
  }, []);

  const clearVisitedBars = useCallback(async () => {
    setVisitedBars([]);
    await tiebaStorage.clearVisitedBars();
  }, []);

  const recordHistory = useCallback(async (item: TiebaHistoryItem) => {
    const next = await tiebaStorage.recordHistory(item);
    setHistory(next);
  }, []);

  const removeHistory = useCallback(async (tid: string) => {
    const next = await tiebaStorage.removeHistory(tid);
    setHistory(next);
  }, []);

  const clearHistory = useCallback(async () => {
    setHistory([]);
    await tiebaStorage.clearHistory();
  }, []);

  const toggleSavedThread = useCallback(
    async (
      item: TiebaSavedThread
    ): Promise<{ saved: boolean; syncedCloud: boolean; error?: string }> => {
      if (session?.bduss) {
        const existsCloud = cloudSavedThreads.some((s) => s.tid === item.tid);
        try {
          if (existsCloud) {
            await tiebaApi.removeCloudBookmark(session, item.tid);
            setCloudSavedThreads((prev) => prev.filter((s) => s.tid !== item.tid));
            // Also remove from local if mirrored there
            if (savedThreads.some((s) => s.tid === item.tid)) {
              const nextLocal = await tiebaStorage.toggleSavedThread(item);
              setSavedThreads(nextLocal);
            }
            return { saved: false, syncedCloud: true };
          } else {
            await tiebaApi.addCloudBookmark(session, item.tid, item.lastPostPid || '0');
            setCloudSavedThreads((prev) => [
              { ...item, isCloud: true, savedAt: Date.now() },
              ...prev.filter((s) => s.tid !== item.tid),
            ]);
            return { saved: true, syncedCloud: true };
          }
        } catch (err) {
          // Graceful fallback to local bookmark so user never loses their saved thread
          const next = await tiebaStorage.toggleSavedThread(item);
          setSavedThreads(next);
          return {
            saved: next.some((s) => s.tid === item.tid),
            syncedCloud: false,
            error: err instanceof Error ? err.message : '云端同步失败，已暂存本地',
          };
        }
      }

      const next = await tiebaStorage.toggleSavedThread(item);
      setSavedThreads(next);
      return { saved: next.some((s) => s.tid === item.tid), syncedCloud: false };
    },
    [session, cloudSavedThreads, savedThreads]
  );

  const isThreadSaved = useCallback(
    (tid: string) =>
      cloudSavedThreads.some((s) => s.tid === tid) || savedThreads.some((s) => s.tid === tid),
    [cloudSavedThreads, savedThreads]
  );

  const addBlockedKeyword = useCallback(
    async (kw: string) => {
      const clean = kw.trim();
      if (!clean) return;
      const next = [...new Set([clean, ...blockedKeywords])];
      setBlockedKeywords(next);
      await tiebaStorage.saveBlockedKeywords(next);
    },
    [blockedKeywords]
  );

  const removeBlockedKeyword = useCallback(
    async (kw: string) => {
      const next = blockedKeywords.filter((k) => k !== kw);
      setBlockedKeywords(next);
      await tiebaStorage.saveBlockedKeywords(next);
    },
    [blockedKeywords]
  );

  const addBlockedBar = useCallback(
    async (barName: string, tid?: string, fid?: string) => {
      const clean = barName.trim();
      if (!clean) return;
      const next = [...new Set([clean, ...blockedBars])];
      setBlockedBars(next);
      await tiebaStorage.saveBlockedBars(next);
      if (session?.bduss && tid) {
        tiebaApi
          .submitDislike({ session, tid, fid, reason: 'block_bar' })
          .catch(() => undefined);
      }
    },
    [blockedBars, session]
  );

  const removeBlockedBar = useCallback(
    async (barName: string) => {
      const next = blockedBars.filter((b) => b !== barName);
      setBlockedBars(next);
      await tiebaStorage.saveBlockedBars(next);
    },
    [blockedBars]
  );

  const addBlockedAuthor = useCallback(
    async (authorName: string, tid?: string, fid?: string) => {
      const clean = authorName.trim();
      if (!clean) return;
      const next = [...new Set([clean, ...blockedAuthors])];
      setBlockedAuthors(next);
      await tiebaStorage.saveBlockedAuthors(next);
      if (session?.bduss && tid) {
        tiebaApi
          .submitDislike({ session, tid, fid, reason: 'block_author' })
          .catch(() => undefined);
      }
    },
    [blockedAuthors, session]
  );

  const removeBlockedAuthor = useCallback(
    async (authorName: string) => {
      const next = blockedAuthors.filter((a) => a !== authorName);
      setBlockedAuthors(next);
      await tiebaStorage.saveBlockedAuthors(next);
    },
    [blockedAuthors]
  );

  const dislikeThread = useCallback(
    async (tid: string, fid?: string) => {
      const clean = tid.trim();
      if (!clean) return;
      const next = [...new Set([clean, ...dislikedTids])].slice(0, 300);
      setDislikedTids(next);
      await tiebaStorage.saveDislikedTids(next);
      if (session?.bduss) {
        tiebaApi
          .submitDislike({ session, tid: clean, fid, reason: 'dislike' })
          .catch(() => undefined);
      }
    },
    [dislikedTids, session]
  );

  const clearDislikedTids = useCallback(async () => {
    setDislikedTids([]);
    await tiebaStorage.saveDislikedTids([]);
  }, []);

  const markMessagesRead = useCallback((latestTs?: number) => {
    const ts = latestTs && latestTs > 0 ? latestTs : Math.floor(Date.now() / 1000);
    setMsgReadTs(ts);
    setUnreadMsgCount(0);
    tiebaStorage.saveMsgReadTs(ts).catch(() => undefined);
  }, []);

  const syncUnreadFromTimestamps = useCallback(
    (timestamps: number[]) => {
      const cnt = timestamps.filter((t) => t > msgReadTs).length;
      setUnreadMsgCount(cnt);
    },
    [msgReadTs]
  );

  const addFavoriteSticker = useCallback(
    async (
      source: string,
      meta?: { width?: number; height?: number }
    ): Promise<{ sticker: TiebaFavoriteSticker; duplicate: boolean }> => {
      const clean = source.trim();
      if (!clean) throw new Error('图片地址无效');
      const existing = favoriteStickers.find(
        (s) => (s.originUrl && s.originUrl === clean) || s.localUri === clean
      );
      if (existing) {
        return { sticker: existing, duplicate: true };
      }
      const id = `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const saved = await downloadImageToLocalNative(clean, 'tieba_stickers', id);
      const sticker: TiebaFavoriteSticker = {
        id,
        localUri: saved.localUri,
        originUrl: /^https?:\/\//i.test(clean) ? clean : undefined,
        width: saved.width || meta?.width || 500,
        height: saved.height || meta?.height || 500,
        mimeType: saved.mimeType || 'image/jpeg',
        addedAt: Date.now(),
      };
      const next = [sticker, ...favoriteStickers].slice(0, 120);
      setFavoriteStickers(next);
      await tiebaStorage.saveFavoriteStickers(next);
      return { sticker, duplicate: false };
    },
    [favoriteStickers]
  );

  const removeFavoriteSticker = useCallback(
    async (id: string) => {
      const target = favoriteStickers.find((s) => s.id === id);
      const next = favoriteStickers.filter((s) => s.id !== id);
      setFavoriteStickers(next);
      await tiebaStorage.saveFavoriteStickers(next);
      if (target?.localUri) {
        try {
          const f = new File(target.localUri);
          if (f.exists) f.delete();
        } catch {
          // ignore cleanup failure
        }
      }
    },
    [favoriteStickers]
  );

  const value = useMemo<AppContextValue>(
    () => ({
      isHydrated,
      session,
      themeMode,
      themeTone,
      isDark,
      isWarm,
      palette,
      backgroundPref,
      cardOpacity,
      prevPageLanding,
      autoSignEnabled,
      signSummary,
      signingAll,
      signProgressText,
      followedBars,
      visitedBars,
      history,
      savedThreads,
      cloudSavedThreads,
      cloudBookmarksLoading,
      blockedKeywords,
      blockedBars,
      blockedAuthors,
      dislikedTids,
      msgReadTs,
      unreadMsgCount,
      favoriteStickers,
      setSession,
      logout,
      setThemeMode,
      setBackgroundPref,
      setCardOpacity,
      setPrevPageLanding,
      setAutoSignEnabled,
      refreshFollowedBars,
      refreshCloudBookmarks,
      runSignAllBars,
      recordVisitedBar,
      clearVisitedBars,
      recordHistory,
      removeHistory,
      clearHistory,
      toggleSavedThread,
      isThreadSaved,
      addBlockedKeyword,
      removeBlockedKeyword,
      addBlockedBar,
      removeBlockedBar,
      addBlockedAuthor,
      removeBlockedAuthor,
      dislikeThread,
      clearDislikedTids,
      markMessagesRead,
      syncUnreadFromTimestamps,
      addFavoriteSticker,
      removeFavoriteSticker,
    }),
    [
      isHydrated,
      session,
      themeMode,
      themeTone,
      isDark,
      isWarm,
      palette,
      backgroundPref,
      cardOpacity,
      prevPageLanding,
      autoSignEnabled,
      signSummary,
      signingAll,
      signProgressText,
      followedBars,
      visitedBars,
      history,
      savedThreads,
      cloudSavedThreads,
      cloudBookmarksLoading,
      blockedKeywords,
      blockedBars,
      blockedAuthors,
      dislikedTids,
      msgReadTs,
      unreadMsgCount,
      favoriteStickers,
      setSession,
      logout,
      setThemeMode,
      setBackgroundPref,
      setCardOpacity,
      setPrevPageLanding,
      setAutoSignEnabled,
      refreshFollowedBars,
      refreshCloudBookmarks,
      runSignAllBars,
      recordVisitedBar,
      clearVisitedBars,
      recordHistory,
      removeHistory,
      clearHistory,
      toggleSavedThread,
      isThreadSaved,
      addBlockedKeyword,
      removeBlockedKeyword,
      addBlockedBar,
      removeBlockedBar,
      addBlockedAuthor,
      removeBlockedAuthor,
      dislikeThread,
      clearDislikedTids,
      markMessagesRead,
      syncUnreadFromTimestamps,
      addFavoriteSticker,
      removeFavoriteSticker,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
