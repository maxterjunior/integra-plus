-- Perfilado y ponderación del analista.
-- Ninguna cifra de negocio está fija aquí: topes y supuestos por categoría, ventanas de tiempo, tramos de mora,
-- métricas y pesos de cada dimensión, señales de fuga con sus umbrales y tramos de provisión se leen de
-- inc.regla_version (PERFIL_CATEGORIAS, PERFIL_PONDERACION, PROVISION_SBS). Cambiar una regla cambia el
-- perfil al instante: kpi.save_parametros_perfil crea una versión nueva y el cálculo usa la última.

-- Tasa de provisión para unos días de atraso según los tramos [{hasta, tasa}] (hasta NULL = sin tope).
CREATE OR REPLACE FUNCTION kpi.tasa_provision(p_dias integer, p_tramos jsonb)
RETURNS numeric
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT (t->>'tasa')::numeric
    FROM jsonb_array_elements(p_tramos) t
    WHERE t->>'hasta' IS NULL OR p_dias <= (t->>'hasta')::integer
    ORDER BY (t->>'hasta')::integer NULLS LAST
    LIMIT 1;
$function$;

-- Lleva un valor a 0..1 entre "desde" (0) y "hasta" (1). NULL si no hay valor.
CREATE OR REPLACE FUNCTION kpi.escalar(p_valor numeric, p_desde numeric, p_hasta numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT CASE WHEN p_valor IS NULL THEN NULL
                WHEN p_hasta = p_desde THEN (p_valor >= p_hasta)::integer
                ELSE least(greatest((p_valor - p_desde) / (p_hasta - p_desde), 0), 1) END;
$function$;

-- Variables crudas del perfil de todos los analistas en un periodo cerrado.
-- Devuelve por analista: secciones descriptivas (perfil, cartera, calidad, productividad, incentivos),
-- "metricas" (lo que entra a las dimensiones de desempeño) y "senales" (valores crudos de fuga).
CREATE OR REPLACE FUNCTION kpi.perfil_variables(p_periodo integer)
RETURNS TABLE (analista_id uuid, agencia_id integer, categoria text, datos jsonb)
LANGUAGE plpgsql STABLE
AS $function$
#variable_conflict use_column
DECLARE
    v_cat   jsonb := (inc.regla_vigente('PERFIL_CATEGORIAS', p_periodo)->'p')::jsonb;
    v_pon   jsonb := (inc.regla_vigente('PERFIL_PONDERACION', p_periodo)->'p')::jsonb;
    v_prov  jsonb := (inc.regla_vigente('PROVISION_SBS', p_periodo)->'p')::jsonb;
    v_w     jsonb;
    v_rec_m integer;  v_base_m integer;  v_dias integer;  v_hist_m integer;  v_comp_m integer;
    v_fin date;  v_rec_ini integer;  v_base_ini integer;  v_base_fin integer;  v_hist_ini integer;  v_comp_ini integer;
    v_rec_ini_d date;  v_base_ini_d date;  v_base_fin_d date;  v_hist_ini_d date;  v_comp_ini_d date;
    v_dias_temprana integer;  v_dias_mora integer;  v_dias_dura integer;
BEGIN
    v_w := v_pon->'ventanas';
    v_rec_m := (v_w->>'reciente_meses')::integer;   v_base_m := (v_w->>'base_meses')::integer;
    v_dias := (v_w->>'senales_dias')::integer;      v_hist_m := (v_w->>'historia_meses')::integer;
    v_comp_m := (v_w->>'compromiso_meses')::integer;
    v_dias_temprana := (v_pon->'calidad'->'mora_dias'->>'temprana')::integer;
    v_dias_mora := (v_pon->'calidad'->'mora_dias'->>'mora')::integer;
    v_dias_dura := (v_pon->'calidad'->'mora_dias'->>'dura')::integer;
    IF v_rec_m IS NULL OR v_base_m IS NULL OR v_dias IS NULL OR v_hist_m IS NULL OR v_comp_m IS NULL
       OR v_dias_temprana IS NULL OR v_dias_mora IS NULL OR v_dias_dura IS NULL THEN
        PERFORM aud.fallar('SIN_PARAMETRO', 409, 'Faltan ventanas o tramos de mora en la regla PERFIL_PONDERACION.');
    END IF;

    SELECT fecha_fin INTO v_fin FROM kpi.periodo WHERE periodo_id = p_periodo;
    IF v_fin IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, format('El periodo %s no existe.', p_periodo));
    END IF;
    v_rec_ini  := kpi.sumar_periodo(p_periodo, 1 - v_rec_m);
    v_base_fin := kpi.sumar_periodo(v_rec_ini, -1);
    v_base_ini := kpi.sumar_periodo(v_base_fin, 1 - v_base_m);
    v_hist_ini := kpi.sumar_periodo(p_periodo, 1 - v_hist_m);
    v_comp_ini := kpi.sumar_periodo(p_periodo, 1 - v_comp_m);
    v_rec_ini_d  := make_date(v_rec_ini / 100, v_rec_ini % 100, 1);
    v_base_ini_d := make_date(v_base_ini / 100, v_base_ini % 100, 1);
    v_base_fin_d := v_rec_ini_d - 1;
    v_hist_ini_d := make_date(v_hist_ini / 100, v_hist_ini % 100, 1);
    v_comp_ini_d := make_date(v_comp_ini / 100, v_comp_ini % 100, 1);

    RETURN QUERY
    WITH an AS (
        SELECT a.analista_id, a.agencia_id, a.categoria, a.fecha_ingreso, a.fecha_nacimiento, a.segmento_cartera,
               ag.nombre AS agencia, z.zona_id, z.nombre AS zona, z.tipo AS zona_tipo,
               u.nombres || ' ' || u.apellidos AS nombre, v_cat->a.categoria AS pc
        FROM org.analista a
        JOIN org.usuario u ON u.usuario_id = a.analista_id
        JOIN org.agencia ag ON ag.agencia_id = a.agencia_id
        JOIN org.zona z ON z.zona_id = ag.zona_id
        WHERE a.fecha_ingreso <= v_fin
    ),
    tray AS (
        SELECT t.analista_id,
               count(*) FILTER (WHERE t.evento = 'ASCENSO') AS ascensos,
               count(*) FILTER (WHERE t.evento = 'REINGRESO') AS reingresos,
               max(t.fecha) FILTER (WHERE t.evento = 'ASCENSO') AS ultimo_ascenso,
               max(t.fecha) FILTER (WHERE t.evento IN ('INGRESO', 'ASCENSO')) AS en_categoria_desde,
               -- días fuera de la Caja: suma de (reingreso − salida)
               COALESCE(sum(CASE t.evento WHEN 'REINGRESO' THEN t.fecha - v_fin
                                          WHEN 'SALIDA' THEN v_fin - t.fecha END), 0) AS dias_fuera
        FROM org.analista_trayectoria t WHERE t.fecha <= v_fin GROUP BY 1
    ),
    recurrente AS (
        SELECT c.cliente_id FROM core.credito c WHERE c.fecha_desembolso <= v_fin
        GROUP BY 1 HAVING count(*) >= (v_pon->'cartera'->>'creditos_para_recurrente')::integer
    ),
    cart AS (
        SELECT sm.analista_id,
               sum(sm.saldo_capital) AS saldo,
               count(DISTINCT c.cliente_id) AS clientes,
               count(*) AS creditos,
               avg(c.monto_desembolsado) AS ticket,
               sum(sm.saldo_capital) FILTER (WHERE pr.tipo_credito IN
                   (SELECT jsonb_array_elements_text(v_pon->'cartera'->'tipos_credito_personal'))) AS saldo_personal,
               count(DISTINCT c.cliente_id) FILTER (WHERE r.cliente_id IS NOT NULL) AS recurrentes,
               avg((v_fin - cl.fecha_alta) / 365.25) AS antiguedad_clientes,
               sum(sm.saldo_capital * c.tasa_tea) AS tasa_x_saldo,
               sum(sm.saldo_capital) FILTER (WHERE sm.dias_atraso > v_dias_temprana) AS s_temprana,
               sum(sm.saldo_capital) FILTER (WHERE sm.dias_atraso > v_dias_mora) AS s_mora,
               sum(sm.saldo_capital) FILTER (WHERE sm.dias_atraso > v_dias_dura) AS s_dura,
               sum(sm.saldo_capital * kpi.tasa_provision(sm.dias_atraso, v_prov->'tramos')) AS provision,
               sum(sm.saldo_capital) FILTER (WHERE sm.reprogramado OR c.tipo_operacion IN
                   (SELECT jsonb_array_elements_text(v_pon->'calidad'->'operaciones_refinanciadas'))) AS s_refinanciado
        FROM core.saldo_mensual sm
        JOIN core.credito c ON c.credito_id = sm.credito_id
        JOIN core.producto pr ON pr.producto_id = c.producto_id
        JOIN core.cliente cl ON cl.cliente_id = c.cliente_id
        LEFT JOIN recurrente r ON r.cliente_id = c.cliente_id
        WHERE sm.periodo_id = p_periodo AND sm.saldo_capital > 0
        GROUP BY 1
    ),
    saldo_antes AS (
        SELECT sm.analista_id, sum(sm.saldo_capital) AS saldo
        FROM core.saldo_mensual sm
        WHERE sm.periodo_id = kpi.sumar_periodo(p_periodo, -v_rec_m) GROUP BY 1
    ),
    k AS (
        SELECT iv.analista_id,
               max(iv.valor) FILTER (WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id = p_periodo) AS colocacion,
               max(iv.valor) FILTER (WHERE iv.indicador_id = 'NRO_DESEMBOLSOS' AND iv.periodo_id = p_periodo) AS desembolsos,
               max(iv.valor) FILTER (WHERE iv.indicador_id = 'CLIENTES_NUEVOS' AND iv.periodo_id = p_periodo) AS clientes_nuevos,
               max(iv.valor) FILTER (WHERE iv.indicador_id = 'TASA_RENOVACION' AND iv.periodo_id = p_periodo) AS tasa_renovacion,
               max(iv.valor) FILTER (WHERE iv.indicador_id = 'TASA_DEVOLUCION' AND iv.periodo_id = p_periodo) AS tasa_devolucion,
               -- promedios mensuales: un mes sin fila cuenta como cero
               COALESCE(sum(iv.valor) FILTER (WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id >= v_rec_ini), 0) / v_rec_m AS col_rec,
               COALESCE(sum(iv.valor) FILTER (WHERE iv.indicador_id = 'COLOCACION' AND iv.periodo_id <= v_base_fin), 0) / v_base_m AS col_base,
               COALESCE(sum(iv.valor) FILTER (WHERE iv.indicador_id = 'EXPEDIENTES' AND iv.periodo_id >= v_rec_ini), 0) / v_rec_m AS exp_rec,
               COALESCE(sum(iv.valor) FILTER (WHERE iv.indicador_id = 'EXPEDIENTES' AND iv.periodo_id <= v_base_fin), 0) / v_base_m AS exp_base
        FROM kpi.indicador_valor iv
        WHERE iv.periodo_id BETWEEN v_base_ini AND p_periodo
        GROUP BY 1
    ),
    formacion AS (
        SELECT an.analista_id, COALESCE(sum(iv.valor), 0) AS valor
        FROM an LEFT JOIN kpi.indicador_valor iv
          ON iv.analista_id = an.analista_id AND iv.indicador_id = an.pc->'formacion'->>'indicador'
         AND iv.periodo_id BETWEEN v_comp_ini AND p_periodo
        GROUP BY 1
    ),
    meta AS (
        SELECT DISTINCT ON (o.analista_id) o.analista_id, o.monto_vigente
        FROM meta.oferta o JOIN meta.ciclo c ON c.ciclo_id = o.ciclo_id
        WHERE c.periodo_id = p_periodo AND o.nivel_meta = v_pon->'productividad'->>'nivel_meta'
        ORDER BY o.analista_id, o.version DESC
    ),
    liq AS (
        SELECT d.analista_id, c.periodo_id, d.bono_soles
        FROM meta.liquidacion_detalle d
        JOIN meta.liquidacion l ON l.liquidacion_id = d.liquidacion_id
        JOIN meta.ciclo c ON c.ciclo_id = l.ciclo_id
        WHERE c.periodo_id <= p_periodo
    ),
    bono AS (
        SELECT l.analista_id,
               max(l.bono_soles) FILTER (WHERE l.periodo_id = p_periodo) AS bono_ultimo,
               jsonb_agg(jsonb_build_object('periodo', l.periodo_id, 'bono', l.bono_soles) ORDER BY l.periodo_id)
                   FILTER (WHERE l.periodo_id >= v_hist_ini) AS bonos,
               count(*) FILTER (WHERE l.periodo_id > COALESCE(u.ultimo_con_bono, 0)) AS meses_sin_bono
        FROM liq l
        LEFT JOIN (SELECT analista_id, max(periodo_id) AS ultimo_con_bono FROM liq WHERE bono_soles > 0 GROUP BY 1) u
               ON u.analista_id = l.analista_id
        GROUP BY 1
    ),
    mis AS (
        SELECT m.analista_id, count(*) AS cumplidas
        FROM mis.mision_asignacion m
        WHERE m.estado = 'CUMPLIDA' AND m.fecha_fin BETWEEN v_comp_ini_d AND v_fin GROUP BY 1
    ),
    niv AS (
        SELECT n.analista_id, n.nivel, n.puntos_12m FROM inc.nivel_analista n WHERE n.periodo_id = p_periodo
    ),
    reco AS (
        SELECT r.analista_id, count(*) AS n, max(r.fecha) AS ultimo
        FROM inc.reconocimiento r WHERE r.fecha BETWEEN v_hist_ini_d AND v_fin GROUP BY 1
    ),
    vis AS (
        SELECT v.analista_id,
               count(*) FILTER (WHERE v.fecha >= v_rec_ini_d)::numeric / v_rec_m AS rec,
               count(*) FILTER (WHERE v.fecha <= v_base_fin_d)::numeric / v_base_m AS base
        FROM core.visita v WHERE v.fecha BETWEEN v_base_ini_d AND v_fin GROUP BY 1
    ),
    aus AS (
        SELECT a.analista_id, sum(a.dias) AS dias, count(*) AS veces
        FROM org.analista_ausencia a
        WHERE NOT a.programada AND a.desde BETWEEN v_fin - v_dias AND v_fin GROUP BY 1
    ),
    canc AS (
        -- créditos cancelados antes de tiempo, dentro de la ventana, que el cliente no renovó
        SELECT c.analista_origen_id AS analista_id, count(*) AS n
        FROM core.credito c
        JOIN (SELECT p.credito_id, max(p.fecha_evento) AS ultimo
              FROM core.pago p
              WHERE p.credito_id IN (SELECT credito_id FROM core.credito WHERE estado = 'CANCELADO')
              GROUP BY 1) pg ON pg.credito_id = c.credito_id
        WHERE c.estado = 'CANCELADO'
          AND pg.ultimo BETWEEN v_fin - v_dias AND v_fin
          AND pg.ultimo < c.fecha_vencimiento - (v_pon->'cancelacion_anticipada'->>'dias_antes_vencimiento')::integer
          AND NOT EXISTS (SELECT 1 FROM core.credito r WHERE r.credito_origen_id = c.credito_id)
        GROUP BY 1
    ),
    comp AS (
        SELECT an.analista_id, max(cz.intensidad) AS intensidad,
               jsonb_agg(jsonb_build_object('periodo', cz.periodo_id, 'entidad', cz.entidad, 'tipo', cz.tipo,
                                            'intensidad', cz.intensidad, 'detalle', cz.detalle)
                         ORDER BY cz.periodo_id DESC) AS eventos
        FROM an JOIN org.competencia_zona cz ON cz.zona_id = an.zona_id
        WHERE cz.periodo_id BETWEEN v_rec_ini AND p_periodo
          AND cz.tipo IN (SELECT jsonb_array_elements_text(v_pon->'competencia'->'tipos'))
        GROUP BY 1
    ),
    b AS (
        SELECT an.*, tr.ascensos, tr.reingresos, tr.ultimo_ascenso, tr.en_categoria_desde,
               (v_fin - an.fecha_ingreso - COALESCE(tr.dias_fuera, 0)) / 365.25 AS antig,
               date_part('year', age(v_fin, an.fecha_nacimiento)) AS edad,
               ca.saldo, ca.clientes, ca.creditos, ca.ticket, ca.recurrentes, ca.antiguedad_clientes, ca.provision,
               ca.saldo_personal / NULLIF(ca.saldo, 0) AS pct_personal,
               ca.tasa_x_saldo / NULLIF(ca.saldo, 0) AS tasa_promedio,
               COALESCE(ca.s_temprana, 0) / NULLIF(ca.saldo, 0) AS mora_temprana,
               COALESCE(ca.s_mora, 0) / NULLIF(ca.saldo, 0) AS mora,
               COALESCE(ca.s_dura, 0) / NULLIF(ca.saldo, 0) AS mora_dura,
               COALESCE(ca.s_refinanciado, 0) / NULLIF(ca.saldo, 0) AS refinanciado_pct,
               ca.saldo / NULLIF((an.pc->'saldo'->>1)::numeric, 0) AS sat_saldo,
               ca.clientes / NULLIF((an.pc->'clientes'->>1)::numeric, 0) AS sat_clientes,
               (ca.saldo - sa.saldo) / v_rec_m AS crecimiento,
               k.colocacion, k.desembolsos, k.clientes_nuevos, k.tasa_renovacion, k.tasa_devolucion,
               k.col_rec, k.col_base, k.exp_rec, k.exp_base,
               me.monto_vigente AS meta, fo.valor AS formacion,
               bo.bono_ultimo, bo.bonos, bo.meses_sin_bono,
               COALESCE(mi.cumplidas, 0) AS misiones, ni.nivel, ni.puntos_12m,
               COALESCE(rc.n, 0) AS reconocimientos, rc.ultimo AS ultimo_reconocimiento,
               vi.rec AS vis_rec, vi.base AS vis_base,
               COALESCE(au.dias, 0) AS aus_dias, COALESCE(au.veces, 0) AS aus_veces,
               COALESCE(cn.n, 0) AS cancelaciones,
               COALESCE(co.intensidad, 0) AS competencia, co.eventos AS competencia_eventos
        FROM an
        LEFT JOIN tray tr ON tr.analista_id = an.analista_id
        LEFT JOIN cart ca ON ca.analista_id = an.analista_id
        LEFT JOIN saldo_antes sa ON sa.analista_id = an.analista_id
        LEFT JOIN k ON k.analista_id = an.analista_id
        LEFT JOIN formacion fo ON fo.analista_id = an.analista_id
        LEFT JOIN meta me ON me.analista_id = an.analista_id
        LEFT JOIN bono bo ON bo.analista_id = an.analista_id
        LEFT JOIN mis mi ON mi.analista_id = an.analista_id
        LEFT JOIN niv ni ON ni.analista_id = an.analista_id
        LEFT JOIN reco rc ON rc.analista_id = an.analista_id
        LEFT JOIN vis vi ON vi.analista_id = an.analista_id
        LEFT JOIN aus au ON au.analista_id = an.analista_id
        LEFT JOIN canc cn ON cn.analista_id = an.analista_id
        LEFT JOIN comp co ON co.analista_id = an.analista_id
    )
    SELECT b.analista_id, b.agencia_id, b.categoria, jsonb_build_object(
        'nombre', b.nombre, 'agencia', b.agencia, 'zona', b.zona, 'zona_tipo', b.zona_tipo,
        'perfil', jsonb_build_object(
            'categoria', b.categoria, 'segmento', b.segmento_cartera, 'fecha_ingreso', b.fecha_ingreso,
            'antiguedad_anios', round(b.antig, 1), 'rango_antiguedad', b.pc->'antiguedad_anios',
            'edad', b.edad, 'ascensos', COALESCE(b.ascensos, 0), 'ultimo_ascenso', b.ultimo_ascenso,
            'en_categoria_desde', b.en_categoria_desde, 'reingresos', COALESCE(b.reingresos, 0)),
        'cartera', jsonb_build_object(
            'saldo', round(b.saldo, 2), 'clientes', b.clientes, 'creditos', b.creditos,
            'ticket_promedio', round(b.ticket, 2),
            'pct_negocio', round(1 - COALESCE(b.pct_personal, 0), 4), 'pct_personal', round(COALESCE(b.pct_personal, 0), 4),
            'recurrentes_pct', round(b.recurrentes::numeric / NULLIF(b.clientes, 0), 4),
            'antiguedad_clientes_anios', round(b.antiguedad_clientes, 1),
            'saturacion_saldo', round(b.sat_saldo, 4), 'saturacion_clientes', round(b.sat_clientes, 4),
            'ideal', jsonb_build_object('saldo', b.pc->'saldo', 'clientes', b.pc->'clientes')),
        'calidad', jsonb_build_object(
            'mora_temprana', round(b.mora_temprana, 4), 'mora', round(b.mora, 4), 'mora_dura', round(b.mora_dura, 4),
            'mora_max', b.pc->'mora_max', 'tramos_dias', v_pon->'calidad'->'mora_dias',
            'provision', round(b.provision, 2), 'provision_pct', round(b.provision / NULLIF(b.saldo, 0), 4),
            'refinanciado_pct', round(b.refinanciado_pct, 4), 'tasa_promedio', round(b.tasa_promedio, 4),
            'tasa_devolucion', round(b.tasa_devolucion, 4)),
        'productividad', jsonb_build_object(
            'colocacion', b.colocacion, 'meta', b.meta, 'nivel_meta', v_pon->'productividad'->'nivel_meta',
            'cumplimiento_meta', round(b.colocacion / NULLIF(b.meta, 0), 4),
            'crecimiento_mensual', round(b.crecimiento, 2), 'meta_crecimiento', b.pc->'meta_crecimiento_mensual',
            'desembolsos', b.desembolsos, 'clientes_nuevos', b.clientes_nuevos, 'tasa_renovacion', b.tasa_renovacion),
        'incentivos', jsonb_build_object(
            'bono_ultimo', b.bono_ultimo, 'bonos', COALESCE(b.bonos, '[]'::jsonb), 'meses_sin_bono', b.meses_sin_bono,
            'distancia_meta', greatest(b.meta - COALESCE(b.colocacion, 0), 0),
            'formacion', jsonb_build_object('tipo', b.pc->'formacion'->'tipo', 'indicador', b.pc->'formacion'->'indicador',
                                            'valor', b.formacion, 'minimo', b.pc->'formacion'->'minimo'),
            'misiones_cumplidas', b.misiones, 'nivel', b.nivel, 'puntos_12m', b.puntos_12m,
            'reconocimientos', b.reconocimientos, 'ultimo_reconocimiento', b.ultimo_reconocimiento),
        'actividad', jsonb_build_object(
            'colocacion_reciente', round(b.col_rec, 2), 'colocacion_base', round(b.col_base, 2),
            'expedientes_reciente', round(b.exp_rec, 2), 'expedientes_base', round(b.exp_base, 2),
            'visitas_reciente', round(b.vis_rec, 2), 'visitas_base', round(b.vis_base, 2),
            'ausencias_no_programadas', jsonb_build_object('dias', b.aus_dias, 'veces', b.aus_veces),
            'cancelaciones_anticipadas', b.cancelaciones, 'competencia', COALESCE(b.competencia_eventos, '[]'::jsonb)),
        'metricas', jsonb_build_object(
            'cumplimiento_meta', b.colocacion / NULLIF(b.meta, 0),
            'cumplimiento_crecimiento', b.crecimiento / NULLIF((b.pc->>'meta_crecimiento_mensual')::numeric, 0),
            'desembolsos', b.desembolsos, 'clientes_nuevos', b.clientes_nuevos, 'tasa_renovacion', b.tasa_renovacion,
            'mora_vs_max', b.mora / NULLIF((b.pc->>'mora_max')::numeric, 0),
            'mora_temprana', b.mora_temprana, 'mora', b.mora, 'mora_dura', b.mora_dura,
            'provision_pct', b.provision / NULLIF(b.saldo, 0),
            'refinanciado_pct', b.refinanciado_pct, 'tasa_devolucion', b.tasa_devolucion,
            'uso_capacidad', (least(b.sat_saldo, 1) + least(b.sat_clientes, 1)) / 2,
            'recurrentes_pct', b.recurrentes::numeric / NULLIF(b.clientes, 0),
            'antiguedad_clientes', b.antiguedad_clientes,
            'formacion_vs_minimo', b.formacion / NULLIF((b.pc->'formacion'->>'minimo')::numeric, 0),
            'misiones_cumplidas', b.misiones, 'puntos_12m', b.puntos_12m, 'reconocimientos', b.reconocimientos),
        'senales', jsonb_build_object(
            'caida_colocacion', 1 - b.col_rec / NULLIF(b.col_base, 0),
            'caida_visitas', 1 - b.vis_rec / NULLIF(b.vis_base, 0),
            'caida_expedientes', 1 - b.exp_rec / NULLIF(b.exp_base, 0),
            'ausencias_no_programadas', b.aus_dias,
            'cancelaciones_anticipadas', b.cancelaciones::numeric / NULLIF(b.clientes, 0),
            'meses_sin_bono', b.meses_sin_bono,
            'competencia_zona', b.competencia,
            'saturacion', greatest(b.sat_saldo, b.sat_clientes),
            'estancamiento', CASE WHEN b.pc->'antiguedad_anios'->>1 IS NULL THEN 0
                                  ELSE greatest(b.antig - (b.pc->'antiguedad_anios'->>1)::numeric, 0) END),
        'pc', b.pc
    )
    FROM b;
