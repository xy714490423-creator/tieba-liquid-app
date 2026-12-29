import AsyncStorage from '@react-native-async-storage/async-storage';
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
import { clearBarHotPoolCache, clearTbsCache, tiebaApi } from '@/services/tiebaApi';
import { getBjtDayKey } from '@/services/tiebaHelpers';
import type {
  PrevPageLanding,
  ThemeMode,
  TiebaBarInfo,
  TiebaFavoriteSticker,
  TiebaHistoryItem,
  TiebaMessageItem,
  TiebaSavedThread,
  TiebaSession,
  TiebaSignSummary,
} from '@/types/tieba';
import {
  clearNativeCookies,
  downloadImageToLocalNative,
} from '../../modules/tieba-cookie-bridge';

const SIGN_SUMMARY_STORAGE_KEY = 'tieba_sign_summary_v1';
const LEGACY_MSG_READ_TS_KEY = 'tieba_msg_read_ts_v1';
const MSG_READ_TS_UID_PREFIX = 'tieba_msg_read_ts_uid_v1_';
const FOREGROUND_UNREAD_THROTTLE_MS = 30_000;
const CARD_OPACITY_DEBOUNCE_MS = 200;

function getMsgReadTsKeyForSession(session: TiebaSession | null): string | null {
  if (!session) return null;
  const uid = (session.uid || '').trim();
  if (uid) return `${MSG_READ_TS_UID_PREFIX}${uid}`;
  const tail = session.bduss.trim().slice(-12);
  return tail ? `${MSG_READ_TS_UID_PREFIX}bd_${tail}` : null;
}

function isSameAccount(a: TiebaSession | null, b: TiebaSession | null): boolean {
  if (!a || !b) return false;
  const uidA = (a.uid || '').trim();
  const uidB = (b.uid || '').trim();
  if (uidA && uidB) return uidA === uidB;
  return a.bduss === b.bduss;
}

function settledValue<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === 'fulfilled' ? result.value : fallback;
}

async function loadUidMsgReadTs(session: TiebaSession | null): Promise<number> {
  const key = getMsgReadTsKeyForSession(session);
  if (!key) return 0;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw !== null) {
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : 0;
    }
    // Migrate legacy single-key msgReadTs once for existing logged-in users
    const legacyRaw = await AsyncStorage.getItem(LEGACY_MSG_READ_TS_KEY);
    if (legacyRaw !== null) {
      const n = Number(legacyRaw);
      if (Number.isFinite(n) && n > 0) {
        await AsyncStorage.setItem(key, String(n)).catch(() => undefined);
        await AsyncStorage.removeItem(LEGACY_MSG_READ_TS_KEY).catch(() => undefined);
        return n;
      }
    }
    return 0;
  } catch {
    return 0;
  }
}

async function saveUidMsgReadTs(session: TiebaSession | null, ts: number): Promise<void> {
  const key = getMsgReadTsKeyForSession(session);
  if (!key) return;
  await AsyncStorage.setItem(key, String(ts));
}

function invokeClearBarHotPoolCache(): void {
  try {
    clearBarHotPoolCache();
  } catch {
    // ignore cache clear failures
  }
}

function invokeClearTbsCache(): void {
  try {
    clearTbsCache();
  } catch {
    // ignore cache clear failures
  }
}

