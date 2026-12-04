# `postgres/` — Base de datos de INTEGRA 360

PostgreSQL 18, organizada **por esquema** siguiendo la plantilla
[CorAll code-app-base](https://github.com/CorAll-Software/code-app-base): la lógica de negocio vive en
**funciones PostgreSQL** y el backend (`api/`) es una capa delgada que las llama con `execProcedure`.

## Estructura

```
postgres/
├─ tables.sql                 ← DDL de toda la base (11 esquemas, restricciones, triggers append-only)
├─ migracion_perfilado.sql    ← lleva una base anterior al perfilado (luego recargar datos)
├─ migracion_ruta_ia.sql      ← agrega meta.ruta_plan_ia (no hace falta recargar datos)
├─ migracion_colaboracion.sql ← buzón de dudas, cursos, puntos de desarrollo y costo del analista (no recarga datos)
├─ FUENTES_DE_DATOS.md        ← qué datos son reales (SBS) y cuáles sintéticos
│
├─ aud/                       ← fallar() (errores de negocio) y registrar_bitacora()
├─ org/                       ← alcance por rol (alcance.sql) y, por carpeta, agencias, analistas y usuarios (login y sesión)
├─ kpi/                       ← periodos, indicadores y series por analista; perfilado y ponderación con reglas editables
├─ inc/                       ← reglas versionadas, niveles, puntos, recompensas, canje y puntos de desarrollo (regla DESARROLLO)
├─ meta/
│  ├─ reglas/                 ← liquidar (RN-02…RN-11), bonos, normal estándar y mantenedor de puntos de las metas
│  ├─ mi_meta/                ← metas del analista, compromiso, simulador "Tu yo del futuro", historial
│  ├─ ciclos/                 ← revisión de ofertas (RN-01, RN-09), envío, aprobación (RN-10), publicación, liquidación
│  ├─ compromisos/            ← confirmación de la Ambiciosa (48 h)
│  ├─ aprobaciones/           ← registro inmutable de decisiones
│  ├─ gerencia/               ← tablero gerencial con el avance de todas las agencias
│  └─ ruta/                   ← clientes sugeridos de Mi Ruta y plan con IA guardado por analista y día
├─ mis/                       ← misiones (evidencias y validación) y cursos que dan puntos de aprendizaje
├─ col/                       ← buzón de dudas: búsqueda en la base normativa (RAG), colegas expertos, hilo y "me ayudó";
│                               datos_referencia.sql carga cursos y base normativa (upsert por código)
├─ coy/                       ← Modo Coyuntura: validar, activar (ajusta metas), descartar
├─ inf/                       ← informes: verificador de cifras, versiones (humana o LLM), aprobación
└─ ret/                       ← retención: variables del modelo de fuga, costo de perder al analista, aporte a la Caja, priorización y fondo
```

### Esquemas

| Esquema | Contenido |
|---|---|
| `org` | agencias, zonas, usuarios y roles, analistas (trayectoria, ausencias), competencia por zona y grupos comparables |
| `core` | cartera sintética: clientes, créditos, cuotas, pagos, saldos, expedientes, visitas, encuestas |
| `kpi` | periodos, definición de indicadores y valores mensuales por analista |
| `inc` | reglas versionadas (`regla_version`), presupuesto, libro de puntos, niveles, recompensas, canjes y reconocimientos |
| `meta` | ciclos, ofertas y sus factores, compromisos, aprobaciones, avance diario, liquidaciones, simulaciones y plan de ruta con IA |
| `mis` | tipos de misión, asignaciones, evidencias y validaciones |
| `coy` | señales externas, eventos análogos, factores de shock SBS, eventos y clientes priorizados |
| `inf` | informes, versiones y cifras de la tabla `[Tn]` |
| `aud` | bitácora, lotes de carga y rechazos |
| `ref` | boletín estadístico SBS (solo lectura, lo carga `etl/parse_sbs.py`) |
| `ret` | población histórica sintética, versiones del modelo, riesgo de fuga y parámetros de retención |
| `col` | buzón de dudas (dudas, mensajes, colegas invitados) y base normativa con búsqueda de texto completo |

`aud.bitacora`, `meta.aprobacion` y `core.pago` son append-only: un trigger (`aud.bloquear_cambios`) rechaza
cualquier `UPDATE` o `DELETE`.

## Instalación

```bash
podman exec -i integra-pg psql -U integra -d integra < postgres/tables.sql   # una vez, base vacía
python etl/parse_sbs.py && python etl/generar_sintetico.py                     # datos
python etl/generar_historico_fuga.py && python etl/entrenar_fuga.py           # riesgo de fuga (esquema ret)
cd api && bun run db:funciones                                                 # funciones (reejecutable)
```

`db:funciones` aplica todos los `.sql` de las subcarpetas en una sola transacción (`CREATE OR REPLACE`),
con `check_function_bodies` apagado para que el orden de los archivos no importe. No toca tablas ni datos.
La imagen de producción lo ejecuta en cada arranque.

### Migraciones

Los `.sql` de la raíz de `postgres/` (`tables.sql` y `migracion_*.sql`) no los aplica `db:funciones`: cambian
tablas y se corren a mano, una vez. Ambas migraciones se pueden volver a ejecutar sin problema.

```bash
psql "$DATABASE_URL" -f postgres/migracion_perfilado.sql   # luego: python etl/generar_sintetico.py y bun run db:funciones
psql "$DATABASE_URL" -f postgres/migracion_ruta_ia.sql     # no necesita recargar datos
psql "$DATABASE_URL" -f postgres/migracion_colaboracion.sql # no necesita recargar datos; luego bun run db:funciones
```

Mientras no se aplique `migracion_ruta_ia.sql`, la API sigue funcionando y guarda el plan de Mi Ruta con IA solo
en memoria.

## Funciones (patrón de la plantilla)

- Firma única: `esquema.funcion(req json) RETURNS json`, `LANGUAGE plpgsql`.
- Nombres: `get_<entidades>`, `get_<entidad>_by_id`, `save_<entidad>` y verbos de flujo
  (`enviar_ciclo`, `decidir_compromiso`, `validar_mision`, `aprobar_informe`…).
- Las auxiliares internas (`org.exigir_acceso_analista`, `inc.saldo_puntos`, `meta.ofertas_de`…) reciben
  parámetros tipados en vez de `req`; no las llama el backend.
- Toda función recibe en `req` el contexto que arma el backend:
  `usuario_id`, `hoy` (reloj de la demo, `FECHA_DEMO`), `ahora` e `ip`.
- **Autorización**: el backend exige el rol (`exigirRol`); el **alcance** (qué analista o agencia puede ver
  o tocar) lo aplica cada función con `org.exigir_acceso_analista` / `org.exigir_jefatura`.
- Las funciones que escriben dejan rastro en `aud.bitacora` y, si es una decisión, en `meta.aprobacion`.
  Ambas tablas son append-only por trigger.

### Errores de negocio

Se cortan con `aud.fallar(codigo, status, mensaje)`, que hace `RAISE EXCEPTION` con el mensaje en español
y `HINT = 'CODIGO|status'`. `execProcedure` lo traduce a `{ error, codigo, status }` y la API responde
`{ error: codigo, mensaje }` con ese status, por ejemplo:

| Código | Status | Cuándo |
|---|---|---|
| `VALIDACION` | 400 | dato de entrada inválido |
| `PROHIBIDO` | 403 | fuera del alcance del usuario |
| `NO_ENCONTRADO`, `SIN_DATOS` | 404 | el registro no existe o el periodo no tiene datos |
| `RN-01`, `RN-06`, `RN-09`, `MOTIVO_REQUERIDO`, `MONTO_REQUERIDO`, `ORDEN_METAS` | 422 | regla de negocio incumplida |
| `PUNTOS_INSUFICIENTES`, `DATOS_INVALIDOS` | 422 | el canje no procede (puntos o datos de entrega) |
| `NIVEL_INSUFICIENTE`, `RESPUESTA_INCORRECTA` | 422 | el curso aún no se desbloquea o el reto no se respondió bien |
| `PARAMETROS_INVALIDOS` | 422 | parámetros del perfilado fuera de rango |
| `OFERTAS_PENDIENTES`, `PRESUPUESTO_INSUFICIENTE`, `VERIFICACION_FALLIDA`, `EVIDENCIA_DUPLICADA` | 409 | conflicto de estado |
| `ESTADO_INVALIDO`, `YA_DECIDIDO`, `YA_COMPROMETIDO`, `YA_EXISTE`, `CICLO_NO_EDITABLE`, `MISION_CERRADA`, `SIN_STOCK`… | 409 | la acción no corresponde al estado actual |

`meta.decidir_compromiso` devuelve `{ error }` dentro del JSON cuando el compromiso venció: así el cambio a
`VENCIDO` queda grabado (un `RAISE` lo revertiría). La API lo convierte en 409.

## Diferencias con la plantilla

La plantilla también fija convenciones de tabla (columnas `status`/`user_cr`/`token_cr`/`date_cr`…,
fechas epoch `BIGINT`, auditoría por trigger genérico en `auditoria.log`). El esquema de INTEGRA 360
(`tables.sql`) es anterior y conserva su modelo: `aud.bitacora` y `meta.aprobacion` como bitácoras
append-only y fechas `date`/`timestamptz`. Adoptar esas convenciones implica remodelar las tablas y el
generador sintético.
