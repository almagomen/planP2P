const $ = id => document.getElementById(id);

let state = null;
let inputTimer = null;
let lastStepsKey = '';
let busy = false;

const PHASE_LABEL = {
  CONECTAR: 'CONECTAR BINANCE',
  SIN_MERCADO: 'SIN MERCADO',
  SIN_DATOS: 'SIN DATOS',
  VERIFICAR: 'VERIFICAR',
  CORREGIR: 'CORREGIR ANUNCIOS',
  FALTAN_FONDOS: 'FALTAN FONDOS',
  ARMAR_COLCHON: 'ARMAR COLCHÓN',
  MOVER_SPOT: 'MOVER SPOT',
  ARMAR_USDT: 'ARMAR USDT',
  SIN_MARGEN: 'SIN MARGEN',
  CICLO: 'CICLO ACTIVO',
};

const CHIP_LABEL = {
  libro: 'LIBRO',
  spot: 'SPOT',
  funding: 'FUNDING',
  ordenes: 'C2C',
  anuncios: 'ANUNCIOS',
  venta: 'VENTA',
  compra: 'COMPRA',
  colchon: 'COLCHÓN',
  usdt: 'USDT',
  liquidez: 'TICKET',
  margen: 'MARGEN',
  limites: 'LÍMITES',
};

const FIELDS = [
  { key: 'ticketVes', input: 'inTicket', lock: 'lkTicket', why: 'whyTicket' },
  { key: 'bufferMin', input: 'inBuffer', lock: 'lkBuffer', why: 'whyBuffer' },
  { key: 'spreadTarget', input: 'inSpread', lock: 'lkSpread', why: 'whySpread' },
  { key: 'feePct', input: 'inFee', lock: 'lkFee', why: 'whyFee' },
  { key: 'adMinVes', input: 'inAdMin', lock: 'lkAdMin', why: 'whyAdMin' },
  { key: 'adMaxVes', input: 'inAdMax', lock: 'lkAdMax', why: 'whyAdMax' },
];

const fmt = (n, d = 2) => n == null || !Number.isFinite(Number(n))
  ? '-'
  : Number(n).toLocaleString('es-VE', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtVes = n => n == null || !Number.isFinite(Number(n)) ? '-' : Math.round(Number(n)).toLocaleString('es-VE');
const fmtPct = n => n == null || !Number.isFinite(Number(n)) ? '-' : Number(n).toFixed(2) + '%';
const fmtPrice = n => n == null || !Number.isFinite(Number(n)) ? '-' : Number(n).toFixed(2);
const fmtUsdt = n => fmt(n, 2) + ' USDT';
const time = t => t ? new Date(t).toLocaleTimeString('es-VE') : '-';
const dur = ms => {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function setText(id, text) {
  const el = $(id);
  if (el && el.textContent !== String(text)) el.textContent = String(text);
}

function flash(msg, kind = 'bad') {
  let el = $('flash');
  if (!el) {
    el = document.createElement('div');
    el.id = 'flash';
    document.querySelector('main').prepend(el);
  }
  el.className = 'flash ' + kind;
  el.textContent = msg;
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.remove(), 8000);
}

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || ('HTTP ' + res.status));
    err.payload = json;
    throw err;
  }
  return json;
}

function applyState(next) {
  if (!next || !next.phase) return;
  state = next;
  render();
}

const es = new EventSource('/events');
es.onmessage = e => {
  try {
    applyState(JSON.parse(e.data));
  } catch {}
};
es.onerror = () => {
  $('dotBook').className = 'dot bad';
  setText('txtBook', 'sin conexión');
};

function render() {
  if (!state) return;
  renderHeader();
  renderHero();
  renderChips();
  renderSteps();
  renderCards();
  renderInputs();
  renderBalances();
  renderProposal();
  renderChecks();
  renderAds();
  renderBook();
  renderChart();
  renderSession();
  renderOrders();
  renderFlows();
  renderEvents();
  renderCredentials();
  renderButtons();
}

