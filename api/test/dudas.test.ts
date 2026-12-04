/**
 * Buzón de dudas, cursos y puntos de desarrollo (postgres/col, postgres/mis/cursos.sql, postgres/inc/desarrollo.sql)
 * y el armado de la respuesta de la IA (api/src/servicios/dudas.ts, sin llamar al LLM).
 * Necesitan la base con postgres/migracion_colaboracion.sql aplicada y las funciones instaladas (`bun run db:funciones`).
 * Todo lo que escribe se hace en transacciones revertidas.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { normalizarCitas, respuestaPorReglas, type ContextoDuda } from "../src/servicios/dudas";

const HOY = "2026-12-19";
const AHORA = "2026-12-19T10:00:00-05:00";

/** Corre los pasos en una transacción revertida; devuelve lo que retornan o el HINT del primer error. */
async function sinGrabar<T>(pasos: (tx: typeof sql) => Promise<T>): Promise<{ r?: T; hint?: string }> {
  const ROLLBACK = new Error("rollback");
  let salida: { r?: T; hint?: string } = {};
  await sql
    .begin(async (tx) => {
      try {
        salida = { r: await pasos(tx as unknown as typeof sql) };
      } catch (e) {
        salida = { hint: (e as { hint?: string }).hint };
      }
      throw ROLLBACK;
    })
    .catch((err) => {
      if (err !== ROLLBACK) throw err;
    });
  return salida;
}

const llamar = async (tx: typeof sql, fn: string, req: Record<string, unknown>) =>
  (await tx.unsafe(`select ${fn}($1::json) as r`, [{ hoy: HOY, ahora: AHORA, ...req }]))[0].r;

async function rosa(): Promise<string> {
  const [f] = await sql`select usuario_id::text as id from org.usuario where email like 'rosa.vasquez41%'`;
  return f.id;
}

/** Un cliente en cobranza de la ruta de Rosa. */
async function clienteEnCobranza(a: string): Promise<string> {
  const [{ r }] = await sql`select meta.get_ruta_clientes(${{ usuario_id: a, hoy: HOY, limite: 40 }}::json) as r`;
  return r.clientes.find((c: { accion: string }) => c.accion === "COBRANZA").cliente_id;
}

/** Crea la duda, guarda una respuesta de IA armada a mano y devuelve el id de la duda y de un colega invitado. */
async function dudaConColega(tx: typeof sql, a: string, cliente: string) {
  const { duda_id } = await llamar(tx, "col.save_duda", { usuario_id: a, texto: "¿Cómo abordo a este cliente con atraso?", cliente_id: cliente });
  await llamar(tx, "col.save_respuesta_ia", { usuario_id: a, duda_id, texto: "Respuesta [1]", fuentes: ["LEY-29571-COBRANZA", "NO-EXISTE"], modelo: "prueba" });
  const [inv] = await tx`select analista_id::text as id from col.invitacion where duda_id = ${duda_id} order by analista_id limit 1`;
  return { duda_id: duda_id as string, colega: inv?.id as string };
}

describe("col.buscar_normativa (recuperación del RAG)", () => {
  const primero = async (q: string) => (await sql`select codigo from col.buscar_normativa(${q}, 3)`)[0]?.codigo;

  test("encuentra la norma de cada duda aunque venga sin tildes", async () => {
    expect(await primero("¿Puedo llamar a un cliente moroso el domingo?")).toBe("LEY-29571-COBRANZA");
    expect(await primero("cuanta provision si el cliente pasa a deficiente")).toBe("SBS-11356-PROVISIONES");
    expect(await primero("el cliente quiere pagar por adelantado, le cobro comision?")).toBe("SBS-3274-PAGO-ANTICIPADO");
    expect(await primero("un tercero paga las cuotas en efectivo")).toBe("SBS-2660-LAFT");
  });

  test("sin palabras con contenido no devuelve nada", async () => {
    expect(await primero("¿y eso?")).toBeUndefined();
  });
});

