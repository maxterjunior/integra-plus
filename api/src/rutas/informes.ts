import { Elysia, t } from "elysia";
import {
  agenciaDeAnalista,
  agenciasJefatura,
  autenticacion,
  esInstitucional,
  exigirAccesoAnalista,
  exigirJefaturaDe,
  exigirRol,
  exigirSesion,
  type Usuario,
} from "../auth";
import { ahora } from "../config";
import { sql } from "../db";
import { conflicto, noEncontrado, prohibido } from "../errores";
import { verificarInforme } from "../reglas/informe";
import { aprobacion, bitacora, ipDe, sumarPeriodo } from "../servicios/comun";
import { generarBorrador, llmDisponible, modeloLlm } from "../servicios/llm";

async function informePorId(id: string) {
  const [i] = await sql`
    select i.informe_id, i.analista_id, u.nombres || ' ' || u.apellidos as analista, an.agencia_id, i.periodo_id,
           i.estado, i.tabla_entrada, i.aprobado_en, ap.nombres || ' ' || ap.apellidos as aprobado_por
    from inf.informe i
    join org.analista an on an.analista_id = i.analista_id
    join org.usuario u on u.usuario_id = i.analista_id
    left join org.usuario ap on ap.usuario_id = i.aprobado_por
    where i.informe_id = ${id}`;
  if (!i) throw noEncontrado("El informe");
  return i;
}

/** Tabla de entrada citable [T1..T11] desde los KPIs del mes y el anterior (mismo formato que los informes cargados). */
async function tablaEntrada(analista: string, periodo: number) {
  const anterior = sumarPeriodo(periodo, -1);
  const kpis = await sql`
    select periodo_id, indicador_id, valor::float8 from kpi.indicador_valor
    where analista_id = ${analista} and periodo_id in (${periodo}, ${anterior})`;
  const v = (p: number, ind: string) =>
    (kpis.find((k: { periodo_id: number; indicador_id: string }) => k.periodo_id === p && k.indicador_id === ind)?.valor as number | undefined) ?? 0;
  const [ret] = await sql`
    select o.monto_vigente::float8 as monto from meta.oferta o join meta.ciclo c using (ciclo_id)
    where o.analista_id = ${analista} and c.periodo_id = ${periodo} and o.nivel_meta = 'RETADORA'`;
  const col = v(periodo, "COLOCACION");
  const meta = ret?.monto ?? 0;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    T1: ["COLOCACION", col],
    T2: ["META_RETADORA", meta],
    T3: ["CUMPLIMIENTO", meta ? Math.round((col / meta) * 100) : 0],
    T4: ["MORA_30", r1(v(periodo, "MORA_30") * 100)],
    T5: ["MORA_30_ANT", r1(v(anterior, "MORA_30") * 100)],
    T6: ["RENOVACIONES", v(periodo, "RENOVACIONES")],
    T7: ["RENOVABLES", v(periodo, "RENOVABLES")],
    T8: ["CLIENTES_NUEVOS", v(periodo, "CLIENTES_NUEVOS")],
    T9: ["TASA_DEVOLUCION", Math.round(v(periodo, "TASA_DEVOLUCION") * 100)],
    T10: ["TASA_DEVOLUCION_ANT", Math.round(v(anterior, "TASA_DEVOLUCION") * 100)],
    T11: ["SATISFACCION", r1(v(periodo, "SATISFACCION"))],
  };
}

