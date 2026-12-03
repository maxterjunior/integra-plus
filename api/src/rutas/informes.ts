import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirRol, exigirSesion, ipDe, type Usuario } from "../auth";
import { proc } from "../db";
import { generarBorrador, llmDisponible, modeloLlm } from "../servicios/llm";

/** Pide el borrador al LLM (único paso que no puede vivir en la base) y lo guarda verificado con inf.save_version_ia. */
async function borradorIa(u: Usuario, ip: string | null, informe: { informe_id: string; nombre: string; periodo_id: number; tabla: Record<string, unknown> }) {
  const g = await generarBorrador(informe.tabla, { nombre: informe.nombre, periodo: informe.periodo_id });
  return proc("inf.save_version_ia", {
    ...contexto(u, ip),
    id: informe.informe_id,
    contenido: g.contenido,
    modelo_llm: modeloLlm(),
    prompt: g.prompt,
    intentos: g.intentos,
  });
}

export const rutasInformes = new Elysia({ prefix: "/informes", tags: ["Informes"] })
  .use(autenticacion)
  .get("/", ({ usuario, query }) => proc("inf.get_informes", { ...contexto(exigirSesion(usuario), null), analista_id: query.analista, periodo: query.periodo, estado: query.estado }), {
    query: t.Object({
      analista: t.Optional(t.String({ format: "uuid" })),
      periodo: t.Optional(t.Numeric()),
      estado: t.Optional(t.String()),
    }),
    detail: { summary: "Informes visibles (el analista solo ve los publicados)" },
  })
  .get("/ia", () => ({ disponible: llmDisponible(), modelo: llmDisponible() ? modeloLlm() : null }), {
    detail: { summary: "Indica si la generación de borradores con IA está configurada" },
  })
  .get("/:id", ({ usuario, params }) => proc("inf.get_informe_by_id", { ...contexto(exigirSesion(usuario), null), id: params.id }), {
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    detail: { summary: "Informe con sus versiones y la verificación de cifras" },
  })
  .post(
    "/",
    async ({ usuario, body, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const ip = ipDe(server, request);
      const informe = await proc("inf.crear_informe", { ...contexto(u, ip), analista_id: body.analista, periodo: body.periodo });
      return borradorIa(u, ip, informe);
    },
    {
      body: t.Object({ analista: t.String({ format: "uuid" }), periodo: t.Integer({ minimum: 202201, maximum: 209912 }) }),
      detail: { summary: "Crea el informe de un mes cerrado (tabla desde los KPIs) y genera su borrador con IA" },
    },
  )
  .post(
    "/:id/generar",
    async ({ usuario, params, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const ip = ipDe(server, request);
      const informe = await proc("inf.get_informe_para_ia", { ...contexto(u, ip), id: params.id });
      return borradorIa(u, ip, informe);
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      detail: { summary: "Genera una nueva versión del informe con el LLM y verifica sus cifras" },
    },
  )
  .post(
    "/:id/versiones",
    ({ usuario, params, body, request, server }) =>
      proc("inf.save_version", { ...contexto(exigirRol(usuario, "JEFATURA"), ipDe(server, request)), id: params.id, contenido: body.contenido }),
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        contenido: t.Object(
          {
            resumen: t.String(),
            fortalezas: t.Array(t.String()),
            para_atender: t.Array(t.String()),
            sugerencias: t.Array(t.String()),
            satisfaccion: t.Optional(t.String()),
          },
          { description: "Cada cifra debe citar su fila con [Tn], por ejemplo 'S/ 104.200 [T1]'" },
        ),
      }),
      detail: { summary: "Jefatura guarda una edición del informe; se verifican las cifras contra la tabla de entrada" },
    },
  )
  .post(
    "/:id/aprobar",
    ({ usuario, params, request, server }) => proc("inf.aprobar_informe", { ...contexto(exigirRol(usuario, "JEFATURA"), ipDe(server, request)), id: params.id }),
    { params: t.Object({ id: t.String({ format: "uuid" }) }), detail: { summary: "Aprueba el informe si todas las cifras están verificadas" } },
  )
  .post(
    "/:id/publicar",
    ({ usuario, params, request, server }) => proc("inf.publicar_informe", { ...contexto(exigirRol(usuario, "JEFATURA"), ipDe(server, request)), id: params.id }),
    { params: t.Object({ id: t.String({ format: "uuid" }) }), detail: { summary: "Publica el informe para que el analista lo vea" } },
  );
