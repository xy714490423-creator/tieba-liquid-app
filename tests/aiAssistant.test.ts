import assert from 'node:assert/strict';
import Module from 'node:module';
import test from 'node:test';

import {
  AI_PROVIDERS,
  clampAiFloorLimit,
  DEFAULT_AI_PROFILES,
  getActiveRoute,
  getProfileSlotKey,
  getProviderById,
  makeSlotKey,
  resolveSlotModelValue,
  stripLegacyBuiltInProfiles,
} from '../src/constants/aiProviders';
import {
  AiRequestError,
  buildAnthropicMessagesUrl,
  buildGoogleGenerateUrl,
  buildOpenAiChatUrl,
  buildOpenAiModelsUrl,
  buildThreadContextText,
  callAiChat,
  extractAllFloorRefsFromReply,
  extractMentionedFloorsFromQuestion,
  fetchProviderModels,
  findMentionedAuthorsInQuestion,
  formatFriendlyAiHttpError,
  normalizeAnthropicBaseUrl,
  normalizeChatHistory,
  normalizeGoogleBaseUrl,
  normalizeOpenAiBaseUrl,
  parseThreadSummaryJson,
  polishReplyWithAi,
  sanitizeAiErrorText,
  selectThreadImageCandidates,
  stripHtmlTags,
  stripThinkingTags,
  summarizeThreadWithAi,
  testAiConnection,
} from '../src/services/aiAssistant';
import type * as AiStorageModule from '../src/services/aiStorage';

function loadAiStorageForTest(): typeof AiStorageModule {
  const modApi = Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown;
  };
  const originalLoad = modApi._load;
  modApi._load = function patchedLoad(request: string, parent: unknown, isMain: boolean) {
    if (request === 'expo-modules-core') {
      return { requireOptionalNativeModule: () => null };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require('../src/services/aiStorage') as typeof AiStorageModule;
  } finally {
    modApi._load = originalLoad;
  }
}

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
  const err413 = formatFriendlyAiHttpError(413, 'entity too large');
  assert.ok(err413.message.includes('413'));
});

test('config helpers clear demo presets, keep empty model, and support All-floors mode', () => {
  assert.equal(DEFAULT_AI_PROFILES.length, 0);
  const cleaned = stripLegacyBuiltInProfiles([
    { id: 'builtin_google', name: '谷歌官KEY', providerId: 'google_ai_studio', model: 'g', builtIn: true },
    { id: 'custom_1', name: '我的火山', providerId: 'volcengine', routeId: 'plan', model: 'doubao-seed-2.1' },
  ]);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].id, 'custom_1');

  assert.equal(resolveSlotModelValue('', 'gemini-4-hydrogen'), '');
  assert.equal(resolveSlotModelValue(undefined, 'gemini-4-hydrogen'), 'gemini-4-hydrogen');

  assert.equal(clampAiFloorLimit(0), 0);
  assert.equal(clampAiFloorLimit(50), 50);
  assert.equal(clampAiFloorLimit(200), 120);
});

