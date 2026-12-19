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
  page?: number;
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
  suggestedQuestions?: string[];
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
  if (status === 413) {
    return new AiRequestError(
      `所选图片或内容总体积超过接口限制 (413)，建议删减几张图片后再发${shortDetail}`,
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

export function stripHtmlTags(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractMentionedFloorsFromQuestion(question: string): number[] {
  if (!question) return [];
  const found: number[] = [];
  const regex = /#(\d{1,5})\b|第?\s*(\d{1,5})\s*楼/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(question)) !== null) {
    const n = Number(m[1] || m[2]);
    if (Number.isFinite(n) && n >= 0 && !found.includes(n)) {
      found.push(n);
    }
  }
  return found.slice(0, 6);
}

export function extractAllFloorRefsFromReply(text: string): number[] {
  if (!text) return [];
  const found: number[] = [];
  const regex = /#(\d{1,5})\b|第?\s*(\d{1,5})\s*楼/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const n = Number(m[1] || m[2]);
    if (Number.isFinite(n) && n >= 0 && !found.includes(n)) {
      found.push(n);
    }
  }
  return found.slice(0, 16);
}

export function findMentionedAuthorsInQuestion(
  question: string,
  floors: AiThreadFloorInput[]
): string[] {
  const qLower = question.trim().toLowerCase();
  if (!qLower || floors.length === 0) return [];
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const fl of floors) {
    const author = (fl.author || '').trim();
    if (author.length < 2) continue;
    const key = author.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (qLower.includes(key)) {
      matched.push(author);
    }
  }
  return matched;
}