function renderHeader() {
  const p = state.prices || {};
  const bookOk = p.bookOk && !state.market.stale;
  $('dotBook').className = 'dot ' + (bookOk ? 'ok' : 'bad');
  setText('txtBook', bookOk ? 'libro ok' : 'libro: ' + (state.market.error || 'sin datos'));

  const apiOk = !!state.account.funding && !state.account.fundingError;
  const apiWarn = !state.credentials.hasKey;
  $('dotApi').className = 'dot ' + (apiOk ? 'ok' : apiWarn ? 'warn' : 'bad');
  setText('txtApi', apiOk ? 'API ok' : apiWarn ? 'sin claves' : 'API: error');

  const adsOk = !!state.ads.readable;
  const ackOk = (state.checks || []).find(c => c.id === 'anuncios')?.ok;
  $('dotAds').className = 'dot ' + (adsOk ? 'ok' : ackOk ? 'warn' : 'bad');
  setText('txtAds', adsOk ? 'anuncios ok' : ackOk ? 'anuncios: manual' : 'anuncios: no leídos');

  $('demoBadge').classList.toggle('hidden', !state.demo);
  setText('tickNo', 'tick ' + (state.tickNo || 0));
  setText('lastTick', 'actualizado ' + time(state.now) + ' · tick ' + (state.tickNo || 0));
}

function renderHero() {
  const phase = $('phase');
  phase.textContent = PHASE_LABEL[state.phase] || state.phase;
  phase.className = 'phase ' + state.phase;
  setText('headline', state.headline || '');
}

function renderChips() {
  const checks = state.checks || [];
  $('chips').innerHTML = checks.map(c => {
    const soft = c.id === 'spot' || c.id === 'ordenes';
    const cls = c.ok ? 'ok' : soft ? 'warn' : 'bad';
    return `<span class="chip ${cls}" title="${esc(c.detail)}"><i></i>${esc(CHIP_LABEL[c.id] || c.label)}</span>`;
  }).join('');
}

function renderSteps() {
  const steps = state.steps || [];
  const key = steps.map(s => s.severity + s.title + s.detail).join('|');
  if (key === lastStepsKey) return;
  lastStepsKey = key;
  $('steps').innerHTML = steps.length
    ? steps.map(s => `<li class="${esc(s.severity)}">
        <span class="num">${s.n}</span>
        <div>
          <div class="title">${esc(s.title)}</div>
          <div class="detail">${esc(s.detail)}</div>
        </div>
      </li>`).join('')
    : '<li class="ok"><span class="num">OK</span><div><div class="title">Sin acciones pendientes</div><div class="detail">El plan está al día.</div></div></li>';
}

function renderCards() {
  const p = state.proposal || {};
  const a = state.auto || {};
  setText('cardTicket', fmtVes(p.ticket) + ' VES');
  setText('cardTicketWhy', a.ticketVes?.reason || '');
  setText('cardBuffer', fmtVes(p.bufferMin) + ' VES');
  setText('cardBufferWhy', a.bufferMin?.reason || '');
  setText('cardLimits', fmtVes(p.adMin) + ' – ' + fmtVes(p.adMax));
  setText('cardLimitsWhy', 'mín / máx en VES');
  setText('cardNet', fmtVes(p.netPerTurnVes) + ' VES');
  $('cardNet').className = 'big ' + (p.netPerTurnVes > 0 ? 'ok' : 'bad');
  setText('cardNetWhy', p.netPerUsdt == null ? '' : fmt(p.netPerUsdt, 2) + ' VES/USDT · objetivo ' + fmt(state.prices.spreadTarget, 2));
}

