import React, { useState } from 'react';
import { Lock, Pause, Play, RefreshCw, RotateCcw, Unlock } from 'lucide-react';
import type { AppState, PlanLocks, StrategyProfile } from '../shared/types';
import { fmtNum, fmtTime, fmtUsdt, fmtVes, PROFILE_META } from '../client/format';

interface StrategyViewProps {
  state: AppState;
  busy: boolean;
  onUpdateInputs: (payload: {
    values?: Partial<AppState['inputs']>;
    locks?: Partial<PlanLocks>;
  }) => void;
  onToggleLoop: (paused: boolean) => void;
  onNextIteration: () => void;
  onReset: () => void;
}

const PROFILES: StrategyProfile[] = ['optimal_top5', 'aggressive', 'balanced', 'conservative'];
const INTERVAL_PRESETS = [5, 10, 15, 30, 60];

const VARIABLE_FIELDS: Array<{
  key: keyof PlanLocks;
  label: string;
  unit: string;
  step: number;
  max?: number;
}> = [
  { key: 'ticketVes', label: 'Ticket por vuelta', unit: 'VES', step: 1000 },
  { key: 'spreadTarget', label: 'Spread objetivo neto', unit: 'VES/USDT', step: 0.05, max: 100 },
  { key: 'feePct', label: 'Comisión Binance por lado', unit: '%', step: 0.01, max: 5 },
  { key: 'adMinVes', label: 'Límite mínimo del anuncio', unit: 'VES', step: 1000 },
  { key: 'adMaxVes', label: 'Límite máximo del anuncio', unit: 'VES', step: 1000 },
  { key: 'bufferMin', label: 'Colchón mínimo (si está activo)', unit: 'VES', step: 1000 },
];

