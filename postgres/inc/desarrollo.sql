-- Puntos de desarrollo: COLABORACION (un colega dijo que tu respuesta en el buzón de dudas le ayudó) y
-- APRENDIZAJE (cursos y minicursos completados). No suman monto colocado ni bono: solo puntos y nivel.
-- Los valores salen de la regla DESARROLLO (inc.regla_version); si la base aún no la tiene se usan los de la
-- versión 1, así el simulador funciona antes de aplicar postgres/migracion_colaboracion.sql.
-- Funciones auxiliares (no req json): las usan el simulador, el buzón de dudas y los cursos.

CREATE OR REPLACE FUNCTION inc.regla_desarrollo(p_periodo integer)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT COALESCE(
        (SELECT json_build_object('id', regla_version_id, 'version', version, 'p', parametros)
         FROM inc.regla_version
         WHERE codigo = 'DESARROLLO' AND vigente_desde_periodo <= p_periodo
           AND (vigente_hasta_periodo IS NULL OR vigente_hasta_periodo >= p_periodo)
         ORDER BY version DESC LIMIT 1),
        json_build_object('id', NULL, 'version', 1, 'p', json_build_object(
            'colaboracion', json_build_object('puntos_util', 40, 'tope_mes', 8, 'tope_mismo_colega_mes', 2),
            'aprendizaje', json_build_object('puntos_minicurso', 20, 'puntos_curso', 60, 'tope_mes', 6))));
$function$;

-- Lo que el analista ya ganó en el periodo por colaborar y por aprender (cuenta movimientos, no reversos).
CREATE OR REPLACE FUNCTION inc.desarrollo_del_mes(p_analista uuid, p_periodo integer)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT json_build_object(
        'colaboraciones', count(*) FILTER (WHERE origen = 'COLABORACION'),
        'puntos_colaboracion', COALESCE(sum(puntos) FILTER (WHERE origen = 'COLABORACION'), 0),
        'cursos', count(*) FILTER (WHERE origen = 'APRENDIZAJE'),
        'puntos_aprendizaje', COALESCE(sum(puntos) FILTER (WHERE origen = 'APRENDIZAJE'), 0))
    FROM inc.libro_puntos
    WHERE analista_id = p_analista AND periodo_id = p_periodo AND estado <> 'REVERTIDO'
      AND origen IN ('COLABORACION', 'APRENDIZAJE');
$function$;
