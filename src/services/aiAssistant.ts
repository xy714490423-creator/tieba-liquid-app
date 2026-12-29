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
  signal?: AbortSignal;
  googleThinkingBudget?: number;
  googleThinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  openAiReasoningEffort?: 'low' | 'medium' | 'high';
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
  isAborted?: boolean;

  constructor(
    message: string,
    opts?: { status?: number; isRateLimit?: boolean; isAuthError?: boolean; isAborted?: boolean }
  ) {
    super(message);
    this.name = 'AiRequestError';
    this.status = opts?.status;
    this.isRateLimit = opts?.isRateLimit;
    this.isAuthError = opts?.isAuthError;
    this.isAborted = opts?.isAborted;
  }
}

export function sanitizeAiErrorText(raw: string, apiKey?: string): string {
  if (!raw) return '';
  let text = String(raw);

  const cleanKey = (apiKey || '').trim();
  if (cleanKey.length >= 4) {
    text = text.split(cleanKey).join('[REDACTED]');
    try {
      const encoded = encodeURIComponent(cleanKey);
      if (encoded && encoded !== cleanKey) {
        text = text.split(encoded).join('[REDACTED]');
      }
    } catch {
      // ignore encode errors
    }
  }

  // Redact URL embedded credentials (user:pass@host or token@host)
  text = text.replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[REDACTED]:[REDACTED]@');
  text = text.replace(/(https?:\/\/)([^@/\s]+)@/gi, '$1[REDACTED]@');

  // Redact query parameter keys/tokens
  text = text.replace(
    /([?&](?:key|api_key|apikey|token|access_token|secret)=)[^&\s#'"]+/gi,
    '$1[REDACTED]'
  );

  // Redact Authorization Bearer and common header key leaks
  text = text.replace(/\b(Bearer\s+)[A-Za-z0-9._\-~+/=]{4,}/gi, '$1[REDACTED]');
  text = text.replace(
    /\b((?:x-api-key|x-goog-api-key|api[-_]?key)\s*[:=]\s*)([^\s,;'"&}]+)/gi,
    '$1[REDACTED]'
  );

  // Redact well-known provider key formats
  text = text.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
  text = text.replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, '[REDACTED]');
  text = text.replace(/\bgsk_[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]');

  return text;
}

function ensureHttpScheme(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return trimmed;
  if (
    /^(\[::1\]|localhost\b|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[a-z0-9-]+\.(local|lan)\b)/i.test(
      trimmed
    )
  ) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

function isLocalOrLanHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h) return false;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.lan') ||
    h === '::1' ||
    h === '0:0:0:0:0:0:0:1'
  ) {
    return true;
  }
  // IPv6 ULA fc00::/7 and link-local fe80::/10 (require ':' so fc*/fd*/fe* public domains never match)
  if (h.includes(':') && /^(?:(?:fc|fd)[0-9a-f]{2}|fe[89ab][0-9a-f]):/i.test(h)) {
    return true;
  }
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if (a > 255 || b > 255 || c > 255 || d > 255) return false;
    if (a === 127) return true; // loopback
    if (a === 10) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    // Tailscale / private CGNAT LAN (explicitly exclude Alibaba Cloud metadata 100.100.100.200)
    if (a === 100 && b >= 64 && b <= 127 && !(b === 100 && c === 100 && d === 200)) {
      return true;
    }
  }
  return false;
}

function parseCleanBaseUrl(raw: string): URL | null {
  const withScheme = ensureHttpScheme(raw);
  if (!withScheme) return null;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  // Strip mistakenly pasted userinfo, query parameters (e.g. ?key=...), and fragments
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  return parsed;
}

function validateAndSanitizeBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) {
    throw new AiRequestError('尚未配置 API 接口地址，请先在「AI 助手设置」中填写');
  }
  const withScheme = ensureHttpScheme(trimmed);
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new AiRequestError('API 接口地址格式无效，请检查域名或端口格式');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AiRequestError('API 接口地址仅支持 https://（本机或局域网端口允许 http://）');
  }
  if (!parsed.hostname) {
    throw new AiRequestError('API 接口地址缺少主机名，请填写完整网址');
  }
  if (parsed.protocol === 'http:' && !isLocalOrLanHost(parsed.hostname)) {
    throw new AiRequestError(
      '公网 API 接口地址必须使用 https:// 加密连接（仅本机 localhost/[::1] 或局域网端口允许 http://）'
    );
  }
  // Strip userinfo, query, and hash
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  return stripTrailingSlashes(parsed.toString());
}

export function normalizeOpenAiBaseUrl(raw: string): string {
  const parsed = parseCleanBaseUrl(raw);
  if (!parsed) {
    const fallback = stripTrailingSlashes(ensureHttpScheme(raw));
    if (!fallback) return '';
    return fallback.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '');
  }

  const pathname = stripTrailingSlashes(parsed.pathname || '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');

  if (!pathname) {
    return `${parsed.origin}/v1`;
  }
  return `${parsed.origin}${pathname}`;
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
  if (!raw.trim()) return 'https://generativelanguage.googleapis.com';
  const parsed = parseCleanBaseUrl(raw);
  if (!parsed) {
    const withScheme = stripTrailingSlashes(ensureHttpScheme(raw));
    return withScheme.replace(/\/(v1beta|v1)(\/models.*)?$/i, '');
  }
  const pathname = stripTrailingSlashes(parsed.pathname || '').replace(
    /\/(v1beta|v1)(\/models.*)?$/i,
    ''
  );
  return `${parsed.origin}${pathname}`;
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
  if (!raw.trim()) return 'https://api.anthropic.com/v1';
  const parsed = parseCleanBaseUrl(raw);
  const base = parsed
    ? stripTrailingSlashes(`${parsed.origin}${parsed.pathname || ''}`)
    : stripTrailingSlashes(ensureHttpScheme(raw));
  const stripped = base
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

function extractApiErrorDetail(payload: unknown, rawText: string, apiKey?: string): string {
  let detail = '';
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const err = obj.error;
    if (typeof err === 'string' && err.trim()) {
      detail = err.trim();
    } else if (err && typeof err === 'object') {
      const errObj = err as Record<string, unknown>;
      const msg = errObj.message;
      if (typeof msg === 'string' && msg.trim()) {
        detail = msg.trim();
      } else {
        const typeVal = errObj.type;
        const statusVal = errObj.status;
        if (typeof typeVal === 'string' && typeVal.trim()) {
          detail = typeVal.trim();
        } else if (typeof statusVal === 'string' && statusVal.trim()) {
          detail = statusVal.trim();
        }
      }
    }
    if (!detail && typeof obj.message === 'string' && obj.message.trim()) {
      detail = obj.message.trim();
    }
  }
  if (!detail) {
    detail = rawText.replace(/\s+/g, ' ').trim();
  }
  return sanitizeAiErrorText(detail, apiKey).slice(0, 180);
}