END
$function$;

-- Perfil completo con puntajes: desempeño (percentil de cada métrica entre todos los analistas del periodo,
-- ponderado según PERFIL_PONDERACION.desempeno) y riesgo de fuga (señales escaladas y ponderadas; la señal
-- clave de cada categoría se multiplica según PERFIL_CATEGORIAS.<cat>.fuga).
CREATE OR REPLACE FUNCTION kpi.perfil_puntajes(p_periodo integer)
RETURNS TABLE (analista_id uuid, agencia_id integer, perfil jsonb)
LANGUAGE plpgsql STABLE
AS $function$
#variable_conflict use_column
DECLARE
    v_pon jsonb := (inc.regla_vigente('PERFIL_PONDERACION', p_periodo)->'p')::jsonb;
BEGIN
    RETURN QUERY
    WITH v AS (SELECT * FROM kpi.perfil_variables(p_periodo)),
    -- desempeño: percentil por métrica, con la dirección del signo del peso
    met AS (
        SELECT v.analista_id, m.key AS metrica, m.value::numeric AS valor
        FROM v, jsonb_each_text(v.datos->'metricas') m WHERE m.value IS NOT NULL
    ),
    pr AS (
        SELECT met.*, (percent_rank() OVER (PARTITION BY met.metrica ORDER BY met.valor))::numeric AS pct FROM met
    ),
    dim AS (
        SELECT pr.analista_id, d.key AS dimension, (d.value->>'peso')::numeric AS peso_dim,
               sum(abs(w.value::numeric) * CASE WHEN w.value::numeric < 0 THEN 1 - pr.pct ELSE pr.pct END)
                   / NULLIF(sum(abs(w.value::numeric)), 0) AS puntaje,
               jsonb_object_agg(pr.metrica, round((CASE WHEN w.value::numeric < 0 THEN 1 - pr.pct ELSE pr.pct END)::numeric * 100, 1)) AS detalle
        FROM jsonb_each(v_pon->'desempeno') d
        CROSS JOIN LATERAL jsonb_each_text(d.value->'metricas') w
        JOIN pr ON pr.metrica = w.key
        GROUP BY 1, 2, 3
    ),
    des AS (
        SELECT dim.analista_id,
               round(sum(dim.peso_dim * dim.puntaje) / NULLIF(sum(dim.peso_dim), 0) * 100, 1) AS indice,
               jsonb_object_agg(dim.dimension, jsonb_build_object('puntaje', round(dim.puntaje * 100, 1),
                                                                  'peso', dim.peso_dim, 'metricas', dim.detalle)) AS dimensiones
        FROM dim GROUP BY 1
    ),
    -- fuga: cada señal escalada a 0..1; la señal clave de la categoría pesa más
    sen AS (
        SELECT v.analista_id, s.key AS senal, (v.datos->'senales'->>s.key)::numeric AS valor,
               kpi.escalar((v.datos->'senales'->>s.key)::numeric, (s.value->>'desde')::numeric, (s.value->>'hasta')::numeric) AS puntaje,
               (s.value->>'peso')::numeric
                 * CASE WHEN s.key = v.datos->'pc'->'fuga'->>'senal_clave'
                        THEN COALESCE((v.datos->'pc'->'fuga'->>'multiplicador')::numeric, 1) ELSE 1 END AS peso
        FROM v CROSS JOIN LATERAL jsonb_each(v_pon->'fuga'->'senales') s
    ),
    fug AS (
        SELECT sen.analista_id,
               sum(sen.peso * sen.puntaje) FILTER (WHERE sen.puntaje IS NOT NULL)
                   / NULLIF(sum(sen.peso) FILTER (WHERE sen.puntaje IS NOT NULL), 0) AS puntaje,
               jsonb_object_agg(sen.senal, jsonb_build_object('valor', round(sen.valor, 4), 'puntaje', round(sen.puntaje, 3),
                                                              'peso', sen.peso)) AS senales,
               (SELECT COALESCE(jsonb_agg(x.senal ORDER BY x.aporte DESC), '[]'::jsonb) FROM (
                    SELECT s2.senal, s2.peso * s2.puntaje AS aporte FROM sen s2
                    WHERE s2.analista_id = sen.analista_id AND s2.puntaje > 0
                    ORDER BY aporte DESC LIMIT (v_pon->'fuga'->>'motivos_max')::integer) x) AS motivos
        FROM sen GROUP BY 1
    )
    SELECT v.analista_id, v.agencia_id,
           (v.datos - 'metricas' - 'senales' - 'pc') || jsonb_build_object(
               'analista_id', v.analista_id, 'agencia_id', v.agencia_id,
               'desempeno', jsonb_build_object('indice', des.indice, 'dimensiones', des.dimensiones),
               'fuga', jsonb_build_object(
                   'puntaje', round(fug.puntaje, 3),
                   'nivel', (SELECT u.key FROM jsonb_each_text(v_pon->'fuga'->'umbrales') u
                             WHERE COALESCE(fug.puntaje, 0) >= u.value::numeric ORDER BY u.value::numeric DESC LIMIT 1),
                   'nivel_tipico', v.datos->'pc'->'fuga'->'nivel_tipico',
                   'motivo_tipico', v.datos->'pc'->'fuga'->'motivo',
                   'senal_clave', v.datos->'pc'->'fuga'->'senal_clave',
                   'motivos', fug.motivos, 'senales', fug.senales,
                   'costo_salida', v.datos->'pc'->'costo_salida'->'nivel',
                   'prioridad_retencion', round(fug.puntaje * (v.datos->'pc'->'costo_salida'->>'factor')::numeric, 3)))
    FROM v
    LEFT JOIN des ON des.analista_id = v.analista_id
    LEFT JOIN fug ON fug.analista_id = v.analista_id;
