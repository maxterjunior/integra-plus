-- Serie mensual de indicadores del analista con la referencia de su agencia.
-- req: usuario_id, hoy, analista_id, desde?, hasta?, indicador?
CREATE OR REPLACE FUNCTION kpi.get_kpis_analista(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_analista uuid := (req->>'analista_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_hasta    integer;
    v_desde    integer;
    result1    json;
BEGIN
    PERFORM org.exigir_acceso_analista((req->>'usuario_id')::uuid, v_analista, v_hoy);
    v_hasta := COALESCE((req->>'hasta')::integer, kpi.sumar_periodo(kpi.periodo_de(v_hoy), -1));
    v_desde := COALESCE((req->>'desde')::integer, kpi.sumar_periodo(v_hasta, -11));

    SELECT json_agg(json_build_object('periodo', periodo_id, 'indicadores', ind) ORDER BY periodo_id) INTO result1
    FROM (
        SELECT periodo_id,
               json_object_agg(indicador_id, json_build_object('valor', valor::float8, 'agencia', referencia_agencia::float8)) AS ind
        FROM kpi.indicador_valor
        WHERE analista_id = v_analista AND periodo_id BETWEEN v_desde AND v_hasta
          AND (req->>'indicador' IS NULL OR indicador_id = req->>'indicador')
        GROUP BY periodo_id
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;
