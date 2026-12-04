-- Tablero de Gerencia (req: usuario_id, hoy, agencia?): avance del mes en curso de todas las agencias
-- (o de una), tendencia de los ciclos liquidados, resultado del último cierre, ranking de analistas,
-- alertas, colocación semanal, cartera y estado de los ciclos del mes siguiente.
CREATE OR REPLACE FUNCTION meta.get_tablero_gerencia(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid    := (req->>'usuario_id')::uuid;
    v_hoy      date    := (req->>'hoy')::date;
    v_agencia  integer := (req->>'agencia')::integer;
    v_periodo  integer := kpi.periodo_de(v_hoy);
    v_siguiente integer := kpi.sumar_periodo(v_periodo, 1);
    v_cerrado  integer;
    v_ini      date;
    v_fin      date;
    v_corte    date;
    v_agencias json;
    v_analistas json;
    v_tendencia json;
    v_cierre   json;
    v_semanas  json;
    v_cartera  json;
    v_mora     numeric;
    v_siguientes json;
BEGIN
    IF NOT org.tiene_rol(v_usuario, v_hoy, 'GERENCIA', 'ADMIN') THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo Gerencia ve el tablero gerencial.');
    END IF;

    SELECT fecha_ini, fecha_fin INTO v_ini, v_fin FROM kpi.periodo WHERE periodo_id = v_periodo;
    v_ini := COALESCE(v_ini, date_trunc('month', v_hoy)::date);
    v_fin := COALESCE(v_fin, (date_trunc('month', v_hoy) + interval '1 month - 1 day')::date);

    -- último día con avance cargado (los datos de la demo pueden cortar antes de "hoy")
    SELECT max(ad.fecha) INTO v_corte
    FROM meta.avance_diario ad JOIN meta.ciclo c USING (ciclo_id)
    WHERE c.periodo_id = v_periodo AND ad.fecha <= v_hoy;
    v_corte := COALESCE(v_corte, v_hoy);

    -- avance de cada analista del mes en curso: su último registro y lo que tiene en juego
    DROP TABLE IF EXISTS _av;
    CREATE TEMP TABLE _av ON COMMIT DROP AS
    SELECT o.analista_id, u.nombres || ' ' || u.apellidos AS analista, c.agencia_id, a.nombre AS agencia,
           COALESCE(ult.colocado_verificado, 0) AS colocado, ult.mora_actual AS mora,
           o.monto_vigente AS retadora, o.mora_max, o.probabilidad,
           EXISTS (SELECT 1 FROM meta.oferta oa JOIN meta.compromiso_ambiciosa k USING (oferta_id)
                   WHERE oa.ciclo_id = c.ciclo_id AND oa.analista_id = o.analista_id AND k.estado = 'CONFIRMADO') AS con_ambiciosa
    FROM meta.ciclo c
    JOIN org.agencia a USING (agencia_id)
    JOIN meta.oferta o ON o.ciclo_id = c.ciclo_id AND o.nivel_meta = 'RETADORA'
    JOIN org.usuario u ON u.usuario_id = o.analista_id
    LEFT JOIN LATERAL (SELECT colocado_verificado, mora_actual FROM meta.avance_diario
                       WHERE ciclo_id = c.ciclo_id AND analista_id = o.analista_id AND fecha <= v_corte
                       ORDER BY fecha DESC LIMIT 1) ult ON TRUE
    WHERE c.periodo_id = v_periodo AND (v_agencia IS NULL OR c.agencia_id = v_agencia);

    -- por agencia: meta, colocado, bonos y si es piloto o control
    SELECT json_agg(t ORDER BY t.avance DESC NULLS LAST) INTO v_agencias
    FROM (
        SELECT c.ciclo_id, c.agencia_id, a.nombre AS agencia, a.es_piloto, a.es_control, c.estado,
               c.meta_agencia::float8 AS meta, COALESCE(x.colocado, 0)::float8 AS colocado,
               CASE WHEN c.meta_agencia > 0 THEN round(COALESCE(x.colocado, 0) / c.meta_agencia, 4)::float8 END AS avance,
               COALESCE(x.retadora, 0)::float8 AS comprometido, x.analistas, x.prob_media::float8 AS prob_media,
               p.monto_asignado::float8 AS presupuesto, (p.monto_reservado + p.monto_ejecutado)::float8 AS bonos
        FROM meta.ciclo c
        JOIN org.agencia a USING (agencia_id)
        LEFT JOIN inc.presupuesto p USING (presupuesto_id)
        LEFT JOIN LATERAL (SELECT sum(colocado) AS colocado, sum(retadora) AS retadora, count(*)::integer AS analistas,
                                  round(avg(probabilidad), 4) AS prob_media
                           FROM _av WHERE _av.agencia_id = c.agencia_id) x ON TRUE
        WHERE c.periodo_id = v_periodo AND (v_agencia IS NULL OR c.agencia_id = v_agencia)
    ) t;

    -- analistas ordenados por avance frente a su Segura (oferta RETADORA)
    SELECT json_agg(t ORDER BY t.avance DESC NULLS LAST, t.analista) INTO v_analistas
    FROM (
        SELECT analista_id, analista, agencia, colocado::float8, retadora::float8, mora::float8, mora_max::float8, con_ambiciosa,
               CASE WHEN retadora > 0 THEN round(colocado / retadora, 4)::float8 END AS avance
        FROM _av
    ) t;

    -- tendencia: cumplimiento de la meta de agencia en los últimos 6 ciclos liquidados
    SELECT json_agg(t ORDER BY t.periodo) INTO v_tendencia
    FROM (
        SELECT c.periodo_id AS periodo, sum(c.meta_agencia)::float8 AS meta, sum(d.colocado)::float8 AS colocado,
               round(sum(d.colocado) / NULLIF(sum(c.meta_agencia), 0), 4)::float8 AS cumplimiento
        FROM meta.ciclo c
        JOIN meta.liquidacion l USING (ciclo_id)
        JOIN LATERAL (SELECT sum(colocado_final) AS colocado FROM meta.liquidacion_detalle
                      WHERE liquidacion_id = l.liquidacion_id) d ON TRUE
        WHERE c.estado = 'LIQUIDADO' AND (v_agencia IS NULL OR c.agencia_id = v_agencia)
          AND c.periodo_id IN (SELECT DISTINCT periodo_id FROM meta.ciclo WHERE estado = 'LIQUIDADO'
                               ORDER BY periodo_id DESC LIMIT 6)
        GROUP BY c.periodo_id
    ) t;

    -- resultado del último ciclo liquidado: hasta qué meta llegó cada analista. Solo hay dos metas: la Retadora
    -- (compromiso confirmado y algún tramo alcanzado) y la Segura (oferta RETADORA cumplida); el piso no es meta.
    SELECT max(c.periodo_id) INTO v_cerrado
    FROM meta.ciclo c WHERE c.estado = 'LIQUIDADO' AND (v_agencia IS NULL OR c.agencia_id = v_agencia);

    SELECT json_build_object(
               'periodo', v_cerrado,
               'analistas', count(*),
               'retadora', count(*) FILTER (WHERE d.comprometido AND d.tramo_ambiciosa <> 'NINGUNO' AND NOT d.bloqueado_por_calidad),
               'segura', count(*) FILTER (WHERE d.cumple_retadora AND NOT d.bloqueado_por_calidad
                                          AND NOT (d.comprometido AND d.tramo_ambiciosa <> 'NINGUNO')),
               'bloqueados', count(*) FILTER (WHERE d.bloqueado_por_calidad),
               'no_alcanzo', count(*) FILTER (WHERE NOT d.cumple_retadora AND NOT d.bloqueado_por_calidad),
               'bonos', COALESCE(sum(d.bono_soles), 0)::float8)
    INTO v_cierre
    FROM meta.ciclo c
    JOIN meta.liquidacion l USING (ciclo_id)
    JOIN meta.liquidacion_detalle d USING (liquidacion_id)
    WHERE c.periodo_id = v_cerrado AND (v_agencia IS NULL OR c.agencia_id = v_agencia);

    -- colocación por semana del mes (lunes a domingo) frente a la meta prorrateada por días
    SELECT json_agg(t ORDER BY t.semana) INTO v_semanas
    FROM (
        SELECT row_number() OVER (ORDER BY s.desde)::integer AS semana, s.desde, s.hasta,
               (SELECT COALESCE(sum(meta), 0) FROM json_to_recordset(COALESCE(v_agencias, '[]'::json)) AS x(meta float8))
                   * ((s.hasta - s.desde + 1)::float8 / (v_fin - v_ini + 1)) AS meta,
               CASE WHEN s.desde > v_corte THEN NULL ELSE
                   COALESCE((SELECT sum(ad.colocado_verificado) FROM meta.avance_diario ad JOIN meta.ciclo c USING (ciclo_id)
                             WHERE c.periodo_id = v_periodo AND (v_agencia IS NULL OR c.agencia_id = v_agencia)
                               AND ad.fecha = LEAST(s.hasta, v_corte)), 0)
                 - COALESCE((SELECT sum(ad.colocado_verificado) FROM meta.avance_diario ad JOIN meta.ciclo c USING (ciclo_id)
                             WHERE c.periodo_id = v_periodo AND (v_agencia IS NULL OR c.agencia_id = v_agencia)
                               AND ad.fecha = s.desde - 1), 0)
               END::float8 AS colocado,
               (s.desde <= v_corte AND s.hasta >= v_corte) AS en_curso
        FROM (
            SELECT GREATEST(d::date, v_ini) AS desde, LEAST((d + interval '6 day')::date, v_fin) AS hasta
            FROM generate_series(date_trunc('week', v_ini), v_fin, interval '1 week') d
        ) s
    ) t;

    -- cartera vigente por tipo de crédito y mora > 30 días del último mes cerrado (ponderada por saldo)
    SELECT json_agg(t ORDER BY t.monto DESC) INTO v_cartera
    FROM (
        SELECT p.tipo_credito AS tipo, sum(cr.monto_desembolsado)::float8 AS monto, count(*)::integer AS creditos
        FROM core.credito cr JOIN core.producto p USING (producto_id)
        WHERE cr.estado IN ('VIGENTE', 'VENCIDO', 'JUDICIAL') AND (v_agencia IS NULL OR cr.agencia_id = v_agencia)
        GROUP BY p.tipo_credito
    ) t;

    SELECT round(sum(m.valor * s.valor) / NULLIF(sum(s.valor), 0), 4) INTO v_mora
    FROM kpi.indicador_valor m
    JOIN kpi.indicador_valor s ON s.analista_id = m.analista_id AND s.periodo_id = m.periodo_id AND s.indicador_id = 'SALDO_CARTERA'
    JOIN org.analista an ON an.analista_id = m.analista_id
    WHERE m.indicador_id = 'MORA_30' AND m.periodo_id = kpi.sumar_periodo(v_periodo, -1)
      AND (v_agencia IS NULL OR an.agencia_id = v_agencia);

    -- ciclos del mes siguiente: en qué etapa está cada agencia
    SELECT json_agg(json_build_object('ciclo_id', c.ciclo_id, 'agencia', a.nombre, 'estado', c.estado,
                                      'meta', c.meta_agencia::float8) ORDER BY a.nombre) INTO v_siguientes
    FROM meta.ciclo c JOIN org.agencia a USING (agencia_id)
    WHERE c.periodo_id = v_siguiente AND (v_agencia IS NULL OR c.agencia_id = v_agencia);

    RETURN json_build_object(
        'periodo', v_periodo,
        'corte', v_corte,
        'dias_mes', v_fin - v_ini + 1,
        'dias_transcurridos', v_corte - v_ini + 1,
        'agencias', COALESCE(v_agencias, '[]'::json),
        'analistas', COALESCE(v_analistas, '[]'::json),
        'tendencia', COALESCE(v_tendencia, '[]'::json),
        'cierre', v_cierre,
        'semanas', COALESCE(v_semanas, '[]'::json),
        'cartera', COALESCE(v_cartera, '[]'::json),
        'mora_cartera', v_mora::float8,
        'siguiente', json_build_object('periodo', v_siguiente, 'ciclos', COALESCE(v_siguientes, '[]'::json)));
END
$function$;
