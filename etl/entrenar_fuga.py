"""INTEGRA 360 · Modelo de riesgo de fuga: entrena, valida y puntúa a los analistas reales.

  1. Lee la población histórica sintética (ret.hist_analista_mes, etl/generar_historico_fuga.py).
  2. Validación temporal: entrena hasta sep-2022, ajusta iteraciones con ene–sep 2023 y prueba con 2024.
     Se dejan 3 meses de separación en cada corte porque la etiqueta mira 3 meses hacia adelante.
     Se descartan las variables que no mejoran la validación al permutarlas (con poca señal el modelo
     aprende ruido y lo mostraría como causa).
  3. Compara LightGBM con una regresión logística y con el "oráculo" (la probabilidad real del simulador).
  4. Reentrena con todo, puntúa a los analistas reales (ret.variables_fuga) y guarda en ret.riesgo_fuga
     la probabilidad de salir en 3 meses y las 3 causas que más la suben (SHAP).
  5. Guarda el modelo final en etl/modelos/<versión>.txt (formato nativo de LightGBM) y anota la ruta
     en ret.modelo_version.metricas->>'archivo'. Se carga con lgb.Booster(model_file=...).

Uso:  python etl/entrenar_fuga.py [periodo]      (por defecto 202611, último cierre de la demo)
"""
from __future__ import annotations

import json
import os
import sys
import warnings
from datetime import datetime

import lightgbm as lgb
import numpy as np
import pandas as pd
import psycopg2
import shap
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

sys.stdout.reconfigure(encoding="utf-8")
warnings.filterwarnings("ignore", category=UserWarning)   # pandas con psycopg2, nombres de columnas en sklearn
DSN = os.getenv("INTEGRA_DSN", "host=localhost port=5434 dbname=integra user=integra password=integra")
PERIODO = int(sys.argv[1]) if len(sys.argv) > 1 else 202611
SEED = 2027
DIR_MODELOS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modelos")

VARIABLES = ["antiguedad_meses", "es_junior", "es_master", "coloc_rel_3m", "tendencia_coloc", "saldo_rel",
             "clientes_rel", "mora_30", "delta_mora_3m", "meses_sin_bono", "bloqueos_rn07_6m",
             "tasa_devolucion_3m", "satisfaccion_3m",
             # señales adelantadas, con las mismas definiciones del perfilado (kpi.perfil_variables)
             "caida_visitas", "ausencias_no_programadas", "cancelaciones_anticipadas", "competencia_zona"]
# Restricciones de sentido común: el riesgo no puede bajar con más meses sin bono, más bloqueos, menos visitas,
# más permisos repentinos, más prepagos o más competencia, ni subir con mejor satisfacción.
# Hace las explicaciones coherentes y no cuesta precisión.
MONOTONIA = {"meses_sin_bono": 1, "bloqueos_rn07_6m": 1, "satisfaccion_3m": -1, "caida_visitas": 1,
             "ausencias_no_programadas": 1, "cancelaciones_anticipadas": 1, "competencia_zona": 1}
PARAMS = dict(objective="binary", learning_rate=0.03, num_leaves=15, min_child_samples=80,
              subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0,
              random_state=SEED, verbose=-1)


def lgbm(variables: list[str], **kw) -> lgb.LGBMClassifier:
    return lgb.LGBMClassifier(monotone_constraints=[MONOTONIA.get(v, 0) for v in variables], **PARAMS, **kw)
# Causas que el simulador usa de verdad (para comparar con lo que aprende el modelo)
CAUSAS_REALES = {"meses_sin_bono", "bloqueos_rn07_6m", "clientes_rel", "coloc_rel_3m",
                 "antiguedad_meses", "es_master", "satisfaccion_3m", "competencia_zona"}
# Señales que el simulador genera a partir del desenganche (avisan, no causan)
SENALES_ADELANTADAS = {"caida_visitas", "ausencias_no_programadas", "cancelaciones_anticipadas"}


def num(x: float, dec: int = 1) -> str:
    return f"{x:.{dec}f}".replace(".", ",")


