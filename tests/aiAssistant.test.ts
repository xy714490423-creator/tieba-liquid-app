import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AI_PROVIDERS,
  getActiveRoute,
  getProviderById,
  makeSlotKey,
} from '../src/constants/aiProviders';
import {
  buildAnthropicMessagesUrl,
  buildGoogleGenerateUrl,
  buildOpenAiChatUrl,
  buildOpenAiModelsUrl,
  buildThreadContextText,
  callAiChat,
  fetchProviderModels,
  formatFriendlyAiHttpError,
  normalizeOpenAiBaseUrl,
  parseThreadSummaryJson,
  testAiConnection,
} from '../src/services/aiAssistant';

test('providers include Volcengine subscription-first route and multi-route vendors', () => {
  assert.ok(AI_PROVIDERS.length >= 14);
  const volc = getProviderById('volcengine');
  const defRoute = getActiveRoute(volc);
  assert.equal(defRoute?.id, 'plan');
  assert.equal(defRoute?.baseUrl, 'https://ark.cn-beijing.volces.com/api/plan/v3');

  const kimi = getProviderById('moonshot');
  const kimiCode = getActiveRoute(kimi, 'kimi_code');
  assert.equal(kimiCode?.protocol, 'anthropic');
  assert.equal(kimiCode?.baseUrl, 'https://api.kimi.com/coding/');

  const minimax = getProviderById('minimax');
  assert.equal(getActiveRoute(minimax)?.baseUrl, 'https://api.minimaxi.com/v1');
  assert.equal(makeSlotKey('volcengine', 'plan'), 'volcengine::plan');
  assert.equal(makeSlotKey('google_ai_studio'), 'google_ai_studio');
});

test('URL normalization preserves versioned paths and supports custom LAN ports', () => {
  assert.equal(
    buildOpenAiChatUrl('https://ark.cn-beijing.volces.com/api/plan/v3'),
    'https://ark.cn-beijing.volces.com/api/plan/v3/chat/completions'
  );
  assert.equal(
    buildOpenAiChatUrl('https://open.bigmodel.cn/api/coding/paas/v4/'),
    'https://open.bigmodel.cn/api/coding/paas/v4/chat/completions'
  );
  assert.equal(
    buildOpenAiChatUrl('http://192.168.1.20:11434'),
    'http://192.168.1.20:11434/v1/chat/completions'
  );
  assert.equal(
    normalizeOpenAiBaseUrl('192.168.1.20:8080/v1/chat/completions'),
    'http://192.168.1.20:8080/v1'
  );
  assert.equal(
    buildOpenAiModelsUrl('http://127.0.0.1:11434/v1'),
    'http://127.0.0.1:11434/v1/models'
  );
  assert.equal(
    buildGoogleGenerateUrl('https://generativelanguage.googleapis.com/', 'gemini-4-hydrogen'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent'
  );
  assert.equal(
    buildAnthropicMessagesUrl('https://api.kimi.com/coding/'),
    'https://api.kimi.com/coding/v1/messages'
  );
});

test('callAiChat handles Google, Anthropic, and OpenAI (optional key) protocols', async () => {
  const googleRes = await callAiChat({
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'AIzaTestKey',
    model: 'gemini-3.6-flash',
    systemPrompt: 'sys',
    messages: [{ role: 'user', content: 'hello' }],
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      assert.ok(String(url).includes('/v1beta/models/gemini-3.6-flash:generateContent'));
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['x-goog-api-key'], 'AIzaTestKey');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: 'internal thought', thought: true },
                  { text: 'Google OK' },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(googleRes.text, 'Google OK');

  const claudeRes = await callAiChat({
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'sk-ant-test',
    model: 'claude-sonnet-4-5',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), 'https://api.anthropic.com/v1/messages');
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['x-api-key'], 'sk-ant-test');
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'Claude OK' }] }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(claudeRes.text, 'Claude OK');

  const localTest = await testAiConnection({
    protocol: 'openai',
    baseUrl: 'http://192.168.1.99:11434',
    apiKey: '',
    keyOptional: true,
    model: 'qwen2.5:14b',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), 'http://192.168.1.99:11434/v1/chat/completions');
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers.Authorization, undefined);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(localTest.ok, true);
  assert.equal(localTest.replyPreview, 'OK');
});

test('fetchProviderModels parses OpenAI and Google model lists cleanly', async () => {
  const models = await fetchProviderModels({
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'AIzaKey',
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          models: [
            { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
          ],
        }),
        { status: 200 }
      )) as typeof fetch,
  });
  assert.deepEqual(models, ['gemini-4-hydrogen']);

  const oaiModels = await fetchProviderModels({
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    keyOptional: true,
    fetchImpl: (async () =>
      new Response(JSON.stringify({ data: [{ id: 'qwen2.5:7b' }, { id: 'deepseek-r1:8b' }] }), {
        status: 200,
      })) as typeof fetch,
  });
  assert.deepEqual(oaiModels, ['qwen2.5:7b', 'deepseek-r1:8b']);
});

test('parseThreadSummaryJson parses fenced JSON and falls back gracefully on plain text', () => {
  const fenced = '```json\n{"conclusion":"双塔风冷完全压得住","bullets":[{"text":"BIOS 负压更凉快","floors":[14,31]}],"stances":[{"label":"风冷党","percent":70,"detail":"省心"}],"jargons":[{"term":"CO","explain":"曲线负压"}]}\n```';
  const parsed = parseThreadSummaryJson(fenced);
  assert.equal(parsed.conclusion, '双塔风冷完全压得住');
  assert.deepEqual(parsed.bullets[0].floors, [14, 31]);
  assert.equal(parsed.stances[0].percent, 70);
  assert.equal(parsed.jargons[0].term, 'CO');

  const fallback = parseThreadSummaryJson('核心结论：可以冲。\n1. 见 8楼 实测数据\n2. 见 19楼 避坑');
  assert.equal(fallback.conclusion, '核心结论：可以冲。');
  assert.deepEqual(fallback.bullets[0].floors, [8]);
});

test('buildThreadContextText respects floor cap and friendly HTTP error flags work', () => {
  const ctx = buildThreadContextText({
    communityName: '百度贴吧',
    boardName: '图拉丁吧',
    title: '测试帖子',
    floors: [
      { floor: 1, floorLabel: '1楼', author: '楼主', isOp: true, text: '主楼内容' },
      { floor: 2, floorLabel: '2楼', author: '吧友A', text: '二楼回复' },
      { floor: 3, floorLabel: '3楼', author: '吧友B', text: '三楼回复' },
    ],
    maxFloors: 2,
  });
  assert.equal(ctx.includedCount, 2);
  assert.ok(ctx.contextText.includes('1楼 楼主[楼主]：主楼内容'));
  assert.ok(!ctx.contextText.includes('3楼 吧友B'));

  const err429 = formatFriendlyAiHttpError(429, 'quota exceeded');
  assert.equal(err429.isRateLimit, true);
  const err401 = formatFriendlyAiHttpError(401, 'invalid key');
  assert.equal(err401.isAuthError, true);
});
