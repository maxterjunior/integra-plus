-- Reglas versionadas y niveles. Los parámetros (bonos, puntos, umbrales) se leen siempre de
-- inc.regla_version: ninguna función los tiene fijos.

-- Parámetros vigentes de una regla en un periodo: {id, version, p}.
CREATE OR REPLACE FUNCTION inc.regla_vigente(p_codigo text, p_periodo integer)
RETURNS json
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v json;
BEGIN
    SELECT json_build_object('id', regla_version_id, 'version', version, 'p', parametros) INTO v
    FROM inc.regla_version
    WHERE codigo = p_codigo AND vigente_desde_periodo <= p_periodo
      AND (vigente_hasta_periodo IS NULL OR vigente_hasta_periodo >= p_periodo)
    ORDER BY version DESC LIMIT 1;
    IF v IS NULL THEN
        PERFORM aud.fallar('SIN_REGLA', 409, format('No hay una versión vigente de la regla %s.', p_codigo));
    END IF;
    RETURN v;
END
$function$;

-- Nivel que corresponde a unos puntos de 12 meses: {nivel, orden, puntos_min, puntos_max}.
CREATE OR REPLACE FUNCTION inc.nivel_de(p_puntos integer)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT json_build_object('nivel', nivel, 'orden', orden, 'puntos_min', puntos_min, 'puntos_max', puntos_max)
    FROM inc.nivel_def
    WHERE p_puntos >= puntos_min
    ORDER BY puntos_min DESC LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION inc.get_reglas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    result1 json;
BEGIN
    SELECT json_agg(t) INTO result1
    FROM (
        SELECT regla_version_id, codigo, version, parametros, vigente_desde_periodo, vigente_hasta_periodo, aprobada_en
        FROM inc.regla_version ORDER BY codigo, version
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;

CREATE OR REPLACE FUNCTION inc.get_niveles(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    result1 json;
BEGIN
    SELECT json_agg(t ORDER BY orden) INTO result1
    FROM (SELECT nivel, orden, puntos_min, puntos_max, beneficios FROM inc.nivel_def) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;
