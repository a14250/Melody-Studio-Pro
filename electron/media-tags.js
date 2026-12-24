'use strict';
/**
 * Melody Studio Pro — 多格式媒体标签 & 内嵌歌词引擎（零第三方依赖）
 * ---------------------------------------------------------------------------
 * 读取（歌曲信息 + 所有可能携带歌词的字段，逐一列出供用户选择编辑）：
 *   MP3        ID3v2.2/2.3/2.4：TIT2/TPE1/TALB/TDRC/TCON/TRCK/COMM/APIC
 *              歌词帧：USLT/ULT、SYLT/SLT（毫秒 / MPEG 帧）、TXXX:LYRICS / UNSYNCEDLYRICS / SYNCEDLYRICS / LYRIC*
 *              APEv2（Lyrics 字段，位于文件尾部）
 *   FLAC       Vorbis Comment：LYRICS / UNSYNCEDLYRICS / SYNCEDLYRICS / LYRICS-xxx + PICTURE
 *   OGG/Opus   Vorbis Comment（\x03vorbis / OpusTags）：同上
 *   M4A/MP4    ilst：©nam ©ART ©alb ©day ©gen ©cmt ©wrt ©lyr covr（©lyr 可为纯文本 / LRC / TTML 逐字歌词）
 *   WAV        LIST/INFO + id3 chunk（ID3v2，含 USLT/SYLT/TXXX）
 *   AIFF       ID3 chunk
 *   APE/WV     APEv2（Lyrics / Title / …）
 * 写入：
 *   MP3 → ID3v2.4 UTF-8：USLT(LRC) + SYLT(逐句毫秒) + TXXX:LYRICS(LRC) + APIC + 文本帧
 *   FLAC → Vorbis Comment：LYRICS(LRC) + UNSYNCEDLYRICS(纯文本) + PICTURE
 *   OGG/Opus → 重写 comment 包 → 重分页 + 后续页序号重编 + Ogg CRC 重算
 *   M4A → 重建 moov/udta/meta/ilst，修正 stco/co64 块偏移
 *   WAV → 追加 id3 chunk 并修正 RIFF 长度
 * ---------------------------------------------------------------------------
 * 统一返回的歌词条目（lyric entry）：
 *   { id, field, format, label, text, synced, wordLevel, language?, description? }
 * ---------------------------------------------------------------------------
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

/* ============================================================================
 * 通用字节工具
 * ========================================================================== */
const syncsafe = (buf, off) =>
  ((buf[off] & 0x7f) << 21) | ((buf[off + 1] & 0x7f) << 14) | ((buf[off + 2] & 0x7f) << 7) | (buf[off + 3] & 0x7f);

function toSyncsafe(n) {
  return Buffer.from([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f]);
}

function swap16(buf) {
  const len = buf.length - (buf.length % 2);
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i += 2) { out[i] = buf[i + 1]; out[i + 1] = buf[i]; }
  return out;
}

function decodeUtf16(buf) {
  let b = buf;
  if (b.length >= 2) {
    if (b[0] === 0xff && b[1] === 0xfe) b = b.slice(2);
    else if (b[0] === 0xfe && b[1] === 0xff) b = swap16(b.slice(2));
    else b = swap16(b);
  }
  return b.toString('utf16le');
}

/** 按 ID3 编码字节解码（不截断） */
function decodeBody(body, enc) {
  if (!body || !body.length) return '';
  if (enc === 0) return body.toString('latin1');
  if (enc === 1) return decodeUtf16(body);
  if (enc === 2) return swap16(body).toString('utf16le');
  return body.toString('utf8');
}

/** 解码并去掉 NUL 之后的内容与首尾空白 */
function decodeText(body, enc) {
  const s = decodeBody(body, enc);
  const idx = s.indexOf('\u0000');
  return (idx >= 0 ? s.slice(0, idx) : s).replace(/\uFFFD+$/g, '').trim();
}

/** 多值文本（ID3v2.4 用 NUL 分隔多个值） */
function decodeMulti(body, enc) {
  const parts = [];
  if (enc === 0 || enc === 3) {
    for (const p of body.toString(enc === 3 ? 'utf8' : 'latin1').split('\u0000')) if (p.trim()) parts.push(p.trim());
  } else {
    // UTF-16：按 2 字节对齐的 00 00 拆分
    let start = 0;
    for (let i = 0; i + 1 < body.length; i += 2) {
      if (body[i] === 0 && body[i + 1] === 0) {
        const s = decodeBody(body.slice(start, i), enc).trim();
        if (s) parts.push(s);
        start = i + 2;
      }
    }
    if (start < body.length) {
      const s = decodeBody(body.slice(start), enc).trim();
      if (s) parts.push(s);
    }
  }
  return parts.length ? parts.join(' / ') : decodeText(body, enc);
}

/** 读取以终止符结尾的字符串（enc 0/3 单字节 00，enc 1/2 双字节 00 00）→ [字符串, 剩余 Buffer] */
function splitTerminated(body, enc) {
  if (!body.length) return ['', Buffer.alloc(0)];
  if (enc === 0 || enc === 3) {
    const idx = body.indexOf(0);
    if (idx < 0) return [decodeBody(body, enc), Buffer.alloc(0)];
    return [decodeBody(body.slice(0, idx), enc), body.slice(idx + 1)];
  }
  for (let i = 0; i + 1 < body.length; i += 2) {
    if (body[i] === 0 && body[i + 1] === 0) return [decodeBody(body.slice(0, i), enc), body.slice(i + 2)];
  }
  return [decodeBody(body, enc), Buffer.alloc(0)];
}

function dataUrlFromImage(buf, mime) {
  return `data:${mime || 'image/jpeg'};base64,${buf.toString('base64')}`;
}

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const m = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl);
  if (!m) return null;
  return { mime: m[1], data: Buffer.from(m[2], 'base64') };
}

function imageSize(buf) {
  try {
    if (buf.length > 24 && buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.length > 10 && buf[0] === 0xff && buf[1] === 0xd8) {
      let p = 2;
      while (p < buf.length - 9) {
        if (buf[p] !== 0xff) { p++; continue; }
        const marker = buf[p + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc, 0xc2].includes(marker)) {
          return { height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7) };
        }
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { p += 2; continue; }
        p += 2 + buf.readUInt16BE(p + 2);
      }
    }
    if (buf.length > 10 && buf.slice(0, 4).toString('latin1') === 'GIF8') {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
  } catch {}
  return { width: 0, height: 0 };
}

