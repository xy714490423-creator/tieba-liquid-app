import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  FlatList as GHFlatList,
  GestureDetector,
  RefreshControl as GHRefreshControl,
  usePanGesture,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassSurface } from '@/components/GlassSurface';
import { TiebaThreadCard } from '@/components/TiebaThreadCard';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { useTabBar, useTabBarScroll } from '@/context/TabBarContext';
import { tiebaApi } from '@/services/tiebaApi';
import {
  formatCount,
  matchesBlockedKeyword,
  resolveCyclicSwipeIndex,
} from '@/services/tiebaHelpers';
import type { TiebaHotTopic, TiebaThreadItem } from '@/types/tieba';

type FeedTab = 'recommend' | 'hot';

const TABS: Array<{ key: FeedTab; label: string }> = [
  { key: 'recommend', label: '纯净推荐' },
  { key: 'hot', label: '贴吧热议' },
];

export default function RecommendFeedScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { onScroll: handleTabBarScroll, resetScroll } = useTabBarScroll();
  const { recommendRefreshTick } = useTabBar();
  const recommendListRef = useRef<React.ComponentRef<typeof GHFlatList<TiebaThreadItem>>>(null);
  const hotListRef = useRef<React.ComponentRef<typeof GHFlatList<TiebaHotTopic>>>(null);
  const {
    isHydrated,
    palette,
    session,
    followedBars,
    blockedKeywords,
    blockedBars,
    blockedAuthors,
    dislikedTids,
    dislikeThread,
    addBlockedBar,
    addBlockedAuthor,
  } = useApp();

  const [dislikeTarget, setDislikeTarget] = useState<TiebaThreadItem | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    const seq = ++toastSeqRef.current;
    setToastMsg(msg);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      if (mountedRef.current && toastSeqRef.current === seq) {
        setToastMsg(null);
      }
    }, 2200);
  }, []);

  const [activeTab, setActiveTab] = useState<FeedTab>('recommend');
  const [threads, setThreads] = useState<TiebaThreadItem[]>([]);
  const [hotTopics, setHotTopics] = useState<TiebaHotTopic[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [recLoading, setRecLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [recRefreshing, setRecRefreshing] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);

  const [hotLoading, setHotLoading] = useState(false);
  const [hotRefreshing, setHotRefreshing] = useState(false);
  const [hotError, setHotError] = useState<string | null>(null);

  const recReqIdRef = useRef(0);
  const hotReqIdRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const recRefreshingRef = useRef(false);
  const hasMoreRef = useRef(true);
  const threadsRef = useRef<TiebaThreadItem[]>([]);
  const hotTopicsRef = useRef<TiebaHotTopic[]>([]);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const followedNamesRef = useRef<string[]>([]);
  followedNamesRef.current = followedBars.map((b) => b.name);
  const sessionKey = session ? `${session.uid || ''}:${session.bduss}` : '';

  const [trackWidth, setTrackWidth] = useState(0);
  const segX = useRef(new Animated.Value(0)).current;
  const segReadyRef = useRef(false);
  const contentAnim = useRef(new Animated.Value(1)).current;
  const slideDirRef = useRef<1 | -1>(1);
  const swipeOffsetAnim = useRef(new Animated.Value(0)).current;
  const swipeStartXRef = useRef(0);
  const [swipeHint, setSwipeHint] = useState<{
    direction: 1 | -1;
    targetLabel: string;
    ready: boolean;
  } | null>(null);
  const swipeHintRef = useRef<typeof swipeHint>(null);

  const activeIdx = TABS.findIndex((t) => t.key === activeTab);
  const segWidth = trackWidth > 6 ? (trackWidth - 6) / TABS.length : 0;

  useEffect(() => {
    if (segWidth <= 0) return;
    const targetX = activeIdx * segWidth;
    if (!segReadyRef.current) {
      segReadyRef.current = true;
      segX.setValue(targetX);
    } else {
      Animated.spring(segX, {
        toValue: targetX,
        stiffness: 300,
        damping: 26,
        mass: 0.7,
        useNativeDriver: true,
      }).start();
    }
  }, [activeIdx, segWidth, segX]);

  const animateSwitch = useCallback(() => {
    contentAnim.setValue(0);
    Animated.timing(contentAnim, {
      toValue: 1,
      duration: 210,
      useNativeDriver: true,
    }).start();
  }, [contentAnim]);

  const loadRecommend = useCallback(
    async (targetPage = 1, append = false, isRefresh = false): Promise<boolean> => {
      if (append && (loadingMoreRef.current || recRefreshingRef.current || !hasMoreRef.current)) {
        return false;
      }

      const reqId = ++recReqIdRef.current;
      if (append) {
        loadingMoreRef.current = true;
        setLoadingMore(true);
      } else {
        loadingMoreRef.current = false;
        setLoadingMore(false);
        if (isRefresh) {
          recRefreshingRef.current = true;
          setRecRefreshing(true);
        } else {
          recRefreshingRef.current = false;
          setRecRefreshing(false);
          setRecLoading(true);
        }
      }
      setRecError(null);

      try {
        const items = await tiebaApi.fetchSmartRecommendedFeed({
          page: targetPage,
          session: sessionRef.current,
          followedBarNames: followedNamesRef.current,
        });
        if (!mountedRef.current || reqId !== recReqIdRef.current) return false;

        // Deduplicate incoming items by tid so keyExtractor={item => item.tid} never collides
        const dedupedBatch: TiebaThreadItem[] = [];
        const batchSeen = new Set<string>();
        for (const item of items) {
          if (item.tid && !batchSeen.has(item.tid)) {
            batchSeen.add(item.tid);
            dedupedBatch.push(item);
          }
        }

        if (!append) {
          threadsRef.current = dedupedBatch;
          setThreads(dedupedBatch);
          setPage(targetPage);
          const nextHasMore = dedupedBatch.length > 0;
          hasMoreRef.current = nextHasMore;
          setHasMore(nextHasMore);
        } else {
          const existingSeen = new Set(threadsRef.current.map((x) => x.tid));
          const freshItems = dedupedBatch.filter((x) => !existingSeen.has(x.tid));
          if (freshItems.length === 0) {
            hasMoreRef.current = false;
            setHasMore(false);
          } else {
            const merged = [...threadsRef.current, ...freshItems];
            threadsRef.current = merged;
            setThreads(merged);
            setPage(targetPage);
            hasMoreRef.current = true;
            setHasMore(true);
          }
        }
        return true;
      } catch (err) {
        if (!mountedRef.current || reqId !== recReqIdRef.current) return false;
        const msg = err instanceof Error ? err.message : '加载推荐流失败';
        setRecError(msg);
        if (isRefresh && threadsRef.current.length > 0) {
          showToast(`刷新失败：${msg}`);
        }
        return false;
      } finally {
        if (mountedRef.current && reqId === recReqIdRef.current) {
          setRecLoading(false);
          recRefreshingRef.current = false;
          setRecRefreshing(false);
          setLoadingMore(false);
          loadingMoreRef.current = false;
        }
      }
    },
    [showToast]
  );

  const loadHotTopics = useCallback(
    async (isRefresh = false): Promise<boolean> => {
      const reqId = ++hotReqIdRef.current;
      if (isRefresh) setHotRefreshing(true);
      else {
        setHotRefreshing(false);
        setHotLoading(true);
      }
      setHotError(null);
      try {
        const list = await tiebaApi.fetchHotTopics();
        if (!mountedRef.current || reqId !== hotReqIdRef.current) return false;

        const deduped: TiebaHotTopic[] = [];
        const seen = new Set<string>();
        for (const item of list) {
          const k = (item.topicId || item.topicName || '').trim();
          if (k && !seen.has(k)) {
            seen.add(k);
            deduped.push(item);
          }
        }
        hotTopicsRef.current = deduped;
        setHotTopics(deduped);
        return true;
      } catch (err) {
        if (!mountedRef.current || reqId !== hotReqIdRef.current) return false;
        const msg = err instanceof Error ? err.message : '加载贴吧热议失败';
        setHotError(msg);
        if (isRefresh && hotTopicsRef.current.length > 0) {
          showToast(`刷新失败：${msg}`);
        }
        return false;
      } finally {
        if (mountedRef.current && reqId === hotReqIdRef.current) {
          setHotLoading(false);
          setHotRefreshing(false);
        }
      }
    },
    [showToast]
  );

  // Cold-start & account-switch load ONLY — followedBars updates NEVER wipe user's current page N
  useEffect(() => {
    if (!isHydrated) return;
    hasMoreRef.current = true;
    setHasMore(true);
    loadRecommend(1, false, false);
  }, [isHydrated, sessionKey, loadRecommend]);

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const doubleTapRefreshRef = useRef({ loadRecommend, loadHotTopics, resetScroll, showToast });
  doubleTapRefreshRef.current = { loadRecommend, loadHotTopics, resetScroll, showToast };

  useEffect(() => {
    if (recommendRefreshTick <= 0) return;
    let cancelled = false;
    const isRec = activeTabRef.current === 'recommend';
    if (isRec) {
      recommendListRef.current?.scrollToOffset({ offset: 0, animated: true });
    } else {
      hotListRef.current?.scrollToOffset({ offset: 0, animated: true });
    }
    doubleTapRefreshRef.current.resetScroll();
    const task = isRec
      ? doubleTapRefreshRef.current.loadRecommend(1, false, true)
      : doubleTapRefreshRef.current.loadHotTopics(true);
    task.then((ok) => {
      if (!cancelled && mountedRef.current && ok) {
        doubleTapRefreshRef.current.showToast(isRec ? '已刷新纯净推荐' : '已刷新贴吧热议');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [recommendRefreshTick]);

  const triggerTabRefresh = useCallback(
    (targetTab: FeedTab, showFeedback = true) => {
      const isRec = targetTab === 'recommend';
      if (isRec) {
        recommendListRef.current?.scrollToOffset({ offset: 0, animated: true });
      } else {
        hotListRef.current?.scrollToOffset({ offset: 0, animated: true });
      }
      resetScroll();
      const task = isRec ? loadRecommend(1, false, true) : loadHotTopics(true);
      task.then((ok) => {
        if (showFeedback && mountedRef.current && ok) {
          showToast(isRec ? '已刷新纯净推荐' : '已刷新贴吧热议');
        }
      });
    },
    [loadHotTopics, loadRecommend, resetScroll, showToast]
  );

  const handleSwitchTab = useCallback(
    (nextTab: FeedTab, nextIdx: number, explicitDir?: 1 | -1) => {
      const isDirectTap = explicitDir === undefined;
      const currentRefreshing = nextTab === 'recommend' ? recRefreshing : hotRefreshing;
      if (nextTab === activeTab) {
        if (isDirectTap && !currentRefreshing) {
          triggerTabRefresh(nextTab, true);
        }
        return;
      }
      slideDirRef.current = explicitDir ?? (nextIdx >= activeIdx ? 1 : -1);
      setActiveTab(nextTab);
      animateSwitch();
      if (isDirectTap) {
        if (nextTab === 'hot' && hotTopicsRef.current.length === 0) {
          loadHotTopics(false);
        } else if (nextTab === 'recommend' && threadsRef.current.length === 0) {
          loadRecommend(1, false, false);
        } else {
          triggerTabRefresh(nextTab, true);
        }
      } else if (nextTab === 'hot' && hotTopicsRef.current.length === 0) {
        loadHotTopics(false);
      } else if (nextTab === 'recommend' && threadsRef.current.length === 0) {
        loadRecommend(1, false, false);
      }
    },
    [
      activeTab,
      activeIdx,
      animateSwitch,
      loadHotTopics,
      loadRecommend,
      recRefreshing,
      hotRefreshing,
      triggerTabRefresh,
    ]
  );

  const swipeStateRef = useRef({ activeIdx, handleSwitchTab });
  swipeStateRef.current = { activeIdx, handleSwitchTab };

  const resetSwipeVisual = useCallback(() => {
    if (swipeHintRef.current !== null) {
      swipeHintRef.current = null;
      setSwipeHint(null);
    }
    Animated.spring(swipeOffsetAnim, {
      toValue: 0,
      useNativeDriver: true,
      speed: 24,
      bounciness: 4,
    }).start();
  }, [swipeOffsetAnim]);

  const swipePanConfig = useMemo(
    () => ({
      disableReanimated: true as const,
      runOnJS: true,
      activeOffsetX: [-18, 18] as [number, number],
      failOffsetY: [-18, 18] as [number, number],
      onBegin: (e: { absoluteX: number }) => {
        swipeStartXRef.current = e.absoluteX;
      },
      onUpdate: (e: { translationX: number }) => {
        const screenW = Dimensions.get('window').width;
        if (swipeStartXRef.current < 18 || swipeStartXRef.current > screenW - 18) return;
        const dx = e.translationX;
        swipeOffsetAnim.setValue(Math.max(-42, Math.min(42, dx * 0.32)));
        if (Math.abs(dx) < 16) return;
        const cur = swipeStateRef.current.activeIdx;
        const direction: 1 | -1 = dx < 0 ? 1 : -1;
        const nextIdx = (cur + (direction === 1 ? 1 : -1) + TABS.length) % TABS.length;
        const targetLabel = TABS[nextIdx].label;
        const ready = Math.abs(dx) >= 52;
        const prev = swipeHintRef.current;
        if (!prev || prev.direction !== direction || prev.targetLabel !== targetLabel || prev.ready !== ready) {
          const next = { direction, targetLabel, ready };
          swipeHintRef.current = next;
          setSwipeHint(next);
        }
      },
      onDeactivate: (e: { translationX: number; velocityX: number; canceled: boolean }) => {
        resetSwipeVisual();
        if (e.canceled) return;
        const screenW = Dimensions.get('window').width;
        if (swipeStartXRef.current < 18 || swipeStartXRef.current > screenW - 18) return;
        const { activeIdx: cur, handleSwitchTab: go } = swipeStateRef.current;
        const resolved = resolveCyclicSwipeIndex(e.translationX, e.velocityX / 1000, cur, TABS.length);
        if (resolved) {
          const t = TABS[resolved.nextIndex];
          go(t.key, resolved.nextIndex, resolved.direction);
        }
      },
      onFinalize: resetSwipeVisual,
    }),
    [resetSwipeVisual, swipeOffsetAnim]
  );

  const swipeGesture = usePanGesture(swipePanConfig);

  const dislikedTidSet = useMemo(() => new Set(dislikedTids), [dislikedTids]);
  const blockedBarSet = useMemo(
    () => new Set(blockedBars.map((b) => b.trim().toLowerCase()).filter(Boolean)),
    [blockedBars]
  );
  const blockedAuthorSet = useMemo(() => new Set(blockedAuthors), [blockedAuthors]);

  const visibleThreads = useMemo(
    () =>
      threads.filter(
        (t) =>
          !dislikedTidSet.has(t.tid) &&
          !(t.forumName && blockedBarSet.has(t.forumName.trim().toLowerCase())) &&
          !(t.authorName && blockedAuthorSet.has(t.authorName)) &&
          !matchesBlockedKeyword(t.title, blockedKeywords) &&
          !matchesBlockedKeyword(t.abstractText || '', blockedKeywords) &&
          !matchesBlockedKeyword(t.forumName || '', blockedKeywords)
      ),
    [threads, blockedKeywords, blockedBarSet, blockedAuthorSet, dislikedTidSet]
  );

  const visibleHotTopics = useMemo(
    () =>
      hotTopics.filter(
        (item) =>
          !matchesBlockedKeyword(item.topicName || '', blockedKeywords) &&
          !matchesBlockedKeyword(item.topicDesc || '', blockedKeywords)
      ),
    [hotTopics, blockedKeywords]
  );

  const listBottomPadding = 96 + insets.bottom;
  const toastBottomOffset = 84 + Math.max(10, insets.bottom + 6);

  return (
    <View style={styles.container}>
      {/* Frosted Glacier Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 10) + 6,
            backgroundColor: palette.surface,
            borderBottomColor: palette.divider,
          },
        ]}
      >
        <View style={styles.headerTopRow}>
          <View style={styles.brandRow}>
            <View style={[styles.brandBadge, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="snow" size={16} color={palette.accent} />
            </View>
            <View style={styles.brandTextCol}>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[styles.brandTitle, { color: palette.text }]}
              >
                百度贴吧纯净版
              </Text>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[styles.brandSub, { color: palette.textMuted }]}
              >
                纯图文零广告 · 自动过滤短视频
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() =>
              router.push({
                pathname: '/(tabs)/bars',
                params: { focusSearch: String(Date.now()) },
              })
            }
            style={[
              styles.quickSearchBtn,
              { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
            ]}
          >
            <Ionicons name="search-outline" size={16} color={palette.accent} />
            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.quickSearchText, { color: palette.textSecondary }]}>
              搜吧/帖
            </Text>
          </Pressable>
        </View>

        {/* Spring-Animated Segmented Bar */}
        <View
          style={[styles.segTrack, { backgroundColor: palette.surfaceAlt }]}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - trackWidth) > 1) setTrackWidth(w);
          }}
        >
          {segWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.segSlider,
                getCardShadow(palette, 'sm'),
                {
                  width: segWidth,
                  backgroundColor: palette.card,
                  borderColor: palette.glassBorder,
                  transform: [{ translateX: segX }],
                },
              ]}
            />
          ) : null}

          {TABS.map((tab, idx) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => handleSwitchTab(tab.key, idx)}
                style={styles.segBtn}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[
                    styles.segText,
                    {
                      color: active ? palette.accent : palette.textSecondary,
                      fontWeight: active ? '700' : '500',
                    },
                  ]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Cyclic Swipeable Feed Body */}
      <GestureDetector gesture={swipeGesture}>
        <Animated.View
          style={[
            styles.body,
            {
              opacity: contentAnim,
              transform: [
                {
                  translateX: Animated.add(
                    contentAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [slideDirRef.current * 22, 0],
                    }),
                    swipeOffsetAnim
                  ),
                },
              ],
            },
          ]}
        >
          {(activeTab === 'recommend'
            ? recLoading && threads.length === 0
            : hotLoading && hotTopics.length === 0) ? (
            <View style={styles.center}>
              <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                <ActivityIndicator size="large" color={palette.accent} />
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.hintText, { color: palette.textSecondary }]}>
                  正在筛选纯净图文内容…
                </Text>
              </View>
            </View>
          ) : activeTab === 'recommend' ? (
            <GHFlatList
              ref={recommendListRef}
              data={visibleThreads}
              keyExtractor={(item) => item.tid}
              contentContainerStyle={[
                visibleThreads.length === 0 ? styles.emptyList : styles.listContent,
                { paddingBottom: listBottomPadding },
              ]}
              overScrollMode="always"
              onScroll={handleTabBarScroll}
              scrollEventThrottle={16}
              refreshControl={
                <GHRefreshControl
                  refreshing={recRefreshing}
                  onRefresh={() => {
                    loadRecommend(1, false, true);
                  }}
                  colors={[palette.accent]}
                  progressBackgroundColor={palette.surface}
                  tintColor={palette.accent}
                />
              }
              renderItem={({ item }) => (
                <TiebaThreadCard
                  item={item}
                  showBarBadge
                  onBarPress={(kw) =>
                    router.push({ pathname: '/bar/[kw]', params: { kw } })
                  }
                  onDislikePress={() => setDislikeTarget(item)}
                  onPress={() =>
                    router.push({
                      pathname: '/thread/[tid]',
                      params: { tid: item.tid, title: item.title, kw: item.forumName },
                    })
                  }
                />
              )}
              onEndReachedThreshold={0.4}
              onEndReached={() => {
                if (hasMore && !loadingMore && !recLoading && !recRefreshing && visibleThreads.length > 0) {
                  loadRecommend(page + 1, true);
                }
              }}
              ListEmptyComponent={
                <View style={styles.center}>
                  <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                    <Ionicons name="sparkles-outline" size={34} color={palette.accent} />
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.hintText, { color: palette.text }]}>
                      {recError || '暂时没有可展示的纯净图文帖子'}
                    </Text>
                    <Pressable
                      onPress={() => loadRecommend(1, false)}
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
                    <Text style={{ color: palette.textSecondary, fontSize: 12.5 }}>加载更多推荐…</Text>
                  </View>
                ) : visibleThreads.length > 0 && hasMore ? (
                  <Pressable
                    disabled={recLoading || loadingMore || recRefreshing}
                    onPress={() => {
                      if (!recLoading && !loadingMore && !recRefreshing && hasMore) {
                        loadRecommend(page + 1, true);
                      }
                    }}
                    style={[
                      styles.loadMoreBtn,
                      {
                        backgroundColor: palette.card,
                        borderColor: palette.glassBorder,
                        opacity: recLoading || loadingMore || recRefreshing ? 0.6 : 1,
                      },
                    ]}
                  >
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.loadMoreText, { color: palette.accent }]}>
                      加载更多纯图文好帖
                    </Text>
                  </Pressable>
                ) : visibleThreads.length > 0 && !hasMore ? (
                  <View style={styles.footerLoader}>
                    <Text style={{ color: palette.textMuted, fontSize: 12 }}>— 暂时没有更多推荐内容 —</Text>
                  </View>
                ) : undefined
              }
            />
          ) : (
            <GHFlatList
              ref={hotListRef}
              data={visibleHotTopics}
              keyExtractor={(item) => item.topicId || item.topicName}
              contentContainerStyle={[
                visibleHotTopics.length === 0 ? styles.emptyList : styles.listContent,
                { paddingBottom: listBottomPadding },
              ]}
              overScrollMode="always"
              onScroll={handleTabBarScroll}
              scrollEventThrottle={16}
              refreshControl={
                <GHRefreshControl
                  refreshing={hotRefreshing}
                  onRefresh={() => {
                    loadHotTopics(true);
                  }}
                  colors={[palette.accent]}
                  progressBackgroundColor={palette.surface}
                  tintColor={palette.accent}
                />
              }
              ListEmptyComponent={
                <View style={styles.center}>
                  <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                    <Ionicons name="flame-outline" size={34} color={palette.accent} />
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.hintText, { color: palette.text }]}>
                      {hotError || '暂时没有可展示的贴吧热议话题'}
                    </Text>
                    <Pressable
                      onPress={() => loadHotTopics(false)}
                      style={[styles.retryBtn, { borderColor: palette.accent }]}
                    >
                      <Text style={{ color: palette.accent, fontWeight: '700' }}>重新加载</Text>
                    </Pressable>
                  </View>
                </View>
              }
              renderItem={({ item, index }) => (
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: '/topic/[id]',
                      params: {
                        id: item.topicId || item.topicName,
                        name: item.topicName,
                        desc: item.topicDesc || '',
                        discussNum: String(item.discussNum || 0),
                        pic: item.topicPic || '',
                      },
                    })
                  }
                  style={({ pressed }) => [
                    styles.hotCard,
                    getCardShadow(palette, 'sm'),
                    {
                      backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.rankBadge,
                      {
                        backgroundColor:
                          index < 3 ? palette.accent : palette.surfaceAlt,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.rankText,
                        { color: index < 3 ? palette.accentText : palette.textSecondary },
                      ]}
                    >
                      {index + 1}
                    </Text>
                  </View>
                  <View style={styles.hotBody}>
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[styles.hotTitle, { color: palette.text }]}
                      numberOfLines={2}
                    >
                      {item.topicName}
                    </Text>
                    {item.topicDesc ? (
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[styles.hotDesc, { color: palette.textSecondary }]}
                        numberOfLines={2}
                      >
                        {item.topicDesc}
                      </Text>
                    ) : null}
                    <Text style={[styles.hotMeta, { color: palette.textMuted }]}>
                      🔥 {formatCount(item.discussNum)} 实时讨论
                    </Text>
                  </View>
                  {item.topicPic ? (
                    <ExpoImage
                      source={{ uri: item.topicPic }}
                      style={styles.hotThumb}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                    />
                  ) : null}
                </Pressable>
              )}
            />
          )}
        </Animated.View>
      </GestureDetector>

      {swipeHint ? (
        <View pointerEvents="none" style={styles.swipeHintOverlay}>
          <View
            style={[
              styles.swipeHintPill,
              getCardShadow(palette, 'glass'),
              {
                backgroundColor: palette.glassStrongBg,
                borderColor: swipeHint.ready ? palette.accent : palette.glassBorder,
              },
            ]}
          >
            {swipeHint.direction === -1 ? (
              <Ionicons name="chevron-back" size={16} color={swipeHint.ready ? palette.accent : palette.textSecondary} />
            ) : null}
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={[styles.swipeHintText, { color: swipeHint.ready ? palette.accent : palette.text }]}
            >
              {swipeHint.ready ? `松手切到「${swipeHint.targetLabel}」` : `继续滑动 → ${swipeHint.targetLabel}`}
            </Text>
            {swipeHint.direction === 1 ? (
              <Ionicons name="chevron-forward" size={16} color={swipeHint.ready ? palette.accent : palette.textSecondary} />
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Floating Feedback Toast — positioned safely above Floating Dock */}
      {toastMsg ? (
        <View pointerEvents="none" style={[styles.toastWrap, { bottom: toastBottomOffset }]}>
          <View
            style={[
              styles.toastPill,
              getCardShadow(palette, 'sm'),
              { backgroundColor: palette.modalBg, borderColor: palette.glassBorder },
            ]}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.text }}>{toastMsg}</Text>
          </View>
        </View>
      ) : null}

      {/* Dislike / Block Bar / Block Author Liquid Glass Modal */}
      <Modal
        visible={Boolean(dislikeTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setDislikeTarget(null)}
      >
        <View style={styles.dislikeModalRoot}>
          <Pressable
            style={styles.dislikeModalBackdrop}
            onPress={() => setDislikeTarget(null)}
          />
          {dislikeTarget ? (
            <View style={styles.dislikeModalCardWrap}>
              <GlassSurface
                variant="floating"
                opaque
                noSheen
                borderRadius={22}
                contentStyle={styles.dislikeModalInner}
              >
                <View style={styles.dislikeHeaderRow}>
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={{ fontSize: 15.5, fontWeight: '700', color: palette.text, flex: 1 }}
                  >
                    对这条内容不太满意？
                  </Text>
                  <Pressable onPress={() => setDislikeTarget(null)} hitSlop={8}>
                    <Ionicons name="close" size={20} color={palette.textMuted} />
                  </Pressable>
                </View>

                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  numberOfLines={1}
                  style={{ fontSize: 12, color: palette.textMuted }}
                >
                  {dislikeTarget.title}
                </Text>

                <View style={styles.dislikeActionRow}>
                  <Pressable
                    onPress={async () => {
                      const t = dislikeTarget;
                      setDislikeTarget(null);
                      await dislikeThread(t.tid, t.fid);
                      showToast('已隐藏此帖，将减少同类推荐');
                    }}
                    style={[
                      styles.dislikeHalfBtn,
                      { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
                    ]}
                  >
                    <Ionicons name="thumbs-down-outline" size={15} color={palette.textSecondary} />
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={{ fontSize: 13, fontWeight: '700', color: palette.text, flexShrink: 1 }}
                    >
                      不喜欢此帖
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={async () => {
                      const t = dislikeTarget;
                      setDislikeTarget(null);
                      await addBlockedAuthor(t.authorName, t.tid, t.fid);
                      showToast(`已屏蔽作者：${t.authorName}`);
                    }}
                    style={[
                      styles.dislikeHalfBtn,
                      { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
                    ]}
                  >
                    <Ionicons name="person-remove-outline" size={15} color={palette.textSecondary} />
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={{ fontSize: 13, fontWeight: '700', color: palette.text, flexShrink: 1 }}
                    >
                      屏蔽作者
                    </Text>
                  </Pressable>
                </View>

                {dislikeTarget.forumName ? (
                  <Pressable
                    onPress={async () => {
                      const t = dislikeTarget;
                      setDislikeTarget(null);
                      await addBlockedBar(t.forumName, t.tid, t.fid);
                      showToast(`已永久屏蔽：${t.forumName}吧（可在我的-屏蔽管理恢复）`);
                    }}
                    style={[
                      styles.dislikeWideBtn,
                      { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                    ]}
                  >
                    <Ionicons name="ban-outline" size={16} color={palette.danger} />
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={{ fontSize: 13.5, fontWeight: '700', color: palette.danger, flexShrink: 1 }}
                    >
                      屏蔽：{dislikeTarget.forumName}吧
                    </Text>
                  </Pressable>
                ) : null}
              </GlassSurface>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandRow: {
    flex: 1,
    minWidth: 0,
    maxWidth: '100%',
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  brandTextCol: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  brandBadge: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  brandTitle: {
    fontSize: 16.5,
    fontWeight: '700',
  },
  brandSub: {
    fontSize: 11,
  },
  quickSearchBtn: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
  },
  quickSearchText: {
    fontSize: 12,
    fontWeight: '700',
    paddingRight: 1,
  },
  segTrack: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 3,
    position: 'relative',
  },
  segSlider: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  segText: {
    width: '100%',
    textAlign: 'center',
    fontSize: 13,
  },
  body: { flex: 1 },
  listContent: {
    paddingVertical: 6,
    paddingBottom: 96,
  },
  emptyList: {
    flexGrow: 1,
    paddingBottom: 96,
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
  hintText: {
    fontSize: 14,
    textAlign: 'center',
    fontWeight: '500',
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
    marginVertical: 10,
    paddingVertical: 11,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
  },
  loadMoreText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  hotCard: {
    marginHorizontal: 12,
    marginVertical: 5,
    borderRadius: 18,
    borderWidth: 1,
    padding: 13,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  rankBadge: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  rankText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  hotBody: {
    flex: 1,
    gap: 4,
  },
  hotTitle: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  hotDesc: {
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  hotMeta: {
    fontSize: 11.5,
    marginTop: 2,
  },
  hotThumb: {
    width: 68,
    height: 68,
    borderRadius: 12,
  },
  swipeHintOverlay: {
    position: 'absolute',
    top: '44%',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 25,
  },
  swipeHintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1.2,
  },
  swipeHintText: {
    fontSize: 12.5,
    fontWeight: '700',
    paddingHorizontal: 2,
  },
  toastWrap: {
    position: 'absolute',
    bottom: 92,
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 35,
  },
  toastPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
  dislikeModalRoot: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  dislikeModalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(8, 16, 30, 0.52)',
  },
  dislikeModalCardWrap: {
    width: '100%',
    maxWidth: 360,
  },
  dislikeModalInner: {
    padding: 18,
    gap: 12,
  },
  dislikeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dislikeActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  dislikeHalfBtn: {
    flex: 1,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  dislikeWideBtn: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
