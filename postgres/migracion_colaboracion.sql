-- =====================================================================
-- INTEGRA 360 · Migración: colaboración, aprendizaje y aporte a la Caja (2026-12)
-- Para bases creadas con una versión anterior de tables.sql. Es reejecutable y no necesita recargar datos.
--
--   psql "$DATABASE_URL" -f postgres/migracion_colaboracion.sql
--
-- Agrega:
--   * col.*            buzón de dudas de "Mi Ruta": dudas, hilo de mensajes, colegas invitados y la base normativa
--                      que consulta la IA (búsqueda de texto completo en PostgreSQL, sin servicios externos)
--   * mis.curso*       catálogo de cursos y minicursos y los que completó cada analista
--   * inc.libro_puntos dos orígenes nuevos de puntos: COLABORACION y APRENDIZAJE
--   * regla DESARROLLO puntos por colaborar y por aprender, con topes (versionada en inc.regla_version)
--   * ret.parametro_version: costo_analista_mensual, para el aporte neto a la Caja del perfilado
-- Vive en la raíz de postgres/ para que instalar-funciones.ts no la ejecute en cada arranque.
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS col;    -- colaboración: buzón de dudas y base normativa

-- Orígenes nuevos del libro de puntos
ALTER TABLE inc.libro_puntos DROP CONSTRAINT IF EXISTS libro_puntos_origen_check;
ALTER TABLE inc.libro_puntos ADD CONSTRAINT libro_puntos_origen_check CHECK (origen IN (
    'MISION','META_SEGURA','META_RETADORA','META_TRAMO','RECUPERACION','CANJE','AJUSTE','PISO_COYUNTURA',
    'COLABORACION','APRENDIZAJE'));

-- ---------------------------------------------------------------------
-- Aprendizaje: cursos y minicursos (en producción el avance llegaría del LMS de la Caja)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mis.curso (
    curso_id     SERIAL PRIMARY KEY,
    codigo       TEXT UNIQUE NOT NULL,
    nombre       TEXT NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('MINICURSO','CURSO')),
    tema         TEXT NOT NULL,
    minutos      INT NOT NULL CHECK (minutos > 0),
    descripcion  TEXT,
    activo       BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS mis.curso_completado (
    analista_id   UUID NOT NULL REFERENCES org.analista,
    curso_id      INT NOT NULL REFERENCES mis.curso,
    completado_en TIMESTAMPTZ NOT NULL,
    movimiento_id BIGINT REFERENCES inc.libro_puntos,   -- NULL si ya había llegado al tope del mes
    PRIMARY KEY (analista_id, curso_id)
);