export function formatFriendlyAiHttpError(
  status: number,
  detail: string,
  apiKey?: string
): AiRequestError {
  const safeDetail = sanitizeAiErrorText(detail, apiKey);
  const shortDetail = safeDetail ? `（${safeDetail.slice(0, 140)}）` : '';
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

function extractValidHttpErrorStatus(errObj: Record<string, unknown>): number {
  const candidates = [errObj.code, errObj.status, errObj.httpStatus, errObj.statusCode];
  for (const cand of candidates) {
    if (typeof cand === 'number' && Number.isInteger(cand) && cand >= 400 && cand < 600) {
      return cand;
    }
    if (typeof cand === 'string' && /^\d{3}$/.test(cand.trim())) {
      const parsedNum = Number(cand.trim());
      if (parsedNum >= 400 && parsedNum < 600) {
        return parsedNum;
      }
    }
  }
  const statusStr = typeof errObj.status === 'string' ? errObj.status.trim().toUpperCase() : '';
  if (statusStr === 'RESOURCE_EXHAUSTED') return 429;
  if (statusStr === 'UNAUTHENTICATED') return 401;
  if (statusStr === 'PERMISSION_DENIED') return 403;
  if (statusStr === 'NOT_FOUND') return 404;
  if (statusStr === 'UNAVAILABLE' || statusStr === 'INTERNAL' || statusStr === 'DEADLINE_EXCEEDED') {
    return 503;
  }
  return 0;
}

function checkHttp200BusinessError(
  parsed: Record<string, unknown> | null,
  rawText: string,
  apiKey?: string
): void {
  if (!parsed || !parsed.error) return;
  const errVal = parsed.error;
  let status = 0;
  if (errVal && typeof errVal === 'object') {
    status = extractValidHttpErrorStatus(errVal as Record<string, unknown>);
  }
  const detail = extractApiErrorDetail(parsed, rawText, apiKey);
  if (status >= 400) {
    throw formatFriendlyAiHttpError(status, detail, apiKey);
  }
  const lower = detail.toLowerCase();
  const isAuthError =
    /invalid.*key|unauthoriz|unauthenticated|permission_denied|forbidden|auth|鉴权|密钥/.test(lower);
  const isRateLimit = /rate.?limit|resource_exhausted|quota|too many|429|限流|额度/.test(lower);
  throw new AiRequestError(
    detail ? `接口返回业务错误：${detail.slice(0, 160)}` : '接口返回了业务错误，请检查密钥与模型配置',
    { isAuthError, isRateLimit }
  );
}

function readTextWithSignal(resp: Response, signal: AbortSignal): Promise<string> {
  if (signal.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise<string>((resolve, reject) => {
    const onAbort = () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    resp
      .text()
      .then((text) => {
        signal.removeEventListener('abort', onAbort);
        resolve(text);
      })
      .catch((err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      });
  });
}

async function fetchTextWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  externalSignal?: AbortSignal,
  apiKey?: string
): Promise<{ resp: Response; rawText: string }> {
  if (externalSignal?.aborted) {
    throw new AiRequestError('请求已取消', { isAborted: true });
  }

  const controller = new AbortController();
  let timedOut = false;
  let userAborted = false;

  const onExternalAbort = () => {
    userAborted = true;
    controller.abort();
  };
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const resp = await fetchImpl(url, { ...init, signal: controller.signal });
    const rawText = await readTextWithSignal(resp, controller.signal);
    return { resp, rawText };
  } catch (err: unknown) {
    if (userAborted || externalSignal?.aborted) {
      throw new AiRequestError('请求已取消', { isAborted: true });
    }
    if (timedOut || (err instanceof Error && err.name === 'AbortError')) {
      throw new AiRequestError(
        `请求超时（>${Math.round(timeoutMs / 1000)} 秒），请检查网络或切换更快的模型`
      );
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = sanitizeAiErrorText(rawMsg, apiKey);
    throw new AiRequestError(`网络连接失败：${safeMsg}（请确认代理、端口或域名可达）`);
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function stripThinkingTags(raw: string): string {
  if (!raw) return '';
  let out = raw;
  // Drop chain-of-thought before an orphan closing </think> (e.g. when prompt template prefilled <think>)
  const firstClose = out.search(/<\/think>/i);
  if (firstClose !== -1) {
    const firstOpen = out.search(/<think\b[^>]*>/i);
    if (firstOpen === -1 || firstClose < firstOpen) {
      out = out.replace(/^[\s\S]*?<\/think>/i, '');
    }
  }
  out = out.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
  // Drop unclosed trailing <think> trace if reasoning hit the token ceiling
  out = out.replace(/<think\b[^>]*>[\s\S]*$/gi, '');
  return out.trim();
}

function getNormalizedModelBaseName(model: string): string {
  const clean = (model || '').trim().toLowerCase().replace(/^models\//, '');
  return clean.includes('/') ? clean.slice(clean.lastIndexOf('/') + 1) : clean;
}

function isOpenAiReasoningModel(model: string): boolean {
  const baseName = getNormalizedModelBaseName(model);
  return /^(?:o1|o3|o4)(?:$|[-._])|^gpt-5(?:$|[-._])/.test(baseName);
}

function isGemini3OrNewerModel(model: string): boolean {
  const baseName = getNormalizedModelBaseName(model);
  return /^gemini-(?:[3-9]|\d{2,})(?:$|[-._])/.test(baseName);
}

function isGemini25ProModel(model: string): boolean {
  const baseName = getNormalizedModelBaseName(model);
  return /^gemini-2\.5-pro(?:$|[-._])/.test(baseName);
}

function isReasoningOrThinkingModel(model: string): boolean {
  const baseName = getNormalizedModelBaseName(model);
  if (
    isOpenAiReasoningModel(baseName) ||
    isGemini3OrNewerModel(baseName) ||
    isGemini25ProModel(baseName)
  ) {
    return true;
  }
  return (
    /(?:^|[-._])deepseek-(?:reasoner|r1)(?:$|[-._:])/.test(baseName) ||
    /(?:^|[-._])qwq(?:$|[-._:])/.test(baseName) ||
    /qwen-?qwq/.test(baseName) ||
    /(?:^|[-._])r1(?:$|[-._:])/.test(baseName) ||
    /thinking/.test(baseName)
  );
}

function usesMaxCompletionTokens(model: string): boolean {
  return isOpenAiReasoningModel(model);
}

function validateEndpoint(req: AiRuntimeEndpoint): {
  baseUrl: string;
  apiKey: string;
  model: string;
} {
  const baseUrl = validateAndSanitizeBaseUrl(req.baseUrl);
  const apiKey = req.apiKey.trim();
  const model = req.model.trim();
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

    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: maxTokens,
    };
    if (req.googleThinkingLevel) {
      generationConfig.thinkingConfig = {
        thinkingLevel: req.googleThinkingLevel.toUpperCase(),
      };
    } else if (
      typeof req.googleThinkingBudget === 'number' &&
      Number.isFinite(req.googleThinkingBudget)
    ) {
      generationConfig.thinkingConfig = {
        thinkingBudget: Math.max(0, Math.round(req.googleThinkingBudget)),
      };
    }

    const body: Record<string, unknown> = {
      contents,
      generationConfig,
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

    const { resp, rawText } = await fetchTextWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs,
      fetchImpl,
      req.signal,
      apiKey
    );
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!resp.ok) {
      throw formatFriendlyAiHttpError(
        resp.status,
        extractApiErrorDetail(parsed, rawText, apiKey),
        apiKey
      );
    }
    checkHttp200BusinessError(parsed, rawText, apiKey);

    const candidates = Array.isArray(parsed?.candidates) ? parsed.candidates : [];
    const firstCandidate = candidates[0] as Record<string, unknown> | undefined;
    const contentObj = firstCandidate?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(contentObj?.parts) ? contentObj.parts : [];
    const rawReply = parts
      .map((part) => {
        if (!part || typeof part !== 'object') return '';
        const p = part as Record<string, unknown>;
        if (p.thought === true) return '';
        return typeof p.text === 'string' ? p.text : '';
      })
      .join('');
    const text = stripThinkingTags(rawReply);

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

    // Anthropic native API expects x-api-key only (do NOT send conflicting Authorization: Bearer)
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (apiKey) {
      headers['x-api-key'] = apiKey;
    }

    const { resp, rawText } = await fetchTextWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs,
      fetchImpl,
      req.signal,
      apiKey
    );
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!resp.ok) {
      throw formatFriendlyAiHttpError(
        resp.status,
        extractApiErrorDetail(parsed, rawText, apiKey),
        apiKey
      );
    }
    checkHttp200BusinessError(parsed, rawText, apiKey);

    const contentArr = Array.isArray(parsed?.content) ? parsed.content : [];
    const rawReply = contentArr
      .map((item) => {
        if (!item || typeof item !== 'object') return '';
        const b = item as Record<string, unknown>;
        return b.type === 'text' && typeof b.text === 'string' ? b.text : '';
      })
      .join('');
    const text = stripThinkingTags(rawReply);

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
    stream: false,
  };
  if (usesMaxCompletionTokens(model)) {
    body.max_completion_tokens = maxTokens;
  } else {
    body.max_tokens = maxTokens;
  }
  if (req.openAiReasoningEffort) {
    body.reasoning_effort = req.openAiReasoningEffort;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const { resp, rawText } = await fetchTextWithTimeout(
    url,
    { method: 'POST', headers, body: JSON.stringify(body) },
    timeoutMs,
    fetchImpl,
    req.signal,
    apiKey
  );
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = null;
  }

  if (!resp.ok) {
    throw formatFriendlyAiHttpError(
      resp.status,
      extractApiErrorDetail(parsed, rawText, apiKey),
      apiKey
    );
  }
  checkHttp200BusinessError(parsed, rawText, apiKey);

  const choices = Array.isArray(parsed?.choices) ? parsed.choices : [];
  const firstChoice = choices[0] as Record<string, unknown> | undefined;
  const msgObj = firstChoice?.message as Record<string, unknown> | undefined;
  let rawReply = '';
  if (typeof msgObj?.content === 'string') {
    rawReply = msgObj.content;
  } else if (Array.isArray(msgObj?.content)) {
    rawReply = msgObj.content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as Record<string, unknown>).text === 'string'
        ) {
          return (part as Record<string, unknown>).text as string;
        }
        return '';
      })
      .join('');
  }

  const text = stripThinkingTags(rawReply);

  if (!text) {
    const hasReasoningOnly =
      (typeof msgObj?.reasoning_content === 'string' && msgObj.reasoning_content.trim().length > 0) ||
      (typeof msgObj?.reasoning === 'string' && msgObj.reasoning.trim().length > 0) ||
      /<\/?think\b/i.test(rawReply);
    if (hasReasoningOnly) {
      throw new AiRequestError(
        '推理模型思考内容已耗尽输出上限，未返回最终正文，请重试或切换更快的模型'
      );
    }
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
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<string[]> {
  const baseUrl = validateAndSanitizeBaseUrl(opts.baseUrl);
  const apiKey = opts.apiKey.trim();
  if (!apiKey && !opts.keyOptional) {
    throw new AiRequestError('拉取模型列表前请先填写 API 密钥', { isAuthError: true });
  }

  const fetchImpl = opts.fetchImpl || fetch;
  const timeoutMs = opts.timeoutMs ?? 20000;

  if (opts.protocol === 'google') {
    const url = buildGoogleModelsUrl(baseUrl);
    const headers: Record<string, string> = {};
    if (apiKey) headers['x-goog-api-key'] = apiKey;
    const { resp, rawText } = await fetchTextWithTimeout(
      url,
      { method: 'GET', headers },
      timeoutMs,
      fetchImpl,
      opts.signal,
      apiKey
    );
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
    if (!resp.ok) {
      throw formatFriendlyAiHttpError(
        resp.status,
        extractApiErrorDetail(parsed, rawText, apiKey),
        apiKey
      );
    }
    checkHttp200BusinessError(parsed, rawText, apiKey);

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
    }
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const { resp, rawText } = await fetchTextWithTimeout(
    url,
    { method: 'GET', headers },
    timeoutMs,
    fetchImpl,
    opts.signal,
    apiKey
  );
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = null;
  }
  if (!resp.ok) {
    throw formatFriendlyAiHttpError(
      resp.status,
      extractApiErrorDetail(parsed, rawText, apiKey),
      apiKey
    );
  }
  checkHttp200BusinessError(parsed, rawText, apiKey);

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
  endpoint: AiRuntimeEndpoint & { fetchImpl?: typeof fetch; signal?: AbortSignal }
): Promise<AiConnectionTestResult> {
  const isReasoning = isReasoningOrThinkingModel(endpoint.model);
  const testMaxTokens = isReasoning ? 512 : 128;
  const isGoogle = endpoint.protocol === 'google';
  const isOpenAiReasoning =
    endpoint.protocol === 'openai' && isOpenAiReasoningModel(endpoint.model);

  let googleThinkingOpts: Pick<AiChatRequest, 'googleThinkingBudget' | 'googleThinkingLevel'> = {};
  if (isGoogle) {
    if (isGemini3OrNewerModel(endpoint.model)) {
      googleThinkingOpts = { googleThinkingLevel: 'low' };
    } else if (!isGemini25ProModel(endpoint.model)) {
      googleThinkingOpts = { googleThinkingBudget: 0 };
    }
  }

  const openAiReasoningOpts: Pick<AiChatRequest, 'openAiReasoningEffort'> = isOpenAiReasoning
    ? { openAiReasoningEffort: 'low' }
    : {};

  const baseReq: AiChatRequest = {
    ...endpoint,
    systemPrompt: 'You are a connection health check responder. Reply briefly with OK.',
    messages: [{ role: 'user', content: 'Hi, reply OK.' }],
    maxTokens: testMaxTokens,
    timeoutMs: 25000,
  };

  try {
    const res = await callAiChat({
      ...baseReq,
      ...googleThinkingOpts,
      ...openAiReasoningOpts,
    });
    return {
      ok: true,
      latencyMs: res.latencyMs,
      replyPreview: res.text.slice(0, 60),
      model: res.model,
    };
  } catch (err) {
    const shouldRetryWithoutGoogleThinking =
      isGoogle &&
      (googleThinkingOpts.googleThinkingBudget !== undefined ||
        googleThinkingOpts.googleThinkingLevel !== undefined) &&
      err instanceof AiRequestError &&
      err.status === 400 &&
      /thinking/i.test(err.message) &&
      !endpoint.signal?.aborted;

    const shouldRetryWithoutOpenAiReasoning =
      isOpenAiReasoning &&
      err instanceof AiRequestError &&
      err.status === 400 &&
      /reasoning|unsupported|unknown/i.test(err.message) &&
      !endpoint.signal?.aborted;

    if (shouldRetryWithoutGoogleThinking || shouldRetryWithoutOpenAiReasoning) {
      const retryRes = await callAiChat({
        ...baseReq,
        maxTokens: 512,
      });
      return {
        ok: true,
        latencyMs: retryRes.latencyMs,
        replyPreview: retryRes.text.slice(0, 60),
        model: retryRes.model,
      };
    }
    throw err;
  }
}