test('stripHtmlTags, floor/author extraction, priority context, and suggestedQuestions work', async () => {
  assert.equal(
    stripHtmlTags("噢，是BBC中文，<del class='gray'>什么内容不重要</del>&nbsp;直接划走"),
    '噢，是BBC中文，什么内容不重要 直接划走'
  );

  const summary = parseThreadSummaryJson(
    JSON.stringify({
      conclusion: '结论<b>清晰</b>',
      bullets: [{ text: '要点 <del>删掉</del>', floors: [1, 14] }],
      stances: [{ label: '主流', percent: 100, detail: '一致' }],
      jargons: [],
      suggestedQuestions: ['为什么都在反驳？', '14楼在怼什么？'],
    })
  );
  assert.equal(summary.conclusion, '结论清晰');
  assert.deepEqual(summary.suggestedQuestions, ['为什么都在反驳？', '14楼在怼什么？']);

  assert.deepEqual(extractMentionedFloorsFromQuestion('帮我看看 22楼 和 #45 的配图'), [22, 45]);
  assert.deepEqual(extractAllFloorRefsFromReply('他在 #6 和 23楼 都有发言，见 #6 补充'), [6, 23]);

  const manyFloors = Array.from({ length: 120 }, (_, i) => ({
    floor: i + 1,
    floorLabel: `${i + 1}楼`,
    author: i === 65 ? '欠债还奶' : `路人${i}`,
    isOp: i === 0,
    text: i === 65 ? '关键发言内容在此' : '占位讨论内容'.repeat(25),
  }));
  assert.deepEqual(findMentionedAuthorsInQuestion('总结一下 欠债还奶 说了啥', manyFloors), ['欠债还奶']);

  const ctx = buildThreadContextText({
    communityName: '百度贴吧',
    title: '高楼测试',
    floors: manyFloors,
    maxFloors: 0,
    maxTotalChars: 4500,
    priorityAuthors: ['欠债还奶'],
  });
  assert.ok(ctx.contextText.includes('66楼 欠债还奶：关键发言内容在此'));
  assert.ok(ctx.contextText.includes('1楼 路人0[楼主]'));
  assert.ok(ctx.contextText.includes('120楼 路人119'));

  let capturedSystem = '';
  await polishReplyWithAi({
    endpoint: {
      protocol: 'openai',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'test-model',
    },
    community: 'tieba',
    style: 'veteran',
    draft: '这不就是双标吗',
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedSystem = body.messages?.[0]?.content || '';
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '说半天不就想双标嘛' } }] }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.ok(capturedSystem.includes('阴阳怪气'));
  assert.ok(capturedSystem.includes('严禁 AI 腔'));
});

test('parseThreadSummaryJson repairs truncated reasoning JSON and never leaks raw JSON', () => {
  const truncated =
    '{"conclusion":"碧蓝航线新图标引发争议","bullets":[{"text":"主楼确认图源","floors":[0]},{"text":"质疑手指画崩","floors":[41,54]}],"stances":[{"label":"鉴AI派","percent":50,"detail":"手指\n怪怪的"}],"jargons":[{"term":"黄鸡","explain":"开发商"},';
  const parsed = parseThreadSummaryJson(truncated);
  assert.equal(parsed.conclusion, '碧蓝航线新图标引发争议');
  assert.equal(parsed.bullets.length, 2);
  assert.deepEqual(parsed.bullets[1].floors, [41, 54]);
  assert.equal(parsed.stances[0].label, '鉴AI派');
  assert.equal(parsed.jargons[0].term, '黄鸡');
  assert.ok(!parsed.conclusion.startsWith('{'));
});

