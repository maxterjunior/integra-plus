-- Busca al usuario activo por correo para el login (req: email, hoy).
-- Devuelve { clave_hash, usuario } para que el backend verifique la contraseña con bcrypt; {} si no existe.
CREATE OR REPLACE FUNCTION org.get_usuario_login(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_id   uuid;
    v_hash text;
BEGIN
    SELECT usuario_id, clave_hash INTO v_id, v_hash FROM org.usuario
    WHERE lower(email) = lower(req->>'email') AND activo;
    IF v_id IS NULL THEN
        RETURN '{}'::json;
    END IF;
    RETURN json_build_object(
        'clave_hash', v_hash,
        'usuario', org.get_usuario_sesion(json_build_object('id', v_id, 'hoy', req->>'hoy'))
    );
END
$function$;
