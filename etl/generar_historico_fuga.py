"""INTEGRA 360 · Población histórica SINTÉTICA para entrenar el modelo de riesgo de fuga.

Por qué existe
  En los datos de la demo (50 analistas, 35 meses) nadie se va, y aunque simuláramos salidas serían ~30:
  muy pocas para entrenar. Aquí se simulan 450 plazas durante 60 meses (periodos ficticios 2020-2024):
  cuando un analista sale, la plaza la ocupa un junior nuevo. Salen unas 400 bajas.

Calibración (medida en la base de la demo, ene-2025 a nov-2026)
  * Colocación relativa a la agencia: junior 0,86 · senior 0,93 · master 1,19 (dispersión ~0,3).
  * Mora > 30: junior 4,6% · senior 6,7% · master 8,0% (dispersión ~3,8 pp).
  * Clientes relativos: 0,71 / 0,96 / 1,23. Satisfacción ~4,17 (±0,37). Devolución ~13%.
  * ~55% de los meses con bono y ~9% de liquidaciones bloqueadas por RN-07.
  * Rotación anual objetivo: 18% (supuesto de referencia para cajas; no viene de la SBS).

La "verdad" del simulador (lo que el modelo debería redescubrir). Irse tiene dos pasos:
  1. Empezar a buscar trabajo. Probabilidad mensual, en logit:
     + 0,30 por cada mes consecutivo sin bono (tope 6)
     + 0,90 si tuvo una liquidación bloqueada por RN-07 en los últimos 3 meses
     + 1,20 por cada punto de sobrecarga de clientes sobre 1,2 veces el promedio
     + 1,00 por cada punto de colocación sobre 1,2 (la competencia busca a los buenos)
     + 0,60 en el primer año · −0,50 si es master
     − 0,80 por punto de satisfacción sobre 4,15
     + 0,35 por punto de intensidad de competencia captando en su zona (0 a 3)
     + un factor personal no observable N(0; 0,5).
     El 25% de las veces no hay búsqueda: se va ese mismo mes sin dar aviso (salida súbita).
  2. Mientras busca, cada mes se va con prob. 30% o desiste con prob. 8%.
  SUPUESTO: que la búsqueda deje señales visibles (abajo) es lo que la hace predecible; hay que validarlo
  con los ceses reales de RRHH. El modelo solo ve ret.hist_analista_mes; prob_mes_real queda para validar.

Desenganche (no observable, 0 a 1): alto mientras busca, bajo si no (sube un poco con las mismas causas).
Quien se desengancha coloca menos y deja ver señales adelantadas, con las mismas definiciones del
perfilado (kpi.perfil_variables):
  * caída de visitas: visitas de los últimos 3 meses frente a los 6 anteriores
  * permisos repentinos: días de ausencias no programadas en 90 días
  * prepagos sin renovar: créditos cancelados antes de tiempo sin renovación en 90 días / clientes
  Competencia: 9 zonas; cada mes una zona abre una campaña con prob. 4% (intensidad 1 a 3, dura 3 meses).
  Calibrado con la demo (ene-nov 2026): permisos ~1 a 3 días, prepagos ~0,5 a 3%, visitas ±12%.

Uso:  python etl/generar_historico_fuga.py      (semilla fija; reemplaza la población anterior)
"""
from __future__ import annotations

import io
import os

import numpy as np
import psycopg2

DSN = os.getenv("INTEGRA_DSN", "host=localhost port=5434 dbname=integra user=integra password=integra")
SEED = 2027
PLAZAS = 450
CALENTAMIENTO = 9          # meses sin registrar: la caída de visitas compara 3 meses con los 6 anteriores
MESES = 60                 # meses registrados
PER_INI = 202001
ROTACION_ANUAL = 0.18

# Categoría según antigüedad (meses) y sus parámetros medidos en la demo
CATS = ("JUNIOR", "SENIOR", "MASTER")
LIM_SENIOR, LIM_MASTER = 30, 84
COLOC = {"JUNIOR": 0.86, "SENIOR": 0.93, "MASTER": 1.19}
MORA = {"JUNIOR": 0.046, "SENIOR": 0.067, "MASTER": 0.080}
CLIENTES = {"JUNIOR": 0.71, "SENIOR": 0.96, "MASTER": 1.23}
MEZCLA_INICIAL = (0.24, 0.42, 0.34)   # 12 / 21 / 17 analistas en la demo
UMBRAL_BONO = 0.87                    # da ~55% de meses con bono
ZONAS = 9
PROB_CAMPANA = 0.04                   # por zona y mes
DURA_CAMPANA = 3                      # meses

