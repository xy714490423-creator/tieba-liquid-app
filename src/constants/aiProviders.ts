export type AiProtocol = 'google' | 'anthropic' | 'openai';

export type AiProviderId =
  | 'google_ai_studio'
  | 'openai_custom'
  | 'openai'
  | 'claude'
  | 'deepseek'
  | 'volcengine'
  | 'moonshot'
  | 'qwen'
  | 'zhipu'
  | 'siliconflow'
  | 'openrouter'
  | 'groq'
  | 'minimax'
  | 'ollama';

export interface AiBillingRoute {
  id: string;
  label: string;
  shortTag: string;
  badge: string;
  tone: 'safe' | 'warn';
  baseUrl: string;
  protocol: AiProtocol;
  hint: string;
  keyLabel?: string;
  models?: string[];
}

export interface AiProviderDefinition {
  id: AiProviderId;
  name: string;
  shortName: string;
  protocol: AiProtocol;
  defaultBaseUrl: string;
  keyLabel: string;
  keyOptional?: boolean;
  editableUrlByDefault?: boolean;
  supportsVision: boolean;
  models: string[];
  modelPlaceholder?: string;
  modelHint?: string;
  defaultRouteId?: string;
  routes?: AiBillingRoute[];
}

export interface AiSavedProfile {
  id: string;
  name: string;
  providerId: AiProviderId;
  routeId?: string;
  slotKey?: string;
  model: string;
  customUrl?: string;
  builtIn?: boolean;
}

