-- Priorización de retención: riesgo de fuga (modelo) × costo de perder al analista.
-- La usan GET /retencion (ret.get_priorizacion) y el perfilado (kpi.get_perfil_analistas agrega "retencion"
-- a cada analista). El cálculo es siempre sobre todos los analistas, porque el fondo se reparte por agencia
-- y la prioridad es institucional; cada llamada filtra después lo que el usuario puede ver.
--   * pérdida esperada = prob. de salir en 3 meses (ret.riesgo_fuga, último modelo del periodo) × costo (ret.costos_perdida)
--   * fondo de retención = % de la bolsa BONO de p_bolsa por agencia, repartido en proporción a la pérdida
--     esperada entre quienes superan el umbral, con tope por analista y sin pasar su pérdida esperada.
--   Es una sugerencia: no reserva presupuesto.

-- Modelo con el que se puntuó p_periodo (NULL si no hay puntuación).
CREATE OR REPLACE FUNCTION ret.modelo_de(p_periodo integer)
RETURNS ret.modelo_version
LANGUAGE sql STABLE
AS $function$
    SELECT m.* FROM ret.modelo_version m
    WHERE m.modelo_version_id = (SELECT max(modelo_version_id) FROM ret.riesgo_fuga WHERE periodo_id = p_periodo);
$function$;

CREATE OR REPLACE FUNCTION ret.parametros_de(p_periodo integer)
RETURNS ret.parametro_version
LANGUAGE sql STABLE
AS $function$
    SELECT * FROM ret.parametro_version WHERE vigente_desde_periodo <= p_periodo
    ORDER BY vigente_desde_periodo DESC, parametro_version_id DESC LIMIT 1;
$function$;

-- Resumen del modelo para mostrar junto a las cifras.
CREATE OR REPLACE FUNCTION ret.resumen_modelo(p_periodo integer)
RETURNS jsonb
LANGUAGE sql STABLE
AS $function$
    SELECT CASE WHEN m.modelo_version_id IS NULL THEN NULL ELSE jsonb_build_object(
        'version', m.version, 'datos', m.datos, 'entrenado_en', m.entrenado_en,
        'auc', (m.metricas->'validacion'->'lightgbm'->>'auc')::float8,
        'auc_maximo', (m.metricas->'validacion'->'oraculo'->>'auc')::float8,
        'captura_top20', (m.metricas->'validacion'->'lightgbm'->>'captura_top20')::float8,
        'tasa_base', (m.metricas->'validacion'->>'tasa_base')::float8) END
    FROM ret.modelo_de(p_periodo) m;
$function$;

