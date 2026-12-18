import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
  type AiChatMessage,
  type AiThreadFloorInput,
} from '@/services/aiAssistant';
import { fetchImagesAsBase64, useAiConfig } from '@/services/aiStorage';
import { copyTextNative } from '../../modules/tieba-cookie-bridge';

export interface AiChatFocusFloor {
  floorLabel: string;
  author: string;
  text: string;
  imageUrls?: string[];
}

const QUICK_PROMPTS = [
  '吧友们最推荐哪个方案？',
  '帮我整理楼里的避坑点',
  '把核心讨论翻成大白话',
  '解读一下帖子里的配图',
];

export function AiThreadChatModal({
  visible,
  threadTitle,
  boardName,
  floors,
  focusFloor,
  onClose,
  onOpenSettings,
}: {
  visible: boolean;
  threadTitle: string;
  boardName?: string;
  floors: AiThreadFloorInput[];
  focusFloor?: AiChatFocusFloor | null;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { palette } = useApp();
  const { config, runtime } = useAiConfig();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [includeImages, setIncludeImages] = useState(config.autoVision && runtime.supportsVision);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    setIncludeImages(config.autoVision && runtime.supportsVision);
  }, [config.autoVision, runtime.supportsVision]);

  const sendQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || sending) return;

    if (!runtime.isConfigured) {
      setErrorMsg('尚未填写当前服务商的 API Key 或模型，请先前往「AI 助手设置」。');
      return;
    }

    setErrorMsg(null);
    setInput('');
    const historySnapshot = [...messages];
    const nextWithUser: AiChatMessage[] = [...historySnapshot, { role: 'user', content: q }];
    setMessages(nextWithUser);
    setSending(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

    try {
      const candidateImages: string[] = [];
      if (includeImages && runtime.supportsVision) {
        if (focusFloor?.imageUrls?.length) {
          candidateImages.push(...focusFloor.imageUrls);
        }
        const opFloor = floors[0];
        if (opFloor?.imageUrls?.length) {
          candidateImages.push(...opFloor.imageUrls);
        }
      }
      const images =
        candidateImages.length > 0
          ? await fetchImagesAsBase64(candidateImages, {
              referer: 'https://tieba.baidu.com/',
              maxImages: 2,
            })
          : undefined;

      const focusNote = focusFloor
        ? `${focusFloor.floorLabel} ${focusFloor.author}：${focusFloor.text.slice(0, 600)}`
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
        focusFloorNote: focusNote,
      });

      setMessages((prev) => [...prev, { role: 'assistant', content: res.text }]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '请求 AI 失败，请稍后重试');
    } finally {
      setSending(false);
    }
  };

  const handleCopyReply = async (text: string, idx: number) => {
    await copyTextNative(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1500);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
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
                  {runtime.shortLabel} · 已挂载 {Math.min(floors.length, config.floorLimit)} 层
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
                已定位 {focusFloor.floorLabel} ({focusFloor.author})：{focusFloor.text || '（图片楼层）'}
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
              <View style={styles.emptyGuide}>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyTitle, { color: palette.text }]}>
                  想了解这个帖子的什么？
                </Text>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptySub, { color: palette.textMuted }]}>
                  已读取当前加载的楼层内容，你可以直接点下方快捷问题，或者自由提问。
                </Text>
              </View>
            ) : (
              messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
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
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        selectable
                        style={[
                          styles.bubbleText,
                          { color: isUser ? palette.accentText : palette.text },
                        ]}
                      >
                        {msg.content}
                      </Text>
                      {!isUser ? (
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
                      ) : null}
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
                  <Text style={[styles.thinkingText, { color: palette.textMuted }]}>正在思考中…</Text>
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

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.quickRow}
          >
            {QUICK_PROMPTS.map((qp) => (
              <Pressable
                key={qp}
                disabled={sending}
                onPress={() => sendQuestion(qp)}
                style={[
                  styles.quickChip,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.divider },
                ]}
              >
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.quickChipText, { color: palette.textSecondary }]}>
                  {qp}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={styles.inputRow}>
            <Pressable
              onPress={() => setIncludeImages((v) => !v)}
              style={[
                styles.visionBtn,
                {
                  backgroundColor:
                    includeImages && runtime.supportsVision ? palette.accentSoft : palette.surfaceAlt,
                  borderColor:
                    includeImages && runtime.supportsVision ? palette.accent : palette.divider,
                },
              ]}
            >
              <Ionicons
                name="image-outline"
                size={18}
                color={
                  includeImages && runtime.supportsVision ? palette.accent : palette.textMuted
                }
              />
            </Pressable>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder="基于本帖继续提问…"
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
              disabled={sending || !input.trim()}
              onPress={() => sendQuestion(input)}
              style={[
                styles.sendBtn,
                {
                  backgroundColor: palette.accent,
                  opacity: sending || !input.trim() ? 0.45 : 1,
                },
              ]}
            >
              <Ionicons name="arrow-up" size={18} color={palette.accentText} />
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  dismissArea: { flex: 1 },
  sheet: {
    height: '80%',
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
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderLeftWidth: 3,
  },
  focusText: { fontSize: 12, lineHeight: 17 },
  chatScroll: { flex: 1 },
  chatContent: { padding: 14, gap: 10 },
  emptyGuide: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 20,
    gap: 6,
  },
  emptyTitle: { fontSize: 15, fontWeight: '700' },
  emptySub: { fontSize: 12.5, textAlign: 'center', lineHeight: 19 },
  msgRow: { flexDirection: 'row' },
  msgRowUser: { justifyContent: 'flex-end' },
  msgRowBot: { justifyContent: 'flex-start' },
  bubble: {
    maxWidth: '86%',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 6,
  },
  bubbleText: { fontSize: 13.5, lineHeight: 20 },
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
    gap: 8,
  },
  errBannerText: { flex: 1, fontSize: 12, lineHeight: 17 },
  errSettingBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  quickRow: { paddingHorizontal: 14, paddingBottom: 8, gap: 7 },
  quickChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickChipText: { fontSize: 12, fontWeight: '600' },
  inputRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 8 },
  visionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textInput: {
    flex: 1,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 13.5,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
