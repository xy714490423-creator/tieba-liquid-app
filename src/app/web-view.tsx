import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import {
  buildTiebaRouteFromLink,
  parseTiebaInternalLink,
  type TiebaInternalLink,
} from '@/services/tiebaHelpers';

const DEFAULT_TIEBA_URL = 'https://tieba.baidu.com';
const MAX_RENDER_CRASH_RETRIES = 3;

function isSameTiebaTarget(
  a: TiebaInternalLink | null,
  b: TiebaInternalLink | null
): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'thread' && b.kind === 'thread') return a.tid === b.tid;
  if (a.kind === 'bar' && b.kind === 'bar') {
    return a.kw.trim().toLowerCase() === b.kw.trim().toLowerCase();
  }
  if (a.kind === 'topic' && b.kind === 'topic') {
    return a.topicId === b.topicId;
  }
  return false;
}

function firstParam(raw?: string | string[]): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  return typeof val === 'string' ? val : '';
}

function isBlockedApkDownloadUrl(raw: string): boolean {
  return /downpack\.baidu\.com|pkg-tieba|baidutieba.*\.apk/i.test(raw);
}

function isAllowedBaiduWebHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h.startsWith('.') || h.includes('..')) return false;
  if (h === 'downpack.baidu.com') return false;
  return (
    h === 'baidu.com' ||
    h.endsWith('.baidu.com') ||
    h === 'bdimg.com' ||
    h.endsWith('.bdimg.com') ||
    h === 'bdstatic.com' ||
    h.endsWith('.bdstatic.com')
  );
}

function parseAllowedBaiduWebUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return null;
  if (isBlockedApkDownloadUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!isAllowedBaiduWebHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseSafeExternalHttpsUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return null;
  if (isBlockedApkDownloadUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname || parsed.hostname.startsWith('.') || parsed.hostname.includes('..')) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export default function InAppWebViewScreen() {
  const { url, title, hint } = useLocalSearchParams<{
    url?: string;
    title?: string;
    hint?: string;
  }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useApp();

  const webViewRef = useRef<WebView<{}>>(null);
  const canGoBackRef = useRef(false);
  const mountedRef = useRef(true);
  const externalPromptOpenRef = useRef(false);
  const renderCrashCountRef = useRef(0);

  const rawUrlParam = useMemo(() => firstParam(url).trim(), [url]);
  const rawTargetUrl = rawUrlParam || DEFAULT_TIEBA_URL;
  const validatedTargetUrl = useMemo(
    () => parseAllowedBaiduWebUrl(rawTargetUrl)?.href ?? null,
    [rawTargetUrl]
  );
  const blockedExternalHttpsUrl = useMemo(
    () => (validatedTargetUrl ? null : parseSafeExternalHttpsUrl(rawTargetUrl)?.href ?? null),
    [validatedTargetUrl, rawTargetUrl]
  );
  const initialTiebaTarget = useMemo(
    () => (validatedTargetUrl ? parseTiebaInternalLink(validatedTargetUrl) : null),
    [validatedTargetUrl]
  );

  const pageTitle = useMemo(() => {
    const rawTitle = firstParam(title).trim();
    return rawTitle || '贴吧网页版';
  }, [title]);
  const hintText = useMemo(() => firstParam(hint).trim(), [hint]);

  const [loading, setLoading] = useState(Boolean(validatedTargetUrl));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [webViewKey, setWebViewKey] = useState(0);
  const [renderCrashFailed, setRenderCrashFailed] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    renderCrashCountRef.current = 0;
    setRenderCrashFailed(false);
    setLoading(Boolean(validatedTargetUrl));
    setLoadError(null);
    canGoBackRef.current = false;
  }, [validatedTargetUrl]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBackRef.current && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  const promptOpenExternalHttps = useCallback((externalUrl: string) => {
    if (!mountedRef.current || externalPromptOpenRef.current) return;
    externalPromptOpenRef.current = true;
    let hostLabel = externalUrl;
    try {
      hostLabel = new URL(externalUrl).hostname;
    } catch {
      // keep raw
    }
    Alert.alert(
      '已拦截站外链接',
      `内置网页仅允许通过 HTTPS 访问百度贴吧官方域名。\n\n目标站点：${hostLabel}\n是否改用系统安全浏览器打开？`,
      [
        {
          text: '取消',
          style: 'cancel',
          onPress: () => {
            externalPromptOpenRef.current = false;
          },
        },
        {
          text: '安全浏览器打开',
          onPress: () => {
            externalPromptOpenRef.current = false;
            WebBrowser.openBrowserAsync(externalUrl).catch(() => undefined);
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          externalPromptOpenRef.current = false;
        },
      }
    );
  }, []);

  const handleShouldStartLoad = useCallback(
    (req: { url: string; isTopFrame?: boolean }) => {
      const nextUrl = (req.url || '').trim();
      if (!nextUrl) {
        setLoading(false);
        return false;
      }

      // Block official APK download redirects triggered by Baidu mobile webpage fallback timers
      if (isBlockedApkDownloadUrl(nextUrl)) {
        setLoading(false);
        return false;
      }

      // Intercept official wakeup schemes straight into our native view (or suppress self-wakeup)
      if (/^(?:com\.baidu\.tieba|tieba|tbpb|tbfrs):\/\//i.test(nextUrl)) {
        setLoading(false);
        const parsed = parseTiebaInternalLink(nextUrl);
        if (parsed && !isSameTiebaTarget(parsed, initialTiebaTarget)) {
          router.replace(buildTiebaRouteFromLink(parsed) as any);
        }
        return false;
      }

      // Strictly enforce https:// + Baidu domain whitelist for ALL loads (no targetUrl bypass)
      const allowedParsed = parseAllowedBaiduWebUrl(nextUrl);
      if (!allowedParsed) {
        setLoading(false);
        if (req.isTopFrame !== false) {
          const externalHttps = parseSafeExternalHttpsUrl(nextUrl);
          if (externalHttps) {
            promptOpenExternalHttps(externalHttps.href);
          }
        }
        return false;
      }

      // If user taps another Tieba thread/bar link inside the Baidu page, route natively
      if (req.isTopFrame !== false) {
        const parsedInternal = parseTiebaInternalLink(allowedParsed.href);
        if (parsedInternal && !isSameTiebaTarget(parsedInternal, initialTiebaTarget)) {
          setLoading(false);
          router.replace(buildTiebaRouteFromLink(parsedInternal) as any);
          return false;
        }
      }

      return true;
    },
    [initialTiebaTarget, promptOpenExternalHttps, router]
  );

  const handleNavChange = useCallback((nav: WebViewNavigation) => {
    canGoBackRef.current = Boolean(nav.canGoBack);
    if (!nav.loading) {
      setLoading(false);
    }
  }, []);

  const handleManualRemount = useCallback(() => {
    renderCrashCountRef.current = 0;
    canGoBackRef.current = false;
    setRenderCrashFailed(false);
    setLoadError(null);
    setLoading(true);
    setWebViewKey((k) => k + 1);
  }, []);

  if (!validatedTargetUrl) {
    return (
      <View
        style={[
          styles.blockedRoot,
          { backgroundColor: palette.surface, paddingBottom: Math.max(24, insets.bottom + 16) },
        ]}
      >
        <Stack.Screen options={{ title: '安全拦截' }} />
        <View
          style={[
            styles.blockedCard,
            getCardShadow(palette, 'sm'),
            { backgroundColor: palette.card, borderColor: palette.danger },
          ]}
        >
          <View style={[styles.blockedIconWrap, { backgroundColor: palette.dangerSoft }]}>
            <Ionicons name="shield-outline" size={32} color={palette.danger} />
          </View>
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={[styles.blockedTitle, { color: palette.text }]}
          >
            已拦截不安全或非贴吧链接
          </Text>
          <Text
            {...ANDROID_SAFE_TEXT_PROPS}
            style={[styles.blockedDesc, { color: palette.textSecondary }]}
          >
            内置网页仅允许通过 HTTPS 访问百度贴吧官方域名（*.baidu.com / *.bdimg.com / *.bdstatic.com），已拒绝加载明文 HTTP、脚本协议或第三方站点以保护账号 Cookie 安全。
          </Text>
          <View
            style={[
              styles.blockedUrlBox,
              { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
            ]}
          >
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              numberOfLines={3}
              style={[styles.blockedUrlText, { color: palette.textMuted }]}
            >
              {rawTargetUrl}
            </Text>
          </View>
          <View style={styles.blockedActions}>
            <Pressable
              onPress={() => router.back()}
              style={[styles.blockedBtn, { backgroundColor: palette.accent }]}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{ color: palette.accentText, fontSize: 13.5, fontWeight: '700' }}
              >
                返回上一页
              </Text>
            </Pressable>
            {blockedExternalHttpsUrl ? (
              <Pressable
                onPress={() => {
                  WebBrowser.openBrowserAsync(blockedExternalHttpsUrl).catch(() => undefined);
                }}
                style={[
                  styles.blockedBtn,
                  {
                    backgroundColor: palette.surfaceAlt,
                    borderWidth: 1,
                    borderColor: palette.glassBorder,
                  },
                ]}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={{ color: palette.text, fontSize: 13.5, fontWeight: '700' }}
                >
                  用安全浏览器打开
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: palette.surface, paddingBottom: insets.bottom }}>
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
        {!renderCrashFailed ? (
          <WebView
            key={webViewKey}
            ref={webViewRef}
            source={{ uri: validatedTargetUrl }}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled={false}
            javaScriptEnabled
            domStorageEnabled
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            setSupportMultipleWindows={false}
            mixedContentMode="never"
            originWhitelist={['*']}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
            onNavigationStateChange={handleNavChange}
            onLoadStart={(e) => {
              setLoadError(null);
              if (e.nativeEvent.loading !== false) {
                setLoading(true);
              }
            }}
            onLoadProgress={(e) => {
              if (e.nativeEvent.progress >= 1) {
                setLoading(false);
              }
            }}
            onLoadEnd={() => setLoading(false)}
            onError={(e) => {
              setLoading(false);
              setLoadError(e.nativeEvent.description || '网页加载失败，请检查网络连接后重试');
            }}
            onHttpError={(e) => {
              setLoading(false);
              if (e.nativeEvent.statusCode >= 400) {
                setLoadError(`网页返回错误状态 (HTTP ${e.nativeEvent.statusCode})`);
              }
            }}
            onRenderProcessGone={() => {
              if (!mountedRef.current) return;
              canGoBackRef.current = false;
              const nextCount = renderCrashCountRef.current + 1;
              renderCrashCountRef.current = nextCount;
              if (nextCount <= MAX_RENDER_CRASH_RETRIES) {
                setLoadError(null);
                setLoading(true);
                setWebViewKey((k) => k + 1);
              } else {
                setLoading(false);
                setRenderCrashFailed(true);
                setLoadError('网页渲染进程多次异常退出，已暂停自动重载，请手动重试');
              }
            }}
            style={{ flex: 1 }}
          />
        ) : null}

        {loadError || renderCrashFailed ? (
          <View style={[styles.errorOverlay, { backgroundColor: palette.surface }]}>
            <View
              style={[
                styles.errorCard,
                getCardShadow(palette, 'sm'),
                { backgroundColor: palette.card, borderColor: palette.glassBorder },
              ]}
            >
              <Ionicons
                name={renderCrashFailed ? 'warning-outline' : 'cloud-offline-outline'}
                size={32}
                color={renderCrashFailed ? palette.danger : palette.accent}
              />
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                style={{ color: palette.text, fontSize: 14, fontWeight: '700', textAlign: 'center' }}
              >
                {loadError || '网页渲染进程多次异常退出，请手动重试'}
              </Text>
              <Pressable
                onPress={() => {
                  if (renderCrashFailed) {
                    handleManualRemount();
                  } else {
                    setLoadError(null);
                    setLoading(true);
                    webViewRef.current?.reload();
                  }
                }}
                style={[styles.retryBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={{ color: palette.accentText, fontSize: 13, fontWeight: '700' }}>
                  {renderCrashFailed ? '手动重试' : '重新加载'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {loading && !loadError && !renderCrashFailed ? (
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
  errorOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 12,
  },
  retryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 9,
    borderRadius: 16,
  },
  blockedRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  blockedCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 12,
  },
  blockedIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockedTitle: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  blockedDesc: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  blockedUrlBox: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  blockedUrlText: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  blockedActions: {
    width: '100%',
    gap: 8,
    marginTop: 4,
  },
  blockedBtn: {
    width: '100%',
    height: 42,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
