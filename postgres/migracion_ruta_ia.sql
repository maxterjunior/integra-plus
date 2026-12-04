-- =====================================================================
-- INTEGRA 360 · Migración: plan de "Mi Ruta" con IA guardado en la base (2026-12)
-- Para bases creadas con una versión anterior de tables.sql. Es reejecutable y no necesita recargar datos.
--
--   psql "$DATABASE_URL" -f postgres/migracion_ruta_ia.sql
--
-- Vive en la raíz de postgres/ para que instalar-funciones.ts no la ejecute en cada arranque.
-- Mientras no se aplique, la API sigue funcionando: guarda el plan solo en memoria (se pierde al reiniciar).
-- =====================================================================

CREATE TABLE IF NOT EXISTS meta.ruta_plan_ia (
    analista_id  UUID NOT NULL REFERENCES org.analista,
    fecha        DATE NOT NULL,
    plan         JSONB NOT NULL,
    creado_por   UUID REFERENCES org.usuario,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (analista_id, fecha)
);