export function stripHtmlTags(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(
      /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/g,
      ''
    )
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

function parseFloorNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) return null;
    const n = Number(digits);
    return Number.isInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function removeTrailingCommasOutsideStrings(src: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      out += ch;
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
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j])) j++;
      if (j < src.length && (src[j] === '}' || src[j] === ']')) {
        // Drop trailing comma outside string literals
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function sanitizeDirtyJson(raw: string): string {
  // Single-pass string-aware sanitizer:
  // 1. Escapes ALL unescaped ASCII control characters (< 0x20) inside JSON string literals.
  // 2. Drops trailing commas before } or ] ONLY outside JSON string literals.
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
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        if (ch === '\n') {
          out += '\\n';
        } else if (ch === '\r') {
          if (raw[i + 1] !== '\n') {
            out += '\\r';
          }
        } else if (ch === '\t') {
          out += '\\t';
        } else if (ch === '\b') {
          out += '\\b';
        } else if (ch === '\f') {
          out += '\\f';
        } else {
          out += `\\u${code.toString(16).padStart(4, '0')}`;
        }
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }
      if (ch === ',') {
        let j = i + 1;
        while (j < raw.length && /\s/.test(raw[j])) j++;
        if (j < raw.length && (raw[j] === '}' || raw[j] === ']')) {
          continue;
        }
      }
      out += ch;
    }
  }
  return out;
}

