import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
} from 'lucide-react';
import type { AdSide, AppState, OperatingBankMode, WindDownTarget } from '../shared/types';
import { fmtNum, fmtPrice, fmtUsdt, fmtVes, parseAmount, PHASE_META, PROFILE_META } from '../client/format';
import { AdBlueprintCards } from './AdBlueprintCards';

const OPERATING_BANK_OPTIONS: Array<{ id: OperatingBankMode; label: string }> = [
  { id: 'BancoDeVenezuela', label: 'Banco de Venezuela (Predeterminado)' },
  { id: 'AUTO_BEST', label: 'Mejor selección auto (Compra y Venta)' },
  { id: 'PagoMovil', label: 'Pago Móvil' },
  { id: 'Banesco', label: 'Banesco' },
  { id: 'Mercantil', label: 'Mercantil' },
  { id: 'Provincial', label: 'BBVA Provincial' },
  { id: 'Bancamiga', label: 'Bancamiga' },
  { id: 'ALL', label: 'Mercado General (Todos los bancos)' },
];

interface CommandCenterProps {
  state: AppState;
  busy: boolean;
  onStartPlanner: () => void;
  onStopPlanner: () => void;
  onNextIteration: () => void;
  onEmergencyPause: () => void;
  onSetWindDown: (target: WindDownTarget) => void;
  onSetSessionUsdtCap: (cap: number) => void;
  onSetOperatingBank: (bank: OperatingBankMode) => void;
  onReconcileVes: (value: number) => void;
  onToggleAd: (side: AdSide, status: 1 | 3) => void;
  onTransfer: (direction: 'MAIN_FUNDING' | 'FUNDING_MAIN', amount: number) => Promise<boolean>;
  onVerifyAck: () => void;
  onDemoApply: () => void;
  onNavigate: (tab: 'command' | 'book' | 'strategy' | 'analytics' | 'api') => void;
}

const FLOW_STAGES = [
  '1. Saldos y Fiat',
  '2. Estrategia',
  '3. Crear anuncios',
  '4. Activar',
  '5. En ciclo',
  '6. Ajuste / Protección',
];

