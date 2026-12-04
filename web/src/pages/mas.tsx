import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { Encabezado, Icono, Pantalla, VolverAMas } from "@/components/integra/marca";
import { Cargando, Vacio } from "@/components/integra/estados";
import { VistaInforme } from "@/components/integra/informe";
import { GraficoArana } from "@/components/integra/arana";
import { api } from "@/lib/api";
import { useCursos, useHistorial, useInformes, useMiDesempeno, usePuntos } from "@/lib/consultas";
import { iniciales, mesDe, miles, pct, soles } from "@/lib/formato";
import { useSesion } from "@/lib/sesion";
import { cn } from "@/lib/utils";
import type { InformeDetalle } from "@/lib/tipos";

const TARJETA =
  "rounded-[24px] border border-white bg-white/95 p-3.5 shadow-[0_8px_24px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)] md:rounded-[26px] md:p-5";
const ETIQUETA = "text-[10px] font-extrabold tracking-wider text-slate-500 uppercase md:text-[11px]";

const REGLA: Record<string, string> = {
  "RN-02": "Cumpliste la meta",
  "RN-03": "Compromiso cumplido",
  "RN-04": "Compromiso sin llegar al 85%",
  "RN-05": "Superaste sin compromiso",
  "RN-07": "Retenido por calidad",
  "RN-11": "Plan de acompañamiento",
};

const Aviso = () => (
  <p className="px-2 text-center text-[10px] leading-snug text-slate-500 text-pretty md:text-xs">
    Demostración para la Cajathon con datos sintéticos calibrados con el boletín SBS. No son datos reales de clientes.
  </p>
);

/* ------------------------------------------------------------------ Más: hub de módulos */

const TONOS = {
  ambar: {
    caja: "border-amber-200/90 bg-gradient-to-r from-amber-50/80 via-white to-white hover:border-amber-300",
    icono: "bg-gradient-to-br from-amber-500 to-amber-600 text-white shadow-xs",
    chip: "bg-amber-100 text-amber-900",
  },
  cielo: {
    caja: "border-slate-200/85 bg-slate-50 hover:border-sky-200 hover:bg-sky-50/50",
    icono: "border border-sky-200 bg-sky-50 text-sky-700",
    chip: "bg-sky-100 text-sky-800",
  },
  verde: {
    caja: "border-slate-200/85 bg-slate-50 hover:border-emerald-200 hover:bg-emerald-50/60",
    icono: "border border-emerald-200 bg-emerald-50 text-emerald-700",
    chip: "bg-emerald-100 text-emerald-800",
  },
};

