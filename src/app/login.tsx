import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  clearNativeCookies,
  getNativeCookies,
  setNativeCookie,
} from '../../modules/tieba-cookie-bridge';

const COOKIE_SNIFFER_JS = `
  (function() {
    var proto = (window.location && window.location.protocol || '').toLowerCase();
    var host = (window.location && window.location.hostname || '').toLowerCase().replace(/\\.$/, '');
    if (proto !== 'https:' || (host !== 'baidu.com' && host.slice(-10) !== '.baidu.com')) {
      return;
    }
    var timerId = null;
    var sent = false;
    function sendCookies() {
      if (sent) return;
      try {
        var c = document.cookie || '';
        if (c.indexOf('BDUSS=') !== -1) {
          sent = true;
          if (timerId !== null) {
            clearInterval(timerId);
            timerId = null;
          }
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'cookie', cookie: c }));
        }
      } catch (e) {}
    }
    sendCookies();
    if (!sent) {
      timerId = setInterval(sendCookies, 1500);
    }
  })();
  true;
`;

const BAIDU_COOKIE_URLS = [
  'https://tieba.baidu.com',
  'https://baidu.com',
  'https://wappass.baidu.com',
];

const MAX_RENDER_CRASH_RETRIES = 3;

function isAllowedBaiduLoginHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h.startsWith('.') || h.includes('..')) return false;
  if (h === 'downpack.baidu.com') return false;
  return (
    h === 'baidu.com' ||
    h.endsWith('.baidu.com') ||
    h === 'bdstatic.com' ||
    h.endsWith('.bdstatic.com') ||
    h === 'bdimg.com' ||
    h.endsWith('.bdimg.com')
  );
}

function isAllowedBaiduLoginUrl(raw?: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return false;
  if (/downpack\.baidu\.com|pkg-tieba|baidutieba.*\.apk/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return isAllowedBaiduLoginHost(parsed.hostname);
  } catch {
    return false;
  }
}