-- Una fila por analista puntuado en p_periodo con todo lo de retención en "datos".
CREATE OR REPLACE FUNCTION ret.priorizacion(p_periodo integer, p_bolsa integer)
RETURNS TABLE (analista_id uuid, agencia_id integer, datos jsonb)
LANGUAGE sql STABLE
AS $function$
    -- MATERIALIZED: que el costo y el modelo se calculen una sola vez (si no, el planificador los repite por fila)
    WITH par AS MATERIALIZED (SELECT parametros AS p FROM ret.parametros_de(p_periodo)),
    modelo AS MATERIALIZED (SELECT modelo_version_id FROM ret.modelo_de(p_periodo)),
    costos AS MATERIALIZED (SELECT * FROM ret.costos_perdida(p_periodo)),
    base AS MATERIALIZED (
        SELECT r.analista_id, a.agencia_id, r.prob_3m::float8 AS prob_3m, r.causas,
               c.saldo, c.pct_recurrente, c.pct_fiel, c.cartera_se_lleva, c.saldo_queda, c.provision_incremental,
               c.mora_huerfana, c.coloc_mensual, c.coloc_nuevo, c.reemplazo, c.total,
               (r.prob_3m * c.total)::float8 AS perdida_esperada
        FROM ret.riesgo_fuga r
        JOIN org.analista a ON a.analista_id = r.analista_id
        JOIN costos c ON c.analista_id = r.analista_id
        JOIN modelo m ON m.modelo_version_id = r.modelo_version_id
        WHERE r.periodo_id = p_periodo
    ),
    fondo AS (
        SELECT b.agencia_id,
               coalesce(max(pr.monto_asignado), 0) * (SELECT (p->>'fondo_pct_bolsa')::float8 FROM par) AS fondo,
               sum(b.perdida_esperada) FILTER (WHERE b.perdida_esperada >= (SELECT (p->>'umbral_perdida_esperada')::float8 FROM par)) AS pe_elegible
        FROM base b
        LEFT JOIN inc.presupuesto pr ON pr.agencia_id = b.agencia_id AND pr.periodo_id = p_bolsa AND pr.tipo = 'BONO'
        GROUP BY b.agencia_id
    )
    SELECT b.analista_id, b.agencia_id, jsonb_build_object(
        'prioridad', row_number() OVER (ORDER BY b.perdida_esperada DESC),
        'prob_3m', b.prob_3m,
        'perdida_esperada', round(b.perdida_esperada::numeric, 2),
        'costo', jsonb_build_object(
            'total', b.total, 'cartera_se_lleva', b.cartera_se_lleva, 'mora_huerfana', b.mora_huerfana,
            'reemplazo', b.reemplazo, 'saldo', b.saldo, 'pct_recurrente', b.pct_recurrente, 'pct_fiel', b.pct_fiel,
            'saldo_queda', b.saldo_queda, 'provision_incremental', b.provision_incremental,
            'coloc_mensual', b.coloc_mensual, 'coloc_nuevo', b.coloc_nuevo),
        'causas', b.causas,
        'acciones', (SELECT coalesce(jsonb_agg(DISTINCT ret.accion_sugerida(cz->>'variable', (cz->>'valor')::float8)), '[]'::jsonb)
                     FROM jsonb_array_elements(b.causas) cz),
        'monto_sugerido', CASE WHEN b.perdida_esperada >= (par.p->>'umbral_perdida_esperada')::float8 AND f.fondo > 0
                               THEN floor(least((par.p->>'tope_por_analista')::float8, b.perdida_esperada,
                                                f.fondo * b.perdida_esperada / nullif(f.pe_elegible, 0)) / 10) * 10
                               ELSE 0 END)
    FROM base b CROSS JOIN par JOIN fondo f ON f.agencia_id = b.agencia_id;
$function$;

-- Fondo de retención por agencia: bolsa, % apartado y cuánto se sugiere repartir.
CREATE OR REPLACE FUNCTION ret.fondo_retencion(p_periodo integer, p_bolsa integer)
RETURNS TABLE (agencia_id integer, agencia text, bolsa float8, fondo float8, sugerido float8)
LANGUAGE sql STABLE
AS $function$
    SELECT g.agencia_id, g.nombre, coalesce(pr.monto_asignado, 0)::float8,
           round(coalesce(pr.monto_asignado, 0) * ((ret.parametros_de(p_periodo)).parametros->>'fondo_pct_bolsa')::numeric, 2)::float8,
           coalesce(sum((x.datos->>'monto_sugerido')::float8), 0)
    FROM ret.priorizacion(p_periodo, p_bolsa) x
    JOIN org.agencia g ON g.agencia_id = x.agencia_id
    LEFT JOIN inc.presupuesto pr ON pr.agencia_id = x.agencia_id AND pr.periodo_id = p_bolsa AND pr.tipo = 'BONO'
    GROUP BY g.agencia_id, g.nombre, pr.monto_asignado;
$function$;

-- GET /retencion (req: usuario_id, hoy, agencia?). Mismo alcance que el perfilado: roles institucionales
-- ven todo y la jefatura su agencia. El analista no ve su propio riesgo.
CREATE OR REPLACE FUNCTION ret.get_priorizacion(req json)
RETURNS json
LANGUAGE plpgsql
AS $function$
DECLARE
    v_usuario  uuid    := (req->>'usuario_id')::uuid;
    v_hoy      date    := (req->>'hoy')::date;
    v_agencia  integer := (req->>'agencia')::integer;
    v_bolsa    integer := kpi.sumar_periodo(kpi.periodo_de(v_hoy), 1);
    v_visibles integer[];
    v_periodo  integer;
    v_par      ret.parametro_version;
    result1    json;
