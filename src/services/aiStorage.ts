import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import {
  DEFAULT_AI_PROFILES,
  getActiveRoute,
  getProviderById,
  makeSlotKey,
  type AiBillingRoute,
  type AiProtocol,
  type AiProviderDefinition,
  type AiProviderId,
  type AiSavedProfile,
} from '../constants/aiProviders';
import type { AiImageInput, AiRuntimeEndpoint } from './aiAssistant';

const STORAGE_KEY = 'tieba_ai_assistant_config_v1';

export interface AiSlotConfig {
  apiKey: string;
  customUrl?: string;
  model: string;
  recentModels: string[];
  fetchedModels: string[];
  lastVerifiedAt?: number;
}

export interface AiAssistantConfig {
  enabled: boolean;
  activeProviderId: AiProviderId;
  activeProfileId: string | null;
  floorLimit: number;
  autoVision: boolean;
  selectedRoutes: Record<string, string>;
  slots: Record<string, AiSlotConfig>;
  profiles: AiSavedProfile[];
}

export interface EffectiveAiRuntime extends AiRuntimeEndpoint {
  provider: AiProviderDefinition;
  route: AiBillingRoute | null;
  slotKey: string;
  slot: AiSlotConfig;
  supportsVision: boolean;
  isConfigured: boolean;
  displayLabel: string;
  shortLabel: string;
}

export function createDefaultAiConfig(): AiAssistantConfig {
  return {
    enabled: true,
    activeProviderId: 'google_ai_studio',
    activeProfileId: 'builtin_google',
    floorLimit: 50,
    autoVision: true,
    selectedRoutes: {
      volcengine: 'plan',
      zhipu: 'coding',
      minimax: 'cn_token_plan',
      qwen: 'payg',
      moonshot: 'payg',
    },
    slots: {},
    profiles: [...DEFAULT_AI_PROFILES],
  };
}

function clampFloorLimit(raw: number): number {
  if (!Number.isFinite(raw)) return 50;
  return Math.max(20, Math.min(150, Math.round(raw / 10) * 10));
}

function mergeHydratedConfig(raw: unknown): AiAssistantConfig {
  const base = createDefaultAiConfig();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const provider = getProviderById(
    typeof obj.activeProviderId === 'string' ? obj.activeProviderId : base.activeProviderId
  );

  const savedProfiles = Array.isArray(obj.profiles)
    ? (obj.profiles as AiSavedProfile[]).filter(
        (p) => p && typeof p.id === 'string' && typeof p.name === 'string'
      )
    : [];
  const existingIds = new Set(savedProfiles.map((p) => p.id));
  const mergedProfiles = [
    ...DEFAULT_AI_PROFILES.filter((d) => !existingIds.has(d.id)),
    ...savedProfiles,
  ];

  const slots: Record<string, AiSlotConfig> = {};
  if (obj.slots && typeof obj.slots === 'object') {
    for (const [k, v] of Object.entries(obj.slots as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const sv = v as Record<string, unknown>;
      slots[k] = {
        apiKey: typeof sv.apiKey === 'string' ? sv.apiKey : '',
        customUrl: typeof sv.customUrl === 'string' ? sv.customUrl : undefined,
        model: typeof sv.model === 'string' ? sv.model : '',
        recentModels: Array.isArray(sv.recentModels)
          ? sv.recentModels.filter((m): m is string => typeof m === 'string' && Boolean(m.trim()))
          : [],
        fetchedModels: Array.isArray(sv.fetchedModels)
          ? sv.fetchedModels.filter((m): m is string => typeof m === 'string' && Boolean(m.trim()))
          : [],
        lastVerifiedAt: typeof sv.lastVerifiedAt === 'number' ? sv.lastVerifiedAt : undefined,
      };
    }
  }

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : base.enabled,
    activeProviderId: provider.id,
    activeProfileId:
      typeof obj.activeProfileId === 'string' || obj.activeProfileId === null
        ? obj.activeProfileId
        : base.activeProfileId,
    floorLimit: clampFloorLimit(Number(obj.floorLimit)),
    autoVision: typeof obj.autoVision === 'boolean' ? obj.autoVision : base.autoVision,
    selectedRoutes: {
      ...base.selectedRoutes,
      ...(obj.selectedRoutes && typeof obj.selectedRoutes === 'object'
        ? (obj.selectedRoutes as Record<string, string>)
        : {}),
    },
    slots,
    profiles: mergedProfiles,
  };
}

let currentConfig: AiAssistantConfig = createDefaultAiConfig();
let hydrated = false;
let hydratePromise: Promise<AiAssistantConfig> | null = null;
const listeners = new Set<(cfg: AiAssistantConfig) => void>();

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn(currentConfig);
    } catch {
      // ignore subscriber errors
    }
  }
}

export async function hydrateAiConfig(): Promise<AiAssistantConfig> {
  if (hydrated) return currentConfig;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        currentConfig = mergeHydratedConfig(JSON.parse(raw));
      }
    } catch {
      currentConfig = createDefaultAiConfig();
    } finally {
      hydrated = true;
      notifyListeners();
    }
    return currentConfig;
  })();
  return hydratePromise;
}

