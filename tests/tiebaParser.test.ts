import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import { deleteLastEmojiOrChar, TIEBA_OFFICIAL_EMOJIS } from '../src/constants/tiebaEmojis';
import { buildTiebaPalette, clampCardOpacity, getCardShadow } from '../src/constants/tiebaTheme';
import { md5Hex, signTiebaParams } from '../src/services/md5';
import { createTiebaStorage, type KeyValueStorage } from '../src/services/storageCore';
import {
  computeBarThreadHotScore,
  hasOfficialBarHotTab,
  isPureTextImageThread,
  parseClientSearchPostPayload,
  parseCloudBookmarksPayload,
  parseContentSegments,
  parseFrsPagePayload,
  parseHotTopicHtmlThreads,
  parseHotTopicRelateThreads,
  parseHotTopicsPayload,
  parseMoSearchThreadsPayload,
  parsePbPagePayload,
  parsePersonalizedFeedPayload,
  parseSubFloorPayload,
  parseUserPostListPayload,
  parseUserProfilePayload,
  rankBarHotThreads,
} from '../src/services/tiebaApi';
import type { TiebaThreadItem } from '../src/types/tieba';
import {
  appendTiebaPicturesToContent,
  buildTiebaReportUrl,
  buildTiebaRouteFromLink,
  computeDialedPage,
  evaluateVerticalPull,
  extractTiebaShortRedirectUrl,
  extractTidFromInput,
  formatCount,
  formatTiebaPicTag,
  isThreadScrollAtBottom,
  matchesBlockedKeyword,
  parseBaiduCookie,
  parseTiebaInternalLink,
  resolveBarFilterVisibility,
  resolveCyclicSwipeIndex,
  resolvePortraitUrl,
  resolveSwipePageTarget,
  resolveTiebaEmojiUrl,
} from '../src/services/tiebaHelpers';
import {
  buildAcceleratedUrl,
  compareSemver,
  isNewerRelease,
  parseManifestPayload,
  pickNewestManifestCandidate,
} from '../src/services/updater';

test('pure-TS md5Hex matches Node crypto MD5 for ASCII and UTF-8 Chinese strings', () => {
  for (const s of ['', 'hello', 'kw=黑神话pn=1tiebaclient!!!', 'steam_test_1234567890']) {
    const expected = crypto.createHash('md5').update(s, 'utf8').digest('hex');
    assert.equal(md5Hex(s), expected);
  }
  const signed = signTiebaParams({ pn: '1', kw: 'steam' });
  const expectedSign = crypto
    .createHash('md5')
    .update('kw=steampn=1tiebaclient!!!', 'utf8')
    .digest('hex')
    .toUpperCase();
  assert.equal(signed, expectedSign);
});

test('isPureTextImageThread filters out short videos, livestreams, and ads strictly', () => {
  assert.equal(
    isPureTextImageThread({ id: 1001, title: '纯图文好帖', media: [{ type: 3, src_pic: 'https://a.jpg' }] }),
    true
  );
  assert.equal(
    isPureTextImageThread({ id: 1002, title: '短视频帖', video_info: { video_url: 'https://v.mp4' } }),
    false
  );
  assert.equal(
    isPureTextImageThread({ id: 1003, title: '视频媒体帖', media: [{ type: 5 }] }),
    false
  );
  assert.equal(
    isPureTextImageThread({ id: 1004, title: '直播贴', is_livepost: 1 }),
    false
  );
  assert.equal(
    isPureTextImageThread({ id: 1005, title: '推广广告', is_ad: 1 }),
    false
  );
  assert.equal(
    isPureTextImageThread({ id: 1006, title: '短视频类型', thread_type: 40 }),
    false
  );
});

test('parseFrsPagePayload joins user_list, extracts 1-3 images, and drops video threads', () => {
  const res = parseFrsPagePayload(
    {
      forum: { id: 707597, name: 'steam', avatar: 'http://img.baidu.com/f.jpg', member_num: 4880000 },
      page: { current_page: 1, total_page: 10, has_more: 1 },
      user_list: [{ id: 888, name_show: '冰蓝猫娘', portrait: 'tb.1.abc', level_id: 12 }],
      thread_list: [
        {
          id: 9001,
          title: '晒一下新装的纯白海景房主机',
          author_id: 888,
          reply_num: 42,
          agree_num: 18,
          create_time: 1796540000,
          last_time_int: 1796550000,
          media: [
            { type: 3, src_pic: 'https://tiebapic.baidu.com/1.jpg' },
            { type: 3, src_pic: 'https://tiebapic.baidu.com/2.jpg' },
            { type: 3, src_pic: 'https://tiebapic.baidu.com/3.jpg' },
            { type: 3, src_pic: 'https://tiebapic.baidu.com/4.jpg' },
          ],
        },
        {
          id: 9002,
          title: '短视频测试',
          author_id: 888,
          video_info: { video_duration: 30 },
        },
      ],
    },
    'steam'
  );
  assert.equal(res.bar.name, 'steam');
  assert.equal(res.hasMore, true);
  assert.equal(res.threads.length, 1);
  assert.equal(res.threads[0].authorName, '冰蓝猫娘');
  assert.equal(res.threads[0].previewImages.length, 3);
  assert.equal(res.threads[0].totalImageCount, 4);
});

