# -*- coding: utf-8 -*-
"""离线 AI 打轴：歌词文本 → 行级 LRC 时间轴。

推理链：miniaudio 解码 → HTDemucs 人声分离(ONNX) → HubertFA 音素帧识别(ONNX)
       → 音素级 Viterbi 强制对齐 → 每行起始时间 → 回写 LRC。

模型与算法移植自 SPW-Lyrics (https://github.com/GaBoron/SPW-Lyrics, MIT)：
  - integration/generationengine/DemucsVocals.kt  → 分块 STFT / 人声重建 / 交叉淡化
  - integration/generationengine/HubertSession.kt → 帧级 logits / 边界 logits
  - application/generation/HubertAlignment.kt     → 词典查表（en/zh/ja 音素）
  - codec/KanaRomaji.kt                           → 假名转罗马字
  - syllables/zh-cn.txt                           → 汉字读音表（同源复制）

对外接口：
    available() -> (bool, str)            # 模型/依赖是否就绪
    align_lyric(lyric, audio_path, ...)   # 返回 {'lyric', 'info'}，永不抛异常
"""
import os
import re
import sys
import json
import time
import threading

SR = 44100

# --------------------------------------------------------------------------
# 路径解析
# --------------------------------------------------------------------------
def _app_root():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))


def _resource(*parts):
    """定位随包资源：PyInstaller 解包目录(_MEIPASS) 或源码目录。"""
    cands = []
    if getattr(sys, '_MEIPASS', None):
        cands.append(os.path.join(sys._MEIPASS, *parts))
    cands.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), *parts))
    cands.append(os.path.join(_app_root(), *parts))
    for c in cands:
        if os.path.exists(c):
            return c
    return cands[-1]


def models_dir():
    env = os.environ.get('SK_MODELS')
    cands = []
    if env:
        cands.append(env)
    root = _app_root()
    cands += [
        os.path.join(root, 'models'),
        os.path.join(root, '_internal', 'models'),
        os.path.join(os.environ.get('LOCALAPPDATA') or '', 'song-keeper', 'models'),
        os.path.join(os.path.dirname(os.path.abspath(__file__)), 'models'),
    ]
    for c in cands:
        if c and os.path.isdir(c):
            return c
    return cands[0]


def _demucs_path():
    return os.path.join(models_dir(), 'htdemucs_embedded.onnx')


def _hfa_dir():
    return os.path.join(models_dir(), '1218_hfa_model_new_dict')


def _syllable_path():
    return _resource('syllables', 'zh-cn.txt')


def available():
    """返回 (是否可用, 原因/路径)。"""
    try:
        import numpy  # noqa: F401
        import onnxruntime  # noqa: F401
        import miniaudio  # noqa: F401
    except Exception as exc:  # pragma: no cover - 依赖缺失
        return False, '缺少离线推理依赖：%s' % (type(exc).__name__,)
    need = [_demucs_path(), os.path.join(_hfa_dir(), 'model.onnx'),
            os.path.join(_hfa_dir(), 'vocab.json'), _syllable_path()]
    for p in need:
        if not os.path.exists(p):
            return False, '缺少模型文件：%s' % os.path.basename(p)
    return True, models_dir()


# --------------------------------------------------------------------------
# 音频解码
# --------------------------------------------------------------------------
def _decode_bytes(path, max_sec=None):
    import numpy as np
    import miniaudio

    data = open(path, 'rb').read()
    d = miniaudio.decode(data, output_format=miniaudio.SampleFormat.FLOAT32,
                         nchannels=2, sample_rate=SR)
    x = np.frombuffer(d.samples, dtype=np.float32).reshape(-1, 2).copy()
    if max_sec:
        x = x[:int(max_sec * SR)]
    return x


def _decode_ffmpeg(path, max_sec=None):
    """miniaudio 不支持 m4a/aac 等容器时用 ffmpeg 解码为 f32le。"""
    import subprocess
    import shutil
    import numpy as np
    exe = os.environ.get('SPW_FFMPEG') or ''
    if not exe or not os.path.exists(exe):
        exe = ''
        try:
            import ffmpeg_bin
            exe = ffmpeg_bin.find() or ''
        except Exception:
            pass
    if not exe:
        exe = shutil.which('ffmpeg') or ''
    if not exe:
        raise RuntimeError('ffmpeg 不可用')
    cmd = [exe, '-v', 'error', '-i', path]
    if max_sec:
        cmd += ['-t', str(max_sec)]
    cmd += ['-f', 'f32le', '-ac', '2', '-ar', str(SR), '-']
    raw = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         timeout=180).stdout
    x = np.frombuffer(raw, dtype=np.float32)
    x = x[:len(x) // 2 * 2].reshape(-1, 2).copy()
    if not len(x):
        raise RuntimeError('ffmpeg 解码为空')
    return x


def decode_audio(path, max_sec=None):
    try:
        return _decode_bytes(path, max_sec)
    except Exception:
        return _decode_ffmpeg(path, max_sec)


# --------------------------------------------------------------------------
# HTDemucs 人声分离（移植自 DemucsVocals.kt）
# --------------------------------------------------------------------------
SAMPLES = 343980
OVERLAP = 44100
STEP = SAMPLES - OVERLAP
EDGE = 2048
FADE = OVERLAP - 2 * EDGE
FFT = 4096
HOP = 1024
BINS = FFT // 2
FRAMES = 336
_PLANE = BINS * FRAMES
_WIN = None


def _win():
    global _WIN
    if _WIN is None:
        import numpy as np
        _WIN = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(FFT) / FFT)).astype(np.float32)
    return _WIN


