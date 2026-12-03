-- Liquidaciones de ciclos anteriores del analista (req: usuario_id, hoy, analista_id?).
CREATE OR REPLACE FUNCTION meta.get_historial(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_analista uuid := COALESCE((req->>'analista_id')::uuid, (req->>'usuario_id')::uuid);
    result1    json;
BEGIN
    PERFORM org.exigir_acceso_analista((req->>'usuario_id')::uuid, v_analista, (req->>'hoy')::date);
    SELECT json_agg(t ORDER BY t.periodo_id DESC) INTO result1
    FROM (
        SELECT c.periodo_id, l.estado AS estado_liquidacion, d.colocado_final::float8, d.mora_final::float8,
               d.cumple_segura, d.cumple_retadora, d.comprometido, d.tramo_ambiciosa,
               d.bloqueado_por_calidad, d.bono_soles::float8, d.puntos, d.regla_aplicada
        FROM meta.liquidacion_detalle d
        JOIN meta.liquidacion l USING (liquidacion_id)
        JOIN meta.ciclo c USING (ciclo_id)
        WHERE d.analista_id = v_analista
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;
