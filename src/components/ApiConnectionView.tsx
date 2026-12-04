import React, { useState } from 'react';
import { CheckCircle2, FlaskConical, KeyRound, ShieldCheck, XCircle } from 'lucide-react';
import type { AppState } from '../shared/types';
import { fmtNum } from '../client/format';

interface ApiConnectionViewProps {
  state: AppState;
  busy: boolean;
  onSwitchMode: (demo: boolean) => void;
  onSaveCredentials: (payload: {
    apiKey?: string;
    apiSecret?: string;
    p2pNickname?: string;
    clear?: boolean;
  }) => Promise<Record<string, unknown> | null>;
  onTestCredentials: () => Promise<Record<string, unknown> | null>;
  onDemoSimulate: (action: string) => void;
}

export const ApiConnectionView: React.FC<ApiConnectionViewProps> = ({
  state,
  busy,
  onSwitchMode,
  onSaveCredentials,
  onTestCredentials,
  onDemoSimulate,
}) => {
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [nickname, setNickname] = useState(state.credentials.p2pNickname || '');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const formatTestSummary = (res: Record<string, unknown> | null) => {
    if (!res) return null;
    if (res.demo) return 'Modo Demo activo: saldos y permisos simulados.';
    const spot = res.spot as { ok?: boolean; free?: number; error?: string } | undefined;
    const funding = res.funding as { ok?: boolean; free?: number; freeze?: number; error?: string } | undefined;
    const c2c = res.c2c as { ok?: boolean; count?: number; error?: string } | undefined;
    const sapiAds = res.sapiAds as { ok?: boolean; count?: number; error?: string } | undefined;
    return [
      `Spot: ${spot?.ok ? `OK (${fmtNum(spot.free)} USDT libre)` : spot?.error || 'Error'}`,
      `Funding: ${funding?.ok ? `OK (${fmtNum(funding.free)} libre / ${fmtNum(funding.freeze)} congelado)` : funding?.error || 'Error'}`,
      `Historial C2C: ${c2c?.ok ? `OK (${c2c.count} órdenes)` : c2c?.error || 'Error'}`,
      `Anuncios SAPI: ${sapiAds?.ok ? `OK (${sapiAds.count} anuncios)` : sapiAds?.error || 'Solo Comerciantes Verificados (usá Apodo público)'}`,
    ].join('\n');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const out = await onSaveCredentials({
      apiKey: apiKey.trim() || undefined,
      apiSecret: apiSecret.trim() || undefined,
      p2pNickname: nickname.trim(),
    });
    setSaving(false);
    setApiKey('');
    setApiSecret('');
    if (out && 'test' in out) {
      setTestResult(formatTestSummary((out.test as Record<string, unknown>) || null));
    }
  };

  const handleTest = async () => {
    setSaving(true);
    const out = await onTestCredentials();
    setSaving(false);
    setTestResult(formatTestSummary(out));
  };

  const r = state.account.restrictions;

  return (
    <div className="space-y-6">
      {/* Mode Switcher */}
      <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[#E6EDF5]">Modo de operación</h2>
          <p className="text-xs text-[#9FB0C2]">
            Alterná entre Modo Demo (datos aislados con simulador de órdenes) y Modo Real conectado a la API oficial de Binance.
          </p>
        </div>
        <div
          role="group"
          aria-label="Seleccionar modo de operación"
          className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0B1016] border border-[#1F2B38]"
        >
          <button
            type="button"
            onClick={() => onSwitchMode(true)}
            disabled={busy}
            className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              state.demo ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-[#9FB0C2] hover:text-[#E6EDF5]'
            }`}
          >
            Modo Demo
          </button>
          <button
            type="button"
            onClick={() => onSwitchMode(false)}
            disabled={busy}
            className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              !state.demo ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-[#9FB0C2] hover:text-[#E6EDF5]'
            }`}
          >
            Modo Real (Binance API)
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Official Binance API Credentials Form (ZERO cookies!) */}
        <section className="lg:col-span-7 bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-[#E6EDF5]">
                  Credenciales oficiales de Binance API
                </h3>
              </div>
              <p className="mt-1 text-xs text-[#9FB0C2]">
                100% compatible con los términos de Binance: solo usa la API oficial firmada y el libro público. No
                solicita ni utiliza cookies privadas de sesión.
              </p>
            </div>
            <span className="text-xs font-mono text-[#6C7F93] shrink-0">
              {state.credentials.hasKey && state.credentials.hasSecret ? 'Guardadas' : 'Sin configurar'}
            </span>
          </div>

          <form onSubmit={handleSave} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="binance-api-key" className="block text-xs text-[#9FB0C2] mb-1">
                  API Key (solo servidor)
                </label>
                <input
                  id="binance-api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={state.credentials.hasKey ? 'Guardada (vacío = mantener)' : 'Pegá tu API Key'}
                  className="w-full bg-[#0B1016] border border-[#2C3D4F] rounded-md px-3 py-2 font-mono text-xs text-[#E6EDF5] focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label htmlFor="binance-api-secret" className="block text-xs text-[#9FB0C2] mb-1">
                  API Secret (solo servidor)
                </label>
                <input
                  id="binance-api-secret"
                  type="password"
                  autoComplete="off"
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  placeholder={state.credentials.hasSecret ? 'Guardado (vacío = mantener)' : 'Pegá tu API Secret'}
                  className="w-full bg-[#0B1016] border border-[#2C3D4F] rounded-md px-3 py-2 font-mono text-xs text-[#E6EDF5] focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="binance-p2p-nick" className="block text-xs text-[#9FB0C2] mb-1">
                Apodo público de Binance P2P (opcional, recomendado para cuentas regulares)
              </label>
              <input
                id="binance-p2p-nick"
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Ej. MiAliasBDV — sirve para ubicar tus anuncios en el libro público sin cookies"
                className="w-full bg-[#0B1016] border border-[#2C3D4F] rounded-md px-3 py-2 text-xs text-[#E6EDF5] focus:outline-none focus:border-sky-500"
              />
              <p className="mt-1 text-[11px] text-[#6C7F93]">
                Con tu apodo público la app detecta automáticamente cuándo activás, pausás o editás tus anuncios manualmente en Binance y evita competir contra ellos.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Guardando...' : 'Guardar y probar conexión'}
              </button>
              <button
                type="button"
                onClick={handleTest}
                disabled={saving}
                className="px-3.5 py-2 text-xs font-medium rounded-md border border-[#2C3D4F] bg-[#16202C] text-[#E6EDF5] hover:bg-[#1C2938] cursor-pointer"
              >
                Probar ahora
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onSaveCredentials({ clear: true });
                  setNickname('');
                  setTestResult(null);
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-md border border-red-900/70 bg-transparent text-red-300 hover:bg-red-950/40 cursor-pointer"
              >
                Borrar claves
              </button>
            </div>
          </form>

          {testResult && (
            <pre className="p-3 rounded-md bg-[#0B1016] border border-[#1F2B38] font-mono text-[11px] text-[#9FB0C2] whitespace-pre-wrap">
              {testResult}
            </pre>
          )}
        </section>

        {/* Live API Permissions Inspector & Multi-Wallet Utility */}
        <section className="lg:col-span-5 space-y-6">
          <div className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-[#E6EDF5]">
                Inspector de permisos API (cuenta regular)
              </h3>
            </div>
            <p className="text-xs text-[#6C7F93]">
              Leído desde <span className="font-mono">/sapi/v1/account/apiRestrictions</span>. Nunca habilites retiros.
            </p>
            <ul className="divide-y divide-[#1F2B38] text-xs">
              {[
                { label: 'Lectura de cuenta y órdenes C2C', ok: r.enableReading },
                { label: 'Permits Universal Transfer (Spot ↔ Funding)', ok: r.enableUniversalTransfer },
                { label: 'Spot & Margin Trading', ok: r.enableSpotAndMarginTrading },
                { label: 'Restricción por IP activa', ok: r.ipRestrict },
                { label: 'Retiros deshabilitados (seguro)', ok: !r.enableWithdrawals },
              ].map((item) => (
                <li key={item.label} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#9FB0C2]">{item.label}</span>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      item.ok ? 'text-emerald-400' : 'text-[#6C7F93]'
                    }`}
                  >
                    {item.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                    {item.ok ? 'Activo' : 'Inactivo'}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#E6EDF5]">Resumen Multi-Billetera</h3>
            <p className="text-xs text-[#6C7F93]">
              Otros activos líquidos en Spot/Funding detectados vía API oficial.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-[#1F2B38] text-[11px] font-sans text-[#6C7F93]">
                    <th className="py-1.5 font-medium">Activo</th>
                    <th className="py-1.5 font-medium">Billetera</th>
                    <th className="py-1.5 font-medium text-right">Libre</th>
                    <th className="py-1.5 font-medium text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2B38]">
                  {state.account.multiWallet.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-center font-sans text-[#6C7F93]">
                        Sin activos detectados.
                      </td>
                    </tr>
                  ) : (
                    state.account.multiWallet.map((w, i) => (
                      <tr key={`${w.wallet}-${w.asset}-${i}`}>
                        <td className="py-2 font-semibold text-[#E6EDF5]">{w.asset}</td>
                        <td className="py-2 text-[#9FB0C2]">{w.wallet}</td>
                        <td className="py-2 text-right text-[#E6EDF5]">{fmtNum(w.free, 4)}</td>
                        <td className="py-2 text-right text-[#9FB0C2]">{fmtNum(w.total, 4)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>

      {/* Interactive Demo Simulator Lab */}
      {state.demo && (
        <section className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-[#E6EDF5]">Simulador interactivo (Modo Demo)</h3>
              <p className="text-xs text-[#6C7F93]">
                Probá el ciclo completo en vivo: llenado de órdenes, protección automática ante caída de spread, filtro de #1 anómalo y detección de ediciones manuales.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {[
              { id: 'apply_plan', label: 'Aplicar estrategia a anuncios' },
              { id: 'fill_sell', label: 'Simular VENTA completada' },
              { id: 'fill_buy', label: 'Simular COMPRA completada' },
              { id: 'squeeze_spread', label: 'Comprimir spread (Auto-Pausa)' },
              { id: 'restore_spread', label: 'Restaurar spread (Auto-Activar)' },
              { id: 'toggle_outlier', label: 'Alternar #1 anómalo (Outlier)' },
              { id: 'manual_edit_sell', label: 'Simular edición manual VENTA' },
              { id: 'manual_toggle_sell', label: 'Simular pausa manual VENTA' },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                disabled={busy}
                onClick={() => onDemoSimulate(btn.id)}
                className="px-3 py-2.5 text-xs font-medium text-left rounded-md border border-[#2C3D4F] bg-[#0E151E] text-[#E6EDF5] hover:border-sky-500/60 hover:bg-[#16202C] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {btn.label}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
