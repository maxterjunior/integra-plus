-- El analista pide comprometerse con su meta Retadora (oferta AMBICIOSA) del mes. RN-06: hasta el día 10 o, después,
-- cuando ya cumplió su Segura (el reto se "desbloquea" al llegar al 100% de la meta obligatoria).
-- req: usuario_id, hoy, ahora, ip
CREATE OR REPLACE FUNCTION meta.save_compromiso(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_periodo integer := kpi.periodo_de(v_hoy);
    v_ciclo   json := meta.ciclo_de_analista(v_usuario, v_periodo);
    v_regla   json := inc.regla_vigente('MI_META', v_periodo);
    v_oferta  uuid;
    v_segura  numeric;
    v_colocado numeric;
    k         record;
BEGIN
    IF v_ciclo->>'estado' <> 'PUBLICADO' THEN
        PERFORM aud.fallar('CICLO_NO_ABIERTO', 409, 'El ciclo del mes no está publicado.');
    END IF;
    IF extract(day FROM v_hoy) > (v_regla->'p'->>'compromiso_dia_max')::integer THEN
        SELECT monto_vigente INTO v_segura FROM meta.oferta
        WHERE ciclo_id = (v_ciclo->>'ciclo_id')::integer AND analista_id = v_usuario AND nivel_meta = 'RETADORA';
        v_colocado := (meta.avance_de((v_ciclo->>'ciclo_id')::integer, v_usuario, v_hoy)->>'colocado')::numeric;
        IF v_segura IS NULL OR COALESCE(v_colocado, 0) < v_segura THEN
            PERFORM aud.fallar('RN-06', 422, format('El compromiso con la Retadora se pide hasta el día %s del mes o al cumplir tu Segura.',
                                                    v_regla->'p'->>'compromiso_dia_max'));
        END IF;
    END IF;
    SELECT oferta_id INTO v_oferta FROM meta.oferta
    WHERE ciclo_id = (v_ciclo->>'ciclo_id')::integer AND analista_id = v_usuario AND nivel_meta = 'AMBICIOSA';
    IF v_oferta IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'Tu meta Retadora no existe.');
    END IF;

    INSERT INTO meta.compromiso_ambiciosa (oferta_id, analista_id, solicitado_en, estado)
    VALUES (v_oferta, v_usuario, (req->>'ahora')::timestamptz, 'PENDIENTE')
    ON CONFLICT (oferta_id) DO NOTHING
    RETURNING compromiso_id, estado, solicitado_en INTO k;
    IF k.compromiso_id IS NULL THEN
        PERFORM aud.fallar('YA_COMPROMETIDO', 409, 'Ya pediste el compromiso de este ciclo.');
    END IF;

    PERFORM aud.registrar_bitacora(req, 'SOLICITAR', 'meta.compromiso_ambiciosa', k.compromiso_id::text, NULL, row_to_json(k));
    RETURN json_build_object('compromiso_id', k.compromiso_id, 'estado', k.estado, 'solicitado_en', k.solicitado_en,
        'mensaje', format('Tu jefatura tiene %s horas para confirmarlo.', v_regla->'p'->>'confirmacion_horas'));
END
$function$;
