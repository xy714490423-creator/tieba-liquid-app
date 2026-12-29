import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

function safeDecodeParam(raw?: string | string[]): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function buildFallbackProfile(
  uid: string,
  name: string,
  avatar: string
): TiebaUserProfile | null {
  if (!uid) return null;
  return {
    uid,
    username: '',
    nickname: name || `吧友 ${uid.slice(-4)}`,
    avatar: avatar || undefined,
    postNum: 0,
    threadNum: 0,
    concernNum: 0,
    fansNum: 0,
    totalAgreeNum: 0,
    hasConcerned: false,
  };
}

function getUserPostStableKey(item: TiebaUserPostItem): string {
  const kind = item.isThread ? 't' : 'r';
  if (item.pid) {
    return `${kind}:${item.tid}:p:${item.pid}`;
  }
  const snippet = (item.contentText || item.title || '').slice(0, 48);
  return `${kind}:${item.tid}:ts:${item.createTime}:${snippet}`;
}

function dedupeUserPosts(list: TiebaUserPostItem[]): TiebaUserPostItem[] {
  const seen = new Set<string>();
  const out: TiebaUserPostItem[] = [];
  for (const item of list) {
    const key = getUserPostStableKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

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

  const uid = safeDecodeParam(params.uid).trim();
  const initialName = safeDecodeParam(params.name).trim();
  const initialAvatar = safeDecodeParam(params.avatar).trim();
  const isMe = Boolean(session?.uid && String(session.uid) === uid);

  const [profile, setProfile] = useState<TiebaUserProfile | null>(() =>
    buildFallbackProfile(uid, initialName, initialAvatar)
  );
  const [profileLoading, setProfileLoading] = useState(Boolean(uid && uid !== '0'));
  const [profileError, setProfileError] = useState<string | null>(
    uid && uid !== '0' ? null : '无法识别该用户 ID'
  );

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

  const mountedRef = useRef(true);
  const uidRef = useRef(uid);
  uidRef.current = uid;
  const activeTabRef = useRef<UserTab>(activeTab);
  activeTabRef.current = activeTab;
  const itemsRef = useRef<TiebaUserPostItem[]>(items);
  itemsRef.current = items;

  const uidReqIdRef = useRef(0);
  const tabReqIdRef = useRef(0);
  const followBusyRef = useRef(false);
  const refreshingRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uidReqIdRef.current += 1;
      tabReqIdRef.current += 1;
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMsg(msg);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      if (mountedRef.current) {
        setToastMsg((cur) => (cur === msg ? null : cur));
      }
    }, 2200);
  }, []);

  const displayName =
    profile?.nickname || profile?.username || (uid ? `吧友 ${uid.slice(-4)}` : '用户主页');
  const isBlocked = Boolean(
    displayName &&
      (blockedAuthors.includes(displayName) ||
        (profile?.username && blockedAuthors.includes(profile.username)))
  );

  // Fully reset state whenever uid changes so stale user A data never bleeds into user B
  const prevUidRef = useRef(uid);
  useEffect(() => {
    if (prevUidRef.current === uid) return;
    prevUidRef.current = uid;
    uidReqIdRef.current += 1;
    tabReqIdRef.current += 1;
    followBusyRef.current = false;
    refreshingRef.current = false;
    loadingMoreRef.current = false;
    activeTabRef.current = 'threads';
    itemsRef.current = [];
    setProfile(buildFallbackProfile(uid, initialName, initialAvatar));
    setProfileLoading(Boolean(uid && uid !== '0'));
    setProfileError(uid && uid !== '0' ? null : '无法识别该用户 ID');
    setActiveTab('threads');
    setItems([]);
    setPage(1);
    setHasMore(false);
    setListLoading(false);
    setLoadingMore(false);
    setListError(null);
    setRefreshing(false);
    setFollowBusy(false);
    setViewerUrl(null);
  }, [uid, initialName, initialAvatar]);

  const loadProfile = useCallback(async () => {
    const reqUid = uid;
    const reqId = ++uidReqIdRef.current;
    if (!reqUid || reqUid === '0') {
      setProfileLoading(false);
      setProfileError('无法识别该用户 ID');
      return;
    }
    setProfileLoading(true);
    setProfileError(null);
    try {
      const res = await tiebaApi.fetchUserProfile(reqUid, session);
      if (!mountedRef.current || reqId !== uidReqIdRef.current || uidRef.current !== reqUid) {
        return;
      }
      setProfile(res.profile);
      if (
        activeTabRef.current === 'threads' &&
        res.initialPosts.length > 0 &&
        itemsRef.current.length === 0
      ) {
        const dedupedInitial = dedupeUserPosts(res.initialPosts);
        setItems((prev) => {
          if (prev.length > 0 || activeTabRef.current !== 'threads') return prev;
          itemsRef.current = dedupedInitial;
          return dedupedInitial;
        });
        setHasMore(dedupedInitial.length >= 15);
      }
    } catch (err) {
      if (!mountedRef.current || reqId !== uidReqIdRef.current || uidRef.current !== reqUid) {
        return;
      }
      setProfileError(err instanceof Error ? err.message : '加载用户资料失败');
    } finally {
      if (mountedRef.current && reqId === uidReqIdRef.current && uidRef.current === reqUid) {
        setProfileLoading(false);
      }
    }
  }, [uid, session]);

  const loadPosts = useCallback(
    async (tab: UserTab, targetPage = 1, append = false) => {
      const reqUid = uid;
      if (!reqUid || reqUid === '0') {
        setListLoading(false);
        setLoadingMore(false);
        setHasMore(false);
        return;
      }
      if (append && loadingMoreRef.current) return;

      const reqId = ++tabReqIdRef.current;
      if (append) {
        loadingMoreRef.current = true;
        setLoadingMore(true);
      } else {
        loadingMoreRef.current = false;
        setLoadingMore(false);
        setListLoading(true);
      }
      setListError(null);

      try {
        const list = await tiebaApi.fetchUserPosts({
          uid: reqUid,
          isThread: tab === 'threads',
          page: targetPage,
          session,
        });
        if (
          !mountedRef.current ||
          reqId !== tabReqIdRef.current ||
          uidRef.current !== reqUid ||
          activeTabRef.current !== tab
        ) {
          return;
        }
        setPage(targetPage);
        if (!append) {
          const deduped = dedupeUserPosts(list);
          itemsRef.current = deduped;
          setItems(deduped);
          setHasMore(list.length >= 12);
        } else {
          const prev = itemsRef.current;
          const seen = new Set(prev.map(getUserPostStableKey));
          const uniqueAdded: TiebaUserPostItem[] = [];
          for (const entry of list) {
            const k = getUserPostStableKey(entry);
            if (!seen.has(k)) {
              seen.add(k);
              uniqueAdded.push(entry);
            }
          }
          const merged = [...prev, ...uniqueAdded];
          itemsRef.current = merged;
          setItems(merged);
          setHasMore(uniqueAdded.length > 0 && list.length >= 12);
        }
      } catch (err) {
        if (
          !mountedRef.current ||
          reqId !== tabReqIdRef.current ||
          uidRef.current !== reqUid ||
          activeTabRef.current !== tab
        ) {
          return;
        }
        const msg = err instanceof Error ? err.message : '加载动态失败';
        if (!append) {
          setListError(msg);
          itemsRef.current = [];
          setItems([]);
          setHasMore(false);
        } else {
          showToast(msg);
        }
      } finally {
        if (
          mountedRef.current &&
          reqId === tabReqIdRef.current &&
          uidRef.current === reqUid &&
          activeTabRef.current === tab
        ) {
          loadingMoreRef.current = false;
          setListLoading(false);
          setLoadingMore(false);
        } else if (append && reqId === tabReqIdRef.current) {
          loadingMoreRef.current = false;
        }
      }
    },
    [uid, session, showToast]
  );

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (activeTab !== activeTabRef.current) return;
    loadPosts(activeTab, 1, false);
  }, [activeTab, loadPosts]);

  const handleRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    const reqUid = uidRef.current;
    const curTab = activeTabRef.current;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      await Promise.allSettled([loadProfile(), loadPosts(curTab, 1, false)]);
    } finally {
      if (uidRef.current === reqUid) {
        refreshingRef.current = false;
        if (mountedRef.current) setRefreshing(false);
      }
    }
  }, [loadProfile, loadPosts]);

  const handleToggleFollow = useCallback(async () => {
    if (!session?.bduss) {
      Alert.alert('请先登录', '关注或取消关注需要登录百度贴吧账号。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/login') },
      ]);
      return;
    }
    const targetPortrait = profile?.portrait;
    if (!targetPortrait || followBusyRef.current) return;

    const reqUid = uidRef.current;
    const targetName = displayName;
    const nextFollow = !profile.hasConcerned;

    followBusyRef.current = true;
    setFollowBusy(true);
    try {
      await tiebaApi.toggleFollowUser({
        session,
        portrait: targetPortrait,
        follow: nextFollow,
      });
      if (!mountedRef.current || uidRef.current !== reqUid) return;
      setProfile((prev) =>
        prev && prev.uid === reqUid
          ? {
              ...prev,
              hasConcerned: nextFollow,
              fansNum: Math.max(0, prev.fansNum + (nextFollow ? 1 : -1)),
            }
          : prev
      );
      showToast(nextFollow ? `已关注 ${targetName}` : `已取消关注 ${targetName}`);
    } catch (err) {
      if (mountedRef.current && uidRef.current === reqUid) {
        showToast(err instanceof Error ? err.message : '操作未成功，请稍后重试');
      }
    } finally {
      if (uidRef.current === reqUid) {
        followBusyRef.current = false;
        if (mountedRef.current) setFollowBusy(false);
      }
    }
  }, [session, profile?.portrait, profile?.hasConcerned, displayName, router, showToast]);

  const handleToggleBlock = useCallback(() => {
    if (!displayName) return;
    const username = profile?.username;
    if (isBlocked) {
      Alert.alert('解除拉黑', `确定将「${displayName}」移出黑名单吗？`, [
        { text: '取消', style: 'cancel' },
        {
          text: '解除拉黑',
          onPress: async () => {
            await removeBlockedAuthor(displayName);
            if (username && username !== displayName) {
              await removeBlockedAuthor(username);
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
            if (username && username !== displayName) {
              await addBlockedAuthor(username);
            }
            showToast(`已拉黑「${displayName}」`);
          },
        },
      ]
    );
  }, [displayName, profile?.username, isBlocked, addBlockedAuthor, removeBlockedAuthor, showToast]);

  const handleSelectTab = useCallback((nextTab: UserTab) => {
    if (activeTabRef.current === nextTab) return;
    tabReqIdRef.current += 1;
    loadingMoreRef.current = false;
    activeTabRef.current = nextTab;
    itemsRef.current = [];
    setItems([]);
    setPage(1);
    setHasMore(false);
    setListError(null);
    setLoadingMore(false);
    setActiveTab(nextTab);
  }, []);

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
                    style={[
                      styles.metaChip,
                      {
                        backgroundColor: palette.surfaceAlt,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 3,
                      },
                    ]}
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
                onPress={() => handleSelectTab(t.key)}
                style={[styles.tabItem, active ? { backgroundColor: palette.accent } : null]}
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
      handleToggleFollow,
      handleToggleBlock,
      handleSelectTab,
    ]
  );

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen
        options={{
          title: isMe ? '我的主页' : displayName,
          headerRight: () => (
            <Pressable disabled={refreshing} onPress={handleRefresh} hitSlop={8}>
              <Ionicons
                name="refresh-outline"
                size={20}
                color={refreshing ? palette.textMuted : palette.text}
              />
            </Pressable>
          ),
        }}
      />

      <FlatList
        data={items}
        keyExtractor={getUserPostStableKey}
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
              ) : (
                <View />
              )}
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
                    key={`${getUserPostStableKey(item)}_img_${idx}`}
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
                style={{
                  fontSize: 13,
                  color: palette.textSecondary,
                  textAlign: 'center',
                  lineHeight: 20,
                }}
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
