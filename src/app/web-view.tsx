import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { useApp } from '@/context/AppContext';

export default function InAppWebViewScreen() {
  const { url, title, hint } = useLocalSearchParams<{
    url?: string;
    title?: string;
    hint?: string;
  }>();
  const { palette } = useApp();
  const [loading, setLoading] = useState(true);

  const targetUrl = url ? decodeURIComponent(url) : 'https://tieba.baidu.com';
  const pageTitle = title ? decodeURIComponent(title) : '贴吧网页版';
  const hintText = hint ? decodeURIComponent(hint) : '';

  return (
    <View style={{ flex: 1, backgroundColor: palette.surface }}>
      <Stack.Screen options={{ title: pageTitle }} />

      {hintText ? (
        <View style={[styles.hintBar, { backgroundColor: palette.accentSoft }]}>
          <Ionicons name="clipboard-outline" size={14} color={palette.accent} />
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={{ flex: 1, fontSize: 12, fontWeight: '600', color: palette.accent }}
          >
            {hintText}
          </Text>
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
        <WebView
          source={{ uri: targetUrl }}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          javaScriptEnabled
          domStorageEnabled
          onLoadEnd={() => setLoading(false)}
          style={{ flex: 1 }}
        />
        {loading ? (
          <View pointerEvents="none" style={styles.loaderOverlay}>
            <ActivityIndicator size="large" color={palette.accent} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  loaderOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
