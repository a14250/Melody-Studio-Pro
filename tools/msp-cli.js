#!/usr/bin/env node
'use strict';
/**
 * Melody Studio Pro — 命令行调用工具（Application API CLI）
 * ---------------------------------------------------------------------------
 * 通过本机 HTTP 接口（默认 http://127.0.0.1:17320）调用正在运行的编辑器。
 *
 * 用法：
 *   node tools/msp-cli.js list                         列出全部接口命令
 *   node tools/msp-cli.js help <command>               查看某个命令的参数说明
 *   node tools/msp-cli.js health                       健康检查
 *   node tools/msp-cli.js run <command> [--key=value …] 执行命令
 *   node tools/msp-cli.js run - < args.json            从标准输入读取 {command,args}
 *   echo '{"commands":[…]}' | node tools/msp-cli.js batch   批量执行（stdin）
 *
 * 全局选项：
 *   --port <n>      接口端口（默认 17320，也可用环境变量 MELODY_API_PORT）
 *   --host <host>   接口地址（默认 127.0.0.1）
 *   --token <t>     访问令牌（也可用环境变量 MELODY_API_TOKEN）
 *   --raw           输出紧凑 JSON（不格式化、不附加提示）
 *   --quiet         只输出 result 字段
 *
 * 参数解析规则：
 *   --name=value / --name value：自动识别数字、布尔、JSON 数组/对象；
 *   同一个 key 出现多次会合并成数组（例如 --paths a.flac --paths b.flac）。
 */
const http = require('http');
const path = require('path');

function parseArgv(argv) {
  const opts = { port: +(process.env.MELODY_API_PORT || 17320), host: process.env.MELODY_API_HOST || '127.0.0.1', token: process.env.MELODY_API_TOKEN || '', raw: false, quiet: false, rest: [] };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') { opts.port = parseInt(argv[++i], 10) || opts.port; continue; }
    if (a === '--host') { opts.host = argv[++i] || opts.host; continue; }
    if (a === '--token') { opts.token = argv[++i] || ''; continue; }
    if (a === '--raw') { opts.raw = true; continue; }
    if (a === '--quiet') { opts.quiet = true; continue; }
    rest.push(a);
  }
  opts.rest = rest;
  return opts;
}

function coerce(v) {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  if (t !== '' && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']')) || (t.startsWith('"') && t.endsWith('"'))) {
    try { return JSON.parse(t); } catch {}
  }
  return v;
}

function parseCommandArgs(tokens) {
  const args = {};
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    if (!tk.startsWith('--')) throw new Error(`无法识别的参数：${tk}（命令参数请写成 --key=value）`);
    let key, val;
    const eq = tk.indexOf('=');
    if (eq > 2) { key = tk.slice(2, eq); val = tk.slice(eq + 1); }
    else {
      key = tk.slice(2);
      const next = tokens[i + 1];
      if (next !== undefined && !next.startsWith('--')) { val = next; i++; }
      else val = true;
    }
    if (key === 'args' || key === 'json') {
      const obj = typeof val === 'string' ? JSON.parse(val) : val;
      if (obj && typeof obj === 'object') Object.assign(args, obj);
      continue;
    }
    const v = coerce(val);
    if (Object.prototype.hasOwnProperty.call(args, key)) {
      if (Array.isArray(args[key])) args[key].push(v); else args[key] = [args[key], v];
    } else args[key] = v;
  }
  return args;
}

function request(opts, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : null;
    const headers = { Accept: 'application/json' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    if (opts.token) headers['X-API-Token'] = opts.token;
    const req = http.request({ host: opts.host, port: opts.port, path: urlPath, method, headers }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch {}
        if (!json) return reject(new Error(`接口返回了非 JSON 内容（HTTP ${res.statusCode}）：${buf.slice(0, 200)}`));
        resolve(json);
      });
    });
    req.on('error', (e) => reject(new Error(`无法连接 Melody Studio Pro 应用接口（${opts.host}:${opts.port}）：${e.code || e.message}\n请确认软件已启动，且「设置 → 应用接口」里接口处于开启状态。`)));
    req.setTimeout(0);
    if (data) req.write(data);
    req.end();
  });
}

function readStdin() {
  return new Promise((resolve) => {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { buf += c; });
    process.stdin.on('end', () => resolve(buf));
    setTimeout(() => resolve(buf), 1500);
  });
}

function fail(msg) { console.error(String(msg)); process.exit(2); }

