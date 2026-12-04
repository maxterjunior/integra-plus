-- La jefatura aprueba, ajusta o devuelve una meta propuesta.
-- RN-09: ajuste de hasta ±ajuste_jefatura_max del monto propuesto y con motivo.
-- RN-01: nunca bajo la línea base; se recalcula la probabilidad y se avisa si sale de la banda del nivel.
-- req: usuario_id, hoy, ahora, ip, id (oferta), decision (APROBADO|AJUSTADO|DEVUELTO), monto?, motivo?
CREATE OR REPLACE FUNCTION meta.save_revision_oferta(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_decision text := req->>'decision';
    v_monto    numeric := (req->>'monto')::numeric;
    v_motivo   text := NULLIF(trim(req->>'motivo'), '');
    o          record;
    c          record;
    v_regla    json;
    v_antes    json;
    v_despues  json;
    v_ajuste   numeric;
    v_prob     numeric;
    v_banda    json;
    v_montos   jsonb;
    v_bonos    json;
    v_avisos   text[] := '{}';
    v_nueva    json;
BEGIN
    SELECT oferta_id, ciclo_id, analista_id, nivel_meta, monto_propuesto, monto_vigente, probabilidad, linea_base, percentiles
    INTO o FROM meta.oferta WHERE oferta_id = (req->>'id')::uuid FOR UPDATE;
    IF o.oferta_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La oferta no existe.');
    END IF;
    SELECT ciclo_id, agencia_id, periodo_id, estado INTO c FROM meta.ciclo WHERE ciclo_id = o.ciclo_id FOR UPDATE;
    PERFORM org.exigir_jefatura(v_usuario, c.agencia_id, v_hoy);
    IF c.estado NOT IN ('PROPUESTO', 'EN_REVISION') THEN
        PERFORM aud.fallar('CICLO_NO_EDITABLE', 409, format('El ciclo está %s: ya no se pueden revisar metas.', c.estado));
    END IF;
    IF v_decision <> 'APROBADO' AND v_motivo IS NULL THEN
        PERFORM aud.fallar('MOTIVO_REQUERIDO', 422, 'Explica el motivo del ajuste o la devolución.');
    END IF;
    IF c.estado = 'PROPUESTO' THEN
        UPDATE meta.ciclo SET estado = 'EN_REVISION' WHERE ciclo_id = c.ciclo_id;
    END IF;

    v_regla := inc.regla_vigente('MI_META', c.periodo_id);
    v_antes := json_build_object('monto', o.monto_vigente, 'probabilidad', o.probabilidad);
    v_despues := v_antes;

    IF v_decision = 'AJUSTADO' THEN
        IF v_monto IS NULL THEN
            PERFORM aud.fallar('MONTO_REQUERIDO', 422, 'Indica el monto ajustado.');
        END IF;
        v_ajuste := v_monto / o.monto_propuesto - 1;
        IF abs(v_ajuste) > (v_regla->'p'->>'ajuste_jefatura_max')::numeric + 1e-9 THEN
            PERFORM aud.fallar('RN-09', 422, format('La jefatura puede ajustar hasta ±%s%% del monto propuesto (S/ %s).',
                round((v_regla->'p'->>'ajuste_jefatura_max')::numeric * 100),
                replace(to_char(o.monto_propuesto, 'FM999G999G999'), ',', '.')));
        END IF;
        IF v_monto < o.linea_base THEN
            PERFORM aud.fallar('RN-01', 422, format('La meta no puede bajar de la línea base (S/ %s).',
                replace(to_char(o.linea_base, 'FM999G999G999'), ',', '.')));
        END IF;

        SELECT jsonb_object_agg(nivel_meta, monto_vigente) INTO v_montos
        FROM meta.oferta WHERE ciclo_id = o.ciclo_id AND analista_id = o.analista_id;
        v_montos := v_montos || jsonb_build_object(o.nivel_meta, v_monto);
        IF NOT ((v_montos->>'SEGURA')::numeric < (v_montos->>'RETADORA')::numeric
                AND (v_montos->>'RETADORA')::numeric < (v_montos->>'AMBICIOSA')::numeric) THEN
            PERFORM aud.fallar('ORDEN_METAS', 422, 'La Segura debe quedar sobre su piso y bajo la Retadora.');
        END IF;

        v_prob := round(meta.prob_desplazada(o.probabilidad::float8, o.monto_vigente::float8, v_monto::float8,
                                             meta.sd_desde(o.percentiles, o.monto_vigente::float8))::numeric, 4);
        v_banda := v_regla->'p'->lower(o.nivel_meta)->'prob';
        IF v_prob < (v_banda->>0)::numeric OR v_prob > (v_banda->>1)::numeric THEN
            v_avisos := array_append(v_avisos, format(
                'Con este monto la probabilidad queda en %s%%, fuera de la banda %s–%s%% de la meta %s (RN-01). Quedará registrado en la revisión.',
                round(v_prob * 100), round((v_banda->>0)::numeric * 100), round((v_banda->>1)::numeric * 100), o.nivel_meta));
        END IF;

        UPDATE meta.oferta SET monto_vigente = v_monto, probabilidad = v_prob, version = version + 1
        WHERE oferta_id = o.oferta_id;
        v_bonos := meta.bonos_de((v_montos->>'RETADORA')::numeric, (v_montos->>'AMBICIOSA')::numeric, v_regla->'p');
        UPDATE meta.oferta SET bono_soles = CASE nivel_meta
                WHEN 'RETADORA' THEN (v_bonos->>'bono_retadora')::numeric
                WHEN 'AMBICIOSA' THEN (v_bonos->>'bono_ambiciosa')::numeric ELSE bono_soles END
        WHERE ciclo_id = o.ciclo_id AND analista_id = o.analista_id;
        v_despues := json_build_object('monto', v_monto, 'probabilidad', v_prob);
    END IF;

    PERFORM meta.registrar_aprobacion(req, json_build_object(
        'objeto_tipo', 'OFERTA', 'objeto_id', o.oferta_id, 'etapa', 'REVISION', 'rol', 'JEFATURA',
        'decision', v_decision, 'antes', v_antes, 'despues', v_despues, 'ajuste_pct', v_ajuste, 'motivo', v_motivo));
    PERFORM aud.registrar_bitacora(req, 'REVISION_' || v_decision, 'meta.oferta', o.oferta_id::text, v_antes, v_despues);

    SELECT json_build_object('oferta_id', oferta_id, 'nivel_meta', nivel_meta, 'monto_propuesto', monto_propuesto::float8,
               'monto_vigente', monto_vigente::float8, 'probabilidad', probabilidad::float8, 'bono_soles', bono_soles::float8,
               'version', version)
    INTO v_nueva FROM meta.oferta WHERE oferta_id = o.oferta_id;
    RETURN json_build_object('oferta', v_nueva, 'decision', v_decision, 'ajuste_pct', v_ajuste, 'advertencias', to_json(v_avisos));
END
$function$;
