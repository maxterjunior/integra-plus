import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, exigirSesion, ipDe } from "../auth";
import { proc } from "../db";

export const rutasCoyuntura = new Elysia({ prefix: "/coyuntura", tags: ["Modo Coyuntura"] })
  .use(autenticacion)
  .get("/eventos", ({ usuario }) => (exigirSesion(usuario), proc("coy.get_eventos", {})), {
    detail: { summary: "Eventos de coyuntura (alertas climáticas, emergencias) y agencias afectadas" },
  })
  .get("/eventos/:id", ({ usuario, params }) => proc("coy.get_evento_by_id", { ...contexto(exigirSesion(usuario), null), id: params.id }), {
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    detail: { summary: "Detalle del evento: señales, análogos históricos (SBS), ajuste por agencia y clientes a cuidar" },
  })
  .post(
    "/eventos/:id/decision",
    ({ usuario, params, body, request, server }) =>
      proc("coy.decidir_evento", { ...contexto(exigirRol(usuario, "JEFATURA", "GERENCIA"), ipDe(server, request)), id: params.id, ...body }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        accion: t.Union([t.Literal("VALIDAR"), t.Literal("ACTIVAR"), t.Literal("DESCARTAR")]),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: { summary: "Jefatura valida, Gerencia activa (ajusta metas de los ciclos afectados) o descarta el evento" },
    },
  );
