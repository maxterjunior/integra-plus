import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, exigirSesion, ipDe } from "../auth";
import { proc } from "../db";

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
      detail: { summary: "Metas del ciclo (Segura, Retadora, Ambiciosa), avance y compromiso" },
    },
  )
  .post(
    "/compromiso",
    ({ usuario, request, server }) => proc("meta.save_compromiso", contexto(exigirRol(usuario, "ANALISTA"), ipDe(server, request))),
    { detail: { summary: "Pide comprometerse con la meta Ambiciosa (RN-06: hasta el día 10)" } },
  )
  .post(
    "/simular",
    ({ usuario, body }) => {
      const { analista, ...plan } = body;
      return proc("meta.simular_meta", { ...contexto(exigirSesion(usuario), null), analista_id: analista, ...plan });
    },
    {
      body: t.Object({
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
      }),
      detail: { summary: "Tu yo del futuro: proyecta bono, puntos y nivel con lo que planeas colocar, colaborar y aprender" },
    },
  )
  .get("/historial", ({ usuario, query }) => proc("meta.get_historial", { ...contexto(exigirSesion(usuario), null), analista_id: query.analista }), {
    query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
    detail: { summary: "Liquidaciones de ciclos anteriores: bono, puntos y regla aplicada" },
  });
