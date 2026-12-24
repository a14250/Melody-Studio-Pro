/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
for (let i = 0; i < 60; i++) { if (S.project && S.assets.length >= 2 && S.assets.every((a) => !a.missing && a.duration > 0)) break; await sleep(100); }
await sleep(400);
MS.app.setTheme('dark');
MS.timeline.setPlayhead(17.6, { noSnap: true, reveal: false });
S.project.loop.enabled = true;
await sleep(200);
MS.stage.open();
await sleep(1100);
return { stage: !!U.$('.stage'), cur: (U.$('#stage-lines') || {}).textContent ? '' : (U.$('.stage') || {}).className };
