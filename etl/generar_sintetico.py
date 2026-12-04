"""INTEGRA+ · Generador de datos sintéticos calibrados con el boletín SBS (tablas ref.*).

Qué es real y qué es sintético
  * Real (SBS, Caja Trujillo): oficinas y su cartera, mezcla por tipo de crédito, ticket promedio,
    serie mensual de mora, flujo mensual de créditos nuevos (estacionalidad) y % agro, shocks 2017/2020/2023.
  * Sintético: analistas, clientes, créditos, pagos, expedientes, encuestas y todo lo de la app
    (metas, misiones, puntos, informes). Personajes de la demo según la propuesta (Rosa, Martín, Carlos, Raúl).

Uso:  python etl/generar_sintetico.py      (requiere haber corrido etl/parse_sbs.py)
"""
from __future__ import annotations

import calendar
import csv
import hashlib
import io
import json
import math
import os
import random
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from statistics import NormalDist
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd
import psycopg2

DSN = os.getenv("INTEGRA_DSN", "host=localhost port=5434 dbname=integra user=integra password=integra")
SEED = 2026
R = random.Random(SEED)
NP = np.random.default_rng(SEED)

ORIG_INI = 202207          # inicio de originación (calentamiento de cartera)
KPI_INI = 202401           # primer periodo con indicadores
PROG_INI = 202606          # inicio del piloto Mi Meta / misiones / puntos
CIERRE = 202611            # último mes cerrado
CORTE = date(2026, 12, 19)  # "hoy" de la demo (día 19 de diciembre)
CLAVE_DEMO = "integra-demo"  # contraseña inicial de todos los usuarios demo (se guarda como bcrypt)
PER_ACTUAL = 202612
PER_PROPUESTA = 202701
TZ = timezone(timedelta(hours=-5))
EMPRESA = "CMAC TRUJILLO"


# ----------------------------------------------------------------------------- utilidades
def uid() -> str:
    return str(uuid.UUID(int=R.getrandbits(128), version=4))


def per_add(p: int, n: int) -> int:
    y, m = divmod(p, 100)
    m += n
    y += (m - 1) // 12
    m = (m - 1) % 12 + 1
    return y * 100 + m


def per_range(a: int, b: int):
    p = a
    while p <= b:
        yield p
        p = per_add(p, 1)


