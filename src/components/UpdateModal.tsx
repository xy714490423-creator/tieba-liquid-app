import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  canRequestPackageInstalls,
  cancelApkDownloadNative,
  downloadApkNative,
  installApkNative,
  isNativeUpdaterAvailable,
  openUnknownSourcesSettings,
  subscribeApkDownloadProgress,
  type ApkDownloadProgress,
} from '../../modules/tieba-cookie-bridge';
import { ANDROID_SAFE_TEXT_PROPS } from '../constants/textSafety';
import { useApp } from '../context/AppContext';
import { tiebaStorage } from '../services/storage';
import {
  buildAcceleratedUrl,
  checkForAppUpdate,
  formatBytes,
  normalizeMirrorPrefix,
  UPDATE_DOWNLOAD_ROUTES,
  type UpdateCheckResult,
  type UpdateRouteId,
} from '../services/updater';
import { GlassSurface } from './GlassSurface';

interface UpdateModalProps {
  visible: boolean;
  onClose: () => void;
  onChecked?: (result: UpdateCheckResult) => void;
}

export function getLocalAppVersionInfo(): { version: string; versionCode: number } {
  const version = String(Constants.expoConfig?.version || '1.1.0');
  const versionCode = Number(Constants.expoConfig?.android?.versionCode || 11) || 11;
  return { version, versionCode };
}

