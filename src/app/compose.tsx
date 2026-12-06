import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { TiebaApiError, tiebaApi } from '@/services/tiebaApi';
import { copyTextNative } from '../../modules/tieba-cookie-bridge';

const TIEBA_QUICK_EMOJIS = [
  { label: '滑稽', token: '#(滑稽)' },
  { label: '笑眼', token: '#(笑眼)' },
  { label: '吐舌', token: '#(吐舌)' },
  { label: '阴险', token: '#(阴险)' },
  { label: '真棒', token: '#(真棒)' },
  { label: '吃瓜', token: '#(吃瓜)' },
  { label: '惊讶', token: '#(惊讶)' },
  { label: '委屈', token: '#(委屈)' },
  { label: '汗', token: '#(汗)' },
  { label: '怒', token: '#(怒)' },
];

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
  }>();

  const router = useRouter();
  const { palette, session } = useApp();

  const mode = params.mode || 'reply';
  const kw = params.kw ? decodeURIComponent(params.kw) : '';
  const fid = params.fid ? decodeURIComponent(params.fid) : '';
  const tid = params.tid ? decodeURIComponent(params.tid) : '';
  const threadTitle = params.threadTitle ? decodeURIComponent(params.threadTitle) : '';
  const quotePid = params.quotePid ? decodeURIComponent(params.quotePid) : '';
  const replySpid = params.replySpid ? decodeURIComponent(params.replySpid) : '';
  const replyToAuthor = params.replyToAuthor ? decodeURIComponent(params.replyToAuthor) : '';
  const quotePreview = params.quotePreview ? decodeURIComponent(params.quotePreview) : '';
  const floorLabel = params.floor ? `${params.floor}楼` : '';

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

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

  const handleSubmit = async () => {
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
    if (!cleanContent) {
      Alert.alert('内容为空', '请先输入你想发表的内容。');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'thread') {
        const res = await tiebaApi.createThread({
          session,
          kw,
          fid: fid || undefined,
          title: cleanTitle,
          content: cleanContent,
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
      } else if (mode === 'subreply' && quotePid) {
        await tiebaApi.replyToSubFloor({
          session,
          kw,
          fid: fid || undefined,
          tid,
          quotePid,
          replySpid: replySpid || undefined,
          replyToAuthor: replyToAuthor || undefined,
          content: cleanContent,
        });
        Alert.alert('回复成功', '楼中楼回复已发送。', [
          { text: '好的', onPress: () => router.back() },
        ]);
      } else {
        await tiebaApi.replyToThread({
          session,
          kw,
          fid: fid || undefined,
          tid,
          content: cleanContent,
        });
        Alert.alert('回帖成功', '你的回复已发送，返回帖子即可刷新查看。', [
          { text: '好的', onPress: () => router.back() },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '发送失败，请稍后重试';
      const isVerify = err instanceof TiebaApiError && err.needsWebVerify;
      Alert.alert(
        isVerify ? '百度需要人机验证' : '直发未成功',
        `${msg}\n\n你的草稿已保留，可直接复制并在内置已登录网页原帖里完成发送。`,
        [
          { text: '继续编辑', style: 'cancel' },
          { text: '复制并去内置网页发送', onPress: openWebFallback },
        ]
      );
    } finally {
      setSubmitting(false);
    }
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
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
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
              value={content}
              onChangeText={setContent}
              placeholder={
                mode === 'thread'
                  ? '输入正文内容，下方可快捷插入贴吧经典表情…'
                  : '输入回复内容，理性讨论、友善交流…'
              }
              placeholderTextColor={palette.textMuted}
              multiline
              textAlignVertical="top"
              autoFocus
              style={[styles.bodyInput, { color: palette.text }]}
            />
          </View>

          {/* Quick Tieba Emoji Toolbar */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.emojiBar}
          >
            {TIEBA_QUICK_EMOJIS.map((em) => (
              <Pressable
                key={em.token}
                onPress={() => setContent((prev) => `${prev}${em.token}`)}
                style={[
                  styles.emojiChip,
                  { backgroundColor: palette.card, borderColor: palette.glassBorder },
                ]}
              >
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: palette.textSecondary }}>
                  {em.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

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
              若遇百度安全滑块或想上传图片，点此复制草稿并在内置已登录网页发送 ›
            </Text>
          </Pressable>
        </ScrollView>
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
    minHeight: 180,
  },
  bodyInput: {
    fontSize: 15,
    lineHeight: 23,
    minHeight: 155,
  },
  emojiBar: {
    gap: 8,
    paddingVertical: 2,
  },
  emojiChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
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
});
