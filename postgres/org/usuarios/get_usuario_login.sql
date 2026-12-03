-- Busca al usuario activo por correo para el login. La contraseña de la demo la valida el backend
-- (no hay contraseñas en la base). Devuelve {} si no existe.
CREATE OR REPLACE FUNCTION org.get_usuario_login(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_id uuid;
BEGIN
    SELECT usuario_id INTO v_id FROM org.usuario
    WHERE lower(email) = lower(req->>'email') AND activo;
    IF v_id IS NULL THEN
        RETURN '{}'::json;
    END IF;
    RETURN org.get_usuario_sesion(json_build_object('id', v_id, 'hoy', req->>'hoy'));
END
$function$;
