-- Notas del analista sobre sus clientes ("Mi Cartera" → Notas, tabla meta.nota_cliente).
-- Son apuntes de gestión propios del analista (acuerdos, recordatorios, contexto del negocio); solo se aceptan
-- para clientes que hoy están en su cartera. Nunca guardan datos personales reales: el cliente es un seudónimo.

-- El cliente está hoy en la cartera del analista (algún crédito asignado y vigente o cancelado).
CREATE OR REPLACE FUNCTION meta.cliente_en_cartera(p_analista uuid, p_cliente uuid, p_hoy date)
RETURNS boolean
LANGUAGE sql STABLE
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM core.asignacion_cartera ac JOIN core.credito c ON c.credito_id = ac.credito_id
        WHERE ac.analista_id = p_analista AND c.cliente_id = p_cliente
          AND ac.desde <= p_hoy AND (ac.hasta IS NULL OR ac.hasta > p_hoy));
$function$;

-- req: usuario_id, hoy, analista_id?, cliente_id
-- Devuelve las notas del cliente, de la más reciente a la más antigua.
CREATE OR REPLACE FUNCTION meta.get_notas_cliente(req json)
RETURNS json
LANGUAGE plpgsql
STABLE
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := COALESCE((req->>'analista_id')::uuid, v_usuario);
    v_cliente  uuid := (req->>'cliente_id')::uuid;
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);
    RETURN (SELECT COALESCE(json_agg(json_build_object(
                'nota_id', n.nota_id, 'texto', n.texto, 'tipo', n.tipo, 'creado_en', n.creado_en)
                ORDER BY n.creado_en DESC), '[]'::json)
            FROM meta.nota_cliente n WHERE n.analista_id = v_analista AND n.cliente_id = v_cliente);
END;
$function$;

-- req: usuario_id, hoy, cliente_id, texto, tipo?
-- Guarda una nota del analista sobre un cliente de su cartera. Devuelve la nota creada.
CREATE OR REPLACE FUNCTION meta.save_nota_cliente(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_cliente uuid := (req->>'cliente_id')::uuid;
    v_texto   text := btrim(req->>'texto');
    v_tipo    text := COALESCE(req->>'tipo', 'NOTA');
    v_nota    record;
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_usuario, v_hoy);
    IF v_texto IS NULL OR length(v_texto) < 3 THEN
        PERFORM aud.fallar('VALIDACION', 400, 'Escribe la nota (al menos 3 caracteres).');
    END IF;
    IF length(v_texto) > 1000 THEN
        PERFORM aud.fallar('VALIDACION', 400, 'La nota no puede pasar de 1000 caracteres.');
    END IF;
    IF NOT meta.cliente_en_cartera(v_usuario, v_cliente, v_hoy) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Ese cliente no está en tu cartera.');
    END IF;
    INSERT INTO meta.nota_cliente (analista_id, cliente_id, texto, tipo)
    VALUES (v_usuario, v_cliente, v_texto, v_tipo)
    RETURNING * INTO v_nota;
    RETURN json_build_object('nota_id', v_nota.nota_id, 'texto', v_nota.texto, 'tipo', v_nota.tipo, 'creado_en', v_nota.creado_en);
END;
$function$;

-- req: usuario_id, hoy, nota_id
-- Borra una nota propia. Devuelve { ok: true }.
CREATE OR REPLACE FUNCTION meta.delete_nota_cliente(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
BEGIN
    DELETE FROM meta.nota_cliente WHERE nota_id = (req->>'nota_id')::bigint AND analista_id = v_usuario;
    IF NOT FOUND THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'Esa nota no existe.');
    END IF;
    RETURN json_build_object('ok', true);
END;
$function$;
