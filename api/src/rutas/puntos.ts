import { Elysia, t } from "elysia";
import { autenticacion, exigirAccesoAnalista, exigirRol, exigirSesion, tieneRol } from "../auth";
import { ahora, hoy, periodoActual } from "../config";
import { sql } from "../db";
import { conflicto, noEncontrado, reglaIncumplida } from "../errores";
import { nivelDe } from "../reglas/meta";
import { bitacora, ipDe, niveles, saldoPuntos } from "../servicios/comun";

export const rutasPuntos = new Elysia({ tags: ["Puntos y recompensas"] })
  .use(autenticacion)
  .get(
    "/puntos",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      const analistaId = query.analista ?? u.id;
      await exigirAccesoAnalista(u, analistaId);
      const saldo = await saldoPuntos(analistaId, hoy());
      const defs = await niveles();
      const actual = nivelDe(saldo.puntos_12m, defs);
      const siguiente = defs.find((d) => d.orden === actual.orden + 1) ?? null;
      const historial = await sql`
        select periodo_id, puntos_12m, nivel, congelado, racha_meses
        from inc.nivel_analista where analista_id = ${analistaId} order by periodo_id`;
      const movimientos = await sql`
        select movimiento_id, periodo_id, origen, origen_id, puntos, estado, disponible_desde::text, creado_en
        from inc.libro_puntos where analista_id = ${analistaId} order by creado_en desc, movimiento_id desc limit 50`;
      return {
        ...saldo,
        nivel: actual.nivel,
        siguiente_nivel: siguiente && { nivel: siguiente.nivel, faltan: siguiente.puntos_min - saldo.puntos_12m },
        historial_niveles: historial,
        movimientos,
      };
    },
    {
      query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
      detail: { summary: "Saldo de puntos, nivel en vivo (12 meses) y libro de movimientos" },
    },
  )
  .get(
    "/recompensas",
    async ({ usuario }) => {
      const u = exigirSesion(usuario);
      const catalogo = await sql`
        select r.recompensa_id, r.nombre, r.categoria, r.costo_puntos, r.costo_soles::float8, r.nivel_minimo, r.stock,
               n.orden as orden_minimo
        from inc.recompensa r left join inc.nivel_def n on n.nivel = r.nivel_minimo
        where r.activa order by r.costo_puntos`;
      if (!tieneRol(u, "ANALISTA")) return catalogo;
      const saldo = await saldoPuntos(u.id, hoy());
      const actual = nivelDe(saldo.puntos_12m, await niveles());
      return catalogo.map((r: { orden_minimo: number | null; costo_puntos: number; stock: number | null }) => {
        const motivo =
          r.stock !== null && r.stock <= 0 ? "Sin stock"
          : r.orden_minimo !== null && actual.orden < r.orden_minimo ? "Requiere un nivel mayor"
          : saldo.disponible < r.costo_puntos ? "Puntos insuficientes"
          : null;
        return { ...r, canjeable: motivo === null, motivo };
      });
    },
    { detail: { summary: "Catálogo de recompensas (para analistas indica si puede canjear cada una)" } },
  )
  .post(
    "/canjes",
    async ({ usuario, body, request, server }) => {
      const u = exigirRol(usuario, "ANALISTA");
      return sql.begin(async (tx) => {
        // un canje a la vez por analista: evita gastar dos veces el mismo saldo
        await tx`select pg_advisory_xact_lock(hashtext(${"canje:" + u.id}))`;
        const [r] = await tx`
          select r.recompensa_id, r.nombre, r.costo_puntos, r.costo_soles::float8, r.stock, r.activa, n.orden as orden_minimo
          from inc.recompensa r left join inc.nivel_def n on n.nivel = r.nivel_minimo
          where r.recompensa_id = ${body.recompensa_id} for update of r`;
        if (!r || !r.activa) throw noEncontrado("La recompensa");
        if (r.stock !== null && r.stock <= 0) throw conflicto("SIN_STOCK", "Esta recompensa no tiene stock.");
        const saldo = await saldoPuntos(u.id, hoy(), tx);
        const actual = nivelDe(saldo.puntos_12m, await niveles(tx));
        if (r.orden_minimo !== null && actual.orden < r.orden_minimo)
          throw reglaIncumplida("NIVEL_INSUFICIENTE", "Tu nivel aún no permite esta recompensa.");
        if (saldo.disponible < r.costo_puntos)
          throw reglaIncumplida("PUNTOS_INSUFICIENTES", `Necesitas ${r.costo_puntos} puntos y tienes ${saldo.disponible} disponibles.`);

        let presupuestoId: number | null = null;
        if (r.costo_soles > 0) {
          const [p] = await tx`
            select p.presupuesto_id from inc.presupuesto p join org.analista a on a.agencia_id = p.agencia_id
            where a.analista_id = ${u.id} and p.periodo_id = ${periodoActual()} and p.tipo = 'RECOMPENSA'`;
          if (p) {
            presupuestoId = p.presupuesto_id;
            await tx`update inc.presupuesto set monto_reservado = monto_reservado + ${r.costo_soles} where presupuesto_id = ${p.presupuesto_id}`;
          }
        }
        const [c] = await tx`
          insert into inc.canje (analista_id, recompensa_id, presupuesto_id, estado, creado_en)
          values (${u.id}, ${r.recompensa_id}, ${presupuestoId}, 'SOLICITADO', ${ahora()})
          returning canje_id, estado, creado_en`;
        const [mov] = await tx`
          insert into inc.libro_puntos (idempotency_key, analista_id, periodo_id, origen, origen_id, puntos, estado, disponible_desde, creado_en)
          values (${"CANJE:" + c.canje_id}, ${u.id}, ${periodoActual()}, 'CANJE', ${c.canje_id}, ${-r.costo_puntos},
                  'VALIDADO', ${hoy()}::date, ${ahora()})
          returning movimiento_id`;
        await tx`update inc.canje set movimiento_id = ${mov.movimiento_id} where canje_id = ${c.canje_id}`;
        if (r.stock !== null) await tx`update inc.recompensa set stock = stock - 1 where recompensa_id = ${r.recompensa_id}`;
        await bitacora(tx, u, "CANJEAR", "inc.canje", c.canje_id, null, { recompensa: r.nombre, puntos: r.costo_puntos }, ipDe(server, request));
        return { ...c, recompensa: r.nombre, puntos: -r.costo_puntos, saldo_restante: saldo.disponible - r.costo_puntos };
      });
    },
    {
      body: t.Object({ recompensa_id: t.Integer({ minimum: 1 }) }),
      detail: { summary: "Canjea una recompensa con los puntos disponibles" },
    },
  );
