import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  FlatList,
  Modal,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  FlatList as GHFlatList,
  GestureDetector,
  usePanGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  copyTextNative,
  saveImageToGalleryNative,
} from '../../../modules/tieba-cookie-bridge';
import { AiThreadChatModal, type AiChatFocusFloor } from '@/components/AiThreadChatModal';
import { AiThreadSummaryCard } from '@/components/AiThreadSummaryCard';
import {
  FloorActionSheetModal,
  type FloorActionTarget,
} from '@/components/FloorActionSheetModal';
import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { GlassSurface } from '@/components/GlassSurface';
import { ImageViewerModal } from '@/components/ImageViewerModal';
import { PageDialModal } from '@/components/PageDialModal';
import {
  ReplySheetModal,
  type ReplySheetTarget,
} from '@/components/ReplySheetModal';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import {
  summarizeThreadWithAi,
  type AiThreadFloorInput,
  type AiThreadSummaryData,
} from '@/services/aiAssistant';
import { fetchLabeledImagesAsBase64, useAiConfig } from '@/services/aiStorage';
import { tiebaApi } from '@/services/tiebaApi';
import {
  buildTiebaReportUrl,
  evaluateVerticalPull,
  formatTiebaTime,
  isThreadScrollAtBottom,
  parseTiebaInternalLink,
  resolveSwipePageTarget,
  resolveTiebaEmojiUrl,
  type VerticalPullEvaluation,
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
  onImageLongPress,
  onLinkPress,
  onTextPress,
  onTextLongPress,
  compact = false,
}: {
  segments: TiebaContentSegment[];
  onImagePress: (url: string) => void;
  onImageLongPress?: (url: string) => void;
  onLinkPress: (url: string) => void;
  onTextPress?: () => void;
  onTextLongPress?: () => void;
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
              onPress={(e) => {
                e.stopPropagation();
                onImagePress(blk.seg.originUrl || blk.seg.imageUrl!);
              }}
              onLongPress={
                onImageLongPress
                  ? (e) => {
                      e.stopPropagation();
                      onImageLongPress(blk.seg.originUrl || blk.seg.imageUrl!);
                    }
                  : undefined
              }
              style={[
                styles.postImgWrap,
                compact ? styles.compactImgWrap : null,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
              ]}
            >
              <ExpoImage
                source={{ uri: blk.seg.imageUrl }}
                style={
                  compact
                    ? { width: 168, aspectRatio: aspect, maxHeight: 200 }
                    : { width: '100%', aspectRatio: aspect, maxHeight: 420 }
                }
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
              selectable={!compact && !onTextPress}
              onPress={onTextPress}
              onLongPress={onTextLongPress}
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
                      onPress={() => seg.link && onLinkPress(seg.link)}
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
          <Pressable
            key={`mix_${bi}`}
            disabled={!onTextPress && !onTextLongPress}
            onPress={onTextPress}
            onLongPress={onTextLongPress}
            style={({ pressed }) => [
              styles.mixedInlineRow,
              pressed && onTextPress ? { opacity: 0.72 } : null,
            ]}
          >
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
                      ? () => onLinkPress(seg.link!)
                      : onTextPress
                  }
                  onLongPress={onTextLongPress}
                >
                  {seg.text}
                </Text>
              );
            })}
          </Pressable>
        );
      })}
    </View>
  );
}

type TiebaSortMode = 'hot' | 'asc' | 'desc';

const SORT_OPTIONS: Array<{ key: TiebaSortMode; label: string }> = [
  { key: 'hot', label: '热门' },
  { key: 'asc', label: '正序' },
  { key: 'desc', label: '倒序' },
];

interface InlineSubFloorState {
  posts: TiebaSubPost[];
  page: number;
  totalPage: number;
  loading: boolean;
}

function getSubPostPlainText(sp: TiebaSubPost): string {
  return sp.content
    .map((s) => {
      if (s.type === 'emoji') return `[${s.emojiLabel || '表情'}]`;
      if (s.type === 'image') return '[图片]';
      return s.text || '';
    })
    .join('');
}

function isLongSubPost(sp: TiebaSubPost): boolean {
  const hasImage = sp.content.some((s) => s.type === 'image');
  if (hasImage) return false;
  const txt = getSubPostPlainText(sp);
  if (txt.length > 110) return true;
  const lineBreaks = (txt.match(/\n/g) || []).length;
  return lineBreaks >= 4;
}

