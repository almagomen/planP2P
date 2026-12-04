import React, { useState } from 'react';
import { Check, Copy, Pause, Play } from 'lucide-react';
import type { AdIssue, AdSide, AppState, OwnAd } from '../shared/types';
import { fmtNum, fmtPrice, fmtVes, PROFILE_META } from '../client/format';
import { copyNumber } from '../shared/format';

interface AdBlueprintCardsProps {
  state: AppState;
  busy: boolean;
  onToggleAd: (side: AdSide, status: 1 | 3) => void;
  onNavigate: (tab: 'command' | 'book' | 'strategy' | 'analytics' | 'api') => void;
}

interface SideCardConfig {
  side: AdSide;
  indexLabel: string;
  tabTitle: string;
  titleColor: string;
  ad: OwnAd | null;
  issues: AdIssue[];
  targetPrice: number | null;
  targetUsdt: number;
  targetMinVes: number;
  targetMaxVes: number;
  estRank: number;
  vsTopVes: number;
  paymentMethodLabel: string;
}

const PRICE_TOL = 0.05;
const LIMIT_TOL = 1000;

export const AdBlueprintCards: React.FC<AdBlueprintCardsProps> = ({
  state,
  busy,
  onToggleAd,
  onNavigate,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const p = state.proposal;
  const canDirectToggle = state.demo || state.adControlMode === 'sapi_merchant';

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  const cards: SideCardConfig[] = [
    {
      side: 'SELL',
      indexLabel: 'Anuncio 1 · Paso 1 y 2 en Binance',
      tabTitle: 'Pestaña: Quiero vender',
      titleColor: 'text-rose-400',
      ad: state.ads.sellAd,
      issues: state.ads.sellIssues,
      targetPrice: p.sellPrice,
      targetUsdt: p.sellAdUsdt,
      targetMinVes: p.sellMinVes,
      targetMaxVes: p.sellMaxVes,
      estRank: p.sellRankEst,
      vsTopVes: p.sellVsTopVes,
      paymentMethodLabel: state.bankSelection.sellBankLabel,
    },
    {
      side: 'BUY',
      indexLabel: 'Anuncio 2 · Paso 1 y 2 en Binance',
      tabTitle: 'Pestaña: Quiero comprar',
      titleColor: 'text-emerald-400',
      ad: state.ads.buyAd,
      issues: state.ads.buyIssues,
      targetPrice: p.buyPrice,
      targetUsdt: p.buyAdUsdt,
      targetMinVes: p.buyMinVes,
      targetMaxVes: p.buyMaxVes,
      estRank: p.buyRankEst,
      vsTopVes: p.buyVsTopVes,
      paymentMethodLabel: state.bankSelection.buyBankLabel,
    },
  ];

  const netPositive = (p.netPerUsdt ?? 0) > 0;
  const bandLabel = p.activeRangeBand?.label ?? 'Automático';
  const limitsMode = state.locks.adMinVes || state.locks.adMaxVes ? 'FIJO' : 'AUTO';

  return (
    <section
      aria-label="Tarjetas de anuncios Binance P2P"
      className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden"
    >
      {/* Top 2-Column Side-by-Side Binance Ad Blueprints */}
      <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#1F2B38]">
        {cards.map((c) => {
          const ad = c.ad;
          const isOnline = ad?.status === 1;
          const blockedByWindDown =
            (c.side === 'SELL' && state.windDownTarget === 'USDT') ||
            (c.side === 'BUY' && state.windDownTarget === 'VES');
          const priceDiff = ad && c.targetPrice != null ? c.targetPrice - ad.price : 0;
          const priceNeedsChange =
            !blockedByWindDown && ad != null && c.targetPrice != null && Math.abs(priceDiff) > PRICE_TOL;
          const minNeedsChange = !blockedByWindDown && ad != null && Math.abs(ad.minVes - c.targetMinVes) > LIMIT_TOL;
          const maxNeedsChange = !blockedByWindDown && ad != null && Math.abs(ad.maxVes - c.targetMaxVes) > LIMIT_TOL;
          const usdtNeedsChange =
            !blockedByWindDown && ad != null && c.targetUsdt > 0 && ad.surplus + 0.5 < c.targetUsdt;

          const pendingChangesCount =
            (priceNeedsChange ? 1 : 0) +
            (minNeedsChange ? 1 : 0) +
            (maxNeedsChange ? 1 : 0) +
            (usdtNeedsChange ? 1 : 0);

          const statusSummary = blockedByWindDown
            ? {
                text: `Pausar · Cierre controlado hacia ${state.windDownTarget}`,
                tone: 'text-amber-400',
              }
            : !ad
              ? { text: 'Sin crear en Binance · usar estos valores', tone: 'text-sky-400' }
              : pendingChangesCount > 0
                ? {
                    text: `${isOnline ? 'Online' : 'Offline'} · ${pendingChangesCount} cambio${pendingChangesCount > 1 ? 's' : ''} por aplicar`,
                    tone: 'text-amber-400',
                  }
                : !isOnline
                  ? { text: 'Offline (Pausado) · parámetros al día', tone: 'text-amber-400' }
                  : {
                      text: `Online${ad.bookRank ? ` (#${ad.bookRank})` : ''} · Sincronizado`,
                      tone: 'text-emerald-400',
                    };

          const vsTopFormatted = `${c.vsTopVes >= 0 ? '+' : ''}${c.vsTopVes.toFixed(2)} Bs. vs Top`;
          const priceStr = c.targetPrice != null ? copyNumber(c.targetPrice) : '';

          return (
            <div
              key={c.side}
              className={`p-5 flex flex-col justify-between gap-5 transition-opacity ${
                blockedByWindDown ? 'opacity-65' : ''
              }`}
            >
              {/* Card Header */}
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-[#1F2B38]">
                  <div className="min-w-0">
                    <div className="text-xs text-[#6C7F93]">{c.indexLabel}</div>
                    <h3 className={`mt-0.5 text-base font-bold tracking-tight ${c.titleColor}`}>
                      {c.tabTitle}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className={`font-medium ${statusSummary.tone}`}>{statusSummary.text}</span>
                      {ad?.manualChangeDetected && (
                        <>
                          <span aria-hidden="true" className="text-[#2C3D4F]">·</span>
                          <span className="text-amber-400">Editado manual</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-xs font-mono tabular-nums text-[#E6EDF5]">
                      Puesto est. #{c.estRank}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#6C7F93]">
                      {vsTopFormatted}
                    </div>
                    {ad && canDirectToggle && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => onToggleAd(c.side, isOnline ? 3 : 1)}
                          disabled={busy}
                          aria-label={isOnline ? `Pausar anuncio ${c.side}` : `Activar anuncio ${c.side}`}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isOnline
                              ? 'border-amber-700/60 bg-amber-950/40 text-amber-300 hover:bg-amber-950/70'
                              : 'border-emerald-700/60 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-950/70'
                          }`}
                        >
                          {isOnline ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                          {isOnline ? 'Pausar' : 'Activar'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Step 1: Type & Fixed Price */}
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-[#9FB0C2]">
                    1. Establecer tipo y precio
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#6C7F93]">Activo / Fiat</span>
                    <span className="font-mono font-medium text-[#E6EDF5]">USDT / VES · Tipo: Fijo</span>
                  </div>

                  <div
                    className={`rounded-md bg-[#0B1016] border px-4 py-3 transition-colors ${
                      priceNeedsChange ? 'border-amber-500/60' : 'border-[#1F2B38]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] text-[#6C7F93]">Precio Fijo (Bs.)</div>
                        <div className="mt-0.5 text-2xl font-mono tabular-nums font-bold text-[#E6EDF5]">
                          {fmtPrice(c.targetPrice)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!priceStr}
                        onClick={() => copyText(`${c.side}-price`, priceStr)}
                        aria-label={`Copiar precio ${c.side === 'SELL' ? 'venta' : 'compra'}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:border-sky-500/70 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {copiedKey === `${c.side}-price` ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-[#9FB0C2]" />
                            Copiar
                          </>
                        )}
                      </button>
                    </div>

                    {/* Single-glance live diff vs Binance */}
                    <div className="mt-2 pt-2 border-t border-[#1F2B38] text-[11px] font-mono tabular-nums">
                      {blockedByWindDown ? (
                        <span className="text-amber-400">
                          Lado pausado durante cierre hacia {state.windDownTarget} · no publicar este lado
                        </span>
                      ) : !ad ? (
                        <span className="text-[#9FB0C2]">Nuevo anuncio · fijar en {fmtPrice(c.targetPrice)} Bs.</span>
                      ) : priceNeedsChange ? (
                        <span className="text-amber-400">
                          Actual: {fmtPrice(ad.price)} Bs. → Cambiar ({priceDiff > 0 ? '+' : ''}
                          {priceDiff.toFixed(2)} Bs.)
                        </span>
                      ) : (
                        <span className="text-emerald-400">
                          Actual: {fmtPrice(ad.price)} Bs. · Coincide con Binance
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Step 2: Total Amount, Side Limits & Payment Method */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#9FB0C2]">
                    2. Importe total y método de pago
                  </div>
                  <div className="divide-y divide-[#1F2B38] text-xs">
                    {/* Quantity */}
                    <div className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-[#6C7F93]">Cantidad total a publicar</span>
                        {usdtNeedsChange && ad && (
                          <div className="text-[11px] font-mono tabular-nums text-amber-400">
                            Actual: {fmtNum(ad.surplus)} USDT → Subir
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono tabular-nums font-semibold ${
                            usdtNeedsChange ? 'text-amber-300' : 'text-[#E6EDF5]'
                          }`}
                        >
                          {fmtNum(c.targetUsdt)} USDT
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(`${c.side}-usdt`, copyNumber(c.targetUsdt))}
                          aria-label={`Copiar cantidad ${c.side === 'SELL' ? 'venta' : 'compra'}`}
                          className="text-[11px] font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
                        >
                          {copiedKey === `${c.side}-usdt` ? 'Copiado' : 'Copiar'}
                        </button>
                      </div>
                    </div>

                    {/* Min Limit */}
                    <div className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-[#6C7F93]">Límite mínimo por orden</span>
                        {minNeedsChange && ad && (
                          <div className="text-[11px] font-mono tabular-nums text-amber-400">
                            Actual: {fmtVes(ad.minVes)} Bs. → Ajustar
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono tabular-nums font-semibold ${
                            minNeedsChange ? 'text-amber-300' : 'text-[#E6EDF5]'
                          }`}
                        >
                          {fmtVes(c.targetMinVes)} Bs.
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(`${c.side}-min`, copyNumber(Math.round(c.targetMinVes), 0))}
                          aria-label={`Copiar mínimo ${c.side === 'SELL' ? 'venta' : 'compra'}`}
                          className="text-[11px] font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
                        >
                          {copiedKey === `${c.side}-min` ? 'Copiado' : 'Copiar'}
                        </button>
                      </div>
                    </div>

                    {/* Max Limit */}
                    <div className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-[#6C7F93]">Límite máximo por orden</span>
                        {maxNeedsChange && ad && (
                          <div className="text-[11px] font-mono tabular-nums text-amber-400">
                            Actual: {fmtVes(ad.maxVes)} Bs. → Ajustar
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono tabular-nums font-semibold ${
                            maxNeedsChange ? 'text-amber-300' : 'text-[#E6EDF5]'
                          }`}
                        >
                          {fmtVes(c.targetMaxVes)} Bs.
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(`${c.side}-max`, copyNumber(Math.round(c.targetMaxVes), 0))}
                          aria-label={`Copiar máximo ${c.side === 'SELL' ? 'venta' : 'compra'}`}
                          className="text-[11px] font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
                        >
                          {copiedKey === `${c.side}-max` ? 'Copiado' : 'Copiar'}
                        </button>
                      </div>
                    </div>

                    {/* Payment Method */}
                    <div className="py-2 flex items-center justify-between gap-2">
                      <span className="text-[#6C7F93]">Método de pago</span>
                      <span className="text-[#E6EDF5] font-medium text-right">
                        {c.paymentMethodLabel}
                        {state.bankSelection.mode === 'AUTO_BEST' ? ' (Óptimo)' : ''}
                      </span>
                    </div>

                    {/* Time Limit */}
                    <div className="py-2 flex items-center justify-between gap-2">
                      <span className="text-[#6C7F93]">Límite de tiempo de pago</span>
                      <span className="font-mono tabular-nums text-[#E6EDF5] font-medium">15 min</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom 4-Column Economics & Dynamic Band Summary Strip */}
      <div className="border-t border-[#1F2B38] bg-[#0E151E] px-5 py-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <div className="text-[11px] text-[#6C7F93]">Spread total (bruto)</div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-[#E6EDF5]">
              {fmtNum(p.grossSpreadPct)}% ({fmtNum(p.grossSpread)} Bs.)
            </div>
          </div>

          <div>
            <div className="text-[11px] text-[#6C7F93]">Margen neto por vuelta</div>
            <div
              className={`mt-1 font-mono tabular-nums text-sm font-semibold ${
                netPositive ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {p.netMarginPct >= 0 ? '+' : ''}
              {fmtNum(p.netMarginPct)}% ({p.netPerTurnUsdt >= 0 ? '+' : ''}${fmtNum(p.netPerTurnUsdt)})
            </div>
          </div>

          <div>
            <div className="text-[11px] text-[#6C7F93]">Proyección (4 vueltas/día)</div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-[#E6EDF5]">
              {state.projection.fourTurnsUsdt >= 0 ? '+' : ''}${fmtNum(state.projection.fourTurnsUsdt)} USD{' '}
              <span className="text-xs font-normal text-[#6C7F93]">
                ({fmtVes(state.projection.fourTurnsVes)} Bs.)
              </span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#6C7F93]">
                Banda ({limitsMode}) · {PROFILE_META[state.inputs.strategyProfile].label}
              </span>
              <button
                type="button"
                onClick={() => onNavigate('strategy')}
                className="text-[11px] font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Ajustar
              </button>
            </div>
            <div className="mt-1 font-mono tabular-nums text-xs font-medium text-[#E6EDF5] truncate">
              {bandLabel} · Com. {fmtNum(state.fees.feePct)}% · Colchón{' '}
              {p.bufferEnabled ? `${fmtVes(p.bufferMin)} Bs.` : '0%'}
            </div>
          </div>
        </div>

        {p.rangeOpportunityNote && (
          <div className="mt-3 pt-3 border-t border-[#1F2B38] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-sky-300">{p.rangeOpportunityNote}</span>
            <button
              type="button"
              onClick={() => onNavigate('book')}
              className="text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ver Libro P2P
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