test('parsePbPagePayload & parseSubFloorPayload parse rich content, emoji, images, and floor-in-floor', () => {
  const detail = parsePbPagePayload(
    {
      forum: { id: 10, name: '图拉丁' },
      thread: { id: 5550001, title: '千元神机配置单', author: { id: 101 }, reply_num: 25 },
      page: { current_page: 1, total_page: 2, has_more: 1 },
      user_list: [
        { id: 101, name_show: '垃圾佬甲', portrait: 'tb.1.lz', level_id: 11 },
        { id: 202, name_show: '吧友乙', portrait: 'tb.1.b', level_id: 7 },
      ],
      post_list: [
        {
          id: 7001,
          floor: 1,
          author_id: 101,
          time: 1796550000,
          content: [
            { type: 0, text: '直接看图' },
            { type: 2, text: 'image_emoticon22', c: '笑眼' },
            { type: 3, cdn_src_active: 'https://tiebapic.baidu.com/a.jpg', origin_src: 'https://tiebapic.baidu.com/orig.jpg', bsize: '800,600' },
          ],
          sub_post_number: 1,
          sub_post_list: {
            sub_post_list: [
              { id: 8001, author_id: 202, time: 1796550100, content: [{ type: 0, text: '好配置！' }] },
            ],
          },
        },
      ],
    },
    '5550001'
  );
  assert.equal(detail.title, '千元神机配置单');
  assert.equal(detail.posts[0].isLz, true);
  assert.equal(detail.posts[0].content.length, 3);
  assert.equal(detail.posts[0].subPosts[0].authorName, '吧友乙');
  assert.equal(detail.posts[0].subPosts[0].authorLevel, 7);

  const fl = parseSubFloorPayload({
    page: { current_page: 1, total_page: 1, total_count: 1 },
    subpost_list: [{ id: 8001, author: { id: 202, name_show: '吧友乙', level_id: 9 }, time: 1796550100, content: [{ type: 0, text: '展开楼中楼' }] }],
  });
  assert.equal(fl.subPosts.length, 1);
  assert.equal(fl.subPosts[0].authorLevel, 9);
  assert.equal(fl.subPosts[0].content[0].text, '展开楼中楼');
});

test('helpers, cookie parsing, hot topics, blocked keywords, swipe gestures, and storage work cleanly', async () => {
  assert.deepEqual(parseBaiduCookie('BDUSS=abc123token; STOKEN=stk999'), {
    bduss: 'abc123token',
    stoken: 'stk999',
  });
  assert.equal(extractTidFromInput('https://tieba.baidu.com/p/11263559125?see_lz=1'), '11263559125');
  assert.equal(extractTidFromInput('11263559125'), '11263559125');
  assert.equal(formatCount(4880201), '488.0万');
  assert.ok(resolvePortraitUrl('tb.1.xyz')?.includes('tb.1.xyz'));
  assert.ok(resolveTiebaEmojiUrl('image_emoticon22')?.endsWith('image_emoticon22.png'));
  assert.equal(matchesBlockedKeyword('二游节奏大战', ['节奏', '引战']), true);
  assert.equal(matchesBlockedKeyword('装机分享', ['节奏', '引战']), false);
  assert.deepEqual(resolveCyclicSwipeIndex(-70, 0, 1, 2), { nextIndex: 0, direction: 1 });
  assert.deepEqual(resolveCyclicSwipeIndex(70, 0, 0, 2), { nextIndex: 1, direction: -1 });
  assert.equal(resolveSwipePageTarget(-70, 0, 1, 3), 2);
  assert.equal(computeDialedPage('99', 1, 12), 12);

  const hot = parseHotTopicsPayload({
    data: { bang_topic: { topic_list: [{ topic_id: '1', topic_name: '热议话题A', discuss_num: 120000 }] } },
  });
  assert.equal(hot.length, 1);
  assert.equal(hot[0].topicName, '热议话题A');

  const segs = parseContentSegments([{ type: 5 }]);
  assert.equal(segs[0].type, 'video_filtered');

  assert.equal(clampCardOpacity(0.1), 0.25);
  assert.equal(buildTiebaPalette(false, 0.8).accent, '#2B6DF6');

  const map = new Map<string, string>();
  const kv: KeyValueStorage = {
    async getItem(k) { return map.get(k) ?? null; },
    async setItem(k, v) { map.set(k, v); },
    async removeItem(k) { map.delete(k); },
  };
  const storage = createTiebaStorage(kv);
  await storage.saveBlockedKeywords(['引战', '  ', '引战']);
  assert.deepEqual(await storage.loadBlockedKeywords(), ['引战']);
  await storage.saveCardOpacity(0.82);
  assert.equal(await storage.loadCardOpacity(), 0.82);
  await storage.saveThemeMode('warm-dark');
  assert.equal(await storage.loadThemeMode(), 'warm-dark');
  await storage.saveThemeMode('warm-light');
  assert.equal(await storage.loadThemeMode(), 'warm-light');
  await storage.saveBlockedBars(['asoul', '  ', 'asoul']);
  assert.deepEqual(await storage.loadBlockedBars(), ['asoul']);
  await storage.saveBlockedAuthors(['引战号A']);
  assert.deepEqual(await storage.loadBlockedAuthors(), ['引战号A']);
  await storage.saveDislikedTids(['123456', '123456']);
  assert.deepEqual(await storage.loadDislikedTids(), ['123456']);
});

test('v1.0.1 warm themes, translucent shadow fix, cloud bookmarks, and hot topic HTML parsing', () => {
  const warmLight = buildTiebaPalette('warm-light', 0.74);
  assert.equal(warmLight.isWarm, true);
  assert.equal(warmLight.isDark, false);
  assert.equal(getCardShadow(warmLight, 'sm').elevation, 0);
  assert.equal(getCardShadow(warmLight, 'glass').elevation, 0);

  const warmDark = buildTiebaPalette('warm-dark', 0.98);
  assert.equal(warmDark.isWarm, true);
  assert.equal(warmDark.isDark, true);
  assert.ok(getCardShadow(warmDark, 'md').elevation > 0);

  const cloud = parseCloudBookmarksPayload({
    store_thread: [
      {
        thread_id: '9876543210',
        title: 'Steam 夏促必买神作清单',
        forum_name: 'steam',
        author: { name_show: '热心吧友' },
        mark_status: 1,
        last_pid: '555666',
      },
    ],
  });
  assert.equal(cloud.length, 1);
  assert.equal(cloud[0].tid, '9876543210');
  assert.equal(cloud[0].isCloud, true);
  assert.equal(cloud[0].hasNewReply, true);
  assert.equal(cloud[0].lastPostPid, '555666');

  const hotHtml = `
    <script>window.__STATE__={"tid":"1122334455","title":"MH370最新搜寻进展汇总","forum_name":"航空","reply_num":320,"name_show":"观察员"};</script>
    <a href="/p/9988776655">另一篇深度分析贴吧讨论</a>
  `;
  const parsedHot = parseHotTopicHtmlThreads(hotHtml, '马航MH370重启搜寻');
  assert.equal(parsedHot.length, 2);
  assert.equal(parsedHot[0].tid, '1122334455');
  assert.equal(parsedHot[0].forumName, '航空');
  assert.equal(parsedHot[1].tid, '9988776655');
});

