/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
const out = { steps: {} };
const errs = [];
window.addEventListener('error', (e) => errs.push('ERR: ' + (e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => errs.push('REJ: ' + String(e.reason && e.reason.stack || e.reason)));
for (let i = 0; i < 80; i++) { if (S.project) break; await sleep(100); }
await sleep(500);
out.steps.boot = { hasProject: !!S.project, name: S.project && S.project.name, lyrics: S.project && S.project.lyrics.length, tracks: S.project && S.project.tracks.map((t) => t.type + ':' + t.name) };
const base = 'samples/';
try { await MS.ops.importPaths([base + '示例带歌词.flac']); } catch (e) { out.impErr = String(e && e.stack || e); }
await sleep(1200);
out.steps.imported = { assets: S.assets.map((a) => a.name), tracks: S.project.tracks.map((t) => t.type + ':' + t.name), clips: S.project.clips.length };
const asset = S.assets.find((a) => /flac$/i.test(a.name) || /\.flac/.test(a.name));
out.steps.asset = asset && { id: asset.id, name: asset.name, path: asset.path };
await MS.sheets.readEmbeddedSheet(); await sleep(900);
const el = U.$('#overlay-root .sheet');
out.steps.sheet = { open: !!el, text: el ? el.textContent.replace(/\s+/g, ' ').slice(0, 300) : '' };
const items = el ? Array.from(el.querySelectorAll('.embed-item')) : [];
out.steps.items = items.map((n) => n.textContent.replace(/\s+/g, ' ').slice(0, 120));
if (items[0]) { const r = items[0].querySelector('.ei-radio'); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } }
const before = { errs: errs.slice() };
const b = el && Array.from(el.querySelectorAll('.sheet-foot button')).find((x) => /载入/.test(x.textContent));
if (b) b.click();
await sleep(1200);
const de = U.$('#lyric-empty');
out.steps.after = {
  beforeErrs: before.errs,
  errs: errs.slice(),
  lyricsLen: S.project.lyrics.length,
  firstLy: S.project.lyrics[0] || null,
  meta: S.project.lyricMeta,
  rows: U.$$('#lyric-rows .ly-row').length,
  emptyClass: de && de.className,
  emptyDisplay: de && getComputedStyle(de).display,
  emptyRect: de && de.getBoundingClientRect().height,
  rowsRect: (function () { const r = U.$('#lyric-rows'); return r && r.getBoundingClientRect().height; })(),
  sourceLabel: (U.$('#ly-source-label') || {}).textContent,
  crumb: (U.$('.bt-crumb') || {}).textContent,
  sheetStillOpen: !!U.$('#overlay-root .sheet'),
  toasts: (U.$('#toast-wrap') || {}).textContent,
  pLyrLenNow: S.project.lyrics.length
};
// wait a bit and re-check (in case async render cleared)
await sleep(1500);
const de2 = U.$('#lyric-empty');
out.steps.later = {
  errs: errs.slice(),
  lyricsLen: S.project.lyrics.length,
  rows: U.$$('#lyric-rows .ly-row').length,
  emptyClass: de2 && de2.className,
  emptyDisplay: de2 && getComputedStyle(de2).display,
  sourceLabel: (U.$('#ly-source-label') || {}).textContent
};
return out;
