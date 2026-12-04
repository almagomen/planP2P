import type {
  AdControlMode,
  AdIssue,
  AdSide,
  AutoProtectDecision,
  BankSelectionRecommendation,
  BookAd,
  CheckItem,
  FundingBalance,
  HistoryPoint,
  MethodMarketPoint,
  MethodMarketSnapshot,
  OperatingBankMode,
  OperatorStep,
  OrderRecord,
  OwnAd,
  PaymentMethodId,
  PlanInputs,
  PlanLocks,
  PlannerPhase,
  RangeBandCandidate,
  SpotBalance,
  StrategyProfile,
  Top5Candidate,
  WindDownTarget,
} from '../shared/types';
import { copyNumber } from '../shared/format';

export const MIN_TICKET = 10000;
export const MIN_BUFFER = 10000;
export const MAX_TICKET = 50000000;
export const PRICE_TOL = 0.05;
export const LIMIT_TOL = 1000;

/**
 * Velocity weights reflect expected fill speed relative to position #1.
 * Position #1 fills fastest; deeper ranks trade slower but often capture higher spread.
 */
const RANK_VELOCITY: readonly number[] = [1.0, 0.88, 0.74, 0.58, 0.42];

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
export const r2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;
export const r4 = (n: number): number => Math.round((Number(n) || 0) * 10000) / 10000;
export const floorTo = (n: number, step: number): number => Math.floor((Number(n) || 0) / step) * step;
export const ceilTo = (n: number, step: number): number => Math.ceil((Number(n) || 0) / step) * step;

export function fmtVes(n: number): string {
  return Math.round(Number(n) || 0).toLocaleString('es-VE');
}

