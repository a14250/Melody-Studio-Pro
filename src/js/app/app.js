/* ============================================================================
 * Melody Studio Pro — 应用主控（App）
 * 启动引导 · 外壳交互（标题栏 / 走带控制条 / 底部面板 / 状态栏）· 选择与轨道操作
 * 录音 · 语音识别调度 · 主题 · 自检 window.__selftest
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;
  const T = MS.timeline;
  const F = MS.lyricFmt;

  const APP = {
    info: null,
    _inited: false,
    _status: '',
    _statusTimer: null,
    rec: null,
    _selftestShot: false,

    /* ======================================================================
     * 启动
     * ==================================================================== */
    async init() {
      if (this._inited) return;
      this._inited = true;
      try { this.info = await window.api.appInfo(); S.appInfo = this.info; } catch (e) { console.warn('appInfo failed', e); }
      const plat = (this.info && this.info.platform) || 'win32';
      document.body.classList.toggle('is-mac', plat === 'darwin');
      document.body.classList.toggle('is-win', plat === 'win32');
      document.body.classList.toggle('is-linux', plat === 'linux');

      MS.hydrateIcons(document);

      // 主题（先于其它模块，保证 canvas 读到正确颜色）
      this.applyTheme();
      MS.sheets.init();

      // 空工程占位，保证各模块 init 时 S.project 存在
      if (!S.project) S.project = window.__msNormalizeProject(S.blankProject());

      // 引擎与核心模块
      A.onTick = (t) => this.onAudioTick(t);
      MS.timeline.init();
      MS.piano.init();
      MS.mixer.init();
      MS.lyricEditor.init();
      MS.stage.init();
      MS.sidebar.init();
      MS.inspector.init();
      MS.menus.init();
      MS.shortcuts.init();
      MS.projectIO.startAutosave();

      this.bindTitlebar();
      this.bindControlbar();
      this.bindBottomPanel();
      this.bindGlobalEvents();

      // 读取系统深浅色变化
      try {
        const mq = window.matchMedia('(prefers-color-scheme: light)');
        mq.addEventListener('change', () => { if ((S.settings.theme || 'dark') === 'auto') this.applyTheme(); });
      } catch {}

      // 初始工程 & 视图偏好
      S.view.waveformView = S.settings.waveformView || 'wave';
      S.ui.bottomHeight = S.ui.bottomHeight || 292;
      // 底栏高度持久化
      try {
        const savedH = parseInt(localStorage.getItem('mspro.bottomHeight') || '', 10);
        if (savedH >= 140 && savedH <= 640) S.ui.bottomHeight = savedH;
      } catch {}

      this.afterProjectChange();
      this.syncChrome();
      this.updateStatus();
      this.setStatus(this.info ? `Melody Studio Pro ${this.info.version} 已就绪 · 本地离线运行` : '就绪');

      // 接收主进程打开工程请求（命令行 / 文件关联 / 第二实例）
      try {
        window.api.onOpenProject && window.api.onOpenProject((p) => { if (p) MS.projectIO.openProject(p); });
      } catch {}

      // 防止文件被拖到非编辑区时被浏览器直接打开
      window.addEventListener('dragover', (e) => { e.preventDefault(); });
      window.addEventListener('drop', (e) => { e.preventDefault(); });

      if (MS.queueGlassRefresh) MS.queueGlassRefresh();
      window.__appReady = true;
      console.log('[app] ready', this.info && this.info.version);
      void T;
    },

    /* ------------------------------ 音频时钟 ------------------------------ */
    onAudioTick(t) {
      S.view.playhead = t;
      this.updateLCD(t);
      MS.bus.emit('tick', t);
      if (S.recording && this.rec) {
        // 录音电平显示到状态栏（限频）
        const now = performance.now();
        if (now - (this.rec._lastLvUI || 0) > 120) {
          this.rec._lastLvUI = now;
          const lv = this.rec.level || 0;
          const bars = '▁▂▃▄▅▆▇█';
          const ch = bars[Math.min(7, Math.floor(lv * 8))];
          this.setStatus(`● 录音中 ${U.fmtTimeCs(t - this.rec.startTime)} · 输入电平 ${ch}`, true);
        }
      }
    },

    /* ======================================================================
     * 主题
     * ==================================================================== */
    effectiveTheme() {
      const t = S.settings.theme || 'dark';
      if (t === 'auto') return (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
      return t;
    },
    applyTheme() {
      const eff = this.effectiveTheme();
      S.ui.theme = eff;
      document.documentElement.dataset.theme = eff;
      const acc = S.settings.accent || '#0a84ff';
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--accent', acc);
      rootStyle.setProperty('--accent-hover', U.mixHex(acc, '#ffffff', 0.22));
      rootStyle.setProperty('--accent-press', U.mixHex(acc, '#000000', 0.16));
      rootStyle.setProperty('--accent-soft', U.rgba(acc, 0.18));
      // 同步 Liquid Glass 品牌染色（每条 bar 唯一的染色元素都用它）
      rootStyle.setProperty('--lg-tint', acc);
      rootStyle.setProperty('--lg-tint-hover', U.mixHex(acc, '#ffffff', 0.22));
      rootStyle.setProperty('--lg-tint-soft', U.rgba(acc, 0.18));
      // 无障碍：减少透明度 / 减少动态效果（同步到 <html>，CSS 与折射脚本均会读取）
      const rt = !!S.settings.reduceTransparency;
      const rm = !!S.settings.reduceMotion;
      document.documentElement.setAttribute('data-reduce-transparency', rt ? 'true' : 'false');
      document.documentElement.setAttribute('data-reduce-motion', rm ? 'true' : 'false');
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', eff === 'dark' ? '#0e0e12' : '#f2f2f7');
      MS.bus.emit('theme:change', eff);
      if (MS.timeline && MS.timeline.readColors) { MS.timeline.readColors(); MS.timeline.draw(); }
      MS.queueGlassRefresh && MS.queueGlassRefresh();
    },
    setTheme(t) {
      S.settings.theme = t; S.saveSettings(); this.applyTheme(); this.syncChrome();
      this.setStatus('外观：' + ({ dark: '深色', light: '浅色', auto: '跟随系统' }[t] || t));
    },

    /* ======================================================================
     * 全局杂项事件
     * ==================================================================== */
    bindGlobalEvents() {
      // 双击底部面板分隔条：恢复默认高度
      const rz = U.$('#bottom-resizer');
      if (rz) rz.addEventListener('dblclick', () => { S.ui.bottomHeight = 292; this.applyBottomLayout(); try { localStorage.setItem('mspro.bottomHeight', '292'); } catch {} });
      // 其它全局事件：快捷键在 shortcuts.js、拖放在 timeline.js、音频走带在 engine.js
    },

    /* ======================================================================
     * 标题栏
     * ==================================================================== */
    bindTitlebar() {
      const on = (sel, ev, fn) => { const el = U.$(sel); if (el) el.addEventListener(ev, fn); };
      on('#win-close', 'click', () => window.api.win.close());
      on('#win-min', 'click', () => window.api.win.minimize());
      on('#win-max', 'click', async () => { window.api.win.toggleMaximize(); });
      try {
        window.api.win.onMaximizeChange((mx) => {
          const b = U.$('#win-max'); if (b) b.classList.toggle('is-max', !!mx);
        });
        window.api.win.isMaximized && window.api.win.isMaximized().then((mx) => { const b = U.$('#win-max'); if (b) b.classList.toggle('is-max', !!mx); });
      } catch {}
      on('#btn-undo', 'click', () => MS.projectIO.undo());
      on('#btn-redo', 'click', () => MS.projectIO.redo());
      on('#btn-sidebar', 'click', () => this.toggleSidebar());
      on('#btn-inspector', 'click', () => this.toggleInspector());
      on('#btn-stage', 'click', () => MS.stage.toggle());
      on('#btn-export', 'click', () => MS.sheets.exportSheet());
      // 双击标题栏空白：最大化（Windows 习惯）
      const tb = U.$('#titlebar');
      if (tb) tb.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, .menubar, .traffic-lights, .tb-doc')) return;
        window.api.win.toggleMaximize();
      });
    },

    /* ======================================================================
     * 控制条（走带 / LCD / 开关）
     * ==================================================================== */
    bindControlbar() {
      const on = (sel, ev, fn) => { const el = U.$(sel); if (el) el.addEventListener(ev, fn); };
      // 工具
      on('#tool-select', 'click', () => this.setTool('select'));
      on('#tool-cut', 'click', () => MS.ops.splitSelectionAtPlayhead());
      on('#btn-add-track-2', 'click', () => this.addTrack('audio'));
      on('#btn-snap', 'click', () => this.toggleSnap());
      on('#btn-add-track', 'click', (e) => {
        MS.popoverMenu(e.currentTarget, [
          { label: '新建音频轨', kbd: MS.shortcuts.labelFor('addAudioTrack'), icon: 'wave', action: () => this.addTrack('audio') },
          { label: '新建 MIDI 轨', kbd: MS.shortcuts.labelFor('addMidiTrack'), icon: 'piano', action: () => this.addTrack('midi') },
          '-',
          { label: '导入音频文件…', icon: 'import', action: () => this.importAudioDialog() },
          { label: '导入 MIDI 文件…', icon: 'piano', action: () => this.importMidiDialog() },
          '-',
          { label: '新建音轨分组…', icon: 'group', action: () => MS.sheets.newGroupSheet(null) }
        ], { align: 'center' });
      });

      // LCD
      on('#lcd-tempo', 'click', () => this.editTempoSheet());
      on('#lcd-ts', 'click', (e) => MS.popoverMenu(e.currentTarget, ['4/4', '3/4', '2/4', '6/8', '5/4', '7/8', '12/8', '3/8'].map((s) => {
        const [n, d] = s.split('/');
        return { label: s + (s === '4/4' ? '（最常用）' : ''), checked: S.project.timeSignature.num === +n && S.project.timeSignature.den === +d, action: () => this.setTimeSignature(+n, +d) };
      }), { align: 'center' }));
      on('#lcd-key', 'click', (e) => MS.popoverMenu(e.currentTarget, ['C', 'G', 'D', 'A', 'E', 'F', 'B♭', 'E♭', 'A♭', 'Am', 'Em', 'Dm', 'Bm', 'F#m', 'Cm'].map((k) => ({
        label: k, checked: S.project.key === k, action: () => { this.checkpoint('更改调性'); S.project.key = k; this.touch(); }
      })), { align: 'center' }));

      // 走带
      on('#tp-start', 'click', () => { this.checkpoint && null; A.seek(0); T.setPlayhead(0, { reveal: true }); });
      on('#tp-rew', 'click', () => this.jumpMarker(-1));
      on('#tp-fwd', 'click', () => this.jumpMarker(1));
      on('#tp-play', 'click', () => { A.resume().then(() => A.toggle()); });
      on('#tp-stop', 'click', () => A.stop());
      on('#tp-rec', 'click', () => (S.recording ? this.stopRecording() : this.startRecording()));
      on('#btn-cycle', 'click', () => this.toggleCycle());
      on('#btn-metro', 'click', () => { S.settings.metronome = !S.settings.metronome; S.saveSettings(); this.syncMetroUI(); this.setStatus('节拍器：' + (S.settings.metronome ? '开' : '关')); });
      on('#btn-settings', 'click', () => MS.sheets.settingsSheet());

      const vol = U.$('#master-vol');
      if (vol) {
        vol.value = String(S.settings.masterVolume);
        MS.inspector.paintSlider(vol);
        vol.addEventListener('input', () => {
          S.settings.masterVolume = parseFloat(vol.value);
          MS.inspector.paintSlider(vol);
          A.setMasterVolume(S.settings.masterVolume);
        });
        vol.addEventListener('change', () => { S.saveSettings(); });
      }

      // 播放状态
      MS.bus.on('playback:start', () => this.updateTransportUI());
      MS.bus.on('playback:pause', () => this.updateTransportUI());
      MS.bus.on('playback:stop', () => this.updateTransportUI());
      MS.bus.on('playback:end', () => { this.updateTransportUI(); this.setStatus('播放结束'); });
      MS.bus.on('stage:open', () => { const b = U.$('#btn-stage'); b && b.classList.add('on'); });
      MS.bus.on('stage:close', () => { const b = U.$('#btn-stage'); b && b.classList.remove('on'); });
    },

    setTool(tool) {
      S.ui.tool = tool;
      U.$$('#tool-select, #tool-cut').forEach((b) => b.classList.remove('active'));
      const b = U.$('#tool-' + (tool === 'select' ? 'select' : 'cut'));
      if (tool === 'select' && b) b.classList.add('active');
    },

    updateTransportUI() {
      const play = U.$('#tp-play'), rec = U.$('#tp-rec'), stop = U.$('#tp-stop');
      if (play) { play.innerHTML = MS.icon(A.playing ? 'pause' : 'play', 17); play.classList.toggle('playing', !!A.playing); play.title = A.playing ? '暂停 (Space)' : '播放 (Space)'; }
      if (rec) rec.classList.toggle('armed', !!S.recording);
      if (stop) stop.classList.toggle('armed', !!S.recording);
    },

    syncMetroUI() {
      const b = U.$('#btn-metro');
      if (b) { b.classList.toggle('on', !!S.settings.metronome); b.classList.toggle('metro', true); }
      if (!S.recording) A.metronome = !!S.settings.metronome;
    },

    syncSnapUI() {
      const b = U.$('#btn-snap'), lab = U.$('#snap-label');
      if (b) b.classList.toggle('on', !!S.view.snap);
      if (lab) {
        const div = S.view.snapDiv || 4;
        const divLabel = div === 1 ? '整拍' : div === 2 ? '1/8' : div === 4 ? '1/16' : div === 8 ? '1/32' : '1/64';
        lab.textContent = S.view.snap ? `吸附：${S.view.snapUnit === 'beat' ? divLabel + ' 拍' : '秒'}` : '吸附：关';
      }
    },

    toggleSnap() {
      S.view.snap = !S.view.snap;
      S.settings.snapEnabled = S.view.snap;
      S.saveSettings();
      this.syncSnapUI();
      this.setStatus('时间轴吸附：' + (S.view.snap ? '开' : '关'));
    },

    syncMasterVolumeUI() {
      const vol = U.$('#master-vol');
      if (vol) { vol.value = String(S.settings.masterVolume); MS.inspector.paintSlider(vol); }
    },

    /* ------------------------------ LCD ------------------------------ */
    updateLCD(tIn) {
      const p = S.project; if (!p) return;
      const t = tIn != null ? tIn : (A.playing ? A.time() : (S.view.playhead || 0));
      const a = U.$('#lcd-time'), b = U.$('#lcd-bars');
      if (a) a.textContent = U.fmtTime(Math.max(0, t), true);
      if (b) b.textContent = U.fmtBarsBeats(Math.max(0, t), p.bpm, p.timeSignature);
      const bpm = U.$('#lcd-bpm'); if (bpm) bpm.textContent = String(Math.round(p.bpm));
      const ts = U.$('#lcd-ts-val'); if (ts) ts.textContent = `${p.timeSignature.num}/${p.timeSignature.den}`;
      const key = U.$('#lcd-key-v'); if (key) key.textContent = p.key || 'C';
    },

    async editTempoSheet() {
      const p = S.project;
      let bpm = p.bpm;
      const num = U.el('input', { class: 'input num', type: 'number', min: '30', max: '300', step: '1', value: String(Math.round(bpm)), style: { width: '84px', textAlign: 'center', fontSize: '18px', fontWeight: '700', height: '38px' } });
      const range = U.el('input', { type: 'range', min: '40', max: '240', step: '1', value: String(Math.round(bpm)) });
      const taps = [];
      const tapHint = U.el('div', { class: 'hint', text: '连续点击「Tap」四次以上，按点击节奏计算 BPM。' });
      num.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { const btn = sheet.footer.querySelector('.btn-primary'); btn && btn.click(); } });
      const set = (v) => { bpm = U.clamp(Math.round(v || 120), 30, 300); num.value = String(bpm); range.value = String(Math.min(240, Math.max(40, bpm))); MS.inspector.paintSlider(range); };
      num.addEventListener('input', () => { bpm = U.clamp(parseInt(num.value, 10) || 120, 30, 300); range.value = String(Math.min(240, bpm)); MS.inspector.paintSlider(range); });
      range.addEventListener('input', () => set(parseInt(range.value, 10)));
      const body = U.el('div', { class: 'exp-layout' }, [
        U.el('div', { class: 'exp-card', style: { alignItems: 'center', gap: '12px' } }, [
          U.el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [num, U.el('span', { class: 'hint', text: 'BPM' })]),
          range,
          U.el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' } }, [60, 72, 80, 90, 100, 110, 120, 128, 140, 160, 174].map((v) => U.el('button', { class: 'btn btn-sm', text: String(v), onclick: () => set(v) }))),
          U.el('button', { class: 'btn btn-sm btn-primary', text: 'Tap 节奏', onclick: () => {
            const now = performance.now();
            taps.push(now);
            while (taps.length > 6) taps.shift();
            if (taps.length >= 2) {
              const gaps = [];
              for (let i = 1; i < taps.length; i++) gaps.push(taps[i] - taps[i - 1]);
              const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
              if (avg > 180 && avg < 2000) { set(60000 / avg); taps.length = 1; taps[0] = now; }
            }
            tapHint.textContent = `已记录 ${taps.length} 次点击…`;
          } }),
          tapHint
        ])
      ]);
      MS.inspector.paintSlider(range);
      const sheet = MS.sheet({
        title: '工程速度 BPM', icon: 'tempo', className: 'sheet-slim', width: 420, body,
        footer: [{ label: '取消' }, { label: '确定', primary: true, onClick: () => {
          if (bpm !== p.bpm) { this.checkpoint('更改速度'); p.bpm = bpm; this.touch(); }
          return true;
        } }]
      });
      void sheet;
    },

    setTimeSignature(num, den) {
      const p = S.project;
      if (p.timeSignature.num === num && p.timeSignature.den === den) return;
      this.checkpoint('更改拍号');
      p.timeSignature = { num, den };
      this.touch();
      this.setStatus(`拍号已设为 ${num}/${den}`);
    },

    /* ======================================================================
     * 底部面板
     * ==================================================================== */
    bindBottomPanel() {
      const tabs = U.$('#bottom-tabs');
      if (tabs) {
        tabs.addEventListener('click', (e) => {
          const b = e.target.closest('button[data-tab]');
          if (!b) return;
          const tab = b.dataset.tab;
          if (S.ui.bottomOpen && S.ui.bottomTab === tab) { this.toggleBottom(); return; }
          this.openBottom(tab);
        });
      }
      const col = U.$('#btn-bottom-collapse');
      if (col) col.addEventListener('click', () => this.toggleBottom());
      const rz = U.$('#bottom-resizer');
      if (rz) {
        rz.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          const startY = e.clientY, startH = S.ui.bottomHeight || 292;
          document.body.classList.add('resizing-row');
          const mv = (ev) => {
            S.ui.bottomHeight = U.clamp(startH - (ev.clientY - startY), 150, Math.max(200, window.innerHeight - 420));
            this.applyBottomLayout({ silent: true });
          };
          const up = () => {
            document.body.classList.remove('resizing-row');
            window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
            try { localStorage.setItem('mspro.bottomHeight', String(S.ui.bottomHeight)); } catch {}
            MS.bus.emit('ui:changed');
          };
          window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
        });
      }
    },

    openBottom(tab) {
      if (tab) S.ui.bottomTab = tab;
      S.ui.bottomOpen = true;
      this.applyBottomLayout();
      if (S.ui.bottomTab === 'piano') { MS.piano.syncToolbar(); requestAnimationFrame(() => MS.piano.resize()); }
      if (S.ui.bottomTab === 'mixer') MS.mixer.render();
      if (S.ui.bottomTab === 'lyrics') MS.lyricEditor.updateToolbar && MS.lyricEditor.updateToolbar();
    },

    toggleBottom() {
      S.ui.bottomOpen = !S.ui.bottomOpen;
      this.applyBottomLayout();
      MS.bus.emit('ui:changed');
    },

    applyBottomLayout({ silent } = {}) {
      const bp = U.$('#bottom-panel');
      if (!bp) return;
      bp.classList.toggle('collapsed', !S.ui.bottomOpen);
      bp.style.height = S.ui.bottomOpen ? (S.ui.bottomHeight || 292) + 'px' : '34px';
      const tabs = U.$('#bottom-tabs');
      if (tabs) {
        U.$$('button[data-tab]', tabs).forEach((b) => b.classList.toggle('active', b.dataset.tab === S.ui.bottomTab));
        const crumb = tabs.querySelector('.bt-crumb');
        if (crumb) {
          const p = S.project || {};
          if (S.ui.bottomTab === 'lyrics') crumb.innerHTML = `${MS.icon('lyrics', 13)} <span>歌词 · ${(p.lyrics || []).length} 行</span>`;
          else if (S.ui.bottomTab === 'piano') crumb.innerHTML = `${MS.icon('piano', 13)} <span>钢琴卷帘 · ${(p.midiClips || []).length} 个 MIDI 片段</span>`;
          else crumb.innerHTML = `${MS.icon('mixer', 13)} <span>混音台 · ${(p.tracks || []).length} 轨</span>`;
        }
        const col = U.$('#btn-bottom-collapse');
        if (col) col.innerHTML = MS.icon(S.ui.bottomOpen ? 'chevronDown' : 'chevronUp', 15);
      }
      const pages = { lyrics: '#lyric-editor', piano: '#piano-roll', mixer: '#mixer' };
      for (const k of Object.keys(pages)) {
        const el = U.$(pages[k]);
        if (el) el.classList.toggle('hidden', S.ui.bottomTab !== k);
      }
      if (!silent) {
        MS.bus.emit('ui:changed');
        if (S.ui.bottomTab === 'piano' && S.ui.bottomOpen) requestAnimationFrame(() => MS.piano.resize());
        if (S.ui.bottomTab === 'mixer' && S.ui.bottomOpen) MS.mixer.render();
      }
    },

    /* ======================================================================
     * 侧栏 / 检查器
     * ==================================================================== */
    toggleSidebar() {
      S.ui.sidebarOpen = !S.ui.sidebarOpen;
      const sb = U.$('#sidebar'); if (sb) sb.classList.toggle('collapsed', !S.ui.sidebarOpen);
      this.syncChrome();
      MS.bus.emit('ui:changed');
    },
    toggleInspector() {
      S.ui.inspectorOpen = !S.ui.inspectorOpen;
      const ins = U.$('#inspector'); if (ins) ins.classList.toggle('collapsed', !S.ui.inspectorOpen);
      this.syncChrome();
      MS.bus.emit('ui:changed');
    },
    openInspector(tab) {
      if (!S.ui.inspectorOpen) { S.ui.inspectorOpen = true; const ins = U.$('#inspector'); if (ins) ins.classList.remove('collapsed'); MS.bus.emit('ui:changed'); }
      if (tab && MS.inspector) MS.inspector.setTab(tab);
      this.syncChrome();
    },

    setWaveformView(v) {
      S.view.waveformView = v === 'spectrum' ? 'spectrum' : 'wave';
      S.settings.waveformView = S.view.waveformView;
      S.saveSettings();
      T.applyViewButtons && T.applyViewButtons();
      T.draw();
    },
    toggleFollow() {
      S.view.follow = !S.view.follow;
      S.settings.followPlayhead = S.view.follow;
      S.saveSettings();
      T.syncFollow && T.syncFollow();
      this.setStatus('播放头跟随：' + (S.view.follow ? '开' : '关'));
    },

    /* ======================================================================
     * 全量刷新 / 外壳同步
     * ==================================================================== */
    afterProjectChange() {
      MS.projectIO.afterProjectChange ? MS.projectIO.afterProjectChange() : null;
    },

    syncChrome() {
      const p = S.project; if (!p) return;
      const name = p.meta.title || p.name || '未命名工程';
      const nm = U.$('#tb-name'); if (nm) nm.textContent = name;
      const doc = U.$('#tb-doc'); if (doc) doc.classList.toggle('dirty', !!S.dirty);
      const pt = U.$('#tb-path');
      if (pt) pt.textContent = S.projectPath ? window.api.pathAPI.basename(S.projectPath) : (p.lyrics.length || p.clips.length || p.midiClips.length ? '未保存' : '');
      document.title = `${S.dirty ? '● ' : ''}${name} — Melody Studio Pro`;
      const bs = U.$('#btn-sidebar'); if (bs) bs.classList.toggle('on', !!S.ui.sidebarOpen);
      const bi = U.$('#btn-inspector'); if (bi) bi.classList.toggle('on', !!S.ui.inspectorOpen);
      const bst = U.$('#btn-stage'); if (bst) bst.classList.toggle('on', !!S.ui.stageOpen);
      MS.projectIO.refreshUndoUI();
      this.syncSnapUI();
      this.syncMetroUI();
      this.syncMasterVolumeUI();
      this.syncTrackDependentUI();
      this.updateLCD();
      this.updateTransportUI();
      this.applyBottomLayout({ silent: true });
      MS.sidebar.syncTabs && MS.sidebar.syncTabs();
      MS.bus.emit('ui:changed');
    },

    syncTrackDependentUI() {
      const p = S.project; if (!p) return;
      const bc = U.$('#btn-cycle'); if (bc) bc.classList.toggle('on', !!(p.loop && p.loop.enabled));
      const nb = U.$('#btn-add-track'); if (nb) nb.disabled = false;
    },

    markDirty() {
      S.dirty = true;
      this.refreshDirtyUI();
    },
    refreshDirtyUI() {
      const doc = U.$('#tb-doc'); if (doc) doc.classList.toggle('dirty', !!S.dirty);
      const name = S.project ? (S.project.meta.title || S.project.name || '未命名工程') : '';
      document.title = `${S.dirty ? '● ' : ''}${name} — Melody Studio Pro`;
      const pt = U.$('#tb-path');
      if (pt && S.project) pt.textContent = S.projectPath ? window.api.pathAPI.basename(S.projectPath) : (S.project.lyrics.length || S.project.clips.length || S.project.midiClips.length ? '未保存' : '');
    },

    /** 任何工程数据变化后调用（由各模块在修改后调用） */
    touch(opts = {}) {
      S.dirty = true;
      this.refreshDirtyUI();
      if (opts.headers) { T.buildTrackHeaders(); }
      T.updateHeaderStates && T.updateHeaderStates();
      T.draw();
      MS.inspector.refreshLive && MS.inspector.refreshLive();
      MS.lyricEditor.updateToolbar && MS.lyricEditor.updateToolbar();
      // 同步底部面板计数（歌词 N 行等），避免删除/清空歌词后 crumb 仍显示旧行数
      if (typeof this.applyBottomLayout === 'function') this.applyBottomLayout({ silent: true });
      MS.bus.emit('project:changed');
      MS.scheduleFrame('statusbar', () => this.updateStatus());
    },

    checkpoint(label) { MS.projectIO.checkpoint(label); },
    checkpointDone() {},

    /* ======================================================================
     * 选择
     * ==================================================================== */
    selectTrack(id, { silent } = {}) {
      if (!S.project.tracks.some((t) => t.id === id)) return;
      S.selection.trackId = id;
      if (!silent) {
        S.selection.kind = 'track'; S.selection.ids = []; S.selection.lyricId = null;
        if (S.ui.inspectorTab === 'clip' && S.ui.inspectorOpen) { S.ui.inspectorTab = 'track'; MS.inspector.syncTabs(); }
      }
      MS.bus.emit('selection:changed');
      T.updateHeaderStates();
      T.draw();
      MS.inspector.refresh();
    },

    setSelection(kind, ids, trackId) {
      S.selection = { kind, ids: (ids || []).slice(), trackId: trackId || S.selection.trackId, lyricId: kind === 'lyric' ? (ids && ids[0]) || null : null };
      // 选中音频 / MIDI 片段时，检查器自动切到“片段”页（类似 Logic 的上下文检查器）
      if ((kind === 'clip' || kind === 'midi') && (ids || []).length && S.ui.inspectorTab === 'track' && S.ui.inspectorOpen) { S.ui.inspectorTab = 'clip'; MS.inspector.syncTabs(); }
      MS.bus.emit('selection:changed');
      T.updateHeaderStates();
      T.draw();
      MS.inspector.refresh();
      if (kind === 'midi' && S.ui.bottomOpen && S.ui.bottomTab === 'piano') MS.piano.followSelection();
    },

    clearSelection() {
      S.selection = { kind: null, ids: [], trackId: S.selection.trackId, lyricId: null };
      MS.bus.emit('selection:changed');
      T.updateHeaderStates();
      T.draw();
      MS.inspector.refresh();
    },

    selectLyric(id, { reveal, silent } = {}) {
      const p = S.project;
      const l = p.lyrics.find((x) => x.id === id);
      if (!l) return;
      const ltr = p.tracks.find((t) => t.type === 'lyrics');
      S.selection = { kind: 'lyric', ids: [id], trackId: ltr ? ltr.id : S.selection.trackId, lyricId: id };
      MS.bus.emit('selection:changed');
      T.updateHeaderStates();
      T.draw();
      if (!silent) MS.inspector.refresh();
      // 轻量高亮行（不做整表重绘，避免打断输入焦点）
      const rows = U.$$('#lyric-rows .ly-row');
      rows.forEach((r) => r.classList.toggle('selected', r.dataset.id === id));
      if (reveal) {
        if (l.start != null) T.setPlayhead(l.start, { reveal: true, noSnap: true });
        if (MS.lyricEditor.revealLine) MS.lyricEditor.revealLine(id);
      }
    },

    selectAllClips() {
      const p = S.project, tr = MS.currentTrack();
      if (!tr) return;
      if (tr.type === 'audio') {
        const ids = p.clips.filter((c) => c.trackId === tr.id).map((c) => c.id);
        if (ids.length) this.setSelection('clip', ids, tr.id);
      } else if (tr.type === 'midi') {
        const ids = p.midiClips.filter((c) => c.trackId === tr.id).map((c) => c.id);
        if (ids.length) this.setSelection('midi', ids, tr.id);
      } else if (tr.type === 'lyrics') {
        const ids = p.lyrics.map((l) => l.id);
        if (ids.length) { S.selection = { kind: 'lyric', ids, trackId: tr.id, lyricId: ids[0] }; MS.bus.emit('selection:changed'); MS.lyricEditor.render(); }
      }
    },

    /* ======================================================================
     * 轨道
     * ==================================================================== */
    addTrack(type = 'audio', { silent = false, name = null, afterId = null } = {}) {
      const p = S.project; if (!p) return null;
      if (type === 'lyrics') { MS.toast('每个工程只有一条歌词轨', 'info'); return p.tracks.find((t) => t.type === 'lyrics') || null; }
      if (type !== 'midi') type = 'audio';
      if (!silent) this.checkpoint('新建音轨');
      const idx = p.tracks.filter((t) => t.type === type).length;
      const tr = S.newTrack(type, idx, name || undefined);
      // 歌词轨固定在顶部；新音频轨默认插在最前（歌词轨之后），指定 afterId 时插在该轨之后
      const afterIdx = afterId ? p.tracks.findIndex((t) => t.id === afterId) : -1;
      if (afterIdx >= 0) {
        p.tracks.splice(afterIdx + 1, 0, tr);
      } else if (type === 'audio') {
        const li = p.tracks.findIndex((t) => t.type === 'lyrics');
        p.tracks.splice(li >= 0 ? li + 1 : 0, 0, tr);
      } else p.tracks.push(tr);
      S.selection.trackId = tr.id;
      if (!silent) { S.selection.kind = 'track'; S.selection.ids = []; S.selection.lyricId = null; MS.bus.emit('selection:changed'); }
      this.touch({ headers: true });
      T.clampScroll && T.clampScroll();
      if (!silent) { MS.inspector.refresh(); this.setStatus(`已新建${type === 'midi' ? ' MIDI ' : '音频'}轨：${tr.name}`); MS.toast(`已新建：${tr.name}`, 'success', 1500); }
      return tr;
    },

    async removeTrack(id) {
      const p = S.project;
      const tr = p.tracks.find((t) => t.id === id);
      if (!tr) return;
      if (tr.type === 'lyrics') { MS.toast('歌词轨不能删除（它是歌词编辑器的载体）', 'warn', 2200); return; }
      const nClips = p.clips.filter((c) => c.trackId === id).length + p.midiClips.filter((c) => c.trackId === id).length;
      if (nClips) {
        const ok = await MS.confirm('删除音轨？', `「${tr.name}」上有 ${nClips} 个片段，删除音轨会一并删除这些片段（可撤销）。`, { danger: true, okText: '删除音轨与片段' });
        if (!ok) return;
      }
      this.checkpoint('删除音轨');
      p.clips = p.clips.filter((c) => c.trackId !== id);
      p.midiClips = p.midiClips.filter((c) => c.trackId !== id);
      p.tracks = p.tracks.filter((t) => t.id !== id);
      if (S.selection.trackId === id) S.selection.trackId = (p.tracks[0] || {}).id || null;
      if (S.selection.kind !== 'lyric') { S.selection.kind = null; S.selection.ids = []; }
      this.touch({ headers: true });
      MS.bus.emit('selection:changed');
      MS.inspector.refresh();
      this.setStatus(`已删除音轨：${tr.name}`);
    },

    duplicateTrack(id) {
      const p = S.project;
      const idx = p.tracks.findIndex((t) => t.id === id);
      if (idx < 0) return;
      const tr = p.tracks[idx];
      if (tr.type === 'lyrics') { MS.toast('歌词轨不支持复制', 'info'); return; }
      this.checkpoint('复制音轨');
      const copy = JSON.parse(JSON.stringify(tr));
      copy.id = U.uid('tr'); copy.name = tr.name + ' 副本'; copy.solo = false; copy.armed = false;
      p.tracks.splice(idx + 1, 0, copy);
      for (const c of p.clips.filter((c) => c.trackId === id)) { const n = JSON.parse(JSON.stringify(c)); n.id = U.uid('cl'); n.trackId = copy.id; p.clips.push(n); }
      for (const c of p.midiClips.filter((c) => c.trackId === id)) { const n = JSON.parse(JSON.stringify(c)); n.id = U.uid('mc'); n.trackId = copy.id; p.midiClips.push(n); }
      S.selection.trackId = copy.id;
      this.touch({ headers: true });
      MS.inspector.refresh();
      MS.toast(`已复制音轨：${copy.name}`, 'success', 1600);
    },

    moveTrack(id, dir) {
      const p = S.project;
      const i = p.tracks.findIndex((t) => t.id === id);
      if (i < 0) return;
      const tr = p.tracks[i];
      if (tr.type === 'lyrics') { MS.toast('歌词轨固定在顶部', 'info'); return; }
      const minIdx = p.tracks[0] && p.tracks[0].type === 'lyrics' ? 1 : 0;
      const j = i + dir;
      if (j < minIdx || j >= p.tracks.length) return;
      if (p.tracks[j].type === 'lyrics') return;
      this.checkpoint('移动音轨');
      [p.tracks[i], p.tracks[j]] = [p.tracks[j], p.tracks[i]];
      this.touch({ headers: true });
    },

    toggleTrackFlag(id, flag, forcedValue) {
      const p = S.project;
      const tr = p.tracks.find((t) => t.id === id);
      if (!tr || !['muted', 'solo', 'locked'].includes(flag)) return;
      tr[flag] = forcedValue !== undefined ? !!forcedValue : !tr[flag];
      A.applyMix && A.applyMix();
      if (tr.locked && flag === 'locked' && tr.locked && tr.armed) tr.armed = false;
      this.touch();
      MS.inspector.refreshLive && MS.inspector.refreshLive();
      const names = { muted: '静音', solo: '独奏', locked: '锁定' };
      this.setStatus(`${tr.name}：${names[flag]} ${tr[flag] ? '开' : '关'}`);
    },

    armTrack(id, forced) {
      const p = S.project;
      const tr = p.tracks.find((t) => t.id === id);
      if (!tr) return;
      if (tr.type !== 'audio') { MS.toast('只有音频轨可以进行录音预备', 'warn', 2000); return; }
      const next = forced !== undefined ? !!forced : !tr.armed;
      if (next) p.tracks.forEach((t) => { t.armed = false; });
      tr.armed = next;
      this.touch();
      MS.inspector.refreshLive && MS.inspector.refreshLive();
      this.setStatus(`${tr.name}：录音预备 ${tr.armed ? '开' : '关'}`);
    },

    /* ======================================================================
     * 标记 / 循环
     * ==================================================================== */
    addMarker(time) {
      const p = S.project;
      const t = Math.max(0, time != null ? time : (A.playing ? A.time() : S.view.playhead));
      this.checkpoint('添加标记');
      const mk = { id: U.uid('mk'), name: `标记 ${p.markers.length + 1}`, time: U.round(t, 3), color: '#ff9f0a' };
      p.markers.push(mk);
      p.markers.sort((a, b) => a.time - b.time);
      this.touch();
      MS.sidebar.render();
      this.setStatus(`已在 ${U.fmtTimeCs(t)} 添加标记（Alt+点击标尺旗可删除）`);
    },

    removeMarker(id) {
      const p = S.project;
      const mk = p.markers.find((m) => m.id === id);
      if (!mk) return;
      this.checkpoint('删除标记');
      p.markers = p.markers.filter((m) => m.id !== id);
      this.touch();
      MS.sidebar.render();
      this.setStatus(`已删除标记：${mk.name}`);
    },

    renameMarker(id) {
      const p = S.project;
      const mk = p.markers.find((m) => m.id === id);
      if (!mk) return;
      const inp = U.el('input', { class: 'input', value: mk.name, maxlength: '30' });
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const b = sheet.footer.querySelector('.btn-primary'); b && b.click(); } });
      const sheet = MS.sheet({ title: '重命名标记', icon: 'marker', className: 'sheet-slim', width: 380, body: U.el('div', { class: 'exp-layout' }, [inp]), footer: [{ label: '取消' }, { label: '确定', primary: true, onClick: () => {
        const v = inp.value.trim();
        if (v && v !== mk.name) { this.checkpoint('重命名标记'); mk.name = v; this.touch(); MS.sidebar.render(); }
        return true;
      } }] });
      setTimeout(() => { inp.focus(); inp.select(); }, 60);
      void sheet;
    },

    markerContextMenu(marker, x, y) {
      if (!marker) return;
      MS.contextMenu([
        { label: '从此标记播放', icon: 'play', action: () => { A.resume().then(() => { T.setPlayhead(marker.time, { reveal: true, noSnap: true }); A.play(marker.time); }); } },
        { label: '设为循环选区起点', icon: 'loop', action: () => { this.checkpoint('设置循环'); const p = S.project; p.loop.start = marker.time; if (!(p.loop.end > p.loop.start)) p.loop.end = marker.time + 8; p.loop.enabled = true; this.touch(); this.syncTrackDependentUI(); } },
        { label: '重命名…', icon: 'pencil', action: () => this.renameMarker(marker.id) },
        '-',
        { label: '删除标记', icon: 'trash', danger: true, action: () => this.removeMarker(marker.id) }
      ], x, y);
    },

    jumpMarker(dir) {
      const p = S.project;
      const t = A.playing ? A.time() : S.view.playhead;
      const ms = p.markers.slice().sort((a, b) => a.time - b.time);
      let target = null;
      if (dir < 0) {
        for (let i = ms.length - 1; i >= 0; i--) if (ms[i].time < t - 0.06) { target = ms[i]; break; }
        if (!target) target = { time: 0, name: '开头' };
      } else {
        for (const m of ms) if (m.time > t + 0.06) { target = m; break; }
      }
      if (!target) { this.setStatus('后面没有更多标记'); return; }
      A.seek(target.time);
      T.setPlayhead(target.time, { reveal: true, noSnap: true });
      this.setStatus(`→ ${target.name || '标记'} · ${U.fmtTimeCs(target.time)}`);
    },

    toggleCycle(force) {
      const p = S.project;
      const L = p.loop || (p.loop = { enabled: false, start: 0, end: 0 });
      if (force === false) L.enabled = false;
      else if (force === true) L.enabled = true;
      else L.enabled = !L.enabled;
      if (L.enabled && !(L.end > L.start + 0.05)) {
        // 无选区：用当前选中片段范围，否则 0 → 8 秒
        const rg = MS.ops.selectionRange();
        if (rg && rg.source === 'clips') { L.start = U.round(rg.from, 3); L.end = U.round(rg.to, 3); }
        else { L.start = 0; L.end = Math.min(Math.max(4, A.contentEnd ? A.contentEnd() : 8), 30); }
      }
      this.touch();
      this.syncTrackDependentUI();
      this.setStatus(L.enabled ? `循环选区：${U.fmtTimeCs(L.start)} → ${U.fmtTimeCs(L.end)}` : '循环已关闭');
    },

    /* ======================================================================
     * 导入
     * ==================================================================== */
    async importFiles(files, opts = {}) {
      const paths = [];
      for (const f of files || []) {
        try { const p = window.api.getPathForFile(f); if (p) paths.push(p); } catch {}
      }
      if (!paths.length) return 0;
      return MS.ops.importPaths(paths, opts);
    },
    async importAudioDialog(opts = {}) { return MS.ops.importAudioDialog(opts); },
    async importMidiDialog() { return MS.ops.importMidiDialog(); },
    async importLyricDialog() { return MS.ops.importLyricDialog(); },

    /* ======================================================================
     * 录音
     * ==================================================================== */
    async startRecording() {
      if (S.recording) return;
      const p = S.project;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { MS.toast('当前环境不支持麦克风录音', 'error'); return; }
      let tr = p.tracks.find((t) => t.armed && t.type === 'audio' && !t.locked);
      if (!tr) { const cur = MS.currentTrack(); if (cur && cur.type === 'audio' && !cur.locked) tr = cur; }
      if (!tr) tr = p.tracks.find((t) => t.type === 'audio' && !t.locked);
      if (!tr) tr = this.addTrack('audio', { silent: true, name: '录音轨' });
      try {
        await A.resume();
        const startTime = S.view.playhead || 0;
        const rec = await A.startRecording({ onLevel: (v) => { if (this.rec) this.rec.level = v; } });
        this.rec = { rec, trackId: tr.id, startTime, level: 0, t0: performance.now() };
        S.recording = true;
        this.checkpoint('录音');
        // 播放工程并强制节拍器
        if (A.playing) A.pause();
        A.play(startTime);
        A.metronome = true;
        this.updateTransportUI();
        this.setStatus('● 录音中… 再次点击录音按钮或按 R 停止');
        MS.toast('开始录音：对着麦克风演唱 / 演奏，按 R 或点击录音键停止', 'info', 2600);
      } catch (e) {
        console.error(e);
        const msg = /denied|NotAllowed/i.test(String(e && e.name || e)) ? '麦克风权限被拒绝：请在系统设置中允许本应用使用麦克风' : (e && e.message ? e.message : String(e));
        MS.toast('无法开始录音：' + msg, 'error', 4200);
      }
    },

    async stopRecording() {
      if (!S.recording || !this.rec) return;
      S.recording = false;
      const sess = this.rec; this.rec = null;
      let result = null, err = null;
      try { result = await A.stopRecording(); } catch (e) { err = e; }
      A.stop();
      this.updateTransportUI();
      if (err) { MS.toast('录音失败：' + (err.message || err), 'error', 3600); return; }
      try {
        const p = S.project;
        const tr = p.tracks.find((t) => t.id === sess.trackId) || p.tracks.find((t) => t.type === 'audio' && !t.locked);
        if (!tr) throw new Error('找不到目标音轨');
        const ud = (this.info && this.info.userData) || '';
        const name = '录音 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
        let path = null;
        if (ud) {
          const dir = window.api.pathAPI.join(ud, 'recordings');
          await window.api.mkdir(dir);
          path = window.api.pathAPI.join(dir, `rec_${Date.now()}.wav`);
          const w = await window.api.audio.writeWav(path, result.wav);
          if (!w || !w.ok) path = null;
        }
        const asset = { id: U.uid('as'), name, path, ext: 'wav', duration: result.duration, sampleRate: result.sampleRate, channels: result.channels || 1, size: (result.wav && (result.wav.byteLength || result.wav.length)) || 0, generated: true };
        S.assets.push(asset);
        A.buffers.set(asset.id, result.buffer);
        A.reversedBuffers.delete(asset.id);
        const clip = { id: U.uid('cl'), trackId: tr.id, assetId: asset.id, name, start: U.round(sess.startTime, 3), duration: U.round(result.duration, 3), inPoint: 0, rate: 1, gain: 1, fadeIn: 0.01, fadeOut: 0.02, reverse: false, envelope: null };
        p.clips.push(clip);
        this.setSelection('clip', [clip.id], tr.id);
        this.touch({ headers: true });
        MS.bus.emit('assets:changed');
        MS.toast(`录音完成：${result.duration.toFixed(1)} 秒 → ${tr.name}`, 'success', 2600);
        this.setStatus(`录音已保存到音轨「${tr.name}」`);
      } catch (e) {
        console.error(e);
        MS.toast('保存录音失败：' + (e && e.message ? e.message : e), 'error', 4200);
      }
    },

    /* ======================================================================
     * 语音识别调度
     * ==================================================================== */
    startASRDlg() {
      const cfg = S.settings.asr || {};
      if (cfg.modelPath) { MS.sheets.asrSheet(); return; }
      // 安装包自带内置 whisper 模型（ggml-base.bin）时直接可用，无需手动配置
      window.api.asr.models().then((m) => {
        const hasBuiltin = !!(m && m.list && m.list.some((x) => x.builtin));
        if (hasBuiltin) MS.sheets.asrSheet();
        else {
          MS.toast('还没有配置语音识别模型，请先在设置中下载或导入一个 ggml 模型（Tiny 仅 75MB）', 'info', 3600);
          MS.sheets.settingsSheet('asr');
        }
      }).catch(() => MS.sheets.asrSheet());
    },

    async runASR(asset, { language, prompt, modelPath, exePath } = {}) {
      if (S.asr.running) return { ok: false, error: '已有识别任务在进行中' };
      const cfg = S.settings.asr || {};
      let tmpWav = null;
      try {
        S.asr.running = true; S.asr.percent = 0; S.asr.message = '正在准备音频…';
        MS.bus.emit('asr:progress', { percent: 2, message: '正在准备音频（转 16kHz 单声道 WAV）…' });
        const buf = A.buffers.get(asset.id) || await A.loadAsset(asset);
        const wav = MS.wav.toAsrWav(buf);
        const tf = await window.api.audio.tempFile(wav, 'wav');
        if (!tf || !tf.ok) throw new Error('无法创建临时 WAV 文件');
        tmpWav = tf.path;
        MS.bus.emit('asr:progress', { percent: 5, message: '正在启动 whisper.cpp 本地识别…' });
        const r = await window.api.asr.run({
          wavPath: tmpWav,
          modelPath: modelPath != null ? modelPath : cfg.modelPath,
          exePath: exePath != null ? exePath : (cfg.exePath || undefined),
          language: language || cfg.language || 'zh', threads: cfg.threads || 0, prompt: prompt != null ? prompt : (cfg.prompt || '')
        });
        if (!r || !r.ok) throw new Error((r && r.error) || 'whisper.cpp 识别失败');
        S.asr.percent = 100; S.asr.message = '';
        return { ok: true, lines: r.lines || [] };
      } catch (e) {
        console.error('[ASR]', e);
        return { ok: false, error: (e && e.message) || String(e) };
      } finally {
        S.asr.running = false;
        MS.bus.emit('asr:progress', { percent: 100, message: '' });
        if (tmpWav) { try { await window.api.deleteFile(tmpWav); } catch {} }
      }
    },

    /* ======================================================================
     * 标签 → 元信息
     * ==================================================================== */
    applyTagsToMeta(r, meta, opts) {
      MS.projectIO.applyTagsToMeta(r, meta, opts);
      this.touch();
      MS.inspector.refresh();
    },

    log(label, a, b) { try { console.info('[MS]', label, a || '', b || ''); } catch {} },

    /* ======================================================================
     * 状态栏
     * ==================================================================== */
    setStatus(msg, sticky) {
      this._status = msg;
      const el = U.$('#sb-left');
      if (el) el.innerHTML = `<span class="sb-dot${S.recording ? ' warn' : ''}"></span><span>${U.escapeHtml(msg)}</span>`;
      if (this._statusTimer) clearTimeout(this._statusTimer);
      if (!sticky) this._statusTimer = setTimeout(() => { this._status = ''; this.updateStatus(); }, 5000);
    },

    updateStatus() {
      const p = S.project; if (!p) return;
      const left = U.$('#sb-left');
      if (left && !this._status) {
        left.innerHTML = `<span class="sb-dot"></span><span>就绪 · 本地离线运行 · 拖入音频文件到时间轴即可开始创作</span>`;
      }
      const nClips = p.clips.length + p.midiClips.length;
      const right = U.$('#sb-right');
      if (right) {
        const lastSaved = S.lastSavedAt ? new Date(S.lastSavedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '';
        const ff = MS.exporter._ff && MS.exporter._ff.exists ? 'FFmpeg ✓' : '';
        right.innerHTML = `
          <span class="sb-item" title="工程速度与拍号">${U.escapeHtml(String(Math.round(p.bpm)))} BPM · ${p.timeSignature.num}/${p.timeSignature.den} · ${U.escapeHtml(p.key || 'C')}</span>
          <span class="sb-item" title="音轨 / 片段">${p.tracks.length} 轨 · ${nClips} 片段</span>
          <span class="sb-item" title="歌词行数">歌词 ${p.lyrics.length} 行</span>
          <span class="sb-item" title="时间轴缩放">${Math.round(S.view.pxPerSec)} px/s</span>
          ${ff ? `<span class="sb-item">${ff}</span>` : ''}
          <span class="sb-item" title="保存状态"><span class="sb-dot${S.dirty ? ' warn' : ''}"></span>${S.dirty ? '未保存' : '已保存'}${lastSaved ? ' · ' + lastSaved : ''}</span>`;
      }
    },

    /* ======================================================================
     * 自检（--selftest）
     * ==================================================================== */
    async __selftest() {
      const R = { ok: true, version: this.info && this.info.version, when: new Date().toISOString(), checks: [], stats: {}, errors: [] };
      const ck = (name, cond, detail) => { R.checks.push({ name, ok: !!cond, detail: detail === undefined ? '' : detail }); if (!cond) R.ok = false; };
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      window.addEventListener('error', (e) => R.errors.push(String(e.message)));
      const p = S.project;
      const canvasNonBlank = (cv) => {
        try {
          const c = cv.getContext('2d'); const w = cv.width, h = cv.height;
          if (!w || !h) return false;
          const d = c.getImageData(0, 0, Math.min(w, 600), Math.min(h, 400)).data;
          let distinct = new Set();
          for (let i = 0; i < d.length; i += 4 * 97) distinct.add((d[i] >> 3) + ',' + (d[i + 1] >> 3) + ',' + (d[i + 2] >> 3));
          return distinct.size >= 3;
        } catch (e) { return false; }
      };
      await wait(250);

      ck('app-ready', !!window.__appReady);
      ck('ipc-bridge', !!(window.api && window.api.appInfo && window.api.tags && window.api.lyric));
      ck('project-loaded', !!p && Array.isArray(p.tracks), p && p.name);
      ck('dom-titlebar', !!U.$('#titlebar') && U.$$('#menubar .menubar-item').length === 7, 'menus=' + U.$$('#menubar .menubar-item').length);
      ck('dom-controlbar', !!U.$('#lcd-time') && !!U.$('#tp-play') && !!U.$('#master-vol'));
      ck('dom-workspace', !!U.$('#sidebar') && !!U.$('#center') && !!U.$('#inspector'));
      ck('dom-bottom', !!U.$('#bottom-tabs') && !!U.$('#lyric-editor') && !!U.$('#piano-roll') && !!U.$('#mixer'));
      ck('css-theme', ['dark', 'light'].includes(document.documentElement.dataset.theme), document.documentElement.dataset.theme);
      ck('css-tokens', getComputedStyle(document.documentElement).getPropertyValue('--titlebar-h').trim() === '46px');
      ck('fonts-apple', /SF Pro|PingFang/.test(getComputedStyle(document.body).fontFamily), getComputedStyle(document.body).fontFamily.slice(0, 60));
      ck('tracks-rendered', U.$$('#track-headers-inner .track-head').length === p.tracks.length, `heads=${U.$$('#track-headers-inner .track-head').length} tracks=${p.tracks.length}`);
      ck('timeline-canvas-nonblank', canvasNonBlank(U.$('#timeline-canvas')));
      ck('ruler-canvas-nonblank', canvasNonBlank(U.$('#ruler-canvas')));
      ck('clips-count', p.clips.length, 'clips=' + p.clips.length + ' midi=' + p.midiClips.length);
      ck('assets-decoded', S.assets.filter((a) => A.buffers.has(a.id) || a.missing).length === S.assets.length, `buffers=${A.buffers.size}/${S.assets.length}`);
      ck('lyrics-rendered', U.$$('#lyric-rows .ly-row').length === p.lyrics.length, `rows=${U.$$('#lyric-rows .ly-row').length} lyrics=${p.lyrics.length}`);
      ck('lyrics-timed', p.lyrics.filter((l) => l.start != null).length, 'timed=' + p.lyrics.filter((l) => l.start != null).length);
      ck('markers', Array.isArray(p.markers), 'markers=' + p.markers.length);
      ck('sidebar-assets', U.$$('#side-body .asset-item').length, 'items=' + U.$$('#side-body .asset-item').length);
      ck('inspector-content', (U.$('#insp-body') || {}).children && U.$('#insp-body').children.length > 0);
      ck('lcd-time-format', /^\d{1,2}:\d{2}\.\d{3}$/.test((U.$('#lcd-time') || {}).textContent || ''), (U.$('#lcd-time') || {}).textContent);

      // 歌词格式引擎自检（解析 / 往返）
      try {
        const lrc = '[ti:测试]\n[ar:歌手]\n[00:01.00]第一行\n[00:03.50]第二行\n[00:06.00]第三行';
        const r1 = F.parse(lrc, { format: 'lrc' });
        ck('fmt-lrc-parse', r1.lines.length === 3 && Math.abs(r1.lines[1].start - 3.5) < 0.01, 'lines=' + r1.lines.length);
        const back = F.serialize(r1.lines, 'lrc', { meta: { title: '测试' }, bilingual: false });
        const r1b = F.parse(back, { format: 'lrc' });
        ck('fmt-lrc-roundtrip', r1b.lines.length === 3 && Math.abs(r1b.lines[2].start - 6) < 0.01);
        const srt = '1\n00:00:01,000 --> 00:00:03,000\n你好世界\n\n2\n00:00:04,000 --> 00:00:06,000\n第二句';
        const rs = F.parse(srt, { format: 'srt' });
        ck('fmt-srt-parse', rs.lines.length === 2 && rs.lines[0].end === 3);
        const vtt = F.serialize(rs.lines, 'vtt');
        ck('fmt-vtt-roundtrip', F.parse(vtt, { format: 'vtt' }).lines.length === 2);
        const yrc = '[1000,2000](1000,400,0)你(1400,400,0)好(1800,400,0)世(2200,400,0)界\n[4000,2000](4000,500,0)第(4500,500,0)二(5000,500,0)句';
        const ry = F.parse(yrc, { format: 'yrc' });
        ck('fmt-yrc-parse', ry.lines.length === 2 && ry.lines[0].words && ry.lines[0].words.length === 4, 'words=' + (ry.lines[0].words || []).length);
        const qrc = '[1000,2000]你(1000,400)好(1400,400)世(1800,400)界(2200,400)';
        ck('fmt-qrc-parse', F.parse(qrc, { format: 'qrc' }).lines.length === 1);
        const krc = '[language:base64]\n[1000,2000]<0,400,0>你<400,400,0>好<800,400,0>世<1200,400,0>界';
        const rk = F.parse(krc, { format: 'krc' });
        ck('fmt-krc-parse', rk.lines.length === 1 && rk.lines[0].words.length === 4, 'words=' + ((rk.lines[0] || {}).words || []).length);
        const ttml = `<?xml version="1.0" encoding="UTF-8"?><tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xml:lang="zh"><body><div><p begin="00:00:01.000" end="00:00:03.000"><span ttm:role="x-bg"><span begin="00:00:01.000" end="00:00:03.000">背景</span></span></p><p begin="00:00:04.000" end="00:00:06.000"><span begin="00:00:04.000" end="00:00:05.000">你</span><span begin="00:00:05.000" end="00:00:06.000">好</span><span ttm:role="x-translation" xml:lang="en">Hello</span></p></div></body></tt>`;
        const rt = F.parse(ttml, { format: 'ttml' });
        ck('fmt-ttml-parse', rt.lines.length === 2, 'lines=' + rt.lines.length + ' hasWords=' + !!(rt.lines[1].words && rt.lines[1].words.length) + ' trans=' + rt.lines[1].trans);
        const ttmlOut = F.serialize(rt.lines, 'ttml', { meta: { title: 'T' }, bilingual: true, total: 8 });
        ck('fmt-ttml-export', /<tt[\s>]/.test(ttmlOut) && /ttm:role="x-translation"/.test(ttmlOut));
        const a2 = F.serialize(ry.lines, 'a2', { bilingual: false });
        ck('fmt-a2-export', F.parse(a2, { format: 'lrc' }).lines.length === 2 && /<\d{2}:\d{2}\.\d{2}>/.test(a2));
        ck('fmt-validate', Array.isArray(F.validate(p.lyrics)));
        ck('fmt-shift', Math.abs(F.shift(r1.lines, 0.5)[0].start - 1.5) < 0.001);
      } catch (e) { ck('fmt-exception', false, String(e && e.stack || e)); }

      // 内嵌歌词标签读取自检（若存在示例音频）
      try {
        const sample = S.assets.find((a) => a.path && /\.(mp3|flac|m4a|wav|ogg)$/i.test(a.path));
        if (sample) {
          const tr = await window.api.tags.read(sample.path);
          ck('tags-read-sample', !!(tr && tr.ok), (tr && tr.format) + ' lyrics=' + ((tr && tr.lyrics && tr.lyrics.length) || 0));
          R.stats.sampleLyrics = tr && tr.lyrics ? tr.lyrics.map((x) => `${x.field}/${x.format}${x.synced ? '/synced' : ''}`) : [];
        }
      } catch (e) { R.errors.push('tags: ' + e.message); }

      // 离线渲染自检
      try {
        const buf = await A.renderOffline({ sampleRate: 16000, from: 0, to: Math.min(2, A.contentEnd()), onlyTrackIds: null });
        ck('offline-render', !!buf && buf.length > 1000, `len=${buf && buf.length} ch=${buf && buf.numberOfChannels}`);
      } catch (e) { R.errors.push('renderOffline: ' + (e && e.message || e)); ck('offline-render', false, String(e)); }

      // 布局几何
      try {
        const r = (s) => { const el = U.$(s); if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; };
        R.stats.layout = { titlebar: r('#titlebar'), controlbar: r('#controlbar'), sidebar: r('#sidebar'), arrange: r('#arrange'), bottom: r('#bottom-panel'), inspector: r('#inspector'), statusbar: r('#statusbar') };
        ck('layout-arrange-height', R.stats.layout.arrange && R.stats.layout.arrange.h > 150, R.stats.layout.arrange && R.stats.layout.arrange.h);
        ck('layout-bottom-height', R.stats.layout.bottom && R.stats.layout.bottom.h >= 100, R.stats.layout.bottom && R.stats.layout.bottom.h);
      } catch {}

      // 切到混音台与钢琴卷帘画一帧再切回（验证面板可渲染）
      const prevTab = S.ui.bottomTab;
      try {
        this.openBottom('piano'); await wait(120);
        const pcv = U.$('#piano-canvas');
        ck('piano-canvas-sized', !!pcv && pcv.width > 10 && pcv.height > 10, pcv ? `${pcv.width}x${pcv.height}` : 'none');
        this.openBottom('mixer'); await wait(120);
        ck('mixer-strips', U.$$('#mixer-wrap .mixer-strip').length >= p.tracks.length, 'strips=' + U.$$('#mixer-wrap .mixer-strip').length);
        this.openBottom(prevTab || 'lyrics'); await wait(80);
      } catch (e) { R.errors.push('panels: ' + (e.message || e)); }

      R.stats.tracks = p.tracks.length; R.stats.clips = p.clips.length; R.stats.midiClips = p.midiClips.length;
      R.stats.lyrics = p.lyrics.length; R.stats.assets = S.assets.length; R.stats.markers = p.markers.length;
      R.stats.nodes = U.$$('svg.ic').length;
      R.stats.window = { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio };
      return R;
    }
  };

  MS.app = APP;
  window.__selftest = () => APP.__selftest();

  // DOM 就绪后启动
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => APP.init());
  else setTimeout(() => APP.init(), 0);
})();