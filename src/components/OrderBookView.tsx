import React from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { AppState, BookAd, StrategyProfile } from '../shared/types';
import { fmtNum, fmtPrice, fmtTime, fmtUsdt, fmtVes, PROFILE_META } from '../client/format';

interface OrderBookViewProps {
  state: AppState;
  onChangeProfile: (profile: StrategyProfile) => void;
  onDemoToggleOutlier: () => void;
}

const PROFILES: StrategyProfile[] = ['optimal_top5', 'aggressive', 'balanced', 'conservative'];

export const OrderBookView: React.FC<OrderBookViewProps> = ({
  state,
  onChangeProfile,
  onDemoToggleOutlier,
}) => {
  const { asks, bids, at, source } = state.market;
  const p = state.proposal;
  const { sellAd, buyAd } = state.ads;
  const maxAskCap = Math.max(1, ...asks.map((a) => a.capacityVes || 0));
  const maxBidCap = Math.max(1, ...bids.map((a) => a.capacityVes || 0));

  const sellOutbid = sellAd?.status === 1 && (sellAd.bookRank ?? 99) > p.selectedRank;
  const buyOutbid = buyAd?.status === 1 && (buyAd.bookRank ?? 99) > p.selectedRank;

  const renderLadder = (
    rows: BookAd[],
    side: 'asks' | 'bids',
    targetPrice: number | null,
    maxCap: number
  ) => {
    const isSellSide = side === 'asks';
    const targetInsertedIndex =
      targetPrice == null
        ? -1
        : rows.findIndex((r) => (isSellSide ? targetPrice < r.price : targetPrice > r.price));

    const list: Array<{ kind: 'ad'; ad: BookAd } | { kind: 'target' }> = [];
    rows.forEach((ad, idx) => {
      if (idx === targetInsertedIndex) list.push({ kind: 'target' });
      list.push({ kind: 'ad', ad });
    });
    if (targetPrice != null && targetInsertedIndex === -1 && rows.length > 0) {
      list.push({ kind: 'target' });
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#1F2B38] text-[11px] text-[#6C7F93]">
              <th className="py-2 px-3 font-medium w-10">#</th>
              <th className="py-2 px-2 font-medium">Anunciante</th>
              <th className="py-2 px-2 font-medium text-right">Precio VES</th>
              <th className="py-2 px-2 font-medium text-right">Límites VES</th>
              <th className="py-2 px-3 font-medium text-right">Capacidad</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1F2B38]/80 text-xs">
            {list.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[#6C7F93]">
                  Esperando datos del libro P2P...
                </td>
              </tr>
            ) : (
              list.map((entry, i) => {
                if (entry.kind === 'target') {
                  return (
                    <tr
                      key={`target-${side}`}
                      className="bg-sky-500/12 border-y border-sky-500/40"
                    >
                      <td className="py-2 px-3 font-mono text-sky-300 font-semibold">OBJ</td>
                      <td className="py-2 px-2 text-sky-200 font-semibold">
                        Posición sugerida ({PROFILE_META[state.inputs.strategyProfile].short} · #{p.selectedRank})
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums font-bold text-sky-300">
                        {fmtPrice(targetPrice)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-sky-200/80">
                        {fmtVes(p.adMin)} – {fmtVes(p.adMax)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-sky-200">
                        {fmtVes(p.ticket)} VES
                      </td>
                    </tr>
                  );
                }

                const ad = entry.ad;
                const fillPct = Math.min(100, Math.round(((ad.capacityVes || 0) / maxCap) * 100));
                const isFiltered =
                  ad.filterReason === 'price_outlier' || ad.filterReason === 'low_liquidity';
                const rowBg = ad.isOwn
                  ? isSellSide
                    ? 'bg-emerald-950/50'
                    : 'bg-sky-950/50'
                  : isFiltered
                    ? 'bg-amber-950/20 opacity-75'
                    : 'hover:bg-[#16202C]/60';

                return (
                  <tr key={`${side}-${ad.advNo || i}`} className={`relative ${rowBg}`}>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#6C7F93]">
                      #{ad.rawRank ?? i + 1}
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`truncate max-w-[140px] ${
                            ad.isOwn ? 'font-semibold text-[#E6EDF5]' : 'text-[#9FB0C2]'
                          }`}
                        >
                          {ad.isOwn ? `${ad.nick || 'Tu cuenta'} (TUYO)` : ad.nick || 'Anunciante'}
                        </span>
                      </div>
                      {ad.filterReason === 'price_outlier' && (
                        <div className="text-[11px] text-amber-400 font-medium">
                          Anómalo excluido · {ad.filterDetail?.replace('Anómalo: ', '')}
                        </div>
                      )}
                      {ad.filterReason === 'low_liquidity' && (
                        <div className="text-[11px] text-amber-400/90">
                          Cebo baja liquidez · excluido
                        </div>
                      )}
                      {ad.isOwn && (
                        <div className="text-[11px] text-emerald-400">
                          Excluido de auto-competencia
                        </div>
                      )}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${
                        isFiltered
                          ? 'line-through text-[#6C7F93]'
                          : isSellSide
                            ? 'text-emerald-400'
                            : 'text-sky-400'
                      }`}
                    >
                      {fmtPrice(ad.price)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#9FB0C2]">
                      {fmtVes(ad.minVes)} – {fmtVes(ad.maxVes)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E6EDF5]">
                      <div className="flex flex-col items-end gap-1">
                        <span>{fmtVes(ad.capacityVes)} VES</span>
                        <div className="w-20 h-1 rounded-xs bg-[#0B1016] overflow-hidden">
                          <div
                            className={`h-full ${isSellSide ? 'bg-emerald-500/60' : 'bg-sky-500/60'}`}
                            style={{ width: `${fillPct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Toolbar & Strategy Profile Selector */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF5]">
              Libro P2P · USDT/VES · Banco de Venezuela
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#9FB0C2]">
              <span>Fuente: {source === 'binance_live' ? 'Binance P2P en vivo' : 'Libro simulado (Demo)'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Actualizado {fmtTime(at)}</span>
              <span aria-hidden="true">·</span>
              <span>
                Filtros activos: {state.prices.outliersFiltered.asks + state.prices.outliersFiltered.bids} anómalos,{' '}
                {state.prices.lowLiquidityFiltered.asks + state.prices.lowLiquidityFiltered.bids} cebos
              </span>
            </div>
          </div>

          {state.demo && (
            <button
              type="button"
              onClick={onDemoToggleOutlier}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:border-amber-500/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Alternar anuncio #1 anómalo (Demo)
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Perfil de posicionamiento en el libro"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-md bg-[#0B1016] border border-[#1F2B38]"
          >
            {PROFILES.map((prof) => {
              const active = state.inputs.strategyProfile === prof;
              return (
                <button
                  key={prof}
                  type="button"
                  onClick={() => onChangeProfile(prof)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-[#9FB0C2] hover:text-[#E6EDF5]'
                  }`}
                >
                  {PROFILE_META[prof].label}
                </button>
              );
            })}
          </div>
          <span className="text-xs text-[#6C7F93]">
            {PROFILE_META[state.inputs.strategyProfile].desc}
          </span>
        </div>

        {(sellOutbid || buyOutbid) && (
          <div className="flex items-start gap-2.5 p-3 rounded-md border border-amber-800/70 bg-amber-950/30 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Te desplazaron en el libro: </span>
              {sellOutbid && `Tu anuncio de VENTA está en puesto #${sellAd?.bookRank} (objetivo #${p.selectedRank}). `}
              {buyOutbid && `Tu anuncio de COMPRA está en puesto #${buyAd?.bookRank} (objetivo #${p.selectedRank}). `}
              Revisá los precios sugeridos para recuperar tu posición.
            </div>
          </div>
        )}
      </section>

      {/* Dual Order Book Ladder */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1F2B38]">
            <div>
              <h3 className="text-sm font-semibold text-emerald-400">Competencia VENTA (Asks)</h3>
              <p className="text-xs text-[#6C7F93]">Anuncios que venden USDT · menor precio primero</p>
            </div>
            <div className="text-right font-mono tabular-nums text-xs">
              <div className="text-[#9FB0C2]">Tu puesto</div>
              <div className="font-semibold text-[#E6EDF5]">
                {sellAd?.status === 1 ? `#${sellAd.bookRank ?? '—'} · ${fmtPrice(sellAd.price)}` : 'Offline / Sin crear'}
              </div>
            </div>
          </div>
          {renderLadder(asks, 'asks', p.sellPrice, maxAskCap)}
        </div>

        <div className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1F2B38]">
            <div>
              <h3 className="text-sm font-semibold text-sky-400">Competencia COMPRA (Bids)</h3>
              <p className="text-xs text-[#6C7F93]">Anuncios que compran USDT · mayor precio primero</p>
            </div>
            <div className="text-right font-mono tabular-nums text-xs">
              <div className="text-[#9FB0C2]">Tu puesto</div>
              <div className="font-semibold text-[#E6EDF5]">
                {buyAd?.status === 1 ? `#${buyAd.bookRank ?? '—'} · ${fmtPrice(buyAd.price)}` : 'Offline / Sin crear'}
              </div>
            </div>
          </div>
          {renderLadder(bids, 'bids', p.buyPrice, maxBidCap)}
        </div>
      </section>

      {/* Top 5 Profit Index Comparison Matrix */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#1F2B38]">
          <div>
            <h3 className="text-sm font-semibold text-[#E6EDF5]">
              Matriz Comparadora Top 5 · Índice de Ganancia
            </h3>
            <p className="text-xs text-[#6C7F93]">
              Compara margen neto, velocidad estimada y profundidad entre los puestos #1 a #5 válidos (ya filtrados cebos y anómalos)
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>Auto-competencia desactivada</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F2B38] text-xs text-[#6C7F93]">
                <th className="py-2.5 px-4 font-medium">Puesto</th>
                <th className="py-2.5 px-3 font-medium text-right">Venta prop.</th>
                <th className="py-2.5 px-3 font-medium text-right">Compra prop.</th>
                <th className="py-2.5 px-3 font-medium text-right">Spread bruto</th>
                <th className="py-2.5 px-3 font-medium text-right">Neto / USDT</th>
                <th className="py-2.5 px-3 font-medium text-right">Neto / vuelta</th>
                <th className="py-2.5 px-3 font-medium text-right">10 vueltas</th>
                <th className="py-2.5 px-3 font-medium text-right">Velocidad</th>
                <th className="py-2.5 px-4 font-medium text-right">Índice de ganancia</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2B38] text-xs font-mono tabular-nums">
              {state.top5.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-6 text-center font-sans text-[#6C7F93]">
                    Sin suficientes anuncios válidos en el libro para evaluar el Top 5.
                  </td>
                </tr>
              ) : (
                state.top5.map((row) => (
                  <tr
                    key={row.rank}
                    className={
                      row.selected
                        ? 'bg-sky-500/12 text-[#E6EDF5]'
                        : 'hover:bg-[#16202C]/60 text-[#9FB0C2]'
                    }
                  >
                    <td className="py-3 px-4 font-sans font-semibold">
                      <div className="flex items-center gap-2">
                        <span className="font-mono">#{row.rank}</span>
                        {row.selected && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-sky-300">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Elegido
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right text-emerald-400">{fmtPrice(row.sellPrice)}</td>
                    <td className="py-3 px-3 text-right text-sky-400">{fmtPrice(row.buyPrice)}</td>
                    <td className="py-3 px-3 text-right">{fmtNum(row.grossSpread)}</td>
                    <td
                      className={`py-3 px-3 text-right font-semibold ${
                        row.meetsTarget ? 'text-emerald-400' : row.netPerUsdt > 0 ? 'text-amber-400' : 'text-red-400'
                      }`}
                    >
                      {fmtNum(row.netPerUsdt)} VES
                    </td>
                    <td className="py-3 px-3 text-right">
                      {fmtVes(row.netPerTurnVes)} VES
                      <div className="text-[11px] text-[#6C7F93]">{fmtUsdt(row.netPerTurnUsdt)}</div>
                    </td>
                    <td className="py-3 px-3 text-right text-[#E6EDF5]">{fmtVes(row.tenTurnsVes)} VES</td>
                    <td className="py-3 px-3 text-right">{Math.round(row.velocityWeight * 100)}%</td>
                    <td className="py-3 px-4 text-right font-bold text-[#E6EDF5]">
                      {fmtNum(row.profitIndex, 0)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
