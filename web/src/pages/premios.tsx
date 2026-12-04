import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { RollingDigits } from "@/components/text/rolling-digits";
import { Skeleton } from "@/components/ui/skeleton";
import { Encabezado, Icono, Pantalla, VolverAMas } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { ArtePremio, BOTON_PRIMARIO, CATEGORIA, CATEGORIAS, ChipCategoria, ESTADO_CANJE, iconoDe, TARJETA } from "@/components/integra/premios";
import { useCanjes, usePuntos, useRecompensas, useResumenPremios } from "@/lib/consultas";
import { fechaDeMarca, mesDe, miles } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { Canje, Recompensa } from "@/lib/tipos";

const ORDEN = [
  { id: "asc", texto: "Menor precio (pts)" },
  { id: "desc", texto: "Mayor precio (pts)" },
  { id: "stock", texto: "Mayor disponibilidad" },
] as const;
type Orden = (typeof ORDEN)[number]["id"];

const ordenar = (orden: Orden) => (a: Recompensa, b: Recompensa) =>
  orden === "asc"
    ? a.costo_puntos - b.costo_puntos
    : orden === "desc"
      ? b.costo_puntos - a.costo_puntos
      : (b.stock ?? Number.MAX_SAFE_INTEGER) - (a.stock ?? Number.MAX_SAFE_INTEGER) || a.costo_puntos - b.costo_puntos;

const ICONO_REGALO = "redeem";

