-- Mantenedor de Gerencia: qué muestra la pestaña "Contexto" de Metas del analista y con qué textos.
-- Regla versionada CONTEXTO_META de inc.regla_version (no necesita migración: sin versiones usa los valores
-- por defecto, y la primera vez que Gerencia guarda se crea la versión 1). Los datos en sí (eventos de
-- coyuntura, mora máxima, factores de la oferta) vienen de sus propios módulos; aquí solo se decide cómo se
-- presentan.
--   titulo, subtitulo          encabezado de la pestaña
--   texto_sin_evento           mensaje cuando no hay un evento de coyuntura en curso
--   nota_criterios             nota al pie de los criterios (admite **negrita**)
--   mostrar.{evento,condiciones,criterios,nota}     secciones visibles
--   condiciones.{evento,cierre,mora}                filas de "Condiciones del periodo"
--   criterios.max_factores (1-10), criterios.realidad_nacional   cuántos factores y si se lista la fila de coyuntura

CREATE OR REPLACE FUNCTION meta.contexto_por_defecto()
RETURNS jsonb
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT jsonb_build_object(
        'titulo', 'Realidad nacional y contexto de agencia',
        'subtitulo', 'Las condiciones de tu zona y los criterios con los que se calculó tu meta.',
        'texto_sin_evento', 'No hay eventos climáticos ni contingencias activas. Tu meta se mantiene en condiciones estándar.',
        'nota_criterios', 'Además pesan tu **historial**, la **demanda de tu zona**, tu **experiencia** y la **estacionalidad** del boletín SBS.',
        'mostrar', jsonb_build_object('evento', true, 'condiciones', true, 'criterios', true, 'nota', true),
        'condiciones', jsonb_build_object('evento', true, 'cierre', true, 'mora', true),
        'criterios', jsonb_build_object('max_factores', 10, 'realidad_nacional', true));
$function$;

-- Campos editables: ruta, tipo ('texto' | 'bool' | 'entero'), mínimo/largo mínimo, máximo/largo máximo.
CREATE OR REPLACE FUNCTION meta.campos_parametros_contexto()
RETURNS TABLE (ruta text[], tipo text, minimo numeric, maximo numeric)
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT c.ruta, c.tipo, c.minimo, c.maximo
    FROM (VALUES
        (ARRAY['titulo'],                        'texto',  3, 80),
        (ARRAY['subtitulo'],                     'texto',  0, 200),
        (ARRAY['texto_sin_evento'],              'texto',  3, 300),
        (ARRAY['nota_criterios'],                'texto',  0, 400),
        (ARRAY['mostrar', 'evento'],             'bool',   NULL, NULL),
        (ARRAY['mostrar', 'condiciones'],        'bool',   NULL, NULL),
        (ARRAY['mostrar', 'criterios'],          'bool',   NULL, NULL),
        (ARRAY['mostrar', 'nota'],               'bool',   NULL, NULL),
        (ARRAY['condiciones', 'evento'],         'bool',   NULL, NULL),
        (ARRAY['condiciones', 'cierre'],         'bool',   NULL, NULL),
        (ARRAY['condiciones', 'mora'],           'bool',   NULL, NULL),
        (ARRAY['criterios', 'max_factores'],     'entero', 1, 10),
        (ARRAY['criterios', 'realidad_nacional'], 'bool',  NULL, NULL)
    ) AS c(ruta, tipo, minimo, maximo);
$function$;

-- Parámetros vigentes (los por defecto completan lo que falte en la versión guardada).
CREATE OR REPLACE FUNCTION meta.contexto_vigente()
RETURNS jsonb
LANGUAGE sql STABLE
AS $function$
    WITH d AS (SELECT meta.contexto_por_defecto() AS p),
         v AS (SELECT COALESCE((SELECT parametros FROM inc.regla_version WHERE codigo = 'CONTEXTO_META'
                                ORDER BY version DESC LIMIT 1), '{}'::jsonb) AS p)
    SELECT d.p || v.p
           || jsonb_build_object('mostrar', (d.p->'mostrar') || COALESCE(v.p->'mostrar', '{}'::jsonb),
                                 'condiciones', (d.p->'condiciones') || COALESCE(v.p->'condiciones', '{}'::jsonb),
                                 'criterios', (d.p->'criterios') || COALESCE(v.p->'criterios', '{}'::jsonb))
    FROM d, v;
$function$;

