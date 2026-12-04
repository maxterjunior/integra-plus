-- =====================================================================
-- INTEGRA 360  ·  Esquema PostgreSQL (R1 + preparado para R2)
-- Fuente: INTEGRA_Propuesta_Integral_v3.docx (secc. 6 "Modelo de datos" y Anexo C)
-- Convenciones:
--   * Todo hecho de negocio lleva fecha_evento, fecha_proceso, fuente y lote_id.
--   * Los eventos del core son inmutables (solo INSERT); correcciones = nuevo evento.
--   * Idempotencia mediante llaves únicas (evento_uid / idempotency_key).
--   * Montos en soles NUMERIC(14,2); porcentajes como fracción NUMERIC(7,4) (0.0420 = 4,2%).
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- para EXCLUDE en core.asignacion_cartera

CREATE SCHEMA IF NOT EXISTS org;    -- organización y personas
CREATE SCHEMA IF NOT EXISTS core;   -- réplica sintética del core financiero (solo lectura para la app)
CREATE SCHEMA IF NOT EXISTS kpi;    -- indicadores por periodo
CREATE SCHEMA IF NOT EXISTS mis;    -- misiones, evidencias, validaciones
CREATE SCHEMA IF NOT EXISTS inc;    -- reglas, puntos, niveles, recompensas, presupuesto
CREATE SCHEMA IF NOT EXISTS meta;   -- Mi Meta: ciclos, ofertas, aprobaciones, compromisos, liquidación
CREATE SCHEMA IF NOT EXISTS coy;    -- Modo Coyuntura
CREATE SCHEMA IF NOT EXISTS inf;    -- informes con LLM
CREATE SCHEMA IF NOT EXISTS aud;    -- auditoría y lotes de carga
CREATE SCHEMA IF NOT EXISTS col;    -- colaboración: buzón de dudas y base normativa

