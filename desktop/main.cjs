// FishDub Studio — Electron Desktop Main Process

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_INDEX = path.join(ROOT_DIR, 'web', 'index.html');
const ICON_PATH = path.join(ROOT_DIR, 'build', 'icon.png');
const DEV_ENV_PATH = path.join(ROOT_DIR, '.env');

let mainWindow = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'fishdub-config.json');
}

function readDesktopConfig() {
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    }
  } catch {}
  return {};
}

function writeDesktopConfig(patch) {
  const next = { ...readDesktopConfig(), ...patch };
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function getDefaultOutputDir() {
  const cfg = readDesktopConfig();
  if (cfg.outputDir && fs.existsSync(cfg.outputDir)) return cfg.outputDir;
  const dir = path.join(app.getPath('documents'), 'FishDub Outputs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readApiKey(browserFallback = '') {
  const cfg = readDesktopConfig();
  if (cfg.apiKey && String(cfg.apiKey).trim()) return String(cfg.apiKey).trim();
  // Dev / portable sibling .env fallback
  for (const candidate of [DEV_ENV_PATH, path.join(path.dirname(process.execPath), '.env')]) {
    if (fs.existsSync(candidate)) {
      const raw = fs.readFileSync(candidate, 'utf8');
      const m = raw.match(/^\s*FISH_API_KEY\s*=\s*(.+)\s*$/m);
      if (m && m[1].trim()) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return String(browserFallback || process.env.FISH_API_KEY || '').trim();
}

function maskKey(k) {
  if (!k) return '';
  if (k.length <= 12) return '****';
  return `${k.slice(0, 10)}...${k.slice(-5)}`;
}

function sanitizeName(name) {
  return String(name || 'fishdub_project').trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_').slice(0, 56) || 'fishdub_project';
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function synthFish(apiKey, payload, attempt = 1) {
  const t0 = Date.now();
  try {
    const res = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        model: 's3-pro-free',
      },
      body: JSON.stringify(payload),
    });
    if ((res.status === 429 || res.status >= 500) && attempt <= 4) {
      await sleep(Math.min(8000, 1000 * Math.pow(1.8, attempt)));
      return synthFish(apiKey, payload, attempt + 1);
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: (await res.text()).slice(0, 260) };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return { ok: true, buffer: buf, elapsedMs: Date.now() - t0 };
  } catch (err) {
    if (attempt <= 3) {
      await sleep(1200 * attempt);
      return synthFish(apiKey, payload, attempt + 1);
    }
    return { ok: false, status: 0, error: String(err.message || err) };
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#080a0f',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    title: 'FishDub Studio',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0b0e16',
      symbolColor: '#94a3b8',
      height: 57,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(WEB_INDEX);

  // Open external links in system default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
}

// IPC Handlers
ipcMain.handle('fishdub:bootstrap', () => {
  const key = readApiKey();
  return {
    hasApiKey: Boolean(key),
    apiKeyMasked: maskKey(key),
    outputDir: getDefaultOutputDir(),
    version: app.getVersion(),
  };
});

ipcMain.handle('fishdub:save-key', (_ev, apiKey) => {
  const clean = String(apiKey || '').trim();
  if (clean) writeDesktopConfig({ apiKey: clean });
  const k = readApiKey();
  return { ok: true, hasApiKey: Boolean(k), apiKeyMasked: maskKey(k) };
});

ipcMain.handle('fishdub:choose-dir', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择配音音频输出目录',
    defaultPath: getDefaultOutputDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths[0]) return { ok: false };
  const dir = res.filePaths[0];
  writeDesktopConfig({ outputDir: dir });
  return { ok: true, dir };
});

ipcMain.handle('fishdub:open-dir', (_ev, projectName) => {
  const base = getDefaultOutputDir();
  const dir = projectName ? path.join(base, sanitizeName(projectName)) : base;
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
  return { ok: true, dir };
});

ipcMain.handle('fishdub:synthesize', async (_ev, { payload, browserApiKey, projectName, filename }) => {
  const apiKey = readApiKey(browserApiKey);
  if (!apiKey) {
    return { ok: false, status: 401, error: '未配置 Fish Audio API Key，请点击右上角「配置 Key」填写。' };
  }
  const r = await synthFish(apiKey, payload);
  if (!r.ok) return r;

  const dir = path.join(getDefaultOutputDir(), sanitizeName(projectName));
  fs.mkdirSync(dir, { recursive: true });
  const outPath = path.join(dir, sanitizeName(filename || 'clip.mp3'));
  fs.writeFileSync(outPath, r.buffer);

  return {
    ok: true,
    bytes: new Uint8Array(r.buffer),
    elapsedMs: r.elapsedMs,
    savedPath: outPath,
  };
});

ipcMain.handle('fishdub:save-merged', (_ev, { projectName, filename, bytes }) => {
  const dir = path.join(getDefaultOutputDir(), sanitizeName(projectName));
  fs.mkdirSync(dir, { recursive: true });
  const outPath = path.join(dir, sanitizeName(filename || 'merged.wav'));
  fs.writeFileSync(outPath, Buffer.from(bytes));
  return { ok: true, savedPath: outPath };
});

ipcMain.handle('fishdub:set-theme', (_ev, theme) => {
  if (!mainWindow || typeof mainWindow.setTitleBarOverlay !== 'function') return;
  if (theme === 'light') {
    mainWindow.setTitleBarOverlay({ color: '#ffffff', symbolColor: '#334155', height: 57 });
  } else {
    mainWindow.setTitleBarOverlay({ color: '#0b0e16', symbolColor: '#94a3b8', height: 57 });
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
