/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util;
const out = {};
for (let i = 0; i < 80; i++) { if (MS.state.project) break; await sleep(100); }
await sleep(400);
const snap = U.$('#btn-snap').getBoundingClientRect();
const add = U.$('#btn-add-track').getBoundingClientRect();
out.snap = { w: Math.round(snap.width), right: Math.round(snap.right), addLeft: Math.round(add.left), overlap: snap.right > add.left + 1, label: U.$('#snap-label').textContent };
// 打开应用接口面板
await MS.sheets.apiSheet();
await sleep(500);
const sheet = U.$('.sheet-layer:last-child .sheet') || U.$('.sheet');
out.sheet = { open: !!sheet, title: (U.$('.sheet-title') || {}).textContent || '', cmds: U.$$('.model-row').length, hasExample: !!U.$('textarea') };
out.sheetCmdsRows = U.$$('.model-row .mr-name').slice(0, 3).map((n) => n.textContent);
// 复制示例按钮（clipboard 可能受限，仅确认不抛错）
try { const ta = U.$('textarea'); out.examplePreview = (ta.value || '').split('\n').slice(0, 3); } catch (e) { out.exampleErr = String(e); }
await sleep(200);
// 关掉面板，打开设置 → 应用接口
const closeBtn = U.$('.sheet-foot .btn:not(.btn-primary)');
if (closeBtn) closeBtn.click();
await sleep(300);
out.sheetClosed = !U.$('.sheet-layer');
MS.sheets.settingsSheet('api');
await sleep(700);
out.settingsPane = { open: !!U.$('.sheet'), title: (U.$('.sp-title, .sheet-title') || {}).textContent || '', hasApiBtn: Array.from(document.querySelectorAll('.sheet button')).some((b) => /查看全部接口命令/.test(b.textContent)) };
return out;
