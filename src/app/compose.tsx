import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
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
import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { deleteLastEmojiOrChar } from '@/constants/tiebaEmojis';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { TiebaApiError, tiebaApi } from '@/services/tiebaApi';
import { appendTiebaPicturesToContent } from '@/services/tiebaHelpers';
import type { TiebaFavoriteSticker, TiebaUploadedImage } from '@/types/tieba';
import { copyTextNative } from '../../modules/tieba-cookie-bridge';

interface PendingPhoto {
  id: string;
  uri: string;
  width?: number;
  height?: number;
  mimeType?: string;
  fileName?: string;
}

const MAX_PHOTOS = 9;

export default function ComposeScreen() {
  const params = useLocalSearchParams<{
    mode?: 'thread' | 'reply' | 'subreply';
    kw?: string;
    fid?: string;
    tid?: string;
    threadTitle?: string;
    quotePid?: string;
    replySpid?: string;
    replyToAuthor?: string;
    quotePreview?: string;
    floor?: string;
    initialDraft?: string;
  }>();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, session } = useApp();
  const bodyInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const mode = params.mode || 'reply';
  const kw = params.kw ? decodeURIComponent(params.kw) : '';
  const fid = params.fid ? decodeURIComponent(params.fid) : '';
  const tid = params.tid ? decodeURIComponent(params.tid) : '';
  const threadTitle = params.threadTitle ? decodeURIComponent(params.threadTitle) : '';
  const quotePid = params.quotePid ? decodeURIComponent(params.quotePid) : '';
  const replySpid = params.replySpid ? decodeURIComponent(params.replySpid) : '';
  const replyToAuthor = params.replyToAuthor ? decodeURIComponent(params.replyToAuthor) : '';
  const quotePreview = params.quotePreview ? decodeURIComponent(params.quotePreview) : '';
  const initialDraft = params.initialDraft ? decodeURIComponent(params.initialDraft) : '';
  const floorLabel = params.floor ? `${params.floor}楼` : '';

  const [title, setTitle] = useState('');
  const [content, setContent] = useState(initialDraft);
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<EmojiPanelTab>('emoji');
  const [submitting, setSubmitting] = useState(false);
  const [statusText, setStatusText] = useState('');

  const headerTitle =
    mode === 'thread'
      ? `在 ${kw}吧 发新帖`
      : mode === 'subreply'
        ? replyToAuthor
          ? `回复 ${replyToAuthor}`
          : `回复 ${floorLabel || '楼中楼'}`
        : `回复帖子`;

  const fallbackWebUrl =
    mode === 'thread'
      ? `https://tieba.baidu.com/f?kw=${encodeURIComponent(kw)}`
      : `https://tieba.baidu.com/p/${encodeURIComponent(tid)}`;

  const openWebFallback = async () => {
    const draft = mode === 'thread' ? `${title}\n${content}`.trim() : content.trim();
    if (draft) {
      await copyTextNative(draft).catch(() => undefined);
    }
    router.replace({
      pathname: '/web-view',
      params: {
        url: fallbackWebUrl,
        title: mode === 'thread' ? `${kw}吧 · 网页发帖` : '贴吧网页原帖回复',
        hint: '草稿已自动复制到剪贴板，在下方网页粘贴即可过百度验证发送',
      },
    });
  };

  const handlePickPhotos = async () => {
    try {
      const remaining = Math.max(0, MAX_PHOTOS - photos.length);
      if (remaining <= 0) {
        Alert.alert('已达上限', `单次最多选择 ${MAX_PHOTOS} 张图片。`);
        return;
      }
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('需要相册权限', '请授予相册访问权限以选择图片。');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.88,
      });
      if (res.canceled || !res.assets?.length) return;
      const added: PendingPhoto[] = res.assets
        .filter((a) => Boolean(a.uri))
        .map((a, idx) => ({
          id: `ph_${Date.now()}_${idx}`,
          uri: a.uri,
          width: a.width,
          height: a.height,
          mimeType: a.mimeType ?? undefined,
          fileName: a.fileName ?? undefined,
        }));
      setPhotos((prev) => [...prev, ...added].slice(0, MAX_PHOTOS));
    } catch (err) {
      Alert.alert('选图失败', err instanceof Error ? err.message : '请重试');
    }
  };

  const handleAttachSticker = (stk: TiebaFavoriteSticker) => {
    setPhotos((prev) => {
      if (prev.length >= MAX_PHOTOS) {
        Alert.alert('已达上限', `单次最多附带 ${MAX_PHOTOS} 张图片/表情包。`);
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

  const togglePanel = (targetTab: EmojiPanelTab) => {
    if (panelOpen && panelTab === targetTab) {
      setPanelOpen(false);
      setTimeout(() => bodyInputRef.current?.focus(), 60);
    } else {
      Keyboard.dismiss();
      setPanelTab(targetTab);
      setPanelOpen(true);
    }
  };

  const performSubmit = async (forceMainFloor = false) => {
    if (!session?.bduss) {
      Alert.alert('请先登录', '发帖与回帖需要登录百度贴吧账号。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }

    const cleanTitle = title.trim();
    const cleanContent = content.trim();
    if (mode === 'thread' && cleanTitle.length < 2) {
      Alert.alert('标题太短', '请输入至少 2 个字的帖子标题。');
      return;
    }
    if (!cleanContent && photos.length === 0) {
      Alert.alert('内容为空', '请先输入文字或选择图片。');
      return;
    }

    setSubmitting(true);
    try {
      const resolvedFid =
        fid || (kw ? await tiebaApi.resolveForumId(kw, session).catch(() => '') : '');
      const uploadedPics: TiebaUploadedImage[] = [];
      for (let i = 0; i < photos.length; i++) {
        const ph = photos[i];
        setStatusText(`上传图片 ${i + 1}/${photos.length}…`);
        const up = await tiebaApi.uploadPicture({
          session,
          uri: ph.uri,
          fileName: ph.fileName,
          mimeType: ph.mimeType,
          fid: resolvedFid || undefined,
          width: ph.width,
          height: ph.height,
        });
        uploadedPics.push(up);
      }

      const finalBody = appendTiebaPicturesToContent(cleanContent, uploadedPics);
      setStatusText('正在发布…');

      if (mode === 'thread') {
        const res = await tiebaApi.createThread({
          session,
          kw,
          fid: resolvedFid || undefined,
          title: cleanTitle,
          content: finalBody,
        });
        Alert.alert('发布成功', `已发布到 ${kw}吧！`, [
          {
            text: res.tid ? '查看新帖' : '返回贴吧',
            onPress: () => {
              if (res.tid) {
                router.replace({
                  pathname: '/thread/[tid]',
                  params: { tid: res.tid, title: cleanTitle, kw },
                });
              } else {
                router.back();
              }
            },
          },
        ]);
      } else if (mode === 'subreply' && quotePid && !forceMainFloor) {
        await tiebaApi.replyToSubFloor({
          session,
          kw,
          fid: resolvedFid || undefined,
          tid,
          quotePid,
          replySpid: replySpid || undefined,
          replyToAuthor: replyToAuthor || undefined,
          content: finalBody,
        });
        Alert.alert('回复成功', '楼中楼回复已发送。', [
          { text: '好的', onPress: () => router.back() },
        ]);
      } else {
        await tiebaApi.replyToThread({
          session,
          kw,
          fid: resolvedFid || undefined,
          tid,
          content: finalBody,
        });
        Alert.alert('回帖成功', '你的回复已发送，返回帖子即可刷新查看。', [
          { text: '好的', onPress: () => router.back() },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '发送失败，请稍后重试';
      const isVerify = err instanceof TiebaApiError && err.needsWebVerify;
      Alert.alert(
        isVerify ? '百度需要人机验证或图床受限' : '直发未成功',
        `${msg}\n\n你的草稿已保留，可直接复制并在内置已登录网页原帖里完成发送。`,
        [
          { text: '继续编辑', style: 'cancel' },
          { text: '复制并去内置网页发送', onPress: openWebFallback },
        ]
      );
    } finally {
      setSubmitting(false);
      setStatusText('');
    }
  };

  const handleSubmit = () => {
    if (mode === 'subreply' && photos.length > 0) {
      Alert.alert(
        '楼中楼附带图片提示',
        '百度贴吧协议对楼中楼直接插大图有限制，建议改为主帖新楼层带图回复，或在内置网页发送。',
        [
          { text: '取消', style: 'cancel' },
          { text: '改为主帖带图回复', onPress: () => performSubmit(true) },
          { text: '仍尝试直发楼中楼', onPress: () => performSubmit(false) },
        ]
      );
      return;
    }
    performSubmit(false);
  };

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen
        options={{
          title: headerTitle,
          headerRight: () => (
            <Pressable
              disabled={submitting}
              onPress={handleSubmit}
              style={[
                styles.publishBtn,
                { backgroundColor: palette.accent, opacity: submitting ? 0.6 : 1 },
              ]}
            >
              {submitting ? (
                <ActivityIndicator size="small" color={palette.accentText} />
              ) : (
                <Text style={{ color: palette.accentText, fontSize: 13.5, fontWeight: '700' }}>
                  发布
                </Text>
              )}
            </Pressable>
          ),
        }}
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Context / Quote Banner */}
          {mode !== 'thread' && (threadTitle || quotePreview || replyToAuthor) ? (
            <View
              style={[
                styles.quoteCard,
                getCardShadow(palette, 'sm'),
                { backgroundColor: palette.quoteBg, borderColor: palette.accent },
              ]}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ fontSize: 12.5, fontWeight: '700', color: palette.accent }}
                >
                  {mode === 'subreply'
                    ? `回复 ${floorLabel}${replyToAuthor ? ` · ${replyToAuthor}` : ''}`
                    : `回复主题 · ${kw ? `${kw}吧` : '贴吧'}`}
                </Text>
              </View>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={3}
                style={{ fontSize: 12.5, color: palette.textSecondary, lineHeight: 18 }}
              >
                {quotePreview || threadTitle}
              </Text>
            </View>
          ) : null}

          {/* Thread Title Input (New Thread mode only) */}
          {mode === 'thread' ? (
            <View
              style={[
                styles.inputCard,
                { backgroundColor: palette.card, borderColor: palette.glassBorder },
              ]}
            >
              <TextInput
                value={title}
                onChangeText={setTitle}
                onFocus={() => setPanelOpen(false)}
                placeholder="输入帖子标题（必填，2~31字）…"
                placeholderTextColor={palette.textMuted}
                maxLength={60}
                style={[styles.titleInput, { color: palette.text }]}
              />
            </View>
          ) : null}

          {/* Main Body Input */}
          <View
            style={[
              styles.bodyCard,
              { backgroundColor: palette.card, borderColor: palette.glassBorder },
            ]}
          >
            <TextInput
              ref={bodyInputRef}
              value={content}
              onChangeText={setContent}
              onFocus={() => setPanelOpen(false)}
              placeholder={
                mode === 'thread'
                  ? '输入正文内容，下方可直接相册发多图、插黄豆或收藏表情包…'
                  : '输入回复内容，理性讨论、友善交流…'
              }
              placeholderTextColor={palette.textMuted}
              multiline
              textAlignVertical="top"
              autoFocus={mode !== 'thread'}
              style={[styles.bodyInput, { color: palette.text }]}
            />

            {/* Attached Images Grid (Gallery photos & ❤️ Stickers) */}
            {photos.length > 0 ? (
              <View style={styles.photoGrid}>
                {photos.map((ph) => (
                  <View key={ph.id} style={styles.photoTileWrap}>
                    <ExpoImage
                      source={{ uri: ph.uri }}
                      style={[styles.photoTile, { borderColor: palette.glassBorder }]}
                      contentFit="cover"
                    />
                    <Pressable
                      onPress={() => setPhotos((prev) => prev.filter((x) => x.id !== ph.id))}
                      style={styles.photoRemoveBtn}
                      hitSlop={6}
                    >
                      <Ionicons name="close" size={13} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
                {photos.length < MAX_PHOTOS ? (
                  <Pressable
                    onPress={handlePickPhotos}
                    style={[
                      styles.photoAddTile,
                      { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
                    ]}
                  >
                    <Ionicons name="add" size={26} color={palette.accent} />
                    <Text style={{ fontSize: 10.5, color: palette.textMuted }}>
                      {photos.length}/{MAX_PHOTOS}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>

          <AiPolishBar
            draft={content}
            onApplyDraft={setContent}
            threadTitle={threadTitle || title}
            quotePreview={quotePreview}
          />

          {statusText ? (
            <View style={styles.statusBanner}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={{ fontSize: 12.5, fontWeight: '600', color: palette.accent }}>
                {statusText}
              </Text>
            </View>
          ) : null}

          {/* Web Fallback Shortcut */}
          <Pressable
            onPress={openWebFallback}
            style={[
              styles.webFallbackRow,
              { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
            ]}
          >
            <Ionicons name="shield-checkmark-outline" size={16} color={palette.accent} />
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{ flex: 1, fontSize: 12, color: palette.textSecondary, lineHeight: 17 }}
            >
              若遇百度安全滑块验证，点此复制草稿并在内置已登录网页发送 ›
            </Text>
          </Pressable>
        </ScrollView>

        {/* Official-Style Bottom Toolbar: 🖼️ + 😊 + ❤️ + @ */}
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: palette.modalBg,
              borderTopColor: palette.divider,
              paddingBottom: panelOpen ? 0 : Math.max(8, insets.bottom),
            },
          ]}
        >
          <View style={styles.toolbarRow}>
            <Pressable
              onPress={handlePickPhotos}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
              ]}
            >
              <Ionicons
                name="image-outline"
                size={22}
                color={photos.length > 0 ? palette.accent : palette.textSecondary}
              />
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: photos.length > 0 ? palette.accent : palette.textSecondary,
                }}
              >
                相册{photos.length > 0 ? `(${photos.length})` : ''}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => togglePanel('emoji')}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
              ]}
            >
              <Ionicons
                name={panelOpen && panelTab === 'emoji' ? 'keypad-outline' : 'happy-outline'}
                size={22}
                color={panelOpen && panelTab === 'emoji' ? palette.accent : palette.textSecondary}
              />
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: panelOpen && panelTab === 'emoji' ? palette.accent : palette.textSecondary,
                }}
              >
                黄豆
              </Text>
            </Pressable>

            <Pressable
              onPress={() => togglePanel('favorite')}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
              ]}
            >
              <Ionicons
                name={panelOpen && panelTab === 'favorite' ? 'heart' : 'heart-outline'}
                size={21}
                color={panelOpen && panelTab === 'favorite' ? '#EF4444' : palette.textSecondary}
              />
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: panelOpen && panelTab === 'favorite' ? '#EF4444' : palette.textSecondary,
                }}
              >
                表情包
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setContent((prev) => `${prev}@`)}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
              ]}
            >
              <Ionicons name="at-outline" size={21} color={palette.textSecondary} />
            </Pressable>
          </View>

          {panelOpen ? (
            <View style={{ paddingBottom: Math.max(4, insets.bottom) }}>
              <EmojiStickerPanel
                activeTab={panelTab}
                onChangeTab={setPanelTab}
                onSelectEmojiToken={(token) => setContent((prev) => `${prev}${token}`)}
                onSelectSticker={handleAttachSticker}
                onBackspace={() => setContent((prev) => deleteLastEmojiOrChar(prev))}
                height={244}
              />
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  publishBtn: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 18,
    minWidth: 60,
    alignItems: 'center',
  },
  scrollContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 24,
  },
  quoteCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 5,
  },
  inputCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  titleInput: {
    fontSize: 15.5,
    fontWeight: '700',
    paddingVertical: 10,
  },
  bodyCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    minHeight: 170,
    gap: 12,
  },
  bodyInput: {
    fontSize: 15,
    lineHeight: 23,
    minHeight: 130,
  },
  photoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  photoTileWrap: {
    position: 'relative',
    width: 82,
    height: 82,
  },
  photoTile: {
    width: '100%',
    height: '100%',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  photoRemoveBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoAddTile: {
    width: 82,
    height: 82,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
  webFallbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  bottomBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  toolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
  },
});
