'use strict';
/**
 * preload：以最小接口向渲染进程暴露本地能力（contextIsolation 安全模式）
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const path = require('path');

const invoke = (ch, payload) => ipcRenderer.invoke(ch, payload);

contextBridge.exposeInMainWorld('api', {
  /* ---------------- 对话框 ---------------- */
  openDialog: (kind = 'audio', multi = false) => invoke('dialog:open', { kind, multi }),
  saveDialog: (opts = {}) => invoke('dialog:save', opts),
  chooseDir: (defaultPath) => invoke('dialog:dir', { defaultPath }),

  /* ---------------- 文件 ---------------- */
  readFile: (p) => invoke('fs:read', p),
  readText: (p) => invoke('fs:readText', p),
  writeFile: (p, data) => invoke('fs:write', { path: p, data }),
  writeText: (p, text) => invoke('fs:writeText', { path: p, text }),
  exists: (p) => invoke('fs:exists', p),
  stat: (p) => invoke('fs:stat', p),
  copyFile: (src, dest) => invoke('fs:copy', { src, dest }),
  mkdir: (p) => invoke('fs:mkdir', p),
  listDir: (p) => invoke('fs:listDir', p),
  deleteFile: (p) => invoke('fs:delete', p),
  showItem: (p) => invoke('fs:showItem', p),
  openPath: (p) => invoke('fs:openPath', p),

  /* ---------------- 媒体标签（多格式内嵌歌词） ---------------- */
  tags: {
    read: (p) => invoke('tags:read', p),
    write: (src, dest, meta) => invoke('tags:write', { src, dest, meta })
  },

  /* ---------------- 歌词文件解码（KRC / QRC / 编码探测） ---------------- */
  lyric: {
    decode: (opts) => invoke('lyric:decode', opts)
  },

  /* ---------------- 语音识别（whisper.cpp 本地离线） ---------------- */
  asr: {
    run: (opts) => invoke('asr:run', opts),
    models: () => invoke('asr:models'),
    info: () => invoke('asr:info'),
    download: (url, name) => invoke('asr:download', { url, name }),
    importModel: (src) => invoke('asr:import', { src }),
    removeModel: (name) => invoke('asr:remove', { name }),
    onProgress: (cb) => {
      const h = (_e, d) => cb(d);
      ipcRenderer.on('asr:progress', h);
      return () => ipcRenderer.removeListener('asr:progress', h);
    },
    onDownload: (cb) => {
      const h = (_e, d) => cb(d);
      ipcRenderer.on('asr:download', h);
      return () => ipcRenderer.removeListener('asr:download', h);
    }
  },

  /* ---------------- 在线歌词源（SPW-Lyrics 整合：12 源 + 匹配/质量排序） ---------------- */
  onlineLyrics: {
    sources: () => invoke('online:sources'),
    resolve: (query, options) => invoke('online:resolve', { query, options }),
    search: (query, options) => invoke('online:search', { query, options }),
    fetch: (candidate, options) => invoke('online:fetch', { candidate, options }),
    fetchCover: (url) => invoke('online:cover', { url })
  },

  /* ---------------- SPW-Lyrics 离线 AI 打轴（内嵌 HubertFA + HTDemucs） ---------------- */
  spw: {
    info: () => invoke('spw:info'),
    align: (opts) => invoke('spw:align', opts),
    separateStems: (opts) => invoke('spw:stems', opts),
    cancel: (jobId) => invoke('spw:cancel', jobId),
    onProgress: (cb) => {
      const h = (_e, d) => cb(d);
      ipcRenderer.on('spw:progress', h);
      return () => ipcRenderer.removeListener('spw:progress', h);
    }
  },

  /* ---------------- 工程 ---------------- */
  project: {
    save: (p, data) => invoke('project:save', { path: p, data }),
    load: (p) => invoke('project:load', p),
    package: (opts) => invoke('project:package', opts),
    zip: (dir, outPath) => invoke('project:zip', { dir, outPath })
  },

  /* ---------------- 音频导出 ---------------- */
  audio: {
    writeWav: (p, data) => invoke('audio:writeWav', { path: p, data }),
    tempFile: (data, ext) => invoke('audio:temp', { data, ext }),
    exportAudio: (opts) => invoke('audio:export', opts),
    detectFfmpeg: () => invoke('ffmpeg:detect'),
    onProgress: (cb) => {
      const h = (_e, d) => cb(d);
      ipcRenderer.on('export:progress', h);
      return () => ipcRenderer.removeListener('export:progress', h);
    }
  },

  /* ---------------- 窗口控制 ---------------- */
  win: {
    minimize: () => invoke('win:minimize'),
    toggleMaximize: () => invoke('win:toggleMaximize'),
    close: () => invoke('win:close'),
    isMaximized: () => invoke('win:isMaximized'),
    setFullScreen: (flag) => invoke('win:setFullScreen', flag),
    onMaximizeChange: (cb) => {
      const h = (_e, v) => cb(v);
      ipcRenderer.on('win:maximized', h);
      return () => ipcRenderer.removeListener('win:maximized', h);
    }
  },

  /* ---------------- 本地应用程序接口（HTTP/JSON） ---------------- */
  apiServer: {
    status: () => invoke('api:server-status'),
    getConfig: () => invoke('api:server-get'),
    setConfig: (patch) => invoke('api:server-set', patch)
  },

  /* ---------------- 系统 ---------------- */
  appInfo: () => invoke('app:info'),
  pathAPI: {
    join: (...a) => path.join(...a),
    dirname: (p) => path.dirname(p),
    basename: (p, ext) => path.basename(p, ext),
    extname: (p) => path.extname(p),
    sep: path.sep,
    resolve: (p) => path.resolve(String(p))
  },
  getPathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch (e) { return ''; }
  },
  onOpenProject: (cb) => {
    const h = (_e, p) => cb(p);
    ipcRenderer.on('app:open', h);
    return () => ipcRenderer.removeListener('app:open', h);
  }
});