import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as bx from './binance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const MIN_TICKET = 10000;
const MIN_BUFFER = 10000;
const MAX_TICKET = 50000000;
const PRICE_TOL = 0.05;
const LIMIT_TOL = 1000;

const DEFAULT_VALUES = {
  ves: 0,
  bufferMin: 100000,
  ticketVes: 50000,
  spreadTarget: 0.5,
  feePct: 0.25,
  adMinVes: 50000,
  adMaxVes: 100000,
};

const DEFAULT_LOCKS = {
  bufferMin: false,
  ticketVes: false,
  spreadTarget: false,
  feePct: false,
  adMinVes: false,
  adMaxVes: false,
};

const LOCKABLE = Object.keys(DEFAULT_LOCKS);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  try {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  } catch (e) {
    console.error('No pude guardar', path.basename(file), e.message);
  }
}

function loadConfig() {
  const cfg = readJson(path.join(ROOT, 'config.json'), {});
  return {
    host: process.env.HOST || cfg.host || '127.0.0.1',
    port: Number(process.env.PORT || cfg.port || 8787),
    apiKey: process.env.BINANCE_API_KEY || cfg.apiKey || '',
    apiSecret: process.env.BINANCE_API_SECRET || cfg.apiSecret || '',
    p2pCookie: process.env.BINANCE_P2P_COOKIE || cfg.p2pCookie || '',
    demo: process.argv.includes('--demo') || process.env.DEMO === '1' || cfg.demo === true,
  };
}

const config = loadConfig();
const DATA = path.join(ROOT, 'data', config.demo ? 'demo' : 'real');
fs.mkdirSync(DATA, { recursive: true });

const FILES = {
  inputs: path.join(DATA, 'inputs.json'),
  ledger: path.join(DATA, 'ledger.json'),
  session: path.join(DATA, 'session.json'),
  credentials: path.join(DATA, 'credentials.json'),
};

function loadCredentials() {
  const saved = readJson(FILES.credentials, {});
  return {
    apiKey: String(saved.apiKey || config.apiKey || ''),
    apiSecret: String(saved.apiSecret || config.apiSecret || ''),
    p2pCookie: String(saved.p2pCookie || config.p2pCookie || ''),
  };
}

function loadInputs() {
  const raw = readJson(FILES.inputs, {});
  const values = { ...DEFAULT_VALUES };
  const locks = { ...DEFAULT_LOCKS };
  const rv = raw.values || raw;
  for (const k of Object.keys(values)) {
    const n = Number(rv[k]);
    if (Number.isFinite(n) && n >= 0) values[k] = n;
  }
  if (raw.locks && typeof raw.locks === 'object') {
    for (const k of Object.keys(locks)) {
      if (typeof raw.locks[k] === 'boolean') locks[k] = raw.locks[k];
    }
  }
  return { values, locks };
}

function loadLedger() {
  const raw = readJson(FILES.ledger, {});
  const exp = raw.expected;
  return {
    expected: exp && typeof exp === 'object'
      ? { spot: Number(exp.spot || 0), funding: Number(exp.funding || 0), ves: Number(exp.ves || 0) }
      : null,
    balancesInit: !!raw.balancesInit,
    ordersBaselineAt: Number(raw.ordersBaselineAt || 0),
    lastOrderSync: Number(raw.lastOrderSync || 0),
    seenOrders: Array.isArray(raw.seenOrders) ? raw.seenOrders.slice(-3000) : [],
    fills: Array.isArray(raw.fills) ? raw.fills.slice(-1000) : [],
    flows: Array.isArray(raw.flows) ? raw.flows.slice(-1000) : [],
    vesConfirmedAt: Number(raw.vesConfirmedAt || 0),
  };
}

const startupInputs = loadInputs();
const state = {
  demo: config.demo,
  values: startupInputs.values,
  locks: startupInputs.locks,
  credentials: loadCredentials(),
  ledger: loadLedger(),
  session: readJson(FILES.session, null),
  market: { asks: [], bids: [], ask: null, bid: null, at: 0, stale: true, error: null },
  account: {
    spot: null,
    funding: null,
    ads: [],
    adsReadable: false,
    adsError: null,
    orders: [],
    spotError: null,
    fundingError: null,
    ordersError: null,
    updated: 0,
    balancesAt: 0,
    lastAdsAt: 0,
  },
  history: [],
  events: [],
  checks: [],
  plan: null,
  manualAck: { at: 0, values: null },
  lastChecks: {},
  busy: false,
  tickNo: 0,
  lastSave: 0,
  lastInputsSnap: '',
  lastOrdersAt: 0,
  ledgerDirty: false,
};

if (!state.ledger.expected) {
  state.ledger.expected = { spot: 0, funding: 0, ves: Number(state.values.ves || 0) };
}

