const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];

/** S/ 74.800 — formato peruano con punto de miles, sin decimales. */
export const soles = (n: number) => `S/ ${Math.round(n).toLocaleString("es-PE").replace(/,/g, ".")}`;

/** S/ 110 mil */
export const solesMil = (n: number) => `S/ ${Math.round(n / 1000)} mil`;

export const miles = (n: number) => Math.round(n).toLocaleString("es-PE").replace(/,/g, ".");

export const pct = (x: number | null | undefined, dec = 0) =>
  x === null || x === undefined ? "—" : `${(x * 100).toFixed(dec).replace(".", ",")}%`;

export const mesDe = (periodo: number) => MESES[(periodo % 100) - 1] ?? "";

export const mesMayus = (periodo: number) => mesDe(periodo).toUpperCase();

export const fechaCorta = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${Number(d)} de ${MESES[Number(m) - 1]}`;
};

/** Día de una marca de tiempo (timestamptz en UTC) en hora de Lima: a las 22:00 del 19 sigue siendo el 19. */
export const fechaDeMarca = (iso: string) => fechaCorta(new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Lima" }));

/**
 * Solo hay dos metas para el analista: la Segura (oferta RETADORA de la base, obligatoria y con bono) y la Retadora
 * (oferta AMBICIOSA, voluntaria: el analista se compromete). La oferta SEGURA de la base es solo el piso de la
 * liquidación y no se muestra como meta.
 */
export const NOMBRE_META = { RETADORA: "Segura", AMBICIOSA: "Retadora" } as const;
export type NivelVisible = keyof typeof NOMBRE_META;
export const esMetaVisible = (n: string): n is NivelVisible => n in NOMBRE_META;

export const nivelBonito = (n: string) => n.charAt(0) + n.slice(1).toLowerCase();

export const primerNombre = (nombre: string) => nombre.split(" ")[0] ?? nombre;

export const iniciales = (nombre: string) =>
  nombre
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
