'use strict';
/**
 * Melody Studio Pro — Electron 主进程
 * 无边框窗口（macOS 使用 hiddenInset 原生交通灯；Windows/Linux 自绘 Apple 风格红黄绿按钮）
 * 支持命令行：
 *   --screenshot=<png 路径>   自动截图后退出（用于视觉自检）
 *   --selftest                运行渲染层 window.__selftest() 并把结果写到 JSON
 *   <xxx.mep>                 启动时打开工程
 */
const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const argv = process.argv.slice(1);
const argVal = (name) => {
  const p = argv.find((a) => a.startsWith(`--${name}=`));
  return p ? p.slice(name.length + 3) : null;
};
const hasFlag = (name) => argv.includes(`--${name}`);
const SCREENSHOT = argVal('screenshot');
const SELFTEST = hasFlag('selftest');
const EVAL_FILE = argVal('eval');           // 开发/回归测试：在渲染进程执行一段异步脚本并输出 __EVAL__ 结果
const EVAL_DELAY = +(argVal('delay') || 2200);
const IS_MAC = process.platform === 'darwin';
const OPEN_FILE = argv.find((a) => !a.startsWith('-') && /\.mep$/i.test(a)) || null;

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (hasFlag('disable-gpu')) app.disableHardwareAcceleration();

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1520,
    height: 960,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    backgroundColor: '#141416',
    title: 'Melody Studio Pro',
    frame: IS_MAC,
    titleBarStyle: IS_MAC ? 'hiddenInset' : undefined,
    trafficLightPosition: IS_MAC ? { x: 18, y: 20 } : undefined,
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  });
  Menu.setApplicationMenu(null);

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (OPEN_FILE) setTimeout(() => mainWindow.webContents.send('app:open', OPEN_FILE), 700);
  });

  const sendMax = () => { try { mainWindow.webContents.send('win:maximized', mainWindow.isMaximized()); } catch {} };
  mainWindow.on('maximize', sendMax);
  mainWindow.on('unmaximize', sendMax);
  mainWindow.on('enter-full-screen', sendMax);
  mainWindow.on('leave-full-screen', sendMax);

  mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    const tag = ['LOG', 'WARN', 'ERR', 'DBG'][level] || 'LOG';
    // eslint-disable-next-line no-console
    console.log(`[renderer:${tag}] ${message}${sourceId ? ` (${path.basename(sourceId)}:${line})` : ''}`);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });

  if (SELFTEST || SCREENSHOT || EVAL_FILE) {
    mainWindow.webContents.once('did-finish-load', () => setTimeout(() => runHeadlessHooks(), EVAL_FILE ? EVAL_DELAY : 2200));
  }
}

async function runHeadlessHooks() {
  const wc = mainWindow.webContents;
  let result = null;
  try {
    if (EVAL_FILE) {
      const code = fs.readFileSync(EVAL_FILE, 'utf8');
      const r = await wc.executeJavaScript('(async () => { try { return await (async () => {\n' + code + '\n})(); } catch (e) { return { __error: String(e && e.stack || e) }; } })()', true);
      console.log('__EVAL__ ' + JSON.stringify(r));
      const eout = SCREENSHOT ? SCREENSHOT.replace(/\.png$/i, '') + '.eval.json' : path.join(app.getPath('temp'), 'mspro-eval.json');
      try { fs.writeFileSync(eout, JSON.stringify(r, null, 2)); } catch {}
    }
    if (SELFTEST) {
      result = await wc.executeJavaScript('(async () => { try { return await window.__selftest(); } catch (e) { return { ok:false, error: String(e && e.stack || e) }; } })()', true);
      console.log('__SELFTEST__ ' + JSON.stringify(result));
      const out = SCREENSHOT ? SCREENSHOT.replace(/\.png$/i, '') + '.selftest.json' : path.join(app.getPath('temp'), 'mspro-selftest.json');
      try { fs.writeFileSync(out, JSON.stringify(result, null, 2)); } catch {}
    }
    await new Promise((r) => setTimeout(r, 500));
    if (SCREENSHOT) {
      const img = await wc.capturePage();
      fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
      fs.writeFileSync(SCREENSHOT, img.toPNG());
      console.log('__SCREENSHOT__ ' + SCREENSHOT);
    }
  } catch (e) {
    console.error('headless hook failed:', e);
  } finally {
    setTimeout(() => app.quit(), 400);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const f = commandLine.find((a) => /\.mep$/i.test(a) && fs.existsSync(a));
      if (f) mainWindow.webContents.send('app:open', f);
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.melodystudio.pro');
    require('./ipc').register(() => mainWindow);
    createWindow();
    // 本地应用程序接口（HTTP/JSON，默认 127.0.0.1:17320）—— 可用命令行 / curl / 其他程序调用编辑器全部功能
    try { require('./api-server').init(() => mainWindow); } catch (e) { console.error('[api] init failed:', e); }
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('before-quit', () => { try { require('./api-server').stop(); } catch {} });
  app.on('window-all-closed', () => { if (!IS_MAC) app.quit(); });
}

// 防止未捕获异常导致主进程退出
process.on('uncaughtException', (err) => { console.error('main uncaught:', err); });
void ipcMain;