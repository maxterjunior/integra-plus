-- Cuánto le costaría a la Caja perder a cada analista, al cierre de p_periodo (función auxiliar, no req json).
--   Costo = cartera que se lleva + mora de la cartera que queda sin dueño + reemplazo
--   * Cartera que se lleva = saldo × % fiel × margen financiero anual
--       % fiel = % del saldo en clientes recurrentes (2+ créditos con él) × tasa de arrastre
--   * Mora huérfana = saldo que queda × aumento de mora × provisión incremental
--       provisión incremental = provisión media de la cartera en mora (> 30 días) − provisión normal,
--       ambas con los tramos de la regla PROVISION_SBS (la misma que usa el perfilado)
--   * Reemplazo = selección + capacitación
--       + (colocación de los meses de vacante + brecha frente a un nuevo durante la rampa) × margen × saldo-año por sol
--       la brecha se cierra en línea recta durante la rampa, así que en promedio es la mitad
-- Parámetros: ret.parametro_version vigente en p_periodo y la regla PROVISION_SBS.
CREATE OR REPLACE FUNCTION ret.costos_perdida(p_periodo integer)
RETURNS TABLE (
    analista_id uuid, saldo float8, pct_recurrente float8, pct_fiel float8, margen float8,
    cartera_se_lleva float8, saldo_queda float8, provision_incremental float8, mora_huerfana float8,
    coloc_mensual float8, coloc_nuevo float8, reemplazo float8, total float8
)
LANGUAGE sql STABLE
AS $function$
    WITH par AS (
        SELECT parametros AS p FROM ret.parametro_version
        WHERE vigente_desde_periodo <= p_periodo
        ORDER BY vigente_desde_periodo DESC, parametro_version_id DESC LIMIT 1
    ),
    cartera AS (
        SELECT sm.analista_id, c.cliente_id, sm.saldo_capital::float8 AS saldo
        FROM core.saldo_mensual sm JOIN core.credito c USING (credito_id)
        WHERE sm.periodo_id = p_periodo AND sm.saldo_capital > 0
    ),
    recurrentes AS (
        SELECT analista_origen_id AS analista_id, cliente_id
        FROM core.credito GROUP BY 1, 2 HAVING count(*) >= 2
    ),
    por_analista AS (
        SELECT ca.analista_id, sum(ca.saldo) AS saldo,
               coalesce(sum(ca.saldo) FILTER (WHERE r.cliente_id IS NOT NULL), 0) / sum(ca.saldo) AS pct_recurrente
        FROM cartera ca LEFT JOIN recurrentes r USING (analista_id, cliente_id)
        GROUP BY ca.analista_id
    ),
    provision AS (   -- provisión media de lo que cae en mora > 30 días, con los tramos de la regla PROVISION_SBS
        SELECT sum(sm.saldo_capital * kpi.tasa_provision(sm.dias_atraso, r.tramos)) / nullif(sum(sm.saldo_capital), 0)
               - kpi.tasa_provision(0, r.tramos) AS incremental
        FROM core.saldo_mensual sm,
             (SELECT (inc.regla_vigente('PROVISION_SBS', p_periodo)->'p'->'tramos')::jsonb AS tramos) r
        WHERE sm.periodo_id = p_periodo AND sm.dias_atraso > 30
        GROUP BY r.tramos
    ),
    colocacion AS (
        SELECT iv.analista_id, avg(iv.valor)::float8 AS mensual
        FROM kpi.indicador_valor iv
        WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id BETWEEN kpi.sumar_periodo(p_periodo, -5) AND p_periodo
        GROUP BY 1
    ),
    nuevo AS (   -- lo que coloca alguien de menos de un año en su mismo grupo (zona y segmento)
        SELECT a.analista_id,
               coalesce(
                   (SELECT g2.promedio_colocacion::float8
                    FROM org.analista_grupo ag
                    JOIN org.grupo_comparable g ON g.grupo_id = ag.grupo_id
                    JOIN org.grupo_comparable g2 ON g2.periodo_id = g.periodo_id AND g2.zona_tipo = g.zona_tipo
                                                AND g2.segmento_cartera = g.segmento_cartera AND g2.rango_antiguedad = '<1'
                    WHERE ag.analista_id = a.analista_id AND ag.periodo_id <= kpi.sumar_periodo(p_periodo, 1)
                    ORDER BY ag.periodo_id DESC LIMIT 1),
                   (SELECT avg(promedio_colocacion)::float8 FROM org.grupo_comparable WHERE rango_antiguedad = '<1')
               ) AS coloc
        FROM org.analista a
    ),
    margen AS (   -- margen financiero anual sobre saldo (parámetro)
        SELECT (p->>'margen_financiero_anual')::float8 AS m FROM par
    ),
    base AS (
        SELECT pa.analista_id, pa.saldo, pa.pct_recurrente,
               pa.pct_recurrente * (par.p->>'tasa_arrastre_recurrentes')::float8 AS pct_fiel,
               margen.m, provision.incremental,
               coalesce(co.mensual, 0) AS coloc_mensual, nu.coloc AS coloc_nuevo, par.p
        FROM por_analista pa
        CROSS JOIN par CROSS JOIN margen CROSS JOIN provision
        LEFT JOIN colocacion co USING (analista_id)
        LEFT JOIN nuevo nu USING (analista_id)
    ),
    calculo AS (
        SELECT b.*,
               b.saldo * b.pct_fiel * b.m AS cartera_se_lleva,
               b.saldo * (1 - b.pct_fiel) AS saldo_queda,
               b.saldo * (1 - b.pct_fiel) * (b.p->>'aumento_mora_huerfana')::float8 * b.incremental AS mora_huerfana,
               (b.p->>'costo_seleccion')::float8 + (b.p->>'costo_capacitacion')::float8
                 + (b.coloc_mensual * (b.p->>'meses_vacante')::float8
                    + greatest(0, b.coloc_mensual - b.coloc_nuevo) * (b.p->>'meses_rampa')::float8 / 2)
                   * b.m * (b.p->>'anios_saldo_por_sol')::float8 AS reemplazo
        FROM base b
    )
    SELECT analista_id, round(saldo::numeric, 2)::float8, round(pct_recurrente::numeric, 4)::float8,
           round(pct_fiel::numeric, 4)::float8, m,
           round(cartera_se_lleva::numeric, 2)::float8, round(saldo_queda::numeric, 2)::float8,
           round(incremental::numeric, 4)::float8, round(mora_huerfana::numeric, 2)::float8,
           round(coloc_mensual::numeric, 2)::float8, round(coloc_nuevo::numeric, 2)::float8,
           round(reemplazo::numeric, 2)::float8,
           round((cartera_se_lleva + mora_huerfana + reemplazo)::numeric, 2)::float8
    FROM calculo;
$function$;