END
$function$;

-- Perfil de los analistas visibles para el usuario (jefatura: su agencia; roles institucionales: todos).
-- Cada analista trae además "retencion" (ret.priorizacion): probabilidad del modelo, costo en soles, pérdida
-- esperada, causas, acciones y monto sugerido del fondo.
-- req: usuario_id, hoy, periodo? (por defecto el último cerrado), agencia?, analista_id?
CREATE OR REPLACE FUNCTION kpi.get_perfil_analistas(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid := (req->>'usuario_id')::uuid;
    v_hoy      date := (req->>'hoy')::date;
    v_periodo  integer;
    v_visibles integer[];
    v_bolsa    integer := kpi.sumar_periodo(kpi.periodo_de(v_hoy), 1);   -- bolsa del fondo de retención
    result1    json;
BEGIN
    IF NOT (org.es_institucional(v_usuario, v_hoy) OR cardinality(org.agencias_jefatura(v_usuario, v_hoy)) > 0) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'El perfilado solo lo ven la jefatura y los roles institucionales.');
    END IF;
    v_periodo := COALESCE((req->>'periodo')::integer, kpi.sumar_periodo(kpi.periodo_de(v_hoy), -1));
    v_visibles := org.agencias_visibles(v_usuario, v_hoy);

    SELECT json_build_object(
        'periodo', v_periodo,
        'reglas', (SELECT json_object_agg(c, json_build_object('id', r->'id', 'version', r->'version'))
                   FROM unnest(ARRAY['PERFIL_CATEGORIAS', 'PERFIL_PONDERACION', 'PROVISION_SBS']) c,
                        LATERAL inc.regla_vigente(c, v_periodo) r),
        -- retención (postgres/ret): modelo de fuga × costo de perder al analista; NULL si el periodo no está puntuado
        'retencion', json_build_object(
            'modelo', ret.resumen_modelo(v_periodo),
            'periodo_bolsa', v_bolsa,
            'parametros', (ret.parametros_de(v_periodo)).parametros,
            -- de dónde sale cada supuesto y los tramos de provisión: la pantalla los muestra junto a las fórmulas
            'notas', (ret.parametros_de(v_periodo)).notas,
            'tramos_provision', inc.regla_vigente('PROVISION_SBS', v_periodo)->'p'->'tramos',
            'fondo', (SELECT COALESCE(json_agg(f ORDER BY f.agencia), '[]'::json) FROM ret.fondo_retencion(v_periodo, v_bolsa) f
                      WHERE (v_visibles IS NULL OR f.agencia_id = ANY (v_visibles))
                        AND (req->>'agencia' IS NULL OR f.agencia_id = (req->>'agencia')::integer))),
        'analistas', COALESCE(json_agg(t.perfil || jsonb_build_object('retencion', rp.datos)
                                       ORDER BY (t.perfil->'desempeno'->>'indice')::numeric DESC NULLS LAST), '[]'::json))
    INTO result1
    FROM kpi.perfil_puntajes(v_periodo) t
    LEFT JOIN ret.priorizacion(v_periodo, v_bolsa) rp ON rp.analista_id = t.analista_id
    WHERE (v_visibles IS NULL OR t.agencia_id = ANY (v_visibles))
      AND (req->>'agencia' IS NULL OR t.agencia_id = (req->>'agencia')::integer)
      AND (req->>'analista_id' IS NULL OR t.analista_id = (req->>'analista_id')::uuid);
    RETURN result1;
