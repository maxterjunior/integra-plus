-- Ruta sugerida de gestión de clientes (vista del analista, "Mi Ruta").
-- Decide QUÉ clientes atender, CON QUÉ acción y POR QUÉ canal (visita o llamada). Todo es regla explicable
-- sobre la cartera vigente; el LLM (api/src/servicios/ruta.ts) solo ordena el recorrido y redacta los consejos,
-- y no puede agregar clientes ni cifras que no estén aquí.
--
-- Acciones y criterio:
--   COBRANZA            crédito con más de 30 días de atraso → visita (pesa en la mora que condiciona el bono)
--   COBRANZA_PREVENTIVA 1 a 30 días de atraso → llamada hasta 8 días, visita después
--   COYUNTURA           cliente priorizado por un evento de Coyuntura activo
--   RENOVAR             al día, ≥ 60% de cuotas vencidas (o vence en ≤ 60 días), buen historial, calificación NOR
--   RECUPERAR           sin crédito activo, canceló en los últimos 12 meses con buen historial → llamada
-- Canal de renovación: visita si no se le visita hace más de 90 días (hay que actualizar la evaluación), si no llamada.
--
-- "Previas evaluaciones" del analista: motivos de devolución de sus expedientes (6 meses), su mora frente al tope
-- de la Retadora y las sugerencias del último informe publicado. Salen en "aprendizajes" para que la ruta las use.
--
-- req: usuario_id, hoy, analista_id?, limite?
CREATE OR REPLACE FUNCTION meta.get_ruta_clientes(req json)
RETURNS json
LANGUAGE plpgsql
STABLE
AS $function$
DECLARE
    v_usuario  uuid    := (req->>'usuario_id')::uuid;
    v_hoy      date    := (req->>'hoy')::date;
    v_analista uuid    := COALESCE((req->>'analista_id')::uuid, v_usuario);
    v_limite   integer := least(greatest(COALESCE((req->>'limite')::integer, 20), 5), 40);
    v_periodo  integer := kpi.periodo_de(v_hoy);
    v_saldo_p  integer;
    v_cid      integer;
    v_ofertas  json;
    v_ret      json;
    v_amb      json;
    v_avance   json;
    v_colocado numeric := 0;
    v_objetivo numeric;
    v_nivel    text;
    v_falta    numeric;
    v_mora     numeric;
    v_mora_max numeric;
    v_dias     integer;
    v_mren     numeric;
    v_mnue     numeric;
    v_clientes json;
    v_resumen  json;
    v_devol    json;
    v_informe  json;
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);

    -- meta del ciclo: cuánto falta para la Retadora (o para la Ambiciosa si ya pasó la Retadora)
    v_cid := (meta.ciclo_de_analista(v_analista, v_periodo)->>'ciclo_id')::integer;
    IF v_cid IS NOT NULL THEN
        v_ofertas := meta.ofertas_de(v_cid, v_analista);
        SELECT x INTO v_ret FROM json_array_elements(v_ofertas) x WHERE x->>'nivel_meta' = 'RETADORA';
        SELECT x INTO v_amb FROM json_array_elements(v_ofertas) x WHERE x->>'nivel_meta' = 'AMBICIOSA';
        v_avance := meta.avance_de(v_cid, v_analista, v_hoy);
        v_colocado := COALESCE((v_avance->>'colocado')::numeric, 0);
        v_mora := (v_avance->>'mora')::numeric;
    END IF;
    v_mora_max := (v_ret->>'mora_max')::numeric;
    IF v_ret IS NOT NULL AND v_colocado < (v_ret->>'monto_vigente')::numeric THEN
        v_objetivo := (v_ret->>'monto_vigente')::numeric; v_nivel := 'RETADORA';
    ELSIF v_amb IS NOT NULL THEN
        v_objetivo := (v_amb->>'monto_vigente')::numeric; v_nivel := 'AMBICIOSA';
    END IF;
    v_falta := greatest(0, COALESCE(v_objetivo, 0) - v_colocado);

    -- días hábiles (lun-sáb) que quedan del mes, hoy incluido
    SELECT count(*) INTO v_dias
    FROM generate_series(v_hoy, (date_trunc('month', v_hoy) + interval '1 month - 1 day')::date, interval '1 day') d
    WHERE extract(isodow FROM d) < 7;

    -- montos típicos del propio analista (igual que el simulador)
    SELECT round(avg(monto_desembolsado) FILTER (WHERE tipo_operacion = 'RENOVACION') / 50) * 50,
           round(avg(monto_desembolsado) FILTER (WHERE tipo_operacion = 'NUEVO') / 50) * 50
    INTO v_mren, v_mnue
    FROM core.credito
    WHERE analista_origen_id = v_analista AND fecha_desembolso > v_hoy - interval '6 months';

    -- última foto de atraso disponible
    SELECT max(periodo_id) INTO v_saldo_p FROM core.saldo_mensual WHERE periodo_id <= v_periodo;

    WITH cartera AS MATERIALIZED (
        SELECT c.*, s.dias_atraso, s.saldo_capital,
               (SELECT count(*) FROM core.cuota q WHERE q.credito_id = c.credito_id AND q.fecha_venc <= v_hoy)::numeric
                   / greatest(c.nro_cuotas, 1) AS avance_cuotas
        FROM core.asignacion_cartera ac
        JOIN core.credito c ON c.credito_id = ac.credito_id
        LEFT JOIN core.saldo_mensual s ON s.credito_id = c.credito_id AND s.periodo_id = v_saldo_p
        WHERE ac.analista_id = v_analista AND ac.desde <= v_hoy AND (ac.hasta IS NULL OR ac.hasta > v_hoy)
          AND c.estado IN ('VIGENTE', 'VENCIDO', 'CANCELADO')
    ),
    por_cliente AS MATERIALIZED (
        SELECT k.cliente_id,
               bool_or(k.estado IN ('VIGENTE', 'VENCIDO')) AS activo,
               max(COALESCE(k.dias_atraso, 0)) FILTER (WHERE k.estado IN ('VIGENTE', 'VENCIDO')) AS atraso,
               sum(COALESCE(k.saldo_capital, 0)) FILTER (WHERE k.estado IN ('VIGENTE', 'VENCIDO')) AS saldo,
               max(k.avance_cuotas) FILTER (WHERE k.estado = 'VIGENTE') AS avance_cuotas,
               min(k.fecha_vencimiento) FILTER (WHERE k.estado = 'VIGENTE') AS vence,
               max(k.monto_desembolsado) AS monto_max,
               max(k.fecha_vencimiento) FILTER (WHERE k.estado = 'CANCELADO') AS cancelado_hasta,
               count(*) AS creditos
        FROM cartera k GROUP BY k.cliente_id
    ),
    -- historial de pago de los clientes de la cartera (todos sus créditos, no solo los de esta cartera)
    pagos AS (
        SELECT c2.cliente_id,
               max(pg.dias_atraso) FILTER (WHERE pg.fecha_evento > v_hoy - interval '24 months') AS peor_atraso,
               max(pg.fecha_evento) AS ultimo_pago
        FROM core.credito c2
        JOIN core.pago pg ON pg.credito_id = c2.credito_id AND pg.fecha_evento <= v_hoy
        WHERE c2.cliente_id IN (SELECT cliente_id FROM por_cliente)
        GROUP BY c2.cliente_id
    ),
    visitas AS (
        SELECT v.cliente_id, max(v.fecha) AS ultima_visita
        FROM core.visita v
        WHERE v.analista_id = v_analista AND v.fecha <= v_hoy AND v.cliente_id IS NOT NULL
        GROUP BY v.cliente_id
    ),
    coyuntura AS (
        SELECT cp.cliente_id, max(cp.accion_sugerida) AS accion
        FROM coy.cliente_priorizado cp JOIN coy.evento e ON e.evento_id = cp.evento_id
        WHERE cp.analista_id = v_analista AND e.estado IN ('ACTIVO', 'EN_RETORNO') AND v_hoy BETWEEN e.fecha_inicio AND e.fecha_fin
        GROUP BY cp.cliente_id
    ),
    enriquecido AS (
        SELECT p.*, cl.codigo_hash, cl.calificacion_sbs, cl.tipo_persona, z.nombre AS zona, z.tipo AS zona_tipo,
               se.nombre AS sector, pg.peor_atraso, pg.ultimo_pago, vi.ultima_visita, cy.accion AS coyuntura
        FROM por_cliente p
        JOIN core.cliente cl ON cl.cliente_id = p.cliente_id
        LEFT JOIN org.zona z ON z.zona_id = cl.zona_id
        LEFT JOIN org.sector_economico se ON se.sector_id = cl.sector_id
        LEFT JOIN pagos pg ON pg.cliente_id = p.cliente_id
        LEFT JOIN visitas vi ON vi.cliente_id = p.cliente_id
        LEFT JOIN coyuntura cy ON cy.cliente_id = p.cliente_id
    ),
    clasificado AS (
        SELECT e.*,
               CASE
                   WHEN e.activo AND e.atraso > 30 THEN 'COBRANZA'
                   WHEN e.activo AND e.atraso BETWEEN 1 AND 30 THEN 'COBRANZA_PREVENTIVA'
                   WHEN e.coyuntura IS NOT NULL THEN 'COYUNTURA'
                   WHEN e.activo AND e.atraso = 0 AND COALESCE(e.calificacion_sbs, 'NOR') = 'NOR'
                        AND COALESCE(e.peor_atraso, 0) <= 8
                        AND (e.avance_cuotas >= 0.6 OR e.vence <= v_hoy + 60) THEN 'RENOVAR'
                   WHEN NOT e.activo AND e.cancelado_hasta > v_hoy - interval '12 months'
                        AND COALESCE(e.calificacion_sbs, 'NOR') = 'NOR' AND COALESCE(e.peor_atraso, 0) <= 8 THEN 'RECUPERAR'
               END AS accion
        FROM enriquecido e
    ),
    puntuado AS (
        SELECT c.*,
               CASE WHEN c.accion IN ('RENOVAR', 'RECUPERAR')
                    THEN round(greatest(c.monto_max * CASE WHEN c.accion = 'RENOVAR' THEN 1.1 ELSE 1 END,
                                        COALESCE(CASE WHEN c.accion = 'RENOVAR' THEN v_mren ELSE v_mnue END, 0) * 0.5) / 100) * 100
                    ELSE 0 END AS monto_potencial,
               CASE
                   WHEN c.accion = 'COBRANZA' OR (c.accion = 'COBRANZA_PREVENTIVA' AND c.atraso > 8) THEN 'VISITA'
                   WHEN c.accion = 'COBRANZA_PREVENTIVA' THEN 'LLAMADA'
                   WHEN c.accion = 'COYUNTURA' THEN CASE WHEN c.coyuntura = 'REPROGRAMAR' THEN 'VISITA' ELSE 'LLAMADA' END
                   WHEN c.accion = 'RENOVAR' AND (c.ultima_visita IS NULL OR c.ultima_visita < v_hoy - 90) THEN 'VISITA'
                   ELSE 'LLAMADA'
               END AS canal
        FROM clasificado c WHERE c.accion IS NOT NULL
    ),
    con_puntaje AS (
        -- 0-100: el riesgo de mora primero (protege el bono), luego lo que más acerca a la meta y con más probabilidad de cerrar
        SELECT p.*, round(least(100, CASE p.accion
                   WHEN 'COBRANZA' THEN 88 + least(10, COALESCE(p.saldo, 0) / 5000)
                   WHEN 'COBRANZA_PREVENTIVA' THEN 70 + least(15, p.atraso / 2.0)
                   WHEN 'COYUNTURA' THEN 65
                   WHEN 'RENOVAR' THEN 35 + 20 * least(1, COALESCE(p.avance_cuotas, 0))
                        + CASE WHEN COALESCE(p.peor_atraso, 0) = 0 THEN 10 ELSE 4 END
                        + 15 * least(1, p.monto_potencial / greatest(v_falta, v_mren, 1))
                        + CASE WHEN p.vence <= v_hoy + 30 THEN 5 ELSE 0 END
                   WHEN 'RECUPERAR' THEN 25 + CASE WHEN COALESCE(p.peor_atraso, 0) = 0 THEN 10 ELSE 4 END
                        + 15 * least(1, p.monto_potencial / greatest(v_falta, v_mnue, 1))
                        - least(10, (v_hoy - p.cancelado_hasta) / 36.0)
               END)::numeric, 1) AS puntaje
        FROM puntuado p
    ),
    elegidos AS (
        SELECT c.*, row_number() OVER (ORDER BY c.puntaje DESC, c.monto_potencial DESC, c.codigo_hash) AS prioridad
        FROM con_puntaje c
    )
    SELECT COALESCE(json_agg(json_build_object(
               'prioridad', e.prioridad,
               'cliente_id', e.cliente_id,
               'codigo', upper(left(e.codigo_hash, 8)),
               'tipo_persona', e.tipo_persona,
               'zona', e.zona, 'zona_tipo', e.zona_tipo, 'sector', e.sector,
               'accion', e.accion, 'canal', e.canal, 'puntaje', e.puntaje,
               'monto_potencial', e.monto_potencial::float8,
               'saldo', round(COALESCE(e.saldo, 0))::float8,
               'dias_atraso', COALESCE(e.atraso, 0),
               'avance_cuotas', round(COALESCE(e.avance_cuotas, 0), 2)::float8,
               'vence', e.vence,
               'peor_atraso_24m', COALESCE(e.peor_atraso, 0),
               'ultima_visita', e.ultima_visita,
               'ultimo_pago', e.ultimo_pago,
               'coyuntura', e.coyuntura,
               'motivos', array_remove(ARRAY[
                   CASE e.accion
                       WHEN 'COBRANZA' THEN format('%s días de atraso; suma a tu mora', e.atraso)
                       WHEN 'COBRANZA_PREVENTIVA' THEN format('%s días de atraso: aún se evita la mora', e.atraso)
                       WHEN 'COYUNTURA' THEN format('Priorizado por la coyuntura (%s)', lower(replace(e.coyuntura, '_', ' ')))
                       WHEN 'RENOVAR' THEN format('Lleva %s%% de sus cuotas al día', round(100 * COALESCE(e.avance_cuotas, 0)))
                       WHEN 'RECUPERAR' THEN format('Canceló el %s y no tiene crédito vigente', to_char(e.cancelado_hasta, 'DD/MM/YYYY'))
                   END,
                   CASE WHEN e.accion IN ('RENOVAR', 'RECUPERAR') AND COALESCE(e.peor_atraso, 0) = 0 THEN 'Nunca pagó con atraso en 24 meses' END,
                   CASE WHEN e.accion = 'RENOVAR' AND e.vence <= v_hoy + 60 THEN format('Su crédito vence el %s', to_char(e.vence, 'DD/MM/YYYY')) END,
                   CASE WHEN e.canal = 'VISITA' AND e.accion = 'RENOVAR' THEN
                       CASE WHEN e.ultima_visita IS NULL THEN 'No tiene visitas registradas: actualiza su evaluación'
                            ELSE format('Sin visita desde el %s: actualiza su evaluación', to_char(e.ultima_visita, 'DD/MM/YYYY')) END END
               ], NULL)
           ) ORDER BY e.prioridad), '[]'::json)
    INTO v_clientes
    FROM elegidos e WHERE e.prioridad <= v_limite;

    -- totales sobre la lista sugerida
    SELECT json_build_object(
        'clientes', count(*),
        'visitas', count(*) FILTER (WHERE x->>'canal' = 'VISITA'),
        'llamadas', count(*) FILTER (WHERE x->>'canal' = 'LLAMADA'),
        'potencial', COALESCE(sum((x->>'monto_potencial')::numeric), 0)::float8,
        'por_accion', (SELECT COALESCE(json_object_agg(a, n), '{}'::json) FROM (
            SELECT y->>'accion' AS a, count(*) AS n FROM json_array_elements(v_clientes) y GROUP BY 1) t))
    INTO v_resumen
    FROM json_array_elements(v_clientes) x;

    -- aprendizajes de sus evaluaciones previas: por qué le devolvieron expedientes en los últimos 6 meses
    SELECT COALESCE(json_agg(json_build_object('motivo', motivo, 'veces', n) ORDER BY n DESC), '[]'::json) INTO v_devol
    FROM (SELECT d.motivo, count(*) AS n
          FROM core.devolucion d JOIN core.expediente x ON x.expediente_id = d.expediente_id
          WHERE x.analista_id = v_analista AND d.fecha > v_hoy - interval '6 months' AND d.fecha <= v_hoy
          GROUP BY d.motivo ORDER BY n DESC LIMIT 3) t;

    SELECT json_build_object('periodo', i.periodo_id,
                             'para_atender', v.contenido->'para_atender',
                             'sugerencias', v.contenido->'sugerencias')
    INTO v_informe
    FROM inf.informe i
    JOIN LATERAL (SELECT contenido FROM inf.informe_version iv WHERE iv.informe_id = i.informe_id
                  ORDER BY iv.version DESC LIMIT 1) v ON true
    WHERE i.analista_id = v_analista AND i.estado = 'PUBLICADO'
    ORDER BY i.periodo_id DESC LIMIT 1;

    RETURN json_build_object(
        'hoy', v_hoy,
        'dias_habiles_restantes', v_dias,
        'meta', json_build_object(
            'nivel', v_nivel, 'objetivo', v_objetivo::float8, 'colocado', v_colocado::float8, 'falta', v_falta::float8,
            'mora', v_mora::float8, 'mora_max', v_mora_max::float8,
            'monto_renovacion', v_mren::float8, 'monto_nuevo', v_mnue::float8),
        'resumen', v_resumen,
        'aprendizajes', json_build_object('devoluciones', v_devol, 'informe', v_informe),
        'clientes', v_clientes);
END
$function$;
