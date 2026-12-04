-- Buzón de dudas de "Mi Ruta". Flujo:
--   1. El analista escribe su duda; si es sobre un cliente de su cartera lo elige (col.save_duda).
--   2. La API pide el contexto (col.contexto_duda): fragmentos de normativa (col.buscar_normativa) y colegas
--      activos con éxito en clientes parecidos (col.analistas_expertos). El LLM redacta la respuesta citando los
--      fragmentos y la API la guarda (col.save_respuesta_ia), que además invita a esos colegas al hilo.
--   3. Los colegas invitados responden en el hilo (col.save_mensaje). Si quien preguntó marca "me ayudó"
--      (col.marcar_util), el colega gana puntos de COLABORACION según la regla DESARROLLO, con topes por mes.
-- Privacidad: los colegas invitados no ven el código del cliente, solo su perfil (sector, tipo de crédito, monto).
CREATE SCHEMA IF NOT EXISTS col;

-- Perfil del cliente sin datos que lo identifiquen (auxiliar).
CREATE OR REPLACE FUNCTION col.perfil_cliente(p_cliente uuid)
RETURNS json
LANGUAGE sql STABLE
AS $function$
    SELECT json_build_object(
        'sector', s.nombre, 'tipo_credito', p.tipo_credito, 'producto', p.nombre,
        'tipo_persona', cl.tipo_persona, 'zona_tipo', z.tipo,
        'monto_rango', CASE WHEN c.monto_desembolsado < 5000 THEN 'menos de S/ 5 mil'
                            WHEN c.monto_desembolsado < 15000 THEN 'S/ 5 mil a 15 mil'
                            WHEN c.monto_desembolsado < 50000 THEN 'S/ 15 mil a 50 mil'
                            ELSE 'más de S/ 50 mil' END,
        -- atraso al último cierre (no la última foto de cada crédito: la de uno ya cancelado puede ser vieja)
        'dias_atraso', (SELECT max(sm.dias_atraso) FROM core.saldo_mensual sm JOIN core.credito c2 USING (credito_id)
                        WHERE c2.cliente_id = cl.cliente_id
                          AND sm.periodo_id = (SELECT max(periodo_id) FROM core.saldo_mensual)))
    FROM core.cliente cl
    LEFT JOIN org.sector_economico s ON s.sector_id = cl.sector_id
    LEFT JOIN org.zona z ON z.zona_id = cl.zona_id
    JOIN LATERAL (SELECT * FROM core.credito WHERE cliente_id = cl.cliente_id ORDER BY fecha_desembolso DESC LIMIT 1) c ON true
    JOIN core.producto p ON p.producto_id = c.producto_id
    WHERE cl.cliente_id = p_cliente;
$function$;

-- Quién puede ver el hilo: quien preguntó, los invitados, la jefatura de su agencia y los roles institucionales.
-- (Devuelve void y no la fila: un RETURNS col.duda impediría instalar las funciones antes de la migración.)
CREATE OR REPLACE FUNCTION col.exigir_acceso_duda(p_usuario uuid, p_duda uuid, p_hoy date)
RETURNS void
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    d col.duda;
BEGIN
    SELECT * INTO d FROM col.duda WHERE duda_id = p_duda;
    IF d.duda_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La duda no existe.');
    END IF;
    IF p_usuario = d.analista_id
       OR EXISTS (SELECT 1 FROM col.invitacion WHERE duda_id = p_duda AND analista_id = p_usuario)
       OR org.es_institucional(p_usuario, p_hoy)
       OR (SELECT agencia_id FROM org.analista WHERE analista_id = d.analista_id) = ANY (org.agencias_jefatura(p_usuario, p_hoy)) THEN
        RETURN;
    END IF;
    PERFORM aud.fallar('PROHIBIDO', 403, 'Solo ven esta duda quien la hizo, los colegas invitados y su jefatura.');
END
$function$;

