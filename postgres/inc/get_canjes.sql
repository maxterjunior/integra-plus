-- Canjes del analista con su estado de entrega, del más reciente al más antiguo (req: usuario_id).
-- Los puntos salen del movimiento del libro: lo que costó al canjear, aunque el catálogo cambie después.
CREATE OR REPLACE FUNCTION inc.get_canjes(req json)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT COALESCE(json_agg(t ORDER BY t.creado_en DESC), '[]'::json)
    FROM (
        SELECT c.canje_id, c.codigo, c.estado, c.creado_en, c.modalidad, c.horario,
               r.recompensa_id, r.nombre AS recompensa, r.categoria, r.imagen,
               COALESCE(-l.puntos, r.costo_puntos) AS puntos
        FROM inc.canje c
        JOIN inc.recompensa r ON r.recompensa_id = c.recompensa_id
        LEFT JOIN inc.libro_puntos l ON l.movimiento_id = c.movimiento_id
        WHERE c.analista_id = (req->>'usuario_id')::uuid
    ) t;
$function$;
