/* eslint-disable */
// 回归：缩放滑杆 / 标尺刻度 / 歌词密集轨道 / 新音频独立音轨 / Alt 拖动复制 / 跨音轨拖动 / 音轨拖动排序
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state, T = MS.timeline;
for (let i = 0; i < 80; i++) { if (S.project && T && T.els && T.els.canvas) break; await sleep(100); }
await sleep(600);
MS.app.setTheme('dark');
await sleep(250);
const out = {};
const base = 'samples/';
const flac = base + '示例带歌词.flac';
const mp3 = base + '示例带歌词.mp3';

// 1) 导入：第二首新音频应自动新建音轨，不与第一首叠轨
await MS.ops.importPaths([flac]);
await sleep(400);
out.import1 = { tracks: S.project.tracks.map((t) => ({ id: t.id, name: t.name, type: t.type })), clips: S.project.clips.map((c) => ({ id: c.id, trackId: c.trackId, start: c.start, dur: c.duration })) };
await MS.ops.importPaths([mp3]);
await sleep(400);
out.import2 = { tracks: S.project.tracks.map((t) => ({ id: t.id, name: t.name, type: t.type })), clips: S.project.clips.map((c) => ({ id: c.id, trackId: c.trackId, start: c.start, dur: c.duration })) };
const byTrack = {};
for (const c of S.project.clips) byTrack[c.trackId] = (byTrack[c.trackId] || 0) + 1;
out.import2.sameTrackMax = Math.max(0, ...Object.values(byTrack));

// 2) 缩放滑杆：0..1000 对数映射，滑块位置与 px/s 一致
T.setZoom(7, 0);
out.zoomLow = { pps: S.view.pxPerSec, slider: T.els.zoomSlider.value, pct: T.els.zoomSlider.style.getPropertyValue('--pct'), label: T.els.zoomVal.textContent };
T.els.zoomSlider.value = '700';
T.els.zoomSlider.dispatchEvent(new Event('input', { bubbles: true }));
await sleep(100);
out.zoomSlider700 = { pps: Math.round(S.view.pxPerSec), slider: T.els.zoomSlider.value, pct: T.els.zoomSlider.style.getPropertyValue('--pct'), label: T.els.zoomVal.textContent };
T.zoomToFit();
await sleep(120);
out.zoomFit = { pps: Math.round(S.view.pxPerSec * 10) / 10, scrollX: S.view.scrollX, innerW: T.els.hscrollInner.offsetWidth, clientW: T.els.hscroll.clientWidth, fit: T.els.hscrollInner.offsetWidth <= T.els.hscroll.clientWidth + 2 };