function repairTruncatedJson(sanitized: string): string | null {
  const start = sanitized.indexOf('{');
  if (start < 0) return null;
  const src = sanitized.slice(start).trim();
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

  const candidates: string[] = [];

  // Candidate 1: trim dangling comma/colon/key on current string and close open brackets
  let c1 = src;
  if (inString) {
    // Strip an incomplete trailing escape (odd number of backslashes) before closing quote
    c1 = c1.replace(/\\+$/, (m) => (m.length % 2 === 1 ? m.slice(0, -1) : m)) + '"';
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

  // Candidate 2: slice at lastValidClosedIdx (right after the last complete {...} item)
  if (lastValidClosedIdx > 0 && lastValidClosedIdx < src.length - 1) {
    const c2 = src.slice(0, lastValidClosedIdx + 1).replace(/,\s*$/, '');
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
      const cleaned = removeTrailingCommasOutsideStrings(cand);
      JSON.parse(cleaned);
      return cleaned;
    } catch {
      // try next repair strategy
    }
  }
  return null;
}

function decodeJsonStringFragment(rawFragment: string): string {
  const safe = rawFragment.replace(/\\+$/, (m) => (m.length % 2 === 1 ? m.slice(0, -1) : m));
  try {
    return JSON.parse(`"${safe}"`);
  } catch {
    return safe
      .replace(/\\n/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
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

  // Attempt 2: sanitize control chars & trailing commas outside strings
  const sanitizedFull = sanitizeDirtyJson(stripped.slice(firstBrace));
  const sanitizedSlice = sanitizeDirtyJson(jsonSlice);
  try {
    const obj = JSON.parse(sanitizedSlice);
    if (obj && typeof obj === 'object') return obj as Record<string, unknown>;
  } catch {
    // continue
  }

  // Attempt 3: repair truncated JSON (e.g. cut off mid-jargons or mid-conclusion)
  const repaired = repairTruncatedJson(sanitizedFull);
  if (repaired) {
    try {
      const obj = JSON.parse(repaired);
      if (obj && typeof obj === 'object') return obj as Record<string, unknown>;
    } catch {
      // continue
    }
  }

  // Attempt 4: regex fallback extraction (including truncated unclosed conclusion string)
  const conclusionM =
    sanitizedFull.match(/"conclusion"\s*:\s*"((?:[^"\\]|\\.)*)"/) ||
    sanitizedFull.match(/"conclusion"\s*:\s*"((?:[^"\\]|\\.)*)/);
  if (conclusionM) {
    const conclusion = decodeJsonStringFragment(conclusionM[1]).trim();
    const bullets: Array<{ text: string; floors: number[] }> = [];
    const bulletRe = /"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"floors"\s*:\s*\[([^\]]*)\]/g;
    let bm: RegExpExecArray | null;
    while ((bm = bulletRe.exec(sanitizedFull)) !== null) {
      const text = decodeJsonStringFragment(bm[1]).trim();
      const floors = bm[2]
        .split(',')
        .map((n) => parseFloorNumber(n.trim()))
        .filter((n): n is number => n !== null);
      if (text) bullets.push({ text, floors });
    }
    if (conclusion || bullets.length > 0) {
      return { conclusion, bullets, stances: [], jargons: [], suggestedQuestions: [] };
    }
  }

  return null;
}

