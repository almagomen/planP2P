import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  tick, getState, setInputs, reconcileVes, startSession, stopSession,
  saveCredentials, testNow, verifyAck, demoApply, resetValues, getConfig,
} from './engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(__dirname, '..', 'public');
const cfg = getConfig();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const clients = new Set();

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 1_000_000) {
        req.destroy();
        reject(new Error('Cuerpo demasiado grande'));
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function broadcast() {
  const payload = 'data: ' + JSON.stringify(getState()) + '\n\n';
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep) && file !== path.join(PUBLIC, 'index.html')) {
    sendJson(res, 403, { error: 'No' });
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      sendJson(res, 404, { error: 'No encontrado' });
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': data.length,
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const route = url.pathname;

  const origin = req.headers.origin;
  if (origin) {
    let same = false;
    try {
      same = new URL(origin).host === req.headers.host;
    } catch {
      same = false;
    }
    if (!same) {
      sendJson(res, 403, { error: 'Origen no permitido' });
      return;
    }
  }

  try {
    if (req.method === 'GET' && route === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      res.write('data: ' + JSON.stringify(getState()) + '\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (req.method === 'GET' && route === '/api/state') {
      sendJson(res, 200, getState());
      return;
    }

    if (req.method === 'POST' && route === '/api/tick') {
      await tick(true);
      broadcast();
      sendJson(res, 200, getState());
      return;
    }

    if (req.method === 'POST' && route === '/api/inputs') {
      const body = await readBody(req);
      const state = setInputs(body);
      broadcast();
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && route === '/api/ves') {
      const body = await readBody(req);
      const state = reconcileVes(body.value);
      broadcast();
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && route === '/api/session/start') {
      await tick(true);
      const out = await startSession();
      if (!out.ok) {
        sendJson(res, 400, out);
        return;
      }
      broadcast();
      sendJson(res, 200, out);
      return;
    }

    if (req.method === 'POST' && route === '/api/session/stop') {
      const out = stopSession('manual');
      if (!out.ok) {
        sendJson(res, 400, out);
        return;
      }
      broadcast();
      sendJson(res, 200, out);
      return;
    }

    if (req.method === 'POST' && route === '/api/credentials') {
      const body = await readBody(req);
      const saved = saveCredentials(body);
      let test = null;
      if (saved.changed) {
        test = await testNow();
        await tick(true);
        broadcast();
      }
      sendJson(res, 200, { ok: true, changed: saved.changed, test });
      return;
    }

    if (req.method === 'POST' && route === '/api/credentials/test') {
      const test = await testNow();
      sendJson(res, 200, test);
      return;
    }

    if (req.method === 'POST' && route === '/api/verify-ack') {
      const state = verifyAck();
      broadcast();
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'POST' && route === '/api/demo/apply') {
      const out = demoApply();
      broadcast();
      sendJson(res, out.ok ? 200 : 400, out);
      return;
    }

    if (req.method === 'POST' && route === '/api/reset') {
      const state = resetValues();
      broadcast();
      sendJson(res, 200, state);
      return;
    }

    if (req.method === 'GET') {
      serveStatic(req, res, route);
      return;
    }

    sendJson(res, 404, { error: 'No encontrado' });
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

setInterval(() => {
  tick().then(broadcast).catch(() => {});
}, 5000);

setInterval(() => {
  for (const res of clients) {
    try {
      res.write(': ping\n\n');
    } catch {
      clients.delete(res);
    }
  }
}, 20000);

server.listen(cfg.port, cfg.host, () => {
  console.log(`PlanP2P en http://${cfg.host}:${cfg.port}`);
  console.log(cfg.demo ? 'MODO DEMO: saldos y anuncios simulados, libro real' : 'Modo real: Binance por API');
  tick().then(broadcast).catch(e => console.error('Primer tick:', e.message));
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    console.error(`El puerto ${cfg.port} está ocupado. Cerrá el otro proceso o usá PORT=otro.`);
  } else {
    console.error('Servidor:', e.message);
  }
  process.exit(1);
});