function renderInputs() {
  for (const f of FIELDS) {
    const el = $(f.input);
    const locked = !!state.locks[f.key];
    el.disabled = !locked;
    const field = el.closest('.field');
    if (field) field.classList.toggle('locked', locked);
    const lk = $(f.lock);
    if (lk) {
      lk.setAttribute('aria-pressed', String(locked));
      lk.title = locked ? 'Fijo: tocá para que vuelva a calcular solo' : 'Automático: tocá para fijarlo';
    }
    if (document.activeElement !== el) {
      const v = state.inputs[f.key];
      const str = f.key === 'spreadTarget' || f.key === 'feePct'
        ? String(Math.round(Number(v) * 100) / 100)
        : String(Math.round(Number(v)));
      if (el.value !== str) el.value = str;
    }
    setText(f.why, state.auto?.[f.key]?.reason || '');
  }

  const ves = $('inVes');
  if (document.activeElement !== ves) {
    const v = String(Math.round(Number(state.inputs.ves || 0)));
    if (ves.value !== v) ves.value = v;
  }
  setText('vesNote', `Registro: ${fmtVes(state.inputs.ves)} VES. Se ajusta con las órdenes; esperá a que la orden figure en el historial antes de reconciliar. Si el banco dice otra cosa, la diferencia queda como entrada/salida.`);
}

function renderBalances() {
  const b = state.balances || {};
  setText('spotOut', fmtUsdt(b.spot));
  setText('fundFreeOut', fmtUsdt(b.fundingFree));
  setText('fundFreezeOut', fmtUsdt(b.fundingFreeze));
  setText('totalUsdtOut', fmtUsdt(b.totalUsdt));
  setText('equityOut', fmt(b.equity) + ' USDT');
  setText('vesOut', fmtVes(b.ves) + ' VES');
  setText('midOut', b.equity > 0 && state.prices.ask ? fmt((state.prices.ask + state.prices.bid) / 2, 2) + ' VES' : '-');
  setText('depthOut', fmtVes(b.depthCapVes) + ' VES');
  const turns = b.usdtPerSell > 0 ? (b.fundingAvail ?? b.fundingFree) / b.usdtPerSell : 0;
  setText('turnsOut', turns > 0 ? fmt(turns, 1) + ' ventas' : '-');

  const setState = (id, ok, text) => {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.className = 'state ' + (ok ? 'ok' : 'bad');
  };
  setState('spotState', !!state.account.spot && !state.account.spotError,
    state.account.spot ? 'OK' : (state.account.spotError || 'sin datos'));
  setState('fundState', !!state.account.funding && !state.account.fundingError,
    state.account.funding ? 'OK' : (state.account.fundingError || 'sin datos'));
  setState('ordersState', !state.account.ordersError,
    state.account.ordersError || 'OK');
}

function renderProposal() {
  const p = state.proposal || {};
  const f = state.fees || {};
  setText('propSell', fmtPrice(p.sellPrice));
  setText('propSellQty', p.sellPrice ? `${fmtUsdt(p.sellAdUsdt)} · ${fmtVes(p.ticket)} VES` : '-');
  setText('propSellLimits', `Mín ${fmtVes(p.adMin)} / Máx ${fmtVes(p.adMax)} VES`);
  setText('propBuy', fmtPrice(p.buyPrice));
  setText('propBuyQty', p.buyPrice ? `${fmtUsdt(p.buyAdUsdt)} · ${fmtVes(p.ticket)} VES` : '-');
  setText('propBuyLimits', `Mín ${fmtVes(p.adMin)} / Máx ${fmtVes(p.adMax)} VES`);
  setText('propNet', fmtVes(p.netPerTurnVes) + ' VES');
  $('propNet').style.color = p.netPerTurnVes > 0 ? 'var(--ok)' : 'var(--bad)';
  setText('propNetUsdt', `${fmt(p.netPerUsdt, 2)} VES/USDT · ${fmtUsdt(p.netPerTurnUsdt)}`);
  setText('propTicket', `Ticket ${fmtVes(p.ticket)} VES`);
  setText('propTen', fmtVes((p.netPerTurnVes || 0) * 10) + ' VES');
  setText('propTenUsdt', `${fmtUsdt((p.netPerTurnUsdt || 0) * 10)}`);
  setText('feeGross', fmt(f.grossPerTurnVes) + ' VES');
  setText('feeBinance', (f.feePerTurnVes > 0 ? '-' : '') + fmt(f.feePerTurnVes) + ' VES');
  setText('feePctOut', fmtPct(f.feePct));
  setText('feeNet', fmt(f.netPerTurnVes) + ' VES');
  $('feeNet').className = f.netPerTurnVes > 0 ? 'net' : '';

  const mode = state.proposal?.mode;
  setText('proposalMode', mode === 'locked'
    ? 'Ticket fijo'
    : mode === 'needVes'
      ? 'Falta VES para el ciclo'
      : mode === 'needUsdt'
        ? 'Falta USDT para el ciclo'
        : mode === 'cycle'
          ? 'Ciclo completo'
          : 'Sin fondos');
}

