# Melody Studio Pro 2.4.0

> 轻量化本地音乐编辑器 · **Apple Liquid Glass 液态玻璃界面（2.4.0）** + 多轨编排（DAW） + 多格式歌词引擎 + 本地语音转歌词（ASR） + 歌词对齐 + 在线歌词源（SPW-Lyrics 整合） + 钢琴卷帘 + 混音台 + 歌词舞台
> Electron 桌面应用（Windows 优先，macOS 也可打包），全部音频解析、歌词解析、标签读写都在本地完成；仅在开启歌词对齐的「在线歌词源」或手动在线检索时才会联网获取歌词文本，音频文件绝不上传。

## 📦 下载与安装（Windows x64 · 2.4.0）

| 文件 | 大小 | 说明 |
| --- | --- | --- |
| [Melody Studio Pro 2.4.0 安装包](https://aka.doubaocdn.com/s/rjkxQiEXOd) | 约 543 MB | NSIS 安装程序，已内嵌 ffmpeg、whisper.cpp + Whisper Base、SPW 离线 AI 打轴（HTDemucs + HubertFA）模型与运行时；**2.4.0 全新 Liquid Glass 液态玻璃界面** |
| [Melody Studio Pro 2.4.0 免安装版 ZIP](https://aka.doubaocdn.com/s/YKmfaa5Br7) | 约 646 MB | 解压即用 |
| [SHA256 校验和](https://aka.doubaocdn.com/s/WOKCEB58tb) | — | 2.4.0 安装包 / ZIP / 源码包校验值 |

> 仓库同时包含 `resources/` 下大体积二进制的分片（受 GitHub 单文件 100 MB 限制，已拆为 `.partNNN`）：克隆后执行 `node tools/restore-resources.js` 即可按 SHA-256 还原 ffmpeg / whisper / SPW 模型与推理程序；也可以直接下载上方安装包或免安装版。

![主界面（深色）](docs/screenshots/main-dark.png)

## ✨ 核心亮点

| 模块 | 能力 |
| --- | --- |
| **Liquid Glass 液态玻璃界面（2.4.0 新）** | 全界面升级为 Apple Liquid Glass（基于单一 `liquid-glass` v2.0 规范）：玻璃只用于标题栏、浮动走带坞、侧栏、检查器、状态栏与菜单/面板/Toast/舞台控件等**浮动功能层**，时间轴、轨道、检查器卡片、歌词行、混音台通道等**内容层保持实色**保证可读性；顶栏/走带坞/菜单/Sheet/Toast 启用真折射（`refraction.js` 位移 + RGB 色散 + 边缘高光 + 顶部 sheen，自动清理 SVG filter），子菜单遵守「玻璃不叠玻璃」改实色；完整深浅色令牌 + 强调色跟随（`color-mix`）；Apple 分段控件、开关、胶囊按钮、旋钮与推子重绘；支持系统 + 应用内「减少透明度 / 减少动态效果」双开关与 `prefers-contrast` 高对比度、无 `backdrop-filter` 不透明兜底；100 个接口命令与全部既有功能零回归 |
| **多轨编排** | 音频轨 / MIDI 轨 / 歌词轨；增删改、颜色标记、静音 M、独奏 S、锁定、录音预备 ●、音量、音轨分组；片段拖拽 / 移动 / 切割 / 复制 / 粘贴 / 删除 / 变速（0.5×～2× 磁带变速，在检查器调节）/ 淡入淡出 / 音量包络（点击添加节点，拖动调节）/ 循环选区 |
| **时间轴** | 小节 + 秒双刻度标尺、标记点（前奏/主歌/副歌…，点击跳转、右键改名删除）、循环区间、网格吸附（1/16～1/2 拍）、**磁吸对齐轴**（拖动/裁剪片段与歌词行时自动吸附播放头、循环区边缘、标记点，以及其他片段/歌词行的起止边缘，并显示黄色参考线与目标标签；按住 Shift 临时绕过）、缩放（Ctrl+滚轮 / 滑杆 / 适应全曲）、跟随播放头、横向滚动条 |
| **波形 / 频谱** | 波形视图与频谱视图一键切换，方便找人声、找静音位置；素材缩略图与轨道波形都为本地 Canvas 实时绘制 |
| **歌词编辑器** | 逐行编辑（开始/结束时间、主歌词、翻译）、行内增删/上下移动/试听定位、**打轴模式**（播放时按 T / 空格逐行打点）、**自动逐字**、**整体偏移**（前后平移全部时间戳）、时间戳校验（倒序 / 重叠 / 越界 / 空文本）、来源徽标（手动 / 导入 / 内嵌 / ASR） |
| **多格式内嵌歌词读写** | 读取并编辑音频文件内嵌的**多种歌词格式**（见下表），可选择任意一段载入编辑器；修改后**写回**音频文件（另存为新文件，或覆盖原文件：临时文件读回校验后原子替换、保留原有歌曲属性，不再生成 `.bak` 伴随文件），支持同时写入 USLT + SYLT + TXXX 或 TTML |
| **歌词导出** | LRC（含增强逐字与双语）、A2 扩展 LRC、SRT、VTT、TTML（Apple Music 逐字）、YRC、QRC、TXT；导入支持 LRC / A2 / SPL / ESLyric / SRT / VTT / TTML / YRC / QRC / KRC（加密 KRC 自动 XOR + zlib 解密）/ ASS / TXT |
| **歌词对齐（2.2 新）** | 用 whisper.cpp 模型识别歌词时间轴，以音频内嵌歌词为**文本权威 + 时间权重**（Theil–Sen 检验内嵌时间轴一致性，残差大自动降权归零），再以频谱通量 onset 吸附起音，并按**分句感知**的人声频带能量检测每行**开始与结束时间**（单分句识别持续低谷并排除伴奏短鼓点误判，多分句跨过句内换气收在尾音，whisper token 级时间提示封顶行尾），让每句人声与歌曲对齐；DP 文本匹配 + 漏句局部裁窗二次识别；支持**批量模式**（多首歌曲顺序对齐、结果预览、逐首载入、一键导出全部 LRC）与 API `lyrics.align` / `lyrics.alignBatch` |
| **全自动打轴 + 独立人声/伴奏（2.3.2 新）** | 歌词对齐面板默认「SPW 全自动打轴」：自动读取内嵌/在线歌词 → SPW 离线打轴 → 自动载入歌词轨 → 写回原文件 → 用 HTDemucs 已分离结果生成「人声」「伴奏」两条独立音轨，混音台分别调音量 / 静音 / 独奏 / 声像（也可在混音台点「分离人声 / 伴奏」）；导入与对齐时自动清理标题/文件名里的 `(V0)`、`[V0]` 与「歌手 -」前缀，并把本地标签 + 在线元数据（标题/歌手/专辑/年份/流派/封面）自动填入右侧检查器，只补空不覆盖手填；新增 API `stems.separate`（第 100 个命令） |
| **SPW 离线 AI 打轴（2.3 新，内嵌模型）** | 将 SPW-Lyrics 的离线打轴引擎移植为可执行程序并**内嵌进安装包**（`resources/spw/`，约 700MB）：**HTDemucs 人声分离模型 + HubertFA 歌声对齐模型（含词典与中文读音表）** + ONNX Runtime 推理运行时，无需安装 Python 或联网。对齐面板「对齐引擎」选择 **SPW 离线 AI 打轴** 后：HTDemucs 分离人声 → HubertFA 帧级音素后验 → 音素级 Viterbi 强制对齐，输出每行**开始时间与结束时间**，并输出模型级**逐字起止时间**（旧版或词级解析失败时按字符均分兜底）；已有时间轴时使用 ±3s 锚定窗口细化，纯音乐/伴奏自动识别并跳过。单曲约 3–6 分钟（CPU 而定），提供 `lyrics.spwInfo` API 与进度回报 |
| **在线歌词源（2.3 新，SPW-Lyrics 整合）** | 整合 [SPW-Lyrics](https://github.com/GaBoron/SPW-Lyrics) 的源调度、录音匹配与质量排序逻辑：**12 个歌词源 + MusicBrainz 元数据**（AMLL TTML DB / QQ音乐 / 酷狗 / 网易云 / LunaBeat / Unison / LRCLIB / 汽水 / 酷我 / Apple Music·lrc.red / PetitLyrics / LrcShare*），支持 TTML / LRC / 增强 LRC / YRC / KRC / 汽水 / 酷我 LRCX / PetitLyrics XML 解析；按 5 组关键词检索 → 标题/艺人/专辑/时长硬门槛 + 版本/艺人/ISRC/平台 ID 冲突检测 → 逐字优先/时间轴健康/正文完整/覆盖度/翻译质量排序；在歌词对齐中自动选用更优在线歌词，并可在本地歌词与 ASR 错配时自动切换；支持 UI 开关、批量模式、4 个新 API 命令（`lyrics.onlineSources/Search/Fetch/Resolve`）。*LrcShare 源码构建不含共享凭据，UI/API 中标记 unavailable |
| **本地语音转歌词** | 集成 whisper.cpp（本地离线识别），导入音频一键生成带时间轴的歌词，结果直接进入歌词编辑器校对；模型按需下载（tiny / base / small / medium-q5_0 / large-v3-turbo-q5_0，hf-mirror 优先）或导入本地 ggml 模型 |
| **MIDI / 钢琴卷帘** | 导入 `.mid/.midi` 文件；可视化钢琴卷帘，绘制 / 选择 / 移动 / 拉伸 / 调力度 / 量化 / 删除音符；10 种内置基础音色（大钢琴、电钢琴、正弦、三角、方波、锯齿、贝斯、Pad、风琴、长笛），离线混缩同样生效 |
| **混音台** | 主输出 + 分组 + 每条音轨的推子（-60～+6 dB）、声像、峰值电平表、M / S、分组统一音量与静音；所有改动实时作用于播放与离线导出 |
| **录音** | 麦克风实时录制到音频轨，实时电平 + 波形，支持节拍器同步；录完自动生成素材与片段 |
| **节拍器** | 可调 BPM、拍号（4/4、3/4、2/4、6/8、5/4、7/8、12/8、3/8）、TAP 打拍测速、强拍重音；播放 / 录音时可随时开关 |
| **导出** | 混缩成品 WAV / MP3 / FLAC / OGG / Opus / M4A（可勾选内嵌歌词 USLT+SYLT+TXXX 或 TTML、内嵌封面）；选区 / 选定片段单独导出；分轨导出（每轨独立文件）；只导出选中片段范围 |
| **工程文件 `.mep`** | JSON 工程，保存全部音轨、片段、MIDI、歌词、标记、循环区间、歌词样式与素材引用；**工程打包**功能会把 `.mep` 与所有用到的音频一起复制进一个文件夹并可压缩为 ZIP，发给别人不丢素材；**自动快照**（默认 60s 一次，保留 8 份，可恢复） |
| **歌词舞台** | 全屏 Apple Music 风格歌词舞台：逐行高亮、逐字卡拉 OK 填充、双语翻译、模糊封面背景、字体 / 字号 / 颜色 / 对齐 / 行距自定义；支持 `F` 一键打开 |
| **内置组件** | 安装包**内置 ffmpeg 7.1.1**（MP3/FLAC/OGG/Opus/M4A 导出与标签复写）与 **whisper.cpp v1.7.6 + Whisper Base 模型**（离线语音识别转歌词），并内嵌 **SPW-Lyrics 离线打轴引擎（HTDemucs + HubertFA 两个 ONNX 模型与运行时）**，装完即用，无需另装任何组件；也支持替换/导入其它 ggml 模型 |
| **应用接口（API）** | 本地 HTTP/JSON API（`127.0.0.1:17320`，默认开启，仅本机可访问，可选 Token）：**100 个接口命令**覆盖全部功能；提供 `tools/msp-cli.js` 命令行与 `docs/API.md` 调用说明（含 curl / PowerShell / CLI 示例与全部命令参数）；界面「设置 → 应用接口」可查看状态/复制示例/改端口与开关 |
| **体验** | 深色 / 浅色 / 跟随系统；Apple Design + Liquid Glass 液态玻璃 v2.0 视觉（SF / PingFang 字体、真背景模糊与折射、不均匀 rim 与内高光、弹簧动画、`prefers-reduced-motion` / `prefers-reduced-transparency` 与应用内双开关）；7 大菜单（文件/编辑/轨道/效果/歌词/视图/设置）+ 命令面板（Ctrl/⌘+K）；40 项可自定义快捷键；完整撤销/重做 |

![主界面（浅色）](docs/screenshots/main-light.png)

![液态玻璃外观设置](docs/screenshots/settings.png)

![歌词舞台](docs/screenshots/lyrics-stage.png)

## 🎤 支持的内嵌歌词格式

| 容器 / 标签 | 读取 | 写回 | 说明 |
| --- | --- | --- | --- |
| MP3 / WAV / AIFF · ID3v2 **USLT** | ✅ | ✅ | 非同步歌词帧，LRC 文本（支持双语、增强逐字） |
| MP3 · ID3v2 **SYLT** | ✅ | ✅ | 逐行同步歌词帧（毫秒时间戳） |
| MP3 · ID3v2 **TXXX**（LYRICS / UNSYNCEDLYRICS / 自定义） | ✅ | ✅ | 含逐字 LRC 的 TXXX 帧；也读取 COMMENT |
| MP3 / FLAC / OGG / Opus · **Vorbis Comment**（LYRICS / UNSYNCEDLYRICS / SYNCEDLYRICS） | ✅ | ✅ | FLAC / Ogg / Opus 的 Vorbis Comment，自动识别 LRC / 逐字 |
| M4A / MP4 · **©lyr** | ✅ | ✅ | 普通 LRC 或 Apple Music **TTML**（逐字 + 翻译） |
| WAV / AIFF · ID3 chunk、**APEv2**（APE / WV） | ✅ | WAV ✅ / APEv2 只读 | APEv2 仅读取 |
| 外置文件：LRC / A2 / SPL / ESLyric / SRT / VTT / TTML / YRC / QRC / KRC / TXT / ASS | ✅ 导入 | ✅ 导出（KRC/ASS 除外） | 「歌词 → 导入 / 导出」 |

> 读取内嵌歌词：`歌词面板 → 读取内嵌`，会列出当前工程里所有有路径的素材，也可以「选择其他音频文件…」；解析出多段歌词时可单选预览，默认选中第一段带时间轴的；载入后自动合并歌曲信息（只填空缺），并记住来源文件方便一键写回。
> 写回：`写回` → 选择目标音频、另存为新文件 / 覆盖原文件（事务式写入，保留原标签并可用在线元数据补全缺失属性/封面）、是否附带 SYLT / TTML / TXXX → 开始写入。全自动打轴：对齐面板点「全自动打轴」，自动在线歌词 → SPW 离线打轴（含模型逐字时间）→ 载入歌词轨 → 写回原文件。所有解析与写回均由 `electron/media-tags.js` 纯 JS 实现，不依赖云端。

## 🚀 运行

环境要求：Node.js ≥ 18、Electron 33（已在 Windows / Linux 验证，macOS 亦可打包）。

```bash
# 1) 安装依赖（国内可加 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/）
npm install

# 2) 启动
npm start
# 或者直接打开示例工程
npm start -- "samples/示例工程.mep"
```

### 打包 Windows 安装包

```bash
# NSIS 安装程序（release/Melody Studio Pro Setup 2.4.0.exe，含内置 ffmpeg / whisper / 模型）
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
npm run dist

# 免安装 zip / 仅解包目录
npm run dist:zip
npm run dist:dir

# macOS（可选）
npm run dist:mac
```

打包产物在 `release/`。`resources/` 目录会原样复制进安装包的 `resources/`（内置 ffmpeg、whisper.cpp 与 Base 模型）；`tools/msp-cli.*` 与 `docs/API.md` 也会复制到 `安装目录/resources/tools/` 与 `resources/docs/`。

## 🧩 内置本地组件（2.1 开箱即用）

安装包 / 免安装包已内置以下组件，**无需另外安装**：

| 能力 | 内置组件 | 位置与说明 |
| --- | --- | --- |
| MP3 / FLAC / OGG / Opus / M4A 导出、内嵌标签复写 | **ffmpeg 7.1.1**（Windows x64，GPL v3） | `resources/ffmpeg/ffmpeg.exe`；查找顺序：环境变量 `MELODY_FFMPEG` → 安装目录 `resources/ffmpeg/ffmpeg.exe` → 应用目录 → 系统 `PATH` |
| 语音识别（音频转歌词） | **whisper.cpp v1.7.6**（`whisper-cli.exe` + 4 个 DLL，MIT） | `resources/whisper/`；启动子进程时自动把同目录加入 DLL 搜索路径 |
| 语音识别模型 | **Whisper Base 多语言模型** `ggml-base.bin`（约 141 MB，MIT） | `resources/whisper/models/`；`设置 → 语音识别` 中显示「内置」徽标、默认使用、不可删除；仍可下载或导入其它 ggml 模型（tiny / small / medium / large-v3-turbo…）切换 |
| 关于面板 | 设置 → 关于 | 显示 Whisper 引擎状态、FFmpeg「内置可用」状态 |

- 源码运行（未打包）时，程序同样会优先使用 `resources/` 下的内置组件；Linux/macOS 下 ffmpeg 若未内置则回退系统 `ffmpeg`。
- 许可：whisper.cpp 与 Whisper 模型为 MIT License；FFmpeg 为 GPL v3（以独立可执行文件方式调用，未修改其代码）；详见 `resources/README.txt`。
- 软件不会在后台自动联网下载任何组件；仅当你在设置中主动点击「下载模型」时才会访问 hf-mirror / huggingface。

## 🔌 应用程序接口（Application API）

软件启动后自动在本机开启 HTTP/JSON 接口（默认 `http://127.0.0.1:17320`，仅回环地址），**100 个命令**覆盖全部功能：

- 工程：新建 / 打开 / 保存 / 打包 / 元信息 / BPM / 拍号 / 调性 / 循环 / 撤销重做 / 快照
- 素材：导入（音频 / MIDI）、列出、移除
- 音轨与分组：增删改、移动、静音 / 独奏 / 锁定 / 录音预备、分组管理
- 片段：列表、增改、切分、复制、倒放、归一化、降噪、单独导出
- MIDI / 钢琴卷帘：导入、新建片段、音符增删改查、清空、音色
- 走带：播放 / 暂停 / 停止 / 定位 / 状态、主音量、节拍器、吸附、循环区间
- 歌词：列表 / 替换 / 增删改 / 清空 / 解析 / 序列化 / 导出 / 导入文件 / 平移 / 校验 / 自动逐字 / 补齐结束 / 排序 / **读取内嵌歌词** / **写回内嵌歌词** / 舞台样式 / **歌词对齐（单曲/批量）** / **在线歌词源（列表/检索/抓取/自动解析）**
- 语音识别：引擎与模型状态、模型列表、本地转写（`asr.transcribe`）
- 导出：整曲混缩（WAV/MP3/FLAC/OGG/Opus/M4A，可内嵌歌词与封面）、分轨、选区、片段
- 标签：读取任意音频的全部标签与多格式内嵌歌词
- 其它：标记点、界面（主题 / 底部面板 / 波形视图 / 舞台）、设置读写

三种调用方式：

```powershell
# 1) HTTP（PowerShell / curl / Python 任意客户端）
Invoke-RestMethod http://127.0.0.1:17320/api/health
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:17320/api/execute -ContentType 'application/json' -Body '{"command":"project.info","args":{}}'

# 2) 命令行工具（Node.js 18+；安装版位于 安装目录/resources/tools/）
node tools/msp-cli.js list
node tools/msp-cli.js run app.info
node tools/msp-cli.js run export.mixdown --outPath=D:/music/out.mp3 --format=mp3 --embedLyrics=true
```

```bash
# 3) curl（Windows PowerShell 里请用 curl.exe）
curl -X POST http://127.0.0.1:17320/api/execute -H "Content-Type: application/json" -d '{"command":"app.info"}'
```

- 界面入口：**设置 → 应用接口（API）…**（服务状态、开关、端口、Token、一键复制调用示例与全部 100 个命令清单）；命令面板 `Ctrl+K` 搜索「应用接口」
- 配置：`%APPDATA%\Melody Studio Pro\api-server.json`（`enabled` / `host` / `port` / `token`），或用环境变量 `MELODY_API_PORT`、`MELODY_API_TOKEN`、`MELODY_API_DISABLED=1`
- 安全：默认只监听 `127.0.0.1`，外部设备无法访问；可设置访问令牌（`X-API-Token` / `Authorization: Bearer` / `?token=`）；单请求体上限 64MB；单命令超时 15 分钟
- 端点：`GET /`、`GET /api/health`、`GET /api/commands`、`POST /api/execute`、`GET|POST /api/exec`、`POST /api/batch`
- **完整调用说明与 100 个命令的参数参考：见 [`docs/API.md`](docs/API.md)**（含 PowerShell / curl / CLI 示例、数据模型、错误码、典型配方）

## 📁 项目结构

```
melody-studio-pro/
├─ electron/
│  ├─ main.js            # 主进程：无边框窗口、自绘交通灯、打开 .mep、--selftest/--eval/--screenshot 钩子
│  ├─ preload.js         # contextBridge：window.api（文件 / 标签 / 歌词解码 / ASR / 导出 / 工程 / 窗口）
│  ├─ ipc.js             # IPC 实现：文件系统、ffmpeg 封装、whisper.cpp 调度与模型下载、工程打包 zip
│  ├─ media-tags.js      # 多容器多格式标签 & 内嵌歌词引擎（ID3v2 / Vorbis / MP4 / WAV / APEv2）
│  ├─ lyric-codec.js     # 歌词文件编码识别（UTF-8/16/GBK/BIG5…）、KRC 解密、QRC 解压
│  ├─ zip.js             # 无依赖 ZIP 打包（工程打包 → .zip）
│  ├─ api-server.js      # 应用接口：本地 HTTP/JSON 服务（127.0.0.1:17320，Token、批量、命令执行）
│  ├─ online-lyrics.js   # SPW-Lyrics 整合入口：源调度 / 5 组关键词 / 渐进并发 / 缓存 / 手动检索
│  ├─ lyrics-providers.js# 12 个在线歌词源 + MusicBrainz 元数据源（主进程直连，绕开 CORS）
│  ├─ lyrics-text.js     # 文本归一化 / MatchEngine / 质量档案排序 / 内容清洗 / 各格式解码器
│  └─ trad-simp.js       # 与对齐引擎同源的繁简映射表（主进程复用）
├─ src/
│  ├─ index.html         # 单页外壳（标题栏 / 走带条 / 三栏工作区 / 底部面板 / 状态栏）
│  ├─ css/               # liquid-glass(v2 vendored) · tokens · base · shell · arrange · panels · liquid(液态玻璃设计层)
│  └─ js/
│     ├─ core/           # util（DOM/图标/Toast/Sheet/菜单/格式化/glass 折射增强）· state（工程模型/设置）· meta（V0 清理/元信息自动填充）
│     ├─ vendor/         # liquid-glass.js（拖拽/按压/开关等交互）· refraction.js（位移折射 SVG filter，含 reduce 识别与节点回收）
│     ├─ audio/          # engine（WebAudio 多轨引擎、走带、录音、节拍器、离线混缩、降噪、频谱）
│     │                  # wav（WAV 编解码）· midi（SMF 解析 + 10 种合成音色）
│     ├─ lyrics/         # formats（LRC/A2/SRT/VTT/TTML/YRC/QRC/KRC/TXT 解析+序列化+校验+偏移）
│     │                  # editor（歌词表格编辑器 / 打轴 / 自动逐字）· stage（Apple Music 风歌词舞台）
│     ├─ arrange/        # timeline（时间轴 Canvas 绘制与交互）· piano（钢琴卷帘）· mixer（混音台）
│     ├─ shell/          # sidebar（素材库/标记）· inspector（音轨/片段/工程检查器）· sheets（全部模态面板）
│     └─ app/            # project（工程读写/自动快照/撤销栈/编辑操作 MS.ops）
│                        # exporter（混缩/分轨/选区/歌词/打包导出）· stems（人声/伴奏分离与独立音轨）· shortcuts（快捷键系统）
│                        # menus（菜单定义 + 命令面板）· app（启动引导/外壳交互/录音/ASR/自检）
│                        # api（MS.api 命令注册表：100 个接口命令，供 HTTP API / CLI / 面板调用）
├─ tools/
│  ├─ msp-cli.js / msp-cli.cmd   # 命令行调用工具（list / help / health / run / batch）
│  ├─ afterPack.js               # 打包后写入 exe 图标与版本信息（纯 JS，无 wine 依赖）
├─ resources/
│  ├─ ffmpeg/ffmpeg.exe + LICENSE.txt       # 内置 ffmpeg 7.1.1（Windows x64）
│  ├─ whisper/whisper-cli.exe + *.dll        # 内置 whisper.cpp v1.7.6（Windows x64）
│  ├─ whisper/models/ggml-base.bin           # 内置 Whisper Base 多语言模型（约 141 MB）
│  └─ README.txt                             # 内置组件与许可说明
├─ docs/
│  ├─ API.md                                 # 应用接口调用说明（端点、示例、100 个命令参数、错误码）
│  ├─ SPW-LYRICS.md                          # SPW-Lyrics 整合说明（源/匹配/质量排序/解码器/使用与限制）
│  └─ screenshot-*.png
├─ samples/
│  ├─ 示例工程.mep                  # 示例工程：4 轨（歌词轨 + 伴奏 + 鼓组 + MIDI 旋律）、双语/逐字歌词、标记、循环、分组
│  ├─ 示例伴奏.wav / 示例鼓组.wav
│  ├─ 示例带歌词.mp3                # 内嵌 ID3 USLT + SYLT + TXXX + 封面 的示例
│  └─ 示例带歌词.flac               # 内嵌 Vorbis Comment LYRICS 的示例
├─ tests/
│  ├─ e2e-fix6.js                   # 2.3.2 回归：V0 清理/自动填右侧/全自动对齐/混音台人声伴奏/API
│  ├─ media-tags.test.js            # 标签/内嵌歌词引擎单元测试（76 项）
│  ├─ online-lyrics.test.js         # SPW-Lyrics 在线歌词源单元测试（25 项 + 可选联网冒烟）
│  ├─ e2e-online-lyrics.js          # 在线歌词 API / UI / 对齐集成回归
│  ├─ make-sample-project.js        # 重新生成示例工程
│  ├─ make-sample-tagged.js         # 重新生成带内嵌歌词的示例音频
│  ├─ e2e-api.js                    # 应用接口回归（100 命令全流程：导入→内嵌歌词→编辑→导出→重开）
│  └─ e2e-*.js                      # 其它渲染进程回归脚本（配合 --eval）
└─ build/icon.ico|png
```

## ⌨️ 常用快捷键（均可在 设置 → 快捷键 中点击改键；冲突自动互换）

| 操作 | 快捷键 |
| --- | --- |
| 播放 / 暂停 · 停止并回开头 · 录音 | `Space` · `Enter` · `R` |
| 回开头 · 上一个 / 下一个标记 · 循环 · 节拍器 · 打轴 | `Home` · `[` / `]` · `L` · `K` · `T` |
| 新建 / 打开 / 保存 / 另存为 · 导入音频 | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` · `Ctrl+I` |
| 撤销 / 重做 · 剪切 / 复制 / 粘贴 / 复制一份 / 全选 | `Ctrl+Z` / `Ctrl+Shift+Z` · `Ctrl+X/C/V/D/A` |
| 在播放头分割 · 删除所选 | `Ctrl+E` · `Delete` / `Backspace` |
| 新建音频轨 / MIDI 轨 · 添加标记 | `Ctrl+T` / `Ctrl+Shift+T` · `B` |
| 静音当前轨 · 独奏当前轨 · 吸附开关 | `M` · `S` · `N` |
| 放大 / 缩小 / 适应全曲 | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| 歌词 / 钢琴卷帘 / 混音台面板 · 收起底部面板 | `Alt+1/2/3` · `Ctrl+B` |
| 命令面板 · 设置 · 歌词舞台 · 导出 | `Ctrl+K` · `Ctrl+,` · `F` · `Ctrl+Shift+E` |

## 🧪 测试与自检

```bash
# 标签 / 内嵌歌词引擎：76 项断言
node tests/media-tags.test.js

# 在线歌词源（SPW-Lyrics 整合）：25 项断言；加 ONLINE_LYRICS_LIVE=1 追加真实网络冒烟
node tests/online-lyrics.test.js
ONLINE_LYRICS_LIVE=1 node tests/online-lyrics.test.js

# 重构示例工程 / 带内嵌歌词示例音频
node tests/make-sample-project.js
node tests/make-sample-tagged.js

# 渲染层自检（无显示器环境用 xvfb-run）：输出 __SELFTEST__ 与截图
xvfb-run -a ./node_modules/.bin/electron . "$PWD/samples/示例工程.mep" --no-sandbox --disable-gpu --selftest --screenshot=docs/screenshot.png

# 渲染进程回归脚本（示例）
xvfb-run -a ./node_modules/.bin/electron . "$PWD/samples/示例工程.mep" --no-sandbox --disable-gpu --eval="$PWD/tests/e2e-embed.js" --delay=4500
```

# 应用接口回归（HTTP API + CLI：先启动软件，再执行）
node tools/msp-cli.js health
node tools/msp-cli.js list | head -20
xvfb-run -a ./node_modules/.bin/electron . --no-sandbox --disable-gpu --eval="$PWD/tests/e2e-api.js" --delay=800 --screenshot=docs/screenshot-api.png

`window.__selftest()` 会检查：DOM 外壳 / 主题令牌 / 字体 / 音轨与片段渲染 / 歌词行 / 素材缩略图 / 检查器 / 走带 LCD 格式；多种歌词格式的解析与往返（LRC / SRT / VTT / YRC / QRC / KRC / TTML 解析、TTML / A2 导出、校验、偏移）；离线混缩渲染；底部三个面板（歌词 / 钢琴卷帘 / 混音台）切换渲染。

## 📝 设计说明

- **Apple Design + Liquid Glass v2.0**：系统字体栈（SF Pro / PingFang SC）、紧凑信息层级、胶囊按钮 / 分段控件 / 开关 / 旋钮 / 推子；玻璃只铺在浮动功能层（标题栏、走带坞、侧栏、检查器、状态栏、菜单、Sheet、Toast、舞台控件），内容层保持实色不叠玻璃；`backdrop-filter` + `refraction.js` 真折射 + 不均匀 rim + 顶部 sheen + 内高光；统一 0.22s 弹簧过渡、`:focus-visible` 键盘焦点；「设置 → 外观」与系统级 `prefers-reduced-motion` / `prefers-reduced-transparency` 双通道降级（不透明实色替身 + 关闭折射/动画）、`prefers-contrast: more` 高对比度、`@supports not (backdrop-filter)` 兜底。
- **布局对标 Logic Pro / Audition**：顶部标题栏 + 菜单栏；走带 LCD（时间码 / 小节拍 / TEMPO / 拍号 / 调性）+ 走带按钮；左侧素材库 / 标记；中央多轨编排区（小节标尺 + 轨道头 + 片段 + 循环选区）；下方可折叠面板（歌词编辑器 / 钢琴卷帘 / 混音台）；右侧上下文检查器（音轨 / 片段 / 工程）。
- **数据安全**：编辑歌词 / 片段参数前自动 checkpoint，60s 自动快照（最多 8 份，可恢复）；写回原文件采用临时文件读回校验 + 原子替换事务式写入（失败不改原文件）；工程打包把素材复制到工程目录内，避免绝对路径失效。
- **本地优先**：音频解析、歌词解析、标签读写、whisper 识别全部在本地完成；仅在主动点击「下载模型」、手动在线歌词检索，或歌词对齐面板开启「在线歌词源」时才联网请求歌词文本接口（音频文件不上传）。
- **已知限制**：KRC 只读导入（加密格式不提供导出）；APEv2 只读；片段变速为磁带变速（同时改变音高与时长），不提供时间拉伸不变调；应用接口仅监听本机回环地址，默认不开放局域网/远程访问。
- **2.1.0 更新**：修复顶部走带条「吸附」chip 与「+新建轨」错位；修复歌词面板载入内嵌歌词后显示空状态/「歌词 0 行」（全选删除保护 + 多选高亮 + 底部 crumb 同步）；安装包内置 ffmpeg 7.1.1、whisper.cpp v1.7.6 与 Whisper Base 模型；新增应用接口（91 个命令）与 `tools/msp-cli.js`、`docs/API.md`；「设置 → 应用接口」面板。
- **2.2.0 新增**：歌词对齐（模型时间轴 × 内嵌歌词权重融合 × 人声 onset/能量对齐，支持单曲与批量）；新增 API `lyrics.align` / `lyrics.alignBatch`（共 93 个命令）。
- **2.4.0 新增（Liquid Glass 液态玻璃界面）**：接入单一 `liquid-glass` v2.0 规范（vendored `src/css/liquid-glass.css`、`src/js/vendor/liquid-glass.js`、`refraction.js` 并适配 `data-reduce-transparency` / 动态节点回收），新增 `src/css/liquid.css` 设计层：重新定义深浅色令牌与浮层材质；标题栏 / 走带坞 / 侧栏 / 检查器 / 状态栏玻璃化，走带坞改为浮动圆角玻璃 dock；底部面板改为浮动圆角实色卡片；检查器分区卡片化；Apple 风格分段控件 / 开关 / 滑块 / 输入框 / 旋钮 / 推子 / 混音台通道 / 舞台玻璃控件 / Toast / 菜单 / Sheet 全部重绘；菜单与 Sheet 启用真折射（子菜单实色不叠玻璃）；歌词舞台顶部按钮与关闭按钮 clear 玻璃；Toast 在舞台打开时上移避免遮挡播放控制；「设置 → 外观」新增「减少透明度」「减少动态效果」开关并持久化，外观文案更新；修复检查器双列字段标签截断、设置页宽控件宽度、混音台通道条在 292px 面板内被压缩裁切的问题；更新 README 深/浅色、舞台与设置截图；接口仍为 100 个命令、全部功能零回归。
- **2.3.2 新增与修复**：① 标题清洗：导入、写回、元数据补全统一去掉 `(V0)`/`[V0]`/`【V0】` 与「歌手 -」前缀（`MS.meta`），已有脏标题在下次写回时自动修正；② 自动填右侧：导入音频后立即用本地标签填写右侧「工程 · 歌曲信息」，再后台在线补全缺失字段与封面，工程名为「未命名工程」时自动改为歌名；③ 歌词对齐全自动：对齐面板默认引擎为「SPW 全自动打轴」，单曲/批量按钮改为「全自动对齐 / 全自动批量对齐」，一键完成在线歌词→打轴→应用→写回，手动预览仍可切到 Whisper；④ 人声/伴奏独立音量：新增 `src/js/app/stems.js`，SPW 分离结果保存为 `vocals.wav` / `accompaniment.wav` 并生成「人声」「伴奏」两轨（混音台各有推子、声像、M/S），混音台工具条新增「分离人声 / 伴奏」；⑤ 新增 100 个 API 命令（`stems.separate`，`lyrics.autoAlign` 新增 `separateStems`），写回改用事务式 `writeResultBack`；⑥ Windows 重新冻结 `msp-spw-align.exe`（支持 `--stems-dir` / `--stems-only`）。
- **2.3.1 修复与新增**：① 覆盖写回改为「读源标签 → 非空字段覆盖 → 临时文件写入 → 读回校验 → 原子替换」，不再生成永久 `.bak`，空白/占位工程名不再把歌曲标题写成「未命名工程」，写回预览可查看最终标题/歌手/专辑/封面，并支持在线补全缺失歌曲信息；② 混音台通道条固定宽度与声像滑杆自适应，修复主输出/人声伴奏条滑块溢出；③ 对齐面板新增「全自动打轴」（SPW 在线歌词匹配 → 离线打轴 → 自动应用 → 可批量写回歌曲信息与歌词）及 API `lyrics.autoAlign`（第 99 个命令）；④ 拖动标尺播放头靠近画布左右边缘时工作区自动加速滚动跟随；⑤ 歌词工具栏新增显眼「清空」按钮（歌词轨右键菜单同步提供），一次清空歌词、来源与当前行；⑥ 重新冻结 `msp-spw-align.exe`（Windows，Python 3.12 + ONNX Runtime），CLI 输出逐字 `words` 与 `wordTimed`。
- **2.3.0 新增（SPW-Lyrics 整合）**：新增 `electron/online-lyrics.js` + `lyrics-providers.js` + `lyrics-text.js`，整合 12 个在线歌词源（AMLL / QQ / 酷狗 / 网易云 / LunaBeat / Unison / LRCLIB / 汽水 / 酷我 / Apple·lrc.red / PetitLyrics / LrcShare*）与 MusicBrainz 元数据；移植 MatchEngine 录音匹配硬门槛与 LyricsQualityRanking 质量排序、歌词清洗与多格式解码；歌词对齐（单曲 + 批量）默认启用在线歌词，并与本地内嵌歌词按质量比较、在本地歌词与 ASR 错配时自动切换；新增 API `lyrics.onlineSources` / `lyrics.onlineSearch` / `lyrics.onlineFetch` / `lyrics.onlineResolve`（当时共 98 个命令）；对齐面板新增「在线歌词源」开关与策略（更优才采用 / 在线优先 / 仅本地缺失时）及来源徽标。另将 SPW-Lyrics 的离线打轴模型 **HTDemucs 人声分离**（`htdemucs_embedded.onnx`，180.5MB）与 **HubertFA 歌声对齐 + 词典**（`1218_hfa_model_new_dict`，415.2MB）连同 ONNX Runtime 运行时（`msp-spw-align.exe` + `_internal`，约 109MB）内嵌到 `resources/spw/`；对齐面板新增「对齐引擎」可选 SPW 离线 AI 打轴，新增 API `lyrics.spwInfo`（第 98 个命令），`lyrics.align`/`lyrics.alignBatch` 新增 `engine: "spw"` 与 `spwLead` 参数；详见 `docs/SPW-LYRICS.md` 第 6 节。
- **2.2.2 优化与新增**：① **歌词对齐精修**：每行同时输出开始与结束时间；行尾改用「分句感知」算法——单分句前向持续低谷检测并排除伴奏短鼓点误判，多分句反向追踪尾音跨过句内长换气，whisper `-ojf` token 级结束时间提示封顶避免吞掉间奏；起音吸附窗随内嵌时间轴可靠度自适应收窄；② **自动吸附对齐轴**：拖动/裁剪片段、拖动/缩放歌词行时磁吸播放头、循环区边缘、标记点、其他片段与歌词行的起止边缘，并绘制参考线与标签，Shift 临时禁用；③ 内置 base 模型调用链升级为 token 级输出。
- **2.2.1 修复与 UX**：① 检查器旋钮支持上下/左右拖动、Shift 微调、滚轮/双指微调与键盘操作，扩大命中热区并增加拖拽光环；② 修复缩放到最小（7 px/s）时标尺空白、网格消失：重写秒刻度步长、补充短刻度并修正横向滚动范围/适应全曲；③ 修复缩放滑杆上限写死 100 导致滑块与 `px/s` 失配（0–1000 映射）；④ 缩小时歌词轨改为紧凑色条，不再挤成省略号卡片；⑤ 导入新音频/粘贴/创建副本/Alt 拖动复制一律自动建立新音轨（Alt 单击保留为添加包络点），多文件导入按顺序追加到音频轨组末尾；⑥ 片段可跨音轨拖动（同类、未锁定轨道），音轨头可拖动排序（歌词轨固定顶部）；⑦「跟随」按钮增加激活态样式，激活时蓝色高亮，可随时点击关闭自动跟随滚动。

## 📄 许可

MIT License
