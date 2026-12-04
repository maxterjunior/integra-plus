-- Aprendizaje: Academia Caja360. Microcursos de 3 pasos (caso real, técnica clave y reto) que dan puntos
-- (origen APRENDIZAJE, regla DESARROLLO). Los niveles de la academia (mis.curso_nivel) salen de los puntos de
-- aprendizaje acumulados y desbloquean los cursos de su nivel.
-- En la demo el analista hace el reto en la app; en producción el evento podría llegar del LMS de la Caja
-- (la misma función serviría de integración: es idempotente por analista y curso).

-- Puntos de aprendizaje acumulados y nivel de la academia del analista. Auxiliar: la usan get_cursos y el registro.
CREATE OR REPLACE FUNCTION mis.academia_de(p_analista uuid)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    WITH pts AS (
        SELECT COALESCE(sum(puntos), 0)::integer AS puntos
        FROM inc.libro_puntos
        WHERE analista_id = p_analista AND origen = 'APRENDIZAJE' AND estado <> 'REVERTIDO'
    ), actual AS (
        SELECT n.* FROM mis.curso_nivel n, pts WHERE n.puntos_min <= pts.puntos ORDER BY n.nivel DESC LIMIT 1
    )
    SELECT json_build_object(
        'puntos', pts.puntos,
        'nivel', COALESCE((SELECT row_to_json(a) FROM actual a),
                          json_build_object('nivel', 1, 'nombre', 'Base', 'puntos_min', 0, 'desbloquea', NULL)),
        'siguiente', (SELECT row_to_json(n) FROM mis.curso_nivel n
                      WHERE n.nivel > COALESCE((SELECT nivel FROM actual), 1) ORDER BY n.nivel LIMIT 1),
        'niveles', (SELECT COALESCE(json_agg(row_to_json(n) ORDER BY n.nivel), '[]'::json) FROM mis.curso_nivel n)
    )
    FROM pts;
$function$;

-- Días seguidos con al menos un curso completado (hora de Lima), hasta hoy o ayer.
CREATE OR REPLACE FUNCTION mis.racha_cursos(p_analista uuid, p_hoy date)
RETURNS integer
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v_dias date[];
    v_dia  date := p_hoy;
    v_n    integer := 0;
BEGIN
    SELECT array_agg(DISTINCT (completado_en AT TIME ZONE 'America/Lima')::date) INTO v_dias
    FROM mis.curso_completado WHERE analista_id = p_analista AND (completado_en AT TIME ZONE 'America/Lima')::date <= p_hoy;
    IF v_dias IS NULL THEN RETURN 0; END IF;
    IF NOT v_dia = ANY (v_dias) THEN v_dia := p_hoy - 1; END IF;   -- la racha sigue viva si hoy aún no estudia
    WHILE v_dia = ANY (v_dias) LOOP
        v_n := v_n + 1;
        v_dia := v_dia - 1;
    END LOOP;
    RETURN v_n;
END
$function$;

-- Academia (puntos, nivel, racha) y catálogo con lo que completó el analista y lo que le queda del tope del mes
-- (req: usuario_id, hoy).
CREATE OR REPLACE FUNCTION mis.get_cursos(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_periodo  integer := kpi.periodo_de(v_hoy);
    v_regla    json := inc.regla_desarrollo(v_periodo)->'p'->'aprendizaje';
    v_academia json := mis.academia_de(v_usuario);
    v_nivel    integer := (v_academia->'nivel'->>'nivel')::integer;
BEGIN
    RETURN json_build_object(
        'regla', v_regla,
        'mes', inc.desarrollo_del_mes(v_usuario, v_periodo),
        'academia', v_academia::jsonb || jsonb_build_object('racha_dias', mis.racha_cursos(v_usuario, v_hoy)),
        'cursos', (SELECT COALESCE(json_agg(json_build_object(
                       'curso_id', c.curso_id, 'codigo', c.codigo, 'nombre', c.nombre, 'tipo', c.tipo, 'tema', c.tema,
                       'categoria', c.categoria, 'nivel', c.nivel, 'minutos', c.minutos, 'descripcion', c.descripcion,
                       'resumen', c.resumen, 'contenido', c.contenido,
                       'puntos', COALESCE(c.puntos, CASE c.tipo WHEN 'CURSO' THEN (v_regla->>'puntos_curso')::integer
                                                                ELSE (v_regla->>'puntos_minicurso')::integer END),
                       'bloqueado', c.nivel > v_nivel,
                       'completado_en', cc.completado_en,
                       'puntos_ganados', lp.puntos)
                     ORDER BY c.nivel, c.curso_id), '[]'::json)
                   FROM mis.curso c
                   LEFT JOIN mis.curso_completado cc ON cc.curso_id = c.curso_id AND cc.analista_id = v_usuario
                   LEFT JOIN inc.libro_puntos lp ON lp.movimiento_id = cc.movimiento_id
                   WHERE c.activo));
END
$function$;

-- Registra un curso completado (req: usuario_id, hoy, ahora, ip, curso_id, respuesta?). El curso debe estar
-- desbloqueado y, si tiene reto, la respuesta (índice de la opción) debe ser la correcta.
-- Da puntos si no pasó el tope del mes y devuelve si el analista subió de nivel en la academia.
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
    v_antes   json;
    v_despues json;
    v_puntos  integer;
    v_mov     bigint;
    v_motivo  text;
    v_resp    integer := (req->>'respuesta')::integer;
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
    v_antes := mis.academia_de(v_usuario);
    IF c.nivel > (v_antes->'nivel'->>'nivel')::integer THEN
        PERFORM aud.fallar('NIVEL_INSUFICIENTE', 422, format('Este curso se desbloquea en el Nivel %s de la academia.', c.nivel));
    END IF;
    IF c.contenido ? 'opciones' AND (v_resp IS NULL OR NOT COALESCE((c.contenido->'opciones'->v_resp->>'ok')::boolean, false)) THEN
        PERFORM aud.fallar('RESPUESTA_INCORRECTA', 422, 'Responde bien el reto para completar el curso.');
    END IF;

    v_puntos := COALESCE(c.puntos, CASE c.tipo WHEN 'CURSO' THEN (v_regla->'p'->'aprendizaje'->>'puntos_curso')::integer
                                                ELSE (v_regla->'p'->'aprendizaje'->>'puntos_minicurso')::integer END);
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
    v_despues := mis.academia_de(v_usuario);
    RETURN json_build_object(
        'curso_id', c.curso_id, 'puntos', CASE WHEN v_mov IS NULL THEN 0 ELSE v_puntos END, 'motivo', v_motivo,
        'puntos_academia', (v_despues->>'puntos')::integer,
        'nuevo_nivel', CASE WHEN (v_despues->'nivel'->>'nivel')::integer > (v_antes->'nivel'->>'nivel')::integer
                            THEN v_despues->'nivel' END);
END
$function$;
