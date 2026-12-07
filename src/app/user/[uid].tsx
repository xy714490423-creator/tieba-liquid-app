import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { ImageViewerModal } from '@/components/ImageViewerModal';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { tiebaApi } from '@/services/tiebaApi';
import { formatCount, formatTiebaTime } from '@/services/tiebaHelpers';
import type { TiebaUserPostItem, TiebaUserProfile } from '@/types/tieba';
import { copyTextNative } from '../../../modules/tieba-cookie-bridge';

type UserTab = 'threads' | 'replies';

export default function TiebaUserProfileScreen() {
  const params = useLocalSearchParams<{
    uid: string;
    name?: string;
    avatar?: string;
  }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    palette,
    session,
    blockedAuthors,
    addBlockedAuthor,
    removeBlockedAuthor,
  } = useApp();

  const uid = (params.uid || '').trim();
  const isMe = Boolean(session?.uid && String(session.uid) === uid);

  const [profile, setProfile] = useState<TiebaUserProfile | null>(
    uid
      ? {
          uid,
          username: '',
          nickname: params.name ? decodeURIComponent(params.name) : `吧友 ${uid.slice(-4)}`,
          avatar: params.avatar ? decodeURIComponent(params.avatar) : undefined,
          postNum: 0,
          threadNum: 0,
          concernNum: 0,
          fansNum: 0,
          totalAgreeNum: 0,
          hasConcerned: false,
        }
      : null
  );
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<UserTab>('threads');
  const [items, setItems] = useState<TiebaUserPostItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 2200);
  }, []);

  const displayName = profile?.nickname || profile?.username || (uid ? `吧友 ${uid.slice(-4)}` : '用户主页');
  const isBlocked = Boolean(
    displayName &&
      (blockedAuthors.includes(displayName) ||
        (profile?.username && blockedAuthors.includes(profile.username)))
  );

  const loadProfile = useCallback(async () => {
    if (!uid || uid === '0') {
      setProfileLoading(false);
      setProfileError('无法识别该用户 ID');
      return;
    }
    setProfileLoading(true);
    setProfileError(null);
    try {
      const res = await tiebaApi.fetchUserProfile(uid, session);
      setProfile(res.profile);
      if (activeTab === 'threads' && res.initialPosts.length > 0 && items.length === 0) {
        setItems(res.initialPosts);
        setHasMore(res.initialPosts.length >= 15);
      }
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : '加载用户资料失败');
    } finally {
      setProfileLoading(false);
    }
  }, [uid, session]);

  const loadPosts = useCallback(
    async (tab: UserTab, targetPage = 1, append = false) => {
      if (!uid || uid === '0') return;
      if (!append) setListLoading(true);
      else setLoadingMore(true);
      setListError(null);
      try {
        const list = await tiebaApi.fetchUserPosts({
          uid,
          isThread: tab === 'threads',
          page: targetPage,
          session,
        });
        setPage(targetPage);
        setHasMore(list.length >= 12);
        setItems((prev) => {
          if (!append) return list;
          const seen = new Set(prev.map((x) => `${x.tid}_${x.pid || ''}`));
          return [...prev, ...list.filter((x) => !seen.has(`${x.tid}_${x.pid || ''}`))];
        });
      } catch (err) {
        setListError(err instanceof Error ? err.message : '加载动态失败');
        if (!append) setItems([]);
        setHasMore(false);
      } finally {
        setListLoading(false);
        setLoadingMore(false);
      }
    },
    [uid, session]
  );

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    loadPosts(activeTab, 1, false);
  }, [activeTab, loadPosts]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadProfile(), loadPosts(activeTab, 1, false)]);
    setRefreshing(false);
  };

  const handleToggleFollow = async () => {
    if (!session?.bduss) {
      Alert.alert('请先登录', '关注或取消关注需要登录百度贴吧账号。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }
    if (!profile?.portrait || followBusy) return;
    const nextFollow = !profile.hasConcerned;
    setFollowBusy(true);
    try {
      await tiebaApi.toggleFollowUser({
        session,
        portrait: profile.portrait,
        follow: nextFollow,
      });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              hasConcerned: nextFollow,
              fansNum: Math.max(0, prev.fansNum + (nextFollow ? 1 : -1)),
            }
          : prev
      );
      showToast(nextFollow ? `已关注 ${displayName}` : `已取消关注 ${displayName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作未成功，请稍后重试');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleToggleBlock = () => {
    if (!displayName) return;
    if (isBlocked) {
      Alert.alert('解除拉黑', `确定将「${displayName}」移出黑名单吗？`, [
        { text: '取消', style: 'cancel' },
        {
          text: '解除拉黑',
          onPress: async () => {
            await removeBlockedAuthor(displayName);
            if (profile?.username && profile.username !== displayName) {
              await removeBlockedAuthor(profile.username);
            }
            showToast(`已将「${displayName}」移出黑名单`);
          },
        },
      ]);
      return;
    }
    Alert.alert(
      `拉黑 ${displayName}？`,
      '拉黑后将自动隐藏 TA 在推荐流、吧内列表和帖子中的所有楼层与楼中楼（随时可在「我的 → 纯净屏蔽管理」解除）。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认拉黑',
          style: 'destructive',
          onPress: async () => {
            await addBlockedAuthor(displayName);
            showToast(`已拉黑「${displayName}」`);
          },
        },
      ]
    );
  };

  const headerComponent = useMemo(
    () => (
      <View style={styles.headerWrap}>
        <View
          style={[
            styles.profileCard,
            getCardShadow(palette, 'sm'),
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <View style={styles.topRow}>
            <Pressable
              disabled={!profile?.avatar}
              onPress={() => profile?.avatar && setViewerUrl(profile.avatar)}
            >
              {profile?.avatar ? (
                <ExpoImage
                  source={{ uri: profile.avatar }}
                  style={[styles.avatar, { borderColor: palette.accentSoft }]}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
              ) : (
                <View style={[styles.avatarFallback, { backgroundColor: palette.accentSoft }]}>
                  <Ionicons name="person" size={30} color={palette.accent} />
                </View>
              )}
            </Pressable>

            <View style={styles.identityCol}>
              <View style={styles.nameRow}>
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  numberOfLines={1}
                  style={[styles.nickname, { color: palette.text }]}
                >
                  {displayName}
                </Text>
                {isMe ? (
                  <View style={[styles.badge, { backgroundColor: palette.accent }]}>
                    <Text style={styles.badgeText}>本人</Text>
                  </View>
                ) : null}
              </View>

              {profile?.username && profile.username !== displayName ? (
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  numberOfLines={1}
                  style={{ fontSize: 12, color: palette.textMuted }}
                >
                  贴吧 ID：{profile.username}
                </Text>
              ) : null}

              <View style={styles.metaChips}>
                {profile?.tbAge ? (
                  <View style={[styles.metaChip, { backgroundColor: palette.accentSoft }]}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: palette.accent }}>
                      吧龄 {profile.tbAge}年
                    </Text>
                  </View>
                ) : null}
                {profile?.ipAddress ? (
                  <View style={[styles.metaChip, { backgroundColor: palette.surfaceAlt }]}>
                    <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                      IP属地：{profile.ipAddress}
                    </Text>
                  </View>
                ) : null}
                {uid ? (
                  <Pressable
                    onPress={async () => {
                      const ok = await copyTextNative(uid);
                      showToast(ok ? `已复制 UID: ${uid}` : `UID: ${uid}`);
                    }}
                    style={[styles.metaChip, { backgroundColor: palette.surfaceAlt, flexDirection: 'row', alignItems: 'center', gap: 3 }]}
                  >
                    <Text style={{ fontSize: 10.5, color: palette.textMuted }}>UID {uid}</Text>
                    <Ionicons name="copy-outline" size={10.5} color={palette.textMuted} />
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>

          {profile?.intro ? (
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={[styles.introText, { color: palette.textSecondary }]}
            >
              {profile.intro}
            </Text>
          ) : null}

          {/* 4-column Stats */}
          <View style={[styles.statsRow, { borderTopColor: palette.divider }]}>
            <View style={styles.statCell}>
              <Text style={[styles.statVal, { color: palette.text }]}>
                {formatCount(profile?.concernNum)}
              </Text>
              <Text style={[styles.statLbl, { color: palette.textMuted }]}>关注</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={[styles.statVal, { color: palette.text }]}>
                {formatCount(profile?.fansNum)}
              </Text>
              <Text style={[styles.statLbl, { color: palette.textMuted }]}>粉丝</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={[styles.statVal, { color: palette.text }]}>
                {formatCount(profile?.totalAgreeNum)}
              </Text>
              <Text style={[styles.statLbl, { color: palette.textMuted }]}>获赞</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={[styles.statVal, { color: palette.text }]}>
                {formatCount(profile?.postNum)}
              </Text>
              <Text style={[styles.statLbl, { color: palette.textMuted }]}>贴子</Text>
            </View>
          </View>

          {profileError && !profileLoading ? (
            <Text style={{ fontSize: 12, color: palette.danger }}>{profileError}</Text>
          ) : null}

          {!isMe ? (
            <View style={styles.actionRow}>
              <Pressable
                disabled={followBusy || !profile?.portrait}
                onPress={handleToggleFollow}
                style={({ pressed }) => [
                  styles.primaryActionBtn,
                  {
                    backgroundColor: profile?.hasConcerned ? palette.surfaceAlt : palette.accent,
                    borderColor: palette.glassBorder,
                    borderWidth: profile?.hasConcerned ? 1 : 0,
                    opacity: pressed || followBusy ? 0.72 : 1,
                  },
                ]}
              >
                {followBusy ? (
                  <ActivityIndicator
                    size="small"
                    color={profile?.hasConcerned ? palette.accent : '#FFFFFF'}
                  />
                ) : (
                  <Ionicons
                    name={profile?.hasConcerned ? 'checkmark-circle-outline' : 'person-add-outline'}
                    size={16}
                    color={profile?.hasConcerned ? palette.textSecondary : palette.accentText}
                  />
                )}
                <Text
                  style={{
                    fontSize: 13.5,
                    fontWeight: '700',
                    color: profile?.hasConcerned ? palette.textSecondary : palette.accentText,
                  }}
                >
                  {profile?.hasConcerned ? '已关注' : '关注'}
                </Text>
              </Pressable>

              <Pressable
                onPress={handleToggleBlock}
                style={({ pressed }) => [
                  styles.secondaryActionBtn,
                  {
                    backgroundColor: isBlocked ? palette.dangerSoft : palette.surfaceAlt,
                    borderColor: isBlocked ? palette.danger : palette.glassBorder,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                <Ionicons
                  name="ban-outline"
                  size={15}
                  color={isBlocked ? palette.danger : palette.textSecondary}
                />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '700',
                    color: isBlocked ? palette.danger : palette.textSecondary,
                  }}
                >
                  {isBlocked ? '已拉黑' : '拉黑'}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Sub Tabs: TA 的主题 / TA 的回复 */}
        <View
          style={[
            styles.tabBar,
            getCardShadow(palette, 'sm'),
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          {(
            [
              { key: 'threads', label: isMe ? '我的主题' : 'TA 的主题' },
              { key: 'replies', label: isMe ? '我的回复' : 'TA 的回复' },
            ] as Array<{ key: UserTab; label: string }>
          ).map((t) => {
            const active = activeTab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => {
                  if (activeTab !== t.key) setActiveTab(t.key);
                }}
                style={[
                  styles.tabItem,
                  active ? { backgroundColor: palette.accent } : null,
                ]}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{
                    fontSize: 13.5,
                    fontWeight: active ? '800' : '600',
                    color: active ? palette.accentText : palette.textSecondary,
                  }}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    ),
    [
      palette,
      profile,
      profileLoading,
      profileError,
      displayName,
      isMe,
      uid,
      followBusy,
      isBlocked,
      activeTab,
      showToast,
    ]
  );

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen
        options={{
          title: isMe ? '我的主页' : displayName,
          headerRight: () => (
            <Pressable onPress={handleRefresh} hitSlop={8}>
              <Ionicons name="refresh-outline" size={20} color={palette.text} />
            </Pressable>
          ),
        }}
      />

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: Math.max(24, insets.bottom + 16) },
        ]}
        ListHeaderComponent={headerComponent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[palette.accent]}
            tintColor={palette.accent}
          />
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() =>
              router.push({
                pathname: '/thread/[tid]',
                params: {
                  tid: item.tid,
                  title: item.title,
                  kw: item.forumName,
                },
              })
            }
            style={({ pressed }) => [
              styles.postCard,
              getCardShadow(palette, 'sm'),
              {
                backgroundColor: pressed ? palette.surfaceAlt : palette.card,
                borderColor: palette.glassBorder,
              },
            ]}
          >
            <View style={styles.postTop}>
              {item.forumName ? (
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    router.push({ pathname: '/bar/[kw]', params: { kw: item.forumName } });
                  }}
                  hitSlop={6}
                  style={[styles.barPill, { backgroundColor: palette.accentSoft }]}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: palette.accent }}>
                    {item.forumName}吧
                  </Text>
                </Pressable>
              ) : <View />}
              <Text style={{ fontSize: 11.5, color: palette.textMuted }}>
                {formatTiebaTime(item.createTime)}
              </Text>
            </View>

            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              numberOfLines={2}
              style={[styles.postTitle, { color: palette.text }]}
            >
              {item.title}
            </Text>

            {item.contentText ? (
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={3}
                style={[styles.postSnippet, { color: palette.textSecondary }]}
              >
                {item.contentText}
              </Text>
            ) : null}

            {item.previewImages.length > 0 ? (
              <View style={styles.thumbRow}>
                {item.previewImages.slice(0, 3).map((u, idx) => (
                  <ExpoImage
                    key={`${item.id}_img_${idx}`}
                    source={{ uri: u }}
                    style={[styles.thumbImg, { borderColor: palette.glassBorder }]}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                ))}
              </View>
            ) : null}

            {item.replyNum > 0 ? (
              <View style={styles.postFoot}>
                <Ionicons name="chatbubble-outline" size={12} color={palette.textMuted} />
                <Text style={{ fontSize: 11.5, color: palette.textMuted }}>{item.replyNum}</Text>
              </View>
            ) : null}
          </Pressable>
        )}
        ListEmptyComponent={
          listLoading ? (
            <View style={styles.emptyWrap}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={{ fontSize: 13, color: palette.textSecondary }}>正在加载发言动态…</Text>
            </View>
          ) : (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: palette.card, borderColor: palette.glassBorder },
              ]}
            >
              <Ionicons name="document-text-outline" size={28} color={palette.textMuted} />
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{ fontSize: 13, color: palette.textSecondary, textAlign: 'center', lineHeight: 20 }}
              >
                {listError ||
                  (activeTab === 'replies' && !session
                    ? '登录后可查看更多回复动态（部分用户可能隐藏了历史动态）'
                    : activeTab === 'threads'
                      ? '暂无公开的主题帖（或对方已设置隐藏动态）'
                      : '暂无公开的回复记录（或对方已设置隐藏动态）')}
              </Text>
              {!session && activeTab === 'replies' ? (
                <Pressable
                  onPress={() => router.push('/login')}
                  style={[styles.loginBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={{ color: palette.accentText, fontSize: 13, fontWeight: '700' }}>
                    去登录百度贴吧
                  </Text>
                </Pressable>
              ) : null}
            </View>
          )
        }
        ListFooterComponent={
          hasMore ? (
            <Pressable
              disabled={loadingMore}
              onPress={() => loadPosts(activeTab, page + 1, true)}
              style={[
                styles.loadMoreBtn,
                { backgroundColor: palette.card, borderColor: palette.glassBorder },
              ]}
            >
              {loadingMore ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <Text style={{ fontSize: 13, fontWeight: '700', color: palette.accent }}>
                  加载更多（第 {page + 1} 页）
                </Text>
              )}
            </Pressable>
          ) : undefined
        }
      />

      {toastMsg ? (
        <View
          pointerEvents="none"
          style={[styles.toastWrap, { bottom: Math.max(24, insets.bottom + 14) }]}
        >
          <View
            style={[
              styles.toastPill,
              { backgroundColor: palette.modalBg, borderColor: palette.glassBorder },
            ]}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.text }}>
              {toastMsg}
            </Text>
          </View>
        </View>
      ) : null}

      <ImageViewerModal url={viewerUrl} onClose={() => setViewerUrl(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  listContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    gap: 8,
  },
  headerWrap: {
    gap: 10,
    marginBottom: 4,
  },
  profileCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 15,
    gap: 11,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  avatar: {
    width: 66,
    height: 66,
    borderRadius: 33,
    borderWidth: 2,
  },
  avatarFallback: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identityCol: {
    flex: 1,
    gap: 4,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  nickname: {
    fontSize: 18,
    fontWeight: '800',
    flexShrink: 1,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  metaChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  metaChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  introText: {
    fontSize: 13,
    lineHeight: 19,
  },
  statsRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 11,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  statVal: {
    fontSize: 15,
    fontWeight: '800',
  },
  statLbl: {
    fontSize: 11.5,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryActionBtn: {
    flex: 1.3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9.5,
    borderRadius: 14,
  },
  secondaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9.5,
    borderRadius: 14,
    borderWidth: 1,
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: 1,
    padding: 4,
    gap: 6,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 12,
  },
  postCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 7,
  },
  postTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  barPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 8,
  },
  postTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    lineHeight: 20,
  },
  postSnippet: {
    fontSize: 13,
    lineHeight: 19,
  },
  thumbRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 2,
  },
  thumbImg: {
    width: 86,
    height: 86,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  postFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
  },
  emptyWrap: {
    paddingVertical: 32,
    alignItems: 'center',
    gap: 8,
  },
  emptyCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  loginBtn: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 14,
    marginTop: 4,
  },
  loadMoreBtn: {
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 4,
  },
  toastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 30,
  },
  toastPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
});
