/* eslint-disable */
// 回归：写回保留歌曲属性 / 混音台通道条布局 / 拖动播放轴自动跟随 / 清空歌词入口 / SPW 全自动打轴+写回
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = MS.util, S = MS.state;
const base = 'samples/';
const srcFlac = base + '示例带歌词.flac';
const dir = '/tmp/mspro-fix5';
const out = { checks: {}, errs: [] };
const call = async (name, args = {}) => {
  try { const r = await MS.api.execute(name, args); return r.ok ? { ok: true, r: r.result } : { ok: false, err: r.error }; }
  catch (e) { return { ok: false, err: { code: e.code, message: String(e && e.message || e) } }; }
};
try {
  for (let i = 0; i < 100; i++) { if (S.project) break; await sleep(100); }
  await sleep(500);
  await window.api.mkdir(dir);
  for (const f of ['meta.flac', 'auto.flac']) { try { await window.api.deleteFile(dir + '/' + f); } catch {} }

  // 1) 写回元信息：空白工程覆盖原文件，原歌曲属性必须保留、无 .bak / 临时文件
  await call('project.new', { force: true });
  await sleep(200);
  const metaFlac = dir + '/meta.flac';
  await window.api.copyFile(srcFlac, metaFlac);
  const imp = await call('asset.import', { paths: [metaFlac] });
  const readEmb = await call('lyrics.readEmbedded', { path: metaFlac, apply: true });
  const wb = await call('lyrics.writeEmbedded', { srcPath: metaFlac, overwrite: true, onlineMeta: false });
  await sleep(200);
  const rb = await window.api.tags.read(metaFlac);
  const bakExists = await window.api.exists(metaFlac + '.bak');
  const ls = await window.api.readDir ? await window.api.readDir(dir) : null;
  out.checks.writeback = {
    readEmbedded: readEmb.ok && readEmb.r.hasLyrics, writeOk: wb.ok && wb.r.ok, verified: wb.ok && wb.r.verified,
    title: rb.tags.title, artist: rb.tags.artist, album: rb.tags.album, year: rb.tags.year, genre: rb.tags.genre,
    hasLyrics: rb.hasLyrics, bakExists, tags: rb.tags,
    projectMetaTitle: S.project && S.project.meta && S.project.meta.title
  };
  out.checks.writeback.pass = !!(wb.ok && wb.r.ok && wb.r.verified && rb.tags.title === '晚风写信' && rb.tags.artist === '林夏' && rb.tags.album === 'Melody Studio Pro Demo' && rb.tags.year === '2026' && rb.hasLyrics && !bakExists);

  // 2) 混音台布局：每条通道条内的声像滑杆不能溢出通道条
  await call('project.open', { path: base + '示例工程.mep' });
  await sleep(500);
  await call('track.add', { type: 'audio', name: '人声 / 伴奏' });
  MS.app.openBottom('mixer');
  await sleep(450);
  if (MS.mixer) MS.mixer.render();
  await sleep(250);
  const strips = Array.from(document.querySelectorAll('#mixer-wrap .mixer-strip'));
  const layouts = strips.map((st) => {
    const sr = st.getBoundingClientRect();
    const pan = st.querySelector('.ms-pan');
    const inp = st.querySelector('.ms-pan input[type=range]');
    const pr = pan ? pan.getBoundingClientRect() : null;
    const ir = inp ? inp.getBoundingClientRect() : null;
    return { name: (st.querySelector('.ms-name') || {}).textContent || '', sw: Math.round(sr.width), pw: pr ? Math.round(pr.width) : 0, iw: ir ? Math.round(ir.width) : null, rightOver: ir ? Math.round(Math.max(0, ir.right - sr.right)) : 0, panOverflow: pan ? pan.scrollWidth - pan.clientWidth : 0 };
  });
  out.checks.mixer = { count: strips.length, layouts };
  out.checks.mixer.pass = strips.length >= 3 && layouts.every((l) => l.sw <= 112 && l.rightOver <= 1 && l.panOverflow <= 1 && (l.iw == null || l.iw >= 20));

  // 3) 拖动播放轴：靠近右边缘时工作区横向滚动跟随
  const tl = MS.timeline;
  tl.setZoom(140, 0); tl.scrollTo(0); S.view.playhead = 0;
  const beforeScroll = S.view.scrollX, beforeT = S.view.playhead;
  const d = { mode: 'scrub', wasPlaying: false, x: tl.W - 3, free: true, raf: 0 };
  tl.drag = d; tl.startScrubAutoScroll(d);
  await sleep(320);
  const during = { scrollX: S.view.scrollX, playhead: S.view.playhead };
  try { cancelAnimationFrame(d.raf); } catch {}
  tl.drag = null;
  out.checks.scrubFollow = { beforeScroll, afterScroll: during.scrollX, beforeT, afterT: during.playhead, maxScroll: Math.max(0, tl.scrollExtent() - tl.W) };
  out.checks.scrubFollow.pass = during.scrollX > beforeScroll + 5 && during.playhead > beforeT;

  // 4) 歌词轴清空：工具栏可见清空按钮 + 清空后歌词/来源/当前行重置
  const clearBtn = U.$('#ly-clear');
  const beforeLines = S.project.lyrics.length;
  const oldConfirm = MS.confirm.bind(MS);
  MS.confirm = async () => true;
  await MS.lyricEditor.clearAll();
  MS.confirm = oldConfirm;
  await sleep(200);
  out.checks.clearLyrics = { btn: !!clearBtn, btnText: clearBtn ? clearBtn.textContent.trim() : '', beforeLines, afterLines: S.project.lyrics.length, metaSource: S.project.lyricMeta && S.project.lyricMeta.source, current: MS.lyricEditor.current };
  out.checks.clearLyrics.pass = !!clearBtn && beforeLines > 0 && S.project.lyrics.length === 0 && S.project.lyricMeta.source === '' && MS.lyricEditor.current === null;

  // 5) 全自动打轴（SPW 假 CLI 返回模型逐字）+ 自动写回原文件
  const autoFlac = dir + '/auto.flac';
  await window.api.copyFile(srcFlac, autoFlac);
  await call('project.new', { force: true });
  await sleep(150);
  const aa = await call('lyrics.autoAlign', { path: autoFlac, writeBack: true, onlineLyrics: false, onlineMeta: false, apply: true, includeLines: true });
  await sleep(300);
  const rb2 = await window.api.tags.read(autoFlac);
  const bak2 = await window.api.exists(autoFlac + '.bak');
  const r = aa.ok ? aa.r : null;
  out.checks.autoAlign = aa.ok ? {
    ok: r.ok, total: r.total, succeeded: r.succeeded, failed: r.failed, applied: r.applied, engine: r.engine,
    lineCount: r.lines ? r.lines.length : 0, firstWords: r.lines && r.lines[0] ? (r.lines[0].words || []).slice(0, 4) : [], wordTimed: r.stats && r.stats.spw && r.stats.spw.wordTimed,
    wordsMode: r.stats && r.stats.spw && r.stats.spw.wordsMode, writeBack: r.writeBack && { ok: r.writeBack.ok, verified: r.writeBack.verified, lyricCount: r.writeBack.lyricCount },
    projectLyrics: S.project.lyrics.length, titleAfter: rb2.tags.title, artistAfter: rb2.tags.artist, hasLyricsAfter: rb2.hasLyrics, bak2
  } : aa;
  out.checks.autoAlign.pass = !!(aa.ok && r.ok && r.succeeded === 1 && r.engine === 'spw' && r.lines && r.lines.length > 5 && r.lines[0].words && r.lines[0].words.length > 1 && r.stats.spw.wordTimed > 0 && r.stats.spw.wordsMode === 'model-path' && r.writeBack && r.writeBack.ok && r.writeBack.verified && S.project.lyrics.length > 5 && rb2.tags.title === '晚风写信' && rb2.tags.artist === '林夏' && rb2.hasLyrics && !bak2);

  // 6) 命令清单含 lyrics.autoAlign
  out.checks.commands = { count: (window.__msApiList() || []).length, hasAuto: (window.__msApiList() || []).some((c) => (c.name || c) === 'lyrics.autoAlign') };
  out.checks.commands.pass = out.checks.commands.hasAuto;
} catch (e) { out.errs.push(String(e && e.stack || e)); }
out.pass = Object.values(out.checks).every((c) => c && c.pass) && out.errs.length === 0;
return out;
