import { ErrorApi } from "../errores";
import { proc } from "../db";

type TablaEntrada = Record<string, unknown>;

/** Resultado de inf.verificar_informe (postgres/inf/verificar_informe.sql). */
export interface ResultadoVerificacion {
  cifras: { orden: number; texto: string; ref: string; indicador: string | null; valorTabla: number | null; coincide: boolean }[];
  total: number;
  ok: number;
  terminosProhibidos: string[];
}

const verificarInforme = (contenido: unknown, tabla: TablaEntrada) =>
  proc<ResultadoVerificacion>("inf.verificar_informe", { contenido, tabla });

/**
 * Borrador de informe con un LLM (API compatible con OpenAI; proveedor y modelo por .env).
 * El modelo solo redacta: todas las cifras salen de la tabla de entrada y deben citar su fila [Tn].
 * Después el verificador (inf.verificar_informe, en la base) compara cada cifra con la tabla; si algo no coincide, se reintenta una vez
 * indicándole al modelo qué cifras falló. Lo que no pase queda marcado y la jefatura no puede aprobarlo.
 */

const URL_LLM = Bun.env.LLM_API_URL ?? "https://api.deepseek.com/chat/completions";
const MODELO = Bun.env.LLM_MODEL ?? "deepseek-chat";
const CLAVE = Bun.env.LLM_API_KEY;
// Piso de max_tokens para cualquier llamada: los modelos que razonan antes de responder (p. ej. Claude Opus
// vía devlum) gastan cientos de tokens que cuentan dentro del límite; con 1.200 el json salía vacío o cortado.
const MAX_TOKENS = Number(Bun.env.LLM_MAX_TOKENS ?? 12000);   // la ruta llega a ~7.300 tokens con Opus
const TIMEOUT_MS = Number(Bun.env.LLM_TIMEOUT_S ?? 90) * 1000;

// Al arrancar queda en el log con qué configuración corre la IA (para confirmar que el contenedor tomó el .env)
console.log(`[LLM] ${CLAVE ? "configurado" : "SIN LLM_API_KEY"} · ${MODELO} · ${new URL(URL_LLM).host} · max_tokens mínimo ${MAX_TOKENS} · timeout ${TIMEOUT_MS / 1000} s`);

export const llmDisponible = () => !!CLAVE;
export const modeloLlm = () => MODELO;

export interface ContenidoInforme {
  resumen: string;
  fortalezas: string[];
  para_atender: string[];
  sugerencias: string[];
  satisfaccion?: string;
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];

const ETIQUETAS: Record<string, { nombre: string; formato: (v: number) => string }> = {
  COLOCACION: { nombre: "Colocación verificada del mes", formato: (v) => `S/ ${miles(v)}` },
  META_RETADORA: { nombre: "Meta Retadora del mes", formato: (v) => `S/ ${miles(v)}` },
  CUMPLIMIENTO: { nombre: "Cumplimiento de la Retadora", formato: (v) => `${dec(v)}%` },
  MORA_30: { nombre: "Mora > 30 días de su cartera", formato: (v) => `${dec(v)}%` },
  MORA_30_ANT: { nombre: "Mora > 30 días el mes anterior", formato: (v) => `${dec(v)}%` },
  RENOVACIONES: { nombre: "Créditos renovados", formato: (v) => dec(v) },
  RENOVABLES: { nombre: "Clientes renovables", formato: (v) => dec(v) },
  CLIENTES_NUEVOS: { nombre: "Clientes nuevos", formato: (v) => dec(v) },
  TASA_DEVOLUCION: { nombre: "Tasa de devolución de expedientes", formato: (v) => `${dec(v)}%` },
  TASA_DEVOLUCION_ANT: { nombre: "Tasa de devolución el mes anterior", formato: (v) => `${dec(v)}%` },
  SATISFACCION: { nombre: "Satisfacción de clientes (sobre 5)", formato: (v) => dec(v) },
};

const miles = (v: number) => Math.round(v).toLocaleString("es-PE").replace(/,/g, ".");
const dec = (v: number) => String(Math.round(v * 10) / 10).replace(".", ",");

