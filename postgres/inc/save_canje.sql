-- Canjea una recompensa con los puntos disponibles, sin restricciones de nivel
-- (req: usuario_id, hoy, ahora, ip, recompensa_id, modalidad?, horario?, telefono?, nota?).
-- Un canje a la vez por analista (advisory lock), descuenta en el libro de puntos, reserva presupuesto
-- de recompensas si la agencia tiene uno y devuelve el código de seguimiento (C360-NNNN).
CREATE OR REPLACE FUNCTION inc.save_canje(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_ahora    timestamptz := (req->>'ahora')::timestamptz;
    v_periodo  integer := kpi.periodo_de(v_hoy);
    v_modalidad text := COALESCE(NULLIF(req->>'modalidad', ''), 'AGENCIA');
    v_horario   text := COALESCE(NULLIF(req->>'horario', ''), 'MANANA');
    v_telefono  text := NULLIF(btrim(req->>'telefono'), '');
    v_nota      text := NULLIF(btrim(req->>'nota'), '');
    v_codigo    text;
    r          record;
    v_saldo    json;
    v_presup   integer;
    v_canje    uuid;
    v_mov      bigint;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('canje:' || v_usuario));

    IF v_modalidad NOT IN ('AGENCIA', 'SUPERVISOR') OR v_horario NOT IN ('MANANA', 'TARDE') THEN
        PERFORM aud.fallar('DATOS_INVALIDOS', 422, 'Elige una modalidad y un horario de entrega válidos.');
    END IF;
    IF v_telefono IS NOT NULL AND v_telefono !~ '^\+?[0-9 ]{6,20}$' THEN
        PERFORM aud.fallar('DATOS_INVALIDOS', 422, 'El teléfono de contacto no es válido.');
    END IF;
    IF length(v_nota) > 200 THEN
        PERFORM aud.fallar('DATOS_INVALIDOS', 422, 'La nota puede tener hasta 200 caracteres.');
    END IF;

    SELECT re.recompensa_id, re.nombre, re.imagen, re.costo_puntos, re.costo_soles, re.stock, re.activa
    INTO r
    FROM inc.recompensa re
    WHERE re.recompensa_id = (req->>'recompensa_id')::integer
    FOR UPDATE;

    IF r.recompensa_id IS NULL OR NOT r.activa THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La recompensa no existe.');
    END IF;
    IF r.stock IS NOT NULL AND r.stock <= 0 THEN
        PERFORM aud.fallar('SIN_STOCK', 409, 'Esta recompensa no tiene stock.');
    END IF;

    v_saldo := inc.saldo_puntos(v_usuario, v_hoy);
    IF (v_saldo->>'disponible')::integer < r.costo_puntos THEN
        PERFORM aud.fallar('PUNTOS_INSUFICIENTES', 422,
            format('Necesitas %s puntos y tienes %s disponibles.', r.costo_puntos, v_saldo->>'disponible'));
    END IF;

    IF r.costo_soles > 0 THEN
        SELECT p.presupuesto_id INTO v_presup
        FROM inc.presupuesto p JOIN org.analista a ON a.agencia_id = p.agencia_id
        WHERE a.analista_id = v_usuario AND p.periodo_id = v_periodo AND p.tipo = 'RECOMPENSA';
        IF v_presup IS NOT NULL THEN
            UPDATE inc.presupuesto SET monto_reservado = monto_reservado + r.costo_soles WHERE presupuesto_id = v_presup;
        END IF;
    END IF;

    INSERT INTO inc.canje (analista_id, recompensa_id, presupuesto_id, estado, creado_en, modalidad, horario, telefono, nota)
    VALUES (v_usuario, r.recompensa_id, v_presup, 'SOLICITADO', v_ahora, v_modalidad, v_horario, v_telefono, v_nota)
    RETURNING canje_id, codigo INTO v_canje, v_codigo;

    INSERT INTO inc.libro_puntos (idempotency_key, analista_id, periodo_id, origen, origen_id, puntos, estado, disponible_desde, creado_en)
    VALUES ('CANJE:' || v_canje, v_usuario, v_periodo, 'CANJE', v_canje::text, -r.costo_puntos, 'VALIDADO', v_hoy, v_ahora)
    RETURNING movimiento_id INTO v_mov;

    UPDATE inc.canje SET movimiento_id = v_mov WHERE canje_id = v_canje;
    IF r.stock IS NOT NULL THEN
        UPDATE inc.recompensa SET stock = stock - 1 WHERE recompensa_id = r.recompensa_id;
    END IF;

    PERFORM aud.registrar_bitacora(req, 'CANJEAR', 'inc.canje', v_canje::text, NULL,
        json_build_object('recompensa', r.nombre, 'puntos', r.costo_puntos, 'codigo', v_codigo, 'modalidad', v_modalidad));

    RETURN json_build_object(
        'canje_id', v_canje, 'codigo', v_codigo, 'estado', 'SOLICITADO', 'creado_en', v_ahora,
        'recompensa_id', r.recompensa_id, 'recompensa', r.nombre, 'imagen', r.imagen,
        'modalidad', v_modalidad, 'horario', v_horario, 'puntos', -r.costo_puntos, 'saldo_restante', (v_saldo->>'disponible')::integer - r.costo_puntos
    );
END
$function$;
