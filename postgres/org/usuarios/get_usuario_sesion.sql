-- Usuario de la sesión con sus roles vigentes a la fecha (req: id, hoy). {} si no existe o está inactivo.
-- El token solo lleva el id: los roles se leen aquí en cada pedido, así una baja surte efecto al instante.
CREATE OR REPLACE FUNCTION org.get_usuario_sesion(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_id  uuid := (req->>'id')::uuid;
    v_hoy date := (req->>'hoy')::date;
    v_res json;
BEGIN
    SELECT json_build_object(
        'id', u.usuario_id,
        'nombre', u.nombres || ' ' || u.apellidos,
        'email', u.email,
        'roles', (SELECT COALESCE(json_agg(json_build_object('rol', r.rol, 'agencia', r.agencia)), '[]'::json)
                  FROM org.roles_vigentes(u.usuario_id, v_hoy) r)
    ) INTO v_res
    FROM org.usuario u
    WHERE u.usuario_id = v_id AND u.activo;
    RETURN COALESCE(v_res, '{}'::json);
END
$function$;
