import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, exigirSesion, ipDe } from "../auth";
import { proc } from "../db";
import { responderEnSegundoPlano } from "../servicios/dudas";

/**
 * Buzón de dudas de "Mi Ruta" (postgres/col/dudas.sql). La IA responde en segundo plano: POST /dudas crea la duda y
 * responde al instante con `ia_estado = "PENDIENTE"`; el frontend consulta GET /dudas/:id hasta que cambia.
 * Los colegas invitados (activos y con éxito en clientes parecidos) responden en el hilo y, si a quien preguntó le
 * ayudó, ganan puntos de colaboración (regla DESARROLLO).
 */
const id = t.Object({ id: t.String({ format: "uuid" }) });

export const rutasDudas = new Elysia({ prefix: "/dudas", tags: ["Buzón de dudas"] })
  .use(autenticacion)
  .get("/", ({ usuario }) => proc("col.get_dudas", contexto(exigirRol(usuario, "ANALISTA"), null)), {
    detail: { summary: "Mis dudas, las que me piden responder y mis puntos de colaboración del mes" },
  })
  .post(
    "/",
    async ({ usuario, body, server, request }) => {
      const u = exigirRol(usuario, "ANALISTA");
      const req = contexto(u, ipDe(server, request));
      const r = await proc<{ duda_id: string }>("col.save_duda", { ...req, texto: body.texto, cliente_id: body.cliente_id });
      responderEnSegundoPlano(req, r.duda_id);
      return proc("col.get_duda", { ...req, duda_id: r.duda_id });
    },
    {
      body: t.Object({
        texto: t.String({ minLength: 10, maxLength: 2000 }),
        cliente_id: t.Optional(t.String({ format: "uuid" })),
      }),
      detail: {
        summary: "Envía una duda; la IA la responde en segundo plano con la normativa y sugiere colegas",
        description: "Si la duda es sobre un cliente de tu cartera, envía `cliente_id` para que la IA recomiende colegas con éxito en clientes parecidos.",
      },
    },
  )
  .get("/:id", ({ usuario, params }) => proc("col.get_duda", { ...contexto(exigirSesion(usuario), null), duda_id: params.id }), {
    params: id,
    detail: { summary: "Hilo de la duda: respuesta de la IA con sus fuentes, colegas invitados y respuestas" },
  })
  .post(
    "/:id/reintentar",
    async ({ usuario, params }) => {
      const req = contexto(exigirRol(usuario, "ANALISTA"), null);
      const r = await proc<{ lanzar: boolean }>("col.reintentar_ia", { ...req, duda_id: params.id });
      if (r.lanzar) responderEnSegundoPlano(req, params.id);
      return proc("col.get_duda", { ...req, duda_id: params.id });
    },
    { params: id, detail: { summary: "Vuelve a pedir la respuesta de la IA si falló o quedó colgada" } },
  )
  .post(
    "/:id/mensajes",
    ({ usuario, params, body }) =>
      proc("col.save_mensaje", { ...contexto(exigirRol(usuario, "ANALISTA"), null), duda_id: params.id, texto: body.texto }),
    {
      params: id,
      body: t.Object({ texto: t.String({ minLength: 2, maxLength: 4000 }) }),
      detail: { summary: "Responde en el hilo (quien preguntó o un colega invitado)" },
    },
  )
  .post(
    "/mensajes/:mensaje/util",
    ({ usuario, params, server, request }) =>
      proc("col.marcar_util", { ...contexto(exigirRol(usuario, "ANALISTA"), ipDe(server, request)), mensaje_id: params.mensaje }),
    {
      params: t.Object({ mensaje: t.Numeric({ minimum: 1 }) }),
      detail: { summary: "\"Me ayudó\": el colega que respondió gana puntos de colaboración (con topes por mes)" },
    },
  )
  .post(
    "/:id/cerrar",
    ({ usuario, params }) => proc("col.cerrar_duda", { ...contexto(exigirRol(usuario, "ANALISTA"), null), duda_id: params.id }),
    { params: id, detail: { summary: "Marca la duda como resuelta" } },
  );

export const rutasCursos = new Elysia({ prefix: "/cursos", tags: ["Puntos y recompensas"] })
  .use(autenticacion)
  .get("/", ({ usuario }) => proc("mis.get_cursos", contexto(exigirRol(usuario, "ANALISTA"), null)), {
    detail: { summary: "Academia Caja360: nivel, racha y microcursos que dan puntos de aprendizaje, con los que ya completaste" },
  })
  .post(
    "/:curso/completar",
    ({ usuario, params, body, server, request }) =>
      proc("mis.save_curso_completado", {
        ...contexto(exigirRol(usuario, "ANALISTA"), ipDe(server, request)),
        curso_id: params.curso,
        respuesta: body?.respuesta,
      }),
    {
      params: t.Object({ curso: t.Numeric({ minimum: 1 }) }),
      body: t.Optional(t.Object({ respuesta: t.Optional(t.Integer({ minimum: 0 })) })),
      detail: { summary: "Registra un curso completado con la respuesta del reto y otorga sus puntos (tope por mes, regla DESARROLLO)" },
    },
  );
