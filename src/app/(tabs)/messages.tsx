import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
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

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { useTabBarScroll } from '@/context/TabBarContext';
import { tiebaApi } from '@/services/tiebaApi';
import { formatTiebaTime, resolveCyclicSwipeIndex } from '@/services/tiebaHelpers';
import type { TiebaMessageItem } from '@/types/tieba';

type MsgTab = 'reply' | 'at';

const MSG_TABS: Array<{ key: MsgTab; label: string }> = [
  { key: 'reply', label: '回复我的' },
  { key: 'at', label: '@提到我' },
];

export default function MessagesScreen() {
  const router = useRouter();
  const { palette, session, msgReadTs, markMessagesRead, syncUnreadFromTimestamps } = useApp();
  const { onScroll: handleTabBarScroll } = useTabBarScroll();

  const [activeTab, setActiveTab] = useState<MsgTab>('reply');
  const [items, setItems] = useState<TiebaMessageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
      if (!session) return;
      if (!isRefresh) setLoading(true);
      setErrorMsg(null);
      try {
        const list = await tiebaApi.fetchMessages(session, tab, 1);
        setItems(list);
        if (tab === 'reply') {
          syncUnreadFromTimestamps(list.map((m) => m.time));
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '加载消息失败');
      } finally {
        setLoading(false);
      }
    },
    [session, syncUnreadFromTimestamps]
  );

  const handleSwitchTab = useCallback(
    (nextTab: MsgTab, nextIdx: number, explicitDir?: 1 | -1) => {
      if (nextTab === activeTab) return;
      slideDirRef.current = explicitDir ?? (nextIdx >= activeIdx ? 1 : -1);
      setActiveTab(nextTab);
      animateSwitch();
      loadData(nextTab, false);
    },
    [activeTab, activeIdx, animateSwitch, loadData]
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

  useFocusEffect(
    useCallback(() => {
      if (session) {
        loadData(activeTab, false);
      }
    }, [session, activeTab, loadData])
  );

  if (!session) {
    return (
      <View style={styles.center}>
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

      {items.length > 0 ? (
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
            <View style={styles.center}>
              <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                <ActivityIndicator size="large" color={palette.accent} />
                <Text style={{ color: palette.textSecondary, fontSize: 13.5 }}>正在加载通知…</Text>
              </View>
            </View>
          ) : (
            <GHFlatList
              data={items}
              keyExtractor={(item) => item.id}
              contentContainerStyle={items.length === 0 ? styles.emptyList : styles.listContent}
              overScrollMode="always"
              onScroll={handleTabBarScroll}
              scrollEventThrottle={16}
              refreshControl={
                <GHRefreshControl
                  refreshing={refreshing}
                  onRefresh={async () => {
                    setRefreshing(true);
                    await loadData(activeTab, true);
                    setRefreshing(false);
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
});