function mimeFromName(name) {
  const ext = path.extname(name || '').toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

/* ============================================================================
 * 歌词文本分类（synced / wordLevel）
 * ========================================================================== */
const LRC_LINE_RE = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/;
const LRC_WORD_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/;
const YRC_WORD_RE = /\(\d+,\d+(?:,\d+)?\)/;
const KRC_WORD_RE = /<\d+,\d+(?:,\d+)?>/;

function classifyLyricText(text) {
  if (!text) return { synced: false, wordLevel: false };
  const t = String(text);
  if (/^\s*<\?xml|^\s*<tt[\s>]/i.test(t) && /<tt[\s>]/i.test(t)) return { synced: true, wordLevel: /<span[\s>]/i.test(t) };
  if (LRC_LINE_RE.test(t)) return { synced: true, wordLevel: LRC_WORD_RE.test(t) || /<\d{1,3}:\d{1,2}[.:]\d{2,3}>/.test(t) };
  if (/^\[\d+,\d+\]/m.test(t)) return { synced: true, wordLevel: YRC_WORD_RE.test(t) || KRC_WORD_RE.test(t) };
  return { synced: false, wordLevel: false };
}

/* ============================================================================
 * ID3v2 解析（v2.2 / v2.3 / v2.4，含 USLT / SYLT / TXXX / COMM / APIC）
 * ========================================================================== */
const ID3_MAP = {
  TT2: 'TIT2', TP1: 'TPE1', TAL: 'TALB', TYE: 'TDRC', TCO: 'TCON', TRK: 'TRCK',
  COM: 'COMM', ULT: 'USLT', SLT: 'SYLT', TXX: 'TXXX', PIC: 'APIC', TP2: 'TPE2', TCM: 'TCOM'
};

function deUnsync(buf) {
  const out = [];
  for (let i = 0; i < buf.length; i++) {
    out.push(buf[i]);
    if (buf[i] === 0xff && buf[i + 1] === 0x00) i++;
  }
  return Buffer.from(out);
}

/** 遍历 ID3v2 帧 → [{id, data}]（已处理 flags / 分组 / 帧级 unsync） */
function readId3Frames(buf, startOffset) {
  const frames = [];
  const major = buf[startOffset + 3];
  const flags = buf[startOffset + 5];
  const size = syncsafe(buf, startOffset + 6);
  const bodyStart = startOffset + 10;
  const bodyEnd = Math.min(buf.length, bodyStart + size);
  let body = buf.slice(bodyStart, bodyEnd);
  if (flags & 0x80) body = deUnsync(body);
  let p = 0;
  // 扩展头
  if (flags & 0x40 && body.length >= 6) {
    if (major === 4) p += syncsafe(body, 0);
    else p += 4 + body.readUInt32BE(0);
  }
  while (p + 6 <= body.length) {
    if (body[p] === 0) break;
    let id, fsize, hdrLen, fmt = 0;
    if (major === 2) {
      id = body.toString('latin1', p, p + 3);
      if (!/^[A-Z0-9]{3}$/.test(id)) break;
      fsize = (body[p + 3] << 16) | (body[p + 4] << 8) | body[p + 5];
      hdrLen = 6;
    } else {
      id = body.toString('latin1', p, p + 4);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      fsize = major >= 4 ? syncsafe(body, p + 4) : body.readUInt32BE(p + 4);
      fmt = body[p + 9];
      hdrLen = 10;
    }
    if (fsize <= 0 || p + hdrLen + fsize > body.length + 1) break;
    let data = body.slice(p + hdrLen, Math.min(body.length, p + hdrLen + fsize));
    p += hdrLen + fsize;
    if (major === 2) id = ID3_MAP[id] || id;
    if (major === 3) {
      if (fmt & 0xc0) continue;            // 压缩 / 加密帧不支持
      if (fmt & 0x20) data = data.slice(1); // 分组标识
    } else if (major >= 4) {
      if (fmt & 0x0c) continue;            // 压缩 / 加密
      let off = 0;
      if (fmt & 0x40) off += 1;
      if (fmt & 0x01) off += 4;            // data length indicator
      if (off) data = data.slice(off);
      if (fmt & 0x02) data = deUnsync(data);
    }
    frames.push({ id, data });
  }
  return { major, frames, end: bodyStart + size + (flags & 0x10 ? 10 : 0) };
}

function parseSyltFrame(data) {
  if (data.length < 6) return null;
  const enc = data[0];
  const language = data.slice(1, 4).toString('latin1');
  const tsFormat = data[4];      // 1 = MPEG frames, 2 = milliseconds
  const contentType = data[5];   // 1 = lyrics
  const [desc, rest] = splitTerminated(data.slice(6), enc);
  const entries = [];
  let p = 0;
  const b = rest;
  while (p < b.length) {
    let end = -1;
    if (enc === 0 || enc === 3) end = b.indexOf(0, p);
    else {
      for (let i = p; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) { end = i; break; }
    }
    if (end < 0) break;
    const text = decodeBody(b.slice(p, end), enc).replace(/\u0000/g, '').trim();
    const timePos = (enc === 0 || enc === 3) ? end + 1 : end + 2;
    if (timePos + 4 > b.length) break;
    const raw = b.readUInt32BE(timePos);
    entries.push({ text, raw });
    p = timePos + 4;
  }
  return { enc, language, tsFormat, contentType, description: desc, entries };
}

/** 把 SYLT 条目转成 LRC 文本（渲染层统一按 LRC 解析） */
function syltToLrc(sylt) {
  if (!sylt || !sylt.entries.length) return '';
  // MPEG 帧 → 毫秒的近似换算（44.1kHz / 1152 samples ≈ 26.122ms）
  const toMs = (raw) => sylt.tsFormat === 1 ? Math.round(raw * 26.122) : raw;
  const fmt = (ms) => {
    ms = Math.max(0, ms);
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    const cs = Math.floor((ms % 1000) / 10);
    return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
  };
  return sylt.entries.map((e) => fmt(toMs(e.raw)) + e.text).join('\n');
}

const TXT_KEYS = { TIT2: 'title', TPE1: 'artist', TALB: 'album', TDRC: 'year', TYER: 'year', TCON: 'genre', TRCK: 'track', TPE2: 'albumArtist', TCOM: 'composer' };

/**
 * 解析一个 ID3v2 标签（buf 中 offset 处）→ 结构化结果
 */
function parseID3Full(buf, startOffset = 0) {
  const out = {
    version: 0, frames: {}, lyrics: [], cover: null, comment: '', end: startOffset, title: '', artist: '', album: '',
    year: '', genre: '', track: '', albumArtist: '', composer: ''
  };
  if (buf.length < startOffset + 10) return out;
  if (buf.toString('latin1', startOffset, startOffset + 3) !== 'ID3') return out;
  const { major, frames, end } = readId3Frames(buf, startOffset);
  out.version = major;
  out.end = end;
  let usltCount = 0, txxxCount = 0, syltCount = 0;

  for (const f of frames) {
    const { id, data } = f;
    if (!data || !data.length) continue;
    if (TXT_KEYS[id]) {
      const enc = data[0];
      const v = decodeMulti(data.slice(1), enc);
      if (v) out[TXT_KEYS[id]] = v;
      continue;
    }
    switch (id) {
      case 'USLT': {
        const enc = data[0];
        const language = data.slice(1, 4).toString('latin1');
        const [desc, rest] = splitTerminated(data.slice(4), enc);
        const text = decodeBody(rest, enc).replace(/\u0000+$/g, '').trim();
        usltCount++;
        if (text) {
          const cls = classifyLyricText(text);
          out.lyrics.push({
            id: `USLT:${language}:${usltCount}`,
            field: 'USLT', format: 'id3-uslt',
            label: `ID3 USLT · ${language || 'und'}${desc ? ' · ' + desc : ''}`,
            language: language || 'und', description: desc || '',
            text, ...cls
          });
        }
        break;
      }
      case 'TXXX': {
        const enc = data[0];
        const [desc, rest] = splitTerminated(data.slice(1), enc);
        const value = decodeBody(rest, enc).replace(/\u0000+$/g, '').trim();
        txxxCount++;
        if (value && /LYRIC/i.test(desc || '')) {
          const cls = classifyLyricText(value);
          out.lyrics.push({
            id: `TXXX:${(desc || '').toUpperCase()}:${txxxCount}`,
            field: `TXXX:${desc}`, format: 'id3-txxx',
            label: `ID3 TXXX:${desc}`, description: desc || '',
            text: value, ...cls
          });
        }
        break;
      }
      case 'SYLT':
      case 'SLT': {
        const sylt = parseSyltFrame(data);
        syltCount++;
        if (sylt && sylt.entries.length) {
          const text = syltToLrc(sylt);
          out.lyrics.push({
            id: `SYLT:${sylt.language}:${syltCount}`,
            field: 'SYLT', format: 'id3-sylt',
            label: `ID3 SYLT · ${sylt.language || 'und'} · ${sylt.tsFormat === 2 ? '毫秒' : 'MPEG 帧'} · ${sylt.entries.length} 条`,
            language: sylt.language, description: sylt.description || '',
            text, synced: true, wordLevel: false,
            sylt: { tsFormat: sylt.tsFormat, entries: sylt.entries }
          });
        }
        break;
      }
      case 'COMM': {
        const enc = data[0];
        const language = data.slice(1, 4).toString('latin1');
        const [desc, rest] = splitTerminated(data.slice(4), enc);
        const text = decodeBody(rest, enc).replace(/\u0000+$/g, '').trim();
        if (!out.comment && !/^iTun/i.test(desc || '') && !/^Songs-?DB/i.test(desc || '')) out.comment = text;
        // 少数工具把歌词塞进 COMM（描述含 LYRIC）
        if (text && /LYRIC/i.test(desc || '') && text.length > 20) {
          const cls = classifyLyricText(text);
          out.lyrics.push({
            id: `COMM:${language}:${desc}`, field: `COMM:${desc}`, format: 'id3-comm',
            label: `ID3 COMM:${desc}`, text, ...cls
          });
        }
        break;
      }
      case 'APIC': {
        const enc = data[0];
        let rest = data.slice(1);
        let mime = '';
        const slash = rest.indexOf(0x2f); // 老式 (image/jpg) 直接 null 结束
        const zero = rest.indexOf(0);
        if (zero >= 0 && rest[0] !== 0x2f && rest[0] !== 0x69) {
          // 标准：MIME 以 \0 结尾
        }
        if (zero >= 0) { mime = rest.slice(0, zero).toString('latin1'); rest = rest.slice(zero + 1); }
        const picType = rest[0];
        const [, img] = splitTerminated(rest.slice(1), enc);
        if (img && img.length > 32 && (!out.cover || picType === 3)) {
          out.cover = { dataUrl: dataUrlFromImage(img, mime || 'image/jpeg'), mime: mime || 'image/jpeg', type: picType };
        }
        void slash;
        break;
      }
      default: break;
    }
  }
  void txxxCount;
  return out;
}

/** 兼容旧版接口：返回简化 tag 对象 */
function parseID3(buf, startOffset = 0) {
  const full = parseID3Full(buf, startOffset);
  return {
    frames: { title: full.title, artist: full.artist, album: full.album, year: full.year, genre: full.genre },
    lyrics: (full.lyrics.find((l) => l.format === 'id3-uslt') || full.lyrics[0] || {}).text || '',
    comment: full.comment, cover: full.cover, version: full.version, end: full.end, all: full
  };
}

/* ============================================================================
 * ID3v2.4 写出（文本帧 + COMM + USLT + SYLT + TXXX:LYRICS + APIC）
 * ========================================================================== */
function frame(id, body) {
  const head = Buffer.alloc(10);
  head.write(id, 0, 4, 'latin1');
  toSyncsafe(body.length).copy(head, 4);
  head.writeUInt16BE(0, 8);
  return Buffer.concat([head, body]);
}

function textFrame(id, text) {
  return frame(id, Buffer.concat([Buffer.from([3]), Buffer.from(String(text), 'utf8')]));
}

function utf8Term(s) {
  return Buffer.concat([Buffer.from(String(s || ''), 'utf8'), Buffer.from([0])]);
}

/**
 * meta: { title, artist, album, year, genre, track, comment, cover(dataUrl),
 *         lyrics: { lrc, plain, sylt:[{text,time}], writeTxxx } | string }
 */
function buildID3(meta = {}) {
  const frames = [];
  // 保留源文件里未被本工具重建的其它 ID3 帧（TPOS/TSRC/TBPM/TKEY/自定义 TXXX 等）
  if (Array.isArray(meta.extraFrames)) {
    for (const ef of meta.extraFrames) {
      if (ef && ef.id && Buffer.isBuffer(ef.data)) frames.push(frame(ef.id, ef.data));
    }
  }
  const t = (id, v) => { if (v !== undefined && v !== null && String(v) !== '') frames.push(textFrame(id, v)); };
  t('TIT2', meta.title);
  t('TPE1', meta.artist);
  t('TALB', meta.album);
  t('TDRC', meta.year);
  t('TCON', meta.genre);
  t('TRCK', meta.track);
  t('TPE2', meta.albumArtist);
  t('TCOM', meta.composer);
  if (meta.comment) {
    frames.push(frame('COMM', Buffer.concat([Buffer.from([3]), Buffer.from('und', 'latin1'), utf8Term(''), utf8Term(meta.comment)])));
  }
  const L = normalizeLyrics(meta);
  if (L && L.lrc) {
    // USLT：标准内嵌歌词（内容可直接为 LRC 文本，兼容主流播放器）
    frames.push(frame('USLT', Buffer.concat([Buffer.from([3]), Buffer.from('und', 'latin1'), utf8Term(''), Buffer.from(L.lrc, 'utf8')])));
    // SYLT：毫秒时间戳的同步歌词帧
    const sylt = (L.sylt && L.sylt.length) ? L.sylt : linesFromLrc(L.lrc);
    if (sylt.length) {
      const parts = [Buffer.from([3]), Buffer.from('und', 'latin1'), Buffer.from([0x02, 0x01]), utf8Term('')];
      for (const e of sylt) {
        const txt = Buffer.from(String(e.text || ''), 'utf8');
        const tm = Buffer.alloc(4);
        tm.writeUInt32BE(Math.max(0, Math.round(Number(e.time) || 0)) >>> 0, 0);
        parts.push(txt, Buffer.from([0]), tm);
      }
      frames.push(frame('SYLT', Buffer.concat(parts)));
    }
    // TXXX:LYRICS（部分中文播放器/标签工具使用）
    if (L.writeTxxx !== false) {
      frames.push(frame('TXXX', Buffer.concat([Buffer.from([3]), utf8Term('LYRICS'), Buffer.from(L.lrc, 'utf8')])));
    }
  }
  if (meta.cover) {
    const pic = parseDataUrl(meta.cover);
    if (pic) {
      frames.push(frame('APIC', Buffer.concat([
        Buffer.from([3]), Buffer.from(pic.mime, 'latin1'), Buffer.from([0, 3]), utf8Term(''), pic.data
      ])));
    }
  }
  const body = Buffer.concat(frames);
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 'latin1');
  header[3] = 4; header[4] = 0; header[5] = 0;
  toSyncsafe(body.length).copy(header, 6);
  return Buffer.concat([header, body]);
}

