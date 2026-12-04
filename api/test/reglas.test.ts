/**
 * Pruebas de las reglas de negocio, que ahora viven en PostgreSQL (postgres/meta/reglas, postgres/inf).
 * Necesitan la base levantada y las funciones instaladas: `bun run db:funciones`.
 */
import { describe, expect, test } from "bun:test";
import { execProcedure, proc, sql } from "../src/db";

// parámetros tal como están en inc.regla_version (MI_META v1)
const R = {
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
const rosa = { segura: 85000, retadora: 110000, ambiciosa: 140000, mora_max: 0.0675, bono_retadora: 950, extra_ambiciosa: 500 };
const liquidar = (x: Record<string, unknown>) => proc("meta.liquidar", { ...rosa, regla: R, alerta_calidad: false, ...x });


describe("meta.liquidar (RN-02 a RN-11)", () => {
  test("Tu yo del futuro de Rosa: S/ 124.800 comprometida → T85, bono 1.100, 684 puntos (RN-03)", async () => {
    expect(await liquidar({ colocado: 124800, mora: 0.043, comprometido: true })).toMatchObject({
      tramo: "T85", bono: 1100, puntos: 684, regla: "RN-03", bloqueado: false,
    });
  });
  test("comprometida sin llegar al 85% cobra el 90% del bono Retadora (RN-04)", async () => {
    expect(await liquidar({ colocado: 112000, mora: 0.04, comprometido: true })).toMatchObject({ regla: "RN-04", bono: 855, tramo: "NINGUNO" });
  });
  test("supera la Retadora sin compromiso: bono Retadora y puntos extra (RN-05)", async () => {
    expect(await liquidar({ colocado: 140000, mora: 0.04, comprometido: false })).toMatchObject({ regla: "RN-05", bono: 950, puntos: 880, tramo: "T100" });
  });
  test("solo la Segura: puntos sin bono (RN-02)", async () => {
    expect(await liquidar({ colocado: 90000, mora: 0.04, comprometido: false })).toMatchObject({ regla: "RN-02", bono: 0, puntos: 200 });
  });
  test("mora sobre el máximo bloquea el pago aunque cumpla (RN-07, caso Diego)", async () => {
    expect(await liquidar({ colocado: 146500, mora: 0.0765, comprometido: false })).toMatchObject({
      regla: "RN-07", bloqueado: true, bono: 0, puntos: 0, cumple_retadora: true,
    });
  });
  test("alerta de calidad pendiente también bloquea (RN-07)", async () => {
    expect((await liquidar({ colocado: 120000, mora: 0.02, comprometido: false, alerta_calidad: true })).regla).toBe("RN-07");
  });
  test("no llega a la Segura: acompañamiento, no sanción (RN-11)", async () => {
    expect(await liquidar({ colocado: 60000, mora: 0.09, comprometido: true })).toMatchObject({ regla: "RN-11", bono: 0, bloqueado: false });
  });
  test("tramos por % de la Ambiciosa", async () => {
    const tramo = async (c: number) => (await liquidar({ colocado: c, mora: 0.02, comprometido: false })).tramo;
    expect(await tramo(118999)).toBe("NINGUNO");
    expect(await tramo(119000)).toBe("T85");
    expect(await tramo(133000)).toBe("T95");
    expect(await tramo(140000)).toBe("T100");
  });
});

describe("metas, niveles y estadística", () => {
  test("bonos de Rosa: 950 Retadora y 1.450 Ambiciosa", async () => {
    const [r] = await sql`select meta.bonos_de(110000, 140000, ${R}::json) as b`;
    expect(r.b).toEqual({ bono_retadora: 950, extra: 500, bono_ambiciosa: 1450 });
  });
  test("niveles por puntos de 12 meses", async () => {
    const [r] = await sql`select inc.nivel_de(2340)->>'nivel' as a, inc.nivel_de(3064)->>'nivel' as b, inc.nivel_de(0)->>'nivel' as c`;
    expect(r).toEqual({ a: "ORO", b: "DIAMANTE", c: "BRONCE" });
  });
  test("cdf e inversa son consistentes", async () => {
    for (const p of [0.05, 0.3, 0.5, 0.72, 0.95]) {
      const [r] = await sql`select meta.normal_cdf(meta.normal_inv(${p})) as v`;
      expect(r.v).toBeCloseTo(p, 6);
    }
  });
  test("subir la meta baja la probabilidad y mantener el monto la conserva", async () => {
    const [r] = await sql`select meta.prob_desplazada(0.72, 110000, 110000, 17500) as igual, meta.prob_desplazada(0.72, 110000, 121000, 17500) as mayor`;
    expect(r.igual).toBeCloseTo(0.72, 6);
    expect(r.mayor).toBeLessThan(0.72);
  });
});

describe("inf.verificar_informe", () => {
  const tabla = { T1: ["COLOCACION", 104200], T4: ["MORA_30", 4.3], T6: ["RENOVACIONES", 21] };
  test("cifras correctas pasan", async () => {
    const v = await proc("inf.verificar_informe", {
      contenido: { resumen: "Colocaste S/ 104.200 [T1], mora 4,3% [T4] y 21 [T6] renovaciones." },
      tabla,
    });
    expect(v).toMatchObject({ total: 3, ok: 3, terminosProhibidos: [] });
  });
  test("una cifra cambiada o un término prohibido se detecta", async () => {
    const v = await proc("inf.verificar_informe", { contenido: { resumen: "Colocaste S/ 140.200 [T1]; quedaste último en el ranking." }, tabla });
    expect(v.ok).toBe(0);
    expect(v.terminosProhibidos).toContain("ranking");
  });
});

describe("errores de negocio", () => {
  test("aud.fallar llega con código y status", async () => {
    const r = await execProcedure("meta.get_mi_meta", { usuario_id: "00000000-0000-0000-0000-000000000000", hoy: "2026-12-19" });
    expect(r).toMatchObject({ codigo: "NO_ENCONTRADO", status: 404 });
  });
});

describe("inc.get_canjes", () => {
  test("solo devuelve los canjes del analista, con lo que costaron, del más reciente al más antiguo", async () => {
    const [fila] = await sql`select analista_id::text as id, count(*)::int as n from inc.canje group by analista_id order by count(*) desc limit 1`;
    if (!fila) return; // base sin canjes
    const canjes = (await proc("inc.get_canjes", { usuario_id: fila.id })) as { creado_en: string; puntos: number; estado: string }[];
    expect(canjes).toHaveLength(fila.n);
    expect(canjes.every((c) => c.puntos > 0 && ["SOLICITADO", "APROBADO", "ENTREGADO", "ANULADO"].includes(c.estado))).toBe(true);
    expect(canjes.map((c) => c.creado_en)).toEqual([...canjes.map((c) => c.creado_en)].sort().reverse());
  });
  test("un usuario sin canjes recibe una lista vacía", async () => {
    expect(await proc("inc.get_canjes", { usuario_id: "00000000-0000-0000-0000-000000000000" })).toEqual([]);
  });
  test("cada canje trae su código de seguimiento", async () => {
    const [fila] = await sql`select analista_id::text as id from inc.canje limit 1`;
    if (!fila) return;
    const canjes = (await proc("inc.get_canjes", { usuario_id: fila.id })) as { codigo: string }[];
    expect(canjes.every((c) => /^C360-\d+$/.test(c.codigo))).toBe(true);
  });
});

describe("Premios", () => {
  const hoy = "2026-12-19";
  const rosaId = async () => (await sql`select usuario_id::text as id from org.usuario where email = 'rosa.vasquez41@demo.integra.test'`)[0]?.id as string;
  test("el catálogo se canjea sin restricciones de nivel: solo cuentan el stock y los puntos", async () => {
    const id = await rosaId();
    const [{ disponible }] = await sql`select (inc.saldo_puntos(${id}::uuid, ${hoy}::date)->>'disponible')::int as disponible`;
    const catalogo = (await proc("inc.get_recompensas", { usuario_id: id, hoy, es_analista: true })) as { costo_puntos: number; stock: number | null; canjeable: boolean; motivo: string | null }[];
    expect(catalogo.length).toBeGreaterThan(0);
    for (const r of catalogo) {
      const esperado = r.stock !== null && r.stock <= 0 ? "Sin stock" : disponible < r.costo_puntos ? "Puntos insuficientes" : null;
      expect(r.motivo).toBe(esperado);
      expect(r.canjeable).toBe(esperado === null);
    }
  });
  test("el resumen del mes no es negativo y trae la agencia del analista", async () => {
    const r = (await proc("inc.get_resumen_premios", { usuario_id: await rosaId(), hoy })) as Record<string, unknown>;
    expect(r).toMatchObject({ periodo_id: 202612, agencia: "Agencia Virú" });
    for (const k of ["ganados_mes", "canjeados_mes", "entregados_mes"]) expect(r[k] as number).toBeGreaterThanOrEqual(0);
  });
  test("un canje con datos de entrega inválidos no procede", async () => {
    const r = await execProcedure("inc.save_canje", { usuario_id: await rosaId(), hoy, ahora: new Date().toISOString(), recompensa_id: 8, modalidad: "DOMICILIO" });
    expect(r).toMatchObject({ codigo: "DATOS_INVALIDOS", status: 422 });
  });
});

describe("meta.get_tablero_gerencia", () => {
  const usuarioDe = async (email: string) => (await sql`select usuario_id::text as id from org.usuario where email = ${email}`)[0]?.id as string;
  test("Gerencia ve todas las agencias y la suma de semanas cuadra con lo colocado", async () => {
    const id = await usuarioDe("ana.bazan0@demo.integra.test");
    const t = await proc("meta.get_tablero_gerencia", { usuario_id: id, hoy: "2026-12-19" });
    expect(t.agencias.length).toBeGreaterThan(1);
    const colocado = t.agencias.reduce((s: number, a: { colocado: number }) => s + a.colocado, 0);
    const semanas = t.semanas.reduce((s: number, w: { colocado: number | null }) => s + (w.colocado ?? 0), 0);
    expect(Math.round(semanas)).toBe(Math.round(colocado));
    expect(t.analistas.length).toBe(t.agencias.reduce((s: number, a: { analistas: number }) => s + a.analistas, 0));
  });
  test("con agencia filtra a esa sola", async () => {
    const id = await usuarioDe("ana.bazan0@demo.integra.test");
    const t = await proc("meta.get_tablero_gerencia", { usuario_id: id, hoy: "2026-12-19", agencia: 4 });
    expect(t.agencias.map((a: { agencia_id: number }) => a.agencia_id)).toEqual([4]);
  });
  test("la jefatura no puede verlo", async () => {
    const id = await usuarioDe("martin.salazar8@demo.integra.test");
    expect(await execProcedure("meta.get_tablero_gerencia", { usuario_id: id, hoy: "2026-12-19" })).toMatchObject({ codigo: "PROHIBIDO", status: 403 });
  });
});
