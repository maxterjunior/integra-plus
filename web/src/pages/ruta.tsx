import { useId, useState } from "react";
import { Link } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { Encabezado, Icono, Pantalla } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { accionDelDia, AgendaRuta, etiquetaDia } from "@/components/integra/ruta-clientes";
import { BuzonDudasSeccion } from "@/components/integra/buzon-dudas";
import { useMiMeta, useRutaClientes } from "@/lib/consultas";
import { useSesion } from "@/lib/sesion";
import { iniciales, pct, soles } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { MiMeta, Oferta, RutaClientes } from "@/lib/tipos";

type Modo = "segura" | "retadora";

/** Carretera del camino (viewBox 640×135): de abajo a la izquierda hasta la cumbre con la bandera. */
const CAMINO = "M44 104 C 115 104, 138 64, 208 64 C 278 64, 298 100, 368 94 C 438 88, 458 46, 524 42 L 565 34";
const ANCHO = 640;
const ALTO = 135;

const TARJETA = "rounded-[24px] border border-white bg-white/95 p-3.5 shadow-[0_8px_24px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)] md:rounded-[26px] md:p-5";

function Escena({ modo, avance, hitoSegura, nombre }: { modo: Modo; avance: number; hitoSegura: number | null; nombre: string }) {
  const grad = useId();
  const [trazo, setTrazo] = useState<SVGPathElement | null>(null);
  const largo = trazo?.getTotalLength() ?? 0;
  const punto = (f: number) => trazo?.getPointAtLength(f * largo) ?? null;
  const aqui = punto(avance);
  const pinSegura = hitoSegura !== null ? punto(hitoSegura) : null;
  const cima = punto(1);
  const ret = modo === "retadora";

  return (
    <div className="relative h-[108px] w-full md:h-[128px]">
      <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} preserveAspectRatio="none" aria-hidden="true" className="block size-full" fill="none">
        <defs>
          <linearGradient id={grad} x1="0" y1="0" x2={ANCHO} y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#9F1239" />
            <stop offset="55%" stopColor="#E11D48" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
        </defs>
        {/* nubes */}
        <ellipse cx="115" cy="26" rx="28" ry="8" fill="#fff" fillOpacity="0.75" />
        <ellipse cx="290" cy="20" rx="34" ry="9" fill="#fff" fillOpacity="0.7" />
        <ellipse cx="445" cy="30" rx="24" ry="7" fill="#fff" fillOpacity="0.65" />
        {/* cordillera en capas y cumbre con nieve y bandera */}
        <path d="M0 135L85 68L175 135H0Z" fill="#FDA4AF" fillOpacity="0.55" />
        <path d="M125 135L235 48L355 135H125Z" fill="#FB7185" fillOpacity="0.45" />
        <path d="M295 135L420 42L545 135H295Z" fill="#F43F5E" fillOpacity="0.35" />
        <path d="M445 135L565 18L640 96V135H445Z" fill="#BE123C" />
        <path d="M565 18L640 96V135H565V18Z" fill="#881337" fillOpacity="0.65" />
        <path d="M565 18L543 44L556 39L565 46L574 38L586 44L565 18Z" fill="#fff" />
        <line x1="565" y1="2" x2="565" y2="19" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        <path d="M566 3L586 9L566 15V3Z" fill={ret ? "#F59E0B" : "#FBBF24"} />
        {/* carretera: sombra, base, borde y línea central */}
        <path d={CAMINO} transform="translate(0 2)" stroke="#881337" strokeOpacity="0.16" strokeWidth="20" strokeLinecap="round" />
        <path d={CAMINO} stroke="#fff" strokeWidth="16" strokeLinecap="round" />
        <path d={CAMINO} stroke="#E2E8F0" strokeWidth="11" strokeLinecap="round" />
        <path d={CAMINO} stroke="#94A3B8" strokeWidth="1.8" strokeDasharray="5 6" strokeLinecap="round" />
        {/* tramo recorrido */}
        <path
          ref={setTrazo}
          d={CAMINO}
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - avance}
          stroke={ret ? "#D97706" : `url(#${grad})`}
          strokeWidth="6"
          strokeLinecap="round"
          className={cn("motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-out", avance === 0 && "opacity-0")}
        />
        {/* hitos: la Segura (a mitad de camino en la vista Retadora) y la cima */}
        {pinSegura && (
          <circle cx={pinSegura.x} cy={pinSegura.y} r="6" fill="#fff" stroke={avance >= hitoSegura! ? "#16A34A" : "#E11D48"} strokeWidth="3" />
        )}
        {cima && <circle cx={cima.x} cy={cima.y} r="5.5" fill="#fff" stroke={ret ? "#F59E0B" : "#E11D48"} strokeWidth="2.5" />}
      </svg>

      {aqui && (
        <div
          className={cn(
            "absolute flex -translate-x-1/2 -translate-y-[120%] items-center gap-1 rounded-full bg-white py-0.5 pr-2 pl-0.5 shadow-md ring-2 md:gap-1.5 md:pr-2.5 md:pl-1",
            ret ? "ring-amber-600" : "ring-brand-red",
          )}
          style={{ left: `${Math.min(88, Math.max(10, (aqui.x / ANCHO) * 100))}%`, top: `${(aqui.y / ALTO) * 100}%` }}
        >
          <span aria-hidden="true" className={cn("flex size-5 items-center justify-center rounded-full text-[8px] font-bold text-white md:size-6 md:text-[9px]", ret ? "bg-amber-600" : "bg-primary")}>
            {iniciales(nombre)}
          </span>
          <span className={cn("text-[9px] font-extrabold whitespace-nowrap md:text-[10px]", ret ? "text-amber-800" : "text-primary")}>Estás aquí</span>
        </div>
      )}
    </div>
  );
}

