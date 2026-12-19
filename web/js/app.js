// FishDub Studio — Main Frontend Controller (Official Website + Pro Dubbing Studio)

import { buildZipBlob } from './zip.js';
import {
  EMOTION_TAGS,
  extractVoiceId,
  sanitizeSlug,
  visibleCharCount,
  smartSplitText,
  splitByLine,
  parseSrt,
  buildClipFilename,
} from './splitter.js';
import {
  analyzeAudio,
  drawWaveform,
  mergeAudioToWav,
  formatTime,
} from './audio-engine.js';
import {
  DEFAULT_DEMO_SEGMENTS,
  createDefaultState,
  isDesktopApp,
  detectRuntime,
  maskApiKey,
  getSavedTheme,
  setSavedTheme,
  getBrowserApiKey,
  setBrowserApiKey,
  loadSavedState,
  saveState,
  idbPutClip,
  idbGetClip,
  idbDeleteClip,
} from './storage.js';
import { synthesizeSegment } from './api.js';

const $ = (id) => document.getElementById(id);

const PLAY_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>';
const PAUSE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.5" height="16" rx="1"/><rect x="13.5" y="4" width="4.5" height="16" rx="1"/></svg>';
const SUN_SVG = '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
const MOON_SVG = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';

let runtime = { mode: 'static-web', hasEnvKey: false, apiKeyMasked: '', outputDir: '', version: '1.0.0' };
let state = loadSavedState();
let currentTheme = getSavedTheme();
let currentView = 'home';

// Runtime audio memory cache: segId -> { buffer: ArrayBuffer, url: string, mimeType: string, peaks: number[], duration: number }
const clipCache = new Map();

// Active playback controller
let activePlayback = null; // { id, audio, rafId, onEnd }
let isPlayingAll = false;
let isBatchRunning = false;
let lastFocusedTextarea = null;

// Hero demo state
let heroDemoIdx = 0;
let heroAudio = null;
let heroRaf = 0;
const heroClipCache = new Map();

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 2800);
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatScriptWithTags(text) {
  return esc(text).replace(/(\[[^\]]+\])/g, '<span class="tag-inline">$1</span>');
}

function applyTheme(theme) {
  currentTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', currentTheme);
  setSavedTheme(currentTheme);
  $('themeIcon').innerHTML = currentTheme === 'dark' ? SUN_SVG : MOON_SVG;
  if (isDesktopApp() && window.fishDubDesktop.setTheme) {
    window.fishDubDesktop.setTheme(currentTheme);
  }
  redrawAllWaveforms();
  drawHeroWaveform();
}

function setView(view) {
  currentView = view === 'studio' ? 'studio' : 'home';
  $('view-home').classList.toggle('active', currentView === 'home');
  $('view-studio').classList.toggle('active', currentView === 'studio');
  $('navHomeBtn').classList.toggle('active', currentView === 'home');
  $('navStudioBtn').classList.toggle('active', currentView === 'studio');
  if (currentView === 'studio') {
    stopHeroPlayback();
    requestAnimationFrame(() => redrawAllWaveforms());
  } else {
    stopAllStudioPlayback();
    requestAnimationFrame(() => drawHeroWaveform());
  }
}

function updateRuntimeBadges() {
  const badge = $('runtimeBadge');
  if (runtime.mode === 'desktop') {
    document.body.classList.add('is-desktop');
    badge.textContent = `Desktop v${runtime.version}`;
    $('openDirBtn').style.display = '';
    $('desktopDirField').style.display = '';
    $('desktopDirPath').textContent = runtime.outputDir || '默认输出目录';
  } else if (runtime.mode === 'local-web') {
    badge.textContent = 'Local Web';
    $('openDirBtn').style.display = '';
  } else {
    badge.textContent = 'Web · 官网';
  }

  const browserKey = getBrowserApiKey();
  const hasKey = Boolean(browserKey || runtime.hasEnvKey);
  const dot = $('apiDot');
  const txt = $('apiBtnText');
  if (hasKey) {
    dot.style.color = 'var(--ok)';
    txt.textContent = browserKey ? `Key ${maskApiKey(browserKey).slice(0, 10)}…` : '本地 Key 已就绪';
  } else {
    dot.style.color = 'var(--warn)';
    txt.textContent = '配置 Key';
  }
}

/* ==================== HERO LIVE AUDITION ==================== */
async function ensureHeroClip(idx) {
  if (heroClipCache.has(idx)) return heroClipCache.get(idx);
  const demo = DEFAULT_DEMO_SEGMENTS[idx];
  const res = await fetch(demo.demoUrl);
  if (!res.ok) throw new Error('Demo audio load failed');
  const buffer = await res.arrayBuffer();
  const analyzed = await analyzeAudio(buffer, 64);
  const url = URL.createObjectURL(new Blob([buffer], { type: 'audio/mpeg' }));
  const entry = { buffer, url, peaks: analyzed.peaks, duration: analyzed.duration };
  heroClipCache.set(idx, entry);
  return entry;
}

function drawHeroWaveform(progress = 0) {
  const canvas = $('heroWaveCanvas');
  const entry = heroClipCache.get(heroDemoIdx);
  if (!canvas || !entry) return;
  drawWaveform(canvas, entry.peaks, progress, currentTheme);
}

