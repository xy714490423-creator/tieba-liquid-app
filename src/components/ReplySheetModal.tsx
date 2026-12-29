import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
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

export interface ReplyPendingImage {
  id: string;
  uri: string;
  width?: number;
  height?: number;
  mimeType?: string;
  fileName?: string;
}

interface TargetDraftEntry {
  content: string;
  images: ReplyPendingImage[];
}

const MAX_REPLY_IMAGES = 6;
const MAX_REPLY_LENGTH = 2000;
const MAX_CACHED_DRAFTS = 24;

function buildDraftKey(tid: string, target: ReplySheetTarget | null): string {
  if (!target) return '';
  return `${tid}:${target.mode}:${target.quotePid || ''}:${target.replySpid || ''}`;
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
  onSuccess: (msg: string, info?: { sentAsSub: boolean; quotePid?: string }) => void;
  onExpandFullCompose: (draft: string, images: ReplyPendingImage[]) => void;
  onOpenWebFallback: (draft: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { palette, session, favoriteStickers } = useApp();
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const [content, setContent] = useState('');
  const [pendingImages, setPendingImages] = useState<ReplyPendingImage[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<EmojiPanelTab>('emoji');
  const [submitting, setSubmitting] = useState(false);
  const [statusText, setStatusText] = useState('');

  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const pickingRef = useRef(false);
  const draftMapRef = useRef<Map<string, TargetDraftEntry>>(new Map());
  const activeDraftKeyRef = useRef('');
  const contentRef = useRef(content);
  const pendingImagesRef = useRef(pendingImages);
  const selectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const ignoreNextSelectionRef = useRef(false);
  const keyboardVisibleRef = useRef(false);
  const pendingPanelTabRef = useRef<EmojiPanelTab | null>(null);
  const panelOpenRef = useRef(panelOpen);
  panelOpenRef.current = panelOpen;

  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const draftKey = buildDraftKey(tid, target);

  const clearTimers = useCallback(() => {
    if (focusTimerRef.current !== null) {
      clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
    if (panelSwitchTimerRef.current !== null) {
      clearTimeout(panelSwitchTimerRef.current);
      panelSwitchTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, [clearTimers]);

  // Clear isolated drafts when switching to a different thread
  useEffect(() => {
    draftMapRef.current.clear();
  }, [tid]);

  // Track Android/iOS keyboard visibility to eliminate keyboard <-> emoji panel height jitter
  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      keyboardVisibleRef.current = true;
      pendingPanelTabRef.current = null;
      if (panelSwitchTimerRef.current !== null) {
        clearTimeout(panelSwitchTimerRef.current);
        panelSwitchTimerRef.current = null;
      }
      if (panelOpenRef.current && mountedRef.current) {
        setPanelOpen(false);
      }
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      keyboardVisibleRef.current = false;
      if (pendingPanelTabRef.current && mountedRef.current) {
        const nextTab = pendingPanelTabRef.current;
        pendingPanelTabRef.current = null;
        if (panelSwitchTimerRef.current !== null) {
          clearTimeout(panelSwitchTimerRef.current);
          panelSwitchTimerRef.current = null;
        }
        setPanelTab(nextTab);
        setPanelOpen(true);
      }
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const persistCurrentDraft = useCallback(
    (nextContent: string, nextImages: ReplyPendingImage[]) => {
      const key = activeDraftKeyRef.current;
      if (!key) return;
      if (!nextContent && nextImages.length === 0) {
        draftMapRef.current.delete(key);
        return;
      }
      draftMapRef.current.set(key, { content: nextContent, images: nextImages });
      if (draftMapRef.current.size > MAX_CACHED_DRAFTS) {
        const oldest = draftMapRef.current.keys().next().value;
        if (oldest && oldest !== key) {
          draftMapRef.current.delete(oldest);
        }
      }
    },
    []
  );

  const updateContentState = useCallback(
    (nextContent: string, nextCursor?: number) => {
      contentRef.current = nextContent;
      setContent(nextContent);
      persistCurrentDraft(nextContent, pendingImagesRef.current);
      if (typeof nextCursor === 'number') {
        const clamped = Math.max(0, Math.min(nextContent.length, nextCursor));
        selectionRef.current = { start: clamped, end: clamped };
        if (inputRef.current?.isFocused?.()) {
          ignoreNextSelectionRef.current = true;
          requestAnimationFrame(() => {
            try {
              inputRef.current?.setSelection?.(clamped, clamped);
            } catch {
              // ignore native setSelection errors
            }
            ignoreNextSelectionRef.current = false;
          });
        }
      }
    },
    [persistCurrentDraft]
  );

  const updateImagesState = useCallback(
    (nextImages: ReplyPendingImage[]) => {
      pendingImagesRef.current = nextImages;
      setPendingImages(nextImages);
      persistCurrentDraft(contentRef.current, nextImages);
    },
    [persistCurrentDraft]
  );

  const clearDraftForKey = useCallback((key: string) => {
    if (key) {
      draftMapRef.current.delete(key);
    }
    contentRef.current = '';
    pendingImagesRef.current = [];
    selectionRef.current = { start: 0, end: 0 };
    setContent('');
    setPendingImages([]);
    setPanelOpen(false);
    setStatusText('');
  }, []);

  // Isolate drafts strictly per `${tid}:${mode}:${quotePid}:${replySpid}`
  useEffect(() => {
    clearTimers();
    pendingPanelTabRef.current = null;
    if (visible && draftKey) {
      activeDraftKeyRef.current = draftKey;
      const saved = draftMapRef.current.get(draftKey);
      const restoredContent = saved?.content ?? '';
      const restoredImages = saved?.images ?? [];
      contentRef.current = restoredContent;
      pendingImagesRef.current = restoredImages;
      selectionRef.current = { start: restoredContent.length, end: restoredContent.length };
      setContent(restoredContent);
      setPendingImages(restoredImages);
      setPanelOpen(false);
      setStatusText('');
      focusTimerRef.current = setTimeout(() => {
        focusTimerRef.current = null;
        if (mountedRef.current && !submittingRef.current) {
          inputRef.current?.focus();
        }
      }, 120);
      return () => {
        clearTimers();
      };
    } else if (!visible) {
      setPanelOpen(false);
      setStatusText('');
    }
  }, [visible, draftKey, clearTimers]);

  if (!target) return null;

  const isSubReply = target.mode === 'subreply' && Boolean(target.quotePid);
  const placeholder = target.replyToAuthor
    ? `回复 ${target.replyToAuthor}`
    : target.floor && target.floor > 1
      ? `回复 ${target.floor}楼`
      : '发表友善评论…';

  const canSubmit = (content.trim().length > 0 || pendingImages.length > 0) && !submitting;

  const handleRequestClose = () => {
    if (submittingRef.current) return;
    clearTimers();
    pendingPanelTabRef.current = null;
    Keyboard.dismiss();
    setPanelOpen(false);
    onClose();
  };

  const insertAtCursor = (token: string) => {
    if (submittingRef.current) return;
    const cur = contentRef.current;
    const sel = selectionRef.current;
    const start = Math.max(0, Math.min(cur.length, sel.start));
    const end = Math.max(start, Math.min(cur.length, sel.end));
    if (cur.length - (end - start) + token.length > MAX_REPLY_LENGTH) return;
    const next = cur.slice(0, start) + token + cur.slice(end);
    updateContentState(next, start + token.length);
  };

  const backspaceAtCursor = () => {
    if (submittingRef.current) return;
    const cur = contentRef.current;
    if (!cur) return;
    const sel = selectionRef.current;
    const start = Math.max(0, Math.min(cur.length, sel.start));
    const end = Math.max(start, Math.min(cur.length, sel.end));
    if (start !== end) {
      const next = cur.slice(0, start) + cur.slice(end);
      updateContentState(next, start);
      return;
    }
    if (start === 0) return;
    const before = deleteLastEmojiOrChar(cur.slice(0, start));
    const next = before + cur.slice(start);
    updateContentState(next, before.length);
  };

  const handlePickImages = async () => {
    if (submittingRef.current || pickingRef.current) return;
    const curImages = pendingImagesRef.current;
    const remaining = Math.max(0, MAX_REPLY_IMAGES - curImages.length);
    if (remaining <= 0) {
      Alert.alert('已达上限', `单条回复最多附带 ${MAX_REPLY_IMAGES} 张图片。`);
      return;
    }
    pickingRef.current = true;
    try {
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
      if (!mountedRef.current || res.canceled || !res.assets?.length) return;
      const latest = pendingImagesRef.current;
      const seenUris = new Set(latest.map((p) => p.uri));
      const added: ReplyPendingImage[] = res.assets
        .filter((a) => Boolean(a.uri) && !seenUris.has(a.uri))
        .map((a, idx) => ({
          id: `img_${Date.now()}_${idx}`,
          uri: a.uri,
          width: a.width,
          height: a.height,
          mimeType: a.mimeType ?? undefined,
          fileName: a.fileName ?? undefined,
        }));
      if (added.length > 0) {
        updateImagesState([...latest, ...added].slice(0, MAX_REPLY_IMAGES));
      }
    } catch (err) {
      if (mountedRef.current) {
        Alert.alert('选图失败', err instanceof Error ? err.message : '请重试');
      }
    } finally {
      pickingRef.current = false;
    }
  };

  const handleAttachSticker = (stk: TiebaFavoriteSticker) => {
    if (submittingRef.current) return;
    const cur = pendingImagesRef.current;
    if (cur.some((p) => p.uri === stk.localUri)) return;
    if (cur.length >= MAX_REPLY_IMAGES) {
      Alert.alert('已达上限', `单条回复最多附带 ${MAX_REPLY_IMAGES} 张图片/表情包。`);
      return;
    }
    const next: ReplyPendingImage[] = [
      ...cur,
      {
        id: `stk_${stk.id}_${Date.now()}`,
        uri: stk.localUri,
        width: stk.width,
        height: stk.height,
        mimeType: stk.mimeType,
      },
    ].slice(0, MAX_REPLY_IMAGES);
    updateImagesState(next);
  };

  const performSubmit = async (forceMainFloor = false) => {
    if (submittingRef.current) return;
    if (!session?.bduss) {
      Alert.alert('请先登录', '发表回复需要登录百度贴吧账号。');
      return;
    }

    const currentContent = contentRef.current;
    const currentImages = pendingImagesRef.current;
    if (!currentContent.trim() && currentImages.length === 0) return;

    const sendAsSub = isSubReply && !forceMainFloor;
    const submittingDraftKey = activeDraftKeyRef.current;
    const submittingQuotePid = target.quotePid;
    const submittingReplySpid = target.replySpid;
    const submittingReplyAuthor = target.replyToAuthor;

    submittingRef.current = true;
    setSubmitting(true);
    Keyboard.dismiss();

    try {
      const uploadedPics: TiebaUploadedImage[] = [];
      if (currentImages.length > 0) {
        for (let i = 0; i < currentImages.length; i++) {
          const img = currentImages[i];
          if (mountedRef.current) {
            setStatusText(`上传图片 ${i + 1}/${currentImages.length}…`);
          }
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

      const finalBody = appendTiebaPicturesToContent(currentContent, uploadedPics);
      if (!finalBody) {
        return;
      }

      if (mountedRef.current) {
        setStatusText('正在发送…');
      }
      if (sendAsSub && submittingQuotePid) {
        await tiebaApi.replyToSubFloor({
          session,
          kw,
          fid,
          tid,
          quotePid: submittingQuotePid,
          replySpid: submittingReplySpid,
          replyToAuthor: submittingReplyAuthor,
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

      submittingRef.current = false;
      if (!mountedRef.current) return;
      clearDraftForKey(submittingDraftKey);
      setSubmitting(false);
      Keyboard.dismiss();
      onClose();
      onSuccess(sendAsSub ? '楼中楼回复已发送' : '回帖已发送', {
        sentAsSub: sendAsSub,
        quotePid: submittingQuotePid,
      });
    } catch (err) {
      if (!mountedRef.current) return;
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
              const draft = contentRef.current.trim();
              if (draft) await copyTextNative(draft).catch(() => undefined);
              Keyboard.dismiss();
              onClose();
              onOpenWebFallback(draft);
            },
          },
        ]
      );
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
        setStatusText('');
      }
    }
  };

  const handleSubmitPress = () => {
    if (!canSubmit || submittingRef.current) return;
    if (isSubReply && pendingImagesRef.current.length > 0) {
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
    if (submittingRef.current) return;
    if (panelSwitchTimerRef.current !== null) {
      clearTimeout(panelSwitchTimerRef.current);
      panelSwitchTimerRef.current = null;
    }
    if (panelOpen && panelTab === targetTab) {
      pendingPanelTabRef.current = null;
      if (Platform.OS === 'android') {
        inputRef.current?.focus();
        panelSwitchTimerRef.current = setTimeout(() => {
          panelSwitchTimerRef.current = null;
          if (mountedRef.current) setPanelOpen(false);
        }, 160);
      } else {
        setPanelOpen(false);
        focusTimerRef.current = setTimeout(() => {
          focusTimerRef.current = null;
          if (mountedRef.current && !submittingRef.current) {
            inputRef.current?.focus();
          }
        }, 60);
      }
    } else if (panelOpen) {
      setPanelTab(targetTab);
    } else if (Platform.OS === 'android' && keyboardVisibleRef.current) {
      pendingPanelTabRef.current = targetTab;
      Keyboard.dismiss();
      panelSwitchTimerRef.current = setTimeout(() => {
        panelSwitchTimerRef.current = null;
        if (pendingPanelTabRef.current && mountedRef.current) {
          const tab = pendingPanelTabRef.current;
          pendingPanelTabRef.current = null;
          setPanelTab(tab);
          setPanelOpen(true);
        }
      }, 140);
    } else {
      Keyboard.dismiss();
      setPanelTab(targetTab);
      setPanelOpen(true);
    }
  };

  const handleExpandFullCompose = () => {
    if (submittingRef.current) return;
    const draft = contentRef.current;
    const images = [...pendingImagesRef.current];
    const key = activeDraftKeyRef.current;
    clearTimers();
    pendingPanelTabRef.current = null;
    Keyboard.dismiss();
    clearDraftForKey(key);
    onClose();
    onExpandFullCompose(draft, images);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={handleRequestClose}
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        enabled={!panelOpen || Platform.OS === 'ios'}
      >
        <Pressable style={styles.backdrop} onPress={handleRequestClose} />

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
              disabled={submitting}
              onPress={handleExpandFullCompose}
              hitSlop={10}
              style={[styles.expandBtn, { opacity: submitting ? 0.4 : 1 }]}
            >
              <Ionicons name="scan-outline" size={18} color={palette.textSecondary} />
            </Pressable>
          </View>

          {/* Quick Favorite Sticker Strip */}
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
                  disabled={submitting}
                  onPress={() => handleAttachSticker(stk)}
                  style={({ pressed }) => [
                    styles.quickStickerItem,
                    {
                      borderColor: palette.glassBorder,
                      backgroundColor: palette.surfaceAlt,
                      opacity: submitting ? 0.45 : pressed ? 0.72 : 1,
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
                    disabled={submitting}
                    onPress={() =>
                      updateImagesState(pendingImagesRef.current.filter((p) => p.id !== img.id))
                    }
                    style={[styles.attachRemoveBtn, { opacity: submitting ? 0.4 : 1 }]}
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
              editable={!submitting}
              onChangeText={(txt) => updateContentState(txt)}
              onSelectionChange={(e) => {
                if (ignoreNextSelectionRef.current) {
                  ignoreNextSelectionRef.current = false;
                  return;
                }
                selectionRef.current = e.nativeEvent.selection;
              }}
              onFocus={() => {
                pendingPanelTabRef.current = null;
                if (Platform.OS !== 'android') {
                  setPanelOpen(false);
                } else if (panelOpen) {
                  if (panelSwitchTimerRef.current !== null) {
                    clearTimeout(panelSwitchTimerRef.current);
                  }
                  panelSwitchTimerRef.current = setTimeout(() => {
                    panelSwitchTimerRef.current = null;
                    if (mountedRef.current) setPanelOpen(false);
                  }, 150);
                }
              }}
              placeholder={placeholder}
              placeholderTextColor={palette.textMuted}
              multiline
              maxLength={MAX_REPLY_LENGTH}
              style={[styles.input, { color: palette.text, opacity: submitting ? 0.65 : 1 }]}
            />
          </View>

          <View
            pointerEvents={submitting ? 'none' : 'auto'}
            style={submitting ? { opacity: 0.55 } : undefined}
          >
            <AiPolishBar
              compact
              draft={content}
              onApplyDraft={(nextText) => updateContentState(nextText, nextText.length)}
              threadTitle={threadTitle}
              quotePreview={target.quotePreview}
              onOpenSettingsOverride={() => {
                if (submittingRef.current) return;
                Keyboard.dismiss();
                onClose();
                router.push('/ai-settings' as any);
              }}
            />
          </View>

          {/* Official-style Action Toolbar: 🖼️ + 😊 + ❤️ + @ + 发表 */}
          <View style={styles.toolbarRow}>
            <View style={styles.toolbarLeft}>
              <Pressable
                disabled={submitting}
                onPress={handlePickImages}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                  submitting ? { opacity: 0.45 } : null,
                ]}
              >
                <Ionicons
                  name="image-outline"
                  size={23}
                  color={pendingImages.length > 0 ? palette.accent : palette.textSecondary}
                />
              </Pressable>

              <Pressable
                disabled={submitting}
                onPress={() => toggleEmojiPanel('emoji')}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                  submitting ? { opacity: 0.45 } : null,
                ]}
              >
                <Ionicons
                  name={panelOpen && panelTab === 'emoji' ? 'keypad-outline' : 'happy-outline'}
                  size={23}
                  color={panelOpen && panelTab === 'emoji' ? palette.accent : palette.textSecondary}
                />
              </Pressable>

              <Pressable
                disabled={submitting}
                onPress={() => toggleEmojiPanel('favorite')}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                  submitting ? { opacity: 0.45 } : null,
                ]}
              >
                <Ionicons
                  name={panelOpen && panelTab === 'favorite' ? 'heart' : 'heart-outline'}
                  size={22}
                  color={panelOpen && panelTab === 'favorite' ? '#EF4444' : palette.textSecondary}
                />
              </Pressable>

              <Pressable
                disabled={submitting}
                onPress={() => insertAtCursor('@')}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.toolIconBtn,
                  pressed ? { backgroundColor: palette.surfaceAlt } : null,
                  submitting ? { opacity: 0.45 } : null,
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
            <View
              pointerEvents={submitting ? 'none' : 'auto'}
              style={{
                paddingBottom: Math.max(4, insets.bottom),
                opacity: submitting ? 0.55 : 1,
              }}
            >
              <EmojiStickerPanel
                activeTab={panelTab}
                onChangeTab={setPanelTab}
                onSelectEmojiToken={insertAtCursor}
                onSelectSticker={handleAttachSticker}
                onBackspace={backspaceAtCursor}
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
