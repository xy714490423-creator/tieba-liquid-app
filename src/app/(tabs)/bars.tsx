import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TiebaThreadCard } from '@/components/TiebaThreadCard';
import { POPULAR_BAR_GROUPS } from '@/constants/defaultBars';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { useTabBarScroll } from '@/context/TabBarContext';
import { tiebaApi, type TiebaSearchSort } from '@/services/tiebaApi';
import {
  extractTidFromInput,
  formatCount,
  getBjtDayKey,
  matchesBlockedKeyword,
} from '@/services/tiebaHelpers';
import type { TiebaBarInfo, TiebaThreadItem } from '@/types/tieba';

type SearchTab = 'posts' | 'bars';

const POST_SORT_OPTIONS: Array<{ key: TiebaSearchSort; label: string }> = [
  { key: 'relevance', label: '综合' },
  { key: 'latest', label: '最新' },
  { key: 'hot', label: '热门' },
];

export default function BarsDirectoryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ focusSearch?: string }>();
  const insets = useSafeAreaInsets();
  const { onScroll: handleTabBarScroll, resetScroll } = useTabBarScroll();
  const {
    palette,
    session,
    followedBars,
    visitedBars,
    refreshFollowedBars,
    clearVisitedBars,
    signSummary,
    signingAll,
    signProgressText,
    runSignAllBars,
    blockedKeywords,
    blockedBars,
    blockedAuthors,
    dislikedTids,
  } = useApp();

  const searchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const postListRef = useRef<React.ComponentRef<typeof FlatList<TiebaThreadItem>>>(null);
  const mountedRef = useRef(true);
  const postReqIdRef = useRef(0);
  const postLoadingMoreRef = useRef(false);
  const refreshingPostsRef = useRef(false);
  const followedRefreshReqIdRef = useRef(0);
  const postSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      postReqIdRef.current += 1;
      followedRefreshReqIdRef.current += 1;
      if (postSearchTimerRef.current) {
        clearTimeout(postSearchTimerRef.current);
        postSearchTimerRef.current = null;
      }
    };
  }, []);

  const [query, setQuery] = useState('');
  const [searchTab, setSearchTab] = useState<SearchTab>('posts');
  const [postSort, setPostSort] = useState<TiebaSearchSort>('relevance');

  const [searchResults, setSearchResults] = useState<TiebaBarInfo[]>([]);
  const [searchingBars, setSearchingBars] = useState(false);

  const [postResults, setPostResults] = useState<TiebaThreadItem[]>([]);
  const [postPage, setPostPage] = useState(1);
  const [postHasMore, setPostHasMore] = useState(false);
  const [searchingPosts, setSearchingPosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [refreshingPosts, setRefreshingPosts] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);

  const [refreshing, setRefreshing] = useState(false);

  const trimmed = query.trim();
  const cleanBarKw = trimmed.replace(/吧$/, '').trim();
  const directTid = extractTidFromInput(trimmed);
  const signedToday = signSummary?.dayKey === getBjtDayKey();

  useEffect(() => {
    if (!params.focusSearch) return;
    const t = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 120);
    return () => clearTimeout(t);
  }, [params.focusSearch]);

  const exitSearch = useCallback(() => {
    if (postSearchTimerRef.current) {
      clearTimeout(postSearchTimerRef.current);
      postSearchTimerRef.current = null;
    }
    postReqIdRef.current += 1;
    postLoadingMoreRef.current = false;
    refreshingPostsRef.current = false;
    setQuery('');
    setSearchResults([]);
    setPostResults([]);
    setPostPage(1);
    setPostHasMore(false);
    setPostError(null);
    setSearchingBars(false);
    setSearchingPosts(false);
    setLoadingMorePosts(false);
    setRefreshingPosts(false);
    resetScroll();
    Keyboard.dismiss();
  }, [resetScroll]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (query.length > 0) {
          exitSearch();
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [query, exitSearch])
  );

  const executePostSearch = useCallback(
    async (
      word: string,
      targetPage: number,
      append: boolean,
      sortMode: TiebaSearchSort,
      isRefresh = false
    ) => {
      const cleanWord = word.trim();
      if (!cleanWord) return;
      if (append && (postLoadingMoreRef.current || refreshingPostsRef.current)) return;

      const reqId = ++postReqIdRef.current;
      if (append) {
        postLoadingMoreRef.current = true;
        setLoadingMorePosts(true);
      } else {
        postLoadingMoreRef.current = false;
        setLoadingMorePosts(false);
        if (isRefresh) {
          refreshingPostsRef.current = true;
          setRefreshingPosts(true);
        } else {
          refreshingPostsRef.current = false;
          setRefreshingPosts(false);
          setSearchingPosts(true);
        }
      }
      setPostError(null);

      try {
        const res = await tiebaApi.searchThreads({
          word: cleanWord,
          page: targetPage,
          sort: sortMode,
          session,
        });
        if (!mountedRef.current || reqId !== postReqIdRef.current) return;
        setPostPage(targetPage);
        setPostHasMore(res.hasMore);
        setPostResults((prev) => {
          if (!append) return res.threads;
          const seen = new Set(prev.map((x) => x.tid));
          return [...prev, ...res.threads.filter((x) => !seen.has(x.tid))];
        });
      } catch (err) {
        if (!mountedRef.current || reqId !== postReqIdRef.current) return;
        setPostError(err instanceof Error ? err.message : '搜索帖子失败，请稍后重试');
      } finally {
        if (mountedRef.current && reqId === postReqIdRef.current) {
          setSearchingPosts(false);
          refreshingPostsRef.current = false;
          setRefreshingPosts(false);
          setLoadingMorePosts(false);
          postLoadingMoreRef.current = false;
        }
      }
    },
    [session]
  );

  // Debounced live bar search
  useEffect(() => {
    if (!trimmed || directTid) {
      setSearchResults([]);
      setSearchingBars(false);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setSearchingBars(true);
      try {
        const list = await tiebaApi.searchBars(trimmed);
        if (active) setSearchResults(list);
      } catch {
        if (active) setSearchResults([]);
      } finally {
        if (active) setSearchingBars(false);
      }
    }, 240);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trimmed, directTid]);

  // Debounced live global post search
  useEffect(() => {
    if (postSearchTimerRef.current) {
      clearTimeout(postSearchTimerRef.current);
      postSearchTimerRef.current = null;
    }
    if (!trimmed || directTid) {
      postReqIdRef.current += 1;
      postLoadingMoreRef.current = false;
      refreshingPostsRef.current = false;
      setPostResults([]);
      setPostPage(1);
      setPostHasMore(false);
      setPostError(null);
      setSearchingPosts(false);
      setLoadingMorePosts(false);
      setRefreshingPosts(false);
      return;
    }
    postSearchTimerRef.current = setTimeout(() => {
      postSearchTimerRef.current = null;
      executePostSearch(trimmed, 1, false, postSort, false);
    }, 340);
    return () => {
      if (postSearchTimerRef.current) {
        clearTimeout(postSearchTimerRef.current);
        postSearchTimerRef.current = null;
      }
    };
  }, [trimmed, directTid, postSort, executePostSearch]);

  const dislikedTidSet = useMemo(() => new Set(dislikedTids), [dislikedTids]);
  const blockedBarSet = useMemo(
    () => new Set(blockedBars.map((b) => b.trim().toLowerCase()).filter(Boolean)),
    [blockedBars]
  );
  const blockedAuthorSet = useMemo(() => new Set(blockedAuthors), [blockedAuthors]);

  const visiblePostResults = useMemo(
    () =>
      postResults.filter(
        (t) =>
          !dislikedTidSet.has(t.tid) &&
          !(t.forumName && blockedBarSet.has(t.forumName.trim().toLowerCase())) &&
          !(t.authorName && blockedAuthorSet.has(t.authorName)) &&
          !matchesBlockedKeyword(t.title, blockedKeywords) &&
          !matchesBlockedKeyword(t.abstractText || '', blockedKeywords) &&
          !matchesBlockedKeyword(t.forumName || '', blockedKeywords)
      ),
    [postResults, dislikedTidSet, blockedBarSet, blockedAuthorSet, blockedKeywords]
  );

  const listBottomPadding = 98 + insets.bottom;

  const openBar = useCallback(
    (kw: string) => {
      const target = kw.replace(/吧$/, '').trim();
      if (!target) return;
      router.push({ pathname: '/bar/[kw]', params: { kw: target } });
    },
    [router]
  );

  const handleSubmit = useCallback(() => {
    if (!trimmed) return;
    if (postSearchTimerRef.current) {
      clearTimeout(postSearchTimerRef.current);
      postSearchTimerRef.current = null;
    }
    Keyboard.dismiss();
    if (directTid) {
      router.push({ pathname: '/thread/[tid]', params: { tid: directTid } });
      return;
    }
    setSearchTab('posts');
    postListRef.current?.scrollToOffset({ offset: 0, animated: false });
    executePostSearch(trimmed, 1, false, postSort, false);
  }, [trimmed, directTid, router, executePostSearch, postSort]);

  const handleSortPress = useCallback(
    async (nextSort: TiebaSearchSort) => {
      postListRef.current?.scrollToOffset({ offset: 0, animated: true });
      resetScroll();
      if (nextSort === postSort) {
        if (!trimmed || refreshingPostsRef.current) return;
        await executePostSearch(trimmed, 1, false, nextSort, true);
        return;
      }
      setPostSort(nextSort);
    },
    [postSort, trimmed, executePostSearch, resetScroll]
  );

  const handleSignAll = async () => {
    if (!session) {
      Alert.alert('请先登录', '登录百度贴吧账号后即可一键为关注的全部贴吧自动签到。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }
    const summary = await runSignAllBars(false);
    if (!mountedRef.current) return;
    if (summary) {
      const lines = [
        `本次处理 ${summary.total} 个贴吧：`,
        `• 新签到：${summary.signed} 个`,
        `• 今日已签：${summary.alreadySigned} 个`,
        ...(summary.skippedAlready ? [`• 自动跳过已签：${summary.skippedAlready} 个`] : []),
        ...(summary.failed > 0 ? [`• 失败/跳过：${summary.failed} 个`] : []),
        ...(summary.stoppedReason ? [`\n保护提示：${summary.stoppedReason}`] : []),
      ];
      Alert.alert('全吧签到完成', lines.join('\n'));
    }
  };

  const renderDirectBarCard = () => (
    <Pressable
      onPress={() => openBar(cleanBarKw)}
      style={({ pressed }) => [
        styles.directCard,
        getCardShadow(palette, 'sm'),
        {
          backgroundColor: pressed ? palette.surfaceAlt : palette.card,
          borderColor: palette.accent,
        },
      ]}
    >
      <View style={[styles.directIconWrap, { backgroundColor: palette.accentSoft }]}>
        <Ionicons name="enter-outline" size={17} color={palette.accent} />
      </View>
      <View style={styles.directTextCol}>
        <Text
          {...ANDROID_SAFE_TEXT_PROPS}
          style={[styles.directTitle, { color: palette.text }]}
          numberOfLines={1}
        >
          直接进入「{cleanBarKw}吧」
        </Text>
        <Text
          {...ANDROID_SAFE_TEXT_PROPS}
          style={[styles.directSub, { color: palette.textMuted }]}
          numberOfLines={1}
        >
          输入准确吧名可直接进吧看帖
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={palette.accent} />
    </Pressable>
  );

  const renderPostsHeader = () => {
    const topBars = searchResults.slice(0, 2);
    return (
      <View style={styles.postsHeaderWrap}>
        {topBars.length > 0 ? (
          <View
            style={[
              styles.matchedBarsBox,
              getCardShadow(palette, 'sm'),
              { backgroundColor: palette.card, borderColor: palette.glassBorder },
            ]}
          >
            <View style={styles.matchedBarsHeader}>
              <View style={styles.matchedBarsTitleRow}>
                <Ionicons name="compass-outline" size={14} color={palette.accent} />
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[styles.matchedBarsTitle, { color: palette.textSecondary }]}
                >
                  相关贴吧
                </Text>
              </View>
              {searchResults.length > 2 ? (
                <Pressable onPress={() => setSearchTab('bars')} hitSlop={8}>
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={[styles.matchedBarsMore, { color: palette.accent }]}
                  >
                    全部 {searchResults.length} 个 &gt;
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {topBars.map((bar, idx) => (
              <Pressable
                key={`top_bar_${bar.name}_${idx}`}
                onPress={() => openBar(bar.name)}
                style={({ pressed }) => [
                  styles.matchedBarItem,
                  idx > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: palette.divider,
                  },
                  pressed && { opacity: 0.72 },
                ]}
              >
                {bar.avatar ? (
                  <ExpoImage source={{ uri: bar.avatar }} style={styles.matchedBarAvatar} contentFit="cover" />
                ) : (
                  <View style={[styles.matchedBarAvatarFallback, { backgroundColor: palette.accentSoft }]}>
                    <Ionicons name="snow" size={15} color={palette.accent} />
                  </View>
                )}
                <View style={styles.barRowText}>
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={[styles.matchedBarName, { color: palette.text }]}
                    numberOfLines={1}
                  >
                    {bar.name}吧
                  </Text>
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={[styles.barRowSub, { color: palette.textMuted }]}
                    numberOfLines={1}
                  >
                    {bar.slogan || (bar.memberNum ? `${formatCount(bar.memberNum)} 关注` : '点击进吧看帖')}
                  </Text>
                </View>
                <View style={[styles.enterMiniPill, { backgroundColor: palette.accentSoft }]}>
                  <Text style={[styles.enterMiniText, { color: palette.accent }]}>进吧</Text>
                </View>
              </Pressable>
            ))}
          </View>
        ) : cleanBarKw ? (
          <Pressable
            onPress={() => openBar(cleanBarKw)}
            style={({ pressed }) => [
              styles.compactDirectBar,
              getCardShadow(palette, 'sm'),
              {
                backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                borderColor: palette.glassBorder,
              },
            ]}
          >
            <View style={[styles.compactDirectIcon, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="enter-outline" size={14} color={palette.accent} />
            </View>
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={[styles.compactDirectText, { color: palette.textSecondary }]}
              numberOfLines={1}
            >
              想找贴吧？试试直接进入「
              <Text style={{ color: palette.accent, fontWeight: '700' }}>{cleanBarKw}吧</Text>」
            </Text>
            <Ionicons name="chevron-forward" size={15} color={palette.textMuted} />
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Frosted Top Search Header */}
      <View
        style={[
          styles.topHeader,
          {
            paddingTop: Math.max(insets.top, 10) + 6,
            backgroundColor: palette.surface,
            borderBottomColor: trimmed && !directTid ? 'transparent' : palette.divider,
          },
        ]}
      >
        {trimmed ? (
          <Pressable
            onPress={exitSearch}
            style={[styles.iconBtn, { backgroundColor: palette.glassBg, borderColor: palette.glassBorder }]}
          >
            <Ionicons name="chevron-back" size={20} color={palette.text} />
          </Pressable>
        ) : null}

        <View
          style={[
            styles.searchPill,
            { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
          ]}
        >
          <Ionicons name="search-outline" size={16} color={palette.textMuted} />
          <TextInput
            ref={searchInputRef}
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={handleSubmit}
            placeholder="搜贴吧、搜全站帖子，或粘贴链接/帖号"
            placeholderTextColor={palette.textMuted}
            style={[styles.searchInput, { color: palette.text }]}
            returnKeyType="search"
          />
          {query ? (
            <Pressable onPress={exitSearch} hitSlop={8}>
              <Ionicons name="close-circle" size={16} color={palette.textMuted} />
            </Pressable>
          ) : null}
          {trimmed ? (
            <Pressable
              onPress={handleSubmit}
              style={[styles.goBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={[styles.goBtnText, { color: palette.accentText }]}>
                {directTid ? '直达' : '搜索'}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {session && !trimmed ? (
          <Pressable
            onPress={handleSignAll}
            disabled={signingAll}
            style={[
              styles.signBtn,
              {
                backgroundColor: signedToday ? palette.surfaceAlt : palette.accent,
                borderColor: signedToday ? palette.glassBorder : palette.accent,
              },
            ]}
          >
            {signingAll ? (
              <ActivityIndicator size="small" color={signedToday ? palette.accent : palette.accentText} />
            ) : (
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[
                  styles.signBtnText,
                  { color: signedToday ? palette.textSecondary : palette.accentText },
                ]}
              >
                {signedToday ? '已全签' : '一键签'}
              </Text>
            )}
          </Pressable>
        ) : null}
      </View>

      {/* Search Mode Sub-Toolbar: Posts vs Bars + Post Sort Pills */}
      {trimmed && !directTid ? (
        <View
          style={[
            styles.searchToolbar,
            {
              backgroundColor: palette.surface,
              borderBottomColor: palette.divider,
            },
          ]}
        >
          <View style={[styles.modeSwitchTrack, { backgroundColor: palette.surfaceAlt }]}>
            <Pressable
              onPress={() => setSearchTab('posts')}
              style={[
                styles.modeSwitchBtn,
                searchTab === 'posts' && [
                  styles.modeSwitchBtnActive,
                  { backgroundColor: palette.accent },
                ],
              ]}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={[
                  styles.modeSwitchText,
                  {
                    color: searchTab === 'posts' ? palette.accentText : palette.textSecondary,
                  },
                ]}
              >
                全站帖子
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setSearchTab('bars')}
              style={[
                styles.modeSwitchBtn,
                searchTab === 'bars' && [
                  styles.modeSwitchBtnActive,
                  { backgroundColor: palette.accent },
                ],
              ]}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={[
                  styles.modeSwitchText,
                  {
                    color: searchTab === 'bars' ? palette.accentText : palette.textSecondary,
                  },
                ]}
              >
                贴吧{searchResults.length > 0 ? ` ${searchResults.length}` : ''}
              </Text>
            </Pressable>
          </View>

          {searchTab === 'posts' ? (
            <View style={styles.sortRow}>
              {POST_SORT_OPTIONS.map((opt) => {
                const active = postSort === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => handleSortPress(opt.key)}
                    style={[
                      styles.sortChip,
                      {
                        backgroundColor: active ? palette.accentSoft : 'transparent',
                        borderColor: active ? palette.accent : palette.glassBorder,
                      },
                    ]}
                  >
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[
                        styles.sortChipText,
                        { color: active ? palette.accent : palette.textSecondary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      {signProgressText && !trimmed ? (
        <View style={[styles.progressBar, { backgroundColor: palette.accentSoft }]}>
          <ActivityIndicator size="small" color={palette.accent} />
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.progressText, { color: palette.accent }]}
          >
            {signProgressText}
          </Text>
        </View>
      ) : null}

      {/* Direct Thread ID Mode */}
      {trimmed && directTid ? (
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: listBottomPadding }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Pressable
            onPress={() => router.push({ pathname: '/thread/[tid]', params: { tid: directTid } })}
            style={({ pressed }) => [
              styles.directCard,
              getCardShadow(palette, 'sm'),
              {
                backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                borderColor: palette.accent,
              },
            ]}
          >
            <View style={[styles.directIconWrap, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="document-text-outline" size={18} color={palette.accent} />
            </View>
            <View style={styles.directTextCol}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.directTitle, { color: palette.text }]}>
                直达帖子 #{directTid}
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.directSub, { color: palette.textMuted }]}>
                点击立即打开该贴详情
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={palette.accent} />
          </Pressable>
        </ScrollView>
      ) : trimmed && searchTab === 'posts' ? (
        /* Global Post Search Mode */
        <FlatList
          ref={postListRef}
          data={visiblePostResults}
          keyExtractor={(item) => `search_post_${item.tid}`}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.postListContent, { paddingBottom: listBottomPadding }]}
          onScroll={handleTabBarScroll}
          scrollEventThrottle={16}
          ListHeaderComponent={renderPostsHeader}
          renderItem={({ item }) => (
            <TiebaThreadCard
              item={item}
              showBarBadge
              onPress={() => router.push({ pathname: '/thread/[tid]', params: { tid: item.tid } })}
              onBarPress={(kw) => openBar(kw)}
            />
          )}
          refreshControl={
            <RefreshControl
              refreshing={refreshingPosts}
              onRefresh={() => {
                executePostSearch(trimmed, 1, false, postSort, true);
              }}
              colors={[palette.accent]}
              progressBackgroundColor={palette.surface}
              tintColor={palette.accent}
            />
          }
          onEndReachedThreshold={0.35}
          onEndReached={() => {
            if (postHasMore && !searchingPosts && !loadingMorePosts && !refreshingPosts) {
              executePostSearch(trimmed, postPage + 1, true, postSort, false);
            }
          }}
          ListEmptyComponent={
            searchingPosts ? (
              <View
                style={[
                  styles.statusCard,
                  getCardShadow(palette, 'sm'),
                  { backgroundColor: palette.card, borderColor: palette.glassBorder },
                ]}
              >
                <ActivityIndicator size="small" color={palette.accent} />
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ color: palette.textSecondary, fontSize: 13.5, flexShrink: 1 }}
                >
                  正在全站搜索「{trimmed}」的帖子…
                </Text>
              </View>
            ) : postError ? (
              <Pressable
                onPress={() => executePostSearch(trimmed, 1, false, postSort, false)}
                style={[
                  styles.statusCard,
                  getCardShadow(palette, 'sm'),
                  { backgroundColor: palette.card, borderColor: palette.glassBorder },
                ]}
              >
                <Ionicons name="alert-circle-outline" size={20} color={palette.accent} />
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ color: palette.textSecondary, fontSize: 13, textAlign: 'center', flexShrink: 1 }}
                >
                  {postError}（点击重试）
                </Text>
              </Pressable>
            ) : (
              <View
                style={[
                  styles.statusCard,
                  getCardShadow(palette, 'sm'),
                  { backgroundColor: palette.card, borderColor: palette.glassBorder },
                ]}
              >
                <Ionicons name="search-outline" size={22} color={palette.textMuted} />
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ color: palette.textSecondary, fontSize: 13.5, flexShrink: 1 }}
                >
                  没有搜到与「{trimmed}」相关的纯图文帖子
                </Text>
              </View>
            )
          }
          ListFooterComponent={
            loadingMorePosts ? (
              <View style={styles.footerLoading}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={{ color: palette.textMuted, fontSize: 12 }}>正在加载更多结果…</Text>
              </View>
            ) : visiblePostResults.length > 0 && !postHasMore ? (
              <View style={styles.footerEnd}>
                <Text style={{ color: palette.textMuted, fontSize: 11.5 }}>— 已展示全部相关帖子 —</Text>
              </View>
            ) : undefined
          }
        />
      ) : (
        /* Bar Search Tab OR Default Directory Mode */
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: listBottomPadding }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onScroll={handleTabBarScroll}
          scrollEventThrottle={16}
          refreshControl={
            !trimmed ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={async () => {
                  const reqId = ++followedRefreshReqIdRef.current;
                  setRefreshing(true);
                  try {
                    await refreshFollowedBars();
                  } finally {
                    if (mountedRef.current && reqId === followedRefreshReqIdRef.current) {
                      setRefreshing(false);
                    }
                  }
                }}
                colors={[palette.accent]}
                progressBackgroundColor={palette.surface}
                tintColor={palette.accent}
              />
            ) : undefined
          }
        >
          {trimmed ? (
            <View style={styles.section}>
              {renderDirectBarCard()}

              {searchingBars ? (
                <View
                  style={[
                    styles.statusCardNoMargin,
                    getCardShadow(palette, 'sm'),
                    { backgroundColor: palette.card, borderColor: palette.glassBorder },
                  ]}
                >
                  <ActivityIndicator size="small" color={palette.accent} />
                  <Text style={{ color: palette.textSecondary, fontSize: 13, flexShrink: 1 }}>正在搜索匹配贴吧…</Text>
                </View>
              ) : searchResults.length > 0 ? (
                searchResults.map((bar, idx) => (
                  <Pressable
                    key={`${bar.name}_${idx}`}
                    onPress={() => openBar(bar.name)}
                    style={({ pressed }) => [
                      styles.barRow,
                      getCardShadow(palette, 'sm'),
                      {
                        backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                        borderColor: palette.glassBorder,
                      },
                    ]}
                  >
                    {bar.avatar ? (
                      <ExpoImage source={{ uri: bar.avatar }} style={styles.barRowAvatar} contentFit="cover" />
                    ) : (
                      <View style={[styles.barRowAvatarFallback, { backgroundColor: palette.accentSoft }]}>
                        <Ionicons name="snow" size={18} color={palette.accent} />
                      </View>
                    )}
                    <View style={styles.barRowText}>
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[styles.barRowName, { color: palette.text }]}
                        numberOfLines={1}
                      >
                        {bar.name}吧
                      </Text>
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[styles.barRowSub, { color: palette.textMuted }]}
                        numberOfLines={1}
                      >
                        {bar.slogan || (bar.memberNum ? `${formatCount(bar.memberNum)} 关注` : '点击进入看帖')}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
                  </Pressable>
                ))
              ) : (
                <Pressable
                  onPress={() => setSearchTab('posts')}
                  style={({ pressed }) => [
                    styles.statusCardNoMargin,
                    getCardShadow(palette, 'sm'),
                    {
                      backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                      borderColor: palette.glassBorder,
                    },
                  ]}
                >
                  <Ionicons name="newspaper-outline" size={18} color={palette.accent} />
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={{ color: palette.textSecondary, fontSize: 13, flexShrink: 1 }}
                  >
                    没有找到同名贴吧，去查看全站「
                    <Text style={{ color: palette.accent, fontWeight: '700' }}>{trimmed}</Text>
                    」相关帖子 &gt;
                  </Text>
                </Pressable>
              )}
            </View>
          ) : (
            <>
              {/* Recently Visited Bars */}
              {visitedBars.length > 0 ? (
                <View style={styles.section}>
                  <View
                    style={[
                      styles.sectionHeaderGlass,
                      { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
                    ]}
                  >
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                      最近常逛
                    </Text>
                    <Pressable onPress={() => clearVisitedBars()} hitSlop={8}>
                      <Text style={[styles.clearText, { color: palette.textMuted }]}>清空</Text>
                    </Pressable>
                  </View>

                  <View style={styles.tileGrid}>
                    {visitedBars.slice(0, 8).map((bar) => (
                      <View key={`vis_${bar.name}`} style={styles.tileSlot}>
                        <Pressable
                          onPress={() => openBar(bar.name)}
                          style={({ pressed }) => [
                            styles.tileCard,
                            getCardShadow(palette, 'sm'),
                            {
                              backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                              borderColor: palette.glassBorder,
                            },
                          ]}
                        >
                          <View
                            pointerEvents="none"
                            style={[styles.tileSheen, { backgroundColor: palette.glassSheen }]}
                          />
                          {bar.avatar ? (
                            <ExpoImage source={{ uri: bar.avatar }} style={styles.tileAvatar} contentFit="cover" />
                          ) : (
                            <View style={[styles.tileAvatarFallback, { backgroundColor: palette.accentSoft }]}>
                              <Text style={{ color: palette.accent, fontWeight: '700', fontSize: 15 }}>
                                {bar.name.slice(0, 1)}
                              </Text>
                            </View>
                          )}
                          <Text
                            {...ANDROID_SAFE_TEXT_PROPS}
                            style={[styles.tileName, { color: palette.text }]}
                            numberOfLines={2}
                          >
                            {bar.name}
                          </Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* Followed Bars (Logged-in) */}
              <View style={styles.section}>
                <View
                  style={[
                    styles.sectionHeaderGlass,
                    { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
                  ]}
                >
                  <View style={styles.sectionTitleRow}>
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                      我关注的吧
                    </Text>
                    {followedBars.length > 0 ? (
                      <View style={[styles.countPill, { backgroundColor: palette.accentSoft }]}>
                        <Text style={[styles.countPillText, { color: palette.accent }]}>
                          {followedBars.length}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {session ? (
                    <Pressable onPress={handleSignAll} disabled={signingAll} hitSlop={8}>
                      <Text style={[styles.actionLink, { color: palette.accent }]}>
                        {signingAll ? '签到中…' : signedToday ? '今日已全签' : '一键签到'}
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable onPress={() => router.push('/login')} hitSlop={8}>
                      <Text style={[styles.actionLink, { color: palette.accent }]}>登录同步</Text>
                    </Pressable>
                  )}
                </View>

                {!session ? (
                  <Pressable
                    onPress={() => router.push('/login')}
                    style={[
                      styles.loginBanner,
                      getCardShadow(palette, 'sm'),
                      { backgroundColor: palette.card, borderColor: palette.glassBorder },
                    ]}
                  >
                    <Ionicons name="cloud-done-outline" size={20} color={palette.accent} />
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[styles.loginBannerText, { color: palette.textSecondary }]}
                    >
                      登录百度贴吧账号，同步关注的吧并开启每日一键自动签到
                    </Text>
                    <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
                  </Pressable>
                ) : followedBars.length === 0 ? (
                  <View style={[styles.emptyBox, { backgroundColor: palette.card, borderColor: palette.glassBorder }]}>
                    <Text style={{ color: palette.textMuted, fontSize: 13 }}>
                      下拉刷新同步你的关注贴吧列表
                    </Text>
                  </View>
                ) : (
                  <View style={styles.tileGrid}>
                    {followedBars.map((bar) => (
                      <View key={`fol_${bar.name}`} style={styles.tileSlot}>
                        <Pressable
                          onPress={() => openBar(bar.name)}
                          style={({ pressed }) => [
                            styles.tileCard,
                            getCardShadow(palette, 'sm'),
                            {
                              backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                              borderColor: palette.glassBorder,
                            },
                          ]}
                        >
                          <View
                            pointerEvents="none"
                            style={[styles.tileSheen, { backgroundColor: palette.glassSheen }]}
                          />
                          {bar.avatar ? (
                            <ExpoImage source={{ uri: bar.avatar }} style={styles.tileAvatar} contentFit="cover" />
                          ) : (
                            <View style={[styles.tileAvatarFallback, { backgroundColor: palette.accentSoft }]}>
                              <Text style={{ color: palette.accent, fontWeight: '700', fontSize: 15 }}>
                                {bar.name.slice(0, 1)}
                              </Text>
                            </View>
                          )}
                          <Text
                            {...ANDROID_SAFE_TEXT_PROPS}
                            style={[styles.tileName, { color: palette.text }]}
                            numberOfLines={2}
                          >
                            {bar.name}
                          </Text>
                          {bar.levelId ? (
                            <Text style={[styles.tileLv, { color: palette.accent }]}>
                              Lv.{bar.levelId}
                            </Text>
                          ) : null}
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
              </View>

              {/* Popular Preset Bars */}
              {POPULAR_BAR_GROUPS.map((group) => (
                <View key={group.id} style={styles.section}>
                  <View
                    style={[
                      styles.sectionHeaderGlass,
                      { backgroundColor: palette.glassBg, borderColor: palette.glassBorder },
                    ]}
                  >
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                      {group.title}
                    </Text>
                  </View>
                  <View style={styles.presetGrid}>
                    {group.bars.map((b) => (
                      <View key={b.name} style={styles.presetSlot}>
                        <Pressable
                          onPress={() => openBar(b.name)}
                          style={({ pressed }) => [
                            styles.presetCard,
                            getCardShadow(palette, 'sm'),
                            {
                              backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                              borderColor: palette.glassBorder,
                            },
                          ]}
                        >
                          <Text
                            {...ANDROID_SAFE_TEXT_PROPS}
                            style={[styles.presetName, { color: palette.text }]}
                            numberOfLines={1}
                          >
                            {b.name}吧
                          </Text>
                          <Text
                            {...ANDROID_SAFE_TEXT_PROPS}
                            style={[styles.presetDesc, { color: palette.textMuted }]}
                            numberOfLines={1}
                          >
                            {b.desc}
                          </Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchPill: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 5,
    gap: 7,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  goBtn: {
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  signBtn: {
    maxWidth: '100%',
    flexShrink: 0,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signBtnText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
  },
  searchToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingBottom: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    rowGap: 8,
    columnGap: 8,
  },
  modeSwitchTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 15,
    padding: 3,
    gap: 2,
    flexShrink: 0,
  },
  modeSwitchBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
  },
  modeSwitchBtnActive: {
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  modeSwitchText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  sortRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 12,
    borderWidth: 1,
  },
  sortChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  progressBar: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  progressText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
  },
  scrollContent: {
    paddingHorizontal: 10,
    paddingTop: 12,
    paddingBottom: 98,
    gap: 14,
  },
  postListContent: {
    paddingTop: 10,
    paddingBottom: 98,
  },
  postsHeaderWrap: {
    paddingHorizontal: 12,
    marginBottom: 5,
  },
  matchedBarsBox: {
    borderRadius: 17,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  matchedBarsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  matchedBarsTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  matchedBarsTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  matchedBarsMore: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  matchedBarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
  },
  matchedBarAvatar: {
    width: 34,
    height: 34,
    borderRadius: 10,
  },
  matchedBarAvatarFallback: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  matchedBarName: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  enterMiniPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 11,
  },
  enterMiniText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  compactDirectBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 15,
    borderWidth: 1,
  },
  compactDirectIcon: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactDirectText: {
    flex: 1,
    fontSize: 12.5,
  },
  statusCard: {
    maxWidth: '100%',
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 22,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  statusCardNoMargin: {
    maxWidth: '100%',
    paddingHorizontal: 16,
    paddingVertical: 18,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  footerLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
  },
  footerEnd: {
    alignItems: 'center',
    paddingVertical: 14,
  },
  section: {
    gap: 8,
  },
  sectionHeaderGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: 2,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sectionTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 9,
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  clearText: {
    fontSize: 12,
  },
  actionLink: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  tileSlot: {
    width: '25%',
    padding: 3.5,
  },
  tileCard: {
    width: '100%',
    minHeight: 92,
    borderRadius: 15,
    borderWidth: 1,
    paddingTop: 9,
    paddingBottom: 7,
    paddingHorizontal: 4,
    alignItems: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  tileSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '38%',
  },
  tileAvatar: {
    width: 38,
    height: 38,
    borderRadius: 11,
  },
  tileAvatarFallback: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileName: {
    width: '100%',
    marginTop: 5,
    fontSize: 11,
    lineHeight: 14.5,
    textAlign: 'center',
  },
  tileLv: {
    fontSize: 9.5,
    fontWeight: '700',
    marginTop: 2,
  },
  loginBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 16,
    borderWidth: 1,
    marginHorizontal: 2,
  },
  loginBannerText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  emptyBox: {
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -2,
  },
  presetSlot: {
    width: '50%',
    padding: 4,
  },
  presetCard: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  presetName: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  presetDesc: {
    fontSize: 11,
  },
  directCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: 1,
  },
  directIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  directTextCol: {
    flex: 1,
    gap: 2,
  },
  directTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  directSub: {
    fontSize: 11.5,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
  },
  barRowAvatar: {
    width: 40,
    height: 40,
    borderRadius: 12,
  },
  barRowAvatarFallback: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barRowText: {
    flex: 1,
    gap: 2,
  },
  barRowName: {
    fontSize: 14,
    fontWeight: '700',
  },
  barRowSub: {
    fontSize: 11.5,
  },
});