def _analyze(wave):
    import numpy as np
    spec = np.zeros((4, BINS, FRAMES), np.float32)
    offs = np.arange(FRAMES) * HOP - 3 * HOP // 2
    idx = offs[:, None] + np.arange(FFT)[None, :]
    refl = np.where(idx < 0, -idx, np.where(idx >= SAMPLES, 2 * SAMPLES - 2 - idx, idx))
    w = _win()
    for c in range(2):
        frames = wave[c][refl] * w[None, :]
        F = np.fft.rfft(frames, axis=1)[:, :BINS] / 64.0
        spec[c * 2] = F.real.T
        im = F.imag.T.copy()
        im[0, :] = 0
        spec[c * 2 + 1] = im
    return spec


def _synthesize(sp):
    import numpy as np
    out = np.zeros(SAMPLES, np.float32)
    real = 0.5 * (sp[0] + sp[2])
    imag = 0.5 * (sp[1] + sp[3])
    w = _win()
    for t in range(FRAMES):
        X = np.zeros(BINS + 1, complex)
        X[:BINS] = real[:, t] + 1j * imag[:, t]
        X[0] = X[0].real
        fr = np.fft.irfft(X, n=FFT) * 64.0   # numpy irfft 自带 1/N，这里乘回 64
        frm = t * HOP - 3 * HOP // 2
        i0 = max(0, -frm)
        i1 = min(FFT, SAMPLES - frm)
        out[frm + i0:frm + i1] += (fr * w / 1.5)[i0:i1]
    return out


def separate_vocals(stereo, sess, progress=None, cancel_event=None):
    """stereo: (n,2) float32 @44.1k → mono vocals (n,) float32"""
    import numpy as np
    n = len(stereo)
    mono = np.zeros(n, np.float32)
    chunks = 1 + max(0, n - SAMPLES + STEP - 1) // STEP
    ramp = np.arange(OVERLAP, dtype=np.float32)
    for ch in range(chunks):
        if cancel_event is not None and cancel_event.is_set():
            raise InterruptedError('已取消')
        start = ch * STEP
        valid = min(SAMPLES, n - start)
        wave = np.zeros((2, SAMPLES), np.float32)
        wave[:, :valid] = stereo[start:start + valid].T
        sp = _analyze(wave)
        outs = sess.run(['output', 'add_67'], {'input': wave[None], 'x': sp[None]})
        freq = outs[0][0, 3]
        tm = outs[1][0, 3].mean(axis=0)
        val = (tm + _synthesize(freq))[:valid]
        w = np.ones(valid, np.float32)
        if ch > 0:
            m = min(valid, OVERLAP)
            w[:m] = np.clip(ramp[:m] - EDGE, 0, FADE) / FADE
        if ch < chunks - 1:
            m = valid - STEP
            if m > 0:
                idx = np.arange(STEP, valid)
                w[STEP:] = np.clip(SAMPLES - idx - EDGE, 0, FADE) / FADE
        mono[start:start + valid] += val * w
        if progress is not None:
            try:
                progress((ch + 1) / chunks)
            except Exception:
                pass
    return mono


# --------------------------------------------------------------------------
# 人声 / 伴奏 WAV 导出（复用 HTDemucs 分离结果，供混音台独立调节音量）
# --------------------------------------------------------------------------
def write_stem_wav(path, samples):
    """把 (n,2) 或 (n,) 的 float32 波形写成 16-bit PCM 立体声 WAV。"""
    import wave
    import numpy as np
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim == 1:
        arr = np.repeat(arr[:, None], 2, axis=1)
    if arr.shape[1] == 1:
        arr = np.repeat(arr, 2, axis=1)
    arr = np.clip(arr[:, :2], -1.0, 1.0)
    pcm = (arr * 32767.0).astype('<i2')
    d = os.path.dirname(os.path.abspath(path))
    if d and not os.path.isdir(d):
        os.makedirs(d, exist_ok=True)
    with wave.open(path, 'wb') as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())
    return path


def save_stems(stereo, vocals, out_dir):
    """保存 vocals.wav（人声，居中双声道）与 accompaniment.wav（原曲 - 人声）。"""
    import numpy as np
    if not out_dir:
        raise ValueError('缺少输出目录')
    os.makedirs(out_dir, exist_ok=True)
    n = len(stereo)
    v = np.asarray(vocals, dtype=np.float32)
    if len(v) < n:
        v = np.concatenate([v, np.zeros(n - len(v), np.float32)])
    elif len(v) > n:
        v = v[:n]
    voc = np.repeat(v[:, None], 2, axis=1)
    acc = np.clip(stereo[:n] - voc, -1.0, 1.0)
    vp = os.path.join(out_dir, 'vocals.wav')
    ap = os.path.join(out_dir, 'accompaniment.wav')
    write_stem_wav(vp, voc)
    write_stem_wav(ap, acc)
    return {'vocals': vp, 'accompaniment': ap, 'duration': round(n / float(SR), 3)}


