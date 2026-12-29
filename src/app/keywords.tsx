import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
  const insets = useSafeAreaInsets();
  const {
    palette,
    blockedKeywords,
    addBlockedKeyword,
    removeBlockedKeyword,
    blockedBars,
    removeBlockedBar,
    blockedAuthors,
    removeBlockedAuthor,
    dislikedTids,
    clearDislikedTids,
  } = useApp();
  const [input, setInput] = useState('');
  const [duplicateHint, setDuplicateHint] = useState<string | null>(null);

  const blockedKeywordLowerSet = useMemo(
    () => new Set(blockedKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean)),
    [blockedKeywords]
  );

  const handleAdd = async () => {
    const clean = input.trim();
    if (!clean) return;
    if (blockedKeywordLowerSet.has(clean.toLowerCase())) {
      setDuplicateHint(`「${clean}」已在屏蔽词列表中（不区分大小写）`);
      return;
    }
    setDuplicateHint(null);
    await addBlockedKeyword(clean);
    setInput('');
  };

  const totalCount = blockedKeywords.length + blockedBars.length + blockedAuthors.length;

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen options={{ title: `纯净屏蔽管理 (${totalCount})` }} />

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
            onChangeText={(text) => {
              setInput(text);
              if (duplicateHint) setDuplicateHint(null);
            }}
            maxLength={50}
            placeholder="输入想屏蔽的词（如：引战、推广、某主播…）"
            placeholderTextColor={palette.textMuted}
            returnKeyType="done"
            onSubmitEditing={handleAdd}
            style={[styles.input, { color: palette.text }]}
          />
          {input ? (
            <Pressable
              onPress={() => {
                setInput('');
                setDuplicateHint(null);
              }}
              hitSlop={8}
            >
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

      {duplicateHint ? (
        <View
          style={[
            styles.dupHintBar,
            { backgroundColor: palette.goldSoft, borderBottomColor: palette.divider },
          ]}
        >
          <Ionicons name="information-circle-outline" size={15} color={palette.gold} />
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={{ flex: 1, fontSize: 12, fontWeight: '600', color: palette.gold }}
          >
            {duplicateHint}
          </Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(32, insets.bottom + 24) },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Blocked Bars */}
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
            已屏蔽的贴吧（{blockedBars.length}）
          </Text>
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={{ fontSize: 12, color: palette.textMuted, lineHeight: 18 }}
          >
            在推荐流帖子右上角点 × 即可屏蔽整个贴吧；点击下方标签可随时解除屏蔽。
          </Text>

          {blockedBars.length === 0 ? (
            <Text style={{ fontSize: 12.5, color: palette.textMuted, paddingVertical: 4 }}>
              暂未屏蔽任何贴吧
            </Text>
          ) : (
            <View style={styles.chipGrid}>
              {blockedBars.map((bar) => (
                <Pressable
                  key={bar}
                  onPress={() => removeBlockedBar(bar)}
                  style={[
                    styles.activeChip,
                    { backgroundColor: palette.badgeTopSoft, borderColor: palette.badgeTop },
                  ]}
                >
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.activeChipText, { color: palette.badgeTop }]}
                  >
                    {bar}吧
                  </Text>
                  <Ionicons name="close" size={14} color={palette.badgeTop} />
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* Blocked Authors */}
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
            已屏蔽的作者（{blockedAuthors.length}）
          </Text>
          {blockedAuthors.length === 0 ? (
            <Text style={{ fontSize: 12.5, color: palette.textMuted, paddingVertical: 4 }}>
              暂未屏蔽任何作者
            </Text>
          ) : (
            <View style={styles.chipGrid}>
              {blockedAuthors.map((author) => (
                <Pressable
                  key={author}
                  onPress={() => removeBlockedAuthor(author)}
                  style={[
                    styles.activeChip,
                    { backgroundColor: palette.goldSoft, borderColor: palette.gold },
                  ]}
                >
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.activeChipText, { color: palette.gold }]}
                  >
                    {author}
                  </Text>
                  <Ionicons name="close" size={14} color={palette.gold} />
                </Pressable>
              ))}
            </View>
          )}
        </View>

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
            生效中的屏蔽关键词（{blockedKeywords.length}）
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
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.activeChipText, { color: palette.danger }]}
                  >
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
              const added = blockedKeywordLowerSet.has(kw.toLowerCase());
              return (
                <Pressable
                  key={kw}
                  disabled={added}
                  onPress={() => {
                    setDuplicateHint(null);
                    addBlockedKeyword(kw);
                  }}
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

        {dislikedTids.length > 0 ? (
          <View
            style={[
              styles.card,
              styles.dislikedFooterRow,
              { backgroundColor: palette.card, borderColor: palette.glassBorder },
            ]}
          >
            <Text style={{ fontSize: 12.5, color: palette.textSecondary, flex: 1 }}>
              已隐藏 {dislikedTids.length} 条点过「不喜欢」的推荐帖
            </Text>
            <Pressable
              onPress={() => clearDislikedTids()}
              style={[
                styles.presetChip,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
              ]}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}>清空记录</Text>
            </Pressable>
          </View>
        ) : null}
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
  dupHintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 32,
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
    paddingVertical: 14,
    gap: 8,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  activeChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  activeChipText: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  presetChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  dislikedFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
});
