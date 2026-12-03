-- Corta la función con un error de negocio que el backend traduce a HTTP.
-- El mensaje va en español y llega tal cual al usuario; el HINT lleva 'CODIGO|status'
-- para que el frontend reciba un código estable (RN-09, PROHIBIDO, …) y el status correcto.
CREATE OR REPLACE FUNCTION aud.fallar(p_codigo text, p_status integer, p_mensaje text)
RETURNS void
LANGUAGE plpgsql
AS $function$
BEGIN
    RAISE EXCEPTION USING MESSAGE = p_mensaje, HINT = p_codigo || '|' || p_status;
END
$function$;
