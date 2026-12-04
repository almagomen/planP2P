import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAdIssues,
  computeMethodSnapshot,
  computeOwnAdRank,
  computeStrategyPlan,
  evaluateRangeBands,
  evaluateTop5,
  filterBookSide,
  selectBestBankPair,
} from './strategy';
import type { BookAd, MethodMarketSnapshot, OwnAd, PlanInputs, PlanLocks } from '../shared/types';

function makeBookAd(
  advNo: string,
  price: number,
  capacityVes = 250000,
  nick = 'Trader'
): BookAd {
  return {
    advNo,
    price,
    minVes: 15000,
    maxVes: capacityVes,
    surplus: capacityVes / price,
    capacityVes,
    nick,
  };
}

const baseValues: PlanInputs = {
  ves: 400000,
  bufferEnabled: false,
  bufferMin: 0,
  ticketVes: 150000,
  spreadTarget: 1.0,
  feePct: 0.25,
  adMinVes: 30000,
  adMaxVes: 150000,
  strategyProfile: 'optimal_top5',
  intervalSec: 10,
  sessionUsdtCap: 0,
  operatingBank: 'BancoDeVenezuela',
};

const baseLocks: PlanLocks = {
  bufferMin: false,
  ticketVes: false,
  spreadTarget: true,
  feePct: true,
  adMinVes: false,
  adMaxVes: false,
};

test('filterBookSide excludes own ads by advNo and nickname to prevent self-undercutting', () => {
  const asks: BookAd[] = [
    makeBookAd('my-sell-1', 110.0, 300000, 'MiAliasP2P'),
    makeBookAd('comp-1', 110.5, 300000, 'CompA'),
    makeBookAd('comp-2', 110.7, 300000, 'CompB'),
  ];
  const res = filterBookSide(asks, 'asks', new Set(['my-sell-1']), 'mialiasp2p', 20000);
  assert.equal(res.annotated[0].isOwn, true);
  assert.equal(res.annotated[0].filterReason, 'own');
  assert.equal(res.valid.length, 2);
  assert.equal(res.valid[0].advNo, 'comp-1');
});

test('filterBookSide flags low-liquidity bait ads and anomalous #1 price outliers', () => {
  const asks: BookAd[] = [
    makeBookAd('bait-tiny', 105.0, 4000, 'CeboMini'),
    makeBookAd('outlier-1', 108.0, 300000, 'OutlierDump'), // ~1.8% below #2!
    makeBookAd('mkt-2', 110.0, 300000, 'Market2'),
    makeBookAd('mkt-3', 110.1, 300000, 'Market3'),
    makeBookAd('mkt-4', 110.2, 300000, 'Market4'),
  ];
  const res = filterBookSide(asks, 'asks', new Set(), '', 25000);
  assert.equal(res.annotated[0].filterReason, 'low_liquidity');
  assert.equal(res.annotated[1].filterReason, 'price_outlier');
  assert.equal(res.lowLiquidityCount, 1);
  assert.equal(res.outliersCount, 1);
  assert.equal(res.valid[0].advNo, 'mkt-2');
});

test('filterBookSide does not false-positive on normal uniform-step order book ladders', () => {
  const bids: BookAd[] = [
    makeBookAd('b1', 109.5, 300000, 'Bid1'),
    makeBookAd('b2', 109.12, 300000, 'Bid2'),
    makeBookAd('b3', 108.72, 300000, 'Bid3'),
    makeBookAd('b4', 108.35, 300000, 'Bid4'),
    makeBookAd('b5', 107.98, 300000, 'Bid5'),
  ];
  const res = filterBookSide(bids, 'bids', new Set(), '', 25000);
  assert.equal(res.outliersCount, 0);
  assert.equal(res.valid.length, 5);
  assert.equal(res.valid[0].advNo, 'b1');
});

