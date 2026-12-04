import React from 'react';
import { Play, Square } from 'lucide-react';
import type { AppState } from '../shared/types';
import { fmtDuration, fmtNum, fmtPrice, fmtTime, fmtUsdt, fmtVes } from '../client/format';
import { MarketChartsSection } from './MarketChartsSection';

interface AnalyticsViewProps {
  state: AppState;
  busy: boolean;
  onStartSession: () => void;
  onStopSession: () => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  state,
  busy,
  onStartSession,
  onStopSession,
}) => {
  const s = state.session;
  const hist = state.history.filter((h) => Number.isFinite(h.net) && Number.isFinite(h.target));

  // SVG Spread Chart geometry
  const W = 900;
  const H = 220;
  const PL = 46;
  const PR = 16;
  const PT = 14;
  const PB = 24;
  const vals = hist.flatMap((h) => [h.gross, h.net, h.target]);
  let minY = vals.length ? Math.min(0, ...vals) : 0;
  let maxY = vals.length ? Math.max(2, ...vals) : 4;
  const pad = Math.max(0.3, (maxY - minY) * 0.14);
  minY -= pad * 0.4;
  maxY += pad;
  const toX = (i: number) => PL + (i / Math.max(1, hist.length - 1)) * (W - PL - PR);
  const toY = (v: number) => H - PB - ((v - minY) / (maxY - minY || 1)) * (H - PT - PB);
  const pathFor = (fn: (h: (typeof hist)[number]) => number) =>
    hist.map((h, i) => `${toX(i).toFixed(1)},${toY(fn(h)).toFixed(1)}`).join(' ');

  const signNum = (v: number | null | undefined, d = 2) =>
    v == null ? '—' : `${v >= 0 ? '+' : ''}${fmtNum(v, d)}`;
  const signVes = (v: number | null | undefined) =>
    v == null ? '—' : `${v >= 0 ? '+' : ''}${fmtVes(v)} VES`;

  return (
    <div className="space-y-6">
      {/* Session Performance Summary */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1F2B38]">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF5]">Jornada y rendimiento del flujo</h2>
            <p className="text-xs text-[#6C7F93]">
              {s.startedAt
                ? `${s.active ? 'Jornada activa' : `Cerrada (${s.closeReason || 'manual'})`} · Inicio ${fmtTime(s.startedAt)} · Duración ${fmtDuration(s.durationMs)}`
                : 'Iniciá una jornada después de confirmar tus saldos para medir tu P&L real neto de flujos externos.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!s.active ? (
              <button
                type="button"
                onClick={onStartSession}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                {s.startedAt ? 'Nueva jornada' : 'Iniciar jornada'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onStopSession}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:bg-[#1C2938] cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Cerrar jornada
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-3 rounded-md bg-[#0E151E] border border-[#1F2B38]">
            <div className="text-[11px] text-[#6C7F93]">P&amp;L neto USDT</div>
            <div
              className={`mt-1 font-mono tabular-nums text-lg font-semibold ${
                (s.pnlUsdt ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {s.startedAt ? `${signNum(s.pnlUsdt)} USDT` : '—'}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#6C7F93]">
              {s.startedAt ? `${signNum(s.pnlPct)}% · ${signVes(s.pnlVes)}` : 'Sin jornada'}
            </div>
          </div>

          <div className="p-3 rounded-md bg-[#0E151E] border border-[#1F2B38]">
            <div className="text-[11px] text-[#6C7F93]">Ritmo (ROI / hora)</div>
            <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-[#E6EDF5]">
              {s.roiPerHourUsdt != null ? `${signNum(s.roiPerHourUsdt)} USDT/h` : '—'}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#6C7F93]">
              Vueltas: {s.startedAt ? fmtUsdt(s.turns) : '—'}
            </div>
          </div>

          <div className="p-3 rounded-md bg-[#0E151E] border border-[#1F2B38]">
            <div className="text-[11px] text-[#6C7F93]">Volumen y órdenes</div>
            <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-[#E6EDF5]">
              {s.startedAt ? fmtUsdt(s.volumeUsdt) : '—'}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#6C7F93]">
              {s.startedAt ? `${s.sellCount ?? 0} ventas · ${s.buyCount ?? 0} compras` : '—'}
            </div>
          </div>

          <div className="p-3 rounded-md bg-[#0E151E] border border-[#1F2B38]">
            <div className="text-[11px] text-[#6C7F93]">Spread realizado / Comisiones</div>
            <div className="mt-1 font-mono tabular-nums text-lg font-semibold text-[#E6EDF5]">
              {s.realizedSpread != null ? `${fmtNum(s.realizedSpread)} VES` : '—'}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#6C7F93]">
              Comisiones: {s.startedAt ? fmtUsdt(s.commission) : '—'}
            </div>
          </div>
        </div>
      </section>

      {/* Multi-Method Buy/Sell & Cross-Bank Spread Charts */}
      <MarketChartsSection state={state} />

      {/* Spread Chart */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-[#E6EDF5]">
              Evolución de spread bruto vs margen neto (VES/USDT)
            </h3>
            <p className="text-xs text-[#6C7F93]">Últimas {hist.length} iteraciones</p>
          </div>
          <div className="flex items-center gap-4 text-xs text-[#9FB0C2]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-sky-400 inline-block" /> Spread bruto
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> Margen neto
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-amber-400 inline-block" /> Objetivo
            </span>
          </div>
        </div>

        <div className="w-full bg-[#0B1016] border border-[#1F2B38] rounded-md p-2">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-56 block"
            role="img"
            aria-label="Gráfico de evolución de spread bruto, margen neto y objetivo"
          >
            {[minY, (minY + maxY) / 2, maxY].map((val, idx) => (
              <g key={idx}>
                <line
                  x1={PL}
                  x2={W - PR}
                  y1={toY(val)}
                  y2={toY(val)}
                  stroke="#1F2B38"
                  strokeWidth="1"
                />
                <text
                  x={PL - 6}
                  y={toY(val) + 4}
                  textAnchor="end"
                  fill="#6C7F93"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {val.toFixed(1)}
                </text>
              </g>
            ))}
            {minY < 0 && maxY > 0 && (
              <line
                x1={PL}
                x2={W - PR}
                y1={toY(0)}
                y2={toY(0)}
                stroke="#DC2626"
                strokeOpacity="0.4"
                strokeDasharray="4 4"
              />
            )}
            {hist.length >= 2 ? (
              <>
                <polyline
                  fill="none"
                  stroke="#38BDF8"
                  strokeOpacity="0.65"
                  strokeWidth="1.5"
                  points={pathFor((h) => h.gross)}
                />
                <polyline
                  fill="none"
                  stroke="#D97706"
                  strokeWidth="1.5"
                  strokeDasharray="6 5"
                  points={pathFor((h) => h.target)}
                />
                <polyline
                  fill="none"
                  stroke="#16A34A"
                  strokeWidth="2.2"
                  points={pathFor((h) => h.net)}
                />
              </>
            ) : (
              <text x={W / 2} y={H / 2} textAnchor="middle" fill="#6C7F93" fontSize="12">
                Esperando lecturas de iteraciones...
              </text>
            )}
          </svg>
        </div>
      </section>

      {/* Orders + Flows */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1F2B38] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#E6EDF5]">Órdenes P2P (Historial C2C)</h3>
            <span className="text-xs text-[#6C7F93] font-mono tabular-nums">
              {state.orders.length} registradas
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2B38] text-[11px] text-[#6C7F93]">
                  <th className="py-2 px-4 font-medium">Hora</th>
                  <th className="py-2 px-2 font-medium">Lado</th>
                  <th className="py-2 px-2 font-medium text-right">USDT</th>
                  <th className="py-2 px-2 font-medium text-right">Precio</th>
                  <th className="py-2 px-2 font-medium text-right">Comisión</th>
                  <th className="py-2 px-4 font-medium text-right">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2B38] text-xs font-mono tabular-nums">
                {state.orders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center font-sans text-[#6C7F93]">
                      Todavía no hay órdenes P2P registradas.
                    </td>
                  </tr>
                ) : (
                  state.orders.slice(0, 15).map((o) => (
                    <tr
                      key={o.id}
                      className={o.isActive ? 'bg-amber-950/25' : 'hover:bg-[#16202C]/60'}
                    >
                      <td className="py-2.5 px-4 text-[#9FB0C2]">{fmtTime(o.confirmTime || o.createTime)}</td>
                      <td className="py-2.5 px-2 font-sans font-semibold">
                        <span className={o.tradeType === 'SELL' ? 'text-emerald-400' : 'text-sky-400'}>
                          {o.tradeType === 'SELL' ? 'VENTA' : 'COMPRA'}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#E6EDF5]">{fmtNum(o.amount)}</td>
                      <td className="py-2.5 px-2 text-right text-[#E6EDF5]">{fmtPrice(o.price)}</td>
                      <td className="py-2.5 px-2 text-right text-[#9FB0C2]">{fmtNum(o.commission, 4)}</td>
                      <td className="py-2.5 px-4 text-right font-sans">
                        <span
                          className={
                            o.completed
                              ? 'text-emerald-400 font-medium'
                              : o.isActive
                                ? 'text-amber-400 font-semibold'
                                : 'text-[#6C7F93]'
                          }
                        >
                          {o.completed ? 'Completada' : o.isActive ? `En curso (${o.status})` : o.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1F2B38] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#E6EDF5]">Registro contable de flujos</h3>
            <span className="text-xs text-[#6C7F93]">Transferencias internas y ajustes</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2B38] text-[11px] text-[#6C7F93]">
                  <th className="py-2 px-4 font-medium">Hora</th>
                  <th className="py-2 px-2 font-medium">Tipo</th>
                  <th className="py-2 px-2 font-medium text-right">Monto</th>
                  <th className="py-2 px-4 font-medium">Nota</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2B38] text-xs">
                {state.flows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[#6C7F93]">
                      Sin movimientos registrados todavía.
                    </td>
                  </tr>
                ) : (
                  state.flows.slice(0, 15).map((f, idx) => (
                    <tr key={`${f.t}-${idx}`} className="hover:bg-[#16202C]/60">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-[#9FB0C2]">{fmtTime(f.t)}</td>
                      <td className="py-2.5 px-2 font-medium capitalize">
                        <span
                          className={
                            f.kind === 'entrada'
                              ? 'text-emerald-400'
                              : f.kind === 'salida'
                                ? 'text-red-400'
                                : 'text-sky-400'
                          }
                        >
                          {f.kind}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#E6EDF5]">
                        {f.amount >= 0 ? '+' : ''}
                        {f.asset === 'VES' ? `${fmtVes(f.amount)} VES` : fmtUsdt(f.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-[#9FB0C2]">{f.note}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Audit Event Log */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5">
        <h3 className="text-sm font-semibold text-[#E6EDF5] mb-3">Bitácora de eventos verificados</h3>
        <ul className="divide-y divide-[#1F2B38]/70 max-h-64 overflow-y-auto text-xs">
          {state.events.length === 0 ? (
            <li className="py-3 text-[#6C7F93]">Sin eventos todavía.</li>
          ) : (
            state.events.map((ev, idx) => {
              const color =
                ev.kind === 'ok' || ev.kind === 'fill'
                  ? 'text-emerald-400'
                  : ev.kind === 'warn' || ev.kind === 'phase'
                    ? 'text-amber-400'
                    : ev.kind === 'error'
                      ? 'text-red-400'
                      : ev.kind === 'protect'
                        ? 'text-sky-300'
                        : 'text-[#9FB0C2]';
              return (
                <li key={`${ev.t}-${idx}`} className="py-2 flex items-baseline gap-3">
                  <span className="font-mono tabular-nums text-[#6C7F93] shrink-0">{fmtTime(ev.t)}</span>
                  <span className={color}>{ev.text}</span>
                </li>
              );
            })
          )}
        </ul>
      </section>
    </div>
  );
};