/** Paradas de la semana (días de la ruta de clientes) y, al final, la cima con el monto de la meta. */
function Paradas({ ruta, dia, setDia, modo, objetivo }: { ruta: RutaClientes | undefined; dia: string | null; setDia: (d: string) => void; modo: Modo; objetivo: number }) {
  const porCodigo = new Map((ruta?.clientes ?? []).map((c) => [c.codigo, c]));
  const elegido = ruta?.plan.dias.find((x) => x.fecha === dia)?.fecha ?? ruta?.plan.dias[0]?.fecha;
  return (
    <div className="relative z-10 grid grid-cols-3 gap-1.5 sm:grid-cols-6 md:mt-1 md:gap-2">
      {ruta
        ? ruta.plan.dias.map((d) => {
            const activo = d.fecha === elegido;
            return (
              <button
                key={d.fecha}
                type="button"
                aria-pressed={activo}
                onClick={() => setDia(d.fecha)}
                title={d.enfoque}
                className={cn(
                  "rounded-xl px-2 py-1.5 text-left transition",
                  activo ? "border-2 border-brand-red bg-white shadow-xs md:shadow-sm" : "border border-rose-100 bg-white/95 shadow-2xs hover:bg-white",
                )}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className={cn("text-[9px] uppercase md:text-[10px]", activo ? "font-extrabold text-primary" : "font-bold text-on-surface")}>{etiquetaDia(d.fecha, ruta.hoy)}</span>
                  <span
                    className={cn(
                      "text-[9px] font-bold tabular-nums md:text-[10px]",
                      activo ? "flex size-3.5 items-center justify-center rounded-full bg-brand-red text-[8px] text-white md:size-4 md:text-[9px]" : "text-slate-500",
                    )}
                  >
                    {d.paradas.length}
                  </span>
                </span>
                <span className={cn("mt-0.5 block truncate text-[9px] md:text-[10px]", activo ? "font-semibold text-slate-600" : "text-slate-500")}>{accionDelDia(d, porCodigo)}</span>
              </button>
            );
          })
        : Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-[42px] rounded-xl" />)}
      <div
        className={cn(
          "flex flex-col justify-center rounded-xl bg-gradient-to-br px-2 py-1.5 text-white shadow-sm md:px-2.5",
          modo === "retadora" ? "from-amber-500 to-amber-700" : "from-rose-600 to-rose-800",
          "col-start-3 sm:col-start-6",
        )}
      >
        <span className="flex items-center gap-1">
          <Icono nombre="flag" relleno className="text-[11px] text-yellow-300 md:text-[12px]" />
          <span className="text-[8px] font-bold tracking-wider text-white/90 uppercase md:text-[9px]">{modo === "retadora" ? "Retadora" : "Segura"}</span>
        </span>
        <span className="mt-0.5 font-heading text-[11px] font-extrabold tabular-nums md:text-xs">{soles(objetivo)}</span>
      </div>
    </div>
  );
}

/**
 * Camino del mes: solo hay dos metas, la Segura (la asignada; oferta RETADORA de la base) y la Retadora (el reto que
 * el analista acepta; oferta AMBICIOSA).
 * El switch cambia hacia cuál se mide el camino, lo que falta, el bono y el simulador.
 */
function CaminoMeta({ datos, ruta, dia, setDia }: { datos: MiMeta; ruta: RutaClientes | undefined; dia: string | null; setDia: (d: string) => void }) {
  const { usuario } = useSesion();
  const segura = datos.ofertas.find((o) => o.nivel_meta === "RETADORA");
  const retadora = datos.ofertas.find((o) => o.nivel_meta === "AMBICIOSA");
  const colocado = datos.avance?.colocado ?? 0;
  const aceptada = datos.compromiso?.estado === "CONFIRMADO";
  const [elegido, setModo] = useState<Modo | null>(null);

  if (!segura)
    return (
      <section aria-label="Camino de tu ruta y meta" className={cn(TARJETA, "flex flex-col items-center gap-2 py-8 text-center")}>
        <Icono nombre="flag" className="text-[28px] text-brand-red" />
        <p className="text-body-sm text-on-surface-variant text-pretty">{datos.puedeComprometerse.motivo ?? "Todavía no tienes una meta este mes."}</p>
      </section>
    );

  // con el reto aceptado y la Segura superada, el camino se mide de entrada hacia la Retadora
  const modo: Modo = elegido ?? (retadora && aceptada && colocado >= segura.monto_vigente ? "retadora" : "segura");
  const ret = modo === "retadora" && retadora ? retadora : null;
  const o: Oferta = ret ?? segura;
  const falta = Math.max(0, o.monto_vigente - colocado);
  const avance = Math.min(1, colocado / o.monto_vigente);
  const cumplida = colocado >= o.monto_vigente;

  const badge = cumplida
    ? { texto: "Cumplida", clase: "border-emerald-200 bg-emerald-50 text-emerald-800" }
    : ret
      ? aceptada
        ? { texto: "Reto aceptado", clase: "border-amber-300 bg-amber-100 text-amber-900" }
        : { texto: "Sin aceptar", clase: "border-slate-200 bg-slate-100 text-slate-700" }
      : { texto: "En curso", clase: "border-rose-200 bg-rose-50 text-primary" };
  const cta = ret && !aceptada ? { texto: "Ver el reto Retadora", a: "/metas" } : { texto: ret ? "Simular Meta Retadora" : "Simular cómo llegar", a: "/metas?tab=simulador" };

  const opcion = (m: Modo) =>
    cn(
      "flex items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-[11px] transition md:px-3.5 md:text-xs",
      modo === m ? cn("bg-white font-bold shadow-xs", m === "retadora" ? "text-amber-900" : "text-primary") : "font-semibold text-slate-600 hover:text-on-surface",
    );

  return (
    <section aria-label="Camino de tu ruta y meta" className={cn(TARJETA, "flex flex-col gap-3 md:gap-4")}>
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-4">
        <div className="flex items-start gap-2.5 md:items-center md:gap-3">
          <span
            aria-hidden="true"
            className={cn(
              "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br text-white shadow-sm md:mt-0 md:size-10 md:rounded-[14px]",
              ret ? "from-amber-500 to-amber-700 shadow-amber-500/20" : "from-rose-500 to-rose-700 shadow-rose-500/20",
            )}
          >
            <Icono nombre="track_changes" className="text-[18px] md:text-[20px]" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 md:justify-start md:flex-wrap">
              <h2 className="font-heading text-sm leading-tight font-extrabold text-on-surface md:text-base">Camino a tu Meta {ret ? "Retadora" : "Segura"}</h2>
              <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold md:px-2.5 md:text-[11px]", badge.clase)}>{badge.texto}</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-600 md:text-xs">
              {ret ? (
                <>
                  Meta Segura {pct(Math.min(1, colocado / segura.monto_vigente))} (<strong className="text-on-surface">{soles(segura.monto_vigente)}</strong>) ·{" "}
                  {cumplida ? (
                    <>¡Llegaste a la Retadora con <strong className="text-on-surface">{soles(colocado)}</strong>!</>
                  ) : (
                    <>Faltan <strong className="text-amber-800">{soles(falta)}</strong> para <strong className="text-on-surface">{soles(o.monto_vigente)}</strong></>
                  )}
                </>
              ) : (
                <>
                  Avance <strong className="text-on-surface">{soles(colocado)}</strong> de <strong className="text-on-surface">{soles(o.monto_vigente)}</strong> ·{" "}
                  {cumplida ? <strong className="text-emerald-700">¡Meta cumplida!</strong> : <>Faltan <strong className="text-primary">{soles(falta)}</strong></>}
                </>
              )}
            </p>
          </div>
        </div>

        {retadora && (
          <div role="group" aria-label="Cambiar vista de meta" className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-slate-100 p-1 md:inline-flex">
            <button type="button" aria-pressed={modo === "segura"} onClick={() => setModo("segura")} className={opcion("segura")}>
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-brand-red md:size-2" />
              <span className="truncate">Meta Segura</span>
            </button>
            <button type="button" aria-pressed={modo === "retadora"} onClick={() => setModo("retadora")} className={opcion("retadora")}>
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-amber-500 md:size-2" />
              <span className="truncate">
                <span className="hidden md:inline">Meta </span>Retadora{aceptada && " (Aceptada)"}
              </span>
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-stretch lg:gap-4">
        <div className="relative flex flex-col justify-between gap-2 overflow-hidden rounded-2xl border border-rose-200/80 bg-gradient-to-br from-rose-50 via-rose-100/75 to-amber-100/85 p-2.5 shadow-inner md:p-3.5 lg:col-span-8 lg:min-h-[192px]">
          <div aria-hidden="true" className="pointer-events-none absolute -top-5 right-6 size-24 rounded-full bg-amber-300/35 blur-xl md:-top-6 md:right-12 md:size-28" />
          <Escena modo={modo} avance={avance} hitoSegura={ret ? Math.min(1, segura.monto_vigente / ret.monto_vigente) : null} nombre={usuario?.nombre ?? ""} />
          <Paradas ruta={ruta} dia={dia} setDia={setDia} modo={modo} objetivo={o.monto_vigente} />
        </div>

        <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50 p-3 md:gap-3 md:p-4 lg:col-span-4">
          <div className="grid grid-cols-2 gap-2 md:gap-2.5">
            <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 md:px-3">
              <p className="text-[9px] font-bold tracking-wider text-slate-500 uppercase md:text-[10px]">{ret ? "Por colocar (reto)" : "Por colocar"}</p>
              <p className={cn("mt-0.5 font-heading text-base font-extrabold tabular-nums md:text-lg", ret ? "text-amber-800" : "text-primary")}>{soles(falta)}</p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 md:px-3">
              <p className="text-[9px] font-bold tracking-wider text-slate-500 uppercase md:text-[10px]">{ret ? "Bono total" : "Bono proyectado"}</p>
              <p className="mt-0.5 font-heading text-base font-extrabold text-emerald-700 tabular-nums md:text-lg">{soles(o.bono_soles)}</p>
            </div>
          </div>

          <div className="flex flex-col gap-1 md:gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold md:text-xs">
              <span className="text-slate-700">{ret ? "Avance hacia Meta Retadora" : "Avance hacia la meta"}</span>
              <span className={cn("font-extrabold tabular-nums", ret ? "text-amber-800" : "text-primary")}>{pct(avance)}</span>
            </div>
            <div
              role="progressbar"
              aria-label={ret ? "Avance hacia Meta Retadora" : "Avance hacia la meta"}
              aria-valuenow={Math.round(avance * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2 w-full overflow-hidden rounded-full bg-rose-100 md:h-2.5"
            >
              <div
                className={cn("h-full rounded-full bg-gradient-to-r transition-all duration-300", ret ? "from-amber-500 to-amber-700" : "from-rose-600 to-rose-800")}
                style={{ width: `${avance * 100}%` }}
              />
            </div>
          </div>

          <Link
            to={cta.a}
            className={cn(
              "flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:brightness-105 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none md:gap-2",
              ret ? "from-amber-600 to-amber-700 shadow-amber-600/20 focus-visible:ring-amber-700" : "from-rose-600 to-rose-700 shadow-rose-600/20 focus-visible:ring-brand-red",
            )}
          >
            {cta.texto}
            <Icono nombre="chevron_right" className="text-[16px]" />
          </Link>
        </div>
      </div>
    </section>
  );
}

export function Ruta() {
  const meta = useMiMeta();
  const ruta = useRutaClientes();
  const [dia, setDia] = useState<string | null>(null);

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-3 px-page pt-2 md:gap-6">
        <div className="flex items-center justify-between gap-2 px-0.5 md:flex-wrap md:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-sm ring-1 ring-white/25 ring-inset md:size-11 md:rounded-[15px]"
            >
              <Icono nombre="flag" className="text-[18px] md:text-[22px]" />
            </span>
            <div className="min-w-0">
              <h1 className="font-heading text-lg leading-tight font-extrabold text-on-surface md:text-2xl md:tracking-tight">Mi Ruta</h1>
              <p className="truncate text-[11px] font-medium text-slate-600 md:mt-0.5 md:text-xs">
                {meta.data ? `${meta.data.ciclo.agencia} · ` : ""}Tu camino del mes<span className="hidden md:inline"> y agenda priorizada de clientes</span>
              </p>
            </div>
          </div>
          {ruta.data && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-slate-800 shadow-2xs md:px-3.5 md:py-2 md:text-xs">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-600 md:size-2" />
              <span className="hidden md:inline">Quedan </span>
              {ruta.data.dias_habiles_restantes} {ruta.data.dias_habiles_restantes === 1 ? "día hábil" : "días hábiles"}
            </span>
          )}
        </div>

        {meta.isPending ? (
          <Cargando />
        ) : meta.isError ? (
          <ErrorCarga error={meta.error} reintentar={() => meta.refetch()} />
        ) : (
          <CaminoMeta datos={meta.data} ruta={ruta.data} dia={dia} setDia={setDia} />
        )}

        {ruta.isPending ? (
          <Cargando bloques={2} />
        ) : ruta.isError ? (
          <ErrorCarga error={ruta.error} reintentar={() => ruta.refetch()} />
        ) : (
          <AgendaRuta r={ruta.data} dia={dia} />
        )}

        <BuzonDudasSeccion className="pb-6" />
      </main>
    </Pantalla>
  );
}
