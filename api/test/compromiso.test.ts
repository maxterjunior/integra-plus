/**
 * RN-06: la Retadora se acepta hasta el día 10 o, después, al cumplir la Segura (el reto se "desbloquea").
 * Necesitan la base levantada, cargada con etl/generar_sintetico.py y las funciones instaladas (`bun run db:funciones`).
 * Cada prueba corre en una transacción que se deshace: no deja compromisos guardados.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "../src/db";

const HOY = "2026-12-19"; // pasado el día 10
const AHORA = "2026-12-19T10:00:00-05:00";

/** Analista sin compromiso en el ciclo publicado, con la Segura cumplida o no. */
async function analista(cumplida: boolean): Promise<string> {
  const filas = await sql`
    select o.analista_id::text as id
    from meta.oferta o join meta.ciclo c on c.ciclo_id = o.ciclo_id
    where o.nivel_meta = 'RETADORA' and c.periodo_id = ${Number(HOY.slice(0, 4) + HOY.slice(5, 7))} and c.estado = 'PUBLICADO'
      and not exists (select 1 from meta.compromiso_ambiciosa k join meta.oferta a using (oferta_id)
                      where a.ciclo_id = o.ciclo_id and a.analista_id = o.analista_id)
      and (coalesce((meta.avance_de(o.ciclo_id, o.analista_id, ${HOY}::date)->>'colocado')::numeric, 0) >= o.monto_vigente) = ${cumplida}
    limit 1`;
  expect(filas.length).toBe(1);
  return filas[0].id;
}

/** Ejecuta dentro de una transacción y la deshace siempre. */
async function sinGuardar<T>(fn: (tx: typeof sql) => Promise<T>): Promise<T> {
  const DESHACER = Symbol("deshacer");
  let resultado: T | undefined;
  try {
    await sql.begin(async (tx) => {
      resultado = await fn(tx as unknown as typeof sql);
      throw DESHACER;
    });
  } catch (e) {
    if (e !== DESHACER) throw e;
  }
  return resultado as T;
}

describe("RN-06: compromiso con la Retadora", () => {
  test("con la Segura cumplida se desbloquea pasado el día 10", async () => {
    const id = await analista(true);
    const r = await sinGuardar(async (tx) => {
      const [m] = await tx`select meta.get_mi_meta(${{ usuario_id: id, hoy: HOY }}::json) as r`;
      const [k] = await tx`select meta.save_compromiso(${{ usuario_id: id, hoy: HOY, ahora: AHORA, ip: null }}::json) as r`;
      return { puede: m.r.puedeComprometerse, compromiso: k.r };
    });
    expect(r.puede).toEqual({ valor: true, motivo: null });
    expect(r.compromiso.estado).toBe("PENDIENTE");
  });

  test("sin la Segura cumplida sigue bloqueada pasado el día 10", async () => {
    const id = await analista(false);
    const [m] = await sql`select meta.get_mi_meta(${{ usuario_id: id, hoy: HOY }}::json) as r`;
    expect(m.r.puedeComprometerse.valor).toBe(false);
    expect(m.r.puedeComprometerse.motivo).toContain("Se desbloquea al cumplir tu Segura");
    await expect(
      sinGuardar((tx) => tx`select meta.save_compromiso(${{ usuario_id: id, hoy: HOY, ahora: AHORA, ip: null }}::json) as r`),
    ).rejects.toThrow(/al cumplir tu Segura/);
  });
});