export function buildThreadContextText(opts: {
  communityName: string;
  boardName?: string;
  title: string;
  floors: AiThreadFloorInput[];
  maxFloors?: number;
  maxTotalChars?: number;
  priorityAuthors?: string[];
  priorityFloors?: number[];
}): { contextText: string; includedCount: number } {
  const isAll = opts.maxFloors === 0;
  const effectiveMaxFloors = isAll
    ? Math.min(opts.floors.length, 500)
    : Math.max(1, opts.maxFloors ?? 50);
  const defaultChars = isAll ? 56000 : effectiveMaxFloors > 50 ? 22000 : 13500;
  const maxTotalChars = Math.max(2000, opts.maxTotalChars ?? defaultChars);

  const headerLines: string[] = [
    `【社区】${opts.communityName}${opts.boardName ? ` · ${opts.boardName}` : ''}`,
    `【标题】${stripHtmlTags(opts.title || '（无标题）')}`,
    '【楼层内容】',
  ];
  const headerLen = headerLines.join('\n').length;

  const candidates = opts.floors.slice(0, effectiveMaxFloors);
  if (candidates.length === 0) {
    return { contextText: headerLines.join('\n'), includedCount: 0 };
  }

  const formattedEntries = candidates.map((fl, idx) => {
    const cleanText = stripHtmlTags(fl.text);
    const imgHint =
      fl.imageUrls && fl.imageUrls.length > 0 ? ` [含${fl.imageUrls.length}张配图]` : '';
    const body = cleanText ? cleanText.slice(0, 560) : imgHint ? '(纯图回复)' : '(空内容)';
    const opTag = fl.isOp ? '[楼主]' : '';
    const entry = `${fl.floorLabel} ${fl.author}${opTag}：${body}${imgHint}`;
    return { idx, fl, entry };
  });

  const totalNeeded =
    headerLen + formattedEntries.reduce((sum, item) => sum + item.entry.length + 1, 0);

  if (totalNeeded <= maxTotalChars) {
    return {
      contextText: [...headerLines, ...formattedEntries.map((i) => i.entry)].join('\n'),
      includedCount: formattedEntries.length,
    };
  }

  const priorityAuthorSet = new Set(
    (opts.priorityAuthors || []).map((a) => a.trim().toLowerCase()).filter(Boolean)
  );
  const priorityFloorSet = new Set(opts.priorityFloors || []);

  const selectedIndices = new Set<number>();
  let usedChars = headerLen;

  const tryAdd = (index: number): boolean => {
    if (selectedIndices.has(index)) return true;
    const item = formattedEntries[index];
    if (!item) return false;
    if (usedChars + item.entry.length + 1 > maxTotalChars && selectedIndices.size > 0) {
      return false;
    }
    selectedIndices.add(index);
    usedChars += item.entry.length + 1;
    return true;
  };

  // 1. Always preserve OP first
  tryAdd(0);

  // 2. Preserve explicitly mentioned authors & floor numbers 100% first
  if (priorityAuthorSet.size > 0 || priorityFloorSet.size > 0) {
    for (const item of formattedEntries) {
      const authorLower = (item.fl.author || '').trim().toLowerCase();
      if (priorityAuthorSet.has(authorLower) || priorityFloorSet.has(item.fl.floor)) {
        tryAdd(item.idx);
      }
    }
  }

  // 3. Preserve early context (head) + latest replies (tail)
  const headLimit = Math.min(formattedEntries.length, 18);
  for (let i = 1; i < headLimit; i++) {
    tryAdd(i);
  }
  const tailStart = Math.max(headLimit, formattedEntries.length - 16);
  for (let i = formattedEntries.length - 1; i >= tailStart; i--) {
    tryAdd(i);
  }

  // 4. Evenly sample middle floors with remaining character budget
  const middleIndices: number[] = [];
  for (let i = headLimit; i < tailStart; i++) {
    if (!selectedIndices.has(i)) middleIndices.push(i);
  }
  if (middleIndices.length > 0 && usedChars < maxTotalChars) {
    const remainingBudget = maxTotalChars - usedChars;
    const avgLen =
      middleIndices.reduce((s, idx) => s + formattedEntries[idx].entry.length + 1, 0) /
      middleIndices.length;
    const targetCount = Math.max(1, Math.floor(remainingBudget / Math.max(40, avgLen)));
    const stride = Math.max(1, Math.floor(middleIndices.length / targetCount));
    for (let pos = 0; pos < middleIndices.length; pos += stride) {
      if (!tryAdd(middleIndices[pos])) break;
    }
  }

  const orderedEntries = Array.from(selectedIndices)
    .sort((a, b) => a - b)
    .map((idx) => formattedEntries[idx].entry);

  return {
    contextText: [...headerLines, ...orderedEntries].join('\n'),
    includedCount: orderedEntries.length,
  };
}

export interface AiSelectedImageCandidate {
  url: string;
  floor: number;
  floorLabel: string;
  author: string;
}

