import { Elysia, t } from "elysia";
import {
  agenciasVisibles,
  autenticacion,
  esInstitucional,
  agenciasJefatura,
  exigirJefaturaDe,
  exigirRol,
  exigirSesion,
  type Usuario,
} from "../auth";
import { ahora } from "../config";
import { sql, type Tx } from "../db";
import { conflicto, noEncontrado, prohibido, reglaIncumplida } from "../errores";
import { probabilidadDesplazada, sdDesde, type Percentiles } from "../reglas/estadistica";
import { bonosDe } from "../reglas/meta";
import { aprobacion, bitacora, ipDe, reglaMeta } from "../servicios/comun";

const EDITABLES = ["PROPUESTO", "EN_REVISION"];

async function cicloPorId(id: number, db: typeof sql | Tx = sql, bloquear = false) {
  const [c] = bloquear
    ? await db`
        select ciclo_id, agencia_id, periodo_id, estado, meta_agencia::float8, presupuesto_id
        from meta.ciclo where ciclo_id = ${id} for update`
    : await db`
        select c.ciclo_id, c.agencia_id, a.nombre as agencia, c.periodo_id, c.estado, c.meta_agencia::float8,
               c.mora_max_agencia::float8, c.presupuesto_id, c.coyuntura_evento_id, c.regla_version_id
        from meta.ciclo c join org.agencia a using (agencia_id) where c.ciclo_id = ${id}`;
  if (!c) throw noEncontrado("El ciclo");
  return c;
}

function exigirVerAgencia(u: Usuario, agenciaId: number) {
  const vis = agenciasVisibles(u);
  if (vis !== null && !agenciasJefatura(u).includes(agenciaId)) throw prohibido("Solo la jefatura de la agencia o Gerencia ven el ciclo.");
}

/** Ofertas con su última decisión de revisión (PENDIENTE si nadie la revisó). */
async function ofertasCiclo(cicloId: number, db: typeof sql | Tx = sql) {
  return db`
    with ult as (
      select distinct on (objeto_id) objeto_id, decision, motivo, decidido_en
      from meta.aprobacion where objeto_tipo = 'OFERTA' and etapa = 'REVISION'
      order by objeto_id, decidido_en desc)
    select o.oferta_id, o.analista_id, u.nombres || ' ' || u.apellidos as analista, o.nivel_meta,
           o.monto_propuesto::float8, o.monto_vigente::float8, o.probabilidad::float8, o.linea_base::float8,
           o.bono_soles::float8, o.puntos, o.mora_max::float8, o.version,
           coalesce(ult.decision, 'PENDIENTE') as revision, ult.motivo as motivo_revision
    from meta.oferta o
    join org.usuario u on u.usuario_id = o.analista_id
    left join ult on ult.objeto_id = o.oferta_id::text
    where o.ciclo_id = ${cicloId}
    order by analista, o.monto_vigente`;
}

async function resumenCiclo(c: { ciclo_id: number; meta_agencia: number; presupuesto_id: number | null }, db: typeof sql | Tx = sql) {
  const ofertas = await ofertasCiclo(c.ciclo_id, db);
  const ret = ofertas.filter((o: { nivel_meta: string }) => o.nivel_meta === "RETADORA");
  const sumaRetadora = ret.reduce((s: number, o: { monto_vigente: number }) => s + o.monto_vigente, 0);
  const bonosRetadora = ret.reduce((s: number, o: { bono_soles: number }) => s + o.bono_soles, 0);
  const [p] = c.presupuesto_id
    ? await db`select monto_asignado::float8, monto_reservado::float8, monto_ejecutado::float8
               from inc.presupuesto where presupuesto_id = ${c.presupuesto_id}`
    : [null];
  const pendientes = [
    ...new Set(
      ofertas
        .filter((o: { revision: string }) => o.revision === "PENDIENTE" || o.revision === "DEVUELTO")
        .map((o: { analista: string }) => o.analista),
    ),
  ];
  return {
    ofertas,
    resumen: {
      analistas: new Set(ofertas.map((o: { analista_id: string }) => o.analista_id)).size,
      suma_retadora: sumaRetadora,
      cobertura_meta_agencia: c.meta_agencia ? Math.round((sumaRetadora / c.meta_agencia) * 1000) / 1000 : null,
      bonos_retadora: bonosRetadora,
      presupuesto: p ?? null,
      rn10_ok: p ? bonosRetadora <= p.monto_asignado : null,
      pendientes,
    },
  };
}

