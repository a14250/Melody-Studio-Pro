'use strict';
/**
 * 生成 v2.0 示例工程 samples/示例工程.mep（可由 `node tests/make-sample-project.js` 重建）
 * 结构：歌词轨 + 伴奏音频轨 + 鼓组音频轨 + MIDI 旋律轨；双语歌词、逐字歌词、标记点、循环区间、音轨分组。
 */
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'samples', '示例工程.mep');
const SAMPLE_DIR = path.join(__dirname, '..', 'samples');

const beat = 0.5; // 120 BPM → 1 拍 = 0.5s

// 逐字辅助：把一行按字均分（相对行首的 t / d）
function words(text, dur) {
  const chars = Array.from(text);
  const step = dur / chars.length;
  return chars.map((ch, i) => ({ t: +(i * step).toFixed(3), d: +(step * 0.92).toFixed(3), text: ch }));
}

const LY = [
  { id: 'ly1', start: 0.4, end: 3.6, text: '晚风把心事吹成歌', trans: 'The evening breeze turns my thoughts into a song' },
  { id: 'ly2', start: 4.0, end: 7.6, text: '街灯一盏一盏亮起来', trans: 'Street lamps light up one by one' },
  { id: 'ly3', start: 8.0, end: 11.6, text: '我把没说完的话', trans: 'All the words I never finished saying' },
  { id: 'ly4', start: 12.0, end: 15.4, text: '都写进这封信里', trans: 'I wrote them all into this letter' },
  { id: 'ly5', start: 16.0, end: 19.6, text: '你说春天会回来', trans: 'You said spring would come back', words: words('你说春天会回来', 3.6) },
  { id: 'ly6', start: 20.0, end: 23.4, text: '我就等到花都开了', trans: "So I waited till every flower bloomed", words: words('我就等到花都开了', 3.4) },
  { id: 'ly7', start: 24.0, end: 27.4, text: '如果旋律还记得', trans: 'If the melody still remembers', words: words('如果旋律还记得', 3.4) },
  { id: 'ly8', start: 28.0, end: 31.6, text: '请替我说一声 晚安', trans: 'Please say goodnight for me', words: words('请替我说一声 晚安', 3.6) }
];

// 简单旋律（C 大调五声音阶），4 小节一段，重复两遍
const melody = [
  // [beat, beats, pitch]
  [0, 1, 76], [1, 0.5, 74], [1.5, 0.5, 72], [2, 1, 69], [3, 1, 72],
  [4, 1.5, 74], [5.5, 0.5, 76], [6, 1, 79], [7, 1, 76],
  [8, 0.5, 74], [8.5, 0.5, 76], [9, 1, 79], [10, 0.5, 76], [10.5, 0.5, 74], [11, 1, 72],
  [12, 1, 74], [13, 0.5, 72], [13.5, 0.5, 69], [14, 2, 72],
  // 第二段（8-16 小节）高八度色彩
  [16, 1, 79], [17, 0.5, 76], [17.5, 0.5, 74], [18, 1, 72], [19, 1, 74],
  [20, 1.5, 76], [21.5, 0.5, 79], [22, 1, 81], [23, 1, 79],
  [24, 0.5, 76], [24.5, 0.5, 79], [25, 1, 81], [26, 0.5, 79], [26.5, 0.5, 76], [27, 1, 74],
  [28, 1, 72], [29, 0.5, 74], [29.5, 0.5, 76], [30, 2, 72],
  // 尾奏（16-17 小节）
  [32, 1, 72], [33, 1, 69], [34, 2, 72]
];
const notes = melody.map(([b, d, p], i) => ({
  id: 'n' + (i + 1),
  pitch: p, time: +(b * beat).toFixed(3), dur: +(d * beat * 0.92).toFixed(3),
  velocity: i % 4 === 0 ? 104 : 88
}));

