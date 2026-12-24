'use strict';
/**
 * SPW-Lyrics 在线歌词源移植（12 个歌词源 + MusicBrainz 元数据）
 * ---------------------------------------------------------------------------
 * 搜索与抓取全部在主进程完成（不受渲染层 CORS 限制）。每个源暴露：
 *   search(query, keywords, limit) -> Candidate[]
 *   fetch(candidate) -> Document | null
 * 候选匹配/质量排序/文本清洗由 ./lyrics-text.js 负责，./online-lyrics.js 负责编排。
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const T = require('./lyrics-text');

const UA_SPW = 'SPW-Lyrics/5.0.0 (https://github.com/GaBoron/SPW-Lyrics; gaboron081@gmail.com)';
const UA_WEB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 SPW-Lyrics/5.0.0';
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 Version/16.6 Mobile/15E148 Safari/604.1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const md5 = (s) => crypto.createHash('md5').update(String(s), 'utf8').digest('hex');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const enc = (s) => encodeURIComponent(String(s == null ? '' : s));

class HttpStatusError extends Error {
  constructor(status, url, retryAfter) { super(`HTTP ${status}`); this.status = status; this.url = url; this.retryAfter = retryAfter; }
}
function retryAfterMs(res) {
  const h = res.headers && res.headers.get ? res.headers.get('retry-after') : null;
  if (!h) return null;
  if (/^\d+$/.test(h.trim())) return parseInt(h, 10) * 1000;
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, t - Date.now()) : null;
}
async function httpRequest(url, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || 6500;
  const maxAttempts = o.attempts || (o.method && o.method !== 'GET' ? 1 : 2);
  const headers = { 'User-Agent': UA_WEB, ...(o.headers || {}) };
  if (o.referer) headers.Referer = o.referer;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method: o.method || 'GET', headers, body: o.body, signal: ctrl.signal, redirect: 'follow' });
      if (!res.ok) {
        const err = new HttpStatusError(res.status, url, retryAfterMs(res));
        if ((res.status === 429 || res.status === 503) && attempt < maxAttempts) {
          const wait = Math.min(8000, err.retryAfter != null ? err.retryAfter : 600 * attempt);
          clearTimeout(timer);
          await sleep(wait);
          lastErr = err;
          continue;
        }
        throw err;
      }
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      return o.binary ? buf : buf.toString('utf8');
    } catch (e) {
      lastErr = e;
      if (e && e.name === 'AbortError') lastErr = Object.assign(new Error('请求超时'), { code: 'TIMEOUT' });
      if (attempt >= maxAttempts) throw lastErr;
      await sleep(300 * attempt);
    } finally { clearTimeout(timer); }
  }
  throw lastErr || new Error('请求失败');
}
const getText = (url, headers, opts) => httpRequest(url, { ...(opts || {}), headers });
const getBuf = (url, headers, opts) => httpRequest(url, { ...(opts || {}), headers, binary: true });
const postJson = (url, body, headers, opts) => httpRequest(url, { ...(opts || {}), method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8', ...(headers || {}) }, body });
const postForm = (url, values, headers, opts) => {
  const body = Object.entries(values).map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
  return httpRequest(url, { ...(opts || {}), method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', ...(headers || {}) }, body });
};
function parseJson(text, label) {
  try { return JSON.parse(text); } catch (e) { throw new Error((label || '接口') + '响应不是有效 JSON'); }
}
function cleanEm(s) { return String(s == null ? '' : s).replace(/<\/?em>/gi, '').trim(); }
function mergeSecondaryLines(lines, transDoc, romanDoc) {
  const attach = (doc, key) => {
    if (!doc || !doc.lines) return;
    for (const sec of doc.lines) {
      if (!sec.text || sec.startMs == null) continue;
      let best = null, bestD = Infinity;
      for (const l of lines) {
        if (l.startMs == null) continue;
        const d = Math.abs(l.startMs - sec.startMs);
        if (d < bestD) { best = l; bestD = d; }
      }
      if (best && bestD <= 1200) best[key] = sec.text;
    }
  };
  attach(transDoc, 'translation');
  attach(romanDoc, 'romanization');
  return lines;
}
function candidateFromFields(o) {
  return { source: o.source, remoteId: String(o.remoteId), title: o.title || '', artists: o.artists || [], album: o.album || '', durationMs: o.durationMs || null, qualityHint: o.qualityHint || 'line_synced', externalIds: o.externalIds || {}, context: o.context || {}, metadata: o.metadata || {} };
}

/* ============================ AMLL TTML DB ============================ */
class AmllProvider {
  constructor(ctx) { this.id = 'amll'; this.name = 'AMLL TTML DB'; this.priority = 0; this.hasLyrics = true; this.ctx = ctx; this._records = null; this._loadedAt = 0; }
  indexFile() { return path.join(this.ctx.cacheDir, 'amll-raw-lyrics-index.jsonl'); }
  async loadIndex() {
    if (this._records && Date.now() - this._loadedAt < 6 * 3600e3) return this._records;
    let text = '';
    try {
      const st = await fsp.stat(this.indexFile());
      if (Date.now() - st.mtimeMs < 6 * 3600e3) text = await fsp.readFile(this.indexFile(), 'utf8');
    } catch {}
    if (!text) {
      text = await getText('https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/metadata/raw-lyrics-index.jsonl', {}, { timeoutMs: 20000, attempts: 2 });
      try { await fsp.mkdir(this.ctx.cacheDir, { recursive: true }); await fsp.writeFile(this.indexFile(), text, 'utf8'); } catch {}
    }
    const records = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        const meta = {};
        for (const pair of (j.metadata || [])) if (Array.isArray(pair) && pair.length >= 2) meta[String(pair[0])] = Array.isArray(pair[1]) ? pair[1].map(String) : [String(pair[1])];
        const rawFile = j.rawLyricFile && String(j.rawLyricFile).trim() ? String(j.rawLyricFile) : null;
        const id = rawFile || (j.id && String(j.id));
        if (!id) continue;
        const titles = (meta.musicName || []).filter(Boolean);
        if (!titles.length) continue;
        const ids = {};
        for (const [k, v] of Object.entries(meta)) if (/id$/i.test(k)) ids[k] = v;
        records.push({ id, titles, artists: meta.artists || [], albums: meta.album || [], ids, rawFile });
      } catch {}
    }
    this._records = records; this._loadedAt = Date.now();
    return records;
  }
  async search(query, keywords, limit) {
    const records = await this.loadIndex();
    const lim = Math.max(1, limit || 20);
    const exact = records.filter((r) => Object.entries(query.externalIds || {}).some(([k, v]) => v && Object.entries(r.ids).some(([rk, vals]) => rk.toLowerCase() === k.toLowerCase() && vals.includes(String(v)))));
    const make = (r) => {
      const title = r.titles.slice().sort((a, b) => T.similarity(query.title, b) - T.similarity(query.title, a))[0] || '';
      const album = (r.albums || []).slice().sort((a, b) => T.similarity(query.album || '', b) - T.similarity(query.album || '', a))[0] || '';
      const ext = {};
      for (const [k, vals] of Object.entries(r.ids)) ext[k] = String((query.externalIds && query.externalIds[k]) || vals[0] || '');
      const url = r.rawFile ? `https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/raw-lyrics/${r.rawFile}` : `https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/am-lyrics/${r.id}.ttml`;
      return candidateFromFields({ source: 'amll', remoteId: r.id, title, artists: r.artists || [], album, qualityHint: 'karaoke_synced', externalIds: ext, context: { url } });
    };
    if (exact.length) return exact.slice(0, lim).map(make);
    const normKey = T.normalize(keywords);
    const tokens = normKey.split(' ').filter(Boolean);
    if (!tokens.length) return [];
    const scored = [];
    for (const r of records) {
      const fields = [...r.titles, ...(r.artists || []), ...(r.albums || [])].flatMap((x) => { const n = T.normalize(x); return [n, n.replace(/ /g, '')]; });
      if (!tokens.every((tk) => fields.some((f) => f.includes(tk)))) continue;
      const compactKey = normKey.replace(/ /g, '');
      const titleRank = r.titles.some((x) => T.normalize(x).replace(/ /g, '') === compactKey) ? 3 :
        r.titles.some((x) => { const n = T.normalize(x); return n.includes(normKey) || compactKey.includes(n.replace(/ /g, '')); }) ? 2 : 1;
      const sim = (r.titles.reduce((m, x) => Math.max(m, T.similarity(query.title, x)), 0) || 0) * 0.7 + T.similarity((query.artists || []).join(' '), (r.artists || []).join(' ')) * 0.3;
      scored.push({ r, titleRank, sim });
    }
    scored.sort((a, b) => b.titleRank - a.titleRank || b.sim - a.sim);
    return scored.slice(0, lim).map((x) => make(x.r));
  }
  async fetch(candidate) {
    const url = candidate.context && candidate.context.url;
    if (!url || !/^https:\/\//.test(url)) return null;
    const raw = await getText(url, {}, { timeoutMs: 10000 });
    const doc = T.parseTtml(raw, 'amll');
    return T.cleanContent(doc, candidate);
  }
}

