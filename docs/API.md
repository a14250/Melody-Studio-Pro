# Melody Studio Pro · 应用接口（Application API）调用说明

> 适用版本：**Melody Studio Pro 2.4.0**（Windows 安装版 / 免安装版）
> 接口形态：本机 HTTP + JSON（默认 `http://127.0.0.1:17320`），随软件启动自动开启
> 覆盖范围：**100 个接口命令**，覆盖工程、素材、音轨/分组、音频片段、MIDI/钢琴卷帘、走带播放、歌词（含多格式内嵌歌词读写、SPW-Lyrics 12 源在线歌词检索/匹配/质量排序）、本地语音识别（内置 whisper.cpp）、混缩/分轨/选区导出、容器标签读写、标记点、界面与设置等**全部功能**。
> 2.4.0 新增：界面升级为 Apple Liquid Glass 液态玻璃设计（基于 `liquid-glass` v2.0），仅影响渲染层视觉与外观设置，**100 个接口命令的名称、参数与返回结构保持不变**；新增外观设置项 `reduceTransparency` / `reduceMotion`。
>
> 2.3.2 新增：`stems.separate`（第 100 个命令，HTDemucs 人声/伴奏分离为独立音轨）；`lyrics.autoAlign` 新增 `separateStems`；导入 / 对齐 / 写回统一清理标题里的 `(V0)`/`[V0]` 与「歌手 -」前缀并自动填右侧歌曲信息；对齐面板默认引擎改为「SPW 全自动打轴」。

---

## 1. 快速开始（30 秒）

软件启动后，接口即在本机 `127.0.0.1:17320` 监听（仅本机回环地址，外部设备无法访问）。先确认服务在线：

```powershell
# PowerShell（Windows 推荐）
Invoke-RestMethod http://127.0.0.1:17320/api/health
```

```bash
# curl（Windows 10+ / macOS / Linux 通用；PowerShell 里请用 curl.exe 而不是 curl 别名）
curl http://127.0.0.1:17320/api/health
```

返回示例：

```json
{
  "ok": true,
  "app": "Melody Studio Pro",
  "version": "2.4.0",
  "pid": 23456,
  "uptime": 12.3,
  "time": "2026-12-23T04:00:00.000Z",
  "server": { "enabled": true, "running": true, "host": "127.0.0.1", "port": 17320, "url": "http://127.0.0.1:17320", "token": "", "error": "" }
}
```

执行任意命令（POST JSON，`command` + `args`）：

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:17320/api/execute `
  -ContentType 'application/json' `
  -Body '{"command":"project.info","args":{}}'
```

```bash
curl -X POST http://127.0.0.1:17320/api/execute \
  -H "Content-Type: application/json" \
  -d '{"command":"project.info","args":{}}'
```

统一返回信封：

```json
// 成功
{ "ok": true, "command": "project.info", "result": { ... }, "durationMs": 3 }
// 失败（命令级错误，HTTP 状态码仍为 200）
{ "ok": false, "command": "project.open", "error": { "code": "NOT_FOUND", "message": "文件不存在：D:/x.mep" }, "durationMs": 1 }
```

> 命令参数里的颜色、歌词行、MIDI 音符、设置项等都用普通 JSON 对象传递，字段见第 5 节与第 6 节逐命令参考。

---

## 2. 启动、配置与安全

### 2.1 界面入口

- 顶部菜单：**设置 → 应用接口（API）…**（面板内可查看服务状态、修改开关/端口/Token、复制调用示例与全部命令清单）
- 命令面板（`Ctrl+K`）搜索「应用接口」
- **设置 → 应用接口** 页签可快速启停、改端口与 Token

### 2.2 配置文件

`%APPDATA%\Melody Studio Pro\api-server.json`（macOS 为 `~/Library/Application Support/Melody Studio Pro/api-server.json`，Linux 为 `~/.config/Melody Studio Pro/api-server.json`）：

```json
{ "enabled": true, "host": "127.0.0.1", "port": 17320, "token": "" }
```

- `enabled`：软件启动时是否自动开启接口（默认 `true`）
- `host`：默认 `127.0.0.1`，不建议改成 `0.0.0.0`（会把编辑权限暴露到局域网）
- `port`：默认 `17320`；若被占用会自动 `+1` 重试（最多 12 次），实际端口以 `/api/health` 的 `server.port` 为准
- `token`：可选访问令牌；设置后所有请求必须携带（见 2.3）

### 2.3 环境变量（优先级高于配置文件，适合脚本/临时调试）

| 变量 | 作用 |
| --- | --- |
| `MELODY_API_PORT` | 指定端口（如 `18080`） |
| `MELODY_API_HOST` | 指定监听地址（默认 `127.0.0.1`） |
| `MELODY_API_TOKEN` | 指定访问令牌 |
| `MELODY_API_DISABLED=1` | 本次启动强制关闭接口 |

### 2.4 访问令牌

设置 `token` 后，以下任一方式均可通过校验（否则返回 `401 UNAUTHORIZED`）：

- 请求头 `X-API-Token: <token>`
- 请求头 `Authorization: Bearer <token>`
- 查询参数 `?token=<token>`（仅建议临时调试，易留在日志里）

### 2.5 其它约定

- 仅支持本机访问（默认绑定 `127.0.0.1`）；已开启 CORS（`Access-Control-Allow-Origin: *`，允许 `Content-Type / Authorization / X-API-Token`）
- 请求体上限 64MB；单条命令执行超时 15 分钟（导出长音频、ASR 识别大文件足够用）
- **软件窗口必须处于运行状态**：接口命令由编辑器界面进程执行，依赖当前打开的工程与已加载素材
- 命令串行执行（同一时刻只执行一条，避免并发改工程导致冲突）；批量请用 `/api/batch`
- 相对路径参数会按软件进程工作目录自动转为绝对路径；**建议始终传绝对路径**（Windows 下用 `D:/music/a.flac` 或 `D:\\music\\a.flac` 均可）
- 文件类参数（`paths`、`path`、`outPath`、`dir` 等）可直接指向任意本地磁盘；导出目录不存在时多数命令会自动创建

---

## 3. HTTP 端点

| 方法与路径 | 说明 | 请求体 / 参数 |
| --- | --- | --- |
| `GET /` 或 `GET /api` | 服务索引：名称、版本、端点列表 | — |
| `GET /api/health` | 健康检查：软件版本、进程号、运行时长、接口状态（含实际端口） | — |
| `GET /api/commands` | 全部命令清单：`{ok, count, commands:[{name, group, description, args}]}` | — |
| `POST /api/execute` | 执行单条命令（**主入口**） | `{"command":"...", "args":{...}}`（也兼容 `cmd` / `name`、`params` / `arguments`） |
| `GET\|POST /api/exec` | 便捷执行：`?command=...&args=<URL 编码的 JSON>`，其余查询参数按 `key=value` 透传为 args（字符串） | — |
| `POST /api/batch` | 批量执行：`{"commands":[{"command":"...","args":{...}}, "app.ping"], "stopOnError":false}`；返回 `{ok, count, results:[...]}` | 每条按顺序执行，结果与 `/api/execute` 同构 |

HTTP 状态码：`200` 命令已执行（看 `ok` 字段判断成败）；`400` 请求格式错误（`INVALID_JSON` / `MISSING_COMMAND` / `INVALID_ARGS` / `BAD_URL`）；`401` 令牌错误；`404` 未知路径；`413` 请求体过大；`500` 服务内部异常。

---

## 4. 命令行工具（`tools/msp-cli.js`）

源码包提供 Node.js 命令行封装（需 Node.js 18+；安装版位于 `安装目录\resources\tools\`）。Windows 可直接用 `tools\msp-cli.cmd`。

```text
node tools/msp-cli.js list                              列出全部命令（按分组，带参数名）
node tools/msp-cli.js help <command>                    查看某个命令的参数说明与示例
node tools/msp-cli.js health                            健康检查
node tools/msp-cli.js run <command> [--key=value …]     执行命令（结果以 JSON 输出）
node tools/msp-cli.js run - < args.json                 从标准输入读取 {"command":…,"args":{…}}
echo '{"commands":[…]}' | node tools/msp-cli.js batch   批量执行（从标准输入读取）
```

全局选项：`--port <n>`（默认 17320，或环境变量 `MELODY_API_PORT`）、`--host <host>`、`--token <t>`（或 `MELODY_API_TOKEN`）、`--raw`（紧凑单行 JSON）、`--quiet`（仅输出 `result`）。

参数规则：`--key=value` 或 `--key value`；值会自动识别数字、布尔、JSON 数组/对象；同一 key 出现多次自动合并成数组；`--args='{"a":1}'` 可整体传入对象。

```powershell
# Windows 示例（在软件目录或源码目录下执行）
node tools\msp-cli.js run app.info
node tools\msp-cli.js run asset.import --paths='["D:/music/晚风.flac"]'
node tools\msp-cli.js run lyrics.readEmbedded --assetId=as_xxxx
node tools\msp-cli.js run export.mixdown --outPath=D:/music/out.mp3 --format=mp3 --embedLyrics=true
node tools\msp-cli.js run transport.setLoop --enabled=true --start=8 --end=24
```

退出码：`0` 成功；`1` 命令返回 `ok:false`；`2` 连接失败 / 用法错误。

---

## 5. 数据模型速查

**工程统计（`project.info` / `app.info` 的 `project`）**

```json
{ "name": "未命名工程", "title": "晚风写信", "artist": "林夏", "bpm": 120, "timeSignature": { "num": 4, "den": 4 }, "key": "C",
  "tracks": 3, "clips": 1, "midiClips": 1, "lyrics": 9, "markers": 1, "groups": 1, "assets": 1, "duration": 32.5, "path": "D:/x.mep", "dirty": false }
