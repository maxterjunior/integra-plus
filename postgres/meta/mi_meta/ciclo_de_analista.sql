-- Ciclo de la agencia del analista en un periodo (auxiliar). Corta con 404 si no existe.
CREATE OR REPLACE FUNCTION meta.ciclo_de_analista(p_analista uuid, p_periodo integer)
RETURNS json
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v json;
BEGIN
    SELECT json_build_object(
        'ciclo_id', c.ciclo_id, 'periodo_id', c.periodo_id, 'estado', c.estado,
        'meta_agencia', c.meta_agencia::float8, 'mora_max_agencia', c.mora_max_agencia::float8,
        'coyuntura_evento_id', c.coyuntura_evento_id, 'agencia_id', c.agencia_id, 'agencia', a.nombre,
        'fecha_ini', p.fecha_ini, 'fecha_fin', p.fecha_fin
    ) INTO v
    FROM org.analista an
    JOIN meta.ciclo c ON c.agencia_id = an.agencia_id AND c.periodo_id = p_periodo
    JOIN org.agencia a ON a.agencia_id = c.agencia_id
    JOIN kpi.periodo p ON p.periodo_id = c.periodo_id
    WHERE an.analista_id = p_analista;
    IF v IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, format('El ciclo %s de este analista no existe.', p_periodo));
    END IF;
    RETURN v;
END
$function$;

-- Ofertas del analista en un ciclo con sus factores (auxiliar).
CREATE OR REPLACE FUNCTION meta.ofertas_de(p_ciclo integer, p_analista uuid)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT COALESCE(json_agg(json_build_object(
        'oferta_id', o.oferta_id, 'nivel_meta', o.nivel_meta, 'obligatoria', o.obligatoria,
        'monto_propuesto', o.monto_propuesto::float8, 'monto_vigente', o.monto_vigente::float8,
        'mora_max', o.mora_max::float8, 'probabilidad', o.probabilidad::float8, 'linea_base', o.linea_base::float8,
        'bono_soles', o.bono_soles::float8, 'puntos', o.puntos, 'percentiles', o.percentiles, 'version', o.version,
        'factores', (SELECT COALESCE(json_agg(json_build_object('orden', f.orden, 'factor', f.factor,
                         'valor_texto', f.valor_texto, 'efecto_soles', f.efecto_soles::float8) ORDER BY f.orden), '[]'::json)
                     FROM meta.oferta_factor f WHERE f.oferta_id = o.oferta_id)
    ) ORDER BY o.monto_vigente), '[]'::json)
    FROM meta.oferta o WHERE o.ciclo_id = p_ciclo AND o.analista_id = p_analista;
$function$;

-- Último avance diario hasta hoy (auxiliar).
CREATE OR REPLACE FUNCTION meta.avance_de(p_ciclo integer, p_analista uuid, p_hoy date)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT json_build_object('fecha', fecha, 'colocado', colocado_verificado::float8, 'mora', mora_actual::float8,
                             'alertas_pendientes', alertas_pendientes)
    FROM meta.avance_diario
    WHERE ciclo_id = p_ciclo AND analista_id = p_analista AND fecha <= p_hoy
    ORDER BY fecha DESC LIMIT 1;
$function$;

-- Compromiso con la Ambiciosa en un ciclo (auxiliar).
CREATE OR REPLACE FUNCTION meta.compromiso_de(p_ciclo integer, p_analista uuid)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT json_build_object('compromiso_id', k.compromiso_id, 'estado', k.estado, 'solicitado_en', k.solicitado_en,
                             'decidido_en', k.decidido_en, 'motivo_rechazo', k.motivo_rechazo)
    FROM meta.compromiso_ambiciosa k JOIN meta.oferta o USING (oferta_id)
    WHERE o.ciclo_id = p_ciclo AND k.analista_id = p_analista;
$function$;
