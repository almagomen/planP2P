import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as bx from './binance';
import {
  clamp,
  computeMethodSnapshot,
  computeStrategyPlan,
  fmtUsdt,
  fmtVes,
  MAX_TICKET,
  MIN_TICKET,
  r2,
  r4,
  selectBestBankPair,
  type ComputedPlanResult,
} from './strategy';
import type {
  AdControlMode,
  AdSide,
  ApiRestrictions,
  AppState,
  BinanceAdStatus,
  BookAd,
  EventItem,
  FundingBalance,
  HistoryPoint,
  LedgerFlow,
  MethodMarketSnapshot,
  OperatingBankMode,
  OrderRecord,
  OwnAd,
  PaymentMethodId,
  PlanInputs,
  PlanLocks,
  SessionSummary,
  SpotBalance,
  StrategyProfile,
  WalletAsset,
  WindDownTarget,
} from '../shared/types';

const PAYMENT_METHODS: Array<{ id: PaymentMethodId; label: string; payType: string | null }> = [
  { id: 'ALL', label: 'Mercado General', payType: null },
  { id: 'BancoDeVenezuela', label: 'Banco de Venezuela', payType: 'BancoDeVenezuela' },
  { id: 'PagoMovil', label: 'Pago Móvil', payType: 'PagoMovil' },
  { id: 'Banesco', label: 'Banesco', payType: 'Banesco' },
  { id: 'Mercantil', label: 'Mercantil', payType: 'Mercantil' },
  { id: 'Provincial', label: 'BBVA Provincial', payType: 'Provincial' },
  { id: 'Bancamiga', label: 'Bancamiga', payType: 'Bancamiga' },
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const DEFAULT_VALUES: PlanInputs = {
  ves: 0,
  bufferEnabled: false,
  bufferMin: 0,
  ticketVes: 120000,
  spreadTarget: 1.2,
  feePct: 0.25,
  adMinVes: 25000,
  adMaxVes: 120000,
  strategyProfile: 'optimal_top5',
  intervalSec: 10,
  sessionUsdtCap: 0,
  operatingBank: 'BancoDeVenezuela',
};

const VALID_OPERATING_BANKS: OperatingBankMode[] = [
  'BancoDeVenezuela',
  'AUTO_BEST',
  'PagoMovil',
  'Banesco',
  'Mercantil',
  'Provincial',
  'Bancamiga',
  'ALL',
];

const DEMO_BANK_OFFSETS: Record<PaymentMethodId, { askD: number; bidD: number; depth: number }> = {
  ALL: { askD: -0.35, bidD: 0.28, depth: 1850000 },
  BancoDeVenezuela: { askD: 0, bidD: 0, depth: 1350000 },
  PagoMovil: { askD: 0.45, bidD: -0.15, depth: 1480000 },
  Banesco: { askD: 0.22, bidD: 0.05, depth: 1120000 },
  Mercantil: { askD: 0.65, bidD: -0.25, depth: 890000 },
  Provincial: { askD: 0.78, bidD: -0.32, depth: 740000 },
  Bancamiga: { askD: -0.18, bidD: 0.12, depth: 680000 },
};

function payTypeFor(id: PaymentMethodId): string | null {
  return id === 'ALL' ? null : id;
}

const DEFAULT_LOCKS: PlanLocks = {
  bufferMin: false,
  ticketVes: false,
  spreadTarget: false,
  feePct: false,
  adMinVes: false,
  adMaxVes: false,
};

const LOCKABLE = Object.keys(DEFAULT_LOCKS) as Array<keyof PlanLocks>;
const VALID_PROFILES: StrategyProfile[] = ['optimal_top5', 'aggressive', 'balanced', 'conservative'];

interface StoredCredentials {
  apiKey: string;
  apiSecret: string;
  p2pNickname: string;
}

interface StoredLedger {
  expected: { spot: number; funding: number; ves: number } | null;
  balancesInit: boolean;
  ordersBaselineAt: number;
  lastOrderSync: number;
  seenOrders: string[];
  fills: OrderRecord[];
  flows: LedgerFlow[];
  vesConfirmedAt: number;
}

interface StoredSession {
  active: boolean;
  startedAt: number;
  closedAt: number | null;
  closeReason: string | null;
  baseline: { ves: number; spot: number; funding: number; equity: number; mid: number };
  flowIndex: number;
  fillIndex: number;
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, data: unknown): void {
  try {
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  } catch (e) {
    console.error('No se pudo guardar', path.basename(file), (e as Error).message);
  }
}

function loadConfig() {
  const cfg = readJson<Record<string, unknown>>(path.join(ROOT, 'config.json'), {});
  return {
    host: String(process.env.HOST || cfg.host || '127.0.0.1'),
    port: Number(process.env.PORT || cfg.port || 3000),
    apiKey: String(process.env.BINANCE_API_KEY || cfg.apiKey || ''),
    apiSecret: String(process.env.BINANCE_API_SECRET || cfg.apiSecret || ''),
    p2pNickname: String(process.env.BINANCE_P2P_NICKNAME || cfg.p2pNickname || ''),
    forceDemo: process.argv.includes('--demo') || process.env.DEMO === '1' || cfg.demo === true,
  };
}

const bootConfig = loadConfig();

function dataPaths(demo: boolean) {
  const base = path.resolve(ROOT, 'data', demo ? 'demo' : 'real');
  fs.mkdirSync(base, { recursive: true });
  return {
    inputs: path.join(base, 'inputs.json'),
    ledger: path.join(base, 'ledger.json'),
    session: path.join(base, 'session.json'),
    credentials: path.join(ROOT, 'data', 'real', 'credentials.json'),
  };
}

function loadCredentials(): StoredCredentials {
  const saved = readJson<Partial<StoredCredentials>>(path.join(ROOT, 'data', 'real', 'credentials.json'), {});
  return {
    apiKey: String(saved.apiKey || bootConfig.apiKey || ''),
    apiSecret: String(saved.apiSecret || bootConfig.apiSecret || ''),
    p2pNickname: String(saved.p2pNickname || bootConfig.p2pNickname || ''),
  };
}

function loadInputs(demo: boolean): { values: PlanInputs; locks: PlanLocks } {
  const raw = readJson<{ values?: Partial<PlanInputs>; locks?: Partial<PlanLocks> }>(
    dataPaths(demo).inputs,
    {}
  );
  const values: PlanInputs = { ...DEFAULT_VALUES };
  const locks: PlanLocks = { ...DEFAULT_LOCKS };
  const rv = raw.values || {};
  for (const k of ['ves', 'bufferMin', 'ticketVes', 'spreadTarget', 'feePct', 'adMinVes', 'adMaxVes', 'sessionUsdtCap'] as const) {
    const n = Number(rv[k]);
    if (Number.isFinite(n) && n >= 0) values[k] = n;
  }
  if (typeof rv.bufferEnabled === 'boolean') values.bufferEnabled = rv.bufferEnabled;
  if (rv.strategyProfile && VALID_PROFILES.includes(rv.strategyProfile)) {
    values.strategyProfile = rv.strategyProfile;
  }
  if (rv.operatingBank && VALID_OPERATING_BANKS.includes(rv.operatingBank)) {
    values.operatingBank = rv.operatingBank;
  }
  const intSec = Number(rv.intervalSec);
  if (Number.isFinite(intSec) && intSec >= 3 && intSec <= 300) values.intervalSec = Math.round(intSec);

  if (raw.locks && typeof raw.locks === 'object') {
    for (const k of LOCKABLE) {
      if (typeof raw.locks[k] === 'boolean') locks[k] = raw.locks[k]!;
    }
  }
  return { values, locks };
}

function loadLedger(demo: boolean): StoredLedger {
  const raw = readJson<Partial<StoredLedger>>(dataPaths(demo).ledger, {});
  const exp = raw.expected;
  return {
    expected:
      exp && typeof exp === 'object'
        ? { spot: Number(exp.spot || 0), funding: Number(exp.funding || 0), ves: Number(exp.ves || 0) }
        : null,
    balancesInit: Boolean(raw.balancesInit),
    ordersBaselineAt: Number(raw.ordersBaselineAt || 0),
    lastOrderSync: Number(raw.lastOrderSync || 0),
    seenOrders: Array.isArray(raw.seenOrders) ? raw.seenOrders.slice(-3000) : [],
    fills: Array.isArray(raw.fills) ? raw.fills.slice(-1000) : [],
    flows: Array.isArray(raw.flows) ? raw.flows.slice(-1000) : [],
    vesConfirmedAt: Number(raw.vesConfirmedAt || 0),
  };
}

const initialCreds = loadCredentials();
const initialDemo = bootConfig.forceDemo || !(initialCreds.apiKey && initialCreds.apiSecret);

interface DemoMarketConfig {
  baseAsk: number;
  baseBid: number;
  squeeze: boolean;
  injectOutlier: boolean;
}

const state = {
  demo: initialDemo,
  plannerActive: false, // Explicit Start Gate: user MUST click "Iniciar flujo y verificaciones"
  windDownTarget: 'NONE' as WindDownTarget,
  autoLoopPaused: false,
  nextTickAt: Date.now() + 10000,
  adControlMode: (initialDemo ? 'demo' : 'assisted_public_book') as AdControlMode,
  values: loadInputs(initialDemo).values,
  locks: loadInputs(initialDemo).locks,
  credentials: initialCreds,
  ledger: loadLedger(initialDemo),
  session: readJson<StoredSession | null>(dataPaths(initialDemo).session, null),
  demoMarket: {
    baseAsk: 112.4,
    baseBid: 109.5,
    squeeze: false,
    injectOutlier: true,
  } as DemoMarketConfig,
  market: {
    asks: [] as BookAd[],
    bids: [] as BookAd[],
    at: 0,
    stale: true,
    error: null as string | null,
    source: 'demo_simulated' as 'binance_live' | 'demo_simulated',
  },
  account: {
    spot: null as SpotBalance | null,
    funding: null as FundingBalance | null,
    multiWallet: [] as WalletAsset[],
    restrictions: {
      checked: false,
      checkedAt: 0,
      ipRestrict: false,
      enableReading: false,
      enableSpotAndMarginTrading: false,
      enableUniversalTransfer: false,
      enableWithdrawals: false,
      error: null,
    } as ApiRestrictions,
    ads: [] as OwnAd[],
    prevAdSnap: new Map<string, string>(),
    adsReadable: false,
    adsError: null as string | null,
    orders: [] as OrderRecord[],
    spotError: null as string | null,
    fundingError: null as string | null,
    ordersError: null as string | null,
    sapiAdsError: null as string | null,
    updated: 0,
    balancesAt: 0,
    lastAdsAt: 0,
    lastRestrictionsAt: 0,
  },
  history: [] as HistoryPoint[],
  methodBenchmarks: new Map<PaymentMethodId, MethodMarketSnapshot>(),
  lastBenchmarksAt: 0,
  events: [] as EventItem[],
  plan: null as ComputedPlanResult | null,
  manualAck: {
    at: 0,
    values: null as { sellPrice: number; buyPrice: number; adMin: number; adMax: number; ticket: number } | null,
  },
  busy: false,
  tickNo: 0,
  lastSave: 0,
  lastInputsSnap: '',
  lastOrdersAt: 0,
  ledgerDirty: false,
};

function logEvent(kind: EventItem['kind'], text: string): void {
  state.events.unshift({ t: Date.now(), kind, text });
  if (state.events.length > 150) state.events.length = 150;
}

function initDemoState(): void {
  state.adControlMode = 'demo';
  if (!state.values.ves) state.values.ves = 320000;
  if (!state.ledger.expected) {
    state.ledger.expected = { spot: 450, funding: 2650, ves: state.values.ves };
  }
  state.account.spot = { free: 450, locked: 0, total: 450 };
  state.account.funding = { free: 2150, freeze: 500, withdrawing: 0, total: 2650 };
  state.account.multiWallet = [
    { asset: 'USDT', wallet: 'FUNDING', free: 2150, locked: 500, total: 2650 },
    { asset: 'USDT', wallet: 'SPOT', free: 450, locked: 0, total: 450 },
    { asset: 'USDC', wallet: 'SPOT', free: 120, locked: 0, total: 120 },
    { asset: 'BNB', wallet: 'SPOT', free: 0.18, locked: 0, total: 0.18 },
  ];
  state.account.restrictions = {
    checked: true,
    checkedAt: Date.now(),
    ipRestrict: true,
    enableReading: true,
    enableSpotAndMarginTrading: true,
    enableUniversalTransfer: true,
    enableWithdrawals: false,
    error: null,
  };
  state.account.adsReadable = true;
  state.account.adsError = null;
  state.account.sapiAdsError = null;
  state.account.ads = [
    {
      advNo: 'demo-sell-01',
      tradeType: 'SELL',
      price: 112.39,
      surplus: 2100,
      initAmount: 2100,
      minVes: 30000,
      maxVes: 250000,
      status: 3, // Starts Offline (status 3) until user clicks "Iniciar flujo y verificaciones"
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
    {
      advNo: 'demo-buy-01',
      tradeType: 'BUY',
      price: 109.51,
      surplus: 2100,
      initAmount: 2100,
      minVes: 30000,
      maxVes: 250000,
      status: 3, // Starts Offline (status 3)
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
  ];
  state.account.orders = [
    {
      id: 'demo-ord-1002',
      orderNumber: '20481920194821',
      tradeType: 'SELL',
      asset: 'USDT',
      fiat: 'VES',
      amount: 1250,
      price: 112.39,
      totalPrice: 140487.5,
      commission: 3.125,
      status: 'COMPLETED',
      completed: true,
      isActive: false,
      createTime: Date.now() - 25 * 60 * 1000,
      confirmTime: Date.now() - 21 * 60 * 1000,
      nickname: 'CarlosBDV',
      payMethod: 'Banco de Venezuela',
    },
    {
      id: 'demo-ord-1001',
      orderNumber: '20481920188210',
      tradeType: 'BUY',
      asset: 'USDT',
      fiat: 'VES',
      amount: 1250,
      price: 109.51,
      totalPrice: 136887.5,
      commission: 3.125,
      status: 'COMPLETED',
      completed: true,
      isActive: false,
      createTime: Date.now() - 48 * 60 * 1000,
      confirmTime: Date.now() - 44 * 60 * 1000,
      nickname: 'MariaCambios',
      payMethod: 'Banco de Venezuela',
    },
  ];
  // Seed brief history so the spread chart has immediate visual context
  const now = Date.now();
  if (state.history.length < 15) {
    state.history = Array.from({ length: 18 }, (_, i) => {
      const wave = Math.sin(i * 0.45) * 0.35;
      const ask = r2(112.4 + wave);
      const bid = r2(109.5 - wave * 0.5);
      const gross = r2(ask - bid);
      const net = r4(gross - 0.0025 * (ask + bid));
      return {
        t: now - (18 - i) * 30000,
        ask,
        bid,
        sell: r2(ask - 0.01),
        buy: r2(bid + 0.01),
        gross,
        net,
        target: 1.2,
      };
    });
  }
  logEvent('sys', 'Modo Demo activo. Revisá la estrategia y pulsá «Iniciar flujo y verificaciones».');
}

if (state.demo) {
  initDemoState();
} else if (!state.ledger.expected) {
  state.ledger.expected = { spot: 0, funding: 0, ves: Number(state.values.ves || 0) };
}

function listBenchmarks(): MethodMarketSnapshot[] {
  return PAYMENT_METHODS.map((m) => state.methodBenchmarks.get(m.id)).filter(
    (x): x is MethodMarketSnapshot => Boolean(x)
  );
}

function resolveBankSelection() {
  return selectBestBankPair(
    listBenchmarks(),
    (state.values.feePct || 0.25) / 100,
    state.values.operatingBank || 'BancoDeVenezuela'
  );
}

function buildSimulatedDemoBook(): { asks: BookAd[]; bids: BookAd[]; at: number } {
  const bankSel = resolveBankSelection();
  const sellOff = DEMO_BANK_OFFSETS[bankSel.sellBankId] ?? DEMO_BANK_OFFSETS.BancoDeVenezuela;
  const buyOff = DEMO_BANK_OFFSETS[bankSel.buyBankId] ?? DEMO_BANK_OFFSETS.BancoDeVenezuela;
  const jitter = Math.sin(state.tickNo * 0.7) * 0.04;
  const askBase = (state.demoMarket.squeeze ? 110.2 : state.demoMarket.baseAsk + jitter) + sellOff.askD;
  const bidBase = (state.demoMarket.squeeze ? 109.95 : state.demoMarket.baseBid + jitter * 0.5) + buyOff.bidD;

  const asks: BookAd[] = [];
  const bids: BookAd[] = [];

  // Optional anomalous #1 outlier ad to showcase protection guard!
  if (state.demoMarket.injectOutlier && !state.demoMarket.squeeze) {
    asks.push({
      advNo: 'sim-outlier-ask',
      price: r2(askBase - 1.15), // ~1.02% anomalous drop below #2!
      minVes: 20000,
      maxVes: 200000,
      surplus: 1800,
      capacityVes: 200000,
      nick: 'FlashDump_Outlier',
      monthOrderCount: 19,
      monthFinishRate: 0.89,
    });
    asks.push({
      advNo: 'sim-bait-ask',
      price: r2(askBase - 0.25),
      minVes: 2000,
      maxVes: 6500, // Low-liquidity bait ad!
      surplus: 58,
      capacityVes: 6500,
      nick: 'MiniCeboBDV',
      monthOrderCount: 12,
      monthFinishRate: 0.92,
    });
  }

  const askLevels = [
    { delta: 0.0, min: 15000, cap: 95000, nick: 'CambioVzl_Pro', orders: 412, rate: 0.99 },
    { delta: 0.35, min: 20000, cap: 180000, nick: 'LiquidezBDV', orders: 865, rate: 0.995 },
    { delta: 0.75, min: 25000, cap: 290000, nick: 'OrinocoDesk', orders: 620, rate: 0.988 },
    { delta: 1.1, min: 35000, cap: 420000, nick: 'CaracasFast', orders: 310, rate: 0.985 },
    { delta: 1.45, min: 45000, cap: 620000, nick: 'MesaP2P_VE', orders: 1120, rate: 0.996 },
    { delta: 1.9, min: 50000, cap: 390000, nick: 'AndesCrypto', orders: 245, rate: 0.98 },
  ];

  const bidLevels = [
    { delta: 0.0, min: 20000, cap: 110000, nick: 'CompraRapidaVE', orders: 510, rate: 0.992 },
    { delta: 0.38, min: 30000, cap: 210000, nick: 'BolivarExpress', orders: 740, rate: 0.994 },
    { delta: 0.78, min: 35000, cap: 340000, nick: 'TasaBDV_Direct', orders: 390, rate: 0.989 },
    { delta: 1.15, min: 40000, cap: 460000, nick: 'FinanzasP2P', orders: 615, rate: 0.991 },
    { delta: 1.5, min: 55000, cap: 590000, nick: 'CapitalVZL', orders: 890, rate: 0.995 },
    { delta: 1.95, min: 60000, cap: 370000, nick: 'ZuliaDesk', orders: 280, rate: 0.982 },
  ];

  const stepScale = state.demoMarket.squeeze ? 0.08 : 1;

  askLevels.forEach((lvl, i) => {
    const p = r2(askBase + lvl.delta * stepScale);
    asks.push({
      advNo: `sim-ask-${i + 1}`,
      price: p,
      minVes: lvl.min,
      maxVes: lvl.cap,
      surplus: r2(lvl.cap / p),
      capacityVes: lvl.cap,
      nick: lvl.nick,
      monthOrderCount: lvl.orders,
      monthFinishRate: lvl.rate,
      isMerchant: i % 2 === 1,
    });
  });

  bidLevels.forEach((lvl, i) => {
    const p = r2(bidBase - lvl.delta * stepScale);
    bids.push({
      advNo: `sim-bid-${i + 1}`,
      price: p,
      minVes: lvl.min,
      maxVes: lvl.cap,
      surplus: r2(lvl.cap / p),
      capacityVes: lvl.cap,
      nick: lvl.nick,
      monthOrderCount: lvl.orders,
      monthFinishRate: lvl.rate,
      isMerchant: i % 2 === 0,
    });
  });

  // Insert own Online demo ads into the book at their exact price position!
  for (const ad of state.account.ads) {
    if (ad.status !== 1) continue;
    const bookRow: BookAd = {
      advNo: ad.advNo,
      price: ad.price,
      minVes: ad.minVes,
      maxVes: ad.maxVes,
      surplus: ad.surplus,
      capacityVes: Math.min(ad.maxVes, ad.surplus * ad.price),
      nick: state.credentials.p2pNickname || 'TuCuentaDemo',
      isMerchant: false,
    };
    if (ad.tradeType === 'SELL') asks.push(bookRow);
    else bids.push(bookRow);
  }

  asks.sort((a, b) => a.price - b.price);
  bids.sort((a, b) => b.price - a.price);

  return { asks, bids, at: Date.now() };
}

function saveInputs(): void {
  writeJson(dataPaths(state.demo).inputs, { values: state.values, locks: state.locks });
}

function saveLedger(): void {
  writeJson(dataPaths(state.demo).ledger, state.ledger);
}

function saveSession(): void {
  writeJson(dataPaths(state.demo).session, state.session);
}

function hasCreds(): boolean {
  return Boolean(state.credentials.apiKey && state.credentials.apiSecret);
}

function midPrice(): number {
  const ask = state.plan?.prices.ask ?? state.market.asks[0]?.price ?? 0;
  const bid = state.plan?.prices.bid ?? state.market.bids[0]?.price ?? 0;
  return ask > 0 && bid > 0 ? (ask + bid) / 2 : 0;
}

function logFlow(
  asset: 'USDT' | 'VES',
  amount: number,
  usdtValue: number,
  kind: LedgerFlow['kind'],
  note: string
): void {
  state.ledger.flows.push({
    t: Date.now(),
    asset,
    amount: r4(amount),
    usdtValue: r4(usdtValue),
    kind,
    note,
  });
  if (state.ledger.flows.length > 1000) {
    state.ledger.flows.splice(0, state.ledger.flows.length - 1000);
  }
  const sign = amount >= 0 ? '+' : '';
  logEvent(
    'flow',
    `${kind}: ${sign}${asset === 'VES' ? `${fmtVes(amount)} VES` : `${fmtUsdt(amount)} USDT`}${note ? ` · ${note}` : ''}`
  );
  state.ledgerDirty = true;
}

function applyFill(f: OrderRecord): void {
  const e = state.ledger.expected;
  if (!e) return;
  const fee = Number(f.commission || 0);
  const fillAt = Number(f.confirmTime || f.createTime || 0);
  const vesAlreadyCounted = fillAt > 0 && state.ledger.vesConfirmedAt >= fillAt;
  if (f.tradeType === 'BUY') {
    e.funding += f.amount - fee;
    if (!vesAlreadyCounted) e.ves = Math.max(0, e.ves - f.totalPrice);
  } else {
    e.funding = Math.max(0, e.funding - (f.amount + fee));
    if (!vesAlreadyCounted) e.ves += f.totalPrice;
  }
  state.ledger.fills.push(f);
  if (state.ledger.fills.length > 1000) state.ledger.fills.splice(0, state.ledger.fills.length - 1000);
  state.values.ves = Math.max(0, e.ves);
  state.ledgerDirty = true;
  logEvent(
    'fill',
    `${f.tradeType === 'BUY' ? 'Compra' : 'Venta'} completada: ${fmtUsdt(f.amount)} USDT a ${f.price.toFixed(2)} VES · comisión ${fmtUsdt(fee)} USDT`
  );
}

function detectManualAdChanges(nextAds: OwnAd[]): void {
  for (const ad of nextAds) {
    const key = `${ad.tradeType}:${ad.advNo}`;
    const snap = `${ad.status}|${ad.price.toFixed(2)}|${Math.round(ad.minVes)}|${Math.round(ad.maxVes)}`;
    const prev = state.account.prevAdSnap.get(key);
    if (prev && prev !== snap) {
      ad.manualChangeDetected = true;
      ad.lastManualChangeAt = Date.now();
      const statusLabel = ad.status === 1 ? 'Online' : ad.status === 3 ? 'Offline' : 'Cerrado';
      logEvent(
        'ok',
        `Cambio detectado en anuncio de ${ad.tradeType === 'SELL' ? 'VENTA' : 'COMPRA'}: ${statusLabel} · ${ad.price.toFixed(2)} VES (${fmtVes(ad.minVes)}–${fmtVes(ad.maxVes)})`
      );
    }
    state.account.prevAdSnap.set(key, snap);
  }
}

/**
 * Discovers own ads from the public P2P book using the user's public P2P nickname
 * (100% ToS-compliant, zero cookies). Detects manual activation, deactivation, and price edits!
 */
function syncOwnAdsFromPublicBook(): void {
  const nick = state.credentials.p2pNickname.trim().toLowerCase();
  if (!nick) {
    state.account.adsReadable = false;
    state.account.adsError = 'Configurá tu Apodo público P2P en Conexión API para detectar tus anuncios sin cookies.';
    return;
  }

  const foundSell = state.market.asks.find((a) => a.nick.trim().toLowerCase() === nick);
  const foundBuy = state.market.bids.find((a) => a.nick.trim().toLowerCase() === nick);

  const prevSell = state.account.ads.find((a) => a.tradeType === 'SELL');
  const prevBuy = state.account.ads.find((a) => a.tradeType === 'BUY');

  const nextAds: OwnAd[] = [];

  if (foundSell) {
    nextAds.push({
      advNo: foundSell.advNo,
      tradeType: 'SELL',
      price: foundSell.price,
      surplus: foundSell.surplus,
      initAmount: foundSell.surplus,
      minVes: foundSell.minVes,
      maxVes: foundSell.maxVes,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'public_book',
    });
  } else if (prevSell) {
    // Previously seen Online, now absent from public book => detected as manually paused (Offline)!
    nextAds.push({ ...prevSell, status: 3, source: 'public_book' });
  }

  if (foundBuy) {
    nextAds.push({
      advNo: foundBuy.advNo,
      tradeType: 'BUY',
      price: foundBuy.price,
      surplus: foundBuy.surplus,
      initAmount: foundBuy.surplus,
      minVes: foundBuy.minVes,
      maxVes: foundBuy.maxVes,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'public_book',
    });
  } else if (prevBuy) {
    nextAds.push({ ...prevBuy, status: 3, source: 'public_book' });
  }

  detectManualAdChanges(nextAds);
  state.account.ads = nextAds;
  state.account.adsReadable = true;
  state.account.adsError = null;
}

async function fetchMarket(): Promise<void> {
  const bankSel = resolveBankSelection();
  const sellPayType = payTypeFor(bankSel.sellBankId);
  const buyPayType = payTypeFor(bankSel.buyBankId);

  if (state.demo) {
    // In Demo Mode, if user triggered squeeze or outlier simulation, use deterministic interactive demo book;
    // otherwise try real live book first and gracefully fall back to realistic simulated book.
    if (state.demoMarket.squeeze || state.demoMarket.injectOutlier) {
      const sim = buildSimulatedDemoBook();
      state.market = { ...sim, stale: false, error: null, source: 'demo_simulated' };
      return;
    }
    try {
      const live = await bx.fetchPublicBook(state.values.ticketVes || 50000, sellPayType, 20, buyPayType);
      if (live.asks.length && live.bids.length) {
        // Overlay own demo online ads onto live book so user sees exact live rank!
        const asks = [...live.asks];
        const bids = [...live.bids];
        for (const ad of state.account.ads) {
          if (ad.status !== 1) continue;
          const row: BookAd = {
            advNo: ad.advNo,
            price: ad.price,
            minVes: ad.minVes,
            maxVes: ad.maxVes,
            surplus: ad.surplus,
            capacityVes: Math.min(ad.maxVes, ad.surplus * ad.price),
            nick: state.credentials.p2pNickname || 'TuCuentaDemo',
          };
          if (ad.tradeType === 'SELL') asks.push(row);
          else bids.push(row);
        }
        asks.sort((a, b) => a.price - b.price);
        bids.sort((a, b) => b.price - a.price);
        state.market = { asks, bids, at: live.at, stale: false, error: null, source: 'binance_live' };
        return;
      }
    } catch {
      // Fallback to realistic simulated book
    }
    const sim = buildSimulatedDemoBook();
    state.market = { ...sim, stale: false, error: null, source: 'demo_simulated' };
    return;
  }

  try {
    const q = state.values.ticketVes > 0 ? state.values.ticketVes : 50000;
    let book = await bx.fetchPublicBook(q, sellPayType, 20, buyPayType);
    if (!book.asks.length || !book.bids.length) {
      const alt = await bx.fetchPublicBook(50000, sellPayType, 20, buyPayType);
      if (alt.asks.length && alt.bids.length) book = alt;
    }
    state.market = {
      asks: book.asks,
      bids: book.bids,
      at: book.at,
      stale: !(book.asks.length && book.bids.length),
      error: book.asks.length && book.bids.length ? null : 'Libro sin anuncios para ese monto',
      source: 'binance_live',
    };
  } catch (e) {
    state.market.stale = true;
    state.market.error = (e as Error).message;
  }
}

async function fetchMethodBenchmarks(force = false): Promise<void> {
  const now = Date.now();
  const feeRate = (state.values.feePct || 0.25) / 100;
  const minLiq = Math.max(10000, Math.round((state.values.ticketVes || 40000) * 0.25));
  const bankSel = resolveBankSelection();
  const reusedMethodId: PaymentMethodId | null =
    !bankSel.isCrossBank && state.market.asks.length && state.market.bids.length
      ? bankSel.sellBankId
      : null;

  // Reuse already-fetched primary market for the active single bank (zero extra request)
  if (reusedMethodId) {
    const meta = PAYMENT_METHODS.find((m) => m.id === reusedMethodId);
    if (meta) {
      const prev = state.methodBenchmarks.get(reusedMethodId)?.history ?? [];
      const snap = computeMethodSnapshot(
        meta.id,
        meta.label,
        state.market.asks,
        state.market.bids,
        feeRate,
        minLiq,
        prev,
        now
      );
      if (snap) state.methodBenchmarks.set(reusedMethodId, snap);
    }
  }

  // Poll other payment methods gently every 30s (or on boot / explicit force)
  const shouldRefreshOthers =
    state.methodBenchmarks.size < PAYMENT_METHODS.length || force || now - state.lastBenchmarksAt >= 30000;
  if (!shouldRefreshOthers) return;
  state.lastBenchmarksAt = now;

  // In Demo simulation mode (or if offline), synthesize realistic multi-bank profiles
  if (state.demo && (state.demoMarket.squeeze || state.demoMarket.injectOutlier)) {
    const baseAsk = state.demoMarket.squeeze ? 110.2 : state.demoMarket.baseAsk;
    const baseBid = state.demoMarket.squeeze ? 109.95 : state.demoMarket.baseBid;
    for (const m of PAYMENT_METHODS) {
      const off = DEMO_BANK_OFFSETS[m.id];
      const sp = r2(baseAsk + off.askD);
      const bp = r2(baseBid + off.bidD);
      const prev = state.methodBenchmarks.get(m.id)?.history ?? [];
      const seededHistory =
        prev.length >= 6
          ? prev
          : Array.from({ length: 12 }, (_, idx) => {
              const wave = Math.sin((idx + m.label.length) * 0.5) * 0.28;
              const s = r2(sp + wave);
              const b = r2(bp - wave * 0.45);
              const g = r2(s - b);
              const n = r2(g - feeRate * (s + b));
              return { t: now - (12 - idx) * 30000, sellPrice: s, buyPrice: b, grossSpread: g, netSpread: n };
            });
      const fakeAsks: BookAd[] = [
        { advNo: `sim-${m.id}-a`, price: sp, minVes: 15000, maxVes: off.depth, surplus: off.depth / sp, capacityVes: off.depth, nick: m.label },
      ];
      const fakeBids: BookAd[] = [
        { advNo: `sim-${m.id}-b`, price: bp, minVes: 15000, maxVes: off.depth, surplus: off.depth / bp, capacityVes: off.depth, nick: m.label },
      ];
      const snap = computeMethodSnapshot(m.id, m.label, fakeAsks, fakeBids, feeRate, 10000, seededHistory, now);
      if (snap) state.methodBenchmarks.set(m.id, snap);
    }
    return;
  }

  const others = PAYMENT_METHODS.filter((m) => m.id !== reusedMethodId);
  const queryAmt = Math.max(20000, Math.min(state.values.ticketVes || 50000, 150000));
  const results = await Promise.allSettled(
    others.map(async (m) => {
      const book = await bx.fetchPublicBook(queryAmt, m.payType, 10);
      return { m, book };
    })
  );

  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    const { m, book } = res.value;
    if (!book.asks.length || !book.bids.length) continue;
    const prev = state.methodBenchmarks.get(m.id)?.history ?? [];
    const snap = computeMethodSnapshot(m.id, m.label, book.asks, book.bids, feeRate, minLiq, prev, now);
    if (snap) state.methodBenchmarks.set(m.id, snap);
  }
}

async function fetchAccount(force = false): Promise<void> {
  if (state.demo) {
    state.account.updated = Date.now();
    state.account.balancesAt = Date.now();
    return;
  }
  if (!hasCreds()) {
    state.account.spotError = 'Faltan claves oficiales de Binance API';
    state.account.fundingError = 'Faltan claves oficiales de Binance API';
    return;
  }

  const [spotRes, fundRes] = await Promise.allSettled([
    bx.fetchSpot(state.credentials),
    bx.fetchFunding(state.credentials),
  ]);

  const multi: WalletAsset[] = [];
  if (spotRes.status === 'fulfilled') {
    state.account.spot = spotRes.value.usdt;
    state.account.spotError = null;
    multi.push(...spotRes.value.otherAssets);
  } else {
    state.account.spotError = (spotRes.reason as Error)?.message || 'Error leyendo Spot';
  }

  if (fundRes.status === 'fulfilled') {
    state.account.funding = fundRes.value.usdt;
    state.account.fundingError = null;
    multi.push(...fundRes.value.assets);
  } else {
    state.account.fundingError = (fundRes.reason as Error)?.message || 'Error leyendo Funding';
  }
  state.account.multiWallet = multi;
  state.account.balancesAt = Date.now();
  state.account.updated = Date.now();

  // Check API Restrictions periodically (every 5 min or on force)
  if (force || Date.now() - state.account.lastRestrictionsAt > 5 * 60 * 1000) {
    state.account.lastRestrictionsAt = Date.now();
    state.account.restrictions = await bx.fetchApiRestrictions(state.credentials);
  }

  // Official SAPI Ads attempt (if restricted for regular non-merchant user, fall back to public book nickname detection!)
  if (force || Date.now() - state.account.lastAdsAt > 15000) {
    state.account.lastAdsAt = Date.now();
    const sapi = await bx.fetchOfficialSapiAds(state.credentials);
    if (sapi.ok) {
      state.adControlMode = 'sapi_merchant';
      detectManualAdChanges(sapi.ads);
      state.account.ads = sapi.ads;
      state.account.adsReadable = true;
      state.account.adsError = null;
      state.account.sapiAdsError = null;
    } else {
      state.adControlMode = 'assisted_public_book';
      state.account.sapiAdsError = sapi.error;
      syncOwnAdsFromPublicBook();
    }
  } else if (state.adControlMode === 'assisted_public_book') {
    syncOwnAdsFromPublicBook();
  }
}

async function syncOrders(force = false): Promise<OrderRecord[]> {
  if (state.demo || !hasCreds()) return [];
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
  const ok = results.filter((r): r is PromiseFulfilledResult<OrderRecord[]> => r.status === 'fulfilled');
  if (!ok.length) {
    state.account.ordersError = (results[0] as PromiseRejectedResult).reason?.message || 'Error historial C2C';
    return [];
  }
  const all = ok.flatMap((r) => r.value);
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  state.account.ordersError = failures.length ? failures[0].reason?.message || 'Error parcial C2C' : null;

  const map = new Map(state.account.orders.map((o) => [o.id, o]));
  for (const o of all) if (o.id) map.set(o.id, o);
  state.account.orders = [...map.values()].sort((a, b) => b.createTime - a.createTime).slice(0, 300);

  const bothSides = ok.length === 2;
  const seen = new Set(state.ledger.seenOrders);
  const newFills: OrderRecord[] = [];
  if (first) {
    if (bothSides) {
      for (const o of all) if (o.completed && o.id) seen.add(o.id);
      state.ledger.ordersBaselineAt = now;
      logEvent('sys', 'Base del historial C2C sincronizada. Las nuevas órdenes se registrarán automáticamente.');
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

function initAndReconcileBalances(): void {
  if (!state.account.spot || !state.account.funding) return;
  if (!state.ledger.expected) {
    state.ledger.expected = {
      spot: state.account.spot.total,
      funding: state.account.funding.total,
      ves: Number(state.values.ves || 0),
    };
    state.ledger.balancesInit = true;
    state.ledgerDirty = true;
    return;
  }
  const e = state.ledger.expected;
  if (!state.ledger.balancesInit) {
    e.spot = state.account.spot.total;
    e.funding = state.account.funding.total;
    if (!state.ledger.vesConfirmedAt) e.ves = Number(state.values.ves || 0);
    state.ledger.balancesInit = true;
    state.ledgerDirty = true;
    return;
  }
  const dSpot = state.account.spot.total - e.spot;
  const dFund = state.account.funding.total - e.funding;
  const tol = 0.05;
  if (Math.abs(dSpot) > tol || Math.abs(dFund) > tol) {
    const transferLike =
      Math.abs(dSpot) > tol &&
      Math.abs(dFund) > tol &&
      Math.abs(dSpot + dFund) <= Math.max(0.1, Math.abs(dSpot) * 0.02);
    if (transferLike) {
      logFlow('USDT', dFund, 0, 'transferencia', dFund > 0 ? 'Spot → Funding' : 'Funding → Spot');
    } else {
      if (Math.abs(dFund) > tol) logFlow('USDT', dFund, dFund, dFund > 0 ? 'entrada' : 'salida', 'Funding');
      if (Math.abs(dSpot) > tol) logFlow('USDT', dSpot, dSpot, dSpot > 0 ? 'entrada' : 'salida', 'Spot');
    }
  }
  e.spot = state.account.spot.total;
  e.funding = state.account.funding.total;
}

async function applyAutoProtect(plan: ComputedPlanResult): Promise<boolean> {
  if (!state.plannerActive) return false;
  let mutated = false;
  const sides: Array<{
    side: AdSide;
    ad: OwnAd | null;
    action: 'none' | 'pause' | 'activate';
    reason?: string;
  }> = [
    { side: 'SELL', ad: plan.ads.sellAd, action: plan.autoProtect.sellAction, reason: plan.autoProtect.sellReason },
    { side: 'BUY', ad: plan.ads.buyAd, action: plan.autoProtect.buyAction, reason: plan.autoProtect.buyReason },
  ];

  for (const item of sides) {
    if (item.action === 'none' || !item.ad) continue;
    const realAd = state.account.ads.find((a) => a.advNo === item.ad!.advNo);
    if (!realAd) continue;
    const targetStatus: 1 | 3 = item.action === 'activate' ? 1 : 3;
    const label = item.side === 'SELL' ? 'VENTA' : 'COMPRA';

    if (state.demo) {
      realAd.status = targetStatus;
      state.account.prevAdSnap.set(
        `${realAd.tradeType}:${realAd.advNo}`,
        `${realAd.status}|${realAd.price.toFixed(2)}|${Math.round(realAd.minVes)}|${Math.round(realAd.maxVes)}`
      );
      logEvent(
        'protect',
        `Auto-Protección: anuncio de ${label} ${targetStatus === 1 ? 'activado (Online)' : 'pausado (Offline)'} · ${item.reason || ''}`
      );
      mutated = true;
    } else if (state.adControlMode === 'sapi_merchant') {
      const res = await bx.updateOfficialSapiAdStatus(state.credentials, realAd.advNo, targetStatus);
      if (res.ok) {
        realAd.status = targetStatus;
        logEvent(
          'protect',
          `API Binance: anuncio de ${label} ${targetStatus === 1 ? 'activado (Online)' : 'pausado (Offline)'} · ${item.reason || ''}`
        );
        mutated = true;
      } else {
        logEvent('warn', `No se pudo cambiar estado de ${label} por API: ${res.error}`);
      }
    }
  }
  return mutated;
}

function sessionSummary(): SessionSummary {
  const s = state.session;
  if (!s || !s.startedAt) return { active: false };
  const e = state.ledger.expected || { spot: 0, funding: 0, ves: 0 };
  const m = midPrice();
  const spot = state.account.spot?.total ?? 0;
  const funding = state.account.funding?.total ?? 0;
  const equity = spot + funding + (m > 0 ? e.ves / m : 0);
  const flows = state.ledger.flows.slice(s.flowIndex || 0);
  const external = flows
    .filter((f) => f.kind !== 'transferencia')
    .reduce((a, f) => a + (Number(f.usdtValue) || 0), 0);
  const pnlUsdt = equity - (s.baseline?.equity || 0) - external;
  const pnlVes = m > 0 ? pnlUsdt * m : null;
  const pnlPct = s.baseline?.equity > 0 ? (pnlUsdt / s.baseline.equity) * 100 : null;
  const durationMs = (s.closedAt || Date.now()) - s.startedAt;
  const hours = durationMs / 3600000;
  const roiPerHourUsdt = hours >= 0.02 ? r4(pnlUsdt / hours) : null;

  const fills = state.ledger.fills.slice(s.fillIndex || 0);
  const sells = fills.filter((f) => f.tradeType === 'SELL');
  const buys = fills.filter((f) => f.tradeType === 'BUY');
  const sum = (arr: OrderRecord[], k: 'amount' | 'totalPrice' | 'commission') =>
    arr.reduce((a, f) => a + (Number(f[k]) || 0), 0);
  const sellUsdt = sum(sells, 'amount');
  const buyUsdt = sum(buys, 'amount');
  const sellVes = sum(sells, 'totalPrice');
  const buyVes = sum(buys, 'totalPrice');
  const commission = sum(fills, 'commission');
  const avgSell = sellUsdt > 0 ? sellVes / sellUsdt : null;
  const avgBuy = buyUsdt > 0 ? buyVes / buyUsdt : null;

  return {
    active: Boolean(s.active),
    startedAt: s.startedAt,
    closedAt: s.closedAt,
    closeReason: s.closeReason,
    durationMs,
    start: s.baseline,
    now: { ves: e.ves, spot, funding, totalUsdt: spot + funding, equity, mid: m },
    pnlUsdt: r4(pnlUsdt),
    pnlVes: pnlVes == null ? null : r2(pnlVes),
    pnlPct: pnlPct == null ? null : r2(pnlPct),
    roiPerHourUsdt,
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

function refreshPlan(): ComputedPlanResult {
  const bankSel = resolveBankSelection();
  const plan = computeStrategyPlan({
    demo: state.demo,
    plannerActive: state.plannerActive,
    windDownTarget: state.windDownTarget,
    sellBankLabel: bankSel.sellBankLabel,
    buyBankLabel: bankSel.buyBankLabel,
    hasCreds: hasCreds(),
    p2pNickname: state.credentials.p2pNickname || (state.demo ? 'TuCuentaDemo' : ''),
    adControlMode: state.adControlMode,
    values: state.values,
    locks: state.locks,
    vesExpected: state.ledger.expected?.ves ?? state.values.ves,
    spot: state.account.spot,
    funding: state.account.funding,
    spotError: state.account.spotError,
    fundingError: state.account.fundingError,
    ordersError: state.account.ordersError,
    adsReadable: state.account.adsReadable,
    adsError: state.account.adsError,
    ownAds: state.account.ads,
    orders: state.account.orders,
    history: state.history,
    market: state.market,
    manualAck: state.manualAck,
    sessionActive: Boolean(state.session?.active),
  });

  Object.assign(state.values, plan.updatedValues);
  state.plan = plan;
  return plan;
}

let loopTimer: NodeJS.Timeout | null = null;
let onBroadcast: (() => void) | null = null;

export function setBroadcaster(fn: () => void): void {
  onBroadcast = fn;
}

export function scheduleNextTick(): void {
  if (loopTimer) clearTimeout(loopTimer);
  loopTimer = null;
  if (state.autoLoopPaused) {
    state.nextTickAt = 0;
    return;
  }
  const ms = clamp(state.values.intervalSec, 3, 300) * 1000;
  state.nextTickAt = Date.now() + ms;
  loopTimer = setTimeout(() => {
    tick(false)
      .then(() => {
        scheduleNextTick();
        onBroadcast?.();
      })
      .catch(() => {
        scheduleNextTick();
      });
  }, ms);
}

export async function tick(force = false): Promise<AppState> {
  if (state.busy) return getState();
  state.busy = true;
  try {
    state.tickNo++;
    if (state.values.operatingBank === 'AUTO_BEST' && state.methodBenchmarks.size < 3) {
      await fetchMethodBenchmarks(true).catch(() => {});
    }
    await fetchMarket();
    await fetchMethodBenchmarks(force).catch(() => {});
    await fetchAccount(force);
    const newFills = await syncOrders(force);
    if (newFills.length) await fetchAccount(true);
    initAndReconcileBalances();

    let plan = refreshPlan();

    // Apply auto-protect Online/Offline when planner is actively running
    const protectedChanged = await applyAutoProtect(plan);
    if (protectedChanged) {
      if (state.demo) {
        await fetchMarket();
      }
      plan = refreshPlan();
    }

    // Complete controlled wind-down cleanly once target conversion is done
    if (state.plannerActive && state.windDownTarget !== 'NONE') {
      const remVes = Math.max(0, plan.balances.ves - plan.balances.bufferMin);
      const remUsdtVes = plan.balances.effectiveFundingAvail * (plan.prices.sellPrice ?? 0);
      const done =
        (state.windDownTarget === 'USDT' && remVes < MIN_TICKET) ||
        (state.windDownTarget === 'VES' && remUsdtVes < MIN_TICKET);
      if (done) {
        const finishedTarget = state.windDownTarget;
        logEvent(
          'phase',
          `Cierre controlado completado en ${finishedTarget}. Jornada finalizada y anuncios pausados.`
        );
        if (state.session?.active) {
          stopSession(`cierre_${finishedTarget.toLowerCase()}`);
        }
        state.plannerActive = false;
        state.windDownTarget = 'NONE';
        plan = refreshPlan();
      }
    }

    if (plan.prices.bookOk && plan.prices.ask != null && plan.prices.bid != null) {
      state.history.push({
        t: Date.now(),
        ask: plan.prices.ask,
        bid: plan.prices.bid,
        sell: plan.prices.sellPrice ?? plan.prices.ask,
        buy: plan.prices.buyPrice ?? plan.prices.bid,
        gross: plan.prices.grossSpread ?? 0,
        net: plan.prices.netSpread ?? 0,
        target: plan.prices.spreadTarget,
      });
      if (state.history.length > 240) state.history.shift();
    }

    const snap = JSON.stringify({ values: state.values, locks: state.locks });
    if (snap !== state.lastInputsSnap && Date.now() - state.lastSave > 8000) {
      saveInputs();
      state.lastInputsSnap = snap;
      state.lastSave = Date.now();
    }
    if (state.ledgerDirty) {
      saveLedger();
      state.ledgerDirty = false;
    }
  } catch (e) {
    logEvent('error', `Iteración: ${(e as Error).message}`);
  } finally {
    state.busy = false;
    if (force) scheduleNextTick();
  }
  return getState();
}

export function getState(): AppState {
  if (!state.plan) refreshPlan();
  const plan = state.plan!;
  const activeOrders = state.account.orders.filter((o) => o.isActive);

  return {
    now: Date.now(),
    tickNo: state.tickNo,
    demo: state.demo,
    plannerActive: state.plannerActive,
    windDownTarget: state.windDownTarget,
    autoLoopPaused: state.autoLoopPaused,
    intervalSec: state.values.intervalSec,
    nextTickAt: state.nextTickAt,
    adControlMode: state.adControlMode,
    phase: plan.phase,
    headline: plan.headline,
    checks: plan.checks,
    steps: plan.steps,
    autoProtect: plan.autoProtect,
    prices: plan.prices,
    top5: plan.top5,
    fees: plan.fees,
    balances: plan.balances,
    auto: plan.auto,
    proposal: plan.proposal,
    ads: plan.ads,
    session: sessionSummary(),
    projection: plan.projection,
    inputs: { ...state.values },
    locks: { ...state.locks },
    market: {
      ask: plan.prices.ask,
      bid: plan.prices.bid,
      asks: plan.annotatedAsks.slice(0, 12),
      bids: plan.annotatedBids.slice(0, 12),
      at: state.market.at,
      stale: state.market.stale,
      error: state.market.error,
      source: state.market.source,
    },
    account: {
      spot: state.account.spot,
      funding: state.account.funding,
      multiWallet: state.account.multiWallet,
      restrictions: state.account.restrictions,
      spotError: state.account.spotError,
      fundingError: state.account.fundingError,
      ordersError: state.account.ordersError,
      sapiAdsError: state.account.sapiAdsError,
      updated: state.account.updated,
      balancesAt: state.account.balancesAt,
    },
    activeOrders,
    orders: state.account.orders.slice(0, 40),
    flows: state.ledger.flows.slice(-30).reverse(),
    fills: state.ledger.fills.slice(-30).reverse(),
    history: state.history.slice(-150),
    methodBenchmarks: listBenchmarks(),
    bankSelection: resolveBankSelection(),
    events: state.events.slice(0, 80),
    credentials: {
      hasKey: Boolean(state.credentials.apiKey),
      hasSecret: Boolean(state.credentials.apiSecret),
      p2pNickname: state.credentials.p2pNickname,
    },
  };
}

export async function startPlanner(): Promise<AppState> {
  state.plannerActive = true;
  state.windDownTarget = 'NONE';
  state.autoLoopPaused = false;
  logEvent('phase', 'Flujo y verificaciones iniciados por el operador.');
  if (!state.session?.active) {
    startSession();
  }
  await tick(true);
  return getState();
}

export function stopPlanner(): AppState {
  state.plannerActive = false;
  state.windDownTarget = 'NONE';
  logEvent('phase', 'Flujo detenido (modo Espera). El motor sigue monitoreando sin modificar anuncios.');
  refreshPlan();
  return getState();
}

export async function setWindDown(target: WindDownTarget): Promise<AppState> {
  state.windDownTarget = target;
  if (target === 'NONE') {
    logEvent('phase', 'Cierre controlado cancelado. Retomando operación normal de doble lado.');
  } else {
    logEvent(
      'phase',
      target === 'USDT'
        ? 'Cierre controlado activado: terminar jornada en USDT (Venta pausada, recomprando VES restante).'
        : 'Cierre controlado activado: terminar jornada en VES (Compra pausada, vendiendo USDT operativo).'
    );
  }
  await tick(true);
  return getState();
}

export async function setOperatingBank(bank: OperatingBankMode): Promise<AppState> {
  const valid: OperatingBankMode = VALID_OPERATING_BANKS.includes(bank) ? bank : 'BancoDeVenezuela';
  state.values.operatingBank = valid;
  saveInputs();
  await fetchMethodBenchmarks(true).catch(() => {});
  const sel = resolveBankSelection();
  logEvent(
    'cfg',
    valid === 'AUTO_BEST'
      ? `Banco operativo: Mejor selección (Auto) → ${sel.reason}`
      : `Banco operativo cambiado a: ${sel.sellBankLabel}`
  );
  await tick(true);
  return getState();
}

export function toggleAutoLoop(paused: boolean): AppState {
  state.autoLoopPaused = paused;
  logEvent('cfg', paused ? 'Iteración automática pausada (usá «Siguiente iteración» cuando quieras)' : 'Iteración automática reanudada');
  scheduleNextTick();
  return getState();
}

export function setInputs(payload: {
  values?: Partial<PlanInputs>;
  locks?: Partial<PlanLocks>;
}): AppState {
  const values = payload.values || {};
  const locks = payload.locks || {};

  if (typeof values.bufferEnabled === 'boolean') {
    state.values.bufferEnabled = values.bufferEnabled;
    if (!values.bufferEnabled) state.values.bufferMin = 0;
  }
  if (values.strategyProfile && VALID_PROFILES.includes(values.strategyProfile)) {
    state.values.strategyProfile = values.strategyProfile;
    logEvent('cfg', `Perfil de estrategia cambiado a: ${values.strategyProfile}`);
  }
  if (values.intervalSec != null) {
    const sec = Math.round(Number(values.intervalSec));
    if (Number.isFinite(sec) && sec >= 3 && sec <= 300) {
      state.values.intervalSec = sec;
      scheduleNextTick();
      logEvent('cfg', `Intervalo de iteración ajustado a ${sec}s`);
    }
  }
  if (values.sessionUsdtCap != null) {
    const cap = Number(values.sessionUsdtCap);
    if (Number.isFinite(cap) && cap >= 0) {
      state.values.sessionUsdtCap = clamp(r2(cap), 0, 1000000);
      logEvent(
        'cfg',
        state.values.sessionUsdtCap > 0
          ? `Tope operativo USDT para la jornada fijado en ${fmtUsdt(state.values.sessionUsdtCap)}`
          : 'Tope operativo USDT removido (usando todo Funding disponible)'
      );
    }
  }

  for (const k of LOCKABLE) {
    if (typeof locks[k] === 'boolean') state.locks[k] = locks[k]!;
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
  refreshPlan();
  return getState();
}

export function reconcileVes(real: number): AppState {
  const n = Number(real);
  if (!Number.isFinite(n) || n < 0) return getState();
  const created = !state.ledger.expected;
  const e =
    state.ledger.expected ??
    (state.ledger.expected = {
      spot: state.account.spot?.total ?? 0,
      funding: state.account.funding?.total ?? 0,
      ves: 0,
    });
  if (!created) {
    const diff = n - e.ves;
    if (Math.abs(diff) >= 1) {
      const m = midPrice();
      logFlow('VES', diff, m > 0 ? diff / m : 0, diff > 0 ? 'entrada' : 'salida', 'Reconciliación BDV');
    }
  }
  e.ves = n;
  state.values.ves = n;
  state.ledger.vesConfirmedAt = Date.now();
  saveLedger();
  saveInputs();
  logEvent('cfg', `Saldo VES en BDV confirmado: ${fmtVes(n)} VES`);
  refreshPlan();
  return getState();
}

export function startSession(): { ok: boolean; error?: string; state?: AppState } {
  if (state.session?.active) return { ok: true, state: getState() };
  if (!state.demo && !state.account.funding) {
    return { ok: false, error: 'Conectá Binance y esperá la lectura de Funding primero' };
  }
  const e = state.ledger.expected || { spot: 0, funding: 0, ves: state.values.ves };
  const m = midPrice();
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
  };
  saveSession();
  logEvent('phase', `Jornada iniciada · Base ${fmtUsdt(spot + funding)} USDT + ${fmtVes(e.ves)} VES`);
  refreshPlan();
  return { ok: true, state: getState() };
}

export function stopSession(reason = 'manual'): { ok: boolean; error?: string; state?: AppState } {
  const s = state.session;
  if (!s || !s.active) return { ok: false, error: 'No hay jornada activa' };
  s.active = false;
  s.closedAt = Date.now();
  s.closeReason = reason;
  saveSession();
  logEvent('phase', `Jornada cerrada (${reason})`);
  refreshPlan();
  return { ok: true, state: getState() };
}

export async function toggleAdStatus(
  side: AdSide,
  targetStatus: 1 | 3
): Promise<{ ok: boolean; error?: string; state: AppState }> {
  const ad = state.account.ads.find((a) => a.tradeType === side && a.status !== 4);
  if (!ad) {
    return { ok: false, error: `No hay anuncio de ${side === 'SELL' ? 'VENTA' : 'COMPRA'} registrado`, state: getState() };
  }
  if (state.demo) {
    ad.status = targetStatus;
    state.account.prevAdSnap.set(
      `${ad.tradeType}:${ad.advNo}`,
      `${ad.status}|${ad.price.toFixed(2)}|${Math.round(ad.minVes)}|${Math.round(ad.maxVes)}`
    );
    logEvent(
      'protect',
      `Anuncio de ${side === 'SELL' ? 'VENTA' : 'COMPRA'} puesto en ${targetStatus === 1 ? 'Online' : 'Offline'}`
    );
    await fetchMarket();
    refreshPlan();
    return { ok: true, state: getState() };
  }
  if (state.adControlMode === 'sapi_merchant') {
    const res = await bx.updateOfficialSapiAdStatus(state.credentials, ad.advNo, targetStatus);
    if (!res.ok) return { ok: false, error: res.error || 'Error API Binance', state: getState() };
    ad.status = targetStatus;
    logEvent('protect', `API Binance: anuncio de ${side} cambiado a ${targetStatus === 1 ? 'Online' : 'Offline'}`);
    refreshPlan();
    return { ok: true, state: getState() };
  }
  return {
    ok: false,
    error:
      'Tu cuenta regular no tiene permiso SAPI para cambiar estado de anuncios. Hacelo en Binance P2P y el planificador lo detectará automáticamente.',
    state: getState(),
  };
}

export async function emergencyPauseAll(): Promise<AppState> {
  state.plannerActive = false;
  state.windDownTarget = 'NONE';
  if (state.demo) {
    for (const ad of state.account.ads) ad.status = 3;
    await fetchMarket();
  } else if (state.adControlMode === 'sapi_merchant') {
    for (const ad of state.account.ads) {
      if (ad.status === 1) {
        const res = await bx.updateOfficialSapiAdStatus(state.credentials, ad.advNo, 3);
        if (res.ok) ad.status = 3;
      }
    }
  }
  logEvent('protect', 'PAUSA DE EMERGENCIA: flujo detenido y anuncios pasados a Offline.');
  refreshPlan();
  return getState();
}

export async function executeTransfer(
  direction: 'MAIN_FUNDING' | 'FUNDING_MAIN',
  amount: number
): Promise<{ ok: boolean; error?: string; tranId?: string; state: AppState }> {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) {
    return { ok: false, error: 'Ingresá un monto USDT válido mayor a 0', state: getState() };
  }
  if (direction !== 'MAIN_FUNDING' && direction !== 'FUNDING_MAIN') {
    return { ok: false, error: 'Dirección de transferencia inválida', state: getState() };
  }

  if (state.demo) {
    const spot = state.account.spot!;
    const fund = state.account.funding!;
    if (direction === 'MAIN_FUNDING') {
      if (n > spot.free + 0.0001) {
        return { ok: false, error: `Spot libre insuficiente (${fmtUsdt(spot.free)} USDT)`, state: getState() };
      }
      spot.free = r4(spot.free - n);
      spot.total = r4(spot.free + spot.locked);
      fund.free = r4(fund.free + n);
      fund.total = r4(fund.free + fund.freeze + fund.withdrawing);
    } else {
      if (n > fund.free + 0.0001) {
        return { ok: false, error: `Funding libre insuficiente (${fmtUsdt(fund.free)} USDT)`, state: getState() };
      }
      fund.free = r4(fund.free - n);
      fund.total = r4(fund.free + fund.freeze + fund.withdrawing);
      spot.free = r4(spot.free + n);
      spot.total = r4(spot.free + spot.locked);
    }
    if (state.ledger.expected) {
      state.ledger.expected.spot = spot.total;
      state.ledger.expected.funding = fund.total;
    }
    logFlow(
      'USDT',
      direction === 'MAIN_FUNDING' ? n : -n,
      0,
      'transferencia',
      direction === 'MAIN_FUNDING' ? 'Spot → Funding (Demo)' : 'Funding → Spot (Demo)'
    );
    saveLedger();
    refreshPlan();
    return { ok: true, tranId: `demo-${Date.now()}`, state: getState() };
  }

  try {
    const res = await bx.universalTransfer(state.credentials, direction, n);
    logFlow(
      'USDT',
      direction === 'MAIN_FUNDING' ? n : -n,
      0,
      'transferencia',
      direction === 'MAIN_FUNDING' ? `Spot → Funding (#${res.tranId})` : `Funding → Spot (#${res.tranId})`
    );
    await fetchAccount(true);
    initAndReconcileBalances();
    saveLedger();
    refreshPlan();
    return { ok: true, tranId: res.tranId, state: getState() };
  } catch (e) {
    const msg = (e as Error).message || 'Transferencia rechazada por Binance';
    logEvent('error', `Transferencia fallida: ${msg}`);
    return { ok: false, error: msg, state: getState() };
  }
}

export async function switchMode(demo: boolean): Promise<AppState> {
  if (state.demo === demo) return getState();
  state.demo = demo;
  state.plannerActive = false;
  state.windDownTarget = 'NONE';
  const loaded = loadInputs(demo);
  state.values = loaded.values;
  state.locks = loaded.locks;
  state.ledger = loadLedger(demo);
  state.session = readJson<StoredSession | null>(dataPaths(demo).session, null);
  state.account.prevAdSnap.clear();

  if (demo) {
    initDemoState();
  } else {
    if (!state.ledger.expected) {
      state.ledger.expected = { spot: 0, funding: 0, ves: Number(state.values.ves || 0) };
      state.ledger.balancesInit = false;
    }
    state.adControlMode = 'assisted_public_book';
    state.account.spot = null;
    state.account.funding = null;
    state.account.ads = [];
    state.account.orders = [];
    state.account.adsReadable = false;
    logEvent('sys', 'Cambiado a Modo Real (API oficial de Binance).');
  }
  await tick(true);
  return getState();
}

export function saveCredentials(payload: {
  apiKey?: string;
  apiSecret?: string;
  p2pNickname?: string;
  clear?: boolean;
}): { ok: boolean; changed: boolean } {
  const credFile = path.join(ROOT, 'data', 'real', 'credentials.json');
  let changed = false;

  if (payload.clear) {
    state.credentials = { apiKey: '', apiSecret: '', p2pNickname: '' };
    writeJson(credFile, state.credentials);
    logEvent('cfg', 'Credenciales eliminadas del servidor.');
    refreshPlan();
    return { ok: true, changed: true };
  }

  if (typeof payload.apiKey === 'string' && payload.apiKey.trim() && !payload.apiKey.includes('•')) {
    state.credentials.apiKey = payload.apiKey.trim();
    changed = true;
  }
  if (typeof payload.apiSecret === 'string' && payload.apiSecret.trim() && !payload.apiSecret.includes('•')) {
    state.credentials.apiSecret = payload.apiSecret.trim();
    changed = true;
  }
  if (typeof payload.p2pNickname === 'string') {
    const clean = payload.p2pNickname.trim();
    if (clean !== state.credentials.p2pNickname) {
      state.credentials.p2pNickname = clean;
      changed = true;
    }
  }

  if (changed) {
    writeJson(credFile, state.credentials);
    state.account.spotError = null;
    state.account.fundingError = null;
    state.account.ordersError = null;
    logEvent('cfg', 'Credenciales oficiales y apodo P2P actualizados en servidor.');
  }
  refreshPlan();
  return { ok: true, changed };
}

export async function testCredentialsNow() {
  if (state.demo && !hasCreds()) {
    return {
      ok: true,
      demo: true,
      restrictions: state.account.restrictions,
      spot: { ok: true, free: state.account.spot?.free ?? 0, locked: 0 },
      funding: { ok: true, free: state.account.funding?.free ?? 0, freeze: state.account.funding?.freeze ?? 0 },
      c2c: { ok: true, count: state.account.orders.length },
      sapiAds: { ok: true, merchantRestricted: false, count: state.account.ads.length, error: null },
    };
  }
  const res = await bx.testOfficialCredentials(state.credentials);
  return { ok: true, demo: false, ...res };
}

export function verifyAck(): AppState {
  const plan = state.plan || refreshPlan();
  const p = plan.proposal;
  if (!p || p.sellPrice == null || p.buyPrice == null) return getState();
  state.manualAck = {
    at: Date.now(),
    values: {
      sellPrice: p.sellPrice,
      buyPrice: p.buyPrice,
      adMin: p.adMin,
      adMax: p.adMax,
      ticket: p.ticket,
    },
  };
  logEvent('ok', 'Confirmación manual de anuncios registrada (válida hasta que cambie el plan).');
  refreshPlan();
  return getState();
}

export function resetValues(): AppState {
  const ves = state.values.ves;
  state.values = { ...DEFAULT_VALUES, ves };
  state.locks = { ...DEFAULT_LOCKS };
  saveInputs();
  scheduleNextTick();
  logEvent('cfg', 'Variables restauradas a valores automáticos (el saldo VES se conserva).');
  refreshPlan();
  return getState();
}

export async function demoSimulate(
  action:
    | 'apply_plan'
    | 'fill_sell'
    | 'fill_buy'
    | 'squeeze_spread'
    | 'restore_spread'
    | 'toggle_outlier'
    | 'manual_edit_sell'
    | 'manual_toggle_sell'
): Promise<{ ok: boolean; error?: string; state: AppState }> {
  if (!state.demo) {
    return { ok: false, error: 'El simulador solo está disponible en Modo Demo', state: getState() };
  }
  const plan = state.plan || refreshPlan();
  const p = plan.proposal;

  if (action === 'apply_plan') {
    if (!p.sellPrice || !p.buyPrice) return { ok: false, error: 'Sin plan calculado aún', state: getState() };
    state.account.ads = [
      {
        advNo: 'demo-sell-01',
        tradeType: 'SELL',
        price: p.sellPrice,
        minVes: p.sellMinVes,
        maxVes: p.sellMaxVes,
        surplus: Math.max(p.sellAdUsdt, 1500),
        initAmount: Math.max(p.sellAdUsdt, 1500),
        status: state.plannerActive ? 1 : 3,
        asset: 'USDT',
        fiat: 'VES',
        source: 'demo',
      },
      {
        advNo: 'demo-buy-01',
        tradeType: 'BUY',
        price: p.buyPrice,
        minVes: p.buyMinVes,
        maxVes: p.buyMaxVes,
        surplus: Math.max(p.buyAdUsdt, 1500),
        initAmount: Math.max(p.buyAdUsdt, 1500),
        status: state.plannerActive ? 1 : 3,
        asset: 'USDT',
        fiat: 'VES',
        source: 'demo',
      },
    ];
    logEvent('ok', 'Demo: anuncios sincronizados exactamente con la estrategia propuesta.');
  } else if (action === 'fill_sell' || action === 'fill_buy') {
    const isSell = action === 'fill_sell';
    const price = isSell ? (p.sellPrice ?? 112.39) : (p.buyPrice ?? 109.51);
    const ticketVes = Math.max(25000, Math.min(p.ticket || 100000, 150000));
    const amount = r2(ticketVes / price);
    const commission = r4(amount * (state.values.feePct / 100));
    const fund = state.account.funding!;

    if (isSell && fund.free + fund.freeze < amount + commission) {
      return { ok: false, error: 'USDT insuficiente en Funding Demo para simular venta', state: getState() };
    }
    if (!isSell && (state.ledger.expected?.ves ?? 0) < ticketVes) {
      return { ok: false, error: 'Saldo VES insuficiente en Demo para simular compra', state: getState() };
    }

    const order: OrderRecord = {
      id: `demo-fill-${Date.now()}`,
      orderNumber: String(Math.floor(20480000000000 + Math.random() * 999999999)),
      tradeType: isSell ? 'SELL' : 'BUY',
      asset: 'USDT',
      fiat: 'VES',
      amount,
      price,
      totalPrice: r2(amount * price),
      commission,
      status: 'COMPLETED',
      completed: true,
      isActive: false,
      createTime: Date.now() - 120000,
      confirmTime: Date.now(),
      nickname: isSell ? 'CompradorBDV_Sim' : 'VendedorBDV_Sim',
      payMethod: 'Banco de Venezuela',
    };

    if (isSell) {
      fund.free = Math.max(0, r4(fund.free - (amount + commission)));
      fund.total = r4(fund.free + fund.freeze + fund.withdrawing);
    } else {
      fund.free = r4(fund.free + (amount - commission));
      fund.total = r4(fund.free + fund.freeze + fund.withdrawing);
    }
    state.account.orders.unshift(order);
    applyFill(order);
  } else if (action === 'squeeze_spread') {
    state.demoMarket.squeeze = true;
    logEvent('warn', 'Demo: spread del mercado comprimido debajo de comisiones (prueba de Auto-Protección).');
  } else if (action === 'restore_spread') {
    state.demoMarket.squeeze = false;
    logEvent('ok', 'Demo: spread saludable restaurado en el libro.');
  } else if (action === 'toggle_outlier') {
    state.demoMarket.injectOutlier = !state.demoMarket.injectOutlier;
    logEvent(
      'cfg',
      state.demoMarket.injectOutlier
        ? 'Demo: inyectado anuncio #1 anómalo (outlier) y cebo de baja liquidez.'
        : 'Demo: removidos anuncios cebo/anómalos del libro.'
    );
  } else if (action === 'manual_edit_sell') {
    const sell = state.account.ads.find((a) => a.tradeType === 'SELL');
    if (sell) {
      sell.price = r2((p.sellPrice ?? 112.39) + 0.85);
      sell.manualChangeDetected = true;
      sell.lastManualChangeAt = Date.now();
      logEvent('warn', `Cambio manual detectado en Binance: VENTA editada a ${sell.price.toFixed(2)} VES.`);
    }
  } else if (action === 'manual_toggle_sell') {
    const sell = state.account.ads.find((a) => a.tradeType === 'SELL');
    if (sell) {
      sell.status = (sell.status === 1 ? 3 : 1) as BinanceAdStatus;
      sell.manualChangeDetected = true;
      sell.lastManualChangeAt = Date.now();
      logEvent(
        'ok',
        `Cambio manual detectado en Binance: VENTA pasada a ${sell.status === 1 ? 'Online' : 'Offline'}.`
      );
    }
  }

  await tick(true);
  return { ok: true, state: getState() };
}

export function getServerConfig() {
  return {
    host: bootConfig.host,
    port: bootConfig.port,
    demo: state.demo,
  };
}