export function selectThreadImageCandidates(opts: {
  floors: AiThreadFloorInput[];
  question: string;
  focusFloor?: { floorLabel: string; author: string; imageUrls?: string[] } | null;
  maxImages?: number;
}): {
  selected: AiSelectedImageCandidate[];
  omittedFloors: number[];
  totalThreadImages: number;
} {
  const limit = Math.max(1, opts.maxImages ?? 12);
  const selected: AiSelectedImageCandidate[] = [];
  const seenUrls = new Set<string>();
  const allUniqueUrls = new Set<string>();

  for (const fl of opts.floors) {
    for (const rawUrl of fl.imageUrls || []) {
      const u = rawUrl.trim();
      if (/^https?:\/\//i.test(u)) allUniqueUrls.add(u);
    }
  }
  if (opts.focusFloor?.imageUrls) {
    for (const rawUrl of opts.focusFloor.imageUrls) {
      const u = rawUrl.trim();
      if (/^https?:\/\//i.test(u)) allUniqueUrls.add(u);
    }
  }

  const pushFloorImages = (
    urls: string[] | undefined,
    floor: number,
    floorLabel: string,
    author: string
  ) => {
    if (!urls || urls.length === 0 || selected.length >= limit) return;
    for (const rawUrl of urls) {
      if (selected.length >= limit) break;
      const url = rawUrl.trim();
      if (!/^https?:\/\//i.test(url) || seenUrls.has(url)) continue;
      seenUrls.add(url);
      selected.push({ url, floor, floorLabel, author });
    }
  };

  // Priority 1: Explicitly mentioned floor numbers (e.g. 22楼 / #187)
  const mentionedFloors = extractMentionedFloorsFromQuestion(opts.question);
  for (const targetFloor of mentionedFloors) {
    const matched = opts.floors.find((f) => f.floor === targetFloor);
    if (matched) {
      pushFloorImages(matched.imageUrls, matched.floor, matched.floorLabel, matched.author);
    }
  }

  // Priority 2: Explicitly mentioned author IDs (e.g. TIEMPO123)
  const mentionedAuthors = findMentionedAuthorsInQuestion(opts.question, opts.floors);
  if (mentionedAuthors.length > 0) {
    const authorSet = new Set(mentionedAuthors.map((a) => a.toLowerCase()));
    for (const fl of opts.floors) {
      if (selected.length >= limit) break;
      if (authorSet.has((fl.author || '').trim().toLowerCase())) {
        pushFloorImages(fl.imageUrls, fl.floor, fl.floorLabel, fl.author);
      }
    }
  }

  // Priority 3: Explicitly focused floor (if any)
  if (opts.focusFloor?.imageUrls?.length) {
    pushFloorImages(
      opts.focusFloor.imageUrls,
      -1,
      opts.focusFloor.floorLabel,
      opts.focusFloor.author
    );
  }

  // Priority 4: OP floor images
  if (opts.floors[0]) {
    pushFloorImages(
      opts.floors[0].imageUrls,
      opts.floors[0].floor,
      opts.floors[0].floorLabel,
      opts.floors[0].author
    );
  }

  // Priority 5: Remaining thread floors with images (fills up to limit = 12)
  for (const fl of opts.floors) {
    if (selected.length >= limit) break;
    pushFloorImages(fl.imageUrls, fl.floor, fl.floorLabel, fl.author);
  }

  // Collect floor numbers that still had unselected images (for transparent notice)
  const omittedFloors: number[] = [];
  for (const fl of opts.floors) {
    const hasUnselected = (fl.imageUrls || []).some((rawUrl) => {
      const u = rawUrl.trim();
      return /^https?:\/\//i.test(u) && !seenUrls.has(u);
    });
    if (hasUnselected && !omittedFloors.includes(fl.floor)) {
      omittedFloors.push(fl.floor);
    }
  }

  return {
    selected,
    omittedFloors: omittedFloors.slice(0, 8),
    totalThreadImages: allUniqueUrls.size,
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

function sanitizeDirtyJson(raw: string): string {
  // Escape literal newlines/tabs inside JSON strings and drop trailing commas before } or ]
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function repairTruncatedJson(sanitized: string): string | null {
  const start = sanitized.indexOf('{');
  if (start < 0) return null;
  let src = sanitized.slice(start).trim();
  if (!src) return null;

  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let lastValidClosedIdx = -1;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      const top = stack[stack.length - 1];
      if ((ch === '}' && top === '{') || (ch === ']' && top === '[')) {
        stack.pop();
        lastValidClosedIdx = i;
      }
    }
  }

  // If truncated inside an incomplete entry, rewind to last cleanly closed object/array/string
  const candidates: string[] = [];

  // Candidate 1: trim dangling comma/colon/key on current string and close open brackets
  let c1 = src;
  if (inString) {
    c1 = c1.replace(/\\+$/, '') + '"';
  }
  c1 = c1
    .replace(/,\s*"[^"]*"\s*:\s*$/, '')
    .replace(/,\s*"[^"]*"\s*$/, '')
    .replace(/[:,]\s*$/, '');
  const closeStack1: string[] = [];
  let inStr1 = false;
  let esc1 = false;
  for (let i = 0; i < c1.length; i++) {
    const ch = c1[i];
    if (inStr1) {
      if (esc1) esc1 = false;
      else if (ch === '\\') esc1 = true;
      else if (ch === '"') inStr1 = false;
    } else if (ch === '"') {
      inStr1 = true;
    } else if (ch === '{') {
      closeStack1.push('}');
    } else if (ch === '[') {
      closeStack1.push(']');
    } else if (ch === '}' || ch === ']') {
      closeStack1.pop();
    }
  }
  candidates.push(c1.replace(/,\s*$/, '') + closeStack1.reverse().join(''));

  // Candidate 2: slice at lastValidClosedIdx (e.g. right after the last complete {...} item)
  if (lastValidClosedIdx > 0 && lastValidClosedIdx < src.length - 1) {
    let c2 = src.slice(0, lastValidClosedIdx + 1).replace(/,\s*$/, '');
    const closeStack2: string[] = [];
    let inStr2 = false;
    let esc2 = false;
    for (let i = 0; i < c2.length; i++) {
      const ch = c2[i];
      if (inStr2) {
        if (esc2) esc2 = false;
        else if (ch === '\\') esc2 = true;
        else if (ch === '"') inStr2 = false;
      } else if (ch === '"') {
        inStr2 = true;
      } else if (ch === '{') {
        closeStack2.push('}');
      } else if (ch === '[') {
        closeStack2.push(']');
      } else if (ch === '}' || ch === ']') {
        closeStack2.pop();
      }
    }
    candidates.push(c2 + closeStack2.reverse().join(''));
  }

  for (const cand of candidates) {
    try {
      const cleaned = cand.replace(/,\s*([}\]])/g, '$1');
      JSON.parse(cleaned);
      return cleaned;
    } catch {
      // try next repair strategy
    }
  }
  return null;
}

function tryParseSummaryObject(rawText: string): Record<string, unknown> | null {
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = stripped.indexOf('{');
  if (firstBrace < 0) return null;
  const lastBrace = stripped.lastIndexOf('}');
  const jsonSlice =
    lastBrace > firstBrace ? stripped.slice(firstBrace, lastBrace + 1) : stripped.slice(firstBrace);

  // Attempt 1: direct parse
  try {
    const obj = JSON.parse(jsonSlice);
    if (obj && typeof obj === 'object') return obj as Record<string, unknown>;
  } catch {
    // continue
  }

  // Attempt 2: sanitize newlines & trailing commas
  const sanitizedFull = sanitizeDirtyJson(stripped.slice(firstBrace));
  const sanitizedSlice = sanitizeDirtyJson(jsonSlice);
  try {
    const obj = JSON.parse(sanitizedSlice);
    if (obj && typeof obj === 'object') return obj as Record<string, unknown>;
  } catch {
    // continue
  }

  // Attempt 3: repair truncated JSON (e.g. cut off mid-jargons by reasoning model token cap)
  const repaired = repairTruncatedJson(sanitizedFull);
  if (repaired) {
    try {
      const obj = JSON.parse(repaired);
      if (obj && typeof obj === 'object') return obj as Record<string, unknown>;
    } catch {
      // continue
    }
  }

  // Attempt 4: regex fallback extraction so raw JSON syntax never leaks to the user
  const conclusionM = sanitizedFull.match(/"conclusion"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (conclusionM) {
    let conclusion = conclusionM[1];
    try {
      conclusion = JSON.parse(`"${conclusionM[1]}"`);
    } catch {
      // keep raw unescaped string
    }
    const bullets: Array<{ text: string; floors: number[] }> = [];
    const bulletRe = /"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"floors"\s*:\s*\[([^\]]*)\]/g;
    let bm: RegExpExecArray | null;
    while ((bm = bulletRe.exec(sanitizedFull)) !== null) {
      let text = bm[1];
      try {
        text = JSON.parse(`"${bm[1]}"`);
      } catch {
        // keep
      }
      const floors = bm[2]
        .split(',')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isFinite(n));
      if (text.trim()) bullets.push({ text, floors });
    }
    return { conclusion, bullets, stances: [], jargons: [], suggestedQuestions: [] };
  }

  return null;
}

export function parseThreadSummaryJson(rawText: string): AiThreadSummaryData {
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = tryParseSummaryObject(stripped);
  if (parsed) {
    const conclusion =
      typeof parsed.conclusion === 'string' && parsed.conclusion.trim()
        ? stripHtmlTags(parsed.conclusion)
        : '';

    const rawBullets = Array.isArray(parsed.bullets) ? parsed.bullets : [];
    const bullets: AiSummaryBullet[] = rawBullets
      .map((item) => {
        if (typeof item === 'string' && item.trim()) {
          const clean = stripHtmlTags(item);
          return clean ? { text: clean, floors: extractFloorNumbersFromText(clean) } : null;
        }
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const text = stripHtmlTags(String(obj.text || obj.point || ''));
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
        const label = stripHtmlTags(String(obj.label || obj.side || ''));
        if (!label) return null;
        const pctNum = Number(obj.percent);
        const percent = Number.isFinite(pctNum)
          ? Math.max(0, Math.min(100, Math.round(pctNum)))
          : 0;
        const detail = stripHtmlTags(String(obj.detail || ''));
        return { label, percent, detail };
      })
      .filter((x): x is AiSummaryStance => x !== null)
      .slice(0, 4);

    const rawJargons = Array.isArray(parsed.jargons) ? parsed.jargons : [];
    const jargons: AiSummaryJargon[] = rawJargons
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const obj = item as Record<string, unknown>;
        const term = stripHtmlTags(String(obj.term || obj.word || ''));
        const explain = stripHtmlTags(String(obj.explain || obj.meaning || ''));
        if (!term || !explain) return null;
        return { term, explain };
      })
      .filter((x): x is AiSummaryJargon => x !== null)
      .slice(0, 6);

    const rawSuggested = Array.isArray(parsed.suggestedQuestions)
      ? parsed.suggestedQuestions
      : Array.isArray(parsed.followUpQuestions)
        ? parsed.followUpQuestions
        : [];
    const suggestedQuestions = Array.from(
      new Set(
        rawSuggested
          .map((q) => (typeof q === 'string' ? stripHtmlTags(q) : ''))
          .filter((q) => q.length >= 4 && q.length <= 32)
      )
    ).slice(0, 4);

    if (conclusion || bullets.length > 0) {
      return {
        conclusion: conclusion || bullets[0]?.text || '已完成本帖内容归纳。',
        bullets,
        stances,
        jargons,
        suggestedQuestions,
      };
    }
  }

  const plainLines = stripped
    .split(/\r?\n/)
    .map((l) => stripHtmlTags(l.replace(/^[-*•\d.)\s]+/, '')))
    .filter(Boolean);

  return {
    conclusion: plainLines[0] || stripHtmlTags(stripped).slice(0, 180) || '已完成本帖内容归纳。',
    bullets: plainLines.slice(1, 5).map((line) => ({
      text: line,
      floors: extractFloorNumbersFromText(line),
    })),
    stances: [],
    jargons: [],
    suggestedQuestions: [],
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
  imageManifestNote?: string;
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
    '  "bullets": [{"text": "干货/关键事实或要点（精炼）", "floors": [1, 14]}],',
    '  "stances": [{"label": "主要观点或阵营简称", "percent": 60, "detail": "一句话说明该观点理由"}],',
    '  "jargons": [{"term": "帖中出现的黑话/缩写/专有名词", "explain": "大白话解释"}],',
    '  "suggestedQuestions": ["紧扣本帖内容、读者最想接着追问的短问题1（≤16字）", "短问题2（≤16字）", "短问题3（≤16字）"]',
    '}',
    '硬性要求：',
    '1. 所有 JSON 字段的文本内容必须严格使用简体中文输出（严禁使用英文总结，原帖专有名词/缩写除外）；',
    '2. bullets 给 3~4 条；stances 给 2~3 条且 percent 总和为 100；jargons 若帖中无黑话或术语可返回空数组 []；',
    '3. suggestedQuestions 给 2~3 条贴合本帖实际话题的中文短问题；floors 填阿拉伯楼层号；',
    '4. 务必确保输出完整且合法的 JSON（字符串内不要直接换行）。',
  ].join('\n');

  const userContent = [
    '请使用简体中文快速省流总结以下帖子内容（严格按 JSON 格式输出）：',
    opts.imageManifestNote ? `\n${opts.imageManifestNote}` : '',
    `\n${contextText}`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callAiChat({
    ...opts.endpoint,
    systemPrompt,
    messages: [
      {
        role: 'user',
        content: userContent,
        images: opts.images && opts.images.length > 0 ? opts.images : undefined,
      },
    ],
    maxTokens: 4096,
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
  imageManifestNote?: string;
  focusFloorNote?: string;
  fetchImpl?: typeof fetch;
}): Promise<AiChatResponse> {
  const priorityAuthors = findMentionedAuthorsInQuestion(opts.question, opts.floors);
  const priorityFloors = extractMentionedFloorsFromQuestion(opts.question);
  const { contextText } = buildThreadContextText({
    communityName: opts.communityName,
    boardName: opts.boardName,
    title: opts.title,
    floors: opts.floors,
    maxFloors: opts.maxFloors,
    priorityAuthors,
    priorityFloors,
  });

  const systemPrompt = [
    `你是${opts.communityName}贴内阅读助手，负责结合当前帖子楼层（和附带配图）准确、简洁地回答用户提问。`,
    '回答要求：',
    '1. 必须全程严格使用简体中文清晰分段回答（严禁擅自切换英文，除非用户明确要求）；',
    '2. 优先依据帖内事实与随消息附带的配图内容回答，引用具体楼层时统一标注为 #数字 格式（如 #6、#14、#23），方便客户端生成可跳转楼层标签；',
    '3. 若用户询问某位 ID 在本帖的发言或观点，请把该用户在本帖出现的所有楼层按顺序逐层列出，每一层都务必标出对应 #楼号；若随消息附带了该楼层的配图，请一并结合图片内容描述清楚；',
    '4. 若帖内没提到或当前未抓取到对应楼层/配图，如实说明后再结合常识补充。',
    '',
    '以下是当前帖子上下文：',
    contextText,
    opts.focusFloorNote ? `\n【用户特别关注的楼层】\n${stripHtmlTags(opts.focusFloorNote)}` : '',
    opts.imageManifestNote ? `\n${opts.imageManifestNote}` : '',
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
    maxTokens: 4096,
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
      '改成尖锐接地气的「阴阳怪气」坛友口语反讽风格：1) 先用大白话直接点破对方的小心思、双标或逻辑漏洞，再紧跟一句反问或对比回旋镖拆台；2) 全程真人短平快口语，控制在 1~2 句话内，不长篇大论；3) 严禁 AI 腔和书面客套（绝对不用破折号“——”，不用“不得不说/真有远见/确实/替您规划/格局打开/某种程度上”等书面词）；4) 严禁脏话粗口、人身诅咒及地域/群体歧视攻击，只针对言论逻辑犀利回怼。',
    structured: '把观点、论据或问题整理成清晰的 1/2/3 条理结构，重点突出、逻辑清楚，方便楼主和吧友一眼看懂。',
  };

  const systemPrompt = [
    `你是${communityLabel}的回帖润色助手。请严格遵循要求改写用户的回复草稿：`,
    `- 目标风格：${styleDesc[opts.style]}`,
    '- 必须使用简体中文输出改写正文（保留原文中的英文专有名词/缩写和表情标签）。',
    '- 严禁编造用户没说过的事实。',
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
    maxTokens: 2048,
    timeoutMs: 30000,
    fetchImpl: opts.fetchImpl,
  });
}
