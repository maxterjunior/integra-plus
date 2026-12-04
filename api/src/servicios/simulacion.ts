import { ErrorApi } from "../errores";
import { llmDisponible, modeloLlm, pedirJson, type MensajeLlm } from "./llm";

/**
 * "Analizar mi simulación" (Metas › Simulador). La base calcula todo (meta.simular_meta y meta.get_mi_meta); la IA solo
 * redacta qué hacer con esos números. Para que no invente montos, le damos ya calculados los faltantes y las operaciones
 * que cubren cada uno, y después se revisa que cada "S/ …" que escriba esté entre las cifras que le dimos: si no, se le
 * reintenta una vez diciéndole cuáles falló y, si vuelve a fallar, queda la recomendación por reglas.
 */

interface OfertaSim {
  nivel_meta: string;
  monto_vigente: number;
  bono_soles: number;
  mora_max: number;
  probabilidad: number;
}

export interface MiMetaSim {
  ciclo: { agencia: string; fecha_fin: string };
  ofertas: OfertaSim[];
  avance: { colocado: number; mora: number | null; alertas_pendientes: number } | null;
}

export interface ResultadoSim {
  entradas: { renovaciones: number; nuevos: number; recuperados: number; colaboraciones: number; minicursos: number; cursos: number };
  criterios: Record<"renovacion" | "nuevo" | "recuperado", { puntos: number; monto: number }>;
  desarrollo: { topado: boolean };
  colocado_hoy: number;
  mora_hoy: number | null;
  colocacion: number;
  bono: number;
  puntos: number;
  puntos_12m: number;
  nivel_actual: string;
  nivel: string;
  probabilidad: number;
  explicacion: string;
}

export interface AnalisisSimulacion {
  resumen: string;
  pasos: string[];
  cuidado: string;
  /** "REGLAS" o el modelo que lo redactó */
  modelo: string;
  aviso?: string;
}

const soles = (n: number) => `S/ ${Math.round(n).toLocaleString("es-PE").replace(/,/g, ".")}`;
const pct = (x: number | null | undefined) => (x === null || x === undefined ? "sin dato" : `${(x * 100).toFixed(1).replace(".", ",")}%`);
const bonito = (n: string) => n.charAt(0) + n.slice(1).toLowerCase();
const veces = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Lo que el analista necesita saber, ya calculado: metas, proyección, faltantes y cuántas operaciones los cubren. */
export function hechos(m: MiMetaSim, r: ResultadoSim) {
  const segura = m.ofertas.find((o) => o.nivel_meta === "RETADORA");
  const retadora = m.ofertas.find((o) => o.nivel_meta === "AMBICIOSA");
  if (!segura || !retadora) throw new ErrorApi(409, "SIN_METAS", "Tus metas del mes aún no están publicadas.");
  const total = r.colocacion;
  const objetivo = total >= retadora.monto_vigente ? null : total >= segura.monto_vigente ? retadora : segura;
  const faltante = objetivo ? objetivo.monto_vigente - total : 0;
  const necesarias = (monto: number) => (monto > 0 && faltante > 0 ? Math.ceil(faltante / monto) : null);
  return {
    segura,
    retadora,
    objetivo: objetivo && { nombre: objetivo === segura ? "Segura" : "Retadora", monto: objetivo.monto_vigente, faltante },
    renovacionesNecesarias: necesarias(r.criterios.renovacion.monto),
    nuevosNecesarios: necesarias(r.criterios.nuevo.monto),
    sube: r.nivel !== r.nivel_actual,
  };
}

/** Montos que la IA puede citar: todos los que aparecen en el contexto que se le da. */
export function montosPermitidos(m: MiMetaSim, r: ResultadoSim): Set<number> {
  const h = hechos(m, r);
  const e = r.entradas;
  return new Set(
    [
      m.avance?.colocado ?? r.colocado_hoy,
      r.colocado_hoy,
      r.colocacion,
      r.colocacion - r.colocado_hoy,
      r.bono,
      h.segura.monto_vigente,
      h.segura.bono_soles,
      h.retadora.monto_vigente,
      h.retadora.bono_soles,
      r.criterios.renovacion.monto,
      r.criterios.nuevo.monto,
      r.criterios.recuperado.monto,
      e.renovaciones * r.criterios.renovacion.monto,
      e.nuevos * r.criterios.nuevo.monto,
      e.recuperados * r.criterios.recuperado.monto,
      h.objetivo?.faltante ?? 0,
      Math.max(0, h.retadora.monto_vigente - r.colocacion),
      Math.max(0, h.segura.monto_vigente - r.colocacion),
    ].map(Math.round),
  );
}

