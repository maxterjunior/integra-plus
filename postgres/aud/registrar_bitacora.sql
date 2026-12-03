-- Registra una acción en aud.bitacora (append-only). Toma quién, desde qué IP y cuándo del req
-- que el backend arma en cada llamada: usuario_id, ip, ahora (reloj de la demo).
CREATE OR REPLACE FUNCTION aud.registrar_bitacora(
    req json, p_accion text, p_entidad text, p_entidad_id text, p_antes json, p_despues json
)
RETURNS void
LANGUAGE plpgsql
AS $function$
BEGIN
    INSERT INTO aud.bitacora (actor_id, accion, entidad, entidad_id, antes, despues, ip, ocurrido_en)
    VALUES (
        (req->>'usuario_id')::uuid, p_accion, p_entidad, p_entidad_id,
        p_antes::jsonb, p_despues::jsonb,
        NULLIF(req->>'ip', '')::inet,
        COALESCE((req->>'ahora')::timestamptz, now())
    );
END
$function$;
