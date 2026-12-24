/* ============================================================================
 * Melody Studio Pro — 导出引擎
 * 混缩成品（WAV / MP3 / FLAC / M4A / Ogg / Opus，含内嵌歌词与封面）
 * 分轨导出 · 歌词导出（LRC/A2/SRT/VTT/TTML/YRC/QRC/TXT）· 选区/片段导出 · 工程打包（文件夹 + zip）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;
  const F = MS.lyricFmt;

  const api = () => window.api;
  const J = (...a) => window.api.pathAPI.join(...a);

  const EXP = {
    _ff: null,

    /** 检测 ffmpeg → {exists, path} */
    async ensureFfmpeg() {
      if (this._ff) return this._ff;
      let p = null;
      try { p = await window.api.audio.detectFfmpeg(); } catch { p = null; }
      this._ff = { exists: !!p, path: p || '' };
      return this._ff;
    },

    safeName(s) {
      return String(s == null ? '' : s).replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || '未命名';
    },

    _prog(message, percent) { MS.bus.emit('export:progress', { stage: 'export', message, percent }); },

    /* ------------------------------ 歌词 → 标签元数据 ------------------------------ */
    lyricRange() {
      const p = S.project;
      const end = A.contentEnd ? A.contentEnd() : 0;
      return { total: Math.max(0.01, +end || 0) };
    },

    buildSylt() {
      const p = S.project;
      const out = [];
      for (const l of F.sorted(p.lyrics)) {
        if (l.start == null) continue;
        const startMs = Math.round(l.start * 1000);
        if (l.words && l.words.length > 1) {
          for (const w of l.words) {
            const t = Math.round((l.start + (w.t || 0)) * 1000);
            if (w.text && w.text.trim()) out.push({ text: w.text, time: Math.max(0, t) });
          }
        } else if (l.text) {
          out.push({ text: l.text, time: Math.max(0, startMs) });
        }
        if (l.trans) out.push({ text: ' / ' + l.trans, time: Math.max(0, Math.round(((l.end != null ? l.end : l.start + 1.5)) * 1000)) });
      }
      out.sort((a, b) => a.time - b.time);
      return out;
    },

    buildTagMeta({ sylt = false, ttml = false, txxx = false, lyricMode = null } = {}) {
      const p = S.project, m = p.meta || {};
      const range = this.lyricRange();
      // 「未命名工程」只是空白工程的占位名，绝不能当作歌曲标题写进文件标签
      const isPlaceholder = (v) => !v || String(v).trim() === '' || String(v).trim() === '未命名工程';
      const rawTitle = isPlaceholder(m.title) ? (isPlaceholder(p.name) ? '' : p.name) : m.title;
      const parsed = MS.meta ? MS.meta.splitArtistTitle(rawTitle, m.artist || '') : { title: rawTitle, artist: m.artist || '' };
      const metaTitle = parsed.title || '';
      const metaArtist = parsed.artist || (MS.meta ? MS.meta.stripV0(m.artist) : (m.artist || ''));
      const lrcText = F.serialize(p.lyrics, 'lrc', { meta: { title: metaTitle, artist: metaArtist, album: m.album, by: m.composer }, bilingual: true, total: range.total, withMeta: true });
      const plain = F.plainText(p.lyrics, { bilingual: true });
      const wantSylt = sylt || lyricMode === 'lrc+sylt';
      const wantTtml = ttml || lyricMode === 'ttml';
      const out = {
        // title 留空时，写回引擎会沿用源文件已有标题或文件名，而不是覆盖成占位名
        title: metaTitle || '', artist: metaArtist || '', album: MS.meta ? MS.meta.stripV0(m.album) : (m.album || ''), year: m.year || '', genre: m.genre || '',
        track: m.track || '', albumArtist: m.albumArtist || '', composer: m.composer || '', comment: m.comment || '',
        cover: m.cover !== undefined ? (m.cover || '') : undefined,
        lyrics: { lrc: lrcText, plain, writeTxxx: !!txxx }
      };
      if (wantSylt) out.lyrics.sylt = this.buildSylt();
      if (wantTtml) out.lyrics.ttml = F.serialize(p.lyrics, 'ttml', { meta: { title: metaTitle, artist: m.artist }, bilingual: true, words: true, total: range.total });
      return out;
    },

    /** 仅用给定歌词行构造写入标签的 meta（批量自动打轴写回某首歌时用，不引用当前工程元信息/歌词） */
    buildTagMetaFromLines(linesIn, { sylt = true, ttml = false, txxx = true, meta = {} } = {}) {
      const made = (linesIn || []).map((l) => F.makeLine(l));
      const total = made.reduce((mx, l) => Math.max(mx, (l.end != null ? l.end : (l.start || 0) + 3)), 0) || 1;
      const m = meta || {};
      if (MS.meta) MS.meta.cleanMeta(m);
      const lrcText = F.serialize(made, 'lrc', { meta: { title: m.title || '', artist: m.artist || '', album: m.album || '', by: m.composer || '' }, bilingual: true, total, withMeta: true });
      const plain = F.plainText(made, { bilingual: true });
      const out = { lyrics: { lrc: lrcText, plain, writeTxxx: !!txxx } };
      if (sylt) {
        const entries = [];
        for (const l of F.sorted(made)) {
          if (l.start == null) continue;
          if (l.words && l.words.length > 1) {
            for (const w of l.words) { const t = Math.round((l.start + (w.t || 0)) * 1000); if (w.text && w.text.trim()) entries.push({ text: w.text, time: Math.max(0, t) }); }
          } else if (l.text) entries.push({ text: l.text, time: Math.max(0, Math.round(l.start * 1000)) });
        }
        out.lyrics.sylt = entries;
      }
      if (ttml) out.lyrics.ttml = F.serialize(made, 'ttml', { meta: { title: m.title || '', artist: m.artist || '' }, bilingual: true, words: true, total });
      return out;
    },

    /**
     * 写回前用源文件标签同步歌曲属性：清理标题里的 (V0) / 歌手前缀，并补齐 meta 中为空的属性。
     * 这样旧版本写进去的脏标题（如 “BY2 - 凑热闹 (V0)”）会在下一次写回时被纠正为 “凑热闹”。
     */
    syncMetaWithSource(meta, srcInfo, pth) {
      if (!MS.meta) return meta;
      const src = MS.meta.fromSource((srcInfo && srcInfo.ok) ? srcInfo : { ok: true, tags: {} }, pth || '');
      for (const k of ['title', 'artist', 'album', 'year', 'genre', 'composer', 'comment', 'track', 'albumArtist']) {
        if (!meta[k] && src[k]) meta[k] = src[k];
      }
      if (meta.title) meta.title = MS.meta.cleanTitle(meta.title, meta.artist || src.artist);
      if (meta.artist) meta.artist = MS.meta.stripV0(meta.artist);
      if (!meta.artist && src.artist) meta.artist = src.artist;
      if (meta.album) meta.album = MS.meta.stripV0(meta.album);
      return meta;
    },

    /** 把一次对齐结果（不依赖当前工程）写回源音频文件：保留原标签、清理脏标题、缺失属性在线补全、事务式原子替换 */
    async writeResultBack(assetPath, lines, opts = {}) {
      if (!assetPath) return { ok: false, error: '音频没有本地路径' };
      try {
        const srcInfo = await window.api.tags.read(assetPath);
        if (srcInfo && srcInfo.writable === false) return { ok: false, error: '该文件格式为只读，无法写回' };
        const meta = this.buildTagMetaFromLines(lines, { sylt: opts.sylt !== false, ttml: !!opts.ttml, txxx: opts.txxx !== false });
        this.syncMetaWithSource(meta, srcInfo, assetPath);
        let enriched = null;
        if (opts.onlineMeta !== false) {
          try { enriched = await this.enrichTagMetaFromOnline(meta, srcInfo && srcInfo.ok ? srcInfo : { tags: {} }, { path: assetPath, duration: opts.duration || 0 }); } catch {}
        }
        if (MS.meta) { meta.title = MS.meta.stripV0(meta.title); meta.artist = MS.meta.stripV0(meta.artist); }
        const wr = await window.api.tags.write(assetPath, assetPath, meta);
        if (!wr || !wr.ok) return { ok: false, error: (wr && wr.error) || '写入失败' };
        return {
          ok: true, path: assetPath, verified: !!wr.verified, hasLyrics: !!wr.hasLyrics, lyricCount: wr.lyricCount || 0,
          tags: wr.tags || {}, onlineMeta: enriched && enriched.enriched ? { fields: enriched.fields, source: enriched.source || '' } : null
        };
      } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    },

    /**
     * 用 SPW-Lyrics 在线元数据源补全缺失的歌曲属性 / 封面（标题 / 歌手 / 专辑 / 年份 / 封面）。
     * 仅在工程与源文件都没有对应信息时补全，不覆盖已有值；失败静默返回原 meta。
     */
    async enrichTagMetaFromOnline(meta, srcInfo, assetInfo) {
      try {
        const bridge = window.api && window.api.onlineLyrics;
        if (!bridge || typeof bridge.resolve !== 'function') return { meta, enriched: false, fields: [] };
        const st = (srcInfo && srcInfo.tags) || {};
        const pth = (assetInfo && assetInfo.path) || '';
        const hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== '';
        const srcClean = MS.meta ? MS.meta.fromSource((srcInfo && srcInfo.ok) ? srcInfo : { ok: true, tags: {} }, pth) : { title: st.title || '', artist: st.artist || '', album: st.album || '', year: st.year || '' };
        const curTitle = MS.meta ? MS.meta.stripV0(MS.meta.cleanTitle(meta.title || '', meta.artist || srcClean.artist || '')) : (meta.title || '');
        const curArtist = MS.meta ? MS.meta.stripV0(meta.artist || '') : (meta.artist || '');
        const needTitle = !hasVal(curTitle);
        const needArtist = !hasVal(curArtist);
        const needAlbum = !hasVal(meta.album);
        const needYear = !hasVal(meta.year);
        const needCover = !meta.cover && !(srcInfo && srcInfo.cover);
        if (!(needTitle || needArtist || needAlbum || needYear || needCover)) return { meta, enriched: false, fields: [] };
        let t = curTitle || srcClean.title || '';
        let ar = curArtist || srcClean.artist || '';
        if (!t && pth) {
          const fn = MS.meta ? MS.meta.parseFilename(pth) : { title: '', artist: '' };
          t = fn.title || ''; ar = ar || fn.artist || '';
        }
        if (!t) return { meta, enriched: false, fields: [] };
        const q = { title: MS.meta ? MS.meta.stripV0(t) : t, artist: ar, album: meta.album || srcClean.album || '' };
        if (assetInfo && assetInfo.duration > 0) q.durationMs = Math.round(assetInfo.duration * 1000);
        if (pth) q.path = pth;
        const r = await bridge.resolve(q, { cache: true, totalTimeoutMs: 12000 });
        if (!r || !r.found) return { meta, enriched: false, fields: [] };
        const c = r.candidate || {}, md = r.metadata || {};
        const filled = [];
        const cleanField = (v) => (MS.meta ? MS.meta.stripV0(v) : String(v || ''));
        if (needTitle && c.title) { meta.title = cleanField(c.title); filled.push('title'); }
        if (needArtist && Array.isArray(c.artists) && c.artists.length) { meta.artist = cleanField(c.artists.join(' / ')); filled.push('artist'); }
        if (needAlbum && c.album) { meta.album = cleanField(c.album); filled.push('album'); }
        if (needYear && (md.date || c.year)) { const y = String(md.date || c.year).match(/\d{4}/); if (y) { meta.year = y[0]; filled.push('year'); } }
        if (needCover && md.cover_url && typeof bridge.fetchCover === 'function') {
          const cr = await bridge.fetchCover(md.cover_url);
          if (cr && cr.ok && cr.dataUrl) { meta.cover = cr.dataUrl; filled.push('cover'); }
        }
        return { meta, enriched: filled.length > 0, fields: filled, source: r.sourceName || r.source || '' };
      } catch { return { meta, enriched: false, fields: [] }; }
    },

    /* ------------------------------ 范围参数 ------------------------------ */
    _rangeOpts(extra, fromIn, toIn, onlyIn) {
      const p = S.project;
      const endAll = Math.max(0.01, A.contentEnd ? A.contentEnd() : 0);
      let from = fromIn, to = toIn, only = onlyIn;
      if (from == null && to == null && extra && extra.range) { from = extra.range.from; to = extra.range.to; only = extra.range.source === 'clips' ? extra.range.trackIds : null; }
      if (from == null) from = 0;
      if (to == null) to = endAll;
      to = Math.min(to, Math.max(endAll, to)); // 允许选区略超过内容
      const dur = to - from;
      if (!(dur > 0.05)) throw new Error('导出范围为空：工程里没有音频内容，或选区无效');
      return { from, to, dur, only: only && only.length ? only : null, sampleRate: +extra.sampleRate || 44100 };
    },

    async _renderAndEncode({ outPath, format, bitrate, sampleRate, from, to, only, embed, lyricMode, embedCover, meta = {} }) {
      const p = S.project;
      const sr = format === 'wav' ? Math.min(48000, sampleRate || 44100) : 44100;
      this._prog('正在离线混缩音频…');
      const buf = await A.renderOffline({ sampleRate: sr, from, to, onlyTrackIds: only });
      this._prog('正在封装音频数据…');
      const wav = MS.wav.encode(buf, { sampleRate: sr });
      const tmpWav = await window.api.audio.tempFile(wav, 'wav');
      if (!tmpWav || !tmpWav.ok) throw new Error('无法创建临时文件');
      const title = (p.meta.title && String(p.meta.title).trim() !== '未命名工程') ? p.meta.title
        : (p.name && String(p.name).trim() !== '未命名工程') ? p.name
          : (window.api.pathAPI.basename(outPath, window.api.pathAPI.extname(outPath)) || '');
      if (format === 'wav') {
        const r = await window.api.audio.writeWav(outPath, wav);
        if (!r || !r.ok) throw new Error('写入 WAV 失败');
      } else {
        const ff = await this.ensureFfmpeg();
        if (!ff.exists) throw new Error('未检测到 ffmpeg，无法导出该格式（可导出 WAV）');
        this._prog('正在编码 ' + String(format).toUpperCase() + '…');
        const r = await window.api.audio.exportAudio({ wavPath: tmpWav.path, format, bitrate, sampleRate: sr, outPath, meta: { title } });
        if (!r || !r.ok) throw new Error((r && r.error) || 'ffmpeg 编码失败');
      }
      // 写入标签 / 内嵌歌词 / 封面
      if (embed || meta.forceTags) {
        try {
          // 先把已编码的输出复制为临时源，再写回目标路径
          const srcBytes = await window.api.readFile(outPath);
          const tmpSrc = await window.api.audio.tempFile(srcBytes, format || 'mp3');
          const tagMeta = this.buildTagMeta({ lyricMode, ttml: lyricMode === 'ttml', sylt: lyricMode === 'lrc+sylt' });
          tagMeta.title = tagMeta.title || title;
          if (embedCover === false) tagMeta.cover = undefined;
          if (!embedCover) tagMeta.cover = undefined;
          this._prog('正在写入内嵌歌词与歌曲信息…');
          const wr = await window.api.tags.write(tmpSrc.path, outPath, tagMeta);
          if (wr && wr.ok === false) console.warn('tags.write failed:', wr.error);
        } catch (e) { console.warn('嵌入标签失败（不影响音频文件）', e); MS.toast('音频已导出，但内嵌标签写入失败：' + (e && e.message ? e.message : e), 'warn', 3600); }
      }
      try { await window.api.deleteFile(tmpWav.path); } catch {}
      return { ok: true, outPath, duration: to - from };
    },

    /** 导出混缩成品 WAV（可内嵌标签） */
    async exportMixWav(outPath, extra = {}) {
      try {
        const r = this._rangeOpts(extra);
        const embed = !!(extra.embedLyrics || extra.embedCover);
        return await this._renderAndEncode({ outPath, format: 'wav', bitrate: '', sampleRate: r.sampleRate, from: r.from, to: r.to, only: r.only, embed, lyricMode: extra.lyricMode, embedCover: extra.embedCover });
      } catch (e) { console.error(e); return { ok: false, error: e && e.message ? e.message : String(e) }; }
    },

    /** 导出混缩成品（任意受支持格式） */
    async exportMixTo(outPath, extra = {}) {
      try {
        const r = this._rangeOpts(extra);
        const embed = !!(extra.embedLyrics || extra.embedCover);
        return await this._renderAndEncode({ outPath, format: extra.format || 'mp3', bitrate: extra.bitrate, sampleRate: r.sampleRate || extra.sampleRate, from: r.from, to: r.to, only: r.only, embed, lyricMode: extra.lyricMode, embedCover: extra.embedCover });
      } catch (e) { console.error(e); return { ok: false, error: e && e.message ? e.message : String(e) }; }
    },

    /** 兼容旧调用：弹出保存框后导出 */
    async exportSelection(outPath, fmt = 'wav', extra = {}) {
      if (fmt === 'wav') return this.exportMixWav(outPath, extra);
      return this.exportMixTo(outPath, { ...extra, format: fmt });
    },

    /* ------------------------------ 分轨导出 ------------------------------ */
    async exportStems(dir, { format } = {}) {
      const p = S.project;
      const fmt = format || (S.settings.export && S.settings.export.stemFormat) || 'wav';
      const ff = await this.ensureFfmpeg();
      if (fmt !== 'wav' && !ff.exists) return { ok: false, error: '导出 ' + fmt + ' 分轨需要 ffmpeg，请改用 WAV' };
      const endAll = Math.max(0.01, A.contentEnd ? A.contentEnd() : 0);
      const tracks = p.tracks.filter((t) => (t.type === 'audio' && p.clips.some((c) => c.trackId === t.id)) || (t.type === 'midi' && p.midiClips.some((c) => c.trackId === t.id)));
      if (!tracks.length) return { ok: false, error: '没有包含片段的音轨' };
      const base = this.safeName(p.meta.title || p.name || '工程');
      const usedNames = new Set();
      const files = [];
      for (let i = 0; i < tracks.length; i++) {
        const tr = tracks[i];
        this._prog(`分轨 ${i + 1}/${tracks.length}：${tr.name}`, Math.round((i / tracks.length) * 100));
        try {
          const buf = await A.renderOffline({ sampleRate: 44100, from: 0, to: endAll, onlyTrackIds: [tr.id] });
          let fname = `${base} - ${this.safeName(tr.name)}`;
          let k = 2; while (usedNames.has(fname.toLowerCase())) fname = `${base} - ${this.safeName(tr.name)} (${k++})`;
          usedNames.add(fname.toLowerCase());
          const outPath = J(dir, `${fname}.${fmt}`);
          const wav = MS.wav.encode(buf, { sampleRate: 44100 });
          if (fmt === 'wav') {
            const r = await window.api.audio.writeWav(outPath, wav);
            if (!r || !r.ok) throw new Error('写入失败');
          } else {
            const tmp = await window.api.audio.tempFile(wav, 'wav');
            const r = await window.api.audio.exportAudio({ wavPath: tmp.path, format: fmt, bitrate: fmt === 'mp3' ? '320k' : '', sampleRate: 44100, outPath, meta: { title: `${p.meta.title || p.name} - ${tr.name}` } });
            if (!r || !r.ok) throw new Error((r && r.error) || '编码失败');
            try { await window.api.deleteFile(tmp.path); } catch {}
          }
          files.push(outPath);
        } catch (e) { console.error('stem failed', tr.name, e); MS.toast(`分轨「${tr.name}」导出失败：${e.message || e}`, 'error', 3600); }
      }
      this._prog('分轨导出完成');
      return { ok: files.length > 0, count: files.length, files };
    },

    /* ------------------------------ 歌词文件导出 ------------------------------ */
    async exportLyric(format, { bilingual = true, withMeta = true } = {}) {
      const p = S.project;
      if (!p.lyrics || !p.lyrics.length) { MS.toast('还没有歌词可以导出', 'warn'); return { ok: false }; }
      const info = F.FORMATS[format];
      if (!info) { MS.toast('不支持的歌词格式：' + format, 'warn'); return { ok: false }; }
      const end = A.contentEnd ? A.contentEnd() : 0;
      const meta = { title: p.meta.title || p.name, artist: p.meta.artist, album: p.meta.album, by: p.meta.composer, offset: 0 };
      let text;
      try {
        text = F.serialize(p.lyrics, format, { meta, bilingual, words: format === 'a2' || format === 'ttml' || format === 'yrc' || format === 'qrc', total: Math.max(0.01, end || 0), withMeta });
      } catch (e) { MS.toast('生成歌词文本失败：' + e.message, 'error'); return { ok: false }; }
      const base = this.safeName(p.meta.title || p.name || '歌词');
      const ext = info.ext || (format === 'a2' ? 'lrc' : 'txt');
      const out = await window.api.saveDialog({ title: `导出 ${info.label}`, defaultPath: `${base}.${ext}`, filters: [{ name: info.label, extensions: [ext] }] });
      if (!out) return { ok: false, canceled: true };
      try {
        // 带 BOM 让 Windows 记事本正确识别 UTF-8（SRT 也兼容）
        const r = await window.api.writeText(out, text);
        if (r && r.ok === false) throw new Error(r.error || '写入失败');
        MS.toast(`歌词已导出 → ${window.api.pathAPI.basename(out)}`, 'success', 2600);
        window.api.showItem(out);
        return { ok: true, path: out };
      } catch (e) { MS.toast('写入歌词文件失败：' + (e.message || e), 'error'); return { ok: false }; }
    },

    /* ------------------------------ 单个片段 / 选区导出 ------------------------------ */
    async exportClipAudio(clip, format = 'wav') {
      if (!clip) return { ok: false };
      const p = S.project;
      const base = this.safeName(clip.name || (S.assets.find((a) => a.id === clip.assetId) || {}).name || '片段');
      const ff = await this.ensureFfmpeg();
      const fmt = format !== 'wav' && !ff.exists ? 'wav' : format;
      const out = await window.api.saveDialog({ title: '导出片段音频', defaultPath: `${base}.${fmt}`, filters: [{ name: fmt.toUpperCase() + ' 音频', extensions: [fmt] }] });
      if (!out) return { ok: false, canceled: true };
      const from = clip.start, to = clip.start + clip.duration;
      const res = fmt === 'wav'
        ? await this.exportMixWav(out, { range: { from, to, source: 'clips', trackIds: [clip.trackId] }, embedLyrics: false, embedCover: false })
        : await this.exportMixTo(out, { format: fmt, bitrate: '320k', sampleRate: 44100, range: { from, to, source: 'clips', trackIds: [clip.trackId] }, embedLyrics: false });
      if (res.ok) {
        MS.toast('片段已导出 → ' + window.api.pathAPI.basename(out), 'success', 2400);
        window.api.showItem(out);
      } else MS.toast('导出失败：' + res.error, 'error', 4000);
      return res;
    },

    /* ------------------------------ 工程打包 ------------------------------ */
    async packageProject() {
      const p = S.project;
      let parent = S.projectDir || '';
      if (!parent) {
        const info = S.appInfo || {};
        parent = info.userData || '';
      }
      const base = this.safeName(p.meta.title || p.name || '工程');
      const parentDir = await window.api.chooseDir(parent);
      if (!parentDir) return false;
      const dir = J(parentDir, base);
      try {
        await window.api.mkdir(J(dir, 'media'));
        const used = new Set(['mep']);
        const files = [];
        const assetEntries = [];
        const need = new Set(p.clips.map((c) => c.assetId));
        for (const a of S.assets) {
          const ext = (a.ext || 'wav').toLowerCase();
          let fname = this.safeName(a.name) + '.' + ext;
          let k = 2; while (used.has(fname.toLowerCase())) fname = this.safeName(a.name) + ` (${k++}).` + ext;
          used.add(fname.toLowerCase());
          let src = a.path && await window.api.exists(a.path) ? a.path : null;
          let data = null;
          if (!src) {
            if (a.data) data = a.data;
            else if (A.buffers.has(a.id)) { data = MS.wav.encode(A.buffers.get(a.id), { sampleRate: A.buffers.get(a.id).sampleRate }); }
            else if (!need.has(a.id)) { /* 未使用且无数据：跳过 */ continue; }
          }
          if (src || data) { assetEntries.push({ fileName: fname, src: src || undefined, data: data || undefined }); files.push({ assetId: a.id, fileName: fname }); }
        }
        const json = (MS.projectIO && MS.projectIO.serializeProject ? MS.projectIO.serializeProject() : this.serializeProject());
        json.assets = json.assets.map((a) => {
          const f = files.find((x) => x.assetId === a.id);
          if (!f) return null;
          return { ...a, path: 'media/' + f.fileName, relPath: 'media/' + f.fileName };
        }).filter(Boolean);
        json.name = p.name;
        const r = await window.api.project.package({ dir, name: base, json, assets: assetEntries });
        if (!r || !r.ok) throw new Error((r && r.error) || '打包失败');
        MS.toast('工程已打包 → ' + dir, 'success', 3200);
        window.api.showItem(r.mepPath);
        const doZip = await MS.confirm('打包完成', `已生成文件夹「${base}」，包含工程文件与 ${files.length} 个音频素材。\n${dir}\n\n是否同时压缩为 .zip 方便发送给朋友？`, { icon: 'export', okText: '压缩为 ZIP', cancelText: '不用了' });
        if (doZip) {
          const zipOut = await window.api.saveDialog({ title: '保存 ZIP 压缩包', defaultPath: J(parentDir, `${base}.zip`), filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }] });
          if (zipOut) {
            const zr = await window.api.project.zip(dir, zipOut);
            if (zr && zr.ok) { MS.toast('已生成：' + window.api.pathAPI.basename(zipOut), 'success', 3200); window.api.showItem(zipOut); }
            else MS.toast('压缩失败：' + ((zr && zr.error) || ''), 'error', 3600);
          }
        }
        return true;
      } catch (e) {
        console.error(e);
        MS.toast('打包失败：' + (e && e.message ? e.message : e), 'error', 4600);
        return false;
      }
    },
  };

  MS.exporter = EXP;
})();