export function armarPrompt(m: MiMetaSim, r: ResultadoSim): string {
  const h = hechos(m, r);
  const e = r.entradas;
  const lineas = [
    `Agencia: ${m.ciclo.agencia}. Cierre del mes: ${m.ciclo.fecha_fin}.`,
    `Colocado hoy: ${soles(r.colocado_hoy)}. Mora de hoy: ${pct(r.mora_hoy)}. Alertas de calidad pendientes: ${m.avance?.alertas_pendientes ?? 0}.`,
    `Meta Segura (obligatoria): ${soles(h.segura.monto_vigente)}, bono ${soles(h.segura.bono_soles)}, mora máxima ${pct(h.segura.mora_max)}.`,
    `Meta Retadora (opcional, con compromiso): ${soles(h.retadora.monto_vigente)}, bono ${soles(h.retadora.bono_soles)}, mora máxima ${pct(h.retadora.mora_max)}.`,
    `Lo que planea el analista este mes: ${veces(e.renovaciones, "renovación", "renovaciones")} (${soles(r.criterios.renovacion.monto)} y ${r.criterios.renovacion.puntos} pts c/u), ` +
      `${veces(e.nuevos, "desembolso nuevo", "desembolsos nuevos")} (${soles(r.criterios.nuevo.monto)} y ${r.criterios.nuevo.puntos} pts c/u), ` +
      `${veces(e.recuperados, "cliente recuperado", "clientes recuperados")} (${soles(r.criterios.recuperado.monto)} y ${r.criterios.recuperado.puntos} pts c/u), ` +
      `${veces(e.colaboraciones, "colega ayudado", "colegas ayudados")}, ${veces(e.minicursos, "minicurso", "minicursos")} y ${veces(e.cursos, "curso", "cursos")}.`,
    `Aporte simulado: renovaciones ${soles(e.renovaciones * r.criterios.renovacion.monto)}, nuevos ${soles(e.nuevos * r.criterios.nuevo.monto)}, recuperados ${soles(e.recuperados * r.criterios.recuperado.monto)}; en total ${soles(r.colocacion - r.colocado_hoy)}.`,
    `Proyección al cierre: ${soles(r.colocacion)}, probabilidad estimada de lograrlo ${pct(r.probabilidad)}.`,
    `Bono proyectado: ${soles(r.bono)}. Puntos que sumaría: ${r.puntos}. Nivel: ${bonito(r.nivel_actual)}${h.sube ? ` → sube a ${bonito(r.nivel)}` : " (se mantiene)"} (${r.puntos_12m} pts en 12 meses).`,
    h.objetivo
      ? `Le faltan ${soles(h.objetivo.faltante)} para la ${h.objetivo.nombre}` +
        (h.renovacionesNecesarias ? `: equivale a ${veces(h.renovacionesNecesarias, "renovación más", "renovaciones más")}` : "") +
        (h.nuevosNecesarios ? ` o ${veces(h.nuevosNecesarios, "desembolso nuevo más", "desembolsos nuevos más")}` : "") +
        "."
      : "Con este plan alcanza la Retadora.",
    r.desarrollo.topado ? "Parte de la colaboración o los cursos planeados pasa el tope del mes y no suma." : "",
    `Regla de la liquidación: ${r.explicacion}`,
  ];
  return `Simulación del analista:\n${lineas.filter(Boolean).map((l) => `- ${l}`).join("\n")}\n\nResponde en json.`;
}

const SISTEMA = `Eres el coach comercial de INTEGRA 360, la plataforma de los analistas de crédito de Caja Trujillo (Perú).
Un analista acaba de simular su cierre de mes y te pide que la analices.

Reglas obligatorias:
1. Usa SOLO las cifras que te damos, tal cual. No calcules montos, porcentajes ni cantidades nuevas.
2. Di si el plan alcanza la Segura o la Retadora y qué le conviene priorizar (renovaciones, desembolsos nuevos o recuperar
   clientes), según lo que más aporta y lo que le falta.
3. Siempre recuerda cuidar la calidad: la mora máxima de la meta y las alertas pendientes condicionan el bono.
4. Si sube de nivel, menciónalo como motivación; colaboración y cursos suman puntos y nivel, no monto ni bono.
5. Español claro, en segunda persona ("te conviene", "puedes"), tono de compañero experimentado. Sin markdown.

Responde únicamente con un objeto json con esta forma:
{"resumen": string (máximo 40 palabras), "pasos": string[2..3] (acciones concretas, máximo 25 palabras cada una), "cuidado": string (máximo 25 palabras)}`;

/** Montos "S/ 12.345" del texto que no están entre los permitidos. */
export function montosInventados(texto: string, permitidos: Set<number>): string[] {
  const malos: string[] = [];
  for (const [crudo, num] of texto.matchAll(/S\/\s?([\d.]+(?:,\d+)?)/g)) {
    const valor = Math.round(Number(num!.replace(/\./g, "").replace(",", ".")));
    const ok = [...permitidos].some((p) => Math.abs(p - valor) <= 1);
    if (!ok) malos.push(crudo);
  }
  return malos;
}

