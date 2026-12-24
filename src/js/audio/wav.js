/* WAV 编码 / 重采样（导出与语音识别预处理） */
(function () {
  const MS = (window.MS = window.MS || {});

  function resample(channel, fromRate, toRate) {
    if (fromRate === toRate) return channel;
    const ratio = toRate / fromRate;
    const newLen = Math.max(1, Math.round(channel.length * ratio));
    const out = new Float32Array(newLen);
    for (let i = 0; i < newLen; i++) {
      const srcPos = i / ratio;
      const i0 = Math.floor(srcPos);
      const i1 = Math.min(channel.length - 1, i0 + 1);
      const frac = srcPos - i0;
      out[i] = channel[i0] * (1 - frac) + channel[i1] * frac;
    }
    return out;
  }

  function encodeChannels(channels, sampleRate) {
    const numCh = channels.length;
    const frames = channels[0].length;
    const bytesPerSample = 2;
    const blockAlign = numCh * bytesPerSample;
    const dataSize = frames * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numCh, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        let s = channels[c][i];
        s = Math.max(-1, Math.min(1, s));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
    return new Uint8Array(buffer);
  }

  function encode(audioBuffer, { sampleRate, mono = false } = {}) {
    const rate = sampleRate || audioBuffer.sampleRate;
    let chans = [];
    if (mono) {
      const src = audioBuffer.numberOfChannels > 1
        ? mixDown(audioBuffer)
        : audioBuffer.getChannelData(0);
      chans = [resample(src, audioBuffer.sampleRate, rate)];
    } else {
      for (let c = 0; c < Math.min(2, audioBuffer.numberOfChannels); c++) {
        chans.push(resample(audioBuffer.getChannelData(c), audioBuffer.sampleRate, rate));
      }
      if (chans.length === 1) chans.push(chans[0]);
    }
    return encodeChannels(chans, rate);
  }

  function mixDown(audioBuffer) {
    const len = audioBuffer.length;
    const out = new Float32Array(len);
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      const data = audioBuffer.getChannelData(c);
      for (let i = 0; i < len; i++) out[i] += data[i] / audioBuffer.numberOfChannels;
    }
    return out;
  }

  // 语音识别专用：16kHz 单声道 16bit
  function toAsrWav(audioBuffer) {
    return encode(audioBuffer, { sampleRate: 16000, mono: true });
  }

  MS.wav = { encode, encodeChannels, resample, mixDown, toAsrWav };
})();