export function getAiConfigSnapshot(): AiAssistantConfig {
  return currentConfig;
}

export async function updateAiConfig(
  updater: (prev: AiAssistantConfig) => AiAssistantConfig
): Promise<AiAssistantConfig> {
  const next = updater(currentConfig);
  currentConfig = next;
  hydrated = true;
  notifyListeners();
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage write failures
  }
  return next;
}

export function useAiConfig(): {
  config: AiAssistantConfig;
  runtime: EffectiveAiRuntime;
  ready: boolean;
  updateConfig: (updater: (prev: AiAssistantConfig) => AiAssistantConfig) => Promise<AiAssistantConfig>;
} {
  const [state, setState] = useState<AiAssistantConfig>(currentConfig);
  const [ready, setReady] = useState<boolean>(hydrated);

  useEffect(() => {
    const onChange = (next: AiAssistantConfig) => setState(next);
    listeners.add(onChange);
    if (!hydrated) {
      hydrateAiConfig().then((cfg) => {
        setState(cfg);
        setReady(true);
      });
    } else {
      setState(currentConfig);
      setReady(true);
    }
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const runtime = resolveEffectiveAiRuntime(state);
  return { config: state, runtime, ready, updateConfig: updateAiConfig };
}

export function getSlotForConfig(
  config: AiAssistantConfig,
  providerId: AiProviderId,
  routeId?: string | null
): AiSlotConfig {
  const provider = getProviderById(providerId);
  const key = makeSlotKey(providerId, routeId);
  const existing = config.slots[key];
  if (existing) {
    return {
      ...existing,
      model: existing.model || provider.models[0] || '',
    };
  }
  return {
    apiKey: '',
    model: provider.models[0] || '',
    recentModels: [],
    fetchedModels: [],
  };
}

export function resolveEffectiveAiRuntime(config: AiAssistantConfig): EffectiveAiRuntime {
  const provider = getProviderById(config.activeProviderId);
  const route = getActiveRoute(provider, config.selectedRoutes[provider.id]);
  const slotKey = makeSlotKey(provider.id, route?.id);
  const slot = getSlotForConfig(config, provider.id, route?.id);

  const protocol: AiProtocol = route ? route.protocol : provider.protocol;
  const defaultUrl = route ? route.baseUrl : provider.defaultBaseUrl;
  const baseUrl = (slot.customUrl && slot.customUrl.trim()) || defaultUrl;
  const apiKey = slot.apiKey.trim();
  const model = slot.model.trim() || provider.models[0] || '';
  const isConfigured = Boolean(baseUrl && model && (apiKey || provider.keyOptional));
  const routeSuffix = route ? `(${route.shortTag})` : '';
  const shortLabel = `${provider.shortName}${routeSuffix} · ${model || '未选模型'}`;
  const displayLabel = `${provider.name}${route ? ` · ${route.shortTag}` : ''}`;

  return {
    provider,
    route,
    slotKey,
    slot,
    protocol,
    baseUrl,
    apiKey,
    model,
    keyOptional: provider.keyOptional,
    supportsVision: provider.supportsVision,
    isConfigured,
    displayLabel,
    shortLabel,
  };
}

export async function recordVerifiedModel(
  slotKey: string,
  model: string,
  providerId: AiProviderId
): Promise<void> {
  const cleanModel = model.trim();
  if (!cleanModel) return;
  const provider = getProviderById(providerId);
  await updateAiConfig((prev) => {
    const existing = prev.slots[slotKey] || {
      apiKey: '',
      model: cleanModel,
      recentModels: [],
      fetchedModels: [],
    };
    const nextRecent = [
      cleanModel,
      ...existing.recentModels.filter((m) => m !== cleanModel),
    ].slice(0, 12);
    return {
      ...prev,
      slots: {
        ...prev.slots,
        [slotKey]: {
          ...existing,
          model: existing.model || provider.models[0] || cleanModel,
          recentModels: nextRecent,
          lastVerifiedAt: Date.now(),
        },
      },
    };
  });
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const c = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < len ? B64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < len ? B64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

export async function fetchImagesAsBase64(
  urls: string[],
  opts?: { referer?: string; maxImages?: number; maxBytesPerImage?: number }
): Promise<AiImageInput[]> {
  const limit = opts?.maxImages ?? 2;
  const maxBytes = opts?.maxBytesPerImage ?? 2_200_000;
  const uniqueUrls = Array.from(
    new Set(urls.map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u)))
  ).slice(0, limit);

  const results: AiImageInput[] = [];
  for (const url of uniqueUrls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const headers: Record<string, string> = {};
      if (opts?.referer) headers.Referer = opts.referer;
      const resp = await fetch(url, { headers, signal: controller.signal });
      if (!resp.ok) continue;
      const contentType = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      if (!contentType.startsWith('image/')) continue;
      const buf = await resp.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > maxBytes) continue;
      const base64 = uint8ArrayToBase64(new Uint8Array(buf));
      results.push({ mimeType: contentType, base64 });
    } catch {
      // Skip unreachable or oversized images gracefully
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}