-- ---------------------------------------------------------------------
-- Colaboración: buzón de dudas
-- ---------------------------------------------------------------------
-- Base normativa y guías que consulta la IA. tsv se arma sin tildes para que "credito" encuentre "crédito".
CREATE OR REPLACE FUNCTION col.normalizar(p text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $function$
    SELECT translate(lower(coalesce(p, '')), 'áéíóúüñàèìòù', 'aeiouunaeiou');
$function$;

CREATE TABLE IF NOT EXISTS col.documento (
    documento_id SERIAL PRIMARY KEY,
    codigo       TEXT UNIQUE NOT NULL,
    titulo       TEXT NOT NULL,
    fuente       TEXT NOT NULL,              -- norma o guía de la que sale
    tema         TEXT NOT NULL,              -- CLASIFICACION, PROVISIONES, COBRANZA, TRANSPARENCIA...
    texto        TEXT NOT NULL,
    activo       BOOLEAN NOT NULL DEFAULT true,
    tsv          TSVECTOR GENERATED ALWAYS AS (
                     setweight(to_tsvector('spanish', col.normalizar(titulo)), 'A') ||
                     setweight(to_tsvector('spanish', col.normalizar(texto)), 'B')) STORED
);
CREATE INDEX IF NOT EXISTS documento_tsv_idx ON col.documento USING gin (tsv);

CREATE TABLE IF NOT EXISTS col.duda (
    duda_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    analista_id  UUID NOT NULL REFERENCES org.analista,       -- quien pregunta
    cliente_id   UUID REFERENCES core.cliente,                 -- cliente de su cartera sobre el que pregunta
    accion       TEXT,                                         -- acción de Mi Ruta para ese cliente (COBRANZA, RENOVAR…)
    texto        TEXT NOT NULL CHECK (length(texto) BETWEEN 10 AND 2000),
    estado       TEXT NOT NULL DEFAULT 'ABIERTA' CHECK (estado IN ('ABIERTA','RESUELTA')),
    ia_estado    TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (ia_estado IN ('PENDIENTE','LISTA','ERROR')),
    ia_error     TEXT,
    ia_pedida_en TIMESTAMPTZ,                -- cuándo se lanzó la IA (para reintentar si quedó colgada)
    creado_en    TIMESTAMPTZ NOT NULL,
    resuelta_en  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS duda_analista_idx ON col.duda (analista_id, creado_en DESC);

-- Hilo de la duda. autor_id NULL = respuesta de la IA.
CREATE TABLE IF NOT EXISTS col.mensaje (
    mensaje_id   BIGSERIAL PRIMARY KEY,
    duda_id      UUID NOT NULL REFERENCES col.duda ON DELETE CASCADE,
    autor_id     UUID REFERENCES org.usuario,
    texto        TEXT NOT NULL CHECK (length(texto) BETWEEN 1 AND 4000),
    fuentes      JSONB,                      -- IA: documentos citados [{codigo, titulo, fuente}]
    modelo       TEXT,                       -- IA: modelo que respondió (o 'REGLAS' sin LLM)
    util         BOOLEAN NOT NULL DEFAULT false,   -- quien preguntó dijo que le ayudó
    util_en      TIMESTAMPTZ,
    movimiento_id BIGINT REFERENCES inc.libro_puntos, -- puntos que recibió el colega por ayudar
    creado_en    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS mensaje_duda_idx ON col.mensaje (duda_id, mensaje_id);

-- Colegas a los que la IA recomienda consultar: activos y con éxito en clientes parecidos.
CREATE TABLE IF NOT EXISTS col.invitacion (
    duda_id      UUID NOT NULL REFERENCES col.duda ON DELETE CASCADE,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    motivo       JSONB NOT NULL,             -- {casos, exitos, tasa_exito, criterio, misma_agencia}
    creado_en    TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (duda_id, analista_id)
);
CREATE INDEX IF NOT EXISTS invitacion_analista_idx ON col.invitacion (analista_id);

-- ---------------------------------------------------------------------
-- Regla DESARROLLO (puntos que no suman monto) y costo del analista para el aporte
-- ---------------------------------------------------------------------
INSERT INTO inc.regla_version (codigo, version, parametros, vigente_desde_periodo, aprobada_en)
SELECT 'DESARROLLO', 1,
       '{"colaboracion": {"puntos_util": 40, "tope_mes": 8, "tope_mismo_colega_mes": 2},
         "aprendizaje": {"puntos_minicurso": 20, "puntos_curso": 60, "tope_mes": 6}}'::jsonb,
       (SELECT min(periodo_id) FROM kpi.periodo), now()
WHERE NOT EXISTS (SELECT 1 FROM inc.regla_version WHERE codigo = 'DESARROLLO')
  AND EXISTS (SELECT 1 FROM kpi.periodo);   -- base vacía: la crea etl/generar_sintetico.py

UPDATE ret.parametro_version
SET parametros = parametros || '{"costo_analista_mensual": 4500}'::jsonb,
    notas = notas || '{"costo_analista_mensual": "Supuesto de RRHH: sueldo, cargas sociales, movilidad y equipo de un analista por mes (S/). Se resta en el aporte neto a la Caja."}'::jsonb
WHERE NOT parametros ? 'costo_analista_mensual';

-- Los cursos y la base normativa se cargan con las funciones (postgres/col/datos_referencia.sql).