function Modulo({ a, icono, titulo, texto, chip, tono }: { a: string; icono: string; titulo: string; texto: string; chip: ReactNode; tono: keyof typeof TONOS }) {
  const t = TONOS[tono];
  return (
    <Link to={a} className={cn("flex items-center justify-between gap-2.5 rounded-2xl border p-3 transition active:scale-[0.99] md:p-4", t.caja)}>
      <span className="flex min-w-0 items-center gap-2.5 md:gap-3">
        <span aria-hidden="true" className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl md:size-12", t.icono)}>
          <Icono nombre={icono} className="text-[20px] md:text-[24px]" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-heading text-sm font-extrabold text-on-surface md:text-base">{titulo}</span>
            {chip !== null && <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold md:text-[10px]", t.chip)}>{chip}</span>}
          </span>
          <span className="truncate text-[11px] text-slate-600 md:text-xs">{texto}</span>
        </span>
      </span>
      <Icono nombre="chevron_right" className="text-[18px] text-slate-400" />
    </Link>
  );
}

export function Mas() {
  const { usuario, salir } = useSesion();
  const puntos = usePuntos();
  const cursos = useCursos();
  const informes = useInformes();
  const pts = puntos.data ? `${miles(puntos.data.disponible)} pts` : null;
  const nivel = cursos.data ? `Nivel ${cursos.data.academia.nivel.nivel}` : null;
  const nInformes = informes.data?.length ?? 0;

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-1 flex-col gap-3 px-page pt-2 pb-4 md:mx-auto md:w-full md:max-w-2xl md:gap-5">
        <section className={cn(TARJETA, "flex items-center gap-3")}>
          <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-sm font-bold text-white ring-2 ring-rose-100 md:size-14 md:text-base">
            {usuario ? iniciales(usuario.nombre) : ""}
          </span>
          <div className="min-w-0">
            <h1 className="truncate font-heading text-base leading-tight font-extrabold text-on-surface md:text-xl">{usuario?.nombre}</h1>
            <p className="truncate text-[11px] font-medium text-slate-600 md:text-xs">Analista de créditos</p>
            <div className="mt-1 flex items-center gap-1.5">
              {pts ? (
                <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[9px] font-extrabold text-[#9F1239] md:text-[10px]">{pts}</span>
              ) : (
                <Skeleton className="h-4 w-16 rounded-full" />
              )}
              {puntos.data && (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold text-emerald-800 md:text-[10px]">
                  {puntos.data.nivel.charAt(0) + puntos.data.nivel.slice(1).toLowerCase()}
                </span>
              )}
            </div>
          </div>
        </section>

        <section aria-label="Módulos de Integra 360" className={cn(TARJETA, "flex flex-col gap-2.5")}>
          <div className="flex items-center justify-between px-0.5">
            <p className={ETIQUETA}>Explora tus módulos</p>
            <span className="text-[10px] font-bold text-[#9F1239] md:text-xs">3 secciones</span>
          </div>
          <div className="flex flex-col gap-2.5">
            <Modulo a="/premios" icono="redeem" titulo="Premios y Canjes" texto="Catálogo, canjes y estado de entrega" chip={pts} tono="ambar" />
            <Modulo a="/aprende" icono="smart_display" titulo="Academia 360" texto="Pequeños videos que suman puntos" chip={nivel} tono="cielo" />
            <Modulo
              a="/mas/informes"
              icono="description"
              titulo="Mis Informes"
              texto="Reportes mensuales y liquidaciones"
              chip={nInformes ? `${nInformes} ${nInformes === 1 ? "informe" : "informes"}` : null}
              tono="verde"
            />
          </div>
        </section>

        <Button variant="secondary" roundness="full" size="xl" className="w-full md:mx-auto md:max-w-sm lg:hidden" onClick={salir}>
          <Icono nombre="logout" className="text-[20px]" />
          Cerrar sesión
        </Button>
        <Aviso />
      </main>
    </Pantalla>
  );
}

/* ------------------------------------------------------------------ Mis informes */

function DetalleInforme({ id, onCerrar }: { id: string | null; onCerrar: () => void }) {
  const q = useQuery({ queryKey: ["informe", id], queryFn: () => api<InformeDetalle>(`/informes/${id}`), enabled: !!id });
  const v = q.data?.versiones.at(-1);
  return (
    <Drawer open={!!id} onOpenChange={(o) => !o && onCerrar()}>
      <DrawerContent className="mx-auto max-h-[88dvh] max-w-[430px] md:max-w-[640px]">
        <DrawerHeader>
          <DrawerTitle className="text-title-lg text-primary">Tu informe de {q.data ? mesDe(q.data.periodo_id) : "…"}</DrawerTitle>
          <DrawerDescription>
            Redactado con IA y revisado por tu jefatura. Las cifras resaltadas salen de tus indicadores verificados.
          </DrawerDescription>
        </DrawerHeader>
        <div className="overflow-y-auto px-4 pb-6">{v ? <VistaInforme c={v.contenido} /> : <Cargando bloques={1} />}</div>
      </DrawerContent>
    </Drawer>
  );
}

const anioDe = (periodo: number) => Math.floor(periodo / 100);

/** Gráfico de araña del propio desempeño (percentil por dimensión) frente al promedio de su agencia. */
function MiPerfilDesempeno() {
  const q = useMiDesempeno();
  const dims = Object.entries(q.data?.dimensiones ?? {}).sort((x, y) => y[1].peso - x[1].peso);
  if (q.isError || (q.data && dims.length < 3)) return null;
  const titulo = (k: string) => k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, " ");
  return (
    <section aria-label="Mi perfil de desempeño" className={cn(TARJETA, "flex flex-col gap-2.5")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-heading text-sm font-extrabold text-[#9F1239] md:text-base">Mi perfil de desempeño</h2>
          <p className="text-[10px] text-slate-500 md:text-xs">
            {q.data ? `${mesDe(q.data.periodo)} ${anioDe(q.data.periodo)} · ` : ""}tu percentil frente a todos los analistas (100 = el mejor)
          </p>
        </div>
        {q.data?.indice != null && (
          <span className="shrink-0 rounded-full bg-primary-container px-2.5 py-1 text-[10px] font-extrabold text-primary tabular-nums md:text-xs">
            Índice {Math.round(q.data.indice)}/100
          </span>
        )}
      </div>
      {q.isPending ? (
        <Cargando bloques={1} />
      ) : (
        <GraficoArana
          ejes={dims.map(([k, d]) => ({ clave: k, etiqueta: titulo(k), valor: d.puntaje, referencia: q.data?.agencia?.[k] ?? null, peso: d.peso, metricas: Object.keys(d.metricas) }))}
          serie="Tú"
          referencia="Promedio de tu agencia"
        />
      )}
    </section>
  );
}

export function MisInformes() {
  const { usuario } = useSesion();
  const historial = useHistorial();
  const informes = useInformes();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [anio, setAnio] = useState<number | "todos">("todos");

  const liq = historial.data ?? [];
  const ultimos = liq.slice(0, 6);
  const bonos = ultimos.reduce((s, l) => s + l.bono_soles, 0);
  const pts = ultimos.reduce((s, l) => s + l.puntos, 0);
  const cumplidas = ultimos.filter((l) => l.cumple_segura || l.cumple_retadora).length;
  const moraProm = ultimos.length ? ultimos.reduce((s, l) => s + l.mora_final, 0) / ultimos.length : null;
  const cifrasOk = (informes.data ?? []).reduce((s, i) => s + i.cifras_ok, 0);
  const cifrasTotal = (informes.data ?? []).reduce((s, i) => s + i.cifras_total, 0);
  const anios = [...new Set((informes.data ?? []).map((i) => anioDe(i.periodo_id)))].sort((a, b) => b - a);
  const lista = (informes.data ?? []).filter((i) => anio === "todos" || anioDe(i.periodo_id) === anio);
  const anioOpciones: (number | "todos")[] = ["todos", ...anios];

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-3 px-page pt-2 pb-4 md:gap-5">
        <div className="flex min-w-0 items-center gap-2.5 px-0.5 md:gap-3.5">
          <VolverAMas />
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-sm ring-1 ring-white/25 ring-inset md:size-11 md:rounded-[15px]"
          >
            <Icono nombre="description" className="text-[18px] md:text-[22px]" />
          </span>
          <div className="min-w-0">
            <h1 className="font-heading text-lg leading-tight font-extrabold text-on-surface md:text-2xl md:tracking-tight">Mis Informes</h1>
            <p className="truncate text-[11px] font-medium text-slate-600 md:mt-0.5 md:text-xs">{usuario?.nombre} · Evaluaciones y bonos</p>
          </div>
        </div>

        <section className="relative flex flex-col gap-2.5 overflow-hidden rounded-[24px] bg-[radial-gradient(circle_at_top_right,#E11D48_0%,#BE123C_55%,#881337_100%)] p-4 text-white shadow-lg shadow-rose-900/20 ring-1 ring-white/25 ring-inset md:p-5">
          <div aria-hidden="true" className="pointer-events-none absolute -top-8 -right-8 size-28 rounded-full bg-white/15 blur-2xl" />
          {historial.isPending ? (
            <Skeleton className="h-20 rounded-xl bg-white/20" />
          ) : (
            <>
              <div className="relative z-10 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold tracking-wider text-white/85 uppercase">
                    Acumulado {ultimos.length} {ultimos.length === 1 ? "mes" : "meses"}
                  </p>
                  <p className="font-heading text-2xl leading-tight font-extrabold tabular-nums">
                    {soles(bonos)} {pts > 0 && <span className="text-xs font-semibold text-[#FDE047]">+ {miles(pts)} pts</span>}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10px] font-extrabold text-[#9F1239] shadow-xs">
                  {cumplidas} {cumplidas === 1 ? "meta" : "metas"}
                </span>
              </div>
              <div className="relative z-10 grid grid-cols-3 gap-2 pt-0.5 text-center">
                <div className="rounded-xl bg-white/15 px-2 py-1.5">
                  <p className="font-heading text-sm font-extrabold tabular-nums">{informes.data?.length ?? "—"}</p>
                  <p className="text-[9px] font-semibold text-white/90">Informes</p>
                </div>
                <div className="rounded-xl bg-white/15 px-2 py-1.5">
                  <p className="font-heading text-sm font-extrabold text-[#FDE047] tabular-nums">{moraProm !== null ? pct(moraProm, 1) : "—"}</p>
                  <p className="text-[9px] font-semibold text-white/90">Mora prom.</p>
                </div>
                <div className="rounded-xl bg-white/15 px-2 py-1.5">
                  <p className="font-heading text-sm font-extrabold tabular-nums">{cifrasTotal ? pct(cifrasOk / cifrasTotal) : "—"}</p>
                  <p className="text-[9px] font-semibold text-white/90">Verificadas</p>
                </div>
              </div>
            </>
          )}
        </section>

        <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-5">
          <MiPerfilDesempeno />
          <section aria-label="Mis informes" className={cn(TARJETA, "flex flex-col gap-2.5")}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-heading text-sm font-extrabold text-[#9F1239] md:text-base">Informes mensuales</h2>
                <p className="text-[10px] text-slate-500 md:text-xs">Redactados con IA y revisados por tu jefatura</p>
              </div>
              {anios.length > 1 && (
                <div role="group" aria-label="Filtrar por año" className="flex shrink-0 gap-0.5 rounded-2xl border border-slate-200/80 bg-slate-50 p-1">
                  {anioOpciones.map((a) => (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={anio === a}
                      onClick={() => setAnio(a)}
                      className={cn("rounded-xl px-2 py-0.5 text-[10px] font-bold transition", anio === a ? "bg-white text-[#9F1239] shadow-xs" : "text-slate-600")}
                    >
                      {a === "todos" ? "Todos" : a}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {informes.isPending ? (
              <Cargando bloques={1} />
            ) : !lista.length ? (
              <Vacio titulo="Aún no tienes informes publicados" texto="Tu jefatura publica tu informe mensual después del cierre." />
            ) : (
              <ul className="flex flex-col gap-2">
                {lista.map((i) => (
                  <li key={i.informe_id}>
                    <button
                      type="button"
                      onClick={() => setAbierto(i.informe_id)}
                      className="flex w-full items-center gap-3 rounded-2xl border border-slate-200/90 bg-slate-50 p-3 text-left transition-colors hover:border-rose-200 hover:bg-white"
                    >
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-container text-primary">
                        <Icono nombre="description" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="font-heading text-xs font-extrabold text-on-surface first-letter:uppercase md:text-sm">
                          {mesDe(i.periodo_id)} {anioDe(i.periodo_id)}
                        </span>
                        <span className="text-[10px] text-slate-500 md:text-xs">
                          {i.cifras_ok} de {i.cifras_total} cifras verificadas
                        </span>
                      </span>
                      <Icono nombre="chevron_right" className="text-[18px] text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Liquidaciones anteriores" className={cn(TARJETA, "flex flex-col gap-2.5")}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-heading text-sm font-extrabold text-[#9F1239] md:text-base">Liquidaciones anteriores</h2>
              {liq.length > 0 && (
                <span className="rounded-full border border-slate-200/80 bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                  {liq.length} {liq.length === 1 ? "mes" : "meses"}
                </span>
              )}
            </div>
            {historial.isPending ? (
              <Cargando bloques={1} />
            ) : !liq.length ? (
              <Vacio titulo="Sin liquidaciones todavía" texto="Aparecen al cerrar cada ciclo de Mi Meta." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {liq.map((l) => (
                  <li key={l.periodo_id} className="flex items-center justify-between gap-2 py-2.5 first:pt-1">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-on-surface first-letter:uppercase md:text-sm">{mesDe(l.periodo_id)}</p>
                      <p className="text-[10px] text-slate-500 tabular-nums md:text-xs">
                        {soles(l.colocado_final)} · mora {pct(l.mora_final, 1)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-heading text-xs font-extrabold text-[#9F1239] tabular-nums md:text-sm">
                        {l.bono_soles > 0 ? soles(l.bono_soles) : `${l.puntos} pts`}
                      </p>
                      <span
                        className={cn(
                          "mt-0.5 inline-block rounded-full border px-2 py-0.5 text-[9px] font-bold md:text-[10px]",
                          l.bloqueado_por_calidad
                            ? "border-rose-200 bg-rose-50 text-rose-800"
                            : l.cumple_retadora || l.cumple_segura
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : "border-slate-200 bg-slate-50 text-slate-600",
                        )}
                      >
                        {REGLA[l.regla_aplicada] ?? l.regla_aplicada}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <Aviso />
      </main>
      <DetalleInforme id={abierto} onCerrar={() => setAbierto(null)} />
    </Pantalla>
  );
}
