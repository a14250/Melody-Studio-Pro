/* eslint-disable */
// 回归测试脚本（由主进程 --eval=tests/e2e-embed.js 注入渲染进程执行）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
const out = { steps: {} };

// 0. 等示例工程完全加载
for (let i = 0; i < 60; i++) { if (S.project && S.assets.length >= 2 && S.assets.every((a) => !a.missing && a.duration > 0)) break; await sleep(100); }
await sleep(600);
out.steps.boot = {
  name: S.project.name, tracks: S.project.tracks.length, clips: S.project.clips.length,
  midiClips: S.project.midiClips.length, lyrics: S.project.lyrics.length, assets: S.assets.length,
  peaks: S.assets.map((a) => !!(a.peaks && a.peaks.max && a.peaks.max.length)),
  rows: U.$$('#lyric-rows .ly-row').length, heads: U.$$('.track-head').length,
  toasts: (U.$('#toast-wrap') || {}).textContent || ''
};

// 1. 导入带内嵌歌词的 mp3
const base = 'samples/';
const mp3 = base + '示例带歌词.mp3';
let impErr = null;
try { await MS.ops.importPaths([mp3]); } catch (e) { impErr = String(e && e.stack || e); }
await sleep(900);
out.steps.import = { err: impErr, assets: S.assets.map((a) => a.name), clips: S.project.clips.length, tracks: S.project.tracks.map((t) => t.name) };
const asset = S.assets.find((a) => /示例带歌词/.test(a.name));

// 2. 读取内嵌歌词 Sheet（MP3：USLT / SYLT / TXXX）
const closedAll = async () => { document.querySelectorAll('#overlay-root .sheet-close').forEach((b) => b.click()); await sleep(350); };
const openEmbed = async (assetId) => {
  await MS.sheets.readEmbeddedSheet(); await sleep(300);
  const el = U.$('#overlay-root .sheet');
  const select = el && el.querySelector('.exp-card select');
  if (select && assetId) { select.value = assetId; select.dispatchEvent(new Event('change', { bubbles: true })); await sleep(900); }
  return el;
};
const snapSheet = (el) => {
  const its = el ? Array.from(el.querySelectorAll('.embed-item')) : [];
  return { hasSheet: !!el, items: its.map((n) => (n.querySelector('.ei-title') ? n.querySelector('.ei-title').textContent : '') + ' | ' + (n.querySelector('.hint') ? n.querySelector('.hint').textContent.replace(/\s+/g, ' ') : '')), headText: el && el.querySelector('.exp-card') ? el.querySelector('.exp-card').textContent.replace(/\s+/g, ' ').slice(0, 140) : '' };
};
let sheetEl = await openEmbed(asset.id);
out.steps.embedSheetMp3 = snapSheet(sheetEl);
// 选 USLT 载入（LRC 双语 + 逐字）
const pick = (el, kw) => { const n = Array.from(el.querySelectorAll('.embed-item')).find((x) => new RegExp(kw, 'i').test(x.textContent)); if (!n) return false; const r = n.querySelector('.ei-radio'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); return true; };
const clickLoad = (el) => { const b = Array.from(el.querySelectorAll('.sheet-foot button')).find((x) => /载入/.test(x.textContent)); if (b) b.click(); };
const summaryLy = () => ({ n: S.project.lyrics.length, meta: S.project.lyricMeta, first: S.project.lyrics[0] && { start: S.project.lyrics[0].start, end: S.project.lyrics[0].end, text: S.project.lyrics[0].text, trans: S.project.lyrics[0].trans }, wordLine: (S.project.lyrics.find((l) => l.words && l.words.length) || {}).words ? (() => { const l = S.project.lyrics.find((x) => x.words && x.words.length); return { text: l.text, words: l.words.length, w0: l.words[0] }; })() : null, rows: U.$$('#lyric-rows .ly-row').length, label: (U.$('#ly-source-label') || {}).textContent });
pick(sheetEl, 'USLT'); clickLoad(sheetEl); await sleep(700);
out.steps.loadedUslt = summaryLy();
await closedAll();
// 再读 SYLT
sheetEl = await openEmbed(asset.id);
pick(sheetEl, 'SYLT'); clickLoad(sheetEl); await sleep(700);
out.steps.loadedSylt = summaryLy();
await closedAll();

// 2b. 导入 FLAC（Vorbis Comment）并读取
const flac = base + '示例带歌词.flac';
try { await MS.ops.importPaths([flac]); } catch (e) { out.steps.importFlacErr = String(e); }
await sleep(800);
const fAsset = S.assets.find((a) => /示例带歌词\.flac/.test(a.name));
sheetEl = await openEmbed(fAsset && fAsset.id);
out.steps.embedSheetFlac = snapSheet(sheetEl);
pick(sheetEl, 'LYRICS'); clickLoad(sheetEl); await sleep(700);
out.steps.loadedFlac = summaryLy();
await closedAll();