function renderChecks() {
  const checks = state.checks || [];
  $('checksBody').innerHTML = checks.map(c => {
    const soft = c.id === 'spot' || c.id === 'ordenes';
    const cls = c.ok ? 'ok' : soft ? 'warn' : 'bad';
    const label = c.ok ? 'OK' : soft ? 'AVISO' : 'NO';
    return `<tr>
      <td><span class="tag ${cls}">${label}</span> ${esc(c.label)}</td>
      <td class="${cls}">${c.ok ? 'confirmado' : soft ? 'revisar' : 'pendiente'}</td>
      <td>${esc(c.detail)}</td>
      <td>${time(c.at)}</td>
    </tr>`;
  }).join('');
}

function renderAds() {
  const ads = state.ads || {};
  const p = state.proposal || {};
  const ackOk = (state.checks || []).find(c => c.id === 'anuncios')?.ok;
  setText('adsHint', ads.readable
    ? 'Leídos de Binance'
    : ackOk
      ? 'Verificación manual vigente'
      : (ads.error || 'No puedo leerlos'));

  if (!ads.readable) {
    $('adsBody').innerHTML = `<tr>
      <td colspan="6" class="empty">
        No puedo leer tus anuncios. ${esc(ads.error || '')}
        ${ackOk ? ' Usá la confirmación manual; se invalida si el plan cambia.' : ' Pegá la cookie en Configuración o confirmá manualmente.'}
      </td>
    </tr>`;
    return;
  }

  const rows = [];
  const sides = [
    { side: 'SELL', ad: ads.sellAd, expected: p.sellPrice, text: 'VENTA' },
    { side: 'BUY', ad: ads.buyAd, expected: p.buyPrice, text: 'COMPRA' },
  ];
  for (const x of sides) {
    if (!x.ad) {
      rows.push(`<tr>
        <td><span class="tag ${x.side}">${x.text}</span></td>
        <td class="empty">sin anuncio</td>
        <td>${fmtPrice(x.expected)}</td>
        <td><span class="tag warn">PUBLICAR</span></td>
        <td>-</td>
        <td>-</td>
      </tr>`);
      continue;
    }
    const ad = x.ad;
    const diff = x.expected == null ? null : x.expected - ad.price;
    let tag = '<span class="tag ok">OK</span>';
    if (diff != null && Math.abs(diff) >= 0.05) {
      tag = `<span class="tag ${Math.abs(diff) > 1.5 ? 'bad' : 'warn'}">${diff > 0 ? 'SUBIR' : 'BAJAR'} a ${fmtPrice(x.expected)}</span>`;
    }
    rows.push(`<tr>
      <td><span class="tag ${x.side}">${x.text}</span></td>
      <td>${fmtPrice(ad.price)}</td>
      <td>${fmtPrice(x.expected)}</td>
      <td>${tag}</td>
      <td>${fmtUsdt(ad.surplus)}</td>
      <td>${fmtVes(ad.minVes)} / ${fmtVes(ad.maxVes)}</td>
    </tr>`);
  }
  $('adsBody').innerHTML = rows.join('');
}