rng = np.random.default_rng(SEED)
COLUMNAS = ("sim_id, periodo_id, categoria, antiguedad_meses, coloc_rel_3m, tendencia_coloc, saldo_rel, clientes_rel, "
            "mora_30, delta_mora_3m, meses_sin_bono, bloqueos_rn07_6m, tasa_devolucion_3m, satisfaccion_3m, "
            "caida_visitas, ausencias_no_programadas, cancelaciones_anticipadas, competencia_zona, se_va_3m, prob_mes_real")


def per_add(p: int, n: int) -> int:
    y, m = divmod(p, 100)
    m += n
    y += (m - 1) // 12
    m = (m - 1) % 12 + 1
    return y * 100 + m


def categoria(antig: int) -> str:
    return "JUNIOR" if antig < LIM_SENIOR else ("SENIOR" if antig < LIM_MASTER else "MASTER")


class Analista:
    def __init__(self, sim_id: int, puesto: int, mes: int, antig: int):
        self.sim_id, self.puesto, self.mes_ingreso, self.antig = sim_id, puesto, mes, antig
        self.salida: int | None = None
        self.talento = rng.normal(0, 0.22)              # productividad propia, persistente
        self.mora_base = rng.normal(0, 0.025)
        self.carga = rng.normal(0, 0.30)
        self.satisf = rng.normal(4.17, 0.30)
        self.devol = rng.beta(2.2, 14.5)                # media ~13%
        self.personal = rng.normal(0, 0.5)             # no observable
        self.inquietud = rng.normal(0, 0.6)            # no observable: empuja el desenganche
        self.visitas_base = rng.normal(36, 6)          # visitas de campo al mes cuando está enganchado
        self.d = 0.0                                   # desenganche
        self.buscando = False                          # está buscando otro trabajo
        self.choque_coloc = 0.0
        self.choque_mora = 0.0
        self.h: dict[str, list[float]] = {k: [] for k in
                                          ("coloc", "saldo", "clientes", "mora", "bono", "rn07", "devol", "satisf",
                                           "visitas", "ausencias", "cancel", "comp")}
        self.saldo = None

    def avanzar(self, comp: int):
        cat = categoria(self.antig)
        rampa = min(1.0, 0.60 + self.antig / 12 * 0.40)    # el nuevo tarda ~1 año en producir
        self.choque_coloc = 0.6 * self.choque_coloc + rng.normal(0, 0.17)
        coloc = max(0.05, (COLOC[cat] + self.talento) * rampa * (1 + self.choque_coloc) * (1 - 0.25 * self.d))
        objetivo_saldo = coloc * 0.95
        self.saldo = objetivo_saldo if self.saldo is None else 0.85 * self.saldo + 0.15 * objetivo_saldo
        clientes = max(0.1, (CLIENTES[cat] + self.carga) * (self.saldo / max(0.3, COLOC[cat] + self.talento))
                       * (1 + rng.normal(0, 0.05)))
        self.choque_mora = 0.75 * self.choque_mora + rng.normal(0, 0.012)
        mora = float(np.clip(MORA[cat] + self.mora_base + self.choque_mora, 0.0, 0.35))
        # Bono (Retadora): coloca sobre su grupo comparable (misma antigüedad) y con mora controlada
        bono = (coloc / (COLOC[cat] * rampa) * (1 + rng.normal(0, 0.12)) >= UMBRAL_BONO
                and mora <= MORA[cat] + 0.03)
        # RN-07: crece y se deteriora a la vez
        prev_c = np.mean(self.h["coloc"][-3:]) if self.h["coloc"] else coloc
        prev_m = self.h["mora"][-3] if len(self.h["mora"]) >= 3 else mora
        rn07 = coloc > prev_c * 1.05 and mora - prev_m >= 0.013
        # desenganche: alto mientras busca trabajo; si no, apenas lo que empujan sus causas
        sin_bono = 0
        for b in reversed(self.h["bono"] + [bono]):
            if b:
                break
            sin_bono += 1
        rn07_rec = rn07 or any(self.h["rn07"][-2:])
        empuje = 1 / (1 + np.exp(-(-2.2 + 0.30 * min(6, sin_bono) + 0.8 * rn07_rec + 0.35 * comp + self.inquietud)))
        objetivo = 0.75 if self.buscando else 0.35 * empuje
        self.d = float(np.clip(0.5 * self.d + 0.5 * objetivo + rng.normal(0, 0.04), 0, 1))
        # señales adelantadas del desenganche
        visitas = max(0.0, self.visitas_base * (1 - 0.5 * self.d) * (1 + rng.normal(0, 0.12)))
        ausencias = int(rng.poisson(0.2 + 2.7 * self.d))
        n_clientes = max(5.0, clientes * 110)
        cancel = int(rng.poisson(n_clientes * (0.0015 + 0.04 * max(0.0, self.d - 0.1))))
        devol = float(np.clip(self.devol + rng.normal(0, 0.05), 0, 1))
        satisf = float(np.clip(self.satisf + rng.normal(0, 0.18), 1, 5))
        for k, v in (("coloc", coloc), ("saldo", self.saldo), ("clientes", clientes), ("mora", mora),
                     ("bono", bono), ("rn07", rn07), ("devol", devol), ("satisf", satisf),
                     ("visitas", visitas), ("ausencias", ausencias), ("cancel", cancel), ("comp", comp)):
            self.h[k].append(v)
        self.antig += 1

    def variables(self) -> dict:
        h = self.h
        c3 = float(np.mean(h["coloc"][-3:]))
        c_prev = float(np.mean(h["coloc"][-6:-3])) if len(h["coloc"]) > 3 else c3
        sin_bono = 0
        for b in reversed(h["bono"]):
            if b:
                break
            sin_bono += 1
        return {
            "categoria": categoria(self.antig - 1),
            "antiguedad_meses": self.antig - 1,
            "coloc_rel_3m": c3,
            "tendencia_coloc": c3 - c_prev,
            "saldo_rel": h["saldo"][-1],
            "clientes_rel": h["clientes"][-1],
            "mora_30": h["mora"][-1],
            "delta_mora_3m": h["mora"][-1] - h["mora"][max(0, len(h["mora"]) - 4)],
            "meses_sin_bono": min(6, sin_bono),
            "bloqueos_rn07_6m": int(sum(h["rn07"][-6:])),
            "tasa_devolucion_3m": float(np.mean(h["devol"][-3:])),
            "satisfaccion_3m": float(np.mean(h["satisf"][-3:])),
            # mismas ventanas que kpi.perfil_variables: 3 meses recientes frente a los 6 anteriores; 90 días
            "caida_visitas": (1 - float(np.mean(h["visitas"][-3:])) / float(np.mean(h["visitas"][-9:-3]))
                              if len(h["visitas"]) > 3 and np.mean(h["visitas"][-9:-3]) > 0 else 0.0),
            "ausencias_no_programadas": int(sum(h["ausencias"][-3:])),
            "cancelaciones_anticipadas": float(sum(h["cancel"][-3:]) / max(5.0, h["clientes"][-1] * 110)),
            "competencia_zona": int(max(h["comp"][-3:])),
        }