function stripId3v2(buf) {
  let start = 0;
  while (buf.length - start > 10 && buf.toString('latin1', start, start + 3) === 'ID3') {
    const flags = buf[start + 5];
    const size = syncsafe(buf, start + 6);
    start += 10 + size + (flags & 0x10 ? 10 : 0);
  }
  let end = buf.length;
  if (end - start >= 128 && buf.toString('latin1', end - 128, end - 125) === 'TAG') end -= 128;
  return buf.slice(start, end);
}

/* ============================================================================
 * 歌词归一化 & LRC 行提取
 * ========================================================================== */
function stripLrcText(text) {
  return String(text || '').replace(/^\[(ti|ar|al|by|offset|re|ve|length|au|tt)[^\]]*\]\s*$/gim, '').replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '').replace(/<\d{1,3}:\d{1,2}[.:]\d{1,3}>/g, '').trim();
}

function linesFromLrc(lrc) {
  const out = [];
  const seen = new Set();
  for (const raw of String(lrc || '').split(/\r?\n/)) {
    const stamps = [];
    let m;
    const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    while ((m = re.exec(raw))) {
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
      stamps.push(parseInt(m[1], 10) * 60000 + parseInt(m[2], 10) * 1000 + (m[3] && m[3].length <= 2 ? frac * 10 : frac));
    }
    if (!stamps.length) continue;
    const text = raw.replace(re, '').replace(/<\d{1,3}:\d{1,2}[.:]\d{1,3}>/g, '').trim();
    const key = stamps[0] + '|' + text;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text, time: stamps[0] });
  }
  return out.sort((a, b) => a.time - b.time);
}

function normalizeLyrics(meta) {
  let l = meta && meta.lyrics;
  if (!l) {
    if (meta && meta.plainLyrics) l = { plain: meta.plainLyrics };
    else return null;
  }
  if (typeof l === 'string') l = { lrc: l };
  const lrc = l.lrc || l.synced || (l.text && LRC_LINE_RE.test(l.text) ? l.text : '');
  let plain = l.plain || l.plainLyrics || '';
  if (!plain && lrc) plain = stripLrcText(lrc);
  let sylt = Array.isArray(l.sylt) && l.sylt.length ? l.sylt : (lrc ? linesFromLrc(lrc) : []);
  sylt = sylt.filter((e) => e && e.text != null && isFinite(Number(e.time))).map((e) => ({ text: String(e.text), time: Math.max(0, Math.round(Number(e.time))) }));
  if (!lrc && !plain && !sylt.length) return null;
  return { lrc: lrc || '', plain: plain || '', sylt, writeTxxx: l.writeTxxx !== false };
}

/* ============================================================================
 * 读取：MP3
 * ========================================================================== */
function lyricsFromId3(full) {
  return full.lyrics || [];
}

async function readMp3(file) {
  const buf = await fsp.readFile(file);
  const full = parseID3Full(buf, 0);
  const lyrics = lyricsFromId3(full).slice();

  // 文件尾部的 APEv2（部分 MP3 同时带 APE 标签的歌词）
  const ape = readApe(buf);
  if (ape) {
    const ap = apeFromItems(ape.items, 'apev2');
    for (const l of ap.lyrics) lyrics.push(l);
  }
  return packResult('mp3', full, lyrics, true);
}

function packResult(format, full, lyrics, writable) {
  // 每个字段各保留一条（USLT / TXXX:LYRICS / SYLT 允许文本相同，便于用户看到全部来源）
  const seen = new Set();
  const list = [];
  for (const l of lyrics) {
    if (!l || !l.text) continue;
    if (l.id) { if (seen.has(l.id)) continue; seen.add(l.id); }
    list.push(l);
  }
  const tags = {
    title: full.title || '', artist: full.artist || '', album: full.album || '', year: full.year || '',
    genre: full.genre || '', track: full.track || '', albumArtist: full.albumArtist || '', composer: full.composer || '',
    comment: full.comment || '', lyrics: list.length ? list[0].text : ''
  };
  return {
    ok: true, format, tags, cover: full.cover || null,
    lyrics: list, lyricCount: list.length, hasLyrics: list.length > 0, writable,
    id3Version: full.version || 0
  };
}

async function writeMp3(src, dest, meta) {
  const buf = await fsp.readFile(src);
  const audio = stripId3v2(buf);
  const old = readId3Frames(buf, 0).frames || [];
  const managed = new Set(['TIT2', 'TPE1', 'TALB', 'TDRC', 'TYER', 'TDAT', 'TCON', 'TRCK', 'TPE2', 'TCOM', 'COMM', 'USLT', 'SYLT', 'SLT', 'APIC']);
  const extraFrames = [];
  for (const f of old) {
    if (!f || !f.id || !Buffer.isBuffer(f.data) || managed.has(f.id)) continue;
    if (f.id === 'TXXX') {
      let desc = '';
      try { desc = splitTerminated(f.data.slice(1), f.data[0])[0] || ''; } catch {}
      if (/LYRIC/i.test(desc)) continue; // 歌词由本次写入统一重建
    }
    extraFrames.push(f);
  }
  const tag = buildID3({ ...meta, extraFrames });
  await fsp.writeFile(dest, Buffer.concat([tag, audio]));
  return { ok: true, format: 'mp3', path: dest };
}

/* ============================================================================
 * Vorbis Comment（FLAC / Ogg Vorbis / Opus 共用）
 * ========================================================================== */
