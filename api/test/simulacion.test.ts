/**
 * Análisis de la simulación (api/src/servicios/simulacion.ts). No llama al LLM ni a la base: se prueban el contexto que
 * se le da, el verificador de montos y la recomendación por reglas con una simulación armada a mano.
 */
import { describe, expect, test } from "bun:test";
import { analisisPorReglas, armarPrompt, montosInventados, montosPermitidos, type MiMetaSim, type ResultadoSim } from "../src/servicios/simulacion";

const miMeta: MiMetaSim = {
  ciclo: { agencia: "Virú", fecha_fin: "2026-12-31" },
  ofertas: [
    { nivel_meta: "RETADORA", monto_vigente: 110000, bono_soles: 950, mora_max: 0.05, probabilidad: 0.8 },
    { nivel_meta: "AMBICIOSA", monto_vigente: 140000, bono_soles: 1450, mora_max: 0.045, probabilidad: 0.4 },
  ],
  avance: { colocado: 74800, mora: 0.03, alertas_pendientes: 1 },
};

const sim = (renovaciones: number): ResultadoSim => ({
  entradas: { renovaciones, nuevos: 2, recuperados: 1, colaboraciones: 1, minicursos: 1, cursos: 0 },
  criterios: { renovacion: { puntos: 15, monto: 4950 }, nuevo: { puntos: 25, monto: 3900 }, recuperado: { puntos: 40, monto: 3000 } },
  desarrollo: { topado: false },
  colocado_hoy: 74800,
  mora_hoy: 0.03,
  colocacion: 74800 + renovaciones * 4950 + 2 * 3900 + 3000,
  bono: 0,
  puntos: 350,
  puntos_12m: 4200,
  nivel_actual: "ORO",
  nivel: "PLATINO",
  probabilidad: 0.95,
  explicacion: "Sin tramo.",
});

describe("análisis de la simulación", () => {
  test("el contexto trae los faltantes ya calculados", () => {
    const p = armarPrompt(miMeta, sim(4));
    expect(p).toContain("Le faltan S/ 4.600 para la Segura");
    expect(p).toContain("1 renovación más");
    expect(p).toContain("sube a Platino");
  });

  test("detecta montos que no están en la simulación", () => {
    const permitidos = montosPermitidos(miMeta, sim(4));
    expect(montosInventados("Te faltan S/ 4.600 para tu Segura de S/ 110.000.", permitidos)).toEqual([]);
    expect(montosInventados("Con S/ 12.345 más llegas.", permitidos)).toEqual(["S/ 12.345"]);
  });

  test("por reglas: apunta a la Segura y, cubierta, a la Retadora", () => {
    const antes = analisisPorReglas(miMeta, sim(4));
    expect(antes.resumen).toContain("para tu Segura");
    expect(antes.modelo).toBe("REGLAS");
    const despues = analisisPorReglas(miMeta, sim(10));
    expect(despues.resumen).toContain("Cumples tu Segura");
    expect(despues.resumen).toContain("para tu Retadora");
    const permitidos = montosPermitidos(miMeta, sim(10));
    expect(montosInventados([despues.resumen, ...despues.pasos, despues.cuidado].join(" "), permitidos)).toEqual([]);
  });
});
