'use strict';
/**
 * 生成带内嵌歌词的示例音频（用于演示 / 验证「读取内嵌歌词」多格式支持）：
 *   samples/示例带歌词.mp3  — ID3v2.4：USLT(LRC 双语) + SYLT(同步歌词) + TXXX(Melody 逐字歌词) + 封面
 *   samples/示例带歌词.flac — Vorbis Comment：LYRICS / METADATA
 * 运行：node tests/make-sample-tagged.js   （需要 ffmpeg 在 PATH 中）
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const tags = require('../electron/media-tags.js');

const SAMPLE_DIR = path.join(__dirname, '..', 'samples');
const SRC_WAV = path.join(SAMPLE_DIR, '示例伴奏.wav');
const COVER = fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.png')).toString('base64');

const raw = JSON.parse(fs.readFileSync(path.join(SAMPLE_DIR, '示例工程.mep'), 'utf8'));
const lines = raw.lyrics.slice().sort((a, b) => a.start - b.start);

// ---- LRC（双语：翻译与主歌词同行首时间戳；副歌第一句带逐字增强标签） ----
const fmtLrc = (t) => {
  const m = Math.floor(t / 60); const s = t - m * 60;
  return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
};
const lrcLines = ['[ti:晚风写信]', '[ar:林夏]', '[al:Melody Studio Pro Demo]', '[by:Melody Studio]', '[offset:0]'];
for (const l of lines) {
  if (l.words && l.words.length) {
    const w = l.words.map((w) => `<${fmtLrc(l.start + w.t).slice(1, -1)}>${w.text}`).join(' ');
    lrcLines.push(`${fmtLrc(l.start)}${w}`);
  } else {
    lrcLines.push(`${fmtLrc(l.start)}${l.text}`);
  }
  if (l.trans) lrcLines.push(`${fmtLrc(l.start)}${l.trans}`);
}
const lrc = lrcLines.join('\n');
const plain = lines.map((l) => l.text + (l.trans ? '\n' + l.trans : '')).join('\n');
const sylt = [];
for (const l of lines) { sylt.push({ text: (l.text + ' / ' + l.trans).slice(0, 120), time: Math.round(l.start * 1000) }); }

const meta = {
  title: '晚风写信', artist: '林夏', album: 'Melody Studio Pro Demo', year: '2026', genre: '流行', track: '1',
  comment: 'Melody Studio Pro 示例：内嵌 USLT + SYLT + TXXX 逐字歌词',
  cover: 'data:image/png;base64,' + COVER,
  lyrics: { lrc, plain, sylt, writeTxxx: true }
};

(async () => {
  const mp3 = path.join(SAMPLE_DIR, '示例带歌词.mp3');
  const flac = path.join(SAMPLE_DIR, '示例带歌词.flac');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', SRC_WAV, '-codec:a', 'libmp3lame', '-b:a', '160k', '-id3v2_version', '4', mp3]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', SRC_WAV, '-codec:a', 'flac', '-compression_level', '5', flac]);
  const mp3b = mp3 + '.tmp.mp3', flacb = flac + '.tmp.flac';
  fs.copyFileSync(mp3, mp3b); fs.copyFileSync(flac, flacb);
  const r1 = await tags.writeTags(mp3b, mp3, meta);
  const r2 = await tags.writeTags(flacb, flac, { title: '晚风写信', artist: '林夏', album: 'Melody Studio Pro Demo', year: '2026', genre: '流行', comment: 'Vorbis Comment 内嵌 LYRICS 示例', lyrics: { lrc, plain } });
  fs.unlinkSync(mp3b); fs.unlinkSync(flacb);
  const v1 = await tags.readTags(mp3);
  const v2 = await tags.readTags(flac);
  console.log('mp3 write:', r1.ok, '| read formats:', v1.lyrics.map((x) => x.format + ':' + (x.synced ? 'S' : 'P') + (x.wordLevel ? 'W' : '')).join(', '), '| cover:', !!v1.cover);
  console.log('flac write:', r2.ok, '| read formats:', v2.lyrics.map((x) => x.format + ':' + (x.synced ? 'S' : 'P')).join(', '));
  for (const f of [mp3, flac]) console.log(path.basename(f), (fs.statSync(f).size / 1024).toFixed(0) + ' KB');
})().catch((e) => { console.error(e); process.exit(1); });