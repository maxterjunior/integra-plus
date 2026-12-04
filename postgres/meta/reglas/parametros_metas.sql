-- Mantenedor de Gerencia: cuántos puntos aporta cada criterio de las metas (lo que proyecta el simulador
-- "Tu yo del futuro"). Edita solo los campos de puntos de dos reglas versionadas de inc.regla_version:
--   MI_META     puntos por cumplir la Segura y la Retadora, extra de los tramos, y puntos por cada renovación,
--               nuevo desembolso y cliente recuperado (este último también suma un monto promedio a la meta)
--   DESARROLLO  puntos por colaborar (buzón de dudas) y por aprender (cursos y minicursos), con sus topes del mes
-- El resto de cada regla (tramos, % de bono, mora máxima…) no se toca: se copia tal cual a la versión nueva.

-- Valores por defecto de los criterios que la versión 1 de MI_META no traía: así el simulador y el mantenedor
-- funcionan sobre una base cargada antes de este cambio. Lo que diga la regla manda.
CREATE OR REPLACE FUNCTION meta.con_criterios(p jsonb)
RETURNS jsonb
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT '{"puntos_renovacion": 15, "puntos_nuevo": 25, "puntos_recuperado": 40, "monto_recuperado": 3000}'::jsonb
           || COALESCE(p, '{}'::jsonb);
$function$;

-- Campos editables de cada regla: ruta, si es entero, máximo.
CREATE OR REPLACE FUNCTION meta.campos_parametros_metas(p_codigo text)
RETURNS TABLE (ruta text[], entero boolean, maximo numeric)
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT c.ruta, c.entero, c.maximo
    FROM (VALUES
        ('MI_META',    ARRAY['segura', 'puntos'],                      true,  100000),
        ('MI_META',    ARRAY['retadora', 'puntos'],                    true,  100000),
        ('MI_META',    ARRAY['ambiciosa', 'puntos_extra'],             true,  100000),
        ('MI_META',    ARRAY['puntos_renovacion'],                     true,  10000),
        ('MI_META',    ARRAY['puntos_nuevo'],                          true,  10000),
        ('MI_META',    ARRAY['puntos_recuperado'],                     true,  10000),
        ('MI_META',    ARRAY['monto_recuperado'],                      false, 500000),
        ('DESARROLLO', ARRAY['colaboracion', 'puntos_util'],           true,  10000),
        ('DESARROLLO', ARRAY['colaboracion', 'tope_mes'],              true,  100),
        ('DESARROLLO', ARRAY['colaboracion', 'tope_mismo_colega_mes'], true,  100),
        ('DESARROLLO', ARRAY['aprendizaje', 'puntos_minicurso'],       true,  10000),
        ('DESARROLLO', ARRAY['aprendizaje', 'puntos_curso'],           true,  10000),
        ('DESARROLLO', ARRAY['aprendizaje', 'tope_mes'],               true,  100)
    ) AS c(codigo, ruta, entero, maximo)
    WHERE c.codigo = p_codigo;
$function$;

-- Parámetros de una regla de metas tal como los ve el mantenedor (con los valores por defecto aplicados).
CREATE OR REPLACE FUNCTION meta.parametros_meta_de(p_codigo text, p jsonb)
RETURNS jsonb
LANGUAGE sql STABLE
AS $function$
    SELECT CASE WHEN p_codigo = 'MI_META' THEN meta.con_criterios(p)
                ELSE COALESCE(p, (inc.regla_desarrollo(kpi.periodo_de(current_date))->'p')::jsonb) END;
$function$;

-- Reglas de puntos de las metas: versión vigente (la última) y su historial.
-- req: usuario_id, hoy
CREATE OR REPLACE FUNCTION meta.get_parametros_metas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    result1 jsonb := '{}'::jsonb;
    v_codigo text;
    v_actual inc.regla_version;
BEGIN
    FOREACH v_codigo IN ARRAY ARRAY['MI_META', 'DESARROLLO'] LOOP
        SELECT * INTO v_actual FROM inc.regla_version WHERE codigo = v_codigo ORDER BY version DESC LIMIT 1;
        result1 := result1 || jsonb_build_object(v_codigo, jsonb_build_object(
            'vigente', jsonb_build_object(
                'id', v_actual.regla_version_id,
                'version', COALESCE(v_actual.version, 0),
                'parametros', meta.parametros_meta_de(v_codigo, v_actual.parametros),
                'aprobada_en', v_actual.aprobada_en,
                'aprobada_por', (SELECT u.nombres || ' ' || u.apellidos FROM org.usuario u WHERE u.usuario_id = v_actual.aprobada_por)),
            'versiones', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                                     'id', r.regla_version_id, 'version', r.version, 'aprobada_en', r.aprobada_en,
                                     'aprobada_por', u.nombres || ' ' || u.apellidos) ORDER BY r.version DESC), '[]'::jsonb)
                          FROM inc.regla_version r LEFT JOIN org.usuario u ON u.usuario_id = r.aprobada_por
                          WHERE r.codigo = v_codigo)));
    END LOOP;
    RETURN result1::json;