test('evaluateTop5 selects optimal profit index vs aggressive #1 vs conservative profile', () => {
  const asks: BookAd[] = [
    makeBookAd('a1', 108.0, 200000),
    makeBookAd('a2', 111.0, 300000),
    makeBookAd('a3', 111.5, 300000),
    makeBookAd('a4', 112.0, 300000),
    makeBookAd('a5', 112.4, 300000),
  ];
  const bids: BookAd[] = [
    makeBookAd('b1', 107.6, 200000), // tight gross 0.40 at #1 (negative after 0.25%x2 fee!)
    makeBookAd('b2', 107.0, 300000), // strong gross 4.00 at #2
    makeBookAd('b3', 106.8, 300000),
    makeBookAd('b4', 106.5, 300000),
    makeBookAd('b5', 106.2, 300000),
  ];

  const opt = evaluateTop5(asks, bids, 150000, 0.0025, 1.5, 'optimal_top5');
  assert.ok(opt.selected && opt.selected.rank >= 2);
  const maxIndex = Math.max(...opt.candidates.map((c) => c.profitIndex));
  assert.equal(opt.selected.profitIndex, maxIndex);

  const agg = evaluateTop5(asks, bids, 150000, 0.0025, 1.5, 'aggressive');
  assert.equal(agg.selected?.rank, 1);

  const cons = evaluateTop5(asks, bids, 150000, 0.0025, 1.5, 'conservative');
  assert.ok((cons.selected?.rank ?? 0) >= 3);
});

test('Binance advStatus 1 is Online and status 3 is Offline (fixes inverted bug)', () => {
  const onlineAd: OwnAd = {
    advNo: 'sell-1',
    tradeType: 'SELL',
    price: 110.99,
    surplus: 2000,
    initAmount: 2000,
    minVes: 20000,
    maxVes: 200000,
    status: 1,
    asset: 'USDT',
    fiat: 'VES',
    source: 'demo',
  };
  const offlineAd: OwnAd = { ...onlineAd, status: 3 };

  const issuesOnline = computeAdIssues(onlineAd, 'SELL', 110.99, 150000, 30000, 150000, 1351);
  assert.equal(issuesOnline.length, 0);

  const issuesOffline = computeAdIssues(offlineAd, 'SELL', 110.99, 150000, 30000, 150000, 1351);
  assert.ok(issuesOffline.some((i) => i.kind === 'offline'));

  const rankOnline = computeOwnAdRank(onlineAd, [makeBookAd('sell-1', 110.99)], new Set(['sell-1']), '');
  assert.equal(rankOnline.rank, 1);
  const rankOffline = computeOwnAdRank(offlineAd, [makeBookAd('sell-1', 110.99)], new Set(['sell-1']), '');
  assert.equal(rankOffline.rank, null);
});

test('Planner stays in ESPERA standby until explicitly started, and optional buffer expands ticket', () => {
  const asks = [makeBookAd('a1', 112.0, 500000), makeBookAd('a2', 112.2, 500000), makeBookAd('a3', 112.4, 500000)];
  const bids = [makeBookAd('b1', 108.0, 500000), makeBookAd('b2', 107.8, 500000), makeBookAd('b3', 107.6, 500000)];

  const standbyNoBuffer = computeStrategyPlan({
    demo: true,
    plannerActive: false,
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, ves: 300000, bufferEnabled: false },
    locks: baseLocks,
    vesExpected: 300000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 5000, freeze: 0, withdrawing: 0, total: 5000 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds: [],
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: false,
  });

  assert.equal(standbyNoBuffer.phase, 'ESPERA');
  assert.equal(standbyNoBuffer.autoProtect.sellAction, 'none');
  assert.equal(standbyNoBuffer.proposal.bufferMin, 0);
  assert.equal(standbyNoBuffer.proposal.ticket, 300000);

  const withBuffer = computeStrategyPlan({
    demo: true,
    plannerActive: false,
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, ves: 300000, bufferEnabled: true },
    locks: baseLocks,
    vesExpected: 300000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 5000, freeze: 0, withdrawing: 0, total: 5000 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds: [],
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: false,
  });

  assert.ok(withBuffer.proposal.bufferMin > 0);
  assert.ok(withBuffer.proposal.ticket < standbyNoBuffer.proposal.ticket);
});

