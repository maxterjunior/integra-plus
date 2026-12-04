-- =====================================================================
-- INTEGRA 360 · Migración: perfilado y ponderación del analista (2026-12)
-- Para bases creadas con una versión anterior de tables.sql. Es reejecutable.
-- Después de aplicarla hay que recargar los datos (python etl/generar_sintetico.py)
-- y reinstalar las funciones (bun run db:funciones).
--
--   psql "$DATABASE_URL" -f postgres/migracion_perfilado.sql
--
-- Vive en la raíz de postgres/ para que instalar-funciones.ts no la ejecute en cada arranque.
-- =====================================================================

ALTER TABLE org.analista ADD COLUMN IF NOT EXISTS fecha_nacimiento DATE;

CREATE TABLE IF NOT EXISTS org.analista_trayectoria (
    id           BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    fecha        DATE NOT NULL,
    evento       TEXT NOT NULL CHECK (evento IN ('INGRESO','ASCENSO','SALIDA','REINGRESO')),
    categoria    TEXT,
    motivo       TEXT,
    UNIQUE (analista_id, fecha, evento)
);

CREATE TABLE IF NOT EXISTS org.analista_ausencia (
    id           BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    tipo         TEXT NOT NULL CHECK (tipo IN ('VACACIONES','PERMISO','DESCANSO_MEDICO','LICENCIA')),
    desde        DATE NOT NULL,
    hasta        DATE NOT NULL,
    dias         SMALLINT NOT NULL CHECK (dias > 0),
    programada   BOOLEAN NOT NULL,
    solicitada_en DATE NOT NULL,
    CHECK (hasta >= desde)
);

CREATE TABLE IF NOT EXISTS org.competencia_zona (
    id           BIGSERIAL PRIMARY KEY,
    zona_id      INT NOT NULL REFERENCES org.zona,
    periodo_id   INT NOT NULL REFERENCES kpi.periodo,
    entidad      TEXT NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('TASA_PROMOCIONAL','CAMPANA','NUEVA_AGENCIA','CAPTACION_ANALISTAS')),
    intensidad   SMALLINT NOT NULL CHECK (intensidad BETWEEN 1 AND 3),
    detalle      TEXT,
    fuente       TEXT NOT NULL DEFAULT 'JEFATURA'
);

CREATE TABLE IF NOT EXISTS core.visita (
    visita_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evento_uid   TEXT UNIQUE NOT NULL,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    cliente_id   UUID REFERENCES core.cliente,
    fecha        DATE NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('PROSPECCION','EVALUACION','SEGUIMIENTO','COBRANZA')),
    lote_id      BIGINT REFERENCES aud.lote_carga
);
CREATE INDEX IF NOT EXISTS ix_visita_analista_fecha ON core.visita (analista_id, fecha);

CREATE TABLE IF NOT EXISTS inc.reconocimiento (
    id           BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    fecha        DATE NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('JEFATURA','GERENCIA','PARES','CLIENTE')),
    motivo       TEXT NOT NULL,
    otorgado_por UUID REFERENCES org.usuario
);