-- Crea la duda (req: usuario_id, hoy, ahora, ip, texto, cliente_id?). El cliente debe ser de su cartera vigente;
-- la acción (cobranza, renovar…) se deduce de su atraso al último cierre, igual que en Mi Ruta.
CREATE OR REPLACE FUNCTION col.save_duda(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_cliente uuid := NULLIF(req->>'cliente_id', '')::uuid;
    v_texto   text := btrim(req->>'texto');
    v_accion  text;
    v_atraso  integer;
    v_activo  boolean;
    v_id      uuid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM org.analista WHERE analista_id = v_usuario) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo los analistas pueden enviar dudas.');
    END IF;
    IF v_texto IS NULL OR length(v_texto) < 10 THEN
        PERFORM aud.fallar('VALIDACION', 400, 'Cuéntanos tu duda con un poco más de detalle (al menos 10 caracteres).');
    END IF;
    IF (SELECT count(*) FROM col.duda WHERE analista_id = v_usuario
          AND creado_en > (req->>'ahora')::timestamptz - interval '1 day') >= 20 THEN
        PERFORM aud.fallar('LIMITE', 429, 'Llegaste a 20 dudas en un día. Intenta mañana.');
    END IF;

    IF v_cliente IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM core.asignacion_cartera ac JOIN core.credito c USING (credito_id)
                       WHERE c.cliente_id = v_cliente AND ac.analista_id = v_usuario
                         AND ac.desde <= v_hoy AND (ac.hasta IS NULL OR ac.hasta > v_hoy))
           AND NOT EXISTS (SELECT 1 FROM core.credito WHERE cliente_id = v_cliente AND analista_origen_id = v_usuario) THEN
            PERFORM aud.fallar('PROHIBIDO', 403, 'Ese cliente no es de tu cartera.');
        END IF;
        SELECT max(sm.dias_atraso), bool_or(c.estado IN ('VIGENTE', 'VENCIDO', 'JUDICIAL'))
        INTO v_atraso, v_activo
        FROM core.credito c
        LEFT JOIN core.saldo_mensual sm ON sm.credito_id = c.credito_id
             AND sm.periodo_id = (SELECT max(periodo_id) FROM core.saldo_mensual WHERE periodo_id < kpi.periodo_de(v_hoy))
        WHERE c.cliente_id = v_cliente;
        v_accion := CASE WHEN COALESCE(v_atraso, 0) > 30 THEN 'COBRANZA'
                         WHEN COALESCE(v_atraso, 0) > 0 THEN 'COBRANZA_PREVENTIVA'
                         WHEN v_activo THEN 'RENOVAR' ELSE 'RECUPERAR' END;
    END IF;

    INSERT INTO col.duda (analista_id, cliente_id, accion, texto, creado_en, ia_pedida_en)
    VALUES (v_usuario, v_cliente, v_accion, v_texto, (req->>'ahora')::timestamptz, (req->>'ahora')::timestamptz)
    RETURNING duda_id INTO v_id;
    PERFORM aud.registrar_bitacora(req, 'DUDA_CREADA', 'col.duda', v_id::text, NULL,
                                   json_build_object('cliente', v_cliente IS NOT NULL, 'accion', v_accion));
    RETURN json_build_object('duda_id', v_id, 'accion', v_accion);
END
$function$;