/** Saldo de puntos y movimiento del mes (sin niveles: se canjea sin restricciones). */
function Saldo({ desde }: { desde: number | null }) {
  const puntos = usePuntos();
  const resumen = useResumenPremios();
  if (puntos.isPending) return <Cargando bloques={1} />;
  if (puntos.isError) return <ErrorCarga error={puntos.error} reintentar={() => puntos.refetch()} />;
  const p = puntos.data;
  const r = resumen.data;
  const datos = [
    { titulo: "Desde", valor: desde !== null ? `${miles(desde)} pts` : "—", clase: "text-[#9F1239]" },
    { titulo: "Canjeados", valor: r ? `${miles(r.canjeados_mes)} pts` : null, clase: "text-[#202333]" },
    { titulo: "Entregados", valor: r ? `${r.entregados_mes} ${r.entregados_mes === 1 ? "premio" : "premios"}` : null, clase: "text-emerald-700" },
  ];

  return (
    <section aria-label="Saldo y actividad de puntos" className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-12 md:gap-4">
      <div className="flex items-center justify-between gap-4 rounded-[24px] bg-gradient-to-br from-[#E11D48] via-[#BE123C] to-[#881337] p-4 text-white shadow-lg shadow-rose-900/15 ring-1 ring-white/25 ring-inset md:col-span-5 md:p-5">
        <div className="flex flex-col gap-1">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-white/90">
            <span aria-hidden="true" className="size-2.5 rounded-full bg-[#FDE047]" />
            Tu saldo de puntos
          </p>
          <div className="flex items-baseline gap-1.5">
            <RollingDigits value={p.disponible} format={miles} className="font-heading text-3xl font-extrabold tracking-tight tabular-nums" />
            <span className="text-sm font-bold text-white/90">pts</span>
          </div>
          <p className="text-[11px] text-white/85">
            Disponibles para canje inmediato{p.pendiente > 0 && ` · +${miles(p.pendiente)} por madurar`}
          </p>
        </div>
        <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-white/15 backdrop-blur-sm">
          <Icono nombre={ICONO_REGALO} className="text-[28px] text-[#FDE047]" />
        </span>
      </div>

      <div className={cn(TARJETA, "flex flex-col justify-between gap-3 md:col-span-7")}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[14px] border border-emerald-200 bg-emerald-50 text-emerald-700">
              <Icono nombre="trending_up" className="text-[20px]" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-500">Movimiento de {r ? mesDe(r.periodo_id) : "este mes"}</p>
              <p className="font-heading text-base leading-tight font-extrabold text-[#202333]">Canjea sin restricciones de nivel</p>
            </div>
          </div>
          {r ? (
            <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 tabular-nums">
              +{miles(r.ganados_mes)} pts<span className="hidden sm:inline"> este mes</span>
            </span>
          ) : (
            <Skeleton className="h-6 w-28 rounded-full" />
          )}
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {datos.map((d) => (
            <div key={d.titulo} className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3 py-2">
              <p className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">{d.titulo}</p>
              {d.valor === null ? (
                <Skeleton className="mt-1 h-4 w-14" />
              ) : (
                <p className={cn("mt-0.5 font-heading text-sm font-extrabold tabular-nums", d.clase)}>{d.valor}</p>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function TarjetaPremio({ r, onCanjear }: { r: Recompensa; onCanjear: () => void }) {
  const sinStock = r.stock !== null && r.stock <= 0;
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-[#F8FAFC] transition hover:border-rose-200 hover:bg-white hover:shadow-md">
      <div className="relative h-24 overflow-hidden bg-slate-100 md:h-32">
        <ArtePremio nombre={r.nombre} categoria={r.categoria} imagen={r.imagen} className="size-full" tamIcono={40} />
        <ChipCategoria categoria={r.categoria} className="absolute top-2 left-2 md:top-2.5 md:left-2.5" />
      </div>
      <div className="flex flex-1 flex-col justify-between gap-3 p-3 md:p-4">
        <div>
          <h3 className="font-heading text-sm leading-snug font-extrabold text-[#202333]">{r.nombre}</h3>
          {r.descripcion && <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">{r.descripcion}</p>}
        </div>
        <div className="flex flex-col gap-2.5 border-t border-slate-200/80 pt-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <div>
              <span className="block text-[10px] font-bold tracking-wider text-slate-400 uppercase">Precio</span>
              <span className="font-heading text-base font-extrabold text-[#9F1239] tabular-nums md:text-lg">{miles(r.costo_puntos)} pts</span>
            </div>
            {sinStock ? (
              <span className="text-[11px] font-semibold text-slate-500">Sin stock</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-600" />
                {r.stock !== null ? `Disp. (${r.stock})` : "Disponible"}
              </span>
            )}
          </div>
          <button type="button" disabled={!r.canjeable} onClick={onCanjear} className={cn(BOTON_PRIMARIO, "w-full py-2 text-xs")}>
            Canjear
          </button>
          {!r.canjeable && r.motivo === "Puntos insuficientes" && (
            <span className="-mt-1 text-center text-[10px] font-semibold text-slate-500">Te faltan puntos</span>
          )}
        </div>
      </div>
    </article>
  );
}

function Catalogo({ lista, orden }: { lista: Recompensa[]; orden: Orden }) {
  const navegar = useNavigate();
  const [cat, setCat] = useState<Recompensa["categoria"] | "TODOS">("TODOS");
  const visibles = lista.filter((r) => cat === "TODOS" || r.categoria === cat).sort(ordenar(orden));
  const filtros = [{ id: "TODOS" as const, texto: "Todos" }, ...CATEGORIAS.map((c) => ({ id: c, texto: CATEGORIA[c].texto }))];

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Filtrar por categoría" className="flex flex-wrap items-center gap-2">
        {filtros.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={cat === f.id}
            onClick={() => setCat(f.id)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-xs transition",
              cat === f.id ? "bg-[#9F1239] font-bold text-white shadow-xs" : "border border-slate-200 bg-white font-semibold text-slate-700 hover:bg-rose-50",
            )}
          >
            {f.texto}
          </button>
        ))}
      </div>
      {visibles.length === 0 ? (
        <Vacio titulo="Sin premios en esta categoría" texto="Prueba con otra categoría." />
      ) : (
        <div aria-label="Recompensas disponibles" className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
          {visibles.map((r) => (
            <TarjetaPremio key={r.recompensa_id} r={r} onCanjear={() => navegar(`/premios/canjear/${r.recompensa_id}`)} />
          ))}
        </div>
      )}
    </div>
  );
}

function FilaCanje({ c }: { c: Canje }) {
  const est = ESTADO_CANJE[c.estado];
  const arte = CATEGORIA[c.categoria];
  return (
    <article className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-[#F8FAFC] p-3 md:gap-4 md:p-4">
      <div className="flex min-w-0 items-center gap-3 md:gap-3.5">
        <span aria-hidden="true" className={cn("flex size-11 shrink-0 items-center justify-center rounded-2xl border border-white bg-gradient-to-br shadow-2xs", arte.arte)}>
          <Icono nombre={iconoDe(c.recompensa, c.categoria)} relleno className={cn("text-[20px]", arte.tinta)} />
        </span>
        <div className="min-w-0">
          <h3 className="truncate font-heading text-sm font-extrabold text-[#202333]">{c.recompensa}</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {fechaDeMarca(c.creado_en)} · <strong className="text-[#9F1239] tabular-nums">-{miles(c.puntos)} pts</strong> · {est.detalle}
          </p>
          <p className="mt-0.5 text-[11px] font-semibold text-slate-400 tabular-nums">#{c.codigo}</p>
        </div>
      </div>
      <span className={cn("shrink-0 rounded-full border px-3 py-1 text-xs font-bold", est.clase)}>{est.texto}</span>
    </article>
  );
}

function MisCanjes() {
  const canjes = useCanjes();
  if (canjes.isPending) return <Cargando bloques={1} />;
  if (canjes.isError) return <ErrorCarga error={canjes.error} reintentar={() => canjes.refetch()} />;
  if (!canjes.data.length) return <Vacio titulo="Aún no canjeas premios" texto="Cuando canjees un premio del catálogo, aquí verás si ya te lo entregaron." />;
  return (
    <div aria-label="Premios canjeados" className="flex flex-col gap-2.5">
      {canjes.data.map((c) => (
        <FilaCanje key={c.canje_id} c={c} />
      ))}
    </div>
  );
}

export function Premios() {
  const catalogo = useRecompensas();
  const canjes = useCanjes();
  const [params, setParams] = useSearchParams();
  const [orden, setOrden] = useState<Orden>("asc");
  const vista = params.get("vista") === "canjes" ? "canjes" : "catalogo";
  // Aprende tiene su propia pantalla; el enlace antiguo sigue funcionando
  if (params.get("vista") === "aprende") return <Navigate to="/aprende" replace />;

  const lista = catalogo.data ?? [];
  const desde = lista.length ? Math.min(...lista.map((r) => r.costo_puntos)) : null;
  const pestañas = [
    { id: "catalogo", texto: "Catálogo", cuenta: catalogo.data?.length, clase: "bg-rose-100 text-[#9F1239]" },
    { id: "canjes", texto: "Mis canjes", cuenta: canjes.data?.length, clase: "bg-emerald-100 text-emerald-800" },
  ] as const;

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-3 px-page pt-2 md:gap-6">
        <div className="flex items-center justify-between gap-2 px-0.5 md:flex-wrap md:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
            <VolverAMas />
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-sm ring-1 ring-white/25 ring-inset md:size-11 md:rounded-[15px]"
            >
              <Icono nombre={ICONO_REGALO} className="text-[18px] md:text-[22px]" />
            </span>
            <div className="min-w-0">
              <h1 className="font-heading text-lg leading-tight font-extrabold text-on-surface md:text-2xl md:tracking-tight">Premios</h1>
              <p className="truncate text-[11px] font-medium text-slate-600 md:mt-0.5 md:text-xs">
                <span className="md:hidden">Canjea tus puntos sin restricciones</span>
                <span className="hidden md:inline">Canjea tus puntos por formación, tiempo libre y experiencias.</span>
              </p>
            </div>
          </div>
          {catalogo.data && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-slate-800 shadow-2xs md:px-3.5 md:py-2 md:text-xs">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-600 md:size-2" />
              {lista.length} <span className="md:hidden">disponibles</span>
              <span className="hidden md:inline">{lista.length === 1 ? "recompensa disponible" : "recompensas disponibles"} · Catálogo activo</span>
            </span>
          )}
        </div>

        <Saldo desde={desde} />

        <section aria-label="Premios" className={cn(TARJETA, "flex flex-col gap-4 md:gap-5")}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3.5">
            <div role="tablist" aria-label="Secciones de premios" className="inline-flex items-center rounded-2xl border border-slate-200/80 bg-slate-100 p-1">
              {pestañas.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={vista === t.id}
                  onClick={() => setParams(t.id === "catalogo" ? {} : { vista: t.id }, { replace: true })}
                  className={cn(
                    "flex items-center gap-2 rounded-xl px-4 py-2 text-xs transition",
                    vista === t.id ? "bg-white font-bold text-[#202333] shadow-xs" : "font-semibold text-slate-600 hover:text-[#202333]",
                  )}
                >
                  {t.texto}
                  {t.cuenta !== undefined && <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums", t.clase)}>{t.cuenta}</span>}
                </button>
              ))}
            </div>
            {vista === "catalogo" && (
              <div className="flex items-center gap-2.5">
                <label htmlFor="orden-premios" className="text-xs font-semibold text-slate-500">
                  Ordenar por:
                </label>
                <select
                  id="orden-premios"
                  value={orden}
                  onChange={(e) => setOrden(e.target.value as Orden)}
                  className="cursor-pointer rounded-xl border border-slate-200 bg-[#F8FAFC] py-1.5 pr-3 pl-3 text-xs font-bold text-[#202333] focus-visible:border-[#BE123C] focus-visible:ring-2 focus-visible:ring-[#BE123C]/30 focus-visible:outline-none"
                >
                  {ORDEN.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.texto}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {vista === "canjes" ? (
            <MisCanjes />
          ) : catalogo.isPending ? (
            <Cargando bloques={2} />
          ) : catalogo.isError ? (
            <ErrorCarga error={catalogo.error} reintentar={() => catalogo.refetch()} />
          ) : (
            <Catalogo lista={lista} orden={orden} />
          )}
        </section>

        <Link
          to="/aprende"
          className="flex items-center gap-3 self-start rounded-full border border-slate-200/80 bg-white/95 px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-rose-50"
        >
          <Icono nombre="school" className="text-[18px] text-[#BE123C]" />
          ¿Quieres más puntos? Aprende en la Academia 360
          <Icono nombre="chevron_right" className="text-[18px] text-slate-400" />
        </Link>
      </main>
    </Pantalla>
  );
}