function stopHeroPlayback() {
  cancelAnimationFrame(heroRaf);
  if (heroAudio) {
    heroAudio.pause();
    heroAudio.currentTime = 0;
    heroAudio = null;
  }
  $('heroPlayBtn').innerHTML = PLAY_SVG;
  const entry = heroClipCache.get(heroDemoIdx);
  if (entry) {
    $('heroWaveTime').textContent = `00:00 / ${formatTime(entry.duration)}`;
    drawHeroWaveform(0);
  }
}

async function selectHeroDemo(idx) {
  stopHeroPlayback();
  heroDemoIdx = idx;
  document.querySelectorAll('.demo-clip-tab').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.demoIdx) === idx);
  });
  $('heroDemoScript').innerHTML = formatScriptWithTags(DEFAULT_DEMO_SEGMENTS[idx].text);
  try {
    const entry = await ensureHeroClip(idx);
    $('heroWaveTime').textContent = `00:00 / ${formatTime(entry.duration)}`;
    drawHeroWaveform(0);
  } catch {}
}

async function toggleHeroPlay() {
  if (heroAudio && !heroAudio.paused) {
    heroAudio.pause();
    cancelAnimationFrame(heroRaf);
    $('heroPlayBtn').innerHTML = PLAY_SVG;
    return;
  }
  stopAllStudioPlayback();
  const entry = await ensureHeroClip(heroDemoIdx);
  if (!heroAudio) {
    heroAudio = new Audio(entry.url);
    heroAudio.addEventListener('ended', () => {
      cancelAnimationFrame(heroRaf);
      $('heroPlayBtn').innerHTML = PLAY_SVG;
      $('heroWaveTime').textContent = `00:00 / ${formatTime(entry.duration)}`;
      drawHeroWaveform(0);
      heroAudio = null;
    });
  }
  await heroAudio.play();
  $('heroPlayBtn').innerHTML = PAUSE_SVG;
  const tick = () => {
    if (!heroAudio || heroAudio.paused) return;
    const dur = heroAudio.duration || entry.duration || 1;
    const prog = Math.min(1, heroAudio.currentTime / dur);
    drawHeroWaveform(prog);
    $('heroWaveTime').textContent = `${formatTime(heroAudio.currentTime)} / ${formatTime(dur)}`;
    heroRaf = requestAnimationFrame(tick);
  };
  tick();
}

/* ==================== STUDIO CLIP HYDRATION & PLAYBACK ==================== */
async function hydrateSegmentClip(seg) {
  if (clipCache.has(seg.id)) return clipCache.get(seg.id);

  // 1. Check IndexedDB user-generated clip first
  const cached = await idbGetClip(seg.id);
  if (cached && cached.buffer) {
    return await setClipInMemory(seg.id, cached.buffer, cached.mimeType || 'audio/mpeg');
  }

  // 2. Fallback to built-in demo asset if present
  if (seg.demoUrl) {
    try {
      const res = await fetch(seg.demoUrl);
      if (res.ok) {
        const ab = await res.arrayBuffer();
        return await setClipInMemory(seg.id, ab, 'audio/mpeg');
      }
    } catch {}
  }
  return null;
}

async function setClipInMemory(segId, arrayBuffer, mimeType) {
  const prev = clipCache.get(segId);
  if (prev && prev.url) URL.revokeObjectURL(prev.url);
  const analyzed = await analyzeAudio(arrayBuffer, 72);
  const url = URL.createObjectURL(new Blob([arrayBuffer], { type: mimeType }));
  const entry = {
    buffer: arrayBuffer,
    url,
    mimeType,
    peaks: analyzed.peaks,
    duration: analyzed.duration,
  };
  clipCache.set(segId, entry);
  return entry;
}

function redrawSegmentWaveform(segId, progress = 0) {
  const canvas = document.querySelector(`canvas[data-wave="${CSS.escape(segId)}"]`);
  const clip = clipCache.get(segId);
  if (canvas && clip) drawWaveform(canvas, clip.peaks, progress, currentTheme);
}

function redrawAllWaveforms() {
  for (const seg of state.project.segments) {
    const isThis = activePlayback && activePlayback.id === seg.id;
    const prog = isThis && activePlayback.audio.duration
      ? activePlayback.audio.currentTime / activePlayback.audio.duration
      : 0;
    redrawSegmentWaveform(seg.id, prog);
  }
}

function stopActiveClip(resetUi = true) {
  if (!activePlayback) return;
  const { id, audio, rafId } = activePlayback;
  cancelAnimationFrame(rafId);
  audio.pause();
  audio.currentTime = 0;
  activePlayback = null;
  if (resetUi) {
    const card = $(`card_${id}`);
    card?.classList.remove('playing');
    const btn = card?.querySelector('button[data-action="play"]');
    if (btn) btn.innerHTML = PLAY_SVG;
    const clip = clipCache.get(id);
    const timeEl = card?.querySelector('.wave-time');
    if (timeEl && clip) timeEl.textContent = `00:00 / ${formatTime(clip.duration)}`;
    redrawSegmentWaveform(id, 0);
  }
}

function stopAllStudioPlayback() {
  isPlayingAll = false;
  $('playAllBtn').textContent = '▶ 顺序连播';
  stopActiveClip(true);
}

