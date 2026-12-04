import type { PlannerPhase, StrategyProfile } from '../shared/types';

export function fmtNum(n: number | null | undefined, d = 2): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('es-VE', {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
}

export function fmtVes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Math.round(Number(n)).toLocaleString('es-VE');
}

export function fmtPrice(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toFixed(2);
}

/**
 * Acepta montos escritos a la venezolana o a la inglesa:
 * "390.000" -> 390000, "390.000,50" -> 390000.5, "390,50" -> 390.5,
 * "1,234.56" -> 1234.56. Devuelve null si no hay número.
 */
export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/[^\d.,-]/g, '');
  if (!s) return null;
  const negative = s.startsWith('-');
  s = s.replace(/-/g, '');
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    // El separador que aparece último es el decimal.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(/,/g, '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = s.split(',');
    s = parts.length === 2 ? `${parts[0]}.${parts[1]}` : parts.join('');
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2) {
      // Varios puntos: separadores de miles.
      s = parts.join('');
    } else {
      const [intPart, frac] = parts;
      // "390.000" es 390000 en es-VE; "390.50" es decimal.
      if (frac.length === 3 && intPart !== '' && intPart !== '0') {
        s = `${intPart}${frac}`;
      }
    }
  }

  const n = Number(`${negative ? '-' : ''}${s}`);
  return Number.isFinite(n) ? n : null;
}

export function fmtUsdt(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return `${fmtNum(n, 2)} USDT`;
}

export function fmtTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString('es-VE', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  const mins = Math.floor(ms / 60000);
  const hrs = Math.floor(mins / 60);
  return hrs > 0 ? `${hrs}h ${mins % 60}m` : `${mins}m`;
}

export const PHASE_META: Record<
  PlannerPhase,
  { label: string; tone: 'ok' | 'warn' | 'bad' | 'info'; stepIndex: number }
> = {
  CONECTAR: { label: 'Conectar API', tone: 'info', stepIndex: 0 },
  SIN_MERCADO: { label: 'Sin libro P2P', tone: 'bad', stepIndex: 0 },
  SIN_DATOS: { label: 'Sin datos Funding', tone: 'bad', stepIndex: 0 },
  ESPERA: { label: 'En espera', tone: 'info', stepIndex: 1 },
  CREAR_ANUNCIOS: { label: 'Crear anuncios', tone: 'warn', stepIndex: 2 },
  VERIFICAR: { label: 'Verificar anuncios', tone: 'warn', stepIndex: 3 },
  CORREGIR: { label: 'Ajuste requerido', tone: 'warn', stepIndex: 5 },
  FALTAN_FONDOS: { label: 'Faltan fondos', tone: 'bad', stepIndex: 1 },
  ARMAR_COLCHON: { label: 'Completar VES', tone: 'warn', stepIndex: 1 },
  MOVER_SPOT: { label: 'Transferir Spot', tone: 'warn', stepIndex: 1 },
  ARMAR_USDT: { label: 'Comprar USDT', tone: 'warn', stepIndex: 1 },
  SIN_MARGEN: { label: 'Margen insuficiente', tone: 'bad', stepIndex: 5 },
  PAUSADO_RIESGO: { label: 'Anuncios pausados', tone: 'warn', stepIndex: 3 },
  CERRANDO_USDT: { label: 'Cerrando en USDT', tone: 'warn', stepIndex: 5 },
  CERRANDO_VES: { label: 'Cerrando en VES', tone: 'warn', stepIndex: 5 },
  CICLO: { label: 'En ciclo activo', tone: 'ok', stepIndex: 4 },
};

export const PROFILE_META: Record<
  StrategyProfile,
  { label: string; short: string; desc: string }
> = {
  optimal_top5: {
    label: 'Óptimo Top 5',
    short: 'Top 5 (Índice)',
    desc: 'Evalúa puestos #1–#5 válidos y elige el mayor Índice de Ganancia (margen × velocidad × profundidad).',
  },
  aggressive: {
    label: 'Agresivo #1',
    short: 'Líder #1',
    desc: 'Se ubica 0,01 VES mejor que el primer competidor válido (excluyendo cebos y anómalos) para máxima rotación.',
  },
  balanced: {
    label: 'Balanceado #2–#3',
    short: 'Balanceado',
    desc: 'Evita guerras de centavos en el #1; se posiciona en #2 o #3 protegiendo margen con buena velocidad.',
  },
  conservative: {
    label: 'Conservador',
    short: 'Conservador',
    desc: 'Exige +15% sobre el spread objetivo y busca puestos #3–#5 con profundidad sólida.',
  },
};