```

**歌词行**（`lyrics.list` / `lyrics.set` / `lyrics.update`）

```json
{ "id": "ly_xxx", "start": 16.0, "end": 20.0, "text": "你说春天会回来", "trans": "You said spring would come back",
  "words": [ { "text": "你", "t": 0, "d": 0.51 }, { "text": "说", "t": 0.51, "d": 0.52 } ], "bg": false }
```

- `words[].t` 为相对本行 `start` 的秒数，`d` 为该字时长（秒，`null` 时按下一字推算）
- `bg: true` 表示背景和声行（`[00:00.00]` 后带 `bg` 标记的伴唱/和声）
- `end` 可为 `null`，导出时自动顺延到下一行（`lyrics.fillEnds` 可显式补齐）

**音轨**（`track.list`）与**分组**（`group.list`）

```json
{ "id": "tr_xxx", "name": "人声 / 伴奏", "type": "audio", "color": "#0a84ff", "muted": false, "solo": false, "locked": false,
  "volume": 1, "pan": 0, "height": 88, "groupId": null, "instrument": null, "armed": false }
{ "id": "gr_xxx", "name": "API组", "volume": 1, "muted": false, "solo": false }
```

`type`：`audio`（音频轨）/ `midi`（MIDI 轨）/ `lyrics`（歌词轨）。`group` 组的 `volume / muted / solo` 会作用于组内全部音轨。

**音频片段**（`clip.list`）

```json
{ "id": "cl_xxx", "trackId": "tr_xxx", "assetId": "as_xxx", "assetName": "晚风.flac", "name": "晚风.flac",
  "start": 0, "duration": 32, "inPoint": 0, "rate": 1, "gain": 0.8, "fadeIn": 1, "fadeOut": 1.5, "reverse": false, "envelope": null }
```

- `start` 为时间轴绝对起点（秒）；`inPoint` 为素材内起点；`rate` 为变速倍率（0.5–2.0）
- `envelope` 可选：`[[t, gain], …]` 相对片段起点的增益包络断点

**MIDI 片段**（`midi.list`）

```json
{ "id": "mc_xxx", "trackId": "tr_xxx", "name": "MIDI 片段 1", "start": 0, "duration": 9.6, "instrument": "epiano",
  "notes": [ { "pitch": 64, "time": 0.5, "dur": 0.5, "velocity": 110 } ] }
