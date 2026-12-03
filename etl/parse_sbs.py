"""Convierte los .xls del boletín SBS (data/raw/sbs/AAAAMM/*.xls) en tablas ref.* de PostgreSQL.
Uso: python etl/parse_sbs.py   (variables PG* o DSN por defecto del contenedor integra-pg)"""
import io
import os
import pathlib
import re
import warnings

import pandas as pd
import psycopg2

warnings.filterwarnings("ignore")
RAW = pathlib.Path(__file__).resolve().parents[1] / "data" / "raw" / "sbs"
DSN = os.getenv("INTEGRA_DSN", "host=localhost port=5434 dbname=integra user=integra password=integra")


def leer(path):
    try:
        return pd.read_excel(path, header=None, engine="xlrd")
    except UnicodeDecodeError:  # archivos antiguos con nombres de hoja en cp1252
        import xlrd
        wb = xlrd.open_workbook(path, encoding_override="cp1252")
        return pd.read_excel(wb, header=None, engine="xlrd")


def empresa(v):
    s = re.sub(r"\s+", " ", str(v)).strip()
    return s.upper() if s.upper().startswith(("CMAC", "CMCP")) else None


def fila_header(df, texto="Empresa"):
    for i in range(min(12, len(df))):
        if str(df.iat[i, 0]).strip().startswith(texto):
            return i
    raise ValueError("header no encontrado")


def num(v):
    try:
        f = float(v)
        return None if pd.isna(f) else f
    except (TypeError, ValueError):
        return None


def p_situacion(df, per):
    out = []
    for _, r in df.iterrows():
        e = empresa(r[0])
        if e:
            out.append((per, e, num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[6])))
    return out


def p_tipo(df, per):
    h = fila_header(df, "Tipo de cr")
    cols = {j: empresa(df.iat[h, j]) for j in range(2, df.shape[1]) if empresa(df.iat[h, j])}
    tipo, out = None, []
    for i in range(h + 1, len(df)):
        if pd.notna(df.iat[i, 0]):
            tipo = re.sub(r"\s+", " ", str(df.iat[i, 0])).strip()
        sit = df.iat[i, 1]
        if tipo and pd.notna(sit) and not tipo.startswith(("Nota", "TOTAL", "Total", "http", "1/", "2/")):
            for j, e in cols.items():
                out.append((per, e, tipo, re.sub(r"\s+", " ", str(sit)).strip(), num(df.iat[i, j])))
    return out


def p_deudores(df, per):
    h = fila_header(df)
    tipos = {j: re.sub(r"\s+", " ", str(df.iat[h, j])).replace("Deudores", "").strip(" /12")
             for j in range(1, df.shape[1]) if pd.notna(df.iat[h, j])}
    out = []
    for i in range(h + 1, len(df)):
        e = empresa(df.iat[i, 0])
        if e:
            out += [(per, e, t or "Total", int(num(df.iat[i, j]) or 0)) for j, t in tipos.items()]
    return out


def p_personal(df, per):
    out = []
    for _, r in df.iterrows():
        e = empresa(r[0])
        if e:
            out.append((per, e, *[int(num(r[k]) or 0) for k in range(1, 6)]))
    return out


def p_departamento(df, per):
    h = fila_header(df)
    deps = {j: str(df.iat[h, j]).strip() for j in range(1, df.shape[1]) if pd.notna(df.iat[h, j])}
    out = []
    for i in range(h + 1, len(df)):
        e = empresa(df.iat[i, 0])
        if e:
            out += [(per, e, d, num(df.iat[i, j])) for j, d in deps.items() if d.lower() != "total"]
    return out


def p_oficina(df, per):
    df = df.copy()
    for c in range(4):
        df[c] = df[c].ffill()
    out = []
    for i in range(7, len(df)):
        e = empresa(df.iat[i, 0])
        cod = num(df.iat[i, 4])
        if e and cod is not None:
            out.append((per, e, int(cod), df.iat[i, 1], df.iat[i, 2], df.iat[i, 3],
                        num(df.iat[i, 11]), num(df.iat[i, 14])))
    return out


def p_nuevos(df, per):
    h = fila_header(df) - 1          # fila con los nombres de sector
    sectores = {j: re.sub(r"\s+", " ", str(df.iat[h, j])).strip()
                for j in range(1, df.shape[1]) if pd.notna(df.iat[h, j])}
    out = []
    for i in range(h + 2, len(df)):
        e = empresa(df.iat[i, 0])
        if e:
            out += [(per, e, s, int(num(df.iat[i, j]) or 0), num(df.iat[i, j + 1]), num(df.iat[i, j + 2]))
                    for j, s in sectores.items()]
    return out


PARSERS = {
    "C-1207": ("ref.sbs_situacion", p_situacion),
    "C-1228": ("ref.sbs_tipo_credito", p_tipo),
    "C-1231": ("ref.sbs_deudores", p_deudores),
    "C-1202": ("ref.sbs_personal", p_personal),
    "C-1223": ("ref.sbs_departamento", p_departamento),
    "C-1234": ("ref.sbs_oficina", p_oficina),
    "C-1256": ("ref.sbs_nuevos_creditos", p_nuevos),
}


def copy_rows(cur, table, rows):
    buf = io.StringIO()
    pd.DataFrame(rows).drop_duplicates(subset=None).to_csv(buf, index=False, header=False, na_rep="\\N")
    buf.seek(0)
    cur.copy_expert(f"COPY {table} FROM STDIN WITH (FORMAT csv, NULL '\\N')", buf)


def main():
    acc = {t: [] for t, _ in PARSERS.values()}
    errores = []
    for f in sorted(RAW.glob("*/*.xls")):
        per, cuadro = int(f.parent.name), f.stem
        if cuadro not in PARSERS:
            continue
        tabla, fn = PARSERS[cuadro]
        try:
            acc[tabla] += fn(leer(f), per)
        except Exception as e:  # noqa: BLE001
            errores.append(f"{per}/{cuadro}: {e}")
    with psycopg2.connect(DSN) as cx, cx.cursor() as cur:
        for tabla, rows in acc.items():
            cur.execute(f"TRUNCATE {tabla}")
            # PK dedup (algunas filas se repiten en los cuadros)
            df = pd.DataFrame(rows)
            if not df.empty:
                pk = {"ref.sbs_situacion": 2, "ref.sbs_personal": 2, "ref.sbs_tipo_credito": 4,
                      "ref.sbs_deudores": 3, "ref.sbs_departamento": 3, "ref.sbs_oficina": 3,
                      "ref.sbs_nuevos_creditos": 3}[tabla]
                df = df.drop_duplicates(subset=list(range(pk)))
                copy_rows(cur, tabla, df.values.tolist())
            print(f"{tabla:28s} {len(df):7d} filas")
    for e in errores:
        print("ERROR", e)


if __name__ == "__main__":
    main()