function renderBook() {
  const asks = state.market.asks || [];
  const bids = state.market.bids || [];
  const row = (a, cls) => `<tr>
    <td class="${cls}">${fmtPrice(a.price)}</td>
    <td>${fmtVes(a.minVes)}</td>
    <td>${fmtVes(a.maxVes)}</td>
    <td>${fmtVes(a.capacityVes)} VES</td>
  </tr>`;
  $('asksBody').innerHTML = asks.length
    ? asks.slice(0, 5).map(a => row(a, 'sell')).join('')
    : '<tr><td colspan="4" class="empty">-</td></tr>';
  $('bidsBody').innerHTML = bids.length
    ? bids.slice(0, 5).map(a => row(a, 'buy')).join('')
    : '<tr><td colspan="4" class="empty">-</td></tr>';

  const o = (state.opportunities || [])[0];
  setText('bestRow', o
    ? `Venta ${fmtPrice(o.ask)} · Compra ${fmtPrice(o.bid)} · Spread ${fmt(o.spread, 2)} VES · Capacidad ${fmtVes(o.capacityVes)} VES`
    : '-');
  setText('bookTime', state.market.at ? 'leído ' + time(state.market.at) : '-');
}

function renderChart() {
  const svg = $('chart');
  const hist = (state.history || []).filter(h => Number.isFinite(h.net) && Number.isFinite(h.target));
  if (hist.length < 2) {
    svg.innerHTML = '<text x="450" y="110" fill="#4f606f" text-anchor="middle" font-size="12">esperando lecturas...</text>';
    return;
  }
  const W = 900, H = 220, P = 10;
  const vals = hist.flatMap(h => [h.net, h.target]);
  let min = Math.min(...vals), max = Math.max(...vals);
  const pad = Math.max(0.25, (max - min) * 0.18);
  min -= pad;
  max += pad;
  if (min > 0) min = 0;
  const x = i => P + (i / (hist.length - 1)) * (W - 2 * P);
  const y = v => H - P - ((v - min) / (max - min || 1)) * (H - 2 * P);
  const line = (key, color, width, dash) => {
    const pts = hist.map((h, i) => `${x(i).toFixed(1)},${y(h[key]).toFixed(1)}`).join(' ');
    return `<polyline fill="none" stroke="${color}" stroke-width="${width}" ${dash ? `stroke-dasharray="${dash}"` : ''} points="${pts}"/>`;
  };
  svg.innerHTML = line('target', '#f5a524', 1.3, '6 5') + line('net', '#2ecc71', 1.8);
}

