-- Detalle del ciclo: ofertas por analista, cobertura y presupuesto (req: usuario_id, hoy, id).
CREATE OR REPLACE FUNCTION meta.get_ciclo_by_id(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_ciclo json := meta.ciclo_por_id((req->>'id')::integer);
BEGIN
    PERFORM meta.exigir_ver_ciclo((req->>'usuario_id')::uuid, (v_ciclo->>'agencia_id')::integer, (req->>'hoy')::date);
    RETURN (jsonb_build_object('ciclo', v_ciclo) || meta.resumen_ciclo((v_ciclo->>'ciclo_id')::integer)::jsonb)::json;
END
$function$;