if (state.demo && !state.values.ves) state.values.ves = 390000;
if (state.demo) {
  state.account.spot = { free: 356, locked: 0, total: 356 };
  state.account.funding = { free: 373.61130498, freeze: 355, withdrawing: 0, total: 728.61130498 };
  state.account.adsReadable = true;
  state.account.ads = [
    { advNo: 'demo-sell', tradeType: 'SELL', price: 1086, surplus: 355, initAmount: 355, minVes: 96000, maxVes: 385000, status: 3, asset: 'USDT', fiat: 'VES' },
    { advNo: 'demo-buy', tradeType: 'BUY', price: 1080, surplus: 355, initAmount: 355, minVes: 25000, maxVes: 160000, status: 3, asset: 'USDT', fiat: 'VES' },
  ];
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const r3 = n => Math.round((Number(n) || 0) * 1000) / 1000;
const r4 = n => Math.round((Number(n) || 0) * 10000) / 10000;
const floorTo = (n, step) => Math.floor((Number(n) || 0) / step) * step;
const ceilTo = (n, step) => Math.ceil((Number(n) || 0) / step) * step;
const fmtVes = n => Math.round(Number(n) || 0).toLocaleString('es-VE');
const fmtUsdt = n => (Number(n) || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function logEvent(kind, text) {
  state.events.unshift({ t: Date.now(), kind, text });
  if (state.events.length > 150) state.events.length = 150;
}

function saveInputs() {
  writeJson(FILES.inputs, { values: state.values, locks: state.locks });
}

function saveLedger() {
  writeJson(FILES.ledger, state.ledger);
}

function saveSession() {
  writeJson(FILES.session, state.session);
}

function mid() {
  const { ask, bid } = state.market;
  return Number.isFinite(ask) && Number.isFinite(bid) && ask > 0 && bid > 0 ? (ask + bid) / 2 : 0;
}

function stabilize(prev, next, rel = 0.05, abs = 1000) {
  if (!Number.isFinite(next)) return prev;
  if (!Number.isFinite(prev) || prev <= 0) return next;
  if (Math.abs(next - prev) < Math.max(abs, prev * rel)) return prev;
  return next;
}

function topCapacity(rows) {
  if (!Array.isArray(rows) || !rows.length) return 0;
  const caps = rows.slice(0, 3).map(a => {
    const byMax = a.maxVes > 0 ? a.maxVes : Infinity;
    const bySurplus = a.surplus > 0 && a.price > 0 ? a.surplus * a.price : Infinity;
    const c = Math.min(byMax, bySurplus);
    return Number.isFinite(c) ? c : 0;
  });
  const m = Math.min(...caps);
  return Number.isFinite(m) ? Math.max(0, m) : 0;
}

function autoFeePct(fallback) {
  const rows = (state.account.orders || [])
    .filter(o => o.completed && o.amount > 0 && o.commission > 0)
    .slice(0, 50);
  if (!rows.length) return fallback;
  const amount = rows.reduce((s, o) => s + o.amount, 0);
  const fee = rows.reduce((s, o) => s + o.commission, 0);
  if (amount <= 0) return fallback;
  const pct = clamp((fee / amount) * 100, 0, 5);
  return stabilize(fallback, Math.ceil(pct * 100) / 100, 0.02, 0.005);
}

function autoSpreadTarget(fallback, currentNet) {
  const nets = state.history.map(h => h.net).filter(v => Number.isFinite(v) && v > 0).slice(-240);
  if (nets.length < 12) {
    if (Number.isFinite(currentNet) && currentNet > 0.001) {
      return stabilize(fallback, clamp(r2(currentNet * 0.85), 0.1, 10), 0.03, 0.02);
    }
    return fallback;
  }
  const sorted = [...nets].sort((a, b) => a - b);
  const p = sorted[Math.floor((sorted.length - 1) * 0.3)];
  return stabilize(fallback, clamp(r2(p), 0.1, 10), 0.03, 0.02);
}

function propHash(p) {
  return [p.sellPrice, p.buyPrice, p.ticket, p.adMin, p.adMax].map(v => v == null ? '-' : Number(v).toFixed(2)).join('|');
}

function ackValid(cur) {
  const a = state.manualAck;
  if (!a.at || !a.values || Date.now() - a.at > 30 * 60 * 1000) return false;
  const v = a.values;
  if (cur.sellPrice == null || cur.buyPrice == null) return false;
  return Math.abs(cur.sellPrice - v.sellPrice) <= PRICE_TOL
    && Math.abs(cur.buyPrice - v.buyPrice) <= PRICE_TOL
    && Math.abs(cur.adMin - v.adMin) <= LIMIT_TOL
    && Math.abs(cur.adMax - v.adMax) <= LIMIT_TOL
    && Math.abs(cur.ticket - v.ticket) <= Math.max(1000, v.ticket * 0.05);
}

function activeAds() {
  return (state.account.ads || []).filter(a => a.status === 3);
}

function logFlow(asset, amount, usdtValue, kind, note) {
  state.ledger.flows.push({
    t: Date.now(),
    asset,
    amount: r4(amount),
    usdtValue: r4(usdtValue),
    kind,
    note: note || '',
  });
  if (state.ledger.flows.length > 1000) state.ledger.flows.splice(0, state.ledger.flows.length - 1000);
  const sign = amount >= 0 ? '+' : '';
  logEvent('flow', `${kind}: ${sign}${asset === 'VES' ? fmtVes(amount) + ' VES' : fmtUsdt(amount) + ' USDT'}${note ? ' · ' + note : ''}`);
}

function applyFill(f) {
  const e = state.ledger.expected;
  if (!e) return;
  const fee = Number(f.commission || 0);
  const fillAt = Number(f.confirmTime || f.createTime || 0);
  const vesAlreadyCounted = fillAt > 0 && state.ledger.vesConfirmedAt >= fillAt;
  if (f.tradeType === 'BUY') {
    e.funding += f.amount - fee;
    if (!vesAlreadyCounted) e.ves -= f.totalPrice;
  } else if (f.tradeType === 'SELL') {
    e.funding -= f.amount + fee;
    if (!vesAlreadyCounted) e.ves += f.totalPrice;
  } else {
    return;
  }
  state.ledger.fills.push({ ...f, at: Date.now() });
  if (state.ledger.fills.length > 1000) state.ledger.fills.splice(0, state.ledger.fills.length - 1000);
  state.values.ves = Math.max(0, e.ves);
  logEvent('fill', `${f.tradeType === 'BUY' ? 'Compra' : 'Venta'} completada: ${fmtUsdt(f.amount)} USDT a ${f.price} · comisión ${fmtUsdt(fee)} USDT`);
  if (vesAlreadyCounted) {
    logEvent('sys', 'La orden ya estaba incluida en el saldo VES reconciliado; no toqué el registro VES.');
  }
}

function hasCreds() {
  return !!(state.credentials.apiKey && state.credentials.apiSecret);
}

function explainError(e) {
  const code = e?.code;
  if (code === -2015) return (e.message || 'Clave inválida') + ' · revisá permisos de lectura e IP permitida';
  if (code === -2014) return 'Formato de clave inválido';
  if (code === -1022) return 'Firma inválida: revisá el secret';
  if (code === -1021) return 'Reloj desfasado: sincronizá la hora de Windows';
  return e?.message || 'Error desconocido';
}

async function fetchMarket() {
  try {
    const q = state.values.ticketVes > 0 ? state.values.ticketVes : 50000;
    let book = await bx.fetchBook(q);
    if (!book.asks.length || !book.bids.length) {
      const alt = await bx.fetchBook(50000);
      if (alt.asks.length && alt.bids.length) book = alt;
    }
    const ask = book.asks[0] || null;
    const bid = book.bids[0] || null;
    if (!ask || !bid) {
      state.market = {
        asks: book.asks,
        bids: book.bids,
        ask: ask?.price ?? null,
        bid: bid?.price ?? null,
        at: book.at,
        stale: true,
        error: 'Libro sin anuncios para ese monto',
      };
      return;
    }
    state.market = {
      asks: book.asks,
      bids: book.bids,
      ask: ask.price,
      bid: bid.price,
      at: book.at,
      stale: Date.now() - book.at > 45000,
      error: null,
    };
  } catch (e) {
    state.market.stale = true;
    state.market.error = e.message;
  }
}

async function fetchBalances() {
  if (state.demo) {
    state.account.updated = Date.now();
    state.account.balancesAt = Date.now();
    return;
  }
  if (!hasCreds()) {
    state.account.spotError = 'Faltan claves API';
    state.account.fundingError = 'Faltan claves API';
    return;
  }
  const [spot, funding] = await Promise.allSettled([
    bx.fetchSpot(state.credentials),
    bx.fetchFunding(state.credentials),
  ]);
  const beforeSpot = state.account.spotError;
  const beforeFund = state.account.fundingError;
  if (spot.status === 'fulfilled') {
    state.account.spot = spot.value;
    state.account.spotError = null;
  } else {
    state.account.spotError = explainError(spot.reason);
  }
  if (funding.status === 'fulfilled') {
    state.account.funding = funding.value;
    state.account.fundingError = null;
  } else {
    state.account.fundingError = explainError(funding.reason);
  }
  state.account.balancesAt = Date.now();
  state.account.updated = Date.now();
  if (beforeSpot !== state.account.spotError) {
    if (state.account.spotError) logEvent('warn', 'Spot: ' + state.account.spotError);
    else logEvent('ok', 'Spot conectado');
  }
  if (beforeFund !== state.account.fundingError) {
    if (state.account.fundingError) logEvent('warn', 'Funding: ' + state.account.fundingError);
    else logEvent('ok', 'Funding conectado');
  }
}

async function fetchAds(force = false) {
  if (state.demo) return;
  if (!state.credentials.p2pCookie) {
    state.account.adsReadable = false;
    state.account.adsError = 'Sin cookie de p2p.binance.com';
    return;
  }
  if (!force && Date.now() - state.account.lastAdsAt < 15000) return;
  state.account.lastAdsAt = Date.now();
  const res = await bx.fetchMyAds(state.credentials.p2pCookie);
  if (res.ok) {
    state.account.ads = res.ads;
    state.account.adsReadable = true;
    state.account.adsError = null;
  } else {
    state.account.adsReadable = false;
    state.account.adsError = res.error;
  }
}

async function fetchAccount(force = false) {
  if (state.demo) {
    state.account.updated = Date.now();
    state.account.balancesAt = Date.now();
    await fetchAds(force);
    return;
  }
  await fetchBalances();
  await fetchAds(force);
}

async function syncOrders(force = false) {
  if (state.demo) return [];
  if (!hasCreds()) {
    state.account.ordersError = 'Faltan claves API';
    return [];
  }
  if (!force && Date.now() - state.lastOrdersAt < 15000) return [];
  state.lastOrdersAt = Date.now();

  const now = Date.now();
  const first = !state.ledger.ordersBaselineAt;
  const start = first
    ? now - 7 * 24 * 3600 * 1000
    : Math.max(now - 7 * 24 * 3600 * 1000, (state.ledger.lastOrderSync || now - 3600 * 1000) - 5 * 60 * 1000);
  const end = now + 60000;

  const results = await Promise.allSettled([
    bx.fetchC2CHistory(state.credentials, 'BUY', start, end),
    bx.fetchC2CHistory(state.credentials, 'SELL', start, end),
  ]);
  const ok = results.filter(r => r.status === 'fulfilled');
  if (!ok.length) {
    state.account.ordersError = explainError(results[0].reason);
    logEvent('warn', 'Historial C2C: ' + state.account.ordersError);
    return [];
  }
  const all = ok.flatMap(r => r.value);
  const failures = results.filter(r => r.status === 'rejected');
  state.account.ordersError = failures.length ? explainError(failures[0].reason) : null;

  const map = new Map((state.account.orders || []).map(o => [o.id, o]));
  for (const o of all) if (o.id) map.set(o.id, o);
  state.account.orders = [...map.values()]
    .sort((a, b) => b.createTime - a.createTime)
    .slice(0, 300);

  const bothSides = ok.length === 2;
  const seen = new Set(state.ledger.seenOrders);
  const newFills = [];
  if (first) {
    if (bothSides) {
      for (const o of all) if (o.completed && o.id) seen.add(o.id);
      state.ledger.ordersBaselineAt = now;
      logEvent('sys', 'Base del historial C2C tomada. Las órdenes nuevas se registran solas.');
    }
  } else {
    for (const o of all) {
      if (!o.completed || !o.id || seen.has(o.id)) continue;
      seen.add(o.id);
      if (o.confirmTime && o.confirmTime < state.ledger.ordersBaselineAt - 120000) continue;
      newFills.push(o);
    }
  }
  state.ledger.seenOrders = [...seen].slice(-3000);
  if (bothSides) state.ledger.lastOrderSync = now;
  state.ledgerDirty = true;

  for (const f of newFills) applyFill(f);
  return newFills;
}

function initLedgerBalances() {
  const e = state.ledger.expected;
  if (!e) {
    state.ledger.expected = { spot: 0, funding: 0, ves: Number(state.values.ves || 0) };
    return;
  }
  if (state.ledger.balancesInit) return;
  if (!state.account.spot || !state.account.funding) return;
  e.spot = state.account.spot.total;
  e.funding = state.account.funding.total;
  if (!state.ledger.vesConfirmedAt) e.ves = Number(state.values.ves || 0);
  state.ledger.balancesInit = true;
  state.ledgerDirty = true;
  logEvent('sys', `Saldos iniciales: Spot ${fmtUsdt(e.spot)} · Funding ${fmtUsdt(e.funding)} · VES ${fmtVes(e.ves)}`);
}

function reconcile() {
  const e = state.ledger.expected;
  if (!e || !state.account.spot || !state.account.funding) return false;
  const dSpot = state.account.spot.total - e.spot;
  const dFund = state.account.funding.total - e.funding;
  const tol = 0.05;
  let dirty = false;

  if (Math.abs(dSpot) > tol || Math.abs(dFund) > tol) {
    const transferLike = Math.abs(dSpot) > tol
      && Math.abs(dFund) > tol
      && Math.abs(dSpot + dFund) <= Math.max(0.1, Math.abs(dSpot) * 0.02);
    if (transferLike) {
      logFlow('USDT', dFund, 0, 'transferencia', dFund > 0 ? 'Spot a Funding' : 'Funding a Spot');
    } else {
      if (Math.abs(dFund) > tol) logFlow('USDT', dFund, dFund, dFund > 0 ? 'entrada' : 'salida', 'Funding');
      if (Math.abs(dSpot) > tol) logFlow('USDT', dSpot, dSpot, dSpot > 0 ? 'entrada' : 'salida', 'Spot');
    }
    dirty = true;
  }
  e.spot = state.account.spot.total;
  e.funding = state.account.funding.total;
  return dirty;
}

function issueFor(ad, side, expectedPrice, ticket, requiredUsdt) {
  const issues = [];
  if (expectedPrice != null && Math.abs(ad.price - expectedPrice) > PRICE_TOL) {
    issues.push({ kind: 'price', expected: expectedPrice });
  }
  if (ticket > 0) {
    if (ad.minVes > ticket + LIMIT_TOL) issues.push({ kind: 'min', ticket });
    if (ad.maxVes > 0 && ad.maxVes < ticket - LIMIT_TOL) issues.push({ kind: 'max', ticket });
    if (requiredUsdt > 0 && ad.surplus + 0.5 < requiredUsdt) issues.push({ kind: 'surplus', requiredUsdt });
  }
  return issues;
}

function computePlan() {
  const v = state.values;
  const e = state.ledger.expected || { spot: 0, funding: 0, ves: 0 };
  const acct = state.account;
  const spotTotal = acct.spot?.total ?? 0;
  const spotFree = acct.spot?.free ?? 0;
  const fundFree = acct.funding?.free ?? 0;
  const fundFreeze = acct.funding?.freeze ?? 0;
  const fundTotal = acct.funding?.total ?? 0;
  const fundAvail = fundFree + fundFreeze;
  const ves = Math.max(0, e.ves || 0);
  const m = mid();

  let feePct = v.feePct;
  if (!state.locks.feePct) feePct = autoFeePct(v.feePct);
  const feeRate = feePct / 100;

  const bookOk = state.market.asks.length > 0
    && state.market.bids.length > 0
    && Number.isFinite(state.market.ask)
    && Number.isFinite(state.market.bid)
    && state.market.ask > 0
    && state.market.bid > 0
    && !state.market.stale;

  const ask = bookOk ? state.market.ask : null;
  const bid = bookOk ? state.market.bid : null;
  const sellPrice = bookOk ? Math.floor((ask - 0.001) * 100 + 1e-9) / 100 : null;
  const buyPrice = bookOk ? Math.ceil((bid + 0.001) * 100 - 1e-9) / 100 : null;
  const grossSpread = bookOk ? r2(sellPrice - buyPrice) : null;
  const netPerUsdt = bookOk ? r4((sellPrice - buyPrice) - feeRate * (sellPrice + buyPrice)) : null;

  const depthCapVes = bookOk ? Math.max(0, Math.min(topCapacity(state.market.asks), topCapacity(state.market.bids)) * 0.9) : 0;
  const usdtCapVes = fundAvail * (sellPrice || 0);
  const bufferGuess = state.locks.bufferMin ? v.bufferMin : Math.max(MIN_BUFFER, floorTo(ves / 2, 1000));
  const vesCap = Math.max(0, ves - bufferGuess);

  let ticket = 0;
  let mode = 'none';
  if (bookOk) {
    if (state.locks.ticketVes) {
      ticket = clamp(v.ticketVes, 0, MAX_TICKET);
      mode = 'locked';
    } else {
      const cycleCap = Math.min(usdtCapVes, vesCap, depthCapVes || Infinity);
      if (cycleCap >= MIN_TICKET) {
        ticket = floorTo(cycleCap, 1000);
        ticket = floorTo(stabilize(v.ticketVes, ticket, 0.05, 1000), 1000);
        mode = 'cycle';
      } else if (usdtCapVes >= MIN_TICKET) {
        ticket = floorTo(Math.min(MIN_TICKET, usdtCapVes, depthCapVes || Infinity), 1000);
        mode = 'needVes';
      } else if (ves > MIN_TICKET) {
        const spend = Math.max(0, ves - (state.locks.bufferMin ? v.bufferMin : MIN_BUFFER));
        const target = Math.max(MIN_TICKET, spend * 0.8);
        ticket = floorTo(Math.min(target, depthCapVes || target), 1000);
        if (state.locks.adMaxVes) ticket = Math.min(ticket, v.adMaxVes);
        ticket = floorTo(ticket, 1000);
        mode = ticket >= MIN_TICKET ? 'needUsdt' : 'none';
      } else {
        ticket = 0;
        mode = 'none';
      }
    }
  }

  if (!state.locks.ticketVes && state.locks.adMaxVes && ticket > v.adMaxVes) {
    ticket = floorTo(v.adMaxVes, 1000);
  }
  if (ticket < 0) ticket = 0;

  let bufferMin;
  if (state.locks.bufferMin) {
    bufferMin = v.bufferMin;
  } else if (mode === 'cycle' || mode === 'locked' || mode === 'needVes') {
    bufferMin = Math.max(MIN_BUFFER, floorTo(ticket, 1000));
  } else {
    bufferMin = MIN_BUFFER;
  }

  if (!state.locks.ticketVes && state.locks.bufferMin && mode === 'cycle') {
    const cap = Math.min(usdtCapVes, Math.max(0, ves - bufferMin), depthCapVes || Infinity);
    const t = floorTo(cap, 1000);
    if (t >= MIN_TICKET) {
      ticket = t;
    } else {
      ticket = 0;
      mode = 'none';
    }
  }

  let adMin;
  if (state.locks.adMinVes) {
    adMin = v.adMinVes;
  } else if (ticket >= MIN_TICKET) {
    adMin = Math.max(MIN_TICKET, floorTo(ticket * 0.2, 1000));
    adMin = floorTo(stabilize(v.adMinVes, adMin, 0.05, 1000), 1000);
  } else {
    adMin = MIN_TICKET;
  }

  let adMax;
  if (state.locks.adMaxVes) {
    adMax = v.adMaxVes;
  } else if (ticket >= MIN_TICKET) {
    const cap = depthCapVes > 0 ? depthCapVes : ticket;
    const vesRoom = Math.max(0, ves - bufferMin);
    adMax = Math.max(adMin, floorTo(Math.min(ticket, cap, vesRoom), 1000));
    adMax = Math.floor(stabilize(v.adMaxVes, adMax, 0.05, 1000) / 1000) * 1000;
  } else {
    adMax = Math.max(50000, floorTo(ticket, 1000));
  }
  if (adMax < adMin) adMax = adMin;

  let spreadTarget = v.spreadTarget;
  if (!state.locks.spreadTarget) spreadTarget = autoSpreadTarget(v.spreadTarget, netPerUsdt);

  const usdtPerSell = sellPrice ? ticket / sellPrice : 0;
  const usdtPerBuy = buyPrice ? ticket / buyPrice : 0;
  const ordersActive = bookOk && ticket >= MIN_TICKET;
  const adMaxOrder = ordersActive ? Math.max(ticket, adMax) : 0;
  const sellAdUsdt = adMaxOrder > 0 && sellPrice > 0 ? ceilTo(adMaxOrder / sellPrice, 0.01) : 0;
  const buyAdUsdt = adMaxOrder > 0 && buyPrice > 0 ? ceilTo(adMaxOrder / buyPrice, 0.01) : 0;
  const usdtNeed = ordersActive ? ceilTo(sellAdUsdt * (1 + feeRate), 0.01) : 0;
  const vesNeed = bufferMin + (ordersActive ? adMaxOrder : 0);
  const grossPerTurnVes = bookOk ? r2((sellPrice - buyPrice) * usdtPerSell) : 0;
  const feeSellVes = bookOk ? feeRate * ticket : 0;
  const feeBuyVes = bookOk ? feeRate * ticket : 0;
  const feePerTurnVes = feeSellVes + feeBuyVes;
  const netPerTurnVes = grossPerTurnVes - feePerTurnVes;
  const feePerTurnUsdt = m > 0 ? feePerTurnVes / m : 0;
  const netPerTurnUsdt = m > 0 ? netPerTurnVes / m : 0;
  const spreadPct = bookOk && sellPrice > 0 ? (grossSpread / sellPrice) * 100 : null;

  if (bookOk) {
    if (!state.locks.ticketVes) v.ticketVes = ticket;
    if (!state.locks.bufferMin) v.bufferMin = bufferMin;
    if (!state.locks.adMinVes) v.adMinVes = adMin;
    if (!state.locks.adMaxVes) v.adMaxVes = adMax;
    if (!state.locks.spreadTarget) v.spreadTarget = spreadTarget;
  }
  if (!state.locks.feePct) v.feePct = feePct;
  v.ves = ves;

  const hash = propHash({ sellPrice, buyPrice, ticket, adMin, adMax });
  const ack = ackValid({ sellPrice, buyPrice, adMin, adMax, ticket });
  const adsReadable = state.account.adsReadable || state.demo;
  const active = activeAds();
  const sellAd = active.find(a => a.tradeType === 'SELL') || null;
  const buyAd = active.find(a => a.tradeType === 'BUY') || null;
  const sellIssues = adsReadable && sellAd && bookOk
    ? issueFor(sellAd, 'SELL', sellPrice, ticket, sellAdUsdt)
    : [];
  const buyIssues = adsReadable && buyAd && bookOk
    ? issueFor(buyAd, 'BUY', buyPrice, ticket, buyAdUsdt)
    : [];

  const checks = [];
  const addCheck = (id, label, ok, detail) => checks.push({ id, label, ok: !!ok, detail, at: Date.now() });

  addCheck('libro', 'Libro P2P', bookOk,
    bookOk ? `ask ${ask.toFixed(2)} / bid ${bid.toFixed(2)}` : (state.market.error || 'sin datos'));

  const spotOk = state.demo || (!!acct.spot && !acct.spotError);
  addCheck('spot', 'Spot', spotOk,
    acct.spot ? `${fmtUsdt(acct.spot.total)} USDT` : (acct.spotError || 'sin datos'));

  const fundOk = state.demo || (!!acct.funding && !acct.fundingError);
  addCheck('funding', 'Funding', fundOk,
    acct.funding
      ? `${fmtUsdt(acct.funding.free)} libre / ${fmtUsdt(acct.funding.freeze)} congelado`
      : (acct.fundingError || 'sin datos'));

  const ordersOk = state.demo || !acct.ordersError;
  addCheck('ordenes', 'Historial C2C', ordersOk,
    acct.ordersError || `${acct.orders.length} órdenes leídas`);

  addCheck('anuncios', 'Anuncios',
    adsReadable || ack,
    adsReadable
      ? `${active.length} activos`
      : ack ? 'verificación manual' : (acct.adsError || 'no leídos'));

  const ventaOk = adsReadable ? (!!sellAd && sellIssues.length === 0) : ack;
  const compraOk = adsReadable ? (!!buyAd && buyIssues.length === 0) : ack;
  const sellDetail = !adsReadable
    ? (ack ? 'verificación manual' : 'no leídos')
    : !sellAd
      ? 'sin anuncio activo'
      : sellIssues.length
        ? `${sellIssues.length} ajuste${sellIssues.length === 1 ? '' : 's'} pendiente${sellIssues.length === 1 ? '' : 's'}`
        : `OK ${sellAd.price.toFixed(2)} · ${fmtVes(sellAd.minVes)}-${fmtVes(sellAd.maxVes)} VES`;
  const buyDetail = !adsReadable
    ? (ack ? 'verificación manual' : 'no leídos')
    : !buyAd
      ? 'sin anuncio activo'
      : buyIssues.length
        ? `${buyIssues.length} ajuste${buyIssues.length === 1 ? '' : 's'} pendiente${buyIssues.length === 1 ? '' : 's'}`
        : `OK ${buyAd.price.toFixed(2)} · ${fmtVes(buyAd.minVes)}-${fmtVes(buyAd.maxVes)} VES`;
  addCheck('venta', 'Anuncio venta', ventaOk, sellDetail);
  addCheck('compra', 'Anuncio compra', compraOk, buyDetail);

  const colchonOk = ves + 0.5 >= vesNeed;
  addCheck('colchon', 'Colchón', colchonOk, `${fmtVes(ves)} / ${fmtVes(vesNeed)} VES`);

  const usdtOk = ordersActive && fundAvail + 0.001 >= usdtNeed;
  addCheck('usdt', 'USDT operativo', usdtOk,
    ordersActive
      ? `${fmtUsdt(fundAvail)} (${fmtUsdt(fundFree)} libre) / ${fmtUsdt(usdtNeed)} USDT`
      : 'sin ticket activo');

  const limitesOk = !bookOk
    ? false
    : adMax + LIMIT_TOL >= ticket && adMin <= ticket + LIMIT_TOL;
  addCheck('limites', 'Límites del plan', limitesOk,
    bookOk
      ? ticket > 0
        ? `anuncio ${fmtVes(adMin)}-${fmtVes(adMax)} / ticket ${fmtVes(ticket)} VES`
        : 'sin ticket todavía'
      : 'sin libro');

  const liquidezOk = bookOk && ticket >= MIN_TICKET && limitesOk;
  addCheck('liquidez', 'Ticket', liquidezOk,
    ticket > 0 ? `${fmtVes(ticket)} VES` : 'sin fondos suficientes');

  const margenOk = netPerUsdt != null && netPerUsdt > 0.001 && netPerUsdt + 0.001 >= spreadTarget;
  addCheck('margen', 'Margen',
    margenOk,
    netPerUsdt != null
      ? `neto ${netPerUsdt.toFixed(2)} / objetivo ${spreadTarget.toFixed(2)} VES por USDT`
      : 'sin libro');

  let phase = 'CICLO';
  let headline = '';

  const noCreds = !state.demo && !hasCreds();
  const canMoveSpot = spotFree >= Math.max(0, usdtNeed - fundAvail) && spotFree > 0;

  if (noCreds) {
    phase = 'CONECTAR';
    headline = 'Cargá tus claves API de Binance. Solo lectura, sin permisos de trading.';
  } else if (!bookOk) {
    phase = 'SIN_MERCADO';
    headline = 'No hay libro P2P de Banco de Venezuela. Reintentando.';
  } else if (!fundOk) {
    phase = 'SIN_DATOS';
    headline = 'No pude leer el Funding: ' + (acct.fundingError || 'error');
  } else if (!adsReadable && !ack) {
    phase = 'VERIFICAR';
    headline = 'No puedo leer tus anuncios. Pegá la cookie o confirmá que ya coinciden con la propuesta.';
  } else if (adsReadable && (!ventaOk || !compraOk)) {
    phase = 'CORREGIR';
    headline = 'Tus anuncios no están en el precio o los límites óptimos. Corregí los pasos.';
  } else if (!limitesOk) {
    phase = 'CORREGIR';
    headline = 'Los límites del anuncio no permiten una vuelta completa. Subí el máximo o bajá el ticket.';
  } else if (!liquidezOk) {
    phase = 'FALTAN_FONDOS';
    headline = `Con tus saldos no alcanza para una vuelta de ${fmtVes(MIN_TICKET)} VES.`;
  } else if (!colchonOk) {
    const needVes = Math.max(0, vesNeed - ves);
    const targetVes = Math.max(needVes, adMin);
    const sellUsdt = sellPrice > 0 ? Math.min(fundAvail, targetVes / sellPrice) : 0;
    phase = 'ARMAR_COLCHON';
    headline = `Vendé ${fmtUsdt(sellUsdt)} USDT para llegar al colchón de ${fmtVes(bufferMin)} VES. No compres todavía.`;
  } else if (!usdtOk) {
    const gap = Math.max(0, usdtNeed - fundAvail);
    if (canMoveSpot) {
      phase = 'MOVER_SPOT';
      headline = `Transferí ${fmtUsdt(Math.min(gap, spotFree))} USDT de Spot a Funding.`;
    } else {
      phase = 'ARMAR_USDT';
      headline = `Publicá una compra de ${fmtUsdt(gap)} USDT a ${buyPrice.toFixed(2)}.`;
    }
  } else if (netPerUsdt == null || netPerUsdt <= 0.001) {
    phase = 'SIN_MARGEN';
    headline = `El spread no cubre las comisiones: neto ${netPerUsdt == null ? '-' : netPerUsdt.toFixed(2)} VES/USDT. No publiques.`;
  } else if (netPerUsdt + 0.001 < spreadTarget) {
    phase = 'SIN_MARGEN';
    headline = `Neto ${netPerUsdt.toFixed(2)} VES/USDT; objetivo ${spreadTarget.toFixed(2)}. Esperá o bajá el objetivo.`;
  } else {
    phase = 'CICLO';
    headline = `Ciclo listo: vendé a ${sellPrice.toFixed(2)} y comprá a ${buyPrice.toFixed(2)}. Neto ${netPerTurnVes.toFixed(0)} VES por vuelta.`;
  }

  const steps = [];
  const push = (severity, title, detail, id) => steps.push({ n: steps.length + 1, severity, title, detail, id });

  if (noCreds) {
    push('critical', 'Conectar Binance',
      'Tocá Configuración y cargá la API key y el secret. En Binance alcanza con habilitar lectura; no des permiso de trading ni de retiro.',
      'claves');
  }
  if (!bookOk) {
    push('critical', 'Libro P2P sin datos', state.market.error || 'No pude leer el libro de Banco de Venezuela.', 'libro');
  }
  if (!fundOk && !noCreds) {
    push('critical', 'No pude leer Funding',
      (acct.fundingError || 'Error') + '. Revisá que la clave tenga lectura habilitada y la IP permitida.',
      'funding');
  }
  if (!spotOk && !noCreds) {
    push('warn', 'No pude leer Spot',
      (acct.spotError || 'Error') + '. El ciclo puede seguir con Funding, pero no puedo verificar transferencias desde Spot.',
      'spot');
  }
  if (!ordersOk && !noCreds) {
    push('warn', 'No pude leer el historial C2C',
      (acct.ordersError || 'Error') + '. El registro de entradas y salidas puede quedar incompleto.',
      'ordenes');
  }

  if (!adsReadable && !ack) {
    push('critical', 'Verificar anuncios',
      'No puedo leer tus anuncios de Binance. Pegá la cookie de p2p.binance.com en Configuración, o confirmá manualmente que ya coinciden con la propuesta.',
      'adsRead');
  } else if (!adsReadable && ack) {
    push('warn', 'Verificación manual de anuncios',
      'Confirmaste que los anuncios coinciden. Si el plan cambia, tengo que pedirte otra confirmación.',
      'adsAck');
  }

  if (adsReadable || ack) {
    const adStep = (ad, issue, side) => {
      const isSell = side === 'SELL';
      const label = isSell ? 'venta' : 'compra';
      const target = isSell ? sellPrice : buyPrice;
      const best = isSell ? ask : bid;
      if (issue.kind === 'price') {
        const up = target > ad.price;
        const noFill = isSell ? ad.price > ask : ad.price < bid;
        push(noFill ? 'critical' : 'warn',
          `Anuncio de ${label}: ${up ? 'subilo' : 'bajalo'} a ${target.toFixed(2)}`,
          `Está en ${ad.price.toFixed(2)}. El mejor ${isSell ? 'ask' : 'bid'} es ${best.toFixed(2)}. Para ${isSell ? 'vender primero' : 'comprar primero'}, ponelo en ${target.toFixed(2)}.${noFill ? ` Así no te van a ${isSell ? 'comprar' : 'vender'}.` : ''}`,
          `ad${side}Price`);
      } else if (issue.kind === 'min') {
        push('warn', `Anuncio de ${label}: bajá el mínimo`,
          `El mínimo es ${fmtVes(ad.minVes)} VES y tu ticket es ${fmtVes(ticket)} VES. Ponelo en ${fmtVes(Math.min(adMin, ticket))} VES.`,
          `ad${side}Min`);
      } else if (issue.kind === 'max') {
        push('warn', `Anuncio de ${label}: subí el máximo`,
          `El máximo es ${fmtVes(ad.maxVes)} VES y tu ticket es ${fmtVes(ticket)} VES. Ponelo en ${fmtVes(Math.max(adMax, ticket))} VES.`,
          `ad${side}Max`);
      } else if (issue.kind === 'surplus') {
        push('warn', `Anuncio de ${label}: subí la cantidad`,
          `Tenés ${fmtUsdt(ad.surplus)} USDT y una vuelta usa ${fmtUsdt(issue.requiredUsdt)} USDT. Subila a ${fmtUsdt(issue.requiredUsdt)} USDT.`,
          `ad${side}Qty`);
      }
    };
    if (adsReadable && bookOk && sellPrice != null) {
      if (!sellAd) {
        push('action', 'Publicá el anuncio de VENTA',
          `${fmtUsdt(sellAdUsdt)} USDT a ${sellPrice.toFixed(2)} VES. Mín ${fmtVes(adMin)} VES, máx ${fmtVes(adMax)} VES, Banco de Venezuela, 15 min.`,
          'adSellNew');
      } else {
        for (const issue of sellIssues) adStep(sellAd, issue, 'SELL');
      }
      if (!buyAd) {
        push('action', 'Publicá el anuncio de COMPRA',
          `${fmtUsdt(buyAdUsdt)} USDT a ${buyPrice.toFixed(2)} VES. Mín ${fmtVes(adMin)} VES, máx ${fmtVes(adMax)} VES, Banco de Venezuela, 15 min.`,
          'adBuyNew');
      } else {
        for (const issue of buyIssues) adStep(buyAd, issue, 'BUY');
      }
    }
  }

  if (!limitesOk && bookOk) {
    push('warn', 'Límites del anuncio incompatibles',
      `El máximo es ${fmtVes(adMax)} VES y el ticket es ${fmtVes(ticket)} VES. Para una vuelta completa, el máximo debe ser al menos el ticket y el mínimo no puede superarlo. Subí el máximo, bajá el ticket, o desbloqueá para que se ajusten.`,
      'limites');
  }

  if (bookOk && ticket < MIN_TICKET) {
    push('critical', 'Faltan fondos para una vuelta',
      `El ticket mínimo es ${fmtVes(MIN_TICKET)} VES. Con tus saldos el ticket es ${fmtVes(ticket)} VES. Agregá USDT o VES, o vendé/compra para armar el ciclo.`,
      'liquidez');
  }

  if (!colchonOk && bookOk && sellPrice && ordersActive) {
    const needVes = Math.max(0, vesNeed - ves);
    const targetVes = Math.max(needVes, adMin);
    const usdtToSell = Math.min(fundAvail, targetVes / sellPrice);
    push('action', `Vendé ${fmtUsdt(usdtToSell)} USDT`,
      `Publicá la venta a ${sellPrice.toFixed(2)}. Necesitás ${fmtVes(needVes)} VES para el colchón de ${fmtVes(bufferMin)} + una orden máxima de ${fmtVes(adMaxOrder)}. No compres hasta que entre la plata.`,
      'colchon');
  }

  if (!usdtOk && bookOk) {
    const gap = Math.max(0, usdtNeed - fundAvail);
    if (canMoveSpot) {
      push('action', `Transferí ${fmtUsdt(Math.min(gap, spotFree))} USDT de Spot a Funding`,
        'Binance → Billetera → Spot → Transferir a Funding. Se verifica solo en el próximo tick.',
        'moverSpot');
    } else {
      push('action', `Comprá ${fmtUsdt(gap)} USDT`,
        `Publicá la compra a ${buyPrice.toFixed(2)}. Gastás ~${fmtVes(gap * buyPrice)} VES.`,
        'comprarUsdt');
    }
  }

  if (bookOk && netPerUsdt != null) {
    if (netPerUsdt <= 0.001) {
      push('critical', 'Las comisiones se comen el margen',
        `Bruto ${grossSpread.toFixed(2)} VES/USDT; comisión ${feePct.toFixed(2)}% por lado. Neto ${netPerUsdt.toFixed(2)}. No publiques hasta que el spread suba.`,
        'margenCero');
    } else if (netPerUsdt + 0.001 < spreadTarget) {
      push('action', 'Esperá',
        `Neto ${netPerUsdt.toFixed(2)} VES/USDT y objetivo ${spreadTarget.toFixed(2)}. No publiques a pérdida. Si querés operar igual, desbloqueá y bajá el objetivo.`,
        'esperar');
    }
  }

  if (phase === 'CICLO') {
    push('ok', 'Todo verificado',
      `Vendé a ${sellPrice.toFixed(2)}, comprá a ${buyPrice.toFixed(2)}. Neto ${fmtVes(netPerTurnVes)} VES por vuelta de ${fmtVes(ticket)} VES.${!adsReadable && ack ? ' Anuncios con verificación manual.' : ''}`,
      'cicloOk');
  }

  if (!state.session || !state.session.startedAt) {
    push('info', 'Iniciá la jornada',
      'Cuando los saldos estén reconciliados, tocá Iniciar jornada. Ese es el punto de partida para medir la ganancia real.',
      'jornada');
  }

  const autoInfo = {
    ticketVes: {
      auto: !state.locks.ticketVes,
      value: ticket,
      reason: state.locks.ticketVes
        ? 'Fijo por vos'
        : mode === 'cycle'
          ? `Saldos y profundidad: ${fmtVes(depthCapVes)} VES de libro`
          : mode === 'needVes'
            ? 'Necesitás VES: vender USDT primero'
            : mode === 'needUsdt'
              ? 'Necesitás USDT: compra inicial'
              : 'Sin fondos suficientes',
    },
    bufferMin: {
      auto: !state.locks.bufferMin,
      value: bufferMin,
      reason: state.locks.bufferMin ? 'Fijo por vos' : (mode === 'cycle' || mode === 'needVes' ? `Una vuelta de ${fmtVes(ticket)}` : 'Mínimo operativo'),
    },
    adMinVes: {
      auto: !state.locks.adMinVes,
      value: adMin,
      reason: state.locks.adMinVes ? 'Fijo por vos' : '20% del ticket',
    },
    adMaxVes: {
      auto: !state.locks.adMaxVes,
      value: adMax,
      reason: state.locks.adMaxVes ? 'Fijo por vos' : `Una vuelta, el VES disponible, tope ${fmtVes(depthCapVes)} VES`,
    },
    spreadTarget: {
      auto: !state.locks.spreadTarget,
      value: spreadTarget,
      reason: state.locks.spreadTarget
        ? 'Fijo por vos'
        : state.history.length >= 12
          ? `Percentil 30 de ${Math.min(state.history.length, 240)} lecturas`
          : 'Margen actual con margen de espera; se afina con el historial',
    },
    feePct: {
      auto: !state.locks.feePct,
      value: feePct,
      reason: state.locks.feePct
        ? 'Fijo por vos'
        : (state.account.orders || []).some(o => o.commission > 0)
          ? 'Detectada en tus órdenes'
          : 'Estimada; se ajusta con tus órdenes',
    },
  };

  const proposal = {
    sellPrice,
    buyPrice,
    grossSpread,
    netPerUsdt,
    netPerTurnVes,
    netPerTurnUsdt,
    ticket,
    bufferMin,
    adMin,
    adMax,
    adMaxOrder,
    usdtNeed,
    vesNeed,
    sellAdUsdt,
    buyAdUsdt,
    sellAdVes: adMaxOrder,
    buyAdVes: adMaxOrder,
    mode,
    hash,
    ack: ack,
  };

  const fees = {
    feePct,
    feeRate,
    grossPerTurnVes,
    feeSellVes: r2(feeSellVes),
    feeBuyVes: r2(feeBuyVes),
    feePerTurnVes: r2(feePerTurnVes),
    feePerTurnUsdt: r4(feePerTurnUsdt),
    netPerTurnVes: r2(netPerTurnVes),
    netPerTurnUsdt: r4(netPerTurnUsdt),
  };

  const balances = {
    ves,
    spot: spotTotal,
    spotFree,
    funding: fundTotal,
    fundingFree: fundFree,
    fundingFreeze: fundFreeze,
    fundingAvail: fundAvail,
    totalUsdt: spotTotal + fundTotal,
    equity: spotTotal + fundTotal + (m > 0 ? ves / m : 0),
    bufferMin,
    ticket,
    usdtPerSell,
    usdtPerBuy,
    depthCapVes,
    mode,
  };

  const opportunities = bookOk
    ? [{ ask, bid, spread: r2(ask - bid), capacityVes: depthCapVes }]
    : [];

  return {
    phase,
    headline,
    checks,
    steps,
    prices: {
      ask,
      bid,
      sellPrice,
      buyPrice,
      grossSpread,
      netSpread: netPerUsdt,
      spreadPct: spreadPct == null ? null : r2(spreadPct),
      spreadTarget,
      bookOk,
      updated: state.market.at,
    },
    fees,
    balances,
    auto: autoInfo,
    proposal,
    ads: {
      readable: adsReadable,
      error: acct.adsError,
      sellAd,
      buyAd,
      sellIssues,
      buyIssues,
    },
    opportunities,
    session: sessionSummary(),
    projection: {
      perTurnVes: r2(netPerTurnVes),
      perTurnUsdt: r4(netPerTurnUsdt),
      tenTurnsVes: r2(netPerTurnVes * 10),
      tenTurnsUsdt: r4(netPerTurnUsdt * 10),
    },
    missing: [],
  };
}

function sessionSummary() {
  const s = state.session;
  if (!s || !s.startedAt) return { active: false };
  const e = state.ledger.expected || { spot: 0, funding: 0, ves: 0 };
  const m = mid();
  const spot = state.account.spot?.total ?? 0;
  const funding = state.account.funding?.total ?? 0;
  const equity = spot + funding + (m > 0 ? e.ves / m : 0);
  const flows = state.ledger.flows.slice(s.flowIndex || 0);
  const external = flows
    .filter(f => f.kind !== 'transferencia')
    .reduce((a, f) => a + (Number(f.usdtValue) || 0), 0);
  const pnlUsdt = equity - (s.baseline?.equity || 0) - external;
  const pnlVes = m > 0 ? pnlUsdt * m : null;
  const pnlPct = s.baseline?.equity > 0 ? (pnlUsdt / s.baseline.equity) * 100 : null;
  const fills = state.ledger.fills.slice(s.fillIndex || 0);
  const sells = fills.filter(f => f.tradeType === 'SELL');
  const buys = fills.filter(f => f.tradeType === 'BUY');
  const sum = (arr, k) => arr.reduce((a, f) => a + (Number(f[k]) || 0), 0);
  const sellUsdt = sum(sells, 'amount');
  const buyUsdt = sum(buys, 'amount');
  const sellVes = sum(sells, 'totalPrice');
  const buyVes = sum(buys, 'totalPrice');
  const commission = sum(fills, 'commission');
  const avgSell = sellUsdt > 0 ? sellVes / sellUsdt : null;
  const avgBuy = buyUsdt > 0 ? buyVes / buyUsdt : null;
  return {
    active: !!s.active,
    startedAt: s.startedAt,
    closedAt: s.closedAt,
    closeReason: s.closeReason,
    durationMs: (s.closedAt || Date.now()) - s.startedAt,
    start: s.baseline,
    now: { ves: e.ves, spot, funding, totalUsdt: spot + funding, equity, mid: m },
    pnlUsdt: r4(pnlUsdt),
    pnlVes: pnlVes == null ? null : r2(pnlVes),
    pnlPct: pnlPct == null ? null : r2(pnlPct),
    orders: fills.length,
    sellCount: sells.length,
    buyCount: buys.length,
    sellUsdt: r2(sellUsdt),
    buyUsdt: r2(buyUsdt),
    sellVes: r2(sellVes),
    buyVes: r2(buyVes),
    volumeUsdt: r2(sellUsdt + buyUsdt),
    avgSell: avgSell == null ? null : r2(avgSell),
    avgBuy: avgBuy == null ? null : r2(avgBuy),
    realizedSpread: avgSell != null && avgBuy != null ? r2(avgSell - avgBuy) : null,
    turns: r2(Math.min(sellUsdt, buyUsdt)),
    commission: r4(commission),
    externalFlows: r4(external),
    fills: fills.slice(-10).reverse(),
  };
}

function autoCloseSession() {
  const s = state.session;
  if (!s || !s.active) return false;
  if (!(state.account.adsReadable || state.demo)) return false;
  const acts = activeAds();
  if (acts.length) {
    s.sawAds = true;
    s.emptyTicks = 0;
  } else if (s.sawAds) {
    s.emptyTicks = Number(s.emptyTicks || 0) + 1;
  }
  if (s.sawAds && Number(s.emptyTicks || 0) >= 6 && Date.now() - s.startedAt > 180000) {
    s.active = false;
    s.closedAt = Date.now();
    s.closeReason = 'anuncios desactivados';
    saveSession();
    logEvent('phase', 'Jornada cerrada sola: los anuncios se desactivaron');
    return true;
  }
  return false;
}

function logTransitions(checks) {
  for (const c of checks) {
    const prev = state.lastChecks[c.id];
    if (prev === undefined) {
      state.lastChecks[c.id] = c.ok;
      continue;
    }
    if (!prev && c.ok) logEvent('ok', 'Verificado: ' + c.label);
    if (prev && !c.ok) logEvent('warn', 'Pendiente: ' + c.label);
    state.lastChecks[c.id] = c.ok;
  }
}

function maybeSaveInputs() {
  const snap = JSON.stringify({ values: state.values, locks: state.locks });
  if (snap !== state.lastInputsSnap && Date.now() - state.lastSave > 10000) {
    saveInputs();
    state.lastInputsSnap = snap;
    state.lastSave = Date.now();
  }
}

function refreshPlan() {
  state.plan = computePlan();
  return state.plan;
}

export async function tick(force = false) {
  if (state.busy) return getState();
  state.busy = true;
  try {
    state.tickNo++;
    await fetchMarket();
    await fetchAccount(force);
    const newFills = await syncOrders(force);
    if (newFills.length) await fetchBalances();
    initLedgerBalances();
    if (reconcile()) state.ledgerDirty = true;
    const plan = refreshPlan();
    if (plan.prices.bookOk) {
      state.history.push({
        t: Date.now(),
        ask: plan.prices.ask,
        bid: plan.prices.bid,
        sell: plan.prices.sellPrice,
        buy: plan.prices.buyPrice,
        gross: plan.prices.grossSpread,
        net: plan.prices.netSpread,
        target: plan.prices.spreadTarget,
      });
      if (state.history.length > 240) state.history.shift();
    }
    logTransitions(plan.checks);
    if (autoCloseSession()) refreshPlan();
    maybeSaveInputs();
    if (state.ledgerDirty) {
      saveLedger();
      state.ledgerDirty = false;
    }
  } catch (e) {
    logEvent('error', 'Tick: ' + e.message);
  } finally {
    state.busy = false;
  }
  return getState();
}

export function getState() {
  if (!state.plan) state.plan = computePlan();
  const plan = state.plan;
  const account = state.account;
  return {
    now: Date.now(),
    tickNo: state.tickNo,
    demo: state.demo,
    phase: plan.phase,
    headline: plan.headline,
    checks: plan.checks,
    steps: plan.steps,
    prices: plan.prices,
    fees: plan.fees,
    balances: plan.balances,
    auto: plan.auto,
    proposal: plan.proposal,
    ads: plan.ads,
    opportunities: plan.opportunities,
    session: plan.session,
    projection: plan.projection,
    inputs: { ...state.values },
    locks: { ...state.locks },
    market: {
      ask: state.market.ask,
      bid: state.market.bid,
      asks: state.market.asks.slice(0, 8),
      bids: state.market.bids.slice(0, 8),
      at: state.market.at,
      stale: state.market.stale,
      error: state.market.error,
    },
    account: {
      spot: account.spot,
      funding: account.funding,
      adsReadable: account.adsReadable,
      adsError: account.adsError,
      spotError: account.spotError,
      fundingError: account.fundingError,
      ordersError: account.ordersError,
      updated: account.updated,
      balancesAt: account.balancesAt,
    },
    orders: (account.orders || []).slice(0, 30),
    flows: state.ledger.flows.slice(-20).reverse(),
    fills: state.ledger.fills.slice(-20).reverse(),
    history: state.history.slice(-150),
    events: state.events.slice(0, 80),
    credentials: {
      hasKey: !!state.credentials.apiKey,
      hasSecret: !!state.credentials.apiSecret,
      hasCookie: !!state.credentials.p2pCookie,
    },
  };
}

export function setInputs(payload = {}) {
  const values = payload.values || {};
  const locks = payload.locks || {};
  for (const k of LOCKABLE) {
    if (typeof locks[k] === 'boolean') state.locks[k] = locks[k];
    const n = Number(values[k]);
    if (Number.isFinite(n) && n >= 0 && state.locks[k]) {
      state.values[k] = n;
    }
  }
  state.values.ticketVes = clamp(state.values.ticketVes, 0, MAX_TICKET);
  state.values.bufferMin = clamp(state.values.bufferMin, 0, MAX_TICKET);
  state.values.adMinVes = clamp(state.values.adMinVes, 0, MAX_TICKET);
  state.values.adMaxVes = clamp(state.values.adMaxVes, state.values.adMinVes, MAX_TICKET);
  state.values.feePct = clamp(state.values.feePct, 0, 5);
  state.values.spreadTarget = clamp(state.values.spreadTarget, 0, 100);
  saveInputs();
  state.lastInputsSnap = JSON.stringify({ values: state.values, locks: state.locks });
  state.lastSave = Date.now();
  logEvent('cfg', 'Datos del plan actualizados');
  refreshPlan();
  return getState();
}

export function reconcileVes(real) {
  const n = Number(real);
  if (!Number.isFinite(n) || n < 0) return getState();
  const e = state.ledger.expected;
  if (!e) return getState();
  const diff = n - e.ves;
  if (Math.abs(diff) >= 1) {
    const m = mid();
    logFlow('VES', diff, m > 0 ? diff / m : 0, diff > 0 ? 'entrada' : 'salida', 'Ajuste BDV');
  }
  e.ves = n;
  state.values.ves = n;
  state.ledger.vesConfirmedAt = Date.now();
  state.ledgerDirty = true;
  saveLedger();
  logEvent('cfg', `Saldo VES reconciliado: ${fmtVes(n)} VES${Math.abs(diff) >= 1 ? '' : ' (sin cambios)'}`);
  refreshPlan();
  return getState();
}

export async function startSession() {
  if (state.session?.active) return { ok: false, error: 'La jornada ya está activa' };
  if (!state.demo && !state.account.funding) {
    return { ok: false, error: 'Primero conectá Binance y esperá que lea el Funding' };
  }
  if (!state.demo && !(state.ledger.expected?.ves > 0)) {
    return { ok: false, error: 'Primero cargá el saldo real de BDV en VES y reconciliá' };
  }
  const e = state.ledger.expected || { spot: 0, funding: 0, ves: state.values.ves };
  const m = mid();
  const spot = state.account.spot?.total ?? 0;
  const funding = state.account.funding?.total ?? 0;
  const equity = spot + funding + (m > 0 ? e.ves / m : 0);
  state.session = {
    active: true,
    startedAt: Date.now(),
    closedAt: null,
    closeReason: null,
    baseline: { ves: e.ves, spot, funding, equity, mid: m },
    flowIndex: state.ledger.flows.length,
    fillIndex: state.ledger.fills.length,
    sawAds: activeAds().length > 0,
    emptyTicks: 0,
  };
  saveSession();
  logEvent('phase', `Jornada iniciada: ${fmtUsdt(spot + funding)} USDT + ${fmtVes(e.ves)} VES`);
  refreshPlan();
  return { ok: true, ...getState() };
}

export function stopSession(reason = 'manual') {
  const s = state.session;
  if (!s || !s.active) return { ok: false, error: 'No hay jornada activa' };
  s.active = false;
  s.closedAt = Date.now();
  s.closeReason = reason;
  saveSession();
  logEvent('phase', `Jornada cerrada: ${reason}`);
  refreshPlan();
  return { ok: true, ...getState() };
}

export function saveCredentials(payload = {}) {
  let changed = false;
  if (payload.clear) {
    state.credentials = { apiKey: '', apiSecret: '', p2pCookie: '' };
    saveCredentialsFile();
    logEvent('cfg', 'Claves API borradas');
    return { ok: true };
  }
  if (typeof payload.apiKey === 'string' && payload.apiKey.trim() && !payload.apiKey.includes('•')) {
    state.credentials.apiKey = payload.apiKey.trim();
    changed = true;
  }
  if (typeof payload.apiSecret === 'string' && payload.apiSecret.trim() && !payload.apiSecret.includes('•')) {
    state.credentials.apiSecret = payload.apiSecret.trim();
    changed = true;
  }
  if (typeof payload.p2pCookie === 'string' && payload.p2pCookie.trim()) {
    state.credentials.p2pCookie = payload.p2pCookie.trim();
    changed = true;
  }
  if (payload.clearCookie) {
    state.credentials.p2pCookie = '';
    changed = true;
  }
  if (changed) {
    saveCredentialsFile();
    state.account.spotError = null;
    state.account.fundingError = null;
    state.account.ordersError = null;
    logEvent('cfg', 'Claves API actualizadas');
  }
  refreshPlan();
  return { ok: true, changed };
}

function saveCredentialsFile() {
  writeJson(FILES.credentials, state.credentials);
}

export async function testNow() {
  if (state.demo) {
    return {
      ok: true,
      demo: true,
      spot: { ok: true, free: 356, locked: 0 },
      funding: { ok: true, free: 728.61130498, freeze: 0 },
      c2c: { ok: true, count: 0 },
      ads: { ok: true, count: state.account.ads.length },
    };
  }
  const res = await bx.testCredentials(state.credentials, state.credentials.p2pCookie);
  return { ok: true, demo: false, ...res };
}

export function verifyAck() {
  const plan = state.plan || refreshPlan();
  const p = plan.proposal;
  if (!p || p.sellPrice == null || p.buyPrice == null) return getState();
  state.manualAck = {
    at: Date.now(),
    values: { sellPrice: p.sellPrice, buyPrice: p.buyPrice, adMin: p.adMin, adMax: p.adMax, ticket: p.ticket },
  };
  logEvent('cfg', 'Confirmación manual de anuncios registrada');
  refreshPlan();
  return getState();
}

export function demoApply() {
  if (!state.demo) return { ok: false, error: 'Solo en modo demo' };
  const p = state.plan?.proposal;
  if (!p || !p.sellPrice || !p.buyPrice) return { ok: false, error: 'Sin plan todavía' };
  state.account.ads = state.account.ads.map(a => {
    const usdt = a.tradeType === 'SELL' ? p.sellAdUsdt : p.buyAdUsdt;
    return {
      ...a,
      price: a.tradeType === 'SELL' ? p.sellPrice : p.buyPrice,
      minVes: p.adMin,
      maxVes: p.adMax,
      surplus: usdt,
      initAmount: usdt,
      status: 3,
    };
  });
  state.account.adsReadable = true;
  state.account.adsError = null;
  logEvent('cfg', 'Demo: anuncios actualizados al plan');
  refreshPlan();
  return { ok: true, ...getState() };
}

export function resetValues() {
  const ves = state.values.ves;
  state.values = { ...DEFAULT_VALUES, ves };
  state.locks = { ...DEFAULT_LOCKS };
  saveInputs();
  state.lastInputsSnap = JSON.stringify({ values: state.values, locks: state.locks });
  state.lastSave = Date.now();
  logEvent('cfg', 'Valores restaurados; VES se mantiene');
  refreshPlan();
  return getState();
}

export function getConfig() {
  return { host: config.host, port: config.port, demo: state.demo };
}