function playSegmentClip(segId, startRatio = null) {
  const clip = clipCache.get(segId);
  if (!clip) return Promise.resolve();

  // If clicking play on the currently playing clip without seeking -> pause/stop
  if (activePlayback && activePlayback.id === segId && startRatio === null) {
    stopAllStudioPlayback();
    return Promise.resolve();
  }

  stopHeroPlayback();
  stopActiveClip(true);

  const audio = new Audio(clip.url);
  const card = $(`card_${segId}`);
  const btn = card?.querySelector('button[data-action="play"]');
  const timeEl = card?.querySelector('.wave-time');
  card?.classList.add('playing');
  if (btn) btn.innerHTML = PAUSE_SVG;

  return new Promise((resolve) => {
    const finish = () => {
      if (activePlayback && activePlayback.id === segId) {
        stopActiveClip(true);
      }
      resolve();
    };
    audio.addEventListener('ended', finish, { once: true });
    audio.addEventListener('error', finish, { once: true });

    const playbackObj = { id: segId, audio, rafId: 0 };
    activePlayback = playbackObj;

    const startNow = () => {
      if (startRatio !== null && Number.isFinite(clip.duration)) {
        audio.currentTime = Math.max(0, Math.min(clip.duration - 0.05, startRatio * clip.duration));
      }
      audio.play().catch(finish);
      const tick = () => {
        if (!activePlayback || activePlayback.id !== segId) return;
        const dur = audio.duration || clip.duration || 1;
        const prog = Math.min(1, audio.currentTime / dur);
        redrawSegmentWaveform(segId, prog);
        if (timeEl) timeEl.textContent = `${formatTime(audio.currentTime)} / ${formatTime(dur)}`;
        activePlayback.rafId = requestAnimationFrame(tick);
      };
      tick();
    };
    startNow();
  });
}

async function togglePlayAll() {
  if (isPlayingAll) {
    stopAllStudioPlayback();
    return;
  }
  const readySegs = state.project.segments.filter((s) => clipCache.has(s.id));
  if (!readySegs.length) {
    toast('当前没有可播放的已生成片段');
    return;
  }
  isPlayingAll = true;
  $('playAllBtn').textContent = '⏹ 停止连播';

  for (const seg of readySegs) {
    if (!isPlayingAll) break;
    const card = $(`card_${seg.id}`);
    card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    await playSegmentClip(seg.id);
    if (!isPlayingAll) break;
    await new Promise((r) => setTimeout(r, Math.max(120, state.project.mergeGapMs || 240)));
  }
  stopAllStudioPlayback();
}

/* ==================== RENDERING ==================== */
function renderVoiceCards() {
  const list = $('voiceCardList');
  list.innerHTML = state.voices.map((v) => {
    const active = v.id === state.project.voiceId;
    return `
      <div class="voice-card ${active ? 'active' : ''}" data-select-voice="${esc(v.id)}">
        <div style="min-width:0">
          <div class="voice-card-title">${esc(v.name)}</div>
          <div class="voice-card-sub">${esc(v.id.slice(0, 12))}…${v.note ? ' · ' + esc(v.note) : ''}</div>
        </div>
        ${active ? '<span class="pill accent" style="padding:2px 7px;font-size:11px">使用中</span>' : ''}
      </div>
    `;
  }).join('');
}

function renderDockControls() {
  const p = state.project;
  $('projectNameInput').value = p.name || '';
  if (p.format === 'wav') $('formatSelect').value = 'wav';
  else if (Number(p.mp3Bitrate) === 128) $('formatSelect').value = 'mp3_128';
  else $('formatSelect').value = 'mp3_192';

  $('speedRange').value = p.speed ?? 1.0;
  $('speedVal').textContent = `${Number(p.speed ?? 1.0).toFixed(2)}x`;
  $('tempRange').value = p.temperature ?? 0.7;
  $('tempVal').textContent = Number(p.temperature ?? 0.7).toFixed(2);
  $('topPRange').value = p.topP ?? 0.7;
  $('topPVal').textContent = Number(p.topP ?? 0.7).toFixed(2);
  $('gapRange').value = p.mergeGapMs ?? 280;
  $('gapVal').textContent = `${p.mergeGapMs ?? 280} ms`;
}

function updateStatsPill() {
  const segs = state.project.segments;
  const ready = segs.filter((s) => clipCache.has(s.id)).length;
  $('statsPill').textContent = `${ready} / ${segs.length} 就绪`;
}

