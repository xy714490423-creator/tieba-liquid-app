import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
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

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { useTabBarScroll } from '@/context/TabBarContext';
import { tiebaApi } from '@/services/tiebaApi';
import {
  formatTiebaTime,
  matchesBlockedKeyword,
  resolveCyclicSwipeIndex,
} from '@/services/tiebaHelpers';
import type { TiebaMessageItem } from '@/types/tieba';

type MsgTab = 'reply' | 'at';

const MSG_TABS: Array<{ key: MsgTab; label: string }> = [
  { key: 'reply', label: '回复我的' },
  { key: 'at', label: '@提到我' },
];

export default function MessagesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    palette,
    session,
    msgReadTs,
    blockedAuthors,
    blockedKeywords,
    markMessagesRead,
    syncUnreadFromTimestamps,
  } = useApp();
  const { onScroll: handleTabBarScroll } = useTabBarScroll();

  const [activeTab, setActiveTab] = useState<MsgTab>('reply');
  const [items, setItems] = useState<TiebaMessageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const reqIdRef = useRef(0);
  const itemsRef = useRef<TiebaMessageItem[]>([]);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef(0);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const blockedAuthorsRef = useRef(blockedAuthors);
  blockedAuthorsRef.current = blockedAuthors;
  const blockedKeywordsRef = useRef(blockedKeywords);
  blockedKeywordsRef.current = blockedKeywords;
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

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reqIdRef.current += 1;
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
    }, 2400);
  }, []);

  const activeIdx = MSG_TABS.findIndex((t) => t.key === activeTab);
  const segWidth = trackWidth > 6 ? (trackWidth - 6) / MSG_TABS.length : 0;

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

  const loadData = useCallback(
    async (tab: MsgTab, isRefresh = false) => {
      const curSession = sessionRef.current;
      if (!curSession) return;
      const reqId = ++reqIdRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg(null);
      try {
        const list = await tiebaApi.fetchMessages(curSession, tab, 1);
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        itemsRef.current = list;
        setItems(list);
        if (tab === 'reply') {
          const authorBlockSet = new Set(blockedAuthorsRef.current);
          const kws = blockedKeywordsRef.current;
          const visibleReplyTimes = list
            .filter(
              (m) =>
                !(m.authorName && authorBlockSet.has(m.authorName)) &&
                !matchesBlockedKeyword(m.content || '', kws) &&
                !matchesBlockedKeyword(m.title || '', kws) &&
                !matchesBlockedKeyword(m.forumName || '', kws)
            )
            .map((m) => m.time);
          syncUnreadFromTimestamps(visibleReplyTimes);
        }
      } catch (err) {
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        const msg = err instanceof Error ? err.message : '加载消息失败';
        setErrorMsg(msg);
        if (isRefresh && itemsRef.current.length > 0) {
          showToast(`刷新失败：${msg}`);
        }
      } finally {
        if (mountedRef.current && reqId === reqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [syncUnreadFromTimestamps, showToast]
  );

  // Single driver effect: fires once per account/tab change (never double-fires on tab switch or item press)
  useEffect(() => {
    if (!sessionKey) {
      reqIdRef.current += 1;
      itemsRef.current = [];
      setItems([]);
      setErrorMsg(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    loadData(activeTab, false);
  }, [sessionKey, activeTab, loadData]);

  const handleSwitchTab = useCallback(
    (nextTab: MsgTab, nextIdx: number, explicitDir?: 1 | -1) => {
      if (nextTab === activeTab) return;
      slideDirRef.current = explicitDir ?? (nextIdx >= activeIdx ? 1 : -1);
      reqIdRef.current += 1;
      itemsRef.current = [];
      setItems([]);
      setErrorMsg(null);
      setRefreshing(false);
      setLoading(true);
      setActiveTab(nextTab);
      animateSwitch();
    },
    [activeTab, activeIdx, animateSwitch]
  );

  const swipeRef = useRef({ activeIdx, handleSwitchTab });
  swipeRef.current = { activeIdx, handleSwitchTab };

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
        const cur = swipeRef.current.activeIdx;
        const direction: 1 | -1 = dx < 0 ? 1 : -1;
        const nextIdx = (cur + (direction === 1 ? 1 : -1) + MSG_TABS.length) % MSG_TABS.length;
        const targetLabel = MSG_TABS[nextIdx].label;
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
        const { activeIdx: cur, handleSwitchTab: go } = swipeRef.current;
        const resolved = resolveCyclicSwipeIndex(e.translationX, e.velocityX / 1000, cur, MSG_TABS.length);
        if (resolved) {
          const target = MSG_TABS[resolved.nextIndex];
          go(target.key, resolved.nextIndex, resolved.direction);
        }
      },
      onFinalize: resetSwipeVisual,
    }),
    [resetSwipeVisual, swipeOffsetAnim]
  );

  const swipeGesture = usePanGesture(swipePanConfig);

  const blockedAuthorSet = useMemo(() => new Set(blockedAuthors), [blockedAuthors]);

  const visibleItems = useMemo(
    () =>
      items.filter(
        (m) =>
          !(m.authorName && blockedAuthorSet.has(m.authorName)) &&
          !matchesBlockedKeyword(m.content || '', blockedKeywords) &&
          !matchesBlockedKeyword(m.title || '', blockedKeywords) &&
          !matchesBlockedKeyword(m.forumName || '', blockedKeywords)
      ),
    [items, blockedAuthorSet, blockedKeywords]
  );

  const listBottomPadding = 96 + insets.bottom;
  const toastBottomOffset = 84 + Math.max(10, insets.bottom + 6);

  if (!session) {
    return (
      <View style={[styles.center, { paddingBottom: listBottomPadding }]}>
        <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
          <Ionicons name="notifications-outline" size={40} color={palette.accent} />
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyTitle, { color: palette.text }]}>
            登录后查看回复与 @提醒
          </Text>
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyDesc, { color: palette.textSecondary }]}>
            登录百度贴吧账号即可接收回复通知与红点提醒，点击直达对应帖子。
          </Text>
          <Pressable
            onPress={() => router.push('/login')}
            style={[styles.loginBtn, { backgroundColor: palette.accent }]}
          >
            <Text style={[styles.loginBtnText, { color: palette.accentText }]}>前往登录</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.tabBar, { backgroundColor: palette.surface, borderBottomColor: palette.divider }]}>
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

          {MSG_TABS.map((tab, idx) => {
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

      {visibleItems.length > 0 ? (
        <View style={[styles.actionBar, { backgroundColor: palette.glassBg, borderBottomColor: palette.divider }]}>
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={[styles.actionHint, { color: palette.textMuted }]}
            numberOfLines={1}
          >
            左右滑动可切换分类
          </Text>
          <Pressable
            onPress={() => markMessagesRead()}
            hitSlop={8}
            style={[styles.markReadBtn, { backgroundColor: palette.accentSoft }]}
          >
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}
              numberOfLines={1}
            >
              全部标已读
            </Text>
          </Pressable>
        </View>
      ) : null}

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
          {loading && items.length === 0 ? (
            <View style={[styles.center, { paddingBottom: listBottomPadding }]}>
              <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                <ActivityIndicator size="large" color={palette.accent} />
                <Text style={{ color: palette.textSecondary, fontSize: 13.5 }}>正在加载通知…</Text>
              </View>
            </View>
          ) : (
            <GHFlatList
              data={visibleItems}
              keyExtractor={(item) => item.id}
              contentContainerStyle={[
                visibleItems.length === 0 ? styles.emptyList : styles.listContent,
                { paddingBottom: listBottomPadding },
              ]}
              overScrollMode="always"
              onScroll={handleTabBarScroll}
              scrollEventThrottle={16}
              refreshControl={
                <GHRefreshControl
                  refreshing={refreshing}
                  onRefresh={() => {
                    loadData(activeTab, true);
                  }}
                  colors={[palette.accent]}
                  progressBackgroundColor={palette.surface}
                  tintColor={palette.accent}
                />
              }
              renderItem={({ item }) => {
                const isUnread = item.time > msgReadTs;
                return (
                  <Pressable
                    onPress={() => {
                      if (isUnread) markMessagesRead(item.time);
                      if (item.tid) {
                        router.push({
                          pathname: '/thread/[tid]',
                          params: { tid: item.tid, title: item.title, kw: item.forumName },
                        });
                      }
                    }}
                    style={({ pressed }) => [
                      styles.msgCard,
                      getCardShadow(palette, 'sm'),
                      {
                        backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                        borderColor: isUnread ? palette.accent : palette.glassBorder,
                      },
                    ]}
                  >
                    <View style={styles.msgTop}>
                      <View style={styles.msgAuthorRow}>
                        {isUnread ? <View style={[styles.dot, { backgroundColor: palette.accent }]} /> : null}
                        <Pressable
                          disabled={!item.authorId || item.authorId === '0'}
                          onPress={(e) => {
                            e.stopPropagation();
                            if (item.authorId && item.authorId !== '0') {
                              router.push({
                                pathname: '/user/[uid]',
                                params: {
                                  uid: item.authorId,
                                  name: item.authorName,
                                  avatar: item.authorAvatar || '',
                                },
                              });
                            }
                          }}
                          hitSlop={6}
                          style={({ pressed }) => [
                            { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, opacity: pressed ? 0.68 : 1 },
                          ]}
                        >
                          {item.authorAvatar ? (
                            <ExpoImage source={{ uri: item.authorAvatar }} style={styles.avatar} contentFit="cover" />
                          ) : null}
                          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.authorName, { color: palette.accent }]} numberOfLines={1}>
                            {item.authorName}
                          </Text>
                        </Pressable>
                        <Text style={[styles.verb, { color: palette.textMuted }]}>
                          {item.kind === 'reply' ? '回复了你' : '@了你'}
                        </Text>
                      </View>
                      <Text style={[styles.time, { color: palette.textMuted }]}>
                        {formatTiebaTime(item.time)}
                      </Text>
                    </View>

                    {item.content ? (
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.content, { color: palette.text }]} numberOfLines={3}>
                        {item.content}
                      </Text>
                    ) : null}

                    <View style={[styles.originBox, { backgroundColor: palette.quoteBg }]}>
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.originText, { color: palette.textSecondary }]} numberOfLines={1}>
                        {item.forumName ? `[${item.forumName}吧] ` : ''}
                        {item.title}
                      </Text>
                    </View>
                  </Pressable>
                );
              }}
              ListEmptyComponent={
                <View style={styles.center}>
                  <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                    <Ionicons name="notifications-off-outline" size={34} color={palette.textSecondary} />
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyTitle, { color: palette.text }]}>
                      {errorMsg || (activeTab === 'reply' ? '暂时没有新的回复通知' : '暂时没有 @你的消息')}
                    </Text>
                    {errorMsg ? (
                      <Pressable
                        onPress={() => loadData(activeTab, false)}
                        style={[styles.retryBtn, { borderColor: palette.accent }]}
                      >
                        <Text style={{ color: palette.accent, fontWeight: '700', fontSize: 13 }}>
                          重新加载
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              }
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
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
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  actionHint: {
    flex: 1,
    flexShrink: 1,
    fontSize: 12,
  },
  markReadBtn: {
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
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
    paddingVertical: 22,
    borderRadius: 20,
    borderWidth: 1,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  loginBtn: {
    marginTop: 4,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 20,
  },
  loginBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  retryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  msgCard: {
    marginHorizontal: 12,
    marginVertical: 5,
    borderRadius: 18,
    borderWidth: 1,
    padding: 13,
    gap: 8,
  },
  msgTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  msgAuthorRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  authorName: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
    paddingRight: 2,
  },
  verb: {
    fontSize: 12,
  },
  time: {
    fontSize: 11,
  },
  content: {
    fontSize: 14,
    lineHeight: 20,
  },
  originBox: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  originText: {
    fontSize: 12,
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
});
