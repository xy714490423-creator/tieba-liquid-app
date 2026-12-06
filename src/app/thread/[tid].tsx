import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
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

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { GlassSurface } from '@/components/GlassSurface';
import { ImageViewerModal } from '@/components/ImageViewerModal';
import { PageDialModal } from '@/components/PageDialModal';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { tiebaApi } from '@/services/tiebaApi';
import {
  formatTiebaTime,
  resolveSwipePageTarget,
  resolveTiebaEmojiUrl,
} from '@/services/tiebaHelpers';
import type {
  TiebaContentSegment,
  TiebaPostFloor,
  TiebaSubPost,
  TiebaThreadDetail,
} from '@/types/tieba';

function SegmentContent({
  segments,
  onImagePress,
  compact = false,
}: {
  segments: TiebaContentSegment[];
  onImagePress: (url: string) => void;
  compact?: boolean;
}) {
  const { palette } = useApp();

  // Group contiguous inline nodes (text/link/emoji/at) together while rendering images as blocks
  const blocks: Array<
    | { kind: 'inline'; items: TiebaContentSegment[] }
    | { kind: 'image'; seg: TiebaContentSegment }
    | { kind: 'video'; text: string }
  > = [];

  let currentInline: TiebaContentSegment[] = [];
  const flushInline = () => {
    if (currentInline.length > 0) {
      blocks.push({ kind: 'inline', items: currentInline });
      currentInline = [];
    }
  };

  for (const seg of segments) {
    if (seg.type === 'image') {
      flushInline();
      blocks.push({ kind: 'image', seg });
    } else if (seg.type === 'video_filtered') {
      flushInline();
      blocks.push({ kind: 'video', text: seg.text || '[短视频已过滤]' });
    } else {
      currentInline.push(seg);
    }
  }
  flushInline();

  return (
    <View style={{ gap: compact ? 4 : 8 }}>
      {blocks.map((blk, bi) => {
        if (blk.kind === 'image' && blk.seg.imageUrl) {
          const aspect =
            blk.seg.width && blk.seg.height
              ? Math.max(0.55, Math.min(2.2, blk.seg.width / blk.seg.height))
              : 1.35;
          return (
            <Pressable
              key={`img_${bi}`}
              onPress={() => onImagePress(blk.seg.originUrl || blk.seg.imageUrl!)}
              style={[
                styles.postImgWrap,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
              ]}
            >
              <ExpoImage
                source={{ uri: blk.seg.imageUrl }}
                style={{ width: '100%', aspectRatio: aspect, maxHeight: 420 }}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={120}
              />
            </Pressable>
          );
        }
        if (blk.kind === 'video') {
          return (
            <View
              key={`vid_${bi}`}
              style={[styles.videoFilteredPill, { backgroundColor: palette.surfaceAlt }]}
            >
              <Ionicons name="eye-off-outline" size={14} color={palette.textMuted} />
              <Text style={{ fontSize: 12, color: palette.textMuted }}>{blk.text}</Text>
            </View>
          );
        }

        if (blk.kind !== 'inline') return null;

        // Inline rich text + Tieba emoji images
        const hasEmoji = blk.items.some((s) => s.type === 'emoji' && resolveTiebaEmojiUrl(s.emojiName));
        if (!hasEmoji) {
          return (
            <Text
              key={`txt_${bi}`}
              selectable={!compact}
              {...ANDROID_SAFE_TEXT_PROPS}
              style={[
                compact ? styles.subPostText : styles.postText,
                { color: palette.text },
              ]}
            >
              {blk.items.map((seg, si) => {
                if (seg.type === 'link') {
                  return (
                    <Text
                      key={si}
                      style={{ color: palette.link }}
                      onPress={() => seg.link && WebBrowser.openBrowserAsync(seg.link)}
                    >
                      {seg.text}
                    </Text>
                  );
                }
                if (seg.type === 'at') {
                  return (
                    <Text key={si} style={{ color: palette.accent, fontWeight: '700' }}>
                      {seg.text}
                    </Text>
                  );
                }
                if (seg.type === 'emoji') {
                  return <Text key={si}>[{seg.emojiLabel || '表情'}]</Text>;
                }
                return <Text key={si}>{seg.text}</Text>;
              })}
            </Text>
          );
        }

        return (
          <View key={`mix_${bi}`} style={styles.mixedInlineRow}>
            {blk.items.map((seg, si) => {
              if (seg.type === 'emoji') {
                const emojiUrl = resolveTiebaEmojiUrl(seg.emojiName);
                if (emojiUrl) {
                  return (
                    <ExpoImage
                      key={si}
                      source={{ uri: emojiUrl }}
                      style={compact ? styles.emojiSmall : styles.emojiImg}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                    />
                  );
                }
                return (
                  <Text key={si} style={{ color: palette.textSecondary, fontSize: compact ? 12.5 : 14.5 }}>
                    [{seg.emojiLabel || '表情'}]
                  </Text>
                );
              }
              return (
                <Text
                  key={si}
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[
                    compact ? styles.subPostText : styles.postText,
                    {
                      color:
                        seg.type === 'link'
                          ? palette.link
                          : seg.type === 'at'
                            ? palette.accent
                            : palette.text,
                    },
                  ]}
                  onPress={
                    seg.type === 'link' && seg.link
                      ? () => WebBrowser.openBrowserAsync(seg.link!)
                      : undefined
                  }
                >
                  {seg.text}
                </Text>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

export default function ThreadDetailScreen() {
  const params = useLocalSearchParams<{ tid: string; page?: string; title?: string; kw?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, session, recordHistory, toggleSavedThread, isThreadSaved } = useApp();

  const tid = params.tid || '';
  const initialPage = Math.max(1, Number(params.page || 1) || 1);

  const [detail, setDetail] = useState<TiebaThreadDetail | null>(null);
  const [page, setPage] = useState(initialPage);
  const [lzOnly, setLzOnly] = useState(false);
  const [reverse, setReverse] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [dialVisible, setDialVisible] = useState(false);

  // Full Sub-Floor Modal (楼中楼)
  const [subModalFloor, setSubModalFloor] = useState<TiebaPostFloor | null>(null);
  const [subPosts, setSubPosts] = useState<TiebaSubPost[]>([]);
  const [subPage, setSubPage] = useState(1);
  const [subTotalPage, setSubTotalPage] = useState(1);
  const [subLoading, setSubLoading] = useState(false);

  const listRef = useRef<React.ComponentRef<typeof GHFlatList<TiebaPostFloor>>>(null);
  const swipeOffsetAnim = useRef(new Animated.Value(0)).current;
  const swipeStartXRef = useRef(0);
  const [swipeHint, setSwipeHint] = useState<{
    direction: 'next' | 'prev';
    ready: boolean;
    atBoundary: boolean;
  } | null>(null);
  const swipeHintRef = useRef<typeof swipeHint>(null);

  const saved = isThreadSaved(tid);

  const loadPage = useCallback(
    async (targetPage: number, isRefresh = false) => {
      if (!tid) return;
      if (!isRefresh) setLoading(true);
      setErrorMsg(null);
      try {
        const res = await tiebaApi.fetchThreadDetail({
          tid,
          page: targetPage,
          lzOnly,
          reverse,
          session,
        });
        setDetail(res);
        setPage(res.currentPage);
        recordHistory({
          tid: res.tid,
          title: res.title || params.title || `帖子 #${tid}`,
          forumName: res.forumName || params.kw || '',
          authorName: res.posts[0]?.authorName || '楼主',
          replyNum: res.replyNum,
          lastReadPage: res.currentPage,
          visitedAt: Date.now(),
        }).catch(() => undefined);
        if (!isRefresh) {
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '加载帖子失败');
      } finally {
        setLoading(false);
      }
    },
    [tid, lzOnly, reverse, session, recordHistory, params.title, params.kw]
  );

  useEffect(() => {
    loadPage(page, false);
  }, [lzOnly, reverse]);

  const goPage = useCallback(
    (nextPage: number) => {
      const total = Math.max(1, detail?.totalPage || 1);
      const clamped = Math.max(1, Math.min(total, nextPage));
      loadPage(clamped, false);
    },
    [detail?.totalPage, loadPage]
  );

  const pagerRef = useRef({
    page,
    totalPage: detail?.totalPage || 1,
    loading,
    goPage,
  });
  pagerRef.current = { page, totalPage: detail?.totalPage || 1, loading, goPage };

  const resetSwipe = useCallback(() => {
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
        swipeOffsetAnim.setValue(Math.max(-44, Math.min(44, dx * 0.35)));
        if (Math.abs(dx) < 16) return;
        const { page: cur, totalPage: total } = pagerRef.current;
        const direction: 'next' | 'prev' = dx < 0 ? 'next' : 'prev';
        const atBoundary = direction === 'next' ? cur >= total : cur <= 1;
        const ready = !atBoundary && Math.abs(dx) >= 56;
        const prev = swipeHintRef.current;
        if (!prev || prev.direction !== direction || prev.ready !== ready || prev.atBoundary !== atBoundary) {
          const next = { direction, ready, atBoundary };
          swipeHintRef.current = next;
          setSwipeHint(next);
        }
      },
      onDeactivate: (e: { translationX: number; velocityX: number; canceled: boolean }) => {
        resetSwipe();
        if (e.canceled) return;
        const screenW = Dimensions.get('window').width;
        if (swipeStartXRef.current < 18 || swipeStartXRef.current > screenW - 18) return;
        const { page: cur, totalPage: total, loading: busy, goPage: nav } = pagerRef.current;
        if (busy) return;
        const target = resolveSwipePageTarget(e.translationX, e.velocityX / 1000, cur, total);
        if (target !== null) nav(target);
      },
      onFinalize: resetSwipe,
    }),
    [resetSwipe, swipeOffsetAnim]
  );

  const swipeGesture = usePanGesture(swipePanConfig);

  const openSubFloor = async (floor: TiebaPostFloor, targetPage = 1) => {
    setSubModalFloor(floor);
    setSubLoading(true);
    try {
      const res = await tiebaApi.fetchSubFloor({
        tid,
        pid: floor.pid,
        page: targetPage,
        session,
      });
      setSubPosts(res.subPosts);
      setSubPage(res.currentPage);
      setSubTotalPage(res.totalPage);
    } catch {
      setSubPosts(floor.subPosts);
    } finally {
      setSubLoading(false);
    }
  };

  const handleToggleSave = async () => {
    await toggleSavedThread({
      tid,
      title: detail?.title || params.title || `帖子 #${tid}`,
      forumName: detail?.forumName || params.kw || '',
      authorName: detail?.posts[0]?.authorName || '楼主',
      savedAt: Date.now(),
    });
  };

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen
        options={{
          title: detail?.forumName ? `${detail.forumName}吧` : params.kw ? `${params.kw}吧` : '帖子详情',
          headerRight: () => (
            <View style={styles.headerActions}>
              <Pressable
                onPress={() => {
                  setLzOnly((v) => !v);
                  setPage(1);
                }}
                style={[
                  styles.headerPill,
                  { backgroundColor: lzOnly ? palette.accent : palette.surfaceAlt },
                ]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: lzOnly ? '#FFFFFF' : palette.textSecondary }}>
                  只看楼主
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setReverse((v) => !v);
                  setPage(1);
                }}
                style={[
                  styles.headerPill,
                  { backgroundColor: reverse ? palette.cyan : palette.surfaceAlt },
                ]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: reverse ? '#FFFFFF' : palette.textSecondary }}>
                  {reverse ? '倒序' : '正序'}
                </Text>
              </Pressable>
              <Pressable onPress={handleToggleSave} hitSlop={8}>
                <Ionicons
                  name={saved ? 'bookmark' : 'bookmark-outline'}
                  size={20}
                  color={saved ? palette.gold : palette.text}
                />
              </Pressable>
            </View>
          ),
        }}
      />

      {loading && !detail ? (
        <View style={styles.center}>
          <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
            <ActivityIndicator size="large" color={palette.accent} />
            <Text style={{ color: palette.textSecondary, fontSize: 13.5 }}>正在加载帖子楼层…</Text>
          </View>
        </View>
      ) : errorMsg && !detail ? (
        <View style={styles.center}>
          <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
            <Ionicons name="alert-circle-outline" size={34} color={palette.danger} />
            <Text style={{ color: palette.text, fontSize: 14, textAlign: 'center' }}>{errorMsg}</Text>
            <Pressable
              onPress={() => loadPage(page, false)}
              style={[styles.retryBtn, { borderColor: palette.accent }]}
            >
              <Text style={{ color: palette.accent, fontWeight: '700' }}>重试</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <GestureDetector gesture={swipeGesture}>
          <Animated.View style={[styles.body, { transform: [{ translateX: swipeOffsetAnim }] }]}>
            <GHFlatList
              ref={listRef}
              data={detail?.posts || []}
              keyExtractor={(item, idx) => `${item.pid}_${idx}`}
              contentContainerStyle={styles.listContent}
              overScrollMode="always"
              refreshControl={
                <GHRefreshControl
                  refreshing={refreshing}
                  onRefresh={async () => {
                    setRefreshing(true);
                    await loadPage(page, true);
                    setRefreshing(false);
                  }}
                  colors={[palette.accent]}
                  progressBackgroundColor={palette.surface}
                  tintColor={palette.accent}
                />
              }
              ListHeaderComponent={
                detail ? (
                  <View
                    style={[
                      styles.threadHeader,
                      { backgroundColor: palette.surface, borderBottomColor: palette.divider },
                    ]}
                  >
                    <Text selectable {...ANDROID_SAFE_TEXT_PROPS} style={[styles.threadTitle, { color: palette.text }]}>
                      {detail.title}
                    </Text>
                    <View style={styles.threadMetaRow}>
                      {detail.forumName ? (
                        <Pressable
                          onPress={() =>
                            router.push({ pathname: '/bar/[kw]', params: { kw: detail.forumName } })
                          }
                          style={[styles.barBadge, { backgroundColor: palette.accentSoft }]}
                        >
                          <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accent }}>
                            {detail.forumName}吧
                          </Text>
                        </Pressable>
                      ) : null}
                      <Text style={{ fontSize: 12, color: palette.textMuted }}>
                        {detail.replyNum} 回复 · 第 {detail.currentPage}/{detail.totalPage} 页
                      </Text>
                    </View>
                  </View>
                ) : undefined
              }
              renderItem={({ item }) => (
                <View
                  style={[
                    styles.floorCard,
                    getCardShadow(palette, 'sm'),
                    { backgroundColor: palette.card, borderColor: palette.glassBorder },
                  ]}
                >
                  <View style={styles.floorHeader}>
                    {item.authorAvatar ? (
                      <ExpoImage source={{ uri: item.authorAvatar }} style={styles.avatar} contentFit="cover" />
                    ) : (
                      <View style={[styles.avatarFallback, { backgroundColor: palette.surfaceAlt }]}>
                        <Text style={{ color: palette.textSecondary, fontWeight: '700' }}>
                          {item.authorName.slice(0, 1)}
                        </Text>
                      </View>
                    )}

                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={styles.authorLine}>
                        <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.authorName, { color: palette.text }]} numberOfLines={1}>
                          {item.authorName}
                        </Text>
                        {item.isLz ? (
                          <View style={[styles.lzBadge, { backgroundColor: palette.accent }]}>
                            <Text style={styles.lzBadgeText}>楼主</Text>
                          </View>
                        ) : null}
                        {item.authorLevel ? (
                          <View style={[styles.lvBadge, { backgroundColor: palette.cyanSoft }]}>
                            <Text style={{ fontSize: 10, fontWeight: '700', color: palette.cyan }}>
                              Lv.{item.authorLevel}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={{ fontSize: 11, color: palette.textMuted }}>
                        {formatTiebaTime(item.time)}
                        {item.agreeNum > 0 ? ` · 👍 ${item.agreeNum}` : ''}
                      </Text>
                    </View>

                    <View style={[styles.floorPill, { backgroundColor: palette.surfaceAlt }]}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: palette.textSecondary }}>
                        {item.floor === 1 ? '主楼' : `${item.floor}楼`}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.floorBody}>
                    <SegmentContent segments={item.content} onImagePress={setViewerUrl} />
                  </View>

                  {/* Floor-in-Floor Preview (楼中楼) */}
                  {item.subPostCount > 0 ? (
                    <Pressable
                      onPress={() => openSubFloor(item, 1)}
                      style={[
                        styles.subBox,
                        { backgroundColor: palette.quoteBg, borderColor: palette.border },
                      ]}
                    >
                      {item.subPosts.slice(0, 3).map((sp) => (
                        <View key={sp.spid} style={styles.subItem}>
                          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.subAuthor, { color: palette.accent }]}>
                            {sp.authorName}：
                          </Text>
                          <View style={{ flex: 1 }}>
                            <SegmentContent segments={sp.content} onImagePress={setViewerUrl} compact />
                          </View>
                        </View>
                      ))}
                      <Text style={[styles.subMoreText, { color: palette.accent }]}>
                        {item.subPostCount > 3
                          ? `查看全部 ${item.subPostCount} 条楼中楼回复 ›`
                          : `共 ${item.subPostCount} 条楼中楼 · 点击展开 ›`}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
            />
          </Animated.View>
        </GestureDetector>
      )}

      {/* Floating Bottom Liquid Glass Pager + Safe Web Reply */}
      {detail ? (
        <View
          pointerEvents="box-none"
          style={[styles.bottomHudWrap, { bottom: Math.max(12, insets.bottom + 8) }]}
        >
          <View
            style={[
              styles.bottomHudPill,
              getCardShadow(palette, 'glass'),
              { backgroundColor: palette.glassStrongBg, borderColor: palette.glassBorder },
            ]}
          >
            <Pressable
              disabled={page <= 1}
              onPress={() => goPage(page - 1)}
              style={[styles.hudBtn, { opacity: page <= 1 ? 0.35 : 1 }]}
            >
              <Ionicons name="chevron-back" size={18} color={palette.text} />
            </Pressable>

            <Pressable onPress={() => setDialVisible(true)} style={styles.hudPageBtn}>
              <Text style={{ fontSize: 13.5, fontWeight: '700', color: palette.accent }}>
                {page}
              </Text>
              <Text style={{ fontSize: 12, color: palette.textMuted }}> / {detail.totalPage}</Text>
            </Pressable>

            <Pressable
              disabled={page >= detail.totalPage}
              onPress={() => goPage(page + 1)}
              style={[styles.hudBtn, { opacity: page >= detail.totalPage ? 0.35 : 1 }]}
            >
              <Ionicons name="chevron-forward" size={18} color={palette.text} />
            </Pressable>

            <View style={[styles.hudSep, { backgroundColor: palette.divider }]} />

            <Pressable
              onPress={() => WebBrowser.openBrowserAsync(`https://tieba.baidu.com/p/${tid}`)}
              style={styles.webReplyBtn}
            >
              <Ionicons name="globe-outline" size={15} color={palette.accent} />
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}>
                网页原帖
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Swipe Paging Feedback */}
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
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: swipeHint.ready ? palette.accent : palette.text }}>
              {swipeHint.atBoundary
                ? swipeHint.direction === 'next'
                  ? '已是最后一页'
                  : '已是第一页'
                : swipeHint.ready
                  ? swipeHint.direction === 'next'
                    ? `松手进入第 ${page + 1} 页`
                    : `松手返回第 ${page - 1} 页`
                  : swipeHint.direction === 'next'
                    ? '继续左滑 → 下一页'
                    : '继续右滑 ← 上一页'}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Full Sub-Floor Modal */}
      <Modal
        visible={Boolean(subModalFloor)}
        transparent
        animationType="slide"
        onRequestClose={() => setSubModalFloor(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSubModalFloor(null)}>
          <Pressable onPress={() => undefined} style={styles.modalSheet}>
            <GlassSurface variant="floating" borderRadius={24} contentStyle={styles.modalInner}>
              <View style={styles.modalHeader}>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={{ fontSize: 15.5, fontWeight: '700', color: palette.text }}>
                  {subModalFloor?.floor}楼 · 楼中楼 ({subModalFloor?.subPostCount || 0})
                </Text>
                <Pressable onPress={() => setSubModalFloor(null)} hitSlop={8}>
                  <Ionicons name="close" size={20} color={palette.textSecondary} />
                </Pressable>
              </View>

              {subLoading ? (
                <View style={{ padding: 30, alignItems: 'center' }}>
                  <ActivityIndicator color={palette.accent} />
                </View>
              ) : (
                <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ gap: 10 }}>
                  {subPosts.map((sp) => (
                    <View
                      key={sp.spid}
                      style={[styles.modalSubRow, { borderBottomColor: palette.divider }]}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                        <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.accent }}>
                          {sp.authorName}
                        </Text>
                        <Text style={{ fontSize: 11, color: palette.textMuted }}>
                          {formatTiebaTime(sp.time)}
                        </Text>
                      </View>
                      <SegmentContent segments={sp.content} onImagePress={setViewerUrl} compact />
                    </View>
                  ))}
                </ScrollView>
              )}

              {subTotalPage > 1 && subModalFloor ? (
                <View style={styles.subPagerRow}>
                  <Pressable
                    disabled={subPage <= 1}
                    onPress={() => openSubFloor(subModalFloor, subPage - 1)}
                    style={[styles.subPageBtn, { opacity: subPage <= 1 ? 0.35 : 1, borderColor: palette.glassBorder }]}
                  >
                    <Text style={{ color: palette.text, fontSize: 12 }}>上一页</Text>
                  </Pressable>
                  <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                    {subPage} / {subTotalPage}
                  </Text>
                  <Pressable
                    disabled={subPage >= subTotalPage}
                    onPress={() => openSubFloor(subModalFloor, subPage + 1)}
                    style={[styles.subPageBtn, { opacity: subPage >= subTotalPage ? 0.35 : 1, borderColor: palette.glassBorder }]}
                  >
                    <Text style={{ color: palette.text, fontSize: 12 }}>下一页</Text>
                  </Pressable>
                </View>
              ) : null}
            </GlassSurface>
          </Pressable>
        </Pressable>
      </Modal>

      <PageDialModal
        visible={dialVisible}
        currentPage={page}
        totalPages={detail?.totalPage || 1}
        onSelectPage={goPage}
        onClose={() => setDialVisible(false)}
      />

      <ImageViewerModal url={viewerUrl} onClose={() => setViewerUrl(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  headerPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
  },
  body: { flex: 1 },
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
  listContent: {
    paddingBottom: 92,
  },
  threadHeader: {
    paddingHorizontal: 15,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
    marginBottom: 6,
  },
  threadTitle: {
    fontSize: 17.5,
    fontWeight: '700',
    lineHeight: 24.5,
  },
  threadMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  barBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 8,
  },
  floorCard: {
    marginHorizontal: 12,
    marginVertical: 5,
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  floorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  avatarFallback: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  authorName: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
    paddingRight: 2,
  },
  lzBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  lzBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  lvBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  floorPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  floorBody: {
    gap: 8,
  },
  postText: {
    fontSize: 15,
    lineHeight: 23,
  },
  subPostText: {
    fontSize: 13,
    lineHeight: 19,
  },
  mixedInlineRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 2,
  },
  emojiImg: {
    width: 24,
    height: 24,
  },
  emojiSmall: {
    width: 19,
    height: 19,
  },
  postImgWrap: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  videoFilteredPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  subBox: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 6,
  },
  subItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  subAuthor: {
    fontSize: 13,
    fontWeight: '700',
  },
  subMoreText: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  bottomHudWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  bottomHudPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 4,
  },
  hudBtn: {
    width: 32,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hudPageBtn: {
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingHorizontal: 8,
  },
  hudSep: {
    width: 1,
    height: 16,
    marginHorizontal: 4,
  },
  webReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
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
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1.2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 16, 30, 0.45)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  modalSheet: {
    width: '100%',
  },
  modalInner: {
    padding: 16,
    gap: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalSubRow: {
    paddingBottom: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  subPagerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 4,
  },
  subPageBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
  },
});