def logit(v: dict, a: Analista) -> float:
    return (0.30 * v["meses_sin_bono"]
            + 0.90 * (sum(a.h["rn07"][-3:]) > 0)
            + 1.20 * max(0.0, v["clientes_rel"] - 1.2)
            + 1.00 * max(0.0, v["coloc_rel_3m"] - 1.2)
            + 0.60 * (v["antiguedad_meses"] < 12)
            - 0.50 * (v["categoria"] == "MASTER")
            - 0.80 * (v["satisfaccion_3m"] - 4.15)
            + 0.35 * v["competencia_zona"]
            + a.personal)


SUBITA = 0.25          # parte de las decisiones de irse que no pasan por una búsqueda visible
SALE_BUSCANDO = 0.30   # prob. mensual de irse mientras busca
DESISTE = 0.08         # prob. mensual de dejar de buscar


def simular(base: float, guardar: bool):
    """Corre la simulación con el intercepto `base`. Devuelve (analistas, filas, tasa anual)."""
    global rng
    rng = np.random.default_rng(SEED)
    analistas: list[Analista] = []
    plazas: list[Analista] = []
    for p in range(PLAZAS):
        cat = rng.choice(3, p=MEZCLA_INICIAL)
        antig = int(rng.integers(*((0, LIM_SENIOR), (LIM_SENIOR, LIM_MASTER), (LIM_MASTER, 200))[cat]))
        a = Analista(len(analistas) + 1, p, -CALENTAMIENTO, antig)
        analistas.append(a)
        plazas.append(a)
    campana_hasta = [-99] * ZONAS          # mes en que termina la campaña vigente de cada zona
    intensidad = [0] * ZONAS
    filas: list[tuple] = []
    meses_expuestos = salidas = 0
    for mes in range(-CALENTAMIENTO, MESES):
        for z in range(ZONAS):
            if mes > campana_hasta[z] and rng.random() < PROB_CAMPANA:
                campana_hasta[z] = mes + DURA_CAMPANA - 1
                intensidad[z] = int(rng.choice([1, 2, 3], p=[0.4, 0.3, 0.3]))
        comp_zona = [intensidad[z] if mes <= campana_hasta[z] else 0 for z in range(ZONAS)]
        for p in range(PLAZAS):
            a = plazas[p]
            a.avanzar(comp_zona[p % ZONAS])
            if mes < 0:
                continue
            v = a.variables()
            decide = 1 / (1 + np.exp(-(base + logit(v, a))))   # prob. de decidir irse este mes
            r = rng.random()
            if a.buscando:
                prob = SALE_BUSCANDO
                sale = r < prob
                if not sale and rng.random() < DESISTE:
                    a.buscando = False
            else:
                prob = decide * SUBITA
                sale = r < prob
                if not sale and r < decide:
                    a.buscando = True
            filas.append((a, mes, v, prob))
            meses_expuestos += 1
            if sale:
                a.salida = mes
                salidas += 1
                nuevo = Analista(len(analistas) + 1, p, mes + 1, 0)
                analistas.append(nuevo)
                plazas[p] = nuevo
    tasa = 1 - (1 - salidas / meses_expuestos) ** 12
    return analistas, filas, tasa


