import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AiPolishBar } from '@/components/AiPolishBar';
import { EmojiStickerPanel, type EmojiPanelTab } from '@/components/EmojiStickerPanel';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { deleteLastEmojiOrChar } from '@/constants/tiebaEmojis';
import { useApp } from '@/context/AppContext';
import { TiebaApiError, tiebaApi } from '@/services/tiebaApi';
import { appendTiebaPicturesToContent } from '@/services/tiebaHelpers';
import type { TiebaFavoriteSticker, TiebaUploadedImage } from '@/types/tieba';
import { copyTextNative } from '../../modules/tieba-cookie-bridge';

export interface ReplySheetTarget {
  mode: 'reply' | 'subreply';
  quotePid?: string;
  replySpid?: string;
  replyToAuthor?: string;
  quotePreview?: string;
  floor?: number;
}

interface PendingImage {
  id: string;
  uri: string;
  width?: number;
  height?: number;
  mimeType?: string;
  fileName?: string;
}

export function ReplySheetModal({
  visible,
  target,
  kw,
  fid,
  tid,
  threadTitle,
  onClose,
  onSuccess,
  onExpandFullCompose,
  onOpenWebFallback,
}: {
  visible: boolean;
  target: ReplySheetTarget | null;
  kw: string;
  fid?: string;
  tid: string;
  threadTitle?: string;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onExpandFullCompose: (draft: string) => void;
  onOpenWebFallback: (draft: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { palette, session, favoriteStickers } = useApp();
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const [content, setContent] = useState('');
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<EmojiPanelTab>('emoji');
  const [submitting, setSubmitting] = useState(false);
  const [statusText, setStatusText] = useState('');

  useEffect(() => {
    if (visible) {
      setPanelOpen(false);
      setStatusText('');
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [visible, target?.quotePid, target?.replySpid, target?.mode]);

  if (!target) return null;

  const isSubReply = target.mode === 'subreply' && Boolean(target.quotePid);
  const placeholder = target.replyToAuthor
    ? `回复 ${target.replyToAuthor}`
    : target.floor && target.floor > 1
      ? `回复 ${target.floor}楼`
      : '发表友善评论…';

  const canSubmit = (content.trim().length > 0 || pendingImages.length > 0) && !submitting;

  const handlePickImages = async () => {
    try {
      const remaining = Math.max(0, 6 - pendingImages.length);
      if (remaining <= 0) {
        Alert.alert('已达上限', '单条回复最多附带 6 张图片。');
        return;
      }
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('需要相册权限', '请授予相册权限以选择图片。');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.88,
      });
      if (res.canceled || !res.assets?.length) return;
      const added: PendingImage[] = res.assets
        .filter((a) => Boolean(a.uri))
        .map((a, idx) => ({
          id: `img_${Date.now()}_${idx}`,
          uri: a.uri,
          width: a.width,
          height: a.height,
          mimeType: a.mimeType ?? undefined,
          fileName: a.fileName ?? undefined,
        }));
      setPendingImages((prev) => [...prev, ...added].slice(0, 6));
    } catch (err) {
      Alert.alert('选图失败', err instanceof Error ? err.message : '请重试');
    }
  };

  const handleAttachSticker = (stk: TiebaFavoriteSticker) => {
    setPendingImages((prev) => {
      if (prev.length >= 6) {
        Alert.alert('已达上限', '单条回复最多附带 6 张图片/表情包。');
        return prev;
      }
      if (prev.some((p) => p.uri === stk.localUri)) return prev;
      return [
        ...prev,
        {
          id: `stk_${stk.id}_${Date.now()}`,
          uri: stk.localUri,
          width: stk.width,
          height: stk.height,
          mimeType: stk.mimeType,
        },
      ];
    });
  };

  const performSubmit = async (forceMainFloor = false) => {
    if (!session?.bduss) {
      Alert.alert('请先登录', '发表回复需要登录百度贴吧账号。');
      return;
    }

    const sendAsSub = isSubReply && !forceMainFloor;
    setSubmitting(true);
    try {
      const uploadedPics: TiebaUploadedImage[] = [];
      if (pendingImages.length > 0) {
        for (let i = 0; i < pendingImages.length; i++) {
          const img = pendingImages[i];
          setStatusText(`上传图片 ${i + 1}/${pendingImages.length}…`);
          const up = await tiebaApi.uploadPicture({
            session,
            uri: img.uri,
            fileName: img.fileName,
            mimeType: img.mimeType,
            fid,
            width: img.width,
            height: img.height,
          });
          uploadedPics.push(up);
        }
      }

      const finalBody = appendTiebaPicturesToContent(content, uploadedPics);
      if (!finalBody) {
        setSubmitting(false);
        return;
      }

      setStatusText('正在发送…');
      if (sendAsSub && target.quotePid) {
        await tiebaApi.replyToSubFloor({
          session,
          kw,
          fid,
          tid,
          quotePid: target.quotePid,
          replySpid: target.replySpid,
          replyToAuthor: target.replyToAuthor,
          content: finalBody,
        });
      } else {
        await tiebaApi.replyToThread({
          session,
          kw,
          fid,
          tid,
          content: finalBody,
        });
      }

      setContent('');
      setPendingImages([]);
      setPanelOpen(false);
      onClose();
      onSuccess(sendAsSub ? '楼中楼回复已发送' : '回帖已发送');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '发送失败，请稍后重试';
      const isVerify = err instanceof TiebaApiError && err.needsWebVerify;
      Alert.alert(
        isVerify ? '百度需要人机验证或图床受限' : '发送未成功',
        `${msg}\n\n你的文字草稿已保留，可直接复制并在内置已登录原帖网页完成发送。`,
        [
          { text: '继续编辑', style: 'cancel' },
          {
            text: '复制并去内置网页发送',
            onPress: async () => {
              const draft = content.trim();
              if (draft) await copyTextNative(draft).catch(() => undefined);
              onClose();
              onOpenWebFallback(draft);
            },
          },
        ]
      );
    } finally {
      setSubmitting(false);
      setStatusText('');
    }
  };

  const handleSubmitPress = () => {
    if (!canSubmit) return;
    if (isSubReply && pendingImages.length > 0) {
      Alert.alert(
        '楼中楼附带图片提示',
        '百度贴吧协议对楼中楼直接插大图有限制，建议作为主帖新楼层带图回复，或在内置网页原帖发送。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '改为主帖带图回复',
            onPress: () => performSubmit(true),
          },
          {
            text: '仍尝试直发楼中楼',
            onPress: () => performSubmit(false),
          },
        ]
      );
      return;
    }
    performSubmit(false);
  };

  const toggleEmojiPanel = (targetTab: EmojiPanelTab) => {
    if (panelOpen && panelTab === targetTab) {
      setPanelOpen(false);
      setTimeout(() => inputRef.current?.focus(), 60);
    } else {
      Keyboard.dismiss();
      setPanelTab(targetTab);
      setPanelOpen(true);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={styles.backdrop} onPress={onClose} />

        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.modalBg,
              borderTopColor: palette.glassBorder,
              paddingBottom: panelOpen ? 0 : Math.max(8, insets.bottom),
            },
          ]}
        >
          {/* Sheet Header */}
          <View style={styles.headerRow}>
            <View style={{ width: 32 }} />
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={[styles.headerTitle, { color: palette.text }]}
              numberOfLines={1}
            >
              发表评论
            </Text>
            <Pressable
              onPress={() => {
                const draft = content;
                onClose();
                onExpandFullCompose(draft);
              }}
              hitSlop={10}
              style={styles.expandBtn}
            >
              <Ionicons name="scan-outline" size={18} color={palette.textSecondary} />
            </Pressable>
          </View>

          {/* Quick Favorite Sticker Strip (just like official Tieba when user has saved stickers!) */}
          {favoriteStickers.length > 0 && !panelOpen ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              contentContainerStyle={styles.quickStickerStrip}
            >
              {favoriteStickers.slice(0, 12).map((stk) => (
                <Pressable
                  key={stk.id}
                  onPress={() => handleAttachSticker(stk)}
                  style={({ pressed }) => [
                    styles.quickStickerItem,
                    {
                      borderColor: palette.glassBorder,
                      backgroundColor: palette.surfaceAlt,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <ExpoImage
                    source={{ uri: stk.localUri }}
                    style={styles.quickStickerImg}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          {/* Pending Image Attachments Strip */}
          {pendingImages.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              contentContainerStyle={styles.attachStrip}
            >
              {pendingImages.map((img) => (
                <View key={img.id} style={styles.attachWrap}>
                  <ExpoImage
                    source={{ uri: img.uri }}
                    style={[styles.attachThumb, { borderColor: palette.glassBorder }]}
                    contentFit="cover"
                  />
                  <Pressable
                    onPress={() =>
                      setPendingImages((prev) => prev.filter((p) => p.id !== img.id))
                    }
                    style={styles.attachRemoveBtn}
                    hitSlop={6}
                  >
                    <Ionicons name="close" size={12} color="#FFFFFF" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : null}

          {/* Rounded Comment Input */}
          <View
            style={[
              styles.inputBox,
              {
                backgroundColor: palette.surfaceAlt,
                borderColor: palette.glassBorder,
              },
            ]}
          >
            <TextInput
              ref={inputRef}
              value={content}
              onChangeText={setContent}
              onFocus={() => setPanelOpen(false)}
              placeholder={placeholder}
              placeholderTextColor={palette.textMuted}
              multiline
              maxLength={2000}
              style={[styles.input, { color: palette.text }]}
            />
          </View>

          <AiPolishBar
            compact
            draft={content}
            onApplyDraft={setContent}
            threadTitle={threadTitle}
            quotePreview={target.quotePreview}
            onOpenSettingsOverride={() => {
              onClose();
              router.push('/ai-settings' as any);
            }}
          />

          {/* Official-style Action Toolbar: 🖼️ + 😊 + ❤️ + @ + 发表 */}
          <View style={styles.toolbarRow}>
            <View style={styles.toolbarLeft}>
              <Pressable
                onPress={handlePickImages}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                ]}
              >
                <Ionicons
                  name="image-outline"
                  size={23}
                  color={pendingImages.length > 0 ? palette.accent : palette.textSecondary}
                />
              </Pressable>

              <Pressable
                onPress={() => toggleEmojiPanel('emoji')}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                ]}
              >
                <Ionicons
                  name={panelOpen && panelTab === 'emoji' ? 'keypad-outline' : 'happy-outline'}
                  size={23}
                  color={panelOpen && panelTab === 'emoji' ? palette.accent : palette.textSecondary}
                />
              </Pressable>

              <Pressable
                onPress={() => toggleEmojiPanel('favorite')}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                ]}
              >
                <Ionicons
                  name={panelOpen && panelTab === 'favorite' ? 'heart' : 'heart-outline'}
                  size={22}
                  color={panelOpen && panelTab === 'favorite' ? '#EF4444' : palette.textSecondary}
                />
              </Pressable>

              <Pressable
                onPress={() => setContent((prev) => `${prev}@`)}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                ]}
              >
                <Ionicons name="at-outline" size={22} color={palette.textSecondary} />
              </Pressable>
            </View>

            <View style={styles.toolbarRight}>
              {statusText ? (
                <Text style={{ fontSize: 11.5, color: palette.textMuted, marginRight: 6 }}>
                  {statusText}
                </Text>
              ) : null}
              <Pressable
                disabled={!canSubmit}
                onPress={handleSubmitPress}
                style={[
                  styles.publishPill,
                  {
                    backgroundColor: canSubmit ? palette.accent : palette.accentSoft,
                    opacity: submitting ? 0.75 : 1,
                  },
                ]}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color={palette.accentText} />
                ) : (
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={{
                      fontSize: 13.5,
                      fontWeight: '700',
                      color: canSubmit ? palette.accentText : palette.accent,
                    }}
                  >
                    发表
                  </Text>
                )}
              </Pressable>
            </View>
          </View>

          {/* Integrated Emoji & ❤️ Favorite Sticker Drawer */}
          {panelOpen ? (
            <View style={{ paddingBottom: Math.max(4, insets.bottom) }}>
              <EmojiStickerPanel
                activeTab={panelTab}
                onChangeTab={setPanelTab}
                onSelectEmojiToken={(token) => setContent((prev) => `${prev}${token}`)}
                onSelectSticker={handleAttachSticker}
                onBackspace={() => setContent((prev) => deleteLastEmojiOrChar(prev))}
                height={252}
              />
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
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
    backgroundColor: 'rgba(8, 12, 22, 0.42)',
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    flex: 1,
  },
  expandBtn: {
    width: 32,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickStickerStrip: {
    paddingHorizontal: 14,
    paddingBottom: 8,
    gap: 8,
  },
  quickStickerItem: {
    width: 58,
    height: 58,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  quickStickerImg: {
    width: '100%',
    height: '100%',
  },
  attachStrip: {
    paddingHorizontal: 14,
    paddingBottom: 8,
    gap: 8,
  },
  attachWrap: {
    position: 'relative',
  },
  attachThumb: {
    width: 62,
    height: 62,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  attachRemoveBtn: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputBox: {
    marginHorizontal: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 74,
    maxHeight: 132,
  },
  input: {
    fontSize: 14.5,
    lineHeight: 21,
    minHeight: 56,
    maxHeight: 112,
    textAlignVertical: 'top',
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  toolbarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toolIconBtn: {
    width: 38,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbarRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  publishPill: {
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: 18,
    minWidth: 66,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
