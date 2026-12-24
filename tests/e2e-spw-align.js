/* eslint-disable */
/**
 * SPW 离线 AI 打轴（engine:"spw"）渲染层 / API / 对齐集成回归（使用假 CLI，验证行映射、行尾推算、stats 与批量透传）
 * 运行：PATH=/tmp/fake-spw-bin:$PATH xvfb-run -a ./node_modules/.bin/electron . --no-sandbox --disable-gpu --eval="$PWD/tests/e2e-spw-align.js" --delay=1200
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
  const si = await call('lyrics.spwInfo');
  out.spwInfo = si.ok ? { ok: si.r.ok, available: si.r.available, mode: si.r.mode } : si;
  await call('project.new', { force: true });
  await sleep(200);
  const base = 'samples/';
  await MS.ops.importPaths([base + '示例带歌词.flac']);
  await sleep(600);
  const asset = S.assets.find((a) => a.name.includes('示例带歌词')) || S.assets[S.assets.length - 1];
  // 对齐面板：对齐引擎下拉应包含 whisper 与 spw
  MS.sheets.alignSheet(asset.id);
  await sleep(500);
  const engSel = Array.from(document.querySelectorAll('.sheet select')).find((s) => Array.from(s.options).some((o) => o.value === 'spw'));
  out.ui = engSel ? { found: true, values: Array.from(engSel.options).map((o) => o.value), spwLabel: (Array.from(engSel.options).find((o) => o.value === 'spw') || {}).textContent || '' } : { found: false };
  const closeBtn = U.$('.sheet-foot .btn:not(.btn-primary)') || Array.from(document.querySelectorAll('.sheet .icon-btn')).pop();
  if (closeBtn) closeBtn.click();
  await sleep(200);
  const ar = await call('lyrics.align', { assetId: asset.id, engine: 'spw', apply: false, onlineLyrics: false });
  if (ar.ok) {
    const r = ar.r;
    out.align = {
      ok: true, n: r.lines.length, usedEmbedded: r.usedEmbedded, embeddedSource: r.embeddedSource,
      vias: Array.from(new Set((r.via || []).map((v) => v))),
      spw: r.stats && r.stats.spw, matched: r.stats && r.stats.matched, asrModel: r.stats && r.stats.asr && r.stats.asr.model,
      lines: r.lines.slice(0, 5).map((l) => ({ start: l.start, end: l.end, text: l.text })),
      ends: r.lines.map((l) => ({ s: l.start, e: l.end })),
      warnings: r.stats && r.stats.warnings
    };
  } else out.align = ar;
  // 批量模式透传 engine:'spw'
  const br = await call('lyrics.alignBatch', { assetIds: [asset.id], engine: 'spw', onlineLyrics: false, includeLines: false });
  out.batch = br.ok ? { ok: true, total: br.r.total, okCount: br.r.okCount, results: (br.r.results || []).map((x) => ({ ok: x.ok, n: x.lines ? x.lines.length : undefined, via: x.via, spw: x.stats && x.stats.spw })) } : br;
  // 无歌词素材（伴奏）且关闭在线 -> NO_LYRICS
  await MS.ops.importPaths([base + '示例伴奏.wav']);
  await sleep(500);
  const acc = S.assets.find((a) => a.name.includes('示例伴奏')) || S.assets[S.assets.length - 1];
  const nr = await call('lyrics.align', { assetId: acc.id, engine: 'spw', apply: false, onlineLyrics: false });
  out.noLyrics = nr.ok ? { ok: true, unexpected: true } : { ok: false, code: nr.err && nr.err.code, message: nr.err && nr.err.message };
} catch (e) { out.errs.push(String(e && e.stack || e)); }
return out;
