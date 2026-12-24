/* eslint-disable */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state, A = MS.audio;
const out = { errs: [] };
for (let i = 0; i < 80; i++) { if (S.project) break; await sleep(100); }
await sleep(300);
// 用假 whisper 可执行文件驱动真实 IPC 链路（模型用内置 Base，exe 用 /tmp/fake-whisper）
S.settings.asr.exePath = '/tmp/fake-whisper';
S.settings.asr.modelPath = '';
const orig = S.settings.asr.exePath;
try {
  const base = 'samples/';
  await MS.ops.importPaths([base + '示例带歌词.flac']);
  const asset = S.assets[0];
  await A.loadAsset(asset);
  // 1) 直接调用 runASR
  const r = await MS.app.runASR(asset, { language: 'zh', prompt: '测试' });
  out.runRes = { ok: r.ok, err: r.error || '', lines: (r.lines || []).length };
  out.asrState = { running: S.asr.running, percent: S.asr.percent };
  // 2) 走完整 ASR 面板流程
  S.project.lyrics = [];
  MS.app.touch && MS.app.touch();
  MS.sheets.asrSheet(asset.id);
  await sleep(700);
  const btn = U.$('.sheet-foot #asr-go, .sheet #asr-go');
  out.btn = !!btn;
  if (btn) {
    btn.click();
    await sleep(1200);
    out.afterLyrics = S.project.lyrics.map((l) => ({ t: l.text, s: l.start, e: l.end }));
    out.progress = (U.$('.ep-label') || {}).textContent || '';
    out.sheetStillOpen = !!U.$('.sheet-layer');
    const rows = U.$$('#lyric-rows .ly-row').length;
    out.rows = rows;
  }
} catch (e) { out.errs.push(String(e && e.stack || e)); }
S.settings.asr.exePath = '';
return out;