function renderSegments() {
  const container = $('segList');
  const segs = state.project.segments;
  updateStatsPill();

  if (!segs.length) {
    container.innerHTML = `<div class="surface empty-card">列表为空。请在左侧「文案与导入」粘贴稿件并分段，或点击上方「+ 新增一句」。</div>`;
    return;
  }

  const voiceOpts = `<option value="">跟随全局音色</option>` +
    state.voices.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');

  container.innerHTML = segs.map((seg, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const cLen = visibleCharCount(seg.text);
    const clip = clipCache.get(seg.id);
    const meta = seg.audioMeta;
    const ext = meta?.format || state.project.format || 'mp3';
    const kb = clip ? `${(clip.buffer.byteLength / 1024).toFixed(0)}KB` : '';
    const latency = meta?.elapsedMs ? ` · ${(meta.elapsedMs / 1000).toFixed(1)}s` : '';

    return `
      <article class="seg-card" id="card_${esc(seg.id)}" data-seg-id="${esc(seg.id)}">
        <div class="seg-head">
          <div class="seg-meta-left">
            <span class="seg-index">${num}</span>
            <span class="seg-count ${cLen > 155 ? 'long' : ''}">${cLen} 字${cLen > 155 ? ' · 偏长' : ''}</span>
            ${seg.timecode ? `<span class="seg-tc">${esc(seg.timecode)}</span>` : ''}
            ${meta?.isDemo ? `<span class="seg-demo-badge">内置示例</span>` : ''}
          </div>
          <div class="seg-tools">
            <select class="select seg-voice-sel" data-action="voice" data-id="${esc(seg.id)}" title="单句角色音色覆盖">${voiceOpts}</select>
            <button class="btn btn-xs btn-icon btn-ghost" data-action="up" data-id="${esc(seg.id)}" ${idx === 0 ? 'disabled' : ''} title="上移">↑</button>
            <button class="btn btn-xs btn-icon btn-ghost" data-action="down" data-id="${esc(seg.id)}" ${idx === segs.length - 1 ? 'disabled' : ''} title="下移">↓</button>
            <button class="btn btn-xs btn-icon btn-danger-ghost" data-action="del" data-id="${esc(seg.id)}" title="删除">✕</button>
          </div>
        </div>

        <textarea class="textarea seg-textarea" data-action="text" data-id="${esc(seg.id)}" rows="2" placeholder="输入这一句台词，可插入 [laughing] / [whispering] 等情绪标签…">${esc(seg.text)}</textarea>

        <div class="seg-foot">
          <div class="wave-player" id="player_${esc(seg.id)}">
            ${clip
              ? `<button class="play-circle" data-action="play" data-id="${esc(seg.id)}" aria-label="试听">${PLAY_SVG}</button>
                 <div class="wave-canvas-wrap" data-scrub="${esc(seg.id)}">
                   <canvas class="wave-canvas" data-wave="${esc(seg.id)}"></canvas>
                 </div>
                 <span class="wave-time">00:00 / ${formatTime(clip.duration)}</span>`
              : `<span class="wave-placeholder">尚未生成音频 — 点击右侧「生成」或聚焦文本框按 Ctrl+Enter</span>`}
          </div>
          <div class="seg-actions-right">
            ${clip ? `<span class="clip-meta-txt">${esc(kb + latency)}</span>` : ''}
            ${clip ? `<button class="btn btn-xs" data-action="dl" data-id="${esc(seg.id)}" title="下载单段 ${ext.toUpperCase()}">下载</button>` : ''}
            <button class="btn btn-sm ${clip ? 'btn-soft' : 'btn-primary'}" data-action="gen" data-id="${esc(seg.id)}">
              ${clip ? '↻ 重抽' : '⚡ 生成'}
            </button>
          </div>
        </div>
      </article>
    `;
  }).join('');

  // Wire voice selects, textarea handlers & render waveforms
  for (const seg of segs) {
    const card = $(`card_${seg.id}`);
    if (!card) continue;
    const sel = card.querySelector('select[data-action="voice"]');
    if (sel) sel.value = seg.voiceId || '';
    const ta = card.querySelector('textarea[data-action="text"]');
    if (ta) {
      ta.addEventListener('focus', () => { lastFocusedTextarea = ta; });
      ta.addEventListener('input', () => {
        seg.text = ta.value;
        const n = visibleCharCount(seg.text);
        const badge = card.querySelector('.seg-count');
        if (badge) {
          badge.textContent = `${n} 字${n > 155 ? ' · 偏长' : ''}`;
          badge.classList.toggle('long', n > 155);
        }
        saveState(state);
      });
      ta.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
          ev.preventDefault();
          generateOne(seg.id);
        }
      });
    }
  }
  requestAnimationFrame(() => redrawAllWaveforms());
}

/* ==================== TTS GENERATION & EXPORT ==================== */
async function generateOne(segId) {
  const idx = state.project.segments.findIndex((s) => s.id === segId);
  if (idx === -1) return false;
  const seg = state.project.segments[idx];
  const text = seg.text.trim();
  if (!text) {
    toast(`第 ${idx + 1} 段文案为空`);
    return false;
  }

  const card = $(`card_${seg.id}`);
  const genBtn = card?.querySelector('button[data-action="gen"]');
  const playerZone = $(`player_${seg.id}`);
  card?.classList.add('busy');
  if (genBtn) { genBtn.disabled = true; genBtn.textContent = '生成中…'; }

  const p = state.project;
  const voiceId = seg.voiceId || p.voiceId;
  const ext = p.format === 'wav' ? 'wav' : 'mp3';
  const filename = buildClipFilename(idx, text, ext);

  const res = await synthesizeSegment({
    text,
    voiceId,
    format: p.format,
    mp3Bitrate: p.mp3Bitrate,
    speed: p.speed,
    temperature: p.temperature,
    topP: p.topP,
    projectName: p.name,
    filename,
  }, runtime.mode);

  if (!res.ok) {
    card?.classList.remove('busy');
    if (genBtn) { genBtn.disabled = false; genBtn.textContent = clipCache.has(seg.id) ? '↻ 重抽' : '⚡ 生成'; }
    if (playerZone) playerZone.innerHTML = `<span class="seg-err-msg">生成失败：${esc(res.error)}</span>`;
    if (res.status === 401) openSettingsModal();
    return false;
  }

  // Persist into memory + IndexedDB
  await setClipInMemory(seg.id, res.buffer, res.mimeType);
  await idbPutClip(seg.id, res.buffer, res.mimeType);
  seg.demoUrl = '';
  seg.audioMeta = {
    isDemo: false,
    format: ext,
    mp3Bitrate: ext === 'mp3' ? p.mp3Bitrate : null,
    bytes: res.bytes,
    elapsedMs: res.elapsedMs,
    voiceId,
    savedPath: res.savedPath || '',
  };
  saveState(state);
  renderSegments();
  return true;
}

