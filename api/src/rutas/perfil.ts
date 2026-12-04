import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, ipDe } from "../auth";
import { proc } from "../db";

/** Quién ve el perfilado (la jefatura solo su agencia: lo filtra la función SQL) y quién cambia sus reglas. */
const LECTORES = ["JEFATURA", "GERENCIA", "RRHH", "COMITE", "ADMIN", "AUDITOR"] as const;
const EDITORES = ["GERENCIA", "COMITE", "RRHH", "ADMIN"] as const;

export const rutasPerfil = new Elysia({ tags: ["Perfilado"] })
  .use(autenticacion)
  .get(
    "/perfil/analistas",
    ({ usuario, query }) => proc("kpi.get_perfil_analistas", { ...contexto(exigirRol(usuario, ...LECTORES), null), ...query }),
    {
      query: t.Object({
        periodo: t.Optional(t.Numeric()),
        agencia: t.Optional(t.Numeric()),
        analista_id: t.Optional(t.String({ format: "uuid" })),
      }),
      detail: {
        summary: "Perfil de cada analista: cartera, calidad, productividad, incentivos, índice de desempeño y riesgo de fuga",
        description: "Por defecto usa el último mes cerrado. Todos los topes, pesos y umbrales salen de las reglas PERFIL_CATEGORIAS, PERFIL_PONDERACION y PROVISION_SBS.",
      },
    },
  )
  .get(
    "/perfil/mio",
    ({ usuario, query }) => proc("kpi.get_mi_desempeno", { ...contexto(exigirRol(usuario, "ANALISTA"), null), ...query }),
    {
      query: t.Object({ periodo: t.Optional(t.Numeric()) }),
      detail: {
        summary: "Desempeño del propio analista por dimensión (gráfico de araña) y el promedio de su agencia",
        description: "Por defecto usa el último mes cerrado. No incluye riesgo de fuga ni retención.",
      },
    },
  )
  .get("/perfil/parametros", ({ usuario }) => proc("kpi.get_parametros_perfil", contexto(exigirRol(usuario, ...LECTORES), null)), {
    detail: { summary: "Reglas vigentes del perfilado y su historial de versiones" },
  })
  .put(
    "/perfil/parametros/:codigo",
    ({ usuario, params, body, server, request }) =>
      proc("kpi.save_parametros_perfil", {
        ...contexto(exigirRol(usuario, ...EDITORES), ipDe(server, request)),
        codigo: params.codigo,
        ...body,
      }),
    {
      params: t.Object({ codigo: t.Union([t.Literal("PERFIL_CATEGORIAS"), t.Literal("PERFIL_PONDERACION"), t.Literal("PROVISION_SBS")]) }),
      body: t.Object({
        parametros: t.Optional(t.Record(t.String(), t.Any())),
        restablecer: t.Optional(t.Boolean()),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: {
        summary: "Publica una versión nueva de una regla del perfilado (se aplica al instante)",
        description: "Envía `parametros` completos, o `restablecer: true` para volver a los valores de la versión 1. Queda en la bitácora.",
      },
    },
  );
