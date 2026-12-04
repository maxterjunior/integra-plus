-- Colegas a recomendar para una duda sobre un cliente: analistas ACTIVOS que tuvieron ÉXITO con clientes PARECIDOS.
--
--   Parecido  = mismo sector económico y mismo tipo de crédito SBS que el último crédito del cliente, con un monto
--               entre la mitad y el doble (no se mira la identidad del cliente: el colega no ve sus datos).
--   Éxito, según lo que hay que hacer con el cliente (acción de Mi Ruta):
--     * COBRANZA / COBRANZA_PREVENTIVA: de los créditos parecidos que tuvo a su cargo y cayeron a más de 8 días de
--       atraso, cuántos volvieron a estar al día (0 días) en un cierre posterior o se cancelaron sin castigo.
--     * cualquier otra (renovar, recuperar, sin cliente en ruta): de los créditos parecidos que originó en los
--       últimos 36 meses, cuántos se pagaron sin pasar de 8 días de atraso (al día o cancelados).
--   Activo    = usuario activo, con rol ANALISTA vigente, sin ausencia que cubra hoy y con cartera al último cierre.
--   Orden     = tasa de éxito suavizada (éxitos + 1) / (casos + 2) × ln(1 + éxitos): premia a quien tiene muchos casos
--               buenos frente a quien tuvo 1 de 1; a igualdad, primero los de la misma agencia.
--   Mínimo 3 casos parecidos y tasa suavizada ≥ 0,6. Función auxiliar (no req json).
CREATE SCHEMA IF NOT EXISTS col;

CREATE OR REPLACE FUNCTION col.analistas_expertos(p_cliente uuid, p_accion text, p_excluir uuid, p_hoy date, p_limite integer DEFAULT 3)
RETURNS TABLE (analista_id uuid, nombre text, agencia text, misma_agencia boolean, criterio text,
               casos integer, exitos integer, tasa_exito float8, puntaje float8)
LANGUAGE sql STABLE
AS $function$
    WITH ref AS (   -- perfil del cliente: su último crédito
        SELECT cl.sector_id, p.tipo_credito, c.monto_desembolsado AS monto,
               (SELECT agencia_id FROM org.analista WHERE analista_id = p_excluir) AS agencia_id
        FROM core.cliente cl
        JOIN core.credito c ON c.cliente_id = cl.cliente_id
        JOIN core.producto p ON p.producto_id = c.producto_id
        WHERE cl.cliente_id = p_cliente
        ORDER BY c.fecha_desembolso DESC LIMIT 1
    ),
    parecidos AS (
        SELECT c.credito_id, c.analista_origen_id, c.estado, c.fecha_desembolso
        FROM core.credito c
        JOIN core.cliente cl ON cl.cliente_id = c.cliente_id
        JOIN core.producto p ON p.producto_id = c.producto_id
        JOIN ref ON cl.sector_id IS NOT DISTINCT FROM ref.sector_id AND p.tipo_credito = ref.tipo_credito
        WHERE c.monto_desembolsado BETWEEN ref.monto / 2 AND ref.monto * 2
          AND c.cliente_id <> p_cliente
    ),
    ultimo_cierre AS (SELECT max(periodo_id) AS p FROM core.saldo_mensual WHERE periodo_id < kpi.periodo_de(p_hoy)),
    activos AS (
        SELECT a.analista_id, a.agencia_id
        FROM org.analista a
        JOIN org.usuario u ON u.usuario_id = a.analista_id AND u.activo
        WHERE a.analista_id <> p_excluir
          AND org.tiene_rol(a.analista_id, p_hoy, 'ANALISTA')
          AND NOT EXISTS (SELECT 1 FROM org.analista_ausencia x WHERE x.analista_id = a.analista_id AND p_hoy BETWEEN x.desde AND x.hasta)
          AND EXISTS (SELECT 1 FROM core.saldo_mensual sm, ultimo_cierre uc
                      WHERE sm.analista_id = a.analista_id AND sm.periodo_id = uc.p AND sm.saldo_capital > 0)
    ),
    cobranza AS (   -- créditos parecidos que tuvo a su cargo con atraso > 8 días y si luego se normalizaron
        SELECT sm.analista_id, pa.credito_id,
               bool_or(EXISTS (SELECT 1 FROM core.saldo_mensual s2
                               WHERE s2.credito_id = pa.credito_id AND s2.periodo_id > sm.periodo_id AND s2.dias_atraso = 0)
                       OR pa.estado = 'CANCELADO') AS exito
        FROM parecidos pa
        JOIN core.saldo_mensual sm ON sm.credito_id = pa.credito_id AND sm.dias_atraso > 8
        WHERE p_accion IN ('COBRANZA', 'COBRANZA_PREVENTIVA')
        GROUP BY sm.analista_id, pa.credito_id
    ),
    colocacion AS (   -- créditos parecidos que originó y si se pagaron sin pasar de 8 días
        SELECT pa.analista_origen_id AS analista_id, pa.credito_id,
               pa.estado IN ('VIGENTE', 'CANCELADO')
               AND COALESCE((SELECT max(dias_atraso) FROM core.saldo_mensual s WHERE s.credito_id = pa.credito_id), 0) <= 8 AS exito
        FROM parecidos pa
        WHERE p_accion IS DISTINCT FROM 'COBRANZA' AND p_accion IS DISTINCT FROM 'COBRANZA_PREVENTIVA'
          AND pa.fecha_desembolso > p_hoy - interval '36 months'
    ),
    casos AS (
        SELECT analista_id, count(*)::integer AS casos, count(*) FILTER (WHERE exito)::integer AS exitos
        FROM (SELECT * FROM cobranza UNION ALL SELECT * FROM colocacion) x
        GROUP BY analista_id
    )
    SELECT ac.analista_id, u.nombres || ' ' || u.apellidos, g.nombre, ac.agencia_id = ref.agencia_id,
           CASE WHEN p_accion IN ('COBRANZA', 'COBRANZA_PREVENTIVA') THEN 'NORMALIZO_ATRASO' ELSE 'PAGO_PUNTUAL' END,
           ca.casos, ca.exitos,
           round(ca.exitos::numeric / ca.casos, 3)::float8,
           round(((ca.exitos + 1.0) / (ca.casos + 2) * ln(1 + ca.exitos))::numeric, 4)::float8
    FROM casos ca
    JOIN activos ac ON ac.analista_id = ca.analista_id
    JOIN org.usuario u ON u.usuario_id = ac.analista_id
    JOIN org.agencia g ON g.agencia_id = ac.agencia_id
    CROSS JOIN ref
    WHERE ca.casos >= 3 AND (ca.exitos + 1.0) / (ca.casos + 2) >= 0.6
    ORDER BY 9 DESC, 4 DESC, 2
    LIMIT p_limite;
$function$;
