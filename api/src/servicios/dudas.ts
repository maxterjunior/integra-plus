import { ahora } from "../config";
import { execProcedure, proc } from "../db";
import { ErrorApi } from "../errores";
import { llmDisponible, modeloLlm, pedirJson, type MensajeLlm } from "./llm";

/**
 * Respuesta de la IA a una duda del buzón (RAG). La base recupera los fragmentos de normativa que más se parecen a la
 * pregunta (col.buscar_normativa) y los colegas activos con éxito en clientes parecidos (col.analistas_expertos); el
 * LLM solo redacta con eso. Cada afirmación normativa debe citar su fragmento [Dn]: las citas que no existan se
 * quitan y las demás se renumeran [1], [2]… en el orden de `fuentes`, que es lo que se guarda y se muestra.
 * Sin LLM configurado responde por reglas: los fragmentos encontrados y los colegas sugeridos.
 */

export interface DocumentoDuda {
  codigo: string;
  titulo: string;
  fuente: string;
  texto: string;
  relevancia: number;
}

export interface ExpertoDuda {
  analista_id: string;
  nombre: string;
  agencia: string;
  misma_agencia: boolean;
  criterio: "NORMALIZO_ATRASO" | "PAGO_PUNTUAL";
  casos: number;
  exitos: number;
  tasa_exito: number;
}

export interface ContextoDuda {
  duda_id: string;
  texto: string;
  accion: string | null;
  cliente: { sector: string | null; tipo_credito: string; producto: string; zona_tipo: string | null; monto_rango: string; dias_atraso: number | null } | null;
  documentos: DocumentoDuda[];
  expertos: ExpertoDuda[];
}

export interface RespuestaDuda {
  texto: string;
  fuentes: string[];
  modelo: string;
}

const ACCION: Record<string, string> = {
  COBRANZA: "cobrar un crédito con más de 30 días de atraso",
  COBRANZA_PREVENTIVA: "cobrar a tiempo un crédito con pocos días de atraso",
  RENOVAR: "renovar a un buen cliente",
  RECUPERAR: "recuperar a un cliente que ya no tiene crédito",
};

const CRITERIO: Record<ExpertoDuda["criterio"], string> = {
  NORMALIZO_ATRASO: "logró que clientes parecidos con atraso volvieran a estar al día",
  PAGO_PUNTUAL: "colocó créditos a clientes parecidos que pagaron puntual",
};

const SISTEMA = `Eres el asistente del buzón de dudas de INTEGRA 360, la plataforma de los analistas de crédito de Caja Trujillo (Perú).
Respondes a un analista que tiene una duda sobre normativa o sobre cómo abordar a un cliente.

Reglas obligatorias:
1. Lo normativo (qué está permitido, plazos, porcentajes, obligaciones) SOLO puede salir de los documentos [D1], [D2]…
   que te damos. Cada frase con contenido normativo termina con su marca, por ejemplo "… sin penalidades [D2]".
2. No inventes normas, números de artículo, plazos ni porcentajes que no estén en los documentos. Si los documentos no
   responden la duda, dilo y sugiere consultar con Riesgos, Cumplimiento o Legal.
3. Si te damos colegas sugeridos, recomienda conversar con ellos por su nombre y di en palabras por qué (su experiencia
   con clientes parecidos). No inventes cifras sobre ellos.
4. Consejos prácticos y concretos para el campo. Nunca sugieras prácticas de cobranza prohibidas ni compartir datos del cliente.
5. Español claro, en segunda persona ("puedes", "te conviene"), tono de compañero experimentado. Máximo 170 palabras,
   en 2 a 4 párrafos cortos o una lista breve. Sin títulos ni markdown.

Responde únicamente con un objeto json: {"respuesta": string}`;

export function armarPrompt(c: ContextoDuda): string {
  const docs = c.documentos.length
    ? c.documentos.map((d, i) => `[D${i + 1}] ${d.titulo} (${d.fuente})\n${d.texto}`).join("\n\n")
    : "(no se encontraron documentos relacionados)";
  const cliente = c.cliente
    ? `Cliente de su cartera (sin datos personales): ${c.cliente.producto}, sector ${c.cliente.sector ?? "sin dato"}, ` +
      `zona ${c.cliente.zona_tipo?.toLowerCase() ?? "sin dato"}, monto ${c.cliente.monto_rango}` +
      `${c.cliente.dias_atraso ? `, ${c.cliente.dias_atraso} días de atraso al último cierre` : ", al día"}. ` +
      `Lo que hay que hacer con él: ${ACCION[c.accion ?? ""] ?? "gestionarlo"}.`
    : "La duda no es sobre un cliente en particular.";
  const colegas = c.expertos.length
    ? c.expertos
        .map((e) => `- ${e.nombre} (${e.agencia}${e.misma_agencia ? ", tu misma agencia" : ""}): ${CRITERIO[e.criterio]}.`)
        .join("\n")
    : "(ninguno)";
  return `Duda del analista:\n"""${c.texto}"""\n\n${cliente}\n\nDocumentos:\n${docs}\n\nColegas sugeridos (activos y con éxito en clientes parecidos):\n${colegas}\n\nResponde en json.`;
}

