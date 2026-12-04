-- Detalle del ciclo: ofertas por analista, cobertura, presupuesto y el avance de cada analista al día (req: usuario_id, hoy, id).
CREATE OR REPLACE FUNCTION meta.get_ciclo_by_id(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_ciclo   json := meta.ciclo_por_id((req->>'id')::integer);
    v_cid     integer := (v_ciclo->>'ciclo_id')::integer;
    v_avances json;
BEGIN
    PERFORM meta.exigir_ver_ciclo((req->>'usuario_id')::uuid, (v_ciclo->>'agencia_id')::integer, (req->>'hoy')::date);

    -- último avance verificado de cada analista hasta hoy (no hay avance antes de publicar el ciclo)
    SELECT json_agg(json_build_object('analista_id', a.analista_id, 'fecha', a.fecha, 'colocado', a.colocado_verificado::float8,
                                      'mora', a.mora_actual::float8))
    INTO v_avances
    FROM (SELECT DISTINCT ON (analista_id) analista_id, fecha, colocado_verificado, mora_actual
          FROM meta.avance_diario
          WHERE ciclo_id = v_cid AND fecha <= (req->>'hoy')::date
          ORDER BY analista_id, fecha DESC) a;

    RETURN (jsonb_build_object('ciclo', v_ciclo, 'avances', COALESCE(v_avances, '[]'::json))
            || meta.resumen_ciclo(v_cid)::jsonb)::json;
END
$function$;
