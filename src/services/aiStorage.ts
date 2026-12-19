import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import {
  clampAiFloorLimit,
  DEFAULT_AI_PROFILES,
  getActiveRoute,
  getProviderById,
  makeSlotKey,
  resolveSlotModelValue,
  stripLegacyBuiltInProfiles,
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
    activeProfileId: null,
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

function mergeHydratedConfig(raw: unknown): AiAssistantConfig {
  const base = createDefaultAiConfig();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const provider = getProviderById(
    typeof obj.activeProviderId === 'string' ? obj.activeProviderId : base.activeProviderId
  );

  const savedProfiles = Array.isArray(obj.profiles)
    ? stripLegacyBuiltInProfiles(obj.profiles as AiSavedProfile[])
    : [];
  const mergedProfiles = [...savedProfiles];
  const validProfileIds = new Set(mergedProfiles.map((p) => p.id));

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

  const nextActiveProfileId =
    typeof obj.activeProfileId === 'string' && validProfileIds.has(obj.activeProfileId)
      ? obj.activeProfileId
      : null;

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : base.enabled,
    activeProviderId: provider.id,
    activeProfileId: nextActiveProfileId,
    floorLimit:
      typeof obj.floorLimit === 'number'
        ? clampAiFloorLimit(obj.floorLimit)
        : base.floorLimit,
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
      model: resolveSlotModelValue(existing.model, provider.models[0] || ''),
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
  const model = slot.model.trim();
  const isConfigured = Boolean(baseUrl && model && (apiKey || provider.keyOptional));
  const routeSuffix = route ? `(${route.shortTag})` : '';
  const shortLabel = `${provider.shortName}${routeSuffix} · ${model || '未填写模型'}`;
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
  _providerId: AiProviderId
): Promise<void> {
  const cleanModel = model.trim();
  if (!cleanModel) return;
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
          model: existing.model.trim() || cleanModel,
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

function detectImageMimeFromBytes(bytes: Uint8Array, url: string, headerMime: string): string | null {
  if (bytes.length < 4) return null;
  // Magic byte verification prevents HTML error pages from being sent as fake images
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (headerMime.startsWith('image/')) return headerMime;
  if (!headerMime || headerMime === 'application/octet-stream') {
    const clean = url.split('?')[0].toLowerCase();
    if (clean.endsWith('.png')) return 'image/png';
    if (clean.endsWith('.webp')) return 'image/webp';
    if (clean.endsWith('.gif')) return 'image/gif';
    if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  }
  return null;
}

function isCommunityRefererHost(url: string, referer?: string): boolean {
  if (!referer) return false;
  const m = url.match(/^https?:\/\/([^/]+)/i);
  if (!m) return false;
  const host = m[1].toLowerCase();
  if (referer.includes('baidu.com')) {
    return host.endsWith('.baidu.com') || host.endsWith('.bdimg.com') || host.endsWith('.bcebos.com');
  }
  if (referer.includes('nga.cn')) {
    return host === 'img.nga.cn' || host.endsWith('.nga.cn') || host.endsWith('.ngabbs.com') || host.endsWith('.178.com');
  }
  return false;
}

async function fetchSingleImageAsBase64(
  rawUrl: string,
  opts: { referer?: string; maxBytes: number; timeoutMs: number }
): Promise<{ input: AiImageInput; byteLength: number } | null> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) return null;

  const isOwnedHost = isCommunityRefererHost(url, opts.referer);
  const attempts: Array<{ uri: string; referer?: string }> = [];
  if (isOwnedHost && opts.referer) {
    attempts.push({ uri: url, referer: opts.referer });
    attempts.push({ uri: url });
  } else {
    // External hosts (Weibo/Bilibili/etc.): try WITHOUT Referer first to avoid hotlink 403
    attempts.push({ uri: url });
    if (opts.referer) attempts.push({ uri: url, referer: opts.referer });
  }

  for (const attempt of attempts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      const headers: Record<string, string> = {};
      if (attempt.referer) headers.Referer = attempt.referer;
      const resp = await fetch(attempt.uri, { headers, signal: controller.signal });
      if (!resp.ok) continue;
      const headerMime = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const buf = await resp.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > opts.maxBytes) continue;
      const bytes = new Uint8Array(buf);
      const mimeType = detectImageMimeFromBytes(bytes, attempt.uri, headerMime);
      if (!mimeType) continue;
      return {
        input: { mimeType, base64: uint8ArrayToBase64(bytes) },
        byteLength: buf.byteLength,
      };
    } catch {
      // Try next candidate
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function fetchLabeledImagesAsBase64(
  items: Array<{ url: string; label: string }>,
  opts?: {
    referer?: string;
    maxImages?: number;
    maxBytesPerImage?: number;
    maxTotalBytes?: number;
    timeoutMs?: number;
  }
): Promise<{ images: AiImageInput[]; labels: string[]; failedCount: number }> {
  const limit = opts?.maxImages ?? 12;
  const maxBytes = opts?.maxBytesPerImage ?? 4_500_000;
  const maxTotalBytes = opts?.maxTotalBytes ?? 12_000_000;
  const timeoutMs = opts?.timeoutMs ?? 10000;

  const deduped: Array<{ url: string; label: string }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    const u = item.url.trim();
    if (!/^https?:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    deduped.push({ url: u, label: item.label });
    if (deduped.length >= limit) break;
  }

  const fetched = new Array<{ input: AiImageInput; byteLength: number; label: string } | null>(
    deduped.length
  ).fill(null);

  const concurrency = 4;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, deduped.length) }, async () => {
    while (cursor < deduped.length) {
      const idx = cursor++;
      const res = await fetchSingleImageAsBase64(deduped[idx].url, {
        referer: opts?.referer,
        maxBytes,
        timeoutMs,
      });
      if (res) {
        fetched[idx] = { ...res, label: deduped[idx].label };
      }
    }
  });
  await Promise.all(workers);

  const images: AiImageInput[] = [];
  const labels: string[] = [];
  let totalBytes = 0;
  let failedCount = 0;

  for (const entry of fetched) {
    if (!entry) {
      failedCount += 1;
      continue;
    }
    if (totalBytes + entry.byteLength > maxTotalBytes && images.length > 0) {
      continue;
    }
    totalBytes += entry.byteLength;
    images.push(entry.input);
    labels.push(entry.label);
  }

  return { images, labels, failedCount };
}

export async function fetchImagesAsBase64(
  urls: string[],
  opts?: { referer?: string; maxImages?: number; maxBytesPerImage?: number }
): Promise<AiImageInput[]> {
  const res = await fetchLabeledImagesAsBase64(
    urls.map((url, idx) => ({ url, label: `图${idx + 1}` })),
    opts
  );
  return res.images;
}