END
$function$;

-- Publica una versión nueva de MI_META o DESARROLLO con los puntos editados; el simulador la usa al instante.
-- req: usuario_id, hoy, ahora, ip, codigo, parametros? (solo se leen los campos editables) | restablecer, motivo?
CREATE OR REPLACE FUNCTION meta.save_parametros_metas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_codigo  text := req->>'codigo';
    v_actual  inc.regla_version;
    v_base    jsonb;
    v_origen  jsonb;
    v_nuevos  jsonb;
    v_valor   jsonb;
    v_id      integer;
    c         record;
BEGIN
    IF NOT org.tiene_rol(v_usuario, v_hoy, 'GERENCIA', 'ADMIN') THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo Gerencia puede cambiar los puntos de las metas.');
    END IF;
    IF v_codigo NOT IN ('MI_META', 'DESARROLLO') THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, format('La regla %s no es de las metas.', v_codigo));
    END IF;

    SELECT * INTO v_actual FROM inc.regla_version WHERE codigo = v_codigo ORDER BY version DESC LIMIT 1;
    IF v_actual.regla_version_id IS NULL AND v_codigo = 'MI_META' THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'No existe la regla MI_META.');
    END IF;
    v_base := meta.parametros_meta_de(v_codigo, v_actual.parametros);

    IF COALESCE((req->>'restablecer')::boolean, false) THEN
        SELECT parametros INTO v_origen FROM inc.regla_version WHERE codigo = v_codigo ORDER BY version LIMIT 1;
        v_origen := meta.parametros_meta_de(v_codigo, v_origen);
    ELSE
        v_origen := (req->'parametros')::jsonb;
    END IF;
    IF jsonb_typeof(v_origen) IS DISTINCT FROM 'object' THEN
        PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'Los parámetros deben ser un objeto JSON.');
    END IF;

    -- solo los campos editables; lo demás queda como en la versión vigente
    v_nuevos := v_base;
    FOR c IN SELECT * FROM meta.campos_parametros_metas(v_codigo) LOOP
        v_valor := v_origen #> c.ruta;
        CONTINUE WHEN v_valor IS NULL;
        IF jsonb_typeof(v_valor) <> 'number' OR (v_valor #>> '{}')::numeric NOT BETWEEN 0 AND c.maximo
           OR (c.entero AND (v_valor #>> '{}')::numeric <> trunc((v_valor #>> '{}')::numeric)) THEN
            PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422,
                format('%s: debe ser un número %sentre 0 y %s.', array_to_string(c.ruta, '.'),
                       CASE WHEN c.entero THEN 'entero ' ELSE '' END, c.maximo));
        END IF;
        v_nuevos := jsonb_set(v_nuevos, c.ruta, v_valor, true);
    END LOOP;
    IF (v_nuevos #>> '{segura,puntos}')::numeric > (v_nuevos #>> '{retadora,puntos}')::numeric THEN
        PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'La Segura no puede dar más puntos que la Retadora.');
    END IF;
    IF v_nuevos = v_base THEN
        PERFORM aud.fallar('SIN_CAMBIOS', 422, 'No hay cambios que guardar.');
    END IF;

    -- misma vigencia que la versión anterior: la última versión manda desde ya
    INSERT INTO inc.regla_version (codigo, version, parametros, vigente_desde_periodo, vigente_hasta_periodo, aprobada_por, aprobada_en)
    VALUES (v_codigo, COALESCE(v_actual.version, 0) + 1, v_nuevos,
            COALESCE(v_actual.vigente_desde_periodo, (SELECT min(periodo_id) FROM kpi.periodo)), v_actual.vigente_hasta_periodo,
            v_usuario, COALESCE((req->>'ahora')::timestamptz, now()))
    RETURNING regla_version_id INTO v_id;

    PERFORM aud.registrar_bitacora(req, 'REGLA_NUEVA_VERSION', 'inc.regla_version', v_id::text,
        json_build_object('version', v_actual.version, 'parametros', v_base),
        json_build_object('version', COALESCE(v_actual.version, 0) + 1, 'parametros', v_nuevos, 'motivo', req->>'motivo'));

    RETURN json_build_object('id', v_id, 'codigo', v_codigo, 'version', COALESCE(v_actual.version, 0) + 1, 'parametros', v_nuevos);
END
$function$;
