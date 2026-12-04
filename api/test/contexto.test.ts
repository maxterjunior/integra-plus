/**
 * Mantenedor de la pestaña Contexto de Metas (postgres/meta/reglas/parametros_contexto.sql, regla CONTEXTO_META).
 * Necesitan la base levantada y las funciones instaladas (`bun run db:funciones`).
 * Los cambios se hacen dentro de una transacción que siempre se revierte.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "../src/db";

const HOY = "2026-12-19";

async function usuarioCon(rol: string): Promise<string> {
  const [f] = await sql`select usuario_id::text as id from org.usuario_rol where rol_id = ${rol} limit 1`;
  return f.id;
}

type Res = { r?: any; hint?: string };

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

const guardar = async (tx: typeof sql, req: Record<string, unknown>) =>
  (await tx`select meta.save_parametros_contexto(${{ hoy: HOY, ...req }}::json) as r`)[0].r;
const leer = async (tx: typeof sql, usuario_id: string) =>
  (await tx`select meta.get_parametros_contexto(${{ usuario_id, hoy: HOY }}::json) as r`)[0].r;

describe("meta.save_parametros_contexto", () => {
  test("gerencia publica una versión nueva y el analista la recibe en mi-meta", async () => {
    const g = await usuarioCon("GERENCIA");
    const [a] = await sql`select ur.usuario_id::text as id from org.usuario_rol ur
                          join meta.oferta o on o.analista_id = ur.usuario_id
                          where ur.rol_id = 'ANALISTA' limit 1`;
    const { r } = await sinGrabar(async (tx) => {
      const antes = await leer(tx, g);
      const guardado = await guardar(tx, {
        usuario_id: g,
        parametros: { titulo: "  Clima y agencia  ", mostrar: { nota: false }, criterios: { max_factores: 3 }, ignorado: 1 },
      });
      const despues = await leer(tx, g);
      const mm = (await tx`select meta.get_mi_meta(${{ usuario_id: a.id, hoy: HOY }}::json) as r`)[0].r;
      return { antes, guardado, despues, mm };
    });
    expect(r.guardado.version).toBe(r.antes.vigente.version + 1);
    expect(r.despues.vigente.parametros).toMatchObject({
      titulo: "Clima y agencia",
      mostrar: { evento: true, condiciones: true, criterios: true, nota: false },
      criterios: { max_factores: 3, realidad_nacional: true },
    });
    expect(r.despues.vigente.parametros.ignorado).toBeUndefined();
    expect(r.mm.contexto.titulo).toBe("Clima y agencia");
  });

  test("restablecer vuelve a los valores por defecto", async () => {
    const g = await usuarioCon("GERENCIA");
    const { r } = await sinGrabar(async (tx) => {
      await guardar(tx, { usuario_id: g, parametros: { subtitulo: "" } });
      await guardar(tx, { usuario_id: g, restablecer: true });
      return leer(tx, g);
    });
    expect(r.vigente.parametros).toEqual(r.por_defecto);
  });

  test("rechaza parámetros inválidos, ocultar todo y a quien no es gerencia", async () => {
    const g = await usuarioCon("GERENCIA");
    const a = await usuarioCon("ANALISTA");
    const intento = (req: Record<string, unknown>) => sinGrabar((tx) => guardar(tx, req));
    expect(await intento({ usuario_id: a, parametros: { titulo: "Hola" } })).toEqual({ hint: "PROHIBIDO|403" });
    expect(await intento({ usuario_id: g, parametros: { titulo: "x" } })).toEqual({ hint: "PARAMETROS_INVALIDOS|422" });
    expect(await intento({ usuario_id: g, parametros: { criterios: { max_factores: 0 } } })).toEqual({ hint: "PARAMETROS_INVALIDOS|422" });
    expect(await intento({ usuario_id: g, parametros: { mostrar: { evento: "si" } } })).toEqual({ hint: "PARAMETROS_INVALIDOS|422" });
    expect(await intento({ usuario_id: g, parametros: { mostrar: { evento: false, condiciones: false, criterios: false } } })).toEqual({
      hint: "PARAMETROS_INVALIDOS|422",
    });
    expect(await intento({ usuario_id: g, parametros: { condiciones: { evento: false, cierre: false, mora: false } } })).toEqual({
      hint: "PARAMETROS_INVALIDOS|422",
    });
    expect(await intento({ usuario_id: g, parametros: {} })).toEqual({ hint: "SIN_CAMBIOS|422" });
  }, 30000);
});