/* ============================ QQ 音乐 ============================ */
class QqProvider {
  constructor(ctx) { this.id = 'qq'; this.name = 'QQ音乐'; this.priority = 4; this.hasLyrics = true; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, limit || 20);
    const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&w=${enc(keywords)}&n=${Math.min(30, lim)}&p=1`;
    const text = await getText(url, { Referer: 'https://y.qq.com/', Accept: '*/*' }, { timeoutMs: 5500, attempts: 2 });
    const root = parseJson(text, 'QQ 搜索');
    if (root.code !== 0) throw new Error('QQ 搜索接口返回错误');
    const list = root.data && root.data.song && Array.isArray(root.data.song.list) ? root.data.song.list : [];
    const out = [];
    for (const s of list) {
      const musicId = s.songid || s.songmid;
      const mid = s.songmid || s.mid || '';
      const title = cleanEm(s.songname || s.name || '');
      if (!musicId || !title) continue;
      const artists = (s.singer || []).map((x) => cleanEm(x && x.name)).filter(Boolean);
      out.push(candidateFromFields({
        source: 'qq', remoteId: mid || String(musicId), title,
        artists, album: cleanEm(s.albumname || (s.album && s.album.name) || ''),
        durationMs: s.interval ? Number(s.interval) * 1000 : null, qualityHint: 'karaoke_synced',
        externalIds: { qqMusicId: String(musicId), ...(mid ? { qqMusicMid: mid } : {}) },
        context: { songmid: mid, musicId: String(musicId) },
        metadata: { cover_url: s.albummid ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${s.albummid}.jpg` : '' }
      }));
    }
    return out.slice(0, lim);
  }
  async fetch(candidate) {
    const mid = candidate.context && candidate.context.songmid;
    const musicId = candidate.context && candidate.context.musicId;
    let lyric = '', trans = '';
    if (mid) {
      try {
        const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${enc(mid)}&format=json&nobase64=1&g_tk=5381`;
        const text = await getText(url, { Referer: 'https://y.qq.com/', Accept: '*/*' }, { timeoutMs: 6000 });
        const j = parseJson(text, 'QQ 歌词');
        if (j.retcode === 0 || j.code === 0) { lyric = j.lyric || ''; trans = j.trans || ''; }
      } catch {}
    }
    if (!lyric && musicId) {
      try {
        const url = `https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg?version=15&miniversion=82&lrctype=4&musicid=${enc(musicId)}`;
        const xml = await getText(url, { Referer: 'https://y.qq.com/' }, { timeoutMs: 6000 });
        const m = /<content\b[^>]*>([\s\S]*?)<\/content>/.exec(xml);
        if (m) {
          let v = m[1].trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
          if (!/^[0-9a-fA-F]+$/.test(v)) lyric = v;
        }
      } catch {}
    }
    if (!lyric || !lyric.trim()) return null;
    const doc = T.parseLrc(T.decodeEntities(lyric), 'qq');
    if (trans && trans.trim()) {
      const td = T.parseLrc(T.decodeEntities(trans), 'qq');
      mergeSecondaryLines(doc.lines, td, null);
    }
    return T.cleanContent(doc, candidate);
  }
}

/* ============================ 酷狗音乐 ============================ */
class KugouProvider {
  constructor(ctx) { this.id = 'kugou'; this.name = '酷狗音乐'; this.priority = 6; this.hasLyrics = true; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(30, limit || 20));
    const time = String(Math.floor(Date.now() / 1000));
    const params = { userid: '0', appid: '3116', token: '', clienttime: time, iscorrection: '1', uuid: '-', mid: md5(time), dfid: '-', clientver: '11070', platform: 'AndroidFilter', keyword: keywords, page: '1', pagesize: String(lim) };
    const sorted = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('');
    const salt = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
    const signature = md5(salt + sorted + salt);
    const qs = Object.keys(params).map((k) => `${k}=${enc(params[k])}`).join('&') + `&signature=${signature}`;
    let rows = [];
    try {
      const text = await getText(`https://complexsearch.kugou.com/v2/search/song?${qs}`, { 'User-Agent': 'Android14-1070-11070-201-0-SearchSong-wifi', 'x-router': 'complexsearch.kugou.com' }, { timeoutMs: 5500 });
      rows = this.decodeSearch(parseJson(text, '酷狗搜索'));
    } catch (e) {
      if (e && e.code === 'TIMEOUT') throw e;
    }
    if (!rows.length) {
      const fb = await getText(`https://songsearch.kugou.com/song_search_v2?keyword=${enc(keywords)}&page=1&pagesize=${lim}`, {}, { timeoutMs: 5500 });
      rows = this.decodeSearch(parseJson(fb, '酷狗搜索'));
    }
    const out = [];
    const flatten = (s) => [s, ...((s.Grp || s.grp || s.group || []).flatMap((x) => flatten(x)))];
    for (const raw of rows.flatMap(flatten)) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw;
      const hash = r.FileHash || r.hash || r.HQFileHash || '';
      const title = r.SongName || r.songname || r.FileName || '';
      if (!hash || !title) continue;
      const singers = Array.isArray(r.Singers) ? r.Singers.map((x) => cleanEm(x && (x.name || x))).filter(Boolean) : T.splitArtists(r.SingerName || r.singername || '');
      out.push(candidateFromFields({
        source: 'kugou', remoteId: String(hash), title: cleanEm(title), artists: singers.length ? singers : T.splitArtists(r.SingerName || ''), album: cleanEm(r.AlbumName || r.album_name || ''),
        durationMs: (Number(r.Duration || r.duration || 0) || 0) * 1000 || null, qualityHint: 'karaoke_synced',
        externalIds: { kugouHash: String(hash) },
        context: { hash: String(hash), albumAudioId: String(r.ID || r.EMixSongID || ''), albumId: String(r.AlbumID || '') },
        metadata: { cover_url: (r.Image || '').replace('{size}', '800') }
      }));
    }
    return out.slice(0, lim);
  }
  decodeSearch(root) {
    if (!root || root.status !== 1 || (root.error_code != null && root.error_code !== 0)) throw new Error('酷狗搜索接口返回错误');
    const data = root.data || {};
    return data.lists || data.info || data.songs || [];
  }
  async fetch(candidate) {
    const hash = (candidate.context && candidate.context.hash) || candidate.remoteId;
    const duration = candidate.durationMs || 0;
    const keyword = `${(candidate.artists || []).join('、')} - ${candidate.title}`;
    const searchUrl = `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${enc(keyword)}&duration=${duration}&hash=${enc(hash)}`;
    const root = parseJson(await getText(searchUrl, {}, { timeoutMs: 6000 }), '酷狗歌词搜索');
    const lyric = (root.candidates || [])[0];
    if (!lyric || !lyric.id || !lyric.accesskey) return null;
    const dl = `https://lyrics.kugou.com/download?ver=1&client=pc&id=${enc(lyric.id)}&accesskey=${enc(lyric.accesskey)}&fmt=krc&charset=utf8`;
    const downloaded = parseJson(await getText(dl, {}, { timeoutMs: 6000 }), '酷狗歌词下载');
    if (!downloaded.content) return null;
    let doc;
    try { doc = T.parseKrcText(T.decryptKrcBase64(downloaded.content), 'kugou'); }
    catch { return null; }
    return T.cleanContent(doc, candidate);
  }
}

