import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  FlatList as GHFlatList,
  RefreshControl as GHRefreshControl,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { TiebaThreadCard } from '@/components/TiebaThreadCard';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { tiebaApi } from '@/services/tiebaApi';
import {
  formatCount,
  matchesBlockedKeyword,
  resolveBarFilterVisibility,
} from '@/services/tiebaHelpers';
import type {
  TiebaBarHotDays,
  TiebaBarHotWindowMatch,
  TiebaBarInfo,
  TiebaThreadItem,
} from '@/types/tieba';

type SortTab = 'hot' | 'reply' | 'new' | 'good';

const HOT_PAGE_SIZE = 25;

const SORT_TABS: ReadonlyArray<{
  key: SortTab;
  label: string;
  icon?: 'flame';
}> = [
  { key: 'hot', label: '热帖', icon: 'flame' },
  { key: 'reply', label: '最新回复' },
  { key: 'new', label: '最新发布' },
  { key: 'good', label: '只看精品' },
];

const HOT_DAYS_OPTIONS: ReadonlyArray<{
  days: TiebaBarHotDays;
  label: string;
}> = [
  { days: 1, label: '24小时' },
  { days: 3, label: '近3日' },
  { days: 7, label: '近7日' },
];

export default function BarDetailScreen() {
  const params = useLocalSearchParams<{ kw: string; search?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    palette,
    session,
    recordVisitedBar,
    blockedKeywords,
    blockedAuthors,
    dislikedTids,
  } = useApp();

  const rawKw = Array.isArray(params.kw) ? params.kw[0] : params.kw;
  const kw = (rawKw || '').trim();
  const rawParamSearch = Array.isArray(params.search) ? params.search[0] : params.search;
  const paramSearch = (rawParamSearch || '').trim();
  const sessionKey = session ? `${session.uid || ''}:${session.bduss}` : '';
  const scopeKey = `${kw}::${sessionKey}`;

  const [barInfo, setBarInfo] = useState<TiebaBarInfo | null>(null);
  const [threads, setThreads] = useState<TiebaThreadItem[]>([]);
  const [sortTab, setSortTab] = useState<SortTab>('hot');
  const [hotDays, setHotDays] = useState<TiebaBarHotDays>(1);
  const [hotWindowMatch, setHotWindowMatch] = useState<TiebaBarHotWindowMatch>('created');
  const [hotAllThreads, setHotAllThreads] = useState<TiebaThreadItem[]>([]);
  const [searchText, setSearchText] = useState(paramSearch);
  const [activeWord, setActiveWord] = useState(paramSearch);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [signing, setSigning] = useState(false);
  const [signedHere, setSignedHere] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filterBarVisible, setFilterBarVisible] = useState(true);
  const [filterBarHeight, setFilterBarHeight] = useState(82);

  const mountedRef = useRef(true);
  const prevScopeKeyRef = useRef(scopeKey);
  const currentScopeKeyRef = useRef(scopeKey);
  currentScopeKeyRef.current = scopeKey;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const reqEpochRef = useRef(0);
  const hotAllThreadsRef = useRef<TiebaThreadItem[]>([]);
  const loadingMoreRef = useRef(false);
  const refreshingRef = useRef(false);
  const barListRef = useRef<React.ComponentRef<typeof GHFlatList<TiebaThreadItem>>>(null);
  const listAnim = useRef(new Animated.Value(1)).current;
  const filterBarVisibleRef = useRef(true);
  const filterBarAnim = useRef(new Animated.Value(1)).current;
  const lastScrollYRef = useRef(0);
  const scrollAnchorYRef = useRef(0);
  const scrollDirRef = useRef<0 | 1 | -1>(0);
  const scrollingToTopUntilRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reqEpochRef.current += 1;
    };
  }, []);

  const animateChange = useCallback(() => {
    listAnim.setValue(0);
    Animated.timing(listAnim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
  }, [listAnim]);

  const setFilterBarShown = useCallback(
    (visible: boolean) => {
      if (filterBarVisibleRef.current === visible) return;
      filterBarVisibleRef.current = visible;
      setFilterBarVisible(visible);
      Animated.timing(filterBarAnim, {
        toValue: visible ? 1 : 0,
        duration: 180,
        useNativeDriver: true,
      }).start();
    },
    [filterBarAnim]
  );

  const resetFilterBar = useCallback(
    (scrollingToTop = false) => {
      scrollingToTopUntilRef.current =
        scrollingToTop && lastScrollYRef.current > 24 ? Date.now() + 500 : 0;
      lastScrollYRef.current = 0;
      scrollAnchorYRef.current = 0;
      scrollDirRef.current = 0;
      setFilterBarShown(true);
    },
    [setFilterBarShown]
  );

  useEffect(() => {
    resetFilterBar(false);
  }, [kw, resetFilterBar]);

  const handleListScroll = useCallback(
    (e: {
      nativeEvent: {
        contentOffset: { y: number };
        layoutMeasurement: { height: number };
        contentSize: { height: number };
      };
    }) => {
      if (activeWord) return;
      const y = Math.max(0, e.nativeEvent.contentOffset.y);
      const prevY = lastScrollYRef.current;
      const stepDy = y - prevY;
      lastScrollYRef.current = y;

      if (scrollingToTopUntilRef.current > 0) {
        if (y <= 24 || Date.now() >= scrollingToTopUntilRef.current) {
          scrollingToTopUntilRef.current = 0;
          scrollAnchorYRef.current = y;
          scrollDirRef.current = 0;
        } else {
          scrollAnchorYRef.current = y;
          return;
        }
      }

      if (stepDy > 0) {
        if (scrollDirRef.current !== 1) {
          scrollDirRef.current = 1;
          scrollAnchorYRef.current = prevY;
        }
      } else if (stepDy < 0) {
        if (scrollDirRef.current !== -1) {
          scrollDirRef.current = -1;
          scrollAnchorYRef.current = prevY;
        }
      }

      const dy = stepDy === 0 ? 0 : y - scrollAnchorYRef.current;
      const nextVisible = resolveBarFilterVisibility({
        currentVisible: filterBarVisibleRef.current,
        y,
        dy,
        contentHeight: e.nativeEvent.contentSize.height,
        layoutHeight: e.nativeEvent.layoutMeasurement.height,
      });
      if (nextVisible !== filterBarVisibleRef.current) {
        scrollAnchorYRef.current = y;
        setFilterBarShown(nextVisible);
      }
    },
    [activeWord, setFilterBarShown]
  );

  const dedupeThreads = useCallback((list: TiebaThreadItem[]): TiebaThreadItem[] => {
    const seen = new Set<string>();
    const out: TiebaThreadItem[] = [];
    for (const item of list) {
      if (item.tid && !seen.has(item.tid)) {
        seen.add(item.tid);
        out.push(item);
      }
    }
    return out;
  }, []);

  const loadThreads = useCallback(
    async (targetPage: number, append: boolean, wordOverride?: string, isRefresh = false) => {
      if (!kw) return;
      const trimmedWord = (wordOverride !== undefined ? wordOverride : activeWord).trim();

      // Local synchronous pagination for Hot tab (zero extra network calls)
      if (!trimmedWord && sortTab === 'hot' && append) {
        if (refreshingRef.current) return;
        const allHot = hotAllThreadsRef.current;
        const sliceEnd = targetPage * HOT_PAGE_SIZE;
        setThreads(allHot.slice(0, sliceEnd));
        setPage(targetPage);
        setHasMore(sliceEnd < allHot.length);
        return;
      }

      if (append && (loadingMoreRef.current || refreshingRef.current)) return;

      const epoch = ++reqEpochRef.current;
      const curSession = sessionRef.current;
      if (!append) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
        if (isRefresh) {
          refreshingRef.current = true;
          setRefreshing(true);
        } else {
          refreshingRef.current = false;
          setRefreshing(false);
          setLoading(true);
        }
      } else {
        loadingMoreRef.current = true;
        setLoadingMore(true);
      }
      setErrorMsg(null);

      try {
        if (trimmedWord) {
          const res = await tiebaApi.searchThreads({
            kw,
            word: trimmedWord,
            page: targetPage,
            sort: 'relevance',
            session: curSession,
          });
          if (!mountedRef.current || epoch !== reqEpochRef.current) return;
          const uniqueBatch = dedupeThreads(res.threads);
          setPage(targetPage);
          setHasMore(res.hasMore);
          setThreads((prev) => {
            if (!append) return uniqueBatch;
            const seen = new Set(prev.map((x) => x.tid));
            return [...prev, ...uniqueBatch.filter((x) => !seen.has(x.tid))];
          });
        } else if (sortTab === 'hot') {
          const res = await tiebaApi.fetchBarHotThreads({
            kw,
            days: hotDays,
            session: curSession,
            forceRefresh: isRefresh,
          });
          if (!mountedRef.current || epoch !== reqEpochRef.current) return;
          const uniqueHot = dedupeThreads(res.threads);
          setBarInfo((prev) => {
            const sameBar =
              prev &&
              (!prev.name ||
                !res.bar.name ||
                prev.name.toLowerCase() === res.bar.name.toLowerCase());
            const fallback = sameBar ? prev : null;
            return {
              ...res.bar,
              id: res.bar.id || fallback?.id || '',
              avatar: res.bar.avatar || fallback?.avatar,
              slogan: res.bar.slogan || fallback?.slogan,
              postNum: res.bar.postNum || fallback?.postNum,
              memberNum: res.bar.memberNum || fallback?.memberNum,
              levelId: res.bar.levelId || fallback?.levelId,
            };
          });
          setSignedHere(Boolean(res.bar.isSigned));
          recordVisitedBar(res.bar).catch(() => undefined);
          setHotWindowMatch(res.windowMatch);
          hotAllThreadsRef.current = uniqueHot;
          setHotAllThreads(uniqueHot);
          setThreads(uniqueHot.slice(0, HOT_PAGE_SIZE));
          setPage(1);
          setHasMore(uniqueHot.length > HOT_PAGE_SIZE);
        } else {
          const res = await tiebaApi.fetchBarThreads({
            kw,
            page: targetPage,
            sortType: sortTab === 'new' ? 1 : 0,
            goodOnly: sortTab === 'good',
            session: curSession,
          });
          if (!mountedRef.current || epoch !== reqEpochRef.current) return;
          const uniqueBatch = dedupeThreads(res.threads);
          setBarInfo((prev) => {
            const sameBar =
              prev &&
              (!prev.name ||
                !res.bar.name ||
                prev.name.toLowerCase() === res.bar.name.toLowerCase());
            const fallback = sameBar ? prev : null;
            return {
              ...res.bar,
              id: res.bar.id || fallback?.id || '',
              avatar: res.bar.avatar || fallback?.avatar,
              slogan: res.bar.slogan || fallback?.slogan,
              postNum: res.bar.postNum || fallback?.postNum,
              memberNum: res.bar.memberNum || fallback?.memberNum,
              levelId: res.bar.levelId || fallback?.levelId,
            };
          });
          setSignedHere(Boolean(res.bar.isSigned));
          if (targetPage === 1 && !append) {
            recordVisitedBar(res.bar).catch(() => undefined);
          }
          setPage(targetPage);
          setHasMore(res.hasMore);
          setThreads((prev) => {
            if (!append) return uniqueBatch;
            const seen = new Set(prev.map((x) => x.tid));
            return [...prev, ...uniqueBatch.filter((x) => !seen.has(x.tid))];
          });
        }
      } catch (err) {
        if (!mountedRef.current || epoch !== reqEpochRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : '加载贴吧失败');
        if (!append && !isRefresh) {
          setThreads([]);
          setHasMore(false);
          if (!trimmedWord && sortTab === 'hot') {
            hotAllThreadsRef.current = [];
            setHotAllThreads([]);
          }
        }
      } finally {
        if (mountedRef.current && epoch === reqEpochRef.current) {
          setLoading(false);
          refreshingRef.current = false;
          setRefreshing(false);
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    },
    [kw, activeWord, sortTab, hotDays, sessionKey, recordVisitedBar, dedupeThreads]
  );

  // Full reset when kw or logged-in account changes, then single clean load
  useEffect(() => {
    const scopeChanged = prevScopeKeyRef.current !== scopeKey;
    if (scopeChanged) {
      prevScopeKeyRef.current = scopeKey;
      reqEpochRef.current += 1;
      loadingMoreRef.current = false;
      refreshingRef.current = false;
      hotAllThreadsRef.current = [];
      setSignedHere(false);
      setBarInfo(null);
      setThreads([]);
      setHotAllThreads([]);
      setPage(1);
      setHasMore(true);
      setErrorMsg(null);
      setLoading(Boolean(kw));
      setLoadingMore(false);
      setRefreshing(false);
      setSearchText(paramSearch);
      resetFilterBar(false);
      if (activeWord !== paramSearch) {
        setActiveWord(paramSearch);
        return;
      }
    }
    loadThreads(1, false);
  }, [scopeKey, kw, paramSearch, activeWord, loadThreads, resetFilterBar]);

  const handleSortTabPress = useCallback(
    async (targetTab: SortTab) => {
      resetFilterBar(true);
      barListRef.current?.scrollToOffset({ offset: 0, animated: true });
      if (sortTab === targetTab) {
        if (refreshingRef.current) return;
        await loadThreads(1, false, undefined, true);
        return;
      }
      setPage(1);
      setLoading(true);
      animateChange();
      setSortTab(targetTab);
    },
    [animateChange, loadThreads, resetFilterBar, sortTab]
  );

  const handleHotDaysPress = useCallback(
    async (targetDays: TiebaBarHotDays) => {
      resetFilterBar(true);
      barListRef.current?.scrollToOffset({ offset: 0, animated: true });
      if (hotDays === targetDays) {
        if (refreshingRef.current) return;
        await loadThreads(1, false, undefined, true);
        return;
      }
      setPage(1);
      setLoading(true);
      animateChange();
      setHotDays(targetDays);
    },
    [animateChange, hotDays, loadThreads, resetFilterBar]
  );

  const handleSignBar = async () => {
    if (signing) return;
    if (!session) {
      Alert.alert('请先登录', '登录百度贴吧账号即可一键签到本吧。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }
    const targetName = barInfo?.name || kw;
    const signScope = currentScopeKeyRef.current;
    setSigning(true);
    try {
      const res = await tiebaApi.signBar(session, targetName);
      if (!mountedRef.current) return;
      const sameScope = currentScopeKeyRef.current === signScope;
      if (res === 'signed') {
        if (sameScope) setSignedHere(true);
        Alert.alert('签到成功', `已在「${targetName}吧」完成今日签到！`);
      } else if (res === 'already') {
        if (sameScope) setSignedHere(true);
        Alert.alert('今日已签', `今天已经在「${targetName}吧」签过到啦。`);
      } else if (res === 'ratelimit') {
        Alert.alert('频率保护提醒', '贴吧接口提示操作频繁或需要验证，请稍后再试。');
      } else if (res === 'auth') {
        Alert.alert('登录状态失效', '请重新登录百度贴吧账号后再签到。');
      } else {
        Alert.alert('签到未成功', '可能需要先关注该吧或稍后再试。');
      }
    } finally {
      if (mountedRef.current) setSigning(false);
    }
  };

  const handleOpenNewThread = () => {
    if (!session) {
      Alert.alert('请先登录', '发新帖需要登录百度贴吧账号。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }
    router.push({
      pathname: '/compose',
      params: {
        mode: 'thread',
        kw: barInfo?.name || kw,
        fid: barInfo?.id || '',
      },
    });
  };

  const dislikedTidSet = useMemo(() => new Set(dislikedTids), [dislikedTids]);
  const blockedAuthorSet = useMemo(() => new Set(blockedAuthors), [blockedAuthors]);

  const isThreadVisible = useCallback(
    (t: TiebaThreadItem) =>
      !dislikedTidSet.has(t.tid) &&
      !(t.authorName && blockedAuthorSet.has(t.authorName)) &&
      !matchesBlockedKeyword(t.title, blockedKeywords) &&
      !matchesBlockedKeyword(t.abstractText || '', blockedKeywords),
    [dislikedTidSet, blockedAuthorSet, blockedKeywords]
  );

  const bottomSafePad = Math.max(32, insets.bottom + 24);

  const isHotBrowse = !activeWord && sortTab === 'hot';

  const filteredHotAll = useMemo(
    () => hotAllThreads.filter(isThreadVisible),
    [hotAllThreads, isThreadVisible]
  );

  const visibleThreads = useMemo(
    () =>
      isHotBrowse
        ? filteredHotAll.slice(0, page * HOT_PAGE_SIZE)
        : threads.filter(isThreadVisible),
    [isHotBrowse, filteredHotAll, page, threads, isThreadVisible]
  );

  const filteredHotAllCount = filteredHotAll.length;
  const effectiveHasMore = isHotBrowse
    ? page * HOT_PAGE_SIZE < filteredHotAll.length
    : hasMore;

  const hotWindowLabel =
    hotWindowMatch === 'created'
      ? '本吧热帖'
      : hotWindowMatch === 'active'
        ? '近期活跃'
        : '本吧热门';

  const topInset = activeWord ? 0 : filterBarHeight;

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen
        options={{
          title: `${barInfo?.name || kw}吧`,
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Pressable
                onPress={handleOpenNewThread}
                style={[
                  styles.headerSignBtn,
                  {
                    backgroundColor: palette.accentSoft,
                    borderColor: palette.accent,
                  },
                ]}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}
                >
                  发帖
                </Text>
              </Pressable>
              <Pressable
                onPress={handleSignBar}
                disabled={signing}
                style={[
                  styles.headerSignBtn,
                  {
                    backgroundColor: signedHere ? palette.surfaceAlt : palette.accent,
                    borderColor: signedHere ? palette.glassBorder : palette.accent,
                  },
                ]}
              >
                {signing ? (
                  <ActivityIndicator
                    size="small"
                    color={signedHere ? palette.accent : palette.accentText}
                  />
                ) : (
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: signedHere ? palette.textSecondary : palette.accentText,
                    }}
                  >
                    {signedHere ? '已签' : '签到'}
                  </Text>
                )}
              </Pressable>
            </View>
          ),
        }}
      />

      {/* Pinned Frosted Bar Header + Search */}
      <View
        style={[
          styles.topPanel,
          {
            backgroundColor: palette.surface,
            borderBottomColor: !activeWord && filterBarVisible ? 'transparent' : palette.divider,
          },
        ]}
      >
        {barInfo ? (
          <View style={styles.barMetaRow}>
            {barInfo.avatar ? (
              <ExpoImage source={{ uri: barInfo.avatar }} style={styles.barAvatar} contentFit="cover" />
            ) : (
              <View style={[styles.barAvatarFallback, { backgroundColor: palette.accentSoft }]}>
                <Ionicons name="snow" size={20} color={palette.accent} />
              </View>
            )}
            <View style={{ flex: 1, gap: 2 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.barSlogan, { color: palette.textSecondary }]} numberOfLines={1}>
                {barInfo.slogan || `${barInfo.name}吧 · 纯图文零广告`}
              </Text>
              <Text style={[styles.barStats, { color: palette.textMuted }]}>
                关注 {formatCount(barInfo.memberNum)} · 帖子 {formatCount(barInfo.postNum)}
                {barInfo.levelId ? ` · Lv.${barInfo.levelId}` : ''}
              </Text>
            </View>
          </View>
        ) : null}

        <View style={[styles.searchRow, { backgroundColor: palette.glassBg, borderColor: palette.glassBorder }]}>
          <Ionicons name="search-outline" size={15} color={palette.textMuted} />
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            onSubmitEditing={() => {
              const nextWord = searchText.trim();
              resetFilterBar(true);
              barListRef.current?.scrollToOffset({ offset: 0, animated: true });
              if (nextWord !== activeWord) {
                if (!nextWord) {
                  setThreads([]);
                  setPage(1);
                  setHasMore(true);
                  setErrorMsg(null);
                }
                setLoading(true);
                setActiveWord(nextWord);
                animateChange();
              } else {
                loadThreads(1, false, nextWord, false);
              }
            }}
            placeholder={`在 ${barInfo?.name || kw}吧 内搜帖…`}
            placeholderTextColor={palette.textMuted}
            style={[styles.searchInput, { color: palette.text }]}
            returnKeyType="search"
          />
          {searchText ? (
            <Pressable
              onPress={() => {
                setSearchText('');
                if (activeWord) {
                  resetFilterBar(true);
                  barListRef.current?.scrollToOffset({ offset: 0, animated: true });
                  setThreads([]);
                  setPage(1);
                  setHasMore(true);
                  setErrorMsg(null);
                  setLoading(true);
                  setActiveWord('');
                  animateChange();
                }
              }}
              hitSlop={8}
            >
              <Ionicons name="close-circle" size={16} color={palette.textMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.body}>
        {!activeWord ? (
          <Animated.View
            pointerEvents={filterBarVisible ? 'auto' : 'none'}
            onLayout={(e) => {
              const h = Math.round(e.nativeEvent.layout.height);
              if (h > 20 && Math.abs(h - filterBarHeight) > 1) {
                setFilterBarHeight(h);
              }
            }}
            style={[
              styles.collapsibleFilterBar,
              {
                backgroundColor: palette.surface,
                borderBottomColor: palette.divider,
                opacity: filterBarAnim,
                transform: [
                  {
                    translateY: filterBarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-(filterBarHeight + 8), 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <View style={styles.filterRow}>
              {SORT_TABS.map((opt) => {
                const active = sortTab === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => handleSortTabPress(opt.key)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active
                          ? opt.key === 'good'
                            ? palette.badgeGood
                            : palette.accent
                          : palette.surfaceAlt,
                      },
                    ]}
                  >
                    {opt.icon ? (
                      <Ionicons
                        name={opt.icon}
                        size={12.5}
                        color={active ? palette.accentText : palette.badgeTop}
                      />
                    ) : null}
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      numberOfLines={1}
                      style={[
                        styles.filterText,
                        { color: active ? palette.accentText : palette.textSecondary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {sortTab === 'hot' ? (
              <View style={styles.hotSubBar}>
                <View style={styles.hotDaysRow}>
                  {HOT_DAYS_OPTIONS.map((item) => {
                    const active = hotDays === item.days;
                    return (
                      <Pressable
                        key={item.days}
                        onPress={() => handleHotDaysPress(item.days)}
                        style={[
                          styles.hotDayPill,
                          {
                            backgroundColor: active ? palette.accentSoft : palette.glassBg,
                            borderColor: active ? palette.accent : palette.glassBorder,
                          },
                        ]}
                      >
                        <Text
                          {...ANDROID_SAFE_TEXT_PROPS}
                          numberOfLines={1}
                          style={[
                            styles.hotDayText,
                            {
                              color: active ? palette.accent : palette.textSecondary,
                              fontWeight: active ? '700' : '600',
                            },
                          ]}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.hotCountWrap}>
                  {loading ? (
                    <ActivityIndicator size="small" color={palette.accent} />
                  ) : !errorMsg ? (
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      numberOfLines={1}
                      style={[styles.hotCountText, { color: palette.textMuted }]}
                    >
                      {`${hotWindowLabel} · ${filteredHotAllCount} 帖`}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}
          </Animated.View>
        ) : null}

        <Animated.View style={[styles.listWrap, { opacity: listAnim }]}>
          {loading && visibleThreads.length === 0 ? (
            <View style={[styles.center, { paddingTop: topInset + 28 }]}>
              <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                <ActivityIndicator size="large" color={palette.accent} />
                <Text style={{ color: palette.textSecondary, fontSize: 13.5 }}>正在加载纯图文帖子…</Text>
              </View>
            </View>
          ) : (
            <GHFlatList
              ref={barListRef}
              data={visibleThreads}
              keyExtractor={(item) => item.tid}
              contentContainerStyle={[
                visibleThreads.length === 0 ? styles.emptyList : styles.listContent,
                { paddingTop: topInset + 6, paddingBottom: bottomSafePad },
              ]}
              onScroll={handleListScroll}
              onScrollBeginDrag={() => {
                scrollingToTopUntilRef.current = 0;
              }}
              scrollEventThrottle={16}
              overScrollMode="always"
              refreshControl={
                <GHRefreshControl
                  refreshing={refreshing}
                  progressViewOffset={topInset}
                  onRefresh={() => {
                    resetFilterBar(false);
                    loadThreads(1, false, undefined, true);
                  }}
                  colors={[palette.accent]}
                  progressBackgroundColor={palette.surface}
                  tintColor={palette.accent}
                />
              }
              renderItem={({ item }) => (
                <TiebaThreadCard
                  item={item}
                  showBarBadge={false}
                  onPress={() =>
                    router.push({
                      pathname: '/thread/[tid]',
                      params: { tid: item.tid, title: item.title, kw: barInfo?.name || kw },
                    })
                  }
                />
              )}
              onEndReachedThreshold={0.4}
              onEndReached={() => {
                if (effectiveHasMore && !loadingMore && !loading && !refreshing) {
                  loadThreads(page + 1, true);
                }
              }}
              ListEmptyComponent={
                <View style={styles.center}>
                  <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                    <Ionicons name="newspaper-outline" size={34} color={palette.accent} />
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={{ color: palette.text, fontSize: 14, textAlign: 'center' }}>
                      {errorMsg || '当前条件下暂无可显示的帖子'}
                    </Text>
                    <Pressable
                      onPress={() => {
                        resetFilterBar(false);
                        loadThreads(1, false);
                      }}
                      style={[styles.retryBtn, { borderColor: palette.accent }]}
                    >
                      <Text style={{ color: palette.accent, fontWeight: '700' }}>重新加载</Text>
                    </Pressable>
                  </View>
                </View>
              }
              ListFooterComponent={
                loadingMore ? (
                  <View style={styles.footerLoader}>
                    <ActivityIndicator size="small" color={palette.accent} />
                    <Text style={{ color: palette.textSecondary, fontSize: 12.5 }}>加载下一页…</Text>
                  </View>
                ) : effectiveHasMore && visibleThreads.length > 0 ? (
                  <Pressable
                    disabled={loading || loadingMore || refreshing}
                    onPress={() => {
                      if (!loading && !loadingMore && !refreshing && effectiveHasMore) {
                        loadThreads(page + 1, true);
                      }
                    }}
                    style={[
                      styles.loadMoreBtn,
                      getCardShadow(palette, 'sm'),
                      {
                        backgroundColor: palette.card,
                        borderColor: palette.glassBorder,
                        opacity: loading || loadingMore || refreshing ? 0.6 : 1,
                      },
                    ]}
                  >
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={{ color: palette.accent, fontSize: 13.5, fontWeight: '700' }}>
                      点击加载第 {page + 1} 页
                    </Text>
                  </Pressable>
                ) : undefined
              }
            />
          )}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerSignBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  topPanel: {
    zIndex: 20,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  barMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  barAvatar: {
    width: 38,
    height: 38,
    borderRadius: 11,
  },
  barAvatarFallback: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barSlogan: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  barStats: {
    fontSize: 11,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 35,
    borderRadius: 17,
    borderWidth: 1,
    paddingHorizontal: 11,
    gap: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  filterChip: {
    flexGrow: 1,
    flexShrink: 0,
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3.5,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 14,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 1,
  },
  hotSubBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 26,
  },
  hotDaysRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  hotDayPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hotDayText: {
    fontSize: 11.5,
    paddingHorizontal: 1,
  },
  hotCountWrap: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  hotCountText: {
    fontSize: 11.5,
    paddingHorizontal: 1,
  },
  body: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  collapsibleFilterBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 2,
    paddingBottom: 10,
    gap: 8,
  },
  listWrap: {
    flex: 1,
  },
  listContent: {
    paddingTop: 6,
    paddingBottom: 32,
  },
  emptyList: {
    flexGrow: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  emptyCard: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 20,
    borderRadius: 20,
    borderWidth: 1,
    gap: 10,
  },
  retryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 7,
  },
  footerLoader: {
    paddingVertical: 16,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  loadMoreBtn: {
    marginHorizontal: 14,
    marginVertical: 12,
    paddingVertical: 11,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
  },
});
