/**
 * Formato para valores que se copian al portapapeles: decimales con coma,
 * sin separador de miles. Ej: 1086.99 -> "1086,99".
 * Pensado para pegar precios y montos en los campos de Binance P2P.
 */
export function copyNumber(value: number | null | undefined, decimals = 2): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return n.toFixed(decimals).replace('.', ',');
}