function parseVorbisComment(data, start = 0) {
  const out = { vendor: '', list: [] };
  try {
    let p = start;
    const vlen = data.readUInt32LE(p); p += 4;
    out.vendor = data.slice(p, p + vlen).toString('utf8'); p += vlen;
    const count = data.readUInt32LE(p); p += 4;
    for (let i = 0; i < count; i++) {
      const len = data.readUInt32LE(p); p += 4;
      const kv = data.slice(p, p + len).toString('utf8'); p += len;
      const eq = kv.indexOf('=');
      if (eq > 0) out.list.push({ key: kv.slice(0, eq), value: kv.slice(eq + 1) });
    }
  } catch {}
  return out;
}

function buildVorbisComment(vendor, list) {
  const parts = [];
  const vb = Buffer.from(vendor || 'Melody Studio Pro', 'utf8');
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0, 0); return b; };
  parts.push(u32(vb.length), vb, u32(list.length));
  for (const { key, value } of list) {
    const kv = Buffer.from(`${key}=${value}`, 'utf8');
    parts.push(u32(kv.length), kv);
  }
  return Buffer.concat(parts);
}

const LYRIC_KEY_RE = /^(LYRICS?|UNSYNCEDLYRICS|SYNCEDLYRICS|SYNCLYRICS|LYRICS-[A-Z0-9_-]+|UNSYNCED LYRICS)$/i;

function vorbisEntriesToResult(vc, extraLabel) {
  const get = (k) => { const e = vc.list.find((x) => x.key.toUpperCase() === k); return e ? e.value : ''; };
  const full = {
    title: get('TITLE'), artist: get('ARTIST'), album: get('ALBUM'),
    year: get('DATE') || get('YEAR'), genre: get('GENRE'), track: get('TRACKNUMBER'),
    albumArtist: get('ALBUMARTIST'), composer: get('COMPOSER'), comment: get('COMMENT') || get('DESCRIPTION') || '',
    cover: null
  };
  // Ogg Vorbis / Opus 的封面：METADATA_BLOCK_PICTURE（base64 的 FLAC PICTURE 结构）
  const picEntry = vc.list.find((x) => x.key.toUpperCase() === 'METADATA_BLOCK_PICTURE');
  if (picEntry) {
    try {
      const c = parsePictureData(Buffer.from(picEntry.value, 'base64'));
      if (c) full.cover = c;
    } catch {}
  }
  const lyrics = [];
  const seen = new Set();
  vc.list.forEach((e, i) => {
    if (!LYRIC_KEY_RE.test(e.key)) return;
    if (!e.value || !e.value.trim()) return;
    const k = e.key.toUpperCase();
    const key = k + '|' + e.value.trim();
    if (seen.has(key)) return;
    seen.add(key);
    const cls = classifyLyricText(e.value);
    let kind = 'vorbis-lyrics';
    if (/^UNSYNCED/.test(k)) kind = 'vorbis-unsynced';
    else if (/^SYNCED/.test(k)) kind = 'vorbis-synced';
    const isPlain = !cls.synced && k !== 'LYRICS';
    lyrics.push({
      id: `VC:${k}:${i}`, field: k, format: kind,
      label: `${extraLabel || 'Vorbis'} ${e.key}${cls.wordLevel ? ' · 逐字' : cls.synced ? ' · 时间轴' : ' · 纯文本'}`,
      text: e.value, synced: isPlain ? false : cls.synced, wordLevel: isPlain ? false : cls.wordLevel
    });
  });
  // 排序：同步 > 纯文本
  lyrics.sort((a, b) => Number(b.synced) - Number(a.synced));
  return { full, lyrics };
}

/** 解析 FLAC PICTURE 结构数据（也被 Ogg 的 METADATA_BLOCK_PICTURE base64 复用） */
function parsePictureData(data) {
  try {
    let p = 0;
    const type = data.readUInt32BE(p); p += 4;
    const mlen = data.readUInt32BE(p); p += 4;
    const mime = data.slice(p, p + mlen).toString('utf8'); p += mlen;
    const dlen = data.readUInt32BE(p); p += 4;
    p += dlen + 16;
    const dl = data.readUInt32BE(p); p += 4;
    const img = data.slice(p, p + dl);
    if (!img.length) return null;
    return { dataUrl: dataUrlFromImage(img, mime || 'image/jpeg'), mime: mime || 'image/jpeg', type };
  } catch { return null; }
}

function readFlacPictureBlocks(parsed) {
  let cover = null;
  for (const pic of parsed.blocks.filter((b) => b.type === 6)) {
    const c = parsePictureData(pic.data);
    if (c && (c.type === 3 || (!cover && c.type !== 4))) cover = c;
  }
  return cover;
}

function buildPicture(dataUrl) {
  const pic = parseDataUrl(dataUrl);
  if (!pic) return null;
  const { width, height } = imageSize(pic.data);
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; };
  const mime = Buffer.from(pic.mime, 'utf8');
  return Buffer.concat([
    u32(3), u32(mime.length), mime, u32(0), u32(width), u32(height), u32(24), u32(0), u32(pic.data.length), pic.data
  ]);
}

/* ============================================================================
 * FLAC
 * ========================================================================== */
function parseFlacBlocks(buf) {
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'fLaC') return null;
  let p = 4;
  const blocks = [];
  while (p + 4 <= buf.length) {
    const h = buf[p];
    const last = !!(h & 0x80);
    const type = h & 0x7f;
    const len = (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3];
    if (p + 4 + len > buf.length) return null;
    blocks.push({ type, last, data: buf.slice(p + 4, p + 4 + len), len });
    p += 4 + len;
    if (last) break;
  }
  return { blocks, audio: buf.slice(p) };
}

async function readFlac(file) {
  const buf = await fsp.readFile(file);
  const parsed = parseFlacBlocks(buf);
  if (!parsed) return { ok: false, error: '不是有效的 FLAC 文件' };
  const vcBlock = parsed.blocks.find((b) => b.type === 4);
  const vc = vcBlock ? parseVorbisComment(vcBlock.data) : { vendor: '', list: [] };
  const { full, lyrics } = vorbisEntriesToResult(vc, 'FLAC');
  full.cover = readFlacPictureBlocks(parsed);
  return packResult('flac', full, lyrics, true);
}

/** 用新 Vorbis Comment 替换 FLAC 的元数据块，保留 STREAMINFO / SEEKTABLE / CUESHEET / PADDING 等 */
function rewriteFlac(buf, { commentList, coverDataUrl, coverMode }) {
  const parsed = parseFlacBlocks(buf);
  if (!parsed) throw new Error('不是有效的 FLAC 文件');
  const streaminfo = parsed.blocks.find((b) => b.type === 0);
  if (!streaminfo) throw new Error('FLAC 缺少 STREAMINFO');
  const oldVc = parsed.blocks.find((b) => b.type === 4);
  const vendor = oldVc ? parseVorbisComment(oldVc.data).vendor : 'Melody Studio Pro';
  const blocks = [{ type: 0, data: streaminfo.data }];
  for (const b of parsed.blocks) {
    if (b.type === 0 || b.type === 4) continue;
    if (b.type === 6 && coverMode === 'replace') continue;   // 稍后写入新封面
    if (b.type === 6 && coverMode === 'remove') continue;
    if (b.type === 1) continue; // PADDING 丢弃（必要时可重建）
    blocks.push({ type: b.type, data: b.data });
  }
  blocks.push({ type: 4, data: buildVorbisComment(vendor, commentList) });
  if (coverMode === 'replace' && coverDataUrl) {
    const pic = buildPicture(coverDataUrl);
    if (pic) blocks.push({ type: 6, data: pic });
  }
  const parts = [Buffer.from('fLaC', 'latin1')];
  blocks.forEach((b, i) => {
    const h = Buffer.alloc(4);
    h[0] = (i === blocks.length - 1 ? 0x80 : 0) | (b.type & 0x7f);
    h[1] = (b.data.length >> 16) & 0xff; h[2] = (b.data.length >> 8) & 0xff; h[3] = b.data.length & 0xff;
    parts.push(h, b.data);
  });
  parts.push(parsed.audio);
  return Buffer.concat(parts);
}

function mergedCommentList(vc, meta, L, opts = {}) {
  const managed = new Set(['TITLE', 'ARTIST', 'ALBUM', 'DATE', 'YEAR', 'GENRE', 'TRACKNUMBER', 'TRACKTOTAL', 'ALBUMARTIST', 'COMPOSER', 'COMMENT', 'DESCRIPTION']);
  const out = [];
  for (const e of vc.list) {
    const k = e.key.toUpperCase();
    if (managed.has(k) || LYRIC_KEY_RE.test(e.key)) continue;
    if (opts.ogg && k === 'METADATA_BLOCK_PICTURE') continue; // 由封面选项统一处理
    out.push({ key: e.key, value: e.value });
  }
  if (opts.ogg && typeof meta.cover === 'string' && meta.cover) {
    const pic = buildPicture(meta.cover);
    if (pic) out.push({ key: 'METADATA_BLOCK_PICTURE', value: pic.toString('base64') });
  }
  const set = (k, v) => { if (v !== undefined && v !== null && String(v) !== '') out.push({ key: k, value: String(v) }); };
  set('TITLE', meta.title); set('ARTIST', meta.artist); set('ALBUM', meta.album);
  set('DATE', meta.year); set('GENRE', meta.genre); set('TRACKNUMBER', meta.track);
  set('ALBUMARTIST', meta.albumArtist); set('COMPOSER', meta.composer); set('COMMENT', meta.comment);
  if (L) {
    if (L.lrc) out.push({ key: 'LYRICS', value: L.lrc });
    if (L.plain) out.push({ key: 'UNSYNCEDLYRICS', value: L.plain });
  }
  return out;
}