def separate_stems(audio_path, out_dir, progress=None, cancel_event=None, max_sec=None):
    """只做人声 / 伴奏分离并导出 WAV（手动“分离人声/伴奏”按钮与 API 调用）。"""
    info = {'ok': False, 'reason': ''}
    t0 = time.time()
    ok, why = available()
    if not ok:
        info['reason'] = why
        return {'ok': False, 'error': why, 'info': info}
    try:
        stereo = decode_audio(audio_path, max_sec)
        if len(stereo) < SR // 10:
            info['reason'] = '音频过短'
            return {'ok': False, 'error': '音频过短', 'info': info}
        demucs, _hfa = _ENGINE.sessions()
        def prog(f):
            if progress is not None:
                try: progress('separate', f)
                except Exception: pass
        prog(0.0)
        vocals = separate_vocals(stereo, demucs, progress=lambda f: prog(f), cancel_event=cancel_event)
        stems = save_stems(stereo, vocals, out_dir)
        info['ok'] = True
        info['elapsed'] = round(time.time() - t0, 2)
        info['stems'] = stems
        return {'ok': True, 'vocals': stems['vocals'], 'accompaniment': stems['accompaniment'], 'duration': stems['duration'], 'info': info}
    except InterruptedError:
        info['reason'] = '已取消'
    except Exception as exc:
        info['reason'] = '%s: %s' % (type(exc).__name__, str(exc)[:160])
    info['elapsed'] = round(time.time() - t0, 2)
    return {'ok': False, 'error': info['reason'], 'info': info}


# --------------------------------------------------------------------------
# HubertFA 音素帧推理
# --------------------------------------------------------------------------
HFA_CHUNK = 441 * 2000      # 20s 一块，避免整曲一次前向的注意力显存/内存爆炸
HFA_CTX = 441 * 200         # 2s 上下文重叠区（块边界丢弃，不参与拼接）
HFA_STEP = HFA_CHUNK - HFA_CTX


