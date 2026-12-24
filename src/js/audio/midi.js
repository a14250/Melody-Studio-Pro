/* ============================================================================
 * Melody Studio Pro — MIDI 文件解析 + 轻量合成器（钢琴卷帘试听 / 导出混缩共用）
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});

  const INSTRUMENTS = {
    piano:    { label: '大钢琴',   wave: 'triangle', attack: 0.010, decay: 0.22, sustain: 0.42, release: 0.14 },
    epiano:   { label: '电钢琴',   wave: 'sine',     attack: 0.006, decay: 0.30, sustain: 0.55, release: 0.18 },
    sine:     { label: '正弦',     wave: 'sine',     attack: 0.020, decay: 0.10, sustain: 0.72, release: 0.10 },
    triangle: { label: '三角波',   wave: 'triangle', attack: 0.015, decay: 0.10, sustain: 0.68, release: 0.10 },
    square:   { label: '方波',     wave: 'square',   attack: 0.008, decay: 0.08, sustain: 0.52, release: 0.08 },
    sawtooth: { label: '锯齿波',   wave: 'sawtooth', attack: 0.008, decay: 0.12, sustain: 0.50, release: 0.10 },
    bass:     { label: '合成贝斯', wave: 'sawtooth', attack: 0.004, decay: 0.16, sustain: 0.58, release: 0.06 },
    pad:      { label: '铺底 Pad', wave: 'sine',     attack: 0.22,  decay: 0.30, sustain: 0.82, release: 0.40 },
    organ:    { label: '风琴',     wave: 'square',   attack: 0.012, decay: 0.02, sustain: 0.9,  release: 0.06 },
    flute:    { label: '长笛',     wave: 'sine',     attack: 0.06,  decay: 0.10, sustain: 0.82, release: 0.12 }
  };

  function readVarInt(view, state) {
    let val = 0;
    for (let i = 0; i < 4; i++) {
      const b = view.getUint8(state.p);
      state.p += 1;
      val = (val << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return val;
  }

  /** 解析标准 MIDI 文件（SMF format 0/1），返回 { bpm, timeSignature, notes:[{pitch,time,dur,velocity}], duration } */
  function parse(input) {
    const view = input instanceof ArrayBuffer
      ? new DataView(input)
      : new DataView(input.buffer, input.byteOffset || 0, input.byteLength || input.length);
    let p = 0;
    const str = (off, len) => {
      let s = '';
      for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(off + i));
      return s;
    };

    if (view.byteLength < 14 || str(0, 4) !== 'MThd') throw new Error('不是有效的 MIDI 文件');
    const headerLen = view.getUint32(4, false);
    const format = view.getUint16(8, false);
    const trackCount = view.getUint16(10, false);
    const division = view.getUint16(12, false);
    p = 8 + headerLen;

    const tempoMap = [{ tick: 0, us: 500000 }];
    const rawNotes = [];
    let timeSig = '4/4';

    for (let t = 0; t < trackCount && p + 8 <= view.byteLength; t++) {
      if (str(p, 4) !== 'MTrk') break;
      const len = view.getUint32(p + 4, false);
      const end = Math.min(view.byteLength, p + 8 + len);
      p += 8;
      const state = { p };
      let tick = 0;
      let runningStatus = 0;
      const open = new Map();

      while (state.p < end) {
        tick += readVarInt(view, state);
        if (state.p >= end) break;
        let status = view.getUint8(state.p);
        if (status >= 0x80) { state.p += 1; if (status < 0xf0) runningStatus = status; }
        else status = runningStatus;

        if (status === 0xff) {
          const type = view.getUint8(state.p); state.p += 1;
          const mlen = readVarInt(view, state);
          const mp = state.p;
          if (type === 0x2f) { state.p = mp + mlen; break; }
          if (type === 0x51 && mlen >= 3) {
            const us = (view.getUint8(mp) << 16) | (view.getUint8(mp + 1) << 8) | view.getUint8(mp + 2);
            if (!tempoMap.some((e) => e.tick === tick)) tempoMap.push({ tick, us });
            tempoMap.sort((a, b) => a.tick - b.tick);
          } else if (type === 0x58 && mlen >= 2) {
            const num = view.getUint8(mp);
            const den = 2 ** view.getUint8(mp + 1);
            timeSig = `${num}/${den}`;
          }
          state.p = mp + mlen;
          continue;
        }
        if (status === 0xf0 || status === 0xf7) {
          const slen = readVarInt(view, state);
          state.p += slen;
          continue;
        }

        const type = status & 0xf0;
        const channel = status & 0x0f;

        if (type === 0x90 || type === 0x80) {
          const pitch = view.getUint8(state.p);
          const vel = view.getUint8(state.p + 1);
          state.p += 2;
          const key = channel + ':' + pitch;
          if (type === 0x90 && vel > 0) {
            if (open.has(key)) {
              const prev = open.get(key);
              rawNotes.push({ pitch, tick: prev.tick, durTicks: Math.max(1, tick - prev.tick), vel: prev.vel });
            }
            open.set(key, { tick, vel, pitch });
          } else {
            const n = open.get(key);
            if (n) {
              rawNotes.push({ pitch, tick: n.tick, durTicks: Math.max(1, tick - n.tick), vel: n.vel });
              open.delete(key);
            }
          }
        } else if (type === 0xc0 || type === 0xd0) {
          state.p += 1;
        } else if (type === 0xe0) {
          state.p += 2;
        } else if (type === 0xb0) {
          state.p += 2;
        } else {
          state.p += 1;
        }
      }
      for (const [, n] of open) {
        rawNotes.push({ pitch: n.pitch, tick: n.tick, durTicks: Math.max(1, tick - n.tick), vel: n.vel });
      }
      p = end;
    }

    const divisionsPerQuarter = division & 0x8000 ? 1 : division;
    const segments = tempoMap.map((e, i) => ({ tick: e.tick, time: 0, us: e.us }));
    for (let i = 1; i < segments.length; i++) {
      const prev = segments[i - 1];
      const dt = (segments[i].tick - prev.tick) / divisionsPerQuarter * (prev.us / 1e6);
      segments[i].time = prev.time + dt;
    }
    const tickToSec = (tick) => {
      let seg = segments[0];
      for (const s of segments) { if (s.tick <= tick) seg = s; else break; }
      return seg.time + (tick - seg.tick) / divisionsPerQuarter * (seg.us / 1e6);
    };

    const notes = rawNotes.map((n) => ({
      pitch: n.pitch,
      time: tickToSec(n.tick),
      dur: Math.max(0.01, tickToSec(n.tick + n.durTicks) - tickToSec(n.tick)),
      velocity: Math.max(1, Math.min(127, n.vel))
    })).sort((a, b) => a.time - b.time || a.pitch - b.pitch);

    const duration = notes.reduce((m, n) => Math.max(m, n.time + n.dur), 0);
    const bpm = Math.round(60 / (segments[0].us / 1e6));
    return { ok: true, format, bpm, timeSignature: timeSig, notes, duration: duration || 4 };
  }

  function freqOf(pitch) {
    return 440 * Math.pow(2, (pitch - 69) / 12);
  }

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function noteName(pitch) {
    return NOTE_NAMES[((pitch % 12) + 12) % 12] + (Math.floor(pitch / 12) - 1);
  }

  /** 在指定 AudioContext 上安排一个音符，返回 { osc, osc2?, gain } */
  function scheduleNote(ctx, dest, note, when, gainScale = 1, instrument = 'piano') {
    const cfg = INSTRUMENTS[instrument] || INSTRUMENTS.piano;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = cfg.wave;
    osc.frequency.value = freqOf(note.pitch);

    const vel = Math.max(0.06, Math.min(1, note.velocity / 127)) * gainScale * 0.62;
    const dur = Math.max(0.03, note.dur);
    const attack = Math.min(cfg.attack, dur * 0.4);
    const decay = Math.min(cfg.decay, Math.max(0.02, dur * 0.3));
    const release = Math.min(cfg.release, Math.max(0.05, dur * 0.4));

    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(vel, when + attack);
    gain.gain.linearRampToValueAtTime(vel * cfg.sustain, when + attack + decay);
    const endTime = when + dur;
    gain.gain.setValueAtTime(vel * cfg.sustain, Math.max(when + attack + decay, endTime - 0.001));
    gain.gain.linearRampToValueAtTime(0, endTime + release);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(when);
    osc.stop(endTime + release + 0.02);

    // 电钢琴/贝斯叠加一个低八度或五度泛音，让音色稍微厚实
    let osc2 = null;
    if (instrument === 'epiano' || instrument === 'bass' || instrument === 'pad') {
      osc2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.value = freqOf(note.pitch) * (instrument === 'bass' ? 0.5 : 2);
      g2.gain.value = instrument === 'bass' ? 0.4 : 0.16;
      osc2.connect(g2); g2.connect(gain);
      osc2.start(when); osc2.stop(endTime + release + 0.02);
    }
    return { osc, osc2, gain };
  }

  MS.midi = { parse, scheduleNote, freqOf, noteName, INSTRUMENTS, NOTE_NAMES };
})();