/**
 * Ruta sugerida de clientes (postgres/meta/ruta/get_ruta_clientes.sql y api/src/servicios/ruta.ts).
 * Necesitan la base levantada, cargada con etl/generar_sintetico.py y las funciones instaladas (`bun run db:funciones`).
 * La función es de solo lectura; el LLM no se llama: se prueba el verificador con respuestas armadas a mano.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { CAPACIDAD, cierresParaMeta, diasHabiles, planPorReglas, verificarRespuesta, type DatosRuta } from "../src/servicios/ruta";

const HOY = "2026-12-19";

const ruta = async (req: Record<string, unknown>): Promise<DatosRuta> =>
  (await sql`select meta.get_ruta_clientes(${{ hoy: HOY, ...req }}::json) as r`)[0].r;

async function analistaConCartera(): Promise<string> {
  const [f] = await sql`select ac.analista_id::text as id from core.asignacion_cartera ac
                        join org.usuario_rol r on r.usuario_id = ac.analista_id and r.rol_id = 'ANALISTA'
                        where ac.hasta is null group by 1 order by count(*) desc limit 1`;
  return f.id;
}

describe("meta.get_ruta_clientes", () => {
  test("lista priorizada: cobranzas primero, canal válido y motivos explicados", async () => {
    const a = await analistaConCartera();
    const d = await ruta({ usuario_id: a, limite: 40 });
    expect(d.clientes.length).toBeGreaterThan(0);
    expect(d.clientes.map((c) => c.prioridad)).toEqual(d.clientes.map((_, i) => i + 1));
    const puntajes = d.clientes.map((c) => c.puntaje);
    expect(puntajes).toEqual([...puntajes].sort((x, y) => y - x));
    for (const c of d.clientes) {
      expect(["VISITA", "LLAMADA"]).toContain(c.canal);
      expect(c.motivos.length).toBeGreaterThan(0);
      if (c.accion === "COBRANZA") expect(c.dias_atraso).toBeGreaterThan(30);
      if (c.accion === "COBRANZA_PREVENTIVA") expect(c.dias_atraso).toBeGreaterThan(0);
      if (c.accion === "RENOVAR" || c.accion === "RECUPERAR") expect(c.monto_potencial).toBeGreaterThan(0);
      else expect(c.monto_potencial).toBe(0);
    }
    expect(d.resumen?.clientes).toBe(d.clientes.length);
  });

  test("respeta el límite y no deja ver la cartera de otro analista", async () => {
    const a = await analistaConCartera();
    expect((await ruta({ usuario_id: a, limite: 5 })).clientes.length).toBeLessThanOrEqual(5);
    const [{ otro }] = await sql`select u.usuario_id::text as otro from org.usuario_rol u join org.analista x on x.analista_id = u.usuario_id
                                 where u.rol_id = 'ANALISTA' and x.agencia_id <> (select agencia_id from org.analista where analista_id = ${a})
                                 limit 1`;
    const err = await ruta({ usuario_id: otro, analista_id: a }).catch((e) => e);
    expect(err.hint).toBe("PROHIBIDO|403");
  });
});

describe("plan de la ruta", () => {
  test("por reglas: días hábiles, capacidad por canal y cada cliente una sola vez", async () => {
    const d = await ruta({ usuario_id: await analistaConCartera(), limite: 40 });
    const plan = planPorReglas(d);
    const codigos = plan.dias.flatMap((x) => x.paradas.map((p) => p.codigo));
    expect(new Set(codigos).size).toBe(codigos.length);
    const canal = new Map(d.clientes.map((c) => [c.codigo, c.canal]));
    for (const dia of plan.dias) {
      expect(new Date(`${dia.fecha}T12:00:00Z`).getUTCDay()).not.toBe(0);
      expect(dia.paradas.filter((p) => canal.get(p.codigo) === "VISITA").length).toBeLessThanOrEqual(CAPACIDAD.VISITA);
      expect(dia.paradas.filter((p) => canal.get(p.codigo) === "LLAMADA").length).toBeLessThanOrEqual(CAPACIDAD.LLAMADA);
    }
    // las cobranzas (vencidas) caen el primer día
    const cobranzas = d.clientes.filter((c) => c.accion === "COBRANZA").map((c) => c.codigo);
    for (const cod of cobranzas.slice(0, CAPACIDAD.VISITA)) expect(plan.dias[0]?.paradas.map((p) => p.codigo)).toContain(cod);
  });

  test("días hábiles saltan el domingo", () => {
    expect(diasHabiles("2026-12-19", 10)).toEqual(["2026-12-19", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
    expect(diasHabiles("2026-12-31", 0)).toEqual(["2026-12-31"]);
  });

  test("cierres para la meta: suma potenciales en orden de prioridad", async () => {
    const d = await ruta({ usuario_id: await analistaConCartera(), limite: 40 });
    const n = cierresParaMeta(d);
    if (n !== null && n > 0) {
      const suma = d.clientes.filter((c) => c.monto_potencial > 0).slice(0, n).reduce((s, c) => s + c.monto_potencial, 0);
      expect(suma).toBeGreaterThanOrEqual(d.meta.falta);
    }
  });

  test("verificador de la IA: rechaza clientes inventados, repetidos, cifras y exceso de capacidad", async () => {
    const d = await ruta({ usuario_id: await analistaConCartera(), limite: 40 });
    const [c1, c2] = d.clientes;
    const bien = {
      resumen: "Empieza cuidando tu mora y luego enfócate en renovar.",
      dias: [{ dia: 1, enfoque: "Cobranzas", paradas: [{ codigo: c1!.codigo, consejo: "Visítalo y acuerda la fecha de pago." }] }],
      consejos: ["Revisa el expediente antes de presentarlo."],
    };
    expect(verificarRespuesta(bien, d, 5)).toEqual([]);

    const mal = {
      resumen: "Te faltan S/ 35.200.",
      dias: [
        { dia: 1, enfoque: "x", paradas: [{ codigo: "INVENTADO", consejo: "a" }, { codigo: c2!.codigo, consejo: "b" }, { codigo: c2!.codigo, consejo: "c" }] },
        { dia: 9, enfoque: "y", paradas: [] },
      ],
      consejos: ["Ofrece un castigo"],
    };
    const p = verificarRespuesta(mal, d, 5).join(" ");
    expect(p).toContain("INVENTADO");
    expect(p).toContain("más de una vez");
    expect(p).toContain("cifras");
    expect(p).toContain("día 9");
    expect(p).toContain("castigo");

    const visitas = d.clientes.filter((c) => c.canal === "VISITA").slice(0, CAPACIDAD.VISITA + 1);
    if (visitas.length > CAPACIDAD.VISITA) {
      const lleno = { ...bien, dias: [{ dia: 1, enfoque: "z", paradas: visitas.map((c) => ({ codigo: c.codigo, consejo: "Visítalo." })) }] };
      expect(verificarRespuesta(lleno, d, 5).join(" ")).toContain("capacidad");
    }
  });
});
