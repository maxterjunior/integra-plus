-- Modo Coyuntura: eventos, detalle y decisiones (validar, activar, descartar).

CREATE OR REPLACE FUNCTION coy.get_eventos(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    result1 json;
BEGIN
    SELECT json_agg(t ORDER BY t.fecha_inicio DESC) INTO result1
    FROM (
        SELECT e.evento_id, e.nombre, e.estado, e.fecha_inicio, e.fecha_fin, e.creado_en, an.nombre AS analogo,
               (SELECT COALESCE(json_agg(json_build_object('agencia_id', ea.agencia_id, 'agencia', a.nombre,
                        'factor', ea.factor_aplicado::float8, 'meta_antes', ea.meta_antes::float8,
                        'meta_despues', ea.meta_despues::float8)), '[]'::json)
                FROM coy.evento_agencia ea JOIN org.agencia a USING (agencia_id) WHERE ea.evento_id = e.evento_id) AS agencias
        FROM coy.evento e LEFT JOIN coy.evento_analogo an USING (analogo_id)
    ) t;
    RETURN COALESCE(result1, '[]'::json);
END
$function$;

-- Detalle: señales, análogos históricos (SBS), ajuste por agencia y clientes a cuidar.
-- El analista solo ve sus clientes; la jefatura, los de su agencia (req: usuario_id, hoy, id).
CREATE OR REPLACE FUNCTION coy.get_evento_by_id(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_inst    boolean := org.es_institucional(v_usuario, v_hoy);
    v_jefe    integer[] := org.agencias_jefatura(v_usuario, v_hoy);
    v_ev      json;
BEGIN
    SELECT json_build_object('evento_id', e.evento_id, 'nombre', e.nombre, 'estado', e.estado, 'fecha_inicio', e.fecha_inicio,
               'fecha_fin', e.fecha_fin, 'evidencia', e.evidencia, 'creado_en', e.creado_en, 'analogo', an.nombre,
               'analogo_desde', an.fecha_ini, 'analogo_hasta', an.fecha_fin)
    INTO v_ev
    FROM coy.evento e LEFT JOIN coy.evento_analogo an USING (analogo_id) WHERE e.evento_id = (req->>'id')::uuid;
    IF v_ev IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El evento no existe.');
    END IF;

    RETURN json_build_object(
        'evento', v_ev,
        'senales', (SELECT COALESCE(json_agg(json_build_object('senal_id', s.senal_id, 'fuente', s.fuente, 'tipo', s.tipo,
                        'departamento', s.departamento, 'fecha', s.fecha, 'nivel', s.nivel, 'valor', s.valor::float8,
                        'url', s.url, 'payload', s.payload) ORDER BY s.fecha), '[]'::json)
                    FROM coy.evento_senal es JOIN coy.senal_externa s USING (senal_id) WHERE es.evento_id = (v_ev->>'evento_id')::uuid),
        'factores_historicos', (SELECT COALESCE(json_agg(json_build_object('zona_tipo', f.zona_tipo, 'sector', se.codigo,
                                    'sector_nombre', se.nombre, 'caida_colocacion', f.caida_colocacion::float8,
                                    'alza_mora', f.alza_mora::float8, 'analogo', an.nombre) ORDER BY an.fecha_ini, se.nombre), '[]'::json)
                                FROM coy.factor_shock f JOIN org.sector_economico se USING (sector_id)
                                JOIN coy.evento_analogo an USING (analogo_id)),
        'agencias', (SELECT COALESCE(json_agg(json_build_object('agencia_id', ea.agencia_id, 'agencia', a.nombre,
                         'factor_aplicado', ea.factor_aplicado::float8, 'meta_antes', ea.meta_antes::float8,
                         'meta_despues', ea.meta_despues::float8, 'ciclos_retorno', ea.ciclos_retorno)), '[]'::json)
                     FROM coy.evento_agencia ea JOIN org.agencia a USING (agencia_id) WHERE ea.evento_id = (v_ev->>'evento_id')::uuid),
        'clientes_priorizados', (SELECT COALESCE(json_agg(t ORDER BY t.score_riesgo DESC), '[]'::json) FROM (
            SELECT cp.cliente_id, c.codigo_hash, cp.analista_id, us.nombres || ' ' || us.apellidos AS analista,
                   cp.score_riesgo::float8, cp.accion_sugerida, se.nombre AS sector
            FROM coy.cliente_priorizado cp
            JOIN core.cliente c USING (cliente_id)
            LEFT JOIN org.sector_economico se ON se.sector_id = c.sector_id
            JOIN org.analista an ON an.analista_id = cp.analista_id
            JOIN org.usuario us ON us.usuario_id = cp.analista_id
            WHERE cp.evento_id = (v_ev->>'evento_id')::uuid
              AND (v_inst OR an.agencia_id = ANY (v_jefe) OR (cardinality(v_jefe) = 0 AND cp.analista_id = v_usuario))
            ORDER BY cp.score_riesgo DESC LIMIT 200) t)
    );
END
$function$;

-- Jefatura de una agencia afectada VALIDA; Gerencia ACTIVA (ajusta metas de los ciclos del periodo del evento)
-- o DESCARTA (con motivo). req: usuario_id, hoy, ahora, ip, id, accion, motivo?
CREATE OR REPLACE FUNCTION coy.decidir_evento(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_accion  text := req->>'accion';
    e         record;
    a         record;
    v_nuevo   text;
    v_rol     text;
    v_ids     integer[];
    v_ajust   integer := 0;
BEGIN
    SELECT evento_id, estado, fecha_inicio, fecha_fin INTO e FROM coy.evento WHERE evento_id = (req->>'id')::uuid FOR UPDATE;
    IF e.evento_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El evento no existe.');
    END IF;

    IF v_accion = 'VALIDAR' THEN
        v_rol := 'JEFATURA';
        IF NOT EXISTS (SELECT 1 FROM coy.evento_agencia WHERE evento_id = e.evento_id
                       AND agencia_id = ANY (org.agencias_jefatura(v_usuario, v_hoy))) THEN
            PERFORM aud.fallar('PROHIBIDO', 403, 'Solo la jefatura de una agencia afectada valida el evento.');
        END IF;
        IF e.estado NOT IN ('ALERTA', 'PROPUESTO') THEN
            PERFORM aud.fallar('ESTADO_INVALIDO', 409, format('El evento está %s.', e.estado));
        END IF;
        v_nuevo := 'VALIDADO_JEFATURA';
    ELSIF v_accion = 'ACTIVAR' THEN
        v_rol := 'GERENCIA';
        IF NOT org.tiene_rol(v_usuario, v_hoy, 'GERENCIA') THEN
            PERFORM aud.fallar('PROHIBIDO', 403, 'Solo Gerencia activa el Modo Coyuntura.');
        END IF;
        IF e.estado <> 'VALIDADO_JEFATURA' THEN
            PERFORM aud.fallar('ESTADO_INVALIDO', 409, 'Primero la jefatura de la agencia afectada debe validar el evento.');
        END IF;
        v_nuevo := 'ACTIVO';
        FOR a IN SELECT agencia_id, factor_aplicado FROM coy.evento_agencia WHERE evento_id = e.evento_id LOOP
            WITH upd AS (
                UPDATE meta.ciclo
                SET meta_agencia = round(meta_agencia * a.factor_aplicado / 1000) * 1000, coyuntura_evento_id = e.evento_id
                WHERE agencia_id = a.agencia_id
                  AND periodo_id BETWEEN kpi.periodo_de(e.fecha_inicio) AND kpi.periodo_de(e.fecha_fin)
                  AND estado NOT IN ('CERRADO', 'LIQUIDADO') AND coyuntura_evento_id IS NULL
                RETURNING ciclo_id)
            SELECT array_agg(ciclo_id) INTO v_ids FROM upd;
            IF v_ids IS NOT NULL THEN
                v_ajust := v_ajust + cardinality(v_ids);
                UPDATE meta.oferta
                SET monto_vigente = round(monto_vigente * a.factor_aplicado / 1000) * 1000,
                    linea_base = floor(linea_base * a.factor_aplicado / 1000) * 1000,
                    version = version + 1
                WHERE ciclo_id = ANY (v_ids);
            END IF;
        END LOOP;
    ELSE
        v_rol := CASE WHEN org.tiene_rol(v_usuario, v_hoy, 'GERENCIA') THEN 'GERENCIA' ELSE 'JEFATURA' END;
        -- igual que al validar: una jefatura solo decide sobre eventos que afectan a su agencia
        IF v_rol = 'JEFATURA' AND NOT EXISTS (SELECT 1 FROM coy.evento_agencia WHERE evento_id = e.evento_id
                       AND agencia_id = ANY (org.agencias_jefatura(v_usuario, v_hoy))) THEN
            PERFORM aud.fallar('PROHIBIDO', 403, 'Solo la jefatura de una agencia afectada o Gerencia descarta el evento.');
        END IF;
        IF NULLIF(trim(req->>'motivo'), '') IS NULL THEN
            PERFORM aud.fallar('MOTIVO_REQUERIDO', 422, 'Explica por qué descartas el evento.');
        END IF;
        IF e.estado IN ('ACTIVO', 'EN_RETORNO', 'CERRADO', 'DESCARTADO') THEN
            PERFORM aud.fallar('ESTADO_INVALIDO', 409, format('El evento está %s: ya no se puede descartar.', e.estado));
        END IF;
        v_nuevo := 'DESCARTADO';
    END IF;

    UPDATE coy.evento SET estado = v_nuevo WHERE evento_id = e.evento_id;
    PERFORM meta.registrar_aprobacion(req, json_build_object('objeto_tipo', 'COYUNTURA', 'objeto_id', e.evento_id,
        'etapa', 'APROBACION', 'rol', v_rol, 'decision', CASE WHEN v_nuevo = 'DESCARTADO' THEN 'RECHAZADO' ELSE 'APROBADO' END,
        'motivo', req->>'motivo'));
    PERFORM aud.registrar_bitacora(req, 'COYUNTURA_' || v_accion, 'coy.evento', e.evento_id::text,
        json_build_object('estado', e.estado), json_build_object('estado', v_nuevo, 'ciclosAjustados', v_ajust));
    RETURN json_build_object('evento_id', e.evento_id, 'estado', v_nuevo, 'ciclos_ajustados', v_ajust);
END
$function$;
