import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirSesion, type Usuario } from "../auth";
import { hoy } from "../config";
import { execProcedure, proc } from "../db";
import { ErrorApi } from "../errores";
import { iaDisponible, planConIa, planPorReglas, type DatosRuta, type PlanRuta } from "../servicios/ruta";

/**
 * Ruta sugerida de gestión de clientes. La lista la decide la base (meta.get_ruta_clientes); el plan por días
 * sale por reglas al instante y, a pedido, redactado por la IA. El plan con IA se guarda por analista y día en la
 * base (meta.ruta_plan_ia) para que sobreviva a los reinicios y despliegues de la API y no se vuelva a pagar la
 * llamada; si la tabla aún no existe (falta postgres/migracion_ruta_ia.sql) queda solo en memoria, como antes.
 *
 * Armar con IA tarda más de lo que aguanta una petición (Bun corta a los 30 s sin respuesta y Cloudflare a los 100 s;
 * la IA puede llamar dos veces al LLM con hasta 90 s cada una). Por eso POST /ruta/ia solo inicia el trabajo en
 * segundo plano y responde al instante con `ia.estado = "ARMANDO"`; el frontend consulta GET /ruta hasta que termina.
 */
const cacheIa = new Map<string, PlanRuta>();

/** Trabajo de IA por analista y día: en curso, o cómo terminó el último (aviso si quedó por reglas, o error). */
type Trabajo = { estado: "ARMANDO" } | { estado: "LISTO"; aviso?: string } | { estado: "ERROR"; error: string };
const trabajos = new Map<string, Trabajo>();

const req = (u: Usuario, analista?: string) => ({ ...contexto(u, null), analista_id: analista });
const datosDe = (u: Usuario, analista?: string) => proc<DatosRuta>("meta.get_ruta_clientes", req(u, analista));

/** Plan con IA del día: de memoria o, tras un reinicio, de la base. Un fallo de la base no rompe la pantalla. */
async function planGuardado(u: Usuario, analista: string | undefined, clave: string): Promise<PlanRuta | undefined> {
  const enMemoria = cacheIa.get(clave);
  if (enMemoria) return enMemoria;
  const r = await execProcedure("meta.get_ruta_plan_ia", req(u, analista));
  if (r.error !== undefined) {
    if (r.status !== 500 && r.codigo !== "MIGRACION_PENDIENTE") throw new ErrorApi(r.status ?? 400, r.codigo ?? "ERROR", r.error);
    return undefined; // p. ej. falta la tabla (migracion_ruta_ia.sql): ya quedó en el log de [DB]
  }
  const plan = (r.result ?? undefined) as PlanRuta | undefined;
  if (plan) cacheIa.set(clave, plan);
  return plan;
}

/** Si la cartera cambió desde que se armó el plan, se quitan los clientes que ya no están en la lista. */
function vigente(plan: PlanRuta, datos: DatosRuta): PlanRuta {
  const codigos = new Set(datos.clientes.map((c) => c.codigo));
  const dias = plan.dias
    .map((d) => ({ ...d, paradas: d.paradas.filter((p) => codigos.has(p.codigo)) }))
    .filter((d) => d.paradas.length);
  return dias.length ? { ...plan, dias } : planPorReglas(datos);
}

const respuesta = (datos: DatosRuta, clave: string, plan: PlanRuta | undefined) => ({
  ...datos,
  plan: plan ? vigente(plan, datos) : planPorReglas(datos),
  ia: { disponible: iaDisponible(), ...(trabajos.get(clave) ?? { estado: null }) },
});

function armarEnSegundoPlano(u: Usuario, analista: string | undefined, datos: DatosRuta, clave: string) {
  trabajos.set(clave, { estado: "ARMANDO" });
  const inicio = Date.now();
  planConIa(datos)
    .then(async (plan) => {
      if (plan.origen === "IA") {
        cacheIa.set(clave, plan);
        const r = await execProcedure("meta.save_ruta_plan_ia", { ...req(u, analista), plan });
        if (r.error !== undefined) console.warn(`[RUTA] el plan quedó solo en memoria (no se pudo guardar en la base): ${r.error}`);
      }
      trabajos.set(clave, { estado: "LISTO", aviso: plan.aviso });
      console.log(`[RUTA] plan ${plan.origen} listo en ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
    })
    .catch((e: unknown) => {
      console.error("[RUTA] no se pudo armar con IA:", e);
      trabajos.set(clave, { estado: "ERROR", error: e instanceof ErrorApi || e instanceof Error ? e.message : "Error desconocido." });
    });
}

export const rutasRuta = new Elysia({ prefix: "/ruta", tags: ["Mi Ruta"] })
  .use(autenticacion)
  .get(
    "/",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      const clave = `${query.analista ?? u.id}|${hoy()}`;
      const [datos, plan] = await Promise.all([datosDe(u, query.analista), planGuardado(u, query.analista, clave)]);
      return respuesta(datos, clave, plan);
    },
    {
      query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
      detail: {
        summary: "Clientes sugeridos (acción, canal y motivo) y plan de visitas y llamadas de los próximos días",
        description: "`ia.estado`: ARMANDO mientras la IA trabaja; LISTO (con `aviso` si quedó por reglas) o ERROR al terminar.",
      },
    },
  )
  .post(
    "/ia",
    async ({ usuario, body }) => {
      const u = exigirSesion(usuario);
      if (!iaDisponible()) throw new ErrorApi(503, "LLM_NO_CONFIGURADO", "Falta LLM_API_KEY en api/.env para usar la IA.");
      const datos = await datosDe(u, body.analista);
      const clave = `${body.analista ?? u.id}|${hoy()}`;
      // si ya hay uno en curso (doble clic, otra pestaña) no se lanza otro
      if (trabajos.get(clave)?.estado !== "ARMANDO") armarEnSegundoPlano(u, body.analista, datos, clave);
      return respuesta(datos, clave, await planGuardado(u, body.analista, clave));
    },
    {
      body: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
      detail: {
        summary: "Inicia en segundo plano el plan de la ruta con la IA (orden del recorrido y consejo por cliente); el resultado se consulta con GET /ruta",
      },
    },
  );