def texto(var: str, v: float) -> str:
    """Explicación legible de una variable para la jefatura / RRHH."""
    return {
        "meses_sin_bono": lambda: f"{int(v)} {'mes' if int(v) == 1 else 'meses'} seguidos sin bono",
        "bloqueos_rn07_6m": lambda: f"{int(v)} liquidación{'' if int(v) == 1 else 'es'} bloqueada"
                                    f"{'' if int(v) == 1 else 's'} por calidad (RN-07) en 6 meses",
        "clientes_rel": lambda: (f"carga de clientes de {num(v)} veces el promedio de su agencia" if v >= 1
                                 else f"cartera pequeña: {num(v)} veces los clientes promedio de su agencia"),
        "coloc_rel_3m": lambda: (f"coloca {num(v)} veces el promedio de su agencia" if v >= 1
                                 else f"coloca por debajo de su agencia ({num(v)} veces el promedio)"),
        "tendencia_coloc": lambda: f"colocación {'en alza' if v > 0 else 'en baja'} ({num(v * 100, 0)} pts) en 3 meses",
        "saldo_rel": lambda: f"saldo de cartera de {num(v)} veces el promedio de su agencia",
        "antiguedad_meses": lambda: f"{int(v)} meses en la Caja",
        "es_junior": lambda: "es junior" if v else "no es junior",
        "es_master": lambda: "es master" if v else "no es master",
        "satisfaccion_3m": lambda: f"satisfacción de sus clientes de {num(v)} / 5",
        "mora_30": lambda: f"mora > 30 días de {num(v * 100)}%",
        "delta_mora_3m": lambda: f"la mora {'subió' if v > 0 else 'bajó'} {num(abs(v) * 100)} pp en 3 meses",
        "tasa_devolucion_3m": lambda: f"{num(v * 100, 0)}% de expedientes devueltos",
        "caida_visitas": lambda: (f"{num(v * 100, 0)}% menos visitas de campo que antes" if v > 0
                                  else f"{num(-v * 100, 0)}% más visitas de campo que antes"),
        "ausencias_no_programadas": lambda: f"{int(v)} {'día' if int(v) == 1 else 'días'} de permisos repentinos en 90 días",
        "cancelaciones_anticipadas": lambda: f"{num(v * 100)}% de sus clientes prepagaron y no renovaron",
        "competencia_zona": lambda: (f"competencia captando analistas en su zona (intensidad {int(v)} de 3)" if v
                                     else "sin competencia activa en su zona"),
    }[var]()


