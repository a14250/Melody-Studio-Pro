# -*- coding: utf-8 -*-
"""Melody Studio Pro × SPW-Lyrics 离线 AI 打轴 CLI。

由 Electron 主进程调用（也可以单独在命令行运行）：
  msp-spw-align.exe --info
  msp-spw-align.exe --audio <音频> --lyric <歌词文本文件> --out <结果JSON> [--lead 0.45] [--title 歌名] [--artist 歌手] [--max-sec N]

输出 JSON：
  { ok, error, info: {ok, reason, lines, aligned, skipped, mode, shift_median, shift_max, elapsed, engine, models},
    lrc, lines: [{ index, start, text }], count, total }
引擎逻辑来自 SPW-Lyrics (https://github.com/GaBoron/SPW-Lyrics, MIT)：
  HTDemucs 人声分离 → HubertFA 音素帧后验 → 音素级 Viterbi 强制对齐。
"""
import os
import sys
import json
import time
import argparse

HERE = os.path.dirname(os.path.abspath(__file__))


def _setup_stdio():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except Exception:
            pass


def _model_status():
    import spw_align as A
    demucs = A._demucs_path()
    hfa = os.path.join(A._hfa_dir(), 'model.onnx')
    vocab = os.path.join(A._hfa_dir(), 'vocab.json')
    syl = os.path.join(os.path.dirname(A.__file__), 'syllables', 'zh-cn.txt')
    ok, why = A.available()
    return {
        'ok': bool(ok), 'reason': '' if ok else why, 'modelsDir': A.models_dir(),
        'demucs': {'path': demucs, 'exists': os.path.exists(demucs), 'size': os.path.getsize(demucs) if os.path.exists(demucs) else 0},
        'hfa': {'path': hfa, 'exists': os.path.exists(hfa), 'size': os.path.getsize(hfa) if os.path.exists(hfa) else 0, 'vocab': os.path.exists(vocab)},
        'syllables': {'path': syl, 'exists': os.path.exists(syl)},
        'frozen': bool(getattr(sys, 'frozen', False)),
    }


def _parse_lines(lrc_text):
    """把重排后的 LRC 按 line 顺序拆成 [{index, start, text}]（index 对应原歌词的行序号）。"""
    import spw_align as A
    out = []
    for e in A.parse_entries(lrc_text):
        if e['kind'] != 'line':
            continue
        out.append({'index': len(out), 'start': e['ts'], 'text': e['text']})
    return out


def main(argv=None):
    _setup_stdio()
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument('--info', action='store_true')
    ap.add_argument('--audio', default='')
    ap.add_argument('--lyric', default='')
    ap.add_argument('--out', default='')
    ap.add_argument('--lead', type=float, default=0.45)
    ap.add_argument('--title', default='')
    ap.add_argument('--artist', default='')
    ap.add_argument('--max-sec', type=float, default=0)
    args = ap.parse_args(argv)

    try:
        import spw_align as A
    except Exception as exc:
        res = {'ok': False, 'error': '加载打轴模块失败：%s: %s' % (type(exc).__name__, exc), 'info': {}}
        if args.out:
            with open(args.out, 'w', encoding='utf-8') as f:
                json.dump(res, f, ensure_ascii=False)
        else:
            print(json.dumps(res, ensure_ascii=False))
        return 1

    if args.info:
        st = _model_status()
        print(json.dumps({'ok': True, 'engine': 'spw-lyrics-hubertfa-htdemucs', 'version': '2.3.0', 'status': st}, ensure_ascii=False))
        return 0 if st['ok'] else 2

    if not args.audio or not args.lyric:
        print(json.dumps({'ok': False, 'error': '缺少 --audio 或 --lyric'}, ensure_ascii=False))
        return 2

    t0 = time.time()
    try:
        with open(args.lyric, 'r', encoding='utf-8-sig') as f:
            lyric = f.read()
    except Exception as exc:
        res = {'ok': False, 'error': '读取歌词失败：%s' % exc, 'info': {}}
        if args.out:
            with open(args.out, 'w', encoding='utf-8') as f:
                json.dump(res, f, ensure_ascii=False)
        return 1

    def progress(stage, frac):
        try:
            sys.stderr.write('SPW_PROGRESS %s %.4f\n' % (stage, float(frac)))
            sys.stderr.flush()
        except Exception:
            pass

    try:
        r = A.align_lyric(lyric, args.audio, lead=args.lead, progress=progress,
                          max_sec=(args.max_sec if args.max_sec and args.max_sec > 0 else None),
                          title=args.title or '', artist=args.artist or '')
        info = dict(r.get('info') or {})
        info['engine'] = 'spw-lyrics-hubertfa-htdemucs'
        info['modelDir'] = A.models_dir()
        info['totalElapsed'] = round(time.time() - t0, 2)
        new_lrc = r.get('lyric') or lyric
        aligned = _parse_lines(new_lrc)
        ok = bool(info.get('ok'))
        res = {
            'ok': ok, 'error': '' if ok else (info.get('reason') or '对齐失败'),
            'info': info, 'lrc': new_lrc, 'lines': aligned,
            'count': len(aligned), 'total': len(_parse_lines(lyric)),
        }
    except Exception as exc:
        info = {'ok': False, 'reason': '%s: %s' % (type(exc).__name__, exc), 'engine': 'spw-lyrics-hubertfa-htdemucs',
                'totalElapsed': round(time.time() - t0, 2)}
        res = {'ok': False, 'error': info['reason'], 'info': info, 'lrc': lyric, 'lines': [], 'count': 0, 'total': 0}

    if args.out:
        try:
            with open(args.out, 'w', encoding='utf-8') as f:
                json.dump(res, f, ensure_ascii=False)
        except Exception as exc:
            print(json.dumps({'ok': False, 'error': '写入结果失败：%s' % exc}, ensure_ascii=False))
            return 1
    else:
        print(json.dumps(res, ensure_ascii=False))
    return 0 if res.get('ok') else 3


if __name__ == '__main__':
    sys.exit(main())
