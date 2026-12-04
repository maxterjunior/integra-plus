import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { Encabezado, Icono, Pantalla } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { BOTON_PRIMARIO, BOTON_SECUNDARIO, TARJETA } from "@/components/integra/premios";
import { api, ErrorApi } from "@/lib/api";
import { claves, useCursos } from "@/lib/consultas";
import { miles } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { Curso, CursoCompletado, Cursos, NivelAcademia } from "@/lib/tipos";

type Categoria = NonNullable<Curso["categoria"]>;

const CATEGORIA: Record<Categoria, { texto: string; chip: string; franja: string }> = {
  VENTAS: { texto: "Ventas y Colocación", chip: "border-rose-200 text-[#9F1239]", franja: "border-rose-100 from-rose-50 via-[#FFF1F2] to-amber-50/60" },
  LIDERAZGO: { texto: "Liderazgo", chip: "border-amber-200 text-amber-800", franja: "border-amber-100 from-amber-50 to-rose-50/50" },
  MORA: { texto: "Gestión de Mora", chip: "border-sky-200 text-sky-800", franja: "border-sky-100 from-sky-50 to-emerald-50/60" },
};
const FILTROS: (Categoria | "TODOS")[] = ["TODOS", "VENTAS", "LIDERAZGO", "MORA"];

const rango = (niveles: NivelAcademia[], i: number) => {
  const sig = niveles[i + 1];
  return sig ? `${miles(niveles[i].puntos_min)}–${miles(sig.puntos_min - 1)} pts` : `${miles(niveles[i].puntos_min)}+ pts`;
};

