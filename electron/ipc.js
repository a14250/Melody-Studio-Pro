'use strict';
/**
 * Melody Studio Pro — 主进程 IPC 服务集合
 * 文件系统 / 媒体标签（多格式内嵌歌词） / 歌词解码（KRC·QRC） / whisper.cpp 语音识别 / 工程打包 / ffmpeg 导出
 */
const { app, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const tags = require('./media-tags');
const codec = require('./lyric-codec');
const { zipDir } = require('./zip');
const { OnlineLyricsResolver } = require('./online-lyrics');
const crypto = require('crypto');

const AUDIO_EXT = ['wav', 'mp3', 'flac', 'ogg', 'oga', 'm4a', 'aac', 'aiff', 'aif', 'opus', 'ape', 'wv', 'webm'];
const FILTERS = {
  audio: [
    { name: '音频文件', extensions: AUDIO_EXT },
    { name: '所有文件', extensions: ['*'] }
  ],
  midi: [{ name: 'MIDI 文件', extensions: ['mid', 'midi'] }],
  lyrics: [
    { name: '歌词 / 字幕文件', extensions: ['lrc', 'srt', 'vtt', 'ttml', 'xml', 'yrc', 'qrc', 'krc', 'lys', 'lyl', 'txt', 'ass'] },
    { name: '所有文件', extensions: ['*'] }
  ],
  image: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
  project: [{ name: 'Melody Studio Pro 工程', extensions: ['mep', 'json'] }],
  model: [{ name: 'Whisper 模型', extensions: ['bin', 'gguf'] }],
  any: [{ name: '所有文件', extensions: ['*'] }]
};

let getWin = () => null;
const spwActive = new Map(); // jobId -> ChildProcess（SPW 离线打轴）
let spwInfoCache = null;


function ensureDirSync(p) {
  fs.mkdirSync(p, { recursive: true });
}

async function exists(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}

/* 在线歌词解析器（SPW-Lyrics 整合）：每个进程单例，缓存落盘到 userData/online-lyrics-cache */
let onlineLyricsResolver = null;
function getOnlineLyricsResolver() {
  if (!onlineLyricsResolver) {
    onlineLyricsResolver = new OnlineLyricsResolver({ cacheDir: path.join(app.getPath('userData'), 'online-lyrics-cache') });
  }
  return onlineLyricsResolver;
}

/* ============================ 注册 ============================ */
function register(getWindow) {
  getWin = getWindow;

  /* ---------------- 对话框 ---------------- */
  ipcMain.handle('dialog:open', async (_e, { kind, multi }) => {
    const r = await dialog.showOpenDialog(getWin(), {
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: FILTERS[kind] || FILTERS.any
    });
    return r.canceled ? [] : r.filePaths;
  });

  ipcMain.handle('dialog:save', async (_e, opts) => {
    const r = await dialog.showSaveDialog(getWin(), {
      title: opts.title || '保存',
      defaultPath: opts.defaultPath || '',
      filters: opts.filters || FILTERS.any
    });
    return r.canceled ? '' : r.filePath;
  });

  ipcMain.handle('dialog:dir', async (_e, { defaultPath }) => {
    const r = await dialog.showOpenDialog(getWin(), {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: defaultPath || undefined
    });
    return r.canceled ? '' : r.filePaths[0];
  });

  /* ---------------- 窗口控制（无边框自绘标题栏） ---------------- */
  ipcMain.handle('win:minimize', () => { const w = getWin(); if (w) w.minimize(); });
  ipcMain.handle('win:toggleMaximize', () => {
    const w = getWin(); if (!w) return false;
    if (w.isMaximized()) w.unmaximize(); else w.maximize();
    return w.isMaximized();
  });
  ipcMain.handle('win:close', () => { const w = getWin(); if (w) w.close(); });
  ipcMain.handle('win:isMaximized', () => { const w = getWin(); return w ? w.isMaximized() : false; });
  ipcMain.handle('win:setFullScreen', (_e, flag) => { const w = getWin(); if (w) w.setFullScreen(!!flag); return w ? w.isFullScreen() : false; });

  /* ---------------- 文件系统 ---------------- */
  ipcMain.handle('fs:read', async (_e, p) => {
    const buf = await fsp.readFile(p);
    return new Uint8Array(buf); // 结构化克隆后渲染进程拿到 Uint8Array
  });

  ipcMain.handle('fs:readText', async (_e, p) => fsp.readFile(p, 'utf8'));

  ipcMain.handle('fs:write', async (_e, { path: p, data }) => {
    ensureDirSync(path.dirname(p));
    await fsp.writeFile(p, Buffer.from(data));
    return { ok: true, path: p };
  });

  ipcMain.handle('fs:writeText', async (_e, { path: p, text }) => {
    ensureDirSync(path.dirname(p));
    await fsp.writeFile(p, text, 'utf8');
    return { ok: true, path: p };
  });

  ipcMain.handle('fs:exists', async (_e, p) => exists(p));

  ipcMain.handle('fs:stat', async (_e, p) => {
    try { const st = await fsp.stat(p); return { exists: true, size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() }; }
    catch { return { exists: false }; }
  });

  ipcMain.handle('fs:copy', async (_e, { src, dest }) => {
    ensureDirSync(path.dirname(dest));
    await fsp.copyFile(src, dest);
    return { ok: true, path: dest };
  });

  ipcMain.handle('fs:mkdir', async (_e, p) => { ensureDirSync(p); return { ok: true }; });

  ipcMain.handle('fs:listDir', async (_e, p) => {
    try {
      const entries = await fsp.readdir(p, { withFileTypes: true });
      return entries.map((e) => ({ name: e.name, path: path.join(p, e.name), isDir: e.isDirectory() }));
    } catch { return []; }
  });

  ipcMain.handle('fs:delete', async (_e, p) => {
    try { await fsp.rm(p, { recursive: true, force: true }); return { ok: true }; }
    catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('fs:showItem', (_e, p) => { shell.showItemInFolder(p); });
  ipcMain.handle('fs:openPath', async (_e, p) => shell.openPath(p));

  /* ---------------- 媒体标签（多格式内嵌歌词） ---------------- */
  ipcMain.handle('tags:read', async (_e, p) => {
    try { return await tags.readTags(p); }
    catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('tags:write', async (_e, { src, dest, meta }) => {
    try { return await tags.writeTags(src, dest, meta); }
    catch (e) { return { ok: false, error: e.message }; }
  });

  /* ---------------- 歌词文件解码（KRC / QRC / 编码探测） ---------------- */
  ipcMain.handle('lyric:decode', async (_e, { bytes, path: p }) => {
    try {
      let buf;
      if (bytes) buf = Buffer.from(bytes.buffer ? new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength) : bytes);
      else if (p) buf = await fsp.readFile(p);
      else return { ok: false, error: '没有可解码的内容' };
      const r = codec.decodeLyricBytes(buf);
      return { ok: true, ...r };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ---------------- 语音识别（whisper.cpp 本地离线） ---------------- */
  const modelsDir = () => {
    const d = path.join(app.getPath('userData'), 'models');
    ensureDirSync(d);
    return d;
  };

  ipcMain.handle('asr:models', async () => {
    const dir = modelsDir();
    const list = [];
    // 安装包内置模型（随 resources/whisper/models 打包，只读、不可删除）
    for (const b of listBuiltinModels()) {
      list.push({ name: b.name, path: b.path, size: b.size, mtime: 0, builtin: true, label: b.label });
    }
    try {
      for (const f of await fsp.readdir(dir)) {
        if (!/\.(bin|gguf)$/i.test(f)) continue;
        const st = await fsp.stat(path.join(dir, f));
        list.push({ name: f, path: path.join(dir, f), size: st.size, mtime: st.mtimeMs, builtin: false });
      }
    } catch {}
    // 内置排在前，其余按体积从小到大
    list.sort((a, b) => (a.builtin === b.builtin ? a.size - b.size : (a.builtin ? -1 : 1)));
    return { dir, builtinDir: builtinModelsDir(), list };
  });

  // 内置引擎信息：ffmpeg / whisper-cli / 内置模型 是否就绪
  ipcMain.handle('asr:info', async () => {
    const w = resolveWhisper({});
    const wOk = !!w && (path.isAbsolute(w) ? fs.existsSync(w) : false);
    const builtinModels = listBuiltinModels();
    const ff = await findFfmpeg();
    return {
      ok: true,
      whisper: { path: wOk ? w : '', name: path.basename(w || 'whisper-cli'), builtin: wOk && w.startsWith(process.resourcesPath || '\u0000') },
      ffmpeg: { path: ff || '', builtin: !!(ff && (process.resourcesPath && ff.startsWith(process.resourcesPath))) },
      models: builtinModels.map((m) => ({ name: m.name, path: m.path, size: m.size, label: m.label })),
      builtinModel: builtinModels.length ? builtinModels[0].path : ''
    };
  });

  ipcMain.handle('asr:import', async (_e, { src }) => {
    const dest = path.join(modelsDir(), path.basename(src));
    if (path.resolve(src) !== path.resolve(dest)) await fsp.copyFile(src, dest);
    return { ok: true, path: dest, name: path.basename(dest) };
  });

  ipcMain.handle('asr:remove', async (_e, { name }) => {
    try { await fsp.unlink(path.join(modelsDir(), path.basename(name))); return { ok: true }; }
    catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('asr:download', async (e, { url, name }) => {
    const dest = path.join(modelsDir(), path.basename(name));
    const tmp = dest + '.part';
    try {
      await downloadFile(url, tmp, (progress) => e.sender.send('asr:download', { name, ...progress }));
      await fsp.rename(tmp, dest);
      const st = await fsp.stat(dest);
      e.sender.send('asr:download', { name, percent: 100, done: true, size: st.size });
      return { ok: true, path: dest };
    } catch (err) {
      try { await fsp.unlink(tmp); } catch {}
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('asr:run', async (e, opts) => {
    try { return await runWhisper(opts, (p) => e.sender.send('asr:progress', p)); }
    catch (err) { return { ok: false, error: err.message }; }
  });

  /* ---------------- 在线歌词源（SPW-Lyrics 整合） ---------------- */
  ipcMain.handle('online:sources', async () => {
    try { return { ok: true, sources: getOnlineLyricsResolver().sources() }; }
    catch (err) { return { ok: false, error: err.message, sources: [] }; }
  });
  ipcMain.handle('online:resolve', async (_e, payload) => {
    try {
      const p = payload || {};
      return await getOnlineLyricsResolver().resolve(p.query || p, p.options || {});
    } catch (err) { return { ok: false, found: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('online:search', async (_e, payload) => {
    try {
      const p = payload || {};
      return await getOnlineLyricsResolver().search(p.query || p, p.options || {});
    } catch (err) { return { ok: false, error: err.message || String(err), results: [] }; }
  });
  ipcMain.handle('online:fetch', async (_e, payload) => {
    try {
      const p = payload || {};
      return await getOnlineLyricsResolver().fetch(p.candidate || p, p.options || {});
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  // 在线封面下载（SPW-Lyrics 风格歌曲信息写入）：限制大小与图片类型后转为 data URL 供标签写入
  ipcMain.handle('online:cover', async (_e, payload) => {
    try {
      const url = String((payload && payload.url) || '');
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: '无效的封面地址' };
      const { getBuf } = require('./lyrics-providers');
      const buf = await getBuf(url, { Referer: new URL(url).origin + '/' }, { timeoutMs: 9000 });
      if (!buf || !buf.length) return { ok: false, error: '封面为空' };
      if (buf.length > 8 * 1024 * 1024) return { ok: false, error: '封面过大' };
      let mime = '';
      if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) mime = 'image/png';
      else if (buf[0] === 0xff && buf[1] === 0xd8) mime = 'image/jpeg';
      else if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') mime = 'image/webp';
      else if (buf.slice(0, 4).toString('latin1') === 'GIF8') mime = 'image/gif';
      else return { ok: false, error: '返回内容不是图片' };
      return { ok: true, mime, bytes: buf.length, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* ---------------- SPW-Lyrics 离线 AI 打轴（内嵌 HubertFA + HTDemucs） ---------------- */
  function spwDir() {
    const cands = [];
    if (process.resourcesPath) cands.push(path.join(process.resourcesPath, 'spw'));
    cands.push(path.join(__dirname, '..', 'resources', 'spw'));
    for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch {} }
    return cands[0];
  }
  function spwLaunch() {
    const root = spwDir();
    const winExe = path.join(root, 'msp-spw-align.exe');
    if (process.platform === 'win32' && fs.existsSync(winExe)) {
      return { cmd: winExe, prefix: [], root, mode: 'exe' };
    }
    const pyScript = path.join(root, 'msp_spw_cli.py');
    if (fs.existsSync(pyScript)) {
      const py = process.platform === 'win32' ? 'python' : 'python3';
      return { cmd: py, prefix: [pyScript], root, mode: 'python' };
    }
    return { cmd: '', prefix: [], root, mode: 'none' };
  }
  function spwFileStatus() {
    const root = spwDir();
    const f = (rel) => { const p = path.join(root, rel); try { const st = fs.statSync(p); return { path: p, exists: true, size: st.size }; } catch { return { path: p, exists: false, size: 0 }; } };
    const launch = spwLaunch();
    const modelsDir = path.join(root, 'models');
    const demucs = f('models/htdemucs_embedded.onnx');
    const hfa = f('models/1218_hfa_model_new_dict/model.onnx');
    const vocab = f('models/1218_hfa_model_new_dict/vocab.json');
    const syl = f('syllables/zh-cn.txt');
    const exeOk = launch.mode === 'exe' ? fs.existsSync(launch.cmd) : (launch.mode === 'python' && fs.existsSync(launch.prefix[0]));
    const ready = !!(exeOk && demucs.exists && hfa.exists && vocab.exists && syl.exists);
    let reason = '';
    if (!exeOk) reason = '缺少打轴推理程序 msp-spw-align.exe';
    else if (!demucs.exists) reason = '缺少人声分离模型 htdemucs_embedded.onnx';
    else if (!hfa.exists) reason = '缺少歌声对齐模型 1218_hfa_model_new_dict/model.onnx';
    else if (!vocab.exists) reason = '缺少 HubertFA 词典 vocab.json';
    else if (!syl.exists) reason = '缺少中文读音表 syllables/zh-cn.txt';
    return {
      ok: ready, available: ready, reason, mode: launch.mode, root, modelsDir,
      engine: 'spw-lyrics-hubertfa-htdemucs', engineName: 'SPW-Lyrics 离线 AI 打轴',
      models: {
        demucs: { name: 'HTDemucs 人声分离', file: 'htdemucs_embedded.onnx', size: demucs.size, exists: demucs.exists },
        hubertfa: { name: 'HubertFA 歌声对齐 + 词典', file: '1218_hfa_model_new_dict/model.onnx', size: hfa.size, exists: hfa.exists, vocab: vocab.exists }
      },
      totalModelMB: Math.round((demucs.size + hfa.size) / 1048576 * 10) / 10,
      syllables: syl.exists, exe: launch.cmd
    };
  }
  ipcMain.handle('spw:info', async () => {
    try {
      const st = spwFileStatus();
      if (!st.ok) return st;
      // 真正运行一次 --info，确认 onnxruntime / numpy / 词典在运行时可用（仅首次缓存结果）
      if (!spwInfoCache) {
        const launch = spwLaunch();
        const r = await new Promise((resolve) => {
          const env = { ...process.env, SK_MODELS: st.modelsDir };
          let out = '';
          let child;
          try { child = spawn(launch.cmd, [...launch.prefix, '--info'], { windowsHide: true, env, cwd: launch.root }); }
          catch (e) { return resolve({ ok: false, error: e.message }); }
          const timer = setTimeout(() => { try { child.kill(); } catch {} resolve({ ok: false, error: '引擎自检超时' }); }, 60000);
          child.stdout.on('data', (d) => { out += d.toString(); });
          child.stderr.on('data', (d) => { out += d.toString(); });
          child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
          child.on('close', () => {
            clearTimeout(timer);
            try {
              const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || '';
              const j = JSON.parse(line);
              resolve(j && j.status ? j : { ok: false, error: '引擎返回无法解析' });
            } catch { resolve({ ok: false, error: '引擎自检失败：' + out.slice(-200) }); }
          });
        });
        spwInfoCache = r && r.ok && r.status ? r.status : { ok: false, reason: (r && r.error) || '引擎不可用' };
      }
      const rt = spwInfoCache;
      return { ...st, ok: !!rt.ok, available: !!rt.ok, reason: rt.ok ? '' : (rt.reason || '引擎不可用'), runtime: rt, engineInfo: rt };
    } catch (err) { return { ok: false, available: false, error: err.message, reason: err.message }; }
  });
  function stemsDirFor(audioPath) {
    const abs = path.resolve(String(audioPath || ''));
    const hash = crypto.createHash('sha1').update(abs).digest('hex').slice(0, 10);
    const base = path.basename(abs, path.extname(abs)).replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'audio';
    return path.join(app.getPath('userData'), 'stems', `${base}-${hash}`);
  }
  function runSpwProcess(launch, args, env, jobId, sender, timeoutMs) {
    return new Promise((resolve) => {
      let child;
      try { child = spawn(launch.cmd, args, { windowsHide: true, env, cwd: launch.root }); }
      catch (err) { return resolve({ ok: false, error: '启动打轴引擎失败：' + err.message }); }
      spwActive.set(jobId, child);
      let output = '';
      const timer = setTimeout(() => { try { child.kill(); } catch {} resolve({ ok: false, error: 'SPW 打轴超时（30 分钟）' }); }, timeoutMs || 30 * 60 * 1000);
      const onData = (d) => {
        const s = d.toString();
        output = (output + s).slice(-12000);
        for (const m of s.matchAll(/SPW_PROGRESS\s+(\w+)\s+([0-9.]+)/g)) {
          const stage = m[1], frac = Math.max(0, Math.min(1, parseFloat(m[2]) || 0));
          try { sender && sender.send('spw:progress', { jobId, stage, frac }); } catch {}
        }
      };
      child.stderr.on('data', onData);
      child.stdout.on('data', onData);
      child.on('error', (err) => { clearTimeout(timer); spwActive.delete(jobId); resolve({ ok: false, error: '打轴引擎启动失败：' + err.message }); });
      child.on('close', (code) => { clearTimeout(timer); spwActive.delete(jobId); resolve({ code, output }); });
    });
  }
  function parseLastJson(text) {
    const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try { const j = JSON.parse(lines[i]); if (j && typeof j === 'object') return j; } catch {}
    }
    try { return JSON.parse(text); } catch { return null; }
  }
  function normalizeStems(st) {
    if (!st || typeof st !== 'object') return null;
    const vocals = st.vocals || (st.info && st.info.stems && st.info.stems.vocals) || '';
    const accompaniment = st.accompaniment || (st.info && st.info.stems && st.info.stems.accompaniment) || '';
    if (!vocals || !accompaniment) return null;
    if (!fs.existsSync(vocals) || !fs.existsSync(accompaniment)) return null;
    return { vocals, accompaniment };
  }
  ipcMain.handle('spw:align', async (e, opts) => {
    const t0 = Date.now();
    const o = opts || {};
    const st = spwFileStatus();
    if (!st.ok) return { ok: false, error: st.reason || 'SPW 离线打轴不可用', status: st };
    if (!o.audioPath || !fs.existsSync(o.audioPath)) return { ok: false, error: '找不到音频文件：' + (o.audioPath || '') };
    const launch = spwLaunch();
    const base = path.join(app.getPath('temp'), 'msp_spw_' + Date.now() + '_' + Math.floor(Math.random() * 1e6));
    const lyricFile = base + '.lrc', outFile = base + '.json';
    const jobId = o.jobId || ('spw-' + Date.now());
    const wantStems = !!(o.saveStems || o.stemsDir);
    const stemsDir = wantStems ? (o.stemsDir || stemsDirFor(o.audioPath)) : '';
    try {
      await fsp.writeFile(lyricFile, String(o.lyricText || ''), 'utf8');
      const ff = await findFfmpeg();
      const env = { ...process.env, SK_MODELS: st.modelsDir };
      if (ff) env.SPW_FFMPEG = ff;
      const baseArgs = [...launch.prefix, '--audio', String(o.audioPath), '--lyric', lyricFile, '--out', outFile,
        '--lead', String(o.lead != null ? o.lead : 0.45), '--title', String(o.title || ''), '--artist', String(o.artist || '')];
      if (o.maxSec && +o.maxSec > 0) baseArgs.push('--max-sec', String(+o.maxSec));
      const args = wantStems ? [...baseArgs, '--stems-dir', stemsDir] : baseArgs;
      let proc = await runSpwProcess(launch, args, env, jobId, e.sender, 30 * 60 * 1000);
      let j = null;
      try { j = JSON.parse(await fsp.readFile(outFile, 'utf8')); } catch {}
      // 兼容旧版推理程序：不认识 --stems-dir 时自动退回不分离的调用
      if (wantStems && ((!j || !j.ok) && /stems-dir|unrecognized arguments|未知|invalid choice/i.test((proc && proc.output) || ''))) {
        proc = await runSpwProcess(launch, baseArgs, env, jobId, e.sender, 30 * 60 * 1000);
        try { j = JSON.parse(await fsp.readFile(outFile, 'utf8')); } catch { j = null; }
        if (j) j.stemsUnsupported = true;
      }
      if (j) {
        j.exitCode = proc.code; j.durationMs = Date.now() - t0;
        j.stems = normalizeStems(j) || normalizeStems(j.info) || null;
        return j;
      }
      const tail = proc && proc.output ? proc.output.slice(-400) : '';
      return { ok: false, error: `打轴引擎退出（代码 ${proc && proc.code}）` + (tail ? '：' + tail : ''), exitCode: proc && proc.code, durationMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, error: err.message || String(err), durationMs: Date.now() - t0 };
    } finally {
      try { await fsp.unlink(lyricFile); } catch {}
      try { await fsp.unlink(outFile); } catch {}
      spwActive.delete(jobId);
    }
  });
  ipcMain.handle('spw:stems', async (e, opts) => {
    const t0 = Date.now();
    const o = opts || {};
    const st = spwFileStatus();
    if (!st.ok) return { ok: false, error: st.reason || 'SPW 离线打轴不可用', status: st };
    if (!o.audioPath || !fs.existsSync(o.audioPath)) return { ok: false, error: '找不到音频文件：' + (o.audioPath || '') };
    const dir = o.outDir ? String(o.outDir) : stemsDirFor(o.audioPath);
    const vp = path.join(dir, 'vocals.wav'), ap = path.join(dir, 'accompaniment.wav');
    try {
      if (!o.force && fs.existsSync(vp) && fs.existsSync(ap)) {
        const stAudio = fs.statSync(o.audioPath), stV = fs.statSync(vp), stA = fs.statSync(ap);
        if (stV.size > 44 && stA.size > 44 && stV.mtimeMs >= stAudio.mtimeMs - 1000 && stA.mtimeMs >= stAudio.mtimeMs - 1000) {
          return { ok: true, vocals: vp, accompaniment: ap, cached: true, durationMs: Date.now() - t0 };
        }
      }
      const launch = spwLaunch();
      const ff = await findFfmpeg();
      const env = { ...process.env, SK_MODELS: st.modelsDir };
      if (ff) env.SPW_FFMPEG = ff;
      const jobId = o.jobId || ('stems-' + Date.now());
      const args = [...launch.prefix, '--audio', String(o.audioPath), '--stems-only', '--stems-dir', dir];
      const proc = await runSpwProcess(launch, args, env, jobId, e.sender, 30 * 60 * 1000);
      const j = parseLastJson(proc.output) || {};
      if (j && j.ok && j.vocals && j.accompaniment && fs.existsSync(j.vocals) && fs.existsSync(j.accompaniment)) {
        return { ok: true, vocals: j.vocals, accompaniment: j.accompaniment, duration: j.duration || 0, durationMs: Date.now() - t0 };
      }
      const tail = (proc.output || '').slice(-500);
      if (/unrecognized arguments|stems-only|stems-dir/i.test(tail)) {
        return { ok: false, unsupported: true, error: '当前 SPW 推理程序不支持人声/伴奏分离，请更新到 2.3.2 打包的资源', durationMs: Date.now() - t0 };
      }
      return { ok: false, error: (j && j.error) || (`人声/伴奏分离失败（代码 ${proc.code}）` + (tail ? '：' + tail : '')), durationMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, error: err.message || String(err), durationMs: Date.now() - t0 };
    }
  });
  ipcMain.handle('spw:cancel', async (_e, jobId) => {
    const child = spwActive.get(jobId);
    if (child) { try { child.kill(); } catch {} spwActive.delete(jobId); return { ok: true }; }
    return { ok: false, error: '没有正在运行的打轴任务' };
  });

  /* ---------------- 工程 ---------------- */
  ipcMain.handle('project:save', async (_e, { path: p, data }) => {
    ensureDirSync(path.dirname(p));
    await fsp.writeFile(p, typeof data === 'string' ? data : JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, path: p };
  });

  ipcMain.handle('project:load', async (_e, p) => {
    const text = await fsp.readFile(p, 'utf8');
    return { ok: true, data: JSON.parse(text), dir: path.dirname(p), path: p };
  });

  ipcMain.handle('project:package', async (_e, { dir, name, json, assets }) => {
    ensureDirSync(path.join(dir, 'media'));
    for (const a of assets) {
      const dest = path.join(dir, 'media', a.fileName);
      if (a.src && await exists(a.src)) await fsp.copyFile(a.src, dest);
      else if (a.data) await fsp.writeFile(dest, Buffer.from(a.data));
    }
    const mepPath = path.join(dir, `${name}.mep`);
    await fsp.writeFile(mepPath, JSON.stringify(json, null, 2), 'utf8');
    return { ok: true, dir, mepPath };
  });

  ipcMain.handle('project:zip', async (_e, { dir, outPath }) => {
    const r = await zipDir(dir, outPath);
    return { ok: true, ...r };
  });

  /* ---------------- 音频导出 ---------------- */
  ipcMain.handle('audio:writeWav', async (_e, { path: p, data }) => {
    ensureDirSync(path.dirname(p));
    await fsp.writeFile(p, Buffer.from(data));
    return { ok: true, path: p };
  });

  ipcMain.handle('audio:temp', async (_e, { data, ext }) => {
    const dir = path.join(app.getPath('temp'), 'melody-studio-pro');
    ensureDirSync(dir);
    const p = path.join(dir, `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext || 'wav'}`);
    await fsp.writeFile(p, Buffer.from(data));
    return { ok: true, path: p };
  });

  ipcMain.handle('ffmpeg:detect', async () => findFfmpeg());

  ipcMain.handle('audio:export', async (e, opts) => {
    try { return await runFfmpeg(opts, (p) => e.sender.send('export:progress', p)); }
    catch (err) { return { ok: false, error: err.message }; }
  });

  /* ---------------- 应用信息 ---------------- */
  ipcMain.handle('app:info', async () => ({
    version: app.getVersion(),
    name: 'Melody Studio Pro',
    platform: process.platform,
    isPackaged: app.isPackaged,
    userData: app.getPath('userData'),
    appPath: app.getAppPath(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    cpus: os.cpus().length,
    totalMemMB: Math.round(os.totalmem() / 1048576)
  }));
}

/* ============================ 下载 ============================ */
function downloadFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const go = (u, redirects = 0) => {
      if (redirects > 5) return reject(new Error('重定向过多'));
      const lib = u.startsWith('https:') ? require('https') : require('http');
      const req = lib.get(u, { headers: { 'User-Agent': 'MelodyStudioPro/2.0' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          return go(new URL(res.headers.location, u).toString(), redirects + 1);
        }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
        const total = parseInt(res.headers['content-length'] || '0', 10);
        let received = 0;
        const ws = fs.createWriteStream(dest);
        let lastTick = 0;
        res.on('data', (chunk) => {
          received += chunk.length;
          const now = Date.now();
          if (now - lastTick > 200) {
            lastTick = now;
            onProgress({ percent: total ? Math.round((received / total) * 100) : 0, received, total });
          }
        });
        res.pipe(ws);
        ws.on('finish', () => { ws.close(() => resolve()); });
        ws.on('error', reject);
        res.on('error', reject);
      });
      req.on('error', reject);
      req.setTimeout(60000, () => { req.destroy(new Error('下载超时')); });
    };
    go(url);
  });
}

/* ============================ whisper.cpp ============================ */
function candidatesForWhisper() {
  const root = app.getAppPath();
  const resPath = process.resourcesPath || '';
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const alt = process.platform === 'win32' ? 'main.exe' : 'main';
  return [
    path.join(resPath, 'whisper', exe), path.join(resPath, 'whisper', alt),
    path.join(root, 'resources', 'whisper', exe), path.join(root, 'resources', 'whisper', alt),
    path.join(root, 'bin', exe), path.join(root, 'bin', alt)
  ];
}

function resolveWhisper(opts) {
  if (opts.exePath && fs.existsSync(opts.exePath)) return opts.exePath;
  for (const c of candidatesForWhisper()) if (fs.existsSync(c)) return c;
  return process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
}

/* ---- 内置模型（resources/whisper/models/*.bin，随安装包分发） ---- */
function builtinModelsDir() {
  const root = app.getAppPath();
  const resPath = process.resourcesPath || '';
  const cands = [path.join(resPath, 'whisper', 'models'), path.join(root, 'resources', 'whisper', 'models')];
  for (const d of cands) { try { if (d && fs.existsSync(d) && fs.statSync(d).isDirectory()) return d; } catch {} }
  return '';
}

let _builtinCache = null;
function listBuiltinModels() {
  if (_builtinCache) return _builtinCache;
  const dir = builtinModelsDir();
  const out = [];
  if (dir) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!/\.(bin|gguf)$/i.test(f)) continue;
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        const mb = Math.round(st.size / 1048576);
        const clean = f.replace(/^ggml-/i, '').replace(/\.(bin|gguf)$/i, '');
        const tier = /base/i.test(f) ? 'Base' : /tiny/i.test(f) ? 'Tiny' : /small/i.test(f) ? 'Small' : /medium/i.test(f) ? 'Medium' : /large/i.test(f) ? 'Large' : clean;
        out.push({ name: f, path: p, size: st.size, label: `内置模型 · ${tier} · ${mb} MB` });
      }
    } catch {}
  }
  // 优先 base，其次 tiny / small / 其他
  const rank = (n) => (/base/i.test(n) ? 0 : /tiny/i.test(n) ? 1 : /small/i.test(n) ? 2 : 3);
  out.sort((a, b) => rank(a.name) - rank(b.name) || a.size - b.size);
  _builtinCache = out;
  return out;
}

/** 解析模型：显式指定 → 用户目录同名 → 内置模型（安装包自带） */
function resolveModel(opts) {
  if (opts.modelPath && fs.existsSync(opts.modelPath)) return opts.modelPath;
  const builtin = listBuiltinModels();
  if (builtin.length) return builtin[0].path;
  return '';
}

function runWhisper(opts, onProgress) {
  return new Promise((resolve, reject) => {
    const exe = resolveWhisper(opts);
    const model = resolveModel(opts);
    if (!model) return reject(new Error('未找到语音识别模型：安装包内置模型缺失时，请到「设置 → 语音识别」下载或导入 ggml 模型'));
    if (!opts.wavPath || !fs.existsSync(opts.wavPath)) return reject(new Error('找不到要识别的音频文件'));
    const outBase = path.join(app.getPath('temp'), `melody_asr_${Date.now()}`);
    const lang = opts.language || 'zh';
    const threads = String(opts.threads || Math.max(2, Math.min(8, os.cpus().length - 1)));

    // -ojf 输出包含 token 级时间戳，用于行首/行尾精修
    const baseArgs = ['-m', model, '-f', opts.wavPath, '-l', lang === 'auto' ? 'auto' : lang, '-t', threads, '-ojf', '-osrt', '-of', outBase];
    if (opts.translate) baseArgs.push('--translate');
    if (opts.prompt) baseArgs.push('--prompt', String(opts.prompt).slice(0, 220));

    const attempts = [[...baseArgs, '--print-progress'], [...baseArgs]];
    let idx = 0;
    const tryRun = () => {
      if (idx >= attempts.length) return reject(new Error('识别进程启动失败，请检查 whisper.cpp 可执行文件路径'));
      const args = attempts[idx++];
      let stderrBuf = '';
      let child;
      // cwd 设为可执行文件所在目录，确保 whisper.dll / ggml*.dll 等旁加载 DLL 能被 Windows 找到
      const exeDir = path.isAbsolute(exe) ? path.dirname(exe) : undefined;
      try { child = spawn(exe, args, { windowsHide: true, cwd: exeDir, env: { ...process.env, PATH: exeDir ? exeDir + path.delimiter + (process.env.PATH || '') : process.env.PATH } }); }
      catch (e) { return tryRun(); }

      let finished = false;
      const timer = setTimeout(() => {
        if (!finished) { finished = true; try { child.kill(); } catch {} reject(new Error('识别超时（30 分钟）')); }
      }, 30 * 60 * 1000);

      const onData = (d) => {
        const s = d.toString();
        stderrBuf += s;
        const m = /progress\s*=\s*(\d+)%/.exec(s);
        if (m) onProgress({ stage: 'transcribe', percent: parseInt(m[1], 10), message: '正在识别人声…' });
        if (stderrBuf.length > 20000) stderrBuf = stderrBuf.slice(-10000);
      };
      child.stderr.on('data', onData);
      child.stdout.on('data', onData);

      child.on('error', (err) => {
        clearTimeout(timer);
        if (err.code === 'ENOENT') {
          idx = 99;
          return reject(new Error('找不到 whisper 可执行文件。请在「设置 → 语音识别」指定 whisper-cli.exe 的完整路径'));
        }
        if (!finished) { finished = true; reject(err); }
      });

      child.on('close', async (code) => {
        clearTimeout(timer);
        if (finished) return;
        finished = true;
        if (code !== 0) {
          if (idx < attempts.length) return tryRun();
          return reject(new Error(`识别进程退出（代码 ${code}）\n${stderrBuf.slice(-1200)}`));
        }
        try {
          const lines = await parseWhisperOutput(outBase);
          if (!lines.length) { idx = 99; return reject(new Error('识别完成但没有得到文本，请确认音频中有人声')); }
          resolve({ ok: true, lines });
        } catch (err) { reject(err); }
      });
    };
    tryRun();
  });
}

function parseTime(s) {
  const [h, m, rest] = s.replace(',', '.').split(':');
  return (+h) * 3600 + (+m) * 60 + parseFloat(rest);
}

function parseSrt(text) {
  const out = [];
  const blocks = text.replace(/\r/g, '').split(/\n\n+/);
  for (const b of blocks) {
    const m = /(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/.exec(b);
    if (!m) continue;
    const textLines = b.split('\n').filter((l) => !/^\d+$/.test(l.trim()) && !m[0].includes(l.trim()));
    out.push({ start: parseTime(m[1]), end: parseTime(m[2]), text: textLines.join(' ').trim() });
  }
  return out;
}

async function parseWhisperOutput(outBase) {
  try {
    const j = JSON.parse(await fsp.readFile(outBase + '.json', 'utf8'));
    const arr = j.transcription || j.segments || [];
    if (arr.length) {
      return arr.map((s) => {
        let start = 0, end = 0;
        if (s.offsets) { start = s.offsets.from / 1000; end = s.offsets.to / 1000; }
        else if (s.start !== undefined) { start = s.start; end = s.end; }
        else if (s.timestamps) { start = parseTime(s.timestamps.from); end = parseTime(s.timestamps.to); }
        const tokens = [];
        for (const t of (s.tokens || [])) {
          const tx = String(t.text == null ? '' : t.text).replace(/\s+/g, ' ').trim();
          if (!tx || /^\[.*\]$/.test(tx) || /^<\|.*\|>$/.test(tx)) continue;
          let ts = start, te = end;
          if (t.offsets) { ts = t.offsets.from / 1000; te = t.offsets.to / 1000; }
          else if (t.timestamps) { ts = parseTime(t.timestamps.from); te = parseTime(t.timestamps.to); }
          tokens.push({ start: ts, end: Math.max(ts, te), text: tx });
        }
        const tokenStart = tokens.length ? tokens[0].start : start;
        const tokenEnd = tokens.length ? tokens[tokens.length - 1].end : end;
        return { start, end, text: String(s.text || '').trim(), tokens, tokenStart, tokenEnd };
      }).filter((l) => l.text);
    }
  } catch {}
  try {
    const srt = await fsp.readFile(outBase + '.srt', 'utf8');
    return parseSrt(srt);
  } catch {}
  return [];
}

/* ============================ FFmpeg ============================ */
let ffmpegCache;
async function findFfmpeg() {
  if (ffmpegCache !== undefined) return ffmpegCache;
  const root = app.getAppPath();
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    process.env.MELODY_FFMPEG,
    path.join(process.resourcesPath || '', 'ffmpeg', exe),
    path.join(root, 'resources', 'ffmpeg', exe),
    path.join(root, 'bin', exe)
  ].filter(Boolean);
  for (const c of candidates) {
    if (c && fs.existsSync(c)) { ffmpegCache = c; return c; }
  }
  const probe = await new Promise((resolve) => {
    const child = spawn(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => resolve(code === 0 ? out.trim().split(/\r?\n/)[0] : ''));
    child.on('error', () => resolve(''));
  });
  ffmpegCache = probe || null;
  return ffmpegCache;
}

function runFfmpeg(opts, onProgress) {
  return findFfmpeg().then((ff) => new Promise((resolve, reject) => {
    if (!ff) return resolve({ ok: false, code: 'NO_FFMPEG', error: '未检测到 ffmpeg' });
    const args = ['-y', '-i', opts.wavPath];
    if (opts.format === 'mp3') args.push('-codec:a', 'libmp3lame', '-b:a', opts.bitrate || '320k', '-id3v2_version', '4');
    else if (opts.format === 'flac') args.push('-codec:a', 'flac', '-compression_level', '5');
    else if (opts.format === 'ogg') args.push('-codec:a', 'libvorbis', '-qscale:a', '6');
    else if (opts.format === 'opus') args.push('-codec:a', 'libopus', '-b:a', opts.bitrate || '192k');
    else if (opts.format === 'm4a') args.push('-codec:a', 'aac', '-b:a', opts.bitrate || '256k', '-movflags', '+faststart');
    else if (opts.format === 'wav') args.push('-codec:a', 'pcm_s16le');
    if (opts.sampleRate) args.push('-ar', String(opts.sampleRate));
    if (opts.meta && opts.meta.title && opts.format === 'mp3') args.push('-metadata', `title=${opts.meta.title}`);
    args.push(opts.outPath);

    const child = spawn(ff, args, { windowsHide: true });
    let errBuf = '';
    child.stderr.on('data', (d) => {
      errBuf += d.toString();
      const m = /time=(\d{2}):(\d{2}):(\d{2})\.(\d{2})/.exec(errBuf.slice(-240));
      if (m && onProgress) onProgress({ stage: 'encode', message: `编码中 ${m[1]}:${m[2]}:${m[3]}` });
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ ok: true, outPath: opts.outPath });
      else reject(new Error('ffmpeg 失败：' + errBuf.slice(-800)));
    });
  }));
}

module.exports = { register, zipDir };