END
$function$;

-- Desempeño del propio analista (gráfico de araña junto a sus informes): índice y puntaje por dimensión
-- (percentil frente a todos los analistas del mes) más el promedio de su agencia como referencia.
-- No expone el riesgo de fuga ni la retención: eso solo lo ven la jefatura y los roles institucionales.
-- req: usuario_id, hoy, periodo? (por defecto el último cerrado)
CREATE OR REPLACE FUNCTION kpi.get_mi_desempeno(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_periodo integer;
    result1   json;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM org.analista WHERE analista_id = v_usuario) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo un analista puede ver su propio desempeño.');
    END IF;
    v_periodo := COALESCE((req->>'periodo')::integer, kpi.sumar_periodo(kpi.periodo_de(v_hoy), -1));

    WITH t AS (SELECT * FROM kpi.perfil_puntajes(v_periodo)),
    yo AS (SELECT * FROM t WHERE t.analista_id = v_usuario),
    agencia AS (
        SELECT d.key AS dimension, round(avg((d.value->>'puntaje')::numeric), 1) AS puntaje
        FROM t JOIN yo ON yo.agencia_id = t.agencia_id
        CROSS JOIN LATERAL jsonb_each(COALESCE(t.perfil->'desempeno'->'dimensiones', '{}'::jsonb)) d
        GROUP BY 1
    )
    SELECT json_build_object(
        'periodo', v_periodo,
        'indice', yo.perfil->'desempeno'->'indice',
        'dimensiones', yo.perfil->'desempeno'->'dimensiones',
        'agencia', (SELECT json_object_agg(a.dimension, a.puntaje) FROM agencia a))
    INTO result1
    FROM yo;
    RETURN COALESCE(result1, json_build_object('periodo', v_periodo, 'indice', NULL, 'dimensiones', NULL, 'agencia', NULL));