```

`pitch` 0–127（60 = C4）；`time` 相对片段起点的秒数；`instrument` 取 `midi.list` 返回的 `instruments`（piano / epiano / sine / triangle / square / sawtooth / bass / pad / organ / flute）。

**素材**（`asset.list`）：`{ id, name, path, ext, duration, sampleRate, channels, size, hasBuffer, missing }`

**标记点**（`marker.list`）：`{ id, name, time, color }`

**设置**（`settings.get` / `settings.set`）：`theme`、`accent`、`snapEnabled`、`snapUnit`、`snapDiv`、`autosaveSec`、`masterVolume`、`metronome`、`followPlayhead`、`waveformView`、`asr{modelPath,exePath,language,threads,prompt}`、`export{content,format,bitrate,sampleRate,embedLyrics,embedCover,lyricMode,stemFormat,selectionOnly}`、`shortcuts`。

---

## 6. 常用配方（Recipes）

### 6.1 从音频 → 读取内嵌歌词 → 导出带歌词 MP3 + LRC

```powershell
$B = 'http://127.0.0.1:17320/api/execute'
function MSP($command, $args = @{}) {
  (Invoke-RestMethod -Method Post -Uri $B -ContentType 'application/json' `
    -Body (@{ command = $command; args = $args } | ConvertTo-Json -Depth 12 -Compress))
}

MSP 'project.new' @{ force = $true }
$imp  = MSP 'asset.import' @{ paths = @('D:/music/晚风.flac') }
$aid  = $imp.result.assets[0].id
MSP 'lyrics.readEmbedded' @{ assetId = $aid }                # 读取内嵌 LRC/SYLT/USLT/TTML/Vorbis LYRICS… 并默认载入工程
MSP 'project.setMeta' @{ title = '晚风写信'; artist = '林夏'; album = 'Demo' }
MSP 'export.mixdown' @{ outPath = 'D:/music/晚风_withlyrics.mp3'; format = 'mp3'; bitrate = '320k'; embedLyrics = $true; lyricMode = 'lrc+sylt' }
MSP 'lyrics.export' @{ outPath = 'D:/music/晚风.lrc'; format = 'lrc' }
```

要点：

- `lyrics.readEmbedded` 支持多容器多格式内嵌歌词：MP3（ID3 USLT / SYLT / TXXX:LYRICS）、FLAC / OGG / Opus（Vorbis Comment `LYRICS` / `UNSYNCEDLYRICS`）、M4A / MP4（`©lyr` / TTML）、APE / WAV 等；返回 `formats` 列出全部候选与 `chosen` 选中的一段，`apply:false` 可只读取不修改工程
- `lyricMode`：`lrc`（默认）/ `lrc+sylt`（MP3 同时写逐行 SYLT）/ `ttml`（M4A/MP4 写 TTML）
- 导出后如需把歌词写回另一个已有音频的标签，用 `lyrics.writeEmbedded`（见 6.3）
- 等价 CLI：`node tools/msp-cli.js run export.mixdown --outPath=D:/music/out.mp3 --format=mp3 --embedLyrics=true`

### 6.2 语音识别（内置 whisper.cpp，无需安装）

```powershell
MSP 'asr.info'                                               # whisper / ffmpeg / 内置模型状态（builtin: true 表示安装包内置）
MSP 'project.new' @{ force = $true }
$aid = (MSP 'asset.import' @{ paths = @('D:/music/demo.flac') }).result.assets[0].id
MSP 'asr.transcribe' @{ assetId = $aid; language = 'zh'; prompt = '晚风写信 林夏' }   # 自动加载内置 base 模型
MSP 'lyrics.fillEnds' @{}
MSP 'lyrics.export' @{ outPath = 'D:/music/demo.srt'; format = 'srt' }
```

- `language`：`zh` / `en` / `ja` / `ko` / `auto`；`apply:false` 只识别不写入歌词轨；`mode` 可选 `replace` / `append`
- 默认优先使用安装包内置模型（`resources/whisper/models/ggml-base.bin`）与内置 `whisper-cli.exe`；传入 `modelPath` 可切换 tiny/small 等自备模型
- 识别在本地离线完成，不上传任何音频；长音频请留足超时时间（命令上限 15 分钟）


### 6.2b 歌词对齐（模型时间轴 × 内嵌歌词权重融合 × 人声对齐 · 批量）

```powershell
# 单曲：读取内嵌 LRC/SYLT/LYRICS 作为文本权威，whisper 识别时间轴，再用频谱 onset / 人声能量贴合真实人声
$r = MSP 'lyrics.align' @{ assetId = $aid; language = 'zh'; embeddedWeight = 0.45; reAsr = $true; snap = $true; apply = $true }
$r.result.stats.embeddedTimeline      # 内嵌时间轴一致性：slope / mae / consistent / weight（残差过大时 weight 自动为 0）

# 批量：处理素材库全部歌曲并同时导出每首 .lrc
MSP 'lyrics.alignBatch' @{ all = $true; language = 'zh'; embeddedWeight = 0.45; outDir = 'D:/music/aligned_lrc' }
```

- 算法四步：**① 清洗**（去 credits / 歌名-歌手行 / 识别幻觉，繁转简，语气词归一）→ **② Needleman–Wunsch DP 文本匹配**（内嵌歌词 ↔ ASR 片段）→ **③ 内嵌时间权重**（Theil–Sen 稳健仿射拟合 `ASR ≈ slope×内嵌 + intercept`，仅当 `MAE ≤ 1.0s` 且斜率/截距合理时按 `embeddedWeight` 参与融合，否则权重归零只保留内嵌文本）→ **④ 音频对齐**（300–3500Hz 对数谱正向通量 onset 包络把行首吸附到真实起音；人声频带分句检测行尾——单分句找持续 ≥0.42s 低谷且其后无 ≥0.45s 强能量回归（排除伴奏短鼓点），多分句反向追踪最后活跃尾音跨过句内换气，并用 whisper token 级结束时间提示封顶）。每行同时给出 `start` 与 `end`。
- **漏句局部补识别**：DP 未匹配的歌词若处在较大时间间隙（由相邻已匹配 ASR 锚点界定），自动裁窗二次调用 whisper 识别该间隙，再与漏句做 DP 匹配并吸附起音（`reAsr:false` 可关闭，`maxLocalGaps` 默认 6）。
- **无内嵌歌词**：自动降级为「模型识别文本 + 时间轴 → onset 吸附 / 能量行尾」；也可传 `useEmbedded:false` 强制只用识别文本。
- 返回 `lines`、`via`（每行来源 `asr` / `local` / `interp`）与 `stats`（匹配数、起音吸附数、内嵌时间轴 MAE、内嵌权重、局部补识别统计、警告）；`apply` 默认写入当前工程歌词轨（`mode`: `replace` / `append`）。
- 批量模式返回 `results[]`（每首的成功/失败、行数、统计、可选的完整 `lines`）；`outDir` 指定后会为每首写出 `<歌名>.lrc`。

### 6.2c 在线歌词源（SPW-Lyrics 整合：12 源 + 匹配硬门槛 + 质量排序）

整合了 `https://github.com/GaBoron/SPW-Lyrics` 的歌词源调度、录音匹配与质量排序逻辑，默认在 `lyrics.align` / `lyrics.alignBatch` 中自动启用：每个源用 5 组关键词检索 → MatchEngine 音频元数据硬门槛选歌（标题/艺人/专辑/时长 + 版本/艺人/ISRC/平台 ID 冲突）→ 解析为统一歌词行（TTML / LRC / YRC / KRC / LRCX / 汽水 / PetitLyrics）→ LyricsQualityRanking 质量档案比较（逐字 > 逐行 > 纯文本、时间轴健康、正文完整、起止时间覆盖、和声/对唱/翻译）→ 选出最佳歌词作为文本权威与时间权重参与对齐；本地内嵌歌词与 ASR 明显错配时也会自动切换为在线歌词。

```powershell
# 列出在线歌词源（12 个歌词源 + MusicBrainz 元数据源；LrcShare 源码构建不含共享凭据）
MSP 'lyrics.onlineSources' @{}

# 手动检索《晴天》候选（按源返回匹配分、是否通过自动门槛、自动选择结果）
MSP 'lyrics.onlineSearch' @{ title = '晴天'; artist = '周杰伦'; durationMs = 269000; limit = 5 }

# 指定候选抓取歌词正文（把上面候选对象原样传入，或传 source + remoteId + context）
$hit = (MSP 'lyrics.onlineSearch' @{ title = '晴天'; artist = '周杰伦'; source = 'amll'; limit = 3 }).result.results[0].candidates[0]
MSP 'lyrics.onlineFetch' @{ candidate = $hit; title = '晴天'; artists = @('周杰伦') }

# 自动解析最佳在线歌词（可 apply 载入当前工程；不传 apply 则只返回结果）
MSP 'lyrics.onlineResolve' @{ title = '晴天'; artist = '周杰伦'; durationMs = 269000; apply = $true }

# 对齐时显式指定在线歌词策略 / 源
MSP 'lyrics.align' @{ assetId = $aid; language = 'zh'; onlineLyrics = $true; onlineMode = 'auto'; onlineSources = @('amll','qq','kugou','netease','lunabeat','unison','lrclib','soda','kuwo','apple','petitlyrics') }
```

- 源调度顺序（也是 `lyrics.onlineSources` 的 `dispatchOrder`）：`amll` → `qq` → `kugou` → `netease` → `lunabeat` → `unison` → `lrclib` → `soda` → `kuwo` → `apple` → `petitlyrics` → `lrcshare` → `musicbrainz`（仅元数据，不提供歌词）。
- 默认启用的对齐内置源：**全部 11 个可用歌词源**（LrcShare 因源码构建不含共享凭据自动标记 `unavailable`；MusicBrainz 仅作元数据检索，不参与自动选歌词）。
- `onlineMode`：`auto`（默认，在线歌词质量/时间轴更优、本地缺失或本地与 ASR 错配时才采用） / `always`（在线有命中即优先） / `fallback`（仅本地没有可用时间轴歌词时） / `off`（关闭）。`onlineLyrics:false` 等价关闭。
- 在线歌词解析结果会缓存到 `%APPDATA%\Melody Studio Pro\online-lyrics-cache`（7 天；未命中缓存 24 小时），可传 `onlineCache:false` 跳过；`stats.online` 会返回命中源、匹配分、质量、各源尝试状态（`ok`/`empty`/`rejected`/`ambiguous`/`timeout`/`fetch_failed`/`unavailable` 等），`embeddedSource` 为 `online` / `local` / `none`。

### 6.3 写出 / 转换内嵌歌词标签

```powershell
# 把当前工程歌词与元信息写入新的 MP3（不动原文件）
MSP 'lyrics.writeEmbedded' @{ srcPath = 'D:/music/晚风_withlyrics.mp3'; outPath = 'D:/music/晚风_tagged.mp3'; sylt = $true; txxx = $true }
# 覆盖原文件（临时文件写入 → 读回校验 → 原子替换；原标签保留，缺失属性/封面可在线补全，不生成 .bak）
MSP 'lyrics.writeEmbedded' @{ srcPath = 'D:/music/晚风.flac'; overwrite = $true; onlineMeta = $true }
# 读取任意音频文件的全部标签与内嵌歌词（多格式候选、同步类型、字数、预览）
MSP 'tags.read' @{ path = 'D:/music/晚风_tagged.mp3' }
```

- 支持写回：MP3 / FLAC / OGG / Opus / M4A / WAV（WAV 写 ID3 块；不支持写作的格式返回 `UNSUPPORTED`）
- `sylt`（MP3 逐行同步歌词）、`txxx`（MP3 扩展帧）、`ttml`（M4A/MP4）、`embedCover`（封面）

### 6.4 歌词格式批量转换

```powershell
# 支持导入：LRC / LRC(A2) / SRT / VTT / TTML / YRC / QRC / KRC(加密+明文) / ASS / TXT；导出：lrc / a2 / srt / vtt / ttml / yrc / qrc / txt
MSP 'lyrics.importFile' @{ path = 'D:/lyrics/歌词.srt'; mode = 'replace' }
MSP 'lyrics.export' @{ outPath = 'D:/lyrics/歌词.ttml'; format = 'ttml'; bilingual = $true }
# 不载入工程，只解析文本预览
MSP 'lyrics.parse' @{ text = "[00:01.00]第一行`n[00:04.00]第二行"; format = 'auto' }
```

其它歌词命令：`lyrics.list`、`lyrics.set`、`lyrics.add`、`lyrics.update`、`lyrics.remove`、`lyrics.clear`、`lyrics.shift`（整体平移）、`lyrics.autoWords`（按字均分逐字时间）、`lyrics.fillEnds`（补齐结束时间）、`lyrics.sort`、`lyrics.validate`（校验重叠/倒序/缺结束）、`lyrics.serialize`（只生成文本不落盘）、`lyrics.setStyle`（舞台样式）。

### 6.5 多轨编排（音频 / MIDI / 标记 / 循环）

```powershell
$tr = (MSP 'track.add' @{ type = 'midi'; name = '钢琴' }).result.track
$mc = (MSP 'midi.newClip' @{ trackId = $tr.id; instrument = 'epiano' }).result.clip
MSP 'midi.note.add'    @{ clipId = $mc.id; pitch = 60; time = 0;   dur = 0.5; velocity = 100 }
MSP 'midi.note.add'    @{ clipId = $mc.id; pitch = 64; time = 0.5; dur = 0.5; velocity = 90 }
MSP 'marker.add'       @{ time = 16; name = '副歌' }
$cl = (MSP 'clip.list' @{}).result.clips[0]
MSP 'clip.update'      @{ id = $cl.id; patch = @{ gain = 0.8; fadeIn = 1.5; fadeOut = 2.0 } }
MSP 'clip.split'       @{ id = $cl.id; time = 8 }
MSP 'transport.setLoop' @{ enabled = $true; start = 8; end = 24 }
```

其它：`track.update / remove / move / duplicate / flag / arm`、`group.create / update / remove`、`clip.add / duplicate / remove / reverse / normalize / denoise / exportAudio`、`midi.import / note.update / note.remove / note.clear / updateClip`。

### 6.6 工程保存、打包、重开

```powershell
MSP 'project.save'    @{ path = 'D:/work/晚风.mep' }
MSP 'project.package' @{ dir = 'D:/work/pkg'; zip = $true }    # 工程文件 + 素材 + zip
MSP 'project.new'     @{ force = $true }
MSP 'project.open'    @{ path = 'D:/work/晚风.mep' }
MSP 'project.snapshots' @{}                                    # 撤销栈快照列表；project.undo / redo 可回退
```

### 6.7 导出变体

```powershell
# 整曲混缩（整轨/分轨）
MSP 'export.mixdown' @{ outPath = 'D:/out/晚风.flac'; format = 'flac'; embedLyrics = $true }
MSP 'export.stems'   @{ dir = 'D:/out/stems'; format = 'wav' }
# 只导出某几轨（例如仅伴奏）
MSP 'export.mixdown' @{ outPath = 'D:/out/伴奏.wav'; onlyTrackIds = @('tr_audio_id'); embedLyrics = $false }
# 导出选区 / 循环区间
MSP 'export.selection' @{ outPath = 'D:/out/副歌.wav'; from = 16; to = 32 }
# 单独导出某个片段
MSP 'clip.exportAudio' @{ id = 'cl_xxx'; outPath = 'D:/out/clip.wav' }
```

### 6.8 批量执行与脚本化

```powershell
$body = @{ commands = @(
  @{ command = 'project.new'; args = @{ force = $true } },
  @{ command = 'app.info' }
) } | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:17320/api/batch -ContentType 'application/json' -Body $body
```

```bash
# CLI：从 JSON 文件批量执行
echo '{"commands":[{"command":"app.ping"},{"command":"transport.state"}]}' | node tools/msp-cli.js batch
```

---

## 7. 错误码

| 错误码 | 含义 | 处理建议 |
| --- | --- | --- |
| `UNAUTHORIZED` | Token 缺失或错误（HTTP 401） | 在设置面板核对 Token，或请求头带 `X-API-Token` |
| `BAD_URL` / `INVALID_JSON` / `MISSING_COMMAND` / `INVALID_ARGS` | 请求格式问题（HTTP 400） | 校验 JSON 与字段类型；用 `GET /api/commands` 查参数 |
| `NOT_FOUND` | 路由不存在，或命令里的文件/素材/片段/歌词 id 找不到 | 检查路径是否存在、id 是否来自当前工程 |
| `UNKNOWN_COMMAND` | 命令名不在注册表 | `GET /api/commands` 或 `node tools/msp-cli.js list` 查可用命令 |
| `DIRTY_PROJECT` | 当前工程有未保存修改，`project.new` 未传 `force:true` | 先 `project.save`，或显式传 `force:true` |
| `NO_LYRICS` / `NO_LINES` | 没有歌词可导出/写入，或解析结果为空 | 先导入/识别歌词，或检查文件内容 |
| `DECODE_FAILED` / `READ_FAILED` / `WRITE_FAILED` | 歌词文件解码失败 / 标签读取失败 / 标签写入失败 | 检查文件格式、编码与是否可写 |
| `EXPORT_FAILED` / `SAVE_FAILED` / `PLAY_FAILED` | 导出、保存、播放动作失败 | 检查磁盘空间、输出目录权限、格式支持 |
| `TIMEOUT` | 单条命令超过 15 分钟 | 缩短导出区间或拆分任务 |
| `WINDOW_NOT_READY` / `RENDERER_NOT_READY` | 软件窗口尚未就绪 | 等界面加载完成（`/api/health` 可访问后再试） |
| `PAYLOAD_TOO_LARGE` | 请求体超过 64MB（HTTP 413） | 改用文件路径传参（不要内联大 Base64） |
| `SERVER_ERROR` | 服务内部异常 | 查看软件日志或重试 |

---

## 8. 全部命令参考（100 个）

> 带 `*` 或「必填：是」的参数必须提供；类型为 `object` / `string[]` 的参数直接用 JSON 传递。
> 任何命令都可以用 `POST /api/execute` 或 CLI `run <command>` 调用。

### 应用（app）

#### 1. `app.ping`

连通性测试

参数：无

#### 2. `app.info`

应用版本、运行环境、资产统计

参数：无

#### 3. `app.state`

当前编辑器状态快照（工程、选中、走带、界面）

参数：无


### 工程（project）

#### 4. `project.new`

新建空白工程（当前工程有未保存修改时需传 force:true）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `force` | boolean |  | 为 true 时丢弃未保存的修改直接新建 |

#### 5. `project.open`

打开 .mep 工程文件

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `path` | string | 是 | 工程文件绝对路径 |

#### 6. `project.save`

保存工程到已保存路径（或指定 path）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `path` | string |  | 另存为到该 .mep 路径（可选） |

#### 7. `project.info`

工程概况（元信息、轨道/片段/歌词数量、路径、脏状态）

参数：无

#### 8. `project.get`

获取完整工程 JSON（含轨道、片段、歌词、MIDI、标记等）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `withAssets` | boolean |  | 是否附带素材列表（默认 true） |

#### 9. `project.setMeta`

设置歌曲信息（歌名/歌手/专辑/年份/流派/封面/备注等）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `title` | string |  |  |
| `artist` | string |  |  |
| `album` | string |  |  |
| `year` | string |  |  |
| `genre` | string |  |  |
| `comment` | string |  |  |
| `composer` | string |  |  |
| `track` | string |  | 音轨号 |
| `albumArtist` | string |  |  |
| `cover` | string |  | 封面图片 dataURL 或本地绝对路径 |
| `name` | string |  | 工程名 |

#### 10. `project.setBpm`

设置工程 BPM（速度）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `bpm` | number | 是 | 30–300 |

#### 11. `project.setTimeSignature`

设置拍号

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `num` | number | 是 |  |
| `den` | number | 是 |  |

#### 12. `project.setKey`

设置调性（如 C、Am、G）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `key` | string | 是 |  |

#### 13. `project.setLoop`

设置循环选区（开关 / 起止时间）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `enabled` | boolean |  |  |
| `start` | number |  | 起点（秒） |
| `end` | number |  | 终点（秒） |

#### 14. `project.undo`

撤销上一步操作

参数：无

#### 15. `project.redo`

重做

参数：无

#### 16. `project.snapshots`

列出自动保存的工程快照

参数：无

#### 17. `project.package`

打包工程（工程文件 + 全部素材复制到文件夹，可同时生成 zip）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `dir` | string | 是 | 输出父目录（会在其中创建以工程名命名的文件夹） |
| `name` | string |  | 文件夹 / 工程文件名（默认取歌名或工程名） |
| `zip` | boolean |  | 是否同时生成 zip（默认 true） |


### 素材库（asset）

#### 18. `asset.list`

列出素材库里的音频素材

参数：无

#### 19. `asset.import`

导入本地音频 / MIDI 文件（wav/mp3/flac/ogg/m4a/mid…）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `paths` | string[] | 是 | 文件绝对路径数组；也支持单字符串 path |
| `trackId` | string |  | 导入到指定音频轨（可选） |
| `time` | number |  | 放置的时间位置（秒，默认 0） |

#### 20. `asset.remove`

从素材库删除素材（连带引用它的片段）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |


### 音轨与分组（track）

#### 21. `track.list`

列出所有音轨

参数：无

#### 22. `track.add`

新建音轨（audio / midi）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `type` | string |  | 默认 audio 取值：`audio` / `midi` |
| `name` | string |  |  |

#### 23. `track.remove`

删除音轨（歌词轨不可删除）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |

#### 24. `track.update`

修改音轨属性（名称/颜色/音量/声像/静音/独奏/锁定/编组/乐器）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `name` | string |  |  |
| `color` | string |  |  |
| `volume` | number |  | 0–2（1 = 0 dB） |
| `pan` | number |  | -1（左）～ 1（右） |
| `muted` | boolean |  |  |
| `solo` | boolean |  |  |
| `locked` | boolean |  |  |
| `armed` | boolean |  |  |
| `groupId` | string |  | 分组 id；传空字符串移出分组 |
| `instrument` | string |  | MIDI 轨音色 |

#### 25. `track.move`

上移 / 下移音轨（dir: -1 / 1）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `dir` | number | 是 | -1 上移，1 下移 |

#### 26. `group.list`

列出音轨分组

参数：无

#### 27. `group.create`

新建音轨分组（可同时把某些音轨加入）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `name` | string | 是 |  |
| `trackIds` | string[] |  | 要加入分组的音轨 id 列表 |
| `volume` | number |  | 分组音量（默认 1） |

#### 28. `group.update`

修改分组（名称 / 音量 / 静音 / 独奏）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `name` | string |  |  |
| `volume` | number |  |  |
| `muted` | boolean |  |  |
| `solo` | boolean |  |  |

#### 29. `group.remove`

删除分组（音轨保留，仅移出分组）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |


### 音频片段（clip）

#### 30. `clip.list`

列出音频片段（可按 trackId 过滤）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `trackId` | string |  |  |

#### 31. `clip.add`

把素材库里的素材放到音轨上生成片段

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `assetId` | string | 是 |  |
| `trackId` | string |  |  |
| `time` | number |  | 时间位置（秒，默认 0） |

#### 32. `clip.update`

修改片段属性（位置/时长/入点/速率/增益/淡入淡出/反转/包络/名称/所属音轨）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `patch` | object | 是 | { name, start, duration, inPoint, rate, gain, fadeIn, fadeOut, reverse, envelope:[{t,v}], trackId } |

#### 33. `clip.remove`

删除一个或多个音频片段

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `ids` | string[] | 是 |  |

#### 34. `clip.split`

在指定时间切分音频片段

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `time` | number | 是 | 切分时间（秒，绝对时间轴） |

#### 35. `clip.duplicate`

复制音频片段（叠在右侧，可撤销）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |

#### 36. `clip.reverse`

反转音频片段（切换）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `ids` | string[] | 是 |  |

#### 37. `clip.normalize`

将片段归一化到 -1 dB

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |

#### 38. `clip.denoise`

对片段施加轻量降噪（生成新素材并替换片段）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `strength` | number |  | 0.1–1，默认 0.5 |

#### 39. `clip.exportAudio`

把某个音频片段单独导出为音频文件

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `outPath` | string | 是 |  |
| `format` | string |  | wav/mp3/flac/m4a/ogg/opus（默认按扩展名） |


### MIDI / 钢琴卷帘（midi）

#### 40. `midi.list`

列出 MIDI 片段（可按 trackId 过滤）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `trackId` | string |  |  |

#### 41. `midi.import`

导入 .mid MIDI 文件为新 MIDI 轨道

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `path` | string | 是 |  |
| `time` | number |  | 起始时间（秒，默认按播放头对齐小节） |

#### 42. `midi.newClip`

在播放头位置新建空的 4 小节 MIDI 片段

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `trackId` | string |  | MIDI 轨 id（缺省用当前选中的 MIDI 轨） |
| `instrument` | string |  | 音色 |

#### 43. `midi.note.add`

在 MIDI 片段里添加音符

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `clipId` | string | 是 |  |
| `pitch` | number | 是 | 0–127（60 = C4） |
| `time` | number | 是 | 相对片段起点的秒数 |
| `dur` | number |  | 时长（秒，默认 0.5） |
| `velocity` | number |  | 1–127，默认 100 |

#### 44. `midi.note.update`

修改 MIDI 片段里第 index 个音符

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `clipId` | string | 是 |  |
| `index` | number | 是 |  |
| `pitch` | number |  |  |
| `time` | number |  |  |
| `dur` | number |  |  |
| `velocity` | number |  |  |

#### 45. `midi.note.remove`

删除 MIDI 片段里第 index 个音符

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `clipId` | string | 是 |  |
| `index` | number | 是 |  |

#### 46. `midi.note.clear`

清空 MIDI 片段的全部音符

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `clipId` | string | 是 |  |

#### 47. `midi.updateClip`

修改 MIDI 片段（名称/起点/时长/音色）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `clipId` | string | 是 |  |
| `name` | string |  |  |
| `start` | number |  |  |
| `duration` | number |  |  |
| `instrument` | string |  | piano/epiano/sine/triangle/square/sawtooth/bass/pad/organ/flute |


### 走带 / 播放（transport）

#### 48. `transport.play`

开始播放（从播放头位置）

参数：无

#### 49. `transport.pause`

暂停播放

参数：无

#### 50. `transport.stop`

停止并回到起点

参数：无

#### 51. `transport.seek`

把播放头移动到指定时间（秒）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `time` | number | 是 |  |

#### 52. `transport.state`

获取播放状态 / 当前时间 / BPM / 循环

参数：无

#### 53. `transport.setMasterVolume`

设置主输出音量（0–1）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `volume` | number | 是 |  |

#### 54. `transport.setLoop`

设置循环区间（开关 / 起止秒）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `enabled` | boolean |  |  |
| `start` | number |  | 循环起点（秒） |
| `end` | number |  | 循环终点（秒） |
| `duration` | number |  | 只传 start/end 之一时的区间长度（默认 8 秒） |

#### 55. `transport.setMetronome`

开关节拍器

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `enabled` | boolean | 是 |  |

#### 56. `transport.setSnap`

设置时间轴吸附（开关 / 按拍或按秒 / 细分）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `enabled` | boolean |  |  |
| `unit` | string |  | 按拍或按秒 取值：`beat` / `sec` |
| `div` | number |  | 倍数：1/2/4/8/16（1/16 拍 = 4） |


### 歌词（lyrics）

#### 57. `lyrics.list`

列出全部歌词行（含逐字 / 翻译 / 背景行）

参数：无

#### 58. `lyrics.set`

用给定行替换 / 追加歌词（每行 {start,end,text,trans,words,bg}）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `lines` | object[] | 是 | [{ "start":12.5, "end":16.0, "text":"歌词", "trans":"翻译（可选）" }] |
| `mode` | string |  | 默认 replace 取值：`replace` / `append` |
| `source` | string |  | 来源标记（默认 api） |

#### 59. `lyrics.add`

添加一行歌词

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `text` | string | 是 |  |
| `start` | number |  | 开始时间（秒） |
| `end` | number |  | 结束时间（秒） |
| `trans` | string |  | 翻译（双语） |

#### 60. `lyrics.update`

修改一行歌词（文本 / 时间戳 / 翻译 / 逐字 / 背景行）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `patch` | object | 是 | { text, start, end, trans, words:[{text,t,d}], bg } |

#### 61. `lyrics.remove`

删除指定歌词行

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `ids` | string[] | 是 |  |

#### 62. `lyrics.clear`

清空全部歌词

参数：无

#### 63. `lyrics.parse`

解析一段歌词文本（LRC / SRT / VTT / TTML / YRC / QRC / KRC / TXT…）——不修改工程

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `text` | string | 是 |  |
| `format` | string |  | 默认 auto |

#### 64. `lyrics.serialize`

把当前歌词序列化为指定格式文本（lrc / a2 / srt / vtt / ttml / yrc / qrc / txt）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `format` | string |  | 默认 lrc |
| `bilingual` | boolean |  | 是否包含翻译（默认 true） |
| `withMeta` | boolean |  | 是否带 [ti:][ar:] 头（默认 true） |

#### 65. `lyrics.export`

导出歌词文件到指定路径（lrc / a2 / srt / vtt / ttml / yrc / qrc / txt）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `outPath` | string | 是 |  |
| `format` | string |  | 默认按扩展名或 lrc |
| `bilingual` | boolean |  |  |
| `withMeta` | boolean |  |  |

#### 66. `lyrics.importFile`

导入本地歌词文件（.lrc/.srt/.vtt/.ttml/.yrc/.qrc/.krc/.txt/.ass 等）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `path` | string | 是 |  |
| `mode` | string |  | 默认 replace 取值：`replace` / `append` |

#### 67. `lyrics.shift`

整体平移全部歌词时间戳（秒，正数后移 / 负数前移）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `delta` | number | 是 | 例如 0.5 或 -1.2 |

#### 68. `lyrics.validate`

校验歌词时间戳（倒序 / 重叠 / 缺结束时间 / 负时间等）

参数：无

#### 69. `lyrics.autoWords`

为歌词行按字符均分生成逐字时间

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `all` | boolean |  | true = 全部行；默认仅未逐字的行 |

#### 70. `lyrics.fillEnds`

自动补齐 / 修正歌词结束时间

参数：无

#### 71. `lyrics.sort`

按开始时间排序歌词行

参数：无

#### 72. `lyrics.readEmbedded`

读取音频文件内嵌歌词（ID3 USLT/SYLT/TXXX、Vorbis LYRICS、MP4 ©lyr/TTML、APE 等）并可载入工程

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `path` | string |  | 音频文件绝对路径（与 assetId 二选一） |
| `assetId` | string |  | 素材库里的素材 id |
| `index` | number |  | 选择第几段内嵌歌词（默认 0） |
| `field` | string |  | 按标签字段名选择，如 USLT / SYLT / LYRICS |
| `apply` | boolean |  | 是否载入到歌词编辑器（默认 true） |
| `mode` | string |  | 默认 replace 取值：`replace` / `append` |

#### 73. `lyrics.writeEmbedded`

把当前歌词与元信息写入音频文件标签（内嵌歌词）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `srcPath` | string |  | 源音频路径（默认用工程记录的内嵌来源） |
| `assetId` | string |  | 素材库素材 id（替代 srcPath） |
| `outPath` | string |  | 输出到新文件（推荐，不改原文件） |
| `overwrite` | boolean |  | true 时覆盖原文件（临时文件写入 → 读回校验 → 原子替换，失败不改动原文件；不生成 .bak） |
| `sylt` | boolean |  | MP3 同时写 SYLT 同步歌词（默认 true） |
| `ttml` | boolean |  | M4A/MP4 写 TTML（默认 false） |
| `txxx` | boolean |  | MP3 写 TXXX 扩展帧（默认 true） |
| `embedCover` | boolean |  | 是否写入封面（默认按工程设置） |
| `onlineMeta` | boolean |  | 缺失标题 / 歌手 / 专辑 / 年份 / 封面时用 SPW-Lyrics 在线元数据源补全（默认 true，只补缺失项） |

#### 74. `lyrics.setStyle`

调整歌词舞台样式（字体/字号/颜色/描边/高亮/背景/对齐）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `patch` | object | 是 | { fontFamily, fontSize, weight, color, dim, highlight, accent, background, align, showTranslation, karaoke, blurCover, lineGap } |


### 语音识别（asr）

#### 75. `asr.info`

查看内置 whisper / ffmpeg / 模型状态

参数：无

#### 76. `asr.models`

列出可用模型（内置 + 用户目录）

参数：无

#### 77. `asr.transcribe`

用本地 whisper.cpp 识别音频人声生成带时间轴的歌词

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `assetId` | string |  | 素材库里的音频素材 id（与 path 二选一） |
| `path` | string |  | 本地音频文件路径（不存在素材库时会先导入） |
| `language` | string |  | zh / en / ja / ko / auto（默认设置值） |
| `prompt` | string |  | 歌名 / 歌手 / 关键词提示 |
| `modelPath` | string |  | 指定 ggml 模型路径（默认内置模型） |
| `apply` | boolean |  | 是否把识别结果写入歌词轨道（默认 true） |
| `mode` | string |  | 默认 replace 取值：`replace` / `append` |


### 导出（export）

#### 78. `export.mixdown`

混缩导出成品音频（wav / mp3 / flac / m4a / ogg / opus；可内嵌歌词与封面）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `outPath` | string | 是 | 输出文件绝对路径（扩展名需与 format 匹配） |
| `format` | string |  | wav / mp3 / flac / m4a / ogg / opus（默认按扩展名或 mp3） |
| `bitrate` | string |  | mp3 等有损格式码率，默认 320k |
| `sampleRate` | number |  | 默认 44100 |
| `from` | number |  | 导出起点（秒，可选） |
| `to` | number |  | 导出终点（秒，可选） |
| `onlyTrackIds` | string[] |  | 仅混缩这些音轨（可选） |
| `embedLyrics` | boolean |  | 是否写入内嵌歌词与标签（默认 true） |
| `embedCover` | boolean |  | 是否写入封面（默认 true） |
| `lyricMode` | string |  | 内嵌歌词模式（默认 lrc） 取值：`lrc` / `lrc+sylt` / `ttml` |

#### 79. `export.stems`

分轨导出：每条音轨单独导出为一个文件

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `dir` | string | 是 | 输出目录 |
| `format` | string |  | wav / mp3 / flac…（默认 wav） |

#### 80. `export.selection`

把时间选区（或循环区间）导出为音频文件

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `outPath` | string | 是 |  |
| `from` | number |  | 起点（秒，缺省用循环选区或选中片段） |
| `to` | number |  | 终点（秒） |
| `format` | string |  |  |
| `embedLyrics` | boolean |  | 默认 false |


### 媒体标签（tags）

#### 81. `tags.read`

读取音频文件的全部标签与内嵌歌词（多容器）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `path` | string | 是 |  |


### 标记点（marker）

#### 82. `marker.list`

列出时间轴标记点

参数：无

#### 83. `marker.add`

在指定时间添加标记点

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `time` | number |  | 时间（秒，缺省用播放头） |
| `name` | string |  | 标记名称（默认“标记 N”） |

#### 84. `marker.update`

修改标记点（名称 / 时间 / 颜色）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |
| `name` | string |  |  |
| `time` | number |  |  |
| `color` | string |  |  |

#### 85. `marker.remove`

删除标记点

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `id` | string | 是 |  |


### 界面（ui）

#### 86. `ui.openBottom`

切换底部面板（lyrics 歌词 / piano 钢琴卷帘 / mixer 混音台）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `tab` | string | 是 | 取值：`lyrics` / `piano` / `mixer` |

#### 87. `ui.theme`

切换深浅色主题（dark / light / auto）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `theme` | string | 是 | 取值：`dark` / `light` / `auto` |

#### 88. `ui.waveformView`

切换时间轴波形 / 频谱视图

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `view` | string | 是 | 取值：`wave` / `spectrum` |

#### 89. `ui.stage`

打开 / 关闭 / 切换歌词舞台（Apple Music 风格全屏歌词）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `action` | string |  | 默认 toggle 取值：`open` / `close` / `toggle` |


### 设置（settings）

#### 90. `settings.get`

读取应用设置（主题、吸附、节拍器、ASR、导出等）

参数：无

#### 91. `settings.set`

修改应用设置（浅合并；对象类型如 asr / export 会逐键合并）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `patch` | object | 是 | 要修改的设置项，例如 {"theme":"light","metronome":true} |


### 歌词对齐（lyrics · 2.2.0 新增，2.2.2 起止时间精修）

#### 92. `lyrics.align`

歌词对齐：whisper.cpp 模型识别时间轴 + 内嵌歌词文本权威与时间权重融合（残差大时自动降权）+ 起音吸附 / 人声能量行尾 + 漏句局部补识别

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `assetId` | string |  | 素材库素材 id（与 path 二选一） |
| `path` | string |  | 本地音频路径（不在素材库时自动导入） |
| `language` | string |  | zh / en / ja / ko / auto（默认设置值） |
| `prompt` | string |  | 歌名 / 歌手 / 关键词提示（可选） |
| `modelPath` | string |  | 指定 ggml 模型路径（默认设置值 / 内置模型） |
| `embeddedWeight` | number |  | 内嵌时间轴权重 0–1，默认 0.45；内嵌时间与音频残差 >1s 时自动归零 |
| `useEmbedded` | boolean |  | 是否读取内嵌歌词作为文本权威（默认 true） |
| `reAsr` | boolean |  | 是否对漏句间隙局部二次识别（默认 true） |
| `snap` | boolean |  | 是否启用起音吸附 + 能量行尾（默认 true） |
| `maxLocalGaps` | number |  | 最多补识别间隙数（默认 6） |
| `onlineLyrics` | boolean |  | 是否启用在线歌词源检索（默认 true；false 关闭） |
| `onlineMode` | string |  | auto / always / fallback / off（默认 auto） |
| `onlineSources` | string[] |  | 只启用指定在线歌词源 id（缺省全部可用歌词源） |
| `onlineCache` | boolean |  | 是否使用在线歌词缓存（默认 true） |
| `onlineTimeoutMs` | number |  | 在线歌词检索总超时毫秒（默认 30000） |
| `engine` | string |  | `whisper`（默认）/ `spw`（SPW 离线 AI 打轴：内嵌 HubertFA + HTDemucs） |
| `spwLead` | number |  | SPW 打轴提前量秒（默认 0.45） |
| `apply` | boolean |  | 是否写入当前工程歌词轨道（默认 true） |
| `mode` | string |  | replace / append（默认 replace） |

#### 93. `lyrics.alignBatch`

批量歌词对齐：多首音频依次执行「模型识别 + 内嵌歌词融合 + 人声对齐」，可导出每首 .lrc

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `assetIds` | string[] |  | 素材 id 列表 |
| `paths` | string[] |  | 本地音频路径列表（不在素材库时自动导入） |
| `all` | boolean |  | true = 处理素材库中所有带本地路径的音频 |
| `language` / `prompt` / `modelPath` | string |  | 同 `lyrics.align` |
| `embeddedWeight` / `useEmbedded` / `reAsr` / `snap` / `maxLocalGaps` |  |  | 同 `lyrics.align` |
| `onlineLyrics` / `onlineMode` / `onlineSources` / `onlineCache` / `onlineTimeoutMs` |  |  | 同 `lyrics.align`（每首歌独立启用在线歌词检索） |
| `engine` / `spwLead` |  |  | 同 `lyrics.align`（`engine:"spw"` 时批量走内嵌 HubertFA + HTDemucs 离线打轴） |
| `outDir` | string |  | 可选：每首导出 `<歌名>.lrc` 的目录 |
| `includeLines` | boolean |  | 返回结果是否含完整歌词行（默认 true） |

### 在线歌词源（lyrics · 2.3.0 新增，SPW-Lyrics 整合）

#### 94. `lyrics.onlineSources`

列出在线歌词源：调度顺序、优先级、是否有歌词、是否可用、默认启用、说明

参数：无。返回 `{ count, lyricSourceCount, sources[] }`（`lrcshare` 的 `available:false` 表示源码构建不含共享凭据；`musicbrainz` 的 `hasLyrics:false` 表示仅元数据）。

#### 95. `lyrics.onlineSearch`

手动检索在线歌词候选（不抓正文）：每个源用 5 组关键词检索，按 MatchEngine 硬门槛打分，返回各源候选与 `autoPick`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `title` | string | 是 | 歌名（与 `path` 至少提供一个；`path` 可从文件名补全） |
| `artist` / `artists` | string / string[] |  | 歌手（支持 `/、& feat.` 等分隔） |
| `album` | string |  | 专辑（可选） |
| `durationMs` / `durationSec` | number |  | 音频时长（用于时长匹配门槛） |
| `path` | string |  | 音频路径（文件名 `歌手 - 歌名` 可自动补全查询） |
| `source` | string |  | 只查指定源 id（如 `amll` / `qq` / `kugou` / `netease` / `lunabeat` / `unison` / `lrclib` / `soda` / `kuwo` / `apple` / `petitlyrics` / `lrcshare` / `musicbrainz`） |
| `sources` | string[] |  | 要查询的源 id 列表（缺省全部） |
| `keyword` | string |  | 自定义搜索关键词（缺省生成 5 组） |
| `limit` | number |  | 每个源返回候选数（默认 10） |
| `includeMetadata` | boolean |  | 是否包含 MusicBrainz 元数据源（默认 true） |

返回 `{ ok, query, queries[], results[] }`；每个源结果含 `source/name/status/count/autoPick/ambiguous/candidates[]`，候选含 `remoteId/title/artists/album/durationMs/context/match{score,titleScore,artistScore,durationScore,sameRecording,passesAutomaticGate,versionConflict,artistConflict}`。

#### 96. `lyrics.onlineFetch`

抓取指定在线歌词候选的正文并解析成统一歌词行（TTML / LRC / YRC / KRC / LRCX / 汽水 / PetitLyrics）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `candidate` | object |  | `lyrics.onlineSearch` 返回的候选对象（含 `source/remoteId/context/title/artists`）；推荐直接传它 |
| `source` | string |  | 候选来源 id（未传 `candidate` 时必填） |
| `remoteId` | string |  | 候选在该源的 id（未传 `candidate` 时必填） |
| `context` | object |  | 候选抓取上下文（由 `onlineSearch` 返回；如 QQ 的 songmid、LunaBeat 的 TTML URL、汽水 track 等） |
| `title` / `artists` / `album` / `durationMs` |  |  | 用于清洗与匹配打分 |
| `externalIds` / `metadata` | object |  | 可选附加元信息 |

返回 `{ ok, source, sourceName, candidate, match{score,sameRecording,passesAutomaticGate}, quality, profile, metadata, lines[], lrc }`；`lines[]` 含 `startMs/endMs/text/translation/romanization/background/words[]`。

#### 97. `lyrics.onlineResolve`

自动解析在线歌词：按 SPW-Lyrics 的源调度、5 组关键词、MatchEngine 硬门槛、质量排序选出最佳歌词；可同时应用（`apply:true`）到当前工程歌词轨

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `title` | string |  | 歌名（与 `path` 至少提供一个） |
| `artist` / `artists` | string / string[] |  | 歌手 |
| `album` | string |  | 专辑 |
| `durationMs` / `durationSec` | number |  | 时长 |
| `path` | string |  | 音频路径（文件名可补全查询） |
| `sources` | string[] |  | 启用源 id 列表（缺省全部歌词源） |
| `cache` | boolean |  | 是否使用本地解析缓存（默认 true） |
| `timeoutMs` | number |  | 总超时毫秒（默认 30000） |
| `apply` | boolean |  | true = 同时载入当前工程歌词轨道（需要已打开工程） |
| `mode` | string |  | replace / append（默认 replace） |

返回 `{ ok, found, source, sourceName, candidate, match{score,titleScore,artistScore,albumScore,durationScore,sameRecording,...}, quality, profile, metadata, lrc, lineCount, lines[], attempts[], alternatives[], cached, durationMs, earlyStop }`；未命中时返回 `{ ok:true, found:false, attempts[] }`。`attempts[]` 说明每个源为何未采用（`empty` / `rejected` / `ambiguous` / `timeout` / `fetch_failed` / `unavailable` / `error`）。

#### 98. `lyrics.spwInfo`

SPW-Lyrics 离线 AI 打轴引擎状态：检查内嵌 **HubertFA 歌声对齐模型**（`1218_hfa_model_new_dict/model.onnx` + 词典）与 **HTDemucs 人声分离模型**（`htdemucs_embedded.onnx`）以及推理运行时是否就绪（无需打开工程）。

无参数。返回 `{ ok, available, reason, engine, engineName, mode, root, modelsDir, models{demucs{name,file,size,exists},hubertfa{name,file,size,exists,vocab}}, totalModelMB, runtime{...} }`。

- 配合 `lyrics.align` / `lyrics.alignBatch` 的 `engine:"spw"` 使用：无需 whisper 模型，直接按歌词文本用 HubertFA 音素帧 + HTDemucs 人声分离做 Viterbi 强制对齐，每行输出开始时间并按下一行推算结束时间；本地内嵌/在线歌词文本仍是权威来源。
- 模型与推理程序随安装包内嵌在 `resources/spw/`（`msp-spw-align.exe` + `models/` + `syllables/zh-cn.txt`，约 700 MB），解压即用、离线运行、音频不上传。

#### 99. `lyrics.autoAlign`

全自动打轴 + 歌曲信息写回（SPW-Lyrics 风格工作流）：自动读取内嵌歌词 / 在线歌词源 → SPW 离线 AI 打轴（HubertFA + HTDemucs，输出逐行起止时间与模型路径推导的逐字时间）→ SPW 找不到歌词或不可用时自动回退 Whisper 模型 → 清理标题中的 `(V0)`/`[V0]`/`【V0】` 与「歌手 -」前缀，合并本地标签与在线元数据（标题/歌手/专辑/年份/流派/封面）并自动填入右侧检查器（只补空，不覆盖手填）→ 可选把歌词与歌曲属性事务式写回原音频文件 → 单曲应用时用 HTDemucs 已分离结果生成独立「人声」「伴奏」两条音轨（混音台分别调音量）。

```powershell
# 单曲全自动：在线歌词 → SPW 自动打轴（含逐字）→ 自动载入歌词轨 → 写回原文件
MSP 'lyrics.autoAlign' @{ assetId = $aid; writeBack = $true }

# 批量全自动：处理素材库全部本地音频，逐首写回并保留原有歌曲属性
MSP 'lyrics.autoAlign' @{ all = $true; writeBack = $true; includeLines = $false }
```

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `assetId` / `path` | string |  | 单曲素材 id 或本地路径（不在素材库会自动导入） |
| `assetIds` / `paths` / `all` | array / boolean |  | 批量指定；`all:true` 处理素材库中所有带本地路径的音频 |
| `writeBack` | boolean |  | true 时写回原文件：保留源标签，缺失标题/歌手/专辑/年份/封面用在线元数据补全；写回前清理 `(V0)` 与标题中的歌手前缀；临时文件读回校验后原子替换，失败不改文件、不生成 `.bak` |
| `onlineMeta` | boolean |  | 写回时是否在线补全缺失歌曲信息 / 封面（默认 true） |
| `onlineLyrics` / `onlineMode` | boolean / string |  | 在线歌词开关与策略（默认开启 `auto`） |
| `engine` | string |  | 首选引擎：`spw`（默认）/ `whisper`；`spw` 无歌词时自动回退 `whisper` |
| `separateStems` | boolean |  | SPW 打轴时同时导出 HTDemucs 人声/伴奏 WAV 并在单曲应用时生成独立音轨（默认 true） |
| `sylt` / `ttml` / `txxx` | boolean |  | MP3 / M4A 写回选项（默认 `sylt:true, txxx:true`） |
| `apply` / `mode` | boolean / string |  | 单曲时是否载入当前工程歌词轨（默认 true；`replace` / `append`） |
| `includeLines` | boolean |  | 返回结果是否包含歌词行（默认 true） |

返回 `{ ok, total, succeeded, failed, applied, count, metaApplied, stems?, results:[{ assetId, assetName, path, ok, engine, count, stats, embeddedSource, onlineSource, via, lines?, stems?, meta?, writeBack:{ok,verified,lyricCount,tags,onlineMeta}|{ok:false,error} }], lines?, writeBack? }`；`lines[].words` 为逐字时间 `{text,t,d}`。单曲应用且 `separateStems:true` 时，`stems` 为 `{ tracks, vocals, accompaniment }`（已生成的独立音轨与缓存 WAV 路径），`metaApplied` 表示已把清理/补全后的歌曲信息写入工程。

---

### 人声 / 伴奏分离（stems · 2.3.2 新增）

#### 100. `stems.separate`

用 SPW 内置的 HTDemucs 模型把一首歌分离为独立的**人声**与**伴奏**（`vocals.wav` / `accompaniment.wav`，16-bit PCM 立体声，缓存在用户数据目录 `stems/<歌名>-<路径hash>/`），并在当前工程里生成「人声」「伴奏」两条独立音频轨；两条轨在混音台中各有推子、声像、静音 M / 独奏 S，可分别调节音量。

```powershell
# 按素材 id 分离并载入为独立音轨
MSP 'stems.separate' @{ assetId = $aid }

# 只分离不入轨（apply:false），强制重新分离（force:true）
MSP 'stems.separate' @{ path = 'D:\music\song.mp3'; apply = $false; force = $true }
```

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | :---: | --- |
| `assetId` | string |  | 素材库中音频素材 id（与 `path` 二选一） |
| `path` | string |  | 本地音频路径（不在素材库时自动导入） |
| `apply` | boolean |  | 是否把分离结果载入当前工程为「人声」「伴奏」两条独立音轨（默认 true） |
| `force` | boolean |  | `true` 忽略缓存重新分离（默认 false；缓存命中直接复用） |

返回 `{ ok, unsupported?, already?, cached?, assetId, vocals, accompaniment, durationMs, tracks:[{id,name,stem}], reason? }`；错误码：`NOT_FOUND`（素材 / 文件不存在）、`UNSUPPORTED`（当前平台的 SPW 运行时为旧版冻结 exe，不支持 stems 导出，请更新 exe）、`STEMS_FAILED`（分离失败或超时）。

---

## 9. 常见问题

**Q：接口调用返回「无法连接」？**
A：确认软件已启动；打开「设置 → 应用接口」看是否运行中及实际端口；若端口被占用会自动顺延，可看健康检查里的 `server.url`。

**Q：我改了端口/Token 后旧地址失效？**
A：配置保存后服务会立即重启到新端口；用新地址访问，`/api/health` 返回实际生效地址。

**Q：为什么安装版没有 `node` 也能调？**
A：接口是 HTTP 服务，任意 HTTP 客户端都行：curl、PowerShell `Invoke-RestMethod`、Python `requests`/`urllib`、Postman、浏览器控制台。`tools/msp-cli.js` 只是可选封装（需 Node.js 18+；安装版位于 `安装目录\resources\tools\`）。

**Q：`asr.info` 里 `whisper.builtin` 为 false？**
A：开发源码模式（未打包）下若系统没有 whisper-cli，会显示未找到；Windows 安装包/免安装包已内置 `resources/whisper/whisper-cli.exe`、依赖 DLL 与 `models/ggml-base.bin`，`asr.info` 会返回 `builtin: true` 与内置模型路径。`asr.models` 中 `builtin: true` 的模型即安装包内置模型（不可删除，默认优先使用）。

**Q：导出时提示找不到 ffmpeg？**
A：Windows 安装包/免安装包已内置 `resources/ffmpeg/ffmpeg.exe`，程序会自动识别使用；开发模式下需系统 `PATH` 中有 ffmpeg，或在「设置 → 语音识别」/「导出」中手动指定。

**Q：内嵌歌词写入为什么没生效？**
A：确认目标扩展名在支持范围（MP3 / FLAC / OGG / Opus / M4A / WAV）；传了 `outPath` 时检查返回的 `dest` 与 `lyricCount`，再用 `tags.read` 读回确认（MP3 默认同时写 USLT、SYLT、TXXX:LYRICS 三个字段）。

**Q：覆盖写回后原来的标题 / 歌手 / 专辑 / 封面会丢吗？还会生成 .bak 吗？**
A：不会丢。写回前会读取源文件标签作为底稿，工程或对齐结果里只有非空字段才覆盖；标题为空时回退为源标题或文件名，不会写成“未命名工程”。写入流程为「临时文件 → 读回校验 → 原子替换」，失败不改动原文件；当前版本起不再生成永久 `.bak` 伴随文件（旧版本遗留的 `.bak` 可手动删除，或作为旧版备份保留）。