function filas(tabla: TablaEntrada) {
  return Object.entries(tabla)
    .filter(([k, v]) => /^T\d+$/.test(k) && Array.isArray(v))
    .map(([k, v]) => {
      const [ind, valor] = v as [string, number];
      const e = ETIQUETAS[ind];
      return `[${k}] ${e?.nombre ?? ind}: ${e ? e.formato(valor) : valor}`;
    })
    .join("\n");
}

const SISTEMA = `Eres el redactor de INTEGRA+, la plataforma de desarrollo de analistas de crédito de Caja Trujillo (Perú).
Escribes el informe mensual que un analista leerá sobre su propio desempeño. Tu jefatura lo revisará antes de publicarlo.

Reglas obligatorias:
1. Usa SOLO las cifras de la tabla. No calcules, no redondees distinto, no inventes cifras ni porcentajes nuevos.
2. Cada cifra que escribas va seguida inmediatamente de su marca de fila, por ejemplo "S/ 104.200 [T1]" o "4,3% [T4]".
   Copia la cifra exactamente como aparece en la tabla.
3. Formato peruano: punto de miles y coma decimal (S/ 104.200; 4,3%).
4. Tono de desarrollo y reconocimiento, en segunda persona ("colocaste", "tu cartera"). Nunca punitivo.
   Prohibido: rankings, comparaciones con colegas por nombre, "el peor", "sanción", "castigo", "despido", "flojo", "mediocre".
5. "sugerencias" son acciones concretas y amables, SIN cifras.
6. Español claro, frases cortas. Máximo 2 oraciones por elemento.

Responde únicamente con un objeto json con esta forma:
{"resumen": string, "fortalezas": string[2..3], "para_atender": string[1..2], "sugerencias": string[2], "satisfaccion": string}`;

export type MensajeLlm = { role: "system" | "user" | "assistant"; content: string };

/** Algunos proveedores ignoran response_format y envuelven el json en ```json … ```: se quita el cerco. */
export function sinCercoMarkdown(texto: string): string {
  const m = texto.trim().match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
  return m ? m[1]! : texto;
}

/**
 * Lee el json de la respuesta: tal cual, sin cerco markdown o, si el modelo agregó texto antes o después,
 * desde la primera "{" hasta la última "}". Lanza el error de JSON.parse si nada de eso es json válido.
 */
export function extraerJson(texto: string): unknown {
  const limpio = sinCercoMarkdown(texto);
  try {
    return JSON.parse(limpio);
  } catch (e) {
    const ini = limpio.indexOf("{");
    const fin = limpio.lastIndexOf("}");
    if (ini < 0 || fin <= ini) throw e;
    return JSON.parse(limpio.slice(ini, fin + 1));
  }
}