test('selectThreadImageCandidates prioritizes mentioned floors and authors up to 12 and prompts lock Chinese', async () => {
  const floors = [
    { floor: 1, floorLabel: '1楼', author: '楼主', isOp: true, text: '主楼', imageUrls: ['https://a.com/op.jpg'] },
    { floor: 187, floorLabel: '187楼', author: 'TIEMPO123', text: '', imageUrls: ['https://a.com/t1.jpg'] },
    { floor: 193, floorLabel: '193楼', author: 'TIEMPO123', text: '配图', imageUrls: ['https://a.com/t2.jpg', 'https://a.com/t3.jpg'] },
    ...Array.from({ length: 12 }, (_, idx) => ({
      floor: 200 + idx,
      floorLabel: `${200 + idx}楼`,
      author: `路人${idx}`,
      text: '路人图',
      imageUrls: [`https://a.com/other${idx}.jpg`],
    })),
  ];
  const res = selectThreadImageCandidates({
    floors,
    question: 'TIEMPO123 这个人在帖里都说了啥？',
    maxImages: 12,
  });
  assert.equal(res.selected.length, 12);
  assert.equal(res.selected[0].url, 'https://a.com/t1.jpg');
  assert.equal(res.selected[1].url, 'https://a.com/t2.jpg');
  assert.equal(res.selected[2].url, 'https://a.com/t3.jpg');
  assert.equal(res.selected[3].url, 'https://a.com/op.jpg');
  assert.ok(res.omittedFloors.length > 0);
  assert.equal(res.totalThreadImages, 16);

  let capturedBody: Record<string, unknown> = {};
  await summarizeThreadWithAi({
    endpoint: {
      protocol: 'openai',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'glm-5.3-flash',
    },
    communityName: '百度贴吧',
    title: 'App Store icon test',
    floors: floors.slice(0, 2),
    fetchImpl: (async (_u: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"conclusion":"中文结论","bullets":[],"stances":[],"jargons":[]}' } }],
        }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(capturedBody.max_tokens, 4096);
  const sysMsg = String((capturedBody.messages as Array<{ content: string }>)?.[0]?.content || '');
  assert.ok(sysMsg.includes('严格使用简体中文'));
});

test('v1.3.0 Google Gemini protocol serializes uppercase thinkingLevel ("LOW") and respects model thinking rules', async () => {
  let directBody: Record<string, unknown> = {};
  await callAiChat({
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'AIzaTestUpperThinkingKey',
    model: 'gemini-3.6-flash',
    googleThinkingLevel: 'low',
    messages: [{ role: 'user', content: 'ping' }],
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      directBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'pong' }] } }] }),
        { status: 200 }
      );
    }) as typeof fetch,
  });

  const directGenCfg = directBody.generationConfig as {
    thinkingConfig?: { thinkingLevel?: string; thinkingBudget?: number };
  };
  assert.equal(directGenCfg?.thinkingConfig?.thinkingLevel, 'LOW');

  // testAiConnection on Gemini 3+/4 models must automatically send uppercase thinkingLevel: "LOW"
  let connTestBody: Record<string, unknown> = {};
  const connRes = await testAiConnection({
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'AIzaTestConnKey123456',
    model: 'gemini-4-hydrogen',
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      connTestBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(connRes.ok, true);
  const connGenCfg = connTestBody.generationConfig as {
    thinkingConfig?: { thinkingLevel?: string };
  };
  assert.equal(connGenCfg?.thinkingConfig?.thinkingLevel, 'LOW');

  // Gemini 2.5 Flash uses thinkingBudget: 0; Gemini 2.5 Pro omits thinkingConfig
  let g25FlashBody: Record<string, unknown> = {};
  await testAiConnection({
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'AIzaTestConnKey123456',
    model: 'gemini-2.5-flash',
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      g25FlashBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(
    (g25FlashBody.generationConfig as { thinkingConfig?: { thinkingBudget?: number } })
      ?.thinkingConfig?.thinkingBudget,
    0
  );

  let g25ProBody: Record<string, unknown> = {};
  await testAiConnection({
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'AIzaTestConnKey123456',
    model: 'gemini-2.5-pro',
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      g25ProBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.equal(
    (g25ProBody.generationConfig as { thinkingConfig?: unknown })?.thinkingConfig,
    undefined
  );
});

test('v1.3.0 stripThinkingTags strips leading orphan </think>, paired <think>...</think>, and unclosed trailing traces', async () => {
  // Leading orphan </think> (prefilled prompt template case)
  assert.equal(
    stripThinkingTags('内部推理步骤 1 -> 2\n</think>\n最终回复正文'),
    '最终回复正文'
  );

  // Leading orphan </think> followed by an additional paired <think>...</think> block
  assert.equal(
    stripThinkingTags('前导推理</think>前半句<think>二次思考</think>后半句'),
    '前半句后半句'
  );

  // Standard paired <think> (case-insensitive & with attributes)
  assert.equal(
    stripThinkingTags('<think type="cot">思考过程</think>你好<THINK>补充思考</THINK>世界'),
    '你好世界'
  );

  // Unclosed trailing <think> cut off by token ceiling
  assert.equal(stripThinkingTags('可见结论<think>未闭合的思维链'), '可见结论');

  // Integrated into parseThreadSummaryJson
  const summary = parseThreadSummaryJson(
    '先梳理一下帖内各楼立场...\n</think>\n{"conclusion":"结论明确","bullets":[{"text":"1楼提出问题","floors":[1]}],"stances":[],"jargons":[]}'
  );
  assert.equal(summary.conclusion, '结论明确');
  assert.equal(summary.bullets.length, 1);

  // Integrated into callAiChat: reasoning-only output raises friendly AiRequestError instead of blank reply
  await assert.rejects(
    () =>
      callAiChat({
        protocol: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-valid-test-key-123456',
        model: 'deepseek-reasoner',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: '仍在思考中尚未结束...</think>   ' } }],
            }),
            { status: 200 }
          )) as typeof fetch,
      }),
    (err: unknown) => {
      assert.ok(err instanceof AiRequestError);
      assert.ok(err.message.includes('思考内容已耗尽输出上限'));
      return true;
    }
  );
});

