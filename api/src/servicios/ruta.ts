import { llmDisponible, modeloLlm, pedirJson, type MensajeLlm } from "./llm";

/**
 * Ruta sugerida de gestión de clientes ("Mi Ruta" del analista).
 *
 * Quién decide qué:
 *  - meta.get_ruta_clientes (postgres/meta/ruta) elige los clientes, la acción, el canal (visita o llamada),
 *    la prioridad y el monto potencial con reglas explicables sobre la cartera.
 *  - Este módulo reparte esa lista en los próximos días hábiles. Hay dos versiones del plan:
 *      REGLAS  siempre disponible, sin red (capacidad diaria, cobranzas primero, visitas agrupadas por zona);
 *      IA      el LLM ordena el recorrido y redacta un consejo por cliente usando las evaluaciones previas.
 *  - El LLM solo ve códigos seudónimos (nunca el id ni datos personales) y no puede agregar clientes, cambiar
 *    el canal ni escribir cifras: se verifica la respuesta y, si no pasa tras un reintento, queda el plan por reglas.
 */

export type Accion = "COBRANZA" | "COBRANZA_PREVENTIVA" | "COYUNTURA" | "RENOVAR" | "RECUPERAR";
export type Canal = "VISITA" | "LLAMADA";

export interface ClienteRuta {
  prioridad: number;
  cliente_id: string;
  codigo: string;
  tipo_persona: "N" | "J";
  zona: string | null;
  zona_tipo: string | null;
  sector: string | null;
  accion: Accion;
  canal: Canal;
  puntaje: number;
  monto_potencial: number;
  saldo: number;
  dias_atraso: number;
  avance_cuotas: number;
  vence: string | null;
  peor_atraso_24m: number;
  ultima_visita: string | null;
  ultimo_pago: string | null;
  coyuntura: string | null;
  motivos: string[];
}

export interface DatosRuta {
  hoy: string;
  dias_habiles_restantes: number;
  meta: {
    nivel: "RETADORA" | "AMBICIOSA" | null;
    objetivo: number | null;
    colocado: number;
    falta: number;
    mora: number | null;
    mora_max: number | null;
    monto_renovacion: number | null;
    monto_nuevo: number | null;
  };
  resumen: { clientes: number; visitas: number; llamadas: number; potencial: number; por_accion: Partial<Record<Accion, number>> } | null;
  aprendizajes: {
    devoluciones: { motivo: string; veces: number }[];
    informe: { periodo: number; para_atender: string[] | null; sugerencias: string[] | null } | null;
  };
  clientes: ClienteRuta[];
}

export interface Parada {
  codigo: string;
  consejo: string;
}

export interface DiaPlan {
  fecha: string;
  enfoque: string;
  paradas: Parada[];
}

export interface PlanRuta {
  origen: "IA" | "REGLAS";
  modelo: string | null;
  resumen: string;
  dias: DiaPlan[];
  consejos: string[];
  /** Cuántos cierres (renovaciones/recuperos, en orden de prioridad) bastan para llegar a la meta; null si no alcanza. */
  cierres_para_meta: number | null;
  /** Si se pidió a la IA y no pasó la verificación, por qué quedó el plan por reglas. */
  aviso?: string;
}

export const CAPACIDAD: Record<Canal, number> = { VISITA: 4, LLAMADA: 6 };
const MAX_DIAS = 5;

const MOTIVO_DEVOLUCION: Record<string, string> = {
  FLUJO_CAJA: "Valida el flujo de caja con las ventas reales del negocio durante la visita: es de lo que más te observan.",
  DOC_INCOMPLETA: "Antes de presentar un expediente, repásalo con el checklist de documentos.",
  VERIFICACION_DOMICILIO: "Aprovecha cada visita para verificar y fotografiar el domicilio del cliente.",
  GARANTIA: "Confirma la garantía y sus papeles en la visita, antes de presentar.",
  FIRMAS: "Revisa que todas las firmas estén completas antes de presentar el expediente.",
};

const NOMBRE_ACCION: Record<Accion, string> = {
  COBRANZA: "cobranza",
  COBRANZA_PREVENTIVA: "cobranza preventiva",
  COYUNTURA: "clientes afectados por la coyuntura",
  RENOVAR: "renovaciones",
  RECUPERAR: "recuperar clientes",
};

