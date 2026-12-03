import { Elysia, t } from "elysia";
import { agenciasJefatura, autenticacion, esInstitucional, exigirRol, exigirSesion, tieneRol } from "../auth";
import { periodoDe } from "../config";
import { sql } from "../db";
import { conflicto, noEncontrado, prohibido, reglaIncumplida } from "../errores";
import { aprobacion, bitacora, ipDe } from "../servicios/comun";

export const rutasCoyuntura = new Elysia({ prefix: "/coyuntura", tags: ["Modo Coyuntura"] })
  .use(autenticacion)
  .get(
    "/eventos",
    async ({ usuario }) => {
      exigirSesion(usuario);
      return sql`
        select e.evento_id, e.nombre, e.estado, e.fecha_inicio::text, e.fecha_fin::text, e.creado_en,
               an.nombre as analogo,
               coalesce(json_agg(json_build_object('agencia_id', ea.agencia_id, 'agencia', a.nombre,
                        'factor', ea.factor_aplicado::float8, 'meta_antes', ea.meta_antes::float8,
                        'meta_despues', ea.meta_despues::float8)) filter (where ea.agencia_id is not null), '[]') as agencias
        from coy.evento e
        left join coy.evento_analogo an using (analogo_id)
        left join coy.evento_agencia ea using (evento_id)
        left join org.agencia a on a.agencia_id = ea.agencia_id
        group by e.evento_id, an.nombre
        order by e.fecha_inicio desc`;
    },
    { detail: { summary: "Eventos de coyuntura (alertas climáticas, emergencias) y agencias afectadas" } },
  )
  .get(
    "/eventos/:id",
    async ({ usuario, params }) => {
      const u = exigirSesion(usuario);
      const [e] = await sql`
        select e.*, e.fecha_inicio::text as fecha_inicio, e.fecha_fin::text as fecha_fin, an.nombre as analogo,
               an.fecha_ini::text as analogo_desde, an.fecha_fin::text as analogo_hasta
        from coy.evento e left join coy.evento_analogo an using (analogo_id) where e.evento_id = ${params.id}`;
      if (!e) throw noEncontrado("El evento");
      const senales = await sql`
        select s.senal_id, s.fuente, s.tipo, s.departamento, s.fecha::text, s.nivel, s.valor::float8, s.url, s.payload
        from coy.evento_senal es join coy.senal_externa s using (senal_id) where es.evento_id = ${e.evento_id}
        order by s.fecha`;
      const factores = await sql`
        select f.zona_tipo, se.codigo as sector, se.nombre as sector_nombre,
               f.caida_colocacion::float8, f.alza_mora::float8, an.nombre as analogo
        from coy.factor_shock f join org.sector_economico se using (sector_id) join coy.evento_analogo an using (analogo_id)
        order by an.fecha_ini, se.nombre`;
      const agencias = await sql`
        select ea.agencia_id, a.nombre as agencia, ea.factor_aplicado::float8, ea.meta_antes::float8,
               ea.meta_despues::float8, ea.ciclos_retorno
        from coy.evento_agencia ea join org.agencia a using (agencia_id) where ea.evento_id = ${e.evento_id}`;
      const esAnalistaSolo = !esInstitucional(u) && agenciasJefatura(u).length === 0;
      const agJef = esInstitucional(u) ? null : agenciasJefatura(u);
      const clientes = await sql`
        select cp.cliente_id, c.codigo_hash, cp.analista_id, us.nombres || ' ' || us.apellidos as analista,
               cp.score_riesgo::float8, cp.accion_sugerida, se.nombre as sector
        from coy.cliente_priorizado cp
        join core.cliente c using (cliente_id)
        left join org.sector_economico se on se.sector_id = c.sector_id
        join org.analista an on an.analista_id = cp.analista_id
        join org.usuario us on us.usuario_id = cp.analista_id
        where cp.evento_id = ${e.evento_id}
          and (not ${esAnalistaSolo}::boolean or cp.analista_id = ${u.id}::uuid)
          and (${agJef === null || esAnalistaSolo}::boolean or an.agencia_id = any(${agJef ?? []}::int[]))
        order by cp.score_riesgo desc limit 200`;
      return { evento: e, senales, factores_historicos: factores, agencias, clientes_priorizados: clientes };
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      detail: { summary: "Detalle del evento: señales, análogos históricos (SBS), ajuste por agencia y clientes a cuidar" },
    },
  )
  .post(
    "/eventos/:id/decision",
    async ({ usuario, params, body, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA", "GERENCIA");
      return sql.begin(async (tx) => {
        const [e] = await tx`
          select evento_id, estado, fecha_inicio::text, fecha_fin::text from coy.evento where evento_id = ${params.id} for update`;
        if (!e) throw noEncontrado("El evento");
        const afectadas = await tx`
          select agencia_id, factor_aplicado::float8 from coy.evento_agencia where evento_id = ${e.evento_id}`;
        let nuevo: string;
        let rol: "JEFATURA" | "GERENCIA";
        let ciclosAjustados = 0;

        if (body.accion === "VALIDAR") {
          rol = "JEFATURA";
          const mias = agenciasJefatura(u);
          if (!afectadas.some((a: { agencia_id: number }) => mias.includes(a.agencia_id)))
            throw prohibido("Solo la jefatura de una agencia afectada valida el evento.");
          if (!["ALERTA", "PROPUESTO"].includes(e.estado)) throw conflicto("ESTADO_INVALIDO", `El evento está ${e.estado}.`);
          nuevo = "VALIDADO_JEFATURA";
        } else if (body.accion === "ACTIVAR") {
          rol = "GERENCIA";
          if (!tieneRol(u, "GERENCIA")) throw prohibido("Solo Gerencia activa el Modo Coyuntura.");
          if (e.estado !== "VALIDADO_JEFATURA")
            throw conflicto("ESTADO_INVALIDO", "Primero la jefatura de la agencia afectada debe validar el evento.");
          nuevo = "ACTIVO";
          const desde = periodoDe(e.fecha_inicio);
          const hasta = periodoDe(e.fecha_fin);
          for (const a of afectadas) {
            const ciclos = await tx`
              update meta.ciclo
              set meta_agencia = round(meta_agencia * ${a.factor_aplicado} / 1000) * 1000,
                  coyuntura_evento_id = ${e.evento_id}
              where agencia_id = ${a.agencia_id} and periodo_id between ${desde} and ${hasta}
                and estado not in ('CERRADO', 'LIQUIDADO') and coyuntura_evento_id is null
              returning ciclo_id`;
            ciclosAjustados += ciclos.length;
            const ids = ciclos.map((c: { ciclo_id: number }) => c.ciclo_id);
            if (ids.length)
              await tx`
                update meta.oferta
                set monto_vigente = round(monto_vigente * ${a.factor_aplicado} / 1000) * 1000,
                    linea_base = floor(linea_base * ${a.factor_aplicado} / 1000) * 1000,
                    version = version + 1
                where ciclo_id = any(${ids}::int[])`;
          }
        } else {
          rol = tieneRol(u, "GERENCIA") ? "GERENCIA" : "JEFATURA";
          if (!body.motivo?.trim()) throw reglaIncumplida("MOTIVO_REQUERIDO", "Explica por qué descartas el evento.");
          if (["ACTIVO", "EN_RETORNO", "CERRADO", "DESCARTADO"].includes(e.estado))
            throw conflicto("ESTADO_INVALIDO", `El evento está ${e.estado}: ya no se puede descartar.`);
          nuevo = "DESCARTADO";
        }
        await tx`update coy.evento set estado = ${nuevo} where evento_id = ${e.evento_id}`;
        await aprobacion(tx, {
          objetoTipo: "COYUNTURA", objetoId: e.evento_id, etapa: "APROBACION", actor: u, rol,
          decision: nuevo === "DESCARTADO" ? "RECHAZADO" : "APROBADO", motivo: body.motivo ?? null,
        });
        await bitacora(tx, u, `COYUNTURA_${body.accion}`, "coy.evento", e.evento_id, { estado: e.estado }, { estado: nuevo, ciclosAjustados }, ipDe(server, request));
        return { evento_id: e.evento_id, estado: nuevo, ciclos_ajustados: ciclosAjustados };
      });
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        accion: t.Union([t.Literal("VALIDAR"), t.Literal("ACTIVAR"), t.Literal("DESCARTAR")]),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: {
        summary: "Jefatura valida, Gerencia activa (ajusta metas de los ciclos afectados) o descarta el evento",
      },
    },
  );