async function generateBatch(forceAll = false) {
  if (isBatchRunning) return;
  const targets = state.project.segments.filter((s) => s.text.trim() && (forceAll || !clipCache.has(s.id) || s.audioMeta?.isDemo));
  if (!targets.length) {
    toast('全部片段已生成；如需重新生成请点「全部重抽」');
    return;
  }

  isBatchRunning = true;
  $('genMissingBtn').disabled = true;
  $('regenAllBtn').disabled = true;
  const progBox = $('batchProgress');
  progBox.classList.add('show');

  let done = 0;
  let okCount = 0;
  const total = targets.length;
  const t0 = performance.now();

  const updateProg = () => {
    const pct = Math.round((done / total) * 100);
    $('batchFill').style.width = `${pct}%`;
    $('batchPct').textContent = `${pct}% (${done}/${total})`;
    $('batchLabel').textContent = `并发生成中（免费层 3 并发）· 已用 ${((performance.now() - t0) / 1000).toFixed(1)}s`;
  };
  updateProg();

  let cursor = 0;
  const CONCURRENCY = 3;
  async function worker() {
    while (cursor < targets.length) {
      const seg = targets[cursor++];
      const ok = await generateOne(seg.id);
      if (ok) okCount++;
      done++;
      updateProg();
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));

  isBatchRunning = false;
  $('genMissingBtn').disabled = false;
  $('regenAllBtn').disabled = false;
  $('batchLabel').textContent = `完成：${okCount} / ${total} 段成功（耗时 ${((performance.now() - t0) / 1000).toFixed(1)}s）`;
  toast(`批量配音完成：${okCount}/${total} 段成功`);
  setTimeout(() => { if (!isBatchRunning) progBox.classList.remove('show'); }, 3500);
}

function triggerDownloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function exportZipPack() {
  const entries = [];
  const scriptLines = [];
  const srtLines = [];
  let clipCount = 0;

  state.project.segments.forEach((seg, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    scriptLines.push(`[${num}] ${seg.timecode ? `(${seg.timecode}) ` : ''}${seg.text}`);
    if (seg.timecode) srtLines.push(`${idx + 1}\n${seg.timecode}\n${seg.text}\n`);
    const clip = clipCache.get(seg.id);
    if (clip) {
      const ext = seg.audioMeta?.format || 'mp3';
      const fname = buildClipFilename(idx, seg.text, ext);
      entries.push({ name: fname, data: new Uint8Array(clip.buffer) });
      clipCount++;
    }
  });

  if (!clipCount) {
    toast('还没有已生成的音频片段，请先生成至少一句');
    return;
  }

  const enc = new TextEncoder();
  entries.push({ name: '000_文案对照表.txt', data: enc.encode(scriptLines.join('\n')) });
  if (srtLines.length) entries.push({ name: '000_字幕对照.srt', data: enc.encode(srtLines.join('\n')) });

  const zipBlob = buildZipBlob(entries);
  const dlName = `${sanitizeSlug(state.project.name)}_配音包_${clipCount}段.zip`;
  triggerDownloadBlob(zipBlob, dlName);
  toast(`已打包导出 ${clipCount} 段音频（含文案对照表）`);
}

