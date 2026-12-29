import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { TIEBA_OFFICIAL_EMOJIS } from '@/constants/tiebaEmojis';
import { useApp } from '@/context/AppContext';
import type { TiebaFavoriteSticker } from '@/types/tieba';

export type EmojiPanelTab = 'emoji' | 'favorite';

export function EmojiStickerPanel({
  activeTab,
  onChangeTab,
  onSelectEmojiToken,
  onSelectSticker,
  onBackspace,
  height = 248,
}: {
  activeTab: EmojiPanelTab;
  onChangeTab: (tab: EmojiPanelTab) => void;
  onSelectEmojiToken: (token: string) => void;
  onSelectSticker: (sticker: TiebaFavoriteSticker) => void;
  onBackspace?: () => void;
  height?: number;
}) {
  const { palette, favoriteStickers, addFavoriteSticker, removeFavoriteSticker } = useApp();
  const [importing, setImporting] = useState(false);
  const importingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleImportFromGallery = async () => {
    if (importingRef.current) return;
    importingRef.current = true;
    if (mountedRef.current) setImporting(true);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        if (mountedRef.current) {
          Alert.alert('需要相册权限', '请授予相册访问权限以导入收藏表情包。');
        }
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 6,
        quality: 0.9,
      });
      if (res.canceled || !res.assets?.length) return;

      const seenUris = new Set<string>();
      const uniqueAssets = res.assets.filter((asset) => {
        const uri = asset.uri?.trim();
        if (!uri || seenUris.has(uri)) return false;
        seenUris.add(uri);
        return true;
      });

      let addedCount = 0;
      let duplicateCount = 0;
      let failedCount = 0;
      for (const asset of uniqueAssets) {
        try {
          const r = await addFavoriteSticker(asset.uri, {
            width: asset.width,
            height: asset.height,
          });
          if (r.duplicate) duplicateCount += 1;
          else addedCount += 1;
        } catch {
          failedCount += 1;
        }
      }
      if (mountedRef.current && addedCount === 0) {
        Alert.alert(
          '提示',
          failedCount > 0 && duplicateCount === 0
            ? '读取所选图片失败，请重试。'
            : '所选图片已在收藏表情库中或读取失败。'
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        Alert.alert('导入失败', err instanceof Error ? err.message : '请重试');
      }
    } finally {
      importingRef.current = false;
      if (mountedRef.current) setImporting(false);
    }
  };

  const confirmRemoveSticker = (sticker: TiebaFavoriteSticker) => {
    Alert.alert('删除收藏表情', '确定从本机收藏表情库中移除这张图片吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          removeFavoriteSticker(sticker.id).catch(() => undefined);
        },
      },
    ]);
  };

  return (
    <View
      style={[
        styles.container,
        {
          height,
          backgroundColor: palette.surface,
          borderTopColor: palette.divider,
        },
      ]}
    >
      {activeTab === 'emoji' ? (
        <ScrollView
          style={styles.gridScroll}
          contentContainerStyle={styles.emojiGrid}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
        >
          {TIEBA_OFFICIAL_EMOJIS.map((em) => (
            <Pressable
              key={em.id}
              onPress={() => onSelectEmojiToken(em.token)}
              style={({ pressed }) => [
                styles.emojiCell,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
              ]}
            >
              <ExpoImage
                source={{ uri: em.url }}
                style={styles.emojiImg}
                contentFit="contain"
                cachePolicy="memory-disk"
              />
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.gridScroll}
          contentContainerStyle={styles.stickerGrid}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
        >
          <Pressable
            disabled={importing}
            onPress={handleImportFromGallery}
            style={({ pressed }) => [
              styles.addStickerTile,
              {
                borderColor: palette.glassBorder,
                backgroundColor: pressed ? palette.accentSoft : palette.surfaceAlt,
                opacity: importing ? 0.65 : 1,
              },
            ]}
          >
            {importing ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : (
              <>
                <Ionicons name="add" size={26} color={palette.accent} />
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ fontSize: 10.5, fontWeight: '700', color: palette.textSecondary }}
                >
                  相册导入
                </Text>
              </>
            )}
          </Pressable>

          {favoriteStickers.map((stk) => (
            <Pressable
              key={stk.id}
              onPress={() => onSelectSticker(stk)}
              onLongPress={() => confirmRemoveSticker(stk)}
              style={({ pressed }) => [
                styles.stickerTile,
                {
                  borderColor: palette.glassBorder,
                  backgroundColor: palette.surfaceAlt,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <ExpoImage
                source={{ uri: stk.localUri }}
                style={styles.stickerImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            </Pressable>
          ))}

          {favoriteStickers.length === 0 ? (
            <View style={styles.emptyStickerHint}>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{ fontSize: 12, color: palette.textMuted, lineHeight: 18 }}
              >
                点左侧「+」从相册导入常用表情包，或在帖内长按任意图片选「添加到表情」，本机永久保存～
              </Text>
            </View>
          ) : (
            <View style={styles.stickerFooterHint}>
              <Text style={{ fontSize: 11, color: palette.textMuted }}>
                点击表情包即可附带发送 · 长按可删除（本机永久保存）
              </Text>
            </View>
          )}
        </ScrollView>
      )}

      {/* Bottom Tab Switcher Bar (Official-style 😊 / ❤️ + ⌫) */}
      <View
        style={[
          styles.tabBar,
          {
            borderTopColor: palette.divider,
            backgroundColor: palette.card,
          },
        ]}
      >
        <View style={styles.tabGroup}>
          <Pressable
            onPress={() => onChangeTab('emoji')}
            style={[
              styles.tabBtn,
              activeTab === 'emoji' ? { backgroundColor: palette.accentSoft } : null,
            ]}
          >
            <Ionicons
              name={activeTab === 'emoji' ? 'happy' : 'happy-outline'}
              size={20}
              color={activeTab === 'emoji' ? palette.accent : palette.textSecondary}
            />
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{
                fontSize: 12,
                fontWeight: activeTab === 'emoji' ? '700' : '600',
                color: activeTab === 'emoji' ? palette.accent : palette.textSecondary,
              }}
            >
              黄豆
            </Text>
          </Pressable>

          <Pressable
            onPress={() => onChangeTab('favorite')}
            style={[
              styles.tabBtn,
              activeTab === 'favorite' ? { backgroundColor: 'rgba(239, 68, 68, 0.14)' } : null,
            ]}
          >
            <Ionicons
              name={activeTab === 'favorite' ? 'heart' : 'heart-outline'}
              size={19}
              color={activeTab === 'favorite' ? '#EF4444' : palette.textSecondary}
            />
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{
                fontSize: 12,
                fontWeight: activeTab === 'favorite' ? '700' : '600',
                color: activeTab === 'favorite' ? '#EF4444' : palette.textSecondary,
              }}
            >
              收藏{favoriteStickers.length > 0 ? ` (${favoriteStickers.length})` : ''}
            </Text>
          </Pressable>
        </View>

        {onBackspace ? (
          <Pressable
            onPress={onBackspace}
            hitSlop={8}
            style={({ pressed }) => [
              styles.backspaceBtn,
              {
                backgroundColor: pressed ? palette.surfaceAlt : 'transparent',
              },
            ]}
          >
            <Ionicons name="backspace-outline" size={21} color={palette.textSecondary} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  gridScroll: {
    flex: 1,
  },
  emojiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  emojiCell: {
    width: '14.285%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  emojiImg: {
    width: 30,
    height: 30,
  },
  stickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 10,
    paddingVertical: 10,
    columnGap: 6,
    rowGap: 8,
  },
  addStickerTile: {
    flexBasis: '23%',
    flexGrow: 0,
    flexShrink: 0,
    aspectRatio: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  stickerTile: {
    flexBasis: '23%',
    flexGrow: 0,
    flexShrink: 0,
    aspectRatio: 1,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  stickerImg: {
    width: '100%',
    height: '100%',
  },
  emptyStickerHint: {
    flex: 1,
    minWidth: '65%',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  stickerFooterHint: {
    width: '100%',
    alignItems: 'center',
    paddingTop: 4,
  },
  tabBar: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tabGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
  },
  backspaceBtn: {
    width: 40,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
