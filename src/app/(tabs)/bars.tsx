import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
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

import { POPULAR_BAR_GROUPS } from '@/constants/defaultBars';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { useTabBarScroll } from '@/context/TabBarContext';
import { tiebaApi } from '@/services/tiebaApi';
import { extractTidFromInput, formatCount, getBjtDayKey } from '@/services/tiebaHelpers';
import type { TiebaBarInfo } from '@/types/tieba';

export default function BarsDirectoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { onScroll: handleTabBarScroll } = useTabBarScroll();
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
  } = useApp();

  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<TiebaBarInfo[]>([]);
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const trimmed = query.trim();
  const directTid = extractTidFromInput(trimmed);
  const signedToday = signSummary?.dayKey === getBjtDayKey();

  const exitSearch = useCallback(() => {
    setQuery('');
    setSearchResults([]);
    Keyboard.dismiss();
  }, []);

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

  // Debounced live bar search
  useEffect(() => {
    if (!trimmed || directTid) {
      setSearchResults([]);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const list = await tiebaApi.searchBars(trimmed);
        if (active) setSearchResults(list);
      } catch {
        if (active) setSearchResults([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 260);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trimmed, directTid]);

  const openBar = (kw: string) => {
    router.push({ pathname: '/bar/[kw]', params: { kw } });
  };

  const handleSubmit = () => {
    if (!trimmed) return;
    if (directTid) {
      router.push({ pathname: '/thread/[tid]', params: { tid: directTid } });
    } else {
      openBar(trimmed.replace(/吧$/, ''));
    }
  };

  const handleSignAll = async () => {
    if (!session) {
      Alert.alert('请先登录', '登录百度贴吧账号后即可一键为关注的全部贴吧自动签到。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }
    const summary = await runSignAllBars(false);
    if (summary) {
      Alert.alert(
        '全吧签到完成',
        `本次处理 ${summary.total} 个贴吧：\n• 新签到：${summary.signed} 个\n• 今日已签：${summary.alreadySigned} 个${summary.failed > 0 ? `\n• 失败/跳过：${summary.failed} 个` : ''}`
      );
    }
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
            borderBottomColor: palette.divider,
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
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={handleSubmit}
            placeholder="搜吧名直达，或粘贴贴吧帖子链接/帖号"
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
              <Text style={[styles.goBtnText, { color: palette.accentText }]}>直达</Text>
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
              <ActivityIndicator size="small" color={signedToday ? palette.accent : '#FFFFFF'} />
            ) : (
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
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

      {signProgressText ? (
        <View style={[styles.progressBar, { backgroundColor: palette.accentSoft }]}>
          <ActivityIndicator size="small" color={palette.accent} />
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.progressText, { color: palette.accent }]}>
            {signProgressText}
          </Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={handleTabBarScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await refreshFollowedBars();
              setRefreshing(false);
            }}
            colors={[palette.accent]}
            progressBackgroundColor={palette.surface}
            tintColor={palette.accent}
          />
        }
      >
        {/* Search Mode */}
        {trimmed ? (
          <View style={styles.section}>
            {directTid ? (
              <Pressable
                onPress={() => router.push({ pathname: '/thread/[tid]', params: { tid: directTid } })}
                style={[
                  styles.directCard,
                  { backgroundColor: palette.accentSoft, borderColor: palette.accent },
                ]}
              >
                <Ionicons name="document-text-outline" size={18} color={palette.accent} />
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.directText, { color: palette.accent }]}>
                  直达帖子 #{directTid}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={palette.accent} />
              </Pressable>
            ) : (
              <Pressable
                onPress={() => openBar(trimmed.replace(/吧$/, ''))}
                style={[
                  styles.directCard,
                  { backgroundColor: palette.accentSoft, borderColor: palette.accent },
                ]}
              >
                <Ionicons name="enter-outline" size={18} color={palette.accent} />
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.directText, { color: palette.accent }]}>
                  直接进入「{trimmed.replace(/吧$/, '')}吧」
                </Text>
                <Ionicons name="chevron-forward" size={16} color={palette.accent} />
              </Pressable>
            )}

            {searching ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={{ color: palette.textSecondary, fontSize: 13 }}>正在搜索贴吧…</Text>
              </View>
            ) : (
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
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.barRowName, { color: palette.text }]} numberOfLines={1}>
                      {bar.name}吧
                    </Text>
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.barRowSub, { color: palette.textMuted }]} numberOfLines={1}>
                      {bar.slogan || (bar.memberNum ? `${formatCount(bar.memberNum)} 关注` : '点击进入看帖')}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
                </Pressable>
              ))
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
                  <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.loginBannerText, { color: palette.textSecondary }]}>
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
                <View style={styles.chipWrap}>
                  {group.bars.map((b) => (
                    <Pressable
                      key={b.name}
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
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.presetName, { color: palette.text }]} numberOfLines={1}>
                        {b.name}吧
                      </Text>
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.presetDesc, { color: palette.textMuted }]} numberOfLines={1}>
                        {b.desc}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </>
        )}
      </ScrollView>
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
  },
  progressBar: {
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
  },
  scrollContent: {
    paddingHorizontal: 10,
    paddingTop: 12,
    paddingBottom: 98,
    gap: 14,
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
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 2,
  },
  presetCard: {
    width: '48.6%',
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
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  directText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 20,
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
