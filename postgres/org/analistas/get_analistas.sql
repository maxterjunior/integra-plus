-- Analistas visibles para el usuario (req: usuario_id, hoy, agencia?).
CREATE OR REPLACE FUNCTION org.get_analistas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_inst    boolean := org.es_institucional(v_usuario, v_hoy);
    v_jefe    integer[] := org.agencias_jefatura(v_usuario, v_hoy);
    result1   json;
BEGIN
    SELECT json_agg(t) INTO result1
    FROM (
        SELECT an.analista_id, u.nombres || ' ' || u.apellidos AS nombre, u.email, an.agencia_id, a.nombre AS agencia,
               an.segmento_cartera, an.categoria, an.fecha_ingreso, n.nivel, n.puntos_12m
        FROM org.analista an
        JOIN org.usuario u ON u.usuario_id = an.analista_id
        JOIN org.agencia a USING (agencia_id)
        LEFT JOIN LATERAL (SELECT nivel, puntos_12m FROM inc.nivel_analista
                           WHERE analista_id = an.analista_id ORDER BY periodo_id DESC LIMIT 1) n ON TRUE
        WHERE u.activo
          AND (req->>'agencia' IS NULL OR an.agencia_id = (req->>'agencia')::integer)
          AND (v_inst OR an.agencia_id = ANY (v_jefe) OR an.analista_id = v_usuario)
        ORDER BY a.nombre, nombre
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;
