/* eslint-disable */
// 2.3.2 回归：V0 脏标题清理 + 导入自动填右侧歌曲信息 + 全自动对齐默认 + 人声/伴奏独立音量 + API stems.separate
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
const base = 'samples/';
const srcFlac = base + '示例带歌词.flac';
const dir = '/tmp/mspro-fix6';
const out = { checks: {}, errs: [] };
const call = async (name, args = {}) => {
  try { const r = await MS.api.execute(name, args); return r.ok ? { ok: true, r: r.result } : { ok: false, err: r.error }; }
  catch (e) { return { ok: false, err: { code: e.code, message: String(e && e.message || e) } }; }
};
const inputByPlaceholder = (ph) => Array.from(document.querySelectorAll('#inv-body input, #insp-body input, #inspector input')).find((i) => i.placeholder === ph);
try {
  for (let i = 0; i < 100; i++) { if (S.project) break; await sleep(100); }
  await sleep(400);
  await window.api.mkdir(dir);
  for (const f of ['dirty.flac', 'auto.flac']) { try { await window.api.deleteFile(dir + '/' + f); } catch {} }

  // 1) 导入带 (V0) 脏标题的音频：自动清理并填入右侧「工程 · 歌曲信息」
  await call('project.new', { force: true });
  await sleep(250);
  const dirty = dir + '/dirty.flac';
  await window.api.copyFile(srcFlac, dirty);
  const dw = await window.api.tags.write(dirty, dirty, { title: 'BY2 - 凑热闹 (V0)', artist: 'By2', album: '成人礼', lyrics: { lrc: '[00:01.00]第一行歌词\n[00:02.00]第二行歌词\n[00:03.00]第三行歌词\n[00:04.00]第四行歌词' } });
  const beforeTags = await window.api.tags.read(dirty);
  await MS.ops.importPaths([dirty]);
  await sleep(350);
  const asset = S.assets.find((a) => a.path === dirty) || S.assets[S.assets.length - 1];
  const titleInp = inputByPlaceholder('歌曲标题'), artistInp = inputByPlaceholder('演唱者 / 艺人'), albumInp = inputByPlaceholder('专辑名');
  const step1 = {
    importRes: dw && dw.ok, beforeTitle: beforeTags && beforeTags.tags && beforeTags.tags.title,
    meta: { title: S.project.meta.title, artist: S.project.meta.artist, album: S.project.meta.album },
    projectName: S.project.name, assetName: asset && asset.name,
    inspectorTab: S.ui.inspectorTab, uiTitle: titleInp ? titleInp.value : null, uiArtist: artistInp ? artistInp.value : null, uiAlbum: albumInp ? albumInp.value : null
  };
  step1.pass = step1.beforeTitle === 'BY2 - 凑热闹 (V0)' && step1.meta.title === '凑热闹' && step1.meta.artist === 'By2' && step1.meta.album === '成人礼' && step1.projectName === '凑热闹' && asset && !/\(V0\)/i.test(asset.name) && step1.inspectorTab === 'project' && step1.uiTitle === '凑热闹' && step1.uiArtist === 'By2' && step1.uiAlbum === '成人礼';
  out.checks.autofill = step1;

  // 2) 元信息工具：V0 清理 / 在线信息只补空不覆盖
  const M = MS.meta;
  const parsed = M.splitArtistTitle('BY2 - 凑热闹 (V0)', 'By2');
  const parsed2 = M.splitArtistTitle('周杰伦 - 晴天（V0）', '');
  const parsed3 = M.splitArtistTitle('[V0] 稻香', '');
  const online = M.fromOnline({ found: true, candidate: { title: '凑热闹', artists: ['BY2'], album: '成人礼' }, metadata: { date: '2009-02-12', cover_url: 'https://example.com/c.jpg' }, sourceName: 'test' });
  const target = { title: '已手填标题', artist: '', album: '' };
  const changed = M.mergeInto(target, online, { onlyEmpty: true });
  const changed2 = M.mergeInto(target, { title: '不该覆盖', artist: '在线歌手', album: '成人礼', year: '2009', genre: '流行' }, { onlyEmpty: true });
  out.checks.metaClean = { parsed, parsed2, parsed3, target, changed, changed2 };
  out.checks.metaClean.pass = parsed.title === '凑热闹' && parsed.artist === 'By2' && parsed2.title === '晴天' && parsed2.artist === '周杰伦' && parsed3.title === '稻香' && target.title === '已手填标题' && target.artist === 'BY2' && target.album === '成人礼' && target.year === '2009' && target.genre === '流行' && changed.includes('year') && changed2.length === 1 && changed2[0] === 'genre';

  // 3) 对齐面板默认全自动（SPW），点击「全自动对齐」一次性完成：载入歌词 + 清理写回 + 填右侧 + 生成人声/伴奏轨
  MS.sheets.alignSheet(asset.id);
  await sleep(600);
  const sheetTxt = (U.$('.sheet') || {}).textContent || '';
  const engSel = Array.from(document.querySelectorAll('.sheet select')).find((s) => Array.from(s.options).some((o) => o.value === 'spw'));
  const go = U.$('#align-go');
  const uiBefore = { sheet: !!U.$('.align-sheet'), engine: engSel ? engSel.value : null, goText: go ? go.textContent.trim() : '', defaultSpw: engSel ? engSel.value === 'spw' : false, hasAutoDesc: /全自动对齐|全自动批量对齐/.test(sheetTxt) };
  if (go) go.click();
  let done = false, lastProg = '';
  for (let i = 0; i < 200; i++) {
    await sleep(150);
    lastProg = (U.$('.ep-label') || {}).textContent || '';
    if (/全自动完成|已写回原文件|全自动打轴完成/.test(lastProg)) { done = true; break; }
    if (/对齐失败|写回失败/.test(lastProg)) break;
  }
  await sleep(400);
  const afterTracks = S.project.tracks.map((t) => ({ id: t.id, name: t.name, type: t.type, stem: t.stem || null, stemSource: t.stemSource || null, volume: t.volume }));
  const vocalTr = S.project.tracks.find((t) => t.stem === 'vocals');
  const accTr = S.project.tracks.find((t) => t.stem === 'accompaniment');
  const dirtyTagsAfter = await window.api.tags.read(dirty);
  const bakAfter = await window.api.exists(dirty + '.bak');
  const step3 = {
    uiBefore, lastProg, done,
    lyrics: S.project.lyrics.length,
    meta: { title: S.project.meta.title, artist: S.project.meta.artist, album: S.project.meta.album },
    projectName: S.project.name,
    tracks: afterTracks,
    clips: S.project.clips.map((c) => ({ trackId: c.trackId, name: c.name, assetId: c.assetId, duration: c.duration })),
    tagsAfter: dirtyTagsAfter && dirtyTagsAfter.tags, hasLyrics: dirtyTagsAfter && dirtyTagsAfter.hasLyrics, bakAfter,
    chips: U.$$('.align-chip').map((x) => x.textContent),
    inspectorTab: S.ui.inspectorTab,
    uiTitle: (inputByPlaceholder('歌曲标题') || {}).value, uiArtist: (inputByPlaceholder('演唱者 / 艺人') || {}).value, uiAlbum: (inputByPlaceholder('专辑名') || {}).value
  };
  step3.pass = !!(uiBefore.sheet && uiBefore.defaultSpw && uiBefore.goText === '全自动对齐' && done && S.project.lyrics.length >= 3 && step3.meta.title === '凑热闹' && step3.meta.artist === 'By2' && step3.meta.album === '成人礼' && step3.projectName === '凑热闹' && dirtyTagsAfter && dirtyTagsAfter.tags && dirtyTagsAfter.tags.title === '凑热闹' && dirtyTagsAfter.tags.artist === 'By2' && dirtyTagsAfter.tags.album === '成人礼' && dirtyTagsAfter.hasLyrics && !bakAfter && vocalTr && accTr && S.project.clips.some((c) => c.trackId === vocalTr.id) && S.project.clips.some((c) => c.trackId === accTr.id) && !S.project.tracks.some((t) => t.name === '人声 / 伴奏') && step3.uiTitle === '凑热闹' && step3.uiArtist === 'By2' && step3.uiAlbum === '成人礼');
  out.checks.fullAutoUI = step3;

  // 4) 混音台：人声 / 伴奏各自独立通道条，推子可分别调节音量
  const doneBtn = Array.from(U.$$('.sheet-foot .btn')).find((b) => /完成|关闭/.test(b.textContent || ''));
  if (doneBtn) doneBtn.click();
  await sleep(300);
  MS.app.openBottom('mixer');
  await sleep(500);
  if (MS.mixer && MS.mixer.render) MS.mixer.render();
  await sleep(250);
  const stemsBtn = U.$('#mixer-split-stems');
  const strips = Array.from(document.querySelectorAll('#mixer-wrap .mixer-strip'));
  const stripNames = strips.map((s) => (s.querySelector('.ms-name') || {}).textContent || '');
  const vStrip = vocalTr && strips.find((s) => s.dataset.id === vocalTr.id);
  const aStrip = accTr && strips.find((s) => s.dataset.id === accTr.id);
  const vFader = vStrip && vStrip.querySelector('.ms-fader input');
  const aFader = aStrip && aStrip.querySelector('.ms-fader input');
  let vChanged = false, aChanged = false;
  if (vFader && aFader) {
    vFader.value = '0.45'; vFader.dispatchEvent(new Event('input', { bubbles: true })); vFader.dispatchEvent(new Event('change', { bubbles: true }));
    aFader.value = '1.25'; aFader.dispatchEvent(new Event('input', { bubbles: true })); aFader.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(150);
    vChanged = Math.abs((vocalTr.volume || 0) - 0.45) < 0.01;
    aChanged = Math.abs((accTr.volume || 0) - 1.25) < 0.01;
  }
  const vDb = vStrip ? (vStrip.querySelector('.ms-db') || {}).textContent : '';
  const aDb = aStrip ? (aStrip.querySelector('.ms-db') || {}).textContent : '';
  out.checks.mixerStems = { stemsBtn: !!stemsBtn, stripNames, vFader: !!vFader, aFader: !!aFader, vChanged, aChanged, vDb, aDb, vVol: vocalTr && vocalTr.volume, aVol: accTr && accTr.volume };
  out.checks.mixerStems.pass = !!(stemsBtn && stripNames.includes('人声') && stripNames.includes('伴奏') && vFader && aFader && vChanged && aChanged && vDb !== aDb);

  // 5) API：stems.separate 已注册 + lyrics.autoAlign 单曲全自动（清理写回 + 元信息 + 独立音轨）
  const list = window.__msApiList() || [];
  const hasStems = list.some((c) => (c.name || c) === 'stems.separate');
  await call('project.new', { force: true });
  await sleep(250);
  const autoFlac = dir + '/auto.flac';
  await window.api.copyFile(srcFlac, autoFlac);
  await window.api.tags.write(autoFlac, autoFlac, { title: 'BY2 - 凑热闹 (V0)', artist: 'By2', album: '成人礼', lyrics: { lrc: '[00:01.00]第一行歌词\n[00:02.00]第二行歌词\n[00:03.00]第三行歌词\n[00:04.00]第四行歌词' } });
  const aa = await call('lyrics.autoAlign', { path: autoFlac, writeBack: true, onlineLyrics: false, onlineMeta: false, separateStems: true, apply: true, includeLines: true });
  await sleep(400);
  const r = aa.ok ? aa.r : null;
  const autoTags = await window.api.tags.read(autoFlac);
  const autoTracks = S.project.tracks.map((t) => ({ name: t.name, stem: t.stem || null, volume: t.volume }));
  const aaStemApi = await call('stems.separate', { path: autoFlac });
  out.checks.autoAlignApi = {
    count: list.length, hasStems, ok: !!(aa.ok && r), engine: r && r.engine, aaErr: aa.err || null, firstErr: r && r.results && r.results[0] ? { ok: r.results[0].ok, error: r.results[0].error, code: r.results[0].code } : null,
    meta: { title: S.project.meta.title, artist: S.project.meta.artist, album: S.project.meta.album },
    projectName: S.project.name, lyrics: S.project.lyrics.length, tracks: autoTracks,
    stems: r && r.stems ? { ok: r.stems.ok, vocals: r.stems.vocals, accompaniment: r.stems.accompaniment, tracks: r.stems.tracks } : null,
    writeBack: r && r.writeBack ? { ok: r.writeBack.ok, verified: r.writeBack.verified, title: r.writeBack.tags && r.writeBack.tags.title, artist: r.writeBack.tags && r.writeBack.tags.artist, album: r.writeBack.tags && r.writeBack.tags.album } : null,
    tagsAfter: autoTags && autoTags.tags, hasLyrics: autoTags && autoTags.hasLyrics,
    stemApi: aaStemApi.ok ? { ok: aaStemApi.r.ok, already: aaStemApi.r.already, tracks: aaStemApi.r.tracks } : aaStemApi
  };
  out.checks.autoAlignApi.pass = !!(aa.ok && r && r.ok && r.engine === 'spw' && S.project.meta.title === '凑热闹' && S.project.meta.artist === 'By2' && S.project.meta.album === '成人礼' && S.project.name === '凑热闹' && S.project.lyrics.length >= 3 && autoTracks.some((t) => t.name === '人声' && t.stem === 'vocals') && autoTracks.some((t) => t.name === '伴奏' && t.stem === 'accompaniment') && r.writeBack && r.writeBack.ok && r.writeBack.verified && autoTags.tags.title === '凑热闹' && autoTags.tags.artist === 'By2' && autoTags.tags.album === '成人礼' && autoTags.hasLyrics && hasStems && aaStemApi.ok && aaStemApi.r.ok);

} catch (e) { out.errs.push(String(e && e.stack || e)); }
out.pass = Object.values(out.checks).every((c) => c && c.pass) && out.errs.length === 0;
return out;