import './src/server/env';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  demoSimulate,
  emergencyPauseAll,
  executeTransfer,
  getServerConfig,
  getState,
  reconcileVes,
  resetValues,
  saveCredentials,
  scheduleNextTick,
  setBroadcaster,
  setInputs,
  setOperatingBank,
  setWindDown,
  startPlanner,
  startSession,
  stopPlanner,
  stopSession,
  switchMode,
  testCredentialsNow,
  tick,
  toggleAdStatus,
  toggleAutoLoop,
  verifyAck,
} from './src/server/engine';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cfg = getServerConfig();
const PORT = Number(process.env.PORT || cfg.port || 3000);
const HOST = process.env.HOST || '127.0.0.1';

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '512kb' }));

// Security headers + same-origin check on mutating API routes
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (req.path.startsWith('/api/') && req.method !== 'GET') {
    const origin = req.headers.origin;
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
        if (reqHost && originHost !== reqHost) {
          res.status(403).json({ error: 'Origen no permitido' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Origen inválido' });
        return;
      }
    }
  }
  next();
});

const sseClients = new Set<Response>();

function broadcast(): void {
  const payload = `data: ${JSON.stringify(getState())}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

setBroadcaster(broadcast);

// Real-time Server-Sent Events stream
app.get('/events', (req: Request, res: Response) => {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  res.write(`data: ${JSON.stringify(getState())}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

app.get('/api/state', (_req: Request, res: Response) => {
  res.setHeader('cache-control', 'no-store');
  res.json(getState());
});

app.post('/api/tick', async (_req: Request, res: Response) => {
  try {
    const s = await tick(true);
    broadcast();
    res.json(s);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/planner/start', async (_req: Request, res: Response) => {
  try {
    const s = await startPlanner();
    broadcast();
    res.json(s);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/planner/stop', (_req: Request, res: Response) => {
  const s = stopPlanner();
  broadcast();
  res.json(s);
});

app.post('/api/planner/wind-down', async (req: Request, res: Response) => {
  try {
    const raw = String(req.body?.target || 'NONE').toUpperCase();
    const target = raw === 'USDT' || raw === 'VES' ? raw : 'NONE';
    const s = await setWindDown(target);
    broadcast();
    res.json(s);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/planner/pause-loop', (req: Request, res: Response) => {
  const paused = Boolean(req.body?.paused);
  const s = toggleAutoLoop(paused);
  broadcast();
  res.json(s);
});

app.post('/api/planner/emergency-pause', async (_req: Request, res: Response) => {
  try {
    const s = await emergencyPauseAll();
    broadcast();
    res.json(s);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/ads/status', async (req: Request, res: Response) => {
  try {
    const side = req.body?.side === 'BUY' ? 'BUY' : 'SELL';
    const status = Number(req.body?.status) === 1 ? 1 : 3;
    const out = await toggleAdStatus(side, status);
    broadcast();
    res.status(out.ok ? 200 : 400).json(out);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/inputs', (req: Request, res: Response) => {
  const s = setInputs(req.body || {});
  broadcast();
  res.json(s);
});

app.post('/api/bank', async (req: Request, res: Response) => {
  try {
    const bank = String(req.body?.bank || 'BancoDeVenezuela');
    const s = await setOperatingBank(bank as Parameters<typeof setOperatingBank>[0]);
    broadcast();
    res.json(s);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/ves', (req: Request, res: Response) => {
  const val = Number(req.body?.value);
  if (!Number.isFinite(val) || val < 0) {
    res.status(400).json({ error: 'Saldo VES inválido' });
    return;
  }
  const s = reconcileVes(val);
  broadcast();
  res.json(s);
});

app.post('/api/transfer', async (req: Request, res: Response) => {
  try {
    const direction = req.body?.direction === 'FUNDING_MAIN' ? 'FUNDING_MAIN' : 'MAIN_FUNDING';
    const amount = Number(req.body?.amount);
    const out = await executeTransfer(direction, amount);
    broadcast();
    res.status(out.ok ? 200 : 400).json(out);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/session/start', async (_req: Request, res: Response) => {
  await tick(true);
  const out = startSession();
  if (!out.ok) {
    res.status(400).json(out);
    return;
  }
  broadcast();
  res.json(out.state);
});

app.post('/api/session/stop', (_req: Request, res: Response) => {
  const out = stopSession('manual');
  if (!out.ok) {
    res.status(400).json(out);
    return;
  }
  broadcast();
  res.json(out.state);
});

app.post('/api/mode', async (req: Request, res: Response) => {
  try {
    const demo = Boolean(req.body?.demo);
    const s = await switchMode(demo);
    broadcast();
    res.json(s);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/credentials', async (req: Request, res: Response) => {
  try {
    const saved = saveCredentials(req.body || {});
    let test = null;
    if (saved.changed) {
      test = await testCredentialsNow();
      await tick(true);
      broadcast();
    }
    res.json({ ok: true, changed: saved.changed, test, state: getState() });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/credentials/test', async (_req: Request, res: Response) => {
  try {
    const test = await testCredentialsNow();
    res.json(test);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.post('/api/verify-ack', (_req: Request, res: Response) => {
  const s = verifyAck();
  broadcast();
  res.json(s);
});

app.post('/api/reset', (_req: Request, res: Response) => {
  const s = resetValues();
  broadcast();
  res.json(s);
});

app.post('/api/demo/simulate', async (req: Request, res: Response) => {
  try {
    const action = String(req.body?.action || '');
    const allowed = [
      'apply_plan',
      'fill_sell',
      'fill_buy',
      'squeeze_spread',
      'restore_spread',
      'toggle_outlier',
      'manual_edit_sell',
      'manual_toggle_sell',
    ] as const;
    if (!allowed.includes(action as (typeof allowed)[number])) {
      res.status(400).json({ error: 'Acción de simulación inválida' });
      return;
    }
    const out = await demoSimulate(action as (typeof allowed)[number]);
    broadcast();
    res.status(out.ok ? 200 : 400).json(out);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// Keep-alive ping for SSE connections
setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': ping\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, 20000);

async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`PlanP2P escuchando en http://${HOST}:${PORT}`);
    tick(false)
      .then(() => {
        scheduleNextTick();
        broadcast();
      })
      .catch((e) => console.error('Error en iteración inicial:', (e as Error).message));
  });
}

startServer().catch((e) => {
  console.error('Error iniciando servidor:', e);
  process.exit(1);
});