BEGIN
    IF NOT (org.es_institucional(v_usuario, v_hoy) OR cardinality(org.agencias_jefatura(v_usuario, v_hoy)) > 0) THEN
        PERFORM aud.fallar('PROHIBIDO', 403, 'El riesgo de fuga solo lo ven la jefatura y los roles institucionales.');
    END IF;
    v_visibles := org.agencias_visibles(v_usuario, v_hoy);

    SELECT max(periodo_id) INTO v_periodo FROM ret.riesgo_fuga WHERE periodo_id < kpi.periodo_de(v_hoy);
    IF v_periodo IS NULL THEN
        PERFORM aud.fallar('SIN_DATOS', 404, 'Aún no hay puntuación de riesgo de fuga. Corre etl/entrenar_fuga.py.');
    END IF;
    v_par := ret.parametros_de(v_periodo);

    SELECT json_build_object(
        'periodo', v_periodo,
        'periodo_bolsa', v_bolsa,
        'modelo', ret.resumen_modelo(v_periodo),
        'parametros', v_par.parametros,
        'notas', v_par.notas,
        'fondo', (SELECT coalesce(json_agg(f ORDER BY f.agencia), '[]'::json) FROM ret.fondo_retencion(v_periodo, v_bolsa) f
                  WHERE (v_visibles IS NULL OR f.agencia_id = ANY (v_visibles))
                    AND (v_agencia IS NULL OR f.agencia_id = v_agencia)),
        'analistas', (SELECT coalesce(json_agg(x.datos || jsonb_build_object(
                                 'analista_id', x.analista_id, 'agencia_id', x.agencia_id, 'agencia', g.nombre,
                                 'analista', u.nombres || ' ' || u.apellidos, 'categoria', a.categoria)
                             ORDER BY (x.datos->>'prioridad')::integer), '[]'::json)
                      FROM ret.priorizacion(v_periodo, v_bolsa) x
                      JOIN org.analista a ON a.analista_id = x.analista_id
                      JOIN org.usuario u ON u.usuario_id = x.analista_id
                      JOIN org.agencia g ON g.agencia_id = x.agencia_id
                      WHERE (v_visibles IS NULL OR x.agencia_id = ANY (v_visibles))
                        AND (v_agencia IS NULL OR x.agencia_id = v_agencia))
    ) INTO result1;
    RETURN result1;
END
$function$;

-- Acción sugerida según la causa (sin dinero: el monto va aparte)
CREATE OR REPLACE FUNCTION ret.accion_sugerida(p_variable text, p_valor float8)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT CASE p_variable
        WHEN 'meses_sin_bono'     THEN 'Revisar con la jefatura si su meta es alcanzable y ofrecer plan de acompañamiento'
        WHEN 'bloqueos_rn07_6m'   THEN 'Acompañamiento en calidad de cartera para destrabar su bono'
        WHEN 'clientes_rel'       THEN CASE WHEN p_valor >= 1 THEN 'Redistribuir parte de su cartera: tiene más carga que su agencia'
                                            ELSE 'Apoyo para crecer su cartera (referidos y campañas)' END
        WHEN 'saldo_rel'          THEN CASE WHEN p_valor >= 1 THEN 'Redistribuir parte de su cartera: tiene más carga que su agencia'
                                            ELSE 'Apoyo para crecer su cartera (referidos y campañas)' END
        WHEN 'coloc_rel_3m'       THEN CASE WHEN p_valor >= 1 THEN 'Reconocimiento y plan de carrera: es atractivo para la competencia'
                                            ELSE 'Coaching comercial con un analista master' END
        WHEN 'tendencia_coloc'    THEN 'Conversar sobre la caída de su colocación'
        WHEN 'satisfaccion_3m'    THEN 'Revisar la relación con sus clientes (coaching de atención)'
        WHEN 'antiguedad_meses'   THEN CASE WHEN p_valor < 24 THEN 'Mentoría de un analista master'
                                            ELSE 'Conversación de carrera con su jefatura' END
        WHEN 'mora_30'            THEN 'Apoyo de recuperaciones en su cartera morosa'
        WHEN 'delta_mora_3m'      THEN 'Apoyo de recuperaciones en su cartera morosa'
        WHEN 'es_junior'          THEN 'Mentoría de un analista master'
        ELSE 'Conversación de seguimiento con su jefatura'
    END;
$function$;