test('v1.3.0 sanitizeAiErrorText redacts explicit secrets (including BDUSS/STOKEN), Bearer tokens, API keys, and URL credentials', async () => {
  const secretKey = 'custom+key/with=special123';
  const encodedKey = encodeURIComponent(secretKey);
  const fakeBduss = 'BDUSS_SECRET_TOKEN_9876543210';
  const fakeStoken = 'STOKEN_SECRET_TOKEN_11223344';

  const rawLeak = [
    `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig`,
    `x-api-key: my-anthropic-secret-key`,
    `x-goog-api-key: my-google-header-key`,
    `https://admin:superpass@relay.example.com/v1?api_key=query_secret&token=tok_abc&access_token=acc_xyz&secret=sec_999`,
    `https://solo_token@relay.example.com/v1`,
    `keys: sk-proj1234567890abcd AIzaSyAbCdEfGhIj123456 gsk_1234567890abcdef`,
    `explicit raw=${secretKey} encoded=${encodedKey}`,
  ].join(' | ');

  const sanitized = sanitizeAiErrorText(rawLeak, secretKey);
  for (const forbidden of [
    'eyJhbGciOiJIUzI1NiJ9.payload.sig',
    'my-anthropic-secret-key',
    'my-google-header-key',
    'admin:superpass',
    'solo_token@',
    'query_secret',
    'tok_abc',
    'acc_xyz',
    'sec_999',
    'sk-proj1234567890abcd',
    'AIzaSyAbCdEfGhIj123456',
    'gsk_1234567890abcdef',
    secretKey,
    encodedKey,
  ]) {
    assert.equal(sanitized.includes(forbidden), false, `leak remained: ${forbidden}`);
  }
  assert.ok(sanitized.includes('Bearer [REDACTED]'));
  assert.ok(sanitized.includes('x-api-key: [REDACTED]'));
  assert.ok(sanitized.includes('x-goog-api-key: [REDACTED]'));

  // Passing explicit sensitive tokens (e.g. BDUSS / STOKEN) as secret arg redacts raw & URL-encoded forms
  assert.equal(
    sanitizeAiErrorText(`Cookie BDUSS=${fakeBduss}`, fakeBduss).includes(fakeBduss),
    false
  );
  assert.equal(
    sanitizeAiErrorText(`Cookie STOKEN=${fakeStoken}`, fakeStoken).includes(fakeStoken),
    false
  );

  // End-to-end check: callAiChat HTTP error and network error messages never leak API keys
  const apiKey = 'sk-live-secret-never-leak-9988';
  await assert.rejects(
    () =>
      callAiChat({
        protocol: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey,
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hello' }],
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              error: {
                message: `Invalid Bearer ${apiKey} at https://u:p@api.example.com/v1?key=${apiKey}`,
              },
            }),
            { status: 401 }
          )) as typeof fetch,
      }),
    (err: unknown) => {
      assert.ok(err instanceof AiRequestError);
      assert.equal(err.isAuthError, true);
      assert.equal(err.message.includes(apiKey), false);
      assert.equal(err.message.includes('u:p@'), false);
      return true;
    }
  );
});

