import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { useApp } from '@/context/AppContext';

const SUGGESTED_KEYWORDS = [
  '广告',
  '推广',
  '引战',
  '代练',
  '卖号',
  '抽奖',
  '兼职',
  '招聘',
  '直播',
  '拼多多',
];

export default function KeywordsScreen() {
  const { palette, blockedKeywords, addBlockedKeyword, removeBlockedKeyword } = useApp();
  const [input, setInput] = useState('');

  const handleAdd = async () => {
    const clean = input.trim();
    if (!clean) return;
    await addBlockedKeyword(clean);
    setInput('');
  };

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen options={{ title: `纯净关键词屏蔽 (${blockedKeywords.length})` }} />

      {/* Pinned top input bar — NEVER covered by Android keyboard */}
      <View
        style={[
          styles.topInputBox,
          { backgroundColor: palette.surface, borderBottomColor: palette.divider },
        ]}
      >
        <View
          style={[
            styles.inputShell,
            { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
          ]}
        >
          <Ionicons name="shield-outline" size={16} color={palette.textMuted} />
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="输入想屏蔽的词（如：引战、推广、某主播…）"
            placeholderTextColor={palette.textMuted}
            returnKeyType="done"
            onSubmitEditing={handleAdd}
            style={[styles.input, { color: palette.text }]}
          />
          {input ? (
            <Pressable onPress={() => setInput('')} hitSlop={8}>
              <Ionicons name="close-circle" size={17} color={palette.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={handleAdd}
          style={[styles.addBtn, { backgroundColor: palette.accent }]}
        >
          <Text style={{ color: palette.accentText, fontSize: 13.5, fontWeight: '700' }}>添加</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Active Keywords */}
        <View
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={{ fontSize: 14.5, fontWeight: '700', color: palette.text }}
          >
            生效中的屏蔽词（{blockedKeywords.length}）
          </Text>
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={{ fontSize: 12, color: palette.textMuted, lineHeight: 18 }}
          >
            推荐流、热议专题和各贴吧列表中，标题或摘要包含以下任意关键词的帖子都会自动隐藏。
          </Text>

          {blockedKeywords.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="shield-checkmark-outline" size={28} color={palette.textMuted} />
              <Text style={{ fontSize: 13, color: palette.textMuted }}>
                还没有添加屏蔽词，可在上方输入或点下方快捷词添加
              </Text>
            </View>
          ) : (
            <View style={styles.chipGrid}>
              {blockedKeywords.map((kw) => (
                <Pressable
                  key={kw}
                  onPress={() => removeBlockedKeyword(kw)}
                  style={[
                    styles.activeChip,
                    { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                  ]}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: palette.danger }}>
                    {kw}
                  </Text>
                  <Ionicons name="close" size={14} color={palette.danger} />
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* Quick Preset Chips */}
        <View
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={{ fontSize: 14.5, fontWeight: '700', color: palette.text }}
          >
            常见快捷屏蔽词（点一下即添加）
          </Text>
          <View style={styles.chipGrid}>
            {SUGGESTED_KEYWORDS.map((kw) => {
              const added = blockedKeywords.includes(kw);
              return (
                <Pressable
                  key={kw}
                  disabled={added}
                  onPress={() => addBlockedKeyword(kw)}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor: added ? palette.accentSoft : palette.surfaceAlt,
                      borderColor: added ? palette.accent : palette.glassBorder,
                      opacity: added ? 0.65 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={added ? 'checkmark' : 'add'}
                    size={13}
                    color={added ? palette.accent : palette.textSecondary}
                  />
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '600',
                      color: added ? palette.accent : palette.textSecondary,
                    }}
                  >
                    {kw}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inputShell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  input: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  addBtn: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    padding: 14,
    gap: 12,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 15,
    gap: 10,
  },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: 18,
    gap: 8,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  activeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
});
