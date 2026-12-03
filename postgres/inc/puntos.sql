-- Saldo de puntos: lo validado y ya disponible, lo pendiente de maduración y los puntos de 12 meses
-- (base del nivel; no cuenta los canjes). Auxiliar: la usan get_puntos, el simulador y el canje.
CREATE OR REPLACE FUNCTION inc.saldo_puntos(p_analista uuid, p_hoy date)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT json_build_object(
        'disponible', COALESCE(sum(puntos) FILTER (WHERE estado = 'VALIDADO' AND (disponible_desde IS NULL OR disponible_desde <= p_hoy)), 0)::integer,
        'pendiente',  COALESCE(sum(puntos) FILTER (WHERE estado = 'PENDIENTE' OR (estado = 'VALIDADO' AND disponible_desde > p_hoy)), 0)::integer,
        'puntos_12m', COALESCE(sum(puntos) FILTER (WHERE estado = 'VALIDADO' AND puntos > 0 AND origen <> 'CANJE'
                                                   AND periodo_id >= kpi.sumar_periodo(kpi.periodo_de(p_hoy), -11)), 0)::integer
    )
    FROM inc.libro_puntos WHERE analista_id = p_analista;
$function$;

-- Saldo, nivel en vivo, siguiente nivel, historial y movimientos (req: usuario_id, hoy, analista_id?).
CREATE OR REPLACE FUNCTION inc.get_puntos(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := COALESCE((req->>'analista_id')::uuid, (req->>'usuario_id')::uuid);
    v_saldo    json;
    v_nivel    json;
    v_sig      record;
BEGIN
    PERFORM org.exigir_acceso_analista((req->>'usuario_id')::uuid, v_analista, v_hoy);
    v_saldo := inc.saldo_puntos(v_analista, v_hoy);
    v_nivel := inc.nivel_de((v_saldo->>'puntos_12m')::integer);
    SELECT nivel, puntos_min INTO v_sig FROM inc.nivel_def WHERE orden = (v_nivel->>'orden')::integer + 1;

    RETURN (v_saldo::jsonb || jsonb_build_object(
        'nivel', v_nivel->>'nivel',
        'siguiente_nivel', CASE WHEN v_sig.nivel IS NULL THEN NULL
                                ELSE jsonb_build_object('nivel', v_sig.nivel, 'faltan', v_sig.puntos_min - (v_saldo->>'puntos_12m')::integer) END,
        'historial_niveles', (SELECT COALESCE(jsonb_agg(jsonb_build_object('periodo_id', periodo_id, 'puntos_12m', puntos_12m,
                                  'nivel', nivel, 'congelado', congelado, 'racha_meses', racha_meses) ORDER BY periodo_id), '[]')
                              FROM inc.nivel_analista WHERE analista_id = v_analista),
        'movimientos', (SELECT COALESCE(jsonb_agg(m), '[]') FROM (
                           SELECT movimiento_id, periodo_id, origen, origen_id, puntos, estado, disponible_desde, creado_en
                           FROM inc.libro_puntos WHERE analista_id = v_analista
                           ORDER BY creado_en DESC, movimiento_id DESC LIMIT 50) m)
    ))::json;
END
$function$;
