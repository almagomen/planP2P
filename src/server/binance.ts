import crypto from 'node:crypto';
import type {
  AdSide,
  ApiRestrictions,
  BinanceAdStatus,
  BookAd,
  FundingBalance,
  OrderRecord,
  OwnAd,
  SpotBalance,
  WalletAsset,
} from '../shared/types';

const API = 'https://api.binance.com';
const P2P_PUBLIC = 'https://p2p.binance.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export interface BinanceCreds {
  apiKey: string;
  apiSecret: string;
}

export class BinanceError extends Error {
  code: number | string | null;
  status: number | null;
  constructor(message: string, code: number | string | null = null, status: number | null = null) {
    super(message);
    this.name = 'BinanceError';
    this.code = code;
    this.status = status;
  }
}

let timeOffset = 0;
let timeSyncedAt = 0;

export async function syncTime(force = false): Promise<void> {
  if (!force && Date.now() - timeSyncedAt < 10 * 60 * 1000) return;
  const res = await fetch(`${API}/api/v3/time`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new BinanceError('No se pudo sincronizar la hora con Binance', null, res.status);
  const json = (await res.json()) as { serverTime?: number };
  if (json.serverTime) {
    timeOffset = Number(json.serverTime) - Date.now();
    timeSyncedAt = Date.now();
  }
}

function signQuery(query: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(query).digest('hex');
}

async function signedRequest<T>(
  method: 'GET' | 'POST',
  endpointPath: string,
  params: Record<string, string | number | boolean>,
  creds: BinanceCreds,
  retried = false
): Promise<T> {
  if (!creds?.apiKey || !creds?.apiSecret) {
    throw new BinanceError('Faltan claves oficiales de Binance API');
  }
  await syncTime(false).catch(() => {});
  const all: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    all[k] = String(v);
  }
  all.recvWindow = '30000';
  all.timestamp = String(Date.now() + timeOffset);

  const query = new URLSearchParams(all).toString();
  const url = `${API}${endpointPath}?${query}&signature=${signQuery(query, creds.apiSecret)}`;
  const res = await fetch(url, {
    method,
    headers: {
      'X-MBX-APIKEY': creds.apiKey,
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const code = (json?.code as number | string | undefined) ?? null;
    if (code === -1021 && !retried) {
      await syncTime(true).catch(() => {});
      return signedRequest<T>(method, endpointPath, params, creds, true);
    }
    const rawMsg = String(json?.msg || text || `HTTP ${res.status}`);
    if (res.status === 451 || /restricted location|b\.\s*eligibility/i.test(rawMsg)) {
      throw new BinanceError(
        'Bloqueo geográfico de Binance (HTTP 451): el servidor en la nube corre en EE. UU. Ejecutá PlanP2P en tu PC local para conectar con Binance Real.',
        451,
        451
      );
    }
    throw new BinanceError(rawMsg, code, res.status);
  }
  if (
    json &&
    typeof json === 'object' &&
    'code' in json &&
    json.code != null &&
    json.code !== 200 &&
    json.code !== '000000'
  ) {
    throw new BinanceError(String(json.msg || `Código ${json.code}`), json.code as number | string, res.status);
  }
  return json as T;
}

export async function fetchApiRestrictions(creds: BinanceCreds): Promise<ApiRestrictions> {
  try {
    const res = await signedRequest<Record<string, unknown>>(
      'GET',
      '/sapi/v1/account/apiRestrictions',
      {},
      creds
    );
    return {
      checked: true,
      checkedAt: Date.now(),
      ipRestrict: Boolean(res.ipRestrict),
      enableReading: Boolean(res.enableReading),
      enableSpotAndMarginTrading: Boolean(res.enableSpotAndMarginTrading),
      enableUniversalTransfer: Boolean(res.enableInternalTransfer || res.permitsUniversalTransfer),
      enableWithdrawals: Boolean(res.enableWithdrawals),
      tradingAuthorityExpirationTime: Number(res.tradingAuthorityExpirationTime || 0) || undefined,
      error: null,
    };
  } catch (e) {
    const err = e as BinanceError;
    return {
      checked: false,
      checkedAt: Date.now(),
      ipRestrict: false,
      enableReading: false,
      enableSpotAndMarginTrading: false,
      enableUniversalTransfer: false,
      enableWithdrawals: false,
      error: err.message || 'No se pudieron auditar los permisos',
    };
  }
}

export async function fetchSpot(creds: BinanceCreds): Promise<{
  usdt: SpotBalance;
  otherAssets: WalletAsset[];
}> {
  const acc = await signedRequest<{ balances?: Array<{ asset: string; free: string; locked: string }> }>(
    'GET',
    '/api/v3/account',
    { omitZeroBalances: 'true' },
    creds
  );
  const balances = Array.isArray(acc?.balances) ? acc.balances : [];
  const usdtRow = balances.find((b) => b.asset === 'USDT') ?? { free: '0', locked: '0' };
  const free = Number(usdtRow.free || 0);
  const locked = Number(usdtRow.locked || 0);

  const otherAssets: WalletAsset[] = balances
    .map((b) => {
      const f = Number(b.free || 0);
      const l = Number(b.locked || 0);
      return { asset: b.asset, wallet: 'SPOT' as const, free: f, locked: l, total: f + l };
    })
    .filter((a) => a.total > 0.0001)
    .sort((a, b) => (a.asset === 'USDT' ? -1 : b.asset === 'USDT' ? 1 : b.total - a.total))
    .slice(0, 12);

  return { usdt: { free, locked, total: free + locked }, otherAssets };
}

export async function fetchFunding(creds: BinanceCreds): Promise<{
  usdt: FundingBalance;
  assets: WalletAsset[];
}> {
  const rows = await signedRequest<
    Array<{ asset?: string; coin?: string; free?: string; freeze?: string; locked?: string; withdrawing?: string }> |
    { data?: Array<{ asset?: string; coin?: string; free?: string; freeze?: string; locked?: string; withdrawing?: string }> }
  >('POST', '/sapi/v1/asset/get-funding-asset', {}, creds);

  const list = Array.isArray(rows) ? rows : Array.isArray(rows?.data) ? rows.data : [];
  const usdtRow = list.find((r) => (r.asset || r.coin) === 'USDT') ?? {};
  const free = Number(usdtRow.free || 0);
  const freeze = Number(usdtRow.freeze || usdtRow.locked || 0);
  const withdrawing = Number(usdtRow.withdrawing || 0);

  const assets: WalletAsset[] = list
    .map((r) => {
      const f = Number(r.free || 0);
      const l = Number(r.freeze || r.locked || 0);
      return {
        asset: String(r.asset || r.coin || ''),
        wallet: 'FUNDING' as const,
        free: f,
        locked: l,
        total: f + l + Number(r.withdrawing || 0),
      };
    })
    .filter((a) => a.asset && a.total > 0.0001)
    .slice(0, 12);

  return {
    usdt: { free, freeze, withdrawing, total: free + freeze + withdrawing },
    assets,
  };
}

export async function universalTransfer(
  creds: BinanceCreds,
  direction: 'MAIN_FUNDING' | 'FUNDING_MAIN',
  amount: number
): Promise<{ tranId: string }> {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new BinanceError('Monto inválido para transferencia');
  }
  const res = await signedRequest<{ tranId?: number | string }>(
    'POST',
    '/sapi/v1/asset/transfer',
    {
      type: direction,
      asset: 'USDT',
      amount: amount.toFixed(4),
    },
    creds
  );
  return { tranId: String(res?.tranId ?? Date.now()) };
}

function normalizeOrder(o: Record<string, unknown>): OrderRecord {
  const amount = Number(o.amount ?? o.cryptoAmount ?? 0);
  const price = Number(o.price ?? o.unitPrice ?? 0);
  const totalPrice = Number(o.totalPrice ?? amount * price) || 0;
  const statusRaw = o.orderStatus ?? o.status ?? '';
  const status = String(statusRaw).toUpperCase();
  const created = Number(o.createTime ?? o.createdAt ?? 0);
  const completed = status === 'COMPLETED' || status === '4' || statusRaw === 4;
  const isActive =
    !completed &&
    (['PENDING', 'TRADING', 'BUYER_PAYED', 'DISTRIBUTING', 'IN_APPEAL', '1', '2', '3'].includes(status) ||
      statusRaw === 1 ||
      statusRaw === 2 ||
      statusRaw === 3);

  return {
    id: String(o.orderNumber ?? o.id ?? o.advOrderNumber ?? ''),
    orderNumber: String(o.orderNumber ?? o.id ?? ''),
    tradeType: (String(o.tradeType || 'SELL').toUpperCase() === 'BUY' ? 'BUY' : 'SELL') as AdSide,
    asset: String(o.asset || 'USDT'),
    fiat: String(o.fiat || o.fiatUnit || 'VES'),
    amount,
    price,
    totalPrice,
    commission: Number(o.commission ?? 0),
    status,
    completed,
    isActive,
    createTime: created,
    confirmTime: Number(o.confirmTime ?? o.updateTime ?? created),
    nickname: String(o.counterPartNickName || o.counterPartNickname || o.nickname || ''),
    payMethod: String(o.payMethodName || o.payType || ''),
  };
}

export async function fetchC2CHistory(
  creds: BinanceCreds,
  tradeType: AdSide,
  startMs: number,
  endMs: number
): Promise<OrderRecord[]> {
  const rows: OrderRecord[] = [];
  for (let page = 1; page <= 3; page++) {
    const res = await signedRequest<
      Array<Record<string, unknown>> | { data?: Array<Record<string, unknown>> }
    >(
      'GET',
      '/sapi/v1/c2c/orderMatch/listUserOrderHistory',
      {
        tradeType,
        startTimestamp: Math.floor(startMs),
        endTimestamp: Math.floor(endMs),
        page,
        rows: 100,
      },
      creds
    );
    const list = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
    rows.push(...list.map(normalizeOrder));
    if (list.length < 100) break;
  }
  return rows;
}

/**
 * Attempts official signed SAPI C2C ads listing.
 * Regular non-merchant accounts receive code -1002 or 401/403;
 * handled cleanly without ever requesting cookies or scraping private endpoints.
 */
export async function fetchOfficialSapiAds(creds: BinanceCreds): Promise<{
  ok: boolean;
  merchantRestricted: boolean;
  ads: OwnAd[];
  error: string | null;
}> {
  try {
    const res = await signedRequest<
      { data?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>
    >(
      'POST',
      '/sapi/v1/c2c/ads/listWithPagination',
      { page: 1, rows: 20 },
      creds
    );
    const list = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
    const ads: OwnAd[] = list
      .map((raw) => {
        const adv = (raw.adv as Record<string, unknown>) || raw;
        const st = Number(adv.advStatus ?? adv.status ?? 3);
        const status: BinanceAdStatus = st === 1 ? 1 : st === 4 ? 4 : 3;
        return {
          advNo: String(adv.advNo || adv.advNumber || ''),
          tradeType: (String(adv.tradeType || 'SELL').toUpperCase() === 'BUY' ? 'BUY' : 'SELL') as AdSide,
          price: Number(adv.price || 0),
          surplus: Number(adv.surplusAmount ?? adv.surplus ?? 0),
          initAmount: Number(adv.initAmount || 0),
          minVes: Number(adv.minSingleTransAmount ?? adv.minAmount ?? 0),
          maxVes: Number(adv.maxSingleTransAmount ?? adv.maxAmount ?? 0),
          status,
          asset: String(adv.asset || 'USDT'),
          fiat: String(adv.fiatUnit || adv.fiat || 'VES'),
          source: 'sapi' as const,
        };
      })
      .filter((a) => a.advNo && a.asset === 'USDT' && a.fiat === 'VES');

    return { ok: true, merchantRestricted: false, ads, error: null };
  } catch (e) {
    const err = e as BinanceError;
    const restricted =
      err.code === -1002 ||
      err.status === 401 ||
      err.status === 403 ||
      err.status === 404 ||
      /merchant|unauthor|not authorized|permission/i.test(err.message);
    return {
      ok: false,
      merchantRestricted: restricted,
      ads: [],
      error: restricted
        ? 'API oficial de anuncios reservada a Comerciantes Verificados. Usando detección por apodo en libro público.'
        : err.message || 'No se pudieron consultar anuncios vía SAPI',
    };
  }
}

export async function updateOfficialSapiAdStatus(
  creds: BinanceCreds,
  advNo: string,
  advStatus: 1 | 3
): Promise<{ ok: boolean; error: string | null }> {
  try {
    await signedRequest(
      'POST',
      '/sapi/v1/c2c/ads/updateStatus',
      { advNos: JSON.stringify([advNo]), advStatus },
      creds
    );
    return { ok: true, error: null };
  } catch (e) {
    const err = e as BinanceError;
    return { ok: false, error: err.message || 'Binance no permitió cambiar el estado por API en cuenta regular' };
  }
}

/**
 * Fetches the public Binance P2P order book for USDT/VES (General or specific payment method).
 * 100% public endpoint (no cookies, no private session).
 */
export async function fetchPublicBook(
  ticketVes: number,
  payType: string | null = 'BancoDeVenezuela',
  rows = 20,
  buyPayType?: string | null
): Promise<{
  asks: BookAd[];
  bids: BookAd[];
  at: number;
}> {
  const effectiveBuyPayType = buyPayType === undefined ? payType : buyPayType;
  const makeBody = (tradeType: 'BUY' | 'SELL', method: string | null) =>
    JSON.stringify({
      asset: 'USDT',
      fiat: 'VES',
      tradeType,
      transAmount: String(Math.max(10000, Math.round(ticketVes || 50000))),
      page: 1,
      rows,
      payTypes: method ? [method] : [],
    });

  const call = async (tradeType: 'BUY' | 'SELL', method: string | null) => {
    const res = await fetch(`${P2P_PUBLIC}/bapi/c2c/v2/friendly/c2c/adv/search`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': UA,
        accept: 'application/json',
      },
      body: makeBody(tradeType, method),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new BinanceError(`Libro P2P HTTP ${res.status}`, null, res.status);
    const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
    return Array.isArray(json?.data) ? json.data : [];
  };

  // In Binance P2P search: tradeType='BUY' returns ads SELLING USDT (asks); tradeType='SELL' returns ads BUYING USDT (bids)
  const [sellSide, buySide] = await Promise.all([
    call('BUY', payType),
    call('SELL', effectiveBuyPayType),
  ]);

  const mapRow = (x: Record<string, unknown>): BookAd => {
    const adv = (x.adv as Record<string, unknown>) || {};
    const advertiser = (x.advertiser as Record<string, unknown>) || {};
    const price = Number(adv.price || 0);
    const minVes = Number(adv.minSingleTransAmount || 0);
    const maxVes = Number(adv.maxSingleTransAmount || 0);
    const surplus = Number(adv.surplusAmount || 0);
    const capacityVes = Math.max(0, Math.min(maxVes || Infinity, surplus > 0 ? surplus * price : maxVes));
    return {
      advNo: String(adv.advNo || ''),
      price,
      minVes,
      maxVes,
      surplus,
      capacityVes: Number.isFinite(capacityVes) ? capacityVes : 0,
      nick: String(advertiser.nickName || ''),
      monthOrderCount: Number(advertiser.monthOrderCount || 0) || undefined,
      monthFinishRate: Number(advertiser.monthFinishRate || 0) || undefined,
      isMerchant: Boolean(advertiser.userType === 'merchant'),
    };
  };

  const asks = sellSide
    .map(mapRow)
    .filter((x) => x.price > 0)
    .sort((a, b) => a.price - b.price);
  const bids = buySide
    .map(mapRow)
    .filter((x) => x.price > 0)
    .sort((a, b) => b.price - a.price);

  return { asks, bids, at: Date.now() };
}

export async function testOfficialCredentials(creds: BinanceCreds) {
  const [restrictions, spot, funding] = await Promise.allSettled([
    fetchApiRestrictions(creds),
    fetchSpot(creds),
    fetchFunding(creds),
  ]);

  let c2c: { ok: boolean; error: string | null; count: number } = { ok: false, error: null, count: 0 };
  try {
    const now = Date.now();
    const rows = await fetchC2CHistory(creds, 'SELL', now - 7 * 24 * 3600 * 1000, now);
    c2c = { ok: true, error: null, count: rows.length };
  } catch (e) {
    c2c = { ok: false, error: (e as Error).message, count: 0 };
  }

  const sapiAds = await fetchOfficialSapiAds(creds);

  return {
    restrictions: restrictions.status === 'fulfilled' ? restrictions.value : null,
    spot:
      spot.status === 'fulfilled'
        ? { ok: true, error: null, free: spot.value.usdt.free, locked: spot.value.usdt.locked }
        : { ok: false, error: (spot.reason as Error)?.message || 'Error Spot' },
    funding:
      funding.status === 'fulfilled'
        ? { ok: true, error: null, free: funding.value.usdt.free, freeze: funding.value.usdt.freeze }
        : { ok: false, error: (funding.reason as Error)?.message || 'Error Funding' },
    c2c,
    sapiAds: {
      ok: sapiAds.ok,
      merchantRestricted: sapiAds.merchantRestricted,
      count: sapiAds.ads.length,
      error: sapiAds.error,
    },
  };
}