-- Configuración de la pestaña Contexto: versión vigente, historial y valores por defecto.
-- req: usuario_id, hoy
CREATE OR REPLACE FUNCTION meta.get_parametros_contexto(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_actual inc.regla_version;
BEGIN
    IF NOT org.tiene_rol((req->>'usuario_id')::uuid, (req->>'hoy')::date, 'GERENCIA', 'ADMIN') THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo Gerencia puede ver la configuración del contexto.');
    END IF;
    SELECT * INTO v_actual FROM inc.regla_version WHERE codigo = 'CONTEXTO_META' ORDER BY version DESC LIMIT 1;
    RETURN json_build_object(
        'vigente', json_build_object(
            'id', v_actual.regla_version_id,
            'version', COALESCE(v_actual.version, 0),
            'parametros', meta.contexto_vigente(),
            'aprobada_en', v_actual.aprobada_en,
            'aprobada_por', (SELECT u.nombres || ' ' || u.apellidos FROM org.usuario u WHERE u.usuario_id = v_actual.aprobada_por)),
        'por_defecto', meta.contexto_por_defecto(),
        'versiones', (SELECT COALESCE(json_agg(json_build_object(
                                 'id', r.regla_version_id, 'version', r.version, 'aprobada_en', r.aprobada_en,
                                 'aprobada_por', u.nombres || ' ' || u.apellidos) ORDER BY r.version DESC), '[]'::json)
                      FROM inc.regla_version r LEFT JOIN org.usuario u ON u.usuario_id = r.aprobada_por
                      WHERE r.codigo = 'CONTEXTO_META'));
END
$function$;

-- Publica una versión nueva de CONTEXTO_META; la pestaña Contexto del analista la usa al instante.
-- req: usuario_id, hoy, ahora, ip, parametros? (solo se leen los campos editables) | restablecer, motivo?
CREATE OR REPLACE FUNCTION meta.save_parametros_contexto(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_actual  inc.regla_version;
    v_base    jsonb := meta.contexto_vigente();
    v_origen  jsonb;
    v_nuevos  jsonb;
    v_valor   jsonb;
    v_largo   integer;
    v_id      integer;
    c         record;
BEGIN
    IF NOT org.tiene_rol(v_usuario, v_hoy, 'GERENCIA', 'ADMIN') THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo Gerencia puede cambiar el contexto de las metas.');
    END IF;

    v_origen := CASE WHEN COALESCE((req->>'restablecer')::boolean, false) THEN meta.contexto_por_defecto()
                     ELSE (req->'parametros')::jsonb END;
    IF jsonb_typeof(v_origen) IS DISTINCT FROM 'object' THEN
        PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'Los parámetros deben ser un objeto JSON.');
    END IF;

    -- solo los campos editables; lo demás queda como en la versión vigente
    v_nuevos := v_base;
    FOR c IN SELECT * FROM meta.campos_parametros_contexto() LOOP
        v_valor := v_origen #> c.ruta;
        CONTINUE WHEN v_valor IS NULL;
        IF c.tipo = 'bool' AND jsonb_typeof(v_valor) <> 'boolean' THEN
            PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, format('%s: debe ser verdadero o falso.', array_to_string(c.ruta, '.')));
        ELSIF c.tipo = 'entero' AND (jsonb_typeof(v_valor) <> 'number'
              OR (v_valor #>> '{}')::numeric NOT BETWEEN c.minimo AND c.maximo
              OR (v_valor #>> '{}')::numeric <> trunc((v_valor #>> '{}')::numeric)) THEN
            PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422,
                format('%s: debe ser un número entero entre %s y %s.', array_to_string(c.ruta, '.'), c.minimo, c.maximo));
        ELSIF c.tipo = 'texto' THEN
            IF jsonb_typeof(v_valor) <> 'string' THEN
                PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, format('%s: debe ser un texto.', array_to_string(c.ruta, '.')));
            END IF;
            v_valor := to_jsonb(btrim(v_valor #>> '{}'));
            v_largo := char_length(v_valor #>> '{}');
            IF v_largo NOT BETWEEN c.minimo AND c.maximo THEN
                PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422,
                    format('%s: debe tener entre %s y %s caracteres.', array_to_string(c.ruta, '.'), c.minimo, c.maximo));
            END IF;
        END IF;
        v_nuevos := jsonb_set(v_nuevos, c.ruta, v_valor, true);
    END LOOP;

    IF NOT ((v_nuevos #>> '{mostrar,evento}')::boolean OR (v_nuevos #>> '{mostrar,condiciones}')::boolean
            OR (v_nuevos #>> '{mostrar,criterios}')::boolean) THEN
        PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'Deja visible al menos una sección del contexto.');
    END IF;
    IF (v_nuevos #>> '{mostrar,condiciones}')::boolean AND NOT ((v_nuevos #>> '{condiciones,evento}')::boolean
            OR (v_nuevos #>> '{condiciones,cierre}')::boolean OR (v_nuevos #>> '{condiciones,mora}')::boolean) THEN
        PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'Las condiciones del periodo necesitan al menos una fila visible.');
    END IF;
    IF v_nuevos = v_base THEN
        PERFORM aud.fallar('SIN_CAMBIOS', 422, 'No hay cambios que guardar.');
    END IF;

    SELECT * INTO v_actual FROM inc.regla_version WHERE codigo = 'CONTEXTO_META' ORDER BY version DESC LIMIT 1;
    INSERT INTO inc.regla_version (codigo, version, parametros, vigente_desde_periodo, vigente_hasta_periodo, aprobada_por, aprobada_en)
    VALUES ('CONTEXTO_META', COALESCE(v_actual.version, 0) + 1, v_nuevos,
            COALESCE(v_actual.vigente_desde_periodo, (SELECT min(periodo_id) FROM kpi.periodo)), NULL,
            v_usuario, COALESCE((req->>'ahora')::timestamptz, now()))
    RETURNING regla_version_id INTO v_id;

    PERFORM aud.registrar_bitacora(req, 'REGLA_NUEVA_VERSION', 'inc.regla_version', v_id::text,
        json_build_object('version', COALESCE(v_actual.version, 0), 'parametros', v_base),
        json_build_object('version', COALESCE(v_actual.version, 0) + 1, 'parametros', v_nuevos, 'motivo', req->>'motivo'));

    RETURN json_build_object('id', v_id, 'codigo', 'CONTEXTO_META', 'version', COALESCE(v_actual.version, 0) + 1, 'parametros', v_nuevos);
END
$function$;
