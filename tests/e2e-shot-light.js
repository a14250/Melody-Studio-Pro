/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
for (let i = 0; i < 60; i++) { if (S.project && S.assets.length >= 2 && S.assets.every((a) => !a.missing && a.duration > 0)) break; await sleep(100); }
await sleep(300);
MS.app.setTheme('light');
// 选中伴奏片段打开检查器片段页 + 播放头放到副歌
const c = S.project.clips[0];
MS.app.selectTrack(c.trackId, { silent: true }); MS.app.setSelection('clip', [c.id], c.trackId);
MS.timeline.setPlayhead(17.6, { noSnap: true, reveal: true });
await sleep(700);
return { theme: document.documentElement.dataset.theme, insp: S.ui.inspectorTab };
