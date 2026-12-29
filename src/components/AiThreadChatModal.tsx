import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import type { TiebaPalette } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import {
  AiRequestError,
  askThreadWithAi,
  extractAllFloorRefsFromReply,
  selectThreadImageCandidates,
  stripHtmlTags,
  type AiChatMessage,
  type AiImageInput,
  type AiThreadFloorInput,
} from '@/services/aiAssistant';
import { fetchLabeledImagesAsBase64, useAiConfig } from '@/services/aiStorage';
import { copyTextNative } from '../../modules/tieba-cookie-bridge';

export interface AiChatFocusFloor {
  floorLabel: string;
  author: string;
  text: string;
  imageUrls?: string[];
}

interface PickedLocalImage {
  id: string;
  uri: string;
  mimeType: string;
  base64: string;
  approxBytes: number;
}

interface DisplayChatMessage extends AiChatMessage {
  id: string;
  attachedPhotoCount?: number;
  autoVisionNote?: string;
}

interface CachedThreadImage {
  input: AiImageInput;
  byteLength: number;
}

interface PendingTurnSnapshot {
  userMsgId: string;
  rawInput: string;
  pickedSnapshot: PickedLocalImage[];
}

const MAX_PICKED_IMAGES = 10;
const MAX_SINGLE_PICKED_IMAGE_BYTES = 4_500_000;
const MAX_TOTAL_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_STORED_MESSAGES = 60;
const MAX_AUTO_VISION_IMAGES = 12;
const MAX_AUTO_VISION_TOTAL_BYTES = 12_000_000;
const MAX_CACHED_THREAD_IMAGES = 24;
const MAX_CACHED_THREAD_BYTES = 20 * 1024 * 1024;
const USER_LOOKUP_PREFILL = '请总结本帖里以下用户的所有发言和观点（逐层标出 #楼号）： ';

const FALLBACK_PROMPTS = [
  '一句话总结这帖在聊啥',
  '楼里主要分哪几派，各自理由是什么？',
];

function formatFloorBadge(floor: number): string {
  return floor <= 1 ? '主楼' : `#${floor}`;
}

function trimMessageHistory(list: DisplayChatMessage[]): DisplayChatMessage[] {
  if (list.length <= MAX_STORED_MESSAGES) return list;
  const sliced = list.slice(-MAX_STORED_MESSAGES);
  while (sliced.length > 1 && sliced[0].role === 'assistant') {
    sliced.shift();
  }
  return sliced;
}

type InlineToken =
  | { kind: 'text'; text: string; bold: boolean }
  | { kind: 'floor'; text: string; floor: number; bold: boolean };

