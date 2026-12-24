/* ============================================================================
 * Melody Studio Pro — 人声 / 伴奏分离（复用 SPW HTDemucs 模型）
 * - 全自动打轴后直接使用 SPW 已分离出的 vocals.wav / accompaniment.wav 建立独立音轨
 * - 混音台「分离人声/伴奏」按钮可按需分离当前歌曲
 * - 新增的「人声」「伴奏」轨在混音台各有独立通道条，可分别调节音量 / 静音 / 独奏 / 声像
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;

  const STEMS = {
    _busy: false,

    findAsset({ assetId = null, path = null } = {}) {
      if (assetId) return S.assets.find((a) => a.id === assetId) || null;
      if (path) return S.assets.find((a) => a.path === path) || null;
      // 优先当前选中片段 / 选中轨对应的素材，其次第一首非生成素材
      const sel = MS.selectedClips ? MS.selectedClips() : [];
      if (sel.length) {
        const a = S.assets.find((x) => x.id === sel[0].assetId);
        if (a) return a;
      }
      const p = S.project;
      if (p) {
        const tr = p.tracks.find((t) => t.id === S.selection.trackId && t.type === 'audio');
        const cl = tr && p.clips.find((c) => c.trackId === tr.id);
        if (cl) { const a = S.assets.find((x) => x.id === cl.assetId); if (a) return a; }
        for (const c of p.clips) {
          const a = S.assets.find((x) => x.id === c.assetId && !x.generated);
          if (a && a.path) return a;
        }
      }
      return S.assets.find((a) => a.path && !a.generated) || null;
    },

    hasStemTracks(assetId) {
      const p = S.project;
      if (!p) return false;
      return p.tracks.some((t) => t.stemSource === assetId && t.stem === 'vocals') && p.tracks.some((t) => t.stemSource === assetId && t.stem === 'accompaniment');
    },

    async _ensureStemAsset(stemPath, label, asset) {
      let as = S.assets.find((x) => x.path === stemPath);
      if (!as) {
        const bytes = await window.api.readFile(stemPath);
        const buf = await A.decode(bytes);
        as = {
          id: U.uid('as'), name: `${asset.name} · ${label}`, path: stemPath, ext: 'wav',
          duration: buf.duration, sampleRate: buf.sampleRate, channels: buf.numberOfChannels,
          size: (bytes && (bytes.byteLength || bytes.length)) || 0, generated: true, stem: label, sourceAssetId: asset.id
        };
        try { as.peaks = A.computePeaks(buf, 256); } catch {}
        S.assets.push(as);
        A.buffers.set(as.id, buf);
      } else if (!A.buffers.has(as.id)) {
        try {
          const bytes = await window.api.readFile(stemPath);
          const buf = await A.decode(bytes);
          as.duration = buf.duration; as.sampleRate = buf.sampleRate; as.channels = buf.numberOfChannels;
          try { as.peaks = A.computePeaks(buf, 256); } catch {}
          A.buffers.set(as.id, buf);
        } catch (e) { console.warn('[stems] decode failed', e); }
      }
      return as;
    },

    /**
     * 用已导出的 vocals / accompaniment 路径替换工程里的混合轨：
     * 移除引用原音频的片段（原轨变空则移除），在同一时间位置新建「人声」「伴奏」两条独立音轨。
     */
    async attachStems(asset, stems, { checkpoint = false } = {}) {
      const p = S.project;
      if (!p || !asset || !stems || !stems.vocals || !stems.accompaniment) return { ok: false, error: '缺少人声 / 伴奏文件' };
      if (this.hasStemTracks(asset.id)) return { ok: true, already: true, assetId: asset.id };

      const vocAsset = await this._ensureStemAsset(stems.vocals, '人声', asset);
      const accAsset = await this._ensureStemAsset(stems.accompaniment, '伴奏', asset);
      if (checkpoint && MS.app && MS.app.checkpoint) MS.app.checkpoint('分离人声 / 伴奏');

      const srcClips = p.clips.filter((c) => c.assetId === asset.id);
      const starts = srcClips.length ? srcClips : [{ start: 0, duration: Math.min(asset.duration || vocAsset.duration || 1, vocAsset.duration || asset.duration || 1), inPoint: 0, rate: 1, gain: 1, fadeIn: 0, fadeOut: 0 }];
      const srcTrackIds = new Set(srcClips.map((c) => c.trackId));

      // 移除原混合片段
      p.clips = p.clips.filter((c) => c.assetId !== asset.id);
      // 原轨变空则删除（仅针对仅用来承载原混合音频的音轨）
      for (const tid of srcTrackIds) {
        const still = p.clips.some((c) => c.trackId === tid) || (p.midiClips || []).some((c) => c.trackId === tid);
        const tr = p.tracks.find((t) => t.id === tid);
        if (!still && tr && tr.type === 'audio' && !tr.locked) {
          p.tracks = p.tracks.filter((t) => t.id !== tid);
          if (S.selection.trackId === tid) S.selection.trackId = null;
        }
      }

      const li = p.tracks.findIndex((t) => t.type === 'lyrics');
      const insertAt = li >= 0 ? li + 1 : 0;
      const mkTrack = (label, color, stem) => {
        const tr = S.newTrack('audio', p.tracks.filter((t) => t.type === 'audio').length, label);
        tr.name = label; tr.color = color; tr.volume = 1; tr.pan = 0; tr.muted = false; tr.solo = false; tr.locked = false;
        tr.stem = stem; tr.stemSource = asset.id;
        return tr;
      };
      const trV = mkTrack('人声', '#ff375f', 'vocals');
      const trA = mkTrack('伴奏', '#30d158', 'accompaniment');
      p.tracks.splice(insertAt, 0, trV, trA);

      const mkClip = (tr, stemAsset, stemLabel, src) => {
        const rate = src.rate || 1;
        const maxDur = Math.max(0.05, (stemAsset.duration || src.duration) - (src.inPoint || 0));
        const dur = U.round(Math.max(0.05, Math.min(src.duration, maxDur)), 3);
        return {
          id: U.uid('cl'), trackId: tr.id, assetId: stemAsset.id,
          name: `${asset.name} · ${stemLabel}`, start: U.round(src.start || 0, 3), duration: dur,
          inPoint: Math.max(0, src.inPoint || 0), rate, gain: src.gain == null ? 1 : src.gain,
          fadeIn: src.fadeIn || 0, fadeOut: src.fadeOut || 0, reverse: !!src.reverse, envelope: src.envelope || null
        };
      };
      for (const src of starts) {
        p.clips.push(mkClip(trV, vocAsset, '人声', src));
        p.clips.push(mkClip(trA, accAsset, '伴奏', src));
      }
      if (S.selection.trackId && !p.tracks.some((t) => t.id === S.selection.trackId)) S.selection.trackId = trV.id;

      if (MS.app) {
        MS.app.touch({ headers: true });
        if (MS.timeline && MS.timeline.draw) MS.timeline.draw();
        if (MS.mixer && MS.mixer.isVisible && MS.mixer.isVisible()) MS.mixer.render();
        if (MS.inspector && MS.inspector.refresh) MS.inspector.refresh();
      }
      MS.bus.emit('assets:changed');
      return {
        ok: true, assetId: asset.id, tracks: [trV.id, trA.id], clips: starts.length * 2,
        vocals: { path: stems.vocals, assetId: vocAsset.id, trackId: trV.id, volume: 1 },
        accompaniment: { path: stems.accompaniment, assetId: accAsset.id, trackId: trA.id, volume: 1 }
      };
    },

    /** 对齐结果里已经带了 SPW 保存的人声 / 伴奏，直接建立独立音轨（不重复跑模型） */
    async ensureTracksFromResult(res, asset, opts = {}) {
      try {
        const st = res && (res.stems || (res.stats && res.stats.spw && res.stats.spw.stems) || (res.stats && res.stats.spw && res.stats.spw.stems));
        if (!st || !st.vocals || !st.accompaniment || !asset) return null;
        return await this.attachStems(asset, st, opts);
      } catch (e) { console.warn('[stems] ensureTracksFromResult', e); return { ok: false, error: String((e && e.message) || e) }; }
    },

    /** 调用 SPW 的人声 / 伴奏分离（模型只跑分离，不做打轴）并建立独立音轨 */
    async splitAsset(asset, { addTracks = true, checkpoint = true, onProgress = null, force = false } = {}) {
      if (!asset || !asset.path) return { ok: false, error: '找不到带本地路径的音频素材' };
      if (!window.api || !window.api.spw || typeof window.api.spw.separateStems !== 'function') {
        return { ok: false, error: '当前运行环境未提供人声 / 伴奏分离接口' };
      }
      if (this.hasStemTracks(asset.id) && !force) {
        return { ok: true, already: true, assetId: asset.id, tracks: S.project.tracks.filter((t) => t.stemSource === asset.id).map((t) => t.id) };
      }
      let off = null;
      if (typeof window.api.spw.onProgress === 'function' && typeof onProgress === 'function') {
        off = window.api.spw.onProgress((d) => { if (d && d.stage === 'separate') onProgress(d); });
      }
      try {
        const r = await window.api.spw.separateStems({ audioPath: asset.path, force });
        if (!r || !r.ok) return { ok: false, error: (r && r.error) || '人声 / 伴奏分离失败', unsupported: !!(r && r.unsupported) };
        const out = addTracks ? await this.attachStems(asset, { vocals: r.vocals, accompaniment: r.accompaniment }, { checkpoint }) : { ok: true };
        return { ok: true, assetId: asset.id, vocals: r.vocals, accompaniment: r.accompaniment, duration: r.duration || 0, cached: !!r.cached, attached: !!addTracks, ...out };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      } finally { if (off) { try { off(); } catch {} } }
    },

    /** 混音台「分离人声 / 伴奏」按钮入口 */
    async splitFromMixer() {
      if (this._busy) { MS.toast('正在分离人声 / 伴奏，请稍候…', 'info'); return; }
      const asset = this.findAsset();
      if (!asset) { MS.toast('工程里还没有带本地路径的歌曲', 'warn'); return; }
      if (this.hasStemTracks(asset.id)) {
        MS.toast('当前工程已包含独立的「人声」「伴奏」音轨，可在混音台分别调节音量', 'info', 3200);
        return;
      }
      this._busy = true;
      const btn = U.$('#mixer-split-stems');
      if (btn) { btn.disabled = true; btn.dataset.busy = '1'; }
      if (MS.app && MS.app.setStatus) MS.app.setStatus(`正在分离人声 / 伴奏：${asset.name}（首次约 30–90 秒）…`);
      MS.toast('正在用 HTDemucs 分离人声与伴奏，完成后会在混音台生成两条独立通道…', 'info', 3600);
      try {
        const r = await this.splitAsset(asset, { addTracks: true, checkpoint: true, onProgress: (d) => { if (MS.app && MS.app.setStatus) MS.app.setStatus(`正在分离人声 / 伴奏：${asset.name} · ${Math.round((+d.frac || 0) * 100)}%`); } });
        if (r && r.ok) {
          const msg = r.already ? '已存在独立的人声 / 伴奏轨' : '已生成独立「人声」「伴奏」轨，可在混音台分别调节音量';
          MS.toast(msg, 'success', 3800);
          if (MS.app && MS.app.setStatus) MS.app.setStatus(msg);
          if (MS.mixer && MS.mixer.render) MS.mixer.render();
        } else {
          const err = (r && r.error) || '未知错误';
          MS.toast('人声 / 伴奏分离失败：' + err, 'error', 5200);
          if (MS.app && MS.app.setStatus) MS.app.setStatus('分离失败：' + err);
        }
      } finally {
        this._busy = false;
        if (btn) { btn.disabled = false; delete btn.dataset.busy; }
      }
    }
  };

  MS.stems = STEMS;
})();