/**
 * Deja solo las citas a documentos que existen y las renumera según el orden en que aparecen: [D3] … [D1] → [1] … [2].
 * También acepta [3] sin la D (algunos modelos la omiten), que se lee como [D3].
 * Devuelve el texto y los códigos citados en ese orden.
 */
export function normalizarCitas(texto: string, documentos: { codigo: string }[]): { texto: string; fuentes: string[] } {
  const fuentes: string[] = [];
  const limpio = texto
    .replace(/\s*\[D?(\d+)\]/g, (_, n: string) => {
      const doc = documentos[Number(n) - 1];
      if (!doc) return "";
      if (!fuentes.includes(doc.codigo)) fuentes.push(doc.codigo);
      return ` [${fuentes.indexOf(doc.codigo) + 1}]`;
    })
    .replace(/(\[\d+\])(?:\s*\1)+/g, "$1")
    .trim();
  return { texto: limpio, fuentes };
}

/** Sin LLM: los fragmentos más relevantes y los colegas sugeridos, en texto plano con las mismas citas. */
export function respuestaPorReglas(c: ContextoDuda): RespuestaDuda {
  const partes: string[] = [];
  const docs = c.documentos.slice(0, 3);
  if (docs.length) {
    partes.push("Esto encontré en la base normativa de la Caja:");
    docs.forEach((d, i) => partes.push(`• ${d.titulo}: ${d.texto.split(/(?<=\.)\s/)[0]} [${i + 1}]`));
  } else {
    partes.push("No encontré normativa relacionada en la base. Consulta con Riesgos, Cumplimiento o Legal.");
  }
  if (c.expertos.length) {
    partes.push(`Te sugiero conversar con ${c.expertos.map((e) => e.nombre).join(", ")}: ${CRITERIO[c.expertos[0]!.criterio]}. Ya los invitamos a este hilo.`);
  }
  return { texto: partes.join("\n"), fuentes: docs.map((d) => d.codigo), modelo: "REGLAS" };
}

export async function redactarConIa(c: ContextoDuda): Promise<RespuestaDuda> {
  const mensajes: MensajeLlm[] = [
    { role: "system", content: SISTEMA },
    { role: "user", content: armarPrompt(c) },
  ];
  const r = (await pedirJson(mensajes, { temperatura: 0.2 })) as { respuesta?: unknown };
  const bruto = typeof r?.respuesta === "string" ? r.respuesta.trim() : "";
  if (bruto.length < 20) throw new ErrorApi(502, "LLM_FORMATO", "La IA no devolvió una respuesta.");
  const { texto, fuentes } = normalizarCitas(bruto, c.documentos);
  return { texto, fuentes, modelo: modeloLlm() };
}

type Req = Record<string, unknown> & { usuario_id: string | null };

/** Trabajos en curso por duda: evita lanzar dos veces la misma (doble clic, reintento). */
const enCurso = new Set<string>();

/**
 * Responde la duda en segundo plano (el LLM puede tardar más de lo que aguanta una petición). El estado queda en la
 * base (col.duda.ia_estado), así que el frontend solo consulta GET /dudas/:id hasta que deja de estar PENDIENTE.
 */
export function responderEnSegundoPlano(req: Req, dudaId: string) {
  if (enCurso.has(dudaId)) return;
  enCurso.add(dudaId);
  const inicio = Date.now();
  (async () => {
    const c = await proc<ContextoDuda>("col.contexto_duda", { ...req, duda_id: dudaId });
    let r: RespuestaDuda;
    if (!llmDisponible()) r = respuestaPorReglas(c);
    else {
      try {
        r = await redactarConIa(c);
      } catch (e) {
        // la IA falló: igual se entrega lo que encontró la base, marcado como respuesta por reglas
        console.warn(`[DUDAS] la IA falló, respondo por reglas: ${e instanceof Error ? e.message : String(e)}`);
        r = respuestaPorReglas(c);
      }
    }
    await proc("col.save_respuesta_ia", { ...req, ahora: ahora().toISOString(), duda_id: dudaId, texto: r.texto, fuentes: r.fuentes, modelo: r.modelo });
    console.log(`[DUDAS] respuesta ${r.modelo} en ${((Date.now() - inicio) / 1000).toFixed(1)} s · ${r.fuentes.length} fuentes · ${c.expertos.length} colegas`);
  })()
    .catch(async (e: unknown) => {
      console.error("[DUDAS] no se pudo responder:", e);
      await execProcedure("col.save_respuesta_ia", { ...req, ahora: ahora().toISOString(), duda_id: dudaId, error: e instanceof Error ? e.message : "Error desconocido." });
    })
    .finally(() => enCurso.delete(dudaId));
}
