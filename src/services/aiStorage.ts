import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';

import {
  deleteSecureItemNative,
  getSecureItemNative,
  isSecureStorageAvailable,
  setSecureItemNative,
} from '../../modules/tieba-cookie-bridge';
import {
  clampAiFloorLimit,
  DEFAULT_AI_PROFILES,
  getActiveRoute,
  getProfileSlotKey,
  getProviderById,
  getRouteModels,
  isModelVisionCapable,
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
const SECRET_KEYS_STORAGE_KEY = 'tieba_ai_secret_keys_v1';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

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

function canUseSecureStorage(): boolean {
  try {
    const flag = isSecureStorageAvailable as boolean | (() => boolean);
    return typeof flag === 'function' ? Boolean(flag()) : Boolean(flag);
  } catch {
    return false;
  }
}

function parseSecretKeyMap(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function extractSecretKeyMap(config: AiAssistantConfig): Record<string, string> {
  const secrets: Record<string, string> = {};
  for (const [k, slot] of Object.entries(config.slots)) {
    if (slot && typeof slot.apiKey === 'string' && slot.apiKey.length > 0) {
      secrets[k] = slot.apiKey;
    }
  }
  return secrets;
}

function stripApiKeysForAsyncStorage(config: AiAssistantConfig): AiAssistantConfig {
  const sanitizedSlots: Record<string, AiSlotConfig> = {};
  for (const [k, slot] of Object.entries(config.slots)) {
    if (!slot) continue;
    sanitizedSlots[k] = {
      ...slot,
      apiKey: '',
    };
  }
  return {
    ...config,
    slots: sanitizedSlots,
  };
}

function mergeHydratedConfig(
  raw: unknown,
  secretMap?: Record<string, string>
): {
  config: AiAssistantConfig;
  hadLegacyPlaintextKeys: boolean;
} {
  const base = createDefaultAiConfig();
  if (!raw || typeof raw !== 'object') {
    const emptyCfg = { ...base };
    if (secretMap) {
      for (const [slotKey, secretKey] of Object.entries(secretMap)) {
        emptyCfg.slots[slotKey] = {
          apiKey: secretKey,
          model: '',
          recentModels: [],
          fetchedModels: [],
        };
      }
    }
    return { config: emptyCfg, hadLegacyPlaintextKeys: false };
  }
  const obj = raw as Record<string, unknown>;

  const provider = getProviderById(
    typeof obj.activeProviderId === 'string' ? obj.activeProviderId : base.activeProviderId
  );

  const savedProfiles = Array.isArray(obj.profiles)
    ? stripLegacyBuiltInProfiles(obj.profiles as AiSavedProfile[]).map((p) => ({
        ...p,
        slotKey:
          typeof p.slotKey === 'string' && p.slotKey.trim()
            ? p.slotKey.trim()
            : undefined,
      }))
    : [];
  const mergedProfiles = [...savedProfiles];
  const validProfileIds = new Set(mergedProfiles.map((p) => p.id));

  let hadLegacyPlaintextKeys = false;
  const slots: Record<string, AiSlotConfig> = {};
  if (obj.slots && typeof obj.slots === 'object') {
    for (const [k, v] of Object.entries(obj.slots as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const sv = v as Record<string, unknown>;
      const apiKey = typeof sv.apiKey === 'string' ? sv.apiKey : '';
      if (apiKey.length > 0) {
        hadLegacyPlaintextKeys = true;
      }
      slots[k] = {
        apiKey,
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

  // Overlay encrypted keys BEFORE legacy profile slot migration so migrated legacy profiles
  // inherit the real base-slot API key instead of empty stripped placeholders.
  if (secretMap) {
    for (const [slotKey, secretKey] of Object.entries(secretMap)) {
      const existing = slots[slotKey];
      if (existing) {
        existing.apiKey = secretKey;
      } else {
        slots[slotKey] = {
          apiKey: secretKey,
          model: '',
          recentModels: [],
          fetchedModels: [],
        };
      }
    }
  }

  const nextActiveProfileId =
    typeof obj.activeProfileId === 'string' && validProfileIds.has(obj.activeProfileId)
      ? obj.activeProfileId
      : null;

  const hydratedConfig: AiAssistantConfig = {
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

  return {
    config: migrateLegacyProfileSlots(hydratedConfig),
    hadLegacyPlaintextKeys,
  };
}

function resolveProfileRouteId(
  provider: AiProviderDefinition,
  routeId?: string | null
): string | undefined {
  if (!provider.routes || provider.routes.length === 0) return undefined;
  return getActiveRoute(provider, routeId || provider.defaultRouteId)?.id;
}

function resolveProfileSlotKey(
  profile: Pick<AiSavedProfile, 'id' | 'providerId' | 'routeId' | 'slotKey'>,
  resolvedRouteId?: string
): string {
  if (typeof profile.slotKey === 'string' && profile.slotKey.trim()) {
    return profile.slotKey.trim();
  }
  return makeSlotKey(profile.providerId, profile.routeId || resolvedRouteId, profile.id);
}

function migrateLegacyProfileSlots(config: AiAssistantConfig): AiAssistantConfig {
  if (config.profiles.length === 0) return config;

  let profilesChanged = false;
  let slotsChanged = false;
  const nextSlots: Record<string, AiSlotConfig> = { ...config.slots };

  const nextProfiles = config.profiles.map((prof) => {
    const targetProvider = getProviderById(prof.providerId);
    const hasRoutes = Boolean(targetProvider.routes && targetProvider.routes.length > 0);
    const targetRouteId = hasRoutes
      ? resolveProfileRouteId(targetProvider, prof.routeId)
      : undefined;
    const assignedSlotKey = resolveProfileSlotKey(prof, targetRouteId);

    const needsProfileUpdate =
      prof.slotKey !== assignedSlotKey ||
      (hasRoutes && !prof.routeId && Boolean(targetRouteId));
    const updatedProf: AiSavedProfile = needsProfileUpdate
      ? {
          ...prof,
          ...(hasRoutes && !prof.routeId && targetRouteId ? { routeId: targetRouteId } : {}),
          slotKey: assignedSlotKey,
        }
      : prof;
    if (updatedProf !== prof) profilesChanged = true;

    if (!nextSlots[assignedSlotKey]) {
      const baseKey = makeSlotKey(targetProvider.id, targetRouteId);
      const legacyKey = getProfileSlotKey(prof);
      const sourceSlot = nextSlots[legacyKey] || nextSlots[baseKey];
      if (sourceSlot || prof.model || prof.customUrl !== undefined) {
        nextSlots[assignedSlotKey] = {
          apiKey: sourceSlot?.apiKey || '',
          customUrl: prof.customUrl !== undefined ? prof.customUrl : sourceSlot?.customUrl,
          model: prof.model || sourceSlot?.model || '',
          recentModels: sourceSlot ? [...sourceSlot.recentModels] : [],
          fetchedModels: sourceSlot ? [...sourceSlot.fetchedModels] : [],
          lastVerifiedAt: sourceSlot?.lastVerifiedAt,
        };
        slotsChanged = true;
      }
    }

    return updatedProf;
  });

  if (!profilesChanged && !slotsChanged) return config;
  return {
    ...config,
    profiles: profilesChanged ? nextProfiles : config.profiles,
    slots: slotsChanged ? nextSlots : config.slots,
  };
}

function getActiveProfileForProvider(
  config: AiAssistantConfig,
  providerId: AiProviderId,
  routeId?: string | null
): AiSavedProfile | null {
  if (!config.activeProfileId) return null;
  const profile = config.profiles.find((p) => p.id === config.activeProfileId);
  if (!profile || profile.providerId !== providerId) return null;
  const provider = getProviderById(providerId);
  if (provider.routes && provider.routes.length > 0) {
    const resolvedRouteId = getActiveRoute(
      provider,
      routeId || config.selectedRoutes[provider.id]
    )?.id;
    const profileRouteId = resolveProfileRouteId(provider, profile.routeId);
    if (profileRouteId !== resolvedRouteId) return null;
  }
  return profile;
}

function ensureProfileSlotIsolation(
  prev: AiAssistantConfig,
  next: AiAssistantConfig
): AiAssistantConfig {
  const prevProfileIds = new Set(prev.profiles.map((p) => p.id));
  let profilesChanged = false;
  let slotsChanged = false;
  const nextSlots: Record<string, AiSlotConfig> = { ...next.slots };

  const prevProvider = getProviderById(prev.activeProviderId);
  const prevRoute = getActiveRoute(prevProvider, prev.selectedRoutes[prevProvider.id]);
  const prevActiveProfile = getActiveProfileForProvider(prev, prevProvider.id, prevRoute?.id);
  const prevActiveSlotKey = prevActiveProfile
    ? resolveProfileSlotKey(prevActiveProfile, prevRoute?.id)
    : makeSlotKey(prevProvider.id, prevRoute?.id);

  const nextProfiles = next.profiles.map((prof) => {
    const isNew = !prevProfileIds.has(prof.id);
    const targetProvider = getProviderById(prof.providerId);
    const hasRoutes = Boolean(targetProvider.routes && targetProvider.routes.length > 0);
    // Legacy profiles (!isNew) with missing routeId must fall back to provider.defaultRouteId
    // rather than whatever route the user currently selected.
    const targetRouteId = hasRoutes
      ? getActiveRoute(
          targetProvider,
          isNew
            ? prof.routeId || next.selectedRoutes[targetProvider.id] || targetProvider.defaultRouteId
            : prof.routeId || targetProvider.defaultRouteId
        )?.id
      : undefined;
    const assignedSlotKey = resolveProfileSlotKey(prof, targetRouteId);

    if (!isNew && prof.slotKey === assignedSlotKey && nextSlots[assignedSlotKey]) {
      return prof;
    }

    const needsProfileUpdate =
      prof.slotKey !== assignedSlotKey ||
      (hasRoutes && !prof.routeId && Boolean(targetRouteId));
    const updatedProf: AiSavedProfile = needsProfileUpdate
      ? {
          ...prof,
          ...(hasRoutes && !prof.routeId && targetRouteId ? { routeId: targetRouteId } : {}),
          slotKey: assignedSlotKey,
        }
      : prof;
    if (updatedProf !== prof) profilesChanged = true;

    if (!nextSlots[assignedSlotKey]) {
      const baseKey = makeSlotKey(targetProvider.id, targetRouteId);
      const legacyKey = getProfileSlotKey(prof);
      const sameActiveTarget =
        isNew &&
        prev.activeProviderId === targetProvider.id &&
        (!hasRoutes || prevRoute?.id === targetRouteId);
      const sourceSlot =
        (sameActiveTarget
          ? nextSlots[prevActiveSlotKey] || prev.slots[prevActiveSlotKey]
          : undefined) ||
        nextSlots[legacyKey] ||
        prev.slots[legacyKey] ||
        nextSlots[baseKey] ||
        prev.slots[baseKey];

      nextSlots[assignedSlotKey] = {
        apiKey: sourceSlot?.apiKey || '',
        customUrl: prof.customUrl !== undefined ? prof.customUrl : sourceSlot?.customUrl,
        model: isNew ? prof.model : prof.model || sourceSlot?.model || '',
        recentModels: sourceSlot ? [...sourceSlot.recentModels] : [],
        fetchedModels: sourceSlot ? [...sourceSlot.fetchedModels] : [],
        lastVerifiedAt: sourceSlot?.lastVerifiedAt,
      };
      slotsChanged = true;
    }

    return updatedProf;
  });

  if (!profilesChanged && !slotsChanged) return next;
  return {
    ...next,
    profiles: profilesChanged ? nextProfiles : next.profiles,
    slots: slotsChanged ? nextSlots : next.slots,
  };
}

let currentConfig: AiAssistantConfig = createDefaultAiConfig();
let hydrated = false;
let hydrateReadFailed = false;
let hydratePromise: Promise<AiAssistantConfig> | null = null;
let persistQueue: Promise<void> = Promise.resolve();
let pendingPreHydrateUpdates = 0;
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

async function persistConfigToStorage(config: AiAssistantConfig): Promise<void> {
  if (canUseSecureStorage()) {
    const secrets = extractSecretKeyMap(config);
    if (Object.keys(secrets).length === 0) {
      await deleteSecureItemNative(SECRET_KEYS_STORAGE_KEY).catch(() => false);
      await AsyncStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(stripApiKeysForAsyncStorage(config))
      );
      return;
    }

    const secureSaved = await setSecureItemNative(
      SECRET_KEYS_STORAGE_KEY,
      JSON.stringify(secrets)
    ).catch(() => false);

    if (!secureSaved) {
      // KeyStore write failed: NEVER call stripApiKeysForAsyncStorage / AsyncStorage.setItem
      // so any legacy plaintext key still remaining in AsyncStorage is not erased.
      return;
    }

    // Never persist plaintext keys to AsyncStorage once encrypted copy is safely saved
    await AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(stripApiKeysForAsyncStorage(config))
    );
    return;
  }

  // Non-native / unit test smooth fallback
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

export async function hydrateAiConfig(): Promise<AiAssistantConfig> {
  if (hydrated) return currentConfig;
  if (hydratePromise) return hydratePromise;

  const task = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const useSecure = canUseSecureStorage();
      let secretMap: Record<string, string> = {};
      if (useSecure) {
        const rawSecrets = await getSecureItemNative(SECRET_KEYS_STORAGE_KEY);
        secretMap = parseSecretKeyMap(rawSecrets);
      }

      let parsedRaw: unknown = null;
      let hadCorruptedJson = false;
      if (raw) {
        try {
          parsedRaw = JSON.parse(raw);
        } catch {
          // Corrupted JSON on disk: never overwrite disk during hydrate,
          // but allow subsequent explicit user edits to recover cleanly.
          hadCorruptedJson = true;
        }
      }

      const { config: merged, hadLegacyPlaintextKeys } = mergeHydratedConfig(
        parsedRaw,
        useSecure ? secretMap : undefined
      );

      if (useSecure) {
        // Auto-migrate legacy plaintext keys from AsyncStorage into AndroidKeyStore & scrub plaintext copy
        if (hadLegacyPlaintextKeys && !hadCorruptedJson) {
          const combinedSecrets = {
            ...extractSecretKeyMap(merged),
            ...secretMap,
          };
          for (const [slotKey, secretKey] of Object.entries(combinedSecrets)) {
            if (merged.slots[slotKey]) {
              merged.slots[slotKey].apiKey = secretKey;
            }
          }
          const migrated = await setSecureItemNative(
            SECRET_KEYS_STORAGE_KEY,
            JSON.stringify(combinedSecrets)
          ).catch(() => false);
          if (migrated) {
            await AsyncStorage.setItem(
              STORAGE_KEY,
              JSON.stringify(stripApiKeysForAsyncStorage(merged))
            ).catch(() => undefined);
          }
        }
      }

      currentConfig = merged;
      hydrateReadFailed = false;
      hydrated = true;
      notifyListeners();
      return currentConfig;
    } catch {
      // Storage read failed: NEVER overwrite disk with empty defaults
      hydrateReadFailed = true;
      return currentConfig;
    } finally {
      if (!hydrated) {
        hydratePromise = null;
      }
    }
  })();

  hydratePromise = task;
  return task;
}

export function getAiConfigSnapshot(): AiAssistantConfig {
  return currentConfig;
}

export function updateAiConfig(
  updater: (prev: AiAssistantConfig) => AiAssistantConfig
): Promise<AiAssistantConfig> {
  // Fast synchronous state update when cleanly hydrated and no pre-hydration updates are queued,
  // while strictly serializing disk writes on persistQueue.
  if (hydrated && !hydrateReadFailed && pendingPreHydrateUpdates === 0) {
    let next: AiAssistantConfig;
    try {
      next = ensureProfileSlotIsolation(currentConfig, updater(currentConfig));
    } catch (err) {
      return Promise.reject(err);
    }
    currentConfig = next;
    notifyListeners();
    const writeTask = persistQueue
      .then(() => persistConfigToStorage(currentConfig))
      .catch(() => undefined);
    persistQueue = writeTask;
    return writeTask.then(() => next);
  }

  pendingPreHydrateUpdates += 1;
  const queuedTask = persistQueue.then(
    async () => {
      try {
        if (!hydrated) {
          await hydrateAiConfig();
        }
        const prev = currentConfig;
        const next = ensureProfileSlotIsolation(prev, updater(prev));
        currentConfig = next;
        notifyListeners();
        if (!hydrateReadFailed) {
          await persistConfigToStorage(next).catch(() => undefined);
        }
        return next;
      } finally {
        pendingPreHydrateUpdates = Math.max(0, pendingPreHydrateUpdates - 1);
      }
    },
    async () => {
      try {
        if (!hydrated) {
          await hydrateAiConfig();
        }
        const prev = currentConfig;
        const next = ensureProfileSlotIsolation(prev, updater(prev));
        currentConfig = next;
        notifyListeners();
        if (!hydrateReadFailed) {
          await persistConfigToStorage(next).catch(() => undefined);
        }
        return next;
      } finally {
        pendingPreHydrateUpdates = Math.max(0, pendingPreHydrateUpdates - 1);
      }
    }
  );
  persistQueue = queuedTask.then(
    () => undefined,
    () => undefined
  );
  return queuedTask;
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
    let mounted = true;
    const onChange = (next: AiAssistantConfig) => {
      if (mounted) setState(next);
    };
    listeners.add(onChange);
    if (!hydrated) {
      hydrateAiConfig()
        .then((cfg) => {
          if (!mounted) return;
          setState(cfg);
          setReady(true);
        })
        .catch(() => {
          if (mounted) setReady(true);
        });
    } else {
      setState(currentConfig);
      setReady(true);
    }
    return () => {
      mounted = false;
      listeners.delete(onChange);
    };
  }, []);

  const runtime = useMemo(() => resolveEffectiveAiRuntime(state), [state]);
  return { config: state, runtime, ready, updateConfig: updateAiConfig };
}

export function getSlotForConfig(
  config: AiAssistantConfig,
  providerId: AiProviderId,
  routeId?: string | null,
  explicitSlotKey?: string | null
): AiSlotConfig {
  const provider = getProviderById(providerId);
  const route = getActiveRoute(provider, routeId || config.selectedRoutes[provider.id]);
  const routeModels = getRouteModels(provider, route);
  const defaultModel = routeModels[0] || provider.models[0] || '';

  const baseKey = makeSlotKey(provider.id, route?.id);
  const activeProfile = getActiveProfileForProvider(config, provider.id, route?.id);
  const trimmedExplicit = explicitSlotKey && explicitSlotKey.trim() ? explicitSlotKey.trim() : '';

  const matchedProfile = trimmedExplicit
    ? activeProfile &&
      (resolveProfileSlotKey(activeProfile, route?.id) === trimmedExplicit ||
        getProfileSlotKey(activeProfile) === trimmedExplicit)
      ? activeProfile
      : config.profiles.find((p) => {
          if (p.providerId !== provider.id) return false;
          const pRouteId = resolveProfileRouteId(provider, p.routeId);
          return (
            resolveProfileSlotKey(p, pRouteId) === trimmedExplicit ||
            getProfileSlotKey(p) === trimmedExplicit
          );
        }) || null
    : activeProfile;

  const resolvedKey =
    trimmedExplicit ||
    (matchedProfile ? resolveProfileSlotKey(matchedProfile, route?.id) : baseKey);

  const existing = config.slots[resolvedKey];
  if (existing) {
    return {
      ...existing,
      model: resolveSlotModelValue(existing.model, defaultModel),
    };
  }

  // Legacy profile fallback: before dedicated profile slot is populated, seed from base slot
  if (matchedProfile && resolvedKey !== baseKey) {
    const fallbackRoute = getActiveRoute(
      provider,
      routeId || matchedProfile.routeId || config.selectedRoutes[provider.id]
    );
    const fallbackBaseKey = makeSlotKey(provider.id, fallbackRoute?.id);
    const legacyKey = getProfileSlotKey(matchedProfile);
    const baseSlot = config.slots[legacyKey] || config.slots[fallbackBaseKey];
    if (baseSlot) {
      return {
        ...baseSlot,
        model: matchedProfile.model || resolveSlotModelValue(baseSlot.model, defaultModel),
        customUrl:
          matchedProfile.customUrl !== undefined ? matchedProfile.customUrl : baseSlot.customUrl,
      };
    }
    return {
      apiKey: '',
      model: matchedProfile.model || defaultModel,
      customUrl: matchedProfile.customUrl,
      recentModels: [],
      fetchedModels: [],
    };
  }

  return {
    apiKey: '',
    model: defaultModel,
    recentModels: [],
    fetchedModels: [],
  };
}

export function applyProfileToConfig(
  config: AiAssistantConfig,
  profileId: string
): AiAssistantConfig {
  const prof = config.profiles.find((p) => p.id === profileId);
  if (!prof) return config;

  const provider = getProviderById(prof.providerId);
  const hasRoutes = Boolean(provider.routes && provider.routes.length > 0);
  const route = hasRoutes ? getActiveRoute(provider, prof.routeId || provider.defaultRouteId) : null;
  const resolvedRouteId = route?.id;
  const assignedSlotKey = resolveProfileSlotKey(prof, resolvedRouteId);

  const nextRoutes =
    hasRoutes && resolvedRouteId
      ? { ...config.selectedRoutes, [provider.id]: resolvedRouteId }
      : config.selectedRoutes;

  const needsProfileUpdate =
    prof.slotKey !== assignedSlotKey ||
    (hasRoutes && !prof.routeId && Boolean(resolvedRouteId));
  const nextProfiles = needsProfileUpdate
    ? config.profiles.map((p) =>
        p.id === prof.id
          ? {
              ...p,
              ...(hasRoutes && !p.routeId && resolvedRouteId ? { routeId: resolvedRouteId } : {}),
              slotKey: assignedSlotKey,
            }
          : p
      )
    : config.profiles;

  let nextSlots = config.slots;
  if (!config.slots[assignedSlotKey]) {
    const baseKey = makeSlotKey(provider.id, resolvedRouteId);
    const legacyKey = getProfileSlotKey(prof);
    const sourceSlot = config.slots[legacyKey] || config.slots[baseKey];
    const routeModels = getRouteModels(provider, route);
    const defaultModel = routeModels[0] || provider.models[0] || '';
    nextSlots = {
      ...config.slots,
      [assignedSlotKey]: {
        apiKey: sourceSlot?.apiKey || '',
        customUrl: prof.customUrl !== undefined ? prof.customUrl : sourceSlot?.customUrl,
        model: prof.model || resolveSlotModelValue(sourceSlot?.model, defaultModel),
        recentModels: sourceSlot ? [...sourceSlot.recentModels] : [],
        fetchedModels: sourceSlot ? [...sourceSlot.fetchedModels] : [],
        lastVerifiedAt: sourceSlot?.lastVerifiedAt,
      },
    };
  }

  return {
    ...config,
    activeProviderId: provider.id,
    activeProfileId: prof.id,
    selectedRoutes: nextRoutes,
    profiles: nextProfiles,
    slots: nextSlots,
  };
}

export function updateActiveSlotInConfig(
  config: AiAssistantConfig,
  patch: Partial<AiSlotConfig>
): AiAssistantConfig {
  const runtime = resolveEffectiveAiRuntime(config);
  const nextSlot: AiSlotConfig = {
    ...runtime.slot,
    ...patch,
  };

  const activeProfile = getActiveProfileForProvider(
    config,
    runtime.provider.id,
    runtime.route?.id
  );
  let nextProfiles = config.profiles;
  if (activeProfile) {
    const shouldSyncProfile =
      activeProfile.slotKey !== runtime.slotKey ||
      (patch.model !== undefined && activeProfile.model !== nextSlot.model) ||
      ('customUrl' in patch && activeProfile.customUrl !== nextSlot.customUrl);
    if (shouldSyncProfile) {
      nextProfiles = config.profiles.map((p) =>
        p.id === activeProfile.id
          ? {
              ...p,
              slotKey: runtime.slotKey,
              model: nextSlot.model,
              customUrl: nextSlot.customUrl,
            }
          : p
      );
    }
  }

  return {
    ...config,
    profiles: nextProfiles,
    slots: {
      ...config.slots,
      [runtime.slotKey]: nextSlot,
    },
  };
}

export function resolveEffectiveAiRuntime(config: AiAssistantConfig): EffectiveAiRuntime {
  const provider = getProviderById(config.activeProviderId);
  const route = getActiveRoute(provider, config.selectedRoutes[provider.id]);
  const activeProfile = getActiveProfileForProvider(config, provider.id, route?.id);
  const slotKey = activeProfile
    ? resolveProfileSlotKey(activeProfile, route?.id)
    : makeSlotKey(provider.id, route?.id);
  const slot = getSlotForConfig(config, provider.id, route?.id, slotKey);

  const protocol: AiProtocol = route ? route.protocol : provider.protocol;
  const defaultUrl = route ? route.baseUrl : provider.defaultBaseUrl;
  const baseUrl = (slot.customUrl && slot.customUrl.trim()) || defaultUrl;
  const apiKey = slot.apiKey.trim();
  const model = slot.model.trim();
  const isConfigured = Boolean(baseUrl && model && (apiKey || provider.keyOptional));
  const routeSuffix = route ? `(${route.shortTag})` : '';
  const shortLabel = `${provider.shortName}${routeSuffix} · ${model || '未填写模型'}`;
  const displayLabel = `${provider.name}${route ? ` · ${route.shortTag}` : ''}`;
  const supportsVision = isModelVisionCapable(provider.id, model);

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
    supportsVision,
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
  const NodeBuffer = (
    globalThis as unknown as {
      Buffer?: {
        from(data: Uint8Array): { toString(encoding: string): string };
      };
    }
  ).Buffer;
  if (NodeBuffer && typeof NodeBuffer.from === 'function') {
    return NodeBuffer.from(bytes).toString('base64');
  }
  if (typeof btoa === 'function') {
    const parts: string[] = [];
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      parts.push(String.fromCharCode(...sub));
    }
    return btoa(parts.join(''));
  }
  const chunks: string[] = [];
  const len = bytes.length;
  const CHUNK_SIZE = 3072;
  for (let offset = 0; offset < len; offset += CHUNK_SIZE) {
    const end = Math.min(len, offset + CHUNK_SIZE);
    let piece = '';
    for (let i = offset; i < end; i += 3) {
      const a = bytes[i];
      const b = i + 1 < end ? bytes[i + 1] : 0;
      const c = i + 2 < end ? bytes[i + 2] : 0;
      const triplet = (a << 16) | (b << 8) | c;
      piece +=
        B64_CHARS[(triplet >> 18) & 0x3f] +
        B64_CHARS[(triplet >> 12) & 0x3f] +
        (i + 1 < end ? B64_CHARS[(triplet >> 6) & 0x3f] : '=') +
        (i + 2 < end ? B64_CHARS[triplet & 0x3f] : '=');
    }
    chunks.push(piece);
  }
  return chunks.join('');
}

