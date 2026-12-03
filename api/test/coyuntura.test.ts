/**
 * Alcance de las decisiones del Modo Coyuntura (postgres/coy/eventos.sql).
 * Necesitan la base levantada y las funciones instaladas: `bun run db:funciones`.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "../src/db";

const HOY = "2026-12-19";

/** Un evento con una jefatura de agencia afectada y otra de agencia no afectada (ninguna con Gerencia). */
async function escenario() {
  const [fila] = await sql`
    select * from (select e.evento_id::text as evento,
           (select ur.usuario_id::text from org.usuario_rol ur
             where ur.rol_id = 'JEFATURA' and ur.vigente_desde <= ${HOY}::date
               and (ur.vigente_hasta is null or ur.vigente_hasta >= ${HOY}::date)
               and ur.agencia_id in (select agencia_id from coy.evento_agencia where evento_id = e.evento_id)
               and not org.tiene_rol(ur.usuario_id, ${HOY}::date, 'GERENCIA')
             limit 1) as jefe_afectada,
           (select ur.usuario_id::text from org.usuario_rol ur
             where ur.rol_id = 'JEFATURA' and ur.vigente_desde <= ${HOY}::date
               and (ur.vigente_hasta is null or ur.vigente_hasta >= ${HOY}::date)
               and not org.tiene_rol(ur.usuario_id, ${HOY}::date, 'GERENCIA')
               and not (org.agencias_jefatura(ur.usuario_id, ${HOY}::date)
                        && array(select agencia_id from coy.evento_agencia where evento_id = e.evento_id))
             limit 1) as jefe_otra
    from coy.evento e) x
    where jefe_afectada is not null and jefe_otra is not null
    limit 1`;
  return fila as { evento: string; jefe_afectada: string; jefe_otra: string } | undefined;
}

const descartar = (usuario: string, evento: string) => ({
  usuario_id: usuario, hoy: HOY, ahora: `${HOY}T10:00:00-05:00`, ip: null, id: evento, accion: "DESCARTAR", motivo: "prueba",
});

/**
 * Llama a coy.decidir_evento dentro de una transacción que siempre se revierte, para no tocar los datos de la demo
 * aunque la regla falle. Deja antes el evento en PROPUESTO (descartable) para no depender del estado de la base.
 * Devuelve el resultado o el HINT 'CODIGO|status' del error de negocio.
 */
async function decidirSinGrabar(req: Record<string, unknown>): Promise<{ resultado?: { estado: string }; hint?: string }> {
  const ROLLBACK = new Error("rollback");
  let salida: { resultado?: { estado: string }; hint?: string } = {};
  await sql
    .begin(async (tx) => {
      await tx`update coy.evento set estado = 'PROPUESTO' where evento_id = ${req.id as string}::uuid`;
      try {
        const [{ r }] = await tx`select coy.decidir_evento(${req}::json) as r`;
        salida = { resultado: r };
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

describe("coy.decidir_evento DESCARTAR", () => {
  test("una jefatura de una agencia no afectada no puede descartar el evento", async () => {
    const e = await escenario();
    if (!e) throw new Error("La base no tiene un evento con jefaturas de agencias afectadas y no afectadas.");
    expect(await decidirSinGrabar(descartar(e.jefe_otra, e.evento))).toEqual({ hint: "PROHIBIDO|403" });
  });

  test("la jefatura de una agencia afectada sí puede", async () => {
    const e = await escenario();
    if (!e) throw new Error("La base no tiene un evento con jefaturas de agencias afectadas y no afectadas.");
    expect((await decidirSinGrabar(descartar(e.jefe_afectada, e.evento))).resultado?.estado).toBe("DESCARTADO");
  });
});