test('v1.0.2 internal Tieba link parser and official getTopicRelateThread JSON parser', () => {
  assert.deepEqual(parseTiebaInternalLink('https://tieba.baidu.com/p/9876543210?pn=2'), {
    kind: 'thread',
    tid: '9876543210',
    page: 2,
  });
  assert.deepEqual(
    parseTiebaInternalLink(
      'https://tieba.baidu.com/mo/q/checkurl?url=https%3A%2F%2Ftieba.baidu.com%2Fp%2F1122334455'
    ),
    { kind: 'thread', tid: '1122334455', page: undefined }
  );
  assert.deepEqual(parseTiebaInternalLink('https://tieba.baidu.com/f?kw=sillytavern&ie=utf-8'), {
    kind: 'bar',
    kw: 'sillytavern',
  });
  assert.deepEqual(
    parseTiebaInternalLink(
      'https://tieba.baidu.com/hottopic/browse/hottopic?topic_id=28373284&topic_name=%E9%A9%AC%E8%88%AA'
    ),
    { kind: 'topic', topicId: '28373284', topicName: '马航' }
  );
  assert.equal(parseTiebaInternalLink('https://github.com/example/repo'), null);

  const relate = parseHotTopicRelateThreads(
    {
      data: {
        page: { current_page: 1, total_page: 5, has_more: 1 },
        thread_list: [
          {
            tid: 2910251354,
            title: '马航客机失联！',
            forum_name: '库隆峰吧',
            reply_num: 206,
            last_time_int: 1796546168,
            abstract: '共有239名乘客，中国乘客153人/台湾1人。',
            author: { id: 395312344, name_show: '苍狼晓月', avatar: 'https://a.com/av.jpg' },
            media: [{ type: 3, src_pic: 'https://a.com/1.jpg' }],
          },
          {
            tid: 9999999999,
            title: '短视频广告',
            forum_name: '广告',
            media: [{ type: 5 }],
          },
        ],
      },
    },
    '马航MH370重启搜寻'
  );
  assert.equal(relate.hasMore, true);
  assert.equal(relate.threads.length, 1);
  assert.equal(relate.threads[0].tid, '2910251354');
  assert.equal(relate.threads[0].replyNum, 206);
  assert.equal(relate.threads[0].forumName, '库隆峰吧');
  assert.equal(relate.threads[0].previewImages[0], 'https://a.com/1.jpg');

  const personalized = parsePersonalizedFeedPayload({
    forum_list: [{ id: '42', name: '三度笑话', avatar: 'https://a.com/f42.jpg' }],
    thread_list: [
      {
        id: '10001',
        title: '测试推荐帖A',
        fname: '半壁江山雪之下',
        forum_info: { avatar: 'https://a.com/f1.jpg' },
        reply_num: 40,
      },
      {
        id: '10002',
        title: '测试推荐帖B',
        fid: '42',
        reply_num: 12,
      },
    ],
  });
  assert.equal(personalized.length, 2);
  assert.equal(personalized[0].forumName, '半壁江山雪之下');
  assert.equal(personalized[0].forumAvatar, 'https://a.com/f1.jpg');
  assert.equal(personalized[1].forumName, '三度笑话');
  assert.equal(personalized[1].forumAvatar, 'https://a.com/f42.jpg');

  // Sub-floor type 20 meme/image + unnumbered image_emoticon ("呵呵")
  assert.ok(resolveTiebaEmojiUrl('image_emoticon')?.endsWith('image_emoticon1.png'));
  const subSegs = parseContentSegments([
    { type: 20, cdn_src: 'https://tiebapic.baidu.com/meme.jpg', origin_src: 'https://tiebapic.baidu.com/meme_orig.jpg', bsize: '200,200' },
  ]);
  assert.equal(subSegs[0].type, 'image');
  assert.equal(subSegs[0].imageUrl, 'https://tiebapic.baidu.com/meme.jpg');
});