-- Lo que necesita la IA para responder (req: usuario_id, hoy, duda_id). Solo para quien preguntó.
CREATE OR REPLACE FUNCTION col.contexto_duda(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    d col.duda;
    v_tema text;
BEGIN
    SELECT * INTO d FROM col.duda WHERE duda_id = (req->>'duda_id')::uuid;
    IF d.duda_id IS NULL OR d.analista_id <> (req->>'usuario_id')::uuid THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La duda no existe.');
    END IF;
    -- la búsqueda usa la pregunta más el tipo de gestión, para que una duda corta igual encuentre su norma
    v_tema := d.texto || CASE d.accion WHEN 'COBRANZA' THEN ' cobranza mora atraso'
                                       WHEN 'COBRANZA_PREVENTIVA' THEN ' atraso mora temprana'
                                       WHEN 'RENOVAR' THEN ' renovación'
                                       WHEN 'RECUPERAR' THEN ' recuperar cliente' ELSE '' END;
    RETURN json_build_object(
        'duda_id', d.duda_id,
        'texto', d.texto,
        'accion', d.accion,
        'cliente', CASE WHEN d.cliente_id IS NULL THEN NULL ELSE col.perfil_cliente(d.cliente_id) END,
        'documentos', (SELECT COALESCE(json_agg(json_build_object('codigo', b.codigo, 'titulo', b.titulo, 'fuente', b.fuente,
                                                                  'texto', b.texto, 'relevancia', b.relevancia)
                                                ORDER BY b.relevancia DESC), '[]'::json)
                       -- se descartan los que relevan menos de un cuarto del mejor: solo ruido para la IA
                       FROM (SELECT x.*, max(x.relevancia) OVER () AS mejor FROM col.buscar_normativa(v_tema, 4) x) b
                       WHERE b.relevancia >= b.mejor / 4),
        'expertos', CASE WHEN d.cliente_id IS NULL THEN '[]'::json ELSE
                        (SELECT COALESCE(json_agg(json_build_object('analista_id', e.analista_id, 'nombre', e.nombre,
                                    'agencia', e.agencia, 'misma_agencia', e.misma_agencia, 'criterio', e.criterio,
                                    'casos', e.casos, 'exitos', e.exitos, 'tasa_exito', e.tasa_exito) ORDER BY e.puntaje DESC), '[]'::json)
                         FROM col.analistas_expertos(d.cliente_id, d.accion, d.analista_id, (req->>'hoy')::date, 3) e) END);
END
$function$;

-- Vuelve a dejar la duda esperando a la IA (req: usuario_id, ahora, duda_id). Solo si falló o quedó colgada
-- (más de 3 minutos en PENDIENTE: la API se reinició a mitad del trabajo). Devuelve si se puede lanzar.
CREATE OR REPLACE FUNCTION col.reintentar_ia(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    d col.duda;
BEGIN
    SELECT * INTO d FROM col.duda WHERE duda_id = (req->>'duda_id')::uuid FOR UPDATE;
    IF d.duda_id IS NULL OR d.analista_id <> (req->>'usuario_id')::uuid THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La duda no existe.');
    END IF;
    IF d.ia_estado = 'LISTA' OR (d.ia_estado = 'PENDIENTE'
                                 AND COALESCE(d.ia_pedida_en, d.creado_en) > (req->>'ahora')::timestamptz - interval '3 minutes') THEN
        RETURN json_build_object('lanzar', false, 'ia_estado', d.ia_estado);
    END IF;
    UPDATE col.duda SET ia_estado = 'PENDIENTE', ia_error = NULL, ia_pedida_en = (req->>'ahora')::timestamptz
    WHERE duda_id = d.duda_id;
    RETURN json_build_object('lanzar', true, 'ia_estado', 'PENDIENTE');
END
$function$;

-- Guarda lo que respondió la IA (req: usuario_id, hoy, ahora, duda_id, texto?, fuentes?: [codigo], modelo?, error?).
-- Las fuentes se validan contra col.documento; los colegas invitados son los de col.analistas_expertos (la regla
-- decide a quién invitar, la IA solo lo redacta).
CREATE OR REPLACE FUNCTION col.save_respuesta_ia(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    d      col.duda;
    v_hoy  date := (req->>'hoy')::date;
    v_ahora timestamptz := (req->>'ahora')::timestamptz;
    v_inv  integer := 0;
BEGIN
    SELECT * INTO d FROM col.duda WHERE duda_id = (req->>'duda_id')::uuid FOR UPDATE;
    IF d.duda_id IS NULL OR d.analista_id <> (req->>'usuario_id')::uuid THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La duda no existe.');
    END IF;
    IF d.ia_estado = 'LISTA' THEN
        RETURN json_build_object('duda_id', d.duda_id, 'ia_estado', 'LISTA');
    END IF;
    IF req->>'error' IS NOT NULL THEN
        UPDATE col.duda SET ia_estado = 'ERROR', ia_error = left(req->>'error', 500) WHERE duda_id = d.duda_id;
        RETURN json_build_object('duda_id', d.duda_id, 'ia_estado', 'ERROR');
    END IF;

    INSERT INTO col.mensaje (duda_id, autor_id, texto, fuentes, modelo, creado_en)
    VALUES (d.duda_id, NULL, req->>'texto',
            (SELECT COALESCE(jsonb_agg(jsonb_build_object('codigo', x.codigo, 'titulo', x.titulo, 'fuente', x.fuente)
                                       ORDER BY f.ord), '[]'::jsonb)
             FROM json_array_elements_text(COALESCE(req->'fuentes', '[]'::json)) WITH ORDINALITY f(codigo, ord)
             JOIN col.documento x ON x.codigo = f.codigo),
            req->>'modelo', v_ahora);

    IF d.cliente_id IS NOT NULL THEN
        INSERT INTO col.invitacion (duda_id, analista_id, motivo, creado_en)
        SELECT d.duda_id, e.analista_id,
               jsonb_build_object('criterio', e.criterio, 'casos', e.casos, 'exitos', e.exitos,
                                  'tasa_exito', e.tasa_exito, 'misma_agencia', e.misma_agencia),
               v_ahora
        FROM col.analistas_expertos(d.cliente_id, d.accion, d.analista_id, v_hoy, 3) e
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS v_inv = ROW_COUNT;
    END IF;

    UPDATE col.duda SET ia_estado = 'LISTA', ia_error = NULL WHERE duda_id = d.duda_id;
    RETURN json_build_object('duda_id', d.duda_id, 'ia_estado', 'LISTA', 'invitados', v_inv);
END
$function$;

-- Buzón del analista (req: usuario_id, hoy): sus dudas, las que le piden responder y sus puntos del mes.
CREATE OR REPLACE FUNCTION col.get_dudas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_periodo integer := kpi.periodo_de((req->>'hoy')::date);
    v_regla   json := inc.regla_desarrollo(v_periodo);
BEGIN
    RETURN json_build_object(
        'regla', v_regla->'p'->'colaboracion',
        'mes', inc.desarrollo_del_mes(v_usuario, v_periodo),
        'mis_dudas', (SELECT COALESCE(json_agg(x ORDER BY x.estado, x.creado_en DESC), '[]'::json) FROM (
            SELECT d.duda_id, d.texto, d.estado, d.ia_estado, d.accion, d.creado_en,
                   d.cliente_id IS NOT NULL AS con_cliente,
                   (SELECT upper(left(codigo_hash, 8)) FROM core.cliente WHERE cliente_id = d.cliente_id) AS cliente,
                   (SELECT count(*) FROM col.mensaje m WHERE m.duda_id = d.duda_id AND m.autor_id IS NOT NULL) AS respuestas,
                   (SELECT count(*) FROM col.invitacion i WHERE i.duda_id = d.duda_id) AS invitados
            FROM col.duda d WHERE d.analista_id = v_usuario
            ORDER BY d.creado_en DESC LIMIT 30) x),
        'te_piden_ayuda', (SELECT COALESCE(json_agg(x ORDER BY x.respondiste, x.estado, x.creado_en DESC), '[]'::json) FROM (
            SELECT d.duda_id, d.texto, d.estado, d.accion, d.creado_en, i.motivo,
                   u.nombres || ' ' || u.apellidos AS autor, g.nombre AS agencia,
                   EXISTS (SELECT 1 FROM col.mensaje m WHERE m.duda_id = d.duda_id AND m.autor_id = v_usuario) AS respondiste,
                   EXISTS (SELECT 1 FROM col.mensaje m WHERE m.duda_id = d.duda_id AND m.autor_id = v_usuario AND m.util) AS te_agradecieron
            FROM col.invitacion i
            JOIN col.duda d ON d.duda_id = i.duda_id
            JOIN org.usuario u ON u.usuario_id = d.analista_id
            JOIN org.analista a ON a.analista_id = d.analista_id
            JOIN org.agencia g ON g.agencia_id = a.agencia_id
            WHERE i.analista_id = v_usuario
            ORDER BY d.creado_en DESC LIMIT 30) x));
END
$function$;

-- Hilo completo (req: usuario_id, hoy, duda_id).
CREATE OR REPLACE FUNCTION col.get_duda(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    d         col.duda;
    v_autor   boolean;
    v_invitado boolean;
BEGIN
    PERFORM col.exigir_acceso_duda(v_usuario, (req->>'duda_id')::uuid, v_hoy);
    SELECT * INTO d FROM col.duda WHERE duda_id = (req->>'duda_id')::uuid;
    v_autor := d.analista_id = v_usuario;
    v_invitado := EXISTS (SELECT 1 FROM col.invitacion WHERE duda_id = d.duda_id AND analista_id = v_usuario);
    RETURN json_build_object(
        'duda_id', d.duda_id, 'texto', d.texto, 'estado', d.estado, 'accion', d.accion,
        'ia_estado', d.ia_estado, 'ia_error', CASE WHEN v_autor THEN d.ia_error END,
        'creado_en', d.creado_en, 'resuelta_en', d.resuelta_en,
        'autor', (SELECT json_build_object('analista_id', u.usuario_id, 'nombre', u.nombres || ' ' || u.apellidos, 'agencia', g.nombre)
                  FROM org.usuario u JOIN org.analista a ON a.analista_id = u.usuario_id JOIN org.agencia g ON g.agencia_id = a.agencia_id
                  WHERE u.usuario_id = d.analista_id),
        -- el código del cliente solo lo ve quien preguntó (y su jefatura); los colegas, el perfil
        'cliente', CASE WHEN d.cliente_id IS NULL THEN NULL
                        ELSE col.perfil_cliente(d.cliente_id)::jsonb
                             || CASE WHEN v_invitado AND NOT v_autor THEN '{}'::jsonb
                                     ELSE jsonb_build_object('codigo', (SELECT upper(left(codigo_hash, 8)) FROM core.cliente WHERE cliente_id = d.cliente_id)) END
                   END,
        'soy_autor', v_autor,
        'soy_invitado', v_invitado,
        'puedo_responder', d.estado = 'ABIERTA' AND (v_autor OR v_invitado),
        'puntos_util', (inc.regla_desarrollo(kpi.periodo_de(v_hoy))->'p'->'colaboracion'->>'puntos_util')::integer,
        'invitados', (SELECT COALESCE(json_agg(json_build_object(
                          'analista_id', i.analista_id, 'nombre', u.nombres || ' ' || u.apellidos, 'agencia', g.nombre,
                          'motivo', i.motivo,
                          'respondio', EXISTS (SELECT 1 FROM col.mensaje m WHERE m.duda_id = d.duda_id AND m.autor_id = i.analista_id))
                        ORDER BY (i.motivo->>'tasa_exito')::numeric DESC), '[]'::json)
                      FROM col.invitacion i
                      JOIN org.usuario u ON u.usuario_id = i.analista_id
                      JOIN org.analista a ON a.analista_id = i.analista_id
                      JOIN org.agencia g ON g.agencia_id = a.agencia_id
                      WHERE i.duda_id = d.duda_id),
        'mensajes', (SELECT COALESCE(json_agg(json_build_object(
                         'mensaje_id', m.mensaje_id, 'texto', m.texto, 'creado_en', m.creado_en,
                         'es_ia', m.autor_id IS NULL, 'modelo', m.modelo, 'fuentes', m.fuentes,
                         'autor_id', m.autor_id, 'autor', u.nombres || ' ' || u.apellidos,
                         'es_autor_duda', COALESCE(m.autor_id = d.analista_id, false),
                         'util', m.util,
                         'puntos', (SELECT puntos FROM inc.libro_puntos lp WHERE lp.movimiento_id = m.movimiento_id))
                       ORDER BY m.mensaje_id), '[]'::json)
                     FROM col.mensaje m LEFT JOIN org.usuario u ON u.usuario_id = m.autor_id
                     WHERE m.duda_id = d.duda_id));
END
$function$;

-- Responde en el hilo (req: usuario_id, hoy, ahora, duda_id, texto). Quien preguntó o un colega invitado.
CREATE OR REPLACE FUNCTION col.save_mensaje(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    d         col.duda;
    v_texto   text := btrim(req->>'texto');
    v_id      bigint;
BEGIN
    PERFORM col.exigir_acceso_duda(v_usuario, (req->>'duda_id')::uuid, (req->>'hoy')::date);
    SELECT * INTO d FROM col.duda WHERE duda_id = (req->>'duda_id')::uuid;
    IF NOT (d.analista_id = v_usuario OR EXISTS (SELECT 1 FROM col.invitacion WHERE duda_id = d.duda_id AND analista_id = v_usuario)) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo responden quien preguntó y los colegas invitados.');
    END IF;
    IF d.estado <> 'ABIERTA' THEN
        PERFORM aud.fallar('DUDA_CERRADA', 409, 'La duda ya fue marcada como resuelta.');
    END IF;
    IF v_texto IS NULL OR length(v_texto) < 2 THEN
        PERFORM aud.fallar('VALIDACION', 400, 'Escribe tu respuesta.');
    END IF;
    INSERT INTO col.mensaje (duda_id, autor_id, texto, creado_en)
    VALUES (d.duda_id, v_usuario, left(v_texto, 4000), (req->>'ahora')::timestamptz)
    RETURNING mensaje_id INTO v_id;
    RETURN json_build_object('mensaje_id', v_id);
END
$function$;

-- "Me ayudó" (req: usuario_id, hoy, ahora, ip, mensaje_id). Solo quien preguntó, sobre la respuesta de un colega.
-- El colega gana los puntos de la regla DESARROLLO salvo que llegue a un tope: por mes, por el mismo colega que
-- pregunta en el mes (para que dos analistas no se regalen puntos) y una sola vez por duda.
CREATE OR REPLACE FUNCTION col.marcar_util(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_periodo integer := kpi.periodo_de(v_hoy);
    m         col.mensaje;
    d         col.duda;
    v_regla   json := inc.regla_desarrollo(v_periodo);
    v_puntos  integer := (v_regla->'p'->'colaboracion'->>'puntos_util')::integer;
    v_motivo  text;
    v_mov     bigint;
BEGIN
    SELECT * INTO m FROM col.mensaje WHERE mensaje_id = (req->>'mensaje_id')::bigint FOR UPDATE;
    IF m.mensaje_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La respuesta no existe.');
    END IF;
    SELECT * INTO d FROM col.duda WHERE duda_id = m.duda_id;
    IF d.analista_id <> v_usuario THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo quien hizo la pregunta puede marcar qué le ayudó.');
    END IF;
    IF m.autor_id IS NULL OR m.autor_id = v_usuario THEN
        PERFORM aud.fallar('VALIDACION', 400, 'Solo se marcan las respuestas de tus colegas.');
    END IF;
    IF m.util THEN
        RETURN json_build_object('mensaje_id', m.mensaje_id, 'puntos', 0, 'motivo', 'Ya la habías marcado.');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM org.analista WHERE analista_id = m.autor_id) THEN
        v_motivo := 'Quien respondió no es analista: no suma puntos.';
    ELSIF EXISTS (SELECT 1 FROM col.mensaje x WHERE x.duda_id = d.duda_id AND x.autor_id = m.autor_id AND x.movimiento_id IS NOT NULL) THEN
        v_motivo := 'Ya recibió puntos por esta duda.';
    ELSIF (SELECT count(*) FROM inc.libro_puntos WHERE analista_id = m.autor_id AND periodo_id = v_periodo
             AND origen = 'COLABORACION' AND estado <> 'REVERTIDO') >= (v_regla->'p'->'colaboracion'->>'tope_mes')::integer THEN
        v_motivo := 'Tu colega ya llegó al tope de colaboraciones con puntos de este mes.';
    ELSIF (SELECT count(*) FROM col.mensaje x JOIN col.duda y ON y.duda_id = x.duda_id
           JOIN inc.libro_puntos lp ON lp.movimiento_id = x.movimiento_id
           WHERE x.autor_id = m.autor_id AND y.analista_id = v_usuario AND lp.periodo_id = v_periodo)
          >= (v_regla->'p'->'colaboracion'->>'tope_mismo_colega_mes')::integer THEN
        v_motivo := 'Este mes ya le diste el máximo de puntos a este colega.';
    ELSE
        INSERT INTO inc.libro_puntos (idempotency_key, analista_id, periodo_id, origen, origen_id, puntos, estado,
                                      disponible_desde, regla_version_id, creado_en)
        VALUES ('COLAB:' || m.mensaje_id, m.autor_id, v_periodo, 'COLABORACION', d.duda_id::text, v_puntos, 'VALIDADO',
                v_hoy, (v_regla->>'id')::integer, (req->>'ahora')::timestamptz)
        RETURNING movimiento_id INTO v_mov;
    END IF;

    UPDATE col.mensaje SET util = true, util_en = (req->>'ahora')::timestamptz, movimiento_id = v_mov
    WHERE mensaje_id = m.mensaje_id;
    PERFORM aud.registrar_bitacora(req, 'DUDA_RESPUESTA_UTIL', 'col.mensaje', m.mensaje_id::text, NULL,
                                   json_build_object('colega', m.autor_id, 'puntos', CASE WHEN v_mov IS NULL THEN 0 ELSE v_puntos END));
    RETURN json_build_object('mensaje_id', m.mensaje_id, 'puntos', CASE WHEN v_mov IS NULL THEN 0 ELSE v_puntos END, 'motivo', v_motivo);
END
$function$;

-- Marca la duda como resuelta (req: usuario_id, hoy, ahora, duda_id). Solo quien preguntó.
CREATE OR REPLACE FUNCTION col.cerrar_duda(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    d col.duda;
BEGIN
    SELECT * INTO d FROM col.duda WHERE duda_id = (req->>'duda_id')::uuid FOR UPDATE;
    IF d.duda_id IS NULL OR d.analista_id <> (req->>'usuario_id')::uuid THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La duda no existe.');
    END IF;
    UPDATE col.duda SET estado = 'RESUELTA', resuelta_en = COALESCE(resuelta_en, (req->>'ahora')::timestamptz)
    WHERE duda_id = d.duda_id;
    RETURN json_build_object('duda_id', d.duda_id, 'estado', 'RESUELTA');
END
$function$;
