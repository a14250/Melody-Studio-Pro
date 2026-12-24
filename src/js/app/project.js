/* ============================================================================
 * Melody Studio Pro — 工程管理（新建 / 打开 / 保存 / 导入 / 自动快照 / 撤销重做）
 * 以及编辑操作集合 MS.ops（分割 / 复制粘贴 / 反转 / 归一化 / 降噪 / 裁切 / 新建 MIDI 片段…）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;
  const F = MS.lyricFmt;

  const HIST_MAX = 60;
  const hist = { undo: [], redo: [], busy: false };

  /* ==========================================================================
   * 历史记录
   * ======================================================================== */
  function snapshot() { return JSON.stringify(S.project); }

  const APP = {
    checkpoint(label) {
      if (!S.project) return;
      try {
        hist.undo.push({ label: label || '编辑', data: snapshot() });
        if (hist.undo.length > HIST_MAX) hist.undo.shift();
        hist.redo.length = 0;
      } catch (e) { console.warn('checkpoint failed', e); }
      this.refreshUndoUI();
    },

    canUndo() { return hist.undo.length > 0; },
    canRedo() { return hist.redo.length > 0; },

    undo() {
      if (!hist.undo.length) { MS.toast('没有可撤销的操作', 'info', 1400); return; }
      const cur = snapshot();
      const item = hist.undo.pop();
      hist.redo.push({ label: item.label, data: cur });
      this.restoreSnapshot(item.data);
      MS.toast('已撤销：' + item.label, 'info', 1500);
      this.refreshUndoUI();
    },

    redo() {
      if (!hist.redo.length) { MS.toast('没有可重做的操作', 'info', 1400); return; }
      const cur = snapshot();
      const item = hist.redo.pop();
      hist.undo.push({ label: item.label, data: cur });
      this.restoreSnapshot(item.data);
      MS.toast('已重做：' + item.label, 'info', 1500);
      this.refreshUndoUI();
    },

    clearHistory() { hist.undo.length = 0; hist.redo.length = 0; this.refreshUndoUI(); },

    refreshUndoUI() {
      const bu = U.$('#btn-undo'), br = U.$('#btn-redo');
      if (bu) bu.disabled = !hist.undo.length;
      if (br) br.disabled = !hist.redo.length;
      if (bu) bu.title = hist.undo.length ? `撤销：${hist.undo[hist.undo.length - 1].label} (Ctrl/⌘+Z)` : '撤销 (Ctrl/⌘+Z)';
      if (br) br.title = hist.redo.length ? `重做：${hist.redo[hist.redo.length - 1].label} (Ctrl/⌘+Shift+Z)` : '重做';
    },

    restoreSnapshot(json) {
      const data = JSON.parse(json);
      const keepSel = { ...S.selection };
      S.project = data;
      S.project = normalizeProject(S.project);
      // 选中项失效清理
      if (keepSel.kind === 'clip') keepSel.ids = keepSel.ids.filter((id) => data.clips.some((c) => c.id === id));
      if (keepSel.kind === 'midi') keepSel.ids = keepSel.ids.filter((id) => data.midiClips.some((c) => c.id === id));
      if (keepSel.kind === 'lyric') keepSel.ids = keepSel.ids.filter((id) => data.lyrics.some((l) => l.id === id));
      if (keepSel.kind === 'track' && !data.tracks.some((t) => t.id === keepSel.trackId)) keepSel.trackId = (data.tracks[0] || {}).id || null;
      S.selection = keepSel;
      this.afterProjectChange({ keepView: true });
    },

    /* ------------------------------ 工程载入后的全量刷新 ------------------------------ */
    afterProjectChange({ keepView } = {}) {
      const p = S.project;
      if (!keepView) {
        S.view.playhead = 0; S.view.scrollX = 0; S.view.scrollY = 0;
      }
      // 选中轨道兜底
      if (!p.tracks.some((t) => t.id === S.selection.trackId)) S.selection.trackId = (p.tracks[0] || {}).id || null;
      if (!p.tracks.some((t) => t.id === S.selection.trackId && t.type !== 'lyrics') && p.tracks.length) {
        // 保持当前合法选择，不强制改
      }
      MS.timeline.measureTracks();
      MS.timeline.buildTrackHeaders();
      MS.timeline.updateHeaderStates();
      MS.timeline.syncScrollbar();
      MS.timeline.syncZoomUI();
      MS.timeline.clearDrag && MS.timeline.clearDrag();
      MS.timeline.draw();
      MS.lyricEditor.render();
      MS.piano.init(); MS.piano.syncToolbar(); MS.piano.draw();
      MS.mixer.render();
      MS.sidebar.render();
      MS.inspector.syncTabs();
      MS.inspector.refresh();
      MS.stage.sync();
      MS.app && MS.app.syncChrome && MS.app.syncChrome();
      MS.app && MS.app.updateLCD && MS.app.updateLCD();
      MS.app && MS.app.updateStatus && MS.app.updateStatus();
      MS.app && MS.app.syncTrackDependentUI && MS.app.syncTrackDependentUI();
      MS.bus.emit('doc:changed');
      MS.bus.emit('project:changed');
    },

    /* ======================================================================
     * 工程文件
     * ==================================================================== */
    serializeProject() {
      const p = JSON.parse(JSON.stringify(S.project));
      p.assets = S.assets.map((a) => ({
        id: a.id, name: a.name, path: a.path || null, relPath: a.relPath || null,
        duration: a.duration || 0, ext: a.ext || '', size: a.size || 0, sampleRate: a.sampleRate || 0, channels: a.channels || 0,
        generated: !!a.generated
      }));
      return p;
    },

    async newProject() {
      if (S.dirty) {
        const ok = await MS.confirm('新建工程？', '当前工程有尚未保存的修改，新建后这些修改会丢失（可先取消并保存）。', { okText: '不保存，直接新建', danger: true });
        if (!ok) return;
      }
      if (A.playing) A.stop();
      MS.stage.close();
      S.project = normalizeProject(S.blankProject());
      S.assets = [];
      A.buffers.clear(); A.reversedBuffers.clear();
      S.projectPath = null; S.projectDir = null; S.dirty = false;
      S.selection = { kind: null, ids: [], trackId: S.project.tracks[0].id, lyricId: null };
      S.clipboard = null;
      this.clearHistory();
      this.afterProjectChange();
      MS.sidebar.render();
      MS.bus.emit('assets:changed');
      MS.app && MS.app.refreshDirtyUI && MS.app.refreshDirtyUI();
      MS.app && MS.app.syncChrome();
      MS.app && MS.app.setStatus(`已新建工程 · 空白工程默认 120 BPM、4/4 拍`);
    },

    async openProject(path) {
      if (!path) {
        if (S.dirty) {
          const ok = await MS.confirm('打开其他工程？', '当前工程有尚未保存的修改，继续打开会丢失这些修改。', { okText: '继续打开', danger: true });
          if (!ok) return;
        }
        const paths = await window.api.openDialog('project', false);
        if (!paths || !paths[0]) return;
        path = paths[0];
      }
      try {
        const r = await window.api.project.load(path);
        if (!r || !r.ok) throw new Error((r && r.error) || '无法读取工程文件');
        await this.adoptProjectData(r.data, { path: r.path || path, dir: r.dir, missing: false });
        MS.toast(`已打开工程：${S.project.name}`, 'success');
      } catch (e) {
        console.error(e);
        MS.toast('打开工程失败：' + (e && e.message ? e.message : e), 'error', 4800);
      }
    },

    async adoptProjectData(data, { path, dir }) {
      if (!data || typeof data !== 'object') throw new Error('工程文件格式不正确');
      if (data.format && data.format !== 'melody-studio-pro-project' && !Array.isArray(data.tracks)) throw new Error('不是 Melody Studio Pro 工程文件');
      if (A.playing) A.stop();
      MS.stage.close();
      const assets = Array.isArray(data.assets) ? data.assets : [];
      const proj = { ...data };
      delete proj.assets;
      S.project = normalizeProject(proj);
      S.assets = assets.map((a) => ({ ...a }));
      A.buffers.clear(); A.reversedBuffers.clear();
      S.projectPath = path || null;
      S.projectDir = dir || (path ? window.api.pathAPI.dirname(path) : null);
      S.dirty = false;
      S.selection = { kind: null, ids: [], trackId: ((S.project.tracks.find((t) => t.type !== 'lyrics') || S.project.tracks[0]) || {}).id || null, lyricId: null };
      S.clipboard = null;
      this.clearHistory();
      await this.hydrateAssets();
      S.view.playhead = 0; S.view.scrollX = 0; S.view.scrollY = 0;
      this.afterProjectChange();
      MS.sidebar.render();
      MS.bus.emit('assets:changed');
      MS.app && MS.app.refreshDirtyUI && MS.app.refreshDirtyUI();
      MS.app && MS.app.syncChrome();
    },

    /** 解析素材路径并解码（缺失的标 missing） */
    async hydrateAssets() {
      const dir = S.projectDir;
      const join = (...a) => window.api.pathAPI.join(...a);
      const base = (pp) => window.api.pathAPI.basename(pp || '');
      let missing = 0;
      for (const a of S.assets) {
        const cands = [];
        if (a.relPath && dir) cands.push(join(dir, a.relPath));
        if (a.path && dir && !/^([a-zA-Z]:[\\/]|[\\/])/.test(a.path)) cands.push(join(dir, a.path));
        if (a.path) cands.push(a.path);
        if (dir && a.path) cands.push(join(dir, 'media', base(a.path)));
        if (dir) cands.push(join(dir, 'media', `${a.name}.${a.ext || 'wav'}`));
        let found = '';
        for (const c of cands) { if (c && await window.api.exists(c)) { found = c; break; } }
        if (!found) { a.missing = true; missing++; continue; }
        a.path = found; a.missing = false;
        try {
          const buf = await A.loadAsset(a);
          a.duration = buf.duration; a.sampleRate = buf.sampleRate; a.channels = buf.numberOfChannels;
          if (!a.peaks) { try { a.peaks = A.computePeaks(buf, 256); } catch {} }
        } catch (e) { console.warn('decode failed', a.name, e); a.missing = true; missing++; }
      }
      if (missing) MS.toast(`有 ${missing} 个素材文件找不到，对应片段将无法播放（可把素材放回工程目录 media/ 下后重新打开）`, 'warn', 5200);
    },

    async saveProject(saveAs) {
      if (!S.project) return false;
      let path = S.projectPath;
      if (!path || saveAs) {
        const name = MS.exporter.safeName(S.project.meta.title || S.project.name) || '未命名工程';
        path = await window.api.saveDialog({ title: saveAs ? '工程另存为' : '保存工程', defaultPath: `${name}.mep`, filters: [{ name: 'Melody Studio Pro 工程', extensions: ['mep'] }] });
        if (!path) return false;
        if (!/\.mep$/i.test(path)) path += '.mep';
      }
      try {
        const data = this.serializeProject();
        // 若素材原本在别处，保存时记录相对路径（若同目录树下）
        const dir = window.api.pathAPI.dirname(path);
        const res = await window.api.project.save(path, data);
        if (!res || !res.ok) throw new Error((res && res.error) || '写入失败');
        S.projectPath = path; S.projectDir = dir; S.dirty = false;
        S.lastSavedAt = Date.now();
        MS.app && MS.app.refreshDirtyUI && MS.app.refreshDirtyUI();
        MS.app && MS.app.syncChrome();
        MS.app && MS.app.setStatus(`已保存：${path}`);
        MS.toast('工程已保存', 'success', 1800);
        return true;
      } catch (e) {
        MS.toast('保存失败：' + (e && e.message ? e.message : e), 'error', 4800);
        return false;
      }
    },

    async saveProjectAs() { return this.saveProject(true); },

    /* ------------------------------ 自动快照 ------------------------------ */
    startAutosave() {
      if (this._autoTimer) clearInterval(this._autoTimer);
      this._autoTimer = setInterval(() => this.autosaveTick(), 5000);
    },

    snapDir() {
      const ud = (S.appInfo && S.appInfo.userData) || '';
      return ud ? window.api.pathAPI.join(ud, 'snapshots') : '';
    },

    async autosaveTick() {
      if (hist.busy) return;
      const sec = S.settings.autosaveSec || 0;
      if (!sec || !S.project || !S.dirty) return;
      if (Date.now() - (this._lastSnap || 0) < sec * 1000) return;
      this._lastSnap = Date.now();
      try {
        const dir = this.snapDir();
        if (!dir) return;
        await window.api.mkdir(dir);
        const data = this.serializeProject();
        data.__snapshot = { time: new Date().toISOString(), name: S.project.name };
        const file = window.api.pathAPI.join(dir, 'snap-' + Date.now() + '.mep');
        const res = await window.api.project.save(file, data);
        if (res && res.ok) {
          S.lastSavedAt = Date.now();
          MS.app && MS.app.updateStatus && MS.app.updateStatus();
          await this.pruneSnapshots(dir);
        }
      } catch (e) { console.warn('autosave failed', e); }
    },

    async pruneSnapshots(dir) {
      try {
        const list = (await window.api.listDir(dir)).filter((f) => !f.isDir && /\.mep$/i.test(f.name));
        const withTime = await Promise.all(list.map(async (f) => ({ ...f, mtime: (await window.api.stat(f.path)).mtime || 0 })));
        withTime.sort((a, b) => b.mtime - a.mtime);
        for (const f of withTime.slice(8)) await window.api.deleteFile(f.path);
      } catch {}
    },

    async listSnapshots() {
      const dir = this.snapDir();
      if (!dir) return [];
      const list = (await window.api.listDir(dir)).filter((f) => !f.isDir && /\.mep$/i.test(f.name));
      const out = await Promise.all(list.map(async (f) => ({ ...f, mtime: (await window.api.stat(f.path)).mtime || 0 })));
      out.sort((a, b) => b.mtime - a.mtime);
      return out;
    },

    async snapshotsSheet() {
      const list = await this.listSnapshots();
      const body = U.el('div', { class: 'embed-list' });
      if (!list.length) body.appendChild(U.el('div', { class: 'embed-empty', text: '还没有自动快照。开启「设置 → 外观 → 自动保存快照」并编辑工程后，程序会定时在本机保存快照（最多保留最近 8 份）。' }));
      const sheet = MS.sheet({ title: '恢复自动快照', subtitle: '自动保存的工程快照 · 仅存于本机', icon: 'clock', width: 520, body });
      for (const f of list) {
        const when = new Date(f.mtime);
        const item = U.el('div', { class: 'embed-item', style: { cursor: 'pointer' } }, [
          U.el('span', { class: 'mr-ic', html: MS.icon('clock', 16) }),
          U.el('div', { class: 'ei-body' }, [
            U.el('div', { class: 'ei-title' }, [U.el('span', { text: f.name })]),
            U.el('div', { class: 'ei-preview', text: `${when.toLocaleString()} · ${U.fmtBytes(f._size || 0)}` })
          ]),
          U.el('button', { class: 'btn btn-sm', text: '打开', onclick: async () => {
            const ok = S.dirty ? await MS.confirm('恢复快照？', '当前工程未保存的修改将丢失。', { okText: '恢复', danger: true }) : true;
            if (!ok) return;
            try {
              const r = await window.api.project.load(f.path);
              await this.adoptProjectData(r.data, { path: null, dir: '' });
              S.projectPath = null; S.dirty = true; MS.app && MS.app.refreshDirtyUI && MS.app.refreshDirtyUI(); MS.app && MS.app.syncChrome();
              MS.toast('已从快照恢复工程', 'success');
              sheet.close();
            } catch (e) { MS.toast('恢复失败：' + e.message, 'error'); }
          } })
        ]);
        body.appendChild(item);
      }
    },

    /* ======================================================================
     * 标签 → 元信息
     * ==================================================================== */
    applyTagsToMeta(r, meta, { onlyEmpty = false, path: pth = '' } = {}) {
      if (!r || !r.ok) return;
      if (MS.meta) {
        const src = MS.meta.fromSource(r, pth || '');
        MS.meta.mergeInto(meta, src, { onlyEmpty });
        if (S.project && meta === S.project.meta) MS.meta.syncProjectName(S.project);
        return;
      }
      const t = r.tags || {};
      const map = { title: t.title, artist: t.artist, album: t.album, year: t.year, genre: t.genre, comment: t.comment, composer: t.composer, track: t.track };
      for (const k of Object.keys(map)) {
        if (!map[k]) continue;
        if (onlyEmpty && meta[k]) continue;
        meta[k] = String(map[k]);
      }
      if (r.cover && r.cover.dataUrl && (!onlyEmpty || !meta.cover)) {
        meta.cover = r.cover.dataUrl;
      }
    },
  };

  function normalizeProject(p) {
    const blank = S.blankProject();
    p.format = 'melody-studio-pro-project';
    p.version = 2;
    p.name = p.name || '未命名工程';
    p.bpm = U.clamp(+p.bpm || 120, 30, 300);
    p.timeSignature = p.timeSignature || { num: 4, den: 4 };
    if (!p.timeSignature.num || !p.timeSignature.den) p.timeSignature = { num: 4, den: 4 };
    p.key = p.key || 'C';
    p.meta = { ...blank.meta, ...(p.meta || {}) };
    p.lyricStyle = { ...blank.lyricStyle, ...(p.lyricStyle || {}) };
    p.lyricMeta = { source: 'manual', format: 'lrc', origin: '', ...(p.lyricMeta || {}) };
    p.lyrics = (p.lyrics || []).map((l) => F.makeLine(l));
    p.markers = (p.markers || []).map((m) => ({ id: m.id || U.uid('mk'), name: m.name || '标记', time: Math.max(0, +m.time || 0), color: m.color || '#ff9f0a' }));
    p.loop = { enabled: false, start: 0, end: 0, ...(p.loop || {}) };
    p.groups = p.groups || [];
    p.tracks = (p.tracks || []).map((t) => ({
      id: t.id || U.uid('tr'), name: t.name || '音轨', type: t.type || 'audio', color: t.color || '#0a84ff',
      muted: !!t.muted, solo: !!t.solo, locked: !!t.locked, armed: false, volume: t.volume == null ? 1 : +t.volume, pan: +t.pan || 0,
      height: t.height || (t.type === 'lyrics' ? 58 : 88), groupId: t.groupId || null, instrument: t.instrument
    }));
    if (!p.tracks.some((t) => t.type === 'lyrics')) p.tracks.push(S.newTrack('lyrics', 0, '歌词轨'));
    if (!p.tracks.some((t) => t.type === 'audio' || t.type === 'midi')) p.tracks.unshift(S.newTrack('audio', 0, '人声 / 伴奏'));
    // 歌词轨放最上面（Logic 风格：歌词置顶）
    p.tracks.sort((a, b) => (a.type === 'lyrics' ? -1 : 0) - (b.type === 'lyrics' ? -1 : 0));
    p.clips = (p.clips || []).map((c) => ({
      id: c.id || U.uid('cl'), trackId: c.trackId, assetId: c.assetId, name: c.name || '', start: Math.max(0, +c.start || 0),
      duration: Math.max(0.02, +c.duration || 0.1), inPoint: Math.max(0, +c.inPoint || 0), rate: +c.rate || 1, gain: c.gain == null ? 1 : +c.gain,
      fadeIn: Math.max(0, +c.fadeIn || 0), fadeOut: Math.max(0, +c.fadeOut || 0), reverse: !!c.reverse,
      envelope: Array.isArray(c.envelope) ? c.envelope.map((q) => ({ t: Math.max(0, +q.t || 0), v: U.clamp(+q.v, 0, 2) })) : null
    })).filter((c) => p.tracks.some((t) => t.id === c.trackId));
    p.midiClips = (p.midiClips || []).map((c) => ({
      id: c.id || U.uid('mc'), trackId: c.trackId, name: c.name || 'MIDI 片段', start: Math.max(0, +c.start || 0),
      duration: Math.max(0.25, +c.duration || 4), instrument: c.instrument || 'piano',
      notes: (c.notes || []).map((n) => ({ pitch: U.clamp(Math.round(+n.pitch || 60), 0, 127), time: Math.max(0, +n.time || 0), dur: Math.max(0.03, +n.dur || 0.25), velocity: U.clamp(Math.round(+n.velocity || 100), 1, 127) }))
    })).filter((c) => p.tracks.some((t) => t.id === c.trackId));
    p.createdAt = p.createdAt || new Date().toISOString();
    return p;
  }

  /* ==========================================================================
   * 编辑操作 MS.ops
   * ======================================================================== */
  const OPS = {
    selectionRange() {
      const p = S.project;
      if (p.loop && p.loop.enabled && p.loop.end > p.loop.start + 0.05) return { from: p.loop.start, to: p.loop.end, source: 'loop' };
      const a = MS.selectedClips(), m = MS.selectedMidiClips();
      const all = a.concat(m);
      if (all.length) {
        const from = Math.min(...all.map((c) => c.start));
        const to = Math.max(...all.map((c) => c.start + c.duration));
        return { from, to, source: 'clips', trackIds: Array.from(new Set(all.map((c) => c.trackId))) };
      }
      return null;
    },

    /* ------------------------------ 片段增删 ------------------------------ */
    addAssetToTrack(assetId, trackId, time) {
      const p = S.project;
      const asset = S.assets.find((a) => a.id === assetId);
      if (!asset) return null;
      let tr = trackId ? p.tracks.find((t) => t.id === trackId && t.type === 'audio' && !t.locked) : null;
      let ck = false;
      if (!tr) {
        APP.checkpoint('添加音频片段'); ck = true;
        tr = MS.app.addTrack('audio', { silent: true, name: asset.name });
      }
      if (!tr) return null;
      this.ensureAssetBuffer(assetId);
      if (!ck) APP.checkpoint('添加音频片段');
      const clip = { id: U.uid('cl'), trackId: tr.id, assetId, name: asset.name, start: Math.max(0, time || 0), duration: asset.duration || 3, inPoint: 0, rate: 1, gain: 1, fadeIn: 0, fadeOut: 0, reverse: false, envelope: null };
      p.clips.push(clip);
      MS.app.setSelection('clip', [clip.id], tr.id);
      MS.app.touch();
      return clip;
    },

    async ensureAssetBuffer(assetId) {
      if (A.buffers.has(assetId)) return A.buffers.get(assetId);
      const a = S.assets.find((x) => x.id === assetId);
      if (!a) return null;
      try {
        const buf = await A.loadAsset(a);
        a.duration = buf.duration; a.sampleRate = buf.sampleRate; a.channels = buf.numberOfChannels;
        if (!a.peaks) { try { a.peaks = A.computePeaks(buf, 256); } catch {} }
        MS.bus.emit('assets:changed');
        MS.timeline.draw();
        return buf;
      } catch (e) {
        MS.toast('素材加载失败：' + (e && e.message ? e.message : e), 'error');
        a.missing = true;
        return null;
      }
    },

    deleteSelection() {
      const p = S.project, sel = S.selection;
      if (!sel.ids.length && sel.kind !== 'lyric') return;
      // 安全阀：选中的歌词行覆盖了全部歌词时，先确认（避免 Ctrl+A 后误按删除键把整首歌词清空）
      const wholeLyrics = sel.kind === 'lyric' && p.lyrics.length > 1 && p.lyrics.every((l) => sel.ids.includes(l.id));
      if (wholeLyrics) {
        MS.confirm('删除全部歌词？', `将删除全部 ${p.lyrics.length} 行歌词，删除后可用 Ctrl+Z 撤销。`, { danger: true, okText: '删除全部' }).then((ok) => {
          if (ok) APP._deleteSelectionNow(sel);
        });
        return;
      }
      APP._deleteSelectionNow(sel);
    },

    _deleteSelectionNow(sel) {
      const p = S.project;
      APP.checkpoint('删除');
      if (sel.kind === 'clip') p.clips = p.clips.filter((c) => !sel.ids.includes(c.id));
      else if (sel.kind === 'midi') p.midiClips = p.midiClips.filter((c) => !sel.ids.includes(c.id));
      else if (sel.kind === 'lyric') {
        const before = p.lyrics.length;
        p.lyrics = p.lyrics.filter((l) => !sel.ids.includes(l.id));
        const n = before - p.lyrics.length;
        if (n > 0) MS.toast(`已删除 ${n} 行歌词 · Ctrl+Z 可撤销`, 'info', 2200);
      } else return;
      MS.app.clearSelection();
      MS.app.touch();
      if (sel.kind === 'lyric') MS.lyricEditor.render();
    },

    copySelection() {
      const p = S.project, sel = S.selection;
      if (sel.kind === 'lyric') {
        const lines = p.lyrics.filter((l) => sel.ids.includes(l.id)).map((l) => JSON.parse(JSON.stringify(l)));
        if (!lines.length) return;
        S.clipboard = { type: 'lyrics', data: lines };
        MS.toast(`已复制 ${lines.length} 行歌词`, 'success', 1400);
        return;
      }
      const clips = sel.kind === 'clip' ? p.clips.filter((c) => sel.ids.includes(c.id)) : sel.kind === 'midi' ? p.midiClips.filter((c) => sel.ids.includes(c.id)) : [];
      if (!clips.length) return;
      S.clipboard = { type: sel.kind, data: JSON.parse(JSON.stringify(clips)) };
      MS.toast(`已复制 ${clips.length} 个片段`, 'success', 1400);
    },

    pasteAtPlayhead() {
      const p = S.project, cb = S.clipboard;
      if (!cb) return;
      const at = S.view.playhead;
      if (cb.type === 'lyrics') {
        APP.checkpoint('粘贴歌词');
        const minStart = Math.min(...cb.data.map((l) => l.start == null ? 1e9 : l.start));
        const base = isFinite(minStart) && minStart < 1e9 ? minStart : at;
        const delta = at - base;
        const added = cb.data.map((l) => F.makeLine({ ...l, id: U.uid('ly'), start: l.start == null ? null : Math.max(0, U.round(l.start + delta, 3)), end: l.end == null ? null : Math.max(0, U.round(l.end + delta, 3)) }));
        p.lyrics = F.sorted(p.lyrics.concat(added));
        p.lyricMeta.source = 'manual';
        MS.app.setSelection('lyric', added.map((l) => l.id), S.selection.trackId);
        MS.app.touch();
        MS.lyricEditor.render();
        MS.toast(`已粘贴 ${added.length} 行歌词`, 'success', 1400);
        return;
      }
      const minStart = Math.min(...cb.data.map((c) => c.start));
      const delta = at - minStart;
      APP.checkpoint('粘贴');
      const added = [];
      const grouped = new Map();
      for (const c of cb.data) {
        const copy = JSON.parse(JSON.stringify(c));
        copy.id = U.uid(cb.type === 'clip' ? 'cl' : 'mc');
        copy.start = Math.max(0, copy.start + delta);
        if (!grouped.has(c.trackId)) grouped.set(c.trackId, []);
        grouped.get(c.trackId).push(copy);
      }
      for (const [srcId, copies] of grouped) {
        const src = p.tracks.find((t) => t.id === srcId);
        if (cb.type === 'clip') {
          // 粘贴的新音频自动进入新音轨，避免与原轨已有片段重叠
          const tr = MS.app && MS.app.addTrack('audio', { silent: true, name: (src ? src.name : '音频') + ' 副本', afterId: srcId });
          if (!tr) continue;
          for (const copy of copies) {
            copy.trackId = tr.id;
            this.ensureAssetBuffer(copy.assetId);
            p.clips.push(copy);
            added.push(copy);
          }
        } else {
          let tr = src && src.type === 'midi' && !src.locked ? src : null;
          const overlap = tr && copies.some((copy) => p.midiClips.some((x) => x.trackId === tr.id && copy.start < x.start + x.duration && copy.start + copy.duration > x.start));
          if (!tr || overlap) tr = MS.app && MS.app.addTrack('midi', { silent: true, name: (src ? src.name : 'MIDI') + ' 副本', afterId: srcId });
          if (!tr) continue;
          for (const copy of copies) {
            copy.trackId = tr.id;
            p.midiClips.push(copy);
            added.push(copy);
          }
        }
      }
      if (added.length) {
        MS.app.setSelection(cb.type, added.map((c) => c.id), added[0].trackId);
        MS.app.touch({ headers: true });
        MS.app.setStatus(`已粘贴 ${added.length} 个片段`);
      }
    },

    duplicateSelection() {
      const p = S.project, sel = S.selection;
      const clips = sel.kind === 'clip' ? p.clips.filter((c) => sel.ids.includes(c.id)) : [];
      const mclips = sel.kind === 'midi' ? p.midiClips.filter((c) => sel.ids.includes(c.id)) : [];
      const all = clips.concat(mclips);
      if (!all.length) return null;
      APP.checkpoint('创建副本');
      const from = Math.min(...all.map((c) => c.start));
      const to = Math.max(...all.map((c) => c.start + c.duration));
      const delta = to - from;
      const newIds = []; let firstCopy = null; let selectedTrackId = null;
      // 音频副本：按源音轨分组，每组自动新建一条音轨
      const audioBySrc = new Map();
      for (const c of clips) {
        const copy = JSON.parse(JSON.stringify(c));
        copy.id = U.uid('cl');
        copy.start = c.start + delta;
        if (!audioBySrc.has(c.trackId)) audioBySrc.set(c.trackId, []);
        audioBySrc.get(c.trackId).push(copy);
      }
      for (const [srcId, copies] of audioBySrc) {
        const src = p.tracks.find((t) => t.id === srcId);
        const tr = MS.app.addTrack('audio', { silent: true, name: (src ? src.name : '音频') + ' 副本', afterId: srcId });
        if (!tr) continue;
        for (const copy of copies) {
          copy.trackId = tr.id;
          p.clips.push(copy);
          newIds.push(copy.id);
          if (!firstCopy) firstCopy = copy;
          if (!selectedTrackId) selectedTrackId = tr.id;
        }
      }
      // MIDI 副本：原轨不重叠则留在原轨，重叠则新建 MIDI 轨
      for (const c of mclips) {
        const copy = JSON.parse(JSON.stringify(c));
        copy.id = U.uid('mc');
        copy.start = c.start + delta;
        const src = p.tracks.find((t) => t.id === c.trackId);
        let tr = src && !src.locked ? src : null;
        const overlap = tr && p.midiClips.some((x) => x.trackId === tr.id && copy.start < x.start + x.duration && copy.start + copy.duration > x.start);
        if (!tr || overlap) tr = MS.app.addTrack('midi', { silent: true, name: (src ? src.name : 'MIDI') + ' 副本', afterId: c.trackId });
        if (!tr) continue;
        copy.trackId = tr.id;
        p.midiClips.push(copy);
        newIds.push(copy.id);
        if (!firstCopy) firstCopy = copy;
        if (!selectedTrackId) selectedTrackId = tr.id;
      }
      if (newIds.length) {
        MS.app.setSelection(sel.kind, newIds, selectedTrackId || S.selection.trackId);
        MS.app.touch({ headers: true });
        MS.app.setStatus(`已创建 ${newIds.length} 个副本`);
      }
      return firstCopy;
    },

    splitAt(kind, clipId, t) {
      const p = S.project;
      if (kind === 'lyric') {
        const l = p.lyrics.find((x) => x.id === clipId);
        if (!l || l.start == null) return;
        if (t <= l.start + 0.1 || (l.end != null && t >= l.end - 0.1)) { MS.toast('分割点需要位于歌词行的开始与结束之间', 'warn'); return; }
        APP.checkpoint('分割歌词行');
        const right = F.makeLine({ start: U.round(t, 3), end: l.end, text: '', trans: '' });
        l.end = U.round(t, 3);
        p.lyrics.splice(p.lyrics.indexOf(l) + 1, 0, right);
        MS.app.touch();
        MS.lyricEditor.render();
        return;
      }
      const list = kind === 'clip' ? p.clips : p.midiClips;
      const c = list.find((x) => x.id === clipId);
      if (!c) return;
      const s = c.start, e = c.start + c.duration;
      if (t <= s + 0.03 || t >= e - 0.03) { MS.toast('分割点需要位于片段内部', 'warn'); return; }
      APP.checkpoint('分割片段');
      const right = JSON.parse(JSON.stringify(c));
      right.id = U.uid(kind === 'clip' ? 'cl' : 'mc');
      right.start = t;
      right.duration = e - t;
      if (kind === 'clip') {
        right.inPoint = (c.inPoint || 0) + (t - s) * (c.rate || 1);
        right.fadeIn = 0;
        c.fadeOut = 0;
        // 包络拆分
        if (c.envelope && c.envelope.length) {
          const cut = t - s;
          const interp = interpEnv(c.envelope, cut);
          right.envelope = [{ t: 0, v: interp }].concat(c.envelope.filter((q) => q.t > cut + 0.001).map((q) => ({ t: q.t - cut, v: q.v })));
          c.envelope = c.envelope.filter((q) => q.t < cut - 0.001).concat([{ t: cut, v: interp }]);
          if (c.envelope.length < 2) delete c.envelope;
        }
        c.duration = t - s;
      } else {
        const cut = t - s;
        right.notes = c.notes.filter((n) => n.time >= cut - 1e-6).map((n) => ({ ...n, time: U.round(n.time - cut, 4) }));
        const leftNotes = [];
        for (const n of c.notes) {
          if (n.time + n.dur <= cut) leftNotes.push(n);
          else if (n.time < cut) { leftNotes.push({ ...n, dur: cut - n.time }); right.notes.push({ ...n, time: 0, dur: n.time + n.dur - cut }); }
        }
        c.notes = leftNotes;
        right.notes.sort((a, b) => a.time - b.time);
        c.duration = cut;
      }
      list.push(right);
      MS.app.setSelection(kind, [right.id], c.trackId);
      MS.app.touch();
      MS.toast('已在 ' + U.fmtTimeCs(t) + ' 处分割', 'success', 1400);
    },

    splitSelectionAtPlayhead() {
      const p = S.project;
      const t = S.view.playhead;
      let done = 0;
      const sel = S.selection;
      if (sel.ids.length) {
        for (const c of p.clips.filter((c) => sel.kind === 'clip' && sel.ids.includes(c.id))) if (t > c.start + 0.03 && t < c.start + c.duration - 0.03) { this.splitAt('clip', c.id, t); done++; }
        for (const c of p.midiClips.filter((c) => sel.kind === 'midi' && sel.ids.includes(c.id))) if (t > c.start + 0.03 && t < c.start + c.duration - 0.03) { this.splitAt('midi', c.id, t); done++; }
        if (sel.kind === 'lyric') { const l = p.lyrics.find((x) => x.id === sel.lyricId); if (l && l.start != null && t > l.start + 0.1 && (l.end == null || t < l.end - 0.1)) { this.splitAt('lyric', l.id, t); done++; } }
      }
      if (!done) {
        // 没有选中：分割当前轨道上播放头所在的片段
        const tr = MS.currentTrack();
        if (tr && tr.type === 'audio') { const c = p.clips.find((c) => c.trackId === tr.id && t > c.start + 0.03 && t < c.start + c.duration - 0.03); if (c) { this.splitAt('clip', c.id, t); done++; } }
        else if (tr && tr.type === 'midi') { const c = p.midiClips.find((c) => c.trackId === tr.id && t > c.start + 0.03 && t < c.start + c.duration - 0.03); if (c) { this.splitAt('midi', c.id, t); done++; } }
      }
      if (!done) MS.toast('播放头不在可分割的片段内（或没有选中片段）', 'warn', 2000);
    },

    renameClip(kind, id) {
      const p = S.project;
      const c = (kind === 'clip' ? p.clips : p.midiClips).find((x) => x.id === id);
      if (!c) return;
      const inp = U.el('input', { class: 'input', value: c.name || '', maxlength: '60', placeholder: '片段名称' });
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const b = sheet.footer.querySelector('.btn-primary'); b && b.click(); } });
      const sheet = MS.sheet({ title: '重命名片段', icon: 'pencil', className: 'sheet-slim', width: 400, body: U.el('div', { class: 'exp-layout' }, [inp]), footer: [{ label: '取消' }, { label: '确定', primary: true, onClick: () => { const v = inp.value.trim(); if (v && v !== c.name) { APP.checkpoint('重命名片段'); c.name = v; MS.app.touch(); } return true; } }] });
      setTimeout(() => { inp.focus(); inp.select(); }, 60);
      void sheet;
    },

    renameAsset(id) {
      const a = S.assets.find((x) => x.id === id);
      if (!a) return;
      const inp = U.el('input', { class: 'input', value: a.name || '', maxlength: '80' });
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const b = sheet.footer.querySelector('.btn-primary'); b && b.click(); } });
      const sheet = MS.sheet({ title: '重命名素材', icon: 'pencil', className: 'sheet-slim', width: 400, body: U.el('div', { class: 'exp-layout' }, [inp]), footer: [{ label: '取消' }, { label: '确定', primary: true, onClick: () => {
        const v = inp.value.trim();
        if (v && v !== a.name) {
          APP.checkpoint('重命名素材');
          a.name = v;
          S.project.clips.forEach((c) => { if (c.assetId === a.id && (!c.name || c.name === a.name)) c.name = v; });
          MS.app.touch(); MS.bus.emit('assets:changed');
        }
        return true;
      } }] });
      setTimeout(() => { inp.focus(); inp.select(); }, 60);
      void sheet;
    },

    async removeAsset(id) {
      const p = S.project;
      const uses = p.clips.filter((c) => c.assetId === id).length;
      if (uses) {
        const ok = await MS.confirm('删除素材？', `该素材正在被 ${uses} 个片段使用，删除素材会一并删除这些片段（可撤销）。`, { danger: true, okText: '删除素材与片段' });
        if (!ok) return;
      }
      APP.checkpoint('删除素材');
      p.clips = p.clips.filter((c) => c.assetId !== id);
      S.assets = S.assets.filter((a) => a.id !== id);
      A.buffers.delete(id); A.reversedBuffers.delete(id);
      if (MS.sidebar.selectedAssetId === id) MS.sidebar.selectedAssetId = null;
      MS.app.touch();
      MS.bus.emit('assets:changed');
    },

    toggleReverse(ids) {
      const p = S.project;
      const clips = p.clips.filter((c) => ids.includes(c.id));
      if (!clips.length) return;
      APP.checkpoint('反转音频');
      const anyOn = clips.some((c) => !c.reverse);
      for (const c of clips) { c.reverse = anyOn; const buf = A.buffers.get(c.assetId); if (buf) A.getBuffer(c.assetId, true); }
      MS.app.touch();
      MS.inspector.refresh();
      MS.toast(anyOn ? '已反转（试听：重新播放）' : '已取消反转', 'success', 1500);
    },

    normalizeClip(id) {
      const p = S.project;
      const c = p.clips.find((x) => x.id === id);
      if (!c) return;
      const buf = A.getBuffer(c.assetId, c.reverse) || A.buffers.get(c.assetId);
      if (!buf) { MS.toast('音频尚未加载', 'warn'); return; }
      const peak = A.bufferPeak(buf);
      if (peak < 0.002) { MS.toast('片段几乎无声，无法归一化', 'warn'); return; }
      APP.checkpoint('归一化');
      c.gain = U.clamp(U.round(0.891 / peak, 3), 0.05, 8);
      MS.app.touch();
      MS.inspector.refresh();
      const db = U.gainToDb(c.gain);
      MS.toast(`已归一化到 -1 dB（片段增益 ${db >= 0 ? '+' : ''}${db.toFixed(1)} dB）`, 'success', 2000);
    },

    async saveGeneratedAsset(name, buffer, prefix = 'gen') {
      const ud = (S.appInfo && S.appInfo.userData) || '';
      const dir = ud ? window.api.pathAPI.join(ud, 'generated') : '';
      let pth = null;
      if (dir) {
        await window.api.mkdir(dir);
        pth = window.api.pathAPI.join(dir, `${prefix}_${Date.now().toString(36)}.wav`);
        const wav = MS.wav.encode(buffer, { sampleRate: buffer.sampleRate });
        const r = await window.api.audio.writeWav(pth, wav);
        if (r && r.ok) { /* ok */ } else pth = null;
      }
      const asset = { id: U.uid('as'), name, path: pth, ext: 'wav', duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, size: buffer.length * buffer.numberOfChannels * 2, generated: true };
      S.assets.push(asset);
      A.buffers.set(asset.id, buffer);
      A.reversedBuffers.delete(asset.id);
      try { asset.peaks = A.computePeaks(buffer, 256); } catch {}
      MS.bus.emit('assets:changed');
      return asset;
    },

    async denoiseClip(clip, strength = 0.5) {
      if (!clip) return;
      const asset = S.assets.find((a) => a.id === clip.assetId);
      const buf = A.buffers.get(clip.assetId);
      if (!buf || !asset) { MS.toast('音频尚未加载，无法降噪', 'warn'); return; }
      MS.toast('正在进行降噪处理…', 'info', 1600);
      await new Promise((r) => setTimeout(r, 30));
      try {
        const out = A.denoise(buf, strength);
        APP.checkpoint('降噪处理');
        const newAsset = await this.saveGeneratedAsset(`${asset.name} · 降噪`, out, 'dn');
        clip.assetId = newAsset.id;
        clip.name = (clip.name || asset.name) + ' · 降噪';
        clip.reverse = false;
        MS.app.touch();
        MS.inspector.refresh();
        if (A.playing) A.play();
        MS.toast('降噪完成：已生成新素材并替换该片段（原素材保留）', 'success', 2600);
      } catch (e) {
        console.error(e);
        MS.toast('降噪失败：' + (e && e.message ? e.message : e), 'error');
      }
    },

    async trimAssetToClip(clipId) {
      const p = S.project;
      const clip = p.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const asset = S.assets.find((a) => a.id === clip.assetId);
      const buf = A.buffers.get(clip.assetId);
      if (!buf || !asset) { MS.toast('音频尚未加载', 'warn'); return; }
      const rate = clip.rate || 1;
      const sr = buf.sampleRate;
      const startSample = Math.max(0, Math.floor((clip.inPoint || 0) * sr));
      const len = Math.max(1, Math.min(buf.length - startSample, Math.floor(clip.duration * rate * sr)));
      const OAC = window.AudioBuffer;
      const out = new OAC({ length: len, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        out.copyToChannel(buf.getChannelData(ch).subarray(startSample, startSample + len), ch);
      }
      APP.checkpoint('裁切源素材');
      const newAsset = await this.saveGeneratedAsset(`${clip.name || asset.name} · 裁切`, out, 'trim');
      clip.assetId = newAsset.id;
      clip.inPoint = 0;
      clip.reverse = false;
      a2fade(clip, out.duration / rate);
      MS.app.touch();
      MS.inspector.refresh();
      MS.toast('已用片段区间生成新的裁切素材并替换当前片段', 'success', 2600);
    },

    newMidiClip() {
      const p = S.project;
      let tr = p.tracks.find((t) => t.id === S.selection.trackId && t.type === 'midi' && !t.locked);
      if (!tr) tr = p.tracks.find((t) => t.type === 'midi' && !t.locked);
      if (!tr) {
        tr = MS.app.addTrack('midi', { silent: true });
        if (!tr) { MS.toast('无法创建 MIDI 轨道', 'error'); return null; }
      }
      const beat = 60 / p.bpm;
      const bar = beat * (p.timeSignature.num || 4);
      const start = Math.floor((S.view.playhead + 1e-6) / bar) * bar;
      APP.checkpoint('新建 MIDI 片段');
      const clip = { id: U.uid('mc'), trackId: tr.id, name: `MIDI 片段 ${p.midiClips.filter((c) => c.trackId === tr.id).length + 1}`, start: U.round(start, 3), duration: U.round(bar * 4, 3), notes: [], instrument: tr.instrument || 'piano' };
      p.midiClips.push(clip);
      MS.app.setSelection('midi', [clip.id], tr.id);
      MS.app.touch();
      MS.app.openBottom('piano');
      if (MS.piano) { MS.piano.clipId = clip.id; setTimeout(() => MS.piano.focusClip(clip.id), 50); }
      MS.toast('已新建 4 小节 MIDI 片段：双击空白可添加音符，拖动右边缘可改时长', 'info', 3200);
      return clip;
    },

    /* ------------------------------ 音频文件导入 ------------------------------ */
    async importPaths(paths, { trackId = null, time = null } = {}) {
      const p = S.project;
      const join = (...a) => window.api.pathAPI.join(...a);
      const basename = (pp) => window.api.pathAPI.basename(pp);
      const extname = (pp) => window.api.pathAPI.extname(pp);
      let added = 0, checkpointed = false, firstAudioAsset = null;
      const markCheckpoint = () => { if (!checkpointed) { APP.checkpoint('导入音频'); checkpointed = true; } };
      for (let i = 0; i < paths.length; i++) {
        const pth = paths[i];
        const ext = (extname(pth) || '').replace('.', '').toLowerCase();
        const rawName = basename(pth, extname(pth)) || '音频';
        const name = MS.meta ? (MS.meta.cleanFilename(rawName) || rawName) : rawName;
        // MIDI 文件走 MIDI 导入
        if (ext === 'mid' || ext === 'midi') {
          try { await this.importMidiPath(pth, { time: time != null ? time : null }); added++; } catch (e) { MS.toast(`MIDI 导入失败（${basename(pth)}）：${e.message}`, 'error', 4200); }
          continue;
        }
        if (!/^(wav|mp3|flac|ogg|oga|m4a|aac|aiff|aif|opus|ape|wv|webm)$/.test(ext)) { MS.toast(`不支持的音频格式：${basename(pth)}`, 'warn', 2600); continue; }
        try {
          MS.app && MS.app.setStatus(`正在导入 ${name}…`);
          const bytes = await window.api.readFile(pth);
          const buffer = await A.decode(bytes);
          const asset = {
            id: U.uid('as'), name, path: pth, ext, duration: buffer.duration,
            sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, size: bytes.byteLength || bytes.length || 0
          };
          S.assets.push(asset);
          A.buffers.set(asset.id, buffer);
          try { asset.peaks = A.computePeaks(buffer, 256); } catch {}
          const at = time != null ? Math.max(0, time) : 0;
          // 所有新导入的音频默认进入独立新音轨，绝不与已有片段叠在同一轨；
          // 仅当明确指定了一条空音轨，或工程尚无任何片段且只有一条默认空音轨时才复用。
          let tr = null;
          const emptyOn = (id) => !p.clips.some((c) => c.trackId === id);
          if (trackId) {
            const cand = p.tracks.find((t) => t.id === trackId && t.type === 'audio' && !t.locked);
            if (cand && emptyOn(cand.id)) tr = cand;
          } else if (!p.clips.length) {
            const empties = p.tracks.filter((t) => t.type === 'audio' && !t.locked && emptyOn(t.id));
            if (empties.length === 1) tr = empties[0];
          }
          if (!tr) {
            markCheckpoint();
            const lastAudio = [...p.tracks].reverse().find((t) => t.type === 'audio');
            tr = MS.app.addTrack('audio', { silent: true, name, afterId: lastAudio ? lastAudio.id : null });
          }
          if (!tr) continue;
          markCheckpoint();
          const clip = { id: U.uid('cl'), trackId: tr.id, assetId: asset.id, name, start: at, duration: buffer.duration, inPoint: 0, rate: 1, gain: 1, fadeIn: 0, fadeOut: 0, reverse: false, envelope: null };
          p.clips.push(clip);
          if (MS.app) MS.app.setSelection('clip', [clip.id], tr.id);
          if (!firstAudioAsset) firstAudioAsset = asset;
          added++;
        } catch (e) {
          console.error(e);
          MS.toast(`无法导入 ${basename(pth)}：${e && e.message ? e.message : e}`, 'error', 4200);
        }
      }
      if (added) {
        // 自动读取本地标签并填入右侧「工程 · 歌曲信息」，随后后台用在线元数据源补全空字段
        if (firstAudioAsset && MS.meta) {
          try { await MS.meta.autofillAsset(firstAudioAsset, { reveal: true }); } catch (e) { console.warn('[autofill]', e); }
        }
        MS.app && MS.app.touch({ headers: true });
        MS.bus.emit('assets:changed');
        MS.app && MS.app.setStatus(`已导入 ${added} 个文件 · 素材库共 ${S.assets.length} 个素材`);
        MS.app && MS.app.updateStatus();
      }
      void join;
      return added;
    },

    async importMidiPath(pth, { time = null } = {}) {
      const p = S.project;
      const bytes = await window.api.readFile(pth);
      const parsed = MS.midi.parse(bytes);
      const name = window.api.pathAPI.basename(pth, window.api.pathAPI.extname(pth)) || 'MIDI';
      const beat = 60 / p.bpm, bar = beat * (p.timeSignature.num || 4);
      const start = time != null ? Math.max(0, time) : Math.floor(S.view.playhead / bar) * bar;
      APP.checkpoint('导入 MIDI');
      const tr = MS.app.addTrack('midi', { silent: true, name });
      tr.instrument = 'piano';
      const dur = Math.max(bar, Math.ceil((parsed.duration + 0.25) / bar) * bar);
      const clip = { id: U.uid('mc'), trackId: tr.id, name, start: U.round(start, 3), duration: U.round(dur, 3), notes: parsed.notes.map((n) => ({ pitch: n.pitch, time: U.round(n.time, 4), dur: Math.max(0.02, U.round(n.dur, 4)), velocity: n.velocity })), instrument: 'piano' };
      p.midiClips.push(clip);
      MS.app.setSelection('midi', [clip.id], tr.id);
      MS.app.touch({ headers: true });
      MS.app.openBottom('piano');
      if (MS.piano) MS.piano.focusClip(clip.id);
      MS.toast(`已导入 MIDI：${clip.notes.length} 个音符（文件 BPM ${parsed.bpm}，拍号 ${parsed.timeSignature}）`, 'success', 3000);
      return clip;
    },

    async importAudioDialog(opts = {}) {
      const paths = await window.api.openDialog('audio', opts.multi !== false);
      if (!paths || !paths.length) return;
      await this.importPaths(paths, { trackId: opts.trackId || null, time: opts.time != null ? opts.time : null });
    },

    async importMidiDialog() {
      const paths = await window.api.openDialog('midi', false);
      if (!paths || !paths.length) return;
      try {
        await this.importMidiPath(paths[0], { time: null });
      } catch (e) { MS.toast('MIDI 导入失败：' + (e && e.message ? e.message : e), 'error', 4200); }
    },

    /* ------------------------------ 歌词导入 ------------------------------ */
    async importLyricDialog() {
      const paths = await window.api.openDialog('lyrics', false);
      if (!paths || !paths.length) return;
      await this.importLyricPath(paths[0]);
    },

    async importLyricPath(pth) {
      const name = window.api.pathAPI.basename(pth);
      const ext = (window.api.pathAPI.extname(pth) || '').replace('.', '').toLowerCase();
      try {
        let text = '', hint = '';
        if (['lrc', 'srt', 'vtt', 'ttml', 'xml', 'yrc', 'qrc', 'krc', 'txt', 'ass', 'ssa', 'lys', 'lyl', 'lqe'].includes(ext) || !ext) {
          const dec = await window.api.lyric.decode({ path: pth });
          if (!dec || !dec.ok) throw new Error((dec && dec.error) || '无法解码歌词文件');
          text = dec.text; hint = dec.formatHint || '';
        } else {
          throw new Error('不支持的歌词文件类型：.' + ext);
        }
        let fmt = ext === 'xml' ? 'ttml' : ext === 'lyl' || ext === 'lys' || ext === 'lqe' ? 'txt' : ext;
        if (ext === 'txt') fmt = F.detect(text, name);
        if (!F.FORMATS[fmt] && fmt !== 'ass') fmt = F.detect(text, name);
        const res = fmt === 'ass' || fmt === 'ssa' ? F.parse(text, { format: 'ass' }) : F.parse(text, { format: F.FORMATS[fmt] ? fmt : 'auto', filename: name });
        if (!res.lines.length) throw new Error('文件里没有解析出歌词行');
        APP.checkpoint('导入歌词');
        const p = S.project;
        p.lyrics = res.lines.map((l) => F.makeLine(l));
        p.lyricMeta = { ...p.lyricMeta, source: 'import', format: res.format, origin: name };
        if (res.meta) {
          // LRC 头部标签补充元信息（只填空缺）
          const map = { ti: 'title', ar: 'artist', al: 'album', by: 'composer' };
          for (const k of Object.keys(res.meta || {})) {
            if (map[k] && res.meta[k] && !p.meta[map[k]]) p.meta[map[k]] = String(res.meta[k]);
          }
        }
        MS.app.clearSelection();
        MS.app.touch();
        MS.lyricEditor.render();
        MS.app.openBottom('lyrics');
        const warn = res.warnings && res.warnings.length ? `（含 ${res.warnings.length} 条提示）` : '';
        MS.toast(`已导入歌词：${res.lines.length} 行 · 格式 ${F.FORMATS[res.format] ? F.FORMATS[res.format].label : res.format}${warn}`, 'success', 3000);
        if (res.warnings && res.warnings.length) console.warn('[lyric import]', res.warnings);
        void hint;
        return true;
      } catch (e) {
        console.error(e);
        MS.toast(`导入歌词失败：${e && e.message ? e.message : e}`, 'error', 4600);
        return false;
      }
    }
  };

  function interpEnv(env, t) {
    if (!env || !env.length) return 1;
    if (t <= env[0].t) return env[0].v;
    for (let i = 0; i < env.length - 1; i++) {
      if (t >= env[i].t && t <= env[i + 1].t) {
        const k = (t - env[i].t) / Math.max(1e-6, env[i + 1].t - env[i].t);
        return env[i].v + (env[i + 1].v - env[i].v) * k;
      }
    }
    return env[env.length - 1].v;
  }
  function a2fade(clip, dur) {
    if (clip.fadeIn > dur) clip.fadeIn = 0;
    if (clip.fadeOut > dur) clip.fadeOut = 0;
  }

  MS.ops = OPS;
  MS.projectIO = APP;
  window.__msNormalizeProject = normalizeProject;
})();