END
$function$;

-- Parámetros vigentes del perfilado y su historial de versiones.
CREATE OR REPLACE FUNCTION kpi.get_parametros_perfil(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    result1 json;
BEGIN
    SELECT json_object_agg(codigo, json_build_object('vigente', vigente, 'versiones', versiones)) INTO result1
    FROM (
        SELECT r.codigo,
               (array_agg(json_build_object('id', r.regla_version_id, 'version', r.version, 'parametros', r.parametros,
                                            'aprobada_por', r.aprobada_por, 'aprobada_en', r.aprobada_en)
                          ORDER BY r.version DESC))[1] AS vigente,
               json_agg(json_build_object('id', r.regla_version_id, 'version', r.version, 'aprobada_en', r.aprobada_en)
                        ORDER BY r.version DESC) AS versiones
        FROM inc.regla_version r
        WHERE r.codigo IN ('PERFIL_CATEGORIAS', 'PERFIL_PONDERACION', 'PROVISION_SBS')
        GROUP BY r.codigo
    ) t;
    RETURN COALESCE(result1, '{}'::json);
END
$function$;

-- Valida la forma de los parámetros de una regla del perfilado (no sus valores de negocio).
CREATE OR REPLACE FUNCTION kpi.validar_parametros_perfil(p_codigo text, p jsonb)
RETURNS void
LANGUAGE plpgsql IMMUTABLE
AS $function$
DECLARE
    x record;
    y record;
BEGIN
    IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
        PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'Los parámetros deben ser un objeto JSON.');
    END IF;
    IF p_codigo = 'PERFIL_CATEGORIAS' THEN
        FOR x IN SELECT key, value FROM jsonb_each(p) LOOP
            IF jsonb_typeof(x.value->'saldo') <> 'array' OR jsonb_typeof(x.value->'clientes') <> 'array'
               OR (x.value->'saldo'->>1)::numeric <= 0 OR (x.value->'clientes'->>1)::numeric <= 0
               OR (x.value->'saldo'->>0)::numeric > (x.value->'saldo'->>1)::numeric
               OR (x.value->'clientes'->>0)::numeric > (x.value->'clientes'->>1)::numeric THEN
                PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422,
                    format('%s: saldo y clientes van como [mínimo, máximo] con máximo mayor que cero.', x.key));
            END IF;
            IF (x.value->>'mora_max') IS NULL OR (x.value->>'mora_max')::numeric NOT BETWEEN 0 AND 1
               OR (x.value->>'meta_crecimiento_mensual') IS NULL
               OR jsonb_typeof(x.value->'antiguedad_anios') <> 'array'
               OR x.value->'formacion'->>'indicador' IS NULL OR (x.value->'formacion'->>'minimo')::numeric <= 0
               OR x.value->'fuga'->>'senal_clave' IS NULL
               OR (x.value->'costo_salida'->>'factor') IS NULL THEN
                PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422,
                    format('%s: faltan mora_max (0 a 1), meta_crecimiento_mensual, antiguedad_anios, formacion, fuga o costo_salida.', x.key));
            END IF;
        END LOOP;
    ELSIF p_codigo = 'PERFIL_PONDERACION' THEN
        IF p->'ventanas' IS NULL OR p->'calidad'->'mora_dias' IS NULL OR p->'desempeno' IS NULL
           OR p->'fuga'->'senales' IS NULL OR p->'fuga'->'umbrales' IS NULL THEN
            PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'Faltan ventanas, calidad.mora_dias, desempeno o fuga (senales y umbrales).');
        END IF;
        FOR x IN SELECT key, value FROM jsonb_each(p->'desempeno') LOOP
            IF (x.value->>'peso')::numeric < 0 OR jsonb_typeof(x.value->'metricas') <> 'object' THEN
                PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, format('desempeno.%s: peso no negativo y metricas {nombre: peso con signo}.', x.key));
            END IF;
        END LOOP;
        FOR y IN SELECT key, value FROM jsonb_each(p->'fuga'->'senales') LOOP
            IF (y.value->>'peso')::numeric < 0 OR (y.value->>'desde') IS NULL OR (y.value->>'hasta') IS NULL THEN
                PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, format('fuga.senales.%s: lleva peso, desde y hasta.', y.key));
            END IF;
        END LOOP;
    ELSIF p_codigo = 'PROVISION_SBS' THEN
        IF jsonb_typeof(p->'tramos') <> 'array'
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'tramos') t WHERE (t->>'tasa')::numeric NOT BETWEEN 0 AND 1)
           OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'tramos') t WHERE t->>'hasta' IS NULL) THEN
            PERFORM aud.fallar('PARAMETROS_INVALIDOS', 422, 'tramos: [{hasta, tasa 0 a 1}] con un último tramo sin tope (hasta null).');
        END IF;
    ELSE
        PERFORM aud.fallar('NO_ENCONTRADO', 404, format('La regla %s no es del perfilado.', p_codigo));
    END IF;