async function writeFlac(src, dest, meta) {
  const buf = await fsp.readFile(src);
  const parsed = parseFlacBlocks(buf);
  if (!parsed) throw new Error('不是有效的 FLAC 文件');
  const vcBlock = parsed.blocks.find((b) => b.type === 4);
  const vc = vcBlock ? parseVorbisComment(vcBlock.data) : { vendor: '', list: [] };
  const L = normalizeLyrics(meta);
  const list = mergedCommentList(vc, meta, L);
  const hasOldPic = parsed.blocks.some((b) => b.type === 6);
  let coverMode = 'keep', coverDataUrl = null;
  if (meta.cover === '' || meta.cover === null) coverMode = 'remove';
  else if (meta.cover) { coverMode = 'replace'; coverDataUrl = meta.cover; }
  else if (meta.cover === undefined && meta.removeCover) coverMode = 'remove';
  void hasOldPic;
  const out = rewriteFlac(buf, { commentList: list, coverDataUrl, coverMode });
  await fsp.writeFile(dest, out);
  return { ok: true, format: 'flac', path: dest };
}

/* ============================================================================
 * OGG（Vorbis / Opus）
 * ========================================================================== */
const OGG_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
    t[i] = r >>> 0;
  }
  return t;
})();

function oggCrc(buf) {
  let crc = 0;
  for (let i = 0; i < buf.length; i++) crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) & 0xff) ^ buf[i]]) >>> 0;
  return crc >>> 0;
}

function parseOggPages(buf) {
  const pages = [];
  let p = 0;
  while (p + 27 <= buf.length) {
    if (buf.toString('latin1', p, p + 4) !== 'OggS') break;
    const nseg = buf[p + 26];
    if (p + 27 + nseg > buf.length) break;
    const lacing = Array.from(buf.slice(p + 27, p + 27 + nseg));
    let dlen = 0;
    for (const l of lacing) dlen += l;
    if (p + 27 + nseg + dlen > buf.length) break;
    const data = buf.slice(p + 27 + nseg, p + 27 + nseg + dlen);
    pages.push({
      type: buf[p + 5], granule: buf.readBigUInt64LE(p + 6), serial: buf.readUInt32LE(p + 14),
      seq: buf.readUInt32LE(p + 18), lacing, data, raw: buf.slice(p, p + 27 + nseg + dlen)
    });
    p += 27 + nseg + dlen;
  }
  return { pages, rest: buf.slice(p) };
}

function buildOggPage({ type, granule, serial, seq, lacing, data }) {
  const head = Buffer.alloc(27 + lacing.length);
  head.write('OggS', 0, 'latin1');
  head[4] = 0; head[5] = type;
  head.writeBigUInt64LE(typeof granule === 'bigint' ? granule : BigInt(granule), 6);
  head.writeUInt32LE(serial >>> 0, 14);
  head.writeUInt32LE(seq >>> 0, 18);
  head.writeUInt32LE(0, 22);
  head[26] = lacing.length;
  for (let i = 0; i < lacing.length; i++) head[27 + i] = lacing[i];
  const page = Buffer.concat([head, data]);
  page.writeUInt32LE(oggCrc(page), 22);
  return page;
}

/** 把一个 packet 切成若干 Ogg 页（每页最多 255 个 lacing 段） */
function paginatePacket(packet, { serial, seqStart, granuleFinal = 0 }) {
  const lacing = [];
  let n = packet.length;
  while (n >= 255) { lacing.push(255); n -= 255; }
  lacing.push(n);
  const pages = [];
  let li = 0, off = 0, seq = seqStart;
  while (li < lacing.length) {
    const chunk = lacing.slice(li, li + 255);
    const isFirst = li === 0;
    const takes = chunk.reduce((a, b) => a + b, 0);
    const isLast = li + chunk.length >= lacing.length;
    pages.push(buildOggPage({
      type: isFirst ? 0 : 0x01,
      granule: isLast ? granuleFinal : 0xffffffffffffffffn,
      serial, seq: seq++, lacing: chunk, data: packet.slice(off, off + takes)
    }));
    off += takes; li += chunk.length;
  }
  return pages;
}

async function readOgg(file) {
  const buf = await fsp.readFile(file);
  const { pages } = parseOggPages(buf);
  if (pages.length < 2) return { ok: false, error: '不是有效的 Ogg 文件' };
  // 找 comment 包（第 2 个包）
  let pkt = Buffer.alloc(0);
  let codec = 'vorbis';
  let found = null;
  let isFirst = true;
  for (let pi = 1; pi < pages.length && pi < 12; pi++) {
    const pg = pages[pi];
    let off = 0;
    for (const l of pg.lacing) {
      pkt = Buffer.concat([pkt, pg.data.slice(off, off + l)]); off += l;
      if (l < 255) {
        found = pkt; break;
      }
    }
    if (found) break;
    void isFirst;
  }
  if (!found) return { ok: false, error: '未找到 Ogg 注释头' };
  let body = null;
  if (found.slice(0, 7).toString('latin1') === '\x03vorbis') { codec = 'vorbis'; body = found.slice(7); }
  else if (found.slice(0, 8).toString('latin1') === 'OpusTags') { codec = 'opus'; body = found.slice(8); }
  if (!body) return { ok: false, error: '不支持的 Ogg 编码（仅支持 Vorbis / Opus）' };
  const vc = parseVorbisComment(body, 0);
  const { full, lyrics } = vorbisEntriesToResult(vc, codec === 'opus' ? 'Opus' : 'Ogg Vorbis');
  const res = packResult(codec, full, lyrics, true);
  res.codec = codec;
  return res;
}

function rewriteOggComment(buf, list) {
  const { pages } = parseOggPages(buf);
  if (pages.length < 2) throw new Error('不是有效的 Ogg 文件');
  let pktChunks = [];
  let endPage = -1;
  let leftoverLacing = [];
  let leftoverData = null;
  let codec = null;
  for (let pi = 1; pi < pages.length; pi++) {
    const pg = pages[pi];
    let off = 0;
    for (let si = 0; si < pg.lacing.length; si++) {
      const l = pg.lacing[si];
      pktChunks.push(pg.data.slice(off, off + l)); off += l;
      if (l < 255) {
        endPage = pi;
        leftoverLacing = pg.lacing.slice(si + 1);
        leftoverData = pg.data.slice(off);
        break;
      }
    }
    if (endPage >= 0) break;
  }
  if (endPage < 0) throw new Error('未找到 Ogg 注释头');
  const oldPkt = Buffer.concat(pktChunks);
  if (oldPkt.slice(0, 7).toString('latin1') === '\x03vorbis') codec = 'vorbis';
  else if (oldPkt.slice(0, 8).toString('latin1') === 'OpusTags') codec = 'opus';
  else throw new Error('不支持的 Ogg 编码');

  const first = pages[0];
  let vendor = 'Melody Studio Pro';
  if (codec === 'vorbis') {
    const oldVc = parseVorbisComment(oldPkt, 7);
    if (oldVc.vendor) vendor = oldVc.vendor;
  } else {
    const oldVc = parseVorbisComment(oldPkt, 8);
    if (oldVc.vendor) vendor = oldVc.vendor;
  }
  const body = buildVorbisComment(vendor, list);
  const newPkt = codec === 'vorbis' ? Buffer.concat([Buffer.from('\x03vorbis', 'latin1'), body]) : Buffer.concat([Buffer.from('OpusTags', 'latin1'), body]);

  const serial = first.serial;
  let seq = 1;
  const out = [first.raw];
  const commentPages = paginatePacket(newPkt, { serial, seqStart: seq, granuleFinal: 0 });
  seq += commentPages.length;
  for (const cp of commentPages) out.push(cp);

  // 原 endPage 上属于后续包的剩余段：原样另起一页（保持 granule，延续标记视情况）
  if (leftoverLacing.length) {
    const LP = pages[endPage];
    out.push(buildOggPage({
      type: (leftoverData.length && LP.type & 0x01) ? 0x01 : 0x00,
      granule: LP.granule, serial, seq: seq++, lacing: leftoverLacing, data: leftoverData
    }));
  }
  // 后续页：仅重编序号 + 重算 CRC
  for (let pi = endPage + 1; pi < pages.length; pi++) {
    const pg = pages[pi];
    out.push(buildOggPage({
      type: pg.type, granule: pg.granule, serial: pg.serial, seq: seq++, lacing: pg.lacing, data: pg.data
    }));
  }
  return Buffer.concat(out);
}

