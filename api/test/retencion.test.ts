/**
 * Retención: riesgo de fuga × costo de perder al analista (postgres/ret).
 * Necesitan la base con ret.* cargado (etl/generar_historico_fuga.py y etl/entrenar_fuga.py)
 * y las funciones instaladas (`bun run db:funciones`).
 */
import { describe, expect, test } from "bun:test";
import { execProcedure, proc, sql } from "../src/db";

const HOY = "2026-12-19";
const usuarioDe = async (email: string) =>
  (await sql`select usuario_id::text as id from org.usuario where email = ${email}`)[0]?.id as string;

type Analista = {
  prioridad: number;
  agencia_id: number;
  prob_3m: number;
  perdida_esperada: number;
  monto_sugerido: number;
  costo: { total: number; cartera_se_lleva: number; mora_huerfana: number; reemplazo: number; saldo: number; pct_fiel: number; saldo_queda: number };
  causas: { variable: string; aporte: number; texto: string }[];
  acciones: string[];
};

describe("ret.get_priorizacion", () => {
  test("RRHH ve a todos ordenados por pérdida esperada y cada costo cuadra con sus partes", async () => {
    const r = await proc("ret.get_priorizacion", { usuario_id: await usuarioDe("patricia.linares1@demo.integra.test"), hoy: HOY });
    const lista: Analista[] = r.analistas;
    expect(lista.length).toBe(50);
    expect(lista.map((a) => a.prioridad)).toEqual(lista.map((_, i) => i + 1));
    const pe = lista.map((a) => a.perdida_esperada);
    expect(pe).toEqual([...pe].sort((x, y) => y - x));
    for (const a of lista) {
      const c = a.costo;
      expect(c.total).toBeCloseTo(c.cartera_se_lleva + c.mora_huerfana + c.reemplazo, 0);
      expect(c.saldo_queda / c.saldo).toBeCloseTo(1 - c.pct_fiel, 4); // pct_fiel sale redondeado a 4 decimales
      expect(a.perdida_esperada).toBeCloseTo(a.prob_3m * c.total, 0);
      expect(a.causas.every((z) => z.aporte > 0 && z.texto.length > 0)).toBe(true);
      expect(a.acciones.length).toBeLessThanOrEqual(a.causas.length);
    }
  });

  test("el monto sugerido respeta el umbral, el tope por analista y el fondo institucional", async () => {
    const r = await proc("ret.get_priorizacion", { usuario_id: await usuarioDe("patricia.linares1@demo.integra.test"), hoy: HOY });
    const { tope_por_analista, umbral_perdida_esperada, fondo_pct_bolsa } = r.parametros;
    const lista = r.analistas as Analista[];
    for (const a of lista) {
      expect(a.monto_sugerido).toBeLessThanOrEqual(tope_por_analista);
      expect(a.monto_sugerido).toBeLessThanOrEqual(a.perdida_esperada);
      if (a.perdida_esperada < umbral_perdida_esperada) expect(a.monto_sugerido).toBe(0);
    }
    let fondo = 0;
    for (const f of r.fondo) {
      expect(f.fondo).toBeCloseTo(f.bolsa * fondo_pct_bolsa, 2);
      expect(lista.filter((a) => a.agencia_id === f.agencia_id).reduce((s, a) => s + a.monto_sugerido, 0)).toBe(f.sugerido);
      fondo += f.fondo;
    }
    // un solo fondo para toda la Caja: lo sugerido no pasa el total
    expect(lista.reduce((s, a) => s + a.monto_sugerido, 0)).toBeLessThanOrEqual(fondo);
    // a más pérdida esperada, nunca menos monto (salvo que el de arriba ya esté en su tope)
    const elegibles = lista.filter((a) => a.perdida_esperada >= umbral_perdida_esperada);
    expect(elegibles.length).toBeGreaterThan(0);
    for (let i = 1; i < elegibles.length; i++) expect(elegibles[i - 1]!.monto_sugerido).toBeGreaterThanOrEqual(elegibles[i]!.monto_sugerido);
  });

  test("Gerencia puede filtrar por agencia", async () => {
    const r = await proc("ret.get_priorizacion", { usuario_id: await usuarioDe("ana.bazan0@demo.integra.test"), hoy: HOY, agencia: 4 });
    expect(new Set((r.analistas as Analista[]).map((a) => a.agencia_id))).toEqual(new Set([4]));
    expect(r.fondo.map((f: { agencia_id: number }) => f.agencia_id)).toEqual([4]);
  });

  test("la jefatura ve solo su agencia y el analista no puede verlo", async () => {
    const jefe = await proc("ret.get_priorizacion", { usuario_id: await usuarioDe("martin.salazar8@demo.integra.test"), hoy: HOY });
    expect(jefe.analistas.length).toBeGreaterThan(0);
    expect(new Set((jefe.analistas as Analista[]).map((a) => a.agencia_id))).toEqual(new Set([4]));
    expect(await execProcedure("ret.get_priorizacion", { usuario_id: await usuarioDe("rosa.vasquez41@demo.integra.test"), hoy: HOY })).toMatchObject({
      codigo: "PROHIBIDO",
      status: 403,
    });
  });
});

describe("retención dentro del perfilado", () => {
  test("cada analista del perfil trae la misma prioridad, costo y monto que /retencion", async () => {
    const usuario_id = await usuarioDe("patricia.linares1@demo.integra.test");
    const [perfil, ret] = await Promise.all([
      proc("kpi.get_perfil_analistas", { usuario_id, hoy: HOY }),
      proc("ret.get_priorizacion", { usuario_id, hoy: HOY }),
    ]);
    const porId = new Map((ret.analistas as (Analista & { analista_id: string })[]).map((a) => [a.analista_id, a]));
    expect(perfil.retencion.modelo.version).toBe(ret.modelo.version);
    expect(perfil.retencion.fondo).toEqual(ret.fondo);
    for (const a of perfil.analistas as { analista_id: string; retencion: Analista | null }[]) {
      const esperado = porId.get(a.analista_id)!;
      expect(a.retencion).toMatchObject({
        prioridad: esperado.prioridad,
        perdida_esperada: esperado.perdida_esperada,
        monto_sugerido: esperado.monto_sugerido,
        costo: { total: esperado.costo.total },
      });
    }
  });
});
