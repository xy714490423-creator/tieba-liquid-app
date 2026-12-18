import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import React, { useMemo, useState } from 'react';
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
  makeSlotKey,
  type AiProviderId,
  type AiSavedProfile,
} from '@/constants/aiProviders';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { fetchProviderModels, testAiConnection } from '@/services/aiAssistant';
import {
  getSlotForConfig,
  recordVerifiedModel,
  useAiConfig,
} from '@/services/aiStorage';

export default function AiSettingsScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = useApp();
  const { config, runtime, updateConfig } = useAiConfig();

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
  const [saveProfileModalOpen, setSaveProfileModalOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');

  const { provider, route, slotKey, slot } = runtime;
  const activeUrl = runtime.baseUrl;
  const activeModel = runtime.model;

  const modelSourceBadge = useMemo(() => {
    if (!activeModel) {
      return { text: '未填写', bg: palette.dangerSoft, color: palette.danger };
    }
    if (slot.recentModels.includes(activeModel)) {
      return { text: '最近已验证', bg: palette.successSoft, color: palette.success };
    }
    if (provider.models.includes(activeModel) || slot.fetchedModels.includes(activeModel)) {
      return { text: '预设列表', bg: palette.accentSoft, color: palette.accent };
    }
    return { text: '手动输入', bg: palette.goldSoft, color: palette.gold };
  }, [activeModel, palette, provider.models, slot.fetchedModels, slot.recentModels]);

  const updateCurrentSlot = (patch: Partial<typeof slot>) => {
    updateConfig((prev) => {
      const existing = getSlotForConfig(prev, provider.id, route?.id);
      return {
        ...prev,
        slots: {
          ...prev.slots,
          [slotKey]: {
            ...existing,
            ...patch,
          },
        },
      };
    });
  };

  const handleSelectProvider = (
    pid: AiProviderId,
    routeOverride?: string,
    modelOverride?: string,
    profileId?: string | null
  ) => {
    setUrlOverrideExpanded(false);
    setStatusBanner(null);
    updateConfig((prev) => {
      const nextRoutes = { ...prev.selectedRoutes };
      if (routeOverride) {
        nextRoutes[pid] = routeOverride;
      }
      const nextSlots = { ...prev.slots };
      if (modelOverride) {
        const targetProvider = AI_PROVIDERS.find((p) => p.id === pid) || AI_PROVIDERS[0];
        const targetRouteId =
          routeOverride || nextRoutes[pid] || targetProvider.defaultRouteId;
        const sk = makeSlotKey(pid, targetProvider.routes?.length ? targetRouteId : undefined);
        const existing = getSlotForConfig(
          prev,
          pid,
          targetProvider.routes?.length ? targetRouteId : undefined
        );
        nextSlots[sk] = { ...existing, model: modelOverride };
      }
      return {
        ...prev,
        activeProviderId: pid,
        activeProfileId: profileId !== undefined ? profileId : null,
        selectedRoutes: nextRoutes,
        slots: nextSlots,
      };
    });
  };

  const handleApplyProfile = (prof: AiSavedProfile) => {
    handleSelectProvider(prof.providerId, prof.routeId, prof.model, prof.id);
    if (prof.customUrl) {
      const targetProvider = AI_PROVIDERS.find((p) => p.id === prof.providerId) || AI_PROVIDERS[0];
      const sk = makeSlotKey(
        prof.providerId,
        targetProvider.routes?.length ? prof.routeId || targetProvider.defaultRouteId : undefined
      );
      updateConfig((prev) => {
        const existing = getSlotForConfig(
          prev,
          prof.providerId,
          targetProvider.routes?.length ? prof.routeId || targetProvider.defaultRouteId : undefined
        );
        return {
          ...prev,
          slots: {
            ...prev.slots,
            [sk]: { ...existing, customUrl: prof.customUrl },
          },
        };
      });
    }
  };

  const handleSaveNewProfile = () => {
    const cleanName = newProfileName.trim();
    if (!cleanName) {
      Alert.alert('请输入预设名称', '例如：火山订阅豆包、本地Ollama 等');
      return;
    }
    const newProf: AiSavedProfile = {
      id: `custom_${Date.now()}`,
      name: cleanName,
      providerId: provider.id,
      routeId: route?.id,
      model: activeModel,
      customUrl: slot.customUrl?.trim() || undefined,
      builtIn: false,
    };
    updateConfig((prev) => ({
      ...prev,
      activeProfileId: newProf.id,
      profiles: [...prev.profiles, newProf],
    }));
    setNewProfileName('');
    setSaveProfileModalOpen(false);
  };

  const handleDeleteProfile = (prof: AiSavedProfile) => {
    if (prof.builtIn) return;
    Alert.alert('删除预设', `确定删除「${prof.name}」吗？（不会删除已保存的 API 密钥）`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () =>
          updateConfig((prev) => ({
            ...prev,
            activeProfileId: prev.activeProfileId === prof.id ? null : prev.activeProfileId,
            profiles: prev.profiles.filter((p) => p.id !== prof.id),
          })),
      },
    ]);
  };

  const handleFetchModels = async () => {
    if (fetchingModels) return;
    setFetchingModels(true);
    try {
      const fetched = await fetchProviderModels({
        protocol: runtime.protocol,
        baseUrl: runtime.baseUrl,
        apiKey: runtime.apiKey,
        keyOptional: runtime.keyOptional,
      });
      if (fetched.length === 0) {
        setStatusBanner({ tone: 'warn', text: '接口返回了空模型列表，可直接手填模型 ID。' });
      } else {
        updateCurrentSlot({ fetchedModels: fetched });
        setStatusBanner({
          tone: 'ok',
          text: `已拉取 ${fetched.length} 个线上模型（未覆盖你当前输入的模型 ID）`,
        });
      }
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : '拉取模型列表失败',
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestConnection = async () => {
    if (testing) return;
    setTesting(true);
    setStatusBanner({
      tone: 'warn',
      text: `正在连接 ${provider.shortName}（${getProtocolLabel(runtime.protocol)}）…`,
    });
    try {
      const res = await testAiConnection(runtime);
      await recordVerifiedModel(slotKey, activeModel, provider.id);
      setStatusBanner({
        tone: 'ok',
        text: `连接成功 · ${provider.shortName} · ${res.model} · ${res.latencyMs} ms（已记入「最近」）`,
      });
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : '连接测试失败',
      });
    } finally {
      setTesting(false);
    }
  };

  const mergedAvailableModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const recent = slot.recentModels.filter((m) => !q || m.toLowerCase().includes(q));
    const recentSet = new Set(slot.recentModels);
    const allOthers = Array.from(new Set([...slot.fetchedModels, ...provider.models])).filter(
      (m) => !recentSet.has(m) && (!q || m.toLowerCase().includes(q))
    );
    return { recent, others: allOthers };
  }, [modelSearch, provider.models, slot.fetchedModels, slot.recentModels]);

  const showCustomUrlInput = Boolean(provider.editableUrlByDefault) || urlOverrideExpanded;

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
              onPress={() => {
                setNewProfileName(`${provider.shortName}${route ? `-${route.shortTag}` : ''}`);
                setSaveProfileModalOpen(true);
              }}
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
                      onPress={() => {
                        setStatusBanner(null);
                        updateConfig((prev) => ({
                          ...prev,
                          selectedRoutes: { ...prev.selectedRoutes, [provider.id]: r.id },
                        }));
                      }}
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
                {slot.customUrl ? (
                  <Pressable onPress={() => updateCurrentSlot({ customUrl: '' })} hitSlop={8}>
                    <Text style={[styles.inlineLink, { color: palette.textMuted }]}>恢复默认</Text>
                  </Pressable>
                ) : null}
              </View>
              <TextInput
                value={slot.customUrl ?? (route ? route.baseUrl : provider.defaultBaseUrl)}
                onChangeText={(txt) => updateCurrentSlot({ customUrl: txt })}
                placeholder="http://192.168.1.20:11434/v1 或 https://..."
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
              <Text style={[styles.helperText, { color: palette.textMuted }]}>
                自动兼容末尾带或不带 /v1、/chat/completions，并支持局域网自定义端口。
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
                {provider.supportsVision
                  ? '省流和追问时默认附带主楼/指定楼层配图（最多 2 张）；追问相册传图最多 10 张'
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
        onRequestClose={() => setModelPickerOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={{ flex: 1 }} onPress={() => setModelPickerOpen(false)} />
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
              <Pressable onPress={() => setModelPickerOpen(false)} hitSlop={8}>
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
                style={[styles.fetchBtn, { backgroundColor: palette.accent }]}
              >
                {fetchingModels ? (
                  <ActivityIndicator size="small" color={palette.accentText} />
                ) : (
                  <Text style={[styles.fetchBtnText, { color: palette.accentText }]}>↻ 拉取列表</Text>
                )}
              </Pressable>
            </View>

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
                          setModelPickerOpen(false);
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

              <Text style={[styles.groupHeader, { color: palette.textMuted }]}>
                预设 / 已拉取模型
              </Text>
              {mergedAvailableModels.others.length === 0 ? (
                <Text style={[styles.emptySearchText, { color: palette.textMuted }]}>
                  未找到匹配模型，可直接关闭弹窗在唯一输入框中手填任意模型 ID。
                </Text>
              ) : (
                mergedAvailableModels.others.map((m) => {
                  const selected = m === activeModel;
                  return (
                    <Pressable
                      key={`opt_${m}`}
                      onPress={() => {
                        updateCurrentSlot({ model: m });
                        setModelPickerOpen(false);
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
