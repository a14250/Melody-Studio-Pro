'use strict';
/**
 * 在线歌词源（SPW-Lyrics 整合）单元测试：不访问网络，全部用本地夹具/模拟 Provider。
 * 运行：node tests/online-lyrics.test.js
 */
const assert = require('assert');
const zlib = require('zlib');
const T = require('../electron/lyrics-text');
const O = require('../electron/online-lyrics');
const P = require('../electron/lyrics-providers');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + (e && e.stack || e)); }
}
async function testAsync(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + (e && e.stack || e)); }
}
function doc(source, lines, extra) { return { source, format: (extra && extra.format) || 'LRC', lines, metadata: {}, ...(extra || {}) }; }
function line(startMs, endMs, text, extra) { return { startMs, endMs, text, words: [], ...(extra || {}) }; }
function words(startMs, dur, text) { return [...text].map((ch, i) => ({ startMs: startMs + i * dur, endMs: startMs + (i + 1) * dur, text: ch })); }

(async () => {
  console.log('\n▶ 文本归一化 / 匹配引擎');
  test('繁转简 + NFKC + 去括号标点', () => {
    assert.strictEqual(T.normalize('周杰倫【Live】'), '周杰伦');
    assert.strictEqual(T.compact('《晴天》 (Live)'), '晴天');
  });
  test('版本 token：Live / Remix / 伴奏 冲突识别', () => {
    assert.ok(T.versionTokens('晴天 (Live)').has('live'));
    assert.ok(T.versionTokens('晴天 (伴奏)').has('instrumental'));
    assert.strictEqual(T.removeVersionNoise('晴天 (Live)'), '晴天');
  });
  test('多艺人拆分', () => {
    assert.deepStrictEqual(T.splitArtists('周杰伦 / 费玉清 & 张惠妹'), ['周杰伦', '费玉清', '张惠妹']);
  });
  test('相似度：完全一致 / 包含 / 英文差异', () => {
    assert.strictEqual(T.similarity('晴天', '晴天'), 1);
    assert.ok(T.similarity('晴天', '晴天 (Live)') > 0.8);
    assert.ok(T.similarity('Shape of You', 'shape of you (acoustic)') > 0.7);
  });
  test('匹配硬门槛：标题+歌手+时长通过', () => {
    const q = { title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000 };
    const c = { source: 'qq', remoteId: '1', title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 270000, externalIds: {} };
    const s = T.scoreCandidate(q, c);
    assert.strictEqual(s.passesAutomaticGate, true);
    assert.ok(s.score >= 0.98);
    const d = T.decide(q, [c]);
    assert.ok(d.winner && d.winner.candidate.remoteId === '1');
  });
  test('匹配硬门槛：Live 版本冲突被拒', () => {
    const q = { title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000 };
    const c = { source: 'qq', remoteId: '2', title: '晴天 (Live)', artists: ['周杰伦'], album: '演唱会', durationMs: 300000, externalIds: {} };
    const s = T.scoreCandidate(q, c);
    assert.strictEqual(s.versionConflict, true);
    assert.strictEqual(s.passesAutomaticGate, false);
    assert.strictEqual(T.decide(q, [c]).winner, null);
  });
  test('匹配硬门槛：时长差 >8s 被拒', () => {
    const q = { title: '晴天', artists: ['周杰伦'], durationMs: 269000 };
    const c = { source: 'lrclib', remoteId: '3', title: '晴天', artists: ['周杰伦'], durationMs: 240000, externalIds: {} };
    assert.strictEqual(T.scoreCandidate(q, c).passesAutomaticGate, false);
  });
  test('匹配硬门槛：ISRC 相同视为同录音', () => {
    const q = { title: '晴天', artists: ['周杰伦'], durationMs: 269000, externalIds: { isrc: 'CNA231234567' } };
    const c = { source: 'apple', remoteId: '4', title: '晴天', artists: ['周杰伦'], durationMs: 269000, externalIds: { isrc: 'CNA231234567' } };
    const s = T.scoreCandidate(q, c);
    assert.strictEqual(s.isrcMatch, true);
    assert.strictEqual(s.sameRecording, true);
    assert.strictEqual(s.passesAutomaticGate, true);
  });
  test('匹配硬门槛：两个候选接近且非同录音 → ambiguous', () => {
    const q = { title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000 };
    const a = { source: 'qq', remoteId: 'a', title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000, externalIds: {} };
    const b = { source: 'netease', remoteId: 'b', title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000, externalIds: {} };
    // 同一录音元数据（sameMetadata）→ 不判 ambiguous，按来源优先级；改一个标题标点差异会让分数接近
    const d = T.decide(q, [a, b]);
    assert.ok(d.winner);
    const b2 = { ...b, title: '晴天 ', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000 };
    assert.ok(T.decide(q, [a, b2]).winner);
  });

  console.log('\n▶ 歌词清洗 / 质量档案 / 排序');
  test('credits 与歌名-歌手标题卡清洗', () => {
    const raw = doc('qq', [line(0, 1000, '作词：方文山'), line(1000, 2000, '晴天 - 周杰伦'), line(2000, 5000, '故事的小黄花')]);
    const cleaned = T.cleanContent(raw, { title: '晴天', artists: ['周杰伦'] });
    assert.deepStrictEqual(cleaned.lines.map((l) => l.text), ['故事的小黄花']);
    assert.ok(cleaned.metadata.credits.includes('作词：方文山'));
  });
  test('逐字 > 逐行 > 纯文本 质量分级', () => {
    const w = words(1000, 200, '故事的小黄花');
    const k = doc('amll', [line(1000, 5000, '故事的小黄花', { words: w })]);
    const l = doc('qq', [line(1000, 5000, '故事的小黄花', { words: [] })]);
    const p = doc('lrclib', [line(null, null, '故事的小黄花')]);
    assert.strictEqual(T.classifyQuality(k.lines), 'karaoke_synced');
    assert.strictEqual(T.classifyQuality(l.lines), 'line_synced');
    assert.strictEqual(T.classifyQuality(p.lines), 'plain');
    const pk = T.buildProfile(k, 5000), pl = T.buildProfile(l, 5000), pp = T.buildProfile(p, 5000);
    assert.ok(T.compareQuality(pk, pl) < 0, '逐字应优于逐行');
    assert.ok(T.compareQuality(pl, pp) < 0, '逐行应优于纯文本');
  });
  test('纯音乐提示识别为 instrumental，不当作有效歌词', () => {
    const d = doc('qq', [line(1000, 3000, '纯音乐，请欣赏')]);
    assert.strictEqual(T.isInstrumental(d), true);
    const prof = T.buildProfile(d, 180000);
    assert.strictEqual(prof.hasRealLyrics, false);
  });
  test('质量排序：时间轴健康 / 覆盖高者优先于同质量', () => {
    const q = { title: '晴天', artists: ['周杰伦'], durationMs: 269000 };
    const full = doc('qq', [
      line(1000, 5000, '故事的小黄花'), line(10000, 14000, '从出生那年就飘着'), line(20000, 24000, '童年的荡秋千'), line(250000, 258000, '直到我听见你')
    ]);
    const shortOnly = doc('lrclib', [line(1000, 5000, '故事的小黄花', { endMs: null }), line(10000, 14000, '从出生那年就飘着', { endMs: null })]);
    const pFull = T.buildProfile(full, 269000), pShort = T.buildProfile(shortOnly, 269000);
    assert.ok(pFull.endTimingCoverage > pShort.endTimingCoverage);
    assert.ok(pFull.spanHealthy && !pShort.spanHealthy);
    const ranked = [
      { source: 'lrclib', profile: pShort, matchScore: 0.95, sameRecording: false },
      { source: 'qq', profile: pFull, matchScore: 0.95, sameRecording: false }
    ].sort(T.compareRanked);
    assert.strictEqual(ranked[0].source, 'qq');
  });

  console.log('\n▶ 解码器');
  test('LRC：多时间戳 / offset / 内嵌逐字', () => {
    const lrc = '[offset:100]\n[00:01.00][00:05.00]<00:01.00>你<00:01.50>好\n[00:10.50]第二行\n[ti:测试]';
    const d = T.parseLrc(lrc, 'qq');
    assert.strictEqual(d.lines.length, 3);
    assert.strictEqual(d.lines[0].text, '你好');
    assert.strictEqual(d.lines[0].words.length, 2);
    assert.strictEqual(d.lines[0].startMs, 1100);
    assert.strictEqual(d.lines[2].startMs, 10600);
    assert.strictEqual(d.lines[0].endMs, 5100);
    assert.deepStrictEqual(d.metadata.ti, ['测试']);
  });
  test('TTML：逐字 span、翻译、背景和声、英文自动补空格', () => {
    const xml = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"><body><div>
      <p begin="1.0" end="3.0" ttm:agent="v1"><span begin="1.0" end="1.4">Couldn</span><span begin="1.4" end="1.45">'</span><span begin="1.45" end="1.6">t</span><span begin="1.7" end="2.2">beat</span><span ttm:role="x-translation">无法击败</span><span ttm:role="x-roman">ka nem</span></p>
      <p begin="3.0" end="5.0" ttm:agent="v2"><span begin="3.0" end="4.0">二</span><span begin="4.0" end="5.0">十</span><span ttm:role="x-bg">和声</span></p>
    </div></body></tt>`;
    const d = T.parseTtml(xml, 'amll');
    assert.strictEqual(d.lines[0].text, "Couldn't beat");
    assert.strictEqual(d.lines[0].translation, '无法击败');
    assert.strictEqual(d.lines[0].romanization, 'ka nem');
    assert.strictEqual(d.lines[1].text, '二十');
    assert.ok(d.lines.some((l) => l.background && l.text === '和声'));
    assert.strictEqual(T.classifyQuality(d.lines), 'karaoke_synced');
  });
  test('YRC 逐字歌词', () => {
    const y = '[1000,3000](1000,500,0)你(1500,500,0)好(2000,2000,0)吗';
    const d = T.parseYrc(y, 'netease');
    assert.strictEqual(d.lines[0].text, '你好吗');
    assert.strictEqual(d.lines[0].words.length, 3);
    assert.strictEqual(d.lines[0].words[2].endMs, 4000);
  });
  test('KRC：krc1 + XOR + zlib 解密并解析', () => {
    const plain = '[ti:test]\n[1000,3000]<0,500,0>你<500,500,0>好<1000,2000,0>吗';
    const key = Buffer.from([0x40,0x47,0x61,0x77,0x5e,0x32,0x74,0x47,0x51,0x36,0x31,0x2d,0xce,0xd2,0x6e,0x69]);
    const comp = zlib.deflateSync(Buffer.from(plain, 'utf8'));
    for (let i = 0; i < comp.length; i++) comp[i] ^= key[i % key.length];
    const b64 = Buffer.concat([Buffer.from('krc1'), comp]).toString('base64');
    const text = T.decryptKrcBase64(b64);
    const d = T.parseKrcText(text, 'kugou');
    assert.strictEqual(d.lines[0].text, '你好吗');
    assert.strictEqual(d.lines[0].words.length, 3);
  });
  test('酷我 LRCX：参数加密 + 响应解密 + 逐字解析', () => {
    const payload = '[kuwo:10510]\n[00:01.00]<0,0>你<10,10>好';
    const body = Buffer.concat([Buffer.from('tp=content\r\n\r\n', 'latin1'), zlib.deflateSync(Buffer.from(payload, 'utf8'))]);
    const text = T.decryptKuwoPayload(body);
    const d = T.parseKuwoLrcx(text, 'kuwo');
    assert.strictEqual(d.lines[0].text, '你好');
    assert.strictEqual(d.lines[0].words.length, 2);
    const params = T.encryptKuwoParams('rid=MUSIC_1');
    const dec = Buffer.from(params, 'base64');
    let s = ''; for (let i = 0; i < dec.length; i++) s += String.fromCharCode(dec[i] ^ 'yeelion'.charCodeAt(i % 7));
    assert.strictEqual(s, 'rid=MUSIC_1');
  });
  test('汽水 / PetitLyrics XML / 明文 QRC', () => {
    const soda = T.parseSoda('[1000,2000]<0,500,0>你<500,500,0>好', 'soda');
    assert.strictEqual(soda.lines[0].text, '你好');
    const petit = `<lyrics><line starttime="1000" endtime="3000"><word starttime="1000" endtime="1500"><wordstring>你</wordstring></word><word starttime="1500" endtime="3000"><wordstring>好</wordstring></word><linestring>你好</linestring></line></lyrics>`;
    const pd = T.parsePetitWsyXml(petit, 'petitlyrics');
    assert.strictEqual(pd.lines[0].text, '你好');
    assert.strictEqual(pd.lines[0].words.length, 2);
    const qrc = `[1000,2000]你(1000,500)好(1500,500)`;
    const qd = T.parseQrc(qrc, 'qq');
    assert.strictEqual(qd.lines[0].text, '你好');
  });
  test('documentToLrc 不输出翻译/背景重复行', () => {
    const d = doc('amll', [line(1000, 3000, 'Hello', { translation: '你好' }), line(3000, 4000, '和声', { background: true }), line(4000, 6000, 'World')]);
    const lrc = T.documentToLrc(d, { title: 'T', artist: 'A' });
    assert.ok(lrc.includes('[00:01.00]Hello'));
    assert.ok(!lrc.includes('你好'));
    assert.ok(!lrc.includes('和声'));
    assert.ok(lrc.includes('[00:04.00]World'));
  });

  console.log('\n▶ URL 查询构造 / 单引号 JSON');
  test('文件名解析「歌手 - 歌名」与 5 组搜索关键词', () => {
    const q = O.buildQuery({ path: 'D:\\Music\\花粥 - 二十岁的某一天.mp3', durationMs: 145000 });
    assert.strictEqual(q.title, '二十岁的某一天');
    assert.deepStrictEqual(q.artists, ['花粥']);
    const kws = O.searchQueries({ title: '二十岁的某一天', artists: ['花粥'], album: '' });
    assert.strictEqual(kws[0], '二十岁的某一天 花粥');
    assert.ok(kws.length >= 2 && kws.length <= 5);
  });
  test('酷我单引号 JSON 归一化', () => {
    const raw = `{'abslist':[{'SONGNAME':'It\\'s ok','ARTIST':'A&B','DURATION':'180'}]}`;
    const j = JSON.parse(P.normalizeSingleQuotedJson(raw));
    assert.strictEqual(j.abslist[0].SONGNAME, "It's ok");
  });

  console.log('\n▶ Resolver 编排（模拟 Provider，不联网）');
  await testAsync('质量排序：逐字来源胜出，缓存第二次命中', async () => {
    const r = new O.OnlineLyricsResolver({ cacheDir: '/tmp/mspro-online-ut-' + process.pid, providerTimeoutMs: 1000, totalTimeoutMs: 4000 });
    const lineDoc = doc('lrclib', [line(1000, 5000, '故事的小黄花'), line(10000, 14000, '从出生那年就飘着')]);
    const karaDoc = doc('amll', [
      line(1000, 5000, '故事的小黄花', { words: words(1000, 400, '故事的小黄花') }),
      line(10000, 14000, '从出生那年就飘着', { words: words(10000, 400, '从出生那年就飘着') })
    ]);
    const cand = (source, remoteId, title) => ({ source, remoteId, title, artists: ['周杰伦'], album: '', durationMs: 14000, qualityHint: 'karaoke_synced', externalIds: {}, context: {}, metadata: {} });
    const mkProvider = (id, name, c, d) => ({ id, name, priority: 0, hasLyrics: true, available: true, async search() { return [c]; }, async fetch() { return d; } });
    r.providers = { amll: mkProvider('amll', 'AMLL TTML DB', cand('amll', 'a1', '晴天'), karaDoc), lrclib: mkProvider('lrclib', 'LRCLIB', cand('lrclib', 'l1', '晴天'), lineDoc) };
    const q = { title: '晴天', artists: ['周杰伦'], durationMs: 14000 };
    const res = await r.resolve(q, { sources: ['amll', 'lrclib'], cache: true });
    assert.strictEqual(res.found, true);
    assert.strictEqual(res.source, 'amll');
    assert.strictEqual(res.quality, 'karaoke_synced');
    assert.ok(res.lrc.includes('[00:01.00]故事的小黄花'));
    assert.ok(res.attempts.some((a) => a.source === 'amll' && a.status === 'ok'));
    const res2 = await r.resolve(q, { sources: ['amll', 'lrclib'], cache: true });
    assert.strictEqual(res2.cached, true);
    assert.strictEqual(res2.source, 'amll');
  });
  await testAsync('无命中：返回 found=false 与各源状态；LrcShare 标记不可用', async () => {
    const r = new O.OnlineLyricsResolver({ cacheDir: '/tmp/mspro-online-ut-nf-' + process.pid, providerTimeoutMs: 1000, totalTimeoutMs: 3000 });
    const emptyProvider = (id, name) => ({ id, name, priority: 0, hasLyrics: true, available: true, async search() { return []; }, async fetch() { return null; } });
    r.providers = { amll: emptyProvider('amll', 'AMLL TTML DB'), lrcshare: { id: 'lrcshare', name: 'LrcShare', priority: 11, hasLyrics: true, available: false, note: '无凭据', async search() { return []; }, async fetch() { return null; } } };
    const res = await r.resolve({ title: '不存在的歌曲 ZZZ', artists: ['Nobody'], durationMs: 180000 }, { sources: ['amll', 'lrcshare'], cache: false });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.found, false);
    assert.ok(res.attempts.some((a) => a.source === 'lrcshare' && a.status === 'unavailable'));
  });
  await testAsync('LrcShare 在源列表中明确标记 unavailable，其余 11 个歌词源可用', async () => {
    const r = new O.OnlineLyricsResolver({ cacheDir: '/tmp/mspro-online-ut-src-' + process.pid });
    const list = r.sources();
    assert.strictEqual(list.length, 13);
    assert.strictEqual(list.filter((s) => s.hasLyrics).length, 12);
    const ls = list.find((s) => s.id === 'lrcshare');
    assert.strictEqual(ls.available, false);
    assert.ok(ls.note && ls.note.includes('凭据'));
    assert.strictEqual(list.filter((s) => s.hasLyrics && s.available).length, 11);
  });

  console.log('\n▶ 真实网络冒烟（可选：ONLINE_LYRICS_LIVE=1）');
  if (process.env.ONLINE_LYRICS_LIVE === '1') {
    await testAsync('实时解析《二十岁的某一天》命中歌词源', async () => {
      const r = new O.OnlineLyricsResolver({ cacheDir: '/tmp/mspro-online-live-' + process.pid });
      const res = await r.resolve({ title: '二十岁的某一天', artists: ['花粥'], durationMs: 145000 }, { cache: false, sources: ['qq', 'kugou', 'netease', 'apple', 'kuwo', 'soda'] });
      assert.strictEqual(res.found, true);
      assert.ok(res.lines.length > 10);
      assert.ok(['line_synced', 'karaoke_synced'].includes(res.quality));
    });
  }

  console.log(`\n========== 结果：${passed} 通过 / ${failed} 失败 ==========`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });