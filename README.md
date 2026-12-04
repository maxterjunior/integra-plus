# INTEGRA 360

Demo para el **Cajathon de Caja Trujillo**: una plataforma de metas e incentivos para los analistas de crédito.
Cada mes el analista tiene dos metas, la Segura (obligatoria) y la Retadora (si se compromete), y sigue su avance. Además
cumple misiones, junta puntos y los canjea por premios. La jefatura revisa y aprueba el ciclo y publica los
informes del equipo, que redacta una IA y revisa un verificador de cifras. Gerencia y RRHH ven el avance de todas
las agencias, el perfil de cada analista y su **riesgo de fuga**.

Los datos son **sintéticos, calibrados con el boletín estadístico real de la SBS**. Los datos por analista,
cliente y crédito no son públicos. Más detalle en [`postgres/FUENTES_DE_DATOS.md`](postgres/FUENTES_DE_DATOS.md).

## Qué incluye

| Módulo | Para quién | Qué hace |
|---|---|---|
| **Mi Meta** | Analista | Meta Segura y Retadora con su probabilidad, compromiso con la Retadora y el simulador "Tu yo del futuro" (colocación, colaboración y aprendizaje) |
| **Mi Ruta** | Analista | Camino del mes hacia la meta Segura o la Retadora, clientes sugeridos con un plan de visitas y llamadas (por reglas o redactado por IA) y buzón de dudas: la IA responde con la normativa (RAG) y recomienda colegas con éxito en clientes parecidos, que ganan puntos si ayudan |
| **Misiones y Premios** | Analista | Evidencias, validación, saldo de puntos y canje del catálogo sin restricciones de nivel, con datos de entrega y código de seguimiento |
| **Ciclos y compromisos** | Jefatura | Revisión de ofertas (ajuste ≤ ±10 %), envío, aprobación contra presupuesto, publicación y liquidación |
| **Modo Coyuntura** | Jefatura | Eventos (Niño Costero, COVID, Yaku…) que ajustan las metas con factores medidos en la SBS |
| **Informes con IA** | Jefatura | El LLM redacta el borrador y la base comprueba que cada cifra `[Tn]` coincida con la tabla del mes y que no haya lenguaje punitivo |
| **Tablero gerencial** | Gerencia | Avance de todas las agencias |
| **Perfilado** | Jefatura, Gerencia, RRHH, Comité | Cartera, calidad, productividad, índice de desempeño y riesgo de fuga, con reglas que se pueden editar en vivo |
| **Retención** | Jefatura, Gerencia, RRHH, Comité | Aporte de cada analista a la Caja (12 meses), riesgo de fuga (LightGBM + SHAP) × costo de perderlo, acciones por señal, fondo sugerido y sus fórmulas |

Las reglas de negocio (RN-01 a RN-11) y sus parámetros viven en la base (`inc.regla_version`) y no están
fijos en el código. Toda decisión queda en `meta.aprobacion` y `aud.bitacora`, que son de solo inserción.

## Arquitectura

```
web/  (React 19 + Vite + Tailwind v4)  ──/api──▶  api/  (Bun + Elysia, JWT)  ──proc()──▶  postgres/  (PostgreSQL 18)
                                                     │                                       ▲
                                                     └── LLM compatible con OpenAI           │
                                                                                             │
etl/  (Python: SBS → ref.*, datos sintéticos, modelo de fuga) ───────────────────────────────┘
```

- **La lógica de negocio está en funciones PostgreSQL** (`esquema.funcion(req json) RETURNS json`), según la
  plantilla CorAll. La API es una capa delgada: valida el rol, arma el `req` y llama `proc(...)`. En TypeScript
  solo quedan las llamadas al LLM.
- En producción se usa **una sola imagen**: la API sirve la web compilada y responde bajo `/api`.

| Carpeta | Contenido | Documentación |
|---|---|---|
| [`api/`](api/) | API REST, sesión, rutas por módulo y cliente LLM | [`api/README.md`](api/README.md) |
| [`web/`](web/) | App del analista (PWA) y vistas de jefatura, gerencia y perfilado | [`web/README.md`](web/README.md) |
| [`postgres/`](postgres/) | DDL (`tables.sql`), funciones por esquema (`aud`, `org`, `kpi`, `inc`, `meta`, `mis`, `coy`, `inf`, `ret`) | [`postgres/README.md`](postgres/README.md) |
| [`etl/`](etl/) | Descarga y carga de la SBS, generador sintético, histórico y entrenamiento del modelo de fuga | [`postgres/FUENTES_DE_DATOS.md`](postgres/FUENTES_DE_DATOS.md) |
| [`diseno/`](diseno/) | Pantallas de Stitch exportadas e imágenes | — |

