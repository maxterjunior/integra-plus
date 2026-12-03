import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol } from "../auth";
import { proc } from "../db";

/** Mismo alcance que el perfilado: la jefatura ve su agencia (lo filtra la función SQL); el analista no ve su riesgo. */
const LECTORES = ["JEFATURA", "GERENCIA", "RRHH", "COMITE", "ADMIN", "AUDITOR"] as const;

export const rutasRetencion = new Elysia({ tags: ["Retención"] })
  .use(autenticacion)
  .get(
    "/retencion",
    ({ usuario, query }) =>
      proc("ret.get_priorizacion", { ...contexto(exigirRol(usuario, ...LECTORES), null), agencia: query.agencia }),
    {
      query: t.Object({ agencia: t.Optional(t.Numeric()) }),
      detail: {
        summary:
          "Riesgo de fuga × costo de perder a cada analista: prioridad, causas (SHAP), acciones y monto sugerido del fondo de retención",
      },
    },
  );