END
$function$;

-- Crea una versión nueva de una regla del perfilado; el perfil la usa al instante.
-- req: usuario_id, hoy, ahora, ip, codigo, parametros? | restablecer (copia la versión 1), motivo?
CREATE OR REPLACE FUNCTION kpi.save_parametros_perfil(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario uuid := (req->>'usuario_id')::uuid;
    v_hoy     date := (req->>'hoy')::date;
    v_codigo  text := req->>'codigo';
    v_actual  inc.regla_version;
    v_nuevos  jsonb;
    v_id      integer;
BEGIN
    IF NOT org.tiene_rol(v_usuario, v_hoy, 'GERENCIA', 'COMITE', 'RRHH', 'ADMIN') THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'Solo Gerencia, Comité, RRHH o Admin pueden cambiar los parámetros del perfilado.');
    END IF;
    SELECT * INTO v_actual FROM inc.regla_version WHERE codigo = v_codigo ORDER BY version DESC LIMIT 1;
    IF v_actual.regla_version_id IS NULL THEN
        PERFORM aud.fallar('NO_ENCONTRADO', 404, format('No existe la regla %s.', v_codigo));
    END IF;
    IF COALESCE((req->>'restablecer')::boolean, false) THEN
        SELECT parametros INTO v_nuevos FROM inc.regla_version WHERE codigo = v_codigo ORDER BY version LIMIT 1;
    ELSE
        v_nuevos := (req->'parametros')::jsonb;
    END IF;
    PERFORM kpi.validar_parametros_perfil(v_codigo, v_nuevos);

    -- misma vigencia que la versión anterior: el perfil de cualquier periodo usa la última versión
    INSERT INTO inc.regla_version (codigo, version, parametros, vigente_desde_periodo, vigente_hasta_periodo, aprobada_por, aprobada_en)
    VALUES (v_codigo, v_actual.version + 1, v_nuevos, v_actual.vigente_desde_periodo, v_actual.vigente_hasta_periodo,
            v_usuario, COALESCE((req->>'ahora')::timestamptz, now()))
    RETURNING regla_version_id INTO v_id;

    PERFORM aud.registrar_bitacora(req, 'REGLA_NUEVA_VERSION', 'inc.regla_version', v_id::text,
        json_build_object('version', v_actual.version, 'parametros', v_actual.parametros),
        json_build_object('version', v_actual.version + 1, 'parametros', v_nuevos, 'motivo', req->>'motivo'));

    RETURN json_build_object('id', v_id, 'codigo', v_codigo, 'version', v_actual.version + 1, 'parametros', v_nuevos);
END
$function$;
