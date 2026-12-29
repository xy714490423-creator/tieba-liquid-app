import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  LayoutAnimation,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  UIManager,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BUILTIN_WALLPAPERS } from '@/components/GlacierBackdrop';
import { getLocalAppVersionInfo, UpdateModal } from '@/components/UpdateModal';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import {
  clampCardOpacity,
  DEFAULT_CARD_OPACITY,
  getCardShadow,
  MAX_CARD_OPACITY,
  MIN_CARD_OPACITY,
  SOLID_WALLPAPER_PRESETS,
  type WallpaperPresetId,
} from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { useTabBarScroll } from '@/context/TabBarContext';
import { useAiConfig } from '@/services/aiStorage';
import { getBjtDayKey } from '@/services/tiebaHelpers';
import type { UpdateCheckResult } from '@/services/updater';
import type { TiebaSavedThread } from '@/types/tieba';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

function GlassOpacitySlider({
  value,
  onChange,
  onCommit,
}: {
  value: number;
  onChange: (next: number) => void;
  onCommit: (next: number) => void;
}) {
  const { palette } = useApp();
  const trackRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const trackMetricsRef = useRef({ left: 0, width: 1 });
  const latestRef = useRef(value);
  latestRef.current = value;

  const computeFromPageX = useCallback((pageX: number): number => {
    const { left, width } = trackMetricsRef.current;
    const ratio = Math.max(0, Math.min(1, (pageX - left) / Math.max(1, width)));
    return clampCardOpacity(MIN_CARD_OPACITY + ratio * (MAX_CARD_OPACITY - MIN_CARD_OPACITY));
  }, []);

  const syncMetrics = useCallback(() => {
    trackRef.current?.measureInWindow((x, _y, width) => {
      if (width > 0) trackMetricsRef.current = { left: x, width };
    });
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const pageX = e.nativeEvent.pageX;
        trackRef.current?.measureInWindow((x, _y, width) => {
          if (width > 0) trackMetricsRef.current = { left: x, width };
          const next = computeFromPageX(pageX);
          latestRef.current = next;
          onChange(next);
        });
      },
      onPanResponderMove: (e) => {
        const next = computeFromPageX(e.nativeEvent.pageX);
        if (Math.abs(next - latestRef.current) >= 0.01) {
          latestRef.current = next;
          onChange(next);
        }
      },
      onPanResponderRelease: () => onCommit(latestRef.current),
      onPanResponderTerminate: () => onCommit(latestRef.current),
    })
  ).current;

  const pct = Math.max(
    0,
    Math.min(100, ((value - MIN_CARD_OPACITY) / (MAX_CARD_OPACITY - MIN_CARD_OPACITY)) * 100)
  );

  return (
    <View style={styles.sliderRow}>
      <Pressable
        onPress={() => onCommit(clampCardOpacity(value - 0.05))}
        hitSlop={8}
        style={[styles.stepBtn, { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder }]}
      >
        <Ionicons name="remove" size={14} color={palette.textSecondary} />
      </Pressable>
      <View
        ref={trackRef}
        style={styles.sliderTouch}
        onLayout={syncMetrics}
        {...panResponder.panHandlers}
      >
        <View style={[styles.sliderTrack, { backgroundColor: palette.surfaceAlt }]}>
          <View style={[styles.sliderFill, { width: `${pct}%`, backgroundColor: palette.accent }]} />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.sliderThumb,
            { left: `${pct}%`, backgroundColor: palette.accent, borderColor: palette.accentText },
          ]}
        />
      </View>
      <Pressable
        onPress={() => onCommit(clampCardOpacity(value + 0.05))}
        hitSlop={8}
        style={[styles.stepBtn, { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder }]}
      >
        <Ionicons name="add" size={14} color={palette.textSecondary} />
      </Pressable>
    </View>
  );
}

