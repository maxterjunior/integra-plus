import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, exigirSesion, ipDe, tieneRol } from "../auth";
import { proc } from "../db";

export const rutasPuntos = new Elysia({ tags: ["Puntos y recompensas"] })
  .use(autenticacion)
  .get("/puntos", ({ usuario, query }) => proc("inc.get_puntos", { ...contexto(exigirSesion(usuario), null), analista_id: query.analista }), {
    query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
    detail: { summary: "Saldo de puntos, nivel en vivo (12 meses) y libro de movimientos" },
  })
  .get(
    "/recompensas",
    ({ usuario }) => {
      const u = exigirSesion(usuario);
      return proc("inc.get_recompensas", { ...contexto(u, null), es_analista: tieneRol(u, "ANALISTA") });
    },
    { detail: { summary: "Catálogo de recompensas, sin restricciones de nivel (para analistas indica si puede canjear cada una)" } },
  )
  .get("/premios/resumen", ({ usuario }) => proc("inc.get_resumen_premios", contexto(exigirRol(usuario, "ANALISTA"), null)), {
    detail: { summary: "Movimiento del mes en Premios (ganados, canjeados, entregados), agencia y último teléfono de contacto" },
  })
  .get("/canjes", ({ usuario }) => proc("inc.get_canjes", contexto(exigirRol(usuario, "ANALISTA"), null)), {
    detail: { summary: "Canjes del analista con su estado de entrega" },
  })
  .post(
    "/canjes",
    ({ usuario, body, request, server }) =>
      proc("inc.save_canje", {
        ...contexto(exigirRol(usuario, "ANALISTA"), ipDe(server, request)),
        recompensa_id: body.recompensa_id,
        modalidad: body.modalidad,
        horario: body.horario,
        telefono: body.telefono,
        nota: body.nota,
      }),
    {
      body: t.Object({
        recompensa_id: t.Integer({ minimum: 1 }),
        modalidad: t.Optional(t.Union([t.Literal("AGENCIA"), t.Literal("SUPERVISOR")])),
        horario: t.Optional(t.Union([t.Literal("MANANA"), t.Literal("TARDE")])),
        telefono: t.Optional(t.String({ maxLength: 20 })),
        nota: t.Optional(t.String({ maxLength: 200 })),
      }),
      detail: { summary: "Canjea una recompensa con los puntos disponibles y los datos de entrega; devuelve el código de seguimiento" },
    },
  );
