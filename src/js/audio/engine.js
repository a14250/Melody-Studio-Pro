/* ============================================================================
 * Melody Studio Pro — WebAudio 引擎
 * 多轨播放 / 循环 / 节拍器 / 麦克风录音 / 离线混缩 / 峰值 / 频谱（FFT）/ 素材预览 / 电平表
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;

  const A = {
    ctx: null,
    master: null,
    analyser: null,
    analyserL: null,
    analyserR: null,
    freqArray: null,
    timeL: null,
    timeR: null,
    buffers: new Map(),          // assetId → AudioBuffer
    reversedBuffers: new Map(),
    playing: false,
    anchor: { ctxTime: 0, songTime: 0 },
    nodes: [],
    trackNodes: new Map(),       // trackId → [gainNode, panNode]
    raf: 0,
    metronome: false,
    metroCursor: 0,
    masterVolume: 0.85,
    onTick: null,
    _previewSource: null,
    _previewId: 0,
    recording: null,
    loopCtx: null,

    init() {
      if (this.ctx) return this.ctx;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.masterVolume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.82;
      this.freqArray = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeL = new Float32Array(1024);
      this.timeR = new Float32Array(1024);
      const splitter = this.ctx.createChannelSplitter(2);
      this.analyserL = this.ctx.createAnalyser(); this.analyserL.fftSize = 1024;
      this.analyserR = this.ctx.createAnalyser(); this.analyserR.fftSize = 1024;
      this.master.connect(this.analyser);
      this.master.connect(splitter);
      splitter.connect(this.analyserL, 0);
      splitter.connect(this.analyserR, 1);
      this.master.connect(this.ctx.destination);
      return this.ctx;
    },

    async resume() {
      this.init();
      if (this.ctx.state === 'suspended') { try { await this.ctx.resume(); } catch {} }
    },

    /* ------------------------- 素材解码 ------------------------- */
    decode(input) {
      this.init();
      let ab;
      if (input instanceof ArrayBuffer) ab = input.slice(0);
      else if (input && input.buffer instanceof ArrayBuffer) {
        const off = input.byteOffset || 0;
        ab = input.buffer.slice(off, off + (input.byteLength || input.length));
      } else ab = input;
      return new Promise((resolve, reject) => {
        let settled = false;
        const ok = (b) => { if (!settled) { settled = true; resolve(b); } };
        const bad = (e) => { if (!settled) { settled = true; reject(new Error('音频解码失败：' + (e && e.message ? e.message : '格式不支持'))); } };
        try {
          const p = this.ctx.decodeAudioData(ab, ok, bad);
          if (p && p.then) p.then(ok).catch(bad);
        } catch (e) { bad(e); }
      });
    },

    async loadAsset(asset) {
      if (this.buffers.has(asset.id)) return this.buffers.get(asset.id);
      let data = asset.data;
      if (!data && asset.path) data = await window.api.readFile(asset.path);
      if (!data) throw new Error(`素材缺失：${asset.name}`);
      const buf = await this.decode(data);
      asset.data = data;
      this.buffers.set(asset.id, buf);
      return buf;
    },

    getBuffer(assetId, reverse) {
      if (reverse) {
        if (this.reversedBuffers.has(assetId)) return this.reversedBuffers.get(assetId);
        const src = this.buffers.get(assetId);
        if (!src) return null;
        const out = this.ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
        for (let c = 0; c < src.numberOfChannels; c++) {
          const d = src.getChannelData(c);
          const o = out.getChannelData(c);
          for (let i = 0, n = d.length; i < n; i++) o[i] = d[n - 1 - i];
        }
        this.reversedBuffers.set(assetId, out);
        return out;
      }
      return this.buffers.get(assetId) || null;
    },

    /* ------------------------- 播放控制 ------------------------- */
    play(from) {
      this.init();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this.stopNodes();
      const project = MS.state.project;
      if (!project) return;
      from = Math.max(0, from == null ? MS.state.view.playhead : from);
      const base = this.ctx.currentTime + 0.05;
      this.anchor = { ctxTime: base, songTime: from };
      const beat = 60 / (project.bpm || 120);
      this.metroCursor = Math.ceil(from / beat - 1e-6) * beat;
      const res = this.schedule(this.ctx, this.master, project, from, Infinity, { baseTime: base });
      this.nodes = res.nodes;
      this.playing = true;
      MS.state.playing = true;
      this.metronome = !!MS.state.settings.metronome;

      cancelAnimationFrame(this.raf);
      const tick = () => {
        if (!this.playing) return;
        const t = this.time();
        const proj = MS.state.project;
        if (!proj) return;
        const loop = proj.loop;
        if (loop && loop.enabled && loop.end > loop.start + 0.05 && t >= loop.end) {
          this.play(loop.start);
          return;
        }
        if (t >= this.projectDuration()) {
          this.pause();
          MS.bus.emit('playback:end');
          return;
        }
        this.metronomeTick(t);
        if (this.onTick) this.onTick(t);
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
      MS.bus.emit('playback:start', from);
    },

    pause() {
      if (!this.playing) return;
      const t = this.time();
      this.playing = false;
      MS.state.playing = false;
      MS.state.view.playhead = t;
      cancelAnimationFrame(this.raf);
      this.stopNodes();
      if (this.onTick) this.onTick(t);
      MS.bus.emit('playback:pause', t);
    },

    toggle(from) {
      if (this.playing) this.pause();
      else this.play(from == null ? MS.state.view.playhead : from);
    },

    stop() {
      const was = this.playing;
      this.playing = false;
      MS.state.playing = false;
      cancelAnimationFrame(this.raf);
      this.stopNodes();
      MS.state.view.playhead = 0;
      if (this.onTick) this.onTick(0);
      MS.bus.emit('playback:stop', was);
    },

    seek(t) {
      t = Math.max(0, t);
      MS.state.view.playhead = t;
      if (this.playing) this.play(t);
      else if (this.onTick) this.onTick(t);
      MS.bus.emit('playhead', t);
    },

    time() {
      if (!this.playing) return MS.state.view.playhead || 0;
      return Math.max(0, this.anchor.songTime + (this.ctx.currentTime - this.anchor.ctxTime));
    },

    /** 工程实际内容结束时间 */
    contentEnd() {
      const p = MS.state.project;
      if (!p) return 0.5;
      let end = 0;
      for (const c of p.clips) end = Math.max(end, c.start + c.duration);
      for (const c of p.midiClips) end = Math.max(end, c.start + c.duration);
      for (const l of p.lyrics) if (l.end != null) end = Math.max(end, l.end, l.start || 0);
      for (const m of p.markers) end = Math.max(end, m.time);
      return Math.max(0.5, end);
    },

    /** 时间轴显示长度：至少 30 秒，在内容后留白 */
    projectDuration() {
      return Math.min(3600 * 3, Math.max(30, this.contentEnd() + 4));
    },

    stopNodes() {
      for (const n of this.nodes) {
        try { n.stop && n.stop(0); } catch {}
        try { n.disconnect && n.disconnect(); } catch {}
      }
      this.nodes = [];
      for (const [, set] of this.trackNodes) for (const n of set) { try { n.disconnect(); } catch {} }
      this.trackNodes.clear();
    },

    /** 演奏中的单音（钢琴卷帘试听）：30ms 后自动停止 */
    playNote(pitch, velocity = 100, dur = 0.35, instrument = 'piano') {
      this.init();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const n = MS.midi.scheduleNote(this.ctx, this.master, { pitch, velocity, dur }, this.ctx.currentTime + 0.005, 1, instrument);
      return n;
    },

    /* ------------------------- 音轨图构建 ------------------------- */
    schedule(ctx, destination, project, from, to, opts = {}) {
      const baseTime = opts.baseTime != null ? opts.baseTime : 0;
      const nodes = [];
      const only = opts.onlyTrackIds || null;
      const groups = project.groups || [];
      const anySolo = project.tracks.some((t) => t.solo);
      const offset = from;
      const filterFn = opts.trackFilter || null;

      const activeTracks = project.tracks.filter((tr) => {
        if (tr.type !== 'audio' && tr.type !== 'midi') return false;
        if (only) return only.includes(tr.id);
        if (filterFn && !filterFn(tr)) return false;
        const group = groups.find((g) => g.id === tr.groupId);
        const groupMute = group && group.muted;
        if (tr.muted || groupMute) return false;
        if (anySolo) return !!tr.solo || !!(group && group.solo);
        return true;
      });

      for (const tr of activeTracks) {
        const group = groups.find((g) => g.id === tr.groupId);
        const gVol = group ? (group.volume == null ? 1 : group.volume) : 1;
        const gainNode = ctx.createGain();
        gainNode.gain.value = Math.max(0, tr.volume == null ? 1 : tr.volume) * gVol;
        const panNode = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        if (panNode) { panNode.pan.value = U.clamp(tr.pan || 0, -1, 1); gainNode.connect(panNode); panNode.connect(destination); }
        else gainNode.connect(destination);
        if (!opts.offline) this.trackNodes.set(tr.id, [gainNode, panNode]);

        if (tr.type === 'audio') {
          for (const clip of project.clips) {
            if (clip.trackId !== tr.id) continue;
            const cStart = clip.start;
            const cEnd = clip.start + clip.duration;
            if (cEnd <= offset || cStart >= to) continue;
            const buffer = this.getBuffer(clip.assetId, clip.reverse);
            if (!buffer) continue;

            const playStart = Math.max(cStart, offset);
            const playEnd = Math.min(cEnd, to);
            const playDur = playEnd - playStart;
            if (playDur <= 0.001) continue;
            const rate = clip.rate || 1;
            const skip = playStart - cStart;
            const srcOffset = clip.inPoint + skip * rate;

            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.playbackRate.value = rate;
            const clipGain = ctx.createGain();
            applyClipAutomation(clipGain.gain, clip, baseTime + (playStart - offset), playDur, skip);
            src.connect(clipGain);
            clipGain.connect(gainNode);
            try { src.start(baseTime + (playStart - offset), Math.max(0, srcOffset), playDur * rate); } catch { continue; }
            nodes.push(src);
          }
        } else {
          for (const clip of project.midiClips) {
            if (clip.trackId !== tr.id) continue;
            const cStart = clip.start;
            const cEnd = clip.start + clip.duration;
            if (cEnd <= offset || cStart >= to) continue;
            for (const note of clip.notes) {
              const abs = cStart + note.time;
              if (abs < offset - 0.01 || abs >= to) continue;
              const dur = Math.min(note.dur, Math.max(0.02, clip.duration - note.time));
              const n = MS.midi.scheduleNote(ctx, gainNode, { ...note, dur }, baseTime + (abs - offset), 1, clip.instrument || tr.instrument || 'piano');
              nodes.push(n.osc);
              if (n.osc2) nodes.push(n.osc2);
            }
          }
        }
      }
      return { nodes };
    },

    /** 实时改音量/声像/静音（播放中即时生效） */
    applyMix() {
      const project = MS.state.project;
      if (!project) return;
      const anySolo = project.tracks.some((t) => t.solo);
      for (const tr of project.tracks) {
        const set = this.trackNodes.get(tr.id);
        if (!set) continue;
        const group = (project.groups || []).find((g) => g.id === tr.groupId);
        const gVol = group ? (group.volume == null ? 1 : group.volume) : 1;
        const silent = tr.muted || (group && group.muted) || (anySolo && !tr.solo && !(group && group.solo));
        set[0].gain.value = silent ? 0 : Math.max(0, tr.volume == null ? 1 : tr.volume) * gVol;
        if (set[1]) set[1].pan.value = U.clamp(tr.pan || 0, -1, 1);
      }
      if (this.master) this.master.gain.value = this.masterVolume;
    },

    setMasterVolume(v) {
      this.masterVolume = U.clamp(v, 0, 1.5);
      if (this.master) this.master.gain.value = this.masterVolume;
    },

    /* ------------------------- 节拍器 ------------------------- */
    metronomeTick(songTime) {
      if (!this.metronome) return;
      const p = MS.state.project;
      if (!p) return;
      const beat = 60 / (p.bpm || 120);
      const now = this.ctx.currentTime;
      const horizon = songTime + 0.5;
      if (this.metroCursor < songTime - 0.2) this.metroCursor = Math.ceil((songTime - 0.001) / beat) * beat;
      while (this.metroCursor < horizon) {
        const ctxTime = this.anchor.ctxTime + (this.metroCursor - this.anchor.songTime);
        if (ctxTime > now + 0.015) {
          const beatIndex = Math.round(this.metroCursor / beat);
          const accent = ((beatIndex % (p.timeSignature.num || 4)) + (p.timeSignature.num || 4)) % (p.timeSignature.num || 4) === 0;
          this.click(ctxTime, accent);
        }
        this.metroCursor += beat;
      }
    },

    startMetronomeAt(songTime) {
      this.stopMetronomeOnly();
      const p = MS.state.project;
      if (!p) return;
      const ctx = this.init();
      const beat = 60 / (p.bpm || 120);
      const anchor = ctx.currentTime + 0.05;
      let next = Math.ceil(songTime / beat - 1e-6) * beat;
      this.metroTimer = setInterval(() => {
        const elapsed = ctx.currentTime - anchor;
        while (next - songTime <= elapsed + 0.4) {
          const when = anchor + (next - songTime);
          if (when >= ctx.currentTime) {
            const idx = Math.round(next / beat);
            this.click(when, idx % (p.timeSignature.num || 4) === 0);
          }
          next += beat;
        }
        if (elapsed > 1800) this.stopMetronomeOnly();
      }, 90);
    },

    stopMetronomeOnly() {
      if (this.metroTimer) { clearInterval(this.metroTimer); this.metroTimer = 0; }
    },

    click(when, accent) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.value = accent ? 1568 : 1046;
      osc.type = 'sine';
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(accent ? 0.34 : 0.2, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
      osc.connect(g); g.connect(this.master);
      osc.start(when); osc.stop(when + 0.07);
    },

    /* ------------------------- 录音（麦克风 → PCM → WAV） ------------------------- */
    async listInputDevices() {
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        return devs.filter((d) => d.kind === 'audioinput');
      } catch { return []; }
    },

    /** 开始录音：返回 { stop(): Promise<{wav: Uint8Array, duration, sampleRate, channels}> } */
    async startRecording(opts = {}) {
      this.init();
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: opts.deviceId ? { exact: opts.deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      const source = this.ctx.createMediaStreamSource(stream);
      const proc = this.ctx.createScriptProcessor(4096, 1, 1);
      const chunks = [];
      let total = 0;
      let peak = 0;
      const sr = this.ctx.sampleRate;
      const monitor = this.ctx.createGain();
      monitor.gain.value = 0; // 不直接监听，避免啸叫
      proc.onaudioprocess = (e) => {
        const ch = e.inputBuffer.getChannelData(0);
        const copy = new Float32Array(ch.length);
        copy.set(ch);
        chunks.push(copy);
        total += copy.length;
        for (let i = 0; i < copy.length; i += 8) { const v = Math.abs(copy[i]); if (v > peak) peak = v; }
        if (opts.onLevel) opts.onLevel(Math.min(1, peak));
      };
      source.connect(proc);
      proc.connect(monitor);
      monitor.connect(this.ctx.destination);

      const rec = {
        stream, source, proc, monitor, chunks, sampleRate: sr, startedAt: performance.now(),
        level: 0,
        async stop() {
          try { proc.disconnect(); source.disconnect(); monitor.disconnect(); } catch {}
          try { stream.getTracks().forEach((t) => t.stop()); } catch {}
          const len = chunks.reduce((a, b) => a + b.length, 0);
          if (!len) throw new Error('没有录到任何声音');
          const out = new Float32Array(len);
          let o = 0;
          for (const c of chunks) { out.set(c, o); o += c.length; }
          const buffer = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
          buffer.copyToChannel(out, 0);
          const wav = MS.wav.encode(buffer);
          return { wav, buffer, duration: len / sr, sampleRate: sr, channels: 1, peak };
        }
      };
      this.recording = rec;
      return rec;
    },

    stopRecording() {
      const rec = this.recording;
      this.recording = null;
      return rec ? rec.stop() : Promise.reject(new Error('当前没有进行录音'));
    },

    /* ------------------------- 素材预览 ------------------------- */
    async preview(asset, seconds = 10, from = 0) {
      await this.resume();
      const buf = await this.loadAsset(asset);
      this.stopPreview();
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = 1;
      src.connect(g); g.connect(this.master);
      const start = U.clamp(from, 0, Math.max(0, buf.duration - 0.05));
      src.start(0, start, Math.min(seconds, buf.duration - start));
      this._previewSource = src;
      const id = ++this._previewId;
      src.onended = () => { if (this._previewId === id) { this._previewSource = null; MS.bus.emit('preview:end', asset.id); } };
      return { duration: buf.duration };
    },

    stopPreview() {
      if (this._previewSource) { try { this._previewSource.stop(); } catch {} this._previewSource = null; this._previewId++; }
    },

    /* ------------------------- 峰值 / 频谱 ------------------------- */
    computePeaks(buffer, bucket = 256) {
      const len = buffer.length;
      const n = Math.ceil(len / bucket);
      const min = new Float32Array(n), max = new Float32Array(n);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < n; i++) {
          let lo = 1, hi = -1;
          const start = i * bucket, end = Math.min(len, start + bucket);
          for (let k = start; k < end; k += 2) { const v = data[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
          if (lo === 1) lo = 0;
          if (hi === -1) hi = 0;
          if (lo < min[i]) min[i] = lo;
          if (hi > max[i]) max[i] = hi;
        }
      }
      return { min, max, bucket, length: len, duration: buffer.duration };
    },

    spectrogram(asset) {
      if (asset.spectrogram) return asset.spectrogram;
      const buffer = this.buffers.get(asset.id);
      if (!buffer) return null;
      const fftSize = 1024;
      const maxCols = 1600;
      const hop = Math.max(fftSize / 2, Math.floor(buffer.length / maxCols));
      const cols = Math.max(1, Math.floor((buffer.length - fftSize) / hop) + 1);
      const bins = fftSize / 2;
      const data = new Uint8Array(cols * bins);
      const chan = buffer.getChannelData(0);
      const re = new Float32Array(fftSize), im = new Float32Array(fftSize), win = new Float32Array(fftSize);
      for (let i = 0; i < fftSize; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1));
      for (let c = 0; c < cols; c++) {
        const off = c * hop;
        for (let i = 0; i < fftSize; i++) {
          const idx = off + i;
          re[i] = (idx < chan.length ? chan[idx] : 0) * win[i];
          im[i] = 0;
        }
        fft(re, im);
        for (let b = 0; b < bins; b++) {
          const mag = Math.sqrt(re[b] * re[b] + im[b] * im[b]) / (fftSize / 2);
          const db = 20 * Math.log10(mag + 1e-7);
          data[c * bins + b] = Math.round(U.clamp((db + 90) / 90, 0, 1) * 255);
        }
      }
      asset.spectrogram = { cols, bins, hop, data, sampleRate: buffer.sampleRate, duration: buffer.duration };
      return asset.spectrogram;
    },

    getFrequencyData() {
      if (!this.analyser) return null;
      this.analyser.getByteFrequencyData(this.freqArray);
      return this.freqArray;
    },

    /** 主输出左右电平（0..1 RMS） */
    getLevels() {
      if (!this.analyserL || !this.playing) return { l: 0, r: 0 };
      this.analyserL.getFloatTimeDomainData(this.timeL);
      this.analyserR.getFloatTimeDomainData(this.timeR);
      let sl = 0, sr = 0;
      for (let i = 0; i < this.timeL.length; i++) { sl += this.timeL[i] * this.timeL[i]; sr += this.timeR[i] * this.timeR[i]; }
      return { l: Math.sqrt(sl / this.timeL.length), r: Math.sqrt(sr / this.timeR.length) };
    },

    /* ------------------------- 离线混缩 ------------------------- */
    async renderOffline({ sampleRate = 44100, from = 0, to, onlyTrackIds = null, trackFilter = null } = {}) {
      const project = MS.state.project;
      const end = to != null ? to : this.contentEnd();
      const dur = Math.max(0.5, end - from);
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const octx = new OAC(2, Math.ceil(dur * sampleRate), sampleRate);
      this.schedule(octx, octx.destination, project, from, end, { baseTime: 0, onlyTrackIds, trackFilter, offline: true });
      return octx.startRendering();
    },

    /* ------------------------- 轻量 DSP：降噪 / 增益 / 反转 / 归一化 ------------------------- */
    denoise(buffer, strength = 0.5) {
      const out = this.ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
      const frame = Math.floor(buffer.sampleRate * 0.01);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const src = buffer.getChannelData(c);
        const dst = out.getChannelData(c);
        const rmsList = [];
        for (let i = 0; i + frame < src.length; i += frame) {
          let sum = 0;
          for (let k = 0; k < frame; k++) sum += src[i + k] * src[i + k];
          rmsList.push(Math.sqrt(sum / frame));
        }
        rmsList.sort((a, b) => a - b);
        const floor = rmsList[Math.floor(rmsList.length * 0.1)] || 0;
        const threshold = floor * (1.4 + strength * 2.2);
        let env = 0;
        for (let i = 0; i < src.length; i++) {
          const a = Math.abs(src[i]);
          env = Math.max(a, env * 0.9995);
          let g = 1;
          if (env < threshold) g = Math.max(0, env / Math.max(1e-6, threshold));
          dst[i] = src[i] * Math.min(1, g);
        }
        for (let i = 1; i < dst.length - 1; i++) dst[i] = (dst[i - 1] + dst[i] * 2 + dst[i + 1]) / 4;
      }
      return out;
    },

    bufferPeak(buffer) {
      let peak = 0;
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < d.length; i += 4) { const v = Math.abs(d[i]); if (v > peak) peak = v; }
      }
      return peak;
    },

    bufferRms(buffer) {
      let sum = 0, n = 0;
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < d.length; i += 8) { sum += d[i] * d[i]; n++; }
      }
      return Math.sqrt(sum / Math.max(1, n));
    }
  };

  /* 片段音量自动化：淡入淡出 + 音量包络（envelope: [{t,v}]，t 为片段内秒数，v 为增益） */
  function applyClipAutomation(param, clip, when, playDur, skip) {
    const dur = clip.duration;
    const fadeIn = Math.min(clip.fadeIn || 0, dur);
    const fadeOut = Math.min(clip.fadeOut || 0, dur);
    const env = (clip.envelope && clip.envelope.length) ? clip.envelope.slice().sort((a, b) => a.t - b.t) : null;

    const baseAt = (t) => {
      if (!env) return 1;
      if (t <= env[0].t) return env[0].v;
      if (t >= env[env.length - 1].t) return env[env.length - 1].v;
      for (let i = 0; i < env.length - 1; i++) {
        if (t >= env[i].t && t <= env[i + 1].t) {
          const k = (t - env[i].t) / Math.max(1e-6, env[i + 1].t - env[i].t);
          return env[i].v + (env[i + 1].v - env[i].v) * k;
        }
      }
      return 1;
    };
    const fadeAt = (t) => {
      let f = 1;
      if (fadeIn > 0 && t < fadeIn) f *= t / fadeIn;
      if (fadeOut > 0 && t > dur - fadeOut) f *= (dur - t) / fadeOut;
      return U.clamp(f, 0, 1);
    };

    const times = [0, fadeIn, dur - fadeOut, dur];
    if (env) for (const p of env) times.push(U.clamp(p.t, 0, dur));
    const uniq = [...new Set(times.map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);

    const gain = Math.max(0, clip.gain == null ? 1 : clip.gain);
    param.cancelScheduledValues(when);
    param.setValueAtTime(Math.max(0, baseAt(skip) * fadeAt(skip) * gain), when);
    for (const t of uniq) {
      const rel = t - skip;
      if (rel < -0.0005) continue;
      if (rel > playDur + 0.001) break;
      const v = Math.max(0, baseAt(t) * fadeAt(t) * gain);
      param.setValueAtTime(v, when + Math.max(0, rel));
    }
  }

  /* 迭代 radix-2 FFT */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wRe = Math.cos(ang), wIm = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let curRe = 1, curIm = 0;
        for (let j = 0; j < len / 2; j++) {
          const uRe = re[i + j], uIm = im[i + j];
          const vRe = re[i + j + len / 2] * curRe - im[i + j + len / 2] * curIm;
          const vIm = re[i + j + len / 2] * curIm + im[i + j + len / 2] * curRe;
          re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
          re[i + j + len / 2] = uRe - vRe; im[i + j + len / 2] = uIm - vIm;
          const nRe = curRe * wRe - curIm * wIm;
          curIm = curRe * wIm + curIm * wRe;
          curRe = nRe;
        }
      }
    }
  }

  MS.audio = A;
})();