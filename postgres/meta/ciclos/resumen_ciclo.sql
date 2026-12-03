-- Ofertas del ciclo con su última decisión de revisión y el resumen para la jefatura (auxiliar):
-- cobertura de la meta de agencia, bonos Retadora frente al presupuesto (RN-10) y analistas pendientes.
CREATE OR REPLACE FUNCTION meta.resumen_ciclo(p_ciclo integer)
RETURNS json
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v_ofertas json;
    v_meta    numeric;
    v_presup  json;
    v_suma    numeric;
    v_bonos   numeric;
BEGIN
    SELECT json_agg(t ORDER BY t.analista, t.monto_vigente) INTO v_ofertas
    FROM (
        SELECT o.oferta_id, o.analista_id, u.nombres || ' ' || u.apellidos AS analista, o.nivel_meta,
               o.monto_propuesto::float8, o.monto_vigente::float8, o.probabilidad::float8, o.linea_base::float8,
               o.bono_soles::float8, o.puntos, o.mora_max::float8, o.version,
               COALESCE(ult.decision, 'PENDIENTE') AS revision, ult.motivo AS motivo_revision
        FROM meta.oferta o
        JOIN org.usuario u ON u.usuario_id = o.analista_id
        LEFT JOIN LATERAL (SELECT decision, motivo FROM meta.aprobacion
                           WHERE objeto_tipo = 'OFERTA' AND etapa = 'REVISION' AND objeto_id = o.oferta_id::text
                           ORDER BY decidido_en DESC LIMIT 1) ult ON TRUE
        WHERE o.ciclo_id = p_ciclo
    ) t;

    SELECT c.meta_agencia,
           CASE WHEN p.presupuesto_id IS NULL THEN NULL ELSE json_build_object(
               'monto_asignado', p.monto_asignado::float8, 'monto_reservado', p.monto_reservado::float8,
               'monto_ejecutado', p.monto_ejecutado::float8) END
    INTO v_meta, v_presup
    FROM meta.ciclo c LEFT JOIN inc.presupuesto p USING (presupuesto_id) WHERE c.ciclo_id = p_ciclo;

    SELECT COALESCE(sum(monto_vigente), 0), COALESCE(sum(bono_soles), 0) INTO v_suma, v_bonos
    FROM meta.oferta WHERE ciclo_id = p_ciclo AND nivel_meta = 'RETADORA';

    RETURN json_build_object(
        'ofertas', COALESCE(v_ofertas, '[]'::json),
        'resumen', json_build_object(
            'analistas', (SELECT count(DISTINCT analista_id) FROM meta.oferta WHERE ciclo_id = p_ciclo),
            'suma_retadora', v_suma,
            'cobertura_meta_agencia', CASE WHEN v_meta > 0 THEN round(v_suma / v_meta, 3) END,
            'bonos_retadora', v_bonos,
            'presupuesto', v_presup,
            'rn10_ok', CASE WHEN v_presup IS NULL THEN NULL ELSE v_bonos <= (v_presup->>'monto_asignado')::numeric END,
            'pendientes', (SELECT COALESCE(json_agg(DISTINCT x->>'analista'), '[]'::json)
                           FROM json_array_elements(COALESCE(v_ofertas, '[]'::json)) x
                           WHERE x->>'revision' IN ('PENDIENTE', 'DEVUELTO'))
        ));
END
$function$;

-- Ciclo por id (auxiliar); con p_bloquear toma el lock de la fila para las transiciones de estado.
CREATE OR REPLACE FUNCTION meta.ciclo_por_id(p_ciclo integer, p_bloquear boolean DEFAULT FALSE)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v json;
BEGIN
    IF p_bloquear THEN
        PERFORM 1 FROM meta.ciclo WHERE ciclo_id = p_ciclo FOR UPDATE;
    END IF;
    SELECT json_build_object('ciclo_id', c.ciclo_id, 'agencia_id', c.agencia_id, 'agencia', a.nombre, 'periodo_id', c.periodo_id,
               'estado', c.estado, 'meta_agencia', c.meta_agencia::float8, 'mora_max_agencia', c.mora_max_agencia::float8,
               'presupuesto_id', c.presupuesto_id, 'coyuntura_evento_id', c.coyuntura_evento_id, 'regla_version_id', c.regla_version_id)
    INTO v
    FROM meta.ciclo c JOIN org.agencia a USING (agencia_id) WHERE c.ciclo_id = p_ciclo;
    IF v IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El ciclo no existe.');
    END IF;
    RETURN v;
END
$function$;

-- Solo la jefatura de la agencia o un rol institucional ven un ciclo (auxiliar).
CREATE OR REPLACE FUNCTION meta.exigir_ver_ciclo(p_usuario uuid, p_agencia integer, p_hoy date)
RETURNS void
LANGUAGE plpgsql STABLE
AS $function$
BEGIN
    IF NOT org.es_institucional(p_usuario, p_hoy) AND NOT (p_agencia = ANY (org.agencias_jefatura(p_usuario, p_hoy))) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo la jefatura de la agencia o Gerencia ven el ciclo.');
    END IF;
END
$function$;
