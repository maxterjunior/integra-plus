-- "Tu yo del futuro": proyecta bono, puntos y nivel con lo que el analista planea colocar.
-- Usa meta.liquidar, la misma regla del cierre. Deja registro en meta.simulacion.
-- Todos los criterios dan puntos, con los valores que fija Gerencia en su mantenedor (meta.save_parametros_metas):
-- cada renovación, nuevo desembolso y cliente recuperado (regla MI_META, bloqueados por RN-07 como la meta). Cada
-- cliente recuperado suma además monto_recuperado a la colocación.
-- Colaboración (respuestas del buzón de dudas que a un colega le ayudaron) y aprendizaje (cursos y minicursos)
-- NO suman colocación ni bono: solo puntos, con los valores y topes del mes de la regla DESARROLLO, descontando
-- lo que el analista ya ganó este mes. No los bloquea la calidad de cartera (RN-07): premian el desarrollo.
-- req: usuario_id, hoy, ahora, analista_id?, renovaciones, nuevos, recuperados, monto_renovacion?, monto_nuevo?,
--      colaboraciones?, minicursos?, cursos?
CREATE OR REPLACE FUNCTION meta.simular_meta(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_analista uuid := COALESCE((req->>'analista_id')::uuid, v_usuario);
    v_periodo  integer := kpi.periodo_de(v_hoy);
    v_ren      integer := (req->>'renovaciones')::integer;
    v_nue      integer := (req->>'nuevos')::integer;
    v_rec      integer := (req->>'recuperados')::integer;
    v_colab    integer := COALESCE((req->>'colaboraciones')::integer, 0);
    v_mini     integer := COALESCE((req->>'minicursos')::integer, 0);
    v_cur      integer := COALESCE((req->>'cursos')::integer, 0);
    v_des      json;
    v_mes      json;
    v_libre_c  integer;
    v_libre_a  integer;
    v_colab_ok integer;
    v_mini_ok  integer;
    v_cur_ok   integer;
    v_p_meta   integer;
    v_p_gest   integer;
    v_p        jsonb;
    v_mrec     numeric;
    v_p_colab  integer;
    v_p_apr    integer;
    v_ciclo    json;
    v_cid      integer;
    v_ofertas  json;
    seg json; ret json; amb json;
    v_avance   json;
    v_comp     json;
    v_alertas  integer;
    v_regla    json;
    v_mren     numeric;
    v_mnue     numeric;
    v_col      numeric;
    v_mora     numeric;
    v_res      json;
    v_puntos   integer;
    v_saldo    json;
    v_prob     float8;
    v_entradas json;
    v_resultado json;
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);
    v_ciclo := meta.ciclo_de_analista(v_analista, v_periodo);
    v_cid := (v_ciclo->>'ciclo_id')::integer;
    v_ofertas := meta.ofertas_de(v_cid, v_analista);
    SELECT x INTO seg FROM json_array_elements(v_ofertas) x WHERE x->>'nivel_meta' = 'SEGURA';
    SELECT x INTO ret FROM json_array_elements(v_ofertas) x WHERE x->>'nivel_meta' = 'RETADORA';
    SELECT x INTO amb FROM json_array_elements(v_ofertas) x WHERE x->>'nivel_meta' = 'AMBICIOSA';
    IF seg IS NULL OR ret IS NULL OR amb IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, 'Las metas del ciclo no existen.');
    END IF;

    -- montos promedio de los últimos 6 meses del propio analista, salvo que los indique
    SELECT round(avg(monto_desembolsado) FILTER (WHERE tipo_operacion = 'RENOVACION') / 50) * 50,
           round(avg(monto_desembolsado) FILTER (WHERE tipo_operacion = 'NUEVO') / 50) * 50
    INTO v_mren, v_mnue
    FROM core.credito
    WHERE analista_origen_id = v_analista AND fecha_desembolso > v_hoy - interval '6 months';
    v_mren := COALESCE((req->>'monto_renovacion')::numeric, v_mren, 8000);
    v_mnue := COALESCE((req->>'monto_nuevo')::numeric, v_mnue, 6000);

    v_avance := meta.avance_de(v_cid, v_analista, v_hoy);
    v_comp := meta.compromiso_de(v_cid, v_analista);
    SELECT count(*) INTO v_alertas FROM core.alerta_calidad WHERE analista_id = v_analista AND estado = 'PENDIENTE';
    v_regla := inc.regla_vigente('MI_META', v_periodo);
    v_p := meta.con_criterios((v_regla->'p')::jsonb);
    v_mrec := (v_p->>'monto_recuperado')::numeric;

    v_col := COALESCE((v_avance->>'colocado')::numeric, 0) + v_ren * v_mren + v_nue * v_mnue + v_rec * v_mrec;
    v_mora := COALESCE((v_avance->>'mora')::numeric, 0);
    v_res := meta.liquidar(json_build_object(
        'colocado', v_col, 'mora', v_mora, 'mora_max', ret->'mora_max',
        'segura', seg->'monto_vigente', 'retadora', ret->'monto_vigente', 'ambiciosa', amb->'monto_vigente',
        'comprometido', v_comp->>'estado' = 'CONFIRMADO', 'alerta_calidad', v_alertas > 0,
        'bono_retadora', ret->'bono_soles',
        'extra_ambiciosa', (amb->>'bono_soles')::numeric - (ret->>'bono_soles')::numeric,
        'regla', v_regla->'p'));
    v_p_meta := (v_res->>'puntos')::integer;
    v_p_gest := CASE WHEN (v_res->>'bloqueado')::boolean THEN 0
                     ELSE v_ren * (v_p->>'puntos_renovacion')::integer + v_nue * (v_p->>'puntos_nuevo')::integer
                          + v_rec * (v_p->>'puntos_recuperado')::integer END;

    -- desarrollo: hasta lo que queda del tope del mes (primero los cursos, que dan más puntos)
    v_des := inc.regla_desarrollo(v_periodo)->'p';
    v_mes := inc.desarrollo_del_mes(v_analista, v_periodo);
    v_libre_c := greatest(0, (v_des->'colaboracion'->>'tope_mes')::integer - (v_mes->>'colaboraciones')::integer);
    v_libre_a := greatest(0, (v_des->'aprendizaje'->>'tope_mes')::integer - (v_mes->>'cursos')::integer);
    v_colab_ok := least(v_colab, v_libre_c);
    v_cur_ok := least(v_cur, v_libre_a);
    v_mini_ok := least(v_mini, v_libre_a - v_cur_ok);
    v_p_colab := v_colab_ok * (v_des->'colaboracion'->>'puntos_util')::integer;
    v_p_apr := v_cur_ok * (v_des->'aprendizaje'->>'puntos_curso')::integer
               + v_mini_ok * (v_des->'aprendizaje'->>'puntos_minicurso')::integer;
    v_puntos := v_p_meta + v_p_gest + v_p_colab + v_p_apr;
    v_saldo := inc.saldo_puntos(v_analista, v_hoy);
    v_prob := meta.prob_desplazada((amb->>'probabilidad')::float8, (amb->>'monto_vigente')::float8, v_col::float8,
                                   meta.sd_desde((amb->'percentiles')::jsonb, (amb->>'monto_vigente')::float8));

    v_entradas := json_build_object('renovaciones', v_ren, 'nuevos', v_nue, 'recuperados', v_rec,
                                    'monto_renovacion', v_mren, 'monto_nuevo', v_mnue, 'monto_recuperado', v_mrec,
                                    'colaboraciones', v_colab, 'minicursos', v_mini, 'cursos', v_cur);
    v_resultado := json_build_object(
        'colocacion', v_col,
        'pct_ambiciosa', round(v_col / (amb->>'monto_vigente')::numeric, 2),
        'tramo', v_res->>'tramo',
        'bono', (v_res->>'bono')::numeric,
        'puntos', v_puntos,
        'puntos_detalle', json_build_object('meta', v_p_meta, 'gestion', v_p_gest, 'colaboracion', v_p_colab, 'aprendizaje', v_p_apr),
        'puntos_12m', (v_saldo->>'puntos_12m')::integer + v_puntos,
        'nivel_actual', inc.nivel_de((v_saldo->>'puntos_12m')::integer)->>'nivel',
        'nivel', inc.nivel_de((v_saldo->>'puntos_12m')::integer + v_puntos)->>'nivel',
        'probabilidad', round(v_prob::numeric, 2),
        'regla', v_res->>'regla',
        'explicacion', v_res->>'explicacion');

    INSERT INTO meta.simulacion (analista_id, ciclo_id, entradas, resultado, regla_version_id, creado_en)
    VALUES (v_analista, v_cid, v_entradas::jsonb, v_resultado::jsonb, (v_regla->>'id')::integer, (req->>'ahora')::timestamptz);

    RETURN (jsonb_build_object(
        'entradas', jsonb_build_object('renovaciones', v_ren, 'nuevos', v_nue, 'recuperados', v_rec,
                                       'montoRenovacion', v_mren, 'montoNuevo', v_mnue, 'montoRecuperado', v_mrec,
                                       'colaboraciones', v_colab, 'minicursos', v_mini, 'cursos', v_cur),
        'desarrollo', jsonb_build_object(
            'regla', v_des,
            'mes', v_mes,
            'contadas', jsonb_build_object('colaboraciones', v_colab_ok, 'minicursos', v_mini_ok, 'cursos', v_cur_ok),
            'topado', v_colab_ok < v_colab OR v_mini_ok < v_mini OR v_cur_ok < v_cur),
        -- lo que aporta cada criterio (para que la pantalla no tenga valores fijos)
        'criterios', jsonb_build_object(
            'renovacion', jsonb_build_object('puntos', (v_p->>'puntos_renovacion')::integer, 'monto', v_mren),
            'nuevo', jsonb_build_object('puntos', (v_p->>'puntos_nuevo')::integer, 'monto', v_mnue),
            'recuperado', jsonb_build_object('puntos', (v_p->>'puntos_recuperado')::integer, 'monto', v_mrec)),
        'colocado_hoy', COALESCE((v_avance->>'colocado')::numeric, 0),
        'mora_hoy', v_mora
    ) || v_resultado::jsonb)::json;
END
$function$;