test('v1.0.4 hot sort preserves floor=0 without mislabeling LZ and China updater parses manifest accurately', () => {
  const hotDetail = parsePbPagePayload(
    {
      thread: { id: '11253057982', title: '热评测试帖', author: { id: '100' }, reply_num: 120 },
      forum: { id: '1', name: '魔兽玩家' },
      page: { current_page: 1, total_page: 5, has_more: 1 },
      user_list: [
        { id: '100', name_show: '楼主大大', level_id: 12 },
        { id: '200', name_show: '热评吧友', level_id: 8 },
      ],
      post_list: [
        { id: '1', floor: 1, author_id: '100', time: 1796550000, content: [{ type: 0, text: '主楼正文' }] },
        { id: '2', floor: 0, author_id: '200', time: 1796550100, agree: { agree_num: 42 }, content: [{ type: 0, text: '热评回复' }] },
      ],
    },
    '11253057982'
  );
  assert.equal(hotDetail.posts[0].floor, 1);
  assert.equal(hotDetail.posts[0].isLz, true);
  assert.equal(hotDetail.posts[1].floor, 0);
  assert.equal(hotDetail.posts[1].isLz, false);
  assert.equal(hotDetail.posts[1].agreeNum, 42);

  assert.equal(compareSemver('1.0.5', '1.0.4'), 1);
  assert.equal(isNewerRelease({ version: '1.0.4', versionCode: 6 }, { version: '1.0.4', versionCode: 5 }), true);
  assert.equal(isNewerRelease({ version: '1.0.4', versionCode: 5 }, { version: '1.0.4', versionCode: 5 }), false);
  const url = 'https://github.com/xy714490423-creator/tieba-liquid-app/releases/download/v1.0.5/tieba-liquid-app-v1.0.5.apk';
  assert.equal(buildAcceleratedUrl(url, 'ghproxy_org'), `https://gh-proxy.org/${url}`);
  const parsed = parseManifestPayload({
    version: '1.0.5',
    versionCode: 6,
    apkName: 'tieba-liquid-app-v1.0.5.apk',
    apkSize: 42000000,
    sha256: 'deadbeef',
    githubUrl: url,
  });
  assert.ok(parsed);
  assert.equal(parsed.sha256, 'DEADBEEF');

  // Thread without sort_type=2 in pb_sort_info must expose supportsHotSort=false & strip leading colon in sub-post
  const noHotDetail = parsePbPagePayload(
    {
      sort_type: 0,
      pb_sort_info: [
        { sort_type: 0, sort_name: '正序' },
        { sort_type: 1, sort_name: '倒序' },
      ],
      thread: { id: '11254550506', title: '炸崩了我要', author: { id: '100' }, reply_num: 67 },
      forum: { id: '2', name: '三度笑话' },
      page: { current_page: 1, total_page: 2, has_more: 1 },
      user_list: [{ id: '100', name_show: '王壁清', level_id: 8 }],
      post_list: [
        {
          id: '10',
          floor: 2,
          author_id: '100',
          time: 1796550000,
          content: [{ type: 0, text: '测试' }],
          sub_post_number: 1,
          sub_post_list: {
            sub_post_list: [
              { id: '99', author_id: '100', time: 1796550050, content: [{ type: 0, text: '：地狱王子牛波一' }] },
            ],
          },
        },
      ],
    },
    '11254550506'
  );
  assert.equal(noHotDetail.supportsHotSort, false);
  assert.equal(noHotDetail.actualSortMode, 'asc');
  assert.equal(noHotDetail.posts[0].subPosts[0].content[0].text, '地狱王子牛波一');
});

test('v1.0.5 image markup, official 48 emojis, backspace helper, report URL, and favorite stickers storage', async () => {
  assert.equal(TIEBA_OFFICIAL_EMOJIS.length, 48);
  assert.equal(TIEBA_OFFICIAL_EMOJIS[0].token, '#(滑稽)');
  assert.ok(TIEBA_OFFICIAL_EMOJIS.every((e) => e.url.startsWith('https://') && e.token.startsWith('#(')));

  assert.equal(deleteLastEmojiOrChar('哈哈#(滑稽)'), '哈哈');
  assert.equal(deleteLastEmojiOrChar('你好呀'), '你好');
  assert.equal(deleteLastEmojiOrChar(''), '');

  assert.equal(formatTiebaPicTag('abc123', 1080.4, 1920.6), '#(pic,abc123,1080,1921)');
  assert.equal(
    appendTiebaPicturesToContent('看图', [{ picId: 'p1', width: 640, height: 480 }]),
    '看图\n#(pic,p1,640,480)'
  );
  assert.equal(
    appendTiebaPicturesToContent('   ', [{ picId: 'p1', width: 500, height: 500 }]),
    '#(pic,p1,500,500)'
  );

  const reportUrl = buildTiebaReportUrl({ tid: '11254550506', pid: '154423072000', spid: '9988', fid: '42' });
  assert.ok(reportUrl.startsWith('https://tieba.baidu.com/mo/q/complaint?'));
  assert.ok(reportUrl.includes('tid=11254550506'));
  assert.ok(reportUrl.includes('pid=154423072000'));
  assert.ok(reportUrl.includes('cid=9988'));

  const mem = new Map<string, string>();
  const storage = createTiebaStorage({
    async getItem(k) { return mem.get(k) ?? null; },
    async setItem(k, v) { mem.set(k, v); },
    async removeItem(k) { mem.delete(k); },
  });
  await storage.saveFavoriteStickers([
    { id: 'stk1', localUri: 'file:///data/stk1.jpg', width: 400, height: 400, addedAt: 1000 },
  ]);
  const loaded = await storage.loadFavoriteStickers();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, 'stk1');

  // v1.0.6: parseFrsPagePayload must strictly drop cross-bar threads whose fid != forum.id
  const frsFiltered = parseFrsPagePayload(
    {
      forum: { id: '3255599', name: 'asoul', post_num: 21630908 },
      page: { current_page: 1, total_page: 2, has_more: 1 },
      user_list: [{ id: '1', name_show: '吧友A' }],
      thread_list: [
        { id: '11265659243', fid: '3255599', title: '本吧正常最新帖', author_id: '1', create_time: 1796600000 },
        { id: '999888777', fid: '123456', title: '病毒吧跨吧混入帖', author_id: '1', create_time: 1796600001 },
      ],
    },
    'asoul'
  );
  assert.equal(frsFiltered.threads.length, 1);
  assert.equal(frsFiltered.threads[0].tid, '11265659243');

  // v1.0.8: concurrent updater always picks the highest version even if CDN returned stale cache
  const chosen = pickNewestManifestCandidate([
    {
      sourceLabel: 'jsDelivr 国内 CDN',
      manifest: {
        version: '1.0.6',
        versionCode: 7,
        tag: 'v1.0.6',
        apkName: 'tieba-liquid-app-v1.0.6.apk',
        githubUrl: 'https://github.com/a/b/v1.0.6.apk',
      },
    },
    {
      sourceLabel: 'GitHub 官方 API',
      manifest: {
        version: '1.0.8',
        versionCode: 0,
        tag: 'v1.0.8',
        apkName: 'tieba-liquid-app-v1.0.8.apk',
        githubUrl: 'https://github.com/a/b/v1.0.8.apk',
      },
    },
    {
      sourceLabel: 'gh-proxy 实时节点',
      manifest: {
        version: '1.0.8',
        versionCode: 9,
        tag: 'v1.0.8',
        apkName: 'tieba-liquid-app-v1.0.8.apk',
        sha256: 'ABCDEF',
        githubUrl: 'https://github.com/a/b/v1.0.8.apk',
      },
    },
  ]);
  assert.ok(chosen);
  assert.equal(chosen.manifest.version, '1.0.8');
  assert.equal(chosen.manifest.versionCode, 9);
  assert.equal(chosen.sourceLabel, 'gh-proxy 实时节点');

  // v1.0.9: user profile & user post list parsers
  const profRes = parseUserProfilePayload(
    {
      user: {
        id: '6733924533',
        name: '与时舒卷0314',
        name_show: '玄思子',
        portrait: 'tb.1.cf30ba57.abc',
        tb_age: '2.1',
        ip_address: '河北',
        intro: '早悟兰因',
        post_num: 2730,
        thread_num: 268,
        concern_num: 76,
        fans_num: 93,
        total_agree_num: 5322,
        has_concerned: 1,
      },
      post_list: [
        {
          thread_id: '11267364556',
          forum_name: 'asoul',
          title: '测试个人主页帖子',
          create_time: 1796641399,
          reply_num: 12,
          is_thread: 1,
          media: [{ type: 3, src_pic: 'https://a.com/p1.jpg' }],
        },
        {
          thread_id: '999',
          forum_name: 'video',
          title: '短视频应被过滤',
          is_thread: 1,
          media: [{ type: 5 }],
        },
      ],
    },
    '6733924533'
  );
  assert.equal(profRes.profile.nickname, '玄思子');
  assert.equal(profRes.profile.tbAge, '2.1');
  assert.equal(profRes.profile.hasConcerned, true);
  assert.equal(profRes.initialPosts.length, 1);
  assert.equal(profRes.initialPosts[0].tid, '11267364556');
  assert.equal(profRes.initialPosts[0].previewImages[0], 'https://a.com/p1.jpg');

  const repliesList = parseUserPostListPayload(
    {
      post_list: [
        {
          thread_id: '888',
          post_id: '555',
          forum_name: 'steam',
          title: '夏促买什么',
          is_thread: 0,
          content: [{ post_content: [{ type: 0, text: '强烈推荐空洞骑士！' }] }],
        },
      ],
    },
    false
  );
  assert.equal(repliesList.length, 1);
  assert.equal(repliesList[0].contentText, '强烈推荐空洞骑士！');
});

