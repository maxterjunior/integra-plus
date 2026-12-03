import { Elysia, t } from "elysia";
import { agenciasVisibles, autenticacion, exigirAccesoAnalista, exigirSesion } from "../auth";
import { hoy, periodoActual } from "../config";
import { sql } from "../db";
import { nivelDe } from "../reglas/meta";
import { niveles, saldoPuntos, sumarPeriodo } from "../servicios/comun";

export const rutasCatalogo = new Elysia({ tags: ["Catálogos y analistas"] })
  .use(autenticacion)
  .get("/contexto", async () => {
    const [p] = await sql`select periodo_id, fecha_ini::text, fecha_fin::text, estado from kpi.periodo where periodo_id = ${periodoActual()}`;
    return { hoy: hoy(), periodo: p ?? null };
  }, { detail: { summary: "Fecha de la demo y periodo en curso (no requiere sesión)" } })
  .get("/agencias", async ({ usuario }) => {
    exigirSesion(usuario);
    return sql`
      select a.agencia_id, a.codigo, a.nombre, a.es_piloto, a.es_control, z.nombre as zona, z.tipo as zona_tipo, z.perfil_agricola
      from org.agencia a join org.zona z using (zona_id) where a.activa order by a.nombre`;
  }, { detail: { summary: "Agencias con su zona" } })
  .get("/indicadores", async ({ usuario }) => {
    exigirSesion(usuario);
    return sql`select indicador_id, nombre, dimension, formula, unidad, mayor_es_mejor from kpi.indicador_def order by dimension, nombre`;
  }, { detail: { summary: "Definición de los 16 indicadores" } })
  .get("/reglas", async ({ usuario }) => {
    exigirSesion(usuario);
    return sql`
      select regla_version_id, codigo, version, parametros, vigente_desde_periodo, vigente_hasta_periodo, aprobada_en
      from inc.regla_version order by codigo, version`;
  }, { detail: { summary: "Reglas versionadas (Mi Meta, niveles, puntos de misión, pesos de coyuntura)" } })
  .get("/niveles", async ({ usuario }) => {
    exigirSesion(usuario);
    return sql`select nivel, orden, puntos_min, puntos_max, beneficios from inc.nivel_def order by orden`;
  }, { detail: { summary: "Niveles Bronce a Diamante" } })
  .get(
    "/analistas",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      const vis = agenciasVisibles(u);
      return sql`
        select an.analista_id, u.nombres || ' ' || u.apellidos as nombre, u.email, an.agencia_id, a.nombre as agencia,
               an.segmento_cartera, an.categoria, an.fecha_ingreso::text, n.nivel, n.puntos_12m
        from org.analista an
        join org.usuario u on u.usuario_id = an.analista_id
        join org.agencia a using (agencia_id)
        left join lateral (select nivel, puntos_12m from inc.nivel_analista
                           where analista_id = an.analista_id order by periodo_id desc limit 1) n on true
        where u.activo
          and (${query.agencia ?? null}::int is null or an.agencia_id = ${query.agencia ?? null}::int)
          and (${vis === null}::boolean or an.agencia_id = any(${vis ?? []}::int[]))
          and (${vis === null || u.roles.some((r) => r.rol === "JEFATURA")}::boolean or an.analista_id = ${u.id}::uuid)
        order by a.nombre, nombre`;
    },
    {
      query: t.Object({ agencia: t.Optional(t.Numeric()) }),
      detail: { summary: "Analistas visibles para el usuario" },
    },
  )
  .get(
    "/analistas/:id/resumen",
    async ({ usuario, params }) => {
      const u = exigirSesion(usuario);
      await exigirAccesoAnalista(u, params.id);
      const [a] = await sql`
        select an.analista_id, u.nombres || ' ' || u.apellidos as nombre, a.nombre as agencia, an.segmento_cartera,
               an.categoria, an.fecha_ingreso::text, j.nombres || ' ' || j.apellidos as jefe
        from org.analista an join org.usuario u on u.usuario_id = an.analista_id
        join org.agencia a using (agencia_id) left join org.usuario j on j.usuario_id = an.jefe_id
        where an.analista_id = ${params.id}`;
      const ultimo = sumarPeriodo(periodoActual(), -1);
      const kpis = await sql`
        select v.indicador_id, d.nombre, d.unidad, d.mayor_es_mejor, v.valor::float8, v.referencia_agencia::float8
        from kpi.indicador_valor v join kpi.indicador_def d using (indicador_id)
        where v.analista_id = ${params.id} and v.periodo_id = ${ultimo} order by d.dimension, d.nombre`;
      const saldo = await saldoPuntos(params.id, hoy());
      const [m] = await sql`
        select count(*) filter (where estado in ('CONFIRMADA','EN_CURSO','EN_VALIDACION'))::int as activas,
               count(*) filter (where estado = 'CUMPLIDA')::int as cumplidas
        from mis.mision_asignacion where analista_id = ${params.id}`;
      return { ...a, periodo_kpis: ultimo, kpis, puntos: { ...saldo, nivel: nivelDe(saldo.puntos_12m, await niveles()).nivel }, misiones: m };
    },
    { params: t.Object({ id: t.String({ format: "uuid" }) }), detail: { summary: "Ficha del analista: KPIs del último cierre, puntos y misiones" } },
  )
  .get(
    "/analistas/:id/kpis",
    async ({ usuario, params, query }) => {
      const u = exigirSesion(usuario);
      await exigirAccesoAnalista(u, params.id);
      const hasta = query.hasta ?? sumarPeriodo(periodoActual(), -1);
      const desde = query.desde ?? sumarPeriodo(hasta, -11);
      const filas = await sql`
        select periodo_id, indicador_id, valor::float8, referencia_agencia::float8
        from kpi.indicador_valor
        where analista_id = ${params.id} and periodo_id between ${desde} and ${hasta}
          and (${query.indicador ?? null}::text is null or indicador_id = ${query.indicador ?? null}::text)
        order by periodo_id, indicador_id`;
      const porPeriodo = new Map<number, Record<string, { valor: number | null; agencia: number | null }>>();
      for (const f of filas as { periodo_id: number; indicador_id: string; valor: number | null; referencia_agencia: number | null }[]) {
        const fila = porPeriodo.get(f.periodo_id) ?? {};
        fila[f.indicador_id] = { valor: f.valor, agencia: f.referencia_agencia };
        porPeriodo.set(f.periodo_id, fila);
      }
      return [...porPeriodo].map(([periodo, indicadores]) => ({ periodo, indicadores }));
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      query: t.Object({ desde: t.Optional(t.Numeric()), hasta: t.Optional(t.Numeric()), indicador: t.Optional(t.String()) }),
      detail: { summary: "Serie mensual de indicadores del analista con la referencia de su agencia" },
    },
  );
