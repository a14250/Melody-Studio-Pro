/* ============================================================================
 * Melody Studio Pro — 右侧检查器（轨道 / 片段 / 工程 三个标签页）
 * 旋钮拖拽 · 颜色标记 · 分组 · 元信息与封面 · 统计
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;

  const INSP = {
    els: {},
    _inited: false,

    init() {
      if (this._inited) return;
      this._inited = true;
      this.els = { root: U.$('#inspector'), tabs: U.$('#insp-tabs'), body: U.$('#insp-body'), head: U.$('#insp-title') };
      if (this.els.tabs) {
        this.els.tabs.addEventListener('click', (e) => {
          const b = e.target.closest('button[data-tab]'); if (!b) return;
          this.setTab(b.dataset.tab);
        });
      }
      MS.bus.on('selection:changed', () => this.refresh());
      MS.bus.on('ui:changed', () => {
        if (this.els.root) this.els.root.classList.toggle('collapsed', !S.ui.inspectorOpen);
      });
      this.syncTabs();
    },

    setTab(tab) {
      S.ui.inspectorTab = tab;
      if (!S.ui.inspectorOpen && MS.app) { S.ui.inspectorOpen = true; MS.app.syncChrome(); }
      this.syncTabs();
      this.refresh();
    },

    syncTabs() {
      if (this.els.tabs) U.$$('button[data-tab]', this.els.tabs).forEach((b) => b.classList.toggle('active', b.dataset.tab === S.ui.inspectorTab));
      if (this.els.root) this.els.root.classList.toggle('collapsed', !S.ui.inspectorOpen);
    },

    refresh() {
      this.init();
      const body = this.els.body; if (!body || !S.project) return;
      if (!S.ui.inspectorOpen) return;
      const st = body.scrollTop;
      body.innerHTML = '';
      const tab = S.ui.inspectorTab;
      if (tab === 'track') this.renderTrack(body);
      else if (tab === 'clip') this.renderClip(body);
      else this.renderProject(body);
      body.scrollTop = st;
    },

    /** 时间轴拖动等高频操作时只更新数值标签，不重建 DOM */
    refreshLive() {
      const body = this.els.body; if (!body) return;
      const p = S.project; if (!p) return;
      const set = (k, v) => { const n = body.querySelector(`[data-live="${k}"]`); if (n) n.textContent = v; };
      const clips = MS.selectedClips(); const mclips = MS.selectedMidiClips();
      if (S.ui.inspectorTab === 'clip' && clips.length === 1 && !mclips.length) {
        const c = clips[0];
        set('start', U.fmtTimeCs(c.start)); set('end', U.fmtTimeCs(c.start + c.duration));
        set('dur', U.fmtTimeCs(c.duration)); set('in', U.fmtTimeCs(c.inPoint || 0));
        set('fadeIn', U.fmtTime(c.fadeIn || 0, true)); set('fadeOut', U.fmtTime(c.fadeOut || 0, true));
        set('gain', (U.gainToDb(c.gain == null ? 1 : c.gain)).toFixed(1) + ' dB');
        const fi = body.querySelector('[data-ctl="fadeIn"]'); if (fi && document.activeElement !== fi) { fi.value = String(c.fadeIn || 0); paintSlider(fi); }
        const fo = body.querySelector('[data-ctl="fadeOut"]'); if (fo && document.activeElement !== fo) { fo.value = String(c.fadeOut || 0); paintSlider(fo); }
      }
      if (S.ui.inspectorTab === 'track') {
        const i = U.$('#it-vol'), pn = U.$('#it-pan');
        const tr = MS.currentTrack();
        if (tr && i) { i._paint && i._paint(tr.volume == null ? 1 : tr.volume); }
        if (tr && pn) { pn._paint && pn._paint(tr.pan || 0); }
      }
    },

    /* ------------------------------ 小组件 ------------------------------ */
    section(title, children, extra) {
      const sec = U.el('div', { class: 'insp-section' });
      const h = U.el('div', { class: 'insp-section-title' }, [U.el('span', { text: title }), extra || null]);
      sec.appendChild(h);
      for (const c of (Array.isArray(children) ? children : [children])) if (c) sec.appendChild(c);
      return sec;
    },

    fieldRow(label, ctrl, hint) {
      return U.el('div', { class: 'field' }, [
        U.el('label', { class: 'field-label', text: label, title: hint || label }),
        ctrl
      ]);
    },

    makeKnob({ id, label, value, min, max, def, fmt, onInput, onChange }) {
      const cell = U.el('div', { class: 'knob-cell' });
      const knob = U.el('div', { class: 'knob', tabindex: '0', role: 'slider', 'aria-label': label, title: `${label}：上下或左右拖动调节（Shift 微调），在旋钮上滚动/双指滑动可微调，双击重置，方向键微调` });
      if (id) knob.id = id;
      const lab = U.el('div', { class: 'knob-label', text: label });
      const valEl = U.el('div', { class: 'knob-val', text: '' });
      let v = value;
      const paint = (nv) => {
        v = U.clamp(nv, min, max);
        const t = (v - min) / (max - min);
        knob.style.setProperty('--ang', (-135 + t * 270).toFixed(1) + 'deg');
        valEl.textContent = fmt(v);
        knob.setAttribute('aria-valuenow', String(U.round(v, 3)));
      };
      paint(value);
      let drag = null, wheelT = null;
      const emit = (nv) => { paint(nv); if (onInput) onInput(v); };
      const commitSoon = () => { clearTimeout(wheelT); wheelT = setTimeout(() => { if (onChange) onChange(v); }, 220); };
      knob.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        try { knob.focus({ preventScroll: true }); } catch { knob.focus(); }
        try { knob.setPointerCapture(e.pointerId); } catch {}
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, v, moved: false };
        knob.classList.add('is-dragging');
        document.body.classList.add('knob-dragging');
        if (MS.audio && MS.audio.resume) MS.audio.resume();
      });
      knob.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!dx && !dy) return;
        if (e.cancelable) e.preventDefault();
        drag.x = e.clientX; drag.y = e.clientY; drag.moved = true;
        const range = max - min;
        // 向上或向右拖动都增大；每像素约占满量程 0.45%，按住 Shift 更细腻
        const speed = e.shiftKey ? 0.0011 : 0.0045;
        drag.v = U.clamp(drag.v + (dx - dy) * range * speed, min, max);
        emit(drag.v);
      });
      const finish = (e) => {
        if (!drag || (e && e.pointerId !== drag.id)) return;
        const moved = drag.moved; drag = null;
        knob.classList.remove('is-dragging');
        document.body.classList.remove('knob-dragging');
        if (e) { try { knob.releasePointerCapture(e.pointerId); } catch {} }
        if (moved && onChange) onChange(v);
      };
      knob.addEventListener('pointerup', finish);
      knob.addEventListener('pointercancel', finish);
      knob.addEventListener('lostpointercapture', () => { if (drag) finish(); });
      knob.addEventListener('dblclick', (e) => { e.preventDefault(); paint(def); if (onInput) onInput(v); if (onChange) onChange(v); });
      knob.addEventListener('wheel', (e) => {
        // 鼠标悬停在旋钮上：滚轮 / 触控板双指滑动直接微调，移开旋钮后滚轮仍用于滚动检查器
        e.preventDefault(); e.stopPropagation();
        const dir = e.deltaY > 0 ? -1 : e.deltaY < 0 ? 1 : 0;
        if (!dir) return;
        const range = max - min;
        const mag = Math.max(1, Math.min(3, Math.abs(e.deltaY) / 50));
        const step = range * (e.shiftKey ? 0.0015 : 0.006) * mag;
        emit(v + dir * step);
        commitSoon();
      }, { passive: false });
      knob.addEventListener('keydown', (e) => {
        const big = (max - min) * (e.shiftKey ? 0.005 : 0.025);
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { emit(v + big); onChange && onChange(v); e.preventDefault(); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { emit(v - big); onChange && onChange(v); e.preventDefault(); }
        else if (e.key === 'Home') { emit(min); onChange && onChange(v); e.preventDefault(); }
        else if (e.key === 'End') { emit(max); onChange && onChange(v); e.preventDefault(); }
        else if (e.key === 'Enter' || e.key === ' ') { emit(def); onChange && onChange(v); e.preventDefault(); }
      });
      cell.append(knob, lab, valEl);
      cell._paint = paint;
      return cell;
    },

    timeInput(value, onChange, { placeholder, title } = {}) {
      const inp = U.el('input', { class: 'input sm num', type: 'text', value: value, placeholder: placeholder || '--:--.--', title: title || 'mm:ss.cc / 秒 / +0.5 相对' });
      const commit = () => {
        const v = MS.lyricEditor.parseTimeInput(inp.value, parseFloat(inp.dataset.base || '0'));
        if (isNaN(v)) { inp.value = inp.dataset.prev || ''; return; }
        onChange(v);
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { inp.blur(); } e.stopPropagation(); });
      inp.addEventListener('focus', () => { inp.dataset.prev = inp.value; inp.dataset.base = inp.dataset.baseVal || '0'; inp.select(); });
      inp.addEventListener('blur', commit);
      return inp;
    },

    /* ------------------------------ 轨道页 ------------------------------ */
    renderTrack(body) {
      const p = S.project;
      const tr = MS.currentTrack();
      if (!tr) { body.appendChild(U.el('div', { class: 'empty-state' }, [U.el('b', { text: '没有音轨' })])); return; }
      const typeLabel = tr.type === 'audio' ? '音频轨' : tr.type === 'midi' ? 'MIDI 轨' : '歌词轨';
      const head = U.el('div', { class: 'insp-section', style: { paddingTop: '2px' } });
      const name = U.el('input', { class: 'input', value: tr.name, maxlength: '40', title: '音轨名称' });
      name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== tr.name && MS.app) { MS.app.checkpoint('重命名音轨'); tr.name = v; MS.app.touch({ headers: true }); } else name.value = tr.name; });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); e.stopPropagation(); });
      head.append(name, U.el('div', { class: 'hint', style: { marginTop: '5px' }, text: `${typeLabel} · ${p.clips.filter((c) => c.trackId === tr.id).length + p.midiClips.filter((c) => c.trackId === tr.id).length} 个片段` }));
      body.appendChild(head);

      if (tr.type !== 'lyrics') {
        // 颜色
        const colors = U.el('div', { class: 'color-row' });
        for (const c of S.TRACK_COLORS) {
          const d = U.el('button', { class: `color-dot${tr.color === c ? ' active' : ''}`, style: { background: c, color: c }, title: c });
          d.addEventListener('click', () => { if (MS.app) MS.app.checkpoint('更改音轨颜色'); tr.color = c; if (MS.app) MS.app.touch({ headers: true }); this.refresh(); });
          colors.appendChild(d);
        }
        body.appendChild(this.section('颜色标记', colors));

        // 音量 / 声像
        const vol = this.makeKnob({
          id: 'it-vol', label: '音量', value: tr.volume == null ? 1 : tr.volume, min: 0, max: 1.5, def: 1,
          fmt: (v) => (v <= 0.001 ? '-∞ dB' : (U.gainToDb(v) >= 0 ? '+' : '') + U.gainToDb(v).toFixed(1) + ' dB'),
          onInput: (v) => { tr.volume = v; MS.audio.applyMix(); MS.mixer && MS.mixer.refreshLive(); },
          onChange: () => { if (MS.app) MS.app.touch(); }
        });
        const pan = this.makeKnob({
          id: 'it-pan', label: '声像', value: tr.pan || 0, min: -1, max: 1, def: 0,
          fmt: (v) => Math.abs(v) < 0.02 ? '居中' : (v < 0 ? '左 ' : '右 ') + Math.round(Math.abs(v) * 100) + '%',
          onInput: (v) => { tr.pan = v; MS.audio.applyMix(); MS.mixer && MS.mixer.refreshLive(); },
          onChange: () => { if (MS.app) MS.app.touch(); }
        });
        body.appendChild(this.section('混音', [U.el('div', { class: 'knob-row' }, [vol, pan])]));

        // 开关
        const mkSwitch = (label, hint, checked, onChange) => {
          const inp = U.el('input', { type: 'checkbox', checked });
          inp.addEventListener('change', () => onChange(inp.checked));
          const row = U.el('div', { class: 'exp-row' }, [
            U.el('div', { class: 'er-label' }, [U.el('b', { text: label }), U.el('span', { text: hint })]),
            U.el('label', { class: 'switch' }, [inp, U.el('span', { class: 'sl' })])
          ]);
          return row;
        };
        body.appendChild(this.section('音轨状态', [
          mkSwitch('静音 (M)', '临时静音这条音轨', !!tr.muted, (v) => MS.app && MS.app.toggleTrackFlag(tr.id, 'muted', v)),
          mkSwitch('独奏 (S)', '只播放独奏的音轨', !!tr.solo, (v) => MS.app && MS.app.toggleTrackFlag(tr.id, 'solo', v)),
          mkSwitch('锁定', '锁定后禁止编辑该轨道上的片段', !!tr.locked, (v) => MS.app && MS.app.toggleTrackFlag(tr.id, 'locked', v)),
          mkSwitch('录音预备', '录音时把麦克风录到这条音频轨', !!tr.armed, (v) => MS.app && MS.app.armTrack(tr.id, v))
        ]));

        if (tr.type === 'midi') {
          const sel = U.el('select', { class: 'select' });
          Object.keys(MS.midi.INSTRUMENTS).forEach((k) => sel.appendChild(U.el('option', { value: k, text: MS.midi.INSTRUMENTS[k].label, selected: (tr.instrument || 'piano') === k })));
          sel.addEventListener('change', () => {
            if (MS.app) MS.app.checkpoint('切换音色');
            tr.instrument = sel.value;
            p.midiClips.filter((c) => c.trackId === tr.id).forEach((c) => { c.instrument = sel.value; });
            if (MS.app) MS.app.touch({ headers: true });
          });
          body.appendChild(this.section('MIDI 音色', [this.fieldRow('乐器', sel)]));
        }

        // 分组
        const chips = U.el('div', { class: 'color-row', style: { gap: '5px' } });
        const groups = p.groups || [];
        groups.forEach((g) => {
          const chip = U.el('button', { class: `group-chip${tr.groupId === g.id ? ' active' : ''}`, text: g.name });
          chip.addEventListener('click', () => { if (MS.app) MS.app.checkpoint('音轨分组'); tr.groupId = tr.groupId === g.id ? null : g.id; if (MS.app) MS.app.touch({ headers: true }); this.refresh(); });
          chips.appendChild(chip);
        });
        const add = U.el('button', { class: 'group-chip', html: MS.icon('plus', 11) + ' 分组' });
        add.addEventListener('click', () => MS.sheets && MS.sheets.newGroupSheet(tr.id));
        chips.appendChild(add);
        body.appendChild(this.section('音轨分组', [chips, U.el('div', { class: 'hint', style: { marginTop: '6px' }, text: '把伴奏、和声等多条音轨编进同一分组，可在混音台里统一静音、统一调音量。' })]));

        // 轨道统计
        let cnt = 0, dur = 0;
        for (const c of p.clips) if (c.trackId === tr.id) { cnt++; dur = Math.max(dur, c.start + c.duration); }
        for (const c of p.midiClips) if (c.trackId === tr.id) { cnt++; dur = Math.max(dur, c.start + c.duration); }
        body.appendChild(this.section('统计', U.el('div', { class: 'stat-grid' }, [
          U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '片段数' }), U.el('div', { class: 'sv', text: String(cnt) })]),
          U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '内容结束' }), U.el('div', { class: 'sv', text: U.fmtTimeCs(dur) })])
        ])));
      } else {
        body.appendChild(this.section('歌词轨', [
          U.el('div', { class: 'hint', text: `共 ${p.lyrics.length} 行歌词。时间轴上的每个歌词块都可以拖动 / 裁切起止时间，双击进入下方歌词编辑器；详细编辑请使用底部「歌词」面板。` }),
          U.el('button', { class: 'btn btn-sm', style: { marginTop: '8px' }, html: MS.icon('lyrics', 14) + ' 打开歌词编辑器', onclick: () => MS.app && MS.app.openBottom('lyrics') })
        ]));
        const s = p.lyricStyle || {};
        body.appendChild(this.section('歌词舞台样式', [
          U.el('div', { class: 'stat-grid' }, [
            U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '字体大小' }), U.el('div', { class: 'sv', text: (s.fontSize || 30) + ' px' })]),
            U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '对齐' }), U.el('div', { class: 'sv', text: { left: '左对齐', center: '居中', right: '右对齐' }[s.align || 'center'] })])
          ]),
          U.el('button', { class: 'btn btn-sm', style: { marginTop: '8px' }, html: MS.icon('palette', 14) + ' 自定义歌词样式', onclick: () => MS.sheets && MS.sheets.lyricStyleSheet() })
        ]));
      }
    },

    /* ------------------------------ 片段页 ------------------------------ */
    renderClip(body) {
      const p = S.project;
      const sel = S.selection;
      const audioClips = MS.selectedClips();
      const midiClips = MS.selectedMidiClips();
      const lyric = sel.kind === 'lyric' ? p.lyrics.find((l) => l.id === sel.lyricId) : null;

      if (lyric) { this.renderLyricInsp(body, lyric); return; }

      if (audioClips.length === 1 && !midiClips.length) { this.renderAudioClip(body, audioClips[0]); return; }
      if (midiClips.length === 1 && !audioClips.length) { this.renderMidiClip(body, midiClips[0]); return; }
      if (audioClips.length + midiClips.length > 1) {
        const total = audioClips.length + midiClips.length;
        body.appendChild(this.section('已选择多个片段', [
          U.el('div', { class: 'hint', text: `共选中 ${total} 个片段。可整体拖动、复制、删除，或在时间轴上拖动边缘统一裁剪时长（保持各自相对位置）。` }),
          U.el('div', { style: { display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' } }, [
            U.el('button', { class: 'btn btn-sm', html: MS.icon('copy', 14) + ' 创建副本', onclick: () => MS.ops.duplicateSelection() }),
            U.el('button', { class: 'btn btn-sm btn-danger', html: MS.icon('trash', 14) + ' 删除', onclick: () => MS.ops.deleteSelection() })
          ])
        ]));
        return;
      }
      // 未选中片段 → 显示轨道摘要 + 提示
      const tr = MS.currentTrack();
      const box = U.el('div', { class: 'empty-state' }, [
        U.el('span', { class: 'es-ic', html: MS.icon('crop', 26) }),
        U.el('b', { text: '未选择片段' }),
        U.el('span', { text: '在时间轴上单击音频片段、MIDI 片段或歌词块，这里会显示它的详细参数与处理操作。' })
      ]);
      body.appendChild(box);
      if (tr) {
        body.appendChild(this.section('当前轨道', [
          U.el('div', { class: 'hint', text: `“${tr.name}” · 点击轨道上的片段查看属性` })
        ]));
      }
    },

    renderAudioClip(body, c) {
      const p = S.project;
      const tr = p.tracks.find((t) => t.id === c.trackId);
      const asset = S.assets.find((a) => a.id === c.assetId);
      const buf = MS.audio.buffers.get(c.assetId);

      // 名称 + 类型
      const name = U.el('input', { class: 'input', value: c.name || (asset && asset.name) || '音频片段', maxlength: '60' });
      name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== c.name && MS.app) { MS.app.checkpoint('重命名片段'); c.name = v; MS.app.touch(); } });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); e.stopPropagation(); });
      body.appendChild(U.el('div', { class: 'insp-section', style: { paddingTop: '2px' } }, [name, U.el('div', { class: 'hint', style: { marginTop: '5px' }, text: `音频片段 · ${tr ? tr.name : ''}${asset ? ' · 源：' + asset.name : ''}` })]));

      const stat = (k, live) => U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: k }), U.el('div', { class: 'sv', dataset: { live }, text: '' })]);
      const grid = U.el('div', { class: 'stat-grid' }, [stat('开始', 'start'), stat('结束', 'end'), stat('时长', 'dur'), stat('源偏移', 'in')]);
      body.appendChild(this.section('位置与时长', grid));

      // 音量增益 / 速率
      const gainKnob = this.makeKnob({
        id: 'ic-gain', label: '片段增益', value: c.gain == null ? 1 : c.gain, min: 0, max: 2, def: 1,
        fmt: (v) => (v <= 0.001 ? '-∞ dB' : (U.gainToDb(v) >= 0 ? '+' : '') + U.gainToDb(v).toFixed(1) + ' dB'),
        onInput: (v) => { c.gain = v; MS.audio.applyMix(); this.scheduleApplyPrev(); },
        onChange: () => { if (MS.app) MS.app.touch(); if (MS.audio.playing) MS.audio.play(); }
      });
      const rateKnob = this.makeKnob({
        id: 'ic-rate', label: '速率', value: c.rate || 1, min: 0.5, max: 2, def: 1,
        fmt: (v) => v.toFixed(2) + '×',
        onInput: (v) => { c.rate = U.round(v, 3); this.scheduleApplyPrev(); },
        onChange: () => { if (MS.app) MS.app.touch(); if (MS.audio.playing) MS.audio.play(); }
      });
      body.appendChild(this.section('片段参数', [U.el('div', { class: 'knob-row' }, [gainKnob, rateKnob]),
        U.el('div', { class: 'hint', style: { marginTop: '8px' }, text: '速率改变音高与时长（磁带变速）。修改后播放中会自动从播放头重新对齐。' })]));

      // 淡入淡出
      const mkFade = (key, label) => {
        const range = U.el('input', { type: 'range', min: '0', max: String(Math.max(0.1, c.duration)), step: '0.01', value: String(c[key] || 0), 'data-ctl': key });
        paintSlider(range);
        const val = U.el('span', { class: 'val', dataset: { live: key }, text: U.fmtTime(c[key] || 0, true) });
        range.addEventListener('input', () => {
          if (!this._fadeCk) { this._fadeCk = true; if (MS.app) MS.app.checkpoint('调整淡入淡出'); }
          let v = parseFloat(range.value);
          const other = key === 'fadeIn' ? (c.fadeOut || 0) : (c.fadeIn || 0);
          v = U.clamp(v, 0, Math.max(0, c.duration - other));
          c[key] = v;
          paintSlider(range);
          val.textContent = U.fmtTime(v, true);
          MS.timeline.draw();
          MS.timeline.draw();
          clearTimeout(this._fadeT); this._fadeT = setTimeout(() => { this._fadeCk = false; if (MS.app) MS.app.touch(); }, 300);
        });
        return U.el('div', { class: 'field' }, [U.el('label', { class: 'field-label' }, [U.el('span', { text: label }), val]), range]);
      };
      body.appendChild(this.section('淡入淡出', [mkFade('fadeIn', '淡入'), mkFade('fadeOut', '淡出')]));

      // 处理操作
      const btnRow = (items) => U.el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' } }, items);
      const mkBtn = (label, icon, fn, cls = '') => U.el('button', { class: `btn btn-sm ${cls}`, html: MS.icon(icon, 14) + ' ' + label, onclick: fn });
      body.appendChild(this.section('片段处理', [
        btnRow([
          mkBtn(c.reverse ? '取消反转' : '反转音频', 'refresh', () => MS.ops.toggleReverse([c.id])),
          mkBtn('归一化 -1dB', 'sliders', () => MS.ops.normalizeClip(c.id)),
          mkBtn('降噪处理…', 'wand', () => MS.sheets && MS.sheets.denoiseSheet(c.id)),
          mkBtn('独立音频…', 'crop', () => MS.sheets && MS.sheets.clipSheet(c))
        ]),
        U.el('div', { class: 'hint', style: { marginTop: '8px' }, text: '双击时间轴上的片段可打开音频剪切 / 选区导出面板（降噪、归一化、裁切为新素材）。' })
      ]));

      // 包络
      const envN = c.envelope ? c.envelope.length : 0;
      body.appendChild(this.section('音量包络', [
        U.el('div', { class: 'hint', text: envN ? `已绘制 ${envN} 个包络点。Alt 拖动片段可复制到新音轨；Alt 单击片段添加包络点，双击或 Alt+点击节点删除。` : '在时间轴上 Alt 单击片段可添加音量包络节点（黄色折线）；Alt 拖动片段则复制到新建音轨。' }),
        U.el('div', { style: { display: 'flex', gap: '6px', marginTop: '8px' } }, [
          U.el('button', { class: 'btn btn-sm', text: envN ? '清除包络' : '初始化包络', onclick: () => { if (MS.app) MS.app.checkpoint('音量包络'); if (c.envelope && c.envelope.length) delete c.envelope; else c.envelope = [{ t: 0, v: 1 }, { t: c.duration, v: 1 }]; MS.app.touch(); this.refresh(); MS.timeline.draw(); } }),
          U.el('button', { class: 'btn btn-sm', text: '重置淡入淡出', onclick: () => { if (MS.app) MS.app.checkpoint('重置淡入淡出'); c.fadeIn = 0; c.fadeOut = 0; MS.app.touch(); this.refresh(); MS.timeline.draw(); } })
        ])
      ]));

      body.appendChild(this.section('通用操作', U.el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, [
        mkBtn('在播放头分割', 'scissors', () => MS.ops.splitSelectionAtPlayhead()),
        mkBtn('创建副本', 'copy', () => MS.ops.duplicateSelection()),
        mkBtn('删除', 'trash', () => MS.ops.deleteSelection(), 'btn-danger')
      ])));

      void buf;
      this._fillClipLive(c);
    },

    scheduleApplyPrev() {
      // 拖动增益/速率旋钮：实时重绘（不重启播放，避免卡顿）
      MS.scheduleFrame('timeline', () => {});
      MS.timeline.draw();
    },

    _fillClipLive(c) {
      const body = this.els.body; if (!body) return;
      const set = (k, v) => { const n = body.querySelector(`[data-live="${k}"]`); if (n) n.textContent = v; };
      set('start', U.fmtTimeCs(c.start)); set('end', U.fmtTimeCs(c.start + c.duration)); set('dur', U.fmtTimeCs(c.duration));
      const buf = MS.audio.buffers.get(c.assetId);
      set('in', U.fmtTimeCs(c.inPoint || 0) + (buf ? ' / ' + U.fmtTimeCs(buf.duration) : ''));
    },

    renderMidiClip(body, c) {
      const p = S.project;
      const tr = p.tracks.find((t) => t.id === c.trackId);
      const name = U.el('input', { class: 'input', value: c.name || 'MIDI 片段', maxlength: '60' });
      name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== c.name) { c.name = v; if (MS.app) MS.app.touch(); } });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); e.stopPropagation(); });
      body.appendChild(U.el('div', { class: 'insp-section', style: { paddingTop: '2px' } }, [name, U.el('div', { class: 'hint', style: { marginTop: '5px' }, text: `MIDI 片段 · ${tr ? tr.name : ''}` })]));

      const sel = U.el('select', { class: 'select' });
      Object.keys(MS.midi.INSTRUMENTS).forEach((k) => sel.appendChild(U.el('option', { value: k, text: MS.midi.INSTRUMENTS[k].label, selected: (c.instrument || (tr && tr.instrument) || 'piano') === k })));
      sel.addEventListener('change', () => {
        if (MS.app) MS.app.checkpoint('切换音色');
        c.instrument = sel.value; if (tr) tr.instrument = sel.value;
        if (MS.app) MS.app.touch({ headers: true });
        MS.piano && MS.piano.syncToolbar && MS.piano.syncToolbar();
      });
      body.appendChild(this.section('MIDI 设置', [this.fieldRow('音色', sel)]));

      const notes = c.notes || [];
      let lo = 127, hi = 0, vel = 0;
      for (const n of notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); vel += n.velocity || 0; }
      const range = notes.length ? `${MS.midi.noteName(lo)} – ${MS.midi.noteName(hi)}` : '—';
      body.appendChild(this.section('统计', U.el('div', { class: 'stat-grid' }, [
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '音符数' }), U.el('div', { class: 'sv', text: String(notes.length) })]),
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '平均力度' }), U.el('div', { class: 'sv', text: notes.length ? String(Math.round(vel / notes.length)) : '—' })]),
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '音域' }), U.el('div', { class: 'sv', text: range })]),
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '时长' }), U.el('div', { class: 'sv', text: U.fmtTimeCs(c.duration) })])
      ])));

      body.appendChild(this.section('操作', U.el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, [
        U.el('button', { class: 'btn btn-sm btn-primary', html: MS.icon('piano', 14) + ' 在钢琴卷帘中编辑', onclick: () => { MS.app.openBottom('piano'); MS.piano && MS.piano.focusClip(c.id); } }),
        U.el('button', { class: 'btn btn-sm', html: MS.icon('copy', 14) + ' 创建副本', onclick: () => MS.ops.duplicateSelection() }),
        U.el('button', { class: 'btn btn-sm btn-danger', html: MS.icon('trash', 14) + ' 删除', onclick: () => MS.ops.deleteSelection() })
      ])));
    },

    renderLyricInsp(body, l) {
      body.appendChild(U.el('div', { class: 'insp-section', style: { paddingTop: '2px' } }, [
        U.el('div', { style: { display: 'flex', alignItems: 'center', gap: '7px' } }, [U.el('span', { style: { color: 'var(--purple)', display: 'inline-flex' }, html: MS.icon('lyrics', 16) }), U.el('b', { style: { fontSize: '13px', fontWeight: '650' }, text: '歌词行' })]),
        U.el('div', { class: 'hint', style: { marginTop: '5px' }, text: `在时间轴上以紫色块显示，可直接拖动整块或拖左右边缘修改开始 / 结束时间。` })
      ]));
      const ta = U.el('textarea', { class: 'textarea', rows: '2', maxlength: '200' });
      ta.value = l.text || '';
      ta.addEventListener('keydown', (e) => e.stopPropagation());
      ta.addEventListener('focus', () => { if (MS.app) MS.app.checkpoint('编辑歌词'); });
      ta.addEventListener('input', () => { l.text = ta.value; MS.app && MS.app.touch(); MS.lyricEditor && MS.lyricEditor.scheduleTouch && MS.lyricEditor.softValidate(); });
      body.appendChild(this.section('歌词', ta));
      const tr = U.el('textarea', { class: 'textarea', rows: '2', maxlength: '200', placeholder: '翻译（可选）' });
      tr.value = l.trans || '';
      tr.addEventListener('keydown', (e) => e.stopPropagation());
      tr.addEventListener('input', () => { l.trans = tr.value; MS.app && MS.app.touch(); });
      body.appendChild(this.section('翻译', tr));
      const si = this.timeInput(l.start == null ? '' : U.fmtTimeCs(l.start), (v) => { if (MS.app) MS.app.checkpoint('修改歌词时间'); l.start = Math.max(0, U.round(v, 3)); MS.app.touch(); MS.lyricEditor && MS.lyricEditor.render(); });
      const ei = this.timeInput(l.end == null ? '' : U.fmtTimeCs(l.end), (v) => { if (MS.app) MS.app.checkpoint('修改歌词时间'); l.end = Math.max(0, U.round(v, 3)); MS.app.touch(); MS.lyricEditor && MS.lyricEditor.render(); });
      body.appendChild(this.section('时间', [U.el('div', { class: 'field-col', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, [this.fieldRow('开始', si), this.fieldRow('结束', ei)])]));
      body.appendChild(this.section('操作', U.el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, [
        U.el('button', { class: 'btn btn-sm', html: MS.icon('lyrics', 14) + ' 在编辑器中定位', onclick: () => { MS.app.openBottom('lyrics'); MS.app.selectLyric(l.id, { reveal: true, silent: true }); } }),
        U.el('button', { class: 'btn btn-sm btn-danger', html: MS.icon('trash', 14) + ' 删除歌词行', onclick: () => { if (MS.app) { MS.app.checkpoint('删除歌词行'); S.project.lyrics = S.project.lyrics.filter((x) => x.id !== l.id); MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); } } })
      ])));
    },

    /* ------------------------------ 工程页 ------------------------------ */
    renderProject(body) {
      const p = S.project;
      const meta = p.meta || (p.meta = {});

      const name = U.el('input', { class: 'input', value: p.name || '未命名工程', maxlength: '60' });
      name.addEventListener('change', () => { const v = name.value.trim(); if (v) { p.name = v; if (MS.app) MS.app.touch(); } });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); e.stopPropagation(); });
      body.appendChild(U.el('div', { class: 'insp-section', style: { paddingTop: '2px' } }, [name, U.el('div', { class: 'hint', style: { marginTop: '5px' }, text: '工程名会作为默认导出文件名和唱片标题' })]));

      // 节拍
      const bpmWrap = U.el('div', { class: 'stepper' });
      const bpmIn = U.el('input', { class: 'input sm num', type: 'number', min: '30', max: '300', step: '1', value: String(p.bpm || 120) });
      const applyBpm = (v) => { v = U.clamp(Math.round(v) || 120, 30, 300); if (v !== p.bpm) { if (MS.app) MS.app.checkpoint('修改 BPM'); p.bpm = v; if (MS.app) MS.app.touch(); } bpmIn.value = String(p.bpm); MS.app && MS.app.updateLCD && MS.app.updateLCD(); };
      bpmIn.addEventListener('change', () => applyBpm(parseInt(bpmIn.value, 10)));
      bpmIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') bpmIn.blur(); e.stopPropagation(); });
      bpmWrap.append(U.el('button', { class: 'icon-btn', html: MS.icon('minus', 12), onclick: () => applyBpm(p.bpm - 1), title: '减 1' }), bpmIn, U.el('button', { class: 'icon-btn', html: MS.icon('plus', 12), onclick: () => applyBpm(p.bpm + 1), title: '加 1' }));
      const tsSel = U.el('select', { class: 'select sm' });
      for (const ts of ['4/4', '3/4', '2/4', '6/8', '5/4', '7/8', '12/8', '9/8']) tsSel.appendChild(U.el('option', { value: ts, text: ts + ' 拍', selected: `${p.timeSignature.num}/${p.timeSignature.den}` === ts }));
      tsSel.addEventListener('change', () => { const [n, d] = tsSel.value.split('/').map(Number); if (MS.app) MS.app.checkpoint('修改拍号'); p.timeSignature = { num: n, den: d }; MS.app.touch(); MS.timeline.draw(); });
      const keySel = U.el('select', { class: 'select sm' });
      for (const k of ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'F', 'Bb', 'Eb', 'Ab', 'Am', 'Em', 'Dm', 'Bm', 'Fm']) keySel.appendChild(U.el('option', { value: k, text: k, selected: p.key === k }));
      keySel.addEventListener('change', () => { if (MS.app) MS.app.checkpoint('修改调性'); p.key = keySel.value; MS.app.touch(); });
      body.appendChild(this.section('速度与节拍', [
        this.fieldRow('速度 BPM', bpmWrap),
        U.el('div', { class: 'field-col', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, [this.fieldRow('拍号', tsSel), this.fieldRow('调性', keySel)])
      ]));

      // 封面
      const cover = U.el('div', { class: 'insp-cover' });
      if (meta.cover) { cover.style.backgroundImage = `url("${meta.cover}")`; }
      else cover.innerHTML = MS.icon('music', 26);
      cover.appendChild(U.el('div', { class: 'cover-overlay' }, [U.el('span', { 'data-act': 'pick', text: '更换封面' }), U.el('span', { 'data-act': 'remove', text: '移除' })]));
      cover.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]');
        if (act && act.dataset.act === 'remove') {
          if (!meta.cover) return;
          if (MS.app) MS.app.checkpoint('移除封面');
          meta.cover = null; MS.app && MS.app.touch(); this.refresh();
          return;
        }
        this.pickCover(meta);
      });
      body.appendChild(this.section('歌曲信息 · 封面', cover));

      const mkField = (label, key, placeholder, type = 'text') => {
        const inp = U.el('input', { class: 'input sm', type, value: meta[key] || '', placeholder: placeholder || '', maxlength: '80' });
        inp.addEventListener('change', () => { const v = inp.value.trim(); if (v !== (meta[key] || '')) { if (MS.app) MS.app.checkpoint('编辑歌曲信息'); meta[key] = v; MS.app.touch(); } });
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); e.stopPropagation(); });
        return this.fieldRow(label, inp);
      };
      body.appendChild(this.section('歌曲元信息', [
        mkField('歌名', 'title', '歌曲标题'),
        mkField('歌手', 'artist', '演唱者 / 艺人'),
        U.el('div', { class: 'field-col', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, [mkField('专辑', 'album', '专辑名'), mkField('年份', 'year', '2026')]),
        U.el('div', { class: 'field-col', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, [mkField('流派', 'genre', '流行 / 民谣…'), mkField('作曲', 'composer', '作曲 / 作词')]),
        (() => {
          const ta = U.el('textarea', { class: 'textarea', rows: '2', maxlength: '400', placeholder: '备注（写入 comment / ©cmt）' });
          ta.value = meta.comment || '';
          ta.addEventListener('keydown', (e) => e.stopPropagation());
          ta.addEventListener('change', () => { if (ta.value !== (meta.comment || '')) { if (MS.app) MS.app.checkpoint('编辑歌曲信息'); meta.comment = ta.value; MS.app.touch(); } });
          return U.el('div', { class: 'field' }, [U.el('label', { class: 'field-label', text: '备注' }), ta]);
        })()
      ]));

      // 统计
      let audioDur = 0;
      for (const c of p.clips) audioDur = Math.max(audioDur, c.start + c.duration);
      let midiDur = 0;
      for (const c of p.midiClips) midiDur = Math.max(midiDur, c.start + c.duration);
      const timedLy = p.lyrics.filter((l) => l.start != null);
      body.appendChild(this.section('工程统计', U.el('div', { class: 'stat-grid' }, [
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '音轨' }), U.el('div', { class: 'sv', text: `${p.tracks.length} 条` })]),
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '片段' }), U.el('div', { class: 'sv', text: `${p.clips.length + p.midiClips.length} 个` })]),
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '歌词' }), U.el('div', { class: 'sv', text: `${p.lyrics.length} 行 / ${timedLy.length} 已定时` })]),
        U.el('div', { class: 'stat-cell' }, [U.el('div', { class: 'sk', text: '内容时长' }), U.el('div', { class: 'sv', text: U.fmtDur(Math.max(audioDur, midiDur)) })])
      ])));

      body.appendChild(this.section('导出与打包', U.el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
        U.el('button', { class: 'btn btn-sm btn-primary', html: MS.icon('export', 14) + ' 导出成品 / 分轨 / 歌词…', onclick: () => MS.sheets && MS.sheets.exportSheet() }),
        U.el('button', { class: 'btn btn-sm', html: MS.icon('folder', 14) + ' 一键打包工程（含全部素材）…', onclick: () => MS.exporter && MS.exporter.packageProject() }),
        U.el('button', { class: 'btn btn-sm', html: MS.icon('refresh', 14) + ' 从源音频重新读取标签与封面', onclick: () => this.reloadTagsFromSource() })
      ])));
    },

    async pickCover(meta) {
      const paths = await window.api.openDialog('image', false);
      if (!paths || !paths.length) return;
      const res = await readImageDataUrl(paths[0]);
      if (!res) { MS.toast('无法读取该图片', 'error'); return; }
      if (MS.app) MS.app.checkpoint('更换封面');
      meta.cover = res;
      MS.app && MS.app.touch();
      this.refresh();
    },

    async reloadTagsFromSource() {
      const p = S.project;
      const a = S.assets.find((x) => x.path);
      if (!a) { MS.toast('工程里没有引用本地源音频文件', 'warn'); return; }
      const r = await window.api.tags.read(a.path);
      if (!r || !r.ok) { MS.toast('读取失败：' + (r && r.error ? r.error : '未知错误'), 'error'); return; }
      if (MS.app) MS.app.checkpoint('读取源音频标签');
      MS.app.applyTagsToMeta(r, p.meta, { path: a.path });
      if (MS.meta) { MS.meta.syncProjectName(p); void MS.meta.enrichProjectOnline({ project: p, timeoutMs: 6000 }).catch(() => {}); }
      MS.app && MS.app.touch();
      this.refresh();
      MS.toast('已从「' + a.name + '」读取标签', 'success');
    }
  };

  /** 读取本地图片为 dataURL，并缩放到 ≤ 720px 的 JPEG（减小工程体积） */
  async function readImageDataUrl(p) {
    try {
      const bytes = await window.api.readFile(p);
      const blob = new Blob([bytes]);
      const url = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob);
      });
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im); im.onerror = () => reject(new Error('decode'));
        im.src = url;
      });
      const max = 720;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const c2 = cv.getContext('2d');
      c2.drawImage(img, 0, 0, w, h);
      // 小图且为 PNG 时保留 PNG（透明封面）
      if (scale === 1 && img.width * img.height <= 420 * 420 && /\.png$/i.test(p)) return url;
      return cv.toDataURL('image/jpeg', 0.86);
    } catch { return null; }
  }

  function paintSlider(input) {
    const min = parseFloat(input.min || '0'), max = parseFloat(input.max || '100'), v = parseFloat(input.value || '0');
    const pct = max > min ? (v - min) / (max - min) * 100 : 0;
    input.style.setProperty('--pct', pct.toFixed(1) + '%');
  }
  INSP.paintSlider = paintSlider;
  MS.inspector = INSP;
})();