test('v1.1.0 vertical pull paging, last-page refresh, bottom HUD detection, and prevPageLanding storage', async () => {
  assert.equal(isThreadScrollAtBottom(0, 800, 620), true);
  assert.equal(isThreadScrollAtBottom(0, 800, 2200), false);
  assert.equal(isThreadScrollAtBottom(1360, 800, 2200, 56), true);

  // Non-last page pull up -> next page
  assert.deepEqual(
    evaluateVerticalPull({
      edge: 'bottom',
      pullDistance: 70,
      startedAtEdge: true,
      currentPage: 1,
      totalPages: 4,
    }),
    { mode: 'next', ready: true, targetPage: 2 }
  );

  // Last page (and 1-page thread) pull up -> refresh latest replies
  assert.deepEqual(
    evaluateVerticalPull({
      edge: 'bottom',
      pullDistance: 72,
      startedAtEdge: true,
      currentPage: 4,
      totalPages: 4,
    }),
    { mode: 'refresh', ready: true, targetPage: 4 }
  );
  assert.deepEqual(
    evaluateVerticalPull({
      edge: 'bottom',
      pullDistance: 72,
      startedAtEdge: true,
      currentPage: 1,
      totalPages: 1,
    }),
    { mode: 'refresh', ready: true, targetPage: 1 }
  );

  // Page > 1 pull down -> prev page respecting landing setting
  assert.deepEqual(
    evaluateVerticalPull({
      edge: 'top',
      pullDistance: 70,
      startedAtEdge: true,
      currentPage: 2,
      totalPages: 4,
      prevPageLanding: 'bottom',
    }),
    { mode: 'prev', ready: true, targetPage: 1, landing: 'bottom' }
  );
  assert.deepEqual(
    evaluateVerticalPull({
      edge: 'top',
      pullDistance: 70,
      startedAtEdge: true,
      currentPage: 2,
      totalPages: 4,
      prevPageLanding: 'top',
    }),
    { mode: 'prev', ready: true, targetPage: 1, landing: 'top' }
  );

  // Page 1 pull down -> first boundary only
  assert.deepEqual(
    evaluateVerticalPull({
      edge: 'top',
      pullDistance: 120,
      startedAtEdge: true,
      currentPage: 1,
      totalPages: 4,
    }),
    { mode: 'first_boundary', ready: false, targetPage: null }
  );

  // Storage persistence
  const mem = new Map<string, string>();
  const storage = createTiebaStorage({
    async getItem(k) { return mem.get(k) ?? null; },
    async setItem(k, v) { mem.set(k, v); },
    async removeItem(k) { mem.delete(k); },
  });
  assert.equal(await storage.loadPrevPageLanding(), 'bottom');
  await storage.savePrevPageLanding('top');
  assert.equal(await storage.loadPrevPageLanding(), 'top');
  await storage.savePrevPageLanding('bottom');
  assert.equal(await storage.loadPrevPageLanding(), 'bottom');
});

