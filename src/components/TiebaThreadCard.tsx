import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { useRouter } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { formatCount, formatTiebaTime } from '@/services/tiebaHelpers';
import type { TiebaThreadItem } from '@/types/tieba';

interface TiebaThreadCardProps {
  item: TiebaThreadItem;
  showBarBadge?: boolean;
  onPress: () => void;
  onBarPress?: (kw: string) => void;
  onDislikePress?: () => void;
}

function TiebaThreadCardInner({
  item,
  showBarBadge = true,
  onPress,
  onBarPress,
  onDislikePress,
}: TiebaThreadCardProps) {
  const router = useRouter();
  const { palette } = useApp();
  const isHot = item.replyNum >= 100;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        getCardShadow(palette, 'sm'),
        {
          backgroundColor: pressed ? palette.surfaceAlt : palette.card,
          borderColor: item.isTop ? palette.accent : palette.glassBorder,
        },
      ]}
    >
      {/* Top Bar & Badges Row */}
      <View style={styles.topRow}>
        <View style={styles.topLeft}>
          {showBarBadge && item.forumName ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                onBarPress?.(item.forumName);
              }}
              hitSlop={6}
              style={[
                styles.barPill,
                { backgroundColor: palette.accentSoft, borderColor: palette.glassBorder },
              ]}
            >
              {item.forumAvatar ? (
                <ExpoImage
                  source={{ uri: item.forumAvatar }}
                  style={styles.barMiniIcon}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
              ) : (
                <Ionicons name="snow-outline" size={11} color={palette.accent} />
              )}
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={[styles.barPillText, { color: palette.accent }]}
                numberOfLines={1}
              >
                {item.forumName}吧
              </Text>
            </Pressable>
          ) : null}

          {item.isTop ? (
            <View style={[styles.badge, { backgroundColor: palette.badgeTopSoft }]}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.badgeText, { color: palette.badgeTop }]}>
                置顶
              </Text>
            </View>
          ) : null}
          {item.isGood ? (
            <View style={[styles.badge, { backgroundColor: palette.badgeGoodSoft }]}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.badgeText, { color: palette.badgeGood }]}>
                精品
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.topRight}>
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.timeText, { color: palette.textMuted }]}>
            {formatTiebaTime(item.lastTime || item.createTime)}
          </Text>
          {onDislikePress ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                onDislikePress();
              }}
              hitSlop={8}
              style={styles.dislikeBtn}
            >
              <Ionicons name="close" size={14} color={palette.textMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Title */}
      <Text
        {...ANDROID_SAFE_TEXT_PROPS}
        style={[
          styles.title,
          { color: palette.text, fontWeight: item.isTop ? '700' : '500' },
        ]}
        numberOfLines={2}
      >
        {item.title}
      </Text>

      {/* Abstract snippet */}
      {item.abstractText ? (
        <Text
          {...ANDROID_SAFE_TEXT_PROPS}
          style={[styles.abstract, { color: palette.textSecondary }]}
          numberOfLines={2}
        >
          {item.abstractText}
        </Text>
      ) : null}

      {/* 1-3 Pure Image Thumbnails */}
      {item.previewImages.length > 0 ? (
        <View style={styles.previewRow}>
          {item.previewImages.slice(0, 3).map((imgUrl, idx, arr) => {
            const count = arr.length;
            const extra =
              idx === 2 && item.totalImageCount > 3 ? item.totalImageCount - 3 : 0;
            return (
              <View
                key={`${item.tid}_img_${idx}`}
                style={[
                  count === 1
                    ? styles.imgSingle
                    : count === 2
                      ? styles.imgDouble
                      : styles.imgTriple,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
                ]}
              >
                <ExpoImage
                  source={{ uri: imgUrl }}
                  style={styles.imgFill}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={100}
                />
                {extra > 0 ? (
                  <View style={styles.moreBadge}>
                    <Text style={styles.moreBadgeText}>+{extra}</Text>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Footer Author & Stats */}
      <View style={styles.footerRow}>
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
          style={({ pressed }) => [styles.authorBox, { opacity: pressed ? 0.68 : 1 }]}
        >
          {item.authorAvatar ? (
            <ExpoImage
              source={{ uri: item.authorAvatar }}
              style={styles.authorAvatar}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
          ) : (
            <View style={[styles.authorDot, { backgroundColor: palette.surfaceAlt }]}>
              <Ionicons name="person" size={9} color={palette.textMuted} />
            </View>
          )}
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={[styles.authorName, { color: palette.textSecondary }]}
            numberOfLines={1}
          >
            {item.authorName}
          </Text>
          {item.authorLevel ? (
            <View style={[styles.lvPill, { backgroundColor: palette.cyanSoft }]}>
              <Text style={[styles.lvText, { color: palette.cyan }]}>Lv.{item.authorLevel}</Text>
            </View>
          ) : null}
        </Pressable>

        <View style={styles.statsRow}>
          {item.agreeNum > 0 ? (
            <View style={[styles.statPill, { backgroundColor: palette.surfaceAlt }]}>
              <Ionicons name="thumbs-up-outline" size={11} color={palette.textMuted} />
              <Text style={[styles.statText, { color: palette.textMuted }]}>
                {formatCount(item.agreeNum)}
              </Text>
            </View>
          ) : null}
          <View
            style={[
              styles.statPill,
              { backgroundColor: isHot ? palette.accentSoft : palette.surfaceAlt },
            ]}
          >
            <Ionicons
              name={isHot ? 'flame' : 'chatbubble-ellipses-outline'}
              size={11}
              color={isHot ? palette.accent : palette.textSecondary}
            />
            <Text
              style={[
                styles.statText,
                { color: isHot ? palette.accent : palette.textSecondary },
              ]}
            >
              {formatCount(item.replyNum)}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

export const TiebaThreadCard = React.memo(TiebaThreadCardInner);

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginVertical: 5,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 7,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  topLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  barPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 170,
    overflow: 'hidden',
  },
  barMiniIcon: {
    width: 14,
    height: 14,
    borderRadius: 4,
    flexShrink: 0,
  },
  barPillText: {
    fontSize: 11,
    fontWeight: '700',
    paddingRight: 2,
    flexShrink: 1,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
    paddingRight: 1,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dislikeBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeText: {
    fontSize: 11,
  },
  title: {
    fontSize: 15.5,
    lineHeight: 22,
  },
  abstract: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  previewRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 2,
  },
  imgSingle: {
    width: '64%',
    height: 146,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  imgDouble: {
    flex: 1,
    height: 116,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  imgTriple: {
    flex: 1,
    height: 94,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  imgFill: {
    width: '100%',
    height: '100%',
  },
  moreBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: 'rgba(10, 18, 32, 0.74)',
  },
  moreBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '700',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 1,
  },
  authorBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  authorAvatar: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  authorDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorName: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
    paddingRight: 2,
  },
  lvPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  lvText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  statText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
