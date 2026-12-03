import { describe, expect, test } from "bun:test";
import { liquidar, bonosDe, nivelDe, colocacionProyectada, tramoDe, type ReglaMeta } from "../src/reglas/meta";
import { cdf, invCdf, probabilidadDesplazada } from "../src/reglas/estadistica";
import { verificarInforme, parsearNumero } from "../src/reglas/informe";

// parámetros tal como están en inc.regla_version (MI_META v1)
const R: ReglaMeta = {
  segura: { bono: 0, prob: [0.85, 0.95], puntos: 200, pct_grupo: 0.9 },
  retadora: { prob: [0.65, 0.8], puntos: 600, bono_pct: 0.0086, pct_grupo: 1.1 },
  ambiciosa: { prob: [0.3, 0.5], tramos: { T85: 0.3, T95: 0.6, T100: 1 }, extra_pct: 0.00357, pct_grupo: 1.3, puntos_extra: 280, pago_no_llega: 0.9 },
  mora_max: 0.06,
  puntos_recuperado: 40,
  compromiso_dia_max: 10,
  confirmacion_horas: 48,
  ajuste_jefatura_max: 0.1,
};
// metas de Rosa en diciembre
const rosa = { segura: 85000, retadora: 110000, ambiciosa: 140000, moraMax: 0.0675, bonoRetadora: 950, extraAmbiciosa: 500 };

describe("liquidar (RN-02 a RN-11)", () => {
  test("Tu yo del futuro de Rosa: S/ 124.800 comprometida → T85, bono 1.100, 684 puntos (RN-03)", () => {
    const r = liquidar({ ...rosa, colocado: 124800, mora: 0.043, comprometido: true, alertaCalidad: false }, R);
    expect(r).toMatchObject({ tramo: "T85", bono: 1100, puntos: 684, regla: "RN-03", bloqueado: false });
  });
  test("comprometida sin llegar al 85% cobra el 90% del bono Retadora (RN-04)", () => {
    const r = liquidar({ ...rosa, colocado: 112000, mora: 0.04, comprometido: true, alertaCalidad: false }, R);
    expect(r).toMatchObject({ regla: "RN-04", bono: 855, tramo: "NINGUNO" });
  });
  test("supera la Retadora sin compromiso: bono Retadora y puntos extra (RN-05)", () => {
    const r = liquidar({ ...rosa, colocado: 140000, mora: 0.04, comprometido: false, alertaCalidad: false }, R);
    expect(r).toMatchObject({ regla: "RN-05", bono: 950, puntos: 880, tramo: "T100" });
  });
  test("solo la Segura: puntos sin bono (RN-02)", () => {
    const r = liquidar({ ...rosa, colocado: 90000, mora: 0.04, comprometido: false, alertaCalidad: false }, R);
    expect(r).toMatchObject({ regla: "RN-02", bono: 0, puntos: 200 });
  });
  test("mora sobre el máximo bloquea el pago aunque cumpla (RN-07, caso Diego)", () => {
    const r = liquidar({ ...rosa, colocado: 146500, mora: 0.0765, comprometido: false, alertaCalidad: false }, R);
    expect(r).toMatchObject({ regla: "RN-07", bloqueado: true, bono: 0, puntos: 0, cumpleRetadora: true });
  });
  test("alerta de calidad pendiente también bloquea (RN-07)", () => {
    const r = liquidar({ ...rosa, colocado: 120000, mora: 0.02, comprometido: false, alertaCalidad: true }, R);
    expect(r.regla).toBe("RN-07");
  });
  test("no llega a la Segura: acompañamiento, no sanción (RN-11)", () => {
    const r = liquidar({ ...rosa, colocado: 60000, mora: 0.09, comprometido: true, alertaCalidad: false }, R);
    expect(r).toMatchObject({ regla: "RN-11", bono: 0, bloqueado: false });
  });
});

describe("metas y niveles", () => {
  test("tramos por % de la Ambiciosa", () => {
    expect(tramoDe(118999, 140000)).toBe("NINGUNO");
    expect(tramoDe(119000, 140000)).toBe("T85");
    expect(tramoDe(133000, 140000)).toBe("T95");
    expect(tramoDe(140000, 140000)).toBe("T100");
  });
  test("bonos de Rosa: 950 Retadora y 1.450 Ambiciosa", () => {
    expect(bonosDe(110000, 140000, R)).toEqual({ bonoRetadora: 950, extra: 500, bonoAmbiciosa: 1450 });
  });
  test("niveles por puntos de 12 meses", () => {
    const n = [
      { nivel: "BRONCE", orden: 1, puntos_min: 0, puntos_max: 999 },
      { nivel: "PLATA", orden: 2, puntos_min: 1000, puntos_max: 1499 },
      { nivel: "ORO", orden: 3, puntos_min: 1500, puntos_max: 2499 },
      { nivel: "PLATINO", orden: 4, puntos_min: 2500, puntos_max: 2999 },
      { nivel: "DIAMANTE", orden: 5, puntos_min: 3000, puntos_max: null },
    ];
    expect(nivelDe(2340, n).nivel).toBe("ORO");
    expect(nivelDe(3064, n).nivel).toBe("DIAMANTE");
    expect(nivelDe(0, n).nivel).toBe("BRONCE");
  });
  test("colocación proyectada", () => {
    expect(colocacionProyectada(74800, { renovaciones: 4, nuevos: 2, recuperados: 1, montoRenovacion: 9000, montoNuevo: 7000 })).toBe(124800);
  });
});

describe("estadística", () => {
  test("cdf e inversa son consistentes", () => {
    for (const p of [0.05, 0.3, 0.5, 0.72, 0.95]) expect(cdf(invCdf(p))).toBeCloseTo(p, 6);
  });
  test("subir la meta baja la probabilidad y mantener el monto la conserva", () => {
    expect(probabilidadDesplazada(0.72, 110000, 110000, 17500)).toBeCloseTo(0.72, 6);
    expect(probabilidadDesplazada(0.72, 110000, 121000, 17500)).toBeLessThan(0.72);
  });
});

describe("verificador de informes", () => {
  const tabla = { T1: ["COLOCACION", 104200], T4: ["MORA_30", 4.3], T6: ["RENOVACIONES", 21] };
  test("formato peruano", () => {
    expect(parsearNumero("S/ 104.200")).toBe(104200);
    expect(parsearNumero("4,3")).toBe(4.3);
  });
  test("cifras correctas pasan", () => {
    const v = verificarInforme({ resumen: "Colocaste S/ 104.200 [T1], mora 4,3% [T4] y 21 [T6] renovaciones." }, tabla);
    expect(v).toMatchObject({ total: 3, ok: 3, terminosProhibidos: [] });
  });
  test("una cifra cambiada o un término prohibido se detecta", () => {
    const v = verificarInforme({ resumen: "Colocaste S/ 140.200 [T1]; quedaste último en el ranking." }, tabla);
    expect(v.ok).toBe(0);
    expect(v.terminosProhibidos).toContain("ranking");
  });
});