export function analisisPorReglas(m: MiMetaSim, r: ResultadoSim): AnalisisSimulacion {
  const h = hechos(m, r);
  const pasos: string[] = [];
  let resumen: string;
  if (!h.objetivo) {
    resumen = `Con este plan alcanzas tu Retadora (${soles(h.retadora.monto_vigente)}) con un bono proyectado de ${soles(r.bono)}.`;
    pasos.push("Asegura primero las renovaciones: son las que más aportan por operación.");
  } else {
    resumen =
      (h.objetivo.nombre === "Retadora" ? `Cumples tu Segura y proyectas ${soles(r.colocacion)}. ` : `Proyectas ${soles(r.colocacion)}. `) +
      `Te faltan ${soles(h.objetivo.faltante)} para tu ${h.objetivo.nombre}.`;
    if (h.renovacionesNecesarias) pasos.push(`Suma ${veces(h.renovacionesNecesarias, "renovación más", "renovaciones más")} para cubrir lo que falta.`);
    if (h.nuevosNecesarios) pasos.push(`O consigue ${veces(h.nuevosNecesarios, "desembolso nuevo más", "desembolsos nuevos más")}.`);
  }
  if (h.sube) pasos.push(`Con estos puntos subes a ${bonito(r.nivel)}.`);
  const mora = h.objetivo?.nombre === "Segura" ? h.segura.mora_max : h.retadora.mora_max;
  return {
    resumen,
    pasos: pasos.slice(0, 3),
    cuidado: `Mantén la mora por debajo de ${pct(mora)} para cobrar el bono.`,
    modelo: "REGLAS",
  };
}

const texto = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export async function analizarConIa(m: MiMetaSim, r: ResultadoSim): Promise<AnalisisSimulacion> {
  const permitidos = montosPermitidos(m, r);
  const mensajes: MensajeLlm[] = [
    { role: "system", content: SISTEMA },
    { role: "user", content: armarPrompt(m, r) },
  ];
  for (let intento = 0; intento < 2; intento++) {
    const c = (await pedirJson(mensajes, { temperatura: 0.3 })) as Record<string, unknown>;
    const a: AnalisisSimulacion = {
      resumen: texto(c?.resumen),
      pasos: Array.isArray(c?.pasos) ? c.pasos.map(texto).filter(Boolean).slice(0, 3) : [],
      cuidado: texto(c?.cuidado),
      modelo: modeloLlm(),
    };
    if (a.resumen.length < 10 || a.pasos.length === 0) throw new ErrorApi(502, "LLM_FORMATO", "La IA no devolvió un análisis.");
    const malos = montosInventados([a.resumen, ...a.pasos, a.cuidado].join("\n"), permitidos);
    if (!malos.length) return a;
    console.warn(`[SIMULADOR] la IA citó montos que no están en la simulación: ${malos.join(", ")}`);
    mensajes.push(
      { role: "assistant", content: JSON.stringify(c) },
      { role: "user", content: `Estos montos no están en la simulación: ${malos.join(", ")}. Corrige usando solo las cifras dadas, sin calcular. Responde en json.` },
    );
  }
  return { ...analisisPorReglas(m, r), aviso: "La IA no respetó las cifras de tu simulación; te mostramos la recomendación por reglas." };
}

/* ------------------------------------------------------------ trabajos en segundo plano */

/** El LLM puede tardar más de lo que aguanta una petición: se analiza en segundo plano y el frontend consulta el estado. */
type Trabajo = { usuario: string; creado: number } & (
  | { estado: "ANALIZANDO" }
  | { estado: "LISTO"; analisis: AnalisisSimulacion }
  | { estado: "ERROR"; error: string }
);
const trabajos = new Map<string, Trabajo>();
const VIGENCIA_MS = 15 * 60 * 1000;

function limpiar() {
  const limite = Date.now() - VIGENCIA_MS;
  for (const [id, t] of trabajos) if (t.creado < limite) trabajos.delete(id);
}

export function iniciarAnalisis(usuario: string, m: MiMetaSim, r: ResultadoSim) {
  limpiar();
  const id = crypto.randomUUID();
  const creado = Date.now();
  if (!llmDisponible()) {
    trabajos.set(id, { usuario, creado, estado: "LISTO", analisis: { ...analisisPorReglas(m, r), aviso: "La IA no está configurada; te mostramos la recomendación por reglas." } });
    return { id, ...vista(trabajos.get(id)!) };
  }
  trabajos.set(id, { usuario, creado, estado: "ANALIZANDO" });
  analizarConIa(m, r)
    .then((analisis) => {
      trabajos.set(id, { usuario, creado, estado: "LISTO", analisis });
      console.log(`[SIMULADOR] análisis ${analisis.modelo} listo en ${((Date.now() - creado) / 1000).toFixed(1)} s`);
    })
    .catch((e: unknown) => {
      console.error("[SIMULADOR] no se pudo analizar con IA:", e);
      trabajos.set(id, { usuario, creado, estado: "ERROR", error: e instanceof Error ? e.message : "Error desconocido." });
    });
  return { id, estado: "ANALIZANDO" as const };
}

const vista = (t: Trabajo) =>
  t.estado === "LISTO" ? { estado: t.estado, analisis: t.analisis } : t.estado === "ERROR" ? { estado: t.estado, error: t.error } : { estado: t.estado };

export function estadoAnalisis(usuario: string, id: string) {
  const t = trabajos.get(id);
  if (!t || t.usuario !== usuario) throw new ErrorApi(404, "ANALISIS_NO_ENCONTRADO", "Ese análisis ya no está disponible. Vuelve a analizar tu simulación.");
  return { id, ...vista(t) };
}