-- ---------------------------------------------------------------------
-- 0. Lotes de carga y periodos
-- ---------------------------------------------------------------------
CREATE TABLE aud.lote_carga (
    lote_id        BIGSERIAL PRIMARY KEY,
    fuente         TEXT NOT NULL,            -- 'SINTETICO', 'CSV_CORE', 'SBS', 'ENFEN', ...
    archivo        TEXT,
    hash_archivo   TEXT UNIQUE,              -- evita recargar el mismo archivo
    filas_ok       INT DEFAULT 0,
    filas_rechazo  INT DEFAULT 0,
    estado         TEXT NOT NULL DEFAULT 'PROCESANDO'
                   CHECK (estado IN ('PROCESANDO','OK','CON_ERRORES','RECHAZADO')),
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE aud.lote_rechazo (
    id         BIGSERIAL PRIMARY KEY,
    lote_id    BIGINT NOT NULL REFERENCES aud.lote_carga,
    fila       INT,
    motivo     TEXT NOT NULL,               -- 'FORMATO', 'DUPLICADO', 'FK_INEXISTENTE'...
    payload    JSONB
);

CREATE TABLE kpi.periodo (
    periodo_id   INT PRIMARY KEY,           -- AAAAMM, ej. 202612
    fecha_ini    DATE NOT NULL,
    fecha_fin    DATE NOT NULL,
    dias_habiles SMALLINT,
    estado       TEXT NOT NULL DEFAULT 'ABIERTO' CHECK (estado IN ('ABIERTO','CERRADO'))
);

-- ---------------------------------------------------------------------
-- 1. Organización
-- ---------------------------------------------------------------------
CREATE TABLE org.zona (
    zona_id        SERIAL PRIMARY KEY,
    nombre         TEXT NOT NULL,            -- 'Valle Virú', 'Trujillo Metropolitano'
    departamento   TEXT NOT NULL,
    provincia      TEXT,
    ubigeo         CHAR(6),
    tipo           TEXT NOT NULL CHECK (tipo IN ('URBANA','PERIURBANA','RURAL')),
    perfil_agricola BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE org.sector_economico (
    sector_id   SERIAL PRIMARY KEY,
    codigo      TEXT UNIQUE NOT NULL,       -- 'AGRO_ESPARRAGO', 'COMERCIO', 'TRANSPORTE'...
    nombre      TEXT NOT NULL,
    estacional  BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE org.agencia (
    agencia_id   SERIAL PRIMARY KEY,
    codigo       TEXT UNIQUE NOT NULL,
    nombre       TEXT NOT NULL,              -- 'Agencia Virú'
    zona_id      INT NOT NULL REFERENCES org.zona,
    activa       BOOLEAN NOT NULL DEFAULT true,
    es_piloto    BOOLEAN NOT NULL DEFAULT false,
    es_control   BOOLEAN NOT NULL DEFAULT false  -- agencia de control para evaluación causal
);

CREATE TABLE org.rol (
    rol_id  TEXT PRIMARY KEY                 -- ANALISTA, JEFATURA, GERENCIA, RRHH, ADMIN, AUDITOR, COMITE
);

CREATE TABLE org.usuario (
    usuario_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo_empleado TEXT UNIQUE NOT NULL,     -- sintético en demo
    nombres         TEXT NOT NULL,
    apellidos       TEXT NOT NULL,
    email           TEXT UNIQUE,
    clave_hash      TEXT NOT NULL,            -- bcrypt (crypt() de pgcrypto o Bun.password); nunca texto plano
    activo          BOOLEAN NOT NULL DEFAULT true,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un usuario puede tener varios roles, con ámbito (agencia) y vigencia
CREATE TABLE org.usuario_rol (
    usuario_id  UUID NOT NULL REFERENCES org.usuario,
    rol_id      TEXT NOT NULL REFERENCES org.rol,
    agencia_id  INT REFERENCES org.agencia,  -- NULL = ámbito institucional
    vigente_desde DATE NOT NULL,
    vigente_hasta DATE,
    PRIMARY KEY (usuario_id, rol_id, vigente_desde)
);

-- Datos del analista que alimentan el modelo de metas (antigüedad, segmento, etc.)
CREATE TABLE org.analista (
    analista_id     UUID PRIMARY KEY REFERENCES org.usuario,
    agencia_id      INT NOT NULL REFERENCES org.agencia,
    fecha_ingreso   DATE NOT NULL,
    categoria       TEXT,                    -- 'JUNIOR','SENIOR','MASTER'
    segmento_cartera TEXT,                   -- 'MYPE','CONSUMO','AGRO','MIXTO'
    jefe_id         UUID REFERENCES org.usuario,
    fecha_nacimiento DATE                    -- solo descriptivo: la edad no entra en ningún puntaje
);

-- Trayectoria laboral: ingreso, ascensos y salidas con reingreso (perfilado)
CREATE TABLE org.analista_trayectoria (
    id           BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    fecha        DATE NOT NULL,
    evento       TEXT NOT NULL CHECK (evento IN ('INGRESO','ASCENSO','SALIDA','REINGRESO')),
    categoria    TEXT,                       -- categoría desde ese evento (claves de PERFIL_CATEGORIAS)
    motivo       TEXT,
    UNIQUE (analista_id, fecha, evento)
);

-- Vacaciones, permisos y descansos. programada = false y aviso corto son señal de fuga
CREATE TABLE org.analista_ausencia (
    id           BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    tipo         TEXT NOT NULL CHECK (tipo IN ('VACACIONES','PERMISO','DESCANSO_MEDICO','LICENCIA')),
    desde        DATE NOT NULL,
    hasta        DATE NOT NULL,
    dias         SMALLINT NOT NULL CHECK (dias > 0),
    programada   BOOLEAN NOT NULL,           -- estaba en el rol de vacaciones / pedida con anticipación
    solicitada_en DATE NOT NULL,
    CHECK (hasta >= desde)
);

-- Movimientos de la competencia por zona (lo reporta la jefatura o sale del boletín SBS)
CREATE TABLE org.competencia_zona (
    id           BIGSERIAL PRIMARY KEY,
    zona_id      INT NOT NULL REFERENCES org.zona,
    periodo_id   INT NOT NULL REFERENCES kpi.periodo,
    entidad      TEXT NOT NULL,              -- anonimizada en la demo: 'Caja competidora A'
    tipo         TEXT NOT NULL CHECK (tipo IN ('TASA_PROMOCIONAL','CAMPANA','NUEVA_AGENCIA','CAPTACION_ANALISTAS')),
    intensidad   SMALLINT NOT NULL CHECK (intensidad BETWEEN 1 AND 3),
    detalle      TEXT,
    fuente       TEXT NOT NULL DEFAULT 'JEFATURA'
);

-- Grupo comparable para metas R1 (zona + sector + antigüedad)
CREATE TABLE org.grupo_comparable (
    grupo_id        SERIAL PRIMARY KEY,
    periodo_id      INT NOT NULL REFERENCES kpi.periodo,
    zona_tipo       TEXT NOT NULL,
    segmento_cartera TEXT NOT NULL,
    rango_antiguedad TEXT NOT NULL,          -- '<1','1-3','3-5','5+'
    promedio_colocacion NUMERIC(14,2),
    factor_estacional   NUMERIC(7,4) DEFAULT 1,
    UNIQUE (periodo_id, zona_tipo, segmento_cartera, rango_antiguedad)
);
CREATE TABLE org.analista_grupo (
    analista_id UUID REFERENCES org.analista,
    periodo_id  INT REFERENCES kpi.periodo,
    grupo_id    INT NOT NULL REFERENCES org.grupo_comparable,
    PRIMARY KEY (analista_id, periodo_id)
);

-- ---------------------------------------------------------------------
-- 2. Core sintético (clientes, créditos, pagos, transferencias, expedientes)
--    En producción esto sería una réplica de solo lectura del core.
-- ---------------------------------------------------------------------
CREATE TABLE core.cliente (
    cliente_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo_hash   TEXT UNIQUE NOT NULL,      -- seudónimo; nunca DNI real
    tipo_persona  CHAR(1) NOT NULL CHECK (tipo_persona IN ('N','J')),
    sector_id     INT REFERENCES org.sector_economico,
    zona_id       INT REFERENCES org.zona,
    fecha_alta    DATE NOT NULL,
    calificacion_sbs TEXT CHECK (calificacion_sbs IN ('NOR','CPP','DEF','DUD','PER'))
);

CREATE TABLE core.producto (
    producto_id  SERIAL PRIMARY KEY,
    codigo       TEXT UNIQUE NOT NULL,
    nombre       TEXT NOT NULL,
    tipo_credito TEXT NOT NULL               -- clasificación SBS: MICROEMPRESA, PEQ_EMPRESA, CONSUMO, AGRO...
);

CREATE TABLE core.credito (
    credito_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nro_credito     TEXT UNIQUE NOT NULL,
    cliente_id      UUID NOT NULL REFERENCES core.cliente,
    producto_id     INT NOT NULL REFERENCES core.producto,
    agencia_id      INT NOT NULL REFERENCES org.agencia,
    analista_origen_id UUID NOT NULL REFERENCES org.analista,
    tipo_operacion  TEXT NOT NULL CHECK (tipo_operacion IN ('NUEVO','RENOVACION','AMPLIACION','REFINANCIADO','REPROGRAMADO')),
    credito_origen_id UUID REFERENCES core.credito,   -- para renovación/refinanciación
    monto_desembolsado NUMERIC(14,2) NOT NULL CHECK (monto_desembolsado > 0),
    tasa_tea        NUMERIC(7,4) NOT NULL,
    nro_cuotas      SMALLINT NOT NULL,
    fecha_desembolso DATE NOT NULL,
    fecha_vencimiento DATE NOT NULL,
    estado          TEXT NOT NULL DEFAULT 'VIGENTE'
                    CHECK (estado IN ('VIGENTE','VENCIDO','JUDICIAL','CASTIGADO','CANCELADO')),
    verificado_core BOOLEAN NOT NULL DEFAULT true,  -- RN-08: solo cuenta lo verificado
    fuente          TEXT NOT NULL DEFAULT 'SINTETICO',
    lote_id         BIGINT REFERENCES aud.lote_carga,
    fecha_proceso   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON core.credito (analista_origen_id, fecha_desembolso);

-- Titularidad de cartera: quién administra el crédito en cada momento
CREATE TABLE core.asignacion_cartera (
    id           BIGSERIAL PRIMARY KEY,
    credito_id   UUID NOT NULL REFERENCES core.credito,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    desde        DATE NOT NULL,
    hasta        DATE,
    motivo       TEXT NOT NULL CHECK (motivo IN ('ORIGINACION','TRANSFERENCIA','REASIGNACION','SALIDA_ANALISTA')),
    EXCLUDE USING gist (credito_id WITH =, daterange(desde, hasta, '[)') WITH &&)
);

-- Transferencias explícitas (caso adverso: "transferencia sin pago no es recuperación")
CREATE TABLE core.transferencia (
    transferencia_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evento_uid       TEXT UNIQUE NOT NULL,
    credito_id       UUID NOT NULL REFERENCES core.credito,
    analista_desde   UUID NOT NULL REFERENCES org.analista,
    analista_hacia   UUID NOT NULL REFERENCES org.analista,
    dias_atraso_al_transferir INT NOT NULL DEFAULT 0,
    fecha_evento     DATE NOT NULL,
    fecha_proceso    TIMESTAMPTZ NOT NULL DEFAULT now(),
    lote_id          BIGINT REFERENCES aud.lote_carga
);

CREATE TABLE core.cuota (
    credito_id     UUID NOT NULL REFERENCES core.credito,
    nro_cuota      SMALLINT NOT NULL,
    fecha_venc     DATE NOT NULL,
    capital        NUMERIC(14,2) NOT NULL,
    interes        NUMERIC(14,2) NOT NULL,
    PRIMARY KEY (credito_id, nro_cuota)
);

CREATE TABLE core.pago (
    pago_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evento_uid     TEXT UNIQUE NOT NULL,     -- idempotencia: pago duplicado no suma
    credito_id     UUID NOT NULL REFERENCES core.credito,
    nro_cuota      SMALLINT,
    monto          NUMERIC(14,2) NOT NULL CHECK (monto > 0),
    tipo           TEXT NOT NULL CHECK (tipo IN ('EFECTIVO','DEBITO','REFINANCIACION','CONDONACION','CASTIGO')),
    dias_atraso    INT NOT NULL DEFAULT 0,
    fecha_evento   DATE NOT NULL,
    fecha_proceso  TIMESTAMPTZ NOT NULL DEFAULT now(),
    fuente         TEXT NOT NULL DEFAULT 'SINTETICO',
    lote_id        BIGINT REFERENCES aud.lote_carga
);
CREATE INDEX ON core.pago (credito_id, fecha_evento);

-- Foto mensual de saldo/atraso por crédito (base de mora por cohorte)
CREATE TABLE core.saldo_mensual (
    credito_id    UUID NOT NULL REFERENCES core.credito,
    periodo_id    INT NOT NULL REFERENCES kpi.periodo,
    analista_id   UUID NOT NULL REFERENCES org.analista,  -- titular al cierre
    saldo_capital NUMERIC(14,2) NOT NULL,
    dias_atraso   INT NOT NULL,
    en_mora       BOOLEAN GENERATED ALWAYS AS (dias_atraso > 30) STORED,
    reprogramado  BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (credito_id, periodo_id)
);

CREATE TABLE core.expediente (
    expediente_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evento_uid     TEXT UNIQUE NOT NULL,
    analista_id    UUID NOT NULL REFERENCES org.analista,
    agencia_id     INT NOT NULL REFERENCES org.agencia,
    credito_id     UUID REFERENCES core.credito,  -- NULL si no se desembolsó
    fecha_presentado DATE NOT NULL,
    fecha_resuelto   DATE,
    resultado      TEXT CHECK (resultado IN ('APROBADO','DEVUELTO','RECHAZADO','DESISTIDO')),
    fecha_proceso  TIMESTAMPTZ NOT NULL DEFAULT now(),
    lote_id        BIGINT REFERENCES aud.lote_carga
);
CREATE TABLE core.devolucion (
    id             BIGSERIAL PRIMARY KEY,
    expediente_id  UUID NOT NULL REFERENCES core.expediente,
    motivo         TEXT NOT NULL,            -- 'DOC_INCOMPLETA','FLUJO_CAJA','GARANTIA'...
    fecha          DATE NOT NULL
);

-- Encuesta de satisfacción (indicador del informe: 4,6 / 5)
CREATE TABLE core.encuesta_satisfaccion (
    id           BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    credito_id   UUID REFERENCES core.credito,
    puntaje      NUMERIC(3,1) NOT NULL CHECK (puntaje BETWEEN 1 AND 5),
    fecha        DATE NOT NULL
);

-- Visitas de campo registradas en la app móvil (cliente NULL = prospección)
CREATE TABLE core.visita (
    visita_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evento_uid   TEXT UNIQUE NOT NULL,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    cliente_id   UUID REFERENCES core.cliente,
    fecha        DATE NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('PROSPECCION','EVALUACION','SEGUIMIENTO','COBRANZA')),
    lote_id      BIGINT REFERENCES aud.lote_carga
);
CREATE INDEX ix_visita_analista_fecha ON core.visita (analista_id, fecha);

-- Alertas de calidad (RN-07: refinanciaciones atípicas, transferencias, fraccionamiento)
CREATE TABLE core.alerta_calidad (
    alerta_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    analista_id  UUID NOT NULL REFERENCES org.analista,
    credito_id   UUID REFERENCES core.credito,
    tipo         TEXT NOT NULL CHECK (tipo IN ('REFINANCIACION_ATIPICA','TRANSFERENCIA','FRACCIONAMIENTO','DUPLICADO','OTRA')),
    detalle      TEXT,
    estado       TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','DESCARTADA','CONFIRMADA')),
    creada_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    resuelta_por UUID REFERENCES org.usuario,
    resuelta_en  TIMESTAMPTZ
);

-- ---------------------------------------------------------------------
-- 3. Indicadores
-- ---------------------------------------------------------------------
CREATE TABLE kpi.indicador_def (
    indicador_id  TEXT PRIMARY KEY,          -- 'COLOCACION', 'MORA_30', 'TASA_DEVOLUCION', 'RENOVACIONES'...
    nombre        TEXT NOT NULL,
    dimension     TEXT NOT NULL CHECK (dimension IN ('COMERCIAL','CARTERA','OPERACION','GESTION','APRENDIZAJE','COLABORACION')),
    formula       TEXT NOT NULL,             -- descripción legible / SQL de referencia
    unidad        TEXT NOT NULL,             -- 'PEN','PCT','CONTEO','PUNTAJE'
    mayor_es_mejor BOOLEAN NOT NULL,
    version       INT NOT NULL DEFAULT 1
);

CREATE TABLE kpi.indicador_valor (
    analista_id   UUID NOT NULL REFERENCES org.analista,
    periodo_id    INT NOT NULL REFERENCES kpi.periodo,
    indicador_id  TEXT NOT NULL REFERENCES kpi.indicador_def,
    valor         NUMERIC(16,4),             -- NULL = sin información suficiente
    numerador     NUMERIC(16,4),
    denominador   NUMERIC(16,4),
    referencia_agencia NUMERIC(16,4),        -- promedio de agencia para contexto
    calculado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
    version_calculo INT NOT NULL DEFAULT 1,
    PRIMARY KEY (analista_id, periodo_id, indicador_id)
);

-- ---------------------------------------------------------------------
-- 4. Reglas versionadas (compartidas por liquidación y simulador)
-- ---------------------------------------------------------------------
CREATE TABLE inc.regla_version (
    regla_version_id SERIAL PRIMARY KEY,
    codigo        TEXT NOT NULL,             -- 'MI_META', 'NIVELES', 'COYUNTURA_PESOS', 'MISION_PUNTOS'
    version       INT NOT NULL,
    parametros    JSONB NOT NULL,            -- tramos, % bono, puntos, umbrales de mora, etc.
    vigente_desde_periodo INT NOT NULL REFERENCES kpi.periodo,
    vigente_hasta_periodo INT REFERENCES kpi.periodo,
    aprobada_por  UUID REFERENCES org.usuario,   -- Comité
    aprobada_en   TIMESTAMPTZ,
    UNIQUE (codigo, version)
);

-- ---------------------------------------------------------------------
-- 5. Misiones, evidencias, validaciones
-- ---------------------------------------------------------------------
CREATE TABLE mis.mision_tipo (
    mision_tipo_id SERIAL PRIMARY KEY,
    codigo        TEXT UNIQUE NOT NULL,      -- 'CALIDAD_EXPEDIENTES', 'RECUPERACION', ...
    nombre        TEXT NOT NULL,
    indicador_id  TEXT NOT NULL REFERENCES kpi.indicador_def,
    descripcion   TEXT,
    recursos      JSONB,                     -- checklist, cápsulas, mentoría
    evidencias_requeridas JSONB NOT NULL,
    puntos_base   INT NOT NULL,
    ventana_dias  INT NOT NULL,
    ventana_maduracion_dias INT NOT NULL DEFAULT 0,  -- puntos pendientes hasta madurar
    relevancia_estrategica NUMERIC(5,2) NOT NULL DEFAULT 1,
    activa        BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE mis.mision_dependencia (
    mision_tipo_id   INT REFERENCES mis.mision_tipo,
    requiere_tipo_id INT REFERENCES mis.mision_tipo,
    PRIMARY KEY (mision_tipo_id, requiere_tipo_id),
    CHECK (mision_tipo_id <> requiere_tipo_id)
);

CREATE TABLE mis.mision_asignacion (
    asignacion_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mision_tipo_id INT NOT NULL REFERENCES mis.mision_tipo,
    analista_id    UUID NOT NULL REFERENCES org.analista,
    linea_base     NUMERIC(16,4) NOT NULL,
    objetivo       NUMERIC(16,4) NOT NULL,
    prioridad_score NUMERIC(8,4),           -- gravedad × relevancia × viabilidad
    fecha_inicio   DATE NOT NULL,
    fecha_fin      DATE NOT NULL,
    estado         TEXT NOT NULL DEFAULT 'SUGERIDA'
                   CHECK (estado IN ('SUGERIDA','CONFIRMADA','EN_CURSO','EN_VALIDACION','CUMPLIDA','NO_CUMPLIDA','CANCELADA')),
    sugerida_por   TEXT NOT NULL DEFAULT 'SISTEMA',
    confirmada_por UUID REFERENCES org.usuario,
    confirmada_en  TIMESTAMPTZ,
    regla_version_id INT REFERENCES inc.regla_version,
    resultado      NUMERIC(16,4)
);

CREATE TABLE mis.evidencia (
    evidencia_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asignacion_id  UUID NOT NULL REFERENCES mis.mision_asignacion,
    tipo           TEXT NOT NULL,            -- 'ARCHIVO','INDICADOR_SISTEMA','CHECKLIST'
    uri_objeto     TEXT,                     -- almacenamiento de objetos
    hash_contenido TEXT,                     -- detecta evidencia duplicada
    descripcion    TEXT,
    cargada_por    UUID NOT NULL REFERENCES org.usuario,
    cargada_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hash_contenido)
);

CREATE TABLE mis.validacion (
    validacion_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asignacion_id  UUID NOT NULL REFERENCES mis.mision_asignacion,
    validador_id   UUID NOT NULL REFERENCES org.usuario,
    decision       TEXT NOT NULL CHECK (decision IN ('APROBADA','RECHAZADA','DEVUELTA')),
    motivo         TEXT NOT NULL,
    decidida_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 6. Puntos, niveles, recompensas, presupuesto
-- ---------------------------------------------------------------------
CREATE TABLE inc.presupuesto (
    presupuesto_id SERIAL PRIMARY KEY,
    agencia_id     INT REFERENCES org.agencia,   -- NULL = institucional
    periodo_id     INT NOT NULL REFERENCES kpi.periodo,
    tipo           TEXT NOT NULL CHECK (tipo IN ('BONO','RECOMPENSA')),
    monto_asignado NUMERIC(14,2) NOT NULL,
    monto_reservado NUMERIC(14,2) NOT NULL DEFAULT 0,
    monto_ejecutado NUMERIC(14,2) NOT NULL DEFAULT 0,
    CHECK (monto_reservado + monto_ejecutado <= monto_asignado),
    UNIQUE (agencia_id, periodo_id, tipo)
);

-- Libro mayor de puntos (append-only)
CREATE TABLE inc.libro_puntos (
    movimiento_id  BIGSERIAL PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,    -- ej. 'MISION:<asignacion_id>'
    analista_id    UUID NOT NULL REFERENCES org.analista,
    periodo_id     INT NOT NULL REFERENCES kpi.periodo,
    origen         TEXT NOT NULL CHECK (origen IN ('MISION','META_SEGURA','META_RETADORA','META_TRAMO','RECUPERACION','CANJE','AJUSTE','PISO_COYUNTURA',
                                               'COLABORACION','APRENDIZAJE')),  -- buzón de dudas y cursos (regla DESARROLLO)
    origen_id      TEXT,                     -- id de la misión/liquidación/canje
    puntos         INT NOT NULL,             -- negativo en canjes
    estado         TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','VALIDADO','REVERTIDO')),
    disponible_desde DATE,                   -- maduración
    regla_version_id INT REFERENCES inc.regla_version,
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON inc.libro_puntos (analista_id, estado);

-- Aprendizaje: cursos y minicursos que dan puntos (en producción el avance llegaría del LMS de la Caja).
-- El catálogo se carga con las funciones: postgres/col/datos_referencia.sql
CREATE TABLE mis.curso (
    curso_id     SERIAL PRIMARY KEY,
    codigo       TEXT UNIQUE NOT NULL,
    nombre       TEXT NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('MINICURSO','CURSO')),
    tema         TEXT NOT NULL,
    minutos      INT NOT NULL CHECK (minutos > 0),
    descripcion  TEXT,
    activo       BOOLEAN NOT NULL DEFAULT true,
    -- Academia Caja360: microcursos de 3 pasos (caso real, técnica clave y reto)
    categoria    TEXT CHECK (categoria IN ('VENTAS','LIDERAZGO','MORA')),
    nivel        SMALLINT NOT NULL DEFAULT 1,   -- nivel de la academia que lo desbloquea (mis.curso_nivel)
    puntos       INT CHECK (puntos > 0),        -- NULL: los de la regla DESARROLLO según el tipo
    resumen      TEXT,                          -- '3 pasos · Caso bodega Virú + reto'
    contenido    JSONB                          -- {caso, tecnica[], pregunta, opciones[{texto, ok, feedback}]}
);

-- Niveles de la academia por puntos de aprendizaje acumulados
CREATE TABLE mis.curso_nivel (
    nivel       SMALLINT PRIMARY KEY,
    nombre      TEXT NOT NULL,
    puntos_min  INT NOT NULL UNIQUE,
    desbloquea  TEXT
);

CREATE TABLE mis.curso_completado (
    analista_id   UUID NOT NULL REFERENCES org.analista,
    curso_id      INT NOT NULL REFERENCES mis.curso,
    completado_en TIMESTAMPTZ NOT NULL,
    movimiento_id BIGINT REFERENCES inc.libro_puntos,   -- NULL si ya había llegado al tope del mes
    PRIMARY KEY (analista_id, curso_id)
);

CREATE TABLE inc.nivel_def (
    nivel        TEXT PRIMARY KEY,           -- BRONCE, PLATA, ORO, PLATINO, DIAMANTE
    orden        SMALLINT UNIQUE NOT NULL,
    puntos_min   INT NOT NULL,
    puntos_max   INT,
    beneficios   JSONB
);

CREATE TABLE inc.nivel_analista (
    analista_id  UUID NOT NULL REFERENCES org.analista,
    periodo_id   INT NOT NULL REFERENCES kpi.periodo,
    puntos_12m   INT NOT NULL,
    nivel        TEXT NOT NULL REFERENCES inc.nivel_def,
    congelado    BOOLEAN NOT NULL DEFAULT false,   -- Modo Coyuntura
    racha_meses  SMALLINT NOT NULL DEFAULT 0,
    apelacion_estado TEXT CHECK (apelacion_estado IN ('SIN','ABIERTA','ACEPTADA','RECHAZADA')),
    PRIMARY KEY (analista_id, periodo_id)
);

CREATE TABLE inc.recompensa (
    recompensa_id SERIAL PRIMARY KEY,
    nombre        TEXT NOT NULL,
    categoria     TEXT NOT NULL CHECK (categoria IN ('FORMACION','MENTORIA','RECONOCIMIENTO','EXPERIENCIA','TIEMPO_LIBRE')),
    costo_puntos  INT NOT NULL,
    costo_soles   NUMERIC(10,2) NOT NULL DEFAULT 0,
    nivel_minimo  TEXT REFERENCES inc.nivel_def,
    stock         INT,
    activa        BOOLEAN NOT NULL DEFAULT true,
    descripcion   TEXT,
    imagen        TEXT                        -- ruta en web/public; sin imagen la web dibuja el arte de la categoría
);

-- Código de seguimiento del canje (C360-NNNN)
CREATE SEQUENCE inc.canje_codigo_seq START 8401;

CREATE TABLE inc.canje (
    canje_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    analista_id   UUID NOT NULL REFERENCES org.analista,
    recompensa_id INT NOT NULL REFERENCES inc.recompensa,
    presupuesto_id INT REFERENCES inc.presupuesto,
    movimiento_id BIGINT REFERENCES inc.libro_puntos,
    estado        TEXT NOT NULL DEFAULT 'SOLICITADO' CHECK (estado IN ('SOLICITADO','APROBADO','ENTREGADO','ANULADO')),
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
    codigo        TEXT NOT NULL UNIQUE DEFAULT 'C360-' || nextval('inc.canje_codigo_seq'),
    -- coordinación de la entrega
    modalidad     TEXT CHECK (modalidad IN ('AGENCIA','SUPERVISOR')),
    horario       TEXT CHECK (horario IN ('MANANA','TARDE')),
    telefono      TEXT,
    nota          TEXT
);

-- Reconocimientos (no monetarios) que recibe el analista
CREATE TABLE inc.reconocimiento (
    id           BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    fecha        DATE NOT NULL,
    tipo         TEXT NOT NULL CHECK (tipo IN ('JEFATURA','GERENCIA','PARES','CLIENTE')),
    motivo       TEXT NOT NULL,
    otorgado_por UUID REFERENCES org.usuario
);

-- ---------------------------------------------------------------------
-- 7. Mi Meta
-- ---------------------------------------------------------------------
CREATE TABLE meta.modelo_version (
    modelo_version_id SERIAL PRIMARY KEY,
    tipo        TEXT NOT NULL CHECK (tipo IN ('REGLAS_GRUPO','LGBM_CUANTILES','SHOCK','OPTIMIZADOR')),
    version     TEXT NOT NULL,
    modo        TEXT NOT NULL CHECK (modo IN ('SOMBRA','PRODUCCION','RETIRADO')),
    metricas    JSONB,                       -- calibración, pinball loss, etc.
    entrenado_en TIMESTAMPTZ,
    UNIQUE (tipo, version)
);

CREATE TABLE meta.ciclo (
    ciclo_id     SERIAL PRIMARY KEY,
    agencia_id   INT NOT NULL REFERENCES org.agencia,
    periodo_id   INT NOT NULL REFERENCES kpi.periodo,
    meta_agencia NUMERIC(14,2) NOT NULL,     -- ej. S/ 1.050.000
    mora_max_agencia NUMERIC(7,4) NOT NULL DEFAULT 0.042,
    presupuesto_id INT REFERENCES inc.presupuesto,
    regla_version_id INT NOT NULL REFERENCES inc.regla_version,
    estado       TEXT NOT NULL DEFAULT 'PROPUESTO'
                 CHECK (estado IN ('PROPUESTO','EN_REVISION','ENVIADO_GERENCIA','APROBADO','PUBLICADO','CERRADO','LIQUIDADO')),
    coyuntura_evento_id UUID,                -- FK diferida, ver coy.evento
    UNIQUE (agencia_id, periodo_id)
);

CREATE TABLE meta.oferta (
    oferta_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ciclo_id     INT NOT NULL REFERENCES meta.ciclo,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    nivel_meta   TEXT NOT NULL CHECK (nivel_meta IN ('SEGURA','RETADORA','AMBICIOSA')),
    obligatoria  BOOLEAN GENERATED ALWAYS AS (nivel_meta <> 'AMBICIOSA') STORED,
    monto_propuesto NUMERIC(14,2) NOT NULL,
    monto_vigente   NUMERIC(14,2) NOT NULL,  -- tras ajustes aprobados
    mora_max     NUMERIC(7,4) NOT NULL,
    probabilidad NUMERIC(5,4) NOT NULL CHECK (probabilidad BETWEEN 0 AND 1),
    linea_base   NUMERIC(14,2) NOT NULL,
    bono_soles   NUMERIC(10,2) NOT NULL DEFAULT 0,
    puntos       INT NOT NULL DEFAULT 0,
    percentiles  JSONB,                      -- {p10:..., p50:..., p90:...}
    modelo_version_id INT NOT NULL REFERENCES meta.modelo_version,
    version      SMALLINT NOT NULL DEFAULT 1,
    CHECK (monto_vigente >= linea_base),     -- RN-01
    UNIQUE (ciclo_id, analista_id, nivel_meta)
);

-- Explicación (SHAP o factores de regla): "38 clientes por renovar +S/ 64 mil"
CREATE TABLE meta.oferta_factor (
    oferta_id   UUID NOT NULL REFERENCES meta.oferta,
    orden       SMALLINT NOT NULL,
    factor      TEXT NOT NULL,
    valor_texto TEXT,
    efecto_soles NUMERIC(14,2) NOT NULL,
    PRIMARY KEY (oferta_id, orden)
);

-- Aprobación genérica (metas, compromisos, liquidación, coyuntura, informes)
CREATE TABLE meta.aprobacion (
    aprobacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    objeto_tipo  TEXT NOT NULL CHECK (objeto_tipo IN ('OFERTA','CICLO','COMPROMISO','LIQUIDACION','COYUNTURA','INFORME','REGLA','NIVEL')),
    objeto_id    TEXT NOT NULL,
    etapa        TEXT NOT NULL CHECK (etapa IN ('REVISION','APROBACION','CONFIRMACION','APELACION')),
    actor_id     UUID NOT NULL REFERENCES org.usuario,
    rol_id       TEXT NOT NULL REFERENCES org.rol,
    decision     TEXT NOT NULL CHECK (decision IN ('APROBADO','AJUSTADO','DEVUELTO','RECHAZADO')),
    valor_antes  JSONB,
    valor_despues JSONB,
    ajuste_pct   NUMERIC(7,4),               -- RN-09: |ajuste| <= 0.10 para jefatura
    motivo       TEXT,
    decidido_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (decision NOT IN ('AJUSTADO','DEVUELTO','RECHAZADO') OR motivo IS NOT NULL)
);
CREATE INDEX ON meta.aprobacion (objeto_tipo, objeto_id);

CREATE TABLE meta.compromiso_ambiciosa (
    compromiso_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oferta_id    UUID UNIQUE NOT NULL REFERENCES meta.oferta,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    solicitado_en TIMESTAMPTZ NOT NULL DEFAULT now(),   -- RN-06: hasta el día 10
    estado       TEXT NOT NULL DEFAULT 'PENDIENTE'
                 CHECK (estado IN ('PENDIENTE','CONFIRMADO','RECHAZADO','VENCIDO')),
    decidido_por UUID REFERENCES org.usuario,
    decidido_en  TIMESTAMPTZ,                -- <= 48 h
    motivo_rechazo TEXT
);

CREATE TABLE meta.avance_diario (
    analista_id  UUID NOT NULL REFERENCES org.analista,
    ciclo_id     INT NOT NULL REFERENCES meta.ciclo,
    fecha        DATE NOT NULL,
    colocado_verificado NUMERIC(14,2) NOT NULL,
    mora_actual  NUMERIC(7,4),
    alertas_pendientes SMALLINT NOT NULL DEFAULT 0,
    PRIMARY KEY (analista_id, ciclo_id, fecha)
);

-- Plan de "Mi Ruta" armado con IA, uno por analista y día (el último que se pidió). Se guarda para no volver a
-- pagar la llamada al LLM y para que sobreviva a los reinicios de la API. Es una sugerencia, no un registro auditable.
CREATE TABLE meta.ruta_plan_ia (
    analista_id  UUID NOT NULL REFERENCES org.analista,
    fecha        DATE NOT NULL,
    plan         JSONB NOT NULL,             -- PlanRuta de api/src/servicios/ruta.ts (origen IA)
    creado_por   UUID REFERENCES org.usuario,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (analista_id, fecha)
);

-- Notas del analista sobre sus clientes ("Mi Cartera" → Notas): acuerdos, recordatorios y contexto del negocio.
CREATE TABLE meta.nota_cliente (
    nota_id      BIGSERIAL PRIMARY KEY,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    cliente_id   UUID NOT NULL REFERENCES core.cliente,
    texto        TEXT NOT NULL CHECK (length(texto) BETWEEN 3 AND 1000),
    tipo         TEXT NOT NULL DEFAULT 'NOTA' CHECK (tipo IN ('NOTA','ACUERDO','RECORDATORIO')),
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_nota_cliente_analista ON meta.nota_cliente (analista_id, cliente_id, creado_en DESC);

CREATE TABLE meta.liquidacion (
    liquidacion_id SERIAL PRIMARY KEY,
    ciclo_id     INT UNIQUE NOT NULL REFERENCES meta.ciclo,
    regla_version_id INT NOT NULL REFERENCES inc.regla_version,
    estado       TEXT NOT NULL DEFAULT 'CALCULADA'
                 CHECK (estado IN ('CALCULADA','VALIDADA_JEFATURA','APROBADA_RRHH','EXPORTADA')),
    calculada_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE meta.liquidacion_detalle (
    liquidacion_id INT NOT NULL REFERENCES meta.liquidacion,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    colocado_final NUMERIC(14,2) NOT NULL,
    mora_final   NUMERIC(7,4) NOT NULL,
    cumple_segura BOOLEAN NOT NULL,
    cumple_retadora BOOLEAN NOT NULL,
    comprometido BOOLEAN NOT NULL,
    tramo_ambiciosa TEXT CHECK (tramo_ambiciosa IN ('NINGUNO','T85','T95','T100')),
    bloqueado_por_calidad BOOLEAN NOT NULL DEFAULT false,   -- RN-07
    bono_soles   NUMERIC(10,2) NOT NULL,
    puntos       INT NOT NULL,
    regla_aplicada TEXT NOT NULL,            -- 'RN-04', etc. (trazabilidad)
    PRIMARY KEY (liquidacion_id, analista_id)
);

CREATE TABLE meta.plan_acompanamiento (           -- RN-11 / HU-11
    plan_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    analista_id  UUID NOT NULL REFERENCES org.analista,
    ciclo_id     INT NOT NULL REFERENCES meta.ciclo,
    acciones     JSONB NOT NULL,
    fecha_revision DATE NOT NULL,
    creado_por   UUID NOT NULL REFERENCES org.usuario,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Simulaciones de "Tu yo del futuro" (log; no compromete nada)
CREATE TABLE meta.simulacion (
    simulacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    analista_id  UUID NOT NULL REFERENCES org.analista,
    ciclo_id     INT NOT NULL REFERENCES meta.ciclo,
    entradas     JSONB NOT NULL,             -- {renovaciones:4, nuevos:2, recuperados:1}
    resultado    JSONB NOT NULL,             -- {colocacion:124800, tramo:'T85', bono:1100, puntos:724, nivel:'DIAMANTE', prob:0.5}
    regla_version_id INT NOT NULL REFERENCES inc.regla_version,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 8. Modo Coyuntura
-- ---------------------------------------------------------------------
CREATE TABLE coy.senal_externa (
    senal_id     BIGSERIAL PRIMARY KEY,
    fuente       TEXT NOT NULL,              -- 'ENFEN','SENAMHI','EL_PERUANO','MIDAGRI','BCRP'
    tipo         TEXT NOT NULL,              -- 'ALERTA_NINO','EMERGENCIA','PRECIO_INSUMO','LLUVIA'
    zona_id      INT REFERENCES org.zona,
    departamento TEXT,
    fecha        DATE NOT NULL,
    valor        NUMERIC(16,4),
    nivel        TEXT,                       -- 'VIGILANCIA','ALERTA', ...
    url          TEXT,
    payload      JSONB,
    UNIQUE (fuente, tipo, departamento, fecha)
);

CREATE TABLE coy.evento_analogo (
    analogo_id   SERIAL PRIMARY KEY,
    nombre       TEXT NOT NULL,              -- 'Niño Costero 2017', 'COVID-19 2020', 'Ciclón Yaku 2023'
    fecha_ini    DATE NOT NULL,
    fecha_fin    DATE
);
CREATE TABLE coy.factor_shock (
    analogo_id   INT NOT NULL REFERENCES coy.evento_analogo,
    zona_tipo    TEXT NOT NULL,
    sector_id    INT NOT NULL REFERENCES org.sector_economico,
    caida_colocacion NUMERIC(7,4) NOT NULL,  -- 0.30 = -30%
    alza_mora    NUMERIC(7,4) NOT NULL,
    PRIMARY KEY (analogo_id, zona_tipo, sector_id)
);

CREATE TABLE coy.evento (
    evento_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre       TEXT NOT NULL,
    analogo_id   INT REFERENCES coy.evento_analogo,
    fecha_inicio DATE NOT NULL,
    fecha_fin    DATE NOT NULL,              -- obligatoria (HU-17)
    estado       TEXT NOT NULL DEFAULT 'ALERTA'
                 CHECK (estado IN ('ALERTA','PROPUESTO','VALIDADO_JEFATURA','ACTIVO','EN_RETORNO','CERRADO','DESCARTADO')),
    regla_version_id INT REFERENCES inc.regla_version,  -- pesos de conducta en coyuntura
    evidencia    JSONB,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (fecha_fin > fecha_inicio)
);
CREATE TABLE coy.evento_senal (
    evento_id UUID REFERENCES coy.evento,
    senal_id  BIGINT REFERENCES coy.senal_externa,
    PRIMARY KEY (evento_id, senal_id)
);
CREATE TABLE coy.evento_agencia (
    evento_id   UUID REFERENCES coy.evento,
    agencia_id  INT REFERENCES org.agencia,
    factor_aplicado NUMERIC(7,4) NOT NULL,   -- 0.70 => Retadora 110k -> 77k
    meta_antes  NUMERIC(14,2),
    meta_despues NUMERIC(14,2),
    ciclos_retorno SMALLINT NOT NULL DEFAULT 3,
    PRIMARY KEY (evento_id, agencia_id)
);
ALTER TABLE meta.ciclo
    ADD CONSTRAINT fk_ciclo_coyuntura FOREIGN KEY (coyuntura_evento_id) REFERENCES coy.evento;

-- Clientes por cuidar (HU-18)
CREATE TABLE coy.cliente_priorizado (
    evento_id   UUID REFERENCES coy.evento,
    analista_id UUID REFERENCES org.analista,
    cliente_id  UUID REFERENCES core.cliente,
    score_riesgo NUMERIC(5,4) NOT NULL,
    accion_sugerida TEXT NOT NULL,           -- 'REPROGRAMAR','COBRANZA_PREVENTIVA','CONTACTO'
    PRIMARY KEY (evento_id, analista_id, cliente_id)
);

-- ---------------------------------------------------------------------
-- 9. Informes con LLM
-- ---------------------------------------------------------------------
CREATE TABLE inf.informe (
    informe_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    analista_id  UUID NOT NULL REFERENCES org.analista,
    periodo_id   INT NOT NULL REFERENCES kpi.periodo,
    tabla_entrada JSONB NOT NULL,            -- snapshot de kpi.indicador_valor con ids citables
    estado       TEXT NOT NULL DEFAULT 'BORRADOR'
                 CHECK (estado IN ('BORRADOR','EN_REVISION','APROBADO','PUBLICADO')),
    aprobado_por UUID REFERENCES org.usuario,
    aprobado_en  TIMESTAMPTZ,
    UNIQUE (analista_id, periodo_id)
);

CREATE TABLE inf.informe_version (
    informe_id   UUID NOT NULL REFERENCES inf.informe,
    version      SMALLINT NOT NULL,
    origen       TEXT NOT NULL CHECK (origen IN ('LLM','EDICION_HUMANA','PLANTILLA_REGLAS')),
    modelo_llm   TEXT,
    prompt       TEXT,
    contenido    JSONB NOT NULL,             -- {resumen, fortalezas, para_atender, sugerencias}
    cifras_total SMALLINT NOT NULL,
    cifras_ok    SMALLINT NOT NULL,
    terminos_prohibidos JSONB,
    creado_por   UUID REFERENCES org.usuario,
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (informe_id, version)
);

CREATE TABLE inf.informe_cifra (                  -- resultado del verificador
    informe_id   UUID NOT NULL,
    version      SMALLINT NOT NULL,
    orden        SMALLINT NOT NULL,
    texto_cifra  TEXT NOT NULL,
    indicador_id TEXT REFERENCES kpi.indicador_def,
    valor_tabla  NUMERIC(16,4),
    coincide     BOOLEAN NOT NULL,
    PRIMARY KEY (informe_id, version, orden),
    FOREIGN KEY (informe_id, version) REFERENCES inf.informe_version
);

-- ---------------------------------------------------------------------
-- 10. Auditoría transversal (append-only)
-- ---------------------------------------------------------------------
CREATE TABLE aud.bitacora (
    id          BIGSERIAL PRIMARY KEY,
    actor_id    UUID REFERENCES org.usuario,  -- NULL = sistema
    accion      TEXT NOT NULL,
    entidad     TEXT NOT NULL,
    entidad_id  TEXT NOT NULL,
    antes       JSONB,
    despues     JSONB,
    ip          INET,
    ocurrido_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION aud.bloquear_cambios() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Tabla append-only: % no permitido en %', TG_OP, TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER t_bitacora_inmutable BEFORE UPDATE OR DELETE ON aud.bitacora
    FOR EACH ROW EXECUTE FUNCTION aud.bloquear_cambios();
CREATE TRIGGER t_aprobacion_inmutable BEFORE UPDATE OR DELETE ON meta.aprobacion
    FOR EACH ROW EXECUTE FUNCTION aud.bloquear_cambios();
CREATE TRIGGER t_pago_inmutable BEFORE UPDATE OR DELETE ON core.pago
    FOR EACH ROW EXECUTE FUNCTION aud.bloquear_cambios();

-- ---------------------------------------------------------------------
-- 11. Referencia pública: boletín estadístico SBS de Cajas Municipales
--     (montos en miles de soles, tal como publica la SBS)
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS ref;

CREATE TABLE ref.sbs_situacion (           -- C-1207
    periodo_id INT NOT NULL, empresa TEXT NOT NULL,
    vigente_cp NUMERIC, vigente_lp NUMERIC, refinanciado NUMERIC,
    vencido NUMERIC, judicial NUMERIC, total NUMERIC,
    mora_pct NUMERIC GENERATED ALWAYS AS ((vencido + judicial) / NULLIF(total, 0)) STORED,
    PRIMARY KEY (periodo_id, empresa));

CREATE TABLE ref.sbs_tipo_credito (        -- C-1228
    periodo_id INT NOT NULL, empresa TEXT NOT NULL, tipo_credito TEXT NOT NULL,
    situacion TEXT NOT NULL, monto NUMERIC,
    PRIMARY KEY (periodo_id, empresa, tipo_credito, situacion));

CREATE TABLE ref.sbs_deudores (            -- C-1231
    periodo_id INT NOT NULL, empresa TEXT NOT NULL, tipo_credito TEXT NOT NULL, deudores INT,
    PRIMARY KEY (periodo_id, empresa, tipo_credito));

CREATE TABLE ref.sbs_personal (            -- C-1202
    periodo_id INT NOT NULL, empresa TEXT NOT NULL,
    gerentes INT, funcionarios INT, empleados INT, otros INT, total INT,
    PRIMARY KEY (periodo_id, empresa));

CREATE TABLE ref.sbs_departamento (        -- C-1223 (% de la cartera por departamento)
    periodo_id INT NOT NULL, empresa TEXT NOT NULL, departamento TEXT NOT NULL, pct NUMERIC,
    PRIMARY KEY (periodo_id, empresa, departamento));

CREATE TABLE ref.sbs_oficina (             -- C-1234
    periodo_id INT NOT NULL, empresa TEXT NOT NULL, codigo_oficina INT NOT NULL,
    departamento TEXT, provincia TEXT, distrito TEXT,
    depositos NUMERIC, creditos NUMERIC,
    PRIMARY KEY (periodo_id, empresa, codigo_oficina));

CREATE TABLE ref.sbs_nuevos_creditos (     -- C-1256 (flujo mensual de créditos nuevos)
    periodo_id INT NOT NULL, empresa TEXT NOT NULL, sector TEXT NOT NULL,
    nro INT, monto_mn NUMERIC, monto_me NUMERIC,
    PRIMARY KEY (periodo_id, empresa, sector));

-- ---------------------------------------------------------------------
-- 12. Retención (riesgo de fuga de analistas)
--     Población histórica SINTÉTICA solo para entrenar el modelo; no aparece en la app.
--     La genera etl/generar_historico_fuga.py. En producción se reemplaza por los ceses
--     reales de RRHH. Los periodos son ficticios (no referencian kpi.periodo).
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS ret;

CREATE TABLE ret.hist_analista (
    sim_id          INT PRIMARY KEY,
    puesto          INT NOT NULL,            -- plaza que ocupa (al salir entra un junior)
    periodo_ingreso INT NOT NULL,
    periodo_salida  INT                      -- NULL = sigue activo al final de la simulación
);

-- Foto mensual con las mismas variables que se calculan para los analistas reales
CREATE TABLE ret.hist_analista_mes (
    sim_id             INT NOT NULL REFERENCES ret.hist_analista,
    periodo_id         INT NOT NULL,
    categoria          TEXT NOT NULL CHECK (categoria IN ('JUNIOR','SENIOR','MASTER')),
    antiguedad_meses   INT NOT NULL,
    coloc_rel_3m       NUMERIC(7,4) NOT NULL,   -- colocación / promedio de la agencia, últimos 3 meses
    tendencia_coloc    NUMERIC(7,4) NOT NULL,   -- coloc_rel_3m menos la de los 3 meses previos
    saldo_rel          NUMERIC(7,4) NOT NULL,   -- saldo de cartera / promedio de la agencia
    clientes_rel       NUMERIC(7,4) NOT NULL,   -- clientes en cartera / promedio (carga)
    mora_30            NUMERIC(7,4) NOT NULL,
    delta_mora_3m      NUMERIC(7,4) NOT NULL,
    meses_sin_bono     SMALLINT NOT NULL,       -- consecutivos, tope 6
    bloqueos_rn07_6m   SMALLINT NOT NULL,       -- liquidaciones bloqueadas por calidad en 6 meses
    tasa_devolucion_3m NUMERIC(7,4) NOT NULL,
    satisfaccion_3m    NUMERIC(4,2) NOT NULL,
    -- señales adelantadas, con las definiciones de kpi.perfil_variables
    caida_visitas      NUMERIC(7,4) NOT NULL,   -- visitas de 3 meses frente a los 6 anteriores (0,3 = 30% menos)
    ausencias_no_programadas SMALLINT NOT NULL, -- días de permisos no programados en 90 días
    cancelaciones_anticipadas NUMERIC(7,4) NOT NULL, -- prepagos sin renovar en 90 días / clientes
    competencia_zona   SMALLINT NOT NULL,       -- intensidad (0 a 3) de competencia captando en su zona
    se_va_3m           BOOLEAN NOT NULL,        -- etiqueta: sale en alguno de los 3 meses siguientes
    prob_mes_real      NUMERIC(7,5) NOT NULL,   -- verdad del simulador, SOLO para validar (no es variable)
    PRIMARY KEY (sim_id, periodo_id)
);

-- Versiones del modelo de fuga (independiente de meta.modelo_version, que se regenera con la demo)
CREATE TABLE ret.modelo_version (
    modelo_version_id SERIAL PRIMARY KEY,
    version      TEXT UNIQUE NOT NULL,         -- 'fuga-AAAAMMDD-hhmm'
    algoritmo    TEXT NOT NULL,                -- 'LIGHTGBM'
    datos        TEXT NOT NULL,                -- 'SINTETICO_HIST' | 'CESES_RRHH'
    variables    JSONB NOT NULL,
    metricas     JSONB NOT NULL,               -- validación temporal y comparación con la logística
    entrenado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Puntuación de los analistas reales: probabilidad de salir en 3 meses y sus causas (SHAP)
CREATE TABLE ret.riesgo_fuga (
    analista_id       UUID NOT NULL REFERENCES org.analista,
    periodo_id        INT NOT NULL REFERENCES kpi.periodo,   -- cierre con el que se calculó
    modelo_version_id INT NOT NULL REFERENCES ret.modelo_version,
    prob_3m           NUMERIC(6,4) NOT NULL CHECK (prob_3m BETWEEN 0 AND 1),
    causas            JSONB NOT NULL,          -- [{variable, valor, aporte, texto}] las 3 que más suben el riesgo
    variables         JSONB NOT NULL,          -- foto de entrada (trazabilidad)
    calculado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (analista_id, periodo_id, modelo_version_id)
);

-- Parámetros del costo de perder a un analista y del fondo de retención (versionados, como inc.regla_version).
-- Los supuestos no salen de los datos; cada uno lleva su nota en 'notas'. Las tasas de provisión NO van aquí:
-- se leen de la regla PROVISION_SBS (inc.regla_version), la misma del perfilado.
CREATE TABLE ret.parametro_version (
    parametro_version_id SERIAL PRIMARY KEY,
    vigente_desde_periodo INT NOT NULL,
    parametros  JSONB NOT NULL,
    notas       JSONB NOT NULL,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO ret.parametro_version (vigente_desde_periodo, parametros, notas) VALUES (202601,
 '{"margen_financiero_anual": 0.15, "tasa_arrastre_recurrentes": 0.45, "aumento_mora_huerfana": 0.03,
   "costo_seleccion": 3000, "costo_capacitacion": 6000, "meses_vacante": 1, "meses_rampa": 12,
   "anios_saldo_por_sol": 0.83, "fondo_pct_bolsa": 0.12, "tope_por_analista": 600, "umbral_perdida_esperada": 4500,
   "costo_analista_mensual": 4500}',
 '{"margen_financiero_anual": "Supuesto: margen financiero / cartera promedio de una CMAC. Ajustar con los EEFF SBS de la Caja.",
   "tasa_arrastre_recurrentes": "Supuesto: de los clientes con 2+ créditos con el analista, cuántos se van con él. Con el 65% de saldo recurrente medio da ~30% de cartera fiel.",
   "aumento_mora_huerfana": "Supuesto: no se puede medir con la demo (1 sola transferencia). Con datos reales: mora de carteras reasignadas vs. no reasignadas.",
   "costo_seleccion": "Supuesto de RRHH (S/).", "costo_capacitacion": "Supuesto de RRHH (S/).",
   "meses_rampa": "Meses hasta que el nuevo produce como el grupo comparable; la brecha usa org.grupo_comparable (<1 año).",
   "anios_saldo_por_sol": "Saldo-año que genera cada sol colocado: amortización promedio de 20 meses → 20/12/2.",
   "fondo_pct_bolsa": "Parte de la bolsa BONO del mes siguiente que se aparta para retención (el resto sigue pagando metas).",
   "tope_por_analista": "Máximo sugerido por analista y mes (S/).",
   "umbral_perdida_esperada": "Solo se sugiere monto si probabilidad × costo supera este valor (S/); en la demo deja ~el 25% de mayor pérdida estimada.",
   "costo_analista_mensual": "Supuesto de RRHH: sueldo, cargas sociales, movilidad y equipo de un analista por mes (S/). Se resta en el aporte neto a la Caja."}');

-- ---------------------------------------------------------------------
-- 13. Colaboración: buzón de dudas de Mi Ruta (funciones en postgres/col/)
--     La base normativa (col.documento) se carga con las funciones: postgres/col/datos_referencia.sql
-- ---------------------------------------------------------------------
-- Base normativa y guías que consulta la IA. tsv se arma sin tildes para que "credito" encuentre "crédito".
CREATE OR REPLACE FUNCTION col.normalizar(p text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $function$
    SELECT translate(lower(coalesce(p, '')), 'áéíóúüñàèìòù', 'aeiouunaeiou');
$function$;

CREATE TABLE col.documento (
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
CREATE INDEX documento_tsv_idx ON col.documento USING gin (tsv);

CREATE TABLE col.duda (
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
CREATE INDEX duda_analista_idx ON col.duda (analista_id, creado_en DESC);

-- Hilo de la duda. autor_id NULL = respuesta de la IA.
CREATE TABLE col.mensaje (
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
CREATE INDEX mensaje_duda_idx ON col.mensaje (duda_id, mensaje_id);

-- Colegas a los que la IA recomienda consultar: activos y con éxito en clientes parecidos.
CREATE TABLE col.invitacion (
    duda_id      UUID NOT NULL REFERENCES col.duda ON DELETE CASCADE,
    analista_id  UUID NOT NULL REFERENCES org.analista,
    motivo       JSONB NOT NULL,             -- {casos, exitos, tasa_exito, criterio, misma_agencia}
    creado_en    TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (duda_id, analista_id)
);
CREATE INDEX invitacion_analista_idx ON col.invitacion (analista_id);
