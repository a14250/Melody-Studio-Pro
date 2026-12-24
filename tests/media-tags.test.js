'use strict';
/**
 * 多格式媒体标签 / 内嵌歌词引擎自测
 * 运行：node tests/media-tags.test.js
 * 依赖：ffmpeg（用于生成各容器样本与校验写回后的音频可解码）
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const tags = require('../electron/media-tags');
const codec = require('../electron/lyric-codec');

async function main() {
const tmp = path.join(os.tmpdir(), 'mspro-tags-test');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });

const ff = (...args) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
const ffmd5 = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a', '-f', 'md5', '-'], { encoding: 'utf8' }).trim();

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}

// 1x1 / 8x8 封面 PNG（手工构造 8x8 纯色 PNG）
function tinyPng() {
  const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((8 * 3 + 1) * 8);
  for (let y = 0; y < 8; y++) { raw[y * 25] = 0; for (let x = 0; x < 8; x++) { raw[y * 25 + 1 + x * 3] = 0x30; raw[y * 25 + 2 + x * 3] = 0x80; raw[y * 25 + 3 + x * 3] = 0xff; } }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const coverUrl = 'data:image/png;base64,' + tinyPng().toString('base64');

const LRC = [
  '[ti:夜航星]', '[ar:测试歌手]', '[al:Melody 测试集]', '[offset:0]',
  '[00:01.00] <00:01.00>穿 <00:01.40>过 <00:01.90>夜 <00:02.30>色 的 航 线',
  '[00:01.00]Across the night line',
  '[00:05.20]第二行歌词',
  '[00:09.50]第三行歌词'
].join('\n');
const PLAIN = '穿过夜色的航线\nAcross the night line\n第二行歌词\n第三行歌词';
const META = {
  title: '夜航星', artist: '测试歌手', album: 'Melody 测试集', year: '2026', genre: 'Pop', track: '3', comment: 'Melody Studio Pro 测试',
  cover: coverUrl,
  lyrics: { lrc: LRC, plain: PLAIN, sylt: [{ text: '穿过夜色的航线', time: 1000 }, { text: '第二行歌词', time: 5200 }, { text: '第三行歌词', time: 9500 }] }
};

// ---------- 生成原始样本 ----------
const wavSrc = path.join(tmp, 'src.wav');
ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ar', '44100', '-ac', '2', wavSrc);
ff('-i', wavSrc, '-codec:a', 'libmp3lame', '-b:a', '128k', path.join(tmp, 'src.mp3'));
ff('-i', wavSrc, '-codec:a', 'flac', path.join(tmp, 'src.flac'));
ff('-i', wavSrc, '-codec:a', 'libvorbis', '-qscale:a', '4', path.join(tmp, 'src.ogg'));
ff('-i', wavSrc, '-codec:a', 'libopus', '-b:a', '96k', path.join(tmp, 'src.opus'));
ff('-i', wavSrc, '-codec:a', 'aac', '-b:a', '128k', path.join(tmp, 'src.m4a'));                          // moov 在尾部
ff('-i', wavSrc, '-codec:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', path.join(tmp, 'src_fast.m4a')); // moov 在前部

const cases = [
  ['mp3', 'src.mp3'],
  ['flac', 'src.flac'],
  ['ogg', 'src.ogg'],
  ['opus', 'src.opus'],
  ['m4a', 'src.m4a'],
  ['m4a', 'src_fast.m4a'],
  ['wav', 'src.wav']
];

for (const [fmt, name] of cases) {
  const src = path.join(tmp, name);
  const out = path.join(tmp, 'out_' + name);
  console.log(`\n▶ 格式 ${fmt} (${name})`);
  const md5Before = ffmd5(src);
  let w;
  try { w = await tags.writeTags(src, out, META); } catch (e) { w = { ok: false, error: e.message }; }
  ok(w.ok, '写入标签成功', w.error);
  if (!w.ok) continue;
  const md5After = ffmd5(out);
  ok(md5Before === md5After, '写回后音频 PCM 完全一致（可正常解码）', md5Before + ' vs ' + md5After);

  const r = await tags.readTags(out);
  ok(r.ok, '读取标签成功', r.error);
  ok(r.tags.title === '夜航星' && r.tags.artist === '测试歌手' && r.tags.album === 'Melody 测试集', '标题/歌手/专辑', JSON.stringify(r.tags));
  ok(String(r.tags.year) === '2026' && r.tags.genre === 'Pop', '年份/流派', r.tags.year + '/' + r.tags.genre);
  ok(!!r.cover && r.cover.dataUrl.startsWith('data:image/png'), '封面读取');
  ok(r.lyrics.length >= 1, `内嵌歌词条目 ${r.lyrics.length} 个：` + r.lyrics.map((l) => l.label).join(' | '));
  const texts = r.lyrics.map((l) => l.text).join('\n');
  ok(/00:05\.20|00:05\.2|00:05\.200/.test(texts) || /第二行歌词/.test(texts), '歌词内容可读');
  if (fmt === 'mp3') {
    const fmts = r.lyrics.map((l) => l.format);
    ok(fmts.includes('id3-uslt'), 'MP3 含 USLT', fmts.join(','));
    ok(fmts.includes('id3-sylt'), 'MP3 含 SYLT', fmts.join(','));
    ok(fmts.includes('id3-txxx'), 'MP3 含 TXXX:LYRICS', fmts.join(','));
    const sylt = r.lyrics.find((l) => l.format === 'id3-sylt');
    ok(sylt && /\[00:01\.00\]穿过夜色的航线/.test(sylt.text), 'SYLT 毫秒时间轴解析', sylt && sylt.text.slice(0, 60));
  }
  if (fmt === 'flac' || fmt === 'ogg' || fmt === 'opus') {
    ok(r.lyrics.some((l) => l.field === 'LYRICS' && l.synced), 'Vorbis LYRICS（时间轴）');
    ok(r.lyrics.some((l) => l.field === 'UNSYNCEDLYRICS' && !l.synced), 'Vorbis UNSYNCEDLYRICS（纯文本）');
  }
  if (fmt === 'm4a') {
    ok(r.lyrics.some((l) => l.field === '©lyr' && l.synced), 'MP4 ©lyr（LRC）');
  }
  if (fmt === 'wav') {
    ok(r.lyrics.some((l) => l.format === 'id3-uslt'), 'WAV ID3 USLT');
  }
}

// ---------- 二次写回（修改歌词） ----------
console.log('\n▶ 二次修改写回（MP3）');
{
  const out2 = path.join(tmp, 'out_mp3_v2.mp3');
  const META2 = { ...META, title: '新标题', lyrics: { lrc: '[00:02.00]只改这一行', plain: '只改这一行' } };
  const w = await tags.writeTags(path.join(tmp, 'out_src.mp3'), out2, META2);
  const r = await tags.readTags(out2);
  ok(w.ok && r.tags.title === '新标题', '标题更新');
  ok(r.lyrics.length >= 2 && r.lyrics.every((l) => l.text.includes('只改这一行')), '旧歌词被完全替换', r.lyrics.map((l) => l.text).join('|'));
}

// ---------- 空歌词 / 清除封面 ----------
console.log('\n▶ 清除歌词与封面（FLAC）');
{
  const out3 = path.join(tmp, 'out_flac_nolyrics.flac');
  const w = await tags.writeTags(path.join(tmp, 'out_src.flac'), out3, { title: '纯音乐', cover: '' });
  const r = await tags.readTags(out3);
  ok(w.ok && r.lyrics.length === 0 && !r.cover && r.tags.title === '纯音乐', '歌词/封面已清除', JSON.stringify({ l: r.lyrics.length, c: !!r.cover }));
}

// ---------- 外部格式解码：KRC / QRC / GB18030 ----------
console.log('\n▶ 歌词文件解码（lyric-codec）');
{
  // 合成 KRC：krc1 + XOR + deflate
  const KEY = Buffer.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69]);
  const krcText = '[ti:测试]\n[1000,2000]<0,500,0>你<500,500,0>好<1000,1000,0>世界';
  const def = zlib.deflateSync(Buffer.from(krcText, 'utf8'));
  const enc = Buffer.alloc(def.length);
  for (let i = 0; i < def.length; i++) enc[i] = def[i] ^ KEY[i % 16];
  const krc = codec.decodeLyricBytes(Buffer.concat([Buffer.from('krc1', 'latin1'), enc]));
  ok(krc.text === krcText && krc.formatHint === 'krc', 'KRC 解密（krc1 + XOR + inflate）');

  const qrcXml = '<?xml version="1.0" encoding="utf-8"?><QrcInfos><lyricInfo><lyric><![CDATA[[1000,2000]你(0,500)好(500,500)]]></lyric></lyricInfo></QrcInfos>';
  const qrc = codec.decodeLyricBytes(Buffer.from(qrcXml, 'utf8'));
  ok(qrc.text === '[1000,2000]你(0,500)好(500,500)' && qrc.formatHint === 'qrc', 'QRC 明文 XML 提取');

  const bom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('[00:01.00]你好', 'utf16le')]);
  const u16 = codec.decodeLyricBytes(bom);
  ok(u16.text === '[00:01.00]你好', 'UTF-16LE BOM 解码');

  // GB18030：'你好' 的 GBK 字节 C4 E3 BA C3
  const gbk = Buffer.concat([Buffer.from('[00:01.00]', 'latin1'), Buffer.from([0xc4, 0xe3, 0xba, 0xc3])]);
  const g = codec.decodeLyricBytes(gbk);
  ok(g.text === '[00:01.00]你好' && g.encoding === 'gb18030', 'GB18030 回退解码', g.text + '/' + g.encoding);

  let threw = false;
  try { codec.decodeLyricBytes(Buffer.from(Buffer.from('A'.repeat(200) + 'QUJDREVGR0g=', 'base64').toString('base64'), 'utf8')); } catch { threw = true; }
  void threw;
}

console.log(`\n========== 结果：${pass} 通过 / ${fail} 失败 ==========`);
process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });