-- Informes mensuales: listado, detalle, versiones (edición humana o LLM), aprobación y publicación.

-- Informe por id con la agencia del analista (auxiliar).
CREATE OR REPLACE FUNCTION inf.informe_por_id(p_id uuid)
RETURNS json
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v json;
BEGIN
    SELECT json_build_object('informe_id', i.informe_id, 'analista_id', i.analista_id,
               'analista', u.nombres || ' ' || u.apellidos, 'agencia_id', an.agencia_id, 'periodo_id', i.periodo_id,
               'estado', i.estado, 'tabla_entrada', i.tabla_entrada, 'aprobado_en', i.aprobado_en,
               'aprobado_por', ap.nombres || ' ' || ap.apellidos)
    INTO v
    FROM inf.informe i
    JOIN org.analista an ON an.analista_id = i.analista_id
    JOIN org.usuario u ON u.usuario_id = i.analista_id
    LEFT JOIN org.usuario ap ON ap.usuario_id = i.aprobado_por
    WHERE i.informe_id = p_id;
    IF v IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El informe no existe.');
    END IF;
    RETURN v;
END
$function$;

-- Informes visibles: el analista solo ve los publicados suyos (req: usuario_id, hoy, analista_id?, periodo?, estado?).
CREATE OR REPLACE FUNCTION inf.get_informes(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := (req->>'analista_id')::uuid;
    v_inst     boolean := org.es_institucional(v_usuario, v_hoy);
    v_jefe     integer[] := org.agencias_jefatura(v_usuario, v_hoy);
    v_solo     boolean;
    result1    json;
BEGIN
    IF v_analista IS NOT NULL THEN
        PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);
    END IF;
    v_solo := NOT v_inst AND cardinality(v_jefe) = 0;
    SELECT json_agg(t ORDER BY t.periodo_id DESC, t.analista) INTO result1
    FROM (
        SELECT i.informe_id, i.analista_id, u.nombres || ' ' || u.apellidos AS analista, i.periodo_id, i.estado,
               v.version, v.origen, v.cifras_total, v.cifras_ok
        FROM inf.informe i
        JOIN org.analista an ON an.analista_id = i.analista_id
        JOIN org.usuario u ON u.usuario_id = i.analista_id
        LEFT JOIN LATERAL (SELECT version, origen, cifras_total, cifras_ok FROM inf.informe_version
                           WHERE informe_id = i.informe_id ORDER BY version DESC LIMIT 1) v ON TRUE
        WHERE (v_analista IS NULL OR i.analista_id = v_analista)
          AND (req->>'periodo' IS NULL OR i.periodo_id = (req->>'periodo')::integer)
          AND (req->>'estado' IS NULL OR i.estado = req->>'estado')
          AND (NOT v_solo OR (i.analista_id = v_usuario AND i.estado = 'PUBLICADO'))
          AND (v_solo OR v_inst OR an.agencia_id = ANY (v_jefe))
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;

-- Informe con sus versiones y la verificación de cifras de la última (req: usuario_id, hoy, id).
CREATE OR REPLACE FUNCTION inf.get_informe_by_id(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_i       json := inf.informe_por_id((req->>'id')::uuid);
    v_ultima  integer;
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, (v_i->>'analista_id')::uuid, (req->>'hoy')::date);
    IF v_usuario = (v_i->>'analista_id')::uuid AND v_i->>'estado' <> 'PUBLICADO' THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Tu informe aún no está publicado.');
    END IF;
    SELECT max(version) INTO v_ultima FROM inf.informe_version WHERE informe_id = (v_i->>'informe_id')::uuid;
    RETURN (v_i::jsonb || jsonb_build_object(
        'versiones', (SELECT COALESCE(jsonb_agg(jsonb_build_object('version', v.version, 'origen', v.origen,
                          'modelo_llm', v.modelo_llm, 'contenido', v.contenido, 'cifras_total', v.cifras_total,
                          'cifras_ok', v.cifras_ok, 'terminos_prohibidos', v.terminos_prohibidos, 'creado_en', v.creado_en,
                          'autor', u.nombres || ' ' || u.apellidos) ORDER BY v.version), '[]')
                      FROM inf.informe_version v LEFT JOIN org.usuario u ON u.usuario_id = v.creado_por
                      WHERE v.informe_id = (v_i->>'informe_id')::uuid),
        'cifras', (SELECT COALESCE(jsonb_agg(jsonb_build_object('orden', orden, 'texto_cifra', texto_cifra,
                       'indicador_id', indicador_id, 'valor_tabla', valor_tabla::float8, 'coincide', coincide) ORDER BY orden), '[]')
                   FROM inf.informe_cifra WHERE informe_id = (v_i->>'informe_id')::uuid AND version = v_ultima)
    ))::json;
END
$function$;

-- Informe que la jefatura puede editar o regenerar (auxiliar): exige jefatura y estado editable.
CREATE OR REPLACE FUNCTION inf.informe_editable(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_i json := inf.informe_por_id((req->>'id')::uuid);
BEGIN
    PERFORM org.exigir_jefatura((req->>'usuario_id')::uuid, (v_i->>'agencia_id')::integer, (req->>'hoy')::date);
    IF v_i->>'estado' NOT IN ('BORRADOR', 'EN_REVISION') THEN
        PERFORM aud.fallar('ESTADO_INVALIDO', 409, format('El informe está %s.', v_i->>'estado'));
    END IF;
    RETURN v_i;
END
$function$;

-- Datos para pedir el borrador al LLM: tabla de entrada, nombre y periodo (req: usuario_id, hoy, id).
CREATE OR REPLACE FUNCTION inf.get_informe_para_ia(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_i json := inf.informe_editable(req);
BEGIN
    RETURN json_build_object('informe_id', v_i->'informe_id', 'nombre', split_part(v_i->>'analista', ' ', 1),
                             'periodo_id', v_i->'periodo_id', 'tabla', v_i->'tabla_entrada');
END
$function$;

-- Guarda una nueva versión verificada (auxiliar de save_version y save_version_ia).
CREATE OR REPLACE FUNCTION inf.guardar_version(req json, p_informe json, p_origen text)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_id    uuid := (p_informe->>'informe_id')::uuid;
    v_verif json := inf.verificar_informe(json_build_object('contenido', req->'contenido', 'tabla', p_informe->'tabla_entrada'));
    v_n     integer;
    c       json;
BEGIN
    SELECT COALESCE(max(version), 0) + 1 INTO v_n FROM inf.informe_version WHERE informe_id = v_id;
    INSERT INTO inf.informe_version (informe_id, version, origen, modelo_llm, prompt, contenido, cifras_total, cifras_ok,
                                     terminos_prohibidos, creado_por, creado_en)
    VALUES (v_id, v_n, p_origen, req->>'modelo_llm', req->>'prompt', (req->'contenido')::jsonb,
            (v_verif->>'total')::integer, (v_verif->>'ok')::integer, (v_verif->'terminosProhibidos')::jsonb,
            (req->>'usuario_id')::uuid, (req->>'ahora')::timestamptz);
    FOR c IN SELECT * FROM json_array_elements(v_verif->'cifras') LOOP
        INSERT INTO inf.informe_cifra (informe_id, version, orden, texto_cifra, indicador_id, valor_tabla, coincide)
        VALUES (v_id, v_n, (c->>'orden')::integer, c->>'texto',
                (SELECT indicador_id FROM kpi.indicador_def WHERE indicador_id = c->>'indicador'),
                (c->>'valorTabla')::numeric, (c->>'coincide')::boolean);
    END LOOP;
    IF p_origen = 'EDICION_HUMANA' THEN
        UPDATE inf.informe SET estado = 'EN_REVISION' WHERE informe_id = v_id;
    END IF;
    PERFORM aud.registrar_bitacora(req, CASE p_origen WHEN 'LLM' THEN 'GENERAR_INFORME_IA' ELSE 'EDITAR_INFORME' END,
        'inf.informe', v_id::text, NULL,
        json_build_object('version', v_n, 'modelo', req->>'modelo_llm', 'cifras_ok', v_verif->'ok',
                          'cifras_total', v_verif->'total', 'intentos', req->'intentos'));
    RETURN json_build_object(
        'informe_id', v_id, 'version', v_n, 'contenido', req->'contenido', 'verificacion', v_verif,
        'intentos', req->'intentos',
        'aprobable', (v_verif->>'total')::integer > 0 AND (v_verif->>'ok')::integer = (v_verif->>'total')::integer
                     AND json_array_length(v_verif->'terminosProhibidos') = 0);
END
$function$;

-- Edición de la jefatura (req: usuario_id, hoy, ahora, ip, id, contenido).
CREATE OR REPLACE FUNCTION inf.save_version(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN inf.guardar_version(req, inf.informe_editable(req), 'EDICION_HUMANA');
END
$function$;

-- Borrador del LLM ya verificado por el backend en su bucle de reintento
-- (req: usuario_id, hoy, ahora, ip, id, contenido, modelo_llm, prompt, intentos).
CREATE OR REPLACE FUNCTION inf.save_version_ia(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN inf.guardar_version(req, inf.informe_editable(req), 'LLM');
END
$function$;

-- Crea el informe de un mes cerrado con la tabla de entrada [T1..T11] armada desde los KPIs
-- (req: usuario_id, hoy, ahora, ip, analista_id, periodo). Devuelve los datos para pedir el borrador.
CREATE OR REPLACE FUNCTION inf.crear_informe(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_analista uuid := (req->>'analista_id')::uuid;
    v_periodo  integer := (req->>'periodo')::integer;
    v_ant      integer := kpi.sumar_periodo(v_periodo, -1);
    v_agencia  integer;
    v_estado   text;
    v_col      numeric;
    v_meta     numeric;
    v_tabla    jsonb;
    v_id       uuid;
BEGIN
    SELECT agencia_id INTO v_agencia FROM org.analista WHERE analista_id = v_analista;
    IF v_agencia IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El analista no existe.');
    END IF;
    PERFORM org.exigir_jefatura((req->>'usuario_id')::uuid, v_agencia, (req->>'hoy')::date);
    SELECT estado INTO v_estado FROM kpi.periodo WHERE periodo_id = v_periodo;
    IF v_estado IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El periodo no existe.');
    END IF;
    IF v_estado <> 'CERRADO' THEN
        PERFORM aud.fallar('PERIODO_ABIERTO', 409, 'El informe se genera cuando el mes está cerrado.');
    END IF;
    IF EXISTS (SELECT 1 FROM inf.informe WHERE analista_id = v_analista AND periodo_id = v_periodo) THEN
        PERFORM aud.fallar('YA_EXISTE', 409, 'Ese informe ya existe; genera una nueva versión desde el informe.');
    END IF;

    v_col := COALESCE((SELECT valor FROM kpi.indicador_valor WHERE analista_id = v_analista AND periodo_id = v_periodo
                       AND indicador_id = 'COLOCACION'), 0);
    SELECT o.monto_vigente INTO v_meta FROM meta.oferta o JOIN meta.ciclo c USING (ciclo_id)
    WHERE o.analista_id = v_analista AND c.periodo_id = v_periodo AND o.nivel_meta = 'RETADORA';
    v_meta := COALESCE(v_meta, 0);

    SELECT jsonb_build_object(
        'T1', jsonb_build_array('COLOCACION', v_col),
        'T2', jsonb_build_array('META_RETADORA', v_meta),
        'T3', jsonb_build_array('CUMPLIMIENTO', CASE WHEN v_meta > 0 THEN round(v_col / v_meta * 100) ELSE 0 END),
        'T4', jsonb_build_array('MORA_30', round(COALESCE(max(valor) FILTER (WHERE periodo_id = v_periodo AND indicador_id = 'MORA_30'), 0) * 100, 1)),
        'T5', jsonb_build_array('MORA_30_ANT', round(COALESCE(max(valor) FILTER (WHERE periodo_id = v_ant AND indicador_id = 'MORA_30'), 0) * 100, 1)),
        'T6', jsonb_build_array('RENOVACIONES', COALESCE(max(valor) FILTER (WHERE periodo_id = v_periodo AND indicador_id = 'RENOVACIONES'), 0)),
        'T7', jsonb_build_array('RENOVABLES', COALESCE(max(valor) FILTER (WHERE periodo_id = v_periodo AND indicador_id = 'RENOVABLES'), 0)),
        'T8', jsonb_build_array('CLIENTES_NUEVOS', COALESCE(max(valor) FILTER (WHERE periodo_id = v_periodo AND indicador_id = 'CLIENTES_NUEVOS'), 0)),
        'T9', jsonb_build_array('TASA_DEVOLUCION', round(COALESCE(max(valor) FILTER (WHERE periodo_id = v_periodo AND indicador_id = 'TASA_DEVOLUCION'), 0) * 100)),
        'T10', jsonb_build_array('TASA_DEVOLUCION_ANT', round(COALESCE(max(valor) FILTER (WHERE periodo_id = v_ant AND indicador_id = 'TASA_DEVOLUCION'), 0) * 100)),
        'T11', jsonb_build_array('SATISFACCION', round(COALESCE(max(valor) FILTER (WHERE periodo_id = v_periodo AND indicador_id = 'SATISFACCION'), 0), 1))
    ) INTO v_tabla
    FROM kpi.indicador_valor
    WHERE analista_id = v_analista AND periodo_id IN (v_periodo, v_ant);

    INSERT INTO inf.informe (analista_id, periodo_id, tabla_entrada, estado)
    VALUES (v_analista, v_periodo, v_tabla, 'BORRADOR') RETURNING informe_id INTO v_id;
    PERFORM aud.registrar_bitacora(req, 'CREAR_INFORME', 'inf.informe', v_id::text, NULL, json_build_object('periodo', v_periodo));
    RETURN inf.get_informe_para_ia(json_build_object('usuario_id', req->'usuario_id', 'hoy', req->'hoy', 'id', v_id));
END
$function$;

-- Aprueba si la última versión tiene todas las cifras verificadas y sin lenguaje punitivo
-- (req: usuario_id, hoy, ahora, ip, id).
CREATE OR REPLACE FUNCTION inf.aprobar_informe(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_i json := inf.informe_editable(req);
    v   record;
BEGIN
    SELECT version, cifras_total, cifras_ok, COALESCE(jsonb_array_length(terminos_prohibidos), 0) AS prohibidos INTO v
    FROM inf.informe_version WHERE informe_id = (v_i->>'informe_id')::uuid ORDER BY version DESC LIMIT 1;
    IF v.version IS NULL THEN
        PERFORM aud.fallar('SIN_VERSION', 409, 'El informe no tiene contenido.');
    END IF;
    IF v.cifras_ok <> v.cifras_total OR v.prohibidos > 0 THEN
        PERFORM aud.fallar('VERIFICACION_FALLIDA', 409, format('La versión %s tiene %s cifra(s) que no coinciden o lenguaje no permitido.',
                                                               v.version, v.cifras_total - v.cifras_ok));
    END IF;
    UPDATE inf.informe SET estado = 'APROBADO', aprobado_por = (req->>'usuario_id')::uuid, aprobado_en = (req->>'ahora')::timestamptz
    WHERE informe_id = (v_i->>'informe_id')::uuid;
    PERFORM meta.registrar_aprobacion(req, json_build_object('objeto_tipo', 'INFORME', 'objeto_id', v_i->>'informe_id',
        'etapa', 'APROBACION', 'rol', 'JEFATURA', 'decision', 'APROBADO'));
    PERFORM aud.registrar_bitacora(req, 'APROBAR_INFORME', 'inf.informe', v_i->>'informe_id',
        json_build_object('estado', v_i->>'estado'), json_build_object('estado', 'APROBADO', 'version', v.version));
    RETURN json_build_object('informe_id', v_i->>'informe_id', 'estado', 'APROBADO', 'version', v.version);
END
$function$;

-- Publica el informe aprobado para que el analista lo vea (req: usuario_id, hoy, ahora, ip, id).
CREATE OR REPLACE FUNCTION inf.publicar_informe(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_i json := inf.informe_por_id((req->>'id')::uuid);
BEGIN
    PERFORM org.exigir_jefatura((req->>'usuario_id')::uuid, (v_i->>'agencia_id')::integer, (req->>'hoy')::date);
    IF v_i->>'estado' <> 'APROBADO' THEN
        PERFORM aud.fallar('ESTADO_INVALIDO', 409, 'Solo se publica un informe aprobado.');
    END IF;
    UPDATE inf.informe SET estado = 'PUBLICADO' WHERE informe_id = (v_i->>'informe_id')::uuid;
    PERFORM aud.registrar_bitacora(req, 'PUBLICAR_INFORME', 'inf.informe', v_i->>'informe_id',
        json_build_object('estado', 'APROBADO'), json_build_object('estado', 'PUBLICADO'));
    RETURN json_build_object('informe_id', v_i->>'informe_id', 'estado', 'PUBLICADO');
END
$function$;
