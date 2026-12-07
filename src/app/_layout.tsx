import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { AppProvider, useApp } from '@/context/AppContext';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

function RootNavigator() {
  const { palette, isDark, isHydrated } = useApp();

  useEffect(() => {
    if (isHydrated) {
      SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [isHydrated]);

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
      </Stack>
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
