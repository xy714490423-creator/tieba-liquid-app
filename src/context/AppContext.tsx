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
  type TiebaPalette,
} from '@/constants/tiebaTheme';
import { tiebaStorage } from '@/services/storage';
import { tiebaApi } from '@/services/tiebaApi';
import { getBjtDayKey } from '@/services/tiebaHelpers';
import type {
  ThemeMode,
  TiebaBarInfo,
  TiebaHistoryItem,
  TiebaSavedThread,
  TiebaSession,
  TiebaSignSummary,
} from '@/types/tieba';

interface AppContextValue {
  isHydrated: boolean;
  session: TiebaSession | null;
  themeMode: ThemeMode;
  isDark: boolean;
  palette: TiebaPalette;
  backgroundPref: BackgroundPreference;
  cardOpacity: number;
  autoSignEnabled: boolean;
  signSummary: TiebaSignSummary | null;
  signingAll: boolean;
  signProgressText: string | null;
  followedBars: TiebaBarInfo[];
  visitedBars: TiebaBarInfo[];
  history: TiebaHistoryItem[];
  savedThreads: TiebaSavedThread[];
  blockedKeywords: string[];
  msgReadTs: number;
  unreadMsgCount: number;
  setSession: (session: TiebaSession) => Promise<void>;
  logout: () => Promise<void>;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  setBackgroundPref: (pref: BackgroundPreference) => Promise<void>;
  setCardOpacity: (opacity: number, persist?: boolean) => void;
  setAutoSignEnabled: (enabled: boolean) => Promise<void>;
  refreshFollowedBars: () => Promise<TiebaBarInfo[]>;
  runSignAllBars: (silent?: boolean) => Promise<TiebaSignSummary | null>;
  recordVisitedBar: (bar: TiebaBarInfo) => Promise<void>;
  clearVisitedBars: () => Promise<void>;
  recordHistory: (item: TiebaHistoryItem) => Promise<void>;
  removeHistory: (tid: string) => Promise<void>;
  clearHistory: () => Promise<void>;
  toggleSavedThread: (item: TiebaSavedThread) => Promise<boolean>;
  isThreadSaved: (tid: string) => boolean;
  addBlockedKeyword: (kw: string) => Promise<void>;
  removeBlockedKeyword: (kw: string) => Promise<void>;
  markMessagesRead: (latestTs?: number) => void;
  syncUnreadFromTimestamps: (timestamps: number[]) => void;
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
  const [autoSignEnabled, setAutoSignEnabledState] = useState(true);
  const [signSummary, setSignSummary] = useState<TiebaSignSummary | null>(null);
  const [signingAll, setSigningAll] = useState(false);
  const [signProgressText, setSignProgressText] = useState<string | null>(null);
  const [followedBars, setFollowedBars] = useState<TiebaBarInfo[]>([]);
  const [visitedBars, setVisitedBars] = useState<TiebaBarInfo[]>([]);
  const [history, setHistory] = useState<TiebaHistoryItem[]>([]);
  const [savedThreads, setSavedThreads] = useState<TiebaSavedThread[]>([]);
  const [blockedKeywords, setBlockedKeywords] = useState<string[]>([]);
  const [msgReadTs, setMsgReadTs] = useState(0);
  const [unreadMsgCount, setUnreadMsgCount] = useState(0);

  const signingRef = useRef(false);
  const autoSignDayAttemptedRef = useRef<string>('');

  const isDark = themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const palette = useMemo(
    () => buildTiebaPalette(isDark, cardOpacity),
    [isDark, cardOpacity]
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
      tiebaStorage.loadMsgReadTs(),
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
          savedReadTs,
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
          setMsgReadTs(savedReadTs);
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

  const runSignAllBars = useCallback(
    async (silent = false): Promise<TiebaSignSummary | null> => {
      if (!session?.bduss || signingRef.current) return null;
      signingRef.current = true;
      setSigningAll(true);
      try {
        const bars = followedBars.length > 0 ? followedBars : await tiebaApi.fetchFollowedBars(session);
        if (bars.length > 0) setFollowedBars(bars);
        if (bars.length === 0) return null;
        const summary = await tiebaApi.signAllBars(session, bars, (done, total, kw) => {
          if (!silent) {
            setSignProgressText(`正在签到 (${done}/${total}) ${kw}吧`);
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

  // Sync followed bars + silent auto-sign + unread check when logged in
  useEffect(() => {
    if (!isHydrated || !session?.bduss) return;
    let active = true;
    const syncAll = async () => {
      const bars = await tiebaApi.fetchFollowedBars(session).catch(() => []);
      if (!active) return;
      if (bars.length > 0) setFollowedBars(bars);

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
    setUnreadMsgCount(0);
    await tiebaStorage.clearSession();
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

  const toggleSavedThread = useCallback(async (item: TiebaSavedThread): Promise<boolean> => {
    const next = await tiebaStorage.toggleSavedThread(item);
    setSavedThreads(next);
    return next.some((s) => s.tid === item.tid);
  }, []);

  const isThreadSaved = useCallback(
    (tid: string) => savedThreads.some((s) => s.tid === tid),
    [savedThreads]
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

  const value = useMemo<AppContextValue>(
    () => ({
      isHydrated,
      session,
      themeMode,
      isDark,
      palette,
      backgroundPref,
      cardOpacity,
      autoSignEnabled,
      signSummary,
      signingAll,
      signProgressText,
      followedBars,
      visitedBars,
      history,
      savedThreads,
      blockedKeywords,
      msgReadTs,
      unreadMsgCount,
      setSession,
      logout,
      setThemeMode,
      setBackgroundPref,
      setCardOpacity,
      setAutoSignEnabled,
      refreshFollowedBars,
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
      markMessagesRead,
      syncUnreadFromTimestamps,
    }),
    [
      isHydrated,
      session,
      themeMode,
      isDark,
      palette,
      backgroundPref,
      cardOpacity,
      autoSignEnabled,
      signSummary,
      signingAll,
      signProgressText,
      followedBars,
      visitedBars,
      history,
      savedThreads,
      blockedKeywords,
      msgReadTs,
      unreadMsgCount,
      setSession,
      logout,
      setThemeMode,
      setBackgroundPref,
      setCardOpacity,
      setAutoSignEnabled,
      refreshFollowedBars,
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
      markMessagesRead,
      syncUnreadFromTimestamps,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