function renderSession() {
  const s = state.session;
  const body = $('sessionBody');
  const start = $('btnStart');
  const stop = $('btnStop');
  if (!s || !s.startedAt) {
    start.style.display = '';
    start.textContent = 'Iniciar jornada';
    stop.style.display = 'none';
    body.innerHTML = '<p class="muted">Todavía no empezaste. Reconciliá el saldo VES y tocá "Iniciar jornada". El registro de entradas y salidas se lleva solo.</p>';
    return;
  }
  start.style.display = s.active ? 'none' : '';
  start.textContent = s.active ? 'Iniciar jornada' : 'Nueva jornada';
  stop.style.display = s.active ? '' : 'none';

  const pnlClass = s.pnlUsdt == null ? '' : s.pnlUsdt >= 0 ? 'ok' : 'bad';
  const status = s.active ? 'Activa' : 'Cerrada' + (s.closeReason ? ' · ' + s.closeReason : '');
  const sign = v => v == null ? '-' : (v >= 0 ? '+' : '') + fmt(v);
  const signVes = v => v == null ? '-' : (v >= 0 ? '+' : '') + fmtVes(v);

  body.innerHTML = `
    <div class="session-grid">
      <div class="session-stat"><span>Estado</span><b>${esc(status)}</b></div>
      <div class="session-stat"><span>Inicio</span><b>${time(s.startedAt)}</b></div>
      <div class="session-stat"><span>Duración</span><b>${dur(s.durationMs)}</b></div>
      <div class="session-stat"><span>Equity inicio</span><b>${fmt(s.start?.equity)} USDT</b></div>
      <div class="session-stat"><span>Equity ahora</span><b>${fmt(s.now?.equity)} USDT</b></div>
      <div class="session-stat"><span>P&amp;L</span><b class="${pnlClass}">${sign(s.pnlUsdt)} USDT</b></div>
      <div class="session-stat"><span>P&amp;L VES</span><b class="${pnlClass}">${signVes(s.pnlVes)}</b></div>
      <div class="session-stat"><span>P&amp;L %</span><b class="${pnlClass}">${s.pnlPct == null ? '-' : sign(s.pnlPct) + '%'}</b></div>
      <div class="session-stat"><span>Órdenes</span><b>${s.orders}</b></div>
      <div class="session-stat"><span>Volumen</span><b>${fmtUsdt(s.volumeUsdt)}</b></div>
      <div class="session-stat"><span>Comisión</span><b>${fmtUsdt(s.commission)}</b></div>
      <div class="session-stat"><span>Spread realizado</span><b>${fmt(s.realizedSpread)} VES</b></div>
      <div class="session-stat"><span>Vueltas</span><b>${fmtUsdt(s.turns)}</b></div>
      <div class="session-stat"><span>Flujos externos</span><b>${s.externalFlows == null ? '-' : (s.externalFlows >= 0 ? '+' : '') + fmt(s.externalFlows)} USDT</b></div>
    </div>
    <div class="session-note">
      Ventas: ${s.sellCount} · ${fmtUsdt(s.sellUsdt)} a ${fmt(s.avgSell, 2)} · Compras: ${s.buyCount} · ${fmtUsdt(s.buyUsdt)} a ${fmt(s.avgBuy, 2)}.
      ${s.externalFlows ? ' Los flujos externos no cuentan como ganancia: el P&L ya está limpio de entradas y salidas.' : ''}
    </div>`;
}