describe("buzón de dudas", () => {
  test("la IA invita a colegas activos con éxito en clientes parecidos; solo se guardan fuentes reales", async () => {
    const a = await rosa();
    const cliente = await clienteEnCobranza(a);
    const { r } = await sinGrabar(async (tx) => {
      const { duda_id } = await dudaConColega(tx, a, cliente);
      return llamar(tx, "col.get_duda", { usuario_id: a, duda_id });
    });
    expect(r.accion).toBe("COBRANZA");
    expect(r.ia_estado).toBe("LISTA");
    expect(r.cliente.codigo).toHaveLength(8);
    expect(r.mensajes[0].es_ia).toBe(true);
    expect(r.mensajes[0].fuentes.map((f: { codigo: string }) => f.codigo)).toEqual(["LEY-29571-COBRANZA"]);
    expect(r.invitados.length).toBeGreaterThan(0);
    for (const i of r.invitados) {
      expect(i.analista_id).not.toBe(a);
      expect(i.motivo.casos).toBeGreaterThanOrEqual(3);
      expect(i.motivo.criterio).toBe("NORMALIZO_ATRASO");
    }
  });

  test("el colega invitado responde y ve el perfil del cliente, pero no su código", async () => {
    const a = await rosa();
    const cliente = await clienteEnCobranza(a);
    const { r } = await sinGrabar(async (tx) => {
      const { duda_id, colega } = await dudaConColega(tx, a, cliente);
      await llamar(tx, "col.save_mensaje", { usuario_id: colega, duda_id, texto: "Visítalo temprano y lleva una propuesta." });
      return llamar(tx, "col.get_duda", { usuario_id: colega, duda_id });
    });
    expect(r.soy_invitado).toBe(true);
    expect(r.cliente.codigo).toBeUndefined();
    expect(r.cliente.sector).toBeTruthy();
    expect(r.mensajes.at(-1).autor_id).toBeTruthy();
  });

  test("'me ayudó' da los puntos de la regla DESARROLLO una sola vez", async () => {
    const a = await rosa();
    const cliente = await clienteEnCobranza(a);
    const { r } = await sinGrabar(async (tx) => {
      const { duda_id, colega } = await dudaConColega(tx, a, cliente);
      const { mensaje_id } = await llamar(tx, "col.save_mensaje", { usuario_id: colega, duda_id, texto: "Te cuento cómo lo hice yo." });
      const primera = await llamar(tx, "col.marcar_util", { usuario_id: a, mensaje_id });
      const segunda = await llamar(tx, "col.marcar_util", { usuario_id: a, mensaje_id });
      const [mov] = await tx`select origen, puntos, estado from inc.libro_puntos where idempotency_key = ${"COLAB:" + mensaje_id}`;
      return { primera, segunda, mov };
    });
    expect(r!.primera.puntos).toBe(40);
    expect(r!.segunda.puntos).toBe(0);
    expect(r!.mov).toMatchObject({ origen: "COLABORACION", puntos: 40, estado: "VALIDADO" });
  });

  test("solo quien preguntó marca qué le ayudó, y solo un invitado puede responder", async () => {
    const a = await rosa();
    const cliente = await clienteEnCobranza(a);
    const marcaElColega = await sinGrabar(async (tx) => {
      const { duda_id, colega } = await dudaConColega(tx, a, cliente);
      const { mensaje_id } = await llamar(tx, "col.save_mensaje", { usuario_id: colega, duda_id, texto: "Mi respuesta." });
      return llamar(tx, "col.marcar_util", { usuario_id: colega, mensaje_id });
    });
    expect(marcaElColega.hint).toBe("PROHIBIDO|403");

    const respondeUnExtrano = await sinGrabar(async (tx) => {
      const { duda_id } = await dudaConColega(tx, a, cliente);
      const [x] = await tx`select analista_id::text as id from org.analista where analista_id <> ${a}
                           and analista_id not in (select analista_id from col.invitacion where duda_id = ${duda_id})
                           and agencia_id <> (select agencia_id from org.analista where analista_id = ${a}) limit 1`;
      return llamar(tx, "col.save_mensaje", { usuario_id: x.id, duda_id, texto: "Hola" });
    });
    expect(respondeUnExtrano.hint).toBe("PROHIBIDO|403");
  });

  test("no se puede preguntar por un cliente de otra cartera", async () => {
    const a = await rosa();
    const { hint } = await sinGrabar(async (tx) => {
      const [c] = await tx`select c.cliente_id::text as id from core.credito c where c.analista_origen_id <> ${a}
                           and not exists (select 1 from core.credito x where x.cliente_id = c.cliente_id and x.analista_origen_id = ${a})
                           and not exists (select 1 from core.asignacion_cartera ac join core.credito y using (credito_id)
                                           where y.cliente_id = c.cliente_id and ac.analista_id = ${a}) limit 1`;
      return llamar(tx, "col.save_duda", { usuario_id: a, texto: "¿Cómo lo abordo? Es urgente.", cliente_id: c.id });
    });
    expect(hint).toBe("PROHIBIDO|403");
  });
});