export const CommandCenter: React.FC<CommandCenterProps> = ({
  state,
  busy,
  onStartPlanner,
  onStopPlanner,
  onNextIteration,
  onEmergencyPause,
  onSetWindDown,
  onSetSessionUsdtCap,
  onSetOperatingBank,
  onReconcileVes,
  onToggleAd,
  onTransfer,
  onVerifyAck,
  onDemoApply,
  onNavigate,
}) => {
  const [vesInput, setVesInput] = useState<string>(String(Math.round(state.balances.ves || 0)));
  const [vesDirty, setVesDirty] = useState(false);
  const [vesPending, setVesPending] = useState<number | null>(null);
  const [vesError, setVesError] = useState<string | null>(null);
  const [capInput, setCapInput] = useState<string>(
    state.inputs.sessionUsdtCap > 0 ? String(state.inputs.sessionUsdtCap) : ''
  );
  const [capDirty, setCapDirty] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Spot <-> Funding transfer dialog state
  const [transferDir, setTransferDir] = useState<'MAIN_FUNDING' | 'FUNDING_MAIN'>('MAIN_FUNDING');
  const suggestedGap = Math.max(
    0,
    Math.min(state.balances.spotFree, Number((state.proposal.usdtNeed - state.balances.effectiveFundingAvail).toFixed(2)))
  );
  const [transferAmt, setTransferAmt] = useState<string>('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);

  const displayedVes = vesDirty
    ? vesInput
    : Math.round(state.balances.ves || 0).toLocaleString('es-VE');
  const displayedCap = capDirty
    ? capInput
    : state.inputs.sessionUsdtCap > 0
      ? String(state.inputs.sessionUsdtCap)
      : '';
  const phaseInfo = PHASE_META[state.phase];
  const p = state.proposal;
  const b = state.balances;

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  const handleVesSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseAmount(displayedVes);
    if (num == null || num < 0) {
      setVesError('Monto inválido. Escribí el total en Bs, por ejemplo 390.000 o 390000.');
      return;
    }
    setVesError(null);
    setVesInput(num.toLocaleString('es-VE'));
    setVesPending(num);
    onReconcileVes(num);
  };

  useEffect(() => {
    if (vesPending == null) return;
    if (Math.abs((state.balances.ves || 0) - vesPending) < 0.01) {
      setVesPending(null);
      setVesDirty(false);
    }
  }, [state.balances.ves, vesPending]);

  const handleCapSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = displayedCap.trim();
    const num = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(num) || num < 0) return;
    onSetSessionUsdtCap(num);
    setCapDirty(false);
  };

  const maxTransfer = transferDir === 'MAIN_FUNDING' ? b.spotFree : b.fundingFree;
  const effectiveTransferAmt = transferAmt !== '' ? transferAmt : suggestedGap > 0 ? suggestedGap.toFixed(2) : '';

  const handleConfirmTransfer = async () => {
    const val = Number(effectiveTransferAmt);
    if (!Number.isFinite(val) || val <= 0) return;
    setTransferBusy(true);
    const ok = await onTransfer(transferDir, val);
    setTransferBusy(false);
    if (ok) {
      setConfirmOpen(false);
      setTransferAmt('');
    }
  };

  const primaryStep = state.steps[0];
  const toneColor =
    phaseInfo.tone === 'ok'
      ? 'text-emerald-400'
      : phaseInfo.tone === 'warn'
        ? 'text-amber-400'
        : phaseInfo.tone === 'bad'
          ? 'text-red-400'
          : 'text-sky-400';

  return (
    <div className="space-y-6">
      {/* Flow Stepper */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1F2B38]">
          <div className="flex-1 min-w-[280px]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9FB0C2]">
              <span className={`font-semibold ${toneColor}`}>{phaseInfo.label}</span>
              <span aria-hidden="true">·</span>
              <span>Perfil: {PROFILE_META[state.inputs.strategyProfile].label}</span>
              <span aria-hidden="true">·</span>
              <span>Ancla libro: #{p.selectedRank}</span>
              <span aria-hidden="true">·</span>
              <span>
                {state.bankSelection.isCrossBank
                  ? `Bancos: V ${state.bankSelection.sellBankLabel} / C ${state.bankSelection.buyBankLabel}`
                  : `Banco: ${state.bankSelection.sellBankLabel}`}
              </span>
              {state.activeOrders.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-400 font-medium">
                    {state.activeOrders.length} orden(es) en curso
                  </span>
                </>
              )}
            </div>
            <h2 className="mt-1.5 text-lg font-semibold text-[#E6EDF5] leading-snug max-w-4xl">
              {state.headline}
            </h2>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {!state.plannerActive ? (
              <button
                type="button"
                onClick={onStartPlanner}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                Iniciar flujo y verificaciones
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onStopPlanner}
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:bg-[#1C2938] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Detener flujo
                </button>
                <button
                  type="button"
                  onClick={onEmergencyPause}
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md border border-red-900/80 bg-red-950/60 text-red-300 hover:bg-red-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Pausa de emergencia
                </button>
              </>
            )}
          </div>
        </div>

        {/* Controlled End-of-Session Wind-Down Strip (Visible when planner is active) */}
        {state.plannerActive && (
          <div className="py-3 border-b border-[#1F2B38] flex flex-wrap items-center justify-between gap-3">
            {state.windDownTarget === 'NONE' ? (
              <>
                <div className="text-xs text-[#9FB0C2]">
                  <span className="font-semibold text-[#E6EDF5]">Terminar jornada en la vuelta actual:</span>{' '}
                  pausa el lado contrario y cierra automáticamente al convertir el saldo restante.
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSetWindDown('USDT')}
                    disabled={busy}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-700/60 bg-emerald-950/35 text-emerald-300 hover:bg-emerald-950/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cerrar en USDT ($)
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetWindDown('VES')}
                    disabled={busy}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-sky-700/60 bg-sky-950/35 text-sky-300 hover:bg-sky-950/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cerrar en VES (Bs.)
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="text-xs text-amber-300 font-medium">
                  {state.windDownTarget === 'USDT'
                    ? 'Cierre controlado hacia USDT activo: anuncio de Venta pausado. Completando compras con los VES restantes para quedar en dólares.'
                    : 'Cierre controlado hacia VES activo: anuncio de Compra pausado. Vendiendo los USDT operativos restantes para quedar en bolívares.'}
                </div>
                <button
                  type="button"
                  onClick={() => onSetWindDown('NONE')}
                  disabled={busy}
                  className="px-3 py-1.5 text-xs font-semibold rounded-md border border-amber-700/70 bg-amber-950/50 text-amber-200 hover:bg-amber-950/80 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cancelar cierre
                </button>
              </>
            )}
          </div>
        )}

        {/* 6-Step Progress Bar */}
        <ol className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4" aria-label="Progreso del flujo">
          {FLOW_STAGES.map((label, idx) => {
            const isCurrent = idx === phaseInfo.stepIndex;
            const isDone = idx < phaseInfo.stepIndex && state.plannerActive;
            return (
              <li
                key={label}
                className={`px-3 py-2 rounded-md border text-xs transition-colors ${
                  isCurrent
                    ? 'border-sky-500/60 bg-sky-500/10 text-sky-200 font-semibold'
                    : isDone
                      ? 'border-emerald-900/70 bg-emerald-950/30 text-emerald-300'
                      : 'border-[#1F2B38] bg-[#0E151E] text-[#6C7F93]'
                }`}
              >
                {label}
              </li>
            );
          })}
        </ol>
      </section>

      {/* Primary KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <article className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-4">
          <div className="text-xs text-[#9FB0C2]">Propuesta Venta / Compra</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums text-xl font-semibold">
            <span className="text-emerald-400">{fmtPrice(p.sellPrice)}</span>
            <span className="text-[#6C7F93] text-sm">/</span>
            <span className="text-sky-400">{fmtPrice(p.buyPrice)}</span>
          </div>
          <div className="mt-1 text-xs text-[#6C7F93] font-mono tabular-nums">
            Bruto {fmtNum(p.grossSpread)} · Neto {fmtNum(p.netPerUsdt)} VES/USDT
          </div>
        </article>

        <article className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-4">
          <div className="text-xs text-[#9FB0C2]">Ganancia neta por vuelta</div>
          <div
            className={`mt-1.5 font-mono tabular-nums text-xl font-semibold ${
              p.netPerTurnVes > 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {fmtVes(p.netPerTurnVes)} VES
          </div>
          <div className="mt-1 text-xs text-[#6C7F93] font-mono tabular-nums">
            {fmtUsdt(p.netPerTurnUsdt)} · Índice {fmtNum(p.profitIndex, 0)}
          </div>
        </article>

        <article className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-4">
          <div className="text-xs text-[#9FB0C2]">Ticket y rango de anuncios</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#E6EDF5]">
            {fmtVes(p.ticket)} VES
          </div>
          <div className="mt-1 text-xs text-[#6C7F93] font-mono tabular-nums">
            Rango {fmtVes(p.adMin)} – {fmtVes(p.adMax)} VES
          </div>
        </article>

        <article className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-4">
          <div className="text-xs text-[#9FB0C2]">Equity total estimada</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#E6EDF5]">
            {fmtUsdt(b.equity)}
          </div>
          <div className="mt-1 text-xs text-[#6C7F93] font-mono tabular-nums">
            {fmtNum(b.totalUsdt)} USDT + {fmtVes(b.ves)} VES
          </div>
        </article>
      </section>

      {/* Side-by-Side Binance Ad Blueprint Cards (Single-glance diffs & copy) */}
      <AdBlueprintCards
        state={state}
        busy={busy}
        onToggleAd={onToggleAd}
        onNavigate={onNavigate}
      />

      {/* Main 2-column Operations Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Operator Guided Steps + Live Ads Control */}
        <div className="lg:col-span-7 space-y-6">
          {/* Guided Next Actions */}
          <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#1F2B38]">
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF5]">Instrucciones del flujo</h3>
                <p className="text-xs text-[#6C7F93]">
                  Cada ajuste se verifica contra el libro y Binance antes de avanzar
                </p>
              </div>
              <div className="flex items-center gap-2">
                {state.demo && (
                  <button
                    type="button"
                    onClick={onDemoApply}
                    disabled={busy}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Aplicar estrategia (Demo)
                  </button>
                )}
                {!state.ads.readable && (
                  <button
                    type="button"
                    onClick={onVerifyAck}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:bg-[#1C2938] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Confirmar ajustes manuales
                  </button>
                )}
                <button
                  type="button"
                  onClick={onNextIteration}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:bg-[#1C2938] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  Siguiente iteración
                </button>
              </div>
            </div>

            <ol className="divide-y divide-[#1F2B38]">
              {state.steps.length === 0 ? (
                <li className="px-5 py-5 text-sm text-[#9FB0C2]">
                  Sin acciones pendientes. El ciclo está al día.
                </li>
              ) : (
                state.steps.map((step) => {
                  const sevText =
                    step.severity === 'critical'
                      ? 'text-red-400'
                      : step.severity === 'warn'
                        ? 'text-amber-400'
                        : step.severity === 'ok'
                          ? 'text-emerald-400'
                          : 'text-sky-400';
                  const sevLabel =
                    step.severity === 'critical'
                      ? 'Crítico'
                      : step.severity === 'warn'
                        ? 'Ajuste'
                        : step.severity === 'ok'
                          ? 'Verificado'
                          : 'Acción';
                  return (
                    <li key={step.id + step.n} className="px-5 py-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono text-[#6C7F93]">0{step.n}</span>
                            <span aria-hidden="true" className="text-[#2C3D4F]">·</span>
                            <span className={`font-semibold ${sevText}`}>{sevLabel}</span>
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-[#E6EDF5]">
                            {step.title}
                          </div>
                          <p className="mt-0.5 text-xs text-[#9FB0C2] leading-relaxed">
                            {step.detail}
                          </p>
                        </div>
                      </div>

                      {step.copyValues && step.copyValues.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {step.copyValues.map((cv) => {
                            const key = `${step.id}-${cv.label}`;
                            const isCopied = copiedKey === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => copyText(key, cv.value)}
                                aria-label={`Copiar ${cv.label}: ${cv.value}`}
                                className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs rounded border border-[#2C3D4F] bg-[#0E151E] hover:border-sky-500/60 text-[#E6EDF5] transition-colors cursor-pointer"
                              >
                                <span className="text-[#6C7F93]">{cv.label}:</span>
                                <span className="font-mono tabular-nums font-semibold">{cv.value}</span>
                                {isCopied ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5 text-[#6C7F93]" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </li>
                  );
                })
              )}
            </ol>

            {primaryStep?.id === 'adsRead' && (
              <div className="px-5 py-3 border-t border-[#1F2B38] bg-[#0E151E] flex items-center justify-between gap-3">
                <span className="text-xs text-[#9FB0C2]">
                  Vinculá tu Apodo público de Binance P2P para detectar tus anuncios sin cookies.
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('api')}
                  className="text-xs font-semibold text-sky-400 hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Ir a Conexión API
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Right 5 cols: Fiat VES Input, Inventory Balance Thermometer, Spot <-> Funding Transfer */}
        <div className="lg:col-span-5 space-y-6">
          {/* Unified Panel: Operating Bank Selector, Fiat VES Balance & Optional USDT Cap */}
          <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
            {/* 1. Operating Bank / Best-Selection Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="cmd-operating-bank" className="text-sm font-semibold text-[#E6EDF5]">
                  Banco a operar y capital Fiat / USDT
                </label>
                <span className="text-[11px] font-mono text-sky-400">
                  {state.bankSelection.mode === 'AUTO_BEST' ? 'Auto óptimo' : 'Manual'}
                </span>
              </div>

              <select
                id="cmd-operating-bank"
                value={state.inputs.operatingBank}
                disabled={busy}
                onChange={(e) => onSetOperatingBank(e.target.value as OperatingBankMode)}
                className="w-full bg-[#0B1016] border border-[#2C3D4F] rounded-md px-3 py-2 text-xs font-medium text-[#E6EDF5] focus:outline-none focus:border-sky-500 cursor-pointer"
              >
                {OPERATING_BANK_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id} className="bg-[#0B1016] text-[#E6EDF5]">
                    {opt.label}
                  </option>
                ))}
              </select>

              {state.bankSelection.mode === 'AUTO_BEST' ? (
                <div className="rounded-md bg-[#0E151E] border border-sky-500/35 px-3 py-2 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-[#E6EDF5]">
                    <span>
                      Vender: <span className="text-rose-400">{state.bankSelection.sellBankLabel}</span>
                    </span>
                    <span>
                      Comprar: <span className="text-emerald-400">{state.bankSelection.buyBankLabel}</span>
                    </span>
                  </div>
                  <div className="text-[11px] text-[#9FB0C2]">{state.bankSelection.reason}</div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9FB0C2]">
                  <span>{state.bankSelection.reason}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSetOperatingBank('AUTO_BEST')}
                    className="font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Usar mejor selección
                  </button>
                </div>
              )}
            </div>

            {/* 2. Fiat VES Balance Input */}
            <div className="pt-3.5 border-t border-[#1F2B38] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="cmd-ves-input" className="text-xs font-semibold text-[#E6EDF5]">
                  Saldo Fiat en{' '}
                  {state.bankSelection.isCrossBank
                    ? 'bancos operativos (VES)'
                    : state.bankSelection.sellBankLabel}
                </label>
                <span className="text-[11px] text-[#6C7F93]">Dato manual</span>
              </div>
              <form onSubmit={handleVesSubmit} className="flex items-center gap-2">
                <input
                  id="cmd-ves-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={displayedVes}
                  onChange={(e) => {
                    setVesInput(e.target.value);
                    setVesDirty(true);
                    setVesError(null);
                  }}
                  aria-invalid={Boolean(vesError)}
                  aria-describedby={vesError ? 'cmd-ves-error' : undefined}
                  placeholder="Ej: 390.000"
                  className={`flex-1 bg-[#0B1016] border rounded-md px-3 py-2 font-mono tabular-nums text-sm text-[#E6EDF5] placeholder:text-[#6C7F93] focus:outline-none ${
                    vesError ? 'border-rose-500/70 focus:border-rose-400' : 'border-[#2C3D4F] focus:border-sky-500'
                  }`}
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md bg-[#16202C] border border-[#2C3D4F] text-[#E6EDF5] hover:border-sky-500/70 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Reconciliar VES
                </button>
              </form>
              {vesError ? (
                <p id="cmd-ves-error" className="text-[11px] text-rose-400">
                  {vesError}
                </p>
              ) : (
                <p className="text-[11px] text-[#6C7F93]">
                  Total real en BDV. Acepta 390.000 o 390000. Pulsá Reconciliar VES o Enter.
                </p>
              )}
            </div>

            {/* 3. Optional Session USDT Cap Input (Right inside the same panel!) */}
            <div className="pt-3.5 border-t border-[#1F2B38] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="cmd-usdt-cap-input" className="text-xs font-semibold text-[#E6EDF5]">
                  Tope USDT para la jornada (Opcional)
                </label>
                {b.sessionUsdtCap > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCapDirty(false);
                      setCapInput('');
                      onSetSessionUsdtCap(0);
                    }}
                    disabled={busy}
                    className="text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    Sin tope
                  </button>
                ) : (
                  <span className="text-[11px] font-mono tabular-nums text-[#6C7F93]">
                    Disp. {fmtUsdt(b.fundingAvail)}
                  </span>
                )}
              </div>
              <form onSubmit={handleCapSubmit} className="flex items-center gap-2">
                <input
                  id="cmd-usdt-cap-input"
                  type="number"
                  min={0}
                  step="10"
                  placeholder="Sin límite (usa todo Funding)"
                  value={displayedCap}
                  onChange={(e) => {
                    setCapInput(e.target.value);
                    setCapDirty(true);
                  }}
                  className="flex-1 bg-[#0B1016] border border-[#2C3D4F] rounded-md px-3 py-2 font-mono tabular-nums text-sm text-[#E6EDF5] placeholder:text-[#6C7F93] focus:outline-none focus:border-sky-500"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3.5 py-2 text-xs font-semibold rounded-md bg-[#16202C] border border-[#2C3D4F] text-[#E6EDF5] hover:border-sky-500/70 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Aplicar tope
                </button>
              </form>
              <p className="text-[11px] text-[#6C7F93]">
                {b.sessionUsdtCap > 0
                  ? `Operando máximo ${fmtUsdt(b.effectiveFundingAvail)} de ${fmtUsdt(b.fundingAvail)} en Funding.`
                  : 'Vacío o 0 usa todo el USDT disponible en Funding.'}
              </p>
            </div>
          </section>

          {/* Inventory Balance Thermometer (USDT vs VES + Optional Buffer) */}
          <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#E6EDF5]">Equilibrio de inventario</h3>
              <span className="text-xs font-mono tabular-nums text-[#9FB0C2]">
                {fmtNum(b.usdtSharePct, 0)}% USDT / {fmtNum(b.vesSharePct, 0)}% VES
              </span>
            </div>

            <div className="h-2.5 w-full rounded-sm bg-[#0B1016] overflow-hidden flex border border-[#1F2B38]">
              <div
                className="h-full bg-emerald-500/80 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, b.usdtSharePct))}%` }}
                title={`USDT: ${fmtNum(b.usdtSharePct, 1)}%`}
              />
              <div
                className="h-full bg-sky-500/80 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, b.vesSharePct))}%` }}
                title={`VES: ${fmtNum(b.vesSharePct, 1)}%`}
              />
            </div>

            <div className="divide-y divide-[#1F2B38] text-xs">
              <div className="py-2 flex items-center justify-between">
                <span className="text-[#9FB0C2]">Funding libre (P2P)</span>
                <span className="font-mono tabular-nums font-medium text-[#E6EDF5]">{fmtUsdt(b.fundingFree)}</span>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-[#9FB0C2]">Funding congelado (en órdenes/anuncios)</span>
                <span className="font-mono tabular-nums text-[#9FB0C2]">{fmtUsdt(b.fundingFreeze)}</span>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-[#9FB0C2]">Spot USDT disponible</span>
                <span className="font-mono tabular-nums font-medium text-[#E6EDF5]">{fmtUsdt(b.spotFree)}</span>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-[#9FB0C2]">VES en banco</span>
                <span className="font-mono tabular-nums font-medium text-sky-300">{fmtVes(b.ves)} VES</span>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-[#9FB0C2]">
                  Colchón mínimo ({b.bufferEnabled ? 'Activo' : 'Desactivado'})
                </span>
                <span className="font-mono tabular-nums text-[#9FB0C2]">
                  {b.bufferEnabled ? `${fmtVes(b.bufferMin)} VES` : '0 VES (100% libre)'}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-[#9FB0C2]">Capital USDT operativo</span>
                <span className="font-mono tabular-nums font-medium text-emerald-400">
                  {b.sessionUsdtCap > 0
                    ? `${fmtUsdt(b.effectiveFundingAvail)} (tope ${fmtNum(b.sessionUsdtCap, 0)})`
                    : `${fmtUsdt(b.fundingAvail)} (sin tope)`}
                </span>
              </div>
            </div>
          </section>

          {/* Spot <-> Funding Universal Transfer Utility */}
          <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-[#E6EDF5]">Transferencia Spot ↔ Funding</h3>
              </div>
              <span className="text-xs text-[#6C7F93]">Universal Transfer</span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-md bg-[#0B1016] border border-[#1F2B38]">
              <button
                type="button"
                onClick={() => {
                  setTransferDir('MAIN_FUNDING');
                  setTransferAmt('');
                }}
                className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer ${
                  transferDir === 'MAIN_FUNDING'
                    ? 'bg-[#16202C] text-[#E6EDF5]'
                    : 'text-[#6C7F93] hover:text-[#9FB0C2]'
                }`}
              >
                Spot → Funding
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransferDir('FUNDING_MAIN');
                  setTransferAmt('');
                }}
                className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer ${
                  transferDir === 'FUNDING_MAIN'
                    ? 'bg-[#16202C] text-[#E6EDF5]'
                    : 'text-[#6C7F93] hover:text-[#9FB0C2]'
                }`}
              >
                Funding → Spot
              </button>
            </div>

            <div className="flex items-center justify-between text-xs text-[#6C7F93]">
              <span>Disponible origen:</span>
              <button
                type="button"
                onClick={() => setTransferAmt(maxTransfer.toFixed(2))}
                className="font-mono tabular-nums text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                Máx {fmtUsdt(maxTransfer)}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="transfer-usdt-input" className="sr-only">
                Monto USDT a transferir
              </label>
              <input
                id="transfer-usdt-input"
                type="number"
                min={0}
                step="0.01"
                placeholder="Monto USDT"
                value={effectiveTransferAmt}
                onChange={(e) => setTransferAmt(e.target.value)}
                className="flex-1 bg-[#0B1016] border border-[#2C3D4F] rounded-md px-3 py-2 font-mono tabular-nums text-sm text-[#E6EDF5] focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                disabled={!Number(effectiveTransferAmt) || Number(effectiveTransferAmt) <= 0}
                onClick={() => setConfirmOpen(true)}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-[#16202C] border border-sky-500/50 text-sky-300 hover:bg-sky-500/15 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Transferir
              </button>
            </div>

            {!state.demo && !state.account.restrictions.enableUniversalTransfer && (
              <p className="text-[11px] text-amber-400">
                Requiere habilitar «Permits Universal Transfer» en tu API Key de Binance.
              </p>
            )}
          </section>
        </div>
      </div>

      {/* Explicit Confirmation Modal for Spot <-> Funding Transfer */}
      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="transfer-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-md bg-[#121A24] border border-[#2C3D4F] rounded-lg p-6 space-y-4">
            <h3 id="transfer-dialog-title" className="text-base font-semibold text-[#E6EDF5]">
              Confirmar transferencia interna
            </h3>
            <p className="text-sm text-[#9FB0C2]">
              Vas a mover{' '}
              <span className="font-mono tabular-nums font-semibold text-[#E6EDF5]">
                {fmtUsdt(Number(effectiveTransferAmt))}
              </span>{' '}
              de{' '}
              <span className="font-semibold text-[#E6EDF5]">
                {transferDir === 'MAIN_FUNDING' ? 'Spot a Funding' : 'Funding a Spot'}
              </span>
              . Este movimiento se registra como transferencia interna y no altera tu P&amp;L.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                disabled={transferBusy}
                className="px-4 py-2 text-xs font-medium rounded-md border border-[#2C3D4F] bg-transparent text-[#9FB0C2] hover:text-[#E6EDF5] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmTransfer}
                disabled={transferBusy}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
              >
                {transferBusy ? 'Transfiriendo...' : 'Confirmar transferencia'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
