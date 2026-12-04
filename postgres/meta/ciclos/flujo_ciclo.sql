-- Transiciones del ciclo: la jefatura lo envía, Gerencia lo aprueba o devuelve y luego lo publica.

-- Jefatura envía el ciclo revisado a Gerencia (req: usuario_id, hoy, ahora, ip, id).
-- Exige todas las metas revisadas y los bonos Retadora dentro del presupuesto (RN-10).
CREATE OR REPLACE FUNCTION meta.enviar_ciclo(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_ciclo   json := meta.ciclo_por_id((req->>'id')::integer, TRUE);
    v_resumen json;
BEGIN
    PERFORM org.exigir_jefatura((req->>'usuario_id')::uuid, (v_ciclo->>'agencia_id')::integer, (req->>'hoy')::date);
    IF v_ciclo->>'estado' NOT IN ('PROPUESTO', 'EN_REVISION') THEN
        PERFORM aud.fallar('CICLO_NO_EDITABLE', 409, format('El ciclo está %s.', v_ciclo->>'estado'));
    END IF;
    v_resumen := meta.resumen_ciclo((v_ciclo->>'ciclo_id')::integer)->'resumen';
    IF json_array_length(v_resumen->'pendientes') > 0 THEN
        PERFORM aud.fallar('OFERTAS_PENDIENTES', 409, format('Faltan revisar las metas de: %s.',
            (SELECT string_agg(x, ', ') FROM json_array_elements_text(v_resumen->'pendientes') x)));
    END IF;
    IF (v_resumen->>'rn10_ok')::boolean IS FALSE THEN
        PERFORM aud.fallar('PRESUPUESTO_INSUFICIENTE', 409, format('Los bonos de la Segura suman S/ %s y el presupuesto es S/ %s (RN-10).',
            replace(to_char((v_resumen->>'bonos_retadora')::numeric, 'FM999G999G999'), ',', '.'),
            replace(to_char((v_resumen->'presupuesto'->>'monto_asignado')::numeric, 'FM999G999G999'), ',', '.')));
    END IF;

    UPDATE meta.ciclo SET estado = 'ENVIADO_GERENCIA' WHERE ciclo_id = (v_ciclo->>'ciclo_id')::integer;
    PERFORM meta.registrar_aprobacion(req, json_build_object('objeto_tipo', 'CICLO', 'objeto_id', v_ciclo->>'ciclo_id',
        'etapa', 'REVISION', 'rol', 'JEFATURA', 'decision', 'APROBADO'));
    PERFORM aud.registrar_bitacora(req, 'ENVIAR_GERENCIA', 'meta.ciclo', v_ciclo->>'ciclo_id',
        json_build_object('estado', v_ciclo->>'estado'), json_build_object('estado', 'ENVIADO_GERENCIA'));
    RETURN json_build_object('ciclo_id', (v_ciclo->>'ciclo_id')::integer, 'estado', 'ENVIADO_GERENCIA', 'resumen', v_resumen);
END
$function$;

-- Gerencia aprueba (reserva el presupuesto de bonos) o devuelve el ciclo
-- (req: usuario_id, hoy, ahora, ip, id, decision APROBADO|DEVUELTO, motivo?).
CREATE OR REPLACE FUNCTION meta.decidir_ciclo(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_ciclo    json := meta.ciclo_por_id((req->>'id')::integer, TRUE);
    v_decision text := req->>'decision';
    v_nuevo    text := 'EN_REVISION';
    v_resumen  json;
BEGIN
    IF v_decision = 'DEVUELTO' AND NULLIF(trim(req->>'motivo'), '') IS NULL THEN
        PERFORM aud.fallar('MOTIVO_REQUERIDO', 422, 'Explica por qué devuelves el ciclo.');
    END IF;
    IF v_ciclo->>'estado' <> 'ENVIADO_GERENCIA' THEN
        PERFORM aud.fallar('ESTADO_INVALIDO', 409, format('El ciclo está %s, no enviado a Gerencia.', v_ciclo->>'estado'));
    END IF;
    IF v_decision = 'APROBADO' THEN
        v_resumen := meta.resumen_ciclo((v_ciclo->>'ciclo_id')::integer)->'resumen';
        IF v_ciclo->>'presupuesto_id' IS NOT NULL THEN
            UPDATE inc.presupuesto SET monto_reservado = (v_resumen->>'bonos_retadora')::numeric
            WHERE presupuesto_id = (v_ciclo->>'presupuesto_id')::integer;
        END IF;
        v_nuevo := 'APROBADO';
    END IF;

    UPDATE meta.ciclo SET estado = v_nuevo WHERE ciclo_id = (v_ciclo->>'ciclo_id')::integer;
    PERFORM meta.registrar_aprobacion(req, json_build_object('objeto_tipo', 'CICLO', 'objeto_id', v_ciclo->>'ciclo_id',
        'etapa', 'APROBACION', 'rol', 'GERENCIA', 'decision', v_decision, 'motivo', req->>'motivo'));
    PERFORM aud.registrar_bitacora(req, 'CICLO_' || v_decision, 'meta.ciclo', v_ciclo->>'ciclo_id',
        json_build_object('estado', v_ciclo->>'estado'), json_build_object('estado', v_nuevo));
    RETURN json_build_object('ciclo_id', (v_ciclo->>'ciclo_id')::integer, 'estado', v_nuevo);
END
$function$;

-- Publica las metas para que los analistas las vean (req: usuario_id, ahora, ip, id).
CREATE OR REPLACE FUNCTION meta.publicar_ciclo(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_ciclo json := meta.ciclo_por_id((req->>'id')::integer, TRUE);
BEGIN
    IF v_ciclo->>'estado' <> 'APROBADO' THEN
        PERFORM aud.fallar('ESTADO_INVALIDO', 409, format('Solo se publica un ciclo APROBADO (está %s).', v_ciclo->>'estado'));
    END IF;
    UPDATE meta.ciclo SET estado = 'PUBLICADO' WHERE ciclo_id = (v_ciclo->>'ciclo_id')::integer;
    PERFORM aud.registrar_bitacora(req, 'PUBLICAR', 'meta.ciclo', v_ciclo->>'ciclo_id',
        json_build_object('estado', v_ciclo->>'estado'), json_build_object('estado', 'PUBLICADO'));
    RETURN json_build_object('ciclo_id', (v_ciclo->>'ciclo_id')::integer, 'estado', 'PUBLICADO');
END
$function$;

-- Liquidación del ciclo con la regla aplicada a cada analista (req: usuario_id, hoy, id).
CREATE OR REPLACE FUNCTION meta.get_liquidacion(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_ciclo json := meta.ciclo_por_id((req->>'id')::integer);
    l       record;
    v_det   json;
BEGIN
    PERFORM meta.exigir_ver_ciclo((req->>'usuario_id')::uuid, (v_ciclo->>'agencia_id')::integer, (req->>'hoy')::date);
    SELECT liquidacion_id, estado, calculada_en, regla_version_id INTO l
    FROM meta.liquidacion WHERE ciclo_id = (v_ciclo->>'ciclo_id')::integer;
    IF l.liquidacion_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La liquidación de este ciclo no existe.');
    END IF;
    SELECT json_agg(t ORDER BY t.analista) INTO v_det
    FROM (
        SELECT d.analista_id, u.nombres || ' ' || u.apellidos AS analista, d.colocado_final::float8, d.mora_final::float8,
               d.cumple_segura, d.cumple_retadora, d.comprometido, d.tramo_ambiciosa, d.bloqueado_por_calidad,
               d.bono_soles::float8, d.puntos, d.regla_aplicada
        FROM meta.liquidacion_detalle d JOIN org.usuario u ON u.usuario_id = d.analista_id
        WHERE d.liquidacion_id = l.liquidacion_id
    ) t;
    RETURN json_build_object('ciclo', v_ciclo, 'liquidacion', row_to_json(l),
        'total_bonos', (SELECT COALESCE(sum((x->>'bono_soles')::numeric), 0) FROM json_array_elements(COALESCE(v_det, '[]')) x),
        'detalle', COALESCE(v_det, '[]'::json));
END
$function$;
