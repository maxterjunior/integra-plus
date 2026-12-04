-- Cuánto aportó cada analista a la Caja en los 12 meses que cierran en p_periodo (función auxiliar, no req json).
-- Es la contracara del costo de perderlo (ret.costos_perdida) y usa los mismos parámetros, para que ambas cifras
-- se puedan comparar:
--   Aporte neto = margen financiero de su cartera − provisión que exige su cartera − costo del analista
--   * Margen financiero = Σ (saldo de su cartera al cierre de cada mes × margen financiero anual / 12)
--       el margen anual (ret.parametro_version.margen_financiero_anual) ya descuenta el costo del fondeo
--   * Provisión = Σ saldo al cierre × tasa de provisión según días de atraso (tramos de la regla PROVISION_SBS):
--       lo que la Caja tiene que separar por el riesgo de esa cartera y no puede prestar
--   * Costo del analista = costo_analista_mensual × meses con cartera (sueldo, cargas, movilidad; supuesto de RRHH)
-- Solo cuenta los meses en que tuvo cartera (un analista nuevo no carga 12 meses de costo).
CREATE OR REPLACE FUNCTION ret.aporte_caja(p_periodo integer)
RETURNS TABLE (analista_id uuid, meses integer, saldo_promedio float8, margen float8, provision float8,
               costo_analista float8, aporte float8, aporte_mensual float8)
LANGUAGE sql STABLE
AS $function$
    WITH par AS (SELECT parametros AS p FROM ret.parametros_de(p_periodo)),
    tramos AS (SELECT (inc.regla_vigente('PROVISION_SBS', p_periodo)->'p'->'tramos')::jsonb AS t),
    mensual AS (
        SELECT sm.analista_id, sm.periodo_id, sum(sm.saldo_capital)::float8 AS saldo
        FROM core.saldo_mensual sm
        WHERE sm.periodo_id BETWEEN kpi.sumar_periodo(p_periodo, -11) AND p_periodo AND sm.saldo_capital > 0
        GROUP BY 1, 2
    ),
    prov AS (
        SELECT sm.analista_id, sum(sm.saldo_capital * kpi.tasa_provision(sm.dias_atraso, tramos.t))::float8 AS provision
        FROM core.saldo_mensual sm CROSS JOIN tramos
        WHERE sm.periodo_id = p_periodo AND sm.saldo_capital > 0
        GROUP BY 1
    ),
    calc AS (
        SELECT m.analista_id, count(*)::integer AS meses, avg(m.saldo) AS saldo_promedio,
               sum(m.saldo) * (par.p->>'margen_financiero_anual')::float8 / 12 AS margen,
               COALESCE(max(pv.provision), 0) AS provision,
               count(*) * COALESCE((par.p->>'costo_analista_mensual')::float8, 4500) AS costo_analista
        FROM mensual m CROSS JOIN par LEFT JOIN prov pv USING (analista_id)
        GROUP BY m.analista_id, par.p
    )
    SELECT analista_id, meses, round(saldo_promedio::numeric, 2)::float8, round(margen::numeric, 2)::float8,
           round(provision::numeric, 2)::float8, round(costo_analista::numeric, 2)::float8,
           round((margen - provision - costo_analista)::numeric, 2)::float8,
           round(((margen - provision - costo_analista) / meses)::numeric, 2)::float8
    FROM calc;
$function$;
