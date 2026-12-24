/* ============================================================================
 * Melody Studio Pro — 混音台（主输出 + 音轨通道条 + 分组通道：推子 / 声像 / 静音 / 独奏 / 电平表）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;

  const M = {
    els: {},
    _inited: false,
    _lvl: { l: 0, r: 0 },
    _live: new Map(),

    init() {
      if (this._inited) return;
      this._inited = true;
      this.els = { page: U.$('#mixer'), wrap: U.$('#mixer-wrap'), btnGroup: U.$('#mixer-add-group'), btnReset: U.$('#mixer-reset'), btnStems: U.$('#mixer-split-stems') };
      if (this.els.btnStems) this.els.btnStems.addEventListener('click', () => MS.stems && MS.stems.splitFromMixer());
      if (this.els.btnGroup) this.els.btnGroup.addEventListener('click', () => MS.sheets && MS.sheets.newGroupSheet(null));
      if (this.els.btnReset) this.els.btnReset.addEventListener('click', () => {
        if (!S.project) return;
        if (MS.app) MS.app.checkpoint('重置混音参数');
        for (const tr of S.project.tracks) { tr.volume = 1; tr.pan = 0; tr.muted = false; tr.solo = false; }
        (S.project.groups || []).forEach((g) => { g.volume = 1; g.muted = false; g.solo = false; });
        A.applyMix();
        if (MS.app) MS.app.touch({ headers: true });
        this.render();
      });
      MS.bus.on('tick', () => this.onTick());
      MS.bus.on('playback:pause', () => this.resetMeters());
      MS.bus.on('playback:stop', () => this.resetMeters());
      MS.bus.on('project:changed', () => { if (this.isVisible()) this.render(); });
    },

    isVisible() { return !!(this.els.page && this.els.page.offsetParent !== null && S.project); },

    render() {
      this.init();
      const wrap = this.els.wrap;
      if (!wrap || !S.project) return;
      const p = S.project;
      wrap.innerHTML = '';
      this._live.clear();

      // 主输出
      const master = this.buildMaster();
      wrap.appendChild(master);

      // 分组通道
      for (const g of (p.groups || [])) wrap.appendChild(this.buildGroupStrip(g));

      // 音轨通道
      for (const tr of p.tracks) {
        if (tr.type === 'lyrics') continue;
        wrap.appendChild(this.buildStrip(tr));
      }
    },

    dbText(v) {
      if (v <= 0.0001) return '-∞ dB';
      const db = U.gainToDb(v);
      return (db >= 0 ? '+' : '') + db.toFixed(1) + ' dB';
    },

    panText(v) {
      if (Math.abs(v) < 0.02) return 'C';
      return (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100);
    },

    buildMaster() {
      const st = U.el('div', { class: 'mixer-strip master' });
      const vol = S.settings.masterVolume != null ? S.settings.masterVolume : 0.85;
      const fader = U.el('input', { type: 'range', min: '0', max: '1.2', step: '0.005', value: String(vol), title: '主输出音量' });
      const db = U.el('div', { class: 'ms-db', text: this.dbText(vol) });
      const meters = U.el('div', { class: 'ms-meters' }, [U.el('div', { class: 'ms-meter' }, U.el('i')), U.el('div', { class: 'ms-meter' }, U.el('i'))]);
      const mL = meters.children[0].firstChild, mR = meters.children[1].firstChild;
      st.append(
        U.el('div', { class: 'ms-color', style: { background: 'var(--accent)' } }),
        U.el('div', { class: 'ms-name', text: '主输出', style: { fontWeight: '700' } }),
        U.el('div', { class: 'ms-pan' }, [U.el('span', { class: 'ms-pan-ic', html: MS.icon('speaker', 12) }), U.el('span', { class: 'ms-pan-tag', text: 'MASTER' })]),
        U.el('div', { class: 'ms-fader' }, fader),
        db, meters
      );
      this._masterMeters = { mL, mR };
      fader.addEventListener('input', () => {
        const v = parseFloat(fader.value);
        S.settings.masterVolume = v;
        A.setMasterVolume(v);
        db.textContent = this.dbText(v);
        MS.scheduleFrame('master-tick', () => { if (MS.app && MS.app.syncMasterVolumeUI) MS.app.syncMasterVolumeUI(); });
      });
      fader.addEventListener('change', () => { S.saveSettings(); });
      return st;
    },

    buildGroupStrip(g) {
      const st = U.el('div', { class: 'mixer-strip', dataset: { groupId: g.id } });
      st.style.background = 'var(--bg-elevated)';
      const color = U.el('div', { class: 'ms-color', style: { background: 'var(--text-3)' } });
      const name = U.el('div', { class: 'ms-name', text: '分组 · ' + g.name, title: '分组通道：统一调节组内音轨' });
      const fader = U.el('input', { type: 'range', min: '0', max: '1.5', step: '0.01', value: String(g.volume == null ? 1 : g.volume) });
      const db = U.el('div', { class: 'ms-db', text: this.dbText(g.volume == null ? 1 : g.volume) });
      const bm = U.el('button', { class: `th-btn m${g.muted ? ' on' : ''}`, text: 'M', title: '分组静音' });
      const bs = U.el('button', { class: `th-btn s${g.solo ? ' on' : ''}`, text: 'S', title: '分组独奏' });
      st.append(color, name, U.el('div', { class: 'ms-pan' }, [U.el('span', { class: 'ms-pan-tag', text: 'GROUP' })]), U.el('div', { class: 'ms-fader' }, fader), db, U.el('div', { class: 'ms-btns' }, [bm, bs]));
      this._live.set('g:' + g.id, { fader, db, bm, bs, get: () => g });
      fader.addEventListener('input', () => {
        g.volume = parseFloat(fader.value);
        db.textContent = this.dbText(g.volume);
        A.applyMix();
        MS.scheduleFrame('mix-live', () => MS.inspector && MS.inspector.refreshLive && MS.inspector.refreshLive());
      });
      fader.addEventListener('change', () => { if (MS.app) MS.app.touch(); });
      bm.addEventListener('click', () => { if (MS.app) MS.app.checkpoint('分组静音'); g.muted = !g.muted; bm.classList.toggle('on', g.muted); A.applyMix(); MS.app && MS.app.touch(); });
      bs.addEventListener('click', () => { if (MS.app) MS.app.checkpoint('分组独奏'); g.solo = !g.solo; bs.classList.toggle('on', g.solo); A.applyMix(); MS.app && MS.app.touch(); });
      return st;
    },

    buildStrip(tr) {
      const st = U.el('div', { class: 'mixer-strip', dataset: { id: tr.id } });
      if (S.selection.trackId === tr.id) st.classList.add('selected');
      const color = U.el('div', { class: 'ms-color', style: { background: tr.color } });
      const name = U.el('div', { class: 'ms-name', text: tr.name, title: tr.name });
      const pan = U.el('input', { type: 'range', min: '-1', max: '1', step: '0.01', value: String(tr.pan || 0), title: '声像（双击居中）', 'aria-label': '声像' });
      pan.style.setProperty('--pct', Math.round(((tr.pan || 0) + 1) / 2 * 100) + '%');
      const panTxt = U.el('span', { text: this.panText(tr.pan || 0) });
      const fader = U.el('input', { type: 'range', min: '0', max: '1.5', step: '0.01', value: String(tr.volume == null ? 1 : tr.volume), title: '轨道音量（双击归零 dB）' });
      const db = U.el('div', { class: 'ms-db', text: this.dbText(tr.volume == null ? 1 : tr.volume) });
      const bm = U.el('button', { class: `th-btn m${tr.muted ? ' on' : ''}`, text: 'M', title: '静音' });
      const bs = U.el('button', { class: `th-btn s${tr.solo ? ' on' : ''}`, text: 'S', title: '独奏' });
      const bl = U.el('button', { class: `th-btn lock${tr.locked ? ' on' : ''}`, html: MS.icon('lock', 11), title: '锁定' });
      st.append(color, name, U.el('div', { class: 'ms-pan' }, [pan, panTxt]), U.el('div', { class: 'ms-fader' }, fader), db, U.el('div', { class: 'ms-btns' }, [bm, bs, bl]));

      this._live.set(tr.id, { fader, db, pan, panTxt, bm, bs, bl });

      st.addEventListener('mousedown', (e) => {
        if (e.target.closest('input,button')) return;
        if (MS.app) MS.app.selectTrack(tr.id, { silent: true });
      });
      pan.addEventListener('input', () => {
        tr.pan = U.clamp(parseFloat(pan.value), -1, 1);
        pan.style.setProperty('--pct', Math.round((tr.pan + 1) / 2 * 100) + '%');
        panTxt.textContent = this.panText(tr.pan);
        A.applyMix();
        MS.scheduleFrame('mix-live', () => MS.inspector && MS.inspector.refreshLive && MS.inspector.refreshLive());
      });
      pan.addEventListener('change', () => { if (MS.app) MS.app.touch(); });
      pan.addEventListener('dblclick', () => { pan.value = '0'; pan.dispatchEvent(new Event('input')); pan.dispatchEvent(new Event('change')); });
      fader.addEventListener('input', () => {
        tr.volume = parseFloat(fader.value);
        fader.style.setProperty('--pct', Math.round(tr.volume / 1.5 * 100) + '%');
        db.textContent = this.dbText(tr.volume);
        A.applyMix();
        MS.scheduleFrame('mix-live', () => MS.inspector && MS.inspector.refreshLive && MS.inspector.refreshLive());
      });
      fader.addEventListener('change', () => { if (MS.app) MS.app.touch(); });
      fader.addEventListener('dblclick', () => { fader.value = '1'; fader.dispatchEvent(new Event('input')); fader.dispatchEvent(new Event('change')); });
      bm.addEventListener('click', () => { if (MS.app) MS.app.toggleTrackFlag(tr.id, 'muted'); });
      bs.addEventListener('click', () => { if (MS.app) MS.app.toggleTrackFlag(tr.id, 'solo'); });
      bl.addEventListener('click', () => { if (MS.app) MS.app.toggleTrackFlag(tr.id, 'locked'); });
      return st;
    },

    /** 不重建 DOM，仅同步控件数值（检查器旋钮拖动 / 撤销恢复时调用） */
    refreshLive() {
      const p = S.project; if (!p) return;
      for (const tr of p.tracks) {
        const l = this._live.get(tr.id); if (!l) continue;
        l.fader.value = String(tr.volume == null ? 1 : tr.volume);
        l.db.textContent = this.dbText(tr.volume == null ? 1 : tr.volume);
        l.pan.value = String(tr.pan || 0);
        l.panTxt.textContent = this.panText(tr.pan || 0);
        l.bm.classList.toggle('on', !!tr.muted);
        l.bs.classList.toggle('on', !!tr.solo);
        l.bl && l.bl.classList.toggle('on', !!tr.locked);
      }
      for (const g of (p.groups || [])) {
        const l = this._live.get('g:' + g.id); if (!l) continue;
        l.fader.value = String(g.volume == null ? 1 : g.volume);
        l.db.textContent = this.dbText(g.volume == null ? 1 : g.volume);
        l.bm.classList.toggle('on', !!g.muted);
        l.bs.classList.toggle('on', !!g.solo);
      }
      // 选中高亮
      if (this.els.wrap) {
        U.$$('.mixer-strip[data-id]', this.els.wrap).forEach((el) => el.classList.toggle('selected', el.dataset.id === S.selection.trackId));
      }
    },

    onTick() {
      if (!this.isVisible()) return;
      const lv = A.getLevels();
      const target = { l: lv.l, r: lv.r };
      // 平滑（上升快、回落慢）
      for (const k of ['l', 'r']) {
        this._lvl[k] = target[k] > this._lvl[k] ? target[k] : this._lvl[k] * 0.86 + target[k] * 0.14;
      }
      if (!this._masterMeters) return;
      const pct = (v) => U.clamp((U.gainToDb(v) + 54) / 54, 0, 1) * 100;
      this._masterMeters.mL.style.height = pct(this._lvl.l).toFixed(1) + '%';
      this._masterMeters.mR.style.height = pct(this._lvl.r).toFixed(1) + '%';
    },

    resetMeters() {
      this._lvl = { l: 0, r: 0 };
      if (this._masterMeters) { this._masterMeters.mL.style.height = '0%'; this._masterMeters.mR.style.height = '0%'; }
    }
  };

  MS.mixer = M;
})();