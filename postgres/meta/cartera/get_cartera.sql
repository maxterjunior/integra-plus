-- "Mi Cartera" del analista: mini dashboard de la cartera vigente y lista de clientes para las notas.
-- Todo sale de la última foto de saldo/atraso (core.saldo_mensual) y de la titularidad vigente
-- (core.asignacion_cartera); las acciones sugeridas e IA viven en meta.get_ruta_clientes.
--
-- Estados de un cliente (por su crédito con más atraso):
--   AL_DIA      0 días de atraso
--   ATRASO      1 a 30 días (aún se evita la mora)
--   MORA        más de 30 días (la misma regla que core.saldo_mensual.en_mora)
-- Capacidad: el tope de clientes de la categoría del analista (regla PERFIL_CATEGORIAS, clientes[1]).
-- Tope de mora: el de su Retadora del ciclo; si no tiene, el de su categoría.
--
-- req: usuario_id, hoy, analista_id?
CREATE OR REPLACE FUNCTION meta.get_cartera(req json)
RETURNS json
LANGUAGE plpgsql
STABLE
AS $function$
DECLARE
    v_usuario   uuid    := (req->>'usuario_id')::uuid;
    v_hoy       date    := (req->>'hoy')::date;
    v_analista  uuid    := COALESCE((req->>'analista_id')::uuid, v_usuario);
    v_periodo   integer := kpi.periodo_de(v_hoy);
    v_saldo_p   integer;
    v_previo_p  integer;
    v_cat       jsonb;
    v_capacidad integer;
    v_mora_max  numeric;
    v_cid       integer;
    v_ret       json;
    v_saldo_ant numeric;
    v_resumen   json;
    v_sectores  json;
    v_cobros    json;
    v_clientes  json;
    v_notas     jsonb := '{}';
