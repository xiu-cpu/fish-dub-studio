// Local Web Server for FishDub Studio (serves web/ + optional local .env & disk output bridge)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT_DIR, 'web');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const OUTPUTS_DIR = path.join(ROOT_DIR, 'outputs');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 3845);

fs.mkdirSync(OUTPUTS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function readApiKey() {
  if (fs.existsSync(ENV_PATH)) {
    const raw = fs.readFileSync(ENV_PATH, 'utf8');
    const m = raw.match(/^\s*FISH_API_KEY\s*=\s*(.+)\s*$/m);
    if (m && m[1].trim()) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return (process.env.FISH_API_KEY || '').trim();
}

function writeApiKey(key) {
  fs.writeFileSync(ENV_PATH, `FISH_API_KEY=${key.trim()}\n`, 'utf8');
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

async function callFishTts(apiKey, payload, attempt = 1) {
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
      return callFishTts(apiKey, payload, attempt + 1);
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: (await res.text()).slice(0, 260) };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      ok: true,
      status: 200,
      buffer: buf,
      contentType: res.headers.get('content-type') || (payload.format === 'wav' ? 'audio/wav' : 'audio/mpeg'),
    };
  } catch (err) {
    if (attempt <= 3) {
      await sleep(1200 * attempt);
      return callFishTts(apiKey, payload, attempt + 1);
    }
    return { ok: false, status: 502, error: String(err.message || err) };
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function openDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  if (process.platform === 'win32') {
    spawn('explorer.exe', [dirPath], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [dirPath], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [dirPath], { detached: true, stdio: 'ignore' }).unref();
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const p = url.pathname;

    if (req.method === 'GET' && p === '/__local/bootstrap') {
      const k = readApiKey();
      sendJson(res, 200, {
        localServer: true,
        hasApiKey: Boolean(k),
        apiKeyMasked: maskKey(k),
        outputDir: OUTPUTS_DIR,
        version: PKG.version,
      });
      return;
    }

    if (req.method === 'POST' && p === '/__local/save-key') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (body.apiKey && String(body.apiKey).trim()) {
        writeApiKey(String(body.apiKey));
      }
      const k = readApiKey();
      sendJson(res, 200, { ok: true, hasApiKey: Boolean(k), apiKeyMasked: maskKey(k) });
      return;
    }

    if (req.method === 'POST' && p === '/__local/tts') {
      const apiKey = readApiKey();
      if (!apiKey) {
        sendJson(res, 401, { ok: false, error: '本地 .env 未配置 FISH_API_KEY' });
        return;
      }
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const r = await callFishTts(apiKey, body.payload || {});
      if (!r.ok) {
        sendJson(res, r.status || 502, { ok: false, error: r.error });
        return;
      }
      const slug = sanitizeName(body.projectName);
      const fname = sanitizeName(body.filename || 'clip.mp3');
      const dir = path.join(OUTPUTS_DIR, slug);
      fs.mkdirSync(dir, { recursive: true });
      const outPath = path.join(dir, fname);
      fs.writeFileSync(outPath, r.buffer);
      res.writeHead(200, {
        'Content-Type': r.contentType,
        'Content-Length': r.buffer.length,
        'X-Saved-Path': encodeURIComponent(outPath),
        'Cache-Control': 'no-store',
      });
      res.end(r.buffer);
      return;
    }

    if (req.method === 'POST' && p === '/__local/save-file') {
      const buf = await readBody(req);
      const slug = sanitizeName(decodeURIComponent(req.headers['x-project-name'] || 'fishdub_project'));
      const fname = sanitizeName(decodeURIComponent(req.headers['x-file-name'] || 'clip.mp3'));
      const dir = path.join(OUTPUTS_DIR, slug);
      fs.mkdirSync(dir, { recursive: true });
      const outPath = path.join(dir, fname);
      fs.writeFileSync(outPath, buf);
      sendJson(res, 200, { ok: true, savedPath: outPath });
      return;
    }

    if (req.method === 'POST' && p === '/__local/open-output') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const dir = path.join(OUTPUTS_DIR, sanitizeName(body.projectName));
      openDir(dir);
      sendJson(res, 200, { ok: true, dir });
      return;
    }

    // Static web/ serving
    const relPath = p === '/' ? 'index.html' : decodeURIComponent(p.replace(/^\/+/, ''));
    const fullPath = path.resolve(WEB_DIR, relPath);
    if (!fullPath.startsWith(path.resolve(WEB_DIR)) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const ct = MIME[ext] || 'application/octet-stream';
    const stat = fs.statSync(fullPath);
    res.writeHead(200, {
      'Content-Type': ct,
      'Content-Length': stat.size,
      'Cache-Control': ext === '.mp3' || ext === '.wav' ? 'public, max-age=3600' : 'no-store',
    });
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    sendJson(res, 500, { ok: false, error: String(err.message || err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`FishDub Studio Web running at http://${HOST}:${PORT}`);
});