function isBaiduHttpsOrigin(raw?: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const h = parsed.hostname.toLowerCase().replace(/\.$/, '');
    return h === 'baidu.com' || h.endsWith('.baidu.com');
  } catch {
    return false;
  }
}

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, session, setSession } = useApp();
  const [mode, setMode] = useState<'webview' | 'manual'>('webview');
  const [cookieInput, setCookieInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [extractingNative, setExtractingNative] = useState(false);
  const [cookieReady, setCookieReady] = useState(Boolean(session));
  const [webViewKey, setWebViewKey] = useState(0);
  const [renderCrashFailed, setRenderCrashFailed] = useState(false);

  const mountedRef = useRef(true);
  const handledRef = useRef(false);
  const verifyingRef = useRef(false);
  const failedBdussSetRef = useRef<Set<string>>(new Set());
  const webViewRef = useRef<WebView<{}>>(null);
  const canGoBackRef = useRef(false);
  const renderCrashCountRef = useRef(0);
  const initialLoggedInRef = useRef(Boolean(session));

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // When entering login page while logged out, clear stale/expired native WebView cookies first
  useEffect(() => {
    if (initialLoggedInRef.current) {
      setCookieReady(true);
      return;
    }
    let active = true;
    clearNativeCookies()
      .catch(() => undefined)
      .finally(() => {
        if (active && mountedRef.current) {
          setCookieReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mode !== 'webview') {
      canGoBackRef.current = false;
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBackRef.current && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [mode]);

  const finalizeLogin = useCallback(
    async (bduss: string, stoken?: string, syncBackToWebView = false) => {
      if (verifyingRef.current || !mountedRef.current) return;

      // Re-validate tokens via hardened parseBaiduCookie (guards charset, CRLF/cookie injection)
      const validated = parseBaiduCookie(
        stoken ? `BDUSS=${bduss}; STOKEN=${stoken}` : `BDUSS=${bduss}`
      );
      if (!validated?.bduss) {
        handledRef.current = false;
        if (mountedRef.current) {
          Alert.alert('登录凭证无效', 'Cookie 包含非法字符或格式不正确，请重新获取有效 BDUSS。');
        }
        return;
      }

      const safeBduss = validated.bduss;
      const safeStoken = validated.stoken;

      verifyingRef.current = true;
      handledRef.current = true;
      if (mountedRef.current) setVerifying(true);
      try {
        const verified = await tiebaApi.verifyLogin(safeBduss, safeStoken);
        if (!mountedRef.current) return;

        if (syncBackToWebView) {
          await setNativeCookie(
            'https://baidu.com',
            `BDUSS=${safeBduss}; Domain=.baidu.com; Path=/; Secure; HttpOnly`
          ).catch(() => undefined);
          if (safeStoken) {
            await setNativeCookie(
              'https://tieba.baidu.com',
              `STOKEN=${safeStoken}; Domain=.tieba.baidu.com; Path=/; Secure; HttpOnly`
            ).catch(() => undefined);
          }
        }
        if (!mountedRef.current) return;

        await setSession(verified);
        if (!mountedRef.current) return;

        Alert.alert('登录成功', `欢迎回来，${verified.username || '贴吧吧友'}！`, [
          {
            text: '开始逛吧',
            onPress: () => {
              if (mountedRef.current) router.back();
            },
          },
        ]);
      } catch (err) {
        failedBdussSetRef.current.add(safeBduss);
        handledRef.current = false;
        if (mountedRef.current) {
          Alert.alert(
            '登录校验失败',
            err instanceof Error ? err.message : '请检查 BDUSS 是否有效'
          );
        }
      } finally {
        verifyingRef.current = false;
        if (mountedRef.current) setVerifying(false);
      }
    },
    [router, setSession]
  );

  const probeNativeCookies = useCallback(
    async (showMissAlert = false) => {
      if (handledRef.current || verifyingRef.current || !mountedRef.current) return false;
      try {
        const rawList = await Promise.all(
          BAIDU_COOKIE_URLS.map((u) => getNativeCookies(u))
        );
        if (!mountedRef.current || handledRef.current || verifyingRef.current) return false;

        const combined = rawList.filter(Boolean).join('; ');
        const parsed = parseBaiduCookie(combined);
        if (parsed?.bduss) {
          if (failedBdussSetRef.current.has(parsed.bduss)) {
            if (showMissAlert && mountedRef.current) {
              Alert.alert(
                '登录态已失效',
                '检测到的网页 Cookie 已验证失效，请在页面中重新登录百度账号，或切到右侧手动粘贴新的 BDUSS。'
              );
            }
            return false;
          }
          handledRef.current = true;
          await finalizeLogin(parsed.bduss, parsed.stoken, false);
          return true;
        }
        if (showMissAlert && mountedRef.current) {
          Alert.alert(
            '尚未检测到登录态',
            '请先在下方百度官方页面完成登录并等待页面跳转进贴吧，然后再点「立即提取」。'
          );
        }
      } catch {
        if (showMissAlert && mountedRef.current) {
          Alert.alert('读取失败', '暂时无法读取网页凭证，请重试或切到右侧手动导入。');
        }
      }
      return false;
    },
    [finalizeLogin]
  );

  // Continuously check Android native WebView CookieManager (reads HttpOnly BDUSS & STOKEN!)
  useEffect(() => {
    if (mode !== 'webview' || !cookieReady) return;
    const timer = setInterval(() => {
      if (mountedRef.current && !handledRef.current && !verifyingRef.current) {
        probeNativeCookies(false).catch(() => undefined);
      }
    }, 1400);
    return () => clearInterval(timer);
  }, [mode, cookieReady, probeNativeCookies]);

  const handleWebMessage = useCallback(
    (event: WebViewMessageEvent) => {
      if (handledRef.current || verifyingRef.current || !mountedRef.current) return;
      // Strict origin check prevents Login CSRF from any non-Baidu page
      if (!isBaiduHttpsOrigin(event.nativeEvent.url)) return;
      try {
        const msg = JSON.parse(event.nativeEvent.data);
        if (msg?.type === 'cookie' && typeof msg.cookie === 'string') {
          const parsed = parseBaiduCookie(msg.cookie);
          if (parsed?.bduss && !failedBdussSetRef.current.has(parsed.bduss)) {
            handledRef.current = true;
            finalizeLogin(parsed.bduss, parsed.stoken, false);
          }
        }
      } catch {
        // ignore non-JSON messages
      }
    },
    [finalizeLogin]
  );

  const handleShouldStartLoad = useCallback((req: { url: string }) => {
    return isAllowedBaiduLoginUrl(req.url);
  }, []);

  const handleNavChange = useCallback(
    (nav: WebViewNavigation) => {
      canGoBackRef.current = Boolean(nav.canGoBack);
      if (handledRef.current || verifyingRef.current || !mountedRef.current) return;
      if (isBaiduHttpsOrigin(nav.url)) {
        probeNativeCookies(false).catch(() => undefined);
      }
    },
    [probeNativeCookies]
  );

  const handleManualExtractPress = async () => {
    if (extractingNative || verifyingRef.current || handledRef.current) return;
    setExtractingNative(true);
    try {
      await probeNativeCookies(true);
    } finally {
      if (mountedRef.current) setExtractingNative(false);
    }
  };

  const handleManualRemount = useCallback(() => {
    renderCrashCountRef.current = 0;
    canGoBackRef.current = false;
    setRenderCrashFailed(false);
    setWebViewKey((k) => k + 1);
  }, []);

  const handleManualSubmit = () => {
    if (verifyingRef.current || handledRef.current) return;
    const parsed = parseBaiduCookie(cookieInput);
    if (!parsed?.bduss) {
      Alert.alert(
        '格式未识别',
        '请粘贴包含 BDUSS=... 的完整 Cookie，或直接粘贴纯 BDUSS 字符串。'
      );
      return;
    }
    // Explicit manual submit clears prior blacklist entry so user can deliberately retry
    failedBdussSetRef.current.delete(parsed.bduss);
    finalizeLogin(parsed.bduss, parsed.stoken, true);
  };

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      <GlacierBackdrop />

      <View
        style={[
          styles.modeBar,
          { backgroundColor: palette.surface, borderBottomColor: palette.divider },
        ]}
      >
        <Pressable
          onPress={() => {
            canGoBackRef.current = false;
            setMode('webview');
          }}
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
          onPress={() => {
            canGoBackRef.current = false;
            setMode('manual');
          }}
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
              disabled={extractingNative || verifying || !cookieReady}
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
          {cookieReady ? (
            renderCrashFailed ? (
              <View style={styles.crashWrap}>
                <View
                  style={[
                    styles.crashCard,
                    getCardShadow(palette, 'sm'),
                    { backgroundColor: palette.card, borderColor: palette.glassBorder },
                  ]}
                >
                  <Ionicons name="warning-outline" size={32} color={palette.danger} />
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={{
                      color: palette.text,
                      fontSize: 14.5,
                      fontWeight: '700',
                      textAlign: 'center',
                    }}
                  >
                    登录网页渲染进程多次异常退出
                  </Text>
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={{
                      color: palette.textSecondary,
                      fontSize: 12.5,
                      lineHeight: 18,
                      textAlign: 'center',
                    }}
                  >
                    已暂停自动重建，请点击下方手动重试，或切到右侧「粘贴 BDUSS / Cookie」完成登录。
                  </Text>
                  <Pressable
                    onPress={handleManualRemount}
                    style={[styles.retryWebBtn, { backgroundColor: palette.accent }]}
                  >
                    <Text style={{ color: palette.accentText, fontSize: 13, fontWeight: '700' }}>
                      手动重试加载
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <WebView
                key={webViewKey}
                ref={webViewRef}
                source={{
                  uri: 'https://wappass.baidu.com/passport/?login&u=https%3A%2F%2Ftieba.baidu.com%2Findex%2Ftbwise%2Fmine',
                }}
                originWhitelist={['*']}
                setSupportMultipleWindows={false}
                onShouldStartLoadWithRequest={handleShouldStartLoad}
                injectedJavaScript={COOKIE_SNIFFER_JS}
                onMessage={handleWebMessage}
                onNavigationStateChange={handleNavChange}
                onLoadEnd={() => {
                  if (mountedRef.current) {
                    probeNativeCookies(false).catch(() => undefined);
                  }
                }}
                onRenderProcessGone={() => {
                  if (!mountedRef.current) return;
                  canGoBackRef.current = false;
                  const nextCount = renderCrashCountRef.current + 1;
                  renderCrashCountRef.current = nextCount;
                  if (nextCount <= MAX_RENDER_CRASH_RETRIES) {
                    setWebViewKey((k) => k + 1);
                  } else {
                    setRenderCrashFailed(true);
                  }
                }}
                sharedCookiesEnabled
                thirdPartyCookiesEnabled={false}
                javaScriptEnabled
                domStorageEnabled
                allowFileAccess={false}
                allowFileAccessFromFileURLs={false}
                allowUniversalAccessFromFileURLs={false}
                mixedContentMode="never"
                style={{ flex: 1 }}
              />
            )
          ) : (
            <View style={styles.cookiePrepBox}>
              <ActivityIndicator size="large" color={palette.accent} />
              <Text style={{ color: palette.textSecondary, fontSize: 13 }}>
                正在准备安全登录环境…
              </Text>
            </View>
          )}
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.manualWrap,
            { paddingBottom: Math.max(24, insets.bottom + 16) },
          ]}
          keyboardShouldPersistTaps="handled"
        >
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
  cookiePrepBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  crashWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  crashCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  retryWebBtn: {
    marginTop: 4,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 16,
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
