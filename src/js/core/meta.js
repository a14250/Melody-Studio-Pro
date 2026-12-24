/* ============================================================================
 * Melody Studio Pro — 歌曲元信息清洗与自动填充
 * - 清理标题/文件名中的 (V0) / （V0） / [V0] / 【V0】 等版本脏后缀
 * - 拆分 “歌手 - 歌名” 组合标题，避免把歌手前缀写进歌名
 * - 导入、读取内嵌歌词、全自动打轴后自动把歌曲信息填入右侧「工程 · 歌曲信息」
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const S = MS.state;

  const PLACEHOLDER = '未命名工程';
  const V0_TAIL = /\s*[\(\[（【]\s*V0\s*[\)\]）】]\s*$/i;
  const V0_HEAD = /^\s*[\(\[（【]\s*V0\s*[\)\]）】]\s*/i;
  const LYRICS_TAIL = /[_\-\s]*with\s*lyrics(?:[_\-\s]*\d+)?\s*$/i;

  function str(v) { return v == null ? '' : String(v).trim(); }
  function normalizeKey(s) { return str(s).toLowerCase().replace(/[\s·・•._\-–—－'’"]/g, ''); }
  const isPlaceholder = (v) => { const t = str(v); return !t || t === PLACEHOLDER; };

  /** 去掉标题末尾的 (V0) 版本标记（不影响 (Live) 等正常内容） */
  function stripV0(v) {
    let s = str(v);
    let prev;
    do { prev = s; s = s.replace(V0_TAIL, '').replace(V0_HEAD, '').trim(); } while (s !== prev);
    return s;
  }

  /** 只拆分 “歌手 - 歌名”：左侧与已知歌手一致，或没有歌手信息时把左侧当歌手 */
  function splitArtistTitle(text, knownArtist) {
    let title = stripV0(text);
    let artist = stripV0(knownArtist);
    const m = title.match(/^(.{1,48}?)\s*[-–—－]\s*(.{1,120})$/);
    if (m) {
      const left = m[1].trim(), right = m[2].trim();
      if (artist && normalizeKey(left) === normalizeKey(artist)) title = right;
      else if (artist && normalizeKey(right) === normalizeKey(artist)) title = left;
      else if (!artist) { artist = left; title = right; }
    }
    return { title: stripV0(title), artist: stripV0(artist) };
  }

  /** 清洗组合后的标题/歌手（清理 V0 与重复的歌手前缀） */
  function cleanMeta(meta) {
    const m = meta || {};
    const parsed = splitArtistTitle(m.title || '', m.artist || '');
    if (parsed.title) m.title = parsed.title;
    if (parsed.artist && !str(m.artist)) m.artist = parsed.artist;
    else if (m.artist) m.artist = stripV0(m.artist);
    return m;
  }

  function cleanTitle(title, artist) { return splitArtistTitle(title || '', artist || '').title; }

  /** 文件名 → 清理后的显示名（去掉 (V0) / withLyrics 等后缀，不改变磁盘文件名） */
  function cleanFilename(name) {
    let s = stripV0(name);
    s = s.replace(LYRICS_TAIL, '').trim();
    return stripV0(s) || str(name);
  }

  /** 从文件名推断 { artist, title } */
  function parseFilename(pth) {
    let base = '';
    try {
      const api = window.api;
      if (api && api.pathAPI) base = api.pathAPI.basename(pth || '', api.pathAPI.extname(pth || ''));
    } catch {}
    if (!base) base = str(pth).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
    base = base.replace(LYRICS_TAIL, '').trim();
    const parsed = splitArtistTitle(base, '');
    return { title: stripV0(parsed.title), artist: stripV0(parsed.artist), base: stripV0(base) };
  }

  function normalizeYear(v) {
    const m = str(v).match(/\d{4}/);
    return m ? m[0] : str(v);
  }

  /** 源文件标签 / 文件名 → 干净且完整的歌曲信息 */
  function fromSource(srcInfo, pth) {
    const t = (srcInfo && srcInfo.tags) || {};
    const fn = pth ? parseFilename(pth) : { title: '', artist: '', base: '' };
    const rawTitle = str(t.title);
    const rawArtist = str(t.artist || t.albumArtist);
    const parsed = splitArtistTitle(rawTitle, rawArtist);
    const out = {
      title: parsed.title || fn.title || '',
      artist: parsed.artist || fn.artist || '',
      album: stripV0(t.album),
      year: normalizeYear(t.year || t.date),
      genre: str(t.genre),
      composer: str(t.composer),
      comment: str(t.comment),
      track: str(t.track),
      albumArtist: stripV0(t.albumArtist)
    };
    if (srcInfo && srcInfo.cover && srcInfo.cover.dataUrl) out.cover = srcInfo.cover.dataUrl;
    return out;
  }

  /** 在线候选 + 元数据 → 标准歌曲信息 */
  function fromOnline(res) {
    if (!res || !res.found) return null;
    const c = res.candidate || {}, md = res.metadata || {};
    const artists = Array.isArray(c.artists) ? c.artists.filter(Boolean).join(' / ') : str(c.artist || md.artist);
    const year = normalizeYear(md.date || md.year || md.release_date || c.year);
    const out = {
      title: stripV0(c.title || md.title),
      artist: stripV0(artists),
      album: str(c.album || md.album),
      year,
      genre: str(Array.isArray(md.genre) ? md.genre[0] : (md.genre || md.genres)),
      coverUrl: str(md.cover_url || c.cover_url),
      source: str(res.sourceName || res.source)
    };
    for (const k of Object.keys(out)) if (!out[k]) delete out[k];
    return out;
  }

  /**
   * 把歌曲信息合并进目标 meta。
   * onlyEmpty=true 时只补空字段（但会先清理已有标题里的 V0 / 歌手前缀）。
   */
  function mergeInto(meta, src, { onlyEmpty = true, overwriteKeys = [] } = {}) {
    const out = meta || {};
    cleanMeta(out);
    const changed = [];
    const keys = ['title', 'artist', 'album', 'year', 'genre', 'composer', 'comment', 'track', 'albumArtist', 'cover'];
    for (const k of keys) {
      const val = src && src[k];
      if (val == null || val === '') continue;
      if (!onlyEmpty || !str(out[k]) || overwriteKeys.includes(k)) {
        if (out[k] !== val) { out[k] = val; changed.push(k); }
      }
    }
    return changed;
  }

  /** 工程名仍是占位名时，用歌曲标题更新工程名（并返回是否更新） */
  function syncProjectName(project, { onlyPlaceholder = true } = {}) {
    const p = project || (S && S.project);
    if (!p) return false;
    const title = str(p.meta && p.meta.title);
    if (!title) return false;
    if (onlyPlaceholder ? isPlaceholder(p.name) : p.name !== title) {
      if (p.name !== title) { p.name = title; return true; }
    }
    return false;
  }

  function refreshUI({ reveal = false, headers = true } = {}) {
    const p = S && S.project;
    if (!p) return;
    if (MS.app && MS.app.touch) MS.app.touch({ headers });
    if (reveal && MS.inspector) {
      if (MS.inspector.setTab) MS.inspector.setTab('project');
      else MS.inspector.refresh && MS.inspector.refresh();
    } else if (MS.inspector && MS.inspector.refresh) MS.inspector.refresh();
  }

  /** 把清洗后的信息应用到当前工程，并刷新右侧检查器 */
  function applyToProject(meta, { onlyEmpty = true, reveal = false, overwriteKeys = [] } = {}) {
    const p = S && S.project;
    if (!p || !meta) return { changed: [], nameChanged: false };
    p.meta = p.meta || {};
    const changed = mergeInto(p.meta, meta, { onlyEmpty, overwriteKeys });
    const nameChanged = syncProjectName(p);
    if (changed.length || nameChanged) refreshUI({ reveal });
    else if (reveal && MS.inspector && MS.inspector.setTab) MS.inspector.setTab('project');
    return { changed, nameChanged };
  }

  /** 在线补全当前工程歌曲信息（仅补空字段；有封面地址时下载封面） */
  async function enrichProjectOnline({ timeoutMs = 6000, project = null } = {}) {
    const p = project || (S && S.project);
    const meta = p && p.meta;
    if (!meta) return { enriched: false, fields: [] };
    const bridge = window.api && window.api.onlineLyrics;
    if (!bridge || typeof bridge.resolve !== 'function') return { enriched: false, fields: [] };
    const title = stripV0(meta.title);
    if (!title) return { enriched: false, fields: [] };
    const asset = (S.assets || []).find((a) => a && a.path && normTitleMatch(a, meta)) || null;
    const durationMs = asset && asset.duration > 0 ? Math.round(asset.duration * 1000) : null;
    const q = { title, artists: meta.artist || '', album: meta.album || '', durationMs, path: asset ? asset.path : '' };
    let res;
    try { res = await bridge.resolve(q, { cache: true, totalTimeoutMs: timeoutMs }); } catch { return { enriched: false, fields: [] }; }
    if (S && S.project !== p) return { enriched: false, fields: [], stale: true };
    const on = fromOnline(res);
    if (!on) return { enriched: false, fields: [] };
    const fields = [];
    if (on.coverUrl && !meta.cover && typeof bridge.fetchCover === 'function') {
      try { const cr = await bridge.fetchCover(on.coverUrl); if (cr && cr.ok && cr.dataUrl) on.cover = cr.dataUrl; } catch {}
    }
    if (S && S.project !== p) return { enriched: false, fields: [], stale: true };
    // 在线信息不覆盖用户已填内容，只补空
    const merged = mergeInto(p.meta, on, { onlyEmpty: true });
    fields.push(...merged);
    const nameChanged = syncProjectName(p);
    if (fields.length || nameChanged) refreshUI({ reveal: false });
    return { enriched: fields.length > 0, fields, nameChanged, source: on.source || '' };
  }

  function normTitleMatch(asset, meta) {
    if (!asset) return false;
    const fn = parseFilename(asset.path || asset.name || '');
    const a = normalizeKey(fn.title || fn.base || asset.name || '');
    const b = normalizeKey(meta.title || '');
    return !!a && (a === b || a.includes(b) || b.includes(a));
  }

  /** 导入后：读取本地标签并填入右侧；随后在后台用在线源补全空字段（不阻塞导入） */
  async function autofillAsset(asset, { reveal = true, online = true, apply = true } = {}) {
    if (!asset || !asset.path) return { ok: false, fields: [] };
    const p = S && S.project;
    let srcInfo = null;
    try { srcInfo = await window.api.tags.read(asset.path); } catch {}
    const src = fromSource(srcInfo, asset.path);
    if (apply && p && S.project === p) {
      const r = applyToProject(src, { onlyEmpty: true, reveal });
      if (online && window.api && window.api.onlineLyrics) {
        void enrichProjectOnline({ timeoutMs: 6000, project: p }).catch(() => {});
      }
      return { ok: true, ...r, source: src };
    }
    return { ok: true, source: src };
  }

  /** 把对齐/全自动打轴结果里的标签与在线候选合并进工程，并刷新右侧 */
  function applyAlignMeta(res, asset, { reveal = true, online = false } = {}) {
    const p = S && S.project;
    if (!p) return { changed: [], nameChanged: false };
    const st = (res && res.stats) || {};
    const tags = (st.embedded && st.embedded.tags) || {};
    const srcInfo = { ok: true, tags };
    const src = fromSource(srcInfo, (asset && asset.path) || (res && res.path) || '');
    if (res && res.meta && typeof res.meta === 'object') {
      for (const k of ['title', 'artist', 'album', 'year', 'genre', 'composer', 'comment', 'track']) {
        if (res.meta[k]) src[k] = res.meta[k];
      }
      if (res.meta.coverUrl && res.meta.cover) src.cover = res.meta.cover;
    }
    const on = fromOnline({ found: true, candidate: st.online && st.online.candidate, metadata: st.online && st.online.metadata, sourceName: st.online && st.online.sourceName });
    if (on) {
      for (const k of ['title', 'artist', 'album', 'year', 'genre', 'coverUrl']) if (on[k]) src[k] = src[k] || on[k];
    }
    // 对齐时采用候选里的元数据优先补空；已有不覆盖
    const r = applyToProject(src, { onlyEmpty: true, reveal });
    const coverUrl = (res && res.meta && res.meta.coverUrl) || src.coverUrl || (on && on.coverUrl);
    if (coverUrl && window.api && window.api.onlineLyrics && typeof window.api.onlineLyrics.fetchCover === 'function') {
      const p0 = p;
      void (async () => {
        try {
          const cr = await window.api.onlineLyrics.fetchCover(coverUrl);
          if (cr && cr.ok && cr.dataUrl && S.project === p0) applyToProject({ cover: cr.dataUrl }, { onlyEmpty: true, reveal: false });
        } catch {}
      })();
    }
    if (online && window.api && window.api.onlineLyrics) void enrichProjectOnline({ timeoutMs: 6000, project: p }).catch(() => {});
    return r;
  }

  MS.meta = {
    PLACEHOLDER, isPlaceholder, stripV0, splitArtistTitle, cleanTitle, cleanMeta, cleanFilename, parseFilename,
    normalizeYear, fromSource, fromOnline, mergeInto, syncProjectName, applyToProject, enrichProjectOnline,
    autofillAsset, applyAlignMeta
  };
})();