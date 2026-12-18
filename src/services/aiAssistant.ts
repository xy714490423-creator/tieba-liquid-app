import type { AiProtocol } from '../constants/aiProviders';

export interface AiImageInput {
  mimeType: string;
  base64: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: AiImageInput[];
}

export interface AiRuntimeEndpoint {
  protocol: AiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  keyOptional?: boolean;
}

export interface AiChatRequest extends AiRuntimeEndpoint {
  systemPrompt?: string;
  messages: AiChatMessage[];
  maxTokens?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface AiChatResponse {
  text: string;
  latencyMs: number;
  model: string;
}

export interface AiConnectionTestResult {
  ok: true;
  latencyMs: number;
  replyPreview: string;
  model: string;
}

export interface AiThreadFloorInput {
  floor: number;
  floorLabel: string;
  author: string;
  isOp?: boolean;
  text: string;
  imageUrls?: string[];
}

export interface AiSummaryBullet {
  text: string;
  floors: number[];
}

export interface AiSummaryStance {
  label: string;
  percent: number;
  detail: string;
}

export interface AiSummaryJargon {
  term: string;
  explain: string;
}

export interface AiThreadSummaryData {
  conclusion: string;
  bullets: AiSummaryBullet[];
  stances: AiSummaryStance[];
  jargons: AiSummaryJargon[];
  latencyMs?: number;
  model?: string;
}

export type AiPolishStyle = 'concise' | 'polite' | 'veteran' | 'structured';

export class AiRequestError extends Error {
  status?: number;
  isRateLimit?: boolean;
  isAuthError?: boolean;

