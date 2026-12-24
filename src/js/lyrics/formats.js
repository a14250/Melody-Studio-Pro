/* ============================================================================
 * Melody Studio Pro — 多格式歌词引擎（解析 / 序列化 / 校验 / 偏移 / 打轴辅助）
 * 支持解析：LRC（多时间戳 / A2 逐字 / SPL / ESLyric）· SRT · WebVTT · TTML（Apple Music 逐字）
 *          · YRC（网易云）· QRC（QQ 音乐明文）· KRC（酷狗，主进程解密后）· TXT
 * 支持导出：LRC · 增强 LRC（A2）· SRT · WebVTT · TTML · YRC · QRC · TXT
 * 统一行模型：{ id, start, end, text, trans, words:[{t,d,text}], bg, agent? }
 *   words[].t / d 为相对行首的秒数；start/end 为绝对秒；未定时为 null
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;

  const FORMATS = {
    lrc: { label: 'LRC 歌词', ext: 'lrc', export: true },
    a2: { label: '增强 LRC（A2 逐字）', ext: 'lrc', export: true },
    srt: { label: 'SRT 字幕', ext: 'srt', export: true },
    vtt: { label: 'WebVTT 字幕', ext: 'vtt', export: true },
    ttml: { label: 'TTML 逐字歌词（Apple Music）', ext: 'ttml', export: true },
    yrc: { label: '网易云 YRC', ext: 'yrc', export: true },
    qrc: { label: 'QQ 音乐 QRC（明文）', ext: 'qrc', export: true },
    krc: { label: '酷狗 KRC（仅导入）', ext: 'krc', export: false },
    txt: { label: '纯文本', ext: 'txt', export: true }
  };

  const pad = (n, l = 2) => String(n).padStart(l, '0');

  function stampToSec(m) {
    const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac / 1000;
  }

  function makeLine(partial = {}) {
    return {
      id: partial.id || U.uid('ly'),
      start: partial.start == null ? null : Math.max(0, +partial.start),
      end: partial.end == null ? null : +partial.end,
      text: partial.text || '',
      trans: partial.trans || '',
      words: Array.isArray(partial.words) ? partial.words : [],
      bg: !!partial.bg,
      agent: partial.agent
    };
  }

  function isBgText(t) {
    const s = String(t || '').trim();
    return (s.startsWith('(') && s.endsWith(')')) || (s.startsWith('（') && s.endsWith('）'));
  }

  function stripAllTags(s) {
    return String(s || '')
      .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
      .replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '')
      .replace(/<\/?[a-zA-Z][^>]*>/g, '')
      .trim();
  }

  /* ==========================================================================
   * 格式探测
   * ======================================================================== */
  function detect(text, filename = '') {
    const t = String(text || '').replace(/^\uFEFF/, '');
    const ext = (String(filename).match(/\.([a-z0-9]+)$/i) || [])[1] || '';
    const e = ext.toLowerCase();
    if (e === 'srt') return 'srt';
    if (e === 'vtt') return 'vtt';
    if (e === 'ttml' || e === 'xml') return 'ttml';
    if (e === 'yrc') return 'yrc';
    if (e === 'qrc') return 'qrc';
    if (e === 'krc') return 'krc';
    if (e === 'lys' || e === 'lyl' || e === 'lqe') return 'txt';
    if (e === 'ass' || e === 'ssa') return 'ass';
    if (e === 'txt') return /\d{1,3}:\d{2}[.:]\d{2}/.test(t) ? 'lrc' : 'txt';

    const head = t.slice(0, 400);
    if (/^\s*WEBVTT/i.test(head)) return 'vtt';
    if (/<tt[\s>]|<\?xml[\s\S]*<tt[\s>]/i.test(t.slice(0, 2000)) && /<tt[\s>]/i.test(t)) return 'ttml';
    if (/<QrcInfos/i.test(t.slice(0, 2000))) return 'qrc';
    const firstNonEmpty = (t.split(/\r?\n/).find((l) => l.trim()) || '').trim();
    if (/^\[\d+,\d+\]\(/.test(firstNonEmpty) || /^\[\d+,\d+\]\S*\(\d+,\d+/.test(firstNonEmpty)) return 'yrc';
    if (/^\[\d+,\d+\]/.test(firstNonEmpty) && /\(\d+,\d+\)/.test(firstNonEmpty)) return 'qrc';
    if (/^\[\d+,\d+\]<\d+,\d+/.test(firstNonEmpty)) return 'yrc';
    if (/^\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(t)) return 'srt';
    if (/\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}/.test(head)) return 'srt';
    if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(t)) return 'lrc';
    if (/^Dialogue:/m.test(t)) return 'ass';
    return 'txt';
  }

  /* ==========================================================================
   * LRC（含 A2 / SPL / ESLyric 扩展）解析
   * ======================================================================== */
  function parseLRC(text) {
    const meta = {};
    const entries = []; // { start, end, text, trans, words, bg }
    let offsetMs = 0;
    const rawLines = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n');
    const leadStamp = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
    const metaRe = /^\[(ti|ar|al|by|offset|re|ve|length|au|tt|la|lang|encoding|tool|kana|hash):([^\]]*)\]$/i;

    for (let raw of rawLines) {
      const s = raw.trim();
      if (!s) continue;
      const mm = metaRe.exec(s);
      if (mm) {
        const k = mm[1].toLowerCase();
        if (k === 'offset') offsetMs = parseFloat(mm[2]) || 0;
        else meta[k] = mm[2].trim();
        continue;
      }
      // 收集行首时间戳（多时间戳）
      const stamps = [];
      let rest = s;
      let m;
      while ((m = leadStamp.exec(rest))) { stamps.push(stampToSec(m)); rest = rest.slice(m[0].length); }
      if (!stamps.length) {
        // 无时间戳行：作为上一行的翻译或续行
        if (entries.length) {
          const last = entries[entries.length - 1];
          if (!last.trans && last.text) last.trans = s;
          else last.text += (last.text ? ' ' : '') + s;
        }
        continue;
      }
      let textOut = rest;
      let trans = '';
      let words = [];
      let endFromStamp = null;

      // A2：尖括号逐字 <mm:ss.xx>词
      if (/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/.test(rest)) {
        const re = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
        const segs = [];
        let lastIdx = 0, lastTime = null, mm2;
        while ((mm2 = re.exec(rest))) {
          const segText = rest.slice(lastIdx, mm2.index);
          if (lastTime !== null) segs.push({ abs: lastTime, text: segText });
          else if (segText.trim()) segs.push({ abs: stamps[0], text: segText });
          lastTime = stampToSec(mm2);
          lastIdx = re.lastIndex;
        }
        const tail = rest.slice(lastIdx);
        if (lastTime !== null) segs.push({ abs: lastTime, text: tail });
        const st0 = stamps[0];
        for (const seg of segs) {
          const t = seg.text.replace(/\s+/g, ' ').trim();
          if (!t && !seg.text.trim()) continue;
          words.push({ abs: seg.abs, text: t || seg.text });
        }
        textOut = words.map((w) => w.text).join('');
        // 计算相对时间与时长
        for (let i = 0; i < words.length; i++) {
          words[i].t = Math.max(0, words[i].abs - st0);
          const nextAbs = i + 1 < words.length ? words[i + 1].abs : null;
          words[i].d = nextAbs != null ? Math.max(0.02, nextAbs - words[i].abs) : null;
        }
        words = words.map((w) => ({ t: w.t, d: w.d, text: w.text }));
      } else if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(rest)) {
        // ESLyric / SPL：行内方括号时间戳
        const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
        const parts = [];
        let lastIdx = 0, lastTime = stamps[0], mm2;
        while ((mm2 = re.exec(rest))) {
          const segText = rest.slice(lastIdx, mm2.index);
          parts.push({ abs: lastTime, text: segText });
          lastTime = stampToSec(mm2);
          lastIdx = re.lastIndex;
        }
        parts.push({ abs: lastTime, text: rest.slice(lastIdx) });
        // SPL 同行翻译：第二个时间戳与行首相同 → 其后文本为翻译
        const st0 = stamps[0];
        const dupIdx = parts.findIndex((p, i) => i > 0 && Math.abs(p.abs - st0) < 0.002 && p.text.trim());
        if (dupIdx > 0) {
          textOut = parts.slice(0, dupIdx).map((p) => p.text).join('').trim();
          trans = parts.slice(dupIdx).map((p) => p.text).join('').trim();
        } else if (parts.length === 2 && !parts[1].text.trim()) {
          textOut = parts[0].text.trim();
          if (parts[1].abs > st0 + 0.01) endFromStamp = parts[1].abs;
        } else {
          const ws = parts.filter((p) => p.text !== '');
          const tailPart = parts[parts.length - 1];
          if (tailPart && !tailPart.text.trim() && tailPart.abs > st0 + 0.01) endFromStamp = tailPart.abs;
          for (let i = 0; i < ws.length; i++) {
            const w = ws[i];
            if (!w.text && !w.text.trim()) continue;
            const nextAbs = i + 1 < ws.length ? ws[i + 1].abs : (endFromStamp || null);
            words.push({ t: Math.max(0, w.abs - st0), d: nextAbs != null ? Math.max(0.02, nextAbs - w.abs) : null, text: w.text });
          }
          textOut = ws.map((w) => w.text).join('').trim();
        }
      }

      textOut = String(textOut || '').replace(/\s+/g, ' ').trim();
      if (words.length) {
        words = words.map((w, i, arr) => ({ t: U.round(w.t, 3), d: w.d != null ? U.round(w.d, 3) : (i + 1 < arr.length ? U.round(Math.max(0.02, arr[i + 1].t - w.t), 3) : null), text: w.text }));
        // 去掉字级时间里的纯空白词
        words = words.filter((w) => w.text.trim() !== '' || words.length === 1);
        if (!textOut) textOut = words.map((w) => w.text).join('').trim();
      }
      if (!textOut && !trans) continue;

      for (const st of stamps) {
        const start = Math.max(0, st + offsetMs / 1000);
        const prev = entries[entries.length - 1];
        // 同时间戳的相邻行：优先视为翻译
        if (prev && Math.abs(prev.start - start) < 0.003 && prev.text && !prev.trans && !prev._multi) {
          prev.trans = trans || textOut;
          if (!prev.words.length && words.length) prev.words = words;
          continue;
        }
        entries.push({
          start, end: endFromStamp != null ? Math.max(start + 0.05, endFromStamp + offsetMs / 1000) : null,
          text: textOut, trans, words: words.map((w) => ({ ...w })), bg: isBgText(textOut)
        });
      }
    }
    // 多时间戳行共享同一对象会误当作翻译：给 stamps>1 的行打标记
    entries.forEach((e) => { delete e._multi; });
    entries.sort((a, b) => a.start - b.start);
    return { format: 'lrc', meta, lines: entries.map(makeLine), warnings: [] };
  }

  /* ==========================================================================
   * SRT
   * ======================================================================== */
  function parseSrtTime(s) {
    const m = /(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(s);
    if (!m) return 0;
    return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4].padEnd(3, '0').slice(0, 3), 10) / 1000;
  }

  function parseSRT(text) {
    const out = [];
    const blocks = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').split(/\n{2,}/);
    for (const b of blocks) {
      const m = /(\d{1,3}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,3}:\d{2}:\d{2}[,.]\d{1,3})/.exec(b);
      if (!m) continue;
      const start = parseSrtTime(m[1]);
      const end = parseSrtTime(m[2]);
      const lines = b.split('\n').map((l) => l.trim()).filter((l) => l && !/^\d+$/.test(l) && !l.includes('-->'));
      if (!lines.length) continue;
      const clean = lines.map((l) => l.replace(/\{\\[^}]*\}/g, '').replace(/<\/?[a-zA-Z][^>]*>/g, '').trim()).filter(Boolean);
      const text0 = clean[0] || '';
      const trans = clean.length > 1 ? clean.slice(1).join(' ') : '';
      out.push(makeLine({ start, end, text: text0, trans, bg: isBgText(text0) }));
    }
    return { format: 'srt', meta: {}, lines: out, warnings: [] };
  }

  /* ==========================================================================
   * WebVTT
   * ======================================================================== */
  function parseVttTime(s) {
    s = s.trim();
    const parts = s.split(':');
    let sec = 0;
    if (parts.length === 3) sec = parseInt(parts[0], 10) * 3600 + parseInt(parts[1], 10) * 60 + parseFloat(parts[2]);
    else if (parts.length === 2) sec = parseInt(parts[0], 10) * 60 + parseFloat(parts[1]);
    else sec = parseFloat(s);
    return isFinite(sec) ? sec : 0;
  }

  function parseVTT(text) {
    const out = [];
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').replace(/^WEBVTT[^\n]*\n/, '');
    const blocks = src.split(/\n{2,}/);
    for (const b of blocks) {
      const rows = b.split('\n').map((l) => l.trim()).filter(Boolean);
      const ti = rows.findIndex((l) => l.includes('-->'));
      if (ti < 0) continue;
      const tm = /(\S+)\s*-->\s*(\S+)/.exec(rows[ti]);
      if (!tm) continue;
      const start = parseVttTime(tm[1]);
      const end = parseVttTime(tm[2]);
      const cueLines = rows.slice(ti + 1);
      if (!cueLines.length) continue;
      const parseCueLine = (l) => {
        // 行内时间戳 <00:01.234> 产生逐字
        const hasInline = /<\d{1,2}:\d{2}(?::\d{2})?\.\d{1,3}>/.test(l);
        let words = [];
        if (hasInline) {
          const re = /<(\d{1,2}:\d{2}(?::\d{2})?\.\d{1,3})>/g;
          const segs = [];
          let lastIdx = 0, lastTime = null, mm;
          while ((mm = re.exec(l))) {
            const st = l.slice(lastIdx, mm.index);
            if (lastTime !== null) segs.push({ abs: lastTime, text: st });
            lastTime = parseVttTime(mm[1]); lastIdx = re.lastIndex;
          }
          const tail = l.slice(lastIdx);
          if (lastTime !== null) segs.push({ abs: lastTime, text: tail });
          words = segs.map((sg) => ({ abs: sg.abs, text: sg.text.replace(/<[^>]+>/g, '') })).filter((w) => w.text.trim());
        }
        const plain = l.replace(/<[^>]+>/g, '').trim();
        return { plain, words };
      };
      const first = parseCueLine(cueLines[0]);
      let trans = '';
      if (cueLines.length > 1) {
        // 第二行形如 <c.trans> 或普通译文
        const isTransClass = /^<c\.[^>]*trans[^>]*>/i.test(cueLines[1]);
        const second = parseCueLine(cueLines[1]);
        if (isTransClass || (!first.words.length && !second.words.length)) trans = second.plain;
        else if (second.words.length) { /* 同一句续行，忽略 */ }
        else trans = second.plain;
      }
      let mainText = first.plain;
      let words = [];
      if (first.words.length) {
        for (let i = 0; i < first.words.length; i++) {
          const w = first.words[i];
          const next = i + 1 < first.words.length ? first.words[i + 1].abs : end;
          words.push({ t: U.round(Math.max(0, w.abs - start), 3), d: U.round(Math.max(0.02, next - w.abs), 3), text: w.text });
        }
        mainText = first.words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim();
      }
      out.push(makeLine({ start, end, text: mainText, trans, words, bg: isBgText(mainText) }));
    }
    return { format: 'vtt', meta: {}, lines: out, warnings: [] };
  }

  /* ==========================================================================
   * TTML（Apple Music 逐字歌词）
   * ======================================================================== */
  const TTM_NS = 'http://www.w3.org/ns/ttml#metadata';

  function parseTtmlTime(v, frameRate = 30) {
    if (v == null) return null;
    const s = String(v).trim();
    if (!s) return null;
    if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    let m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
    if (m) return +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
    m = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(s);
    if (m) return +m[1] * 60 + parseFloat(m[2]);
    m = /^(\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/.exec(s);
    if (m) {
      const n = parseFloat(m[1]);
      if (m[2] === 'h') return n * 3600;
      if (m[2] === 'm') return n * 60;
      if (m[2] === 'ms') return n / 1000;
      if (m[2] === 'f') return n / frameRate;
      return n;
    }
    return null;
  }

  function getRole(el) {
    try { return el.getAttribute('ttm:role') || el.getAttributeNS(TTM_NS, 'role') || ''; } catch { return ''; }
  }

  function parseTTML(text) {
    let doc;
    try { doc = new DOMParser().parseFromString(text, 'application/xml'); } catch { throw new Error('TTML 解析失败'); }
    if (!doc || !doc.documentElement) throw new Error('TTML 解析失败');
    const all = (tag) => Array.from(doc.getElementsByTagNameNS('*', tag));
    const tt = doc.documentElement;
    const meta = { language: tt.getAttribute('xml:lang') || tt.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang') || '' };
    const ps = all('p');
    const lines = [];
    const pendingTrans = [];
    for (const p of ps) {
      const role = getRole(p);
      const pStart = parseTtmlTime(p.getAttribute('begin'));
      const pEnd = parseTtmlTime(p.getAttribute('end'));
      if (role === 'x-translation' || role === 'x-roman') {
        const txt = p.textContent.replace(/\s+/g, ' ').trim();
        if (txt) pendingTrans.push({ start: pStart, text: txt, role });
        continue;
      }
      const agent = p.getAttribute('ttm:agent') || (() => { try { return p.getAttributeNS(TTM_NS, 'agent') || ''; } catch { return ''; } })();
      let text = '', trans = '', bg = false;
      const words = [];
      const childEls = Array.from(p.children);
      const spanEls = childEls.filter((c) => c.localName === 'span');
      if (spanEls.length) {
        for (const sp of spanEls) {
          const spRole = getRole(sp);
          const spBegin = parseTtmlTime(sp.getAttribute('begin'));
          const spEnd = parseTtmlTime(sp.getAttribute('end'));
          const spText = sp.textContent.replace(/\s+/g, ' ');
          if (spRole === 'x-translation' || spRole === 'x-roman') {
            trans += (trans ? ' ' : '') + spText.trim();
            continue;
          }
          if (spRole === 'x-bg') {
            bg = true;
            const inner = Array.from(sp.children).filter((c) => c.localName === 'span');
            if (inner.length) {
              for (const w of inner) {
                const wb = parseTtmlTime(w.getAttribute('begin'));
                if (wb != null && pStart != null) words.push({ abs: wb, text: w.textContent.replace(/\s+/g, ' ') });
              }
              text += sp.textContent.replace(/\s+/g, ' ');
            } else {
              text += spText;
              if (spBegin != null && pStart != null) words.push({ abs: spBegin, text: spText });
            }
            continue;
          }
          if (spBegin != null && pStart != null) {
            words.push({ abs: spBegin, end: spEnd, text: spText });
          } else {
            // 纯文本 span（可能是译文 class 或无时间）
            if (/trans/i.test(sp.getAttribute('class') || '')) trans += (trans ? ' ' : '') + spText.trim();
            else text += spText;
          }
        }
      } else {
        text = p.textContent.replace(/\s+/g, ' ');
      }
      // 嵌套 span 的文本可能重复叠加（x-bg 内层也算入 textContent），以 words 拼接为准
      if (words.length) text = words.map((w) => w.text).join('');
      text = text.replace(/\s+/g, ' ').trim();
      // 若文本整体被括号包围 → 背景人声
      if (isBgText(text)) bg = true;
      const wordsOut = [];
      if (words.length && pStart != null) {
        words.sort((a, b) => a.abs - b.abs);
        for (let i = 0; i < words.length; i++) {
          const w = words[i];
          const next = i + 1 < words.length ? words[i + 1].abs : (pEnd != null ? pEnd : null);
          const t = Math.max(0, w.abs - pStart);
          let d = w.end != null ? w.end - w.abs : (next != null ? next - w.abs : null);
          if (d == null || d <= 0) d = next != null ? Math.max(0.02, next - w.abs) : Math.max(0.05, (pEnd != null ? pEnd - pStart : 2) - t);
          wordsOut.push({ t: U.round(t, 3), d: U.round(Math.max(0.02, d), 3), text: w.text });
        }
      }
      const line = makeLine({ start: pStart, end: pEnd, text, trans, words: wordsOut, bg, agent });
      lines.push(line);
      // 立即配对紧随其后的翻译 p（时间相同）
      if (pendingTrans.length) {
        const idx = pendingTrans.findIndex((pt) => pt.start != null && pStart != null && Math.abs(pt.start - pStart) < 0.2);
        if (idx >= 0) {
          const pt = pendingTrans.splice(idx, 1)[0];
          if (pt.role === 'x-translation') line.trans = pt.text; else if (!line.trans) line.trans = pt.text;
        }
      }
    }
    // 剩余翻译：按时间匹配
    for (const pt of pendingTrans) {
      let target = null;
      if (pt.start != null) target = lines.find((l) => l.start != null && Math.abs(l.start - pt.start) < 0.2);
      if (!target) target = lines[lines.length - 1];
      if (target && pt.role === 'x-translation' && !target.trans) target.trans = pt.text;
    }
    lines.sort((a, b) => (a.start == null ? 1e9 : a.start) - (b.start == null ? 1e9 : b.start));
    return { format: 'ttml', meta, lines, warnings: [] };
  }

  /* ==========================================================================
   * YRC（网易云）/ KRC（酷狗，已解密）
   *   YRC: [lineStart,lineDur](sylStart,sylDur,0)text...
   *   KRC: [lineStart,lineDur]<offset,dur,0>text...
   * ======================================================================== */
  function parseYrcLike(text, format) {
    const meta = {};
    const lines = [];
    const rawLines = String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n');
    let langTranslations = null;
    for (const raw of rawLines) {
      const s = raw.trim();
      if (!s) continue;
      const metaM = /^\[(ti|ar|al|by|offset|total|length|language|hash|kana):(.*)\]$/.exec(s);
      if (metaM) {
        const k = metaM[1].toLowerCase();
        if (k === 'language') {
          // KRC：base64 JSON 翻译/音译
          try {
            const j = JSON.parse(Buffer_b64Decode(metaM[2]));
            const content = j.content || (Array.isArray(j) ? j : []);
            for (const c of content) {
              const rows = c.lyricContent || c.lyric_content || [];
              if (c.type === 1 || c.type === 'translation') langTranslations = rows;
            }
          } catch {}
        } else meta[k] = metaM[2].trim();
        continue;
      }
      const lm = /^\[(\d+),(\d+)\](.*)$/.exec(s);
      if (!lm) continue;
      const lineStartMs = parseInt(lm[1], 10);
      const lineDurMs = parseInt(lm[2], 10);
      let rest = lm[3];
      const words = [];
      // 逐字标记：(t,d,?) 或 <t,d,?>
      const wordRe = format === 'krc' ? /<(\d+),(\d+)(?:,-?\d+)?>/g : /\((\d+),(\d+)(?:,-?\d+)?\)/g;
      // 提取所有标记位置
      const marks = [];
      let wm;
      while ((wm = wordRe.exec(rest))) marks.push({ idx: wm.index, len: wm[0].length, t: parseInt(wm[1], 10), d: parseInt(wm[2], 10) });
      if (marks.length) {
        for (let i = 0; i < marks.length; i++) {
          const mk = marks[i];
          const textStart = mk.idx + mk.len;
          const textEnd = i + 1 < marks.length ? marks[i + 1].idx : rest.length;
          words.push({ rawT: mk.t, rawD: mk.d, text: rest.slice(textStart, textEnd), abs: format === 'krc' ? null : mk.t });
        }
        // YRC: 绝对 / 相对自适应
        if (format !== 'krc') {
          const first = words[0].rawT;
          const absolute = first >= lineStartMs - 5;
          for (const w of words) w.t = Math.max(0, (absolute ? w.rawT - lineStartMs : w.rawT));
        } else {
          for (const w of words) w.t = Math.max(0, w.rawT);
        }
      } else {
        // 无逐字标记：整行
        rest = rest.replace(/\(\d+,\d+(?:,-?\d+)?\)/g, '').replace(/<\d+,\d+(?:,-?\d+)?>/g, '');
        if (!rest.trim()) continue;
      }
      const mainText = words.length ? words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim() : rest.replace(/\s+/g, ' ').trim();
      const wordsOut = [];
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        let d = w.rawD / 1000;
        if (!d || d <= 0) d = i + 1 < words.length ? Math.max(0.02, (words[i + 1].t || 0) - (w.t || 0)) : Math.max(0.05, lineDurMs / 1000 - (w.t || 0));
        wordsOut.push({ t: U.round(w.t / 1000, 3), d: U.round(Math.max(0.02, d), 3), text: w.text });
      }
      // 若有绝对模式：words[i].t 已是相对秒（上面 absolute 分支还除以？）——统一处理见下
      lines.push(makeLine({
        start: lineStartMs / 1000,
        end: lineDurMs > 0 ? (lineStartMs + lineDurMs) / 1000 : null,
        text: mainText, trans: '', words: wordsOut, bg: isBgText(mainText)
      }));
    }
    // 修正 YRC 绝对时间（words 里 t 以毫秒暂存）—— 重新计算一次，避免分支复杂
    for (let li = 0; li < lines.length; li++) {
      const ln = lines[li];
      if (!ln.words.length) continue;
      // 此时 ln.words[].t 来自 w.t/1000；对于 YRC 绝对模式 w.t 已是相对毫秒 → 结果正确；KRC 同样。无需再修正。
    }
    if (langTranslations) {
      for (let i = 0; i < lines.length && i < langTranslations.length; i++) {
        const row = langTranslations[i];
        if (Array.isArray(row) && row.length) lines[i].trans = row.join(' ').trim();
        else if (typeof row === 'string') lines[i].trans = row.trim();
      }
    }
    lines.sort((a, b) => a.start - b.start);
    return { format, meta, lines, warnings: [] };
  }

  function Buffer_b64Decode(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  /* ==========================================================================
   * QRC（明文）: [lineStart,lineDur]text(t,d)text(t,d)...
   * ======================================================================== */
  function parseQrcPlain(text) {
    const meta = {};
    const lines = [];
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const s = raw.trim();
      if (!s) continue;
      const mm = /^\[([a-z]+):(.*)\]$/i.exec(s);
      if (mm) { meta[mm[1].toLowerCase()] = mm[2]; continue; }
      const lm = /^\[(\d+),(\d+)\](.*)$/.exec(s);
      if (!lm) continue;
      const lineStart = parseInt(lm[1], 10), lineDur = parseInt(lm[2], 10);
      let rest = lm[3];
      const words = [];
      // 逐词：文本 + (t,d)
      const re = /\((\d+),(\d+)(?:,-?\d+)?\)/g;
      let lastIdx = 0, m;
      while ((m = re.exec(rest))) {
        const segText = rest.slice(lastIdx, m.index);
        words.push({ rawT: parseInt(m[1], 10), rawD: parseInt(m[2], 10), text: segText });
        lastIdx = re.lastIndex;
      }
      if (lastIdx < rest.length) {
        const tail = rest.slice(lastIdx);
        if (tail.trim()) words.push({ rawT: null, rawD: 0, text: tail });
      }
      const abs = words.length && words[0].rawT != null && words[0].rawT >= lineStart - 5;
      const wsOut = [];
      let cursor = 0;
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        let tMs = w.rawT == null ? cursor : (abs ? w.rawT - lineStart : w.rawT);
        let dMs = w.rawD || 0;
        // 修正前一个词的时长（QRC 的 d 有时是间隔）
        wsOut.push({ t: U.round(Math.max(0, tMs) / 1000, 3), d: U.round(Math.max(0.02, dMs || 120) / 1000, 3), text: w.text });
        cursor = tMs + (dMs || 0);
      }
      // 规范化时长
      for (let i = 0; i < wsOut.length; i++) {
        if (i + 1 < wsOut.length) {
          const gap = wsOut[i + 1].t - wsOut[i].t;
          if (wsOut[i].d > gap + 0.3) wsOut[i].d = Math.max(0.02, gap);
        } else if (lineDur > 0) {
          wsOut[i].d = Math.max(0.05, lineDur / 1000 - wsOut[i].t);
        }
      }
      const mainText = words.length ? words.map((w) => w.text).join('') : rest;
      lines.push(makeLine({
        start: lineStart / 1000, end: lineDur > 0 ? (lineStart + lineDur) / 1000 : null,
        text: mainText.replace(/\s+/g, ' ').trim(), words: wsOut.filter((w) => w.text !== ''), bg: isBgText(mainText)
      }));
    }
    lines.sort((a, b) => a.start - b.start);
    return { format: 'qrc', meta, lines, warnings: [] };
  }

  /* ==========================================================================
   * TXT / ASS
   * ======================================================================== */
  function parseTXT(text) {
    const lines = [];
    for (const raw of String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n')) {
      const s = raw.replace(/^\s*\d+[.、)．]\s*/, '').trim();
      if (!s) continue;
      if (/^\[(ti|ar|al|by|offset):/i.test(s)) continue;
      lines.push(makeLine({ start: null, end: null, text: s }));
    }
    return { format: 'txt', meta: {}, lines, warnings: [] };
  }

  function parseAss(text) {
    const lines = [];
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      if (!/^Dialogue:/i.test(raw)) continue;
      const parts = raw.slice(9).split(',');
      if (parts.length < 10) continue;
      const start = parseAssTime(parts[1]);
      const end = parseAssTime(parts[2]);
      const body = parts.slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/g, ' ').trim();
      if (!body) continue;
      lines.push(makeLine({ start, end, text: body, bg: isBgText(body) }));
    }
    lines.sort((a, b) => a.start - b.start);
    return { format: 'ass', meta: {}, lines, warnings: [] };
  }

  function parseAssTime(s) {
    const m = /(\d+):(\d{2}):(\d{2})\.(\d{2})/.exec(String(s || '').trim());
    if (!m) return 0;
    return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 100;
  }

  /* ==========================================================================
   * 统一 parse 入口
   * ======================================================================== */
  function parse(text, opts = {}) {
    let format = opts.format && opts.format !== 'auto' ? opts.format : detect(text, opts.filename || '');
    if (format === 'ass') {
      // ASS 无法直接编辑：转成 SRT 风格行
      const r = parseAss(text);
      r.warnings.push('ASS 字幕已转换为歌词行（样式标签已移除）');
      return r;
    }
    if (format === 'krc') {
      // 明文 KRC 文本（若已解密）按 yrc-like 的 <> 标记解析
      return parseYrcLike(text, 'krc');
    }
    switch (format) {
      case 'lrc': return parseLRC(text);
      case 'srt': return parseSRT(text);
      case 'vtt': return parseVTT(text);
      case 'ttml': return parseTTML(text);
      case 'yrc': return parseYrcLike(text, 'yrc');
      case 'qrc': return parseQrcPlain(text);
      case 'txt': return parseTXT(text);
      default: return parseTXT(text);
    }
  }

  /* ==========================================================================
   * 序列化
   * ======================================================================== */
  function sorted(lines) {
    return lines.slice().sort((a, b) => {
      const sa = a.start == null ? 1e12 : a.start, sb = b.start == null ? 1e12 : b.start;
      return sa - sb;
    });
  }

  function lrcStamp(sec) {
    sec = Math.max(0, sec || 0);
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const cs = Math.min(99, Math.floor((sec - Math.floor(sec)) * 100 + 1e-6));
    return `[${pad(m)}:${pad(s)}.${pad(cs)}]`;
  }

  function ttmlStamp(sec) {
    sec = Math.max(0, sec || 0);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60), ms = Math.round((sec - Math.floor(sec)) * 1000);
    return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms, 3)}`;
  }

  function getEnd(line, next, idx, arr) {
    if (line.end != null && line.end > line.start) return line.end;
    if (next && next.start != null && next.start > line.start) return Math.max(line.start + 0.2, next.start - 0.02);
    const est = Math.max(1.2, Math.min(8, String(line.text || '').length * 0.22));
    return (line.start || 0) + est;
  }

  /** 标准 LRC / 增强 LRC（A2 逐字） */
  function toLRC(lines, opts = {}) {
    const list = sorted(lines).filter((l) => l.start != null);
    const out = [];
    const meta = opts.meta || {};
    if (opts.withMeta !== false) {
      if (meta.title) out.push(`[ti:${meta.title}]`);
      if (meta.artist) out.push(`[ar:${meta.artist}]`);
      if (meta.album) out.push(`[al:${meta.album}]`);
      if (meta.by) out.push(`[by:${meta.by}]`);
      if (opts.total != null && isFinite(opts.total)) out.push(`[length:${U.fmtTime(opts.total, false)}]`);
      if (opts.offset) out.push(`[offset:${Math.round(opts.offset)}]`);
      if (out.length) out.push('');
    }
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const next = list[i + 1];
      const main = l.text || '';
      if (opts.enhanced && l.words && l.words.length) {
        let s = lrcStamp(l.start);
        for (const w of l.words) s += `<${lrcStamp(Math.max(0, l.start + (w.t || 0))).slice(1, -1)}>${w.text}`;
        out.push(s);
      } else {
        out.push(lrcStamp(l.start) + main);
      }
      if (opts.bilingual !== false && l.trans) out.push(lrcStamp(l.start) + l.trans);
      void next;
    }
    return out.join('\n') + '\n';
  }

  function srtStamp(sec) {
    sec = Math.max(0, sec || 0);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60), ms = Math.round((sec - Math.floor(sec)) * 1000);
    const mm = Math.min(999, ms);
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(mm, 3)}`;
  }

  function toSRT(lines, opts = {}) {
    const list = sorted(lines).filter((l) => l.start != null);
    const out = [];
    let idx = 1;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const end = getEnd(l, list[i + 1], i, list);
      const body = [l.text || ''];
      if (opts.bilingual !== false && l.trans) body.push(l.trans);
      out.push(String(idx++), `${srtStamp(l.start)} --> ${srtStamp(end)}`, ...body, '');
    }
    return out.join('\n');
  }

  function vttStamp(sec) {
    sec = Math.max(0, sec || 0);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60), ms = Math.round((sec - Math.floor(sec)) * 1000);
    return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(Math.min(999, ms), 3)}`;
  }

  function toVTT(lines, opts = {}) {
    const list = sorted(lines).filter((l) => l.start != null);
    const out = ['WEBVTT', ''];
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const end = getEnd(l, list[i + 1], i, list);
      out.push(`${vttStamp(l.start)} --> ${vttStamp(end)}`, l.text || '');
      if (opts.bilingual !== false && l.trans) out.push(l.trans);
      out.push('');
    }
    return out.join('\n');
  }

  function escXml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toTTML(lines, opts = {}) {
    const list = sorted(lines).filter((l) => l.start != null);
    const meta = opts.meta || {};
    const lang = 'zh';
    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push(`<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:amll="http://www.example.com/ns/amll" itunes:timing="Word" xml:lang="${escXml(opts.lang || lang)}">`);
    out.push('  <head>');
    out.push('    <metadata>');
    out.push('      <ttm:agent type="person" xml:id="v1"/>');
    if (meta.title) out.push(`      <amll:meta key="musicName" value="${escXml(meta.title)}"/>`);
    if (meta.artist) out.push(`      <amll:meta key="artists" value="${escXml(meta.artist)}"/>`);
    if (meta.album) out.push(`      <amll:meta key="album" value="${escXml(meta.album)}"/>`);
    out.push('    </metadata>');
    out.push('  </head>');
    out.push('  <body>');
    out.push('    <div>');
    let idx = 0;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const end = getEnd(l, list[i + 1], i, list);
      idx++;
      const hasWords = opts.words !== false && l.words && l.words.length > 1;
      const attrs = `begin="${ttmlStamp(l.start)}" end="${ttmlStamp(end)}" ttm:agent="${escXml(l.agent || 'v1')}" itunes:key="L${idx}"`;
      if (hasWords) {
        out.push(`      <p ${attrs}>`);
        for (const w of l.words) {
          const wb = l.start + (w.t || 0);
          const we = wb + (w.d != null ? w.d : 0.2);
          out.push(`        <span begin="${ttmlStamp(wb)}" end="${ttmlStamp(Math.min(we, end + 3))}">${escXml(w.text)}</span>`);
        }
        if (opts.bilingual !== false && l.trans) out.push(`        <span ttm:role="x-translation" xml:lang="en">${escXml(l.trans)}</span>`);
        out.push('      </p>');
      } else {
        if (opts.bilingual !== false && l.trans) {
          out.push(`      <p ${attrs}>${escXml(l.text || '')}<span ttm:role="x-translation" xml:lang="en">${escXml(l.trans)}</span></p>`);
        } else {
          out.push(`      <p ${attrs}>${escXml(l.text || '')}</p>`);
        }
      }
    }
    out.push('    </div>');
    out.push('  </body>');
    out.push('</tt>');
    return out.join('\n') + '\n';
  }

  function wordListOf(l) {
    if (l.words && l.words.length) return l.words.map((w) => ({ t: Math.max(0, Math.round((w.t || 0) * 1000)), d: Math.max(10, Math.round((w.d != null ? w.d : 0.2) * 1000)), text: w.text }));
    return [{ t: 0, d: Math.max(500, Math.round(((l.end != null ? l.end - l.start : 2) || 2) * 1000)), text: l.text || '' }];
  }

  function toYRC(lines, opts = {}) {
    const list = sorted(lines).filter((l) => l.start != null);
    const out = [];
    const meta = opts.meta || {};
    if (meta.title) out.push(`[ti:${meta.title}]`);
    if (meta.artist) out.push(`[ar:${meta.artist}]`);
    if (meta.album) out.push(`[al:${meta.album}]`);
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const end = getEnd(l, list[i + 1], i, list);
      const dur = Math.max(50, Math.round((end - l.start) * 1000));
      const ws = wordListOf(l);
      out.push(`[${Math.round(l.start * 1000)},${dur}]` + ws.map((w) => `(${w.t},${w.d},0)${w.text}`).join(''));
      void end;
    }
    return out.join('\n') + '\n';
  }

  function toQRC(lines, opts = {}) {
    const list = sorted(lines).filter((l) => l.start != null);
    const out = [];
    const meta = opts.meta || {};
    if (meta.title) out.push(`[ti:${meta.title}]`);
    if (meta.artist) out.push(`[ar:${meta.artist}]`);
    if (meta.album) out.push(`[al:${meta.album}]`);
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const end = getEnd(l, list[i + 1], i, list);
      const dur = Math.max(50, Math.round((end - l.start) * 1000));
      const ws = wordListOf(l);
      out.push(`[${Math.round(l.start * 1000)},${dur}]` + ws.map((w) => `${w.text}(${w.t},${w.d})`).join(''));
    }
    return out.join('\n') + '\n';
  }

  function toTXT(lines, opts = {}) {
    const list = sorted(lines);
    const out = [];
    // 带上时间戳的纯文本：默认不带时间，保留顺序（含未定时行）
    for (const l of list) {
      out.push(l.text || '');
      if (opts.bilingual && l.trans) out.push(l.trans);
    }
    return out.join('\n') + '\n';
  }

  /** 统一序列化入口 */
  function serialize(lines, format, opts = {}) {
    switch (format) {
      case 'lrc': return toLRC(lines, { ...opts, enhanced: false });
      case 'a2': return toLRC(lines, { ...opts, enhanced: true });
      case 'srt': return toSRT(lines, opts);
      case 'vtt': return toVTT(lines, opts);
      case 'ttml': return toTTML(lines, opts);
      case 'yrc': return toYRC(lines, opts);
      case 'qrc': return toQRC(lines, opts);
      case 'txt': return toTXT(lines, opts);
      default: return toLRC(lines, opts);
    }
  }

  /* ==========================================================================
   * 校验 / 规范化 / 偏移 / 统计
   * ======================================================================== */
  function validate(lines) {
    const issues = [];
    const list = sorted(lines);
    let untimed = 0;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const no = i + 1;
      if (l.start == null) {
        untimed++;
        issues.push({ level: 'info', lineId: l.id, index: no, message: `第 ${no} 行未设置开始时间` });
        continue;
      }
      if (l.start < 0) issues.push({ level: 'error', lineId: l.id, index: no, message: `第 ${no} 行开始时间为负数` });
      if (l.end != null && l.end <= l.start + 0.01) issues.push({ level: 'error', lineId: l.id, index: no, message: `第 ${no} 行结束时间早于开始时间` });
      const next = list[i + 1];
      if (next && next.start != null) {
        if (next.start < l.start - 0.005) issues.push({ level: 'warn', lineId: l.id, index: no, message: `第 ${no} 行与下一行时间倒序` });
        else if (l.end != null && l.end > next.start + 0.01) {
          issues.push({ level: 'warn', lineId: l.id, index: no, message: `第 ${no} 行结束时间超出下一行开始（重叠 ${(l.end - next.start).toFixed(2)} 秒）` });
        } else if (l.end == null) {
          issues.push({ level: 'info', lineId: l.id, index: no, message: `第 ${no} 行缺少结束时间（导出时自动顺延到下一行）` });
        }
      }
    }
    if (untimed && untimed === list.length && list.length) issues.push({ level: 'warn', lineId: null, index: 0, message: `全部 ${untimed} 行都未设置时间戳，导出 LRC/SRT 前请先打轴` });
    const timed = list.filter((l) => l.start != null);
    for (let i = 0; i < timed.length; i++) {
      const a = timed[i], b = timed[i + 1];
      if (a.words && a.words.length) {
        for (let w = 0; w < a.words.length; w++) {
          const wd = a.words[w];
          if (wd.t < -0.001) issues.push({ level: 'warn', lineId: a.id, index: list.indexOf(a) + 1, message: `第 ${list.indexOf(a) + 1} 行存在负的字级时间` });
          if (w + 1 < a.words.length && (a.words[w + 1].t || 0) < (wd.t || 0) - 0.001) issues.push({ level: 'warn', lineId: a.id, index: list.indexOf(a) + 1, message: `第 ${list.indexOf(a) + 1} 行字级时间顺序错乱` });
        }
      }
      void b;
    }
    return issues;
  }

  /** 补齐 / 修正结束时间（不修改原数组） */
  function fillEnds(lines) {
    const list = sorted(lines);
    const out = list.map((l) => ({ ...l }));
    for (let i = 0; i < out.length; i++) {
      const l = out[i];
      if (l.start == null) continue;
      const next = out[i + 1];
      if (l.end == null || l.end <= l.start + 0.02) {
        if (next && next.start != null && next.start > l.start + 0.05) l.end = U.round(Math.max(l.start + 0.1, next.start - 0.02), 3);
        else l.end = U.round(Math.max(l.start + 1.2, Math.min(8, String(l.text || '').length * 0.22 + 0.8)), 3);
      }
    }
    return out;
  }

  function shift(lines, delta) {
    return lines.map((l) => ({
      ...l,
      start: l.start == null ? null : U.round(Math.max(0, l.start + delta), 3),
      end: l.end == null ? null : U.round(Math.max(0, l.end + delta), 3)
    }));
  }

  function plainText(lines, opts = {}) {
    const list = sorted(lines);
    const out = [];
    for (const l of list) {
      const t = (l.text || '').trim();
      if (t) out.push(t);
      if (opts.bilingual && l.trans) out.push(l.trans);
    }
    return out.join('\n');
  }

  /** 为一行均分字级时间（用于 A2 / TTML / YRC / QRC 导出前的自动逐字） */
  function splitWordsByChars(line) {
    const text = line.text || '';
    if (!text) return [];
    const tokens = text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[A-Za-z0-9']+\s*|\s+|./gu) || [text];
    const tokens2 = tokens.filter((t) => t.length > 0);
    const dur = (line.end != null && line.end > line.start) ? line.end - line.start : Math.max(1.2, tokens2.length * 0.28);
    const weights = tokens2.map((t) => /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(t) ? 1 : Math.max(1, t.trim().length * 0.55));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let cursor = 0;
    return tokens2.map((t, i) => {
      const d = Math.max(0.06, (weights[i] / total) * dur);
      const w = { t: U.round(cursor, 3), d: U.round(d, 3), text: t };
      cursor += d;
      return w;
    });
  }

  /** 把外部 LRC 文本（纯文本也可）转换成歌词行：用于粘贴导入 */
  function parseTextAuto(text, filename) {
    const fmt = detect(text, filename || '');
    if (fmt === 'txt') {
      // 纯文本但行首类似时间 → 尝试 lrc
      return parse(text, { format: 'txt' });
    }
    return parse(text, { format: fmt });
  }

  MS.lyricFmt = {
    FORMATS, detect, parse, parseTextAuto, serialize,
    parseLRC, parseSRT, parseVTT, parseTTML, parseYrcLike, parseQrcPlain, parseTXT,
    toLRC, toSRT, toVTT, toTTML, toYRC, toQRC, toTXT,
    validate, fillEnds, shift, plainText, sorted, makeLine, splitWordsByChars, isBgText, stripAllTags,
    parseTtmlTime, ttmlStamp, lrcStamp
  };
  MS.lyricsFmt = MS.lyricFmt;
})();