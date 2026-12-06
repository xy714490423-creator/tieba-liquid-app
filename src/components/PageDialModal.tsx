import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';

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
  const safeTotal = Math.max(1, totalPages);
  const pages = useMemo(() => {
    const arr: number[] = [];
    const cap = Math.min(safeTotal, 200);
    for (let i = 1; i <= cap; i++) arr.push(i);
    return arr;
  }, [safeTotal]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.centerWrap} pointerEvents="box-none">
          <View
            style={[
              styles.headerPill,
              getCardShadow(palette, 'glass'),
              { backgroundColor: palette.glassStrongBg, borderColor: palette.glassBorder },
            ]}
          >
            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.headerText, { color: palette.text }]}>
              第 {currentPage} / {safeTotal} 页 · 点选直达
            </Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={18} color={palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.grid}
            showsVerticalScrollIndicator={false}
          >
            {pages.map((p) => {
              const active = p === currentPage;
              return (
                <Pressable
                  key={p}
                  onPress={() => {
                    onSelectPage(p);
                    onClose();
                  }}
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
              onPress={() => {
                onSelectPage(1);
                onClose();
              }}
              style={[
                styles.quickBtn,
                { backgroundColor: palette.glassStrongBg, borderColor: palette.glassBorder },
              ]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.quickText, { color: palette.text }]}>
                回首页
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                onSelectPage(safeTotal);
                onClose();
              }}
              style={[
                styles.quickBtn,
                { backgroundColor: palette.glassStrongBg, borderColor: palette.accent },
              ]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.quickText, { color: palette.accent }]}>
                直达末页 ({safeTotal})
              </Text>
            </Pressable>
          </View>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 16, 30, 0.42)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  centerWrap: {
    width: '100%',
    maxWidth: 340,
    maxHeight: '72%',
    alignItems: 'center',
    gap: 14,
  },
  headerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
    borderWidth: 1,
  },
  headerText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  scroll: {
    width: '100%',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  bubble: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleText: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  quickRow: {
    flexDirection: 'row',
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