test('Auto-protect pauses online ad when margin turns negative once planner is active', () => {
  const asks = [makeBookAd('a1', 110.1, 400000), makeBookAd('a2', 110.2, 400000)];
  const bids = [makeBookAd('b1', 110.0, 400000), makeBookAd('b2', 109.9, 400000)];
  const ownAds: OwnAd[] = [
    {
      advNo: 'own-sell',
      tradeType: 'SELL',
      price: 110.09,
      surplus: 3000,
      initAmount: 3000,
      minVes: 20000,
      maxVes: 250000,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
    {
      advNo: 'own-buy',
      tradeType: 'BUY',
      price: 110.01,
      surplus: 3000,
      initAmount: 3000,
      minVes: 20000,
      maxVes: 250000,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
  ];

  const plan = computeStrategyPlan({
    demo: true,
    plannerActive: true,
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: baseValues,
    locks: baseLocks,
    vesExpected: 400000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 4000, freeze: 0, withdrawing: 0, total: 4000 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds,
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: true,
  });

  assert.equal(plan.phase, 'SIN_MARGEN');
  assert.equal(plan.autoProtect.sellAction, 'pause');
  assert.equal(plan.autoProtect.buyAction, 'pause');
});

test('evaluateRangeBands detects higher-opportunity ticket band and asymmetric side limits', () => {
  const asks: BookAd[] = [
    { ...makeBookAd('a1', 110.2, 60000), minVes: 12000, maxVes: 60000, monthOrderCount: 150 },
    { ...makeBookAd('a2', 113.0, 220000), minVes: 30000, maxVes: 220000, monthOrderCount: 900 },
    { ...makeBookAd('a3', 113.4, 300000), minVes: 40000, maxVes: 300000, monthOrderCount: 820 },
  ];
  const bids: BookAd[] = [
    { ...makeBookAd('b1', 109.9, 60000), minVes: 15000, maxVes: 60000, monthOrderCount: 140 },
    { ...makeBookAd('b2', 108.5, 240000), minVes: 45000, maxVes: 240000, monthOrderCount: 880 },
    { ...makeBookAd('b3', 108.1, 320000), minVes: 55000, maxVes: 320000, monthOrderCount: 790 },
  ];

  const evalRes = evaluateRangeBands(asks, bids, 260000, 0.0025, 1.0, 'optimal_top5');
  assert.ok(evalRes.bands.length >= 2);
  assert.ok(evalRes.selected);
  // Larger band with wider spread + higher order volume should beat tight micro band
  assert.notEqual(evalRes.selected.id, 'micro');
  assert.ok(evalRes.selected.buyMinVes >= evalRes.selected.sellMinVes);

  // Verify computeStrategyPlan respects FIJO lock on limits while surfacing rangeOpportunityNote
  const planFixed = computeStrategyPlan({
    demo: true,
    plannerActive: true,
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, adMinVes: 15000, adMaxVes: 45000, ves: 260000 },
    locks: { ...baseLocks, adMinVes: true, adMaxVes: true },
    vesExpected: 260000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 3000, freeze: 0, withdrawing: 0, total: 3000 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds: [],
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: false,
  });

  assert.equal(planFixed.proposal.sellMinVes, 15000);
  assert.equal(planFixed.proposal.sellMaxVes, 45000);
  assert.ok(planFixed.proposal.rangeOpportunityNote);
  assert.ok(planFixed.projection.fourTurnsUsdt > 0);
});

test('computeMethodSnapshot excludes #1 outlier and computes method spread, depth, and history', () => {
  const asks: BookAd[] = [
    makeBookAd('out-1', 1070.0, 200000, 'OutlierAsk'), // anomalous dump >1% below #2
    makeBookAd('a2', 1085.0, 250000, 'ValidAsk1'),
    makeBookAd('a3', 1086.0, 250000, 'ValidAsk2'),
    makeBookAd('a4', 1087.0, 250000, 'ValidAsk3'),
  ];
  const bids: BookAd[] = [
    makeBookAd('b1', 1078.0, 200000, 'ValidBid1'),
    makeBookAd('b2', 1077.0, 200000, 'ValidBid2'),
    makeBookAd('b3', 1076.0, 200000, 'ValidBid3'),
  ];

  const snap = computeMethodSnapshot('PagoMovil', 'Pago Móvil', asks, bids, 0.0025, 20000, [], 1700000000000);
  assert.ok(snap);
  assert.equal(snap.sellPrice, 1085.0);
  assert.equal(snap.buyPrice, 1078.0);
  assert.equal(snap.grossSpread, 7.0);
  assert.ok(snap.netSpread > 0 && snap.netSpread < 7.0);
  assert.equal(snap.askDepthVes, 750000);
  assert.equal(snap.bidDepthVes, 600000);
  assert.equal(snap.history.length, 1);
});

test('sessionUsdtCap optionally caps effectiveFundingAvail, ticket, and sellAdUsdt without tripping usdtOk', () => {
  const asks = [makeBookAd('a1', 112.0, 500000), makeBookAd('a2', 112.4, 500000), makeBookAd('a3', 112.8, 500000)];
  const bids = [makeBookAd('b1', 108.0, 500000), makeBookAd('b2', 107.6, 500000), makeBookAd('b3', 107.2, 500000)];

  const capped = computeStrategyPlan({
    demo: true,
    plannerActive: true,
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, ves: 400000, sessionUsdtCap: 500 },
    locks: baseLocks,
    vesExpected: 400000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 3000, freeze: 0, withdrawing: 0, total: 3000 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds: [],
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: true,
  });

  assert.equal(capped.balances.fundingAvail, 3000);
  assert.equal(capped.balances.sessionUsdtCap, 500);
  assert.equal(capped.balances.effectiveFundingAvail, 500);
  assert.ok(capped.proposal.sellAdUsdt <= 500);
  assert.ok(capped.proposal.ticket <= 500 * 113);
  const usdtCheck = capped.checks.find((c) => c.id === 'usdt');
  assert.equal(usdtCheck?.ok, true);
});

