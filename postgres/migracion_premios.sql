-- =====================================================================
-- INTEGRA 360 · Migración: rediseño de Premios (2026-12)
-- Para bases creadas con una versión anterior de tables.sql. Es reejecutable y no necesita recargar datos.
--
--   psql "$DATABASE_URL" -f postgres/migracion_premios.sql
--   cd api && bun run db:funciones
--
-- Agrega:
--   * inc.recompensa  descripcion e imagen (ruta en web/public; sin imagen la web dibuja el arte de la categoría)
--   * inc.canje       código de seguimiento (C360-NNNN) y la coordinación de la entrega: modalidad, horario,
--                     teléfono y nota
--   * catálogo        el del diseño: 8 premios sin nivel mínimo (se canjea sin restricciones de nivel)
-- Vive en la raíz de postgres/ para que instalar-funciones.ts no la ejecute en cada arranque.
-- =====================================================================

ALTER TABLE inc.recompensa ADD COLUMN IF NOT EXISTS descripcion TEXT;
ALTER TABLE inc.recompensa ADD COLUMN IF NOT EXISTS imagen TEXT;

CREATE SEQUENCE IF NOT EXISTS inc.canje_codigo_seq START 8401;
ALTER TABLE inc.canje ADD COLUMN IF NOT EXISTS codigo TEXT;
ALTER TABLE inc.canje ADD COLUMN IF NOT EXISTS modalidad TEXT;
ALTER TABLE inc.canje ADD COLUMN IF NOT EXISTS horario TEXT;
ALTER TABLE inc.canje ADD COLUMN IF NOT EXISTS telefono TEXT;
ALTER TABLE inc.canje ADD COLUMN IF NOT EXISTS nota TEXT;

-- los canjes anteriores reciben su código en orden de creación
UPDATE inc.canje c SET codigo = 'C360-' || nextval('inc.canje_codigo_seq')
FROM (SELECT canje_id FROM inc.canje WHERE codigo IS NULL ORDER BY creado_en, canje_id) o
WHERE c.canje_id = o.canje_id;

ALTER TABLE inc.canje ALTER COLUMN codigo SET DEFAULT 'C360-' || nextval('inc.canje_codigo_seq');
ALTER TABLE inc.canje ALTER COLUMN codigo SET NOT NULL;
ALTER TABLE inc.canje DROP CONSTRAINT IF EXISTS canje_codigo_key;
ALTER TABLE inc.canje ADD CONSTRAINT canje_codigo_key UNIQUE (codigo);
ALTER TABLE inc.canje DROP CONSTRAINT IF EXISTS canje_modalidad_check;
ALTER TABLE inc.canje ADD CONSTRAINT canje_modalidad_check CHECK (modalidad IN ('AGENCIA','SUPERVISOR'));
ALTER TABLE inc.canje DROP CONSTRAINT IF EXISTS canje_horario_check;
ALTER TABLE inc.canje ADD CONSTRAINT canje_horario_check CHECK (horario IN ('MANANA','TARDE'));

-- Catálogo del diseño. Se actualiza por id (lo usan los canjes existentes); los que no están en el diseño se desactivan.
UPDATE inc.recompensa r SET
    nombre = v.nombre, categoria = v.categoria, costo_puntos = v.costo_puntos, descripcion = v.descripcion,
    stock = v.stock, nivel_minimo = NULL, activa = true
FROM (VALUES
    (8,  'Entradas de cine x2',                 'EXPERIENCIA',    250,  'Válido cualquier día en salas Cineplanet.',              10),
    (3,  'Reconocimiento público de Gerencia',  'RECONOCIMIENTO', 300,  'Mención oficial en boletín y reunión mensual.',          22),
    (10, 'Kit de campo (mochila + power bank)', 'EXPERIENCIA',    400,  'Equipamiento impermeable para visitas en ruta.',         12),
    (2,  'Mentoría con gerente regional',       'MENTORIA',       600,  'Sesión 1 a 1 de crecimiento y línea de carrera.',        16),
    (4,  'Almuerzo familiar',                   'EXPERIENCIA',    750,  'Vale de consumo hasta S/ 180 en restaurantes aliados.',   8),
    (5,  'Medio día libre',                     'TIEMPO_LIBRE',   900,  'Coordina tu turno libre con tu jefatura directa.',       14),
    (1,  'Curso certificado de finanzas',       'FORMACION',      1200, 'Especialización en análisis de microfinanzas.',           9),
    (6,  'Día de bienestar',                    'TIEMPO_LIBRE',   1800, 'Día libre completo + acceso a circuito spa aliado.',      5)
) AS v(recompensa_id, nombre, categoria, costo_puntos, descripcion, stock)
WHERE r.recompensa_id = v.recompensa_id;

UPDATE inc.recompensa SET activa = false, nivel_minimo = NULL WHERE recompensa_id IN (7, 9);