async function guardarBorradorIa(u: Usuario, i: Awaited<ReturnType<typeof informePorId>>, ip: string | null) {
  const g = await generarBorrador(i.tabla_entrada, { nombre: i.analista.split(" ")[0], periodo: i.periodo_id });
  return sql.begin(async (tx) => {
    const [{ n }] = await tx`select coalesce(max(version), 0)::int + 1 as n from inf.informe_version where informe_id = ${i.informe_id}`;
    await tx`
      insert into inf.informe_version (informe_id, version, origen, modelo_llm, prompt, contenido, cifras_total, cifras_ok,
                                       terminos_prohibidos, creado_por, creado_en)
      values (${i.informe_id}, ${n}, 'LLM', ${modeloLlm()}, ${g.prompt}, ${g.contenido}::jsonb, ${g.verificacion.total},
              ${g.verificacion.ok}, ${g.verificacion.terminosProhibidos}::jsonb, ${u.id}, ${ahora()})`;
    for (const c of g.verificacion.cifras)
      await tx`
        insert into inf.informe_cifra (informe_id, version, orden, texto_cifra, indicador_id, valor_tabla, coincide)
        values (${i.informe_id}, ${n}, ${c.orden}, ${c.texto},
                (select indicador_id from kpi.indicador_def where indicador_id = ${c.indicador}), ${c.valorTabla}, ${c.coincide})`;
    await bitacora(tx, u, "GENERAR_INFORME_IA", "inf.informe", i.informe_id, null,
      { version: n, modelo: modeloLlm(), cifras_ok: g.verificacion.ok, cifras_total: g.verificacion.total, intentos: g.intentos }, ip);
    return {
      informe_id: i.informe_id,
      version: n,
      contenido: g.contenido,
      verificacion: g.verificacion,
      intentos: g.intentos,
      aprobable: g.verificacion.total > 0 && g.verificacion.ok === g.verificacion.total && g.verificacion.terminosProhibidos.length === 0,
    };
  });
}