def calibrar() -> float:
    lo, hi = -9.0, -2.0
    for _ in range(18):
        mid = (lo + hi) / 2
        _, _, tasa = simular(mid, False)
        lo, hi = (mid, hi) if tasa < ROTACION_ANUAL else (lo, mid)
    return (lo + hi) / 2


def main():
    base = calibrar()
    analistas, filas, tasa = simular(base, True)
    # Etiqueta: sale en alguno de los 3 meses siguientes. Los últimos 3 meses no tienen futuro observado.
    buf = io.StringIO()
    n = positivos = 0
    for a, mes, v, prob in filas:
        if mes > MESES - 4:
            continue
        se_va = a.salida is not None and mes < a.salida <= mes + 3
        n += 1
        positivos += se_va
        buf.write("\t".join(str(x) for x in (
            a.sim_id, per_add(PER_INI, mes), v["categoria"], v["antiguedad_meses"],
            round(v["coloc_rel_3m"], 4), round(v["tendencia_coloc"], 4), round(v["saldo_rel"], 4),
            round(v["clientes_rel"], 4), round(v["mora_30"], 4), round(v["delta_mora_3m"], 4),
            v["meses_sin_bono"], v["bloqueos_rn07_6m"], round(v["tasa_devolucion_3m"], 4),
            round(v["satisfaccion_3m"], 2), round(v["caida_visitas"], 4), v["ausencias_no_programadas"],
            round(v["cancelaciones_anticipadas"], 4), v["competencia_zona"],
            "t" if se_va else "f", round(float(prob), 5))) + "\n")
    hist = io.StringIO()
    for a in analistas:
        if a.mes_ingreso > MESES - 1:
            continue
        hist.write(f"{a.sim_id}\t{a.puesto}\t{per_add(PER_INI, a.mes_ingreso)}\t"
                   f"{per_add(PER_INI, a.salida) if a.salida is not None else '\\N'}\n")

    with psycopg2.connect(DSN) as con, con.cursor() as cur:
        cur.execute("TRUNCATE ret.hist_analista_mes, ret.hist_analista")
        hist.seek(0)
        cur.copy_expert("COPY ret.hist_analista FROM STDIN", hist)
        buf.seek(0)
        cur.copy_expert(f"COPY ret.hist_analista_mes ({COLUMNAS}) FROM STDIN", buf)

    bajas = sum(a.salida is not None for a in analistas)
    print(f"intercepto calibrado {base:.3f} · rotación anual {tasa:.1%}")
    print(f"{len(analistas)} analistas simulados · {bajas} bajas · {n} filas · {positivos} positivos "
          f"({positivos / n:.1%})")


if __name__ == "__main__":
    main()
