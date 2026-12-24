'use strict';
/**
 * 歌词对齐引擎自测（纯 Node，无需 Electron / whisper）
 * 运行：node tests/lyrics-align.test.js
 * 覆盖：繁转简 / credit 过滤 / ASR 幻觉过滤 / DP 文本匹配 / 内嵌时间一致性 Theil–Sen /
 *       onset 吸附 / 人声能量行尾 / 内嵌时间权重融合 / 无内嵌歌词降级
 */
global.window = { MS: {} };
const path = require('path');
require(path.join(__dirname, '../src/js/audio/wav.js'));
require(path.join(__dirname, '../src/js/lyrics/align.js'));
const A = window.MS.lyricsAlign;

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}

/* 1. 文本归一化 / 清洗 */
ok(A.tradToSimp('詞：花粥 妳說她沒有錢') === '词：花粥 你说她没有钱', '繁转简：詞/妳/錢 → 词/你/钱');
ok(A.norm('啦 啦啦啦') === A.norm('喇喇 喇喇') && A.norm('拉 拉拉') === A.norm('啦 啦啦'), '语气词归一：啦/喇/拉/那…统一');
const ce = A.cleanEmbedded([
  { text: '二十岁的某一天 - 花粥', start: 0 }, { text: '词：花粥', start: 3 }, { text: '曲：花粥', start: 6 },
  { text: '二十岁的某一天', start: 9 }, { text: '和你牵手走到天桥边', start: 12 }
], { title: '20岁的某一天', artist: '花粥' });
ok(ce.lines.length === 2 && ce.lines[0].text === '二十岁的某一天', '内嵌歌词清洗：去歌名-歌手行、词/曲 credits，保留正文');
const ce2 = A.cleanEmbedded([
  { text: '弦乐监制 String Producer：蔡曜宇 / 弦乐 Strings：曜爆甘音乐工作室', start: 0 },
  { text: '企划：郑米涵/原晞 / 营销策划：代诗琪 / 出品人：陆瑒', start: 1 },
  { text: '技术支持 Technical Support：徐振程 / 录音室：玉成戏院录音室', start: 2 },
  { text: '你说：后来再没见过那么美的日落', start: 3 }
], {});
ok(ce2.lines.length === 1 && ce2.lines[0].text.includes('后来再没见过'), '制作名单清洗：中英双语「角色：名单」元信息行被过滤，正文冒号句保留', JSON.stringify(ce2.lines.map((l) => l.text)));
const ca = A.cleanAsr([
  { start: 0, end: 24, text: '二十岁的某一天' }, { start: 88, end: 94, text: '(詞、編曲)' },
  { start: 94, end: 99, text: '30歲的某一天' }, { start: 99, end: 105, text: '我和她過這條街' },
  { start: 105, end: 111, text: '(music)' }, { start: 111, end: 117, text: '她說她身上沒零錢' }
], {});
ok(ca.lines.length === 3 && ca.lines[0].text === '30岁的某一天', 'ASR 清洗：过滤 0–24s 低信息幻觉 / credit / (music)，保留 3 行', JSON.stringify(ca.lines));
ok(ca.lines[0].text.includes('30岁') && ca.lines[2].text.includes('没零钱'), 'ASR 文本转简体');

/* 2. DP 文本匹配 + 漏句间隙 */
const emb = [
  { text: '三十岁的某一天' }, { text: '我和她路过这条街' }, { text: '我说想吃碗牛肉面' },
  { text: '他说他身上没零钱' }, { text: '我已经想不起你的脸' }
];
const asr = [
  { start: 94, end: 99, text: '30岁的某一天' }, { start: 99, end: 105, text: '我和她过这条街' },
  { start: 105, end: 111, text: '我说想吃碗牛肉面' }, { start: 117, end: 123, text: '我已经想不起你的脸' }
];
const pairs = A.dpMatch(emb, asr, 0.3);
ok(pairs.length === 4 && pairs.map((p) => p.i).join(',') === '0,1,2,4' && pairs[2].k === 2 && pairs[3].k === 3, 'DP 文本匹配：中间漏掉一行仍正确对齐其余 4 对', JSON.stringify(pairs));
const gaps = A.findGaps(emb, asr, pairs, 130);
ok(gaps.length === 1 && gaps[0].lineIdxs[0] === 3 && gaps[0].from >= 110.5 && gaps[0].to <= 117.5, '漏句间隙：定位到 111–117s 并包含第 4 行', JSON.stringify(gaps));