test('v1.3.0 AI host/URL security boundaries enforce HTTPS for public hosts while allowing local/LAN ports & blocking SSRF image hosts', async () => {
  // 1. Public HTTP endpoints (including tricky fc*/fd*/fe* public domains & Alibaba Cloud metadata IP) MUST be rejected
  const disallowedHttpUrls = [
    'http://api.openai.com/v1',
    'http://api.example.com:8080/v1',
    'http://fc00.example.com:8080/v1',
    'http://fe80.example.com/v1',
    'http://localhost.evil.com:11434/v1',
    'http://100.100.100.200/v1',
    'http://172.32.0.1:8080/v1',
    'http://192.169.1.2:8080/v1',
    'ftp://localhost:11434/v1',
    'file:///etc/passwd',
  ];
  for (const badBaseUrl of disallowedHttpUrls) {
    await assert.rejects(
      () =>
        callAiChat({
          protocol: 'openai',
          baseUrl: badBaseUrl,
          apiKey: '',
          keyOptional: true,
          model: 'test-model',
          messages: [{ role: 'user', content: 'hi' }],
          fetchImpl: (async () => {
            throw new Error('fetch should not be called for rejected URL');
          }) as typeof fetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof AiRequestError);
        return true;
      },
      `should reject disallowed AI baseUrl: ${badBaseUrl}`
    );
  }

  // 2. Local loopback & private LAN hosts with custom ports MUST be allowed over HTTP
  const allowedLocalUrls = [
    'http://localhost:11434',
    'http://127.0.0.1:11434/v1',
    'http://[::1]:11434/v1',
    'http://192.168.1.20:8080',
    'http://10.0.0.8:3000/v1',
    'http://172.16.5.2:8000',
    'http://172.31.0.1:8000',
    'http://100.64.0.12:11434',
    'http://[fd12:3456:789a::1]:11434/v1',
    'http://ollama.local:11434',
    'http://mybox.lan:8080',
  ];
  for (const okBaseUrl of allowedLocalUrls) {
    let calledUrl = '';
    const res = await callAiChat({
      protocol: 'openai',
      baseUrl: okBaseUrl,
      apiKey: '',
      keyOptional: true,
      model: 'qwen2.5:7b',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: (async (url: string | URL | Request) => {
        calledUrl = String(url);
        return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
          status: 200,
        });
      }) as typeof fetch,
    });
    assert.equal(res.text, 'OK');
    assert.ok(calledUrl.endsWith('/chat/completions'), `unexpected resolved URL: ${calledUrl}`);
  }

  // 3. URL normalizers strip pasted credentials, query strings, and fragments
  assert.equal(
    normalizeOpenAiBaseUrl('https://user:pass@api.example.com:8443/v1/chat/completions?key=leak#top'),
    'https://api.example.com:8443/v1'
  );
  assert.equal(
    normalizeGoogleBaseUrl('https://user:pass@generativelanguage.googleapis.com/v1beta/models?key=AIzaLeak#frag'),
    'https://generativelanguage.googleapis.com'
  );
  assert.equal(
    normalizeAnthropicBaseUrl('https://user:pass@api.anthropic.com/v1/messages?x=1#frag'),
    'https://api.anthropic.com/v1'
  );

  // 4. Image SSRF guard (isSafePublicImageUrl) blocks loopback/private/metadata/obfuscated IPs
  const { isSafePublicImageUrl } = loadAiStorageForTest();
  assert.equal(isSafePublicImageUrl('https://tiebapic.baidu.com/forum/pic/item/abc.jpg'), true);
  assert.equal(isSafePublicImageUrl('https://198.18.0.12/clash-fake-ip.jpg'), true);
  for (const ssrfUrl of [
    'http://127.0.0.1:8080/a.png',
    'http://localhost:3000/a.png',
    'http://sub.localhost/a.png',
    'http://10.0.0.1/a.png',
    'http://172.16.0.1/a.png',
    'http://192.168.1.1:8080/a.png',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.100.100.200/latest/meta-data/',
    'http://[::1]:8080/a.png',
    'http://[::ffff:127.0.0.1]/a.png',
    'http://[fc00::1]/a.png',
    'http://[fe80::1]/a.png',
    'http://[64:ff9b::127.0.0.1]/a.png',
    'http://[2002:7f00:1::1]/a.png',
    'http://2130706433/a.png',
    'http://0x7f000001/a.png',
    'http://0177.0.0.1/a.png',
    'http://router/a.png',
    'https://user:pass@tiebapic.baidu.com/a.png',
    'file:///etc/passwd',
  ]) {
    assert.equal(isSafePublicImageUrl(ssrfUrl), false, `SSRF image URL must be blocked: ${ssrfUrl}`);
  }
});

