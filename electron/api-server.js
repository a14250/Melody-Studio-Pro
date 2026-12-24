'use strict';
/**
 * Melody Studio Pro — 本地应用程序接口（Application API）
 * ---------------------------------------------------------------------------
 * 在本机 127.0.0.1 上启动一个轻量 HTTP/JSON 服务，把渲染进程里注册的
 * MS.api 命令表（src/js/app/api.js）暴露给外部脚本 / 终端 / 其他程序调用。
 *
 *   GET  /api/health            健康检查
 *   GET  /api/commands          获取全部可用命令（名称 / 分组 / 参数 / 说明）
 *   POST /api/execute           执行一条命令  body: {"command":"...","args":{...}}
 *   GET  /api/exec?command=...  以查询串方式执行（args 可传 JSON 或散装 query 参数）
 *   POST /api/batch             顺序执行多条命令 body: {"commands":[{command,args},...]}
 *
 * 安全：默认只监听回环地址 127.0.0.1；可选 token（配置在 userData/api-server.json，
 * 或环境变量 MELODY_API_TOKEN）。默认端口 17320（可用 MELODY_API_PORT 覆盖）。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { app, ipcMain } = require('electron');

const DEFAULT_CONFIG = { enabled: true, host: '127.0.0.1', port: 17320, token: '' };
const MAX_BODY = 64 * 1024 * 1024; // 64 MB
const EXEC_TIMEOUT_MS = 15 * 60 * 1000; // 单条命令最长 15 分钟（ASR / 混缩可能较慢）

let cfg = null;
let server = null;
let actualPort = 0;
let lastError = '';
let startedAt = 0;
let getWin = () => null;
let ipcRegistered = false;

function cfgFile() { return path.join(app.getPath('userData'), 'api-server.json'); }

function loadConfig() {
  const def = { ...DEFAULT_CONFIG };
  try {
    const raw = JSON.parse(fs.readFileSync(cfgFile(), 'utf8') || '{}');
    if (typeof raw.enabled === 'boolean') def.enabled = raw.enabled;
    if (Number.isInteger(raw.port) && raw.port > 1023 && raw.port < 65536) def.port = raw.port;
    if (typeof raw.token === 'string') def.token = raw.token;
  } catch {}
  if (process.env.MELODY_API_DISABLED === '1') def.enabled = false;
  if (process.env.MELODY_API_PORT) { const p = parseInt(process.env.MELODY_API_PORT, 10); if (p > 1023 && p < 65536) def.port = p; }
  if (process.env.MELODY_API_TOKEN != null) def.token = String(process.env.MELODY_API_TOKEN);
  return def;
}

function saveConfig() {
  try { fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2), 'utf8'); } catch {}
}

function status() {
  return {
    enabled: !!(cfg && cfg.enabled),
    running: !!server,
    host: (cfg && cfg.host) || '127.0.0.1',
    port: actualPort || (cfg && cfg.port) || DEFAULT_CONFIG.port,
    url: server ? `http://${(cfg && cfg.host) || '127.0.0.1'}:${actualPort}` : '',
    token: (cfg && cfg.token) || '',
    error: lastError || '',
    uptime: startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0,
    version: app.getVersion()
  };
}

/* ------------------------------ 调用渲染进程 ------------------------------ */
async function waitRendererReady() {
  const win = getWin();
  if (!win || win.isDestroyed()) throw Object.assign(new Error('应用窗口尚未就绪'), { code: 'WINDOW_NOT_READY' });
  const wc = win.webContents;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const ok = await wc.executeJavaScript('typeof window.__msApiExec === "function"', true);
      if (ok) return wc;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Object.assign(new Error('应用界面尚未加载完成，请稍后重试'), { code: 'RENDERER_NOT_READY' });
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${label || '命令'} 执行超时`), { code: 'TIMEOUT' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function callRenderer(fn, ...args) {
  const wc = await waitRendererReady();
  const code = `window.${fn}(${args.map((a) => JSON.stringify(a === undefined ? null : a)).join(', ')})`;
  return withTimeout(wc.executeJavaScript(code, true), EXEC_TIMEOUT_MS, fn === '__msApiExec' ? '命令' : '查询');
}

async function execCommand(command, args) {
  const t0 = Date.now();
  try {
    const r = await callRenderer('__msApiExec', String(command || ''), args && typeof args === 'object' ? args : {});
    const out = r && typeof r === 'object' ? r : { ok: true, result: r === undefined ? null : r };
    out.command = command;
    out.durationMs = Date.now() - t0;
    return out;
  } catch (e) {
    return { ok: false, command, durationMs: Date.now() - t0, error: { code: (e && e.code) || 'EXEC_ERROR', message: (e && e.message) || String(e) } };
  }
}

/* ------------------------------ HTTP 工具 ------------------------------ */
function send(res, statusCode, data) {
  const text = JSON.stringify(data, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Token',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('请求体过大（上限 64MB）'), { code: 'PAYLOAD_TOO_LARGE' })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (e) => reject(e));
  });
}

function authorized(req, url) {
  if (!cfg || !cfg.token) return true;
  const h = req.headers || {};
  const bearer = String(h.authorization || '').replace(/^Bearer\s+/i, '');
  const cand = String(h['x-api-token'] || bearer || url.searchParams.get('token') || '');
  return cand === cfg.token;
}

const INDEX = {
  ok: true,
  name: 'Melody Studio Pro — Application API',
  version: app.getVersion(),
  endpoints: {
    health: 'GET /api/health',
    commands: 'GET /api/commands',
    execute: 'POST /api/execute  {"command":"project.info","args":{}}',
    exec: 'GET /api/exec?command=project.info',
    batch: 'POST /api/batch  {"commands":[{"command":"...","args":{}}]}'
  },
  docs: 'docs/API.md'
};

async function handle(req, res) {
  let url;
  try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return send(res, 400, { ok: false, error: { code: 'BAD_URL', message: '无效的请求地址' } }); }
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }); return res.end(); }
  if (!authorized(req, url)) return send(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: '缺少或错误的 API Token（请传 X-API-Token 请求头或 token 查询参数）' } });

  const p = url.pathname.replace(/\/+$/, '') || '/';
  try {
    if (p === '/' || p === '/api') return send(res, 200, INDEX);
    if (p === '/api/health' && req.method === 'GET') {
      return send(res, 200, { ok: true, app: 'Melody Studio Pro', version: app.getVersion(), pid: process.pid, uptime: process.uptime(), time: new Date().toISOString(), server: status() });
    }
    if (p === '/api/commands' && req.method === 'GET') {
      try {
        const list = await callRenderer('__msApiList');
        return send(res, 200, { ok: true, count: Array.isArray(list) ? list.length : 0, commands: list || [] });
      } catch (e) {
        return send(res, 200, { ok: false, error: { code: e.code || 'EXEC_ERROR', message: e.message || String(e) } });
      }
    }
    if (p === '/api/execute' && req.method === 'POST') {
      const raw = await readBody(req);
      let body;
      try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, { ok: false, error: { code: 'INVALID_JSON', message: '请求体不是合法 JSON' } }); }
      const command = body.command || body.cmd || body.name || '';
      const args = body.args || body.params || body.arguments || {};
      if (!command) return send(res, 400, { ok: false, error: { code: 'MISSING_COMMAND', message: '缺少 command 字段' } });
      const result = await execCommand(command, args);
      return send(res, 200, result);
    }
    if (p === '/api/exec') {
      let command = url.searchParams.get('command') || url.searchParams.get('cmd') || '';
      let args = {};
      if (req.method === 'POST') {
        const raw = await readBody(req);
        if (raw) { try { const b = JSON.parse(raw); command = b.command || b.cmd || command; args = b.args || b.params || {}; } catch { return send(res, 400, { ok: false, error: { code: 'INVALID_JSON', message: '请求体不是合法 JSON' } }); } }
      }
      const rawArgs = url.searchParams.get('args');
      if (rawArgs) { try { args = JSON.parse(rawArgs); } catch { return send(res, 400, { ok: false, error: { code: 'INVALID_ARGS', message: 'args 查询参数必须是 JSON 字符串' } }); } }
      else {
        for (const [k, v] of url.searchParams.entries()) {
          if (k === 'command' || k === 'cmd' || k === 'token') continue;
          args[k] = v;
        }
      }
      if (!command) return send(res, 400, { ok: false, error: { code: 'MISSING_COMMAND', message: '缺少 command 参数' } });
      return send(res, 200, await execCommand(command, args));
    }
    if (p === '/api/batch' && req.method === 'POST') {
      const raw = await readBody(req);
      let body;
      try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, { ok: false, error: { code: 'INVALID_JSON', message: '请求体不是合法 JSON' } }); }
      const list = Array.isArray(body.commands) ? body.commands : Array.isArray(body) ? body : null;
      if (!list) return send(res, 400, { ok: false, error: { code: 'INVALID_ARGS', message: '缺少 commands 数组' } });
      const results = [];
      for (const item of list) {
        if (typeof item === 'string') results.push(await execCommand(item, {}));
        else results.push(await execCommand(item.command || item.cmd || '', item.args || item.params || {}));
        if (body.stopOnError && !results[results.length - 1].ok) break;
      }
      return send(res, 200, { ok: results.every((r) => r.ok), count: results.length, results });
    }
    return send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '未知的接口路径：' + p } });
  } catch (e) {
    return send(res, 500, { ok: false, error: { code: e.code || 'SERVER_ERROR', message: e.message || String(e) } });
  }
}

/* ------------------------------ 启停 ------------------------------ */
function startServer() {
  return new Promise((resolve) => {
    if (server) return resolve(status());
    if (!cfg.enabled) { lastError = ''; return resolve(status()); }
    let attempts = 0;
    const tryListen = (port) => {
      attempts++;
      const s = http.createServer((req, res) => { handle(req, res).catch((e) => { try { send(res, 500, { ok: false, error: { code: 'SERVER_ERROR', message: e.message || String(e) } }); } catch {} }); });
      s.on('error', (err) => {
        try { s.close(); } catch {}
        if (err && err.code === 'EADDRINUSE' && attempts < 12) return tryListen(port + 1);
        lastError = err ? (err.message || String(err)) : '启动失败';
        server = null; actualPort = 0;
        console.error('[api] 启动失败:', lastError);
        resolve(status());
      });
      s.listen(port, cfg.host, () => {
        server = s; actualPort = s.address().port; lastError = ''; startedAt = Date.now();
        console.log(`[api] 应用程序接口已启动 → http://${cfg.host}:${actualPort}`);
        resolve(status());
      });
    };
    tryListen(parseInt(cfg.port, 10) || DEFAULT_CONFIG.port);
  });
}