function looksLikeRawJsonFragment(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return (
    t.startsWith('{') ||
    t.startsWith('[') ||
    /"(?:conclusion|bullets|stances|jargons|suggestedQuestions)"\s*:/.test(t)
  );
}

export function parseThreadSummaryJson(rawText: string): AiThreadSummaryData {
  const withoutThinking = stripThinkingTags(rawText);
  const stripped = withoutThinking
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
                .map((n) => parseFloorNumber(n))
                .filter((n): n is number => n !== null)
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

  // Never leak raw truncated JSON syntax (e.g. `{"conclusion":"...`) into the summary UI
  if (looksLikeRawJsonFragment(stripped)) {
    return {
      conclusion: '本帖内容较长，AI 返回结果被截断，请点击「重生成」或切换模型重试。',
      bullets: [],
      stances: [],
      jargons: [],
      suggestedQuestions: [],
    };
  }

  const plainLines = stripped
    .split(/\r?\n/)
    .map((l) => stripHtmlTags(l.replace(/^[-*•\d.)\s]+/, '')))
    .filter((l) => Boolean(l) && !looksLikeRawJsonFragment(l));

  return {
    conclusion:
      plainLines[0] ||
      (!looksLikeRawJsonFragment(stripped) ? stripHtmlTags(stripped).slice(0, 180) : '') ||
      '已完成本帖内容归纳。',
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
  signal?: AbortSignal;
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
    signal: opts.signal,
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

const MAX_HISTORY_MESSAGES = 8;
const MAX_HISTORY_TOTAL_CHARS = 6000;
const MAX_SINGLE_HISTORY_MSG_CHARS = 1500;

export function normalizeChatHistory(
  history: AiChatMessage[],
  currentUserMessage: AiChatMessage
): AiChatMessage[] {
  // 1. Filter empty entries and coalesce consecutive same-role messages
  const merged: AiChatMessage[] = [];
  for (const raw of history) {
    if (!raw || (raw.role !== 'user' && raw.role !== 'assistant')) continue;
    const content = (raw.content || '').trim();
    const hasImages = Boolean(raw.images && raw.images.length > 0);
    if (!content && !hasImages) continue;
    const clipped =
      content.length > MAX_SINGLE_HISTORY_MSG_CHARS
        ? `${content.slice(0, MAX_SINGLE_HISTORY_MSG_CHARS)}…`
        : content;
    const last = merged[merged.length - 1];
    if (last && last.role === raw.role) {
      last.content = [last.content, clipped].filter(Boolean).join('\n\n');
      if (hasImages) {
        last.images = [...(last.images || []), ...(raw.images || [])];
      }
    } else {
      merged.push({
        role: raw.role,
        content: clipped,
        ...(hasImages ? { images: raw.images } : {}),
      });
    }
  }

  // 2. Ensure history begins with a user turn
  while (merged.length > 0 && merged[0].role !== 'user') {
    merged.shift();
  }

  // 3. Drop trailing orphan user turn(s) so appending currentUserMessage keeps strict alternation
  while (merged.length > 0 && merged[merged.length - 1].role === 'user') {
    merged.pop();
  }

  // 4. Trim to recent turn window while preserving leading user turn
  const trimmed = merged.slice(-MAX_HISTORY_MESSAGES);
  while (trimmed.length > 0 && trimmed[0].role !== 'user') {
    trimmed.shift();
  }

  // 5. Enforce total character budget by dropping oldest user+assistant pairs first
  let totalChars = trimmed.reduce((sum, m) => sum + m.content.length, 0);
  while (trimmed.length > 0 && totalChars > MAX_HISTORY_TOTAL_CHARS) {
    const first = trimmed.shift();
    if (first) totalChars -= first.content.length;
    while (trimmed.length > 0 && trimmed[0].role !== 'user') {
      const nextAssist = trimmed.shift();
      if (nextAssist) totalChars -= nextAssist.content.length;
    }
  }

  return [...trimmed, currentUserMessage];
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
  signal?: AbortSignal;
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

  const currentUserMsg: AiChatMessage = {
    role: 'user',
    content: opts.question.trim(),
    images: opts.images && opts.images.length > 0 ? opts.images : undefined,
  };
  const messages = normalizeChatHistory(opts.history || [], currentUserMsg);

  return callAiChat({
    ...opts.endpoint,
    systemPrompt,
    messages,
    maxTokens: 4096,
    signal: opts.signal,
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
  signal?: AbortSignal;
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
    signal: opts.signal,
    fetchImpl: opts.fetchImpl,
  });
}
