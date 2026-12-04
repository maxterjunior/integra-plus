-- Catálogo de recompensas. Se canjea sin restricciones de nivel: para un analista indica si puede canjear
-- cada una y por qué no (sin stock o puntos insuficientes) (req: usuario_id, hoy, es_analista).
CREATE OR REPLACE FUNCTION inc.get_recompensas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_saldo   json;
    result1   json;
BEGIN
    IF COALESCE((req->>'es_analista')::boolean, FALSE) THEN
        v_saldo := inc.saldo_puntos(v_usuario, v_hoy);
    END IF;

    SELECT json_agg(t ORDER BY t.costo_puntos, t.recompensa_id) INTO result1
    FROM (
        SELECT r.recompensa_id, r.nombre, r.categoria, r.descripcion, r.imagen, r.costo_puntos, r.costo_soles::float8, r.stock,
               CASE WHEN v_saldo IS NULL THEN NULL ELSE m.motivo IS NULL END AS canjeable,
               m.motivo
        FROM inc.recompensa r
        CROSS JOIN LATERAL (SELECT CASE
            WHEN v_saldo IS NULL THEN NULL
            WHEN r.stock IS NOT NULL AND r.stock <= 0 THEN 'Sin stock'
            WHEN (v_saldo->>'disponible')::integer < r.costo_puntos THEN 'Puntos insuficientes'
        END AS motivo) m
        WHERE r.activa
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;

-- Resumen de Premios del analista en el mes de hoy (hora de Lima): puntos ganados y canjeados, premios
-- entregados, su agencia (para el retiro) y el teléfono que dejó en su último canje (req: usuario_id, hoy).
CREATE OR REPLACE FUNCTION inc.get_resumen_premios(req json)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    WITH p AS (
        SELECT (req->>'usuario_id')::uuid AS analista, date_trunc('month', (req->>'hoy')::date)::date AS desde, (req->>'hoy')::date AS hasta
    )
    SELECT json_build_object(
        'periodo_id', kpi.periodo_de(p.hasta),
        'ganados_mes', (SELECT COALESCE(sum(l.puntos), 0)::integer FROM inc.libro_puntos l
                        WHERE l.analista_id = p.analista AND l.puntos > 0 AND l.origen <> 'CANJE' AND l.estado <> 'REVERTIDO'
                          AND (l.creado_en AT TIME ZONE 'America/Lima')::date BETWEEN p.desde AND p.hasta),
        'canjeados_mes', (SELECT COALESCE(sum(-l.puntos), 0)::integer FROM inc.canje c JOIN inc.libro_puntos l ON l.movimiento_id = c.movimiento_id
                          WHERE c.analista_id = p.analista AND c.estado <> 'ANULADO'
                            AND (c.creado_en AT TIME ZONE 'America/Lima')::date BETWEEN p.desde AND p.hasta),
        'entregados_mes', (SELECT count(*)::integer FROM inc.canje c
                           WHERE c.analista_id = p.analista AND c.estado = 'ENTREGADO'
                             AND (c.creado_en AT TIME ZONE 'America/Lima')::date BETWEEN p.desde AND p.hasta),
        'agencia', (SELECT ag.nombre FROM org.analista a JOIN org.agencia ag ON ag.agencia_id = a.agencia_id WHERE a.analista_id = p.analista),
        'telefono', (SELECT c.telefono FROM inc.canje c WHERE c.analista_id = p.analista AND c.telefono IS NOT NULL
                     ORDER BY c.creado_en DESC LIMIT 1)
    )
    FROM p;
$function$;