def preparar(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["es_junior"] = (df["categoria"] == "JUNIOR").astype(int)
    df["es_master"] = (df["categoria"] == "MASTER").astype(int)
    for v in VARIABLES:
        df[v] = df[v].astype(float)
    return df


def metricas(y: np.ndarray, p: np.ndarray) -> dict:
    corte = np.quantile(p, 0.8)
    return {"auc": round(roc_auc_score(y, p), 4),
            "pr_auc": round(average_precision_score(y, p), 4),
            "brier": round(brier_score_loss(y, p), 5),
            "captura_top20": round(float(y[p >= corte].sum() / y.sum()), 4)}


def main():
    con = psycopg2.connect(DSN)
    hist = preparar(pd.read_sql("SELECT * FROM ret.hist_analista_mes", con))
    hist["y"] = hist["se_va_3m"].astype(int)
    # Probabilidad del oráculo a 3 meses (techo de lo que cualquier modelo puede lograr)
    hist["oraculo"] = 1 - (1 - hist["prob_mes_real"].astype(float)) ** 3

    ent = hist[hist.periodo_id <= 202209]
    val = hist[(hist.periodo_id >= 202301) & (hist.periodo_id <= 202309)]
    prueba = hist[hist.periodo_id >= 202401]
    print(f"Entrenamiento {len(ent)} filas ({ent.y.sum()} positivos) · validación {len(val)} ({val.y.sum()}) "
          f"· prueba {len(prueba)} ({prueba.y.sum()})")

    def ajustar(variables: list[str]) -> lgb.LGBMClassifier:
        m = lgbm(variables, n_estimators=2000)
        m.fit(ent[variables], ent.y, eval_X=(val[variables],), eval_y=(val.y,), eval_metric="binary_logloss",
              callbacks=[lgb.early_stopping(100, verbose=False)])
        return m

    # Selección: se queda lo que, al permutarlo, empeora la log-loss de validación
    previo = ajustar(VARIABLES)
    perm = permutation_importance(previo, val[VARIABLES], val.y, scoring="neg_log_loss",
                                  n_repeats=20, random_state=SEED)
    usadas = [v for v, m, sd in zip(VARIABLES, perm.importances_mean, perm.importances_std) if m > sd / 2]
    print("Variables usadas: " + ", ".join(usadas))
    print("Descartadas:      " + ", ".join(v for v in VARIABLES if v not in usadas))

    modelo = ajustar(usadas)
    iteraciones = modelo.best_iteration_

    logistica = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000))
    logistica.fit(pd.concat([ent, val])[usadas], pd.concat([ent, val]).y)

    y = prueba.y.to_numpy()
    res = {"lightgbm": metricas(y, modelo.predict_proba(prueba[usadas])[:, 1]),
           "logistica": metricas(y, logistica.predict_proba(prueba[usadas])[:, 1]),
           "oraculo": metricas(y, prueba.oraculo.to_numpy()),
           "tasa_base": round(float(y.mean()), 4)}
    print(f"\nPrueba 2024 (tasa base {res['tasa_base']:.1%}), {iteraciones} árboles:")
    print(f"  {'':10} {'AUC':>6} {'PR-AUC':>7} {'Brier':>8} {'top 20%':>8}")
    for k in ("lightgbm", "logistica", "oraculo"):
        m = res[k]
        print(f"  {k:10} {m['auc']:6.3f} {m['pr_auc']:7.3f} {m['brier']:8.5f} {m['captura_top20']:8.1%}")

    # Modelo final: todo el histórico, con el número de árboles validado
    final = lgbm(usadas, n_estimators=iteraciones)
    final.fit(hist[usadas], hist.y)
    explicador = shap.TreeExplainer(final)
    imp = pd.Series(np.abs(explicador.shap_values(hist[usadas])).mean(0), index=usadas)
    imp = (imp / imp.sum()).sort_values(ascending=False)
    print("\nImportancia (SHAP medio) · ✓ = causa real del simulador · ◆ = señal adelantada del desenganche")
    for v, x in imp.items():
        marca = "✓" if v in CAUSAS_REALES else ("◆" if v in SENALES_ADELANTADAS else " ")
        print(f"  {marca} {v:26} {x:6.1%}")

    # Puntuación de los analistas reales
    reales = preparar(pd.read_sql("SELECT * FROM ret.variables_fuga(%s)", con, params=(PERIODO,)))
    prob = final.predict_proba(reales[usadas])[:, 1]
    sv = explicador.shap_values(reales[usadas])
    version = "fuga-" + datetime.now().strftime("%Y%m%d-%H%M")
    os.makedirs(DIR_MODELOS, exist_ok=True)
    archivo = os.path.join(DIR_MODELOS, f"{version}.txt")
    final.booster_.save_model(archivo)
    meta = {"archivo": f"etl/modelos/{version}.txt", "validacion": res, "arboles": int(iteraciones), "corte_prueba": 202401,
            "importancia_shap": {k: round(float(x), 4) for k, x in imp.items()},
            "filas": int(len(hist)), "positivos": int(hist.y.sum()), "params": {
                k: v for k, v in PARAMS.items() if k not in ("verbose",)}}
    filas = []
    for i, r in reales.reset_index(drop=True).iterrows():
        orden = np.argsort(-sv[i])
        causas = [{"variable": usadas[j], "valor": round(float(r[usadas[j]]), 4),
                   "aporte": round(float(sv[i][j]), 4), "texto": texto(usadas[j], r[usadas[j]])}
                  for j in orden[:3] if sv[i][j] > 0.05]   # aportes menores a 0,05 log-odds no se explican
        variables = {v: round(float(r[v]), 4) for v in VARIABLES}
        filas.append((r.analista_id, PERIODO, round(float(prob[i]), 4), json.dumps(causas, ensure_ascii=False),
                      json.dumps(variables)))

    with con, con.cursor() as cur:
        cur.execute("""INSERT INTO ret.modelo_version (version, algoritmo, datos, variables, metricas)
                       VALUES (%s, 'LIGHTGBM', 'SINTETICO_HIST', %s, %s) RETURNING modelo_version_id""",
                    (version, json.dumps(usadas), json.dumps(meta)))
        mv = cur.fetchone()[0]
        cur.executemany("""INSERT INTO ret.riesgo_fuga (analista_id, periodo_id, modelo_version_id, prob_3m, causas, variables)
                           VALUES (%s, %s, %s, %s, %s, %s)""", [(a, p, mv, pr, c, v) for a, p, pr, c, v in filas])
    con.close()

    print(f"\nModelo guardado en etl/modelos/{version}.txt")
    print(f"{len(filas)} analistas puntuados al cierre {PERIODO} con {version}. Mayor riesgo:")
    top = sorted(zip(reales.analista_id, prob, filas), key=lambda t: -t[1])[:5]
    for a, p, f in top:
        print(f"  {p:6.1%}  {a}  " + " · ".join(c["texto"] for c in json.loads(f[3])))


if __name__ == "__main__":
    main()
