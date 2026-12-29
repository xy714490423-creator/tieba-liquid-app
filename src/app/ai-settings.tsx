import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import {
  AI_PROVIDERS,
  getProtocolLabel,
  getRouteModels,
  makeSlotKey,
  type AiProviderId,
  type AiSavedProfile,
} from '@/constants/aiProviders';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { AiRequestError, fetchProviderModels, testAiConnection } from '@/services/aiAssistant';
import {
  applyProfileToConfig,
  recordVerifiedModel,
  updateActiveSlotInConfig,
  useAiConfig,
  type AiSlotConfig,
} from '@/services/aiStorage';

export default function AiSettingsScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = useApp();
  const { config, runtime, ready, updateConfig } = useAiConfig();

  const [showKey, setShowKey] = useState(false);
  const [urlOverrideExpanded, setUrlOverrideExpanded] = useState(false);
  const [providerPickerOpen, setProviderPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'idle' | 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [modelPickerNotice, setModelPickerNotice] = useState<{
    tone: 'info' | 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [saveProfileModalOpen, setSaveProfileModalOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');

  const mountedRef = useRef(true);
  const testReqIdRef = useRef(0);
  const testAbortRef = useRef<AbortController | null>(null);
  const fetchReqIdRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);

  const abortTestRequest = useCallback(() => {
    testReqIdRef.current += 1;
    if (testAbortRef.current) {
      testAbortRef.current.abort();
      testAbortRef.current = null;
    }
    if (mountedRef.current) {
      setTesting(false);
    }
  }, []);

  const abortFetchModelsRequest = useCallback(() => {
    fetchReqIdRef.current += 1;
    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
      fetchAbortRef.current = null;
    }
    if (mountedRef.current) {
      setFetchingModels(false);
    }
  }, []);

  const abortInFlightRequests = useCallback(() => {
    abortTestRequest();
    abortFetchModelsRequest();
  }, [abortFetchModelsRequest, abortTestRequest]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      testReqIdRef.current += 1;
      fetchReqIdRef.current += 1;
      testAbortRef.current?.abort();
      testAbortRef.current = null;
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
    };
  }, []);

  const { provider, route, slot } = runtime;
  const activeUrl = runtime.baseUrl;
  const activeModel = runtime.model;
  const defaultEndpointUrl = route ? route.baseUrl : provider.defaultBaseUrl;
  const routeModels = useMemo(() => getRouteModels(provider, route), [provider, route]);

  const modelSourceBadge = useMemo(() => {
    if (!activeModel) {
      return { text: '未填写', bg: palette.dangerSoft, color: palette.danger };
    }
    if (slot.recentModels.includes(activeModel)) {
      return { text: '最近已验证', bg: palette.successSoft, color: palette.success };
    }
    if (routeModels.includes(activeModel) || slot.fetchedModels.includes(activeModel)) {
      return { text: '预设列表', bg: palette.accentSoft, color: palette.accent };
    }
    return { text: '手动输入', bg: palette.goldSoft, color: palette.gold };
  }, [activeModel, palette, routeModels, slot.fetchedModels, slot.recentModels]);

  const updateCurrentSlot = useCallback(
    (patch: Partial<AiSlotConfig>) => {
      if (!ready) return;
      if (
        'customUrl' in patch ||
        patch.apiKey !== undefined ||
        patch.model !== undefined
      ) {
        abortTestRequest();
        setStatusBanner(null);
      }
      void updateConfig((prev) => updateActiveSlotInConfig(prev, patch));
    },
    [abortTestRequest, ready, updateConfig]
  );

  const handleSelectProvider = (pid: AiProviderId) => {
    if (!ready) return;
    abortInFlightRequests();
    setShowKey(false);
    setUrlOverrideExpanded(false);
    setStatusBanner(null);
    setModelPickerNotice(null);
    void updateConfig((prev) => ({
      ...prev,
      activeProviderId: pid,
      activeProfileId: null,
    }));
  };

  const handleSelectRoute = (routeId: string) => {
    if (!ready) return;
    abortInFlightRequests();
    setShowKey(false);
    setUrlOverrideExpanded(false);
    setStatusBanner(null);
    setModelPickerNotice(null);
    void updateConfig((prev) => ({
      ...prev,
      activeProfileId: null,
      selectedRoutes: { ...prev.selectedRoutes, [provider.id]: routeId },
    }));
  };

  const handleApplyProfile = (prof: AiSavedProfile) => {
    if (!ready) return;
    abortInFlightRequests();
    setShowKey(false);
    setUrlOverrideExpanded(false);
    setStatusBanner(null);
    setModelPickerNotice(null);
    void updateConfig((prev) => applyProfileToConfig(prev, prof.id));
  };

  const handleOpenSaveProfileModal = () => {
    if (!ready) return;
    if (!activeModel.trim()) {
      Alert.alert('请先填写模型 ID', '保存预设前请先在「当前生效模型」中输入或选择一个模型 ID。');
      return;
    }
    setNewProfileName(`${provider.shortName}${route ? `-${route.shortTag}` : ''}`);
    setSaveProfileModalOpen(true);
  };

  const handleSaveNewProfile = () => {
    if (!ready) return;
    const cleanModel = activeModel.trim();
    if (!cleanModel) {
      Alert.alert('请先填写模型 ID', '保存预设前请先在「当前生效模型」中输入或选择一个模型 ID。');
      return;
    }
    const cleanName = newProfileName.trim();
    if (!cleanName) {
      Alert.alert('请输入预设名称', '例如：火山订阅豆包、本地Ollama 等');
      return;
    }
    const profileId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newProf: AiSavedProfile = {
      id: profileId,
      name: cleanName,
      providerId: provider.id,
      routeId: route?.id,
      slotKey: makeSlotKey(provider.id, route?.id, profileId),
      model: cleanModel,
      customUrl: slot.customUrl?.trim() || undefined,
      builtIn: false,
    };
    abortInFlightRequests();
    setStatusBanner(null);
    setModelPickerNotice(null);
    void updateConfig((prev) => ({
      ...prev,
      activeProfileId: newProf.id,
      profiles: [...prev.profiles, newProf],
    }));
    setNewProfileName('');
    setSaveProfileModalOpen(false);
  };

  const handleDeleteProfile = (prof: AiSavedProfile) => {
    if (!ready || prof.builtIn) return;
    Alert.alert('删除预设', `确定删除「${prof.name}」吗？（不会删除已保存的 API 密钥）`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          if (config.activeProfileId === prof.id) {
            abortInFlightRequests();
            setShowKey(false);
            setStatusBanner(null);
            setModelPickerNotice(null);
          }
          void updateConfig((prev) => ({
            ...prev,
            activeProfileId: prev.activeProfileId === prof.id ? null : prev.activeProfileId,
            profiles: prev.profiles.filter((p) => p.id !== prof.id),
          }));
        },
      },
    ]);
  };

  const handleCloseModelPicker = () => {
    abortFetchModelsRequest();
    setModelPickerOpen(false);
  };

  const handleFetchModels = async () => {
    if (!ready || fetchingModels) return;
    abortFetchModelsRequest();
    const reqId = fetchReqIdRef.current;
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    const targetProtocol = runtime.protocol;
    const targetBaseUrl = runtime.baseUrl;
    const targetApiKey = runtime.apiKey;
    const targetKeyOptional = runtime.keyOptional;

    setFetchingModels(true);
    setModelPickerNotice({ tone: 'info', text: '正在拉取线上模型列表…' });
    try {
      const fetched = await fetchProviderModels({
        protocol: targetProtocol,
        baseUrl: targetBaseUrl,
        apiKey: targetApiKey,
        keyOptional: targetKeyOptional,
        signal: controller.signal,
      });
      if (!mountedRef.current || fetchReqIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }
      if (fetched.length === 0) {
        const msg = '接口返回了空模型列表，可直接关闭弹窗手填模型 ID。';
        setModelPickerNotice({ tone: 'warn', text: msg });
        setStatusBanner({ tone: 'warn', text: msg });
      } else {
        updateCurrentSlot({ fetchedModels: fetched });
        const msg = `已拉取 ${fetched.length} 个线上模型（未覆盖你当前输入的模型 ID）`;
        setModelPickerNotice({ tone: 'ok', text: msg });
        setStatusBanner({ tone: 'ok', text: msg });
      }
    } catch (err) {
      if (!mountedRef.current || fetchReqIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }
      if (err instanceof AiRequestError && err.isAborted) return;
      const msg = err instanceof Error ? err.message : '拉取模型列表失败';
      setModelPickerNotice({ tone: 'err', text: msg });
      setStatusBanner({ tone: 'err', text: msg });
    } finally {
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
      if (mountedRef.current && fetchReqIdRef.current === reqId) {
        setFetchingModels(false);
      }
    }
  };

  const handleTestConnection = async () => {
    if (!ready || testing) return;
    abortTestRequest();
    const reqId = testReqIdRef.current;
    const controller = new AbortController();
    testAbortRef.current = controller;

    const targetSlotKey = runtime.slotKey;
    const targetModel = runtime.model;
    const targetProvider = runtime.provider;
    const targetProtocol = runtime.protocol;
    const endpointSnapshot = {
      protocol: runtime.protocol,
      baseUrl: runtime.baseUrl,
      apiKey: runtime.apiKey,
      model: runtime.model,
      keyOptional: runtime.keyOptional,
    };

    setTesting(true);
    setStatusBanner({
      tone: 'warn',
      text: `正在连接 ${targetProvider.shortName}（${getProtocolLabel(targetProtocol)}）…`,
    });
    try {
      const res = await testAiConnection({
        ...endpointSnapshot,
        signal: controller.signal,
      });
      if (!mountedRef.current || testReqIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }
      await recordVerifiedModel(targetSlotKey, targetModel, targetProvider.id);
      if (!mountedRef.current || testReqIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }
      setStatusBanner({
        tone: 'ok',
        text: `连接成功 · ${targetProvider.shortName} · ${res.model} · ${res.latencyMs} ms（已记入「最近」）`,
      });
    } catch (err) {
      if (!mountedRef.current || testReqIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }
      if (err instanceof AiRequestError && err.isAborted) return;
      setStatusBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : '连接测试失败',
      });
    } finally {
      if (testAbortRef.current === controller) {
        testAbortRef.current = null;
      }
      if (mountedRef.current && testReqIdRef.current === reqId) {
        setTesting(false);
      }
    }
  };

  const mergedAvailableModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const recent = slot.recentModels.filter((m) => !q || m.toLowerCase().includes(q));
    const recentSet = new Set(slot.recentModels);
    const allOthers = Array.from(new Set([...slot.fetchedModels, ...routeModels])).filter(
      (m) => !recentSet.has(m) && (!q || m.toLowerCase().includes(q))
    );
    return { recent, others: allOthers };
  }, [modelSearch, routeModels, slot.fetchedModels, slot.recentModels]);

  const showCustomUrlInput = Boolean(provider.editableUrlByDefault) || urlOverrideExpanded;
  const canRestoreDefaultUrl =
    slot.customUrl !== undefined && slot.customUrl !== defaultEndpointUrl;

  if (!ready) {
    return (
      <View style={styles.container}>
        <GlacierBackdrop />
        <Stack.Screen options={{ title: 'AI 助手设置' }} />
        <View style={styles.hydratingWrap}>
          <ActivityIndicator size="small" color={palette.accent} />
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.hydratingText, { color: palette.textMuted }]}>
            正在加载本地 AI 配置…
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <GlacierBackdrop />
      <Stack.Screen options={{ title: 'AI 助手设置' }} />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(36, insets.bottom + 24) },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={[
            styles.privacyBanner,
            { backgroundColor: palette.glassStrongBg, borderColor: palette.accent },
          ]}
        >
          <Ionicons name="lock-closed-outline" size={16} color={palette.accent} />
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.privacyText, { color: palette.textSecondary }]}>
            API 密钥仅保存在你手机本地，请求直连所选厂商或你填写的接口，不经由任何第三方中转服务器。
          </Text>
        </View>

        <View
          style={[
            styles.card,
            getCardShadow(palette, 'sm'),
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <View style={styles.switchRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.cardTitle, { color: palette.text }]}>
                启用 AI 助手
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.subText, { color: palette.textMuted }]}>
                关闭后隐藏帖子顶栏「✨ AI」与回帖润色入口
              </Text>
            </View>
            <Switch
              value={config.enabled}
              onValueChange={(v) => {
                void updateConfig((prev) => ({ ...prev, enabled: v }));
              }}
              trackColor={{ false: palette.surfaceAlt, true: palette.accentSoft }}
              thumbColor={config.enabled ? palette.accent : palette.textMuted}
            />
          </View>
        </View>

        <View
          style={[
            styles.card,
            getCardShadow(palette, 'sm'),
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.cardTitle, { color: palette.text }]}>
              连接配置预设
            </Text>
            <Pressable
              onPress={handleOpenSaveProfileModal}
              style={[styles.miniBtn, { backgroundColor: palette.accentSoft }]}
            >
              <Text style={[styles.miniBtnText, { color: palette.accent }]}>+ 另存预设</Text>
            </Pressable>
          </View>

          {config.profiles.length === 0 ? (
            <View
              style={[
                styles.emptyPresetBox,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.divider },
              ]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.emptyPresetText, { color: palette.textMuted }]}>
                暂无保存的预设，配置好下方连接后点右上角「+ 另存预设」即可一键保存切换
              </Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.chipScroll}
              contentContainerStyle={styles.chipStrip}
            >
              {config.profiles.map((prof) => {
                const active = config.activeProfileId === prof.id;
                return (
                  <Pressable
                    key={prof.id}
                    onPress={() => handleApplyProfile(prof)}
                    onLongPress={() => handleDeleteProfile(prof)}
                    style={[
                      styles.profileChip,
                      {
                        backgroundColor: active ? palette.accentSoft : palette.surfaceAlt,
                        borderColor: active ? palette.accent : palette.glassBorder,
                      },
                    ]}
                  >
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[
                        styles.profileChipText,
                        { color: active ? palette.accent : palette.textSecondary },
                      ]}
                    >
                      {prof.name}
                    </Text>
                    <Pressable onPress={() => handleDeleteProfile(prof)} hitSlop={6}>
                      <Ionicons name="close-circle" size={14} color={palette.textMuted} />
                    </Pressable>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>

        <View
          style={[
            styles.card,
            getCardShadow(palette, 'sm'),
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.fieldLabel, { color: palette.text }]}>
                聊天补全来源（服务商）
              </Text>
              <View style={[styles.tagPill, { backgroundColor: palette.accentSoft }]}>
                <Text style={[styles.tagPillText, { color: palette.accent }]}>
                  {getProtocolLabel(runtime.protocol)}
                </Text>
              </View>
            </View>
            <Pressable
              onPress={() => setProviderPickerOpen(true)}
              style={[
                styles.selectBox,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.glassBorder },
              ]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.selectText, { color: palette.text }]}>
                {provider.name}
              </Text>
              <Ionicons name="chevron-down" size={18} color={palette.textMuted} />
            </Pressable>
          </View>

          {provider.routes && provider.routes.length > 0 && route ? (
            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.fieldLabel, { color: palette.text }]}>
                  计费通道 / 接入端点
                </Text>
                <View
                  style={[
                    styles.tagPill,
                    {
                      backgroundColor:
                        route.tone === 'safe' ? palette.successSoft : palette.goldSoft,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.tagPillText,
                      { color: route.tone === 'safe' ? palette.success : palette.gold },
                    ]}
                  >
                    {route.badge}
                  </Text>
                </View>
              </View>

              <View style={styles.routeWrap}>
                {provider.routes.map((r) => {
                  const isAct = r.id === route.id;
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => handleSelectRoute(r.id)}
                      style={[
                        styles.routeChip,
                        {
                          backgroundColor: isAct ? palette.accentSoft : palette.surfaceAlt,
                          borderColor: isAct ? palette.accent : palette.glassBorder,
                        },
                      ]}
                    >
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[
                          styles.routeChipText,
                          { color: isAct ? palette.accent : palette.textSecondary },
                        ]}
                      >
                        {r.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View
                style={[
                  styles.routeHintBox,
                  {
                    backgroundColor:
                      route.tone === 'safe' ? palette.successSoft : palette.goldSoft,
                  },
                ]}
              >
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[
                    styles.routeHintText,
                    { color: route.tone === 'safe' ? palette.success : palette.gold },
                  ]}
                >
                  {route.hint}
                </Text>
              </View>
            </View>
          ) : null}

          {!provider.editableUrlByDefault ? (
            <View
              style={[
                styles.autoUrlRow,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.divider },
              ]}
            >
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                numberOfLines={1}
                style={[styles.autoUrlText, { color: palette.textMuted }]}
              >
                已自动配好 · {activeUrl.replace(/^https?:\/\//i, '')}
              </Text>
              <Pressable onPress={() => setUrlOverrideExpanded((v) => !v)} hitSlop={8}>
                <Text style={[styles.inlineLink, { color: palette.accent }]}>
                  {urlOverrideExpanded ? '收起' : '查看/修改'}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {showCustomUrlInput ? (
            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.fieldLabel, { color: palette.text }]}>
                  接口端点 URL（支持自定义端口）
                </Text>
                {canRestoreDefaultUrl ? (
                  <Pressable onPress={() => updateCurrentSlot({ customUrl: undefined })} hitSlop={8}>
                    <Text style={[styles.inlineLink, { color: palette.textMuted }]}>恢复默认</Text>
                  </Pressable>
                ) : null}
              </View>
              <TextInput
                value={slot.customUrl ?? defaultEndpointUrl}
                onChangeText={(txt) => updateCurrentSlot({ customUrl: txt })}
                placeholder="https://api.example.com/v1 或 http://127.0.0.1:11434/v1"
                placeholderTextColor={palette.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.textInput,
                  {
                    backgroundColor: palette.surfaceAlt,
                    borderColor: palette.accent,
                    color: palette.text,
                  },
                ]}
              />
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.helperText, { color: palette.textMuted }]}>
                自动兼容末尾带或不带 /v1、/chat/completions；正式版支持公网 HTTPS 或本机回环 http://127.0.0.1（局域网本地服务请用 adb reverse 端口转发或 HTTPS 反代，明文局域网 IP 会被 Android 拦截）。
              </Text>
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.fieldLabel, { color: palette.text }]}>
                {route?.keyLabel || provider.keyLabel}
              </Text>
              <View style={styles.keyRightTools}>
                {slot.apiKey.trim() ? (
                  <Text style={[styles.savedDotText, { color: palette.success }]}>● 已保存</Text>
                ) : provider.keyOptional ? (
                  <Text style={[styles.savedDotText, { color: palette.textMuted }]}>可留空</Text>
                ) : null}
                <Pressable onPress={() => setShowKey((v) => !v)} hitSlop={8}>
                  <Text style={[styles.inlineLink, { color: palette.accent }]}>
                    {showKey ? '隐藏' : '显示'}
                  </Text>
                </Pressable>
              </View>
            </View>
            <TextInput
              value={slot.apiKey}
              onChangeText={(txt) => updateCurrentSlot({ apiKey: txt })}
              secureTextEntry={!showKey}
              placeholder={provider.keyOptional ? '本地端点无需鉴权可留空' : '粘贴 API Key（按通道独立记忆）'}
              placeholderTextColor={palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.textInput,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.glassBorder,
                  color: palette.text,
                },
              ]}
            />
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.fieldLabel, { color: palette.text }]}>
                当前生效模型（所见即所得）
              </Text>
              <View style={[styles.tagPill, { backgroundColor: modelSourceBadge.bg }]}>
                <Text style={[styles.tagPillText, { color: modelSourceBadge.color }]}>
                  {modelSourceBadge.text}
                </Text>
              </View>
            </View>

            <View style={styles.modelRow}>
              <View
                style={[
                  styles.modelInputWrap,
                  {
                    backgroundColor: palette.surfaceAlt,
                    borderColor: activeModel ? palette.accent : palette.danger,
                  },
                ]}
              >
                <TextInput
                  value={slot.model}
                  onChangeText={(txt) => updateCurrentSlot({ model: txt })}
                  placeholder={provider.modelPlaceholder || '输入任意模型 ID 或点右侧选择'}
                  placeholderTextColor={palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.modelInputInner, { color: palette.text }]}
                />
                {slot.model.length > 0 ? (
                  <Pressable
                    onPress={() => updateCurrentSlot({ model: '' })}
                    hitSlop={8}
                    style={styles.clearModelBtn}
                  >
                    <Ionicons name="close-circle" size={17} color={palette.textMuted} />
                  </Pressable>
                ) : null}
              </View>
              <Pressable
                onPress={() => {
                  setModelSearch('');
                  setModelPickerNotice(null);
                  setModelPickerOpen(true);
                }}
                style={[
                  styles.pickerTriggerBtn,
                  { backgroundColor: palette.accentSoft, borderColor: palette.accent },
                ]}
              >
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.pickerTriggerText, { color: palette.accent }]}>
                  选择 / 拉取
                </Text>
              </Pressable>
            </View>

            {provider.modelHint ? (
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.helperText, { color: palette.textMuted }]}>
                {provider.modelHint}
              </Text>
            ) : null}
          </View>
        </View>

        <View
          style={[
            styles.card,
            getCardShadow(palette, 'sm'),
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <View style={styles.labelRow}>
            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.fieldLabel, { color: palette.text }]}>
              省流 / 追问默认读取楼层上限
            </Text>
            <Text style={[styles.floorNumText, { color: palette.accent }]}>
              {config.floorLimit === 0 ? '全部（≤500层）' : `${config.floorLimit} 层`}
            </Text>
          </View>
          <View style={styles.floorStepRow}>
            {[20, 40, 50, 80, 120, 0].map((cap) => {
              const active = config.floorLimit === cap;
              return (
                <Pressable
                  key={cap}
                  onPress={() => updateConfig((prev) => ({ ...prev, floorLimit: cap }))}
                  style={[
                    styles.capChip,
                    {
                      backgroundColor: active ? palette.accent : palette.surfaceAlt,
                      borderColor: active ? palette.accent : palette.glassBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.capChipText,
                      { color: active ? palette.accentText : palette.textSecondary },
                    ]}
                  >
                    {cap === 0 ? '全部' : `${cap}楼`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {config.floorLimit === 0 ? (
            <View style={[styles.routeHintBox, { backgroundColor: palette.goldSoft }]}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.routeHintText, { color: palette.gold }]}>
                「全部」会顺序多页抓楼（硬上限 500 层防风控），超长帖自动保留首尾并抽样中间楼层，消耗额度与耗时相对更高。
              </Text>
            </View>
          ) : null}

          <View style={[styles.switchRow, styles.dividerTop, { borderTopColor: palette.divider }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.fieldLabel, { color: palette.text }]}>
                自动识别主楼配图（多模态）
              </Text>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.subText, { color: palette.textMuted }]}>
                {runtime.supportsVision
                  ? '省流默认附带最多 4 张、追问默认附带最多 12 张帖内配图；追问相册传图最多 10 张'
                  : provider.supportsVision
                    ? '当前所选模型以纯文本为主，已自动跳过传图（切换视觉模型后自动生效）'
                    : '当前服务商以纯文本为主，已自动跳过传图'}
              </Text>
            </View>
            <Switch
              value={config.autoVision}
              onValueChange={(v) => {
                void updateConfig((prev) => ({ ...prev, autoVision: v }));
              }}
              trackColor={{ false: palette.surfaceAlt, true: palette.accentSoft }}
              thumbColor={config.autoVision ? palette.accent : palette.textMuted}
            />
          </View>
        </View>

        <Pressable
          disabled={testing}
          onPress={handleTestConnection}
          style={[
            styles.testBtn,
            { backgroundColor: palette.accent, opacity: testing ? 0.72 : 1 },
          ]}
        >
          {testing ? (
            <ActivityIndicator size="small" color={palette.accentText} />
          ) : (
            <Ionicons name="flash-outline" size={18} color={palette.accentText} />
          )}
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.testBtnText, { color: palette.accentText }]}>
            {testing ? '正在发送测试消息…' : '连接并发送测试消息'}
          </Text>
        </Pressable>

        <View
          style={[
            styles.statusPill,
            { backgroundColor: palette.card, borderColor: palette.glassBorder },
          ]}
        >
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor:
                  statusBanner?.tone === 'err'
                    ? palette.danger
                    : statusBanner?.tone === 'warn'
                      ? palette.gold
                      : statusBanner?.tone === 'ok' || runtime.isConfigured
                        ? palette.success
                        : palette.gold,
              },
            ]}
          />
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.statusText, { color: palette.textSecondary }]}>
            {statusBanner
              ? statusBanner.text
              : runtime.isConfigured
                ? `已就绪 · ${runtime.shortLabel}`
                : `待配置密钥 · ${runtime.shortLabel}`}
          </Text>
        </View>
      </ScrollView>

      <Modal
        visible={providerPickerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setProviderPickerOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={{ flex: 1 }} onPress={() => setProviderPickerOpen(false)} />
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: palette.modalBg,
                borderColor: palette.glassBorder,
                paddingBottom: Math.max(18, insets.bottom + 12),
              },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: palette.divider }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>选择 AI 服务商来源</Text>
              <Pressable onPress={() => setProviderPickerOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={palette.textSecondary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.modalList}>
              {AI_PROVIDERS.map((p) => {
                const active = p.id === provider.id;
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => {
                      handleSelectProvider(p.id);
                      setProviderPickerOpen(false);
                    }}
                    style={[
                      styles.modalRow,
                      {
                        backgroundColor: active ? palette.accentSoft : palette.surfaceAlt,
                        borderColor: active ? palette.accent : 'transparent',
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        {...ANDROID_SAFE_TEXT_PROPS}
                        style={[
                          styles.modalRowTitle,
                          { color: active ? palette.accent : palette.text },
                        ]}
                      >
                        {p.name}
                      </Text>
                      <Text style={[styles.modalRowSub, { color: palette.textMuted }]}>
                        {getProtocolLabel(p.protocol)}
                        {p.routes?.length ? ` · 含 ${p.routes.length} 种计费/接入通道` : ''}
                      </Text>
                    </View>
                    {active ? <Ionicons name="checkmark-circle" size={20} color={palette.accent} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={modelPickerOpen}
        transparent
        animationType="slide"
        onRequestClose={handleCloseModelPicker}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={{ flex: 1 }} onPress={handleCloseModelPicker} />
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: palette.modalBg,
                borderColor: palette.glassBorder,
                paddingBottom: Math.max(18, insets.bottom + 12),
              },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: palette.divider }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                选择或拉取模型（{provider.shortName}）
              </Text>
              <Pressable onPress={handleCloseModelPicker} hitSlop={8}>
                <Ionicons name="close" size={22} color={palette.textSecondary} />
              </Pressable>
            </View>

            <View style={styles.modelSearchBar}>
              <TextInput
                value={modelSearch}
                onChangeText={setModelSearch}
                placeholder="搜索模型名称…"
                placeholderTextColor={palette.textMuted}
                autoCapitalize="none"
                style={[
                  styles.textInput,
                  {
                    flex: 1,
                    backgroundColor: palette.surfaceAlt,
                    borderColor: palette.glassBorder,
                    color: palette.text,
                  },
                ]}
              />
              <Pressable
                disabled={fetchingModels}
                onPress={handleFetchModels}
                style={[
                  styles.fetchBtn,
                  { backgroundColor: palette.accent, opacity: fetchingModels ? 0.72 : 1 },
                ]}
              >
                {fetchingModels ? (
                  <ActivityIndicator size="small" color={palette.accentText} />
                ) : (
                  <Text style={[styles.fetchBtnText, { color: palette.accentText }]}>↻ 拉取列表</Text>
                )}
              </Pressable>
            </View>

            {modelPickerNotice ? (
              <View
                style={[
                  styles.modalNoticeBox,
                  {
                    backgroundColor:
                      modelPickerNotice.tone === 'err'
                        ? palette.dangerSoft
                        : modelPickerNotice.tone === 'warn'
                          ? palette.goldSoft
                          : modelPickerNotice.tone === 'ok'
                            ? palette.successSoft
                            : palette.surfaceAlt,
                    borderColor:
                      modelPickerNotice.tone === 'err'
                        ? palette.danger
                        : modelPickerNotice.tone === 'warn'
                          ? palette.gold
                          : modelPickerNotice.tone === 'ok'
                            ? palette.success
                            : palette.glassBorder,
                  },
                ]}
              >
                <Ionicons
                  name={
                    modelPickerNotice.tone === 'err'
                      ? 'alert-circle-outline'
                      : modelPickerNotice.tone === 'warn'
                        ? 'warning-outline'
                        : modelPickerNotice.tone === 'ok'
                          ? 'checkmark-circle-outline'
                          : 'sync-outline'
                  }
                  size={15}
                  color={
                    modelPickerNotice.tone === 'err'
                      ? palette.danger
                      : modelPickerNotice.tone === 'warn'
                        ? palette.gold
                        : modelPickerNotice.tone === 'ok'
                          ? palette.success
                          : palette.accent
                  }
                />
                <Text
                  {...ANDROID_SAFE_TEXT_PROPS}
                  style={[
                    styles.modalNoticeText,
                    {
                      color:
                        modelPickerNotice.tone === 'err'
                          ? palette.danger
                          : modelPickerNotice.tone === 'warn'
                            ? palette.gold
                            : modelPickerNotice.tone === 'ok'
                              ? palette.success
                              : palette.textSecondary,
                    },
                  ]}
                >
                  {modelPickerNotice.text}
                </Text>
              </View>
            ) : null}

            <ScrollView contentContainerStyle={styles.modalList} keyboardShouldPersistTaps="handled">
              {mergedAvailableModels.recent.length > 0 ? (
                <>
                  <Text style={[styles.groupHeader, { color: palette.success }]}>
                    最近使用（已测通）
                  </Text>
                  {mergedAvailableModels.recent.map((m) => {
                    const selected = m === activeModel;
                    return (
                      <Pressable
                        key={`rec_${m}`}
                        onPress={() => {
                          updateCurrentSlot({ model: m });
                          handleCloseModelPicker();
                        }}
                        style={[
                          styles.modalRow,
                          {
                            backgroundColor: selected ? palette.accentSoft : palette.surfaceAlt,
                            borderColor: selected ? palette.accent : 'transparent',
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.modelMono,
                            { color: selected ? palette.accent : palette.text },
                          ]}
                        >
                          {m}
                        </Text>
                        <Text style={[styles.badgeMini, { color: palette.success }]}>
                          {selected ? '✓ 当前' : '最近'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </>
              ) : null}

              {mergedAvailableModels.others.length > 0 || mergedAvailableModels.recent.length === 0 ? (
                <>
                  <Text style={[styles.groupHeader, { color: palette.textMuted }]}>
                    预设 / 已拉取模型
                  </Text>
                  {mergedAvailableModels.others.length === 0 ? (
                    <Text style={[styles.emptySearchText, { color: palette.textMuted }]}>
                      {modelSearch.trim()
                        ? '未找到匹配模型，可直接关闭弹窗在唯一输入框中手填任意模型 ID。'
                        : '当前暂无可选模型，可点右上角「拉取列表」或关闭弹窗直接手填模型 ID。'}
                    </Text>
                  ) : (
                    mergedAvailableModels.others.map((m) => {
                      const selected = m === activeModel;
                      return (
                        <Pressable
                          key={`opt_${m}`}
                          onPress={() => {
                            updateCurrentSlot({ model: m });
                            handleCloseModelPicker();
                          }}
                          style={[
                            styles.modalRow,
                            {
                              backgroundColor: selected ? palette.accentSoft : palette.surfaceAlt,
                              borderColor: selected ? palette.accent : 'transparent',
                            },
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.modelMono,
                              { color: selected ? palette.accent : palette.text },
                            ]}
                          >
                            {m}
                          </Text>
                          {selected ? (
                            <Text style={[styles.badgeMini, { color: palette.accent }]}>✓ 当前</Text>
                          ) : null}
                        </Pressable>
                      );
                    })
                  )}
                </>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={saveProfileModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSaveProfileModalOpen(false)}
      >
        <View style={styles.centerBackdrop}>
          <View
            style={[
              styles.dialogCard,
              { backgroundColor: palette.modalBg, borderColor: palette.glassBorder },
            ]}
          >
            <Text style={[styles.dialogTitle, { color: palette.text }]}>另存当前连接为预设</Text>
            <Text style={[styles.dialogSub, { color: palette.textMuted }]}>
              将记住：{provider.shortName}
              {route ? ` (${route.shortTag})` : ''} · {activeModel}
            </Text>
            <TextInput
              value={newProfileName}
              onChangeText={setNewProfileName}
              placeholder="输入预设名称（如：火山豆包订阅）"
              placeholderTextColor={palette.textMuted}
              autoFocus
              style={[
                styles.textInput,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.accent,
                  color: palette.text,
                },
              ]}
            />
            <View style={styles.dialogBtns}>
              <Pressable
                onPress={() => setSaveProfileModalOpen(false)}
                style={[styles.dialogBtn, { backgroundColor: palette.surfaceAlt }]}
              >
                <Text style={{ color: palette.textSecondary, fontWeight: '700' }}>取消</Text>
              </Pressable>
              <Pressable
                onPress={handleSaveNewProfile}
                style={[styles.dialogBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={{ color: palette.accentText, fontWeight: '700' }}>保存预设</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  hydratingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 24,
  },
  hydratingText: { fontSize: 13 },
  scrollContent: { padding: 14, gap: 12 },
  privacyBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  privacyText: { flex: 1, fontSize: 12, lineHeight: 18 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  dividerTop: {
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  cardTitle: { fontSize: 14.5, fontWeight: '800' },
  subText: { fontSize: 12, lineHeight: 17 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  miniBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  miniBtnText: { fontSize: 12, fontWeight: '700' },
  emptyPresetBox: {
    borderRadius: 11,
    borderWidth: 1,
    borderStyle: 'dashed',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  emptyPresetText: { fontSize: 12, lineHeight: 18 },
  chipScroll: { flexGrow: 0, flexShrink: 0 },
  chipStrip: { gap: 8 },
  profileChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  profileChipText: { fontSize: 12.5, fontWeight: '700' },
  fieldGroup: { gap: 6 },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldLabel: { fontSize: 13, fontWeight: '700' },
  tagPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  tagPillText: { fontSize: 11, fontWeight: '700' },
  selectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  selectText: { fontSize: 13.5, fontWeight: '700', flex: 1 },
  routeWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  routeChip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1 },
  routeChipText: { fontSize: 12, fontWeight: '700' },
  routeHintBox: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  routeHintText: { fontSize: 11.5, lineHeight: 17, fontWeight: '600' },
  autoUrlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 11,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  autoUrlText: { flex: 1, fontSize: 11.5 },
  inlineLink: { fontSize: 12, fontWeight: '700' },
  keyRightTools: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  savedDotText: { fontSize: 11.5, fontWeight: '700' },
  textInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  helperText: { fontSize: 11.5, lineHeight: 17 },
  modelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modelInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 8,
  },
  modelInputInner: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 13,
  },
  clearModelBtn: {
    padding: 3,
  },
  modelInputFlex: { flex: 1 },
  pickerTriggerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  pickerTriggerText: { fontSize: 12.5, fontWeight: '800' },
  floorNumText: { fontSize: 13.5, fontWeight: '800' },
  floorStepRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  capChip: {
    flexGrow: 1,
    minWidth: 50,
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  capChipText: { fontSize: 12, fontWeight: '700' },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
  },
  testBtnText: { fontSize: 14.5, fontWeight: '800' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { flex: 1, fontSize: 12, lineHeight: 17 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    maxHeight: '78%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitle: { fontSize: 15, fontWeight: '800' },
  modelSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 6,
  },
  fetchBtn: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12 },
  fetchBtnText: { fontSize: 12.5, fontWeight: '800' },
  modalNoticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    marginHorizontal: 14,
    marginTop: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  modalNoticeText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '600' },
  modalList: { padding: 14, gap: 8 },
  modalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  modalRowTitle: { fontSize: 13.5, fontWeight: '700' },
  modalRowSub: { fontSize: 11.5 },
  groupHeader: { fontSize: 12, fontWeight: '800', marginTop: 4, marginBottom: 2 },
  modelMono: { flex: 1, fontSize: 13, fontWeight: '600' },
  badgeMini: { fontSize: 11.5, fontWeight: '700' },
  emptySearchText: { fontSize: 12.5, textAlign: 'center', paddingVertical: 18, lineHeight: 19 },
  centerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  dialogCard: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 12 },
  dialogTitle: { fontSize: 15, fontWeight: '800' },
  dialogSub: { fontSize: 12 },
  dialogBtns: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  dialogBtn: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10 },
});
