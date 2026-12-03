-- Variables del modelo de riesgo de fuga para los analistas reales, al cierre de p_periodo.
-- Mismas definiciones que ret.hist_analista_mes (etl/generar_historico_fuga.py): si cambia una, cambian las dos.
-- Las señales adelantadas (visitas, permisos, prepagos, competencia) se toman tal cual de kpi.perfil_variables,
-- así el modelo y el perfilado miden lo mismo con las ventanas de la regla PERFIL_PONDERACION.
-- Lo consume etl/entrenar_fuga.py para puntuar; no lo llama la API.
DROP FUNCTION IF EXISTS ret.variables_fuga(integer);   -- cambió la forma del resultado
CREATE OR REPLACE FUNCTION ret.variables_fuga(p_periodo integer)
RETURNS TABLE (
    analista_id uuid, categoria text, antiguedad_meses integer,
    coloc_rel_3m float8, tendencia_coloc float8, saldo_rel float8, clientes_rel float8,
    mora_30 float8, delta_mora_3m float8, meses_sin_bono integer, bloqueos_rn07_6m integer,
    tasa_devolucion_3m float8, satisfaccion_3m float8,
    caida_visitas float8, ausencias_no_programadas integer, cancelaciones_anticipadas float8, competencia_zona integer
)
LANGUAGE sql STABLE
AS $function$
    WITH iv AS (
        SELECT v.analista_id, v.periodo_id, v.indicador_id, v.valor::float8 AS valor,
               (v.valor / NULLIF(v.referencia_agencia, 0))::float8 AS rel
        FROM kpi.indicador_valor v
        WHERE v.periodo_id BETWEEN kpi.sumar_periodo(p_periodo, -5) AND p_periodo
    ),
    liq AS (
        SELECT d.analista_id, c.periodo_id, d.bono_soles > 0 AS bono, d.bloqueado_por_calidad AS rn07
        FROM meta.liquidacion_detalle d
        JOIN meta.liquidacion l USING (liquidacion_id)
        JOIN meta.ciclo c USING (ciclo_id)
        WHERE c.periodo_id <= p_periodo
    ),
    racha AS (   -- meses consecutivos sin bono hasta p_periodo (tope 6)
        SELECT l.analista_id,
               LEAST(6, COUNT(*) FILTER (WHERE l.periodo_id > COALESCE(ub.ultimo, 0)))::int AS sin_bono
        FROM liq l
        LEFT JOIN (SELECT analista_id, MAX(periodo_id) AS ultimo FROM liq WHERE bono GROUP BY 1) ub USING (analista_id)
        GROUP BY l.analista_id
    ),
    base AS (
        SELECT a.analista_id, a.categoria,
               ((date_part('year', age(p.fecha_fin, a.fecha_ingreso)) * 12
                 + date_part('month', age(p.fecha_fin, a.fecha_ingreso))))::int AS antiguedad_meses,
               AVG(iv.rel) FILTER (WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id >= kpi.sumar_periodo(p_periodo, -2)) AS coloc_rel_3m,
               AVG(iv.rel) FILTER (WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id >= kpi.sumar_periodo(p_periodo, -2))
                 - COALESCE(AVG(iv.rel) FILTER (WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id <= kpi.sumar_periodo(p_periodo, -3)),
                            AVG(iv.rel) FILTER (WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id >= kpi.sumar_periodo(p_periodo, -2))) AS tendencia_coloc,
               MAX(iv.rel) FILTER (WHERE iv.indicador_id = 'SALDO_CARTERA' AND iv.periodo_id = p_periodo) AS saldo_rel,
               MAX(iv.rel) FILTER (WHERE iv.indicador_id = 'NRO_CLIENTES' AND iv.periodo_id = p_periodo) AS clientes_rel,
               MAX(iv.valor) FILTER (WHERE iv.indicador_id = 'MORA_30' AND iv.periodo_id = p_periodo) AS mora_30,
               MAX(iv.valor) FILTER (WHERE iv.indicador_id = 'MORA_30' AND iv.periodo_id = p_periodo)
                 - COALESCE(MAX(iv.valor) FILTER (WHERE iv.indicador_id = 'MORA_30' AND iv.periodo_id = kpi.sumar_periodo(p_periodo, -3)),
                            MAX(iv.valor) FILTER (WHERE iv.indicador_id = 'MORA_30' AND iv.periodo_id = p_periodo)) AS delta_mora_3m,
               COALESCE(MAX(r.sin_bono), 0) AS meses_sin_bono,
               (SELECT COUNT(*) FROM liq l WHERE l.analista_id = a.analista_id AND l.rn07
                   AND l.periodo_id >= kpi.sumar_periodo(p_periodo, -5))::int AS bloqueos_rn07_6m,
               AVG(iv.valor) FILTER (WHERE iv.indicador_id = 'TASA_DEVOLUCION' AND iv.periodo_id >= kpi.sumar_periodo(p_periodo, -2)) AS tasa_devolucion_3m,
               AVG(iv.valor) FILTER (WHERE iv.indicador_id = 'SATISFACCION' AND iv.periodo_id >= kpi.sumar_periodo(p_periodo, -2)) AS satisfaccion_3m
        FROM org.analista a
        JOIN kpi.periodo p ON p.periodo_id = p_periodo
        JOIN iv ON iv.analista_id = a.analista_id
        LEFT JOIN racha r ON r.analista_id = a.analista_id
        GROUP BY a.analista_id, a.categoria, a.fecha_ingreso, p.fecha_fin
    )
    SELECT b.*,
           COALESCE((pv.datos->'senales'->>'caida_visitas')::float8, 0),
           COALESCE((pv.datos->'senales'->>'ausencias_no_programadas')::numeric, 0)::int,
           COALESCE((pv.datos->'senales'->>'cancelaciones_anticipadas')::float8, 0),
           COALESCE((pv.datos->'senales'->>'competencia_zona')::numeric, 0)::int
    FROM base b
    LEFT JOIN kpi.perfil_variables(p_periodo) pv ON pv.analista_id = b.analista_id
$function$;
