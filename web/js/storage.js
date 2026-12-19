// Unified Storage Layer: Desktop IPC (Electron) / Local Node Bridge / Pure Static Browser (localStorage + IndexedDB)

const LS_STATE_KEY = 'fishdub_studio_state_v3';
const LS_API_KEY = 'fishdub_studio_apikey_v2';
const LS_THEME_KEY = 'fishdub_studio_theme_v3';
const IDB_NAME = 'fishdub_audio_db_v2';
const IDB_STORE = 'clips';

export const DEFAULT_VOICES = [
  {
    id: 'd77479e7dd6443a18b9bfdc160735850',
    name: '洛琪希 · Roxy（默认）',
    note: '日语音色念中文温柔清晰 · 支持 [laughing] / [whispering] 等情绪标签',
    builtin: true,
    tag: '推荐',
  },
];

export const DEFAULT_DEMO_SEGMENTS = [
  {
    id: 'demo_roxy_ja_1',
    text: '私たちはみんな小さな怪獣で、いつか正義のウルトラマンに倒されてしまうんです。[laughing] それでも、今だけはあなたの隣で笑っていたいな。',
    timecode: '',
    voiceId: '',
    demoUrl: './assets/demo/roxy_01.mp3?v=dragonraja',
    audioMeta: {
      isDemo: true,
      format: 'mp3',
      mp3Bitrate: 192,
      bytes: 262687,
      elapsedMs: 635,
      voiceId: 'd77479e7dd6443a18b9bfdc160735850',
    },
  },
  {
    id: 'demo_roxy_ja_2',
    text: 'もし世界が本当にあなたのことを好きじゃないなら、[soft tone] そのときは、この世界が私の敵になります。どこにいても、私が味方ですよ。',
    timecode: '',
    voiceId: '',
    demoUrl: './assets/demo/roxy_02.mp3?v=dragonraja',
    audioMeta: {
      isDemo: true,
      format: 'mp3',
      mp3Bitrate: 192,
      bytes: 252656,
      elapsedMs: 480,
      voiceId: 'd77479e7dd6443a18b9bfdc160735850',
    },
  },
  {
    id: 'demo_roxy_ja_3',
    text: '[whispering] 本当に怖いのは、死ぬことじゃなくて、誰にも忘れられてしまうことなんです。[soft tone] だから……私のこと、ずっと覚えていてくださいね。',
    timecode: '',
    voiceId: '',
    demoUrl: './assets/demo/roxy_03.mp3?v=dragonraja',
    audioMeta: {
      isDemo: true,
      format: 'mp3',
      mp3Bitrate: 192,
      bytes: 268329,
      elapsedMs: 387,
      voiceId: 'd77479e7dd6443a18b9bfdc160735850',
    },
  },
];

export function createDefaultState() {
  return {
    voices: structuredClone(DEFAULT_VOICES),
    project: {
      name: '龙族日语台词 · 洛琪希',
      voiceId: DEFAULT_VOICES[0].id,
      format: 'mp3',
      mp3Bitrate: 192,
      speed: 1.0,
      temperature: 0.7,
      topP: 0.7,
      mergeGapMs: 280,
      segments: structuredClone(DEFAULT_DEMO_SEGMENTS),
    },
  };
}

// Runtime detection
export function isDesktopApp() {
  return Boolean(typeof window !== 'undefined' && window.fishDubDesktop);
}

let localBridgeInfo = null;
export async function detectRuntime() {
  if (isDesktopApp()) {
    const info = await window.fishDubDesktop.getBootstrap();
    return {
      mode: 'desktop',
      hasEnvKey: Boolean(info.hasApiKey),
      apiKeyMasked: info.apiKeyMasked || '',
      outputDir: info.outputDir || '',
      version: info.version || '1.0.0',
    };
  }
  try {
    const res = await fetch('/__local/bootstrap', { cache: 'no-store' });
    if (res.ok) {
      const info = await res.json();
      if (info && info.localServer) {
        localBridgeInfo = info;
        return {
          mode: 'local-web',
          hasEnvKey: Boolean(info.hasApiKey),
          apiKeyMasked: info.apiKeyMasked || '',
          outputDir: info.outputDir || '',
          version: info.version || '1.0.0',
        };
      }
    }
  } catch {}
  return {
    mode: 'static-web',
    hasEnvKey: false,
    apiKeyMasked: '',
    outputDir: '',
    version: '1.0.0',
  };
}

export function getLocalBridgeInfo() {
  return localBridgeInfo;
}

export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 12) return '****';
  return `${s.slice(0, 10)}...${s.slice(-5)}`;
}

// Theme (default: Light Ice-Crystal to match Visa Atlas aesthetic; Dark Ice-Crystal 1-click toggle)
export function getSavedTheme() {
  return localStorage.getItem(LS_THEME_KEY) || 'light';
}
export function setSavedTheme(theme) {
  localStorage.setItem(LS_THEME_KEY, theme);
}

// API Key (browser localStorage fallback; desktop/local-web also persist to local .env)
export function getBrowserApiKey() {
  return (localStorage.getItem(LS_API_KEY) || '').trim();
}
export function setBrowserApiKey(key) {
  const clean = String(key || '').trim();
  if (clean) localStorage.setItem(LS_API_KEY, clean);
  else localStorage.removeItem(LS_API_KEY);
}

// App State
export function loadSavedState() {
  try {
    const raw = localStorage.getItem(LS_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.voices) && parsed.project) {
        // Ensure built-in Roxy is always present
        if (!parsed.voices.some((v) => v.id === DEFAULT_VOICES[0].id)) {
          parsed.voices.unshift(structuredClone(DEFAULT_VOICES[0]));
        }
        return parsed;
      }
    }
  } catch {}
  return createDefaultState();
}

export function saveState(state) {
  try {
    localStorage.setItem(LS_STATE_KEY, JSON.stringify(state));
  } catch {}
}

// IndexedDB binary clip cache
function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPutClip(segId, arrayBuffer, mimeType) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ buffer: arrayBuffer, mimeType }, segId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

export async function idbGetClip(segId) {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(segId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbDeleteClip(segId) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(segId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}
