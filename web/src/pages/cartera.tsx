import { useDeferredValue, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { Encabezado, Icono, Pantalla } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { ACCION, useArmarRuta } from "@/components/integra/ruta-clientes";
import { api, ErrorApi } from "@/lib/api";
import { claves, useCartera, useNotasCliente, useRutaClientes } from "@/lib/consultas";
import { fechaCorta, fechaDeMarca, iniciales, mesDe, pct, soles } from "@/lib/formato";
import { useSesion } from "@/lib/sesion";
import { cn } from "@/lib/utils";
import type { Cartera, ClienteCartera, ClienteRuta, EstadoCliente, NotaCliente, RutaClientes, TipoNota } from "@/lib/tipos";

type Vista = "dashboard" | "notas" | "analisis";

const TARJETA =
  "rounded-[24px] border border-white bg-white/95 p-3.5 shadow-[0_8px_24px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)] md:rounded-[26px] md:p-5";
const ETIQUETA = "text-[10px] font-extrabold tracking-wider text-slate-500 uppercase md:text-[11px]";

const ESTADO: Record<EstadoCliente, { texto: string; chip: string }> = {
  AL_DIA: { texto: "Al día", chip: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  ATRASO: { texto: "Con atraso", chip: "border-amber-200 bg-amber-50 text-amber-900" },
  MORA: { texto: "En mora", chip: "border-rose-200 bg-rose-50 text-rose-800" },
};

const TIPO_NOTA: Record<TipoNota, { texto: string; icono: string; chip: string }> = {
  NOTA: { texto: "Nota", icono: "edit_note", chip: "bg-slate-100 text-slate-700" },
  ACUERDO: { texto: "Acuerdo", icono: "handshake", chip: "bg-emerald-100 text-emerald-800" },
  RECORDATORIO: { texto: "Recordatorio", icono: "alarm", chip: "bg-amber-100 text-amber-900" },
};

/** Colores de las barras de rubro, en el orden del diseño. */
const TONOS_RUBRO = ["bg-[#BE123C]", "bg-amber-500", "bg-sky-500", "bg-emerald-500", "bg-slate-400"];

/** Clientes con algo que hacer según la IA/reglas de Mi Ruta (renovar o recuperar), con su monto potencial. */
const oportunidades = (r: RutaClientes | undefined) => (r?.clientes ?? []).filter((c) => c.monto_potencial > 0);

/* ------------------------------------------------------------------ Dashboard */

function Kpi({ titulo, valor, nota, tono = "default" }: { titulo: string; valor: string; nota: ReactNode; tono?: "default" | "rojo" | "verde" }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-slate-50 p-2.5 md:p-3.5">
      <p className="text-[10px] font-semibold text-slate-500 md:text-xs">{titulo}</p>
      <p
        className={cn(
          "mt-0.5 font-heading text-sm font-extrabold tabular-nums md:text-lg",
          tono === "rojo" ? "text-[#9F1239]" : tono === "verde" ? "text-emerald-700" : "text-on-surface",
        )}
      >
        {valor}
      </p>
      <p className="mt-0.5 text-[9px] font-semibold text-slate-500 md:text-[11px]">{nota}</p>
    </div>
  );
}

function Dashboard({ c, ruta, ir }: { c: Cartera; ruta: RutaClientes | undefined; ir: (v: Vista) => void }) {
  const r = c.resumen;
  const uso = r.capacidad ? r.clientes / r.capacidad : null;
  const delta = r.saldo_anterior !== null ? r.saldo - r.saldo_anterior : null;
  const enMeta = r.mora_max === null || r.mora_pct <= r.mora_max;
  const ops = oportunidades(ruta);
  const potencial = ops.reduce((s, x) => s + x.monto_potencial, 0);
  const renovaciones = ops.filter((x) => x.accion === "RENOVAR").length;

  // los cuatro rubros más grandes y el resto junto, como en el diseño
  const top = c.sectores.slice(0, 4);
  const resto = c.sectores.slice(4).reduce((s, x) => s + x.clientes, 0);
  const rubros = resto ? [...top, { sector: "Otros rubros", clientes: resto, saldo: 0 }] : top;

  return (
    <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-5">
      <div className="flex flex-col gap-3 md:gap-5">
        <section className="relative flex flex-col gap-2.5 overflow-hidden rounded-[24px] bg-[radial-gradient(circle_at_top_right,#E11D48_0%,#BE123C_55%,#881337_100%)] p-4 text-white shadow-lg shadow-rose-900/20 ring-1 ring-white/25 ring-inset md:p-5">
          <div aria-hidden="true" className="pointer-events-none absolute -top-8 -right-8 size-28 rounded-full bg-white/15 blur-2xl" />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold tracking-wider text-white/85 uppercase">{r.capacidad ? "Capacidad de cartera" : "Clientes a cargo"}</p>
              <p className="font-heading text-2xl leading-tight font-extrabold tabular-nums">
                {r.clientes}
                {r.capacidad && <span className="text-sm font-semibold text-white/80"> / {r.capacidad} clientes</span>}
              </p>
            </div>
            {uso !== null && (
              <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10px] font-extrabold text-[#9F1239] shadow-xs">
                {uso > 1 ? `${pct(uso - 1)} sobre el tope` : `${pct(uso)} ocupada`}
              </span>
            )}
          </div>
          {uso !== null && (
            <div
              role="progressbar"
              aria-label="Uso de la capacidad de cartera"
              aria-valuenow={Math.round(Math.min(1, uso) * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="relative z-10 h-1.5 w-full overflow-hidden rounded-full bg-white/20"
            >
              <div className="h-full rounded-full bg-[#FDE047]" style={{ width: `${Math.min(1, uso) * 100}%` }} />
            </div>
          )}
          <div className="relative z-10 grid grid-cols-3 gap-2 pt-0.5 text-center">
            {(
              [
                ["Al día", r.al_dia, ""],
                ["Con atraso", r.atraso, "text-[#FDE047]"],
                ["En mora", r.mora, ""],
              ] as const
            ).map(([t, n, tono]) => (
              <div key={t} className="rounded-xl bg-white/15 px-2 py-1.5">
                <p className={cn("font-heading text-sm font-extrabold tabular-nums md:text-base", tono)}>{n}</p>
                <p className="text-[9px] font-semibold text-white/90 md:text-[10px]">{t}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-label="Indicadores de cartera" className={cn(TARJETA, "flex flex-col gap-2.5")}>
          <div className="flex items-center justify-between px-0.5">
            <p className={ETIQUETA}>Indicadores · Hoy</p>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
                enMeta ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-800",
              )}
            >
              <span aria-hidden="true" className={cn("size-1.5 rounded-full", enMeta ? "bg-emerald-500" : "bg-rose-500")} />
              {enMeta ? "Mora en meta" : "Mora sobre el tope"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 md:gap-2.5">
            <Kpi
              titulo="Saldo total"
              valor={soles(r.saldo)}
              tono="default"
              nota={
                delta === null ? (
                  "Saldo de capital vigente"
                ) : (
                  <span className={delta >= 0 ? "text-emerald-700" : "text-rose-700"}>
                    {delta >= 0 ? "+" : "−"}
                    {soles(Math.abs(delta))} vs mes ant.
                  </span>
                )
              }
            />
            <Kpi titulo="Mora > 30 días" valor={pct(r.mora_pct, 1)} tono="rojo" nota={r.mora_max !== null ? `Tu tope: ${pct(r.mora_max, 1)}` : "Sobre el saldo"} />
            <Kpi
              titulo="Cobrado hoy"
              valor={soles(c.cobros.hoy)}
              tono="verde"
              nota={`${c.cobros.cuotas_hoy} ${c.cobros.cuotas_hoy === 1 ? "cuota" : "cuotas"} · ${soles(c.cobros.mes)} en el mes`}
            />
            <button
              type="button"
              onClick={() => ir("analisis")}
              className="rounded-2xl border border-sky-200/90 bg-sky-50/85 p-2.5 text-left transition hover:border-sky-300 md:p-3.5"
            >
              <p className="text-[10px] font-semibold text-sky-900 md:text-xs">Potencial IA →</p>
              {ruta ? (
                <>
                  <p className="mt-0.5 font-heading text-sm font-extrabold text-sky-900 tabular-nums md:text-lg">{soles(potencial)}</p>
                  <p className="mt-0.5 text-[9px] font-semibold text-sky-700 md:text-[11px]">
                    {renovaciones} {renovaciones === 1 ? "renovación lista" : "renovaciones listas"}
                  </p>
                </>
              ) : (
                <Skeleton className="mt-1 h-8 rounded-lg" />
              )}
            </button>
          </div>
        </section>
      </div>

      <div className="flex flex-col gap-3 md:gap-5">
        <section aria-label="Distribución por rubro" className={cn(TARJETA, "flex flex-col gap-2.5")}>
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-xs font-extrabold text-on-surface md:text-sm">Distribución por rubro</h2>
            <span className="text-[10px] font-bold text-slate-500 md:text-xs">{r.clientes} clientes</span>
          </div>
          <ul className="flex flex-col gap-2 text-[11px] md:text-xs">
            {rubros.map((s, i) => {
              const f = r.clientes ? s.clientes / r.clientes : 0;
              return (
                <li key={s.sector} className="flex flex-col gap-1">
                  <div className="flex justify-between gap-2 font-semibold">
                    <span className="truncate text-slate-700">{s.sector}</span>
                    <span className="shrink-0 text-on-surface tabular-nums">
                      {s.clientes} ({pct(f)})
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className={cn("h-full rounded-full", TONOS_RUBRO[i])} style={{ width: `${f * 100}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="grid grid-cols-2 gap-2 md:gap-3">
          <button
            type="button"
            onClick={() => ir("notas")}
            className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200/80 bg-white/95 p-3 text-left shadow-2xs transition hover:border-rose-300 active:scale-[0.99] md:p-4"
          >
            <div>
              <p className="font-heading text-xs font-extrabold text-[#9F1239] md:text-sm">Escribir nota</p>
              <p className="text-[10px] text-slate-500 md:text-xs">Ver {r.clientes} clientes</p>
            </div>
            <Icono nombre="chevron_right" className="text-[18px] text-[#9F1239]" />
          </button>
          <button
            type="button"
            onClick={() => ir("analisis")}
            className="flex items-center justify-between gap-2 rounded-2xl border border-sky-200/90 bg-white/95 p-3 text-left shadow-2xs transition hover:border-sky-300 active:scale-[0.99] md:p-4"
          >
            <div>
              <p className="font-heading text-xs font-extrabold text-sky-900 md:text-sm">Acciones IA</p>
              <p className="text-[10px] text-slate-500 md:text-xs">{ruta ? `${ruta.clientes.length} sugerencias hoy` : "Cargando…"}</p>
            </div>
            <Icono nombre="chevron_right" className="text-[18px] text-sky-800" />
          </button>
        </div>
        <p className="px-1 text-[10px] text-slate-500 md:text-xs">
          Estados según la foto de atraso de {c.periodo_foto ? mesDe(c.periodo_foto) : "cierre"}: con atraso es de 1 a 30 días; en mora, más de 30.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Notas */

type Filtro = "TODOS" | EstadoCliente | "CON_NOTAS";
const FILTROS: { v: Filtro; texto: string }[] = [
  { v: "TODOS", texto: "Todos" },
  { v: "MORA", texto: "En mora" },
  { v: "ATRASO", texto: "Con atraso" },
  { v: "AL_DIA", texto: "Al día" },
  { v: "CON_NOTAS", texto: "Con notas" },
];
const PAGINA = 30;

function FilaCliente({ c, onAbrir }: { c: ClienteCartera; onAbrir: () => void }) {
  const e = ESTADO[c.estado];
  return (
    <li>
      <button
        type="button"
        onClick={onAbrir}
        className="flex w-full items-start justify-between gap-3 rounded-2xl border border-slate-200/90 bg-slate-50 p-3 text-left transition-colors hover:border-rose-200 hover:bg-white"
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-heading text-xs font-extrabold text-on-surface tabular-nums">Cliente {c.codigo}</span>
            <span className={cn("rounded-full border px-1.5 py-0.5 text-[9px] font-bold", e.chip)}>
              {e.texto}
              {c.dias_atraso > 0 && ` · ${c.dias_atraso} d`}
            </span>
          </span>
          <span className="truncate text-[10px] text-slate-500">
            {c.sector}
            {c.zona && ` · ${c.zona}`}
          </span>
          {c.ultima_nota ? (
            <span className="flex items-start gap-1 text-[11px] text-slate-700">
              <Icono nombre="sticky_note_2" className="mt-px text-[14px] text-amber-600" />
              <span className="line-clamp-2">{c.ultima_nota}</span>
            </span>
          ) : (
            <span className="text-[10px] font-semibold text-[#9F1239]">+ Escribir nota</span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="font-heading text-xs font-extrabold text-on-surface tabular-nums">{soles(c.saldo)}</span>
          {c.notas > 0 && (
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-900">
              {c.notas} {c.notas === 1 ? "nota" : "notas"}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function Notas({ c, onAbrir }: { c: Cartera; onAbrir: (id: string) => void }) {
  const [texto, setTexto] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("TODOS");
  const [limite, setLimite] = useState(PAGINA);
  const busca = useDeferredValue(texto.trim().toLowerCase());

  const lista = c.clientes.filter(
    (x) =>
      (filtro === "TODOS" || (filtro === "CON_NOTAS" ? x.notas > 0 : x.estado === filtro)) &&
      (!busca || [x.codigo, x.sector, x.zona ?? "", x.ultima_nota ?? ""].some((s) => s.toLowerCase().includes(busca))),
  );

  return (
    <section aria-label="Notas de clientes" className={cn(TARJETA, "flex flex-col gap-3")}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-heading text-sm font-extrabold text-[#9F1239] md:text-base">Notas por cliente</h2>
          <p className="text-[10px] text-slate-500 md:text-xs">Acuerdos, recordatorios y contexto de cada negocio. Solo tú las ves.</p>
        </div>
        <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
          {c.resumen.con_notas} con notas
        </span>
      </div>

      <label className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 focus-within:border-[#BE123C]">
        <Icono nombre="search" className="text-[18px] text-slate-400" />
        <span className="sr-only">Buscar cliente</span>
        <input
          type="search"
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
            setLimite(PAGINA);
          }}
          placeholder="Código, rubro, zona o texto de la nota"
          className="min-w-0 flex-1 bg-transparent text-xs text-on-surface outline-none placeholder:text-slate-400"
        />
      </label>

      <div role="group" aria-label="Filtrar clientes" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
        {FILTROS.map((f) => (
          <button
            key={f.v}
            type="button"
            aria-pressed={filtro === f.v}
            onClick={() => {
              setFiltro(f.v);
              setLimite(PAGINA);
            }}
            className={cn(
              "shrink-0 rounded-full border px-3 py-1 text-[11px] font-bold transition",
              filtro === f.v ? "border-[#BE123C] bg-[#BE123C] text-white" : "border-slate-200 bg-white text-slate-600 hover:border-rose-200",
            )}
          >
            {f.texto}
          </button>
        ))}
      </div>

      {lista.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-500">Ningún cliente coincide con la búsqueda.</p>
      ) : (
        <ul className="flex flex-col gap-2 md:grid md:grid-cols-2 md:gap-2.5">
          {lista.slice(0, limite).map((x) => (
            <FilaCliente key={x.cliente_id} c={x} onAbrir={() => onAbrir(x.cliente_id)} />
          ))}
        </ul>
      )}
      {lista.length > limite && (
        <button type="button" onClick={() => setLimite((l) => l + PAGINA)} className="self-center rounded-full px-4 py-1.5 text-xs font-bold text-[#9F1239] hover:bg-rose-50">
          Ver más ({lista.length - limite} restantes)
        </button>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ Análisis */

function Sugerencia({ s, onNota }: { s: ClienteRuta; onNota: () => void }) {
  const a = ACCION[s.accion];
  return (
    <li className="flex flex-col gap-2 rounded-2xl border border-slate-200/90 bg-slate-50 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-heading text-xs font-extrabold text-on-surface tabular-nums">Cliente {s.codigo}</span>
            <span className={cn("rounded-full px-1.5 py-0.5 text-[9px] font-bold", a.chip)}>{a.texto}</span>
            <span className="rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-semibold text-slate-600">
              {s.canal === "LLAMADA" ? "Llamada" : "Visita"}
            </span>
          </div>
          <span className="truncate text-[10px] text-slate-500">
            {s.sector ?? "Sin rubro"}
            {s.zona && ` · ${s.zona}`}
          </span>
        </div>
        <span className="flex shrink-0 flex-col items-end">
          {s.monto_potencial > 0 ? (
            <>
              <span className="font-heading text-xs font-extrabold text-emerald-700 tabular-nums">{soles(s.monto_potencial)}</span>
              <span className="text-[9px] text-slate-500">potencial</span>
            </>
          ) : (
            <>
              <span className="font-heading text-xs font-extrabold text-on-surface tabular-nums">{soles(s.saldo)}</span>
              <span className="text-[9px] text-slate-500">saldo</span>
            </>
          )}
        </span>
      </div>
      <ul className="flex flex-col gap-1">
        {s.motivos.map((m) => (
          <li key={m} className={cn("rounded-lg border px-2 py-1 text-[10px] font-semibold", a.motivo)}>
            {m}
          </li>
        ))}
      </ul>
      <button type="button" onClick={onNota} className="inline-flex items-center gap-1 self-start text-[11px] font-bold text-[#9F1239] hover:underline">
        <Icono nombre="edit_note" className="text-[16px]" />
        Anotar resultado
      </button>
    </li>
  );
}

function Analisis({ ruta, onNota }: { ruta: ReturnType<typeof useRutaClientes>; onNota: (id: string) => void }) {
  const r = ruta.data;
  const { armar, armando } = useArmarRuta(r, () => {});
  const [ver, setVer] = useState<"oportunidades" | "riesgo">("oportunidades");
  if (ruta.isPending) return <Cargando bloques={2} />;
  if (ruta.isError) return <ErrorCarga error={ruta.error} reintentar={() => ruta.refetch()} />;
  if (!r) return null;

  const ops = oportunidades(r);
  const riesgo = r.clientes.filter((c) => c.accion === "COBRANZA" || c.accion === "COBRANZA_PREVENTIVA" || c.accion === "COYUNTURA");
  const lista = ver === "oportunidades" ? ops : riesgo;
  const potencial = ops.reduce((s, x) => s + x.monto_potencial, 0);
  const conIa = r.plan.origen === "IA";
  const cubre = r.meta.falta > 0 ? Math.min(1, potencial / r.meta.falta) : null;

  return (
    <div className="flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start md:gap-5">
      <div className="flex flex-col gap-3 md:gap-5">
        <section className="relative flex flex-col gap-2.5 overflow-hidden rounded-[24px] bg-[radial-gradient(circle_at_top_right,#0EA5E9_0%,#0369A1_60%,#0C4A6E_100%)] p-4 text-white shadow-lg shadow-sky-900/20 ring-1 ring-white/25 ring-inset md:p-5">
          <div aria-hidden="true" className="pointer-events-none absolute -top-8 -right-8 size-28 rounded-full bg-white/15 blur-2xl" />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold tracking-wider text-white/85 uppercase">Potencial de colocación</p>
              <p className="font-heading text-2xl leading-tight font-extrabold tabular-nums">{soles(potencial)}</p>
            </div>
            <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10px] font-extrabold text-sky-800 shadow-xs">
              {conIa ? "Analizado con IA" : "Por reglas"}
            </span>
          </div>
          {cubre !== null && (
            <p className="relative z-10 text-[11px] font-semibold text-white/90">
              Cubre el {pct(cubre)} de los {soles(r.meta.falta)} que te faltan para tu meta.
            </p>
          )}
          <div className="relative z-10 grid grid-cols-3 gap-2 text-center">
            {(
              [
                ["Renovar", r.resumen?.por_accion.RENOVAR ?? 0],
                ["Recuperar", r.resumen?.por_accion.RECUPERAR ?? 0],
                ["Cobranza", (r.resumen?.por_accion.COBRANZA ?? 0) + (r.resumen?.por_accion.COBRANZA_PREVENTIVA ?? 0)],
              ] as const
            ).map(([t, n]) => (
              <div key={t} className="rounded-xl bg-white/15 px-2 py-1.5">
                <p className="font-heading text-sm font-extrabold tabular-nums">{n}</p>
                <p className="text-[9px] font-semibold text-white/90">{t}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={cn(TARJETA, "flex flex-col gap-2.5")}>
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-sky-600 px-1 py-px text-[8px] font-extrabold text-white">IA</span>
            <h2 className="font-heading text-xs font-extrabold text-on-surface md:text-sm">Lectura de tu cartera</h2>
          </div>
          <p className="text-xs text-slate-700 text-pretty">{r.plan.resumen}</p>
          {r.plan.consejos.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {r.plan.consejos.map((t) => (
                <li key={t} className="flex items-start gap-1.5 text-[11px] text-slate-700">
                  <Icono nombre="lightbulb" className="mt-px text-[14px] text-amber-500" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          )}
          {r.aprendizajes.devoluciones.length > 0 && (
            <p className="rounded-xl border border-amber-200/80 bg-amber-50 px-2.5 py-1.5 text-[10px] font-semibold text-amber-900">
              Te devolvieron expedientes por: {r.aprendizajes.devoluciones.map((d) => `${d.motivo.toLowerCase().replace(/_/g, " ")} (${d.veces})`).join(", ")}.
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-0.5">
            {r.ia.disponible && !conIa && (
              <button
                type="button"
                onClick={armar}
                disabled={armando}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-600 to-sky-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:brightness-105 disabled:opacity-70"
              >
                {armando ? <Spinner className="size-3.5" /> : <Icono nombre="auto_awesome" className="text-[16px]" />}
                {armando ? "Analizando…" : "Analizar con IA"}
              </button>
            )}
            <Link to="/ruta" className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:border-rose-200">
              Ver en Mi Ruta
              <Icono nombre="chevron_right" className="text-[16px]" />
            </Link>
          </div>
        </section>
      </div>

      <section aria-label="Clientes sugeridos" className={cn(TARJETA, "flex flex-col gap-2.5")}>
        <div role="group" aria-label="Tipo de sugerencia" className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-slate-100 p-1">
          {(
            [
              ["oportunidades", `Oportunidades (${ops.length})`],
              ["riesgo", `Riesgo (${riesgo.length})`],
            ] as const
          ).map(([v, t]) => (
            <button
              key={v}
              type="button"
              aria-pressed={ver === v}
              onClick={() => setVer(v)}
              className={cn("rounded-xl py-1.5 text-[11px] font-bold transition", ver === v ? "bg-white text-[#9F1239] shadow-xs" : "text-slate-600")}
            >
              {t}
            </button>
          ))}
        </div>
        {lista.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            {ver === "oportunidades" ? "Hoy no hay renovaciones ni recuperaciones sugeridas." : "Ningún cliente con atraso que atender hoy."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {lista.map((s) => (
              <Sugerencia key={s.cliente_id} s={s} onNota={() => onNota(s.cliente_id)} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ Detalle de cliente con sus notas */

function DetalleCliente({ id, cartera, onCerrar }: { id: string | null; cartera: Cartera | undefined; onCerrar: () => void }) {
  const qc = useQueryClient();
  const notas = useNotasCliente(id);
  const [texto, setTexto] = useState("");
  const [tipo, setTipo] = useState<TipoNota>("NOTA");
  const c = cartera?.clientes.find((x) => x.cliente_id === id);

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: claves.notas(id ?? "") });
    qc.invalidateQueries({ queryKey: claves.cartera });
  };
  const guardar = useMutation({
    mutationFn: () => api<NotaCliente>(`/cartera/clientes/${id}/notas`, { body: { texto: texto.trim(), tipo } }),
    onSuccess: () => {
      setTexto("");
      setTipo("NOTA");
      refrescar();
      toast.success("Nota guardada");
    },
    onError: (e) => toast.error("No se pudo guardar la nota", { description: e instanceof ErrorApi ? e.message : undefined }),
  });
  const borrar = useMutation({
    mutationFn: (nota: number) => api(`/cartera/notas/${nota}`, { method: "DELETE" }),
    onSuccess: refrescar,
    onError: (e) => toast.error("No se pudo borrar la nota", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  return (
    <Drawer
      open={!!id}
      onOpenChange={(o) => {
        if (!o) {
          setTexto("");
          onCerrar();
        }
      }}
    >
      <DrawerContent className="mx-auto max-h-[88dvh] max-w-[430px] md:max-w-[560px]">
        <DrawerHeader>
          <DrawerTitle className="font-heading text-lg font-extrabold text-[#9F1239]">Cliente {c?.codigo ?? "…"}</DrawerTitle>
          <DrawerDescription>
            {c ? (
              <>
                {c.sector}
                {c.zona && ` · ${c.zona}`} · {c.tipo_persona === "J" ? "Persona jurídica" : "Persona natural"}
              </>
            ) : (
              "Cliente de tu cartera"
            )}
          </DrawerDescription>
        </DrawerHeader>
        <div className="flex flex-col gap-3 overflow-y-auto px-4 pb-6">
          {c && (
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-2 py-1.5">
                <p className="font-heading text-xs font-extrabold tabular-nums">{soles(c.saldo)}</p>
                <p className="text-[9px] text-slate-500">Saldo</p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-2 py-1.5">
                <p className={cn("font-heading text-xs font-extrabold tabular-nums", c.dias_atraso > 30 ? "text-rose-700" : c.dias_atraso > 0 ? "text-amber-700" : "text-emerald-700")}>
                  {c.dias_atraso ? `${c.dias_atraso} días` : "Al día"}
                </p>
                <p className="text-[9px] text-slate-500">Atraso</p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-2 py-1.5">
                <p className="font-heading text-xs font-extrabold tabular-nums">{c.vence ? fechaCorta(c.vence) : "—"}</p>
                <p className="text-[9px] text-slate-500">
                  {c.creditos} {c.creditos === 1 ? "crédito · vence" : "créditos · vence"}
                </p>
              </div>
            </div>
          )}

          <form
            className="flex flex-col gap-2 rounded-2xl border border-rose-200/80 bg-rose-50/40 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (texto.trim().length >= 3) guardar.mutate();
            }}
          >
            <div role="group" aria-label="Tipo de nota" className="flex gap-1.5">
              {(Object.keys(TIPO_NOTA) as TipoNota[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tipo === t}
                  onClick={() => setTipo(t)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold transition",
                    tipo === t ? "border-[#BE123C] bg-white text-[#9F1239]" : "border-transparent text-slate-600 hover:bg-white/70",
                  )}
                >
                  <Icono nombre={TIPO_NOTA[t].icono} className="text-[14px]" />
                  {TIPO_NOTA[t].texto}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="nota-cliente">
              Nota sobre el cliente
            </label>
            <textarea
              id="nota-cliente"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={tipo === "ACUERDO" ? "Ej.: se compromete a pagar la cuota el lunes 22" : tipo === "RECORDATORIO" ? "Ej.: llamar el viernes para la renovación" : "Ej.: amplió su bodega, buen momento para renovar"}
              className="w-full resize-none rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-on-surface outline-none placeholder:text-slate-400 focus:border-[#BE123C]"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-slate-500 tabular-nums">{texto.length} / 1000</span>
              <button
                type="submit"
                disabled={texto.trim().length < 3 || guardar.isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-rose-700 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:brightness-105 disabled:opacity-50"
              >
                {guardar.isPending && <Spinner className="size-3.5" />}
                Guardar
              </button>
            </div>
          </form>

          <section className="flex flex-col gap-2" aria-label="Notas anteriores">
            <h3 className={ETIQUETA}>Historial</h3>
            {notas.isPending ? (
              <Skeleton className="h-16 rounded-2xl" />
            ) : notas.isError ? (
              <p className="text-xs text-rose-700">{notas.error instanceof Error ? notas.error.message : "No se pudieron cargar las notas."}</p>
            ) : !notas.data.length ? (
              <p className="text-xs text-slate-500">Aún no tienes notas sobre este cliente.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {notas.data.map((n) => (
                  <li key={n.nota_id} className="flex flex-col gap-1 rounded-2xl border border-slate-200/90 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn("inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold", TIPO_NOTA[n.tipo].chip)}>
                        <Icono nombre={TIPO_NOTA[n.tipo].icono} className="text-[12px]" />
                        {TIPO_NOTA[n.tipo].texto}
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-500">{fechaDeMarca(n.creado_en)}</span>
                        <button
                          type="button"
                          aria-label="Borrar nota"
                          onClick={() => borrar.mutate(n.nota_id)}
                          disabled={borrar.isPending}
                          className="inline-flex size-7 items-center justify-center rounded-full text-slate-400 transition hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Icono nombre="delete" className="text-[16px]" />
                        </button>
                      </span>
                    </div>
                    <p className="text-xs whitespace-pre-line text-slate-800">{n.texto}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

/* ------------------------------------------------------------------ Pantalla */

const VISTAS: Vista[] = ["dashboard", "notas", "analisis"];

export function MiCartera() {
  const { usuario } = useSesion();
  const cartera = useCartera();
  const ruta = useRutaClientes();
  const [params, setParams] = useSearchParams();
  const vista: Vista = VISTAS.includes(params.get("vista") as Vista) ? (params.get("vista") as Vista) : "dashboard";
  const ir = (v: Vista) => setParams(v === "dashboard" ? {} : { vista: v }, { replace: true });
  const [cliente, setCliente] = useState<string | null>(null);
  const c = cartera.data;

  const pestanas: { v: Vista; texto: ReactNode }[] = [
    { v: "dashboard", texto: "Dashboard" },
    { v: "notas", texto: `Notas${c ? ` (${c.resumen.clientes})` : ""}` },
    {
      v: "analisis",
      texto: (
        <>
          <span className="rounded bg-sky-600 px-1 py-px text-[8px] font-extrabold text-white">IA</span>
          Análisis{ruta.data ? ` (${ruta.data.clientes.length})` : ""}
        </>
      ),
    },
  ];

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-3 px-page pt-2 pb-4 md:gap-5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-sm ring-1 ring-white/25 ring-inset md:size-11 md:rounded-[15px]"
            >
              <Icono nombre="groups" className="text-[18px] md:text-[22px]" />
            </span>
            <div className="min-w-0">
              <h1 className="font-heading text-lg leading-tight font-extrabold text-on-surface md:text-2xl md:tracking-tight">Mi Cartera</h1>
              <p className="truncate text-[11px] font-medium text-slate-600 md:mt-0.5 md:text-xs">
                Mini dashboard{c ? ` · ${c.resumen.clientes} clientes a cargo` : ""}
              </p>
            </div>
          </div>
          {usuario && (
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-white ring-2 ring-white md:size-10 md:text-xs">
              {iniciales(usuario.nombre)}
            </span>
          )}
        </div>

        <nav aria-label="Vistas de Cartera" className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-200/85 bg-white/95 p-1 shadow-2xs md:max-w-xl">
          {pestanas.map((p) => (
            <button
              key={p.v}
              type="button"
              aria-current={vista === p.v ? "page" : undefined}
              onClick={() => ir(p.v)}
              className={cn(
                "flex items-center justify-center gap-1 rounded-xl px-2 py-2 text-center text-[11px] transition md:text-xs",
                vista === p.v ? "bg-gradient-to-r from-[#E11D48] to-[#BE123C] font-extrabold text-white shadow-xs" : "font-bold text-slate-600 hover:text-[#9F1239]",
              )}
            >
              {p.texto}
            </button>
          ))}
        </nav>

        {vista === "analisis" ? (
          <Analisis ruta={ruta} onNota={setCliente} />
        ) : cartera.isPending ? (
          <Cargando />
        ) : cartera.isError ? (
          <ErrorCarga error={cartera.error} reintentar={() => cartera.refetch()} />
        ) : !c || c.resumen.clientes === 0 ? (
          <Vacio titulo="Aún no tienes clientes a cargo" texto="Cuando te asignen créditos, verás aquí el estado de tu cartera." />
        ) : vista === "notas" ? (
          <Notas c={c} onAbrir={setCliente} />
        ) : (
          <Dashboard c={c} ruta={ruta.data} ir={ir} />
        )}
      </main>
      <DetalleCliente id={cliente} cartera={c} onCerrar={() => setCliente(null)} />
    </Pantalla>
  );
}