test('v1.1.1 global & in-bar post search parsers extract rich media, avatars, counts, and filter videos', () => {
  const moRes = parseMoSearchThreadsPayload({
    no: 0,
    data: {
      has_more: 1,
      current_page: 1,
      post_list: [
        {
          tid: '11287740663',
          title: '<em>鸣潮</em>4.0前瞻有感',
          content: '在战双七周年前瞻，你扮成<em>怪盗松伦</em>，想说。&nbsp;我都想说。',
          time: 1797132526,
          modified_time: 1797363746,
          create_time: 1797132526,
          user: {
            user_name: '空吟119',
            user_id: 6879163021,
            portrait: 'https://gss0.bdstatic.com/6LZ1dD3d1sgCo2Kml5_Y_D3/sys/portrait/item/tb.1.abc',
            show_nickname: '空吟119',
          },
          post_num: 10,
          like_num: 36,
          duration: 0,
          forum_id: 3255599,
          forum_name: 'asoul吧',
          forum_info: {
            forum_name: 'asoul',
            avatar: 'http://tiebapic.baidu.com/forum/asoul.jpg',
          },
          media: [
            {
              type: 'pic',
              small_pic: 'http://tiebapic.baidu.com/forum/small1.jpg',
              big_pic: 'http://tiebapic.baidu.com/forum/big1.jpg',
            },
          ],
        },
        {
          tid: '999900001',
          title: '短视频垃圾帖应被过滤',
          content: '短视频',
          duration: 45,
          forum_name: '短视频',
        },
        {
          tid: '999900002',
          title: 'flash视频帖应被过滤',
          content: '视频',
          media: [{ type: 'video' }],
        },
      ],
    },
  });

  assert.equal(moRes.hasMore, true);
  assert.equal(moRes.threads.length, 1);
  const t = moRes.threads[0];
  assert.equal(t.tid, '11287740663');
  assert.equal(t.title, '鸣潮4.0前瞻有感');
  assert.equal(t.abstractText, '在战双七周年前瞻，你扮成怪盗松伦，想说。 我都想说。');
  assert.equal(t.forumName, 'asoul');
  assert.equal(t.forumAvatar, 'https://tiebapic.baidu.com/forum/asoul.jpg');
  assert.equal(t.authorId, '6879163021');
  assert.equal(t.authorName, '空吟119');
  assert.ok(t.authorAvatar?.startsWith('https://'));
  assert.equal(t.replyNum, 10);
  assert.equal(t.agreeNum, 36);
  assert.equal(t.previewImages.length, 1);
  assert.equal(t.previewImages[0], 'https://tiebapic.baidu.com/forum/small1.jpg');

  const fallbackRes = parseClientSearchPostPayload({
    page: { current_page: '1', total_page: '4', has_more: '1' },
    post_list: [
      {
        tid: '11291159974',
        title: '<em>松伦</em>，冷静下来',
        content: '想想我会怎么做',
        fname: '鸣潮吧',
        time: '1797218020',
        author: { name: '金州伊藤诚', name_show: '如梦令x=t' },
      },
    ],
  });
  assert.equal(fallbackRes.hasMore, true);
  assert.equal(fallbackRes.threads.length, 1);
  assert.equal(fallbackRes.threads[0].forumName, '鸣潮');
  assert.equal(fallbackRes.threads[0].title, '松伦，冷静下来');
  assert.equal(fallbackRes.threads[0].authorName, '如梦令x=t');
});

test('parseTiebaInternalLink intercepts official com.baidu.tieba schemes, web share URLs, mixed WeChat text, and short links', () => {
  // 1. Official Baidu Tieba wakeup scheme with query tid
  const wake1 = parseTiebaInternalLink(
    'com.baidu.tieba://unidispatch/pb?obj_locate=pb_wise&tid=9876543210&fr=sharewise'
  );
  assert.deepEqual(wake1, { kind: 'thread', tid: '9876543210', page: undefined });
  assert.equal(buildTiebaRouteFromLink(wake1!), '/thread/9876543210');

  // 2. Official wakeup scheme with URL-encoded JSON params={"tid":"9123456789"}
  const wakeJson = parseTiebaInternalLink(
    'com.baidu.tieba://unidispatch/pb?params=%7B%22tid%22%3A%229123456789%22%2C%22pn%22%3A2%7D'
  );
  assert.equal(wakeJson?.kind, 'thread');
  if (wakeJson?.kind === 'thread') {
    assert.equal(wakeJson.tid, '9123456789');
  }

  // 3. Official wakeup scheme for forum/bar
  const wakeBar = parseTiebaInternalLink(
    'com.baidu.tieba://unidispatch/frs?kw=%E9%B8%A3%E6%BD%AE&fr=wise'
  );
  assert.deepEqual(wakeBar, { kind: 'bar', kw: '鸣潮' });
  assert.equal(buildTiebaRouteFromLink(wakeBar!), `/bar/${encodeURIComponent('鸣潮')}`);

  // 4. Mobile c.tieba.baidu.com share link & mixed WeChat share copy-text
  const mixedWechat = parseTiebaInternalLink(
    '【百度贴吧】大家快来看看这个神贴 https://c.tieba.baidu.com/p/9556677889?share=9105&fr=sharewise&pn=3 点击查看'
  );
  assert.deepEqual(mixedWechat, { kind: 'thread', tid: '9556677889', page: 3 });
  assert.equal(buildTiebaRouteFromLink(mixedWechat!), '/thread/9556677889?page=3');

  // 5. Baidu checkurl redirect wrapper unwrapping
  const checkWrapped = parseTiebaInternalLink(
    'https://tieba.baidu.com/mo/q/checkurl?url=https%3A%2F%2Ftieba.baidu.com%2Fp%2F9112233445'
  );
  assert.deepEqual(checkWrapped, { kind: 'thread', tid: '9112233445', page: undefined });

  // 6. Short redirect URL extraction (mr.baidu.com)
  const shortUrl = extractTiebaShortRedirectUrl(
    '贴吧分享：https://mr.baidu.com/r/1aBcDeFg?f=cp&u=123456，复制到贴吧打开'
  );
  assert.equal(shortUrl, 'https://mr.baidu.com/r/1aBcDeFg?f=cp&u=123456');
  assert.equal(
    extractTiebaShortRedirectUrl('https://tieba.baidu.com/p/9112233445'),
    null
  );
});

