-- =====================================================================
-- INTEGRA 360 · Migración: Academia Caja360 en Aprende (2026-12)
-- Para bases creadas con una versión anterior de tables.sql. Es reejecutable y no necesita recargar datos.
--
--   psql "$DATABASE_URL" -f postgres/migracion_aprende.sql
--   cd api && bun run db:funciones      (carga los microcursos y niveles de postgres/col/datos_referencia.sql)
--
-- Agrega:
--   * mis.curso        categoría (ventas, liderazgo, mora), nivel de la academia que lo desbloquea, puntos propios,
--                      resumen de los pasos y el contenido del microcurso (caso real, técnica clave y reto)
--   * mis.curso_nivel  niveles de la academia por puntos de aprendizaje acumulados (Base, Asesor Consolidado, Mentor)
-- Vive en la raíz de postgres/ para que instalar-funciones.ts no la ejecute en cada arranque.
-- =====================================================================

ALTER TABLE mis.curso ADD COLUMN IF NOT EXISTS categoria TEXT;
ALTER TABLE mis.curso ADD COLUMN IF NOT EXISTS nivel SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE mis.curso ADD COLUMN IF NOT EXISTS puntos INT;
ALTER TABLE mis.curso ADD COLUMN IF NOT EXISTS resumen TEXT;
ALTER TABLE mis.curso ADD COLUMN IF NOT EXISTS contenido JSONB;
ALTER TABLE mis.curso DROP CONSTRAINT IF EXISTS curso_categoria_check;
ALTER TABLE mis.curso ADD CONSTRAINT curso_categoria_check CHECK (categoria IN ('VENTAS','LIDERAZGO','MORA'));
ALTER TABLE mis.curso DROP CONSTRAINT IF EXISTS curso_puntos_check;
ALTER TABLE mis.curso ADD CONSTRAINT curso_puntos_check CHECK (puntos > 0);

CREATE TABLE IF NOT EXISTS mis.curso_nivel (
    nivel       SMALLINT PRIMARY KEY,
    nombre      TEXT NOT NULL,
    puntos_min  INT NOT NULL UNIQUE,
    desbloquea  TEXT                         -- qué abre el nivel: 'Mentoría y Tickets Altos'
);
