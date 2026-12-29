import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { useApp } from '@/context/AppContext';

export interface FloorActionTarget {
  kind: 'floor' | 'subpost';
  authorName: string;
  pid: string;
  spid?: string;
  floor?: number;
  text: string;
  imageUrl?: string;
  isSaved?: boolean;
}

interface ActionItem {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color?: string;
  onPress: () => void | Promise<void>;
}

export function FloorActionSheetModal({
  target,
  onClose,
  onAddSticker,
  onSaveImage,
  onCopyText,
  onReply,
  onShare,
  onToggleSave,
  onReport,
  onBlockAuthor,
  onAskAi,
}: {
  target: FloorActionTarget | null;
  onClose: () => void;
  onAddSticker: (imageUrl: string) => Promise<void>;
  onSaveImage: (imageUrl: string) => Promise<void>;
  onCopyText: (text: string) => Promise<void>;
  onReply: (target: FloorActionTarget) => void;
  onShare: (target: FloorActionTarget) => void;
  onToggleSave: () => Promise<void>;
  onReport: (target: FloorActionTarget) => void;
  onBlockAuthor: (target: FloorActionTarget) => void;
  onAskAi?: (target: FloorActionTarget) => void;
}) {
  const insets = useSafeAreaInsets();
  const { palette } = useApp();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const targetGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    targetGenRef.current += 1;
    busyRef.current = false;
    setBusyKey(null);
  }, [target?.kind, target?.pid, target?.spid, target?.imageUrl]);

  if (!target) return null;

  const hasImage = Boolean(target.imageUrl);
  const hasText = Boolean(target.text.trim());

  const handleRequestClose = () => {
    if (busyRef.current || busyKey !== null) return;
    onClose();
  };

  const runAction = async (
    key: string,
    fn: () => void | Promise<void>,
    closeAfter = false
  ) => {
    if (busyRef.current) return;
    const gen = targetGenRef.current;
    busyRef.current = true;
    setBusyKey(key);
    try {
      await fn();
      if (closeAfter && mountedRef.current && targetGenRef.current === gen) {
        busyRef.current = false;
        setBusyKey(null);
        onClose();
        return;
      }
    } catch {
      // Action callbacks surface user-facing feedback; guard against unhandled rejection
    } finally {
      if (mountedRef.current && targetGenRef.current === gen) {
        busyRef.current = false;
        setBusyKey(null);
      }
    }
  };

  const previewLine = (() => {
    const cleanText = target.text.replace(/\s+/g, ' ').trim();
    if (hasImage && !cleanText) return `${target.authorName}：【图片】`;
    if (hasImage && cleanText) return `${target.authorName}：${cleanText.slice(0, 24)} 【图片】`;
    return `${target.authorName}：${cleanText || '（无文字内容）'}`;
  })();

  const row1: ActionItem[] = hasImage
    ? [
        {
          key: 'sticker',
          label: '添加到表情',
          icon: 'happy-outline',
          color: '#EF4444',
          onPress: () =>
            runAction(
              'sticker',
              async () => {
                await onAddSticker(target.imageUrl!);
              },
              true
            ),
        },
        {
          key: 'save_img',
          label: '保存到相册',
          icon: 'download-outline',
          onPress: () =>
            runAction(
              'save_img',
              async () => {
                await onSaveImage(target.imageUrl!);
              },
              true
            ),
        },
        {
          key: 'reply',
          label: '回复',
          icon: 'chatbubble-ellipses-outline',
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onReply(target);
          },
        },
        {
          key: 'share',
          label: '分享',
          icon: 'share-outline',
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onShare(target);
          },
        },
      ]
    : [
        {
          key: 'copy',
          label: '复制',
          icon: 'copy-outline',
          onPress: () =>
            runAction(
              'copy',
              async () => {
                await onCopyText(target.text.trim());
              },
              true
            ),
        },
        {
          key: 'reply',
          label: '回复',
          icon: 'chatbubble-ellipses-outline',
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onReply(target);
          },
        },
        {
          key: 'share',
          label: '分享',
          icon: 'share-outline',
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onShare(target);
          },
        },
        {
          key: 'fav',
          label: target.isSaved ? '已收藏' : '收藏',
          icon: target.isSaved ? 'star' : 'star-outline',
          color: target.isSaved ? palette.gold : undefined,
          onPress: () =>
            runAction(
              'fav',
              async () => {
                await onToggleSave();
              },
              true
            ),
        },
      ];

  const askAiAction: ActionItem[] = onAskAi
    ? [
        {
          key: 'ask_ai',
          label: '问 AI',
          icon: 'sparkles-outline',
          color: palette.accent,
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onAskAi(target);
          },
        },
      ]
    : [];

  const row2: ActionItem[] = hasImage
    ? [
        ...askAiAction,
        ...(hasText
          ? [
              {
                key: 'copy',
                label: '复制文字',
                icon: 'copy-outline' as const,
                onPress: () =>
                  runAction(
                    'copy',
                    async () => {
                      await onCopyText(target.text.trim());
                    },
                    true
                  ),
              },
            ]
          : []),
        {
          key: 'fav',
          label: target.isSaved ? '已收藏' : '收藏',
          icon: target.isSaved ? 'star' : 'star-outline',
          color: target.isSaved ? palette.gold : undefined,
          onPress: () =>
            runAction(
              'fav',
              async () => {
                await onToggleSave();
              },
              true
            ),
        },
        {
          key: 'report',
          label: '举报',
          icon: 'alert-circle-outline',
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onReport(target);
          },
        },
        {
          key: 'block',
          label: '拉黑',
          icon: 'ban-outline',
          color: palette.danger,
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onBlockAuthor(target);
          },
        },
      ]
    : [
        ...askAiAction,
        {
          key: 'report',
          label: '举报',
          icon: 'alert-circle-outline',
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onReport(target);
          },
        },
        {
          key: 'block',
          label: '拉黑',
          icon: 'ban-outline',
          color: palette.danger,
          onPress: () => {
            if (busyRef.current) return;
            onClose();
            onBlockAuthor(target);
          },
        },
      ];

  const renderRow = (items: ActionItem[]) => (
    <View style={styles.actionRow}>
      {items.map((act) => {
        const isBusy = busyKey === act.key;
        const iconColor = act.color || palette.text;
        return (
          <Pressable
            key={act.key}
            disabled={Boolean(busyKey)}
            onPress={act.onPress}
            style={({ pressed }) => [
              styles.actionCell,
              { opacity: pressed ? 0.65 : busyKey && !isBusy ? 0.5 : 1 },
            ]}
          >
            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <Ionicons name={act.icon} size={23} color={iconColor} />
              )}
            </View>
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              numberOfLines={1}
              style={[
                styles.actionLabel,
                { color: act.key === 'block' ? palette.danger : palette.textSecondary },
              ]}
            >
              {act.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleRequestClose}
    >
      <View style={styles.root}>
        <Pressable style={styles.backdrop} onPress={handleRequestClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.modalBg,
              borderTopColor: palette.glassBorder,
              paddingBottom: Math.max(12, insets.bottom + 4),
            },
          ]}
        >
          <View style={styles.previewWrap}>
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              numberOfLines={1}
              style={[styles.previewText, { color: palette.textMuted }]}
            >
              {previewLine}
            </Text>
          </View>

          {renderRow(row1)}

          <View style={[styles.rowDivider, { backgroundColor: palette.divider }]} />

          {renderRow(row2)}

          <Pressable
            disabled={Boolean(busyKey)}
            onPress={handleRequestClose}
            style={({ pressed }) => [
              styles.cancelBtn,
              {
                borderTopColor: palette.divider,
                backgroundColor: pressed ? palette.surfaceAlt : 'transparent',
                opacity: busyKey ? 0.45 : 1,
              },
            ]}
          >
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={[styles.cancelText, { color: palette.text }]}
            >
              取消
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(8, 12, 22, 0.48)',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
  },
  previewWrap: {
    paddingHorizontal: 20,
    paddingBottom: 14,
    alignItems: 'center',
  },
  previewText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 10,
    rowGap: 14,
  },
  actionCell: {
    width: '25%',
    alignItems: 'center',
    gap: 7,
  },
  iconCircle: {
    width: 50,
    height: 50,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
    marginVertical: 2,
  },
  cancelBtn: {
    marginTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