## Puesta en marcha local

Requisitos: [Bun](https://bun.sh) 1.4+, Python 3 y Podman o Docker.

```bash
# 1. Base de datos
podman run -d --name integra-pg -e POSTGRES_USER=integra -e POSTGRES_PASSWORD=integra \
  -e POSTGRES_DB=integra -p 5434:5432 -v integra-pgdata:/var/lib/postgresql docker.io/library/postgres:18
podman exec -i integra-pg psql -U integra -d integra < postgres/tables.sql

# 2. Datos (semilla fija)
pip install xlrd pandas numpy psycopg2-binary requests lightgbm shap scikit-learn
python etl/descargar_sbs.py            # boletín SBS → data/raw/sbs/
python etl/parse_sbs.py                # → esquema ref.*
python etl/generar_sintetico.py        # → resto de esquemas (~1 min)
python etl/generar_historico_fuga.py   # → ret.hist_* (población para entrenar)
python etl/entrenar_fuga.py            # → ret.riesgo_fuga y etl/modelos/

# 3. API
cd api
bun install
cp .env.example .env                   # completa JWT_SECRET y, para la IA, LLM_API_KEY
bun run db:funciones                   # instala las funciones SQL (se puede volver a ejecutar)
bun run dev                            # http://localhost:3000/api · docs en /api/docs

# 4. Web (en otra terminal)
cd web
bun install
bun run dev                            # http://localhost:5173 (redirige /api → :3000)
```

Si la base se creó con una versión anterior de `tables.sql`, aplica `postgres/migracion_perfilado.sql`,
vuelve a generar los datos y reinstala las funciones.
Para guardar en la base la ruta armada con IA, aplica también `postgres/migracion_ruta_ia.sql` (no hace falta
recargar datos). Para el buzón de dudas, los cursos y el aporte a la Caja, aplica `postgres/migracion_colaboracion.sql`
y vuelve a correr `bun run db:funciones` (tampoco recarga datos).
Para el rediseño de Premios (catálogo sin niveles, datos de entrega y código de seguimiento del canje), aplica
`postgres/migracion_premios.sql` y reinstala las funciones.
Para la Academia Caja360 de Aprende (microcursos con reto y niveles), aplica `postgres/migracion_aprende.sql` y
reinstala las funciones (cargan los microcursos).

### Usuarios de demostración

La contraseña de todos es `integra-demo`. La lista completa está en [`api/README.md`](api/README.md#sesión).

| Usuario | Rol | Entra a |
|---|---|---|
| `rosa.vasquez41@demo.integra.test` | Analista, Virú | Inicio, Metas, Ruta, Premios |
| `martin.salazar8@demo.integra.test` | Jefatura, Virú | Metas del equipo e informes |
| `ana.bazan0@demo.integra.test` | Gerencia y Comité | Tablero gerencial y perfilado |
| `patricia.linares1@demo.integra.test` | RRHH y Comité | Perfilado y retención |

### Fecha de la demo

Los datos llegan hasta el **19-dic-2026**, y la API toma `FECHA_DEMO` como "hoy" para los plazos, los saldos
y los cierres de mes. Los endpoints de escritura modifican la base. Para volver al estado inicial, ejecuta
`python etl/generar_sintetico.py`.

## Pruebas

```bash
cd api && bun test && bun run typecheck   # reglas de negocio contra las funciones de la base
cd web && bun run typecheck
```

## Despliegue

El `Dockerfile` de la raíz compila la web y la API en **una sola imagen** pensada para Dokploy. Al arrancar
instala o actualiza las funciones SQL y luego levanta el servidor en el puerto `3000`, con healthcheck en
`/api/salud`. Las variables de entorno son las de [`api/.env.example`](api/.env.example): `DATABASE_URL`,
`JWT_SECRET`, `FECHA_DEMO`, `CORS_ORIGIN` y `LLM_*`.

```bash
docker build -t integra-360 .
docker run -p 3000:3000 --env-file api/.env integra-360
```

Dentro del contenedor, `[::1]` no apunta a tu equipo. Ajusta `DATABASE_URL` para que llegue a la base, por
ejemplo con `host.docker.internal`.

## Convenciones

- Commits con [Conventional Commits](https://www.conventionalcommits.org/es/v1.0.0/) y emoji, en español:
  `feat(retencion): ✨ fondo de retención institucional`.
- Los errores de negocio los lanza la base con `aud.fallar(codigo, status, mensaje)`. La API responde
  `{ error, mensaje }` con códigos estables (`RN-06`, `PRESUPUESTO_INSUFICIENTE`…).
- Los secretos solo van en `.env`, que no se versiona.
