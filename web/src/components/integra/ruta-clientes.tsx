import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { Icono } from "@/components/integra/marca";
import { Vacio } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useCursos } from "@/lib/consultas";
import { miles, soles } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { AccionRuta, ClienteRuta, PlanRuta, RutaClientes } from "@/lib/tipos";

/** Cómo se ve cada acción: nombre, nombre corto para el chip del día y tonos del ícono y del motivo. */
export const ACCION: Record<AccionRuta, { texto: string; corto: string; icono: string; chip: string; motivo: string }> = {
  COBRANZA: {
    texto: "Cobranza",
    corto: "Cobranza",
    icono: "bg-rose-100 text-rose-800",
    chip: "bg-rose-100 text-rose-800",
    motivo: "border-rose-200/80 bg-rose-50 text-rose-800",
  },
  COBRANZA_PREVENTIVA: {
    texto: "Preventiva",
    corto: "Preventiva",
    icono: "bg-amber-100 text-amber-800",
    chip: "bg-amber-100 text-amber-900",
    motivo: "border-amber-200/80 bg-amber-50 text-amber-900",
  },
  COYUNTURA: {
    texto: "Coyuntura",
    corto: "Coyuntura",
    icono: "bg-gold-container text-on-gold-container",
    chip: "bg-gold-container text-on-gold-container",
    motivo: "border-amber-200/80 bg-gold-container/60 text-on-gold-container",
  },
  RENOVAR: {
    texto: "Renovar",
    corto: "Renovaciones",
    icono: "bg-emerald-100 text-emerald-800",
    chip: "bg-emerald-100 text-emerald-800",
    motivo: "border-emerald-200/80 bg-emerald-50 text-emerald-800",
  },
  RECUPERAR: {
    texto: "Recuperar",
    corto: "Recuperar",
    icono: "bg-sky-100 text-sky-800",
    chip: "bg-sky-100 text-sky-800",
    motivo: "border-sky-200/80 bg-sky-50 text-sky-800",
  },
};

const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