async function exportMergedWav() {
  const buffers = [];
  for (const seg of state.project.segments) {
    const clip = clipCache.get(seg.id);
    if (clip) buffers.push(clip.buffer);
  }
  if (!buffers.length) {
    toast('还没有已生成的音频片段');
    return;
  }
  const btn = $('mergeWavBtn');
  btn.disabled = true;
  btn.textContent = '拼接中…';
  try {
    const gapMs = Number(state.project.mergeGapMs ?? 280);
    const merged = await mergeAudioToWav(buffers, gapMs);
    const fname = `${sanitizeSlug(state.project.name)}_完整配音_${buffers.length}段.wav`;

    if (runtime.mode === 'desktop' && isDesktopApp() && window.fishDubDesktop.saveMergedFile) {
      const res = await window.fishDubDesktop.saveMergedFile({
        projectName: state.project.name,
        filename: fname,
        bytes: merged.bytes,
      });
      if (res?.ok) {
        toast(`已保存整条 WAV（${formatTime(merged.duration)}）至本地输出目录`);
      } else {
        triggerDownloadBlob(merged.blob, fname);
      }
    } else {
      triggerDownloadBlob(merged.blob, fname);
      toast(`已导出完整拼接 WAV（总长 ${formatTime(merged.duration)}）`);
    }
  } catch (err) {
    toast(`合并失败：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '🎵 合并 WAV';
  }
}

/* ==================== SETTINGS MODAL & EMOTION TAGS ==================== */
function renderEmotionRibbon() {
  $('emotionTagBar').innerHTML = EMOTION_TAGS.map(
    (t) => `<button type="button" class="tag-btn" data-tag="${esc(t.tag)}">${esc(t.label)} <code>${esc(t.tag)}</code></button>`
  ).join('');
}

function insertTag(tag) {
  const target = lastFocusedTextarea && document.body.contains(lastFocusedTextarea)
    ? lastFocusedTextarea
    : (document.querySelector('.seg-textarea') || $('rawScriptInput'));
  if (!target) return;
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  const ins = `${tag} `;
  target.value = target.value.slice(0, start) + ins + target.value.slice(end);
  target.focus();
  target.selectionStart = target.selectionEnd = start + ins.length;
  target.dispatchEvent(new Event('input', { bubbles: true }));
}

function renderVoiceManageList() {
  $('voiceManageList').innerHTML = state.voices.map((v, idx) => `
    <div class="voice-manage-row">
      <div style="min-width:0">
        <div style="font-weight:700;font-size:13px">${esc(v.name)}</div>
        <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted)">${esc(v.id)}</div>
      </div>
      ${v.builtin
        ? '<span class="pill accent" style="font-size:11px;padding:2px 7px">默认内置</span>'
        : `<button class="btn btn-xs btn-danger-ghost" data-del-voice="${idx}">删除</button>`}
    </div>
  `).join('');
}

function openSettingsModal() {
  $('apiKeyInput').value = '';
  const browserKey = getBrowserApiKey();
  if (browserKey) {
    $('apiKeyHint').textContent = `当前浏览器已保存：${maskApiKey(browserKey)}（仅存本地，直连官方 API）。`;
  } else if (runtime.hasEnvKey) {
    $('apiKeyHint').textContent = `已自动加载本地 .env Key：${runtime.apiKeyMasked}（如需更换可在此覆盖）。`;
  } else {
    $('apiKeyHint').textContent = '尚未配置 Key。点击右上角「免费申请 Key」登录 Fish Audio 后台即可创建。';
  }
  renderVoiceManageList();
  $('settingsModal').classList.add('open');
}

function closeSettingsModal() {
  $('settingsModal').classList.remove('open');
}

/* ==================== EVENT BINDINGS ==================== */
function makeSegment(text, timecode = '') {
  return {
    id: 'seg_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
    text,
    timecode,
    voiceId: '',
    demoUrl: '',
    audioMeta: null,
  };
}

function bindEvents() {
  // Navigation & Theme
  $('brandHomeBtn').addEventListener('click', () => setView('home'));
  $('navHomeBtn').addEventListener('click', () => setView('home'));
  $('navStudioBtn').addEventListener('click', () => setView('studio'));
  $('heroLaunchStudioBtn').addEventListener('click', () => setView('studio'));
  $('heroOpenInStudioBtn').addEventListener('click', () => setView('studio'));
  $('cardOpenWebBtn').addEventListener('click', () => setView('studio'));
  $('themeToggleBtn').addEventListener('click', () => applyTheme(currentTheme === 'dark' ? 'light' : 'dark'));

  $('desktopGuideBtn').addEventListener('click', () => {
    toast('本地运行：npm install && npm run desktop（或双击构建出的便携版 .exe）');
  });

  // Hero Demo
  $('heroDemoTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.demo-clip-tab');
    if (btn) selectHeroDemo(Number(btn.dataset.demoIdx));
  });
  $('heroPlayBtn').addEventListener('click', toggleHeroPlay);
  $('heroWaveWrap').addEventListener('click', async (e) => {
    const entry = await ensureHeroClip(heroDemoIdx);
    const rect = $('heroWaveWrap').getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (!heroAudio) {
      await toggleHeroPlay();
    }
    if (heroAudio && Number.isFinite(entry.duration)) {
      heroAudio.currentTime = ratio * entry.duration;
      drawHeroWaveform(ratio);
    }
  });

  // Dock tabs
  document.querySelectorAll('.dock-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.dock;
      document.querySelectorAll('.dock-tab').forEach((b) => b.classList.toggle('active', b === btn));
      $('dock-voice').classList.toggle('active', tab === 'voice');
      $('dock-script').classList.toggle('active', tab === 'script');
    });
  });

  // Voice selection & add voice drawer
  $('voiceCardList').addEventListener('click', (e) => {
    const card = e.target.closest('.voice-card');
    if (!card) return;
    state.project.voiceId = card.dataset.selectVoice;
    saveState(state);
    renderVoiceCards();
    toast('已切换全局默认音色');
  });

  $('toggleAddVoiceBtn').addEventListener('click', () => $('addVoiceDrawer').classList.toggle('open'));
  $('cancelAddVoiceBtn').addEventListener('click', () => $('addVoiceDrawer').classList.remove('open'));
  $('confirmAddVoiceBtn').addEventListener('click', () => {
    const id = extractVoiceId($('newVoiceUrl').value);
    const name = $('newVoiceName').value.trim();
    const note = $('newVoiceNote').value.trim();
    if (!id || id.length < 16) { toast('请粘贴有效的 Fish Audio /m/ 链接或模型 ID'); return; }
    if (!name) { toast('请填写音色名称'); return; }
    if (!state.voices.some((v) => v.id === id)) {
      state.voices.push({ id, name, note, builtin: false });
    }
    state.project.voiceId = id;
    saveState(state);
    renderVoiceCards();
    renderSegments();
    $('newVoiceUrl').value = '';
    $('newVoiceName').value = '';
    $('newVoiceNote').value = '';
    $('addVoiceDrawer').classList.remove('open');
    toast(`已添加并启用音色：${name}`);
  });

  // Audio controls
  $('formatSelect').addEventListener('change', (e) => {
    if (e.target.value === 'wav') {
      state.project.format = 'wav';
    } else {
      state.project.format = 'mp3';
      state.project.mp3Bitrate = e.target.value === 'mp3_128' ? 128 : 192;
    }
    saveState(state);
  });
  $('projectNameInput').addEventListener('input', (e) => {
    state.project.name = e.target.value;
    saveState(state);
  });
  $('speedRange').addEventListener('input', (e) => {
    state.project.speed = Number(e.target.value);
    $('speedVal').textContent = `${state.project.speed.toFixed(2)}x`;
    saveState(state);
  });
  $('tempRange').addEventListener('input', (e) => {
    state.project.temperature = Number(e.target.value);
    $('tempVal').textContent = state.project.temperature.toFixed(2);
    saveState(state);
  });
  $('topPRange').addEventListener('input', (e) => {
    state.project.topP = Number(e.target.value);
    $('topPVal').textContent = state.project.topP.toFixed(2);
    saveState(state);
  });
  $('gapRange').addEventListener('input', (e) => {
    state.project.mergeGapMs = Number(e.target.value);
    $('gapVal').textContent = `${state.project.mergeGapMs} ms`;
    saveState(state);
  });

  // Script import & splitting
  const rawTa = $('rawScriptInput');
  rawTa.addEventListener('focus', () => { lastFocusedTextarea = rawTa; });
  rawTa.addEventListener('input', () => {
    $('rawCountHint').textContent = `${visibleCharCount(rawTa.value)} 字`;
  });

  const handleImportFile = async (file) => {
    if (!file) return;
    const text = await file.text();
    if (file.name.toLowerCase().endsWith('.srt')) {
      const parsed = parseSrt(text);
      if (!parsed.length) { toast('未识别到有效 SRT 字幕条目'); return; }
      stopAllStudioPlayback();
      state.project.segments = parsed.map((p) => makeSegment(p.text, p.timecode));
      saveState(state);
      renderSegments();
      toast(`已导入 ${parsed.length} 条 SRT 字幕`);
    } else {
      rawTa.value = text;
      $('rawCountHint').textContent = `${visibleCharCount(text)} 字`;
      toast('已载入文本，点击下方「智能分段」即可切分');
    }
  };

  $('dropZone').addEventListener('click', () => $('importFileInput').click());
  $('importFileInput').addEventListener('change', (e) => {
    handleImportFile(e.target.files?.[0]);
    e.target.value = '';
  });
  $('dropZone').addEventListener('dragover', (e) => { e.preventDefault(); $('dropZone').classList.add('dragover'); });
  $('dropZone').addEventListener('dragleave', () => $('dropZone').classList.remove('dragover'));
  $('dropZone').addEventListener('drop', (e) => {
    e.preventDefault();
    $('dropZone').classList.remove('dragover');
    handleImportFile(e.dataTransfer?.files?.[0]);
  });

  $('smartSplitBtn').addEventListener('click', () => {
    const parts = smartSplitText(rawTa.value);
    if (!parts.length) { toast('请先粘贴文案内容'); return; }
    stopAllStudioPlayback();
    state.project.segments = parts.map((t) => makeSegment(t));
    saveState(state);
    renderSegments();
    toast(`已智能切分为 ${parts.length} 段`);
  });

  $('lineSplitBtn').addEventListener('click', () => {
    const parts = splitByLine(rawTa.value);
    if (!parts.length) { toast('请先粘贴文案内容'); return; }
    stopAllStudioPlayback();
    state.project.segments = parts.map((t) => makeSegment(t));
    saveState(state);
    renderSegments();
    toast(`已按换行切分为 ${parts.length} 段`);
  });

  $('appendSplitBtn').addEventListener('click', () => {
    const parts = smartSplitText(rawTa.value);
    if (!parts.length) { toast('请先粘贴文案内容'); return; }
    state.project.segments.push(...parts.map((t) => makeSegment(t)));
    saveState(state);
    renderSegments();
    toast(`已追加 ${parts.length} 段到末尾`);
  });

  // Emotion tags
  $('emotionTagBar').addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-btn');
    if (btn) insertTag(btn.dataset.tag);
  });

  // Transport toolbar
  $('genMissingBtn').addEventListener('click', () => generateBatch(false));
  $('regenAllBtn').addEventListener('click', () => generateBatch(true));
  $('playAllBtn').addEventListener('click', togglePlayAll);
  $('addSegBtn').addEventListener('click', () => {
    const seg = makeSegment('');
    state.project.segments.push(seg);
    saveState(state);
    renderSegments();
    $(`card_${seg.id}`)?.querySelector('textarea')?.focus();
  });
  $('exportZipBtn').addEventListener('click', exportZipPack);
  $('mergeWavBtn').addEventListener('click', exportMergedWav);

  $('openDirBtn').addEventListener('click', async () => {
    if (runtime.mode === 'desktop' && isDesktopApp()) {
      await window.fishDubDesktop.openOutputDir(state.project.name);
    } else if (runtime.mode === 'local-web') {
      await fetch('/__local/open-output', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectName: state.project.name }),
      });
    }
  });

  $('chooseDirBtn').addEventListener('click', async () => {
    if (!isDesktopApp()) return;
    const res = await window.fishDubDesktop.chooseOutputDir();
    if (res?.ok && res.dir) {
      runtime.outputDir = res.dir;
      $('desktopDirPath').textContent = res.dir;
      toast(`输出目录已更新：${res.dir}`);
    }
  });

  // Segment list delegation
  $('segList').addEventListener('click', async (e) => {
    const scrub = e.target.closest('[data-scrub]');
    if (scrub) {
      const id = scrub.dataset.scrub;
      const rect = scrub.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      playSegmentClip(id, ratio);
      return;
    }

    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const { action, id } = btn.dataset;
    const segs = state.project.segments;
    const idx = segs.findIndex((s) => s.id === id);
    if (idx === -1) return;

    if (action === 'play') {
      playSegmentClip(id);
    } else if (action === 'gen') {
      await generateOne(id);
    } else if (action === 'dl') {
      const clip = clipCache.get(id);
      if (clip) {
        const ext = segs[idx].audioMeta?.format || 'mp3';
        triggerDownloadBlob(new Blob([clip.buffer], { type: clip.mimeType }), buildClipFilename(idx, segs[idx].text, ext));
      }
    } else if (action === 'del') {
      if (activePlayback?.id === id) stopActiveClip(true);
      segs.splice(idx, 1);
      clipCache.delete(id);
      await idbDeleteClip(id);
      saveState(state);
      renderSegments();
    } else if (action === 'up' && idx > 0) {
      [segs[idx - 1], segs[idx]] = [segs[idx], segs[idx - 1]];
      saveState(state);
      renderSegments();
    } else if (action === 'down' && idx < segs.length - 1) {
      [segs[idx + 1], segs[idx]] = [segs[idx], segs[idx + 1]];
      saveState(state);
      renderSegments();
    }
  });

  $('segList').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-action="voice"]');
    if (!sel) return;
    const seg = state.project.segments.find((s) => s.id === sel.dataset.id);
    if (seg) {
      seg.voiceId = sel.value;
      saveState(state);
    }
  });

  // Settings modal
  $('apiStatusBtn').addEventListener('click', openSettingsModal);
  $('closeSettingsBtn').addEventListener('click', closeSettingsModal);
  $('cancelSettingsBtn').addEventListener('click', closeSettingsModal);
  $('settingsModal').addEventListener('click', (e) => {
    if (e.target === $('settingsModal')) closeSettingsModal();
  });

  $('voiceManageList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-del-voice]');
    if (!btn) return;
    const idx = Number(btn.dataset.delVoice);
    const removed = state.voices.splice(idx, 1)[0];
    if (removed && state.project.voiceId === removed.id && state.voices[0]) {
      state.project.voiceId = state.voices[0].id;
    }
    saveState(state);
    renderVoiceManageList();
    renderVoiceCards();
    renderSegments();
  });

  $('resetDemoBtn').addEventListener('click', async () => {
    stopAllStudioPlayback();
    const fresh = createDefaultState();
    state.project.segments = fresh.project.segments;
    state.project.name = fresh.project.name;
    saveState(state);
    for (const seg of state.project.segments) {
      clipCache.delete(seg.id);
      await idbDeleteClip(seg.id);
      await hydrateSegmentClip(seg);
    }
    renderDockControls();
    renderSegments();
    closeSettingsModal();
    toast('已恢复 3 段洛琪希演示音频');
  });

  $('saveSettingsBtn').addEventListener('click', async () => {
    const newKey = $('apiKeyInput').value.trim();
    if (newKey) {
      if (runtime.mode === 'desktop' && isDesktopApp()) {
        const res = await window.fishDubDesktop.saveApiKey(newKey);
        if (res?.ok) {
          runtime.hasEnvKey = true;
          runtime.apiKeyMasked = res.apiKeyMasked;
        }
      } else if (runtime.mode === 'local-web') {
        const res = await fetch('/__local/save-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: newKey }),
        });
        const j = await res.json();
        if (j?.ok) {
          runtime.hasEnvKey = true;
          runtime.apiKeyMasked = j.apiKeyMasked;
          setBrowserApiKey('');
        } else {
          setBrowserApiKey(newKey);
        }
      } else {
        setBrowserApiKey(newKey);
      }
    }
    updateRuntimeBadges();
    closeSettingsModal();
    toast('设置已保存');
  });

  // Resize redraw
  window.addEventListener('resize', () => {
    if (currentView === 'home') drawHeroWaveform();
    else redrawAllWaveforms();
  });
}

async function boot() {
  applyTheme(currentTheme);
  renderEmotionRibbon();
  bindEvents();

  runtime = await detectRuntime();
  updateRuntimeBadges();

  // Desktop opens straight into Studio; Website opens on Official Landing Page (or #studio hash)
  if (runtime.mode === 'desktop' || location.hash === '#studio') {
    setView('studio');
  } else {
    setView('home');
  }

  renderVoiceCards();
  renderDockControls();

  // Hydrate hero demo + all studio clips in parallel
  await Promise.all([
    selectHeroDemo(0),
    ...state.project.segments.map((seg) => hydrateSegmentClip(seg)),
  ]);
  renderSegments();
}

boot();