/* 3. 内嵌时间一致性：一致 vs 严重错位 */
const goodEmb = emb.map((e, i) => ({ ...e, start: [89, 94.5, 100, 105.5, 111][i] }));
const goodAsr = [{ start: 94, end: 99 }, { start: 99.4, end: 105 }, { start: 105.2, end: 111 }, { start: 111.1, end: 117 }, { start: 117, end: 123 }];
const badEmb = emb.map((e, i) => ({ ...e, start: [9.2, 13, 17.6, 26.4, 30.6][i] }));
const badAsr = [{ start: 94, end: 99 }, { start: 99.9, end: 105 }, { start: 105.8, end: 111 }, { start: 111.2, end: 117 }, { start: 117.0, end: 123 }];
const badPairs = emb.map((e, i) => ({ i, k: i, s: 1 }));
const gAff = A.affineConsistency(goodEmb, goodAsr, badPairs);
const bAff = A.affineConsistency(badEmb, badAsr, badPairs);
ok(gAff.consistent && gAff.consistency > 0.9 && gAff.mae < 0.1, '一致的内嵌时间轴：consistent=true，残差≈0', JSON.stringify(gAff));
ok(!bAff.consistent && bAff.consistency === 0, '严重错位的内嵌时间轴：consistent=false，权重=0', JSON.stringify(bAff));

/* 4. 音频特征：合成 440Hz 人声段 1.5–2.2s，检测 onset 吸附与能量行尾 */
const SR = 16000, N = SR * 4;
const pcm = new Float32Array(N);
for (let i = 0; i < N; i++) {
  const t = i / SR;
  if (t >= 1.5 && t <= 3.0) pcm[i] = (0.6 + 0.1 * Math.sin(2 * Math.PI * 6 * t)) * Math.sin(2 * Math.PI * 440 * t);
}
const fakeBuf = { sampleRate: SR, numberOfChannels: 1, length: N, duration: 4, getChannelData: () => pcm };
const feat = A.analyzeBuffer(fakeBuf);
ok(feat.env.length > 100 && feat.band.length > 100, 'STFT 特征：生成 onset 包络与人声能量序列');
const sn = A.snapStart(feat, 1.22, false, {});
ok(sn.snapped && Math.abs(sn.t - 1.5) < 0.08, '起音吸附：预测 1.22s → 吸附到合成音起点 1.5s', JSON.stringify(sn));
const en = A.refineEnd(feat, 1.5, 3.8, { dur: 4, textLen: 4 });
ok(Math.abs(en - 3.0) < 0.16, '能量行尾：合成段 1.5–3.0s → 检测结束 ≈3.0s', String(en));
const en2 = A.refineEnd(feat, 1.5, 1.95, { dur: 4, textLen: 4 });
ok(en2 <= 1.90 && en2 >= 1.5, '短间隙：回落到下一行前 (nextStart-0.06)', String(en2));
ok(A.sim('La la la la', '啦 啦啦啦 啦啦啦啦啦啦啦') === 1 && A.norm('La la la la') === '啦啦啦啦', '英文衬词还原：whisper 的 "La la la la" 可匹配「啦 啦啦啦…」');
const caLa = A.cleanAsr([{ start: 30, end: 53, text: '(La la la la)' }, { start: 0, end: 2, text: '(music)' }, { start: 5, end: 8, text: '(你不懂得做得好吗)' }], {});
ok(caLa.lines.length === 1 && caLa.lines[0].text.includes('La la'), '局部识别清洗：括号里的 "La la la la" 保留为衬词片段，普通括号噪声仍过滤', JSON.stringify(caLa.lines));

/* 4b. 行尾回归：句首早谷不误判 / ASR 行尾封顶防吞间奏 / 叠句长换气不提前收尾 */
function fakeTone(segments, total) {
  const n = total * SR, p = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    for (const [a, b] of segments) if (t >= a && t <= b) { p[i] = (0.6 + 0.1 * Math.sin(2 * Math.PI * 6 * t)) * Math.sin(2 * Math.PI * 440 * t); break; }
  }
  return A.analyzeBuffer({ sampleRate: SR, numberOfChannels: 1, length: n, duration: total, getChannelData: () => p });
}
const featDip = fakeTone([[1.5, 1.82], [2.3, 3.6]], 6);
const endDip = A.refineEnd(featDip, 1.5, 5.5, { dur: 6, textLen: 6 });
ok(endDip >= 3.4 && endDip <= 3.8, '句首早谷跳过：1.5–1.82s 短音 + 咬字间隙后，行尾仍落在 3.6s 而非下一行前', String(endDip));
const featHint = fakeTone([[1.5, 3.0]], 14);
const endHint = A.refineEnd(featHint, 1.5, 12.0, { dur: 14, textLen: 4, asrEndHint: 3.05 });
ok(endHint >= 2.9 && endHint <= 3.5, 'ASR 行尾提示封顶：下一行在 12s，但本行在 3.0s 收尾，不吞掉间奏', String(endHint));
const featHold = fakeTone([[1.5, 2.4], [3.3, 4.2]], 7);
const endHold = A.refineEnd(featHold, 1.5, 6.0, { dur: 7, textLen: 10, holdLong: true });
ok(endHold >= 5.8 && endHold <= 6.0, '叠句长换气：两次「啦」之间 0.9s 停顿不提前收尾，叠句持续到下一行前', String(endHold));
// 多分句歌词（含空格）：中间长换气后还有第二段人声，行尾应跨过停顿收在第二段尾音
const featClause = fakeTone([[1.5, 2.2], [4.0, 5.4]], 9);
const endClause = A.refineEnd(featClause, 1.5, 8.8, { dur: 9, textLen: 12, clauses: 2, asrEndHint: 5.6 });
ok(endClause >= 5.2 && endClause <= 5.75, '多分句行尾：跨过 1.8s 句内换气，收在第二分句 5.4s 尾音附近', String(endClause));
// 单分句行尾：句尾安静段后只有 0.2s 伴奏短鼓点，不应被误判为「人声回归」而拖着不收尾
const featBlip = fakeTone([[1.5, 3.0], [4.0, 4.2]], 7);
const endBlip = A.refineEnd(featBlip, 1.5, 7.0, { dur: 7, textLen: 8, clauses: 1 });
ok(endBlip >= 2.9 && endBlip <= 3.35, '单分句行尾：尾音后的短促伴奏鼓点不拖长行尾', String(endBlip));

