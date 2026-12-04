import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol } from "../auth";
import { proc } from "../db";

/**
 * "Mi Cartera" del analista (postgres/meta/cartera/): mini dashboard de la cartera vigente, lista de clientes y
 * notas propias por cliente. Las acciones sugeridas y el análisis con IA salen de /ruta.
 * Las notas necesitan postgres/migracion_cartera.sql; sin ella responden 503 `MIGRACION_PENDIENTE`.
 */
const cliente = t.Object({ id: t.String({ format: "uuid" }) });

export const rutasCartera = new Elysia({ prefix: "/cartera", tags: ["Mi Cartera"] })
  .use(autenticacion)
  .get("/", ({ usuario }) => proc("meta.get_cartera", contexto(exigirRol(usuario, "ANALISTA"), null)), {
    detail: { summary: "Resumen de la cartera (estado, saldo, mora, cobros y rubros) y sus clientes con la última nota" },
  })
  .get(
    "/clientes/:id/notas",
    ({ usuario, params }) => proc("meta.get_notas_cliente", { ...contexto(exigirRol(usuario, "ANALISTA"), null), cliente_id: params.id }),
    { params: cliente, detail: { summary: "Notas del analista sobre un cliente, de la más reciente a la más antigua" } },
  )
  .post(
    "/clientes/:id/notas",
    ({ usuario, params, body }) =>
      proc("meta.save_nota_cliente", { ...contexto(exigirRol(usuario, "ANALISTA"), null), cliente_id: params.id, ...body }),
    {
      params: cliente,
      body: t.Object({
        texto: t.String({ minLength: 3, maxLength: 1000 }),
        tipo: t.Optional(t.Union([t.Literal("NOTA"), t.Literal("ACUERDO"), t.Literal("RECORDATORIO")])),
      }),
      detail: { summary: "Agrega una nota (o acuerdo, o recordatorio) sobre un cliente de tu cartera" },
    },
  )
  .delete(
    "/notas/:id",
    ({ usuario, params }) => proc("meta.delete_nota_cliente", { ...contexto(exigirRol(usuario, "ANALISTA"), null), nota_id: params.id }),
    { params: t.Object({ id: t.Numeric() }), detail: { summary: "Borra una nota propia" } },
  );
