/* SPW 离线 AI 打轴（内嵌 HubertFA + HTDemucs）静态回归测试：资源完整性、接入点、文档口径 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name, extra) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); } }
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
function size(rel) { try { return fs.statSync(path.join(root, rel)).size; } catch { return -1; } }

console.log('SPW 内嵌模型与运行时');
ok(size('resources/spw/models/htdemucs_embedded.onnx') === 180534758, 'HTDemucs 模型存在且大小正确 (180,534,758)');
ok(size('resources/spw/models/1218_hfa_model_new_dict/model.onnx') === 415220874, 'HubertFA 模型存在且大小正确 (415,220,874)');
for (const f of ['vocab.json', 'config.json', 'ds_cmudict-07b.txt', 'ds-zh-pinyin-lite.txt', 'japanese_dict_full.txt', 'VERSION']) {
  ok(size('resources/spw/models/1218_hfa_model_new_dict/' + f) > 0, 'HubertFA 词典文件 ' + f);
}
ok(size('resources/spw/syllables/zh-cn.txt') > 100000, '中文读音表 zh-cn.txt');
ok(size('resources/spw/msp-spw-align.exe') > 1000000, '推理程序 msp-spw-align.exe');
ok(size('resources/spw/_internal/python312.dll') > 0 || fs.existsSync(path.join(root, 'resources/spw/_internal')), '_internal 运行时目录');

console.log('CLI 源码');
for (const f of ['resources/spw/spw_align.py', 'resources/spw/msp_spw_cli.py']) {
  const r = cp.spawnSync('python3', ['-m', 'py_compile', path.join(root, f)], { encoding: 'utf8' });
  ok(r.status === 0, f + ' 语法可编译', r.stderr);
}
const cli = read('resources/spw/msp_spw_cli.py');
ok(cli.includes('SPW_PROGRESS') && cli.includes("'lines': aligned") && cli.includes("'info': info"), 'CLI 输出 JSON 结构 + 进度协议');

console.log('Electron 接入');
const ipc = read('electron/ipc.js');
ok(ipc.includes("ipcMain.handle('spw:info'") && ipc.includes("ipcMain.handle('spw:align'") && ipc.includes("ipcMain.handle('spw:cancel'"), 'ipc.js 注册 spw:info/align/cancel');
ok(ipc.includes('SK_MODELS') && ipc.includes('SPW_FFMPEG'), 'ipc.js 传入 SK_MODELS / SPW_FFMPEG');
ok(read('electron/preload.js').includes('spw:') && read('electron/preload.js').includes('onProgress'), 'preload.js 暴露 window.api.spw');
const align = read('src/js/lyrics/align.js');
ok(align.includes('function alignWithSpw') && align.includes("=== 'spw'") && align.includes('spw-hubertfa+htdemucs'), 'align.js 接入 SPW 引擎分支');
ok(align.includes("via: 'spw'") && align.includes('nextStart - 0.10'), 'align.js 生成行尾与 map');
const api = read('src/js/app/api.js');
ok(api.includes("reg('lyrics.spwInfo'") && api.includes("enum: ['whisper', 'spw']"), 'api.js 注册 lyrics.spwInfo 与 engine 参数');
ok(/lyrics\\\.spwInfo/.test(api) || api.includes('lyrics\\.spwInfo') || api.includes('lyrics.spwInfo)/'), 'lyrics.spwInfo 无需工程即可调用');
ok(read('src/js/shell/sheets.js').includes('SPW 离线 AI 打轴（内嵌 HubertFA + HTDemucs）'), 'sheets.js 对齐引擎下拉');

console.log('文档口径');
ok(read('README.md').includes('98 个接口命令') && !read('README.md').includes('97 个接口命令'), 'README 命令数 98');
ok(read('docs/API.md').includes('#### 98. `lyrics.spwInfo`'), 'API.md 第 98 条 lyrics.spwInfo');
ok(read('docs/SPW-LYRICS.md').includes('## 6. SPW 离线 AI 打轴引擎'), 'SPW-LYRICS.md 离线引擎章节');

console.log(`\n========== 结果：${pass} 通过 / ${fail} 失败 ==========`);
process.exit(fail ? 1 : 0);