def per_ini(p: int) -> date:
    return date(p // 100, p % 100, 1)


def per_fin(p: int) -> date:
    y, m = divmod(p, 100)
    return date(y, m, calendar.monthrange(y, m)[1])


def add_months(d: date, n: int) -> date:
    p = per_add(d.year * 100 + d.month, n)
    return date(p // 100, p % 100, min(d.day, 28))


def ts(d: date, h: int = 10) -> datetime:
    return datetime(d.year, d.month, d.day, h, R.randint(0, 59), tzinfo=TZ)


def ncdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def r1000(x: float) -> float:
    return float(round(x / 1000.0) * 1000)


def r50(x: float) -> float:
    return float(round(x / 50.0) * 50)


# ----------------------------------------------------------------------------- calibración SBS
def cargar_calibracion(cur):
    def q(sql):
        cur.execute(sql)
        return cur.fetchall()

    mora = dict(q(f"select periodo_id, mora_pct from ref.sbs_situacion where empresa='{EMPRESA}'"))
    cartera = dict(q(f"select periodo_id, total from ref.sbs_situacion where empresa='{EMPRESA}'"))
    flujo = {p: (float(m), float(a)) for p, m, a in q(f"""
        select periodo_id, sum(monto_mn), sum(monto_mn) filter (where sector like 'Agri%%')/sum(monto_mn)
        from ref.sbs_nuevos_creditos where empresa='{EMPRESA}' group by 1""")}
    ultimo = max(p for p in mora)
    ofi = {c: (d, p, di, float(cr)) for c, d, p, di, cr in q(f"""
        select codigo_oficina, departamento, provincia, distrito, creditos from ref.sbs_oficina
        where empresa='{EMPRESA}' and periodo_id={ultimo}""")}
    tipo = q(f"""select tipo_credito, situacion, monto from ref.sbs_tipo_credito
                 where empresa='{EMPRESA}' and periodo_id={ultimo}""")
    deud = dict(q(f"""select tipo_credito, deudores from ref.sbs_deudores
                      where empresa='{EMPRESA}' and periodo_id={ultimo}"""))

    # serie de mora mensual (interpola huecos 2024 y extiende al futuro)
    meses = list(per_range(ORIG_INI, PER_PROPUESTA))
    s_mora = pd.Series({p: float(mora[p]) if p in mora else np.nan for p in meses})
    s_mora = s_mora.interpolate(limit_direction="both")
    # índice de flujo: C-1256 real; antes de 202412 se aproxima con la cartera; después, tendencia
    s_flujo = pd.Series({p: flujo[p][0] if p in flujo else np.nan for p in meses})
    s_cart = pd.Series({p: float(cartera[p]) if p in cartera else np.nan for p in meses}).interpolate(
        limit_direction="both")
    base = s_flujo.dropna().iloc[0] / s_cart[s_flujo.dropna().index[0]]
    ult = s_flujo.last_valid_index()
    g = (s_flujo[ult] / s_flujo[per_add(ult, -6)]) ** (1 / 6)
    for p in meses:
        if pd.isna(s_flujo[p]):
            s_flujo[p] = s_cart[p] * base if p < ult else s_flujo[ult] * g ** _dist(ult, p)
    idx = s_flujo / s_flujo[[p for p in meses if 202501 <= p <= 202610]].mean()
    s_agro = pd.Series({p: flujo[p][1] if p in flujo else np.nan for p in meses}).interpolate(
        limit_direction="both")
    agro_idx = s_agro / s_agro.mean()

    t = defaultdict(dict)
    for tc, sit, m in tipo:
        t[tc][sit.split()[0]] = float(m or 0)

    def avg(tc, dkey):
        tot = sum(t[tc].values())
        return tot * 1000 / max(1, deud.get(dkey, 1)), t[tc].get("Atrasados", 0) / max(1, tot)

    calib = {
        "mora": s_mora, "idx": idx, "agro_idx": agro_idx, "oficinas": ofi, "ultimo": ultimo,
        "ticket_micro": avg("Micro Empresas", "Microempresas"),
        "ticket_peq": avg("Pequeñas Empresas", "Pequeñas Empresas"),
        "ticket_cons": avg("Consumo", "de Créditos de Consumo"),
    }
    return calib


def _dist(a, b):
    return (b // 100 - a // 100) * 12 + (b % 100 - a % 100)


# ----------------------------------------------------------------------------- organización
NOMBRES_F = ["María", "Carmen", "Ana", "Lucía", "Milagros", "Patricia", "Karina", "Giovanna", "Sofía",
             "Jessica", "Diana", "Yesenia", "Fiorella", "Katherine", "Elizabeth", "Roxana", "Gladys", "Liliana"]
NOMBRES_M = ["José", "Luis", "Jorge", "Juan", "Miguel", "César", "Víctor",
             "Renzo", "Kevin", "Jhon", "Alex", "Wilmer", "Christian", "Edwin", "Franklin", "Hugo", "Óscar"]
APELLIDOS = ["Rodríguez", "Vásquez", "Castillo", "Mendoza", "Reyes", "Gutiérrez", "Paredes", "Alvarado",
             "Rojas", "Cruz", "Chávez", "Ruiz", "Díaz", "Salazar", "Sánchez", "Torres", "Ramírez", "Flores",
             "Gonzales", "Benites", "Lozano", "Cabrera", "Polo", "Valderrama", "Rebaza", "Asmat", "Uceda",
             "Ávalos", "Bazán", "Cerna", "Horna", "Lavado", "Moya", "Otiniano", "Pretell", "Sifuentes", "Zavaleta"]

AGENCIAS = [  # código oficina SBS, nombre, zona, n analistas, % agro, % minería
    (6, "Agencia Trujillo Centro", "Trujillo Metropolitano", "URBANA", "130101", False, 12, 0.02, 0.0),
    (2, "Agencia El Porvenir", "El Porvenir", "PERIURBANA", "130102", False, 9, 0.04, 0.0),
    (4, "Agencia La Esperanza", "La Esperanza", "PERIURBANA", "130105", False, 9, 0.05, 0.0),
    (9, "Agencia Virú", "Valle Virú", "RURAL", "131201", True, 10, 0.45, 0.0),
    (7, "Agencia Huamachuco", "Huamachuco", "RURAL", "130901", True, 10, 0.30, 0.06),
]
SECTORES = [("COMERCIO", "Comercio", False), ("MANUFACTURA", "Industria manufacturera", False),
            ("AGRICULTURA", "Agricultura, ganadería y silvicultura", True),
            ("CONSTRUCCION", "Construcción", False), ("MINERIA", "Explotación de minas y canteras", False),
            ("CONSUMO", "Consumo de personas", False), ("TOTAL", "Total entidad (referencia SBS)", False)]
# mezcla real SBS C-1256 (set-2026, sin agro): comercio 80%, manufactura 12%, construcción 7%, minería 1%
MEZCLA_NO_AGRO = {"COMERCIO": 0.80, "MANUFACTURA": 0.12, "CONSTRUCCION": 0.07, "MINERIA": 0.01}
SEGMENTOS = {  # ticket desembolso (S/), plazo meses, tea, tipo SBS, producto
    "MICRO": dict(ticket=3500, plazo=(9, 12, 15), tea=0.48, producto=1),
    "PYME": dict(ticket=21000, plazo=(18, 24, 30), tea=0.29, producto=2),
    "MIXTO": dict(ticket=8500, plazo=(12, 18, 24), tea=0.36, producto=1),
    "AGRO": dict(ticket=7500, plazo=(6, 9, 12), tea=0.33, producto=3),
    "CONSUMO": dict(ticket=6000, plazo=(12, 18, 24), tea=0.38, producto=4),
}
PRODUCTOS = [(1, "MYPE-MICRO", "Crédito Microempresa", "MICROEMPRESA"),
             (2, "MYPE-PEQ", "Crédito Pequeña Empresa", "PEQUENA_EMPRESA"),
             (3, "AGRO", "Crédito Agropecuario", "MICROEMPRESA"),
             (4, "CONSUMO", "Crédito de Consumo", "CONSUMO")]


@dataclass
class Analista:
    id: str
    nombre: str
    agencia: int
    segmento: str
    ingreso: date
    mu: float            # colocación mensual objetivo (S/)
    riesgo: float        # multiplicador de riesgo
    p_dev: float         # prob. de devolución de expediente
    satisf: float
    agro: float
    persona: str = ""
    pool: list = field(default_factory=list)       # clientes renovables [(cliente_id, credito, meses_en_pool)]
    renovables_mes: dict = field(default_factory=dict)


def construir_org(calib):
    T = defaultdict(list)
    # periodos
    for p in per_range(ORIG_INI, PER_PROPUESTA):
        di = per_ini(p)
        habiles = sum(1 for k in range((per_fin(p) - di).days + 1) if (di + timedelta(k)).weekday() < 5)
        T["kpi.periodo"].append((p, di, per_fin(p), habiles, "CERRADO" if p <= CIERRE else "ABIERTO"))
    for i, (code, name, est) in enumerate(SECTORES, 1):
        T["org.sector_economico"].append((i, code, name, est))
    sector_id = {c: i for i, (c, _, _) in enumerate(SECTORES, 1)}
    for pid, cod, nom, tipo in PRODUCTOS:
        T["core.producto"].append((pid, cod, nom, tipo))
    for r in ["ANALISTA", "JEFATURA", "GERENCIA", "RRHH", "ADMIN", "AUDITOR", "COMITE"]:
        T["org.rol"].append((r,))

    ofi = calib["oficinas"]
    agencias = {}
    for i, (code, nom, zona, ztipo, ubigeo, agro, n, pagro, pmin) in enumerate(AGENCIAS, 1):
        d, prov, dist, cred = ofi[code]
        T["org.zona"].append((i, zona, d, prov, ubigeo, ztipo, agro))
        T["org.agencia"].append((i, f"CT-{code:03d}", nom, i, True, code in (9, 7, 2), code in (4, 6)))
        agencias[i] = dict(code=code, nombre=nom, ztipo=ztipo, n=n, agro=pagro, mineria=pmin,
                           cartera_sbs=cred * 1000)

    usuarios = {}

    def nuevo_usuario(nombres, apellidos, roles, agencia=None, desde=date(2022, 1, 1)):
        u = uid()
        cod = f"E{len(usuarios) + 10231:05d}"
        mail = (nombres.split()[0] + "." + apellidos.split()[0]).lower()
        for a, b in zip("áéíóúñÁÉÍÓÚÑ", "aeiounAEIOUN"):
            mail = mail.replace(a, b)
        T["org.usuario"].append((u, cod, nombres, apellidos, f"{mail}{len(usuarios)}@demo.integra.test", True,
                                 ts(date(2026, 5, 15))))
        for r in roles:
            T["org.usuario_rol"].append((u, r, agencia, desde, None))
        usuarios[f"{nombres} {apellidos}"] = u
        return u

    staff = {
        "gerencia": nuevo_usuario("Ana Lucía", "Bazán Torres", ["GERENCIA", "COMITE"]),
        "rrhh": nuevo_usuario("Patricia", "Linares Vega", ["RRHH", "COMITE"]),
        "riesgos": nuevo_usuario("Jorge", "Valdivia Chávez", ["COMITE"]),
        "admin": nuevo_usuario("Equipo", "INTEGRA Plus", ["ADMIN"]),
        "auditor": nuevo_usuario("Elena", "Rojas Campos", ["AUDITOR"]),
    }
    jefes = {}
    for aid, a in agencias.items():
        if a["code"] == 9:
            jefes[aid] = [nuevo_usuario("Martín", "Salazar Reyes", ["JEFATURA"], aid),
                          nuevo_usuario("Carlos", "Gutiérrez Paredes", ["JEFATURA"], aid)]
        else:
            g = R.choice([NOMBRES_F, NOMBRES_M])
            jefes[aid] = [nuevo_usuario(R.choice(g), f"{R.choice(APELLIDOS)} {R.choice(APELLIDOS)}",
                                        ["JEFATURA"], aid)]

    analistas: list[Analista] = []
    for aid, a in agencias.items():
        for k in range(a["n"]):
            fijo, persona = None, ""
            if a["code"] == 9 and k == 0:
                fijo, persona = ("Rosa Elena", "Vásquez Rodríguez", "MICRO", date(2019, 3, 4), 80000, 0.85, 0.20, 4.6), "rosa"
            elif a["code"] == 9 and k == 1:
                fijo, persona = ("Raúl", "Mendoza Castillo", "PYME", date(2021, 8, 2), 78000, 1.0, 0.12, 4.3), "raul"
            elif a["code"] == 6 and k == 0:
                fijo, persona = ("Diego", "Cruz Lozano", "MIXTO", date(2023, 2, 1), 82000, 0.7, 0.14, 4.0), "diego"
            if fijo:
                nom, ape, seg, ing, mu, rie, pdev, sat = fijo
            else:
                while True:
                    g = R.choice([NOMBRES_F, NOMBRES_M])
                    nom, ape = R.choice(g), f"{R.choice(APELLIDOS)} {R.choice(APELLIDOS)}"
                    if f"{nom} {ape}" not in usuarios:
                        break
                if a["agro"] > 0.25 and R.random() < 0.5:
                    seg = "AGRO"
                else:
                    seg = R.choices(["MICRO", "PYME", "MIXTO", "CONSUMO"], [0.35, 0.25, 0.30, 0.10])[0]
                ing = date(2026, 6, 1) - timedelta(days=int(NP.gamma(2.2, 700)))
                ing = max(ing, date(2009, 1, 5))
                anios = (date(2026, 6, 1) - ing).days / 365
                mu = float(NP.lognormal(math.log(66000 + 5000 * min(anios, 6)), 0.18))
                rie = float(NP.lognormal(0, 0.35))
                pdev = float(np.clip(NP.normal(0.13, 0.05), 0.03, 0.30))
                sat = float(np.clip(NP.normal(4.2, 0.25), 3.4, 4.9))
            u = nuevo_usuario(nom, ape, ["ANALISTA"], aid, desde=ing)
            agro = 0.85 if seg == "AGRO" else a["agro"] * 0.4
            an = Analista(u, f"{nom} {ape}", aid, seg, ing, mu, rie, pdev, sat, agro, persona)
            analistas.append(an)
            # la categoría sale de la trayectoria (construir_perfilado, según PERFIL_CATEGORIAS)
            T["org.analista"].append((u, aid, ing, None, seg, jefes[aid][0]))
    return T, agencias, analistas, staff, jefes, sector_id, usuarios


# ----------------------------------------------------------------------------- simulación del core
@dataclass
class Credito:
    id: str
    nro: str
    cliente: str
    analista: str
    agencia: int
    producto: int
    tipo_op: str
    origen: str | None
    monto: float
    tea: float
    n: int
    fecha: date
    cuotas: list               # [(fecha_venc, capital, interes)]
    riesgo: float
    pagadas: int = 0
    impagas: list = field(default_factory=list)
    estado: str = "VIGENTE"
    sticky: int = 0            # meses que no puede curarse (para forzar trayectorias)
    forzar: int = 0            # >0: la próxima cuota queda impaga con ese sticky


def cronograma(monto, tea, n, f0):
    i = (1 + tea) ** (1 / 12) - 1
    c = monto * i / (1 - (1 + i) ** -n)
    s, out = monto, []
    for k in range(1, n + 1):
        it = s * i
        cap = c - it if k < n else s
        s -= cap
        out.append((add_months(f0, k), round(cap, 2), round(it, 2)))
    return out


def simular_core(T, agencias, analistas, sector_id, calib, hazard_base, guardar=True):
    """Simula originación, pagos y mora mes a mes. Devuelve métricas para calibrar."""
    rng_state = (R.getstate(), NP.bit_generator.state)
    creditos: dict[str, Credito] = {}
    activos: list[Credito] = []
    clientes = {}
    n_cli = 0
    pagos, saldos, exped, devol, encuestas = [], [], [], [], []
    renov_kpi = defaultdict(int)     # (analista, periodo) -> renovables disponibles
    mora_sim = {}
    rosa = next(a for a in analistas if a.persona == "rosa")
    diego = next(a for a in analistas if a.persona == "diego")
    seq_pago = 0
    ya_pool = set()

    def nuevo_cliente(an):
        nonlocal n_cli
        n_cli += 1
        cid = uid()
        ag = agencias[an.agencia]
        if an.segmento == "CONSUMO" or (an.segmento == "MIXTO" and R.random() < 0.25):
            sec = "CONSUMO"
        elif R.random() < an.agro:
            sec = "AGRICULTURA"
        elif R.random() < ag["mineria"]:
            sec = "MINERIA"
        else:
            sec = R.choices(list(MEZCLA_NO_AGRO), list(MEZCLA_NO_AGRO.values()))[0]
        clientes[cid] = (cid, hashlib.sha256(cid.encode()).hexdigest()[:20], "N", sector_id[sec],
                         an.agencia, None, float(NP.lognormal(0, 0.55)), sec)
        return cid

    def desembolsar(an, cid, fecha, tipo_op, origen=None, monto=None):
        seg = SEGMENTOS["AGRO" if clientes[cid][7] == "AGRICULTURA" and an.segmento != "PYME" else
                        ("CONSUMO" if clientes[cid][7] == "CONSUMO" else an.segmento)]
        if monto is None:
            monto = float(NP.lognormal(math.log(seg["ticket"]), 0.45)) * (1.12 if tipo_op == "RENOVACION" else 1)
            monto = max(500.0, round(monto / 100) * 100)
        n = R.choice(seg["plazo"])
        c = Credito(uid(), f"CT{fecha:%y%m}{len(creditos) + 1:07d}", cid, an.id, an.agencia, seg["producto"],
                    tipo_op, origen, monto, seg["tea"], n, fecha, cronograma(monto, seg["tea"], n, fecha),
                    an.riesgo * clientes[cid][6])
        creditos[c.id] = c
        activos.append(c)
        # expediente aprobado (+ devoluciones)
        pres = fecha - timedelta(days=R.randint(1, 6))
        eid = uid()
        exped.append([eid, f"EXP-{c.nro}", an.id, an.agencia, c.id, pres, fecha, "APROBADO"])
        if R.random() < an.p_dev:
            devol.append([eid, R.choice(["DOC_INCOMPLETA", "FLUJO_CAJA", "GARANTIA", "VERIFICACION_DOMICILIO",
                                         "FIRMAS"]), pres + timedelta(days=1)])
        if R.random() < 0.35 and fecha + timedelta(days=3) <= CORTE:
            encuestas.append((an.id, c.id, float(np.clip(round(NP.normal(an.satisf, 0.45), 1), 1, 5)),
                              fecha + timedelta(days=R.randint(1, 3))))
        return c

    def pagar(c, k, fecha, tipo="EFECTIVO", monto=None):
        nonlocal seq_pago
        seq_pago += 1
        venc, cap, it = c.cuotas[k - 1] if k else (fecha, 0, 0)
        m = monto if monto is not None else cap + it
        if fecha > CORTE:
            fecha = CORTE
        pagos.append((uid(), f"PAG-{c.nro}-{k:02d}-{seq_pago}", c.id, k or None, round(m, 2), tipo,
                      max(0, (fecha - venc).days), fecha))

    def saldo(c):
        return sum(cap for (_, cap, _) in c.cuotas[c.pagadas:]) + sum(c.cuotas[k - 1][1] for k in c.impagas) \
            if c.estado not in ("CANCELADO", "CASTIGADO") else 0.0

    def saldo_real(c):
        if c.estado in ("CANCELADO", "CASTIGADO"):
            return 0.0
        pag = set(range(1, c.pagadas + 1)) - set(c.impagas)
        return sum(c.cuotas[k - 1][1] for k in range(1, c.n + 1) if k not in pag)

    def dias_atraso(c, fin):
        if not c.impagas:
            return 0
        return max(0, (fin - c.cuotas[min(c.impagas) - 1][0]).days)

    for p in per_range(ORIG_INI, PER_ACTUAL):
        ini, fin = per_ini(p), per_fin(p)
        fin_ef = min(fin, CORTE)
        macro = calib["mora"][p] / calib["mora"].mean()
        for an_nom, objetivo, st in FORZADO.get(p, []):
            an_f = next(a for a in analistas if a.persona == an_nom)
            _marcar(an_f, activos, saldo_real, objetivo, st)
        # 1) pagos y mora de cartera activa
        for c in activos:
            if c.estado in ("CANCELADO", "CASTIGADO"):
                continue
            k = c.pagadas + 1
            vence = k <= c.n and c.cuotas[k - 1][0] <= fin_ef
            if c.impagas:
                cura = 0.0 if c.sticky > 0 else (0.38 if len(c.impagas) <= 2 else 0.14)
                c.sticky = max(0, c.sticky - 1)
                if R.random() < cura:
                    f = min(fin_ef, ini + timedelta(days=R.randint(3, 25)))
                    for kk in sorted(c.impagas):
                        pagar(c, kk, f)
                    c.impagas = []
                    if vence:
                        pagar(c, k, max(f, c.cuotas[k - 1][0] - timedelta(days=2)))
                        c.pagadas = k
                elif vence:
                    c.impagas.append(k)
                    c.pagadas = k
                if c.impagas and dias_atraso(c, fin_ef) > 300:
                    if saldo_real(c) > 0:
                        pagar(c, 0, fin_ef, "CASTIGO", saldo_real(c))
                    c.estado = "CASTIGADO"
                    continue
            elif vence and c.forzar:
                c.impagas, c.sticky, c.forzar = [k], c.forzar, 0
                c.pagadas = k
            elif vence:
                h = hazard_base * {1: 1.15, 2: 0.75, 3: 1.0, 4: 0.7}[c.producto] * c.riesgo * macro
                if R.random() < h:
                    c.impagas = [k]
                else:
                    tarde = R.random() < 0.12
                    pagar(c, k, c.cuotas[k - 1][0] + timedelta(days=R.randint(1, 9) if tarde else -R.randint(0, 4)))
                c.pagadas = k
            if c.pagadas >= c.n and not c.impagas:
                c.estado = "CANCELADO"
            elif c.impagas:
                d = dias_atraso(c, fin_ef)
                c.estado = "JUDICIAL" if d > 120 else ("VENCIDO" if d > 30 else "VIGENTE")
            else:
                c.estado = "VIGENTE"
        # 2) pool de renovables por analista
        por_an = defaultdict(list)
        for c in activos:
            if c.estado not in ("CASTIGADO",):
                por_an[c.analista].append(c)
        for an in analistas:
            vigentes = {x[1].id for x in an.pool}
            for c in por_an[an.id]:
                if (c.id not in vigentes and c.id not in ya_pool and not c.impagas and
                        (c.pagadas >= 0.7 * c.n) and c.estado in ("VIGENTE", "CANCELADO")):
                    an.pool.append([c.cliente, c, 0])
                    ya_pool.add(c.id)
            an.pool = [x for x in an.pool if x[2] < 3]
            renov_kpi[(an.id, p)] = len(an.pool)
        # 3) originación
        frac = (CORTE.day / fin.day) if p == PER_ACTUAL else 1.0
        for an in analistas:
            if an.ingreso > fin:
                continue
            seg = SEGMENTOS[an.segmento]
            temporada = calib["agro_idx"][p] if an.agro > 0.3 else 1.0
            crec = 1.0
            if an is diego and p >= 202609:
                crec = 1.45                       # crecimiento acelerado (caso adverso)
            lam = an.mu * calib["idx"][p] * temporada * crec / (seg["ticket"] * 1.107 * 1.08) * frac
            R.shuffle(an.pool)
            n_ren = sum(1 for _ in an.pool if R.random() < 0.55)
            n_ren = min(n_ren, int(lam * 0.85) + 1)
            n_new = int(NP.poisson(max(lam - n_ren, 0.2 * lam)))
            if an is rosa and p == 202611:
                n_ren, n_new = min(21, len(an.pool)), 9 + max(0, 21 - len(an.pool))
            dias = [ini + timedelta(days=R.randint(0, (fin_ef - ini).days)) for _ in range(n_ren + n_new)]
            dias = [d if d.weekday() < 6 else (d + timedelta(days=1) if d + timedelta(days=1) <= fin_ef else d - timedelta(days=1) if d > ini else d) for d in dias]
            nuevos = []
            for j, d in enumerate(sorted(dias)):
                if j < n_ren and an.pool:
                    cli, old, _ = an.pool.pop()
                    if old.estado != "CANCELADO":
                        sal = saldo_real(old)
                        if sal > 0:
                            pagar(old, 0, d, "DEBITO", sal)   # cancelación con la renovación
                        old.estado, old.pagadas = "CANCELADO", old.n
                    nuevos.append(desembolsar(an, cli, d, "RENOVACION", old.id))
                else:
                    nuevos.append(desembolsar(an, nuevo_cliente(an), d, "NUEVO"))
            if an is rosa and p in (202611, 202612):   # cifras exactas de la propuesta
                objetivo = 104200.0 if p == 202611 else 74800.0
                tot = sum(c.monto for c in nuevos)
                for c in nuevos:
                    c.monto = max(500.0, round(c.monto * objetivo / tot / 100) * 100)
                nuevos[-1].monto += objetivo - sum(c.monto for c in nuevos)
                for c in nuevos:
                    c.cuotas = cronograma(c.monto, c.tea, c.n, c.fecha)
            for x in an.pool:
                x[2] += 1
        # 4) trayectorias forzadas de la demo
        if p == 202611:   # Rosa recupera clientes → mora 4,0%
            _curar(rosa, activos, saldo_real, 0.040, pagar, fin, dias_atraso)
        # 5) foto de saldos al cierre
        if p <= CIERRE:
            tot, mor = 0.0, 0.0
            for c in activos:
                if c.estado in ("CANCELADO", "CASTIGADO"):
                    continue
                s = saldo_real(c)
                d = dias_atraso(c, fin)
                tot += s
                mor += s if d > 30 else 0
                if p >= KPI_INI and guardar:
                    saldos.append((c.id, p, c.analista, round(s, 2), d, False))
            mora_sim[p] = mor / tot if tot else 0
            activos[:] = [c for c in activos if c.estado not in ("CANCELADO", "CASTIGADO")]

    if not guardar:
        R.setstate(rng_state[0])
        NP.bit_generator.state = rng_state[1]
        return mora_sim, None
    # rechazados (expedientes sin crédito)
    for e in list(exped):
        if R.random() < 0.07:
            pres = e[5] - timedelta(days=R.randint(0, 10))
            exped.append([uid(), f"EXP-R{len(exped):07d}", e[2], e[3], None, pres, pres + timedelta(days=R.randint(1, 4)),
                          R.choice(["RECHAZADO", "RECHAZADO", "DESISTIDO"])])
    _ajustar_devoluciones_rosa(rosa, exped, devol)
    out = dict(creditos=creditos, clientes=clientes, pagos=pagos, saldos=saldos, exped=exped, devol=devol,
               encuestas=encuestas, renov=renov_kpi, mora_sim=mora_sim)
    return mora_sim, out


# trayectorias de la demo: (analista, objetivo de saldo en mora, meses sin curarse)
FORZADO = {202608: [("diego", 0.05, 4)],
           202609: [("rosa", 0.065, 3), ("diego", 0.065, 4)],
           202610: [("diego", 0.08, 3)],
           202611: [("diego", 0.095, 2)]}


def _marcar(an, activos, saldo_real, objetivo, sticky):
    cs = [c for c in activos if c.analista == an.id and c.estado not in ("CANCELADO", "CASTIGADO")]
    tot = sum(saldo_real(c) for c in cs) or 1
    mor = sum(saldo_real(c) for c in cs if c.impagas)
    for c in cs:
        if c.impagas:
            c.sticky = max(c.sticky, sticky)
    for c in sorted(cs, key=lambda c: -saldo_real(c)):
        if mor / tot >= objetivo:
            break
        if not c.impagas and c.pagadas < c.n - 1:
            c.forzar = sticky
            mor += saldo_real(c)


def _curar(an, activos, saldo_real, objetivo, pagar, fin, dias_atraso):
    """Rosa recupera clientes en mora (>30 días) hasta dejar su mora en el objetivo."""
    cs = [c for c in activos if c.analista == an.id and c.estado not in ("CANCELADO", "CASTIGADO")]
    tot = sum(saldo_real(c) for c in cs) or 1
    morosos = sorted([c for c in cs if c.impagas and dias_atraso(c, fin) > 30], key=saldo_real)
    mor = sum(saldo_real(c) for c in morosos)
    for c in morosos:
        s_ = saldo_real(c)
        if (mor - s_) / tot < objetivo - 0.0015:
            continue
        f = fin - timedelta(days=R.randint(3, 12))
        for kk in sorted(c.impagas):
            pagar(c, kk, f)
        mor -= s_
        c.impagas, c.sticky, c.estado = [], 0, "VIGENTE"
        if mor / tot <= objetivo + 0.0015:
            break
    # último ajuste: cura el crédito que deja la mora más cerca del objetivo
    resto = [c for c in cs if c.impagas and dias_atraso(c, fin) > 30]
    if resto and abs(mor / tot - objetivo) > 0.0015:
        c = min(resto, key=lambda c: abs((mor - saldo_real(c)) / tot - objetivo))
        if abs((mor - saldo_real(c)) / tot - objetivo) < abs(mor / tot - objetivo):
            for kk in sorted(c.impagas):
                pagar(c, kk, fin - timedelta(days=R.randint(3, 12)))
            c.impagas, c.sticky, c.estado = [], 0, "VIGENTE"


def _ajustar_devoluciones_rosa(rosa, exped, devol):
    """Ventana A: últimos 60 expedientes hasta el 31-oct con 12 devueltos; ventana B: 60 desde el 1-nov con 6."""
    mios = sorted([e for e in exped if e[2] == rosa.id and e[7] == "APROBADO"], key=lambda e: e[5])
    a = [e for e in mios if e[5] <= date(2026, 10, 31)][-60:]
    b = [e for e in mios if e[5] >= date(2026, 11, 1)][:60]
    ids = {e[0] for e in a + b}
    devol[:] = [d for d in devol if d[0] not in ids]
    nb = round(0.10 * len(b))
    for ventana, n in ((a, 12), (b, nb)):
        for e in R.sample(ventana, min(n, len(ventana))):
            devol.append([e[0], R.choice(["DOC_INCOMPLETA", "FLUJO_CAJA", "VERIFICACION_DOMICILIO"]),
                          e[5] + timedelta(days=1)])
    rosa.ventanas = (len(a), 12, len(b), nb)


# ----------------------------------------------------------------------------- indicadores
INDICADORES = [
    ("COLOCACION", "Colocación verificada", "COMERCIAL", "Suma de desembolsos verificados del mes", "PEN", True),
    ("NRO_DESEMBOLSOS", "Número de desembolsos", "COMERCIAL", "Conteo de créditos desembolsados", "CONTEO", True),
    ("RENOVACIONES", "Renovaciones", "COMERCIAL", "Créditos tipo RENOVACION del mes", "CONTEO", True),
    ("RENOVABLES", "Clientes renovables", "COMERCIAL", "Clientes con ≥70% de cuotas pagadas y sin atraso", "CONTEO", True),
    ("TASA_RENOVACION", "Tasa de renovación", "COMERCIAL", "RENOVACIONES / RENOVABLES", "PCT", True),
    ("CLIENTES_NUEVOS", "Clientes nuevos", "COMERCIAL", "Créditos tipo NUEVO del mes", "CONTEO", True),
    ("SALDO_CARTERA", "Saldo de cartera", "CARTERA", "Saldo capital al cierre", "PEN", True),
    ("NRO_CLIENTES", "Clientes en cartera", "CARTERA", "Clientes con saldo al cierre", "CONTEO", True),
    ("MORA_30", "Mora > 30 días", "CARTERA", "Saldo con más de 30 días de atraso / saldo total", "PCT", False),
    ("RECUPERADOS", "Clientes recuperados", "GESTION", "Créditos que salen de mora >30 con pago efectivo", "CONTEO", True),
    ("EXPEDIENTES", "Expedientes presentados", "OPERACION", "Expedientes presentados en el mes", "CONTEO", True),
    ("TASA_DEVOLUCION", "Tasa de devolución", "OPERACION", "Expedientes con devolución / presentados", "PCT", False),
    ("TIEMPO_CICLO", "Tiempo de ciclo", "OPERACION", "Días promedio de presentación a desembolso", "DIAS", False),
    ("SATISFACCION", "Satisfacción del cliente", "GESTION", "Promedio de encuestas (1 a 5)", "PUNTAJE", True),
    ("CAPSULAS", "Cápsulas completadas", "APRENDIZAJE", "Cápsulas de aprendizaje aprobadas", "CONTEO", True),
    ("PRACTICAS", "Prácticas compartidas", "COLABORACION", "Buenas prácticas publicadas y validadas", "CONTEO", True),
]


def calcular_kpis(core, analistas, agencias):
    cr = pd.DataFrame([(c.id, c.analista, c.agencia, c.fecha, c.monto, c.tipo_op) for c in core["creditos"].values()],
                      columns=["id", "an", "ag", "fecha", "monto", "tipo"])
    cr["p"] = cr.fecha.map(lambda d: d.year * 100 + d.month)
    sal = pd.DataFrame(core["saldos"], columns=["cred", "p", "an", "saldo", "dias", "rep"])
    ex = pd.DataFrame(core["exped"], columns=["id", "nro", "an", "ag", "cred", "pres", "res", "resultado"])
    ex["p"] = ex.pres.map(lambda d: d.year * 100 + d.month)
    dev_ids = {d[0] for d in core["devol"]}
    ex["dev"] = ex.id.isin(dev_ids)
    ex["ciclo"] = [(r - p).days if c else np.nan for r, p, c in zip(ex.res, ex.pres, ex.cred)]
    enc = pd.DataFrame(core["encuestas"], columns=["an", "cred", "punt", "fecha"])
    enc["p"] = enc.fecha.map(lambda d: d.year * 100 + d.month)
    pg = pd.DataFrame(core["pagos"], columns=["id", "uid", "cred", "k", "monto", "tipo", "dias", "fecha"])
    pg["p"] = pg.fecha.map(lambda d: d.year * 100 + d.month)
    ag_de = {a.id: a.agencia for a in analistas}

    vals = {}
    per = list(per_range(KPI_INI, PER_ACTUAL))
    g = cr[cr.p >= KPI_INI].groupby(["an", "p"])
    for (an, p), d in g:
        vals[(an, p, "COLOCACION")] = d.monto.sum()
        vals[(an, p, "NRO_DESEMBOLSOS")] = len(d)
        vals[(an, p, "RENOVACIONES")] = (d.tipo == "RENOVACION").sum()
        vals[(an, p, "CLIENTES_NUEVOS")] = (d.tipo == "NUEVO").sum()
    for (an, p), v in core["renov"].items():
        if p >= KPI_INI:
            vals[(an, p, "RENOVABLES")] = v
            r = vals.get((an, p, "RENOVACIONES"), 0)
            vals[(an, p, "TASA_RENOVACION")] = min(1.0, r / v) if v else None
    for (an, p), d in sal.groupby(["an", "p"]):
        s = d.saldo.sum()
        vals[(an, p, "SALDO_CARTERA")] = s
        vals[(an, p, "NRO_CLIENTES")] = len(d)
        vals[(an, p, "MORA_30")] = d[d.dias > 30].saldo.sum() / s if s else None
    # recuperados: >30 días el mes anterior y ≤30 este mes, con pago EFECTIVO en el mes
    s30 = sal[sal.dias > 30][["cred", "p", "an"]]
    ef = set(zip(pg[pg.tipo == "EFECTIVO"].cred, pg[pg.tipo == "EFECTIVO"].p))
    sal_idx = {(c, p): d for c, p, d in zip(sal.cred, sal.p, sal.dias)}
    rec = defaultdict(int)
    for c, p, an in s30.itertuples(index=False):
        q = per_add(p, 1)
        if sal_idx.get((c, q), 0) <= 30 and (c, q) in ef and q <= CIERRE:
            rec[(an, q)] += 1
    for (an, p), d in ex[ex.p >= KPI_INI].groupby(["an", "p"]):
        vals[(an, p, "EXPEDIENTES")] = len(d)
        vals[(an, p, "TASA_DEVOLUCION")] = d.dev.mean()
        vals[(an, p, "TIEMPO_CICLO")] = d.ciclo.mean()
    for (an, p), d in enc[enc.p >= KPI_INI].groupby(["an", "p"]):
        vals[(an, p, "SATISFACCION")] = round(d.punt.mean(), 2)
    for a in analistas:
        for p in per:
            if p <= CIERRE:
                vals[(a.id, p, "RECUPERADOS")] = rec.get((a.id, p), 0)
                vals[(a.id, p, "CAPSULAS")] = int(NP.poisson(0.8)) if p >= 202606 else 0
                vals[(a.id, p, "PRACTICAS")] = int(R.random() < 0.25) if p >= 202606 else 0
    rosa = next(a for a in analistas if a.persona == "rosa")
    vals[(rosa.id, 202611, "CAPSULAS")], vals[(rosa.id, 202611, "PRACTICAS")] = 2, 1
    vals[(rosa.id, 202611, "SATISFACCION")] = 4.6

    df = pd.DataFrame([(an, p, i, float(v)) for (an, p, i), v in vals.items() if v is not None and not pd.isna(v)],
                      columns=["an", "p", "ind", "valor"])
    df["ag"] = df.an.map(ag_de)
    df["ref"] = df.groupby(["ag", "p", "ind"]).valor.transform("mean")
    return df


# ----------------------------------------------------------------------------- app: metas, misiones, puntos
NIVELES = [("BRONCE", 1, 0, 999, ["Catálogo base", "Cápsulas de aprendizaje"]),
           ("PLATA", 2, 1000, 1499, ["Cápsulas certificadas", "Reconocimiento en Mi Agencia"]),
           ("ORO", 3, 1500, 2499, ["Prioridad en capacitaciones", "Canjes familiares"]),
           ("PLATINO", 4, 2500, 2999, ["Certificación externa", "Día de bienestar"]),
           ("DIAMANTE", 5, 3000, None, ["Rol de mentor", "Programa de líderes", "Reconocimiento de Gerencia"])]
REGLA_META = {"segura": {"pct_grupo": 0.90, "prob": [0.85, 0.95], "puntos": 200, "bono": 0},
              "retadora": {"pct_grupo": 1.10, "prob": [0.65, 0.80], "puntos": 600, "bono_pct": 0.0086},
              "ambiciosa": {"pct_grupo": 1.30, "prob": [0.30, 0.50], "extra_pct": 0.00357, "puntos_extra": 280,
                            "tramos": {"T85": 0.30, "T95": 0.60, "T100": 1.0}, "pago_no_llega": 0.90},
              "mora_max": 0.06, "ajuste_jefatura_max": 0.10, "compromiso_dia_max": 10,
              "confirmacion_horas": 48, "puntos_recuperado": 40,
              # puntos por cada renovación y nuevo desembolso, y lo que suma a la meta cada cliente recuperado
              # (los edita Gerencia en su mantenedor: postgres/meta/reglas/parametros_metas.sql)
              "puntos_renovacion": 15, "puntos_nuevo": 25, "monto_recuperado": 3000}
# Colaboración (respuesta del buzón de dudas que a un colega le ayudó) y aprendizaje (cursos): solo puntos
REGLA_DESARROLLO = {"colaboracion": {"puntos_util": 40, "tope_mes": 8, "tope_mismo_colega_mes": 2},
                    "aprendizaje": {"puntos_minicurso": 20, "puntos_curso": 60, "tope_mes": 6}}
MISIONES = [  # codigo, nombre, indicador, puntos, ventana, recursos, evidencias, relevancia
    ("CALIDAD_EXPEDIENTES", "Calidad de expedientes", "TASA_DEVOLUCION", 250, 45,
     {"checklist": "Checklist de expediente v3", "acompanamiento": "Jefe de créditos"},
     ["CHECKLIST", "INDICADOR_SISTEMA"], 1.2),
    ("CAPSULA_COBRANZA", "Cápsula: cobranza preventiva", "CAPSULAS", 60, 15,
     {"capsula": "Cobranza preventiva y reprogramación responsable"}, ["CERTIFICADO"], 0.8),
    ("RECUPERACION_MORA", "Recuperación responsable de mora", "MORA_30", 300, 60,
     {"lista": "Clientes con 31-90 días", "guion": "Guion de visita"}, ["INDICADOR_SISTEMA"], 1.3),
    ("RENOVACIONES", "Renovación de clientes buenos", "TASA_RENOVACION", 200, 30,
     {"ruta": "Mi Ruta de renovables"}, ["INDICADOR_SISTEMA"], 1.0),
    ("MENTORIA_PAR", "Mentoría entre pares", "PRACTICAS", 150, 30,
     {"formato": "Ficha de buena práctica"}, ["ARCHIVO"], 0.7),
]
# Catálogo de premios (sin nivel mínimo: se canjea sin restricciones de nivel). Los canjes usan los ids 3, 8 y 10.
RECOMPENSAS = [("Curso certificado de finanzas", "FORMACION", 1200, 350, None, 9,
                "Especialización en análisis de microfinanzas.", True),
               ("Mentoría con gerente regional", "MENTORIA", 600, 0, None, 16,
                "Sesión 1 a 1 de crecimiento y línea de carrera.", True),
               ("Reconocimiento público de Gerencia", "RECONOCIMIENTO", 300, 0, None, 22,
                "Mención oficial en boletín y reunión mensual.", True),
               ("Almuerzo familiar", "EXPERIENCIA", 750, 180, None, 8,
                "Vale de consumo hasta S/ 180 en restaurantes aliados.", True),
               ("Medio día libre", "TIEMPO_LIBRE", 900, 0, None, 14,
                "Coordina tu turno libre con tu jefatura directa.", True),
               ("Día de bienestar", "TIEMPO_LIBRE", 1800, 0, None, 5,
                "Día libre completo + acceso a circuito spa aliado.", True),
               ("Certificación externa en riesgos", "FORMACION", 1500, 900, None, 5, None, False),
               ("Entradas de cine x2", "EXPERIENCIA", 250, 40, None, 10,
                "Válido cualquier día en salas Cineplanet.", True),
               ("Programa de líderes", "FORMACION", 2000, 1500, None, 31, None, False),
               ("Kit de campo (mochila + power bank)", "EXPERIENCIA", 400, 120, None, 12,
                "Equipamiento impermeable para visitas en ruta.", True)]


def construir_app(T, agencias, analistas, staff, jefes, kpi, core, calib):
    kv = {(a, p, i): v for a, p, i, v in kpi[["an", "p", "ind", "valor"]].itertuples(index=False)}
    an_by = {a.id: a for a in analistas}
    rosa = next(a for a in analistas if a.persona == "rosa")
    raul = next(a for a in analistas if a.persona == "raul")
    diego = next(a for a in analistas if a.persona == "diego")
    viru = next(i for i, a in agencias.items() if a["code"] == 9)
    martin, carlos = jefes[viru]

    # reglas versionadas
    T["inc.regla_version"] += [
        (1, "MI_META", 1, json.dumps(REGLA_META), PROG_INI, None, staff["gerencia"], ts(date(2026, 5, 20))),
        (2, "NIVELES", 1, json.dumps({n: [a, b] for n, _, a, b, _ in NIVELES}), PROG_INI, None, staff["rrhh"],
         ts(date(2026, 5, 20))),
        (3, "MISION_PUNTOS", 1, json.dumps({m[0]: m[3] for m in MISIONES}), PROG_INI, None, staff["gerencia"],
         ts(date(2026, 5, 20))),
        (4, "COYUNTURA_PESOS", 1, json.dumps({"normal": {"colocacion": 1.0, "reprogramacion": 0.2, "cobranza": 0.5,
                                                         "retencion": 0.2},
                                              "coyuntura": {"colocacion": 0.3, "reprogramacion": 1.0, "cobranza": 1.0,
                                                            "retencion": 1.0}}),
         PROG_INI, None, staff["gerencia"], ts(date(2026, 5, 20)))]
    for n, o, a, b, ben in NIVELES:
        T["inc.nivel_def"].append((n, o, a, b, json.dumps(ben, ensure_ascii=False)))
    for i, (nom, cat, pts, soles, nv, stock, desc, activa) in enumerate(RECOMPENSAS, 1):
        R.randint(5, 40)  # el stock era aleatorio: se consume igual para no mover la secuencia de la semilla
        T["inc.recompensa"].append((i, nom, cat, pts, soles, nv, stock, activa, desc))
    T["meta.modelo_version"] += [
        (1, "REGLAS_GRUPO", "r1.0", "PRODUCCION", json.dumps({"descripcion": "Segura 90%, Retadora 110%, Ambiciosa 130% del grupo"}), ts(date(2026, 5, 25))),
        (2, "LGBM_CUANTILES", "r2.0-sombra", "SOMBRA", json.dumps({"pinball_p50": None, "nota": "entrenamiento pendiente"}), None),
        (3, "OPTIMIZADOR", "cpsat-1.0", "PRODUCCION", json.dumps({"solver": "OR-Tools CP-SAT"}), ts(date(2026, 5, 25))),
        (4, "SHOCK", "analogos-1.0", "PRODUCCION", json.dumps({"fuente": "SBS C-1207/C-1223"}), ts(date(2026, 11, 20)))]
    for (mid, (cod, nom, ind, pts, ven, rec, evi, rel)) in enumerate(MISIONES, 1):
        T["mis.mision_tipo"].append((mid, cod, nom, ind, f"Misión {nom.lower()}", json.dumps(rec, ensure_ascii=False),
                                     json.dumps(evi), pts, ven, 30 if cod == "RECUPERACION_MORA" else 0, rel, True))
    T["mis.mision_dependencia"].append((3, 2))     # recuperación requiere la cápsula de cobranza
    mt = {m[0]: i for i, m in enumerate(MISIONES, 1)}

    # grupos comparables y metas por ciclo
    def antig(a, p):
        y = (per_ini(p) - a.ingreso).days / 365
        return "<1" if y < 1 else "1-3" if y < 3 else "3-5" if y < 5 else "5+"

    ciclos, gid = {}, 0
    puntos = []          # (analista, periodo, origen, origen_id, puntos, estado, disponible, regla)
    alertas = []
    pres_id = 0
    liq_id = 0
    for p in per_range(PROG_INI, PER_PROPUESTA):
        grupos = defaultdict(list)
        hist = {}
        for a in analistas:
            ult = min(per_add(p, -1), CIERRE)
            qs = list(per_range(per_add(ult, -5), ult))
            # colocación desestacionalizada con el índice SBS de créditos nuevos
            h = [kv.get((a.id, q, "COLOCACION"), 0.0) / calib["idx"][q] for q in qs]
            hist[a.id] = h
            key = (agencias[a.agencia]["ztipo"], "AGRO" if a.segmento == "AGRO" else a.segmento, antig(a, p))
            grupos[key].append(np.mean(h))
        gids = {}
        for key, v in grupos.items():
            gid += 1
            gids[key] = gid
            T["org.grupo_comparable"].append((gid, p, *key, round(float(np.mean(v)), 2), 1.0))
        for aid, ag in agencias.items():
            cid = len(ciclos) + 1
            ans = [a for a in analistas if a.agencia == aid]
            ofertas = {}
            for a in ans:
                key = (ag["ztipo"], "AGRO" if a.segmento == "AGRO" else a.segmento, antig(a, p))
                T["org.analista_grupo"].append((a.id, p, gids[key]))
                h = np.array(hist[a.id])
                prom_g = float(np.mean(grupos[key]))
                f_est = calib["idx"][p] * (calib["agro_idx"][p] if a.agro > 0.3 else 1.0)
                base = (0.5 * prom_g + 0.5 * float(h.mean())) * f_est   # ancla de grupo + propio (R1)
                mu = float(h.mean()) * f_est
                sd = max(float(h.std()) * f_est, 0.15 * mu, 1.0)
                lb = r1000(0.75 * float(np.mean(h[-3:])) * f_est)
                nd = NormalDist(mu, sd)

                def en_banda(monto, lo, hi):          # RN-01: probabilidad dentro de la banda del nivel
                    pr_ = 1 - nd.cdf(monto)
                    if pr_ > hi:
                        monto = nd.inv_cdf(1 - hi)
                    elif pr_ < lo:
                        monto = nd.inv_cdf(1 - lo)
                    return r1000(monto)

                seg_ = max(en_banda(0.90 * base, 0.85, 0.95), lb)
                ret = max(en_banda(1.10 * base, 0.65, 0.80), seg_ + 5000)
                amb = max(en_banda(1.30 * base, 0.30, 0.50), ret + 10000)
                moras = [kv.get((a.id, q, "MORA_30")) for q in qs[-3:]]
                moras = [m for m in moras if m is not None]
                mora_max = round(max(0.05, (np.mean(moras) if moras else 0.05) * 1.2 + 0.005), 4)
                if a is rosa and p in GUION_ROSA:       # historial guionado (ver GUION_ROSA)
                    col = kv.get((a.id, p, "COLOCACION"), 0.0)
                    res_ = GUION_ROSA[p]
                    if res_ == "RET":
                        seg_, ret = r1000(col * 0.80), math.floor(col * 0.97 / 1000) * 1000.0
                    elif res_ == "SEG":
                        seg_, ret = math.floor(col * 0.92 / 1000) * 1000.0, math.ceil(col * 1.08 / 1000) * 1000.0
                    else:
                        seg_ = math.ceil(col * 1.03 / 1000) * 1000.0
                        ret = r1000(seg_ * 1.15)
                    amb, lb = r1000(ret * 1.27), min(lb, seg_)
                    mora_p = kv.get((a.id, p, "MORA_30"), 0.0) or 0.0
                    mora_max = round(max(mora_max, mora_p + 0.01), 4)
                if a is rosa and p == 202611:
                    seg_, ret, amb, lb = 80000.0, 100000.0, 125000.0, 78000.0
                if a is rosa and p == 202612:
                    seg_, ret, amb, lb = 85000.0, 110000.0, 140000.0, 80000.0
                prob = lambda m: round(1 - ncdf((m - mu) / sd), 4)
                pr = [prob(seg_), prob(ret), prob(amb)]
                if a is rosa and p == 202612:
                    pr = [0.91, 0.72, 0.37]
                bono = r50(REGLA_META["retadora"]["bono_pct"] * ret)
                extra = r50(REGLA_META["ambiciosa"]["extra_pct"] * amb)
                if a is rosa and p == 202612:
                    bono, extra = 950.0, 500.0
                ofertas[a.id] = dict(seg=seg_, ret=ret, amb=amb, lb=lb, pr=pr, bono=bono, extra=extra, mu=mu, sd=sd,
                                     mora_max=mora_max)
            meta_ag = r1000(sum(o["ret"] for o in ofertas.values()) * 0.97 / 10) * 10
            if aid == viru and p in (202612, PER_PROPUESTA):
                meta_ag = 1050000.0
                if p == PER_PROPUESTA:   # 9 de 10 aprobadas cubren 980.000; Raúl propone 100.000
                    otros = [x for x in ans if x is not raul]
                    tot = sum(ofertas[x.id]["ret"] for x in otros)
                    for x in otros:
                        o = ofertas[x.id]
                        f = 980000 / tot
                        o["ret"], o["seg"], o["amb"] = r1000(o["ret"] * f), r1000(o["seg"] * f), r1000(o["amb"] * f)
                    ofertas[otros[0].id]["ret"] += 980000 - sum(ofertas[x.id]["ret"] for x in otros)
                    ofertas[raul.id].update(ret=100000.0, seg=82000.0, amb=125000.0)
                    for x in ans:
                        ofertas[x.id]["lb"] = min(ofertas[x.id]["lb"], ofertas[x.id]["seg"])
            estado = ("LIQUIDADO" if p <= CIERRE else "PUBLICADO" if p == PER_ACTUAL else
                      ("EN_REVISION" if aid == viru else "PROPUESTO"))
            # presupuesto
            pres_id += 1
            comprometidos = set()
            if p <= PER_ACTUAL:
                for a in ans:
                    o = ofertas[a.id]
                    p85 = 1 - ncdf((0.85 * o["amb"] - o["mu"]) / o["sd"])
                    if (a is rosa and p == 202612) or (a is not rosa and (p != 202612 or aid != viru) and p85 > 0.5 and R.random() < 0.55):
                        comprometidos.add(a.id)
            maximo = sum(ofertas[a.id]["bono"] + (ofertas[a.id]["extra"] if a.id in comprometidos else 0) for a in ans)
            asignado = max(10000.0, float(math.ceil(maximo / 500) * 500)) if (aid == viru and p == 202612) else float(math.ceil(maximo * 1.05 / 500) * 500)
            ejecutado = 0.0
            T["inc.presupuesto"].append([pres_id, aid, p, "BONO", asignado, 0.0, 0.0])
            T["meta.ciclo"].append([cid, aid, p, meta_ag, REGLA_META["mora_max"] + 0.012 if ag["ztipo"] == "RURAL" else 0.042 + 0.01,
                                    pres_id, 1, estado, None])
            ciclos[(aid, p)] = cid
            jefe = jefes[aid][0]
            f_prop = per_fin(per_add(p, -1)) - timedelta(days=5)
            # ofertas + aprobaciones
            for a in ans:
                o = ofertas[a.id]
                ids = {}
                for nivel, monto, prb in (("SEGURA", o["seg"], o["pr"][0]), ("RETADORA", o["ret"], o["pr"][1]),
                                          ("AMBICIOSA", o["amb"], o["pr"][2])):
                    oid = uid()
                    ids[nivel] = oid
                    bono = 0.0 if nivel == "SEGURA" else (o["bono"] if nivel == "RETADORA" else o["bono"] + o["extra"])
                    pts = {"SEGURA": 200, "RETADORA": 600, "AMBICIOSA": 880}[nivel]
                    vigente = monto
                    if p <= PER_ACTUAL and nivel == "RETADORA" and R.random() < 0.12 and a not in (rosa, raul):
                        aj = R.choice([-0.08, -0.05, 0.05, 0.07])
                        vigente = max(r1000(monto * (1 + aj)), o["lb"])
                        T["meta.aprobacion"].append((uid(), "OFERTA", oid, "REVISION", jefe, "JEFATURA", "AJUSTADO",
                                                     json.dumps({"monto": monto}), json.dumps({"monto": vigente}),
                                                     round(vigente / monto - 1, 4),
                                                     R.choice(["Cosecha retrasada en su zona", "Clientes grandes por renovar",
                                                               "Licencia programada 5 días", "Nueva feria en su ruta"]),
                                                     ts(f_prop + timedelta(days=1))))
                    elif not (p == PER_PROPUESTA and a is raul) and p <= PER_PROPUESTA and not (
                            p == PER_PROPUESTA and aid != viru):
                        T["meta.aprobacion"].append((uid(), "OFERTA", oid, "REVISION", jefe, "JEFATURA", "APROBADO",
                                                     None, None, None, None, ts(f_prop + timedelta(days=1))))
                    perc = {"p10": round(o["mu"] - 1.2816 * o["sd"]), "p50": round(o["mu"]),
                            "p90": round(o["mu"] + 1.2816 * o["sd"])}
                    T["meta.oferta"].append((oid, cid, a.id, nivel, monto, vigente, o["mora_max"], prb,
                                             o["lb"], bono, pts, json.dumps(perc), 1, 1))
                    factores = _factores(a, o, kv, p)
                    for k, (f, vt, ef) in enumerate(factores, 1):
                        T["meta.oferta_factor"].append((oid, k, f, vt, ef))
                    o[nivel] = vigente
                o["ids"] = ids
            if p <= PER_ACTUAL:
                T["meta.aprobacion"].append((uid(), "CICLO", str(cid), "APROBACION", staff["gerencia"], "GERENCIA",
                                             "APROBADO", None, json.dumps({"meta_agencia": meta_ag}), None, None,
                                             ts(per_fin(per_add(p, -1)) - timedelta(days=1))))
            # compromisos
            for a in ans:
                if a.id not in comprometidos:
                    continue
                o = ofertas[a.id]
                d = per_ini(p) + timedelta(days=R.randint(1, 8))
                if a is rosa and p == 202612:
                    d = date(2026, 12, 4)
                rechazo = p <= CIERRE and kv.get((a.id, per_add(p, -1), "MORA_30"), 0) > 0.055 and R.random() < 0.5
                T["meta.compromiso_ambiciosa"].append((uid(), o["ids"]["AMBICIOSA"], a.id, ts(d, 9),
                                                       "RECHAZADO" if rechazo else "CONFIRMADO", jefe,
                                                       ts(d + timedelta(days=1), 11),
                                                       "Mora proyectada sobre el límite" if rechazo else None))
                if rechazo:
                    comprometidos.discard(a.id)
            # liquidación de ciclos cerrados
            if p <= CIERRE:
                liq_id += 1
                T["meta.liquidacion"].append((liq_id, cid, 1, "EXPORTADA", ts(per_fin(p) + timedelta(days=3))))
                for a in ans:
                    o = ofertas[a.id]
                    col = kv.get((a.id, p, "COLOCACION"), 0.0)
                    mora = kv.get((a.id, p, "MORA_30"), 0.0)
                    bloq_alerta = False
                    if a is diego and p == 202611:
                        bloq_alerta = True
                        alertas.append((uid(), a.id, None, "REFINANCIACION_ATIPICA",
                                        "Crecimiento de 45% con alza de mora de 6% a 9,5% en tres meses", "PENDIENTE",
                                        ts(date(2026, 11, 28)), None, None))
                    res = liquidar(col, mora, o["mora_max"], o["SEGURA"], o["RETADORA"], o["AMBICIOSA"],
                                   a.id in comprometidos, bloq_alerta, o["bono"], o["extra"])
                    T["meta.liquidacion_detalle"].append((liq_id, a.id, col, round(mora, 4), *res))
                    ejecutado += res[5]
                    fliq = per_fin(p) + timedelta(days=5)
                    if res[6] > 0:
                        org = "META_RETADORA" if res[1] else "META_SEGURA"
                        base_pts = 600 if res[1] else 200
                        puntos.append((a.id, p, org, f"LIQ:{liq_id}", base_pts, fliq))
                        if res[6] > base_pts:
                            puntos.append((a.id, p, "META_TRAMO", f"LIQ:{liq_id}", res[6] - base_pts, fliq))
                    if not res[4]:
                        rec = int(kv.get((a.id, p, "RECUPERADOS"), 0))
                        if rec:
                            puntos.append((a.id, p, "RECUPERACION", f"REC:{p}", 40 * rec, fliq))
                    if res[7] == "RN-11":
                        T["meta.plan_acompanamiento"].append((uid(), a.id, cid, json.dumps(
                            ["Acompañamiento en campo 2 días", "Revisión semanal de ruta", "Cápsula de prospección"],
                            ensure_ascii=False), per_fin(p) + timedelta(days=30), jefe, ts(per_fin(p) + timedelta(days=4))))
                T["meta.aprobacion"].append((uid(), "LIQUIDACION", str(liq_id), "REVISION", jefe, "JEFATURA", "APROBADO",
                                             None, None, None, None, ts(per_fin(p) + timedelta(days=2))))
                T["meta.aprobacion"].append((uid(), "LIQUIDACION", str(liq_id), "APROBACION", staff["rrhh"], "RRHH",
                                             "APROBADO", None, None, None, None, ts(per_fin(p) + timedelta(days=4))))
                T["inc.presupuesto"][-1][6] = round(ejecutado, 2)
            elif p == PER_ACTUAL:
                T["inc.presupuesto"][-1][5] = round(maximo, 2)
                # avance diario de diciembre
                crs = [c for c in core["creditos"].values() if c.agencia == aid and c.fecha >= date(2026, 12, 1)]
                for a in ans:
                    mios = sorted([c for c in crs if c.analista == a.id], key=lambda c: c.fecha)
                    acum, j = 0.0, 0
                    for d in range(1, CORTE.day + 1):
                        f = date(2026, 12, d)
                        while j < len(mios) and mios[j].fecha <= f:
                            acum += mios[j].monto
                            j += 1
                        T["meta.avance_diario"].append((a.id, cid, f, acum, kv.get((a.id, 202611, "MORA_30")), 0))
            if aid == viru and p == PER_PROPUESTA:
                pass

    # misiones (desde el piloto)
    misiones_hist(T, analistas, kv, jefes, puntos, mt, rosa, carlos)
    # puntos de Rosa: 2.340 en los 12 meses a noviembre
    _cuadrar_rosa(puntos, rosa, T, mt, carlos)
    for i, (a, p, org, oid, pts, disp) in enumerate(puntos, 1):
        T["inc.libro_puntos"].append((i, f"{org}:{oid}:{a}", a, p, org, oid, pts, "VALIDADO", disp,
                                      3 if org == "MISION" else 1, ts(disp)))
    # niveles
    pts_df = pd.DataFrame(puntos, columns=["an", "p", "org", "oid", "pts", "disp"])
    for a in analistas:
        racha = 0
        for p in per_range(PROG_INI, CIERRE):
            win = [q for q in per_range(per_add(p, -11), p)]
            tot = int(pts_df[(pts_df.an == a.id) & (pts_df.p.isin(win)) & (pts_df.pts > 0)].pts.sum())
            ok = ((pts_df.an == a.id) & (pts_df.p == p) & (pts_df.org == "META_RETADORA")).any()
            racha = racha + 1 if ok else 0
            nivel = next(n for n, _, lo, hi, _ in reversed(NIVELES) if tot >= lo)
            T["inc.nivel_analista"].append((a.id, p, tot, nivel, False, racha, "SIN"))
    # canjes
    nid = len(T["inc.libro_puntos"])
    for a in analistas:
        saldo = int(pts_df[pts_df.an == a.id].pts.sum())
        if saldo > 900 and R.random() < 0.5:
            rid = R.choice([3, 8, 10])
            nid += 1
            costo = RECOMPENSAS[rid - 1][2]
            T["inc.libro_puntos"].append((nid, f"CANJE:{a.id}:{rid}", a.id, CIERRE, "CANJE", str(rid), -costo,
                                          "VALIDADO", date(2026, 12, 2), None, ts(date(2026, 12, 2))))
            T["inc.canje"].append((uid(), a.id, rid, None, nid, "ENTREGADO", ts(date(2026, 12, 2))))
    T["core.alerta_calidad"] += alertas
    return dict(ciclos=ciclos, rosa=rosa, raul=raul, diego=diego, viru=viru, martin=martin, carlos=carlos, kv=kv)


# Rosa (jun-oct 2026): Retadora, no llega, Retadora, solo Segura, no llega -> 1.400 pts + nov 600 + misiones/recuperación
GUION_ROSA = {202606: "RET", 202607: "NADA", 202608: "RET", 202609: "SEG", 202610: "NADA"}


def _factores(a, o, kv, p):
    q = per_add(p, -1)
    ren = kv.get((a.id, q, "RENOVABLES"), 0)
    mora = kv.get((a.id, q, "MORA_30"), 0) or 0
    fs = [("Clientes por renovar", f"{int(ren)} clientes", round(ren * 0.55 * 3500 if a.segmento == "MICRO" else ren * 6000, -2)),
          ("Promedio de colocación últimos 6 meses", f"S/ {o['mu']:,.0f}", round(o["mu"] * 0.1, -2)),
          ("Mora de su cartera", f"{mora * 100:.1f}%", -round(max(0, mora - 0.04) * 400000, -2))]
    if a.agro > 0.3:
        fs.append(("Estacionalidad agrícola (SBS: % agro de créditos nuevos)", "temporada", 21000.0 if p % 100 in (9, 10, 11, 12) else -8000.0))
    if a.segmento == "AGRO" or a.agro > 0.3:
        fs.append(("Zona rural", "Valle / sierra", -9000.0))
    return fs[:5]


def liquidar(col, mora, mora_max, seg, ret, amb, comp, alerta, bono_ret, extra):
    """Devuelve (cumple_segura, cumple_retadora, comprometido, tramo, bloqueado, bono, puntos, regla)."""
    cs, cr = col >= seg, col >= ret
    tramo = "NINGUNO"
    r = col / amb if amb else 0
    if cr:
        tramo = "T100" if r >= 1 else "T95" if r >= 0.95 else "T85" if r >= 0.85 else "NINGUNO"
    if alerta or (cs and mora > mora_max):
        return (cs, cr, comp, tramo, True, 0.0, 0, "RN-07")
    if not cs:
        return (False, False, comp, "NINGUNO", False, 0.0, 0, "RN-11")
    if not cr:
        return (True, False, comp, "NINGUNO", False, 0.0, 200, "RN-02")
    frac = {"NINGUNO": 0, "T85": 0.30, "T95": 0.60, "T100": 1.0}[tramo]
    pts = 600 + round(280 * frac)
    if comp:
        if tramo == "NINGUNO":
            return (True, True, True, tramo, False, round(0.9 * bono_ret, 2), pts, "RN-04")
        return (True, True, True, tramo, False, bono_ret + frac * extra, pts, "RN-03")
    return (True, True, False, tramo, False, bono_ret, pts, "RN-05" if tramo != "NINGUNO" else "RN-02")


def misiones_hist(T, analistas, kv, jefes, puntos, mt, rosa, carlos):
    activas = {}
    for p in per_range(PROG_INI, PER_ACTUAL):
        q = per_add(p, -1)
        for a in analistas:
            if a is rosa or activas.get(a.id, 0) >= p:
                continue
            brechas = []
            dev = kv.get((a.id, q, "TASA_DEVOLUCION"))
            mora = kv.get((a.id, q, "MORA_30"))
            tren = kv.get((a.id, q, "TASA_RENOVACION"))
            if dev is not None and dev > 0.16:
                brechas.append(("CALIDAD_EXPEDIENTES", dev, max(0.08, dev * 0.6), (dev - 0.16) / 0.16))
            if mora is not None and mora > 0.065:
                tipo = "RECUPERACION_MORA" if kv.get((a.id, q, "CAPSULAS"), 0) else "CAPSULA_COBRANZA"
                brechas.append((tipo, mora, mora * 0.8 if tipo == "RECUPERACION_MORA" else 1, (mora - 0.065) / 0.065))
            if tren is not None and tren < 0.45:
                brechas.append(("RENOVACIONES", tren, 0.6, (0.45 - tren) / 0.45))
            if not brechas and R.random() < 0.15:
                brechas.append(("MENTORIA_PAR", 0, 1, 0.2))
            if not brechas:
                continue
            cod, lb, obj, grav = max(brechas, key=lambda b: b[3] * MISIONES[mt[b[0]] - 1][7])
            m = MISIONES[mt[cod] - 1]
            ini = per_ini(p) + timedelta(days=R.randint(1, 5))
            fin = ini + timedelta(days=m[4])
            pf = fin.year * 100 + fin.month
            activas[a.id] = pf
            resultado = kv.get((a.id, pf, m[2]))
            if cod == "CAPSULA_COBRANZA":
                resultado = float(R.random() < 0.8)
            if cod == "MENTORIA_PAR":
                resultado = float(R.random() < 0.7)
            mejor = MISIONES[mt[cod] - 1][2] not in ("TASA_DEVOLUCION", "MORA_30")
            if pf > CIERRE or fin > CORTE:
                estado = "EN_CURSO"
            elif resultado is None:
                estado = "NO_CUMPLIDA"
            else:
                cumple = resultado >= obj if mejor else resultado <= obj
                estado = "CUMPLIDA" if cumple else "NO_CUMPLIDA"
            jefe = jefes[a.agencia][-1]
            asid = uid()
            prio = round(min(grav, 2) * m[7] * 0.8, 4)
            T["mis.mision_asignacion"].append((asid, mt[cod], a.id, round(lb, 4), round(obj, 4), prio, ini, fin, estado,
                                               "SISTEMA", jefe, ts(ini), 3,
                                               None if resultado is None or estado == "EN_CURSO" else round(resultado, 4)))
            if estado in ("CUMPLIDA", "NO_CUMPLIDA"):
                ev = uid()
                T["mis.evidencia"].append((ev, asid, R.choice(m[6]), f"s3://integra-evidencias/{asid}/{ev}.pdf",
                                           hashlib.sha256(ev.encode()).hexdigest(), f"Evidencia de {m[1].lower()}",
                                           a.id, ts(fin)))
                rechazada = estado == "CUMPLIDA" and R.random() < 0.06
                dec = "APROBADA" if estado == "CUMPLIDA" and not rechazada else "RECHAZADA"
                motivo = ("Cumple objetivo con volumen comparable y fuente verificada" if dec == "APROBADA" else
                          "Evidencia no permite verificar el periodo" if rechazada else "No alcanzó el objetivo en la ventana")
                T["mis.validacion"].append((uid(), asid, jefe, dec, motivo, ts(fin + timedelta(days=2))))
                if dec == "APROBADA":
                    disp = fin + timedelta(days=2 + (30 if cod == "RECUPERACION_MORA" else 0))
                    puntos.append((a.id, pf, "MISION", asid, m[3], disp))


def _cuadrar_rosa(puntos, rosa, T, mt, carlos):
    # misión de calidad de expedientes de Rosa (Demo WOW): pendiente de validación
    na, da, nb, db = rosa.ventanas
    asid = uid()
    T["mis.mision_asignacion"].append((asid, mt["CALIDAD_EXPEDIENTES"], rosa.id, round(da / na, 4), 0.10, 1.44,
                                       date(2026, 11, 1), date(2026, 12, 15), "EN_VALIDACION", "SISTEMA", carlos,
                                       ts(date(2026, 11, 1), 8), 3, round(db / nb, 4)))
    for tipo, desc in (("CHECKLIST", f"Checklist de expediente v3 aplicado en {nb} expedientes"),
                       ("INDICADOR_SISTEMA", f"{db} devueltos de {nb} expedientes comparables (antes {da} de {na})")):
        ev = uid()
        T["mis.evidencia"].append((ev, asid, tipo, f"s3://integra-evidencias/{asid}/{ev}.pdf",
                                   hashlib.sha256(ev.encode()).hexdigest(), desc, rosa.id, ts(date(2026, 12, 16), 17)))
    rosa.mision_calidad = asid
    win = set(per_range(per_add(CIERRE, -11), CIERRE))
    tot = sum(x[4] for x in puntos if x[0] == rosa.id and x[1] in win and x[4] > 0)
    falta = 2340 - tot
    p = 202607
    while falta != 0:
        if falta < 0:
            idx = max((i for i, x in enumerate(puntos) if x[0] == rosa.id and x[4] > 0 and x[1] in win
                       and x[2] in ("RECUPERACION", "META_TRAMO", "META_SEGURA")),
                      default=None, key=lambda i: puntos[i][4])
            if idx is None:
                break
            x = puntos[idx]
            nuevo = max(0, x[4] + falta)
            falta += x[4] - nuevo
            puntos[idx] = (*x[:4], nuevo, x[5])
            continue
        cod = "MENTORIA_PAR" if falta <= 150 else "RENOVACIONES" if falta <= 200 else "CALIDAD_EXPEDIENTES"
        pts = min(falta, MISIONES[mt[cod] - 1][3])
        ini = per_ini(p) + timedelta(days=3)
        fin = ini + timedelta(days=25)
        asid = uid()
        T["mis.mision_asignacion"].append((asid, mt[cod], rosa.id, 0.5, 0.6, 0.8, ini, fin, "CUMPLIDA", "SISTEMA",
                                           carlos, ts(ini), 3, 0.62))
        ev = uid()
        T["mis.evidencia"].append((ev, asid, "INDICADOR_SISTEMA", None, hashlib.sha256(ev.encode()).hexdigest(),
                                   "Indicador verificado por el sistema", rosa.id, ts(fin)))
        T["mis.validacion"].append((uid(), asid, carlos, "APROBADA", "Cumple objetivo verificado", ts(fin + timedelta(days=1))))
        puntos.append((rosa.id, fin.year * 100 + fin.month, "MISION", asid, pts, fin + timedelta(days=1)))
        falta -= pts
        p = per_add(p, 1) if p < 202610 else 202607
    puntos[:] = [x for x in puntos if x[4] != 0]


# ----------------------------------------------------------------------------- coyuntura e informes
def construir_coyuntura(T, cur, agencias, analistas, core, ctx, sector_id):
    cur.execute(f"""select s.periodo_id, s.total * d.pct / 100, s.mora_pct
                    from ref.sbs_situacion s join ref.sbs_departamento d
                      on d.periodo_id = s.periodo_id and d.empresa = s.empresa and d.departamento = 'La Libertad'
                    where s.empresa = '{EMPRESA}' order by 1""")
    ser = {p: (float(c), float(m)) for p, c, m in cur.fetchall()}
    eventos = [(1, "Niño Costero 2017", date(2017, 1, 15), date(2017, 5, 31), 201612, 201704),
               (2, "COVID-19 2020", date(2020, 3, 16), date(2020, 6, 30), 202002, 202006),
               (3, "Ciclón Yaku 2023", date(2023, 3, 7), date(2023, 4, 30), 202302, 202305)]
    AMORT = 20  # meses promedio de amortización de cartera (supuesto documentado)
    resumen = {}
    for aid_, nom, fi, ff, pa, pb in eventos:
        T["coy.evento_analogo"].append((aid_, nom, fi, ff))
        if pa not in ser or pb not in ser:
            continue
        pre = per_add(pa, -5)
        n = _dist(pa, pb)
        trend = (ser[pa][0] / ser[pre][0]) ** (1 / 5) - 1 if pre in ser else 0.01
        s0 = ser[pa][0]
        a_ = s0 / AMORT
        flujo_trend = a_ + s0 * trend
        flujo_shock = a_ + (ser[pb][0] - s0) / n
        caida = max(0.0, 1 - flujo_shock / flujo_trend)
        alza = max(0.0, max(ser[q][1] for q in per_range(pa, pb) if q in ser) - ser[pa][1])
        resumen[nom] = (round(caida, 4), round(alza, 4))
        T["coy.factor_shock"].append((aid_, "TODAS", sector_id["TOTAL"], round(caida, 4), round(alza, 4)))
    # señales (simulación para la demo)
    viru = ctx["viru"]
    zona_viru = viru
    T["coy.senal_externa"] += [
        (1, "SIMULADO_ENFEN", "ALERTA_NINO", zona_viru, "La Libertad", date(2026, 12, 8), None, "ALERTA",
         None, json.dumps({"nota": "Señal ficticia para la demo; en producción: comunicado oficial ENFEN"})),
        (2, "SIMULADO_SENAMHI", "LLUVIA", zona_viru, "La Libertad", date(2026, 12, 9), 38.5, "ALTA", None,
         json.dumps({"unidad": "mm/24h", "nota": "simulado"})),
        (3, "CORE", "ATRASO_PAGOS", zona_viru, "La Libertad", date(2026, 12, 10), 0.18, "ALTA", None,
         json.dumps({"descripcion": "Pagos agrícolas con atraso +18% vs. semana previa", "nota": "simulado"}))]
    ev = uid()
    T["coy.evento"].append((ev, "El Niño costero 2026-2027 (simulación)", 1, date(2026, 12, 8), date(2027, 3, 31),
                            "PROPUESTO", 4, json.dumps({"senales": [1, 2, 3], "analogo": "Niño Costero 2017",
                                                         "factor_sbs": resumen.get("Niño Costero 2017")}),
                            ts(date(2026, 12, 10), 7)))
    for s in (1, 2, 3):
        T["coy.evento_senal"].append((ev, s))
    T["coy.evento_agencia"].append((ev, viru, round(851000 / 1050000, 4), 1050000.0, 851000.0, 3))
    rosa = ctx["rosa"]
    cl = core["clientes"]
    for a in [x for x in analistas if x.agencia == viru]:
        mios = [c for c in core["creditos"].values() if c.analista == a.id and c.estado in ("VIGENTE", "VENCIDO")
                and cl[c.cliente][7] == "AGRICULTURA"]
        vistos, unicos = set(), []
        for c in sorted(mios, key=lambda c: -c.riesgo):
            if c.cliente not in vistos:
                vistos.add(c.cliente)
                unicos.append(c)
        mios = unicos[:12]
        for c in mios:
            sc = round(min(0.99, 0.25 + 0.2 * c.riesgo), 4)
            T["coy.cliente_priorizado"].append((ev, a.id, c.cliente, sc, "REPROGRAMAR" if sc > 0.6 else
                                                "COBRANZA_PREVENTIVA" if sc > 0.4 else "CONTACTO"))
    return ev, resumen


def construir_informes(T, analistas, ctx, kpi):
    kv = ctx["kv"]
    viru = ctx["viru"]
    rosa, martin = ctx["rosa"], ctx["martin"]
    nombre_ind = {i[0]: i[1] for i in INDICADORES}
    for a in [x for x in analistas if x.agencia == viru]:
        for p in (202610, 202611):
            q = per_add(p, -1)
            t = {i: kv.get((a.id, p, i)) for i in nombre_ind}
            ant = {i: kv.get((a.id, q, i)) for i in nombre_ind}
            ofer = [x for x in T["meta.oferta"] if x[2] == a.id and x[3] == "RETADORA"
                    and x[1] == ctx["ciclos"][(viru, p)]][0]
            meta = ofer[5]
            agsat = kpi[(kpi.an == a.id) & (kpi.p == p) & (kpi.ind == "SATISFACCION")].ref
            tabla = {
                "T1": ("COLOCACION", t["COLOCACION"] or 0), "T2": ("META_RETADORA", meta),
                "T3": ("CUMPLIMIENTO", round((t["COLOCACION"] or 0) / meta * 100)),
                "T4": ("MORA_30", round((t["MORA_30"] or 0) * 100, 1)),
                "T5": ("MORA_30_ANT", round((ant["MORA_30"] or 0) * 100, 1)),
                "T6": ("RENOVACIONES", int(t["RENOVACIONES"] or 0)), "T7": ("RENOVABLES", int(t["RENOVABLES"] or 0)),
                "T8": ("CLIENTES_NUEVOS", int(t["CLIENTES_NUEVOS"] or 0)),
                "T9": ("TASA_DEVOLUCION", round((t["TASA_DEVOLUCION"] or 0) * 100)),
                "T10": ("TASA_DEVOLUCION_ANT", round((ant["TASA_DEVOLUCION"] or 0) * 100)),
                "T11": ("SATISFACCION", t["SATISFACCION"] or 0),
                "_agencia_satisfaccion": round(float(agsat.iloc[0]), 1) if len(agsat) else None,
                "_capsulas": t["CAPSULAS"], "_practicas": t["PRACTICAS"]}
            fmt = lambda k: (f"S/ {tabla[k][1]:,.0f}".replace(",", ".") if k in ("T1", "T2") else
                             f"{tabla[k][1]}%" if k in ("T3", "T9", "T10") else
                             f"{tabla[k][1]:.1f}%".replace(".", ",") if k in ("T4", "T5") else
                             f"{tabla[k][1]:.1f}".replace(".", ",") if k == "T11" else str(tabla[k][1]))
            cumple = tabla["T3"][1] >= 100
            contenido = {
                "resumen": f"En el mes colocaste {fmt('T1')} [T1] frente a una meta Retadora de {fmt('T2')} [T2], "
                           f"es decir {fmt('T3')} [T3] de cumplimiento.",
                "fortalezas": [f"La mora de tu cartera fue {fmt('T4')} [T4]; el mes anterior era {fmt('T5')} [T5].",
                               f"Renovaste {fmt('T6')} [T6] de {fmt('T7')} [T7] clientes renovables y sumaste "
                               f"{fmt('T8')} [T8] clientes nuevos."],
                "para_atender": [f"La tasa de devolución de expedientes fue {fmt('T9')} [T9] (antes {fmt('T10')} [T10])."],
                "sugerencias": ["Mantener el checklist de expediente antes de presentar.",
                                "Priorizar en Mi Ruta a los clientes renovables que aún no visitas."
                                if cumple else "Revisar con tu jefatura el plan de visitas de la próxima semana."],
                "satisfaccion": f"Tus clientes te calificaron con {fmt('T11')} [T11] sobre 5."}
            iid = uid()
            final = a is rosa and p == 202611
            estado = "APROBADO" if final else ("PUBLICADO" if p == 202610 else "BORRADOR")
            T["inf.informe"].append((iid, a.id, p, json.dumps(tabla, ensure_ascii=False), estado,
                                     martin if estado != "BORRADOR" else None,
                                     ts(date(2026, 12, 3)) if estado != "BORRADOR" else None))
            cifras = [(k, fmt(k)) for k in ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "T10", "T11"]]
            T["inf.informe_version"].append((iid, 1, "LLM" if a is rosa else "PLANTILLA_REGLAS",
                                             "llm-institucional (simulado)" if a is rosa else None,
                                             "Redacta en español simple, 4 secciones, solo cifras de la tabla citadas por id",
                                             json.dumps(contenido, ensure_ascii=False), 11, 11, json.dumps([]),
                                             None, ts(date(2026, 12, 2), 8)))
            for k, (tid, txt) in enumerate(cifras, 1):
                T["inf.informe_cifra"].append((iid, 1, k, txt, tabla[tid][0] if tabla[tid][0] in nombre_ind else None,
                                               tabla[tid][1], True))
            if final:
                c2 = dict(contenido)
                c2["sugerencias"] = ["Seguir aplicando el checklist: la mejora en devoluciones es visible.",
                                     c2["sugerencias"][1]]
                T["inf.informe_version"].append((iid, 2, "EDICION_HUMANA", None, None,
                                                 json.dumps(c2, ensure_ascii=False), 11, 11, json.dumps([]), martin,
                                                 ts(date(2026, 12, 3), 10)))
                for k, (tid, txt) in enumerate(cifras, 1):
                    T["inf.informe_cifra"].append((iid, 2, k, txt, tabla[tid][0] if tabla[tid][0] in nombre_ind else None,
                                                   tabla[tid][1], True))
                T["meta.aprobacion"].append((uid(), "INFORME", iid, "APROBACION", martin, "JEFATURA", "APROBADO",
                                             None, None, None, None, ts(date(2026, 12, 3), 10)))


# ----------------------------------------------------------------------------- perfilado del analista
# Reglas que leen las funciones de postgres/kpi/perfil_analista.sql. Se guardan en inc.regla_version y se
# pueden cambiar en vivo (PUT /api/perfil/parametros/:codigo): ninguna función SQL tiene estos valores fijos.
# "supuestos" marca los valores estimados; el resto es dato real de la Caja.
PERFIL_CATEGORIAS = {
    "JUNIOR": {"orden": 1, "antiguedad_anios": [0, 2], "saldo": [500000, 1000000], "clientes": [80, 150],
               "meta_crecimiento_mensual": 10000, "mora_max": 0.06,
               "formacion": {"tipo": "Capacitación obligatoria", "indicador": "CAPSULAS", "minimo": 6},
               "fuga": {"nivel_tipico": "ALTO", "motivo": "Aún no bonifica", "senal_clave": "meses_sin_bono",
                        "multiplicador": 2},
               "costo_salida": {"nivel": "BAJO", "factor": 1},
               "supuestos": ["antiguedad_anios", "saldo", "clientes", "mora_max"]},
    "SENIOR": {"orden": 2, "antiguedad_anios": [2, 5], "saldo": [2000000, 2000000], "clientes": [200, 200],
               "meta_crecimiento_mensual": 25000, "mora_max": 0.05,
               "formacion": {"tipo": "Capacitación por áreas", "indicador": "CAPSULAS", "minimo": 3},
               "fuga": {"nivel_tipico": "ALTO", "motivo": "La competencia lo busca", "senal_clave": "competencia_zona",
                        "multiplicador": 2},
               "costo_salida": {"nivel": "ALTO", "factor": 2},
               "supuestos": ["antiguedad_anios", "mora_max"]},
    "MASTER": {"orden": 3, "antiguedad_anios": [5, None], "saldo": [3000000, 4000000], "clientes": [250, 300],
               "meta_crecimiento_mensual": 40000, "mora_max": 0.04,
               "formacion": {"tipo": "Mentor de juniors", "indicador": "PRACTICAS", "minimo": 2},
               "fuga": {"nivel_tipico": "MEDIO", "motivo": "Cartera saturada", "senal_clave": "saturacion",
                        "multiplicador": 2},
               "costo_salida": {"nivel": "MUY_ALTO", "factor": 3},
               "supuestos": ["antiguedad_anios", "saldo", "clientes", "mora_max", "formacion"]},
}
# Métricas de cada dimensión: el número es el peso dentro de la dimensión y el signo la dirección
# (+ mayor es mejor, − menor es mejor). Señales de fuga: valor → 0..1 entre "desde" y "hasta".
PERFIL_PONDERACION = {
    "ventanas": {"reciente_meses": 3, "base_meses": 6, "senales_dias": 90, "historia_meses": 12, "compromiso_meses": 6},
    "cartera": {"tipos_credito_personal": ["CONSUMO"], "creditos_para_recurrente": 2},
    "calidad": {"mora_dias": {"temprana": 8, "mora": 30, "dura": 90},
                "operaciones_refinanciadas": ["REFINANCIADO", "REPROGRAMADO"]},
    "productividad": {"nivel_meta": "RETADORA"},
    "cancelacion_anticipada": {"dias_antes_vencimiento": 30},
    "competencia": {"tipos": ["CAPTACION_ANALISTAS", "TASA_PROMOCIONAL", "NUEVA_AGENCIA", "CAMPANA"]},
    "desempeno": {
        "productividad": {"peso": 0.30, "metricas": {"cumplimiento_meta": 1, "cumplimiento_crecimiento": 1,
                                                    "desembolsos": 1, "clientes_nuevos": 1, "tasa_renovacion": 1}},
        "calidad": {"peso": 0.30, "metricas": {"mora_vs_max": -1, "mora_dura": -1, "provision_pct": -1,
                                              "refinanciado_pct": -1, "tasa_devolucion": -1}},
        "cartera": {"peso": 0.20, "metricas": {"uso_capacidad": 1, "recurrentes_pct": 1, "antiguedad_clientes": 1}},
        "compromiso": {"peso": 0.20, "metricas": {"formacion_vs_minimo": 1, "misiones_cumplidas": 1, "puntos_12m": 1,
                                                 "reconocimientos": 1}},
    },
    "fuga": {
        "senales": {
            "caida_colocacion": {"peso": 0.20, "desde": 0, "hasta": 0.30},
            "caida_visitas": {"peso": 0.15, "desde": 0, "hasta": 0.30},
            "caida_expedientes": {"peso": 0.10, "desde": 0, "hasta": 0.30},
            "ausencias_no_programadas": {"peso": 0.10, "desde": 2, "hasta": 8},
            "cancelaciones_anticipadas": {"peso": 0.10, "desde": 0.02, "hasta": 0.08},
            "meses_sin_bono": {"peso": 0.15, "desde": 0, "hasta": 3},
            "competencia_zona": {"peso": 0.10, "desde": 0, "hasta": 3},
            "saturacion": {"peso": 0.05, "desde": 0.8, "hasta": 1.0},
            "estancamiento": {"peso": 0.05, "desde": 0, "hasta": 2},
        },
        "umbrales": {"BAJO": 0, "MEDIO": 0.30, "ALTO": 0.50},   # nivel = el umbral más alto alcanzado
        "motivos_max": 3,
    },
}
# Tasas de provisión por días de atraso (Res. SBS 11356-2008, créditos MYPE/consumo sin garantía).
PROVISION_SBS = {"tramos": [{"hasta": 8, "categoria": "NOR", "tasa": 0.01},
                            {"hasta": 30, "categoria": "CPP", "tasa": 0.05},
                            {"hasta": 60, "categoria": "DEF", "tasa": 0.25},
                            {"hasta": 120, "categoria": "DUD", "tasa": 0.60},
                            {"hasta": None, "categoria": "PER", "tasa": 1.00}]}

# Parámetros de la simulación del perfilado. Usa su propia semilla para no mover las cifras del resto de la
# demo (personajes, metas, puntos), que dependen de la secuencia de R y NP.
SINT_PERFIL = {
    "semilla": SEED + 101,
    "edad_al_ingresar": (22, 32),
    "reingreso": {"prob": 0.30, "salida_hasta": date(2021, 6, 30), "dias_minimos_antes": 365,
                  "dias_fuera": (180, 400), "motivos": ["Pasó a la competencia", "Motivos personales", "Estudios"]},
    "ascenso": {"demora_dias": (0, 150), "prob_tardio": 0.20, "demora_tardia_dias": (365, 900)},
    "anios_ausencias": (2024, 2026),
    "vacaciones": {"bloques": 2, "dias": 15, "aviso_dias": (30, 75)},
    "imprevistas": {"por_anio": 2.5, "prob_medico": 0.4, "permiso_dias": (1, 3), "medico_dias": (1, 5),
                    "aviso_dias": (0, 1)},
    "fuga": {"analistas": 6, "desde": 202609, "base_meses": 6, "permisos_extra": (2, 5), "permiso_dias": (1, 2),
             "vacaciones_repentinas_dias": 5, "visitas_factor": {202609: 0.75, 202610: 0.60, 202611: 0.50},
             "captacion_intensidad": 3},
    "visitas": {"evaluacion_dias_antes": (2, 10), "prob_cobranza": 0.8, "dias_atraso_cobranza": 8,
                "seguimiento_mes": 10, "prospeccion_mes": 14},
    "competencia": {"prob_mes": 0.12, "intensidad": (1, 2),
                    "tipos": {"TASA_PROMOCIONAL": 0.40, "CAMPANA": 0.35, "NUEVA_AGENCIA": 0.10,
                              "CAPTACION_ANALISTAS": 0.15},
                    "entidades": ["Caja competidora A", "Caja competidora B", "Financiera C",
                                  "Banco de microfinanzas D"],
                    "detalle": {"TASA_PROMOCIONAL": "Tasa promocional para clientes MYPE",
                                "CAMPANA": "Campaña de crédito con visitas puerta a puerta",
                                "NUEVA_AGENCIA": "Abrió una oficina en la zona",
                                "CAPTACION_ANALISTAS": "Ofrece mejor sueldo fijo a analistas con cartera"}},
    "reconocimiento": {"vs_agencia": 1.15, "prob_jefatura": 0.30, "prob_cliente": 0.02, "prob_pares": 0.02,
                       "prob_gerencia": 0.25, "niveles_gerencia": ["PLATINO", "DIAMANTE"], "dias_despues": (1, 5)},
    "reprogramacion": {"dias_atraso": (9, 60), "prob": 0.06, "riesgo": (0.5, 2.0)},
    # prepagos sin renovación: el cliente cancela antes de tiempo y no vuelve (se lo lleva la competencia)
    "anticipadas": {"semilla_extra": 1, "prob_mes": 0.004, "prob_mes_fuga": 0.07, "dias_antes_vencimiento": 45},
    "aprobada_en": datetime(2026, 11, 25, 10, 0, tzinfo=TZ),
}


def elegir_fuga(core, analistas) -> set:
    """Analistas 'en riesgo de fuga': los de mayor caída de colocación reciente frente a su base (sin los
    personajes de la demo). Las demás señales (prepagos, visitas, permisos, competencia) cuentan esa historia."""
    f = SINT_PERFIL["fuga"]
    col = defaultdict(float)
    for c in core["creditos"].values():
        col[(c.analista, c.fecha.year * 100 + c.fecha.month)] += c.monto
    rec_m = list(per_range(f["desde"], CIERRE))
    base_m = list(per_range(per_add(f["desde"], -f["base_meses"]), per_add(f["desde"], -1)))
    caida = {}
    for a in analistas:
        base = sum(col[(a.id, p)] for p in base_m) / len(base_m)
        if not a.persona and base:
            caida[a.id] = sum(col[(a.id, p)] for p in rec_m) / len(rec_m) / base
    return set(sorted(caida, key=caida.get)[:f["analistas"]])


def anticipar_cancelaciones(core, analistas, fuga):
    """Prepagos sin renovación. Se aplica al core antes de calcular los KPIs para que saldos, pagos e
    indicadores queden consistentes. No toca a los personajes ni al último pago (caso de pago duplicado)."""
    S, an = SINT_PERFIL["anticipadas"], {a.id: a for a in analistas}
    rp = random.Random(SINT_PERFIL["semilla"] + S["semilla_extra"])
    cred, pagos = core["creditos"], core["pagos"]
    renovados = {c.origen for c in cred.values() if c.origen}
    intocable = pagos[-1][2]
    saldo_ant = {(c, p): s for c, p, _a, s, _d, _r in core["saldos"]}
    corte = {}
    for c, p, a, s, d, _r in sorted(core["saldos"], key=lambda x: (x[1], x[0])):
        if c in corte or d or an[a].persona or c in renovados or c == intocable or p > CIERRE:
            continue
        prob = S["prob_mes_fuga"] if (a in fuga and p >= SINT_PERFIL["fuga"]["desde"]) else S["prob_mes"]
        k = cred[c]
        if k.cuotas[-1][0] - per_fin(p) > timedelta(days=S["dias_antes_vencimiento"]) and rp.random() < prob:
            corte[c] = (p, per_ini(p) + timedelta(days=rp.randint(0, (per_fin(p) - per_ini(p)).days)),
                        saldo_ant.get((c, per_add(p, -1)), s))
    if not corte:
        return 0
    nuevos = [x for x in pagos if not (x[2] in corte and x[7] >= corte[x[2]][1])]
    for c, (p, f, s) in corte.items():
        k = cred[c]
        nuevos.insert(-1, (str(uuid.UUID(int=rp.getrandbits(128), version=4)), f"PAG-{k.nro}-ANT", c, None,
                           round(s, 2), "EFECTIVO", 0, f))
        k.estado = "CANCELADO"
    core["pagos"][:] = nuevos
    core["saldos"][:] = [x for x in core["saldos"] if not (x[0] in corte and x[1] >= corte[x[0]][0])]
    return len(corte)


def construir_perfilado(T, analistas, staff, jefes, kpi, core, fuga):
    """Datos para el perfilado: trayectoria, edad, ausencias, visitas, competencia, reconocimientos y
    reprogramaciones, coherentes con los analistas en riesgo de fuga (elegir_fuga)."""
    S = SINT_PERFIL
    rp = random.Random(S["semilla"])
    npp = np.random.default_rng(S["semilla"])

    def uidp() -> str:
        return str(uuid.UUID(int=rp.getrandbits(128), version=4))

    def dia_habil(p: int) -> date:
        ini, fin = per_ini(p), per_fin(p)
        while True:
            d = ini + timedelta(days=rp.randint(0, (fin - ini).days))
            if d.weekday() < 6:
                return d

    def anios(d: date, n: int) -> date:
        return d.replace(year=d.year + n) if not (d.month == 2 and d.day == 29) else date(d.year + n, 2, 28)

    # reglas versionadas del perfilado (vigentes desde el primer periodo con indicadores)
    sig = max(r[0] for r in T["inc.regla_version"]) + 1
    for k, (cod, par, quien) in enumerate([("PERFIL_CATEGORIAS", PERFIL_CATEGORIAS, staff["rrhh"]),
                                           ("PERFIL_PONDERACION", PERFIL_PONDERACION, staff["rrhh"]),
                                           ("PROVISION_SBS", PROVISION_SBS, staff["riesgos"])]):
        T["inc.regla_version"].append((sig + k, cod, 1, json.dumps(par, ensure_ascii=False), KPI_INI, None, quien,
                                       S["aprobada_en"]))
    # puntos de desarrollo (colaboración en el buzón de dudas y cursos): los lee postgres/inc/desarrollo.sql
    T["inc.regla_version"].append((sig + 3, "DESARROLLO", 1, json.dumps(REGLA_DESARROLLO), PROG_INI, None,
                                   staff["gerencia"], S["aprobada_en"]))

    f = S["fuga"]
    col = kpi[kpi.ind == "COLOCACION"]

    # trayectoria, categoría (según PERFIL_CATEGORIAS) y fecha de nacimiento
    cortes = sorted(((v["orden"], c, v["antiguedad_anios"][0]) for c, v in PERFIL_CATEGORIAS.items()))
    an_by = {a.id: a for a in analistas}
    filas = []
    for u, aid, ing, _cat, seg, jefe in T["org.analista"]:
        a = an_by[u]
        ev = [(ing, "INGRESO", "Ingreso como analista")]
        fuera = 0
        r = S["reingreso"]
        tope = r["salida_hasta"] - timedelta(days=r["dias_minimos_antes"])
        if not a.persona and ing < tope and rp.random() < r["prob"]:
            sal = ing + timedelta(days=r["dias_minimos_antes"] + rp.randint(0, (tope - ing).days))
            fuera = rp.randint(*r["dias_fuera"])
            ev += [(sal, "SALIDA", rp.choice(r["motivos"])),
                   (sal + timedelta(days=fuera), "REINGRESO", "Reingreso a la Caja")]
        # ascensos al cumplir la antigüedad de cada categoría (sin contar el tiempo fuera), a veces tarde
        asc, previo, anios_previos = [], ing + timedelta(days=fuera), cortes[0][2]
        for _o, c, desde_anios in cortes[1:]:
            a_ = S["ascenso"]
            demora = rp.randint(*(a_["demora_tardia_dias"] if rp.random() < a_["prob_tardio"] else a_["demora_dias"]))
            fecha = anios(previo, desde_anios - anios_previos) + timedelta(days=demora)
            if fecha > CORTE:
                break
            asc.append((fecha, c))
            previo, anios_previos = fecha, desde_anios

        def cat_en(d: date) -> str:
            return max([x for x in asc if x[0] <= d], default=(None, cortes[0][1]))[1]

        ev = [(d, e, cat_en(d), m) for d, e, m in ev] + [(d, "ASCENSO", c, f"Ascenso a {c.lower()}") for d, c in asc]
        ev.sort()
        T["org.analista_trayectoria"] += [(u, d, e, k, m) for d, e, k, m in ev]
        cat = cat_en(CORTE)
        edad = rp.randint(*S["edad_al_ingresar"])
        nac = anios(ing, -edad) - timedelta(days=rp.randint(0, 364))
        filas.append((u, aid, ing, cat, seg, jefe, nac))
    T["org.analista"] = filas

    # ausencias: vacaciones programadas + imprevistos; los de fuga suman permisos repentinos al final
    v, im = S["vacaciones"], S["imprevistas"]
    for a in analistas:
        for y in range(S["anios_ausencias"][0], S["anios_ausencias"][1] + 1):
            for b in range(v["bloques"]):
                mes = rp.randint(1 + b * 12 // v["bloques"], (b + 1) * 12 // v["bloques"])
                d = dia_habil(y * 100 + mes)
                if a.ingreso <= d <= CORTE:
                    T["org.analista_ausencia"].append((a.id, "VACACIONES", d, d + timedelta(days=v["dias"] - 1),
                                                       v["dias"], True, d - timedelta(days=rp.randint(*v["aviso_dias"]))))
            for _ in range(int(npp.poisson(im["por_anio"]))):
                medico = rp.random() < im["prob_medico"]
                n = rp.randint(*(im["medico_dias"] if medico else im["permiso_dias"]))
                d = dia_habil(y * 100 + rp.randint(1, 12))
                if a.ingreso <= d <= CORTE:
                    T["org.analista_ausencia"].append((a.id, "DESCANSO_MEDICO" if medico else "PERMISO", d,
                                                       d + timedelta(days=n - 1), n, False,
                                                       d - timedelta(days=rp.randint(*im["aviso_dias"]))))
        if a.id in fuga:
            meses = list(per_range(f["desde"], CIERRE))
            for _ in range(rp.randint(*f["permisos_extra"])):
                n = rp.randint(*f["permiso_dias"])
                d = dia_habil(rp.choice(meses))
                T["org.analista_ausencia"].append((a.id, "PERMISO", d, d + timedelta(days=n - 1), n, False, d))
            d = dia_habil(rp.choice(meses))
            n = f["vacaciones_repentinas_dias"]
            T["org.analista_ausencia"].append((a.id, "VACACIONES", d, d + timedelta(days=n - 1), n, False,
                                               d - timedelta(days=1)))

    # visitas de campo: evaluación antes de cada desembolso, cobranza de clientes en atraso, seguimiento y prospección
    vs = S["visitas"]
    cred = core["creditos"]
    desemb, atraso, cartera = defaultdict(list), defaultdict(list), defaultdict(list)
    for c in cred.values():
        p = c.fecha.year * 100 + c.fecha.month
        if KPI_INI <= p <= CIERRE:
            desemb[(c.analista, p)].append((c.cliente, c.fecha))
    for cid, p, an, s, dias, _rep in core["saldos"]:
        if s > 0:
            cartera[(an, p)].append(cred[cid].cliente)
            if dias > vs["dias_atraso_cobranza"]:
                atraso[(an, p)].append(cred[cid].cliente)
    n_vis = 0
    for a in analistas:
        for p in per_range(KPI_INI, CIERRE):
            fac = f["visitas_factor"].get(p, 1.0) if a.id in fuga else 1.0
            vis = [(cl, fd - timedelta(days=rp.randint(*vs["evaluacion_dias_antes"])), "EVALUACION")
                   for cl, fd in desemb[(a.id, p)]]
            vis += [(cl, dia_habil(p), "COBRANZA") for cl in atraso[(a.id, p)] if rp.random() < vs["prob_cobranza"] * fac]
            cli = cartera[(a.id, p)]
            if cli:
                vis += [(rp.choice(cli), dia_habil(p), "SEGUIMIENTO")
                        for _ in range(int(npp.poisson(vs["seguimiento_mes"] * fac)))]
            vis += [(None, dia_habil(p), "PROSPECCION") for _ in range(int(npp.poisson(vs["prospeccion_mes"] * fac)))]
            for cl, d, tipo in vis:
                n_vis += 1
                T["core.visita"].append((uidp(), f"VIS-{n_vis:07d}", a.id, cl, d, tipo, 1))

    # competencia por zona; en las zonas de los analistas en fuga hay captación de analistas reciente
    cp = S["competencia"]
    zona_de = {ag[0]: ag[3] for ag in T["org.agencia"]}
    zonas_fuga = {zona_de[a.agencia] for a in analistas if a.id in fuga}
    tipos, pesos = list(cp["tipos"]), list(cp["tipos"].values())
    for z in sorted(set(zona_de.values())):
        for p in per_range(KPI_INI, PER_ACTUAL):
            if rp.random() < cp["prob_mes"]:
                t = rp.choices(tipos, pesos)[0]
                T["org.competencia_zona"].append((z, p, rp.choice(cp["entidades"]), t, rp.randint(*cp["intensidad"]),
                                                  cp["detalle"][t], "JEFATURA"))
        if z in zonas_fuga:
            p = rp.choice(list(per_range(f["desde"], CIERRE)))
            T["org.competencia_zona"].append((z, p, rp.choice(cp["entidades"]), "CAPTACION_ANALISTAS",
                                              f["captacion_intensidad"], cp["detalle"]["CAPTACION_ANALISTAS"],
                                              "JEFATURA"))

    # reconocimientos: jefatura cuando supera a su agencia, gerencia a los niveles altos; nada reciente a los de fuga
    rc = S["reconocimiento"]
    ref = {(an, p): (v_, r_) for an, p, v_, r_ in col[["an", "p", "valor", "ref"]].itertuples(index=False)}
    nivel = {(x[0], x[1]): x[3] for x in T["inc.nivel_analista"]}
    jefe_de = {x[0]: x[5] for x in T["org.analista"]}
    for a in analistas:
        for p in per_range(KPI_INI, CIERRE):
            if a.id in fuga and p >= per_add(f["desde"], -f["base_meses"]):
                continue
            d = per_fin(p) + timedelta(days=rp.randint(*rc["dias_despues"]))
            if d > CORTE:
                continue
            vr = ref.get((a.id, p))
            if vr and vr[1] and vr[0] > rc["vs_agencia"] * vr[1] and rp.random() < rc["prob_jefatura"]:
                T["inc.reconocimiento"].append((a.id, d, "JEFATURA", "Superó la colocación promedio de su agencia",
                                                jefe_de[a.id]))
            if nivel.get((a.id, p)) in rc["niveles_gerencia"] and rp.random() < rc["prob_gerencia"]:
                T["inc.reconocimiento"].append((a.id, d, "GERENCIA", f"Alcanzó el nivel {nivel[(a.id, p)].lower()}",
                                                staff["gerencia"]))
            if rp.random() < rc["prob_cliente"]:
                T["inc.reconocimiento"].append((a.id, d, "CLIENTE", "Felicitación de un cliente", None))
            if rp.random() < rc["prob_pares"]:
                T["inc.reconocimiento"].append((a.id, d, "PARES", "Buena práctica compartida con el equipo", None))

    # reprogramaciones: parte de los créditos que entran en atraso temprano quedan reprogramados desde ese mes
    rg = S["reprogramacion"]
    desde = {}
    for cid, p, an, s, dias, _rep in sorted(core["saldos"], key=lambda x: (x[1], x[0])):
        if cid not in desde and rg["dias_atraso"][0] <= dias <= rg["dias_atraso"][1]:
            riesgo = min(max(an_by[an].riesgo, rg["riesgo"][0]), rg["riesgo"][1])
            if rp.random() < rg["prob"] * riesgo:
                desde[cid] = p
    T["core.saldo_mensual"] = [(c, p, an, s, d, c in desde and p >= desde[c]) for c, p, an, s, d, _r in T["core.saldo_mensual"]]


# ----------------------------------------------------------------------------- carga
COLS = {
    "kpi.periodo": "periodo_id,fecha_ini,fecha_fin,dias_habiles,estado",
    "org.zona": "zona_id,nombre,departamento,provincia,ubigeo,tipo,perfil_agricola",
    "org.sector_economico": "sector_id,codigo,nombre,estacional",
    "org.agencia": "agencia_id,codigo,nombre,zona_id,activa,es_piloto,es_control",
    "org.rol": "rol_id",
    "org.usuario": "usuario_id,codigo_empleado,nombres,apellidos,email,activo,creado_en,clave_hash",
    "org.usuario_rol": "usuario_id,rol_id,agencia_id,vigente_desde,vigente_hasta",
    "org.analista": "analista_id,agencia_id,fecha_ingreso,categoria,segmento_cartera,jefe_id,fecha_nacimiento",
    "org.analista_trayectoria": "analista_id,fecha,evento,categoria,motivo",
    "org.analista_ausencia": "analista_id,tipo,desde,hasta,dias,programada,solicitada_en",
    "org.competencia_zona": "zona_id,periodo_id,entidad,tipo,intensidad,detalle,fuente",
    "org.grupo_comparable": "grupo_id,periodo_id,zona_tipo,segmento_cartera,rango_antiguedad,promedio_colocacion,factor_estacional",
    "org.analista_grupo": "analista_id,periodo_id,grupo_id",
    "aud.lote_carga": "lote_id,fuente,archivo,hash_archivo,filas_ok,filas_rechazo,estado,creado_en",
    "aud.lote_rechazo": "lote_id,fila,motivo,payload",
    "core.producto": "producto_id,codigo,nombre,tipo_credito",
    "core.cliente": "cliente_id,codigo_hash,tipo_persona,sector_id,zona_id,fecha_alta,calificacion_sbs",
    "core.credito": "credito_id,nro_credito,cliente_id,producto_id,agencia_id,analista_origen_id,tipo_operacion,"
                    "credito_origen_id,monto_desembolsado,tasa_tea,nro_cuotas,fecha_desembolso,fecha_vencimiento,"
                    "estado,verificado_core,fuente,lote_id",
    "core.asignacion_cartera": "credito_id,analista_id,desde,hasta,motivo",
    "core.transferencia": "transferencia_id,evento_uid,credito_id,analista_desde,analista_hacia,dias_atraso_al_transferir,fecha_evento,lote_id",
    "core.cuota": "credito_id,nro_cuota,fecha_venc,capital,interes",
    "core.pago": "pago_id,evento_uid,credito_id,nro_cuota,monto,tipo,dias_atraso,fecha_evento,lote_id",
    "core.saldo_mensual": "credito_id,periodo_id,analista_id,saldo_capital,dias_atraso,reprogramado",
    "core.expediente": "expediente_id,evento_uid,analista_id,agencia_id,credito_id,fecha_presentado,fecha_resuelto,resultado,lote_id",
    "core.devolucion": "expediente_id,motivo,fecha",
    "core.encuesta_satisfaccion": "analista_id,credito_id,puntaje,fecha",
    "core.visita": "visita_id,evento_uid,analista_id,cliente_id,fecha,tipo,lote_id",
    "core.alerta_calidad": "alerta_id,analista_id,credito_id,tipo,detalle,estado,creada_en,resuelta_por,resuelta_en",
    "kpi.indicador_def": "indicador_id,nombre,dimension,formula,unidad,mayor_es_mejor",
    "kpi.indicador_valor": "analista_id,periodo_id,indicador_id,valor,referencia_agencia",
    "inc.regla_version": "regla_version_id,codigo,version,parametros,vigente_desde_periodo,vigente_hasta_periodo,aprobada_por,aprobada_en",
    "inc.nivel_def": "nivel,orden,puntos_min,puntos_max,beneficios",
    "inc.recompensa": "recompensa_id,nombre,categoria,costo_puntos,costo_soles,nivel_minimo,stock,activa,descripcion",
    "inc.presupuesto": "presupuesto_id,agencia_id,periodo_id,tipo,monto_asignado,monto_reservado,monto_ejecutado",
    "inc.libro_puntos": "movimiento_id,idempotency_key,analista_id,periodo_id,origen,origen_id,puntos,estado,disponible_desde,regla_version_id,creado_en",
    "inc.nivel_analista": "analista_id,periodo_id,puntos_12m,nivel,congelado,racha_meses,apelacion_estado",
    "inc.canje": "canje_id,analista_id,recompensa_id,presupuesto_id,movimiento_id,estado,creado_en",
    "inc.reconocimiento": "analista_id,fecha,tipo,motivo,otorgado_por",
    "mis.mision_tipo": "mision_tipo_id,codigo,nombre,indicador_id,descripcion,recursos,evidencias_requeridas,puntos_base,ventana_dias,ventana_maduracion_dias,relevancia_estrategica,activa",
    "mis.mision_dependencia": "mision_tipo_id,requiere_tipo_id",
    "mis.mision_asignacion": "asignacion_id,mision_tipo_id,analista_id,linea_base,objetivo,prioridad_score,fecha_inicio,fecha_fin,estado,sugerida_por,confirmada_por,confirmada_en,regla_version_id,resultado",
    "mis.evidencia": "evidencia_id,asignacion_id,tipo,uri_objeto,hash_contenido,descripcion,cargada_por,cargada_en",
    "mis.validacion": "validacion_id,asignacion_id,validador_id,decision,motivo,decidida_en",
    "meta.modelo_version": "modelo_version_id,tipo,version,modo,metricas,entrenado_en",
    "meta.ciclo": "ciclo_id,agencia_id,periodo_id,meta_agencia,mora_max_agencia,presupuesto_id,regla_version_id,estado,coyuntura_evento_id",
    "meta.oferta": "oferta_id,ciclo_id,analista_id,nivel_meta,monto_propuesto,monto_vigente,mora_max,probabilidad,linea_base,bono_soles,puntos,percentiles,modelo_version_id,version",
    "meta.oferta_factor": "oferta_id,orden,factor,valor_texto,efecto_soles",
    "meta.aprobacion": "aprobacion_id,objeto_tipo,objeto_id,etapa,actor_id,rol_id,decision,valor_antes,valor_despues,ajuste_pct,motivo,decidido_en",
    "meta.compromiso_ambiciosa": "compromiso_id,oferta_id,analista_id,solicitado_en,estado,decidido_por,decidido_en,motivo_rechazo",
    "meta.avance_diario": "analista_id,ciclo_id,fecha,colocado_verificado,mora_actual,alertas_pendientes",
    "meta.liquidacion": "liquidacion_id,ciclo_id,regla_version_id,estado,calculada_en",
    "meta.liquidacion_detalle": "liquidacion_id,analista_id,colocado_final,mora_final,cumple_segura,cumple_retadora,comprometido,tramo_ambiciosa,bloqueado_por_calidad,bono_soles,puntos,regla_aplicada",
    "meta.plan_acompanamiento": "plan_id,analista_id,ciclo_id,acciones,fecha_revision,creado_por,creado_en",
    "meta.simulacion": "simulacion_id,analista_id,ciclo_id,entradas,resultado,regla_version_id,creado_en",
    "coy.evento_analogo": "analogo_id,nombre,fecha_ini,fecha_fin",
    "coy.factor_shock": "analogo_id,zona_tipo,sector_id,caida_colocacion,alza_mora",
    "coy.senal_externa": "senal_id,fuente,tipo,zona_id,departamento,fecha,valor,nivel,url,payload",
    "coy.evento": "evento_id,nombre,analogo_id,fecha_inicio,fecha_fin,estado,regla_version_id,evidencia,creado_en",
    "coy.evento_senal": "evento_id,senal_id",
    "coy.evento_agencia": "evento_id,agencia_id,factor_aplicado,meta_antes,meta_despues,ciclos_retorno",
    "coy.cliente_priorizado": "evento_id,analista_id,cliente_id,score_riesgo,accion_sugerida",
    "inf.informe": "informe_id,analista_id,periodo_id,tabla_entrada,estado,aprobado_por,aprobado_en",
    "inf.informe_version": "informe_id,version,origen,modelo_llm,prompt,contenido,cifras_total,cifras_ok,terminos_prohibidos,creado_por,creado_en",
    "inf.informe_cifra": "informe_id,version,orden,texto_cifra,indicador_id,valor_tabla,coincide",
    "aud.bitacora": "actor_id,accion,entidad,entidad_id,antes,despues,ip,ocurrido_en",
}
ORDEN = list(COLS)


def copiar(cur, tabla, filas):
    if not filas:
        return 0
    def cel(v):
        if v is None or (isinstance(v, float) and math.isnan(v)):
            return "\\N"
        if isinstance(v, (bool, np.bool_)):
            return "t" if v else "f"
        if isinstance(v, np.integer):
            return int(v)
        if isinstance(v, (float, np.floating)):
            return int(v) if float(v).is_integer() and abs(v) < 1e15 else round(float(v), 6)
        return v

    buf = io.StringIO()
    w = csv.writer(buf)
    for f in filas:
        w.writerow([cel(v) for v in f])
    buf.seek(0)
    cur.copy_expert(f"COPY {tabla} ({COLS[tabla]}) FROM STDIN WITH (FORMAT csv, NULL '\\N')", buf)
    return len(filas)


def main():
    cx = psycopg2.connect(DSN)
    cur = cx.cursor()
    calib = cargar_calibracion(cur)
    print(f"Calibración SBS hasta {calib['ultimo']}: ticket micro S/ {calib['ticket_micro'][0]:,.0f}, "
          f"pequeña S/ {calib['ticket_peq'][0]:,.0f}, consumo S/ {calib['ticket_cons'][0]:,.0f}")
    T, agencias, analistas, staff, jefes, sector_id, usuarios = construir_org(calib)
    # bcrypt con sal propia por usuario, generado por pgcrypto
    cur.execute("SELECT crypt(%s, gen_salt('bf', 10)) FROM generate_series(1, %s)", (CLAVE_DEMO, len(T["org.usuario"])))
    T["org.usuario"] = [(*u, h) for u, (h,) in zip(T["org.usuario"], cur.fetchall())]

    # calibración del hazard de mora contra la serie real de Caja Trujillo (2 pasadas)
    h = 0.012
    for _ in range(3):
        mora_sim, _ = simular_core(T, agencias, analistas, sector_id, calib, h, guardar=False)
        pers = [p for p in mora_sim if KPI_INI <= p <= CIERRE]
        real = float(np.mean([calib["mora"][p] for p in pers]))
        sim = float(np.mean([mora_sim[p] for p in pers]))
        print(f"  hazard={h:.4f} mora simulada {sim:.2%} vs real {real:.2%}")
        h *= real / sim
        for a in analistas:
            a.pool = []
    mora_sim, core = simular_core(T, agencias, analistas, sector_id, calib, h)
    fuga = elegir_fuga(core, analistas)
    n_ant = anticipar_cancelaciones(core, analistas, fuga)

    lote = 1
    T["aud.lote_carga"].append((1, "SINTETICO", "generar_sintetico.py", f"seed-{SEED}", 0, 0, "OK", ts(CORTE, 6)))
    T["aud.lote_carga"].append((2, "CSV_CORE", "pagos_20261218.csv", "demo-duplicado", 1240, 1, "CON_ERRORES",
                                ts(date(2026, 12, 18), 6)))
    first_pago = core["pagos"][-1]
    T["aud.lote_rechazo"].append((2, 731, "DUPLICADO", json.dumps({"evento_uid": first_pago[1],
                                                                     "nota": "pago duplicado: no suma (idempotencia)"})))
    for c in core["clientes"].values():
        T["core.cliente"].append((c[0], c[1], c[2], c[3], c[4], date(2022, 7, 1), "NOR"))
    primer = {}
    for c in sorted(core["creditos"].values(), key=lambda c: c.fecha):
        primer.setdefault(c.cliente, c.fecha)
    T["core.cliente"] = [(x[0], x[1], x[2], x[3], x[4], primer.get(x[0], x[5]), x[6]) for x in T["core.cliente"]]
    for c in core["creditos"].values():
        T["core.credito"].append((c.id, c.nro, c.cliente, c.producto, c.agencia, c.analista, c.tipo_op, c.origen,
                                  c.monto, c.tea, c.n, c.fecha, c.cuotas[-1][0], c.estado, True, "SINTETICO", lote))
        T["core.asignacion_cartera"].append((c.id, c.analista, c.fecha, None, "ORIGINACION"))
        for k, (fv, cap, it) in enumerate(c.cuotas, 1):
            T["core.cuota"].append((c.id, k, fv, cap, it))
    T["core.pago"] = [(*x, lote) for x in core["pagos"]]
    T["core.saldo_mensual"] = core["saldos"]
    T["core.expediente"] = [(e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7], lote) for e in core["exped"]]
    T["core.devolucion"] = core["devol"]
    T["core.encuesta_satisfaccion"] = core["encuestas"]

    kpi = calcular_kpis(core, analistas, agencias)
    for i in INDICADORES:
        T["kpi.indicador_def"].append(i)
    T["kpi.indicador_valor"] = [(a, p, i, round(v, 4), round(r, 4)) for a, p, i, v, r in
                                kpi[["an", "p", "ind", "valor", "ref"]].itertuples(index=False)]
    ctx = construir_app(T, agencias, analistas, staff, jefes, kpi, core, calib)
    _caso_transferencia(T, core, analistas, ctx)
    ev, resumen = construir_coyuntura(T, cur, agencias, analistas, core, ctx, sector_id)
    construir_informes(T, analistas, ctx, kpi)
    construir_perfilado(T, analistas, staff, jefes, kpi, core, fuga)
    print(f"Perfilado: {len(fuga)} analistas con señales de fuga, {n_ant} prepagos sin renovación, "
          f"{len(T['core.visita']):,d} visitas")
    rosa = ctx["rosa"]
    cdic = ctx["ciclos"][(ctx["viru"], PER_ACTUAL)]
    T["meta.simulacion"].append((uid(), rosa.id, cdic, json.dumps({"renovaciones": 4, "nuevos": 2, "recuperados": 1,
                                                                   "monto_renovacion": 9000, "monto_nuevo": 7000}),
                                 json.dumps({"colocacion": 124800, "pct_ambiciosa": 0.89, "tramo": "T85", "bono": 1100,
                                             "puntos": 724, "nivel": "DIAMANTE", "puntos_12m": 3064,
                                             "probabilidad": 0.5}), 1, ts(CORTE, 9)))
    for x in T["meta.aprobacion"]:
        T["aud.bitacora"].append((x[4], f"{x[3]}_{x[6]}", f"meta.{x[1].lower()}", x[2], x[7], x[8], "10.20.1.15", x[11]))
    T["aud.bitacora"].append((None, "CARGA_RECHAZADA", "core.pago", first_pago[1], None,
                              json.dumps({"motivo": "DUPLICADO"}), None, ts(date(2026, 12, 18), 6)))

    cur.execute("TRUNCATE " + ", ".join(ORDEN) + " RESTART IDENTITY CASCADE")
    total = 0
    for t in ORDEN:
        n = copiar(cur, t, T.get(t, []))
        total += n
        print(f"  {t:30s} {n:9,d}")
    for seq, tabla, col in [("org.zona_zona_id_seq", "org.zona", "zona_id"),
                            ("org.agencia_agencia_id_seq", "org.agencia", "agencia_id"),
                            ("aud.lote_carga_lote_id_seq", "aud.lote_carga", "lote_id"),
                            ("inc.libro_puntos_movimiento_id_seq", "inc.libro_puntos", "movimiento_id"),
                            ("meta.ciclo_ciclo_id_seq", "meta.ciclo", "ciclo_id"),
                            ("inc.presupuesto_presupuesto_id_seq", "inc.presupuesto", "presupuesto_id"),
                            ("inc.regla_version_regla_version_id_seq", "inc.regla_version", "regla_version_id")]:
        cur.execute(f"SELECT setval('{seq}', (SELECT coalesce(max({col}),1) FROM {tabla}))")
    cx.commit()
    print(f"Total {total:,d} filas. Factores de shock SBS: {resumen}")


def _caso_transferencia(T, core, analistas, ctx):
    """Caso adverso: crédito en mora transferido sin pago (no debe contar como recuperación)."""
    sal = [s for s in core["saldos"] if s[1] == 202610 and s[4] > 60]
    elegible = [s for s in sal if s[2] != ctx["rosa"].id and ctx["kv"].get((s[2], 202611, "MORA_30")) is not None]
    if not elegible:
        return
    cred_id, _, desde, _, dias, _ = elegible[0]
    a_desde = next(a for a in analistas if a.id == desde)
    a_hacia = next(a for a in analistas if a.agencia == a_desde.agencia and a.id != desde)
    f = date(2026, 11, 20)
    T["core.transferencia"].append((uid(), f"TRF-{cred_id[:8]}", cred_id, desde, a_hacia.id, dias + 20, f, 1))
    T["core.asignacion_cartera"] = [(c, a, d, f if c == cred_id else h, m) for c, a, d, h, m in T["core.asignacion_cartera"]]
    T["core.asignacion_cartera"].append((cred_id, a_hacia.id, f, None, "TRANSFERENCIA"))
    T["core.alerta_calidad"].append((uid(), desde, cred_id, "TRANSFERENCIA",
                                     "Crédito con más de 60 días transferido sin pago: no cuenta como recuperación",
                                     "PENDIENTE", ts(f, 18), None, None))


if __name__ == "__main__":
    main()