  constructor(
    message: string,
    opts?: { status?: number; isRateLimit?: boolean; isAuthError?: boolean }
  ) {
    super(message);
    this.name = 'AiRequestError';
    this.status = opts?.status;
    this.isRateLimit = opts?.isRateLimit;
    this.isAuthError = opts?.isAuthError;
  }
}

function ensureHttpScheme(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

export function normalizeOpenAiBaseUrl(raw: string): string {
  const withScheme = stripTrailingSlashes(ensureHttpScheme(raw));
  if (!withScheme) return '';

  const withoutSuffix = withScheme
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');

  const match = withoutSuffix.match(/^(https?:\/\/[^/]+)(\/.*)?$/i);
  if (!match) return withoutSuffix;

  const origin = match[1];
  const pathname = stripTrailingSlashes(match[2] || '');
  if (!pathname) {
    return `${origin}/v1`;
  }
  return `${origin}${pathname}`;
}

export function buildOpenAiChatUrl(baseUrl: string): string {
  const clean = normalizeOpenAiBaseUrl(baseUrl);
  return clean ? `${clean}/chat/completions` : '';
}

export function buildOpenAiModelsUrl(baseUrl: string): string {
  const clean = normalizeOpenAiBaseUrl(baseUrl);
  return clean ? `${clean}/models` : '';
}

export function normalizeGoogleBaseUrl(raw: string): string {
  const withScheme = stripTrailingSlashes(ensureHttpScheme(raw));
  if (!withScheme) return 'https://generativelanguage.googleapis.com';
  return withScheme.replace(/\/(v1beta|v1)(\/models.*)?$/i, '');
}

export function buildGoogleGenerateUrl(baseUrl: string, model: string): string {
  const cleanBase = normalizeGoogleBaseUrl(baseUrl);
  const cleanModel = model.trim().replace(/^models\//i, '');
  return `${cleanBase}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
}

export function buildGoogleModelsUrl(baseUrl: string): string {
  const cleanBase = normalizeGoogleBaseUrl(baseUrl);
  return `${cleanBase}/v1beta/models?pageSize=100`;
}

export function normalizeAnthropicBaseUrl(raw: string): string {
  const withScheme = stripTrailingSlashes(ensureHttpScheme(raw));
  if (!withScheme) return 'https://api.anthropic.com/v1';
  const stripped = withScheme
    .replace(/\/v1\/messages$/i, '/v1')
    .replace(/\/messages$/i, '')
    .replace(/\/models$/i, '');
  if (/\/v1$/i.test(stripped)) {
    return stripped;
  }
  return `${stripped}/v1`;
}

export function buildAnthropicMessagesUrl(baseUrl: string): string {
  return `${normalizeAnthropicBaseUrl(baseUrl)}/messages`;
}

export function buildAnthropicModelsUrl(baseUrl: string): string {
  return `${normalizeAnthropicBaseUrl(baseUrl)}/models`;
}

function extractApiErrorDetail(payload: unknown, rawText: string): string {
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const err = obj.error;
    if (typeof err === 'string' && err.trim()) return err.trim();
    if (err && typeof err === 'object') {
      const msg = (err as Record<string, unknown>).message;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
    }
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  }
  const compact = rawText.replace(/\s+/g, ' ').trim();
  return compact.slice(0, 180);
}

export function formatFriendlyAiHttpError(status: number, detail: string): AiRequestError {
  const shortDetail = detail ? `（${detail.slice(0, 140)}）` : '';
  if (status === 401) {
    return new AiRequestError(
      `API 密钥无效或未授权 (401)，请核对 Key 是否对应当前服务商/套餐通道${shortDetail}`,
      { status, isAuthError: true }
    );
  }
  if (status === 403) {
    return new AiRequestError(
      `无权访问当前模型或地区受限 (403)，请检查网络节点或套餐权限${shortDetail}`,
      { status, isAuthError: true }
    );
  }
  if (status === 404) {
    return new AiRequestError(
      `接口地址或模型 ID 不存在 (404)，请检查模型名称与端点路径${shortDetail}`,
      { status }
    );
  }
  if (status === 429) {
    return new AiRequestError(
      `触发频率或免费额度上限 (429)，可稍等片刻或在设置中切换备用模型${shortDetail}`,
      { status, isRateLimit: true }
    );
  }
  if (status >= 500) {
    return new AiRequestError(`AI 服务商暂时不可用 (${status})，请稍后重试${shortDetail}`, {
      status,
    });
  }
  return new AiRequestError(`请求失败 (HTTP ${status})${shortDetail}`, { status });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiRequestError(`请求超时（>${Math.round(timeoutMs / 1000)} 秒），请检查网络或切换更快的模型`);
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new AiRequestError(`网络连接失败：${msg}（请确认代理、端口或域名可达）`);
  } finally {
    clearTimeout(timer);
  }
}

function validateEndpoint(req: AiRuntimeEndpoint): { baseUrl: string; apiKey: string; model: string } {
  const baseUrl = req.baseUrl.trim();
  const apiKey = req.apiKey.trim();
  const model = req.model.trim();
  if (!baseUrl) {
    throw new AiRequestError('尚未配置 API 接口地址，请先在「AI 助手设置」中填写');
  }
  if (!apiKey && !req.keyOptional) {
    throw new AiRequestError('尚未填写 API 密钥，请先前往「AI 助手设置」配置 Key', {
      isAuthError: true,
    });
  }
  if (!model) {
    throw new AiRequestError('尚未指定模型 ID，请在「AI 助手设置」中填写或选择模型');
  }
  return { baseUrl, apiKey, model };
}

export async function callAiChat(req: AiChatRequest): Promise<AiChatResponse> {
  const { baseUrl, apiKey, model } = validateEndpoint(req);
  const fetchImpl = req.fetchImpl || fetch;
  const timeoutMs = req.timeoutMs ?? 45000;
  const maxTokens = req.maxTokens ?? 1800;
  const start = Date.now();

  if (req.protocol === 'google') {
    const url = buildGoogleGenerateUrl(baseUrl, model);
    const contents = req.messages.map((m) => {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      if (m.images && m.images.length > 0) {
        for (const img of m.images) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: img.base64,
            },
          });
        }
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        maxOutputTokens: maxTokens,
      },
    };
    if (req.systemPrompt?.trim()) {
      body.systemInstruction = {
        parts: [{ text: req.systemPrompt.trim() }],
      };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) headers['x-goog-api-key'] = apiKey;

    const resp = await fetchWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs,
      fetchImpl
    );
    const rawText = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!resp.ok) {
      throw formatFriendlyAiHttpError(resp.status, extractApiErrorDetail(parsed, rawText));
    }

    const candidates = Array.isArray(parsed?.candidates) ? parsed.candidates : [];
    const firstCandidate = candidates[0] as Record<string, unknown> | undefined;
    const contentObj = firstCandidate?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(contentObj?.parts) ? contentObj.parts : [];
    const text = parts
      .map((part) => {
        if (!part || typeof part !== 'object') return '';
        const p = part as Record<string, unknown>;
        if (p.thought === true) return '';
        return typeof p.text === 'string' ? p.text : '';
      })
      .join('')
      .trim();

    if (!text) {
      throw new AiRequestError('模型返回了空内容，可能被安全策略过滤或上下文过长');
    }
    return { text, latencyMs: Date.now() - start, model };
  }

  if (req.protocol === 'anthropic') {
    const url = buildAnthropicMessagesUrl(baseUrl);
    const messages = req.messages.map((m) => {
      if (m.images && m.images.length > 0) {
        const blocks: Array<Record<string, unknown>> = m.images.map((img) => ({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mimeType || 'image/jpeg',
            data: img.base64,
          },
        }));
        if (m.content) {
          blocks.push({ type: 'text', text: m.content });
        }
        return { role: m.role, content: blocks };
      }
      return { role: m.role, content: m.content };
    });

    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      messages,
    };
    if (req.systemPrompt?.trim()) {
      body.system = req.systemPrompt.trim();
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (apiKey) {
      headers['x-api-key'] = apiKey;
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const resp = await fetchWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs,
      fetchImpl
    );
    const rawText = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!resp.ok) {
      throw formatFriendlyAiHttpError(resp.status, extractApiErrorDetail(parsed, rawText));
    }

    const contentArr = Array.isArray(parsed?.content) ? parsed.content : [];
    const text = contentArr
      .map((item) => {
        if (!item || typeof item !== 'object') return '';
        const b = item as Record<string, unknown>;
        return b.type === 'text' && typeof b.text === 'string' ? b.text : '';
      })
      .join('')
      .trim();

    if (!text) {
      throw new AiRequestError('模型返回了空内容，请稍后重试');
    }
    return { text, latencyMs: Date.now() - start, model };
  }

  // OpenAI-compatible Chat Completions protocol
  const url = buildOpenAiChatUrl(baseUrl);
  const messages: Array<Record<string, unknown>> = [];
  if (req.systemPrompt?.trim()) {
    messages.push({ role: 'system', content: req.systemPrompt.trim() });
  }
  for (const m of req.messages) {
    if (m.images && m.images.length > 0) {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ type: 'text', text: m.content });
      for (const img of m.images) {
        parts.push({
          type: 'image_url',
          image_url: {
            url: `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}`,
          },
        });
      }
      messages.push({ role: m.role, content: parts });
    } else {
      messages.push({ role: m.role, content: m.content });
    }
  }

  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: maxTokens,
    stream: false,
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const resp = await fetchWithTimeout(
    url,
    { method: 'POST', headers, body: JSON.stringify(body) },
    timeoutMs,
    fetchImpl
  );
  const rawText = await resp.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = null;
  }

  if (!resp.ok) {
    throw formatFriendlyAiHttpError(resp.status, extractApiErrorDetail(parsed, rawText));
  }

  const choices = Array.isArray(parsed?.choices) ? parsed.choices : [];
  const firstChoice = choices[0] as Record<string, unknown> | undefined;
  const msgObj = firstChoice?.message as Record<string, unknown> | undefined;
  let text = '';
  if (typeof msgObj?.content === 'string') {
    text = msgObj.content.trim();
  } else if (Array.isArray(msgObj?.content)) {
    text = msgObj.content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
          return (part as Record<string, unknown>).text as string;
        }
        return '';
      })
      .join('')
      .trim();
  }
  if (!text && typeof msgObj?.reasoning_content === 'string') {
    text = msgObj.reasoning_content.trim();
  }

  if (!text) {
    throw new AiRequestError('模型返回了空回复，请检查该接口是否兼容 OpenAI Chat Completions 格式');
  }
  return { text, latencyMs: Date.now() - start, model };
}

export async function fetchProviderModels(opts: {
  protocol: AiProtocol;
  baseUrl: string;
  apiKey: string;
  keyOptional?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<string[]> {
  const baseUrl = opts.baseUrl.trim();
  const apiKey = opts.apiKey.trim();
  if (!baseUrl) {
    throw new AiRequestError('请先填写接口地址再拉取模型列表');
  }
  if (!apiKey && !opts.keyOptional) {
    throw new AiRequestError('拉取模型列表前请先填写 API 密钥', { isAuthError: true });
  }

  const fetchImpl = opts.fetchImpl || fetch;
  const timeoutMs = opts.timeoutMs ?? 20000;

  if (opts.protocol === 'google') {
    const url = buildGoogleModelsUrl(baseUrl);
    const headers: Record<string, string> = {};
    if (apiKey) headers['x-goog-api-key'] = apiKey;
    const resp = await fetchWithTimeout(url, { method: 'GET', headers }, timeoutMs, fetchImpl);
    const rawText = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
    if (!resp.ok) {
      throw formatFriendlyAiHttpError(resp.status, extractApiErrorDetail(parsed, rawText));
    }
    const models = Array.isArray(parsed?.models) ? parsed.models : [];
    const ids = models
      .filter((m) => {
        if (!m || typeof m !== 'object') return false;
        const methods = (m as Record<string, unknown>).supportedGenerationMethods;
        return !Array.isArray(methods) || methods.includes('generateContent');
      })
      .map((m) => String((m as Record<string, unknown>).name || '').replace(/^models\//i, '').trim())
      .filter(Boolean);
    return Array.from(new Set(ids));
  }

  const url =
    opts.protocol === 'anthropic'
      ? buildAnthropicModelsUrl(baseUrl)
      : buildOpenAiModelsUrl(baseUrl);
  const headers: Record<string, string> = {};
  if (opts.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (apiKey) {
      headers['x-api-key'] = apiKey;
      headers.Authorization = `Bearer ${apiKey}`;
    }
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const resp = await fetchWithTimeout(url, { method: 'GET', headers }, timeoutMs, fetchImpl);
  const rawText = await resp.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = null;
  }
  if (!resp.ok) {
    throw formatFriendlyAiHttpError(resp.status, extractApiErrorDetail(parsed, rawText));
  }

  const dataArr = Array.isArray(parsed?.data)
    ? parsed.data
    : Array.isArray(parsed?.models)
      ? parsed.models
      : [];
  const ids = dataArr
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        return String(obj.id || obj.name || '').trim();
      }
      return '';
    })
    .filter(Boolean);

  return Array.from(new Set(ids));
}

export async function testAiConnection(
  endpoint: AiRuntimeEndpoint & { fetchImpl?: typeof fetch }
): Promise<AiConnectionTestResult> {
  const res = await callAiChat({
    ...endpoint,
    systemPrompt: 'You are a connection health check responder. Reply briefly with OK.',
    messages: [{ role: 'user', content: 'Hi, reply OK.' }],
    maxTokens: 24,
    timeoutMs: 25000,
  });
  return {
    ok: true,
    latencyMs: res.latencyMs,
    replyPreview: res.text.slice(0, 60),
    model: res.model,
  };
}

export function buildThreadContextText(opts: {
  communityName: string;
  boardName?: string;
  title: string;
  floors: AiThreadFloorInput[];
  maxFloors?: number;
  maxTotalChars?: number;
}): { contextText: string; includedCount: number } {
  const maxFloors = Math.max(1, opts.maxFloors ?? 50);
  const maxTotalChars = Math.max(2000, opts.maxTotalChars ?? 13500);
  const lines: string[] = [
    `【社区】${opts.communityName}${opts.boardName ? ` · ${opts.boardName}` : ''}`,
    `【标题】${opts.title || '（无标题）'}`,
    '【楼层内容】',
  ];
  let usedChars = lines.join('\n').length;
  let includedCount = 0;

  for (const fl of opts.floors.slice(0, maxFloors)) {
    const cleanText = fl.text.replace(/\s+/g, ' ').trim();
    const imgHint =
      fl.imageUrls && fl.imageUrls.length > 0 ? ` [含${fl.imageUrls.length}张配图]` : '';
    const body = cleanText ? cleanText.slice(0, 560) : imgHint ? '(纯图回复)' : '(空内容)';
    const opTag = fl.isOp ? '[楼主]' : '';
    const entry = `${fl.floorLabel} ${fl.author}${opTag}：${body}${imgHint}`;
    if (usedChars + entry.length + 1 > maxTotalChars && includedCount > 0) {
      break;
    }
    lines.push(entry);
    usedChars += entry.length + 1;
    includedCount += 1;
  }

  return {
    contextText: lines.join('\n'),
    includedCount,
  };
}

function extractFloorNumbersFromText(text: string): number[] {
  const found: number[] = [];
  const regex = /#(\d+)|(\d+)楼/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const n = Number(m[1] || m[2]);
    if (Number.isFinite(n) && !found.includes(n)) {
      found.push(n);
    }
  }
  return found.slice(0, 4);
}

export function parseThreadSummaryJson(rawText: string): AiThreadSummaryData {
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let jsonCandidate = stripped;
  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    jsonCandidate = stripped.slice(firstBrace, lastBrace + 1);
  }

  try {
    const parsed = JSON.parse(jsonCandidate) as Record<string, unknown>;
    const conclusion =
      typeof parsed.conclusion === 'string' && parsed.conclusion.trim()
        ? parsed.conclusion.trim()
        : '';

    const rawBullets = Array.isArray(parsed.bullets) ? parsed.bullets : [];
    const bullets: AiSummaryBullet[] = rawBullets
      .map((item) => {
        if (typeof item === 'string' && item.trim()) {
          return { text: item.trim(), floors: extractFloorNumbersFromText(item) };
        }
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const text = String(obj.text || obj.point || '').trim();
          if (!text) return null;
          const floors = Array.isArray(obj.floors)
            ? obj.floors
                .map((n) => Number(String(n).replace(/[^\d]/g, '')))
                .filter((n) => Number.isFinite(n))
            : extractFloorNumbersFromText(text);
          return { text, floors: Array.from(new Set(floors)).slice(0, 4) };
        }
        return null;
      })
      .filter((x): x is AiSummaryBullet => x !== null)
      .slice(0, 6);

    const rawStances = Array.isArray(parsed.stances) ? parsed.stances : [];
    const stances: AiSummaryStance[] = rawStances
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const obj = item as Record<string, unknown>;
        const label = String(obj.label || obj.side || '').trim();
        if (!label) return null;
        const pctNum = Number(obj.percent);
        const percent = Number.isFinite(pctNum)
          ? Math.max(0, Math.min(100, Math.round(pctNum)))
          : 0;
        const detail = String(obj.detail || '').trim();
        return { label, percent, detail };
      })
      .filter((x): x is AiSummaryStance => x !== null)
      .slice(0, 4);

    const rawJargons = Array.isArray(parsed.jargons) ? parsed.jargons : [];
    const jargons: AiSummaryJargon[] = rawJargons
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const obj = item as Record<string, unknown>;
        const term = String(obj.term || obj.word || '').trim();
        const explain = String(obj.explain || obj.meaning || '').trim();
        if (!term || !explain) return null;
        return { term, explain };
      })
      .filter((x): x is AiSummaryJargon => x !== null)
      .slice(0, 6);

    if (conclusion || bullets.length > 0) {
      return {
        conclusion: conclusion || bullets[0]?.text || '已完成本帖内容归纳。',
        bullets,
        stances,
        jargons,
      };
    }
  } catch {
    // Gracefully fall back to plain text summary below
  }

  const plainLines = stripped
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean);

  return {
    conclusion: plainLines[0] || stripped.slice(0, 180) || '已完成本帖内容归纳。',
    bullets: plainLines.slice(1, 5).map((line) => ({
      text: line,
      floors: extractFloorNumbersFromText(line),
    })),
    stances: [],
    jargons: [],
  };
}

export async function summarizeThreadWithAi(opts: {
  endpoint: AiRuntimeEndpoint;
  communityName: string;
  boardName?: string;
  title: string;
  floors: AiThreadFloorInput[];
  maxFloors?: number;
  images?: AiImageInput[];
  fetchImpl?: typeof fetch;
}): Promise<{ data: AiThreadSummaryData; includedCount: number }> {
  const { contextText, includedCount } = buildThreadContextText({
    communityName: opts.communityName,
    boardName: opts.boardName,
    title: opts.title,
    floors: opts.floors,
    maxFloors: opts.maxFloors,
  });

  const systemPrompt = [
    `你是${opts.communityName}论坛的高效省流助手。请严格只输出一段合法 JSON（不要 Markdown 代码块，不要多余前后缀），字段结构如下：`,
    '{',
    '  "conclusion": "一句话说清帖子核心问题和楼内主流结论（40~80字）",',
    '  "bullets": [{"text": "干货/关键事实或避坑要点（精炼）", "floors": [1, 14]}],',
    '  "stances": [{"label": "主要观点或阵营简称", "percent": 60, "detail": "一句话说明该观点理由"}],',
    '  "jargons": [{"term": "帖中出现的黑话/缩写/专有名词", "explain": "大白话解释"}]',
    '}',
    '要求：bullets 给 3~4 条；stances 给 2~3 条且 percent 总和为 100（无明显争议也可按讨论重心分配）；jargons 若帖中无黑话或术语可返回空数组 []；floors 填阿拉伯楼层号。',
  ].join('\n');

  const res = await callAiChat({
    ...opts.endpoint,
    systemPrompt,
    messages: [
      {
        role: 'user',
        content: `请帮我快速省流总结以下帖子内容：\n\n${contextText}`,
        images: opts.images && opts.images.length > 0 ? opts.images : undefined,
      },
    ],
    maxTokens: 1600,
    fetchImpl: opts.fetchImpl,
  });

  const parsed = parseThreadSummaryJson(res.text);
  return {
    data: {
      ...parsed,
      latencyMs: res.latencyMs,
      model: res.model,
    },
    includedCount,
  };
}

export async function askThreadWithAi(opts: {
  endpoint: AiRuntimeEndpoint;
  communityName: string;
  boardName?: string;
  title: string;
  floors: AiThreadFloorInput[];
  maxFloors?: number;
  history: AiChatMessage[];
  question: string;
  images?: AiImageInput[];
  focusFloorNote?: string;
  fetchImpl?: typeof fetch;
}): Promise<AiChatResponse> {
  const { contextText } = buildThreadContextText({
    communityName: opts.communityName,
    boardName: opts.boardName,
    title: opts.title,
    floors: opts.floors,
    maxFloors: opts.maxFloors,
  });

  const systemPrompt = [
    `你是${opts.communityName}贴内阅读助手，负责结合当前帖子楼层（和附带配图）准确、简洁地回答用户提问。`,
    '回答要求：',
    '1. 优先依据帖内事实回答，引用具体楼层时标注如 14楼 或 #14；',
    '2. 若帖内没提到，如实说明后再结合常识补充；',
    '3. 用中文清晰分段回答，避免啰嗦和套话。',
    '',
    '以下是当前帖子上下文：',
    contextText,
    opts.focusFloorNote ? `\n【用户特别关注的楼层】\n${opts.focusFloorNote}` : '',
  ].join('\n');

  const trimmedHistory = opts.history.slice(-8);
  const messages: AiChatMessage[] = [
    ...trimmedHistory,
    {
      role: 'user',
      content: opts.question.trim(),
      images: opts.images && opts.images.length > 0 ? opts.images : undefined,
    },
  ];

  return callAiChat({
    ...opts.endpoint,
    systemPrompt,
    messages,
    maxTokens: 1500,
    fetchImpl: opts.fetchImpl,
  });
}

export async function polishReplyWithAi(opts: {
  endpoint: AiRuntimeEndpoint;
  community: 'nga' | 'tieba';
  style: AiPolishStyle;
  draft: string;
  threadTitle?: string;
  quotePreview?: string;
  fetchImpl?: typeof fetch;
}): Promise<AiChatResponse> {
  const cleanDraft = opts.draft.trim();
  if (!cleanDraft) {
    throw new AiRequestError('请先在回复框里输入几句草稿，再点 AI 润色');
  }

  const communityLabel = opts.community === 'nga' ? 'NGA 玩家社区' : '百度贴吧';
  const styleDesc: Record<AiPolishStyle, string> = {
    concise: '大幅精简冗余废话，保留核心意思，直白好读，字数压缩到更短。',
    polite: '语气诚恳友善、礼貌自然，适合求助帖或和平交流，不显得生硬奉承。',
    veteran:
      opts.community === 'nga'
        ? '改成 NGA 坛友常见的自然口语风格（轻松、接地气、像老坛友聊天，不要尬用过时梗）。'
        : '改成百度贴吧老哥常见的轻松自然口语风格（接地气、简练有网感，不要攻击性脏话）。',
    structured: '把问题或观点整理成清晰的 1/2/3 条理结构，方便楼主和吧友一眼看懂回复。',
  };

  const systemPrompt = [
    `你是${communityLabel}的回帖润色助手。请严格遵循要求改写用户的回复草稿：`,
    `- 目标风格：${styleDesc[opts.style]}`,
    '- 严禁编造用户没说过的事实，保留原文中的表情标签（如有）。',
    '- 只直接输出改写后的回复正文，不要加引号，不要写“改写如下：”等解释前缀。',
  ].join('\n');

  const contextLines = [
    opts.threadTitle ? `帖子标题：${opts.threadTitle}` : '',
    opts.quotePreview ? `正在回复的引用内容：${opts.quotePreview}` : '',
    `用户原始草稿：\n${cleanDraft}`,
  ].filter(Boolean);

  return callAiChat({
    ...opts.endpoint,
    systemPrompt,
    messages: [{ role: 'user', content: contextLines.join('\n\n') }],
    maxTokens: 800,
    timeoutMs: 30000,
    fetchImpl: opts.fetchImpl,
  });
}
