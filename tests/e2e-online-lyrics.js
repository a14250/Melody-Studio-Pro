/* eslint-disable */
/**
 * 在线歌词源（SPW-Lyrics 整合）渲染层 / API / UI / 对齐集成回归
 * 运行：xvfb-run -a ./node_modules/.bin/electron . --no-sandbox --disable-gpu --eval="$PWD/tests/e2e-online-lyrics.js" --delay=1200
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
const out = { errs: [] };
const call = async (name, args = {}) => {
  try { const r = await MS.api.execute(name, args); return r.ok ? { ok: true, r: r.result } : { ok: false, err: r.error }; }
  catch (e) { return { ok: false, err: String(e && e.message || e) }; }
};
try {
  for (let i = 0; i < 100; i++) { if (S.project) break; await sleep(100); }
  await sleep(300);
  out.listCount = (window.__msApiList() || []).length;

  // 0) SPW 离线打轴引擎状态（内嵌两个模型）
  const si = await call('lyrics.spwInfo');
  out.spwInfo = si.ok ? { ok: si.r.ok, available: si.r.available, mode: si.r.mode, totalModelMB: si.r.totalModelMB, models: si.r.models, reason: si.r.reason } : si;

  // 1) 源列表
  const src = await call('lyrics.onlineSources');
  out.sources = src.ok ? { count: src.r.count, lyricSourceCount: src.r.lyricSourceCount, available: src.r.sources.filter((x) => x.available).length, order: src.r.sources.map((x) => x.id) } : src;

  // 2) search（多源检索候选）
  const sr = await call('lyrics.onlineSearch', { title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000, limit: 3 });
  let picked = null;
  if (sr.ok) {
    const withPick = sr.r.results.filter((g) => g.autoPick && g.candidates && g.candidates.length);
    out.search = { ok: true, groups: sr.r.results.length, withPick: withPick.map((g) => g.source + ':' + g.count), best: withPick.length ? withPick[0].source : null };
    if (withPick.length) {
      const g = withPick.find((x) => x.source === 'lunabeat') || withPick[0];
      const c = g.candidates.find((x) => x.remoteId === g.autoPick.remoteId) || g.candidates[0];
      picked = { ...c, source: g.source };
    }
  } else out.search = sr;

  // 3) fetch（抓取选定候选并解码）
  if (picked) {
    const fr = await call('lyrics.onlineFetch', { candidate: picked, title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000 });
    out.fetch = fr.ok ? { ok: true, source: fr.r.source, found: fr.r.found, quality: fr.r.quality, lineCount: fr.r.lineCount, lrcHead: String(fr.r.lrc || '').split('\n').slice(0, 4), profile: fr.r.profile } : fr;
  } else out.fetch = { ok: false, err: 'no candidate from search' };

  // 4) resolve + apply
  await call('project.new', { force: true });
  await sleep(300);
  const rr = await call('lyrics.onlineResolve', { title: '晴天', artists: ['周杰伦'], album: '叶惠美', durationMs: 269000, apply: true });
  out.resolve = rr.ok ? { ok: true, found: rr.r.found, source: rr.r.source, quality: rr.r.quality, lineCount: rr.r.lineCount, match: rr.r.match, applied: rr.r.applied, count: rr.r.count, projectLyrics: (S.project.lyrics || []).length, metaSource: S.project.lyricMeta && S.project.lyricMeta.source, cached: rr.r.cached } : rr;
  out.lyricRows = U.$$('#lyric-rows .ly-row').length;
  out.crumb = (U.$('.bt-crumb') || {}).textContent || '';

  // 5) 对齐界面：在线歌词区块
  const base = 'samples/';
  await MS.ops.importPaths([base + '示例带歌词.flac']);
  await sleep(500);
  const asset = S.assets.find((a) => a.name.includes('示例带歌词')) || S.assets[S.assets.length - 1];
  MS.sheets.alignSheet(asset.id);
  await sleep(700);
  const sheetTxt = (U.$('.sheet') || {}).textContent || '';
  out.ui = {
    sheet: !!U.$('.align-sheet') || !!U.$('.sheet'),
    hasOnlineSection: /在线歌词源（SPW-Lyrics）/.test(sheetTxt),
    hasModeSelect: Array.from(document.querySelectorAll('.sheet select')).some((s) => Array.from(s.options).some((o) => o.value === 'auto' && /更优/.test(o.textContent || ''))),
    hasToggle: Array.from(document.querySelectorAll('.sheet .sw, .sheet [role=switch], .sheet input[type=checkbox]')).length
  };
  const closeBtn = U.$('.sheet-foot .btn:not(.btn-primary)') || Array.from(document.querySelectorAll('.sheet .icon-btn')).pop();
  if (closeBtn) closeBtn.click();
  await sleep(300);

  // 6) 对齐集成：无内嵌歌词的 晴天 音频 + 在线歌词（lunabeat）+ fake whisper ASR
  S.settings.asr.exePath = '/tmp/fake-whisper-online.sh';
  S.settings.asr.modelPath = '/tmp/fake-ggml.bin';
  await MS.ops.importPaths(['/tmp/mspro-qingtian.wav']);
  await sleep(500);
  const qAsset = S.assets.find((a) => a.name.includes('mspro-qingtian')) || S.assets[S.assets.length - 1];
  const ar = await call('lyrics.align', { assetId: qAsset.id, apply: false, language: 'zh', prompt: '晴天 周杰伦', onlineLyrics: true, onlineMode: 'auto', onlineSources: ['lunabeat', 'amll', 'qq', 'kugou'], onlineCache: true, onlineTimeoutMs: 25000 });
  out.align = ar.ok ? {
    ok: true, n: ar.r.lines.length, usedEmbedded: ar.r.usedEmbedded, embeddedSource: ar.r.embeddedSource, onlineSource: ar.r.onlineSource,
    online: ar.r.stats && ar.r.stats.online, warnings: ar.r.stats && ar.r.stats.warnings,
    firstLines: ar.r.lines.slice(0, 3).map((l) => [l.start, l.end, l.text])
  } : ar;
  // 7) 对齐关闭在线歌词（应走 ASR）
  const ar2 = await call('lyrics.align', { assetId: qAsset.id, apply: false, language: 'zh', prompt: '晴天 周杰伦', onlineLyrics: false });
  out.alignOff = ar2.ok ? { ok: true, n: ar2.r.lines.length, usedEmbedded: ar2.r.usedEmbedded, embeddedSource: ar2.r.embeddedSource, onlineEnabled: ar2.r.stats && ar2.r.stats.online && ar2.r.stats.online.enabled } : ar2;
  S.settings.asr.exePath = '';
  S.settings.asr.modelPath = '';
} catch (e) { out.errs.push(String(e && e.stack || e)); }
return out;