/* ============================ 网易云音乐 ============================ */
function eapiEncrypt(url, values) {
  const apiPath = url.replace('https://interface3.music.163.com/e', '/').replace('https://interface.music.163.com/e', '/');
  const json = JSON.stringify(values);
  const digest = md5(`nobody${apiPath}use${json}md5forencrypt`);
  const message = `${apiPath}-36cd479b6b5-${json}-36cd479b6b5-${digest}`;
  const key = Buffer.from('e82ckenh8dichen8', 'ascii');
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(true);
  const out = Buffer.concat([cipher.update(Buffer.from(message, 'utf8')), cipher.final()]);
  return { params: out.toString('hex').toUpperCase() };
}
class NeteaseProvider {
  constructor(ctx) { this.id = 'netease'; this.name = '网易云音乐'; this.priority = 7; this.hasLyrics = true; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(30, limit || 20));
    const headers = { Referer: 'https://music.163.com/', Cookie: 'os=pc; appver=8.9.70' };
    const urls = ['https://music.163.com/api/cloudsearch/pc', 'https://music.163.com/api/search/get'];
    let valid = false, lastErr = null;
    for (const base of urls) {
      try {
        const url = `${base}?s=${enc(keywords)}&type=1&offset=0&total=true&limit=${lim}`;
        const root = parseJson(await getText(url, headers, { timeoutMs: 5500 }), '网易云搜索');
        if (root.code !== 200) throw new Error('网易云搜索接口返回错误');
        valid = true;
        const result = root.result || {};
        const songs = Array.isArray(result.songs) ? result.songs : (result.songCount === 0 ? [] : []);
        const out = [];
        for (const s of songs) {
          const id = s.id != null ? String(s.id) : '';
          if (!id) continue;
          const al = s.al || s.album || {};
          const ars = s.ar || s.artists || [];
          out.push(candidateFromFields({
            source: 'netease', remoteId: id, title: s.name || '', artists: ars.map((x) => x && (x.name || x)).filter(Boolean),
            album: al.name || '', durationMs: s.dt || s.duration || null, qualityHint: 'karaoke_synced',
            externalIds: { ncmMusicId: id }, context: { albumId: al.id != null ? String(al.id) : '' },
            metadata: { cover_url: al.picUrl || '' }
          }));
        }
        if (out.length || valid) return out.slice(0, lim);
      } catch (e) { lastErr = e; }
    }
    if (valid) return [];
    throw lastErr || new Error('网易云搜索失败');
  }
  async fetch(candidate) {
    let doc = null;
    try { doc = await this.fetchEapi(candidate); } catch {}
    if (!doc) { try { doc = await this.fetchFallback(candidate); } catch {} }
    return doc ? T.cleanContent(doc, candidate) : null;
  }
  parseRoot(root) {
    const original = root.yrc && root.yrc.lyric && String(root.yrc.lyric).trim()
      ? T.parseYrc(root.yrc.lyric, 'netease')
      : (root.lrc && root.lrc.lyric && String(root.lrc.lyric).trim() ? T.parseLrc(root.lrc.lyric, 'netease') : null);
    if (!original) return null;
    const sec = (keys) => {
      for (const k of keys) {
        const ly = root[k] && root[k].lyric;
        if (!ly || !String(ly).trim()) continue;
        const raw = String(ly);
        return /^\s*\[\d+,\d+]/.test(raw) ? T.parseYrc(raw, 'netease') : T.parseLrc(raw, 'netease');
      }
      return null;
    };
    mergeSecondaryLines(original.lines, sec(['ytlrc', 'tlyric']), sec(['yromalrc', 'romalrc', 'yromalrc']));
    return original;
  }
  async fetchEapi(candidate) {
    const url = 'https://interface3.music.163.com/eapi/song/lyric/v1';
    const now = Date.now();
    const data = { id: String(candidate.remoteId), cp: 'false', lv: '-1', kv: '-1', tv: '-1', rv: '-1', yv: '-1', ytv: '-1', yrv: '-1', csrf_token: '' };
    data.header = JSON.stringify({ __csrf: '', appver: '8.0.0', buildver: String(Math.floor(now / 1000)), channel: '', deviceId: '', mobilename: '', resolution: '1920x1080', os: 'android', osver: '', requestId: `${now}_0001`, versioncode: '140', MUSIC_U: '' });
    const values = eapiEncrypt(url, data);
    const text = await postForm(url, values, { Referer: 'https://music.163.com/', Cookie: 'os=android; appver=8.0.0' }, { timeoutMs: 6000 });
    return this.parseRoot(parseJson(text, '网易云歌词'));
  }
  async fetchFallback(candidate) {
    const url = `https://music.163.com/api/song/lyric?id=${enc(candidate.remoteId)}&lv=-1&kv=-1&tv=-1&yv=-1&rv=-1&ytv=-1&yrv=-1`;
    const root = parseJson(await getText(url, { Referer: 'https://music.163.com/', Cookie: 'os=pc' }, { timeoutMs: 6000 }), '网易云歌词');
    return this.parseRoot(root);
  }
}

