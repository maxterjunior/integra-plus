import { Elysia, t } from "elysia";
import { autenticacion, contexto, exigirSesion, type Usuario } from "../auth";
import { hoy } from "../config";
import { proc } from "../db";
import { iaDisponible, planConIa, planPorReglas, type DatosRuta, type PlanRuta } from "../servicios/ruta";

/**
 * Ruta sugerida de gestión de clientes. La lista la decide la base (meta.get_ruta_clientes); el plan por días
 * sale por reglas al instante y, a pedido, redactado por la IA. El plan con IA se guarda en memoria por analista y
 * día para no volver a pagar la llamada en cada visita a la pantalla (se pierde al reiniciar la API, a propósito:
 * es una sugerencia, no un registro).
 */
const cacheIa = new Map<string, PlanRuta>();

const datosDe = (u: Usuario, analista?: string) =>
  proc<DatosRuta>("meta.get_ruta_clientes", { ...contexto(u, null), analista_id: analista });

export const rutasRuta = new Elysia({ prefix: "/ruta", tags: ["Mi Ruta"] })
  .use(autenticacion)
  .get(
    "/",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      const datos = await datosDe(u, query.analista);
      const clave = `${query.analista ?? u.id}|${hoy()}`;
      return { ...datos, plan: cacheIa.get(clave) ?? planPorReglas(datos), ia: { disponible: iaDisponible() } };
    },
    {
      query: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
      detail: { summary: "Clientes sugeridos (acción, canal y motivo) y plan de visitas y llamadas de los próximos días" },
    },
  )
  .post(
    "/ia",
    async ({ usuario, body }) => {
      const u = exigirSesion(usuario);
      const datos = await datosDe(u, body.analista);
      const clave = `${body.analista ?? u.id}|${hoy()}`;
      const plan = await planConIa(datos);
      if (plan.origen === "IA") cacheIa.set(clave, plan);
      return { ...datos, plan, ia: { disponible: true } };
    },
    {
      body: t.Object({ analista: t.Optional(t.String({ format: "uuid" })) }),
      detail: { summary: "Arma el plan de la ruta con la IA (orden del recorrido y consejo por cliente), verificado contra la lista" },
    },
  );
