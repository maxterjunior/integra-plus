-- Catálogos de solo lectura: indicadores, periodo en curso.

CREATE OR REPLACE FUNCTION kpi.get_indicadores(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    result1 json;
BEGIN
    SELECT json_agg(t) INTO result1
    FROM (
        SELECT indicador_id, nombre, dimension, formula, unidad, mayor_es_mejor
        FROM kpi.indicador_def ORDER BY dimension, nombre
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;

-- Fecha de la demo y periodo que la contiene (req: hoy).
CREATE OR REPLACE FUNCTION kpi.get_contexto(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_hoy date := (req->>'hoy')::date;
BEGIN
    RETURN json_build_object(
        'hoy', v_hoy,
        'periodo', (SELECT json_build_object('periodo_id', periodo_id, 'fecha_ini', fecha_ini, 'fecha_fin', fecha_fin, 'estado', estado)
                    FROM kpi.periodo WHERE periodo_id = kpi.periodo_de(v_hoy))
    );
END
$function$;

-- AAAAMM de una fecha y aritmética de periodos (auxiliares).
CREATE OR REPLACE FUNCTION kpi.periodo_de(p_fecha date)
RETURNS integer
LANGUAGE sql IMMUTABLE
AS $function$ SELECT to_char(p_fecha, 'YYYYMM')::integer; $function$;

CREATE OR REPLACE FUNCTION kpi.sumar_periodo(p_periodo integer, p_meses integer)
RETURNS integer
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT to_char(make_date(p_periodo / 100, p_periodo % 100, 1) + make_interval(months => p_meses), 'YYYYMM')::integer;
$function$;
