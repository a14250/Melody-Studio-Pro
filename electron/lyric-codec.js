'use strict';
/**
 * 歌词文件解码器：
 *  - KRC（酷狗）：前 4 字节 "krc1" + 16 字节循环 XOR + zlib inflate → UTF-8 文本
 *  - QRC（QQ 音乐）：明文 XML（<QrcInfos><lyric><![CDATA[...]]>）直接提取；
 *    加密版（Tri-DES）给出明确提示，引导用户转成 LRC/YRC 再导入
 *  - 明文文本：自动按 UTF-8 / UTF-16LE / GB18030 解码（处理带 BOM 的歌词文件）
 */
const zlib = require('zlib');

const KRC_KEY = Buffer.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69]);

function decodeKrc(buf) {
  if (buf.length < 8) throw new Error('KRC 文件过短');
  const head = buf.slice(0, 4).toString('latin1');
  if (head !== 'krc1') throw new Error('不是加密的 KRC 文件（缺少 krc1 文件头）');
  const enc = buf.slice(4);
  const xored = Buffer.alloc(enc.length);
  for (let i = 0; i < enc.length; i++) xored[i] = enc[i] ^ KRC_KEY[i % 16];
  let text;
  try {
    text = zlib.inflateSync(xored).toString('utf8');
  } catch (e) {
    // 极少数 KRC 在 zlib 流后附带 4 字节校验
    text = zlib.inflateSync(xored.slice(0, -4)).toString('utf8');
  }
  return text.replace(/^\uFEFF/, '');
}

function decodeQrc(buf) {
  const s = buf.toString('utf8');
  const m = /<lyric>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/lyric>/i.exec(s);
  if (m) return unescapeXml(m[1].trim());
  if (/^\s*\[/.test(s)) return s; // 已经是明文 QRC 文本
  throw new Error('这是 QQ 音乐加密的 QRC 文件（Tri-DES 密文），无法直接读取。请在 QQ 音乐里复制歌词，或用格式转换工具转成 LRC / YRC 后再导入。');
}

function unescapeXml(t) {
  return String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** 探测并解码任意歌词文件 Buffer → { text, encoding, formatHint } */
function decodeLyricBytes(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (!buf.length) throw new Error('空文件');
  // UTF-8 BOM
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.slice(3).toString('utf8'), encoding: 'utf-8', formatHint: '' };
  }
  // UTF-16 BOM
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.slice(2).toString('utf16le'), encoding: 'utf-16le', formatHint: '' };
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const b = Buffer.from(buf.slice(2));
    for (let i = 0; i + 1 < b.length; i += 2) { const t = b[i]; b[i] = b[i + 1]; b[i + 1] = t; }
    return { text: b.toString('utf16le'), encoding: 'utf-16be', formatHint: '' };
  }
  const head4 = buf.slice(0, 4).toString('latin1');
  if (head4 === 'krc1') return { text: decodeKrc(buf), encoding: 'krc', formatHint: 'krc' };

  // XML / QRC 明文
  const headText = buf.slice(0, 4096).toString('utf8').replace(/^\uFEFF/, '');
  if (/<QrcInfos|<\?xml[\s\S]*<QrcInfos/i.test(headText)) return { text: decodeQrc(buf), encoding: 'utf-8', formatHint: 'qrc' };
  if (/^\s*<(\?xml|tt[\s>])/i.test(headText)) return { text: buf.toString('utf8'), encoding: 'utf-8', formatHint: 'xml' };

  // 看起来像 base64 的 QRC 密文（QQ 音乐导出的 .qrc 文件）
  const stripped = headText.trim();
  if (stripped.length > 40 && /^[A-Za-z0-9+/=\r\n]+$/.test(stripped)) {
    const guess = Buffer.from(stripped, 'base64');
    const g = guess.slice(0, 64).toString('latin1');
    if (g.includes('QrcInfos') || g.slice(0, 3) === '\x02\x00\x00' || g.includes('<?xml')) {
      try { return { text: decodeQrc(guess), encoding: 'qrc-base64', formatHint: 'qrc' }; } catch (e) { /* 继续当普通文本 */ }
    }
    // 加密 QRC 的特征：base64 解码后前两字节为 0x02 0x00 且非文本
    if (guess.length > 8 && guess[0] <= 0x08 && guess[1] === 0x00 && headText.length > 100) {
      throw new Error('这是 QQ 音乐加密的 QRC 文件，暂不支持解密。请在 QQ 音乐里复制明文歌词，或转成 LRC / YRC 后再导入。');
    }
  }

  // 严格 UTF-8 校验，否则回退 GB18030（中文 Windows 下的老歌词文件常见）
  let utf8;
  try {
    utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      utf8 = new TextDecoder('gb18030').decode(buf);
      return { text: utf8, encoding: 'gb18030', formatHint: '' };
    } catch {
      utf8 = buf.toString('utf8');
    }
  }
  return { text: utf8, encoding: 'utf-8', formatHint: '' };
}

module.exports = { decodeLyricBytes, decodeKrc, decodeQrc };