describe("cursos y simulador de desarrollo", () => {
  // primer microcurso activo del nivel indicado, con el índice de la respuesta correcta de su reto
  const microcurso = async (tx: typeof sql, nivel: number) =>
    (
      await tx`select curso_id, puntos, (select (o.i - 1)::int from jsonb_array_elements(contenido->'opciones') with ordinality o(v, i)
                                         where (o.v->>'ok')::boolean limit 1) as correcta
               from mis.curso where activo and nivel = ${nivel} order by curso_id limit 1`
    )[0] as { curso_id: number; puntos: number; correcta: number };

  test("completar un microcurso con el reto bien respondido da sus puntos y no se puede registrar dos veces", async () => {
    const a = await rosa();
    const { r } = await sinGrabar(async (tx) => {
      const c = await microcurso(tx, 1);
      const hecho = await llamar(tx, "mis.save_curso_completado", { usuario_id: a, curso_id: c.curso_id, respuesta: c.correcta });
      const lista = await llamar(tx, "mis.get_cursos", { usuario_id: a });
      return { c, hecho, lista };
    });
    expect(r!.hecho.puntos).toBe(r!.c.puntos);
    expect(r!.lista.mes.cursos).toBeGreaterThanOrEqual(1);
    expect(r!.lista.cursos.some((c: { completado_en: string | null }) => c.completado_en)).toBe(true);

    const doble = await sinGrabar(async (tx) => {
      const c = await microcurso(tx, 1);
      await llamar(tx, "mis.save_curso_completado", { usuario_id: a, curso_id: c.curso_id, respuesta: c.correcta });
      return llamar(tx, "mis.save_curso_completado", { usuario_id: a, curso_id: c.curso_id, respuesta: c.correcta });
    });
    expect(doble.hint).toBe("DUPLICADO|409");
  });

  test("el reto mal respondido no completa el curso y los de un nivel mayor están bloqueados", async () => {
    const a = await rosa();
    const mal = await sinGrabar(async (tx) => {
      const c = await microcurso(tx, 1);
      return llamar(tx, "mis.save_curso_completado", { usuario_id: a, curso_id: c.curso_id, respuesta: c.correcta === 0 ? 1 : 0 });
    });
    expect(mal.hint).toBe("RESPUESTA_INCORRECTA|422");
    const bloqueado = await sinGrabar(async (tx) => {
      const c = await microcurso(tx, 3);
      return llamar(tx, "mis.save_curso_completado", { usuario_id: a, curso_id: c.curso_id, respuesta: c.correcta });
    });
    expect(bloqueado.hint).toBe("NIVEL_INSUFICIENTE|422");
  });

  test("colaborar y aprender suman puntos, no monto, y respetan el tope del mes", async () => {
    const a = await rosa();
    const { r } = await sinGrabar(async (tx) => {
      const base = await llamar(tx, "meta.simular_meta", { usuario_id: a, renovaciones: 4, nuevos: 2, recuperados: 1 });
      const con = await llamar(tx, "meta.simular_meta", { usuario_id: a, renovaciones: 4, nuevos: 2, recuperados: 1, colaboraciones: 20, minicursos: 2, cursos: 1 });
      return { base, con };
    });
    const { base, con } = r!;
    expect(con.colocacion).toBe(base.colocacion);
    expect(con.bono).toBe(base.bono);
    const des = con.desarrollo;
    expect(des.contadas.colaboraciones).toBe(des.regla.colaboracion.tope_mes - des.mes.colaboraciones);
    expect(des.topado).toBe(true);
    expect(con.puntos_detalle.colaboracion).toBe(des.contadas.colaboraciones * des.regla.colaboracion.puntos_util);
    expect(con.puntos_detalle.aprendizaje).toBe(des.contadas.cursos * 60 + des.contadas.minicursos * 20);
    expect(con.puntos).toBe(base.puntos + con.puntos_detalle.colaboracion + con.puntos_detalle.aprendizaje);
  });
});

describe("respuesta de la IA", () => {
  const docs = [{ codigo: "A" }, { codigo: "B" }, { codigo: "C" }];

  test("renumera las citas en orden de aparición y quita las que no existen", () => {
    const r = normalizarCitas("Primero [D3]. Luego [D1] y otra vez [D3]. Inventada [D9].", docs);
    expect(r.fuentes).toEqual(["C", "A"]);
    expect(r.texto).toBe("Primero [1]. Luego [2] y otra vez [1]. Inventada.");
  });

  test("acepta citas sin la D, que algunos modelos omiten", () => {
    expect(normalizarCitas("Algo [2] y más [D1].", docs)).toEqual({ texto: "Algo [1] y más [2].", fuentes: ["B", "A"] });
  });

  test("junta citas repetidas seguidas", () => {
    expect(normalizarCitas("Algo [D1][D1].", docs).texto).toBe("Algo [1].");
  });

  test("sin LLM responde con los fragmentos encontrados y los colegas", () => {
    const c: ContextoDuda = {
      duda_id: "x",
      texto: "duda",
      accion: "COBRANZA",
      cliente: null,
      documentos: [{ codigo: "LEY", titulo: "Cobranza", fuente: "Ley", texto: "Primera frase. Segunda frase.", relevancia: 3 }],
      expertos: [{ analista_id: "1", nombre: "Ana Pérez", agencia: "Virú", misma_agencia: true, criterio: "NORMALIZO_ATRASO", casos: 10, exitos: 9, tasa_exito: 0.9 }],
    };
    const r = respuestaPorReglas(c);
    expect(r.modelo).toBe("REGLAS");
    expect(r.fuentes).toEqual(["LEY"]);
    expect(r.texto).toContain("Primera frase. [1]");
    expect(r.texto).toContain("Ana Pérez");
  });
});
