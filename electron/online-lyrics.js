'use strict';
/**
 * Melody Studio Pro × SPW-Lyrics 在线歌词解析器
 * ---------------------------------------------------------------------------
 * 自动模式：按 SPW-Lyrics 的源调度顺序（AMLL → QQ → 酷狗 → 网易云 → LunaBeat → Unison →
 * LRCLIB → 汽水 → 酷我 → Apple/lrc.red → PetitLyrics → LrcShare → MusicBrainz 元数据）并发检索，
 * 每个源内部用 MatchEngine 的硬门槛选歌，再用 LyricsQualityRanking 比较各源命中结果，
 * 返回质量最高且录音匹配的歌词文档。
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const T = require('./lyrics-text');
const P = require('./lyrics-providers');

const ALL_LYRIC_SOURCES = P.DISPATCH_ORDER.filter((id) => P.SOURCE_META.find((s) => s.id === id && s.hasLyrics));
const aliases = {
  applemusic: 'apple', 'lrc.red': 'apple', lrc_red: 'apple', petit: 'petitlyrics', neteasecloudmusic: 'netease', netease_music: 'netease',
  qqmusic: 'qq', kugoumusic: 'kugou', kuwomusic: 'kuwo', luna: 'lunabeat', lrcshare: 'lrcshare', mb: 'musicbrainz', amllttml: 'amll'
};
function normalizeSourceList(sources) {
  if (sources == null || sources === '' || sources === true) return ALL_LYRIC_SOURCES.slice();
  const arr = Array.isArray(sources) ? sources : String(sources).split(/[\s,;]+/);
  const out = [];
  for (const raw of arr) {
    const id = aliases[String(raw).trim().toLowerCase()] || String(raw).trim().toLowerCase();
    if (P.DISPATCH_ORDER.includes(id) && !out.includes(id)) out.push(id);
  }
  return out.length ? out : ALL_LYRIC_SOURCES.slice();
}
function parseFilenameArtists(filePath) {
  const raw = String(filePath || '');
  const leaf = raw.split(/[\\/]/).filter(Boolean).pop() || '';
  const base = leaf.replace(/\.[^.]+$/, '').trim();
  if (!base) return { title: '', artists: [] };
  let m = /^(.+?)\s*[-–—]\s*(.+?)(?:\s*\([^)]*\))*$/.exec(base);
  if (m) return { title: m[2].trim(), artists: T.splitArtists(m[1]) };
  if (/[《》]/.test(base)) {
    const mm = /《(.+?)》/.exec(base);
    if (mm) return { title: mm[1].trim(), artists: [] };
  }
  return { title: base.trim(), artists: [] };
}
function buildQuery(input) {
  const src = input || {};
  const fromFile = parseFilenameArtists(src.path || src.filePath || src.file || '');
  let artists = [];
  if (Array.isArray(src.artists)) artists = src.artists.filter(Boolean).map(String);
  else if (typeof src.artists === 'string') artists = T.splitArtists(src.artists);
  else if (src.artist) artists = T.splitArtists(src.artist);
  let title = String(src.title || '').trim();
  let album = String(src.album || '').trim();
  // 文件名通常最准：标签缺失或为空时用文件名补齐
  if (!title) title = fromFile.title;
  if (!artists.length) artists = fromFile.artists;
  // 标签标题里可能带 " - 歌手"（常见于下载文件）
  if (!artists.length && /\s[-–—]\s/.test(title)) {
    const parts = title.split(/\s[-–—]\s/);
    if (parts.length === 2) { title = parts[1].trim(); artists = T.splitArtists(parts[0]); }
  }
  const dur = src.durationMs != null ? Number(src.durationMs) : (src.durationSec != null ? Number(src.durationSec) * 1000 : null);
  const externalIds = {};
  if (src.externalIds && typeof src.externalIds === 'object') for (const [k, v] of Object.entries(src.externalIds)) if (v != null && v !== '') externalIds[k] = String(v);
  for (const [k, v] of [['isrc', src.isrc], ['ncmMusicId', src.ncmMusicId], ['qqMusicId', src.qqMusicId], ['kugouHash', src.kugouHash]]) if (v) externalIds[k] = String(v);
  return {
    title, artists, album,
    albumArtists: Array.isArray(src.albumArtists) ? src.albumArtists.map(String) : artists.slice(),
    path: src.path || src.filePath || src.file || '', filePath: src.filePath || '',
    durationMs: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : null,
    externalIds
  };
}
/** SPW-Lyrics 的 5 组搜索关键词（保持顺序，去重） */
function searchQueries(query) {
  const title = String(query.title || '').trim();
  const artists = (query.artists || []).join(' ');
  const album = String(query.album || '').trim();
  const cleanTitle = T.removeVersionNoise(title);
  const cleanArtists = T.removeVersionNoise(artists);
  const candidates = [
    [title, artists, album], [title, artists], [cleanTitle, cleanArtists], [cleanTitle, album], [cleanTitle]
  ].map((parts) => parts.map((x) => String(x || '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim());
  const out = [];
  for (const q of candidates) if (q && !out.includes(q)) out.push(q);
  return out;
}
function timeoutPromise(promise, ms, label) {
  let timer;
  const t = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error((label || '操作') + '超时'), { code: 'TIMEOUT' })), ms); });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}
