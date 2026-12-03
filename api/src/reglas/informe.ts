/**
 * Verificador de cifras de los informes. Cada cifra del texto debe citar su fila de la tabla
 * de entrada con una marca [Tn]; el verificador compara el número escrito con el valor de la tabla.
 * Así un informe del LLM (o una edición humana) no puede publicarse con cifras inventadas.
 */

export type TablaEntrada = Record<string, unknown>;

export interface CifraVerificada {
  orden: number;
  texto: string;
  ref: string;
  indicador: string | null;
  valorTabla: number | null;
  coincide: boolean;
}

export interface ResultadoVerificacion {
  cifras: CifraVerificada[];
  total: number;
  ok: number;
  terminosProhibidos: string[];
}

/** Lenguaje que la propuesta excluye de los informes (enfoque de desarrollo, no punitivo). */
export const TERMINOS_PROHIBIDOS = [
  "despido",
  "despedir",
  "sanción",
  "sancionar",
  "castigo",
  "flojo",
  "incompetente",
  "mediocre",
  "ranking",
  "el peor",
  "la peor",
];

// número en formato peruano (S/ 104.200 · 4,3% · 21) seguido de su marca [Tn]
const PATRON = /((?:S\/\s?)?-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+(?:,\d+)?)\s*(%?)\s*\[(T\d+)\]/g;

export function parsearNumero(texto: string): number {
  const limpio = texto.replace(/S\/\s?/, "").replace(/\./g, "").replace(",", ".");
  return Number(limpio);
}

function textos(contenido: unknown): string[] {
  if (typeof contenido === "string") return [contenido];
  if (Array.isArray(contenido)) return contenido.flatMap(textos);
  if (contenido && typeof contenido === "object") return Object.values(contenido).flatMap(textos);
  return [];
}

export function verificarInforme(contenido: unknown, tabla: TablaEntrada): ResultadoVerificacion {
  const cifras: CifraVerificada[] = [];
  const todo = textos(contenido);
  for (const t of todo) {
    for (const m of t.matchAll(PATRON)) {
      const [, num = "", pct = "", ref = ""] = m;
      const fila = tabla[ref];
      const [indicador, valor] = Array.isArray(fila) ? (fila as [string, number]) : [null, null];
      const escrito = parsearNumero(num);
      const coincide =
        typeof valor === "number" &&
        Number.isFinite(escrito) &&
        Math.abs(escrito - valor) <= Math.max(0.05, Math.abs(valor) * 0.0005);
      cifras.push({
        orden: cifras.length + 1,
        texto: `${num}${pct}`.trim(),
        ref,
        indicador: indicador ?? null,
        valorTabla: typeof valor === "number" ? valor : null,
        coincide,
      });
    }
  }
  const minus = todo.join(" ").toLowerCase();
  const terminosProhibidos = TERMINOS_PROHIBIDOS.filter((p) => minus.includes(p));
  return { cifras, total: cifras.length, ok: cifras.filter((c) => c.coincide).length, terminosProhibidos };
}