function invokeSignAllBars(
  session: TiebaSession,
  bars: TiebaBarInfo[],
  onProgress?: (done: number, total: number, currentBar: string) => void,
  signal?: AbortSignal
): Promise<TiebaSignSummary> {
  return tiebaApi.signAllBars(session, bars, onProgress, signal);
}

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
  removeLocalSavedThread: (tid: string) => Promise<void>;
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

  // Mounted & concurrency / epoch guards
  const mountedRef = useRef(true);
  const sessionEpochRef = useRef(0);
  const signingRef = useRef(false);
  const signRunIdRef = useRef(0);
  const signAbortRef = useRef<AbortController | null>(null);
  const autoSignDayAttemptedRef = useRef<string>('');
  const cookieClearChainRef = useRef<Promise<void>>(Promise.resolve());
  const persistQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const cardOpacityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const togglingSaveTidsRef = useRef<Set<string>>(new Set());
  const pendingStickerSourcesRef = useRef<Map<string, Promise<{ sticker: TiebaFavoriteSticker; duplicate: boolean }>>>(
    new Map()
  );

  // Latest-state refs so callbacks stay permanently stable and immune to stale closures
  const sessionRef = useRef<TiebaSession | null>(session);
  const followedBarsRef = useRef<TiebaBarInfo[]>(followedBars);
  const autoSignEnabledRef = useRef<boolean>(autoSignEnabled);
  const signSummaryRef = useRef<TiebaSignSummary | null>(signSummary);
  const msgReadTsRef = useRef<number>(msgReadTs);
  const savedThreadsRef = useRef<TiebaSavedThread[]>(savedThreads);
  const cloudSavedThreadsRef = useRef<TiebaSavedThread[]>(cloudSavedThreads);
  const blockedKeywordsRef = useRef<string[]>(blockedKeywords);
  const blockedBarsRef = useRef<string[]>(blockedBars);
  const blockedAuthorsRef = useRef<string[]>(blockedAuthors);
  const dislikedTidsRef = useRef<string[]>(dislikedTids);
  const favoriteStickersRef = useRef<TiebaFavoriteSticker[]>(favoriteStickers);

  // Unread calculation cache (covers both reply + at messages)
  const recentMessagesRef = useRef<{ reply: TiebaMessageItem[]; at: TiebaMessageItem[] }>({
    reply: [],
    at: [],
  });
  const externalReplyTimestampsRef = useRef<number[] | null>(null);
  const lastUnreadSyncAtRef = useRef<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (cardOpacityTimerRef.current) {
        clearTimeout(cardOpacityTimerRef.current);
        cardOpacityTimerRef.current = null;
      }
      if (signAbortRef.current) {
        signAbortRef.current.abort();
        signAbortRef.current = null;
      }
    };
  }, []);

  const enqueuePersist = useCallback((key: string, task: () => Promise<void>): Promise<void> => {
    const prev = persistQueuesRef.current.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    const settled = next.then(
      () => undefined,
      () => undefined
    );
    persistQueuesRef.current.set(key, settled);
    return next;
  }, []);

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

  const recomputeUnreadCount = useCallback((readTs: number) => {
    const blockedSet = new Set(blockedAuthorsRef.current);
    const filterValid = (items: TiebaMessageItem[]) =>
      items.filter((m) => !blockedSet.has(m.authorName) && m.time > readTs);

    const replyUnread =
      externalReplyTimestampsRef.current !== null
        ? externalReplyTimestampsRef.current.filter((t) => t > readTs).length
        : filterValid(recentMessagesRef.current.reply).length;
    const atUnread = filterValid(recentMessagesRef.current.at).length;

    if (mountedRef.current) {
      setUnreadMsgCount(replyUnread + atUnread);
    }
  }, []);

  const fetchAndSyncUnread = useCallback(
    async (targetSession: TiebaSession, epoch: number): Promise<void> => {
      lastUnreadSyncAtRef.current = Date.now();
      const [replyRes, atRes] = await Promise.allSettled([
        tiebaApi.fetchMessages(targetSession, 'reply', 1),
        tiebaApi.fetchMessages(targetSession, 'at', 1),
      ]);
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;

      const replyItems = settledValue(replyRes, recentMessagesRef.current.reply);
      const atItems = settledValue(atRes, recentMessagesRef.current.at);
      recentMessagesRef.current = { reply: replyItems, at: atItems };
      externalReplyTimestampsRef.current = null;

      const blockedSet = new Set(blockedAuthorsRef.current);
      const allValid = [...replyItems, ...atItems].filter((m) => !blockedSet.has(m.authorName));

      // First login (no stored read watermark for this uid): initialize to latest message time instead of exploding badge
      if (msgReadTsRef.current === 0) {
        const latestMsgTs = allValid.reduce((max, m) => (m.time > max ? m.time : max), 0);
        const baselineTs = latestMsgTs > 0 ? latestMsgTs : Math.floor(Date.now() / 1000);
        msgReadTsRef.current = baselineTs;
        setMsgReadTs(baselineTs);
        setUnreadMsgCount(0);
        enqueuePersist('msgReadTs', () => saveUidMsgReadTs(targetSession, baselineTs)).catch(
          () => undefined
        );
        return;
      }

      const cnt = allValid.filter((m) => m.time > msgReadTsRef.current).length;
      setUnreadMsgCount(cnt);
    },
    [enqueuePersist]
  );

  // Hydrate persisted state on startup with Promise.allSettled so one corrupted key never wipes the rest
  useEffect(() => {
    let active = true;
    const runHydrate = async () => {
      try {
        const results = await Promise.allSettled([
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
          tiebaStorage.loadFavoriteStickers(),
          tiebaStorage.loadPrevPageLanding(),
        ]);
        if (!active) return;

        const savedSession = settledValue(results[0], null);
        const savedTheme = settledValue<ThemeMode>(results[1], 'system');
        const savedBg = settledValue<BackgroundPreference>(results[2], DEFAULT_BACKGROUND_PREF);
        const savedOp = settledValue<number>(results[3], DEFAULT_CARD_OPACITY);
        const savedAutoSign = settledValue<boolean>(results[4], true);
        const savedSignSummary = settledValue<TiebaSignSummary | null>(results[5], null);
        const savedVisited = settledValue<TiebaBarInfo[]>(results[6], []);
        const savedHist = settledValue<TiebaHistoryItem[]>(results[7], []);
        const savedFavs = settledValue<TiebaSavedThread[]>(results[8], []);
        const savedBlocked = settledValue<string[]>(results[9], []);
        const savedBlockedBars = settledValue<string[]>(results[10], []);
        const savedBlockedAuthors = settledValue<string[]>(results[11], []);
        const savedDislikedTids = settledValue<string[]>(results[12], []);
        const savedStickers = settledValue<TiebaFavoriteSticker[]>(results[13], []);
        const savedPrevLanding = settledValue<PrevPageLanding>(results[14], 'bottom');

        const savedReadTs = savedSession ? await loadUidMsgReadTs(savedSession) : 0;
        if (!active) return;

        sessionRef.current = savedSession;
        autoSignEnabledRef.current = savedAutoSign;
        signSummaryRef.current = savedSignSummary;
        savedThreadsRef.current = savedFavs;
        blockedKeywordsRef.current = savedBlocked;
        blockedBarsRef.current = savedBlockedBars;
        blockedAuthorsRef.current = savedBlockedAuthors;
        dislikedTidsRef.current = savedDislikedTids;
        msgReadTsRef.current = savedReadTs;
        favoriteStickersRef.current = savedStickers;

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
      } finally {
        if (active) setIsHydrated(true);
      }
    };
    runHydrate();
    return () => {
      active = false;
    };
  }, []);

  const refreshFollowedBars = useCallback(async (): Promise<TiebaBarInfo[]> => {
    const curSession = sessionRef.current;
    if (!curSession?.bduss) return [];
    const epoch = sessionEpochRef.current;
    try {
      const bars = await tiebaApi.fetchFollowedBars(curSession);
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return [];
      followedBarsRef.current = bars;
      setFollowedBars(bars);
      return bars;
    } catch {
      return [];
    }
  }, []);

  const refreshCloudBookmarks = useCallback(async (): Promise<TiebaSavedThread[]> => {
    const curSession = sessionRef.current;
    if (!curSession?.bduss) {
      cloudSavedThreadsRef.current = [];
      setCloudSavedThreads([]);
      return [];
    }
    const epoch = sessionEpochRef.current;
    setCloudBookmarksLoading(true);
    try {
      const list = await tiebaApi.fetchCloudBookmarks(curSession, 0, 40);
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return [];
      cloudSavedThreadsRef.current = list;
      setCloudSavedThreads(list);
      return list;
    } catch {
      return [];
    } finally {
      if (mountedRef.current && epoch === sessionEpochRef.current) {
        setCloudBookmarksLoading(false);
      }
    }
  }, []);

  const executeSignAllBars = useCallback(
    async (opts: {
      silent: boolean;
      prefetchedBars?: TiebaBarInfo[];
      isAutoSign?: boolean;
    }): Promise<TiebaSignSummary | null> => {
      const curSession = sessionRef.current;
      if (!curSession?.bduss || signingRef.current) return null;

      const epoch = sessionEpochRef.current;
      const runId = ++signRunIdRef.current;
      const controller = new AbortController();
      signAbortRef.current = controller;
      signingRef.current = true;
      setSigningAll(true);

      try {
        let bars = opts.prefetchedBars;
        if (!bars || bars.length === 0) {
          bars = await tiebaApi
            .fetchFollowedBars(curSession)
            .catch(() => followedBarsRef.current);
          if (!mountedRef.current || epoch !== sessionEpochRef.current || controller.signal.aborted) {
            return null;
          }
          if (bars.length > 0 && !opts.isAutoSign) {
            followedBarsRef.current = bars;
            setFollowedBars(bars);
          }
        }
        if (bars.length === 0) return null;

        const summary = await invokeSignAllBars(
          curSession,
          bars,
          (done, total, kw) => {
            if (
              !opts.silent &&
              mountedRef.current &&
              epoch === sessionEpochRef.current &&
              signRunIdRef.current === runId &&
              !controller.signal.aborted
            ) {
              setSignProgressText(`拟人安全签到 (${done}/${total}) ${kw}吧`);
            }
          },
          controller.signal
        );

        if (!mountedRef.current || epoch !== sessionEpochRef.current || controller.signal.aborted) {
          return null;
        }

        // Write back followedBars[*].isSigned accurately
        const skippedUnavail = summary.skippedUnavailable || 0;
        if (!summary.stoppedReason && summary.failed === 0 && skippedUnavail === 0) {
          const signedBatchKeys = new Set(
            bars.map((b) => (b.id ? `id:${b.id}` : `name:${b.name}`))
          );
          const currentBars = followedBarsRef.current.length > 0 ? followedBarsRef.current : bars;
          let anyChanged = false;
          const nextBars = currentBars.map((b) => {
            const key = b.id ? `id:${b.id}` : `name:${b.name}`;
            if (signedBatchKeys.has(key) && !b.isSigned) {
              anyChanged = true;
              return { ...b, isSigned: true };
            }
            return b;
          });
          if (anyChanged || followedBarsRef.current.length === 0) {
            followedBarsRef.current = nextBars;
            setFollowedBars(nextBars);
          }
        } else if (summary.signed > 0) {
          // Partial sign or skipped unavailable bars: refresh authoritative per-bar isSigned flags
          tiebaApi
            .fetchFollowedBars(curSession)
            .then((fresh) => {
              if (mountedRef.current && epoch === sessionEpochRef.current && fresh.length > 0) {
                followedBarsRef.current = fresh;
                setFollowedBars(fresh);
              }
            })
            .catch(() => undefined);
        }

        // Do NOT mark today as fully signed if halted by risk-control/auth before finishing
        const accountedCount = summary.signed + summary.alreadySigned + skippedUnavail;
        const isIncompleteStop =
          Boolean(summary.stoppedReason) &&
          (accountedCount < summary.total || (summary.signed === 0 && summary.failed > 0));

        if (!isIncompleteStop) {
          signSummaryRef.current = summary;
          setSignSummary(summary);
          await enqueuePersist('signSummary', () => tiebaStorage.saveSignSummary(summary)).catch(
            () => undefined
          );
        }

        return summary;
      } catch {
        // On unexpected runtime/network exception, allow auto-sign retry later
        if (opts.isAutoSign && epoch === sessionEpochRef.current) {
          autoSignDayAttemptedRef.current = '';
        }
        return null;
      } finally {
        if (signRunIdRef.current === runId) {
          signingRef.current = false;
          if (signAbortRef.current === controller) {
            signAbortRef.current = null;
          }
          if (mountedRef.current) {
            setSigningAll(false);
            setSignProgressText(null);
          }
        }
      }
    },
    [enqueuePersist]
  );

  const runSignAllBars = useCallback(
    (silent = false): Promise<TiebaSignSummary | null> =>
      executeSignAllBars({ silent, isAutoSign: false }),
    [executeSignAllBars]
  );

  const maybeRunSilentAutoSign = useCallback(
    (prefetchedBars?: TiebaBarInfo[]) => {
      const curSession = sessionRef.current;
      if (!curSession?.bduss || !autoSignEnabledRef.current || signingRef.current) return;
      const todayKey = getBjtDayKey();
      if (signSummaryRef.current?.dayKey === todayKey) return;
      if (autoSignDayAttemptedRef.current === todayKey) return;
      autoSignDayAttemptedRef.current = todayKey;
      executeSignAllBars({
        silent: true,
        prefetchedBars,
        isAutoSign: true,
      }).catch(() => {
        autoSignDayAttemptedRef.current = '';
      });
    },
    [executeSignAllBars]
  );

  const sessionKey = session ? `${session.uid || ''}:${session.bduss}` : '';

  // Sync followed bars + cloud bookmarks + unread + silent auto-sign ONLY on login / account switch
  useEffect(() => {
    if (!isHydrated || !sessionKey) return;
    const curSession = sessionRef.current;
    if (!curSession?.bduss) return;
    const epoch = sessionEpochRef.current;

    const syncAll = async () => {
      const bars = await tiebaApi.fetchFollowedBars(curSession).catch(() => []);
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      if (bars.length > 0) {
        followedBarsRef.current = bars;
        setFollowedBars(bars);
      }

      tiebaApi
        .fetchCloudBookmarks(curSession, 0, 40)
        .then((list) => {
          if (mountedRef.current && epoch === sessionEpochRef.current) {
            cloudSavedThreadsRef.current = list;
            setCloudSavedThreads(list);
          }
        })
        .catch(() => undefined);

      fetchAndSyncUnread(curSession, epoch).catch(() => undefined);

      if (bars.length > 0) {
        maybeRunSilentAutoSign(bars);
      }
    };

    syncAll();
  }, [isHydrated, sessionKey, fetchAndSyncUnread, maybeRunSilentAutoSign]);

  // Lightweight listener when autoSignEnabled is turned ON while already logged in
  useEffect(() => {
    if (!isHydrated || !sessionKey || !autoSignEnabled) return;
    if (followedBarsRef.current.length > 0) {
      maybeRunSilentAutoSign(followedBarsRef.current);
    }
  }, [isHydrated, sessionKey, autoSignEnabled, maybeRunSilentAutoSign]);

  // Lightweight AppState foreground listener (auto-sign check + 30s-throttled unread sync, never resets feed)
  useEffect(() => {
    if (!isHydrated || !sessionKey) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const curSession = sessionRef.current;
      if (!curSession?.bduss) return;
      const epoch = sessionEpochRef.current;

      maybeRunSilentAutoSign(
        followedBarsRef.current.length > 0 ? followedBarsRef.current : undefined
      );

      if (Date.now() - lastUnreadSyncAtRef.current >= FOREGROUND_UNREAD_THROTTLE_MS) {
        fetchAndSyncUnread(curSession, epoch).catch(() => undefined);
      }
    });
    return () => {
      sub.remove();
    };
  }, [isHydrated, sessionKey, fetchAndSyncUnread, maybeRunSilentAutoSign]);

  const resetAccountScopedState = useCallback(() => {
    sessionEpochRef.current += 1;
    signRunIdRef.current += 1;
    if (signAbortRef.current) {
      signAbortRef.current.abort();
      signAbortRef.current = null;
    }
    signingRef.current = false;
    autoSignDayAttemptedRef.current = '';
    signSummaryRef.current = null;
    msgReadTsRef.current = 0;
    followedBarsRef.current = [];
    cloudSavedThreadsRef.current = [];
    recentMessagesRef.current = { reply: [], at: [] };
    externalReplyTimestampsRef.current = null;
    lastUnreadSyncAtRef.current = 0;

    invokeClearBarHotPoolCache();
    invokeClearTbsCache();

    if (mountedRef.current) {
      setSigningAll(false);
      setSignProgressText(null);
      setSignSummary(null);
      setMsgReadTs(0);
      setUnreadMsgCount(0);
      setFollowedBars([]);
      setCloudSavedThreads([]);
      setCloudBookmarksLoading(false);
    }
  }, []);

  const setSession = useCallback(
    async (next: TiebaSession) => {
      const prev = sessionRef.current;
      const switchingAccount = !isSameAccount(prev, next);

      if (switchingAccount) {
        resetAccountScopedState();
        // Immediately clear sessionRef before crossing async awaits so no concurrent callback
        // can read the previous account's credentials under the new epoch.
        sessionRef.current = null;
      }
      const targetEpoch = sessionEpochRef.current;

      // Wait for any in-flight logout cookie cleanup to complete before activating new login
      await cookieClearChainRef.current.catch(() => undefined);
      if (targetEpoch !== sessionEpochRef.current) return;

      if (switchingAccount) {
        await enqueuePersist('signSummary', () =>
          AsyncStorage.removeItem(SIGN_SUMMARY_STORAGE_KEY)
        ).catch(() => undefined);
        if (targetEpoch !== sessionEpochRef.current) return;
        const restoredReadTs = await loadUidMsgReadTs(next);
        if (targetEpoch !== sessionEpochRef.current) return;
        msgReadTsRef.current = restoredReadTs;
        if (mountedRef.current) {
          setMsgReadTs(restoredReadTs);
        }
      }

      sessionRef.current = next;
      if (mountedRef.current) {
        setSessionState(next);
      }
      await enqueuePersist('session', () => tiebaStorage.saveSession(next));
    },
    [enqueuePersist, resetAccountScopedState]
  );

  const logout = useCallback(async () => {
    resetAccountScopedState();
    invokeClearTbsCache();
    sessionRef.current = null;
    if (mountedRef.current) {
      setSessionState(null);
    }

    const cleanupTask = cookieClearChainRef.current.then(
      async () => {
        await Promise.allSettled([
          enqueuePersist('session', () => tiebaStorage.clearSession()),
          enqueuePersist('signSummary', () => AsyncStorage.removeItem(SIGN_SUMMARY_STORAGE_KEY)),
        ]);
        await clearNativeCookies().catch(() => undefined);
        if (!sessionRef.current) invokeClearTbsCache();
      },
      async () => {
        await Promise.allSettled([
          enqueuePersist('session', () => tiebaStorage.clearSession()),
          enqueuePersist('signSummary', () => AsyncStorage.removeItem(SIGN_SUMMARY_STORAGE_KEY)),
        ]);
        await clearNativeCookies().catch(() => undefined);
        if (!sessionRef.current) invokeClearTbsCache();
      }
    );
    cookieClearChainRef.current = cleanupTask.then(
      () => undefined,
      () => undefined
    );
    await cleanupTask;
  }, [enqueuePersist, resetAccountScopedState]);

  const setThemeMode = useCallback(
    async (mode: ThemeMode) => {
      setThemeModeState(mode);
      await enqueuePersist('themeMode', () => tiebaStorage.saveThemeMode(mode));
    },
    [enqueuePersist]
  );

  const setBackgroundPref = useCallback(
    async (pref: BackgroundPreference) => {
      setBackgroundPrefState(pref);
      await enqueuePersist('backgroundPref', () => tiebaStorage.saveBackgroundPref(pref));
    },
    [enqueuePersist]
  );

  const setCardOpacity = useCallback(
    (opacity: number, persist = true) => {
      const clamped = clampCardOpacity(opacity);
      setCardOpacityState(clamped);
      if (cardOpacityTimerRef.current) {
        clearTimeout(cardOpacityTimerRef.current);
        cardOpacityTimerRef.current = null;
      }
      if (persist) {
        cardOpacityTimerRef.current = setTimeout(() => {
          cardOpacityTimerRef.current = null;
          enqueuePersist('cardOpacity', () => tiebaStorage.saveCardOpacity(clamped)).catch(
            () => undefined
          );
        }, CARD_OPACITY_DEBOUNCE_MS);
      }
    },
    [enqueuePersist]
  );

  const setAutoSignEnabled = useCallback(
    async (enabled: boolean) => {
      autoSignEnabledRef.current = enabled;
      setAutoSignEnabledState(enabled);
      await enqueuePersist('autoSign', () => tiebaStorage.saveAutoSign(enabled));
    },
    [enqueuePersist]
  );

  const setPrevPageLanding = useCallback(
    async (pref: PrevPageLanding) => {
      const safe: PrevPageLanding = pref === 'top' ? 'top' : 'bottom';
      setPrevPageLandingState(safe);
      await enqueuePersist('prevPageLanding', () => tiebaStorage.savePrevPageLanding(safe));
    },
    [enqueuePersist]
  );

  const recordVisitedBar = useCallback(
    async (bar: TiebaBarInfo) => {
      await enqueuePersist('visitedBars', async () => {
        const next = await tiebaStorage.recordVisitedBar(bar);
        if (mountedRef.current) setVisitedBars(next);
      });
    },
    [enqueuePersist]
  );

  const clearVisitedBars = useCallback(async () => {
    setVisitedBars([]);
    await enqueuePersist('visitedBars', () => tiebaStorage.clearVisitedBars());
  }, [enqueuePersist]);

  const recordHistory = useCallback(
    async (item: TiebaHistoryItem) => {
      await enqueuePersist('history', async () => {
        const next = await tiebaStorage.recordHistory(item);
        if (mountedRef.current) setHistory(next);
      });
    },
    [enqueuePersist]
  );

  const removeHistory = useCallback(
    async (tid: string) => {
      await enqueuePersist('history', async () => {
        const next = await tiebaStorage.removeHistory(tid);
        if (mountedRef.current) setHistory(next);
      });
    },
    [enqueuePersist]
  );

  const clearHistory = useCallback(async () => {
    setHistory([]);
    await enqueuePersist('history', () => tiebaStorage.clearHistory());
  }, [enqueuePersist]);

  const toggleSavedThread = useCallback(
    async (
      item: TiebaSavedThread
    ): Promise<{ saved: boolean; syncedCloud: boolean; error?: string }> => {
      const tid = item.tid;
      if (togglingSaveTidsRef.current.has(tid)) {
        const alreadySaved =
          cloudSavedThreadsRef.current.some((s) => s.tid === tid) ||
          savedThreadsRef.current.some((s) => s.tid === tid);
        return { saved: alreadySaved, syncedCloud: false };
      }
      togglingSaveTidsRef.current.add(tid);

      try {
        const curSession = sessionRef.current;
        const epoch = sessionEpochRef.current;
        const existsCloud = cloudSavedThreadsRef.current.some((s) => s.tid === tid);
        const existsLocal = savedThreadsRef.current.some((s) => s.tid === tid);

        if (curSession?.bduss) {
          // If thread exists ONLY in guest-local bookmarks (not in cloud), tapping unsave removes local bookmark directly
          if (!existsCloud && existsLocal) {
            let nextLocal: TiebaSavedThread[] = [];
            await enqueuePersist('savedThreads', async () => {
              nextLocal = await tiebaStorage.toggleSavedThread(item);
            });
            savedThreadsRef.current = nextLocal;
            if (mountedRef.current) setSavedThreads(nextLocal);
            return { saved: nextLocal.some((s) => s.tid === tid), syncedCloud: false };
          }

          try {
            if (existsCloud) {
              await tiebaApi.removeCloudBookmark(curSession, tid);
              if (epoch !== sessionEpochRef.current) {
                return { saved: false, syncedCloud: true };
              }
              const nextCloud = cloudSavedThreadsRef.current.filter((s) => s.tid !== tid);
              cloudSavedThreadsRef.current = nextCloud;
              if (mountedRef.current) {
                setCloudSavedThreads((prev) => prev.filter((s) => s.tid !== tid));
              }
              if (savedThreadsRef.current.some((s) => s.tid === tid)) {
                let nextLocal: TiebaSavedThread[] = [];
                await enqueuePersist('savedThreads', async () => {
                  nextLocal = await tiebaStorage.toggleSavedThread(item);
                });
                savedThreadsRef.current = nextLocal;
                if (mountedRef.current) setSavedThreads(nextLocal);
              }
              return { saved: false, syncedCloud: true };
            } else {
              await tiebaApi.addCloudBookmark(curSession, tid, item.lastPostPid || '0');
              if (epoch !== sessionEpochRef.current) {
                return { saved: false, syncedCloud: false };
              }
              const added: TiebaSavedThread = { ...item, isCloud: true, savedAt: Date.now() };
              const nextCloud = [added, ...cloudSavedThreadsRef.current.filter((s) => s.tid !== tid)];
              cloudSavedThreadsRef.current = nextCloud;
              if (mountedRef.current) {
                setCloudSavedThreads((prev) => [added, ...prev.filter((s) => s.tid !== tid)]);
              }
              return { saved: true, syncedCloud: true };
            }
          } catch (err) {
            if (epoch !== sessionEpochRef.current) {
              return { saved: false, syncedCloud: false };
            }
            if (existsCloud) {
              // Unsave cloud bookmark failed: never fall through to toggleSavedThread (which would
              // insert a zombie local bookmark while the thread is still bookmarked in the cloud).
              return {
                saved: true,
                syncedCloud: false,
                error: err instanceof Error ? err.message : '取消云端收藏失败，请稍后重试',
              };
            }
            // Graceful fallback to local bookmark so user never loses their newly saved thread
            let nextLocal: TiebaSavedThread[] = [];
            await enqueuePersist('savedThreads', async () => {
              nextLocal = await tiebaStorage.toggleSavedThread(item);
            });
            savedThreadsRef.current = nextLocal;
            if (mountedRef.current) setSavedThreads(nextLocal);
            return {
              saved: nextLocal.some((s) => s.tid === tid),
              syncedCloud: false,
              error: err instanceof Error ? err.message : '云端同步失败，已暂存本地',
            };
          }
        }

        let nextLocal: TiebaSavedThread[] = [];
        await enqueuePersist('savedThreads', async () => {
          nextLocal = await tiebaStorage.toggleSavedThread(item);
        });
        savedThreadsRef.current = nextLocal;
        if (mountedRef.current) setSavedThreads(nextLocal);
        return { saved: nextLocal.some((s) => s.tid === tid), syncedCloud: false };
      } finally {
        togglingSaveTidsRef.current.delete(tid);
      }
    },
    [enqueuePersist]
  );

  const removeLocalSavedThread = useCallback(
    async (tid: string): Promise<void> => {
      const cleanTid = tid.trim();
      if (!cleanTid) return;
      if (togglingSaveTidsRef.current.has(cleanTid)) return;
      togglingSaveTidsRef.current.add(cleanTid);

      try {
        let nextLocal: TiebaSavedThread[] = savedThreadsRef.current;
        await enqueuePersist('savedThreads', async () => {
          const current = await tiebaStorage.loadSavedThreads();
          const existing = current.find((s) => s && s.tid === cleanTid);
          if (existing) {
            nextLocal = await tiebaStorage.toggleSavedThread(existing);
          } else {
            nextLocal = current;
          }
        });
        savedThreadsRef.current = nextLocal;
        if (mountedRef.current) setSavedThreads(nextLocal);
      } finally {
        togglingSaveTidsRef.current.delete(cleanTid);
      }
    },
    [enqueuePersist]
  );

  const isThreadSaved = useCallback(
    (tid: string) =>
      cloudSavedThreadsRef.current.some((s) => s.tid === tid) ||
      savedThreadsRef.current.some((s) => s.tid === tid),
    []
  );

  const addBlockedKeyword = useCallback(
    async (kw: string) => {
      const clean = kw.trim();
      if (!clean) return;
      const lower = clean.toLowerCase();
      const prev = blockedKeywordsRef.current;
      if (prev.some((k) => k.toLowerCase() === lower)) return;
      const next = [clean, ...prev];
      blockedKeywordsRef.current = next;
      setBlockedKeywords((cur) => (cur.some((k) => k.toLowerCase() === lower) ? cur : [clean, ...cur]));
      await enqueuePersist('blockedKeywords', () =>
        tiebaStorage.saveBlockedKeywords(blockedKeywordsRef.current)
      );
    },
    [enqueuePersist]
  );

  const removeBlockedKeyword = useCallback(
    async (kw: string) => {
      const lower = kw.trim().toLowerCase();
      const next = blockedKeywordsRef.current.filter((k) => k.toLowerCase() !== lower);
      blockedKeywordsRef.current = next;
      setBlockedKeywords((cur) => cur.filter((k) => k.toLowerCase() !== lower));
      await enqueuePersist('blockedKeywords', () =>
        tiebaStorage.saveBlockedKeywords(blockedKeywordsRef.current)
      );
    },
    [enqueuePersist]
  );

  const addBlockedBar = useCallback(
    async (barName: string, tid?: string, fid?: string) => {
      const clean = barName.trim();
      if (!clean) return;
      const lower = clean.toLowerCase();
      const prev = blockedBarsRef.current;
      if (!prev.some((b) => b.toLowerCase() === lower)) {
        const next = [clean, ...prev];
        blockedBarsRef.current = next;
        setBlockedBars((cur) => (cur.some((b) => b.toLowerCase() === lower) ? cur : [clean, ...cur]));
        await enqueuePersist('blockedBars', () =>
          tiebaStorage.saveBlockedBars(blockedBarsRef.current)
        );
      }
      const curSession = sessionRef.current;
      if (curSession?.bduss && tid) {
        tiebaApi
          .submitDislike({ session: curSession, tid, fid, reason: 'block_bar' })
          .catch(() => undefined);
      }
    },
    [enqueuePersist]
  );

  const removeBlockedBar = useCallback(
    async (barName: string) => {
      const lower = barName.trim().toLowerCase();
      const next = blockedBarsRef.current.filter((b) => b.toLowerCase() !== lower);
      blockedBarsRef.current = next;
      setBlockedBars((cur) => cur.filter((b) => b.toLowerCase() !== lower));
      await enqueuePersist('blockedBars', () =>
        tiebaStorage.saveBlockedBars(blockedBarsRef.current)
      );
    },
    [enqueuePersist]
  );

  const addBlockedAuthor = useCallback(
    async (authorName: string, tid?: string, fid?: string) => {
      const clean = authorName.trim();
      if (!clean) return;
      const prev = blockedAuthorsRef.current;
      if (!prev.includes(clean)) {
        const next = [clean, ...prev];
        blockedAuthorsRef.current = next;
        setBlockedAuthors((cur) => (cur.includes(clean) ? cur : [clean, ...cur]));
        recomputeUnreadCount(msgReadTsRef.current);
        await enqueuePersist('blockedAuthors', () =>
          tiebaStorage.saveBlockedAuthors(blockedAuthorsRef.current)
        );
      }
      const curSession = sessionRef.current;
      if (curSession?.bduss && tid) {
        tiebaApi
          .submitDislike({ session: curSession, tid, fid, reason: 'block_author' })
          .catch(() => undefined);
      }
    },
    [enqueuePersist, recomputeUnreadCount]
  );

  const removeBlockedAuthor = useCallback(
    async (authorName: string) => {
      const next = blockedAuthorsRef.current.filter((a) => a !== authorName);
      blockedAuthorsRef.current = next;
      setBlockedAuthors((cur) => cur.filter((a) => a !== authorName));
      recomputeUnreadCount(msgReadTsRef.current);
      await enqueuePersist('blockedAuthors', () =>
        tiebaStorage.saveBlockedAuthors(blockedAuthorsRef.current)
      );
    },
    [enqueuePersist, recomputeUnreadCount]
  );

  const dislikeThread = useCallback(
    async (tid: string, fid?: string) => {
      const clean = tid.trim();
      if (!clean) return;
      const prev = dislikedTidsRef.current;
      const next = [clean, ...prev.filter((t) => t !== clean)].slice(0, 300);
      dislikedTidsRef.current = next;
      setDislikedTids((cur) => [clean, ...cur.filter((t) => t !== clean)].slice(0, 300));
      await enqueuePersist('dislikedTids', () =>
        tiebaStorage.saveDislikedTids(dislikedTidsRef.current)
      );
      const curSession = sessionRef.current;
      if (curSession?.bduss) {
        tiebaApi
          .submitDislike({ session: curSession, tid: clean, fid, reason: 'dislike' })
          .catch(() => undefined);
      }
    },
    [enqueuePersist]
  );

  const clearDislikedTids = useCallback(async () => {
    dislikedTidsRef.current = [];
    setDislikedTids([]);
    await enqueuePersist('dislikedTids', () => tiebaStorage.saveDislikedTids([]));
  }, [enqueuePersist]);

  const markMessagesRead = useCallback(
    (latestTs?: number) => {
      const curSession = sessionRef.current;
      let candidateTs: number;
      if (typeof latestTs === 'number' && Number.isFinite(latestTs) && latestTs > 0) {
        candidateTs = latestTs;
      } else {
        // Mark-all-read: advance watermark past now and all known cached message timestamps
        const nowSec = Math.floor(Date.now() / 1000);
        const maxReply = recentMessagesRef.current.reply.reduce(
          (m, item) => (item.time > m ? item.time : m),
          0
        );
        const maxAt = recentMessagesRef.current.at.reduce(
          (m, item) => (item.time > m ? item.time : m),
          0
        );
        const maxExt = (externalReplyTimestampsRef.current || []).reduce(
          (m, t) => (t > m ? t : m),
          0
        );
        candidateTs = Math.max(nowSec, maxReply, maxAt, maxExt);
      }

      // Strictly monotonic: never move read watermark backward
      const nextTs = Math.max(msgReadTsRef.current, candidateTs);
      msgReadTsRef.current = nextTs;
      setMsgReadTs(nextTs);
      recomputeUnreadCount(nextTs);

      if (curSession) {
        enqueuePersist('msgReadTs', () => saveUidMsgReadTs(curSession, nextTs)).catch(
          () => undefined
        );
      }
    },
    [enqueuePersist, recomputeUnreadCount]
  );

  const syncUnreadFromTimestamps = useCallback(
    (timestamps: number[]) => {
      if (!sessionRef.current?.bduss) return;
      externalReplyTimestampsRef.current = timestamps;
      recomputeUnreadCount(msgReadTsRef.current);
    },
    [recomputeUnreadCount]
  );

  const addFavoriteSticker = useCallback(
    async (
      source: string,
      meta?: { width?: number; height?: number }
    ): Promise<{ sticker: TiebaFavoriteSticker; duplicate: boolean }> => {
      const clean = source.trim();
      if (!clean) throw new Error('图片地址无效');

      const existingBefore = favoriteStickersRef.current.find(
        (s) => (s.originUrl && s.originUrl === clean) || s.localUri === clean
      );
      if (existingBefore) {
        return { sticker: existingBefore, duplicate: true };
      }

      const inFlight = pendingStickerSourcesRef.current.get(clean);
      if (inFlight) {
        const res = await inFlight;
        return { sticker: res.sticker, duplicate: true };
      }

      const work = (async () => {
        const id = `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const saved = await downloadImageToLocalNative(clean, 'tieba_stickers', id);
        const existingAfter = favoriteStickersRef.current.find(
          (s) => (s.originUrl && s.originUrl === clean) || s.localUri === clean
        );
        if (existingAfter) {
          return { sticker: existingAfter, duplicate: true };
        }
        const sticker: TiebaFavoriteSticker = {
          id,
          localUri: saved.localUri,
          originUrl: /^https?:\/\//i.test(clean) ? clean : undefined,
          width: saved.width || meta?.width || 500,
          height: saved.height || meta?.height || 500,
          mimeType: saved.mimeType || 'image/jpeg',
          addedAt: Date.now(),
        };
        const next = [
          sticker,
          ...favoriteStickersRef.current.filter((s) => s.id !== sticker.id),
        ].slice(0, 120);
        favoriteStickersRef.current = next;
        if (mountedRef.current) {
          setFavoriteStickers((prev) =>
            [sticker, ...prev.filter((s) => s.id !== sticker.id)].slice(0, 120)
          );
        }
        await enqueuePersist('favoriteStickers', () =>
          tiebaStorage.saveFavoriteStickers(favoriteStickersRef.current)
        );
        return { sticker, duplicate: false };
      })();

      pendingStickerSourcesRef.current.set(clean, work);
      try {
        return await work;
      } finally {
        pendingStickerSourcesRef.current.delete(clean);
      }
    },
    [enqueuePersist]
  );

  const removeFavoriteSticker = useCallback(
    async (id: string) => {
      const target = favoriteStickersRef.current.find((s) => s.id === id);
      const next = favoriteStickersRef.current.filter((s) => s.id !== id);
      favoriteStickersRef.current = next;
      setFavoriteStickers((prev) => prev.filter((s) => s.id !== id));
      await enqueuePersist('favoriteStickers', () =>
        tiebaStorage.saveFavoriteStickers(favoriteStickersRef.current)
      );
      if (target?.localUri) {
        try {
          const f = new File(target.localUri);
          if (f.exists) f.delete();
        } catch {
          // ignore cleanup failure
        }
      }
    },
    [enqueuePersist]
  );

  // Stable action slice (never recreates on high-frequency data array updates)
  const actionsSlice = useMemo(
    () => ({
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
      removeLocalSavedThread,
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
      removeLocalSavedThread,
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

  // Low-frequency theme slice
  const themeSlice = useMemo(
    () => ({
      themeMode,
      themeTone,
      isDark,
      isWarm,
      palette,
      backgroundPref,
      cardOpacity,
    }),
    [themeMode, themeTone, isDark, isWarm, palette, backgroundPref, cardOpacity]
  );

  const value = useMemo<AppContextValue>(
    () => ({
      isHydrated,
      session,
      ...themeSlice,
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
      ...actionsSlice,
    }),
    [
      isHydrated,
      session,
      themeSlice,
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
      actionsSlice,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
