#!/usr/bin/env node
/*
 * 还原 resources/ 下的大体积分片文件（因 GitHub 单文件 100MB 限制，>45MB 的文件以 .partNNN 分片提交）。
 * 用法：node tools/restore-resources.js [--force]
 * 校验：还原后逐一核对 SHA-256；已存在且校验通过则跳过（--force 强制重新拼接）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const PARTS = 45000000; // 每片字节数（45MB，低于 GitHub 50MB 警告线）
const FILES = [
  { rel: 'resources/ffmpeg/ffmpeg.exe', size: 87429632, parts: 2, sha256: 'b90225987bdd042cca09a1efb5e34e9848f2d1dbf5fbcd388753a44145522997' },
  { rel: 'resources/whisper/models/ggml-base.bin', size: 147951465, parts: 4, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' },
  { rel: 'resources/spw/models/htdemucs_embedded.onnx', size: 180534758, parts: 5, sha256: 'e5e425c17683f163a462462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077' },
  { rel: 'resources/spw/models/1218_hfa_model_new_dict/model.onnx', size: 415220874, parts: 10, sha256: '4722c13e1d5c1d740ec69c9121f5ec37a88d534aba7637bafb480208be170183' }
];

function sha256File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
async function appendFile(dst, src) {
  await new Promise((resolve, reject) => {
    const r = fs.createReadStream(src), w = fs.createWriteStream(dst, { flags: 'a' });
    r.on('error', reject); w.on('error', reject); w.on('finish', resolve); r.pipe(w);
  });
}
(async () => {
  const force = process.argv.includes('--force');
  let ok = 0, fail = 0;
  for (const f of FILES) {
    const target = path.join(ROOT, f.rel);
    if (!force && fs.existsSync(target) && fs.statSync(target).size === f.size) {
      const h = await sha256File(target);
      if (h === f.sha256) { console.log('✓ 已存在且校验通过：' + f.rel); ok++; continue; }
    }
    const partPaths = [];
    let missing = false;
    for (let i = 1; i <= f.parts; i++) {
      const pp = target + '.part' + String(i).padStart(3, '0');
      if (!fs.existsSync(pp)) { console.error('✗ 缺少分片：' + path.relative(ROOT, pp)); missing = true; break; }
      partPaths.push(pp);
    }
    if (missing) { fail++; continue; }
    const tmp = target + '.restoring';
    try { fs.existsSync(tmp) && fs.unlinkSync(tmp); } catch {}
    for (const pp of partPaths) await appendFile(tmp, pp);
    const st = fs.statSync(tmp);
    const h = await sha256File(tmp);
    if (st.size !== f.size || h !== f.sha256) {
      console.error(`✗ 校验失败：${f.rel}（大小 ${st.size}/${f.size}，SHA256 ${h}）`);
      try { fs.unlinkSync(tmp); } catch {}
      fail++; continue;
    }
    fs.renameSync(tmp, target);
    console.log('✓ 已还原：' + f.rel + '（' + partPaths.length + ' 个分片，' + st.size + ' 字节）');
    ok++;
  }
  console.log(`\n完成：${ok} 个文件已就绪，${fail} 个失败。`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