/* ============================ Kuwo 酷我音乐 ============================ */
function normalizeSingleQuotedJson(input) {
  let out = '', inSingle = false, inDouble = false, escaped = false;
  for (const ch of String(input || '')) {
    if (escaped) { if (inSingle && ch === "'") out += "'"; else out += '\\' + ch; escaped = false; continue; }
    if (inSingle) {
      if (ch === '\\') escaped = true;
      else if (ch === "'") { out += '"'; inSingle = false; }
      else if (ch === '"') out += '\\"';
      else out += ch;
    } else if (inDouble) {
      out += ch;
      if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
    } else if (ch === "'") { out += '"'; inSingle = true; }
    else if (ch === '"') { out += '"'; inDouble = true; }
    else out += ch;
  }
  return out;
}
class KuwoProvider {
  constructor(ctx) { this.id = 'kuwo'; this.name = '酷我音乐'; this.priority = 8; this.hasLyrics = true; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(30, limit || 20));
    const url = `https://search.kuwo.cn/r.s?all=${enc(keywords)}&ft=music&rformat=json&encoding=utf8&rn=${lim}&pn=0&vipver=1&show_copyright_off=1&newsearch=1`;
    const raw = await getText(url, { Referer: 'https://www.kuwo.cn/' }, { timeoutMs: 6000 });
    const root = parseJson(normalizeSingleQuotedJson(raw), '酷我搜索');
    const items = Array.isArray(root.abslist) ? root.abslist : [];
    const out = [];
    for (const it of items) {
      let rawId = String(it.MUSICRID || it.DC_TARGETID || '');
      const rid = rawId.replace(/^MUSIC_/, '');
      if (!/^\d+$/.test(rid)) continue;
      const title = String(it.SONGNAME || it.NAME || '').replace(/&nbsp;/g, ' ').trim();
      if (!title) continue;
      const artistRaw = String(it.ARTIST || '').replace(/&nbsp;/g, ' ').trim();
      const durationSec = Number(it.DURATION || 0);
      out.push(candidateFromFields({
        source: 'kuwo', remoteId: rid, title, artists: T.splitArtists(artistRaw), album: String(it.ALBUM || '').trim(),
        durationMs: durationSec > 0 ? durationSec * 1000 : null, qualityHint: 'karaoke_synced',
        externalIds: { kuwoId: rid },
        metadata: { cover_url: it.hts_MVPIC || (it.web_albumpic_short ? `https://img1.kuwo.cn/star/albumcover/${String(it.web_albumpic_short).replace(/^120\//, '500/')}` : '') }
      }));
    }
    return out.slice(0, lim);
  }
  async fetch(candidate) {
    const rid = String(candidate.remoteId || '').replace(/^MUSIC_/, '');
    if (!/^\d+$/.test(rid)) return null;
    let doc = null;
    try {
      const params = `user=12345,web,web,web&requester=localhost&req=1&rid=MUSIC_${rid}&lrcx=1`;
      const buf = await getBuf(`https://newlyric.kuwo.cn/newlyric.lrc?${T.encryptKuwoParams(params)}`, { Referer: 'https://www.kuwo.cn/' }, { timeoutMs: 6500 });
      const text = T.decryptKuwoPayload(buf);
      doc = text ? T.parseKuwoLrcx(text, 'kuwo') : null;
    } catch {}
    if (doc) { const c = T.cleanContent(doc, candidate); if (c) return c; }
    try {
      const root = parseJson(await getText(`https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${enc(rid)}&httpsStatus=1`, { Referer: 'https://www.kuwo.cn/' }, { timeoutMs: 6000 }), '酷我歌词');
      const rows = root.data && Array.isArray(root.data.lrclist) ? root.data.lrclist : [];
      const lines = rows.map((r) => {
        const text = String(r.lineLyric || '').trim();
        const sec = Number(r.time);
        if (!text || !Number.isFinite(sec) || sec < 0) return null;
        return { startMs: Math.round(sec * 1000), endMs: null, text, words: [] };
      }).filter(Boolean);
      if (!lines.length) return null;
      doc = { source: 'kuwo', format: 'LRC', lines: T.finishLines(lines), metadata: {} };
      return T.cleanContent(doc, candidate);
    } catch { return null; }
  }
}

