"""Descarga cuadros del boletín estadístico SBS de Cajas Municipales.
Uso: python etl/descargar_sbs.py  (guarda en data/raw/sbs/<AAAAMM>/<cuadro>.xls)"""
import pathlib, sys, time, requests

MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto",
         "Setiembre", "Octubre", "Noviembre", "Diciembre"]
ABR = ["en", "fe", "ma", "ab", "my", "jn", "jl", "ag", "se", "oc", "no", "di"]
BASE = "https://intranet2.sbs.gob.pe/estadistica/financiera/{y}/{mes}/{c}-{a}{y}.XLS"

# C-1202 personal · C-1207 situación · C-1223 % por departamento · C-1228 tipo×situación
# C-1231 deudores · C-1234 créditos por oficina · C-1256 nuevos créditos por sector
CUADROS_SERIE = ["C-1202", "C-1207", "C-1223", "C-1228", "C-1231", "C-1234", "C-1256"]
CUADROS_SHOCK = ["C-1207", "C-1223", "C-1231"]

OUT = pathlib.Path(__file__).resolve().parents[1] / "data" / "raw" / "sbs"


def periodos(desde, hasta):
    y, m = divmod(desde, 100)
    while y * 100 + m <= hasta:
        yield y, m
        m += 1
        if m > 12:
            y, m = y + 1, 1


def bajar(y, m, c, s):
    dst = OUT / f"{y}{m:02d}" / f"{c}.xls"
    if dst.exists() and dst.stat().st_size > 0:
        return "cache"
    url = BASE.format(y=y, mes=MESES[m - 1], c=c, a=ABR[m - 1])
    r = s.get(url, timeout=40)
    if r.status_code != 200 or not r.content.startswith(b"\xd0\xcf\x11\xe0"):
        return f"falta({r.status_code})"
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_bytes(r.content)
    time.sleep(0.3)
    return "ok"


if __name__ == "__main__":
    s = requests.Session()
    s.headers["User-Agent"] = "Mozilla/5.0 (integra-plus hackathon ETL)"
    trabajos = [(y, m, c) for y, m in periodos(202412, 202611) for c in CUADROS_SERIE]
    # Eventos análogos: Niño Costero 2017 y COVID-19 2020 (más 2023 Yaku)
    for a, b in [(201607, 201712), (201907, 202106), (202301, 202312)]:
        trabajos += [(y, m, c) for y, m in periodos(a, b) for c in CUADROS_SHOCK]
    res = {}
    for y, m, c in trabajos:
        r = bajar(y, m, c, s)
        res.setdefault(r.split("(")[0], []).append(f"{y}{m:02d}/{c}")
    for k, v in res.items():
        print(k, len(v), v[:6] if k != "ok" and k != "cache" else "")
