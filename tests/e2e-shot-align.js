/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const S = MS.state;
for (let i = 0; i < 80; i++) { if (S.project && S.assets.length) break; await sleep(100); }
await sleep(400);
MS.app.setTheme('dark');
const a = S.assets.find((x) => x.path) || S.assets[0];
MS.sheets.alignSheet(a && a.id);
await sleep(700);
// 切到批量页展示列表后再切回单曲（让布局都完成测量）
const segBtns = document.querySelectorAll('.sheet .seg button');
if (segBtns[1]) segBtns[1].click();
await sleep(300);
if (segBtns[0]) segBtns[0].click();
await sleep(500);
return { sheet: !!document.querySelector('.align-sheet'), title: (document.querySelector('.sheet-title') || {}).textContent };