/* ============================ 汽水音乐 ============================ */
class SodaProvider {
  constructor(ctx) { this.id = 'soda'; this.name = '汽水音乐'; this.priority = 5; this.hasLyrics = true; this.ctx = ctx; }
  jsonHeaders() { return { 'User-Agent': UA_IPHONE, Accept: 'application/json' }; }
  response(text, label) {
    if (!text || !text.trim()) throw new Error((label || '汽水音乐') + '返回空响应');
    const root = parseJson(text, label);
    const status = root.status_code != null ? root.status_code : (root.status_info && root.status_info.status_code != null ? root.status_info.status_code : 0);
    if (Number(status) !== 0) throw new Error(`汽水音乐接口返回错误（${status}）`);
    return root;
  }
  trackUrl(p, id) { return `https://beta-luna.douyin.com/luna/h5/${p}?track_id=${enc(id)}&device_platform=web`; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(10, limit || 20));
    const uuid = crypto.randomUUID();
    const url = `https://api.qishui.com/luna/pc/sug?aid=386088&device_platform=web&channel=pc_web&q=${enc(keywords)}&sug_scene=main&sug_search_id=${uuid}`;
    const root = this.response(await getText(url, this.jsonHeaders(), { timeoutMs: 5500 }), '汽水搜索');
    const sugs = Array.isArray(root.sugs) ? root.sugs : [];
    const ids = [];
    for (const it of sugs) {
      if (it && it.content_type === 'track' && it.entity && it.entity.track && it.entity.track.id) {
        const id = String(it.entity.track.id);
        if (!ids.includes(id)) ids.push(id);
      }
    }
    const picked = ids.slice(0, lim);
    const results = await Promise.all(picked.map(async (id) => {
      try {
        const root2 = this.response(await getText(this.trackUrl('track_v2', id), this.jsonHeaders(), { timeoutMs: 6500 }), '汽水曲目详情');
        const tr = root2.track;
        if (!tr || String(tr.id) !== id || !tr.name) return null;
        const artists = Array.isArray(tr.artists) ? tr.artists.map((x) => x && (x.name || x)).filter(Boolean) : [];
        return candidateFromFields({
          source: 'soda', remoteId: id, title: tr.name, artists, album: (tr.album && tr.album.name) || '',
          durationMs: tr.duration || null, qualityHint: 'karaoke_synced',
          context: { track: tr }, metadata: { cover_url: (tr.album && tr.album.url_cover && Array.isArray(tr.album.url_cover.urls) && tr.album.url_cover.urls[0]) || '' }
        });
      } catch { return null; }
    }));
    return results.filter(Boolean);
  }
  async fetch(candidate) {
    let doc = null;
    try {
      const root = this.response(await getText(this.trackUrl('seo_track', candidate.remoteId), this.jsonHeaders(), { timeoutMs: 6500 }), '汽水歌词');
      const seo = root.seo_track || {};
      const lyric = (seo.lyric && String(seo.lyric.content || '').trim()) ? seo.lyric : root.lyric;
      const raw = lyric && lyric.content ? String(lyric.content) : '';
      if (raw.trim()) {
        doc = T.parseOnlineLyrics(raw, 'soda');
        const tr = lyric.translations && lyric.translations.cn;
        if (tr) mergeSecondaryLines(doc.lines, T.parseOnlineLyrics(String(tr), 'soda'), null);
      }
    } catch {}
    if (!doc || !doc.lines.length) {
      try {
        const page = await getText(`https://music.douyin.com/qishui/share/track?track_id=${enc(candidate.remoteId)}`, { 'User-Agent': UA_IPHONE }, { timeoutMs: 6500 });
        const marker = page.indexOf('_ROUTER_DATA');
        if (marker < 0) return null;
        const start = page.indexOf('{', marker);
        let depth = 0, quoted = false, escaped = false, end = -1;
        for (let i = start; i < page.length; i++) {
          const ch = page[i];
          if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; }
          else if (ch === '"') quoted = true;
          else if (ch === '{') depth++;
          else if (ch === '}' && --depth === 0) { end = i + 1; break; }
        }
        if (end < 0) return null;
        const j = parseJson(page.slice(start, end), '汽水分享页');
        const rows = ((((j.loaderData || {}).track_page || {}).audioWithLyricsOption || {}).lyrics || {}).sentences || [];
        const lines = rows.map((row) => {
          const text = (row.words || []).map((w) => (w && w.text) || '').join('').trim();
          if (!text) return null;
          return { startMs: row.startMs != null ? Number(row.startMs) : null, endMs: row.endMs != null ? Number(row.endMs) : null, text, words: [] };
        }).filter(Boolean);
        if (lines.length) doc = { source: 'soda', format: 'LRC', lines: T.finishLines(lines), metadata: {} };
      } catch {}
    }
    return doc ? T.cleanContent(doc, candidate) : null;
  }
}

/* ============================ LunaBeat TTML Hub ============================ */
class LunaBeatProvider {
  constructor(ctx) { this.id = 'lunabeat'; this.name = 'LunaBeat'; this.priority = 1; this.hasLyrics = true; this.ctx = ctx; this._entries = null; this._loadedAt = 0; }
  base() { return 'https://2755337087.github.io/ttml-hub'; }
  async loadIndex() {
    if (this._entries && Date.now() - this._loadedAt < 6 * 3600e3) return this._entries;
    const idx = path.join(this.ctx.cacheDir, 'lunabeat-songs.json');
    const rev = path.join(this.ctx.cacheDir, 'lunabeat-revision.txt');
    let text = '', localRev = '';
    try { const st = await fsp.stat(idx); if (Date.now() - st.mtimeMs < 6 * 3600e3) { text = await fsp.readFile(idx, 'utf8'); localRev = await fsp.readFile(rev, 'utf8').catch(() => ''); } } catch {}
    if (!text) {
      const manifest = parseJson(await getText(this.base() + '/api/v1/manifest.json', {}, { timeoutMs: 8000 }), 'LunaBeat manifest');
      const schema = manifest.schemaVersion == null ? 1 : manifest.schemaVersion;
      if (schema !== 1 && schema !== 2) throw new Error('不支持的 LunaBeat 索引版本');
      const revision = String(manifest.revision || '');
      if (!revision) throw new Error('LunaBeat manifest 缺少 revision');
      const indexFile = manifest.index && !manifest.index.includes('..') && !manifest.index.startsWith('/') ? manifest.index : 'songs.json';
      const buf = await getBuf(`${this.base()}/api/v1/${indexFile}`, {}, { timeoutMs: 15000 });
      const expected = String(manifest.indexSha256 || '').toLowerCase();
      if (expected && sha256(buf) !== expected) throw new Error('LunaBeat 索引 SHA-256 校验失败');
      text = buf.toString('utf8');
      try { await fsp.mkdir(this.ctx.cacheDir, { recursive: true }); await fsp.writeFile(idx, buf); await fsp.writeFile(rev, revision, 'utf8'); } catch {}
    }
    const root = parseJson(text, 'LunaBeat 索引');
    const entries = [];
    for (const s of (root.songs || [])) {
      if (!s || !s.id || !s.title || !s.path || s.path.includes('..') || String(s.path).startsWith('/')) continue;
      const albums = [s.album, ...(Array.isArray(s.albums) ? s.albums : [])].filter(Boolean);
      entries.push({ id: String(s.id), title: String(s.title), artists: Array.isArray(s.artists) ? s.artists.map(String) : [], albums, sourceIds: s.sourceIds || {}, path: String(s.path), sha256: s.sha256 ? String(s.sha256).toLowerCase() : null });
    }
    this._entries = entries; this._loadedAt = Date.now();
    return entries;
  }
  candidate(r, query) {
    const album = (r.albums || []).slice().sort((a, b) => T.similarity(query.album || '', b) - T.similarity(query.album || '', a))[0] || '';
    return candidateFromFields({
      source: 'lunabeat', remoteId: r.id, title: r.title, artists: r.artists, album, qualityHint: 'karaoke_synced',
      externalIds: Object.fromEntries(Object.entries(r.sourceIds || {}).map(([k, v]) => [k, String(Array.isArray(v) ? v[0] : v)])),
      context: { url: `${this.base()}/${r.path}`, sha256: r.sha256 || '' }
    });
  }
  async search(query, keywords, limit) {
    const entries = await this.loadIndex();
    const lim = Math.max(1, limit || 20);
    const exact = entries.filter((r) => Object.entries(query.externalIds || {}).some(([k, v]) => v && Object.entries(r.sourceIds || {}).some(([rk, vals]) => rk.toLowerCase() === k.toLowerCase() && (Array.isArray(vals) ? vals.map(String) : [String(vals)]).includes(String(v)))));
    if (exact.length) return exact.slice(0, lim).map((r) => this.candidate(r, query));
    const normKey = T.normalize(keywords), tokens = normKey.split(' ').filter(Boolean), compactKey = normKey.replace(/ /g, '');
    if (!tokens.length) return [];
    const scored = [];
    for (const r of entries) {
      const fields = [r.title, ...r.artists, ...r.albums].flatMap((x) => { const n = T.normalize(x); return [n, n.replace(/ /g, '')]; });
      if (!tokens.every((tk) => fields.some((f) => f.includes(tk)))) continue;
      const nt = T.normalize(r.title);
      const tr = nt.replace(/ /g, '') === compactKey ? 3 : (nt.includes(normKey) || compactKey.includes(nt.replace(/ /g, ''))) ? 2 : 1;
      const sim = T.similarity(query.title, r.title) * 0.7 + T.similarity((query.artists || []).join(' '), r.artists.join(' ')) * 0.3;
      scored.push({ r, tr, sim });
    }
    scored.sort((a, b) => b.tr - a.tr || b.sim - a.sim);
    return scored.slice(0, lim).map((x) => this.candidate(x.r, query));
  }
  async fetch(candidate) {
    const url = candidate.context && candidate.context.url;
    if (!url || !url.startsWith(this.base() + '/')) return null;
    const buf = await getBuf(url, {}, { timeoutMs: 10000 });
    const expected = candidate.context.sha256;
    if (expected && sha256(buf) !== expected) throw new Error('LunaBeat TTML SHA-256 校验失败');
    const doc = T.parseTtml(buf.toString('utf8'), 'lunabeat');
    return T.cleanContent(doc, candidate);
  }
}

