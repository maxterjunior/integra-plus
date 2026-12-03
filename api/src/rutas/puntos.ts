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
    { detail: { summary: "Catálogo de recompensas (para analistas indica si puede canjear cada una)" } },
  )
  .get("/canjes", ({ usuario }) => proc("inc.get_canjes", contexto(exigirRol(usuario, "ANALISTA"), null)), {
    detail: { summary: "Canjes del analista con su estado de entrega" },
  })
  .post(
    "/canjes",
    ({ usuario, body, request, server }) =>
      proc("inc.save_canje", { ...contexto(exigirRol(usuario, "ANALISTA"), ipDe(server, request)), recompensa_id: body.recompensa_id }),
    {
      body: t.Object({ recompensa_id: t.Integer({ minimum: 1 }) }),
      detail: { summary: "Canjea una recompensa con los puntos disponibles" },
    },
  );
