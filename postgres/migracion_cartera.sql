-- =====================================================================
-- INTEGRA 360 · Migración: notas del analista sobre sus clientes ("Mi Cartera", 2026-12)
-- Para bases creadas con una versión anterior de tables.sql. Es reejecutable y no necesita recargar datos.
--
--   psql "$DATABASE_URL" -f postgres/migracion_cartera.sql
--   bun run db:funciones   (instala meta.get_cartera y las funciones de notas)
--
-- Vive en la raíz de postgres/ para que instalar-funciones.ts no la ejecute en cada arranque.
-- =====================================================================

CREATE TABLE IF NOT EXISTS meta.nota_cliente (
    nota_id      BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    cliente_id   UUID NOT NULL REFERENCES core.cliente,
    texto        TEXT NOT NULL CHECK (length(texto) BETWEEN 3 AND 1000),
    tipo         TEXT NOT NULL DEFAULT 'NOTA' CHECK (tipo IN ('NOTA','ACUERDO','RECORDATORIO')),
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_nota_cliente_analista ON meta.nota_cliente (analista_id, cliente_id, creado_en DESC);