/* ============================ Unison ============================ */
class UnisonProvider {
  constructor(ctx) { this.id = 'unison'; this.name = 'Unison'; this.priority = 2; this.hasLyrics = true; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(20, limit || 20));
    const root = parseJson(await getText(`https://unison.betterlyrics.org/lyrics/search?q=${enc(keywords)}`, { Accept: 'application/json' }, { timeoutMs: 6000 }), 'Unison 搜索');
    if (root.success === 'false') return [];
    const items = Array.isArray(root.data) ? root.data : [];
    const out = [];
    for (const it of items) {
      if (!it || it.id == null || !it.song) continue;
      const sync = String(it.syncType || '').toLowerCase();
      const qh = ['richsync', 'syllable', 'word'].includes(sync) ? 'karaoke_synced' : ['linesync', 'line', 'synced'].includes(sync) ? 'line_synced' : 'plain';
      const sub = it.submitter || {};
      out.push(candidateFromFields({
        source: 'unison', remoteId: String(it.id), title: String(it.song), artists: T.splitArtists(it.artist || ''), album: it.album || '',
        durationMs: Number(it.duration) > 0 ? Number(it.duration) * 1000 : null, qualityHint: qh,
        externalIds: it.isrc ? { isrc: String(it.isrc) } : {},
        context: { videoId: it.videoId || '', submitterName: sub.displayName || '', submitterKeyId: sub.keyId || '' }
      }));
    }
    return out.slice(0, lim);
  }
  async fetch(candidate) {
    const id = /^\d+$/.test(String(candidate.remoteId)) ? String(candidate.remoteId) : null;
    if (!id) return null;
    const root = parseJson(await getText(`https://unison.betterlyrics.org/lyrics/${id}`, { Accept: 'application/json' }, { timeoutMs: 6500 }), 'Unison 歌词');
    if (root.success === 'false' || !root.data) return null;
    const data = root.data;
    const raw = String(data.lyrics || '');
    if (!raw.trim()) return null;
    const fmt = String(data.format || '').toLowerCase();
    const doc = (fmt === 'ttml' || raw.trimStart().startsWith('<tt')) ? T.parseTtml(raw, 'unison') : T.parseOnlineLyrics(raw, 'unison');
    return T.cleanContent(doc, candidate);
  }
}

/* ============================ LRCLIB ============================ */
let lastLrclibAt = 0;
async function lrclibGet(url) {
  const wait = 350 - (Date.now() - lastLrclibAt);
  if (wait > 0) await sleep(wait);
  try {
    const text = await getText(url, { 'User-Agent': UA_SPW, Accept: 'application/json' }, { timeoutMs: 6500, attempts: 3 });
    return text;
  } finally { lastLrclibAt = Date.now(); }
}
class LrclibProvider {
  constructor(ctx) { this.id = 'lrclib'; this.name = 'LRCLIB'; this.priority = 10; this.hasLyrics = true; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(30, limit || 20));
    if (!String(keywords || '').trim()) return [];
    const root = parseJson(await lrclibGet(`https://lrclib.net/api/v2/search?q=${enc(keywords)}`), 'LRCLIB 搜索');
    if (!Array.isArray(root)) return [];
    const out = [];
    for (const it of root) {
      if (!it || it.id == null || !(it.trackName || it.name)) continue;
      const hasWord = it.hasWordSync === true;
      const hasSynced = it.hasSyncedLyrics === true || !!(it.syncedLyrics && String(it.syncedLyrics).trim());
      out.push(candidateFromFields({
        source: 'lrclib', remoteId: String(it.id), title: it.trackName || it.name, artists: T.splitArtists(it.artistName || ''), album: it.albumName || '',
        durationMs: it.duration && it.duration > 0 ? Math.round(it.duration * 1000) : null,
        qualityHint: hasWord ? 'karaoke_synced' : hasSynced ? 'line_synced' : 'plain',
        metadata: { source: 'LRCLIB', source_url: `https://lrclib.net/api/get/${it.id}` }
      }));
    }
    return out.slice(0, lim);
  }
  async fetch(candidate) {
    const id = /^\d+$/.test(String(candidate.remoteId)) ? String(candidate.remoteId) : null;
    if (!id) return null;
    const root = parseJson(await lrclibGet(`https://lrclib.net/api/get/${id}`), 'LRCLIB 歌词');
    if (!root) return null;
    let doc = null;
    if (root.syncedLyrics && String(root.syncedLyrics).trim()) {
      doc = T.parseLrc(String(root.syncedLyrics), 'lrclib');
    } else if (root.instrumental === true) {
      doc = { source: 'lrclib', format: 'PLAIN', lines: [{ startMs: null, endMs: null, text: '纯音乐，请欣赏', words: [] }], metadata: {} };
    } else if (root.plainLyrics && String(root.plainLyrics).trim()) {
      const lines = String(root.plainLyrics).split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((x) => ({ startMs: null, endMs: null, text: x, words: [] }));
      doc = { source: 'lrclib', format: 'PLAIN', lines, metadata: {} };
    }
    return doc ? T.cleanContent(doc, candidate) : null;
  }
}

