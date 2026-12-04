import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, exigirSesion, ipDe } from "../auth";
import { proc } from "../db";
import { estadoAnalisis, iniciarAnalisis, type MiMetaSim, type ResultadoSim } from "../servicios/simulacion";

const cuerpoSimulacion = t.Object({
  renovaciones: t.Integer({ minimum: 0, maximum: 200 }),
  nuevos: t.Integer({ minimum: 0, maximum: 200 }),
  recuperados: t.Integer({ minimum: 0, maximum: 200 }),
  // desarrollo: suman puntos, no monto (regla DESARROLLO, con topes por mes)
  colaboraciones: t.Optional(t.Integer({ minimum: 0, maximum: 50 })),
  minicursos: t.Optional(t.Integer({ minimum: 0, maximum: 50 })),
  cursos: t.Optional(t.Integer({ minimum: 0, maximum: 50 })),
  monto_renovacion: t.Optional(t.Number({ minimum: 0, maximum: 500000 })),
  monto_nuevo: t.Optional(t.Number({ minimum: 0, maximum: 500000 })),
  analista: t.Optional(t.String({ format: "uuid" })),
});

export const rutasMiMeta = new Elysia({ prefix: "/mi-meta", tags: ["Mi Meta"] })
  .use(autenticacion)
  .get(
    "/",
    ({ usuario, query }) => proc("meta.get_mi_meta", { ...contexto(exigirSesion(usuario), null), analista_id: query.analista, periodo: query.periodo }),
    {
      query: t.Object({
        periodo: t.Optional(t.Numeric({ minimum: 202201, maximum: 209912 })),
        analista: t.Optional(t.String({ format: "uuid" })),
      }),
      detail: { summary: "Metas del ciclo (Segura y Retadora), avance y compromiso" },
    },
  )
  .post(
    "/compromiso",
    ({ usuario, request, server }) => proc("meta.save_compromiso", contexto(exigirRol(usuario, "ANALISTA"), ipDe(server, request))),
    { detail: { summary: "Pide comprometerse con la meta Retadora (RN-06: hasta el día 10)" } },
  )
  .post(
    "/simular",
    ({ usuario, body }) => {
      const { analista, ...plan } = body;
      return proc("meta.simular_meta", { ...contexto(exigirSesion(usuario), null), analista_id: analista, ...plan });
    },
    {
      body: cuerpoSimulacion,
      detail: { summary: "Tu yo del futuro: proyecta bono, puntos y nivel con lo que planeas colocar, colaborar y aprender" },
    },
  )
  .post(
    "/simular/ia",
    async ({ usuario, body }) => {
      const u = exigirSesion(usuario);
      const { analista, ...plan } = body;
      const ctx = { ...contexto(u, null), analista_id: analista };
      const [miMeta, simulacion] = await Promise.all([
        proc<MiMetaSim>("meta.get_mi_meta", ctx),
        proc<ResultadoSim>("meta.simular_meta", { ...ctx, ...plan }),
      ]);
      return iniciarAnalisis(u.id, miMeta, simulacion);
    },
    {
      body: cuerpoSimulacion,
      detail: {
        summary: "Inicia en segundo plano el análisis de la simulación con la IA; el resultado se consulta con GET /mi-meta/simular/ia/:id",
        description: "`estado`: ANALIZANDO mientras la IA trabaja; LISTO (con `analisis`, y `aviso` si quedó por reglas) o ERROR.",
      },
    },
  )
  .get("/simular/ia/:id", ({ usuario, params }) => estadoAnalisis(exigirSesion(usuario).id, params.id), {
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    detail: { summary: "Estado del análisis con IA de una simulación" },
  })
  .get("/historial", ({ usuario, query }) => proc("meta.get_historial", { ...contexto(exigirSesion(usuario), null), analista_id: query.analista }), {
    query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
    detail: { summary: "Liquidaciones de ciclos anteriores: bono, puntos y regla aplicada" },
  });
