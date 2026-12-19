import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { useApp } from '@/context/AppContext';
import {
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
  attachedPhotoCount?: number;
  autoVisionNote?: string;
}

const MAX_PICKED_IMAGES = 10;
const MAX_TOTAL_IMAGE_BYTES = 16 * 1024 * 1024;
const USER_LOOKUP_PREFILL = '请总结本帖里以下用户的所有发言和观点（逐层标出 #楼号）： ';

const FALLBACK_PROMPTS = [
  '一句话总结这帖在聊啥',
  '楼里主要分哪几派，各自理由是什么？',
];

function formatFloorBadge(floor: number): string {
  return floor <= 1 ? '主楼' : `#${floor}`;
}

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
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    setMessages([]);
    setPickedImages([]);
    setErrorMsg(null);
    setInput('');
  }, [threadKey]);

  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    });
    return () => sub.remove();
  }, []);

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
    if (sending) return;
    const remaining = MAX_PICKED_IMAGES - pickedImages.length;
    if (remaining <= 0) {
      setErrorMsg(`最多可上传 ${MAX_PICKED_IMAGES} 张相册图片，请先删减后再选。`);
      return;
    }
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.6,
        base64: true,
      });
      if (res.canceled || !res.assets?.length) return;
      const added: PickedLocalImage[] = [];
      for (let i = 0; i < res.assets.length; i++) {
        const asset = res.assets[i];
        if (!asset.base64) continue;
        const mimeType = asset.mimeType || 'image/jpeg';
        const approxBytes = Math.ceil((asset.base64.length * 3) / 4);
        added.push({
          id: `pick_${Date.now()}_${i}`,
          uri: asset.uri,
          mimeType,
          base64: asset.base64,
          approxBytes,
        });
      }
      if (added.length === 0) {
        setErrorMsg('未能读取所选图片内容，请重试选择。');
        return;
      }
      setErrorMsg(null);
      setPickedImages((prev) => [...prev, ...added].slice(0, MAX_PICKED_IMAGES));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '打开相册选图失败');
    }
  };

  const handleJumpFloor = (floorNum: number) => {
    if (!onJumpFloor) return;
    Keyboard.dismiss();
    onClose();
    setTimeout(() => {
      onJumpFloor(floorNum);
    }, 120);
  };

  const renderFloorInlineText = (chunk: string, keyPrefix: string, bold: boolean) => {
    const parts = chunk.split(/((?:#\d{1,5}\b)|(?:第?\s*\d{1,5}\s*楼))/g);
    return parts.map((part, i) => {
      if (!part) return null;
      const m = part.match(/^#(\d{1,5})$|^第?\s*(\d{1,5})\s*楼$/);
      if (m && onJumpFloor) {
        const num = Number(m[1] || m[2]);
        if (Number.isFinite(num)) {
          return (
            <Text
              key={`${keyPrefix}_fl_${i}`}
              onPress={() => handleJumpFloor(num)}
              style={{ color: palette.accent, fontWeight: '800', textDecorationLine: 'underline' }}
            >
              {part}
            </Text>
          );
        }
      }
      return (
        <Text
          key={`${keyPrefix}_tx_${i}`}
          style={bold ? { fontWeight: '800', color: palette.text } : undefined}
        >
          {part}
        </Text>
      );
    });
  };

  const renderAssistantText = (content: string) => {
    const boldSegments = content.split(/(\*\*[^*\n]+?\*\*)/g);
    return (
      <Text
        {...ANDROID_SAFE_TEXT_PROPS}
        selectable
        style={[styles.bubbleText, { color: palette.text }]}
      >
        {boldSegments.map((seg, idx) => {
          if (!seg) return null;
          if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
            return (
              <React.Fragment key={`b_${idx}`}>
                {renderFloorInlineText(seg.slice(2, -2), `b_${idx}`, true)}
              </React.Fragment>
            );
          }
          return (
            <React.Fragment key={`p_${idx}`}>
              {renderFloorInlineText(seg, `p_${idx}`, false)}
            </React.Fragment>
          );
        })}
      </Text>
    );
  };

  const sendQuestion = async (rawQuestion: string) => {
    const pickedSnapshot = [...pickedImages];
    const q = rawQuestion.trim() || (pickedSnapshot.length > 0 ? '请帮我解读这些图片' : '');
    if (!q || sending) return;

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

    setErrorMsg(null);
    setInput('');
    setPickedImages([]);
    const historySnapshot: AiChatMessage[] = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const baseUserMsg: DisplayChatMessage = {
      role: 'user',
      content: q,
      attachedPhotoCount: pickedSnapshot.length > 0 ? pickedSnapshot.length : undefined,
    };
    let currentMsgs: DisplayChatMessage[] = [...messages, baseUserMsg];
    setMessages(currentMsgs);
    setSending(true);
    setSendingStatus('正在准备上下文…');
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

    try {
      let images: AiImageInput[] | undefined;
      let imageManifestNote: string | undefined;

      if (pickedSnapshot.length > 0) {
        images = pickedSnapshot.map((p) => ({
          mimeType: p.mimeType,
          base64: p.base64,
        }));
        imageManifestNote = `【本次随消息附带了用户手动上传的 ${images.length} 张图片，请结合图片内容回答】`;
      } else if (config.autoVision && runtime.supportsVision) {
        const { selected, omittedFloors } = selectThreadImageCandidates({
          floors,
          question: q,
          focusFloor,
          maxImages: 12,
        });
        if (selected.length > 0) {
          setSendingStatus(`正在自动拉取 ${selected.length} 张帖内配图…`);
          const fetched = await fetchLabeledImagesAsBase64(
            selected.map((c) => ({
              url: c.url,
              label: `${c.floorLabel} (${c.author})`,
            })),
            {
              referer: 'https://tieba.baidu.com/',
              maxImages: 12,
              maxBytesPerImage: 4_500_000,
              maxTotalBytes: 12_000_000,
              timeoutMs: 10000,
            }
          );
          if (fetched.images.length > 0) {
            images = fetched.images;
            const manifestLines = fetched.labels.map((lbl, i) => `图${i + 1}：${lbl}`);
            imageManifestNote = `【本次随消息附带的帖内配图对应楼层（共 ${fetched.images.length} 张）】\n${manifestLines.join('\n')}`;
            const omittedText =
              omittedFloors.length > 0
                ? `（另有 ${omittedFloors.slice(0, 4).map((f) => `#${f}`).join('、')} 等带图，点名楼号可看）`
                : '';
            const autoNote = `已自动附带 ${fetched.images.length} 张帖内配图${omittedText}`;
            currentMsgs = [
              ...messages,
              { ...baseUserMsg, autoVisionNote: autoNote },
            ];
            setMessages(currentMsgs);
          } else if (fetched.failedCount > 0) {
            currentMsgs = [
              ...messages,
              { ...baseUserMsg, autoVisionNote: '帖内配图拉取失败或超限，本次仅按文字回答' },
            ];
            setMessages(currentMsgs);
          }
        }
      }

      setSendingStatus('正在思考中…');
      const focusNote = focusFloor
        ? `${focusFloor.floorLabel} ${focusFloor.author}：${stripHtmlTags(focusFloor.text).slice(0, 600)}`
        : undefined;

      const res = await askThreadWithAi({
        endpoint: runtime,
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
      });
      setMessages([...currentMsgs, { role: 'assistant', content: res.text }]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '请求失败，请检查 AI 设置或网络');
      if (pickedSnapshot.length > 0) {
        setPickedImages(pickedSnapshot);
      }
    } finally {
      setSending(false);
    }
  };

  const handleCopyReply = async (text: string, idx: number) => {
    await copyTextNative(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1500);
  };

  const canSend = !sending && (Boolean(input.trim()) || pickedImages.length > 0);
  const focusPreviewText = focusFloor ? stripHtmlTags(focusFloor.text) : '';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}
      >
        <Pressable style={styles.dismissArea} onPress={onClose} />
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
                <Pressable onPress={() => setMessages([])} hitSlop={8} style={styles.iconBtn}>
                  <Ionicons name="trash-outline" size={18} color={palette.textMuted} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenSettings();
                }}
                hitSlop={8}
                style={styles.iconBtn}
              >
                <Ionicons name="settings-outline" size={18} color={palette.textSecondary} />
              </Pressable>
              <Pressable onPress={onClose} hitSlop={8} style={styles.iconBtn}>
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
                          sendQuestion(item.label);
                        } else {
                          setInput(USER_LOOKUP_PREFILL);
                          setTimeout(() => inputRef.current?.focus(), 40);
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
              messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const floorRefs = !isUser ? extractAllFloorRefsFromReply(msg.content) : [];
                return (
                  <View
                    key={`msg_${idx}`}
                    style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowBot]}
                  >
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
                          {renderAssistantText(msg.content)}
                          {floorRefs.length > 0 && onJumpFloor ? (
                            <View style={styles.replyFloorChips}>
                              {floorRefs.map((fl) => (
                                <Pressable
                                  key={`rfl_${idx}_${fl}`}
                                  onPress={() => handleJumpFloor(fl)}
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
                            onPress={() => handleCopyReply(msg.content, idx)}
                            hitSlop={6}
                            style={styles.copyInlineBtn}
                          >
                            <Ionicons
                              name={copiedIdx === idx ? 'checkmark' : 'copy-outline'}
                              size={12}
                              color={palette.textMuted}
                            />
                            <Text style={[styles.copyInlineText, { color: palette.textMuted }]}>
                              {copiedIdx === idx ? '已复制' : '复制'}
                            </Text>
                          </Pressable>
                        </>
                      )}
                    </View>
                  </View>
                );
              })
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
                    onClose();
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
                  已选相册图片 {pickedImages.length}/{MAX_PICKED_IMAGES}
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
              onPress={handlePickAlbumImages}
              style={[
                styles.visionBtn,
                {
                  backgroundColor: pickedImages.length > 0 ? palette.accentSoft : palette.surfaceAlt,
                  borderColor: pickedImages.length > 0 ? palette.accent : palette.divider,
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
              onSubmitEditing={() => sendQuestion(input)}
              style={[
                styles.textInput,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.divider,
                  color: palette.text,
                },
              ]}
            />
            <Pressable
              disabled={!canSend}
              onPress={() => sendQuestion(input)}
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
  thinkingBubble: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  thinkingText: { fontSize: 12.5 },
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
