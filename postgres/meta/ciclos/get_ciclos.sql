-- Ciclos visibles con el avance de la revisión (req: usuario_id, hoy, periodo?, agencia?).
CREATE OR REPLACE FUNCTION meta.get_ciclos(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_vis   integer[] := org.agencias_visibles((req->>'usuario_id')::uuid, (req->>'hoy')::date);
    result1 json;
BEGIN
    SELECT json_agg(t ORDER BY t.periodo_id DESC, t.agencia) INTO result1
    FROM (
        SELECT c.ciclo_id, c.agencia_id, a.nombre AS agencia, c.periodo_id, c.estado, c.meta_agencia::float8,
               p.monto_asignado::float8 AS presupuesto, p.monto_reservado::float8 AS reservado,
               count(DISTINCT o.analista_id)::integer AS analistas,
               (count(*) FILTER (WHERE o.oferta_id IS NOT NULL AND COALESCE(ult.decision, 'PENDIENTE') IN ('PENDIENTE', 'DEVUELTO')))::integer AS ofertas_pendientes,
               COALESCE(sum(o.monto_vigente) FILTER (WHERE o.nivel_meta = 'RETADORA'), 0)::float8 AS suma_retadora,
               c.coyuntura_evento_id
        FROM meta.ciclo c
        JOIN org.agencia a USING (agencia_id)
        LEFT JOIN inc.presupuesto p USING (presupuesto_id)
        LEFT JOIN meta.oferta o USING (ciclo_id)
        LEFT JOIN LATERAL (SELECT decision FROM meta.aprobacion
                           WHERE objeto_tipo = 'OFERTA' AND etapa = 'REVISION' AND objeto_id = o.oferta_id::text
                           ORDER BY decidido_en DESC LIMIT 1) ult ON TRUE
        WHERE (req->>'periodo' IS NULL OR c.periodo_id = (req->>'periodo')::integer)
          AND (req->>'agencia' IS NULL OR c.agencia_id = (req->>'agencia')::integer)
          AND (v_vis IS NULL OR c.agencia_id = ANY (v_vis))
        GROUP BY c.ciclo_id, a.nombre, p.monto_asignado, p.monto_reservado
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;
