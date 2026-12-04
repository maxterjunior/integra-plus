-- Metas del ciclo (Segura, Retadora, Ambiciosa), avance y compromiso.
-- req: usuario_id, hoy, analista_id?, periodo?
-- El analista no ve sus metas hasta que Gerencia publica el ciclo; la jefatura sí.
-- contexto: cómo se presenta la pestaña Contexto (regla CONTEXTO_META, la edita Gerencia).
CREATE OR REPLACE FUNCTION meta.get_mi_meta(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := COALESCE((req->>'analista_id')::uuid, v_usuario);
    v_periodo  integer := COALESCE((req->>'periodo')::integer, kpi.periodo_de(v_hoy));
    v_propio   boolean := v_analista = v_usuario;
    v_ciclo    json;
    v_cid      integer;
    v_ofertas  json;
    v_avance   json;
    v_comp     json;
    v_regla    json;
    v_ret      json;
    v_motivo   text;
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);
    v_ciclo := meta.ciclo_de_analista(v_analista, v_periodo);
    v_cid := (v_ciclo->>'ciclo_id')::integer;

    IF v_propio AND v_ciclo->>'estado' NOT IN ('PUBLICADO', 'CERRADO', 'LIQUIDADO') THEN
        RETURN json_build_object('hoy', v_hoy, 'ciclo', v_ciclo, 'ofertas', '[]'::json, 'avance', NULL, 'compromiso', NULL,
            'puedeComprometerse', json_build_object('valor', FALSE, 'motivo', 'Tus metas se publican cuando Gerencia apruebe el ciclo.'));
    END IF;

    v_ofertas := meta.ofertas_de(v_cid, v_analista);
    v_avance := meta.avance_de(v_cid, v_analista, v_hoy);
    v_comp := meta.compromiso_de(v_cid, v_analista);
    v_regla := inc.regla_vigente('MI_META', v_periodo);
    SELECT x INTO v_ret FROM json_array_elements(v_ofertas) x WHERE x->>'nivel_meta' = 'RETADORA';

    v_motivo := CASE
        WHEN NOT v_propio THEN 'Solo el analista puede comprometerse.'
        WHEN v_ciclo->>'estado' <> 'PUBLICADO' THEN 'El ciclo no está abierto.'
        WHEN v_periodo <> kpi.periodo_de(v_hoy) THEN 'Solo puedes comprometerte en el ciclo del mes en curso.'
        WHEN v_comp IS NOT NULL THEN format('Ya tienes un compromiso (%s).', v_comp->>'estado')
        -- RN-06: pasado el día límite, la Retadora se desbloquea al cumplir la Segura
        WHEN extract(day FROM v_hoy) > (v_regla->'p'->>'compromiso_dia_max')::integer
             AND COALESCE((v_avance->>'colocado')::float8, 0) < COALESCE((v_ret->>'monto_vigente')::float8, 'infinity')
            THEN format('Se desbloquea al cumplir tu Segura de S/ %s (el plazo para elegirla antes venció el día %s).',
                        replace(to_char((v_ret->>'monto_vigente')::numeric, 'FM999,999,990'), ',', '.'),
                        v_regla->'p'->>'compromiso_dia_max')
    END;

    IF v_avance IS NOT NULL AND v_ret IS NOT NULL THEN
        v_avance := (v_avance::jsonb || jsonb_build_object(
            'pct_retadora', (v_avance->>'colocado')::float8 / (v_ret->>'monto_vigente')::float8,
            'falta_retadora', greatest(0, (v_ret->>'monto_vigente')::float8 - (v_avance->>'colocado')::float8)))::json;
    END IF;

    RETURN json_build_object('hoy', v_hoy, 'ciclo', v_ciclo, 'ofertas', v_ofertas, 'avance', v_avance, 'compromiso', v_comp,
        'puedeComprometerse', json_build_object('valor', v_motivo IS NULL, 'motivo', v_motivo),
        'contexto', meta.contexto_vigente());
END
$function$;
