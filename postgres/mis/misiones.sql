-- Misiones: listado, detalle, carga de evidencias y validación de la jefatura.

-- Misión por id con su tipo (auxiliar).
CREATE OR REPLACE FUNCTION mis.mision_por_id(p_id uuid)
RETURNS json
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v json;
BEGIN
    SELECT json_build_object(
        'asignacion_id', m.asignacion_id, 'analista_id', m.analista_id, 'analista', u.nombres || ' ' || u.apellidos,
        'agencia_id', an.agencia_id, 'estado', m.estado, 'linea_base', m.linea_base::float8, 'objetivo', m.objetivo::float8,
        'resultado', m.resultado::float8, 'prioridad_score', m.prioridad_score::float8, 'fecha_inicio', m.fecha_inicio,
        'fecha_fin', m.fecha_fin, 'sugerida_por', m.sugerida_por, 'confirmada_en', m.confirmada_en,
        'mision_tipo_id', t.mision_tipo_id, 'codigo', t.codigo, 'nombre', t.nombre, 'descripcion', t.descripcion,
        'indicador_id', t.indicador_id, 'recursos', t.recursos, 'evidencias_requeridas', t.evidencias_requeridas,
        'puntos_base', t.puntos_base, 'ventana_maduracion_dias', t.ventana_maduracion_dias)
    INTO v
    FROM mis.mision_asignacion m
    JOIN mis.mision_tipo t USING (mision_tipo_id)
    JOIN org.analista an ON an.analista_id = m.analista_id
    JOIN org.usuario u ON u.usuario_id = m.analista_id
    WHERE m.asignacion_id = p_id;
    IF v IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La misión no existe.');
    END IF;
    RETURN v;
END
$function$;