function renderOrders() {
  const rows = (state.orders || []).slice(0, 12);
  $('ordersBody').innerHTML = rows.length ? rows.map(o => {
    const t = time(o.confirmTime || o.createTime);
    const side = o.tradeType === 'BUY'
      ? '<span class="tag BUY">COMPRA</span>'
      : '<span class="tag SELL">VENTA</span>';
    const st = o.completed ? '<span class="state ok">OK</span>' : `<span class="state warn">${esc(o.status || '...')}</span>`;
    return `<tr>
      <td>${t}</td>
      <td>${side}</td>
      <td>${fmt(o.amount)}</td>
      <td>${fmtPrice(o.price)}</td>
      <td>${fmt(o.commission, 4)}</td>
      <td>${st}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="6" class="empty">Sin órdenes.</td></tr>';
}

function renderFlows() {
  const rows = (state.flows || []).slice(0, 12);
  $('flowsBody').innerHTML = rows.length ? rows.map(f => {
    const cls = f.kind === 'entrada' ? 'ok' : f.kind === 'salida' ? 'bad' : 'warn';
    const amount = (f.amount >= 0 ? '+' : '') + (f.asset === 'VES' ? fmtVes(f.amount) + ' VES' : fmt(f.amount) + ' USDT');
    return `<tr>
      <td>${time(f.t)}</td>
      <td><span class="tag ${cls}">${esc(f.kind)}</span></td>
      <td>${amount}</td>
      <td>${esc(f.note || '')}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="4" class="empty">Sin movimientos.</td></tr>';
}

function renderEvents() {
  const events = state.events || [];
  $('log').innerHTML = events.map(e => `<li>
    <span class="t">${time(e.t)}</span>
    <span class="${esc(e.kind)}">${esc(e.text)}</span>
  </li>`).join('');
}

function renderCredentials() {
  const c = state.credentials || {};
  const el = $('credStatus');
  if (state.demo) {
    el.textContent = 'modo demo';
    el.className = 'state warn';
  } else if (c.hasKey && c.hasSecret) {
    el.textContent = 'claves guardadas' + (c.hasCookie ? ' · cookie' : ' · sin cookie');
    el.className = 'state ' + (c.hasCookie ? 'ok' : 'warn');
  } else {
    el.textContent = 'sin configurar';
    el.className = 'state bad';
  }
  const keyInput = $('apiKey');
  const secretInput = $('apiSecret');
  const cookieInput = $('p2pCookie');
  keyInput.placeholder = c.hasKey ? 'guardada (vacío = mantener)' : 'pega la API key';
  secretInput.placeholder = c.hasSecret ? 'guardado (vacío = mantener)' : 'pega el API secret';
  cookieInput.placeholder = c.hasCookie ? 'guardada (vacío = mantener)' : 'cookie de p2p.binance.com (opcional)';
}

function renderButtons() {
  $('btnAck').classList.toggle('hidden', !!state.ads.readable);
  $('btnDemoApply').classList.toggle('hidden', !state.demo);
  $('btnVerify').disabled = busy;
}

for (const f of FIELDS) {
  const el = $(f.input);
  if (!el) continue;
  el.addEventListener('input', () => {
    if (!state || !state.locks[f.key]) return;
    clearTimeout(inputTimer);
    inputTimer = setTimeout(async () => {
      const v = Number(el.value);
      if (!Number.isFinite(v) || v < 0) return;
      try {
        applyState(await post('/api/inputs', { values: { [f.key]: v }, locks: { [f.key]: true } }));
      } catch (e) {
        flash(e.message);
      }
    }, 400);
  });
}

document.querySelectorAll('.lock').forEach(btn => {
  btn.addEventListener('click', async () => {
    if (!state) return;
    const key = btn.dataset.lock;
    const locked = !state.locks[key];
    const body = { locks: { [key]: locked } };
    if (locked) {
      const f = FIELDS.find(x => x.key === key);
      const v = Number($(f.input).value);
      if (Number.isFinite(v)) body.values = { [key]: v };
    }
    try {
      applyState(await post('/api/inputs', body));
    } catch (e) {
      flash(e.message);
    }
  });
});

$('btnVes').addEventListener('click', async () => {
  const v = Number($('inVes').value);
  if (!Number.isFinite(v) || v < 0) {
    flash('Poné un saldo VES válido');
    return;
  }
  try {
    applyState(await post('/api/ves', { value: v }));
    flash('Saldo VES reconciliado. La diferencia quedó en el registro.', 'ok');
  } catch (e) {
    flash(e.message);
  }
});

$('btnStart').addEventListener('click', async () => {
  busy = true;
  renderButtons();
  try {
    applyState(await post('/api/session/start'));
    flash('Jornada iniciada', 'ok');
  } catch (e) {
    flash(e.message);
  } finally {
    busy = false;
    renderButtons();
  }
});

$('btnStop').addEventListener('click', async () => {
  try {
    applyState(await post('/api/session/stop'));
    flash('Jornada cerrada', 'ok');
  } catch (e) {
    flash(e.message);
  }
});

$('btnVerify').addEventListener('click', async () => {
  busy = true;
  renderButtons();
  try {
    applyState(await post('/api/tick'));
    flash('Verificado contra Binance', 'ok');
  } catch (e) {
    flash(e.message);
  } finally {
    busy = false;
    renderButtons();
  }
});

$('btnConfig').addEventListener('click', () => {
  const panel = $('credsPanel');
  panel.open = true;
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('btnAck').addEventListener('click', async () => {
  try {
    applyState(await post('/api/verify-ack'));
    flash('Confirmación manual registrada', 'ok');
  } catch (e) {
    flash(e.message);
  }
});

$('btnDemoApply').addEventListener('click', async () => {
  try {
    const out = await post('/api/demo/apply');
    applyState(out);
    flash('Anuncios demo actualizados al plan', 'ok');
  } catch (e) {
    flash(e.message);
  }
});

$('btnReset').addEventListener('click', async () => {
  try {
    applyState(await post('/api/reset'));
    flash('Variables restauradas; el saldo VES se mantiene', 'ok');
  } catch (e) {
    flash(e.message);
  }
});

function credBody(extra = {}) {
  const body = { ...extra };
  const key = $('apiKey').value.trim();
  const secret = $('apiSecret').value.trim();
  const cookie = $('p2pCookie').value.trim();
  if (key) body.apiKey = key;
  if (secret) body.apiSecret = secret;
  if (cookie) body.p2pCookie = cookie;
  return body;
}

function showTest(test) {
  const out = $('credOut');
  out.classList.remove('hidden');
  if (!test) {
    out.textContent = 'Sin resultado.';
    return;
  }
  if (test.demo) {
    out.textContent = 'Modo demo: saldos y anuncios simulados.';
    return;
  }
  const line = (name, r, extra = '') => {
    if (!r) return `${name}: sin datos`;
    return r.ok ? `${name}: OK${extra ? ' · ' + extra : ''}` : `${name}: ${r.error || 'error'}`;
  };
  out.textContent = [
    line('Spot', test.spot, test.spot?.ok ? `${fmt(test.spot.free)} USDT libre` : ''),
    line('Funding', test.funding, test.funding?.ok ? `${fmt(test.funding.free)} libre / ${fmt(test.funding.freeze)} congelado` : ''),
    line('Historial C2C', test.c2c, test.c2c?.ok ? `${test.c2c.count} órdenes` : ''),
    line('Anuncios', test.ads, test.ads?.ok ? `${test.ads.count} leídos` : ''),
  ].join('\n');
}

$('btnSaveCreds').addEventListener('click', async () => {
  const btn = $('btnSaveCreds');
  btn.disabled = true;
  try {
    const out = await post('/api/credentials', credBody());
    showTest(out.test);
    if (out.test) {
      const okAll = ['spot', 'funding', 'c2c'].every(k => out.test[k]?.ok);
      flash(okAll ? 'Claves guardadas y verificadas' : 'Claves guardadas; revisá los errores', okAll ? 'ok' : 'bad');
    } else {
      flash('Sin cambios', 'warn');
    }
    $('apiKey').value = '';
    $('apiSecret').value = '';
    $('p2pCookie').value = '';
  } catch (e) {
    flash(e.message);
  } finally {
    btn.disabled = false;
  }
});

$('btnTestCreds').addEventListener('click', async () => {
  const btn = $('btnTestCreds');
  btn.disabled = true;
  try {
    const test = await post('/api/credentials/test');
    showTest(test);
    const okAll = ['spot', 'funding', 'c2c'].every(k => test[k]?.ok);
    flash(okAll ? 'Todo responde' : 'Hay errores de conexión', okAll ? 'ok' : 'bad');
  } catch (e) {
    flash(e.message);
  } finally {
    btn.disabled = false;
  }
});

$('btnClearCookie').addEventListener('click', async () => {
  try {
    await post('/api/credentials', { clearCookie: true });
    showTest(null);
    $('credOut').classList.add('hidden');
    flash('Cookie borrada', 'ok');
  } catch (e) {
    flash(e.message);
  }
});

$('btnClearCreds').addEventListener('click', async () => {
  try {
    await post('/api/credentials', { clear: true });
    $('credOut').classList.add('hidden');
    flash('Claves borradas', 'ok');
  } catch (e) {
    flash(e.message);
  }
});