const proj = {
  format: 'melody-studio-pro-project',
  version: 2,
  name: '晚风写信（示例工程）',
  bpm: 120,
  timeSignature: { num: 4, den: 4 },
  key: 'C',
  meta: {
    title: '晚风写信', artist: '林夏', album: 'Melody Studio Pro Demo', year: '2026',
    genre: '流行 / 民谣', composer: 'Melody Studio', track: '1', comment: '示例工程：多轨编排 + 双语/逐字歌词 + MIDI 钢琴卷帘。音频可在【读取内嵌歌词】中查看多格式标签示例。',
    cover: null
  },
  lyrics: LY.map((l) => ({ id: l.id, start: l.start, end: l.end, text: l.text, trans: l.trans || '', words: l.words || [], bg: '' })),
  lyricMeta: { source: 'manual', format: 'lrc', origin: '示例工程内置' },
  lyricStyle: {
    fontFamily: 'PingFang SC', fontSize: 30, weight: 700, color: '#ffffff', dim: 0.34,
    highlight: '#ffffff', accent: '#fa2d48', background: '#0a0a0d', align: 'center',
    showTranslation: true, karaoke: true, blurCover: true, lineGap: 1.55
  },
  markers: [
    { id: 'mk1', time: 0, name: '前奏', color: '#ff9f0a' },
    { id: 'mk2', time: 8, name: '主歌', color: '#30d158' },
    { id: 'mk3', time: 16, name: '副歌', color: '#ff2d55' },
    { id: 'mk4', time: 28, name: '尾声', color: '#8e8e93' }
  ],
  loop: { enabled: true, start: 16, end: 24 },
  groups: [{ id: 'gr1', name: '伴奏组', volume: 1, muted: false, solo: false, color: '#30d158' }],
  tracks: [
    { id: 'tr-ly', name: '歌词轨', type: 'lyrics', color: '#bf5af2', muted: false, solo: false, locked: false, armed: false, volume: 1, pan: 0, height: 58, groupId: null },
    { id: 'tr1', name: '伴奏 · 钢琴', type: 'audio', color: '#0a84ff', muted: false, solo: false, locked: false, armed: false, volume: 1, pan: 0, height: 88, groupId: 'gr1' },
    { id: 'tr2', name: '鼓组', type: 'audio', color: '#ff9f0a', muted: false, solo: false, locked: false, armed: false, volume: 0.85, pan: 0, height: 88, groupId: 'gr1' },
    { id: 'tr3', name: '钢琴旋律 (MIDI)', type: 'midi', color: '#30d158', muted: false, solo: false, locked: false, armed: false, volume: 0.8, pan: -0.1, height: 88, groupId: null, instrument: 'piano' }
  ],
  clips: [
    { id: 'c1', trackId: 'tr1', assetId: 'a1', name: '示例伴奏', start: 0, duration: 32, inPoint: 0, rate: 1, gain: 1, fadeIn: 0.5, fadeOut: 1.2, reverse: false, envelope: [{ t: 0, v: 1 }, { t: 8, v: 0.9 }, { t: 16, v: 1 }, { t: 24, v: 1 }, { t: 32, v: 0.9 }] },
    { id: 'c2', trackId: 'tr2', assetId: 'a2', name: '示例鼓组', start: 2, duration: 30, inPoint: 0, rate: 1, gain: 1, fadeIn: 0.3, fadeOut: 0.8, reverse: false, envelope: null }
  ],
  midiClips: [
    { id: 'mc1', trackId: 'tr3', name: '钢琴旋律', start: 0, duration: 32, instrument: 'piano', notes }
  ],
  masterVolume: 0.85,
  createdAt: '2026-12-23T00:00:00.000Z',
  savedAt: new Date().toISOString()
};

const stat = (f) => fs.statSync(path.join(SAMPLE_DIR, f)).size;
const data = {
  ...proj,
  assets: [
    { id: 'a1', name: '示例伴奏.wav', path: '示例伴奏.wav', relPath: '示例伴奏.wav', duration: 32, ext: 'wav', size: stat('示例伴奏.wav'), sampleRate: 44100, channels: 2, generated: false },
    { id: 'a2', name: '示例鼓组.wav', path: '示例鼓组.wav', relPath: '示例鼓组.wav', duration: 32, ext: 'wav', size: stat('示例鼓组.wav'), sampleRate: 44100, channels: 2, generated: false }
  ]
};

fs.writeFileSync(OUT, JSON.stringify(data, null, 2), 'utf8');
console.log('written', OUT, (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');