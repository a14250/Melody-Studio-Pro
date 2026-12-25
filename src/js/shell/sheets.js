/* ============================================================================
 * Melody Studio Pro — 模态面板集合
 * 读取内嵌歌词（多格式）· 写回音频 · 导出 · 设置（模型/快捷键/外观）· 歌词偏移 · 粘贴 ·
 * 歌词样式 · 语音识别 · 片段处理 · 新建分组
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const F = MS.lyricFmt;

  /* ------------------------------ 通用小组件 ------------------------------ */
  function rowEl(label, hint, ctrl) {
    return U.el('div', { class: 'exp-row' }, [
      U.el('div', { class: 'er-label' }, [U.el('b', { text: label }), hint ? U.el('span', { text: hint }) : null]),
      ctrl
    ]);
  }
  function switchEl(checked, onChange) {
    const inp = U.el('input', { type: 'checkbox', checked: !!checked });
    inp.addEventListener('change', () => onChange(inp.checked));
    return U.el('label', { class: 'switch' }, [inp, U.el('span', { class: 'sl' })]);
  }
  function segEl(options, value, onChange, { block, sm } = {}) {
    const seg = U.el('div', { class: `seg${sm ? ' seg-sm' : ''}${block ? ' block' : ''}` });
    options.forEach((o) => {
      const b = U.el('button', { class: o.value === value ? 'active' : '', text: o.label, title: o.title || o.label });
      b.addEventListener('click', () => {
        seg.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        onChange(o.value);
      });
      seg.appendChild(b);
    });
    return seg;
  }
  function selectEl(options, value, onChange, cls = 'select sm') {
    const sel = U.el('select', { class: cls });
    options.forEach((o) => sel.appendChild(U.el('option', { value: String(o.value), text: o.label, selected: String(o.value) === String(value) })));
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }
  function cover2dataUrl(p) {
    return window.api.readFile(p).then((bytes) => new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(new Blob([bytes]));
    })).catch(() => null);
  }
  function fmtTagValue(r) {
    if (!r) return '';
    const parts = [];
    if (r.format) parts.push(String(r.format).toUpperCase());
    if (r.id3Version) parts.push('ID3v2.' + r.id3Version);
    if (r.codec) parts.push(r.codec);
    return parts.join(' · ');
  }

  const SH = {
    _inited: false,
    _dl: null,

    init() {
      if (this._inited) return;
      this._inited = true;
      if (window.api && window.api.asr) {
        window.api.asr.onProgress((d) => { S.asr.percent = d.percent || 0; S.asr.message = d.message || ''; MS.bus.emit('asr:progress', d); });
        window.api.asr.onDownload((d) => { MS.bus.emit('asr:download', d); });
      }
      if (window.api && window.api.audio && window.api.audio.onProgress) {
        window.api.audio.onProgress((d) => MS.bus.emit('export:progress', d));
      }
    },

    /* ======================================================================
     * 1. 读取内嵌歌词（多格式：ID3 USLT/SYLT/TXXX · Vorbis · ©lyr · WAV · APEv2）
     * ==================================================================== */
    async readEmbeddedSheet(presetPath) {
      this.init();
      const withPath = S.assets.filter((a) => a.path || a.data);
      const body = U.el('div', { class: 'exp-layout' });
      const srcRow = U.el('div', { class: 'exp-card' });
      const sel = U.el('select', { class: 'select' });
      sel.appendChild(U.el('option', { value: '__pick__', text: '选择其他音频文件…' }));
      for (const a of withPath) sel.appendChild(U.el('option', { value: a.id, text: a.name + (a.path ? '' : '（内存素材）') }));
      srcRow.append(U.el('div', { class: 'pt-label', text: '选择要读取的音频文件' }), sel);
      body.appendChild(srcRow);

      const info = U.el('div', { class: 'embed-list' });
      body.appendChild(info);
      let current = { tags: null, path: '', filename: '' };
      let selectedId = null;

      async function loadById(id) {
        const asset = withPath.find((a) => a.id === id);
        info.innerHTML = '';
        if (!asset) return;
        if (!asset.path) { info.appendChild(U.el('div', { class: 'embed-empty', text: '内存中的音频素材没有本地文件路径，无法解析内嵌标签。请通过“选择其他音频文件…”读取。' })); return; }
        await loadPath(asset.path);
      }

      async function loadPath(p) {
        info.innerHTML = `<div class="embed-empty"><span class="spinner"></span> 正在解析 ${U.escapeHtml(window.api.pathAPI.basename(p))} 的标签与内嵌歌词…</div>`;
        const r = await window.api.tags.read(p);
        current = { tags: r, path: p, filename: window.api.pathAPI.basename(p) };
        selectedId = null;
        info.innerHTML = '';
        if (!r || !r.ok) { info.appendChild(U.el('div', { class: 'embed-empty', text: '读取失败：' + ((r && r.error) || '未知错误') })); return; }
        // 头部信息
        const t = r.tags || {};
        const head = U.el('div', { class: 'exp-card' });
        const title = [t.title, t.artist, t.album].filter(Boolean).join(' · ') || '（无标题信息）';
        head.innerHTML = `<div style="display:flex;gap:12px;align-items:center">
          <div style="width:64px;height:64px;border-radius:9px;flex:none;background:var(--bg-elevated) center/cover;${r.cover && r.cover.dataUrl ? `background-image:url('${r.cover.dataUrl}')` : ''};display:flex;align-items:center;justify-content:center;color:var(--text-3)">${r.cover && r.cover.dataUrl ? '' : MS.icon('music', 22)}</div>
          <div style="min-width:0">
            <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${U.escapeHtml(title)}</div>
            <div style="font-size:11.5px;color:var(--text-3);margin-top:3px">${U.escapeHtml(current.filename)} · ${U.escapeHtml(fmtTagValue(r))}${r.writable === false ? ' · 只读格式（不支持写回）' : ' · 支持写回'}</div>
            <div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap">
              <span class="badge accent">${U.escapeHtml(String(r.format || '').toUpperCase())}</span>
              ${t.year ? `<span class="badge">${U.escapeHtml(t.year)}</span>` : ''}
              ${t.genre ? `<span class="badge">${U.escapeHtml(t.genre)}</span>` : ''}
              ${(t.album) ? `<span class="badge">${U.escapeHtml(t.album)}</span>` : ''}
            </div>
          </div></div>`;
        info.appendChild(head);
        if (!r.lyrics || !r.lyrics.length) {
          info.appendChild(U.el('div', { class: 'embed-empty' }, [
            U.el('div', { html: MS.icon('info', 22) + '<br><br>' + `这个文件没有内嵌歌词。<br>已检测的字段：ID3 USLT / SYLT / TXXX（LYRICS、UNSYNCEDLYRICS）、FLAC & Ogg Vorbis Comment（LYRICS / UNSYNCEDLYRICS）、MP4 ©lyr（LRC / TTML）、WAV ID3、APEv2。` })
          ]));
          return;
        }
        info.appendChild(U.el('div', { class: 'pt-label', style: { marginTop: '4px' }, text: `发现 ${r.lyrics.length} 段内嵌歌词，选择一段载入编辑器：` }));
        for (const item of r.lyrics) {
          const lab = U.el('label', { class: 'embed-item' });
          const radio = U.el('input', { type: 'radio', name: 'embed-ly', class: 'ei-radio' });
          radio.value = item.id;
          radio.addEventListener('change', () => { selectedId = item.id; info.querySelectorAll('.embed-item').forEach((n) => n.classList.remove('selected')); lab.classList.add('selected'); });
          lab.appendChild(radio);
          const preview = String(item.text || '').replace(/\r/g, '');
          const isMono = /^(ttml|qrc|yrc|krc)$/.test(item.format) || /^</.test(preview.trim()) || /^\[\d+,\d+\]\(/.test(preview.trim());
          const badges = [
            `<span class="badge accent">${U.escapeHtml(item.label || item.format)}</span>`,
            item.synced ? '<span class="badge green">带时间轴</span>' : '<span class="badge">纯文本</span>',
            item.wordLevel ? '<span class="badge purple">逐字</span>' : '',
            item.language ? `<span class="badge">${U.escapeHtml(item.language)}</span>` : '',
            item.description ? `<span class="badge">${U.escapeHtml(String(item.description).slice(0, 24))}</span>` : ''
          ].filter(Boolean).join('');
          const linesPreview = preview.split('\n').slice(0, 7).join('\n');
          lab.append(U.el('div', { class: 'ei-body' }, [
            U.el('div', { class: 'ei-title' }, [U.el('span', { text: item.field }), ...[]].concat([])),
            U.el('div', { class: 'hint', style: { marginTop: '3px', display: 'flex', gap: '4px', flexWrap: 'wrap' }, html: badges }),
            U.el('div', { class: 'ei-preview' + (isMono ? ' mono' : ''), text: linesPreview + (preview.split('\n').length > 7 ? '\n…' : '') })
          ]));
          lab.querySelector('.ei-title').innerHTML = `<span>${U.escapeHtml(item.field)}</span><span class="hint" style="font-weight:400">${U.escapeHtml(item.format)}</span>`;
          info.appendChild(lab);
        }
        // 默认选中第一个带时间轴且有文字的
        const first = r.lyrics.find((x) => x.synced && x.text) || r.lyrics[0];
        if (first) {
          selectedId = first.id;
          const target = info.querySelector(`.ei-radio[value="${first.id}"]`);
          if (target) { target.checked = true; target.closest('.embed-item').classList.add('selected'); }
        }
      }

      sel.addEventListener('change', async () => {
        if (sel.value === '__pick__') {
          const paths = await window.api.openDialog('audio', false);
          if (paths && paths[0]) { await loadPath(paths[0]); }
          else sel.value = withPath.length ? withPath[0].id : '__pick__';
        } else await loadById(sel.value);
      });

      const firstPath = presetPath || (() => {
        const selClips = MS.selectedClips();
        const a = selClips.length ? S.assets.find((x) => x.id === selClips[0].assetId && x.path) : null;
        return (a || withPath.find((x) => x.path) || {}).path || '';
      })();
      const preAsset = withPath.find((x) => x.path === firstPath);
      if (preAsset) sel.value = preAsset.id;

      const sheet = MS.sheet({
        title: '读取内嵌歌词', subtitle: '解析音频文件内嵌的多种歌词格式 · 本地离线读取，不上传文件', icon: 'tag', width: 640,
        body, footer: [
          { label: '取消' },
          { label: '载入到歌词编辑器', primary: true, onClick: async () => {
            const r = current.tags;
            if (!r || !r.ok || !r.lyrics || !r.lyrics.length) { MS.toast('没有可载入的内嵌歌词', 'warn'); return false; }
            const item = r.lyrics.find((x) => x.id === selectedId) || r.lyrics[0];
            if (!item) return false;
            const parsed = MS.sheets.parseEmbeddedItem(item);
            if (!parsed || !parsed.lines) return false;
            if (MS.app) MS.app.checkpoint('读取内嵌歌词');
            const p = S.project;
            // 合并标签到工程元信息（只填充空缺，不覆盖已填内容）
            MS.app.applyTagsToMeta(r, p.meta, { onlyEmpty: true });
            MS.lyricEditor.setLines(parsed.lines, { source: 'embed', format: item.format, origin: `${item.label || item.field} · ${window.api.pathAPI.basename(current.path)}` });
            // 记录内嵌歌词所属源文件，便于之后写回
            p.lyricMeta.embedSource = current.path;
            if (MS.app) { MS.app.markDirty(); MS.app.touch(); }
            MS.app.openBottom('lyrics');
            MS.toast(`已载入内嵌歌词：${parsed.lines.length} 行（${item.label || item.format}）`, 'success', 2800);
            return true;
          } }
        ]
      });
      if (preAsset && preAsset.path) loadById(preAsset.id);
      else if (firstPath) loadPath(firstPath);
      else info.appendChild(U.el('div', { class: 'embed-empty', text: '请选择一个音频文件读取它的内嵌歌词。支持 MP3（ID3v2 USLT / SYLT / TXXX）、FLAC、Ogg / Opus（Vorbis Comment）、M4A / MP4（©lyr，支持 TTML）、WAV（ID3 chunk）、APE / WV（APEv2，只读）。' }));
      void sheet;
    },

    /** 把 media-tags 读到的一段内嵌歌词转换成编辑器行 */
    parseEmbeddedItem(item) {
      const text = String(item.text || '').replace(/^\uFEFF/, '');
      if (!text.trim()) { MS.toast('这段内嵌歌词是空的', 'warn'); return null; }
      try {
        // media-tags 的格式 id：id3-uslt / id3-sylt / id3-txxx / id3-comm / vorbis-lyrics / vorbis-unsynced /
        // vorbis-synced / mp4-lyr / mp4-lrc / mp4-ttml / ape-lyrics / lrc / yrc / qrc / krc / ttml / srt / vtt / txt
        // 这些“容器格式”内部的文本可能是 LRC、增强 LRC（<mm:ss.xx>）、YRC、QRC、TTML 或纯文本，统一按内容识别。
        const fmt = String(item.format || '').toLowerCase();
        let pf;
        if (fmt === 'ttml' || fmt.includes('ttml') || /^\s*<tt[\s>]/i.test(text)) pf = 'ttml';
        else if (fmt === 'yrc') pf = 'yrc';
        else if (fmt === 'qrc') pf = 'qrc';
        else if (fmt === 'krc') pf = 'krc';
        else if (fmt === 'srt') pf = 'srt';
        else if (fmt === 'vtt') pf = 'vtt';
        else if (fmt.startsWith('lrc') || fmt.startsWith('a2') || fmt.startsWith('spl') || fmt.startsWith('eslyric')) pf = 'lrc';
        else pf = F.detect(text) || 'lrc';
        let res = F.parse(text, { format: pf });
        // 某些歌词在 LRC 文本里包了 TTML / YRC / QRC，或者 detect 判为纯文本但其实是增强 LRC
        if (pf === 'txt' && /<\d{1,3}:\d{1,2}[.:]\d{1,3}>/.test(text)) res = F.parse(text, { format: 'lrc' });
        if (!res.lines.length) { MS.toast('没有解析出歌词行', 'warn'); return null; }
        if (res.warnings && res.warnings.length) console.warn('[embed]', res.warnings);
        return res;
      } catch (e) {
        console.error(e);
        MS.toast('解析内嵌歌词失败：' + (e && e.message ? e.message : e), 'error');
        return null;
      }
    },

    /* ======================================================================
     * 2. 写回内嵌歌词到音频文件
     * ==================================================================== */
    /* ======================================================================
     * 2b. 应用接口（Application API）面板
     * ==================================================================== */
    async apiSheet() {
      const st = await window.api.apiServer.status().catch(() => null);
      const cfg = await window.api.apiServer.getConfig().catch(() => null);
      const base = st && st.url ? st.url : `http://127.0.0.1:${(st && st.port) || (cfg && cfg.port) || 17320}`;
      const token = (cfg && cfg.token) || (st && st.token) || '';
      const cmds = MS.api && MS.api.list ? MS.api.list() : [];
      const body = U.el('div', { class: 'exp-layout' });
      const cur = { enabled: !!(cfg && cfg.enabled), port: (cfg && cfg.port) || 17320, token: (cfg && cfg.token) || '' };

      const stBadge = U.el('span', { class: 'badge ' + (st && st.running ? 'green' : 'orange'), text: st && st.running ? '运行中' : (st && st.error ? '启动失败' : '未启动') });
      const portInp = U.el('input', { class: 'input sm num', type: 'number', min: '1024', max: '65535', value: String(cur.port), style: { width: '90px' } });
      const tokInp = U.el('input', { class: 'input sm', value: cur.token, placeholder: '留空 = 不校验（仅本机 127.0.0.1 可访问）', style: { width: '220px' } });
      const c1 = U.el('div', { class: 'exp-card' });
      c1.append(
        rowEl('服务状态', st && st.running ? `${base} · 仅本机回环地址，外部设备无法访问` : ((st && st.error) || '接口未启动：打开左侧开关并点“保存并应用”'), stBadge),
        rowEl('启用本地接口', '开启后软件启动时自动监听端口', switchEl(cur.enabled, (v) => { cur.enabled = v; })),
        rowEl('监听端口', '默认 17320，被占用时自动顺延 +1', portInp),
        rowEl('访问令牌（可选）', '填写后请求需带请求头 X-API-Token 或 ?token=', tokInp)
      );
      const applyRow = U.el('div', { class: 'exp-inline', style: { gap: '8px', flexWrap: 'wrap' } }, [
        U.el('button', { class: 'btn btn-sm btn-primary', text: '保存并应用', onclick: async () => {
          const res = await window.api.apiServer.setConfig({ enabled: cur.enabled, port: parseInt(portInp.value, 10) || 17320, token: tokInp.value.trim() }).catch((e) => ({ error: String(e && e.message || e) }));
          const st2 = res && res.status ? res.status : res;
          MS.toast(st2 && st2.running ? `应用接口已启动：${st2.url}` : (cur.enabled ? '应用接口启动失败：' + ((st2 && st2.error) || '') : '应用接口已关闭'), st2 && st2.running ? 'success' : 'info', 2600);
          sheet.close(); MS.sheets.apiSheet();
        } }),
        U.el('button', { class: 'btn btn-sm', html: MS.icon('refresh', 14) + ' 刷新状态', onclick: () => { sheet.close(); MS.sheets.apiSheet(); } })
      ]);
      body.appendChild(c1);
      body.appendChild(applyRow);

      const tokLine = token ? `  -H "X-API-Token: ${token}"` : '';
      const psTok = token ? ` -Headers @{'X-API-Token'='${token}'}` : '';
      const examples = [
        `# 健康检查 / 命令列表 / 执行命令（curl）`,
        `curl ${base}/api/health`,
        `curl ${base}/api/commands`,
        `curl -X POST ${base}/api/execute${tokLine} -H "Content-Type: application/json" -d "{\"command\":\"app.info\",\"args\":{}}"`,
        ``,
        `# PowerShell（Windows）`,
        `Invoke-RestMethod ${base}/api/health`,
        `Invoke-RestMethod -Method Post -Uri ${base}/api/execute${psTok} -ContentType 'application/json' -Body '{"command":"app.info"}'`,
        ``,
        `# 内置命令行工具（需 Node.js；在软件目录执行）`,
        `node tools/msp-cli.js list`,
        `node tools/msp-cli.js run project.info`,
        `node tools/msp-cli.js run export.mixdown --outPath=D:/music/out.mp3 --format=mp3`,
        ``,
        `# 一条命令示例：导入音频 → 读取内嵌歌词 → 混缩导出带歌词 MP3`,
        `node tools/msp-cli.js run asset.import --paths='["D:/music/song.flac"]'`,
        `node tools/msp-cli.js run lyrics.readEmbedded --assetId=<素材id> --apply=true`,
        `node tools/msp-cli.js run export.mixdown --outPath=D:/music/song.mp3 --format=mp3 --embedLyrics=true`
      ].join('\n');
      const exTa = U.el('textarea', { class: 'textarea', rows: String(Math.min(16, examples.split('\n').length)), readonly: 'readonly', style: { fontFamily: 'var(--font-mono)', fontSize: '11.5px', lineHeight: '1.6', whiteSpace: 'pre', minHeight: '180px' } });
      exTa.value = examples;
      exTa.addEventListener('keydown', (e) => e.stopPropagation());
      const c2 = U.el('div', { class: 'exp-card' });
      c2.append(
        rowEl('调用示例', `接口文档 docs/API.md · 共 ${cmds.length} 个接口命令`, U.el('div', { class: 'exp-inline', style: { gap: '6px' } }, [
          U.el('button', { class: 'btn btn-sm', html: MS.icon('copy', 14) + ' 复制示例', onclick: () => { const ok = U.copyText(examples); MS.toast(ok ? '已复制调用示例' : '复制失败，请手动选择文本复制', ok ? 'success' : 'warn', 1600); } }),
          U.el('button', { class: 'btn btn-sm', html: MS.icon('doc', 14) + ' 复制命令清单', onclick: () => { const ok = U.copyText(cmds.map((c) => c.name + (c.description ? '  — ' + c.description : '')).join('\n')); MS.toast(ok ? `已复制 ${cmds.length} 个命令` : '复制失败', ok ? 'success' : 'warn', 1600); } })
        ]))
      );
      body.appendChild(c2);
      body.appendChild(exTa);

      // 命令清单（按组）
      const groups = {};
      for (const c of cmds) (groups[c.group] = groups[c.group] || []).push(c);
      const groupNames = { app: '应用', project: '工程', asset: '素材库', track: '音轨 / 分组', clip: '音频片段', midi: 'MIDI / 钢琴卷帘', transport: '走带 / 播放', lyrics: '歌词', asr: '语音识别', export: '导出', tags: '媒体标签', marker: '标记点', ui: '界面', settings: '设置' };
      const listWrap = U.el('div', { class: 'exp-card' });
      listWrap.appendChild(U.el('div', { class: 'pt-label', style: { marginBottom: '4px' }, text: `全部接口命令（${cmds.length}）` }));
      for (const g of Object.keys(groups)) {
        listWrap.appendChild(U.el('div', { class: 'insp-section-title', style: { margin: '10px 0 4px' }, text: `${groupNames[g] || g}（${groups[g].length}）` }));
        for (const c of groups[g]) {
          const argTxt = Object.keys(c.args || {}).length ? Object.keys(c.args).map((k) => `${k}${c.args[k].required ? '*' : ''}`).join(', ') : '无参数';
          listWrap.appendChild(U.el('div', { class: 'model-row', style: { padding: '5px 2px' } }, [
            U.el('span', { class: 'mr-ic', html: MS.icon('chevronRight', 12) }),
            U.el('div', { class: 'mr-meta' }, [
              U.el('div', { class: 'mr-name', style: { fontFamily: 'var(--font-mono)', fontSize: '12px' }, text: c.name }),
              U.el('div', { class: 'mr-sub', text: `${c.description || ''} · 参数：${argTxt}` })
            ]),
            U.el('button', { class: 'btn btn-sm', text: '复制', onclick: () => { const ok = U.copyText(c.name); MS.toast(ok ? '已复制命令名' : '复制失败', ok ? 'success' : 'warn', 1200); } })
          ]));
        }
      }
      body.appendChild(listWrap);

      const sheet = MS.sheet({
        title: '应用接口（Application API）', subtitle: '通过接口命令调用编辑器的全部功能 · HTTP/JSON · 本机 127.0.0.1', icon: 'key', width: 720, body,
        footer: [{ label: '关闭' }, { label: '复制全部命令', primary: true, onClick: () => { const ok = U.copyText(cmds.map((c) => c.name).join('\n')); MS.toast(ok ? `已复制 ${cmds.length} 个命令名` : '复制失败', ok ? 'success' : 'warn', 1600); } }]
      });
      void sheet;
    },

    async writeBackSheet() {
      const p = S.project;
      if (!p.lyrics.length) { MS.toast('还没有歌词可以写入', 'warn'); return; }
      const withPath = S.assets.filter((a) => a.path);
      const body = U.el('div', { class: 'exp-layout' });
      const opts = { assetId: (withPath[0] || {}).id || null, mode: 'copy', sylt: true, ttml: false, txxx: true, onlineMeta: true };
      // 默认选中内嵌来源或选中片段素材
      if (p.lyricMeta.embedSource) { const a = withPath.find((x) => x.path === p.lyricMeta.embedSource); if (a) opts.assetId = a.id; }
      const selClips = MS.selectedClips(); if (selClips.length) { const a = withPath.find((x) => x.id === selClips[0].assetId); if (a) opts.assetId = a.id; }

      const card1 = U.el('div', { class: 'exp-card' });
      const sel = U.el('select', { class: 'select' });
      withPath.forEach((a) => sel.appendChild(U.el('option', { value: a.id, text: `${a.name}（${(a.ext || '').toUpperCase()}）` })));
      const status = U.el('div', { class: 'hint', text: '' });
      const metaPreview = U.el('div', { class: 'hint', text: '' });
      card1.append(rowEl('目标音频文件', '将歌词与歌曲信息写入该文件的标签（另存新文件不改原文件）', sel), status, metaPreview);
      body.appendChild(card1);

      const card2 = U.el('div', { class: 'exp-card' });
      card2.append(
        rowEl('保存方式', '写回原文件采用「临时文件写入 → 读回校验 → 原子替换」事务式流程，失败不会改动原文件；不再生成永久 .bak 伴随文件', segEl([{ label: '另存为新文件', value: 'copy' }, { label: '写回原文件（覆盖）', value: 'overwrite' }], opts.mode, (v) => { opts.mode = v; })),
        rowEl('同步歌词 SYLT', 'MP3：除 LRC 文本帧外再写入逐行带毫秒时间的 SYLT 帧（部分播放器支持）', switchEl(opts.sylt, (v) => { opts.sylt = v; })),
        rowEl('TTML 逐字歌词', '仅 M4A / MP4 有效：写入 Apple Music 风格 TTML（©lyr），替代普通 LRC', switchEl(opts.ttml, (v) => { opts.ttml = v; })),
        rowEl('TXXX 扩展帧', 'MP3：额外写入 TXXX:LYRICS / UNSYNCEDLYRICS 帧，兼容更多播放器', switchEl(opts.txxx, (v) => { opts.txxx = v; })),
        rowEl('在线补全歌曲信息', '源文件与工程都缺少标题 / 歌手 / 专辑 / 年份 / 封面时，用 SPW-Lyrics 元数据源自动补全（只补缺失项，不覆盖已有属性）', switchEl(opts.onlineMeta, (v) => { opts.onlineMeta = v; }))
      );
      body.appendChild(card2);
      const hint = U.el('div', { class: 'hint', text: '写入内容：USLT / SYLT / ©lyr / LYRICS（时间轴歌词）+ 歌曲属性。歌曲属性以源文件已有标签为底，仅用工程里已填写的非空字段覆盖；未填写的标题 / 歌手 / 专辑 / 年份 / 流派 / 备注 / 封面全部沿用源文件，标题留空时回退为音频文件名，不会写成“未命名工程”。FLAC / Ogg 保留其它自有字段；WAV 写入 ID3 chunk；APEv2（.ape）为只读格式。' });
      body.appendChild(hint);

      let curInfo = null;
      async function refreshStatus() {
        const a = withPath.find((x) => x.id === sel.value);
        if (!a) return;
        status.textContent = '正在检查文件标签…';
        metaPreview.textContent = '';
        curInfo = await window.api.tags.read(a.path);
        if (curInfo && curInfo.ok) {
          status.textContent = `${fmtTagValue(curInfo)} · ${curInfo.writable === false ? '⚠ 此格式为只读，无法写回' : '✓ 支持写回内嵌歌词'}`;
          status.style.color = curInfo.writable === false ? 'var(--orange)' : 'var(--text-3)';
          const m = MS.exporter.buildTagMeta({ sylt: opts.sylt, ttml: opts.ttml, txxx: opts.txxx });
          MS.exporter.syncMetaWithSource && MS.exporter.syncMetaWithSource(m, curInfo, a.path);
          const st = curInfo.tags || {};
          const pick = (k) => m[k] || st[k] || '';
          metaPreview.textContent = `写回后的歌曲属性预览 · 标题：${pick('title') || a.name.replace(/\.[^.]+$/, '')} · 歌手：${pick('artist') || '（沿用原值/空）'} · 专辑：${pick('album') || '（沿用原值/空）'} · 封面：${(m.cover === '' ? '移除' : (m.cover || (curInfo.cover ? '保留原封面' : '无')))}`;
        } else status.textContent = '读取失败：' + ((curInfo && curInfo.error) || '');
      }
      sel.addEventListener('change', () => { opts.assetId = sel.value; refreshStatus(); });
      if (withPath.length) { sel.value = opts.assetId; refreshStatus(); }

      MS.sheet({
        title: '写回内嵌歌词', subtitle: '把当前歌词与歌曲信息写入音频文件的标签 · 多容器支持', icon: 'tag', width: 600,
        body, footer: [
          { label: '取消' },
          { label: '开始写入', primary: true, onClick: async () => {
            const a = withPath.find((x) => x.id === sel.value);
            if (!a) { MS.toast('没有可写入的本地音频文件', 'warn'); return false; }
            if (curInfo && curInfo.writable === false) { MS.toast('该文件格式为只读（APEv2 等），无法写回', 'error'); return false; }
            const meta = MS.exporter.buildTagMeta({ sylt: opts.sylt, ttml: opts.ttml, txxx: opts.txxx });
            MS.exporter.syncMetaWithSource && MS.exporter.syncMetaWithSource(meta, curInfo, a.path);
            let enrichedInfo = null;
            if (opts.onlineMeta) {
              try { enrichedInfo = await MS.exporter.enrichTagMetaFromOnline(meta, curInfo, { path: a.path, duration: a.duration }); }
              catch { enrichedInfo = null; }
            }
            if (MS.meta) { meta.title = MS.meta.stripV0(meta.title); meta.artist = MS.meta.stripV0(meta.artist); }
            const dir = window.api.pathAPI.dirname(a.path);
            const base = window.api.pathAPI.basename(a.path, window.api.pathAPI.extname(a.path));
            const ext = window.api.pathAPI.extname(a.path) || '.mp3';
            let dest;
            if (opts.mode === 'overwrite') {
              // 不再生成 .bak 伴随文件：主进程采用临时文件写入 → 读回校验 → 原子替换，失败不改动原文件
              dest = a.path;
            } else {
              dest = await window.api.saveDialog({ title: '另存为带内嵌歌词的音频', defaultPath: window.api.pathAPI.join(dir, `${base}（带歌词）${ext}`), filters: [{ name: '音频文件', extensions: [ext.replace('.', '')] }] });
              if (!dest) return false;
            }
            const res = await window.api.tags.write(a.path, dest, meta);
            if (!res || !res.ok) { MS.toast('写入失败：' + ((res && res.error) || '未知错误'), 'error'); return false; }
            const enrichedNote = enrichedInfo && enrichedInfo.enriched ? `（在线补全：${enrichedInfo.fields.join(' / ')}${enrichedInfo.source ? ' · ' + enrichedInfo.source : ''}）` : '';
            MS.toast(`已写入内嵌歌词与歌曲属性 → ${window.api.pathAPI.basename(dest)}${enrichedNote}`, 'success', 3600);
            if (MS.app) { MS.app.log('写入内嵌歌词', dest, res); }
            window.api.showItem(dest);
            return true;
          } }
        ]
      });
    },

    /* ======================================================================
     * 3. 导出面板
     * ==================================================================== */
    async exportSheet() {
      this.init();
      const p = S.project;
      const st = S.settings.export;
      const hasSel = S.selection.ids.length > 0 && (S.selection.kind === 'clip' || S.selection.kind === 'midi');
      const body = U.el('div', { class: 'exp-layout' });
      const ff = await MS.exporter.ensureFfmpeg();

      const types = [
        { value: 'mix', label: '混缩成品音频', desc: '所有音轨合并成一首，可内嵌歌词与封面', icon: 'export' },
        { value: 'stems', label: '分轨导出', desc: '每条音轨单独导出为一个文件', icon: 'sliders' },
        { value: 'selection', label: '选区 / 片段导出', desc: '只导出循环选区或选中片段', icon: 'crop' },
        { value: 'lyrics', label: '歌词文件', desc: 'LRC / A2 / SRT / VTT / TTML / YRC / QRC / TXT', icon: 'lyrics' },
        { value: 'package', label: '打包工程', desc: '工程文件 + 全部素材打包到文件夹', icon: 'folder' }
      ];
      let curType = st.content === 'stems' ? 'stems' : 'mix';
      if (st.content === 'selection' && hasSel) curType = 'selection';
      if (st.content === 'lyrics' || st.content === 'package') curType = st.content;

      const grid = U.el('div', { class: 'exp-type-grid' });
      grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
      const dyn = U.el('div', { class: 'exp-layout' });
      const progWrap = U.el('div', { class: 'export-progress hidden' }, [
        U.el('div', { class: 'progressbar' }, U.el('i')),
        U.el('div', { class: 'ep-text' }, [U.el('span', { class: 'spinner' }), U.el('span', { class: 'ep-label', text: '准备中…' })])
      ]);
      const progFill = progWrap.querySelector('.progressbar > i');
      const progLabel = progWrap.querySelector('.ep-label');
      const setProg = (pct, text) => {
        progWrap.classList.remove('hidden');
        if (pct != null) progFill.style.width = `${U.clamp(pct, 0, 100)}%`;
        if (text != null) progLabel.textContent = text;
      };
      const onExpProg = (d) => { if (d) setProg(null, d.message || d.stage || '处理中…'); };
      MS.bus.on('export:progress', onExpProg);

      let exportBtnLabel = '开始导出';
      let doExport = null;

      const cards = new Map();
      for (const t of types) {
        const card = U.el('button', { class: 'exp-type' }, [
          U.el('span', { class: 'et-ic', html: MS.icon(t.icon, 18) }),
          U.el('b', { text: t.label }),
          U.el('span', { text: t.desc })
        ]);
        card.addEventListener('click', () => { curType = t.value; syncType(); });
        cards.set(t.value, card);
        grid.appendChild(card);
      }
      body.append(grid, dyn, progWrap);

      function fieldGrid(children) { const c = U.el('div', { class: 'exp-card' }); children.forEach((x) => x && c.appendChild(x)); return c; }

      function syncType() {
        for (const [k, c] of cards) c.classList.toggle('active', k === curType);
        dyn.innerHTML = '';
        exportBtnLabel = '开始导出';
        const opts = S.settings.export;

        const fmtOptions = ff.exists ? [
          { value: 'mp3', label: 'MP3（有损 · 通用）' }, { value: 'flac', label: 'FLAC（无损 · 可内嵌歌词）' },
          { value: 'm4a', label: 'M4A / AAC（Apple 生态）' }, { value: 'ogg', label: 'Ogg Vorbis' },
          { value: 'opus', label: 'Opus' }, { value: 'wav', label: 'WAV（PCM 无损）' }
        ] : [{ value: 'wav', label: 'WAV（PCM 无损）' }];
        const srOptions = [{ value: 44100, label: '44.1 kHz（CD）' }, { value: 48000, label: '48 kHz' }, { value: 22050, label: '22.05 kHz（省空间）' }, { value: 16000, label: '16 kHz（语音）' }];

        if (curType === 'mix' || curType === 'selection') {
          if (curType === 'mix' && !ff.exists) dyn.appendChild(U.el('div', { class: 'hint', style: { color: 'var(--orange)' }, text: '未检测到 ffmpeg：目前只能导出 WAV。安装 ffmpeg 或将其放入程序 resources/ffmpeg 目录后可使用 MP3 / FLAC / M4A 等格式。' }));
          if (curType === 'selection') {
            const dur = MS.ops.selectionRange();
            dyn.appendChild(fieldGrid([
              rowEl('导出范围', dur ? `循环选区 ${U.fmtTimeCs(dur.from)} → ${U.fmtTimeCs(dur.to)}（${U.fmtTimeCs(dur.to - dur.from)}）` : hasSel ? '已选中的片段（按各自所在轨道的混合结果导出整段）' : '循环选区为空，将导出从播放头到结尾', U.el('span', { class: 'badge accent', text: dur ? '循环选区' : hasSel ? '选中片段' : '无选区' }))
            ]));
          }
          if (!fmtOptions.some((o) => o.value === opts.format)) opts.format = 'wav';
          const bitrateOpts = opts.format === 'mp3' ? [{ value: '128k', label: '128 kbps' }, { value: '192k', label: '192 kbps' }, { value: '256k', label: '256 kbps' }, { value: '320k', label: '320 kbps（推荐）' }]
            : [{ value: '96k', label: '96 kbps' }, { value: '128k', label: '128 kbps' }, { value: '192k', label: '192 kbps' }, { value: '256k', label: '256 kbps（推荐）' }];
          if (!bitrateOpts.some((o) => o.value === opts.bitrate)) opts.bitrate = bitrateOpts[bitrateOpts.length - 1].value;
          const hasLossy = ['mp3', 'm4a', 'ogg', 'opus'].includes(opts.format);
          dyn.appendChild(fieldGrid([
            rowEl('音频格式', '导出后自动写入标签与内嵌歌词', selectEl(fmtOptions, opts.format, (v) => { opts.format = v; S.saveSettings(); syncType(); })),
            hasLossy ? rowEl('比特率', 'MP3 / AAC / Opus 有损压缩质量', selectEl(bitrateOpts, opts.bitrate, (v) => { opts.bitrate = v; S.saveSettings(); })) : null,
            rowEl('采样率', '重采样会由 ffmpeg 高质量完成', selectEl(srOptions, opts.sampleRate, (v) => { opts.sampleRate = parseInt(v, 10); S.saveSettings(); })),
            rowEl('内嵌歌词', 'MP3：USLT + SYLT；FLAC / Ogg：LYRICS；M4A：©lyr；WAV：ID3 chunk', switchEl(opts.embedLyrics, (v) => { opts.embedLyrics = v; S.saveSettings(); })),
            rowEl('写入 SYLT 同步帧（MP3）', '逐行带时间戳的同步歌词，兼容更多车载 / 播放器', switchEl(opts.lyricMode === 'lrc+sylt', (v) => { opts.lyricMode = v ? 'lrc+sylt' : 'lrc'; S.saveSettings(); })),
            opts.format === 'm4a' ? rowEl('TTML 逐字歌词（M4A）', 'Apple Music 风格逐字歌词写入 ©lyr', switchEl(opts.lyricMode === 'ttml', (v) => { opts.lyricMode = v ? 'ttml' : (S.settings.export.lyricMode === 'lrc+sylt' ? 'lrc+sylt' : 'lrc'); S.saveSettings(); syncType(); })) : null,
            rowEl('内嵌封面', '把歌曲封面图写入音频文件（MP3 APIC / FLAC PICTURE / M4A covr / Ogg METADATA_BLOCK_PICTURE）', switchEl(opts.embedCover, (v) => { opts.embedCover = v; S.saveSettings(); }))
          ]));
          exportBtnLabel = curType === 'selection' ? '导出选区音频' : '导出混缩成品';
          doExport = async () => {
            const rangeOpts = curType === 'selection' ? (() => { const rg = MS.ops.selectionRange(); return rg ? { range: rg } : {}; })() : {};
            if (opts.format !== 'wav' && ff.exists) {
              const out = await window.api.saveDialog({ title: '导出音频', defaultPath: `${MS.exporter.safeName(p.meta.title || p.name)}${curType === 'selection' && rangeOpts.range ? '_片段' : ''}.${opts.format}`, filters: [{ name: opts.format.toUpperCase() + ' 音频', extensions: [opts.format] }] });
              if (!out) return false;
              setProg(2, '正在离线混缩…');
              const res = await MS.exporter.exportMixTo(out, { ...rangeOpts, format: opts.format, bitrate: opts.bitrate, sampleRate: opts.sampleRate, embedLyrics: opts.embedLyrics, embedCover: opts.embedCover, lyricMode: opts.lyricMode });
              if (!res.ok) { MS.toast('导出失败：' + res.error, 'error', 5000); setProg(0, '导出失败'); return false; }
              MS.toast('导出成功：' + window.api.pathAPI.basename(out), 'success', 3200);
              window.api.showItem(out);
              return true;
            }
            const out = await window.api.saveDialog({ title: '导出 WAV 音频', defaultPath: `${MS.exporter.safeName(p.meta.title || p.name)}${curType === 'selection' && rangeOpts.range ? '_片段' : ''}.wav`, filters: [{ name: 'WAV 音频', extensions: ['wav'] }] });
            if (!out) return false;
            setProg(5, '正在离线混缩…');
            const res = await MS.exporter.exportMixWav(out, { ...rangeOpts, embedLyrics: opts.embedLyrics, embedCover: opts.embedCover, lyricMode: opts.lyricMode });
            if (!res.ok) { MS.toast('导出失败：' + res.error, 'error', 5000); return false; }
            MS.toast('导出成功：' + window.api.pathAPI.basename(out), 'success', 3200);
            window.api.showItem(out);
            return true;
          };
        } else if (curType === 'stems') {
          const audioTracks = p.tracks.filter((t) => (t.type === 'audio' && p.clips.some((c) => c.trackId === t.id)) || (t.type === 'midi' && p.midiClips.some((c) => c.trackId === t.id)));
          dyn.appendChild(fieldGrid([
            rowEl('将导出以下音轨', '每条音轨（含 MIDI 合成音色）单独导出为一个文件，不受静音 / 独奏影响', U.el('span', { class: 'badge accent', text: `${audioTracks.length} 条` })),
            rowEl('分轨格式', '无损优先', segEl([{ label: 'WAV', value: 'wav' }, { label: 'FLAC', value: 'flac' }, { label: 'MP3', value: 'mp3' }].filter((o) => o.value === 'wav' || ff.exists || o.value === 'wav'), opts.stemFormat || 'wav', (v) => { opts.stemFormat = v; S.saveSettings(); })),
            U.el('div', { class: 'hint', text: audioTracks.length ? audioTracks.map((t, i) => `${i + 1}. ${U.escapeHtml(t.name)}`).join('　') : '工程里还没有音频 / MIDI 片段' })
          ]));
          exportBtnLabel = '选择文件夹并导出分轨';
          doExport = async () => {
            if (!audioTracks.length) { MS.toast('没有可导出的音轨', 'warn'); return false; }
            const dir = await window.api.chooseDir(p.path || '');
            if (!dir) return false;
            const res = await MS.exporter.exportStems(dir);
            if (!res.ok) { MS.toast('分轨导出失败：' + res.error, 'error', 5000); return false; }
            MS.toast(`已导出 ${res.count} 条分轨 → ${dir}`, 'success', 3600);
            await window.api.openPath(dir);
            return true;
          };
        } else if (curType === 'lyrics') {
          const lyricFormats = [
            { value: 'lrc', label: 'LRC 标准歌词（.lrc）' }, { value: 'a2', label: '增强 LRC · A2 逐字（.lrc）' },
            { value: 'srt', label: 'SRT 字幕（.srt）' }, { value: 'vtt', label: 'WebVTT 字幕（.vtt）' },
            { value: 'ttml', label: 'TTML 逐字歌词 · Apple Music（.ttml）' }, { value: 'yrc', label: '网易云 YRC（.yrc）' },
            { value: 'qrc', label: 'QQ 音乐 QRC 明文（.qrc）' }, { value: 'txt', label: '纯文本（.txt）' }
          ];
          const lopt = { format: 'lrc', bilingual: true, withMeta: true };
          dyn.appendChild(fieldGrid([
            rowEl('歌词格式', '严格遵循各平台格式规范，兼容主流播放器', selectEl(lyricFormats, lopt.format, (v) => { lopt.format = v; syncType(); }, 'select')),
            rowEl('双语歌词', '主歌词后紧跟翻译行（LRC / SRT / VTT / TTML 均支持）', switchEl(lopt.bilingual, (v) => { lopt.bilingual = v; })),
            rowEl('写入歌曲信息头', 'LRC 的 [ti:] [ar:] [al:] [length:] 等标签', switchEl(lopt.withMeta, (v) => { lopt.withMeta = v; })),
            U.el('div', { class: 'hint', text: `当前歌词：${p.lyrics.length} 行（${p.lyrics.filter((l) => l.start != null).length} 行已定时，${p.lyrics.filter((l) => l.words && l.words.length).length} 行含逐字时间）` })
          ]));
          exportBtnLabel = '导出歌词文件';
          doExport = async () => {
            const res = await MS.exporter.exportLyric(lopt.format, { bilingual: lopt.bilingual, withMeta: lopt.withMeta });
            return res && res.ok;
          };
        } else {
          dyn.appendChild(fieldGrid([
            rowEl('打包内容', '工程文件（.mep）+ media/ 目录（全部用到的音频素材）', U.el('span', { class: 'badge accent', text: `${S.assets.length} 个素材` })),
            U.el('div', { class: 'hint', text: '选择（或新建）一个目标文件夹，程序会在其中生成「工程名.mep」和 media 文件夹，并把所有音频复制进去；工程内的素材路径会改写为相对路径，整个文件夹可直接拷贝分享。还可以进一步压缩为 .zip。' })
          ]));
          exportBtnLabel = '一键打包工程';
          doExport = async () => { return await MS.exporter.packageProject(); };
        }
        const foot = sheet && sheet.footer && sheet.footer.querySelector('#exp-go');
        if (foot) foot.textContent = exportBtnLabel;
      }

      const sheet = MS.sheet({
        title: '导出', subtitle: '离线混缩 · 分轨 · 歌词 · 工程打包', icon: 'export', width: 640,
        body, footer: [
          { label: '关闭', onClick: () => { MS.bus.off('export:progress', onExpProg); } },
          { label: exportBtnLabel, primary: true, id: 'exp-go', close: false, onClick: async () => {
            if (!doExport) return false;
            const go = sheet.footer.querySelector('#exp-go');
            go.disabled = true;
            try {
              const ok = await doExport();
              if (ok) sheet.close();
              else setProg(0, '已取消或未完成');
              if (ok) progWrap.classList.add('hidden');
            } catch (e) {
              console.error(e);
              MS.toast('导出出错：' + (e && e.message ? e.message : e), 'error', 5000);
              setProg(0, '导出出错');
            } finally { go.disabled = false; }
            return false;
          } }
        ],
        onClose: () => MS.bus.off('export:progress', onExpProg)
      });
      syncType();
      const go = sheet.footer.querySelector('#exp-go');
      if (go) go.textContent = curType === 'selection' ? '导出选区音频' : exportBtnLabel;
    },

    /* ======================================================================
     * 4. 设置（System Settings 风格）
     * ==================================================================== */
    async settingsSheet(initialPane) {
      this.init();
      const panes = [
        { id: 'appearance', label: '外观', icon: 'sun' },
        { id: 'editing', label: '编辑与走带', icon: 'sliders' },
        { id: 'asr', label: '语音识别', icon: 'mic' },
        { id: 'shortcuts', label: '快捷键', icon: 'keyboard' },
        { id: 'api', label: '应用接口', icon: 'key' },
        { id: 'about', label: '关于', icon: 'info' }
      ];
      let cur = initialPane || 'appearance';
      const wrap = U.el('div', { class: 'settings-layout' });
      const nav = U.el('div', { class: 'settings-nav' });
      const pane = U.el('div', { class: 'settings-pane' });
      wrap.append(nav, pane);

      const navBtns = {};
      for (const pn of panes) {
        const b = U.el('button', { html: `${MS.icon(pn.icon, 15)}<span>${pn.label}</span>` });
        b.addEventListener('click', () => { cur = pn.id; renderPane(); });
        navBtns[pn.id] = b; nav.appendChild(b);
      }

      const st = S.settings;
      function group(rows) { const g = U.el('div', { class: 'settings-group' }); rows.forEach((r) => r && g.appendChild(r)); return g; }
      function srow(title, desc, ctrl, wide) {
        return U.el('div', { class: 'srow' }, [
          U.el('div', { class: 'sl2' }, [U.el('b', { text: title }), desc ? U.el('span', { text: desc }) : null]),
          U.el('div', { class: 'sctrl' + (wide ? ' wide' : '') }, ctrl)
        ]);
      }

      async function renderPane() {
        for (const k of Object.keys(navBtns)) navBtns[k].classList.toggle('active', k === cur);
        pane.innerHTML = '';
        if (cur === 'appearance') {
          pane.innerHTML = `<h3>外观</h3><div class="sp-desc">Liquid Glass 液态玻璃设计 · 玻璃只用于工具条与浮层，内容层保持实色 · 深色 / 浅色双主题。</div>`;
          pane.appendChild(group([
            srow('外观模式', '深色、浅色，或跟随系统', segEl([{ label: '深色', value: 'dark' }, { label: '浅色', value: 'light' }, { label: '跟随系统', value: 'auto' }], st.theme, (v) => { st.theme = v; S.saveSettings(); MS.app.applyTheme(); }), true),
            srow('强调色', '按钮、选区、开关与焦点高亮', (() => {
              const row = U.el('div', { class: 'color-row' });
              for (const c of ['#0a84ff', '#bf5af2', '#ff375f', '#ff9f0a', '#30d158', '#64d2ff', '#5e5ce6', '#98989d']) {
                const d = U.el('button', { class: `color-dot${st.accent === c ? ' active' : ''}`, style: { background: c, color: c }, title: c });
                d.addEventListener('click', () => { st.accent = c; S.saveSettings(); MS.app.applyTheme(); renderPane(); });
                row.appendChild(d);
              }
              return row;
            })())
          ]));
          pane.appendChild(group([
            srow('减少透明度', '关闭玻璃模糊与折射，浮层改用不透明实色底（也可在系统中开启「减少透明度」）', switchEl(!!st.reduceTransparency, (v) => { st.reduceTransparency = v; S.saveSettings(); MS.app.applyTheme(); MS.queueGlassRefresh && MS.queueGlassRefresh(); })),
            srow('减少动态效果', '收紧弹簧与面板过渡，保留淡入淡出（也可在系统中开启「减少动态效果」）', switchEl(!!st.reduceMotion, (v) => { st.reduceMotion = v; S.saveSettings(); MS.app.applyTheme(); }))
          ]));
          pane.appendChild(group([
            srow('自动保存快照', '每隔一段时间把工程快照写入本机（崩溃 / 误操作后可在「文件 → 恢复快照」找回）', selectEl([{ value: 30, label: '每 30 秒' }, { value: 60, label: '每 1 分钟' }, { value: 120, label: '每 2 分钟' }, { value: 300, label: '每 5 分钟' }, { value: 0, label: '关闭' }], st.autosaveSec, (v) => { st.autosaveSec = parseInt(v, 10); S.saveSettings(); }), true)
          ]));
        } else if (cur === 'editing') {
          pane.innerHTML = `<h3>编辑与走带</h3><div class="sp-desc">时间轴吸附、节拍器与波形视图的默认行为。</div>`;
          pane.appendChild(group([
            srow('时间轴吸附', '拖动 / 裁剪片段时对齐到网格', switchEl(st.snapEnabled, (v) => { st.snapEnabled = v; S.view.snap = v; S.saveSettings(); MS.app.syncSnapUI && MS.app.syncSnapUI(); })),
            srow('吸附单位', '按节拍网格或按秒数网格', segEl([{ label: '按拍', value: 'beat' }, { label: '按秒', value: 'sec' }], st.snapUnit, (v) => { st.snapUnit = v; S.view.snapUnit = v; S.saveSettings(); MS.app.syncSnapUI && MS.app.syncSnapUI(); })),
            srow('吸附网格密度', '按拍模式下每拍的细分（分音符）', selectEl([{ value: 1, label: '1/4 音符 · 整拍' }, { value: 2, label: '1/8 音符' }, { value: 4, label: '1/16 音符（推荐）' }, { value: 8, label: '1/32 音符' }, { value: 16, label: '1/64 音符' }], st.snapDiv, (v) => { st.snapDiv = parseInt(v, 10); S.view.snapDiv = st.snapDiv; S.saveSettings(); MS.app.syncSnapUI && MS.app.syncSnapUI(); }), true),
            srow('节拍器默认开启', '播放时按 BPM 与拍号发出节拍声', switchEl(st.metronome, (v) => { st.metronome = v; S.saveSettings(); MS.app.syncMetroUI && MS.app.syncMetroUI(); })),
            srow('播放头自动跟随', '播放时时间轴自动滚动跟随', switchEl(st.followPlayhead !== false, (v) => { st.followPlayhead = v; S.view.follow = v; S.saveSettings(); MS.timeline && MS.timeline.syncFollow && MS.timeline.syncFollow(); }))
          ]));
          pane.appendChild(group([
            srow('主输出音量', '与走带控制条上的音量滑块同步', (() => {
              const r = U.el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(st.masterVolume), style: { width: '140px' } });
              MS.inspector.paintSlider(r);
              r.addEventListener('input', () => { st.masterVolume = parseFloat(r.value); MS.inspector.paintSlider(r); MS.audio.setMasterVolume(st.masterVolume); MS.app.syncMasterVolumeUI && MS.app.syncMasterVolumeUI(); });
              r.addEventListener('change', () => S.saveSettings());
              return r;
            })())
          ]));
        } else if (cur === 'asr') {
          await renderAsrPane();
        } else if (cur === 'api') {
          await renderApiPane();
        } else if (cur === 'shortcuts') {
          pane.innerHTML = `<h3>快捷键</h3><div class="sp-desc">点击任意快捷键按钮后按下新的组合键即可自定义；Esc 取消。修改会立即生效并保存。</div>`;
          const table = U.el('div', { class: 'keymap-table' });
          const list = MS.shortcuts ? MS.shortcuts.list() : [];
          for (const it of list) {
            const btn = U.el('button', { class: 'kbd', text: MS.shortcuts.labelOf(it), title: '点击修改' });
            btn.addEventListener('click', () => {
              if (MS.shortcuts.recording) return;
              MS.shortcuts.beginRecord(it.id, btn);
            });
            table.appendChild(U.el('div', { class: 'keymap-row' }, [U.el('span', { text: it.label }), btn]));
          }
          pane.appendChild(table);
          pane.appendChild(U.el('div', { style: { marginTop: '14px', display: 'flex', gap: '8px' } }, [
            U.el('button', { class: 'btn btn-sm', text: '恢复默认快捷键', onclick: () => { st.shortcuts = {}; S.saveSettings(); MS.shortcuts.rebuild(); renderPane(); MS.toast('已恢复默认快捷键', 'success'); } })
          ]));
        } else {
          const info = await window.api.appInfo();
          const ff = await MS.exporter.ensureFfmpeg();
          const asrI = await window.api.asr.info().catch(() => null);
          pane.innerHTML = `<h3>关于 Melody Studio Pro</h3><div class="sp-desc">轻量化本地音乐编辑器 · 多轨剪辑 + 多格式歌词 + 本地离线语音识别。</div>`;
          pane.appendChild(group([
            srow('版本', 'Melody Studio Pro', U.el('span', { class: 'badge accent', text: 'v' + info.version })),
            srow('运行环境', `Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`, U.el('span', { class: 'badge', text: info.platform })),
            srow('硬件', `${info.cpus} 核 CPU · 约 ${(info.totalMemMB / 1024).toFixed(1)} GB 内存`, U.el('span', { class: 'badge ' + (info.cpus >= 8 && info.totalMemMB >= 8000 ? 'green' : 'orange'), text: info.cpus >= 8 && info.totalMemMB >= 8000 ? '推荐高精度模型' : '推荐轻量模型' })),
            srow('FFmpeg', ff.exists ? ff.path : '未检测到：仅支持导出 WAV', U.el('span', { class: 'badge ' + (ff.exists ? 'green' : 'orange'), text: ff.exists ? (ff.path.indexOf('resources') >= 0 ? '内置可用' : '可用') : '缺失' })),
            srow('Whisper 语音识别', asrI && asrI.whisper && asrI.whisper.path ? `${asrI.whisper.path}${asrI.models && asrI.models.length ? ' · 内置模型 ' + asrI.models.map((m) => m.name).join(' / ') : ''}` : '未找到 whisper-cli 可执行文件', U.el('span', { class: 'badge ' + (asrI && asrI.whisper && asrI.whisper.path ? 'green' : 'orange'), text: asrI && asrI.whisper && asrI.whisper.path ? (asrI.whisper.builtin ? '内置可用' : '可用') : '缺失' })),
            srow('数据目录', info.userData, U.el('button', { class: 'btn btn-sm', text: '打开', onclick: () => window.api.openPath(info.userData) }))
          ]));
          pane.appendChild(U.el('div', { class: 'hint', text: '所有音频解析、歌词读写、混缩与语音识别均在本机离线完成；软件不包含任何联网上传功能。' }));
        }
      }

      async function renderApiPane() {
        const srv = await window.api.apiServer.status().catch(() => null);
        const cfg = await window.api.apiServer.getConfig().catch(() => null);
        pane.innerHTML = `<h3>应用接口（本地 HTTP API）</h3><div class="sp-desc">把编辑器全部功能暴露成本机 HTTP/JSON 接口，可用终端、curl、PowerShell、Python 或自己的脚本调用：导入音频、编辑多轨、读写歌词、语音识别、混缩导出等。默认只监听 127.0.0.1，外部设备无法访问。</div>`;
        const cur = { enabled: !!(cfg && cfg.enabled), port: (cfg && cfg.port) || 17320, token: (cfg && cfg.token) || '' };
        const portInp = U.el('input', { class: 'input sm num', type: 'number', min: '1024', max: '65535', value: String(cur.port), style: { width: '90px' } });
        const tokInp = U.el('input', { class: 'input sm', value: cur.token, placeholder: '留空 = 不校验（仅本机可访问）', style: { width: '190px' } });
        const statusLine = srv && srv.running ? `● 运行中：${srv.url}` : (srv && srv.error ? '⚠ 启动失败：' + srv.error : '○ 未启动（保存并应用后生效）');
        const applyBtn = U.el('button', { class: 'btn btn-sm btn-primary', text: '保存并应用', onclick: async () => {
          const res = await window.api.apiServer.setConfig({ enabled: cur.enabled, port: parseInt(portInp.value, 10) || 17320, token: tokInp.value.trim() }).catch((e) => ({ status: { error: String(e && e.message || e) } }));
          const st2 = res && res.status ? res.status : res;
          MS.toast(st2 && st2.running ? `应用接口已启动：${st2.url}` : (st2 && st2.enabled ? '应用接口启动失败：' + (st2.error || '') : '应用接口已关闭'), st2 && st2.running ? 'success' : 'info', 2600);
          renderApiPane();
        } });
        pane.appendChild(group([
          srow('启用本地接口', '开启后软件启动时自动监听本机端口（修改后点“保存并应用”生效）', switchEl(cur.enabled, (v) => { cur.enabled = v; })),
          srow('监听端口', '默认 17320；被占用时会自动顺延', portInp),
          srow('访问令牌（可选）', '填写后请求需带 X-API-Token 请求头或 ?token=', tokInp),
          srow('当前状态', statusLine, applyBtn)
        ]));
        pane.appendChild(U.el('div', { class: 'exp-inline', style: { gap: '8px', flexWrap: 'wrap', marginTop: '10px' } }, [
          U.el('button', { class: 'btn btn-sm', html: MS.icon('doc', 14) + ' 查看全部接口命令与调用示例…', onclick: () => { MS.sheets.apiSheet(); } })
        ]));
        pane.appendChild(U.el('div', { class: 'hint', style: { marginTop: '10px' }, text: '命令行调用：node tools/msp-cli.js list ｜ node tools/msp-cli.js run app.info ｜ node tools/msp-cli.js run lyrics.readEmbedded --assetId=<素材id>。完整说明见项目 docs/API.md。' }));
      }

      async function renderAsrPane() {
        const asrCfg = S.settings.asr;
        pane.innerHTML = `<h3>语音识别（本地离线）</h3><div class="sp-desc">使用 whisper.cpp 把音频人声转成带时间轴的歌词，全程本机运算。安装包已内置 whisper-cli 引擎与 Base 模型（开箱即用），也可以下载更高精度模型或导入本地 ggml 模型。</div>`;
        const models = await window.api.asr.models();
        const asrInfo = await window.api.asr.info().catch(() => null);
        if (!pane.isConnected) return;
        // 当前模型（未显式选择时使用内置默认模型）
        const builtinFirst = (models.list || []).find((x) => x.builtin);
        const curName = asrCfg.modelPath ? window.api.pathAPI.basename(asrCfg.modelPath) : (builtinFirst ? `${builtinFirst.name}（内置默认）` : '未选择');
        const curOk = asrCfg.modelPath ? await window.api.exists(asrCfg.modelPath) : !!builtinFirst;
        const modelInfo = U.el('div', { class: 'hint', text: `当前模型：${curName} ${curOk ? '✓' : '⚠ 文件不存在，请重新选择'}${asrInfo && asrInfo.whisper && asrInfo.whisper.path ? ` · 引擎：${asrInfo.whisper.builtin ? '内置 ' : ''}${asrInfo.whisper.name}` : ''}` });
        pane.appendChild(group([
          srow('语言', '识别语言（中文歌曲推荐 zh）', selectEl([{ value: 'zh', label: '中文' }, { value: 'auto', label: '自动检测' }, { value: 'en', label: '英语' }, { value: 'ja', label: '日语' }, { value: 'ko', label: '韩语' }], asrCfg.language, (v) => { asrCfg.language = v; S.saveSettings(); })),
          srow('线程数', '0 = 自动（CPU 核心数 - 1）', (() => { const i = U.el('input', { class: 'input sm num', type: 'number', min: '0', max: '64', value: String(asrCfg.threads || 0), style: { width: '70px' } }); i.addEventListener('change', () => { asrCfg.threads = parseInt(i.value, 10) || 0; S.saveSettings(); }); return i; })()),
          srow('提示词（可选）', '给模型一些歌词 / 歌名 / 人名提示，识别更准确', (() => { const i = U.el('input', { class: 'input sm', value: asrCfg.prompt || '', placeholder: '例如：翻唱《夜曲》周杰伦', maxlength: '120' }); i.addEventListener('change', () => { asrCfg.prompt = i.value.trim(); S.saveSettings(); }); return i; })(), true),
          srow('whisper 可执行文件', '留空则自动在程序目录 / PATH 中查找 whisper-cli', (() => {
            const i = U.el('input', { class: 'input sm', value: asrCfg.exePath || '', placeholder: 'whisper-cli.exe 完整路径', style: { width: '170px' } });
            i.addEventListener('change', () => { asrCfg.exePath = i.value.trim(); S.saveSettings(); });
            const b = U.el('button', { class: 'icon-btn', html: MS.icon('folder', 14), title: '浏览…', onclick: async () => { const paths = await window.api.openDialog('any', false); if (paths && paths[0]) { i.value = paths[0]; asrCfg.exePath = paths[0]; S.saveSettings(); } } });
            return U.el('div', { class: 'exp-inline' }, [i, b]);
          })())
        ]));
        pane.appendChild(modelInfo);

        // 已安装模型
        const listBox = U.el('div', { class: 'settings-group' });
        if (!models.list.length) listBox.appendChild(U.el('div', { class: 'srow' }, U.el('div', { class: 'sl2' }, [U.el('b', { text: '还没有本地模型' }), U.el('span', { text: `模型目录：${models.dir}` })])));
        for (const m of models.list) {
          // 内置模型：设置里未显式指定模型时视为“使用中”
          const active = m.builtin ? (!asrCfg.modelPath || asrCfg.modelPath === m.path) : asrCfg.modelPath === m.path;
          const rowM = U.el('div', { class: 'model-row' }, [
            U.el('span', { class: 'mr-ic', html: MS.icon('models', 16) }),
            U.el('div', { class: 'mr-meta' }, [
              U.el('div', { class: 'mr-name', text: m.name + (m.builtin ? ' · 内置' : '') }),
              U.el('div', { class: 'mr-sub', text: `${(m.size / 1048576).toFixed(0)} MB${m.builtin ? ' · 随安装包提供，不可删除' : ''}` })
            ]),
            U.el('button', { class: 'btn btn-sm' + (active ? ' btn-primary' : ''), text: active ? '使用中' : '使用', disabled: active, onclick: () => { asrCfg.modelPath = m.builtin && !asrCfg.modelPath ? '' : m.path; S.saveSettings(); renderAsrPane(); } }),
            m.builtin ? U.el('span', { class: 'badge green', text: '内置' }) : U.el('button', { class: 'icon-btn', html: MS.icon('trash', 14), title: '删除模型文件', onclick: async () => { const ok = await MS.confirm('删除模型？', `将从本机删除 ${m.name}，之后需重新下载或导入。`, { danger: true, okText: '删除' }); if (!ok) return; await window.api.asr.removeModel(m.name); if (asrCfg.modelPath === m.path) { asrCfg.modelPath = ''; S.saveSettings(); } renderAsrPane(); } })
          ]);
          listBox.appendChild(rowM);
        }
        pane.appendChild(U.el('div', { class: 'insp-section-title', style: { marginTop: '4px' }, text: '已安装的模型' }));
        pane.appendChild(listBox);

        // 下载模型
        pane.appendChild(U.el('div', { class: 'insp-section-title', text: '下载推荐模型（来自 Hugging Face，支持镜像回退）' }));
        const dlBox = U.el('div', { class: 'settings-group' });
        const presets = [
          { name: 'ggml-tiny.bin', label: 'Tiny · 75 MB', desc: '最快，适合低配电脑 / 快速草稿（精度一般）' },
          { name: 'ggml-base.bin', label: 'Base · 148 MB', desc: '轻量模型：速度与精度均衡（推荐 4~8GB 内存）' },
          { name: 'ggml-small.bin', label: 'Small · 488 MB', desc: '高精度模型：中文歌词识别更准（推荐 8GB+ 内存）' },
          { name: 'ggml-medium-q5_0.bin', label: 'Medium Q5 · 539 MB', desc: '更高精度（量化版），CPU 较慢（推荐 16GB 内存）' },
          { name: 'ggml-large-v3-turbo-q5_0.bin', label: 'Large v3 Turbo Q5 · 574 MB', desc: '最高精度量化版，接近 large 的质量、turbo 的速度' }
        ];
        for (const pr of presets) {
          const installed = models.list.some((m) => m.name === pr.name);
          const rowD = U.el('div', { class: 'model-row' }, [
            U.el('span', { class: 'mr-ic', html: MS.icon('magic', 16) }),
            U.el('div', { class: 'mr-meta' }, [U.el('div', { class: 'mr-name', text: pr.label }), U.el('div', { class: 'mr-sub', text: pr.desc })]),
            installed ? U.el('span', { class: 'badge green', text: '已下载' }) : U.el('button', { class: 'btn btn-sm', text: '下载', onclick: () => startDownload(pr.name, rowD) })
          ]);
          dlBox.appendChild(rowD);
        }
        pane.appendChild(dlBox);
        const dlProg = U.el('div', { class: 'export-progress hidden' }, [U.el('div', { class: 'progressbar' }, U.el('i')), U.el('div', { class: 'ep-text' }, [U.el('span', { text: '' })])]);
        pane.appendChild(dlProg);
        const onDl = (d) => {
          dlProg.classList.remove('hidden');
          dlProg.querySelector('i').style.width = (d.percent || 0) + '%';
          dlProg.querySelector('.ep-text span').textContent = d.done ? '下载完成 ✓ 正在加入模型列表…' : `正在下载 ${d.name || ''}：${d.percent || 0}%（${U.fmtBytes(d.received || 0)} / ${U.fmtBytes(d.total || 0)}）`;
        };
        MS.bus.on('asr:download', onDl);
        this._dlOff = () => MS.bus.off('asr:download', onDl);

        async function startDownload(name, rowD) {
          const btn = rowD.querySelector('button'); if (btn) { btn.disabled = true; btn.textContent = '下载中…'; }
          const urls = [
            `https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/${name}`,
            `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${name}`
          ];
          let res = null;
          for (const u of urls) {
            res = await window.api.asr.download(u, name);
            if (res && res.ok) break;
          }
          if (res && res.ok) {
            asrCfg.modelPath = res.path; S.saveSettings();
            MS.toast('模型下载完成：' + name, 'success');
            if (pane.isConnected) renderAsrPane();
          } else {
            MS.toast('下载失败：' + ((res && res.error) || '网络错误') + '（也可以手动下载 ggml 模型后用“导入模型文件”）', 'error', 5000);
            if (btn) { btn.disabled = false; btn.textContent = '重试'; }
          }
        }

        pane.appendChild(U.el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
          U.el('button', { class: 'btn btn-sm', html: MS.icon('import', 14) + ' 导入本地模型文件…', onclick: async () => {
            const paths = await window.api.openDialog('model', false);
            if (!paths || !paths[0]) return;
            const r = await window.api.asr.importModel(paths[0]);
            if (r && r.ok) { asrCfg.modelPath = r.path; S.saveSettings(); MS.toast('已导入模型：' + r.name, 'success'); renderAsrPane(); }
            else MS.toast('导入失败', 'error');
          } }),
          U.el('button', { class: 'btn btn-sm', html: MS.icon('folder', 14) + ' 打开模型目录', onclick: () => window.api.openPath(models.dir) })
        ]));
        pane.appendChild(U.el('div', { class: 'hint', style: { marginTop: '10px' }, text: '模型说明：Tiny/Base 为轻量模型（低配置电脑也能流畅运行）；Small / Medium / Large 为高精度模型。识别一首 3~4 分钟的歌曲，Base 约需 30~90 秒（取决于 CPU）。' }));
      }

      const sheet = MS.sheet({ title: '设置', icon: 'settings', body: wrap, width: 760, className: '', footer: [], onClose: () => { if (this._dlOff) { this._dlOff(); this._dlOff = null; } } });
      // 去掉空 footer 边框
      if (sheet.footer && !sheet.footer.children.length) sheet.footer.remove();
      await renderPane();
      void sheet;
    },

    /* ======================================================================
     * 5. 歌词整体偏移
     * ==================================================================== */
    shiftSheet() {
      const p = S.project;
      if (!p.lyrics.length) { MS.toast('还没有歌词可以偏移', 'warn'); return; }
      const timed = p.lyrics.filter((l) => l.start != null);
      if (!timed.length) { MS.toast('歌词还没有时间戳，无法偏移', 'warn'); return; }
      let delta = 0;
      const body = U.el('div', { class: 'exp-layout' });
      const valEl = U.el('b', { text: '0.00 秒', style: { fontFamily: 'var(--font-mono)', fontSize: '15px' } });
      const hint = U.el('div', { class: 'hint', text: '' });
      const slider = U.el('input', { type: 'range', min: '-10', max: '10', step: '0.01', value: '0' });
      const paint = () => {
        valEl.textContent = (delta > 0 ? '+' : '') + delta.toFixed(2) + ' 秒';
        valEl.style.color = delta > 0 ? 'var(--green)' : delta < 0 ? 'var(--accent)' : 'var(--text)';
        MS.inspector.paintSlider(slider);
        hint.textContent = delta === 0 ? '全部歌词时间保持不变' : delta > 0 ? `全部歌词时间戳整体后移 ${delta.toFixed(2)} 秒（歌词出现得更晚 —— 解决“歌词比声音快”）` : `全部歌词时间戳整体前移 ${(-delta).toFixed(2)} 秒（歌词出现得更早 —— 解决“歌词比声音慢”）`;
      };
      slider.style.setProperty('--pct', '50%');
      const setDelta = (v) => { delta = U.clamp(Math.round(v * 100) / 100, -10, 10); slider.value = String(delta); paint(); };
      slider.addEventListener('input', () => setDelta(parseFloat(slider.value) || 0));
      const quick = U.el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' } });
      for (const q of [-1, -0.5, -0.2, -0.1, 0.1, 0.2, 0.5, 1]) {
        quick.appendChild(U.el('button', { class: 'btn btn-sm', text: (q > 0 ? '+' : '') + q + 's', onclick: () => setDelta(delta + q) }));
      }
      const card = U.el('div', { class: 'exp-card', style: { alignItems: 'center', gap: '12px' } }, [valEl, slider, hint, quick]);
      body.appendChild(card);
      body.appendChild(U.el('div', { class: 'hint', text: `共 ${timed.length} 行已定时的歌词会一起平移；开始时间早于 0 的行会被截到 0.00。偏移后可随时撤销（⌘Z / Ctrl+Z）。` }));
      MS.sheet({
        title: '歌词整体偏移', subtitle: '一键前移 / 后移全部歌词时间戳 · 解决识别歌词整体快慢错位', icon: 'offset', width: 500, body,
        footer: [
          { label: '取消' },
          { label: '应用偏移', primary: true, onClick: () => {
            if (!delta) { MS.toast('偏移量为 0，未做修改', 'info'); return true; }
            if (MS.app) MS.app.checkpoint('歌词整体偏移');
            const shifted = F.shift(p.lyrics, delta);
            // 保留原行对象引用对应的显示顺序不变（id 不变）
            p.lyrics = p.lyrics.map((l) => { const s = shifted.find((x) => x.id === l.id); return { ...l, start: s.start, end: s.end }; });
            if (MS.app) MS.app.touch();
            MS.lyricEditor.render();
            MS.stage.sync();
            MS.toast(`已${delta > 0 ? '后移' : '前移'}全部歌词 ${Math.abs(delta).toFixed(2)} 秒`, 'success');
            return true;
          } }
        ]
      });
      paint();
    },

    /* ======================================================================
     * 6. 粘贴歌词文本
     * ==================================================================== */
    pasteLyricSheet() {
      const body = U.el('div', { class: 'exp-layout' });
      const ta = U.el('textarea', { class: 'textarea', rows: '10', placeholder: '把 LRC / SRT / TTML / YRC / 纯文本歌词粘贴到这里…', style: { minHeight: '200px', fontFamily: 'var(--font-mono)', fontSize: '12px' } });
      ta.addEventListener('keydown', (e) => e.stopPropagation());
      const fmtOpts = [{ value: 'auto', label: '自动检测格式' }].concat(Object.keys(F.FORMATS).filter((k) => k !== 'krc').map((k) => ({ value: k, label: F.FORMATS[k].label }))).concat([{ value: 'ass', label: 'ASS / SSA 字幕' }]);
      const fmtSel = selectEl(fmtOpts, 'auto', () => {}, 'select');
      let mode = 'replace';
      body.appendChild(ta);
      const card = U.el('div', { class: 'exp-card' });
      card.append(rowEl('文本格式', '自动检测失败时可手动指定', fmtSel), rowEl('导入方式', '替换会清空现有歌词（可撤销）', segEl([{ label: '替换现有歌词', value: 'replace' }, { label: '追加到末尾', value: 'append' }], mode, (v) => { mode = v; })));
      body.appendChild(card);
      MS.sheet({
        title: '粘贴歌词文本', icon: 'lyrics', width: 600, body,
        footer: [
          { label: '取消' },
          { label: '解析并导入', primary: true, onClick: () => {
            const text = ta.value;
            if (!text.trim()) { MS.toast('请先粘贴歌词文本', 'warn'); return false; }
            try {
              const res = F.parse(text, { format: fmtSel.value === 'auto' ? 'auto' : fmtSel.value });
              if (!res.lines.length) { MS.toast('没有解析出歌词行', 'warn'); return false; }
              if (MS.app) MS.app.checkpoint('粘贴歌词');
              const p = S.project;
              if (mode === 'append') { p.lyrics = p.lyrics.concat(res.lines.map((l) => F.makeLine(l))); p.lyrics = F.sorted(p.lyrics); }
              else p.lyrics = res.lines.map((l) => F.makeLine(l));
              p.lyricMeta = { ...p.lyricMeta, source: 'import', format: res.format, origin: '粘贴文本' };
              if (MS.app) MS.app.clearSelection();
              MS.lyricEditor.render();
              MS.app.touch();
              MS.toast(`已导入 ${res.lines.length} 行（识别为 ${F.FORMATS[res.format] ? F.FORMATS[res.format].label : res.format}）`, 'success');
              return true;
            } catch (e) { MS.toast('解析失败：' + e.message, 'error'); return false; }
          } }
        ]
      });
    },

    /* ======================================================================
     * 7. 歌词样式（舞台）
     * ==================================================================== */
    lyricStyleSheet(onChange) {
      const p = S.project;
      const st = p.lyricStyle || (p.lyricStyle = { ...S.DEFAULT_LYRIC_STYLE });
      const body = U.el('div', { class: 'exp-layout' });
      let ck = false;
      const touchStyle = () => {
        if (!ck) { ck = true; if (MS.app) MS.app.checkpoint('调整歌词样式'); }
        if (MS.app) MS.app.touch();
        MS.stage.sync();
        if (onChange) onChange();
      };
      // 预览
      const prev = U.el('div', { class: 'style-preview' }, [
        U.el('div', { class: 'spv-bg' }),
        U.el('div', { class: 'spv-lines' }, [
          U.el('div', { class: 'spv-line spv-dim', text: '下一句歌词的预览效果' }),
          U.el('div', { class: 'spv-line', id: 'spv-main', text: '穿过夜色的航线' }),
          U.el('div', { class: 'spv-trans', id: 'spv-trans', text: 'Across the route through the night' })
        ])
      ]);
      const paintPreview = () => {
        const main = prev.querySelector('#spv-main'), tr = prev.querySelector('#spv-trans');
        const scale = 0.66;
        prev.querySelector('.spv-lines').style.fontFamily = `"${st.fontFamily || 'PingFang SC'}", -apple-system, "Microsoft YaHei UI", sans-serif`;
        main.style.fontSize = Math.round((st.fontSize || 30) * scale) + 'px';
        main.style.fontWeight = String(st.weight || 700);
        main.style.color = st.highlight || '#fff';
        main.style.letterSpacing = '-.015em';
        tr.style.fontSize = Math.round((st.fontSize || 30) * scale * 0.52) + 'px';
        tr.style.display = st.showTranslation === false ? 'none' : '';
        tr.style.color = U.rgba(st.color || '#ffffff', 0.66);
        prev.querySelector('.spv-bg').style.background = st.background || '#111018';
        tr.style.textAlign = st.align || 'center';
        main.style.textAlign = st.align || 'center';
        tr.style.letterSpacing = '0';
      };
      body.appendChild(prev);

      const card = U.el('div', { class: 'exp-card' });
      const fontFam = selectEl([
        { value: 'PingFang SC', label: '苹方 PingFang SC' }, { value: 'Microsoft YaHei', label: '微软雅黑 Microsoft YaHei' },
        { value: 'Source Han Sans SC', label: '思源黑体' }, { value: 'Hiragino Sans GB', label: '冬青黑体' },
        { value: 'SimSun', label: '宋体' }, { value: 'KaiTi', label: '楷体' },
        { value: 'Helvetica Neue', label: 'Helvetica Neue' }, { value: 'Georgia', label: 'Georgia（英文衬线）' }
      ], st.fontFamily || 'PingFang SC', (v) => { st.fontFamily = v; paintPreview(); touchStyle(); }, 'select sm');
      const mkRange = (key, min, max, step, fmt) => {
        const r = U.el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(st[key]) });
        const val = U.el('span', { class: 'val', text: fmt(st[key]) });
        const upd = () => { val.textContent = fmt(parseFloat(r.value)); MS.inspector.paintSlider(r); };
        upd();
        r.addEventListener('input', () => { st[key] = parseFloat(r.value); upd(); paintPreview(); touchStyle(); });
        return U.el('div', { class: 'field' }, [U.el('label', { class: 'field-label' }, [U.el('span', { text: { fontSize: '字体大小', lineGap: '行间距', dim: '未唱行暗淡度' }[key] || key }), val]), r]);
      };
      const colorRow = (label, key) => {
        const inp = U.el('input', { type: 'color', value: toHex6(st[key] || '#ffffff'), style: { width: '34px', height: '26px', border: '0', background: 'transparent', padding: '0' } });
        inp.addEventListener('input', () => { st[key] = inp.value; paintPreview(); touchStyle(); });
        return rowEl(label, null, inp);
      };
      card.append(
        rowEl('字体', '歌词舞台与样式预览使用的字体', fontFam),
        mkRange('fontSize', 18, 72, 1, (v) => v + ' px'),
        mkRange('lineGap', 1.1, 2.4, 0.05, (v) => v.toFixed(2)),
        rowEl('字重', '越粗越醒目', segEl([{ label: '常规', value: 400 }, { label: '中粗', value: 600 }, { label: '粗体', value: 700 }, { label: '特粗', value: 800 }], st.weight || 700, (v) => { st.weight = v; paintPreview(); touchStyle(); })),
        rowEl('对齐方式', '歌词在舞台中的对齐', segEl([{ label: '左', value: 'left' }, { label: '中', value: 'center' }, { label: '右', value: 'right' }], st.align || 'center', (v) => { st.align = v; paintPreview(); touchStyle(); })),
        colorRow('主文字颜色（未唱部分）', 'color'),
        colorRow('高亮 / 已唱颜色', 'highlight'),
        colorRow('舞台背景色（无封面时）', 'background'),
        mkRange('dim', 0.1, 0.7, 0.01, (v) => Math.round(v * 100) + '%'),
        rowEl('双语翻译', '在舞台中显示翻译行', switchEl(st.showTranslation !== false, (v) => { st.showTranslation = v; paintPreview(); touchStyle(); })),
        rowEl('逐字卡拉OK 填充', '逐字歌词按演唱进度填充高亮', switchEl(st.karaoke !== false, (v) => { st.karaoke = v; touchStyle(); })),
        rowEl('模糊封面背景', '使用封面图做高斯模糊背景', switchEl(st.blurCover !== false, (v) => { st.blurCover = v; touchStyle(); }))
      );
      body.appendChild(card);
      paintPreview();
      MS.sheet({ title: '歌词样式', subtitle: '调整歌词字体、大小、颜色，实时预览播放器中的显示效果', icon: 'palette', width: 560, body, footer: [{ label: '完成', primary: true, onClick: () => { ck = true; MS.stage.sync(); } }], onClose: () => { if (MS.app && ck) MS.app.touch(); if (MS.stage.isOpen && MS.stage.open_) MS.stage.sync(); } });
    },

    /* ======================================================================
     * 7b. 歌词对齐面板（模型识别时间轴 + 内嵌歌词权重融合 + 人声对齐 · 批量）
     * ==================================================================== */
    alignSheet(preferAssetId) {
      this.init();
      const p = S.project;
      const A = MS.lyricsAlign;
      if (!A) { MS.toast('歌词对齐引擎尚未加载', 'error'); return; }
      const asrCfg = S.settings.asr || {};
      const audioAssets = S.assets.filter((a) => a.buffer || a.data || a.path);
      const selClips = MS.selectedClips();
      let assetId = preferAssetId || (selClips[0] && selClips[0].assetId) || (() => {
        const tr = p.tracks.find((t) => t.id === S.selection.trackId && t.type === 'audio');
        const c = tr && p.clips.find((x) => x.trackId === tr.id);
        return c ? c.assetId : (audioAssets[0] || {}).id;
      })();
      const state = { mode: 'single', busy: false, singleResult: null, singleAsset: null, batchResults: [], applyMode: 'replace', engine: 'spw', fullAuto: true };
      const body = U.el('div', { class: 'exp-layout align-sheet' });

      /* ---------- 模式 ---------- */
      const modeSeg = segEl([{ label: '单曲对齐', value: 'single' }, { label: '批量对齐', value: 'batch' }], 'single', (v) => { state.mode = v; syncMode(); });
      const engineSel = selectEl([
        { value: 'spw', label: 'SPW 全自动打轴（默认 · HubertFA + HTDemucs + 逐字）' },
        { value: 'whisper', label: 'Whisper 手动对齐（高级 · 仅预览）' }
      ], state.engine, (v) => { state.engine = v; state.fullAuto = v === 'spw'; syncFooterLabel(); }, 'select');
      const oAutoWrite = { v: true };
      const autoBtn = U.el('button', { class: 'btn btn-sm btn-primary', text: '一键全自动打轴', title: 'SPW 离线 AI 打轴 + 在线歌词源 + 模型逐字时间：自动载入歌词轨、自动写回原文件、自动填右侧歌曲信息并生成独立人声/伴奏轨' });
      const engineWrap = U.el('div', { class: 'exp-inline', style: { gap: '6px', flexWrap: 'wrap' } }, [engineSel, autoBtn]);
      const topCard = U.el('div', { class: 'exp-card' }, [
        rowEl('对齐模式', '全自动打轴：在线歌词源自动补全歌词文本 → SPW 离线 AI 打轴（内嵌歌词作文本权威，逐行定位起止时间并推导逐字时间）→ 自动贴合人声起音与能量段尾', modeSeg),
        rowEl('对齐引擎', '默认全自动：SPW 离线 AI 打轴（内嵌 HubertFA 歌声对齐 + HTDemucs 人声分离），每首约 1–2 分钟（CPU），无需再点第二次；Whisper 仅作为高级手动预览模式保留', engineWrap),
        rowEl('全自动打轴', '点击底部「全自动对齐 / 全自动批量对齐」即执行：在线歌词补全 → SPW 打轴 → 自动载入歌词轨 → 自动写回原文件并清理标题中的「(V0)」/ 歌手前缀 → 自动填写右侧歌曲信息 → 自动生成独立「人声」「伴奏」音轨（混音台分别调音量）', U.el('span', { class: 'hint', text: '默认已开启 · 也可点上方「一键全自动打轴」' })),
        rowEl('全自动写回歌曲信息', '全自动打轴完成后，把歌词写回原音频文件；原有标题 / 歌手 / 专辑 / 年份 / 流派 / 封面全部保留并自动清理 (V0) 等脏标题，缺失项用在线元数据源补全并同步填到右侧「工程 · 歌曲信息」；临时文件读回校验后原子替换，不生成 .bak', switchEl(oAutoWrite.v, (v) => { oAutoWrite.v = v; }))
      ]);
      body.appendChild(topCard);

      /* ---------- 单曲面板 ---------- */
      const singlePane = U.el('div', { class: 'exp-layout' });
      const sel = U.el('select', { class: 'select' });
      for (const a of audioAssets) sel.appendChild(U.el('option', { value: a.id, text: `${a.name}（${U.fmtDur(a.duration || 0)}）` }));
      sel.value = assetId || '';
      const modelBadge = U.el('span', { class: 'badge', text: '检测中…' });
      (async () => {
        try {
          if (asrCfg.modelPath) { modelBadge.textContent = '模型 ' + window.api.pathAPI.basename(asrCfg.modelPath); return; }
          const m = await window.api.asr.models();
          const b = ((m && m.list) || []).find((x) => x.builtin);
          modelBadge.textContent = b ? '内置模型 ' + b.name : '未检测到内置模型';
        } catch { modelBadge.textContent = '内置模型'; }
      })();

      let weight = 0.45;
      const weightVal = U.el('span', { class: 'badge accent', text: '45%' });
      const range = U.el('input', { class: 'align-range', type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(weight * 100)) });
      range.addEventListener('input', () => { weight = (parseInt(range.value, 10) || 0) / 100; weightVal.textContent = Math.round(weight * 100) + '%'; });
      const weightWrap = U.el('div', { class: 'exp-inline', style: { gap: '8px' } }, [range, weightVal]);

      const oUseEmb = { v: true }, oReAsr = { v: true }, oSnap = { v: true }, oOnline = { v: true };
      let onlineMode = 'auto';
      const onlineModeSel = selectEl([{ value: 'auto', label: '更优才采用' }, { value: 'always', label: '在线优先' }, { value: 'fallback', label: '仅本地缺失时' }], onlineMode, (v) => { onlineMode = v; }, 'select sm');
      const onlineWrap = U.el('div', { class: 'exp-inline', style: { gap: '8px' } }, [switchEl(oOnline.v, (v) => { oOnline.v = v; }), onlineModeSel]);
      const langSel = selectEl([{ value: 'zh', label: '中文' }, { value: 'auto', label: '自动检测' }, { value: 'en', label: '英语' }, { value: 'ja', label: '日语' }, { value: 'ko', label: '韩语' }], asrCfg.language || 'zh', (v) => { asrCfg.language = v; S.saveSettings(); }, 'select sm');
      const promptInp = U.el('input', { class: 'input sm', value: asrCfg.prompt || '', placeholder: '可选：歌名 / 歌手 / 关键词提示', maxlength: '120' });
      promptInp.addEventListener('change', () => { asrCfg.prompt = promptInp.value.trim(); S.saveSettings(); });

      const singleCard = U.el('div', { class: 'exp-card' }, [
        rowEl('选择歌曲', '从工程素材中选择要对其歌词时间轴的音频', sel),
        rowEl('识别模型', '本地离线 whisper.cpp · 不上传音频', modelBadge),
        rowEl('内嵌歌词权重', '内嵌 LRC / SYLT / LYRICS 的时间轴与音频一致时，按该权重参与融合；残差过大则自动归零，仅采用其文本', weightWrap),
        rowEl('内嵌歌词文本权威', '开关：读取音频内嵌的多种歌词格式作为歌词文本（关 = 仅用模型识别文本）', switchEl(oUseEmb.v, (v) => { oUseEmb.v = v; })),
        rowEl('在线歌词源（SPW-Lyrics）', '12 个歌词源自动检索 + 录音匹配硬门槛 + 歌词质量排序；本地缺失 / 在线逐字质量更优 / 与识别文本错配时采用在线歌词，单曲与批量均生效', onlineWrap),
        rowEl('漏句局部补识别', '主识别漏掉的歌词句，在其时间间隙自动裁窗二次识别 whisper', switchEl(oReAsr.v, (v) => { oReAsr.v = v; })),
        rowEl('人声起音吸附 + 能量行尾', '用频谱通量 onset 把行首吸附到真实起音；人声频带能量检测行尾', switchEl(oSnap.v, (v) => { oSnap.v = v; })),
        rowEl('识别语言', '歌曲通常选中文或自动', langSel),
        rowEl('提示词', '告诉模型可能出现的歌名 / 人名 / 专有名词', promptInp)
      ]);
      singlePane.appendChild(singleCard);
      const singleResultBox = U.el('div', { class: 'hidden' });
      singlePane.appendChild(singleResultBox);
      body.appendChild(singlePane);

      /* ---------- 批量面板 ---------- */
      const batchPane = U.el('div', { class: 'exp-layout hidden' });
      const batchAssets = audioAssets.filter((a) => a.path);
      const selSet = new Set(batchAssets.map((a) => a.id));
      const listBox = U.el('div', { class: 'align-list' });
      const batchCount = U.el('span', { class: 'badge accent', text: `${batchAssets.length} 首` });
      const refreshCount = () => { batchCount.textContent = `${selSet.size} / ${batchAssets.length} 首`; };
      const checkAll = (on) => {
        selSet.clear(); if (on) batchAssets.forEach((a) => selSet.add(a.id));
        listBox.querySelectorAll('input[type=checkbox]').forEach((c) => { c.checked = on; });
        refreshCount();
      };
      if (!batchAssets.length) {
        listBox.appendChild(U.el('div', { class: 'hint', style: { padding: '12px' }, text: '还没有带本地路径的音频素材。请先导入歌曲文件（WAV / MP3 / FLAC / M4A / OGG…）。' }));
      } else {
        for (const a of batchAssets) {
          const cb = U.el('input', { type: 'checkbox', checked: true });
          cb.addEventListener('change', () => { if (cb.checked) selSet.add(a.id); else selSet.delete(a.id); refreshCount(); });
          listBox.appendChild(U.el('label', { class: 'align-asset-row' }, [
            cb, U.el('span', { class: 'ar-name', text: a.name }),
            U.el('span', { style: { color: 'var(--text-3)', fontSize: '11px' }, text: U.fmtDur(a.duration || 0) })
          ]));
        }
      }
      refreshCount();
      const batchCard = U.el('div', { class: 'exp-card' }, [
        rowEl('待处理歌曲', '逐首执行「内嵌/在线歌词 + 模型对齐 + 逐字时间」；每首完成后可单独载入或统一导出 LRC；点「全自动打轴」会按上方开关批量写回原文件（歌词 + 歌曲属性）', U.el('div', { class: 'exp-inline', style: { gap: '6px' } }, [
          U.el('button', { class: 'btn btn-sm', text: '全选', onclick: () => checkAll(true) }),
          U.el('button', { class: 'btn btn-sm', text: '全不选', onclick: () => checkAll(false) }),
          batchCount
        ]))
      ]);
      const batchList = U.el('div', { class: 'exp-card', style: { padding: '6px 8px' } }, [listBox]);
      const batchResultBox = U.el('div', { class: 'hidden' });
      batchPane.append(batchCard, batchList, batchResultBox);
      body.appendChild(batchPane);

      /* ---------- 进度 ---------- */
      const prog = U.el('div', { class: 'export-progress hidden' }, [U.el('div', { class: 'progressbar' }, U.el('i')), U.el('div', { class: 'ep-text' }, [U.el('span', { class: 'spinner' }), U.el('span', { class: 'ep-label', text: '准备中…' })])]);
      const progFill = prog.querySelector('.progressbar > i'), progLabel = prog.querySelector('.ep-label');
      body.appendChild(prog);
      const setProgress = (pct, msg) => { prog.classList.remove('hidden'); if (pct != null) progFill.style.width = clampPct(pct) + '%'; if (msg != null) progLabel.textContent = msg; };
      const clampPct = (v) => Math.max(0, Math.min(100, v));
      const onAlignProg = (d) => {
        if (!state.busy) return;
        if (state.mode === 'batch') {
          if (!d || !d.batch) return;
          const b = d.batch;
          if (d.stage === 'batch-start') { setProgress((b.index / b.total) * 100, `[${b.index + 1}/${b.total}] 准备：${b.assetName}`); return; }
          if (d.stage === 'batch-item-done') { setProgress(((b.index + 1) / b.total) * 100, `[${b.index + 1}/${b.total}] ${b.assetName} 完成`); return; }
          const within = (b.index + clampPct(d.percent || 0) / 100) / b.total * 100;
          setProgress(within, `[${b.index + 1}/${b.total}] ${b.assetName} · ${d.message || d.stage || '处理中…'}`);
        } else if (!d.batch) {
          setProgress(d.percent != null ? d.percent : null, d.message || '处理中…');
        }
      };
      MS.bus.on('align:progress', onAlignProg);
      MS.bus.on('align:batch-progress', onAlignProg);

      const viaLabel = { asr: '模型', local: '补识别', interp: '插值', spw: 'SPW' };
      const fmtScore = (s) => s <= 0.0001 ? '0.000' : s.toFixed(2);

      function renderSingleResult(res) {
        singleResultBox.innerHTML = '';
        singleResultBox.classList.remove('hidden');
        const st = res.stats;
        const chips = U.el('div', { class: 'align-chips' });
        const addChip = (t, cls) => chips.appendChild(U.el('span', { class: 'align-chip ' + (cls || ''), text: t }));
        const isSpw = !!(st.spw && st.spw.used);
        addChip(`匹配 ${st.matched.total}/${st.lines} 行`, st.matched.ratio >= 0.85 ? 'good' : 'warn');
        if (isSpw) addChip(`SPW 离线打轴 · HubertFA+HTDemucs${st.spw.mode ? ' · ' + (st.spw.mode === 'anchored' ? '锚定窗口细化' : '全曲自由对齐') : ''}${st.spw.elapsed != null ? ' · ' + Math.round(st.spw.elapsed) + 's' : ''}`, 'good');
        const wtCount = res.lines.filter((l) => Array.isArray(l.words) && l.words.length > 1).length;
        if (wtCount) addChip(`逐字时间 ${wtCount} 行${isSpw && st.spw.wordTimed ? '（模型路径推导）' : ''}`, 'good');
        if (res.writeBack) addChip(res.writeBack.ok ? `已写回原文件${res.writeBack.verified ? ' · 读回校验通过' : ''}${res.writeBack.onlineMeta && res.writeBack.onlineMeta.fields ? ' · 在线补全 ' + res.writeBack.onlineMeta.fields.join('/') : ''}` : `写回失败：${res.writeBack.error || ''}`, res.writeBack.ok ? 'good' : 'warn');
        if (res.stems || (st.spw && st.spw.stems)) addChip('已生成独立「人声」「伴奏」轨（混音台分别调音量）', 'good');
        else {
          if (st.matched.local) addChip(`局部补识别 ${st.matched.local} 行`, 'good');
          if (st.matched.interpolated) addChip(`插值 ${st.matched.interpolated} 行`, 'warn');
          addChip(`起音吸附 ${st.snap.snapped}/${st.lines} 行`);
        }
        const tl = st.embeddedTimeline;
        const on = st.online || {};
        if (on.used) addChip(`在线歌词 · ${on.sourceName || on.source} · ${on.quality || 'synced'}${on.match && on.match.score != null ? ' · 匹配 ' + fmtScore(on.match.score) : ''}`, 'good');
        else if (on.found) addChip(`在线歌词命中但保留本地歌词 · ${on.sourceName || on.source}`, '');
        else if (on.enabled) addChip('在线歌词未命中', '');
        if (res.embeddedSource === 'local') addChip('本地内嵌歌词', 'good');
        if (isSpw) {
          addChip(`歌词文本来源：${res.embeddedSource === 'online' ? '在线歌词' : '本地内嵌'}（SPW 按人声重新定位每行起始时间）`, '');
        } else if (res.usedEmbedded) {
          if (tl.consistent && tl.weight > 0) addChip(`歌词时间权重 ${Math.round(tl.weight * 100)}% · 残差 ${fmtScore(tl.mae)}s`, 'good');
          else addChip(`歌词时间轴残差 ${fmtScore(tl.mae)}s → 权重自动归零，仅采用歌词文本`, 'warn');
        } else {
          addChip('未读取到可用歌词 · 使用模型识别文本', 'warn');
        }
        const card = U.el('div', { class: 'exp-card' });
        card.append(
          rowEl('对齐结果', `${res.assetName} · 共 ${res.lines.length} 行 · 时长 ${U.fmtTimeCs(res.duration)}`, chips)
        );
        const preview = U.el('div', { class: 'align-preview' });
        res.lines.forEach((l, i) => {
          const m = (res.map && res.map[i]) || {};
          const row = U.el('div', { class: 'align-row' }, [
            U.el('span', { class: 'ar-t', text: `${U.fmtTimeCs(l.start)} → ${U.fmtTimeCs(l.end)}` }),
            U.el('span', { class: 'ar-x', text: l.text || '' }),
            U.el('span', { class: 'align-badge ' + (m.via || 'interp'), text: viaLabel[m.via] || '插值' })
          ]);
          preview.appendChild(row);
        });
        card.appendChild(preview);
        if (p.lyrics.length) {
          const applyRow = U.el('div', { class: 'exp-inline', style: { justifyContent: 'space-between', marginTop: '4px' } }, [
            U.el('span', { class: 'hint', text: `当前工程已有 ${p.lyrics.length} 行歌词` }),
            segEl([{ label: '替换现有', value: 'replace' }, { label: '追加到末尾', value: 'append' }], state.applyMode, (v) => { state.applyMode = v; }, { sm: true })
          ]);
          card.appendChild(applyRow);
        }
        singleResultBox.appendChild(card);
      }

      function applyResult(res, assetName) {
        if (!res || !res.lines || !res.lines.length) return false;
        const p2 = S.project;
        if (MS.app) MS.app.checkpoint('歌词对齐');
        const made = res.lines.map((l) => F.makeLine({ start: l.start, end: l.end, text: l.text, trans: l.trans || '', bg: !!l.bg, words: l.words || [] }));
        if (state.applyMode === 'append' && p2.lyrics.length) p2.lyrics = F.sorted(p2.lyrics.concat(made));
        else p2.lyrics = made;
        const originTag = res.embeddedSource === 'online' ? `在线歌词${res.onlineSource ? ' · ' + res.onlineSource : ''}` : (res.usedEmbedded ? '内嵌文本' : '模型识别');
        p2.lyricMeta = { ...(p2.lyricMeta || {}), source: 'align', format: 'lrc', origin: `歌词对齐 · ${assetName || res.assetName || ''} · ${originTag}` };
        if (MS.app) { MS.app.clearSelection(); MS.app.touch(); }
        MS.lyricEditor.render();
        if (MS.app) MS.app.openBottom('lyrics');
        return true;
      }

      function showSingleFooter(applied = false) {
        if (applied) {
          sheet.setFooter([{ label: '完成', primary: true, close: true, onClick: () => {} }]);
          return;
        }
        sheet.setFooter([
          { label: '关闭', onClick: () => {} },
          { label: '应用到歌词轨道', primary: true, onClick: () => {
            if (!state.singleResult) return false;
            if (applyResult(state.singleResult, state.singleAsset && state.singleAsset.name)) {
              MS.toast(`已对齐并载入 ${state.singleResult.lines.length} 行歌词（可撤销）`, 'success', 3200);
              return true;
            }
            return false;
          } }
        ]);
      }

      async function runSingle() {
        if (state.busy) return;
        const asset = audioAssets.find((a) => a.id === sel.value);
        if (!asset) { MS.toast('请先导入音频素材', 'warn'); return; }
        const isFullAuto = !!state.fullAuto;
        const doWrite = isFullAuto && oAutoWrite.v && state.mode === 'single';
        state.busy = true;
        state.singleResult = null; state.singleAsset = asset;
        singleResultBox.classList.add('hidden'); singleResultBox.innerHTML = '';
        prog.classList.remove('hidden'); progFill.style.width = '2%'; progLabel.textContent = '正在准备…';
        const goBtn = sheet.footer.querySelector('#align-go');
        if (goBtn) { goBtn.disabled = true; goBtn.textContent = '对齐中…'; }
        const opts = {
          language: langSel.value, prompt: promptInp.value.trim() || undefined,
          embeddedWeight: weight, useEmbedded: oUseEmb.v, reAsr: oReAsr.v, snap: oSnap.v, maxLocalGaps: 6,
          onlineLyrics: oOnline.v, onlineMode, engine: state.engine, saveStems: isFullAuto
        };
        try {
          const res = await A.alignAsset(asset, opts, null);
          state.singleResult = res;
          renderSingleResult(res);
          progLabel.textContent = `对齐完成：${res.lines.length} 行 · 匹配 ${res.stats.matched.total}/${res.lines.length}`;
          progFill.style.width = '100%';
          if (isFullAuto) {
            let appliedOk = false, stemsOk = false;
            try {
              MS.meta && MS.meta.applyAlignMeta(res, asset, { reveal: true });
              appliedOk = applyResult(res, asset.name);
              if (appliedOk) progLabel.textContent = `全自动打轴完成并载入歌词轨：${res.lines.length} 行`;
              if (doWrite) {
                progLabel.textContent = '正在写回音频文件（歌词 + 歌曲属性）…';
                res.writeBack = await MS.exporter.writeResultBack(asset.path, res.lines, { sylt: true, txxx: true, onlineMeta: true, duration: asset.duration || res.duration || 0 });
                if (res.writeBack && res.writeBack.ok) {
                  try { MS.meta && MS.meta.applyToProject(MS.meta.fromSource({ ok: true, tags: res.writeBack.tags || {} }, asset.path), { onlyEmpty: true, reveal: false }); } catch {}
                }
                renderSingleResult(res);
              }
              if (MS.stems && (res.stems || (res.stats && res.stats.spw && res.stats.spw.stems))) {
                progLabel.textContent = '正在生成独立的「人声」「伴奏」音轨…';
                const sr = await MS.stems.ensureTracksFromResult(res, asset);
                stemsOk = !!(sr && sr.ok);
                if (stemsOk) renderSingleResult(res);
              }
              if (doWrite && res.writeBack && res.writeBack.ok) {
                progLabel.textContent = `全自动完成：${res.lines.length} 行 · 已写回原文件${res.writeBack.verified ? '（读回校验通过）' : ''}${stemsOk ? ' · 已生成独立人声 / 伴奏轨' : ''}`;
                MS.toast(`全自动打轴完成：已载入歌词、清理并写回歌曲属性${stemsOk ? '，混音台已生成独立「人声」「伴奏」轨' : ''}`, 'success', 4200);
              } else if (doWrite) {
                progLabel.textContent = `全自动完成：${res.lines.length} 行 · 写回失败：${(res.writeBack && res.writeBack.error) || ''}`;
                MS.toast('歌词已载入，但写回失败：' + ((res.writeBack && res.writeBack.error) || ''), 'warn', 4600);
              } else {
                MS.toast(`全自动打轴完成并载入歌词轨：${res.lines.length} 行${stemsOk ? ' · 已生成独立人声 / 伴奏轨' : ''}`, 'success', 3600);
              }
            } catch (e2) { console.warn('[align full-auto]', e2); }
            showSingleFooter(true);
          } else {
            showSingleFooter(false);
            MS.toast(`歌词对齐完成：${res.lines.length} 行，匹配 ${res.stats.matched.total}/${res.lines.length}`, 'success', 3400);
          }
        } catch (e) {
          console.error('[align]', e);
          progFill.style.width = '0%';
          progLabel.textContent = '对齐失败：' + (e && e.message ? e.message : String(e));
          MS.toast('歌词对齐失败：' + (e && e.message ? e.message : String(e)), 'error', 5200);
          if (goBtn) { goBtn.disabled = false; goBtn.textContent = '全自动对齐'; }
        } finally {
          state.busy = false;
          state.fullAuto = false;
        }
      }

      function renderBatchResults(res) {
        state.batchResults = res.results || [];
        batchResultBox.innerHTML = '';
        batchResultBox.classList.remove('hidden');
        const card = U.el('div', { class: 'exp-card' });
        card.appendChild(rowEl('批量结果', `成功 ${res.succeeded} / ${res.total} 首${res.failed ? ` · 失败 ${res.failed} 首` : ''}`, U.el('span', { class: 'badge ' + (res.failed ? 'orange' : 'green'), text: `${res.succeeded}/${res.total}` })));
        const list = U.el('div', { class: 'align-list', style: { maxHeight: '230px' } });
        state.batchResults.forEach((r) => {
          const row = U.el('div', { class: 'align-asset-row' });
          row.append(
            U.el('span', { class: 'align-badge ' + (r.ok ? 'local' : 'warn'), text: r.ok ? '完成' : '失败' }),
            U.el('span', { class: 'ar-name', title: r.error || r.assetName, text: r.assetName + (r.ok ? ` · ${r.count} 行 · 匹配 ${r.stats.matched.total}/${r.stats.lines}${r.embeddedSource === 'online' ? ' · 在线歌词 ' + ((r.stats.online && r.stats.online.sourceName) || r.onlineSource || '') : ''}${r.writeBack ? (r.writeBack.ok ? ' · 已写回原文件' + (r.writeBack.verified ? '（校验通过）' : '') : ' · 写回失败：' + (r.writeBack.error || '')) : ''}` : ' · ' + (r.error || '失败')) })
          );
          if (r.ok && r.lines && r.lines.length) {
            const b = U.el('button', { class: 'btn btn-sm', text: '载入', title: '把这首歌曲的对齐结果载入当前工程歌词轨道（可撤销）' });
            b.addEventListener('click', async () => {
              state.applyMode = 'replace';
              const asset = S.assets.find((x) => x.id === r.assetId) || { id: r.assetId, name: r.assetName, path: r.path };
              MS.meta && MS.meta.applyAlignMeta(r, asset, { reveal: true });
              if (applyResult({ ...r, usedEmbedded: r.usedEmbedded, assetName: r.assetName }, r.assetName)) {
                if (MS.stems && r.stems) { try { await MS.stems.ensureTracksFromResult(r, asset); } catch {} }
                MS.toast(`已载入「${r.assetName}」的对齐结果（${r.count} 行）`, 'success', 2800);
              }
            });
            row.appendChild(b);
          }
          list.appendChild(row);
        });
        card.appendChild(list);
        batchResultBox.appendChild(card);
        sheet.setFooter([
          { label: '关闭', onClick: () => {} },
          { label: '导出全部 LRC…', primary: true, onClick: () => exportBatchLrc() }
        ]);
      }

      async function exportBatchLrc() {
        const okResults = state.batchResults.filter((r) => r.ok && r.lines && r.lines.length);
        if (!okResults.length) { MS.toast('没有可导出的对齐结果', 'warn'); return false; }
        let dir = '';
        try { dir = await window.api.chooseDir(); } catch {}
        if (typeof dir === 'object' && dir) dir = dir.path || dir.dir || '';
        if (!dir) return false;
        try {
          await window.api.mkdir(dir);
          let n = 0;
          for (const r of okResults) {
            const base = r.path ? window.api.pathAPI.basename(r.path, window.api.pathAPI.extname(r.path)) : String(r.assetName || 'lyrics').replace(/\.[^.]+$/, '');
            let name = base + '.lrc';
            let pth = window.api.pathAPI.join(dir, name);
            let i = 2;
            while (await window.api.exists(pth)) { name = `${base} (${i}).lrc`; pth = window.api.pathAPI.join(dir, name); i++; }
            const text = F.toLRC(r.lines.map((l) => F.makeLine(l)), { bilingual: false });
            await window.api.writeText(pth, text);
            n++;
          }
          MS.toast(`已导出 ${n} 个 LRC 到：${dir}`, 'success', 3600);
        } catch (e) { MS.toast('导出 LRC 失败：' + (e && e.message ? e.message : e), 'error', 4200); }
        return false;
      }

      async function runBatch(fullAuto = false) {
        if (state.busy) return;
        const ids = batchAssets.filter((a) => selSet.has(a.id)).map((a) => a.id);
        if (!ids.length) { MS.toast('请至少勾选一首歌曲', 'warn'); return; }
        const doWrite = (fullAuto || state.fullAuto) && oAutoWrite.v;
        state.busy = true;
        batchResultBox.classList.add('hidden'); batchResultBox.innerHTML = '';
        prog.classList.remove('hidden'); progFill.style.width = '0%'; progLabel.textContent = '批量对齐准备中…';
        const goBtn = sheet.footer.querySelector('#align-batch-go');
        if (goBtn) { goBtn.disabled = true; goBtn.textContent = '处理中…'; }
        const opts = {
          language: langSel.value, prompt: promptInp.value.trim() || undefined,
          embeddedWeight: weight, useEmbedded: oUseEmb.v, reAsr: oReAsr.v, snap: oSnap.v, maxLocalGaps: 6, includeLines: true,
          onlineLyrics: oOnline.v, onlineMode, engine: state.engine, saveStems: !!fullAuto
        };
        try {
          const res = await A.alignBatch(ids, opts, null);
          if (doWrite) {
            const okRs = (res.results || []).filter((r) => r.ok && r.path && r.lines && r.lines.length);
            for (let wi = 0; wi < okRs.length; wi++) {
              const r = okRs[wi];
              progLabel.textContent = `[${wi + 1}/${okRs.length}] 写回歌词与歌曲属性：${r.assetName}`;
              r.writeBack = await MS.exporter.writeResultBack(r.path, r.lines, { sylt: true, txxx: true, onlineMeta: true, duration: r.duration || 0 });
            }
            res.writeSucceeded = okRs.filter((r) => r.writeBack && r.writeBack.ok).length;
          }
          renderBatchResults(res);
          progFill.style.width = '100%';
          progLabel.textContent = `批量完成：成功 ${res.succeeded} / ${res.total} 首${doWrite ? ` · 写回成功 ${res.writeSucceeded || 0} 首` : ''}`;
          MS.toast(`批量对齐完成：成功 ${res.succeeded} / ${res.total} 首${doWrite ? `，写回 ${res.writeSucceeded || 0} 首` : ''}`, res.failed || (doWrite && res.writeSucceeded !== (res.results || []).filter((r) => r.ok && r.path).length) ? 'warn' : 'success', 4200);
        } catch (e) {
          console.error('[align batch]', e);
          progFill.style.width = '0%';
          progLabel.textContent = '批量对齐失败：' + (e && e.message ? e.message : String(e));
          MS.toast('批量对齐失败：' + (e && e.message ? e.message : String(e)), 'error', 5200);
          if (goBtn) { goBtn.disabled = false; goBtn.textContent = '开始批量对齐'; }
        } finally { state.busy = false; }
      }

      const sheet = MS.sheet({
        title: '歌词对齐', subtitle: '全自动打轴：在线/内嵌歌词 × SPW HubertFA + HTDemucs × 人声起音对齐 · 本地离线', icon: 'wave', width: 680, body,
        footer: [
          { label: '取消', onClick: () => { if (state.busy) A.cancelBatch(); MS.bus.off('align:progress', onAlignProg); MS.bus.off('align:batch-progress', onAlignProg); } },
          { label: '全自动对齐', primary: true, close: false, id: 'align-go', onClick: () => { startFullAuto(); return false; } }
        ],
        onClose: () => { MS.bus.off('align:progress', onAlignProg); MS.bus.off('align:batch-progress', onAlignProg); if (state.busy) A.cancelBatch(); }
      });

      function startFullAuto() {
        if (state.busy) { MS.toast('正在处理中，请稍候…', 'warn'); return; }
        // 全自动模式：SPW 离线 AI 打轴 + 在线歌词源 + 自动逐字 + 自动载入/写回/填歌曲信息/分离人声伴奏
        state.engine = 'spw'; engineSel.value = 'spw';
        oOnline.v = true; onlineMode = 'auto'; onlineModeSel.value = 'auto'; oUseEmb.v = true;
        state.fullAuto = true;
        if (state.mode === 'batch') runBatch(true); else runSingle();
      }
      autoBtn.addEventListener('click', startFullAuto);

      function syncFooterLabel() {
        if (state.busy || !sheet) return;
        const full = state.engine === 'spw';
        if (state.mode === 'single') {
          sheet.setFooter([
            { label: '取消', onClick: () => { MS.bus.off('align:progress', onAlignProg); MS.bus.off('align:batch-progress', onAlignProg); } },
            { label: full ? '全自动对齐' : '开始对齐（手动预览）', primary: true, close: false, id: 'align-go', onClick: () => { if (full) startFullAuto(); else runSingle(); return false; } }
          ]);
        } else {
          sheet.setFooter([
            { label: '取消', onClick: () => { MS.bus.off('align:progress', onAlignProg); MS.bus.off('align:batch-progress', onAlignProg); } },
            { label: full ? '全自动批量对齐' : '开始批量对齐（手动）', primary: true, close: false, id: 'align-batch-go', onClick: () => { if (full) startFullAuto(); else runBatch(false); return false; } }
          ]);
        }
      }

      function syncMode() {
        const single = state.mode === 'single';
        singlePane.classList.toggle('hidden', !single);
        batchPane.classList.toggle('hidden', single);
        if (state.busy) return;
        syncFooterLabel();
      }
      if (preferAssetId) sel.value = preferAssetId;
    },

    /* ======================================================================
     * 8. 语音识别面板
     * ==================================================================== */
    asrSheet(preferAssetId) {
      this.init();
      const p = S.project;
      const asrCfg = S.settings.asr;
      const audioAssets = S.assets.filter((a) => a.buffer || a.data || a.path);
      const body = U.el('div', { class: 'exp-layout' });
      const selClips = MS.selectedClips();
      let assetId = preferAssetId || (selClips[0] && selClips[0].assetId) || (() => {
        // 优先选中的音频轨上第一个片段的素材
        const tr = p.tracks.find((t) => t.id === S.selection.trackId && t.type === 'audio');
        const c = tr && p.clips.find((x) => x.trackId === tr.id);
        return c ? c.assetId : (audioAssets[0] || {}).id;
      })();
      const sel = U.el('select', { class: 'select' });
      for (const a of audioAssets) sel.appendChild(U.el('option', { value: a.id, text: `${a.name}（${U.fmtDur(a.duration || 0)}）` }));
      sel.value = assetId || '';
      const modelStatus = U.el('div', { class: 'hint', text: '' });
      const langSel = selectEl([{ value: 'zh', label: '中文' }, { value: 'auto', label: '自动检测' }, { value: 'en', label: '英语' }, { value: 'ja', label: '日语' }, { value: 'ko', label: '韩语' }], asrCfg.language || 'zh', (v) => { asrCfg.language = v; S.saveSettings(); }, 'select sm');
      const promptInp = U.el('input', { class: 'input sm', value: asrCfg.prompt || '', placeholder: '可选：歌名 / 歌手 / 关键词提示', maxlength: '120' });
      promptInp.addEventListener('change', () => { asrCfg.prompt = promptInp.value.trim(); S.saveSettings(); });
      const prog = U.el('div', { class: 'export-progress hidden' }, [U.el('div', { class: 'progressbar' }, U.el('i')), U.el('div', { class: 'ep-text' }, [U.el('span', { class: 'spinner' }), U.el('span', { class: 'ep-label', text: '准备中…' })])]);
      const progFill = prog.querySelector('.progressbar > i'), progLabel = prog.querySelector('.ep-label');
      const onProg = (d) => {
        prog.classList.remove('hidden');
        if (d.percent != null) progFill.style.width = d.percent + '%';
        progLabel.textContent = d.message || (d.percent != null ? `正在识别… ${d.percent}%` : '处理中…');
      };
      MS.bus.on('asr:progress', onProg);

      async function checkModel() {
        const mp = asrCfg.modelPath;
        if (mp) {
          const ex = await window.api.exists(mp);
          if (ex) {
            modelStatus.textContent = `模型：${window.api.pathAPI.basename(mp)} · 本地离线识别，音频不会上传`;
            modelStatus.style.color = 'var(--text-3)'; return true;
          }
          modelStatus.innerHTML = `⚠ 当前模型文件不存在：${U.escapeHtml(mp)}。<a href="#" id="asr-open-settings" style="color:var(--accent)">前往设置重新选择</a>`; return false;
        }
        // 未显式选择：使用安装包内置模型
        try {
          const info = await window.api.asr.models();
          const b = (info.list || []).find((x) => x.builtin);
          if (b) {
            modelStatus.textContent = `模型：${b.name}（内置） · 本地离线识别，音频不会上传`;
            modelStatus.style.color = 'var(--text-3)'; return true;
          }
        } catch {}
        modelStatus.innerHTML = `⚠ 尚未选择语音识别模型。请先在 <a href="#" id="asr-open-settings" style="color:var(--accent)">设置 → 语音识别</a> 下载轻量模型（Tiny 75MB / Base 148MB）或高精度模型，或导入本地 ggml 模型文件。`; return false;
      }
      body.appendChild(U.el('div', { class: 'exp-card' }, [
        rowEl('识别哪段音频', '将音频转成 16kHz 单声道 WAV 后交给 whisper.cpp 识别', sel),
        rowEl('识别语言', '歌曲通常选中文或自动', langSel),
        rowEl('提示词', '告诉模型可能出现的歌名 / 人名 / 专有名词', promptInp),
        modelStatus
      ]));
      body.appendChild(prog);
      body.appendChild(U.el('div', { class: 'hint', text: '识别结果会生成带开始 / 结束时间的歌词行；识别完成后可逐行校对文本与时间戳、整体偏移或删除错误行。首次识别较慢（模型加载），之后会快很多。' }));

      const sheet = MS.sheet({
        title: '语音识别 · 音频转歌词', subtitle: '本地离线 whisper.cpp · 不上传任何音频', icon: 'magic', width: 560, body,
        footer: [
          { label: '取消', onClick: () => MS.bus.off('asr:progress', onProg) },
          { label: '开始识别', primary: true, close: false, id: 'asr-go', onClick: async () => {
            if (S.asr.running) return false;
            const asset = audioAssets.find((a) => a.id === sel.value);
            if (!asset) { MS.toast('请先导入音频素材', 'warn'); return false; }
            if (!(await checkModel())) { MS.toast('请先配置语音识别模型', 'warn'); return false; }
            const go = sheet.footer.querySelector('#asr-go');
            go.disabled = true; go.textContent = '识别中…';
            prog.classList.remove('hidden'); progFill.style.width = '0%'; progLabel.textContent = '正在准备音频…';
            const res = await MS.app.runASR(asset, { language: langSel.value, prompt: promptInp.value.trim() });
            go.disabled = false; go.textContent = '开始识别';
            if (!res.ok) { progFill.style.width = '0%'; progLabel.textContent = '识别失败：' + (res.error || '未知错误'); MS.toast('语音识别失败：' + (res.error || ''), 'error', 5000); return false; }
            // 识别成功：决定替换还是追加
            const p2 = S.project;
            const lines = res.lines.map((l) => F.makeLine({ text: (l.text || '').trim(), start: U.round(l.start || 0, 3), end: U.round(l.end || 0, 3) }));
            // 过滤空行、修正异常时长
            const clean = lines.filter((l) => l.text).map((l) => { if (l.end <= l.start) l.end = l.start + Math.max(1.2, l.text.length * 0.22); return l; });
            if (!clean.length) { MS.toast('识别完成但没有得到文本', 'warn'); return false; }
            let replace = true;
            if (p2.lyrics.length) {
              replace = await new Promise((resolve) => {
                let done = false;
                MS.sheet({ title: '已有歌词，如何放置识别结果？', icon: 'lyrics', className: 'sheet-slim', width: 440,
                  body: U.el('div', { class: 'confirm-msg', text: `工程里已有 ${p2.lyrics.length} 行歌词，识别得到 ${clean.length} 行。你可以用识别结果替换现有歌词，或追加在后面（可撤销）。` }),
                  footer: [
                    { label: '追加', onClick: () => { done = true; resolve(false); } },
                    { label: '替换现有歌词', primary: true, onClick: () => { done = true; resolve(true); } }
                  ], onClose: () => { if (!done) resolve(false); } });
              });
            }
            if (MS.app) MS.app.checkpoint('语音识别生成歌词');
            if (replace) p2.lyrics = clean; else p2.lyrics = F.sorted(p2.lyrics.concat(clean));
            p2.lyricMeta = { ...p2.lyricMeta, source: 'asr', format: 'lrc', origin: `本地识别 · ${asset.name}` };
            if (MS.app) { MS.app.clearSelection(); MS.app.touch(); }
            MS.lyricEditor.render();
            MS.app.openBottom('lyrics');
            MS.toast(`识别完成：生成 ${clean.length} 行带时间轴的歌词，可在下方手动校对`, 'success', 3600);
            MS.bus.off('asr:progress', onProg);
            sheet.close();
            return false;
          } }
        ],
        onClose: () => MS.bus.off('asr:progress', onProg)
      });
      checkModel();
      sheet.el.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'asr-open-settings') { e.preventDefault(); sheet.close(); this.settingsSheet('asr'); }
      });
    },

    /* ======================================================================
     * 9. 音频片段处理盘（降噪 / 归一化 / 裁切源 / 导出片段）
     * ==================================================================== */
    clipSheet(clip) {
      if (!clip) return;
      const asset = S.assets.find((a) => a.id === clip.assetId);
      const body = U.el('div', { class: 'exp-layout' });
      let strength = 0.5;
      const card = U.el('div', { class: 'exp-card' });
      card.append(
        rowEl('片段名称', asset ? `源素材：${asset.name}` : '', U.el('b', { text: clip.name || (asset && asset.name) || '音频片段' })),
        rowEl('时间位置', `源内区间 ${U.fmtTimeCs(clip.inPoint || 0)} → ${U.fmtTimeCs((clip.inPoint || 0) + clip.duration * (clip.rate || 1))}（速率 ${(clip.rate || 1).toFixed(2)}×）`, U.el('span', { class: 'badge accent', text: `${U.fmtTimeCs(clip.start)} 起 · 长 ${U.fmtTimeCs(clip.duration)}` }))
      );
      body.appendChild(card);
      const dcard = U.el('div', { class: 'exp-card' });
      const stRange = U.el('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: '0.5' });
      const stVal = U.el('span', { class: 'val', text: '50%' });
      stRange.addEventListener('input', () => { strength = parseFloat(stRange.value); stVal.textContent = Math.round(strength * 100) + '%'; MS.inspector.paintSlider(stRange); });
      dcard.append(
        rowEl('降噪强度', '基于底噪包络的轻量门限降噪，处理后生成新的音频素材，原素材不变', U.el('div', { class: 'exp-inline' }, [stVal])),
        stRange,
        U.el('div', { class: 'exp-inline', style: { gap: '6px', flexWrap: 'wrap' } }, [
          U.el('button', { class: 'btn btn-sm btn-primary', html: MS.icon('wand', 14) + ' 应用降噪', onclick: () => { MS.ops.denoiseClip(clip, strength); sheet.close(); } }),
          U.el('button', { class: 'btn btn-sm', html: MS.icon('refresh', 14) + ' ' + (clip.reverse ? '取消反转' : '反转音频'), onclick: () => { MS.ops.toggleReverse([clip.id]); sheet.close(); } }),
          U.el('button', { class: 'btn btn-sm', html: MS.icon('sliders', 14) + ' 归一化 -1dB', onclick: () => { MS.ops.normalizeClip(clip.id); sheet.close(); } })
        ])
      );
      MS.inspector.paintSlider(stRange);
      body.appendChild(dcard);
      const ecard = U.el('div', { class: 'exp-card' });
      ecard.append(
        rowEl('选区 / 片段导出', '只导出当前片段（按源音频的 inPoint 起点与片段时长裁切）', U.el('div', { class: 'exp-inline', style: { gap: '6px' } }, [
          U.el('button', { class: 'btn btn-sm', html: MS.icon('export', 14) + ' 导出为 WAV', onclick: () => MS.exporter.exportClipAudio(clip, 'wav') }),
          U.el('button', { class: 'btn btn-sm', html: MS.icon('export', 14) + ' 导出为 MP3', onclick: () => MS.exporter.exportClipAudio(clip, 'mp3') })
        ])),
        U.el('div', { class: 'exp-inline', style: { gap: '6px', flexWrap: 'wrap' } }, [
          U.el('button', { class: 'btn btn-sm', html: MS.icon('crop', 14) + ' 用片段裁切源素材（生成新素材）', onclick: () => { MS.ops.trimAssetToClip(clip.id); sheet.close(); } }),
          U.el('button', { class: 'btn btn-sm', html: MS.icon('copy', 14) + ' 创建副本', onclick: () => { MS.ops.duplicateSelection(); sheet.close(); } }),
          U.el('button', { class: 'btn btn-sm btn-danger', html: MS.icon('trash', 14) + ' 删除片段', onclick: () => { MS.ops.deleteSelection(); sheet.close(); } })
        ])
      );
      body.appendChild(ecard);
      const sheet = MS.sheet({ title: '音频片段处理', subtitle: '降噪 · 反转 · 归一化 · 选区导出 · 裁切素材', icon: 'crop', width: 560, body, footer: [{ label: '完成' }] });
    },

    denoiseSheet(clipId) {
      const c = S.project.clips.find((x) => x.id === clipId);
      if (c) this.clipSheet(c);
    },

    /* ======================================================================
     * 10. 新建分组
     * ==================================================================== */
    newGroupSheet(trackId) {
      const p = S.project;
      p.groups = p.groups || [];
      const inp = U.el('input', { class: 'input', placeholder: '例如：伴奏组 / 和声组', maxlength: '24', value: '' });
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); const btn = sheet.footer.querySelector('.btn-primary'); btn && btn.click(); } });
      const presets = ['伴奏组', '和声组', '鼓组', '弦乐组', '主唱'];
      const chips = U.el('div', { class: 'color-row', style: { marginTop: '10px' } }, presets.map((n) => {
        const b = U.el('button', { class: 'group-chip', text: n });
        b.addEventListener('click', () => { inp.value = n; inp.focus(); });
        return b;
      }));
      const body = U.el('div', { class: 'exp-layout' }, [U.el('div', { class: 'exp-card' }, [U.el('div', { class: 'pt-label', text: '分组名称' }), inp, chips]), U.el('div', { class: 'hint', text: '分组可以把多条音轨编成一组：在混音台里通过分组通道统一静音 / 独奏 / 调音量；在音轨头上打开右键菜单即可加入或移出分组。' })]);
      const sheet = MS.sheet({ title: '新建音轨分组', icon: 'group', width: 420, body, footer: [
        { label: '取消' },
        { label: '创建分组', primary: true, onClick: () => {
          const name = inp.value.trim();
          if (!name) { MS.toast('请输入分组名称', 'warn'); return false; }
          if (MS.app) MS.app.checkpoint('新建分组');
          const g = { id: U.uid('gr'), name, volume: 1, muted: false, solo: false };
          p.groups.push(g);
          if (trackId) { const tr = p.tracks.find((t) => t.id === trackId); if (tr) tr.groupId = g.id; }
          if (MS.app) MS.app.touch({ headers: true });
          MS.mixer && MS.mixer.render && MS.mixer.isVisible() && MS.mixer.render();
          MS.inspector && MS.inspector.refresh();
          MS.toast(`已创建分组「${name}」`, 'success');
          return true;
        } }
      ] });
      setTimeout(() => inp.focus(), 60);
      void sheet;
    }
  };

  function toHex6(c) {
    c = String(c || '#ffffff').trim();
    if (/^#[0-9a-f]{6}$/i.test(c)) return c;
    if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map((x) => x + x).join('');
    return '#ffffff';
  }

  MS.sheets = SH;
})();