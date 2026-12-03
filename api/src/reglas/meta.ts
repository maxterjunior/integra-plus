/**
 * Reglas de Mi Meta (RN-01 a RN-11). Funciones puras: la liquidación de cierre, el simulador
 * "Tu yo del futuro" y la revisión de la jefatura usan exactamente el mismo código.
 * Los parámetros vienen de inc.regla_version (código MI_META), nunca se fijan aquí.
 */

export type NivelMeta = "SEGURA" | "RETADORA" | "AMBICIOSA";
export type Tramo = "NINGUNO" | "T85" | "T95" | "T100";

export interface ReglaMeta {
  segura: { bono: number; prob: [number, number]; puntos: number; pct_grupo: number };
  retadora: { prob: [number, number]; puntos: number; bono_pct: number; pct_grupo: number };
  ambiciosa: {
    prob: [number, number];
    tramos: Record<Exclude<Tramo, "NINGUNO">, number>;
    extra_pct: number;
    pct_grupo: number;
    puntos_extra: number;
    pago_no_llega: number;
  };
  mora_max: number;
  puntos_recuperado: number;
  compromiso_dia_max: number;
  confirmacion_horas: number;
  ajuste_jefatura_max: number;
}

export interface EntradaLiquidacion {
  colocado: number;
  mora: number;
  moraMax: number;
  segura: number;
  retadora: number;
  ambiciosa: number;
  comprometido: boolean;
  alertaCalidad: boolean;
  bonoRetadora: number;
  extraAmbiciosa: number;
}

export interface ResultadoLiquidacion {
  cumpleSegura: boolean;
  cumpleRetadora: boolean;
  comprometido: boolean;
  tramo: Tramo;
  bloqueado: boolean;
  bono: number;
  puntos: number;
  regla: "RN-02" | "RN-03" | "RN-04" | "RN-05" | "RN-07" | "RN-11";
  explicacion: string;
}

const soles = (n: number) => `S/ ${Math.round(n).toLocaleString("es-PE")}`;

/**
 * Tramo alcanzado respecto de la Ambiciosa: 85%, 95% o 100% del monto.
 * (regla.ambiciosa.tramos define cuánto del extra paga cada tramo, no el umbral).
 */
export function tramoDe(colocado: number, ambiciosa: number): Tramo {
  if (!ambiciosa) return "NINGUNO";
  const r = colocado / ambiciosa;
  if (r >= 1) return "T100";
  if (r >= 0.95) return "T95";
  if (r >= 0.85) return "T85";
  return "NINGUNO";
}

/** Liquidación de un analista al cierre del ciclo. Réplica exacta de etl/generar_sintetico.py::liquidar. */
export function liquidar(e: EntradaLiquidacion, regla: ReglaMeta): ResultadoLiquidacion {
  const cs = e.colocado >= e.segura;
  const cr = e.colocado >= e.retadora;
  const tramo: Tramo = cr ? tramoDe(e.colocado, e.ambiciosa) : "NINGUNO";
  const base = { cumpleSegura: cs, cumpleRetadora: cr, comprometido: e.comprometido, tramo };

  if (e.alertaCalidad || (cs && e.mora > e.moraMax)) {
    return {
      ...base,
      bloqueado: true,
      bono: 0,
      puntos: 0,
      regla: "RN-07",
      explicacion: e.alertaCalidad
        ? "Hay una alerta de calidad pendiente: el pago queda retenido hasta resolverla."
        : `La mora (${(e.mora * 100).toFixed(1)}%) supera el máximo permitido (${(e.moraMax * 100).toFixed(1)}%).`,
    };
  }
  if (!cs) {
    return {
      ...base,
      cumpleRetadora: false,
      tramo: "NINGUNO",
      bloqueado: false,
      bono: 0,
      puntos: 0,
      regla: "RN-11",
      explicacion: `No se alcanzó la Segura (${soles(e.segura)}): corresponde un plan de acompañamiento, no una sanción.`,
    };
  }
  if (!cr) {
    return {
      ...base,
      tramo: "NINGUNO",
      bloqueado: false,
      bono: regla.segura.bono,
      puntos: regla.segura.puntos,
      regla: "RN-02",
      explicacion: `Cumpliste la Segura (${soles(e.segura)}): suma puntos, sin bono.`,
    };
  }
  const frac = tramo === "NINGUNO" ? 0 : regla.ambiciosa.tramos[tramo];
  const puntos = regla.retadora.puntos + Math.round(regla.ambiciosa.puntos_extra * frac);
  if (e.comprometido) {
    if (tramo === "NINGUNO") {
      return {
        ...base,
        bloqueado: false,
        bono: round2(regla.ambiciosa.pago_no_llega * e.bonoRetadora),
        puntos,
        regla: "RN-04",
        explicacion: `Te comprometiste con la Ambiciosa y no llegaste al 85%: cobras el ${Math.round(regla.ambiciosa.pago_no_llega * 100)}% del bono Retadora.`,
      };
    }
    return {
      ...base,
      bloqueado: false,
      bono: round2(e.bonoRetadora + frac * e.extraAmbiciosa),
      puntos,
      regla: "RN-03",
      explicacion: `Compromiso cumplido en el tramo ${tramo}: bono Retadora más el ${Math.round(frac * 100)}% del extra.`,
    };
  }
  return {
    ...base,
    bloqueado: false,
    bono: e.bonoRetadora,
    puntos,
    regla: tramo !== "NINGUNO" ? "RN-05" : "RN-02",
    explicacion:
      tramo !== "NINGUNO"
        ? "Superaste la Retadora sin compromiso: cobras el bono Retadora y los puntos extra, no el extra en soles."
        : "Cumpliste la Retadora: bono y puntos.",
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
export const redondear50 = (n: number) => Math.round(n / 50) * 50;
export const redondear1000 = (n: number) => Math.round(n / 1000) * 1000;

/** Bonos de una oferta según el monto (misma fórmula que usó el generador). */
export function bonosDe(retadora: number, ambiciosa: number, regla: ReglaMeta) {
  const bonoRetadora = redondear50(regla.retadora.bono_pct * retadora);
  const extra = redondear50(regla.ambiciosa.extra_pct * ambiciosa);
  return { bonoRetadora, extra, bonoAmbiciosa: bonoRetadora + extra };
}

export interface NivelDef {
  nivel: string;
  orden: number;
  puntos_min: number;
  puntos_max: number | null;
}

export function nivelDe(puntos: number, niveles: NivelDef[]): NivelDef {
  const orden = [...niveles].sort((a, b) => b.puntos_min - a.puntos_min);
  return orden.find((n) => puntos >= n.puntos_min) ?? orden[orden.length - 1]!;
}

export interface EntradaSimulacion {
  renovaciones: number;
  nuevos: number;
  recuperados: number;
  montoRenovacion: number;
  montoNuevo: number;
}

/** Colocación proyectada de "Tu yo del futuro": lo ya colocado más lo que el analista planea. */
export function colocacionProyectada(colocadoActual: number, s: EntradaSimulacion): number {
  return colocadoActual + s.renovaciones * s.montoRenovacion + s.nuevos * s.montoNuevo;
}
