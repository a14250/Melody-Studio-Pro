Melody Studio Pro 2.3.0 — 内置本地组件目录
==========================================

本目录随安装包一起分发到 resources/ 下，安装后开箱即用，无需另外安装任何组件：

1) ffmpeg（MP3 / FLAC / OGG / Opus / M4A 导出、内嵌标签复写）
   resources/ffmpeg/ffmpeg.exe      ffmpeg 7.1.1 essentials build（Windows x64，GPL v3）
   resources/ffmpeg/LICENSE.txt     许可证文本
   程序查找顺序：环境变量 MELODY_FFMPEG → 安装目录 resources/ffmpeg/ffmpeg.exe
   → 应用目录 resources/ffmpeg/ffmpeg.exe → bin/ffmpeg.exe → 系统 PATH。
   （Linux / macOS 源码运行时程序会使用系统 ffmpeg）

2) whisper.cpp（「语音识别 → 音频转歌词」，完全本地离线）
   resources/whisper/whisper-cli.exe + whisper.dll / ggml.dll / ggml-base.dll / ggml-cpu.dll
                                    whisper.cpp v1.7.6 官方 Windows x64 发布版（MIT License）
   resources/whisper/models/ggml-base.bin
                                    Whisper Base 多语言模型（约 141 MB，来源于 OpenAI Whisper ggml 模型，MIT License）
   程序会自动识别内置可执行文件与内置模型；「设置 → 语音识别」里内置模型带「内置」徽标、默认使用、不可删除。
   也支持导入 / 下载其它 ggml 模型（tiny / small / medium / large-v3-turbo…）替换使用。

3) SPW-Lyrics 离线 AI 打轴（歌词对齐 → 对齐引擎选「SPW 离线 AI 打轴」，完全本地离线）
   resources/spw/msp-spw-align.exe + _internal/    PyInstaller 冻结的推理运行时（Python 3.12 + onnxruntime + numpy + miniaudio，约 109 MB）
   resources/spw/models/htdemucs_embedded.onnx     HTDemucs 人声分离模型（180,534,758 字节，MIT，来源 timcsy/demucs-web-onnx）
   resources/spw/models/1218_hfa_model_new_dict/   HubertFA 歌声对齐模型（model.onnx 415,220,874 字节）+ 词典（vocab/config/ds_cmudict/ds-zh-pinyin-lite/japanese_dict_full/VERSION）
                                                  来源 https://github.com/wolfgitpr/HubertFA release v0.0.7
   resources/spw/syllables/zh-cn.txt               中文读音表（143,078 字节，SPW-Lyrics MIT）
   resources/spw/spw_align.py / msp_spw_cli.py     推理脚本与 CLI 源码（移植自 SPW-Lyrics / song-keeper）
   流程：HTDemucs 分离人声 → HubertFA 帧级音素后验 → 音素级 Viterbi 强制对齐；已有时间轴时 ±3 秒锚定窗口细化；
   无人声（纯音乐/伴奏）自动跳过。单曲约 3–6 分钟（CPU 而定）。命令行入口：msp-spw-align.exe --info / --audio ... --lyric ... --out ...
   相关 API：lyrics.spwInfo（自检）、lyrics.align / lyrics.alignBatch（engine:"spw"）。

分片还原（GitHub 仓库）
------------------------
GitHub 单文件上限 100MB，以下 4 个大文件以 .partNNN 分片提交在本目录对应路径旁：
  resources/ffmpeg/ffmpeg.exe.part001..002
  resources/whisper/models/ggml-base.bin.part001..004
  resources/spw/models/htdemucs_embedded.onnx.part001..005
  resources/spw/models/1218_hfa_model_new_dict/model.onnx.part001..010
克隆后执行：node tools/restore-resources.js
脚本会按顺序拼接、核对 SHA-256 并生成原文件；安装包 / 免安装版已内置还原后的完整文件，无需执行。

许可说明
--------
- SPW-Lyrics：MIT License（https://github.com/GaBoron/SPW-Lyrics）；HubertFA：https://github.com/wolfgitpr/HubertFA；HTDemucs：MIT（timcsy/demucs-web-onnx）；ONNX Runtime：MIT
- whisper.cpp：MIT License（https://github.com/ggml-org/whisper.cpp）
- Whisper 模型权重：MIT License（OpenAI）
- FFmpeg：GPL v3（https://ffmpeg.org/legal.html），本软件以独立可执行文件方式调用，未修改其代码
- Melody Studio Pro 本体：MIT License

软件不会在后台自动联网下载任何组件；仅当你主动在设置中点击「下载模型」时才会访问 hf-mirror / huggingface。