export const AI_PROVIDERS: AiProviderDefinition[] = [
  {
    id: 'google_ai_studio',
    name: 'Google AI Studio',
    shortName: 'Google',
    protocol: 'google',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    keyLabel: 'Google AI Studio API 密钥',
    supportsVision: true,
    models: [
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
    ],
    modelHint: '免费层（未绑卡）不产生费用；若触发 429 限流可切换其它 Flash 模型。',
  },
  {
    id: 'openai_custom',
    name: '自定义（兼容 OpenAI · 端口/网址）',
    shortName: '自定义API',
    protocol: 'openai',
    defaultBaseUrl: '',
    keyLabel: '自定义 API 密钥（本地可留空）',
    keyOptional: true,
    editableUrlByDefault: true,
    supportsVision: true,
    models: ['gpt-4o-mini', 'qwen2.5:14b', 'deepseek-r1:8b', 'llama-3.3-70b'],
    modelPlaceholder: '输入任意模型 ID，或点右侧「选择 / 拉取」',
    modelHint: '支持任意兼容 OpenAI 的公网 HTTPS 接口或本机回环 http://127.0.0.1:端口/v1（局域网服务请用 adb reverse 端口转发或 https:// 反向代理，避免明文局域网 IP 被 Android 拦截），末尾带不带 /v1 均自动兼容。',
  },
  {
    id: 'volcengine',
    name: '火山引擎（火山方舟 / 豆包）',
    shortName: '火山方舟',
    protocol: 'openai',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
    keyLabel: '火山方舟 API 密钥',
    supportsVision: true,
    models: [
      'doubao-1-5-pro-32k',
      'doubao-1-5-lite-32k',
      'doubao-1-5-vision-pro-32k',
    ],
    modelPlaceholder: '填预置模型 ID 或控制台接入点 ep-xxxxxx',
    modelHint: '火山方舟既支持预置模型 ID，也支持粘贴「在线推理」里的 ep- 开头推理接入点 ID。',
    defaultRouteId: 'plan',
    routes: [
      {
        id: 'plan',
        label: '订阅套餐 · plan/v3',
        shortTag: '订阅',
        badge: '防误扣费',
        tone: 'safe',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
        protocol: 'openai',
        hint: '走订阅套餐额度（api/plan/v3）；已购套餐请勿填普通 v3，否则会产生额外按量费用。',
        keyLabel: '火山方舟套餐 API 密钥',
        models: ['doubao-1-5-pro-32k', 'doubao-1-5-lite-32k', 'doubao-1-5-vision-pro-32k'],
      },
      {
        id: 'coding',
        label: 'Coding Plan · coding',
        shortTag: 'Coding',
        badge: '编程套餐',
        tone: 'safe',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
        protocol: 'openai',
        hint: 'Coding Plan 编程套餐专用端点，请搭配套餐内支持的模型与专属 Key 使用。',
        keyLabel: '火山方舟 Coding Plan 密钥',
        models: ['doubao-1-5-pro-32k', 'doubao-1-5-lite-32k'],
      },
      {
        id: 'payg',
        label: '按量直付 · v3',
        shortTag: '按量',
        badge: '余额扣费',
        tone: 'warn',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        protocol: 'openai',
        hint: '当前为标准按量付费端点（api/v3），直接扣除账户余额；已买订阅请切回 plan/v3。',
        keyLabel: '火山方舟按量 API 密钥',
        models: ['doubao-1-5-pro-32k', 'doubao-1-5-lite-32k', 'doubao-1-5-vision-pro-32k'],
      },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    keyLabel: 'DeepSeek API 密钥',
    supportsVision: false,
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'openai',
    name: 'OpenAI 官方',
    shortName: 'OpenAI',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    keyLabel: 'OpenAI API 密钥',
    supportsVision: true,
    models: ['gpt-4.1-mini', 'gpt-4.1', 'o4-mini', 'gpt-4o-mini'],
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    protocol: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    keyLabel: 'Claude API 密钥',
    supportsVision: true,
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-3-7-sonnet-latest'],
  },
  {
    id: 'zhipu',
    name: '智谱 AI (GLM)',
    shortName: '智谱GLM',
    protocol: 'openai',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    keyLabel: '智谱 API 密钥',
    supportsVision: true,
    models: ['glm-4-flash', 'glm-4-plus', 'glm-4.5', 'glm-4v-flash'],
    defaultRouteId: 'coding',
    routes: [
      {
        id: 'coding',
        label: 'GLM Coding 套餐',
        shortTag: '套餐',
        badge: '扣套餐额度',
        tone: 'safe',
        baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
        protocol: 'openai',
        hint: '走 GLM Coding Plan 专属端点，避免误刷普通余额；与标准 API Key 隔离不互通。',
        keyLabel: '智谱 Coding 套餐密钥',
        models: ['glm-4.5', 'glm-4-plus', 'glm-4-flash', 'glm-4v-flash'],
      },
      {
        id: 'payg',
        label: '标准按量 / 资源包',
        shortTag: '按量',
        badge: '通用 API',
        tone: 'warn',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        protocol: 'openai',
        hint: '智谱标准开放平台按量/资源包端点（api/paas/v4）。',
        keyLabel: '智谱标准 API 密钥',
        models: ['glm-4-flash', 'glm-4-plus', 'glm-4.5', 'glm-4v-flash'],
      },
    ],
  },
  {
    id: 'qwen',
    name: '通义千问 (阿里云百炼)',
    shortName: '百炼Qwen',
    protocol: 'openai',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyLabel: '百炼 / DashScope API 密钥',
    supportsVision: true,
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-vl-max'],
    defaultRouteId: 'payg',
    routes: [
      {
        id: 'payg',
        label: '标准按量付费',
        shortTag: '按量',
        badge: '余额扣费',
        tone: 'warn',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        protocol: 'openai',
        hint: '百炼标准按量/资源包端点，使用常规百炼 API Key。',
        keyLabel: '百炼标准 API 密钥',
        models: ['qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-vl-max'],
      },
      {
        id: 'coding',
        label: '百炼 Coding Plan',
        shortTag: 'Coding',
        badge: 'sk-sp- 专属 Key',
        tone: 'safe',
        baseUrl: 'https://coding.dashscope.aliyuncs.com/v1',
        protocol: 'openai',
        hint: '与按量 Key 不互通，须配 sk-sp- 开头专属 Key；官方条款仅限交互式工具用途。',
        keyLabel: '百炼 Coding Plan 密钥 (sk-sp-)',
        models: ['qwen3-coder-plus', 'qwen-plus', 'qwen-max'],
      },
    ],
  },
  {
    id: 'moonshot',
    name: 'Moonshot AI (Kimi)',
    shortName: 'Kimi',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    keyLabel: 'Moonshot / Kimi API 密钥',
    supportsVision: false,
    models: ['kimi-k2', 'moonshot-v1-32k', 'k3.1-pro'],
    defaultRouteId: 'payg',
    routes: [
      {
        id: 'payg',
        label: '标准按量 · moonshot.cn',
        shortTag: '按量',
        badge: '通用按量',
        tone: 'warn',
        baseUrl: 'https://api.moonshot.cn/v1',
        protocol: 'openai',
        hint: '开放平台标准按量计费端点（platform.moonshot.cn）。',
        keyLabel: 'Moonshot 开放平台密钥',
        models: ['kimi-k2', 'moonshot-v1-32k', 'k3.1-pro'],
      },
      {
        id: 'kimi_code',
        label: 'Kimi Code 会员通道',
        shortTag: 'Code',
        badge: 'Claude 协议',
        tone: 'safe',
        baseUrl: 'https://api.kimi.com/coding/',
        protocol: 'anthropic',
        hint: '走 api.kimi.com/coding/（自动切换 Claude 协议）；需 Kimi Code 专属 Key，仅建议交互用途。',
        keyLabel: 'Kimi Code 专属密钥',
        models: ['kimi-for-coding', 'kimi-k2'],
      },
    ],
  },
  {
    id: 'minimax',
    name: 'MiniMax (海螺)',
    shortName: 'MiniMax',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.minimaxi.com/v1',
    keyLabel: 'MiniMax API 密钥',
    supportsVision: false,
    models: ['MiniMax-M4', 'MiniMax-Text-01', 'abab6.5s-chat'],
    defaultRouteId: 'cn_token_plan',
    routes: [
      {
        id: 'cn_token_plan',
        label: '国内版 / Token Plan',
        shortTag: '国内版',
        badge: 'minimaxi.com',
        tone: 'safe',
        baseUrl: 'https://api.minimaxi.com/v1',
        protocol: 'openai',
        hint: '国内账号及 Token Plan 请用 minimaxi.com（带 i），否则鉴权会报错 401。',
        keyLabel: 'MiniMax 国内版密钥',
        models: ['MiniMax-M4', 'MiniMax-Text-01', 'abab6.5s-chat'],
      },
      {
        id: 'intl',
        label: '国际版 / Global',
        shortTag: '国际版',
        badge: 'minimax.io',
        tone: 'warn',
        baseUrl: 'https://api.minimax.io/v1',
        protocol: 'openai',
        hint: '海外站 minimax.io 账号与 Key 专用，与国内版账号不互通。',
        keyLabel: 'MiniMax 国际版密钥',
        models: ['MiniMax-M4', 'MiniMax-Text-01', 'abab6.5s-chat'],
      },
    ],
  },
  {
    id: 'siliconflow',
    name: '硅基流动 (SiliconFlow)',
    shortName: '硅基流动',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    keyLabel: 'SiliconFlow API 密钥',
    supportsVision: true,
    models: [
      'deepseek-ai/DeepSeek-V3',
      'Qwen/Qwen2.5-7B-Instruct',
      'Qwen/Qwen2.5-VL-72B-Instruct',
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    protocol: 'openai',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    keyLabel: 'OpenRouter API 密钥',
    supportsVision: true,
    models: [
      'google/gemini-2.5-flash',
      'anthropic/claude-sonnet-4',
      'openai/gpt-4.1-mini',
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    keyLabel: 'Groq API 密钥',
    supportsVision: false,
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
  },
  {
    id: 'ollama',
    name: '本地 Ollama（端口 11434）',
    shortName: 'Ollama',
    protocol: 'openai',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    keyLabel: 'API 密钥（Ollama 默认可留空）',
    keyOptional: true,
    editableUrlByDefault: true,
    supportsVision: true,
    models: ['qwen2.5:7b', 'gemma3:12b', 'deepseek-r1:8b'],
    modelHint: '支持本机回环 http://127.0.0.1:11434/v1 或 https:// 反向代理（手机连电脑 Ollama 请使用 adb reverse tcp:11434 tcp:11434 转发后访问 http://127.0.0.1:11434/v1，或配置 https:// 反向代理，避免明文局域网 IP 被 Android 拦截）。',
  },
];

export const DEFAULT_AI_PROFILES: AiSavedProfile[] = [];

export const AI_FLOOR_LIMIT_OPTIONS = [20, 40, 50, 80, 120, 0] as const;
export const AI_ALL_FLOORS_SAFETY_CAP = 500;

export function clampAiFloorLimit(raw: number): number {
  if (raw === 0) return 0;
  if (!Number.isFinite(raw) || raw < 0) return 50;
  return Math.max(20, Math.min(120, Math.round(raw / 10) * 10));
}

export function stripLegacyBuiltInProfiles(profiles: AiSavedProfile[]): AiSavedProfile[] {
  return profiles.filter(
    (p) =>
      Boolean(p) &&
      typeof p.id === 'string' &&
      typeof p.name === 'string' &&
      !p.builtIn &&
      !p.id.startsWith('builtin_')
  );
}

export function resolveSlotModelValue(
  existingModel: string | undefined,
  fallbackDefault: string
): string {
  return typeof existingModel === 'string' ? existingModel : fallbackDefault;
}

export function getProviderById(id: string | undefined): AiProviderDefinition {
  return AI_PROVIDERS.find((p) => p.id === id) || AI_PROVIDERS[0];
}

export function getActiveRoute(
  provider: AiProviderDefinition,
  selectedRouteId?: string
): AiBillingRoute | null {
  if (!provider.routes || provider.routes.length === 0) return null;
  const targetId = selectedRouteId || provider.defaultRouteId;
  return provider.routes.find((r) => r.id === targetId) || provider.routes[0];
}

export function getRouteModels(
  provider: AiProviderDefinition,
  route?: AiBillingRoute | null
): string[] {
  if (route?.models && route.models.length > 0) {
    return route.models;
  }
  return provider.models;
}

export function makeSlotKey(
  providerId: AiProviderId,
  routeId?: string | null,
  profileId?: string | null
): string {
  const base = routeId ? `${providerId}::${routeId}` : providerId;
  const cleanProfile = typeof profileId === 'string' ? profileId.trim() : '';
  return cleanProfile ? `${base}::profile::${cleanProfile}` : base;
}

export function getProfileSlotKey(
  profile: Pick<AiSavedProfile, 'id' | 'providerId' | 'routeId' | 'slotKey'>
): string {
  if (typeof profile.slotKey === 'string' && profile.slotKey.trim()) {
    return profile.slotKey.trim();
  }
  return makeSlotKey(profile.providerId, profile.routeId, profile.id);
}

export function isModelVisionCapable(providerId: AiProviderId, model: string): boolean {
  const m = (model || '').trim().toLowerCase();
  if (!m) return false;

  // DeepSeek official API models are text-only
  if (providerId === 'deepseek') return false;

  // Explicitly non-vision model families across all vendors
  if (
    /embedding|rerank|whisper|tts|moderation|aqa/.test(m) ||
    /(?:^|[-_/:])o[13]-mini(?:$|[-_/:])|(?:^|[-_/:])o1-preview(?:$|[-_/:])/.test(m) ||
    /gpt-3\.5|text-davinci|qwq|qwen\d*(?:\.\d+)?-coder|codellama|starcoder/.test(m)
  ) {
    return false;
  }

  // DeepSeek text models on third-party aggregators (SiliconFlow / OpenRouter / Ollama / Custom)
  if (/deepseek/.test(m) && !/(?:^|[-_/:.])vl(?:$|[-_/:.\d])|vision|janus/.test(m)) {
    return false;
  }

  // Explicit multimodal / vision model naming conventions
  if (
    /(?:^|[-_/:.])vl(?:$|[-_/:.\d])/.test(m) ||
    /glm-?\d+(?:\.\d+)?v(?:$|[-_/:.])/.test(m) ||
    /internvl|cogvlm|minicpm-v|vision|multimodal|llava|bakllava|moondream|pixtral|qvq|omni|ui-tars|janus/.test(
      m
    ) ||
    /gemini/.test(m) ||
    /claude-(?:3|4|sonnet-4|opus-4|haiku-4)/.test(m) ||
    /gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-5|chatgpt-4o/.test(m) ||
    /(?:^|\/)(?:o1|o3|o4)(?:$|-(?:pro|mini|\d{4}))/.test(m) ||
    /gemma-?3(?![-:]1b(?:$|[-_:]))/.test(m) ||
    /llama-?4/.test(m) ||
    /doubao-seed-(?:1[-.]6|2)/.test(m)
  ) {
    return true;
  }

  // Provider-level defaults for natively multimodal model lines
  if (providerId === 'google_ai_studio') {
    return true;
  }
  if (providerId === 'claude') {
    return !/claude-(?:2|instant)/.test(m);
  }

  // Conservative default: avoid sending images to unknown / pure-text models (prevents HTTP 400)
  return false;
}

export function getProtocolLabel(protocol: AiProtocol): string {
  if (protocol === 'google') return 'Google 原生';
  if (protocol === 'anthropic') return 'Claude 原生';
  return 'OpenAI 兼容';
}
