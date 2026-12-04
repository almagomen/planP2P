import crypto from 'node:crypto';

const API = 'https://api.binance.com';
const P2P = 'https://p2p.binance.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

export class BinanceError extends Error {
  constructor(message, code = null, status = null) {
    super(message);
    this.name = 'BinanceError';
    this.code = code;
    this.status = status;
  }
}

let timeOffset = 0;
let timeSyncedAt = 0;

export async function syncTime(force = false) {
  if (!force && Date.now() - timeSyncedAt < 10 * 60 * 1000) return;
  const res = await fetch(API + '/api/v3/time', { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new BinanceError('No pude leer la hora de Binance', null, res.status);
  const json = await res.json();
  timeOffset = Number(json.serverTime) - Date.now();
  timeSyncedAt = Date.now();
}

function signature(query, secret) {
  return crypto.createHmac('sha256', secret).update(query).digest('hex');
}

async function signedRequest(method, path, params, creds, retried = false) {
  if (!creds?.apiKey || !creds?.apiSecret) throw new BinanceError('Faltan claves API');
  await syncTime(false).catch(() => {});
  const all = {
    ...params,
    recvWindow: 30000,
    timestamp: Date.now() + timeOffset,
  };
  const query = new URLSearchParams(all).toString();
  const url = API + path + '?' + query + '&signature=' + signature(query, creds.apiSecret);
  const res = await fetch(url, {
    method,
    headers: { 'X-MBX-APIKEY': creds.apiKey, accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const code = json?.code ?? null;
    if (code === -1021 && !retried) {
      await syncTime(true).catch(() => {});
      return signedRequest(method, path, params, creds, true);
    }
    throw new BinanceError(json?.msg || text || ('HTTP ' + res.status), code, res.status);
  }
  if (json && typeof json === 'object' && json.code != null && json.code !== 200 && json.code !== '000000') {
    throw new BinanceError(json.msg || ('Codigo ' + json.code), json.code, res.status);
  }
  return json;
}

export async function fetchSpot(creds) {
  const acc = await signedRequest('GET', '/api/v3/account', { omitZeroBalances: 'true' }, creds);
  const balances = Array.isArray(acc?.balances) ? acc.balances : [];
  const usdt = balances.find(b => b.asset === 'USDT') || { free: '0', locked: '0' };
  const free = Number(usdt.free || 0);
  const locked = Number(usdt.locked || 0);
  return { free, locked, total: free + locked };
}

export async function fetchFunding(creds) {
  const rows = await signedRequest('POST', '/sapi/v1/asset/get-funding-asset', { asset: 'USDT' }, creds);
  const list = Array.isArray(rows) ? rows : Array.isArray(rows?.data) ? rows.data : [];
  const usdt = list.find(r => (r.asset || r.coin) === 'USDT') || {};
  const free = Number(usdt.free || 0);
  const freeze = Number(usdt.freeze || usdt.locked || 0);
  const withdrawing = Number(usdt.withdrawing || 0);
  return { free, freeze, withdrawing, total: free + freeze + withdrawing };
}

function normalizeOrder(o) {
  const amount = Number(o.amount ?? o.cryptoAmount ?? 0);
  const price = Number(o.price ?? o.unitPrice ?? 0);
  const totalPrice = Number(o.totalPrice ?? (amount * price) ?? 0);
  const statusRaw = o.orderStatus ?? o.status ?? '';
  const status = String(statusRaw).toUpperCase();
  const created = Number(o.createTime ?? o.createdAt ?? 0);
  return {
    id: String(o.orderNumber ?? o.id ?? o.advOrderNumber ?? ''),
    orderNumber: String(o.orderNumber ?? o.id ?? ''),
    tradeType: String(o.tradeType || '').toUpperCase(),
    asset: o.asset || 'USDT',
    fiat: o.fiat || o.fiatUnit || 'VES',
    amount,
    price,
    totalPrice,
    commission: Number(o.commission ?? 0),
    status,
    completed: status === 'COMPLETED' || status === '4' || statusRaw === 4,
    createTime: created,
    confirmTime: Number(o.confirmTime ?? o.updateTime ?? created),
    nickname: o.counterPartNickName || o.counterPartNickname || o.nickname || '',
    payMethod: o.payMethodName || o.payType || '',
  };
}

export async function fetchC2CHistory(creds, tradeType, startMs, endMs) {
  const rows = [];
  for (let page = 1; page <= 5; page++) {
    const res = await signedRequest('GET', '/sapi/v1/c2c/orderMatch/listUserOrderHistory', {
      tradeType,
      startTimestamp: Math.floor(startMs),
      endTimestamp: Math.floor(endMs),
      page,
      rows: 100,
    }, creds);
    const list = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
    rows.push(...list.map(normalizeOrder));
    if (list.length < 100) break;
  }
  return rows;
}

export async function fetchBook(ticketVes) {
  const body = tradeType => JSON.stringify({
    asset: 'USDT',
    fiat: 'VES',
    tradeType,
    transAmount: String(Math.max(10000, Math.round(ticketVes))),
    page: 1,
    rows: 20,
    payTypes: ['BancoDeVenezuela'],
  });
  const call = async tradeType => {
    const res = await fetch(P2P + '/bapi/c2c/v2/friendly/c2c/adv/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': UA, accept: 'application/json' },
      body: body(tradeType),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new BinanceError('Libro P2P HTTP ' + res.status, null, res.status);
    const json = await res.json();
    return Array.isArray(json?.data) ? json.data : [];
  };
  const [sellSide, buySide] = await Promise.all([call('BUY'), call('SELL')]);
  const map = x => {
    const price = Number(x?.adv?.price || 0);
    const minVes = Number(x?.adv?.minSingleTransAmount || 0);
    const maxVes = Number(x?.adv?.maxSingleTransAmount || 0);
    const surplus = Number(x?.adv?.surplusAmount || 0);
    const capacityVes = Math.max(0, Math.min(maxVes, surplus > 0 ? surplus * price : maxVes));
    return {
      price,
      minVes,
      maxVes,
      surplus,
      capacityVes,
      nick: x?.advertiser?.nickName || '',
      advNo: x?.adv?.advNo || '',
    };
  };
  const asks = sellSide.map(map).filter(x => x.price > 0).sort((a, b) => a.price - b.price);
  const bids = buySide.map(map).filter(x => x.price > 0).sort((a, b) => b.price - a.price);
  return { asks, bids, at: Date.now() };
}

function parseAds(json) {
  if (!json) return null;
  if (Array.isArray(json)) return json;
  const d = json.data;
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.ads)) return d.ads;
  if (Array.isArray(d?.list)) return d.list;
  if (Array.isArray(json.ads)) return json.ads;
  return null;
}

function normalizeAd(a) {
  const adv = a.adv || a;
  return {
    advNo: String(adv.advNo || adv.advNumber || ''),
    tradeType: String(adv.tradeType || a.tradeType || '').toUpperCase(),
    price: Number(adv.price || 0),
    surplus: Number(adv.surplusAmount ?? adv.surplus ?? 0),
    initAmount: Number(adv.initAmount || 0),
    minVes: Number(adv.minSingleTransAmount ?? adv.minAmount ?? 0),
    maxVes: Number(adv.maxSingleTransAmount ?? adv.maxAmount ?? 0),
    status: Number(adv.advStatus ?? adv.status ?? 0),
    asset: adv.asset || 'USDT',
    fiat: adv.fiatUnit || adv.fiat || 'VES',
  };
}

export async function fetchMyAds(cookie) {
  if (!cookie) {
    return { ok: false, ads: [], error: 'Sin cookie de p2p.binance.com' };
  }
  const headers = {
    'content-type': 'application/json',
    cookie,
    clienttype: 'web',
    lang: 'es',
    'user-agent': UA,
    accept: 'application/json',
  };
  const attempts = [
    { method: 'POST', path: '/bapi/c2c/v2/private/c2c/adv/list', body: { page: 1, rows: 20 } },
    { method: 'POST', path: '/bapi/c2c/v2/private/c2c/adv/list', body: { page: 1, rows: 20, tradeType: 'SELL' } },
    { method: 'POST', path: '/bapi/c2c/v2/private/c2c/adv/list', body: { page: 1, rows: 20, tradeType: 'BUY' } },
    { method: 'POST', path: '/bapi/c2c/v2/private/c2c/adv/query', body: { page: 1, rows: 20 } },
    { method: 'GET', path: '/bapi/c2c/v2/private/c2c/adv/list?page=1&rows=20', body: null },
  ];
  let lastError = '';
  for (const attempt of attempts) {
    try {
      const res = await fetch(P2P + attempt.path, {
        method: attempt.method,
        headers,
        body: attempt.body ? JSON.stringify(attempt.body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        lastError = 'HTTP ' + res.status;
        continue;
      }
      if (json && json.success === false) {
        lastError = json.message || json.msg || 'La cookie no sirve';
        continue;
      }
      const list = parseAds(json);
      if (!list) {
        lastError = 'Respuesta sin anuncios';
        continue;
      }
      const ads = list.map(normalizeAd).filter(a => a.advNo);
      if (!ads.length && list.length) {
        lastError = 'Formato de anuncios no reconocido';
        continue;
      }
      const merged = new Map();
      for (const ad of ads) merged.set(ad.advNo, ad);
      return { ok: true, ads: [...merged.values()], error: null };
    } catch (e) {
      lastError = e.message;
    }
  }
  return { ok: false, ads: [], error: lastError || 'No pude leer los anuncios' };
}

export async function testCredentials(creds, cookie) {
  const out = {
    spot: { ok: false, error: null },
    funding: { ok: false, error: null },
    c2c: { ok: false, error: null },
    ads: { ok: false, error: cookie ? null : 'Sin cookie de p2p.binance.com', count: 0 },
  };
  const [spot, funding] = await Promise.allSettled([fetchSpot(creds), fetchFunding(creds)]);
  if (spot.status === 'fulfilled') {
    out.spot = { ok: true, error: null, free: spot.value.free, locked: spot.value.locked };
  } else {
    out.spot = { ok: false, error: spot.reason?.message || 'Error' };
  }
  if (funding.status === 'fulfilled') {
    out.funding = { ok: true, error: null, free: funding.value.free, freeze: funding.value.freeze };
  } else {
    out.funding = { ok: false, error: funding.reason?.message || 'Error' };
  }
  try {
    const now = Date.now();
    const rows = await fetchC2CHistory(creds, 'SELL', now - 7 * 24 * 3600 * 1000, now);
    out.c2c = { ok: true, error: null, count: rows.length };
  } catch (e) {
    out.c2c = { ok: false, error: e.message };
  }
  if (cookie) {
    const ads = await fetchMyAds(cookie);
    out.ads = { ok: ads.ok, error: ads.error, count: ads.ads.length };
  }
  return out;
}