function isBlockedIpv4(a: number, b: number, c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT & Alibaba metadata 100.100.100.200)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  // Intentionally allow 198.18.0.0/15 so Clash/Mihomo TUN Fake-IP traffic is not falsely blocked
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved & broadcast
  return false;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  const withoutZone = rawIp.split('%')[0].toLowerCase();
  if (!withoutZone) return null;

  let working = withoutZone;
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) to two 16-bit hex groups
  const lastColon = working.lastIndexOf(':');
  const tail = lastColon >= 0 ? working.slice(lastColon + 1) : '';
  if (tail.includes('.')) {
    const octets = tail.split('.');
    if (octets.length !== 4) return null;
    const nums = octets.map((o) => (/^(?:0|[1-9]\d{0,2})$/.test(o) ? Number(o) : -1));
    if (nums.some((n) => n < 0 || n > 255)) return null;
    const hi = ((nums[0] << 8) | nums[1]).toString(16);
    const lo = ((nums[2] << 8) | nums[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = working.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(':');
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(parseInt(p, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSide(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSide(doubleColonParts[0]);
  const right = parseSide(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(rawIp: string): boolean {
  const g = parseIpv6Groups(rawIp);
  if (!g) return true; // fail closed on unparseable IPv6
  const allZeroPrefix5 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  // ::/96 (unspecified ::, loopback ::1, and deprecated IPv4-compatible IPv6 e.g. ::7f00:1)
  if (allZeroPrefix5 && g[5] === 0) {
    return true;
  }
  // fc00::/7 (unique local)
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (link-local) & fec0::/10 (site-local)
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (multicast)
  if ((g[0] & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (documentation)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  // 100::/64 (discard-only)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;

  // ::ffff:0:0/96 (IPv4-mapped)
  if (allZeroPrefix5 && g[5] === 0xffff) {
    return isBlockedIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
  }
  // ::ffff:0:0:0/96 (IPv4-translated)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
    return isBlockedIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
  }
  // 64:ff9b:1::/48 (local-use NAT64)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;
  // 64:ff9b::/96 (NAT64)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return isBlockedIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
  }
  // 2002::/16 (6to4)
  if (g[0] === 0x2002) {
    return isBlockedIpv4(g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff);
  }
  return false;
}

export function isSafePublicImageUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return false;

  // Block local / internal / cloud-metadata hostnames
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa') ||
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host === 'instance-data'
  ) {
    return false;
  }

  // IPv6 literal check
  if (host.includes(':')) {
    return !isBlockedIpv6(host);
  }

  // Reject obfuscated single-integer / hex / octal IPv4 forms
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return false;
  }
  if (/^(?:0x[0-9a-f]+|0\d+|\d+)(?:\.(?:0x[0-9a-f]+|0\d+|\d+)){1,3}$/i.test(host)) {
    const parts = host.split('.');
    if (parts.length !== 4) return false;
    const octets: number[] = [];
    for (const p of parts) {
      if (!/^(?:0|[1-9]\d{0,2})$/.test(p)) return false;
      const n = Number(p);
      if (n < 0 || n > 255) return false;
      octets.push(n);
    }
    return !isBlockedIpv4(octets[0], octets[1], octets[2], octets[3]);
  }

  // Reject single-label intranet hostnames (e.g. http://router/a.png) and malformed dot runs
  if (!host.includes('.') || host.startsWith('.') || host.includes('..')) {
    return false;
  }

  return true;
}

function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  // Strict magic byte verification ONLY (never trust Content-Type header on mismatch)
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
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
  return null;
}

function extractNormalizedHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  } catch {
    return '';
  }
}

export function isCommunityRefererHost(url: string, referer?: string): boolean {
  if (!referer) return false;
  const host = extractNormalizedHostname(url);
  if (!host) return false;

  const refererHost = extractNormalizedHostname(referer) || referer.toLowerCase();
  if (refererHost === 'baidu.com' || refererHost.endsWith('.baidu.com')) {
    return (
      host === 'baidu.com' ||
      host.endsWith('.baidu.com') ||
      host === 'bdimg.com' ||
      host.endsWith('.bdimg.com') ||
      host === 'bcebos.com' ||
      host.endsWith('.bcebos.com')
    );
  }
  if (
    refererHost === 'nga.cn' ||
    refererHost.endsWith('.nga.cn') ||
    refererHost === 'ngabbs.com' ||
    refererHost.endsWith('.ngabbs.com')
  ) {
    return (
      host === 'nga.cn' ||
      host.endsWith('.nga.cn') ||
      host === 'ngabbs.com' ||
      host.endsWith('.ngabbs.com') ||
      host === '178.com' ||
      host.endsWith('.178.com')
    );
  }
  return false;
}

function readArrayBufferWithSignal(
  resp: Response,
  signal: AbortSignal
): Promise<ArrayBuffer> {
  if (signal.aborted) {
    return Promise.reject(new Error('Aborted'));
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const onAbort = () => reject(new Error('Aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    resp
      .arrayBuffer()
      .then((buf) => {
        signal.removeEventListener('abort', onAbort);
        resolve(buf);
      })
      .catch((err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      });
  });
}

const MAX_IMAGE_REDIRECTS = 3;

function cancelResponseBodySafe(resp: Response): void {
  try {
    const body = (resp as { body?: { cancel?: () => Promise<unknown> } }).body;
    if (body && typeof body.cancel === 'function') {
      body.cancel().catch(() => undefined);
    }
  } catch {
    // ignore body cancellation errors
  }
}

async function readBytesWithLimit(
  resp: Response,
  maxBytes: number,
  signal: AbortSignal
): Promise<Uint8Array | null> {
  if (maxBytes <= 0 || signal.aborted) {
    cancelResponseBodySafe(resp);
    return null;
  }

  const body = (
    resp as { body?: { getReader?: () => ReadableStreamDefaultReader<Uint8Array> } }
  ).body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    let abortReject: ((err: Error) => void) | null = null;
    const abortPromise = new Promise<never>((_, reject) => {
      abortReject = reject;
    });
    abortPromise.catch(() => undefined);

    const onAbort = () => {
      reader.cancel().catch(() => undefined);
      abortReject?.(new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        if (signal.aborted) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        const { done, value } = await Promise.race([reader.read(), abortPromise]);
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        // Fail fast on first chunk if header bytes clearly aren't a supported image
        if (chunks.length === 0 && value.byteLength >= 12 && !detectImageMimeFromBytes(value)) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    } finally {
      abortReject = null;
      signal.removeEventListener('abort', onAbort);
      try {
        reader.releaseLock();
      } catch {
        // ignore releaseLock error
      }
    }

    if (total === 0) return null;
    if (chunks.length === 1) return chunks[0];
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  const buf = await readArrayBufferWithSignal(resp, signal);
  if (buf.byteLength === 0 || buf.byteLength > maxBytes) return null;
  return new Uint8Array(buf);
}

async function fetchSingleImageAsBase64(
  rawUrl: string,
  opts: {
    referer?: string;
    maxBytes: number;
    timeoutMs: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  }
): Promise<{ input: AiImageInput; byteLength: number } | null> {
  if (opts.signal?.aborted || opts.maxBytes <= 0) return null;
  const url = rawUrl.trim();
  if (!isSafePublicImageUrl(url)) return null;

  const fetchFn = opts.fetchImpl || fetch;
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
    if (opts.signal?.aborted) return null;
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (opts.signal) {
      opts.signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      let currentUrl = attempt.uri;
      let currentReferer = attempt.referer;
      let resp: Response | null = null;

      // Manually follow up to MAX_IMAGE_REDIRECTS hops, verifying each Location before fetching
      for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop++) {
        if (controller.signal.aborted) return null;
        const headers: Record<string, string> = {};
        if (currentReferer) headers.Referer = currentReferer;
        const hopResp = await fetchFn(currentUrl, {
          headers,
          redirect: 'manual',
          signal: controller.signal,
        });

        if (hopResp.type === 'opaqueredirect') {
          cancelResponseBodySafe(hopResp);
          return null;
        }

        if (hopResp.status >= 300 && hopResp.status < 400) {
          const location = hopResp.headers.get('location');
          cancelResponseBodySafe(hopResp);
          if (!location || hop >= MAX_IMAGE_REDIRECTS) {
            return null;
          }
          let nextUrl: string;
          try {
            nextUrl = new URL(location, currentUrl).toString();
          } catch {
            return null;
          }
          if (!isSafePublicImageUrl(nextUrl)) {
            return null;
          }
          if (currentReferer && !isCommunityRefererHost(nextUrl, opts.referer)) {
            currentReferer = undefined;
          }
          currentUrl = nextUrl;
          continue;
        }

        resp = hopResp;
        break;
      }

      if (!resp) return null;

      if (!resp.ok) {
        cancelResponseBodySafe(resp);
        continue;
      }

      // Defense-in-depth re-verification if runtime ignored redirect: 'manual'
      if (resp.url && !isSafePublicImageUrl(resp.url)) {
        cancelResponseBodySafe(resp);
        return null;
      }

      // Pre-check Content-Type before reading body (non-image is terminal, do NOT re-download)
      const rawMime = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const headerMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      if (!ALLOWED_IMAGE_MIMES.has(headerMime)) {
        cancelResponseBodySafe(resp);
        return null;
      }

      // Pre-check Content-Length before buffering body (oversized is terminal, do NOT re-download)
      const contentLengthHeader = resp.headers.get('content-length');
      if (contentLengthHeader) {
        const declaredLen = Number(contentLengthHeader.trim());
        if (Number.isFinite(declaredLen) && (declaredLen <= 0 || declaredLen > opts.maxBytes)) {
          cancelResponseBodySafe(resp);
          return null;
        }
      }

      const bytes = await readBytesWithLimit(resp, opts.maxBytes, controller.signal);
      if (!bytes || bytes.byteLength === 0 || bytes.byteLength > opts.maxBytes) {
        return null;
      }
      const mimeType = detectImageMimeFromBytes(bytes);
      if (!mimeType || !ALLOWED_IMAGE_MIMES.has(mimeType)) {
        return null;
      }
      return {
        input: { mimeType, base64: uint8ArrayToBase64(bytes) },
        byteLength: bytes.byteLength,
      };
    } catch {
      if (opts.signal?.aborted) return null;
      // Try next candidate on transient network error
    } finally {
      clearTimeout(timer);
      if (opts.signal) {
        opts.signal.removeEventListener('abort', onParentAbort);
      }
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
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  }
): Promise<{ images: AiImageInput[]; labels: string[]; failedCount: number }> {
  if (opts?.signal?.aborted) {
    return { images: [], labels: [], failedCount: 0 };
  }

  const limit = opts?.maxImages ?? 12;
  const maxBytes = opts?.maxBytesPerImage ?? 4_500_000;
  const maxTotalBytes = opts?.maxTotalBytes ?? 12_000_000;
  const timeoutMs = opts?.timeoutMs ?? 10000;

  const deduped: Array<{ url: string; label: string }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    const u = item.url.trim();
    if (!isSafePublicImageUrl(u) || seen.has(u)) continue;
    seen.add(u);
    deduped.push({ url: u, label: item.label });
    if (deduped.length >= limit) break;
  }

  type FetchSlotEntry = { input: AiImageInput; byteLength: number; label: string } | 'failed' | null;
  const fetched = new Array<FetchSlotEntry>(deduped.length).fill(null);

  const budgetController = new AbortController();
  const onExternalAbort = () => budgetController.abort();
  if (opts?.signal) {
    opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let downloadedBytesSoFar = 0;
  let acceptedCount = 0;
  let budgetExhausted = false;

  const concurrency = 4;
  let cursor = 0;
  try {
    const workers = Array.from({ length: Math.min(concurrency, deduped.length) }, async () => {
      while (cursor < deduped.length) {
        if (opts?.signal?.aborted || budgetExhausted || budgetController.signal.aborted) break;
        const remainingBudget = maxTotalBytes - downloadedBytesSoFar;
        if (acceptedCount > 0 && remainingBudget <= 0) {
          budgetExhausted = true;
          budgetController.abort();
          break;
        }

        const idx = cursor++;
        const perImageCap =
          acceptedCount > 0 ? Math.min(maxBytes, remainingBudget) : maxBytes;
        const res = await fetchSingleImageAsBase64(deduped[idx].url, {
          referer: opts?.referer,
          maxBytes: perImageCap,
          timeoutMs,
          signal: budgetController.signal,
          fetchImpl: opts?.fetchImpl,
        });
        if (res) {
          if (acceptedCount > 0 && downloadedBytesSoFar + res.byteLength > maxTotalBytes) {
            budgetExhausted = true;
            budgetController.abort();
            break;
          }
          downloadedBytesSoFar += res.byteLength;
          acceptedCount += 1;
          fetched[idx] = { ...res, label: deduped[idx].label };
          if (downloadedBytesSoFar >= maxTotalBytes) {
            budgetExhausted = true;
            budgetController.abort();
            break;
          }
        } else if (!budgetExhausted && !opts?.signal?.aborted) {
          fetched[idx] = 'failed';
        }
      }
    });
    await Promise.all(workers);
  } finally {
    if (opts?.signal) {
      opts.signal.removeEventListener('abort', onExternalAbort);
    }
  }

  const images: AiImageInput[] = [];
  const labels: string[] = [];
  let totalBytes = 0;
  let failedCount = 0;

  for (const entry of fetched) {
    if (entry === 'failed') {
      failedCount += 1;
      continue;
    }
    if (!entry) {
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
  opts?: { referer?: string; maxImages?: number; maxBytesPerImage?: number; signal?: AbortSignal }
): Promise<AiImageInput[]> {
  const res = await fetchLabeledImagesAsBase64(
    urls.map((url, idx) => ({ url, label: `图${idx + 1}` })),
    opts
  );
  return res.images;
}
