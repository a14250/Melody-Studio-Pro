/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const S = MS.state, T = MS.timeline;
for (let i = 0; i < 80; i++) { if (S.project && T && T.els && T.els.canvas) break; await sleep(100); }
await sleep(600);
MS.app.setTheme('dark');
await sleep(200);
const out = {};
const base = 'samples/';
await MS.ops.importPaths([base + '示例带歌词.flac']);
await sleep(400);
S.view.snap = true;
T.setZoom(90, 0); T.scrollTo(0, 0); T.draw();
await sleep(200);
S.project.markers = [{ id: 'mk_test', time: 5.13, name: '测试标记', color: '#ff453a' }];
T.setPlayhead(8.0, { reveal: false });
await sleep(100);
const cv = T.els.canvas;
cv.setPointerCapture = () => {}; cv.releasePointerCapture = () => {};
const rect = cv.getBoundingClientRect();
const clip = S.project.clips[0];
const tr = S.project.tracks.find((t) => t.id === clip.trackId);
const ti = S.project.tracks.indexOf(tr);
const yMid = rect.top + T.tops[ti] - S.view.scrollY + T.trackH[ti] / 2;
const pe = (type, t, id, extra) => cv.dispatchEvent(new PointerEvent(type, Object.assign({ bubbles: true, button: 0, pointerId: id, clientX: rect.left + T.xOf(t), clientY: yMid }, extra || {})));
const sleep0 = () => new Promise((r) => setTimeout(r, 60));

// 1) 片段移动：拖到接近播放头 8.0 的位置（8-0.07） => 磁吸到 8.0
pe('pointerdown', 2, 21); await sleep0();
pe('pointermove', 2 + 8 - 0.07, 21); await sleep0();
out.moveSnap = { start: clip.start, guide: T.drag && T.drag.snapGuide };
pe('pointerup', 2 + 8 - 0.07, 21); await sleep0();
out.moveAfter = clip.start;

// 2) 片段右裁剪：拖到接近标记 5.13+clip幅宽? 先把片段挪回0再裁到12.15附近
// 直接把片段放回 start=0 并加一个标记 12.15
clip.start = 0; S.project.markers.push({ id: 'mk_2', time: 12.15, name: '裁点', color: '#30d158' });
T.setPlayhead(18.0, { reveal: false });
clip.duration = 20; T.draw(); await sleep0();
const r2 = T.clipRect(clip); const yRight = rect.top + r2.y + r2.h / 2;
const pe2 = (type, clientX, id, extra) => cv.dispatchEvent(new PointerEvent(type, Object.assign({ bubbles: true, button: 0, pointerId: id, clientX, clientY: yRight }, extra || {})));
pe2('pointerdown', rect.left + T.xOf(20) - 1, 22); await sleep0();
pe2('pointermove', rect.left + T.xOf(12.15 - 0.06), 22); await sleep0();
out.trimSnap = { dur: clip.duration, guide: T.drag && T.drag.snapGuide };
pe2('pointerup', rect.left + T.xOf(12.15 - 0.06), 22); await sleep0();
out.trimAfter = clip.duration;

// 3) 歌词行移动：从 8.0–13.0 拖到 5.13 附近应吸附标记 5.13
S.project.lyrics = [{ id: 'ly_test', start: 8.0, end: 13.0, text: '磁吸测试歌词行', trans: '' }];
T.measureTracks(); T.buildTrackHeaders(); T.draw(); await sleep(120);
if (MS.lyricEditor && MS.lyricEditor.render) MS.lyricEditor.render();
const t0 = S.project.tracks.findIndex((t) => t.type === 'lyrics');
const yLyr = rect.top + T.tops[t0] - S.view.scrollY + T.trackH[t0] / 2;
const pe3 = (type, t, id, extra) => cv.dispatchEvent(new PointerEvent(type, Object.assign({ bubbles: true, button: 0, pointerId: id, clientX: rect.left + T.xOf(t), clientY: yLyr }, extra || {})));
const ly = S.project.lyrics[0];
pe3('pointerdown', 10, 23); await sleep0();
pe3('pointermove', 10 + (5.13 - 0.05 - 8), 23); await sleep0();
out.lyricSnap = { start: ly.start, end: ly.end, guide: T.drag && T.drag.snapGuide };
pe3('pointerup', 10 + (5.13 - 0.05 - 8), 23); await sleep0();
out.lyricAfter = { start: ly.start, end: ly.end };

// 4) Shift 绕过磁吸
const beforeShift = ly.start;
pe3('pointerdown', ly.start + 1, 24); await sleep0();
pe3('pointermove', ly.start + 1 + 0.07, 24, { shiftKey: true }); await sleep0();
out.shift = { moved: ly.start - beforeShift, guide: T.drag && T.drag.snapGuide };
pe3('pointerup', ly.start + 1 + 0.07, 24, { shiftKey: true }); await sleep0();

// 5) 吸附关闭时回落网格 / 无参考线
S.view.snap = false;
pe('pointerdown', 2, 25); await sleep0();
pe('pointermove', 9.0, 25); await sleep0();
out.snapOff = { start: S.project.clips[0].start, guide: T.drag && T.drag.snapGuide };
pe('pointerup', 9.0, 25); await sleep0();
out.targets = T.snapTargets(new Set(), null).slice(0, 12);
return out;
