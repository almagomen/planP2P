export type StrategyProfile = 'optimal_top5' | 'aggressive' | 'balanced' | 'conservative';

export type AdSide = 'SELL' | 'BUY';

/**
 * Binance P2P advStatus codes:
 * 1 = Online (Activo / visible en el libro)
 * 3 = Offline (Pausado / oculto)
 * 4 = Closed (Cerrado permanentemente)
 */
export type BinanceAdStatus = 1 | 3 | 4;

export type AdControlMode = 'sapi_merchant' | 'assisted_public_book' | 'demo';

export type BookFilterReason = 'ok' | 'own' | 'low_liquidity' | 'price_outlier';

export type PaymentMethodId =
  | 'ALL'
  | 'BancoDeVenezuela'
  | 'PagoMovil'
  | 'Banesco'
  | 'Mercantil'
  | 'Provincial'
  | 'Bancamiga';

export type OperatingBankMode = PaymentMethodId | 'AUTO_BEST';

export interface BankSelectionRecommendation {
  mode: OperatingBankMode;
  sellBankId: PaymentMethodId;
  sellBankLabel: string;
  buyBankId: PaymentMethodId;
  buyBankLabel: string;
  bestSameBankId: PaymentMethodId;
  bestSameBankLabel: string;
  sameBankNetSpread: number;
  crossBankNetSpread: number;
  isCrossBank: boolean;
  reason: string;
}

export interface MethodMarketPoint {
  t: number;
  sellPrice: number;
  buyPrice: number;
  grossSpread: number;
  netSpread: number;
}

export interface MethodMarketSnapshot {
  id: PaymentMethodId;
  label: string;
  sellPrice: number;
  buyPrice: number;
  midPrice: number;
  grossSpread: number;
  grossSpreadPct: number;
  netSpread: number;
  netSpreadPct: number;
  askDepthVes: number;
  bidDepthVes: number;
  updatedAt: number;
  history: MethodMarketPoint[];
}

export type WindDownTarget = 'NONE' | 'USDT' | 'VES';

export type PlannerPhase =
  | 'ESPERA'
  | 'CONECTAR'
  | 'SIN_MERCADO'
  | 'SIN_DATOS'
  | 'CREAR_ANUNCIOS'
  | 'VERIFICAR'
  | 'CORREGIR'
  | 'FALTAN_FONDOS'
  | 'ARMAR_COLCHON'
  | 'MOVER_SPOT'
  | 'ARMAR_USDT'
  | 'SIN_MARGEN'
  | 'PAUSADO_RIESGO'
  | 'CERRANDO_USDT'
  | 'CERRANDO_VES'
  | 'CICLO';

export interface BookAd {
  advNo: string;
  price: number;
  minVes: number;
  maxVes: number;
  surplus: number;
  capacityVes: number;
  nick: string;
  monthOrderCount?: number;
  monthFinishRate?: number;
  isMerchant?: boolean;
  /** Enriched by strategy engine */
  rawRank?: number;
  isOwn?: boolean;
  filterReason?: BookFilterReason;
  filterDetail?: string;
}

export interface Top5Candidate {
  rank: number;
  sellCompetitor: BookAd;
  buyCompetitor: BookAd;
  sellPrice: number;
  buyPrice: number;
  grossSpread: number;
  netPerUsdt: number;
  netPerTurnVes: number;
  netPerTurnUsdt: number;
  tenTurnsVes: number;
  velocityWeight: number;
  depthCoverage: number;
  profitIndex: number;
  meetsTarget: boolean;
  selected: boolean;
}

export interface RangeBandCandidate {
  id: 'micro' | 'standard' | 'large';
  label: string;
  minVes: number;
  maxVes: number;
  sellMinVes: number;
  sellMaxVes: number;
  buyMinVes: number;
  buyMaxVes: number;
  sellPrice: number;
  buyPrice: number;
  netPerUsdt: number;
  avgMonthOrders: number;
  competitorCount: number;
  opportunityScore: number;
  selected: boolean;
  reason: string;
}

export interface OwnAd {
  advNo: string;
  tradeType: AdSide;
  price: number;
  surplus: number;
  initAmount: number;
  minVes: number;
  maxVes: number;
  status: BinanceAdStatus;
  asset: string;
  fiat: string;
  source: 'sapi' | 'public_book' | 'demo' | 'manual';
  bookRank?: number | null;
  outbidBy?: number;
  manualChangeDetected?: boolean;
  lastManualChangeAt?: number;
}

export interface AdIssue {
  kind: 'price' | 'min' | 'max' | 'surplus' | 'offline' | 'missing';
  expected?: number;
  ticket?: number;
  requiredUsdt?: number;
  message: string;
}

export interface SpotBalance {
  free: number;
  locked: number;
  total: number;
}

export interface FundingBalance {
  free: number;
  freeze: number;
  withdrawing: number;
  total: number;
}

export interface WalletAsset {
  asset: string;
  wallet: 'SPOT' | 'FUNDING';
  free: number;
  locked: number;
  total: number;
}

