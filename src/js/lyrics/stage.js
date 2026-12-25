/* ============================================================================
 * Melody Studio Pro — 歌词舞台（Apple Music 风格全屏歌词：逐字卡拉OK / 双语 / 模糊封面 / 点击跳转）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;

  const ST = {
    root: null,
    stage: null,
    els: {},
    items: [],
    cur: -1,
    open_: false,
    _inited: false,
    _lastPct: -1,

    init() {
      if (this._inited) return;
      this._inited = true;
      this.root = U.$('#stage-root');
      if (!this.root) return;
      const stage = U.el('div', { class: 'stage', id: 'stage' });
      stage.innerHTML = `
        <div class="stage-bg placeholder" id="stage-bg"></div>
        <div class="stage-tint"></div>
        <div class="stage-grain"></div>
        <div class="stage-top">
          <button class="stage-close" id="stage-close" data-refract="1" data-refract-bezel="16" data-refract-blur="6" data-refract-dispersion="0.06" title="收起歌词舞台 (Esc)">${MS.icon('chevronDown', 18)}</button>
          <div class="stage-track">
            <img class="stage-cover" id="stage-cover" alt="">
            <div class="stage-meta">
              <div class="stage-title" id="stage-title"></div>
              <div class="stage-artist" id="stage-artist"></div>
            </div>
          </div>
          <div class="stage-tools">
            <button class="stage-tool" id="stage-trans" data-refract="1" data-refract-bezel="14" data-refract-blur="6" data-refract-dispersion="0.06">${MS.icon('translate', 14)} 翻译</button>
            <button class="stage-tool" id="stage-kar" data-refract="1" data-refract-bezel="14" data-refract-blur="6" data-refract-dispersion="0.06">${MS.icon('sparkles', 14)} 逐字</button>
            <button class="stage-tool" id="stage-tool-style" data-refract="1" data-refract-bezel="14" data-refract-blur="6" data-refract-dispersion="0.06">${MS.icon('palette', 14)} 样式</button>
          </div>
        </div>
        <div class="stage-lyrics" id="stage-lyrics"><div class="stage-lines" id="stage-lines"></div></div>
        <div class="stage-bottom">
          <div class="stage-progress">
            <span id="sp-cur">0:00</span>
            <div class="sp-bar" id="sp-bar"><i id="sp-fill"></i></div>
            <span id="sp-dur">0:00</span>
          </div>
          <div class="stage-controls">
            <button class="sc-btn" id="sc-prev" title="上一行歌词 (←)">${MS.icon('skipStart', 22)}</button>
            <button class="sc-btn sc-play" id="sc-play" title="播放 / 暂停 (空格)">${MS.icon('play', 24)}</button>
            <button class="sc-btn" id="sc-next" title="下一行歌词 (→)">${MS.icon('skipEnd', 22)}</button>
          </div>
        </div>`;
      this.root.appendChild(stage);
      this.stage = stage;
      MS.queueGlassRefresh && MS.queueGlassRefresh();
      const $ = (s) => stage.querySelector(s);
      this.els = {
        bg: $('#stage-bg'), cover: $('#stage-cover'), title: $('#stage-title'), artist: $('#stage-artist'),
        lyrics: $('#stage-lyrics'), lines: $('#stage-lines'), cur: $('#sp-cur'), dur: $('#sp-dur'),
        bar: $('#sp-bar'), fill: $('#sp-fill'), play: $('#sc-play'), prev: $('#sc-prev'), next: $('#sc-next'),
        btnTrans: $('#stage-trans'), btnKar: $('#stage-kar'), btnStyle: $('#stage-tool-style')
      };

      $('#stage-close').addEventListener('click', () => this.close());
      this.els.play.addEventListener('click', () => { MS.audio.resume().then(() => MS.audio.toggle()); });
      this.els.prev.addEventListener('click', () => this.stepLine(-1));
      this.els.next.addEventListener('click', () => this.stepLine(1));
      this.els.bar.addEventListener('click', (e) => {
        const r = this.els.bar.getBoundingClientRect();
        const ratio = U.clamp((e.clientX - r.left) / r.width, 0, 1);
        MS.timeline.setPlayhead(ratio * Math.max(1, MS.audio.contentEnd()));
      });
      this.els.btnTrans.addEventListener('click', () => {
        const st = S.project.lyricStyle; st.showTranslation = !st.showTranslation;
        this.applyStyle(); MS.app && MS.app.touch();
      });
      this.els.btnKar.addEventListener('click', () => {
        const st = S.project.lyricStyle; st.karaoke = !st.karaoke;
        this.applyStyle(); MS.app && MS.app.touch();
      });
      this.els.btnStyle.addEventListener('click', () => {
        if (MS.sheets && MS.sheets.lyricStyleSheet) MS.sheets.lyricStyleSheet(() => { this.applyStyle(); this.buildLines(); });
      });
      this.els.lines.addEventListener('click', (e) => {
        const el = e.target.closest('.stage-line'); if (!el) return;
        const idx = +el.dataset.i;
        const it = this.items[idx]; if (!it || it.line.start == null) return;
        MS.audio.resume().then(() => {
          MS.timeline.setPlayhead(Math.max(0, it.line.start));
          if (!MS.audio.playing) MS.audio.play(it.line.start);
        });
      });
      stage.addEventListener('wheel', (e) => {
        e.preventDefault();
        const cur = this.items[this.cur];
        if (e.deltaY > 0) this.stepLine(1);
        else if (e.deltaY < 0) this.stepLine(-1);
        void cur;
      }, { passive: false });

      MS.bus.on('tick', (t) => { if (this.open_) this.tick(t); });
      MS.bus.on('playback:pause', () => this.syncPlayIcon());
      MS.bus.on('playback:start', () => this.syncPlayIcon());
      MS.bus.on('playback:stop', () => { this.syncPlayIcon(); if (this.open_) this.tick(0); });
      window.addEventListener('resize', () => { if (this.open_) { this.applyStyle(); this.reposition(); } });
    },

    open() {
      this.init();
      if (!this.stage) return;
      const p = S.project; if (!p) return;
      this.open_ = true;
      S.ui.stageOpen = true;
      this.stage.style.display = '';
      this.applyStyle();
      this.buildLines();
      this.cur = -1;
      requestAnimationFrame(() => {
        this.stage.classList.add('open');
        this.tick(MS.audio.playing ? MS.audio.time() : S.view.playhead, true);
      });
      this.syncPlayIcon();
      MS.bus.emit('stage:open');
    },

    close() {
      if (!this.open_) return;
      this.open_ = false;
      S.ui.stageOpen = false;
      this.stage.classList.remove('open');
      MS.bus.emit('stage:close');
      if (document.activeElement && this.stage.contains(document.activeElement)) document.activeElement.blur();
    },

    toggle() { if (this.open_) this.close(); else this.open(); },

    syncPlayIcon() {
      if (!this.els.play) return;
      this.els.play.innerHTML = MS.icon(MS.audio.playing ? 'pause' : 'play', 24);
    },

    applyStyle() {
      const p = S.project; if (!p || !this.stage) return;
      const st = p.lyricStyle || S.DEFAULT_LYRIC_STYLE;
      const scale = U.clamp(window.innerWidth / 1440, 0.72, 1.18);
      this.stage.classList.toggle('karaoke', st.karaoke !== false);
      this.stage.classList.toggle('show-trans', st.showTranslation !== false);
      this.stage.classList.toggle('no-motion', U.prefersReducedMotion());
      this.stage.style.setProperty('--sl-size', Math.round((st.fontSize || 30) * scale) + 'px');
      this.stage.style.setProperty('--sl-weight', String(st.weight || 700));
      this.stage.style.setProperty('--sl-color', st.color || '#ffffff');
      this.stage.style.setProperty('--sl-hl', st.highlight || '#ffffff');
      this.stage.style.setProperty('--sl-gap', String(st.lineGap || 1.55));
      this.stage.style.setProperty('--sl-align', st.align || 'center');
      this.stage.style.setProperty('--stage-bg', st.background || '#08080a');
      this.stage.style.fontFamily = `"${st.fontFamily || 'PingFang SC'}", -apple-system, "SF Pro Display", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif`;
      this.els.btnTrans.classList.toggle('on', st.showTranslation !== false);
      this.els.btnKar.classList.toggle('on', st.karaoke !== false);

      // 封面 + 曲目信息
      const meta = p.meta || {};
      const cover = meta.cover;
      if (cover) {
        this.els.bg.style.backgroundImage = `url("${cover}")`;
        this.els.bg.classList.remove('placeholder');
        this.els.cover.src = cover; this.els.cover.classList.add('has-cover');
      } else {
        this.els.bg.style.backgroundImage = ''; this.els.bg.classList.add('placeholder');
        this.els.cover.removeAttribute('src'); this.els.cover.classList.remove('has-cover');
      }
      const title = meta.title || p.name || '未命名歌曲';
      const artist = meta.artist || meta.albumArtist || '';
      this.els.title.textContent = title;
      this.els.artist.textContent = artist || (meta.album || '');
    },

    buildLines() {
      const p = S.project; if (!p || !this.stage) return;
      const lines = MS.lyricFmt.sorted(p.lyrics || []);
      const st = p.lyricStyle || {};
      this.items = [];
      this.cur = -1;
      if (!lines.length) {
        this.els.lines.innerHTML = `<div class="stage-empty"><b>还没有歌词</b><span>收起舞台后，在下方歌词编辑器里添加、导入或识别歌词，再回到这里欣赏逐字同步效果</span></div>`;
        return;
      }
      const html = [];
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        let mainHtml;
        const hasWords = (st.karaoke !== false) && l.words && l.words.length > 1;
        if (hasWords) {
          mainHtml = l.words.map((w) => `<span class="w">${U.escapeHtml(w.text)}</span>`).join('');
        } else {
          mainHtml = `<span class="w plainfill">${U.escapeHtml(l.text || '') || '&nbsp;'}</span>`;
        }
        const cls = ['stage-line'];
        if (l.bg) cls.push('bg-line');
        if (l.start == null) cls.push('untimed');
        html.push(`<div class="${cls.join(' ')}" data-i="${i}"${l.bg ? ' style="opacity:.42;font-style:italic"' : ''}>
            <div class="sl-main">${mainHtml}</div>
            ${l.trans ? `<div class="sl-trans has">${U.escapeHtml(l.trans)}</div>` : ''}
          </div>`);
        this.items.push({ line: l, timed: l.start != null });
      }
      this.els.lines.innerHTML = html.join('');
      const els = this.els.lines.querySelectorAll('.stage-line');
      for (let i = 0; i < els.length; i++) { this.items[i].el = els[i]; this.items[i].words = els[i].querySelectorAll('.w'); }
      this.els.dur.textContent = U.fmtDur(Math.max(1, MS.audio.contentEnd()));
      this.cur = -1;
      this.els.lines.style.transition = 'none';
      this.els.lines.style.transform = 'translateY(0px)';
      this.reposition();
    },

    reposition() {
      if (!this.els.lyrics) return;
      const vh = this.els.lyrics.clientHeight;
      const mid = vh * 0.40;
      const idx = this.cur >= 0 ? this.cur : this.findIndex(MS.audio.playing ? MS.audio.time() : S.view.playhead);
      const it = this.items[idx];
      let y = mid - 40;
      if (it && it.el) y = mid - (it.el.offsetTop + it.el.offsetHeight / 2);
      this.els.lines.style.transform = `translateY(${Math.round(y)}px)`;
    },

    findIndex(t) {
      // 返回当前时间所在（或刚过）的歌词行下标
      let idx = -1;
      for (let i = 0; i < this.items.length; i++) {
        const l = this.items[i].line;
        if (l.start == null) continue;
        if (l.start <= t + 0.02) {
          if (l.bg) { if (idx < 0) idx = i; continue; }
          idx = i;
        } else break;
      }
      return idx;
    },

    tick(t, force) {
      if (!this.open_ || !this.stage) return;
      const p = S.project; if (!p) return;
      // 进度
      const dur = Math.max(1, MS.audio.contentEnd());
      const pct = U.clamp(t / dur, 0, 1) * 100;
      if (Math.abs(pct - this._lastPct) > 0.05 || force) { this._lastPct = pct; this.els.fill.style.width = pct.toFixed(2) + '%'; }
      const curTxt = U.fmtDur(t);
      if (this.els.cur.textContent !== curTxt) this.els.cur.textContent = curTxt;

      const idx = this.findIndex(t);
      if (idx !== this.cur || force) {
        this.cur = idx;
        for (let i = 0; i < this.items.length; i++) {
          const it = this.items[i]; if (!it.el) continue;
          it.el.classList.toggle('active', i === idx);
          it.el.classList.toggle('passed', i < idx);
          it.el.classList.toggle('near', i === idx + 1);
        }
        // 需要等 active 类生效后才有缩放尺寸，用 rAF 重新定位一次
        this.reposition();
        requestAnimationFrame(() => { if (this.open_ && this.cur === idx) this.reposition(); });
      }

      // 逐字 / 整行 填充
      const it = this.items[idx];
      if (!it || !it.el) return;
      const l = it.line;
      const st = p.lyricStyle || {};
      if (st.karaoke === false) return;
      if (l.words && l.words.length > 1) {
        for (let wi = 0; wi < l.words.length; wi++) {
          const w = l.words[wi]; const el = it.words[wi]; if (!el) continue;
          const s = (l.start || 0) + (w.t || 0);
          const d = Math.max(0.02, w.d || 0.1);
          const prog = t >= s + d ? 1 : t <= s ? 0 : (t - s) / d;
          if (prog >= 1) { el.classList.add('done'); el.style.removeProperty('--w-p'); }
          else { el.classList.remove('done'); el.style.setProperty('--w-p', (prog * 100).toFixed(1) + '%'); }
        }
      } else {
        const el = it.words[0]; if (!el) return;
        const s = l.start || 0;
        let e = l.end != null && l.end > s ? l.end : null;
        if (e == null) {
          const nx = this.items.slice(idx + 1).find((x) => x.line.start != null);
          e = nx ? nx.line.start : s + 4;
        }
        const prog = U.clamp((t - s) / Math.max(0.2, e - s), 0, 1);
        if (prog >= 1) { el.classList.add('done'); el.style.removeProperty('--w-p'); }
        else { el.classList.remove('done'); el.style.setProperty('--w-p', (prog * 100).toFixed(1) + '%'); }
      }
    },

    stepLine(dir) {
      const t = MS.audio.playing ? MS.audio.time() : S.view.playhead;
      const timedIdx = [];
      for (let i = 0; i < this.items.length; i++) if (this.items[i].line.start != null && !this.items[i].line.bg) timedIdx.push(i);
      if (!timedIdx.length) return;
      const cur = this.findIndex(t);
      let pos = timedIdx.findIndex((i) => i >= cur);
      if (pos < 0) pos = timedIdx.length - 1;
      let target = cur < 0 ? 0 : dir > 0 ? (pos + 1 < timedIdx.length ? pos + 1 : timedIdx.length - 1) : (pos - 1 >= 0 ? pos - 1 : 0);
      const it = this.items[timedIdx[target]];
      if (!it) return;
      MS.timeline.setPlayhead(it.line.start);
      if (MS.audio.playing) MS.audio.play(it.line.start);
    },

    /** 歌词/样式变化时调用（编辑器会通过 scheduleFrame 触发） */
    sync() {
      if (!this.open_) return;
      this.applyStyle();
      this.buildLines();
      this.tick(MS.audio.playing ? MS.audio.time() : S.view.playhead, true);
    }
  };

  MS.stage = ST;
})();