-- Aprendizaje: cursos y minicursos que dan puntos (origen APRENDIZAJE, regla DESARROLLO).
-- En la demo el analista marca el curso como completado; en producción ese evento llegaría del LMS de la Caja
-- (la misma función serviría de integración: es idempotente por analista y curso).

-- Catálogo con lo que completó el analista y lo que le queda del tope del mes (req: usuario_id, hoy).
CREATE OR REPLACE FUNCTION mis.get_cursos(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_periodo integer := kpi.periodo_de((req->>'hoy')::date);
    v_regla   json := inc.regla_desarrollo(v_periodo)->'p'->'aprendizaje';
BEGIN
    RETURN json_build_object(
        'regla', v_regla,
        'mes', inc.desarrollo_del_mes(v_usuario, v_periodo),
        'cursos', (SELECT COALESCE(json_agg(json_build_object(
                       'curso_id', c.curso_id, 'codigo', c.codigo, 'nombre', c.nombre, 'tipo', c.tipo, 'tema', c.tema,
                       'minutos', c.minutos, 'descripcion', c.descripcion,
                       'puntos', CASE c.tipo WHEN 'CURSO' THEN (v_regla->>'puntos_curso')::integer
                                             ELSE (v_regla->>'puntos_minicurso')::integer END,
                       'completado_en', cc.completado_en,
                       'puntos_ganados', lp.puntos)
                     ORDER BY cc.completado_en IS NOT NULL, c.tipo DESC, c.nombre), '[]'::json)
                   FROM mis.curso c
                   LEFT JOIN mis.curso_completado cc ON cc.curso_id = c.curso_id AND cc.analista_id = v_usuario
                   LEFT JOIN inc.libro_puntos lp ON lp.movimiento_id = cc.movimiento_id
                   WHERE c.activo));
END
$function$;

-- Registra un curso completado (req: usuario_id, hoy, ahora, ip, curso_id). Da puntos si no pasó el tope del mes.
CREATE OR REPLACE FUNCTION mis.save_curso_completado(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_periodo integer := kpi.periodo_de(v_hoy);
    v_regla   json := inc.regla_desarrollo(v_periodo);
    c         mis.curso;
    v_puntos  integer;
    v_mov     bigint;
    v_motivo  text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM org.analista WHERE analista_id = v_usuario) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo los analistas registran cursos.');
    END IF;
    SELECT * INTO c FROM mis.curso WHERE curso_id = (req->>'curso_id')::integer AND activo;
    IF c.curso_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'El curso no existe.');
    END IF;
    IF EXISTS (SELECT 1 FROM mis.curso_completado WHERE analista_id = v_usuario AND curso_id = c.curso_id) THEN
        PERFORM aud.fallar('DUPLICADO', 409, 'Ya registraste este curso.');
    END IF;

    v_puntos := CASE c.tipo WHEN 'CURSO' THEN (v_regla->'p'->'aprendizaje'->>'puntos_curso')::integer
                            ELSE (v_regla->'p'->'aprendizaje'->>'puntos_minicurso')::integer END;
    IF (SELECT count(*) FROM inc.libro_puntos WHERE analista_id = v_usuario AND periodo_id = v_periodo
          AND origen = 'APRENDIZAJE' AND estado <> 'REVERTIDO') >= (v_regla->'p'->'aprendizaje'->>'tope_mes')::integer THEN
        v_motivo := 'Llegaste al tope de cursos con puntos de este mes: queda registrado, sin puntos.';
    ELSE
        INSERT INTO inc.libro_puntos (idempotency_key, analista_id, periodo_id, origen, origen_id, puntos, estado,
                                      disponible_desde, regla_version_id, creado_en)
        VALUES ('CURSO:' || c.curso_id || ':' || v_usuario, v_usuario, v_periodo, 'APRENDIZAJE', c.codigo, v_puntos,
                'VALIDADO', v_hoy, (v_regla->>'id')::integer, (req->>'ahora')::timestamptz)
        RETURNING movimiento_id INTO v_mov;
    END IF;

    INSERT INTO mis.curso_completado (analista_id, curso_id, completado_en, movimiento_id)
    VALUES (v_usuario, c.curso_id, (req->>'ahora')::timestamptz, v_mov);
    PERFORM aud.registrar_bitacora(req, 'CURSO_COMPLETADO', 'mis.curso', c.codigo, NULL,
                                   json_build_object('puntos', CASE WHEN v_mov IS NULL THEN 0 ELSE v_puntos END));
    RETURN json_build_object('curso_id', c.curso_id, 'puntos', CASE WHEN v_mov IS NULL THEN 0 ELSE v_puntos END, 'motivo', v_motivo);
END
$function$;