export const rutasCiclos = new Elysia({ tags: ["Ciclos y revisión"] })
  .use(autenticacion)
  .get(
    "/ciclos",
    async ({ usuario, query }) => {
      const u = exigirRol(usuario, "JEFATURA", "GERENCIA", "RRHH", "COMITE", "AUDITOR", "ADMIN");
      const vis = esInstitucional(u) ? null : agenciasJefatura(u);
      return sql`
        with ult as (
          select distinct on (objeto_id) objeto_id, decision
          from meta.aprobacion where objeto_tipo = 'OFERTA' and etapa = 'REVISION'
          order by objeto_id, decidido_en desc)
        select c.ciclo_id, c.agencia_id, a.nombre as agencia, c.periodo_id, c.estado, c.meta_agencia::float8,
               p.monto_asignado::float8 as presupuesto, p.monto_reservado::float8 as reservado,
               count(distinct o.analista_id)::int as analistas,
               (count(*) filter (where o.oferta_id is not null and coalesce(ult.decision, 'PENDIENTE') in ('PENDIENTE','DEVUELTO')))::int as ofertas_pendientes,
               coalesce(sum(o.monto_vigente) filter (where o.nivel_meta = 'RETADORA'), 0)::float8 as suma_retadora,
               c.coyuntura_evento_id
        from meta.ciclo c
        join org.agencia a using (agencia_id)
        left join inc.presupuesto p using (presupuesto_id)
        left join meta.oferta o using (ciclo_id)
        left join ult on ult.objeto_id = o.oferta_id::text
        where (${query.periodo ?? null}::int is null or c.periodo_id = ${query.periodo ?? null}::int)
          and (${query.agencia ?? null}::int is null or c.agencia_id = ${query.agencia ?? null}::int)
          and (${vis === null}::boolean or c.agencia_id = any(${vis ?? []}::int[]))
        group by c.ciclo_id, a.nombre, p.monto_asignado, p.monto_reservado
        order by c.periodo_id desc, a.nombre`;
    },
    {
      query: t.Object({ periodo: t.Optional(t.Numeric()), agencia: t.Optional(t.Numeric()) }),
      detail: { summary: "Ciclos visibles con avance de la revisión" },
    },
  )
  .get(
    "/ciclos/:id",
    async ({ usuario, params }) => {
      const u = exigirRol(usuario, "JEFATURA", "GERENCIA", "RRHH", "COMITE", "AUDITOR", "ADMIN");
      const c = await cicloPorId(params.id);
      exigirVerAgencia(u, c.agencia_id);
      return { ciclo: c, ...(await resumenCiclo(c)) };
    },
    {
      params: t.Object({ id: t.Number() }),
      detail: { summary: "Detalle del ciclo: ofertas por analista, cobertura y presupuesto (RN-10)" },
    },
  )
  .post(
    "/ofertas/:id/revision",
    async ({ usuario, params, body, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      return sql.begin(async (tx) => {
        const [o] = await tx`
          select o.oferta_id, o.ciclo_id, o.analista_id, o.nivel_meta, o.monto_propuesto::float8,
                 o.monto_vigente::float8, o.probabilidad::float8, o.linea_base::float8, o.percentiles, o.version,
                 o.bono_soles::float8
          from meta.oferta o where o.oferta_id = ${params.id} for update`;
        if (!o) throw noEncontrado("La oferta");
        const c = await cicloPorId(o.ciclo_id, tx, true);
        exigirJefaturaDe(u, c.agencia_id);
        if (!EDITABLES.includes(c.estado))
          throw conflicto("CICLO_NO_EDITABLE", `El ciclo está ${c.estado}: ya no se pueden revisar metas.`);
        if (body.decision !== "APROBADO" && !body.motivo?.trim())
          throw reglaIncumplida("MOTIVO_REQUERIDO", "Explica el motivo del ajuste o la devolución.");
        if (c.estado === "PROPUESTO") await tx`update meta.ciclo set estado = 'EN_REVISION' where ciclo_id = ${c.ciclo_id}`;

        const r = await reglaMeta(c.periodo_id, tx);
        const antes = { monto: o.monto_vigente, probabilidad: o.probabilidad };
        let despues = antes;
        let ajustePct: number | null = null;
        const advertencias: string[] = [];

        if (body.decision === "AJUSTADO") {
          if (body.monto === undefined) throw reglaIncumplida("MONTO_REQUERIDO", "Indica el monto ajustado.");
          ajustePct = body.monto / o.monto_propuesto - 1;
          if (Math.abs(ajustePct) > r.p.ajuste_jefatura_max + 1e-9)
            throw reglaIncumplida(
              "RN-09",
              `La jefatura puede ajustar hasta ±${Math.round(r.p.ajuste_jefatura_max * 100)}% del monto propuesto (S/ ${o.monto_propuesto.toLocaleString("es-PE")}).`,
            );
          if (body.monto < o.linea_base)
            throw reglaIncumplida("RN-01", `La meta no puede bajar de la línea base (S/ ${o.linea_base.toLocaleString("es-PE")}).`);
          const hermanas = await tx`
            select nivel_meta, monto_vigente::float8 from meta.oferta
            where ciclo_id = ${o.ciclo_id} and analista_id = ${o.analista_id}`;
          const montos = Object.fromEntries(hermanas.map((h: { nivel_meta: string; monto_vigente: number }) => [h.nivel_meta, h.monto_vigente]));
          montos[o.nivel_meta] = body.monto;
          if (!(montos.SEGURA < montos.RETADORA && montos.RETADORA < montos.AMBICIOSA))
            throw reglaIncumplida("ORDEN_METAS", "Debe cumplirse Segura < Retadora < Ambiciosa.", montos);

          const sd = o.percentiles ? sdDesde(o.percentiles as Percentiles) : 0.15 * o.monto_vigente;
          const prob = Math.round(probabilidadDesplazada(o.probabilidad, o.monto_vigente, body.monto, sd) * 10000) / 10000;
          const banda = (r.p[o.nivel_meta.toLowerCase() as "segura" | "retadora" | "ambiciosa"] as { prob: [number, number] }).prob;
          if (prob < banda[0] || prob > banda[1])
            advertencias.push(
              `Con este monto la probabilidad queda en ${Math.round(prob * 100)}%, fuera de la banda ${Math.round(banda[0] * 100)}–${Math.round(banda[1] * 100)}% de la meta ${o.nivel_meta} (RN-01). Quedará registrado en la revisión.`,
            );
          await tx`
            update meta.oferta set monto_vigente = ${body.monto}, probabilidad = ${prob}, version = version + 1
            where oferta_id = ${o.oferta_id}`;
          const b = bonosDe(montos.RETADORA, montos.AMBICIOSA, r.p);
          await tx`
            update meta.oferta set bono_soles = case nivel_meta when 'RETADORA' then ${b.bonoRetadora}
                                                                when 'AMBICIOSA' then ${b.bonoAmbiciosa} else bono_soles end
            where ciclo_id = ${o.ciclo_id} and analista_id = ${o.analista_id}`;
          despues = { monto: body.monto, probabilidad: prob };
        }

        await aprobacion(tx, {
          objetoTipo: "OFERTA",
          objetoId: o.oferta_id,
          etapa: "REVISION",
          actor: u,
          rol: "JEFATURA",
          decision: body.decision,
          antes,
          despues,
          ajustePct,
          motivo: body.motivo ?? null,
        });
        await bitacora(tx, u, `REVISION_${body.decision}`, "meta.oferta", o.oferta_id, antes, despues, ipDe(server, request));
        const [nueva] = await tx`
          select oferta_id, nivel_meta, monto_propuesto::float8, monto_vigente::float8, probabilidad::float8,
                 bono_soles::float8, version
          from meta.oferta where oferta_id = ${o.oferta_id}`;
        return { oferta: nueva, decision: body.decision, ajuste_pct: ajustePct, advertencias };
      });
    },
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
    async ({ usuario, params, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      return sql.begin(async (tx) => {
        const c = await cicloPorId(params.id, tx, true);
        exigirJefaturaDe(u, c.agencia_id);
        if (!EDITABLES.includes(c.estado)) throw conflicto("CICLO_NO_EDITABLE", `El ciclo está ${c.estado}.`);
        const { resumen } = await resumenCiclo(c, tx);
        if (resumen.pendientes.length)
          throw conflicto("OFERTAS_PENDIENTES", `Faltan revisar las metas de: ${resumen.pendientes.join(", ")}.`, resumen.pendientes);
        if (resumen.rn10_ok === false)
          throw conflicto(
            "PRESUPUESTO_INSUFICIENTE",
            `Los bonos Retadora suman S/ ${resumen.bonos_retadora.toLocaleString("es-PE")} y el presupuesto es S/ ${resumen.presupuesto?.monto_asignado.toLocaleString("es-PE")} (RN-10).`,
          );
        await tx`update meta.ciclo set estado = 'ENVIADO_GERENCIA' where ciclo_id = ${c.ciclo_id}`;
        await aprobacion(tx, { objetoTipo: "CICLO", objetoId: String(c.ciclo_id), etapa: "REVISION", actor: u, rol: "JEFATURA", decision: "APROBADO" });
        await bitacora(tx, u, "ENVIAR_GERENCIA", "meta.ciclo", String(c.ciclo_id), { estado: c.estado }, { estado: "ENVIADO_GERENCIA" }, ipDe(server, request));
        return { ciclo_id: c.ciclo_id, estado: "ENVIADO_GERENCIA", resumen };
      });
    },
    { params: t.Object({ id: t.Number() }), detail: { summary: "Jefatura envía el ciclo revisado a Gerencia" } },
  )
  .post(
    "/ciclos/:id/decision",
    async ({ usuario, params, body, request, server }) => {
      const u = exigirRol(usuario, "GERENCIA");
      if (body.decision === "DEVUELTO" && !body.motivo?.trim())
        throw reglaIncumplida("MOTIVO_REQUERIDO", "Explica por qué devuelves el ciclo.");
      return sql.begin(async (tx) => {
        const c = await cicloPorId(params.id, tx, true);
        if (c.estado !== "ENVIADO_GERENCIA") throw conflicto("ESTADO_INVALIDO", `El ciclo está ${c.estado}, no enviado a Gerencia.`);
        let nuevo = "EN_REVISION";
        if (body.decision === "APROBADO") {
          const { resumen } = await resumenCiclo(c, tx);
          if (c.presupuesto_id)
            await tx`update inc.presupuesto set monto_reservado = ${resumen.bonos_retadora} where presupuesto_id = ${c.presupuesto_id}`;
          nuevo = "APROBADO";
        }
        await tx`update meta.ciclo set estado = ${nuevo} where ciclo_id = ${c.ciclo_id}`;
        await aprobacion(tx, {
          objetoTipo: "CICLO", objetoId: String(c.ciclo_id), etapa: "APROBACION", actor: u, rol: "GERENCIA",
          decision: body.decision, motivo: body.motivo ?? null,
        });
        await bitacora(tx, u, `CICLO_${body.decision}`, "meta.ciclo", String(c.ciclo_id), { estado: c.estado }, { estado: nuevo }, ipDe(server, request));
        return { ciclo_id: c.ciclo_id, estado: nuevo };
      });
    },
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
    async ({ usuario, params, request, server }) => {
      const u = exigirRol(usuario, "GERENCIA", "ADMIN");
      return sql.begin(async (tx) => {
        const c = await cicloPorId(params.id, tx, true);
        if (c.estado !== "APROBADO") throw conflicto("ESTADO_INVALIDO", `Solo se publica un ciclo APROBADO (está ${c.estado}).`);
        await tx`update meta.ciclo set estado = 'PUBLICADO' where ciclo_id = ${c.ciclo_id}`;
        await bitacora(tx, u, "PUBLICAR", "meta.ciclo", String(c.ciclo_id), { estado: c.estado }, { estado: "PUBLICADO" }, ipDe(server, request));
        return { ciclo_id: c.ciclo_id, estado: "PUBLICADO" };
      });
    },
    { params: t.Object({ id: t.Number() }), detail: { summary: "Publica las metas para que los analistas las vean" } },
  )
  .get(
    "/ciclos/:id/liquidacion",
    async ({ usuario, params }) => {
      const u = exigirRol(usuario, "JEFATURA", "GERENCIA", "RRHH", "COMITE", "AUDITOR", "ADMIN");
      const c = await cicloPorId(params.id);
      exigirVerAgencia(u, c.agencia_id);
      const [l] = await sql`
        select liquidacion_id, estado, calculada_en, regla_version_id from meta.liquidacion where ciclo_id = ${c.ciclo_id}`;
      if (!l) throw noEncontrado("La liquidación de este ciclo");
      const detalle = await sql`
        select d.analista_id, u.nombres || ' ' || u.apellidos as analista, d.colocado_final::float8, d.mora_final::float8,
               d.cumple_segura, d.cumple_retadora, d.comprometido, d.tramo_ambiciosa, d.bloqueado_por_calidad,
               d.bono_soles::float8, d.puntos, d.regla_aplicada
        from meta.liquidacion_detalle d join org.usuario u on u.usuario_id = d.analista_id
        where d.liquidacion_id = ${l.liquidacion_id} order by analista`;
      const total = detalle.reduce((s: number, d: { bono_soles: number }) => s + d.bono_soles, 0);
      return { ciclo: c, liquidacion: l, total_bonos: total, detalle };
    },
    { params: t.Object({ id: t.Number() }), detail: { summary: "Liquidación del ciclo con la regla aplicada a cada analista" } },
  )
  .get(
    "/compromisos",
    async ({ usuario, query }) => {
      const u = exigirRol(usuario, "JEFATURA", "GERENCIA", "ADMIN");
      const vis = esInstitucional(u) ? null : agenciasJefatura(u);
      return sql`
        select k.compromiso_id, k.estado, k.solicitado_en, k.decidido_en, k.motivo_rechazo,
               u.nombres || ' ' || u.apellidos as analista, c.periodo_id, c.agencia_id,
               o.monto_vigente::float8 as monto_ambiciosa, o.probabilidad::float8
        from meta.compromiso_ambiciosa k
        join meta.oferta o using (oferta_id)
        join meta.ciclo c using (ciclo_id)
        join org.usuario u on u.usuario_id = k.analista_id
        where (${query.estado ?? null}::text is null or k.estado = ${query.estado ?? null}::text)
          and (${vis === null}::boolean or c.agencia_id = any(${vis ?? []}::int[]))
        order by k.solicitado_en desc limit 200`;
    },
    {
      query: t.Object({ estado: t.Optional(t.String()) }),
      detail: { summary: "Compromisos con la Ambiciosa (por defecto todos)" },
    },
  )
  .post(
    "/compromisos/:id/decision",
    async ({ usuario, params, body, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      if (body.decision === "RECHAZADO" && !body.motivo?.trim())
        throw reglaIncumplida("MOTIVO_REQUERIDO", "Explica por qué rechazas el compromiso.");
      return sql.begin(async (tx) => {
        const [k] = await tx`
          select k.compromiso_id, k.estado, k.solicitado_en, k.oferta_id, c.agencia_id, c.periodo_id, c.presupuesto_id,
                 c.ciclo_id, k.analista_id
          from meta.compromiso_ambiciosa k join meta.oferta o using (oferta_id) join meta.ciclo c using (ciclo_id)
          where k.compromiso_id = ${params.id} for update of k`;
        if (!k) throw noEncontrado("El compromiso");
        exigirJefaturaDe(u, k.agencia_id);
        if (k.estado !== "PENDIENTE") throw conflicto("YA_DECIDIDO", `El compromiso ya está ${k.estado}.`);
        const r = await reglaMeta(k.periodo_id, tx);
        const horas = (ahora().getTime() - new Date(k.solicitado_en).getTime()) / 3_600_000;
        if (horas > r.p.confirmacion_horas) {
          await tx`update meta.compromiso_ambiciosa set estado = 'VENCIDO' where compromiso_id = ${k.compromiso_id}`;
          throw conflicto("VENCIDO", `Pasaron más de ${r.p.confirmacion_horas} horas: el compromiso venció.`);
        }
        if (body.decision === "CONFIRMADO") {
          const [b] = await tx`
            select sum(bono_soles) filter (where nivel_meta = 'AMBICIOSA')::float8 - sum(bono_soles) filter (where nivel_meta = 'RETADORA')::float8 as extra
            from meta.oferta where ciclo_id = ${k.ciclo_id} and analista_id = ${k.analista_id}`;
          if (k.presupuesto_id && b?.extra > 0)
            await tx`update inc.presupuesto set monto_reservado = monto_reservado + ${b.extra} where presupuesto_id = ${k.presupuesto_id}`;
        }
        await tx`
          update meta.compromiso_ambiciosa
          set estado = ${body.decision}, decidido_por = ${u.id}, decidido_en = ${ahora()}, motivo_rechazo = ${body.motivo ?? null}
          where compromiso_id = ${k.compromiso_id}`;
        await aprobacion(tx, {
          objetoTipo: "COMPROMISO", objetoId: k.compromiso_id, etapa: "CONFIRMACION", actor: u, rol: "JEFATURA",
          decision: body.decision === "CONFIRMADO" ? "APROBADO" : "RECHAZADO", motivo: body.motivo ?? null,
        });
        await bitacora(tx, u, `COMPROMISO_${body.decision}`, "meta.compromiso_ambiciosa", k.compromiso_id, { estado: "PENDIENTE" }, { estado: body.decision }, ipDe(server, request));
        return { compromiso_id: k.compromiso_id, estado: body.decision };
      });
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        decision: t.Union([t.Literal("CONFIRMADO"), t.Literal("RECHAZADO")]),
        motivo: t.Optional(t.String({ maxLength: 500 })),
      }),
      detail: { summary: "Jefatura confirma (reserva el extra) o rechaza un compromiso, dentro de 48 h" },
    },
  );
