import { Elysia, t } from "elysia";
import { autenticacion, exigirAccesoAnalista, exigirRol, exigirSesion } from "../auth";
import { ahora, hoy, periodoActual } from "../config";
import { sql } from "../db";
import { conflicto, noEncontrado, reglaIncumplida } from "../errores";
import { probabilidadDesplazada, sdDesde, type Percentiles } from "../reglas/estadistica";
import { colocacionProyectada, liquidar, nivelDe, redondear50 } from "../reglas/meta";
import { bitacora, ipDe, niveles, reglaMeta, saldoPuntos } from "../servicios/comun";

const ESTADOS_VISIBLES = ["PUBLICADO", "CERRADO", "LIQUIDADO"];

async function cicloDe(analistaId: string, periodo: number) {
  const [c] = await sql`
    select c.ciclo_id, c.periodo_id, c.estado, c.meta_agencia::float8, c.mora_max_agencia::float8,
           c.coyuntura_evento_id, c.agencia_id, a.nombre as agencia,
           p.fecha_ini::text, p.fecha_fin::text
    from org.analista an
    join meta.ciclo c on c.agencia_id = an.agencia_id and c.periodo_id = ${periodo}
    join org.agencia a on a.agencia_id = c.agencia_id
    join kpi.periodo p on p.periodo_id = c.periodo_id
    where an.analista_id = ${analistaId}`;
  if (!c) throw noEncontrado(`El ciclo ${periodo} de este analista`);
  return c;
}

async function ofertasDe(cicloId: number, analistaId: string) {
  return sql`
    select oferta_id, nivel_meta, obligatoria, monto_propuesto::float8, monto_vigente::float8,
           mora_max::float8, probabilidad::float8, linea_base::float8, bono_soles::float8, puntos,
           percentiles, version
    from meta.oferta where ciclo_id = ${cicloId} and analista_id = ${analistaId}
    order by monto_vigente`;
}

async function avanceDe(cicloId: number, analistaId: string) {
  const [a] = await sql`
    select fecha::text, colocado_verificado::float8 as colocado, mora_actual::float8 as mora, alertas_pendientes
    from meta.avance_diario
    where ciclo_id = ${cicloId} and analista_id = ${analistaId} and fecha <= ${hoy()}::date
    order by fecha desc limit 1`;
  return a ?? null;
}

async function compromisoDe(cicloId: number, analistaId: string) {
  const [c] = await sql`
    select k.compromiso_id, k.estado, k.solicitado_en, k.decidido_en, k.motivo_rechazo
    from meta.compromiso_ambiciosa k join meta.oferta o using (oferta_id)
    where o.ciclo_id = ${cicloId} and k.analista_id = ${analistaId}`;
  return c ?? null;
}

const diaDe = (fecha: string) => Number(fecha.slice(8, 10));

