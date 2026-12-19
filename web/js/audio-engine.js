// Client-side Web Audio API engine: Retina waveform extraction, Canvas renderer, and lossless WAV merger

let sharedAudioCtx = null;

function getAudioCtx() {
  if (!sharedAudioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

/**
 * Decodes an MP3/WAV ArrayBuffer into normalized peak bars and exact duration.
 * @param {ArrayBuffer} arrayBuffer
 * @param {number} bars
 */
export async function analyzeAudio(arrayBuffer, bars = 68) {
  const ctx = getAudioCtx();
  // Slice copy because decodeAudioData detaches the passed buffer in some engines
  const copy = arrayBuffer.slice(0);
  const decoded = await ctx.decodeAudioData(copy);
  const channel = decoded.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / bars));
  const peaks = new Array(bars);
  let maxPeak = 0.001;

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let sumSq = 0;
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(channel[j]);
      if (a > peak) peak = a;
      sumSq += a * a;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    // Blend RMS + Peak for punchy studio visual rhythm
    const val = rms * 0.65 + peak * 0.35;
    peaks[i] = val;
    if (val > maxPeak) maxPeak = val;
  }

  for (let i = 0; i < bars; i++) {
    peaks[i] = Math.max(0.08, Math.min(1, peaks[i] / maxPeak));
  }

  return {
    peaks,
    duration: decoded.duration,
    sampleRate: decoded.sampleRate,
  };
}

/**
 * Draws crisp HiDPI acoustic oscilloscope bars on a Canvas element.
 */
export function drawWaveform(canvas, peaks, progress = 0, theme = 'dark') {
  if (!canvas || !peaks || !peaks.length) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(120, Math.round(rect.width || 280));
  const h = Math.max(28, Math.round(rect.height || 36));

  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const count = peaks.length;
  const gap = 2;
  const barW = Math.max(2, (w - gap * (count - 1)) / count);
  const midY = h / 2;
  const maxBarH = h - 6;

  // Center acoustic zero-axis hairline
  ctx.fillStyle = theme === 'light' ? 'rgba(15, 23, 42, 0.10)' : 'rgba(56, 189, 248, 0.16)';
  ctx.fillRect(0, Math.round(midY) - 0.5, w, 1);

  const activeStart = theme === 'light' ? '#0284c7' : '#22d3ee';
  const activeMid = theme === 'light' ? '#2563eb' : '#38bdf8';
  const activeEnd = theme === 'light' ? '#4f46e5' : '#818cf8';
  const idleColor = theme === 'light' ? 'rgba(100, 116, 139, 0.28)' : 'rgba(56, 189, 248, 0.34)';

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, activeStart);
  grad.addColorStop(0.55, activeMid);
  grad.addColorStop(1, activeEnd);

  for (let i = 0; i < count; i++) {
    const x = i * (barW + gap);
    const barH = Math.max(4, peaks[i] * maxBarH);
    const y = midY - barH / 2;
    const ratio = (i + 0.5) / count;
    ctx.fillStyle = ratio <= progress ? grad : idleColor;

    const r = Math.min(barW / 2, barH / 2, 1.8);
    ctx.beginPath();
    ctx.roundRect(x, y, barW, barH, r);
    ctx.fill();
  }

  // Crisp vertical playhead cursor when actively playing or scrubbed
  if (progress > 0 && progress < 1) {
    const px = Math.max(1, Math.min(w - 1, progress * w));
    ctx.fillStyle = theme === 'light' ? '#0284c7' : '#67e8f9';
    ctx.fillRect(px - 0.75, 2, 1.5, h - 4);
  }

  ctx.restore();
}

/**
 * Decodes and merges an ordered list of audio ArrayBuffers into a single 16-bit PCM WAV Blob.
 * Inserts a configurable silence gap (default 280ms) between clips.
 */
export async function mergeAudioToWav(arrayBuffers, gapMs = 280) {
  if (!arrayBuffers.length) throw new Error('没有可合并的音频片段');
  const ctx = getAudioCtx();
  const decodedList = [];
  for (const ab of arrayBuffers) {
    decodedList.push(await ctx.decodeAudioData(ab.slice(0)));
  }

  const targetRate = decodedList[0].sampleRate;
  const numChannels = Math.min(2, Math.max(...decodedList.map((b) => b.numberOfChannels)));
  const gapSamples = Math.round((targetRate * gapMs) / 1000);

  let totalSamples = 0;
  for (let i = 0; i < decodedList.length; i++) {
    const buf = decodedList[i];
    const scaledLen = Math.round((buf.length * targetRate) / buf.sampleRate);
    totalSamples += scaledLen;
    if (i < decodedList.length - 1) totalSamples += gapSamples;
  }

  const offline = new OfflineAudioContext(numChannels, Math.max(1, totalSamples), targetRate);
  let cursorSec = 0;
  for (let i = 0; i < decodedList.length; i++) {
    const src = offline.createBufferSource();
    src.buffer = decodedList[i];
    src.connect(offline.destination);
    src.start(cursorSec);
    cursorSec += decodedList[i].duration + gapMs / 1000;
  }

  const rendered = await offline.startRendering();
  const wavBytes = encodePcmWav(rendered);
  return {
    blob: new Blob([wavBytes], { type: 'audio/wav' }),
    bytes: wavBytes,
    duration: rendered.duration,
  };
}

function encodePcmWav(audioBuffer) {
  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let c = 0; c < numChannels; c++) channels.push(audioBuffer.getChannelData(c));

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      let s = channels[c][i];
      s = Math.max(-1, Math.min(1, s));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
