import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  BackHandler,
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { useTabBarScroll } from '@/context/TabBarContext';
import { formatTiebaTime } from '@/services/tiebaHelpers';

export default function HistoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { history, removeHistory, clearHistory, palette } = useApp();
  const { onScroll: handleTabBarScroll } = useTabBarScroll();
  const [filter, setFilter] = useState('');

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (filter.length > 0) {
          setFilter('');
          Keyboard.dismiss();
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [filter])
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return history;
    return history.filter((h) => {
      const title = typeof h?.title === 'string' ? h.title.toLowerCase() : '';
      const forumName = typeof h?.forumName === 'string' ? h.forumName.toLowerCase() : '';
      const authorName = typeof h?.authorName === 'string' ? h.authorName.toLowerCase() : '';
      const tid = typeof h?.tid === 'string' ? h.tid : String(h?.tid ?? '');
      return (
        title.includes(q) ||
        forumName.includes(q) ||
        authorName.includes(q) ||
        tid.includes(q)
      );
    });
  }, [history, filter]);

  const listBottomPadding = 96 + insets.bottom;

  const confirmClear = () => {
    if (history.length === 0) return;
    Alert.alert('清空历史浏览', '确定删除全部本地浏览记录吗？', [
      { text: '取消', style: 'cancel' },
      { text: '清空', style: 'destructive', onPress: () => clearHistory() },
    ]);
  };

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.toolbar,
          { backgroundColor: palette.surface, borderBottomColor: palette.divider },
        ]}
      >
        <View
          style={[
            styles.searchBox,
            { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
          ]}
        >
          <Ionicons name="search-outline" size={16} color={palette.textMuted} />
          <TextInput
            value={filter}
            onChangeText={setFilter}
            placeholder="搜索历史看过的帖子或贴吧…"
            placeholderTextColor={palette.textMuted}
            style={[styles.searchInput, { color: palette.text }]}
          />
          {filter ? (
            <Pressable onPress={() => setFilter('')} hitSlop={8}>
              <Ionicons name="close-circle" size={16} color={palette.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={confirmClear}
          style={[
            styles.clearBtn,
            { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
          ]}
        >
          <Ionicons name="trash-outline" size={15} color={palette.textSecondary} />
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.clearText, { color: palette.textSecondary }]}>
            清空
          </Text>
        </Pressable>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.tid}
        contentContainerStyle={[
          filtered.length === 0 ? styles.emptyContainer : styles.listContent,
          { paddingBottom: listBottomPadding },
        ]}
        onScroll={handleTabBarScroll}
        scrollEventThrottle={16}
        renderItem={({ item }) => (
          <Pressable
            onPress={() =>
              router.push({
                pathname: '/thread/[tid]',
                params: {
                  tid: item.tid,
                  page: String(item.lastReadPage || 1),
                  title: item.title || '',
                  kw: item.forumName || '',
                },
              })
            }
            style={({ pressed }) => [
              styles.card,
              getCardShadow(palette, 'sm'),
              {
                backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                borderColor: palette.glassBorder,
              },
            ]}
          >
            <View style={styles.cardTop}>
              <View style={[styles.barTag, { backgroundColor: palette.accentSoft }]}>
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[styles.barTagText, { color: palette.accent }]}
                >
                  {item.forumName ? `${item.forumName}吧` : '贴吧'}
                </Text>
              </View>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={1}
                style={[styles.timeText, { color: palette.textMuted }]}
              >
                {formatTiebaTime(Math.floor((item.visitedAt || 0) / 1000))}
              </Text>
            </View>

            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.subject, { color: palette.text }]} numberOfLines={2}>
              {item.title || '无标题帖子'}
            </Text>

            <View style={styles.cardBottom}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.meta, { color: palette.textMuted }]} numberOfLines={1}>
                {item.authorName || '匿名吧友'} · {item.replyNum ?? 0} 回复 · 上次看到第 {item.lastReadPage || 1} 页
              </Text>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  removeHistory(item.tid);
                }}
                hitSlop={8}
              >
                <Ionicons name="close-outline" size={18} color={palette.textMuted} />
              </Pressable>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <View style={[styles.emptyCard, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
              <Ionicons name="time-outline" size={38} color={palette.accent} />
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyTitle, { color: palette.text }]}>
                {filter ? '没有匹配的历史记录' : '暂无历史浏览记录'}
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyDesc, { color: palette.textMuted }]}>
                看帖时会自动记录上次页码，随时点开无缝续读。
              </Text>
            </View>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 19,
    paddingHorizontal: 12,
    height: 36,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 11,
    height: 36,
  },
  clearText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  listContent: {
    paddingVertical: 8,
    paddingBottom: 96,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: 90,
  },
  card: {
    marginHorizontal: 12,
    marginVertical: 5,
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  barTag: {
    maxWidth: '100%',
    flexShrink: 1,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 8,
  },
  barTagText: {
    fontSize: 11,
    fontWeight: '700',
    paddingRight: 2,
    flexShrink: 1,
  },
  timeText: {
    fontSize: 11,
    flexShrink: 0,
  },
  subject: {
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 22,
  },
  cardBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  meta: {
    flex: 1,
    fontSize: 12,
  },
  emptyBox: {
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  emptyCard: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 22,
    borderRadius: 20,
    borderWidth: 1,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyDesc: {
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
});
