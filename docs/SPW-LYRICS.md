# SPW-Lyrics 整合说明（Melody Studio Pro 2.3.2）

> 本文说明 Melody Studio Pro 如何整合 [GaBoron/SPW-Lyrics](https://github.com/GaBoron/SPW-Lyrics) 的逻辑与音乐源，包括源清单、匹配与质量排序算法、支持的解码格式、在对齐/批量/UI/API 中的接入方式、缓存与限制。

## 1. 整合范围

SPW-Lyrics 是 Android/Kotlin 项目，包含两大部分：

1. **多源在线歌词检索、录音匹配与质量排序**（`MatchEngine.kt`、`LyricsQualityRanking.kt`、`TextNormalizer.kt`、`LyricsContentFilter.kt`、`LyricsGranularityClassifier.kt`、`InstrumentalLyricsClassifier.kt`、各 `*LyricsProvider.kt` 与 codec）。
2. **本地自动打轴**（HubertFA + HTDemucs，约 400+ MiB 模型 + JVM/ONNX 运行时）。

本次整合包含两部分：

- **第 1 部分（在线歌词源）**：采用 **纯 Node.js 重写**，在主进程运行，作为「在线歌词」能力接入歌词对齐流程、界面与 HTTP API，提供**带精确时间轴的文本权威**。
- **第 2 部分（本地自动打轴模型）**：将 SPW-Lyrics 的 **HubertFA 歌声对齐模型** 与 **HTDemucs 人声分离模型** 连同推理运行时（ONNX Runtime + numpy + PyInstaller 冻结为 `msp-spw-align.exe`）一起**内嵌进安装包** `resources/spw/`，作为歌词对齐的可选引擎 **SPW 离线 AI 打轴**（`engine: "spw"`），无需 Python、无需联网。详见第 6 节。

### 模块映射

| SPW-Lyrics（Kotlin） | Melody Studio Pro（Node.js，`electron/`） | 说明 |
| --- | --- | --- |
| `TextNormalizer.kt`、`TrackQuery.kt` | `lyrics-text.js` | 繁简归一、大小写/全半角/标点归一、版本 token（live/伴奏/remix/纯音乐…）、多艺人拆分、标题/艺人/专辑相似度 |
| `MatchEngine.kt` | `lyrics-text.js` → `matchCandidate()` | 录音匹配硬门槛、冲突扣分、ambiguous 判定、综合分 |
| `LyricsQualityRanking.kt`、`LyricsModel.kt` | `lyrics-text.js` → `rankCandidates()` / `buildQualityProfile()` | 质量分级 `karaoke_synced` / `line_synced` / `unsynced` / `instrumental`，质量档案与排序 |
| `LyricsContentFilter.kt`、`InstrumentalLyricsClassifier.kt`、`LyricsGranularityClassifier.kt` | `lyrics-text.js` | 版权/制作人员/广告行清洗，纯音乐识别，逐行/逐字粒度分类 |
| `*LyricsProvider.kt`（12 个源） | `lyrics-providers.js` | 主进程 HTTP 直连（绕开渲染层 CORS）；统一超时/重试/编码处理 |
| `LyricsSource.kt` 调度、搜索词、缓存 | `online-lyrics.js` → `OnlineLyricsResolver` | 5 组关键词、调度顺序、按组并发、提前停止、7 天磁盘缓存 |
| `QrcCodec` / `KrcCodec` / `TtmlCodec` / `YrcCodec` / `LrcxCodec` 等 | `lyrics-text.js` → `decode*` / `documentToLrc()` | 统一解码为行/字级时间轴，默认不输出翻译与背景行（避免与主歌词重复） |
| 繁简映射 | `trad-simp.js` | 从 `src/js/lyrics/align.js` 的 `TRAD_PAIRS` 自动生成（3342 对），保证对齐引擎与在线源口径一致 |

## 2. 音乐源清单（`lyrics.onlineSources`）

调度顺序即 `DISPATCH_ORDER`，共 **12 个歌词源 + 1 个元数据源**：

| 顺序 | id | 名称 | 主要格式 | 备注 |
| --- | --- | --- | --- | --- |
| 1 | `amll` | AMLL TTML DB | TTML（逐字/逐行） | 索引 `metadata/raw-lyrics-index.jsonl`，本地缓存并校验 SHA-256 |
| 2 | `qq` | QQ 音乐 | LRC / YRC | 使用 `fcg_query_lyric_new.fcg` 未加密 LRC，避免 QRC Tri-DES |
| 3 | `kugou` | 酷狗音乐 | KRC / LRC | KRC 解密（XOR + zlib），回退 LRC |
| 4 | `netease` | 网易云音乐 | YRC / LRC | eapi 失败时回退 `/api/song/lyric` |
| 5 | `lunabeat` | LunaBeat TTML Hub | TTML | GitHub Pages 索引，约 2800+ 首 |
| 6 | `unison` | Unison | LRC / 逐字 | — |
| 7 | `lrclib` | LRCLIB | LRC | — |
| 8 | `soda` | 汽水音乐 | LRC / 逐字 | `seo_track`，失败回退分享页 |
| 9 | `kuwo` | 酷我音乐 | LRCX / LRC | 同时兼容 UTF-8 / GB18030，回退 H5 |
| 10 | `apple` | Apple Music（lrc.red） | TTML | 回退 iTunes / paxsenix |
| 11 | `petitlyrics` | PetitLyrics | WSY XML / plain | — |
| 12 | `lrcshare` | LrcShare | — | **源码构建不含共享凭据，标记 unavailable** |
| 13 | `musicbrainz` | MusicBrainz | 仅元数据 | `hasLyrics=false`，用于补全标题/艺人/专辑/时长；请求失败不阻塞主流程 |

实际可用歌词源为 **11 个**（`lrcshare` 不可用）。

> 注：SPW-Lyrics 完整版还包含 Apple Music 原生 MusicKit/歌词接口等需要账号凭据的能力；本整合在无凭据前提下使用公开接口与回退链，行为与 SPW 对应 provider 的公开路径一致。

## 3. 检索与匹配逻辑

### 3.1 查询构建

- 支持 `歌手 - 歌名` 文件名解析（兼容 Windows 反斜杠路径、` feat.`、多艺人分隔符 `、/&,/`）。
- 自动生成 **5 组搜索关键词**：歌名、`歌名 歌手`、`歌手 歌名`、`歌名 专辑`、`歌名 主艺人`（去重、去版本后缀）。
- 优先用文件名 + 内嵌标签（标题/艺人/专辑/时长）构建 `query`。

### 3.2 录音匹配硬门槛（MatchEngine）

权重：标题 0.55、艺人 0.30、专辑 0.10、时长 0.20；**缺失项从分母剔除**（如没有专辑信息就不参与扣分）。阈值：

- 标题：`RELAXED_TITLE=0.78`、`MIN_TITLE=0.84`、`STRONG_TITLE=0.90`
- 艺人：`MIN_ARTIST=0.72`、`STRONG_ARTIST=0.88`
- 专辑：`MIN_ALBUM=0.78`、`STRONG_ALBUM=0.82`
- 总分：`MIN_TOTAL=0.80`，只有标题+专辑时 `MIN_TITLE_ALBUM_TOTAL=0.82`
- 时长：`MIN_DURATION=0.60`（差距过大直接降级/拒绝）
- 候选领先第二名的间隔：`MIN_GAP=0.04`，否则标记 `ambiguous`
- 版本 token（live/伴奏/remix/纯音乐/片段等）或艺人、平台 ID、ISRC 冲突：**扣 0.25 且禁止自动通过**
- 结果返回 `match.score / titleScore / artistScore / albumScore / durationScore / sameRecording / ambiguous / reasons`

### 3.3 质量排序（LyricsQualityRanking）

歌词粒度分级：

| 等级 | 含义 |
| --- | --- |
| `karaoke_synced` | 含逐字（行内词级）时间轴 |
| `line_synced` | 仅行级时间轴 |
| `unsynced` | 无时间轴文本 |
| `instrumental` | 识别为纯音乐/无人声 |

排序考虑：粒度等级 → 时间轴健康度（单调、无越界、行数合理）→ 正文完整度（有效行数/占比）→ 时间轴覆盖率分桶 → 翻译/罗马音完整度 → 源优先级（`SOURCE_PRIORITY`：amll 0、lunabeat 1、unison 2、apple 3、qq 4、soda 5、kugou 6、netease 7、kuwo 8、petitlyrics 9、lrclib 10、lrcshare 11、musicbrainz 12、local 13）→ 匹配分。质量档案字段包括 `timelineHealthy`、`bodyComplete`、`timingCoverageBucket`、`hasTranslation` 等，供 UI/API 与对齐「是否采纳在线歌词」判断使用。

### 3.4 内容清洗

- 去除版权声明、作词/作曲/编曲/制作人/混音/母带等制作人员行、平台广告/试听提示、纯符号行、重复行与空行。
- 纯音乐/无有效正文的候选会被识别并过滤（`filtered`），避免用错误歌词替换正确内嵌文本。

### 3.5 调度与缓存

- 按 `DISPATCH_ORDER` 分组并发检索；组内每源先搜索 → `MatchEngine` 选歌 → 抓取解码 → 质量排序；满足「高分 + 逐字/健康时间轴」条件时**提前停止**（`earlyStop`）。
- 磁盘缓存：`app.getPath('userData')/online-lyrics-cache`；命中结果缓存 7 天，未命中 24 小时；缓存键包含规范化的查询（标题/艺人/时长）。缓存命中时 `cached=true` 且不会被重置。
- 超时：单源默认 12s，总超时默认 30s（`onlineTimeoutMs` 可调）；`attempts` 记录每个源的 `status`：`ok / empty / rejected / ambiguous / timeout / fetch_failed / filtered / unavailable / error`，用于诊断。

## 4. 支持的歌词格式解码

| 格式 | 源 | 能力 |
| --- | --- | --- |
| TTML（Apple Music / AMLL / LunaBeat） | amll、lunabeat、apple | 行时间 + span 逐字、UTF-8/实体解码；英文 span 仅在 ASCII 字母数字边界补空格，CJK 不补 |
| LRC / 增强 LRC（`<mm:ss.xx>`） | qq、netease、kugou、unison、lrclib、soda、kuwo、petitlyrics | 行时间 + 逐字；去重翻译/背景行（`documentToLrc` 默认不输出翻译/背景行） |
| YRC（`[start,duration](word,off,dur)`） | qq、netease | 行/逐字 |
| KRC（XOR + zlib 解密） | kugou | 行/逐字 |
| QRC | qq（回退未加密 LRC，不启用 Tri-DES） | 未加密 LRC 路径 |
| 汽水逐字 | soda | 行/逐字 |
| 酷我 LRCX | kuwo | UTF-8 / GB18030 双兼容 |
| PetitLyrics WSY XML / plain | petitlyrics | 行时间 |

解析结果统一为 `lines`（`{time, text, words?, translation?}`）与标准 LRC 文本（对齐引擎可直接作为内嵌歌词权威），并附带原始 `lineCount`、`quality` 与 `profile`。

## 5. 在歌词对齐中的接入

### 5.1 单曲与批量流程（`src/js/lyrics/align.js`）

`alignAsset()` 默认（`onlineLyrics: true`）：

1. **并行**读取本地内嵌歌词（多格式解码 + 清洗 + 质量档案）与在线检索（`window.api.onlineLyrics.resolve`）。`onlineMode`：
   - `auto`（默认）：仅当在线歌词**质量更优且匹配分 ≥ 0.85**，或同级别但匹配分 ≥ 0.92 且时间轴覆盖桶高 ≥ 2 时才替换本地内嵌歌词；
   - `always`：有在线命中且时间轴有效即优先使用在线；
   - `fallback`：仅当本地没有可用带时间轴歌词时使用在线；
   - `off` / `onlineLyrics: false`：关闭在线检索。
2. 运行 whisper.cpp 识别后，若当前使用的是本地内嵌歌词，但**本地歌词与 ASR 识别文本严重错配**（`fitEmbedToAsr` 判定），而在线歌词与 ASR 贴合明显更好（`ratio` 高 0.12 或平均相似度高 0.14 且覆盖率 ≥ 0.35），自动切换为在线歌词并重新进行文本权威/时间权重融合。
3. 后续仍走既有的文本融合（Theil–Sen 内嵌时间轴一致性降权）、DP 文本匹配、漏句局部裁窗二次识别、onset 起音吸附与分句感知行尾检测。
4. 返回新增：`embeddedSource`（`online` / `local` / `none`）、`onlineSource`（命中源 id）、`stats.online`（`enabled/mode/found/used/source/sourceName/candidate/match/quality/lines/usedLines/cached/durationMs/error/attempts`）。
5. `alignBatch()` 透传全部在线参数（`onlineLyrics / onlineMode / onlineSources / onlineCache / onlineTimeoutMs`），每首结果条目带 `embeddedSource` 与 `onlineSource`，可配合进度回调与完成/失败记录使用。

### 5.2 界面（`src/js/shell/sheets.js`）

- 歌词对齐面板（单曲与批量共用）新增「**在线歌词源（SPW-Lyrics）**」区块：
  - 开关：启用在线歌词检索（默认开）。
  - 策略下拉：`更优才采用（默认）` / `在线优先` / `仅本地缺失时`。
  - 显示当前可用源数量与已整合源列表（不可用源标注原因）。
- 对齐结果与批量列表增加来源徽标：如 `在线歌词 · kugou`、`内嵌文本`、`模型识别`；在线歌词命中但未被采纳时仍可在诊断中看到 `stats.online.attempts`。

### 5.3 应用接口（API）

4 个新命令（均无需打开工程即可执行，`src/js/app/api.js`）：

| 命令 | 作用 | 关键参数 |
| --- | --- | --- |
| `lyrics.onlineSources` | 列出源：调度顺序、优先级、`hasLyrics`、`available`、`defaultEnabled`、`note` | 无 |
| `lyrics.onlineSearch` | 手动检索候选（不抓正文） | `title` / `artists` / `album` / `durationMs` 或 `query`；`source`、`sources`、`keyword`、`limit`、`includeMetadata` |
| `lyrics.onlineFetch` | 抓取指定候选正文并解码 | `candidate`（来自 search 结果，含 `source/remoteId/context`）或 `source`+`remoteId`；`title`/`artists`/`album`/`durationMs` |
| `lyrics.onlineResolve` | 完整自动解析（调度→匹配→抓取→排序→清洗） | `title` / `artists` / `album` / `durationMs` 或 `query`；`sources`、`mode`、`cache`、`timeoutMs`、`keyword`、`includeAttempts`、`apply`（`true` 时把最佳结果载入当前歌词面板） |

`lyrics.align` / `lyrics.alignBatch` 新增参数：`onlineLyrics`（bool，默认 true）、`onlineMode`（`auto/always/fallback/off`）、`onlineSources`（string[]）、`onlineCache`（bool）、`onlineTimeoutMs`（number）；以及离线引擎参数 `engine`（`whisper` 默认 / `spw`）与 `spwLead`（number，默认 0.45）。

另新增第 98 个命令 `lyrics.spwInfo`（无需打开工程）：检查内嵌 HubertFA/HTDemucs 模型文件、运行时是否就绪，并执行一次 `msp-spw-align.exe --info` 真自检（结果进程内缓存）。

`lyrics.onlineResolve` 主要返回字段：`ok / found / source / sourceName / candidate / match / quality / profile / metadata / lrc / lineCount / lines / attempts / alternatives / cached / durationMs / earlyStop`。

示例（PowerShell）：

```powershell
$body = @{ command = 'lyrics.onlineResolve'; args = @{ title = '二十岁的某一天'; artists = @('花粥'); durationMs = 145000 } } | ConvertTo-Json -Depth 6
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:17320/api/execute -ContentType 'application/json; charset=utf-8' -Body $body
```

完整端点、错误码与参数说明见 [`docs/API.md`](API.md)（2.3.2 / 100 个命令，含第 99 命令 `lyrics.autoAlign`、第 100 命令 `stems.separate`）。

## 6. SPW 离线 AI 打轴引擎（HubertFA + HTDemucs，内嵌）

### 6.1 内嵌资源清单（`resources/spw/`，约 700MB）

| 资源 | 路径（相对 `resources/spw/`） | 大小 | 来源 / 许可 |
| --- | --- | --- | --- |
| HTDemucs 人声分离模型 | `models/htdemucs_embedded.onnx` | 180,534,758 字节（约 172 MiB） | `huggingface.co/timcsy/demucs-web-onnx`（Demucs / HTDemucs，MIT） |
| HubertFA 歌声对齐模型 | `models/1218_hfa_model_new_dict/model.onnx` | 415,220,874 字节（约 396 MiB） | [wolfgitpr/HubertFA](https://github.com/wolfgitpr/HubertFA) release v0.0.7（`1218_hfa_model_new_dict.zip`） |
| HubertFA 词典 | `models/1218_hfa_model_new_dict/{vocab.json,config.json,ds_cmudict-07b.txt,ds-zh-pinyin-lite.txt,japanese_dict_full.txt,VERSION}` | — | 随 HubertFA 模型包 |
| 中文读音表 | `syllables/zh-cn.txt` | 143,078 字节 | SPW-Lyrics `src/main/resources/syllables/zh-cn.txt`（MIT） |
| 推理运行时 | `msp-spw-align.exe` + `_internal/` | 约 109MB（压缩后 43.7MB） | PyInstaller onedir（Python 3.12 + onnxruntime + numpy + miniaudio） |
| 打轴脚本（源码） | `spw_align.py`、`msp_spw_cli.py` | — | 移植自 `song-keeper-win-main/spw_align.py`（SPW-Lyrics 逻辑） |

打包时由 `electron-builder` 的 `extraResources` 原样复制到安装目录 `resources/spw/`（资源根 `process.resourcesPath/spw`）；开发模式回退到项目 `resources/spw/`。Windows 上若 exe 缺失会回退到 `python msp_spw_cli.py`（需自行安装 onnxruntime/numpy/miniaudio）。

### 6.2 推理流程（`spw_align.py`）

1. **解码音频**：优先 `SPW_FFMPEG`（由 Electron 传入内置 ffmpeg 路径）→ `ffmpeg_bin` → `PATH` 中的 ffmpeg，转为 44.1kHz 立体声。
2. **人声分离（HTDemucs）**：`SAMPLES=343980` 采样窗口、`OVERLAP=44100` 重叠、FFT 4096/HOP 1024，80 帧一组送入 `htdemucs_embedded.onnx`，取得人声 stems（`outs[0][0,3]` 与 `outs[1][0,3].mean(axis=0)`）。分块进度通过 stderr `SPW_PROGRESS separate <0..1>` 上报。
3. **人声能量闸门**：整曲几乎无人声（<-8% 秒级帧高于阈值）时直接返回「未检测到人声（疑似纯音乐 / 伴奏），未改动歌词」，不写入假时间轴。
4. **音素帧后验（HubertFA）**：20 秒分块（`HFA_CHUNK=441*2000`，上下文 `HFA_CTX=441*200`），输入 `waveform`，取 `ph_frame_logits` / `ph_edge_logits`。进度 `SPW_PROGRESS asr`。
5. **音素级 Viterbi 强制对齐**：按中文读音表与中英日词典把每行歌词转成音素序列，以 HubertFA 帧后验 + 边界后验 + 时长先验（`_DUR_TAIL` / `_DUR_SLOPE`）与静音闸门做 Viterbi 解码，输出每行**开始时间**。
6. **锚定窗口细化**：输入歌词中 ≥80% 行已有时间戳时，按原时间轴 ±3s 设窗口做局部细化（`mode=anchored`），避免被长元音/尾奏吸走；若 >25% 行偏移 >2.6s 则退回全曲自由对齐（`mode=free`）。
7. **写回 LRC**：`时间 = 对齐起点 − lead`（`lead` 默认 0.45s，可调 `spwLead`），其余元数据行（`[ti:]` 等）保留；含不可读字符的行保留原时间戳（`skipped` 计数）。进度 `SPW_PROGRESS align`。

### 6.3 CLI 约定（`msp-spw-align.exe`）

```
msp-spw-align.exe --info
msp-spw-align.exe --audio <音频> --lyric <歌词文件> --out <结果 JSON> [--lead 0.45] [--title 歌名] [--artist 歌手] [--max-sec N]
```

- 环境变量：`SK_MODELS=<models 目录>`（Electron 传入 `resources/spw/models`）、`SPW_FFMPEG=<ffmpeg 路径>`。
- 退出码：0 成功；3 推理失败（结果 JSON 中 `ok:false` + `error`）；`--info` 不健康时 2。
- 结果 JSON：`{ ok, error, info:{ok,reason,lines,aligned,skipped,mode,shift_median,shift_max,elapsed,engine,modelDir,totalElapsed,wordLines}, lrc, lines:[{index,start,end,text,words:[{text,start,end}]}], count, total, wordTimed }`；每行 `words` 来自 Viterbi 音素状态路径映射到汉字/拉丁词/假名词元，`wordTimed` 为含逐字时间的行数；带 `--stems-dir` 时另有 `stems:{vocals,accompaniment}`（`--stems-only` 直接返回 `{ok,vocals,accompaniment,duration,info}`）。
- 单独运行（Windows 测试）：见 README 或第 7 节验证记录。

### 6.3b 人声 / 伴奏导出（2.3.2 新增）

- **`resources/spw/spw_align.py`**：`separate_stems(audio_path, out_dir, progress, cancel_event, max_sec)` 用 HTDemucs 分离人声并写出 `vocals.wav`（16-bit PCM 立体声，居中双声道）与 `accompaniment.wav`（原曲 − 人声）；`align_lyric(..., stems_dir=...)` 在推理完成后把两条 WAV 路径写入返回结果 `stems: {vocals, accompaniment}`。
- **`resources/spw/msp_spw_cli.py`**：新增 `--stems-dir <dir>`（打轴同时导出 stems）与 `--stems-only`（只分离不识别歌词，输出 `{ok,vocals,accompaniment,duration,info}`）；`--info` 的 `version` 为 `2.3.2`。
- **`electron/ipc.js`**：`spw:align` 接受 `saveStems`/`stemsDir` 并传 `--stems-dir`（旧冻结 exe 不识别该参数时自动去掉 stems 参数重试并标记 `stemsUnsupported:true`）；新增 `spw:stems` 通道调用 `--stems-only --stems-dir`，缓存目录为 `userData/stems/<清理后的音频名>-<sha1(abs路径).slice(0,10)>/`，命中直接返回。`preload.js` 暴露 `window.api.spw.separateStems(opts)`。
- **`src/js/app/stems.js`（`MS.stems`）**：解码 WAV → 创建生成的「人声」「伴奏」素材 → 移除引用原音频的片段/空旧音轨 → 在歌词轨后插入「人声」（`#ff375f`）与「伴奏」（`#30d158`）两条独立音频轨并复制原片段的 start/duration/gain/fade/包络；`splitAsset` / `splitFromMixer`（混音台工具条「分离人声 / 伴奏」按钮）。

### 6.4 Electron 接入

- **主进程 `electron/ipc.js`**：`spwDir()` / `spwLaunch()` / `spwFileStatus()`；IPC `spw:info`（文件检查 + 首次 `--info` 真自检并缓存）、`spw:align`（写临时 `.lrc` → spawn exe → 解析 `SPW_PROGRESS` 经 `spw:progress` 回传 → 30 分钟超时 → 读取结果 JSON → 清理临时文件；2.3.2 支持 `saveStems`/`stemsDir`）、`spw:stems`（只分离人声/伴奏，带缓存）、`spw:cancel`。
- **预加载 `electron/preload.js`**：`window.api.spw = { info, align, cancel, onProgress, separateStems }`。
- **对齐引擎 `src/js/lyrics/align.js`**：`spwBuildLyric()` 把歌词行拼成带原时间戳（如有）的 LRC；`alignWithSpw()` 在选 `engine:'spw'`（或 `spwAlign:true`）且已有本地内嵌/在线歌词文本时直接调用 SPW（不调用 whisper）；把模型返回的开始时间与逐字 `words` 回填到原歌词行（保留文本/翻译/背景；旧版 exe 或词级缺失时用 `splitWordsByChars` 按字符均分兜底，`stats.spw.wordsMode` 标记 `model-path` / `fallback`），**结束时间按下一行开始 −0.10s 推算**（末行 +3.6s，夹在音频时长内），并产出与 whisper 流水线同构的 `stats`（`stats.spw` 记录 mode/aligned/skipped/shiftMedian/shiftMax/elapsed 等，`map[].via='spw'`）。进度 12%–96% 映射自 `separate/asr/align` 三阶段。
- **界面 `src/js/shell/sheets.js`（2.3.2 默认全自动）**：歌词对齐面板顶部「对齐引擎」下拉：`SPW 全自动打轴（默认 · HubertFA + HTDemucs + 逐字）` / `Whisper 手动对齐（预览后应用）`；底部按钮为「全自动对齐 / 全自动批量对齐」，一键完成在线歌词→SPW 打轴→元信息清理/自动填右侧→应用歌词轨→写回原文件→生成独立「人声」「伴奏」轨；手动切 Whisper 时保持「预览→应用」流程。
- **API `src/js/app/api.js`**：`lyrics.spwInfo`（第 98 命令，无需工程），`lyrics.align` / `lyrics.alignBatch` 新增 `engine` 与 `spwLead`，`lyrics.autoAlign`（第 99 命令：在线歌词/内嵌歌词 → SPW/whisper 自动打轴 → 清理 V0/歌手前缀与自动填歌曲信息 → 可选写回 → `separateStems` 默认生成独立人声/伴奏音轨，支持批量），`stems.separate`（第 100 命令：按 `assetId`/`path` 分离人声伴奏并生成两条独立音轨）；SPW 结果写回工程时 `originTag` 标注 `· SPW离线打轴`。
- **写回 `electron/media-tags.js` / `src/js/app/exporter.js`**：覆盖写回始终先读取原文件标签，仅非空字段覆盖（标题为空/为「未命名工程」时回退源标题或文件名），封面 `undefined` 保留、`''` 移除；MP3 保留未管理 ID3 帧；写入走同目录临时文件读回校验后原子替换，不生成 `.bak`。

### 6.5 性能与限制

- 单曲耗时**约 3–6 分钟**（CPU：纯 Python + onnxruntime 逐块推理；实测 269s 歌曲《青花瓷》338.9s，44 行 `anchored`），远慢于 whisper 对齐；建议对 whisper 失败/无模型/纯歌词文本对齐需求使用，批量模式会按歌曲数线性累积。
- 需要歌词文本：本地内嵌歌词与在线歌词源均未命中时报 `NO_LYRICS`（SPW 不做语音识别转写，只做强制对齐）。
- 纯音乐/伴奏：人声能量闸门会返回「未检测到人声」并保持原歌词不变。
- 多语言：内置中文读音表与中英日词典，日语/英语行可对齐但精度以模型支持为限；`skipped` 行保留原时间戳。
- 资源体积：安装包因此增大约 250MB 压缩体积 / 约 700MB 安装占用；`release/win-unpacked` 约 1.3GB 以上。

## 7. 验证记录（开发环境）

| 项目 | 结果 |
| --- | --- |
| `node tests/online-lyrics.test.js` | 25 项离线断言全部通过（归一化、版本 token、多艺人、MatchEngine 阈值/冲突/ambiguous、质量分级与排序、内容清洗、纯音乐识别、TTML/LRC/YRC/KRC/QRC/汽水/酷我 LRCX/Petit XML 解码、`documentToLrc`、编排与缓存、源列表） |
| `ONLINE_LYRICS_LIVE=1 node tests/online-lyrics.test.js` | 26 项通过（含真实网络解析 `二十岁的某一天/花粥` → kugou，`karaoke_synced`，约 8s） |
| `node tests/lyrics-align.test.js` | 27/27 通过（既有对齐引擎单测无回归） |
| `node tests/media-tags.test.js` | 76/76 通过 |
| 实时样例 | `晴天/周杰伦` → lunabeat（逐字，约 6.2s）；`Idol/YOASOBI` → amll（逐字，约 4.3s） |
| MusicBrainz | Node 环境偶发 HTTP 503（curl 直连 200）；失败不影响主流程 |
| `node tests/spw-align.test.js` | 25/25 通过（两个模型文件大小、HubertFA 词典与读音表、exe 与 `_internal` 运行时、Python 脚本可编译、Electron 接入点、文档 100 命令口径） |
| `PATH=/tmp/fake-spw-bin:$PATH xvfb-run -a electron . --eval=tests/e2e-spw-align.js` | 通过：对齐面板引擎下拉含 `whisper`/`spw`；`lyrics.align engine:"spw"` 返回 8 行、`via` 全为 `spw`、行尾按下一行 −0.10s 推算、末行夹到 32.0s、`stats.spw` 字段完整；`lyrics.alignBatch engine:"spw"` 正确透传；无歌词素材返回 `NO_LYRICS` |
| `xvfb-run -a electron . --eval=tests/e2e-online-lyrics.js` | 通过：`/api/commands` 100 个命令（当前口径）；`lyrics.spwInfo` 在 Linux Python 回退模式返回 `available:true`；在线歌词源 12 可用、检索/抓取/解析/应用与 42 行歌词载入正常 |
| Windows 真机 2.3.1（重新冻结 exe） | `msp-spw-align.exe --info` 自检通过（`frozen:true`，HTDemucs / HubertFA 模型、词典、中文读音表齐全）；《青花瓷》45 秒片段实测 15.2s，41 行全部输出模型级逐字 `words`（`wordTimed:41`），无降级 |
| Windows 真机 2.3.0（免安装） | `lyrics.spwInfo` 自检通过（`mode:"exe"`、`frozen:true`、两个模型大小与词典均正确）；独立 `msp-spw-align.exe` 推理实测《青花瓷》44 行 `anchored`、338.9s |
| `e2e-fix6.js`（2.3.2 四项功能回归） | 通过：V0 清理与标题/歌手拆分；导入后右侧歌曲信息自动填写（`title/artist/album`）；对齐面板默认 SPW 全自动一键完成 78 行打轴→写回（读回校验、无 `.bak`、标题 `凑热闹`/歌手 `By2`/专辑 `成人礼`）→ 生成「人声」「伴奏」两轨，混音台通道为「主输出 / 人声 / 伴奏」且两推子分别设到 `0.45`（-6.9 dB）/ `1.25`（+1.9 dB）；API 100 命令、`lyrics.autoAlign` 返回 `metaApplied/stems`、`stems.separate` 二次调用命中缓存 `already:true` |
| Windows 真机 2.3.2（重新冻结 exe） | `msp-spw-align.exe --info` 显示 `version:2.3.2`；`--stems-only --stems-dir` 实测导出 `vocals.wav` / `accompaniment.wav` 并可重复命中缓存 |
| `e2e-fix5.js`（xvfb + 假 SPW CLI 逐字） | 通过：空白工程覆盖写回后原标签保留且无 `.bak`；混音台 6 条通道条宽度 108px、声像滑杆无溢出；拖动播放轴 320ms 边缘自动滚动 360px 且播放头前进；清空歌词后来源/当前行重置；`lyrics.autoAlign` 产出模型逐字 `words`（`wordTimed:8`、`wordsMode:"model-path"`）并写回原 FLAC 保留标题/歌手/歌词 |
| 内存占用 | Demucs + HubertFA 同时加载推理峰值 >4GB；4GB 内存云主机会被系统终止，建议 **8GB 以上内存** |

## 8. 已知限制与后续

- **LrcShare**：源码构建不携带共享凭据，标记为 `unavailable`；如需启用需自行配置凭据（当前无 UI 配置项）。
- **QQ QRC**：采用未加密 LRC 接口，不提供 QRC 逐字；如需 QRC 逐字需移植 Tri-DES 解密与密钥管理。
- **Apple Music**：使用公开 `lrc.red` / iTunes 回退，未接入需要开发者令牌的原生 MusicKit。
- **MusicBrainz 元数据**：作为补全/辅助，失败不阻塞；限流时可能未命中。
- **自动打轴模型（HubertFA/HTDemucs）**：已内嵌并作为可选引擎（`engine:"spw"`，见第 6 节）；默认引擎仍为 whisper。SPW 单曲约 3–6 分钟、仅做强制对齐不做转写，需要已有歌词文本。
- **网络**：在线歌词检索需联网；可通过面板开关或 `onlineLyrics:false` 完全关闭，音频文件不上传。

## 9. 许可与致谢

SPW-Lyrics 逻辑与音乐源设计来自 [GaBoron/SPW-Lyrics](https://github.com/GaBoron/SPW-Lyrics)（MIT License）；离线打轴模型来自 [wolfgitpr/HubertFA](https://github.com/wolfgitpr/HubertFA)（v0.0.7）与 `timcsy/demucs-web-onnx`（HTDemucs，MIT）；推理脚本移植自 song-keeper 的 `spw_align.py`。Node.js 在线歌词部分为独立实现，未包含 SPW-Lyrics 的 JVM 代码；各歌词源内容版权归原平台与权利人所有，本软件仅用于个人学习与歌词时间轴对齐。