// 3) 标尺在 7 px/s 仍绘制刻度文字（取标尺文字带内的非背景像素）
T.setZoom(7, 0);
await sleep(250);
const rc = T.els.ruler, rctx = rc.getContext('2d');
const rw = rc.width, rh = rc.height;
const bandY = Math.max(0, Math.round((T.rulerH - 34) * T.dpr));
const bandH = Math.min(rh - bandY, Math.round(22 * T.dpr));
const img = rctx.getImageData(0, bandY, rw, bandH).data;
const bg = T.colors.rulerBg;
const parse = (s) => { const m = /^#?([0-9a-f]{6})$/i.exec((s || '').trim()); return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : null; };
const bgc = parse(bg) || [30, 30, 32];
let ink = 0, total = rw * bandH;
for (let i = 0; i < img.length; i += 4) {
  if (Math.abs(img[i] - bgc[0]) + Math.abs(img[i + 1] - bgc[1]) + Math.abs(img[i + 2] - bgc[2]) > 24) ink++;
}
out.ruler = { pps: S.view.pxPerSec, ink, total, ratio: +(ink / total).toFixed(4), zoomLabel: T.els.zoomVal.textContent };

// 4) 内嵌歌词 + 密集渲染不报错
try {
  const emb = await MS.api.execute('lyrics.readEmbedded', { assetId: S.assets[0].id });
  out.lyrics = { ok: emb.ok, count: S.project.lyrics.length };
} catch (e) { out.lyrics = { err: String(e) }; }
T.draw();
await sleep(200);
out.canvasOk = !!T.ctx;

// 5) 准备：重置视图到 0，高倍率方便计算坐标
T.setZoom(46, 0);
T.scrollTo(0, 0);
T.buildTrackHeaders();
T.measureTracks();
T.draw();
await sleep(200);
const cv = T.els.canvas, cr = cv.getBoundingClientRect();
const resume0 = MS.audio.resume;
MS.audio.resume = () => Promise.resolve();
cv.setPointerCapture = () => {};
cv.releasePointerCapture = () => {};
const ev = (x, y, extra = {}) => ({ button: 0, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, pointerId: 77, clientX: cr.left + x, clientY: cr.top + y, preventDefault() {}, stopPropagation() {}, ...extra });

// 5a) Alt 拖动复制 -> 新音轨，原片段原地恢复
const clip0 = S.project.clips[0];
const tr0Id = clip0.trackId, start0 = clip0.start;
MS.app.setSelection('clip', [clip0.id], tr0Id);
T.measureTracks();
let rc0 = T.clipRect(clip0);
const cx0 = rc0.x + Math.min(rc0.w - 20, 60), cy0 = rc0.y + rc0.h * 0.6;
const nTrBefore = S.project.tracks.length, nClipsBefore = S.project.clips.length;
const beforeClipIds = new Set(S.project.clips.map((c) => c.id));
const beforeTrackIds = new Set(S.project.tracks.map((t) => t.id));
T.onPointerDown(ev(cx0, cy0, { altKey: true }));
T.onPointerMove(ev(cx0 + 70, cy0, { altKey: true }));
T.onPointerUp(ev(cx0 + 70, cy0, { altKey: true }));
await sleep(200);
const copiedClip = S.project.clips.find((c) => !beforeClipIds.has(c.id));
const copiedTrack = copiedClip && S.project.tracks.find((t) => t.id === copiedClip.trackId);
const srcTrackIdx = S.project.tracks.findIndex((t) => t.id === tr0Id);
out.altCopy = {
  tracksAdded: S.project.tracks.length - nTrBefore,
  clipsAdded: S.project.clips.length - nClipsBefore,
  origRestored: clip0.start === start0 && clip0.trackId === tr0Id,
  copyTrackId: copiedClip && copiedClip.trackId,
  copyTrackName: copiedTrack && copiedTrack.name,
  copyStart: copiedClip && copiedClip.start,
  newTrack: copiedClip && !beforeTrackIds.has(copiedClip.trackId),
  newTrackAfterSource: copiedClip && S.project.tracks.findIndex((t) => t.id === copiedClip.trackId) === srcTrackIdx + 1
};

// 5b) 普通拖动到另一条音频轨
T.buildTrackHeaders(); T.measureTracks(); T.draw();
await sleep(150);
const audioTris = S.project.tracks.map((t, i) => ({ t, i })).filter((x) => x.t.type === 'audio');
const srcTi = audioTris.findIndex((x) => x.t.id === clip0.trackId);
const dst = audioTris.find((x) => x.t.id !== clip0.trackId);
MS.app.setSelection('clip', [clip0.id], clip0.trackId);
rc0 = T.clipRect(clip0);
const cx1 = rc0.x + Math.min(rc0.w - 20, 50), cy1 = rc0.y + rc0.h * 0.6;
const dstY = T.tops[dst.i] + T.trackH[dst.i] * 0.6 - S.view.scrollY;
T.onPointerDown(ev(cx1, cy1));
T.onPointerMove(ev(cx1 + 30, dstY));
T.onPointerUp(ev(cx1 + 30, dstY));
await sleep(200);
out.crossTrack = { srcTrack: tr0Id, dstTrack: dst.t.id, nowTrack: clip0.trackId, moved: clip0.trackId === dst.t.id, startChanged: clip0.start !== start0 };

// 5c) 创建副本 -> 音频副本进入新音轨
const beforeDupTr = S.project.tracks.length, beforeDupClips = S.project.clips.length;
MS.app.setSelection('clip', [clip0.id], clip0.trackId);
const dup = MS.ops.duplicateSelection();
await sleep(150);
const dupClips = S.project.clips.filter((c) => c.id !== clip0.id && c.start === dup.start);
out.duplicate = { tracksAdded: S.project.tracks.length - beforeDupTr, clipsAdded: S.project.clips.length - beforeDupClips, dupId: dup && dup.id, dupTrack: dup && dup.trackId, onNewTrack: dup && dup.trackId !== clip0.trackId };

// 5d) 音轨头拖动排序：把当前第 2 条非歌词轨拖到第 1 条非歌词轨之前
T.buildTrackHeaders(); T.measureTracks(); T.draw();
await sleep(150);
const hr = T.els.headers.getBoundingClientRect();
const nonLyr = S.project.tracks.map((t, i) => ({ t, i })).filter((x) => x.t.type !== 'lyrics');
const dragTr = nonLyr[1].t, beforeOrder = S.project.tracks.map((t) => t.id);
const node = T.els.headersInner.querySelector(`.track-head[data-id="${dragTr.id}"]`);
const nameSpan = node && node.querySelector('.th-name');
const yStart = hr.top + (T.tops[nonLyr[1].i] - S.view.scrollY) + 24;
const yTarget = hr.top + (T.tops[nonLyr[0].i] - S.view.scrollY) + 3;
if (nameSpan) {
  nameSpan.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: hr.left + 60, clientY: yStart, pointerId: 61 }));
  window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: hr.left + 60, clientY: yTarget, pointerId: 61 }));
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: hr.left + 60, clientY: yTarget, pointerId: 61 }));
}
await sleep(200);
const afterOrder = S.project.tracks.map((t) => t.id);
out.reorder = { before: beforeOrder, after: afterOrder, moved: afterOrder.indexOf(dragTr.id) === 1 && afterOrder[0] === beforeOrder[0], name: dragTr.name, dropLineLeft: T.els.headers.querySelectorAll('.track-drop-line').length };

MS.audio.resume = resume0;
T.setZoom(7, 0);
T.scrollTo(0, 0);
T.buildTrackHeaders(); T.measureTracks(); T.draw();
if (MS.lyricEditor && MS.lyricEditor.render) MS.lyricEditor.render();
MS.app.clearSelection();
await sleep(300);
return out;