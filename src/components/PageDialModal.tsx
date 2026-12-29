import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import {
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

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { computeDialedPage } from '@/services/tiebaHelpers';

const PAGE_CHUNK_SIZE = 100;

export function PageDialModal({
  visible,
  currentPage,
  totalPages,
  onSelectPage,
  onClose,
}: {
  visible: boolean;
  currentPage: number;
  totalPages: number;
  onSelectPage: (page: number) => void;
  onClose: () => void;
}) {
  const { palette } = useApp();

  const safeTotal =
    Number.isFinite(totalPages) && totalPages >= 1 ? Math.floor(totalPages) : 1;
  const safeCurrent =
    Number.isFinite(currentPage) && currentPage >= 1
      ? Math.min(safeTotal, Math.floor(currentPage))
      : 1;

  const totalChunks = Math.max(1, Math.ceil(safeTotal / PAGE_CHUNK_SIZE));
  const [chunkIndex, setChunkIndex] = useState(
    Math.floor((safeCurrent - 1) / PAGE_CHUNK_SIZE)
  );
  const [pageInput, setPageInput] = useState('');

  useEffect(() => {
    if (visible) {
      setPageInput('');
      setChunkIndex(Math.floor((safeCurrent - 1) / PAGE_CHUNK_SIZE));
    }
  }, [visible, safeCurrent, safeTotal]);

  const clampedChunk = Math.max(0, Math.min(totalChunks - 1, chunkIndex));
  const rangeStart = clampedChunk * PAGE_CHUNK_SIZE + 1;
  const rangeEnd = Math.min(safeTotal, rangeStart + PAGE_CHUNK_SIZE - 1);

  const pages = useMemo(() => {
    const arr: number[] = [];
    for (let i = rangeStart; i <= rangeEnd; i++) {
      arr.push(i);
    }
    return arr;
  }, [rangeStart, rangeEnd]);

  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };

  const handleJump = (target: number) => {
    const validTarget =
      Number.isFinite(target) && target >= 1
        ? Math.min(safeTotal, Math.floor(target))
        : 1;
    Keyboard.dismiss();
    onSelectPage(validTarget);
    onClose();
  };

  const handleSubmitInput = () => {
    const digits = pageInput.replace(/\D/g, '');
    if (!digits) return;
    const target = computeDialedPage(digits, safeCurrent, safeTotal);
    handleJump(target);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={styles.backdrop} onPress={handleClose} />

        <View
          style={[
            styles.card,
            getCardShadow(palette, 'glass'),
            {
              backgroundColor: palette.modalBg,
              borderColor: palette.glassBorder,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={[styles.headerText, { color: palette.text }]}
              numberOfLines={1}
            >
              第 {safeCurrent} / {safeTotal} 页 · 点选或输入直达
            </Text>
            <Pressable onPress={handleClose} hitSlop={10}>
              <Ionicons name="close" size={19} color={palette.textSecondary} />
            </Pressable>
          </View>

          {/* Direct numeric page jump bar (supports arbitrarily long threads 1..N) */}
          <View style={styles.inputRow}>
            <TextInput
              value={pageInput}
              onChangeText={(txt) => setPageInput(txt.replace(/\D/g, '').slice(0, 7))}
              onSubmitEditing={handleSubmitInput}
              keyboardType="number-pad"
              returnKeyType="go"
              placeholder={`输入页码 (1~${safeTotal})`}
              placeholderTextColor={palette.textMuted}
              style={[
                styles.pageInput,
                {
                  color: palette.text,
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.glassBorder,
                },
              ]}
            />
            <Pressable
              disabled={!pageInput}
              onPress={handleSubmitInput}
              style={({ pressed }) => [
                styles.jumpBtn,
                {
                  backgroundColor: pageInput ? palette.accent : palette.accentSoft,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{
                  fontSize: 13,
                  fontWeight: '700',
                  color: pageInput ? palette.accentText : palette.accent,
                }}
              >
                直达
              </Text>
            </Pressable>
          </View>

          {totalChunks > 1 ? (
            <View
              style={[
                styles.rangeBar,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              <Pressable
                disabled={clampedChunk <= 0}
                onPress={() => setChunkIndex((c) => Math.max(0, c - 1))}
                hitSlop={8}
                style={[styles.rangeArrowBtn, { opacity: clampedChunk <= 0 ? 0.35 : 1 }]}
              >
                <Ionicons name="chevron-back" size={16} color={palette.text} />
              </Pressable>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{
                  fontSize: 12,
                  fontWeight: '700',
                  color: palette.textSecondary,
                  fontVariant: ['tabular-nums'],
                }}
              >
                第 {rangeStart} ~ {rangeEnd} 页
              </Text>
              <Pressable
                disabled={clampedChunk >= totalChunks - 1}
                onPress={() => setChunkIndex((c) => Math.min(totalChunks - 1, c + 1))}
                hitSlop={8}
                style={[
                  styles.rangeArrowBtn,
                  { opacity: clampedChunk >= totalChunks - 1 ? 0.35 : 1 },
                ]}
              >
                <Ionicons name="chevron-forward" size={16} color={palette.text} />
              </Pressable>
            </View>
          ) : null}

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.grid}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {pages.map((p) => {
              const active = p === safeCurrent;
              return (
                <Pressable
                  key={p}
                  onPress={() => handleJump(p)}
                  style={({ pressed }) => [
                    styles.bubble,
                    getCardShadow(palette, 'sm'),
                    {
                      backgroundColor: active
                        ? palette.accent
                        : pressed
                          ? palette.surfaceAlt
                          : palette.glassStrongBg,
                      borderColor: active ? palette.accent : palette.glassBorder,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[
                      styles.bubbleText,
                      { color: active ? palette.accentText : palette.text },
                    ]}
                  >
                    {p}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.quickRow}>
            <Pressable
              onPress={() => handleJump(1)}
              style={({ pressed }) => [
                styles.quickBtn,
                {
                  backgroundColor: pressed ? palette.surfaceAlt : palette.glassStrongBg,
                  borderColor: palette.glassBorder,
                },
              ]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.quickText, { color: palette.text }]}>
                回首页
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handleJump(safeTotal)}
              style={({ pressed }) => [
                styles.quickBtn,
                {
                  backgroundColor: pressed ? palette.accentSoft : palette.glassStrongBg,
                  borderColor: palette.accent,
                },
              ]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.quickText, { color: palette.accent }]}>
                直达末页 ({safeTotal})
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(8, 16, 30, 0.48)',
  },
  card: {
    width: '100%',
    maxWidth: 348,
    maxHeight: '78%',
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pageInput: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
  },
  jumpBtn: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rangeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    height: 32,
  },
  rangeArrowBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    width: '100%',
    maxHeight: 280,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  bubble: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleText: {
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  quickRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
  },
  quickBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
  },
  quickText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
});