export const rutasInformes =new Elysia({ prefix: "/informes", tags: ["Informes"] })
  .use(autenticacion)
  .get(
    "/",
    async ({ usuario, query }) => {
      const u = exigirSesion(usuario);
      if (query.analista) await exigirAccesoAnalista(u, query.analista);
      const soloPropios = !esInstitucional(u) && agenciasJefatura(u).length === 0;
      const ag = esInstitucional(u) ? null : agenciasJefatura(u);
      return sql`
        select i.informe_id, i.analista_id, u.nombres || ' ' || u.apellidos as analista, i.periodo_id, i.estado,
               v.version, v.origen, v.cifras_total, v.cifras_ok
        from inf.informe i
        join org.analista an on an.analista_id = i.analista_id
        join org.usuario u on u.usuario_id = i.analista_id
        left join lateral (select version, origen, cifras_total, cifras_ok from inf.informe_version
                           where informe_id = i.informe_id order by version desc limit 1) v on true
        where (${query.analista ?? null}::uuid is null or i.analista_id = ${query.analista ?? null}::uuid)
          and (${query.periodo ?? null}::int is null or i.periodo_id = ${query.periodo ?? null}::int)
          and (${query.estado ?? null}::text is null or i.estado = ${query.estado ?? null}::text)
          and (not ${soloPropios}::boolean or (i.analista_id = ${u.id}::uuid and i.estado = 'PUBLICADO'))
          and (${ag === null || soloPropios}::boolean or an.agencia_id = any(${ag ?? []}::int[]))
        order by i.periodo_id desc, analista`;
    },
    {
      query: t.Object({
        analista: t.Optional(t.String({ format: "uuid" })),
        periodo: t.Optional(t.Numeric()),
        estado: t.Optional(t.String()),
      }),
      detail: { summary: "Informes visibles (el analista solo ve los publicados)" },
    },
  )
  .get(
    "/:id",
    async ({ usuario, params }) => {
      const u = exigirSesion(usuario);
      const i = await informePorId(params.id);
      await exigirAccesoAnalista(u, i.analista_id);
      if (u.id === i.analista_id && i.estado !== "PUBLICADO") throw prohibido("Tu informe aún no está publicado.");
      const versiones = await sql`
        select v.version, v.origen, v.modelo_llm, v.contenido, v.cifras_total, v.cifras_ok, v.terminos_prohibidos,
               v.creado_en, u.nombres || ' ' || u.apellidos as autor
        from inf.informe_version v left join org.usuario u on u.usuario_id = v.creado_por
        where v.informe_id = ${i.informe_id} order by v.version`;
      const ultima = versiones.at(-1)?.version ?? 0;
      const cifras = await sql`
        select orden, texto_cifra, indicador_id, valor_tabla::float8, coincide
        from inf.informe_cifra where informe_id = ${i.informe_id} and version = ${ultima} order by orden`;
      return { ...i, versiones, cifras };
    },
    { params: t.Object({ id: t.String({ format: "uuid" }) }), detail: { summary: "Informe con sus versiones y la verificación de cifras" } },
  )
  .post(
    "/:id/versiones",
    async ({ usuario, params, body, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const i = await informePorId(params.id);
      exigirJefaturaDe(u, i.agencia_id);
      if (!["BORRADOR", "EN_REVISION"].includes(i.estado)) throw conflicto("ESTADO_INVALIDO", `El informe está ${i.estado}.`);
      const v = verificarInforme(body.contenido, i.tabla_entrada);
      return sql.begin(async (tx) => {
        const [{ n }] = await tx`select coalesce(max(version), 0)::int + 1 as n from inf.informe_version where informe_id = ${i.informe_id}`;
        await tx`
          insert into inf.informe_version (informe_id, version, origen, contenido, cifras_total, cifras_ok,
                                           terminos_prohibidos, creado_por, creado_en)
          values (${i.informe_id}, ${n}, 'EDICION_HUMANA', ${body.contenido}::jsonb, ${v.total}, ${v.ok},
                  ${v.terminosProhibidos}::jsonb, ${u.id}, ${ahora()})`;
        for (const c of v.cifras)
          await tx`
            insert into inf.informe_cifra (informe_id, version, orden, texto_cifra, indicador_id, valor_tabla, coincide)
            values (${i.informe_id}, ${n}, ${c.orden}, ${c.texto},
                    (select indicador_id from kpi.indicador_def where indicador_id = ${c.indicador}), ${c.valorTabla}, ${c.coincide})`;
        await tx`update inf.informe set estado = 'EN_REVISION' where informe_id = ${i.informe_id}`;
        await bitacora(tx, u, "EDITAR_INFORME", "inf.informe", i.informe_id, null, { version: n, cifras_ok: v.ok, cifras_total: v.total }, ipDe(server, request));
        return { version: n, verificacion: v, aprobable: v.ok === v.total && v.terminosProhibidos.length === 0 };
      });
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        contenido: t.Object(
          {
            resumen: t.String(),
            fortalezas: t.Array(t.String()),
            para_atender: t.Array(t.String()),
            sugerencias: t.Array(t.String()),
            satisfaccion: t.Optional(t.String()),
          },
          { description: "Cada cifra debe citar su fila con [Tn], por ejemplo 'S/ 104.200 [T1]'" },
        ),
      }),
      detail: { summary: "Jefatura guarda una edición del informe; se verifican las cifras contra la tabla de entrada" },
    },
  )
  .get("/ia", () => ({ disponible: llmDisponible(), modelo: llmDisponible() ? modeloLlm() : null }), {
    detail: { summary: "Indica si la generación de borradores con IA está configurada" },
  })
  .post(
    "/:id/generar",
    async ({ usuario, params, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const i = await informePorId(params.id);
      exigirJefaturaDe(u, i.agencia_id);
      if (!["BORRADOR", "EN_REVISION"].includes(i.estado))
        throw conflicto("ESTADO_INVALIDO", `El informe está ${i.estado}: ya no se regenera.`);
      return guardarBorradorIa(u, i, ipDe(server, request));
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      detail: { summary: "Genera una nueva versión del informe con el LLM y verifica sus cifras" },
    },
  )
  .post(
    "/",
    async ({ usuario, body, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const agencia = await agenciaDeAnalista(body.analista);
      exigirJefaturaDe(u, agencia);
      const [p] = await sql`select estado from kpi.periodo where periodo_id = ${body.periodo}`;
      if (!p) throw noEncontrado("El periodo");
      if (p.estado !== "CERRADO") throw conflicto("PERIODO_ABIERTO", "El informe se genera cuando el mes está cerrado.");
      const [existe] = await sql`select informe_id from inf.informe where analista_id = ${body.analista} and periodo_id = ${body.periodo}`;
      if (existe) throw conflicto("YA_EXISTE", "Ese informe ya existe; usa /informes/:id/generar para una nueva versión.", existe.informe_id);
      const tabla = await tablaEntrada(body.analista, body.periodo);
      const [nuevo] = await sql`
        insert into inf.informe (analista_id, periodo_id, tabla_entrada, estado)
        values (${body.analista}, ${body.periodo}, ${tabla}::jsonb, 'BORRADOR') returning informe_id`;
      const i = await informePorId(nuevo.informe_id);
      return guardarBorradorIa(u, i, ipDe(server, request));
    },
    {
      body: t.Object({ analista: t.String({ format: "uuid" }), periodo: t.Integer({ minimum: 202201, maximum: 209912 }) }),
      detail: { summary: "Crea el informe de un mes cerrado (tabla desde los KPIs) y genera su borrador con IA" },
    },
  )
  .post(
    "/:id/aprobar",
    async ({ usuario, params, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const i = await informePorId(params.id);
      exigirJefaturaDe(u, i.agencia_id);
      if (!["BORRADOR", "EN_REVISION"].includes(i.estado)) throw conflicto("ESTADO_INVALIDO", `El informe está ${i.estado}.`);
      const [v] = await sql`
        select version, cifras_total, cifras_ok, coalesce(jsonb_array_length(terminos_prohibidos), 0) as prohibidos
        from inf.informe_version where informe_id = ${i.informe_id} order by version desc limit 1`;
      if (!v) throw conflicto("SIN_VERSION", "El informe no tiene contenido.");
      if (v.cifras_ok !== v.cifras_total || v.prohibidos > 0)
        throw conflicto("VERIFICACION_FALLIDA", `La versión ${v.version} tiene ${v.cifras_total - v.cifras_ok} cifra(s) que no coinciden o lenguaje no permitido.`);
      return sql.begin(async (tx) => {
        await tx`update inf.informe set estado = 'APROBADO', aprobado_por = ${u.id}, aprobado_en = ${ahora()} where informe_id = ${i.informe_id}`;
        await aprobacion(tx, { objetoTipo: "INFORME", objetoId: i.informe_id, etapa: "APROBACION", actor: u, rol: "JEFATURA", decision: "APROBADO" });
        await bitacora(tx, u, "APROBAR_INFORME", "inf.informe", i.informe_id, { estado: i.estado }, { estado: "APROBADO", version: v.version }, ipDe(server, request));
        return { informe_id: i.informe_id, estado: "APROBADO", version: v.version };
      });
    },
    { params: t.Object({ id: t.String({ format: "uuid" }) }), detail: { summary: "Aprueba el informe si todas las cifras están verificadas" } },
  )
  .post(
    "/:id/publicar",
    async ({ usuario, params, request, server }) => {
      const u = exigirRol(usuario, "JEFATURA");
      const i = await informePorId(params.id);
      exigirJefaturaDe(u, i.agencia_id);
      if (i.estado !== "APROBADO") throw conflicto("ESTADO_INVALIDO", "Solo se publica un informe aprobado.");
      await sql.begin(async (tx) => {
        await tx`update inf.informe set estado = 'PUBLICADO' where informe_id = ${i.informe_id}`;
        await bitacora(tx, u, "PUBLICAR_INFORME", "inf.informe", i.informe_id, { estado: "APROBADO" }, { estado: "PUBLICADO" }, ipDe(server, request));
      });
      return { informe_id: i.informe_id, estado: "PUBLICADO" };
    },
    { params: t.Object({ id: t.String({ format: "uuid" }) }), detail: { summary: "Publica el informe para que el analista lo vea" } },
  );