// 3. 写回引擎：通过 IPC 在临时文件上验证 ID3 / Vorbis 写回
const tagRes = { ok: false };
try {
  await window.api.copyFile(base + '示例带歌词.mp3', '/tmp/mspro-e2e-src.mp3');
  const meta = MS.exporter.buildTagMeta({ sylt: true, ttml: false, txxx: true });
  meta.cover = '';
  const w = await window.api.tags.write('/tmp/mspro-e2e-src.mp3', '/tmp/mspro-e2e-out.mp3', meta);
  const r = await window.api.tags.read('/tmp/mspro-e2e-out.mp3');
  tagRes.ok = !!(w && w.ok); tagRes.title = r.tags && r.tags.title;
  tagRes.formats = (r.lyrics || []).map((x) => x.format + (x.synced ? ':S' : ':P') + (x.wordLevel ? ':W' : ''));
  const sylt = (r.lyrics || []).find((x) => x.format === 'id3-sylt');
  tagRes.syltSample = sylt ? sylt.text.split('\n').slice(0, 3) : null;
  // FLAC 写回
  await window.api.copyFile(base + '示例带歌词.flac', '/tmp/mspro-e2e-src.flac');
  const meta2 = MS.exporter.buildTagMeta({ sylt: false, ttml: false, txxx: false });
  delete meta2.cover;
  const w2 = await window.api.tags.write('/tmp/mspro-e2e-src.flac', '/tmp/mspro-e2e-out.flac', meta2);
  const r2 = await window.api.tags.read('/tmp/mspro-e2e-out.flac');
  tagRes.flac = { ok: !!(w2 && w2.ok), formats: (r2.lyrics || []).map((x) => x.format + (x.synced ? ':S' : ':P')) };
} catch (e) { tagRes.err = String(e && e.stack || e); }
out.steps.writeBack = tagRes;

// 4. 歌词编辑 + 撤销
let editOk = false, undoOk = false;
const inp = U.$('.ly-row .ly-text');
if (inp) {
  const before = S.project.lyrics[0].text;
  inp.value = before + ' ～测'; inp.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(120);
  editOk = S.project.lyrics[0].text.endsWith('～测');
  MS.projectIO.undo(); await sleep(200);
  undoOk = !S.project.lyrics[0].text.endsWith('～测');
}
out.steps.editUndo = { editOk, undoOk, dirty: S.dirty };

// 5. 底部面板切换 + 钢琴卷帘 / 混音台
MS.app.openBottom('piano'); await sleep(500);
const pc = U.$('#piano-canvas');
const pianoInfo = { w: pc.width, h: pc.height, clipOptions: U.$$('#pr-clip option').length, hint: (U.$('#piano-hint') || {}).textContent };
MS.app.openBottom('mixer'); await sleep(400);
const mixerInfo = { strips: U.$$('#mixer-wrap .mixer-strip').length, html: (U.$('#mixer-wrap') || {}).innerText.slice(0, 120) };
MS.app.openBottom('lyrics'); await sleep(300);
out.steps.panels = { pianoInfo, mixerInfo, tab: S.ui.bottomTab };

// 6. 命令面板 + 菜单定义
MS.menus.openCommandPalette(); await sleep(400);
const cmdk = U.$('.sheet-cmdk');
out.steps.palette = { open: !!cmdk, items: cmdk ? cmdk.querySelectorAll('.cmdk-item').length : 0, menus: Object.keys(MS.menus.defs || {}), shortcuts: MS.shortcuts.list().length };
document.querySelectorAll('#overlay-root .sheet-close').forEach((b) => b.click());
await sleep(300);

// 7. 选中片段 → 检查器
const c1 = S.project.clips[0];
if (c1) { MS.app.selectTrack(c1.trackId, { silent: true }); MS.app.setSelection('clip', [c1.id], c1.trackId); await sleep(350); }
out.steps.inspector = { tab: S.ui.inspectorTab, text: (U.$('#insp-body') || {}).innerText.slice(0, 140).replace(/\s+/g, ' ') };

// 8. 播放测试（离线环境无输出设备时也应不抛错）
let playErr = null;
try { MS.audio.play(1); await sleep(700); var tAfter = MS.audio.time(); MS.audio.pause(); } catch (e) { playErr = String(e && e.stack || e); }
out.steps.play = { err: playErr, playing: S.playing, time: tAfter || 0 };

out.summary = { selftest: await window.__selftest() };
return out;