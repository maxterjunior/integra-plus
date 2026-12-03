import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icono } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { coincide, FiltroRapido } from "@/components/integra/filtro-rapido";
import { NAV_GERENCIA, PantallaJefatura } from "@/components/integra/jefatura";
import { api } from "@/lib/api";
import { mesDe, miles, pct, soles } from "@/lib/formato";
import { cn } from "@/lib/utils";

interface AgenciaMes {
  ciclo_id: number;
  agencia_id: number;
  agencia: string;
  es_piloto: boolean;
  es_control: boolean;
  estado: string;
  meta: number;
  colocado: number;
  avance: number | null;
  comprometido: number;
  analistas: number;
  prob_media: number | null;
  presupuesto: number | null;
  bonos: number | null;
}

interface AnalistaMes {
  analista_id: string;
  analista: string;
  agencia: string;
  colocado: number;
  retadora: number;
  mora: number | null;
  mora_max: number;
  con_ambiciosa: boolean;
  avance: number | null;
}

interface Tablero {
  periodo: number;
  corte: string;
  dias_mes: number;
  dias_transcurridos: number;
  agencias: AgenciaMes[];
  analistas: AnalistaMes[];
  tendencia: { periodo: number; meta: number; colocado: number; cumplimiento: number }[];
  cierre: {
    periodo: number | null;
    analistas: number;
    ambiciosa: number;
    retadora: number;
    segura: number;
    bloqueados: number;
    no_alcanzo: number;
    bonos: number;
  } | null;
  semanas: { semana: number; desde: string; hasta: string; meta: number; colocado: number | null; en_curso: boolean }[];
  cartera: { tipo: string; monto: number; creditos: number }[];
  mora_cartera: number | null;
  siguiente: { periodo: number; ciclos: { ciclo_id: number; agencia: string; estado: string; meta: number }[] };
}


const MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Set", "Oct", "Nov", "Dic"];
const mesCorto = (p: number) => MES_CORTO[(p % 100) - 1] ?? "";
const anio = (p: number) => Math.floor(p / 100);
const sinAgencia = (n: string) => n.replace(/^Agencia /, "");
const nombreCorto = (n: string) => n.split(" ").slice(0, 2).join(" ");
const millones = (n: number) => `S/ ${(n / 1_000_000).toFixed(2).replace(".", ",")} M`;
const milesK = (n: number) => `S/ ${miles(n / 1000)}k`;
const diaMes = (iso: string) => `${Number(iso.slice(8, 10))} ${MES_CORTO[Number(iso.slice(5, 7)) - 1]?.toLowerCase()}`;

const APROBADOS = ["APROBADO", "PUBLICADO", "CERRADO", "LIQUIDADO"];
const ETAPA: Record<string, string> = {
  PROPUESTO: "Propuesto",
  EN_REVISION: "En revisión de jefatura",
  ENVIADO_GERENCIA: "Espera tu aprobación",
  APROBADO: "Aprobado",
  PUBLICADO: "Publicado",
};
const TIPO_CREDITO: Record<string, string> = { MICROEMPRESA: "Microempresa", PEQUENA_EMPRESA: "Pequeña empresa", CONSUMO: "Consumo" };
// rojo, naranja y violeta: pasan el validador de color (CVD) en ese orden; las cifras van siempre rotuladas
const COLOR_CARTERA = ["#c8102e", "#e5850b", "#7048e8"];

/** Proyección a fin de mes: avance de hoy dividido por la fracción del mes que pasó. */
type Estado = "camino" | "atencion" | "riesgo";
function estadoDe(avance: number | null, ritmo: number): Estado {
  const proy = ritmo > 0 ? (avance ?? 0) / ritmo : 0;
  return proy >= 1 ? "camino" : proy >= 0.85 ? "atencion" : "riesgo";
}
const ESTADO: Record<Estado, { texto: string; chip: string; barra: string }> = {
  camino: { texto: "En camino", chip: "bg-success-container text-on-success-container", barra: "bg-success" },
  atencion: { texto: "Atención", chip: "bg-gold-container text-on-gold-container", barra: "bg-gold" },
  riesgo: { texto: "En riesgo", chip: "bg-primary-container text-primary", barra: "bg-brand-red" },
};

