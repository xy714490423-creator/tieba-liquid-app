import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  FlatList,
  Modal,
  PermissionsAndroid,
  Platform,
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
  resolveRedirectUrlNative,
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
  type ReplyPendingImage,
  type ReplySheetTarget,
} from '@/components/ReplySheetModal';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow, type TiebaPalette } from '@/constants/tiebaTheme';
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
  extractTiebaShortRedirectUrl,
  formatTiebaTime,
  isSafeHttpUrl,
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

type TiebaSortMode = 'hot' | 'asc' | 'desc';

const FLOORS_PER_PAGE = 25;
const MAX_SCROLL_TO_INDEX_RETRIES = 3;
const EMPTY_LONG_SUB_MAP: Record<string, boolean> = {};

async function ensureLegacyGalleryWritePermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const apiLevel =
    typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version);
  if (!Number.isFinite(apiLevel) || apiLevel >= 29) return true;
  try {
    const already = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE
    );
    if (already) return true;
    const res = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
      {
        title: '需要存储权限',
        message: 'Android 9 及以下设备保存图片到相册需要写入存储权限。',
        buttonPositive: '允许',
        buttonNegative: '拒绝',
      }
    );
    return res === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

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
  exhausted?: boolean;
}

function safeDecodeParam(raw?: string | string[]): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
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

function sleepAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const SegmentContent = React.memo(function SegmentContent({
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
});

interface ThreadFloorCardProps {
  item: TiebaPostFloor;
  palette: TiebaPalette;
  threadTitle: string;
  lzAuthorId: string;
  blockedAuthorSet: Set<string>;
  inlineState?: InlineSubFloorState;
  expandedLongSubMap: Record<string, boolean>;
  onOpenUserProfile: (uid: string, name?: string, avatar?: string) => void;
  onCopyAuthorId: (authorName: string) => void;
  onImagePress: (url: string) => void;
  onLinkPress: (url: string) => void;
  onOpenCompose: (opts: ReplySheetTarget) => void;
  onOpenFloorActionSheet: (floor: TiebaPostFloor, explicitImageUrl?: string) => void;
  onOpenSubPostActionSheet: (
    floor: TiebaPostFloor,
    sp: TiebaSubPost,
    explicitImageUrl?: string
  ) => void;
  onToggleLongSub: (spid: string, expanded: boolean) => void;
  onExpandInlineSubFloor: (floor: TiebaPostFloor, nextPage: number) => void;
  onCollapseInlineSubFloor: (pid: string) => void;
  onOpenSubFloorModal: (floor: TiebaPostFloor, targetPage?: number) => void;
}

const ThreadFloorCard = React.memo(function ThreadFloorCard({
  item,
  palette,
  threadTitle,
  lzAuthorId,
  blockedAuthorSet,
  inlineState,
  expandedLongSubMap,
  onOpenUserProfile,
  onCopyAuthorId,
  onImagePress,
  onLinkPress,
  onOpenCompose,
  onOpenFloorActionSheet,
  onOpenSubPostActionSheet,
  onToggleLongSub,
  onExpandInlineSubFloor,
  onCollapseInlineSubFloor,
  onOpenSubFloorModal,
}: ThreadFloorCardProps) {
  const isInlineExpanded = Boolean(inlineState && inlineState.page > 0);
  const rawDisplayedSubs = inlineState ? inlineState.posts : item.subPosts.slice(0, 4);
  const displayedSubs =
    blockedAuthorSet.size > 0
      ? rawDisplayedSubs.filter((sp) => !blockedAuthorSet.has(sp.authorName))
      : rawDisplayedSubs;

  const remainingCount = Math.max(0, item.subPostCount - rawDisplayedSubs.length);
  const canInitialExpand =
    !isInlineExpanded &&
    item.subPostCount > 0 &&
    (remainingCount > 0 || displayedSubs.length === 0);
  const hasMorePages = Boolean(
    inlineState && !inlineState.exhausted && inlineState.page < inlineState.totalPage
  );

  const buildReplyTarget = (): ReplySheetTarget => {
    const snippet = item.content
      .filter((s) => s.type === 'text')
      .map((s) => s.text || '')
      .join('')
      .slice(0, 80);
    return {
      mode: item.floor === 1 ? 'reply' : 'subreply',
      quotePid: item.floor === 1 ? undefined : item.pid,
      replyToAuthor: item.authorName,
      quotePreview:
        snippet ||
        (item.floor === 1
          ? threadTitle || '主楼'
          : item.floor > 1
            ? `${item.floor}楼回复`
            : '热评回复'),
      floor: item.floor,
    };
  };

  return (
    <View
      style={[
        styles.floorCard,
        getCardShadow(palette, 'sm'),
        { backgroundColor: palette.card, borderColor: palette.glassBorder },
      ]}
    >
      <View style={styles.floorHeader}>
        <Pressable
          onPress={() => onOpenUserProfile(item.authorId, item.authorName, item.authorAvatar)}
          onLongPress={() => onCopyAuthorId(item.authorName)}
          style={({ pressed }) => [
            {
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              flex: 1,
              opacity: pressed ? 0.78 : 1,
            },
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
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={[styles.authorName, { color: palette.text }]}
                numberOfLines={1}
              >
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
              backgroundColor: item.floor === 0 ? palette.accentSoft : palette.surfaceAlt,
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
          onImagePress={onImagePress}
          onImageLongPress={(imgUrl) => onOpenFloorActionSheet(item, imgUrl)}
          onLinkPress={onLinkPress}
          onTextPress={() => onOpenCompose(buildReplyTarget())}
          onTextLongPress={() => onOpenFloorActionSheet(item)}
        />
      </View>

      {/* Tree-Nested Floor-in-Floor Replies */}
      {item.subPostCount > 0 ? (
        <View style={[styles.nestedSubWrap, { borderLeftColor: palette.divider }]}>
          {displayedSubs.map((sp) => {
            const isLong = isLongSubPost(sp);
            const isTextExpanded = Boolean(expandedLongSubMap[sp.spid]);
            const isSubLz = Boolean(lzAuthorId && sp.authorId === lzAuthorId);
            const plainFull = getSubPostPlainText(sp);
            const plainSnippet = plainFull.slice(0, 80);
            const replyToThisSub = () =>
              onOpenCompose({
                mode: 'subreply',
                quotePid: item.pid,
                replySpid: sp.spid,
                replyToAuthor: sp.authorName,
                quotePreview: plainSnippet || `${sp.authorName}的回复`,
                floor: item.floor,
              });
            const openSubActions = () => onOpenSubPostActionSheet(item, sp);

            return (
              <Pressable
                key={sp.spid}
                onPress={replyToThisSub}
                onLongPress={openSubActions}
                style={({ pressed }) => [
                  styles.nestedSubRow,
                  pressed ? { backgroundColor: palette.surfaceAlt, borderRadius: 10 } : null,
                ]}
              >
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    onOpenUserProfile(sp.authorId, sp.authorName, sp.authorAvatar);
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
                        onOpenUserProfile(sp.authorId, sp.authorName, sp.authorAvatar);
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
                        onPress={() => onToggleLongSub(sp.spid, true)}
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
                        onImagePress={onImagePress}
                        onImageLongPress={(imgUrl) => onOpenSubPostActionSheet(item, sp, imgUrl)}
                        onLinkPress={onLinkPress}
                        onTextPress={replyToThisSub}
                        onTextLongPress={openSubActions}
                        compact
                      />
                      {isLong && isTextExpanded ? (
                        <Pressable
                          onPress={() => onToggleLongSub(sp.spid, false)}
                          hitSlop={6}
                          style={{ alignSelf: 'flex-start', marginTop: 2 }}
                        >
                          <Text
                            style={{ fontSize: 11.5, fontWeight: '600', color: palette.textMuted }}
                          >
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
                      <Text
                        style={{ fontSize: 11.5, fontWeight: '700', color: palette.textSecondary }}
                      >
                        回复
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </Pressable>
            );
          })}

          {inlineState?.loading ? (
            <View style={styles.nestedExpandRow}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={{ fontSize: 12, color: palette.textMuted }}>正在展开回复…</Text>
            </View>
          ) : canInitialExpand ? (
            <Pressable
              onPress={() => onExpandInlineSubFloor(item, 1)}
              hitSlop={6}
              style={styles.nestedExpandRow}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={[styles.nestedExpandText, { color: palette.accent }]}
              >
                {displayedSubs.length === 0
                  ? `查看 ${item.subPostCount} 条回复`
                  : `展开 ${remainingCount} 条回复`}
              </Text>
              <Ionicons name="chevron-down" size={14} color={palette.accent} />
            </Pressable>
          ) : isInlineExpanded ? (
            <View style={styles.nestedExpandedActions}>
              {hasMorePages ? (
                <Pressable
                  onPress={() => onExpandInlineSubFloor(item, (inlineState?.page || 1) + 1)}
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
                  onPress={() => onOpenSubFloorModal(item, 1)}
                  hitSlop={6}
                  style={styles.nestedExpandRow}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: palette.textSecondary }}>
                    全部楼中楼
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => onCollapseInlineSubFloor(item.pid)}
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
      ) : null}

      {/* Floor Bottom Action Row */}
      <View style={styles.floorActionRow}>
        <Pressable
          onPress={() => onOpenCompose(buildReplyTarget())}
          style={[styles.floorReplyBtn, { backgroundColor: palette.accentSoft }]}
        >
          <Ionicons name="chatbubble-ellipses-outline" size={13} color={palette.accent} />
          <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accent }}>
            回复 {item.floor === 1 ? '楼主' : item.floor > 1 ? `${item.floor}楼` : '热评'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
});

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

  const tid = safeDecodeParam(params.tid).trim();
  const paramTitle = safeDecodeParam(params.title);
  const paramKw = safeDecodeParam(params.kw);
  const initialPage = Math.max(1, Number(safeDecodeParam(params.page) || 1) || 1);

  const [detail, setDetail] = useState<TiebaThreadDetail | null>(null);
  const [page, setPage] = useState(initialPage);
  const [lzOnly, setLzOnly] = useState(false);
  const [sortMode, setSortMode] = useState<TiebaSortMode>('hot');
  const [loading, setLoading] = useState(Boolean(tid));
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(tid ? null : '帖子 ID 无效，无法加载');
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [dialVisible, setDialVisible] = useState(false);
  const [pagingSheetVisible, setPagingSheetVisible] = useState(false);
  const [replySheetTarget, setReplySheetTarget] = useState<ReplySheetTarget | null>(null);
  const [actionTarget, setActionTarget] = useState<FloorActionTarget | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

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

  // In-place tree-nested sub-floor expansion state + long sub-post text toggle
  const [inlineSubMap, setInlineSubMap] = useState<Record<string, InlineSubFloorState>>({});
  const [expandedLongSubMap, setExpandedLongSubMap] = useState<Record<string, boolean>>({});

  // Full Sub-Floor Modal (楼中楼)
  const [subModalFloor, setSubModalFloor] = useState<TiebaPostFloor | null>(null);
  const [subPosts, setSubPosts] = useState<TiebaSubPost[]>([]);
  const [subPage, setSubPage] = useState(1);
  const [subTotalPage, setSubTotalPage] = useState(1);
  const [subLoading, setSubLoading] = useState(false);

  // Auto-hiding floating pagination & reply HUD + synced full-width sticky sort bar
  const [hudVisible, setHudVisible] = useState(true);
  const [stickySortVisible, setStickySortVisible] = useState(false);
  const [swipeHint, setSwipeHint] = useState<{
    direction: 'next' | 'prev';
    ready: boolean;
    atBoundary: boolean;
  } | null>(null);
  const [verticalHint, setVerticalHint] = useState<
    (VerticalPullEvaluation & { edge: 'top' | 'bottom' }) | null
  >(null);

  // Foundational refs declared upfront (zero TDZ hazard)
  const mountedRef = useRef(true);
  const activeTidRef = useRef(tid);
  activeTidRef.current = tid;
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const pageRef = useRef(page);
  pageRef.current = page;
  const lzOnlyRef = useRef(lzOnly);
  lzOnlyRef.current = lzOnly;
  const sortModeRef = useRef<TiebaSortMode>(sortMode);
  sortModeRef.current = sortMode;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const refreshingRef = useRef(refreshing);
  refreshingRef.current = refreshing;
  const prevPageLandingRef = useRef(prevPageLanding);
  prevPageLandingRef.current = prevPageLanding;
  const inlineSubMapRef = useRef(inlineSubMap);
  inlineSubMapRef.current = inlineSubMap;
  const blockedAuthorsRef = useRef(blockedAuthors);
  blockedAuthorsRef.current = blockedAuthors;
  const opAuthorNameRef = useRef('');

  const requestIdRef = useRef(0);
  const confirmedViewRef = useRef<{
    page: number;
    lzOnly: boolean;
    sortMode: TiebaSortMode;
  }>({
    page: initialPage,
    lzOnly: false,
    sortMode: 'hot',
  });
  const pageAbortRef = useRef<AbortController | null>(null);
  const aiFetchAbortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const aiAbortControllerRef = useRef<AbortController | null>(null);
  const floorToPageMapRef = useRef<Map<number, number>>(new Map());
  const pendingRefreshOnFocusRef = useRef(false);
  const pendingSubReplyPidRef = useRef<string | null>(null);
  const savingRef = useRef(false);

  const subModalReqIdRef = useRef(0);
  const subModalPidRef = useRef<string | null>(null);
  const inlineSubLoadingSetRef = useRef<Set<string>>(new Set());
  const subFloorReqIdMapRef = useRef<Map<string, number>>(new Map());
  const inlineEpochRef = useRef(0);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const linkTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const scrollRetryCountRef = useRef(0);
  const visiblePostsLenRef = useRef(0);

  const listRef = useRef<React.ComponentRef<typeof GHFlatList<TiebaPostFloor>>>(null);
  const subListRef = useRef<React.ComponentRef<typeof FlatList<TiebaSubPost>> | null>(null);
  const swipeOffsetAnim = useRef(new Animated.Value(0)).current;
  const verticalOffsetAnim = useRef(new Animated.Value(0)).current;
  const swipeStartXRef = useRef(0);
  const swipeHintRef = useRef<typeof swipeHint>(null);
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

  const hudVisibleRef = useRef(true);
  const hudAnim = useRef(new Animated.Value(1)).current;
  const stickySortVisibleRef = useRef(false);
  const stickySortAnim = useRef(new Animated.Value(0)).current;
  const inlineSortTopRef = useRef(82);
  const lastScrollYRef = useRef(0);

  const saved = isThreadSaved(tid);

  const clearAllScrollTimers = useCallback(() => {
    for (const timer of scrollTimersRef.current) {
      clearTimeout(timer);
    }
    scrollTimersRef.current.clear();
  }, []);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const timer = setTimeout(() => {
      scrollTimersRef.current.delete(timer);
      if (mountedRef.current) fn();
    }, ms);
    scrollTimersRef.current.add(timer);
    return timer;
  }, []);

  const showToast = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMsg(msg);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      if (mountedRef.current) {
        setToastMsg((cur) => (cur === msg ? null : cur));
      }
    }, 2200);
  }, []);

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

  const safeScrollToIndex = useCallback((index: number, animated = true): boolean => {
    if (!mountedRef.current) return false;
    const len = visiblePostsLenRef.current;
    if (!Number.isInteger(index) || index < 0 || index >= len) return false;
    try {
      listRef.current?.scrollToIndex({ index, animated, viewPosition: 0.12 });
      return true;
    } catch {
      return false;
    }
  }, []);

  const closeSubModal = useCallback(() => {
    subModalReqIdRef.current += 1;
    subModalPidRef.current = null;
    setSubModalFloor(null);
    setSubLoading(false);
  }, []);

  const resolveOpAuthorName = useCallback((d: TiebaThreadDetail | null): string => {
    if (d) {
      const opPost = d.posts.find(
        (p) => p.floor === 1 || p.isLz || (d.lzAuthorId && p.authorId === d.lzAuthorId)
      );
      if (opPost?.authorName) {
        opAuthorNameRef.current = opPost.authorName;
        return opPost.authorName;
      }
    }
    return opAuthorNameRef.current || d?.posts[0]?.authorName || '楼主';
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      subModalReqIdRef.current += 1;
      inlineEpochRef.current += 1;
      inlineSubLoadingSetRef.current.clear();
      subFloorReqIdMapRef.current.clear();
      pageAbortRef.current?.abort();
      pageAbortRef.current = null;
      aiFetchAbortRef.current.aborted = true;
      aiAbortControllerRef.current?.abort();
      aiAbortControllerRef.current = null;
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      clearAllScrollTimers();
      for (const timer of linkTimersRef.current) {
        clearTimeout(timer);
      }
      linkTimersRef.current.clear();
    };
  }, [clearAllScrollTimers]);

  const loadPage = useCallback(
    async (
      targetPage: number,
      isRefresh = false,
      scrollToBottom = false,
      opts?: {
        sortOverride?: TiebaSortMode;
        lzOnlyOverride?: boolean;
        jumpToFloor?: number;
        rollbackOnFail?: {
          page: number;
          lzOnly: boolean;
          sortMode: TiebaSortMode;
        };
      }
    ): Promise<TiebaThreadDetail | null> => {
      clearAllScrollTimers();
      pendingScrollToBottomUntilRef.current = 0;

      const reqTid = activeTidRef.current;
      if (!reqTid) {
        setLoading(false);
        loadingRef.current = false;
        setErrorMsg('帖子 ID 无效，无法加载');
        return null;
      }

      const reqId = ++requestIdRef.current;
      pageAbortRef.current?.abort();
      const controller = new AbortController();
      pageAbortRef.current = controller;

      if (!isRefresh) {
        setLoading(true);
        loadingRef.current = true;
      }
      setErrorMsg(null);

      const effectiveSort = opts?.sortOverride ?? sortModeRef.current;
      const effectiveLz = opts?.lzOnlyOverride ?? lzOnlyRef.current;
      const jumpFloor =
        typeof opts?.jumpToFloor === 'number' && Number.isFinite(opts.jumpToFloor)
          ? opts.jumpToFloor
          : null;

      try {
        const res = await tiebaApi.fetchThreadDetail({
          tid: reqTid,
          page: targetPage,
          lzOnly: effectiveLz,
          sortMode: effectiveSort,
          session,
          signal: controller.signal,
        });

        if (
          !mountedRef.current ||
          reqId !== requestIdRef.current ||
          controller.signal.aborted ||
          activeTidRef.current !== reqTid
        ) {
          return null;
        }

        const opAuthorName = resolveOpAuthorName(res);
        setDetail(res);
        detailRef.current = res;
        setPage(res.currentPage);
        pageRef.current = res.currentPage;

        if (effectiveSort === 'asc' && !effectiveLz) {
          for (const fl of res.posts) {
            if (fl.floor > 0) {
              floorToPageMapRef.current.set(fl.floor, res.currentPage);
            }
          }
        }

        if (!isRefresh) {
          inlineEpochRef.current += 1;
          inlineSubLoadingSetRef.current.clear();
          subFloorReqIdMapRef.current.clear();
          setInlineSubMap({});
          setExpandedLongSubMap({});
        }

        // Sync sort bar to 正序 if server fell back from hot sort
        const resolvedSortMode: TiebaSortMode =
          effectiveSort === 'hot' && res.supportsHotSort === false ? 'asc' : effectiveSort;
        if (resolvedSortMode !== effectiveSort) {
          sortModeRef.current = 'asc';
          setSortMode('asc');
        }
        confirmedViewRef.current = {
          page: res.currentPage,
          lzOnly: effectiveLz,
          sortMode: resolvedSortMode,
        };

        recordHistory({
          tid: res.tid,
          title: res.title || paramTitle || `帖子 #${reqTid}`,
          forumName: res.forumName || paramKw || '',
          authorName: opAuthorName,
          replyNum: res.replyNum,
          lastReadPage: res.currentPage,
          visitedAt: Date.now(),
        }).catch(() => undefined);

        if (jumpFloor !== null) {
          pendingScrollToBottomUntilRef.current = 0;
          const curBlocked = new Set(blockedAuthorsRef.current);
          const dedupedVisible: TiebaPostFloor[] = [];
          const seenPids = new Set<string>();
          for (const p of res.posts) {
            if (curBlocked.has(p.authorName)) continue;
            if (p.pid && seenPids.has(p.pid)) continue;
            if (p.pid) seenPids.add(p.pid);
            dedupedVisible.push(p);
          }
          visiblePostsLenRef.current = dedupedVisible.length;
          const jumpIdx = dedupedVisible.findIndex((p) => p.floor === jumpFloor);
          if (jumpIdx >= 0) {
            scrollRetryCountRef.current = 0;
            scheduleTimer(() => {
              safeScrollToIndex(jumpIdx, true);
            }, 280);
            showToast(
              jumpFloor <= 1
                ? '已定位到主楼'
                : `已跳转到第 ${res.currentPage} 页 #${jumpFloor}`
            );
          } else {
            showToast(`#${jumpFloor} 可能已被删除或折叠`);
          }
        } else if (scrollToBottom) {
          pendingScrollToBottomUntilRef.current = Date.now() + 950;
          setHudShown(true);
          requestAnimationFrame(() => {
            try {
              listRef.current?.scrollToEnd({ animated: false });
            } catch {
              // ignore
            }
          });
          scheduleTimer(() => {
            if (Date.now() <= pendingScrollToBottomUntilRef.current) {
              try {
                listRef.current?.scrollToEnd({ animated: false });
              } catch {
                // ignore
              }
            }
          }, 260);
        } else if (!isRefresh) {
          pendingScrollToBottomUntilRef.current = 0;
          try {
            listRef.current?.scrollToOffset({ offset: 0, animated: false });
          } catch {
            // ignore
          }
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
        if (
          !mountedRef.current ||
          reqId !== requestIdRef.current ||
          controller.signal.aborted ||
          activeTidRef.current !== reqTid
        ) {
          return null;
        }

        if (opts?.rollbackOnFail) {
          const rb = opts.rollbackOnFail;
          lzOnlyRef.current = rb.lzOnly;
          sortModeRef.current = rb.sortMode;
          pageRef.current = rb.page;
          setLzOnly(rb.lzOnly);
          setSortMode(rb.sortMode);
          setPage(rb.page);
        }

        const msg = err instanceof Error ? err.message : isRefresh ? '刷新回复失败' : '加载帖子失败';
        if (!detailRef.current) {
          setErrorMsg(msg);
        } else {
          showToast(msg);
        }
        return null;
      } finally {
        if (
          mountedRef.current &&
          reqId === requestIdRef.current &&
          activeTidRef.current === reqTid
        ) {
          setLoading(false);
          loadingRef.current = false;
          if (refreshingRef.current) {
            refreshingRef.current = false;
            setRefreshing(false);
          }
          if (pageAbortRef.current === controller) {
            pageAbortRef.current = null;
          }
        }
      }
    },
    [
      clearAllScrollTimers,
      session,
      resolveOpAuthorName,
      recordHistory,
      paramTitle,
      paramKw,
      scheduleTimer,
      safeScrollToIndex,
      showToast,
      setHudShown,
      setStickySortShown,
    ]
  );

  // Full reset + initial load whenever `tid` changes, with complete cleanup on unmount/change
  useEffect(() => {
    activeTidRef.current = tid;
    requestIdRef.current += 1;
    subModalReqIdRef.current += 1;
    inlineEpochRef.current += 1;
    inlineSubLoadingSetRef.current.clear();
    subFloorReqIdMapRef.current.clear();
    pageAbortRef.current?.abort();
    pageAbortRef.current = null;
    aiFetchAbortRef.current.aborted = true;
    aiAbortControllerRef.current?.abort();
    aiAbortControllerRef.current = null;
    clearAllScrollTimers();

    opAuthorNameRef.current = '';
    floorToPageMapRef.current.clear();
    pendingSubReplyPidRef.current = null;
    pendingScrollToBottomUntilRef.current = 0;
    scrollRetryCountRef.current = 0;
    lastScrollYRef.current = 0;
    scrollMetricsRef.current = { y: 0, layoutH: 0, contentH: 0 };

    detailRef.current = null;
    pageRef.current = initialPage;
    lzOnlyRef.current = false;
    sortModeRef.current = 'hot';
    confirmedViewRef.current = { page: initialPage, lzOnly: false, sortMode: 'hot' };
    refreshingRef.current = false;
    subModalPidRef.current = null;

    setDetail(null);
    setPage(initialPage);
    setLzOnly(false);
    setSortMode('hot');
    setRefreshing(false);
    setInlineSubMap({});
    setExpandedLongSubMap({});
    setSubModalFloor(null);
    setSubPosts([]);
    setSubPage(1);
    setSubTotalPage(1);
    setSubLoading(false);
    setViewerUrl(null);
    setDialVisible(false);
    setReplySheetTarget(null);
    setActionTarget(null);
    setAiCollectedFloors(null);
    setAiSummaryData(null);
    setAiSummaryVisible(false);
    setAiSummaryError(null);
    setAiSummaryStatus(null);
    setAiSummaryLoading(false);
    setAiChatVisible(false);
    setAiChatFocusFloor(null);
    setAiReturnState(null);
    setHudShown(true);
    setStickySortShown(false);

    if (!tid) {
      setLoading(false);
      loadingRef.current = false;
      setErrorMsg('帖子 ID 无效，无法加载');
    } else {
      setErrorMsg(null);
      loadPage(initialPage, false, false, { sortOverride: 'hot', lzOnlyOverride: false });
    }

    return () => {
      pageAbortRef.current?.abort();
      aiFetchAbortRef.current.aborted = true;
      aiAbortControllerRef.current?.abort();
      clearAllScrollTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tid]);

  const handleChangeLzOnly = useCallback(
    (nextLzOnly: boolean) => {
      if (lzOnlyRef.current === nextLzOnly) return;
      const rollback = { ...confirmedViewRef.current };
      const targetSort = sortModeRef.current;
      lzOnlyRef.current = nextLzOnly;
      pageRef.current = 1;
      setLzOnly(nextLzOnly);
      setPage(1);
      loadPage(1, false, false, {
        lzOnlyOverride: nextLzOnly,
        sortOverride: targetSort,
        rollbackOnFail: rollback,
      });
    },
    [loadPage]
  );

  const handleChangeSortMode = useCallback(
    (nextSort: TiebaSortMode) => {
      if (sortModeRef.current === nextSort) return;
      const rollback = { ...confirmedViewRef.current };
      const targetLz = lzOnlyRef.current;
      sortModeRef.current = nextSort;
      pageRef.current = 1;
      setSortMode(nextSort);
      setPage(1);
      loadPage(1, false, false, {
        sortOverride: nextSort,
        lzOnlyOverride: targetLz,
        rollbackOnFail: rollback,
      });
    },
    [loadPage]
  );

  const goPage = useCallback(
    (nextPage: number, opts?: { scrollToBottom?: boolean }) => {
      if (loadingRef.current || refreshingRef.current) return;
      const total = Math.max(1, detailRef.current?.totalPage || 1);
      const clamped = Math.max(1, Math.min(total, Math.floor(nextPage) || 1));
      loadPage(clamped, false, Boolean(opts?.scrollToBottom));
    },
    [loadPage]
  );

  const refreshLastPage = useCallback(async () => {
    if (refreshingRef.current || loadingRef.current) return;
    const prevDetail = detailRef.current;
    const curPage = prevDetail?.currentPage || pageRef.current;
    const prevCount = prevDetail?.posts.length || 0;
    const prevTotal = prevDetail?.totalPage || 1;
    const prevLastPid =
      prevDetail && prevDetail.posts.length > 0
        ? prevDetail.posts[prevDetail.posts.length - 1].pid
        : '';

    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const res = await loadPage(curPage, true, false);
      if (!res || !mountedRef.current) return;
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
      refreshingRef.current = false;
      if (mountedRef.current) setRefreshing(false);
    }
  }, [loadPage, showToast]);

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
        if (pagerRef.current.loading || refreshingRef.current) return;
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
        if (
          !prev ||
          prev.direction !== direction ||
          prev.ready !== ready ||
          prev.atBoundary !== atBoundary
        ) {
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
        if (busy || refreshingRef.current) return;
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
        try {
          listRef.current?.scrollToEnd({ animated: false });
        } catch {
          // ignore
        }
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
      closeSubModal();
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
    [closeSubModal, router]
  );

  // Safe link press: strict protocol allowlist + native SSRF-hardened Baidu short-link resolver (zero arbitrary fetch/OOM)
  const handleLinkPress = useCallback(
    async (rawUrl: string) => {
      const cleanUrl = (rawUrl || '').trim();
      if (!cleanUrl) return;

      const direct = parseTiebaInternalLink(cleanUrl);
      if (direct) {
        navigateInternalLink(direct);
        return;
      }

      if (!isSafeHttpUrl(cleanUrl)) {
        showToast('不支持打开该链接协议');
        return;
      }

      const shortUrl = extractTiebaShortRedirectUrl(cleanUrl);
      if (shortUrl) {
        const reqTid = activeTidRef.current;
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const resolvedUrl = await Promise.race<string>([
            resolveRedirectUrlNative(shortUrl),
            new Promise<string>((resolve) => {
              timer = setTimeout(() => {
                if (timer !== null) {
                  linkTimersRef.current.delete(timer);
                  timer = null;
                }
                resolve(shortUrl);
              }, 3500);
              linkTimersRef.current.add(timer);
            }),
          ]);
          if (!mountedRef.current || activeTidRef.current !== reqTid) return;
          if (resolvedUrl && resolvedUrl !== shortUrl) {
            const resolvedInternal = parseTiebaInternalLink(resolvedUrl);
            if (resolvedInternal) {
              navigateInternalLink(resolvedInternal);
              return;
            }
          }
        } catch {
          if (!mountedRef.current || activeTidRef.current !== reqTid) return;
          // Fall back cleanly to system browser
        } finally {
          if (timer !== null) {
            clearTimeout(timer);
            linkTimersRef.current.delete(timer);
            timer = null;
          }
        }
        if (!mountedRef.current || activeTidRef.current !== reqTid) return;
      }

      if (!mountedRef.current) return;
      if (!/^https?:\/\//i.test(cleanUrl) || !isSafeHttpUrl(cleanUrl)) {
        return;
      }
      WebBrowser.openBrowserAsync(cleanUrl).catch(() => undefined);
    },
    [navigateInternalLink, showToast]
  );

  const expandInlineSubFloor = useCallback(
    async (floor: TiebaPostFloor, nextPage = 1, forceRefresh = false) => {
      const pid = floor.pid;
      if (!pid) return;
      if (!forceRefresh && inlineSubLoadingSetRef.current.has(pid)) return;

      const reqTid = activeTidRef.current;
      const reqPage = pageRef.current;
      const reqEpoch = inlineEpochRef.current;
      const reqId = (subFloorReqIdMapRef.current.get(pid) ?? 0) + 1;
      subFloorReqIdMapRef.current.set(pid, reqId);

      inlineSubLoadingSetRef.current.add(pid);
      setInlineSubMap((prev) => {
        const cur = prev[pid];
        return {
          ...prev,
          [pid]: {
            posts: cur?.posts || floor.subPosts,
            page: cur?.page || 0,
            totalPage: cur?.totalPage || 1,
            loading: true,
            exhausted: cur?.exhausted,
          },
        };
      });

      try {
        const res = await tiebaApi.fetchSubFloor({
          tid: reqTid,
          pid,
          page: nextPage,
          session,
        });

        if (
          !mountedRef.current ||
          activeTidRef.current !== reqTid ||
          pageRef.current !== reqPage ||
          inlineEpochRef.current !== reqEpoch ||
          subFloorReqIdMapRef.current.get(pid) !== reqId
        ) {
          return;
        }

        if (res.totalCount > 0) {
          setDetail((prev) => {
            if (!prev) return prev;
            const idx = prev.posts.findIndex((p) => p.pid === pid);
            if (idx < 0) return prev;
            const nextCount = forceRefresh
              ? Math.max(prev.posts[idx].subPostCount, res.totalCount)
              : res.totalCount;
            if (prev.posts[idx].subPostCount === nextCount) return prev;
            const nextPosts = [...prev.posts];
            nextPosts[idx] = { ...nextPosts[idx], subPostCount: nextCount };
            return { ...prev, posts: nextPosts };
          });
        }

        setInlineSubMap((prev) => {
          const existing = prev[pid];
          const canMergeIntoPrev =
            nextPage > 1 &&
            Boolean(existing && existing.page > 0) &&
            (existing!.page === nextPage - 1 || (forceRefresh && existing!.page === nextPage));
          const prevPosts = canMergeIntoPrev ? existing!.posts : [];
          const seen = new Set(prevPosts.map((x) => x.spid));
          const merged = [...prevPosts];
          let addedCount = 0;
          for (const sp of res.subPosts) {
            if (!seen.has(sp.spid)) {
              seen.add(sp.spid);
              merged.push(sp);
              addedCount += 1;
            }
          }
          const reachedEnd =
            res.currentPage >= res.totalPage ||
            res.subPosts.length === 0 ||
            (nextPage > 1 && !forceRefresh && addedCount === 0);

          return {
            ...prev,
            [pid]: {
              posts: merged,
              page: res.currentPage,
              totalPage: Math.max(res.currentPage, res.totalPage),
              loading: false,
              exhausted: reachedEnd,
            },
          };
        });
      } catch (err) {
        if (
          !mountedRef.current ||
          activeTidRef.current !== reqTid ||
          pageRef.current !== reqPage ||
          inlineEpochRef.current !== reqEpoch ||
          subFloorReqIdMapRef.current.get(pid) !== reqId
        ) {
          return;
        }
        setInlineSubMap((prev) => {
          const next = { ...prev };
          if (nextPage === 1 && !prev[pid]?.page) {
            delete next[pid];
          } else if (next[pid]) {
            next[pid] = { ...next[pid], loading: false };
          }
          return next;
        });
        showToast(err instanceof Error ? err.message : '展开楼中楼失败');
      } finally {
        if (subFloorReqIdMapRef.current.get(pid) === reqId) {
          inlineSubLoadingSetRef.current.delete(pid);
        }
      }
    },
    [session, showToast]
  );

  const collapseInlineSubFloor = useCallback((pid: string) => {
    subFloorReqIdMapRef.current.set(pid, (subFloorReqIdMapRef.current.get(pid) ?? 0) + 1);
    inlineSubLoadingSetRef.current.delete(pid);
    setInlineSubMap((prev) => {
      const next = { ...prev };
      delete next[pid];
      return next;
    });
  }, []);

  const handleToggleLongSub = useCallback((spid: string, expanded: boolean) => {
    setExpandedLongSubMap((prev) => ({
      ...prev,
      [spid]: expanded,
    }));
  }, []);

  const openSubFloor = useCallback(
    async (floor: TiebaPostFloor, targetPage = 1) => {
      const reqTid = activeTidRef.current;
      const reqId = ++subModalReqIdRef.current;
      const isSameFloor = subModalPidRef.current === floor.pid;

      subModalPidRef.current = floor.pid;
      setSubModalFloor(floor);

      if (!isSameFloor) {
        setSubPage(1);
        setSubTotalPage(1);
        setSubPosts(targetPage === 1 && floor.subPosts.length > 0 ? floor.subPosts : []);
      }

      setSubLoading(true);
      try {
        const res = await tiebaApi.fetchSubFloor({
          tid: reqTid,
          pid: floor.pid,
          page: targetPage,
          session,
        });
        if (
          !mountedRef.current ||
          reqId !== subModalReqIdRef.current ||
          activeTidRef.current !== reqTid ||
          subModalPidRef.current !== floor.pid
        ) {
          return;
        }
        setSubPosts(res.subPosts);
        setSubPage(res.currentPage);
        setSubTotalPage(Math.max(res.currentPage, res.totalPage));
        requestAnimationFrame(() => {
          try {
            subListRef.current?.scrollToOffset({ offset: 0, animated: false });
          } catch {
            // ignore
          }
        });
      } catch (err) {
        if (
          !mountedRef.current ||
          reqId !== subModalReqIdRef.current ||
          activeTidRef.current !== reqTid ||
          subModalPidRef.current !== floor.pid
        ) {
          return;
        }
        if (!isSameFloor && floor.subPosts.length > 0 && targetPage === 1) {
          setSubPosts(floor.subPosts);
        }
        showToast(err instanceof Error ? err.message : '加载楼中楼失败');
      } finally {
        if (
          mountedRef.current &&
          reqId === subModalReqIdRef.current &&
          activeTidRef.current === reqTid
        ) {
          setSubLoading(false);
        }
      }
    },
    [session, showToast]
  );

  const handleToggleSave = useCallback(async () => {
    const curTid = activeTidRef.current;
    if (!curTid || savingRef.current) return;
    savingRef.current = true;
    try {
      const curDetail = detailRef.current;
      const res = await toggleSavedThread({
        tid: curTid,
        title: curDetail?.title || paramTitle || `帖子 #${curTid}`,
        forumName: curDetail?.forumName || paramKw || '',
        authorName: resolveOpAuthorName(curDetail),
        lastPostPid: curDetail?.posts[0]?.pid || '0',
        savedAt: Date.now(),
      });
      if (!mountedRef.current) return;
      if (res.syncedCloud) {
        showToast(res.saved ? '已同步到贴吧云端收藏' : '已取消云端收藏');
      } else if (res.error) {
        showToast(res.error);
      } else {
        showToast(res.saved ? '已添加到本地收藏' : '已取消收藏');
      }
    } finally {
      savingRef.current = false;
    }
  }, [paramTitle, paramKw, resolveOpAuthorName, toggleSavedThread, showToast]);

  const resolvedBarName = detail?.forumName || paramKw || '';

  const openUserProfile = useCallback(
    (uid: string, name?: string, avatar?: string) => {
      if (!uid || uid === '0') {
        showToast('无法查看该用户主页');
        return;
      }
      closeSubModal();
      router.push({
        pathname: '/user/[uid]',
        params: {
          uid,
          name: name || '',
          avatar: avatar || '',
        },
      });
    },
    [closeSubModal, router, showToast]
  );

  const openFullCompose = useCallback(
    (opts: ReplySheetTarget, initialDraft = '', initialImages: ReplyPendingImage[] = []) => {
      closeSubModal();
      pendingRefreshOnFocusRef.current = true;
      pendingSubReplyPidRef.current =
        opts.mode === 'subreply' && opts.quotePid ? opts.quotePid : null;
      router.push({
        pathname: '/compose',
        params: {
          mode: opts.mode,
          kw: detailRef.current?.forumName || paramKw || '',
          fid: detailRef.current?.forumId || '',
          tid: activeTidRef.current,
          threadTitle: detailRef.current?.title || paramTitle || '',
          quotePid: opts.quotePid || '',
          replySpid: opts.replySpid || '',
          replyToAuthor: opts.replyToAuthor || '',
          quotePreview: opts.quotePreview || '',
          floor: opts.floor ? String(opts.floor) : '',
          initialDraft,
          initialImages: initialImages.length > 0 ? JSON.stringify(initialImages) : '',
        },
      });
    },
    [closeSubModal, paramKw, paramTitle, router]
  );

  // Automatically refresh thread (and any expanded sub-floor targeted by `/compose`) after returning from full-screen `/compose`
  useFocusEffect(
    useCallback(() => {
      if (pendingRefreshOnFocusRef.current) {
        pendingRefreshOnFocusRef.current = false;
        const pendingSubPid = pendingSubReplyPidRef.current;
        pendingSubReplyPidRef.current = null;
        const focusTid = activeTidRef.current;
        if (focusTid && detailRef.current && !loadingRef.current) {
          void (async () => {
            const refreshedDetail = await loadPage(pageRef.current, true, false);
            if (!mountedRef.current || activeTidRef.current !== focusTid || !pendingSubPid) return;
            const latestDetail = refreshedDetail ?? detailRef.current;
            const targetFloor = latestDetail?.posts.find((p) => p.pid === pendingSubPid);
            if (!targetFloor) return;
            const existingInline = inlineSubMapRef.current[pendingSubPid];
            if (existingInline && existingInline.page > 0) {
              expandInlineSubFloor(targetFloor, existingInline.page, true);
            }
          })();
        }
      }
    }, [expandInlineSubFloor, loadPage])
  );

  const openCompose = useCallback(
    (opts: ReplySheetTarget) => {
      if (!session) {
        Alert.alert('请先登录', '回帖和回复楼中楼需要登录百度贴吧账号。', [
          { text: '取消', style: 'cancel' },
          { text: '去登录', onPress: () => router.push('/login') },
        ]);
        return;
      }
      closeSubModal();
      setReplySheetTarget(opts);
    },
    [closeSubModal, router, session]
  );

  const blockedAuthorSet = useMemo(() => new Set(blockedAuthors), [blockedAuthors]);

  const visiblePosts = useMemo(() => {
    const raw = detail?.posts || [];
    const seen = new Set<string>();
    const out: TiebaPostFloor[] = [];
    for (const p of raw) {
      if (blockedAuthorSet.size > 0 && blockedAuthorSet.has(p.authorName)) continue;
      if (p.pid && seen.has(p.pid)) continue;
      if (p.pid) seen.add(p.pid);
      out.push(
        blockedAuthorSet.size > 0
          ? {
              ...p,
              subPosts: p.subPosts.filter((sp) => !blockedAuthorSet.has(sp.authorName)),
            }
          : p
      );
    }
    return out;
  }, [detail?.posts, blockedAuthorSet]);

  visiblePostsLenRef.current = visiblePosts.length;

  const visibleModalSubPosts = useMemo(() => {
    if (blockedAuthorSet.size === 0) return subPosts;
    return subPosts.filter((sp) => !blockedAuthorSet.has(sp.authorName));
  }, [subPosts, blockedAuthorSet]);

  const openFloorActionSheet = useCallback(
    (floor: TiebaPostFloor, explicitImageUrl?: string) => {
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
    },
    [saved]
  );

  const openSubPostActionSheet = useCallback(
    (floor: TiebaPostFloor, sp: TiebaSubPost, explicitImageUrl?: string) => {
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
    },
    [saved]
  );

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
    aiAbortControllerRef.current?.abort();
    aiAbortControllerRef.current = null;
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
      aiAbortControllerRef.current?.abort();
      const abortController = new AbortController();
      aiAbortControllerRef.current = abortController;

      const reqTid = activeTidRef.current;
      const reqLzOnly = lzOnlyRef.current;

      setAiSummaryVisible(true);
      setAiSummaryLoading(true);
      setAiSummaryError(null);
      setAiSummaryStatus('正在准备读取帖子楼层…');

      try {
        const effectiveCap =
          aiConfig.floorLimit === 0 ? 500 : Math.min(500, Math.max(20, aiConfig.floorLimit));
        const threadTotalPages = Math.max(1, detail.totalPage || 1);
        const maxPagesToScan = Math.min(
          threadTotalPages,
          Math.ceil(effectiveCap / FLOORS_PER_PAGE),
          20
        );

        let collectedFloors: AiThreadFloorInput[];

        if (!forceRefresh && aiCollectedFloors && aiCollectedFloors.length > 0) {
          collectedFloors = aiCollectedFloors;
        } else if (maxPagesToScan <= 1 && sortMode === 'asc' && detail.currentPage === 1) {
          collectedFloors = aiFloorsInput;
        } else {
          const byFloor = new Map<number, AiThreadFloorInput>();
          let networkFetches = 0;

          for (let p = 1; p <= maxPagesToScan; p++) {
            if (abortToken.aborted || abortController.signal.aborted || !mountedRef.current) return;
            setAiSummaryStatus(
              `正在读取第 ${p}/${maxPagesToScan} 页（已收集 ${byFloor.size} 层）…`
            );

            let pageFloors: AiThreadFloorInput[] = [];
            if (sortMode === 'asc' && p === detail.currentPage) {
              pageFloors = mapTiebaPostsToAiFloors(detail.posts, p);
            } else {
              if (networkFetches > 0) {
                const ok = await sleepAbortable(200, abortController.signal);
                if (!ok || abortToken.aborted || !mountedRef.current) return;
              }
              networkFetches += 1;
              try {
                const pageRes = await tiebaApi.fetchThreadDetail({
                  tid: reqTid,
                  page: p,
                  lzOnly: reqLzOnly,
                  sortMode: 'asc',
                  session,
                  signal: abortController.signal,
                });
                if (abortToken.aborted || abortController.signal.aborted || !mountedRef.current) {
                  return;
                }
                pageFloors = mapTiebaPostsToAiFloors(pageRes.posts, p);
              } catch {
                if (abortToken.aborted || abortController.signal.aborted || !mountedRef.current) {
                  return;
                }
                if (byFloor.size > 0) break;
                throw new Error(`读取第 ${p} 页楼层失败，请稍后重试`);
              }
            }

            for (const fl of pageFloors) {
              if (fl.floor > 0) {
                if (!reqLzOnly) {
                  floorToPageMapRef.current.set(fl.floor, p);
                }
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

        if (abortToken.aborted || abortController.signal.aborted || !mountedRef.current) return;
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
              signal: abortController.signal,
            }
          );
          if (abortToken.aborted || abortController.signal.aborted || !mountedRef.current) return;
          if (fetched.images.length > 0) {
            images = fetched.images;
            imageManifestNote = `【主楼附带配图（共 ${fetched.images.length} 张）】\n${fetched.labels
              .map((l, i) => `图${i + 1}：${l}`)
              .join('\n')}`;
          }
        }
        if (abortToken.aborted || abortController.signal.aborted || !mountedRef.current) return;

        const { data, includedCount } = await summarizeThreadWithAi({
          endpoint: aiRuntime,
          communityName: '百度贴吧',
          boardName: resolvedBarName ? `${resolvedBarName}吧` : undefined,
          title: detail.title || paramTitle || `帖子 #${reqTid}`,
          floors: collectedFloors,
          maxFloors: aiConfig.floorLimit,
          images,
          imageManifestNote,
          signal: abortController.signal,
        });
        if (abortToken.aborted || abortController.signal.aborted || !mountedRef.current) return;
        setAiSummaryData(data);
        setAiSummaryFloorCount(includedCount);
      } catch (err) {
        if (!abortToken.aborted && !abortController.signal.aborted && mountedRef.current) {
          setAiSummaryError(err instanceof Error ? err.message : '生成省流总结失败，请重试');
        }
      } finally {
        if (aiAbortControllerRef.current === abortController) {
          aiAbortControllerRef.current = null;
        }
        if (!abortToken.aborted && mountedRef.current) {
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
      mapTiebaPostsToAiFloors,
      paramTitle,
      resolvedBarName,
      session,
      sortMode,
    ]
  );

  const handleToggleAiSummary = useCallback(() => {
    if (aiSummaryVisible) {
      setAiSummaryVisible(false);
      return;
    }
    if (aiSummaryData || aiSummaryLoading) {
      setAiSummaryVisible(true);
      return;
    }
    runAiSummary(false);
  }, [aiSummaryData, aiSummaryLoading, aiSummaryVisible, runAiSummary]);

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
        fromPage: pageRef.current,
        jumpedFloor: floorNum,
      });

      const idx = visiblePosts.findIndex((p) => p.floor === floorNum);
      if (idx >= 0) {
        scrollRetryCountRef.current = 0;
        const ok = safeScrollToIndex(idx, true);
        showToast(
          ok
            ? floorNum <= 1
              ? '已定位到主楼'
              : `已定位到 #${floorNum}`
            : `${floorNum}楼 在当前页`
        );
        return;
      }

      const wasLzOnly = lzOnlyRef.current;
      const mappedPage = floorToPageMapRef.current.get(floorNum);
      const rawEstimated = Math.floor(Math.max(0, floorNum - 1) / FLOORS_PER_PAGE) + 1;
      const totalPg = Math.max(1, detailRef.current?.totalPage || 1);
      // When turning off lzOnly, do not over-clamp to the smaller lzOnly totalPage
      const estimatedPage = wasLzOnly
        ? Math.max(1, rawEstimated)
        : Math.max(1, Math.min(totalPg, rawEstimated));
      const targetPage = mappedPage ?? estimatedPage;

      if (targetPage === pageRef.current && sortModeRef.current === 'asc' && !wasLzOnly) {
        showToast(`#${floorNum} 可能已被删除或折叠`);
        return;
      }

      const rollback = { ...confirmedViewRef.current };
      if (wasLzOnly) {
        lzOnlyRef.current = false;
        setLzOnly(false);
      }
      if (sortModeRef.current !== 'asc') {
        sortModeRef.current = 'asc';
        setSortMode('asc');
      }
      showToast(
        wasLzOnly
          ? `已切换全部回复，正在前往第 ${targetPage} 页 #${floorNum}…`
          : `正在跳转到第 ${targetPage} 页 #${floorNum}…`
      );
      loadPage(targetPage, false, false, {
        sortOverride: 'asc',
        lzOnlyOverride: false,
        jumpToFloor: floorNum,
        rollbackOnFail: rollback,
      });
    },
    [loadPage, safeScrollToIndex, showToast, visiblePosts]
  );

  const handleReturnToAiOrigin = useCallback(() => {
    if (!aiReturnState) return;
    const origin = aiReturnState;
    setAiReturnState(null);
    if (origin.source === 'chat') {
      setAiChatVisible(true);
    } else {
      setAiSummaryVisible(true);
      if (pageRef.current !== origin.fromPage) {
        loadPage(origin.fromPage, false, false);
      } else {
        try {
          listRef.current?.scrollToOffset({ offset: 0, animated: true });
        } catch {
          // ignore
        }
      }
    }
  }, [aiReturnState, loadPage]);

  const handleCopyAuthorId = useCallback(
    async (authorName: string) => {
      const clean = (authorName || '').trim();
      if (!clean) return;
      await copyTextNative(clean);
      showToast(`已复制 ID：${clean}`);
    },
    [showToast]
  );

  const renderFloorItem = useCallback(
    ({ item }: { item: TiebaPostFloor }) => (
      <ThreadFloorCard
        item={item}
        palette={palette}
        threadTitle={detail?.title || paramTitle || ''}
        lzAuthorId={detail?.lzAuthorId || ''}
        blockedAuthorSet={blockedAuthorSet}
        inlineState={inlineSubMap[item.pid]}
        expandedLongSubMap={item.subPostCount > 0 ? expandedLongSubMap : EMPTY_LONG_SUB_MAP}
        onOpenUserProfile={openUserProfile}
        onCopyAuthorId={handleCopyAuthorId}
        onImagePress={setViewerUrl}
        onLinkPress={handleLinkPress}
        onOpenCompose={openCompose}
        onOpenFloorActionSheet={openFloorActionSheet}
        onOpenSubPostActionSheet={openSubPostActionSheet}
        onToggleLongSub={handleToggleLongSub}
        onExpandInlineSubFloor={expandInlineSubFloor}
        onCollapseInlineSubFloor={collapseInlineSubFloor}
        onOpenSubFloorModal={openSubFloor}
      />
    ),
    [
      palette,
      detail?.title,
      detail?.lzAuthorId,
      paramTitle,
      blockedAuthorSet,
      inlineSubMap,
      expandedLongSubMap,
      openUserProfile,
      handleCopyAuthorId,
      handleLinkPress,
      openCompose,
      openFloorActionSheet,
      openSubPostActionSheet,
      handleToggleLongSub,
      expandInlineSubFloor,
      collapseInlineSubFloor,
      openSubFloor,
    ]
  );

  const floorKeyExtractor = useCallback(
    (item: TiebaPostFloor) => item.pid || `f_${item.floor}_${item.time}`,
    []
  );

  const modalSubTitle =
    subModalFloor?.floor && subModalFloor.floor > 0
      ? `${subModalFloor.floor}楼 · 楼中楼`
      : '热评 · 楼中楼';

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
            {tid ? (
              <Pressable
                onPress={() => loadPage(page, false)}
                style={[styles.retryBtn, { borderColor: palette.accent }]}
              >
                <Text style={{ color: palette.accent, fontWeight: '700' }}>重试</Text>
              </Pressable>
            ) : null}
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
              keyExtractor={floorKeyExtractor}
              contentContainerStyle={[
                styles.listContent,
                { paddingBottom: 92 + insets.bottom },
              ]}
              windowSize={7}
              maxToRenderPerBatch={8}
              initialNumToRender={8}
              updateCellsBatchingPeriod={50}
              removeClippedSubviews={Platform.OS === 'android'}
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
                if (!mountedRef.current) return;
                const len = visiblePostsLenRef.current;
                if (info.index < 0 || info.index >= len) return;
                const offset = Math.max(0, info.averageItemLength * info.index);
                try {
                  listRef.current?.scrollToOffset({ offset, animated: true });
                } catch {
                  // ignore
                }
                if (scrollRetryCountRef.current >= MAX_SCROLL_TO_INDEX_RETRIES) return;
                scrollRetryCountRef.current += 1;
                scheduleTimer(() => {
                  safeScrollToIndex(info.index, true);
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
                      <Text
                        selectable
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[styles.threadTitle, { color: palette.text }]}
                      >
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
                            onPress={() => handleChangeLzOnly(false)}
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
                            onPress={() => handleChangeLzOnly(true)}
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
                                onPress={() => handleChangeSortMode(opt.key)}
                                style={[
                                  styles.sortLinearBtn,
                                  active ? { backgroundColor: palette.accent } : null,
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
              renderItem={renderFloorItem}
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

      {/* Official-Style Full-Width Auto-Hiding Sticky Top Sort Bar */}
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
                onPress={() => handleChangeLzOnly(false)}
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
                onPress={() => handleChangeLzOnly(true)}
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
                    onPress={() => handleChangeSortMode(opt.key)}
                    style={[
                      styles.sortLinearBtn,
                      active ? { backgroundColor: palette.accent } : null,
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

      {/* Auto-Hiding Floating Bottom Liquid Glass Pager + Native Reply + Share */}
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
              disabled={page <= 1 || loading || refreshing}
              onPress={() => goPage(page - 1)}
              style={[styles.hudBtn, { opacity: page <= 1 || loading || refreshing ? 0.35 : 1 }]}
            >
              <Ionicons name="chevron-back" size={18} color={palette.text} />
            </Pressable>

            <Pressable
              disabled={loading || refreshing}
              onPress={() => setDialVisible(true)}
              style={[styles.hudPageBtn, { opacity: loading || refreshing ? 0.6 : 1 }]}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '700', color: palette.accent }}>
                {page}
              </Text>
              <Text style={{ fontSize: 12, color: palette.textMuted }}> / {detail.totalPage}</Text>
            </Pressable>

            <Pressable
              disabled={page >= detail.totalPage || loading || refreshing}
              onPress={() => goPage(page + 1)}
              style={[
                styles.hudBtn,
                { opacity: page >= detail.totalPage || loading || refreshing ? 0.35 : 1 },
              ]}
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
                const shareTitle = (detail.title || paramTitle || `贴吧帖子 #${tid}`).trim();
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
                    url: encodeURIComponent(`https://tieba.baidu.com/p/${tid}`),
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
            <Text
              style={{
                fontSize: 12.5,
                fontWeight: '700',
                color: swipeHint.ready ? palette.accent : palette.text,
              }}
            >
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

      {/* Full Sub-Floor Modal — Tall 82% Bottom Sheet, Always-Mounted FlatList */}
      <Modal
        visible={Boolean(subModalFloor)}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closeSubModal}
      >
        <View style={styles.modalRoot}>
          <Pressable style={styles.modalDimBackdrop} onPress={closeSubModal} />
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
                  {modalSubTitle} ({subModalFloor?.subPostCount || 0})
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
                  <Pressable onPress={closeSubModal} hitSlop={8}>
                    <Ionicons name="close" size={22} color={palette.textSecondary} />
                  </Pressable>
                </View>
              </View>

              <View style={styles.subListWrap}>
                <FlatList
                  ref={subListRef}
                  data={visibleModalSubPosts}
                  keyExtractor={(sp) => `${sp.spid || `${sp.authorId}_${sp.time}`}_${subPage}`}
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

                    const openModalSubActions = (explicitImg?: string) => {
                      if (!subModalFloor) return;
                      const fl = subModalFloor;
                      closeSubModal();
                      openSubPostActionSheet(fl, sp, explicitImg);
                    };

                    const openModalSubImage = (imgUrl: string) => {
                      closeSubModal();
                      setViewerUrl(imgUrl);
                    };

                    return (
                      <Pressable
                        onPress={triggerSubReply}
                        onLongPress={() => openModalSubActions()}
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
                          onImagePress={openModalSubImage}
                          onImageLongPress={(imgUrl) => openModalSubActions(imgUrl)}
                          onLinkPress={handleLinkPress}
                          onTextPress={triggerSubReply}
                          onTextLongPress={() => openModalSubActions()}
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
                      {
                        backgroundColor: palette.isDark
                          ? 'rgba(12,16,24,0.45)'
                          : 'rgba(255,255,255,0.55)',
                      },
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
          threadTitle={detail?.title || paramTitle || `帖子 #${tid}`}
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
        threadTitle={detail?.title || paramTitle || ''}
        onClose={() => setReplySheetTarget(null)}
        onSuccess={(msg, info) => {
          showToast(msg);
          if (info?.sentAsSub && info.quotePid) {
            const targetPid = info.quotePid;
            const targetFloor = detailRef.current?.posts.find((p) => p.pid === targetPid);
            if (targetFloor) {
              const existingInline = inlineSubMapRef.current[targetPid];
              const refreshSubPage =
                existingInline && existingInline.page > 0 ? existingInline.page : 1;
              setDetail((prev) =>
                prev
                  ? {
                      ...prev,
                      posts: prev.posts.map((p) =>
                        p.pid === targetPid ? { ...p, subPostCount: p.subPostCount + 1 } : p
                      ),
                    }
                  : prev
              );
              expandInlineSubFloor(targetFloor, refreshSubPage, true);
              return;
            }
          }
          loadPage(pageRef.current, true, false);
        }}
        onExpandFullCompose={(draft, images) => {
          if (replySheetTarget) openFullCompose(replySheetTarget, draft, images);
        }}
        onOpenWebFallback={() => {
          closeSubModal();
          router.push({
            pathname: '/web-view',
            params: {
              url: encodeURIComponent(`https://tieba.baidu.com/p/${tid}`),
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
            if (!isSafeHttpUrl(imgUrl)) {
              showToast('不支持保存该来源的图片地址');
              return;
            }
            const granted = await ensureLegacyGalleryWritePermission();
            if (!granted) {
              showToast('未授予存储权限，无法保存到相册');
              return;
            }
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
          closeSubModal();
          setActionTarget(null);
          router.push({
            pathname: '/web-view',
            params: {
              url: encodeURIComponent(
                buildTiebaReportUrl({
                  tid,
                  pid: t.pid,
                  spid: t.spid,
                  fid: detail?.forumId,
                })
              ),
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
        onAskAi={
          aiConfig.enabled
            ? (t) => {
                closeSubModal();
                setActionTarget(null);
                setAiChatFocusFloor({
                  floorLabel:
                    t.floor === 1 ? '1楼(主楼)' : t.floor && t.floor > 1 ? `${t.floor}楼` : '热评',
                  author: t.authorName,
                  text: t.text,
                  imageUrls: t.imageUrl ? [t.imageUrl] : undefined,
                });
                setAiChatVisible(true);
              }
            : undefined
        }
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
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[styles.pagingTitle, { color: palette.text }]}
                    >
                      翻页手势设置
                    </Text>
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={{ fontSize: 11.5, color: palette.textMuted }}
                    >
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

              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{ fontSize: 11.5, color: palette.textMuted, lineHeight: 17 }}
              >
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
