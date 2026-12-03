# `postgres/` — Base de datos de INTEGRA+

PostgreSQL 18, organizada **por esquema** siguiendo la plantilla
[CorAll code-app-base](https://github.com/CorAll-Software/code-app-base): la lógica de negocio vive en
**funciones PostgreSQL** y el backend (`api/`) es una capa delgada que las llama con `execProcedure`.

## Estructura

```
postgres/
├─ tables.sql                 ← DDL de toda la base (10 esquemas, restricciones, triggers append-only)
├─ FUENTES_DE_DATOS.md        ← qué datos son reales (SBS) y cuáles sintéticos
│
├─ aud/                       ← fallar() (errores de negocio) y registrar_bitacora()
├─ org/                       ← alcance por rol, sesión, agencias y analistas
├─ kpi/                       ← periodos, indicadores y series por analista
├─ inc/                       ← reglas versionadas, niveles, puntos, recompensas y canje
├─ meta/
│  ├─ reglas/                 ← liquidar (RN-02…RN-11), bonos y normal estándar
│  ├─ mi_meta/                ← metas del analista, compromiso, simulador "Tu yo del futuro", historial
│  ├─ ciclos/                 ← revisión de ofertas (RN-01, RN-09), envío, aprobación (RN-10), publicación, liquidación
│  ├─ compromisos/            ← confirmación de la Ambiciosa (48 h)
│  └─ aprobaciones/           ← registro inmutable de decisiones
├─ mis/                       ← misiones: evidencias y validación
├─ coy/                       ← Modo Coyuntura: validar, activar (ajusta metas), descartar
└─ inf/                       ← informes: verificador de cifras, versiones (humana o LLM), aprobación
```

## Instalación

```bash
podman exec -i integra-pg psql -U integra -d integra < postgres/tables.sql   # una vez, base vacía
python etl/parse_sbs.py && python etl/generar_sintetico.py                     # datos
cd api && bun run db:funciones                                                 # funciones (reejecutable)
```

`db:funciones` aplica todos los `.sql` de las subcarpetas en una sola transacción (`CREATE OR REPLACE`),
con `check_function_bodies` apagado para que el orden de los archivos no importe.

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
| `NO_ENCONTRADO` | 404 | el registro no existe |
| `PROHIBIDO` | 403 | fuera del alcance del usuario |
| `RN-01`, `RN-06`, `RN-09`, `MOTIVO_REQUERIDO` | 422 | regla de negocio incumplida |
| `OFERTAS_PENDIENTES`, `PRESUPUESTO_INSUFICIENTE`, `VERIFICACION_FALLIDA`, `EVIDENCIA_DUPLICADA` | 409 | conflicto de estado |

`meta.decidir_compromiso` devuelve `{ error }` dentro del JSON cuando el compromiso venció: así el cambio a
`VENCIDO` queda grabado (un `RAISE` lo revertiría). La API lo convierte en 409.

## Diferencias con la plantilla

La plantilla también fija convenciones de tabla (columnas `status`/`user_cr`/`token_cr`/`date_cr`…,
fechas epoch `BIGINT`, auditoría por trigger genérico en `auditoria.log`). El esquema de INTEGRA+
(`tables.sql`) es anterior y conserva su modelo: `aud.bitacora` y `meta.aprobacion` como bitácoras
append-only y fechas `date`/`timestamptz`. Adoptar esas convenciones implica remodelar las tablas y el
generador sintético.