test('v1.2.1 hasOfficialBarHotTab detects official tab_type=13 hot tab vs small bars without hot tab', () => {
  assert.equal(
    hasOfficialBarHotTab({
      nav_tab_info: {
        tab: [
          { tab_type: 14, tab_name: '全部' },
          { tab_type: 13, tab_name: '热门' },
          { tab_type: 4, tab_name: '精品' },
        ],
      },
    }),
    true
  );

  assert.equal(
    hasOfficialBarHotTab({
      nav_tab_info: {
        tab: [{ tab_type: 13, tab_name: '热门' }],
      },
    }),
    true
  );

  assert.equal(
    hasOfficialBarHotTab({
      nav_tab_info: {
        tab: [
          { tab_type: 14, tab_name: '全部' },
          { tab_type: 4, tab_name: '精品' },
        ],
      },
    }),
    false
  );

  assert.equal(hasOfficialBarHotTab({ nav_tab_info: { tab: [] } }), false);
  assert.equal(hasOfficialBarHotTab({}), false);
});

test('v1.2.1 rankBarHotThreads filters 1d/3d/7d windows, drops pinned notices, deduplicates & merges pools, and applies official hot bonus', () => {
  const NOW = 1_800_000_000;
  const HOUR = 3600;
  const DAY = 86_400;

  const makeThread = ({ tid, ...rest }: Partial<TiebaThreadItem> & { tid: string }): TiebaThreadItem => ({
    tid,
    forumName: 'steam',
    title: `测试热帖 ${tid}`,
    authorId: '1001',
    authorName: '测试吧友',
    replyNum: 10,
    agreeNum: 5,
    createTime: NOW - 2 * HOUR,
    lastTime: NOW - 1 * HOUR,
    previewImages: [],
    totalImageCount: 0,
    ...rest,
  });

  // 1. Strict createTime window filtering (1d vs 3d vs 7d), pinned exclusion, and hot-score descending order
  const pinnedNotice = makeThread({
    tid: 'top-notice',
    isTop: true,
    createTime: NOW - 1 * HOUR,
    lastTime: NOW - 60,
    replyNum: 9999,
    agreeNum: 9999,
  });
  const hot6h = makeThread({
    tid: 'hot-6h',
    createTime: NOW - 6 * HOUR,
    lastTime: NOW - 3 * HOUR,
    replyNum: 420,
    agreeNum: 680,
  });
  const cold1h = makeThread({
    tid: 'cold-1h',
    createTime: NOW - 1 * HOUR,
    lastTime: NOW - 30 * 60,
    replyNum: 1,
    agreeNum: 0,
  });
  const mid2d = makeThread({
    tid: 'mid-2d',
    createTime: NOW - 2 * DAY,
    lastTime: NOW - 2 * HOUR,
    replyNum: 95,
    agreeNum: 140,
  });
  const week5d = makeThread({
    tid: 'week-5d',
    createTime: NOW - 5 * DAY,
    lastTime: NOW - 4 * HOUR,
    replyNum: 40,
    agreeNum: 55,
  });
  const expired10d = makeThread({
    tid: 'expired-10d',
    createTime: NOW - 10 * DAY,
    lastTime: NOW - 1 * HOUR,
    replyNum: 800,
    agreeNum: 1200,
  });

  const mixedPool = [{ threads: [pinnedNotice, cold1h, hot6h, mid2d, week5d, expired10d] }];

  const day1Res = rankBarHotThreads({ pools: mixedPool, days: 1, nowSec: NOW });
  assert.equal(day1Res.windowMatch, 'created');
  assert.deepEqual(
    day1Res.threads.map((t) => t.tid),
    ['hot-6h', 'cold-1h']
  );

  const day3Res = rankBarHotThreads({ pools: mixedPool, days: 3, nowSec: NOW });
  assert.equal(day3Res.windowMatch, 'created');
  assert.deepEqual(
    day3Res.threads.map((t) => t.tid),
    ['hot-6h', 'mid-2d', 'cold-1h']
  );

  const day7Res = rankBarHotThreads({ pools: mixedPool, days: 7, nowSec: NOW });
  assert.equal(day7Res.windowMatch, 'created');
  assert.deepEqual(
    day7Res.threads.map((t) => t.tid),
    ['hot-6h', 'mid-2d', 'week-5d', 'cold-1h']
  );

  // 2. Deduplication across pools with max metric/previewImages merge + official hot bonus ranking
  const sharedTimestamp = { createTime: NOW - 4 * HOUR, lastTime: NOW - 2 * HOUR };
  const normalPeer = makeThread({
    tid: 'normal-peer',
    ...sharedTimestamp,
    replyNum: 60,
    agreeNum: 80,
    previewImages: ['https://tiebapic.baidu.com/peer1.jpg'],
    totalImageCount: 1,
  });
  const dupFromRecentScan = makeThread({
    tid: 'dup-official',
    ...sharedTimestamp,
    replyNum: 60,
    agreeNum: 25,
    previewImages: ['https://tiebapic.baidu.com/a.jpg', 'https://tiebapic.baidu.com/b.jpg'],
    totalImageCount: 2,
  });
  const dupFromOfficialHot = makeThread({
    tid: 'dup-official',
    ...sharedTimestamp,
    replyNum: 35,
    agreeNum: 80,
    previewImages: ['https://tiebapic.baidu.com/a.jpg'],
    totalImageCount: 1,
  });

  assert.ok(
    computeBarThreadHotScore(normalPeer, true) > computeBarThreadHotScore(normalPeer, false)
  );

  const mergedRes = rankBarHotThreads({
    pools: [
      { threads: [normalPeer, dupFromRecentScan], isOfficialHot: false },
      { threads: [dupFromOfficialHot], isOfficialHot: true },
    ],
    days: 1,
    nowSec: NOW,
  });

  assert.equal(mergedRes.windowMatch, 'created');
  assert.deepEqual(
    mergedRes.threads.map((t) => t.tid),
    ['dup-official', 'normal-peer']
  );
  const mergedOfficial = mergedRes.threads[0];
  assert.equal(mergedOfficial.replyNum, 60);
  assert.equal(mergedOfficial.agreeNum, 80);
  assert.deepEqual(mergedOfficial.previewImages, [
    'https://tiebapic.baidu.com/a.jpg',
    'https://tiebapic.baidu.com/b.jpg',
  ]);
});

