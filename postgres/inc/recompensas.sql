-- Catálogo de recompensas. Para un analista indica si puede canjear cada una y por qué no
-- (req: usuario_id, hoy, es_analista).
CREATE OR REPLACE FUNCTION inc.get_recompensas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_saldo   json;
    v_orden   integer;
    result1   json;
BEGIN
    IF COALESCE((req->>'es_analista')::boolean, FALSE) THEN
        v_saldo := inc.saldo_puntos(v_usuario, v_hoy);
        v_orden := (inc.nivel_de((v_saldo->>'puntos_12m')::integer)->>'orden')::integer;
    END IF;

    SELECT json_agg(t ORDER BY t.costo_puntos) INTO result1
    FROM (
        SELECT r.recompensa_id, r.nombre, r.categoria, r.costo_puntos, r.costo_soles::float8, r.nivel_minimo, r.stock,
               n.orden AS orden_minimo,
               CASE WHEN v_saldo IS NULL THEN NULL ELSE m.motivo IS NULL END AS canjeable,
               m.motivo
        FROM inc.recompensa r
        LEFT JOIN inc.nivel_def n ON n.nivel = r.nivel_minimo
        CROSS JOIN LATERAL (SELECT CASE
            WHEN v_saldo IS NULL THEN NULL
            WHEN r.stock IS NOT NULL AND r.stock <= 0 THEN 'Sin stock'
            WHEN n.orden IS NOT NULL AND v_orden < n.orden THEN 'Requiere un nivel mayor'
            WHEN (v_saldo->>'disponible')::integer < r.costo_puntos THEN 'Puntos insuficientes'
        END AS motivo) m
        WHERE r.activa
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;
