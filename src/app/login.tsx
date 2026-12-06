import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { tiebaApi } from '@/services/tiebaApi';
import { parseBaiduCookie } from '@/services/tiebaHelpers';
import {
  getNativeCookies,
  setNativeCookie,
} from '../../modules/tieba-cookie-bridge';

const COOKIE_SNIFFER_JS = `
  (function() {
    function sendCookies() {
      try {
        var c = document.cookie || '';
        if (c.indexOf('BDUSS=') !== -1) {
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'cookie', cookie: c }));
        }
      } catch (e) {}
    }
    sendCookies();
    setInterval(sendCookies, 1500);
  })();
  true;
`;

const BAIDU_COOKIE_URLS = [
  'https://tieba.baidu.com',
  'https://baidu.com',
  'https://wappass.baidu.com',
];

export default function LoginScreen() {
  const router = useRouter();
  const { palette, setSession } = useApp();
  const [mode, setMode] = useState<'webview' | 'manual'>('webview');
  const [cookieInput, setCookieInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [extractingNative, setExtractingNative] = useState(false);
  const handledRef = useRef(false);
  const verifyingRef = useRef(false);

  const finalizeLogin = useCallback(
    async (bduss: string, stoken?: string, syncBackToWebView = false) => {
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      setVerifying(true);
      try {
        const verified = await tiebaApi.verifyLogin(bduss, stoken);
        if (syncBackToWebView) {
          await setNativeCookie(
            'https://baidu.com',
            `BDUSS=${bduss}; Domain=.baidu.com; Path=/`
          ).catch(() => undefined);
          if (stoken) {
            await setNativeCookie(
              'https://tieba.baidu.com',
              `STOKEN=${stoken}; Domain=.tieba.baidu.com; Path=/`
            ).catch(() => undefined);
          }
        }
        await setSession(verified);
        Alert.alert('登录成功', `欢迎回来，${verified.username || '贴吧吧友'}！`, [
          { text: '开始逛吧', onPress: () => router.back() },
        ]);
      } catch (err) {
        handledRef.current = false;
        Alert.alert(
          '登录校验失败',
          err instanceof Error ? err.message : '请检查 BDUSS 是否有效'
        );
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    },
    [router, setSession]
  );

  const probeNativeCookies = useCallback(
    async (showMissAlert = false) => {
      if (handledRef.current || verifyingRef.current) return false;
      try {
        const rawList = await Promise.all(
          BAIDU_COOKIE_URLS.map((u) => getNativeCookies(u))
        );
        const combined = rawList.filter(Boolean).join('; ');
        const parsed = parseBaiduCookie(combined);
        if (parsed?.bduss) {
          handledRef.current = true;
          await finalizeLogin(parsed.bduss, parsed.stoken, false);
          return true;
        }
        if (showMissAlert) {
          Alert.alert(
            '尚未检测到登录态',
            '请先在下方百度官方页面完成登录并等待页面跳转进贴吧，然后再点「立即提取」。'
          );
        }
      } catch {
        if (showMissAlert) {
          Alert.alert('读取失败', '暂时无法读取网页凭证，请重试或切到右侧手动导入。');
        }
      }
      return false;
    },
    [finalizeLogin]
  );

  // Continuously check Android native WebView CookieManager (reads HttpOnly BDUSS & STOKEN!)
  useEffect(() => {
    if (mode !== 'webview') return;
    const timer = setInterval(() => {
      if (!handledRef.current && !verifyingRef.current) {
        probeNativeCookies(false).catch(() => undefined);
      }
    }, 1400);
    return () => clearInterval(timer);
  }, [mode, probeNativeCookies]);

  const handleWebMessage = (event: WebViewMessageEvent) => {
    if (handledRef.current) return;
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg?.type === 'cookie' && typeof msg.cookie === 'string') {
        const parsed = parseBaiduCookie(msg.cookie);
        if (parsed?.bduss) {
          handledRef.current = true;
          finalizeLogin(parsed.bduss, parsed.stoken, false);
        }
      }
    } catch {
      // ignore non-JSON messages
    }
  };

  const handleNavChange = (nav: WebViewNavigation) => {
    if (handledRef.current || verifyingRef.current) return;
    if (
      nav.url &&
      (nav.url.includes('tieba.baidu.com') ||
        nav.url.includes('m.baidu.com') ||
        nav.url.includes('passport.baidu.com'))
    ) {
      probeNativeCookies(false).catch(() => undefined);
    }
  };

  const handleManualExtractPress = async () => {
    setExtractingNative(true);
    try {
      await probeNativeCookies(true);
    } finally {
      setExtractingNative(false);
    }
  };

  const handleManualSubmit = () => {
    const parsed = parseBaiduCookie(cookieInput);
    if (!parsed?.bduss) {
      Alert.alert(
        '格式未识别',
        '请粘贴包含 BDUSS=... 的完整 Cookie，或直接粘贴纯 BDUSS 字符串。'
      );
      return;
    }
    finalizeLogin(parsed.bduss, parsed.stoken, true);
  };

  return (
    <View style={styles.container}>
      <GlacierBackdrop />

      <View
        style={[
          styles.modeBar,
          { backgroundColor: palette.surface, borderBottomColor: palette.divider },
        ]}
      >
        <Pressable
          onPress={() => setMode('webview')}
          style={[
            styles.modeBtn,
            { backgroundColor: mode === 'webview' ? palette.accent : palette.surfaceAlt },
          ]}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: '700',
              color: mode === 'webview' ? palette.accentText : palette.textSecondary,
            }}
          >
            网页一键登录
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setMode('manual')}
          style={[
            styles.modeBtn,
            { backgroundColor: mode === 'manual' ? palette.accent : palette.surfaceAlt },
          ]}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: '700',
              color: mode === 'manual' ? palette.accentText : palette.textSecondary,
            }}
          >
            粘贴 BDUSS / Cookie
          </Text>
        </Pressable>
      </View>

      {verifying ? (
        <View style={[styles.verifyBanner, { backgroundColor: palette.accentSoft }]}>
          <ActivityIndicator size="small" color={palette.accent} />
          <Text style={{ color: palette.accent, fontSize: 13, fontWeight: '700' }}>
            已捕获官方登录凭证，正在校验贴吧身份…
          </Text>
        </View>
      ) : null}

      {mode === 'webview' ? (
        <View style={{ flex: 1 }}>
          <View style={[styles.tipStrip, { backgroundColor: palette.glassBg }]}>
            <Ionicons name="shield-checkmark-outline" size={15} color={palette.accent} />
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{ flex: 1, fontSize: 11.5, color: palette.textSecondary, lineHeight: 16 }}
            >
              登录成功后自动读取系统 HttpOnly 凭证并跳转，无需手动复制 BDUSS。
            </Text>
            <Pressable
              disabled={extractingNative || verifying}
              onPress={handleManualExtractPress}
              style={[
                styles.extractBtn,
                { backgroundColor: palette.accentSoft, borderColor: palette.accent },
              ]}
            >
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: palette.accent }}>
                {extractingNative ? '提取中…' : '立即提取'}
              </Text>
            </Pressable>
          </View>
          <WebView
            source={{
              uri: 'https://wappass.baidu.com/passport/?login&u=https%3A%2F%2Ftieba.baidu.com%2Findex%2Ftbwise%2Fmine',
            }}
            injectedJavaScript={COOKIE_SNIFFER_JS}
            onMessage={handleWebMessage}
            onNavigationStateChange={handleNavChange}
            onLoadEnd={() => {
              probeNativeCookies(false).catch(() => undefined);
            }}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            javaScriptEnabled
            domStorageEnabled
            style={{ flex: 1 }}
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.manualWrap} keyboardShouldPersistTaps="handled">
          <View
            style={[
              styles.manualCard,
              getCardShadow(palette, 'sm'),
              { backgroundColor: palette.card, borderColor: palette.glassBorder },
            ]}
          >
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{ fontSize: 15, fontWeight: '700', color: palette.text }}
            >
              手动导入百度 Cookie / BDUSS
            </Text>
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              style={{ fontSize: 12.5, lineHeight: 19, color: palette.textSecondary }}
            >
              若不想在网页输入密码，也可以在电脑浏览器登录 tieba.baidu.com 后，复制包含 BDUSS（及可选 STOKEN）的 Cookie 粘贴到下方，凭证仅保存在你的本机。
            </Text>
            <TextInput
              value={cookieInput}
              onChangeText={setCookieInput}
              placeholder="例如：BDUSS=xxxx; STOKEN=yyyy（或直接粘贴 BDUSS 值）"
              placeholderTextColor={palette.textMuted}
              multiline
              textAlignVertical="top"
              style={[
                styles.cookieInput,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.glassBorder,
                  color: palette.text,
                },
              ]}
            />
            <Pressable
              disabled={verifying}
              onPress={handleManualSubmit}
              style={[
                styles.submitBtn,
                { backgroundColor: palette.accent, opacity: verifying ? 0.6 : 1 },
              ]}
            >
              <Text style={{ color: palette.accentText, fontSize: 14, fontWeight: '700' }}>
                {verifying ? '正在校验…' : '验证并登录'}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  modeBar: {
    flexDirection: 'row',
    gap: 8,
    padding: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 14,
    alignItems: 'center',
  },
  verifyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  tipStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  extractBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  manualWrap: {
    padding: 14,
  },
  manualCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  cookieInput: {
    minHeight: 120,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    fontSize: 13,
  },
  submitBtn: {
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
