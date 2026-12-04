import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { RollingDigits } from "@/components/text/rolling-digits";
import { Avisos } from "@/components/integra/avisos";
import { Encabezado, Icono, Pantalla } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useMiMeta, useMisiones, usePuntos } from "@/lib/consultas";
import { iniciales, mesDe, mesMayus, miles, nivelBonito, pct, primerNombre, soles } from "@/lib/formato";
import { useSesion } from "@/lib/sesion";
import { useIr } from "@/lib/usar";
import { cn } from "@/lib/utils";
import type { MiMeta, Mision, Oferta } from "@/lib/tipos";

/** Qué premió cada movimiento de puntos: título corto y frase para el reconocimiento reciente. */
const ORIGEN: Record<string, { titulo: string; texto: string }> = {
  META_RETADORA: { titulo: "Meta Segura cumplida", texto: "por cumplir tu meta Segura" },
  META_SEGURA: { titulo: "Piso de tu Segura", texto: "por llegar al piso de tu meta Segura" },
  META_TRAMO: { titulo: "Avance en la Retadora", texto: "por tu avance en la Retadora" },
  MISION: { titulo: "Misión completada", texto: "por completar una misión" },
  RECUPERACION: { titulo: "Clientes en mora recuperados", texto: "por recuperar clientes en mora" },
  PISO_COYUNTURA: { titulo: "Esfuerzo en coyuntura", texto: "por tu esfuerzo en coyuntura" },
  COLABORACION: { titulo: "Ayudaste a un colega", texto: "por ayudar a un colega con su duda" },
  APRENDIZAJE: { titulo: "Curso completado", texto: "por completar un curso" },
};

const PASOS = ["Evidencias", "En revisión", "Validado"];

/** Paso actual de una misión (1 a 3): evidencias → revisión de la jefatura → validada. */
function pasoMision(m: Mision) {
  if (m.estado === "CUMPLIDA") return { paso: 3, texto: "Misión cumplida" };
  if (m.estado === "EN_VALIDACION") return { paso: 2, texto: "Evidencias enviadas, falta validación" };
  return { paso: 1, texto: "Carga tus evidencias" };
}

const CARD = "rounded-[24px] border border-white bg-white/95 shadow-[0_8px_24px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)]";

