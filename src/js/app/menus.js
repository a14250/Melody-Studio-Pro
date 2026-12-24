/* ============================================================================
 * Melody Studio Pro — 顶部菜单栏（文件 / 编辑 / 轨道 / 效果 / 歌词 / 视图 / 设置）
 * + 命令面板（Ctrl/⌘ + K）+ 统一动作字典 MS.menus.actions
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;

  function K(id) { return MS.shortcuts ? MS.shortcuts.labelFor(id) : ''; }

  const ACTIONS = {
    /* 文件 */
    new: () => MS.projectIO.newProject(),
    open: () => MS.projectIO.openProject(),
    save: () => MS.projectIO.saveProject(false),
    saveAs: () => MS.projectIO.saveProject(true),
    snapshots: () => MS.projectIO.snapshotsSheet(),
    importAudio: () => MS.app.importAudioDialog(),
    importMidi: () => MS.app.importMidiDialog(),
    importLyric: () => MS.app.importLyricDialog(),
    readEmbed: () => MS.sheets.readEmbeddedSheet(),
    writeBack: () => MS.sheets.writeBackSheet(),
    export: () => MS.sheets.exportSheet(),
    package: () => MS.exporter.packageProject(),
    settings: (pane) => MS.sheets.settingsSheet(typeof pane === 'string' ? pane : undefined),
    closeApp: () => { if (window.api && window.api.win) window.api.win.close(); },

    /* 编辑 */
    undo: () => MS.projectIO.undo(),
    redo: () => MS.projectIO.redo(),
    cut: () => { MS.ops.copySelection(); MS.ops.deleteSelection(); },
    copy: () => MS.ops.copySelection(),
    paste: () => MS.ops.pasteAtPlayhead(),
    duplicate: () => MS.ops.duplicateSelection(),
    delete: () => {
      if (S.ui.bottomTab === 'piano' && S.ui.bottomOpen && MS.piano && MS.piano.isVisible && MS.piano.isVisible() && MS.piano.deleteSelected && MS.piano.hasSelection && MS.piano.hasSelection()) MS.piano.deleteSelected();
      else MS.ops.deleteSelection();
    },
    split: () => MS.ops.splitSelectionAtPlayhead(),
    selectAll: () => MS.app.selectAllClips(),
    newMidiClip: () => MS.ops.newMidiClip(),
    reverse: () => { const ids = S.selection.kind === 'clip' ? S.selection.ids : (MS.currentTrack() ? S.project.clips.filter((c) => c.trackId === MS.currentTrack().id).map((c) => c.id) : []); if (ids.length) MS.ops.toggleReverse(ids); else MS.toast('请先选中音频片段', 'warn'); },
    normalize: () => { const c = MS.selectedClips()[0]; if (c) MS.ops.normalizeClip(c.id); else MS.toast('请先选中一个音频片段', 'warn'); },
    denoise: () => { const c = MS.selectedClips()[0]; if (c) MS.sheets.clipSheet(c); else MS.toast('请先选中一个音频片段', 'warn'); },
    pasteLyric: () => MS.sheets.pasteLyricSheet(),
    shiftLyric: () => MS.sheets.shiftSheet(),
    selectAllClips: () => MS.app.selectAllClips(),

    /* 轨道 */
    addAudioTrack: () => MS.app.addTrack('audio'),
    addMidiTrack: () => MS.app.addTrack('midi'),
    newGroup: () => MS.sheets.newGroupSheet(MS.currentTrack() ? MS.currentTrack().id : null),
    removeTrack: () => { const tr = MS.currentTrack(); if (tr) MS.app.removeTrack(tr.id); },
    duplicateTrack: () => { const tr = MS.currentTrack(); if (tr) MS.app.duplicateTrack(tr.id); },
    moveTrackUp: () => { const tr = MS.currentTrack(); if (tr) MS.app.moveTrack(tr.id, -1); },
    moveTrackDown: () => { const tr = MS.currentTrack(); if (tr) MS.app.moveTrack(tr.id, 1); },
    muteTrack: () => { const tr = MS.currentTrack(); if (tr) MS.app.toggleTrackFlag(tr.id, 'muted'); },
    soloTrack: () => { const tr = MS.currentTrack(); if (tr) MS.app.toggleTrackFlag(tr.id, 'solo'); },
    lockTrack: () => { const tr = MS.currentTrack(); if (tr) MS.app.toggleTrackFlag(tr.id, 'locked'); },
    armTrack: () => { const tr = MS.currentTrack(); if (tr && tr.type === 'audio') MS.app.armTrack(tr.id); },
    renameTrack: () => { const tr = MS.currentTrack(); if (tr) MS.timeline.startRenameTrack(tr.id); },

    /* 走带 / 节拍 */
    toggleCycle: () => MS.app.toggleCycle(),
    toggleMetro: () => { S.settings.metronome = !S.settings.metronome; S.saveSettings(); MS.app.syncMetroUI(); },
    toggleSnap: () => MS.app.toggleSnap(),
    addMarker: () => MS.app.addMarker(),
    record: () => (S.recording ? MS.app.stopRecording() : MS.app.startRecording()),

    /* 歌词 */
    lyricAdd: () => MS.lyricEditor.addLineAtPlayhead(),
    lyricTap: () => { MS.app.openBottom('lyrics'); MS.lyricEditor.toggleTap(); },
    lyricAsr: () => MS.app.startASRDlg(),
    lyricAlign: () => MS.sheets.alignSheet(),
    lyricSort: () => MS.lyricEditor.sortLines(),
    lyricFillEnds: () => MS.lyricEditor.fillEndsNow(),
    lyricClean: () => MS.lyricEditor.cleanEmpty(),
    lyricValidate: () => MS.lyricEditor.showIssues(),
    lyricStyle: () => MS.sheets.lyricStyleSheet(),
    lyricStage: () => MS.stage.toggle(),
    lyricWriteBack: () => MS.sheets.writeBackSheet(),
    lyricExportLRC: () => MS.exporter.exportLyric('lrc'),
    lyricExportA2: () => MS.exporter.exportLyric('a2'),
    lyricExportSRT: () => MS.exporter.exportLyric('srt'),
    lyricExportVTT: () => MS.exporter.exportLyric('vtt'),
    lyricExportTTML: () => MS.exporter.exportLyric('ttml'),
    lyricExportYRC: () => MS.exporter.exportLyric('yrc'),
    lyricExportQRC: () => MS.exporter.exportLyric('qrc'),
    lyricExportTXT: () => MS.exporter.exportLyric('txt'),

    /* 视图 */
    toggleSidebar: () => MS.app.toggleSidebar(),
    toggleInspector: () => MS.app.toggleInspector(),
    toggleBottom: () => MS.app.toggleBottom(),
    bottomLyrics: () => MS.app.openBottom('lyrics'),
    bottomPiano: () => MS.app.openBottom('piano'),
    bottomMixer: () => MS.app.openBottom('mixer'),
    viewWave: () => MS.app.setWaveformView('wave'),
    viewSpectrum: () => MS.app.setWaveformView('spectrum'),
    zoomIn: () => MS.timeline.zoomBy && MS.timeline.zoomBy(1.25),
    zoomOut: () => MS.timeline.zoomBy && MS.timeline.zoomBy(1 / 1.25),
    zoomFit: () => MS.timeline.zoomToFit && MS.timeline.zoomToFit(),
    follow: () => MS.app.toggleFollow(),
    themeDark: () => MS.app.setTheme('dark'),
    themeLight: () => MS.app.setTheme('light'),
    themeAuto: () => MS.app.setTheme('auto'),
    cmdPalette: () => MS.menus.openCommandPalette()
  };
  ACTIONS.settingsSheetAbout = () => MS.sheets.settingsSheet('about');

  const MENUS = {
    file: {
      label: '文件', items: () => [
        { label: '新建工程', kbd: K('new'), icon: 'doc', action: ACTIONS.new },
        { label: '打开工程…', kbd: K('open'), icon: 'folder', action: ACTIONS.open },
        { sep: true },
        { label: '保存工程', kbd: K('save'), icon: 'save', action: ACTIONS.save },
        { label: '工程另存为…', kbd: K('saveAs'), action: ACTIONS.saveAs },
        { label: '恢复自动快照…', icon: 'clock', action: ACTIONS.snapshots },
        { sep: true },
        { label: '导入', icon: 'import', submenu: [
          { label: '音频文件（WAV / MP3 / FLAC / M4A / OGG…）…', kbd: K('importAudio'), action: ACTIONS.importAudio },
          { label: 'MIDI 文件（.mid）…', action: ACTIONS.importMidi },
          { label: '歌词 / 字幕文件（LRC / SRT / VTT / TTML / YRC / QRC / KRC / ASS）…', action: ACTIONS.importLyric }
        ] },
        { label: '读取内嵌歌词（多格式）…', icon: 'tag', action: ACTIONS.readEmbed },
        { label: '写回内嵌歌词到音频…', icon: 'save', action: ACTIONS.writeBack },
        { sep: true },
        { label: '导出…', kbd: K('export'), icon: 'export', action: ACTIONS.export },
        { label: '一键打包工程（含素材 + ZIP）…', icon: 'folder', action: ACTIONS.package },
        { sep: true },
        { label: '设置…', kbd: K('settings'), icon: 'settings', action: () => ACTIONS.settings() },
        { label: '退出', action: ACTIONS.closeApp }
      ]
    },
    edit: {
      label: '编辑', items: () => [
        { label: '撤销', kbd: K('undo'), icon: 'undo', disabled: !MS.projectIO.canUndo(), action: ACTIONS.undo },
        { label: '重做', kbd: K('redo'), icon: 'redo', disabled: !MS.projectIO.canRedo(), action: ACTIONS.redo },
        { sep: true },
        { label: '剪切', kbd: K('cut'), action: ACTIONS.cut },
        { label: '复制', kbd: K('copy'), action: ACTIONS.copy },
        { label: '粘贴到播放头', kbd: K('paste'), action: ACTIONS.paste },
        { label: '创建副本', kbd: K('duplicate'), icon: 'copy', action: ACTIONS.duplicate },
        { label: '删除选中', kbd: K('delete'), icon: 'trash', danger: true, action: ACTIONS.delete },
        { sep: true },
        { label: '在播放头处分割', kbd: K('split'), icon: 'scissors', action: ACTIONS.split },
        { label: '全选当前轨道片段', kbd: K('selectAll'), action: ACTIONS.selectAll },
        { label: '新建 MIDI 片段', icon: 'piano', action: ACTIONS.newMidiClip },
        { sep: true },
        { label: '反转所选音频', action: ACTIONS.reverse },
        { label: '归一化到 -1 dB', action: ACTIONS.normalize },
        { label: '音频片段处理（降噪 / 裁切 / 导出）…', icon: 'sliders', action: ACTIONS.denoise },
        { sep: true },
        { label: '粘贴歌词文本…', icon: 'lyrics', action: ACTIONS.pasteLyric },
        { label: '歌词整体偏移…', icon: 'offset', action: ACTIONS.shiftLyric }
      ]
    },
    track: {
      label: '轨道', items: () => [
        { label: '新建音频轨', kbd: K('addAudioTrack'), icon: 'wave', action: ACTIONS.addAudioTrack },
        { label: '新建 MIDI 轨', kbd: K('addMidiTrack'), icon: 'piano', action: ACTIONS.addMidiTrack },
        { label: '新建音轨分组…', icon: 'group', action: ACTIONS.newGroup },
        { sep: true },
        { label: '重命名当前轨道', icon: 'pencil', action: ACTIONS.renameTrack },
        { label: '复制当前轨道', icon: 'copy', action: ACTIONS.duplicateTrack },
        { label: '上移当前轨道', icon: 'chevronUp', action: ACTIONS.moveTrackUp },
        { label: '下移当前轨道', icon: 'chevronDown', action: ACTIONS.moveTrackDown },
        { label: '删除当前轨道', icon: 'trash', danger: true, action: ACTIONS.removeTrack },
        { sep: true },
        { label: '静音当前轨道', kbd: K('muteTrack'), checked: !!(MS.currentTrack() && MS.currentTrack().muted), action: ACTIONS.muteTrack },
        { label: '独奏当前轨道', kbd: K('soloTrack'), checked: !!(MS.currentTrack() && MS.currentTrack().solo), action: ACTIONS.soloTrack },
        { label: '锁定当前轨道', checked: !!(MS.currentTrack() && MS.currentTrack().locked), action: ACTIONS.lockTrack },
        { label: '录音预备（当前音轨）', icon: 'record', checked: !!(MS.currentTrack() && MS.currentTrack().armed), action: ACTIONS.armTrack },
        { sep: true },
        { label: '编辑吸附开 / 关', kbd: K('snap'), checked: !!S.view.snap, action: ACTIONS.toggleSnap }
      ]
    },
    effect: {
      label: '效果', items: () => [
        { label: '音频片段处理面板（降噪 / 反转 / 归一化 / 裁切 / 导出）…', icon: 'sliders', action: ACTIONS.denoise },
        { sep: true },
        { label: '反转所选音频', action: ACTIONS.reverse },
        { label: '归一化到 -1 dB', action: ACTIONS.normalize },
        { label: '降噪处理…', icon: 'wand', action: ACTIONS.denoise },
        { sep: true },
        { header: '轨道电平请在检查器或混音台调整' },
        { label: '打开混音台', kbd: K('bottomMixer'), icon: 'mixer', action: ACTIONS.bottomMixer }
      ]
    },
    lyrics: {
      label: '歌词', items: () => [
        { label: '在播放头添加歌词行', icon: 'plus', action: ACTIONS.lyricAdd },
        { label: '打轴模式（T 键 / 空格打轴）', kbd: K('lyricTap'), icon: 'tap', action: ACTIONS.lyricTap },
        { label: '语音识别 · 音频转歌词…', icon: 'magic', action: ACTIONS.lyricAsr },
        { label: '歌词对齐（模型时间轴 × 内嵌歌词融合）…', icon: 'wave', action: ACTIONS.lyricAlign },
        { sep: true },
        { label: '读取内嵌歌词（多格式）…', icon: 'tag', action: ACTIONS.readEmbed },
        { label: '写回内嵌歌词到音频…', icon: 'save', action: ACTIONS.writeBack },
        { sep: true },
        { label: '导入歌词 / 字幕文件…', icon: 'import', action: ACTIONS.importLyric },
        { label: '粘贴歌词文本…', icon: 'text', action: ACTIONS.pasteLyric },
        { label: '导出歌词', icon: 'export', submenu: [
          { label: 'LRC 标准歌词', action: ACTIONS.lyricExportLRC },
          { label: 'A2 增强 LRC（逐字）', action: ACTIONS.lyricExportA2 },
          { label: 'SRT 字幕', action: ACTIONS.lyricExportSRT },
          { label: 'WebVTT 字幕', action: ACTIONS.lyricExportVTT },
          { label: 'TTML 逐字（Apple Music）', action: ACTIONS.lyricExportTTML },
          { label: 'YRC（网易云）', action: ACTIONS.lyricExportYRC },
          { label: 'QRC 明文（QQ 音乐）', action: ACTIONS.lyricExportQRC },
          { label: 'TXT 纯文本', action: ACTIONS.lyricExportTXT }
        ] },
        { sep: true },
        { label: '整体偏移全部时间戳…', icon: 'offset', action: ACTIONS.shiftLyric },
        { label: '按时间排序', action: ACTIONS.lyricSort },
        { label: '自动补全结束时间', action: ACTIONS.lyricFillEnds },
        { label: '清理空行', action: ACTIONS.lyricClean },
        { label: '歌词校验（冲突 / 重叠 / 格式）', icon: 'check', action: ACTIONS.lyricValidate },
        { sep: true },
        { label: '歌词舞台（全屏歌词预览）', kbd: K('lyricStage'), icon: 'stage', action: ACTIONS.lyricStage },
        { label: '歌词样式…', icon: 'palette', action: ACTIONS.lyricStyle }
      ]
    },
    view: {
      label: '视图', items: () => [
        { label: '左侧素材栏', icon: 'sidebar', checked: S.ui.sidebarOpen, action: ACTIONS.toggleSidebar },
        { label: '右侧检查器', icon: 'inspector', checked: S.ui.inspectorOpen, action: ACTIONS.toggleInspector },
        { label: '底部面板', kbd: K('toggleBottom'), icon: 'panelBottom', checked: S.ui.bottomOpen, action: ACTIONS.toggleBottom },
        { sep: true },
        { label: '歌词编辑器', kbd: K('bottomLyrics'), icon: 'lyrics', checked: S.ui.bottomOpen && S.ui.bottomTab === 'lyrics', action: ACTIONS.bottomLyrics },
        { label: '钢琴卷帘', kbd: K('bottomPiano'), icon: 'piano', checked: S.ui.bottomOpen && S.ui.bottomTab === 'piano', action: ACTIONS.bottomPiano },
        { label: '混音台', kbd: K('bottomMixer'), icon: 'mixer', checked: S.ui.bottomOpen && S.ui.bottomTab === 'mixer', action: ACTIONS.bottomMixer },
        { sep: true },
        { label: '波形视图', icon: 'wave', checked: S.view.waveformView === 'wave', action: ACTIONS.viewWave },
        { label: '频谱视图', icon: 'spectrum', checked: S.view.waveformView === 'spectrum', action: ACTIONS.viewSpectrum },
        { label: '放大时间轴', kbd: K('zoomIn'), icon: 'zoomIn', action: ACTIONS.zoomIn },
        { label: '缩小时间轴', kbd: K('zoomOut'), icon: 'zoomOut', action: ACTIONS.zoomOut },
        { label: '适应全曲宽度', kbd: K('zoomFit'), icon: 'fit', action: ACTIONS.zoomFit },
        { label: '播放头自动跟随', icon: 'locate', checked: !!S.view.follow, action: ACTIONS.follow },
        { sep: true },
        { header: '外观主题' },
        { label: '深色', icon: 'moon', checked: effectiveTheme() === 'dark', action: ACTIONS.themeDark },
        { label: '浅色', icon: 'sun', checked: effectiveTheme() === 'light', action: ACTIONS.themeLight },
        { label: '跟随系统', icon: 'settings', checked: (S.settings.theme || 'dark') === 'auto', action: ACTIONS.themeAuto },
        { sep: true },
        { label: '命令面板…', kbd: K('cmdPalette'), icon: 'search', action: ACTIONS.cmdPalette },
        { label: '设置…', kbd: K('settings'), icon: 'settings', action: () => ACTIONS.settings() }
      ]
    },
    settings: {
      label: '设置', items: () => [
        { label: '外观…', icon: 'sun', action: () => ACTIONS.settings('appearance') },
        { label: '编辑与走带…', icon: 'sliders', action: () => ACTIONS.settings('editing') },
        { label: '语音识别与模型管理…', icon: 'mic', action: () => ACTIONS.settings('asr') },
        { label: '快捷键…', icon: 'keyboard', action: () => ACTIONS.settings('shortcuts') },
        { label: '应用接口（API）…', icon: 'key', action: () => MS.sheets.apiSheet() },
        { sep: true },
        { label: '关于 Melody Studio Pro', icon: 'info', action: () => ACTIONS.settings('about') },
        { sep: true },
        { label: '命令面板…', kbd: K('cmdPalette'), icon: 'search', action: ACTIONS.cmdPalette }
      ]
    }
  };

  function effectiveTheme() {
    const t = S.settings.theme || 'dark';
    if (t === 'auto') return (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
    return t;
  }

  const MEN = {
    actions: ACTIONS,
    defs: MENUS,

    init() {
      const bar = U.$('#menubar');
      if (!bar) return;
      const btns = U.$$('.menubar-item', bar);
      for (const btn of btns) {
        const key = btn.dataset.menu;
        const open = () => {
          const def = MENUS[key];
          if (!def) return;
          btn.classList.add('open');
          btn._openMenu = open;
          const pm = MS.popoverMenu(btn, def.items(), { className: 'menubar-menu', onClose: () => { btn.classList.remove('open'); btn._openMenu = null; } });
          pm._owner = btn;
        };
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (btn.classList.contains('open')) { MS.closeMenus(); btn.classList.remove('open'); btn._openMenu = null; return; }
          U.$$('.menubar-item').forEach((b) => b.classList.remove('open'));
          open();
        });
        btn.addEventListener('mouseenter', () => {
          const anyOpen = U.$$('.menubar-item.open').length > 0;
          if (anyOpen && !btn.classList.contains('open')) open();
        });
      }
    },

    run(id, arg) {
      const fn = ACTIONS[id];
      if (fn) { try { return fn(arg); } catch (e) { console.error('action failed', id, e); MS.toast('操作失败：' + (e && e.message ? e.message : e), 'error'); } }
      if (MS.shortcuts && MS.shortcuts.keysOf && MS.shortcuts.keysOf(id).length) return MS.shortcuts.run(id);
      console.warn('unknown action', id);
    },

    /* ------------------------------ 命令面板 ------------------------------ */
    paletteCommands() {
      const out = [];
      const seen = new Set();
      const scList = MS.shortcuts ? MS.shortcuts.list() : [];
      for (const it of scList) {
        const kbd = MS.shortcuts.labelOf(it);
        out.push({ id: 'sc:' + it.id, group: '命令 · ' + (it.group || '通用'), label: it.label, kbd, run: () => MS.shortcuts.run(it.id) });
        seen.add(it.label);
      }
      const extra = [
        ['导出面板…', 'export', 'export', () => MS.sheets.exportSheet()],
        ['读取内嵌歌词（多格式）…', 'readEmbed', 'tag', () => MS.sheets.readEmbeddedSheet()],
        ['写回内嵌歌词到音频…', 'writeBack', 'save', () => MS.sheets.writeBackSheet()],
        ['语音识别 · 音频转歌词…', 'lyricAsr', 'magic', () => MS.app.startASRDlg()],
        ['歌词对齐（模型时间轴 × 内嵌歌词融合）…', 'lyricAlign', 'wave', () => MS.sheets.alignSheet()],
        ['导入歌词 / 字幕文件…', 'importLyric', 'import', () => MS.app.importLyricDialog()],
        ['歌词整体偏移…', 'shiftLyric', 'offset', () => MS.sheets.shiftSheet()],
        ['歌词样式…', 'lyricStyle', 'palette', () => MS.sheets.lyricStyleSheet()],
        ['歌词校验', 'lyricValidate', 'check', () => MS.lyricEditor.showIssues()],
        ['新建 MIDI 片段', 'newMidiClip', 'piano', () => MS.ops.newMidiClip()],
        ['新建音轨分组…', 'newGroup', 'group', () => MS.sheets.newGroupSheet(null)],
        ['一键打包工程（含素材）…', 'package', 'folder', () => MS.exporter.packageProject()],
        ['恢复自动快照…', 'snapshots', 'clock', () => MS.projectIO.snapshotsSheet()],
        ['写回内嵌歌词…', 'writeBack2', 'save', () => MS.sheets.writeBackSheet()],
        ['设置：语音识别与模型…', 'settingsAsr', 'mic', () => MS.sheets.settingsSheet('asr')],
        ['设置：快捷键…', 'settingsKeys', 'keyboard', () => MS.sheets.settingsSheet('shortcuts')],
        ['应用接口（API）…', 'api', 'key', () => MS.sheets.apiSheet()],
        ['关于 Melody Studio Pro', 'about', 'info', () => MS.sheets.settingsSheet('about')]
      ];
      for (const [label, id, icon, run] of extra) out.push({ id: 'ex:' + id, group: '面板 / 工具', label, kbd: '', icon, run });
      return out;
    },

    openCommandPalette() {
      const cmds = this.paletteCommands();
      let filtered = cmds.slice(0, 40);
      let active = 0;
      const input = U.el('input', { class: 'input', placeholder: '输入命令名称，例如：导出 / 分割 / 歌词偏移…', autofocus: 'autofocus', style: { fontSize: '14px', padding: '10px 12px' } });
      input.addEventListener('keydown', (e) => e.stopPropagation());
      const listEl = U.el('div', { class: 'cmdk-list' });
      const render = () => {
        listEl.innerHTML = '';
        if (!filtered.length) { listEl.appendChild(U.el('div', { class: 'empty-state', style: { padding: '18px' }, text: '没有匹配的命令' })); return; }
        filtered.forEach((c, i) => {
          const b = U.el('button', { class: 'cmdk-item' + (i === active ? ' active' : '') }, [
            U.el('span', { class: 'ci-ic', html: MS.icon(c.icon || 'magic', 14) }),
            U.el('span', { class: 'ci-label', text: c.label }),
            c.kbd ? U.el('span', { class: 'kbd', text: c.kbd }) : null,
            U.el('span', { class: 'ci-group', text: c.group })
          ]);
          b.addEventListener('click', () => { sheet.close(); c.run(); });
          listEl.appendChild(b);
        });
        const act = listEl.querySelectorAll('.cmdk-item')[active];
        if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
      };
      const filter = () => {
        const q = input.value.trim().toLowerCase();
        filtered = !q ? cmds.slice(0, 40) : cmds.filter((c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q) || (c.kbd || '').toLowerCase().includes(q)).slice(0, 40);
        active = 0; render();
      };
      input.addEventListener('input', filter);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(filtered.length - 1, active + 1); render(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); render(); }
        else if (e.key === 'Enter') { e.preventDefault(); const c = filtered[active]; if (c) { sheet.close(); c.run(); } }
        else if (e.key === 'Escape') { e.preventDefault(); sheet.close(); }
      });
      const body = U.el('div', {}, [input, listEl]);
      const sheet = MS.sheet({ title: '命令面板', subtitle: '搜索并执行任意命令 · ↑↓ 选择 · Enter 执行', icon: 'search', width: 540, body, className: 'sheet-cmdk' });
      render();
      setTimeout(() => input.focus(), 30);
    }
  };

  MS.menus = MEN;
})();