CREATE OR REPLACE FUNCTION org.get_agencias(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    result1 json;
BEGIN
    SELECT json_agg(t) INTO result1
    FROM (
        SELECT a.agencia_id, a.codigo, a.nombre, a.es_piloto, a.es_control,
               z.nombre AS zona, z.tipo AS zona_tipo, z.perfil_agricola
        FROM org.agencia a JOIN org.zona z USING (zona_id)
        WHERE a.activa
        ORDER BY a.nombre
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;