/** Llama al LLM pidiendo un objeto json y lo devuelve parseado (sin validar su forma). */
export async function pedirJson(mensajes: MensajeLlm[], opciones: { maxTokens?: number; temperatura?: number } = {}): Promise<unknown> {
  if (!CLAVE) throw new ErrorApi(503, "LLM_NO_CONFIGURADO", "Falta LLM_API_KEY en api/.env para usar la IA.");
  const maxTokens = Math.max(opciones.maxTokens ?? 0, MAX_TOKENS);
  const inicio = Date.now();
  // una línea por llamada en el log del contenedor (sin la clave ni el contenido)
  const log = (estado: string) => `[LLM] ${MODELO} · max_tokens ${maxTokens} · ${estado} · ${((Date.now() - inicio) / 1000).toFixed(1)} s`;
  let res: Response;
  try {
    res = await fetch(URL_LLM, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${CLAVE}` },
      body: JSON.stringify({
        model: MODELO,
        messages: mensajes,
        temperature: opciones.temperatura ?? 0.3,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    console.error(log(`sin respuesta: ${String(e)}`));
    throw new ErrorApi(502, "LLM_SIN_RESPUESTA", "El servicio de IA no respondió a tiempo. Intenta de nuevo.", String(e));
  }
  if (!res.ok) {
    const cuerpo = await res.text();
    console.error(log(`HTTP ${res.status}: ${cuerpo.slice(0, 300)}`));
    const status = res.status === 401 ? 502 : res.status === 402 ? 402 : 502;
    throw new ErrorApi(status, "LLM_ERROR", `El servicio de IA devolvió un error (${res.status}).`, cuerpo.slice(0, 300));
  }
  const datos = (await res.json()) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[];
    usage?: { completion_tokens?: number; reasoning_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
  };
  const texto = datos.choices?.[0]?.message?.content ?? "";
  const fin = datos.choices?.[0]?.finish_reason ?? "?";
  const razonando = datos.usage?.reasoning_tokens ?? datos.usage?.completion_tokens_details?.reasoning_tokens;
  const resumen = `fin ${fin} · ${datos.usage?.completion_tokens ?? "?"} tokens${razonando !== undefined ? ` (${razonando} razonando)` : ""}`;
  try {
    const json = extraerJson(texto);
    console.log(log(`ok · ${resumen}`));
    return json;
  } catch (e) {
    // "fin length" = se acabó max_tokens antes de terminar el json: subir LLM_MAX_TOKENS
    console.error(log(`json inválido (${(e as Error).message}) · ${resumen} · ${texto.length} caracteres · ` +
      `inicio: ${JSON.stringify(texto.slice(0, 120))} · final: ${JSON.stringify(texto.slice(-160))}`));
    throw new ErrorApi(502, "LLM_FORMATO", "La IA no devolvió el formato esperado. Intenta de nuevo.", texto.slice(0, 300));
  }
}

async function llamar(mensajes: MensajeLlm[]): Promise<ContenidoInforme> {
  const c = (await pedirJson(mensajes)) as Partial<ContenidoInforme>;
  const lista = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return {
    resumen: String(c.resumen ?? ""),
    fortalezas: lista(c.fortalezas),
    para_atender: lista(c.para_atender),
    sugerencias: lista(c.sugerencias),
    satisfaccion: c.satisfaccion ? String(c.satisfaccion) : undefined,
  };
}

export async function generarBorrador(
  tabla: TablaEntrada,
  contexto: { nombre: string; periodo: number },
): Promise<{ contenido: ContenidoInforme; verificacion: ResultadoVerificacion; prompt: string; intentos: number }> {
  const mes = MESES[(contexto.periodo % 100) - 1];
  const prompt = `Analista: ${contexto.nombre}. Mes del informe: ${mes} de ${Math.floor(contexto.periodo / 100)}.
Tabla de entrada (única fuente de cifras):
${filas(tabla)}

Redacta el informe en json.`;
  const mensajes: MensajeLlm[] = [
    { role: "system", content: SISTEMA },
    { role: "user", content: prompt },
  ];
  let contenido = await llamar(mensajes);
  let verificacion = await verificarInforme(contenido, tabla);
  let intentos = 1;
  if (verificacion.ok < verificacion.total || verificacion.terminosProhibidos.length || verificacion.total === 0) {
    const fallas = verificacion.cifras.filter((c) => !c.coincide).map((c) => `"${c.texto} [${c.ref}]"`);
    const correccion = [
      fallas.length ? `Estas cifras no coinciden con su fila de la tabla: ${fallas.join(", ")}.` : "",
      verificacion.total === 0 ? "No citaste ninguna cifra con su marca [Tn]." : "",
      verificacion.terminosProhibidos.length ? `Quita estos términos: ${verificacion.terminosProhibidos.join(", ")}.` : "",
      "Corrige el informe copiando las cifras exactamente como en la tabla. Responde solo el json.",
    ]
      .filter(Boolean)
      .join(" ");
    contenido = await llamar([...mensajes, { role: "assistant", content: JSON.stringify(contenido) }, { role: "user", content: correccion }]);
    verificacion = await verificarInforme(contenido, tabla);
    intentos = 2;
  }
  return { contenido, verificacion, prompt, intentos };
}