export function UpdateModal({ visible, onClose, onChecked }: UpdateModalProps) {
  const { palette } = useApp();
  const { version: currentVersion, versionCode: currentVersionCode } = getLocalAppVersionInfo();

  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  const [selectedRoute, setSelectedRoute] = useState<UpdateRouteId>('ghproxy_org');
  const [routesExpanded, setRoutesExpanded] = useState(false);
  const [customMirror, setCustomMirror] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<ApkDownloadProgress | null>(null);
  const [downloadedPath, setDownloadedPath] = useState<string | null>(null);
  const [verifiedSha, setVerifiedSha] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Use ref + open edge-trigger so parent re-renders NEVER cause re-check flash loops
  const onCheckedRef = useRef(onChecked);
  onCheckedRef.current = onChecked;
  const wasVisibleRef = useRef(false);

  const runCheck = useCallback(
    async (mirrorOverride?: string) => {
      setChecking(true);
      setCheckError(null);
      try {
        const savedMirror =
          mirrorOverride !== undefined
            ? mirrorOverride
            : await tiebaStorage.loadCustomUpdateMirror();
        if (mirrorOverride === undefined) {
          setCustomMirror(savedMirror);
        }
        const res = await checkForAppUpdate({
          currentVersion,
          currentVersionCode,
          customMirror: savedMirror,
        });
        setCheckResult(res);
        onCheckedRef.current?.(res);
      } catch (err) {
        setCheckError(err instanceof Error ? err.message : '检查更新失败');
      } finally {
        setChecking(false);
      }
    },
    [currentVersion, currentVersionCode]
  );

  useEffect(() => {
    const opening = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!opening) return;
    setDownloadError(null);
    runCheck();
  }, [visible, runCheck]);

  useEffect(() => {
    if (!downloading) return;
    return subscribeApkDownloadProgress((p) => {
      setProgress(p);
    });
  }, [downloading]);

  const handleSaveCustomMirror = async () => {
    const clean = customMirror.trim();
    await tiebaStorage.saveCustomUpdateMirror(clean);
    if (clean) {
      setSelectedRoute('custom');
    }
    Alert.alert('已保存', clean ? `自定义镜像前缀：${normalizeMirrorPrefix(clean)}` : '已清空自定义镜像');
  };

  const triggerInstall = async (filePath: string) => {
    const allowed = await canRequestPackageInstalls();
    if (!allowed) {
      Alert.alert(
        '需要允许安装应用',
        '安装包已下载并校验通过！请先在系统设置中允许「百度贴吧纯净版」安装未知应用，返回后再点击「立即安装」即可原位覆盖升级。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '去开启权限',
            onPress: () => {
              openUnknownSourcesSettings().catch(() => undefined);
            },
          },
        ]
      );
      return;
    }
    const ok = await installApkNative(filePath);
    if (!ok) {
      Alert.alert('拉起安装器失败', '可以尝试点击下方「浏览器下载」手动安装。');
    }
  };

  const handleDownloadAndInstall = async () => {
    if (!checkResult?.latest) return;
    if (selectedRoute === 'custom' && !customMirror.trim()) {
      Alert.alert('请填写自定义镜像', '请在下方输入自定义 GitHub 加速前缀，或切换其它内置线路。');
      return;
    }

    const latest = checkResult.latest;
    const targetUrl = buildAcceleratedUrl(latest.githubUrl, selectedRoute, customMirror);

    if (!isNativeUpdaterAvailable) {
      await WebBrowser.openBrowserAsync(targetUrl).catch(() => undefined);
      return;
    }

    setDownloading(true);
    setDownloadError(null);
    setDownloadedPath(null);
    setVerifiedSha(false);
    setProgress({ received: 0, total: latest.apkSize || 0, percent: 0 });

    try {
      const res = await downloadApkNative(targetUrl, latest.apkName);
      if (latest.sha256 && res.sha256.toUpperCase() !== latest.sha256.toUpperCase()) {
        setDownloadError(
          '安装包 SHA-256 校验未通过（可能该加速节点缓存异常），已拦截安装，请切换另一条线路重试。'
        );
        return;
      }
      setVerifiedSha(Boolean(latest.sha256));
      setDownloadedPath(res.filePath);
      await triggerInstall(res.filePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '下载失败';
      if (msg.includes('DOWNLOAD_CANCELLED')) {
        setDownloadError('已取消下载');
      } else {
        setDownloadError(`当前线路下载失败（${msg}），建议切换下方加速线路重试`);
        setRoutesExpanded(true);
      }
    } finally {
      setDownloading(false);
    }
  };

  const handleCancelDownload = () => {
    cancelApkDownloadNative().catch(() => undefined);
  };

  const handleOpenInBrowser = () => {
    if (!checkResult?.latest) return;
    const url = buildAcceleratedUrl(checkResult.latest.githubUrl, selectedRoute, customMirror);
    WebBrowser.openBrowserAsync(url).catch(() => undefined);
  };

  const pctValue =
    progress && progress.percent >= 0 ? Math.min(100, Math.round(progress.percent)) : null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (!downloading) onClose();
      }}
    >
      <Pressable
        style={styles.backdrop}
        onPress={() => {
          if (!downloading) onClose();
        }}
      >
        <Pressable onPress={() => undefined} style={styles.dialogHost}>
          <GlassSurface
            variant="floating"
            borderRadius={24}
            contentStyle={[
              styles.dialogInner,
              {
                backgroundColor: palette.isDark
                  ? 'rgba(18, 26, 40, 0.95)'
                  : 'rgba(248, 252, 255, 0.96)',
              },
            ]}
          >
            <View style={styles.headerRow}>
              <View style={styles.headerLeft}>
                <View style={[styles.iconBadge, { backgroundColor: palette.accentSoft }]}>
                  <Ionicons name="cloud-download-outline" size={18} color={palette.accent} />
                </View>
                <View>
                  <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.title, { color: palette.text }]}>
                    应用在线更新
                  </Text>
                  <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.subtitle, { color: palette.textMuted }]}>
                    当前版本 v{currentVersion} (Build {currentVersionCode})
                  </Text>
                </View>
              </View>
              <Pressable
                disabled={downloading}
                onPress={onClose}
                hitSlop={10}
                style={{ opacity: downloading ? 0.35 : 1 }}
              >
                <Ionicons name="close" size={21} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView
              style={styles.scrollBody}
              contentContainerStyle={styles.scrollBodyContent}
              showsVerticalScrollIndicator
            >
              {checking ? (
                <View style={styles.statusBox}>
                  <ActivityIndicator size="small" color={palette.accent} />
                  <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.statusText, { color: palette.textSecondary }]}>
                    正在通过国内 CDN 与多线路检测最新版本…
                  </Text>
                </View>
              ) : checkError ? (
                <View
                  style={[
                    styles.infoCard,
                    { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                  ]}
                >
                  <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.errorText, { color: palette.danger }]}>
                    {checkError}
                  </Text>
                  <Pressable
                    onPress={() => runCheck()}
                    style={[styles.smallBtn, { borderColor: palette.accent, backgroundColor: palette.card }]}
                  >
                    <Text style={{ color: palette.accent, fontWeight: '700', fontSize: 12.5 }}>
                      重新检测
                    </Text>
                  </Pressable>
                </View>
              ) : checkResult ? (
                <View
                  style={[
                    styles.infoCard,
                    {
                      backgroundColor: palette.surfaceAlt,
                      borderColor: checkResult.hasUpdate ? palette.accent : palette.glassBorder,
                    },
                  ]}
                >
                  <View style={styles.versionTopRow}>
                    <View
                      style={[
                        styles.statePill,
                        {
                          backgroundColor: checkResult.hasUpdate
                            ? palette.accent
                            : palette.successSoft,
                        },
                      ]}
                    >
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[
                          styles.statePillText,
                          {
                            color: checkResult.hasUpdate
                              ? palette.accentText
                              : palette.success,
                          },
                        ]}
                      >
                        {checkResult.hasUpdate ? '发现新版本' : '已是最新版'}
                      </Text>
                    </View>
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.latestVer, { color: palette.text }]}>
                      v{checkResult.latest.version}
                    </Text>
                    {checkResult.latest.apkSize ? (
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sizeTag, { color: palette.textMuted }]}>
                        {formatBytes(checkResult.latest.apkSize)}
                      </Text>
                    ) : null}
                  </View>

                  <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.sourceText, { color: palette.textMuted }]}>
                    检测来源：{checkResult.sourceLabel}
                    {checkResult.latest.sha256 ? ' · 支持 SHA-256 防篡改校验' : ''}
                  </Text>

                  {checkResult.latest.notes ? (
                    <View style={[styles.notesBox, { borderTopColor: palette.divider }]}>
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.notesHeader, { color: palette.text }]}>
                        更新内容
                      </Text>
                      <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.notesText, { color: palette.textSecondary }]}>
                        {checkResult.latest.notes}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.sectionBlock}>
                <Pressable
                  disabled={downloading}
                  onPress={() => setRoutesExpanded((prev) => !prev)}
                  style={({ pressed }) => [
                    styles.routeSummaryBar,
                    {
                      backgroundColor: palette.surfaceAlt,
                      borderColor: routesExpanded ? palette.accent : palette.glassBorder,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <View style={styles.routeSummaryLeft}>
                    <Ionicons name="git-network-outline" size={15} color={palette.accent} />
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      numberOfLines={1}
                      style={[styles.routeSummaryText, { color: palette.text }]}
                    >
                      下载线路：
                      {UPDATE_DOWNLOAD_ROUTES.find((r) => r.id === selectedRoute)?.label || '国内加速 1'}
                    </Text>
                  </View>
                  <View style={styles.routeSummaryRight}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: palette.accent }}>
                      {routesExpanded ? '收起' : '切换线路'}
                    </Text>
                    <Ionicons
                      name={routesExpanded ? 'chevron-up' : 'chevron-down'}
                      size={14}
                      color={palette.accent}
                    />
                  </View>
                </Pressable>

                {routesExpanded ? (
                  <>
                    <View style={styles.routeGrid}>
                      {UPDATE_DOWNLOAD_ROUTES.map((route) => {
                        const active = selectedRoute === route.id;
                        return (
                          <Pressable
                            key={route.id}
                            disabled={downloading}
                            onPress={() => {
                              setSelectedRoute(route.id);
                              if (route.id !== 'custom') {
                                setRoutesExpanded(false);
                              }
                            }}
                            style={[
                              styles.routeChip,
                              {
                                backgroundColor: active ? palette.accentSoft : palette.surfaceAlt,
                                borderColor: active ? palette.accent : palette.glassBorder,
                              },
                            ]}
                          >
                            <Text
                              {...ANDROID_SAFE_TEXT_PROPS}
                              style={[
                                styles.routeTitle,
                                { color: active ? palette.accent : palette.text },
                              ]}
                            >
                              {route.label}
                            </Text>
                            <Text
                              {...ANDROID_SAFE_TEXT_PROPS}
                              style={[styles.routeHint, { color: palette.textMuted }]}
                              numberOfLines={1}
                            >
                              {route.hint}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {selectedRoute === 'custom' ? (
                      <View style={styles.customRow}>
                        <TextInput
                          value={customMirror}
                          onChangeText={setCustomMirror}
                          placeholder="例如 https://gh-proxy.org/"
                          placeholderTextColor={palette.textMuted}
                          autoCapitalize="none"
                          autoCorrect={false}
                          style={[
                            styles.customInput,
                            {
                              backgroundColor: palette.surfaceAlt,
                              borderColor: palette.glassBorder,
                              color: palette.text,
                            },
                          ]}
                        />
                        <Pressable
                          onPress={handleSaveCustomMirror}
                          style={[styles.saveMirrorBtn, { backgroundColor: palette.accent }]}
                        >
                          <Text style={{ color: palette.accentText, fontWeight: '700', fontSize: 12.5 }}>
                            保存
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </>
                ) : null}
              </View>

              {downloading ? (
                <View
                  style={[
                    styles.progressCard,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
                  ]}
                >
                  <View style={styles.progressHeader}>
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.progressLabel, { color: palette.text }]}>
                      正在下载安装包… {pctValue !== null ? `${pctValue}%` : ''}
                    </Text>
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.progressBytes, { color: palette.textMuted }]}>
                      {formatBytes(progress?.received)}
                      {progress?.total ? ` / ${formatBytes(progress.total)}` : ''}
                    </Text>
                  </View>
                  <View style={[styles.progressTrack, { backgroundColor: palette.divider }]}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${pctValue ?? 18}%`,
                          backgroundColor: palette.accent,
                        },
                      ]}
                    />
                  </View>
                </View>
              ) : null}

              {downloadError ? (
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.downloadErr, { color: palette.danger }]}>
                  {downloadError}
                </Text>
              ) : null}

              {downloadedPath && !downloading ? (
                <View
                  style={[
                    styles.readyBanner,
                    { backgroundColor: palette.successSoft, borderColor: palette.success },
                  ]}
                >
                  <Ionicons name="shield-checkmark" size={16} color={palette.success} />
                  <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.readyText, { color: palette.success }]}>
                    {verifiedSha ? '安装包 SHA-256 校验通过，可安全覆盖安装' : '安装包已就绪，点击下方按钮安装'}
                  </Text>
                </View>
              ) : null}
            </ScrollView>

            <View style={styles.footerActions}>
              {downloading ? (
                <Pressable
                  onPress={handleCancelDownload}
                  style={[
                    styles.primaryBtn,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.danger, borderWidth: 1 },
                  ]}
                >
                  <Text style={{ color: palette.danger, fontWeight: '800', fontSize: 14 }}>
                    取消下载
                  </Text>
                </Pressable>
              ) : downloadedPath ? (
                <Pressable
                  onPress={() => triggerInstall(downloadedPath)}
                  style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Ionicons name="checkmark-circle-outline" size={17} color={palette.accentText} />
                  <Text style={{ color: palette.accentText, fontWeight: '800', fontSize: 14 }}>
                    立即安装新版本
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  disabled={checking || !checkResult}
                  onPress={handleDownloadAndInstall}
                  style={[
                    styles.primaryBtn,
                    {
                      backgroundColor:
                        checking || !checkResult ? palette.surfaceAlt : palette.accent,
                      opacity: checking || !checkResult ? 0.6 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name="download-outline"
                    size={17}
                    color={checking || !checkResult ? palette.textMuted : palette.accentText}
                  />
                  <Text
                    style={{
                      color: checking || !checkResult ? palette.textMuted : palette.accentText,
                      fontWeight: '800',
                      fontSize: 14,
                    }}
                  >
                    {checkResult?.hasUpdate ? '立即下载并更新' : '重新下载当前最新版'}
                  </Text>
                </Pressable>
              )}

              {checkResult && !downloading ? (
                <View style={styles.secondaryRow}>
                  <Pressable onPress={() => runCheck()} style={styles.linkBtn}>
                    <Ionicons name="refresh-outline" size={14} color={palette.textSecondary} />
                    <Text style={[styles.linkText, { color: palette.textSecondary }]}>重新检测</Text>
                  </Pressable>
                  <Pressable onPress={handleOpenInBrowser} style={styles.linkBtn}>
                    <Ionicons name="open-outline" size={14} color={palette.textSecondary} />
                    <Text style={[styles.linkText, { color: palette.textSecondary }]}>浏览器下载</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          </GlassSurface>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  dialogHost: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '86%',
  },
  dialogInner: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  scrollBody: {
    maxHeight: 450,
  },
  scrollBodyContent: {
    paddingBottom: 4,
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 18,
  },
  statusText: {
    fontSize: 13,
  },
  infoCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 7,
  },
  versionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  statePillText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  latestVer: {
    fontSize: 15.5,
    fontWeight: '800',
  },
  sizeTag: {
    fontSize: 12,
    marginLeft: 'auto',
  },
  sourceText: {
    fontSize: 11.5,
  },
  notesBox: {
    marginTop: 4,
    paddingTop: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 5,
  },
  notesHeader: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  notesText: {
    fontSize: 13,
    lineHeight: 20.5,
  },
  routeSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  routeSummaryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  routeSummaryText: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  routeSummaryRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  errorText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  smallBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  sectionBlock: {
    marginTop: 12,
    gap: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  routeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  routeChip: {
    width: '48.2%',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  routeTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  routeHint: {
    fontSize: 10.5,
  },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  customInput: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12.5,
  },
  saveMirrorBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressCard: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    padding: 11,
    gap: 8,
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  progressBytes: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  downloadErr: {
    marginTop: 10,
    fontSize: 12,
    lineHeight: 17,
  },
  readyBanner: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 11,
    borderWidth: 1,
  },
  readyText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
  },
  footerActions: {
    gap: 8,
    paddingTop: 2,
  },
  primaryBtn: {
    height: 44,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingTop: 2,
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  linkText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
});
