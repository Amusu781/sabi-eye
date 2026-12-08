'use strict';
// Sabi Eye local/production server. No dependencies: Node 18+ built-ins only.
//   node server.js            -> http://localhost:3000
// Env: GEMINI_API_KEY (omit for demo/mock mode), GEMINI_MODEL, PORT, SABI_MOCK=1,
//      SPITCH_API_KEY (optional: Nigerian Yoruba/Pidgin voices)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { describe, speak, translate, healthInfo } = require('./lib/handler');

// Load .env if present (tiny parser, so no dotenv dependency).
(function loadDotEnv() {
  const p = path.join(__dirname, '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
})();

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 9 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};

// Simple per-IP rate limit to protect the API key: 30 requests per 5 minutes.
const hits = new Map();
function rateLimited(ip, now = Date.now()) {
  const windowMs = 5 * 60 * 1000, max = 30;
  const arr = (hits.get(ip) || []).filter(t => now - t < windowMs);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > max;
}

function send(res, status, body, type = 'application/json') {
  const data = type === 'application/json' ? JSON.stringify(body) : body;
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (_) { reject(Object.assign(new Error('bad json'), { code: 400 })); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
}

function createServer(env = process.env) {
  return http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/api/health' && req.method === 'GET') return send(res, 200, healthInfo(env));
    if (pathname === '/api/describe') {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      if (rateLimited(ip)) return send(res, 429, { error: 'rate', status: 'unsure', spoken: 'Too many photos in a short time. Please wait a minute and try again.' });
      let input;
      try { input = await readJson(req); } catch (e) { return send(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? 'Image too large.' : 'Invalid JSON.' }); }
      const out = await describe(input, env);
      return send(res, out.status, out.body);
    }
    if (pathname === '/api/translate') {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      if (rateLimited('translate:' + ip)) return send(res, 429, { error: 'rate' });
      let input;
      try { input = await readJson(req); } catch (e) { return send(res, 400, { error: 'Invalid JSON.' }); }
      const out = await translate(input, env);
      return send(res, out.status, out.body);
    }
    if (pathname === '/api/speak') {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      if (rateLimited('speak:' + ip)) return send(res, 429, { error: 'rate' });
      let input;
      try { input = await readJson(req); } catch (e) { return send(res, 400, { error: 'Invalid JSON.' }); }
      const out = await speak(input, env);
      if (out.audio) {
        res.writeHead(200, { 'Content-Type': out.contentType, 'Content-Length': out.audio.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(out.audio);
      }
      return send(res, out.status, out.body);
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
    return send(res, 405, { error: 'method not allowed' });
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    const h = healthInfo();
    console.log(`Sabi Eye running on http://localhost:${port} (${h.mode} mode${h.model ? ', model ' + h.model : ''})`);
  });
}

module.exports = { createServer, rateLimited };
