/** Distribución normal estándar sin dependencias (suficiente para probabilidades de metas). */

export function erf(x: number): number {
  // Abramowitz & Stegun 7.1.26, error < 1.5e-7
  const s = Math.sign(x);
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-a * a);
  return s * y;
}

export const cdf = (z: number): number => 0.5 * (1 + erf(z / Math.SQRT2));

/** Inversa de la normal estándar (Acklam), error relativo < 1.2e-9. */
export function invCdf(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  const [a0, a1, a2, a3, a4, a5] = a as [number, number, number, number, number, number];
  const [b0, b1, b2, b3, b4] = b as [number, number, number, number, number];
  const [c0, c1, c2, c3, c4, c5] = c as [number, number, number, number, number, number];
  const [d0, d1, d2, d3] = d as [number, number, number, number];
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) / ((((d0 * q + d1) * q + d2) * q + d3) * q + 1);
  }
  if (p > 1 - pl) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) / ((((d0 * q + d1) * q + d2) * q + d3) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a0 * r + a1) * r + a2) * r + a3) * r + a4) * r + a5) * q) / (((((b0 * r + b1) * r + b2) * r + b3) * r + b4) * r + 1);
}

export interface Percentiles {
  p10: number;
  p50: number;
  p90: number;
}

/** Desviación estándar implícita en los percentiles 10 y 90 de una normal. */
export const sdDesde = (p: Percentiles): number => Math.max((p.p90 - p.p10) / (2 * 1.2815515655), 1);

/**
 * Probabilidad de superar un monto nuevo, anclada en una probabilidad ya conocida.
 * Mantiene la calibración del modelo (que ajustó las probabilidades a las bandas RN-01)
 * y usa la dispersión de los percentiles para medir cuánto cambia al mover el monto.
 */
export function probabilidadDesplazada(
  probAncla: number,
  montoAncla: number,
  montoNuevo: number,
  sd: number,
): number {
  const pa = Math.min(Math.max(probAncla, 1e-4), 1 - 1e-4);
  const z = invCdf(1 - pa) + (montoNuevo - montoAncla) / sd;
  return 1 - cdf(z);
}