test('v1.3.0 applyProfileToConfig & updateActiveSlotInConfig enforce strict per-profile slot isolation', () => {
  const {
    applyProfileToConfig,
    createDefaultAiConfig,
    getSlotForConfig,
    resolveEffectiveAiRuntime,
    updateActiveSlotInConfig,
  } = loadAiStorageForTest();

  let cfg = createDefaultAiConfig();
  cfg = {
    ...cfg,
    activeProviderId: 'openai_custom',
    activeProfileId: null,
    slots: {
      ...cfg.slots,
      openai_custom: {
        apiKey: 'sk-base-provider-key',
        customUrl: 'https://base.example.com/v1',
        model: 'base-model',
        recentModels: ['base-model'],
        fetchedModels: [],
      },
    },
    profiles: [
      {
        id: 'prof_relay_a',
        name: '中转 A',
        providerId: 'openai_custom',
        model: 'model-a',
        customUrl: 'https://relay-a.example.com/v1',
      },
      {
        id: 'prof_relay_b',
        name: '中转 B',
        providerId: 'openai_custom',
        model: 'model-b',
        customUrl: 'https://relay-b.example.com/v1',
      },
      {
        id: 'prof_volc_plan',
        name: '火山套餐',
        providerId: 'volcengine',
        routeId: 'plan',
        model: 'doubao-1-5-pro-32k',
      },
      {
        id: 'prof_volc_coding',
        name: '火山 Coding',
        providerId: 'volcengine',
        routeId: 'coding',
        model: 'doubao-1-5-lite-32k',
      },
    ],
  };

  // Verify deterministic dedicated slot key helper
  assert.equal(
    getProfileSlotKey(cfg.profiles[0]),
    makeSlotKey('openai_custom', undefined, 'prof_relay_a')
  );
  assert.equal(
    getProfileSlotKey(cfg.profiles[2]),
    makeSlotKey('volcengine', 'plan', 'prof_volc_plan')
  );

  // 1. Activate profile A and mutate its key/model/url -> base slot & profile B stay untouched
  cfg = applyProfileToConfig(cfg, 'prof_relay_a');
  assert.equal(cfg.activeProfileId, 'prof_relay_a');
  assert.equal(resolveEffectiveAiRuntime(cfg).slotKey, 'openai_custom::profile::prof_relay_a');

  cfg = updateActiveSlotInConfig(cfg, {
    apiKey: 'sk-profile-a-exclusive',
    model: 'model-a-v2',
    customUrl: 'https://relay-a-v2.example.com/v1',
  });
  assert.equal(cfg.slots.openai_custom.apiKey, 'sk-base-provider-key');
  assert.equal(cfg.slots.openai_custom.model, 'base-model');
  assert.equal(cfg.slots.openai_custom.customUrl, 'https://base.example.com/v1');

  // 2. Activate profile B -> gets its own slot key without leaking profile A's key/model/url
  cfg = applyProfileToConfig(cfg, 'prof_relay_b');
  const runtimeBInitial = resolveEffectiveAiRuntime(cfg);
  assert.equal(runtimeBInitial.slotKey, 'openai_custom::profile::prof_relay_b');
  assert.equal(runtimeBInitial.model, 'model-b');
  assert.equal(runtimeBInitial.baseUrl, 'https://relay-b.example.com/v1');
  assert.notEqual(runtimeBInitial.apiKey, 'sk-profile-a-exclusive');

  cfg = updateActiveSlotInConfig(cfg, {
    apiKey: 'sk-profile-b-exclusive',
    model: 'model-b-v2',
  });

  // 3. Switch back to profile A -> profile A's values remain completely intact
  cfg = applyProfileToConfig(cfg, 'prof_relay_a');
  const runtimeAAfter = resolveEffectiveAiRuntime(cfg);
  assert.equal(runtimeAAfter.apiKey, 'sk-profile-a-exclusive');
  assert.equal(runtimeAAfter.model, 'model-a-v2');
  assert.equal(runtimeAAfter.baseUrl, 'https://relay-a-v2.example.com/v1');

  // Profile B slot still intact
  const slotB = getSlotForConfig(cfg, 'openai_custom', undefined, 'openai_custom::profile::prof_relay_b');
  assert.equal(slotB.apiKey, 'sk-profile-b-exclusive');
  assert.equal(slotB.model, 'model-b-v2');

  // 4. Multi-route profiles (volcengine plan vs coding) switch selectedRoutes and keep keys isolated
  cfg = applyProfileToConfig(cfg, 'prof_volc_plan');
  assert.equal(cfg.selectedRoutes.volcengine, 'plan');
  cfg = updateActiveSlotInConfig(cfg, { apiKey: 'sk-volc-plan-key' });

  cfg = applyProfileToConfig(cfg, 'prof_volc_coding');
  assert.equal(cfg.selectedRoutes.volcengine, 'coding');
  assert.equal(resolveEffectiveAiRuntime(cfg).apiKey, '');
  cfg = updateActiveSlotInConfig(cfg, { apiKey: 'sk-volc-coding-key' });

  cfg = applyProfileToConfig(cfg, 'prof_volc_plan');
  assert.equal(resolveEffectiveAiRuntime(cfg).apiKey, 'sk-volc-plan-key');
  assert.equal(cfg.selectedRoutes.volcengine, 'plan');

  // 5. Deselecting profile returns cleanly to base provider slot without cross-contamination
  cfg = { ...cfg, activeProviderId: 'openai_custom', activeProfileId: null };
  const baseRuntime = resolveEffectiveAiRuntime(cfg);
  assert.equal(baseRuntime.slotKey, 'openai_custom');
  assert.equal(baseRuntime.apiKey, 'sk-base-provider-key');
  assert.equal(baseRuntime.model, 'base-model');
});

test('v1.3.0 normalizeChatHistory enforces user-first strict alternation and coalesces consecutive turns', () => {
  const normalized = normalizeChatHistory(
    [
      { role: 'assistant', content: '孤立开场助手消息应被裁掉' },
      { role: 'user', content: '第一问' },
      { role: 'user', content: '补充追问' },
      { role: 'assistant', content: '第一答' },
      { role: 'user', content: '尾部孤立提问应被裁掉' },
    ],
    { role: 'user', content: '当前最新提问' }
  );

  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].role, 'user');
  assert.equal(normalized[0].content, '第一问\n\n补充追问');
  assert.equal(normalized[1].role, 'assistant');
  assert.equal(normalized[1].content, '第一答');
  assert.equal(normalized[2].role, 'user');
  assert.equal(normalized[2].content, '当前最新提问');
});