async function writeOgg(src, dest, meta) {
  const buf = await fsp.readFile(src);
  const { pages } = parseOggPages(buf);
  let pktChunks = [];
  let found = null;
  for (let pi = 1; pi < pages.length && pi < 12 && !found; pi++) {
    const pg = pages[pi];
    let off = 0;
    for (const l of pg.lacing) {
      pktChunks.push(pg.data.slice(off, off + l)); off += l;
      if (l < 255) { found = Buffer.concat(pktChunks); break; }
    }
  }
  if (!found) throw new Error('未找到 Ogg 注释头');
  let bodyStart = -1, codec = '';
  if (found.slice(0, 7).toString('latin1') === '\x03vorbis') { bodyStart = 7; codec = 'ogg'; }
  else if (found.slice(0, 8).toString('latin1') === 'OpusTags') { bodyStart = 8; codec = 'opus'; }
  else throw new Error('不支持的 Ogg 编码（仅支持 Vorbis / Opus）');
  const vc = parseVorbisComment(found, bodyStart);
  const L = normalizeLyrics(meta);
  const list = mergedCommentList(vc, meta, L, { ogg: true });
  const out = rewriteOggComment(buf, list);
  await fsp.writeFile(dest, out);
  return { ok: true, format: codec, path: dest };
}

/* ============================================================================
 * MP4 / M4A
 * ========================================================================== */
function readBoxList(buf, start, end) {
  const list = [];
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let hdr = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = Number(buf.readBigUInt64BE(p + 8));
      hdr = 16;
    } else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) break;
    list.push({ type, start: p, size, hdr, dataStart: p + hdr, dataEnd: p + size, end: p + size });
    p += size;
  }
  return list;
}

const MP4_PLAIN_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'udta', 'edts', 'dinf', 'mvex', 'moof', 'traf', 'mfra', 'skip', 'meta2']);

function mp4ToNode(buf, b) {
  const node = { type: b.type, start: b.start, size: b.size, raw: buf.slice(b.start, b.start + b.size) };
  if (MP4_PLAIN_CONTAINERS.has(b.type)) {
    node.children = readBoxList(buf, b.dataStart, b.start + b.size).map((x) => mp4ToNode(buf, x));
  } else if (b.type === 'meta') {
    // 判断是否为 FullBox（前 4 字节 version/flags 后紧跟子 box）；某些写入器把 meta 当纯容器
    const probe = readBoxList(buf, b.dataStart + 4, b.start + b.size);
    if (probe.length) {
      node.prefix = buf.slice(b.dataStart, b.dataStart + 4);
      node.children = probe.map((x) => mp4ToNode(buf, x));
    } else {
      node.prefix = Buffer.alloc(0);
      node.children = readBoxList(buf, b.dataStart, b.start + b.size).map((x) => mp4ToNode(buf, x));
    }
  } else if (b.type === 'ilst') {
    node.children = readBoxList(buf, b.dataStart, b.start + b.size).map((x) => ({ type: x.type, raw: buf.slice(x.start, x.start + x.size) }));
  }
  return node;
}

function mp4Box(type, body) {
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + body.length, 0);
  h.write(type, 4, 4, 'latin1');
  return Buffer.concat([h, body]);
}

function serializeMp4Node(n) {
  if (n.children) {
    const body = Buffer.concat([n.prefix || Buffer.alloc(0), ...n.children.map(serializeMp4Node)]);
    return mp4Box(n.type, body);
  }
  return n.raw;
}

function parseMp4Structure(buf) {
  return readBoxList(buf, 0, buf.length).map((b) => mp4ToNode(buf, b));
}

function parseMp4DataAtoms(entryBuf) {
  const boxes = readBoxList(entryBuf, 8, entryBuf.length);
  const values = [];
  for (const b of boxes) {
    if (b.type !== 'data') continue;
    const typeInd = entryBuf.readUInt32BE(b.dataStart);
    const payload = entryBuf.slice(b.dataStart + 8, b.dataEnd);
    values.push({ typeInd, payload });
  }
  return values;
}

function readMp4TagsFromStructure(nodes) {
  const full = { title: '', artist: '', album: '', year: '', genre: '', comment: '', composer: '', track: '', albumArtist: '', cover: null };
  const lyrics = [];
  const moov = nodes.find((n) => n.type === 'moov');
  if (!moov) return { full, lyrics };
  const findIlst = (node) => {
    if (!node.children) return null;
    if (node.type === 'ilst') return node;
    for (const c of node.children) { const r = findIlst(c); if (r) return r; }
    return null;
  };
  let ilst = null;
  for (const c of moov.children) { ilst = findIlst(c); if (ilst) break; }
  if (!ilst) return { full, lyrics };
  const textOf = (entry) => {
    const vals = parseMp4DataAtoms(entry.raw);
    const v = vals.find((x) => x.typeInd === 1) || vals[0];
    if (!v) return '';
    if (v.typeInd === 1 || v.typeInd === 0) return v.payload.toString('utf8').replace(/\u0000+$/g, '').trim();
    if (v.typeInd === 21) { let n = 0; for (const b of v.payload) n = (n << 8) | b; return String(n); }
    return '';
  };
  for (const entry of ilst.children) {
    const t = entry.type;
    if (t === '©nam' || t === '\u00a9nam') full.title = textOf(entry) || full.title;
    else if (t === '©ART') full.artist = textOf(entry);
    else if (t === '©alb') full.album = textOf(entry);
    else if (t === '©day') full.year = textOf(entry);
    else if (t === '©gen') full.genre = textOf(entry);
    else if (t === '©cmt') full.comment = textOf(entry);
    else if (t === '©wrt') full.composer = textOf(entry);
    else if (t === 'aART') full.albumArtist = textOf(entry);
    else if (t === '©lyr') {
      const text = textOf(entry);
      if (text) {
        const cls = classifyLyricText(text);
        const isTtml = /^\s*(<\?xml|<tt[\s>])/i.test(text);
        lyrics.push({
          id: 'MP4:©lyr', field: '©lyr', format: isTtml ? 'mp4-ttml' : (cls.synced ? 'mp4-lrc' : 'mp4-lyr'),
          label: `MP4 ©lyr · ${isTtml ? 'TTML 逐字' : cls.wordLevel ? '逐字' : cls.synced ? 'LRC 时间轴' : '纯文本'}`,
          text, synced: cls.synced, wordLevel: cls.wordLevel
        });
      }
    } else if (t === 'covr') {
      const vals = parseMp4DataAtoms(entry.raw);
      const v = vals[0];
      if (v && v.payload.length > 32) {
        const mime = v.typeInd === 14 ? 'image/png' : v.typeInd === 13 ? 'image/jpeg' : (v.payload[0] === 0x89 ? 'image/png' : 'image/jpeg');
        full.cover = { dataUrl: dataUrlFromImage(v.payload, mime), mime, type: 3 };
      }
    }
  }
  const trkn = ilst.children.find((e) => e.type === 'trkn');
  if (trkn) {
    const vals = parseMp4DataAtoms(trkn.raw);
    if (vals[0] && vals[0].payload.length >= 4) full.track = String(vals[0].payload.readUInt16BE(2));
  }
  return { full, lyrics };
}

async function readMp4(file) {
  const buf = await fsp.readFile(file);
  if (buf.length < 12 || buf.toString('latin1', 4, 8) !== 'ftyp') {
    const head = buf.toString('latin1', 0, 4);
    if (head === 'RIFF' || head === 'fLaC' || head === 'OggS') return { ok: false, error: '文件并非 MP4/M4A 容器' };
    return { ok: false, error: '不是有效的 MP4/M4A 文件' };
  }
  const nodes = parseMp4Structure(buf);
  const { full, lyrics } = readMp4TagsFromStructure(nodes);
  return packResult('m4a', full, lyrics, true);
}

function buildMp4Data(typeInd, payload) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(typeInd >>> 0, 0);
  head.writeUInt32BE(0, 4);
  return mp4Box('data', Buffer.concat([head, payload]));
}

function applyIlstMeta(ilstNode, meta, L) {
  const textMap = [
    ['©nam', meta.title], ['©ART', meta.artist], ['©alb', meta.album], ['©day', meta.year],
    ['©gen', meta.genre], ['©cmt', meta.comment], ['©wrt', meta.composer], ['©lyr', L && L.ttml ? L.ttml : (L && L.lrc ? L.lrc : (L && L.plain ? L.plain : ''))]
  ];
  const removeTypes = new Set();
  const upsert = (type, rawBuf) => {
    const idx = ilstNode.children.findIndex((c) => c.type === type);
    if (idx >= 0) ilstNode.children[idx] = { type, raw: rawBuf };
    else ilstNode.children.push({ type, raw: rawBuf });
  };
  for (const [type, value] of textMap) {
    const v = value == null ? '' : String(value);
    if (!v) { removeTypes.add(type); continue; }
    upsert(type, mp4Box(type, buildMp4Data(1, Buffer.from(v, 'utf8'))));
  }
  // 封面：meta.cover 为 dataUrl → 替换；'' → 移除；undefined → 保持
  if (typeof meta.cover === 'string') {
    const pic = meta.cover ? parseDataUrl(meta.cover) : null;
    if (pic) upsert('covr', mp4Box('covr', buildMp4Data(pic.mime === 'image/png' ? 14 : 13, pic.data)));
    else removeTypes.add('covr');
  }
  if (removeTypes.size) ilstNode.children = ilstNode.children.filter((c) => !removeTypes.has(c.type));
  // 清理空 ilst 项
  ilstNode.children = ilstNode.children.filter((c) => c.raw && c.raw.length > 8);
}

