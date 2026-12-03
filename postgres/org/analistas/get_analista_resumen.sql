-- Ficha del analista: KPIs del último cierre, puntos y misiones (req: usuario_id, hoy, analista_id).
CREATE OR REPLACE FUNCTION org.get_analista_resumen(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_analista uuid := (req->>'analista_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_ultimo   integer := kpi.sumar_periodo(kpi.periodo_de(v_hoy), -1);
    v_saldo    json;
    result1    json;
BEGIN
    PERFORM org.exigir_acceso_analista((req->>'usuario_id')::uuid, v_analista, v_hoy);
    v_saldo := inc.saldo_puntos(v_analista, v_hoy);

    SELECT json_build_object(
        'analista_id', an.analista_id,
        'nombre', u.nombres || ' ' || u.apellidos,
        'agencia', a.nombre,
        'segmento_cartera', an.segmento_cartera,
        'categoria', an.categoria,
        'fecha_ingreso', an.fecha_ingreso,
        'jefe', j.nombres || ' ' || j.apellidos,
        'periodo_kpis', v_ultimo,
        'kpis', (SELECT COALESCE(json_agg(json_build_object(
                    'indicador_id', v.indicador_id, 'nombre', d.nombre, 'unidad', d.unidad,
                    'mayor_es_mejor', d.mayor_es_mejor, 'valor', v.valor::float8,
                    'referencia_agencia', v.referencia_agencia::float8) ORDER BY d.dimension, d.nombre), '[]'::json)
                 FROM kpi.indicador_valor v JOIN kpi.indicador_def d USING (indicador_id)
                 WHERE v.analista_id = v_analista AND v.periodo_id = v_ultimo),
        'puntos', (v_saldo::jsonb || jsonb_build_object('nivel', inc.nivel_de((v_saldo->>'puntos_12m')::integer)->>'nivel'))::json,
        'misiones', (SELECT json_build_object(
                        'activas', count(*) FILTER (WHERE estado IN ('CONFIRMADA', 'EN_CURSO', 'EN_VALIDACION')),
                        'cumplidas', count(*) FILTER (WHERE estado = 'CUMPLIDA'))
                     FROM mis.mision_asignacion WHERE analista_id = v_analista)
    ) INTO result1
    FROM org.analista an
    JOIN org.usuario u ON u.usuario_id = an.analista_id
    JOIN org.agencia a USING (agencia_id)
    LEFT JOIN org.usuario j ON j.usuario_id = an.jefe_id
    WHERE an.analista_id = v_analista;
    RETURN result1;
END
$function$;