export interface ApiRestrictions {
  checked: boolean;
  checkedAt: number;
  ipRestrict: boolean;
  enableReading: boolean;
  enableSpotAndMarginTrading: boolean;
  enableUniversalTransfer: boolean;
  enableWithdrawals: boolean;
  tradingAuthorityExpirationTime?: number;
  error?: string | null;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  tradeType: AdSide;
  asset: string;
  fiat: string;
  amount: number;
  price: number;
  totalPrice: number;
  commission: number;
  status: string;
  completed: boolean;
  isActive: boolean;
  createTime: number;
  confirmTime: number;
  nickname: string;
  payMethod: string;
}

export interface LedgerFlow {
  t: number;
  asset: 'USDT' | 'VES';
  amount: number;
  usdtValue: number;
  kind: 'entrada' | 'salida' | 'transferencia';
  note: string;
}

export interface PlanInputs {
  ves: number;
  sessionUsdtCap: number;
  operatingBank: OperatingBankMode;
  bufferEnabled: boolean;
  bufferMin: number;
  ticketVes: number;
  spreadTarget: number;
  feePct: number;
  adMinVes: number;
  adMaxVes: number;
  strategyProfile: StrategyProfile;
  intervalSec: number;
}

export interface PlanLocks {
  bufferMin: boolean;
  ticketVes: boolean;
  spreadTarget: boolean;
  feePct: boolean;
  adMinVes: boolean;
  adMaxVes: boolean;
}

export interface CheckItem {
  id: string;
  label: string;
  ok: boolean;
  soft?: boolean;
  detail: string;
  at: number;
}

export interface CopySnippet {
  label: string;
  value: string;
}

export interface OperatorStep {
  n: number;
  id: string;
  severity: 'critical' | 'warn' | 'action' | 'ok' | 'info';
  title: string;
  detail: string;
  side?: AdSide;
  copyValues?: CopySnippet[];
}

export interface AutoProtectDecision {
  sellAction: 'none' | 'pause' | 'activate';
  buyAction: 'none' | 'pause' | 'activate';
  sellReason?: string;
  buyReason?: string;
}

export interface HistoryPoint {
  t: number;
  ask: number;
  bid: number;
  sell: number;
  buy: number;
  gross: number;
  net: number;
  target: number;
}

export interface EventItem {
  t: number;
  kind: 'ok' | 'warn' | 'error' | 'fill' | 'flow' | 'cfg' | 'phase' | 'sys' | 'protect';
  text: string;
}

export interface SessionSummary {
  active: boolean;
  startedAt?: number;
  closedAt?: number | null;
  closeReason?: string | null;
  durationMs?: number;
  start?: { ves: number; spot: number; funding: number; equity: number; mid: number };
  now?: { ves: number; spot: number; funding: number; totalUsdt: number; equity: number; mid: number };
  pnlUsdt?: number;
  pnlVes?: number | null;
  pnlPct?: number | null;
  roiPerHourUsdt?: number | null;
  orders?: number;
  sellCount?: number;
  buyCount?: number;
  sellUsdt?: number;
  buyUsdt?: number;
  sellVes?: number;
  buyVes?: number;
  volumeUsdt?: number;
  avgSell?: number | null;
  avgBuy?: number | null;
  realizedSpread?: number | null;
  turns?: number;
  commission?: number;
  externalFlows?: number;
  fills?: OrderRecord[];
}

export interface AppState {
  now: number;
  tickNo: number;
  demo: boolean;
  plannerActive: boolean;
  windDownTarget: WindDownTarget;
  autoLoopPaused: boolean;
  intervalSec: number;
  nextTickAt: number;
  adControlMode: AdControlMode;
  phase: PlannerPhase;
  headline: string;
  checks: CheckItem[];
  steps: OperatorStep[];
  autoProtect: AutoProtectDecision;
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
  top5: Top5Candidate[];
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
  auto: Record<
    keyof PlanLocks,
    {
      auto: boolean;
      value: number;
      reason: string;
    }
  >;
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
  session: SessionSummary;
  projection: {
    perTurnVes: number;
    perTurnUsdt: number;
    fourTurnsVes: number;
    fourTurnsUsdt: number;
    tenTurnsVes: number;
    tenTurnsUsdt: number;
  };
  inputs: PlanInputs;
  locks: PlanLocks;
  market: {
    ask: number | null;
    bid: number | null;
    asks: BookAd[];
    bids: BookAd[];
    at: number;
    stale: boolean;
    error: string | null;
    source: 'binance_live' | 'demo_simulated';
  };
  account: {
    spot: SpotBalance | null;
    funding: FundingBalance | null;
    multiWallet: WalletAsset[];
    restrictions: ApiRestrictions;
    spotError: string | null;
    fundingError: string | null;
    ordersError: string | null;
    sapiAdsError: string | null;
    updated: number;
    balancesAt: number;
  };
  activeOrders: OrderRecord[];
  orders: OrderRecord[];
  flows: LedgerFlow[];
  fills: OrderRecord[];
  history: HistoryPoint[];
  methodBenchmarks: MethodMarketSnapshot[];
  bankSelection: BankSelectionRecommendation;
  events: EventItem[];
  credentials: {
    hasKey: boolean;
    hasSecret: boolean;
    p2pNickname: string;
  };
}