function parseAssistantContentTokens(content: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const boldSegments = content.split(/(\*\*[^*\n]+?\*\*)/g);
  for (const seg of boldSegments) {
    if (!seg) continue;
    const isBold = seg.startsWith('**') && seg.endsWith('**') && seg.length > 4;
    const body = isBold ? seg.slice(2, -2) : seg;
    const parts = body.split(/((?:#\d{1,5}\b)|(?:第?\s*\d{1,5}\s*楼))/g);
    for (const part of parts) {
      if (!part) continue;
      const m = part.match(/^#(\d{1,5})$|^第?\s*(\d{1,5})\s*楼$/);
      if (m) {
        const num = Number(m[1] || m[2]);
        if (Number.isFinite(num)) {
          tokens.push({ kind: 'floor', text: part, floor: num, bold: isBold });
          continue;
        }
      }
      tokens.push({ kind: 'text', text: part, bold: isBold });
    }
  }
  return tokens;
}

const ChatMessageItem = React.memo(function ChatMessageItem({
  msg,
  isCopied,
  canJumpFloor,
  onJumpFloor,
  onCopy,
  palette,
}: {
  msg: DisplayChatMessage;
  isCopied: boolean;
  canJumpFloor: boolean;
  onJumpFloor: (floor: number) => void;
  onCopy: (text: string, msgId: string) => void;
  palette: TiebaPalette;
}) {
  const isUser = msg.role === 'user';

  const parsed = useMemo(() => {
    if (isUser) {
      return { tokens: [] as InlineToken[], floorRefs: [] as number[] };
    }
    return {
      tokens: parseAssistantContentTokens(msg.content),
      floorRefs: extractAllFloorRefsFromReply(msg.content),
    };
  }, [isUser, msg.content]);

  return (
    <View style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowBot]}>
      <View
        style={[
          styles.bubble,
          isUser
            ? { backgroundColor: palette.accent }
            : {
                backgroundColor: palette.surfaceAlt,
                borderColor: palette.glassBorder,
                borderWidth: 1,
              },
        ]}
      >
        {isUser ? (
          <>
            {msg.attachedPhotoCount ? (
              <View style={styles.userPhotoTag}>
                <Ionicons name="images-outline" size={12} color={palette.accentText} />
                <Text style={[styles.userPhotoTagText, { color: palette.accentText }]}>
                  已附带 {msg.attachedPhotoCount} 张相册图片
                </Text>
              </View>
            ) : msg.autoVisionNote ? (
              <View style={styles.userPhotoTag}>
                <Ionicons name="eye-outline" size={12} color={palette.accentText} />
                <Text style={[styles.userPhotoTagText, { color: palette.accentText }]}>
                  {msg.autoVisionNote}
                </Text>
              </View>
            ) : null}
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              selectable
              style={[styles.bubbleText, { color: palette.accentText }]}
            >
              {msg.content}
            </Text>
          </>
        ) : (
          <>
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              selectable
              style={[styles.bubbleText, { color: palette.text }]}
            >
              {parsed.tokens.map((tok, i) => {
                if (tok.kind === 'floor' && canJumpFloor) {
                  return (
                    <Text
                      key={`${msg.id}_fl_${i}`}
                      onPress={() => onJumpFloor(tok.floor)}
                      style={{
                        color: palette.accent,
                        fontWeight: '800',
                        textDecorationLine: 'underline',
                      }}
                    >
                      {tok.text}
                    </Text>
                  );
                }
                return (
                  <Text
                    key={`${msg.id}_tx_${i}`}
                    style={tok.bold ? { fontWeight: '800', color: palette.text } : undefined}
                  >
                    {tok.text}
                  </Text>
                );
              })}
            </Text>
            {parsed.floorRefs.length > 0 && canJumpFloor ? (
              <View style={styles.replyFloorChips}>
                {parsed.floorRefs.map((fl) => (
                  <Pressable
                    key={`${msg.id}_rfl_${fl}`}
                    onPress={() => onJumpFloor(fl)}
                    style={[styles.replyFloorChip, { backgroundColor: palette.accentSoft }]}
                  >
                    <Text style={[styles.replyFloorChipText, { color: palette.accent }]}>
                      {formatFloorBadge(fl)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Pressable
              onPress={() => onCopy(msg.content, msg.id)}
              hitSlop={6}
              style={styles.copyInlineBtn}
            >
              <Ionicons
                name={isCopied ? 'checkmark' : 'copy-outline'}
                size={12}
                color={palette.textMuted}
              />
              <Text style={[styles.copyInlineText, { color: palette.textMuted }]}>
                {isCopied ? '已复制' : '复制'}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
});

export function AiThreadChatModal({
  visible,
  threadKey,
  threadTitle,
  boardName,
  floors,
  focusFloor,
  suggestedQuestions,
  onJumpFloor,
  onClose,
  onOpenSettings,
}: {
  visible: boolean;
  threadKey?: string;
  threadTitle: string;
  boardName?: string;
  floors: AiThreadFloorInput[];
  focusFloor?: AiChatFocusFloor | null;
  suggestedQuestions?: string[];
  onJumpFloor?: (floor: number) => void;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { palette } = useApp();
  const { config, runtime } = useAiConfig();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const [messages, setMessages] = useState<DisplayChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [pickedImages, setPickedImages] = useState<PickedLocalImage[]>([]);
  const [sending, setSending] = useState(false);
  const [sendingStatus, setSendingStatus] = useState('正在思考中…');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const sendingRef = useRef(false);
  const pickingRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const pendingTurnRef = useRef<PendingTurnSnapshot | null>(null);
  const msgSeqRef = useRef(0);
  const threadKeyRef = useRef(threadKey);
  const pickedImagesRef = useRef(pickedImages);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const threadImageCacheRef = useRef<Map<string, CachedThreadImage>>(new Map());
  const threadImageCacheBytesRef = useRef(0);

  threadKeyRef.current = threadKey;
  pickedImagesRef.current = pickedImages;

  const clearManagedTimer = useCallback((key: string) => {
    const prev = timersRef.current.get(key);
    if (prev !== undefined) {
      clearTimeout(prev);
      timersRef.current.delete(key);
    }
  }, []);

  const clearAllManagedTimers = useCallback(() => {
    for (const handle of timersRef.current.values()) {
      clearTimeout(handle);
    }
    timersRef.current.clear();
  }, []);

  const scheduleManagedTimer = useCallback((key: string, fn: () => void, delayMs: number) => {
    const prev = timersRef.current.get(key);
    if (prev !== undefined) {
      clearTimeout(prev);
    }
    const handle = setTimeout(() => {
      timersRef.current.delete(key);
      if (!mountedRef.current) return;
      fn();
    }, delayMs);
    timersRef.current.set(key, handle);
  }, []);

  const clearThreadImageCache = useCallback(() => {
    threadImageCacheRef.current.clear();
    threadImageCacheBytesRef.current = 0;
  }, []);

  const putThreadImageCache = useCallback((url: string, entry: CachedThreadImage) => {
    if (entry.byteLength > MAX_CACHED_THREAD_BYTES) return;
    const cache = threadImageCacheRef.current;
    const existing = cache.get(url);
    if (existing) {
      threadImageCacheBytesRef.current = Math.max(
        0,
        threadImageCacheBytesRef.current - existing.byteLength
      );
      cache.delete(url);
    }
    while (
      cache.size >= MAX_CACHED_THREAD_IMAGES ||
      (cache.size > 0 && threadImageCacheBytesRef.current + entry.byteLength > MAX_CACHED_THREAD_BYTES)
    ) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = cache.get(oldestKey);
      cache.delete(oldestKey);
      if (oldestVal) {
        threadImageCacheBytesRef.current = Math.max(
          0,
          threadImageCacheBytesRef.current - oldestVal.byteLength
        );
      }
    }
    if (entry.byteLength <= MAX_CACHED_THREAD_BYTES) {
      cache.set(url, entry);
      threadImageCacheBytesRef.current += entry.byteLength;
    }
  }, []);

  const rollbackPendingTurn = useCallback((pending: PendingTurnSnapshot | null) => {
    if (!pending || !mountedRef.current) return;
    setMessages((prev) => prev.filter((m) => m.id !== pending.userMsgId));
    if (pending.rawInput) {
      setInput((cur) => (cur.length > 0 ? cur : pending.rawInput));
    }
    if (pending.pickedSnapshot.length > 0) {
      setPickedImages((cur) => (cur.length > 0 ? cur : pending.pickedSnapshot));
    }
  }, []);

  const cancelInFlight = useCallback(
    (opts?: { rollbackUnpaired?: boolean; clearError?: boolean; resetCopied?: boolean }) => {
      requestIdRef.current += 1;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      const pending = pendingTurnRef.current;
      pendingTurnRef.current = null;
      sendingRef.current = false;

      if (!mountedRef.current) return;
      if (opts?.rollbackUnpaired && pending) {
        rollbackPendingTurn(pending);
      }
      setSending(false);
      setSendingStatus('正在思考中…');
      if (opts?.clearError) {
        setErrorMsg(null);
      }
      if (opts?.resetCopied) {
        clearManagedTimer('copy');
        setCopiedMsgId(null);
      }
    },
    [clearManagedTimer, rollbackPendingTurn]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sendingRef.current = false;
      pickingRef.current = false;
      requestIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      pendingTurnRef.current = null;
      clearAllManagedTimers();
      clearThreadImageCache();
    };
  }, [clearAllManagedTimers, clearThreadImageCache]);

  useEffect(() => {
    cancelInFlight({ rollbackUnpaired: false, clearError: true, resetCopied: true });
    clearManagedTimer('scroll');
    clearManagedTimer('focus');
    clearThreadImageCache();
    setMessages([]);
    setPickedImages([]);
    setInput('');
  }, [threadKey, cancelInFlight, clearManagedTimer, clearThreadImageCache]);

  useEffect(() => {
    if (!visible) {
      clearManagedTimer('scroll');
      clearManagedTimer('focus');
      cancelInFlight({ rollbackUnpaired: true, clearError: true, resetCopied: true });
    }
  }, [visible, cancelInFlight, clearManagedTimer]);

  useEffect(() => {
    if (!visible) return;
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      scheduleManagedTimer(
        'scroll',
        () => scrollRef.current?.scrollToEnd({ animated: true }),
        80
      );
    });
    return () => sub.remove();
  }, [visible, scheduleManagedTimer]);

  const handleCloseModal = useCallback(() => {
    clearManagedTimer('scroll');
    clearManagedTimer('focus');
    cancelInFlight({ rollbackUnpaired: true, clearError: true, resetCopied: true });
    onClose();
  }, [cancelInFlight, clearManagedTimer, onClose]);

  const handleClearChat = useCallback(() => {
    cancelInFlight({ rollbackUnpaired: false, clearError: true, resetCopied: true });
    setMessages([]);
  }, [cancelInFlight]);

  const handleStopGeneration = useCallback(() => {
    cancelInFlight({ rollbackUnpaired: true, clearError: true });
  }, [cancelInFlight]);

  const promptRows = useMemo(() => {
    const aiSuggestions = (suggestedQuestions || [])
      .map((s) => s.trim())
      .filter(Boolean);
    const first = aiSuggestions[0] || FALLBACK_PROMPTS[0];
    const second = aiSuggestions[1] || FALLBACK_PROMPTS[1];
    return [
      {
        key: 'q1',
        icon: 'sparkles-outline' as const,
        label: first,
        mode: 'send' as const,
      },
      {
        key: 'q2',
        icon: 'chatbubble-ellipses-outline' as const,
        label: second,
        mode: 'send' as const,
      },
      {
        key: 'user_lookup',
        icon: 'person-outline' as const,
        label: '填入用户 ID，查看 TA 在本帖的全部发言',
        mode: 'prefill' as const,
      },
    ];
  }, [suggestedQuestions]);

  const handlePickAlbumImages = async () => {
    if (pickingRef.current || sendingRef.current || sending) return;
    const startThreadKey = threadKeyRef.current;
    const currentPicked = pickedImagesRef.current;
    const remaining = MAX_PICKED_IMAGES - currentPicked.length;
    if (remaining <= 0) {
      setErrorMsg(`最多可上传 ${MAX_PICKED_IMAGES} 张相册图片，请先删减后再选。`);
      return;
    }
    pickingRef.current = true;
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.6,
        base64: true,
      });
      if (!mountedRef.current || threadKeyRef.current !== startThreadKey || sendingRef.current) {
        return;
      }
      if (res.canceled || !res.assets?.length) return;

      const existingNow = pickedImagesRef.current;
      const slotsLeft = MAX_PICKED_IMAGES - existingNow.length;
      if (slotsLeft <= 0) {
        setErrorMsg(`最多可上传 ${MAX_PICKED_IMAGES} 张相册图片，请先删减后再选。`);
        return;
      }

      let runningBytes = existingNow.reduce((sum, img) => sum + img.approxBytes, 0);
      const added: PickedLocalImage[] = [];
      let skippedSingleOversize = 0;
      let skippedTotalOversize = 0;
      let skippedUnreadable = 0;

      for (let i = 0; i < res.assets.length; i++) {
        if (added.length >= slotsLeft) break;
        const asset = res.assets[i];
        if (!asset.base64) {
          skippedUnreadable += 1;
          continue;
        }
        const approxBytes = Math.ceil((asset.base64.length * 3) / 4);
        if (approxBytes > MAX_SINGLE_PICKED_IMAGE_BYTES) {
          skippedSingleOversize += 1;
          continue;
        }
        if (runningBytes + approxBytes > MAX_TOTAL_IMAGE_BYTES) {
          skippedTotalOversize += 1;
          continue;
        }
        const mimeType = asset.mimeType || 'image/jpeg';
        runningBytes += approxBytes;
        added.push({
          id: `pick_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          uri: asset.uri,
          mimeType,
          base64: asset.base64,
          approxBytes,
        });
      }

      const skipReasons: string[] = [];
      if (skippedSingleOversize > 0) {
        skipReasons.push(`${skippedSingleOversize} 张单图超过 4.5 MB`);
      }
      if (skippedTotalOversize > 0) {
        skipReasons.push(`${skippedTotalOversize} 张超出总上限 16 MB`);
      }
      if (skippedUnreadable > 0) {
        skipReasons.push(`${skippedUnreadable} 张无法读取内容`);
      }

      if (added.length === 0) {
        setErrorMsg(
          skipReasons.length > 0
            ? `所选图片均未加入（${skipReasons.join('，')}），建议压缩或删减后重试。`
            : '未能读取所选图片内容，请重试选择。'
        );
        return;
      }

      setPickedImages((prev) => [...prev, ...added].slice(0, MAX_PICKED_IMAGES));
      setErrorMsg(
        skipReasons.length > 0
          ? `已添加 ${added.length} 张，自动跳过体积超限或异常图片（${skipReasons.join('，')}）。`
          : null
      );
    } catch (err) {
      if (!mountedRef.current || threadKeyRef.current !== startThreadKey) return;
      setErrorMsg(err instanceof Error ? err.message : '打开相册选图失败');
    } finally {
      pickingRef.current = false;
    }
  };

  const handleJumpFloor = useCallback(
    (floorNum: number) => {
      if (!onJumpFloor) return;
      Keyboard.dismiss();
      handleCloseModal();
      scheduleManagedTimer(
        'jumpFloor',
        () => {
          onJumpFloor(floorNum);
        },
        120
      );
    },
    [handleCloseModal, onJumpFloor, scheduleManagedTimer]
  );

  const handleCopyReply = useCallback(
    async (text: string, msgId: string) => {
      try {
        await copyTextNative(text);
        if (!mountedRef.current) return;
        setCopiedMsgId(msgId);
        scheduleManagedTimer(
          'copy',
          () => setCopiedMsgId((cur) => (cur === msgId ? null : cur)),
          1500
        );
      } catch {
        // ignore clipboard failure
      }
    },
    [scheduleManagedTimer]
  );

  const sendQuestion = async (rawQuestion: string) => {
    const pickedSnapshot = [...pickedImagesRef.current];
    const trimmedRaw = rawQuestion.trim();
    const q = trimmedRaw || (pickedSnapshot.length > 0 ? '请帮我解读这些图片' : '');
    if (!q || sendingRef.current) return;

    if (!runtime.isConfigured) {
      setErrorMsg('尚未填写当前服务商的 API Key 或模型，请先前往「AI 助手设置」。');
      return;
    }

    if (pickedSnapshot.length > 0) {
      const totalBytes = pickedSnapshot.reduce((sum, img) => sum + img.approxBytes, 0);
      if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
        const mb = (totalBytes / (1024 * 1024)).toFixed(1);
        setErrorMsg(`所选图片总体积约 ${mb} MB，超过接口常见上限（16 MB），请删减几张后再发。`);
        return;
      }
    }

    sendingRef.current = true;
    requestIdRef.current += 1;
    const reqId = requestIdRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    msgSeqRef.current += 1;
    const userMsgId = `msg_u_${Date.now()}_${msgSeqRef.current}`;
    const pendingSnapshot: PendingTurnSnapshot = {
      userMsgId,
      rawInput: rawQuestion,
      pickedSnapshot,
    };
    pendingTurnRef.current = pendingSnapshot;

    const historySnapshot: AiChatMessage[] = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const baseUserMsg: DisplayChatMessage = {
      id: userMsgId,
      role: 'user',
      content: q,
      attachedPhotoCount: pickedSnapshot.length > 0 ? pickedSnapshot.length : undefined,
    };

    setErrorMsg(null);
    setInput('');
    setPickedImages([]);
    setMessages((prev) => trimMessageHistory([...prev, baseUserMsg]));
    setSending(true);
    setSendingStatus('正在准备上下文…');
    scheduleManagedTimer('scroll', () => scrollRef.current?.scrollToEnd({ animated: true }), 80);

    const endpointSnapshot = { ...runtime };

    try {
      let images: AiImageInput[] | undefined;
      let imageManifestNote: string | undefined;

      if (pickedSnapshot.length > 0) {
        images = pickedSnapshot.map((p) => ({
          mimeType: p.mimeType,
          base64: p.base64,
        }));
        imageManifestNote = `【本次随消息附带了用户手动上传的 ${images.length} 张图片，请结合图片内容回答】`;
      } else if (config.autoVision && endpointSnapshot.supportsVision) {
        const { selected, omittedFloors } = selectThreadImageCandidates({
          floors,
          question: q,
          focusFloor,
          maxImages: MAX_AUTO_VISION_IMAGES,
        });
        if (selected.length > 0) {
          const dedupedSelected: Array<{ url: string; displayLabel: string }> = [];
          const seenUrlSet = new Set<string>();
          for (const c of selected) {
            const cleanUrl = c.url.trim();
            if (!cleanUrl || seenUrlSet.has(cleanUrl)) continue;
            seenUrlSet.add(cleanUrl);
            dedupedSelected.push({
              url: cleanUrl,
              displayLabel: `${c.floorLabel} (${c.author})`,
            });
          }

          const turnCacheHits = new Map<string, CachedThreadImage>();
          const missingItems: Array<{ url: string; displayLabel: string }> = [];
          for (const item of dedupedSelected) {
            const cached = threadImageCacheRef.current.get(item.url);
            if (cached) {
              // Refresh LRU recency before inserting newly fetched images so current-turn hits sit at MRU tail
              threadImageCacheRef.current.delete(item.url);
              threadImageCacheRef.current.set(item.url, cached);
              turnCacheHits.set(item.url, cached);
            } else {
              missingItems.push(item);
            }
          }
          let failedCount = 0;

          if (missingItems.length > 0) {
            setSendingStatus(`正在自动拉取 ${missingItems.length} 张帖内配图…`);
            const fetched = await fetchLabeledImagesAsBase64(
              missingItems.map((item, idx) => ({
                url: item.url,
                label: `${idx}::${item.url}`,
              })),
              {
                referer: 'https://tieba.baidu.com/',
                maxImages: missingItems.length,
                maxBytesPerImage: MAX_SINGLE_PICKED_IMAGE_BYTES,
                maxTotalBytes: MAX_AUTO_VISION_TOTAL_BYTES,
                timeoutMs: 10000,
                signal: controller.signal,
              }
            );
            if (!mountedRef.current || requestIdRef.current !== reqId || controller.signal.aborted) {
              return;
            }
            failedCount = fetched.failedCount;
            for (let i = 0; i < fetched.images.length; i++) {
              const rawLbl = fetched.labels[i] || '';
              const sepIdx = rawLbl.indexOf('::');
              const matchedUrl = sepIdx >= 0 ? rawLbl.slice(sepIdx + 2) : '';
              const imgInput = fetched.images[i];
              if (matchedUrl && imgInput) {
                const byteLength = Math.ceil((imgInput.base64.length * 3) / 4);
                putThreadImageCache(matchedUrl, { input: imgInput, byteLength });
              }
            }
          }

          const resolvedImages: AiImageInput[] = [];
          const resolvedLabels: string[] = [];
          let resolvedBytes = 0;
          for (const item of dedupedSelected) {
            const cached =
              threadImageCacheRef.current.get(item.url) ?? turnCacheHits.get(item.url);
            if (!cached) continue;
            // Refresh LRU recency only if entry is still tracked in cache (avoid byte-counter drift)
            if (threadImageCacheRef.current.has(item.url)) {
              threadImageCacheRef.current.delete(item.url);
              threadImageCacheRef.current.set(item.url, cached);
            }
            if (
              resolvedBytes + cached.byteLength > MAX_AUTO_VISION_TOTAL_BYTES &&
              resolvedImages.length > 0
            ) {
              continue;
            }
            resolvedBytes += cached.byteLength;
            resolvedImages.push(cached.input);
            resolvedLabels.push(item.displayLabel);
          }

          if (resolvedImages.length > 0) {
            images = resolvedImages;
            const manifestLines = resolvedLabels.map((lbl, i) => `图${i + 1}：${lbl}`);
            imageManifestNote = `【本次随消息附带的帖内配图对应楼层（共 ${resolvedImages.length} 张）】\n${manifestLines.join('\n')}`;
            const omittedText =
              omittedFloors.length > 0
                ? `（另有 ${omittedFloors.slice(0, 4).map((f) => `#${f}`).join('、')} 等带图，点名楼号可看）`
                : '';
            const cacheTag = missingItems.length === 0 ? '（复用缓存）' : '';
            const autoNote = `已自动附带 ${resolvedImages.length} 张帖内配图${cacheTag}${omittedText}`;
            setMessages((prev) =>
              prev.map((m) => (m.id === userMsgId ? { ...m, autoVisionNote: autoNote } : m))
            );
          } else if (failedCount > 0) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === userMsgId
                  ? { ...m, autoVisionNote: '帖内配图拉取失败或超限，本次仅按文字回答' }
                  : m
              )
            );
          }
        }
      }

      if (!mountedRef.current || requestIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }

      setSendingStatus('正在思考中…');
      const focusNote = focusFloor
        ? `${focusFloor.floorLabel} ${focusFloor.author}：${stripHtmlTags(focusFloor.text).slice(0, 600)}`
        : undefined;

      const res = await askThreadWithAi({
        endpoint: endpointSnapshot,
        communityName: '百度贴吧',
        boardName: boardName ? `${boardName}吧` : undefined,
        title: threadTitle,
        floors,
        maxFloors: config.floorLimit,
        history: historySnapshot,
        question: q,
        images,
        imageManifestNote,
        focusFloorNote: focusNote,
        signal: controller.signal,
      });

      if (!mountedRef.current || requestIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }

      pendingTurnRef.current = null;
      msgSeqRef.current += 1;
      const assistantMsg: DisplayChatMessage = {
        id: `msg_a_${Date.now()}_${msgSeqRef.current}`,
        role: 'assistant',
        content: res.text,
      };
      setMessages((prev) => trimMessageHistory([...prev, assistantMsg]));
      scheduleManagedTimer('scroll', () => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    } catch (err) {
      if (!mountedRef.current || requestIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }
      const pending = pendingTurnRef.current;
      pendingTurnRef.current = null;
      rollbackPendingTurn(pending);
      if (err instanceof AiRequestError && err.isAborted) return;
      setErrorMsg(err instanceof Error ? err.message : '请求失败，请检查 AI 设置或网络');
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (requestIdRef.current === reqId) {
        sendingRef.current = false;
        if (mountedRef.current) {
          setSending(false);
          setSendingStatus('正在思考中…');
        }
      }
    }
  };

  const canSend = !sending && (Boolean(input.trim()) || pickedImages.length > 0);
  const focusPreviewText = focusFloor ? stripHtmlTags(focusFloor.text) : '';
  const pickedTotalMb = useMemo(() => {
    const bytes = pickedImages.reduce((sum, img) => sum + img.approxBytes, 0);
    return (bytes / (1024 * 1024)).toFixed(1);
  }, [pickedImages]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleCloseModal}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}
      >
        <Pressable style={styles.dismissArea} onPress={handleCloseModal} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.modalBg,
              borderColor: palette.glassBorder,
              paddingBottom: Math.max(12, insets.bottom + 8),
            },
          ]}
        >
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: palette.divider }]} />
          </View>

          <View style={[styles.header, { borderBottomColor: palette.divider }]}>
            <View style={styles.headerLeft}>
              <View style={[styles.sparkCircle, { backgroundColor: palette.accent }]}>
                <Ionicons name="sparkles" size={14} color={palette.accentText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.headerTitle, { color: palette.text }]}>
                  问问 AI 助手（当前帖）
                </Text>
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  numberOfLines={1}
                  style={[styles.headerSub, { color: palette.textMuted }]}
                >
                  {runtime.shortLabel} · 已挂载 {floors.length} 层
                </Text>
              </View>
            </View>

            <View style={styles.headerRight}>
              {messages.length > 0 ? (
                <Pressable onPress={handleClearChat} hitSlop={8} style={styles.iconBtn}>
                  <Ionicons name="trash-outline" size={18} color={palette.textMuted} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  handleCloseModal();
                  onOpenSettings();
                }}
                hitSlop={8}
                style={styles.iconBtn}
              >
                <Ionicons name="settings-outline" size={18} color={palette.textSecondary} />
              </Pressable>
              <Pressable onPress={handleCloseModal} hitSlop={8} style={styles.iconBtn}>
                <Ionicons name="close" size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
          </View>

          {focusFloor ? (
            <View
              style={[
                styles.focusBanner,
                { backgroundColor: palette.surfaceAlt, borderLeftColor: palette.accent },
              ]}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={2}
                style={[styles.focusText, { color: palette.textSecondary }]}
              >
                已定位 {focusFloor.floorLabel} ({focusFloor.author})：{focusPreviewText || '（图片楼层）'}
              </Text>
            </View>
          ) : null}

          <ScrollView
            ref={scrollRef}
            style={styles.chatScroll}
            contentContainerStyle={styles.chatContent}
            keyboardShouldPersistTaps="handled"
          >
            {messages.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyTitle, { color: palette.text }]}>
                  想了解这个帖子的什么？
                </Text>

                <View style={styles.promptList}>
                  {promptRows.map((item) => (
                    <Pressable
                      key={item.key}
                      disabled={sending}
                      onPress={() => {
                        if (item.mode === 'send') {
                          void sendQuestion(item.label);
                        } else {
                          setInput(USER_LOOKUP_PREFILL);
                          scheduleManagedTimer('focus', () => inputRef.current?.focus(), 40);
                        }
                      }}
                      style={({ pressed }) => [
                        styles.promptListRow,
                        { backgroundColor: pressed ? palette.surfaceAlt : 'transparent' },
                      ]}
                    >
                      <Ionicons
                        name={item.icon}
                        size={18}
                        color={item.mode === 'prefill' ? palette.cyan : palette.accent}
                        style={styles.promptRowIcon}
                      />
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[styles.promptRowText, { color: palette.text }]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyHint, { color: palette.textMuted }]}>
                  长按楼层昵称可复制 ID；提问中打「22楼」会自动附带该楼配图
                </Text>
              </View>
            ) : (
              messages.map((msg) => (
                <ChatMessageItem
                  key={msg.id}
                  msg={msg}
                  isCopied={copiedMsgId === msg.id}
                  canJumpFloor={Boolean(onJumpFloor)}
                  onJumpFloor={handleJumpFloor}
                  onCopy={handleCopyReply}
                  palette={palette}
                />
              ))
            )}

            {sending ? (
              <View style={[styles.msgRow, styles.msgRowBot]}>
                <View
                  style={[
                    styles.bubble,
                    styles.thinkingBubble,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder, borderWidth: 1 },
                  ]}
                >
                  <ActivityIndicator size="small" color={palette.accent} />
                  <Text style={[styles.thinkingText, { color: palette.textMuted }]}>{sendingStatus}</Text>
                  <Pressable
                    onPress={handleStopGeneration}
                    hitSlop={6}
                    style={[
                      styles.stopPillBtn,
                      { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                    ]}
                  >
                    <Ionicons name="stop" size={11} color={palette.danger} />
                    <Text style={[styles.stopPillText, { color: palette.danger }]}>停止生成</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {errorMsg ? (
              <View
                style={[
                  styles.errBanner,
                  { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                ]}
              >
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.errBannerText, { color: palette.danger }]}>
                  {errorMsg}
                </Text>
                <Pressable
                  onPress={() => {
                    handleCloseModal();
                    onOpenSettings();
                  }}
                  style={[styles.errSettingBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accentText }}>
                    去设置
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>

          {pickedImages.length > 0 ? (
            <View style={[styles.pickedBar, { borderTopColor: palette.divider }]}>
              <View style={styles.pickedMetaRow}>
                <Text style={[styles.pickedMetaText, { color: palette.textMuted }]}>
                  已选相册图片 {pickedImages.length}/{MAX_PICKED_IMAGES} · 约 {pickedTotalMb} MB
                </Text>
                <Pressable onPress={() => setPickedImages([])} hitSlop={8}>
                  <Text style={[styles.pickedClearText, { color: palette.accent }]}>清空</Text>
                </Pressable>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                style={styles.pickedStripScroll}
                contentContainerStyle={styles.pickedStripContent}
              >
                {pickedImages.map((img) => (
                  <View key={img.id} style={styles.pickedThumbWrap}>
                    <ExpoImage
                      source={{ uri: img.uri }}
                      style={[styles.pickedThumb, { borderColor: palette.glassBorder }]}
                      contentFit="cover"
                    />
                    <Pressable
                      onPress={() =>
                        setPickedImages((prev) => prev.filter((item) => item.id !== img.id))
                      }
                      hitSlop={6}
                      style={styles.pickedRemoveBtn}
                    >
                      <Ionicons name="close" size={11} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            </View>
          ) : null}

          <View style={[styles.inputRow, { borderTopColor: palette.divider }]}>
            <Pressable
              disabled={sending}
              onPress={handlePickAlbumImages}
              style={[
                styles.visionBtn,
                {
                  backgroundColor: pickedImages.length > 0 ? palette.accentSoft : palette.surfaceAlt,
                  borderColor: pickedImages.length > 0 ? palette.accent : palette.divider,
                  opacity: sending ? 0.55 : 1,
                },
              ]}
            >
              <Ionicons
                name="image-outline"
                size={18}
                color={pickedImages.length > 0 ? palette.accent : palette.textSecondary}
              />
              {pickedImages.length > 0 ? (
                <View style={[styles.visionBadge, { backgroundColor: palette.accent }]}>
                  <Text style={styles.visionBadgeText}>{pickedImages.length}</Text>
                </View>
              ) : null}
            </Pressable>
            <TextInput
              ref={inputRef}
              value={input}
              onChangeText={setInput}
              placeholder="提问、打楼号看图，或粘贴 ID 查发言…"
              placeholderTextColor={palette.textMuted}
              returnKeyType="send"
              onSubmitEditing={() => {
                if (!sending) void sendQuestion(input);
              }}
              style={[
                styles.textInput,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.divider,
                  color: palette.text,
                },
              ]}
            />
            {sending ? (
              <Pressable
                onPress={handleStopGeneration}
                accessibilityLabel="停止生成"
                style={[styles.sendBtn, { backgroundColor: palette.danger }]}
              >
                <Ionicons name="stop" size={16} color="#FFFFFF" />
              </Pressable>
            ) : (
              <Pressable
                disabled={!canSend}
                onPress={() => void sendQuestion(input)}
                style={[
                  styles.sendBtn,
                  {
                    backgroundColor: palette.accent,
                    opacity: canSend ? 1 : 0.45,
                  },
                ]}
              >
                <Ionicons name="arrow-up" size={18} color={palette.accentText} />
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  dismissArea: { flex: 1, minHeight: 48 },
  sheet: {
    height: '82%',
    maxHeight: '90%',
    minHeight: 300,
    flexShrink: 1,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    overflow: 'hidden',
  },
  handleWrap: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  handle: { width: 38, height: 4, borderRadius: 99 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 },
  sparkCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 14.5, fontWeight: '800' },
  headerSub: { fontSize: 11.5, marginTop: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconBtn: { padding: 6 },
  focusBanner: {
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderLeftWidth: 3,
  },
  focusText: { fontSize: 12, lineHeight: 17 },
  chatScroll: { flex: 1 },
  chatContent: { padding: 14, gap: 10, flexGrow: 1 },
  emptyWrap: {
    paddingTop: 18,
    paddingHorizontal: 6,
    gap: 14,
  },
  emptyTitle: { fontSize: 16, fontWeight: '800', paddingHorizontal: 8 },
  promptList: { gap: 4 },
  promptListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  promptRowIcon: { width: 20, textAlign: 'center' },
  promptRowText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  emptyHint: { fontSize: 11.5, lineHeight: 17, paddingHorizontal: 10, marginTop: 4 },
  msgRow: { flexDirection: 'row' },
  msgRowUser: { justifyContent: 'flex-end' },
  msgRowBot: { justifyContent: 'flex-start' },
  bubble: {
    maxWidth: '88%',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 6,
  },
  bubbleText: { fontSize: 13.5, lineHeight: 20 },
  userPhotoTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    opacity: 0.9,
  },
  userPhotoTagText: { fontSize: 11, fontWeight: '700' },
  replyFloorChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 2,
  },
  replyFloorChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
  },
  replyFloorChipText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  copyInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 4,
    paddingTop: 2,
  },
  copyInlineText: { fontSize: 11 },
  thinkingBubble: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  thinkingText: { fontSize: 12.5 },
  stopPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  stopPillText: { fontSize: 11.5, fontWeight: '700' },
  errBanner: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  errBannerText: { flex: 1, fontSize: 12, lineHeight: 17 },
  errSettingBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  pickedBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 6,
  },
  pickedMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickedMetaText: { fontSize: 11.5, fontWeight: '600' },
  pickedClearText: { fontSize: 11.5, fontWeight: '700' },
  pickedStripScroll: { flexGrow: 0, flexShrink: 0 },
  pickedStripContent: { gap: 8, paddingVertical: 2 },
  pickedThumbWrap: { position: 'relative' },
  pickedThumb: {
    width: 54,
    height: 54,
    borderRadius: 10,
    borderWidth: 1,
  },
  pickedRemoveBtn: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  visionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  visionBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  visionBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  textInput: {
    flex: 1,
    minHeight: 38,
    maxHeight: 96,
    borderRadius: 19,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