BEGIN
    PERFORM org.exigir_acceso_analista(v_usuario, v_analista, v_hoy);

    SELECT max(periodo_id) INTO v_saldo_p FROM core.saldo_mensual WHERE periodo_id <= v_periodo;
    SELECT max(periodo_id) INTO v_previo_p FROM core.saldo_mensual WHERE periodo_id < v_saldo_p;

    SELECT (inc.regla_vigente('PERFIL_CATEGORIAS', v_periodo)->'p')::jsonb -> a.categoria INTO v_cat
    FROM org.analista a WHERE a.analista_id = v_analista;
    v_capacidad := (v_cat->'clientes'->>1)::integer;

    v_cid := (meta.ciclo_de_analista(v_analista, v_periodo)->>'ciclo_id')::integer;
    IF v_cid IS NOT NULL THEN
        SELECT x INTO v_ret FROM json_array_elements(meta.ofertas_de(v_cid, v_analista)) x WHERE x->>'nivel_meta' = 'RETADORA';
    END IF;
    v_mora_max := COALESCE((v_ret->>'mora_max')::numeric, (v_cat->>'mora_max')::numeric);

    SELECT sum(s.saldo_capital) INTO v_saldo_ant
    FROM core.saldo_mensual s WHERE s.analista_id = v_analista AND s.periodo_id = v_previo_p;

    -- notas propias por cliente; si falta postgres/migracion_cartera.sql el dashboard igual responde (sin notas)
    IF to_regclass('meta.nota_cliente') IS NOT NULL THEN
        EXECUTE $q$
            SELECT COALESCE(jsonb_object_agg(cliente_id, jsonb_build_object('n', n, 'texto', texto, 'en', en)), '{}')
            FROM (SELECT cliente_id, count(*) AS n, (array_agg(texto ORDER BY creado_en DESC))[1] AS texto, max(creado_en) AS en
                  FROM meta.nota_cliente WHERE analista_id = $1 GROUP BY cliente_id) t
        $q$ INTO v_notas USING v_analista;
    END IF;

    WITH cartera AS MATERIALIZED (
        SELECT c.credito_id, c.cliente_id, c.fecha_vencimiento, COALESCE(s.dias_atraso, 0) AS atraso,
               COALESCE(s.saldo_capital, 0) AS saldo
        FROM core.asignacion_cartera ac
        JOIN core.credito c ON c.credito_id = ac.credito_id
        LEFT JOIN core.saldo_mensual s ON s.credito_id = c.credito_id AND s.periodo_id = v_saldo_p
        WHERE ac.analista_id = v_analista AND ac.desde <= v_hoy AND (ac.hasta IS NULL OR ac.hasta > v_hoy)
          AND c.estado IN ('VIGENTE', 'VENCIDO')
    ),
    por_cliente AS MATERIALIZED (
        SELECT k.cliente_id, max(k.atraso) AS atraso, sum(k.saldo) AS saldo, count(*) AS creditos,
               min(k.fecha_vencimiento) AS vence
        FROM cartera k GROUP BY k.cliente_id
    ),
    con_datos AS MATERIALIZED (
        SELECT p.*, cl.codigo_hash, cl.tipo_persona, cl.calificacion_sbs, z.nombre AS zona,
               COALESCE(se.nombre, 'Sin rubro') AS sector,
               CASE WHEN p.atraso = 0 THEN 'AL_DIA' WHEN p.atraso <= 30 THEN 'ATRASO' ELSE 'MORA' END AS estado,
               COALESCE((v_notas->p.cliente_id::text->>'n')::integer, 0) AS notas,
               v_notas->p.cliente_id::text->>'texto' AS ultima_nota,
               (v_notas->p.cliente_id::text->>'en')::timestamptz AS ultima_nota_en
        FROM por_cliente p
        JOIN core.cliente cl ON cl.cliente_id = p.cliente_id
        LEFT JOIN org.zona z ON z.zona_id = cl.zona_id
        LEFT JOIN org.sector_economico se ON se.sector_id = cl.sector_id
    ),
    resumen AS (
        SELECT json_build_object(
            'clientes', count(*),
            'capacidad', v_capacidad,
            'al_dia', count(*) FILTER (WHERE estado = 'AL_DIA'),
            'atraso', count(*) FILTER (WHERE estado = 'ATRASO'),
            'mora', count(*) FILTER (WHERE estado = 'MORA'),
            'saldo', round(COALESCE(sum(saldo), 0))::float8,
            'saldo_anterior', round(v_saldo_ant)::float8,
            'mora_pct', round(COALESCE(sum(saldo) FILTER (WHERE estado = 'MORA') / NULLIF(sum(saldo), 0), 0), 4)::float8,
            'mora_max', v_mora_max::float8,
            'con_notas', count(*) FILTER (WHERE notas > 0)) AS j
        FROM con_datos
    )
    SELECT r.j,
           (SELECT COALESCE(json_agg(json_build_object('sector', sector, 'clientes', n, 'saldo', s::float8)
                                     ORDER BY n DESC, sector), '[]'::json)
            FROM (SELECT sector, count(*) AS n, round(sum(saldo)) AS s FROM con_datos GROUP BY sector) t),
           (SELECT COALESCE(json_agg(json_build_object(
                       'cliente_id', d.cliente_id,
                       'codigo', upper(left(d.codigo_hash, 8)),
                       'tipo_persona', d.tipo_persona,
                       'zona', d.zona, 'sector', d.sector, 'estado', d.estado,
                       'saldo', round(d.saldo)::float8, 'dias_atraso', d.atraso, 'creditos', d.creditos, 'vence', d.vence,
                       'notas', d.notas, 'ultima_nota', d.ultima_nota, 'ultima_nota_en', d.ultima_nota_en)
                   ORDER BY d.atraso DESC, d.saldo DESC, d.codigo_hash), '[]'::json)
            FROM con_datos d)
    INTO v_resumen, v_sectores, v_clientes
    FROM resumen r;

    -- cobros: pagos efectivos o por débito de los créditos de la cartera, en el mes y hoy
    SELECT json_build_object(
        'mes', COALESCE(sum(pg.monto), 0)::float8,
        'cuotas_mes', count(*),
        'hoy', COALESCE(sum(pg.monto) FILTER (WHERE pg.fecha_evento = v_hoy), 0)::float8,
        'cuotas_hoy', count(*) FILTER (WHERE pg.fecha_evento = v_hoy))
    INTO v_cobros
    FROM core.asignacion_cartera ac
    JOIN core.pago pg ON pg.credito_id = ac.credito_id
    WHERE ac.analista_id = v_analista AND ac.desde <= pg.fecha_evento AND (ac.hasta IS NULL OR ac.hasta > pg.fecha_evento)
      AND pg.tipo IN ('EFECTIVO', 'DEBITO')
      AND pg.fecha_evento BETWEEN date_trunc('month', v_hoy)::date AND v_hoy;

    RETURN json_build_object(
        'hoy', v_hoy,
        'periodo_foto', v_saldo_p,
        'resumen', v_resumen,
        'cobros', v_cobros,
        'sectores', v_sectores,
        'clientes', v_clientes);
END
$function$;