/** Nivel de la academia, racha, avance al siguiente nivel y ruta de niveles. */
function BannerNivel({ datos }: { datos: Cursos }) {
  const { academia, cursos } = datos;
  const { nivel, siguiente, niveles, puntos, racha_dias } = academia;
  const desbloqueados = cursos.filter((c) => !c.bloqueado).length;
  const avance = siguiente ? Math.min(1, (puntos - nivel.puntos_min) / Math.max(1, siguiente.puntos_min - nivel.puntos_min)) : 1;

  return (
    <section aria-label="Tu nivel en la academia" className={cn(TARJETA, "flex flex-col gap-4")}>
      <div className="flex flex-wrap items-center justify-between gap-4 md:gap-6">
        <div className="flex min-w-0 flex-1 items-center gap-3 md:gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 font-heading text-lg font-extrabold text-white shadow-sm">
            N{nivel.nivel}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-heading text-base font-extrabold text-[#202333]">
                Nivel {nivel.nivel} · {nivel.nombre}
              </h2>
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-[#9F1239]">
                {desbloqueados} de {cursos.length} cursos desbloqueados
              </span>
              {racha_dias > 0 && (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  Racha: {racha_dias} {racha_dias === 1 ? "día" : "días"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <div
                role="progressbar"
                aria-label={siguiente ? `Avance al Nivel ${siguiente.nivel}` : "Todos los niveles desbloqueados"}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(avance * 100)}
                className="h-2.5 max-w-[360px] flex-1 overflow-hidden rounded-full bg-slate-100"
              >
                <div className="h-full rounded-full bg-gradient-to-r from-[#E11D48] to-amber-500 transition-[width] duration-500" style={{ width: `${avance * 100}%` }} />
              </div>
              <span className="shrink-0 text-xs font-semibold text-slate-600 tabular-nums">
                {siguiente ? `${miles(puntos)} / ${miles(siguiente.puntos_min)} pts para Nivel ${siguiente.nivel}` : `${miles(puntos)} pts · ¡Nivel máximo!`}
              </span>
            </div>
          </div>
        </div>
        <div className="w-full shrink-0 rounded-2xl border border-rose-200/80 bg-gradient-to-br from-[#FFF1F2] to-[#FEF3C7]/60 px-4 py-2.5 sm:w-auto sm:text-right">
          <p className="text-[10px] font-bold tracking-wider text-[#9F1239] uppercase">Próximo desbloqueo</p>
          <p className="mt-0.5 text-xs font-extrabold text-[#202333]">
            {siguiente ? `Nivel ${siguiente.nivel}: ${siguiente.desbloquea ?? siguiente.nombre}` : "¡Todos los niveles desbloqueados!"}
          </p>
        </div>
      </div>

      <ol className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-3 text-xs sm:grid-cols-3 sm:gap-3">
        {niveles.map((n, i) => {
          const hecho = n.nivel < nivel.nivel || (n.nivel === nivel.nivel && !siguiente);
          const actual = n.nivel === nivel.nivel && !hecho;
          return (
            <li
              key={n.nivel}
              aria-current={actual ? "step" : undefined}
              className={cn(
                "flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2",
                hecho ? "border-emerald-200/80 bg-emerald-50/70" : actual ? "border-rose-200 bg-rose-50/80" : "border-slate-200/80 bg-[#F8FAFC]",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                    hecho ? "bg-emerald-600 text-white" : actual ? "bg-[#BE123C] text-white" : "bg-slate-200 text-slate-600",
                  )}
                >
                  {hecho ? <Icono nombre="check" className="text-[12px]" /> : n.nivel}
                </span>
                <span className={cn("truncate font-bold", hecho ? "text-emerald-900" : actual ? "text-[#9F1239]" : "text-slate-600")}>
                  Nivel {n.nivel} · {actual ? "Actual" : n.nombre}
                </span>
              </span>
              <span className={cn("shrink-0 text-[10px] font-semibold tabular-nums", hecho ? "text-emerald-700" : actual ? "text-[#9F1239]" : "text-slate-500")}>
                {rango(niveles, i)}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function TarjetaCurso({ c, onAbrir }: { c: Curso; onAbrir: () => void }) {
  const cat = CATEGORIA[c.categoria ?? "VENTAS"];
  const hecho = !!c.completado_en;
  return (
    <article
      className={cn(
        "flex flex-col justify-between overflow-hidden rounded-[24px]",
        c.bloqueado
          ? "border border-slate-200/90 bg-slate-50/95 opacity-90"
          : "border border-white bg-white/95 shadow-[0_8px_24px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)]",
      )}
    >
      <div>
        <div className={cn("flex items-center justify-between gap-2 border-b px-4 py-3", c.bloqueado ? "border-slate-200/80 bg-slate-100/90" : cn("bg-gradient-to-r", cat.franja))}>
          <span className={cn("rounded-full border bg-white px-2.5 py-0.5 text-[10px] font-bold", cat.chip)}>{cat.texto}</span>
          {c.bloqueado ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500">
              <Icono nombre="lock" className="text-[13px]" />
              Nivel {c.nivel}
            </span>
          ) : (
            <span className="text-[11px] font-bold text-slate-600">
              {c.minutos} min · Nivel {c.nivel}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2 p-4">
          <h3 className={cn("font-heading text-sm font-extrabold", c.bloqueado ? "text-slate-700" : "text-[#202333]")}>{c.nombre}</h3>
          {c.descripcion && <p className={cn("text-xs leading-relaxed", c.bloqueado ? "text-slate-500" : "text-slate-600")}>{c.descripcion}</p>}
          {c.resumen && <p className={cn("pt-1 text-[11px] font-medium", c.bloqueado ? "text-slate-400" : hecho ? "text-emerald-700" : "text-slate-500")}>{c.resumen}</p>}
        </div>
      </div>
      <div className={cn("flex items-center justify-between gap-2 border-t px-4 py-3", c.bloqueado ? "border-slate-200/70" : "border-slate-100 bg-slate-50/40")}>
        {c.bloqueado ? (
          <>
            <span className="font-heading text-xs font-bold text-slate-500 tabular-nums">+{c.puntos} pts</span>
            <span className="rounded-xl bg-slate-200/80 px-3 py-1.5 text-[11px] font-bold text-slate-600">Desbloquea en Nivel {c.nivel}</span>
          </>
        ) : hecho ? (
          <>
            <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-heading text-xs font-extrabold text-emerald-700 tabular-nums">
              {c.puntos_ganados ? `+${c.puntos_ganados} pts sumados` : "Completado"}
            </span>
            <button
              type="button"
              onClick={onAbrir}
              className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
            >
              <Icono nombre="check" className="text-[14px]" />
              Repasar
            </button>
          </>
        ) : (
          <>
            <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 font-heading text-xs font-extrabold text-amber-700 tabular-nums">+{c.puntos} pts</span>
            <button type="button" onClick={onAbrir} className={cn(BOTON_PRIMARIO, "px-3.5 py-1.5 text-xs")}>
              Empezar curso
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/** Microcurso en 3 pasos: caso real, técnica clave y reto. Al responder bien el reto se registra y suma puntos. */
function Microcurso({ c, onCerrar }: { c: Curso; onCerrar: () => void }) {
  const qc = useQueryClient();
  const [paso, setPaso] = useState(1);
  const [elegida, setElegida] = useState<number | null>(null);
  const repaso = !!c.completado_en;
  const cont = c.contenido;
  const ok = elegida !== null && !!cont?.opciones[elegida]?.ok;

  const completar = useMutation({
    mutationFn: () => api<CursoCompletado>(`/cursos/${c.curso_id}/completar`, { body: { respuesta: elegida ?? undefined } }),
    onSuccess: (r) => {
      if (r.nuevo_nivel) toast.success(`¡Subiste al Nivel ${r.nuevo_nivel.nivel}!`, { description: `${r.nuevo_nivel.nombre}: desbloqueaste ${r.nuevo_nivel.desbloquea ?? "nuevos cursos"}.` });
      else if (r.puntos > 0) toast.success(`+${r.puntos} puntos`, { description: `Completaste ${c.nombre}.` });
      else toast.info("Curso registrado", { description: r.motivo ?? undefined });
      qc.invalidateQueries({ queryKey: claves.cursos });
      qc.invalidateQueries({ queryKey: claves.puntos });
      qc.invalidateQueries({ queryKey: claves.resumenPremios });
      onCerrar();
    },
    onError: (e) => toast.error("No se pudo registrar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  const siguiente = () => {
    if (paso < 3) setPaso(paso + 1);
    else if (repaso) onCerrar();
    else completar.mutate();
  };
  const textoSiguiente = paso === 1 ? "Ver técnica clave" : paso === 2 ? "Ir al reto rápido" : repaso ? "Cerrar repaso" : `Finalizar (+${c.puntos} pts)`;

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="flex w-[min(32.5rem,calc(100vw-2rem))] flex-col gap-4 rounded-[28px] border border-slate-100 bg-white p-5 shadow-2xl md:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-[#9F1239]">
                {CATEGORIA[c.categoria ?? "VENTAS"].texto} · {c.minutos} min
              </span>
              <span className="text-[11px] font-bold text-slate-500">Paso {paso} de 3</span>
            </div>
            <DialogTitle className="mt-1.5 font-heading text-lg font-extrabold text-[#202333]">{c.nombre}</DialogTitle>
            <DialogDescription className="sr-only">Microcurso en tres pasos: caso real, técnica clave y reto.</DialogDescription>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar curso"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-slate-200"
          >
            <Icono nombre="close" className="text-[18px]" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
          {[1, 2, 3].map((s) => (
            <div key={s} className={cn("h-1.5 rounded-full transition-colors", s <= paso ? "bg-[#BE123C]" : "bg-slate-200")} />
          ))}
        </div>

        {!cont ? (
          <p className="text-xs text-slate-600">{c.descripcion}</p>
        ) : paso === 1 ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2 rounded-2xl border border-rose-200/80 bg-[#FFF1F2]/70 p-4">
              <span className="text-[10px] font-extrabold tracking-wider text-[#9F1239] uppercase">Caso real en campo</span>
              <p className="text-xs leading-relaxed font-medium text-[#202333]">{cont.caso}</p>
            </div>
            <p className="text-[11px] text-slate-500">Lee la situación y avanza para ver la técnica recomendada.</p>
          </div>
        ) : paso === 2 ? (
          <div className="flex flex-col gap-2 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] p-4 text-xs leading-relaxed text-slate-700">
            <p className="font-bold text-[#9F1239]">Técnica clave (30 seg):</p>
            <ol className="flex list-decimal flex-col gap-1.5 pl-4">
              {cont.tecnica.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
          </div>
        ) : (
          <fieldset className="flex flex-col gap-2.5">
            <legend className="mb-2.5 text-xs font-extrabold text-[#202333]">{cont.pregunta}</legend>
            {cont.opciones.map((o, i) => {
              const marcada = elegida === i;
              return (
                <button
                  key={o.texto}
                  type="button"
                  aria-pressed={marcada}
                  onClick={() => setElegida(i)}
                  className={cn(
                    "w-full rounded-xl px-3.5 py-2.5 text-left text-xs text-[#202333] transition",
                    !marcada && "border border-slate-200 bg-white font-medium hover:border-[#BE123C]/50",
                    marcada && o.ok && "border-2 border-emerald-500 bg-emerald-50 font-bold text-emerald-900",
                    marcada && !o.ok && "border-2 border-rose-400 bg-rose-50 font-semibold text-[#9F1239]",
                  )}
                >
                  {o.texto}
                </button>
              );
            })}
            {elegida !== null && (
              <p
                role="status"
                className={cn(
                  "rounded-xl border p-3 text-xs font-semibold",
                  ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-[#9F1239]",
                )}
              >
                {cont.opciones[elegida].feedback}
                {!ok && " Intenta de nuevo."}
              </p>
            )}
          </fieldset>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <span className={cn("font-heading text-xs font-extrabold", repaso ? "text-emerald-700" : "text-amber-700")}>
            {repaso ? `Ya completado${c.puntos_ganados ? ` (+${c.puntos_ganados} pts)` : ""}` : `+${c.puntos} pts al completar`}
          </span>
          <div className="flex items-center gap-2">
            {paso > 1 && (
              <button type="button" onClick={() => setPaso(paso - 1)} className={cn(BOTON_SECUNDARIO, "px-3.5 py-2 text-xs")}>
                Atrás
              </button>
            )}
            <button
              type="button"
              onClick={siguiente}
              disabled={(paso === 3 && !!cont && !ok && !repaso) || completar.isPending}
              className={cn(BOTON_PRIMARIO, "px-4 py-2 text-xs")}
            >
              {completar.isPending ? "Registrando…" : textoSiguiente}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Aprende: Academia Caja360, microcursos de 5 min que suman puntos de aprendizaje y suben de nivel. */
export function Aprende() {
  const q = useCursos();
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]>("TODOS");
  const [abierto, setAbierto] = useState<Curso | null>(null);
  const visibles = (q.data?.cursos ?? []).filter((c) => filtro === "TODOS" || c.categoria === filtro);

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-3 px-page pt-2 md:gap-5">
        <div className="flex items-center justify-between gap-2 px-0.5 md:flex-wrap md:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
            <Link
              to="/ruta"
              aria-label="Volver a Ruta"
              className="flex size-9 shrink-0 items-center justify-center rounded-2xl border border-slate-200/80 bg-white/95 text-slate-600 shadow-2xs transition hover:text-[#9F1239] md:size-10"
            >
              <Icono nombre="arrow_back" className="text-[18px]" />
            </Link>
            <span
              aria-hidden="true"
              className="hidden size-11 shrink-0 items-center justify-center rounded-[15px] bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-sm ring-1 ring-white/25 ring-inset md:flex"
            >
              <Icono nombre="menu_book" className="text-[22px]" />
            </span>
            <div className="min-w-0">
              <h1 className="font-heading text-lg leading-tight font-extrabold text-on-surface md:text-2xl md:tracking-tight">Academia Caja360</h1>
              <p className="text-[11px] font-medium text-slate-600 md:mt-0.5 md:text-xs">
                Microcursos de 5 min sobre ventas, liderazgo y gestión de cartera que suman puntos
              </p>
            </div>
          </div>
          {q.data ? (
            <span className="inline-flex shrink-0 items-center gap-2 rounded-full border border-slate-200/80 bg-white/95 px-2.5 py-1 text-[10px] font-bold text-[#202333] shadow-2xs md:px-3.5 md:py-2 md:text-xs">
              <span aria-hidden="true" className="size-2 rounded-full bg-amber-500" />
              <span className="tabular-nums">{miles(q.data.academia.puntos)} pts</span>
              <span className="hidden sm:inline">acumulados</span>
            </span>
          ) : (
            <Skeleton className="h-8 w-32 rounded-full" />
          )}
        </div>

        {q.isPending ? (
          <Cargando bloques={3} />
        ) : q.isError ? (
          <ErrorCarga error={q.error} reintentar={() => q.refetch()} />
        ) : (
          <>
            <BannerNivel datos={q.data} />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="group" aria-label="Categorías de cursos" className="flex max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white/95 p-1 shadow-2xs">
                {FILTROS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filtro === f}
                    onClick={() => setFiltro(f)}
                    className={cn(
                      "rounded-xl px-3.5 py-1.5 text-xs transition",
                      filtro === f ? "bg-gradient-to-r from-[#E11D48] to-[#BE123C] font-bold text-white shadow-xs" : "font-semibold text-slate-600 hover:text-[#202333]",
                    )}
                  >
                    {f === "TODOS" ? `Todos (${q.data.cursos.length})` : CATEGORIA[f].texto}
                  </button>
                ))}
              </div>
              <span className="text-xs font-medium text-slate-500">
                Cada cápsula incluye <strong className="text-[#202333]">caso real + reto interactivo</strong>
              </span>
            </div>

            {visibles.length === 0 ? (
              <Vacio titulo="Sin cursos en esta categoría" texto="Prueba con otra categoría." />
            ) : (
              <section aria-label="Microcursos" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {visibles.map((c) => (
                  <TarjetaCurso key={c.curso_id} c={c} onAbrir={() => setAbierto(c)} />
                ))}
              </section>
            )}

            <p className="text-center text-[11px] text-slate-500 text-pretty">
              Este mes llevas {q.data.mes.cursos} de {q.data.regla.tope_mes} cursos con puntos (+{miles(q.data.mes.puntos_aprendizaje)} pts). Suman a tu saldo de Premios, no a tu meta.
            </p>
          </>
        )}
      </main>
      {abierto && <Microcurso key={abierto.curso_id} c={abierto} onCerrar={() => setAbierto(null)} />}
    </Pantalla>
  );
}
