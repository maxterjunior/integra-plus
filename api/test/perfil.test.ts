/**
 * Perfilado y ponderación del analista (postgres/kpi/perfil_analista.sql).
 * Necesitan la base levantada, cargada con etl/generar_sintetico.py y las funciones instaladas (`bun run db:funciones`).
 * Los cambios de parámetros se hacen dentro de una transacción que siempre se revierte.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "../src/db";

const HOY = "2026-12-19";

async function usuarioCon(rol: string): Promise<string> {
  const [f] = await sql`select usuario_id::text as id from org.usuario_rol where rol_id = ${rol} limit 1`;
  return f.id;
}

type Res = { r?: any; hint?: string };

/** Ejecuta varias llamadas en una transacción revertida; devuelve el resultado de la última o el HINT del error. */
async function sinGrabar(pasos: (tx: typeof sql) => Promise<any>): Promise<Res> {
  const ROLLBACK = new Error("rollback");
  let salida: Res = {};
  await sql
    .begin(async (tx) => {
      try {
        salida = { r: await pasos(tx as unknown as typeof sql) };
      } catch (e) {
        salida = { hint: (e as { hint?: string }).hint };
      }
      throw ROLLBACK;
    })
    .catch((err) => {
      if (err !== ROLLBACK) throw err;
    });
  return salida;
}

const perfil = async (tx: typeof sql, req: Record<string, unknown>) =>
  (await tx`select kpi.get_perfil_analistas(${req}::json) as r`)[0].r;

describe("kpi.get_perfil_analistas", () => {
  test("gerencia ve a todos con desempeño 0..100 y fuga con nivel de los umbrales de la regla", async () => {
    const g = await usuarioCon("GERENCIA");
    const { r } = await sinGrabar((tx) => perfil(tx, { usuario_id: g, hoy: HOY }));
    expect(r.analistas.length).toBeGreaterThan(0);
    const [{ p }] = await sql`select parametros->'fuga'->'umbrales' as p from inc.regla_version
                              where codigo = 'PERFIL_PONDERACION' order by version desc limit 1`;
    for (const a of r.analistas) {
      expect(a.desempeno.indice).toBeGreaterThanOrEqual(0);
      expect(a.desempeno.indice).toBeLessThanOrEqual(100);
      expect(Object.keys(p)).toContain(a.fuga.nivel);
    }
  });

  test("la jefatura solo ve su agencia", async () => {
    const [j] = await sql`select usuario_id::text as id, agencia_id from org.usuario_rol
                          where rol_id = 'JEFATURA' and not org.es_institucional(usuario_id, ${HOY}::date) limit 1`;
    const { r } = await sinGrabar((tx) => perfil(tx, { usuario_id: j.id, hoy: HOY }));
    expect(r.analistas.length).toBeGreaterThan(0);
    expect(new Set(r.analistas.map((a: { agencia_id: number }) => a.agencia_id))).toEqual(new Set([j.agencia_id]));
  });

  test("un analista no puede ver el perfilado", async () => {
    const a = await usuarioCon("ANALISTA");
    expect(await sinGrabar((tx) => perfil(tx, { usuario_id: a, hoy: HOY }))).toEqual({ hint: "PROHIBIDO|403" });
  });
});

describe("kpi.save_parametros_perfil", () => {
  test("bajar el tope de clientes de una categoría sube su saturación al instante", async () => {
    const g = await usuarioCon("GERENCIA");
    const { r } = await sinGrabar(async (tx) => {
      const antes = await perfil(tx, { usuario_id: g, hoy: HOY });
      const a = antes.analistas.find((x: any) => x.cartera.clientes > 0);
      const cat = a.perfil.categoria;
      const [{ p }] = await tx`select parametros as p from inc.regla_version where codigo = 'PERFIL_CATEGORIAS' order by version desc limit 1`;
      p[cat].clientes = [p[cat].clientes[0] / 2, p[cat].clientes[1] / 2];
      const guardado = (await tx`select kpi.save_parametros_perfil(${{ usuario_id: g, hoy: HOY, codigo: "PERFIL_CATEGORIAS", parametros: p, motivo: "prueba" }}::json) as r`)[0].r;
      const despues = await perfil(tx, { usuario_id: g, hoy: HOY, analista_id: a.analista_id });
      return { a, guardado, d: despues.analistas[0], version: despues.reglas.PERFIL_CATEGORIAS.version };
    });
    expect(r.d.cartera.saturacion_clientes).toBeCloseTo(r.a.cartera.saturacion_clientes * 2, 3);
    expect(r.version).toBe(r.guardado.version);
  });

  test("restablecer vuelve a los parámetros de la versión 1", async () => {
    const g = await usuarioCon("GERENCIA");
    const { r } = await sinGrabar(async (tx) => {
      const req = { usuario_id: g, hoy: HOY, codigo: "PROVISION_SBS" };
      await tx`select kpi.save_parametros_perfil(${{ ...req, parametros: { tramos: [{ hasta: null, tasa: 1 }] } }}::json)`;
      const res = (await tx`select kpi.save_parametros_perfil(${{ ...req, restablecer: true }}::json) as r`)[0].r;
      const [{ v1 }] = await tx`select parametros as v1 from inc.regla_version where codigo = 'PROVISION_SBS' and version = 1`;
      return { res, v1 };
    });
    expect(r.res.parametros).toEqual(r.v1);
  });

  test("rechaza parámetros mal formados y a quien no tiene rol", async () => {
    const g = await usuarioCon("GERENCIA");
    const j = await usuarioCon("ANALISTA");
    const malo = { usuario_id: g, hoy: HOY, codigo: "PROVISION_SBS", parametros: { tramos: [{ hasta: 8, tasa: 2 }] } };
    expect(await sinGrabar((tx) => tx`select kpi.save_parametros_perfil(${malo}::json)`)).toEqual({ hint: "PARAMETROS_INVALIDOS|422" });
    expect(await sinGrabar((tx) => tx`select kpi.save_parametros_perfil(${{ ...malo, usuario_id: j }}::json)`)).toEqual({ hint: "PROHIBIDO|403" });
  });
});

describe("kpi.get_mi_desempeno", () => {
  test("el analista ve su desempeño por dimensión (0..100) y el promedio de su agencia, sin datos de fuga", async () => {
    const a = await usuarioCon("ANALISTA");
    const { r } = await sinGrabar((tx) => tx`select kpi.get_mi_desempeno(${{ usuario_id: a, hoy: HOY }}::json) as r`.then((f) => f[0].r));
    expect(Object.keys(r.dimensiones).length).toBeGreaterThanOrEqual(3);
    for (const [k, d] of Object.entries(r.dimensiones as Record<string, { puntaje: number }>)) {
      expect(d.puntaje).toBeGreaterThanOrEqual(0);
      expect(d.puntaje).toBeLessThanOrEqual(100);
      expect(r.agencia[k]).toBeGreaterThanOrEqual(0);
    }
    expect(r.fuga).toBeUndefined();
    expect(r.retencion).toBeUndefined();
  });

  test("quien no es analista no lo usa", async () => {
    const g = await usuarioCon("GERENCIA");
    expect(await sinGrabar((tx) => tx`select kpi.get_mi_desempeno(${{ usuario_id: g, hoy: HOY }}::json)`)).toEqual({ hint: "PROHIBIDO|403" });
  });
});
