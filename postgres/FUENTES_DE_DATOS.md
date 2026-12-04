# INTEGRA 360 · Datos: qué es real y qué es sintético

Los datos por **analista, cliente y crédito** de Caja Trujillo no son públicos (secreto bancario, Ley 29733).
La demo usa **datos sintéticos calibrados con el boletín estadístico real de la SBS** (Cajas Municipales).

## Reproducir

```bash
podman run -d --name integra-pg -e POSTGRES_USER=integra -e POSTGRES_PASSWORD=integra \
  -e POSTGRES_DB=integra -p 5434:5432 -v integra-pgdata:/var/lib/postgresql docker.io/library/postgres:18
podman exec -i integra-pg psql -U integra -d integra < postgres/tables.sql
pip install xlrd pandas numpy psycopg2-binary requests
python etl/descargar_sbs.py      # ~330 .xls de intranet2.sbs.gob.pe -> data/raw/sbs/AAAAMM/
python etl/parse_sbs.py          # -> esquema ref.*
python etl/generar_sintetico.py  # -> todos los demás esquemas (semilla fija 2026, ~1 min)
python etl/generar_historico_fuga.py  # -> ret.hist_* (población para entrenar el riesgo de fuga, ~30 s)
python etl/entrenar_fuga.py          # -> ret.modelo_version + ret.riesgo_fuga (LightGBM + SHAP, ~10 s)
(cd api && bun run db:funciones)  # funciones de negocio (postgres/<esquema>/**)
```

Conexión: `host=localhost port=5434 dbname=integra user=integra password=integra` (o variable `INTEGRA_DSN`).

## Datos reales (esquema `ref`, SBS, dic-2024 a oct-2026 + 2016-17, 2019-21 y 2023)

| Tabla | Cuadro SBS | Uso en la simulación |
|---|---|---|
| `ref.sbs_situacion` | C-1207 créditos por situación | Serie de mora mensual de Caja Trujillo (8,8% → 5,3%): objetivo de calibración del riesgo |
| `ref.sbs_nuevos_creditos` | C-1256 nuevos créditos por sector | Estacionalidad y tendencia de la colocación; % agro mensual |
| `ref.sbs_oficina` | C-1234 créditos por oficina | Oficinas reales (Trujillo, El Porvenir, La Esperanza, Virú, Huamachuco) |
| `ref.sbs_tipo_credito` + `ref.sbs_deudores` | C-1228 / C-1231 | Ticket promedio por tipo (micro S/ 3.0 mil, pequeña S/ 34.5 mil, consumo S/ 6.2 mil) |
| `ref.sbs_departamento` | C-1223 | % de cartera en La Libertad, para los shocks |
| `ref.sbs_personal` | C-1202 | Dimensionamiento (2.500 empleados) |

**Factores de shock** (`coy.factor_shock`), calculados con la cartera de Caja Trujillo en La Libertad:
Niño Costero 2017 → colocación −5%, mora +1,3 pp · COVID-19 2020 → colocación −47%, mora +0,2 pp
(las reprogramaciones ocultaron la mora) · Ciclón Yaku 2023 → sin efecto visible.

## Datos sintéticos (semilla 2026)

- 5 agencias reales, 50 analistas, 6 jefaturas y 5 personas de staff, ~10 mil clientes, ~24 mil créditos
  (jul-2022 → 19-dic-2026), ~330 mil cuotas, ~220 mil pagos, ~866 mil filas en total.
- La mora simulada se calibra en 3 pasadas contra la serie SBS (promedio 2024-2026: 6,7% simulada vs 7,25% real).
- Piloto Mi Meta / misiones / puntos desde jun-2026; "hoy" = 19-dic-2026; ciclo ene-2027 de Virú en revisión.
- Las metas R1 usan las reglas de la propuesta (90/110/130% del grupo comparable), con desestacionalización SBS
  y las bandas de probabilidad de RN-01. Calibración resultante: Segura 82% estimado vs 81% real,
  Retadora 64% vs 61%, Ambiciosa 30% vs 30%.