test('Controlled wind-down into USDT pauses SELL, keeps BUY active, then pauses both when VES < MIN_TICKET', () => {
  const asks = [makeBookAd('a1', 112.0, 500000), makeBookAd('a2', 112.4, 500000)];
  const bids = [makeBookAd('b1', 108.0, 500000), makeBookAd('b2', 107.6, 500000)];
  const ownAds: OwnAd[] = [
    {
      advNo: 'own-sell',
      tradeType: 'SELL',
      price: 111.99,
      surplus: 2000,
      initAmount: 2000,
      minVes: 20000,
      maxVes: 250000,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
    {
      advNo: 'own-buy',
      tradeType: 'BUY',
      price: 108.01,
      surplus: 2000,
      initAmount: 2000,
      minVes: 20000,
      maxVes: 250000,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
  ];

  const windingUsdt = computeStrategyPlan({
    demo: true,
    plannerActive: true,
    windDownTarget: 'USDT',
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, strategyProfile: 'aggressive', ves: 160000 },
    locks: baseLocks,
    vesExpected: 160000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 2000, freeze: 0, withdrawing: 0, total: 2000 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds,
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: true,
  });

  assert.equal(windingUsdt.phase, 'CERRANDO_USDT');
  assert.equal(windingUsdt.autoProtect.sellAction, 'pause');
  assert.notEqual(windingUsdt.autoProtect.buyAction, 'pause');

  // Once VES drops below MIN_TICKET (10,000 Bs.), BUY should pause too
  const finishedUsdt = computeStrategyPlan({
    demo: true,
    plannerActive: true,
    windDownTarget: 'USDT',
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, strategyProfile: 'aggressive', ves: 4000 },
    locks: baseLocks,
    vesExpected: 4000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 3500, freeze: 0, withdrawing: 0, total: 3500 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds,
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: true,
  });

  assert.equal(finishedUsdt.phase, 'CERRANDO_USDT');
  assert.equal(finishedUsdt.autoProtect.sellAction, 'pause');
  assert.equal(finishedUsdt.autoProtect.buyAction, 'pause');
});

test('Controlled wind-down into VES pauses BUY, keeps SELL active, then pauses both when operational USDT < MIN_TICKET', () => {
  const asks = [makeBookAd('a1', 112.0, 500000), makeBookAd('a2', 112.4, 500000)];
  const bids = [makeBookAd('b1', 108.0, 500000), makeBookAd('b2', 107.6, 500000)];
  const ownAds: OwnAd[] = [
    {
      advNo: 'own-sell',
      tradeType: 'SELL',
      price: 111.99,
      surplus: 1500,
      initAmount: 1500,
      minVes: 20000,
      maxVes: 250000,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
    {
      advNo: 'own-buy',
      tradeType: 'BUY',
      price: 108.01,
      surplus: 1500,
      initAmount: 1500,
      minVes: 20000,
      maxVes: 250000,
      status: 1,
      asset: 'USDT',
      fiat: 'VES',
      source: 'demo',
    },
  ];

  const windingVes = computeStrategyPlan({
    demo: true,
    plannerActive: true,
    windDownTarget: 'VES',
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, strategyProfile: 'aggressive', ves: 200000, sessionUsdtCap: 1000 },
    locks: baseLocks,
    vesExpected: 200000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 2500, freeze: 0, withdrawing: 0, total: 2500 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds,
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: true,
  });

  assert.equal(windingVes.phase, 'CERRANDO_VES');
  assert.equal(windingVes.autoProtect.buyAction, 'pause');
  assert.notEqual(windingVes.autoProtect.sellAction, 'pause');
  assert.ok(windingVes.proposal.sellAdUsdt <= 1000);

  // Once operational USDT value drops below MIN_TICKET (~< 89 USDT at 112 Bs.), SELL pauses too
  const finishedVes = computeStrategyPlan({
    demo: true,
    plannerActive: true,
    windDownTarget: 'VES',
    hasCreds: false,
    p2pNickname: 'DemoTrader',
    adControlMode: 'demo',
    values: { ...baseValues, strategyProfile: 'aggressive', ves: 400000 },
    locks: baseLocks,
    vesExpected: 400000,
    spot: { free: 0, locked: 0, total: 0 },
    funding: { free: 30, freeze: 0, withdrawing: 0, total: 30 },
    spotError: null,
    fundingError: null,
    ordersError: null,
    adsReadable: true,
    adsError: null,
    ownAds,
    orders: [],
    history: [],
    market: { asks, bids, at: Date.now(), stale: false, error: null },
    manualAck: { at: 0, values: null },
    sessionActive: true,
  });

  assert.equal(finishedVes.phase, 'CERRANDO_VES');
  assert.equal(finishedVes.autoProtect.sellAction, 'pause');
  assert.equal(finishedVes.autoProtect.buyAction, 'pause');
});

