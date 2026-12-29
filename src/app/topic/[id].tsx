import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { TiebaThreadCard } from '@/components/TiebaThreadCard';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { tiebaApi } from '@/services/tiebaApi';
import { formatCount, matchesBlockedKeyword } from '@/services/tiebaHelpers';
import type { TiebaThreadItem } from '@/types/tieba';

function safeDecode(raw?: string | string[]): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export default function HotTopicDetailScreen() {
  const { id, name, desc, discussNum, pic } = useLocalSearchParams<{
    id: string;
    name?: string;
    desc?: string;
    discussNum?: string;
    pic?: string;
  }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    palette,
    session,
    blockedKeywords,
    blockedBars,
    blockedAuthors,
    dislikedTids,
  } = useApp();

  const topicId = useMemo(() => safeDecode(id).trim(), [id]);
  const topicName = useMemo(() => safeDecode(name).trim() || topicId || '贴吧热议', [name, topicId]);
  const topicDesc = useMemo(() => safeDecode(desc).trim(), [desc]);
  const topicPic = useMemo(() => safeDecode(pic).trim(), [pic]);
  const discussCount = Number(Array.isArray(discussNum) ? discussNum[0] : discussNum || 0) || 0;

  const [threads, setThreads] = useState<TiebaThreadItem[]>([]);
  const [sortType, setSortType] = useState<0 | 1>(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const mountedRef = useRef(true);
  const reqIdRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const refreshingRef = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const sessionKey = session ? `${session.uid || ''}:${session.bduss}` : '';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reqIdRef.current += 1;
    };
  }, []);

  const loadTopicThreads = useCallback(
    async (targetPage = 1, isRefresh = false, activeSort: 0 | 1 = 0) => {
      if (targetPage > 1 && (loadingMoreRef.current || refreshingRef.current)) return;

      const reqId = ++reqIdRef.current;
      if (targetPage === 1) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
        if (isRefresh) {
          refreshingRef.current = true;
          setRefreshing(true);
        } else {
          refreshingRef.current = false;
          setRefreshing(false);
          setLoading(true);
        }
      } else {
        loadingMoreRef.current = true;
        setLoadingMore(true);
      }

      try {
        const res = await tiebaApi.fetchHotTopicThreads({
          topicId,
          topicName,
          page: targetPage,
          sortType: activeSort,
          session: sessionRef.current,
        });
        if (!mountedRef.current || reqId !== reqIdRef.current) return;

        if (targetPage === 1) {
          const seen = new Set<string>();
          const unique = res.threads.filter((x) => {
            if (!x.tid || seen.has(x.tid)) return false;
            seen.add(x.tid);
            return true;
          });
          setThreads(unique);
        } else {
          setThreads((prev) => {
            const seen = new Set(prev.map((x) => x.tid));
            const appended: TiebaThreadItem[] = [];
            for (const x of res.threads) {
              if (x.tid && !seen.has(x.tid)) {
                seen.add(x.tid);
                appended.push(x);
              }
            }
            return [...prev, ...appended];
          });
        }
        setPage(targetPage);
        setHasMore(res.hasMore);
      } catch {
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        if (targetPage === 1 && !isRefresh) setThreads([]);
        setHasMore(false);
      } finally {
        if (mountedRef.current && reqId === reqIdRef.current) {
          setLoading(false);
          refreshingRef.current = false;
          setRefreshing(false);
          setLoadingMore(false);
          loadingMoreRef.current = false;
        }
      }
    },
    [topicId, topicName]
  );

  // Single driver effect: eliminates duplicate requests when switching sortType
  useEffect(() => {
    loadTopicThreads(1, false, sortType);
  }, [sortType, sessionKey, loadTopicThreads]);

  const dislikedTidSet = useMemo(() => new Set(dislikedTids), [dislikedTids]);
  const blockedBarSet = useMemo(
    () => new Set(blockedBars.map((b) => b.trim().toLowerCase()).filter(Boolean)),
    [blockedBars]
  );
  const blockedAuthorSet = useMemo(() => new Set(blockedAuthors), [blockedAuthors]);

  const visibleThreads = useMemo(
    () =>
      threads.filter(
        (t) =>
          !dislikedTidSet.has(t.tid) &&
          !(t.forumName && blockedBarSet.has(t.forumName.trim().toLowerCase())) &&
          !(t.authorName && blockedAuthorSet.has(t.authorName)) &&
          !matchesBlockedKeyword(
            `${t.title} ${t.abstractText || ''} ${t.forumName || ''}`,
            blockedKeywords
          )
      ),
    [threads, blockedKeywords, blockedBarSet, blockedAuthorSet, dislikedTidSet]
  );

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen
        options={{
          title: '贴吧热议专题',
          headerRight: () => (
            <Pressable
              onPress={() => {
                const rawUrl = `https://tieba.baidu.com/hottopic/browse/hottopic?topic_id=${encodeURIComponent(
                  topicId
                )}&topic_name=${encodeURIComponent(topicName)}`;
                router.push({
                  pathname: '/web-view',
                  params: {
                    url: encodeURIComponent(rawUrl),
                    title: topicName,
                  },
                });
              }}
              style={[styles.webChip, { backgroundColor: palette.accentSoft }]}
            >
              <Ionicons name="globe-outline" size={14} color={palette.accent} />
              <Text style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}>原专题</Text>
            </Pressable>
          ),
        }}
      />

      {loading ? (
        <View style={[styles.center, { paddingBottom: Math.max(24, insets.bottom + 18) }]}>
          <ActivityIndicator size="large" color={palette.accent} />
          <Text style={{ color: palette.textSecondary, fontSize: 13, marginTop: 10 }}>
            正在聚合「{topicName}」全吧热议图文帖…
          </Text>
        </View>
      ) : (
        <FlatList
          data={visibleThreads}
          keyExtractor={(item) => item.tid}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(24, insets.bottom + 18) },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadTopicThreads(1, true, sortType)}
              tintColor={palette.accent}
              colors={[palette.accent]}
            />
          }
          onEndReached={() => {
            if (!loadingMore && !loading && !refreshing && hasMore && visibleThreads.length > 0) {
              loadTopicThreads(page + 1, false, sortType);
            }
          }}
          onEndReachedThreshold={0.35}
          ListHeaderComponent={
            <View style={{ gap: 10, marginBottom: 4 }}>
              <View
                style={[
                  styles.heroCard,
                  getCardShadow(palette, 'sm'),
                  { backgroundColor: palette.card, borderColor: palette.glassBorder, marginBottom: 0 },
                ]}
              >
                <View style={{ flex: 1, gap: 6 }}>
                  <View style={styles.topicTagRow}>
                    <View style={[styles.hotPill, { backgroundColor: palette.badgeTopSoft }]}>
                      <Ionicons name="flame" size={12} color={palette.badgeTop} />
                      <Text style={{ fontSize: 11, fontWeight: '700', color: palette.badgeTop }}>
                        贴吧热议
                      </Text>
                    </View>
                    {discussCount > 0 ? (
                      <Text style={{ fontSize: 12, color: palette.textMuted }}>
                        {formatCount(discussCount)} 实时讨论
                      </Text>
                    ) : null}
                  </View>
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={{ fontSize: 17.5, fontWeight: '800', color: palette.text, lineHeight: 24 }}
                  >
                    {topicName}
                  </Text>
                  {topicDesc ? (
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={{ fontSize: 13, color: palette.textSecondary, lineHeight: 19 }}
                    >
                      {topicDesc}
                    </Text>
                  ) : null}
                </View>
                {topicPic ? (
                  <ExpoImage
                    source={{ uri: topicPic }}
                    style={styles.heroThumb}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                ) : null}
              </View>

              <View style={styles.sortRow}>
                {(
                  [
                    { value: 0 as const, label: '热门讨论' },
                    { value: 1 as const, label: '最新发布' },
                  ]
                ).map((opt) => {
                  const active = sortType === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => {
                        if (sortType === opt.value) return;
                        setSortType(opt.value);
                      }}
                      style={[
                        styles.sortChip,
                        {
                          backgroundColor: active ? palette.accent : palette.card,
                          borderColor: active ? palette.accent : palette.glassBorder,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: '700',
                          color: active ? palette.accentText : palette.textSecondary,
                        }}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          }
          renderItem={({ item }) => (
            <TiebaThreadCard
              item={item}
              showBarBadge
              onPress={() =>
                router.push({
                  pathname: '/thread/[tid]',
                  params: { tid: item.tid, title: item.title, kw: item.forumName },
                })
              }
              onBarPress={(kw) =>
                router.push({
                  pathname: '/bar/[kw]',
                  params: { kw },
                })
              }
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons name="newspaper-outline" size={38} color={palette.accent} />
              <Text style={{ fontSize: 14, color: palette.textSecondary, textAlign: 'center' }}>
                暂未抓取到该话题的图文讨论帖，可点右上角「原专题」在内置网页浏览
              </Text>
              <Pressable
                onPress={() => loadTopicThreads(1, true, sortType)}
                style={[styles.retryBtn, { borderColor: palette.accent }]}
              >
                <Text style={{ color: palette.accent, fontWeight: '700', fontSize: 13 }}>
                  重新加载
                </Text>
              </Pressable>
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 16 }}>
                <ActivityIndicator size="small" color={palette.accent} />
              </View>
            ) : undefined
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  webChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  listContent: {
    padding: 12,
    gap: 10,
  },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    marginBottom: 4,
  },
  topicTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hotPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  heroThumb: {
    width: 78,
    height: 78,
    borderRadius: 14,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sortChip: {
    paddingHorizontal: 14,
    paddingVertical: 6.5,
    borderRadius: 16,
    borderWidth: 1,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
    gap: 12,
  },
  retryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
  },
});