export default function ProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    palette,
    session,
    logout,
    themeMode,
    setThemeMode,
    backgroundPref,
    setBackgroundPref,
    cardOpacity,
    setCardOpacity,
    prevPageLanding,
    setPrevPageLanding,
    autoSignEnabled,
    setAutoSignEnabled,
    signSummary,
    signingAll,
    signProgressText,
    runSignAllBars,
    savedThreads,
    cloudSavedThreads,
    cloudBookmarksLoading,
    refreshCloudBookmarks,
    toggleSavedThread,
    removeLocalSavedThread,
    blockedKeywords,
    blockedBars,
    blockedAuthors,
    isDark,
  } = useApp();

  const [themeExpanded, setThemeExpanded] = useState(false);
  const [savedExpanded, setSavedExpanded] = useState(false);
  const [removingSavedTids, setRemovingSavedTids] = useState<Record<string, boolean>>({});
  const mountedRef = useRef(true);
  const removingSavedTidsRef = useRef<Set<string>>(new Set());
  const { config: aiConfig, runtime: aiRuntime } = useAiConfig();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const signedToday = signSummary?.dayKey === getBjtDayKey();
  const displaySavedThreads = session ? cloudSavedThreads : savedThreads;

  const toggleThemeSection = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setThemeExpanded((v) => !v);
  };

  const cleanupOldCustomWallpaper = useCallback((oldUri?: string | null, keepUri?: string) => {
    if (!oldUri || oldUri === keepUri) return;
    if (!oldUri.includes('tieba_custom_wall_')) return;
    try {
      const oldFile = new File(oldUri);
      if (oldFile.exists) oldFile.delete();
    } catch {
      // ignore cleanup failures
    }
  }, []);

  const handleSelectPresetWallpaper = useCallback(
    async (id: WallpaperPresetId) => {
      const prevCustomUri = backgroundPref.kind === 'custom' ? backgroundPref.uri : null;
      await setBackgroundPref({ kind: 'preset', id });
      cleanupOldCustomWallpaper(prevCustomUri);
    },
    [backgroundPref, cleanupOldCustomWallpaper, setBackgroundPref]
  );

  const handlePickCustomWallpaper = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!mountedRef.current) return;
      if (!perm.granted) {
        Alert.alert('需要相册权限', '请授予相册访问权限以选择自定义壁纸。');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });
      if (!mountedRef.current || res.canceled || !res.assets?.[0]?.uri) return;
      const prevCustomUri = backgroundPref.kind === 'custom' ? backgroundPref.uri : null;
      const srcUri = res.assets[0].uri;
      const ext = srcUri.toLowerCase().includes('.png') ? 'png' : 'jpg';
      const destFile = new File(Paths.document, `tieba_custom_wall_${Date.now()}.${ext}`);
      const srcFile = new File(srcUri);
      srcFile.copy(destFile);
      await setBackgroundPref({ kind: 'custom', uri: destFile.uri });
      cleanupOldCustomWallpaper(prevCustomUri, destFile.uri);
    } catch (err) {
      if (mountedRef.current) {
        Alert.alert('设置壁纸失败', err instanceof Error ? err.message : '请重试');
      }
    }
  };

  const handleRemoveSavedThread = useCallback(
    async (item: TiebaSavedThread) => {
      if (removingSavedTidsRef.current.has(item.tid)) return;
      removingSavedTidsRef.current.add(item.tid);
      setRemovingSavedTids((prev) => ({ ...prev, [item.tid]: true }));
      try {
        const res = await toggleSavedThread(item);
        if (mountedRef.current && res?.error) {
          Alert.alert('收藏操作提示', res.error);
        }
      } catch (err) {
        if (mountedRef.current) {
          Alert.alert('操作失败', err instanceof Error ? err.message : '删除收藏失败，请重试');
        }
      } finally {
        removingSavedTidsRef.current.delete(item.tid);
        if (mountedRef.current) {
          setRemovingSavedTids((prev) => {
            const next = { ...prev };
            delete next[item.tid];
            return next;
          });
        }
      }
    },
    [toggleSavedThread]
  );

  const handleRemoveLocalSavedThread = useCallback(
    async (tid: string) => {
      const key = `local:${tid}`;
      if (removingSavedTidsRef.current.has(key)) return;
      removingSavedTidsRef.current.add(key);
      setRemovingSavedTids((prev) => ({ ...prev, [key]: true }));
      try {
        await removeLocalSavedThread(tid);
      } catch (err) {
        if (mountedRef.current) {
          Alert.alert('操作失败', err instanceof Error ? err.message : '移除本地暂存失败，请重试');
        }
      } finally {
        removingSavedTidsRef.current.delete(key);
        if (mountedRef.current) {
          setRemovingSavedTids((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }
      }
    },
    [removeLocalSavedThread]
  );

  const currentWallpaperLabel =
    backgroundPref.kind === 'custom'
      ? '自定义相册图'
      : BUILTIN_WALLPAPERS.find((w) => w.id === backgroundPref.id)?.label ||
        SOLID_WALLPAPER_PRESETS.find((s) => s.id === backgroundPref.id)?.label ||
        '海风晴蓝';

  const [updateModalVisible, setUpdateModalVisible] = useState(false);
  const [latestUpdateInfo, setLatestUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const localVersionInfo = getLocalAppVersionInfo();
  const { onScroll: handleTabBarScroll } = useTabBarScroll();

  return (
    <ScrollView
      contentContainerStyle={[styles.scrollContent, { paddingBottom: 100 + insets.bottom }]}
      showsVerticalScrollIndicator={false}
      onScroll={handleTabBarScroll}
      scrollEventThrottle={16}
    >
      {/* Account Card */}
      <View
        style={[
          styles.card,
          getCardShadow(palette, 'sm'),
          { backgroundColor: palette.card, borderColor: palette.glassBorder },
        ]}
      >
        <View style={styles.accountRow}>
          <Pressable
            disabled={!session?.uid}
            onPress={() => {
              if (session?.uid) {
                router.push({
                  pathname: '/user/[uid]',
                  params: {
                    uid: String(session.uid),
                    name: session.username || '我的主页',
                    avatar: session.avatar || '',
                  },
                });
              }
            }}
            style={({ pressed }) => [
              {
                flex: 1,
                minWidth: 0,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            {session?.avatar ? (
              <ExpoImage source={{ uri: session.avatar }} style={styles.avatar} contentFit="cover" />
            ) : (
              <View style={[styles.avatarFallback, { backgroundColor: palette.accentSoft }]}>
                <Ionicons name="snow" size={26} color={palette.accent} />
              </View>
            )}
            <View style={styles.accountInfo}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[styles.accountName, { color: palette.text }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {session ? session.username || '已登录百度账号' : '未登录百度贴吧'}
                </Text>
                {session?.uid ? (
                  <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
                ) : null}
              </View>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={[styles.accountSub, { color: palette.textMuted }]}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {session
                  ? `纯净看帖模式 · UID ${session.uid || '已验证'}`
                  : '登录可同步关注的吧、全吧自动签到与回复提醒'}
              </Text>
            </View>
          </Pressable>

          {session ? (
            <Pressable
              onPress={() =>
                Alert.alert('退出登录', '确定清除本地保存的百度贴吧登录状态吗？', [
                  { text: '取消', style: 'cancel' },
                  { text: '退出', style: 'destructive', onPress: () => logout() },
                ])
              }
              style={[styles.outlineBtn, { borderColor: palette.glassBorder }]}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: palette.textSecondary }}>退出</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => router.push('/login')}
              style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.accentText }}>登录</Text>
            </Pressable>
          )}
        </View>

        {/* Auto Sign-in Row */}
        <View style={[styles.dividerRow, { borderTopColor: palette.divider }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.rowTitle, { color: palette.text }]}>
              打开 App 自动全吧签到
            </Text>
            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.rowSub, { color: palette.textMuted }]}>
              {signedToday && signSummary
                ? `今日已完成（新签 ${signSummary.signed} / 已签 ${signSummary.alreadySigned}${signSummary.stoppedReason ? ' · 已触发保护中止' : ''}）`
                : '本机拟人随机延时（0.9–1.6秒）+ 自动跳过已签 + 风控熔断'}
            </Text>
          </View>
          <Switch
            value={autoSignEnabled}
            onValueChange={setAutoSignEnabled}
            trackColor={{ false: palette.surfaceAlt, true: palette.accentSoft }}
            thumbColor={autoSignEnabled ? palette.accent : palette.textMuted}
          />
        </View>

        {session ? (
          <Pressable
            onPress={async () => {
              const s = await runSignAllBars(false);
              if (!mountedRef.current) return;
              if (s) {
                const detailLine = s.stoppedReason
                  ? `\n\n保护提示：${s.stoppedReason}`
                  : '';
                Alert.alert(
                  '全吧安全签到完成',
                  `新签到 ${s.signed} 个，今日已签 ${s.alreadySigned} 个${s.skippedAlready ? `（自动跳过 ${s.skippedAlready} 个已签贴吧）` : ''}。${detailLine}`
                );
              }
            }}
            disabled={signingAll}
            style={[
              styles.signWideBtn,
              { backgroundColor: signedToday ? palette.surfaceAlt : palette.accentSoft },
            ]}
          >
            {signingAll ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : (
              <Ionicons name="checkmark-circle-outline" size={16} color={palette.accent} />
            )}
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[styles.signWideText, { color: palette.accent }]}
            >
              {signingAll
                ? signProgressText || '正在拟人安全签到…'
                : signedToday
                  ? '重新检查并补签关注贴吧'
                  : '立即一键安全签到'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Default-Collapsed Ice-Blue Liquid Glass Theme & Wallpaper Studio */}
      <View
        style={[
          styles.card,
          getCardShadow(palette, 'sm'),
          { backgroundColor: palette.card, borderColor: palette.glassBorder },
        ]}
      >
        <Pressable onPress={toggleThemeSection} style={styles.collapseHeader}>
          <View style={styles.collapseLeft}>
            <View style={[styles.iconBadge, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="color-palette-outline" size={18} color={palette.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                主题模式与护眼壁纸
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.rowSub, { color: palette.textMuted }]} numberOfLines={1}>
                {currentWallpaperLabel} · 不透明度 {Math.round(cardOpacity * 100)}%
              </Text>
            </View>
          </View>
          <View style={[styles.expandBadge, { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder }]}>
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.textSecondary }}>
              {themeExpanded ? '收起' : '展开'}
            </Text>
            <Ionicons
              name={themeExpanded ? 'chevron-up' : 'chevron-down'}
              size={14}
              color={palette.textSecondary}
            />
          </View>
        </Pressable>

        {themeExpanded ? (
          <View style={styles.expandedBody}>
            <View style={styles.themeRow}>
              {(
                [
                  { id: 'system', label: '跟随系统', icon: 'phone-portrait-outline' },
                  { id: 'light', label: '浅色冰蓝', icon: 'snow-outline' },
                  { id: 'dark', label: '深海夜间', icon: 'moon-outline' },
                  { id: 'warm-light', label: '暖阳护眼', icon: 'sunny-outline' },
                  { id: 'warm-dark', label: '琥珀夜读', icon: 'flame-outline' },
                ] as const
              ).map((m) => {
                const active = themeMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => setThemeMode(m.id)}
                    style={[
                      styles.themeChip,
                      {
                        backgroundColor: active ? palette.accent : palette.surfaceAlt,
                        borderColor: active ? palette.accent : palette.glassBorder,
                      },
                    ]}
                  >
                    <Ionicons
                      name={m.icon}
                      size={14}
                      color={active ? palette.accentText : palette.textSecondary}
                    />
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[
                        styles.themeChipText,
                        { color: active ? palette.accentText : palette.textSecondary },
                      ]}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.subHeaderRow}>
              <Text style={[styles.subLabel, { color: palette.textSecondary }]}>猫娘立绘 & 自定义壁纸</Text>
              <Pressable
                onPress={handlePickCustomWallpaper}
                style={[styles.uploadBtn, { borderColor: palette.accent, backgroundColor: palette.accentSoft }]}
              >
                <Ionicons name="image-outline" size={13} color={palette.accent} />
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accent }}>相册上传</Text>
              </Pressable>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.wallStrip}>
              {BUILTIN_WALLPAPERS.map((wp) => {
                const selected = backgroundPref.kind === 'preset' && backgroundPref.id === wp.id;
                return (
                  <Pressable
                    key={wp.id}
                    onPress={() => handleSelectPresetWallpaper(wp.id)}
                    style={styles.wallItem}
                  >
                    <View
                      style={[
                        styles.wallThumbWrap,
                        {
                          borderColor: selected ? palette.accent : palette.glassBorder,
                          borderWidth: selected ? 2.5 : 1,
                        },
                      ]}
                    >
                      <ExpoImage source={wp.source} style={styles.wallThumb} contentFit="cover" />
                      {selected ? (
                        <View style={[styles.checkDot, { backgroundColor: palette.accent }]}>
                          <Ionicons name="checkmark" size={11} color={palette.accentText} />
                        </View>
                      ) : null}
                    </View>
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[
                        styles.wallLabel,
                        { color: selected ? palette.accent : palette.textSecondary, fontWeight: selected ? '700' : '400' },
                      ]}
                      numberOfLines={1}
                    >
                      {wp.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={[styles.subLabel, { color: palette.textSecondary }]}>纯色护眼底图</Text>
            <View style={styles.solidRow}>
              {SOLID_WALLPAPER_PRESETS.map((solid) => {
                const selected = backgroundPref.kind === 'preset' && backgroundPref.id === solid.id;
                return (
                  <Pressable
                    key={solid.id}
                    onPress={() => handleSelectPresetWallpaper(solid.id)}
                    style={[
                      styles.solidChip,
                      {
                        backgroundColor: palette.surfaceAlt,
                        borderColor: selected ? palette.accent : palette.glassBorder,
                        borderWidth: selected ? 1.8 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.swatch,
                        { backgroundColor: isDark ? solid.darkColor : solid.lightColor, borderColor: palette.border },
                      ]}
                    />
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[
                        styles.solidLabel,
                        { color: selected ? palette.accent : palette.textSecondary, fontWeight: selected ? '700' : '400' },
                      ]}
                    >
                      {solid.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.opacityBox, { borderTopColor: palette.divider }]}>
              <View style={styles.subHeaderRow}>
                <Text style={[styles.subLabel, { color: palette.textSecondary }]}>玻璃卡片不透明度</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: palette.accent }}>
                    {Math.round(cardOpacity * 100)}%
                  </Text>
                  <Pressable onPress={() => setCardOpacity(DEFAULT_CARD_OPACITY, true)}>
                    <Text style={{ fontSize: 11.5, color: palette.textMuted, textDecorationLine: 'underline' }}>
                      重置
                    </Text>
                  </Pressable>
                </View>
              </View>
              <GlassOpacitySlider
                value={cardOpacity}
                onChange={(v) => setCardOpacity(v, false)}
                onCommit={(v) => setCardOpacity(v, true)}
              />
            </View>
          </View>
        ) : null}
      </View>

      {/* Cloud + Local Bookmarks Card */}
      <View
        style={[
          styles.card,
          getCardShadow(palette, 'sm'),
          { backgroundColor: palette.card, borderColor: palette.glassBorder },
        ]}
      >
        <Pressable
          onPress={() => {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setSavedExpanded((v) => !v);
            if (!savedExpanded && session) {
              refreshCloudBookmarks().catch(() => undefined);
            }
          }}
          style={styles.collapseHeader}
        >
          <View style={styles.collapseLeft}>
            <View style={[styles.iconBadge, { backgroundColor: palette.goldSoft }]}>
              <Ionicons
                name={session ? 'cloud-done-outline' : 'bookmark-outline'}
                size={18}
                color={palette.gold}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                {session
                  ? `贴吧云端收藏 (${cloudSavedThreads.length})`
                  : `本地收藏的好帖 (${savedThreads.length})`}
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.rowSub, { color: palette.textMuted }]}>
                {session
                  ? '已同步百度贴吧官方账号收藏，看帖页点书签双向同步'
                  : '未登录时保存在本机，登录百度账号后自动同步云端收藏'}
              </Text>
            </View>
          </View>
          <Ionicons
            name={savedExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={palette.textMuted}
          />
        </Pressable>

        {savedExpanded ? (
          <View style={{ gap: 8, marginTop: 6 }}>
            {session ? (
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
                <Pressable
                  disabled={cloudBookmarksLoading}
                  onPress={() => refreshCloudBookmarks()}
                  style={[styles.uploadBtn, { borderColor: palette.accent, backgroundColor: palette.accentSoft }]}
                >
                  {cloudBookmarksLoading ? (
                    <ActivityIndicator size="small" color={palette.accent} />
                  ) : (
                    <Ionicons name="refresh-outline" size={13} color={palette.accent} />
                  )}
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accent }}>
                    同步云端
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {displaySavedThreads.length === 0 ? (
              <Text style={{ color: palette.textMuted, fontSize: 12.5, textAlign: 'center', paddingVertical: 8 }}>
                {cloudBookmarksLoading ? '正在同步云端收藏…' : '还没有收藏帖子'}
              </Text>
            ) : (
              displaySavedThreads.map((s) => (
                <Pressable
                  key={s.tid}
                  onPress={() =>
                    router.push({
                      pathname: '/thread/[tid]',
                      params: { tid: s.tid, title: s.title, kw: s.forumName },
                    })
                  }
                  style={[styles.savedRow, { backgroundColor: palette.surfaceAlt }]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={{ color: palette.text, fontSize: 13.5, fontWeight: '500', flex: 1 }}
                        numberOfLines={2}
                      >
                        {s.title}
                      </Text>
                      {s.hasNewReply ? (
                        <View style={{ backgroundColor: palette.badgeTopSoft, paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 6 }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: palette.badgeTop }}>
                            有更新
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={{ color: palette.textMuted, fontSize: 11 }}>
                      {s.forumName}吧 · {s.authorName}
                      {s.isCloud ? ' · 云端' : ' · 本地'}
                    </Text>
                  </View>
                  <Pressable
                    disabled={Boolean(removingSavedTids[s.tid])}
                    onPress={(e) => {
                      e.stopPropagation();
                      handleRemoveSavedThread(s);
                    }}
                    hitSlop={8}
                  >
                    {removingSavedTids[s.tid] ? (
                      <ActivityIndicator size="small" color={palette.danger} />
                    ) : (
                      <Ionicons name="trash-outline" size={16} color={palette.danger} />
                    )}
                  </Pressable>
                </Pressable>
              ))
            )}

            {session && savedThreads.length > 0 ? (
              <View style={{ marginTop: 6, gap: 6 }}>
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.textMuted }}>
                  游客期本地暂存 ({savedThreads.length})
                </Text>
                {savedThreads.map((s) => (
                  <Pressable
                    key={`local_${s.tid}`}
                    onPress={() =>
                      router.push({
                        pathname: '/thread/[tid]',
                        params: { tid: s.tid, title: s.title, kw: s.forumName },
                      })
                    }
                    style={[styles.savedRow, { backgroundColor: palette.surfaceAlt }]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={{ color: palette.text, fontSize: 13 }} numberOfLines={1}>
                        {s.title}
                      </Text>
                      <Text style={{ color: palette.textMuted, fontSize: 11 }}>
                        {s.forumName}吧 · 本地保存
                      </Text>
                    </View>
                    <Pressable
                      disabled={Boolean(removingSavedTids[`local:${s.tid}`])}
                      onPress={(e) => {
                        e.stopPropagation();
                        handleRemoveLocalSavedThread(s.tid);
                      }}
                      hitSlop={8}
                    >
                      {removingSavedTids[`local:${s.tid}`] ? (
                        <ActivityIndicator size="small" color={palette.danger} />
                      ) : (
                        <Ionicons name="trash-outline" size={16} color={palette.danger} />
                      )}
                    </Pressable>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* Reading Gesture Preference Card */}
      <View
        style={[
          styles.card,
          getCardShadow(palette, 'sm'),
          { backgroundColor: palette.card, borderColor: palette.glassBorder },
        ]}
      >
        <View style={styles.collapseHeader}>
          <View style={styles.collapseLeft}>
            <View style={[styles.iconBadge, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="swap-vertical-outline" size={18} color={palette.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                下拉回上一页落点
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.rowSub, { color: palette.textMuted }]}>
                第 2 页及以上触顶下拉翻回上一页时的默认位置；最末页触底上拉可刷新最新回复
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.landingRow}>
          {(
            [
              { key: 'bottom', label: '上一页底部（连贯阅读）' },
              { key: 'top', label: '上一页顶部（从头浏览）' },
            ] as const
          ).map((opt) => {
            const active = prevPageLanding === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => setPrevPageLanding(opt.key).catch(() => undefined)}
                style={[
                  styles.landingChip,
                  {
                    backgroundColor: active ? palette.accent : palette.surfaceAlt,
                    borderColor: active ? palette.accent : palette.glassBorder,
                  },
                ]}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{
                    fontSize: 12.5,
                    fontWeight: '700',
                    textAlign: 'center',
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

      {/* Universal Multi-Provider AI Assistant Settings Card */}
      <Pressable
        onPress={() => router.push('/ai-settings' as any)}
        style={[
          styles.card,
          getCardShadow(palette, 'sm'),
          { backgroundColor: palette.card, borderColor: palette.glassBorder },
        ]}
      >
        <View style={styles.collapseHeader}>
          <View style={styles.collapseLeft}>
            <View style={[styles.iconBadge, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="sparkles-outline" size={18} color={palette.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                AI 助手设置
              </Text>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={1}
                style={[styles.rowSub, { color: palette.textMuted }]}
              >
                {!aiConfig.enabled
                  ? '已关闭 · 点击重新启用'
                  : aiRuntime.isConfigured
                    ? `已就绪 · ${aiRuntime.shortLabel}`
                    : '支持谷歌 / 火山方舟 / DeepSeek / OpenAI 自定义端口'}
              </Text>
            </View>
          </View>
          <View style={[styles.expandBadge, { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder }]}>
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: '700',
                color: aiConfig.enabled && aiRuntime.isConfigured ? palette.accent : palette.textSecondary,
              }}
            >
              {aiConfig.enabled && aiRuntime.isConfigured ? '已开启' : '配置'}
            </Text>
            <Ionicons name="chevron-forward" size={14} color={palette.textSecondary} />
          </View>
        </View>
      </Pressable>

      {/* Keyword Filter — Navigates to Dedicated Full-Screen /keywords Manager */}
      <Pressable
        onPress={() => router.push('/keywords')}
        style={[
          styles.card,
          getCardShadow(palette, 'sm'),
          { backgroundColor: palette.card, borderColor: palette.glassBorder },
        ]}
      >
        <View style={styles.collapseHeader}>
          <View style={styles.collapseLeft}>
            <View style={[styles.iconBadge, { backgroundColor: palette.cyanSoft }]}>
              <Ionicons name="shield-checkmark-outline" size={18} color={palette.cyan} />
            </View>
            <View style={{ flex: 1 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                纯净屏蔽管理 ({blockedKeywords.length + blockedBars.length + blockedAuthors.length})
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.rowSub, { color: palette.textMuted }]}>
                关键词 {blockedKeywords.length} · 已屏蔽贴吧 {blockedBars.length} · 作者 {blockedAuthors.length}
              </Text>
            </View>
          </View>
          <View style={[styles.expandBadge, { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder }]}>
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.textSecondary }}>
              管理
            </Text>
            <Ionicons name="chevron-forward" size={14} color={palette.textSecondary} />
          </View>
        </View>

        {blockedKeywords.length > 0 ? (
          <View style={styles.kwWrap}>
            {blockedKeywords.slice(0, 6).map((kw) => (
              <View
                key={kw}
                style={[styles.kwTag, { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder }]}
              >
                <Text style={{ fontSize: 12, color: palette.textSecondary }}>{kw}</Text>
              </View>
            ))}
            {blockedKeywords.length > 6 ? (
              <Text style={{ fontSize: 12, color: palette.textMuted, alignSelf: 'center' }}>
                +{blockedKeywords.length - 6}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Pressable>

      {/* In-App China-Accelerated Online Updater Card */}
      <Pressable
        onPress={() => setUpdateModalVisible(true)}
        style={[
          styles.card,
          getCardShadow(palette, 'sm'),
          { backgroundColor: palette.card, borderColor: palette.glassBorder },
        ]}
      >
        <View style={styles.collapseHeader}>
          <View style={styles.collapseLeft}>
            <View style={[styles.iconBadge, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="cloud-download-outline" size={18} color={palette.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sectionTitle, { color: palette.text }]}>
                  检查应用更新
                </Text>
                {latestUpdateInfo?.hasUpdate ? (
                  <View style={{ backgroundColor: palette.accent, paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 6 }}>
                    <Text style={{ fontSize: 10, fontWeight: '800', color: palette.accentText }}>
                      NEW
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.rowSub, { color: palette.textMuted }]}>
                {latestUpdateInfo?.hasUpdate
                  ? `发现新版本 v${latestUpdateInfo.latest.version} · 点击国内加速原位升级`
                  : `当前版本 v${localVersionInfo.version} · 支持国内多线路在线更新`}
              </Text>
            </View>
          </View>
          <View style={[styles.expandBadge, { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder }]}>
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.textSecondary }}>
              检查
            </Text>
            <Ionicons name="chevron-forward" size={14} color={palette.textSecondary} />
          </View>
        </View>
      </Pressable>

      {/* About Footer */}
      <View style={styles.footerInfo}>
        <Text style={{ fontSize: 12, color: palette.textMuted }}>
          百度贴吧纯净版 · Liquid Glass v{localVersionInfo.version}（护眼双色系 & 纯图文无短视频）
        </Text>
      </View>

      <UpdateModal
        visible={updateModalVisible}
        onClose={() => setUpdateModalVisible(false)}
        onChecked={(res) => setLatestUpdateInfo(res)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    padding: 12,
    paddingBottom: 100,
    gap: 12,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 15,
    gap: 12,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  avatarFallback: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  accountName: {
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
    maxWidth: '100%',
  },
  accountSub: {
    fontSize: 12,
  },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
  },
  outlineBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  rowSub: {
    fontSize: 11.5,
  },
  signWideBtn: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
  },
  signWideText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  collapseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  collapseLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  expandBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  expandedBody: {
    gap: 12,
    paddingTop: 4,
  },
  themeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  themeChip: {
    minWidth: '30%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  themeChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  subHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  subLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  uploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  wallStrip: {
    gap: 10,
    paddingVertical: 2,
  },
  wallItem: {
    width: 68,
    alignItems: 'center',
    gap: 4,
  },
  wallThumbWrap: {
    width: 64,
    height: 98,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  wallThumb: {
    width: '100%',
    height: '100%',
  },
  checkDot: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wallLabel: {
    width: '100%',
    textAlign: 'center',
    fontSize: 11,
  },
  solidRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  solidChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
  },
  swatch: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
  },
  solidLabel: {
    fontSize: 12,
    paddingRight: 2,
  },
  opacityBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 8,
  },
  sliderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sliderTouch: {
    flex: 1,
    height: 32,
    justifyContent: 'center',
    position: 'relative',
  },
  sliderTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  sliderFill: {
    height: '100%',
    borderRadius: 3,
  },
  sliderThumb: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2.5,
    marginLeft: -10,
    top: 6,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
  },
  kwInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  kwInput: {
    flex: 1,
    height: 38,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13,
  },
  kwWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  kwTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  footerInfo: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  landingRow: {
    flexDirection: 'row',
    gap: 8,
  },
  landingChip: {
    flex: 1,
    minHeight: 36,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
});