/* 5. 对齐核心：内嵌时间一致 → 权重生效；时间错位 → 权重归零；无内嵌 → 降级 */
const asrTexts = ['30岁的某一天', '我和她过这条街', '我说想吃碗牛肉面', '他已经想不起你的脸'];
const goodAsrGap = [goodAsr[0], goodAsr[1], goodAsr[2], goodAsr[4]];
const coreGood = A.alignCore({
  embedded: goodEmb.map((e) => ({ ...e, start: e.start, end: null, trans: '', words: [], bg: false })),
  asr: goodAsrGap.map((a, i) => ({ ...a, text: asrTexts[i] })),
  local: [{ gapIndex: 0, segments: [{ start: 111.05, end: 117, text: '他说他身上没零钱' }] }],
  gaps, feat: null, options: { embeddedWeight: 0.5, snap: false }, hasEmbedded: true
});
ok(coreGood.stats.matched.local === 1 && coreGood.stats.matched.total === 5, '对齐核心：主匹配 4 + 局部补识别匹配 1 = 5/5', JSON.stringify(coreGood.stats.matched));
ok(coreGood.stats.embeddedTimeline.consistent && coreGood.stats.embeddedTimeline.weight > 0.4, '对齐核心：内嵌时间一致时权重按 embeddedWeight 生效', JSON.stringify(coreGood.stats.embeddedTimeline));
const l3 = coreGood.lines[3];
ok(Math.abs(l3.start - 111.05) <= 0.2, '局部补识别行落在 111s 附近', String(l3.start));

const coreBad = A.alignCore({
  embedded: badEmb.map((e) => ({ ...e, start: e.start, end: null, trans: '', words: [], bg: false })),
  asr: badAsr.map((a, i) => ({ ...a, text: ['30岁的某一天', '我和她过这条街', '我说想吃碗牛肉面', '他说他身上没零钱', '我已经想不起你的脸'][i] })),
  local: [], gaps: [], feat: null, options: { embeddedWeight: 0.5, snap: false }, hasEmbedded: true
});
ok(coreBad.stats.embeddedTimeline.weight === 0 && Math.abs(coreBad.lines[0].start - 94) < 0.01, '对齐核心：内嵌时间错位时权重=0，使用 ASR 时间（94s）', JSON.stringify(coreBad.stats.embeddedTimeline));

const coreNoEmb = A.alignCore({
  embedded: asr.map((a) => ({ start: a.start, end: a.end, text: a.text, trans: '', words: [], bg: false })),
  asr, local: [], gaps: [], feat: null, options: {}, hasEmbedded: false
});
ok(coreNoEmb.lines.length === 4 && coreNoEmb.lines.map((l) => l.text).join('|').includes('我已经想不起你的脸'), '无内嵌歌词：降级为 ASR 文本 + 时间轴');

/* 6. 逐字时间随行时长缩放 */
const wcore = A.alignCore({
  embedded: [{ start: 9, end: 12, text: '三十岁的某一天', trans: 'hello', words: [{ t: 0, d: 1, text: '三' }, { t: 1, d: 2, text: '十岁' }], bg: false }],
  asr: [{ start: 94, end: 97, text: '三十岁的某一天' }], local: [], gaps: [], feat: null, options: { snap: false }, hasEmbedded: true
});
ok(wcore.lines[0].words.length === 2 && wcore.lines[0].words[1].t > 0 && wcore.lines[0].trans === 'hello', '逐字 / 翻译随对齐结果保留并按新时长缩放');

console.log(`\n${fail ? '✗' : '✓'} 歌词对齐引擎测试：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
