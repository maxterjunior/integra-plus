# INTEGRA 360 API

API de la demo INTEGRA 360 (Cajathon, Caja Trujillo) con **Bun + Elysia** sobre la base PostgreSQL `integra`.
Sigue la plantilla CorAll: la lógica de negocio vive en **funciones PostgreSQL** (`postgres/`) y cada endpoint
solo autoriza por rol, arma el `req` y llama `proc('esquema.funcion', req)` (`src/db.ts`, sobre `execProcedure`).
En TypeScript solo quedan las llamadas al LLM (`src/servicios/llm.ts`) y el reparto en días de la ruta de clientes
(`src/servicios/ruta.ts`). En producción (`STATIC_DIR` definido) el mismo proceso sirve también la web compilada
fuera de `/api` (ver el `Dockerfile` de la raíz).

## Arranque

```bash
cd api
bun install
cp .env.example .env        # completa JWT_SECRET (32+ caracteres)
bun run db:funciones        # instala/actualiza las funciones SQL de postgres/ (reejecutable)
bun run dev                 # http://localhost:3000/api  ·  documentación: http://localhost:3000/api/docs
bun test                    # reglas, coyuntura, perfilado, retención y ruta (corren contra las funciones de la base)
bun run typecheck
```

La base debe estar levantada (`podman start integra-pg`). En este equipo Podman expone el puerto solo en IPv6,
por eso `DATABASE_URL` usa `[::1]`.

## Sesión

`POST /api/auth/login` con `{ email, password }` devuelve un JWT (8 h). La contraseña se guarda como bcrypt en
`org.usuario.clave_hash` y la verifica la API con `Bun.password.verify`. Todos los usuarios demo empiezan con
`integra-demo` (lo siembra `etl/generar_sintetico.py`). En producción se reemplaza por el SSO de la Caja.
El token solo lleva el id; roles y agencias se leen de `org.usuario_rol` en cada pedido.

| Usuario | Correo | Rol |
|---|---|---|
| Rosa Elena Vásquez | rosa.vasquez41@demo.integra.test | Analista, Virú |
| Raúl Mendoza | raul.mendoza42@demo.integra.test | Analista, Virú |
| Diego Cruz | diego.cruz11@demo.integra.test | Analista, Trujillo Centro |
| Martín Salazar | martin.salazar8@demo.integra.test | Jefatura, Virú |
| Carlos Gutiérrez | carlos.gutierrez9@demo.integra.test | Jefatura, Virú |
| Ana Lucía Bazán | ana.bazan0@demo.integra.test | Gerencia y Comité |
| Patricia Linares | patricia.linares1@demo.integra.test | RRHH y Comité |
| Elena Rojas | elena.rojas4@demo.integra.test | Auditoría |

**Visibilidad:** el analista ve solo lo suyo; la jefatura, su agencia; Gerencia, RRHH, Comité, Auditoría y Admin, todo.
El analista no ve su propio riesgo de fuga.

## Fecha de la demo

Los datos están cortados al 19-dic-2026, así que la API trabaja con `FECHA_DEMO` como "hoy": los plazos
(RN-06 compromiso hasta el día 10 o al cumplir la Segura, 48 h para confirmar), el saldo de puntos y las fechas que escribe usan ese reloj.

## Rutas

Todas cuelgan de `/api` (por ejemplo `GET /api/mi-meta`).

