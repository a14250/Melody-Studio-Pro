/* ============================================================================
 * Melody Studio Pro — 钢琴卷帘（MIDI 片段可视化编辑：音符增删 / 拖动 / 缩放 / 力度 / 量化）
 * 时间轴与编排区共用（同一 pxPerSec / scrollX，播放头对齐）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;

  const KEYS_W = 66;
  const VEL_H = 54;
  const ROW_H = 12;

  const P = {
    els: {},
    ctx: null,
    W: 600, H: 200, dpr: 1,
    clipId: null,
    top: 86,             // 最上方可见音高（MIDI 号）
    quantBeats: 0.25,
    tool: 'draw',
    sel: new Set(),      // 选中的音符对象
    drag: null,
    colors: {},
    _inited: false,
    _ro: null,

    init() {
      if (this._inited) return;
      this._inited = true;
      const $ = U.$;
      this.els = {
        page: $('#piano-roll'),
        cv: $('#piano-canvas'),
        wrap: $('#piano-wrap'),
        clipSel: $('#pr-clip'),
        instSel: $('#pr-inst'),
        quantSel: $('#pr-quant'),
        toolDraw: $('#pr-tool-draw'),
        toolSelect: $('#pr-tool-select'),
        btnDelete: $('#pr-delete'),
        btnQuantize: $('#pr-quantize'),
        btnNew: $('#pr-new'),
        hint: $('#piano-hint')
      };
      if (!this.els.cv) return;
      this.ctx = this.els.cv.getContext('2d');
      this.readColors();

      this.els.cv.addEventListener('pointerdown', (e) => this.onDown(e));
      this.els.cv.addEventListener('pointermove', (e) => this.onMove(e));
      this.els.cv.addEventListener('pointerup', (e) => this.onUp(e));
      this.els.cv.addEventListener('pointercancel', (e) => this.onUp(e));
      this.els.cv.addEventListener('dblclick', (e) => this.onDbl(e));
      this.els.cv.addEventListener('contextmenu', (e) => this.onCtx(e));
      this.els.cv.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const r = this.els.cv.getBoundingClientRect();
          MS.timeline.zoomBy(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left);
        } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.6) {
          const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          MS.timeline.scrollBy(dx, null);
        } else {
          this.top = U.clamp(this.top + (e.deltaY > 0 ? -2 : 2), 24, 110);
          this.draw();
        }
      }, { passive: false });

      // 工具栏
      const bind = (el, evt, fn) => el && el.addEventListener(evt, fn);
      bind(this.els.clipSel, 'change', () => { this.clipId = this.els.clipSel.value; this.sel.clear(); this.autoScrollToNotes(); this.draw(); this.syncToolbar(); });
      bind(this.els.instSel, 'change', () => {
        const clip = this.clip(); if (!clip) return;
        if (MS.app) MS.app.checkpoint('切换音色');
        clip.instrument = this.els.instSel.value;
        const tr = S.project.tracks.find((t) => t.id === clip.trackId);
        if (tr) tr.instrument = clip.instrument;
        if (MS.app) MS.app.touch({ headers: true });
        this.draw();
      });
      bind(this.els.quantSel, 'change', () => { this.quantBeats = parseFloat(this.els.quantSel.value) || 0; this.draw(); });
      bind(this.els.toolDraw, 'click', () => this.setTool('draw'));
      bind(this.els.toolSelect, 'click', () => this.setTool('select'));
      bind(this.els.btnDelete, 'click', () => this.deleteSelected());
      bind(this.els.btnQuantize, 'click', () => this.quantizeSelected());
      bind(this.els.btnNew, 'click', () => {
        if (MS.ops && MS.ops.newMidiClip) {
          const clip = MS.ops.newMidiClip();
          if (clip) { this.clipId = clip.id; this.sel.clear(); this.autoScrollToNotes(); this.syncToolbar(); this.draw(); }
        }
      });

      this._ro = new ResizeObserver(() => this.resize());
      if (this.els.wrap) this._ro.observe(this.els.wrap);
      window.addEventListener('resize', () => this.resize());

      MS.bus.on('theme:change', () => { this.readColors(); this.draw(); });
      MS.bus.on('tick', () => { if (this.isVisible()) this.draw(); });
      MS.bus.on('project:changed', () => { this.syncToolbar(); this.draw(); });
      MS.bus.on('selection:changed', () => { if (this.isVisible()) { this.followSelection(); this.syncToolbar(); this.draw(); } });

      MS.midi.INSTRUMENTS && Object.keys(MS.midi.INSTRUMENTS).forEach((k) => {
        if (this.els.instSel) this.els.instSel.appendChild(U.el('option', { value: k, text: MS.midi.INSTRUMENTS[k].label }));
      });
      this.syncToolbar();
    },

    isVisible() { return !!(this.els.page && this.els.page.offsetParent !== null && S.project); },

    readColors() {
      const cs = getComputedStyle(document.documentElement);
      const g = (n) => cs.getPropertyValue(n).trim() || '#888';
      this.colors = {
        bg: g('--wave-bg'), grid: g('--wave-grid'), gridStrong: g('--wave-grid-strong'), sep: g('--separator-strong'),
        playhead: g('--playhead'), white: g('--piano-white'), black: g('--piano-black'), text: g('--text'), text3: g('--text-3'),
        panel2: g('--bg-panel-2'), accent: g('--accent'), waveText: g('--wave-text')
      };
    },

    resize() {
      if (!this.els.cv) return;
      const r = this.els.cv.getBoundingClientRect();
      this.W = Math.max(50, Math.round(r.width));
      this.H = Math.max(40, Math.round(r.height));
      this.dpr = window.devicePixelRatio || 1;
      const pw = Math.round(this.W * this.dpr), ph = Math.round(this.H * this.dpr);
      if (this.els.cv.width !== pw) this.els.cv.width = pw;
      if (this.els.cv.height !== ph) this.els.cv.height = ph;
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.draw();
    },

    /* ------------------------------ 数据访问 ------------------------------ */
    midiClips() { return S.project ? S.project.midiClips : []; },

    clip() {
      const list = this.midiClips();
      if (!list.length) return null;
      let c = list.find((x) => x.id === this.clipId);
      if (!c) {
        const sel = MS.selectedMidiClips();
        c = sel[0] || list[0];
        this.clipId = c.id;
      }
      return c;
    },

    trackOf(clip) {
      return S.project.tracks.find((t) => t.id === clip.trackId) || null;
    },

    beatSec() { return 60 / (S.project.bpm || 120); },
    gridSec() { return this.quantBeats > 0 ? this.quantBeats * this.beatSec() : 0; },

    snapAbs(t, free) {
      const g = this.gridSec();
      if (free || !g) return Math.max(0, t);
      return Math.round(t / g) * g;
    },

    /* ------------------------------ 坐标换算 ------------------------------ */
    xOf(t) { return MS.timeline.xOf(t); },
    tOf(x) { return MS.timeline.tOf(x); },
    gridH() { return this.H - VEL_H; },
    yOf(pitch) { return (this.top - pitch) * ROW_H + ROW_H / 2; },
    pitchAt(y) { return Math.round(this.top - (y - ROW_H / 2) / ROW_H); },
    noteRect(n, clip) {
      const x = this.xOf(clip.start + n.time);
      const w = Math.max(3, n.dur * S.view.pxPerSec);
      const h = ROW_H - 2;
      const y = this.yOf(n.pitch) - h / 2;
      return { x, y, w, h };
    },

    autoScrollToNotes() {
      const c = this.clip(); if (!c) return;
      const notes = c.notes || [];
      if (!notes.length) { this.top = 86; return; }
      let lo = 127, hi = 0, sum = 0;
      for (const n of notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); sum += n.pitch; }
      const rows = Math.max(6, Math.floor(this.gridH() / ROW_H));
      const mid = (lo + hi) / 2;
      if (lo < this.top - rows + 1 || hi > this.top) this.top = U.clamp(Math.round(mid + rows / 2 - 1), 24, 110);
    },

    focusClip(id) {
      this.init();
      if (id) { this.clipId = id; this.sel.clear(); }
      setTimeout(() => { this.resize(); this.autoScrollToNotes(); this.syncToolbar(); this.draw(); }, 30);
    },

    followSelection() {
      if (S.selection.kind === 'midi' && S.selection.ids.length === 1 && this.midiClips().some((c) => c.id === S.selection.ids[0])) {
        if (this.clipId !== S.selection.ids[0]) { this.clipId = S.selection.ids[0]; this.sel.clear(); this.autoScrollToNotes(); }
      }
    },

    setTool(t) { this.tool = t; this.syncToolbar(); },

    syncToolbar() {
      const e = this.els; if (!e.clipSel) return;
      const list = this.midiClips();
      const cur = this.clip();
      const key = list.map((c) => c.id + ':' + (c.name || '')).join('|');
      if (e.clipSel.dataset.key !== key) {
        e.clipSel.innerHTML = '';
        if (!list.length) e.clipSel.appendChild(U.el('option', { value: '', text: '（还没有 MIDI 片段）' }));
        for (const c of list) {
          const tr = this.trackOf(c);
          e.clipSel.appendChild(U.el('option', { value: c.id, text: `${tr ? tr.name : 'MIDI'} · ${c.name || '片段'}` }));
        }
        e.clipSel.dataset.key = key;
      }
      e.clipSel.value = cur ? cur.id : '';
      if (e.instSel) {
        const tr = cur ? this.trackOf(cur) : null;
        e.instSel.value = (cur && cur.instrument) || (tr && tr.instrument) || 'piano';
        e.instSel.disabled = !cur;
      }
      e.toolDraw && e.toolDraw.classList.toggle('active', this.tool === 'draw');
      e.toolSelect && e.toolSelect.classList.toggle('active', this.tool === 'select');
      e.btnDelete && (e.btnDelete.disabled = this.sel.size === 0);
      e.btnQuantize && (e.btnQuantize.disabled = !cur || !(cur.notes && cur.notes.length));
      e.btnNew && (e.btnNew.disabled = !S.project.tracks.some((t) => t.type === 'midi'));
      if (e.hint) e.hint.textContent = cur ? '拖动音符移动 · 右边缘拉伸时长 · 双击空白添加 · 底部色条调力度 · Del 删除' : '新建 MIDI 片段后开始编曲';
    },

    /* ------------------------------ 交互 ------------------------------ */
    pos(e) { const r = this.els.cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; },

    hitNote(x, y) {
      const clip = this.clip(); if (!clip) return null;
      const notes = clip.notes || [];
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i]; const r = this.noteRect(n, clip);
        if (x >= r.x - 1 && x <= r.x + r.w + 1 && y >= r.y - 1 && y <= r.y + r.h + 1) {
          return { note: n, rect: r, edge: x >= r.x + r.w - 5 };
        }
      }
      return null;
    },

    hitVel(x, y) {
      const clip = this.clip(); if (!clip || y < this.H - VEL_H) return null;
      const notes = clip.notes || [];
      let best = null, bd = 8;
      for (const n of notes) {
        const nx = this.xOf(clip.start + n.time) + Math.min(10, (n.dur * S.view.pxPerSec) / 2);
        const d = Math.abs(x - nx);
        if (d < bd) { bd = d; best = n; }
      }
      return best;
    },

    onDown(e) {
      if (e.button === 1) { this.drag = { mode: 'pan', sx: S.view.scrollX, y: e.clientY, top: this.top }; e.preventDefault(); try { this.els.cv.setPointerCapture(e.pointerId); } catch {} return; }
      if (e.button !== 0) return;
      const clip = this.clip();
      if (!clip) return;
      const { x, y } = this.pos(e);
      this.els.cv.setPointerCapture(e.pointerId);
      MS.audio.resume();

      // 力度条
      if (y >= this.H - VEL_H) {
        const n = this.hitVel(x, y);
        if (n) {
          if (!e.shiftKey) this.sel.clear();
          this.sel.add(n);
          this.drag = { mode: 'vel', note: n, checkpointed: false };
          this.applyVel(n, y);
          this.draw(); this.syncToolbar();
          return;
        }
        this.sel.clear(); this.draw(); this.syncToolbar();
        return;
      }

      // 键盘列：点击试听该音高
      if (x < KEYS_W) {
        const pitch = U.clamp(this.pitchAt(y), 0, 127);
        MS.audio.playNote(pitch, 100, 0.5, (clip.instrument || 'piano'));
        this.drag = { mode: 'key', last: pitch, clip };
        return;
      }

      const hit = this.hitNote(x, y);
      if (hit) {
        if (e.shiftKey) { if (this.sel.has(hit.note)) this.sel.delete(hit.note); else this.sel.add(hit.note); }
        else if (!this.sel.has(hit.note)) { this.sel.clear(); this.sel.add(hit.note); }
        this.drag = {
          mode: hit.edge ? 'resize' : 'move', note: hit.note, clip,
          t0: this.tOf(x), y0: y, pitch0: hit.note.pitch, time0: hit.note.time, dur0: hit.note.dur,
          group: Array.from(this.sel).map((n) => ({ n, time: n.time, pitch: n.pitch, dur: n.dur })),
          checkpointed: false, moved: false
        };
        this.syncToolbar(); this.draw();
        return;
      }

      // 空白
      if (this.tool === 'draw' || e.altKey) {
        const tAbs = this.snapAbs(this.tOf(x), e.shiftKey);
        const pitch = U.clamp(this.pitchAt(y), 0, 127);
        const time = U.clamp(tAbs - clip.start, 0, Math.max(0, clip.duration - 0.05));
        const dur = this.quantBeats > 0 ? this.quantBeats * this.beatSec() : this.beatSec() / 2;
        if (MS.app) MS.app.checkpoint('添加音符');
        const note = { pitch, time: Math.round(time * 1000) / 1000, dur: Math.min(dur, Math.max(0.05, clip.duration - time)), velocity: 100 };
        clip.notes.push(note);
        this.sel.clear(); this.sel.add(note);
        this.drag = { mode: 'create', note, clip, anchorAbs: clip.start + time, checkpointed: true, moved: false };
        MS.audio.playNote(pitch, note.velocity, Math.max(0.08, note.dur), clip.instrument || 'piano');
        MS.app && MS.app.touch();
        this.draw(); this.syncToolbar();
        return;
      }

      // 选择工具：框选 / 点击空白定位播放头
      this.drag = { mode: 'marquee', x0: x, y0: y, x1: x, y1: y, clip, moved: false };
    },

    onMove(e) {
      const { x, y } = this.pos(e);
      const d = this.drag;
      if (!d) {
        // 悬停光标
        let cur = this.tool === 'draw' ? 'crosshair' : 'default';
        if (y >= this.H - VEL_H) cur = this.hitVel(x, y) ? 'ns-resize' : 'default';
        else if (x < KEYS_W) cur = 'pointer';
        else { const h = this.hitNote(x, y); if (h) cur = h.edge ? 'ew-resize' : 'move'; }
        this.els.cv.style.cursor = cur;
        return;
      }
      const clip = this.clip();
      if (d.mode === 'pan') { const dy = e.clientY - d.y; this.top = U.clamp(d.top + Math.round(dy / 4), 24, 110); this.els.cv.style.cursor = 'grabbing'; this.draw(); return; }
      if (d.mode === 'key') {
        const p = U.clamp(this.pitchAt(y), 0, 127);
        if (p !== d.last) { d.last = p; MS.audio.playNote(p, 95, 0.35, clip.instrument || 'piano'); }
        return;
      }
      if (d.mode === 'vel') { this.applyVel(d.note, y); this.draw(); this.syncToolbar(); return; }
      if (d.mode === 'marquee') { d.x1 = x; d.y1 = y; if (Math.abs(x - d.x0) > 4 || Math.abs(y - d.y0) > 4) d.moved = true; this.draw(); return; }
      if (!clip) return;
      const free = e.shiftKey;
      if (d.mode === 'create') {
        const endAbs = this.snapAbs(this.tOf(x), free);
        const dur = Math.max(this.quantBeats > 0 ? this.quantBeats * this.beatSec() : 0.05, endAbs - d.anchorAbs);
        d.note.dur = Math.min(dur, clip.duration - d.note.time);
        d.moved = true;
        this.draw();
        return;
      }
      if (d.mode === 'resize') {
        if (!d.checkpointed) { MS.app && MS.app.checkpoint('调整音符时长'); d.checkpointed = true; }
        const endAbs = this.snapAbs(clip.start + d.time0 + d.dur0 + (this.tOf(x) - d.t0), free);
        d.note.dur = Math.max(this.gridSec() || 0.03, Math.min(endAbs - (clip.start + d.note.time), clip.duration - d.note.time));
        d.moved = true;
        this.draw();
        return;
      }
      if (d.mode === 'move') {
        const dtAbs = this.tOf(x) - d.t0;
        const dp = Math.round((d.y0 - y) / ROW_H);
        if (!d.moved && Math.abs(dtAbs) < 1e-4 && dp === 0) return;
        d.moved = true;
        if (!d.checkpointed) { MS.app && MS.app.checkpoint('移动音符'); d.checkpointed = true; }
        for (const g of d.group) {
          let nt = this.snapAbs(clip.start + g.time + dtAbs, free) - clip.start;
          nt = U.clamp(nt, 0, clip.duration - g.dur);
          g.n.time = Math.round(nt * 1000) / 1000;
          g.n.pitch = U.clamp(g.pitch + dp, 0, 127);
        }
        this.draw();
        return;
      }
    },

    onUp(e) {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      try { this.els.cv.releasePointerCapture(e.pointerId); } catch {}
      if (d.mode === 'marquee') {
        if (d.moved && d.clip) {
          const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1), y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
          if (!e.shiftKey) this.sel.clear();
          for (const n of d.clip.notes) {
            const r = this.noteRect(n, d.clip);
            if (r.x + r.w >= x0 && r.x <= x1 && r.y + r.h >= y0 && r.y <= y1) this.sel.add(n);
          }
        } else if (!d.moved) {
          MS.timeline.setPlayhead(Math.max(0, this.tOf(d.x0)), { reveal: false });
        }
        this.draw(); this.syncToolbar();
        return;
      }
      if (d.mode === 'create') {
        if (d.mode === 'pan') {}
        if (d.note.dur < 0.03) d.note.dur = Math.min(clip_dur(d.clip) - d.note.time, 0.25);
        MS.audio.playNote(d.note.pitch, d.note.velocity, Math.min(0.6, d.note.dur), d.clip.instrument || 'piano');
        MS.app && MS.app.touch();
        this.draw(); this.syncToolbar();
        return;
      }
      if (d.mode === 'vel' || d.mode === 'move' || d.mode === 'resize') {
        if (d.moved || d.mode === 'vel') {
          if (MS.app && d.checkpointed !== false) MS.app.touch();
        }
        this.draw(); this.syncToolbar();
      }
    },

    applyVel(note, y) {
      const laneTop = this.H - VEL_H + 6;
      const laneH = VEL_H - 14;
      const v = U.clamp(Math.round((1 - (y - laneTop) / laneH) * 127), 1, 127);
      note.velocity = v;
      if (!this._velCk) {
        this._velCk = true;
        if (MS.app) MS.app.checkpoint('调整力度');
      }
      clearTimeout(this._velT);
      this._velT = setTimeout(() => { this._velCk = false; if (MS.app) MS.app.touch(); }, 400);
    },

    onDbl(e) {
      const clip = this.clip(); if (!clip) return;
      const { x, y } = this.pos(e);
      if (y >= this.H - VEL_H || x < KEYS_W) return;
      const hit = this.hitNote(x, y);
      if (hit) {
        // 双击音符：试听
        MS.audio.playNote(hit.note.pitch, hit.note.velocity, Math.min(0.8, hit.note.dur), clip.instrument || 'piano');
        return;
      }
      if (MS.app) MS.app.checkpoint('添加音符');
      const tAbs = this.snapAbs(this.tOf(x), e.shiftKey);
      const pitch = U.clamp(this.pitchAt(y), 0, 127);
      const time = U.clamp(tAbs - clip.start, 0, clip.duration - 0.05);
      const dur = this.quantBeats > 0 ? this.quantBeats * this.beatSec() : this.beatSec() / 2;
      const note = { pitch, time: Math.round(time * 1000) / 1000, dur: Math.min(dur, clip.duration - time), velocity: 100 };
      clip.notes.push(note);
      this.sel.clear(); this.sel.add(note);
      MS.audio.playNote(pitch, 100, Math.min(0.5, note.dur), clip.instrument || 'piano');
      MS.app && MS.app.touch();
      this.draw(); this.syncToolbar();
    },

    onCtx(e) {
      e.preventDefault();
      const clip = this.clip(); if (!clip) return;
      const { x, y } = this.pos(e);
      const hit = this.hitNote(x, y);
      const t = this.snapAbs(this.tOf(x));
      if (hit) {
        if (!this.sel.has(hit.note)) { this.sel.clear(); this.sel.add(hit.note); this.draw(); }
        MS.contextMenu([
          { label: '试听', icon: 'play', action: () => MS.audio.playNote(hit.note.pitch, hit.note.velocity, Math.min(0.8, hit.note.dur), clip.instrument || 'piano') },
          { label: '删除音符', icon: 'trash', danger: true, kbd: '⌫', action: () => this.deleteSelected() },
          '-',
          { label: '力度 40（弱）', action: () => { this.setSelVelocity(40); } },
          { label: '力度 80（中）', action: () => { this.setSelVelocity(80); } },
          { label: '力度 110（强）', action: () => { this.setSelVelocity(110); } },
          { label: '量化到网格', icon: 'grid', action: () => this.quantizeSelected() }
        ], e.clientX, e.clientY);
        return;
      }
      const pitch = U.clamp(this.pitchAt(y), 0, 127);
      MS.contextMenu([
        { label: '在此处添加音符', icon: 'plus', action: () => {
          if (MS.app) MS.app.checkpoint('添加音符');
          const time = U.clamp(t - clip.start, 0, clip.duration - 0.05);
          const dur = this.quantBeats > 0 ? this.quantBeats * this.beatSec() : this.beatSec() / 2;
          const note = { pitch, time, dur: Math.min(dur, clip.duration - time), velocity: 100 };
          clip.notes.push(note); this.sel.clear(); this.sel.add(note);
          MS.app && MS.app.touch(); this.draw(); this.syncToolbar();
        } },
        { label: '全选音符', kbd: '⌘A', action: () => { this.sel = new Set(clip.notes); this.draw(); this.syncToolbar(); } },
        { label: '量化全部音符', icon: 'grid', action: () => { this.sel = new Set(clip.notes); this.quantizeSelected(); } },
        { label: '清空片段', icon: 'trash', danger: true, action: async () => { const ok = await MS.confirm('清空 MIDI 片段？', '将删除该片段内的全部音符，可通过撤销恢复。', { danger: true, okText: '清空' }); if (!ok) return; if (MS.app) MS.app.checkpoint('清空 MIDI 片段'); clip.notes = []; this.sel.clear(); MS.app && MS.app.touch(); this.draw(); this.syncToolbar(); } }
      ], e.clientX, e.clientY);
    },

    setSelVelocity(v) {
      if (!this.sel.size) return;
      if (MS.app) MS.app.checkpoint('调整力度');
      for (const n of this.sel) n.velocity = v;
      MS.app && MS.app.touch(); this.draw();
    },

    hasSelection() { return !!(this.sel && this.sel.size > 0); },

    deleteSelected() {
      const clip = this.clip(); if (!clip || !this.sel.size) return;
      if (MS.app) MS.app.checkpoint('删除音符');
      clip.notes = clip.notes.filter((n) => !this.sel.has(n));
      this.sel.clear();
      MS.app && MS.app.touch();
      this.draw(); this.syncToolbar();
    },

    quantizeSelected() {
      const clip = this.clip(); if (!clip) return;
      const g = this.gridSec(); if (!g) { MS.toast('请先在工具栏选择量化网格', 'warn'); return; }
      const targets = this.sel.size ? Array.from(this.sel) : clip.notes;
      if (!targets.length) return;
      if (MS.app) MS.app.checkpoint('量化音符');
      for (const n of targets) {
        const abs = clip.start + n.time;
        const qa = Math.round(abs / g) * g;
        n.time = Math.round(U.clamp(qa - clip.start, 0, Math.max(0, clip.duration - 0.01)) * 1000) / 1000;
        n.dur = Math.max(g, Math.round(n.dur / g) * g);
        if (n.time + n.dur > clip.duration) n.dur = Math.max(0.03, clip.duration - n.time);
      }
      MS.app && MS.app.touch();
      MS.toast('已量化 ' + targets.length + ' 个音符', 'success', 1600);
      this.draw();
    },

    /* ------------------------------ 绘制 ------------------------------ */
    draw() {
      if (!this.els.cv) return;
      MS.scheduleFrame('piano', () => this.render());
    },

    render() {
      if (!this.isVisible()) return;
      const ctx = this.ctx, W = this.W, H = this.H, c = this.colors;
      if (!W || !H) return;
      const p = S.project;
      const clip = this.clip();
      const tl = MS.timeline;
      const m = tl.gridMetrics();
      const { beat, num } = m;
      const gridH = this.gridH();
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = c.bg; ctx.fillRect(0, 0, W, H);
      const rows = Math.ceil(gridH / ROW_H) + 1;

      const { t0, t1 } = tl.visibleTimeRange();

      // 音高行
      for (let r = 0; r < rows; r++) {
        const pitch = this.top - r;
        if (pitch < 0 || pitch > 127) continue;
        const y = r * ROW_H;
        const pc = pitch % 12;
        const isBlack = [1, 3, 6, 8, 10].includes(pc);
        if (isBlack) { ctx.fillStyle = 'rgba(0,0,0,.24)'; ctx.fillRect(KEYS_W, y, W - KEYS_W, ROW_H); }
        else if (pc === 0) { ctx.fillStyle = 'rgba(255,255,255,.028)'; ctx.fillRect(KEYS_W, y, W - KEYS_W, ROW_H); }
        ctx.fillStyle = c.grid; ctx.fillRect(KEYS_W, y + ROW_H - 0.5, W - KEYS_W, 1);
      }
      // 半音分组粗线（每个 C 上方）
      for (let r = 0; r < rows; r++) {
        const pitch = this.top - r;
        if (pitch % 12 === 0) { ctx.fillStyle = c.sep; ctx.fillRect(KEYS_W, r * ROW_H, W - KEYS_W, 1); }
      }

      // 时间网格
      const stepBeats = this.quantBeats > 0 ? this.quantBeats : 1;
      const subPx = stepBeats * beat * S.view.pxPerSec;
      if (subPx >= 6) {
        const b0 = Math.floor(t0 / (beat * stepBeats)), b1 = Math.ceil(t1 / (beat * stepBeats));
        ctx.fillStyle = c.grid;
        for (let b = b0; b <= b1; b++) {
          const x = Math.round(this.xOf(b * beat * stepBeats)) + 0.5;
          const isBar = Math.abs((b * stepBeats) % num) < 1e-6;
          const isBeat = Math.abs((b * stepBeats) % 1) < 1e-6;
          ctx.fillStyle = isBar ? c.gridStrong : (isBeat ? c.grid : 'rgba(255,255,255,.02)');
          ctx.globalAlpha = isBeat ? 1 : 0.7;
          ctx.fillRect(x - 0.5, 0, 1, gridH);
        }
        ctx.globalAlpha = 1;
      }

      if (clip) {
        const x0 = this.xOf(clip.start), x1 = this.xOf(clip.start + clip.duration);
        // 片段范围外压暗
        ctx.fillStyle = 'rgba(0,0,0,.3)';
        if (x0 > KEYS_W) ctx.fillRect(KEYS_W, 0, Math.min(W, x0) - KEYS_W, gridH);
        if (x1 < W) ctx.fillRect(Math.max(KEYS_W, x1), 0, W - Math.max(KEYS_W, x1), gridH);
        // 片段边界
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        if (x0 >= KEYS_W && x0 <= W) ctx.fillRect(Math.round(x0) - 0.5, 0, 1, gridH);
        if (x1 >= KEYS_W && x1 <= W) ctx.fillRect(Math.round(x1) - 0.5, 0, 1, gridH);
        // 片段顶部色带
        const tr = this.trackOf(clip);
        const col = (tr && tr.color) || '#0a84ff';
        ctx.fillStyle = U.rgba(col, 0.9); ctx.fillRect(Math.max(KEYS_W, x0), 0, Math.max(0, Math.min(W, x1) - Math.max(KEYS_W, x0)), 2);

        // 音符
        const notes = clip.notes || [];
        for (const n of notes) {
          const r = this.noteRect(n, clip);
          if (r.x + r.w < KEYS_W || r.x > W) continue;
          if (r.y + r.h < 0 || r.y > gridH) continue;
          const sel = this.sel.has(n);
          const vel = U.clamp((n.velocity || 100) / 127, 0.2, 1);
          ctx.save();
          ctx.beginPath();
          const xL = Math.max(r.x, KEYS_W - 4);
          rr(ctx, xL, r.y, Math.max(2, r.w - (xL - r.x)), r.h, Math.min(3, r.h / 2));
          ctx.fillStyle = sel ? U.mixHex(col, '#ffffff', 0.55) : U.rgba(col, 0.55 + vel * 0.45);
          ctx.fill();
          ctx.strokeStyle = sel ? '#ffffff' : 'rgba(0,0,0,.45)';
          ctx.lineWidth = sel ? 1.4 : 1;
          ctx.stroke();
          if (r.w > 26 && ROW_H >= 12) {
            ctx.fillStyle = 'rgba(0,0,0,.62)';
            ctx.font = '600 9px ' + fontStack();
            ctx.fillText(MS.midi.noteName(n.pitch), xL + 4, r.y + r.h - 3, r.w - 8);
          }
          ctx.restore();
        }
      }

      // 播放头
      const px = this.xOf(MS.audio.playing ? MS.audio.time() : S.view.playhead);
      if (px >= KEYS_W && px <= W) {
        ctx.fillStyle = c.playhead;
        ctx.fillRect(Math.round(px) - 0.5, 0, 1.5, gridH);
        ctx.beginPath(); ctx.moveTo(px - 5, 0); ctx.lineTo(px + 5, 0); ctx.lineTo(px, 7); ctx.closePath(); ctx.fill();
      }

      // 框选
      const d = this.drag;
      if (d && d.mode === 'marquee' && d.moved) {
        const x = Math.max(KEYS_W, Math.min(d.x0, d.x1)), y = Math.min(d.y0, d.y1), w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
        ctx.fillStyle = U.rgba(c.accent, 0.14); ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = U.rgba(c.accent, 0.85); ctx.lineWidth = 1; ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h));
      }

      // 键盘列
      ctx.fillStyle = '#e9e9ee'; ctx.fillRect(0, 0, KEYS_W, gridH);
      for (let r = 0; r < rows; r++) {
        const pitch = this.top - r;
        if (pitch < 0) break;
        const y = r * ROW_H;
        const pc = pitch % 12;
        const isBlack = [1, 3, 6, 8, 10].includes(pc);
        if (isBlack) {
          const g = ctx.createLinearGradient(0, 0, KEYS_W * 0.72, 0);
          g.addColorStop(0, '#1a1a1e'); g.addColorStop(0.85, '#2c2c32'); g.addColorStop(1, '#0d0d10');
          ctx.fillStyle = g;
          rr(ctx, 0, y, KEYS_W * 0.7, ROW_H, 0); ctx.fill();
        } else {
          ctx.fillStyle = (r % 2 === 0) ? '#f7f7fa' : '#ededf1';
          ctx.fillRect(0, y, KEYS_W, ROW_H);
          ctx.fillStyle = 'rgba(0,0,0,.16)'; ctx.fillRect(0, y + ROW_H - 0.5, KEYS_W, 0.5);
          if (pc === 0) {
            ctx.fillStyle = '#6b6b73'; ctx.font = '600 8.5px ' + fontStack();
            ctx.fillText(MS.midi.noteName(pitch), KEYS_W - 26, y + ROW_H - 2.5);
          }
        }
      }
      ctx.fillStyle = c.sep; ctx.fillRect(KEYS_W - 0.5, 0, 1, gridH);

      // 力度区
      const vy = H - VEL_H;
      ctx.fillStyle = c.panel2; ctx.fillRect(0, vy, W, VEL_H);
      ctx.fillStyle = c.sep; ctx.fillRect(0, vy, W, 1);
      ctx.fillStyle = c.text3; ctx.font = '600 9px ' + fontStack();
      ctx.fillText('力度', 8, vy + 14);
      ctx.fillText('127', 8, vy + 26);
      ctx.fillText('1', 8, H - 10);
      // 中线 100
      ctx.fillStyle = c.grid; ctx.fillRect(KEYS_W, vy + 6 + (VEL_H - 14) * (1 - 100 / 127), W - KEYS_W, 1);
      if (clip) {
        const notes = clip.notes || [];
        const top = vy + 6, lh = VEL_H - 14;
        for (const n of notes) {
          const nx = this.xOf(clip.start + n.time) + Math.min(10, (n.dur * S.view.pxPerSec) / 2);
          if (nx < KEYS_W - 6 || nx > W + 6) continue;
          const bh = (n.velocity / 127) * lh;
          const sel = this.sel.has(n);
          ctx.fillStyle = sel ? '#ffffff' : 'rgba(100,210,255,.85)';
          rr(ctx, nx - 2.5, top + lh - bh, 5, bh, 2.5); ctx.fill();
        }
      }
    }
  };

  function clip_dur(clip) { return clip ? clip.duration : 1; }
  function fontStack() { return '-apple-system, "SF Pro Text", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif'; }
  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  MS.piano = P;
})();