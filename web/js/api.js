// Fish Audio s3-pro-free TTS Client (Direct Browser CORS + Desktop IPC + Local Server Bridge)

import { isDesktopApp, getBrowserApiKey } from './storage.js';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Synthesizes a single segment via Fish Audio s3-pro-free.
 * Returns { ok, buffer: ArrayBuffer, mimeType, bytes, elapsedMs, savedPath? } or { ok: false, error, status }.
 */
export async function synthesizeSegment(params, runtimeMode, attempt = 1) {
  const {
    text,
    voiceId,
    format = 'mp3',
    mp3Bitrate = 192,
    speed = 1.0,
    temperature = 0.7,
    topP = 0.7,
    projectName = 'fishdub_project',
    filename = '001.mp3',
  } = params;

  const t0 = performance.now();
  const payload = {
    text,
    reference_id: voiceId,
    format: format === 'wav' ? 'wav' : 'mp3',
    normalize: true,
    temperature: Number.isFinite(temperature) ? temperature : 0.7,
    top_p: Number.isFinite(topP) ? topP : 0.7,
    prosody: {
      speed: Number.isFinite(speed) ? speed : 1.0,
      volume: 0,
    },
  };
  if (payload.format === 'mp3') {
    payload.mp3_bitrate = [64, 128, 192].includes(Number(mp3Bitrate)) ? Number(mp3Bitrate) : 192;
  }

  // 1. Electron Desktop IPC (reads local .env / user config & saves directly to disk output folder)
  if (runtimeMode === 'desktop' && isDesktopApp()) {
    const res = await window.fishDubDesktop.synthesize({
      payload,
      browserApiKey: getBrowserApiKey(),
      projectName,
      filename,
    });
    if (!res.ok) return res;
    const uint8 = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
    return {
      ok: true,
      buffer: uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength),
      mimeType: payload.format === 'wav' ? 'audio/wav' : 'audio/mpeg',
      bytes: uint8.byteLength,
      elapsedMs: Math.round(res.elapsedMs || (performance.now() - t0)),
      savedPath: res.savedPath || '',
    };
  }

  // 2. Local Node Server Bridge (if running `npm run web` and user has local .env key)
  const browserKey = getBrowserApiKey();
  if (runtimeMode === 'local-web' && !browserKey) {
    const res = await fetch('/__local/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload, projectName, filename }),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        msg = j.error || msg;
      } catch {}
      return { ok: false, status: res.status, error: msg };
    }
    const buf = await res.arrayBuffer();
    return {
      ok: true,
      buffer: buf,
      mimeType: res.headers.get('content-type') || (payload.format === 'wav' ? 'audio/wav' : 'audio/mpeg'),
      bytes: buf.byteLength,
      elapsedMs: Math.round(performance.now() - t0),
      savedPath: decodeURIComponent(res.headers.get('x-saved-path') || ''),
    };
  }

  // 3. Pure Browser Direct Call to https://api.fish.audio/v1/tts (works on GitHub Pages via CORS *)
  if (!browserKey) {
    return {
      ok: false,
      status: 401,
      error: '请先点击右上角「配置 Key」填入你的 Fish Audio API Key（仅保存在本地浏览器，不经过任何第三方服务器）。',
    };
  }

  try {
    const res = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${browserKey}`,
        'Content-Type': 'application/json',
        model: 's3-pro-free',
      },
      body: JSON.stringify(payload),
    });

    if ((res.status === 429 || res.status >= 500) && attempt <= 4) {
      await sleep(Math.min(8000, 1000 * Math.pow(1.8, attempt)));
      return synthesizeSegment(params, runtimeMode, attempt + 1);
    }

    if (!res.ok) {
      const errText = await res.text();
      return {
        ok: false,
        status: res.status,
        error: errText.slice(0, 260) || `HTTP ${res.status}`,
      };
    }

    const buf = await res.arrayBuffer();
    const mimeType = res.headers.get('content-type') || (payload.format === 'wav' ? 'audio/wav' : 'audio/mpeg');

    // If local-web is active with a browser key, mirror file to disk best-effort
    if (runtimeMode === 'local-web') {
      fetch('/__local/save-file', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Project-Name': encodeURIComponent(projectName),
          'X-File-Name': encodeURIComponent(filename),
        },
        body: buf,
      }).catch(() => {});
    }

    return {
      ok: true,
      buffer: buf,
      mimeType,
      bytes: buf.byteLength,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    if (attempt <= 3) {
      await sleep(1200 * attempt);
      return synthesizeSegment(params, runtimeMode, attempt + 1);
    }
    return { ok: false, status: 0, error: String(err.message || err) };
  }
}
