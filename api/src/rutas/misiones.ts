import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, exigirSesion, ipDe } from "../auth";
import { proc } from "../db";

export const rutasMisiones = new Elysia({ prefix: "/misiones", tags: ["Misiones"] })
  .use(autenticacion)
  .get("/", ({ usuario, query }) => proc("mis.get_misiones", { ...contexto(exigirSesion(usuario), null), analista_id: query.analista, estado: query.estado }), {
    query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })), estado: t.Optional(t.String()) }),
    detail: { summary: "Misiones visibles (propias, de la agencia o todas, según el rol)" },
  })
  .get("/:id", ({ usuario, params }) => proc("mis.get_mision_by_id", { ...contexto(exigirSesion(usuario), null), id: params.id }), {
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    detail: { summary: "Detalle de una misión con evidencias y validaciones" },
  })
  .post(
    "/:id/evidencias",
    ({ usuario, params, body, request, server }) =>
      proc("mis.save_evidencia", { ...contexto(exigirRol(usuario, "ANALISTA"), ipDe(server, request)), id: params.id, ...body }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        tipo: t.Union([t.Literal("ARCHIVO"), t.Literal("CHECKLIST"), t.Literal("INDICADOR_SISTEMA"), t.Literal("CERTIFICADO")]),
        descripcion: t.String({ minLength: 3, maxLength: 500 }),
        uri: t.Optional(t.String({ maxLength: 1000 })),
        contenido: t.Optional(t.String({ maxLength: 100000, description: "Texto o base64 del archivo; se usa para detectar duplicados" })),
      }),
      detail: { summary: "Carga una evidencia; al completar las requeridas pasa a validación" },
    },
  )
  .post(
    "/:id/validacion",
    ({ usuario, params, body, request, server }) =>
      proc("mis.validar_mision", { ...contexto(exigirRol(usuario, "JEFATURA"), ipDe(server, request)), id: params.id, ...body }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        decision: t.Union([t.Literal("APROBADA"), t.Literal("RECHAZADA"), t.Literal("DEVUELTA")]),
        motivo: t.String({ minLength: 3, maxLength: 500 }),
      }),
      detail: { summary: "Jefatura valida la misión; si la aprueba, acredita los puntos" },
    },
  );
