import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useApp } from '@/context/AppContext';
import { saveImageToGalleryNative } from '../../modules/tieba-cookie-bridge';

export function ImageViewerModal({
  url,
  onClose,
}: {
  url: string | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { addFavoriteSticker } = useApp();
  const [saving, setSaving] = useState<'gallery' | 'sticker' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!url) return null;

  const showFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => {
      setFeedback((cur) => (cur === msg ? null : cur));
    }, 2200);
  };

  const handleSaveGallery = async () => {
    if (saving) return;
    setSaving('gallery');
    try {
      await saveImageToGalleryNative(url);
      showFeedback('已保存到系统相册 (TiebaLiquid)');
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(null);
    }
  };

  const handleAddSticker = async () => {
    if (saving) return;
    setSaving('sticker');
    try {
      const res = await addFavoriteSticker(url);
      showFeedback(res.duplicate ? '已在收藏表情库中' : '已添加到 ❤️ 收藏表情库');
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : '添加失败');
    } finally {
      setSaving(null);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          onPress={onClose}
          style={[styles.closeBtn, { top: Math.max(16, insets.top + 10) }]}
          hitSlop={12}
        >
          <Ionicons name="close" size={24} color="#FFFFFF" />
        </Pressable>

        <Pressable onPress={onClose} style={styles.imgHost}>
          <ExpoImage
            source={{ uri: url }}
            style={styles.img}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        </Pressable>

        {feedback ? (
          <View
            pointerEvents="none"
            style={[styles.feedbackPill, { bottom: Math.max(82, insets.bottom + 72) }]}
          >
            <Text style={styles.feedbackText}>{feedback}</Text>
          </View>
        ) : null}

        <View style={[styles.actionBar, { bottom: Math.max(22, insets.bottom + 14) }]}>
          <Pressable
            disabled={Boolean(saving)}
            onPress={handleSaveGallery}
            style={({ pressed }) => [
              styles.actionPill,
              { opacity: pressed ? 0.72 : 1 },
            ]}
          >
            {saving === 'gallery' ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons name="download-outline" size={16} color="#FFFFFF" />
            )}
            <Text style={styles.actionText}>保存到相册</Text>
          </Pressable>

          <Pressable
            disabled={Boolean(saving)}
            onPress={handleAddSticker}
            style={({ pressed }) => [
              styles.actionPill,
              { opacity: pressed ? 0.72 : 1 },
            ]}
          >
            {saving === 'sticker' ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons name="heart" size={16} color="#FB7185" />
            )}
            <Text style={styles.actionText}>添加到表情</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 10, 20, 0.94)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeBtn: {
    position: 'absolute',
    right: 16,
    zIndex: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imgHost: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  img: {
    width: '100%',
    height: '82%',
  },
  feedbackPill: {
    position: 'absolute',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  feedbackText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  actionBar: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  actionText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