-- Misiones visibles: propias, de la agencia o todas según el rol (req: usuario_id, hoy, analista_id?, estado?).
CREATE OR REPLACE FUNCTION mis.get_misiones(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := (req->>'analista_id')::uuid;
    v_inst     boolean := org.es_institucional(v_usuario, v_hoy);
    v_jefe     integer[] := org.agencias_jefatura(v_usuario, v_hoy);
    result1    json;
BEGIN
    IF v_analista IS NOT NULL THEN
        PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);
    END IF;
    SELECT json_agg(t ORDER BY t.fecha_inicio DESC) INTO result1
    FROM (
        SELECT m.asignacion_id, m.analista_id, u.nombres || ' ' || u.apellidos AS analista, t.codigo, t.nombre,
               m.estado, m.linea_base::float8, m.objetivo::float8, m.resultado::float8, m.fecha_inicio, m.fecha_fin,
               t.puntos_base,
               (SELECT count(*)::integer FROM mis.evidencia e WHERE e.asignacion_id = m.asignacion_id) AS evidencias
        FROM mis.mision_asignacion m
        JOIN mis.mision_tipo t USING (mision_tipo_id)
        JOIN org.analista an ON an.analista_id = m.analista_id
        JOIN org.usuario u ON u.usuario_id = m.analista_id
        WHERE (v_analista IS NULL OR m.analista_id = v_analista)
          AND (req->>'estado' IS NULL OR m.estado = req->>'estado')
          AND (v_analista IS NOT NULL OR v_inst OR an.agencia_id = ANY (v_jefe)
               OR (cardinality(v_jefe) = 0 AND m.analista_id = v_usuario))
        ORDER BY m.fecha_inicio DESC LIMIT 300
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;

-- Detalle con evidencias y validaciones (req: usuario_id, hoy, id).
CREATE OR REPLACE FUNCTION mis.get_mision_by_id(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_m json := mis.mision_por_id((req->>'id')::uuid);
BEGIN
    PERFORM org.exigir_acceso_analista((req->>'usuario_id')::uuid, (v_m->>'analista_id')::uuid, (req->>'hoy')::date);
    RETURN (v_m::jsonb || jsonb_build_object(
        'evidencias', (SELECT COALESCE(jsonb_agg(jsonb_build_object('evidencia_id', evidencia_id, 'tipo', tipo,
                           'uri_objeto', uri_objeto, 'descripcion', descripcion, 'cargada_en', cargada_en,
                           'hash_contenido', hash_contenido) ORDER BY cargada_en), '[]')
                       FROM mis.evidencia WHERE asignacion_id = (v_m->>'asignacion_id')::uuid),
        'validaciones', (SELECT COALESCE(jsonb_agg(jsonb_build_object('validacion_id', v.validacion_id, 'decision', v.decision,
                             'motivo', v.motivo, 'decidida_en', v.decidida_en, 'validador', u.nombres || ' ' || u.apellidos)
                             ORDER BY v.decidida_en), '[]')
                         FROM mis.validacion v JOIN org.usuario u ON u.usuario_id = v.validador_id
                         WHERE v.asignacion_id = (v_m->>'asignacion_id')::uuid)
    ))::json;
END
$function$;

-- El analista carga una evidencia; al completar las requeridas la misión pasa a validación.
-- El hash del contenido detecta evidencia reutilizada (UNIQUE en mis.evidencia).
-- req: usuario_id, ahora, ip, id, tipo, descripcion, uri?, contenido?
CREATE OR REPLACE FUNCTION mis.save_evidencia(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_m       json := mis.mision_por_id((req->>'id')::uuid);
    v_hash    text;
    v_ev      record;
    v_faltan  json;
    v_estado  text := v_m->>'estado';
BEGIN
    IF (v_m->>'analista_id')::uuid <> v_usuario THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo puedes cargar evidencias en tus misiones.');
    END IF;
    IF v_estado NOT IN ('CONFIRMADA', 'EN_CURSO') THEN
        PERFORM aud.fallar('MISION_CERRADA', 409, format('La misión está %s: ya no recibe evidencias.', v_estado));
    END IF;
    v_hash := encode(digest(COALESCE(req->>'contenido', req->>'uri', (req->>'tipo') || ':' || (req->>'descripcion')), 'sha256'), 'hex');
    IF EXISTS (SELECT 1 FROM mis.evidencia WHERE hash_contenido = v_hash) THEN
        PERFORM aud.fallar('EVIDENCIA_DUPLICADA', 409, 'Esa evidencia ya fue cargada antes.');
    END IF;

    INSERT INTO mis.evidencia (asignacion_id, tipo, uri_objeto, hash_contenido, descripcion, cargada_por, cargada_en)
    VALUES ((v_m->>'asignacion_id')::uuid, req->>'tipo', req->>'uri', v_hash, req->>'descripcion', v_usuario, (req->>'ahora')::timestamptz)
    RETURNING evidencia_id, tipo, descripcion, cargada_en INTO v_ev;

    SELECT COALESCE(json_agg(r), '[]'::json) INTO v_faltan
    FROM json_array_elements_text(v_m->'evidencias_requeridas') r
    WHERE r NOT IN (SELECT tipo FROM mis.evidencia WHERE asignacion_id = (v_m->>'asignacion_id')::uuid);
    IF json_array_length(v_faltan) = 0 THEN
        v_estado := 'EN_VALIDACION';
        UPDATE mis.mision_asignacion SET estado = 'EN_VALIDACION' WHERE asignacion_id = (v_m->>'asignacion_id')::uuid;
    END IF;

    PERFORM aud.registrar_bitacora(req, 'CARGAR_EVIDENCIA', 'mis.evidencia', v_ev.evidencia_id::text, NULL,
        json_build_object('tipo', v_ev.tipo));
    RETURN json_build_object('evidencia', row_to_json(v_ev), 'estado', v_estado, 'faltan', v_faltan);
END
$function$;

-- La jefatura valida la misión; si la aprueba, acredita los puntos (madurando si el tipo lo pide).
-- req: usuario_id, hoy, ahora, ip, id, decision APROBADA|RECHAZADA|DEVUELTA, motivo
CREATE OR REPLACE FUNCTION mis.validar_mision(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_m        json := mis.mision_por_id((req->>'id')::uuid);
    v_decision text := req->>'decision';
    v_nuevo    text;
    v_regla    json;
    v_puntos   integer := 0;
    v_madura   integer := (v_m->>'ventana_maduracion_dias')::integer;
BEGIN
    PERFORM org.exigir_jefatura(v_usuario, (v_m->>'agencia_id')::integer, v_hoy);
    IF (v_m->>'analista_id')::uuid = v_usuario THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'No puedes validar tu propia misión.');
    END IF;
    IF v_m->>'estado' <> 'EN_VALIDACION' THEN
        PERFORM aud.fallar('ESTADO_INVALIDO', 409, format('La misión está %s, no en validación.', v_m->>'estado'));
    END IF;
    v_nuevo := CASE v_decision WHEN 'APROBADA' THEN 'CUMPLIDA' WHEN 'RECHAZADA' THEN 'NO_CUMPLIDA' ELSE 'EN_CURSO' END;

    INSERT INTO mis.validacion (asignacion_id, validador_id, decision, motivo, decidida_en)
    VALUES ((v_m->>'asignacion_id')::uuid, v_usuario, v_decision, req->>'motivo', (req->>'ahora')::timestamptz);
    UPDATE mis.mision_asignacion SET estado = v_nuevo WHERE asignacion_id = (v_m->>'asignacion_id')::uuid;

    IF v_decision = 'APROBADA' THEN
        v_regla := inc.regla_vigente('MISION_PUNTOS', kpi.periodo_de(v_hoy));
        v_puntos := COALESCE((v_regla->'p'->>(v_m->>'codigo'))::integer, (v_m->>'puntos_base')::integer);
        INSERT INTO inc.libro_puntos (idempotency_key, analista_id, periodo_id, origen, origen_id, puntos, estado,
                                      disponible_desde, regla_version_id, creado_en)
        VALUES ('MISION:' || (v_m->>'asignacion_id'), (v_m->>'analista_id')::uuid, kpi.periodo_de(v_hoy), 'MISION',
                v_m->>'asignacion_id', v_puntos, CASE WHEN v_madura > 0 THEN 'PENDIENTE' ELSE 'VALIDADO' END,
                v_hoy + v_madura, (v_regla->>'id')::integer, (req->>'ahora')::timestamptz)
        ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    PERFORM aud.registrar_bitacora(req, 'MISION_' || v_decision, 'mis.mision_asignacion', v_m->>'asignacion_id',
        json_build_object('estado', v_m->>'estado'), json_build_object('estado', v_nuevo, 'puntos', v_puntos));
    RETURN json_build_object('asignacion_id', v_m->>'asignacion_id', 'estado', v_nuevo, 'puntos', v_puntos);
END
$function$;