function rebuildMoovWithMeta(nodes, buf, meta, L) {
  const moov = nodes.find((n) => n.type === 'moov');
  if (!moov) throw new Error('MP4 缺少 moov 原子');
  const oldMoovStart = moov.start;
  const oldMoovEnd = moov.start + moov.size;

  let udta = moov.children.find((c) => c.type === 'udta');
  if (!udta) { udta = { type: 'udta', children: [] }; moov.children.push(udta); }
  let metaNode = udta.children.find((c) => c.type === 'meta');
  if (!metaNode) {
    metaNode = { type: 'meta', prefix: Buffer.from([0, 0, 0, 0]), children: [] };
    udta.children.push(metaNode);
  }
  let ilst = metaNode.children.find((c) => c.type === 'ilst');
  if (!ilst) {
    ilst = { type: 'ilst', children: [] };
    metaNode.children.push(ilst);
  }
  const hadHdlr = metaNode.children.some((c) => c.type === 'hdlr');
  if (!hadHdlr) {
    const hdlrBody = Buffer.concat([
      Buffer.alloc(8),
      Buffer.from('mdir', 'latin1'),
      Buffer.from('appl', 'latin1'),
      Buffer.alloc(9)
    ]);
    metaNode.children.unshift({ type: 'hdlr', raw: mp4Box('hdlr', hdlrBody) });
  }
  applyIlstMeta(ilst, meta, L);

  // moov 尺寸变化：修正 stco / co64
  const newMoov0 = serializeMp4Node(moov);
  const delta = newMoov0.length - moov.size;
  if (delta !== 0) {
    const fixOffsets = (node) => {
      if (!node.children) return;
      for (const c of node.children) {
        if (c.type === 'stco' && c.raw) {
          // Box 头 8 字节 + version/flags 4 字节 + entry_count 4 字节 → 条目从 16 开始
          const b = Buffer.from(c.raw);
          const count = b.readUInt32BE(12);
          for (let i = 0; i < count && 16 + i * 4 + 4 <= b.length; i++) {
            const off = b.readUInt32BE(16 + i * 4);
            if (off >= oldMoovEnd) b.writeUInt32BE(off + delta, 16 + i * 4);
          }
          c.raw = b;
        } else if (c.type === 'co64' && c.raw) {
          const b = Buffer.from(c.raw);
          const count = b.readUInt32BE(12);
          for (let i = 0; i < count && 16 + i * 8 + 8 <= b.length; i++) {
            const off = Number(b.readBigUInt64BE(16 + i * 8));
            if (off >= oldMoovEnd) b.writeBigUInt64BE(BigInt(off + delta), 16 + i * 8);
          }
          c.raw = b;
        } else fixOffsets(c);
      }
    };
    fixOffsets(moov);
  }
  void buf; void oldMoovStart;
  return serializeMp4Node(moov);
}

async function writeMp4File(src, dest, meta) {
  const buf = await fsp.readFile(src);
  if (buf.toString('latin1', 4, 8) !== 'ftyp') throw new Error('不是有效的 MP4/M4A 文件');
  const nodes = parseMp4Structure(buf);
  const L = normalizeLyrics(meta);
  const newMoov = rebuildMoovWithMeta(nodes, buf, meta, L);
  const parts = nodes.map((n) => (n.type === 'moov' ? newMoov : n.raw));
  await fsp.writeFile(dest, Buffer.concat(parts));
  return { ok: true, format: 'm4a', path: dest };
}

/* ============================================================================
 * APEv2（读取；.ape / .wv / .mp3 尾部）
 * ========================================================================== */
function readApe(buf) {
  let end = buf.length;
  if (end >= 128 && buf.toString('latin1', end - 128, end - 125) === 'TAG') end -= 128;
  if (end < 32) return null;
  const foot = end - 32;
  if (buf.toString('latin1', foot, foot + 8) !== 'APETAGEX') return null;
  const version = buf.readUInt32LE(foot + 8);
  const size = buf.readUInt32LE(foot + 12);
  const count = buf.readUInt32LE(foot + 16);
  const flags = buf.readUInt32LE(foot + 20);
  const start = foot + 32 - size;
  if (start < 0 || version < 1000) return null;
  let p = start;
  const items = {};
  for (let i = 0; i < count && p + 9 <= foot; i++) {
    const vlen = buf.readUInt32LE(p);
    const iflags = buf.readUInt32LE(p + 4);
    p += 8;
    const keyEnd = buf.indexOf(0, p);
    if (keyEnd < 0 || keyEnd > foot) break;
    const key = buf.toString('latin1', p, keyEnd);
    p = keyEnd + 1;
    if (p + vlen > foot + 32) break;
    const val = buf.slice(p, p + vlen);
    p += vlen;
    items[key] = { value: (iflags & 6) === 0 ? val.toString('utf8') : val, flags: iflags };
  }
  return { items, start, end: foot + 32, size, count, flags };
}

function apeFromItems(items, label) {
  const find = (name) => {
    const k = Object.keys(items).find((x) => x.toLowerCase() === name.toLowerCase());
    return k ? items[k] : null;
  };
  const str = (name) => { const it = find(name); return it && typeof it.value === 'string' ? it.value : ''; };
  const full = {
    title: str('Title'), artist: str('Artist'), album: str('Album'), year: str('Year'), genre: str('Genre'),
    track: str('Track'), comment: str('Comment'), albumArtist: str('Album Artist'), composer: str('Composer'), cover: null
  };
  const lyrics = [];
  const lyr = find('Lyrics');
  if (lyr && typeof lyr.value === 'string' && lyr.value.trim()) {
    const cls = classifyLyricText(lyr.value);
    lyrics.push({
      id: 'APE:Lyrics', field: 'Lyrics', format: 'ape-lyrics',
      label: `APEv2 Lyrics · ${cls.wordLevel ? '逐字' : cls.synced ? '时间轴' : '纯文本'}`,
      text: lyr.value, ...cls
    });
  }
  const cov = find('Cover Art (Front)');
  if (cov && Buffer.isBuffer(cov.value)) {
    const z = cov.value.indexOf(0);
    const name = z >= 0 ? cov.value.slice(0, z).toString('utf8') : '';
    const img = z >= 0 ? cov.value.slice(z + 1) : cov.value;
    if (img.length > 32) {
      const mime = mimeFromName(name);
      full.cover = { dataUrl: dataUrlFromImage(img, mime), mime, type: 3 };
    }
  }
  void label;
  return { full, lyrics };
}

async function readApeFile(file) {
  const buf = await fsp.readFile(file);
  const ape = readApe(buf);
  if (!ape) return { ok: true, format: path.extname(file).slice(1).toLowerCase(), tags: {}, cover: null, lyrics: [], lyricCount: 0, hasLyrics: false, writable: false };
  const { full, lyrics } = apeFromItems(ape.items, 'apev2');
  return packResult('ape', full, lyrics, false);
}

/* ============================================================================
 * WAV / AIFF
 * ========================================================================== */
function scanId3InBuf(buf) {
  // 在字节流中寻找可能的 ID3v2 头（用于 aac 等）
  let p = 0;
  while (p + 10 <= buf.length) {
    if (buf[p] === 0x49 && buf[p + 1] === 0x44 && buf[p + 2] === 0x33) return parseID3Full(buf, p);
    p += 1;
  }
  return null;
}

async function readWav(file) {
  const buf = await fsp.readFile(file);
  if (buf.toString('latin1', 0, 4) !== 'RIFF') return { ok: false, error: '不是有效的 WAV 文件' };
  const full = { title: '', artist: '', album: '', year: '', genre: '', comment: '', track: '', albumArtist: '', composer: '', cover: null };
  const lyrics = [];
  let p = 12;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (p + 8 + size > buf.length) break;
    const data = buf.slice(p + 8, p + 8 + size);
    if (id === 'LIST' && data.toString('latin1', 0, 4) === 'INFO') {
      let q = 4;
      while (q + 8 <= data.length) {
        const k = data.toString('latin1', q, q + 4);
        const l = data.readUInt32LE(q + 4);
        const v = data.slice(q + 8, q + 8 + l).toString('utf8').replace(/\0/g, '').trim();
        const map = { INAM: 'title', IART: 'artist', IPRD: 'album', ICRD: 'year', IGNR: 'genre', ICMT: 'comment', ITRK: 'track' };
        if (map[k] && v) full[map[k]] = v;
        q += 8 + l + (l % 2);
      }
    } else if (id === 'id3 ' || id === 'ID3 ') {
      const t = parseID3Full(data, 0);
      for (const k of ['title', 'artist', 'album', 'year', 'genre', 'track', 'comment', 'albumArtist', 'composer']) if (t[k]) full[k] = t[k];
      if (t.cover) full.cover = t.cover;
      for (const l of t.lyrics) lyrics.push({ ...l, label: l.label.replace('ID3', 'WAV ID3') });
    }
    p += 8 + size + (size % 2);
  }
  return packResult('wav', full, lyrics, true);
}

