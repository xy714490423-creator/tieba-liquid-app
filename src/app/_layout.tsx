import { Ionicons } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { AppProvider, useApp } from '@/context/AppContext';
import {
  markAndCheckDuplicateTiebaRoute,
  resolveIncomingTiebaTarget,
  sanitizeExternalDeepLinkRoute,
} from '@/services/deepLinkState';
import type { TiebaInternalLink } from '@/services/tiebaHelpers';
import {
  clearPendingIncomingShareNative,
  consumeIncomingShareNative,
  getClipboardTextNative,
  getLastSelfCopiedText,
  subscribeIncomingShare,
} from '../../modules/tieba-cookie-bridge';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

interface ClipboardBannerPrompt {
  rawKey: string;
  label: string;
  route: string;
}

function formatShareBannerLabel(target: TiebaInternalLink): string {
  if (target.kind === 'thread') return `检测到分享的贴吧帖子 (#${target.tid})`;
  if (target.kind === 'bar') return `检测到分享的贴吧「${target.kw}吧」`;
  return `检测到分享的热议「${target.topicName}」`;
}

function RootNavigator() {
  const { palette, isDark, isHydrated } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [clipPrompt, setClipPrompt] = useState<ClipboardBannerPrompt | null>(null);
  const dismissedClipboardSetRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const inspectingClipboardRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const openInternalRoute = useCallback(
    (route: string) => {
      if (!mountedRef.current) return;
      const safeRoute = sanitizeExternalDeepLinkRoute(route);
      if (!safeRoute) return;
      if (markAndCheckDuplicateTiebaRoute(safeRoute)) return;
      router.push(safeRoute as any);
    },
    [router]
  );

  const handleIncomingShareText = useCallback(
    async (payload: string) => {
      const trimmed = payload.trim();
      if (!trimmed) return;
      const resolved = await resolveIncomingTiebaTarget(trimmed);
      if (!mountedRef.current || !resolved) return;
      dismissedClipboardSetRef.current.add(trimmed);
      dismissedClipboardSetRef.current.add(resolved.route);
      setClipPrompt(null);
      openInternalRoute(resolved.route);
    },
    [openInternalRoute]
  );

  const inspectClipboardForShareLink = useCallback(async () => {
    if (inspectingClipboardRef.current) {
      return inspectingClipboardRef.current;
    }

    const task = (async () => {
      const clip = (await getClipboardTextNative()).trim();
      if (!mountedRef.current) return;
      if (!clip || clip.length < 10) return;
      if (clip === getLastSelfCopiedText()) return;
      if (dismissedClipboardSetRef.current.has(clip)) return;

      const resolved = await resolveIncomingTiebaTarget(clip);
      if (!mountedRef.current || !resolved) return;
      const safeRoute = sanitizeExternalDeepLinkRoute(resolved.route);
      if (!safeRoute) return;
      if (
        dismissedClipboardSetRef.current.has(clip) ||
        dismissedClipboardSetRef.current.has(safeRoute)
      ) {
        return;
      }

      setClipPrompt((prev) => {
        if (prev?.route === safeRoute && prev.rawKey === clip) return prev;
        return {
          rawKey: clip,
          label: formatShareBannerLabel(resolved.target),
          route: safeRoute,
        };
      });
    })();

    inspectingClipboardRef.current = task;
    try {
      await task;
    } finally {
      if (inspectingClipboardRef.current === task) {
        inspectingClipboardRef.current = null;
      }
    }
  }, []);

  useEffect(() => {
    if (isHydrated) {
      SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;

    let mounted = true;
    consumeIncomingShareNative()
      .then((initial) => {
        if (!mounted || !mountedRef.current) return;
        if (initial) {
          return handleIncomingShareText(initial);
        }
        return inspectClipboardForShareLink();
      })
      .catch(() => undefined);

    const unsubShare = subscribeIncomingShare((payload) => {
      if (!mounted || !mountedRef.current || !payload) return;
      // Clear pending native share immediately after consuming event to prevent duplicate jumps on foreground resume
      clearPendingIncomingShareNative().catch(() => undefined);
      handleIncomingShareText(payload).catch(() => undefined);
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && mounted && mountedRef.current) {
        consumeIncomingShareNative()
          .then((pending) => {
            if (!mounted || !mountedRef.current) return;
            if (pending) {
              return handleIncomingShareText(pending);
            }
            return inspectClipboardForShareLink();
          })
          .catch(() => undefined);
      }
    });

    return () => {
      mounted = false;
      unsubShare();
      appStateSub.remove();
    };
  }, [handleIncomingShareText, inspectClipboardForShareLink, isHydrated]);

  return (
    <View style={{ flex: 1 }}>
      <GlacierBackdrop />
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          animation: 'slide_from_right',
          headerStyle: { backgroundColor: palette.surface },
          headerTintColor: palette.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: 'transparent' },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="bar/[kw]" options={{ title: '贴吧' }} />
        <Stack.Screen name="thread/[tid]" options={{ title: '帖子详情' }} />
        <Stack.Screen name="user/[uid]" options={{ title: '用户主页' }} />
        <Stack.Screen name="topic/[id]" options={{ title: '贴吧热议' }} />
        <Stack.Screen name="compose" options={{ title: '发表内容' }} />
        <Stack.Screen name="keywords" options={{ title: '纯净关键词屏蔽' }} />
        <Stack.Screen name="web-view" options={{ title: '贴吧网页版' }} />
        <Stack.Screen name="login" options={{ title: '登录百度贴吧账号' }} />
        <Stack.Screen name="ai-settings" options={{ title: 'AI 助手设置' }} />
      </Stack>

      {clipPrompt ? (
        <View
          style={[
            styles.clipBannerHost,
            { top: Math.max(12, insets.top + 8) },
          ]}
        >
          <View
            style={[
              styles.clipBannerCard,
              {
                backgroundColor: palette.modalBg,
                borderColor: palette.accent,
              },
            ]}
          >
            <Ionicons name="link-outline" size={18} color={palette.accent} />
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              numberOfLines={1}
              style={[styles.clipBannerText, { color: palette.text }]}
            >
              {clipPrompt.label}
            </Text>
            <Pressable
              onPress={() => {
                dismissedClipboardSetRef.current.add(clipPrompt.rawKey);
                dismissedClipboardSetRef.current.add(clipPrompt.route);
                const targetRoute = clipPrompt.route;
                setClipPrompt(null);
                openInternalRoute(targetRoute);
              }}
              style={[styles.clipOpenBtn, { backgroundColor: palette.accent }]}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={[styles.clipOpenText, { color: palette.accentText }]}
              >
                立即打开
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                dismissedClipboardSetRef.current.add(clipPrompt.rawKey);
                dismissedClipboardSetRef.current.add(clipPrompt.route);
                setClipPrompt(null);
              }}
              hitSlop={10}
              style={styles.clipDismissBtn}
            >
              <Ionicons name="close" size={18} color={palette.textMuted} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppProvider>
          <RootNavigator />
        </AppProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  clipBannerHost: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 99,
  },
  clipBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 6,
  },
  clipBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
  },
  clipOpenBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
  },
  clipOpenText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  clipDismissBtn: {
    padding: 3,
  },
});