| Módulo | Rutas |
|---|---|
| Sistema | `GET /salud` (estado del servicio y de la base; lo usa el healthcheck de la imagen) |
| Sesión | `POST /auth/login` · `GET /auth/me` |
| Catálogos | `GET /contexto` · `/agencias` · `/indicadores` · `/reglas` · `/niveles` |
| Analistas | `GET /analistas` · `/analistas/:id/resumen` · `/analistas/:id/kpis` |
| Mi Meta | `GET /mi-meta` · `POST /mi-meta/compromiso` · `POST /mi-meta/simular` · `GET /mi-meta/historial` |
| Mi Ruta | `GET /ruta` (clientes sugeridos y plan por reglas) · `POST /ruta/ia` (inicia el plan con IA en segundo plano); `?analista=` / `analista` opcional para quien supervisa |
| Ciclos | `GET /ciclos` · `GET /ciclos/:id` · `POST /ofertas/:id/revision` · `POST /ciclos/:id/enviar` · `POST /ciclos/:id/decision` · `POST /ciclos/:id/publicar` · `GET /ciclos/:id/liquidacion` |
| Compromisos | `GET /compromisos` · `POST /compromisos/:id/decision` |
| Misiones | `GET /misiones` · `GET /misiones/:id` · `POST /misiones/:id/evidencias` · `POST /misiones/:id/validacion` |
| Puntos | `GET /puntos` · `GET /recompensas` · `GET /premios/resumen` · `GET /canjes` · `POST /canjes` · `GET /cursos` · `POST /cursos/:id/completar` |
| Buzón de dudas | `GET /dudas` · `POST /dudas` (la IA responde en segundo plano) · `GET /dudas/:id` · `POST /dudas/:id/reintentar` · `POST /dudas/:id/mensajes` · `POST /dudas/mensajes/:id/util` · `POST /dudas/:id/cerrar` (analistas) |
| Coyuntura | `GET /coyuntura/eventos` · `GET /coyuntura/eventos/:id` · `POST /coyuntura/eventos/:id/decision` |
| Informes | `GET /informes` · `GET /informes/:id` · `GET /informes/ia` · `POST /informes` (crea + IA) · `POST /informes/:id/generar` (IA) · `POST /informes/:id/versiones` · `POST /informes/:id/aprobar` · `POST /informes/:id/publicar` |
| Gerencia | `GET /gerencia/tablero` (`?agencia=` opcional; Gerencia, Admin) |
| Perfilado | `GET /perfil/analistas` (`?periodo=`, `?agencia=`, `?analista_id=` opcionales) · `GET /perfil/parametros` · `PUT /perfil/parametros/:codigo` (Gerencia, RRHH, Comité, Admin) |
| Retención | `GET /retencion` (`?agencia=` opcional): riesgo de fuga (LightGBM) × costo de perder al analista, causas (SHAP), acciones y monto sugerido del fondo |

Perfilado y Retención los leen Jefatura (solo su agencia), Gerencia, RRHH, Comité, Auditoría y Admin.
`PUT /perfil/parametros/:codigo` publica una versión nueva de `PERFIL_CATEGORIAS`, `PERFIL_PONDERACION` o
`PROVISION_SBS` (o la restablece con `restablecer: true`) y se aplica al instante.

## Reglas que aplica la API

| Regla | Dónde |
|---|---|
| RN-01 meta ≥ línea base; probabilidad dentro de la banda del nivel (avisa si sale) | `meta.save_revision_oferta` + CHECK en la base |
| RN-02 a RN-05, RN-07, RN-11 liquidación | `meta.liquidar` (misma función para el simulador) |
| RN-06 compromiso hasta el día 10 o, después, al cumplir la Segura; 48 h para confirmar | `meta.save_compromiso`, `meta.decidir_compromiso` |
| RN-09 ajuste de jefatura ≤ ±10% y con motivo | `meta.save_revision_oferta` |
| RN-10 bonos ≤ presupuesto; se reserva al aprobar | `meta.enviar_ciclo`, `meta.decidir_ciclo` + CHECK en la base |
| Informes: cada cifra `[Tn]` debe coincidir con la tabla y sin lenguaje punitivo | `inf.verificar_informe` |

Los parámetros (bonos, puntos, umbrales) se leen de `inc.regla_version`; no están fijos en el código.
Toda decisión queda en `meta.aprobacion` y `aud.bitacora`, que no se pueden editar.

## Informes con IA

`POST /informes/:id/generar` (jefatura) pide el borrador a un LLM con API compatible con OpenAI
(`LLM_API_URL`, `LLM_MODEL`, `LLM_API_KEY` en `.env`; cualquier API compatible con OpenAI).
El modelo solo redacta: recibe la tabla del mes con cada cifra ya formateada y debe citar su fila `[Tn]`.
El verificador (`inf.verificar_informe`, en la base) compara cada cifra con la tabla y busca lenguaje punitivo; si algo falla,
se reintenta una vez diciéndole al modelo qué corregir. La versión se guarda con `origen = LLM`, el modelo y el prompt,
y la jefatura solo puede aprobarla si todas las cifras coinciden. `POST /informes` crea el informe de un mes cerrado
armando la tabla desde `kpi.indicador_valor` (`inf.crear_informe`) y genera el borrador.

