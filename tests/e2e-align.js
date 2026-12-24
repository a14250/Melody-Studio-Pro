/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
const out = { errs: [] };
for (let i = 0; i < 80; i++) { if (S.project) break; await sleep(100); }
await sleep(300);
const base = 'samples/';
S.settings.asr.exePath = '/tmp/fake-whisper-align';
S.settings.asr.modelPath = '';
try {
  await MS.ops.importPaths([base + '示例带歌词.flac']);
  const asset = S.assets.find((a) => a.name.includes('示例带歌词')) || S.assets[S.assets.length - 1];
  // 1) API 单曲对齐（不写入工程）
  const r = await MS.api.execute('lyrics.align', { assetId: asset.id, apply: false, language: 'zh' });
  out.api = r.ok ? { ok: true, n: r.result.lines.length, matched: r.result.stats.matched, local: r.result.stats.localReAsr, emb: r.result.stats.embeddedTimeline, snap: r.result.stats.snap, via: r.result.via, lines: r.result.lines.map((l) => [l.start, l.end, l.text]) } : { ok: false, err: r.error };
  // 2) API 批量（导出 LRC）
  const br = await MS.api.execute('lyrics.alignBatch', { assetIds: [asset.id], outDir: '/tmp/mspro-align-lrc', includeLines: false, language: 'zh' });
  out.batch = br.ok ? { ok: true, total: br.result.total, succeeded: br.result.succeeded, lrc: br.result.results[0].lrcPath, exists: br.result.results[0].lrcPath ? await window.api.exists(br.result.results[0].lrcPath) : false } : { ok: false, err: br.error };
  // 3) UI 面板流程（打开 → 开始对齐 → 预览 → 应用）
  S.project.lyrics = [];
  MS.sheets.alignSheet(asset.id);
  await sleep(700);
  out.ui = { sheet: !!U.$('.align-sheet'), title: (U.$('.sheet-title') || {}).textContent || '', go: !!U.$('#align-go'), toolbarBtn: !!U.$('#ly-align') };
  // 2.3.2 起面板默认 SPW 全自动；这里切到 Whisper 手动预览模式验证「预览 → 应用到歌词轨道」流程
  const engSel = Array.from(document.querySelectorAll('.sheet select')).find((s2) => Array.from(s2.options).some((o) => o.value === 'whisper'));
  if (engSel) { engSel.value = 'whisper'; engSel.dispatchEvent(new Event('change')); await sleep(150); }
  out.ui.defaultEngine = 'spw';
  out.ui.manualSelected = engSel ? engSel.value === 'whisper' : false;
  const go = U.$('#align-go');
  if (go) {
    go.click();
    let done = false;
    for (let i = 0; i < 200; i++) {
      await sleep(150);
      const foot = U.$('.sheet-foot');
      if (foot && /应用到歌词轨道/.test(foot.textContent || '')) { done = true; break; }
      const lab = U.$('.ep-label');
      if (lab && /对齐失败/.test(lab.textContent || '')) break;
    }
    out.ui.done = done;
    out.ui.previewRows = U.$$('.align-preview .align-row').length;
    out.ui.chips = U.$$('.align-chip').map((x) => x.textContent);
    out.ui.progress = (U.$('.ep-label') || {}).textContent || '';
    if (done) {
      const applyBtn = Array.from(U.$$('.sheet-foot .btn')).find((b) => /应用/.test(b.textContent || ''));
      if (applyBtn) applyBtn.click();
      await sleep(500);
      out.ui.applied = S.project.lyrics.length;
      out.ui.metaSource = S.project.lyricMeta && S.project.lyricMeta.source;
      out.ui.firstLine = S.project.lyrics[0] ? [S.project.lyrics[0].start, S.project.lyrics[0].end, S.project.lyrics[0].text] : null;
    }
  }
} catch (e) { out.errs.push(String(e && e.stack || e)); }
S.settings.asr.exePath = '';
return out;