/* ============================ Apple Music / lrc.red ============================ */
class AppleProvider {
  constructor(ctx) { this.id = 'apple'; this.name = 'Apple Music / lrc.red'; this.priority = 3; this.hasLyrics = true; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(30, limit || 20));
    let hits = [];
    try {
      const root = parseJson(await getText(`https://lrc.red/search.json?q=${enc(keywords)}`, { 'User-Agent': 'SPW-Lyrics (https://github.com/GaBoron/SPW-Lyrics; gaboron081@gmail.com)', Accept: 'application/json' }, { timeoutMs: 6000 }), 'lrc.red 搜索');
      hits = Array.isArray(root.hits) ? root.hits : [];
    } catch {}
    const out = [];
    for (const h of hits) {
      const isrc = String(h.isrc || '');
      if (!/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc) || !h.title || !h.artist) continue;
      const dur = Number(h.duration || 0);
      out.push(candidateFromFields({
        source: 'apple', remoteId: `lrc.red:${isrc}`, title: h.title, artists: T.splitArtists(h.artist), album: h.album || '',
        durationMs: dur > 0 ? Math.round(dur * 1000) : null, qualityHint: 'karaoke_synced',
        externalIds: { isrc }, context: { isrc },
        metadata: { date: h.year != null ? String(h.year) : '', cover_url: `https://lrc.red/s/${isrc}.webp`, source: 'lrc.red', source_url: `https://lrc.red/s/${isrc}` }
      }));
    }
    if (out.length) return out.slice(0, lim);
    // 回退 iTunes 搜索（歌词抓取走 paxsenix TTML 缓存）
    try {
      const root = parseJson(await getText(`https://itunes.apple.com/search?term=${enc(keywords)}&entity=song&country=us&limit=${Math.min(50, lim)}`, {}, { timeoutMs: 6000 }), 'iTunes 搜索');
      for (const s of (root.results || [])) {
        if (!s.trackId || !s.trackName) continue;
        out.push(candidateFromFields({
          source: 'apple', remoteId: String(s.trackId), title: s.trackName, artists: T.splitArtists(s.artistName || ''), album: s.collectionName || '',
          durationMs: s.trackTimeMillis || null, qualityHint: 'karaoke_synced',
          externalIds: { appleMusicId: String(s.trackId) }, context: { itunes: true },
          metadata: { cover_url: (s.artworkUrl100 || '').replace('/100x100bb.', '/1200x1200bb.') }
        }));
      }
    } catch {}
    return out.slice(0, lim);
  }
  decodeTtmlResponse(response) {
    const raw = String(response || '').trim().replace(/^\uFEFF/, '').trimStart();
    let ttml = raw;
    if (raw.startsWith('{')) {
      const root = parseJson(raw, 'Apple 歌词');
      if (root.error === 'true') return null;
      ttml = root.ttmlContent || root.ttml || '';
    }
    if (!String(ttml).trim().startsWith('<')) return null;
    return T.parseTtml(ttml, 'apple');
  }
  async fetch(candidate) {
    if (String(candidate.remoteId).startsWith('lrc.red:')) {
      const isrc = String(candidate.remoteId).slice('lrc.red:'.length);
      if (!/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc)) return null;
      const raw = await getText(`https://lrc.red/s/${isrc}.ttml`, { 'User-Agent': 'SPW-Lyrics (https://github.com/GaBoron/SPW-Lyrics; gaboron081@gmail.com)', Accept: 'application/ttml+xml, application/xml' }, { timeoutMs: 6500 });
      const doc = this.decodeTtmlResponse(raw);
      return doc ? T.cleanContent(doc, candidate) : null;
    }
    const id = enc(candidate.remoteId);
    for (const p of [`cache/${id}`, `lyrics?id=${id}&ttml=true`]) {
      try {
        const raw = await getText(`https://lyrics.paxsenix.org/apple-music/${p}`, { Accept: 'application/ttml+xml, application/xml, application/json' }, { timeoutMs: 6500 });
        const doc = this.decodeTtmlResponse(raw);
        if (doc) { const c = T.cleanContent(doc, candidate); if (c) return c; }
      } catch {}
    }
    return null;
  }
}

/* ============================ PetitLyrics ============================ */
const PETIT_ENDPOINT = 'https://p1.petitlyrics.com/api/GetPetitLyricsData.php';
const PETIT_APP_ID = 'p1110417';
function petitChild(xml, tag) {
  const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(String(xml || ''));
  return m ? T.decodeEntities(m[1].replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '')).trim() : '';
}
function parsePetitSongs(xml) {
  const out = [];
  for (const sm of String(xml || '').matchAll(/<song\b[^>]*>([\s\S]*?)<\/song>/gi)) {
    const body = sm[1];
    const lyricsData = petitChild(body, 'lyricsData');
    out.push({
      lyricsId: petitChild(body, 'lyricsId'), title: petitChild(body, 'title'), artist: petitChild(body, 'artist'), album: petitChild(body, 'album'),
      durationMs: parseInt(petitChild(body, 'duration'), 10) || null, isrc: petitChild(body, 'isrc'),
      writer: petitChild(body, 'writer'), composer: petitChild(body, 'composer'),
      availableLyricsType: parseInt(petitChild(body, 'availableLyricsType'), 10) || 1, lyricsData
    });
  }
  return out;
}
class PetitLyricsProvider {
  constructor(ctx) { this.id = 'petitlyrics'; this.name = 'PetitLyrics'; this.priority = 9; this.hasLyrics = true; this.ctx = ctx; }
  form(extra) {
    return { sdkVer: '1.3.1', userId: '0', appName: 'petitlyrics_android', pkgName: 'com.ca51.petitlyrics', clientAppId: PETIT_APP_ID, terminalType: '10', maxCount: '1', index: '0', ...extra };
  }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(20, limit || 20));
    const form = this.form({ key_title: query.title || keywords, key_artist: (query.artists || [])[0] || '', lyricsType: '1', maxCount: String(lim) });
    const xml = await postForm(PETIT_ENDPOINT, form, {}, { timeoutMs: 6500 });
    const out = [];
    for (const s of parsePetitSongs(xml)) {
      if (!s.lyricsId || !s.title) continue;
      const qh = s.availableLyricsType === 3 ? 'karaoke_synced' : s.availableLyricsType === 2 ? 'line_synced' : 'plain';
      out.push(candidateFromFields({ source: 'petitlyrics', remoteId: s.lyricsId, title: s.title, artists: T.splitArtists(s.artist), album: s.album, durationMs: s.durationMs, qualityHint: qh, externalIds: s.isrc ? { isrc: s.isrc } : {}, metadata: { composer: s.composer, lyricist: s.writer, source: 'PetitLyrics' } }));
    }
    return out.slice(0, lim);
  }
  decodeLyricsData(b64) {
    if (!b64) return null;
    let buf;
    try { buf = Buffer.from(String(b64).trim(), 'base64'); } catch { return null; }
    if (buf.length >= 8 && buf.subarray(0, 8).toString('latin1') === 'MHDROBJT') return 'MHDROBJT';
    return buf.toString('utf8');
  }
  async fetch(candidate) {
    const id = /^\d+$/.test(String(candidate.remoteId)) ? String(candidate.remoteId) : null;
    if (!id) return null;
    try {
      const xml3 = await postForm(PETIT_ENDPOINT, this.form({ key_lyricsId: id, lyricsType: '3' }), {}, { timeoutMs: 6500 });
      const s3 = parsePetitSongs(xml3)[0];
      const data3 = s3 && this.decodeLyricsData(s3.lyricsData);
      if (data3 && data3 !== 'MHDROBJT') {
        const doc = T.parsePetitWsyXml(data3, 'petitlyrics');
        if (doc) { const c = T.cleanContent(doc, candidate); if (c) return c; }
      }
    } catch {}
    try {
      const xml1 = await postForm(PETIT_ENDPOINT, this.form({ key_lyricsId: id, lyricsType: '1' }), {}, { timeoutMs: 6500 });
      const s1 = parsePetitSongs(xml1)[0];
      const data1 = s1 && this.decodeLyricsData(s1.lyricsData);
      if (!data1 || data1 === 'MHDROBJT') return null;
      const lines = data1.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((x) => ({ startMs: null, endMs: null, text: x, words: [] }));
      if (!lines.length) return null;
      return T.cleanContent({ source: 'petitlyrics', format: 'PLAIN', lines, metadata: {} }, candidate);
    } catch { return null; }
  }
}

