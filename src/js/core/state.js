/* ============================================================================
 * Melody Studio Pro — 全局状态 / 默认工程模型 / 偏好设置
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;

  const SETTINGS_KEY = 'mspro.settings.v2';
  const TRACK_COLORS = ['#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#64d2ff', '#ffd60a', '#5e5ce6', '#32ade6', '#ac8e68', '#ff6961', '#66d4cf'];
  const LYRIC_COLOR = '#bf5af2';

  const DEFAULT_SETTINGS = {
    theme: 'dark',                 // dark | light | auto
    accent: '#0a84ff',
    snapEnabled: true,
    snapUnit: 'beat',              // beat | sec
    snapDiv: 4,                    // 1/4 beat 细分
    autosaveSec: 60,
    masterVolume: 0.85,
    metronome: false,
    followPlayhead: true,
    waveformView: 'wave',          // wave | spectrum
    asr: { modelPath: '', exePath: '', language: 'zh', threads: 0, prompt: '' },
    export: {
      content: 'mix', format: 'mp3', bitrate: '320k', sampleRate: 44100,
      embedLyrics: true, embedCover: true, lyricMode: 'lrc',   // lrc = USLT/©lyr/LYRICS；lrc+sylt = 同时写 SYLT；ttml = M4A 写 TTML
      stemFormat: 'wav', selectionOnly: true
    },
    shortcuts: {}                  // 自定义快捷键覆盖 { actionId: 'Ctrl+K' }
  };

  const DEFAULT_LYRIC_STYLE = {
    fontFamily: 'PingFang SC',
    fontSize: 30,
    weight: 700,
    color: '#ffffff',
    dim: 0.34,
    highlight: '#ffffff',
    accent: '#fa2d48',
    background: '#0a0a0d',
    align: 'center',
    showTranslation: true,
    karaoke: true,
    blurCover: true,
    lineGap: 1.55
  };

  function loadSettings() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch { saved = {}; }
    const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      if (saved[k] === undefined) continue;
      if (typeof DEFAULT_SETTINGS[k] === 'object' && DEFAULT_SETTINGS[k] !== null && !Array.isArray(DEFAULT_SETTINGS[k])) Object.assign(s[k], saved[k]);
      else s[k] = saved[k];
    }
    // 兼容旧版 v1 设置
    if (saved.theme === undefined && localStorage.getItem('melody.settings.v1')) {
      try { const old = JSON.parse(localStorage.getItem('melody.settings.v1')); if (old.theme) s.theme = old.theme; } catch {}
    }
    return s;
  }

  const state = {
    project: null,
    assets: [],
    projectPath: null,
    projectDir: null,
    dirty: false,
    playing: false,
    recording: false,
    selection: { kind: null, ids: [], trackId: null, lyricId: null },
    view: {
      playhead: 0,
      scrollX: 0,          // 像素（编排区横向滚动）
      scrollY: 0,          // 像素（音轨纵向滚动）
      pxPerSec: 46,
      snap: true,
      snapUnit: 'beat',
      snapDiv: 4,
      waveformView: 'wave',
      follow: true
    },
    ui: {
      theme: 'dark',
      sidebarOpen: true,
      inspectorOpen: true,
      sidebarTab: 'library',     // library | markers
      inspectorTab: 'track',     // track | clip | project
      bottomOpen: true,
      bottomTab: 'lyrics',       // lyrics | piano | mixer
      bottomHeight: 292,
      stageOpen: false,
      librarySearch: ''
    },
    settings: loadSettings(),
    clipboard: null,             // {type:'clips'|'lyrics'|'midi', data}
    asr: { running: false, percent: 0, message: '', modelDownload: null },
    busy: null,                  // { text }
    lastSavedAt: 0
  };

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch {}
  }

  /* ---------------------------- 工厂 ---------------------------- */
  function newTrack(type = 'audio', index = 0, name) {
    const colorIdx = state.project ? state.project.tracks.length : 0;
    return {
      id: U.uid('tr'),
      name: name || (type === 'audio' ? `音频 ${index + 1}` : type === 'midi' ? `MIDI ${index + 1}` : '歌词轨'),
      type,
      color: type === 'lyrics' ? LYRIC_COLOR : TRACK_COLORS[colorIdx % TRACK_COLORS.length],
      muted: false, solo: false, locked: false, armed: false,
      volume: 1, pan: 0,
      height: type === 'lyrics' ? 58 : 88,
      groupId: null,
      instrument: type === 'midi' ? 'piano' : undefined
    };
  }

  function blankProject() {
    const lyricsTrack = newTrack('lyrics', 0, '歌词轨');
    const audioTrack = newTrack('audio', 0, '人声 / 伴奏');
    const project = {
      format: 'melody-studio-pro-project',
      version: 2,
      name: '未命名工程',
      bpm: 120,
      timeSignature: { num: 4, den: 4 },
      key: 'C',
      meta: { title: '', artist: '', album: '', year: String(new Date().getFullYear()), genre: '', comment: '', composer: '', track: '', cover: null },
      lyrics: [],
      lyricMeta: { source: '', format: 'lrc', origin: '' },
      lyricStyle: { ...DEFAULT_LYRIC_STYLE },
      markers: [],
      loop: { enabled: false, start: 0, end: 0 },
      groups: [],
      tracks: [audioTrack, lyricsTrack],
      clips: [],
      midiClips: [],
      masterVolume: 0.85,
      createdAt: new Date().toISOString()
    };
    return project;
  }

  state.defaultLyricStyle = DEFAULT_LYRIC_STYLE;
  state.trackColors = TRACK_COLORS;
  state.lyricColor = LYRIC_COLOR;
  state.newTrack = newTrack;
  state.blankProject = blankProject;
  state.saveSettings = saveSettings;
  state.TRACK_COLORS = TRACK_COLORS;
  state.LYRIC_COLOR = LYRIC_COLOR;
  state.DEFAULT_LYRIC_STYLE = DEFAULT_LYRIC_STYLE;

  MS.state = state;

  /** 当前选中轨道的快捷读取 */
  MS.currentTrack = function () {
    const p = state.project;
    if (!p) return null;
    return p.tracks.find((t) => t.id === state.selection.trackId) || p.tracks[0] || null;
  };

  MS.selectedClips = function () {
    const p = state.project;
    if (!p) return [];
    const ids = state.selection.ids.filter((id) => state.selection.kind === 'clip' || state.selection.kind === 'midi' || state.selection.kind === 'lyric');
    return p.clips.filter((c) => ids.includes(c.id));
  };

  MS.selectedMidiClips = function () {
    const p = state.project;
    if (!p) return [];
    return p.midiClips.filter((c) => state.selection.ids.includes(c.id));
  };

  /** 歌词轨道的 clip 列表（在时间轴上以块显示） */
  MS.lyricClips = function () {
    const p = state.project;
    if (!p) return [];
    return p.lyrics.filter((l) => l.start != null).map((l) => ({
      id: l.id, lyricId: l.id, start: l.start, duration: Math.max(0.3, (l.end != null ? l.end - l.start : 4)), text: l.text, trans: l.trans
    }));
  };
})();