async function main() {
  const opts = parseArgv(process.argv.slice(2));
  const [cmd, ...rest] = opts.rest;
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help' && !rest.length) {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*\*?|^\s*\* ?/gm, '').trim());
    return;
  }
  try {
    if (cmd === 'health') {
      const r = await request(opts, 'GET', '/api/health');
      console.log(JSON.stringify(r, null, opts.raw ? 0 : 2));
      return;
    }
    if (cmd === 'list') {
      const r = await request(opts, 'GET', '/api/commands');
      if (!r.ok) fail(r.error ? r.error.message : '获取命令列表失败');
      if (opts.raw) { console.log(JSON.stringify(r)); return; }
      const list = r.commands || [];
      const groups = {};
      for (const c of list) (groups[c.group] = groups[c.group] || []).push(c);
      console.log(`Melody Studio Pro · 应用接口命令（共 ${list.length} 个）\n`);
      for (const g of Object.keys(groups)) {
        console.log(`【${g}】`);
        for (const c of groups[g]) {
          const args = Object.keys(c.args || {}).map((k) => `${k}${c.args[k].required ? '*' : ''}`).join(',');
          console.log(`  ${c.name.padEnd(24)} ${c.description || ''}${args ? '  参数: ' + args : ''}`);
        }
        console.log('');
      }
      console.log('带 * 的参数为必填。查看单个命令详情：node tools/msp-cli.js help <command>');
      return;
    }
    if (cmd === 'help') {
      const name = rest[0];
      const r = await request(opts, 'GET', '/api/commands');
      if (!r.ok) fail(r.error ? r.error.message : '获取命令列表失败');
      const c = (r.commands || []).find((x) => x.name === name);
      if (!c) fail(`找不到命令：${name}（用 node tools/msp-cli.js list 查看全部命令）`);
      console.log(`${c.name}  [${c.group}]\n${c.description || ''}\n`);
      const keys = Object.keys(c.args || {});
      if (!keys.length) console.log('参数：无');
      else {
        console.log('参数：');
        for (const k of keys) console.log(`  --${k}${c.args[k].required ? '（必填）' : ''}  ${c.args[k].type || ''}  ${c.args[k].desc || ''}`);
      }
      console.log(`\n示例：node tools/msp-cli.js run ${c.name}${keys.filter((k) => c.args[k].required).map((k) => ` --${k}=<${k}>`).join('')}`);
      return;
    }
    if (cmd === 'run' || cmd === 'exec') {
      let command = rest[0];
      let args = {};
      if (!command) fail('用法：node tools/msp-cli.js run <command> [--key=value …]');
      if (command === '-') {
        const raw = await readStdin();
        let payload;
        try { payload = JSON.parse(raw || '{}'); } catch { fail('标准输入的 JSON 解析失败'); }
        command = payload.command || payload.cmd || '';
        args = payload.args || payload.params || {};
      } else if (rest.slice(1).some((x) => x.startsWith('--'))) {
        args = parseCommandArgs(rest.slice(1));
      }
      if (!command) fail('缺少命令名');
      const r = await request(opts, 'POST', '/api/execute', { command, args });
      if (opts.quiet && r.ok) console.log(JSON.stringify(r.result, null, opts.raw ? 0 : 2));
      else console.log(JSON.stringify(r, null, opts.raw ? 0 : 2));
      if (!r.ok) process.exit(1);
      return;
    }
    if (cmd === 'batch') {
      const raw = await readStdin();
      let payload;
      try { payload = JSON.parse(raw || '[]'); } catch { fail('标准输入的 JSON 解析失败：需要 {"commands":[…]} 或数组'); }
      const body = Array.isArray(payload) ? { commands: payload } : payload;
      const r = await request(opts, 'POST', '/api/batch', body);
      console.log(JSON.stringify(r, null, opts.raw ? 0 : 2));
      if (!r.ok) process.exit(1);
      return;
    }
    if (cmd === 'call') {
      // call <command> [--key=value …] 的别名
      const command = rest[0];
      const args = parseCommandArgs(rest.slice(1));
      const r = await request(opts, 'POST', '/api/execute', { command, args });
      console.log(JSON.stringify(r, null, opts.raw ? 0 : 2));
      if (!r.ok) process.exit(1);
      return;
    }
    fail(`未知子命令：${cmd}（可用：list / help / health / run / batch）`);
  } catch (e) {
    fail(e.message || String(e));
  }
}

main();
void path;