/* ============================ LrcShare（源码构建不携带凭据） ============================ */
class LrcShareProvider {
  constructor(ctx) { this.id = 'lrcshare'; this.name = 'LrcShare'; this.priority = 11; this.hasLyrics = true; this.available = false; this.note = '源码构建不携带 LrcShare 共享凭据（上游仅向正式包注入），已保留源位但不发起请求'; this.ctx = ctx; }
  async search() { return []; }
  async fetch() { return null; }
}

/* ============================ MusicBrainz（仅元数据） ============================ */
let lastMbAt = 0;
class MusicBrainzProvider {
  constructor(ctx) { this.id = 'musicbrainz'; this.name = 'MusicBrainz（元数据）'; this.priority = 12; this.hasLyrics = false; this.ctx = ctx; }
  async search(query, keywords, limit) {
    const lim = Math.max(1, Math.min(25, limit || 20));
    const wait = 1100 - (Date.now() - lastMbAt);
    if (wait > 0) await sleep(wait);
    lastMbAt = Date.now();
    const phrase = String(keywords || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const root = parseJson(await getText(`https://musicbrainz.org/ws/2/recording/?fmt=json&limit=${lim}&query=${enc(phrase)}`, { Accept: 'application/json', 'User-Agent': 'SPW-Lyrics/5.0.0 (https://github.com/GaBoron/SPW-Lyrics)' }, { timeoutMs: 6500 }), 'MusicBrainz 搜索');
    const out = [];
    for (const r of (root.recordings || [])) {
      if (!r || !r.id || !r.title) continue;
      const rel = (r.releases || [])[0] || {};
      const artists = (r['artist-credit'] || []).map((c) => c && (c.name || (c.artist && c.artist.name))).filter(Boolean);
      out.push(candidateFromFields({ source: 'musicbrainz', remoteId: String(r.id), title: r.title, artists, album: rel.title || '', durationMs: r.length || null, qualityHint: 'plain', metadata: { cover_url: rel.id ? `https://coverartarchive.org/release/${rel.id}/front-500` : '' } }));
    }
    return out;
  }
  async fetch() { return null; }
}

/* ============================ 注册表 ============================ */
const DISPATCH_ORDER = ['amll', 'qq', 'kugou', 'netease', 'lunabeat', 'unison', 'lrclib', 'soda', 'kuwo', 'apple', 'petitlyrics', 'lrcshare', 'musicbrainz'];
const SOURCE_META = [
  { id: 'amll', name: 'AMLL TTML DB', desc: 'GitHub AMLL TTML 数据库（逐字/对唱/翻译）', hasLyrics: true },
  { id: 'qq', name: 'QQ音乐', desc: 'QQ 音乐搜索 + 歌词接口', hasLyrics: true },
  { id: 'kugou', name: '酷狗音乐', desc: '酷狗搜索 + KRC 逐字歌词', hasLyrics: true },
  { id: 'netease', name: '网易云音乐', desc: '网易云搜索 + YRC/LRC 歌词', hasLyrics: true },
  { id: 'lunabeat', name: 'LunaBeat', desc: 'LunaBeat TTML Hub', hasLyrics: true },
  { id: 'unison', name: 'Unison', desc: 'Unison 众包歌词 API', hasLyrics: true },
  { id: 'lrclib', name: 'LRCLIB', desc: 'LRCLIB 公共歌词库', hasLyrics: true },
  { id: 'soda', name: '汽水音乐', desc: '汽水音乐搜索 / SEO / 分享页歌词', hasLyrics: true },
  { id: 'kuwo', name: '酷我音乐', desc: '酷我搜索 + LRCX 逐字歌词', hasLyrics: true },
  { id: 'apple', name: 'Apple Music / lrc.red', desc: 'lrc.red TTML 目录 + Apple Music 回退', hasLyrics: true },
  { id: 'petitlyrics', name: 'PetitLyrics', desc: 'PetitLyrics WSY/LSY XML', hasLyrics: true },
  { id: 'lrcshare', name: 'LrcShare', desc: '需正式包共享凭据（源码构建不可用）', hasLyrics: true },
  { id: 'musicbrainz', name: 'MusicBrainz（元数据）', desc: '仅元数据，不提供歌词', hasLyrics: false }
];
function createProviders(ctx) {
  return {
    amll: new AmllProvider(ctx), qq: new QqProvider(ctx), kugou: new KugouProvider(ctx), netease: new NeteaseProvider(ctx),
    lunabeat: new LunaBeatProvider(ctx), unison: new UnisonProvider(ctx), lrclib: new LrclibProvider(ctx), soda: new SodaProvider(ctx),
    kuwo: new KuwoProvider(ctx), apple: new AppleProvider(ctx), petitlyrics: new PetitLyricsProvider(ctx), lrcshare: new LrcShareProvider(ctx),
    musicbrainz: new MusicBrainzProvider(ctx)
  };
}

module.exports = {
  DISPATCH_ORDER, SOURCE_META, createProviders, mergeSecondaryLines, normalizeSingleQuotedJson, eapiEncrypt,
  parsePetitSongs, httpRequest, getText, getBuf, postJson, postForm, encodeURIComponentSafe: enc
};