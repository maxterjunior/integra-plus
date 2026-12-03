import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, ipDe } from "../auth";
import { proc } from "../db";

const VEN_CICLOS = ["JEFATURA", "GERENCIA", "RRHH", "COMITE", "AUDITOR", "ADMIN"] as const;

export const rutasCiclos = new Elysia({ tags: ["Ciclos y revisión"] })
  .use(autenticacion)
  .get("/ciclos", ({ usuario, query }) => proc("meta.get_ciclos", { ...contexto(exigirRol(usuario, ...VEN_CICLOS), null), ...query }), {
    query: t.Object({ periodo: t.Optional(t.Numeric()), agencia: t.Optional(t.Numeric()) }),
    detail: { summary: "Ciclos visibles con avance de la revisión" },
  })
  .get("/ciclos/:id", ({ usuario, params }) => proc("meta.get_ciclo_by_id", { ...contexto(exigirRol(usuario, ...VEN_CICLOS), null), id: params.id }), {
    params: t.Object({ id: t.Number() }),
    detail: { summary: "Detalle del ciclo: ofertas por analista, cobertura y presupuesto (RN-10)" },
  })
  .post(
    "/ofertas/:id/revision",
    ({ usuario, params, body, request, server }) =>
      proc("meta.save_revision_oferta", { ...contexto(exigirRol(usuario, "JEFATURA"), ipDe(server, request)), id: params.id, ...body }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        decision: t.Union([t.Literal("APROBADO"), t.Literal("AJUSTADO"), t.Literal("DEVUELTO")]),
        monto: t.Optional(t.Number({ minimum: 0 })),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: { summary: "Jefatura aprueba, ajusta (±10%, RN-09) o devuelve una meta" },
    },
  )
  .post(
    "/ciclos/:id/enviar",
    ({ usuario, params, request, server }) => proc("meta.enviar_ciclo", { ...contexto(exigirRol(usuario, "JEFATURA"), ipDe(server, request)), id: params.id }),
    { params: t.Object({ id: t.Number() }), detail: { summary: "Jefatura envía el ciclo revisado a Gerencia" } },
  )
  .post(
    "/ciclos/:id/decision",
    ({ usuario, params, body, request, server }) =>
      proc("meta.decidir_ciclo", { ...contexto(exigirRol(usuario, "GERENCIA"), ipDe(server, request)), id: params.id, ...body }),
    {
      params: t.Object({ id: t.Number() }),
      body: t.Object({
        decision: t.Union([t.Literal("APROBADO"), t.Literal("DEVUELTO")]),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: { summary: "Gerencia aprueba (reserva presupuesto) o devuelve el ciclo" },
    },
  )
  .post(
    "/ciclos/:id/publicar",
    ({ usuario, params, request, server }) =>
      proc("meta.publicar_ciclo", { ...contexto(exigirRol(usuario, "GERENCIA", "ADMIN"), ipDe(server, request)), id: params.id }),
    { params: t.Object({ id: t.Number() }), detail: { summary: "Publica las metas para que los analistas las vean" } },
  )
  .get(
    "/ciclos/:id/liquidacion",
    ({ usuario, params }) => proc("meta.get_liquidacion", { ...contexto(exigirRol(usuario, ...VEN_CICLOS), null), id: params.id }),
    { params: t.Object({ id: t.Number() }), detail: { summary: "Liquidación del ciclo con la regla aplicada a cada analista" } },
  )
  .get(
    "/compromisos",
    ({ usuario, query }) => proc("meta.get_compromisos", { ...contexto(exigirRol(usuario, "JEFATURA", "GERENCIA", "ADMIN"), null), ...query }),
    { query: t.Object({ estado: t.Optional(t.String()) }), detail: { summary: "Compromisos con la Ambiciosa (por defecto todos)" } },
  )
  .post(
    "/compromisos/:id/decision",
    ({ usuario, params, body, request, server }) =>
      proc("meta.decidir_compromiso", { ...contexto(exigirRol(usuario, "JEFATURA"), ipDe(server, request)), id: params.id, ...body }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        decision: t.Union([t.Literal("CONFIRMADO"), t.Literal("RECHAZADO")]),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: { summary: "Jefatura confirma (reserva el extra) o rechaza un compromiso, dentro de 48 h" },
    },
  );
