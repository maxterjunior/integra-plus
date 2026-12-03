import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirSesion } from "../auth";
import { proc } from "../db";

export const rutasCatalogo = new Elysia({ tags: ["Catálogos y analistas"] })
  .use(autenticacion)
  .get("/contexto", () => proc("kpi.get_contexto", contexto(null, null)), {
    detail: { summary: "Fecha de la demo y periodo en curso (no requiere sesión)" },
  })
  .get("/agencias", ({ usuario }) => (exigirSesion(usuario), proc("org.get_agencias", {})), { detail: { summary: "Agencias con su zona" } })
  .get("/indicadores", ({ usuario }) => (exigirSesion(usuario), proc("kpi.get_indicadores", {})), {
    detail: { summary: "Definición de los 16 indicadores" },
  })
  .get("/reglas", ({ usuario }) => (exigirSesion(usuario), proc("inc.get_reglas", {})), {
    detail: { summary: "Reglas versionadas (Mi Meta, niveles, puntos de misión, pesos de coyuntura)" },
  })
  .get("/niveles", ({ usuario }) => (exigirSesion(usuario), proc("inc.get_niveles", {})), { detail: { summary: "Niveles Bronce a Diamante" } })
  .get("/analistas", ({ usuario, query }) => proc("org.get_analistas", { ...contexto(exigirSesion(usuario), null), agencia: query.agencia }), {
    query: t.Object({ agencia: t.Optional(t.Numeric()) }),
    detail: { summary: "Analistas visibles para el usuario" },
  })
  .get(
    "/analistas/:id/resumen",
    ({ usuario, params }) => proc("org.get_analista_resumen", { ...contexto(exigirSesion(usuario), null), analista_id: params.id }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      detail: { summary: "Ficha del analista: KPIs del último cierre, puntos y misiones" },
    },
  )
  .get(
    "/analistas/:id/kpis",
    ({ usuario, params, query }) => proc("kpi.get_kpis_analista", { ...contexto(exigirSesion(usuario), null), analista_id: params.id, ...query }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      query: t.Object({ desde: t.Optional(t.Numeric()), hasta: t.Optional(t.Numeric()), indicador: t.Optional(t.String()) }),
      detail: { summary: "Serie mensual de indicadores del analista con la referencia de su agencia" },
    },
  );
