/* ============================================================================
 * Melody Studio Pro — 编排区（Tracks Area）：标尺 / 音轨头 / 时间轴画布 / 波形与频谱 / 片段编辑
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;

  const TRACK_HEADER_W = 228;
  const EDGE = 7;            // 边缘热区（px）
  const MIN_CLIP = 0.05;
  const MIN_PPS = 2, MAX_PPS = 900;

  const T = {
    els: {},
    W: 800, H: 300, rulerH: 58,
    dpr: 1,
    colors: {},
    tops: [],
    trackH: [],
    contentH: 0,
    _markerRects: [],
    _loopRect: null,
    drag: null,
    _hoverCursor: '',
    _inited: false,
    _ro: null,

    /* ------------------------------ 初始化 ------------------------------ */
    init() {
      if (this._inited) return;
      this._inited = true;
      const $ = U.$;
      this.els = {
        arrange: $('#arrange'),
        main: $('#arrange-main'),
        ruler: $('#ruler-canvas'),
        viewport: $('#timeline-viewport'),
        canvas: $('#timeline-canvas'),
        headers: $('#track-headers'),
        headersInner: $('#track-headers-inner'),
        hscroll: $('#hscroll'),
        hscrollInner: $('#hscroll-inner'),
        zoomSlider: $('#zoom-slider'),
        zoomVal: $('#zoom-val')
      };
      this.rulerCtx = this.els.ruler.getContext('2d');
      this.ctx = this.els.canvas.getContext('2d');
      this.readColors();

      // 视图设置
      S.view.pxPerSec = U.clamp(S.view.pxPerSec || 46, MIN_PPS, MAX_PPS);
      S.view.snap = !!S.settings.snapEnabled;
      S.view.snapUnit = S.settings.snapUnit || 'beat';
      S.view.snapDiv = S.settings.snapDiv || 4;
      S.view.waveformView = S.settings.waveformView || 'wave';
      S.view.follow = S.settings.followPlayhead !== false;

      this.bindCanvas();
      this.bindRuler();
      // 音轨头的事件在 buildTrackHead 中逐节点绑定（无需额外 bindHeaders）
      this.bindBar();
      this.bindDnD();
      this.bindWheel();

      this._ro = new ResizeObserver(() => this.layout());
      this._ro.observe(this.els.main);
      window.addEventListener('resize', () => this.layout());

      MS.bus.on('theme:change', () => { this.readColors(); this.draw(); });
      MS.bus.on('tick', (t) => { this.followTick(t); this.draw(); });
      MS.bus.on('playback:stop', () => this.draw());
      MS.bus.on('ui:changed', () => this.layout());

      this.layout();
    },

    readColors() {
      const cs = getComputedStyle(document.documentElement);
      const g = (n) => cs.getPropertyValue(n).trim() || '#888';
      this.colors = {
        waveBg: g('--wave-bg'), lane: g('--wave-lane'), grid: g('--wave-grid'), gridStrong: g('--wave-grid-strong'),
        waveText: g('--wave-text'), waveTextStrong: g('--wave-text-strong'), rulerBg: g('--ruler-bg'), rulerText: g('--ruler-text'),
        cycleFill: g('--cycle-fill'), cycleBar: g('--cycle-bar'), playhead: g('--playhead'), playheadSoft: g('--playhead-soft'),
        selectionRing: g('--selection-ring'), separator: g('--separator'), separatorStrong: g('--separator-strong'),
        text: g('--text'), text2: g('--text-2'), text3: g('--text-3'), accent: g('--accent'), orange: g('--orange'), panel2: g('--bg-panel-2')
      };
    },

    /* ------------------------------ 布局 ------------------------------ */
    layout() {
      if (!this.els.main) return;
      const rect = this.els.main.getBoundingClientRect();
      const vpRect = this.els.viewport.getBoundingClientRect();
      this.dpr = window.devicePixelRatio || 1;
      this.W = Math.max(100, Math.round(vpRect.width));
      this.H = Math.max(60, Math.round(vpRect.height));
      this.rulerH = Math.round(this.els.ruler.getBoundingClientRect().height) || 58;

      fitCanvas(this.els.ruler, this.W, this.rulerH, this.dpr);
      fitCanvas(this.els.canvas, this.W, this.H, this.dpr);
      this.rulerCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      this.measureTracks();
      this.clampScroll();
      this.syncScrollbar();
      this.syncZoomUI();
      void rect;
      this.draw();
    },

    measureTracks() {
      const p = S.project;
      this.tops = []; this.trackH = []; this.contentH = 0;
      if (!p) return;
      for (const tr of p.tracks) {
        this.tops.push(this.contentH);
        const h = tr.height || (tr.type === 'lyrics' ? 58 : 88);
        this.trackH.push(h);
        this.contentH += h;
      }
    },

    /** 所有内容轨的总高（不含底部留白） */
    lanesBottom() { return this.contentH; },

    clampScroll() {
      const maxY = Math.max(0, this.contentH + 120 - this.H);
      S.view.scrollY = U.clamp(S.view.scrollY || 0, 0, maxY);
      S.view.scrollX = Math.max(0, S.view.scrollX || 0);
    },

    syncScrollbar() {
      const totalW = Math.max(this.W, this.scrollExtent());
      this.els.hscrollInner.style.width = Math.round(totalW) + 'px';
      const maxScroll = Math.max(0, totalW - this.W);
      if (S.view.scrollX > maxScroll) S.view.scrollX = maxScroll;
      if (Math.abs(this.els.hscroll.scrollLeft - S.view.scrollX) > 1) this.els.hscroll.scrollLeft = S.view.scrollX;
    },

    /** 曲尾右侧留白（避免滚动到整屏空白） */
    endPad() {
      return Math.max(80, Math.min(180, Math.round((this.W || 600) * 0.14)));
    },

    scrollExtent() {
      const dur = Math.max(0, A.projectDuration());
      return dur * S.view.pxPerSec + this.endPad();
    },

    syncZoomUI() {
      const slider = this.els.zoomSlider;
      const v = U.clamp((Math.log(S.view.pxPerSec) - Math.log(MIN_PPS)) / (Math.log(MAX_PPS) - Math.log(MIN_PPS)), 0, 1);
      if (slider) {
        slider.value = String(Math.round(v * 1000));
        slider.style.setProperty('--pct', (v * 100).toFixed(1) + '%');
      }
      if (this.els.zoomVal) this.els.zoomVal.textContent = `${Math.round(S.view.pxPerSec)} px/s`;
    },

    /* ------------------------------ 坐标换算 ------------------------------ */
    xOf(t) { return t * S.view.pxPerSec - S.view.scrollX; },
    tOf(x) { return (x + S.view.scrollX) / S.view.pxPerSec; },
    beatSec() { return 60 / ((S.project && S.project.bpm) || 120); },
    snapStep() {
      if (S.view.snapUnit === 'sec') return 1 / (S.view.snapDiv || 4);
      return this.beatSec() / (S.view.snapDiv || 4);
    },
    snap(t, disable) {
      if (disable || !S.view.snap) return Math.max(0, t);
      const step = this.snapStep();
      return Math.max(0, Math.round(t / step) * step);
    },
    /** 磁吸对齐目标：播放头 / 循环区边缘 / 标记 / 其他片段与歌词行边缘 */
    snapTargets(excludeIds, excludeLineId) {
      const p = S.project, out = [];
      if (!p) return out;
      const ex = excludeIds || new Set();
      out.push({ t: 0, label: '起点' });
      out.push({ t: S.view.playhead || 0, label: '播放头' });
      if (p.loop && p.loop.enabled) {
        out.push({ t: p.loop.start, label: '循环起点' });
        out.push({ t: p.loop.end, label: '循环终点' });
      }
      for (const mk of p.markers || []) out.push({ t: mk.time, label: mk.name ? '标记 · ' + mk.name : '标记' });
      for (const c of p.clips || []) {
        if (ex.has(c.id)) continue;
        out.push({ t: c.start, label: '片段起点' });
        out.push({ t: c.start + c.duration, label: '片段终点' });
      }
      for (const c of p.midiClips || []) {
        if (ex.has(c.id)) continue;
        out.push({ t: c.start, label: 'MIDI 起点' });
        out.push({ t: c.start + c.duration, label: 'MIDI 终点' });
      }
      for (const l of p.lyrics || []) {
        if (excludeLineId && l.id === excludeLineId) continue;
        if (l.start != null) out.push({ t: l.start, label: '歌词起点' });
        if (l.end != null) out.push({ t: l.end, label: '歌词终点' });
      }
      return out.filter((x) => x.t != null && isFinite(x.t) && x.t >= 0);
    },
    magnetTargetsCache: null,
    /** 返回磁吸偏移 { delta, guide }；在阈值内优先吸附到轴线目标，否则回落到网格吸附 */
    magnetSnap(times, excludeIds, excludeLineId, free) {
      if (free || !S.view.snap) return { delta: null, guide: null };
      const targets = this.snapTargets(excludeIds, excludeLineId);
      const thr = U.clamp(9 / S.view.pxPerSec, 0.015, 0.35);
      let best = null;
      for (const t of times) {
        if (t == null || !isFinite(t)) continue;
        for (const tg of targets) {
          const d = tg.t - t;
          const ad = Math.abs(d);
          if (ad <= thr && (!best || ad < best.ad)) best = { d, ad, tg };
        }
      }
      if (best) return { delta: best.d, guide: { t: best.tg.t, label: best.tg.label } };
      return { delta: null, guide: null };
    },
    trackTop(i) { return this.tops[i] || 0; },
    trackAtContentY(y) {
      for (let i = 0; i < this.tops.length; i++) {
        if (y >= this.tops[i] && y < this.tops[i] + this.trackH[i]) return i;
      }
      return -1;
    },
    clipRect(clip) {
      const p = S.project;
      const ti = p.tracks.findIndex((t) => t.id === clip.trackId);
      if (ti < 0) return null;
      const x = this.xOf(clip.start);
      const w = Math.max(2, clip.duration * S.view.pxPerSec);
      const y = this.tops[ti] - S.view.scrollY + 3;
      const h = this.trackH[ti] - 7;
      return { x, y, w, h, ti };
    },
    isSelected(id) {
      const sel = S.selection;
      return sel.ids.includes(id) && (sel.kind === 'clip' || sel.kind === 'midi' || sel.kind === 'lyric');
    },

    /* ------------------------------ 缩放 / 滚动 ------------------------------ */
    setZoom(pps, anchorX) {
      pps = U.clamp(pps, MIN_PPS, MAX_PPS);
      const ax = anchorX == null ? this.W / 2 : anchorX;
      const tAtAnchor = this.tOf(ax);
      S.view.pxPerSec = pps;
      S.view.scrollX = Math.max(0, tAtAnchor * pps - ax);
      this.clampScroll();
      this.syncScrollbar();
      this.syncZoomUI();
      this.draw();
    },
    zoomBy(f, anchorX) { this.setZoom(S.view.pxPerSec * f, anchorX); },
    zoomToFit() {
      const end = Math.max(4, A.projectDuration());
      // 给曲尾留白预留宽度，确保「适应全曲」后不再出现横向滚动条
      const pps = U.clamp((this.W - 24 - this.endPad()) / end, MIN_PPS, MAX_PPS);
      S.view.scrollX = 0;
      this.setZoom(pps, 0);
    },
    scrollTo(x, y) {
      const maxScroll = Math.max(0, this.scrollExtent() - this.W);
      S.view.scrollX = U.clamp(x, 0, maxScroll);
      if (y != null) S.view.scrollY = y;
      this.clampScroll();
      this.syncScrollbar();
      this.draw();
    },
    scrollBy(dx, dy) { this.scrollTo(S.view.scrollX + dx, S.view.scrollY + dy); },
    followTick(t) {
      if (!S.view.follow || !S.playing) return;
      const x = this.xOf(t);
      if (x > this.W - 40) this.scrollTo(t * S.view.pxPerSec - this.W * 0.18);
      else if (x < 0) this.scrollTo(t * S.view.pxPerSec - 20);
    },
    /** 将某个时间滚动到可见 */
    revealTime(t, center) {
      const x = this.xOf(t);
      if (center) { this.scrollTo(t * S.view.pxPerSec - this.W * 0.4); return; }
      if (x < 0 || x > this.W - 60) this.scrollTo(t * S.view.pxPerSec - this.W * 0.3);
    },
    /** 数值设置播放头（0..duration），由 app 调用 */
    setPlayhead(t, opts = {}) {
      t = U.clamp(t, 0, A.projectDuration());
      if (!opts.noSnap && opts.snap) t = this.snap(t);
      if (MS.audio.playing) MS.audio.seek(t);
      else { S.view.playhead = t; if (MS.audio.onTick) MS.audio.onTick(t); MS.bus.emit('playhead', t); }
      if (opts.reveal) this.revealTime(t);
      else this.draw();
    },

    /* ------------------------------ 轨道头 ------------------------------ */
    buildTrackHeaders() {
      const wrap = this.els.headersInner;
      if (!wrap) return;
      const p = S.project;
      wrap.innerHTML = '';
      if (!p) return;
      p.tracks.forEach((tr, i) => wrap.appendChild(this.buildTrackHead(tr, i)));
      this.measureTracks();
      this.applyHeaderLayout();
    },

    applyHeaderLayout() {
      const wrap = this.els.headersInner;
      if (!wrap) return;
      wrap.style.transform = `translateY(${-Math.round(S.view.scrollY)}px)`;
      Array.from(wrap.children).forEach((node, i) => { node.style.height = (this.trackH[i] || 88) + 'px'; });
    },

    buildTrackHead(tr, index) {
      const p = S.project;
      const node = U.el('div', { class: 'track-head', dataset: { id: tr.id, idx: String(index) } });
      node.style.height = (tr.height || 88) + 'px';
      if (S.selection.trackId === tr.id) node.classList.add('selected');
      if (tr.armed) node.classList.add('rec-armed');
      const color = U.el('div', { class: 'th-color' }); color.style.background = tr.color;
      const body = U.el('div', { class: 'th-body' });
      const typeIcon = tr.type === 'audio' ? 'wave' : tr.type === 'midi' ? 'piano' : 'lyrics';
      const topChildren = [];
      if (tr.type !== 'lyrics') {
        topChildren.push(U.el('span', { class: 'th-grip', html: MS.icon('dotsV', 13), title: '拖动调整音轨顺序' }));
      }
      topChildren.push(
        U.el('span', { class: 'th-type', html: MS.icon(typeIcon, 13) }),
        U.el('span', { class: 'th-name', text: tr.name, title: tr.name + '（双击重命名）' })
      );
      const top = U.el('div', { class: 'th-top' }, topChildren);
      if (tr.groupId) {
        const grp = (p.groups || []).find((g) => g.id === tr.groupId);
        if (grp) top.appendChild(U.el('span', { class: 'th-group-tag', text: grp.name, title: '分组：' + grp.name }));
      }
      const ctrls = U.el('div', { class: 'th-ctrls' });
      if (tr.type !== 'lyrics') {
        ctrls.append(
          mkFlagBtn('M', 'm', '静音', tr.muted),
          mkFlagBtn('S', 's', '独奏', tr.solo),
          mkFlagBtn('●', 'r', '录音预备（点击后在播放头处录音）', tr.armed),
          mkFlagBtn(MS.icon('lock', 11), 'lock', '锁定音轨（禁止编辑）', tr.locked, true)
        );
        if (tr.type === 'audio') {
          ctrls.appendChild(U.el('button', { class: 'th-btn', 'data-flag': 'props', title: '轨道属性（检查器）', html: MS.icon('sliders', 11) }));
        }
      } else {
        ctrls.appendChild(U.el('span', { class: 'th-group-tag', text: '跟随下方歌词编辑器', style: { maxWidth: 'none', background: 'transparent', paddingLeft: '0' } }));
      }
      body.append(top, ctrls);

      if (tr.type === 'audio' || tr.type === 'midi') {
        const row = U.el('div', { class: 'th-ctrls', style: { gap: '5px' } });
        const vol = U.el('input', { type: 'range', class: 'th-vol', min: '0', max: '1.5', step: '0.01', value: String(tr.volume == null ? 1 : tr.volume), title: '轨道音量' });
        vol.style.setProperty('--pct', Math.round((tr.volume == null ? 1 : tr.volume) / 1.5 * 100) + '%');
        row.appendChild(vol);
        if (tr.type === 'midi') row.appendChild(U.el('span', { class: 'th-group-tag', text: MS.midi.INSTRUMENTS[tr.instrument || 'piano'] ? MS.midi.INSTRUMENTS[tr.instrument || 'piano'].label : '大钢琴' }));
        body.appendChild(row);
        vol.addEventListener('input', () => {
          const v = parseFloat(vol.value);
          tr.volume = v;
          vol.style.setProperty('--pct', Math.round(v / 1.5 * 100) + '%');
          A.applyMix();
          if (MS.inspector) MS.inspector.refreshLive && MS.inspector.refreshLive();
        });
        vol.addEventListener('change', () => { if (MS.app) MS.app.touch(); });
      }
      node.append(color, body);

      // ---- 事件 ----
      node.addEventListener('mousedown', (e) => {
        if (e.target.closest('button') || e.target.closest('input')) return;
        if (MS.app) MS.app.selectTrack(tr.id);
      });
      node.addEventListener('dblclick', (e) => {
        if (e.target.closest('button') || e.target.closest('input')) return;
        this.startRenameTrack(tr.id, node);
      });
      node.addEventListener('contextmenu', (e) => { e.preventDefault(); if (MS.app) MS.app.selectTrack(tr.id); this.trackContextMenu(tr, e.clientX, e.clientY); });
      node.addEventListener('pointerdown', (e) => {
        if (tr.type === 'lyrics' || e.button !== 0) return;
        if (e.target.closest('button,input,select,textarea,.th-name-input')) return;
        this.beginTrackReorder(e, tr, node);
      });
      node.querySelectorAll('.th-btn').forEach((btn) => {
        const cls = btn.dataset.flag;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (cls === 'props') { if (MS.app) { MS.app.selectTrack(tr.id); MS.app.openInspector && MS.app.openInspector('track'); } return; }
          if (cls === 'r') { if (MS.app) MS.app.armTrack(tr.id); return; }
          if (MS.app) MS.app.toggleTrackFlag(tr.id, cls === 'm' ? 'muted' : cls === 's' ? 'solo' : 'locked');
        });
      });
      return node;
    },

    /** 拖动音轨头上下排序（歌词轨固定在顶部，其余音轨自由拖动） */
    beginTrackReorder(e, tr, node) {
      const startY = e.clientY;
      let active = false;
      let line = null;
      let targetIndex = null;
      const onMove = (ev) => {
        if (!active) {
          if (Math.abs(ev.clientY - startY) < 6) return;
          active = true;
          node.classList.add('reordering');
          document.body.classList.add('track-reordering');
          line = U.el('div', { class: 'track-drop-line' });
          this.els.headers.appendChild(line);
          try { node.setPointerCapture(e.pointerId); } catch {}
        }
        ev.preventDefault();
        const p = S.project; if (!p) return;
        const hr = this.els.headers.getBoundingClientRect();
        const yContent = ev.clientY - hr.top + S.view.scrollY;
        const dragIdx = p.tracks.indexOf(tr);
        let insertAt = p.tracks.length;
        let boundaryY = this.contentH;
        for (let i = 0; i < p.tracks.length; i++) {
          if (i === dragIdx || p.tracks[i].type === 'lyrics') continue;
          const topY = this.tops[i] || 0;
          const botY = topY + (this.trackH[i] || 80);
          if (yContent < (topY + botY) / 2) {
            insertAt = i; boundaryY = topY; break;
          }
        }
        let finalIdx = insertAt;
        if (dragIdx >= 0 && dragIdx < finalIdx) finalIdx -= 1;
        const lyricIdx = p.tracks.findIndex((t) => t.type === 'lyrics');
        finalIdx = U.clamp(finalIdx, lyricIdx + 1, p.tracks.length - 1);
        targetIndex = finalIdx;
        if (line) {
          const yPx = U.clamp(boundaryY - S.view.scrollY, 0, Math.max(0, this.els.headers.clientHeight - 2));
          line.style.top = Math.round(yPx) + 'px';
        }
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        document.body.classList.remove('track-reordering');
        node.classList.remove('reordering');
        if (line) { line.remove(); line = null; }
        try { node.releasePointerCapture(e.pointerId); } catch {}
      };
      const onUp = () => {
        if (!active) { cleanup(); return; }
        cleanup();
        if (targetIndex == null) return;
        const p = S.project; if (!p) return;
        const curIdx = p.tracks.indexOf(tr);
        if (targetIndex === curIdx) return;
        if (MS.app) MS.app.checkpoint('调整音轨顺序');
        p.tracks.splice(curIdx, 1);
        p.tracks.splice(targetIndex, 0, tr);
        S.selection.trackId = tr.id;
        if (MS.app) {
          MS.app.touch({ headers: true });
          MS.app.setStatus(`已将「${tr.name}」移动到第 ${targetIndex + 1} 轨`);
          MS.bus.emit('selection:changed');
          if (MS.inspector) MS.inspector.refresh();
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },

    startRenameTrack(id, headNode) {
      const tr = S.project.tracks.find((t) => t.id === id);
      if (!tr) return;
      const span = headNode.querySelector('.th-name');
      if (!span || headNode.querySelector('.th-name-input')) return;
      const input = U.el('input', { class: 'th-name-input', type: 'text', value: tr.name, maxlength: '40' });
      span.replaceWith(input);
      input.focus(); input.select();
      let done = false;
      const commit = (save) => {
        if (done) return; done = true;
        const name = input.value.trim();
        if (save && name && name !== tr.name) {
          if (MS.app) MS.app.checkpoint('重命名音轨');
          tr.name = name;
          if (MS.app) MS.app.touch({ headers: true });
        } else { input.replaceWith(span); }
        this.buildTrackHeaders();
        this.updateHeaderStates();
      };
      input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') commit(true); else if (e.key === 'Escape') commit(false); });
      input.addEventListener('blur', () => commit(true));
      input.addEventListener('mousedown', (e) => e.stopPropagation());
      input.addEventListener('dblclick', (e) => e.stopPropagation());
    },

    trackContextMenu(tr, x, y) {
      const p = S.project;
      const idx = p.tracks.indexOf(tr);
      const colors = S.TRACK_COLORS;
      const groups = p.groups || [];
      const items = [
        { label: '重命名…', icon: 'pencil', action: () => { const node = this.els.headersInner.querySelector(`.track-head[data-id="${tr.id}"]`); if (node) this.startRenameTrack(tr.id, node); } },
        { label: '更改颜色', icon: 'palette', submenu: colors.map((c) => ({ label: c, action: () => { if (MS.app) MS.app.checkpoint('更改音轨颜色'); tr.color = c; if (MS.app) MS.app.touch({ headers: true }); } })) },
        '-',
        { label: '添加音频轨', icon: 'wave', action: () => MS.app && MS.app.addTrack('audio') },
        { label: '添加 MIDI 轨', icon: 'piano', action: () => MS.app && MS.app.addTrack('midi') },
        { label: '复制音轨', icon: 'copy', action: () => MS.app && MS.app.duplicateTrack(tr.id) },
        { label: '上移', icon: 'chevronUp', disabled: idx <= 0 || tr.type === 'lyrics', action: () => MS.app && MS.app.moveTrack(tr.id, -1) },
        { label: '下移', icon: 'chevronDown', disabled: idx >= p.tracks.length - 1, action: () => MS.app && MS.app.moveTrack(tr.id, 1) }
      ];
      if (tr.type === 'midi') {
        items.push('-', { label: '音色', icon: 'music', submenu: Object.keys(MS.midi.INSTRUMENTS).map((k) => ({ label: MS.midi.INSTRUMENTS[k].label, checked: (tr.instrument || 'piano') === k, action: () => { if (MS.app) MS.app.checkpoint('切换音色'); tr.instrument = k; p.midiClips.filter((c) => c.trackId === tr.id).forEach((c) => { c.instrument = k; }); if (MS.app) MS.app.touch({ headers: true }); } })) });
      }
      if (tr.type !== 'lyrics') {
        const gsub = groups.map((g) => ({ label: g.name, checked: tr.groupId === g.id, action: () => { if (MS.app) MS.app.checkpoint('音轨分组'); tr.groupId = tr.groupId === g.id ? null : g.id; if (MS.app) MS.app.touch({ headers: true }); } }));
        gsub.push('-', { label: '新建分组…', icon: 'plus', action: () => MS.sheets && MS.sheets.newGroupSheet(tr.id) });
        if (tr.groupId) gsub.push({ label: '移出分组', icon: 'close', action: () => { if (MS.app) MS.app.checkpoint('移出分组'); tr.groupId = null; if (MS.app) MS.app.touch({ headers: true }); } });
        items.push('-', { label: '音轨分组', icon: 'group', submenu: gsub });
      }
      if (tr.type === 'midi') items.push('-', { label: '在钢琴卷帘中编辑', icon: 'piano', action: () => { if (MS.app) MS.app.openBottom('piano'); } });
      if (tr.type === 'lyrics') items.push('-', { label: '清空歌词轨道', icon: 'trash', danger: true, disabled: !p.lyrics.length, action: () => { if (MS.lyricEditor) MS.lyricEditor.clearAll(); } });
      items.push('-', { label: '删除音轨', icon: 'trash', danger: true, disabled: tr.type === 'lyrics', action: async () => {
        if (tr.type === 'lyrics') return;
        const cnt = p.clips.filter((c) => c.trackId === tr.id).length + p.midiClips.filter((c) => c.trackId === tr.id).length;
        if (cnt > 0) {
          const ok = await MS.confirm('删除音轨？', `“${tr.name}”上还有 ${cnt} 个片段，删除后可通过撤销恢复。`, { danger: true, okText: '删除' });
          if (!ok) return;
        }
        MS.app && MS.app.removeTrack(tr.id);
      } });
      MS.contextMenu(items, x, y);
    },

    updateHeaderStates() {
      const wrap = this.els.headersInner;
      if (!wrap) return;
      Array.from(wrap.children).forEach((node, i) => {
        const tr = S.project && S.project.tracks[i];
        if (!tr) return;
        node.classList.toggle('selected', S.selection.trackId === tr.id);
        node.classList.toggle('rec-armed', !!tr.armed);
        const btns = node.querySelectorAll('.th-ctrls .th-btn');
        const flag = (f) => node.querySelector(`.th-btn[data-flag="${f}"]`);
        const fm = flag('m'), fs = flag('s'), fr = flag('r'), fl = flag('lock');
        if (fm) fm.classList.toggle('on', !!tr.muted);
        if (fs) fs.classList.toggle('on', !!tr.solo);
        if (fr) fr.classList.toggle('on', !!tr.armed);
        if (fl) fl.classList.toggle('on', !!tr.locked);
      });
    },

    /* ------------------------------ 顶栏按钮绑定 ------------------------------ */
    bindBar() {
      const $ = U.$;
      const waveBtn = $('#view-wave'), specBtn = $('#view-spectrum');
      const applyView = () => {
        waveBtn && waveBtn.classList.toggle('active', S.view.waveformView === 'wave');
        specBtn && specBtn.classList.toggle('active', S.view.waveformView === 'spectrum');
        const p = S.project;
        if (p) p.lyricStyle && (p.lyricStyle._view = S.view.waveformView);
        this.draw();
      };
      this.applyViewButtons = applyView;
      waveBtn && waveBtn.addEventListener('click', () => { S.view.waveformView = 'wave'; S.settings.waveformView = 'wave'; S.saveSettings(); applyView(); });
      specBtn && specBtn.addEventListener('click', () => { S.view.waveformView = 'spectrum'; S.settings.waveformView = 'spectrum'; S.saveSettings(); applyView(); });
      $('#btn-zoom-out') && $('#btn-zoom-out').addEventListener('click', () => this.zoomBy(1 / 1.35));
      $('#btn-zoom-in') && $('#btn-zoom-in').addEventListener('click', () => this.zoomBy(1.35));
      $('#btn-zoom-fit') && $('#btn-zoom-fit').addEventListener('click', () => this.zoomToFit());
      $('#btn-add-marker') && $('#btn-add-marker').addEventListener('click', () => MS.app && MS.app.addMarker());
      const followBtn = $('#btn-follow');
      const syncFollow = () => { followBtn && followBtn.classList.toggle('on', S.view.follow); if (followBtn) followBtn.setAttribute('aria-pressed', String(!!S.view.follow)); };
      this.syncFollow = syncFollow;
      followBtn && followBtn.addEventListener('click', () => { S.view.follow = !S.view.follow; S.settings.followPlayhead = S.view.follow; S.saveSettings(); syncFollow(); });
      syncFollow();
      applyView();

      this.els.zoomSlider && this.els.zoomSlider.addEventListener('input', () => {
        const v = parseInt(this.els.zoomSlider.value, 10) / 1000;
        this.els.zoomSlider.style.setProperty('--pct', (v * 100) + '%');
        const pps = Math.exp(Math.log(MIN_PPS) + v * (Math.log(MAX_PPS) - Math.log(MIN_PPS)));
        this.setZoom(pps, this.W / 2);
        if (this.els.zoomVal) this.els.zoomVal.textContent = `${Math.round(pps)} px/s`;
      });

      const hsc = this.els.hscroll;
      hsc && hsc.addEventListener('scroll', () => {
        if (this._syncingScroll) return;
        S.view.scrollX = hsc.scrollLeft;
        this.draw();
      });
    },

    /* ------------------------------ 滚轮 / 拖放 ------------------------------ */
    bindWheel() {
      const vp = this.els.viewport;
      vp.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const r = vp.getBoundingClientRect();
          const ax = e.clientX - r.left;
          this.zoomBy(Math.exp(-e.deltaY * 0.0022), ax);
        } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.6) {
          const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          this.scrollBy(dx, null);
        } else {
          this.scrollBy(S.view.scrollX, S.view.scrollY + e.deltaY);
        }
      }, { passive: false });
      this.els.ruler.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const r = vp.getBoundingClientRect();
          this.zoomBy(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left);
        } else { this.scrollBy(e.deltaY + e.deltaX, null); }
      }, { passive: false });
      this.els.headers.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.scrollBy(S.view.scrollX, S.view.scrollY + (e.deltaY || 0));
      }, { passive: false });
    },

    bindDnD() {
      const vp = this.els.viewport;
      let indicator = null;
      const ensureIndicator = () => {
        if (!indicator) { indicator = U.el('div', { class: 'drop-indicator' }, U.el('div', { class: 'drop-tip', text: '新音轨' })); vp.parentElement.appendChild(indicator); }
        return indicator;
      };
      vp.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        const r = vp.getBoundingClientRect();
        const x = e.clientX - r.left;
        const p = S.project;
        if (!p) return;
        const t = this.snap(this.tOf(x), e.shiftKey);
        const ind = ensureIndicator();
        ind.style.display = 'block';
        ind.style.left = Math.round(x) + 'px';
        ind.style.top = '0px';
        ind.style.width = '2px';
        ind.style.height = Math.max(50, this.contentH || this.H) + 'px';
        const cols = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
        ind.style.background = 'transparent';
        ind.style.borderLeft = '1.5px dashed ' + (cols || '#0a84ff');
        ind.style.borderRight = 'none';
        ind.style.borderRadius = '0';
        const tip = ind.querySelector('.drop-tip');
        if (tip) tip.textContent = `新音轨 · ${U.fmtTime(Math.max(0, t), false)}`;
      });
      vp.addEventListener('dragleave', () => { if (indicator) indicator.style.display = 'none'; });
      vp.addEventListener('drop', (e) => {
        e.preventDefault();
        if (indicator) indicator.style.display = 'none';
        const files = Array.from(e.dataTransfer.files || []);
        if (!files.length) return;
        const r = vp.getBoundingClientRect();
        const x = e.clientX - r.left;
        const t = this.snap(this.tOf(x), e.shiftKey);
        // 拖入音频：始终新建音轨，不覆盖/不叠到已有音轨
        if (MS.app && MS.app.importFiles) MS.app.importFiles(files, { trackId: null, time: t });
      });
    },

    /* ------------------------------ 时间轴画布事件 ------------------------------ */
    bindCanvas() {
      const cv = this.els.canvas;
      cv.addEventListener('pointerdown', (e) => this.onPointerDown(e));
      cv.addEventListener('pointermove', (e) => this.onPointerMove(e));
      cv.addEventListener('pointerup', (e) => this.onPointerUp(e));
      cv.addEventListener('pointercancel', (e) => this.onPointerUp(e));
      cv.addEventListener('dblclick', (e) => this.onDblClick(e));
      cv.addEventListener('contextmenu', (e) => { e.preventDefault(); this.onContextMenu(e); });
    },

    eventPos(e, el) {
      const r = (el || this.els.canvas).getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    },

    /** 命中检测：返回 {type, ...} */
    hitTest(x, y) {
      const p = S.project;
      if (!p) return { type: 'none' };
      const contentY = y + S.view.scrollY;
      const ti = this.trackAtContentY(contentY);
      if (ti < 0) return { type: 'empty', ti: -1 };
      const tr = p.tracks[ti];
      if (tr.type === 'lyrics') {
        for (const l of p.lyrics) {
          if (l.start == null) continue;
          let nextStart = null;
          for (const o of p.lyrics) {
            if (o.start != null && o.start > l.start + 1e-4 && (nextStart == null || o.start < nextStart)) nextStart = o.start;
          }
          const end = l.end != null ? l.end : (nextStart != null ? nextStart : l.start + 4);
          const cx = this.xOf(l.start), cw = Math.max(2, (end - l.start) * S.view.pxPerSec);
          if (x >= cx - 3 && x <= cx + cw + 3) {
            return { type: 'lyric', kind: 'lyrics', ti, tr, line: l, zone: x < cx + 6 ? 'l' : x > cx + cw - 6 ? 'r' : 'body', edge: Math.min(Math.abs(x - cx), Math.abs(x - (cx + cw))) };
          }
        }
        return { type: 'lane', ti, tr };
      }
      const laneTop = this.tops[ti] - S.view.scrollY;
      const laneH = this.trackH[ti];
      const list = tr.type === 'audio' ? p.clips : p.midiClips;
      // 从后往前命中（上层优先）
      for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i];
        if (c.trackId !== tr.id) continue;
        const rect = this.clipRect(c);
        if (!rect) continue;
        if (x < rect.x - 2 || x > rect.x + rect.w + 2 || y < rect.y || y > rect.y + rect.h) continue;
        if (tr.locked) return { type: 'clip', ti, tr, clip: c, kind: tr.type, zone: 'body', locked: true, rect };
        // 交点：包络 / 淡化手柄
        const topZone = y <= rect.y + 14;
        if (tr.type === 'audio') {
          const fadeInX = rect.x + (c.fadeIn || 0) * S.view.pxPerSec;
          const fadeOutX = rect.x + rect.w - (c.fadeOut || 0) * S.view.pxPerSec;
          if (topZone && rect.w > 28 && Math.abs(x - fadeInX) <= 6 && (c.fadeIn || 0) > 0) return { type: 'clip', ti, tr, clip: c, kind: 'audio', zone: 'fadeIn', rect };
          if (topZone && rect.w > 28 && Math.abs(x - fadeOutX) <= 6 && (c.fadeOut || 0) > 0) return { type: 'clip', ti, tr, clip: c, kind: 'audio', zone: 'fadeOut', rect };
          if (topZone && rect.w > 28 && Math.abs(x - fadeInX) <= 6 && !(c.fadeIn > 0)) return { type: 'clip', ti, tr, clip: c, kind: 'audio', zone: 'fadeIn', rect };
          if (topZone && rect.w > 28 && Math.abs(x - fadeOutX) <= 6 && !(c.fadeOut > 0)) return { type: 'clip', ti, tr, clip: c, kind: 'audio', zone: 'fadeOut', rect };
          if (c.envelope && c.envelope.length) {
            for (let k = 0; k < c.envelope.length; k++) {
              const pt = c.envelope[k];
              const px = rect.x + pt.t * S.view.pxPerSec;
              const py = rect.y + rect.h - (U.clamp(pt.v, 0, 2) / 2) * rect.h;
              if (Math.hypot(x - px, y - py) <= 7) return { type: 'clip', ti, tr, clip: c, kind: 'audio', zone: 'env', envIndex: k, rect };
            }
          }
        }
        if (Math.abs(x - rect.x) <= EDGE) return { type: 'clip', ti, tr, clip: c, kind: tr.type, zone: 'l', rect };
        if (Math.abs(x - (rect.x + rect.w)) <= EDGE) return { type: 'clip', ti, tr, clip: c, kind: tr.type, zone: 'r', rect };
        return { type: 'clip', ti, tr, clip: c, kind: tr.type, zone: 'body', rect };
      }
      return { type: 'lane', ti, tr };
    },

    onPointerDown(e) {
      if (e.button === 1) {
        e.preventDefault();
        this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, scrollX: S.view.scrollX, scrollY: S.view.scrollY };
        this.els.canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      const p = S.project;
      if (!p) return;
      const { x, y } = this.eventPos(e);
      const hit = this.hitTest(x, y);
      this.els.canvas.setPointerCapture(e.pointerId);

      if (hit.type === 'clip' || hit.type === 'lyric') {
        const id = hit.type === 'lyric' ? hit.line.id : hit.clip.id;
        if (MS.app) MS.app.selectTrack(hit.tr.id, { silent: hit.type !== 'clip' && hit.type !== 'lyric' ? false : true });
        if (hit.locked) { this.drag = null; return; }
        if (hit.kind === 'lyrics') {
          if (MS.app) MS.app.selectLyric(hit.line.id, { reveal: false });
          const orig = { start: hit.line.start, end: hit.line.end };
          this.drag = { mode: 'lyric-move', line: hit.line, orig, t0: this.tOf(x), zone: hit.zone, x0: x };
          return;
        }
        // 选择
        const sel = S.selection;
        const already = sel.ids.includes(id);
        if (e.shiftKey || e.metaKey || e.ctrlKey) {
          if (already) { if (MS.app) MS.app.setSelection(hit.kind, sel.ids.filter((i) => i !== id), hit.tr.id); this.drag = null; return; }
          const base = (sel.kind === hit.kind) ? sel.ids : [];
          if (MS.app) MS.app.setSelection(hit.kind, [...base, id], hit.tr.id);
        } else if (!already) {
          if (MS.app) MS.app.setSelection(hit.kind, [id], hit.tr.id);
        } else {
          if (MS.app) MS.app.selectTrack(hit.tr.id, { silent: true });
        }
        MS.audio.resume();

        // 开始拖拽
        if (hit.zone === 'env' && e.altKey) { // Alt+点包络点 = 删除
          hit.clip.envelope.splice(hit.envIndex, 1);
          if (MS.app) MS.app.touch();
          return;
        }
        const selected = hit.kind === 'audio' ? MS.selectedClips() : MS.selectedMidiClips();
        const dragClips = (selected.length ? selected : [hit.clip]).map((c) => ({ c, start: c.start, duration: c.duration, trackId: c.trackId, inPoint: c.inPoint || 0, fadeIn: c.fadeIn || 0, fadeOut: c.fadeOut || 0, envelope: c.envelope ? c.envelope.map((q) => ({ ...q })) : null }));
        this.drag = {
          mode: hit.zone === 'body' ? 'move' : hit.zone, hit, clips: dragClips, t0: this.tOf(x), x0: x, y0: y,
          moved: false, copied: false, altCopy: !!e.altKey && hit.zone === 'body', checkpointed: false, envIndex: hit.envIndex,
          hoverTi: -1
        };
        // Alt 拖动 = 复制到新音轨；Alt 单击（未拖动）在松手时添加包络点，两者不再互相抢事件
        return;
      }

      if (hit.type === 'lane' || hit.type === 'empty') {
        // 点击空白：取消选择 + 设置播放头 + 可拖出框选
        if (hit.ti >= 0 && MS.app) MS.app.selectTrack(hit.tr.id, { silent: true });
        this.setPlayhead(this.tOf(x), { reveal: false });
        if (MS.app) MS.app.clearSelection();
        this.drag = { mode: 'marquee', x0: x, y0: y, x1: x, y1: y, moved: false, ti: hit.ti };
        return;
      }
    },

    onPointerMove(e) {
      const { x, y } = this.eventPos(e);
      const d = this.drag;
      if (!d) { this.updateHoverCursor(x, y); return; }
      if (d.mode === 'pan') {
        this.scrollTo(d.scrollX - (e.clientX - d.sx), d.scrollY - (e.clientY - d.sy));
        return;
      }
      if (d.mode === 'marquee') {
        d.x1 = x; d.y1 = y;
        if (Math.abs(x - d.x0) > 4 || Math.abs(y - d.y0) > 4) d.moved = true;
        this.draw();
        return;
      }
      if (d.mode === 'lyric-move') {
        const dt = this.tOf(x) - d.t0;
        const free = e.shiftKey;
        if (d.zone === 'body') {
          const dur = d.orig.end - d.orig.start;
          const mg = this.magnetSnap([d.orig.start + dt, d.orig.end + dt], null, d.line.id, free);
          d.snapGuide = mg.guide;
          const ns = mg.delta != null ? Math.max(0, d.orig.start + dt + mg.delta) : Math.max(0, this.snap(d.orig.start + dt, free));
          d.line.start = Math.round(ns * 1000) / 1000; d.line.end = Math.round((ns + dur) * 1000) / 1000;
        } else if (d.zone === 'l') {
          const mg = this.magnetSnap([d.orig.start + dt], null, d.line.id, free);
          d.snapGuide = mg.guide;
          const ns = mg.delta != null ? d.orig.start + dt + mg.delta : this.snap(d.orig.start + dt, free);
          d.line.start = Math.round(Math.max(0, Math.min(ns, d.orig.end - 0.2)) * 1000) / 1000;
        } else {
          const mg = this.magnetSnap([d.orig.end + dt], null, d.line.id, free);
          d.snapGuide = mg.guide;
          const ne = mg.delta != null ? d.orig.end + dt + mg.delta : this.snap(d.orig.end + dt, free);
          d.line.end = Math.round(Math.max(ne, d.orig.start + 0.2) * 1000) / 1000;
        }
        d.moved = true;
        this.draw();
        MS.scheduleFrame('lyric-live', () => MS.lyricEditor && MS.lyricEditor.refreshRow && MS.lyricEditor.refreshRow(d.line.id));
        return;
      }
      if (d.mode === 'env') {
        const c = d._envClip; const r = this.hit.rect; const pt = d._envPt;
        if (!d.checkpointed) { MS.app && MS.app.checkpoint('调整音量包络'); d.checkpointed = true; }
        pt.t = U.clamp(d.t0 + (this.tOf(x) - d.t0), 0, c.duration);
        pt.v = U.clamp((1 - (y - r.y) / r.h) * 2, 0, 2);
        d.moved = true;
        this.draw();
        return;
      }
      if (!d.clips) return;
      const dtRaw = this.tOf(x) - d.t0;
      const free = e.shiftKey;
      if (d.mode === 'move') {
        if (!d.moved && Math.abs(x - d.x0) < 3 && Math.abs(y - d.y0) < 3) return;
        d.moved = true;
        if (!d.checkpointed) { MS.app && MS.app.checkpoint(d.altCopy ? '复制片段到新音轨' : '移动片段'); d.checkpointed = true; }
        const first = d.clips[0];
        const exIds = new Set(d.clips.map((x) => x.c.id));
        const edgeTimes = [];
        for (const cd of d.clips) edgeTimes.push(cd.start + dtRaw, cd.start + cd.duration + dtRaw);
        const mg = this.magnetSnap(edgeTimes, exIds, null, free);
        d.snapGuide = mg.guide;
        const snappedStart = mg.delta != null ? Math.max(0, first.start + dtRaw + mg.delta) : this.snap(first.start + dtRaw, free);
        const delta = snappedStart - first.start;
        for (const cd of d.clips) cd.c.start = Math.max(0, cd.start + delta);
        // 拖动到其他同类音轨（音频片段 → 音频轨，MIDI 片段 → MIDI 轨）
        if (!d.altCopy) {
          const ti = this.trackAtContentY(y + S.view.scrollY);
          const tr = ti >= 0 ? S.project.tracks[ti] : null;
          const wantType = d.hit.kind === 'audio' ? 'audio' : 'midi';
          if (tr && tr.type === wantType && !tr.locked) {
            d.hoverTi = ti;
            for (const cd of d.clips) cd.c.trackId = tr.id;
          } else if (ti < 0 || !tr || tr.type !== wantType) {
            d.hoverTi = -1;
          }
        }
        this.draw();
        MS.scheduleFrame('insp-live', () => MS.inspector && MS.inspector.refreshLive && MS.inspector.refreshLive());
        return;
      }
      if (d.mode === 'l' || d.mode === 'r') {
        d.moved = true;
        if (!d.checkpointed) { MS.app && MS.app.checkpoint('裁剪片段'); d.checkpointed = true; }
        for (const cd of d.clips) {
          const c = cd.c;
          const exIds = new Set(d.clips.map((x) => x.c.id));
          if (d.mode === 'l') {
            const mg = this.magnetSnap([cd.start + dtRaw], exIds, null, free);
            d.snapGuide = mg.guide;
            let ns = mg.delta != null ? cd.start + dtRaw + mg.delta : this.snap(cd.start + dtRaw, free);
            ns = U.clamp(ns, 0, cd.start + cd.duration - MIN_CLIP);
            let dStart = ns - cd.start;
            if (d.hit.kind === 'audio') {
              const rate = c.rate || 1;
              if (dStart < 0 && cd.inPoint + dStart * rate < 0) {
                dStart = -cd.inPoint / rate;
                ns = cd.start + dStart;
              }
              c.inPoint = Math.max(0, cd.inPoint + dStart * rate);
            }
            c.start = ns; c.duration = cd.duration - dStart;
          } else {
            const mg = this.magnetSnap([cd.start + cd.duration + dtRaw], exIds, null, free);
            d.snapGuide = mg.guide;
            let ne = mg.delta != null ? cd.start + cd.duration + dtRaw + mg.delta : this.snap(cd.start + cd.duration + dtRaw, free);
            let nd = Math.max(MIN_CLIP, ne - cd.start);
            if (d.hit.kind === 'audio' && cd.c.assetId) {
              const buf = MS.audio.buffers.get(cd.c.assetId);
              if (buf) nd = Math.min(nd, Math.max(MIN_CLIP, (buf.duration - (cd.inPoint || 0)) / (cd.c.rate || 1)));
            }
            c.duration = nd;
          }
        }
        this.draw();
        MS.scheduleFrame('insp-live', () => MS.inspector && MS.inspector.refreshLive && MS.inspector.refreshLive());
        return;
      }
      if (d.mode === 'fadeIn' || d.mode === 'fadeOut') {
        d.moved = true;
        if (!d.checkpointed) { MS.app && MS.app.checkpoint('调整淡入淡出'); d.checkpointed = true; }
        for (const cd of d.clips) {
          const c = cd.c;
          if (d.mode === 'fadeIn') c.fadeIn = U.clamp(cd.fadeIn + dtRaw, 0, c.duration - (c.fadeOut || 0));
          else c.fadeOut = U.clamp(cd.fadeOut - dtRaw, 0, c.duration - (c.fadeIn || 0));
        }
        this.draw();
        MS.scheduleFrame('insp-live', () => MS.inspector && MS.inspector.refreshLive && MS.inspector.refreshLive());
      }
    },

    onPointerUp(e) {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      try { this.els.canvas.releasePointerCapture(e.pointerId); } catch {}
      if (d.mode === 'marquee') {
        if (d.moved) {
          // 框选片段
          const p = S.project;
          const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1);
          const y0 = Math.min(d.y0, d.y1) + S.view.scrollY, y1 = Math.max(d.y0, d.y1) + S.view.scrollY;
          const ids = []; let kind = null; let trackId = null;
          for (const c of p.clips) {
            const r = this.clipRect(c); if (!r) continue;
            if (r.x + r.w >= x0 && r.x <= x1 && r.y + S.view.scrollY + r.h >= y0 && r.y + S.view.scrollY <= y1) { ids.push(c.id); kind = 'clip'; trackId = trackId || c.trackId; }
          }
          for (const c of p.midiClips) {
            const r = this.clipRect(c); if (!r) continue;
            if (r.x + r.w >= x0 && r.x <= x1 && r.y + S.view.scrollY + r.h >= y0 && r.y + S.view.scrollY <= y1) { ids.push(c.id); if (!ids.length || kind !== 'midi') kind = kind || 'midi'; trackId = trackId || c.trackId; }
          }
          if (ids.length && MS.app) {
            const onlyMid = ids.every((id) => p.midiClips.some((c) => c.id === id));
            MS.app.setSelection(onlyMid ? 'midi' : 'clip', ids, trackId);
          }
        }
        this.draw();
        return;
      }
      if (d.mode === 'lyric-move') {
        if (d.moved) {
          if (MS.app) { MS.app.checkpointDone && MS.app.checkpointDone(); MS.app.touch(); }
          MS.lyricEditor && MS.lyricEditor.render();
        }
        this.draw();
        return;
      }
      if (d.mode === 'env') {
        if (d.moved) { if (MS.app) MS.app.touch(); }
        this.draw();
        return;
      }
      if (d.clips && d.mode === 'move' && d.altCopy && !d.moved) {
        // Alt 单击片段（未拖动）＝ 在点击处添加音量包络点
        const c = d.hit.clip, r = d.hit.rect;
        if (c && r) {
          if (MS.app) MS.app.checkpoint('添加音量包络点');
          if (!c.envelope) c.envelope = [{ t: 0, v: 1 }, { t: c.duration, v: 1 }];
          const pt = { t: U.clamp((d.x0 - r.x) / S.view.pxPerSec, 0, c.duration), v: U.clamp((1 - (d.y0 - r.y) / r.h) * 2, 0, 2) };
          c.envelope.push(pt); c.envelope.sort((a, b) => a.t - b.t);
          if (MS.app) MS.app.touch();
        }
        this.draw();
        return;
      }
      if (d.clips && d.moved) {
        if (d.mode === 'move' && d.altCopy) {
          // Alt 拖动 = 原片段保持不动，副本自动进入新建音轨（不与其他片段重叠）
          const p = S.project;
          const kind = d.hit.kind === 'audio' ? 'audio' : 'midi';
          const copiesByTrack = new Map();
          for (const cd of d.clips) {
            const c = cd.c;
            const copy = JSON.parse(JSON.stringify(c));
            copy.id = U.uid(kind === 'audio' ? 'cl' : 'mc');
            // 还原被拖动过的原片段（时间与所属轨道）
            c.start = cd.start;
            c.trackId = cd.trackId;
            if (kind === 'audio') {
              c.duration = cd.duration; c.inPoint = cd.inPoint; c.fadeIn = cd.fadeIn; c.fadeOut = cd.fadeOut;
              c.envelope = cd.envelope ? cd.envelope.map((q) => ({ ...q })) : null;
            } else {
              c.duration = cd.duration;
            }
            if (!copiesByTrack.has(cd.trackId)) copiesByTrack.set(cd.trackId, []);
            copiesByTrack.get(cd.trackId).push(copy);
          }
          const newIds = []; let selectedTrackId = null;
          for (const [srcId, copies] of copiesByTrack) {
            const src = p.tracks.find((t) => t.id === srcId);
            const tr = MS.app && MS.app.addTrack(kind, { silent: true, name: (src ? src.name : '片段') + ' 副本', afterId: srcId });
            if (!tr) continue;
            for (const copy of copies) {
              copy.trackId = tr.id;
              if (kind === 'audio') {
                p.clips.push(copy);
                MS.audio.buffers.has(copy.assetId) || (MS.app && MS.app.ensureAssetBuffer(copy.assetId));
              } else {
                p.midiClips.push(copy);
              }
              newIds.push(copy.id);
              if (!selectedTrackId) selectedTrackId = tr.id;
            }
          }
          if (MS.app && newIds.length) {
            MS.app.setSelection(kind, newIds, selectedTrackId);
            MS.app.touch({ headers: true });
            MS.app.setStatus(`已复制 ${newIds.length} 个片段到新建音轨`);
          }
        } else {
          if (d.mode === 'move' && d.clips.length) S.selection.trackId = d.clips[0].c.trackId;
          if (MS.app) MS.app.touch();
        }
        MS.inspector && MS.inspector.refresh && MS.inspector.refresh();
      }
      this.draw();
    },

    onDblClick(e) {
      const { x, y } = this.eventPos(e);
      const hit = this.hitTest(x, y);
      if (hit.type === 'lyric') {
        if (MS.app) MS.app.openBottom('lyrics');
        MS.app && MS.app.selectLyric(hit.line.id, { reveal: true });
        return;
      }
      if (hit.type === 'clip' && hit.locked) return;
      if (hit.type === 'clip' && hit.kind === 'midi') {
        if (MS.app) MS.app.setSelection('midi', [hit.clip.id], hit.tr.id);
        if (MS.app) MS.app.openBottom('piano');
        MS.piano && MS.piano.focusClip && MS.piano.focusClip(hit.clip.id);
        return;
      }
      if (hit.type === 'clip' && hit.kind === 'audio') {
        if (hit.zone === 'env') {
          // 删除包络点
          MS.app && MS.app.checkpoint('删除包络点');
          hit.clip.envelope.splice(hit.envIndex, 1);
          MS.app && MS.app.touch();
          return;
        }
        if (MS.app) MS.app.setSelection('clip', [hit.clip.id], hit.tr.id);
        if (MS.sheets && MS.sheets.clipSheet) MS.sheets.clipSheet(hit.clip);
        return;
      }
      if (hit.type === 'lane' || hit.type === 'empty') {
        if (MS.timeline && hit.ti >= 0) {
          // 空白双击：定位歌词/片段以外，无操作
        }
      }
    },

    onContextMenu(e) {
      const { x, y } = this.eventPos(e);
      const hit = this.hitTest(x, y);
      const p = S.project;
      if (!p) return;
      if (hit.type === 'clip' || hit.type === 'lyric') {
        if (!this.isSelected(hit.type === 'lyric' ? hit.line.id : hit.clip.id)) {
          if (hit.type === 'lyric') { if (MS.app) MS.app.selectLyric(hit.line.id, { reveal: false }); }
          else if (MS.app) MS.app.setSelection(hit.kind, [hit.clip.id], hit.tr.id);
        }
        this.clipContextMenu(hit, e.clientX, e.clientY, this.snap(this.tOf(x)));
        return;
      }
      if (hit.type === 'lane' && hit.ti >= 0) {
        const t = this.snap(this.tOf(x));
        MS.contextMenu([
          { label: '在此处定位播放头', icon: 'locate', action: () => this.setPlayhead(t) },
          { label: '在此处添加标记', icon: 'marker', action: () => MS.app && MS.app.addMarker(t) },
          '-',
          { label: '导入音频文件到此轨道…', icon: 'import', action: () => MS.app && MS.app.importAudioDialog({ trackId: hit.tr.id, time: t }) },
          { label: '粘贴', kbd: '⌘V', icon: 'copy', action: () => MS.ops && MS.ops.pasteAtPlayhead() }
        ], e.clientX, e.clientY);
        return;
      }
      MS.contextMenu([
        { label: '添加音频轨', icon: 'wave', action: () => MS.app && MS.app.addTrack('audio') },
        { label: '添加 MIDI 轨', icon: 'piano', action: () => MS.app && MS.app.addTrack('midi') },
        '-',
        { label: '导入音频文件…', icon: 'import', action: () => MS.app && MS.app.importAudioDialog({ time: this.snap(this.tOf(x)) }) },
        { label: '粘贴', kbd: '⌘V', icon: 'copy', disabled: !S.clipboard, action: () => MS.ops && MS.ops.pasteAtPlayhead() }
      ], e.clientX, e.clientY);
    },

    clipContextMenu(hit, cx, cy, clickedTime) {
      const p = S.project;
      if (hit.type === 'lyric') {
        const l = hit.line;
        MS.contextMenu([
          { label: '在歌词编辑器中定位', icon: 'lyrics', action: () => { MS.app && MS.app.openBottom('lyrics'); MS.app && MS.app.selectLyric(l.id, { reveal: true }); } },
          { label: '从播放头播放此行', icon: 'play', action: () => { MS.audio.resume().then(() => { MS.audio.seek(Math.max(0, l.start - 0.3)); MS.audio.play(); }); } },
          '-',
          { label: '设为背景歌词(BG)', icon: 'text', checked: !!l.bg, action: () => { MS.app && MS.app.checkpoint('切换背景歌词'); l.bg = !l.bg; if (!l.bg) delete l.bg; MS.app && MS.app.touch(); MS.lyricEditor && MS.lyricEditor.render(); } },
          { label: '添加翻译…', icon: 'translate', action: () => { MS.app && MS.app.openBottom('lyrics'); MS.app && MS.app.selectLyric(l.id, { reveal: true }); MS.lyricEditor && MS.lyricEditor.focusTrans(l.id); } },
          '-',
          { label: '删除歌词行', icon: 'trash', danger: true, action: () => { MS.app && MS.app.checkpoint('删除歌词行'); p.lyrics = p.lyrics.filter((x) => x.id !== l.id); MS.app && MS.app.clearSelection(); MS.app && MS.app.touch(); MS.lyricEditor && MS.lyricEditor.render(); } }
        ], cx, cy);
        return;
      }
      if (hit.locked) {
        MS.contextMenu([{ label: '音轨已锁定', icon: 'lock', disabled: true }], cx, cy);
        return;
      }
      const c = hit.clip;
      const time = clickedTime != null ? clickedTime : c.start;
      const items = [
        { label: '在播放头处分割', icon: 'scissors', kbd: '⌘E', action: () => MS.ops && MS.ops.splitSelectionAtPlayhead() },
        { label: '在此处分割', icon: 'split', action: () => MS.ops && MS.ops.splitAt(clipKindOf(c, p), c.id, time) },
        { label: '复制', icon: 'copy', kbd: '⌘C', action: () => MS.ops && MS.ops.copySelection() },
        { label: '创建副本', icon: 'copy', kbd: '⌘D', action: () => MS.ops && MS.ops.duplicateSelection() },
        '-',
        { label: '重命名…', icon: 'pencil', action: () => MS.ops && MS.ops.renameClip(clipKindOf(c, p), c.id) }
      ];
      if (hit.kind === 'audio' && c.assetId) {
        items.push('-',
          { label: c.reverse ? '取消反转' : '反转音频', icon: 'refresh', action: () => MS.ops && MS.ops.toggleReverse([c.id]) },
          { label: '独立处理（降噪 / 归一化 / 裁切）…', icon: 'sparkles', action: () => MS.sheets && MS.sheets.clipSheet(c) }
        );
      }
      if (hit.kind === 'midi') items.push('-', { label: '在钢琴卷帘中编辑', icon: 'piano', action: () => { MS.app && MS.app.openBottom('piano'); MS.piano && MS.piano.focusClip(c.id); } });
      items.push('-', { label: '删除', icon: 'trash', danger: true, kbd: '⌫', action: () => MS.ops && MS.ops.deleteSelection() });
      MS.contextMenu(items, cx, cy);
    },

    updateHoverCursor(x, y) {
      const hit = this.hitTest(x, y);
      let cur = 'default';
      if (hit.type === 'clip' || hit.type === 'lyric') {
        if (hit.locked) cur = 'not-allowed';
        else if (hit.zone === 'l' || hit.zone === 'r') cur = 'col-resize';
        else if (hit.zone === 'fadeIn' || hit.zone === 'fadeOut' || hit.zone === 'env') cur = 'ew-resize';
        else cur = 'grab';
      } else if (hit.type === 'lane') cur = 'text';
      if (cur !== this._hoverCursor) { this._hoverCursor = cur; this.els.canvas.style.cursor = cur; }
    },

    /** 拖动播放头时若指针靠近标尺左右边缘，持续滚动时间轴工作区并同步播放头位置 */
    startScrubAutoScroll(d) {
      const tick = () => {
        if (!this.drag || this.drag !== d || d.mode !== 'scrub') return;
        const W = this.W || 0;
        if (!W) { d.raf = requestAnimationFrame(tick); return; }
        const x = d.x != null ? d.x : 0;
        const margin = Math.min(72, Math.max(28, W * 0.14));
        let speed = 0;
        if (x > W - margin) {
          const k = Math.min(2.5, (x - (W - margin)) / margin);
          speed = 5 + k * 14;
        } else if (x < margin) {
          const k = Math.min(2.5, (margin - x) / margin);
          speed = -(5 + k * 14);
        }
        if (speed) {
          const maxScroll = Math.max(0, this.scrollExtent() - W);
          const before = S.view.scrollX;
          const next = U.clamp(before + speed, 0, maxScroll);
          if (Math.abs(next - before) > 0.01) {
            this.scrollTo(next, S.view.scrollY);
            this.setPlayhead(this.snap(Math.max(0, this.tOf(x)), d.free));
          }
        }
        d.raf = requestAnimationFrame(tick);
      };
      d.raf = requestAnimationFrame(tick);
    },

    /* ------------------------------ 标尺事件 ------------------------------ */
    bindRuler() {
      const cv = this.els.ruler;
      const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      cv.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        cv.setPointerCapture(e.pointerId);
        const { x, y } = pos(e);
        const p = S.project;
        if (!p) return;
        // 标记点击
        for (const mr of this._markerRects) {
          if (x >= mr.x && x <= mr.x + mr.w && y >= mr.y && y <= mr.y + mr.h) {
            if (e.altKey) { MS.app && MS.app.removeMarker(mr.marker.id); return; }
            this.setPlayhead(mr.marker.time);
            this.drag = { mode: 'marker-jump' };
            return;
          }
        }
        // 循环条区域
        const loop = p.loop;
        if (y <= 11) {
          const sx = this.xOf(loop.start), ex = this.xOf(loop.end);
          const active = loop.enabled && loop.end > loop.start + 0.02;
          if (active && x > sx + 8 && x < ex - 8) {
            this.drag = { mode: 'loop-move', t0: this.tOf(x), start0: loop.start, end0: loop.end, checkpointed: false };
            return;
          }
          if (active && Math.abs(x - sx) <= 8) { this.drag = { mode: 'loop-l', end0: loop.end, checkpointed: false }; return; }
          if (active && Math.abs(x - ex) <= 8) { this.drag = { mode: 'loop-r', start0: loop.start, checkpointed: false }; return; }
          // 新建循环选区
          const t = this.snap(this.tOf(x) - 0.0001, e.shiftKey);
          const ck = () => { if (MS.app) { MS.app.checkpoint('设置循环选区'); } };
          ck();
          loop.start = t; loop.end = t; loop.enabled = true;
          this.drag = { mode: 'loop-new', anchor: t, fresh: true };
          this.draw(); this.drawRuler();
          return;
        }
        // 拖动播放头（靠近左右边缘时工作区自动跟随滚动）
        const before = MS.audio.playing;
        const d = { mode: 'scrub', wasPlaying: before, x, free: e.shiftKey, raf: 0 };
        this.drag = d;
        if (before) MS.audio.pause();
        this.setPlayhead(this.snap(this.tOf(x), e.shiftKey));
        this.startScrubAutoScroll(d);
      });
      cv.addEventListener('pointermove', (e) => {
        const { x, y } = pos(e);
        const p = S.project;
        if (!this.drag) {
          let cur = 'default';
          for (const mr of this._markerRects) if (x >= mr.x && x <= mr.x + mr.w && y >= mr.y && y <= mr.y + mr.h) { cur = 'pointer'; break; }
          if (y <= 11) cur = 'ew-resize';
          cv.style.cursor = cur;
          return;
        }
        const d = this.drag;
        const free = e.shiftKey;
        const t = Math.max(0, this.tOf(x));
        if (d.mode === 'scrub') { d.x = x; d.free = free; this.setPlayhead(this.snap(t, free)); }
        else if (d.mode === 'loop-new') {
          const end = this.snap(t, free);
          p.loop.start = Math.max(0, Math.min(d.anchor, end));
          p.loop.end = Math.max(d.anchor, end);
          this.draw(); this.drawRuler();
        } else if (d.mode === 'loop-move') {
          if (!d.checkpointed) { MS.app && MS.app.checkpoint('移动循环选区'); d.checkpointed = true; }
          const dur = d.end0 - d.start0;
          const ns = Math.max(0, this.snap(d.start0 + (t - d.t0), free));
          p.loop.start = ns; p.loop.end = ns + dur;
          this.draw(); this.drawRuler();
        } else if (d.mode === 'loop-l') {
          if (!d.checkpointed) { MS.app && MS.app.checkpoint('调整循环选区'); d.checkpointed = true; }
          p.loop.start = Math.max(0, Math.min(this.snap(t, free), d.end0 - 0.1));
          this.draw(); this.drawRuler();
        } else if (d.mode === 'loop-r') {
          if (!d.checkpointed) { MS.app && MS.app.checkpoint('调整循环选区'); d.checkpointed = true; }
          p.loop.end = Math.max(d.start0 + 0.1, this.snap(t, free));
          this.draw(); this.drawRuler();
        }
      });
      const end = (e) => {
        const d = this.drag;
        if (!d) return;
        if (d.raf) { try { cancelAnimationFrame(d.raf); } catch {} d.raf = 0; }
        try { cv.releasePointerCapture(e.pointerId); } catch {}
        this.drag = null;
        if (d.mode === 'scrub' && d.wasPlaying) { MS.audio.play(S.view.playhead); }
        if ((d.mode === 'loop-new' || d.mode === 'loop-move' || d.mode === 'loop-l' || d.mode === 'loop-r')) {
          const p = S.project;
          if (p.loop.end - p.loop.start < 0.05) { if (d.mode === 'loop-new') { p.loop.enabled = false; } }
          if (MS.app) MS.app.touch();
        }
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('dblclick', (e) => {
        const { x, y } = pos(e);
        const p = S.project; if (!p) return;
        // 标记双击重命名
        for (const mr of this._markerRects) {
          if (x >= mr.x && x <= mr.x + mr.w && y >= mr.y && y <= mr.y + mr.h) {
            MS.app && MS.app.renameMarker(mr.marker.id);
            return;
          }
        }
        // 双击循环条空白：退出循环
        if (y <= 11 && p.loop.enabled) { MS.app && MS.app.toggleCycle(false); return; }
        // 双击标尺：选中该小节范围的循环区
        if (p.loop.enabled && p.loop.end > p.loop.start) {
          const t = this.tOf(x);
          if (t >= p.loop.start && t <= p.loop.end) { MS.app && MS.app.toggleCycle(false); }
        }
      });
      cv.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const { x, y } = pos(e);
        const p = S.project; if (!p) return;
        for (const mr of this._markerRects) {
          if (x >= mr.x && x <= mr.x + mr.w && y >= mr.y && y <= mr.y + mr.h) {
            MS.app && MS.app.markerContextMenu(mr.marker, e.clientX, e.clientY);
            return;
          }
        }
        const t = this.snap(this.tOf(x));
        MS.contextMenu([
          { label: '在此处定位播放头', icon: 'locate', action: () => this.setPlayhead(t) },
          { label: '在此处添加标记', icon: 'marker', action: () => MS.app && MS.app.addMarker(t) },
          { label: '从此处设置循环起点', icon: 'loop', action: () => { MS.app && MS.app.checkpoint('设置循环选区'); p.loop.start = t; if (p.loop.end <= t) p.loop.end = t + this.beatSec() * 4; p.loop.enabled = true; MS.app && MS.app.touch(); } },
          { label: '关闭循环', icon: 'loop', disabled: !p.loop.enabled, action: () => MS.app && MS.app.toggleCycle(false) }
        ], e.clientX, e.clientY);
      });
    },

    /* ------------------------------ 绘制：时间轴 ------------------------------ */
    draw() {
      MS.scheduleFrame('timeline', () => { this.drawTimeline(); this.drawRuler(); this.applyHeaderLayout(); });
    },

    gridMetrics() {
      const p = S.project;
      const pps = S.view.pxPerSec;
      const beat = this.beatSec();
      const num = (p && p.timeSignature && p.timeSignature.num) || 4;
      const beatPx = beat * pps;
      const barPx = beatPx * num;
      return { pps, beat, num, beatPx, barPx };
    },

    visibleTimeRange() {
      return { t0: Math.max(0, this.tOf(0) - 1), t1: this.tOf(this.W) + 1 };
    },

    drawTimeline() {
      const ctx = this.ctx, p = S.project;
      if (!p) return;
      const { W, H } = this;
      if (!W || !H) return;
      const c = this.colors;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = c.waveBg; ctx.fillRect(0, 0, W, H);
      const m = this.gridMetrics();
      const { t0, t1 } = this.visibleTimeRange();
      const maxScrollX = Math.max(0, A.projectDuration() * m.pps + W - W);
      void maxScrollX;

      // 循环区底色
      const loop = p.loop;
      if (loop && loop.enabled && loop.end > loop.start + 0.02) {
        const x0 = this.xOf(loop.start), x1 = this.xOf(loop.end);
        ctx.fillStyle = c.cycleFill;
        ctx.fillRect(x0, 0, x1 - x0, H);
      }

      // 先画轨道行底色
      for (let i = 0; i < p.tracks.length; i++) {
        const y = this.tops[i] - S.view.scrollY, h = this.trackH[i];
        if (y + h < 0 || y > H) continue;
        const tr = p.tracks[i];
        if (tr.type === 'lyrics') { ctx.fillStyle = 'rgba(191,90,242,.045)'; ctx.fillRect(0, y, W, h); }
        else if (S.selection.trackId === tr.id) { ctx.fillStyle = 'rgba(255,255,255,.022)'; ctx.fillRect(0, y, W, h); }
        if (i % 2 === 1) { ctx.fillStyle = c.lane; ctx.fillRect(0, y, W, h); }
      }

      // 网格
      this.drawGrid(ctx, m, t0, t1, H);

      // 拖动片段时的目标音轨高亮
      if (this.drag && this.drag.mode === 'move' && !this.drag.altCopy && this.drag.hoverTi >= 0) {
        const hy = this.tops[this.drag.hoverTi] - S.view.scrollY;
        const hh = this.trackH[this.drag.hoverTi] || 0;
        ctx.fillStyle = U.rgba(c.accent, 0.08);
        ctx.fillRect(0, hy, W, hh);
      }

      // 轨道分隔线
      for (let i = 0; i < p.tracks.length; i++) {
        const y = this.tops[i] - S.view.scrollY;
        if (y < -2 || y > H + 2) continue;
        ctx.fillStyle = c.separatorStrong; ctx.fillRect(0, Math.round(y) + this.trackH[i] - 0.5, W, 1);
      }

      // 片段
      for (let i = 0; i < p.tracks.length; i++) {
        const tr = p.tracks[i];
        const y = this.tops[i] - S.view.scrollY, h = this.trackH[i];
        if (y + h < 0 || y > H) continue;
        if (tr.type === 'audio') {
          for (const clip of p.clips) { if (clip.trackId === tr.id) this.drawAudioClip(ctx, clip, tr, y, h); }
        } else if (tr.type === 'midi') {
          for (const clip of p.midiClips) { if (clip.trackId === tr.id) this.drawMidiClip(ctx, clip, tr, y, h); }
        } else {
          this.drawLyricClips(ctx, tr, i, y, h);
        }
      }

      // 标记竖线
      for (const mk of p.markers) {
        const x = this.xOf(mk.time);
        if (x < -80 || x > W + 80) continue;
        ctx.save();
        ctx.strokeStyle = U.rgba(mk.color || '#ff9f0a', 0.55);
        ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, H); ctx.stroke();
        ctx.restore();
        if (mk.name) {
          ctx.font = '600 10px ' + fontStack();
          const tw = Math.min(160, ctx.measureText(mk.name).width);
          const cy = 4;
          ctx.fillStyle = U.rgba(mk.color || '#ff9f0a', 0.92);
          rr(ctx, x + 1, cy, tw + 12, 16, 5); ctx.fill();
          ctx.fillStyle = '#1c1200';
          ctx.fillText(mk.name, x + 7, cy + 11.5, 150);
        }
      }

      // 框选矩形
      const d = this.drag;
      if (d && d.mode === 'marquee' && d.moved) {
        const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1), w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
        ctx.fillStyle = U.rgba(c.accent, 0.12); ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = U.rgba(c.accent, 0.85); ctx.lineWidth = 1; ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h));
      }

      // 自动吸附对齐参考线（拖动 / 裁剪 / 移动歌词时）
      const sg = d && d.snapGuide;
      if (sg) {
        const gx = Math.round(this.xOf(sg.t)) + 0.5;
        if (gx >= -4 && gx <= W + 4) {
          ctx.save();
          ctx.strokeStyle = '#ffd60a';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([]);
          ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
          ctx.fillStyle = '#ffd60a';
          ctx.beginPath(); ctx.arc(gx, 7, 4, 0, Math.PI * 2); ctx.fill();
          ctx.font = '600 10px ' + fontStack();
          const label = `${sg.label || '吸附'} · ${sg.t.toFixed(2)}s`;
          const tw = Math.min(190, ctx.measureText(label).width);
          const bx = Math.max(4, Math.min(W - tw - 18, gx + 8));
          ctx.fillStyle = 'rgba(255,214,10,0.94)';
          rr(ctx, bx, 4, tw + 12, 18, 6); ctx.fill();
          ctx.fillStyle = '#221a00';
          ctx.fillText(label, bx + 6, 16.5, 180);
          ctx.restore();
        }
      }

      // 播放头
      const px = this.xOf(MS.audio.playing ? MS.audio.time() : S.view.playhead);
      if (px >= -2 && px <= W + 2) {
        ctx.save();
        ctx.fillStyle = c.playheadSoft; ctx.fillRect(px - 1.5, 0, 3.5, H);
        ctx.fillStyle = c.playhead; ctx.fillRect(Math.round(px) - 0.5, 0, 1.5, H);
        ctx.restore();
      }
    },

    drawGrid(ctx, m, t0, t1, H) {
      const c = this.colors;
      const { pps, beat, num } = m;
      const barMode = m.beatPx * num >= 46 || m.beatPx >= 12;
      // 节拍网格
      if (barMode) {
        const b0 = Math.floor(t0 / beat), b1 = Math.ceil(t1 / beat);
        ctx.lineWidth = 1;
        for (let b = b0; b <= b1; b++) {
          const t = b * beat;
          const x = Math.round(this.xOf(t)) + 0.5;
          const isBar = ((b % num) + num) % num === 0;
          ctx.strokeStyle = isBar ? c.gridStrong : c.grid;
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
        }
        // 细分拍
        if (m.beatPx / 4 >= 30 && S.view.snapDiv >= 2) {
          ctx.strokeStyle = c.grid; ctx.globalAlpha = 0.5;
          for (let b = b0; b <= b1; b++) {
            for (let s = 1; s < 4; s++) {
              const x = Math.round(this.xOf((b + s / 4) * beat)) + 0.5;
              ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
            }
          }
          ctx.globalAlpha = 1;
        }
      } else {
        // 缩得很小时用秒网格，与标尺刻度保持同一节奏
        const step = niceStep(90 / Math.max(1, pps));
        for (let t = Math.floor(t0 / step) * step; t <= t1; t += step) {
          const x = Math.round(this.xOf(t)) + 0.5;
          ctx.strokeStyle = c.grid;
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
        }
      }
    },

    drawAudioClip(ctx, clip, tr, ly, trH) {
      const rect = this.clipRect(clip); if (!rect) return;
      const { x, y, w, h } = rect;
      if (x + w < -4 || x > this.W + 4) return;
      const color = clip.color || tr.color;
      const selected = this.isSelected(clip.id);
      const dim = tr.muted || tr.locked;
      ctx.save();
      if (dim) ctx.globalAlpha = tr.locked ? 0.72 : 0.45;

      // 主体
      rr(ctx, x, y, w, h, 7);
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, U.rgba(color, 0.36));
      g.addColorStop(1, U.rgba(color, 0.17));
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = selected ? this.colors.selectionRing : U.rgba(color, 0.62);
      ctx.lineWidth = selected ? 1.6 : 1;
      rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 7); ctx.stroke();

      // 裁剪内容区
      ctx.save();
      rr(ctx, x + 1, y + 1, w - 2, h - 2, 6); ctx.clip();

      const asset = S.assets.find((a) => a.id === clip.assetId);
      const buf = A.buffers.get(clip.assetId);
      if (asset && buf) {
        if (S.view.waveformView === 'spectrum') {
          this.drawSpectrum(ctx, clip, asset, x, y, w, h);
        } else {
          this.drawWave(ctx, clip, asset, buf, color, x, y, w, h);
        }
      } else {
        ctx.fillStyle = U.rgba(color, 0.12); ctx.fillRect(x, y, w, h);
        ctx.fillStyle = this.colors.waveText; ctx.font = '11px ' + fontStack(); ctx.textAlign = 'center';
        ctx.fillText('（素材未加载）', x + w / 2, y + h / 2);
        ctx.textAlign = 'left';
      }

      // 淡化遮罩
      const pps = S.view.pxPerSec;
      if ((clip.fadeIn || 0) > 0.001) {
        const fw = Math.min(w, clip.fadeIn * pps);
        ctx.fillStyle = 'rgba(0,0,0,.42)';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + fw, y); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + fw, y); ctx.stroke();
      }
      if ((clip.fadeOut || 0) > 0.001) {
        const fw = Math.min(w, clip.fadeOut * pps);
        ctx.fillStyle = 'rgba(0,0,0,.42)';
        ctx.beginPath(); ctx.moveTo(x + w, y); ctx.lineTo(x + w - fw, y); ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(x + w - fw, y); ctx.lineTo(x + w, y + h); ctx.stroke();
      }

      // 音量包络
      if (clip.envelope && clip.envelope.length) {
        ctx.strokeStyle = 'rgba(255,214,10,.95)'; ctx.lineWidth = 1.4;
        ctx.beginPath();
        const pts = clip.envelope;
        for (let i = 0; i < pts.length; i++) {
          const ex = x + pts[i].t * pps, ey = y + h - (U.clamp(pts[i].v, 0, 2) / 2) * h;
          if (i === 0) ctx.moveTo(x, ey); else ctx.lineTo(ex, ey);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(x + w, y + h - (U.clamp(last.v, 0, 2) / 2) * h);
        ctx.lineTo(x + w, y + h - (U.clamp(pts[0].v, 0, 2) / 2) * h);
        ctx.stroke();
      }
      ctx.restore(); // clip

      // 包络点（不裁剪，便于点选）
      if (clip.envelope && clip.envelope.length && w > 30) {
        for (const pt of clip.envelope) {
          const ex = x + pt.t * pps, ey = y + h - (U.clamp(pt.v, 0, 2) / 2) * h;
          ctx.beginPath(); ctx.arc(ex, ey, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffd60a'; ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1; ctx.stroke();
        }
      }

      // 淡化手柄（顶部小方块）
      if (w > 28) {
        const fxs = [x + (clip.fadeIn || 0) * pps, x + w - (clip.fadeOut || 0) * pps];
        ctx.fillStyle = 'rgba(255,255,255,.86)';
        for (const fx of fxs) { rr(ctx, fx - 3.2, y + 1.5, 6.4, 6.4, 1.8); ctx.fill(); }
      }

      // 标签
      if (w > 24) {
        const label = clip.name || (asset ? asset.name : '音频');
        ctx.font = '600 11px ' + fontStack();
        const maxW = Math.max(0, w - 14);
        const tw = ctx.measureText(label).width;
        const grad = ctx.createLinearGradient(x, y, x + Math.min(w, tw + 24), y);
        grad.addColorStop(0, 'rgba(0,0,0,.42)'); grad.addColorStop(0.75, 'rgba(0,0,0,.22)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        rr(ctx, x + 1, y + 1, Math.min(w - 2, maxW + 10), 17, 5); ctx.fill();
        ctx.fillStyle = this.colors.waveTextStrong;
        drawEllipsis(ctx, label, x + 6, y + 13, maxW);
        if (clip.reverse) { ctx.fillStyle = '#ffd60a'; ctx.fillText('⇄', x + w - 16, y + 13); }
      }
      ctx.restore();
    },

    drawWave(ctx, clip, asset, buf, color, x, y, w, h) {
      if (!asset.peaks) asset.peaks = A.computePeaks(buf, 384);
      const pk = asset.peaks;
      const pps = S.view.pxPerSec;
      const rate = clip.rate || 1;
      const sr = buf.sampleRate;
      const mid = y + h / 2;
      const amp = (h / 2 - 8);
      const vx0 = Math.max(x + 1, 0), vx1 = Math.min(x + w - 1, this.W);
      if (vx1 <= vx0) return;
      const step = 1;
      ctx.fillStyle = U.rgba(U.mixHex(color, '#ffffff', 0.45), 0.92);
      ctx.beginPath();
      const top = [], bot = [];
      for (let px = vx0; px <= vx1; px += step) {
        const t = this.tOf(px) - clip.start;
        const samplePos = (clip.inPoint + Math.max(0, t) * rate) * sr;
        const bi = Math.floor(samplePos / pk.bucket);
        let lo = 0, hi = 0;
        if (bi >= 0 && bi < pk.min.length) { lo = pk.min[bi]; hi = pk.max[bi]; }
        const yTop = mid - Math.max(0.01, hi) * amp;
        const yBot = mid - Math.min(-0.01, lo) * amp;
        top.push(yTop); bot.push(yBot);
      }
      for (let i = 0; i < top.length; i++) {
        const px = vx0 + i * step;
        if (i === 0) ctx.moveTo(px, top[i]); else ctx.lineTo(px, top[i]);
      }
      for (let i = bot.length - 1; i >= 0; i--) ctx.lineTo(vx0 + i * step, bot[i]);
      ctx.closePath(); ctx.fill();
      // 中线
      ctx.strokeStyle = U.rgba(color, 0.35); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(vx0, Math.round(mid) + 0.5); ctx.lineTo(vx1, Math.round(mid) + 0.5); ctx.stroke();
    },

    drawSpectrum(ctx, clip, asset, x, y, w, h) {
      const spec = A.spectrogram(asset);
      if (!spec) { ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.font = '11px ' + fontStack(); ctx.fillText('频谱计算中…', x + 8, y + h / 2); return; }
      if (!asset._specCanvas) asset._specCanvas = buildSpecCanvas(spec);
      const rate = clip.rate || 1;
      const pps = S.view.pxPerSec;
      const vx0 = Math.max(x + 1, 0), vx1 = Math.min(x + w - 1, this.W);
      if (vx1 <= vx0) return;
      // 按像素列从频谱取列
      const sampleRate = spec.sampleRate;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      for (let px = vx0; px < vx1; px++) {
        const t = this.tOf(px) - clip.start;
        const s0 = (clip.inPoint + Math.max(0, t) * rate) * sampleRate;
        const col = Math.floor(s0 / spec.hop);
        if (col < 0 || col >= spec.cols) continue;
        ctx.drawImage(asset._specCanvas, col, 0, 1, spec.bins, px, y + 14, 1, h - 16);
      }
      ctx.restore();
      // 顶部渐隐条，方便看标签
      const grad = ctx.createLinearGradient(0, y, 0, y + 18);
      grad.addColorStop(0, 'rgba(0,0,0,.55)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad; ctx.fillRect(x, y, w, 18);
    },

    drawMidiClip(ctx, clip, tr, ly, trH) {
      const rect = this.clipRect(clip); if (!rect) return;
      const { x, y, w, h } = rect;
      if (x + w < -4 || x > this.W + 4) return;
      const color = clip.color || tr.color;
      const selected = this.isSelected(clip.id);
      const dim = tr.muted || tr.locked;
      ctx.save();
      if (dim) ctx.globalAlpha = tr.locked ? 0.72 : 0.45;
      rr(ctx, x, y, w, h, 7);
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, U.rgba(color, 0.22)); g.addColorStop(1, U.rgba(color, 0.10));
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = selected ? this.colors.selectionRing : U.rgba(color, 0.62);
      ctx.lineWidth = selected ? 1.6 : 1;
      rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 7); ctx.stroke();

      ctx.save();
      rr(ctx, x + 1, y + 1, w - 2, h - 2, 6); ctx.clip();
      const notes = clip.notes || [];
      if (notes.length) {
        let lo = 127, hi = 0;
        for (const n of notes) { if (n.pitch < lo) lo = n.pitch; if (n.pitch > hi) hi = n.pitch; }
        if (hi - lo < 12) { const pad = Math.ceil((12 - (hi - lo)) / 2); lo -= pad; hi += pad; }
        lo = Math.max(0, lo - 1); hi = Math.min(127, hi + 1);
        const range = Math.max(1, hi - lo);
        const top = y + 17, bot = y + h - 4;
        const nh = Math.max(1.6, Math.min(5, (bot - top) / (range + 1) * 0.8));
        const pps = S.view.pxPerSec;
        const vx0 = Math.max(x + 1, -2), vx1 = Math.min(x + w - 1, this.W + 2);
        for (const n of notes) {
          const nx = x + n.time * pps, nw = Math.max(2, n.dur * pps - 1);
          if (nx + nw < vx0 || nx > vx1) continue;
          const ny = bot - ((n.pitch - lo) / range) * (bot - top);
          const vel = U.clamp((n.velocity || 90) / 127, 0.25, 1);
          ctx.fillStyle = U.rgba(U.mixHex(color, '#ffffff', 0.3), 0.55 + vel * 0.45);
          rr(ctx, nx, ny - nh / 2, nw, nh, Math.min(2, nh / 2)); ctx.fill();
        }
      }
      ctx.restore();

      if (w > 30) {
        ctx.font = '600 11px ' + fontStack();
        ctx.fillStyle = this.colors.waveTextStrong;
        drawEllipsis(ctx, '♫ ' + (clip.name || 'MIDI 片段'), x + 6, y + 13, w - 12);
        const inst = clip.instrument || tr.instrument;
        const label = (MS.midi.INSTRUMENTS[inst] || {}).label;
        if (label && w > 110) {
          ctx.font = '10px ' + fontStack(); ctx.fillStyle = 'rgba(255,255,255,.45)';
          ctx.textAlign = 'right'; ctx.fillText(label, x + w - 6, y + 13, w / 2); ctx.textAlign = 'left';
        }
      }
      ctx.restore();
    },

    drawLyricClips(ctx, tr, ti, ly, trH) {
      const p = S.project;
      const color = tr.color;
      const pps = S.view.pxPerSec;
      const y = ly + 5, h = trH - 10;
      // 缩得很小时，歌词行改成细条节拍带，避免大量小卡片互相挤压/文字全变省略号
      const dense = pps < 24;
      const lines = p.lyrics.slice().sort((a, b) => (a.start == null ? 1e9 : a.start) - (b.start == null ? 1e9 : b.start));
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (l.start == null) continue;
        const next = lines[i + 1];
        let end = l.end != null ? l.end : (next && next.start > l.start ? next.start : l.start + 4);
        end = Math.max(end, l.start + 0.08);
        const x = this.xOf(l.start);
        const rawW = Math.max(0, (end - l.start) * pps);
        const w = Math.max(dense ? 2 : 6, rawW);
        if (x + w < -4 || x > this.W + 4) continue;
        const selected = S.selection.kind === 'lyric' && S.selection.lyricId === l.id;
        const isCur = S.lyricsFmt && MS.lyricEditor && MS.lyricEditor.currentId && MS.lyricEditor.currentId() === l.id;
        ctx.save();
        if (dense) {
          const sh = Math.max(6, Math.min(12, h - 8));
          const sy = y + (h - sh) / 2;
          const sw = Math.max(2, w - (rawW > 3 ? 1.5 : 0));
          rr(ctx, x, sy, sw, sh, 3);
          ctx.fillStyle = l.bg ? 'rgba(191,90,242,.16)' : U.rgba(color, selected ? 0.88 : isCur ? 0.72 : 0.36);
          ctx.fill();
          if (selected || isCur) {
            ctx.strokeStyle = selected ? this.colors.selectionRing : U.rgba(color, 0.85);
            ctx.lineWidth = 1;
            rr(ctx, x + 0.5, sy + 0.5, Math.max(1, sw - 1), sh - 1, 2.5); ctx.stroke();
          }
          ctx.restore();
          continue;
        }
        rr(ctx, x, y, w, h, 6);
        ctx.fillStyle = l.bg ? 'rgba(191,90,242,.10)' : U.rgba(color, isCur ? 0.42 : 0.24);
        ctx.fill();
        ctx.strokeStyle = selected ? this.colors.selectionRing : U.rgba(color, l.bg ? 0.3 : 0.6);
        ctx.lineWidth = selected ? 1.6 : 1;
        rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 6); ctx.stroke();
        if (w > 48) {
          ctx.font = (l.bg ? 'italic 10.5px ' : '600 11px ') + fontStack();
          ctx.fillStyle = l.bg ? 'rgba(255,255,255,.55)' : this.colors.waveTextStrong;
          drawEllipsis(ctx, l.text || '（空行）', x + 6, y + h / 2 + 4, w - 12);
        }
        ctx.restore();
      }
    },

    /* ------------------------------ 绘制：标尺 ------------------------------ */
    drawRuler() {
      const ctx = this.rulerCtx, p = S.project;
      if (!ctx || !p) return;
      const W = this.W, H = this.rulerH;
      const c = this.colors;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = c.rulerBg; ctx.fillRect(0, 0, W, H);
      const m = this.gridMetrics();
      const { t0, t1 } = this.visibleTimeRange();

      // 循环条
      const loop = p.loop;
      this._loopRect = null;
      if (loop && loop.end > loop.start + 0.0001) {
        const x0 = this.xOf(loop.start), x1 = this.xOf(loop.end);
        const on = loop.enabled;
        ctx.fillStyle = on ? c.cycleBar : U.rgba(c.cycleBar, 0.35);
        ctx.fillRect(x0, 0, Math.max(2, x1 - x0), 5);
        if (on) {
          ctx.fillStyle = c.cycleBar;
          rr(ctx, x0 - 1, 0, 6, 11, 2); ctx.fill();
          rr(ctx, x1 - 5, 0, 6, 11, 2); ctx.fill();
        }
        this._loopRect = { x0, x1, y: 0, h: 11, enabled: on, loop };
      }

      // 刻度
      const { beat, num } = m;
      ctx.textBaseline = 'alphabetic';
      if (m.beatPx * num >= 46 || m.beatPx >= 12) {
        // 小节 / 拍 模式
        const barsPerLabel = m.barPx >= 52 ? 1 : m.barPx >= 26 ? 2 : m.barPx >= 13 ? 4 : m.barPx >= 6.5 ? 8 : m.barPx >= 3.2 ? 16 : 32;
        const barSec = beat * num;
        const b0 = Math.floor(t0 / barSec), b1 = Math.ceil(t1 / barSec);
        ctx.font = '600 10.5px ' + fontStack();
        for (let b = b0; b <= b1; b++) {
          const x = Math.round(this.xOf(b * barSec)) + 0.5;
          ctx.strokeStyle = c.rulerText; ctx.globalAlpha = 0.55;
          ctx.beginPath(); ctx.moveTo(x, H - 20); ctx.lineTo(x, H - 8); ctx.stroke();
          ctx.globalAlpha = 1;
          if (b % barsPerLabel === 0 && b >= 0) {
            ctx.fillStyle = c.rulerText;
            ctx.fillText(String(b + 1), x + 4, H - 25);
          }
        }
        if (m.beatPx >= 20) {
          for (let b = b0; b <= b1; b++) {
            for (let s = 1; s < num; s++) {
              const x = Math.round(this.xOf((b * num + s) * beat)) + 0.5;
              ctx.strokeStyle = c.rulerText; ctx.globalAlpha = 0.34;
              ctx.beginPath(); ctx.moveTo(x, H - 14); ctx.lineTo(x, H - 8); ctx.stroke();
              if (m.beatPx >= 44) {
                ctx.globalAlpha = 0.5;
                ctx.font = '500 9px ' + fontStack();
                ctx.fillStyle = c.rulerText;
                ctx.fillText(`${b + 1}.${s + 1}`, x + 3, H - 25);
              }
            }
          }
          ctx.globalAlpha = 1;
        }
      } else {
        // 秒模式：按约 90px 的最小标签间距自适应，任何缩放级别都保留时间刻度
        const step = niceStep(90 / Math.max(1, m.pps || 46));
        const stepPx = step * (m.pps || 46);
        ctx.font = '600 10.5px ' + fontStack();
        for (let t = Math.max(0, Math.floor(t0 / step) * step); t <= t1 + 1e-6; t += step) {
          const x = Math.round(this.xOf(t)) + 0.5;
          ctx.strokeStyle = c.rulerText; ctx.globalAlpha = 0.6;
          ctx.beginPath(); ctx.moveTo(x, H - 20); ctx.lineTo(x, H - 8); ctx.stroke();
          ctx.globalAlpha = 1; ctx.fillStyle = c.rulerText;
          const label = step < 1 ? U.fmtTime(t, true).slice(0, 8) : U.fmtTime(t, false);
          ctx.fillText(label, x + 4, H - 25);
          // 主刻度之间补 4 个短刻度，缩放很小时仍能读出时间密度
          if (stepPx >= 90) {
            ctx.strokeStyle = c.rulerText; ctx.globalAlpha = 0.28;
            for (let k = 1; k < 5; k++) {
              const tm = t + step * k / 5;
              if (tm < t0 || tm > t1) continue;
              const xm = Math.round(this.xOf(tm)) + 0.5;
              ctx.beginPath(); ctx.moveTo(xm, H - 13); ctx.lineTo(xm, H - 8); ctx.stroke();
            }
            ctx.globalAlpha = 1;
          }
        }
      }

      // 标记旗
      this._markerRects = [];
      for (const mk of p.markers) {
        const x = this.xOf(mk.time);
        if (x < -150 || x > W + 20) continue;
        const color = mk.color || c.orange;
        ctx.strokeStyle = U.rgba(color, 0.9); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 14); ctx.lineTo(Math.round(x) + 0.5, H); ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(x, 16); ctx.lineTo(x + 9, 21); ctx.lineTo(x, 26); ctx.closePath(); ctx.fill();
        ctx.font = '600 10.5px ' + fontStack();
        const name = mk.name || '标记';
        const tw = ctx.measureText(name).width;
        const bw = Math.min(170, tw + 14);
        rr(ctx, x + 9, 15, bw, 18, 5); ctx.fill();
        ctx.fillStyle = '#1a1204';
        drawEllipsis(ctx, name, x + 15, 27.5, bw - 10);
        this._markerRects.push({ x: x - 2, y: 14, w: bw + 12, h: 20, marker: mk });
      }

      // 播放头标记
      const px = this.xOf(MS.audio.playing ? MS.audio.time() : S.view.playhead);
      if (px >= -10 && px <= W + 10) {
        ctx.fillStyle = c.playhead;
        ctx.beginPath();
        ctx.moveTo(px - 6, H - 14); ctx.lineTo(px + 6, H - 14); ctx.lineTo(px + 6, H - 8); ctx.lineTo(px, H - 1); ctx.lineTo(px - 6, H - 8); ctx.closePath();
        ctx.fill();
        ctx.fillRect(Math.round(px) - 0.75, 10, 1.5, H - 22);
      }

      // 底部分隔线
      ctx.fillStyle = c.separatorStrong; ctx.fillRect(0, H - 0.5, W, 1);
    }
  };

  /* ------------------------------ 辅助函数 ------------------------------ */
  function fitCanvas(cv, w, h, dpr) {
    const pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
    if (cv.width !== pw) cv.width = pw;
    if (cv.height !== ph) cv.height = ph;
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
  }

  function mkFlagBtn(label, cls, title, on, isSvg) {
    const b = U.el('button', { class: `th-btn ${cls}${on ? ' on' : ''}`, title, 'data-flag': cls });
    if (isSvg) b.innerHTML = label; else b.textContent = label;
    return b;
  }

  function fontStack() {
    return '-apple-system, "SF Pro Text", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif';
  }

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawEllipsis(ctx, text, x, y, maxW) {
    if (maxW <= 6) return;
    text = String(text == null ? '' : text);
    if (ctx.measureText(text).width <= maxW) { ctx.fillText(text, x, y); return; }
    let lo = 0, hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1;
    }
    ctx.fillText(text.slice(0, lo) + '…', x, y);
  }

  function niceStep(rough) {
    const pow = Math.pow(10, Math.floor(Math.log10(Math.max(1e-6, rough))));
    const n = rough / pow;
    const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return m * pow;
  }

  function clipKindOf(c, p) {
    return p.midiClips.some((x) => x.id === c.id) ? 'midi' : 'clip';
  }

  /** 频谱 → 离屏画布（inferno 风格色带，低频在下） */
  function buildSpecCanvas(spec) {
    const { cols, bins, data } = spec;
    const cv = document.createElement('canvas');
    cv.width = cols; cv.height = bins;
    const c2 = cv.getContext('2d');
    const img = c2.createImageData(cols, bins);
    const stops = [
      [0, 0, 0, 4], [22, 11, 57], [66, 10, 104], [106, 23, 110], [147, 38, 103], [188, 55, 84],
      [221, 81, 58], [243, 120, 25], [252, 165, 10], [246, 215, 70], [252, 255, 164]
    ];
    const lut = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i++) {
      const f = i / 255 * (stops.length - 1);
      const k = Math.floor(f), fr = f - k;
      const a = stops[k], b = stops[Math.min(stops.length - 1, k + 1)];
      lut[i * 3] = a[1] + (b[1] - a[1]) * fr;
      lut[i * 3 + 1] = a[2] + (b[2] - a[2]) * fr;
      lut[i * 3 + 2] = a[3] + (b[3] - a[3]) * fr;
    }
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < bins; y++) {
        // 对数频率轴：底部低频区域铺开一点
        const by = bins - 1 - y;
        const v = data[x * bins + by];
        const idx = (y * cols + x) * 4;
        img.data[idx] = lut[v * 3]; img.data[idx + 1] = lut[v * 3 + 1]; img.data[idx + 2] = lut[v * 3 + 2]; img.data[idx + 3] = 235;
      }
    }
    c2.putImageData(img, 0, 0);
    return cv;
  }

  MS.timeline = T;
  MS.timeline.TRACK_HEADER_W = TRACK_HEADER_W;
})();