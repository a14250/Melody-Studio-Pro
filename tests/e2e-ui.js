/* eslint-disable */
// UI 面板回归：逐个打开全部 Sheet / 舞台 / 标签页，捕获构建期异常；不修改示例工程
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
const out = { sheets: {} };
for (let i = 0; i < 60; i++) { if (S.project && S.assets.length >= 2 && S.assets.every((a) => !a.missing && a.duration > 0)) break; await sleep(100); }
await sleep(500);

const closeSheets = async () => {
  for (let i = 0; i < 4; i++) {
    const btn = document.querySelector('#overlay-root .sheet .sheet-close');
    if (!btn) break;
    btn.click(); await sleep(240);
  }
};
async function probe(name, fn, extra) {
  const r = { ok: false };
  try {
    const ret = await fn();
    if (ret !== undefined) r.ret = ret;
    await sleep(extra || 520);
    const el = U.$('#overlay-root .sheet');
    r.opened = !!el;
    if (el) {
      r.title = (el.querySelector('.sheet-title') || {}).textContent || '';
      r.buttons = Array.from(el.querySelectorAll('.sheet-foot button')).map((b) => b.textContent);
      r.textLen = (el.innerText || '').length;
      r.cards = el.querySelectorAll('.exp-card').length;
    }
    r.ok = !!el;
  } catch (e) { r.err = String(e && e.stack || e); }
  await closeSheets();
  out.sheets[name] = r;
}

await probe('readEmbedded', () => MS.sheets.readEmbeddedSheet(), 800);
await probe('writeBack', () => MS.sheets.writeBackSheet(), 900);
await probe('export', () => MS.sheets.exportSheet(), 700);
await probe('settings-appearance', () => MS.sheets.settingsSheet('appearance'));
await probe('settings-asr', () => MS.sheets.settingsSheet('asr'), 700);
await probe('settings-shortcuts', () => MS.sheets.settingsSheet('shortcuts'), 600);
await probe('shift', () => MS.sheets.shiftSheet());
await probe('lyricStyle', () => MS.sheets.lyricStyleSheet());
await probe('asr', () => MS.sheets.asrSheet(), 900);
await probe('clip', () => MS.sheets.clipSheet(S.project.clips[0]), 700);
await probe('newGroup', () => MS.sheets.newGroupSheet(S.project.tracks[1].id));
await probe('snapshots', () => MS.projectIO.snapshotsSheet(), 700);
await probe('cmdk', () => MS.menus.openCommandPalette(), 500);

// 歌词舞台
try {
  MS.stage.open(); await sleep(600);
  const st = U.$('.stage');
  out.stage = { exists: !!st, cls: st ? st.className : '', lines: st ? st.querySelectorAll('.st-line, .stage-line, .sl-line').length : 0, title: (U.$('#stage-title') || {}).textContent };
  const c = U.$('#stage-close'); if (c) c.click(); await sleep(300);
} catch (e) { out.stage = { err: String(e && e.stack || e) }; }

// 菜单逐个打开
const menuStates = {};
for (const key of ['file', 'edit', 'track', 'effect', 'lyrics', 'view', 'settings']) {
  try {
    const btn = U.$(`.menubar-item[data-menu="${key}"]`);
    btn.click(); await sleep(200);
    const menus = U.$$('.menubar-menu, .popover-menu, .menu');
    menuStates[key] = { opened: menus.length > 0, items: menus.length ? menus[0].querySelectorAll('.menu-item, .mi').length : 0, text: menus.length ? menus[0].innerText.slice(0, 60).replace(/\s+/g, ' ') : '' };
    MS.closeMenus && MS.closeMenus(); await sleep(150);
  } catch (e) { menuStates[key] = { err: String(e) }; }
}
out.menus = menuStates;

// 快捷键（模拟按键：空格 → 播放/暂停；Ctrl+E 分割）
try {
  const kd = (code, key, extra) => window.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ code, key, bubbles: true, cancelable: true }, extra || {})));
  kd('Space', ' '); await sleep(500);
  const playing = S.playing;
  kd('Space', ' '); await sleep(250);
  out.shortcuts = { spacePlayed: playing, spaceStopped: !S.playing };
} catch (e) { out.shortcuts = { err: String(e) }; }

// 主题切换
try {
  MS.app.setTheme('light'); await sleep(500);
  out.lightTheme = { attr: document.documentElement.dataset.theme, bodyBg: getComputedStyle(document.body).backgroundColor };
  MS.app.setTheme('dark'); await sleep(300);
  out.darkTheme = { attr: document.documentElement.dataset.theme };
} catch (e) { out.lightTheme = { err: String(e) }; }

// 关闭工程 / 重新打开前的状态：保存路径等
out.state = { dirty: S.dirty, tab: S.ui.bottomTab, insp: S.ui.inspectorTab, theme: S.settings.theme };
out.errors = (window.__errors || []).slice(0, 10);
return out;