export function fmtUsdt(n: number): string {
  return (Number(n) || 0).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function stabilize(prev: number, next: number, rel = 0.05, abs = 1000): number {
  if (!Number.isFinite(next)) return prev;
  if (!Number.isFinite(prev) || prev <= 0) return next;
  if (Math.abs(next - prev) < Math.max(abs, prev * rel)) return prev;
  return next;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Checks whether an ad in the public order book belongs to the operator
 * (matching either own advNo list or public P2P nickname, case-insensitive).
 */
export function isOwnBookAd(ad: BookAd, ownAdvNos: Set<string>, ownNickname: string): boolean {
  if (ad.advNo && ownAdvNos.has(ad.advNo)) return true;
  const cleanNick = ownNickname.trim().toLowerCase();
  if (cleanNick && ad.nick && ad.nick.trim().toLowerCase() === cleanNick) return true;
  return false;
}

export interface FilteredBookResult {
  annotated: BookAd[];
  valid: BookAd[];
  outliersCount: number;
  lowLiquidityCount: number;
}

/**
 * Annotates and filters one side of the order book:
 * 1. Marks own ads ('own') so the engine NEVER undercuts itself.
 * 2. Marks bait ads with insufficient liquidity ('low_liquidity').
 * 3. Marks anomalous #1 price outliers ('price_outlier') when #1 deviates sharply
 *    from #2 and the #2..#5 market median (protecting against bait/dump ads at #1).
 */
export function filterBookSide(
  rawRows: BookAd[],
  side: 'asks' | 'bids',
  ownAdvNos: Set<string>,
  ownNickname: string,
  minLiquidityVes: number
): FilteredBookResult {
  const liquidityFloor = Math.max(MIN_TICKET, minLiquidityVes);
  let lowLiquidityCount = 0;
  let outliersCount = 0;

  const annotated: BookAd[] = rawRows.map((row, idx) => {
    const copy: BookAd = { ...row, rawRank: idx + 1, isOwn: false, filterReason: 'ok' };
    if (isOwnBookAd(copy, ownAdvNos, ownNickname)) {
      copy.isOwn = true;
      copy.filterReason = 'own';
      copy.filterDetail = 'Tu anuncio activo';
      return copy;
    }
    const cap = copy.capacityVes > 0 ? copy.capacityVes : Math.min(copy.maxVes || Infinity, copy.surplus * copy.price || Infinity);
    if (!Number.isFinite(cap) || cap < liquidityFloor) {
      copy.filterReason = 'low_liquidity';
      copy.filterDetail = `Capacidad baja (${fmtVes(Number.isFinite(cap) ? cap : 0)} VES < ${fmtVes(liquidityFloor)} VES)`;
      lowLiquidityCount++;
      return copy;
    }
    return copy;
  });

  // Check if leading non-own liquid ad(s) are anomalous price outliers compared to the market cluster (#2..#5)
  const liquidCompetitors = annotated.filter((a) => a.filterReason === 'ok');
  if (liquidCompetitors.length >= 3) {
    const first = liquidCompetitors[0];
    const second = liquidCompetitors[1];
    const cluster = liquidCompetitors.slice(1, Math.min(5, liquidCompetitors.length));
    const clusterPrices = cluster.map((a) => a.price);

    const steps: number[] = [];
    for (let i = 1; i < clusterPrices.length; i++) {
      steps.push(Math.abs(clusterPrices[i] - clusterPrices[i - 1]));
    }
    const medStep = Math.max(0.05, median(steps));

    const gapToSecond = side === 'asks' ? second.price - first.price : first.price - second.price;
    const relGapToSecond = second.price > 0 ? gapToSecond / second.price : 0;

    // Flag #1 as outlier if it breaks away from #2 by >=0.55% OR (>2.8x normal step AND >=0.25% from #2)
    const isAnomalous =
      relGapToSecond >= 0.0055 ||
      (gapToSecond > medStep * 2.8 && relGapToSecond >= 0.0025);

    if (isAnomalous && gapToSecond > 0) {
      first.filterReason = 'price_outlier';
      first.filterDetail = `Anómalo: difiere ${(relGapToSecond * 100).toFixed(2)}% del #2 (${second.price.toFixed(2)})`;
      outliersCount++;
    }
  }

  const valid = annotated.filter((a) => a.filterReason === 'ok');
  return { annotated, valid, outliersCount, lowLiquidityCount };
}

/**
 * Computes a clean, outlier-resistant Buy/Sell price & spread snapshot for a specific
 * payment method (or General market) and appends a point to its rolling chart history.
 */
export function computeMethodSnapshot(
  id: PaymentMethodId,
  label: string,
  rawAsks: BookAd[],
  rawBids: BookAd[],
  feeRate: number,
  minLiquidityVes: number,
  prevHistory: MethodMarketPoint[] = [],
  now = Date.now()
): MethodMarketSnapshot | null {
  const asksF = filterBookSide(rawAsks, 'asks', new Set(), '', minLiquidityVes);
  const bidsF = filterBookSide(rawBids, 'bids', new Set(), '', minLiquidityVes);
  const asks = asksF.valid.length ? asksF.valid : rawAsks;
  const bids = bidsF.valid.length ? bidsF.valid : rawBids;
  if (!asks.length || !bids.length) return null;

  const sellPrice = r2(asks[0].price);
  const buyPrice = r2(bids[0].price);
  const midPrice = r2((sellPrice + buyPrice) / 2);
  const grossSpread = r2(sellPrice - buyPrice);
  const grossSpreadPct = sellPrice > 0 ? r2((grossSpread / sellPrice) * 100) : 0;
  const netSpread = r2(sellPrice - buyPrice - feeRate * (sellPrice + buyPrice));
  const netSpreadPct = sellPrice > 0 ? r2((netSpread / sellPrice) * 100) : 0;

  const sumDepth = (rows: BookAd[]) =>
    Math.round(rows.slice(0, 5).reduce((acc, row) => acc + (row.capacityVes || 0), 0));

  const nextPoint: MethodMarketPoint = {
    t: now,
    sellPrice,
    buyPrice,
    grossSpread,
    netSpread,
  };
  const history = [...prevHistory, nextPoint].slice(-60);

  return {
    id,
    label,
    sellPrice,
    buyPrice,
    midPrice,
    grossSpread,
    grossSpreadPct,
    netSpread,
    netSpreadPct,
    askDepthVes: sumDepth(asks),
    bidDepthVes: sumDepth(bids),
    updatedAt: now,
    history,
  };
}

export function topCapacity(rows: BookAd[]): number {
  if (!rows.length) return 0;
  const caps = rows.slice(0, 3).map((a) => {
    const byMax = a.maxVes > 0 ? a.maxVes : Infinity;
    const bySurplus = a.surplus > 0 && a.price > 0 ? a.surplus * a.price : Infinity;
    const c = Math.min(byMax, bySurplus);
    return Number.isFinite(c) ? c : 0;
  });
  const m = Math.min(...caps);
  return Number.isFinite(m) ? Math.max(0, m) : 0;
}

export function computeOwnAdRank(
  ad: OwnAd | null,
  rawSide: BookAd[],
  ownAdvNos: Set<string>,
  ownNickname: string
): { rank: number | null; outbidBy: number } {
  if (!ad || ad.status !== 1) return { rank: null, outbidBy: 0 };
  const idx = rawSide.findIndex(
    (row) =>
      (ad.advNo && row.advNo === ad.advNo) ||
      isOwnBookAd(row, ownAdvNos, ownNickname)
  );
  if (idx >= 0) {
    return { rank: idx + 1, outbidBy: idx };
  }
  // If ad is online but not in returned page 1, estimate relative to top rows
  if (!rawSide.length) return { rank: null, outbidBy: 0 };
  const betterCount =
    ad.tradeType === 'SELL'
      ? rawSide.filter((r) => r.price < ad.price - 0.001).length
      : rawSide.filter((r) => r.price > ad.price + 0.001).length;
  return { rank: betterCount + 1, outbidBy: betterCount };
}

/**
 * Evaluates Top 5 valid positions in the book and selects the optimal anchor
 * according to the user's chosen StrategyProfile.
 */
export function evaluateTop5(
  validAsks: BookAd[],
  validBids: BookAd[],
  ticketVes: number,
  feeRate: number,
  spreadTarget: number,
  profile: StrategyProfile
): { candidates: Top5Candidate[]; selected: Top5Candidate | null } {
  const depth = Math.min(5, validAsks.length, validBids.length);
  if (depth === 0) return { candidates: [], selected: null };

  const effectiveTicket = Math.max(MIN_TICKET, ticketVes || 50000);
  const candidates: Top5Candidate[] = [];

  for (let i = 0; i < depth; i++) {
    const askAd = validAsks[i];
    const bidAd = validBids[i];
    const sellPrice = Math.floor((askAd.price - 0.001) * 100 + 1e-9) / 100;
    const buyPrice = Math.ceil((bidAd.price + 0.001) * 100 - 1e-9) / 100;
    const grossSpread = r2(sellPrice - buyPrice);
    const netPerUsdt = r4(sellPrice - buyPrice - feeRate * (sellPrice + buyPrice));
    const midPrice = (sellPrice + buyPrice) / 2;

    // Closed turn: sell X USDT at sellPrice, rebuy X USDT at buyPrice
    const usdtTurn = sellPrice > 0 ? effectiveTicket / sellPrice : 0;
    const netPerTurnVes = r2(netPerUsdt * usdtTurn);
    const netPerTurnUsdt = midPrice > 0 ? r4(netPerTurnVes / midPrice) : 0;
    const tenTurnsVes = r2(netPerTurnVes * 10);

    const velocityWeight = RANK_VELOCITY[i] ?? 0.35;
    const minCap = Math.min(askAd.capacityVes || effectiveTicket, bidAd.capacityVes || effectiveTicket);
    const depthCoverage = r2(clamp(minCap / effectiveTicket, 0.25, 1.0));
    const profitIndex = netPerTurnVes > 0 ? r2(netPerTurnVes * velocityWeight * depthCoverage) : 0;
    const meetsTarget = netPerUsdt > 0.001 && netPerUsdt + 0.001 >= spreadTarget;

    candidates.push({
      rank: i + 1,
      sellCompetitor: askAd,
      buyCompetitor: bidAd,
      sellPrice,
      buyPrice,
      grossSpread,
      netPerUsdt,
      netPerTurnVes,
      netPerTurnUsdt,
      tenTurnsVes,
      velocityWeight,
      depthCoverage,
      profitIndex,
      meetsTarget,
      selected: false,
    });
  }

  let chosenIdx = 0;

  if (profile === 'aggressive') {
    chosenIdx = 0;
  } else if (profile === 'balanced') {
    if (candidates.length >= 2) {
      // Prefer #2 unless #3 delivers meaningfully better profit index when #2 misses target
      chosenIdx = 1;
      if (!candidates[1].meetsTarget && candidates[2] && candidates[2].meetsTarget) {
        chosenIdx = 2;
      }
    }
  } else if (profile === 'conservative') {
    const conservativeTarget = spreadTarget * 1.15;
    const deeper = candidates.slice(Math.min(2, candidates.length - 1));
    const qualified = deeper.find((c) => c.netPerUsdt + 0.001 >= conservativeTarget);
    if (qualified) {
      chosenIdx = qualified.rank - 1;
    } else {
      // Highest netPerUsdt among top 5
      let best = 0;
      for (let i = 1; i < candidates.length; i++) {
        if (candidates[i].netPerUsdt > candidates[best].netPerUsdt) best = i;
      }
      chosenIdx = best;
    }
  } else {
    // optimal_top5: maximize profitIndex (preferring candidates that meet target if any exist)
    const meeting = candidates.filter((c) => c.meetsTarget);
    const pool = meeting.length ? meeting : candidates;
    let best = pool[0];
    for (const c of pool) {
      if (c.profitIndex > best.profitIndex) best = c;
    }
    chosenIdx = best.rank - 1;
  }

  candidates[chosenIdx].selected = true;
  return { candidates, selected: candidates[chosenIdx] };
}

/**
 * Evaluates multiple VES ticket range bands in real time to discover whether another
 * ticket segment offers higher net spread * turnover opportunity, and computes tailored
 * asymmetric order limits per side (SELL vs BUY).
 */
export function evaluateRangeBands(
  validAsks: BookAd[],
  validBids: BookAd[],
  maxExecutableVes: number,
  feeRate: number,
  spreadTarget: number,
  profile: StrategyProfile
): { bands: RangeBandCandidate[]; selected: RangeBandCandidate | null } {
  if (!validAsks.length || !validBids.length || maxExecutableVes < MIN_TICKET) {
    return { bands: [], selected: null };
  }

  const cap = floorTo(Math.max(MIN_TICKET, maxExecutableVes), 1000);
  const specs: Array<{
    id: RangeBandCandidate['id'];
    label: string;
    minVes: number;
    maxVes: number;
    velocityFactor: number;
  }> = [
    {
      id: 'micro',
      label: 'Rápido (alta rotación)',
      minVes: Math.max(MIN_TICKET, floorTo(Math.min(cap * 0.14, 22000), 1000)),
      maxVes: Math.max(MIN_TICKET + 10000, floorTo(Math.min(cap * 0.45, 75000), 1000)),
      velocityFactor: 1.16,
    },
    {
      id: 'standard',
      label: 'Estándar (equilibrado)',
      minVes: Math.max(MIN_TICKET, floorTo(Math.min(cap * 0.22, 45000), 1000)),
      maxVes: Math.max(MIN_TICKET + 15000, floorTo(Math.min(cap * 0.78, 180000), 1000)),
      velocityFactor: 1.0,
    },
    {
      id: 'large',
      label: 'Volumen (ticket alto)',
      minVes: Math.max(MIN_TICKET, floorTo(cap * 0.3, 1000)),
      maxVes: cap,
      velocityFactor: 0.86,
    },
  ];

  const bands: RangeBandCandidate[] = [];
  const seenKey = new Set<string>();

  for (const spec of specs) {
    const bandMax = Math.min(cap, spec.maxVes);
    const bandMin = Math.min(bandMax, spec.minVes);
    if (bandMax < MIN_TICKET) continue;
    const key = `${bandMin}-${bandMax}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);

    const bandAsks = validAsks.filter((a) => a.minVes <= bandMax && (a.maxVes <= 0 || a.maxVes >= bandMin));
    const bandBids = validBids.filter((b) => b.minVes <= bandMax && (b.maxVes <= 0 || b.maxVes >= bandMin));

    const effAsks = bandAsks.length ? bandAsks : validAsks;
    const effBids = bandBids.length ? bandBids : validBids;

    const evalRes = evaluateTop5(effAsks, effBids, bandMax, feeRate, spreadTarget, profile);
    const best = evalRes.selected;
    if (!best) continue;

    // Asymmetric side-specific limits tuned to active competitors inside this band
    const topAsks = effAsks.slice(0, 4);
    const topBids = effBids.slice(0, 4);
    const askMedMin = median(topAsks.map((a) => a.minVes).filter((n) => n > 0)) || bandMin;
    const bidMedMin = median(topBids.map((b) => b.minVes).filter((n) => n > 0)) || bandMin;
    const askMedMax = median(topAsks.map((a) => a.maxVes).filter((n) => n > 0)) || bandMax;
    const bidMedMax = median(topBids.map((b) => b.maxVes).filter((n) => n > 0)) || bandMax;

    const sellMinVes = clamp(floorTo(Math.max(bandMin, askMedMin * 0.9), 1000), MIN_TICKET, bandMax);
    const sellMaxVes = clamp(floorTo(Math.min(bandMax, Math.max(sellMinVes + 5000, askMedMax)), 1000), sellMinVes, cap);

    const buyMinVes = clamp(floorTo(Math.max(bandMin, bidMedMin * 0.9), 1000), MIN_TICKET, bandMax);
    const buyMaxVes = clamp(floorTo(Math.min(bandMax, Math.max(buyMinVes + 5000, bidMedMax)), 1000), buyMinVes, cap);

    const activePool = [...topAsks, ...topBids];
    const orderCounts = activePool.map((a) => a.monthOrderCount ?? 0).filter((n) => n > 0);
    const avgMonthOrders = orderCounts.length
      ? Math.round(orderCounts.reduce((s, n) => s + n, 0) / orderCounts.length)
      : 200;
    const activityBoost = clamp(0.85 + Math.log10(Math.max(10, avgMonthOrders)) * 0.14, 0.9, 1.35);

    const repTicket = Math.max(MIN_TICKET, Math.min(sellMaxVes, buyMaxVes));
    const usdtTurn = best.sellPrice > 0 ? repTicket / best.sellPrice : 0;
    const netTurnVes = best.netPerUsdt * usdtTurn;
    const opportunityScore = netTurnVes > 0 ? r2(netTurnVes * spec.velocityFactor * activityBoost) : 0;

    bands.push({
      id: spec.id,
      label: spec.label,
      minVes: bandMin,
      maxVes: bandMax,
      sellMinVes,
      sellMaxVes,
      buyMinVes,
      buyMaxVes,
      sellPrice: best.sellPrice,
      buyPrice: best.buyPrice,
      netPerUsdt: best.netPerUsdt,
      avgMonthOrders,
      competitorCount: bandAsks.length + bandBids.length,
      opportunityScore,
      selected: false,
      reason: `Neto ${best.netPerUsdt.toFixed(2)} Bs/USDT · ~${avgMonthOrders} órd/mes`,
    });
  }

  if (!bands.length) return { bands: [], selected: null };
  let bestBand = bands[0];
  for (const b of bands) {
    if (b.opportunityScore > bestBand.opportunityScore) bestBand = b;
  }
  bestBand.selected = true;
  return { bands, selected: bestBand };
}

export const BANK_LABELS: Record<PaymentMethodId, string> = {
  ALL: 'Mercado General (Todos)',
  BancoDeVenezuela: 'Banco de Venezuela',
  PagoMovil: 'Pago Móvil',
  Banesco: 'Banesco',
  Mercantil: 'Mercantil',
  Provincial: 'BBVA Provincial',
  Bancamiga: 'Bancamiga',
};

/**
 * Evaluates live bank/method benchmarks to find:
 * 1) The best single bank (same bank for both SELL and BUY), and
 * 2) The optimal cross-bank pair (highest valid SELL bank + lowest valid BUY bank).
 * In AUTO_BEST mode, picks cross-bank when it delivers > 0.05 Bs./USDT extra net spread,
 * otherwise keeps both sides on the single best bank to minimize friction.
 */
export function selectBestBankPair(
  benchmarks: MethodMarketSnapshot[],
  feeRate: number,
  preferred: OperatingBankMode = 'BancoDeVenezuela'
): BankSelectionRecommendation {
  const individual = benchmarks.filter(
    (b) => b.id !== 'ALL' && b.sellPrice > 0 && b.buyPrice > 0
  );

  const fallbackId: PaymentMethodId =
    preferred === 'AUTO_BEST' ? 'BancoDeVenezuela' : preferred;

  if (!individual.length) {
    return {
      mode: preferred,
      sellBankId: fallbackId,
      sellBankLabel: BANK_LABELS[fallbackId],
      buyBankId: fallbackId,
      buyBankLabel: BANK_LABELS[fallbackId],
      bestSameBankId: 'BancoDeVenezuela',
      bestSameBankLabel: BANK_LABELS.BancoDeVenezuela,
      sameBankNetSpread: 0,
      crossBankNetSpread: 0,
      isCrossBank: false,
      reason: 'Esperando lectura comparativa de bancos...',
    };
  }

  // Best single bank (same bank for both sides): maximize netSpread, tie-break by min depth
  const bestSame = [...individual].sort((a, b) => {
    const diff = b.netSpread - a.netSpread;
    if (Math.abs(diff) > 0.02) return diff;
    return Math.min(b.askDepthVes, b.bidDepthVes) - Math.min(a.askDepthVes, a.bidDepthVes);
  })[0];

  // Filter liquid pools for cross-bank best sell (highest ask) and best buy (lowest bid)
  const liquidSell = individual.filter((b) => b.askDepthVes >= 50000);
  const liquidBuy = individual.filter((b) => b.bidDepthVes >= 50000);
  const sellPool = liquidSell.length ? liquidSell : individual;
  const buyPool = liquidBuy.length ? liquidBuy : individual;

  const bestSell = [...sellPool].sort((a, b) => b.sellPrice - a.sellPrice)[0];
  const bestBuy = [...buyPool].sort((a, b) => a.buyPrice - b.buyPrice)[0];

  const crossGross = bestSell.sellPrice - bestBuy.buyPrice;
  const crossNet = r2(crossGross - feeRate * (bestSell.sellPrice + bestBuy.buyPrice));
  const sameNet = r2(bestSame.netSpread);

  const preferCross = bestSell.id !== bestBuy.id && crossNet > sameNet + 0.05;

  if (preferred === 'AUTO_BEST') {
    if (preferCross) {
      return {
        mode: 'AUTO_BEST',
        sellBankId: bestSell.id,
        sellBankLabel: bestSell.label,
        buyBankId: bestBuy.id,
        buyBankLabel: bestBuy.label,
        bestSameBankId: bestSame.id,
        bestSameBankLabel: bestSame.label,
        sameBankNetSpread: sameNet,
        crossBankNetSpread: crossNet,
        isCrossBank: true,
        reason: `Vender en ${bestSell.label} (${bestSell.sellPrice.toFixed(2)}) y comprar en ${bestBuy.label} (${bestBuy.buyPrice.toFixed(2)}) → neto ${crossNet.toFixed(2)} Bs/USDT`,
      };
    }
    return {
      mode: 'AUTO_BEST',
      sellBankId: bestSame.id,
      sellBankLabel: bestSame.label,
      buyBankId: bestSame.id,
      buyBankLabel: bestSame.label,
      bestSameBankId: bestSame.id,
      bestSameBankLabel: bestSame.label,
      sameBankNetSpread: sameNet,
      crossBankNetSpread: crossNet,
      isCrossBank: false,
      reason: `${bestSame.label} lidera en ambos lados → neto ${sameNet.toFixed(2)} Bs/USDT`,
    };
  }

  // Specific user-selected bank (still exposes optimal suggestion for comparison)
  const chosenSnap = benchmarks.find((b) => b.id === preferred);
  const chosenNet = chosenSnap ? r2(chosenSnap.netSpread) : 0;
  const bestNet = preferCross ? crossNet : sameNet;
  const bestHint = preferCross
    ? `Mejor combinación ahora: vender en ${bestSell.label} y comprar en ${bestBuy.label} (${crossNet.toFixed(2)} Bs/USDT)`
    : bestSame.id !== preferred && bestNet > chosenNet + 0.05
      ? `Mejor banco ahora: ${bestSame.label} (${sameNet.toFixed(2)} Bs/USDT)`
      : `Operando en ${BANK_LABELS[preferred]}`;

  return {
    mode: preferred,
    sellBankId: preferred,
    sellBankLabel: BANK_LABELS[preferred],
    buyBankId: preferred,
    buyBankLabel: BANK_LABELS[preferred],
    bestSameBankId: bestSame.id,
    bestSameBankLabel: bestSame.label,
    sameBankNetSpread: sameNet,
    crossBankNetSpread: crossNet,
    isCrossBank: false,
    reason: bestHint,
  };
}

export function autoFeePct(orders: OrderRecord[], fallback: number): number {
  const rows = (orders || [])
    .filter((o) => o.completed && o.amount > 0 && o.commission > 0)
    .slice(0, 50);
  if (!rows.length) return fallback;
  const amount = rows.reduce((s, o) => s + o.amount, 0);
  const fee = rows.reduce((s, o) => s + o.commission, 0);
  if (amount <= 0) return fallback;
  const pct = clamp((fee / amount) * 100, 0, 5);
  return stabilize(fallback, Math.ceil(pct * 100) / 100, 0.02, 0.005);
}

export function autoSpreadTarget(history: HistoryPoint[], fallback: number, currentNet: number | null): number {
  const nets = history
    .map((h) => h.net)
    .filter((v) => Number.isFinite(v) && v > 0)
    .slice(-240);
  if (nets.length < 12) {
    if (currentNet != null && Number.isFinite(currentNet) && currentNet > 0.001) {
      return stabilize(fallback, clamp(r2(currentNet * 0.85), 0.1, 15), 0.03, 0.02);
    }
    return fallback;
  }
  const sorted = [...nets].sort((a, b) => a - b);
  const p = sorted[Math.floor((sorted.length - 1) * 0.3)];
  return stabilize(fallback, clamp(r2(p), 0.1, 15), 0.03, 0.02);
}

export function computeAdIssues(
  ad: OwnAd | null,
  side: AdSide,
  expectedPrice: number | null,
  ticket: number,
  adMin: number,
  adMax: number,
  requiredUsdt: number
): AdIssue[] {
  if (!ad) {
    return [{ kind: 'missing', message: `Falta crear el anuncio de ${side === 'SELL' ? 'VENTA' : 'COMPRA'}` }];
  }
  const issues: AdIssue[] = [];
  if (ad.status !== 1) {
    issues.push({
      kind: 'offline',
      message: ad.status === 3 ? 'Anuncio pausado (Offline)' : 'Anuncio cerrado',
    });
  }
  if (expectedPrice != null && Math.abs(ad.price - expectedPrice) > PRICE_TOL) {
    issues.push({
      kind: 'price',
      expected: expectedPrice,
      message: `Precio actual ${ad.price.toFixed(2)} ≠ objetivo ${expectedPrice.toFixed(2)}`,
    });
  }
  if (ticket > 0) {
    if (ad.minVes > ticket + LIMIT_TOL) {
      issues.push({
        kind: 'min',
        ticket,
        expected: Math.min(adMin, ticket),
        message: `Mínimo (${fmtVes(ad.minVes)}) supera el ticket (${fmtVes(ticket)})`,
      });
    }
    if (ad.maxVes > 0 && ad.maxVes < ticket - LIMIT_TOL) {
      issues.push({
        kind: 'max',
        ticket,
        expected: Math.max(adMax, ticket),
        message: `Máximo (${fmtVes(ad.maxVes)}) menor al ticket (${fmtVes(ticket)})`,
      });
    }
    if (requiredUsdt > 0 && ad.surplus + 0.5 < requiredUsdt) {
      issues.push({
        kind: 'surplus',
        requiredUsdt,
        message: `Cantidad disponible (${fmtUsdt(ad.surplus)} USDT) menor a 1 vuelta (${fmtUsdt(requiredUsdt)} USDT)`,
      });
    }
  }
  return issues;
}

export interface ComputePlanInput {
  demo: boolean;
  plannerActive: boolean;
  windDownTarget?: WindDownTarget;
  sellBankLabel?: string;
  buyBankLabel?: string;
  hasCreds: boolean;
  p2pNickname: string;
  adControlMode: AdControlMode;
  values: PlanInputs;
  locks: PlanLocks;
  vesExpected: number;
  spot: SpotBalance | null;
  funding: FundingBalance | null;
  spotError: string | null;
  fundingError: string | null;
  ordersError: string | null;
  adsReadable: boolean;
  adsError: string | null;
  ownAds: OwnAd[];
  orders: OrderRecord[];
  history: HistoryPoint[];
  market: {
    asks: BookAd[];
    bids: BookAd[];
    at: number;
    stale: boolean;
    error: string | null;
  };
  manualAck: {
    at: number;
    values: { sellPrice: number; buyPrice: number; adMin: number; adMax: number; ticket: number } | null;
  };
  sessionActive: boolean;
}

export interface ComputedPlanResult {
  phase: PlannerPhase;
  headline: string;
  checks: CheckItem[];
  steps: OperatorStep[];
  autoProtect: AutoProtectDecision;
  top5: Top5Candidate[];
  annotatedAsks: BookAd[];
  annotatedBids: BookAd[];
  outliersFiltered: { asks: number; bids: number };
  lowLiquidityFiltered: { asks: number; bids: number };
  updatedValues: Partial<PlanInputs>;
  prices: {
    ask: number | null;
    bid: number | null;
    sellPrice: number | null;
    buyPrice: number | null;
    grossSpread: number | null;
    netSpread: number | null;
    spreadPct: number | null;
    spreadTarget: number;
    bookOk: boolean;
    updated: number;
    selectedRank: number;
    outliersFiltered: { asks: number; bids: number };
    lowLiquidityFiltered: { asks: number; bids: number };
  };
  fees: {
    feePct: number;
    feeRate: number;
    grossPerTurnVes: number;
    feeSellVes: number;
    feeBuyVes: number;
    feePerTurnVes: number;
    feePerTurnUsdt: number;
    netPerTurnVes: number;
    netPerTurnUsdt: number;
  };
  balances: {
    ves: number;
    spot: number;
    spotFree: number;
    funding: number;
    fundingFree: number;
    fundingFreeze: number;
    fundingAvail: number;
    effectiveFundingAvail: number;
    sessionUsdtCap: number;
    totalUsdt: number;
    equity: number;
    usdtSharePct: number;
    vesSharePct: number;
    bufferEnabled: boolean;
    bufferMin: number;
    ticket: number;
    usdtPerSell: number;
    usdtPerBuy: number;
    depthCapVes: number;
    mode: string;
  };
  auto: Record<keyof PlanLocks, { auto: boolean; value: number; reason: string }>;
  proposal: {
    sellPrice: number | null;
    buyPrice: number | null;
    grossSpread: number | null;
    netPerUsdt: number | null;
    netPerTurnVes: number;
    netPerTurnUsdt: number;
    ticket: number;
    bufferEnabled: boolean;
    bufferMin: number;
    adMin: number;
    adMax: number;
    sellMinVes: number;
    sellMaxVes: number;
    buyMinVes: number;
    buyMaxVes: number;
    sellRankEst: number;
    buyRankEst: number;
    sellVsTopVes: number;
    buyVsTopVes: number;
    grossSpreadPct: number;
    netMarginPct: number;
    adMaxOrder: number;
    usdtNeed: number;
    vesNeed: number;
    sellAdUsdt: number;
    buyAdUsdt: number;
    sellAdVes: number;
    buyAdVes: number;
    mode: string;
    selectedRank: number;
    profitIndex: number;
    activeRangeBand: RangeBandCandidate | null;
    rangeBands: RangeBandCandidate[];
    rangeOpportunityNote: string | null;
    hash: string;
    ack: boolean;
  };
  ads: {
    readable: boolean;
    mode: AdControlMode;
    error: string | null;
    sellAd: OwnAd | null;
    buyAd: OwnAd | null;
    all: OwnAd[];
    sellIssues: AdIssue[];
    buyIssues: AdIssue[];
  };
  projection: {
    perTurnVes: number;
    perTurnUsdt: number;
    fourTurnsVes: number;
    fourTurnsUsdt: number;
    tenTurnsVes: number;
    tenTurnsUsdt: number;
  };
}

export function propHash(p: {
  sellPrice: number | null;
  buyPrice: number | null;
  ticket: number;
  adMin: number;
  adMax: number;
}): string {
  return [p.sellPrice, p.buyPrice, p.ticket, p.adMin, p.adMax]
    .map((v) => (v == null ? '-' : Number(v).toFixed(2)))
    .join('|');
}

export function computeStrategyPlan(input: ComputePlanInput): ComputedPlanResult {
  const { values: v, locks } = input;
  const spotTotal = input.spot?.total ?? 0;
  const spotFree = input.spot?.free ?? 0;
  const fundFree = input.funding?.free ?? 0;
  const fundFreeze = input.funding?.freeze ?? 0;
  const fundTotal = input.funding?.total ?? 0;
  const fundAvail = fundFree + fundFreeze;
  const sessionUsdtCap = Math.max(0, Number(v.sessionUsdtCap) || 0);
  const effectiveFundAvail = sessionUsdtCap > 0 ? Math.min(fundAvail, sessionUsdtCap) : fundAvail;
  const windDownTarget: WindDownTarget = input.windDownTarget ?? 'NONE';
  const ves = Math.max(0, input.vesExpected || 0);

  const feePct = locks.feePct ? v.feePct : autoFeePct(input.orders, v.feePct);
  const feeRate = feePct / 100;

  // Identify own ads (both Online status=1 and Offline status=3)
  const ownAdvNos = new Set(input.ownAds.map((a) => a.advNo).filter(Boolean));
  const minLiqFilter = Math.max(MIN_TICKET, Math.round((v.ticketVes || 40000) * 0.25));

  const asksFiltered = filterBookSide(input.market.asks, 'asks', ownAdvNos, input.p2pNickname, minLiqFilter);
  const bidsFiltered = filterBookSide(input.market.bids, 'bids', ownAdvNos, input.p2pNickname, minLiqFilter);

  const validAsks = asksFiltered.valid.length ? asksFiltered.valid : asksFiltered.annotated.filter((a) => !a.isOwn);
  const validBids = bidsFiltered.valid.length ? bidsFiltered.valid : bidsFiltered.annotated.filter((a) => !a.isOwn);

  const bookOk = validAsks.length > 0 && validBids.length > 0 && !input.market.stale;

  const initialAsk = bookOk ? validAsks[0].price : null;
  const initialBid = bookOk ? validBids[0].price : null;
  const midPrice = initialAsk != null && initialBid != null ? (initialAsk + initialBid) / 2 : 0;

  // Preliminary evaluation with current ticket to obtain target spread and chosen anchor
  const prelimEval = bookOk
    ? evaluateTop5(validAsks, validBids, v.ticketVes || 50000, feeRate, v.spreadTarget, v.strategyProfile)
    : { candidates: [], selected: null };

  const prelimNet = prelimEval.selected?.netPerUsdt ?? null;
  const spreadTarget = locks.spreadTarget
    ? v.spreadTarget
    : autoSpreadTarget(input.history, v.spreadTarget, prelimNet);

  // Depth & balance capacities (respecting optional sessionUsdtCap)
  const depthCapVes = bookOk ? Math.max(0, Math.min(topCapacity(validAsks), topCapacity(validBids)) * 0.9) : 0;
  const refSellPrice = prelimEval.selected?.sellPrice ?? initialAsk ?? 0;
  const usdtCapVes = effectiveFundAvail * refSellPrice;

  // Optional buffer: if disabled, 100% of VES can power ticket!
  const bufferEnabled = v.bufferEnabled;
  const bufferGuess = !bufferEnabled
    ? 0
    : locks.bufferMin
      ? v.bufferMin
      : Math.max(MIN_BUFFER, floorTo(ves * 0.2, 1000));
  const vesCap = Math.max(0, ves - bufferGuess);

  let ticket = 0;
  let mode = 'none';
  if (bookOk) {
    if (locks.ticketVes) {
      ticket = clamp(v.ticketVes, 0, MAX_TICKET);
      mode = 'locked';
    } else {
      const cycleCap = Math.min(usdtCapVes, vesCap, depthCapVes || Infinity);
      if (cycleCap >= MIN_TICKET) {
        ticket = floorTo(cycleCap, 1000);
        ticket = floorTo(stabilize(v.ticketVes, ticket, 0.05, 1000), 1000);
        mode = 'cycle';
      } else if (usdtCapVes >= MIN_TICKET) {
        ticket = floorTo(Math.min(Math.max(MIN_TICKET, usdtCapVes * 0.5), usdtCapVes, depthCapVes || Infinity), 1000);
        mode = 'needVes';
      } else if (ves > MIN_TICKET) {
        const spend = Math.max(0, ves - bufferGuess);
        const target = Math.max(MIN_TICKET, spend * 0.8);
        ticket = floorTo(Math.min(target, depthCapVes || target), 1000);
        if (locks.adMaxVes) ticket = Math.min(ticket, v.adMaxVes);
        ticket = floorTo(ticket, 1000);
        mode = ticket >= MIN_TICKET ? 'needUsdt' : 'none';
      } else {
        ticket = 0;
        mode = 'none';
      }
    }
  }

  if (!locks.ticketVes && locks.adMaxVes && ticket > v.adMaxVes) {
    ticket = floorTo(v.adMaxVes, 1000);
  }
  if (ticket < 0) ticket = 0;

  let bufferMin = 0;
  if (bufferEnabled) {
    if (locks.bufferMin) {
      bufferMin = v.bufferMin;
    } else if (mode === 'cycle' || mode === 'locked' || mode === 'needVes') {
      // Lean 20% operational safety buffer (instead of locking 50% of capital)
      bufferMin = Math.max(MIN_BUFFER, floorTo(Math.min(ticket * 0.25, ves * 0.2), 1000));
    } else {
      bufferMin = MIN_BUFFER;
    }
  }

  if (!locks.ticketVes && bufferEnabled && locks.bufferMin && mode === 'cycle') {
    const cap = Math.min(usdtCapVes, Math.max(0, ves - bufferMin), depthCapVes || Infinity);
    const t = floorTo(cap, 1000);
    if (t >= MIN_TICKET) {
      ticket = t;
    } else {
      ticket = 0;
      mode = 'none';
    }
  }

  // Final Top 5 evaluation with exact ticket and spreadTarget
  const top5Eval = bookOk
    ? evaluateTop5(validAsks, validBids, ticket || MIN_TICKET, feeRate, spreadTarget, v.strategyProfile)
    : { candidates: [], selected: null };

  const chosen = top5Eval.selected;
  const ask = chosen?.sellCompetitor.price ?? initialAsk;
  const bid = chosen?.buyCompetitor.price ?? initialBid;
  const sellPrice = chosen?.sellPrice ?? null;
  const buyPrice = chosen?.buyPrice ?? null;
  const grossSpread = chosen?.grossSpread ?? null;
  const netPerUsdt = chosen?.netPerUsdt ?? null;
  const selectedRank = chosen?.rank ?? 1;
  const profitIndex = chosen?.profitIndex ?? 0;

  let adMin: number;
  if (locks.adMinVes) {
    adMin = v.adMinVes;
  } else if (ticket >= MIN_TICKET) {
    adMin = Math.max(MIN_TICKET, floorTo(ticket * 0.2, 1000));
    adMin = floorTo(stabilize(v.adMinVes, adMin, 0.05, 1000), 1000);
  } else {
    adMin = MIN_TICKET;
  }

  let adMax: number;
  if (locks.adMaxVes) {
    adMax = v.adMaxVes;
  } else if (ticket >= MIN_TICKET) {
    const cap = depthCapVes > 0 ? depthCapVes : ticket;
    const vesRoom = Math.max(MIN_TICKET, ves - bufferMin);
    adMax = Math.max(adMin, floorTo(Math.min(ticket, cap, vesRoom), 1000));
    adMax = Math.floor(stabilize(v.adMaxVes, adMax, 0.05, 1000) / 1000) * 1000;
  } else {
    adMax = Math.max(50000, floorTo(ticket, 1000));
  }
  if (adMax < adMin) adMax = adMin;

  const usdtPerSell = sellPrice && sellPrice > 0 ? ticket / sellPrice : 0;
  const usdtPerBuy = buyPrice && buyPrice > 0 ? ticket / buyPrice : 0;
  const ordersActive = bookOk && ticket >= MIN_TICKET;
  const adMaxOrder = ordersActive ? Math.max(ticket, adMax) : 0;
  const maxNetUsdtFromCap = sessionUsdtCap > 0 ? Math.floor((sessionUsdtCap / (1 + feeRate)) * 100) / 100 : Infinity;
  const maxNetUsdtFromAvail = Math.floor((effectiveFundAvail / (1 + feeRate)) * 100) / 100;
  const rawSellAdUsdt = adMaxOrder > 0 && sellPrice && sellPrice > 0 ? ceilTo(adMaxOrder / sellPrice, 0.01) : 0;
  const sellAdUsdt =
    windDownTarget === 'VES' && effectiveFundAvail > 0
      ? Math.max(0, maxNetUsdtFromAvail)
      : sessionUsdtCap > 0
        ? Math.min(rawSellAdUsdt, maxNetUsdtFromCap)
        : rawSellAdUsdt;
  const rawBuyAdUsdt = adMaxOrder > 0 && buyPrice && buyPrice > 0 ? ceilTo(adMaxOrder / buyPrice, 0.01) : 0;
  const buyAdUsdt =
    windDownTarget === 'USDT' && buyPrice && buyPrice > 0 && ves > bufferMin
      ? ceilTo((ves - bufferMin) / buyPrice, 0.01)
      : sessionUsdtCap > 0
        ? Math.min(rawBuyAdUsdt, r2(sessionUsdtCap))
        : rawBuyAdUsdt;
  const usdtNeed =
    windDownTarget === 'VES'
      ? r2(sellAdUsdt * (1 + feeRate))
      : ordersActive
        ? ceilTo(sellAdUsdt * (1 + feeRate), 0.01)
        : 0;
  const vesNeed = bufferMin + (ordersActive ? adMaxOrder : 0);

  // Accurate closed-turn profit: selling usdtPerSell at sellPrice & rebuying same usdtPerSell at buyPrice
  const grossPerTurnVes = bookOk && sellPrice != null && buyPrice != null ? r2((sellPrice - buyPrice) * usdtPerSell) : 0;
  const feeSellVes = bookOk && sellPrice != null ? r2(feeRate * usdtPerSell * sellPrice) : 0;
  const feeBuyVes = bookOk && buyPrice != null ? r2(feeRate * usdtPerSell * buyPrice) : 0;
  const feePerTurnVes = r2(feeSellVes + feeBuyVes);
  const netPerTurnVes = r2(grossPerTurnVes - feePerTurnVes);
  const feePerTurnUsdt = midPrice > 0 ? r4(feePerTurnVes / midPrice) : 0;
  const netPerTurnUsdt = midPrice > 0 ? r4(netPerTurnVes / midPrice) : 0;
  const spreadPct = bookOk && sellPrice && grossSpread != null ? r2((grossSpread / sellPrice) * 100) : null;

  // Enrich own ads with live rank in the book
  const enrichedOwnAds: OwnAd[] = input.ownAds
    .filter((a) => a.status !== 4)
    .map((ad) => {
      const sideRows = ad.tradeType === 'SELL' ? input.market.asks : input.market.bids;
      const { rank, outbidBy } = computeOwnAdRank(ad, sideRows, ownAdvNos, input.p2pNickname);
      return { ...ad, bookRank: rank, outbidBy };
    });

  // Prefer Online (status=1), fallback to Offline (status=3) so UI shows paused ads clearly
  const pickAd = (side: AdSide): OwnAd | null =>
    enrichedOwnAds.find((a) => a.tradeType === side && a.status === 1) ??
    enrichedOwnAds.find((a) => a.tradeType === side && a.status === 3) ??
    null;

  const sellAd = pickAd('SELL');
  const buyAd = pickAd('BUY');

  // Dynamic ticket range-band opportunity scan across live book
  const maxExecVes = bookOk ? Math.max(ticket, Math.min(usdtCapVes || ticket, Math.max(MIN_TICKET, ves - bufferMin), depthCapVes || Infinity)) : 0;
  const bandEval = bookOk
    ? evaluateRangeBands(validAsks, validBids, maxExecVes, feeRate, spreadTarget, v.strategyProfile)
    : { bands: [], selected: null };
  const activeRangeBand = bandEval.selected;

  // Side-specific limits: dynamic per-side in AUTO, strict fixed limits when locked FIJO
  const sellMinVes = locks.adMinVes
    ? adMin
    : activeRangeBand
      ? activeRangeBand.sellMinVes
      : adMin;
  const sellMaxVes = locks.adMaxVes
    ? adMax
    : activeRangeBand
      ? Math.max(sellMinVes, activeRangeBand.sellMaxVes)
      : adMax;
  const buyMinVes = locks.adMinVes
    ? adMin
    : activeRangeBand
      ? activeRangeBand.buyMinVes
      : adMin;
  const buyMaxVes = locks.adMaxVes
    ? adMax
    : activeRangeBand
      ? Math.max(buyMinVes, activeRangeBand.buyMaxVes)
      : adMax;

  // Detect if another range band offers a better opportunity when user has fixed limits or when active band differs from live ads
  let rangeOpportunityNote: string | null = null;
  if (activeRangeBand) {
    if (locks.adMinVes || locks.adMaxVes) {
      const fixedDiff =
        Math.abs(activeRangeBand.minVes - adMin) > LIMIT_TOL || Math.abs(activeRangeBand.maxVes - adMax) > LIMIT_TOL;
      if (fixedDiff) {
        rangeOpportunityNote = `Mejor oportunidad detectada en banda «${activeRangeBand.label}» (${fmtVes(activeRangeBand.minVes)}–${fmtVes(activeRangeBand.maxVes)} Bs. · ${activeRangeBand.reason}). Pasá límites a AUTO para aplicarla.`;
      }
    } else if (
      sellAd &&
      (Math.abs(sellAd.minVes - sellMinVes) > LIMIT_TOL || Math.abs(sellAd.maxVes - sellMaxVes) > LIMIT_TOL)
    ) {
      rangeOpportunityNote = `Rango óptimo ajustado a banda «${activeRangeBand.label}» (${activeRangeBand.reason}).`;
    }
  }

  // Estimated book rank & delta vs Top #1 (excluding own/outlier/bait)
  const topAskPrice = validAsks[0]?.price ?? sellPrice ?? 0;
  const topBidPrice = validBids[0]?.price ?? buyPrice ?? 0;
  const sellRankEst =
    bookOk && sellPrice != null
      ? validAsks.filter((a) => a.price < sellPrice - 0.001).length + 1
      : selectedRank;
  const buyRankEst =
    bookOk && buyPrice != null
      ? validBids.filter((b) => b.price > buyPrice + 0.001).length + 1
      : selectedRank;
  const sellVsTopVes = bookOk && sellPrice != null ? r2(sellPrice - topAskPrice) : 0;
  const buyVsTopVes = bookOk && buyPrice != null ? r2(buyPrice - topBidPrice) : 0;
  const grossSpreadPct = bookOk && sellPrice && grossSpread != null ? r2((grossSpread / sellPrice) * 100) : 0;
  const netMarginPct = bookOk && sellPrice && netPerUsdt != null ? r2((netPerUsdt / sellPrice) * 100) : 0;

  const hash = propHash({ sellPrice, buyPrice, ticket, adMin, adMax });
  const ackOk = (() => {
    const a = input.manualAck;
    if (!a.at || !a.values || Date.now() - a.at > 30 * 60 * 1000) return false;
    if (sellPrice == null || buyPrice == null) return false;
    const mv = a.values;
    return (
      Math.abs(sellPrice - mv.sellPrice) <= PRICE_TOL &&
      Math.abs(buyPrice - mv.buyPrice) <= PRICE_TOL &&
      Math.abs(adMin - mv.adMin) <= LIMIT_TOL &&
      Math.abs(adMax - mv.adMax) <= LIMIT_TOL &&
      Math.abs(ticket - mv.ticket) <= Math.max(1000, mv.ticket * 0.05)
    );
  })();

  const adsReadable = input.adsReadable || input.demo;
  const sellIssues =
    adsReadable && bookOk
      ? computeAdIssues(sellAd, 'SELL', sellPrice, Math.min(ticket, sellMaxVes), sellMinVes, sellMaxVes, sellAdUsdt)
      : [];
  const buyIssues =
    adsReadable && bookOk
      ? computeAdIssues(buyAd, 'BUY', buyPrice, Math.min(ticket, buyMaxVes), buyMinVes, buyMaxVes, buyAdUsdt)
      : [];

  // Checks
  const now = Date.now();
  const checks: CheckItem[] = [];
  const addCheck = (id: string, label: string, ok: boolean, detail: string, soft = false) =>
    checks.push({ id, label, ok, soft, detail, at: now });

  const sellBankLabel = input.sellBankLabel || 'Banco de Venezuela';
  const buyBankLabel = input.buyBankLabel || sellBankLabel;
  const bookLabel =
    sellBankLabel === buyBankLabel
      ? `Libro P2P (${sellBankLabel})`
      : `Libro P2P (${sellBankLabel} / ${buyBankLabel})`;

  addCheck(
    'libro',
    bookLabel,
    bookOk,
    bookOk && ask != null && bid != null
      ? `ancla #${selectedRank}: venta ${ask.toFixed(2)} / compra ${bid.toFixed(2)}`
      : input.market.error || 'sin datos'
  );

  const spotOk = input.demo || (!!input.spot && !input.spotError);
  addCheck(
    'spot',
    'Billetera Spot',
    spotOk,
    input.spot ? `${fmtUsdt(input.spot.total)} USDT` : input.spotError || 'sin datos',
    true
  );

  const fundOk = input.demo || (!!input.funding && !input.fundingError);
  addCheck(
    'funding',
    'Billetera Funding',
    fundOk,
    input.funding
      ? `${fmtUsdt(input.funding.free)} libre · ${fmtUsdt(input.funding.freeze)} congelado`
      : input.fundingError || 'sin datos'
  );

  const ordersOk = input.demo || !input.ordersError;
  addCheck('ordenes', 'Historial C2C', ordersOk, input.ordersError || `${input.orders.length} órdenes`, true);

  const adsExist = !!sellAd && !!buyAd;
  const sellNonStatusIssues = sellIssues.filter((i) => i.kind !== 'offline');
  const buyNonStatusIssues = buyIssues.filter((i) => i.kind !== 'offline');

  const ventaOk = adsReadable ? !!sellAd && sellIssues.length === 0 : ackOk;
  const compraOk = adsReadable ? !!buyAd && buyIssues.length === 0 : ackOk;

  addCheck(
    'anuncios',
    'Anuncios P2P',
    adsReadable ? adsExist : ackOk,
    adsReadable
      ? `${enrichedOwnAds.filter((a) => a.status === 1).length} activos · ${enrichedOwnAds.filter((a) => a.status === 3).length} pausados`
      : ackOk
        ? 'confirmación manual vigente'
        : input.adsError || 'configurá tu apodo P2P o confirmá manual'
  );

  addCheck(
    'venta',
    'Anuncio Venta',
    ventaOk,
    !adsReadable
      ? ackOk
        ? 'confirmado manual'
        : 'sin lectura'
      : !sellAd
        ? 'falta crear'
        : sellIssues.length
          ? sellIssues[0].message
          : `Online ${sellAd.price.toFixed(2)} · #${sellAd.bookRank ?? '-'}`
  );

  addCheck(
    'compra',
    'Anuncio Compra',
    compraOk,
    !adsReadable
      ? ackOk
        ? 'confirmado manual'
        : 'sin lectura'
      : !buyAd
        ? 'falta crear'
        : buyIssues.length
          ? buyIssues[0].message
          : `Online ${buyAd.price.toFixed(2)} · #${buyAd.bookRank ?? '-'}`
  );

  const colchonOk = ves + 0.5 >= vesNeed;
  addCheck(
    'colchon',
    bufferEnabled ? 'VES + Colchón' : 'VES operativo',
    colchonOk,
    `${fmtVes(ves)} / ${fmtVes(vesNeed)} VES${bufferEnabled ? ` (colchón ${fmtVes(bufferMin)})` : ' (sin colchón)'}`
  );

  const usdtOk = ordersActive && effectiveFundAvail + 0.001 >= usdtNeed;
  addCheck(
    'usdt',
    sessionUsdtCap > 0 ? 'USDT operativo (con tope)' : 'USDT Funding',
    usdtOk,
    ordersActive
      ? `${fmtUsdt(effectiveFundAvail)} / ${fmtUsdt(usdtNeed)} USDT${sessionUsdtCap > 0 ? ` (tope ${fmtUsdt(sessionUsdtCap)})` : ''}`
      : 'sin ticket activo'
  );

  const limitesOk = bookOk && adMax + LIMIT_TOL >= ticket && adMin <= ticket + LIMIT_TOL;
  addCheck(
    'limites',
    'Rango del anuncio',
    limitesOk,
    bookOk && ticket > 0 ? `${fmtVes(adMin)} – ${fmtVes(adMax)} VES (ticket ${fmtVes(ticket)})` : 'sin ticket'
  );

  const liquidezOk = bookOk && ticket >= MIN_TICKET && limitesOk;
  const margenOk = netPerUsdt != null && netPerUsdt > 0.001 && netPerUsdt + 0.001 >= spreadTarget;
  addCheck(
    'margen',
    'Margen neto',
    margenOk,
    netPerUsdt != null
      ? `${netPerUsdt.toFixed(2)} / obj. ${spreadTarget.toFixed(2)} VES/USDT`
      : 'sin libro'
  );

  // Auto-Protect & Controlled Wind-Down decisions (only triggers actions when plannerActive === true!)
  const autoProtect: AutoProtectDecision = { sellAction: 'none', buyAction: 'none' };
  const windDownUsdtDone = windDownTarget === 'USDT' && Math.max(0, ves - bufferMin) < MIN_TICKET;
  const windDownVesDone = windDownTarget === 'VES' && effectiveFundAvail * (sellPrice ?? 0) < MIN_TICKET;

  const sellBlockedByWindDown = windDownTarget === 'USDT' || windDownVesDone;
  const buyBlockedByWindDown = windDownTarget === 'VES' || windDownUsdtDone;

  const sellRisky =
    sellBlockedByWindDown ||
    !bookOk ||
    !margenOk ||
    !usdtOk ||
    (sellAd != null && sellPrice != null && sellAd.price < buyPrice! * (1 + 2 * feeRate)) ||
    sellNonStatusIssues.length > 0;
  const buyRisky =
    buyBlockedByWindDown ||
    !bookOk ||
    !margenOk ||
    (windDownTarget !== 'USDT' && !colchonOk) ||
    (windDownTarget === 'USDT' && Math.max(0, ves - bufferMin) < MIN_TICKET) ||
    (buyAd != null && buyPrice != null && sellPrice != null && buyAd.price > sellPrice * (1 - 2 * feeRate)) ||
    buyNonStatusIssues.length > 0;

  if (input.plannerActive && adsReadable) {
    if (sellAd) {
      if (sellRisky && sellAd.status === 1) {
        autoProtect.sellAction = 'pause';
        autoProtect.sellReason =
          windDownTarget === 'USDT'
            ? 'Cierre controlado hacia USDT (no vender más)'
            : windDownVesDone
              ? 'Cierre hacia VES completado'
              : !margenOk
                ? 'Margen bajo o negativo'
                : !usdtOk
                  ? 'USDT operativo insuficiente'
                  : sellNonStatusIssues[0]?.message || 'Precio/rango desfasado';
      } else if (!sellRisky && sellAd.status === 3 && sellNonStatusIssues.length === 0) {
        autoProtect.sellAction = 'activate';
        autoProtect.sellReason =
          windDownTarget === 'VES' ? 'Cierre hacia VES: vendiendo USDT restante' : 'Parámetros y margen verificados';
      }
    }
    if (buyAd) {
      if (buyRisky && buyAd.status === 1) {
        autoProtect.buyAction = 'pause';
        autoProtect.buyReason =
          windDownTarget === 'VES'
            ? 'Cierre controlado hacia VES (no comprar más)'
            : windDownUsdtDone
              ? 'Cierre hacia USDT completado'
              : !margenOk
                ? 'Margen bajo o negativo'
                : !colchonOk
                  ? 'Saldo VES insuficiente'
                  : buyNonStatusIssues[0]?.message || 'Precio/rango desfasado';
      } else if (!buyRisky && buyAd.status === 3 && buyNonStatusIssues.length === 0) {
        autoProtect.buyAction = 'activate';
        autoProtect.buyReason =
          windDownTarget === 'USDT' ? 'Cierre hacia USDT: recomprando con VES restante' : 'Parámetros y saldo VES verificados';
      }
    }
  }

  // Phase & headline
  let phase: PlannerPhase = 'CICLO';
  let headline = '';
  const noCreds = !input.demo && !input.hasCreds;
  const canMoveSpot = spotFree >= Math.max(0.01, usdtNeed - effectiveFundAvail) && spotFree > 0;

  if (noCreds) {
    phase = 'CONECTAR';
    headline = 'Conectá tus claves oficiales de Binance API (o probá en Modo Demo) para comenzar.';
  } else if (!bookOk) {
    phase = 'SIN_MERCADO';
    headline = `No se pudo leer el libro P2P (${sellBankLabel}). Reintentando en la próxima iteración.`;
  } else if (!fundOk) {
    phase = 'SIN_DATOS';
    headline = `No se pudo leer Funding: ${input.fundingError || 'verificá permisos de lectura'}.`;
  } else if (!input.plannerActive) {
    phase = 'ESPERA';
    headline =
      sellPrice != null && buyPrice != null
        ? `Estrategia calculada (#${selectedRank}): vender a ${sellPrice.toFixed(2)} y comprar a ${buyPrice.toFixed(2)} (neto ${fmtVes(netPerTurnVes)} VES/vuelta). Reconciliá tu VES y pulsá «Iniciar flujo y verificaciones».`
        : 'Confirmá tu saldo Fiat en Banco de Venezuela y pulsá «Iniciar flujo y verificaciones» para arrancar.';
  } else if (windDownTarget === 'USDT') {
    const remVes = Math.max(0, ves - bufferMin);
    phase = 'CERRANDO_USDT';
    headline = windDownUsdtDone
      ? 'Cierre hacia USDT completado: ya no quedan VES operativos por recomprar. Ambos anuncios pausados.'
      : `Cierre controlado hacia USDT: Venta pausada. Comprá los ${fmtVes(remVes)} VES restantes (~${fmtUsdt(buyPrice ? remVes / buyPrice : 0)} USDT) a ${buyPrice?.toFixed(2) ?? '-'} Bs. para terminar en dólares.`;
  } else if (windDownTarget === 'VES') {
    phase = 'CERRANDO_VES';
    headline = windDownVesDone
      ? 'Cierre hacia VES completado: ya no quedan USDT operativos por vender. Ambos anuncios pausados.'
      : `Cierre controlado hacia VES: Compra pausada. Vendé los ${fmtUsdt(effectiveFundAvail)} USDT operativos (~${fmtVes(effectiveFundAvail * (sellPrice ?? 0))} Bs.) a ${sellPrice?.toFixed(2) ?? '-'} Bs. para terminar en bolívares.`;
  } else if (adsReadable && (!sellAd || !buyAd)) {
    phase = 'CREAR_ANUNCIOS';
    headline = 'Creá los anuncios sugeridos en Binance con los parámetros exactos para iniciar el ciclo.';
  } else if (!adsReadable && !ackOk) {
    phase = 'VERIFICAR';
    headline = 'Cargá tu apodo público de Binance P2P para detectar tus anuncios en el libro, o confirmá los ajustes manualmente.';
  } else if (!limitesOk) {
    phase = 'CORREGIR';
    headline = 'Los límites del anuncio no cubren el ticket calculado. Ajustá el máximo o dejalo en AUTO.';
  } else if (!liquidezOk) {
    phase = 'FALTAN_FONDOS';
    headline = `Tus saldos actuales no alcanzan el ticket mínimo de ${fmtVes(MIN_TICKET)} VES.`;
  } else if (netPerUsdt == null || netPerUsdt <= 0.001) {
    phase = 'SIN_MARGEN';
    headline = `El spread no cubre las comisiones (${netPerUsdt == null ? '-' : netPerUsdt.toFixed(2)} VES/USDT). Anuncios en protección hasta que recupere el margen.`;
  } else if (netPerUsdt + 0.001 < spreadTarget) {
    phase = 'SIN_MARGEN';
    headline = `Margen neto ${netPerUsdt.toFixed(2)} VES/USDT debajo del objetivo (${spreadTarget.toFixed(2)}). Esperando mejora del libro o ajuste de perfil.`;
  } else if (!colchonOk) {
    const needVes = Math.max(0, vesNeed - ves);
    const sellUsdt = sellPrice && sellPrice > 0 ? Math.min(fundAvail, Math.max(needVes, adMin) / sellPrice) : 0;
    phase = 'ARMAR_COLCHON';
    headline = `Vendé ${fmtUsdt(sellUsdt)} USDT para juntar ${fmtVes(needVes)} VES faltantes antes de habilitar compras.`;
  } else if (!usdtOk) {
    const gap = Math.max(0, usdtNeed - fundAvail);
    if (canMoveSpot) {
      phase = 'MOVER_SPOT';
      headline = `Transferí ${fmtUsdt(Math.min(gap, spotFree))} USDT desde Spot hacia Funding para habilitar la venta.`;
    } else {
      phase = 'ARMAR_USDT';
      headline = `Faltan ${fmtUsdt(gap)} USDT en Funding. Comprá a ${buyPrice?.toFixed(2) ?? '-'} VES antes de publicar venta.`;
    }
  } else if (adsReadable && (sellNonStatusIssues.length > 0 || buyNonStatusIssues.length > 0)) {
    phase = 'CORREGIR';
    headline = 'El mercado se movió y tus anuncios requieren ajuste. Aplicá los valores sugeridos para reactivar el ciclo.';
  } else if (adsReadable && ((sellAd && sellAd.status === 3) || (buyAd && buyAd.status === 3))) {
    phase = 'PAUSADO_RIESGO';
    headline = 'Uno o ambos anuncios están pausados (Offline). Verificá las condiciones y activalos para operar.';
  } else {
    phase = 'CICLO';
    headline = `Ciclo activo (#${selectedRank}): vendiendo a ${sellPrice?.toFixed(2)} y comprando a ${buyPrice?.toFixed(2)} · Neto ${fmtVes(netPerTurnVes)} VES por vuelta.`;
  }

  // Build actionable operator steps with copy snippets
  const steps: OperatorStep[] = [];
  const pushStep = (
    severity: OperatorStep['severity'],
    title: string,
    detail: string,
    id: string,
    extra?: Pick<OperatorStep, 'side' | 'copyValues'>
  ) => steps.push({ n: steps.length + 1, id, severity, title, detail, ...extra });

  if (noCreds) {
    pushStep(
      'critical',
      'Configurar API oficial de Binance',
      'Ingresá tu API Key y Secret en Conexión API (lectura + Universal Transfer opcional). Nunca pedimos cookies privadas.',
      'claves'
    );
  }

  if (!input.plannerActive && !noCreds && bookOk) {
    pushStep(
      'info',
      'Confirmá tu saldo Fiat VES e iniciá el flujo',
      `Saldo VES registrado: ${fmtVes(ves)} VES. Cuando estés listo, pulsá «Iniciar flujo y verificaciones» para activar el monitoreo y las verificaciones.`,
      'startGate'
    );
  }

  if (bookOk && (asksFiltered.outliersCount > 0 || bidsFiltered.outliersCount > 0)) {
    pushStep(
      'info',
      'Protección anti-anomalías activa en el libro',
      `Se excluyeron ${asksFiltered.outliersCount + bidsFiltered.outliersCount} anuncio(s) #1 con precio anómalo respecto al #2 para evitar arrastrar tu margen a pérdida.`,
      'outlierGuard'
    );
  }

  if (input.plannerActive && bookOk && sellPrice != null && buyPrice != null) {
    if (windDownTarget === 'USDT') {
      const remVes = Math.max(0, ves - bufferMin);
      pushStep(
        windDownUsdtDone ? 'ok' : 'warn',
        windDownUsdtDone
          ? 'Cierre en USDT completado'
          : `Cierre controlado: terminar en USDT (${fmtVes(remVes)} Bs. por recomprar)`,
        windDownUsdtDone
          ? 'Mantené ambos anuncios pausados. Podés cerrar la jornada o iniciar un nuevo ciclo cuando quieras.'
          : `Mantené PAUSADO tu anuncio de VENTA y dejá ACTIVO solo COMPRA a ${buyPrice.toFixed(2)} Bs. por ${fmtUsdt(buyAdUsdt)} USDT. Al completarse, el flujo cerrará la jornada automáticamente.`,
        'windDownUsdt',
        windDownUsdtDone
          ? undefined
          : {
              side: 'BUY',
              copyValues: [
                { label: 'Precio compra', value: copyNumber(buyPrice) },
                { label: 'USDT a recomprar', value: copyNumber(buyAdUsdt) },
              ],
            }
      );
    } else if (windDownTarget === 'VES') {
      pushStep(
        windDownVesDone ? 'ok' : 'warn',
        windDownVesDone
          ? 'Cierre en VES completado'
          : `Cierre controlado: terminar en VES (${fmtUsdt(effectiveFundAvail)} USDT por vender)`,
        windDownVesDone
          ? 'Mantené ambos anuncios pausados. Ya liquidaste tu capital operativo a bolívares.'
          : `Mantené PAUSADO tu anuncio de COMPRA y dejá ACTIVO solo VENTA a ${sellPrice.toFixed(2)} Bs. por ${fmtUsdt(sellAdUsdt)} USDT. Al completarse, el flujo cerrará la jornada automáticamente.`,
        'windDownVes',
        windDownVesDone
          ? undefined
          : {
              side: 'SELL',
              copyValues: [
                { label: 'Precio venta', value: copyNumber(sellPrice) },
                { label: 'USDT a vender', value: copyNumber(sellAdUsdt) },
              ],
            }
      );
    }

    if (!adsReadable && !ackOk) {
      pushStep(
        'critical',
        'Vincular lectura de anuncios (sin cookies)',
        'Agregá tu Apodo público de Binance P2P en Conexión API para ubicar tus anuncios en el libro en vivo, o confirmá manualmente que aplicaste los precios.',
        'adsRead'
      );
    }

    if (adsReadable) {
      if (!sellAd) {
        pushStep(
          'action',
          'Crear anuncio de VENTA en Binance P2P',
          `Publicá ${fmtUsdt(sellAdUsdt)} USDT a ${sellPrice.toFixed(2)} VES (${sellBankLabel}, 15 min). Al detectarlo, el flujo lo verificará.`,
          'createSell',
          {
            side: 'SELL',
            copyValues: [
              { label: 'Precio', value: copyNumber(sellPrice) },
              { label: 'Cantidad USDT', value: copyNumber(sellAdUsdt) },
              { label: 'Mín VES', value: String(Math.round(adMin)) },
              { label: 'Máx VES', value: String(Math.round(adMax)) },
            ],
          }
        );
      } else if (sellNonStatusIssues.length > 0) {
        pushStep(
          'warn',
          `Ajustar anuncio de VENTA a ${sellPrice.toFixed(2)} VES`,
          sellNonStatusIssues.map((i) => i.message).join(' · '),
          'fixSell',
          {
            side: 'SELL',
            copyValues: [
              { label: 'Precio', value: copyNumber(sellPrice) },
              { label: 'Cantidad USDT', value: copyNumber(sellAdUsdt) },
              { label: 'Mín VES', value: String(Math.round(adMin)) },
              { label: 'Máx VES', value: String(Math.round(adMax)) },
            ],
          }
        );
      } else if (sellAd.status === 3 && !sellRisky) {
        pushStep(
          'action',
          'Activar anuncio de VENTA (Online)',
          'El anuncio de venta coincide con la estrategia verificada y puede ponerse en línea.',
          'activateSell',
          { side: 'SELL' }
        );
      }

      if (!buyAd) {
        pushStep(
          'action',
          'Crear anuncio de COMPRA en Binance P2P',
          `Publicá compra por ${fmtUsdt(buyAdUsdt)} USDT a ${buyPrice.toFixed(2)} VES (${buyBankLabel}, 15 min).`,
          'createBuy',
          {
            side: 'BUY',
            copyValues: [
              { label: 'Precio', value: copyNumber(buyPrice) },
              { label: 'Cantidad USDT', value: copyNumber(buyAdUsdt) },
              { label: 'Mín VES', value: String(Math.round(adMin)) },
              { label: 'Máx VES', value: String(Math.round(adMax)) },
            ],
          }
        );
      } else if (buyNonStatusIssues.length > 0) {
        pushStep(
          'warn',
          `Ajustar anuncio de COMPRA a ${buyPrice.toFixed(2)} VES`,
          buyNonStatusIssues.map((i) => i.message).join(' · '),
          'fixBuy',
          {
            side: 'BUY',
            copyValues: [
              { label: 'Precio', value: copyNumber(buyPrice) },
              { label: 'Cantidad USDT', value: copyNumber(buyAdUsdt) },
              { label: 'Mín VES', value: String(Math.round(adMin)) },
              { label: 'Máx VES', value: String(Math.round(adMax)) },
            ],
          }
        );
      } else if (buyAd.status === 3 && !buyRisky) {
        pushStep(
          'action',
          'Activar anuncio de COMPRA (Online)',
          'El anuncio de compra coincide con la estrategia verificada y puede ponerse en línea.',
          'activateBuy',
          { side: 'BUY' }
        );
      }
    }

    if (!usdtOk) {
      const gap = Math.max(0, usdtNeed - fundAvail);
      if (canMoveSpot) {
        pushStep(
          'action',
          `Transferir ${fmtUsdt(Math.min(gap, spotFree))} USDT de Spot a Funding`,
          'Podés ejecutar la transferencia directa desde el panel Spot ↔ Funding en esta pantalla.',
          'moverSpot',
          { copyValues: [{ label: 'Monto USDT', value: copyNumber(Math.min(gap, spotFree)) }] }
        );
      } else {
        pushStep(
          'action',
          `Fondear ${fmtUsdt(gap)} USDT en Funding`,
          `Comprá ${fmtUsdt(gap)} USDT a ${buyPrice.toFixed(2)} VES (~${fmtVes(gap * buyPrice)} VES) o depositá USDT.`,
          'comprarUsdt'
        );
      }
    }

    if (!colchonOk && ordersActive) {
      const needVes = Math.max(0, vesNeed - ves);
      const usdtToSell = Math.min(fundAvail, Math.max(needVes, adMin) / sellPrice);
      pushStep(
        'action',
        `Generar ${fmtVes(needVes)} VES vendiendo ${fmtUsdt(usdtToSell)} USDT`,
        `Mantené pausada la compra hasta recibir el pago en BDV y reconciliar el saldo VES.`,
        'colchon'
      );
    }

    if (!margenOk && netPerUsdt != null) {
      pushStep(
        netPerUsdt <= 0.001 ? 'critical' : 'warn',
        netPerUsdt <= 0.001 ? 'Comisiones superan el spread bruto' : 'Margen debajo del objetivo',
        `Neto actual ${netPerUsdt.toFixed(2)} VES/USDT vs objetivo ${spreadTarget.toFixed(2)}. Los anuncios riesgosos se pausan hasta que mejore el libro o ajustes el perfil.`,
        'margen'
      );
    }

    if (phase === 'CICLO') {
      pushStep(
        'ok',
        'Operación verificada en ciclo óptimo',
        `Ancla #${selectedRank} · Venta ${sellPrice.toFixed(2)} / Compra ${buyPrice.toFixed(2)} · Ganancia neta estimada ${fmtVes(netPerTurnVes)} VES (${fmtUsdt(netPerTurnUsdt)} USDT) por vuelta.`,
        'cicloOk'
      );
    }
  }

  // Equity & inventory balance split (USDT vs VES)
  const totalUsdt = spotTotal + fundTotal;
  const vesInUsdt = midPrice > 0 ? ves / midPrice : 0;
  const equity = totalUsdt + vesInUsdt;
  const usdtSharePct = equity > 0 ? r2((totalUsdt / equity) * 100) : 50;
  const vesSharePct = equity > 0 ? r2((vesInUsdt / equity) * 100) : 50;

  const auto: ComputedPlanResult['auto'] = {
    ticketVes: {
      auto: !locks.ticketVes,
      value: ticket,
      reason: locks.ticketVes
        ? 'Fijo por operador'
        : mode === 'cycle'
          ? `Óptimo para saldos y profundidad (${fmtVes(depthCapVes)} VES)`
          : mode === 'needVes'
            ? 'Prioridad: vender USDT para sumar VES'
            : mode === 'needUsdt'
              ? 'Prioridad: comprar USDT para sumar inventario'
              : 'Fondos por debajo del mínimo operativo',
    },
    bufferMin: {
      auto: !locks.bufferMin,
      value: bufferMin,
      reason: !bufferEnabled
        ? 'Desactivado (100% del VES disponible para ticket)'
        : locks.bufferMin
          ? 'Fijo por operador'
          : `Reserva ligera de seguridad (~20% VES)`,
    },
    adMinVes: {
      auto: !locks.adMinVes,
      value: adMin,
      reason: locks.adMinVes ? 'Fijo por operador' : '20% del ticket',
    },
    adMaxVes: {
      auto: !locks.adMaxVes,
      value: adMax,
      reason: locks.adMaxVes ? 'Fijo por operador' : `Tope entre ticket, VES libre y profundidad`,
    },
    spreadTarget: {
      auto: !locks.spreadTarget,
      value: spreadTarget,
      reason: locks.spreadTarget
        ? 'Fijo por operador'
        : input.history.length >= 12
          ? `Percentil 30 de ${Math.min(input.history.length, 240)} ciclos`
          : '85% del margen neto inicial (se afina con el historial)',
    },
    feePct: {
      auto: !locks.feePct,
      value: feePct,
      reason: locks.feePct
        ? 'Fijo por operador'
        : input.orders.some((o) => o.commission > 0)
          ? 'Detectada de tus órdenes C2C completadas'
          : 'Estimación base por lado (ajustable)',
    },
  };

  const updatedValues: Partial<PlanInputs> = { ves };
  if (bookOk) {
    if (!locks.ticketVes) updatedValues.ticketVes = ticket;
    if (!locks.bufferMin) updatedValues.bufferMin = bufferMin;
    if (!locks.adMinVes) updatedValues.adMinVes = adMin;
    if (!locks.adMaxVes) updatedValues.adMaxVes = adMax;
    if (!locks.spreadTarget) updatedValues.spreadTarget = spreadTarget;
  }
  if (!locks.feePct) updatedValues.feePct = feePct;

  return {
    phase,
    headline,
    checks,
    steps,
    autoProtect,
    top5: top5Eval.candidates,
    annotatedAsks: asksFiltered.annotated,
    annotatedBids: bidsFiltered.annotated,
    outliersFiltered: { asks: asksFiltered.outliersCount, bids: bidsFiltered.outliersCount },
    lowLiquidityFiltered: { asks: asksFiltered.lowLiquidityCount, bids: bidsFiltered.lowLiquidityCount },
    updatedValues,
    prices: {
      ask,
      bid,
      sellPrice,
      buyPrice,
      grossSpread,
      netSpread: netPerUsdt,
      spreadPct,
      spreadTarget,
      bookOk,
      updated: input.market.at,
      selectedRank,
      outliersFiltered: { asks: asksFiltered.outliersCount, bids: bidsFiltered.outliersCount },
      lowLiquidityFiltered: { asks: asksFiltered.lowLiquidityCount, bids: bidsFiltered.lowLiquidityCount },
    },
    fees: {
      feePct,
      feeRate,
      grossPerTurnVes,
      feeSellVes,
      feeBuyVes,
      feePerTurnVes,
      feePerTurnUsdt,
      netPerTurnVes,
      netPerTurnUsdt,
    },
    balances: {
      ves,
      spot: spotTotal,
      spotFree,
      funding: fundTotal,
      fundingFree: fundFree,
      fundingFreeze: fundFreeze,
      fundingAvail: fundAvail,
      effectiveFundingAvail: effectiveFundAvail,
      sessionUsdtCap,
      totalUsdt,
      equity,
      usdtSharePct,
      vesSharePct,
      bufferEnabled,
      bufferMin,
      ticket,
      usdtPerSell,
      usdtPerBuy,
      depthCapVes,
      mode,
    },
    auto,
    proposal: {
      sellPrice,
      buyPrice,
      grossSpread,
      netPerUsdt,
      netPerTurnVes,
      netPerTurnUsdt,
      ticket,
      bufferEnabled,
      bufferMin,
      adMin,
      adMax,
      sellMinVes,
      sellMaxVes,
      buyMinVes,
      buyMaxVes,
      sellRankEst,
      buyRankEst,
      sellVsTopVes,
      buyVsTopVes,
      grossSpreadPct,
      netMarginPct,
      adMaxOrder,
      usdtNeed,
      vesNeed,
      sellAdUsdt,
      buyAdUsdt,
      sellAdVes: sellMaxVes,
      buyAdVes: buyMaxVes,
      mode,
      selectedRank,
      profitIndex,
      activeRangeBand,
      rangeBands: bandEval.bands,
      rangeOpportunityNote,
      hash,
      ack: ackOk,
    },
    ads: {
      readable: adsReadable,
      mode: input.adControlMode,
      error: input.adsError,
      sellAd,
      buyAd,
      all: enrichedOwnAds,
      sellIssues,
      buyIssues,
    },
    projection: {
      perTurnVes: netPerTurnVes,
      perTurnUsdt: netPerTurnUsdt,
      fourTurnsVes: r2(netPerTurnVes * 4),
      fourTurnsUsdt: r4(netPerTurnUsdt * 4),
      tenTurnsVes: r2(netPerTurnVes * 10),
      tenTurnsUsdt: r4(netPerTurnUsdt * 10),
    },
  };
}
