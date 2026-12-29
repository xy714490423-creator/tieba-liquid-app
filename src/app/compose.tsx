import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
const MAX_TITLE_LENGTH = 31;
const MIN_TITLE_LENGTH = 2;

function safeDecodeParam(raw?: string | string[]): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function parseInitialPhotos(raw?: string | string[]): PendingPhoto[] {
  const decoded = safeDecodeParam(raw).trim();
  if (!decoded) return [];
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: PendingPhoto[] = [];
    for (let i = 0; i < parsed.length && out.length < MAX_PHOTOS; i++) {
      const item = parsed[i];
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const uri = typeof obj.uri === 'string' ? obj.uri.trim() : '';
      if (!uri || seen.has(uri)) continue;
      seen.add(uri);
      out.push({
        id:
          typeof obj.id === 'string' && obj.id.trim()
            ? obj.id.trim()
            : `init_${Date.now()}_${i}`,
        uri,
        width: typeof obj.width === 'number' && Number.isFinite(obj.width) ? obj.width : undefined,
        height:
          typeof obj.height === 'number' && Number.isFinite(obj.height) ? obj.height : undefined,
        mimeType: typeof obj.mimeType === 'string' ? obj.mimeType : undefined,
        fileName: typeof obj.fileName === 'string' ? obj.fileName : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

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
    initialImages?: string;
  }>();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, session } = useApp();
  const bodyInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const rawMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const mode: 'thread' | 'reply' | 'subreply' =
    rawMode === 'thread' || rawMode === 'subreply' ? rawMode : 'reply';
  const kw = safeDecodeParam(params.kw).trim();
  const fid = safeDecodeParam(params.fid).trim();
  const tid = safeDecodeParam(params.tid).trim();
  const threadTitle = safeDecodeParam(params.threadTitle);
  const quotePid = safeDecodeParam(params.quotePid).trim();
  const replySpid = safeDecodeParam(params.replySpid).trim();
  const replyToAuthor = safeDecodeParam(params.replyToAuthor);
  const quotePreview = safeDecodeParam(params.quotePreview);
  const initialDraft = safeDecodeParam(params.initialDraft);
  const initialPhotos = useMemo(() => parseInitialPhotos(params.initialImages), [params.initialImages]);
  const floorRaw = safeDecodeParam(params.floor).trim();
  const floorLabel = floorRaw && floorRaw !== '0' ? `${floorRaw}楼` : '';

  const [title, setTitle] = useState('');
  const [content, setContent] = useState(initialDraft);
  const [photos, setPhotos] = useState<PendingPhoto[]>(initialPhotos);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<EmojiPanelTab>('emoji');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [statusText, setStatusText] = useState('');

  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const pickingRef = useRef(false);
  const contentRef = useRef(content);
  contentRef.current = content;
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const selectionRef = useRef<{ start: number; end: number }>({
    start: initialDraft.length,
    end: initialDraft.length,
  });
  const ignoreNextSelectionRef = useRef(false);
  const keyboardVisibleRef = useRef(false);
  const pendingPanelTabRef = useRef<EmojiPanelTab | null>(null);
  const panelOpenRef = useRef(panelOpen);
  panelOpenRef.current = panelOpen;
  const panelSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (panelSwitchTimerRef.current !== null) {
      clearTimeout(panelSwitchTimerRef.current);
      panelSwitchTimerRef.current = null;
    }
    if (focusTimerRef.current !== null) {
      clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, [clearTimers]);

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

  const hasUnsavedDraft =
    !submitted &&
    (photos.length > 0 ||
      content.trim().length > 0 ||
      (mode === 'thread' && title.trim().length > 0));

  const disablePrevention = usePreventRemove(submitting || hasUnsavedDraft, ({ repeat }) => {
    if (submittingRef.current) return;
    Alert.alert('放弃当前草稿？', '返回后未发布的内容与已选图片将会丢失。', [
      { text: '继续编辑', style: 'cancel' },
      {
        text: '放弃并返回',
        style: 'destructive',
        onPress: () => {
          Keyboard.dismiss();
          setSubmitted(true);
          disablePrevention();
          repeat();
        },
      },
    ]);
  });

  const headerTitle =
    mode === 'thread'
      ? kw
        ? `在 ${kw}吧 发新帖`
        : '发表新帖'
      : mode === 'subreply'
        ? replyToAuthor
          ? `回复 ${replyToAuthor}`
          : `回复 ${floorLabel || '楼中楼'}`
        : `回复帖子`;

  const fallbackWebUrl =
    mode === 'thread'
      ? `https://tieba.baidu.com/f?kw=${encodeURIComponent(kw)}`
      : `https://tieba.baidu.com/p/${encodeURIComponent(tid)}`;

  const updateBodyContent = useCallback((nextText: string, nextCursor?: number) => {
    contentRef.current = nextText;
    setContent(nextText);
    if (typeof nextCursor === 'number') {
      const clamped = Math.max(0, Math.min(nextText.length, nextCursor));
      selectionRef.current = { start: clamped, end: clamped };
      if (bodyInputRef.current?.isFocused?.()) {
        ignoreNextSelectionRef.current = true;
        requestAnimationFrame(() => {
          try {
            bodyInputRef.current?.setSelection?.(clamped, clamped);
          } catch {
            // ignore native setSelection errors
          }
          ignoreNextSelectionRef.current = false;
        });
      }
    }
  }, []);

  const insertAtCursor = useCallback(
    (token: string) => {
      if (submittingRef.current) return;
      const cur = contentRef.current;
      const sel = selectionRef.current;
      const start = Math.max(0, Math.min(cur.length, sel.start));
      const end = Math.max(start, Math.min(cur.length, sel.end));
      const next = cur.slice(0, start) + token + cur.slice(end);
      updateBodyContent(next, start + token.length);
    },
    [updateBodyContent]
  );

  const backspaceAtCursor = useCallback(() => {
    if (submittingRef.current) return;
    const cur = contentRef.current;
    if (!cur) return;
    const sel = selectionRef.current;
    const start = Math.max(0, Math.min(cur.length, sel.start));
    const end = Math.max(start, Math.min(cur.length, sel.end));
    if (start !== end) {
      updateBodyContent(cur.slice(0, start) + cur.slice(end), start);
      return;
    }
    if (start === 0) return;
    const before = deleteLastEmojiOrChar(cur.slice(0, start));
    updateBodyContent(before + cur.slice(start), before.length);
  }, [updateBodyContent]);

  const openWebFallback = async () => {
    if (submittingRef.current) return;
    const draft = mode === 'thread' ? `${title}\n${content}`.trim() : content.trim();
    if (draft) {
      await copyTextNative(draft).catch(() => undefined);
    }
    Keyboard.dismiss();
    setSubmitted(true);
    disablePrevention();
    router.replace({
      pathname: '/web-view',
      params: {
        url: encodeURIComponent(fallbackWebUrl),
        title: mode === 'thread' ? `${kw || '贴吧'}吧 · 网页发帖` : '贴吧网页原帖回复',
        hint: '草稿已自动复制到剪贴板，在下方网页粘贴即可过百度验证发送',
      },
    });
  };

  const handlePickPhotos = async () => {
    if (submittingRef.current || pickingRef.current) return;
    const curPhotos = photosRef.current;
    const remaining = Math.max(0, MAX_PHOTOS - curPhotos.length);
    if (remaining <= 0) {
      Alert.alert('已达上限', `单次最多选择 ${MAX_PHOTOS} 张图片。`);
      return;
    }
    pickingRef.current = true;
    try {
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
      if (!mountedRef.current || res.canceled || !res.assets?.length) return;
      const latest = photosRef.current;
      const seenUris = new Set(latest.map((p) => p.uri));
      const added: PendingPhoto[] = res.assets
        .filter((a) => Boolean(a.uri) && !seenUris.has(a.uri))
        .map((a, idx) => ({
          id: `ph_${Date.now()}_${idx}`,
          uri: a.uri,
          width: a.width,
          height: a.height,
          mimeType: a.mimeType ?? undefined,
          fileName: a.fileName ?? undefined,
        }));
      if (added.length > 0) {
        const next = [...latest, ...added].slice(0, MAX_PHOTOS);
        photosRef.current = next;
        setPhotos(next);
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
    const cur = photosRef.current;
    if (cur.some((p) => p.uri === stk.localUri)) return;
    if (cur.length >= MAX_PHOTOS) {
      Alert.alert('已达上限', `单次最多附带 ${MAX_PHOTOS} 张图片/表情包。`);
      return;
    }
    const next: PendingPhoto[] = [
      ...cur,
      {
        id: `stk_${stk.id}_${Date.now()}`,
        uri: stk.localUri,
        width: stk.width,
        height: stk.height,
        mimeType: stk.mimeType,
      },
    ].slice(0, MAX_PHOTOS);
    photosRef.current = next;
    setPhotos(next);
  };

  const togglePanel = (targetTab: EmojiPanelTab) => {
    if (submittingRef.current) return;
    if (panelSwitchTimerRef.current !== null) {
      clearTimeout(panelSwitchTimerRef.current);
      panelSwitchTimerRef.current = null;
    }
    if (panelOpen && panelTab === targetTab) {
      pendingPanelTabRef.current = null;
      if (Platform.OS === 'android') {
        bodyInputRef.current?.focus();
        panelSwitchTimerRef.current = setTimeout(() => {
          panelSwitchTimerRef.current = null;
          if (mountedRef.current) setPanelOpen(false);
        }, 160);
      } else {
        setPanelOpen(false);
        focusTimerRef.current = setTimeout(() => {
          focusTimerRef.current = null;
          if (mountedRef.current && !submittingRef.current) {
            bodyInputRef.current?.focus();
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

  const clearDraftAfterSuccess = useCallback(() => {
    contentRef.current = '';
    photosRef.current = [];
    selectionRef.current = { start: 0, end: 0 };
    setTitle('');
    setContent('');
    setPhotos([]);
    setPanelOpen(false);
    setSubmitted(true);
    disablePrevention();
  }, [disablePrevention]);

  const performSubmit = async (forceMainFloor = false) => {
    if (submittingRef.current) return;
    if (!session?.bduss) {
      Alert.alert('请先登录', '发帖与回帖需要登录百度贴吧账号。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }

    const cleanTitle = title.trim();
    const cleanContent = contentRef.current.trim();
    const currentPhotos = [...photosRef.current];

    if (mode === 'thread') {
      if (!kw) {
        Alert.alert('缺少目标贴吧', '未指定要发帖的贴吧名称，请返回贴吧页面重新进入。');
        return;
      }
      if (cleanTitle.length < MIN_TITLE_LENGTH) {
        Alert.alert('标题太短', `请输入至少 ${MIN_TITLE_LENGTH} 个字的帖子标题。`);
        return;
      }
      if (cleanTitle.length > MAX_TITLE_LENGTH) {
        Alert.alert('标题过长', `帖子标题不能超过 ${MAX_TITLE_LENGTH} 个字，请精简后再发。`);
        return;
      }
    } else if (!tid) {
      Alert.alert('缺少帖子信息', '未识别到要回复的帖子 ID，请返回重试。');
      return;
    }

    if (!cleanContent && currentPhotos.length === 0) {
      Alert.alert('内容为空', '请先输入文字或选择图片。');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setPanelOpen(false);
    Keyboard.dismiss();

    try {
      const resolvedFid =
        fid || (kw ? await tiebaApi.resolveForumId(kw, session).catch(() => '') : '');
      const uploadedPics: TiebaUploadedImage[] = [];
      for (let i = 0; i < currentPhotos.length; i++) {
        const ph = currentPhotos[i];
        if (mountedRef.current) {
          setStatusText(`上传图片 ${i + 1}/${currentPhotos.length}…`);
        }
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
      if (mountedRef.current) {
        setStatusText('正在发布…');
      }

      if (mode === 'thread') {
        const res = await tiebaApi.createThread({
          session,
          kw,
          fid: resolvedFid || undefined,
          title: cleanTitle,
          content: finalBody,
        });
        if (!mountedRef.current) return;
        clearDraftAfterSuccess();
        Alert.alert(
          '发布成功',
          `已发布到 ${kw}吧！`,
          [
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
          ],
          { cancelable: false }
        );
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
        if (!mountedRef.current) return;
        clearDraftAfterSuccess();
        Alert.alert(
          '回复成功',
          '楼中楼回复已发送。',
          [{ text: '好的', onPress: () => router.back() }],
          { cancelable: false }
        );
      } else {
        await tiebaApi.replyToThread({
          session,
          kw,
          fid: resolvedFid || undefined,
          tid,
          content: finalBody,
        });
        if (!mountedRef.current) return;
        clearDraftAfterSuccess();
        Alert.alert(
          '回帖成功',
          '你的回复已发送，返回帖子即可查看最新回复。',
          [{ text: '好的', onPress: () => router.back() }],
          { cancelable: false }
        );
      }
    } catch (err) {
      if (!mountedRef.current) return;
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
      submittingRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
        setStatusText('');
      }
    }
  };

  const handleSubmit = () => {
    if (submittingRef.current) return;
    if (mode === 'subreply' && photosRef.current.length > 0) {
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
        enabled={!panelOpen || Platform.OS === 'ios'}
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
              <View
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
              >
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
                editable={!submitting}
                onChangeText={setTitle}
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
                placeholder="输入帖子标题（必填，2~31字）…"
                placeholderTextColor={palette.textMuted}
                maxLength={MAX_TITLE_LENGTH}
                style={[styles.titleInput, { color: palette.text, opacity: submitting ? 0.65 : 1 }]}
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
              editable={!submitting}
              onChangeText={(txt) => updateBodyContent(txt)}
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
              placeholder={
                mode === 'thread'
                  ? '输入正文内容，下方可直接相册发多图、插黄豆或收藏表情包…'
                  : '输入回复内容，理性讨论、友善交流…'
              }
              placeholderTextColor={palette.textMuted}
              multiline
              textAlignVertical="top"
              autoFocus={mode !== 'thread'}
              style={[styles.bodyInput, { color: palette.text, opacity: submitting ? 0.65 : 1 }]}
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
                      disabled={submitting}
                      onPress={() => {
                        const next = photosRef.current.filter((x) => x.id !== ph.id);
                        photosRef.current = next;
                        setPhotos(next);
                      }}
                      style={[styles.photoRemoveBtn, { opacity: submitting ? 0.4 : 1 }]}
                      hitSlop={6}
                    >
                      <Ionicons name="close" size={13} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
                {photos.length < MAX_PHOTOS ? (
                  <Pressable
                    disabled={submitting}
                    onPress={handlePickPhotos}
                    style={[
                      styles.photoAddTile,
                      {
                        backgroundColor: palette.surfaceAlt,
                        borderColor: palette.glassBorder,
                        opacity: submitting ? 0.45 : 1,
                      },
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

          <View
            pointerEvents={submitting ? 'none' : 'auto'}
            style={submitting ? { opacity: 0.55 } : undefined}
          >
            <AiPolishBar
              draft={content}
              onApplyDraft={(nextText) => updateBodyContent(nextText, nextText.length)}
              threadTitle={threadTitle || title}
              quotePreview={quotePreview}
            />
          </View>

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
            disabled={submitting}
            onPress={openWebFallback}
            style={[
              styles.webFallbackRow,
              {
                backgroundColor: palette.glassBg,
                borderColor: palette.glassBorder,
                opacity: submitting ? 0.45 : 1,
              },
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
              disabled={submitting}
              onPress={handlePickPhotos}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
                submitting ? { opacity: 0.45 } : null,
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
              disabled={submitting}
              onPress={() => togglePanel('emoji')}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
                submitting ? { opacity: 0.45 } : null,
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
              disabled={submitting}
              onPress={() => togglePanel('favorite')}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
                submitting ? { opacity: 0.45 } : null,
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
              disabled={submitting}
              onPress={() => insertAtCursor('@')}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed ? { backgroundColor: palette.surfaceAlt } : null,
                submitting ? { opacity: 0.45 } : null,
              ]}
            >
              <Ionicons name="at-outline" size={21} color={palette.textSecondary} />
            </Pressable>
          </View>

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