export const rutasMiMeta = new Elysia({ prefix: "/mi-meta", tags: ["Mi Meta"] })
  .use(autenticacion)
  .get(
    "/",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      const analistaId = query.analista ?? u.id;
      await exigirAccesoAnalista(u, analistaId);
      const periodo = query.periodo ?? periodoActual();
      const ciclo = await cicloDe(analistaId, periodo);
      const esPropio = analistaId === u.id;
      if (esPropio && !ESTADOS_VISIBLES.includes(ciclo.estado)) {
        return {
          hoy: hoy(),
          ciclo,
          ofertas: [],
          avance: null,
          compromiso: null,
          puedeComprometerse: { valor: false, motivo: "Tus metas se publican cuando Gerencia apruebe el ciclo." },
        };
      }
      const ofertas = await ofertasDe(ciclo.ciclo_id, analistaId);
      const ids = ofertas.map((o: { oferta_id: string }) => o.oferta_id);
      const factores = ids.length
        ? await sql`
            select oferta_id, orden, factor, valor_texto, efecto_soles::float8
            from meta.oferta_factor where oferta_id = any(${ids}::uuid[]) order by oferta_id, orden`
        : [];
      const avance = await avanceDe(ciclo.ciclo_id, analistaId);
      const compromiso = await compromisoDe(ciclo.ciclo_id, analistaId);
      const r = await reglaMeta(periodo);
      const retadora = ofertas.find((o: { nivel_meta: string }) => o.nivel_meta === "RETADORA");

      let motivo: string | null = null;
      if (!esPropio) motivo = "Solo el analista puede comprometerse.";
      else if (ciclo.estado !== "PUBLICADO") motivo = "El ciclo no está abierto.";
      else if (periodo !== periodoActual()) motivo = "Solo puedes comprometerte en el ciclo del mes en curso.";
      else if (compromiso) motivo = `Ya tienes un compromiso (${compromiso.estado}).`;
      else if (diaDe(hoy()) > r.p.compromiso_dia_max)
        motivo = `El plazo para comprometerse vence el día ${r.p.compromiso_dia_max} del mes (RN-06).`;

      return {
        hoy: hoy(),
        ciclo,
        ofertas: ofertas.map((o: { oferta_id: string }) => ({
          ...o,
          factores: factores.filter((f: { oferta_id: string }) => f.oferta_id === o.oferta_id),
        })),
        avance: avance && {
          ...avance,
          pct_retadora: retadora ? avance.colocado / retadora.monto_vigente : null,
          falta_retadora: retadora ? Math.max(0, retadora.monto_vigente - avance.colocado) : null,
        },
        compromiso,
        puedeComprometerse: { valor: motivo === null, motivo },
      };
    },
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
    async ({ usuario, request, server }) => {
      const u = exigirRol(usuario, "ANALISTA");
      const periodo = periodoActual();
      const ciclo = await cicloDe(u.id, periodo);
      const r = await reglaMeta(periodo);
      if (ciclo.estado !== "PUBLICADO") throw conflicto("CICLO_NO_ABIERTO", "El ciclo del mes no está publicado.");
      if (diaDe(hoy()) > r.p.compromiso_dia_max)
        throw reglaIncumplida("RN-06", `El compromiso con la Ambiciosa se pide hasta el día ${r.p.compromiso_dia_max} del mes.`);
      const [amb] = await sql`
        select oferta_id from meta.oferta
        where ciclo_id = ${ciclo.ciclo_id} and analista_id = ${u.id} and nivel_meta = 'AMBICIOSA'`;
      if (!amb) throw noEncontrado("Tu meta Ambiciosa");
      return sql.begin(async (tx) => {
        const [k] = await tx`
          insert into meta.compromiso_ambiciosa (oferta_id, analista_id, solicitado_en, estado)
          values (${amb.oferta_id}, ${u.id}, ${ahora()}, 'PENDIENTE')
          on conflict (oferta_id) do nothing
          returning compromiso_id, estado, solicitado_en`;
        if (!k) throw conflicto("YA_COMPROMETIDO", "Ya pediste el compromiso de este ciclo.");
        await bitacora(tx, u, "SOLICITAR", "meta.compromiso_ambiciosa", k.compromiso_id, null, k, ipDe(server, request));
        return {
          ...k,
          mensaje: `Tu jefatura tiene ${r.p.confirmacion_horas} horas para confirmarlo.`,
        };
      });
    },
    { detail: { summary: "Pide comprometerse con la meta Ambiciosa (RN-06: hasta el día 10)" } },
  )
  .post(
    "/simular",
    async ({ usuario, body }) => {
      const u = exigirSesion(usuario);
      const analistaId = body.analista ?? u.id;
      await exigirAccesoAnalista(u, analistaId);
      const periodo = periodoActual();
      const ciclo = await cicloDe(analistaId, periodo);
      const ofertas = await ofertasDe(ciclo.ciclo_id, analistaId);
      const por = Object.fromEntries(ofertas.map((o: { nivel_meta: string }) => [o.nivel_meta, o]));
      const seg = por.SEGURA, ret = por.RETADORA, amb = por.AMBICIOSA;
      if (!seg || !ret || !amb) throw noEncontrado("Las metas del ciclo");

      const [tk] = await sql`
        select avg(monto_desembolsado) filter (where tipo_operacion = 'RENOVACION')::float8 as renovacion,
               avg(monto_desembolsado) filter (where tipo_operacion = 'NUEVO')::float8 as nuevo
        from core.credito
        where analista_origen_id = ${analistaId}
          and fecha_desembolso > ${hoy()}::date - interval '6 months'`;
      const entrada = {
        renovaciones: body.renovaciones,
        nuevos: body.nuevos,
        recuperados: body.recuperados,
        montoRenovacion: body.monto_renovacion ?? redondear50(tk?.renovacion ?? 8000),
        montoNuevo: body.monto_nuevo ?? redondear50(tk?.nuevo ?? 6000),
      };
      const avance = await avanceDe(ciclo.ciclo_id, analistaId);
      const compromiso = await compromisoDe(ciclo.ciclo_id, analistaId);
      const [al] = await sql`
        select count(*)::int as n from core.alerta_calidad where analista_id = ${analistaId} and estado = 'PENDIENTE'`;
      const regla = await reglaMeta(periodo);

      const colocado = colocacionProyectada(avance?.colocado ?? 0, entrada);
      const mora = avance?.mora ?? 0;
      const res = liquidar(
        {
          colocado,
          mora,
          moraMax: ret.mora_max,
          segura: seg.monto_vigente,
          retadora: ret.monto_vigente,
          ambiciosa: amb.monto_vigente,
          comprometido: compromiso?.estado === "CONFIRMADO",
          alertaCalidad: (al?.n ?? 0) > 0,
          bonoRetadora: ret.bono_soles,
          extraAmbiciosa: amb.bono_soles - ret.bono_soles,
        },
        regla.p,
      );
      const puntos = res.puntos + (res.bloqueado ? 0 : entrada.recuperados * regla.p.puntos_recuperado);
      const saldo = await saldoPuntos(analistaId, hoy());
      const defs = await niveles();
      const sd = amb.percentiles ? sdDesde(amb.percentiles as Percentiles) : 0.15 * amb.monto_vigente;
      const probabilidad = probabilidadDesplazada(amb.probabilidad, amb.monto_vigente, colocado, sd);
      const resultado = {
        colocacion: colocado,
        pct_ambiciosa: Math.round((colocado / amb.monto_vigente) * 100) / 100,
        tramo: res.tramo,
        bono: res.bono,
        puntos,
        puntos_12m: saldo.puntos_12m + puntos,
        nivel_actual: nivelDe(saldo.puntos_12m, defs).nivel,
        nivel: nivelDe(saldo.puntos_12m + puntos, defs).nivel,
        probabilidad: Math.round(probabilidad * 100) / 100,
        regla: res.regla,
        explicacion: res.explicacion,
      };
      await sql`
        insert into meta.simulacion (analista_id, ciclo_id, entradas, resultado, regla_version_id, creado_en)
        values (${analistaId}, ${ciclo.ciclo_id},
                ${{ renovaciones: entrada.renovaciones, nuevos: entrada.nuevos, recuperados: entrada.recuperados,
                    monto_renovacion: entrada.montoRenovacion, monto_nuevo: entrada.montoNuevo }}::jsonb,
                ${resultado}::jsonb, ${regla.id}, ${ahora()})`;
      return { entradas: entrada, colocado_hoy: avance?.colocado ?? 0, mora_hoy: mora, ...resultado };
    },
    {
      body: t.Object({
        renovaciones: t.Integer({ minimum: 0, maximum: 200 }),
        nuevos: t.Integer({ minimum: 0, maximum: 200 }),
        recuperados: t.Integer({ minimum: 0, maximum: 200 }),
        monto_renovacion: t.Optional(t.Number({ minimum: 0, maximum: 500000 })),
        monto_nuevo: t.Optional(t.Number({ minimum: 0, maximum: 500000 })),
        analista: t.Optional(t.String({ format: "uuid" })),
      }),
      detail: { summary: "Tu yo del futuro: proyecta bono, puntos y nivel con lo que planeas colocar" },
    },
  )
  .get(
    "/historial",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      const analistaId = query.analista ?? u.id;
      await exigirAccesoAnalista(u, analistaId);
      return sql`
        select c.periodo_id, l.estado as estado_liquidacion, d.colocado_final::float8, d.mora_final::float8,
               d.cumple_segura, d.cumple_retadora, d.comprometido, d.tramo_ambiciosa,
               d.bloqueado_por_calidad, d.bono_soles::float8, d.puntos, d.regla_aplicada
        from meta.liquidacion_detalle d
        join meta.liquidacion l using (liquidacion_id)
        join meta.ciclo c using (ciclo_id)
        where d.analista_id = ${analistaId}
        order by c.periodo_id desc`;
    },
    {
      query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
      detail: { summary: "Liquidaciones de ciclos anteriores: bono, puntos y regla aplicada" },
    },
  );