test('v1.2.1 rankBarHotThreads degrades gracefully to active and all windows for quiet small bars', () => {
  const NOW = 1_800_000_000;
  const HOUR = 3600;
  const DAY = 86_400;

  const makeThread = ({ tid, ...rest }: Partial<TiebaThreadItem> & { tid: string }): TiebaThreadItem => ({
    tid,
    forumName: '冷门小吧',
    title: `小吧帖子 ${tid}`,
    authorId: '2002',
    authorName: '常驻吧友',
    replyNum: 5,
    agreeNum: 2,
    createTime: NOW - 10 * DAY,
    lastTime: NOW - 10 * DAY,
    previewImages: [],
    totalImageCount: 0,
    ...rest,
  });

  // Quiet-bar fallback: 0 threads created in last 24h, but older threads have recent replies (lastTime >= cutoff)
  const quietRes = rankBarHotThreads({
    pools: [
      {
        threads: [
          makeThread({
            tid: 'quiet-pinned',
            isTop: true,
            createTime: NOW - 5 * DAY,
            lastTime: NOW - 1 * HOUR,
            replyNum: 999,
            agreeNum: 999,
          }),
          makeThread({
            tid: 'active-low',
            createTime: NOW - 6 * DAY,
            lastTime: NOW - 6 * HOUR,
            replyNum: 12,
            agreeNum: 8,
          }),
          makeThread({
            tid: 'active-high',
            createTime: NOW - 5 * DAY,
            lastTime: NOW - 2 * HOUR,
            replyNum: 140,
            agreeNum: 210,
          }),
          makeThread({
            tid: 'stale-old',
            createTime: NOW - 20 * DAY,
            lastTime: NOW - 15 * DAY,
            replyNum: 600,
            agreeNum: 900,
          }),
        ],
      },
    ],
    days: 1,
    nowSec: NOW,
  });

  assert.equal(quietRes.windowMatch, 'active');
  assert.deepEqual(
    quietRes.threads.map((t) => t.tid),
    ['active-high', 'active-low']
  );

  // Ultra-quiet-bar fallback: all non-top threads have both createTime and lastTime older than the window
  const ultraQuietRes = rankBarHotThreads({
    pools: [
      {
        threads: [
          makeThread({
            tid: 'ancient-pinned',
            isTop: true,
            createTime: NOW - 60 * DAY,
            lastTime: NOW - 30 * DAY,
            replyNum: 500,
            agreeNum: 500,
          }),
          makeThread({
            tid: 'ancient-low',
            createTime: NOW - 40 * DAY,
            lastTime: NOW - 30 * DAY,
            replyNum: 4,
            agreeNum: 1,
          }),
          makeThread({
            tid: 'ancient-high',
            createTime: NOW - 40 * DAY,
            lastTime: NOW - 30 * DAY,
            replyNum: 180,
            agreeNum: 260,
          }),
        ],
      },
    ],
    days: 7,
    nowSec: NOW,
  });

  assert.equal(ultraQuietRes.windowMatch, 'all');
  assert.deepEqual(
    ultraQuietRes.threads.map((t) => t.tid),
    ['ancient-high', 'ancient-low']
  );
});

test('v1.2.2 resolveBarFilterVisibility handles short lists, top zone, scroll hide/show thresholds, and hysteresis deadzone', () => {
  // 1. Short list (contentHeight <= layoutHeight + 28) stays visible even on downward scroll
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: false,
      y: 120,
      dy: 40,
      contentHeight: 720,
      layoutHeight: 800,
    }),
    true
  );
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: false,
      y: 120,
      dy: 40,
      contentHeight: 828,
      layoutHeight: 800,
    }),
    true
  );

  // 2. Near top (y <= 24) stays visible even on downward scroll
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: false,
      y: 0,
      dy: 30,
      contentHeight: 2400,
      layoutHeight: 800,
    }),
    true
  );
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: false,
      y: 24,
      dy: 30,
      contentHeight: 2400,
      layoutHeight: 800,
    }),
    true
  );

  // 3. Scrolling down past threshold (dy >= 14 && y > 40) collapses filter bar
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: true,
      y: 41,
      dy: 14,
      contentHeight: 2400,
      layoutHeight: 800,
    }),
    false
  );
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: true,
      y: 260,
      dy: 32,
      contentHeight: 829,
      layoutHeight: 800,
    }),
    false
  );
  // Does not collapse before y > 40
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: true,
      y: 40,
      dy: 20,
      contentHeight: 2400,
      layoutHeight: 800,
    }),
    true
  );

  // 4. Scrolling up past threshold (dy <= -10) reveals filter bar
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: false,
      y: 300,
      dy: -10,
      contentHeight: 2400,
      layoutHeight: 800,
    }),
    true
  );
  assert.equal(
    resolveBarFilterVisibility({
      currentVisible: false,
      y: 300,
      dy: -28,
      contentHeight: 2400,
      layoutHeight: 800,
    }),
    true
  );

  // 5. Micro-jitter (-9 <= dy <= 13) preserves currentVisible state (hysteresis deadzone)
  for (const dy of [-9, -1, 0, 5, 13]) {
    assert.equal(
      resolveBarFilterVisibility({
        currentVisible: true,
        y: 300,
        dy,
        contentHeight: 2400,
        layoutHeight: 800,
      }),
      true
    );
    assert.equal(
      resolveBarFilterVisibility({
        currentVisible: false,
        y: 300,
        dy,
        contentHeight: 2400,
        layoutHeight: 800,
      }),
      false
    );
  }
});
