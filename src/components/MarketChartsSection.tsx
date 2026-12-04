import React, { useState } from 'react';
import type { AppState, MethodMarketPoint, MethodMarketSnapshot, PaymentMethodId } from '../shared/types';
import { fmtNum, fmtPrice, fmtTime, fmtVes } from '../client/format';

interface MarketChartsSectionProps {
  state: AppState;
}

const SHORT_LABELS: Record<PaymentMethodId, string> = {
  ALL: 'General',
  BancoDeVenezuela: 'BDV',
  PagoMovil: 'Pago Móvil',
  Banesco: 'Banesco',
  Mercantil: 'Mercantil',
  Provincial: 'Provincial',
  Bancamiga: 'Bancamiga',
};

export const MarketChartsSection: React.FC<MarketChartsSectionProps> = ({ state }) => {
  const benchmarks = state.methodBenchmarks ?? [];
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodId>('BancoDeVenezuela');
  const [chartMode, setChartMode] = useState<'prices' | 'spread'>('prices');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const activeSnap: MethodMarketSnapshot | null =
    benchmarks.find((b) => b.id === selectedMethod) ?? benchmarks[0] ?? null;

  // For BDV, if state.history has richer ticks than methodBenchmarks history, use it when longer
  const rawSeries: MethodMarketPoint[] = (() => {
    if (!activeSnap) return [];
    if (activeSnap.id === 'BancoDeVenezuela' && state.history.length > activeSnap.history.length) {
      return state.history.map((h) => ({
        t: h.t,
        sellPrice: h.ask,
        buyPrice: h.bid,
        grossSpread: h.gross,
        netSpread: h.net,
      }));
    }
    return activeSnap.history;
  })();

  // Chart SVG dimensions
  const W = 900;
  const H = 250;
  const PL = 62;
  const PR = 18;
  const PT = 18;
  const PB = 28;
  const innerW = W - PL - PR;
  const innerH = H - PT - PB;

  const isPrices = chartMode === 'prices';
  const yValues = isPrices
    ? rawSeries.flatMap((pt) => [pt.sellPrice, pt.buyPrice])
    : rawSeries.flatMap((pt) => [pt.grossSpread, pt.netSpread, 0]);

  let minY = yValues.length ? Math.min(...yValues) : 0;
  let maxY = yValues.length ? Math.max(...yValues) : 10;
  if (Math.abs(maxY - minY) < 0.05) {
    minY -= 1;
    maxY += 1;
  } else {
    const pad = (maxY - minY) * 0.16;
    minY -= pad;
    maxY += pad;
  }

  const toX = (idx: number) =>
    rawSeries.length <= 1 ? PL + innerW / 2 : PL + (idx / (rawSeries.length - 1)) * innerW;
  const toY = (v: number) => H - PB - ((v - minY) / (maxY - minY || 1)) * innerH;

  const buildLine = (fn: (pt: MethodMarketPoint) => number) =>
    rawSeries.map((pt, i) => `${toX(i).toFixed(1)},${toY(fn(pt)).toFixed(1)}`).join(' ');

  const spreadRibbonPoints =
    rawSeries.length >= 2
      ? [
          ...rawSeries.map((pt, i) => `${toX(i).toFixed(1)},${toY(pt.sellPrice).toFixed(1)}`),
          ...[...rawSeries]
            .reverse()
            .map((pt, revIdx) => {
              const i = rawSeries.length - 1 - revIdx;
              return `${toX(i).toFixed(1)},${toY(pt.buyPrice).toFixed(1)}`;
            }),
        ].join(' ')
      : '';

  const hoveredPoint =
    hoverIdx != null && hoverIdx >= 0 && hoverIdx < rawSeries.length
      ? rawSeries[hoverIdx]
      : rawSeries.length > 0
        ? rawSeries[rawSeries.length - 1]
        : null;

  // Cross-method comparative scale
  const globalMinBuy = benchmarks.length ? Math.min(...benchmarks.map((b) => b.buyPrice)) : 0;
  const globalMaxSell = benchmarks.length ? Math.max(...benchmarks.map((b) => b.sellPrice)) : 1;
  const globalSpan = Math.max(0.5, globalMaxSell - globalMinBuy);
  const bestNetSpread = benchmarks.length ? Math.max(...benchmarks.map((b) => b.netSpread)) : 0;

  return (
    <div className="space-y-6">
      {/* Chart 1: Interactive Buy/Sell & Spread Evolution by Payment Method */}
      <section
        aria-label="Gráfica Compra y Venta por método de pago"
        className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-[#1F2B38]">
          <div>
            <h3 className="text-sm font-semibold text-[#E6EDF5]">
              Gráfica de Compra / Venta por método de pago
            </h3>
            <p className="mt-0.5 text-xs text-[#6C7F93]">
              Precios reales del libro P2P USDT/VES (filtrando cebos y #1 anómalos) · Seleccioná banco o mercado general
            </p>
          </div>

          {/* Chart Mode Segmented Control */}
          <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0B1016] border border-[#1F2B38] shrink-0">
            <button
              type="button"
              onClick={() => setChartMode('prices')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isPrices ? 'bg-[#16202C] text-[#E6EDF5]' : 'text-[#6C7F93] hover:text-[#9FB0C2]'
              }`}
            >
              Precios Compra / Venta
            </button>
            <button
              type="button"
              onClick={() => setChartMode('spread')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !isPrices ? 'bg-[#16202C] text-[#E6EDF5]' : 'text-[#6C7F93] hover:text-[#9FB0C2]'
              }`}
            >
              Spread Bruto / Neto
            </button>
          </div>
        </div>

        {/* Payment Method Selector Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Método de pago">
            {benchmarks.length === 0 ? (
              <span className="text-xs text-[#6C7F93]">Cargando métodos de pago VES...</span>
            ) : (
              benchmarks.map((b) => {
                const active = activeSnap?.id === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setSelectedMethod(b.id);
                      setHoverIdx(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border-sky-500/70 bg-sky-500/15 text-sky-300 font-semibold'
                        : 'border-[#1F2B38] bg-[#0E151E] text-[#9FB0C2] hover:text-[#E6EDF5] hover:border-[#2C3D4F]'
                    }`}
                  >
                    {SHORT_LABELS[b.id] ?? b.label}
                  </button>
                );
              })
            )}
          </div>

          {activeSnap && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
              <span className="text-rose-400">Venta {fmtPrice(hoveredPoint?.sellPrice ?? activeSnap.sellPrice)}</span>
              <span aria-hidden="true" className="text-[#2C3D4F]">·</span>
              <span className="text-emerald-400">
                Compra {fmtPrice(hoveredPoint?.buyPrice ?? activeSnap.buyPrice)}
              </span>
              <span aria-hidden="true" className="text-[#2C3D4F]">·</span>
              <span className="text-sky-400">
                Bruto {fmtNum(hoveredPoint?.grossSpread ?? activeSnap.grossSpread)} Bs. ({fmtNum(activeSnap.grossSpreadPct)}%)
              </span>
              <span aria-hidden="true" className="text-[#2C3D4F]">·</span>
              <span
                className={
                  (hoveredPoint?.netSpread ?? activeSnap.netSpread) > 0 ? 'text-emerald-400' : 'text-red-400'
                }
              >
                Neto {fmtNum(hoveredPoint?.netSpread ?? activeSnap.netSpread)} Bs.
              </span>
              {hoveredPoint && (
                <>
                  <span aria-hidden="true" className="text-[#2C3D4F]">·</span>
                  <span className="text-[#6C7F93]">{fmtTime(hoveredPoint.t)}</span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Main Dual-Line SVG Chart */}
        <div className="w-full bg-[#0B1016] border border-[#1F2B38] rounded-md p-2.5">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-60 block select-none"
            role="img"
            aria-label={`Gráfica ${isPrices ? 'de precios Compra y Venta' : 'de spread bruto y neto'} para ${activeSnap?.label ?? 'mercado'}`}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Horizontal gridlines & Y-axis labels */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const v = minY + frac * (maxY - minY);
              const y = toY(v);
              return (
                <g key={frac}>
                  <line x1={PL} x2={W - PR} y1={y} y2={y} stroke="#1F2B38" strokeWidth="1" />
                  <text
                    x={PL - 8}
                    y={y + 4}
                    textAnchor="end"
                    fill="#6C7F93"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {v.toFixed(2)}
                  </text>
                </g>
              );
            })}

            {/* Zero breakeven reference line in spread mode */}
            {!isPrices && minY < 0 && maxY > 0 && (
              <line
                x1={PL}
                x2={W - PR}
                y1={toY(0)}
                y2={toY(0)}
                stroke="#DC2626"
                strokeOpacity="0.55"
                strokeDasharray="4 4"
              />
            )}

            {/* Single-point live flat reference lines if only 1 reading captured so far */}
            {rawSeries.length === 1 && (
              <>
                {isPrices ? (
                  <>
                    <line
                      x1={PL}
                      x2={W - PR}
                      y1={toY(rawSeries[0].sellPrice)}
                      y2={toY(rawSeries[0].sellPrice)}
                      stroke="#F87171"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                    />
                    <line
                      x1={PL}
                      x2={W - PR}
                      y1={toY(rawSeries[0].buyPrice)}
                      y2={toY(rawSeries[0].buyPrice)}
                      stroke="#34D399"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                    />
                    <circle cx={toX(0)} cy={toY(rawSeries[0].sellPrice)} r="4" fill="#F87171" />
                    <circle cx={toX(0)} cy={toY(rawSeries[0].buyPrice)} r="4" fill="#34D399" />
                  </>
                ) : (
                  <>
                    <line
                      x1={PL}
                      x2={W - PR}
                      y1={toY(rawSeries[0].grossSpread)}
                      y2={toY(rawSeries[0].grossSpread)}
                      stroke="#38BDF8"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                    />
                    <line
                      x1={PL}
                      x2={W - PR}
                      y1={toY(rawSeries[0].netSpread)}
                      y2={toY(rawSeries[0].netSpread)}
                      stroke="#34D399"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                    />
                  </>
                )}
              </>
            )}

            {/* Multi-point polylines */}
            {rawSeries.length >= 2 && (
              <>
                {isPrices ? (
                  <>
                    <polygon points={spreadRibbonPoints} fill="#38BDF8" fillOpacity="0.08" />
                    <polyline
                      fill="none"
                      stroke="#F87171"
                      strokeWidth="2.2"
                      points={buildLine((pt) => pt.sellPrice)}
                    />
                    <polyline
                      fill="none"
                      stroke="#34D399"
                      strokeWidth="2.2"
                      points={buildLine((pt) => pt.buyPrice)}
                    />
                  </>
                ) : (
                  <>
                    <polyline
                      fill="none"
                      stroke="#38BDF8"
                      strokeWidth="1.8"
                      points={buildLine((pt) => pt.grossSpread)}
                    />
                    <polyline
                      fill="none"
                      stroke="#34D399"
                      strokeWidth="2.2"
                      points={buildLine((pt) => pt.netSpread)}
                    />
                  </>
                )}

                {/* Interactive hover zones & crosshair */}
                {rawSeries.map((pt, i) => {
                  const x = toX(i);
                  const stepW = innerW / Math.max(1, rawSeries.length - 1);
                  const isHovered = hoverIdx === i;
                  return (
                    <g key={`${pt.t}-${i}`}>
                      {isHovered && (
                        <>
                          <line
                            x1={x}
                            x2={x}
                            y1={PT}
                            y2={H - PB}
                            stroke="#6C7F93"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                          {isPrices ? (
                            <>
                              <circle cx={x} cy={toY(pt.sellPrice)} r="4" fill="#F87171" />
                              <circle cx={x} cy={toY(pt.buyPrice)} r="4" fill="#34D399" />
                            </>
                          ) : (
                            <>
                              <circle cx={x} cy={toY(pt.grossSpread)} r="3.5" fill="#38BDF8" />
                              <circle cx={x} cy={toY(pt.netSpread)} r="4" fill="#34D399" />
                            </>
                          )}
                        </>
                      )}
                      <rect
                        x={Math.max(PL, x - stepW / 2)}
                        y={PT}
                        width={Math.max(8, stepW)}
                        height={innerH}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(i)}
                      />
                    </g>
                  );
                })}
              </>
            )}

            {/* Empty state */}
            {rawSeries.length === 0 && (
              <text x={W / 2} y={H / 2} textAnchor="middle" fill="#6C7F93" fontSize="12">
                Cargando serie histórica del método seleccionado...
              </text>
            )}

            {/* X-axis start & end timestamps */}
            {rawSeries.length >= 1 && (
              <>
                <text
                  x={PL}
                  y={H - 6}
                  textAnchor="start"
                  fill="#6C7F93"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {fmtTime(rawSeries[0].t)}
                </text>
                {rawSeries.length >= 2 && (
                  <text
                    x={W - PR}
                    y={H - 6}
                    textAnchor="end"
                    fill="#6C7F93"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {fmtTime(rawSeries[rawSeries.length - 1].t)}
                  </text>
                )}
              </>
            )}
          </svg>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6C7F93]">
          <div className="flex items-center gap-4">
            {isPrices ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[#9FB0C2]">
                  <span className="w-3 h-0.5 bg-rose-400 inline-block" /> Venta USDT (Ask)
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#9FB0C2]">
                  <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> Compra USDT (Bid)
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 text-[#9FB0C2]">
                  <span className="w-3 h-0.5 bg-sky-400 inline-block" /> Spread bruto (Bs.)
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#9FB0C2]">
                  <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> Margen neto post-comisión (Bs.)
                </span>
              </>
            )}
          </div>
          <span className="font-mono tabular-nums">
            {activeSnap?.label ?? '—'} · {rawSeries.length} punto{rawSeries.length === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      {/* Chart 2: Cross-Method Comparative Buy/Sell Price Corridor & Net Spread */}
      <section
        aria-label="Comparativa de precios y spread por método de pago"
        className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#1F2B38] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#E6EDF5]">
              Comparativa Compra / Venta y Spread: General vs Bancos VES
            </h3>
            <p className="mt-0.5 text-xs text-[#6C7F93]">
              Hacé clic en cualquier método para ver su gráfica detallada arriba · Barra verde (Compra) → roja (Venta)
            </p>
          </div>
          {benchmarks.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-[#6C7F93]">
              Escala: {fmtPrice(globalMinBuy)} – {fmtPrice(globalMaxSell)} Bs.
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F2B38] text-[11px] text-[#6C7F93]">
                <th className="py-2.5 px-5 font-medium">Método de pago</th>
                <th className="py-2.5 px-3 font-medium text-right">Compra (Bid)</th>
                <th className="py-2.5 px-4 font-medium min-w-[190px]">Corredor Compra → Venta</th>
                <th className="py-2.5 px-3 font-medium text-right">Venta (Ask)</th>
                <th className="py-2.5 px-3 font-medium text-right">Spread bruto</th>
                <th className="py-2.5 px-3 font-medium text-right">Margen neto</th>
                <th className="py-2.5 px-5 font-medium text-right">Profundidad Top 5</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2B38] text-xs">
              {benchmarks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-[#6C7F93]">
                    Consultando libros públicos de Binance P2P por método de pago...
                  </td>
                </tr>
              ) : (
                benchmarks.map((b) => {
                  const isSelected = activeSnap?.id === b.id;
                  const isWidest = b.netSpread > 0 && Math.abs(b.netSpread - bestNetSpread) < 0.01;
                  const leftPct = Math.max(0, Math.min(100, ((b.buyPrice - globalMinBuy) / globalSpan) * 100));
                  const rightPct = Math.max(0, Math.min(100, ((b.sellPrice - globalMinBuy) / globalSpan) * 100));
                  const barLeft = Math.min(leftPct, rightPct);
                  const barWidth = Math.max(2, Math.abs(rightPct - leftPct));

                  return (
                    <tr
                      key={b.id}
                      onClick={() => {
                        setSelectedMethod(b.id);
                        setHoverIdx(null);
                      }}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-sky-500/10' : 'hover:bg-[#16202C]/70'
                      }`}
                    >
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-2">
                          <span className={`font-semibold ${isSelected ? 'text-sky-300' : 'text-[#E6EDF5]'}`}>
                            {b.label}
                          </span>
                          {isWidest && (
                            <span className="text-[11px] font-medium text-emerald-400">Mayor margen</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-400">
                        {fmtPrice(b.buyPrice)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="relative h-2.5 w-full rounded-sm bg-[#0B1016] border border-[#1F2B38]">
                          <div
                            className="absolute top-0 bottom-0 rounded-sm bg-sky-500/45"
                            style={{ left: `${barLeft}%`, width: `${barWidth}%` }}
                          />
                          <span
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-emerald-400"
                            style={{ left: `${leftPct}%` }}
                            title={`Compra ${fmtPrice(b.buyPrice)}`}
                          />
                          <span
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-rose-400"
                            style={{ left: `${rightPct}%` }}
                            title={`Venta ${fmtPrice(b.sellPrice)}`}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-rose-400">
                        {fmtPrice(b.sellPrice)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                        {fmtNum(b.grossSpread)} Bs.{' '}
                        <span className="text-[#6C7F93]">({fmtNum(b.grossSpreadPct)}%)</span>
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums font-semibold ${
                          b.netSpread > 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {b.netSpread >= 0 ? '+' : ''}
                        {fmtNum(b.netSpread)} Bs. ({fmtNum(b.netSpreadPct)}%)
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-[#9FB0C2]">
                        {fmtVes(Math.min(b.askDepthVes, b.bidDepthVes))} Bs.
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
