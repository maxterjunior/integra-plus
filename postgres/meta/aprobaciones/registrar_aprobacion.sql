-- Registra una decisión en meta.aprobacion (append-only, exige motivo si no es APROBADO).
-- p: objeto_tipo, objeto_id, etapa, rol, decision, antes?, despues?, ajuste_pct?, motivo?
-- El actor y la hora salen del req de la llamada (usuario_id, ahora).
CREATE OR REPLACE FUNCTION meta.registrar_aprobacion(req json, p json)
RETURNS uuid
LANGUAGE plpgsql
AS $function$
DECLARE
    v_id uuid;
BEGIN
    INSERT INTO meta.aprobacion (objeto_tipo, objeto_id, etapa, actor_id, rol_id, decision,
                                 valor_antes, valor_despues, ajuste_pct, motivo, decidido_en)
    VALUES (p->>'objeto_tipo', p->>'objeto_id', p->>'etapa', (req->>'usuario_id')::uuid, p->>'rol', p->>'decision',
            (p->'antes')::jsonb, (p->'despues')::jsonb, (p->>'ajuste_pct')::numeric, NULLIF(p->>'motivo', ''),
            COALESCE((req->>'ahora')::timestamptz, now()))
    RETURNING aprobacion_id INTO v_id;
    RETURN v_id;
END
$function$;
