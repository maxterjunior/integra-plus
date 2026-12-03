-- Compromisos con la Ambiciosa visibles para la jefatura o Gerencia (req: usuario_id, hoy, estado?).
CREATE OR REPLACE FUNCTION meta.get_compromisos(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_vis   integer[] := org.agencias_visibles((req->>'usuario_id')::uuid, (req->>'hoy')::date);
    result1 json;
BEGIN
    SELECT json_agg(t ORDER BY t.solicitado_en DESC) INTO result1
    FROM (
        SELECT k.compromiso_id, k.estado, k.solicitado_en, k.decidido_en, k.motivo_rechazo,
               u.nombres || ' ' || u.apellidos AS analista, c.periodo_id, c.agencia_id,
               o.monto_vigente::float8 AS monto_ambiciosa, o.probabilidad::float8
        FROM meta.compromiso_ambiciosa k
        JOIN meta.oferta o USING (oferta_id)
        JOIN meta.ciclo c USING (ciclo_id)
        JOIN org.usuario u ON u.usuario_id = k.analista_id
        WHERE (req->>'estado' IS NULL OR k.estado = req->>'estado')
          AND (v_vis IS NULL OR c.agencia_id = ANY (v_vis))
        ORDER BY k.solicitado_en DESC LIMIT 200
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;

-- La jefatura confirma (reserva el extra en el presupuesto, RN-10) o rechaza un compromiso dentro del plazo.
-- req: usuario_id, hoy, ahora, ip, id, decision CONFIRMADO|RECHAZADO, motivo?
CREATE OR REPLACE FUNCTION meta.decidir_compromiso(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_decision text := req->>'decision';
    v_ahora    timestamptz := (req->>'ahora')::timestamptz;
    k          record;
    v_regla    json;
    v_extra    numeric;
BEGIN
    IF v_decision = 'RECHAZADO' AND NULLIF(trim(req->>'motivo'), '') IS NULL THEN
        PERFORM aud.fallar('MOTIVO_REQUERIDO', 422, 'Explica por qué rechazas el compromiso.');
    END IF;
    SELECT k2.compromiso_id, k2.estado, k2.solicitado_en, k2.analista_id, c.agencia_id, c.periodo_id, c.presupuesto_id, c.ciclo_id
    INTO k
    FROM meta.compromiso_ambiciosa k2 JOIN meta.oferta o USING (oferta_id) JOIN meta.ciclo c USING (ciclo_id)
    WHERE k2.compromiso_id = (req->>'id')::uuid
    FOR UPDATE OF k2;
    IF k.compromiso_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El compromiso no existe.');
    END IF;
    PERFORM org.exigir_jefatura((req->>'usuario_id')::uuid, k.agencia_id, (req->>'hoy')::date);
    IF k.estado <> 'PENDIENTE' THEN
        PERFORM aud.fallar('YA_DECIDIDO', 409, format('El compromiso ya está %s.', k.estado));
    END IF;

    v_regla := inc.regla_vigente('MI_META', k.periodo_id);
    IF v_ahora - k.solicitado_en > make_interval(hours => (v_regla->'p'->>'confirmacion_horas')::integer) THEN
        -- el vencimiento debe quedar grabado aunque la llamada termine en error: se devuelve en vez de fallar
        UPDATE meta.compromiso_ambiciosa SET estado = 'VENCIDO' WHERE compromiso_id = k.compromiso_id;
        RETURN json_build_object('compromiso_id', k.compromiso_id, 'estado', 'VENCIDO',
            'error', format('Pasaron más de %s horas: el compromiso venció.', v_regla->'p'->>'confirmacion_horas'));
    END IF;

    IF v_decision = 'CONFIRMADO' THEN
        SELECT sum(bono_soles) FILTER (WHERE nivel_meta = 'AMBICIOSA') - sum(bono_soles) FILTER (WHERE nivel_meta = 'RETADORA')
        INTO v_extra
        FROM meta.oferta WHERE ciclo_id = k.ciclo_id AND analista_id = k.analista_id;
        IF k.presupuesto_id IS NOT NULL AND v_extra > 0 THEN
            UPDATE inc.presupuesto SET monto_reservado = monto_reservado + v_extra WHERE presupuesto_id = k.presupuesto_id;
        END IF;
    END IF;

    UPDATE meta.compromiso_ambiciosa
    SET estado = v_decision, decidido_por = (req->>'usuario_id')::uuid, decidido_en = v_ahora,
        motivo_rechazo = NULLIF(req->>'motivo', '')
    WHERE compromiso_id = k.compromiso_id;
    PERFORM meta.registrar_aprobacion(req, json_build_object('objeto_tipo', 'COMPROMISO', 'objeto_id', k.compromiso_id,
        'etapa', 'CONFIRMACION', 'rol', 'JEFATURA',
        'decision', CASE WHEN v_decision = 'CONFIRMADO' THEN 'APROBADO' ELSE 'RECHAZADO' END, 'motivo', req->>'motivo'));
    PERFORM aud.registrar_bitacora(req, 'COMPROMISO_' || v_decision, 'meta.compromiso_ambiciosa', k.compromiso_id::text,
        json_build_object('estado', 'PENDIENTE'), json_build_object('estado', v_decision));
    RETURN json_build_object('compromiso_id', k.compromiso_id, 'estado', v_decision);
END
$function$;
