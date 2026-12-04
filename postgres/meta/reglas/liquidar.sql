-- Liquidación de un analista al cierre del ciclo (RN-02 a RN-11). Para el analista solo hay dos metas: la Segura
-- (oferta RETADORA, con bono) y la Retadora (oferta AMBICIOSA, con compromiso); la oferta SEGURA es el piso que separa
-- "suma puntos sin bono" del plan de acompañamiento.
-- La misma función la usan el cierre
-- y el simulador "Tu yo del futuro", así lo que se simula es exactamente lo que se paga.
--
-- req: colocado, mora, mora_max, segura, retadora, ambiciosa, comprometido, alerta_calidad,
--      bono_retadora, extra_ambiciosa, regla (parámetros MI_META)
-- devuelve: cumple_segura, cumple_retadora, comprometido, tramo, bloqueado, bono, puntos, regla, explicacion
CREATE OR REPLACE FUNCTION meta.liquidar(req json)
RETURNS json
LANGUAGE plpgsql IMMUTABLE
AS $function$
DECLARE
    v_col   numeric := (req->>'colocado')::numeric;
    v_mora  numeric := (req->>'mora')::numeric;
    v_max   numeric := (req->>'mora_max')::numeric;
    v_seg   numeric := (req->>'segura')::numeric;
    v_ret   numeric := (req->>'retadora')::numeric;
    v_amb   numeric := (req->>'ambiciosa')::numeric;
    v_comp  boolean := COALESCE((req->>'comprometido')::boolean, FALSE);
    v_alert boolean := COALESCE((req->>'alerta_calidad')::boolean, FALSE);
    v_bret  numeric := (req->>'bono_retadora')::numeric;
    v_extra numeric := (req->>'extra_ambiciosa')::numeric;
    p       json := req->'regla';
    cs      boolean := v_col >= v_seg;
    cr      boolean := v_col >= v_ret;
    v_tramo text := 'NINGUNO';
    v_frac  numeric := 0;
    v_pts   integer;
    v_base  jsonb;
BEGIN
    -- tramos sobre la Ambiciosa: 85%, 95% y 100% (regla.ambiciosa.tramos dice cuánto del extra paga cada uno)
    IF cr AND v_amb > 0 THEN
        v_tramo := CASE WHEN v_col >= v_amb THEN 'T100' WHEN v_col >= 0.95 * v_amb THEN 'T95'
                        WHEN v_col >= 0.85 * v_amb THEN 'T85' ELSE 'NINGUNO' END;
    END IF;
    v_base := jsonb_build_object('cumple_segura', cs, 'cumple_retadora', cr, 'comprometido', v_comp, 'tramo', v_tramo);

    IF v_alert OR (cs AND v_mora > v_max) THEN
        RETURN (v_base || jsonb_build_object('bloqueado', TRUE, 'bono', 0, 'puntos', 0, 'regla', 'RN-07',
            'explicacion', CASE WHEN v_alert
                THEN 'Hay una alerta de calidad pendiente: el pago queda retenido hasta resolverla.'
                ELSE format('La mora (%s%%) supera el máximo permitido (%s%%).',
                            replace(round(v_mora * 100, 1)::text, '.', ','), replace(round(v_max * 100, 1)::text, '.', ',')) END))::json;
    END IF;
    IF NOT cs THEN
        RETURN (v_base || jsonb_build_object('cumple_retadora', FALSE, 'tramo', 'NINGUNO', 'bloqueado', FALSE, 'bono', 0, 'puntos', 0,
            'regla', 'RN-11',
            'explicacion', format('Quedaste bajo el piso de tu Segura (S/ %s): corresponde un plan de acompañamiento, no una sanción.',
                                  replace(to_char(v_seg, 'FM999G999G999'), ',', '.'))))::json;
    END IF;
    IF NOT cr THEN
        RETURN (v_base || jsonb_build_object('tramo', 'NINGUNO', 'bloqueado', FALSE,
            'bono', (p->'segura'->>'bono')::numeric, 'puntos', (p->'segura'->>'puntos')::integer, 'regla', 'RN-02',
            'explicacion', format('Aún no llegas a tu Segura (S/ %s): sumas puntos, sin bono.', replace(to_char(v_ret, 'FM999G999G999'), ',', '.'))))::json;
    END IF;

    IF v_tramo <> 'NINGUNO' THEN
        v_frac := (p->'ambiciosa'->'tramos'->>v_tramo)::numeric;
    END IF;
    v_pts := (p->'retadora'->>'puntos')::integer + round((p->'ambiciosa'->>'puntos_extra')::numeric * v_frac)::integer;

    IF v_comp THEN
        IF v_tramo = 'NINGUNO' THEN
            RETURN (v_base || jsonb_build_object('bloqueado', FALSE,
                'bono', round((p->'ambiciosa'->>'pago_no_llega')::numeric * v_bret, 2), 'puntos', v_pts, 'regla', 'RN-04',
                'explicacion', format('Te comprometiste con la Retadora y no llegaste al 85%%: cobras el %s%% del bono de la Segura.',
                                      round((p->'ambiciosa'->>'pago_no_llega')::numeric * 100))))::json;
        END IF;
        RETURN (v_base || jsonb_build_object('bloqueado', FALSE, 'bono', round(v_bret + v_frac * v_extra, 2), 'puntos', v_pts,
            'regla', 'RN-03',
            'explicacion', format('Compromiso cumplido en el tramo %s: bono de la Segura más el %s%% del extra de la Retadora.', v_tramo, round(v_frac * 100))))::json;
    END IF;
    RETURN (v_base || jsonb_build_object('bloqueado', FALSE, 'bono', v_bret, 'puntos', v_pts,
        'regla', CASE WHEN v_tramo <> 'NINGUNO' THEN 'RN-05' ELSE 'RN-02' END,
        'explicacion', CASE WHEN v_tramo <> 'NINGUNO'
            THEN 'Superaste la Segura y llegaste a un tramo de la Retadora sin comprometerte: cobras el bono de la Segura y los puntos extra, no el extra en soles.'
            ELSE 'Cumpliste la Segura: bono y puntos.' END))::json;
END
$function$;

-- Bonos de una oferta según los montos (misma fórmula del generador): {bono_retadora, extra, bono_ambiciosa}.
CREATE OR REPLACE FUNCTION meta.bonos_de(p_retadora numeric, p_ambiciosa numeric, p_regla json)
RETURNS json
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT json_build_object('bono_retadora', br, 'extra', ex, 'bono_ambiciosa', br + ex)
    FROM (SELECT round((p_regla->'retadora'->>'bono_pct')::numeric * p_retadora / 50) * 50 AS br,
                 round((p_regla->'ambiciosa'->>'extra_pct')::numeric * p_ambiciosa / 50) * 50 AS ex) b;
$function$;
