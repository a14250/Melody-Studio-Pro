/* eslint-disable */
// 导出链路回归：混缩 WAV / MP3+标签 / FLAC / 选区 / 分轨 / 工程保存加载 / 打包 + ZIP
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state, A = MS.audio;
const out = {};
for (let i = 0; i < 60; i++) { if (S.project && S.assets.length >= 2 && S.assets.every((a) => !a.missing && a.duration > 0)) break; await sleep(100); }
await sleep(500);
const base = '/tmp/mspro-exp-' + Date.now();
await window.api.mkdir(base);
out.sampleDir = base;
const st = async (p) => { try { const r = await window.api.stat(p); return r && (r.size != null ? { size: r.size, isDir: r.isDir } : r); } catch (e) { return { err: String(e) }; } };

// ffmpeg 检测
out.ffmpeg = await MS.exporter.ensureFfmpeg();

// 1) 混缩 WAV（整曲）
let t0 = performance.now();
out.mixWav = await MS.exporter.exportMixWav(base + '/晚风写信-mix.wav', { sampleRate: 44100 });
out.mixWav.ms = Math.round(performance.now() - t0);
out.mixWav.size = (await st(base + '/晚风写信-mix.wav')).size;

// 2) 混缩 MP3 + 内嵌歌词（LRC + SYLT + TXXX）
t0 = performance.now();
out.mixMp3 = await MS.exporter.exportMixTo(base + '/晚风写信-mix.mp3', { format: 'mp3', bitrate: '320k', sampleRate: 44100, embedLyrics: true, embedCover: false, lyricMode: 'lrc+sylt' });
out.mixMp3.ms = Math.round(performance.now() - t0);
out.mixMp3.size = (await st(base + '/晚风写信-mix.mp3')).size;
if (out.mixMp3.ok) {
  const r = await window.api.tags.read(base + '/晚风写信-mix.mp3');
  out.mixMp3.read = { title: r.tags && r.tags.title, artist: r.tags && r.tags.artist, formats: (r.lyrics || []).map((x) => x.format + (x.synced ? ':S' : '')), count: (r.lyrics || []).length };
}

// 3) 混缩 FLAC + 内嵌歌词（lrc 模式）
out.mixFlac = await MS.exporter.exportMixTo(base + '/晚风写信-mix.flac', { format: 'flac', sampleRate: 44100, embedLyrics: true, embedCover: false, lyricMode: 'lrc' });
out.mixFlac.size = (await st(base + '/晚风写信-mix.flac')).size;
if (out.mixFlac.ok) {
  const r = await window.api.tags.read(base + '/晚风写信-mix.flac');
  out.mixFlac.read = { formats: (r.lyrics || []).map((x) => x.format + (x.synced ? ':S' : 'P')), title: r.tags && r.tags.title };
}

// 4) 选区导出（16s–18s）
out.selWav = await MS.exporter.exportMixWav(base + '/选区.wav', { range: { from: 16, to: 18, source: 'loop' } });
out.selWav.size = (await st(base + '/选区.wav')).size;

// 5) 分轨导出
out.stems = await MS.exporter.exportStems(base + '/stems', { format: 'wav' });
if (out.stems.ok) { out.stems.files = []; for (const f of out.stems.files || []) out.stems.files.push([window.api.pathAPI.basename(f), (await st(f)).size]); }

// 6) 工程保存 → 读取
const data = MS.projectIO.serializeProject();
out.save = await window.api.project.save(base + '/test.mep', data);
out.saveSize = (await st(base + '/test.mep')).size;
const ld = await window.api.project.load(base + '/test.mep');
out.load = { ok: ld.ok, dir: ld.dir, name: ld.data && ld.data.name, assets: ld.data && ld.data.assets && ld.data.assets.length, tracks: ld.data && ld.data.tracks && ld.data.tracks.length };

// 7) 工程打包（含素材） + ZIP
try {
  const pdir = base + '/pack';
  await window.api.mkdir(pdir + '/media');
  const json = JSON.parse(JSON.stringify(data));
  const entries = [];
  for (const a of json.assets) {
    const fn = a.name;
    if (a.path && await window.api.exists(a.path)) entries.push({ fileName: fn, src: a.path });
    else if (A.buffers.has(a.id)) entries.push({ fileName: fn, data: MS.wav.encode(A.buffers.get(a.id), { sampleRate: 44100 }) });
    a.path = 'media/' + fn; a.relPath = 'media/' + fn;
  }
  const pk = await window.api.project.package({ dir: pdir, name: '演示', json, assets: entries });
  out.package = pk;
  const zr = await window.api.project.zip(pdir, base + '/演示.zip');
  out.zip = { ok: zr && zr.ok, size: (await st(base + '/演示.zip')).size };
  if (pk && pk.mepPath) {
    const l2 = await window.api.project.load(pk.mepPath);
    out.package.reload = { ok: l2.ok, dir: l2.dir, assetPaths: (l2.data.assets || []).map((a) => a.path), firstExists: await window.api.exists((l2.dir || '') + '/media/' + ((l2.data.assets || [])[0] || {}).name) };
  }
} catch (e) { out.packageErr = String(e && e.stack || e); }

// 8) 歌词多格式导出到 /tmp（不走 dialog，直接 serialize 验证）
const F = MS.lyricFmt;
out.lyricFormats = {};
for (const fmt of ['lrc', 'a2', 'srt', 'vtt', 'ttml', 'yrc', 'qrc', 'txt']) {
  try {
    const txt = F.serialize(S.project.lyrics, fmt, { meta: { title: '晚风写信', artist: '林夏' }, bilingual: true, words: true, total: 32, withMeta: true });
    out.lyricFormats[fmt] = { len: txt.length, head: txt.slice(0, 60).replace(/\n/g, '⏎') };
  } catch (e) { out.lyricFormats[fmt] = { err: String(e) }; }
}
return out;