export default function ThreadDetailScreen() {
  const params = useLocalSearchParams<{ tid: string; page?: string; title?: string; kw?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    palette,
    session,
    prevPageLanding,
    setPrevPageLanding,
    recordHistory,
    toggleSavedThread,
    isThreadSaved,
    blockedAuthors,
    addBlockedAuthor,
    addFavoriteSticker,
  } = useApp();

  const tid = params.tid || '';
  const initialPage = Math.max(1, Number(params.page || 1) || 1);

  const [detail, setDetail] = useState<TiebaThreadDetail | null>(null);
  const [page, setPage] = useState(initialPage);
  const [lzOnly, setLzOnly] = useState(false);
  const [sortMode, setSortMode] = useState<TiebaSortMode>('hot');
  const skipNextSortReloadRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  refreshingRef.current = refreshing;
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [dialVisible, setDialVisible] = useState(false);
  const [pagingSheetVisible, setPagingSheetVisible] = useState(false);
  const [replySheetTarget, setReplySheetTarget] = useState<ReplySheetTarget | null>(null);
  const [actionTarget, setActionTarget] = useState<FloorActionTarget | null>(null);

  // AI Assistant state
  const { config: aiConfig, runtime: aiRuntime } = useAiConfig();
  const [aiSummaryVisible, setAiSummaryVisible] = useState(false);
  const [aiSummaryLoading, setAiSummaryLoading] = useState(false);
  const [aiSummaryStatus, setAiSummaryStatus] = useState<string | null>(null);
  const [aiSummaryError, setAiSummaryError] = useState<string | null>(null);
  const [aiSummaryData, setAiSummaryData] = useState<AiThreadSummaryData | null>(null);
  const [aiSummaryFloorCount, setAiSummaryFloorCount] = useState(0);
  const [aiCollectedFloors, setAiCollectedFloors] = useState<AiThreadFloorInput[] | null>(null);
  const [aiChatVisible, setAiChatVisible] = useState(false);
  const [aiChatFocusFloor, setAiChatFocusFloor] = useState<AiChatFocusFloor | null>(null);
  const [aiReturnState, setAiReturnState] = useState<{
    source: 'chat' | 'summary';
    fromPage: number;
    jumpedFloor: number;
  } | null>(null);
  const aiFetchAbortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const floorToPageMapRef = useRef<Map<number, number>>(new Map());
  const pendingJumpFloorRef = useRef<number | null>(null);

  // In-place tree-nested sub-floor expansion state + long sub-post text toggle
  const [inlineSubMap, setInlineSubMap] = useState<Record<string, InlineSubFloorState>>({});
  const [expandedLongSubMap, setExpandedLongSubMap] = useState<Record<string, boolean>>({});

  // Full Sub-Floor Modal (楼中楼)
  const [subModalFloor, setSubModalFloor] = useState<TiebaPostFloor | null>(null);
  const [subPosts, setSubPosts] = useState<TiebaSubPost[]>([]);
  const [subPage, setSubPage] = useState(1);
  const [subTotalPage, setSubTotalPage] = useState(1);
  const [subLoading, setSubLoading] = useState(false);

  const listRef = useRef<React.ComponentRef<typeof GHFlatList<TiebaPostFloor>>>(null);
  const swipeOffsetAnim = useRef(new Animated.Value(0)).current;
  const verticalOffsetAnim = useRef(new Animated.Value(0)).current;
  const swipeStartXRef = useRef(0);
  const [swipeHint, setSwipeHint] = useState<{
    direction: 'next' | 'prev';
    ready: boolean;
    atBoundary: boolean;
  } | null>(null);
  const swipeHintRef = useRef<typeof swipeHint>(null);
  const [verticalHint, setVerticalHint] = useState<
    (VerticalPullEvaluation & { edge: 'top' | 'bottom' }) | null
  >(null);
  const verticalHintRef = useRef<typeof verticalHint>(null);
  const scrollMetricsRef = useRef({ y: 0, layoutH: 0, contentH: 0 });
  const pendingScrollToBottomUntilRef = useRef<number>(0);
  const pullStateRef = useRef<{
    startedAtTop: boolean;
    startedAtBottom: boolean;
    anchor: { edge: 'top' | 'bottom'; startTy: number } | null;
    lastEval: VerticalPullEvaluation | null;
  }>({
    startedAtTop: false,
    startedAtBottom: false,
    anchor: null,
    lastEval: null,
  });

  const saved = isThreadSaved(tid);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const prevPageLandingRef = useRef(prevPageLanding);
  prevPageLandingRef.current = prevPageLanding;

  const loadPage = useCallback(
    async (
      targetPage: number,
      isRefresh = false,
      scrollToBottom = false,
      sortOverride?: 'asc' | 'desc' | 'hot'
    ): Promise<TiebaThreadDetail | null> => {
      if (!tid) return null;
      if (!isRefresh) setLoading(true);
      setErrorMsg(null);
      const effectiveSort = sortOverride ?? sortMode;
      try {
        const res = await tiebaApi.fetchThreadDetail({
          tid,
          page: targetPage,
          lzOnly,
          sortMode: effectiveSort,
          session,
        });
        setDetail(res);
        setPage(res.currentPage);
        if (effectiveSort === 'asc') {
          for (const fl of res.posts) {
            if (fl.floor > 0) {
              floorToPageMapRef.current.set(fl.floor, res.currentPage);
            }
          }
        }
        setInlineSubMap({});
        setExpandedLongSubMap({});
        // If this thread does not support official hot sort (Baidu fell back to 正序 on page 1),
        // sync the sort bar cleanly to 正序 so page 2+ never requests r=2 and returns empty.
        if (effectiveSort === 'hot' && res.supportsHotSort === false) {
          skipNextSortReloadRef.current = true;
          setSortMode('asc');
        }
        recordHistory({
          tid: res.tid,
          title: res.title || params.title || `帖子 #${tid}`,
          forumName: res.forumName || params.kw || '',
          authorName: res.posts[0]?.authorName || '楼主',
          replyNum: res.replyNum,
          lastReadPage: res.currentPage,
          visitedAt: Date.now(),
        }).catch(() => undefined);

        const pendingFloor = pendingJumpFloorRef.current;
        if (pendingFloor !== null) {
          pendingJumpFloorRef.current = null;
          pendingScrollToBottomUntilRef.current = 0;
          const visibleAfterLoad =
            blockedAuthors.length > 0
              ? res.posts.filter((p) => !blockedAuthors.includes(p.authorName))
              : res.posts;
          const jumpIdx = visibleAfterLoad.findIndex((p) => p.floor === pendingFloor);
          if (jumpIdx >= 0) {
            setTimeout(() => {
              listRef.current?.scrollToIndex({ index: jumpIdx, animated: true, viewPosition: 0.12 });
            }, 280);
            showToast(
              pendingFloor <= 1
                ? '已定位到主楼'
                : `已跳转到第 ${res.currentPage} 页 #${pendingFloor}`
            );
          } else {
            showToast(`#${pendingFloor} 可能已被删除或折叠`);
          }
        } else if (scrollToBottom) {
          pendingScrollToBottomUntilRef.current = Date.now() + 950;
          setHudShown(true);
          requestAnimationFrame(() => {
            listRef.current?.scrollToEnd({ animated: false });
          });
          setTimeout(() => {
            if (Date.now() <= pendingScrollToBottomUntilRef.current) {
              listRef.current?.scrollToEnd({ animated: false });
            }
          }, 260);
        } else if (!isRefresh) {
          pendingScrollToBottomUntilRef.current = 0;
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
          lastScrollYRef.current = 0;
          scrollMetricsRef.current.y = 0;
          setHudShown(true);
          setStickySortShown(false);
        } else {
          pendingScrollToBottomUntilRef.current = 0;
          setHudShown(true);
        }
        return res;
      } catch (err) {
        if (!isRefresh) {
          setErrorMsg(err instanceof Error ? err.message : '加载帖子失败');
        } else {
          showToast(err instanceof Error ? err.message : '刷新回复失败');
        }
        return null;
      } finally {
        if (!isRefresh) setLoading(false);
      }
    },
    [tid, lzOnly, sortMode, session, recordHistory, params.title, params.kw, blockedAuthors]
  );

  const didInitRef = useRef(false);
  useEffect(() => {
    if (!didInitRef.current) {
      didInitRef.current = true;
      loadPage(initialPage, false);
      return;
    }
    if (skipNextSortReloadRef.current) {
      skipNextSortReloadRef.current = false;
      return;
    }
    loadPage(1, false);
  }, [lzOnly, sortMode]);

  const goPage = useCallback(
    (nextPage: number, opts?: { scrollToBottom?: boolean }) => {
      const total = Math.max(1, detail?.totalPage || 1);
      const clamped = Math.max(1, Math.min(total, nextPage));
      loadPage(clamped, false, Boolean(opts?.scrollToBottom));
    },
    [detail?.totalPage, loadPage]
  );

  const refreshLastPage = useCallback(async () => {
    if (refreshingRef.current) return;
    const prevDetail = detailRef.current;
    const curPage = prevDetail?.currentPage || page;
    const prevCount = prevDetail?.posts.length || 0;
    const prevTotal = prevDetail?.totalPage || 1;
    const prevLastPid =
      prevDetail && prevDetail.posts.length > 0
        ? prevDetail.posts[prevDetail.posts.length - 1].pid
        : '';

    setRefreshing(true);
    try {
      const res = await loadPage(curPage, true, false);
      if (!res) return;
      if (res.totalPage > prevTotal) {
        showToast(`已刷新 · 发现第 ${res.totalPage} 页，继续上拉可翻页`);
      } else if (res.posts.length > prevCount) {
        showToast(`已刷新 · 新增 ${res.posts.length - prevCount} 条回复`);
      } else if (
        res.posts.length > 0 &&
        res.posts[res.posts.length - 1].pid !== prevLastPid
      ) {
        showToast('已刷新最新回复');
      } else {
        showToast('已是最新回复');
      }
    } finally {
      setRefreshing(false);
    }
  }, [loadPage, page]);

  const pagerRef = useRef({
    page,
    totalPage: detail?.totalPage || 1,
    loading,
    goPage,
    refreshLastPage,
  });
  pagerRef.current = {
    page,
    totalPage: detail?.totalPage || 1,
    loading,
    goPage,
    refreshLastPage,
  };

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

  const resetVerticalPull = useCallback(() => {
    pullStateRef.current.anchor = null;
    pullStateRef.current.lastEval = null;
    if (verticalHintRef.current !== null) {
      verticalHintRef.current = null;
      setVerticalHint(null);
    }
    Animated.spring(verticalOffsetAnim, {
      toValue: 0,
      useNativeDriver: true,
      speed: 24,
      bounciness: 4,
    }).start();
  }, [verticalOffsetAnim]);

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

  const verticalPullConfig = useMemo(
    () => ({
      disableReanimated: true as const,
      runOnJS: true,
      activeOffsetY: [-14, 14] as [number, number],
      failOffsetX: [-20, 20] as [number, number],
      onBegin: () => {
        pendingScrollToBottomUntilRef.current = 0;
        const { y, layoutH, contentH } = scrollMetricsRef.current;
        const isShort = layoutH > 0 && contentH > 0 && contentH <= layoutH + 20;
        const atTop = y <= 4 || isShort;
        const atBottom =
          isShort || (layoutH > 0 && contentH > 0 && y + layoutH >= contentH - 12);
        pullStateRef.current = {
          startedAtTop: atTop,
          startedAtBottom: atBottom,
          anchor: null,
          lastEval: null,
        };
      },
      onUpdate: (e: { translationY: number }) => {
        if (pagerRef.current.loading || refreshingRef.current) return;
        const { y, layoutH, contentH } = scrollMetricsRef.current;
        const isShort = layoutH > 0 && contentH > 0 && contentH <= layoutH + 20;
        const atTop = y <= 4 || isShort;
        const atBottom =
          isShort || (layoutH > 0 && contentH > 0 && y + layoutH >= contentH - 12);
        const ty = e.translationY;
        const state = pullStateRef.current;

        if (!state.anchor) {
          if (ty < -12 && atBottom) {
            state.anchor = { edge: 'bottom', startTy: state.startedAtBottom ? 0 : ty };
          } else if (ty > 12 && atTop) {
            state.anchor = { edge: 'top', startTy: state.startedAtTop ? 0 : ty };
          } else {
            return;
          }
        }

        const anchor = state.anchor;
        const stillAtEdge = anchor.edge === 'bottom' ? atBottom : atTop;
        const pullDistance =
          anchor.edge === 'bottom' ? -(ty - anchor.startTy) : ty - anchor.startTy;

        if (!stillAtEdge || pullDistance <= 6) {
          state.anchor = null;
          state.lastEval = null;
          verticalOffsetAnim.setValue(0);
          if (verticalHintRef.current !== null) {
            verticalHintRef.current = null;
            setVerticalHint(null);
          }
          return;
        }

        const { page: cur, totalPage: total } = pagerRef.current;
        const ev = evaluateVerticalPull({
          edge: anchor.edge,
          pullDistance,
          startedAtEdge:
            anchor.edge === 'bottom' ? state.startedAtBottom : state.startedAtTop,
          currentPage: cur,
          totalPages: total,
          prevPageLanding: prevPageLandingRef.current,
        });
        state.lastEval = ev;

        const maxShift = ev.mode === 'first_boundary' ? 18 : 44;
        const factor = ev.mode === 'first_boundary' ? 0.2 : 0.36;
        const shift = Math.min(maxShift, pullDistance * factor);
        verticalOffsetAnim.setValue(anchor.edge === 'bottom' ? -shift : shift);

        const prev = verticalHintRef.current;
        if (
          !prev ||
          prev.edge !== anchor.edge ||
          prev.mode !== ev.mode ||
          prev.ready !== ev.ready ||
          prev.targetPage !== ev.targetPage
        ) {
          const next = { ...ev, edge: anchor.edge };
          verticalHintRef.current = next;
          setVerticalHint(next);
        }
      },
      onDeactivate: (e: { canceled: boolean }) => {
        const pendingEval = pullStateRef.current.lastEval;
        resetVerticalPull();
        if (e.canceled || !pendingEval || !pendingEval.ready) return;
        const { loading: busy, goPage: nav, refreshLastPage: refresh } = pagerRef.current;
        if (busy || refreshingRef.current) return;
        if (pendingEval.mode === 'next' && pendingEval.targetPage !== null) {
          nav(pendingEval.targetPage);
        } else if (pendingEval.mode === 'prev' && pendingEval.targetPage !== null) {
          nav(pendingEval.targetPage, { scrollToBottom: pendingEval.landing === 'bottom' });
        } else if (pendingEval.mode === 'refresh') {
          refresh().catch(() => undefined);
        }
      },
      onFinalize: resetVerticalPull,
    }),
    [resetVerticalPull, verticalOffsetAnim]
  );

  const swipeGesture = usePanGesture(swipePanConfig);
  const verticalPullGesture = usePanGesture(verticalPullConfig);
  const combinedGesture = useSimultaneousGestures(swipeGesture, verticalPullGesture);

  const subListRef = useRef<React.ComponentRef<typeof FlatList<TiebaSubPost>> | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Auto-hiding floating pagination & reply HUD + synced full-width sticky sort bar
  const [hudVisible, setHudVisible] = useState(true);
  const hudVisibleRef = useRef(true);
  const hudAnim = useRef(new Animated.Value(1)).current;
  const [stickySortVisible, setStickySortVisible] = useState(false);
  const stickySortVisibleRef = useRef(false);
  const stickySortAnim = useRef(new Animated.Value(0)).current;
  const inlineSortTopRef = useRef(82);
  const lastScrollYRef = useRef(0);

  const setHudShown = useCallback(
    (visible: boolean) => {
      if (hudVisibleRef.current === visible) return;
      hudVisibleRef.current = visible;
      setHudVisible(visible);
      Animated.timing(hudAnim, {
        toValue: visible ? 1 : 0,
        duration: 180,
        useNativeDriver: true,
      }).start();
    },
    [hudAnim]
  );

  const setStickySortShown = useCallback(
    (visible: boolean) => {
      if (stickySortVisibleRef.current === visible) return;
      stickySortVisibleRef.current = visible;
      setStickySortVisible(visible);
      Animated.timing(stickySortAnim, {
        toValue: visible ? 1 : 0,
        duration: 180,
        useNativeDriver: true,
      }).start();
    },
    [stickySortAnim]
  );

  const handleListScroll = useCallback(
    (e: {
      nativeEvent: {
        contentOffset: { y: number };
        layoutMeasurement: { height: number };
        contentSize: { height: number };
      };
    }) => {
      const y = Math.max(0, e.nativeEvent.contentOffset.y);
      const layoutH = e.nativeEvent.layoutMeasurement.height;
      const contentH = e.nativeEvent.contentSize.height;
      scrollMetricsRef.current = { y, layoutH, contentH };

      const dy = y - lastScrollYRef.current;
      lastScrollYRef.current = y;

      const isPastInlineSort = y > Math.max(48, inlineSortTopRef.current + 6);

      if (Date.now() <= pendingScrollToBottomUntilRef.current) {
        setHudShown(true);
        setStickySortShown(isPastInlineSort);
        return;
      }

      if (contentH <= layoutH + 28) {
        setHudShown(true);
        setStickySortShown(false);
        return;
      }
      if (y <= 32) {
        setHudShown(true);
        setStickySortShown(false);
        return;
      }
      if (!isPastInlineSort) {
        setStickySortShown(false);
      }
      if (isThreadScrollAtBottom(y, layoutH, contentH, 56)) {
        setHudShown(true);
        setStickySortShown(isPastInlineSort);
        return;
      }
      if (dy >= 14 && y > 52) {
        setHudShown(false);
        setStickySortShown(false);
      } else if (dy <= -10) {
        setHudShown(true);
        setStickySortShown(isPastInlineSort);
      }
    },
    [setHudShown, setStickySortShown]
  );

  const handleListLayout = useCallback(
    (e: { nativeEvent: { layout: { height: number } } }) => {
      const layoutH = e.nativeEvent.layout.height;
      scrollMetricsRef.current.layoutH = layoutH;
      const { y, contentH } = scrollMetricsRef.current;
      if (
        (layoutH > 0 && contentH > 0 && contentH <= layoutH + 28) ||
        isThreadScrollAtBottom(y, layoutH, contentH, 56)
      ) {
        setHudShown(true);
      }
    },
    [setHudShown]
  );

  const handleContentSizeChange = useCallback(
    (_w: number, contentH: number) => {
      scrollMetricsRef.current.contentH = contentH;
      const layoutH = scrollMetricsRef.current.layoutH;
      if (Date.now() <= pendingScrollToBottomUntilRef.current) {
        listRef.current?.scrollToEnd({ animated: false });
        if (layoutH > 0) {
          scrollMetricsRef.current.y = Math.max(0, contentH - layoutH);
        }
        setHudShown(true);
        return;
      }
      if (layoutH > 0 && contentH > 0 && contentH <= layoutH + 28) {
        setHudShown(true);
      }
    },
    [setHudShown]
  );

  const navigateInternalLink = useCallback(
    (internal: NonNullable<ReturnType<typeof parseTiebaInternalLink>>) => {
      setSubModalFloor(null);
      if (internal.kind === 'thread') {
        router.push({
          pathname: '/thread/[tid]',
          params: {
            tid: internal.tid,
            page: internal.page ? String(internal.page) : '',
          },
        });
        return;
      }
      if (internal.kind === 'bar') {
        router.push({
          pathname: '/bar/[kw]',
          params: { kw: internal.kw },
        });
        return;
      }
      router.push({
        pathname: '/topic/[id]',
        params: { id: internal.topicId, name: internal.topicName },
      });
    },
    [router]
  );

  const handleLinkPress = useCallback(
    async (rawUrl: string) => {
      const direct = parseTiebaInternalLink(rawUrl);
      if (direct) {
        navigateInternalLink(direct);
        return;
      }

      // Resolve Baidu safecheck / Tieba redirect wrappers (e.g. jump2.bdimg.com/safecheck/index?url=...)
      if (/jump2\.bdimg\.com|tieba\.baidu\.com\/mo\/q\/checkurl|tb\.cn/i.test(rawUrl)) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const res = await fetch(rawUrl, {
            method: 'GET',
            redirect: 'follow',
            signal: controller.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' },
          });
          clearTimeout(timer);
          const resolvedFromUrl = parseTiebaInternalLink(res.url);
          if (resolvedFromUrl) {
            navigateInternalLink(resolvedFromUrl);
            return;
          }
          const html = await res.text();
          const embeddedMatch = html.match(
            /https?:\/\/(?:tieba|c\.tieba|tiebac)\.baidu\.com\/(?:p\/\d{6,14}[^"'<\s]*|f\?[^"'<\s]*kw=[^"'<\s]+)/i
          );
          if (embeddedMatch?.[0]) {
            const resolvedFromBody = parseTiebaInternalLink(embeddedMatch[0]);
            if (resolvedFromBody) {
              navigateInternalLink(resolvedFromBody);
              return;
            }
          }
        } catch {
          // Fall back cleanly to browser
        }
      }

      WebBrowser.openBrowserAsync(rawUrl).catch(() => undefined);
    },
    [navigateInternalLink]
  );

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 2200);
  }, []);

  const expandInlineSubFloor = useCallback(
    async (floor: TiebaPostFloor, nextPage = 1) => {
      const pid = floor.pid;
      setInlineSubMap((prev) => {
        const cur = prev[pid];
        return {
          ...prev,
          [pid]: {
            posts: cur?.posts || floor.subPosts,
            page: cur?.page || 0,
            totalPage: cur?.totalPage || 1,
            loading: true,
          },
        };
      });
      try {
        const res = await tiebaApi.fetchSubFloor({
          tid,
          pid,
          page: nextPage,
          session,
        });
        setInlineSubMap((prev) => {
          const prevPosts = nextPage === 1 ? [] : prev[pid]?.posts || [];
          const seen = new Set(prevPosts.map((x) => x.spid));
          const merged = [...prevPosts];
          for (const sp of res.subPosts) {
            if (!seen.has(sp.spid)) {
              seen.add(sp.spid);
              merged.push(sp);
            }
          }
          return {
            ...prev,
            [pid]: {
              posts: merged,
              page: res.currentPage,
              totalPage: res.totalPage,
              loading: false,
            },
          };
        });
      } catch (err) {
        setInlineSubMap((prev) => {
          const next = { ...prev };
          if (nextPage === 1) {
            delete next[pid];
          } else if (next[pid]) {
            next[pid] = { ...next[pid], loading: false };
          }
          return next;
        });
        showToast(err instanceof Error ? err.message : '展开楼中楼失败');
      }
    },
    [tid, session, showToast]
  );

  const collapseInlineSubFloor = useCallback((pid: string) => {
    setInlineSubMap((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
  }, []);

  const openSubFloor = async (floor: TiebaPostFloor, targetPage = 1) => {
    const isSameFloor = subModalFloor?.pid === floor.pid;
    setSubModalFloor(floor);
    if (!isSameFloor && floor.subPosts.length > 0 && targetPage === 1) {
      setSubPosts(floor.subPosts);
    }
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
      requestAnimationFrame(() => {
        subListRef.current?.scrollToOffset({ offset: 0, animated: false });
      });
    } catch {
      if (!isSameFloor) setSubPosts(floor.subPosts);
    } finally {
      setSubLoading(false);
    }
  };

  const handleToggleSave = async () => {
    const res = await toggleSavedThread({
      tid,
      title: detail?.title || params.title || `帖子 #${tid}`,
      forumName: detail?.forumName || params.kw || '',
      authorName: detail?.posts[0]?.authorName || '楼主',
      lastPostPid: detail?.posts[0]?.pid || '0',
      savedAt: Date.now(),
    });
    if (res.syncedCloud) {
      showToast(res.saved ? '已同步到贴吧云端收藏' : '已取消云端收藏');
    } else if (res.error) {
      showToast(res.saved ? '云端暂不可用，已保存到本地收藏' : '已从本地收藏移除');
    } else {
      showToast(res.saved ? '已添加到本地收藏' : '已取消收藏');
    }
  };

  const resolvedBarName = detail?.forumName || params.kw || '';

  const openUserProfile = useCallback(
    (uid: string, name?: string, avatar?: string) => {
      if (!uid || uid === '0') {
        showToast('无法查看该用户主页');
        return;
      }
      setSubModalFloor(null);
      router.push({
        pathname: '/user/[uid]',
        params: {
          uid,
          name: name || '',
          avatar: avatar || '',
        },
      });
    },
    [router, showToast]
  );

  const openFullCompose = (opts: ReplySheetTarget, initialDraft = '') => {
    setSubModalFloor(null);
    router.push({
      pathname: '/compose',
      params: {
        mode: opts.mode,
        kw: resolvedBarName,
        fid: detail?.forumId || '',
        tid,
        threadTitle: detail?.title || params.title || '',
        quotePid: opts.quotePid || '',
        replySpid: opts.replySpid || '',
        replyToAuthor: opts.replyToAuthor || '',
        quotePreview: opts.quotePreview || '',
        floor: opts.floor ? String(opts.floor) : '',
        initialDraft,
      },
    });
  };

  const openCompose = (opts: ReplySheetTarget) => {
    if (!session) {
      Alert.alert('请先登录', '回帖和回复楼中楼需要登录百度贴吧账号。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }
    setSubModalFloor(null);
    setReplySheetTarget(opts);
  };

  const blockedAuthorSet = useMemo(() => new Set(blockedAuthors), [blockedAuthors]);

  const visiblePosts = useMemo(() => {
    const raw = detail?.posts || [];
    if (blockedAuthorSet.size === 0) return raw;
    return raw
      .filter((p) => !blockedAuthorSet.has(p.authorName))
      .map((p) => ({
        ...p,
        subPosts: p.subPosts.filter((sp) => !blockedAuthorSet.has(sp.authorName)),
      }));
  }, [detail?.posts, blockedAuthorSet]);

  const visibleModalSubPosts = useMemo(() => {
    if (blockedAuthorSet.size === 0) return subPosts;
    return subPosts.filter((sp) => !blockedAuthorSet.has(sp.authorName));
  }, [subPosts, blockedAuthorSet]);

  const openFloorActionSheet = (floor: TiebaPostFloor, explicitImageUrl?: string) => {
    const text = floor.content
      .map((s) => {
        if (s.type === 'emoji') return `[${s.emojiLabel || '表情'}]`;
        if (s.type === 'image') return '';
        return s.text || '';
      })
      .join('')
      .trim();
    const firstImg = floor.content.find((s) => s.type === 'image');
    const imageUrl = explicitImageUrl || firstImg?.originUrl || firstImg?.imageUrl;
    setActionTarget({
      kind: 'floor',
      authorName: floor.authorName,
      pid: floor.pid,
      floor: floor.floor,
      text,
      imageUrl,
      isSaved: saved,
    });
  };

  const openSubPostActionSheet = (
    floor: TiebaPostFloor,
    sp: TiebaSubPost,
    explicitImageUrl?: string
  ) => {
    const text = getSubPostPlainText(sp).replace(/\[图片\]/g, '').trim();
    const firstImg = sp.content.find((s) => s.type === 'image');
    const imageUrl = explicitImageUrl || firstImg?.originUrl || firstImg?.imageUrl;
    setActionTarget({
      kind: 'subpost',
      authorName: sp.authorName,
      pid: floor.pid,
      spid: sp.spid,
      floor: floor.floor,
      text,
      imageUrl,
      isSaved: saved,
    });
  };

  useEffect(() => {
    aiFetchAbortRef.current.aborted = true;
    setAiCollectedFloors(null);
    setAiSummaryData(null);
    setAiSummaryVisible(false);
    setAiSummaryError(null);
    setAiSummaryStatus(null);
    setAiSummaryLoading(false);
    setAiReturnState(null);
    floorToPageMapRef.current.clear();
    pendingJumpFloorRef.current = null;
  }, [tid]);

  useEffect(() => {
    setAiCollectedFloors(null);
  }, [lzOnly, aiConfig.floorLimit]);

  const mapTiebaPostsToAiFloors = useCallback(
    (posts: TiebaPostFloor[], pageNum: number): AiThreadFloorInput[] => {
      const filtered =
        blockedAuthorSet.size > 0
          ? posts.filter((p) => !blockedAuthorSet.has(p.authorName))
          : posts;
      return filtered.map((fl) => {
        const textParts: string[] = [];
        const imageUrls: string[] = [];
        for (const seg of fl.content) {
          if (seg.type === 'image') {
            const u = seg.imageUrl || seg.originUrl;
            if (u) imageUrls.push(u);
          } else if (seg.type === 'emoji') {
            textParts.push(`[${seg.emojiLabel || '表情'}]`);
          } else if (seg.text) {
            textParts.push(seg.text);
          }
        }
        const subSnippet = (fl.subPosts || [])
          .filter((sp) => !blockedAuthorSet.has(sp.authorName))
          .slice(0, 3)
          .map((sp) => `[楼中楼 ${sp.authorName}: ${getSubPostPlainText(sp).slice(0, 90)}]`)
          .join(' ');
        const mainPlain = textParts.join('').trim();
        return {
          floor: fl.floor,
          floorLabel: fl.floor === 1 ? '1楼(主楼)' : fl.floor > 1 ? `${fl.floor}楼` : '热评',
          author: fl.authorName,
          isOp: fl.isLz,
          text: subSnippet ? `${mainPlain} ${subSnippet}` : mainPlain,
          imageUrls: Array.from(new Set(imageUrls)),
          page: pageNum,
        };
      });
    },
    [blockedAuthorSet]
  );

  const aiFloorsInput = useMemo<AiThreadFloorInput[]>(() => {
    if (!visiblePosts.length) return [];
    return mapTiebaPostsToAiFloors(visiblePosts, detail?.currentPage || page);
  }, [detail?.currentPage, mapTiebaPostsToAiFloors, page, visiblePosts]);

  const aiFloorsForChat = useMemo<AiThreadFloorInput[]>(() => {
    if (aiCollectedFloors && aiCollectedFloors.length > 0) return aiCollectedFloors;
    return aiFloorsInput;
  }, [aiCollectedFloors, aiFloorsInput]);

  const handleCancelAiSummary = useCallback(() => {
    aiFetchAbortRef.current.aborted = true;
    setAiSummaryLoading(false);
    setAiSummaryStatus(null);
    showToast('已取消 AI 读取');
  }, [showToast]);

  const runAiSummary = useCallback(
    async (forceRefresh = false) => {
      if (!detail || aiSummaryLoading) return;
      if (!aiRuntime.isConfigured) {
        setAiSummaryVisible(true);
        setAiSummaryError('尚未配置 AI 密钥或模型，点下方按钮前往「AI 助手设置」填入即可使用。');
        return;
      }

      const abortToken = { aborted: false };
      aiFetchAbortRef.current.aborted = true;
      aiFetchAbortRef.current = abortToken;

      setAiSummaryVisible(true);
      setAiSummaryLoading(true);
      setAiSummaryError(null);
      setAiSummaryStatus('正在准备读取帖子楼层…');

      try {
        const effectiveCap = aiConfig.floorLimit === 0 ? 500 : Math.min(500, Math.max(20, aiConfig.floorLimit));
        const threadTotalPages = Math.max(1, detail.totalPage || 1);
        const maxPagesToScan = Math.min(threadTotalPages, Math.ceil(effectiveCap / 30), 18);

        let collectedFloors: AiThreadFloorInput[];

        if (!forceRefresh && aiCollectedFloors && aiCollectedFloors.length > 0) {
          collectedFloors = aiCollectedFloors;
        } else if (maxPagesToScan <= 1 && sortMode === 'asc' && detail.currentPage === 1) {
          collectedFloors = aiFloorsInput;
        } else {
          const byFloor = new Map<number, AiThreadFloorInput>();
          let networkFetches = 0;

          for (let p = 1; p <= maxPagesToScan; p++) {
            if (abortToken.aborted) return;
            setAiSummaryStatus(
              `正在读取第 ${p}/${maxPagesToScan} 页（已收集 ${byFloor.size} 层）…`
            );

            let pageFloors: AiThreadFloorInput[] = [];
            if (sortMode === 'asc' && p === detail.currentPage) {
              pageFloors = mapTiebaPostsToAiFloors(detail.posts, p);
            } else {
              if (networkFetches > 0) {
                await new Promise((resolve) => setTimeout(resolve, 200));
                if (abortToken.aborted) return;
              }
              networkFetches += 1;
              try {
                const pageRes = await tiebaApi.fetchThreadDetail({
                  tid,
                  page: p,
                  lzOnly,
                  sortMode: 'asc',
                  session,
                });
                if (abortToken.aborted) return;
                pageFloors = mapTiebaPostsToAiFloors(pageRes.posts, p);
              } catch {
                if (byFloor.size > 0) break;
                throw new Error(`读取第 ${p} 页楼层失败，请稍后重试`);
              }
            }

            for (const fl of pageFloors) {
              if (fl.floor > 0) {
                floorToPageMapRef.current.set(fl.floor, p);
                if (!byFloor.has(fl.floor)) {
                  byFloor.set(fl.floor, fl);
                }
              }
            }
            if (byFloor.size >= effectiveCap) break;
          }

          collectedFloors = Array.from(byFloor.values())
            .sort((a, b) => a.floor - b.floor)
            .slice(0, effectiveCap);
        }

        if (abortToken.aborted) return;
        if (collectedFloors.length === 0) {
          collectedFloors = aiFloorsInput;
        }
        setAiCollectedFloors(collectedFloors);
        setAiSummaryStatus(`已收集 ${collectedFloors.length} 层，AI 正在提炼省流总结…`);

        let images = undefined;
        let imageManifestNote: string | undefined;
        if (aiConfig.autoVision && aiRuntime.supportsVision && collectedFloors[0]?.imageUrls?.length) {
          const opFloor = collectedFloors[0];
          const fetched = await fetchLabeledImagesAsBase64(
            (opFloor.imageUrls || []).slice(0, 4).map((url) => ({
              url,
              label: `${opFloor.floorLabel} (${opFloor.author})`,
            })),
            {
              referer: 'https://tieba.baidu.com/',
              maxImages: 4,
              maxBytesPerImage: 4_500_000,
              maxTotalBytes: 10_000_000,
              timeoutMs: 10000,
            }
          );
          if (fetched.images.length > 0) {
            images = fetched.images;
            imageManifestNote = `【主楼附带配图（共 ${fetched.images.length} 张）】\n${fetched.labels.map((l, i) => `图${i + 1}：${l}`).join('\n')}`;
          }
        }
        if (abortToken.aborted) return;

        const { data, includedCount } = await summarizeThreadWithAi({
          endpoint: aiRuntime,
          communityName: '百度贴吧',
          boardName: resolvedBarName ? `${resolvedBarName}吧` : undefined,
          title: detail.title || params.title || `帖子 #${tid}`,
          floors: collectedFloors,
          maxFloors: aiConfig.floorLimit,
          images,
          imageManifestNote,
        });
        if (abortToken.aborted) return;
        setAiSummaryData(data);
        setAiSummaryFloorCount(includedCount);
      } catch (err) {
        if (!abortToken.aborted) {
          setAiSummaryError(err instanceof Error ? err.message : '生成省流总结失败，请重试');
        }
      } finally {
        if (!abortToken.aborted) {
          setAiSummaryLoading(false);
          setAiSummaryStatus(null);
        }
      }
    },
    [
      aiCollectedFloors,
      aiConfig.autoVision,
      aiConfig.floorLimit,
      aiFloorsInput,
      aiRuntime,
      aiSummaryLoading,
      detail,
      lzOnly,
      mapTiebaPostsToAiFloors,
      params.title,
      resolvedBarName,
      session,
      sortMode,
      tid,
    ]
  );

  const handleToggleAiSummary = useCallback(() => {
    if (aiSummaryVisible) {
      setAiSummaryVisible(false);
      return;
    }
    if (aiSummaryData) {
      setAiSummaryVisible(true);
      return;
    }
    runAiSummary(false);
  }, [aiSummaryData, aiSummaryVisible, runAiSummary]);

  const handleCopyAiSummary = useCallback(async () => {
    if (!aiSummaryData) return;
    const lines = [
      `【AI 省流】${detail?.title || ''}`,
      aiSummaryData.conclusion,
      ...aiSummaryData.bullets.map(
        (b) => `• ${b.text}${b.floors.length ? ` (${b.floors.map((n) => `${n}楼`).join(' ')})` : ''}`
      ),
    ];
    await copyTextNative(lines.join('\n'));
    showToast('已复制 AI 省流总结');
  }, [aiSummaryData, detail?.title, showToast]);

  const handleJumpFloorFromAi = useCallback(
    (floorNum: number, source: 'chat' | 'summary' = 'summary') => {
      setAiReturnState({
        source,
        fromPage: page,
        jumpedFloor: floorNum,
      });

      const idx = visiblePosts.findIndex((p) => p.floor === floorNum);
      if (idx >= 0) {
        try {
          listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.12 });
          showToast(floorNum <= 1 ? '已定位到主楼' : `已定位到 #${floorNum}`);
        } catch {
          showToast(`${floorNum}楼 在当前页`);
        }
        return;
      }

      const totalPg = Math.max(1, detail?.totalPage || 1);
      const mappedPage = floorToPageMapRef.current.get(floorNum);
      const estimatedPage = Math.max(
        1,
        Math.min(totalPg, Math.floor(Math.max(0, floorNum - 1) / 30) + 1)
      );
      const targetPage = mappedPage ?? estimatedPage;

      if (targetPage === page && sortMode === 'asc') {
        showToast(`#${floorNum} 可能已被删除或折叠`);
        return;
      }

      pendingJumpFloorRef.current = floorNum;
      if (sortMode !== 'asc') {
        skipNextSortReloadRef.current = true;
        setSortMode('asc');
      }
      showToast(`正在跳转到第 ${targetPage} 页 #${floorNum}…`);
      loadPage(targetPage, false, false, 'asc');
    },
    [detail?.totalPage, loadPage, page, showToast, sortMode, visiblePosts]
  );

  const handleReturnToAiOrigin = useCallback(() => {
    if (!aiReturnState) return;
    const origin = aiReturnState;
    setAiReturnState(null);
    if (origin.source === 'chat') {
      setAiChatVisible(true);
    } else {
      setAiSummaryVisible(true);
      if (page !== origin.fromPage) {
        loadPage(origin.fromPage, false, false);
      } else {
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      }
    }
  }, [aiReturnState, loadPage, page]);

  const handleCopyAuthorId = useCallback(
    async (authorName: string) => {
      const clean = (authorName || '').trim();
      if (!clean) return;
      await copyTextNative(clean);
      showToast(`已复制 ID：${clean}`);
    },
    [showToast]
  );

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen
        options={{
          title: resolvedBarName ? `${resolvedBarName}吧` : '帖子详情',
          headerTitle: () => (
            <Pressable
              disabled={!resolvedBarName}
              onPress={() => {
                if (resolvedBarName) {
                  router.push({ pathname: '/bar/[kw]', params: { kw: resolvedBarName } });
                }
              }}
              hitSlop={8}
              style={styles.headerTitleBtn}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={1}
                style={[styles.headerTitleText, { color: palette.text }]}
              >
                {resolvedBarName ? `${resolvedBarName}吧` : '帖子详情'}
              </Text>
              {resolvedBarName ? (
                <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
              ) : null}
            </Pressable>
          ),
          headerRight: () => (
            <View style={styles.headerActions}>
              {aiConfig.enabled ? (
                <Pressable
                  onPress={handleToggleAiSummary}
                  hitSlop={8}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 3,
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: palette.accent,
                    backgroundColor: aiSummaryVisible ? palette.accent : palette.accentSoft,
                  }}
                >
                  <Ionicons
                    name="sparkles"
                    size={12}
                    color={aiSummaryVisible ? palette.accentText : palette.accent}
                  />
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '800',
                      color: aiSummaryVisible ? palette.accentText : palette.accent,
                    }}
                  >
                    AI
                  </Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => setPagingSheetVisible(true)} hitSlop={8}>
                <Ionicons
                  name="options-outline"
                  size={20}
                  color={pagingSheetVisible ? palette.accent : palette.text}
                />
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
        <GestureDetector gesture={combinedGesture}>
          <Animated.View
            style={[
              styles.body,
              {
                transform: [
                  { translateX: swipeOffsetAnim },
                  { translateY: verticalOffsetAnim },
                ],
              },
            ]}
          >
            <GHFlatList
              ref={listRef}
              simultaneousWith={[swipeGesture, verticalPullGesture]}
              data={visiblePosts}
              keyExtractor={(item, idx) => `${item.pid}_${idx}`}
              contentContainerStyle={styles.listContent}
              overScrollMode="never"
              bounces={false}
              scrollEventThrottle={16}
              onLayout={handleListLayout}
              onContentSizeChange={handleContentSizeChange}
              onScrollBeginDrag={() => {
                pendingScrollToBottomUntilRef.current = 0;
              }}
              onScroll={handleListScroll}
              onScrollToIndexFailed={(info) => {
                const offset = Math.max(0, info.averageItemLength * info.index);
                listRef.current?.scrollToOffset({ offset, animated: true });
                setTimeout(() => {
                  listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.12 });
                }, 180);
              }}
              ListFooterComponent={
                detail ? (
                  <View style={styles.listFooterCue}>
                    {refreshing ? (
                      <>
                        <ActivityIndicator size="small" color={palette.accent} />
                        <Text
                          {...ANDROID_SAFE_TEXT_PROPS}
                          style={[styles.listFooterText, { color: palette.accent }]}
                        >
                          正在刷新最新回复…
                        </Text>
                      </>
                    ) : page < detail.totalPage ? (
                      <>
                        <Ionicons name="chevron-up" size={14} color={palette.textMuted} />
                        <Text
                          {...ANDROID_SAFE_TEXT_PROPS}
                          style={[styles.listFooterText, { color: palette.textMuted }]}
                        >
                          继续上拉进入第 {page + 1} 页
                        </Text>
                      </>
                    ) : (
                      <>
                        <Ionicons name="refresh-outline" size={13} color={palette.textMuted} />
                        <Text
                          {...ANDROID_SAFE_TEXT_PROPS}
                          style={[styles.listFooterText, { color: palette.textMuted }]}
                        >
                          已至最末页 · 继续上拉刷新最新回复
                        </Text>
                      </>
                    )}
                  </View>
                ) : undefined
              }
              ListHeaderComponent={
                detail ? (
                  <View>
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

                      {/* Official / v1.0.6 Flat Full-Width Sort & Filter Bar below thread title */}
                      <View
                        onLayout={(e) => {
                          const topY = e.nativeEvent.layout.y;
                          if (topY > 20) inlineSortTopRef.current = topY;
                        }}
                        style={[styles.sortBar, { borderTopColor: palette.divider }]}
                      >
                        <View style={styles.filterTabGroup}>
                          <Pressable
                            onPress={() => {
                              if (lzOnly) {
                                setLzOnly(false);
                                setPage(1);
                              }
                            }}
                            hitSlop={6}
                            style={styles.filterTabBtn}
                          >
                            <Text
                              {...ANDROID_SAFE_TEXT_PROPS}
                              style={[
                                styles.filterTabText,
                                {
                                  color: !lzOnly ? palette.text : palette.textMuted,
                                  fontWeight: !lzOnly ? '800' : '500',
                                },
                              ]}
                            >
                              全部回复
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              if (!lzOnly) {
                                setLzOnly(true);
                                setPage(1);
                              }
                            }}
                            hitSlop={6}
                            style={styles.filterTabBtn}
                          >
                            <Text
                              {...ANDROID_SAFE_TEXT_PROPS}
                              style={[
                                styles.filterTabText,
                                {
                                  color: lzOnly ? palette.accent : palette.textMuted,
                                  fontWeight: lzOnly ? '800' : '500',
                                },
                              ]}
                            >
                              只看楼主
                            </Text>
                          </Pressable>
                        </View>

                        <View
                          style={[
                            styles.sortLinearPill,
                            { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
                          ]}
                        >
                          {(detail.supportsHotSort === false
                            ? SORT_OPTIONS.filter((opt) => opt.key !== 'hot')
                            : SORT_OPTIONS
                          ).map((opt) => {
                            const active = sortMode === opt.key;
                            return (
                              <Pressable
                                key={opt.key}
                                onPress={() => {
                                  if (sortMode !== opt.key) {
                                    setSortMode(opt.key);
                                    setPage(1);
                                  }
                                }}
                                style={[
                                  styles.sortLinearBtn,
                                  active
                                    ? {
                                        backgroundColor: palette.accent,
                                      }
                                    : null,
                                ]}
                              >
                                <Text
                                  {...ANDROID_SAFE_TEXT_PROPS}
                                  style={[
                                    styles.sortLinearText,
                                    {
                                      color: active ? palette.accentText : palette.textSecondary,
                                      fontWeight: active ? '800' : '600',
                                    },
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    </View>

                    {aiConfig.enabled ? (
                      <AiThreadSummaryCard
                        visible={aiSummaryVisible}
                        loading={aiSummaryLoading}
                        loadingStatus={aiSummaryStatus}
                        error={aiSummaryError}
                        data={aiSummaryData}
                        includedCount={aiSummaryFloorCount}
                        modelLabel={aiRuntime.shortLabel}
                        onClose={() => setAiSummaryVisible(false)}
                        onCancelLoading={handleCancelAiSummary}
                        onRegenerate={() => runAiSummary(true)}
                        onCopy={handleCopyAiSummary}
                        onOpenChat={() => {
                          setAiChatFocusFloor(null);
                          setAiChatVisible(true);
                        }}
                        onOpenSettings={() => router.push('/ai-settings' as any)}
                        onJumpFloor={(fl) => handleJumpFloorFromAi(fl, 'summary')}
                      />
                    ) : null}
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
                    <Pressable
                      onPress={() => openUserProfile(item.authorId, item.authorName, item.authorAvatar)}
                      onLongPress={() => handleCopyAuthorId(item.authorName)}
                      style={({ pressed }) => [
                        { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, opacity: pressed ? 0.78 : 1 },
                      ]}
                    >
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
                    </Pressable>

                    <View
                      style={[
                        styles.floorPill,
                        {
                          backgroundColor:
                            item.floor === 0 ? palette.accentSoft : palette.surfaceAlt,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: item.floor === 0 ? palette.accent : palette.textSecondary,
                        }}
                      >
                        {item.floor === 1 ? '主楼' : item.floor > 1 ? `${item.floor}楼` : '热评'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.floorBody}>
                    <SegmentContent
                      segments={item.content}
                      onImagePress={setViewerUrl}
                      onImageLongPress={(imgUrl) => openFloorActionSheet(item, imgUrl)}
                      onLinkPress={handleLinkPress}
                      onTextPress={() => {
                        const snippet = item.content
                          .filter((s) => s.type === 'text')
                          .map((s) => s.text || '')
                          .join('')
                          .slice(0, 80);
                        openCompose({
                          mode: item.floor === 1 ? 'reply' : 'subreply',
                          quotePid: item.floor === 1 ? undefined : item.pid,
                          replyToAuthor: item.authorName,
                          quotePreview:
                            snippet || (item.floor === 1 ? detail?.title || '主楼' : `${item.floor || ''}楼回复`),
                          floor: item.floor,
                        });
                      }}
                      onTextLongPress={() => openFloorActionSheet(item)}
                    />
                  </View>

                  {/* Tree-Nested Floor-in-Floor Replies (First 4 inline, long-text auto-folded, in-place expand after 4) */}
                  {item.subPostCount > 0 ? (() => {
                    const inlineState = inlineSubMap[item.pid];
                    const isInlineExpanded = Boolean(inlineState && inlineState.page > 0);
                    const rawDisplayedSubs = inlineState
                      ? inlineState.posts
                      : item.subPosts.slice(0, 4);
                    const displayedSubs =
                      blockedAuthorSet.size > 0
                        ? rawDisplayedSubs.filter((sp) => !blockedAuthorSet.has(sp.authorName))
                        : rawDisplayedSubs;
                    const remainingCount = Math.max(0, item.subPostCount - displayedSubs.length);
                    const hasMorePages =
                      Boolean(inlineState && inlineState.page < inlineState.totalPage) ||
                      remainingCount > 0;

                    return (
                      <View
                        style={[
                          styles.nestedSubWrap,
                          { borderLeftColor: palette.divider },
                        ]}
                      >
                        {displayedSubs.map((sp) => {
                          const isLong = isLongSubPost(sp);
                          const isTextExpanded = Boolean(expandedLongSubMap[sp.spid]);
                          const isSubLz = Boolean(
                            detail?.lzAuthorId && sp.authorId === detail.lzAuthorId
                          );
                          const plainFull = getSubPostPlainText(sp);
                          const plainSnippet = plainFull.slice(0, 80);
                          const replyToThisSub = () =>
                            openCompose({
                              mode: 'subreply',
                              quotePid: item.pid,
                              replySpid: sp.spid,
                              replyToAuthor: sp.authorName,
                              quotePreview: plainSnippet || `${sp.authorName}的回复`,
                            });
                          const openSubActions = () => openSubPostActionSheet(item, sp);

                          return (
                            <Pressable
                              key={sp.spid}
                              onPress={replyToThisSub}
                              onLongPress={openSubActions}
                              style={({ pressed }) => [
                                styles.nestedSubRow,
                                pressed
                                  ? { backgroundColor: palette.surfaceAlt, borderRadius: 10 }
                                  : null,
                              ]}
                            >
                              <Pressable
                                onPress={(e) => {
                                  e.stopPropagation();
                                  openUserProfile(sp.authorId, sp.authorName, sp.authorAvatar);
                                }}
                                hitSlop={4}
                              >
                                {sp.authorAvatar ? (
                                  <ExpoImage
                                    source={{ uri: sp.authorAvatar }}
                                    style={styles.nestedSubAvatar}
                                    contentFit="cover"
                                  />
                                ) : (
                                  <View
                                    style={[
                                      styles.nestedSubAvatarFallback,
                                      { backgroundColor: palette.surfaceAlt },
                                    ]}
                                  >
                                    <Text
                                      style={{
                                        fontSize: 10,
                                        fontWeight: '700',
                                        color: palette.textSecondary,
                                      }}
                                    >
                                      {sp.authorName.slice(0, 1)}
                                    </Text>
                                  </View>
                                )}
                              </Pressable>

                              <View style={styles.nestedSubBody}>
                                <View style={styles.nestedSubHeader}>
                                  <Pressable
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      openUserProfile(sp.authorId, sp.authorName, sp.authorAvatar);
                                    }}
                                    hitSlop={4}
                                    style={{ flexShrink: 1 }}
                                  >
                                    <Text
                                      {...ANDROID_SAFE_TEXT_PROPS}
                                      style={[styles.nestedSubAuthor, { color: palette.textSecondary }]}
                                      numberOfLines={1}
                                    >
                                      {sp.authorName}
                                    </Text>
                                  </Pressable>
                                  {isSubLz ? (
                                    <View style={[styles.subLzBadge, { backgroundColor: palette.accent }]}>
                                      <Text style={styles.subLzBadgeText}>楼主</Text>
                                    </View>
                                  ) : null}
                                  {sp.authorLevel ? (
                                    <View style={[styles.subLvBadge, { backgroundColor: palette.cyanSoft }]}>
                                      <Text style={{ fontSize: 9, fontWeight: '700', color: palette.cyan }}>
                                        Lv.{sp.authorLevel}
                                      </Text>
                                    </View>
                                  ) : null}
                                </View>

                                {isLong && !isTextExpanded ? (
                                  <View>
                                    <Text
                                      {...ANDROID_SAFE_TEXT_PROPS}
                                      numberOfLines={4}
                                      style={[styles.subPostText, { color: palette.text }]}
                                    >
                                      {plainFull}
                                    </Text>
                                    <Pressable
                                      onPress={() =>
                                        setExpandedLongSubMap((prev) => ({
                                          ...prev,
                                          [sp.spid]: true,
                                        }))
                                      }
                                      hitSlop={6}
                                      style={{ alignSelf: 'flex-start', marginTop: 2 }}
                                    >
                                      <Text style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}>
                                        展开全文
                                      </Text>
                                    </Pressable>
                                  </View>
                                ) : (
                                  <View>
                                    <SegmentContent
                                      segments={sp.content}
                                      onImagePress={setViewerUrl}
                                      onImageLongPress={(imgUrl) =>
                                        openSubPostActionSheet(item, sp, imgUrl)
                                      }
                                      onLinkPress={handleLinkPress}
                                      onTextPress={replyToThisSub}
                                      onTextLongPress={openSubActions}
                                      compact
                                    />
                                    {isLong && isTextExpanded ? (
                                      <Pressable
                                        onPress={() =>
                                          setExpandedLongSubMap((prev) => ({
                                            ...prev,
                                            [sp.spid]: false,
                                          }))
                                        }
                                        hitSlop={6}
                                        style={{ alignSelf: 'flex-start', marginTop: 2 }}
                                      >
                                        <Text style={{ fontSize: 11.5, fontWeight: '600', color: palette.textMuted }}>
                                          收起全文
                                        </Text>
                                      </Pressable>
                                    ) : null}
                                  </View>
                                )}

                                <View style={styles.nestedSubMetaRow}>
                                  <Text style={{ fontSize: 11, color: palette.textMuted }}>
                                    {formatTiebaTime(sp.time)}
                                  </Text>
                                  <Pressable onPress={replyToThisSub} hitSlop={8}>
                                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.textSecondary }}>
                                      回复
                                    </Text>
                                  </Pressable>
                                </View>
                              </View>
                            </Pressable>
                          );
                        })}

                        {/* Expand / Collapse Controls ONLY when total sub-posts > 4 (or more unshown) */}
                        {inlineState?.loading ? (
                          <View style={styles.nestedExpandRow}>
                            <ActivityIndicator size="small" color={palette.accent} />
                            <Text style={{ fontSize: 12, color: palette.textMuted }}>正在展开回复…</Text>
                          </View>
                        ) : !isInlineExpanded && item.subPostCount > 4 && remainingCount > 0 ? (
                          <Pressable
                            onPress={() => expandInlineSubFloor(item, 1)}
                            hitSlop={6}
                            style={styles.nestedExpandRow}
                          >
                            <Text
                              {...ANDROID_SAFE_TEXT_PROPS}
                              style={[styles.nestedExpandText, { color: palette.accent }]}
                            >
                              展开 {remainingCount} 条回复
                            </Text>
                            <Ionicons name="chevron-down" size={14} color={palette.accent} />
                          </Pressable>
                        ) : isInlineExpanded ? (
                          <View style={styles.nestedExpandedActions}>
                            {hasMorePages ? (
                              <Pressable
                                onPress={() =>
                                  expandInlineSubFloor(item, (inlineState?.page || 1) + 1)
                                }
                                hitSlop={6}
                                style={styles.nestedExpandRow}
                              >
                                <Text
                                  {...ANDROID_SAFE_TEXT_PROPS}
                                  style={[styles.nestedExpandText, { color: palette.accent }]}
                                >
                                  展开更多回复{remainingCount > 0 ? ` (剩 ${remainingCount} 条)` : ''}
                                </Text>
                                <Ionicons name="chevron-down" size={14} color={palette.accent} />
                              </Pressable>
                            ) : null}
                            {item.subPostCount > 15 ? (
                              <Pressable
                                onPress={() => openSubFloor(item, 1)}
                                hitSlop={6}
                                style={styles.nestedExpandRow}
                              >
                                <Text style={{ fontSize: 12, fontWeight: '600', color: palette.textSecondary }}>
                                  全部楼中楼
                                </Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              onPress={() => collapseInlineSubFloor(item.pid)}
                              hitSlop={6}
                              style={styles.nestedExpandRow}
                            >
                              <Text style={{ fontSize: 12, fontWeight: '600', color: palette.textMuted }}>
                                收起
                              </Text>
                              <Ionicons name="chevron-up" size={13} color={palette.textMuted} />
                            </Pressable>
                          </View>
                        ) : null}
                      </View>
                    );
                  })() : null}

                  {/* Floor Bottom Action Row */}
                  <View style={styles.floorActionRow}>
                    <Pressable
                      onPress={() => {
                        const snippet = item.content
                          .filter((s) => s.type === 'text')
                          .map((s) => s.text || '')
                          .join('')
                          .slice(0, 80);
                        openCompose({
                          mode: 'subreply',
                          quotePid: item.pid,
                          replyToAuthor: item.authorName,
                          quotePreview:
                            snippet ||
                            (item.floor === 1
                              ? detail?.title || '主楼'
                              : item.floor > 1
                                ? `${item.floor}楼回复`
                                : '热评回复'),
                          floor: item.floor,
                        });
                      }}
                      style={[styles.floorReplyBtn, { backgroundColor: palette.accentSoft }]}
                    >
                      <Ionicons name="chatbubble-ellipses-outline" size={13} color={palette.accent} />
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accent }}>
                        回复 {item.floor === 1 ? '楼主' : item.floor > 1 ? `${item.floor}楼` : '热评'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}
            />
          </Animated.View>
        </GestureDetector>
      )}

      {/* Subtle Floating Toast */}
      {toastMsg && !verticalHint ? (
        <View
          pointerEvents="none"
          style={[styles.toastWrap, { bottom: Math.max(72, insets.bottom + 66) }]}
        >
          <View
            style={[
              styles.toastPill,
              { backgroundColor: palette.modalBg, borderColor: palette.glassBorder },
            ]}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.text }}>{toastMsg}</Text>
          </View>
        </View>
      ) : null}

      {/* Official-Style Full-Width Auto-Hiding Sticky Top Sort Bar (Only appears after scrolling past header, synced with bottom HUD!) */}
      {detail ? (
        <Animated.View
          pointerEvents={stickySortVisible ? 'box-none' : 'none'}
          style={[
            styles.topStickyWrap,
            {
              backgroundColor: palette.surface,
              borderBottomColor: palette.divider,
              opacity: stickySortAnim,
              transform: [
                {
                  translateY: stickySortAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-46, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={styles.topStickyInner}>
            <View style={styles.filterTabGroup}>
              <Pressable
                onPress={() => {
                  if (lzOnly) {
                    setLzOnly(false);
                    setPage(1);
                  }
                }}
                hitSlop={6}
                style={styles.filterTabBtn}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[
                    styles.filterTabText,
                    {
                      color: !lzOnly ? palette.text : palette.textMuted,
                      fontWeight: !lzOnly ? '800' : '500',
                    },
                  ]}
                >
                  全部回复
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  if (!lzOnly) {
                    setLzOnly(true);
                    setPage(1);
                  }
                }}
                hitSlop={6}
                style={styles.filterTabBtn}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[
                    styles.filterTabText,
                    {
                      color: lzOnly ? palette.accent : palette.textMuted,
                      fontWeight: lzOnly ? '800' : '500',
                    },
                  ]}
                >
                  只看楼主
                </Text>
              </Pressable>
            </View>

            <View
              style={[
                styles.sortLinearPill,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
              ]}
            >
              {(detail.supportsHotSort === false
                ? SORT_OPTIONS.filter((opt) => opt.key !== 'hot')
                : SORT_OPTIONS
              ).map((opt) => {
                const active = sortMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      if (sortMode !== opt.key) {
                        setSortMode(opt.key);
                        setPage(1);
                      }
                    }}
                    style={[
                      styles.sortLinearBtn,
                      active
                        ? {
                            backgroundColor: palette.accent,
                          }
                        : null,
                    ]}
                  >
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[
                        styles.sortLinearText,
                        {
                          color: active ? palette.accentText : palette.textSecondary,
                          fontWeight: active ? '800' : '600',
                        },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Animated.View>
      ) : null}

      {/* Auto-Hiding Floating Bottom Liquid Glass Pager + Native Reply + In-App Web */}
      {detail ? (
        <Animated.View
          pointerEvents={hudVisible ? 'box-none' : 'none'}
          style={[
            styles.bottomHudWrap,
            {
              bottom: Math.max(12, insets.bottom + 8),
              opacity: hudAnim,
              transform: [
                {
                  translateY: hudAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [34, 0],
                  }),
                },
                {
                  scale: hudAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.95, 1],
                  }),
                },
              ],
            },
          ]}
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
              onPress={() => openCompose({ mode: 'reply' })}
              style={[styles.nativeReplyBtn, { backgroundColor: palette.accent }]}
            >
              <Ionicons name="create-outline" size={14} color={palette.accentText} />
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{ fontSize: 12, fontWeight: '700', color: palette.accentText }}
              >
                回帖
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const shareUrl = `https://tieba.baidu.com/p/${tid}`;
                const shareTitle = (detail.title || params.title || `贴吧帖子 #${tid}`).trim();
                Share.share({
                  title: shareTitle,
                  message: `${shareTitle}\n${shareUrl}`,
                  url: shareUrl,
                }).catch(() => undefined);
              }}
              onLongPress={() =>
                router.push({
                  pathname: '/web-view',
                  params: {
                    url: `https://tieba.baidu.com/p/${tid}`,
                    title: detail.title || '贴吧原帖',
                  },
                })
              }
              style={styles.webReplyBtn}
            >
              <Ionicons name="share-social-outline" size={16} color={palette.textSecondary} />
            </Pressable>
          </View>
        </Animated.View>
      ) : null}

      {/* Vertical Pull-to-Page / Last-Page Refresh Feedback Pill */}
      {verticalHint ? (
        <View
          pointerEvents="none"
          style={[
            styles.verticalHintOverlay,
            verticalHint.edge === 'top'
              ? { top: 14 }
              : { bottom: Math.max(72, insets.bottom + 66) },
          ]}
        >
          <View
            style={[
              styles.verticalHintPill,
              getCardShadow(palette, 'glass'),
              {
                backgroundColor: verticalHint.ready ? palette.accent : palette.glassStrongBg,
                borderColor: verticalHint.ready ? palette.accent : palette.glassBorder,
              },
            ]}
          >
            <Ionicons
              name={
                verticalHint.mode === 'first_boundary'
                  ? 'ban-outline'
                  : verticalHint.mode === 'refresh'
                    ? 'refresh-circle-outline'
                    : verticalHint.mode === 'next'
                      ? 'arrow-up-circle-outline'
                      : 'arrow-down-circle-outline'
              }
              size={16}
              color={verticalHint.ready ? palette.accentText : palette.textSecondary}
            />
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{
                fontSize: 12.5,
                fontWeight: '700',
                color: verticalHint.ready ? palette.accentText : palette.text,
              }}
            >
              {verticalHint.mode === 'first_boundary'
                ? '已是第一页'
                : verticalHint.mode === 'refresh'
                  ? verticalHint.ready
                    ? '松手刷新最新回复'
                    : '继续上拉刷新最新回复'
                  : verticalHint.mode === 'next'
                    ? verticalHint.ready
                      ? `松手进入第 ${verticalHint.targetPage} 页`
                      : `继续上拉进入第 ${verticalHint.targetPage} 页`
                    : verticalHint.ready
                      ? `松手返回第 ${verticalHint.targetPage} 页`
                      : `继续下拉返回第 ${verticalHint.targetPage} 页`}
            </Text>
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

      {/* Full Sub-Floor Modal — Tall 82% Bottom Sheet, Always-Mounted FlatList (Zero Scroll Lock) */}
      <Modal
        visible={Boolean(subModalFloor)}
        transparent
        animationType="slide"
        onRequestClose={() => setSubModalFloor(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalDimBackdrop}
            onPress={() => setSubModalFloor(null)}
          />
          <View style={styles.modalSheet}>
            <GlassSurface
              variant="floating"
              opaque
              noSheen
              borderRadius={24}
              style={styles.modalGlassShell}
              contentStyle={[
                styles.modalInner,
                { paddingBottom: Math.max(14, insets.bottom + 8) },
              ]}
            >
              <View style={styles.modalHandleWrap}>
                <View style={[styles.modalHandle, { backgroundColor: palette.divider }]} />
              </View>

              <View style={styles.modalHeader}>
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ fontSize: 15.5, fontWeight: '700', color: palette.text, flex: 1 }}
                  numberOfLines={1}
                >
                  {subModalFloor?.floor}楼 · 楼中楼 ({subModalFloor?.subPostCount || 0})
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {subModalFloor ? (
                    <Pressable
                      onPress={() =>
                        openCompose({
                          mode: 'subreply',
                          quotePid: subModalFloor.pid,
                          replyToAuthor: subModalFloor.authorName,
                          floor: subModalFloor.floor,
                        })
                      }
                      style={[styles.subModalReplyPill, { backgroundColor: palette.accentSoft }]}
                    >
                      <Ionicons name="create-outline" size={13} color={palette.accent} />
                      <Text style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}>
                        回复
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable onPress={() => setSubModalFloor(null)} hitSlop={8}>
                    <Ionicons name="close" size={22} color={palette.textSecondary} />
                  </Pressable>
                </View>
              </View>

              <View style={styles.subListWrap}>
                <FlatList
                  ref={subListRef}
                  data={visibleModalSubPosts}
                  keyExtractor={(sp, idx) => `${sp.spid || idx}_${subPage}`}
                  nestedScrollEnabled
                  overScrollMode="always"
                  showsVerticalScrollIndicator
                  contentContainerStyle={styles.subListContent}
                  renderItem={({ item: sp }) => {
                    const triggerSubReply = () => {
                      if (!subModalFloor) return;
                      const preview = sp.content
                        .filter((s) => s.type === 'text')
                        .map((s) => s.text || '')
                        .join('')
                        .slice(0, 70);
                      openCompose({
                        mode: 'subreply',
                        quotePid: subModalFloor.pid,
                        replySpid: sp.spid,
                        replyToAuthor: sp.authorName,
                        quotePreview: preview,
                        floor: subModalFloor.floor,
                      });
                    };

                    return (
                      <Pressable
                        onPress={triggerSubReply}
                        onLongPress={() => {
                          if (subModalFloor) openSubPostActionSheet(subModalFloor, sp);
                        }}
                        style={({ pressed }) => [
                          styles.modalSubRow,
                          {
                            borderBottomColor: palette.divider,
                            backgroundColor: pressed ? palette.surfaceAlt : 'transparent',
                          },
                        ]}
                      >
                        <View style={styles.modalSubAuthorRow}>
                          <Pressable
                            onPress={(e) => {
                              e.stopPropagation();
                              openUserProfile(sp.authorId, sp.authorName, sp.authorAvatar);
                            }}
                            onLongPress={(e) => {
                              e.stopPropagation();
                              handleCopyAuthorId(sp.authorName);
                            }}
                            hitSlop={6}
                            style={styles.modalSubAuthorLeft}
                          >
                            <Text
                              {...ANDROID_SAFE_TEXT_PROPS}
                              style={{ fontSize: 13, fontWeight: '700', color: palette.accent }}
                              numberOfLines={1}
                            >
                              {sp.authorName}
                            </Text>
                            {sp.authorLevel ? (
                              <View style={[styles.subLvBadge, { backgroundColor: palette.cyanSoft }]}>
                                <Text style={{ fontSize: 9.5, fontWeight: '700', color: palette.cyan }}>
                                  Lv.{sp.authorLevel}
                                </Text>
                              </View>
                            ) : null}
                          </Pressable>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Text style={{ fontSize: 11, color: palette.textMuted }}>
                              {formatTiebaTime(sp.time)}
                            </Text>
                            <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accent }}>
                              回复
                            </Text>
                          </View>
                        </View>
                        <SegmentContent
                          segments={sp.content}
                          onImagePress={setViewerUrl}
                          onImageLongPress={(imgUrl) => {
                            if (subModalFloor) openSubPostActionSheet(subModalFloor, sp, imgUrl);
                          }}
                          onLinkPress={handleLinkPress}
                          onTextPress={triggerSubReply}
                          onTextLongPress={() => {
                            if (subModalFloor) openSubPostActionSheet(subModalFloor, sp);
                          }}
                          compact
                        />
                      </Pressable>
                    );
                  }}
                  ListEmptyComponent={
                    !subLoading ? (
                      <View style={{ paddingVertical: 32, alignItems: 'center' }}>
                        <Text style={{ color: palette.textMuted, fontSize: 13 }}>
                          暂无楼中楼回复
                        </Text>
                      </View>
                    ) : undefined
                  }
                />

                {subLoading ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.subLoadingOverlay,
                      { backgroundColor: palette.isDark ? 'rgba(12,16,24,0.45)' : 'rgba(255,255,255,0.55)' },
                    ]}
                  >
                    <ActivityIndicator size="small" color={palette.accent} />
                  </View>
                ) : null}
              </View>

              {subTotalPage > 1 && subModalFloor ? (
                <View style={[styles.subPagerRow, { borderTopColor: palette.divider }]}>
                  <Pressable
                    disabled={subPage <= 1 || subLoading}
                    onPress={() => openSubFloor(subModalFloor, subPage - 1)}
                    style={[
                      styles.subPageBtn,
                      {
                        opacity: subPage <= 1 || subLoading ? 0.35 : 1,
                        borderColor: palette.glassBorder,
                        backgroundColor: palette.surfaceAlt,
                      },
                    ]}
                  >
                    <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '600' }}>
                      上一页
                    </Text>
                  </Pressable>
                  <Text style={{ color: palette.textSecondary, fontSize: 12.5, fontWeight: '700' }}>
                    {subPage} / {subTotalPage}
                  </Text>
                  <Pressable
                    disabled={subPage >= subTotalPage || subLoading}
                    onPress={() => openSubFloor(subModalFloor, subPage + 1)}
                    style={[
                      styles.subPageBtn,
                      {
                        opacity: subPage >= subTotalPage || subLoading ? 0.35 : 1,
                        borderColor: palette.glassBorder,
                        backgroundColor: palette.surfaceAlt,
                      },
                    ]}
                  >
                    <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '600' }}>
                      下一页
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </GlassSurface>
          </View>
        </View>
      </Modal>

      <PageDialModal
        visible={dialVisible}
        currentPage={page}
        totalPages={detail?.totalPage || 1}
        onSelectPage={goPage}
        onClose={() => setDialVisible(false)}
      />

      <ImageViewerModal url={viewerUrl} onClose={() => setViewerUrl(null)} />

      {aiConfig.enabled && aiReturnState && !aiChatVisible ? (
        <View
          pointerEvents="box-none"
          style={[styles.aiReturnPillWrap, { bottom: Math.max(82, insets.bottom + 76) }]}
        >
          <View
            style={[
              styles.aiReturnPill,
              getCardShadow(palette, 'glass'),
              {
                backgroundColor: palette.glassStrongBg,
                borderColor: palette.accent,
              },
            ]}
          >
            <Pressable
              onPress={handleReturnToAiOrigin}
              style={({ pressed }) => [styles.aiReturnMainBtn, { opacity: pressed ? 0.72 : 1 }]}
            >
              <Ionicons name="return-up-back" size={15} color={palette.accent} />
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.aiReturnText, { color: palette.accent }]}>
                {aiReturnState.source === 'chat' ? '返回 AI 追问' : '返回 AI 总结'}
              </Text>
            </Pressable>
            <View style={[styles.aiReturnSep, { backgroundColor: palette.divider }]} />
            <Pressable
              onPress={() => setAiReturnState(null)}
              hitSlop={8}
              style={styles.aiReturnCloseBtn}
            >
              <Ionicons name="close" size={14} color={palette.textMuted} />
            </Pressable>
          </View>
        </View>
      ) : null}

      {aiConfig.enabled ? (
        <AiThreadChatModal
          visible={aiChatVisible}
          threadKey={String(tid)}
          threadTitle={detail?.title || params.title || `帖子 #${tid}`}
          boardName={resolvedBarName}
          floors={aiFloorsForChat}
          focusFloor={aiChatFocusFloor}
          suggestedQuestions={aiSummaryData?.suggestedQuestions}
          onJumpFloor={(fl) => handleJumpFloorFromAi(fl, 'chat')}
          onClose={() => setAiChatVisible(false)}
          onOpenSettings={() => router.push('/ai-settings' as any)}
        />
      ) : null}

      <ReplySheetModal
        visible={Boolean(replySheetTarget)}
        target={replySheetTarget}
        kw={resolvedBarName}
        fid={detail?.forumId || ''}
        tid={tid}
        threadTitle={detail?.title || params.title || ''}
        onClose={() => setReplySheetTarget(null)}
        onSuccess={(msg) => {
          showToast(msg);
          loadPage(page, true);
        }}
        onExpandFullCompose={(draft) => {
          if (replySheetTarget) openFullCompose(replySheetTarget, draft);
        }}
        onOpenWebFallback={() => {
          router.push({
            pathname: '/web-view',
            params: {
              url: `https://tieba.baidu.com/p/${tid}`,
              title: detail?.title || '贴吧原帖',
              hint: '草稿已自动复制到剪贴板，在下方网页粘贴即可过百度验证发送',
            },
          });
        }}
      />

      <FloorActionSheetModal
        target={actionTarget}
        onClose={() => setActionTarget(null)}
        onAddSticker={async (imgUrl) => {
          try {
            const res = await addFavoriteSticker(imgUrl);
            showToast(res.duplicate ? '已在 ❤️ 收藏表情库中' : '已添加到 ❤️ 收藏表情库');
          } catch (err) {
            showToast(err instanceof Error ? err.message : '添加表情失败');
          }
        }}
        onSaveImage={async (imgUrl) => {
          try {
            await saveImageToGalleryNative(imgUrl);
            showToast('已保存到系统相册 (TiebaLiquid)');
          } catch (err) {
            showToast(err instanceof Error ? err.message : '保存图片失败');
          }
        }}
        onCopyText={async (text) => {
          if (!text) {
            showToast('该楼层暂无可复制文字');
            return;
          }
          const ok = await copyTextNative(text);
          if (ok) showToast('已复制该楼层文字');
        }}
        onReply={(t) => {
          openCompose({
            mode: t.kind === 'floor' && t.floor === 1 ? 'reply' : 'subreply',
            quotePid: t.kind === 'floor' && t.floor === 1 ? undefined : t.pid,
            replySpid: t.spid,
            replyToAuthor: t.authorName,
            quotePreview: t.text.slice(0, 80) || (t.imageUrl ? '[图片]' : `${t.authorName}的回复`),
            floor: t.floor,
          });
        }}
        onShare={(t) => {
          const shareUrl = `https://tieba.baidu.com/p/${tid}`;
          const bodySnippet = t.text ? t.text.slice(0, 120) : '【图片】';
          Share.share({
            title: detail?.title || '贴吧回复',
            message: `${t.authorName}：${bodySnippet}\n来自《${detail?.title || '贴吧帖子'}》\n${shareUrl}`,
            url: shareUrl,
          }).catch(() => undefined);
        }}
        onToggleSave={handleToggleSave}
        onReport={(t) => {
          router.push({
            pathname: '/web-view',
            params: {
              url: buildTiebaReportUrl({
                tid,
                pid: t.pid,
                spid: t.spid,
                fid: detail?.forumId,
              }),
              title: `举报 · ${t.authorName}`,
              hint: '已自动携带登录态，请选择官方违规类型后提交举报',
            },
          });
        }}
        onBlockAuthor={(t) => {
          Alert.alert(
            `拉黑 ${t.authorName}？`,
            '拉黑后将立即隐藏 TA 在本帖的所有楼层/楼中楼以及推荐列表里的发言，随时可在「我的 → 纯净屏蔽管理」解除。',
            [
              { text: '取消', style: 'cancel' },
              {
                text: '确认拉黑',
                style: 'destructive',
                onPress: async () => {
                  await addBlockedAuthor(t.authorName, tid, detail?.forumId);
                  showToast(`已拉黑「${t.authorName}」并隐藏其发言`);
                },
              },
            ]
          );
        }}
      />
      {/* In-Thread Paging Gesture Settings Sheet */}
      <Modal
        visible={pagingSheetVisible}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setPagingSheetVisible(false)}
      >
        <Pressable
          style={styles.pagingBackdrop}
          onPress={() => setPagingSheetVisible(false)}
        >
          <Pressable
            onPress={() => undefined}
            style={[styles.pagingSheetHost, { paddingBottom: Math.max(16, insets.bottom + 10) }]}
          >
            <GlassSurface variant="floating" borderRadius={24} contentStyle={styles.pagingSheetInner}>
              <View style={styles.pagingHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 }}>
                  <View style={[styles.pagingIconBadge, { backgroundColor: palette.accentSoft }]}>
                    <Ionicons name="swap-vertical-outline" size={16} color={palette.accent} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.pagingTitle, { color: palette.text }]}>
                      翻页手势设置
                    </Text>
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={{ fontSize: 11.5, color: palette.textMuted }}>
                      下拉返回上一页时的默认落点
                    </Text>
                  </View>
                </View>
                <Pressable onPress={() => setPagingSheetVisible(false)} hitSlop={10}>
                  <Ionicons name="close" size={20} color={palette.textSecondary} />
                </Pressable>
              </View>

              <View style={styles.pagingBtnRow}>
                {(
                  [
                    { key: 'bottom', label: '上一页底部（连贯阅读）' },
                    { key: 'top', label: '上一页顶部（从头浏览）' },
                  ] as const
                ).map((opt) => {
                  const active = prevPageLanding === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => setPrevPageLanding(opt.key).catch(() => undefined)}
                      style={[
                        styles.pagingChip,
                        {
                          backgroundColor: active ? palette.accent : palette.surfaceAlt,
                          borderColor: active ? palette.accent : palette.glassBorder,
                        },
                      ]}
                    >
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={{
                          fontSize: 12.5,
                          fontWeight: '700',
                          color: active ? palette.accentText : palette.textSecondary,
                        }}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text {...ANDROID_SAFE_TEXT_PROPS} style={{ fontSize: 11.5, color: palette.textMuted, lineHeight: 17 }}>
                非末页触底上拉翻下一页 · 最末页触底上拉刷新最新回复 · 第 2 页及以上触顶下拉回上一页
              </Text>
            </GlassSurface>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerTitleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    maxWidth: 165,
  },
  headerTitleText: {
    fontSize: 17,
    fontWeight: '700',
    flexShrink: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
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
  compactImgWrap: {
    alignSelf: 'flex-start',
    borderRadius: 10,
    marginTop: 4,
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
    flexWrap: 'wrap',
  },
  subAuthorInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginRight: 2,
  },
  subLvBadge: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 5,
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
  sortBar: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  filterTabGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  filterTabBtn: {
    paddingVertical: 4,
  },
  filterTabText: {
    fontSize: 13.5,
  },
  sortLinearPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 2.5,
    gap: 2,
  },
  sortLinearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 11,
  },
  sortLinearText: {
    fontSize: 12,
  },
  nestedSubWrap: {
    marginLeft: 24,
    paddingLeft: 10,
    borderLeftWidth: 1.5,
    gap: 10,
    marginTop: 2,
  },
  nestedSubRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  nestedSubAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    marginTop: 2,
  },
  nestedSubAvatarFallback: {
    width: 22,
    height: 22,
    borderRadius: 11,
    marginTop: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nestedSubBody: {
    flex: 1,
    gap: 3,
  },
  nestedSubHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  nestedSubAuthor: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  subLzBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  subLzBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
  },
  nestedSubMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 1,
  },
  nestedExpandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
  },
  nestedExpandText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  nestedExpandedActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 14,
  },
  floorActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 2,
  },
  floorReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 12,
  },
  toastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 30,
  },
  toastPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
  },
  topStickyWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topStickyInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 9,
    gap: 8,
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
  nativeReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  webReplyBtn: {
    width: 32,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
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
  verticalHintOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 26,
  },
  verticalHintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1.2,
  },
  listFooterCue: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 12,
    paddingBottom: 8,
  },
  listFooterText: {
    fontSize: 12,
    fontWeight: '600',
  },
  pagingBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 16, 30, 0.24)',
    justifyContent: 'flex-end',
  },
  pagingSheetHost: {
    paddingHorizontal: 14,
  },
  pagingSheetInner: {
    paddingHorizontal: 16,
    paddingTop: 15,
    paddingBottom: 14,
    gap: 12,
  },
  pagingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pagingIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagingTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  pagingBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pagingChip: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalDimBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(8, 16, 30, 0.48)',
  },
  modalSheet: {
    width: '100%',
    height: '82%',
    paddingHorizontal: 8,
    paddingBottom: 6,
  },
  modalGlassShell: {
    flex: 1,
  },
  modalInner: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 10,
  },
  modalHandleWrap: {
    alignItems: 'center',
    paddingBottom: 2,
  },
  modalHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  subModalReplyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  subListWrap: {
    flex: 1,
    position: 'relative',
  },
  subListContent: {
    gap: 10,
    paddingBottom: 12,
  },
  subLoadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  modalSubRow: {
    paddingHorizontal: 6,
    paddingTop: 6,
    paddingBottom: 10,
    borderRadius: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalSubAuthorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
    gap: 8,
  },
  modalSubAuthorLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  subPagerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  subPageBtn: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: 1,
  },
  aiReturnPillWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 35,
  },
  aiReturnPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
  },
  aiReturnMainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 14,
    paddingRight: 10,
    paddingVertical: 8,
  },
  aiReturnText: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  aiReturnSep: {
    width: StyleSheet.hairlineWidth,
    height: 16,
  },
  aiReturnCloseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
});
