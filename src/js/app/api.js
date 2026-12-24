/* ============================================================================
 * Melody Studio Pro — 应用程序接口（Application API · 命令注册表）
 * ----------------------------------------------------------------------------
 * 把编辑器的全部核心功能注册成「接口命令」，可以通过以下方式调用：
 *   1) 主进程本地 HTTP 服务（electron/api-server.js）：
 *        POST http://127.0.0.1:17320/api/execute  {"command":"...","args":{...}}
 *   2) 命令行：node tools/msp-cli.js run <command> --key=value
 *   3) 界面内：设置 → 应用接口，或在控制台调用 MS.api.execute('...')
 * 每个命令返回 JSON 可序列化的结果；执行失败时返回 {ok:false,error:{code,message}}。
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;
  const F = MS.lyricFmt;
  const J = (...a) => window.api.pathAPI.join(...a);
  const bn = (p) => window.api.pathAPI.basename(p);
  const dn = (p) => window.api.pathAPI.dirname(p);
  const en = (p) => window.api.pathAPI.extname(p);
  // 相对路径 → 绝对路径（基于软件进程工作目录 / 工程目录），绝对路径原样返回
  const absPath = (p) => {
    if (!p) return p;
    const s0 = String(p);
    if (/^[a-zA-Z]:[\\/]/.test(s0) || /^\\\\/.test(s0) || s0.startsWith('/')) return s0;
    try { return (window.api.pathAPI.resolve && window.api.pathAPI.resolve(s0)) || s0; } catch { return s0; }
  };

  const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const fail = (code, message) => Object.assign(new Error(message), { code });
  const need = (args, k) => {
    if (args[k] === undefined || args[k] === null || args[k] === '') throw fail('INVALID_ARGS', `缺少必填参数：${k}`);
    return args[k];
  };
  const P = () => { if (!S.project) throw fail('NO_PROJECT', '当前没有打开的工程'); return S.project; };
  const findTrack = (id) => { const t = P().tracks.find((x) => x.id === id); if (!t) throw fail('NOT_FOUND', '找不到音轨：' + id); return t; };
  const findClip = (id) => { const c = P().clips.find((x) => x.id === id); if (!c) throw fail('NOT_FOUND', '找不到音频片段：' + id); return c; };
  const findMidi = (id) => { const c = P().midiClips.find((x) => x.id === id); if (!c) throw fail('NOT_FOUND', '找不到 MIDI 片段：' + id); return c; };
  const findLine = (id) => { const l = P().lyrics.find((x) => x.id === id); if (!l) throw fail('NOT_FOUND', '找不到歌词行：' + id); return l; };

  const commands = new Map();
  function reg(name, group, desc, args, run) {
    commands.set(name, { name, group, description: desc || '', args: args || {}, run });
  }

  function touchAll(opts) {
    MS.app.touch(opts);
    if (MS.inspector && MS.inspector.refresh) MS.inspector.refresh();
  }

  function lineSummary(l) {
    return { id: l.id, start: l.start, end: l.end, text: l.text, trans: l.trans || '', words: l.words || [], bg: !!l.bg };
  }
  function trackSummary(t) {
    return { id: t.id, name: t.name, type: t.type, color: t.color, muted: !!t.muted, solo: !!t.solo, locked: !!t.locked, volume: t.volume == null ? 1 : t.volume, pan: t.pan || 0, height: t.height, groupId: t.groupId || null, instrument: t.instrument || null, armed: !!t.armed };
  }
  function clipSummary(c) {
    const asset = S.assets.find((a) => a.id === c.assetId);
    return { id: c.id, trackId: c.trackId, assetId: c.assetId, assetName: asset ? asset.name : '', name: c.name || '', start: c.start, duration: c.duration, inPoint: c.inPoint || 0, rate: c.rate || 1, gain: c.gain == null ? 1 : c.gain, fadeIn: c.fadeIn || 0, fadeOut: c.fadeOut || 0, reverse: !!c.reverse, envelope: c.envelope || null };
  }
  function midiSummary(c) {
    return { id: c.id, trackId: c.trackId, name: c.name || '', start: c.start, duration: c.duration, instrument: c.instrument || 'piano', noteCount: (c.notes || []).length, notes: clone(c.notes || []) };
  }
  function projectStats() {
    const p = S.project;
    if (!p) return null;
    return {
      name: p.name, title: p.meta && p.meta.title || '', artist: p.meta && p.meta.artist || '',
      bpm: p.bpm, timeSignature: p.timeSignature, key: p.key,
      tracks: p.tracks.length, clips: p.clips.length, midiClips: p.midiClips.length,
      lyrics: p.lyrics.length, markers: p.markers.length, groups: (p.groups || []).length,
      assets: S.assets.length, duration: A.contentEnd ? A.contentEnd() : 0,
      path: S.projectPath || null, dirty: !!S.dirty
    };
  }
  function applyLyricMeta(p, source, format, origin) {
    p.lyricMeta = { ...(p.lyricMeta || {}), source, format, origin: origin || '' };
  }
  function readLyricFileFormat(text, pth) {
    const ext = en(pth).toLowerCase().replace('.', '');
    let fmt = ext === 'xml' ? 'ttml' : ext === 'lyl' || ext === 'lys' || ext === 'lqe' ? 'txt' : ext;
    if (ext === 'txt' || !fmt) fmt = F.detect(text, bn(pth));
    if (!F.FORMATS[fmt] && fmt !== 'ass' && fmt !== 'ssa') fmt = F.detect(text, bn(pth));
    return fmt;
  }

  /* ==========================================================================
   * 1) 应用 / 工程
   * ======================================================================== */
  reg('app.ping', 'app', '连通性测试', {}, async () => ({ pong: true, time: new Date().toISOString() }));
  reg('app.info', 'app', '应用版本、运行环境、资产统计', {}, async () => {
    let ai = {};
    try { ai = await window.api.appInfo(); } catch {}
    return {
      name: 'Melody Studio Pro', version: ai.version || '', platform: ai.platform || '', electron: ai.electron || '',
      userData: ai.userData || '', project: projectStats(), selection: clone(S.selection), transport: { playing: !!A.playing, time: A.time ? A.time() : 0 },
      ui: { theme: S.ui.theme, bottomTab: S.ui.bottomTab, bottomOpen: !!S.ui.bottomOpen, stageOpen: !!S.ui.stageOpen }
    };
  });
  reg('app.state', 'app', '当前编辑器状态快照（工程、选中、走带、界面）', {}, async () => ({
    project: projectStats(), selection: clone(S.selection),
    transport: { playing: !!A.playing, time: A.time ? A.time() : 0, playhead: S.view.playhead, loop: clone(P().loop), bpm: P().bpm, timeSignature: clone(P().timeSignature) },
    ui: clone(S.ui), dirty: !!S.dirty
  }));

  reg('project.new', 'project', '新建空白工程（当前工程有未保存修改时需传 force:true）', { force: { type: 'boolean', desc: '为 true 时丢弃未保存的修改直接新建' } }, async (a) => {
    if (S.dirty && !a.force) throw fail('DIRTY_PROJECT', '当前工程有未保存修改：请先 project.save，或传 force:true 丢弃修改后新建');
    if (S.dirty) S.dirty = false; // 接口模式不弹确认框
    await MS.projectIO.newProject();
    return { created: true, project: projectStats() };
  });

  reg('project.open', 'project', '打开 .mep 工程文件', { path: { type: 'string', required: true, desc: '工程文件绝对路径' } }, async (a) => {
    const path = absPath(need(a, 'path'));
    await MS.projectIO.openProject(path);
    return { opened: true, project: projectStats() };
  });

  reg('project.save', 'project', '保存工程到已保存路径（或指定 path）', { path: { type: 'string', desc: '另存为到该 .mep 路径（可选）' } }, async (a) => {
    const p = P();
    if (a.path) {
      a.path = absPath(a.path);
      const data = MS.projectIO.serializeProject();
      const r = await window.api.project.save(a.path, data);
      if (!r || !r.ok) throw fail('SAVE_FAILED', (r && r.error) || '写入失败');
      S.projectPath = a.path; S.projectDir = dn(a.path); S.dirty = false; S.lastSavedAt = Date.now();
      MS.app.refreshDirtyUI(); MS.app.syncChrome && MS.app.syncChrome();
      return { saved: true, path: a.path };
    }
    const ok = await MS.projectIO.saveProject(false);
    if (!ok) throw fail('SAVE_FAILED', '保存失败或缺少保存路径');
    return { saved: true, path: S.projectPath, project: projectStats() };
  });

  reg('project.info', 'project', '工程概况（元信息、轨道/片段/歌词数量、路径、脏状态）', {}, async () => ({ project: projectStats(), meta: clone(P().meta), lyricMeta: clone(P().lyricMeta), lyricCount: P().lyrics.length, markers: clone(P().markers), loop: clone(P().loop), groups: clone(P().groups || []) }));

  reg('project.get', 'project', '获取完整工程 JSON（含轨道、片段、歌词、MIDI、标记等）', { withAssets: { type: 'boolean', desc: '是否附带素材列表（默认 true）' } }, async (a) => {
    const data = MS.projectIO.serializeProject();
    if (a.withAssets === false) delete data.assets;
    return { project: data, path: S.projectPath || null, dirty: !!S.dirty };
  });

  reg('project.setMeta', 'project', '设置歌曲信息（歌名/歌手/专辑/年份/流派/封面/备注等）', {
    title: { type: 'string' }, artist: { type: 'string' }, album: { type: 'string' }, year: { type: 'string' }, genre: { type: 'string' },
    comment: { type: 'string' }, composer: { type: 'string' }, track: { type: 'string', desc: '音轨号' }, albumArtist: { type: 'string' },
    cover: { type: 'string', desc: '封面图片 dataURL 或本地绝对路径' }, name: { type: 'string', desc: '工程名' }
  }, async (a) => {
    const p = P();
    MS.app.checkpoint('修改歌曲信息');
    for (const k of ['title', 'artist', 'album', 'year', 'genre', 'comment', 'composer', 'track', 'albumArtist']) {
      if (a[k] !== undefined) p.meta[k] = String(a[k]);
    }
    if (a.name !== undefined) p.name = String(a.name);
    if (a.cover !== undefined) {
      let cv = a.cover;
      if (cv && !/^data:/i.test(cv)) {
        const ext = en(cv).toLowerCase().replace('.', '') || 'png';
        const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
        const bytes = await window.api.readFile(cv);
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        let bin = ''; const CH = 0x8000;
        for (let i = 0; i < arr.length; i += CH) bin += String.fromCharCode.apply(null, arr.subarray(i, i + CH));
        cv = `data:${mime};base64,` + btoa(bin);
      }
      p.meta.cover = cv || null;
    }
    MS.app.touch();
    return { meta: clone(p.meta), name: p.name };
  });

  reg('project.setBpm', 'project', '设置工程 BPM（速度）', { bpm: { type: 'number', required: true, desc: '30–300' } }, async (a) => {
    const p = P(); const bpm = U.clamp(+need(a, 'bpm') || 120, 30, 300);
    MS.app.checkpoint('修改 BPM'); p.bpm = bpm; MS.app.touch(); MS.timeline.draw && MS.timeline.draw(); MS.app.updateLCD && MS.app.updateLCD();
    return { bpm };
  });

  reg('project.setTimeSignature', 'project', '设置拍号', { num: { type: 'number', required: true }, den: { type: 'number', required: true } }, async (a) => {
    const p = P(); const num = Math.max(1, Math.min(16, parseInt(need(a, 'num'), 10) || 4)); const den = [2, 4, 8, 16].includes(parseInt(a.den, 10)) ? parseInt(a.den, 10) : 4;
    MS.app.checkpoint('修改拍号'); p.timeSignature = { num, den }; MS.app.touch(); MS.app.updateLCD && MS.app.updateLCD();
    return { timeSignature: { num, den } };
  });

  reg('project.setKey', 'project', '设置调性（如 C、Am、G）', { key: { type: 'string', required: true } }, async (a) => {
    const p = P(); MS.app.checkpoint('修改调性'); p.key = String(need(a, 'key')); MS.app.touch(); MS.app.updateLCD && MS.app.updateLCD(); return { key: p.key };
  });

  reg('project.setLoop', 'project', '设置循环选区（开关 / 起止时间）', { enabled: { type: 'boolean' }, start: { type: 'number', desc: '起点（秒）' }, end: { type: 'number', desc: '终点（秒）' } }, async (a) => {
    const L = P().loop;
    MS.app.checkpoint('设置循环');
    if (a.start !== undefined) L.start = Math.max(0, +a.start || 0);
    if (a.end !== undefined) L.end = Math.max(0, +a.end || 0);
    if (L.end <= L.start) L.end = L.start + 4;
    if (a.enabled !== undefined) L.enabled = !!a.enabled;
    MS.app.touch(); MS.app.syncTrackDependentUI && MS.app.syncTrackDependentUI();
    return { loop: clone(L) };
  });

  reg('project.undo', 'project', '撤销上一步操作', {}, async () => { MS.projectIO.undo(); return { undone: true, canUndo: MS.projectIO.canUndo(), canRedo: MS.projectIO.canRedo() }; });
  reg('project.redo', 'project', '重做', {}, async () => { MS.projectIO.redo(); return { redone: true, canUndo: MS.projectIO.canUndo(), canRedo: MS.projectIO.canRedo() }; });

  reg('project.snapshots', 'project', '列出自动保存的工程快照', {}, async () => {
    const list = (await MS.projectIO.listSnapshots()) || [];
    return { snapshots: list.map((s) => ({ name: s.name || s.file || '', path: s.path || '', time: s.time || s.mtime || null, size: s.size || 0 })) };
  });

  reg('project.package', 'project', '打包工程（工程文件 + 全部素材复制到文件夹，可同时生成 zip）', {
    dir: { type: 'string', required: true, desc: '输出父目录（会在其中创建以工程名命名的文件夹）' },
    name: { type: 'string', desc: '文件夹 / 工程文件名（默认取歌名或工程名）' },
    zip: { type: 'boolean', desc: '是否同时生成 zip（默认 true）' }
  }, async (a) => {
    const p = P(); const parent = absPath(need(a, 'dir')); const base = MS.exporter.safeName(a.name || p.meta.title || p.name || '工程');
    const folder = J(parent, base);
    await window.api.mkdir(J(folder, 'media'));
    const used = new Set(['mep']); const files = []; const assetEntries = [];
    const needIds = new Set(p.clips.map((c) => c.assetId));
    for (const as of S.assets) {
      const ext = (as.ext || 'wav').toLowerCase();
      let fname = MS.exporter.safeName(as.name) + '.' + ext; let k = 2;
      while (used.has(fname.toLowerCase())) fname = MS.exporter.safeName(as.name) + ` (${k++}).` + ext;
      used.add(fname.toLowerCase());
      let src = as.path && await window.api.exists(as.path) ? as.path : null;
      let data = null;
      if (!src) {
        if (as.data) data = as.data;
        else if (A.buffers.has(as.id)) { const b = A.buffers.get(as.id); data = MS.wav.encode(b, { sampleRate: b.sampleRate }); }
        else if (!needIds.has(as.id)) continue;
      }
      if (src || data) { assetEntries.push({ fileName: fname, src: src || undefined, data: data || undefined }); files.push({ assetId: as.id, fileName: fname }); }
    }
    const json = MS.projectIO.serializeProject();
    json.assets = (json.assets || []).map((x) => { const f = files.find((q) => q.assetId === x.id); return f ? { ...x, path: 'media/' + f.fileName, relPath: 'media/' + f.fileName } : null; }).filter(Boolean);
    const r = await window.api.project.package({ dir: folder, name: base, json, assets: assetEntries });
    if (!r || !r.ok) throw fail('PACKAGE_FAILED', (r && r.error) || '打包失败');
    let zipPath = null;
    if (a.zip !== false) {
      zipPath = J(parent, base + '.zip');
      const zr = await window.api.project.zip(folder, zipPath);
      if (!zr || !zr.ok) throw fail('ZIP_FAILED', (zr && zr.error) || '压缩失败');
    }
    return { ok: true, dir: folder, mepPath: r.mepPath, zip: zipPath, assets: files.length };
  });

  /* ==========================================================================
   * 2) 素材库
   * ======================================================================== */
  reg('asset.list', 'asset', '列出素材库里的音频素材', {}, async () => ({
    assets: S.assets.map((a) => ({ id: a.id, name: a.name, path: a.path || null, ext: a.ext, duration: a.duration || 0, sampleRate: a.sampleRate || 0, channels: a.channels || 0, size: a.size || 0, hasBuffer: A.buffers.has(a.id), missing: !!a.missing }))
  }));

  reg('asset.import', 'asset', '导入本地音频 / MIDI 文件（wav/mp3/flac/ogg/m4a/mid…）', {
    paths: { type: 'string[]', required: true, desc: '文件绝对路径数组；也支持单字符串 path' },
    trackId: { type: 'string', desc: '导入到指定音频轨（可选）' },
    time: { type: 'number', desc: '放置的时间位置（秒，默认 0）' }
  }, async (a) => {
    const rawPaths = Array.isArray(a.paths) ? a.paths : a.path ? [a.path] : null;
    const paths = rawPaths ? rawPaths.map(absPath) : null;
    if (!paths || !paths.length) throw fail('INVALID_ARGS', '缺少参数：paths');
    const before = S.assets.length;
    const added = await MS.ops.importPaths(paths, { trackId: a.trackId || null, time: a.time != null ? +a.time : null });
    return { added, assets: S.assets.slice(before).map((x) => ({ id: x.id, name: x.name, path: x.path, duration: x.duration || 0, ext: x.ext })), project: projectStats() };
  });

  reg('asset.remove', 'asset', '从素材库删除素材（连带引用它的片段）', { id: { type: 'string', required: true } }, async (a) => {
    await MS.ops.removeAsset(need(a, 'id'));
    return { removed: true, assets: S.assets.length };
  });

  /* ==========================================================================
   * 3) 轨道 / 分组
   * ======================================================================== */
  reg('track.list', 'track', '列出所有音轨', {}, async () => ({ tracks: P().tracks.map(trackSummary), selection: clone(S.selection) }));

  reg('track.add', 'track', '新建音轨（audio / midi）', { type: { type: 'string', enum: ['audio', 'midi'], desc: '默认 audio' }, name: { type: 'string' } }, async (a) => {
    const tr = MS.app.addTrack(a.type === 'midi' ? 'midi' : 'audio', { name: a.name || null });
    if (!tr) throw fail('ADD_FAILED', '无法新建音轨');
    return { track: trackSummary(tr), tracks: P().tracks.map(trackSummary) };
  });

  reg('track.remove', 'track', '删除音轨（歌词轨不可删除）', { id: { type: 'string', required: true } }, async (a) => {
    const tr = findTrack(need(a, 'id'));
    if (tr.type === 'lyrics') throw fail('FORBIDDEN', '歌词轨不能删除');
    const p = P();
    MS.app.checkpoint('删除音轨');
    p.clips = p.clips.filter((c) => c.trackId !== tr.id);
    p.midiClips = p.midiClips.filter((c) => c.trackId !== tr.id);
    p.tracks = p.tracks.filter((t) => t.id !== tr.id);
    if (S.selection.trackId === tr.id) { S.selection.trackId = (p.tracks[0] || {}).id || null; S.selection.kind = null; S.selection.ids = []; }
    MS.app.touch({ headers: true });
    return { removed: tr.id, tracks: p.tracks.map(trackSummary) };
  });

  reg('track.update', 'track', '修改音轨属性（名称/颜色/音量/声像/静音/独奏/锁定/编组/乐器）', {
    id: { type: 'string', required: true }, name: { type: 'string' }, color: { type: 'string' }, volume: { type: 'number', desc: '0–2（1 = 0 dB）' },
    pan: { type: 'number', desc: '-1（左）～ 1（右）' }, muted: { type: 'boolean' }, solo: { type: 'boolean' }, locked: { type: 'boolean' },
    armed: { type: 'boolean' }, groupId: { type: 'string', desc: '分组 id；传空字符串移出分组' }, instrument: { type: 'string', desc: 'MIDI 轨音色' }
  }, async (a) => {
    const tr = findTrack(need(a, 'id')); const p = P();
    MS.app.checkpoint('修改音轨');
    if (a.name !== undefined) tr.name = String(a.name).trim() || tr.name;
    if (a.color !== undefined) tr.color = String(a.color);
    if (a.volume !== undefined) tr.volume = U.clamp(+a.volume, 0, 2);
    if (a.pan !== undefined) tr.pan = U.clamp(+a.pan, -1, 1);
    if (a.muted !== undefined) tr.muted = !!a.muted;
    if (a.solo !== undefined) tr.solo = !!a.solo;
    if (a.locked !== undefined) { tr.locked = !!a.locked; if (tr.locked) tr.armed = false; }
    if (a.armed !== undefined) tr.armed = !!a.armed;
    if (a.groupId !== undefined) { if (a.groupId && !(p.groups || []).some((g) => g.id === a.groupId)) throw fail('NOT_FOUND', '找不到分组：' + a.groupId); tr.groupId = a.groupId || null; }
    if (a.instrument !== undefined) tr.instrument = String(a.instrument);
    A.applyMix && A.applyMix();
    touchAll({ headers: true });
    if (MS.mixer && MS.mixer.isVisible && MS.mixer.isVisible()) MS.mixer.render();
    return { track: trackSummary(tr) };
  });

  reg('track.move', 'track', '上移 / 下移音轨（dir: -1 / 1）', { id: { type: 'string', required: true }, dir: { type: 'number', required: true, desc: '-1 上移，1 下移' } }, async (a) => {
    const tr = findTrack(need(a, 'id'));
    MS.app.moveTrack(tr.id, +a.dir < 0 ? -1 : 1);
    return { tracks: P().tracks.map((t) => ({ id: t.id, name: t.name, type: t.type })) };
  });

  reg('group.list', 'track', '列出音轨分组', {}, async () => ({ groups: clone(P().groups || []) }));
  reg('group.create', 'track', '新建音轨分组（可同时把某些音轨加入）', { name: { type: 'string', required: true }, trackIds: { type: 'string[]', desc: '要加入分组的音轨 id 列表' }, volume: { type: 'number', desc: '分组音量（默认 1）' } }, async (a) => {
    const p = P(); p.groups = p.groups || [];
    MS.app.checkpoint('新建分组');
    const g = { id: U.uid('gr'), name: String(need(a, 'name')), volume: a.volume != null ? U.clamp(+a.volume, 0, 2) : 1, muted: false, solo: false };
    p.groups.push(g);
    for (const tid of (Array.isArray(a.trackIds) ? a.trackIds : [])) { const tr = p.tracks.find((t) => t.id === tid); if (tr) tr.groupId = g.id; }
    A.applyMix && A.applyMix();
    touchAll({ headers: true });
    if (MS.mixer && MS.mixer.isVisible && MS.mixer.isVisible()) MS.mixer.render();
    return { group: clone(g), groups: clone(p.groups) };
  });
  reg('group.update', 'track', '修改分组（名称 / 音量 / 静音 / 独奏）', { id: { type: 'string', required: true }, name: { type: 'string' }, volume: { type: 'number' }, muted: { type: 'boolean' }, solo: { type: 'boolean' } }, async (a) => {
    const p = P(); const g = (p.groups || []).find((x) => x.id === need(a, 'id'));
    if (!g) throw fail('NOT_FOUND', '找不到分组：' + a.id);
    MS.app.checkpoint('修改分组');
    if (a.name !== undefined) g.name = String(a.name);
    if (a.volume !== undefined) g.volume = U.clamp(+a.volume, 0, 2);
    if (a.muted !== undefined) g.muted = !!a.muted;
    if (a.solo !== undefined) g.solo = !!a.solo;
    A.applyMix && A.applyMix(); touchAll({ headers: true });
    if (MS.mixer && MS.mixer.isVisible && MS.mixer.isVisible()) MS.mixer.render();
    return { group: clone(g) };
  });
  reg('group.remove', 'track', '删除分组（音轨保留，仅移出分组）', { id: { type: 'string', required: true } }, async (a) => {
    const p = P(); const gid = need(a, 'id');
    if (!(p.groups || []).some((g) => g.id === gid)) throw fail('NOT_FOUND', '找不到分组：' + gid);
    MS.app.checkpoint('删除分组');
    p.groups = p.groups.filter((g) => g.id !== gid);
    for (const tr of p.tracks) if (tr.groupId === gid) tr.groupId = null;
    A.applyMix && A.applyMix(); touchAll({ headers: true });
    return { removed: gid, groups: clone(p.groups) };
  });

  /* ==========================================================================
   * 4) 音频片段
   * ======================================================================== */
  reg('clip.list', 'clip', '列出音频片段（可按 trackId 过滤）', { trackId: { type: 'string' } }, async (a) => {
    let list = P().clips;
    if (a.trackId) list = list.filter((c) => c.trackId === a.trackId);
    return { clips: list.map(clipSummary), count: list.length };
  });

  reg('clip.add', 'clip', '把素材库里的素材放到音轨上生成片段', { assetId: { type: 'string', required: true }, trackId: { type: 'string' }, time: { type: 'number', desc: '时间位置（秒，默认 0）' } }, async (a) => {
    const clip = MS.ops.addAssetToTrack(need(a, 'assetId'), a.trackId || null, a.time != null ? +a.time : 0);
    if (!clip) throw fail('ADD_FAILED', '无法添加片段（素材不存在或音轨被锁定）');
    return { clip: clipSummary(clip), clips: P().clips.length };
  });

  reg('clip.update', 'clip', '修改片段属性（位置/时长/入点/速率/增益/淡入淡出/反转/包络/名称/所属音轨）', {
    id: { type: 'string', required: true },
    patch: { type: 'object', required: true, desc: '{ name, start, duration, inPoint, rate, gain, fadeIn, fadeOut, reverse, envelope:[{t,v}], trackId }' }
  }, async (a) => {
    const c = findClip(need(a, 'id')); const patch = a.patch && typeof a.patch === 'object' ? a.patch : {};
    const p = P();
    MS.app.checkpoint('修改片段');
    if (patch.name !== undefined) c.name = String(patch.name);
    if (patch.start !== undefined) c.start = Math.max(0, +patch.start || 0);
    if (patch.duration !== undefined) c.duration = Math.max(0.02, +patch.duration || 0.02);
    if (patch.inPoint !== undefined) c.inPoint = Math.max(0, +patch.inPoint || 0);
    if (patch.rate !== undefined) c.rate = U.clamp(+patch.rate || 1, 0.25, 4);
    if (patch.gain !== undefined) c.gain = U.clamp(+patch.gain, 0, 8);
    if (patch.fadeIn !== undefined) c.fadeIn = Math.max(0, Math.min(c.duration, +patch.fadeIn || 0));
    if (patch.fadeOut !== undefined) c.fadeOut = Math.max(0, Math.min(c.duration, +patch.fadeOut || 0));
    if (patch.reverse !== undefined) { c.reverse = !!patch.reverse; const buf = A.buffers.get(c.assetId); if (buf) A.getBuffer(c.assetId, true); }
    if (patch.envelope !== undefined) c.envelope = Array.isArray(patch.envelope) ? patch.envelope.map((q) => ({ t: Math.max(0, +q.t || 0), v: U.clamp(+q.v, 0, 2) })).sort((x, y) => x.t - y.t) : null;
    if (patch.trackId !== undefined && patch.trackId !== c.trackId) {
      const tr = findTrack(patch.trackId); if (tr.type !== 'audio') throw fail('INVALID_ARGS', '目标音轨不是音频轨');
      c.trackId = tr.id;
    }
    touchAll({ headers: true });
    return { clip: clipSummary(c) };
  });

  reg('clip.remove', 'clip', '删除一个或多个音频片段', { ids: { type: 'string[]', required: true } }, async (a) => {
    const p = P(); const ids = Array.isArray(a.ids) ? a.ids : a.id ? [a.id] : null;
    if (!ids || !ids.length) throw fail('INVALID_ARGS', '缺少参数：ids');
    MS.app.checkpoint('删除片段');
    const before = p.clips.length; p.clips = p.clips.filter((c) => !ids.includes(c.id));
    touchAll({ headers: true });
    return { removed: before - p.clips.length, clips: p.clips.length };
  });

  reg('clip.split', 'clip', '在指定时间切分音频片段', { id: { type: 'string', required: true }, time: { type: 'number', required: true, desc: '切分时间（秒，绝对时间轴）' } }, async (a) => {
    const c = findClip(need(a, 'id'));
    MS.ops.splitAt('clip', c.id, +need(a, 'time'));
    touchAll({ headers: true });
    return { clips: P().clips.filter((x) => x.trackId === c.trackId).map(clipSummary) };
  });

  reg('clip.duplicate', 'clip', '复制音频片段（叠在右侧，可撤销）', { id: { type: 'string', required: true } }, async (a) => {
    const c = findClip(need(a, 'id'));
    MS.app.setSelection('clip', [c.id], c.trackId);
    const n = MS.ops.duplicateSelection();
    touchAll({ headers: true });
    return { duplicated: !!n, newId: n && n.id || null, clips: P().clips.length };
  });

  reg('clip.reverse', 'clip', '反转音频片段（切换）', { ids: { type: 'string[]', required: true } }, async (a) => {
    const ids = Array.isArray(a.ids) ? a.ids : a.id ? [a.id] : [];
    if (!ids.length) throw fail('INVALID_ARGS', '缺少参数：ids');
    MS.ops.toggleReverse(ids);
    return { ids, reverse: P().clips.filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, reverse: !!c.reverse })) };
  });

  reg('clip.normalize', 'clip', '将片段归一化到 -1 dB', { id: { type: 'string', required: true } }, async (a) => {
    const c = findClip(need(a, 'id'));
    await MS.projectIO.ensureAssetBuffer(c.assetId).catch(() => {});
    MS.ops.normalizeClip(c.id);
    return { clip: clipSummary(findClip(c.id)) };
  });

  reg('clip.denoise', 'clip', '对片段施加轻量降噪（生成新素材并替换片段）', { id: { type: 'string', required: true }, strength: { type: 'number', desc: '0.1–1，默认 0.5' } }, async (a) => {
    const c = findClip(need(a, 'id'));
    await MS.projectIO.ensureAssetBuffer(c.assetId).catch(() => {});
    await MS.ops.denoiseClip(c, a.strength != null ? U.clamp(+a.strength, 0.1, 1) : 0.5);
    return { clip: clipSummary(findClip(c.id)), assets: S.assets.length };
  });

  reg('clip.exportAudio', 'clip', '把某个音频片段单独导出为音频文件', { id: { type: 'string', required: true }, outPath: { type: 'string', required: true }, format: { type: 'string', desc: 'wav/mp3/flac/m4a/ogg/opus（默认按扩展名）' } }, async (a) => {
    const c = findClip(need(a, 'id')); const outPath = absPath(need(a, 'outPath'));
    const fmt = (a.format || en(outPath).replace('.', '') || 'wav').toLowerCase();
    const extra = { format: fmt, bitrate: a.bitrate || '320k', sampleRate: a.sampleRate || 44100, range: { from: c.start, to: c.start + c.duration, source: 'clips', trackIds: [c.trackId] }, embedLyrics: false, embedCover: false };
    const res = await MS.exporter.exportMixTo(outPath, extra);
    if (!res || !res.ok) throw fail('EXPORT_FAILED', (res && res.error) || '导出失败');
    return res;
  });

  /* ==========================================================================
   * 5) MIDI / 钢琴卷帘
   * ======================================================================== */
  reg('midi.list', 'midi', '列出 MIDI 片段（可按 trackId 过滤）', { trackId: { type: 'string' } }, async (a) => {
    let list = P().midiClips; if (a.trackId) list = list.filter((c) => c.trackId === a.trackId);
    return { midiClips: list.map(midiSummary), instruments: Object.keys(MS.midi.INSTRUMENTS) };
  });

  reg('midi.import', 'midi', '导入 .mid MIDI 文件为新 MIDI 轨道', { path: { type: 'string', required: true }, time: { type: 'number', desc: '起始时间（秒，默认按播放头对齐小节）' } }, async (a) => {
    const clip = await MS.ops.importMidiPath(absPath(need(a, 'path')), { time: a.time != null ? +a.time : null });
    return { clip: midiSummary(clip) };
  });

  reg('midi.newClip', 'midi', '在播放头位置新建空的 4 小节 MIDI 片段', { trackId: { type: 'string', desc: 'MIDI 轨 id（缺省用当前选中的 MIDI 轨）' }, instrument: { type: 'string', desc: '音色' } }, async (a) => {
    const p = P();
    if (a.trackId) { const tr = findTrack(a.trackId); if (tr.type !== 'midi') throw fail('INVALID_ARGS', '目标音轨不是 MIDI 轨'); S.selection.trackId = tr.id; }
    const c = MS.ops.newMidiClip();
    if (!c) throw fail('ADD_FAILED', '无法新建 MIDI 片段');
    if (a.instrument) { c.instrument = a.instrument; const tr = p.tracks.find((t) => t.id === c.trackId); if (tr) tr.instrument = a.instrument; MS.app.touch({ headers: true }); }
    return { clip: midiSummary(c) };
  });

  reg('midi.note.add', 'midi', '在 MIDI 片段里添加音符', { clipId: { type: 'string', required: true }, pitch: { type: 'number', required: true, desc: '0–127（60 = C4）' }, time: { type: 'number', required: true, desc: '相对片段起点的秒数' }, dur: { type: 'number', desc: '时长（秒，默认 0.5）' }, velocity: { type: 'number', desc: '1–127，默认 100' } }, async (a) => {
    const c = findMidi(need(a, 'clipId'));
    MS.app.checkpoint('添加音符');
    c.notes = c.notes || [];
    const n = { pitch: U.clamp(Math.round(+need(a, 'pitch')), 0, 127), time: Math.max(0, +need(a, 'time') || 0), dur: Math.max(0.03, +(a.dur != null ? a.dur : 0.5)), velocity: U.clamp(Math.round(a.velocity != null ? +a.velocity : 100), 1, 127) };
    c.notes.push(n);
    MS.app.touch();
    if (MS.piano && MS.piano.isVisible && MS.piano.isVisible()) MS.piano.draw();
    if (MS.piano && MS.piano.focusClip) MS.piano.focusClip(c.id);
    return { added: n, noteCount: c.notes.length, index: c.notes.length - 1 };
  });

  reg('midi.note.update', 'midi', '修改 MIDI 片段里第 index 个音符', { clipId: { type: 'string', required: true }, index: { type: 'number', required: true }, pitch: { type: 'number' }, time: { type: 'number' }, dur: { type: 'number' }, velocity: { type: 'number' } }, async (a) => {
    const c = findMidi(need(a, 'clipId')); const i = parseInt(need(a, 'index'), 10);
    if (!c.notes || i < 0 || i >= c.notes.length) throw fail('NOT_FOUND', '音符下标越界：' + i);
    MS.app.checkpoint('修改音符');
    const n = c.notes[i];
    if (a.pitch !== undefined) n.pitch = U.clamp(Math.round(+a.pitch), 0, 127);
    if (a.time !== undefined) n.time = Math.max(0, +a.time || 0);
    if (a.dur !== undefined) n.dur = Math.max(0.03, +a.dur || 0.03);
    if (a.velocity !== undefined) n.velocity = U.clamp(Math.round(+a.velocity), 1, 127);
    MS.app.touch();
    if (MS.piano && MS.piano.draw) MS.piano.draw();
    return { note: clone(n), index: i, noteCount: c.notes.length };
  });

  reg('midi.note.remove', 'midi', '删除 MIDI 片段里第 index 个音符', { clipId: { type: 'string', required: true }, index: { type: 'number', required: true } }, async (a) => {
    const c = findMidi(need(a, 'clipId')); const i = parseInt(need(a, 'index'), 10);
    if (!c.notes || i < 0 || i >= c.notes.length) throw fail('NOT_FOUND', '音符下标越界：' + i);
    MS.app.checkpoint('删除音符');
    const removed = c.notes.splice(i, 1)[0];
    MS.app.touch();
    if (MS.piano && MS.piano.draw) MS.piano.draw();
    return { removed, noteCount: c.notes.length };
  });

  reg('midi.note.clear', 'midi', '清空 MIDI 片段的全部音符', { clipId: { type: 'string', required: true } }, async (a) => {
    const c = findMidi(need(a, 'clipId'));
    MS.app.checkpoint('清空音符'); c.notes = []; MS.app.touch();
    if (MS.piano && MS.piano.draw) MS.piano.draw();
    return { noteCount: 0 };
  });

  reg('midi.updateClip', 'midi', '修改 MIDI 片段（名称/起点/时长/音色）', { clipId: { type: 'string', required: true }, name: { type: 'string' }, start: { type: 'number' }, duration: { type: 'number' }, instrument: { type: 'string', desc: 'piano/epiano/sine/triangle/square/sawtooth/bass/pad/organ/flute' } }, async (a) => {
    const c = findMidi(need(a, 'clipId')); const p = P();
    MS.app.checkpoint('修改 MIDI 片段');
    if (a.name !== undefined) c.name = String(a.name);
    if (a.start !== undefined) c.start = Math.max(0, +a.start || 0);
    if (a.duration !== undefined) c.duration = Math.max(0.25, +a.duration || 0.25);
    if (a.instrument !== undefined) {
      if (!MS.midi.INSTRUMENTS[a.instrument]) throw fail('INVALID_ARGS', '未知音色：' + a.instrument + '（可用：' + Object.keys(MS.midi.INSTRUMENTS).join(', ') + '）');
      c.instrument = a.instrument; const tr = p.tracks.find((t) => t.id === c.trackId); if (tr) tr.instrument = a.instrument;
    }
    touchAll({ headers: true });
    if (MS.piano && MS.piano.draw) MS.piano.draw();
    return { clip: midiSummary(c) };
  });

  /* ==========================================================================
   * 6) 走带 / 播放控制
   * ======================================================================== */
  reg('transport.play', 'transport', '开始播放（从播放头位置）', {}, async () => {
    if (!A.playing) { try { await A.play(); } catch (e) { throw fail('PLAY_FAILED', e.message || String(e)); } }
    return { playing: !!A.playing, time: A.time ? A.time() : 0 };
  });
  reg('transport.pause', 'transport', '暂停播放', {}, async () => { if (A.playing) A.pause(); return { playing: !!A.playing, time: A.time ? A.time() : 0 }; });
  reg('transport.stop', 'transport', '停止并回到起点', {}, async () => { A.stop(); return { playing: false, time: 0 }; });
  reg('transport.seek', 'transport', '把播放头移动到指定时间（秒）', { time: { type: 'number', required: true } }, async (a) => {
    const t = Math.max(0, +need(a, 'time') || 0);
    if (MS.timeline && MS.timeline.setPlayhead) MS.timeline.setPlayhead(t, { reveal: true, noSnap: true }); else S.view.playhead = t;
    if (A.playing) { try { A.seek(t); } catch {} }
    return { time: t };
  });
  reg('transport.state', 'transport', '获取播放状态 / 当前时间 / BPM / 循环', {}, async () => ({
    playing: !!A.playing, time: A.time ? A.time() : 0, playhead: S.view.playhead, duration: A.projectDuration ? A.projectDuration() : 0, contentEnd: A.contentEnd ? A.contentEnd() : 0,
    bpm: P().bpm, timeSignature: clone(P().timeSignature), loop: clone(P().loop), metronome: !!S.settings.metronome, snap: { enabled: !!S.view.snap, unit: S.view.snapUnit, div: S.view.snapDiv },
    volume: S.settings.masterVolume
  }));
  reg('transport.setMasterVolume', 'transport', '设置主输出音量（0–1）', { volume: { type: 'number', required: true } }, async (a) => {
    const v = U.clamp(+need(a, 'volume'), 0, 1);
    S.settings.masterVolume = v; S.saveSettings(); A.setMasterVolume && A.setMasterVolume(v);
    MS.app.syncMasterVolumeUI && MS.app.syncMasterVolumeUI();
    return { volume: v };
  });
  reg('transport.setLoop', 'transport', '设置循环区间（开关 / 起止秒）', { enabled: { type: 'boolean' }, start: { type: 'number', desc: '循环起点（秒）' }, end: { type: 'number', desc: '循环终点（秒）' }, duration: { type: 'number', desc: '只传 start/end 之一时的区间长度（默认 8 秒）' } }, async (a) => {
    const p = P(); const L = p.loop || (p.loop = { enabled: false, start: 0, end: 0 });
    if (a.enabled !== undefined) L.enabled = !!a.enabled;
    if (a.start !== undefined) L.start = Math.max(0, +a.start || 0);
    if (a.end !== undefined) L.end = Math.max(0, +a.end || 0);
    if (L.enabled && !(L.end > L.start + 0.05)) {
      L.end = U.round(L.start + Math.max(0.5, +a.duration || 8), 3);
    }
    MS.app.touch(); if (MS.app.syncChrome) MS.app.syncChrome();
    return { loop: clone(L) };
  });
  reg('transport.setMetronome', 'transport', '开关节拍器', { enabled: { type: 'boolean', required: true } }, async (a) => {
    S.settings.metronome = !!a.enabled; S.saveSettings(); MS.app.syncMetroUI && MS.app.syncMetroUI();
    return { metronome: !!S.settings.metronome };
  });
  reg('transport.setSnap', 'transport', '设置时间轴吸附（开关 / 按拍或按秒 / 细分）', { enabled: { type: 'boolean' }, unit: { type: 'string', enum: ['beat', 'sec'], desc: '按拍或按秒' }, div: { type: 'number', desc: '倍数：1/2/4/8/16（1/16 拍 = 4）' } }, async (a) => {
    if (a.enabled !== undefined) { S.settings.snapEnabled = !!a.enabled; S.view.snap = !!a.enabled; }
    if (a.unit) { S.settings.snapUnit = a.unit === 'sec' ? 'sec' : 'beat'; S.view.snapUnit = S.settings.snapUnit; }
    if (a.div !== undefined) { const d = [1, 2, 4, 8, 16].includes(+a.div) ? +a.div : 4; S.settings.snapDiv = d; S.view.snapDiv = d; }
    S.saveSettings(); MS.app.syncSnapUI && MS.app.syncSnapUI();
    return { snap: { enabled: !!S.view.snap, unit: S.view.snapUnit, div: S.view.snapDiv } };
  });

  /* ==========================================================================
   * 7) 歌词
   * ======================================================================== */
  reg('lyrics.list', 'lyrics', '列出全部歌词行（含逐字 / 翻译 / 背景行）', {}, async () => ({
    count: P().lyrics.length, meta: clone(P().lyricMeta), lines: F.sorted(P().lyrics).map(lineSummary)
  }));

  reg('lyrics.set', 'lyrics', '用给定行替换 / 追加歌词（每行 {start,end,text,trans,words,bg}）', {
    lines: { type: 'object[]', required: true, desc: '[{ "start":12.5, "end":16.0, "text":"歌词", "trans":"翻译（可选）" }]' },
    mode: { type: 'string', enum: ['replace', 'append'], desc: '默认 replace' },
    source: { type: 'string', desc: '来源标记（默认 api）' }
  }, async (a) => {
    const p = P(); const input = Array.isArray(a.lines) ? a.lines : null;
    if (!input) throw fail('INVALID_ARGS', '缺少参数：lines（数组）');
    MS.app.checkpoint('设置歌词');
    const made = input.map((l) => F.makeLine(l));
    if (a.mode === 'append') p.lyrics = F.sorted(p.lyrics.concat(made));
    else p.lyrics = made;
    applyLyricMeta(p, 'manual', 'lrc', a.source || '接口写入');
    MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
    return { count: p.lyrics.length, lines: F.sorted(p.lyrics).map(lineSummary) };
  });

  reg('lyrics.add', 'lyrics', '添加一行歌词', { text: { type: 'string', required: true }, start: { type: 'number', desc: '开始时间（秒）' }, end: { type: 'number', desc: '结束时间（秒）' }, trans: { type: 'string', desc: '翻译（双语）' } }, async (a) => {
    const p = P();
    MS.app.checkpoint('添加歌词行');
    const l = F.makeLine({ text: String(need(a, 'text')), start: a.start != null ? +a.start : null, end: a.end != null ? +a.end : null, trans: a.trans ? String(a.trans) : '' });
    p.lyrics = F.sorted(p.lyrics.concat([l]));
    MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
    return { line: lineSummary(l), count: p.lyrics.length };
  });

  reg('lyrics.update', 'lyrics', '修改一行歌词（文本 / 时间戳 / 翻译 / 逐字 / 背景行）', { id: { type: 'string', required: true }, patch: { type: 'object', required: true, desc: '{ text, start, end, trans, words:[{text,t,d}], bg }' } }, async (a) => {
    const p = P(); const l = findLine(need(a, 'id')); const patch = a.patch || {};
    MS.app.checkpoint('修改歌词');
    if (patch.text !== undefined) l.text = String(patch.text);
    if (patch.trans !== undefined) l.trans = String(patch.trans);
    if (patch.start !== undefined) l.start = patch.start == null || patch.start === '' ? null : Math.max(0, +patch.start);
    if (patch.end !== undefined) l.end = patch.end == null || patch.end === '' ? null : Math.max(0, +patch.end);
    if (patch.bg !== undefined) l.bg = !!patch.bg;
    if (patch.words !== undefined) l.words = Array.isArray(patch.words) ? patch.words.map((w) => ({ text: String(w.text || ''), t: +w.t || 0, d: +w.d || 0 })) : [];
    if (patch.start !== undefined) p.lyrics = F.sorted(p.lyrics);
    MS.app.touch(); MS.lyricEditor.render();
    return { line: lineSummary(l), count: p.lyrics.length };
  });

  reg('lyrics.remove', 'lyrics', '删除指定歌词行', { ids: { type: 'string[]', required: true } }, async (a) => {
    const p = P(); const ids = Array.isArray(a.ids) ? a.ids : a.id ? [a.id] : null;
    if (!ids || !ids.length) throw fail('INVALID_ARGS', '缺少参数：ids');
    MS.app.checkpoint('删除歌词行');
    const before = p.lyrics.length; p.lyrics = p.lyrics.filter((l) => !ids.includes(l.id));
    MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render();
    return { removed: before - p.lyrics.length, count: p.lyrics.length };
  });

  reg('lyrics.clear', 'lyrics', '清空全部歌词（同时清除歌词来源标记，可撤销）', {}, async () => {
    const p = P(); MS.app.checkpoint('清空歌词'); p.lyrics = []; p.lyricMeta = { source: '', format: 'lrc', origin: '' };
    if (MS.lyricEditor) MS.lyricEditor.current = null;
    MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render();
    return { count: 0 };
  });

  reg('lyrics.parse', 'lyrics', '解析一段歌词文本（LRC / SRT / VTT / TTML / YRC / QRC / KRC / TXT…）——不修改工程', { text: { type: 'string', required: true }, format: { type: 'string', desc: '默认 auto' } }, async (a) => {
    const fmt = (a.format && F.FORMATS[a.format]) ? a.format : 'auto';
    const res = F.parse(String(need(a, 'text')), { format: fmt });
    return { format: res.format, count: res.lines.length, meta: res.meta || {}, lines: res.lines.map((l) => ({ start: l.start, end: l.end, text: l.text, trans: l.trans || '', words: l.words || [], bg: !!l.bg })) };
  });

  reg('lyrics.serialize', 'lyrics', '把当前歌词序列化为指定格式文本（lrc / a2 / srt / vtt / ttml / yrc / qrc / txt）', { format: { type: 'string', desc: '默认 lrc' }, bilingual: { type: 'boolean', desc: '是否包含翻译（默认 true）' }, withMeta: { type: 'boolean', desc: '是否带 [ti:][ar:] 头（默认 true）' } }, async (a) => {
    const p = P(); const format = (a.format || 'lrc').toLowerCase();
    if (!F.FORMATS[format] || F.FORMATS[format].export === false) throw fail('INVALID_ARGS', '不支持的导出格式：' + format + '（可用：lrc/a2/srt/vtt/ttml/yrc/qrc/txt）');
    const end = A.contentEnd ? A.contentEnd() : 0;
    const meta = { title: p.meta.title || p.name, artist: p.meta.artist, album: p.meta.album, by: p.meta.composer, offset: 0 };
    const text = F.serialize(p.lyrics, format, { meta, bilingual: a.bilingual !== false, words: format === 'a2' || format === 'ttml' || format === 'yrc' || format === 'qrc', total: Math.max(0.01, end || 0), withMeta: a.withMeta !== false });
    return { format, ext: F.FORMATS[format].ext || format, text };
  });

  reg('lyrics.export', 'lyrics', '导出歌词文件到指定路径（lrc / a2 / srt / vtt / ttml / yrc / qrc / txt）', { outPath: { type: 'string', required: true }, format: { type: 'string', desc: '默认按扩展名或 lrc' }, bilingual: { type: 'boolean' }, withMeta: { type: 'boolean' } }, async (a) => {
    const p = P(); if (!p.lyrics.length) throw fail('NO_LYRICS', '还没有歌词可以导出');
    const outPath = absPath(need(a, 'outPath'));
    let format = (a.format || en(outPath).replace('.', '') || 'lrc').toLowerCase();
    if (format === 'xml') format = 'ttml';
    if (format === 'lrc' && /\.lrc$/i.test(outPath) && a.format === 'a2') format = 'a2';
    if (!F.FORMATS[format] || F.FORMATS[format].export === false) throw fail('INVALID_ARGS', '不支持的歌词导出格式：' + format);
    const end = A.contentEnd ? A.contentEnd() : 0;
    const meta = { title: p.meta.title || p.name, artist: p.meta.artist, album: p.meta.album, by: p.meta.composer, offset: 0 };
    const text = F.serialize(p.lyrics, format, { meta, bilingual: a.bilingual !== false, words: format === 'a2' || format === 'ttml' || format === 'yrc' || format === 'qrc', total: Math.max(0.01, end || 0), withMeta: a.withMeta !== false });
    const wr = await window.api.writeText(outPath, text);
    if (wr && wr.ok === false) throw fail('WRITE_FAILED', wr.error || '写入失败');
    return { ok: true, path: outPath, format, lines: p.lyrics.length };
  });

  reg('lyrics.importFile', 'lyrics', '导入本地歌词文件（.lrc/.srt/.vtt/.ttml/.yrc/.qrc/.krc/.txt/.ass 等）', { path: { type: 'string', required: true }, mode: { type: 'string', enum: ['replace', 'append'], desc: '默认 replace' } }, async (a) => {
    const pth = absPath(need(a, 'path')); const p = P();
    const dec = await window.api.lyric.decode({ path: pth });
    if (!dec || !dec.ok) throw fail('DECODE_FAILED', (dec && dec.error) || '无法解码歌词文件');
    const text = dec.text || '';
    const fmt = readLyricFileFormat(text, pth);
    const res = (fmt === 'ass' || fmt === 'ssa') ? F.parse(text, { format: 'ass' }) : F.parse(text, { format: F.FORMATS[fmt] ? fmt : 'auto', filename: bn(pth) });
    if (!res.lines.length) throw fail('NO_LINES', '文件里没有解析出歌词行');
    MS.app.checkpoint('导入歌词');
    const made = res.lines.map((l) => F.makeLine(l));
    if (a.mode === 'append') p.lyrics = F.sorted(p.lyrics.concat(made)); else p.lyrics = made;
    applyLyricMeta(p, 'import', res.format || fmt, bn(pth));
    if (res.meta) {
      const map = { ti: 'title', ar: 'artist', al: 'album', by: 'composer' };
      for (const k of Object.keys(res.meta || {})) if (map[k] && res.meta[k] && !p.meta[map[k]]) p.meta[map[k]] = String(res.meta[k]);
    }
    MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
    return { format: res.format || fmt, added: res.lines.length, count: p.lyrics.length, warnings: res.warnings || [] };
  });

  reg('lyrics.shift', 'lyrics', '整体平移全部歌词时间戳（秒，正数后移 / 负数前移）', { delta: { type: 'number', required: true, desc: '例如 0.5 或 -1.2' } }, async (a) => {
    const p = P(); const delta = +need(a, 'delta');
    if (!p.lyrics.length) throw fail('NO_LYRICS', '还没有歌词');
    MS.app.checkpoint('整体偏移歌词');
    const minStart = Math.min(...p.lyrics.filter((l) => l.start != null).map((l) => l.start), Infinity);
    const d = isFinite(minStart) && minStart + delta < 0 ? -minStart : delta;
    for (const l of p.lyrics) {
      if (l.start != null) l.start = Math.max(0, U.round(l.start + d, 3));
      if (l.end != null) l.end = Math.max(0, U.round(l.end + d, 3));
    }
    MS.app.touch(); MS.lyricEditor.render();
    return { delta: d, count: p.lyrics.length };
  });

  reg('lyrics.validate', 'lyrics', '校验歌词时间戳（倒序 / 重叠 / 缺结束时间 / 负时间等）', {}, async () => {
    const issues = F.validate(P().lyrics);
    return { ok: issues.filter((i) => i.level !== 'info').length === 0, total: issues.length, issues: issues.map((i) => ({ level: i.level, lineId: i.lineId, index: i.index, message: i.message })) };
  });

  reg('lyrics.autoWords', 'lyrics', '为歌词行按字符均分生成逐字时间', { all: { type: 'boolean', desc: 'true = 全部行；默认仅未逐字的行' } }, async (a) => {
    const p = P(); if (!p.lyrics.length) throw fail('NO_LYRICS', '还没有歌词');
    MS.app.checkpoint('逐字时间');
    let n = 0;
    for (const l of p.lyrics) {
      if (l.start == null) continue;
      if (a.all || !(l.words && l.words.length)) { l.words = F.splitWordsByChars(l); n++; }
    }
    MS.app.touch(); MS.lyricEditor.render();
    return { lines: n };
  });

  reg('lyrics.fillEnds', 'lyrics', '自动补齐 / 修正歌词结束时间', {}, async () => {
    const p = P(); if (!p.lyrics.length) throw fail('NO_LYRICS', '还没有歌词');
    MS.app.checkpoint('补齐结束时间');
    p.lyrics = F.fillEnds(p.lyrics);
    MS.app.touch(); MS.lyricEditor.render();
    return { count: p.lyrics.length };
  });

  reg('lyrics.sort', 'lyrics', '按开始时间排序歌词行', {}, async () => {
    const p = P(); MS.app.checkpoint('排序歌词'); p.lyrics = F.sorted(p.lyrics); MS.app.touch(); MS.lyricEditor.render(); return { count: p.lyrics.length };
  });

  reg('lyrics.readEmbedded', 'lyrics', '读取音频文件内嵌歌词（ID3 USLT/SYLT/TXXX、Vorbis LYRICS、MP4 ©lyr/TTML、APE 等）并可载入工程', {
    path: { type: 'string', desc: '音频文件绝对路径（与 assetId 二选一）' }, assetId: { type: 'string', desc: '素材库里的素材 id' },
    index: { type: 'number', desc: '选择第几段内嵌歌词（默认 0）' }, field: { type: 'string', desc: '按标签字段名选择，如 USLT / SYLT / LYRICS' },
    apply: { type: 'boolean', desc: '是否载入到歌词编辑器（默认 true）' }, mode: { type: 'string', enum: ['replace', 'append'], desc: '默认 replace' }
  }, async (a) => {
    let pth = a.path;
    if (!pth && a.assetId) { const as = S.assets.find((x) => x.id === a.assetId); if (!as) throw fail('NOT_FOUND', '找不到素材：' + a.assetId); pth = as.path; }
    if (!pth && S.project && S.project.lyricMeta && S.project.lyricMeta.embedSource) pth = S.project.lyricMeta.embedSource;
    if (!pth) throw fail('INVALID_ARGS', '需要提供 path 或 assetId');
    const r = await window.api.tags.read(pth);
    if (!r || !r.ok) throw fail('READ_FAILED', (r && r.error) || '读取标签失败');
    const items = r.lyrics || [];
    const formats = items.map((x, i) => ({ index: i, id: x.id, field: x.field, format: x.format, label: x.label, synced: !!x.synced, wordLevel: !!x.wordLevel, chars: (x.text || '').length }));
    if (!items.length) return { ok: false, hasLyrics: false, path: pth, formats: [], tags: r.tags || {} };
    let item = null;
    if (a.field) item = items.find((x) => String(x.field || '').toLowerCase() === String(a.field).toLowerCase() || String(x.format || '').toLowerCase() === String(a.field).toLowerCase());
    if (!item && a.id) item = items.find((x) => x.id === a.id);
    if (!item) item = items[Math.max(0, Math.min(items.length - 1, parseInt(a.index, 10) || 0))];
    const parsed = MS.sheets.parseEmbeddedItem(item);
    if (!parsed || !parsed.lines || !parsed.lines.length) throw fail('PARSE_FAILED', '无法从该内嵌歌词解析出歌词行');
    const out = { ok: true, path: pth, tags: r.tags || {}, cover: r.cover ? { mime: r.cover.mime, bytes: r.cover.bytes } : null, formats, chosen: { index: items.indexOf(item), field: item.field, format: item.format, label: item.label }, parsedCount: parsed.lines.length, parsedFormat: parsed.format || '', lines: parsed.lines.map((l) => ({ start: l.start, end: l.end, text: l.text, trans: l.trans || '', words: l.words || [], bg: !!l.bg })) };
    if (a.apply === false) return out;
    const p = P();
    MS.app.checkpoint('读取内嵌歌词');
    MS.app.applyTagsToMeta(r, p.meta, { onlyEmpty: true, path: pth });
    if (MS.meta) MS.meta.syncProjectName(p);
    const made = parsed.lines.map((l) => F.makeLine(l));
    if (a.mode === 'append') p.lyrics = F.sorted(p.lyrics.concat(made)); else p.lyrics = made;
    applyLyricMeta(p, 'embed', item.format, `${item.label || item.field} · ${bn(pth)}`);
    p.lyricMeta.embedSource = pth;
    MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
    out.applied = p.lyrics.length;
    out.count = p.lyrics.length;
    return out;
  });

  reg('lyrics.writeEmbedded', 'lyrics', '把当前歌词与元信息写入音频文件标签（内嵌歌词）', {
    srcPath: { type: 'string', desc: '源音频路径（默认用工程记录的内嵌来源）' }, assetId: { type: 'string', desc: '素材库素材 id（替代 srcPath）' },
    outPath: { type: 'string', desc: '输出到新文件（推荐，不改原文件）' }, overwrite: { type: 'boolean', desc: 'true 时覆盖原文件（临时文件读回校验后原子替换，失败不改动原文件；不生成 .bak）' },
    sylt: { type: 'boolean', desc: 'MP3 同时写 SYLT 同步歌词（默认 true）' }, ttml: { type: 'boolean', desc: 'M4A/MP4 写 TTML（默认 false）' },
    txxx: { type: 'boolean', desc: 'MP3 写 TXXX 扩展帧（默认 true）' }, embedCover: { type: 'boolean', desc: '是否写入封面（默认按工程设置）' },
    onlineMeta: { type: 'boolean', desc: '缺失标题/歌手/专辑/年份/封面时，用 SPW-Lyrics 在线元数据源自动补全（默认 true；只补缺失项）' }
  }, async (a) => {
    const p = P(); if (!p.lyrics.length) throw fail('NO_LYRICS', '还没有歌词可以写入');
    let src = absPath(a.srcPath);
    if (!src && a.assetId) { const as = S.assets.find((x) => x.id === a.assetId); if (!as || !as.path) throw fail('NOT_FOUND', '找到不到素材或素材没有本地路径'); src = as.path; }
    if (!src && p.lyricMeta && p.lyricMeta.embedSource) src = p.lyricMeta.embedSource;
    if (!src) { const wa = S.assets.find((x) => x.path); if (wa) src = wa.path; }
    if (!src) throw fail('INVALID_ARGS', '需要提供 srcPath 或 assetId');
    if (!(await window.api.exists(src))) throw fail('NOT_FOUND', '音频文件不存在：' + src);
    const info = await window.api.tags.read(src);
    if (info && info.writable === false) throw fail('READONLY', '该文件格式为只读，无法写回内嵌歌词');
    let dest = absPath(a.outPath || '');
    if (!dest) {
      if (a.overwrite === true) {
        dest = src; // 事务式写入：主进程先写临时文件并读回校验，再原子替换
      } else throw fail('INVALID_ARGS', '需要提供 outPath，或传 overwrite:true 覆盖原文件');
    }
    const meta = MS.exporter.buildTagMeta({ sylt: a.sylt !== false, ttml: !!a.ttml, txxx: a.txxx !== false });
    if (a.embedCover === false) meta.cover = undefined;
    MS.exporter.syncMetaWithSource && MS.exporter.syncMetaWithSource(meta, info, src);
    let onlineMeta = null;
    if (a.onlineMeta !== false) {
      const assetInfo = { path: src, duration: (S.assets.find((x) => x.path === src) || {}).duration || 0 };
      try { onlineMeta = await MS.exporter.enrichTagMetaFromOnline(meta, info, assetInfo); } catch { onlineMeta = null; }
    }
    if (MS.meta) { meta.title = MS.meta.stripV0(meta.title); meta.artist = MS.meta.stripV0(meta.artist); }
    const res = await window.api.tags.write(src, dest, meta);
    if (!res || res.ok === false) throw fail('WRITE_FAILED', (res && res.error) || '写入失败');
    let rb = null;
    try { rb = await window.api.tags.read(dest); } catch {}
    const fields = ((rb && rb.lyrics) || []).map((x) => ({ field: x.field, format: x.format, label: x.label, chars: x.chars }));
    return { ok: true, src, dest, format: (rb && rb.format) || res.format || '', lyricFields: fields, lyricCount: (rb && rb.lyricCount) || fields.length, hasLyrics: !!(rb && rb.hasLyrics), lyrics: p.lyrics.length, tags: (rb && rb.tags) || res.tags || {}, cover: !!(rb && rb.cover), verified: !!res.verified, onlineMeta: onlineMeta && onlineMeta.enriched ? { fields: onlineMeta.fields, source: onlineMeta.source || '' } : null };
  });

  reg('lyrics.setStyle', 'lyrics', '调整歌词舞台样式（字体/字号/颜色/描边/高亮/背景/对齐）', { patch: { type: 'object', required: true, desc: '{ fontFamily, fontSize, weight, color, dim, highlight, accent, background, align, showTranslation, karaoke, blurCover, lineGap }' } }, async (a) => {
    const p = P(); const st = p.lyricStyle || (p.lyricStyle = { ...S.DEFAULT_LYRIC_STYLE });
    MS.app.checkpoint('调整歌词样式');
    for (const k of Object.keys(a.patch || {})) if (k in S.DEFAULT_LYRIC_STYLE) st[k] = a.patch[k];
    MS.app.touch(); MS.stage && MS.stage.applyStyle && MS.stage.applyStyle();
    return { lyricStyle: clone(st) };
  });

  /* ==========================================================================
   * 8) 语音识别（本地 whisper.cpp）
   * ======================================================================== */
  reg('asr.info', 'asr', '查看内置 whisper / ffmpeg / 模型状态', {}, async () => {
    const info = await window.api.asr.info();
    return { ...info, configuredModel: S.settings.asr.modelPath || '', configuredExe: S.settings.asr.exePath || '' };
  });
  reg('asr.models', 'asr', '列出可用模型（内置 + 用户目录）', {}, async () => {
    const r = await window.api.asr.models();
    return { dir: r.dir, builtinDir: r.builtinDir, models: (r.list || []).map((m) => ({ name: m.name, path: m.path, size: m.size, builtin: !!m.builtin, label: m.label || '' })) };
  });
  reg('asr.transcribe', 'asr', '用本地 whisper.cpp 识别音频人声生成带时间轴的歌词', {
    assetId: { type: 'string', desc: '素材库里的音频素材 id（与 path 二选一）' },
    path: { type: 'string', desc: '本地音频文件路径（不存在素材库时会先导入）' },
    language: { type: 'string', desc: 'zh / en / ja / ko / auto（默认设置值）' },
    prompt: { type: 'string', desc: '歌名 / 歌手 / 关键词提示' },
    modelPath: { type: 'string', desc: '指定 ggml 模型路径（默认内置模型）' },
    apply: { type: 'boolean', desc: '是否把识别结果写入歌词轨道（默认 true）' },
    mode: { type: 'string', enum: ['replace', 'append'], desc: '默认 replace' }
  }, async (a) => {
    let asset = null;
    if (a.assetId) asset = S.assets.find((x) => x.id === a.assetId);
    else if (a.path) { a.path = absPath(a.path); asset = S.assets.find((x) => x.path === a.path); }
    if (!asset && a.path) {
      await MS.ops.importPaths([a.path]);
      asset = S.assets.find((x) => x.path === a.path) || S.assets[S.assets.length - 1];
    }
    if (!asset) throw fail('NOT_FOUND', '找不到要识别的音频素材（请传 assetId 或 path）');
    const res = await MS.app.runASR(asset, { language: a.language || undefined, prompt: a.prompt != null ? a.prompt : undefined, modelPath: a.modelPath });
    if (!res || !res.ok) throw fail('ASR_FAILED', (res && res.error) || '语音识别失败');
    const lines = (res.lines || []).map((l) => ({ start: U.round(l.start || 0, 3), end: U.round(l.end || 0, 3), text: String(l.text || '').trim() })).filter((l) => l.text);
    if (!lines.length) throw fail('ASR_EMPTY', '识别完成但没有得到文本，请确认音频中有人声');
    let applied = false; let count = null;
    if (a.apply !== false) {
      const p = P();
      MS.app.checkpoint('语音识别生成歌词');
      const made = lines.map((l) => F.makeLine(l));
      if (a.mode === 'append') p.lyrics = F.sorted(p.lyrics.concat(made)); else p.lyrics = made;
      applyLyricMeta(p, 'asr', 'lrc', `本地识别 · ${asset.name}`);
      MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
      applied = true; count = p.lyrics.length;
    }
    return { assetId: asset.id, assetName: asset.name, lines, applied, count };
  });

  /* ==========================================================================
   * 8b) 歌词对齐（模型时间轴 + 内嵌歌词权重融合 + 人声起音/能量对齐 · 批量）
   * ======================================================================== */
  function alignOptsFromArgs(a) {
    const o = {};
    if (a.language != null) o.language = a.language;
    if (a.prompt != null) o.prompt = a.prompt;
    if (a.modelPath != null) o.modelPath = absPath(a.modelPath);
    if (a.exePath != null) o.exePath = absPath(a.exePath);
    if (a.embeddedWeight != null) o.embeddedWeight = Math.max(0, Math.min(1, +a.embeddedWeight));
    if (a.useEmbedded != null) o.useEmbedded = a.useEmbedded !== false;
    if (a.reAsr != null) o.reAsr = a.reAsr !== false;
    if (a.snap != null) o.snap = a.snap !== false;
    if (a.maxLocalGaps != null) o.maxLocalGaps = parseInt(a.maxLocalGaps, 10) || 0;
    if (a.onlineLyrics != null) o.onlineLyrics = a.onlineLyrics;
    if (a.onlineMode != null) o.onlineMode = a.onlineMode;
    if (a.onlineSources != null) o.onlineSources = a.onlineSources;
    if (a.onlineCache != null) o.onlineCache = a.onlineCache !== false;
    if (a.onlineTimeoutMs != null) o.onlineTimeoutMs = +a.onlineTimeoutMs;
    if (a.engine != null) o.engine = String(a.engine).toLowerCase();
    if (a.spwLead != null) o.spwLead = +a.spwLead;
    return o;
  }

  /* ---------------- 在线歌词源（SPW-Lyrics 整合：12 源 + 匹配/质量排序） ---------------- */
  const onlineAvailable = () => !!(window.api && window.api.onlineLyrics && typeof window.api.onlineLyrics.resolve === 'function');
  function onlineQueryFromArgs(a) {
    const q = {};
    for (const k of ['title', 'artists', 'artist', 'album', 'path', 'durationMs', 'isrc', 'ncmMusicId', 'qqMusicId', 'kugouHash', 'externalIds']) if (a[k] != null) q[k] = a[k];
    if (q.path) q.path = absPath(q.path);
    if (a.durationSec != null && q.durationMs == null) q.durationMs = +a.durationSec * 1000;
    return q;
  }
  reg('lyrics.onlineSources', 'lyrics', '列出整合的在线歌词源（SPW-Lyrics 12 个歌词源 + MusicBrainz 元数据源）：调度顺序、可用性、是否默认启用', {}, async () => {
    if (!onlineAvailable()) throw fail('UNAVAILABLE', '当前环境未提供在线歌词接口');
    const r = await window.api.onlineLyrics.sources();
    if (!r || !r.ok) throw fail('ONLINE_ERROR', (r && r.error) || '读取在线歌词源失败');
    return { count: r.sources.length, lyricSourceCount: r.sources.filter((x) => x.hasLyrics).length, sources: r.sources };
  });
  reg('lyrics.onlineSearch', 'lyrics', '手动检索在线歌词候选（不抓正文）：按 SPW-Lyrics 的文本归一化/录音匹配硬门槛打分，返回各源候选与自动选择结果', {
    title: { type: 'string', required: true, desc: '歌名' }, artist: { type: 'string', desc: '歌手（可用 /、& 分隔多个）' }, artists: { type: 'string[]', desc: '歌手数组' },
    album: { type: 'string', desc: '专辑（可选）' }, durationMs: { type: 'number', desc: '时长（毫秒）' }, durationSec: { type: 'number', desc: '时长（秒，可选）' },
    path: { type: 'string', desc: '音频路径（用于从文件名补充歌名/歌手）' }, source: { type: 'string', desc: '仅查指定源（如 amll/qq/kugou/netease/lunabeat/unison/lrclib/soda/kuwo/apple/petitlyrics/lrcshare/musicbrainz）' },
    sources: { type: 'string[]', desc: '要查询的源 id 列表（缺省全部）' }, keyword: { type: 'string', desc: '自定义搜索关键词（缺省按歌名/歌手/专辑生成 5 组）' },
    limit: { type: 'number', desc: '每个源返回候选数（默认 10）' }, includeMetadata: { type: 'boolean', desc: '是否包含 MusicBrainz 元数据源（默认 true）' }
  }, async (a) => {
    if (!onlineAvailable()) throw fail('UNAVAILABLE', '当前环境未提供在线歌词接口');
    const r = await window.api.onlineLyrics.search(onlineQueryFromArgs(a), { source: a.source, sources: a.sources, keyword: a.keyword, limit: a.limit || 10, includeMetadata: a.includeMetadata !== false });
    if (!r || !r.ok) throw fail('ONLINE_ERROR', (r && r.error) || '在线歌词检索失败');
    return r;
  });
  reg('lyrics.onlineFetch', 'lyrics', '抓取指定在线歌词候选的正文并解析（TTML/LRC/YRC/KRC/LRCX/WSY 等），返回统一歌词行、LRC 文本、匹配分与质量档案', {
    candidate: { type: 'object', desc: 'lyrics.onlineSearch 返回的候选对象（含 source/remoteId/context/title/artists）' },
    source: { type: 'string', desc: '候选来源 id（未传 candidate 时必填）' }, remoteId: { type: 'string', desc: '候选在该源的 id（未传 candidate 时必填）' },
    title: { type: 'string', desc: '歌名（用于文本清洗/匹配）' }, artists: { type: 'string[]', desc: '歌手' }, album: { type: 'string' }, durationMs: { type: 'number' },
    context: { type: 'object', desc: '候选抓取上下文（由 onlineSearch 返回）' }, externalIds: { type: 'object' }, metadata: { type: 'object' }
  }, async (a) => {
    if (!onlineAvailable()) throw fail('UNAVAILABLE', '当前环境未提供在线歌词接口');
    const cand = a.candidate ? clone(a.candidate) : { source: need(a, 'source'), remoteId: need(a, 'remoteId'), title: a.title || '', artists: a.artists || [], album: a.album || '', durationMs: a.durationMs || null, context: a.context || {}, externalIds: a.externalIds || {}, metadata: a.metadata || {} };
    const r = await window.api.onlineLyrics.fetch(cand, { title: a.title, artists: a.artists, album: a.album, durationMs: a.durationMs });
    if (!r || !r.ok) throw fail('ONLINE_ERROR', (r && r.error) || '在线歌词抓取失败');
    return r;
  });
  reg('lyrics.onlineResolve', 'lyrics', '在线歌词自动解析：按 SPW-Lyrics 的 12 源调度、5 组关键词检索、录音匹配硬门槛、歌词质量排序，返回最佳匹配歌词（可用于对齐或被其他流程调用）', {
    title: { type: 'string', desc: '歌名（与 path 至少提供一个）' }, artist: { type: 'string', desc: '歌手' }, artists: { type: 'string[]', desc: '歌手数组' }, album: { type: 'string' }, durationMs: { type: 'number' }, durationSec: { type: 'number' },
    path: { type: 'string', desc: '音频路径（文件名可补充歌名/歌手）' }, sources: { type: 'string[]', desc: '启用源 id 列表（缺省全部歌词源）' },
    cache: { type: 'boolean', desc: '是否使用本地解析缓存（默认 true）' }, timeoutMs: { type: 'number', desc: '总超时毫秒（默认 30000）' },
    apply: { type: 'boolean', desc: 'true = 同时载入当前工程歌词轨道（需要已打开工程）' }, mode: { type: 'string', enum: ['replace', 'append'], desc: '写入工程方式（默认 replace）' }
  }, async (a) => {
    if (!onlineAvailable()) throw fail('UNAVAILABLE', '当前环境未提供在线歌词接口');
    const opts = { cache: a.cache !== false };
    if (a.sources != null) opts.sources = a.sources;
    if (a.timeoutMs != null) opts.totalTimeoutMs = +a.timeoutMs;
    const r = await window.api.onlineLyrics.resolve(onlineQueryFromArgs(a), opts);
    if (!r || r.ok === false) throw fail('ONLINE_ERROR', (r && r.error) || '在线歌词解析失败');
    if (a.apply === true && r.found && r.lines && r.lines.length) {
      const p = P();
      MS.app.checkpoint('在线歌词载入');
      const made = r.lines.map((l) => F.makeLine({ start: l.startMs != null ? l.startMs / 1000 : null, end: l.endMs != null ? l.endMs / 1000 : null, text: l.text, trans: l.translation || '', bg: !!l.background, words: (l.words || []).map((w) => ({ text: w.text, t: w.startMs / 1000, d: Math.max(0.01, (w.endMs - w.startMs) / 1000) })) }));
      if (a.mode === 'append') p.lyrics = F.sorted(p.lyrics.concat(made)); else p.lyrics = made;
      applyLyricMeta(p, 'online', 'lrc', `在线歌词 · ${r.sourceName || r.source}`);
      MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
      r.applied = true; r.count = p.lyrics.length;
    } else if (a.apply === true) { r.applied = false; }
    const { lines, lrc, ...summary } = r;
    return { ...summary, lineCount: Array.isArray(lines) ? lines.length : 0, lines: Array.isArray(lines) && lines.length <= 400 ? lines : undefined, lrc: lrc || '' };
  });

  reg('lyrics.spwInfo', 'lyrics', 'SPW 离线 AI 打轴引擎状态：检查内嵌 HubertFA 歌声对齐模型 + HTDemucs 人声分离模型与推理运行时是否就绪', {}, async () => {
    if (!window.api || !window.api.spw || typeof window.api.spw.info !== 'function') throw fail('UNAVAILABLE', '当前运行环境未提供 SPW 离线打轴接口');
    const r = await window.api.spw.info();
    if (!r || r.ok === false && r.error) throw fail('SPW_ERROR', (r && (r.error || r.reason)) || '读取 SPW 打轴引擎状态失败');
    return r;
  });
  reg('stems.separate', 'lyrics', '人声 / 伴奏分离：用 SPW 内置 HTDemucs 模型把歌曲分离为 vocals.wav 与 accompaniment.wav，并在工程中生成「人声」「伴奏」两条独立音轨（混音台分别调节音量 / 静音 / 独奏 / 声像）', {
    assetId: { type: 'string', desc: '素材库音频素材 id（与 path 二选一）' },
    path: { type: 'string', desc: '本地音频路径（不在素材库时自动导入）' },
    apply: { type: 'boolean', desc: '是否把分离结果载入当前工程为独立音轨（默认 true）' },
    force: { type: 'boolean', desc: 'true = 忽略缓存重新分离（默认 false）' }
  }, async (a) => {
    let asset = null;
    if (a.assetId) asset = S.assets.find((x) => x.id === a.assetId) || null;
    if (!asset && a.path) {
      const pth = absPath(a.path);
      if (!(await window.api.exists(pth))) throw fail('NOT_FOUND', '音频文件不存在：' + pth);
      asset = S.assets.find((x) => x.path === pth) || null;
      if (!asset) { await MS.ops.importPaths([pth]); asset = S.assets.find((x) => x.path === pth) || null; }
    }
    if (!asset) throw fail('NOT_FOUND', '找不到音频素材（请传 assetId / path，或先导入歌曲）');
    const r = await MS.stems.splitAsset(asset, { addTracks: a.apply !== false, checkpoint: true, force: !!a.force });
    if (!r || !r.ok) throw fail(r && r.unsupported ? 'UNSUPPORTED' : 'STEMS_FAILED', (r && r.error) || '人声 / 伴奏分离失败');
    return r;
  });

  reg('lyrics.align', 'lyrics', '歌词对齐：用 whisper.cpp 模型识别人声时间轴，以内嵌/在线歌词为文本权威与时间权重融合（残差大时自动降权），再用频谱 onset 吸附起音、人声能量检测行尾；漏句自动局部补识别', {
    assetId: { type: 'string', desc: '素材库里的音频素材 id（与 path 二选一）' },
    path: { type: 'string', desc: '本地音频文件路径（不存在于素材库时会先导入）' },
    language: { type: 'string', desc: 'zh / en / ja / ko / auto（默认设置值）' },
    prompt: { type: 'string', desc: '歌名 / 歌手 / 关键词提示（可选）' },
    modelPath: { type: 'string', desc: '指定 ggml 模型路径（默认设置值 / 内置模型）' },
    embeddedWeight: { type: 'number', desc: '内嵌歌词时间轴权重 0–1（默认 0.45；仅在内嵌时间与音频一致时生效，否则自动归零）' },
    useEmbedded: { type: 'boolean', desc: '是否读取内嵌歌词作为文本权威（默认 true）' },
    reAsr: { type: 'boolean', desc: '是否对漏句间隙做局部二次识别（默认 true）' },
    snap: { type: 'boolean', desc: '是否启用起音吸附 + 人声能量行尾（默认 true）' },
    maxLocalGaps: { type: 'number', desc: '最多局部补识别几个间隙（默认 6）' },
    onlineLyrics: { type: 'boolean', desc: '是否启用在线歌词源检索（默认 true；false 关闭）' },
    onlineMode: { type: 'string', enum: ['auto', 'always', 'fallback', 'off'], desc: '在线歌词使用策略：auto 质量更优才替换（默认）；always 有命中即优先；fallback 仅本地没有可用歌词时；off 关闭' },
    onlineSources: { type: 'string[]', desc: '只启用指定在线歌词源（缺省全部歌词源）' },
    onlineCache: { type: 'boolean', desc: '是否使用在线歌词本地缓存（默认 true）' },
    onlineTimeoutMs: { type: 'number', desc: '在线歌词检索总超时（毫秒，默认 30000）' },
    engine: { type: 'string', enum: ['whisper', 'spw'], desc: '对齐引擎：whisper（默认，whisper.cpp 模型 + 内嵌/在线歌词融合 + 起音吸附）；spw（内嵌 SPW-Lyrics 离线 AI 打轴：HTDemucs 人声分离 + HubertFA 音素对齐，慢但纯文本驱动、无需 whisper）' },
    spwLead: { type: 'number', desc: 'SPW 打轴提前量（秒，默认 0.45）' },
    apply: { type: 'boolean', desc: '是否把对齐结果写入当前工程歌词轨道（默认 true）' },
    mode: { type: 'string', enum: ['replace', 'append'], desc: '写入方式（默认 replace）' }
  }, async (a) => {
    let asset = null;
    if (a.assetId) asset = S.assets.find((x) => x.id === a.assetId);
    else if (a.path) { const pth = absPath(a.path); asset = S.assets.find((x) => x.path === pth); if (!asset) { await MS.ops.importPaths([pth]); asset = S.assets.find((x) => x.path === pth) || S.assets[S.assets.length - 1]; } }
    if (!asset) throw fail('NOT_FOUND', '找不到要处理的音频素材（请传 assetId 或 path）');
    const res = await MS.lyricsAlign.alignAsset(asset, alignOptsFromArgs(a), null);
    let applied = false, count = null;
    if (a.apply !== false) {
      const p = P();
      MS.app.checkpoint('歌词对齐');
      const made = res.lines.map((l) => F.makeLine(l));
      if (a.mode === 'append') p.lyrics = F.sorted(p.lyrics.concat(made)); else p.lyrics = made;
      const originTag = (res.stats && res.stats.spw && res.stats.spw.used) ? ' · SPW离线打轴' : (res.embeddedSource === 'online' ? ` · 在线歌词${res.onlineSource ? ' · ' + res.onlineSource : ''}` : (res.usedEmbedded ? ' · 内嵌文本' : ' · 模型识别'));
      applyLyricMeta(p, 'align', 'lrc', `歌词对齐 · ${asset.name}${originTag}`);
      MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
      applied = true; count = p.lyrics.length;
    }
    return {
      ok: true, assetId: asset.id, assetName: asset.name, path: asset.path || '', duration: res.duration,
      usedEmbedded: res.usedEmbedded, embeddedSource: res.embeddedSource, onlineSource: res.onlineSource, lines: res.lines, via: res.map.map((m) => m.via), stats: res.stats,
      applied, count
    };
  });

  reg('lyrics.alignBatch', 'lyrics', '批量歌词对齐：对多首音频依次执行模型识别 + 内嵌歌词权重融合 + 人声对齐，可同时导出每首的 .lrc 文件', {
    assetIds: { type: 'string[]', desc: '要处理的素材 id 列表（缺省配合 all:true 或 paths）' },
    paths: { type: 'string[]', desc: '本地音频路径列表（不在素材库时自动导入）' },
    all: { type: 'boolean', desc: 'true = 处理素材库中所有带本地路径的音频素材' },
    language: { type: 'string', desc: 'zh / en / ja / ko / auto' },
    prompt: { type: 'string', desc: '歌名 / 歌手 / 关键词提示（可选）' },
    modelPath: { type: 'string', desc: '指定 ggml 模型路径' },
    embeddedWeight: { type: 'number', desc: '内嵌歌词时间轴权重 0–1（默认 0.45）' },
    useEmbedded: { type: 'boolean', desc: '默认 true' },
    reAsr: { type: 'boolean', desc: '默认 true' },
    snap: { type: 'boolean', desc: '默认 true' },
    maxLocalGaps: { type: 'number', desc: '默认 6' },
    onlineLyrics: { type: 'boolean', desc: '是否启用在线歌词源（默认 true）' },
    onlineMode: { type: 'string', enum: ['auto', 'always', 'fallback', 'off'], desc: '在线歌词策略（默认 auto）' },
    onlineSources: { type: 'string[]', desc: '只启用指定在线歌词源（缺省全部）' },
    onlineCache: { type: 'boolean', desc: '默认 true' },
    onlineTimeoutMs: { type: 'number', desc: '默认 30000' },
    engine: { type: 'string', enum: ['whisper', 'spw'], desc: '对齐引擎：whisper（默认）/ spw（内嵌 HubertFA + HTDemucs 离线打轴）' },
    spwLead: { type: 'number', desc: 'SPW 打轴提前量（秒，默认 0.45）' },
    outDir: { type: 'string', desc: '可选：把每首对齐结果导出为 <歌名>.lrc 的目录' },
    includeLines: { type: 'boolean', desc: '返回结果里是否包含每首完整歌词行（默认 true）' }
  }, async (a) => {
    let ids = Array.isArray(a.assetIds) ? a.assetIds.slice() : [];
    if (Array.isArray(a.paths) && a.paths.length) {
      for (const pp of a.paths) {
        const pth = absPath(pp);
        let as = S.assets.find((x) => x.path === pth);
        if (!as) { await MS.ops.importPaths([pth]); as = S.assets.find((x) => x.path === pth) || S.assets[S.assets.length - 1]; }
        if (as) ids.push(as.id);
      }
    }
    if (a.all === true || (!ids.length && !(a.paths && a.paths.length))) {
      // 缺省处理所有带路径的非生成音频素材
      ids = S.assets.filter((x) => x.path && !x.generated).map((x) => x.id);
    }
    if (!ids.length) throw fail('NO_ASSETS', '没有可处理的音频素材（请传 assetIds / paths，或先导入歌曲）');
    const opts = { ...alignOptsFromArgs(a), includeLines: a.includeLines !== false };
    if (a.outDir) opts.outDir = absPath(a.outDir);
    const res = await MS.lyricsAlign.alignBatch(ids, opts, null);
    return res;
  });

  reg('lyrics.autoAlign', 'lyrics', '全自动打轴 + 歌曲信息写回（SPW-Lyrics 工作流）：自动读取内嵌/在线歌词 → SPW 离线 AI 打轴（含逐字时间，无歌词时自动回退 Whisper）→ 自动清理标题中的 (V0)/歌手前缀并填右侧歌曲信息 → 可选写回原文件 → 单曲自动生成独立人声/伴奏音轨', {
    assetId: { type: 'string', desc: '单曲素材 id（与 path / assetIds / paths / all 多选一）' },
    path: { type: 'string', desc: '单曲本地音频路径（不在素材库时自动导入）' },
    assetIds: { type: 'string[]', desc: '批量素材 id 列表' },
    paths: { type: 'string[]', desc: '批量本地音频路径列表' },
    all: { type: 'boolean', desc: 'true = 处理素材库中所有带本地路径的音频素材' },
    writeBack: { type: 'boolean', desc: 'true = 把对齐后的歌词与歌曲属性写回原音频文件（仅用对齐结果歌词；原标签保留，缺失属性/封面在线补全；事务式写入失败不改原文件）' },
    onlineMeta: { type: 'boolean', desc: '写回时在线补全缺失的标题/歌手/专辑/年份/封面（默认 true）' },
    onlineLyrics: { type: 'boolean', desc: '是否启用在线歌词源（默认 true）' },
    onlineMode: { type: 'string', enum: ['auto', 'always', 'fallback', 'off'], desc: '在线歌词策略（默认 auto）' },
    engine: { type: 'string', enum: ['spw', 'whisper'], desc: '首选引擎（默认 spw；无歌词/SPW 不可用时自动回退 whisper）' },
    spwLead: { type: 'number', desc: 'SPW 行首提前量（秒，默认 0.45）' },
    sylt: { type: 'boolean', desc: 'MP3 写回时同时写 SYLT 逐行同步歌词（默认 true）' }, ttml: { type: 'boolean', desc: 'M4A/MP4 写回 TTML（默认 false）' }, txxx: { type: 'boolean', desc: 'MP3 写回 TXXX:LYRICS（默认 true）' },
    apply: { type: 'boolean', desc: '单曲时是否把结果载入当前工程歌词轨（默认 true）' }, mode: { type: 'string', enum: ['replace', 'append'], desc: '单曲载入方式（默认 replace）' },
    separateStems: { type: 'boolean', desc: 'SPW 打轴时同时导出 HTDemucs 人声/伴奏并在单曲应用时生成独立音轨（默认 true）' },
    includeLines: { type: 'boolean', desc: '返回结果是否包含歌词行（默认 true）' }
  }, async (a) => {
    const ids = [];
    if (a.assetId) ids.push(a.assetId);
    if (Array.isArray(a.assetIds)) for (const id of a.assetIds) if (id && !ids.includes(id)) ids.push(id);
    const pathList = [];
    if (a.path) pathList.push(absPath(a.path));
    if (Array.isArray(a.paths)) for (const pp of a.paths) if (pp) pathList.push(absPath(pp));
    for (const pth of pathList) {
      if (!(await window.api.exists(pth))) throw fail('NOT_FOUND', '音频文件不存在：' + pth);
      let as = S.assets.find((x) => x.path === pth);
      if (!as) { await MS.ops.importPaths([pth]); as = S.assets.find((x) => x.path === pth) || S.assets[S.assets.length - 1]; }
      if (as && !ids.includes(as.id)) ids.push(as.id);
    }
    if (!ids.length && a.all === true) S.assets.filter((x) => x.path && !x.generated).forEach((x) => ids.push(x.id));
    const assets = ids.map((id) => S.assets.find((x) => x.id === id)).filter(Boolean);
    if (!assets.length) throw fail('NO_ASSETS', '没有可处理的音频素材（请传 assetId / path / assetIds / paths / all:true，或先导入歌曲）');
    const enginePref = String(a.engine || 'spw').toLowerCase() === 'whisper' ? 'whisper' : 'spw';
    const separateStems = a.separateStems !== false;
    const baseOpts = {
      ...alignOptsFromArgs(a),
      engine: enginePref, useEmbedded: a.useEmbedded !== false, reAsr: a.reAsr !== false, snap: a.snap !== false, maxLocalGaps: 6,
      onlineLyrics: a.onlineLyrics !== false, onlineMode: a.onlineMode || 'auto', onlineCache: a.onlineCache !== false, onlineTimeoutMs: a.onlineTimeoutMs || 25000,
      saveStems: separateStems
    };
    const includeLines = a.includeLines !== false;
    const results = [];
    for (let idx = 0; idx < assets.length; idx++) {
      const asset = assets[idx];
      const batch = { index: idx, total: assets.length, assetId: asset.id, assetName: asset.name };
      const prog = (stage, percent, message) => { if (MS.bus) MS.bus.emit('align:progress', { batch, stage, percent, message }); };
      prog('batch-start', 0, `[${idx + 1}/${assets.length}] ${asset.name}`);
      try {
        let usedEngine = enginePref;
        let r;
        try {
          r = await MS.lyricsAlign.alignAsset(asset, { ...baseOpts, engine: usedEngine }, null);
        } catch (err) {
          const code = err && err.code;
          if (usedEngine === 'spw' && ['NO_LYRICS', 'SPW_UNAVAILABLE', 'SPW_FAILED', 'SPW_EMPTY'].includes(code)) {
            usedEngine = 'whisper';
            r = await MS.lyricsAlign.alignAsset(asset, { ...baseOpts, engine: 'whisper' }, null);
          } else throw err;
        }
        const item = {
          assetId: asset.id, assetName: asset.name, path: asset.path || '', ok: true, engine: usedEngine,
          count: r.lines.length, duration: r.duration, stats: r.stats, usedEmbedded: r.usedEmbedded,
          embeddedSource: r.embeddedSource || '', onlineSource: r.onlineSource || '',
          via: Array.isArray(r.map) ? r.map.map((m) => m.via) : [],
          stems: r.stems || null, meta: r.meta || null
        };
        if (includeLines) item.lines = r.lines;
        let wb = null;
        if (a.writeBack === true && asset.path) {
          wb = await MS.exporter.writeResultBack(asset.path, r.lines, { sylt: a.sylt !== false, ttml: !!a.ttml, txxx: a.txxx !== false, onlineMeta: a.onlineMeta !== false, duration: r.duration || asset.duration || 0 });
        }
        item.writeBack = wb;
        results.push(item);
      } catch (e) {
        results.push({ assetId: asset.id, assetName: asset.name, path: asset.path || '', ok: false, code: (e && e.code) || 'ALIGN_FAILED', error: String((e && e.message) || e), writeBack: null });
      }
      prog('batch-item-done', 100, `[${idx + 1}/${assets.length}] ${asset.name} 完成`);
    }
    let applied = false, metaApplied = null, stemsResult = null;
    if (assets.length === 1 && results[0] && results[0].ok) {
      const r0 = results[0];
      const asset0 = assets[0];
      if (MS.meta) { try { metaApplied = MS.meta.applyAlignMeta(r0, asset0, { reveal: true }); } catch {} }
      if (a.apply !== false) {
        const p = P();
        MS.app.checkpoint('全自动打轴');
        const made = r0.lines.map((l) => F.makeLine(l));
        if (a.mode === 'append') p.lyrics = F.sorted(p.lyrics.concat(made)); else p.lyrics = made;
        const originTag = r0.engine === 'spw' ? ' · SPW全自动打轴' : ' · 全自动打轴(Whisper)';
        applyLyricMeta(p, 'align', 'lrc', `全自动打轴 · ${r0.assetName}${originTag}${r0.embeddedSource === 'online' ? ' · 在线歌词' : ''}`);
        MS.app.clearSelection(); MS.app.touch(); MS.lyricEditor.render(); MS.app.openBottom('lyrics');
        applied = true;
      }
      if (separateStems && r0.stems) {
        if (MS.stems) {
          try { stemsResult = await MS.stems.attachStems(asset0, r0.stems, { checkpoint: false }); } catch (e) { stemsResult = { ok: false, error: String((e && e.message) || e) }; }
        }
        if (!stemsResult) stemsResult = { ok: true, attached: false, ...r0.stems };
      }
      if (r0.writeBack && r0.writeBack.ok) {
        try { MS.meta && MS.meta.applyToProject(MS.meta.fromSource({ ok: true, tags: r0.writeBack.tags || {} }, asset0.path), { onlyEmpty: true, reveal: false }); } catch {}
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return {
      ok: true, total: assets.length, succeeded, failed: results.length - succeeded,
      applied, count: applied ? P().lyrics.length : null, metaApplied, stems: stemsResult,
      results, ...(assets.length === 1 && includeLines && results[0] && results[0].lines ? { lines: results[0].lines, assetId: results[0].assetId, assetName: results[0].assetName, path: results[0].path || '', duration: results[0].duration, stats: results[0].stats, usedEmbedded: results[0].usedEmbedded, embeddedSource: results[0].embeddedSource, onlineSource: results[0].onlineSource, engine: results[0].engine, writeBack: results[0].writeBack, meta: P().meta } : {})
    };
  });



  /* ==========================================================================
   * 9) 导出（混缩 / 分轨 / 选区）
   * ======================================================================== */
  reg('export.mixdown', 'export', '混缩导出成品音频（wav / mp3 / flac / m4a / ogg / opus；可内嵌歌词与封面）', {
    outPath: { type: 'string', required: true, desc: '输出文件绝对路径（扩展名需与 format 匹配）' },
    format: { type: 'string', desc: 'wav / mp3 / flac / m4a / ogg / opus（默认按扩展名或 mp3）' },
    bitrate: { type: 'string', desc: 'mp3 等有损格式码率，默认 320k' }, sampleRate: { type: 'number', desc: '默认 44100' },
    from: { type: 'number', desc: '导出起点（秒，可选）' }, to: { type: 'number', desc: '导出终点（秒，可选）' },
    onlyTrackIds: { type: 'string[]', desc: '仅混缩这些音轨（可选）' },
    embedLyrics: { type: 'boolean', desc: '是否写入内嵌歌词与标签（默认 true）' }, embedCover: { type: 'boolean', desc: '是否写入封面（默认 true）' },
    lyricMode: { type: 'string', enum: ['lrc', 'lrc+sylt', 'ttml'], desc: '内嵌歌词模式（默认 lrc）' }
  }, async (a) => {
    const outPath = absPath(need(a, 'outPath')); P();
    let format = (a.format || en(outPath).replace('.', '') || 'mp3').toLowerCase();
    if (format === 'm4a' || format === 'mp4') format = 'm4a';
    const extra = {
      format, bitrate: a.bitrate || (format === 'mp3' ? '320k' : undefined), sampleRate: a.sampleRate || 44100,
      embedLyrics: a.embedLyrics !== false, embedCover: a.embedCover !== false, lyricMode: a.lyricMode || (S.settings.export && S.settings.export.lyricMode) || 'lrc',
      range: (a.from != null || a.to != null) ? { from: a.from != null ? +a.from : 0, to: a.to != null ? +a.to : undefined } : undefined
    };
    if (Array.isArray(a.onlyTrackIds) && a.onlyTrackIds.length) { extra.from = extra.from != null ? extra.from : 0; extra.range = extra.range || {}; extra.range.source = 'clips'; extra.range.trackIds = a.onlyTrackIds; }
    const res = await MS.exporter.exportMixTo(outPath, extra);
    if (!res || !res.ok) throw fail('EXPORT_FAILED', (res && res.error) || '导出失败');
    return res;
  });

  reg('export.stems', 'export', '分轨导出：每条音轨单独导出为一个文件', { dir: { type: 'string', required: true, desc: '输出目录' }, format: { type: 'string', desc: 'wav / mp3 / flac…（默认 wav）' } }, async (a) => {
    const dir = absPath(need(a, 'dir')); P();
    await window.api.mkdir(dir);
    const res = await MS.exporter.exportStems(dir, { format: (a.format || 'wav').toLowerCase() });
    if (!res || !res.ok) throw fail('EXPORT_FAILED', (res && res.error) || '分轨导出失败');
    return res;
  });

  reg('export.selection', 'export', '把时间选区（或循环区间）导出为音频文件', { outPath: { type: 'string', required: true }, from: { type: 'number', desc: '起点（秒，缺省用循环选区或选中片段）' }, to: { type: 'number', desc: '终点（秒）' }, format: { type: 'string' }, embedLyrics: { type: 'boolean', desc: '默认 false' } }, async (a) => {
    const outPath = absPath(need(a, 'outPath')); const p = P();
    let from = a.from, to = a.to;
    if (from == null || to == null) {
      if (p.loop && p.loop.end > p.loop.start) { from = from != null ? from : p.loop.start; to = to != null ? to : p.loop.end; }
      else { const rg = MS.ops.selectionRange(); if (rg) { from = from != null ? from : rg.from; to = to != null ? to : rg.to; } }
    }
    if (from == null || to == null) throw fail('NO_RANGE', '没有可导出的选区：请传 from/to，或先设置循环选区 / 选中片段');
    const format = (a.format || en(outPath).replace('.', '') || 'wav').toLowerCase();
    const res = await MS.exporter.exportMixTo(outPath, { format, bitrate: a.bitrate || '320k', sampleRate: a.sampleRate || 44100, from: +from, to: +to, embedLyrics: !!a.embedLyrics, embedCover: !!a.embedCover });
    if (!res || !res.ok) throw fail('EXPORT_FAILED', (res && res.error) || '导出失败');
    return { ...res, from: +from, to: +to };
  });

  /* ==========================================================================
   * 10) 标签 / 标记点 / 视图 / 设置
   * ======================================================================== */
  reg('tags.read', 'tags', '读取音频文件的全部标签与内嵌歌词（多容器）', { path: { type: 'string', required: true } }, async (a) => {
    const r = await window.api.tags.read(absPath(need(a, 'path')));
    if (!r || !r.ok) throw fail('READ_FAILED', (r && r.error) || '读取失败');
    return { format: r.format || '', tags: r.tags || {}, hasLyrics: !!r.hasLyrics, lyricCount: r.lyricCount || 0, writable: r.writable !== false, lyrics: (r.lyrics || []).map((x) => ({ id: x.id, field: x.field, format: x.format, label: x.label, synced: !!x.synced, wordLevel: !!x.wordLevel, chars: (x.text || '').length, preview: String(x.text || '').slice(0, 160) })) };
  });

  reg('marker.list', 'marker', '列出时间轴标记点', {}, async () => ({ markers: clone(P().markers || []) }));
  reg('marker.add', 'marker', '在指定时间添加标记点', { time: { type: 'number', desc: '时间（秒，缺省用播放头）' }, name: { type: 'string', desc: '标记名称（默认“标记 N”）' } }, async (a) => {
    const p = P(); const t = Math.max(0, a.time != null ? +a.time : (A.playing ? A.time() : S.view.playhead));
    MS.app.checkpoint('添加标记');
    const mk = { id: U.uid('mk'), name: (a.name && String(a.name).trim()) || `标记 ${p.markers.length + 1}`, time: U.round(t, 3), color: '#ff9f0a' };
    p.markers.push(mk); p.markers.sort((x, y) => x.time - y.time);
    MS.app.touch(); MS.sidebar && MS.sidebar.render && MS.sidebar.render();
    return { marker: clone(mk), markers: clone(p.markers) };
  });
  reg('marker.update', 'marker', '修改标记点（名称 / 时间 / 颜色）', { id: { type: 'string', required: true }, name: { type: 'string' }, time: { type: 'number' }, color: { type: 'string' } }, async (a) => {
    const p = P(); const mk = p.markers.find((m) => m.id === need(a, 'id'));
    if (!mk) throw fail('NOT_FOUND', '找不到标记：' + a.id);
    MS.app.checkpoint('修改标记');
    if (a.name !== undefined) mk.name = String(a.name);
    if (a.time !== undefined) mk.time = Math.max(0, +a.time || 0);
    if (a.color !== undefined) mk.color = String(a.color);
    p.markers.sort((x, y) => x.time - y.time);
    MS.app.touch(); MS.sidebar && MS.sidebar.render && MS.sidebar.render();
    return { marker: clone(mk) };
  });
  reg('marker.remove', 'marker', '删除标记点', { id: { type: 'string', required: true } }, async (a) => {
    const p = P(); const id = need(a, 'id');
    if (!p.markers.some((m) => m.id === id)) throw fail('NOT_FOUND', '找不到标记：' + id);
    MS.app.checkpoint('删除标记'); p.markers = p.markers.filter((m) => m.id !== id);
    MS.app.touch(); MS.sidebar && MS.sidebar.render && MS.sidebar.render();
    return { markers: clone(p.markers) };
  });

  reg('ui.openBottom', 'ui', '切换底部面板（lyrics 歌词 / piano 钢琴卷帘 / mixer 混音台）', { tab: { type: 'string', required: true, enum: ['lyrics', 'piano', 'mixer'] } }, async (a) => {
    const tab = ['lyrics', 'piano', 'mixer'].includes(a.tab) ? a.tab : 'lyrics';
    MS.app.openBottom(tab);
    return { bottomTab: tab, bottomOpen: !!S.ui.bottomOpen };
  });
  reg('ui.theme', 'ui', '切换深浅色主题（dark / light / auto）', { theme: { type: 'string', required: true, enum: ['dark', 'light', 'auto'] } }, async (a) => {
    MS.app.setTheme(a.theme === 'light' ? 'light' : a.theme === 'auto' ? 'auto' : 'dark');
    return { theme: S.settings.theme, resolved: MS.app.effectiveTheme ? MS.app.effectiveTheme() : S.ui.theme };
  });
  reg('ui.waveformView', 'ui', '切换时间轴波形 / 频谱视图', { view: { type: 'string', required: true, enum: ['wave', 'spectrum'] } }, async (a) => {
    MS.app.setWaveformView(a.view === 'spectrum' ? 'spectrum' : 'wave');
    return { waveformView: S.view.waveformView };
  });
  reg('ui.stage', 'ui', '打开 / 关闭 / 切换歌词舞台（Apple Music 风格全屏歌词）', { action: { type: 'string', enum: ['open', 'close', 'toggle'], desc: '默认 toggle' } }, async (a) => {
    const act = a.action || 'toggle';
    if (act === 'open') MS.stage.open(); else if (act === 'close') MS.stage.close(); else MS.stage.toggle();
    return { stageOpen: !!S.ui.stageOpen };
  });

  reg('settings.get', 'settings', '读取应用设置（主题、吸附、节拍器、ASR、导出等）', {}, async () => clone(S.settings));
  reg('settings.set', 'settings', '修改应用设置（浅合并；对象类型如 asr / export 会逐键合并）', { patch: { type: 'object', required: true, desc: '要修改的设置项，例如 {"theme":"light","metronome":true}' } }, async (a) => {
    const patch = a.patch && typeof a.patch === 'object' ? a.patch : null;
    if (!patch) throw fail('INVALID_ARGS', '缺少参数：patch');
    const st = S.settings;
    for (const k of Object.keys(patch)) {
      if (!(k in st)) continue;
      if (typeof st[k] === 'object' && st[k] !== null && !Array.isArray(st[k]) && typeof patch[k] === 'object' && patch[k] !== null) Object.assign(st[k], patch[k]);
      else st[k] = patch[k];
    }
    S.saveSettings();
    if (st.theme) MS.app.applyTheme();
    S.view.snap = !!st.snapEnabled; S.view.snapUnit = st.snapUnit || 'beat'; S.view.snapDiv = st.snapDiv || 4;
    S.view.waveformView = st.waveformView === 'spectrum' ? 'spectrum' : 'wave';
    MS.app.syncSnapUI && MS.app.syncSnapUI(); MS.app.syncMetroUI && MS.app.syncMetroUI();
    MS.app.setWaveformView && MS.timeline.applyViewButtons && MS.timeline.applyViewButtons();
    MS.timeline.draw && MS.timeline.draw();
    return clone(S.settings);
  });

  /* ==========================================================================
   * 对外：MS.api
   * ======================================================================== */
  const API = {
    version: '1.0',
    register: reg,
    list() {
      return Array.from(commands.values()).map((c) => ({ name: c.name, group: c.group, description: c.description, args: c.args }));
    },
    describe(name) { const c = commands.get(name); return c ? { name: c.name, group: c.group, description: c.description, args: c.args } : null; },
    async execute(command, args = {}) {
      const t0 = Date.now();
      try {
        const cmd = commands.get(String(command || ''));
        if (!cmd) throw fail('UNKNOWN_COMMAND', `未知命令：${command}（可用 GET /api/commands 查看全部命令）`);
        if (!S.project && !/^(app\.|settings\.get|settings\.set|ui\.theme|project\.open|project\.new|lyrics\.online|lyrics\.spwInfo)/.test(cmd.name)) throw fail('NO_PROJECT', '当前没有打开的工程，请先 project.new 或 project.open');
        const missing = Object.keys(cmd.args || {}).filter((k) => cmd.args[k] && cmd.args[k].required && (args[k] === undefined || args[k] === null || args[k] === ''));
        if (missing.length) throw fail('INVALID_ARGS', '缺少必填参数：' + missing.join(', '));
        const result = await cmd.run(args && typeof args === 'object' ? args : {}, {});
        return { ok: true, command: cmd.name, result: result === undefined ? null : result, durationMs: Date.now() - t0 };
      } catch (e) {
        return { ok: false, command: String(command || ''), error: { code: (e && e.code) || 'COMMAND_FAILED', message: (e && e.message) || String(e) }, durationMs: Date.now() - t0 };
      }
    }
  };

  MS.api = API;
  window.__msApiExec = (command, args) => API.execute(command, args);
  window.__msApiList = () => API.list();

  // 供界面内「应用接口」面板 / 命令面板使用：按组展示
  MS.api.groups = () => {
    const g = {};
    for (const c of API.list()) { (g[c.group] = g[c.group] || []).push(c); }
    return g;
  };
})();