function sourceDisplayName(id) { const m = P.SOURCE_META.find((x) => x.id === id); return m ? m.name : id; }
function compactDocResult(doc, candidate, match, providerId) {
  const profile = T.buildProfile(doc, candidate.durationMs);
  return {
    source: providerId, sourceName: sourceDisplayName(providerId), doc, candidate,
    match: { score: match.score, titleScore: match.titleScore, artistScore: match.artistScore, albumScore: match.albumScore, durationScore: match.durationScore, sameRecording: match.sameRecording, versionConflict: match.versionConflict, artistConflict: match.artistConflict, isrcMatch: match.isrcMatch, platformIdMatch: match.platformIdMatch, remoteId: candidate.remoteId },
    matchScore: match.score, sameRecording: match.sameRecording, profile
  };
}

class OnlineLyricsResolver {
  constructor(options) {
    const opts = options || {};
    this.cacheDir = opts.cacheDir || path.join(os.tmpdir(), 'melody-studio-online-lyrics-cache');
    this.cacheTtlMs = opts.cacheTtlMs != null ? opts.cacheTtlMs : 7 * 24 * 3600e3;
    this.noFoundTtlMs = opts.noFoundTtlMs != null ? opts.noFoundTtlMs : 24 * 3600e3;
    this.providerTimeoutMs = opts.providerTimeoutMs || 12000;
    this.totalTimeoutMs = opts.totalTimeoutMs || 30000;
    this.providers = null;
    this._inflight = new Map();
  }
  ensureProviders() { if (!this.providers) this.providers = P.createProviders({ cacheDir: this.cacheDir }); return this.providers; }
  cachePath(key) { return path.join(this.cacheDir, `resolve-${key}.json`); }
  cacheKey(query, sources) {
    const sig = JSON.stringify({ t: T.normalize(query.title), a: (query.artists || []).map(T.normalize), al: T.normalize(query.album || ''), d: Math.round((query.durationMs || 0) / 2000), s: sources });
    return crypto.createHash('sha1').update(sig).digest('hex').slice(0, 20);
  }
  async readCache(key) {
    try {
      const file = this.cachePath(key), st = await fsp.stat(file);
      const maxAge = this.cacheTtlMs;
      if (Date.now() - st.mtimeMs > maxAge) return null;
      const j = JSON.parse(await fsp.readFile(file, 'utf8'));
      if (j && j.found === false && Date.now() - st.mtimeMs > this.noFoundTtlMs) return null;
      if (j) j.cached = true;
      return j;
    } catch { return null; }
  }
  async writeCache(key, value) {
    try {
      await fsp.mkdir(this.cacheDir, { recursive: true });
      const tmp = this.cachePath(key) + '.' + process.pid + '.tmp';
      await fsp.writeFile(tmp, JSON.stringify(value), 'utf8');
      await fsp.rename(tmp, this.cachePath(key));
    } catch {}
  }
  sanitizeResult(result) {
    if (!result) return result;
    const copy = { ...result, cached: !!result.cached };
    if (copy.doc) {
      copy.doc = { ...copy.doc, rawTtml: undefined };
      copy.lrc = T.documentToLrc(copy.doc, { title: copy.candidate && copy.candidate.title, artist: copy.candidate && (copy.candidate.artists || []).join(' / '), album: copy.candidate && copy.candidate.album });
    }
    return copy;
  }
  async resolveProvider(provider, query, opts) {
    const started = Date.now();
    const attempt = { source: provider.id, name: provider.name, status: 'empty', candidateCount: 0, error: '', durationMs: 0 };
    if (provider.available === false) { attempt.status = 'unavailable'; attempt.error = provider.note || '此源当前不可用'; return { attempt }; }
    try {
      if (provider.id === 'musicbrainz' && !opts.includeMetadata) { attempt.status = 'skipped'; attempt.error = '元数据源'; return { attempt }; }
      const keywords = searchQueries(query);
      const seen = new Map();
      const limit = opts.candidateLimit || 12;
      for (const kw of keywords) {
        try {
          const list = await provider.search(query, kw, limit);
          for (const c of (list || [])) {
            if (!c || !c.remoteId) continue;
            const k = String(c.source) + ':' + String(c.remoteId);
            if (!seen.has(k)) seen.set(k, c);
          }
        } catch (e) { attempt.error = e.message || String(e); }
        if (seen.size >= 30) break;
      }
      const candidates = [...seen.values()];
      attempt.candidateCount = candidates.length;
      if (!candidates.length) { attempt.status = attempt.error ? 'error' : 'empty'; attempt.durationMs = Date.now() - started; return { attempt }; }
      const decision = T.decide(query, candidates);
      attempt.decision = { ambiguous: decision.ambiguous, ranked: decision.ranked.slice(0, 3).map((s) => ({ remoteId: s.candidate.remoteId, title: s.candidate.title, artists: s.candidate.artists, score: Number(s.score.toFixed(3)), sameRecording: s.sameRecording, passes: s.passesAutomaticGate })) };
      if (!decision.winner) {
        attempt.status = decision.ambiguous ? 'ambiguous' : 'rejected';
        attempt.error = decision.ambiguous ? '多个候选录音分数接近，无法判定' : '没有通过录音匹配硬门槛的候选';
        attempt.durationMs = Date.now() - started;
        return { attempt };
      }
      const win = decision.winner;
      let doc = null;
      let lastErr = null;
      for (let i = 0; i < Math.min(2, decision.ranked.length); i++) {
        const pick = i === 0 ? win : decision.ranked[i];
        if (i > 0 && !(pick.passesAutomaticGate && pick.score >= win.score - 0.06)) break;
        try {
          doc = await provider.fetch(pick.candidate);
          if (doc && doc.lines && doc.lines.length) break;
          doc = null;
        } catch (e) { lastErr = e; doc = null; }
        if (i === 0 && !(decision.ranked[1] && decision.ranked[1].passesAutomaticGate)) break;
      }
      if (!doc) { attempt.status = lastErr && lastErr.code === 'TIMEOUT' ? 'timeout' : 'fetch_failed'; attempt.error = lastErr ? (lastErr.message || String(lastErr)) : '歌词内容为空'; attempt.durationMs = Date.now() - started; return { attempt }; }
      doc = T.cleanContent(doc, win.candidate);
      if (!doc) { attempt.status = 'filtered'; attempt.error = '歌词正文清洗后为空'; attempt.durationMs = Date.now() - started; return { attempt }; }
      attempt.status = 'ok';
      attempt.error = lastErr ? `首选抓取失败，已回退备用候选：${lastErr.message || lastErr}` : '';
      attempt.durationMs = Date.now() - started;
      return { attempt, result: compactDocResult(doc, win.candidate, win, provider.id) };
    } catch (e) {
      attempt.status = e && e.code === 'TIMEOUT' ? 'timeout' : 'error';
      attempt.error = e ? (e.message || String(e)) : '未知错误';
      attempt.durationMs = Date.now() - started;
      return { attempt };
    }
  }
  /**
   * 解析一首歌：返回最佳在线歌词文档（带 LRC 文本、来源、匹配分、质量档案、各源尝试记录）
   */
  async resolve(input, options) {
    const opts = options || {};
    const query = buildQuery(input);
    const sources = normalizeSourceList(opts.sources);
    if (!query.title.trim()) return { ok: false, found: false, error: '缺少歌名，无法检索在线歌词', attempts: [], query };
    const key = this.cacheKey(query, sources);
    if (opts.cache !== false) {
      const cached = await this.readCache(key);
      if (cached) return this.sanitizeResult({ ...cached, cached: true });
    }
    if (this._inflight.has(key)) return this.sanitizeResult(await this._inflight.get(key));
    const task = (async () => {
      const providers = this.ensureProviders();
      const ordered = P.DISPATCH_ORDER.filter((id) => sources.includes(id));
      // 提前并行预热 AMLL / LunaBeat 索引（首次约 1~6MB，避免占用单个源超时预算）
      for (const id of ordered) {
        const p = providers[id];
        if (p && typeof p.loadIndex === 'function') p.loadIndex().catch(() => {});
      }
      const attempts = [];
      const results = [];
      const started = Date.now();
      let earlyStop = false, cursor = 0, best = null;
      const concurrency = Math.max(1, Math.min(4, opts.concurrency || 4));
      const perTimeout = opts.providerTimeoutMs || this.providerTimeoutMs;
      const totalTimeout = opts.totalTimeoutMs || this.totalTimeoutMs;
      while (cursor < ordered.length && Date.now() - started < totalTimeout) {
        const batch = ordered.slice(cursor, cursor + concurrency);
        cursor += batch.length;
        const settled = await Promise.all(batch.map(async (id) => {
          const provider = providers[id];
          if (!provider) return { attempt: { source: id, status: 'error', error: '未知歌词源' } };
          try {
            const r = await timeoutPromise(this.resolveProvider(provider, query, { ...opts, includeMetadata: !!opts.includeMetadata }), perTimeout, provider.name);
            return r || { attempt: { source: id, status: 'error', error: '无返回' } };
          } catch (e) {
            return { attempt: { source: id, name: provider.name, status: e && e.code === 'TIMEOUT' ? 'timeout' : 'error', candidateCount: 0, error: e.message || String(e), durationMs: perTimeout } };
          }
        }));
        for (const r of settled) {
          if (r.attempt) attempts.push(r.attempt);
          if (r.result) results.push(r.result);
        }
        if (results.length) {
          results.sort(T.compareRanked);
          best = results[0];
          const p = best.profile;
          if (p.isAbsoluteCeiling) { earlyStop = true; break; }
          // 若最佳已经是足够好的逐字/精确时间轴，且前两个源组已跑完，则跳过后续低优先级源
          const remainingPrimary = ordered.slice(cursor).some((id) => ['amll', 'qq', 'kugou', 'netease', 'lunabeat'].includes(id));
          if (p.hasRealLyrics && p.quality === 'karaoke_synced' && p.timelineHealthy && p.bodyComplete && p.timingCoverageBucket === 20 && p.endTimingCoverageBucket >= 9 && !remainingPrimary && cursor >= 2) { earlyStop = true; break; }
          if (p.hasRealLyrics && p.quality !== 'plain' && p.timelineHealthy && p.bodyComplete && p.timingCoverageBucket >= 16 && !remainingPrimary && cursor >= 4) { earlyStop = true; break; }
        }
      }
      const durationMs = Date.now() - started;
      if (!best) {
        const out = { ok: true, found: false, query, attempts, durationMs, earlyStop: false, sources, cache: false };
        await this.writeCache(key, out);
        return out;
      }
      const doc = best.doc;
      const out = {
        ok: true, found: true, cached: false, durationMs, earlyStop: earlyStop || cursor < ordered.length,
        source: best.source, sourceName: best.sourceName,
        candidate: { remoteId: best.candidate.remoteId, title: best.candidate.title, artists: best.candidate.artists, album: best.candidate.album, durationMs: best.candidate.durationMs, qualityHint: best.candidate.qualityHint, externalIds: best.candidate.externalIds },
        match: { ...best.match, score: Number(best.match.score.toFixed(4)), sameRecording: best.sameRecording },
        quality: best.profile.quality, profile: best.profile,
        metadata: { ...(doc.metadata || {}), source: best.sourceName, source_url: (best.candidate.metadata && best.candidate.metadata.source_url) || '', cover_url: (best.candidate.metadata && best.candidate.metadata.cover_url) || '', raw_format: doc.format },
        lines: (doc.lines || []).map((l) => ({ startMs: l.startMs, endMs: l.endMs, text: l.text, translation: l.translation || '', romanization: l.romanization || '', background: !!l.background, words: l.words || [] })),
        attempts,
        alternatives: results.slice(1, 6).map((r) => ({ source: r.source, sourceName: r.sourceName, matchScore: Number(r.matchScore.toFixed(4)), quality: r.profile.quality, title: r.candidate.title, artists: r.candidate.artists, remoteId: r.candidate.remoteId, profile: { hasRealLyrics: r.profile.hasRealLyrics, timelineHealthy: r.profile.timelineHealthy, bodyComplete: r.profile.bodyComplete, timingCoverageBucket: r.profile.timingCoverageBucket, endTimingCoverageBucket: r.profile.endTimingCoverageBucket, anomalyBucket: r.profile.anomalyBucket } }))
      };
      this.sanitizeResult(out);
      out.lrc = T.documentToLrc(doc, { title: out.candidate.title, artist: (out.candidate.artists || []).join(' / '), album: out.candidate.album });
      await this.writeCache(key, out);
      return out;
    })();
    this._inflight.set(key, task);
    try {
      const result = await task;
      return this.sanitizeResult(result);
    } finally { if (this._inflight.get(key) === task) this._inflight.delete(key); }
  }
  /**
   * 手动检索（不抓歌词正文）：返回每个源通过/未通过匹配门槛的候选列表
   */
  async search(input, options) {
    const opts = options || {};
    const query = buildQuery(input);
    if (!query.title.trim()) return { ok: false, error: '缺少歌名', query, results: [] };
    const sources = normalizeSourceList(opts.sources);
    const providers = this.ensureProviders();
    const keywords = opts.keyword ? [String(opts.keyword)] : searchQueries(query);
    const limit = Math.max(1, Math.min(30, opts.limit || 10));
    const sourceList = opts.source ? [aliases[String(opts.source).toLowerCase()] || String(opts.source).toLowerCase()].filter((id) => providers[id]) : P.DISPATCH_ORDER.filter((id) => sources.includes(id));
    if (opts.includeMetadata === false) {
      const idx = sourceList.indexOf('musicbrainz');
      if (idx >= 0) sourceList.splice(idx, 1);
    }
    const results = await Promise.all(sourceList.map(async (id) => {
      const provider = providers[id];
      const started = Date.now();
      if (provider.available === false) return { source: id, name: provider.name, candidates: [], count: 0, error: provider.note, status: 'unavailable', durationMs: 0 };
      try {
        const all = [];
        const seen = new Set();
        for (const kw of keywords) {
          let list = [];
          try { list = await provider.search(query, kw, limit); } catch (e) { if (!all.length) throw e; }
          for (const c of (list || [])) {
            if (!c || !c.remoteId) continue;
            const k = String(c.remoteId);
            if (seen.has(k)) continue;
            seen.add(k); all.push(c);
          }
          if (all.length >= limit * 2) break;
        }
        const scoredAll = all.map((c) => T.scoreCandidate(query, c)).sort(T.compareScores);
        const eligible = scoredAll.filter((s) => s.passesAutomaticGate);
        const ranked = (eligible.length ? eligible : scoredAll).slice(0, limit);
        const decision = T.decide(query, all);
        return {
          source: id, name: provider.name, providerAvailable: true, status: 'ok', count: all.length, durationMs: Date.now() - started,
          autoPick: decision.winner ? { remoteId: decision.winner.candidate.remoteId, score: Number(decision.winner.score.toFixed(4)), title: decision.winner.candidate.title, artists: decision.winner.candidate.artists } : null,
          ambiguous: decision.ambiguous,
          candidates: ranked.map((s) => ({ ...s.candidate, match: { score: Number(s.score.toFixed(4)), titleScore: Number(s.titleScore.toFixed(3)), artistScore: s.artistScore == null ? null : Number(s.artistScore.toFixed(3)), durationScore: s.durationScore, sameRecording: s.sameRecording, passesAutomaticGate: s.passesAutomaticGate, versionConflict: s.versionConflict, artistConflict: s.artistConflict } }))
        };
      } catch (e) {
        return { source: id, name: provider.name, providerAvailable: true, status: e && e.code === 'TIMEOUT' ? 'timeout' : 'error', candidates: [], count: 0, error: e.message || String(e), durationMs: Date.now() - started };
      }
    }));
    results.sort((a, b) => P.DISPATCH_ORDER.indexOf(a.source) - P.DISPATCH_ORDER.indexOf(b.source));
    return { ok: true, query, queries: searchQueries(query), results };
  }
  /**
   * 抓取指定候选的歌词正文（候选来自 search 返回的对象，至少含 source/remoteId/context/title/artists）
   */
  async fetch(candidateInput, options) {
    const opts = options || {};
    const cand = candidateInput || {};
    const providerId = aliases[String(cand.source || '').toLowerCase()] || String(cand.source || '').toLowerCase();
    const providers = this.ensureProviders();
    const provider = providers[providerId];
    if (!provider) return { ok: false, error: `未知歌词源：${cand.source}` };
    if (provider.available === false) return { ok: false, error: provider.note || '此源当前不可用' };
    if (!provider.hasLyrics) return { ok: false, error: 'MusicBrainz 仅提供元数据，不提供歌词正文' };
    if (cand.remoteId == null || cand.remoteId === '') return { ok: false, error: '缺少 remoteId' };
    const candidate = {
      source: providerId, remoteId: String(cand.remoteId), title: String(cand.title || ''), artists: Array.isArray(cand.artists) ? cand.artists.map(String) : T.splitArtists(cand.artists || ''),
      album: String(cand.album || ''), durationMs: cand.durationMs || null, qualityHint: cand.qualityHint || 'line_synced',
      externalIds: cand.externalIds || {}, context: cand.context || {}, metadata: cand.metadata || {}
    };
    const query = buildQuery({ title: opts.title || candidate.title, artists: opts.artists || candidate.artists, album: opts.album || candidate.album, durationMs: opts.durationMs || candidate.durationMs });
    try {
      const doc = await timeoutPromise(provider.fetch(candidate), opts.providerTimeoutMs || this.providerTimeoutMs, provider.name);
      if (!doc || !doc.lines || !doc.lines.length) return { ok: false, error: '未取到歌词内容', source: providerId };
      const cleaned = T.cleanContent(doc, candidate);
      if (!cleaned) return { ok: false, error: '歌词清洗后为空', source: providerId };
      const profile = T.buildProfile(cleaned, query.durationMs);
      const match = T.scoreCandidate(query, candidate);
      const out = {
        ok: true, found: true, source: providerId, sourceName: provider.name, cached: false,
        candidate: { ...candidate, context: undefined },
        match: { score: Number(match.score.toFixed(4)), sameRecording: match.sameRecording, passesAutomaticGate: match.passesAutomaticGate },
        quality: profile.quality, profile,
        metadata: { ...(cleaned.metadata || {}), source: provider.name },
        lines: cleaned.lines.map((l) => ({ startMs: l.startMs, endMs: l.endMs, text: l.text, translation: l.translation || '', romanization: l.romanization || '', background: !!l.background, words: l.words || [] })),
        docMeta: { format: cleaned.format, lineCount: cleaned.lines.length }
      };
      out.lrc = T.documentToLrc(cleaned, { title: candidate.title, artist: candidate.artists.join(' / '), album: candidate.album });
      return out;
    } catch (e) { return { ok: false, error: e.message || String(e), source: providerId }; }
  }
  sources() {
    const providers = this.ensureProviders();
    return P.DISPATCH_ORDER.map((id, i) => {
      const p = providers[id];
      const meta = P.SOURCE_META.find((s) => s.id === id) || {};
      return { id, name: p ? p.name : meta.name || id, description: meta.desc || '', dispatchOrder: i + 1, priority: p ? p.priority : null, hasLyrics: p ? p.hasLyrics !== false : meta.hasLyrics !== false, available: !(p && p.available === false), note: (p && p.note) || '', defaultEnabled: P.DISPATCH_ORDER.indexOf(id) < 4 ? true : false };
    });
  }
}

module.exports = { OnlineLyricsResolver, ALL_LYRIC_SOURCES, DISPATCH_ORDER: P.DISPATCH_ORDER, SOURCE_META: P.SOURCE_META, buildQuery, searchQueries, normalizeSourceList, parseFilenameArtists, sourceDisplayName };