function Tarjeta({ icono, titulo, extra, children, className }: { icono: string; titulo: string; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <article className={cn("flex min-w-0 flex-col gap-4 rounded-[24px] bg-surface-lowest p-5 shadow-[0_8px_24px_-4px_rgb(139_0_41/0.08)]", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-title text-primary">
          <Icono nombre={icono} className="text-[20px] text-brand-red" />
          {titulo}
        </h2>
        {extra}
      </div>
      {children}
    </article>
  );
}

function Kpi({ icono, titulo, valor, nota, borde, fondo, notaClase }: { icono: string; titulo: string; valor: string; nota: string; borde: string; fondo: string; notaClase?: string }) {
  return (
    <article className={cn("flex items-center gap-3.5 rounded-[24px] border-t-4 bg-surface-lowest p-4 shadow-[0_8px_20px_-4px_rgb(139_0_41/0.08)]", borde)}>
      <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-[16px]", fondo)}>
        <Icono nombre={icono} className="text-[22px]" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-body-sm text-on-surface-variant">{titulo}</span>
        <span className="font-display text-headline tabular-nums text-on-surface">{valor}</span>
        <span className={cn("text-label-sm tabular-nums", notaClase ?? "text-on-surface-variant")}>{nota}</span>
      </span>
    </article>
  );
}

function Hero({ t, ritmo, avance, colocado, meta }: { t: Tablero; ritmo: number; avance: number; colocado: number; meta: number }) {
  const dif = Math.round((avance - ritmo) * 100);
  const aprobados = t.siguiente.ciclos.filter((c) => APROBADOS.includes(c.estado)).length;
  const porDecidir = t.siguiente.ciclos.filter((c) => c.estado === "ENVIADO_GERENCIA").length;
  return (
    <section className="flex flex-col gap-5 rounded-[28px] bg-linear-to-r from-primary to-brand-red p-6 text-white shadow-[0_14px_30px_-6px_rgb(139_0_41/0.3)] lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-full bg-white/15 px-3 py-0.5 text-label-sm">
            {t.agencias.length === 1 ? t.agencias[0]!.agencia : `${t.agencias.length} agencias`} · {mesDe(t.periodo)} {anio(t.periodo)}
          </span>
          <span className={cn("inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-label-sm", dif >= 0 ? "bg-gold text-on-gold" : "bg-white text-primary")}>
            <Icono nombre={dif >= 0 ? "trending_up" : "trending_down"} className="text-[14px]" />
            {dif >= 0 ? `Sobre el ritmo (+${dif} pts)` : `Bajo el ritmo (${dif} pts)`}
          </span>
        </div>
        <h1 className="font-display text-headline-lg text-balance md:text-[30px] md:leading-9">Tablero gerencial · {pct(avance)} de avance</h1>
        <p className="text-body tabular-nums text-white/95">
          Colocado verificado: <strong>{soles(colocado)}</strong> frente a meta de <strong>{soles(meta)}</strong> · corte al {diaMes(t.corte)} (
          {pct(ritmo)} del mes)
        </p>
      </div>
      {t.siguiente.ciclos.length > 0 && (
        <div className="flex shrink-0 flex-col items-start rounded-[24px] border border-white/25 bg-primary/45 px-4 py-2.5 lg:items-end">
          <span className="text-label-sm">Ciclos de {mesDe(t.siguiente.periodo)} aprobados</span>
          <span className="font-display text-headline tabular-nums">
            {aprobados} de {t.siguiente.ciclos.length}
          </span>
          {porDecidir > 0 && <span className="text-label-sm text-gold">{porDecidir} esperan tu decisión</span>}
        </div>
      )}
    </section>
  );
}

function AvanceAgencias({ agencias, ritmo }: { agencias: AgenciaMes[]; ritmo: number }) {
  const tope = Math.max(1, ...agencias.map((a) => a.avance ?? 0));
  return (
    <Tarjeta icono="bar_chart" titulo="Avance por agencia" extra={<span className="rounded-full bg-primary-container px-2.5 py-0.5 text-label-sm text-primary">vs. meta</span>}>
      <ul className="flex flex-col gap-3.5">
        {agencias.map((a) => {
          const e = estadoDe(a.avance, ritmo);
          return (
            <li key={a.agencia_id} className="flex flex-col gap-1" title={`${a.agencia}: ${soles(a.colocado)} de ${soles(a.meta)}`}>
              <span className="flex items-center justify-between gap-2 text-body-sm">
                <span className="flex min-w-0 items-center gap-1.5 text-on-surface">
                  <span className="truncate">{sinAgencia(a.agencia)}</span>
                  {a.es_piloto && <span className="rounded-full bg-ambiciosa-container px-1.5 text-label-sm text-on-ambiciosa-container">piloto</span>}
                  {a.es_control && <span className="rounded-full bg-surface-container px-1.5 text-label-sm text-on-surface-variant">control</span>}
                </span>
                <span className="text-label tabular-nums text-on-surface">{pct(a.avance)}</span>
              </span>
              <span className="relative block h-2.5 rounded-full bg-surface-container">
                <span className={cn("block h-full rounded-full", ESTADO[e].barra)} style={{ width: `${((a.avance ?? 0) / tope) * 100}%` }} />
                <span aria-hidden="true" className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-on-surface" style={{ left: `${(ritmo / tope) * 100}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
      <p className="flex items-center gap-1.5 text-label-sm text-on-surface-variant">
        <span aria-hidden="true" className="inline-block h-3 w-0.5 rounded-full bg-on-surface" />
        Ritmo esperado a la fecha ({pct(ritmo)})
      </p>
    </Tarjeta>
  );
}

function Tendencia({ datos }: { datos: Tablero["tendencia"] }) {
  const [activo, setActivo] = useState<number | null>(null);
  if (!datos.length)
    return (
      <Tarjeta icono="trending_up" titulo="Tendencia">
        <p className="text-body-sm text-on-surface-variant">Aún no hay ciclos liquidados.</p>
      </Tarjeta>
    );
  const W = 300, H = 130, x0 = 44, x1 = 285, yTop = 22, yBase = 100;
  const vals = datos.map((d) => d.cumplimiento);
  const min = Math.min(0.9, ...vals) - 0.02;
  const max = Math.max(1.1, ...vals) + 0.02;
  const x = (i: number) => (datos.length === 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (datos.length - 1));
  const y = (v: number) => yBase - ((v - min) / (max - min)) * (yBase - yTop);
  const pts = datos.map((d, i) => `${x(i)},${y(d.cumplimiento)}`).join(" ");
  const ult = datos.length - 1;
  const sel = activo ?? ult;
  return (
    <Tarjeta icono="trending_up" titulo="Tendencia" extra={<span className="text-label-sm text-on-surface-variant">Cumplimiento de la meta · últimos {datos.length} cierres</span>}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label={`Cumplimiento de ${pct(vals[0])} a ${pct(vals[ult])}`} onMouseLeave={() => setActivo(null)}>
        <defs>
          <linearGradient id="gerTendencia" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c8102e" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#c8102e" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {/* línea del 100% */}
        <line x1={x0 - 10} x2={x1 + 5} y1={y(1)} y2={y(1)} stroke="#958f91" strokeWidth="1" strokeDasharray="3 3" />
        <text x={x0 - 12} y={y(1) + 3} textAnchor="end" fontSize="9" fill="#5f5a5c">100%</text>
        <path d={`M${x(0)} ${y(vals[0]!)} ${datos.map((d, i) => `L${x(i)} ${y(d.cumplimiento)}`).join(" ")} L${x(ult)} ${yBase} L${x(0)} ${yBase} Z`} fill="url(#gerTendencia)" />
        <polyline points={pts} fill="none" stroke="#c8102e" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {datos.map((d, i) => (
          <g key={d.periodo} onMouseEnter={() => setActivo(i)}>
            <rect x={x(i) - 20} y={yTop - 10} width="40" height={yBase - yTop + 30} fill="transparent" />
            <circle cx={x(i)} cy={y(d.cumplimiento)} r={i === sel ? 5 : 4} fill={i === sel ? "#8b0029" : "#c8102e"} stroke="#fff" strokeWidth="2" />
            <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fontWeight={i === sel ? 700 : 400} fill={i === sel ? "#8b0029" : "#5f5a5c"}>
              {mesCorto(d.periodo)}
            </text>
            <title>{`${mesDe(d.periodo)}: ${pct(d.cumplimiento)} · ${soles(d.colocado)} de ${soles(d.meta)}`}</title>
          </g>
        ))}
        <g pointerEvents="none">
          <rect x={Math.min(Math.max(x(sel) - 24, 0), W - 48)} y={Math.max(y(vals[sel]!) - 28, 0)} width="48" height="19" rx="9.5" fill="#8b0029" />
          <text x={Math.min(Math.max(x(sel), 24), W - 24)} y={Math.max(y(vals[sel]!) - 28, 0) + 13} textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
            {pct(vals[sel])}
          </text>
        </g>
      </svg>
      <p className="text-label-sm tabular-nums text-on-surface-variant">
        {mesDe(datos[sel]!.periodo)}: {soles(datos[sel]!.colocado)} colocados de {soles(datos[sel]!.meta)}
      </p>
    </Tarjeta>
  );
}

function Cierre({ c }: { c: NonNullable<Tablero["cierre"]> }) {
  const filas = [
    { texto: "Ambiciosa", n: c.ambiciosa, color: "bg-ambiciosa" },
    { texto: "Retadora", n: c.retadora, color: "bg-retadora" },
    { texto: "Segura", n: c.segura, color: "bg-success" },
    { texto: "No alcanzó la Segura", n: c.no_alcanzo, color: "bg-outline" },
    { texto: "Bloqueado por mora", n: c.bloqueados, color: "bg-brand-red" },
  ];
  const tope = Math.max(1, ...filas.map((f) => f.n));
  return (
    <Tarjeta icono="track_changes" titulo={`Cierre de ${c.periodo ? mesDe(c.periodo) : "—"}`} extra={<span className="text-label-sm tabular-nums text-on-surface-variant">{c.analistas} analistas</span>}>
      <ul className="flex flex-col gap-2.5">
        {filas.map((f) => (
          <li key={f.texto} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-body-sm" title={`${f.texto}: ${f.n} de ${c.analistas}`}>
            <span className="truncate text-on-surface">{f.texto}</span>
            <span className="block h-2.5 rounded-full bg-surface-container">
              <span className={cn("block h-full rounded-full", f.color)} style={{ width: `${(f.n / tope) * 100}%`, minWidth: f.n ? 6 : 0 }} />
            </span>
            <span className="w-16 text-right text-label tabular-nums text-on-surface">
              {f.n} <span className="text-on-surface-variant">({pct(c.analistas ? f.n / c.analistas : 0)})</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-on-surface-variant">
        Meta más alta que cumplió cada analista · bonos pagados {soles(c.bonos)}
      </p>
    </Tarjeta>
  );
}

function TablaAnalistas({ analistas, ritmo, varias }: { analistas: AnalistaMes[]; ritmo: number; varias: boolean }) {
  const [todos, setTodos] = useState(false);
  const [filtro, setFiltro] = useState("");
  // al filtrar se busca en todos, no solo en el top
  const visibles = filtro.trim()
    ? analistas.filter((a) => coincide(filtro, a.analista, a.agencia, ESTADO[estadoDe(a.avance, ritmo)].texto, a.con_ambiciosa ? "Ambiciosa" : null))
    : todos
      ? analistas
      : analistas.slice(0, 6);
  return (
    <Tarjeta
      icono="groups"
      titulo={todos || filtro.trim() ? "Analistas" : "Top analistas"}
      className="xl:col-span-7"
      extra={
        analistas.length > 6 &&
        !filtro.trim() && (
          <button type="button" onClick={() => setTodos(!todos)} className="rounded-full bg-primary-container px-3 py-1 text-label-sm text-primary transition-colors hover:bg-outline-variant">
            {todos ? "Ver solo el top" : `Ver los ${analistas.length} →`}
          </button>
        )
      }
    >
      <FiltroRapido valor={filtro} onCambio={setFiltro} etiqueta="Filtrar analistas" placeholder={varias ? "Nombre, agencia o estado" : "Nombre o estado"} />
      {filtro.trim() && !visibles.length ? (
        <p className="py-2 text-body-sm text-on-surface-variant">Ningún analista coincide con «{filtro.trim()}».</p>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[560px] border-collapse text-left text-body-sm">
            <thead>
              <tr className="border-b border-outline-variant text-label-sm tracking-wider text-on-surface-variant uppercase">
                <th className="py-2 pr-3 font-semibold">Analista</th>
                <th className="py-2 px-3 font-semibold">Avance vs. Retadora</th>
                <th className="py-2 px-3 text-right font-semibold">Mora</th>
                <th className="py-2 pl-3 text-right font-semibold">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {visibles.map((a) => {
                const e = estadoDe(a.avance, ritmo);
                const moraAlta = a.mora !== null && a.mora > a.mora_max;
                return (
                  <tr key={a.analista_id}>
                    <td className="py-2.5 pr-3">
                      <span className="flex flex-col leading-tight">
                        <span className="font-medium text-on-surface">
                          {nombreCorto(a.analista)}
                          {a.con_ambiciosa && <span className="ml-1.5 rounded-full bg-ambiciosa-container px-1.5 text-label-sm text-on-ambiciosa-container">Ambiciosa</span>}
                        </span>
                        {varias && <span className="text-label-sm text-on-surface-variant">{sinAgencia(a.agencia)}</span>}
                      </span>
                    </td>
                    <td className="py-2.5 px-3" title={`${soles(a.colocado)} de ${soles(a.retadora)}`}>
                      <span className="flex items-center gap-2">
                        <span className="block h-2 w-24 shrink-0 overflow-hidden rounded-full bg-surface-container">
                          <span className={cn("block h-full rounded-full", ESTADO[e].barra)} style={{ width: `${Math.min(1, a.avance ?? 0) * 100}%` }} />
                        </span>
                        <span className="font-medium tabular-nums">{pct(a.avance)}</span>
                      </span>
                    </td>
                    <td className={cn("py-2.5 px-3 text-right tabular-nums", moraAlta ? "font-semibold text-brand-red" : "text-on-surface")} title={`Máximo permitido ${pct(a.mora_max, 1)}`}>
                      {moraAlta && <Icono nombre="warning" className="mr-1 text-[14px]" />}
                      {pct(a.mora, 1)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <span className={cn("rounded-full px-2.5 py-0.5 text-label-sm whitespace-nowrap", ESTADO[e].chip)}>{ESTADO[e].texto}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Tarjeta>
  );
}

function Alertas({ t, ritmo }: { t: Tablero; ritmo: number }) {
  const n = t.analistas.length || 1;
  const moraAlta = t.analistas.filter((a) => a.mora !== null && a.mora > a.mora_max);
  const enRiesgo = t.analistas.filter((a) => estadoDe(a.avance, ritmo) === "riesgo");
  const agenciasBajo = t.agencias.filter((a) => estadoDe(a.avance, ritmo) !== "camino");
  const bonos = t.agencias.reduce((s, a) => s + (a.bonos ?? 0), 0);
  const presupuesto = t.agencias.reduce((s, a) => s + (a.presupuesto ?? 0), 0);
  const pendientes = t.siguiente.ciclos.filter((c) => !APROBADOS.includes(c.estado));

  const items: { icono: string; titulo: string; detalle: string; nivel: "riesgo" | "atencion" | "info" }[] = [];
  if (moraAlta.length)
    items.push({
      icono: "report",
      titulo: "Mora sobre su máximo",
      detalle: `${moraAlta.length} analistas (${pct(moraAlta.length / n)}) · bono bloqueado`,
      nivel: "riesgo",
    });
  if (enRiesgo.length)
    items.push({ icono: "warning", titulo: "Analistas lejos del ritmo", detalle: `${enRiesgo.length} proyectan menos del 85% de su Retadora`, nivel: "atencion" });
  if (agenciasBajo.length)
    items.push({
      icono: "storefront",
      titulo: agenciasBajo.length === 1 ? "Agencia bajo el ritmo" : "Agencias bajo el ritmo",
      detalle: agenciasBajo.map((a) => `${sinAgencia(a.agencia)} ${pct(a.avance)}`).join(" · "),
      nivel: "atencion",
    });
  if (pendientes.length)
    items.push({
      icono: "schedule",
      titulo: `Ciclos de ${mesDe(t.siguiente.periodo)} en curso`,
      detalle: pendientes.map((c) => `${sinAgencia(c.agencia)}: ${ETAPA[c.estado] ?? c.estado}`).join(" · "),
      nivel: "info",
    });
  if (presupuesto > 0)
    items.push({ icono: "payments", titulo: "Bonos reservados del mes", detalle: `${soles(bonos)} de ${soles(presupuesto)} (${pct(bonos / presupuesto)})`, nivel: "info" });

  const tono = {
    riesgo: { fondo: "bg-tile-rose", icono: "text-brand-red", chip: "bg-primary-container text-primary", texto: "Riesgo" },
    atencion: { fondo: "bg-tile-amber", icono: "text-on-gold-container", chip: "bg-gold-container text-on-gold-container", texto: "Atención" },
    info: { fondo: "bg-tile-lavender", icono: "text-primary", chip: "bg-surface-lowest text-primary", texto: "Informativa" },
  };

  return (
    <Tarjeta icono="warning" titulo="Riesgos y alertas" className="xl:col-span-5">
      {items.length === 0 ? (
        <p className="text-body-sm text-on-surface-variant">Sin alertas: todas las agencias van al ritmo.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((it) => (
            <li key={it.titulo} className={cn("flex items-center justify-between gap-3 rounded-[20px] px-4 py-3", tono[it.nivel].fondo)}>
              <span className="flex min-w-0 items-center gap-3">
                <Icono nombre={it.icono} className={cn("text-[20px]", tono[it.nivel].icono)} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-label text-on-surface">{it.titulo}</span>
                  <span className="text-body-sm text-on-surface-variant text-pretty">{it.detalle}</span>
                </span>
              </span>
              <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-label-sm", tono[it.nivel].chip)}>{tono[it.nivel].texto}</span>
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

function Semanas({ semanas }: { semanas: Tablero["semanas"] }) {
  const W = 460, H = 130, base = 96, alto = 78, x0 = 24;
  const tope = Math.max(1, ...semanas.flatMap((s) => [s.meta, s.colocado ?? 0]));
  const paso = (W - x0 * 2) / Math.max(1, semanas.length);
  const bw = Math.min(26, paso / 3);
  const h = (v: number) => (v / tope) * alto;
  return (
    <Tarjeta
      icono="equalizer"
      titulo="Colocación semanal vs. meta"
      className="xl:col-span-7"
      extra={
        <span className="flex items-center gap-3 text-label-sm text-on-surface-variant">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-outline-variant" />
            Meta prorrateada
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-brand-red" />
            Colocado
          </span>
        </span>
      }
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label="Colocación semanal comparada con la meta">
        <line x1={x0 / 2} x2={W - x0 / 2} y1={base} y2={base} stroke="#e8e0e3" strokeWidth="1" />
        {semanas.map((s, i) => {
          const cx = x0 + paso * i + paso / 2;
          const real = s.colocado;
          return (
            <g key={s.semana}>
              <rect x={cx - bw - 1} y={base - h(s.meta)} width={bw} height={h(s.meta)} rx="4" fill="#e8e0e3">
                <title>{`Semana ${s.semana} (${diaMes(s.desde)}–${diaMes(s.hasta)}): meta ${soles(s.meta)}`}</title>
              </rect>
              {real !== null ? (
                <rect x={cx + 1} y={base - h(real)} width={bw} height={Math.max(h(real), 1)} rx="4" fill={s.en_curso ? "#8b0029" : real >= s.meta ? "#2e9b47" : "#c8102e"}>
                  <title>{`Semana ${s.semana}: ${soles(real)} colocados (${pct(real / s.meta)} de la meta)${s.en_curso ? " · en curso" : ""}`}</title>
                </rect>
              ) : (
                <rect x={cx + 1} y={base - 6} width={bw} height="6" rx="3" fill="none" stroke="#958f91" strokeDasharray="2 2" />
              )}
              {real !== null && (
                <text x={cx + 1 + bw / 2} y={base - h(real) - 4} textAnchor="middle" fontSize="9" fill="#5f5a5c">
                  {milesK(real)}
                </text>
              )}
              <text x={cx} y={base + 16} textAnchor="middle" fontSize="10" fontWeight={s.en_curso ? 700 : 400} fill={s.en_curso ? "#8b0029" : "#5f5a5c"}>
                Sem {s.semana}
              </text>
              <text x={cx} y={base + 28} textAnchor="middle" fontSize="8.5" fill="#958f91">
                {diaMes(s.desde)}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="text-label-sm text-on-surface-variant">Verde: la semana superó su meta · guinda oscuro: semana en curso · punteado: semanas por venir.</p>
    </Tarjeta>
  );
}

function Cartera({ cartera, mora }: { cartera: Tablero["cartera"]; mora: number | null }) {
  const total = cartera.reduce((s, c) => s + c.monto, 0) || 1;
  const r = 36, C = 2 * Math.PI * r, gap = 1.5;
  let acum = 0;
  return (
    <Tarjeta
      icono="donut_large"
      titulo="Composición de cartera"
      className="xl:col-span-5"
      extra={mora !== null && <span className={cn("text-label-sm", mora > 0.05 ? "text-brand-red" : "text-on-success-container")}>Mora &gt; 30 días {pct(mora, 1)}</span>}
    >
      <div className="flex items-center gap-5">
        <div className="relative flex size-28 shrink-0 items-center justify-center">
          <svg viewBox="0 0 100 100" className="size-full -rotate-90" role="img" aria-label="Cartera por tipo de crédito">
            {cartera.map((c, i) => {
              const largo = (c.monto / total) * C;
              const seg = (
                <circle key={c.tipo} cx="50" cy="50" r={r} fill="none" stroke={COLOR_CARTERA[i] ?? "#958f91"} strokeWidth="15" strokeDasharray={`${Math.max(largo - gap, 0)} ${C}`} strokeDashoffset={-acum}>
                  <title>{`${TIPO_CREDITO[c.tipo] ?? c.tipo}: ${soles(c.monto)} (${pct(c.monto / total)})`}</title>
                </circle>
              );
              acum += largo;
              return seg;
            })}
          </svg>
          <span className="absolute flex flex-col items-center leading-none">
            <span className="text-label-lg tabular-nums text-on-surface">{(total / 1_000_000).toFixed(1).replace(".", ",")} M</span>
            <span className="text-label-sm text-on-surface-variant">S/ vigente</span>
          </span>
        </div>
        <ul className="flex min-w-0 flex-1 flex-col gap-2 text-body-sm">
          {cartera.map((c, i) => (
            <li key={c.tipo} className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-on-surface">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: COLOR_CARTERA[i] ?? "#958f91" }} />
                <span className="truncate">{TIPO_CREDITO[c.tipo] ?? c.tipo}</span>
              </span>
              <span className="flex flex-col items-end leading-tight">
                <span className="font-medium tabular-nums">{pct(c.monto / total)}</span>
                <span className="text-label-sm tabular-nums text-on-surface-variant">{miles(c.creditos)} créditos</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-label-sm text-on-surface-variant">Créditos vigentes, vencidos y en judicial · mora ponderada por saldo.</p>
    </Tarjeta>
  );
}

export function TableroGerencia() {
  const agencias = useQuery({ queryKey: ["agencias"], queryFn: () => api<{ agencia_id: number; nombre: string }[]>("/agencias"), staleTime: Infinity });
  const [agencia, setAgencia] = useState<number | null>(null);
  const tablero = useQuery({
    queryKey: ["tablero-gerencia", agencia],
    queryFn: () => api<Tablero>(`/gerencia/tablero${agencia ? `?agencia=${agencia}` : ""}`),
    placeholderData: (prev) => prev,
  });
  const t = tablero.data;

  const opciones = [{ agencia_id: null as number | null, nombre: "Todas" }, ...(agencias.data ?? []).map((a) => ({ agencia_id: a.agencia_id as number | null, nombre: sinAgencia(a.nombre) }))];

  let cuerpo: ReactNode;
  if (tablero.isPending) cuerpo = <Cargando />;
  else if (tablero.isError) cuerpo = <ErrorCarga error={tablero.error} reintentar={() => tablero.refetch()} />;
  else if (!t || !t.agencias.length) cuerpo = <Vacio titulo="Sin ciclos este mes" texto="Cuando las agencias tengan metas publicadas para el mes, verás aquí su avance." />;
  else {
    const ritmo = t.dias_mes ? t.dias_transcurridos / t.dias_mes : 0;
    const meta = t.agencias.reduce((s, a) => s + a.meta, 0);
    const colocado = t.agencias.reduce((s, a) => s + a.colocado, 0);
    const comprometido = t.agencias.reduce((s, a) => s + a.comprometido, 0);
    const avance = meta ? colocado / meta : 0;
    const probs = t.agencias.flatMap((a) => (a.prob_media !== null ? [a.prob_media] : []));
    const probMedia = t.analistas.length ? t.agencias.reduce((s, a) => s + (a.prob_media ?? 0) * a.analistas, 0) / t.analistas.length : null;
    const bonos = t.agencias.reduce((s, a) => s + (a.bonos ?? 0), 0);
    const presupuesto = t.agencias.reduce((s, a) => s + (a.presupuesto ?? 0), 0);
    const proyeccion = ritmo ? avance / ritmo : 0;

    cuerpo = (
      <div className={cn("flex flex-col gap-5 transition-opacity", tablero.isPlaceholderData && "opacity-60")}>
        <Hero t={t} ritmo={ritmo} avance={avance} colocado={colocado} meta={meta} />

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-4" aria-label="Indicadores clave">
          <Kpi icono="flag" titulo="Meta del mes" valor={millones(meta)} nota={`Comprometido por los equipos ${millones(comprometido)}`} borde="border-brand-red" fondo="bg-primary-container text-brand-red" />
          <Kpi
            icono="verified"
            titulo="Proyección a fin de mes"
            valor={pct(proyeccion)}
            nota={`al ritmo actual · ${millones(colocado)} colocados`}
            borde="border-success"
            fondo="bg-success-container text-on-success-container"
            notaClase={proyeccion >= 1 ? "text-on-success-container" : "text-brand-red"}
          />
          <Kpi
            icono="insights"
            titulo="Probabilidad media de la Retadora"
            valor={pct(probMedia)}
            nota={probs.length > 1 ? `entre ${pct(Math.min(...probs))} y ${pct(Math.max(...probs))} por agencia` : "según el modelo de metas"}
            borde="border-gold"
            fondo="bg-gold-container text-on-gold-container"
            notaClase="text-on-gold-container"
          />
          <Kpi
            icono="payments"
            titulo="Bonos reservados"
            valor={soles(bonos)}
            nota={presupuesto ? `${pct(bonos / presupuesto)} de ${soles(presupuesto)}` : "sin presupuesto asignado"}
            borde="border-primary"
            fondo="bg-tile-lavender text-primary"
            notaClase={presupuesto && bonos > presupuesto ? "text-brand-red" : "text-on-success-container"}
          />
        </section>

        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3" aria-label="Analítica del mes">
          <AvanceAgencias agencias={t.agencias} ritmo={ritmo} />
          <Tendencia datos={t.tendencia} />
          {t.cierre && t.cierre.analistas > 0 && <Cierre c={t.cierre} />}
        </section>

        <section className="grid grid-cols-1 gap-4 xl:grid-cols-12" aria-label="Analistas y alertas">
          <TablaAnalistas analistas={t.analistas} ritmo={ritmo} varias={t.agencias.length > 1} />
          <Alertas t={t} ritmo={ritmo} />
        </section>

        <section className="grid grid-cols-1 gap-4 xl:grid-cols-12" aria-label="Colocación y cartera">
          <Semanas semanas={t.semanas} />
          <Cartera cartera={t.cartera} mora={t.mora_cartera} />
        </section>
      </div>
    );
  }

  return (
    <PantallaJefatura items={NAV_GERENCIA} rol="Gerencia" vista="Vista de gerencia">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Agencia">
        {opciones.map((o) => (
          <button
            key={o.agencia_id ?? "todas"}
            type="button"
            role="tab"
            aria-selected={o.agencia_id === agencia}
            onClick={() => setAgencia(o.agencia_id)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-label transition-colors",
              o.agencia_id === agencia ? "bg-primary text-white" : "border border-outline-variant bg-surface-lowest text-on-surface hover:bg-primary-container",
            )}
          >
            {o.nombre}
          </button>
        ))}
      </div>
      {cuerpo}
    </PantallaJefatura>
  );
}
