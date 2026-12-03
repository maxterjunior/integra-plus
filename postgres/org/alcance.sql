-- Alcance por rol: el analista ve lo suyo, la jefatura su agencia y los roles
-- institucionales (Gerencia, RRHH, Comité, Auditoría, Admin) todo.
-- Son funciones auxiliares (no siguen la firma req json): las usan las demás funciones.

CREATE OR REPLACE FUNCTION org.roles_vigentes(p_usuario uuid, p_hoy date)
RETURNS TABLE (rol text, agencia integer)
LANGUAGE sql STABLE
AS $function$
    SELECT rol_id, agencia_id FROM org.usuario_rol
    WHERE usuario_id = p_usuario AND vigente_desde <= p_hoy
      AND (vigente_hasta IS NULL OR vigente_hasta >= p_hoy);
$function$;

CREATE OR REPLACE FUNCTION org.tiene_rol(p_usuario uuid, p_hoy date, VARIADIC p_roles text[])
RETURNS boolean
LANGUAGE sql STABLE
AS $function$
    SELECT EXISTS (SELECT 1 FROM org.roles_vigentes(p_usuario, p_hoy) WHERE rol = ANY (p_roles));
$function$;

CREATE OR REPLACE FUNCTION org.es_institucional(p_usuario uuid, p_hoy date)
RETURNS boolean
LANGUAGE sql STABLE
AS $function$
    SELECT org.tiene_rol(p_usuario, p_hoy, 'GERENCIA', 'RRHH', 'COMITE', 'AUDITOR', 'ADMIN');
$function$;

CREATE OR REPLACE FUNCTION org.agencias_jefatura(p_usuario uuid, p_hoy date)
RETURNS integer[]
LANGUAGE sql STABLE
AS $function$
    SELECT COALESCE(array_agg(DISTINCT agencia), '{}')
    FROM org.roles_vigentes(p_usuario, p_hoy) WHERE rol = 'JEFATURA' AND agencia IS NOT NULL;
$function$;

-- Devuelve la agencia del analista si el usuario puede verlo; si no, corta con 403/404.
CREATE OR REPLACE FUNCTION org.exigir_acceso_analista(p_usuario uuid, p_analista uuid, p_hoy date)
RETURNS integer
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v_agencia integer;
BEGIN
    SELECT agencia_id INTO v_agencia FROM org.analista WHERE analista_id = p_analista;
    IF v_agencia IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El analista no existe.');
    END IF;
    IF p_usuario = p_analista OR org.es_institucional(p_usuario, p_hoy)
       OR v_agencia = ANY (org.agencias_jefatura(p_usuario, p_hoy)) THEN
        RETURN v_agencia;
    END IF;
    PERFORM aud.fallar('PROHIBIDO', 403, 'Solo puedes ver datos de tu propia cartera o de tu agencia.');
    RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION org.exigir_jefatura(p_usuario uuid, p_agencia integer, p_hoy date)
RETURNS void
LANGUAGE plpgsql STABLE
AS $function$
BEGIN
    IF NOT (p_agencia = ANY (org.agencias_jefatura(p_usuario, p_hoy))) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo la jefatura de esta agencia puede hacer esto.');
    END IF;
END
$function$;

-- Ciclos y agencias visibles: NULL = todas (institucional), si no las de su jefatura.
CREATE OR REPLACE FUNCTION org.agencias_visibles(p_usuario uuid, p_hoy date)
RETURNS integer[]
LANGUAGE sql STABLE
AS $function$
    SELECT CASE WHEN org.es_institucional(p_usuario, p_hoy) THEN NULL
                ELSE org.agencias_jefatura(p_usuario, p_hoy) END;
$function$;
