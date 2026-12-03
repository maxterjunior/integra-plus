import { Elysia, t } from "elysia";
import { createHash } from "node:crypto";
import { agenciasJefatura, autenticacion, esInstitucional, exigirAccesoAnalista, exigirJefaturaDe, exigirRol, exigirSesion } from "../auth";
import { ahora, hoy, periodoActual } from "../config";
import { sql } from "../db";
import { conflicto, noEncontrado, prohibido } from "../errores";
import { bitacora, ipDe, regla } from "../servicios/comun";

async function misionPorId(id: string) {
  const [m] = await sql`
    select m.asignacion_id, m.analista_id, u.nombres || ' ' || u.apellidos as analista, an.agencia_id,
           m.estado, m.linea_base::float8, m.objetivo::float8, m.resultado::float8, m.prioridad_score::float8,
           m.fecha_inicio::text, m.fecha_fin::text, m.sugerida_por, m.confirmada_en,
           t.mision_tipo_id, t.codigo, t.nombre, t.descripcion, t.indicador_id, t.recursos,
           t.evidencias_requeridas, t.puntos_base, t.ventana_maduracion_dias
    from mis.mision_asignacion m
    join mis.mision_tipo t using (mision_tipo_id)
    join org.analista an on an.analista_id = m.analista_id
    join org.usuario u on u.usuario_id = m.analista_id
    where m.asignacion_id = ${id}`;
  if (!m) throw noEncontrado("La misión");
  return m;
}