function Seccion({ n, titulo, extra, children }: { n: number; titulo: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 md:gap-3">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h2 className="font-heading text-sm font-extrabold text-on-surface md:text-base">
          {n}. {titulo}
        </h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Indicador({ icono, tono, etiqueta, valor, nota }: { icono: string; tono: string; etiqueta: string; valor: string; nota?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-[22px] border border-white bg-white/90 px-2.5 py-2.5 text-center shadow-[0_8px_20px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)] md:flex-row md:gap-3.5 md:rounded-[24px] md:px-4 md:py-3.5 md:text-left">
      <span aria-hidden="true" className={cn("mb-1.5 flex size-9 shrink-0 items-center justify-center rounded-[13px] bg-gradient-to-br text-white shadow-sm ring-1 ring-white/25 ring-inset md:mb-0 md:size-11 md:rounded-[15px]", tono)}>
        <Icono nombre={icono} className="text-[18px] md:text-[22px]" />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-bold tracking-wider text-slate-600 uppercase md:text-[11px]">{etiqueta}</p>
        <p className="font-heading text-base font-extrabold text-on-surface tabular-nums md:text-lg">
          {valor} {nota && <span className="hidden text-xs font-semibold md:inline">{nota}</span>}
        </p>
      </div>
    </div>
  );
}

/** Montaña con la bandera en la cima, al pie de la tarjeta de la meta. */
function Montana() {
  return (
    <div className="relative h-16 w-full md:h-[155px]" aria-hidden="true">
      <svg viewBox="0 0 360 100" fill="none" preserveAspectRatio="none" className="block size-full">
        <path d="M0 100V80C32 70 64 72 94 84C122 95 142 100 142 100H0Z" fill="#6B0F2B" fillOpacity="0.45" />
        <path d="M230 100C254 74 298 68 332 78C346 82 354 87 360 92V100H230Z" fill="#6B0F2B" fillOpacity="0.45" />
        <ellipse cx="96" cy="46" rx="18" ry="5.5" fill="#fff" fillOpacity="0.2" />
        <ellipse cx="256" cy="48" rx="17" ry="5" fill="#fff" fillOpacity="0.2" />
        <path d="M84 100L136 38L186 100H84Z" fill="#FB7185" fillOpacity="0.45" />
        <path d="M144 100L196 26L248 100H144Z" fill="#F43F5E" />
        <path d="M196 26L248 100H196V26Z" fill="#9F1239" fillOpacity="0.55" />
        <path d="M196 26L181 48L191 44L197 50L203 43L211 48L196 26Z" fill="#fff" />
        <line x1="196" y1="6" x2="196" y2="27" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        <path d="M197 7L214 12.5L197 18V7Z" fill="#FBBF24" />
      </svg>
    </div>
  );
}

/** Tarjeta guinda con la meta en juego: la Segura, o la Retadora si se comprometió y ya pasó la Segura. */
function TarjetaMeta({ datos, o, nombre }: { datos: MiMeta; o: Oferta; nombre: string }) {
  const colocado = datos.avance?.colocado ?? 0;
  const avance = colocado / o.monto_vigente;
  const cumplida = avance >= 1;
  const mora = datos.avance?.mora ?? null;
  const moraOk = mora === null || mora <= o.mora_max;
  const enCurso = datos.ciclo.estado === "PUBLICADO";
  return (
    <div className="relative flex flex-col justify-between overflow-hidden rounded-[26px] bg-[radial-gradient(circle_at_top_right,#E11D48_0%,#BE123C_50%,#881337_100%)] text-white shadow-lg ring-1 shadow-rose-900/20 ring-white/25 ring-inset md:min-h-[372px]">
      <div aria-hidden="true" className="pointer-events-none absolute -top-10 -right-10 size-36 rounded-full bg-white/15 blur-2xl md:-top-12 md:-right-12 md:size-44" />
      <div className="relative z-10 flex flex-col gap-2 p-4 pb-1 md:gap-4 md:p-6 md:pb-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold tracking-wider uppercase md:text-[11px]">
            META {nombre.toUpperCase()} · {mesMayus(datos.ciclo.periodo_id)}
          </span>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold text-emerald-800 shadow-xs md:px-3 md:py-1 md:text-[11px]",
              cumplida ? "bg-emerald-50" : "bg-white",
            )}
          >
            <span className="size-1.5 rounded-full bg-emerald-600 md:size-2" />
            {cumplida ? "¡100% Cumplida!" : enCurso ? "En curso" : "Cerrado"}
          </span>
        </div>
        <div className="flex flex-wrap items-baseline gap-2 md:gap-2.5">
          <RollingDigits value={colocado} format={soles} variant="count" startOnView className="font-heading text-3xl leading-none font-extrabold tracking-tight tabular-nums md:text-4xl" />
          <span className="text-xs font-semibold text-white/95 tabular-nums md:text-sm">de {soles(o.monto_vigente)}</span>
        </div>
        <div>
          <div
            role="progressbar"
            aria-label={`Avance de la meta ${nombre}: ${pct(Math.min(1, avance))}`}
            aria-valuenow={Math.round(Math.min(1, avance) * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="relative h-2.5 w-full rounded-full bg-white/25 md:h-3"
          >
            <div
              className={cn("relative h-full rounded-full transition-[width] duration-700", cumplida ? "bg-yellow-300 shadow-[0_0_14px_rgb(253_224_71/0.75)]" : "bg-white shadow-[0_0_12px_rgb(255_255_255/0.65)]")}
              style={{ width: `${Math.min(1, avance) * 100}%` }}
            >
              <span
                className={cn(
                  "absolute top-1/2 right-0 size-3.5 -translate-y-1/2 rounded-full ring-2 shadow-xs md:size-4",
                  cumplida ? "bg-white ring-amber-400" : "translate-x-1/2 bg-amber-400 ring-white",
                )}
              />
            </div>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums md:mt-2.5 md:text-xs">
            {cumplida ? (
              <>
                <span>Meta total alcanzada</span>
                <span className={cn("font-bold", moraOk ? "text-yellow-300" : "text-white")}>
                  {moraOk ? `Bono ${soles(o.bono_soles)} asegurado` : `Mora sobre ${pct(o.mora_max, 1)}: bono en riesgo`}
                </span>
              </>
            ) : (
              <>
                <span>{pct(avance)} alcanzado</span>
                <span>Faltan {soles(o.monto_vigente - colocado)}</span>
              </>
            )}
          </div>
        </div>
      </div>
      <Montana />
    </div>
  );
}

/** Paso de la misión activa con su avance en tres pasos, o el simulador si no hay misión. */
function SiguientePaso({ activa }: { activa: Mision | undefined }) {
  const ir = useIr();
  const p = activa ? pasoMision(activa) : null;
  return (
    <div className={cn(CARD, "flex flex-col gap-3 p-4 md:p-5")}>
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-sm ring-1 shadow-rose-500/25 ring-white/25 ring-inset">
            <Icono nombre={activa ? "fact_check" : "tune"} className="text-[20px]" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="font-heading text-xs font-bold text-on-surface md:text-sm">{activa ? activa.nombre : "Acércate a tu Segura"}</h3>
              {p && <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[9px] font-bold text-amber-800 tabular-nums md:text-[10px]">{p.paso} de 3</span>}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-600 md:text-xs">{p ? p.texto : "Simula cuántas renovaciones necesitas para llegar."}</p>
          </div>
        </div>
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[14px] border border-amber-200 bg-amber-50">
          <img src="/img/medalla.png" alt="" className="size-8 object-contain mix-blend-multiply" />
        </span>
      </div>

      {p && (
        <div className="pt-0.5" aria-label={`Paso ${p.paso} de 3`}>
          <div className="flex items-center px-3">
            {PASOS.map((_, i) => {
              const n = i + 1;
              const hecho = n < p.paso || p.paso === 3;
              const actual = n === p.paso && p.paso < 3;
              return (
                <span key={n} className="contents">
                  {i > 0 && <span className={cn("h-[2.5px] flex-1", n <= p.paso ? "bg-brand-red" : "bg-slate-200")} />}
                  {hecho || actual ? (
                    <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-red text-white", actual && "ring-4 ring-rose-100")}>
                      <Icono nombre={actual ? "more_horiz" : "check"} className="text-[13px]" />
                    </span>
                  ) : (
                    <span className="size-5 shrink-0 rounded-full border-2 border-slate-500 bg-slate-100" />
                  )}
                </span>
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center justify-between px-0.5 text-[10px] font-semibold md:text-[11px]">
            {PASOS.map((t, i) => (
              <span key={t} className={cn(i + 1 <= p.paso ? "text-primary" : "text-slate-600", i + 1 === p.paso && "font-bold")}>
                {i + 1}. {t}
              </span>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={ir(activa ? "/ruta" : "/metas?tab=simulador")}
        className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-rose-600 to-rose-700 py-2.5 text-xs font-bold text-white shadow-sm shadow-rose-600/20 transition hover:brightness-105 focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:outline-none"
      >
        {activa ? "Ver siguiente hito" : "Abrir simulador"}
        <Icono nombre="chevron_right" className="text-[16px]" />
      </button>
    </div>
  );
}

/**
 * Reto opcional: comprometerse con la Retadora. Hasta el día 10 está disponible para todos; después se desbloquea al
 * cumplir la Segura (RN-06). La primera vez que se ve desbloqueado, el popup se abre solo (una vez por ciclo).
 */
function RetoRetadora({ datos, segura, retadora }: { datos: MiMeta; segura: Oferta; retadora: Oferta }) {
  const qc = useQueryClient();
  const [abierto, setAbierto] = useState(false);
  const cumplida = (datos.avance?.colocado ?? 0) >= segura.monto_vigente;
  const claveAviso = `integra.reto-desbloqueado.${retadora.oferta_id}`;
  useEffect(() => {
    if (!cumplida) return;
    try {
      if (localStorage.getItem(claveAviso)) return;
      localStorage.setItem(claveAviso, "1");
    } catch {
      return; // almacenamiento bloqueado: sin popup automático
    }
    setAbierto(true);
  }, [cumplida, claveAviso]);
  const extra = Math.max(0, retadora.bono_soles - segura.bono_soles);
  const comprometer = useMutation({
    mutationFn: () => api<{ mensaje: string }>("/mi-meta/compromiso", { method: "POST" }),
    onSuccess: (r) => {
      setAbierto(false);
      toast.success("Compromiso enviado", { description: r.mensaje });
      qc.invalidateQueries({ queryKey: claves.miMeta });
    },
    onError: (e) => toast.error("No se pudo registrar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  return (
    <>
      <div className="flex flex-col gap-4 rounded-[24px] border border-amber-200/90 bg-gradient-to-br from-white via-amber-50 to-amber-100/65 p-4 shadow-[0_8px_24px_-6px_rgb(217_119_6/0.12),0_0_0_1px_rgb(251_191_36/0.35)] md:p-5">
        <div className="flex items-start gap-3 md:gap-4">
          <img src="/img/meta-ambiciosa.png" alt="" className="size-14 shrink-0 rounded-2xl bg-white object-contain ring-2 ring-amber-300/80 shadow-sm mix-blend-multiply md:size-16" />
          <div className="min-w-0 flex-1">
            <h3 className="font-heading text-sm leading-snug font-extrabold text-on-surface md:text-base">Reto: Meta Retadora · {soles(retadora.monto_vigente)}</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-700 text-pretty md:text-xs">
              {cumplida ? (
                <>
                  Tu bono de <strong className="text-on-surface">{soles(segura.bono_soles)}</strong> ya está asegurado.{" "}
                </>
              ) : (
                <>
                  Tu meta sigue siendo la Segura de <strong className="text-on-surface">{soles(segura.monto_vigente)}</strong>.{" "}
                </>
              )}
              Si aceptas este reto opcional, puedes sumar hasta <strong className="text-amber-900">+ {soles(extra)}</strong> (tope {soles(retadora.bono_soles)}).
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 rounded-2xl border border-amber-200/80 bg-white/85 p-3">
          <div>
            <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">Nueva meta opcional</p>
            <p className="mt-0.5 font-heading text-sm font-extrabold text-on-surface tabular-nums">{soles(retadora.monto_vigente)}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">Bono extra potencial</p>
            <p className="mt-0.5 font-heading text-sm font-extrabold text-amber-800 tabular-nums">+ {soles(extra)}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAbierto(true)}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-600 to-amber-700 py-3 text-xs font-bold text-white shadow-sm shadow-amber-600/20 transition hover:brightness-105 focus-visible:ring-2 focus-visible:ring-amber-700 focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          Ver reto opcional
          <Icono nombre="chevron_right" className="text-[16px]" />
        </button>
      </div>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-w-[460px] rounded-[28px] p-6">
          <div className="flex flex-col items-center pt-1 text-center">
            <img src="/img/meta-ambiciosa.png" alt="" className="mb-3.5 size-20 rounded-2xl bg-white object-contain ring-4 ring-amber-100 shadow-md mix-blend-multiply" />
            <div className="mb-2.5 flex flex-wrap items-center justify-center gap-2">
              {cumplida && <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">¡Meta Segura 100% cumplida!</span>}
              <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">Reto opcional</span>
            </div>
            <DialogTitle className="font-heading text-xl font-extrabold tracking-tight text-on-surface">
              {cumplida ? "¡Desbloqueaste un nuevo reto!" : "¿Deseas aceptar la Meta Retadora?"}
            </DialogTitle>
            <DialogDescription className="mt-2 max-w-[380px] text-xs leading-relaxed text-slate-600">
              {cumplida ? (
                <>
                  Ya aseguraste tu meta de <strong className="text-on-surface">{soles(segura.monto_vigente)}</strong> y tu bono de{" "}
                  <strong className="text-on-surface">{soles(segura.bono_soles)}</strong>.
                </>
              ) : (
                <>
                  Tu meta del mes sigue siendo la Segura de <strong className="text-on-surface">{soles(segura.monto_vigente)}</strong>.
                </>
              )}{" "}
              Este reto es <strong className="text-on-surface">opcional</strong> y tu jefatura lo confirma.
            </DialogDescription>
          </div>
          <div className="grid grid-cols-2 gap-3 rounded-2xl border border-amber-200/90 bg-amber-50/75 p-3.5">
            <div className="rounded-xl border border-amber-100 bg-white p-3">
              <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">Nuevo reto</p>
              <p className="mt-0.5 font-heading text-base font-extrabold text-on-surface tabular-nums">{soles(retadora.monto_vigente)}</p>
              <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">+ {soles(retadora.monto_vigente - segura.monto_vigente)} adicionales</p>
            </div>
            <div className="rounded-xl border border-amber-100 bg-white p-3">
              <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">Bono adicional</p>
              <p className="mt-0.5 font-heading text-base font-extrabold text-amber-800 tabular-nums">+ {soles(extra)}</p>
              <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">Tope total {soles(retadora.bono_soles)}</p>
            </div>
          </div>
          <p className="text-center text-[11px] text-slate-600 tabular-nums">{pct(retadora.probabilidad)} de probabilidad estimada · mora máxima {pct(retadora.mora_max, 1)}</p>
          <div className="flex flex-col gap-2.5 pt-1">
            <Button roundness="full" size="lg" className="w-full" loading={comprometer.isPending} loadingLabel="Enviando…" onClick={() => comprometer.mutate()}>
              Sí, aceptar el reto opcional
            </Button>
            <Button roundness="full" size="lg" variant="secondary" className="w-full" onClick={() => setAbierto(false)}>
              No por ahora, quedarme en mi meta
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Reconocimiento({ origen, puntos }: { origen: string; puntos: number }) {
  const o = ORIGEN[origen];
  return (
    <Link
      to="/premios"
      className={cn(CARD, "group flex items-center justify-between gap-3 p-3.5 transition hover:border-amber-300 focus-visible:ring-2 focus-visible:ring-brand-red focus-visible:ring-offset-2 focus-visible:outline-none md:p-4")}
    >
      <div className="flex min-w-0 items-center gap-3 md:gap-3.5">
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-sm ring-1 shadow-amber-500/25 ring-white/25 ring-inset md:size-12 md:rounded-[15px]">
          <Icono nombre="emoji_events" relleno className="text-[20px] md:text-[24px]" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 md:gap-2">
            <h3 className="font-heading text-xs leading-snug font-bold text-on-surface md:text-sm">{o?.titulo ?? "Puntos sumados"}</h3>
            <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold text-emerald-800 tabular-nums md:text-[10px]">+{miles(puntos)} pts</span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-600 md:text-xs">
            Sumaste {miles(puntos)} puntos {o?.texto ?? ""}.
          </p>
        </div>
      </div>
      <Icono nombre="chevron_right" className="shrink-0 text-slate-500 transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

export function Inicio() {
  const { usuario } = useSesion();
  const meta = useMiMeta();
  const misiones = useMisiones();
  const puntos = usePuntos();

  const datos = meta.data;
  const segura = datos?.ofertas.find((o) => o.nivel_meta === "RETADORA");
  const retadora = datos?.ofertas.find((o) => o.nivel_meta === "AMBICIOSA");
  const colocado = datos?.avance?.colocado ?? 0;
  const confirmada = datos?.compromiso?.estado === "CONFIRMADO";
  const seguraCumplida = !!segura && colocado >= segura.monto_vigente;
  // con la Retadora confirmada y la Segura superada, la meta en juego pasa a ser la Retadora
  const enJuego = confirmada && seguraCumplida && retadora ? retadora : segura;
  const nombreMeta = enJuego === retadora && retadora ? "Retadora" : "Segura";
  const avance = enJuego ? colocado / enJuego.monto_vigente : 0;
  const felicitar = seguraCumplida && enJuego === segura;
  const activa = misiones.data?.find((m) => ["CONFIRMADA", "EN_CURSO", "EN_VALIDACION"].includes(m.estado));
  const reciente = puntos.data?.movimientos.find((m) => m.puntos > 0);
  const nombre = usuario ? primerNombre(usuario.nombre) : "";
  const reto = segura && retadora && datos?.puedeComprometerse.valor;

  let n = 1;
  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-2.5 px-page pt-2 md:gap-6">
        <section aria-label="Perfil" className="flex items-center justify-between gap-3 md:flex-wrap md:gap-4">
          <div className="flex min-w-0 items-center gap-3 md:gap-3.5">
            <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-label-lg text-white shadow-sm ring-2 ring-white md:size-12">
              {usuario ? iniciales(usuario.nombre) : ""}
            </span>
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-1.5 font-heading text-lg leading-tight font-extrabold text-on-surface md:gap-2 md:text-2xl md:tracking-tight">
                <span>{felicitar ? `¡Felicidades, ${nombre}!` : `Hola, ${nombre}`}</span>
                {felicitar && (
                  <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800 md:text-[11px]">Meta cumplida</span>
                )}
              </h1>
              <p className="mt-0.5 truncate text-[11px] font-medium text-slate-600 md:text-xs">
                {datos?.ciclo.agencia ?? "…"}
                {felicitar && " · 100% Meta Segura cumplida"}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {datos && (
              <span className="hidden items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/95 px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-2xs md:inline-flex">
                <span aria-hidden="true" className="size-2 rounded-full bg-emerald-600" />
                <span className="first-letter:uppercase">{mesDe(datos.ciclo.periodo_id)}</span> · {datos.ciclo.estado === "PUBLICADO" ? (felicitar ? "100% logrado" : "En curso") : "Cerrado"}
              </span>
            )}
            <Avisos />
          </div>
        </section>

        {meta.isPending ? (
          <Cargando />
        ) : meta.isError ? (
          <ErrorCarga error={meta.error} reintentar={() => meta.refetch()} />
        ) : !segura || !enJuego || !datos ? (
          <div className={cn(CARD, "flex flex-col gap-1 p-4")}>
            <h2 className="font-heading text-sm font-extrabold text-on-surface">Tus metas aún no están publicadas</h2>
            <p className="text-xs text-slate-600">{meta.data.puedeComprometerse.motivo}</p>
          </div>
        ) : (
          <>
            <section aria-label="Resumen rápido" className="grid grid-cols-3 gap-2.5 md:gap-4">
              {felicitar ? (
                <>
                  <Indicador icono="verified" tono="from-emerald-500 to-emerald-700 shadow-emerald-500/25" etiqueta="Meta del mes" valor="100%" nota={<span className="text-emerald-700">alcanzada</span>} />
                  <Indicador icono="payments" tono="from-rose-500 to-rose-700 shadow-rose-500/25" etiqueta="Bono asegurado" valor={soles(segura.bono_soles)} nota={<span className="text-emerald-700">· Fijo</span>} />
                </>
              ) : (
                <>
                  <Indicador icono="track_changes" tono="from-rose-500 to-rose-700 shadow-rose-500/25" etiqueta="Meta" valor={pct(avance)} nota={<span className="text-slate-600">de la {nombreMeta}</span>} />
                  <Indicador icono="flag" tono="from-sky-500 to-blue-700 shadow-blue-500/25" etiqueta="Hito" valor={activa ? `${pasoMision(activa).paso} de 3` : "—"} />
                </>
              )}
              {felicitar && puntos.data ? (
                <Indicador icono="stars" tono="from-amber-500 to-amber-700 shadow-amber-500/25" etiqueta="Nivel alcanzado" valor={nivelBonito(puntos.data.nivel)} />
              ) : (
                <Indicador
                  icono="stars"
                  tono="from-amber-500 to-amber-700 shadow-amber-500/25"
                  etiqueta="Puntos"
                  valor={reciente ? `+${miles(reciente.puntos)} pts` : puntos.data ? `${miles(puntos.data.disponible)} pts` : "—"}
                />
              )}
            </section>

            <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-start md:gap-6">
              <Seccion n={n++} titulo="Tu meta del mes">
                <TarjetaMeta datos={datos} o={enJuego} nombre={nombreMeta} />
              </Seccion>

              <div className="flex flex-col gap-2.5 md:gap-5">
                {reto && (
                  <Seccion
                    n={n++}
                    titulo={seguraCumplida ? "Nuevo reto desbloqueado" : "Reto opcional del mes"}
                    extra={<span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-900 md:text-[11px]">Opcional</span>}
                  >
                    <RetoRetadora datos={datos} segura={segura} retadora={retadora} />
                  </Seccion>
                )}
                {!(felicitar && reto) && (
                  <Seccion n={n++} titulo="Tu siguiente paso" extra={<span className="text-[11px] font-semibold text-slate-600 md:text-xs">Esta semana</span>}>
                    <SiguientePaso activa={activa} />
                  </Seccion>
                )}
                {reciente && (
                  <Seccion n={n++} titulo="Reconocimiento reciente">
                    <Reconocimiento origen={reciente.origen} puntos={reciente.puntos} />
                  </Seccion>
                )}
              </div>
            </div>
          </>
        )}
        <div className="pb-4" />
      </main>
    </Pantalla>
  );
}