`LLM_MAX_TOKENS` (piso de 12000) y `LLM_TIMEOUT_S` (90 s) dan margen a los modelos que razonan antes de responder.
Los fallos de la IA quedan en el log del servidor.

## Mi Ruta con IA

`meta.get_ruta_clientes` (en la base) elige los clientes, la acción, el canal y la prioridad con reglas sobre la
cartera. `src/servicios/ruta.ts` reparte la lista en los próximos días hábiles: el plan **por reglas** está
siempre disponible y no usa la red; `POST /ruta/ia` pide al LLM el orden del recorrido y un consejo por cliente.
El LLM solo ve códigos seudónimos, no puede agregar clientes, cambiar el canal ni escribir cifras; si su respuesta
no pasa la verificación tras un reintento, queda el plan por reglas. El plan con IA se guarda por analista y día
en `meta.ruta_plan_ia` (funciones `meta.get_ruta_plan_ia` / `meta.save_ruta_plan_ia`), así sobrevive a los reinicios
y despliegues de la API. Si la tabla no existe (base anterior: aplica `postgres/migracion_ruta_ia.sql`) queda solo
en memoria y se pierde al reiniciar.

Armar con IA puede tardar más de lo que aguanta una petición (Bun/Elysia cortan a los 30 s sin respuesta y
Cloudflare a los 100 s), así que `POST /ruta/ia` solo inicia el trabajo en segundo plano y responde al instante con
`ia.estado = "ARMANDO"`. La web consulta `GET /ruta` cada 3 s hasta que `ia.estado` pasa a `LISTO` (con `aviso` si
quedó el plan por reglas) o `ERROR`. Si la API se reinicia justo mientras arma (p. ej. un despliegue), ese trabajo
se pierde y hay que volver a pedirlo; los planes ya guardados se conservan.

## Buzón de dudas (RAG)

Un analista pregunta sobre normativa o sobre cómo abordar a un cliente de su cartera. La base recupera los
fragmentos más parecidos de `col.documento` (búsqueda de texto completo en español con peso por rareza del término)
y, si eligió un cliente, los colegas **activos** con más éxito en clientes **parecidos** (mismo sector, tipo de
crédito y monto; éxito = poner al día o cobrar puntual). `src/servicios/dudas.ts` le pasa todo al LLM, que solo
redacta: cada afirmación normativa cita su fragmento `[Dn]`, las citas inexistentes se quitan y las demás se
renumeran. Sin LLM (o si falla) responde por reglas con los mismos fragmentos. Como en la ruta con IA,
`POST /dudas` responde al instante con `ia_estado = "PENDIENTE"` y la web consulta `GET /dudas/:id`.

Los colegas invitados ven el perfil del cliente, no su código. Si quien preguntó marca "me ayudó", el colega gana
puntos `COLABORACION` (regla `DESARROLLO`: 40 por respuesta, tope 8 al mes y 2 del mismo colega). Los cursos dan
puntos `APRENDIZAJE` (20 minicurso, 60 curso, tope 6 al mes). El simulador de Mi Meta proyecta ambos (solo puntos,
no monto). Necesita `postgres/migracion_colaboracion.sql`; sin ella esas rutas responden 503 `MIGRACION_PENDIENTE`.

## Errores

Respuesta uniforme `{ error, mensaje, detalle? }`. Los errores de negocio los lanza la base con `aud.fallar` (ver `postgres/README.md`). `error` es un código estable para el frontend:
`NO_AUTENTICADO` 401 · `PROHIBIDO` 403 · `NO_ENCONTRADO` 404 · `RN-06`, `RN-09`, `RN-01`, `MOTIVO_REQUERIDO` 422 ·
`OFERTAS_PENDIENTES`, `PRESUPUESTO_INSUFICIENTE`, `VERIFICACION_FALLIDA`, `EVIDENCIA_DUPLICADA` 409 · `VALIDACION` 400.

## Restaurar los datos de la demo

Los endpoints de escritura modifican la base. Para volver al estado inicial:

```bash
python etl/generar_sintetico.py   # ~1 min, semilla fija
```