## Población histórica para el riesgo de fuga (esquema `ret`, sintética)

En la demo ningún analista se va, y 50 analistas darían unas 30 salidas: muy pocas para entrenar.
`etl/generar_historico_fuga.py` simula **450 plazas durante 60 meses** (periodos ficticios 2020-2024; al salir
alguien entra un junior), calibradas con las distribuciones de la demo: colocación y mora por categoría,
~54% de meses con bono, ~10% de liquidaciones bloqueadas por RN-07, las señales del perfilado (caída de
visitas, permisos repentinos, prepagos sin renovar, competencia en la zona) y **rotación anual de ~18%**
(supuesto, no viene de la SBS). Resultado: ~906 analistas, ~456 bajas, 25.650 meses-analista.
La etiqueta es "sale en los 3 meses siguientes" (5% de positivos).

Las causas de salida las fija el simulador (meses sin bono, bloqueo RN-07, sobrecarga de clientes, ser muy
productivo, primer año, satisfacción, competencia en la zona y un factor personal no observable); están en
la cabecera del script. Irse tiene dos pasos: las causas llevan a **buscar trabajo**, y mientras busca el
analista deja ver **señales adelantadas** (menos visitas, permisos repentinos, clientes que prepagan) con las
mismas definiciones de `kpi.perfil_variables`; un 25% se va de golpe, sin aviso. Que la búsqueda deje esas
señales es un **supuesto** que hay que validar con datos reales.
`prob_mes_real` guarda esa verdad **solo para validar** que el modelo la redescubre: no es una variable.
Esto prueba que el flujo funciona, no que prediga salidas reales: en producción se entrena con los ceses de RRHH.

## Personajes y casos de la demo

| Caso | Dónde verlo |
|---|---|
| Rosa (Virú): nov S/ 104.200 vs Retadora S/ 100.000; dic 85/110/140 mil (91/72/37%), S/ 74.800 al día 19, compromiso confirmado, 2.340 pts (Oro) | `meta.oferta`, `meta.avance_diario`, `inc.nivel_analista` |
| Misión de calidad de Rosa: 12/60 devueltos → 4/40, **pendiente de validación de Carlos** | `mis.mision_asignacion` estado `EN_VALIDACION` |
| Informe de noviembre de Rosa: borrador LLM + edición de Martín, 11/11 cifras cotejadas | `inf.*` |
| Ciclo ene-2027 Virú: 9 de 10 metas aprobadas cubren S/ 980.000; la de Raúl (S/ 100.000) está pendiente | `meta.ciclo` `EN_REVISION` |
| Diego: crece y se deteriora → liquidación bloqueada (RN-07) y alerta pendiente | `meta.liquidacion_detalle`, `core.alerta_calidad` |
| Transferencia sin pago de un crédito en mora | `core.transferencia`, `core.alerta_calidad` |
| Pago duplicado rechazado por idempotencia | `aud.lote_rechazo` |
| El Niño (simulado, 8-dic): Virú S/ 1.050.000 → S/ 851.000, propuesto (sin aprobar) | `coy.evento*` |

## Supuestos (no vienen de la SBS)
- Mezcla de sectores por agencia: % agro de Virú (45%) y Huamachuco (30%).
- Plazos, TEA por segmento, probabilidad de devolución de expedientes, encuestas y amortización promedio de
  20 meses (para el factor de shock).
- Las señales ENFEN/SENAMHI de dic-2026 son **ficticias** (`fuente = 'SIMULADO_*'`).
- En la propuesta Virú tiene 10 analistas; la oficina real reporta S/ 75 millones de cartera (≈25 analistas).
  Se modela un equipo de 10.

## Hallazgo para la propuesta
Con las reglas actuales (Retadora = 600 pts/mes, Diamante ≥ 3.000), un analista que cumple la Retadora el
60% de los meses llega a Diamante en unos 6–7 meses. En la simulación, 34 de 50 analistas ya son Diamante en
nov-2026, tras solo 6 ciclos. Conviene recalibrar los umbrales (por ejemplo, ×2,5) o los puntos por meta.
