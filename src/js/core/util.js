/* ============================================================================
 * Melody Studio Pro — 核心工具：DOM / 时间格式 / 图标 / 提示 / 模态 Sheet / 菜单 / 弹簧动效
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});

  const U = {
    $: (sel, root) => (root || document).querySelector(sel),
    $$: (sel, root) => Array.from((root || document).querySelectorAll(sel)),

    el(tag, attrs, children) {
      const node = document.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === undefined || v === null || v === false) continue;
          if (k === 'class') node.className = v;
          else if (k === 'html') node.innerHTML = v;
          else if (k === 'text') node.textContent = v;
          else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
          else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
          else if (k === 'dataset') Object.assign(node.dataset, v);
          else if (k === 'value') node.value = v;
          else if (k === 'checked' || k === 'disabled' || k === 'selected') node[k] = !!v;
          else node.setAttribute(k, v === true ? '' : v);
        }
      }
      if (children !== undefined && children !== null) {
        for (const c of Array.isArray(children) ? children : [children]) {
          if (c === null || c === undefined || c === false) continue;
          node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
        }
      }
      return node;
    },

    uid(prefix = 'id') {
      return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    },

    clamp(v, min, max) { return Math.min(max, Math.max(min, v)); },
    round(v, digits = 3) { const p = 10 ** digits; return Math.round(v * p) / p; },
    lerp(a, b, t) { return a + (b - a) * t; },

    /** 00:00.000（withMs=true）或 00:00 */
    fmtTime(sec, withMs = true) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = Math.floor(sec % 60);
      const ms = Math.floor((sec - Math.floor(sec)) * 1000 + 1e-6);
      const base = (h > 0 ? `${h}:` : '') + `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      return withMs ? `${base}.${String(ms).padStart(3, '0')}` : base;
    },

    /** 00:00.00（LRC 两位百分秒） */
    fmtTimeCs(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      const cs = Math.floor((sec - Math.floor(sec)) * 100 + 1e-6);
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    },

    parseTime(str) {
      if (typeof str === 'number') return str;
      if (!str) return 0;
      const parts = String(str).trim().replace(',', '.').split(':');
      let sec = 0;
      for (const p of parts) sec = sec * 60 + parseFloat(p || '0');
      return isFinite(sec) ? sec : 0;
    },

    /** 小节.拍.tick（Logic 风格 LCD） */
    fmtBarsBeats(sec, bpm, ts, withTicks = true) {
      bpm = bpm || 120;
      const num = (ts && ts.num) || 4;
      const beats = sec * (bpm / 60);
      const bar = Math.floor(beats / num) + 1;
      const beat = Math.floor(beats % num) + 1;
      const tick = Math.floor((beats - Math.floor(beats)) * 960);
      return `${bar}.${beat}${withTicks ? '.' + String(tick).padStart(3, '0') : ''}`;
    },

    fmtBytes(n) {
      if (!n) return '0 B';
      const units = ['B', 'KB', 'MB', 'GB'];
      let i = 0;
      while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
      return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
    },

    dbToGain(db) { return Math.pow(10, db / 20); },
    gainToDb(g) { return g <= 0.00001 ? -100 : 20 * Math.log10(g); },

    debounce(fn, ms = 200) {
      let t;
      return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
    },

    throttle(fn, ms = 50) {
      let last = 0, timer = 0;
      return (...args) => {
        const now = Date.now();
        if (now - last >= ms) { last = now; fn(...args); }
        else { clearTimeout(timer); timer = setTimeout(() => { last = Date.now(); fn(...args); }, ms - (now - last)); }
      };
    },

    escapeHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },

    hexToRgb(hex) {
      const h = String(hex || '#888888').replace('#', '');
      const v = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16) || 0;
      return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
    },

    rgba(hex, alpha) {
      const c = U.hexToRgb(hex);
      return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
    },

    mixHex(hex, target, amount) {
      const a = U.hexToRgb(hex), b = U.hexToRgb(target);
      const c = { r: Math.round(U.lerp(a.r, b.r, amount)), g: Math.round(U.lerp(a.g, b.g, amount)), b: Math.round(U.lerp(a.b, b.b, amount)) };
      return '#' + [c.r, c.g, c.b].map((x) => x.toString(16).padStart(2, '0')).join('');
    },

    clampColor(hex) { return /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#0a84ff'; },

    /** 可读性：按背景亮度选择黑/白文字 */
    contrastText(hex) {
      const c = U.hexToRgb(hex);
      const lum = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
      return lum > 0.62 ? '#1d1d1f' : '#ffffff';
    },

    prefersReducedMotion() {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    },

    copyText(text) {
      try { navigator.clipboard.writeText(String(text)); return true; }
      catch { return false; }
    },

    /** 把秒数格式化成「1:23」 */
    fmtDur(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      const m = Math.floor(sec / 60);
      const s = Math.round(sec % 60);
      return `${m}:${String(s).padStart(2, '0')}`;
    },

    /** 解析用户输入的「秒 / mm:ss.xx / 小节」→ 秒；支持 +0.5 / -0.2 相对写法 */
    parseUserTime(input, base, bpm, ts) {
      if (input == null) return NaN;
      let s = String(input).trim();
      if (!s) return NaN;
      const num = ts && ts.num || 4;
      let m;
      if ((m = /^([+-])\s*([\d.]+)$/.exec(s)) && base != null) return base + parseFloat(m[1] + m[2]);
      if ((m = /^([+-])\s*([\d.]+)\s*(?:小节|bar|bars)$/i.exec(s)) && base != null) return base + parseFloat(m[1] + m[2]) * (60 / (bpm || 120)) * num;
      if ((m = /^([+-])\s*([\d.]+)\s*(?:拍|beat|beats)$/i.exec(s)) && base != null) return base + parseFloat(m[1] + m[2]) * (60 / (bpm || 120));
      const bar = /^(\d+)[.:](\d+)(?:[.:](\d+))?$/.exec(s);
      if (bar) {
        const beats = (parseInt(bar[1], 10) - 1) * num + (parseInt(bar[2], 10) - 1) + (bar[3] ? parseInt(bar[3], 10) / (bar[3].length === 1 ? 10 : bar[3].length === 2 ? 100 : 1000) : 0);
        return beats * (60 / (bpm || 120));
      }
      return U.parseTime(s);
    }
  };

  MS.util = U;

  /* ---------------------------- 事件总线 ---------------------------- */
  MS.bus = {
    handlers: {},
    on(evt, fn) { (this.handlers[evt] = this.handlers[evt] || []).push(fn); return () => this.off(evt, fn); },
    off(evt, fn) { const a = this.handlers[evt] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
    emit(evt, data) { (this.handlers[evt] || []).slice().forEach((fn) => { try { fn(data); } catch (e) { console.error('[bus]', evt, e); } }); }
  };

  /* ---------------------------- 图标（SF Symbols 风格的线性图标） ---------------------------- */
  const S = (d, extra = '') => `<path d="${d}" ${extra}/>`;
  const ICONS = {
    /* 走带（实心） */
    play: ['<path d="M8 5.2c0-.9 1-1.5 1.8-1L19 11c.8.5.8 1.6 0 2l-9.2 6.8c-.8.5-1.8-.1-1.8-1z" fill="currentColor" stroke="none"/>', 1],
    pause: ['<rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>', 1],
    stop: ['<rect x="6" y="6" width="12" height="12" rx="2.2" fill="currentColor" stroke="none"/>', 1],
    record: ['<circle cx="12" cy="12" r="6.4" fill="currentColor" stroke="none"/>', 1],
    skipStart: '<path d="M6 5v14"/><path d="M19 6l-9 6 9 6z" fill="currentColor" stroke="none"/>',
    skipEnd: '<path d="M18 5v14"/><path d="M5 6l9 6-9 6z" fill="currentColor" stroke="none"/>',
    rewind: '<path d="M11 6l-7 6 7 6z" fill="currentColor" stroke="none"/><path d="M19 6l-7 6 7 6z" fill="currentColor" stroke="none"/>',
    forward: '<path d="M13 6l7 6-7 6z" fill="currentColor" stroke="none"/><path d="M5 6l7 6-7 6z" fill="currentColor" stroke="none"/>',
    loop: S('M4 10a5 5 0 0 1 5-5h9') + S('M15 2l3.5 3L15 8') + S('M20 14a5 5 0 0 1-5 5H6') + S('M9 22l-3.5-3L9 16'),
    metronome: S('M9.5 3h5l3.2 18H6.3z') + S('M12 7.5l4 6.5') + S('M5 21h14'),
    cycle: S('M4 10a5 5 0 0 1 5-5h9') + S('M15 2l3.5 3L15 8') + S('M20 14a5 5 0 0 1-5 5H6') + S('M9 22l-3.5-3L9 16'),

    /* 通用 */
    wave: S('M2 12h2.5l2-6 3 12 2.6-9 2 6 1.6-3H22'),
    music: S('M9 18V6l10-2v12') + '<circle cx="6.5" cy="18" r="3"/><circle cx="16.5" cy="16" r="3"/>',
    sliders: S('M4 7h9M17 7h3M4 17h3M11 17h9') + '<circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M8 10.5h5M10.5 8v5"/>',
    zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M8 10.5h5"/>',
    fit: S('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'),
    undo: S('M9 7L4 12l5 5') + S('M4 12h10a5.5 5.5 0 0 1 0 11h-3'),
    redo: S('M15 7l5 5-5 5') + S('M20 12H10a5.5 5.5 0 0 0 0 11h3'),
    grid: S('M4 4h16v16H4z') + S('M4 10h16M4 16h16M10 4v16M16 4v16'),
    magnet: S('M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z') + S('M6 8h4M14 8h4'),
    marker: S('M6 21V4h11l-2.5 4.5L17 13H6'),
    envelope: S('M3 12h3l2.5-6 4 12 2.5-6H21'),
    spectrum: S('M4 18V10M8 18V5M12 18v-7M16 18V7M20 18v-5') + S('M3 21h18'),
    plus: S('M12 5v14M5 12h14'),
    minus: S('M5 12h14'),
    group: '<rect x="3" y="4" width="8" height="7.5" rx="1.6"/><rect x="13" y="4" width="8" height="7.5" rx="1.6"/><rect x="8" y="13" width="8" height="7.5" rx="1.6"/>',
    lyrics: S('M5 6h14M5 11h10M5 16h14M5 21h7'),
    text: S('M5 6h14M12 6v13M9 19h6'),
    translate: S('M4 5h8M8 3v2c0 4-1.6 7-4 9M6 9c1.5 2.8 3.6 4.8 6 6') + S('M13 20l4-9 4 9M14.6 17h4.8'),
    folder: S('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'),
    trash: S('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13') + S('M10 11v6M14 11v6'),
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
    scissors: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M7.8 16.2L19 4M16.2 16.2L5 4"/>',
    export: S('M12 3v12') + S('M8 7l4-4 4 4') + S('M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4'),
    import: S('M12 15V3') + S('M8 11l4 4 4-4') + S('M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4'),
    magic: S('M4 20l10-10') + S('M14 4l1.5 3.5L19 9l-3.5 1.5L14 14l-1.5-3.5L9 9l3.5-1.5z') + S('M18.5 15l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8z'),
    sparkles: S('M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z') + S('M19 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z'),
    check: S('M5 12.5l4.5 4.5L19 6.5'),
    palette: S('M12 3a9 9 0 1 0 0 18h1.6a2 2 0 0 0 1.4-3.4 2 2 0 0 1 1.4-3.4H18a3 3 0 0 0 3-3.1A9 9 0 0 0 12 3z') + '<circle cx="7.6" cy="10.2" r="1.1" fill="currentColor"/><circle cx="10.2" cy="6.6" r="1.1" fill="currentColor"/><circle cx="15" cy="7" r="1.1" fill="currentColor"/>',
    chevronDown: S('M6 9l6 6 6-6'),
    chevronRight: S('M9 6l6 6-6 6'),
    chevronLeft: S('M15 6l-6 6 6 6'),
    chevronUp: S('M6 15l6-6 6 6'),
    moon: S('M20 13a8 8 0 1 1-9-9 6 6 0 0 0 9 9z'),
    sun: '<circle cx="12" cy="12" r="4"/>' + S('M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4'),
    piano: '<rect x="3" y="5" width="18" height="14" rx="2.2"/>' + S('M8 5v9M13 5v9M18 5v9'),
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/>' + S('M6 11a6 6 0 0 0 12 0') + S('M12 17v3M9 21h6'),
    save: S('M5 3h11l3 3v15H5z') + S('M8 3v5h7M8 13h8v8H8z'),
    settings: '<circle cx="12" cy="12" r="3"/>' + S('M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1'),
    close: S('M6 6l12 12M18 6L6 18'),
    eye: S('M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z') + '<circle cx="12" cy="12" r="2.6"/>',
    eyeOff: S('M3 3l18 18M10.6 6.2A10 10 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.4 4M6.3 7.9A17 17 0 0 0 2 12s4 6 10 6c1.4 0 2.7-.3 3.9-.8'),
    speaker: S('M4 9h4l5-4v14l-5-4H4z') + S('M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11'),
    lock: '<rect x="5" y="10" width="14" height="10" rx="2.2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    unlock: '<rect x="5" y="10" width="14" height="10" rx="2.2"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>',
    info: '<circle cx="12" cy="12" r="9"/>' + S('M12 8v.01M12 11v6'),
    alert: S('M12 3.5l9 16H3z') + S('M12 9.5v5M12 17.5v.01'),
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>',
    upload: S('M12 17V5M7 10l5-5 5 5M4 19h16'),
    download: S('M12 4v12M7 11l5 5 5-5M4 20h16'),
    split: S('M12 4v5M6 20l6-10 6 10'),
    dots: '<circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    dotsV: '<circle cx="12" cy="6" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="18" r="1.5" fill="currentColor" stroke="none"/>',
    sidebar: '<rect x="3" y="4.5" width="18" height="15" rx="2.6"/><path d="M9.2 4.5v15"/>',
    inspector: '<rect x="3" y="4.5" width="18" height="15" rx="2.6"/><path d="M14.8 4.5v15"/>',
    panelBottom: '<rect x="3" y="4.5" width="18" height="15" rx="2.6"/><path d="M3 13.5h18"/>',
    stage: S('M12 3v10.2') + S('M12 3l5 1.4') + '<circle cx="9.4" cy="15" r="2.8"/>' + S('M17.5 13.5v3M16 15h3'),
    tap: S('M5 12h5l2-7 2.5 14 1.8-7H21'),
    offset: S('M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4'),
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
    headphones: S('M4 15v-3a8 8 0 0 1 16 0v3') + '<rect x="3" y="14" width="4.5" height="6.5" rx="2"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="2"/>',
    volume: S('M4 9.5h3.5L12 5.5v13l-4.5-4H4z') + S('M15.5 9.5a3.5 3.5 0 0 1 0 5'),
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.4"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 14h.01M18 14h.01M9 14h6"/>',
    doc: S('M6 3h8l4 4v14H6z') + S('M14 3v4h4M9 12h6M9 16h6'),
    refresh: S('M20 11a8 8 0 0 0-14.3-4.3L4 8') + S('M4 4v4h4M4 13a8 8 0 0 0 14.3 4.3L20 16') + S('M20 20v-4h-4'),
    locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>' + S('M12 2v3M12 19v3M2 12h3M19 12h3'),
    wand: S('M4 20L14 10M16 4v3M14.5 5.5h3M19 10v2M18 11h2'),
    scissors2: S('M6 4l12 12M18 4L6 16') + '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="18" r="2.2"/>',
    crop: S('M6 3v15h15M3 6h15v15'),
    tempo: '<circle cx="12" cy="13" r="8"/><path d="M12 13l4-5M9 3h6"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2"/>',
    mixer: S('M5 4v16M12 4v16M19 4v16') + '<rect x="3" y="13" width="4" height="3" rx="1" fill="currentColor"/><rect x="10" y="7" width="4" height="3" rx="1" fill="currentColor"/><rect x="17" y="11" width="4" height="3" rx="1" fill="currentColor"/>',
    pencil: S('M4 20h4L19 9l-4-4L4 16z') + S('M13.5 6.5l4 4'),
    playCircle: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z" fill="currentColor" stroke="none"/>',
    stopCircle: '<circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none"/>',
    tag: S('M3 12V4h8l10 10-8 8z') + '<circle cx="7.5" cy="8.5" r="1.4"/>',
    models: '<rect x="4" y="4" width="16" height="6" rx="2"/><rect x="4" y="14" width="16" height="6" rx="2"/>' + S('M8 7h.01M8 17h.01M12 7h5M12 17h5'),
    window: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 1 1 3.8 2.3c-.8.4-1.3 1-1.3 1.9"/><circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none"/>'
  };

  MS.icon = function (name, size, extraClass) {
    const def = ICONS[name] || ICONS.info;
    const isArr = Array.isArray(def);
    const inner = isArr ? def[0] : def;
    const s = size || 18;
    return `<svg class="ic ${extraClass || ''}" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  };

  MS.hydrateIcons = function (root) {
    U.$$('[data-icon]', root || document).forEach((node) => {
      if (node.dataset.iconDone === '1') return;
      const sz = parseInt(node.dataset.iconSize || '0', 10) || (node.classList.contains('icon-btn') ? 16 : 15);
      node.insertAdjacentHTML('afterbegin', MS.icon(node.dataset.icon, sz));
      node.dataset.iconDone = '1';
    });
  };

  /* ---------------------------- Liquid Glass 真折射增强 ---------------------------- */
  let glassRaf = 0;
  MS.queueGlassRefresh = function () {
    if (glassRaf) return;
    glassRaf = requestAnimationFrame(() => {
      glassRaf = 0;
      try { window.LiquidGlassRefraction && window.LiquidGlassRefraction.refresh(); } catch (e) { /* 折射仅作增强，失败不影响功能 */ }
    });
  };
  /** 给动态创建的浮层（菜单 / Sheet / Toast / 打轴条）挂上 data-refract，由 refraction.js 生成位移贴图 */
  MS.enhanceGlass = function (el, { refract = '0.8', bezel = '', blur = '', dispersion = '' } = {}) {
    if (!el) return el;
    if (refract !== false) {
      el.setAttribute('data-refract', String(refract));
      if (bezel !== '') el.setAttribute('data-refract-bezel', String(bezel));
      if (blur !== '') el.setAttribute('data-refract-blur', String(blur));
      if (dispersion !== '') el.setAttribute('data-refract-dispersion', String(dispersion));
      MS.queueGlassRefresh();
    }
    return el;
  };

  /* ---------------------------- Toast（Liquid Glass 胶囊 HUD） ---------------------------- */
  MS.toast = function (msg, type = 'info', ms = 3000) {
    const wrap = U.$('#toast-wrap');
    if (!wrap) return;
    const iconName = type === 'success' ? 'check' : type === 'error' ? 'alert' : type === 'warn' ? 'alert' : 'info';
    while (wrap.children.length >= 4) wrap.firstChild.remove();
    const t = U.el('div', { class: `toast toast-${type}` }, [
      U.el('span', { class: 'toast-ic', html: MS.icon(iconName, 15) }),
      U.el('span', { class: 'toast-msg', text: msg })
    ]);
    wrap.appendChild(t);
    MS.enhanceGlass(t, { refract: '0.9', bezel: '14', blur: '16', dispersion: '0.05' });
    // 触发进入动画
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      t.classList.add('hide');
      setTimeout(() => { t.remove(); MS.queueGlassRefresh(); }, 320);
    }, ms);
  };

  /* ---------------------------- Sheet（macOS 风格模态面板） ---------------------------- */
  MS.sheet = function ({ title, subtitle, icon, body, footer, className = '', width, dismissible = true, onClose }) {
    const root = U.$('#overlay-root');
    const layer = U.el('div', { class: 'sheet-layer' });
    const backdrop = U.el('div', { class: 'sheet-backdrop' });
    const card = U.el('div', { class: `sheet ${className}`, role: 'dialog', 'aria-modal': 'true', style: width ? { width: width + 'px' } : null });
    const head = U.el('div', { class: 'sheet-head' }, [
      U.el('div', { class: 'sheet-title-wrap' }, [
        icon ? U.el('span', { class: 'sheet-icon', html: MS.icon(icon, 20) }) : null,
        U.el('div', null, [
          U.el('div', { class: 'sheet-title', text: title || '' }),
          subtitle ? U.el('div', { class: 'sheet-sub', text: subtitle }) : null
        ])
      ]),
      dismissible ? U.el('button', { class: 'icon-btn sheet-close', html: MS.icon('close', 14), title: '关闭 (Esc)', onclick: () => close() }) : null
    ]);
    const bodyEl = U.el('div', { class: 'sheet-body' });
    if (typeof body === 'string') bodyEl.innerHTML = body;
    else if (body) bodyEl.appendChild(body);
    const footEl = U.el('div', { class: 'sheet-foot' });
    card.append(head, bodyEl);
    if (footer && footer.length) {
      for (const a of footer) {
        const btn = U.el('button', { class: `btn ${a.primary ? 'btn-primary' : a.danger ? 'btn-danger' : 'btn-ghost'}`, text: a.label });
        btn.onclick = async () => {
          const r = a.onClick ? await a.onClick(sheet) : undefined;
          if (r !== false && a.close !== false) close();
        };
        if (a.id) btn.id = a.id;
        footEl.appendChild(btn);
      }
      card.appendChild(footEl);
    }
    card.classList.add('msp-sheet-glass');
    layer.append(backdrop, card);
    root.appendChild(layer);
    root.classList.remove('hidden');
    MS.enhanceGlass(card, { refract: '0.55', bezel: '18', blur: '20', dispersion: '0.03' });
    MS.queueGlassRefresh();

    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      layer.classList.add('closing');
      document.removeEventListener('keydown', onKey, true);
      setTimeout(() => {
        layer.remove();
        if (!root.children.length) root.classList.add('hidden');
        MS.queueGlassRefresh();
        onClose && onClose();
      }, 190);
    }
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissible) { e.stopPropagation(); e.preventDefault(); close(); }
    };
    document.addEventListener('keydown', onKey, true);
    backdrop.addEventListener('mousedown', () => { if (dismissible) close(); });
    MS.stack && MS.stack.push({ close, type: 'sheet' });

    const sheet = {
      el: card, body: bodyEl, footer: footEl, close,
      setFooter(buttons) {
        footEl.innerHTML = '';
        card.appendChild(footEl);
        for (const a of buttons) {
          const btn = U.el('button', { class: `btn ${a.primary ? 'btn-primary' : a.danger ? 'btn-danger' : 'btn-ghost'}`, text: a.label });
          btn.onclick = async () => { const r = a.onClick ? await a.onClick(sheet) : undefined; if (r !== false && a.close !== false) close(); };
          if (a.id) btn.id = a.id;
          footEl.appendChild(btn);
        }
      }
    };
    requestAnimationFrame(() => layer.classList.add('open'));
    return sheet;
  };

  /** 确认对话框 → Promise<boolean> */
  MS.confirm = function (title, message, { danger = false, okText = '确定', cancelText = '取消', icon } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const s = MS.sheet({
        title, icon: icon || (danger ? 'alert' : 'info'), className: 'sheet-slim', width: 420,
        body: U.el('div', { class: 'confirm-msg', text: message }),
        footer: [
          { label: cancelText, onClick: () => { done = true; resolve(false); } },
          { label: okText, primary: !danger, danger, onClick: () => { done = true; resolve(true); } }
        ],
        onClose: () => { if (!done) resolve(false); }
      });
      void s;
    });
  };

  MS.alert = function (title, message) {
    return new Promise((resolve) => {
      let done = false;
      MS.sheet({
        title, icon: 'info', className: 'sheet-slim', width: 420,
        body: U.el('div', { class: 'confirm-msg', text: message }),
        footer: [{ label: '好的', primary: true, onClick: () => { done = true; resolve(true); } }],
        onClose: () => { if (!done) resolve(false); }
      });
    });
  };

  /* ---------------------------- 键盘栈（Esc 优先关闭最上层） ---------------------------- */
  MS.stack = [];

  /* ---------------------------- 右键 / 下拉菜单（支持子菜单） ---------------------------- */
  function buildMenu(items, onPick) {
    const menu = U.el('div', { class: 'menu' });
    for (const it of items) {
      if (it === '-' || it.sep) { menu.appendChild(U.el('div', { class: 'menu-sep' })); continue; }
      if (it.header) { menu.appendChild(U.el('div', { class: 'menu-header', text: it.header })); continue; }
      const row = U.el('button', { class: `menu-item${it.disabled ? ' disabled' : ''}${it.danger ? ' danger' : ''}${it.submenu ? ' has-sub' : ''}` });
      row.appendChild(U.el('span', { class: 'menu-ic', html: it.checked ? MS.icon('check', 14) : (it.icon ? MS.icon(it.icon, 15) : '') }));
      row.appendChild(U.el('span', { class: 'menu-label', text: it.label }));
      if (it.kbd) row.appendChild(U.el('span', { class: 'menu-kbd', text: it.kbd }));
      if (it.submenu) row.appendChild(U.el('span', { class: 'menu-arrow', html: MS.icon('chevronRight', 13) }));
      if (!it.disabled) {
        row.addEventListener('mouseenter', () => {
          // 关闭其它子菜单
          menu.querySelectorAll('.menu-sub').forEach((n) => n.remove());
          row.classList.remove('sub-open');
          if (it.submenu && it.submenu.length) {
            const sub = buildMenu(it.submenu, onPick);
            sub.classList.add('menu-sub');
            row.classList.add('sub-open');
            menu.appendChild(sub);
            MS.enhanceGlass(sub, { refract: '0.7', bezel: '10', blur: '18', dispersion: '0.03' });
            const rr = row.getBoundingClientRect();
            const mr = menu.getBoundingClientRect();
            sub.style.left = mr.width - 4 + 'px';
            sub.style.top = Math.max(0, rr.top - mr.top - 6) + 'px';
            // 防溢出
            requestAnimationFrame(() => {
              const sr = sub.getBoundingClientRect();
              if (sr.bottom > window.innerHeight - 8) sub.style.top = Math.max(0, (window.innerHeight - 8 - sr.height) - mr.top) + 'px';
            });
          }
        });
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          if (it.submenu) return;
          onPick(it);
        });
      }
      menu.appendChild(row);
    }
    return menu;
  }

  function placeFloating(el, x, y) {
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    requestAnimationFrame(() => {
      const r = el.getBoundingClientRect();
      let nx = x, ny = y;
      if (r.right > window.innerWidth - 8) nx = Math.max(8, window.innerWidth - r.width - 8);
      if (r.bottom > window.innerHeight - 8) ny = Math.max(8, window.innerHeight - r.height - 8);
      el.style.left = nx + 'px';
      el.style.top = ny + 'px';
    });
  }

  let floating = null;
  function closeMenus() {
    if (floating) { floating.remove(); floating = null; }
    U.$$('.menu-layer').forEach((n) => n.remove());
  }
  MS.closeMenus = closeMenus;

  MS.contextMenu = function (items, x, y) {
    closeMenus();
    const layer = U.el('div', { class: 'menu-layer' });
    const menu = buildMenu(items, (it) => {
      hide();
      it.action && it.action();
    });
    menu.classList.add('menu-floating');
    layer.appendChild(menu);
    document.body.appendChild(layer);
    MS.enhanceGlass(menu, { refract: '0.85', bezel: '12', blur: '20', dispersion: '0.05' });
    layer.addEventListener('mousedown', (e) => { if (e.target === layer) hide(); });
    placeFloating(menu, x, y);
    function hide() { layer.remove(); if (floating === layer) floating = null; MS.queueGlassRefresh(); }
    floating = layer;
    window.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { hide(); window.removeEventListener('keydown', esc); } });
    window.addEventListener('blur', hide, { once: true });
    return { close: hide };
  };

  /** 以某个元素为锚点弹出菜单（菜单栏 / 下拉按钮） */
  MS.popoverMenu = function (anchor, items, opts = {}) {
    closeMenus();
    const layer = U.el('div', { class: 'menu-layer popover-layer' });
    const menu = buildMenu(items, (it) => {
      hide();
      it.action && it.action();
    });
    menu.classList.add('menu-floating', 'menu-popover');
    if (opts.className) menu.classList.add(opts.className);
    layer.appendChild(menu);
    document.body.appendChild(layer);
    MS.enhanceGlass(menu, { refract: '0.85', bezel: '12', blur: '20', dispersion: '0.05' });
    const r = anchor.getBoundingClientRect();
    if (opts.align === 'center') {
      menu.style.left = Math.round(r.left + r.width / 2 - 100) + 'px';
      menu.style.top = r.bottom + 6 + 'px';
      requestAnimationFrame(() => {
        const mr = menu.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(window.innerWidth - mr.width - 8, r.left + r.width / 2 - mr.width / 2)) + 'px';
        if (mr.bottom > window.innerHeight - 8) menu.style.top = Math.max(8, r.top - mr.height - 6) + 'px';
      });
    } else if (opts.align === 'right') {
      menu.style.left = r.right + 'px';
      menu.style.top = r.bottom + 6 + 'px';
      requestAnimationFrame(() => {
        const mr = menu.getBoundingClientRect();
        menu.style.left = Math.max(8, r.right - mr.width) + 'px';
      });
    } else {
      placeFloating(menu, r.left, r.bottom + 6);
    }
    layer.addEventListener('mousedown', (e) => { if (e.target === layer) hide(); });
    if (anchor.closest('.menubar')) {
      // 菜单栏：悬停到其他顶级菜单时切换
      U.$$('.menubar-item').forEach((btn) => {
        btn._menuHover = () => { if (btn !== anchor && btn._openMenu) { hide(); btn._openMenu(); } };
      });
    }
    function hide() { layer.remove(); if (floating === layer) floating = null; MS.queueGlassRefresh(); if (opts.onClose) opts.onClose(); }
    floating = layer;
    window.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { hide(); window.removeEventListener('keydown', esc); } });
    window.addEventListener('blur', hide, { once: true });
    return { close: hide, el: menu };
  };

  window.addEventListener('mousedown', (e) => {
    if (floating && !e.target.closest('.menu-floating') && !e.target.closest('.menubar-item') && !e.target.closest('[data-keep-menu]')) {
      closeMenus();
    }
  }, true);

  /* ---------------------------- 帧调度（合批重绘） ---------------------------- */
  const frameFns = new Map();
  let frameScheduled = false;
  MS.scheduleFrame = function (key, fn) {
    frameFns.set(key, fn);
    if (frameScheduled) return;
    frameScheduled = true;
    requestAnimationFrame(() => {
      frameScheduled = false;
      const fns = Array.from(frameFns.values());
      frameFns.clear();
      for (const f of fns) { try { f(); } catch (e) { console.error(e); } }
    });
  };

  MS.requestFrame = function (fn) {
    let scheduled = false;
    return () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; fn(); });
    };
  };

  /** 生成可拖拽滑块 */
  MS.bindSlider = function (input, onInput) {
    input.addEventListener('input', () => onInput(parseFloat(input.value)));
    return () => onInput(parseFloat(input.value));
  };
})();