export const rutasMisiones = new Elysia({ prefix: "/misiones", tags: ["Misiones"] })
  .use(autenticacion)
  .get(
    "/",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      if (query.analista) await exigirAccesoAnalista(u, query.analista);
      // sin filtro: el analista ve las suyas; la jefatura, las de su agencia; los institucionales, todas
      const soloPropias = !query.analista && !esInstitucional(u) && agenciasJefatura(u).length === 0;
      const agencias = esInstitucional(u) ? null : agenciasJefatura(u);
      return sql`
        select m.asignacion_id, m.analista_id, u.nombres || ' ' || u.apellidos as analista, t.codigo, t.nombre,
               m.estado, m.linea_base::float8, m.objetivo::float8, m.resultado::float8, m.fecha_inicio::text,
               m.fecha_fin::text, t.puntos_base,
               (select count(*)::int from mis.evidencia e where e.asignacion_id = m.asignacion_id) as evidencias
        from mis.mision_asignacion m
        join mis.mision_tipo t using (mision_tipo_id)
        join org.analista an on an.analista_id = m.analista_id
        join org.usuario u on u.usuario_id = m.analista_id
        where (${query.analista ?? null}::uuid is null or m.analista_id = ${query.analista ?? null}::uuid)
          and (${query.estado ?? null}::text is null or m.estado = ${query.estado ?? null}::text)
          and (not ${soloPropias}::boolean or m.analista_id = ${u.id}::uuid)
          and (${query.analista !== undefined || agencias === null || soloPropias}::boolean or an.agencia_id = any(${agencias ?? []}::int[]))
        order by m.fecha_inicio desc limit 300`;
    },
    {
      query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })), estado: t.Optional(t.String()) }),
      detail: { summary: "Misiones visibles (propias, de la agencia o todas, según el rol)" },
    },
  )
  .get(
    "/:id",
    async ({ usuario, params }) => {
      const u = exigirSesion(usuario);
      const m = await misionPorId(params.id);
      await exigirAccesoAnalista(u, m.analista_id);
      const evidencias = await sql`
        select evidencia_id, tipo, uri_objeto, descripcion, cargada_en, hash_contenido
        from mis.evidencia where asignacion_id = ${m.asignacion_id} order by cargada_en`;
      const validaciones = await sql`
        select v.validacion_id, v.decision, v.motivo, v.decidida_en, u.nombres || ' ' || u.apellidos as validador
        from mis.validacion v join org.usuario u on u.usuario_id = v.validador_id
        where v.asignacion_id = ${m.asignacion_id} order by v.decidida_en`;
      return { ...m, evidencias, validaciones };
    },
    { params: t.Object({ id: t.String({ format: "uuid" }) }), detail: { summary: "Detalle de una misión con evidencias y validaciones" } },
  )
  .post(
    "/:id/evidencias",
    async ({ usuario, params, body, request, server }) => {
      const u = exigirRol(usuario, "ANALISTA");
      const m = await misionPorId(params.id);
      if (m.analista_id !== u.id) throw prohibido("Solo puedes cargar evidencias en tus misiones.");
      if (!["CONFIRMADA", "EN_CURSO"].includes(m.estado))
        throw conflicto("MISION_CERRADA", `La misión está ${m.estado}: ya no recibe evidencias.`);
      const huella = body.contenido ?? body.uri ?? `${body.tipo}:${body.descripcion}`;
      const hash = createHash("sha256").update(huella).digest("hex");
      return sql.begin(async (tx) => {
        const [e] = await tx`
          insert into mis.evidencia (asignacion_id, tipo, uri_objeto, hash_contenido, descripcion, cargada_por, cargada_en)
          values (${m.asignacion_id}, ${body.tipo}, ${body.uri ?? null}, ${hash}, ${body.descripcion}, ${u.id}, ${ahora()})
          returning evidencia_id, tipo, descripcion, cargada_en`;
        const tipos = await tx`select distinct tipo from mis.evidencia where asignacion_id = ${m.asignacion_id}`;
        const presentes = new Set(tipos.map((x: { tipo: string }) => x.tipo));
        const requeridas = (m.evidencias_requeridas as string[]) ?? [];
        const faltan = requeridas.filter((r) => !presentes.has(r));
        let estado = m.estado;
        if (faltan.length === 0) {
          estado = "EN_VALIDACION";
          await tx`update mis.mision_asignacion set estado = 'EN_VALIDACION' where asignacion_id = ${m.asignacion_id}`;
        }
        await bitacora(tx, u, "CARGAR_EVIDENCIA", "mis.evidencia", e.evidencia_id, null, { tipo: body.tipo }, ipDe(server, request));
        return { evidencia: e, estado, faltan };
      });
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        tipo: t.Union([
          t.Literal("ARCHIVO"),
          t.Literal("CHECKLIST"),
          t.Literal("INDICADOR_SISTEMA"),
          t.Literal("CERTIFICADO"),
        ]),
        descripcion: t.String({ minLength: 3, maxLength: 500 }),
        uri: t.Optional(t.String({ maxLength: 1000 })),
        contenido: t.Optional(t.String({ maxLength: 100000, description: "Texto o base64 del archivo; se usa para detectar duplicados" })),
      }),
      detail: { summary: "Carga una evidencia; al completar las requeridas pasa a validación" },
    },
  )
  .post(
    "/:id/validacion",
    async ({ usuario, params, body, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const m = await misionPorId(params.id);
      exigirJefaturaDe(u, m.agencia_id);
      if (m.analista_id === u.id) throw prohibido("No puedes validar tu propia misión.");
      if (m.estado !== "EN_VALIDACION") throw conflicto("ESTADO_INVALIDO", `La misión está ${m.estado}, no en validación.`);
      const nuevo = { APROBADA: "CUMPLIDA", RECHAZADA: "NO_CUMPLIDA", DEVUELTA: "EN_CURSO" }[body.decision];
      return sql.begin(async (tx) => {
        await tx`
          insert into mis.validacion (asignacion_id, validador_id, decision, motivo, decidida_en)
          values (${m.asignacion_id}, ${u.id}, ${body.decision}, ${body.motivo}, ${ahora()})`;
        await tx`update mis.mision_asignacion set estado = ${nuevo} where asignacion_id = ${m.asignacion_id}`;
        let puntos = 0;
        if (body.decision === "APROBADA") {
          const r = await regla<Record<string, number>>("MISION_PUNTOS", periodoActual(), tx);
          puntos = r.p[m.codigo] ?? m.puntos_base;
          const madura = m.ventana_maduracion_dias > 0;
          await tx`
            insert into inc.libro_puntos (idempotency_key, analista_id, periodo_id, origen, origen_id, puntos, estado,
                                          disponible_desde, regla_version_id, creado_en)
            values (${"MISION:" + m.asignacion_id}, ${m.analista_id}, ${periodoActual()}, 'MISION', ${m.asignacion_id},
                    ${puntos}, ${madura ? "PENDIENTE" : "VALIDADO"},
                    ${hoy()}::date + ${m.ventana_maduracion_dias}::int, ${r.id}, ${ahora()})
            on conflict (idempotency_key) do nothing`;
        }
        await bitacora(tx, u, `MISION_${body.decision}`, "mis.mision_asignacion", m.asignacion_id, { estado: m.estado }, { estado: nuevo, puntos }, ipDe(server, request));
        return { asignacion_id: m.asignacion_id, estado: nuevo, puntos };
      });
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        decision: t.Union([t.Literal("APROBADA"), t.Literal("RECHAZADA"), t.Literal("DEVUELTA")]),
        motivo: t.String({ minLength: 3, maxLength: 500 }),
      }),
      detail: { summary: "Jefatura valida la misión; si la aprueba, acredita los puntos" },
    },
  );