const DIA_SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** Próximos días hábiles (lunes a sábado) desde hoy, hasta MAX_DIAS y sin pasar los que quedan del mes. */
export function diasHabiles(hoy: string, restantes: number): string[] {
  const n = Math.max(1, Math.min(MAX_DIAS, restantes));
  const dias: string[] = [];
  const d = new Date(`${hoy}T12:00:00Z`);
  while (dias.length < n) {
    if (d.getUTCDay() !== 0) dias.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dias;
}

export const nombreDia = (iso: string) => DIA_SEMANA[new Date(`${iso}T12:00:00Z`).getUTCDay()] ?? "";

const miles = (v: number) => Math.round(v).toLocaleString("es-PE").replace(/,/g, ".");

function consejoReglas(c: ClienteRuta, d: DatosRuta): string {
  const motivoTop = d.aprendizajes.devoluciones[0]?.motivo;
  switch (c.accion) {
    case "COBRANZA":
      return "Visítalo para entender qué pasó con su negocio y acordar un cronograma de pago; si no puede ponerse al día, revisa con tu jefatura una reprogramación.";
    case "COBRANZA_PREVENTIVA":
      return c.canal === "LLAMADA"
        ? "Llámalo para recordarle la cuota y acordar la fecha de pago antes de que pase a mora."
        : "Pasa por su negocio a confirmar la fecha de pago: todavía está a tiempo de no caer en mora.";
    case "COYUNTURA":
      return c.coyuntura === "REPROGRAMAR"
        ? "Visítalo para ver cómo le afecta la coyuntura y evaluar una reprogramación a tiempo."
        : "Llámalo para saber cómo le afecta la coyuntura y ofrécele apoyo antes de que se atrase.";
    case "RENOVAR":
      if (c.canal === "VISITA")
        return motivoTop === "FLUJO_CAJA"
          ? "Actualiza su evaluación en campo, valida su flujo de caja con ventas reales y ofrécele la renovación."
          : motivoTop === "DOC_INCOMPLETA"
            ? "Actualiza su evaluación en campo, ofrécele la renovación y sal con los documentos completos."
            : "Actualiza su evaluación en campo y ofrécele la renovación.";
      return "Llámalo para ofrecerle la renovación por su buen historial y agenda la firma.";
    case "RECUPERAR":
      return "Llámalo para saber cómo va su negocio y ofrécele un nuevo crédito; ya conoce a la Caja y pagó bien.";
  }
}

/** Cuántos cierres, en orden de prioridad, bastan para cubrir lo que falta. */
export function cierresParaMeta(d: DatosRuta): number | null {
  if (d.meta.falta <= 0) return 0;
  let suma = 0;
  let n = 0;
  for (const c of d.clientes) {
    if (c.monto_potencial <= 0) continue;
    suma += c.monto_potencial;
    n++;
    if (suma >= d.meta.falta) return n;
  }
  return null;
}

/**
 * Reparte los clientes en los días respetando la capacidad por canal. `ordenPreferido` (de la IA) fija en qué día
 * va cada cliente cuando entra; los que no estén se completan por prioridad en el primer día con espacio.
 */
function repartir(d: DatosRuta, fechas: string[], ordenPreferido?: { dia: number; codigo: string; consejo: string }[]): DiaPlan[] {
  const porCodigo = new Map(d.clientes.map((c) => [c.codigo, c]));
  const usados = new Set<string>();
  const dias = fechas.map((fecha) => ({ fecha, paradas: [] as (Parada & { c: ClienteRuta })[] }));
  const cupo = (dia: (typeof dias)[number], canal: Canal) => dia.paradas.filter((p) => p.c.canal === canal).length < CAPACIDAD[canal];

  for (const p of ordenPreferido ?? []) {
    const c = porCodigo.get(p.codigo);
    const dia = dias[p.dia];
    if (!c || !dia || usados.has(c.codigo) || !cupo(dia, c.canal)) continue;
    dia.paradas.push({ codigo: c.codigo, consejo: p.consejo, c });
    usados.add(c.codigo);
  }
  for (const c of d.clientes) {
    if (usados.has(c.codigo)) continue;
    const dia = dias.find((x) => cupo(x, c.canal));
    if (!dia) continue;
    dia.paradas.push({ codigo: c.codigo, consejo: consejoReglas(c, d), c });
    usados.add(c.codigo);
  }

  return dias
    .filter((x) => x.paradas.length)
    .map((x) => {
      // en el plan por reglas: llamadas primero (temprano se contesta más), luego visitas agrupadas por zona
      const paradas = ordenPreferido
        ? x.paradas
        : [...x.paradas].sort(
            (a, b) =>
              (a.c.canal === "LLAMADA" ? 0 : 1) - (b.c.canal === "LLAMADA" ? 0 : 1) ||
              (a.c.zona ?? "").localeCompare(b.c.zona ?? "") ||
              a.c.prioridad - b.c.prioridad,
          );
      const acciones = new Map<Accion, number>();
      for (const p of paradas) acciones.set(p.c.accion, (acciones.get(p.c.accion) ?? 0) + 1);
      const principal = [...acciones.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "RENOVAR";
      const zonas = [...new Set(paradas.filter((p) => p.c.canal === "VISITA").map((p) => p.c.zona).filter(Boolean))];
      return {
        fecha: x.fecha,
        enfoque: `Enfoque en ${NOMBRE_ACCION[principal]}${zonas.length ? ` · visitas en ${zonas.slice(0, 2).join(" y ")}` : ""}`,
        paradas: paradas.map(({ codigo, consejo }) => ({ codigo, consejo })),
      };
    });
}

function consejosReglas(d: DatosRuta): string[] {
  const r: string[] = [];
  const { mora, mora_max } = d.meta;
  if (mora !== null && mora_max && mora / mora_max >= 0.8)
    r.push("Tu mora está cerca del tope que exige tu Meta Segura: atiende primero las cobranzas para no perder el bono.");
  for (const dv of d.aprendizajes.devoluciones.slice(0, 2)) {
    const consejo = MOTIVO_DEVOLUCION[dv.motivo];
    if (consejo) r.push(consejo);
  }
  // sugerencia de la jefatura en el último informe, si no repite un consejo ya dado (p. ej. el checklist)
  const repetida = (s: string) => r.some((x) => /checklist/i.test(x) && /checklist/i.test(s));
  const sug = d.aprendizajes.informe?.sugerencias?.find((s) => !repetida(s));
  if (sug && r.length < 3) r.push(sug);
  return r.slice(0, 3);
}

/** Frase con la situación de la meta (cifras de la base, nunca del LLM). */
function situacionMeta(d: DatosRuta): string | null {
  const m = d.meta;
  const nivel = m.nivel === "AMBICIOSA" ? "tu Meta Retadora" : "tu Meta Segura";
  if (m.nivel && m.falta > 0) return `Te faltan S/ ${miles(m.falta)} para ${nivel} y quedan ${d.dias_habiles_restantes} días hábiles.`;
  if (m.nivel) return `Ya llegaste a ${nivel}: ahora cuida tu cartera.`;
  return null;
}

function resumenReglas(d: DatosRuta, cierres: number | null): string {
  const m = d.meta;
  const cobranzas = d.clientes.filter((c) => c.accion === "COBRANZA" || c.accion === "COBRANZA_PREVENTIVA").length;
  const partes: string[] = [];
  const situacion = situacionMeta(d);
  if (situacion) partes.push(situacion);
  if (cobranzas) partes.push(`Empieza por ${cobranzas === 1 ? "el cliente con atraso" : `los ${cobranzas} clientes con atraso`} para cuidar tu mora.`);
  if (cierres) partes.push(`Con cerrar ${cierres === 1 ? "la primera operación" : `${cierres} de las operaciones sugeridas`} llegas a la meta.`);
  else if (m.falta > 0 && d.clientes.some((c) => c.monto_potencial > 0))
    partes.push("Las operaciones sugeridas acercan tu meta; complétala con clientes nuevos.");
  return partes.join(" ");
}

export function planPorReglas(d: DatosRuta): PlanRuta {
  const cierres = cierresParaMeta(d);
  return {
    origen: "REGLAS",
    modelo: null,
    resumen: resumenReglas(d, cierres),
    dias: repartir(d, diasHabiles(d.hoy, d.dias_habiles_restantes)),
    consejos: consejosReglas(d),
    cierres_para_meta: cierres,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Versión con IA
// ---------------------------------------------------------------------------------------------------------------

const SISTEMA = `Eres el asistente de campo de INTEGRA 360, la plataforma de analistas de crédito de Caja Trujillo (Perú).
Armas la ruta de trabajo de los próximos días de un analista: a qué clientes visitar o llamar cada día y qué decirles.
La lista de clientes, la acción y el canal ya están decididos por reglas de la Caja; tú ordenas el recorrido y aconsejas.

Reglas obligatorias:
1. Usa SOLO los códigos de cliente de la lista. Cada cliente va una sola vez. No inventes clientes.
2. Respeta el canal de cada cliente (VISITA o LLAMADA). Máximo ${CAPACIDAD.VISITA} visitas y ${CAPACIDAD.LLAMADA} llamadas por día.
3. El día 1 lleva primero las COBRANZA y COBRANZA_PREVENTIVA: protegen la mora que condiciona el bono.
4. Agrupa en el mismo día las visitas de la misma zona para no perder tiempo en traslados.
5. Prioriza las renovaciones y recuperos con mayor prioridad (número menor) en los primeros días.
6. "consejo": una acción concreta para ese cliente en máximo 25 palabras, basada en sus motivos y en las evaluaciones
   previas del analista (motivos de devolución, sugerencias del informe). Segunda persona, tono amable y práctico.
7. NO escribas cifras de ningún tipo (montos, porcentajes, días, fechas): la app ya las muestra junto a cada cliente.
8. Prohibido: "sanción", "castigo", "despido", "flojo", "mediocre", amenazas al cliente o presión indebida de cobranza.
9. Español claro, frases cortas.

Responde únicamente con un objeto json con esta forma:
{"resumen": string (máximo 2 oraciones, sin cifras),
 "dias": [{"dia": number (1..N), "enfoque": string (máximo 10 palabras), "paradas": [{"codigo": string, "consejo": string}]}],
 "consejos": string[2..3] (hábitos para esta semana tomados de sus evaluaciones previas, sin cifras)}`;

function promptUsuario(d: DatosRuta, fechas: string[]): string {
  const m = d.meta;
  const filas = d.clientes.map(
    (c) =>
      `- ${c.codigo} | prioridad ${c.prioridad} | ${c.accion} | ${c.canal} | zona ${c.zona ?? "?"} (${(c.zona_tipo ?? "").toLowerCase()}) | ${c.sector ?? "sector ?"} | ${c.motivos.join("; ")}`,
  );
  const devol = d.aprendizajes.devoluciones.map((x) => `${x.motivo} (${x.veces} veces)`).join(", ") || "sin devoluciones recientes";
  const inf = d.aprendizajes.informe;
  return `Días de la ruta: ${fechas.map((f, i) => `día ${i + 1} = ${nombreDia(f)} ${f}`).join("; ")}.
Situación de la meta: ${m.nivel ? `${m.falta > 0 ? `le falta colocar para la ${m.nivel.toLowerCase()}` : `ya alcanzó la ${m.nivel.toLowerCase()}`}` : "sin meta publicada"}; ${
    m.mora !== null && m.mora_max ? (m.mora / m.mora_max >= 0.8 ? "su mora está cerca del tope del bono" : "su mora está por debajo del tope del bono") : ""
  }.
Evaluaciones previas del analista:
- Motivos de devolución de expedientes (últimos 6 meses): ${devol}.
${inf ? `- Último informe publicado, para atender: ${(inf.para_atender ?? []).join(" ") || "—"}\n- Sugerencias de su jefatura: ${(inf.sugerencias ?? []).join(" ") || "—"}` : "- Sin informe publicado."}

Clientes (código | prioridad | acción | canal | zona | sector | motivos):
${filas.join("\n")}

Arma la ruta en json.`;
}

interface RespuestaIa {
  resumen?: unknown;
  dias?: { dia?: unknown; enfoque?: unknown; paradas?: { codigo?: unknown; consejo?: unknown }[] }[];
  consejos?: unknown;
}

const PROHIBIDOS = ["sanción", "sancion", "castigo", "despido", "flojo", "mediocre", "embargo", "amenaza"];

/** Problemas de la respuesta de la IA; lista vacía si se puede usar. */
export function verificarRespuesta(r: RespuestaIa, d: DatosRuta, nDias: number): string[] {
  const problemas: string[] = [];
  const codigos = new Set(d.clientes.map((c) => c.codigo));
  const canal = new Map(d.clientes.map((c) => [c.codigo, c.canal]));
  const vistos = new Set<string>();
  const textos: string[] = [];
  if (typeof r.resumen !== "string" || !r.resumen.trim()) problemas.push("Falta el resumen.");
  else textos.push(r.resumen);
  if (!Array.isArray(r.dias) || !r.dias.length) problemas.push("Falta la lista de días.");
  for (const dia of r.dias ?? []) {
    const n = Number(dia.dia);
    if (!Number.isInteger(n) || n < 1 || n > nDias) problemas.push(`El día ${String(dia.dia)} no existe (usa 1 a ${nDias}).`);
    if (typeof dia.enfoque === "string") textos.push(dia.enfoque);
    const cuenta: Record<Canal, number> = { VISITA: 0, LLAMADA: 0 };
    for (const p of dia.paradas ?? []) {
      const cod = String(p.codigo ?? "");
      if (!codigos.has(cod)) problemas.push(`El código ${cod} no está en la lista.`);
      else if (vistos.has(cod)) problemas.push(`El código ${cod} aparece más de una vez.`);
      else cuenta[canal.get(cod)!]++;
      vistos.add(cod);
      if (typeof p.consejo !== "string" || !p.consejo.trim()) problemas.push(`Falta el consejo de ${cod}.`);
      else textos.push(p.consejo.replaceAll(cod, ""));
    }
    if (cuenta.VISITA > CAPACIDAD.VISITA || cuenta.LLAMADA > CAPACIDAD.LLAMADA) problemas.push(`El día ${n} supera la capacidad diaria.`);
  }
  if (!Array.isArray(r.consejos) || !r.consejos.length) problemas.push("Faltan los consejos.");
  else textos.push(...r.consejos.map(String));
  const conCifras = textos.filter((t) => /\d/.test(t));
  if (conCifras.length) problemas.push(`Quita las cifras de estos textos: ${conCifras.slice(0, 3).map((t) => `"${t}"`).join(", ")}.`);
  const prohibidos = PROHIBIDOS.filter((w) => textos.some((t) => t.toLowerCase().includes(w)));
  if (prohibidos.length) problemas.push(`Quita estos términos: ${prohibidos.join(", ")}.`);
  return problemas;
}

function planDeIa(r: RespuestaIa, d: DatosRuta, fechas: string[], cierres: number | null): PlanRuta {
  const orden = (r.dias ?? []).flatMap((dia) =>
    (dia.paradas ?? []).map((p) => ({ dia: Number(dia.dia) - 1, codigo: String(p.codigo), consejo: String(p.consejo).trim() })),
  );
  const dias = repartir(d, fechas, orden);
  const enfoques = new Map((r.dias ?? []).map((dia) => [Number(dia.dia) - 1, String(dia.enfoque ?? "").trim()]));
  return {
    origen: "IA",
    modelo: modeloLlm(),
    // el resumen de la IA no lleva cifras; se antepone la situación de la meta calculada por la base
    resumen: [situacionMeta(d), String(r.resumen).trim()].filter(Boolean).join(" "),
    dias: dias.map((x) => ({ ...x, enfoque: enfoques.get(fechas.indexOf(x.fecha)) || x.enfoque })),
    consejos: (r.consejos as unknown[]).map(String).slice(0, 3),
    cierres_para_meta: cierres,
  };
}

export async function planConIa(d: DatosRuta): Promise<PlanRuta> {
  const fechas = diasHabiles(d.hoy, d.dias_habiles_restantes);
  const cierres = cierresParaMeta(d);
  if (!d.clientes.length) return planPorReglas(d);
  const mensajes: MensajeLlm[] = [
    { role: "system", content: SISTEMA },
    { role: "user", content: promptUsuario(d, fechas) },
  ];
  let r = (await pedirJson(mensajes, { maxTokens: 2500, temperatura: 0.4 })) as RespuestaIa;
  let problemas = verificarRespuesta(r, d, fechas.length);
  if (problemas.length) {
    console.warn(`[RUTA] la IA no pasó la verificación; se le pide corregir (segunda llamada): ${problemas.join(" ")}`);
    r = (await pedirJson(
      [...mensajes, { role: "assistant", content: JSON.stringify(r) }, { role: "user", content: `${problemas.join(" ")} Corrige y responde solo el json.` }],
      { maxTokens: 2500, temperatura: 0.2 },
    )) as RespuestaIa;
    problemas = verificarRespuesta(r, d, fechas.length);
  }
  if (problemas.length) {
    console.warn(`[RUTA] la IA no pasó la verificación tras corregir; se usa el plan por reglas: ${problemas.join(" ")}`);
    return { ...planPorReglas(d), aviso: "La IA no pasó la verificación; se muestra el plan por reglas." };
  }
  return planDeIa(r, d, fechas, cierres);
}

export const iaDisponible = llmDisponible;
