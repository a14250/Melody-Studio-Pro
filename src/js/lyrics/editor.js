/* ============================================================================
 * Melody Studio Pro — 歌词编辑器（逐行时间戳 / 翻译 / 逐字 / 打轴模式 / 校验 / 工具条）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const F = MS.lyricFmt;

  const SOURCE_LABEL = {
    manual: '手动录入', import: '导入文件', embed: '内嵌歌词', asr: '语音识别', align: '歌词对齐', project: '工程'
  };

  const ED = {
    els: {},
    rows: null,
    issues: [],
    current: null,
    _inited: false,
    _editLine: null,
    tap: { on: false, index: 0, phase: 0 },
    _tapEl: null,

    init() {
      if (this._inited) return;
      this._inited = true;
      const $ = U.$;
      this.els = {
        page: $('#lyric-editor'), rows: $('#lyric-rows'), empty: $('#lyric-empty'),
        source: $('#ly-source'), sourceLabel: $('#ly-source-label'), issueCount: $('#ly-issue-count'),
        validate: $('#ly-validate'), tapBtn: $('#ly-tap'), addBtn: $('#ly-add')
      };
      this.rows = this.els.rows;
      this.bindToolbar();
      this.bindRows();
      MS.bus.on('tick', (t) => this.onTick(t));
      MS.bus.on('playback:stop', () => this.onTick(0));
      MS.bus.on('playhead', (t) => this.onTick(t));
    },

    /* ------------------------------ 工具条 ------------------------------ */
    bindToolbar() {
      const $ = U.$;
      const on = (sel, fn) => { const el = $(sel); if (el) el.addEventListener('click', fn); };
      on('#ly-import', (e) => MS.popoverMenu(e.currentTarget, [
        { label: '导入歌词 / 字幕文件…', icon: 'import', action: () => MS.app.importLyricDialog() },
        { label: '粘贴歌词文本…', icon: 'copy', action: () => MS.sheets.pasteLyricSheet() },
        { label: '从音频文件读取内嵌歌词…', icon: 'tag', action: () => MS.sheets.readEmbeddedSheet() },
        { header: '支持 LRC · 增强 LRC · SRT · VTT · TTML · YRC · QRC · KRC · TXT · ASS' }
      ]));
      on('#ly-read-embed', () => MS.sheets.readEmbeddedSheet());
      on('#ly-asr', () => MS.app.startASRDlg());
      on('#ly-align', () => MS.sheets.alignSheet());
      on('#ly-add', () => this.addLineAtPlayhead());
      on('#ly-tap', () => this.toggleTap());
      on('#ly-shift', () => MS.sheets.shiftSheet());
      on('#ly-words', () => this.autoWords());
      on('#ly-validate', (e) => this.showIssues(e.currentTarget));
      on('#ly-clear', () => this.clearAll());
      on('#ly-writeback', () => MS.sheets.writeBackSheet());
      on('#ly-export', (e) => MS.popoverMenu(e.currentTarget, [
        { label: 'LRC 歌词（.lrc）', icon: 'lyrics', action: () => MS.exporter.exportLyric('lrc') },
        { label: '增强 LRC · A2 逐字（.lrc）', icon: 'sparkles', action: () => MS.exporter.exportLyric('a2') },
        { label: 'SRT 字幕（.srt）', icon: 'text', action: () => MS.exporter.exportLyric('srt') },
        { label: 'WebVTT 字幕（.vtt）', icon: 'text', action: () => MS.exporter.exportLyric('vtt') },
        { label: 'TTML 逐字歌词（.ttml）', icon: 'lyrics', action: () => MS.exporter.exportLyric('ttml') },
        { label: '网易云 YRC（.yrc）', icon: 'lyrics', action: () => MS.exporter.exportLyric('yrc') },
        { label: 'QQ 音乐 QRC 明文（.qrc）', icon: 'lyrics', action: () => MS.exporter.exportLyric('qrc') },
        { label: '纯文本（.txt）', icon: 'text', action: () => MS.exporter.exportLyric('txt') }
      ], { align: 'center' }));
      on('#ly-style', () => MS.sheets.lyricStyleSheet());
      on('#ly-stage', () => MS.stage.open());
      on('#ly-more', (e) => MS.popoverMenu(e.currentTarget, [
        { label: '按时间排序', icon: 'clock', action: () => this.sortLines() },
        { label: '补齐 / 修正结束时间', icon: 'check', action: () => this.fillEndsNow() },
        { label: '为全部行自动逐字', icon: 'magic', action: () => this.autoWords(true) },
        { label: '删除未定时的空行', icon: 'trash', action: () => this.cleanEmpty() },
        '-',
        { label: '清空全部歌词', icon: 'trash', danger: true, action: () => this.clearAll() }
      ], { align: 'right' }));
    },

    /* ------------------------------ 列表渲染 ------------------------------ */
    lines() { return S.project ? S.project.lyrics : []; },

    sortedLines() { return F.sorted(this.lines()); },

    render() {
      this.init();
      const p = S.project;
      if (!p) return;
      const lines = this.lines();
      const has = lines.length > 0;
      if (this.els.empty) this.els.empty.classList.toggle('hidden', has);
      // 空状态按钮（首次 gen 时绑定）
      if (this.els.empty && !this.els.empty.dataset.bound) {
        this.els.empty.dataset.bound = '1';
        this.els.empty.innerHTML = `
          <div class="le-card">
            <div class="le-ic">${MS.icon('lyrics', 24)}</div>
            <h3>还没有歌词</h3>
            <p>手动逐行录入，或用本地 AI 识别音频人声自动生成带时间轴的歌词；也可以直接读取音频文件里内嵌的 LRC / USLT / SYLT / ©lyr / Vorbis 歌词，或导入 LRC、SRT、VTT、TTML、YRC、QRC、KRC 等格式。</p>
            <div class="le-actions">
              <button class="btn btn-primary btn-sm" data-act="add">${MS.icon('plus', 14)} 手动添加第一行</button>
              <button class="btn btn-sm" data-act="asr">${MS.icon('magic', 14)} 语音识别生成</button>
              <button class="btn btn-sm" data-act="align">${MS.icon('wave', 14)} 歌词对齐</button>
              <button class="btn btn-sm" data-act="embed">${MS.icon('tag', 14)} 读取内嵌歌词</button>
              <button class="btn btn-sm" data-act="import">${MS.icon('import', 14)} 导入歌词文件</button>
            </div>
          </div>`;
        this.els.empty.addEventListener('click', (e) => {
          const b = e.target.closest('[data-act]'); if (!b) return;
          const act = b.dataset.act;
          if (act === 'add') this.addLineAtPlayhead();
          else if (act === 'asr') MS.app.startASRDlg();
          else if (act === 'align') MS.sheets.alignSheet();
          else if (act === 'embed') MS.sheets.readEmbeddedSheet();
          else if (act === 'import') MS.app.importLyricDialog();
        });
      }
      this.issues = F.validate(lines);
      const bad = new Map();
      for (const it of this.issues) if (it.lineId && it.level !== 'info') bad.set(it.lineId, (bad.get(it.lineId) || []).concat(it.message));
      const list = this.sortedLines();
      const html = [];
      for (let i = 0; i < list.length; i++) {
        const l = list[i];
        const isSel = S.selection.kind === 'lyric' && (S.selection.lyricId === l.id || (S.selection.ids || []).includes(l.id));
        const msg = bad.get(l.id);
        const cls = ['ly-row'];
        if (isSel) cls.push('selected');
        if (this.current === l.id) cls.push('current');
        if (l.bg) cls.push('bg-line');
        if (msg) cls.push('invalid');
        const startV = l.start == null ? '' : U.fmtTimeCs(l.start);
        const endV = l.end == null ? '' : U.fmtTimeCs(l.end);
        let wordsHtml = '';
        if (l.words && l.words.length) {
          const isKar = l.words.length > 1;
          wordsHtml = '<div class="ly-words-row">' + l.words.map((w, wi) =>
            `<span class="word-chip${isKar ? ' karaoke' : ''}" data-word="${wi}" title="点击跳转到该字 (${(w.t || 0).toFixed(2)}s · 时长 ${(w.d || 0).toFixed(2)}s)">${U.escapeHtml(w.text)}<em>${((l.start || 0) + (w.t || 0)).toFixed(2)}</em></span>`
          ).join('') + '</div>';
        }
        html.push(`<div class="${cls.join(' ')}" data-id="${l.id}" title="${msg ? U.escapeHtml(msg.join('\n')) : ''}">
          <span class="lc-idx" title="点击定位到该行">${i + 1}${l.bg ? `<br><span style="font-size:9px;color:var(--purple)">BG</span>` : ''}</span>
          <input class="input time-input lc-start${l.start == null ? ' missing' : ''}" data-field="start" placeholder="--:--.--" value="${startV}" title="开始时间：mm:ss.cc / 秒 / +0.5（相对） / 4.2（小节.拍）">
          <input class="input time-input lc-end${l.end == null ? ' missing' : ''}" data-field="end" placeholder="--:--.--" value="${endV}" title="结束时间（留空则顺延到下一行）">
          <div class="lc-text-wrap">
            <input class="ly-text" data-field="text" placeholder="输入歌词…" value="${U.escapeHtml(l.text || '')}" maxlength="200">
            ${wordsHtml}
          </div>
          <input class="ly-trans" data-field="trans" placeholder="翻译（可选，双语）" value="${U.escapeHtml(l.trans || '')}" maxlength="200">
          <div class="lc-ops">
            <button class="icon-btn danger" data-op="del" title="删除此行">${MS.icon('trash', 14)}</button>
            <button class="icon-btn" data-op="play" title="从本行开始播放">${MS.icon('play', 14)}</button>
            <button class="icon-btn" data-op="setStart" title="将开始时间设为播放头 (Ctrl+Enter)">${MS.icon('locate', 14)}</button>
            <button class="icon-btn" data-op="setEnd" title="将结束时间设为播放头 (Ctrl+Shift+Enter)">${MS.icon('stopCircle', 14)}</button>
            <button class="icon-btn" data-op="words" title="按字符均分生成逐字时间">${MS.icon('magic', 14)}</button>
          </div>
        </div>`);
      }
      this.rows.innerHTML = html.join('');
      this.updateToolbar();
      this.updateSourceChip();
      MS.scheduleFrame('lyric-stage', () => MS.stage && MS.stage.sync && MS.stage.sync());
    },

    updateToolbar() {
      if (this.els.issueCount) {
        const n = this.issues.filter((i) => i.level !== 'info').length;
        this.els.issueCount.textContent = String(n);
        this.els.issueCount.classList.toggle('hidden', n === 0);
      }
      if (this.els.tapBtn) this.els.tapBtn.classList.toggle('btn-primary', this.tap.on);
      if (this.els.validate) this.els.validate.title = this.issues.length ? this.issues.slice(0, 6).map((i) => i.message).join('\n') : '歌词时间戳未发现冲突';
    },

    updateSourceChip() {
      const meta = (S.project && S.project.lyricMeta) || {};
      const key = meta.source || 'manual';
      const srcName = meta.origin || '';
      const label = (SOURCE_LABEL[key] || '手动录入') + (srcName ? ' · ' + srcName : '');
      if (this.els.sourceLabel) this.els.sourceLabel.textContent = label;
      if (this.els.source) {
        const color = key === 'asr' ? '#30d158' : key === 'embed' ? '#ff9f0a' : key === 'import' ? '#64d2ff' : '#bf5af2';
        this.els.source.style.setProperty('--dot', color);
        const dot = this.els.source.querySelector('.dot'); if (dot) dot.style.background = color;
      }
    },

    /* ------------------------------ 行内事件（委托） ------------------------------ */
    bindRows() {
      const root = this.rows;
      if (!root) return;
      const lineOf = (target) => {
        const row = target.closest('.ly-row'); if (!row) return null;
        return this.lines().find((l) => l.id === row.dataset.id) || null;
      };
      root.addEventListener('focusin', (e) => {
        const t = e.target;
        const l = lineOf(t); if (!l) return;
        if (t.matches('input')) {
          if (this._editLine !== l.id) { this._editLine = l.id; MS.app && MS.app.checkpoint('编辑歌词'); }
          MS.app && MS.app.selectLyric(l.id, { reveal: false, silent: true });
        }
      });
      root.addEventListener('focusout', () => {
        setTimeout(() => {
          if (!root.contains(document.activeElement)) {
            if (this._editLine) { this._editLine = null; MS.app && MS.app.touch(); }
            this.softValidate();
          }
        }, 0);
      });
      const onEdit = (e) => {
        const t = e.target;
        const l = lineOf(t); if (!l) return;
        const field = t.dataset.field;
        if (field === 'text') {
          l.text = t.value;
          if (l.words && l.words.length) {
            l.words = [];
            const wr = t.closest('.lc-text-wrap').querySelector('.ly-words-row');
            if (wr) wr.remove();
          }
          this.scheduleTouch();
        } else if (field === 'trans') {
          l.trans = t.value;
          this.scheduleTouch();
        } else if (field === 'start' || field === 'end') {
          const v = this.parseTimeInput(t.value, field === 'start' ? l.start : l.end);
          if (t.value.trim() === '') {
            if (field === 'end') { l.end = null; t.classList.add('missing'); }
            return;
          }
          if (isNaN(v)) { t.classList.add('invalid'); return; }
          t.classList.remove('invalid');
          if (field === 'start') { l.start = Math.max(0, U.round(v, 3)); t.value = U.fmtTimeCs(l.start); t.classList.remove('missing'); }
          else { l.end = Math.max(0, U.round(v, 3)); t.value = U.fmtTimeCs(l.end); t.classList.remove('missing'); }
          this.scheduleTouch();
        }
      };
      root.addEventListener('input', onEdit);
      root.addEventListener('change', (e) => {
        const t = e.target;
        if (!t.matches('.time-input')) return;
        const l = lineOf(t); if (!l) return;
        onEdit(e);
        this.softValidate();
        const row = t.closest('.ly-row');
        if (row) row.querySelectorAll('.time-input').forEach((inp) => {
          const fld = inp.dataset.field;
          const v = fld === 'start' ? l.start : l.end;
          inp.value = v == null ? '' : U.fmtTimeCs(v);
          inp.classList.toggle('missing', v == null);
        });
      });
      root.addEventListener('keydown', (e) => {
        const t = e.target;
        const row = t.closest('.ly-row'); if (!row) return;
        const l = lineOf(t); if (!l) return;
        if (e.key === 'Enter' && t.matches('.ly-text, .ly-trans')) {
          e.preventDefault();
          if (e.metaKey || e.ctrlKey) {
            if (e.shiftKey) { l.end = U.round(MS.audio.time(), 3); t.title = ''; MS.app && MS.app.touch(); this.refreshRow(l.id); }
            else { l.start = U.round(MS.audio.time(), 3); MS.app && MS.app.touch(); this.refreshRow(l.id); }
            return;
          }
          if (t.matches('.ly-trans')) {
            const next = row.nextElementSibling;
            const inp = next && next.querySelector('.ly-text'); if (inp) inp.focus();
            return;
          }
          this.addLineAfter(l.id);
          return;
        }
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && t.matches('.ly-text')) {
          e.preventDefault();
          const sib = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
          const inp = sib && sib.querySelector(t.dataset.field === 'trans' ? '.ly-trans' : '.ly-text');
          if (inp) { inp.focus(); inp.select && inp.select(); }
        }
      });
      root.addEventListener('click', (e) => {
        const opBtn = e.target.closest('[data-op]');
        const row = e.target.closest('.ly-row'); if (!row) return;
        const l = this.lines().find((x) => x.id === row.dataset.id); if (!l) return;
        if (opBtn) {
          e.preventDefault(); e.stopPropagation();
          this.rowOp(opBtn.dataset.op, l);
          return;
        }
        const wc = e.target.closest('.word-chip');
        if (wc) {
          const w = l.words[+wc.dataset.word];
          if (w) MS.timeline.setPlayhead(Math.max(0, (l.start || 0) + (w.t || 0)), { reveal: true });
          return;
        }
        if (e.target.closest('.lc-idx')) {
          if (l.start != null) MS.timeline.setPlayhead(l.start, { reveal: true });
          MS.app && MS.app.selectLyric(l.id, { reveal: false, silent: true });
          return;
        }
        if (e.target.matches('.ly-row')) MS.app && MS.app.selectLyric(l.id, { reveal: false, silent: true });
      });
      root.addEventListener('contextmenu', (e) => {
        const row = e.target.closest('.ly-row'); if (!row) return;
        if (e.target.closest('input')) return;
        const l = this.lines().find((x) => x.id === row.dataset.id); if (!l) return;
        e.preventDefault();
        MS.contextMenu([
          { label: '从本行开始播放', icon: 'play', action: () => this.rowOp('play', l) },
          { label: '开始时间 = 播放头', icon: 'locate', action: () => this.rowOp('setStart', l) },
          { label: '结束时间 = 播放头', icon: 'stopCircle', action: () => this.rowOp('setEnd', l) },
          '-',
          { label: '在下方插入空行', icon: 'plus', action: () => this.addLineAfter(l.id) },
          { label: l.bg ? '取消背景歌词(BG)' : '设为背景歌词(BG)', icon: 'text', action: () => { MS.app && MS.app.checkpoint('切换背景歌词'); if (l.bg) delete l.bg; else l.bg = true; MS.app && MS.app.touch(); this.render(); } },
          { label: l.words && l.words.length ? '清除逐字时间' : '按字符生成逐字时间', icon: 'magic', action: () => { MS.app && MS.app.checkpoint('逐字时间'); l.words = l.words && l.words.length ? [] : F.splitWordsByChars(l); MS.app && MS.app.touch(); this.render(); } },
          '-',
          { label: '复制歌词文本', icon: 'copy', action: () => { U.copyText(l.text + (l.trans ? '\n' + l.trans : '')); MS.toast('已复制', 'success', 1400); } },
          { label: '删除此行', icon: 'trash', danger: true, action: () => this.rowOp('del', l) }
        ], e.clientX, e.clientY);
      });
    },

    parseTimeInput(str, base) {
      let s = String(str || '').trim();
      if (!s) return NaN;
      let m;
      if ((m = /^([+-])\s*([\d.]+)$/.exec(s))) return (base == null ? 0 : base) + parseFloat(m[1] + m[2]);
      if (/^\d+:\d+(?:[.:]\d+)?$/.test(s)) {
        const parts = s.replace(',', '.').split(/[:.]/);
        // mm:ss.cc 或 mm:ss:cc
        if (parts.length === 2) return parseInt(parts[0], 10) * 60 + parseFloat(parts[1]);
        if (parts.length === 3) {
          // 可能是 mm:ss.cc 或 m:ss.cc? 用冒号/点混合：前两段必为分秒
          return parseInt(parts[0], 10) * 60 + parseFloat(parts[1] + '.' + parts[2]);
        }
        if (parts.length === 4) return parseInt(parts[0], 10) * 60 + parseFloat(parts[1] + '.' + parts[2] + parts[3]);
      }
      const v = parseFloat(s);
      return isNaN(v) ? NaN : v;
    },

    rowOp(op, l) {
      const p = S.project;
      if (op === 'del') {
        MS.app && MS.app.checkpoint('删除歌词行');
        p.lyrics = p.lyrics.filter((x) => x.id !== l.id);
        if (S.selection.lyricId === l.id) MS.app && MS.app.clearSelection();
        MS.app && MS.app.touch();
        this.render();
        return;
      }
      if (op === 'play') {
        MS.audio.resume().then(() => {
          MS.audio.seek(Math.max(0, (l.start == null ? MS.audio.time() : l.start) - 0.35));
          if (!MS.audio.playing) MS.audio.play();
        });
        return;
      }
      if (op === 'setStart' || op === 'setEnd') {
        const t = U.round(MS.audio.time(), 3);
        MS.app && MS.app.checkpoint(op === 'setStart' ? '设置开始时间' : '设置结束时间');
        if (op === 'setStart') { l.start = t; if (l.end != null && l.end <= l.start + 0.05) l.end = U.round(l.start + 2, 3); }
        else { l.end = Math.max(t, (l.start || 0) + 0.05); if (l.start == null) l.start = Math.round(Math.max(0, t - 2) * 1000) / 1000; }
        // 保持时间顺序：重排
        p.lyrics = F.sorted(p.lyrics);
        MS.app && MS.app.touch();
        this.render();
        this.refreshRow(l.id);
        return;
      }
      if (op === 'words') {
        MS.app && MS.app.checkpoint('逐字时间');
        if (l.words && l.words.length) l.words = []; else l.words = F.splitWordsByChars(l);
        MS.app && MS.app.touch();
        this.render();
      }
    },

    softValidate() {
      const lines = this.lines();
      this.issues = F.validate(lines);
      const bad = new Map();
      for (const it of this.issues) if (it.lineId && it.level !== 'info') bad.set(it.lineId, (bad.get(it.lineId) || []).concat(it.message));
      U.$$('.ly-row', this.rows).forEach((row) => {
        const msg = bad.get(row.dataset.id);
        row.classList.toggle('invalid', !!msg);
        row.title = msg ? msg.join('\n') : '';
      });
      this.updateToolbar();
    },

    scheduleTouch() {
      if (this._touchTimer) return;
      this._touchTimer = setTimeout(() => {
        this._touchTimer = 0;
        MS.app && MS.app.touch();
        this.softValidate();
      }, 260);
    },

    refreshRow(id) {
      const l = this.lines().find((x) => x.id === id); if (!l) return;
      const row = this.rows && this.rows.querySelector(`.ly-row[data-id="${id}"]`); if (!row) return;
      const si = row.querySelector('.lc-start'), ei = row.querySelector('.lc-end');
      if (si && document.activeElement !== si) { si.value = l.start == null ? '' : U.fmtTimeCs(l.start); si.classList.toggle('missing', l.start == null); }
      if (ei && document.activeElement !== ei) { ei.value = l.end == null ? '' : U.fmtTimeCs(l.end); ei.classList.toggle('missing', l.end == null); }
    },

    revealLine(id) {
      this.init();
      const row = this.rows && this.rows.querySelector(`.ly-row[data-id="${id}"]`);
      if (!row) { this.render(); return this.revealLine(id); }
      this.scrollRowIntoView(row, true);
      row.animate([{ boxShadow: '0 0 0 0 rgba(10,132,255,.7)' }, { boxShadow: '0 0 0 6px rgba(10,132,255,0)' }], { duration: 520, easing: 'ease-out' });
    },

    focusText(id) {
      const row = this.rows && this.rows.querySelector(`.ly-row[data-id="${id}"]`);
      if (!row) return;
      const inp = row.querySelector('.ly-text');
      if (inp) { inp.focus(); inp.select(); this.scrollRowIntoView(row, true); }
    },

    focusTrans(id) {
      const row = this.rows && this.rows.querySelector(`.ly-row[data-id="${id}"]`);
      if (!row) return;
      const inp = row.querySelector('.ly-trans');
      if (inp) { inp.focus(); inp.select(); this.scrollRowIntoView(row, true); }
    },

    scrollRowIntoView(row, force) {
      const box = this.rows; if (!box) return;
      const top = row.offsetTop, h = row.offsetHeight;
      const viewTop = box.scrollTop, viewBot = viewTop + box.clientHeight;
      if (force || top < viewTop + 24 || top + h > viewBot - 8) {
        const target = Math.max(0, top - box.clientHeight * 0.36);
        try { box.scrollTo({ top: target, behavior: U.prefersReducedMotion() ? 'auto' : 'smooth' }); } catch { box.scrollTop = target; }
      }
    },

    /* ------------------------------ 增删改 ------------------------------ */
    addLineAfter(afterId) {
      const p = S.project;
      if (MS.app) MS.app.checkpoint('添加歌词行');
      const prev = p.lyrics.find((l) => l.id === afterId);
      let start = null, end = null;
      if (prev && prev.start != null) {
        const next = this.sortedLines().find((l) => l.start != null && l.start > prev.start);
        start = U.round(prev.start + Math.min(4, Math.max(1.5, (prev.end || prev.start + 2.5) - prev.start)), 3);
        end = U.round(start + 2.5, 3);
        if (next && next.start != null && next.start > start) end = Math.min(end, U.round(next.start - 0.02, 3));
      }
      const line = F.makeLine({ text: '', start, end });
      const idx = prev ? p.lyrics.indexOf(prev) : p.lyrics.length - 1;
      p.lyrics.splice(idx + 1, 0, line);
      p.lyricMeta.source = p.lyricMeta.source || 'manual';
      MS.app && MS.app.selectLyric(line.id, { reveal: false, silent: true });
      MS.app && MS.app.touch();
      this.render();
      this.revealLine(line.id);
      this.focusText(line.id);
      return line;
    },

    addLineAtPlayhead() {
      const p = S.project;
      if (!p) return;
      MS.app && MS.app.checkpoint('添加歌词行');
      const t = U.round(S.view.playhead, 3);
      // 已存在播放头所在行 → 直接聚焦
      const cur = this.findCurrent(t);
      if (cur) { MS.app.openBottom('lyrics'); MS.app.selectLyric(cur.id, { reveal: true, silent: true }); this.focusText(cur.id); return; }
      let line;
      if (p.lyrics.length === 0) line = F.makeLine({ text: '', start: t, end: U.round(t + 3, 3) });
      else {
        const timed = this.sortedLines().filter((l) => l.start != null);
        const next = timed.find((l) => l.start > t);
        const end = next && next.start > t + 0.3 ? U.round(next.start - 0.02, 3) : U.round(t + 3, 3);
        line = F.makeLine({ text: '', start: t, end });
      }
      p.lyrics.push(line);
      p.lyrics = F.sorted(p.lyrics);
      p.lyricMeta.source = p.lyricMeta.source || 'manual';
      MS.app && MS.app.selectLyric(line.id, { reveal: false, silent: true });
      MS.app && MS.app.touch();
      this.render();
      this.revealLine(line.id);
      this.focusText(line.id);
    },

    sortLines() {
      const p = S.project; if (!p) return;
      MS.app && MS.app.checkpoint('排序歌词');
      p.lyrics = F.sorted(p.lyrics);
      MS.app && MS.app.touch();
      this.render();
    },

    fillEndsNow() {
      const p = S.project; if (!p) return;
      MS.app && MS.app.checkpoint('补齐结束时间');
      const filled = F.fillEnds(p.lyrics);
      p.lyrics = filled.map((l) => ({ ...p.lyrics.find((x) => x.id === l.id) || {}, ...l }));
      MS.app && MS.app.touch();
      this.render();
      MS.toast('已补齐结束时间', 'success', 1800);
    },

    autoWords(all) {
      const p = S.project; if (!p) return;
      let targets = [];
      if (all) targets = p.lyrics.filter((l) => l.text && l.start != null && !(l.words && l.words.length));
      else {
        const sel = p.lyrics.find((l) => l.id === S.selection.lyricId);
        if (sel) targets = [sel];
        else targets = p.lyrics.filter((l) => l.text && l.start != null && !(l.words && l.words.length));
      }
      if (!targets.length) { MS.toast('没有需要生成逐字的歌词行（请先选择一行或先设置时间）', 'warn'); return; }
      MS.app && MS.app.checkpoint('自动逐字');
      for (const l of targets) l.words = F.splitWordsByChars(l);
      MS.app && MS.app.touch();
      this.render();
      MS.toast(`已为 ${targets.length} 行歌词按字符均分逐字时间（可在 LRC/A2/TTML/YRC 导出时使用）`, 'success', 2600);
    },

    cleanEmpty() {
      const p = S.project; if (!p) return;
      MS.app && MS.app.checkpoint('清理空行');
      p.lyrics = p.lyrics.filter((l) => (l.text || '').trim() || l.start != null);
      MS.app && MS.app.touch();
      this.render();
    },

    async clearAll() {
      const p = S.project; if (!p || !p.lyrics.length) return;
      const ok = await MS.confirm('清空全部歌词？', `共 ${p.lyrics.length} 行歌词将被清空，可通过撤销恢复。`, { danger: true, okText: '清空' });
      if (!ok) return;
      MS.app && MS.app.checkpoint('清空歌词');
      p.lyrics = [];
      p.lyricMeta = { source: '', format: 'lrc', origin: '' };
      this.current = null;
      if (S.selection) S.selection.lyricId = null;
      MS.app && MS.app.clearSelection();
      MS.app && MS.app.touch();
      this.render();
      MS.toast('已清空歌词轨道（Ctrl+Z 可撤销）', 'success', 2200);
    },

    /** 用解析结果/外部行替换全部歌词 */
    setLines(lines, meta = {}) {
      const p = S.project;
      p.lyrics = lines.map((l) => F.makeLine(l));
      p.lyricMeta = { ...p.lyricMeta, ...meta };
      this.current = null;
      this.render();
      MS.app && MS.app.touch();
    },

    /* ------------------------------ 当前行 / 播放同步 ------------------------------ */
    findCurrent(t) {
      const list = this.sortedLines();
      let found = null;
      for (let i = 0; i < list.length; i++) {
        const l = list[i];
        if (l.start == null) continue;
        const next = list[i + 1];
        const end = l.end != null ? l.end : (next && next.start != null ? next.start : l.start + 8);
        if (t >= l.start - 0.02 && t < end) found = l;
        else if (l.start > t) break;
      }
      return found;
    },

    computeCurrent(t) {
      const f = this.findCurrent(t);
      return f ? f.id : null;
    },

    currentId() { return this.computeCurrent(MS.audio.playing ? MS.audio.time() : S.view.playhead); },

    onTick(t) {
      const id = this.computeCurrent(t);
      if (id === this.current) return;
      this.current = id;
      if (!this.rows) return;
      const prev = this.rows.querySelector('.ly-row.current');
      if (prev) prev.classList.remove('current');
      if (!id) return;
      const row = this.rows.querySelector(`.ly-row[data-id="${id}"]`);
      if (row) {
        row.classList.add('current');
        const bottomVisible = S.ui.bottomOpen && S.ui.bottomTab === 'lyrics';
        if (bottomVisible && !this._editing() && !this.tap.on) this.scrollRowIntoView(row, false);
      }
    },

    _editing() { const a = document.activeElement; return !!(a && this.rows && this.rows.contains(a)); },

    /* ------------------------------ 打轴模式 ------------------------------ */
    toggleTap(force) {
      const on = force != null ? force : !this.tap.on;
      const p = S.project; if (!p) return;
      if (on) {
        if (!p.lyrics.length) { MS.toast('请先添加或导入歌词文本，再进行打轴', 'warn'); return; }
        const list = this.sortedLines();
        let idx = 0;
        const selIdx = list.findIndex((l) => l.id === S.selection.lyricId);
        const firstUntimed = list.findIndex((l) => l.start == null);
        if (selIdx >= 0) idx = selIdx;
        else if (firstUntimed >= 0) idx = firstUntimed;
        this.tap = { on: true, index: idx, phase: list[idx] && list[idx].start != null && list[idx].end == null ? 1 : 0 };
        MS.app && MS.app.checkpoint('打轴模式');
        MS.app && MS.app.openBottom('lyrics');
        this.showTapBanner();
      } else {
        this.tap.on = false;
        this.hideTapBanner();
        if (MS.audio.playing && this._tapStartedPlay) MS.audio.pause();
        this._tapStartedPlay = false;
        const p2 = S.project;
        if (p2 && p2.lyrics.length) { p2.lyrics = F.fillEnds(p2.lyrics); }
        MS.app && MS.app.touch();
        this.render();
      }
      this.updateToolbar();
    },

    showTapBanner() {
      this.hideTapBanner();
      const page = this.els.page; if (!page) return;
      const el = U.el('div', { class: 'tap-banner' });
      el.setAttribute('data-refract', '0.9');
      el.setAttribute('data-refract-bezel', '18');
      el.setAttribute('data-refract-blur', '16');
      el.setAttribute('data-refract-dispersion', '0.05');
      el.innerHTML = `
        <div class="tb-info"><b>打轴模式</b><span id="tap-line-text"></span></div>
        <button class="btn-tap" id="tap-btn">${MS.icon('tap', 16)} <span>打轴</span> <kbd class="kbd">T</kbd></button>
        <button class="icon-btn" id="tap-close" title="退出打轴 (Esc)">${MS.icon('close', 14)}</button>`;
      page.appendChild(el);
      this._tapEl = el;
      MS.queueGlassRefresh && MS.queueGlassRefresh();
      el.querySelector('#tap-btn').addEventListener('click', () => this.tapPress(MS.audio.time()));
      el.querySelector('#tap-close').addEventListener('click', () => this.toggleTap(false));
      this.updateTapBanner();
    },

    hideTapBanner() { if (this._tapEl) { this._tapEl.remove(); this._tapEl = null; MS.queueGlassRefresh && MS.queueGlassRefresh(); } },

    updateTapBanner() {
      if (!this._tapEl) return;
      const list = this.sortedLines();
      const l = list[this.tap.index];
      const txt = this._tapEl.querySelector('#tap-line-text');
      const btn = this._tapEl.querySelector('#tap-btn span');
      if (txt) txt.textContent = l ? `第 ${this.tap.index + 1}/${list.length} 行：${l.text || '（空行）'}${this.tap.phase ? '  · 再按一次设置结束时间' : '  · 按 T 或点击按钮设置开始时间'}` : '全部歌词已打完时间轴 🎉';
      if (btn) btn.textContent = this.tap.phase ? '结束' : '打轴';
      if (l) {
        MS.app && MS.app.selectLyric(l.id, { reveal: true, silent: true });
        const row = this.rows && this.rows.querySelector(`.ly-row[data-id="${l.id}"]`);
        if (row) row.classList.add('current');
      }
    },

    tapPress(time) {
      if (!this.tap.on) return;
      const p = S.project;
      // 确保歌词按时间排序：先按原始顺序打轴 → 用原始 list 顺序（sortedLines 中未定时的保持在末尾）
      const list = this.sortedLines();
      const l = list[this.tap.index];
      if (!l) { this.toggleTap(false); return; }
      if (!this._tapCk) { this._tapCk = true; if (MS.app) MS.app.checkpoint('打轴'); }
      const t = U.round(time, 3);
      if (this.tap.phase === 0) {
        l.start = Math.max(0, t);
        if (l.end != null && l.end <= l.start) l.end = null;
        this.tap.phase = 1;
      } else {
        l.end = Math.max(t, (l.start || 0) + 0.1);
        this.tap.index++;
        this.tap.phase = 0;
        if (this.tap.index >= list.length) {
          this._tapCk = false;
          MS.app && MS.app.touch();
          MS.toast('打轴完成！已按时间排序', 'success');
          this.toggleTap(false);
          return;
        }
      }
      MS.app && MS.app.touch();
      this.render();
      this.updateTapBanner();
    },

    /* ------------------------------ 校验结果显示 ------------------------------ */
    showIssues(anchor) {
      const issues = F.validate(this.lines());
      this.issues = issues;
      const body = U.el('div', { class: 'embed-list' });
      if (!issues.length) {
        body.appendChild(U.el('div', { class: 'embed-empty', text: '✓ 未发现时间戳冲突、重叠或倒序，歌词时间轴完全正常。' }));
      } else {
        for (const it of issues) {
          const ic = it.level === 'error' ? 'alert' : it.level === 'warn' ? 'alert' : 'info';
          const color = it.level === 'error' ? 'var(--red)' : it.level === 'warn' ? 'var(--orange)' : 'var(--text-3)';
          const item = U.el('div', { class: 'embed-item' }, [
            U.el('span', { style: { color, marginTop: '2px' }, html: MS.icon(ic, 15) }),
            U.el('div', { class: 'ei-body' }, [
              U.el('div', { class: 'ei-title' }, [U.el('span', { text: it.message })]),
              it.lineId ? U.el('div', { class: 'ei-preview', text: (() => { const l = this.lines().find((x) => x.id === it.lineId); return l ? l.text || '（空行）' : ''; })() }) : null
            ])
          ]);
          if (it.lineId) {
            item.style.cursor = 'pointer';
            item.addEventListener('click', () => { MS.app && MS.app.selectLyric(it.lineId, { reveal: true, silent: true }); sheet.close(); });
          }
          body.appendChild(item);
        }
      }
      const sheet = MS.sheet({ title: '歌词校验', subtitle: `共 ${issues.length} 条提示（错误与警告会标红并显示在工具栏徽标上）`, icon: 'check', body, width: 560, className: 'sheet-slim' });
      void anchor;
    }
  };

  MS.lyricEditor = ED;
})();