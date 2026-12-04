import React, { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Compass,
  KeyRound,
  Menu,
  RefreshCw,
  Sliders,
  X,
} from 'lucide-react';
import type { AdSide, AppState, OperatingBankMode, PlanLocks, StrategyProfile, WindDownTarget } from './shared/types';
import { apiGet, apiPost } from './client/api';
import { fmtTime, PHASE_META } from './client/format';
import { CommandCenter } from './components/CommandCenter';
import { OrderBookView } from './components/OrderBookView';
import { StrategyView } from './components/StrategyView';
import { AnalyticsView } from './components/AnalyticsView';
import { ApiConnectionView } from './components/ApiConnectionView';

type TabId = 'command' | 'book' | 'strategy' | 'analytics' | 'api';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'command', label: 'Centro de Mando', icon: Compass },
  { id: 'book', label: 'Libro P2P', icon: BookOpen },
  { id: 'strategy', label: 'Estrategia', icon: Sliders },
  { id: 'analytics', label: 'Flujo y Analítica', icon: Activity },
  { id: 'api', label: 'Conexión API', icon: KeyRound },
];

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTab] = useState<TabId>('command');
  const [busy, setBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'bad' | 'warn' } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const showToast = (msg: string, tone: 'ok' | 'bad' | 'warn' = 'ok') => {
    setToast({ msg, tone });
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Initial fetch + SSE live stream
  useEffect(() => {
    apiGet<AppState>('/api/state')
      .then((s) => setState(s))
      .catch(() => {});

    const es = new EventSource('/events');
    es.onmessage = (ev) => {
      try {
        const next = JSON.parse(ev.data) as AppState;
        if (next && next.phase) setState(next);
      } catch {
        // ignore malformed event
      }
    };
    return () => es.close();
  }, []);

  // Countdown ticker for next iteration
  useEffect(() => {
    const id = setInterval(() => {
      if (!state || state.autoLoopPaused || !state.nextTickAt) {
        setSecondsLeft(0);
        return;
      }
      setSecondsLeft(Math.max(0, Math.ceil((state.nextTickAt - Date.now()) / 1000)));
    }, 500);
    return () => clearInterval(id);
  }, [state]);

  const runAction = async (fn: () => Promise<AppState | void>, okMsg?: string) => {
    setBusy(true);
    try {
      const next = await fn();
      if (next && 'phase' in next) setState(next);
      if (okMsg) showToast(okMsg, 'ok');
    } catch (e) {
      showToast((e as Error).message || 'Error en la operación', 'bad');
    } finally {
      setBusy(false);
    }
  };

  const handleNextIteration = () =>
    runAction(() => apiPost<AppState>('/api/tick'), 'Iteración ejecutada');

  const handleStartPlanner = () =>
    runAction(() => apiPost<AppState>('/api/planner/start'), 'Flujo y verificaciones iniciados');

  const handleStopPlanner = () =>
    runAction(() => apiPost<AppState>('/api/planner/stop'), 'Flujo detenido (modo Espera)');

  const handleEmergencyPause = () =>
    runAction(() => apiPost<AppState>('/api/planner/emergency-pause'), 'Pausa de emergencia ejecutada');

  const handleSetWindDown = (target: WindDownTarget) =>
    runAction(
      () => apiPost<AppState>('/api/planner/wind-down', { target }),
      target === 'NONE'
        ? 'Cierre controlado cancelado'
        : `Cierre controlado activado: terminar en ${target}`
    );

  const handleSetSessionUsdtCap = (cap: number) =>
    runAction(
      () => apiPost<AppState>('/api/inputs', { values: { sessionUsdtCap: cap } }),
      cap > 0 ? `Tope USDT fijado en ${cap} USDT` : 'Tope USDT eliminado (todo Funding)'
    );

  const handleSetOperatingBank = (bank: OperatingBankMode) =>
    runAction(
      () => apiPost<AppState>('/api/bank', { bank }),
      bank === 'AUTO_BEST'
        ? 'Mejor selección de banco activada (compra y venta)'
        : 'Banco operativo actualizado'
    );

  const handleToggleLoop = (paused: boolean) =>
    runAction(
      () => apiPost<AppState>('/api/planner/pause-loop', { paused }),
      paused ? 'Iteración automática pausada' : 'Iteración automática reanudada'
    );

  const handleReconcileVes = (value: number) =>
    runAction(() => apiPost<AppState>('/api/ves', { value }), 'Saldo VES reconciliado');

  const handleUpdateInputs = (payload: {
    values?: Partial<AppState['inputs']>;
    locks?: Partial<PlanLocks>;
  }) => runAction(() => apiPost<AppState>('/api/inputs', payload));

  const handleChangeProfile = (profile: StrategyProfile) =>
    runAction(
      () => apiPost<AppState>('/api/inputs', { values: { strategyProfile: profile } }),
      'Perfil de estrategia actualizado'
    );

  const handleToggleAd = (side: AdSide, status: 1 | 3) =>
    runAction(async () => {
      const res = await apiPost<{ ok: boolean; state: AppState }>('/api/ads/status', { side, status });
      return res.state;
    }, `Anuncio de ${side === 'SELL' ? 'VENTA' : 'COMPRA'} ${status === 1 ? 'activado' : 'pausado'}`);

  const handleTransfer = async (
    direction: 'MAIN_FUNDING' | 'FUNDING_MAIN',
    amount: number
  ): Promise<boolean> => {
    setBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; state: AppState }>('/api/transfer', {
        direction,
        amount,
      });
      if (res.state) setState(res.state);
      showToast('Transferencia completada y registrada', 'ok');
      return true;
    } catch (e) {
      showToast((e as Error).message || 'Transferencia rechazada', 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleDemoSimulate = (action: string) =>
    runAction(async () => {
      const res = await apiPost<{ ok: boolean; state: AppState }>('/api/demo/simulate', { action });
      return res.state;
    }, 'Simulación ejecutada');

  const activeNav = NAV_ITEMS.find((n) => n.id === tab) ?? NAV_ITEMS[0];
  const phaseInfo = state ? PHASE_META[state.phase] : null;

  return (
    <div className="min-h-screen bg-[#0B1016] text-[#E6EDF5] flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 bg-[#0E151E] border-r border-[#1F2B38]">
        <div className="h-14 px-5 flex items-center border-b border-[#1F2B38]">
          <span className="font-display text-base font-bold tracking-tight text-[#E6EDF5] whitespace-nowrap">
            PlanP2P
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Navegación principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#16202C] text-[#E6EDF5] font-semibold'
                    : 'text-[#9FB0C2] hover:bg-[#121A24] hover:text-[#E6EDF5]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-400' : 'text-[#6C7F93]'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Sidebar Compact Status & Cadence */}
        {state && (
          <div className="p-4 border-t border-[#1F2B38] space-y-2 text-xs">
            <div className="flex items-center justify-between text-[#9FB0C2]">
              <span>Entorno</span>
              <span className={state.demo ? 'text-amber-400 font-semibold' : 'text-emerald-400 font-semibold'}>
                {state.demo ? 'Demo' : 'Real'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#9FB0C2]">
              <span>Ciclo</span>
              <span className="font-mono tabular-nums text-[#E6EDF5]">
                {state.autoLoopPaused ? 'Pausado' : `${secondsLeft}s / ${state.intervalSec}s`}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#9FB0C2]">
              <span>Iteración</span>
              <span className="font-mono tabular-nums text-[#6C7F93]">#{state.tickNo}</span>
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Navigation Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setDrawerOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-[#0E151E] border-r border-[#1F2B38] flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#1F2B38]">
              <span className="font-display text-base font-bold text-[#E6EDF5]">PlanP2P</span>
              <button
                type="button"
                aria-label="Cerrar menú"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 text-[#9FB0C2] hover:text-[#E6EDF5] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-3 space-y-1" aria-label="Navegación móvil">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#16202C] text-[#E6EDF5] font-semibold'
                        : 'text-[#9FB0C2] hover:text-[#E6EDF5]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Strict 3-Zone Top Bar */}
        <header className="h-14 px-4 lg:px-8 border-b border-[#1F2B38] bg-[#0E151E]/90 flex items-center justify-between gap-8 sticky top-0 z-30">
          {/* Zone 1: Breadcrumb / Current View Title */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Abrir menú"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden p-1.5 text-[#9FB0C2] hover:text-[#E6EDF5] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm font-semibold text-[#E6EDF5] whitespace-nowrap truncate">
              USDT/VES · {activeNav.label}
            </h1>
          </div>

          {/* Zone 2: Quiet Unboxed Live Status Text (Zero Pills!) */}
          <div className="hidden md:flex items-center gap-2 text-xs text-[#9FB0C2] whitespace-nowrap shrink-0">
            {state && phaseInfo ? (
              <>
                <span className="font-medium text-[#E6EDF5]">{phaseInfo.label}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {state.autoLoopPaused ? 'Auto pausado' : `Próx. ${secondsLeft}s`}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{fmtTime(state.now)}</span>
              </>
            ) : (
              <span>Conectando con el motor...</span>
            )}
          </div>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleNextIteration}
              disabled={busy || !state}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#16202C] border border-[#2C3D4F] text-[#E6EDF5] hover:border-sky-500/70 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              Iterar ahora
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-[1400px] mx-auto px-4 lg:px-8 py-6">
          {toast && (
            <div
              role="status"
              className={`mb-5 px-4 py-2.5 rounded-md border text-xs font-medium flex items-center justify-between gap-3 ${
                toast.tone === 'ok'
                  ? 'border-emerald-800/70 bg-emerald-950/40 text-emerald-200'
                  : toast.tone === 'warn'
                    ? 'border-amber-800/70 bg-amber-950/40 text-amber-200'
                    : 'border-red-800/70 bg-red-950/40 text-red-200'
              }`}
            >
              <span>{toast.msg}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Cerrar aviso"
                className="text-current opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!state ? (
            <div className="bg-[#121A24] border border-[#1F2B38] rounded-lg p-8 text-sm text-[#9FB0C2]">
              Cargando libro P2P, saldos y estrategia...
            </div>
          ) : tab === 'command' ? (
            <CommandCenter
              state={state}
              busy={busy}
              onStartPlanner={handleStartPlanner}
              onStopPlanner={handleStopPlanner}
              onNextIteration={handleNextIteration}
              onEmergencyPause={handleEmergencyPause}
              onSetWindDown={handleSetWindDown}
              onSetSessionUsdtCap={handleSetSessionUsdtCap}
              onSetOperatingBank={handleSetOperatingBank}
              onReconcileVes={handleReconcileVes}
              onToggleAd={handleToggleAd}
              onTransfer={handleTransfer}
              onVerifyAck={() =>
                runAction(() => apiPost<AppState>('/api/verify-ack'), 'Confirmación manual registrada')
              }
              onDemoApply={() => handleDemoSimulate('apply_plan')}
              onNavigate={setTab}
            />
          ) : tab === 'book' ? (
            <OrderBookView
              state={state}
              onChangeProfile={handleChangeProfile}
              onDemoToggleOutlier={() => handleDemoSimulate('toggle_outlier')}
            />
          ) : tab === 'strategy' ? (
            <StrategyView
              state={state}
              busy={busy}
              onUpdateInputs={handleUpdateInputs}
              onToggleLoop={handleToggleLoop}
              onNextIteration={handleNextIteration}
              onReset={() =>
                runAction(() => apiPost<AppState>('/api/reset'), 'Variables restauradas a automático')
              }
            />
          ) : tab === 'analytics' ? (
            <AnalyticsView
              state={state}
              busy={busy}
              onStartSession={() =>
                runAction(() => apiPost<AppState>('/api/session/start'), 'Jornada iniciada')
              }
              onStopSession={() =>
                runAction(() => apiPost<AppState>('/api/session/stop'), 'Jornada cerrada')
              }
            />
          ) : (
            <ApiConnectionView
              state={state}
              busy={busy}
              onSwitchMode={(demo) =>
                runAction(
                  () => apiPost<AppState>('/api/mode', { demo }),
                  demo ? 'Cambiado a Modo Demo' : 'Cambiado a Modo Real'
                )
              }
              onSaveCredentials={async (payload) => {
                try {
                  const res = await apiPost<Record<string, unknown>>('/api/credentials', payload);
                  if (res.state) setState(res.state as AppState);
                  showToast('Credenciales actualizadas en servidor', 'ok');
                  return res;
                } catch (e) {
                  showToast((e as Error).message, 'bad');
                  return null;
                }
              }}
              onTestCredentials={async () => {
                try {
                  const res = await apiPost<Record<string, unknown>>('/api/credentials/test');
                  showToast('Prueba de conexión completada', 'ok');
                  return res;
                } catch (e) {
                  showToast((e as Error).message, 'bad');
                  return null;
                }
              }}
              onDemoSimulate={handleDemoSimulate}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
