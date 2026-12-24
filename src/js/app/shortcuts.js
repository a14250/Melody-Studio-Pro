/* ============================================================================
 * Melody Studio Pro — 全局快捷键系统
 * 默认键位（Windows 用 Ctrl，macOS 用 ⌘）可在 设置 → 快捷键 中自定义（单一动作可多键位）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const S = MS.state;

  const isMac = () => (S.appInfo && S.appInfo.platform === 'darwin');

  const DEFS = [
    { id: 'play', label: '播放 / 暂停', keys: ['Space'], group: '走带' },
    { id: 'stop', label: '停止并回到起点', keys: ['Enter'], group: '走带' },
    { id: 'record', label: '开始 / 停止录音', keys: ['R'], group: '走带' },
    { id: 'gotoStart', label: '播放头回到开头', keys: ['Home'], group: '走带' },
    { id: 'loop', label: '循环选区开 / 关', keys: ['L'], group: '走带' },
    { id: 'metronome', label: '节拍器开 / 关', keys: ['K'], group: '走带' },
    { id: 'tap', label: '打轴模式 / 打轴（歌词）', keys: ['T'], group: '走带' },
    { id: 'prevMarker', label: '跳到上一个标记', keys: ['['], group: '走带' },
    { id: 'nextMarker', label: '跳到下一个标记', keys: [']'], group: '走带' },

    { id: 'save', label: '保存工程', keys: ['Mod+S'], group: '文件' },
    { id: 'saveAs', label: '工程另存为', keys: ['Mod+Shift+S'], group: '文件' },
    { id: 'new', label: '新建工程', keys: ['Mod+N'], group: '文件' },
    { id: 'open', label: '打开工程', keys: ['Mod+O'], group: '文件' },
    { id: 'importAudio', label: '导入音频文件', keys: ['Mod+I'], group: '文件' },
    { id: 'export', label: '打开导出面板', keys: ['Mod+Shift+E'], group: '文件' },

    { id: 'undo', label: '撤销', keys: ['Mod+Z'], group: '编辑' },
    { id: 'redo', label: '重做', keys: ['Mod+Shift+Z', 'Mod+Y'], group: '编辑' },
    { id: 'cut', label: '剪切', keys: ['Mod+X'], group: '编辑' },
    { id: 'copy', label: '复制', keys: ['Mod+C'], group: '编辑' },
    { id: 'paste', label: '粘贴到播放头', keys: ['Mod+V'], group: '编辑' },
    { id: 'duplicate', label: '创建副本', keys: ['Mod+D'], group: '编辑' },
    { id: 'split', label: '在播放头处分割', keys: ['Mod+E'], group: '编辑' },
    { id: 'delete', label: '删除选中', keys: ['Delete', 'Backspace'], group: '编辑' },
    { id: 'selectAll', label: '全选当前轨道片段', keys: ['Mod+A'], group: '编辑' },

    { id: 'addAudioTrack', label: '新建音频轨', keys: ['Mod+T'], group: '轨道' },
    { id: 'addMidiTrack', label: '新建 MIDI 轨', keys: ['Mod+Shift+T'], group: '轨道' },
    { id: 'addMarker', label: '在播放头添加标记', keys: ['B'], group: '轨道' },
    { id: 'muteTrack', label: '静音当前轨道', keys: ['M'], group: '轨道' },
    { id: 'soloTrack', label: '独奏当前轨道', keys: ['S'], group: '轨道' },
    { id: 'snap', label: '吸附开 / 关', keys: ['N'], group: '轨道' },

    { id: 'toggleStage', label: '歌词舞台（全屏歌词）', keys: ['F'], group: '视图' },
    { id: 'zoomIn', label: '时间轴放大', keys: ['Mod+='], group: '视图' },
    { id: 'zoomOut', label: '时间轴缩小', keys: ['Mod+-'], group: '视图' },
    { id: 'zoomFit', label: '时间轴适应全曲', keys: ['Mod+0'], group: '视图' },
    { id: 'bottomLyrics', label: '底部：歌词编辑器', keys: ['Alt+1'], group: '视图' },
    { id: 'bottomPiano', label: '底部：钢琴卷帘', keys: ['Alt+2'], group: '视图' },
    { id: 'bottomMixer', label: '底部：混音台', keys: ['Alt+3'], group: '视图' },
    { id: 'toggleBottom', label: '折叠 / 展开底部面板', keys: ['Mod+B'], group: '视图' },
    { id: 'cmdPalette', label: '命令面板', keys: ['Mod+K'], group: '视图' },
    { id: 'settings', label: '打开设置', keys: ['Mod+,'], group: '视图' }
  ];

  /* ------------------------------ 键名规范化 ------------------------------ */
  const CODE_MAP = {
    Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Escape: 'Escape', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
    ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
    Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
    Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', NumpadAdd: '=', NumpadSubtract: '-'
  };
  function normKey(e) {
    const c = e.code || '';
    if (c === 'Space') return 'Space';
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit[0-9]$/.test(c)) return c.slice(5);
    if (/^Numpad[0-9]$/.test(c)) return c.slice(6);
    if (/^F\d{1,2}$/.test(c)) return c;
    if (CODE_MAP[c]) return CODE_MAP[c];
    const k = (e.key || '').toUpperCase();
    if (k === ' ') return 'Space';
    if (k === 'ESC') return 'Escape';
    if (k === 'DEL') return 'Delete';
    if (k === 'ARROWLEFT') return 'ArrowLeft';
    if (k === 'ARROWRIGHT') return 'ArrowRight';
    if (k === 'ARROWUP') return 'ArrowUp';
    if (k === 'ARROWDOWN') return 'ArrowDown';
    return k && k.length <= 12 ? k : '';
  }
  /** KeyboardEvent → 规范组合串（Mod 表示 Ctrl/⌘） */
  function comboOf(e) {
    let key = normKey(e);
    if (!key) return '';
    if (['Control', 'Shift', 'Alt', 'Meta', 'OS'].includes(key)) return '';
    const mods = [];
    const modPressed = isMac() ? e.metaKey : e.ctrlKey;
    if (modPressed) mods.push('Mod');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    // 纯符号键在有 Shift 时可能由 Shift 产生（如 '=' → '+'），保留原键名但忽略 shift
    return mods.concat([key]).join('+');
  }
  function prettyKey(combo) {
    const mac = isMac();
    return String(combo).split('+').map((k) => {
      if (k === 'Mod') return mac ? '⌘' : 'Ctrl';
      if (k === 'Alt') return mac ? '⌥' : 'Alt';
      if (k === 'Shift') return mac ? '⇧' : 'Shift';
      if (k === 'Space') return 'Space';
      if (k === 'Enter') return '⏎';
      if (k === 'ArrowLeft') return '←'; if (k === 'ArrowRight') return '→'; if (k === 'ArrowUp') return '↑'; if (k === 'ArrowDown') return '↓';
      if (k === 'Delete') return 'Del';
      return k;
    }).join(mac ? '' : '+');
  }

  function isTyping(t) {
    if (!t || !t.tagName) return false;
    const tag = t.tagName.toLowerCase();
    if (tag === 'input') {
      const ty = (t.type || 'text').toLowerCase();
      return !['checkbox', 'radio', 'range', 'button', 'color', 'file'].includes(ty);
    }
    if (tag === 'textarea' || tag === 'select') return true;
    if (t.isContentEditable) return true;
    return !!t.closest && !!t.closest('[contenteditable="true"]');
  }
  function anySheetOpen() {
    const layer = document.querySelector('#overlay-root .sheet-layer.open');
    return !!layer;
  }
  function anyMenuOpen() { return !!document.querySelector('.menu-layer'); }

  const SC = {
    recording: null,
    _inited: false,

    init() {
      if (this._inited) return;
      this._inited = true;
      window.addEventListener('keydown', (e) => this.onKeyDown(e), true);
    },

    defaults() { return DEFS.map((d) => ({ ...d, keys: d.keys.slice() })); },

    list() {
      const custom = (S.settings && S.settings.shortcuts) || {};
      return DEFS.map((d) => ({ id: d.id, label: d.label, group: d.group, keys: Array.isArray(custom[d.id]) ? custom[d.id].slice() : d.keys.slice(), def: d.keys.slice() }));
    },

    keysOf(id) { const it = this.list().find((x) => x.id === id); return it ? it.keys : []; },
    labelOf(item) { return item.keys && item.keys.length ? item.keys.map(prettyKey).join(' / ') : '未设置'; },
    labelFor(id) { return this.labelOf({ keys: this.keysOf(id) }); },

    rebuild() { this.recording = null; },

    /* ------------------------------ 录制新键位 ------------------------------ */
    beginRecord(id, btn) {
      if (this.recording) { this.recording.btn.classList.remove('recording'); this.recording.btn.textContent = this.recording.oldText; }
      const oldText = btn.textContent;
      btn.classList.add('recording');
      btn.textContent = '按下新快捷键…（Esc 取消）';
      this.recording = { id, btn, oldText };
      btn.blur();
    },
    _finishRecord(keys) {
      const r = this.recording;
      if (!r) return;
      r.btn.classList.remove('recording');
      this.recording = null;
      if (!keys) { r.btn.textContent = r.oldText; return; }
      const custom = (S.settings.shortcuts = S.settings.shortcuts || {});
      const prev = this.keysOf(r.id);
      // 冲突处理：把与其它动作冲突的键从对方移走、把旧键位让给对方
      for (const other of DEFS) {
        if (other.id === r.id) continue;
        const ok = this.keysOf(other.id);
        const hit = ok.some((k) => keys.includes(k));
        if (hit) {
          const remain = ok.filter((k) => !keys.includes(k));
          custom[other.id] = remain.length ? remain : prev.length ? prev.slice() : [];
          MS.toast(`「${this._label(r.id)}」与「${other.label}」的快捷键已交换`, 'info', 2600);
        }
      }
      custom[r.id] = keys;
      S.saveSettings();
      this.rebuild();
      r.btn.textContent = this.labelFor(r.id);
    },
    _label(id) { const d = DEFS.find((x) => x.id === id); return d ? d.label : id; },

    /* ------------------------------ 事件入口 ------------------------------ */
    onKeyDown(e) {
      if (this.recording) {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { this._finishRecord(null); return; }
        if (['Control', 'Shift', 'Alt', 'Meta', 'OS'].includes(e.key)) return;
        const combo = comboOf(e);
        if (combo) this._finishRecord([combo]);
        return;
      }
      if (e.isComposing) return;
      if (anySheetOpen() || anyMenuOpen()) return;

      const ed = MS.lyricEditor;
      // 歌词打轴模式
      if (ed && ed.tap && ed.tap.on) {
        if (e.key === 'Escape') { e.preventDefault(); ed.toggleTap(false); return; }
        if (e.code === 'Space' || e.key === 'Enter' || e.code === 'KeyT') {
          e.preventDefault(); e.stopPropagation();
          ed.tapPress(MS.audio.time ? MS.audio.time() : 0);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); return; }
      }

      if (isTyping(e.target)) {
        // 输入框内仅放行保存
        const cmbT = comboOf(e);
        if (cmbT === 'Mod+S') { e.preventDefault(); MS.menus.run('save'); }
        return;
      }

      const combo = comboOf(e);
      if (!combo) return;
      // 多键位匹配
      const list = this.list();
      const hit = list.find((it) => it.keys.includes(combo));
      if (!hit) {
        // 额外别名：Mod+Shift+= → 放大；Mod+Shift+- → 缩小；Mod+Shift+Z 已定义
        if (combo === 'Mod+Shift+=' || combo === 'Mod++') { e.preventDefault(); MS.menus.run('zoomIn'); return; }
        if (combo === 'Mod+_') { e.preventDefault(); MS.menus.run('zoomOut'); return; }
        // Escape：退出舞台
        if (e.key === 'Escape' && S.ui.stageOpen) { e.preventDefault(); MS.stage.close(); }
        return;
      }
      // 纯单字母键在有修饰输入法/大写锁定时也允许（comboOf 已处理 shift）
      e.preventDefault();
      e.stopPropagation();
      this.run(hit.id);
    },

    run(id) {
      const ed = MS.lyricEditor;
      const p = S.project;
      if (!p) return;
      const A = MS.audio;
      switch (id) {
        case 'play': A.toggle(); break;
        case 'stop': A.stop(); break;
        case 'record': S.recording ? MS.app.stopRecording() : MS.app.startRecording(); break;
        case 'gotoStart': A.seek(0); MS.timeline.setPlayhead(0, { reveal: true }); break;
        case 'loop': MS.app.toggleCycle(); break;
        case 'metronome': S.settings.metronome = !S.settings.metronome; S.saveSettings(); MS.app.syncMetroUI(); MS.app.setStatus('节拍器：' + (S.settings.metronome ? '开' : '关')); break;
        case 'tap': if (ed) { MS.app.openBottom && MS.app.openBottom('lyrics'); ed.toggleTap(); } break;
        case 'prevMarker': MS.app.jumpMarker(-1); break;
        case 'nextMarker': MS.app.jumpMarker(1); break;
        case 'undo': MS.projectIO.undo(); break;
        case 'redo': MS.projectIO.redo(); break;
        case 'cut': MS.ops.copySelection(); MS.ops.deleteSelection(); break;
        case 'copy': MS.ops.copySelection(); break;
        case 'paste': MS.ops.pasteAtPlayhead(); break;
        case 'duplicate': MS.ops.duplicateSelection(); break;
        case 'split': MS.ops.splitSelectionAtPlayhead(); break;
        case 'delete':
          if (S.ui.bottomTab === 'piano' && S.ui.bottomOpen && MS.piano && MS.piano.isVisible && MS.piano.isVisible() && MS.piano.deleteSelected && MS.piano.hasSelection && MS.piano.hasSelection()) MS.piano.deleteSelected();
          else MS.ops.deleteSelection();
          break;
        case 'selectAll': MS.app.selectAllClips(); break;
        case 'addAudioTrack': MS.app.addTrack('audio'); break;
        case 'addMidiTrack': MS.app.addTrack('midi'); break;
        case 'addMarker': MS.app.addMarker(); break;
        case 'muteTrack': { const tr = MS.currentTrack(); if (tr) MS.app.toggleTrackFlag(tr.id, 'muted'); break; }
        case 'soloTrack': { const tr = MS.currentTrack(); if (tr) MS.app.toggleTrackFlag(tr.id, 'solo'); break; }
        case 'snap': MS.app.toggleSnap(); break;
        case 'toggleStage': MS.stage.toggle(); break;
        case 'zoomIn': MS.timeline.zoomBy && MS.timeline.zoomBy(1.25); break;
        case 'zoomOut': MS.timeline.zoomBy && MS.timeline.zoomBy(1 / 1.25); break;
        case 'zoomFit': MS.timeline.zoomToFit && MS.timeline.zoomToFit(); break;
        case 'bottomLyrics': MS.app.openBottom('lyrics'); break;
        case 'bottomPiano': MS.app.openBottom('piano'); break;
        case 'bottomMixer': MS.app.openBottom('mixer'); break;
        case 'toggleBottom': S.ui.bottomOpen = !S.ui.bottomOpen; MS.app.applyBottomLayout && MS.app.applyBottomLayout(); MS.app.touch && S.state.saveSettings(); break;
        case 'cmdPalette': MS.menus.openCommandPalette(); break;
        case 'settings': MS.sheets.settingsSheet(); break;
        default: MS.menus && MS.menus.run(id); break;
      }
    }
  };

  MS.shortcuts = SC;
})();