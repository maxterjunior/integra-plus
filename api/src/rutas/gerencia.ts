import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol } from "../auth";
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
  );