test('selectBestBankPair defaults to BancoDeVenezuela and picks optimal sell & buy banks in AUTO_BEST mode', () => {
  const mkSnap = (
    id: MethodMarketSnapshot['id'],
    label: string,
    sellPrice: number,
    buyPrice: number,
    depth = 400000
  ): MethodMarketSnapshot => {
    const gross = sellPrice - buyPrice;
    const net = gross - 0.0025 * (sellPrice + buyPrice);
    return {
      id,
      label,
      sellPrice,
      buyPrice,
      midPrice: (sellPrice + buyPrice) / 2,
      grossSpread: gross,
      grossSpreadPct: (gross / sellPrice) * 100,
      netSpread: net,
      netSpreadPct: (net / sellPrice) * 100,
      askDepthVes: depth,
      bidDepthVes: depth,
      updatedAt: Date.now(),
      history: [],
    };
  };

  const benchmarks: MethodMarketSnapshot[] = [
    mkSnap('ALL', 'Mercado General', 114.0, 108.0, 1000000), // excluded from individual bank picks
    mkSnap('BancoDeVenezuela', 'Banco de Venezuela', 112.0, 109.5, 900000),
    mkSnap('Banesco', 'Banesco', 112.4, 109.6, 800000),
    mkSnap('Mercantil', 'Mercantil', 113.5, 110.2, 600000), // highest SELL price
    mkSnap('Provincial', 'BBVA Provincial', 112.1, 108.8, 500000), // lowest BUY price
  ];

  // Fixed bank mode keeps both sides on BancoDeVenezuela while surfacing recommendation
  const bdv = selectBestBankPair(benchmarks, 0.0025, 'BancoDeVenezuela');
  assert.equal(bdv.sellBankId, 'BancoDeVenezuela');
  assert.equal(bdv.buyBankId, 'BancoDeVenezuela');
  assert.equal(bdv.isCrossBank, false);
  assert.ok(bdv.crossBankNetSpread > bdv.sameBankNetSpread);

  // AUTO_BEST picks Mercantil for SELL and Provincial for BUY
  const autoCross = selectBestBankPair(benchmarks, 0.0025, 'AUTO_BEST');
  assert.equal(autoCross.sellBankId, 'Mercantil');
  assert.equal(autoCross.buyBankId, 'Provincial');
  assert.equal(autoCross.isCrossBank, true);

  // When a single bank dominates both sides, AUTO_BEST keeps both sides on that single bank
  const singleDomBenchmarks: MethodMarketSnapshot[] = [
    mkSnap('BancoDeVenezuela', 'Banco de Venezuela', 113.2, 108.9, 900000),
    mkSnap('Banesco', 'Banesco', 112.5, 109.4, 800000),
  ];
  const autoSingle = selectBestBankPair(singleDomBenchmarks, 0.0025, 'AUTO_BEST');
  assert.equal(autoSingle.sellBankId, 'BancoDeVenezuela');
  assert.equal(autoSingle.buyBankId, 'BancoDeVenezuela');
  assert.equal(autoSingle.isCrossBank, false);
});
