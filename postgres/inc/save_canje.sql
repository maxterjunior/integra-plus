-- Canjea una recompensa con los puntos disponibles (req: usuario_id, hoy, ahora, ip, recompensa_id).
-- Un canje a la vez por analista (advisory lock), descuenta en el libro de puntos y reserva presupuesto
-- de recompensas si la agencia tiene uno.
CREATE OR REPLACE FUNCTION inc.save_canje(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_ahora    timestamptz := (req->>'ahora')::timestamptz;
    v_periodo  integer := kpi.periodo_de(v_hoy);
    r          record;
    v_saldo    json;
    v_orden    integer;
    v_presup   integer;
    v_canje    uuid;
    v_mov      bigint;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('canje:' || v_usuario));

    SELECT re.recompensa_id, re.nombre, re.costo_puntos, re.costo_soles, re.stock, re.activa, n.orden AS orden_minimo
    INTO r
    FROM inc.recompensa re LEFT JOIN inc.nivel_def n ON n.nivel = re.nivel_minimo
    WHERE re.recompensa_id = (req->>'recompensa_id')::integer
    FOR UPDATE OF re;

    IF r.recompensa_id IS NULL OR NOT r.activa THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'La recompensa no existe.');
    END IF;
    IF r.stock IS NOT NULL AND r.stock <= 0 THEN
        PERFORM aud.fallar('SIN_STOCK', 409, 'Esta recompensa no tiene stock.');
    END IF;

    v_saldo := inc.saldo_puntos(v_usuario, v_hoy);
    v_orden := (inc.nivel_de((v_saldo->>'puntos_12m')::integer)->>'orden')::integer;
    IF r.orden_minimo IS NOT NULL AND v_orden < r.orden_minimo THEN
        PERFORM aud.fallar('NIVEL_INSUFICIENTE', 422, 'Tu nivel aún no permite esta recompensa.');
    END IF;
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

    INSERT INTO inc.canje (analista_id, recompensa_id, presupuesto_id, estado, creado_en)
    VALUES (v_usuario, r.recompensa_id, v_presup, 'SOLICITADO', v_ahora)
    RETURNING canje_id INTO v_canje;

    INSERT INTO inc.libro_puntos (idempotency_key, analista_id, periodo_id, origen, origen_id, puntos, estado, disponible_desde, creado_en)
    VALUES ('CANJE:' || v_canje, v_usuario, v_periodo, 'CANJE', v_canje::text, -r.costo_puntos, 'VALIDADO', v_hoy, v_ahora)
    RETURNING movimiento_id INTO v_mov;

    UPDATE inc.canje SET movimiento_id = v_mov WHERE canje_id = v_canje;
    IF r.stock IS NOT NULL THEN
        UPDATE inc.recompensa SET stock = stock - 1 WHERE recompensa_id = r.recompensa_id;
    END IF;

    PERFORM aud.registrar_bitacora(req, 'CANJEAR', 'inc.canje', v_canje::text, NULL,
        json_build_object('recompensa', r.nombre, 'puntos', r.costo_puntos));

    RETURN json_build_object(
        'canje_id', v_canje, 'estado', 'SOLICITADO', 'creado_en', v_ahora, 'recompensa', r.nombre,
        'puntos', -r.costo_puntos, 'saldo_restante', (v_saldo->>'disponible')::integer - r.costo_puntos
    );
END
$function$;