def hfa_frames(vocals, sess, progress=None, cancel_event=None):
    """返回 (lp[T,144] log-softmax, edge[T], rms[T])，帧距 10ms。

    分块前向（20s + 2s 重叠），逐块 log-softmax 后拼成整曲帧序列；
    整曲一次性前向在长歌上会申请 >10GB 内存并触发 onnxruntime OOM。
    """
    import numpy as np
    n = len(vocals)
    T_total = n // 441
    lp = np.zeros((T_total, 144), np.float32)
    edge = np.zeros(T_total, np.float32)
    done_until = 0
    start = 0
    while done_until < T_total:
        if cancel_event is not None and cancel_event.is_set():
            raise InterruptedError('已取消')
        seg = vocals[start:start + HFA_CHUNK]
        if len(seg) < 441 * 25:          # 末块过短：补零到 0.25s 以上，避免模型输入退化
            seg = np.concatenate([seg, np.zeros(441 * 25 - len(seg), np.float32)])
        res = sess.run(['ph_frame_logits', 'ph_edge_logits'],
                       {'waveform': np.ascontiguousarray(seg, dtype=np.float32)[None]})
        lg = res[0][0].astype(np.float32)      # (144, Tc)
        f0 = start // 441
        skip = 0 if f0 == 0 else (HFA_CTX // 441)
        Tc = min(lg.shape[1], len(seg) // 441)
        lo = f0 + skip
        hi = min(f0 + Tc, T_total)
        if hi > lo:
            sub = lg[:, skip: skip + (hi - lo)]
            x = sub - sub.max(axis=0, keepdims=True)
            lp[lo:hi] = (x - np.log(np.exp(x).sum(axis=0, keepdims=True))).T
            edge[lo:hi] = res[1][0][skip: skip + (hi - lo)]
            done_until = hi
        start += HFA_STEP
        if progress is not None:
            try:
                progress(min(1.0, float(done_until) / max(1, T_total)))
            except Exception:
                pass
    rms = np.sqrt((vocals[:T_total * 441].reshape(T_total, 441).astype(np.float64) ** 2).mean(axis=1)).astype(np.float32)
    return lp, edge, rms


# --------------------------------------------------------------------------
# 词典 / 读音
# --------------------------------------------------------------------------
_KANA_SYL = """
ア:a イ:i ウ:u エ:e オ:o ァ:a ィ:i ゥ:u ェ:e ォ:o
カ:ka キ:ki ク:ku ケ:ke コ:ko ガ:ga ギ:gi グ:gu ゲ:ge ゴ:go
サ:sa シ:shi ス:su セ:se ソ:so ザ:za ジ:ji ズ:zu ゼ:ze ゾ:zo
タ:ta チ:chi ツ:tsu テ:te ト:to ダ:da ヂ:ji ヅ:zu デ:de ド:do
ナ:na ニ:ni ヌ:nu ネ:ne ノ:no
ハ:ha ヒ:hi フ:fu ヘ:he ホ:ho バ:ba ビ:bi ブ:bu ベ:be ボ:bo パ:pa ピ:pi プ:pu ペ:pe ポ:po
マ:ma ミ:mi ム:mu メ:me モ:mo ヤ:ya ユ:yu ヨ:yo ャ:ya ュ:yu ョ:yo
ラ:ra リ:ri ル:ru レ:re ロ:ro ワ:wa ヮ:wa ヰ:wi ヱ:we ヲ:o ン:n ヴ:vu
キャ:kya キュ:kyu キョ:kyo ギャ:gya ギュ:gyu ギョ:gyo
シャ:sha シュ:shu シェ:she ショ:sho ジャ:ja ジュ:ju ジェ:je ジョ:jo
チャ:cha チュ:chu チェ:che チョ:cho ヂャ:ja ヂュ:ju ヂョ:jo
ニャ:nya ニュ:nyu ニョ:nyo ヒャ:hya ヒュ:hyu ヒョ:hyo ビャ:bya ビュ:byu ビョ:byo
ピャ:pya ピュ:pyu ピョ:pyo ミャ:mya ミュ:myu ミョ:myo リャ:rya リュ:ryu リョ:ryo
イェ:ye ウィ:wi ウェ:we ウォ:wo ヴァ:va ヴィ:vi ヴェ:ve ヴォ:vo ヴュ:vyu
ファ:fa フィ:fi フェ:fe フォ:fo フュ:fyu ティ:ti テュ:tyu ディ:di デュ:dyu
トゥ:tu ドゥ:du ツァ:tsa ツィ:tsi ツェ:tse ツォ:tso
クァ:kwa クィ:kwi クェ:kwe クォ:kwo グァ:gwa スィ:si ズィ:zi
"""
_KANA_MAP = {p.split(':')[0]: p.split(':')[1] for p in _KANA_SYL.split() if ':' in p}


def _to_katakana(text):
    return ''.join(chr(ord(c) + 0x60) if '\u3041' <= c <= '\u3096' else c for c in text)


def kana_to_romaji(text):
    """假名 → 罗马字（KanaRomaji.kt 移植）。无法转换返回 None。"""
    text = _to_katakana(text)
    out = []
    i = 0
    n = len(text)
    while i < n:
        c = text[i]
        if c == 'ッ':
            nxt = _KANA_MAP.get(text[i + 1:i + 2])
            if nxt is None or nxt[0] in 'aeiou':
                return None
            out.append('t' if nxt.startswith('ch') else nxt[0])
        elif c == 'ー':
            if not out or out[-1] not in 'aeiou':
                return None
            out.append(out[-1])
        elif c == 'ん' or c == 'ン':
            out.append('n')
        else:
            pair = text[i:i + 2]
            comb = _KANA_MAP.get(pair) if len(pair) == 2 else None
            if comb is not None:
                out.append(comb)
                i += 1
            else:
                syl = _KANA_MAP.get(c)
                if syl is None:
                    return None
                out.append(syl)
        i += 1
    return ''.join(out) or None


_HAN = re.compile('[\u3400-\u9fff\uf900-\ufaff]')
_KANA = re.compile('[\u3040-\u30ff]')
_KANA_SYL = re.compile('[\u3041-\u3096\u30a1-\u30fa\u30fc]')
_LATIN = re.compile("[A-Za-z][A-Za-z']*")


class Lexicon:
    def __init__(self, hfa_dir=None, syllable_path=None):
        self.vocab = {}
        self.dicts = {}
        self.zh_reads = {}
        self.zh_primary = {}
        self._load(hfa_dir or _hfa_dir(), syllable_path or _syllable_path())

    def _load(self, d, syl):
        with open(os.path.join(d, 'vocab.json'), encoding='utf-8') as f:
            v = json.load(f)
        self.vocab = v['vocab']
        for lang, fn in v['dictionaries'].items():
            dd = {}
            with open(os.path.join(d, fn), encoding='utf-8') as f:
                for ln in f:
                    ln = ln.rstrip('\n')
                    if '\t' not in ln:
                        continue
                    k, val = ln.split('\t', 1)
                    if k.endswith(')') and '(' in k:
                        continue
                    dd.setdefault(k, val)
            self.dicts[lang] = dd
        with open(syl, encoding='utf-8') as f:
            for ln in f:
                ln = ln.rstrip('\n')
                if ' ' not in ln:
                    continue
                reading, chars = ln.split(' ', 1)
                reading = reading.strip()
                for ch in chars.strip():
                    self.zh_reads.setdefault(ch, [])
                    if reading not in self.zh_reads[ch]:
                        self.zh_reads[ch].append(reading)
                    self.zh_primary[ch] = reading
        self._inv = {v: k for k, v in self.vocab.items() if v > 0}
        # dwell 时长分类：0 元音 1 响音 2 擦音 3 塞音
        self._cls = {0: 0}
        for pid, name in self._inv.items():
            snd = name.split('/')[-1].lower()
            if snd[:1] in ('a', 'e', 'i', 'o', 'u', 'v'):
                c = 0
            elif snd[:1] in ('l', 'm', 'n', 'r', 'w', 'y'):
                c = 1
            elif snd[:1] in ('f', 'h', 's', 'x', 'z', 'c', 'q', 'j'):
                c = 2
            else:
                c = 3
            self._cls[pid] = c

    def _ids(self, lang, raw):
        if not raw:
            return None
        out = []
        for p in raw.split(' '):
            if p == 'cl' or not p:
                continue
            i = self.vocab.get(lang + '/' + p)
            if not i:
                return None
            out.append(int(i))
        return out or None

    def zh_phones(self, reading):
        return self._ids('zh', self.dicts['zh'].get(reading))

    def en_phones(self, word):
        d = self.dicts['en']
        raw = d.get(word)
        if raw is None:
            raw = self._english_variant(word, d)
        return self._ids('en', raw) if raw else None

    @staticmethod
    def _english_variant(word, d):
        if not (3 <= len(word) <= 48):
            return None
        if word.endswith("in'"):
            g = d.get(word[:-1] + 'g')
            if g:
                return g[:-3] + ' n' if g.endswith(' ng') else None
        if "'" in word:
            suf = word.rsplit("'", 1)[1]
            ending = {'ve': 'v', 'll': 'l', 'd': 'd', 're': 'r', 's': 'z'}.get(suf)
            base = d.get(word.rsplit("'", 1)[0])
            if ending and base:
                return base + ' ' + ending
        plain = word.replace("'", '')
        if d.get(plain):
            return d[plain]
        for sp in range(3, len(plain) - 2):
            left, right = d.get(plain[:sp]), d.get(plain[sp:])
            if left and right:
                return left + ' ' + right
        return None

    def ja_phones(self, romaji):
        """罗马字 → ja/* 音素 id 序列（dict 最长匹配，双写辅音视作促音跳过）。"""
        d = self.dicts.get('ja') or {}
        out = []
        i = 0
        n = len(romaji)
        while i < n:
            c = romaji[i]
            if i + 1 < n and romaji[i + 1] == c and c not in 'aeioun':
                i += 1
                continue
            hit = None
            for L in (4, 3, 2, 1):
                if i + L <= n and romaji[i:i + L] in d:
                    hit = (L, d[romaji[i:i + L]])
                    break
            if hit is None:
                return None
            ids = self._ids('ja', hit[1])
            if not ids:
                return None
            out.extend(ids)
            i += hit[0]
        return out or None


def _piece_units_spans(text, lex):
    """把一行歌词切成音素序列，并记录每个可显示词元（汉字 / 拉丁词 / 假名连段）的字符区间与音素区间。
    返回 (units, spans)；spans 每项为 (char_start, char_end, unit_start, unit_end)。含不可读字符返回 (None, [])。"""
    units = []
    spans = []
    i = 0
    n = len(text)
    while i < n:
        m = _LATIN.match(text, i)
        if m:
            w = m.group(0).lower().replace('\u2019', "'")
            ph = lex.en_phones(w)
            if ph is None:
                return None, []
            u0 = len(units)
            units.extend(ph)
            spans.append((m.start(), m.end(), u0, len(units)))
            i = m.end()
            continue
        ch = text[i]
        if _HAN.match(ch):
            r = lex.zh_primary.get(ch)
            if not r:
                return None, []
            ph = lex.zh_phones(r)
            if ph is None:
                return None, []
            u0 = len(units)
            units.extend(ph)
            spans.append((i, i + 1, u0, len(units)))
            i += 1
            continue
        if _KANA.match(ch):
            j = i
            while j < n and _KANA_SYL.match(text[j]):
                j += 1
            run = text[i:j]
            if run:
                roma = kana_to_romaji(run)
                ph = lex.ja_phones(roma.replace("'", '')) if roma else None
                if not ph:
                    return None, []
                u0 = len(units)
                units.extend(ph)
                spans.append((i, j, u0, len(units)))
            i = max(j, i + 1)
            continue
        # 数字/符号/空白：跳过
        i += 1
    if not units:
        return None, []
    return units, spans


def _piece_units(text, lex):
    """把一行歌词切成平铺的音素 id 序列；含不可读字符（韩文等）返回 None。"""
    units, _ = _piece_units_spans(text, lex)
    return units


# --------------------------------------------------------------------------
# 音素级 Viterbi 强制对齐
# --------------------------------------------------------------------------
_DUR_TAIL = {0: 35, 1: 15, 2: 11, 3: 8}
_DUR_SLOPE = {0: 0.010, 1: 0.050, 2: 0.080, 3: 0.120}
_GATE_STRENGTH = 3.0
_GATE_REF = 0.12


def align_starts(lp, rms, line_units, lex, gate=True, hold=True, windows=None, line_spans=None):
    """line_units: {line_idx: [phone_ids, ...]}（按歌词顺序）。
    windows: {line_idx: (lo_sec, hi_sec)} 可选：把该行的音素状态限制在时间窗内（锚定已有时间轴）。
    line_spans: {line_idx: [(char_start, char_end, unit_start, unit_end), ...]} 可选：用于从 Viterbi 状态路径
                推导逐词/逐字时间（自动打轴逐字草稿）。
    返回 {line_idx: 起始秒}；提供 line_spans 时返回 (starts, words_by_line)。"""
    import numpy as np
    if not line_units:
        return ({}, {}) if line_spans is not None else {}
    ids = [0]
    starts = {}
    owner = [-1]
    for li in sorted(line_units.keys()):
        starts[li] = len(ids)
        ids.extend(line_units[li])
        owner.extend([li] * len(line_units[li]))
        ids.append(0)
        owner.append(-1)
    ids = np.array(ids, dtype=np.int32)
    owner_arr = np.array(owner, dtype=np.int32)
    S = len(ids)
    is_blank = ids == 0
    T = lp.shape[0]
    holdv = np.zeros(S, np.float32)
    if hold:
        for s in range(S):
            if not is_blank[s]:
                c = lex._cls.get(int(ids[s]), 3)
                holdv[s] = _DUR_SLOPE[c] * 0.5
    act = None
    if gate and rms is not None and len(rms) == T:
        w = np.convolve(rms.astype(np.float32), np.ones(5, np.float32) / 5, mode='same')
        ref = float(np.percentile(w, 90)) or 1.0
        act = np.clip(w / (_GATE_REF * ref), 0.0, 1.0).astype(np.float32)

    lo_f = None
    hi_f = None
    if windows:
        lo_f = np.full(S, -1, np.int32)
        hi_f = np.full(S, T, np.int32)
        for s in range(S):
            li = int(owner_arr[s])
            if li >= 0 and li in windows:
                a, b = windows[li]
                lo_f[s] = int(max(0, round(a * 100)))
                hi_f[s] = int(min(T, round(b * 100)))

    NEG = np.float32(-1e30)
    INF = np.float32(-np.inf)
    nonblank = (~is_blank).astype(np.float32)
    dp = np.full(S, NEG, np.float32)
    dp[0] = 0.0
    back = np.zeros((T - 1, S), dtype=np.bool_)
    for t in range(T):
        if t > 0:
            left = np.empty(S, np.float32)
            left[0] = NEG
            left[1:] = dp[:-1]
            adv = left > dp
            back[t - 1] = adv
            dp = np.where(adv, left, dp)
        e = lp[t, ids] - lp[t, 0] - holdv
        if act is not None:
            e = e - (1.0 - act[t]) * nonblank * _GATE_STRENGTH
        e = np.where(is_blank, 0.0, e)
        if lo_f is not None:
            outside = (t < lo_f) | (t > hi_f)
            e = np.where(outside & (~is_blank), INF, e)
        dp = dp + e
    states = np.empty(T, np.int32)
    s = S - 1
    for t in range(T - 1, 0, -1):
        states[t] = s
        if back[t - 1, s]:
            s -= 1
    states[0] = s
    out = {}
    for li, s0 in starts.items():
        w = np.flatnonzero(states >= s0)
        if len(w):
            out[li] = int(w[0]) * 0.01
    if line_spans is None:
        return out
    words = {}
    for li, spans in line_spans.items():
        s0 = starts.get(li)
        if s0 is None or not spans:
            continue
        n_units = len(line_units.get(li, []))
        end_state = s0 + n_units
        ef = int(np.searchsorted(states, end_state, side='left'))
        line_end = float(min(T, ef)) * 0.01
        tokens = []
        for (c0, c1, u0, u1) in spans:
            st_state = s0 + u0
            fr = int(np.searchsorted(states, st_state, side='left'))
            if fr >= T:
                fr = T - 1
            tokens.append([c0, c1, max(0.0, float(fr) * 0.01)])
        line_words = []
        for k, (c0, c1, st_t) in enumerate(tokens):
            en_t = tokens[k + 1][2] if k + 1 < len(tokens) else line_end
            if en_t < st_t:
                en_t = st_t
            line_words.append({'s': c0, 'e': c1, 'start': round(st_t, 3), 'end': round(en_t, 3)})
        words[li] = line_words
    return out, words


# --------------------------------------------------------------------------
# LRC 解析 / 重写
# --------------------------------------------------------------------------
_TS = re.compile(r'\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]')
_META = re.compile(r'^\[([A-Za-z#]+)\s*:(.*)\]\s*$')
_CREDIT = re.compile(
    r'^(作词|作曲|编曲|原唱|演唱|制作人?|混音|母带|发行|出品|监制|和声|企划|统筹|策划|宣发|'
    r'音乐人|录音|配唱|吉他|贝斯|鼓|键盘|弦乐|人声|OP|SP|版权|版本|词|曲|编|制作)\s*[:：]')
_CREDIT_INLINE = re.compile(
    r'(作词|作曲|编曲|原唱|演唱|制作|混音|发行|出品|监制|和声|企划|统筹|策划|宣发|录音|母带|版权)\s*[:：]')


def is_credit_line(text, title='', artist=''):
    t = (text or '').strip()
    if not t:
        return False
    if _CREDIT.match(t):
        return True
    # 一行里塞多个署名（"作词 : A 作曲 : B"）
    if _CREDIT_INLINE.search(t) and len(t) < 80:
        return True
    # "词：xxx / 曲：xxx / 改编词：xxx" 这类带冒号的署名
    m = re.match(r'^([^:：]{1,10})[:：]\s*(.+)$', t)
    if m and re.search(r'(词|曲|编|调|唱|奏|混音|母带|制作|录音|监制|出品|发行|策划|统筹|和声|设计|排版|'
                       r'OP|SP|代理|版权|词曲|作曲|作词|填词)', m.group(1)):
        return True
    # "歌名 - 歌手" 标题行
    if ' - ' in t or ' – ' in t or '—' in t:
        a = t.split(' - ')[0].strip().lower() if ' - ' in t else ''
        if a and title and (a in title.lower() or title.lower() in a):
            return True
        rest = t.replace(' - ', ' ').replace(' – ', ' ')
        low = rest.lower()
        if artist and any(x and x.lower() in low for x in re.split(r'[/,&×x]', artist)) and len(t) < 60:
            return True
    return False


def parse_entries(lyric):
    """→ [{'kind':'meta'|'line', 'ts': float|None, 'text': str, 'raw': str}]"""
    out = []
    for raw in (lyric or '').lstrip('\ufeff').splitlines():
        ln = raw.rstrip('\r').strip()
        if not ln:
            continue
        m = _META.match(ln)
        if m and m.group(1).lower() not in ('offset',):
            out.append({'kind': 'meta', 'ts': None, 'text': ln, 'raw': raw})
            continue
        if m and m.group(1).lower() == 'offset':
            continue  # offset 已折算进时间戳，重写时丢弃
        times = []
        pos = 0
        while True:
            tm = _TS.match(ln, pos)
            if not tm:
                break
            frac = tm.group(3) or '0'
            sec = int(tm.group(1)) * 60 + int(tm.group(2)) + int(frac.ljust(3, '0')[:3]) / 1000.0
            times.append(sec)
            pos = tm.end()
        text = ln[pos:].strip()
        if not times:
            out.append({'kind': 'line', 'ts': None, 'text': text, 'raw': raw})
        else:
            for t in times:
                out.append({'kind': 'line', 'ts': t, 'text': text, 'raw': raw})
    return out


def fmt_ts(sec):
    sec = max(0.0, float(sec))
    m = int(sec // 60)
    s = sec - m * 60
    return '[%02d:%05.2f]' % (m, s)


def rebuild_lyric(entries, times):
    """times: {entry_index: 秒}；其余条目保持原样。"""
    metas, lines = [], []
    for i, e in enumerate(entries):
        if e['kind'] == 'meta':
            metas.append(e['text'])
            continue
        if i in times:
            lines.append(fmt_ts(times[i]) + e['text'])
        elif e['ts'] is not None:
            lines.append(fmt_ts(e['ts']) + e['text'])
        else:
            lines.append(e['text'])
    return '\n'.join(metas + lines)


# --------------------------------------------------------------------------
# 引擎（懒加载、全局复用）
# --------------------------------------------------------------------------
class _Engine:
    def __init__(self):
        self._lock = threading.Lock()
        self._demucs = None
        self._hfa = None
        self._lex = None

    def sessions(self):
        with self._lock:
            import onnxruntime as ort
            if self._demucs is None:
                so = ort.SessionOptions()
                so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                self._demucs = ort.InferenceSession(
                    _demucs_path(), so, providers=['CPUExecutionProvider'])
                so2 = ort.SessionOptions()
                so2.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                self._hfa = ort.InferenceSession(
                    os.path.join(_hfa_dir(), 'model.onnx'), so2,
                    providers=['CPUExecutionProvider'])
            return self._demucs, self._hfa

    def lexicon(self):
        with self._lock:
            if self._lex is None:
                self._lex = Lexicon()
            return self._lex


_ENGINE = _Engine()


# --------------------------------------------------------------------------
# 对外主入口
# --------------------------------------------------------------------------
LEAD_SEC = 0.45     # 写回 LRC 的提前量：歌词行比实际起音略早一点点，贴近常见 LRC 手感


def align_lyric(lyric, audio_path, lead=LEAD_SEC, progress=None, cancel_event=None,
                max_sec=None, title='', artist='', stems_dir=None):
    """给歌词重新打轴。返回 {'lyric': 新歌词, 'info': {...}}；失败时 lyric 为原样、info['ok']=False。"""
    info = {'ok': False, 'reason': '', 'lines': 0, 'aligned': 0, 'skipped': 0,
            'shift_median': None, 'shift_max': None, 'elapsed': 0.0, 'mode': ''}
    t0 = time.time()
    ok, why = available()
    if not ok:
        info['reason'] = why
        return {'lyric': lyric, 'info': info}
    try:
        entries = parse_entries(lyric)
        lex = _ENGINE.lexicon()
        line_units = {}
        line_spans = {}
        skipped = 0
        for i, e in enumerate(entries):
            if e['kind'] != 'line':
                continue
            text = e['text']
            if not text or is_credit_line(text, title, artist):
                continue
            u, spans = _piece_units_spans(text, lex)
            if not u:
                skipped += 1
                continue
            line_units[i] = u
            line_spans[i] = spans
        if not line_units:
            info['reason'] = '没有可对齐的歌词行'
            info['skipped'] = skipped
            return {'lyric': lyric, 'info': info}
        info['lines'] = len(line_units)
        info['skipped'] = skipped

        def prog(stage, frac):
            if progress is not None:
                try:
                    progress(stage, frac)
                except Exception:
                    pass

        stereo = decode_audio(audio_path, max_sec)
        if len(stereo) < SR:
            info['reason'] = '音频过短'
            return {'lyric': lyric, 'info': info}
        demucs, hfa = _ENGINE.sessions()
        prog('separate', 0.0)
        vocals = separate_vocals(stereo, demucs,
                                 progress=lambda f: prog('separate', f),
                                 cancel_event=cancel_event)
        stems = None
        if stems_dir:
            try:
                stems = save_stems(stereo, vocals, stems_dir)
                info['stems'] = stems
            except Exception as exc:
                info['stems_error'] = '%s: %s' % (type(exc).__name__, str(exc)[:120])
        # 人声能量闸门：整曲几乎没有人声（纯音乐 / 伴奏）时打轴只会乱排，直接放弃
        try:
            import numpy as _np
            _n = len(vocals) // SR
            if _n >= 5:
                _sec = _np.sqrt(_np.mean(vocals[:_n * SR].reshape(_n, SR) ** 2, axis=1))
                _thr = max(0.004, 0.10 * float(_np.percentile(_sec, 95)))
                if float(_np.mean(_sec > _thr)) < 0.08:
                    info['reason'] = '未检测到人声（疑似纯音乐 / 伴奏），未改动歌词'
                    info['elapsed'] = round(time.time() - t0, 1)
                    return {'lyric': lyric, 'info': info, 'stems': stems}
        except Exception:
            pass
        prog('asr', 0.0)
        lp, edge, rms = hfa_frames(vocals, hfa, cancel_event=cancel_event)
        prog('align', 0.0)
        # 已有时间轴（至少 80% 行有戳）：先「锚定窗口」细化，避免被长元音段/尾奏吸走；
        # 若锚定后大量行贴边（说明原时间轴本身就错位），退回全曲自由对齐。
        anchored = 0
        dur = len(stereo) / float(SR)
        with_ts = sum(1 for i in line_units if entries[i]['ts'] is not None)
        windows = None
        if with_ts >= 0.8 * len(line_units):
            windows = {}
            all_ts = [(entries[i]['ts'], i) for i in line_units
                      if entries[i]['ts'] is not None]
            all_ts.sort()
            nxt = {}
            for k, (ts, i) in enumerate(all_ts):
                nxt[i] = all_ts[k + 1][0] if k + 1 < len(all_ts) else ts + 40.0
            for i in line_units:
                _ts = entries[i]['ts']
                if _ts is None:          # 这行本身没时间戳：不设窗口，让 DP 自由找位置
                    continue
                windows[i] = (max(0.0, _ts - 3.0), min(dur, nxt.get(i, _ts + 40.0) + 2.5))
            anchored = 1
        res, word_raw = align_starts(lp, rms, line_units, lex, windows=windows, line_spans=line_spans)
        if anchored and res:
            hit_edge = sum(1 for i, t in res.items()
                           if entries[i]['ts'] is not None and abs(t - entries[i]['ts']) > 2.6)
            if hit_edge > max(2, int(0.25 * len(res))):
                res, word_raw = align_starts(lp, rms, line_units, lex, line_spans=line_spans)
                anchored = 0
        info['mode'] = 'anchored' if anchored else 'free'
        if not res:
            info['reason'] = '对齐失败（无可定位行）'
            info['stems'] = stems
            return {'lyric': lyric, 'info': info, 'stems': stems}
        dur = len(stereo) / float(SR)
        times = {}
        for i, st in res.items():
            times[i] = max(0.0, min(dur, st - max(0.0, lead)))
        shifts = []
        for i, t in times.items():
            if entries[i]['ts'] is not None:
                shifts.append(t - entries[i]['ts'])
        if shifts:
            shifts.sort()
            info['shift_median'] = round(shifts[len(shifts) // 2], 2)
            info['shift_max'] = round(max(abs(x) for x in shifts), 2)
        new_lyric = rebuild_lyric(entries, times)
        # 逐字时间：跟随行首同样的 lead 提前量，并保证不超出所在行 / 音频；首字时间与行首对齐
        words_out = {}
        for li, wl in (word_raw or {}).items():
            if li not in times:
                continue
            line_t = max(0.0, min(dur, times[li]))
            text = entries[li]['text'] if 0 <= li < len(entries) else ''
            ws = []
            for k, w in enumerate(wl):
                txt = text[w['s']:w['e']]
                if not txt:
                    continue
                st_t = max(line_t, max(0.0, w['start'] - max(0.0, lead)))
                if k == 0:
                    st_t = line_t
                en_t = max(st_t, min(dur, max(0.0, w['end'] - max(0.0, lead))))
                ws.append({'text': txt, 'start': round(st_t, 3), 'end': round(en_t, 3)})
            if ws:
                words_out[li] = ws
        info['wordLines'] = len(words_out)
        info['aligned'] = len(times)
        info['ok'] = True
        info['elapsed'] = round(time.time() - t0, 1)
        return {'lyric': new_lyric, 'info': info, 'words': words_out, 'stems': stems}
    except InterruptedError:
        info['reason'] = '已取消'
    except Exception as exc:  # pragma: no cover
        info['reason'] = '%s: %s' % (type(exc).__name__, str(exc)[:120])
    info['elapsed'] = round(time.time() - t0, 1)
    return {'lyric': lyric, 'info': info}