export const StrategyView: React.FC<StrategyViewProps> = ({
  state,
  busy,
  onUpdateInputs,
  onToggleLoop,
  onNextIteration,
  onReset,
}) => {
  const [customInterval, setCustomInterval] = useState<string>(String(state.intervalSec));
  const [capDraft, setCapDraft] = useState<string>(
    state.inputs.sessionUsdtCap > 0 ? String(state.inputs.sessionUsdtCap) : ''
  );
  const [capDirty, setCapDirty] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const displayedCap = capDirty
    ? capDraft
    : state.inputs.sessionUsdtCap > 0
      ? String(state.inputs.sessionUsdtCap)
      : '';

  const applyCustomInterval = (e: React.FormEvent) => {
    e.preventDefault();
    const sec = Math.max(3, Math.min(300, Math.round(Number(customInterval) || 10)));
    setCustomInterval(String(sec));
    onUpdateInputs({ values: { intervalSec: sec } });
  };

  const applySessionCap = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = displayedCap.trim();
    const num = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(num) || num < 0) return;
    onUpdateInputs({ values: { sessionUsdtCap: num } });
    setCapDirty(false);
  };

  const handleFieldCommit = (key: keyof PlanLocks, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) return;
    onUpdateInputs({ values: { [key]: val }, locks: { [key]: true } });
  };

  return (
    <div className="space-y-6">
      {/* Top Grid: Strategy Profile + Iteration Cadence */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Strategy Profile Selector */}
        <section className="lg:col-span-7 bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF5]">Perfil de estrategia de libro</h2>
            <p className="mt-0.5 text-xs text-[#6C7F93]">
              Todos los perfiles excluyen tus propios anuncios, cebos de baja liquidez y #1 con salto anómalo.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {PROFILES.map((prof) => {
              const active = state.inputs.strategyProfile === prof;
              return (
                <button
                  key={prof}
                  type="button"
                  onClick={() => onUpdateInputs({ values: { strategyProfile: prof } })}
                  className={`text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                    active
                      ? 'border-sky-500/70 bg-sky-500/10'
                      : 'border-[#1F2B38] bg-[#0E151E] hover:border-[#2C3D4F]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-semibold ${active ? 'text-sky-300' : 'text-[#E6EDF5]'}`}>
                      {PROFILE_META[prof].label}
                    </span>
                    {active && <span className="text-[11px] font-medium text-sky-400">Activo</span>}
                  </div>
                  <p className="mt-1 text-xs text-[#9FB0C2] leading-relaxed">
                    {PROFILE_META[prof].desc}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Adjustable Iteration Interval (any value 3s-300s) + Instant Next Iteration */}
        <section className="lg:col-span-5 bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF5]">Ritmo de iteraciones</h2>
            <p className="mt-0.5 text-xs text-[#6C7F93]">
              Ajustá el tiempo libremente (3 s a 300 s) o dispará la siguiente iteración cuando quieras.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {INTERVAL_PRESETS.map((sec) => {
              const active = state.intervalSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => {
                    setCustomInterval(String(sec));
                    onUpdateInputs({ values: { intervalSec: sec } });
                  }}
                  className={`px-3 py-1.5 text-xs font-mono tabular-nums rounded border transition-colors cursor-pointer ${
                    active
                      ? 'border-sky-500 bg-sky-500/15 text-sky-300 font-semibold'
                      : 'border-[#2C3D4F] bg-[#0E151E] text-[#9FB0C2] hover:text-[#E6EDF5]'
                  }`}
                >
                  {sec}s
                </button>
              );
            })}
          </div>

          <form onSubmit={applyCustomInterval} className="flex items-center gap-2">
            <label htmlFor="custom-interval-sec" className="text-xs text-[#9FB0C2] whitespace-nowrap">
              Personalizado (s):
            </label>
            <input
              id="custom-interval-sec"
              type="number"
              min={3}
              max={300}
              value={customInterval}
              onChange={(e) => setCustomInterval(e.target.value)}
              className="w-24 bg-[#0B1016] border border-[#2C3D4F] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-xs text-[#E6EDF5] focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:border-sky-500/60 cursor-pointer"
            >
              Aplicar
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1F2B38]">
            <button
              type="button"
              onClick={onNextIteration}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              Siguiente iteración ahora
            </button>
            <button
              type="button"
              onClick={() => onToggleLoop(!state.autoLoopPaused)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:bg-[#1C2938] transition-colors cursor-pointer"
            >
              {state.autoLoopPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {state.autoLoopPaused ? 'Reanudar auto-ciclo' : 'Pausar auto-ciclo'}
            </button>
          </div>
        </section>
      </div>

      {/* Optional VES Buffer Toggle + AUTO/FIJO Variables */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#1F2B38]">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF5]">Variables del plan (AUTO / FIJO)</h2>
            <p className="text-xs text-[#6C7F93]">
              En AUTO cada variable se adapta al libro y tus saldos; pasala a FIJO si querés mantenerla manual.
            </p>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#9FB0C2] hover:text-[#E6EDF5] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restaurar automáticos
          </button>
        </div>

        {/* Optional Session Controls: VES Safety Buffer + Optional USDT Cap */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-md border border-[#1F2B38] bg-[#0E151E]">
            <div className="flex-1 min-w-[200px]">
              <div className="text-xs font-semibold text-[#E6EDF5]">
                Colchón mínimo de seguridad en VES (Opcional)
              </div>
              <p className="mt-0.5 text-xs text-[#9FB0C2]">
                Reserva ~20% de tus VES para evitar quedar en cero ante pagos lentos. Desactivado usa 100% libre
                (actual:{' '}
                <span className="font-mono tabular-nums text-[#E6EDF5]">
                  {state.inputs.bufferEnabled ? `${fmtVes(state.proposal.bufferMin)} VES` : '0 VES'}
                </span>
                ).
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={state.inputs.bufferEnabled}
              onClick={() => onUpdateInputs({ values: { bufferEnabled: !state.inputs.bufferEnabled } })}
              className={`px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                state.inputs.bufferEnabled
                  ? 'border-emerald-700/70 bg-emerald-950/50 text-emerald-300'
                  : 'border-[#2C3D4F] bg-[#16202C] text-[#9FB0C2]'
              }`}
            >
              {state.inputs.bufferEnabled ? 'Colchón: Activado' : 'Colchón: Desactivado'}
            </button>
          </div>

          <div className="flex flex-col justify-between gap-3 p-4 rounded-md border border-[#1F2B38] bg-[#0E151E]">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="strat-usdt-cap" className="text-xs font-semibold text-[#E6EDF5]">
                  Tope operativo USDT por jornada (Opcional)
                </label>
                <span className="text-[11px] font-mono tabular-nums text-emerald-400">
                  {state.balances.sessionUsdtCap > 0
                    ? `Máx. ${fmtNum(state.balances.sessionUsdtCap, 0)} de ${fmtUsdt(state.balances.fundingAvail)}`
                    : `Sin tope (${fmtUsdt(state.balances.fundingAvail)})`}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#9FB0C2]">
                Limitá cuántos USDT de tu billetera Funding operás hoy (dejalo en 0 o vacío para usar todo).
              </p>
            </div>
            <form onSubmit={applySessionCap} className="flex items-center gap-2">
              <input
                id="strat-usdt-cap"
                type="number"
                min={0}
                step="10"
                placeholder="0 = sin límite"
                value={displayedCap}
                onChange={(e) => {
                  setCapDraft(e.target.value);
                  setCapDirty(true);
                }}
                className="flex-1 bg-[#0B1016] border border-[#2C3D4F] rounded-md px-3 py-1.5 font-mono tabular-nums text-xs text-[#E6EDF5] placeholder:text-[#6C7F93] focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 text-xs font-semibold rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:border-sky-500/70 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                Aplicar
              </button>
              {state.inputs.sessionUsdtCap > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setCapDirty(false);
                    setCapDraft('');
                    onUpdateInputs({ values: { sessionUsdtCap: 0 } });
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#2C3D4F] text-[#9FB0C2] hover:text-[#E6EDF5] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Quitar tope
                </button>
              )}
            </form>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {VARIABLE_FIELDS.map((field) => {
            const isBufferOff = field.key === 'bufferMin' && !state.inputs.bufferEnabled;
            const locked = state.locks[field.key];
            const serverVal = state.inputs[field.key];
            const formattedServer =
              field.key === 'spreadTarget' || field.key === 'feePct'
                ? String(Math.round(Number(serverVal) * 100) / 100)
                : String(Math.round(Number(serverVal)));
            const inputVal = drafts[field.key] ?? formattedServer;

            return (
              <div
                key={field.key}
                className={`p-3.5 rounded-md border ${
                  locked
                    ? 'border-amber-700/60 bg-[#0E151E]'
                    : 'border-[#1F2B38] bg-[#0E151E]'
                } ${isBufferOff ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label htmlFor={`var-${field.key}`} className="text-xs font-medium text-[#E6EDF5]">
                    {field.label}
                  </label>
                  <button
                    type="button"
                    disabled={isBufferOff}
                    onClick={() => {
                      const nextLocked = !locked;
                      const payload: {
                        locks: Partial<PlanLocks>;
                        values?: Partial<AppState['inputs']>;
                      } = { locks: { [field.key]: nextLocked } };
                      if (nextLocked) {
                        const parsed = Number(inputVal);
                        if (Number.isFinite(parsed)) payload.values = { [field.key]: parsed };
                      } else {
                        setDrafts((prev) => {
                          const next = { ...prev };
                          delete next[field.key];
                          return next;
                        });
                      }
                      onUpdateInputs(payload);
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                      locked
                        ? 'border-amber-700/70 bg-amber-950/50 text-amber-300'
                        : 'border-[#2C3D4F] bg-[#121A24] text-[#9FB0C2] hover:text-[#E6EDF5]'
                    }`}
                  >
                    {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    {locked ? 'FIJO' : 'AUTO'}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    id={`var-${field.key}`}
                    type="number"
                    min={0}
                    max={field.max}
                    step={field.step}
                    disabled={!locked || isBufferOff}
                    value={inputVal}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    onBlur={(e) => {
                      if (locked) handleFieldCommit(field.key, e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && locked) {
                        handleFieldCommit(field.key, (e.target as HTMLInputElement).value);
                      }
                    }}
                    className="flex-1 bg-[#0B1016] border border-[#2C3D4F] rounded px-2.5 py-1.5 font-mono tabular-nums text-xs text-[#E6EDF5] disabled:text-[#9FB0C2] disabled:border-[#1F2B38] focus:outline-none focus:border-sky-500"
                  />
                  <span className="text-[11px] font-mono text-[#6C7F93] shrink-0">{field.unit}</span>
                </div>
                <p className="mt-1.5 text-[11px] text-[#6C7F93]">{state.auto[field.key]?.reason}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Dynamic Ticket Range Bands Opportunity Scanner */}
      {state.proposal.rangeBands.length > 0 && (
        <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1F2B38] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#E6EDF5]">
                Explorador dinámico de rangos de oportunidad
              </h2>
              <p className="text-xs text-[#6C7F93]">
                En cada iteración compara bandas de ticket en el libro (spread neto × rotación). Con límites en AUTO se
                adapta automáticamente al rango más rentable por lado.
              </p>
            </div>
            <span className="text-xs font-mono text-sky-400">
              Límites: {state.locks.adMinVes || state.locks.adMaxVes ? 'FIJO' : 'AUTO dinámico'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1F2B38] text-xs text-[#6C7F93]">
                  <th className="py-2.5 px-5 font-medium">Banda</th>
                  <th className="py-2.5 px-3 font-medium">Límites Venta</th>
                  <th className="py-2.5 px-3 font-medium">Límites Compra</th>
                  <th className="py-2.5 px-3 font-medium text-right">Neto / USDT</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actividad</th>
                  <th className="py-2.5 px-5 font-medium text-right">Índice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2B38] text-xs">
                {state.proposal.rangeBands.map((band) => (
                  <tr
                    key={band.id}
                    className={band.selected ? 'bg-sky-500/10' : 'hover:bg-[#16202C]/60'}
                  >
                    <td className="py-2.5 px-5 font-medium text-[#E6EDF5]">
                      {band.label}
                      {band.selected && (
                        <span className="ml-2 text-[11px] font-semibold text-sky-400">Óptima</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#9FB0C2]">
                      {fmtVes(band.sellMinVes)} – {fmtVes(band.sellMaxVes)} Bs.
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#9FB0C2]">
                      {fmtVes(band.buyMinVes)} – {fmtVes(band.buyMaxVes)} Bs.
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-400">
                      {band.netPerUsdt.toFixed(2)} Bs.
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#9FB0C2]">
                      ~{band.avgMonthOrders} órd/mes
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums font-semibold text-[#E6EDF5]">
                      {Math.round(band.opportunityScore).toLocaleString('es-VE')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Verification Audit Table */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1F2B38]">
          <h2 className="text-sm font-semibold text-[#E6EDF5]">Matriz de verificaciones del sistema</h2>
          <p className="text-xs text-[#6C7F93]">
            Cada condición del flujo se valida contra datos reales antes de operar o reactivar anuncios
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F2B38] text-xs text-[#6C7F93]">
                <th className="py-2.5 px-5 font-medium">Control</th>
                <th className="py-2.5 px-3 font-medium">Estado</th>
                <th className="py-2.5 px-3 font-medium">Dato verificado</th>
                <th className="py-2.5 px-5 font-medium text-right">Hora</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2B38] text-xs">
              {state.checks.map((c) => (
                <tr key={c.id} className="hover:bg-[#16202C]/60">
                  <td className="py-2.5 px-5 font-medium text-[#E6EDF5]">{c.label}</td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`font-semibold ${
                        c.ok ? 'text-emerald-400' : c.soft ? 'text-amber-400' : 'text-red-400'
                      }`}
                    >
                      {c.ok ? 'Verificado' : c.soft ? 'Aviso' : 'Pendiente'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-[#9FB0C2] font-mono tabular-nums">{c.detail}</td>
                  <td className="py-2.5 px-5 text-right font-mono tabular-nums text-[#6C7F93]">
                    {fmtTime(c.at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