async function writeWav(src, dest, meta) {
  const buf = await fsp.readFile(src);
  if (buf.toString('latin1', 0, 4) !== 'RIFF') throw new Error('不是有效的 WAV 文件');
  const parts = [];
  let p = 12;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    const total = 8 + size + (size % 2);
    if (p + total > buf.length) break;
    if (id === 'id3 ' || id === 'ID3 ') { p += total; continue; }
    parts.push(buf.slice(p, p + total));
    p += total;
  }
  // LIST/INFO 元信息写入（更新已有 INFO 或追加）
  const id3 = buildID3(meta);
  const id3Chunk = Buffer.alloc(8 + id3.length + (id3.length % 2));
  id3Chunk.write('id3 ', 0, 'latin1');
  id3Chunk.writeUInt32LE(id3.length, 4);
  id3.copy(id3Chunk, 8);
  parts.push(id3Chunk);
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WAVE', 8, 'latin1');
  await fsp.writeFile(dest, Buffer.concat([head, body]));
  return { ok: true, format: 'wav', path: dest };
}

async function readAiff(file) {
  const buf = await fsp.readFile(file);
  if (buf.toString('latin1', 0, 4) !== 'FORM') return { ok: false, error: '不是有效的 AIFF 文件' };
  const full = { title: '', artist: '', album: '', year: '', genre: '', comment: '', track: '', albumArtist: '', composer: '', cover: null };
  const lyrics = [];
  let p = 12;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4);
    const size = buf.readUInt32BE(p + 4);
    if (p + 8 + size > buf.length) break;
    if (id === 'ID3 ' || id === 'id3 ') {
      const t = parseID3Full(buf.slice(p + 8, p + 8 + size), 0);
      for (const k of ['title', 'artist', 'album', 'year', 'genre', 'track', 'comment']) if (t[k]) full[k] = t[k];
      if (t.cover) full.cover = t.cover;
      for (const l of t.lyrics) lyrics.push({ ...l, label: l.label.replace('ID3', 'AIFF ID3') });
    }
    p += 8 + size + (size % 2);
  }
  return packResult('aiff', full, lyrics, false);
}

async function readId3Only(file) {
  const buf = await fsp.readFile(file);
  const t = parseID3Full(buf, 0);
  if (!t.version) return { ok: true, format: 'aac', tags: {}, cover: null, lyrics: [], lyricCount: 0, hasLyrics: false, writable: false };
  return packResult('aac', t, t.lyrics, true);
}

/* ============================================================================
 * 对外接口
 * ========================================================================== */
const SUPPORTED_READ = ['.mp3', '.flac', '.ogg', '.oga', '.opus', '.m4a', '.mp4', '.m4b', '.wav', '.aif', '.aiff', '.ape', '.wv', '.aac'];
const SUPPORTED_WRITE = ['.mp3', '.flac', '.ogg', '.oga', '.opus', '.m4a', '.mp4', '.m4b', '.wav', '.aac'];

async function readTags(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.mp3') return readMp3(file);
  if (ext === '.flac') return readFlac(file);
  if (ext === '.ogg' || ext === '.oga' || ext === '.opus') return readOgg(file);
  if (ext === '.m4a' || ext === '.mp4' || ext === '.m4b' || ext === '.mov') return readMp4(file);
  if (ext === '.wav' || ext === '.wave') return readWav(file);
  if (ext === '.aif' || ext === '.aiff') return readAiff(file);
  if (ext === '.ape' || ext === '.wv') return readApeFile(file);
  if (ext === '.aac') return readId3Only(file);
  return { ok: true, format: ext.replace('.', '') || 'unknown', tags: {}, cover: null, lyrics: [], lyricCount: 0, hasLyrics: false, writable: false };
}

/**
 * 写入标签。目标格式由 dest 扩展名决定（必须与 src 同容器类型）
 * meta.lyrics 支持字符串（LRC/纯文本）或 { lrc, plain, sylt, ttml, writeTxxx }
 */
const SOURCE_META_FIELDS = ['title', 'artist', 'album', 'year', 'genre', 'track', 'albumArtist', 'composer', 'comment'];

/** 合并源文件已有标签：工程元信息只覆盖非空字段，其余属性 / 封面沿用源文件，避免写歌词时把歌曲属性清空。 */
async function mergeMetaWithSource(src, dest, meta) {
  let srcInfo = null;
  try { srcInfo = await readTags(src); } catch {}
  const st = (srcInfo && srcInfo.ok && srcInfo.tags) || {};
  const out = {};
  for (const k of SOURCE_META_FIELDS) {
    const mv = meta ? meta[k] : undefined;
    const sv = st[k];
    if (mv !== undefined && mv !== null && String(mv).trim() !== '') out[k] = String(mv);
    else if (sv !== undefined && sv !== null && String(sv).trim() !== '') out[k] = String(sv);
  }
  if (!out.title || out.title === '未命名工程') {
    if (st.title && st.title !== '未命名工程') out.title = String(st.title);
    else {
      let base = path.basename(dest || src || '').replace(/\.[^.]+$/, '').replace(/（带歌词）$/, '').trim();
      out.title = base || out.title || '';
    }
  }
  if (meta && meta.cover !== undefined) out.cover = meta.cover || '';
  else if (srcInfo && srcInfo.cover && srcInfo.cover.dataUrl) out.cover = srcInfo.cover.dataUrl;
  if (meta && meta.lyrics !== undefined) out.lyrics = meta.lyrics;
  if (meta && meta.removeCover) out.removeCover = true;
  return out;
}

/**
 * 写入标签：先合并源标签 → 写入同目录临时文件 → 读回校验 → 原子替换目标文件。
 * 不再生成永久 .bak 伴随文件；任何步骤失败都不会改动原文件。
 */
async function writeTags(src, dest, meta = {}) {
  const ext = path.extname(dest).toLowerCase();
  const dispatch = async (s, d, m) => {
    if (ext === '.mp3' || ext === '.aac') return writeMp3(s, d, m);
    if (ext === '.flac') return writeFlac(s, d, m);
    if (ext === '.ogg' || ext === '.oga' || ext === '.opus') return writeOgg(s, d, m);
    if (ext === '.m4a' || ext === '.mp4' || ext === '.m4b' || ext === '.mov') return writeMp4File(s, d, m);
    if (ext === '.wav') return writeWav(s, d, m);
    return { ok: false, code: 'UNSUPPORTED', error: `不支持写入 .${ext.replace('.', '')} 的内嵌标签（支持：MP3 / FLAC / OGG / Opus / M4A / WAV）` };
  };
  if (!['.mp3', '.aac', '.flac', '.ogg', '.oga', '.opus', '.m4a', '.mp4', '.m4b', '.mov', '.wav'].includes(ext)) {
    return dispatch(src, dest, meta);
  }
  const merged = await mergeMetaWithSource(src, dest, meta || {});
  const dir = path.dirname(dest);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(dest)}.mspro-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}${ext}`);
  try {
    const res = await dispatch(src, tmp, merged);
    if (!res || res.ok === false) throw new Error((res && res.error) || '写入失败');
    const rb = await readTags(tmp);
    if (!rb || !rb.ok) throw new Error('写入校验失败：临时文件标签无法读回');
    if (merged.title && String(rb.tags.title || '') && String(rb.tags.title) !== String(merged.title)) {
      throw new Error('写入校验失败：标题不一致');
    }
    if (merged.lyrics && !rb.hasLyrics) throw new Error('写入校验失败：内嵌歌词未写入');
    await fsp.rename(tmp, dest);
    return {
      ok: true, format: res.format || ext.replace('.', ''), path: dest, verified: true,
      written: Object.keys(merged).filter((k) => merged[k] !== undefined && merged[k] !== ''),
      tags: rb.tags, hasLyrics: !!rb.hasLyrics, lyricCount: rb.lyricCount || 0
    };
  } catch (e) {
    try { await fsp.unlink(tmp); } catch {}
    throw new Error(`写入失败（原文件未改动）：${(e && e.message) || e}`);
  }
}

async function readEmbeddedLyrics(file) {
  const r = await readTags(file);
  if (!r.ok) return r;
  return { ok: true, format: r.format, lyrics: r.lyrics || [], lyricCount: (r.lyrics || []).length };
}

module.exports = {
  readTags, writeTags, readEmbeddedLyrics, mergeMetaWithSource,
  // 供单元测试 / 其他模块使用
  parseID3, parseID3Full, buildID3, stripId3v2, parseFlacBlocks,
  parseVorbisComment, buildVorbisComment, parseOggPages, oggCrc, buildOggPage,
  parseMp4Structure, serializeMp4Node, buildMp4Data, readApe,
  classifyLyricText, linesFromLrc, normalizeLyrics,
  SUPPORTED_READ, SUPPORTED_WRITE
};