import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, ipDe } from "../auth";
import { proc } from "../db";

export const rutasGerencia = new Elysia({ tags: ["Gerencia"] })
  .use(autenticacion)
  .get(
    "/gerencia/tablero",
    ({ usuario, query }) => proc("meta.get_tablero_gerencia", { ...contexto(exigirRol(usuario, "GERENCIA", "ADMIN"), null), agencia: query.agencia }),
    {
      query: t.Object({ agencia: t.Optional(t.Numeric()) }),
      detail: { summary: "Tablero gerencial: avance del mes por agencia, tendencia, último cierre, analistas, alertas y cartera" },
    },
  )
  // Mantenedor de parámetros: puntos que aporta cada criterio de las metas (reglas MI_META y DESARROLLO)
  .get("/gerencia/parametros/metas", ({ usuario }) => proc("meta.get_parametros_metas", contexto(exigirRol(usuario, "GERENCIA", "ADMIN"), null)), {
    detail: { summary: "Puntos de cada criterio de las metas: versión vigente e historial de MI_META y DESARROLLO" },
  })
  .put(
    "/gerencia/parametros/metas/:codigo",
    ({ usuario, params, body, server, request }) =>
      proc("meta.save_parametros_metas", {
        ...contexto(exigirRol(usuario, "GERENCIA", "ADMIN"), ipDe(server, request)),
        codigo: params.codigo,
        ...body,
      }),
    {
      params: t.Object({ codigo: t.Union([t.Literal("MI_META"), t.Literal("DESARROLLO")]) }),
      body: t.Object({
        parametros: t.Optional(t.Record(t.String(), t.Any())),
        restablecer: t.Optional(t.Boolean()),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: {
        summary: "Publica una versión nueva de los puntos de las metas (el simulador la usa al instante)",
        description:
          "Solo se leen los campos de puntos (y el monto promedio del cliente recuperado); el resto de la regla se copia. `restablecer: true` vuelve a la versión 1. Queda en la bitácora.",
      },
    },
  );
