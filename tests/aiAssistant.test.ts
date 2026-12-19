import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AI_PROVIDERS,
  clampAiFloorLimit,
  DEFAULT_AI_PROFILES,
  getActiveRoute,
  getProviderById,
  makeSlotKey,
  resolveSlotModelValue,
  stripLegacyBuiltInProfiles,
} from '../src/constants/aiProviders';
import {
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
  normalizeOpenAiBaseUrl,
  parseThreadSummaryJson,
  polishReplyWithAi,
  selectThreadImageCandidates,
  stripHtmlTags,
  summarizeThreadWithAi,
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