export function etiquetaDia(fecha: string, hoy: string) {
  if (fecha === hoy) return "Hoy";
  const d = new Date(`${fecha}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()}`;
}

/** La acción que más se repite en las paradas de un día (para el chip del camino). */
export function accionDelDia(dia: PlanRuta["dias"][number], porCodigo: Map<string, ClienteRuta>) {
  const cuenta = new Map<AccionRuta, number>();
  for (const p of dia.paradas) {
    const a = porCodigo.get(p.codigo)?.accion;
    if (a) cuenta.set(a, (cuenta.get(a) ?? 0) + 1);
  }
  const [principal] = [...cuenta].sort((a, b) => b[1] - a[1])[0] ?? [];
  return principal ? ACCION[principal].corto : dia.enfoque;
}

/**
 * Armar la ruta con IA. POST /ruta/ia solo inicia el trabajo (la IA tarda más de lo que aguanta una petición);
 * useRutaClientes consulta cada pocos segundos mientras ia.estado sea ARMANDO y aquí se avisa cuando termina.
 */
export function useArmarRuta(r: RutaClientes | undefined, alTerminar: () => void) {
  const qc = useQueryClient();
  const armar = useMutation({
    mutationFn: () => api<RutaClientes>("/ruta/ia", { body: {} }),
    onSuccess: (x) => qc.setQueryData(claves.rutaClientes, x),
    onError: (e) => toast.error("No se pudo armar la ruta con IA", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  const estadoIa = r?.ia.estado ?? null;
  const estadoPrevio = useRef(estadoIa);
  const terminar = useRef(alTerminar);
  terminar.current = alTerminar;
  useEffect(() => {
    const antes = estadoPrevio.current;
    estadoPrevio.current = estadoIa;
    if (antes !== "ARMANDO" || estadoIa === "ARMANDO" || !r) return;
    if (estadoIa === "ERROR") toast.error("No se pudo armar la ruta con IA", { description: r.ia.error });
    else if (r.ia.aviso) toast.warning("Plan por reglas", { description: r.ia.aviso });
    else {
      terminar.current();
      toast.success("Ruta armada con IA", { description: "Revisa el consejo de cada cliente antes de salir." });
    }
  }, [estadoIa, r]);

  return { armar: () => armar.mutate(), armando: armar.isPending || estadoIa === "ARMANDO" };
}

function Parada({ c, consejo }: { c: ClienteRuta; consejo: string }) {
  const a = ACCION[c.accion];
  const llamada = c.canal === "LLAMADA";
  const [principal, ...resto] = c.motivos;
  return (
    <li className="flex items-start justify-between gap-3 rounded-2xl border border-slate-200/90 bg-slate-50 p-3 transition-colors md:p-3.5 md:hover:border-rose-200 md:hover:bg-white">
      <div className="flex min-w-0 items-start gap-2.5 md:gap-3">
        <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full md:size-9", a.icono)} aria-hidden="true">
          <Icono nombre={llamada ? "call" : "directions_walk"} className="text-[18px]" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1 md:gap-1.5">
            <h3 className="font-heading text-xs font-extrabold text-on-surface tabular-nums">Cliente {c.codigo}</h3>
            <span className={cn("rounded-full px-1.5 py-0.5 text-[9px] font-bold md:px-2 md:text-[10px]", a.chip)}>{a.texto}</span>
            <span className="rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-semibold text-slate-600 md:text-[10px]">
              {llamada ? "Llamada" : "Visita"}
            </span>
          </div>
          <p className="truncate text-[10px] text-slate-500 md:text-[11px]">{[c.zona, c.sector].filter(Boolean).join(" · ")}</p>
          <p className="text-[11px] leading-snug text-slate-700 text-pretty">{consejo}</p>
          {(principal || resto.length > 0) && (
            <ul className="flex flex-wrap gap-1">
              {principal && <li className={cn("rounded-md border px-2 py-0.5 text-[9px] font-semibold md:text-[10px]", a.motivo)}>{principal}</li>}
              {resto.map((m) => (
                <li key={m} className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[9px] font-semibold text-slate-600 md:text-[10px]">
                  {m}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-[9px] font-semibold text-slate-500 uppercase md:text-[10px]">{c.monto_potencial > 0 ? "Potencial" : "Saldo"}</p>
        <p className={cn("font-heading text-xs font-extrabold tabular-nums md:text-sm", c.monto_potencial > 0 ? "text-emerald-700" : "text-on-surface")}>
          {c.monto_potencial > 0 ? `+${soles(c.monto_potencial)}` : soles(c.saldo)}
        </p>
        <span className="mt-1 inline-block rounded bg-slate-200/70 px-1.5 py-0.5 text-[9px] font-bold text-slate-700 tabular-nums md:text-[10px]">#{c.prioridad}</span>
      </div>
    </li>
  );
}

function Kpi({ color, etiqueta, valor }: { color: string; etiqueta: string; valor: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-2.5 py-2 md:gap-1.5 md:border-0 md:bg-transparent md:p-0">
      <span className={cn("size-2 shrink-0 rounded-full", color)} aria-hidden="true" />
      <div className="flex min-w-0 flex-col md:flex-row md:items-center md:gap-1">
        <span className="text-[10px] leading-none text-slate-500 md:text-xs">
          {etiqueta}
          <span className="hidden md:inline">:</span>
        </span>
        <strong className="text-xs font-extrabold text-on-surface tabular-nums">{valor}</strong>
      </div>
    </div>
  );
}

/** Acceso a la Academia (Aprende) con los puntos de los microcursos disponibles que aún no hace. */
function AccesoAprende() {
  const q = useCursos();
  const quedan = q.data ? q.data.cursos.filter((c) => !c.bloqueado && !c.completado_en).reduce((t, c) => t + c.puntos, 0) : 0;
  return (
    <Link
      to="/aprende"
      className="group flex items-center justify-between gap-2 rounded-2xl border border-rose-200/80 bg-gradient-to-r from-rose-50 via-white to-amber-50 px-3 py-2 shadow-2xs transition active:scale-[0.99] md:inline-flex md:justify-start md:to-amber-50/70 md:px-3.5 md:hover:border-brand-red/50"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-rose-700 text-white md:size-auto md:bg-none md:text-brand-red" aria-hidden="true">
          <Icono nombre="menu_book" className="text-[16px]" />
        </span>
        <span className="flex min-w-0 flex-col md:flex-row">
          <span className="truncate font-heading text-[11px] font-extrabold text-primary md:text-xs md:font-bold">
            Aprende<span className="md:hidden"> · Cursos de 5 min</span>
          </span>
          <span className="truncate text-[9px] text-slate-600 md:hidden">Ventas, liderazgo y gestión de cartera</span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {quedan > 0 && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-900 tabular-nums md:text-[10px]">+{miles(quedan)} pts</span>}
        <Icono nombre="chevron_right" className="text-[16px] text-brand-red transition-transform md:group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

/**
 * Agenda de Mi Ruta: qué hacer el día elegido en el camino (clientes a visitar o llamar) y, en la otra pestaña,
 * lo aprendido de evaluaciones previas. La lista (acción, canal, prioridad) sale de reglas en la base; la IA solo
 * ordena el recorrido y redacta consejos.
 */
export function AgendaRuta({ r, dia, className }: { r: RutaClientes; dia: string | null; className?: string }) {
  const [vista, setVista] = useState<"agenda" | "evaluaciones">("agenda");
  const { armar, armando } = useArmarRuta(r, () => setVista("agenda"));
  const { plan } = r;
  const porCodigo = new Map(r.clientes.map((c) => [c.codigo, c]));
  const activo = plan.dias.find((x) => x.fecha === dia) ?? plan.dias[0];
  const cierres = plan.cierres_para_meta === null ? "No alcanza" : plan.cierres_para_meta === 0 ? "Meta lograda" : String(plan.cierres_para_meta);
  const conIa = plan.origen === "IA";

  const pestaña = (v: typeof vista) =>
    cn(
      "flex items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-[11px] transition md:gap-2 md:px-4 md:py-2 md:text-xs",
      vista === v ? "bg-white font-bold text-on-surface shadow-xs" : "font-semibold text-slate-600 hover:text-on-surface",
    );

  return (
    <section
      aria-label="Agenda de clientes"
      className={cn("flex flex-col gap-3 rounded-[24px] border border-white bg-white/95 p-3.5 shadow-[0_8px_24px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)] md:gap-4 md:rounded-[26px] md:p-5", className)}
    >
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-4 md:border-b md:border-slate-200/80 md:pb-3">
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:gap-2.5">
          <div role="tablist" aria-label="Vista de Mi Ruta" className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-slate-100 p-1 md:inline-flex">
            <button type="button" role="tab" aria-selected={vista === "agenda"} onClick={() => setVista("agenda")} className={pestaña("agenda")}>
              <span className="truncate">{!activo || activo.fecha === r.hoy ? "Qué hacer hoy" : `Qué hacer el ${etiquetaDia(activo.fecha, r.hoy)}`}</span>
              <span className="rounded-md bg-rose-100 px-1.5 py-0.5 text-[9px] font-extrabold text-primary tabular-nums md:text-[10px]">{activo?.paradas.length ?? 0}</span>
            </button>
            <button type="button" role="tab" aria-selected={vista === "evaluaciones"} onClick={() => setVista("evaluaciones")} className={pestaña("evaluaciones")}>
              <span className="truncate">
                Evaluaciones<span className="hidden md:inline"> previas</span>
              </span>
              <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 tabular-nums md:text-[10px]">{plan.consejos.length}</span>
            </button>
          </div>
          <AccesoAprende />
        </div>

        {r.resumen && r.clientes.length > 0 && (
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center md:gap-4">
            <Kpi color="bg-brand-red" etiqueta="Visitas" valor={String(r.resumen.visitas)} />
            <Kpi color="bg-amber-500" etiqueta="Llamadas" valor={String(r.resumen.llamadas)} />
            <Kpi color="bg-emerald-600" etiqueta="Potencial" valor={soles(r.resumen.potencial)} />
            <Kpi color="bg-sky-600" etiqueta="Cierres" valor={cierres} />
          </div>
        )}
      </div>

      {vista === "agenda" ? (
        <div role="tabpanel" className="flex flex-col gap-2.5 md:gap-4">
          <div className="flex flex-col gap-2 rounded-2xl border border-sky-200/80 bg-sky-50/75 p-3 md:flex-row md:items-center md:justify-between md:gap-4 md:px-4">
            <div className="flex items-center justify-between gap-2 md:min-w-0 md:items-start md:justify-start md:gap-2.5">
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-200 bg-white px-2 py-0.5 text-[10px] font-bold text-sky-800 md:mt-0.5">
                <Icono nombre={conIa ? "auto_awesome" : "rule"} relleno className="text-[12px]" />
                {conIa ? "Armada con IA" : "Por prioridad"}
              </span>
              <p className="hidden text-xs leading-relaxed text-slate-700 text-pretty md:block">{plan.resumen}</p>
              {r.ia.disponible && r.clientes.length > 0 && <BotonArmar conIa={conIa} armando={armando} armar={armar} className="md:hidden" />}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-700 text-pretty md:hidden">{plan.resumen}</p>
            {r.ia.disponible && r.clientes.length > 0 && <BotonArmar conIa={conIa} armando={armando} armar={armar} className="hidden md:inline-flex" />}
          </div>

          {r.clientes.length === 0 ? (
            <Vacio titulo="Sin clientes por priorizar" texto="Tu cartera está al día y no hay renovaciones listas. Aprovecha para prospectar clientes nuevos." />
          ) : activo ? (
            <>
              <p className="flex items-center gap-2 text-[11px] font-semibold text-slate-600 md:text-xs">
                <Icono nombre="route" className="text-[16px] text-brand-red" />
                {activo.enfoque}
              </p>
              <ol className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-3">
                {activo.paradas.map((p) => {
                  const c = porCodigo.get(p.codigo);
                  return c ? <Parada key={p.codigo} c={c} consejo={p.consejo} /> : null;
                })}
              </ol>
            </>
          ) : null}
        </div>
      ) : (
        <div role="tabpanel" className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-12 md:gap-5">
          <div className="flex flex-col gap-3 md:col-span-7">
            <h3 className="flex items-center gap-1.5 font-heading text-xs font-extrabold text-primary md:gap-2 md:text-sm">
              <Icono nombre="lightbulb" className="text-[18px] text-amber-600" />
              Según tus evaluaciones previas
            </h3>
            {plan.consejos.length ? (
              <ul className="flex flex-col gap-2 text-[11px] leading-relaxed text-slate-700 md:gap-2.5 md:text-xs">
                {plan.consejos.map((t) => (
                  <li key={t} className="flex items-start gap-2 md:gap-2.5">
                    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 md:size-5">
                      <Icono nombre="check" className="text-[11px] font-bold md:text-[13px]" />
                    </span>
                    <span className="text-pretty">{t}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[11px] text-slate-600 md:text-xs">Sin observaciones recientes. ¡Sigue así!</p>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-2xl border border-slate-200/80 bg-slate-50 p-3 md:col-span-5 md:gap-3 md:p-4">
            {r.aprendizajes.devoluciones.length > 0 && (
              <>
                <p className="text-[11px] font-bold text-on-surface md:text-xs">Motivos de devolución (6 meses)</p>
                <div className="flex flex-wrap gap-1.5 md:gap-2">
                  {r.aprendizajes.devoluciones.map((d) => (
                    <span key={d.motivo} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 md:px-3 md:text-xs">
                      {d.motivo.replaceAll("_", " ").toLowerCase()} · <strong className="text-on-surface tabular-nums">{d.veces}</strong>
                    </span>
                  ))}
                </div>
              </>
            )}
            <p className="pt-0.5 text-[10px] leading-relaxed text-slate-500 text-pretty md:pt-1 md:text-[11px]">
              La lista y el canal salen de tu cartera (atraso, cuotas pagadas, historial y última visita). Es una sugerencia: tú decides.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

function BotonArmar({ conIa, armando, armar, className }: { conIa: boolean; armando: boolean; armar: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={armar}
      disabled={armando}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-on-surface transition hover:bg-slate-50 disabled:opacity-60 md:gap-1.5 md:px-3 md:py-1.5 md:text-[11px]",
        className,
      )}
    >
      {armando ? <Spinner className="size-3" /> : <Icono nombre="auto_awesome" relleno className="text-[12px] text-primary" />}
      {armando ? "Armando tu ruta…" : conIa ? "Volver a armar" : "Armar con IA"}
    </button>
  );
}