function stopServer() {
  return new Promise((resolve) => {
    if (!server) { actualPort = 0; startedAt = 0; return resolve(status()); }
    const s = server;
    server = null;
    try {
      s.close(() => { actualPort = 0; startedAt = 0; resolve(status()); });
      if (typeof s.closeAllConnections === 'function') setTimeout(() => { try { s.closeAllConnections(); } catch {} }, 400);
      else setTimeout(() => { actualPort = 0; startedAt = 0; resolve(status()); }, 600);
    } catch { actualPort = 0; startedAt = 0; resolve(status()); }
  });
}

async function applyConfig(patch = {}) {
  if (!cfg) cfg = loadConfig();
  const prevEnabled = cfg.enabled;
  const prevPort = cfg.port;
  if (typeof patch.enabled === 'boolean') cfg.enabled = patch.enabled;
  if (patch.port !== undefined) {
    const p = parseInt(patch.port, 10);
    if (!(p > 1023 && p < 65536)) { lastError = '端口需在 1024–65535 之间'; return status(); }
    cfg.port = p;
  }
  if (typeof patch.token === 'string') cfg.token = patch.token.trim();
  saveConfig();
  if (!cfg.enabled) { await stopServer(); return status(); }
  if (server && prevEnabled && prevPort === cfg.port) return status();
  await stopServer();
  await startServer();
  return status();
}

function init(getWindow) {
  getWin = getWindow || (() => null);
  cfg = loadConfig();
  if (!ipcRegistered) {
    ipcRegistered = true;
    ipcMain.handle('api:server-status', async () => status());
    ipcMain.handle('api:server-get', async () => ({ ...cfg, status: status() }));
    ipcMain.handle('api:server-set', async (_e, patch) => {
      await applyConfig(patch || {});
      return { ...cfg, status: status() };
    });
  }
  if (cfg.enabled) startServer();
}

module.exports = { init, start: startServer, stop: stopServer, status, applyConfig, execCommand };