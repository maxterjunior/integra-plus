import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { RollingDigits } from "@/components/text/rolling-digits";
import { Destello, Encabezado, Icono, Pantalla } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useEventos, useMiMeta } from "@/lib/consultas";
import { fechaCorta, mesMayus, miles, nivelBonito, pct, soles } from "@/lib/formato";
import { useDebounce, useIr } from "@/lib/usar";
import { cn } from "@/lib/utils";
import type { MiMeta, Oferta, ParamContexto, Simulacion } from "@/lib/tipos";

const SOMBRA_TARJETA = "shadow-[0_8px_24px_-6px_rgba(15,23,42,0.07),0_0_0_1px_rgba(203,213,225,0.75)]";
const TARJETA = cn("rounded-[24px] border border-white bg-white/95 p-4 backdrop-blur-md md:rounded-[26px] md:p-5", SOMBRA_TARJETA);

/** Segura (oferta RETADORA, obligatoria) y Retadora (oferta AMBICIOSA, con compromiso). */
const metasDe = (ofertas: Oferta[]) => ({
  segura: ofertas.find((o) => o.nivel_meta === "RETADORA")!,
  retadora: ofertas.find((o) => o.nivel_meta === "AMBICIOSA")!,
});

/* ------------------------------------------------------------------ Mi Meta */

function Requisito({ ok, pendiente = false, children }: { ok: boolean; pendiente?: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5 rounded-2xl border border-slate-200/70 bg-slate-50/90 px-3 py-2">
      <span
        className={cn(
          "flex size-4 shrink-0 items-center justify-center rounded-full text-white",
          ok ? "bg-emerald-600" : pendiente ? "bg-amber-500" : "bg-[#E11D48]",
        )}
        aria-hidden="true"
      >
        <Icono nombre={ok ? "check" : pendiente ? "priority_high" : "close"} className="text-[12px]" />
      </span>
      <span className="text-xs font-medium text-slate-800">{children}</span>
    </li>
  );
}

function Dato({ titulo, valor, tono, borde }: { titulo: string; valor: string; tono: string; borde?: string }) {
  return (
    <div className={cn(borde && ["border-l pl-3", borde])}>
      <p className="text-[10px] font-bold tracking-wider text-slate-600 uppercase">{titulo}</p>
      <p className={cn("mt-0.5 font-heading text-xs font-extrabold tabular-nums md:text-sm", tono)}>{valor}</p>
    </div>
  );
}

function MiMetaTab({ datos, irA }: { datos: MiMeta; irA: (tab: string) => void }) {
  const qc = useQueryClient();
  const { segura, retadora } = metasDe(datos.ofertas);
  const colocado = datos.avance?.colocado ?? 0;
  const mora = datos.avance?.mora ?? null;
  const alertas = datos.avance?.alertas_pendientes ?? 0;
  const estado = datos.compromiso?.estado;
  const comprometida = estado === "PENDIENTE" || estado === "CONFIRMADO";
  const cumpleSegura = colocado >= segura.monto_vigente;
  // Cubierta la Segura y con compromiso, el reto del mes pasa a ser la Retadora.
  const enReto = cumpleSegura && comprometida;
  const meta = enReto ? retadora : segura;
  const avance = colocado / meta.monto_vigente;
  const cumplida = colocado >= meta.monto_vigente;
  const moraOk = mora === null || mora <= meta.mora_max;

  const comprometer = useMutation({
    mutationFn: () => api<{ mensaje: string }>("/mi-meta/compromiso", { method: "POST" }),
    onSuccess: (r) => {
      toast.success("Compromiso enviado", { description: r.mensaje });
      qc.invalidateQueries({ queryKey: claves.miMeta });
    },
    onError: (e) => toast.error("No se pudo registrar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  const insignia = estado === "CONFIRMADO"
    ? { texto: "Comprometida", clase: "border-emerald-300 bg-emerald-50 text-emerald-800" }
    : estado === "PENDIENTE"
      ? { texto: "Compromiso pendiente", clase: "border-amber-300 bg-amber-50 text-amber-800" }
      : datos.puedeComprometerse.valor
        ? cumpleSegura
          ? { texto: "Desbloqueada", clase: "border-amber-300 bg-[#FDE047] text-[#202333]" }
          : { texto: "Disponible", clase: "border-rose-200 bg-rose-50 text-[#9F1239]" }
        : { texto: cumpleSegura ? "Cerrada" : "Bloqueada", clase: "border-rose-200 bg-rose-50 text-[#9F1239]" };
  const desbloqueada = cumpleSegura && !comprometida && datos.puedeComprometerse.valor;

  return (
    <div className="flex flex-col gap-3.5 md:grid md:grid-cols-2 md:items-start md:gap-5">
      <section className="flex flex-col gap-2.5">
        <h2 className="px-0.5 font-heading text-sm font-extrabold text-[#202333] md:text-base">
          {enReto ? "Tu reto Retadora en curso" : comprometida ? "Tu compromiso activo" : "Tu meta del mes"}
        </h2>
        <div className="relative flex flex-col gap-4 overflow-hidden rounded-[26px] bg-[radial-gradient(circle_at_top_right,#E11D48_0%,#BE123C_55%,#881337_100%)] p-5 text-white shadow-lg ring-1 shadow-rose-900/20 ring-white/25 ring-inset md:p-6">
          <div className="pointer-events-none absolute -top-10 -right-10 size-36 rounded-full bg-white/15 blur-2xl" aria-hidden="true" />
          <div className="relative flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold tracking-wider uppercase md:text-xs">
              Meta {enReto ? "Retadora" : "Segura"} · {mesMayus(datos.ciclo.periodo_id)}
            </span>
            {cumplida ? (
              <span className="rounded-full bg-[#FDE047] px-2.5 py-0.5 text-[10px] font-extrabold text-[#202333] shadow-xs">Cumplida</span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold text-emerald-800 shadow-xs">
                <span className="size-1.5 rounded-full bg-emerald-600" />
                En curso
              </span>
            )}
          </div>
          <div className="relative flex flex-col gap-1">
            <div className="flex flex-wrap items-baseline gap-2">
              <RollingDigits value={colocado} format={soles} variant="count" className="font-heading text-3xl leading-none font-extrabold tracking-tight tabular-nums md:text-4xl" />
              <span className="text-xs font-semibold text-white/95 tabular-nums">de {soles(meta.monto_vigente)}</span>
            </div>
            <p className="text-[11px] text-white/90 text-pretty md:text-xs">
              {enReto ? "Ya cumpliste tu Segura. Vas por el bono mayor de la Retadora." : "Tu meta obligatoria del mes: al cumplirla cobras el bono si cuidas la mora."}
            </p>
          </div>
          <div className="relative">
            <div
              className="relative h-3 w-full rounded-full bg-white/25"
              role="progressbar"
              aria-valuenow={Math.round(Math.min(1, avance) * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Avance de la meta ${enReto ? "Retadora" : "Segura"}`}
            >
              <div
                className={cn("relative h-full rounded-full transition-[width] duration-500", enReto ? "bg-[#FDE047] shadow-[0_0_12px_rgba(253,224,71,0.55)]" : "bg-white shadow-[0_0_12px_rgba(255,255,255,0.65)]")}
                style={{ width: `${Math.min(100, avance * 100)}%` }}
              >
                <span
                  className={cn(
                    "absolute top-1/2 right-0 size-3.5 translate-x-1/2 -translate-y-1/2 rounded-full shadow-xs",
                    enReto ? "bg-white ring-2 ring-[#BE123C]" : "bg-[#FBBF24] ring-2 ring-white",
                  )}
                />
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] font-semibold tabular-nums md:text-xs">
              <span>{pct(avance)} alcanzado</span>
              <span>{cumplida ? "¡Meta cumplida!" : `Faltan ${soles(meta.monto_vigente - colocado)}`}</span>
            </div>
          </div>
        </div>

        <div className={cn(TARJETA, "flex flex-col gap-3")}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-[#10B981] to-[#047857] text-white shadow-xs" aria-hidden="true">
                <Icono nombre="verified_user" className="text-[18px]" />
              </span>
              <div className="min-w-0">
                <h3 className="font-heading text-sm font-extrabold text-[#202333]">Condiciones de calidad</h3>
                <p className="text-[11px] text-slate-600">Requisitos para cobrar el bono</p>
              </div>
            </div>
            <span className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800 tabular-nums">
              Hasta {soles(meta.bono_soles)}
            </span>
          </div>
          <ul className="flex flex-col gap-2">
            <Requisito ok={moraOk}>
              Mora <strong>{pct(mora, 1)}</strong> {moraOk ? "dentro" : "fuera"} del máximo de {pct(meta.mora_max, 1)}
            </Requisito>
            <Requisito ok={alertas === 0} pendiente>
              {alertas ? `${alertas} alerta(s) de calidad por revisar` : "Sin alertas de calidad pendientes"}
            </Requisito>
          </ul>
        </div>
      </section>

      {enReto ? (
        <section className="flex flex-col gap-2">
          <h2 className="px-0.5 font-heading text-sm font-extrabold text-[#202333] md:text-base">Meta Segura completada</h2>
          <div className={cn(TARJETA, "flex flex-col gap-3 border-emerald-200")}>
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px] border border-emerald-200 bg-emerald-50 text-emerald-700" aria-hidden="true">
                <Icono nombre="task_alt" className="text-[20px]" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-heading text-sm font-extrabold text-[#202333] tabular-nums">Meta Segura · {soles(segura.monto_vigente)}</h3>
                  <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Cumplida</span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600 text-pretty">
                  Alcanzaste <strong>{soles(colocado)}</strong>. La Retadora suma <strong>+ {soles(Math.max(0, retadora.bono_soles - segura.bono_soles))}</strong> de bono.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
              <Dato titulo="Bono Segura" valor={soles(segura.bono_soles)} tono="text-emerald-700" />
              <Dato titulo="Extra Retadora" valor={`+ ${soles(Math.max(0, retadora.bono_soles - segura.bono_soles))}`} tono="text-[#9F1239]" borde="border-emerald-200" />
            </div>
          </div>
        </section>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className="px-0.5 font-heading text-sm font-extrabold text-[#202333] md:text-base">{desbloqueada ? "Nuevo reto desbloqueado" : "Siguiente nivel opcional"}</h2>
          <div className={cn(TARJETA, "flex flex-col gap-3", desbloqueada ? "border-amber-200/90 bg-gradient-to-br from-white via-[#FFFBEB] to-[#FEF3C7]/65" : "bg-white/85")}>
            <div className="flex items-start gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] border border-slate-200 bg-slate-100 text-slate-600" aria-hidden="true">
                <Icono nombre={comprometida ? "flag" : datos.puedeComprometerse.valor ? "rocket_launch" : "lock"} className="text-[20px]" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h3 className="font-heading text-sm font-extrabold text-[#202333] tabular-nums">Meta Retadora · {soles(retadora.monto_vigente)}</h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">Opcional</span>
                  <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", insignia.clase)}>{insignia.texto}</span>
                  <span className="text-[10px] font-semibold text-slate-500 tabular-nums">{pct(retadora.probabilidad)} prob.</span>
                </div>
                <p className="pt-0.5 text-[11px] leading-relaxed text-slate-600 text-pretty">
                  {comprometida ? (
                    <>
                      Te comprometiste el {fechaCorta(datos.compromiso!.solicitado_en)}.{" "}
                      {cumpleSegura ? "Ya cubriste tu Segura: ve por la Retadora." : <>Primero cubre tu <strong>Segura ({soles(segura.monto_vigente)})</strong> y luego ve por la Retadora.</>}
                    </>
                  ) : desbloqueada ? (
                    <>
                      Cumpliste tu Segura y tu bono de <strong>{soles(segura.bono_soles)}</strong>. Si aceptas este reto opcional puedes sumar hasta{" "}
                      <strong>+ {soles(Math.max(0, retadora.bono_soles - segura.bono_soles))}</strong>; mora máxima {pct(retadora.mora_max, 1)}.
                    </>
                  ) : datos.puedeComprometerse.valor ? (
                    <>
                      Mayor exigencia y bono superior. Puedes comprometerte <strong>hasta el día 10</strong> o, después, cuando cumplas tu Segura; mora máxima {pct(retadora.mora_max, 1)}.
                    </>
                  ) : (
                    datos.puedeComprometerse.motivo ?? "El plazo para comprometerte con la Retadora ya cerró."
                  )}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200/80 bg-slate-50 p-3">
              <Dato
                titulo="Para tu Segura"
                valor={cumpleSegura ? "Cumplida" : `Faltan ${soles(segura.monto_vigente - colocado)}`}
                tono={cumpleSegura ? "text-emerald-700" : "text-[#9F1239]"}
              />
              <Dato titulo="Bono Retadora" valor={`Hasta ${soles(retadora.bono_soles)}`} tono="text-emerald-700" borde="border-slate-200" />
            </div>
            <div className={cn("grid gap-2", !comprometida && datos.puedeComprometerse.valor ? "grid-cols-2" : "grid-cols-1")}>
              <button
                type="button"
                onClick={() => irA("simulador")}
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white py-2.5 text-xs font-bold text-slate-700 transition-colors hover:border-rose-200 hover:text-[#9F1239]"
              >
                <Icono nombre="tune" className="text-[16px]" />
                Simular
              </button>
              {!comprometida && datos.puedeComprometerse.valor && (
                <button
                  type="button"
                  disabled={comprometer.isPending}
                  onClick={() => comprometer.mutate()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#E11D48] to-[#BE123C] py-2.5 text-xs font-bold text-white shadow-sm shadow-rose-600/20 transition-opacity hover:opacity-95 disabled:opacity-60"
                >
                  {comprometer.isPending ? "Enviando…" : desbloqueada ? "Aceptar el reto" : "Comprometerme"}
                  <Icono nombre="check" className="text-[16px]" />
                </button>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Simulador */

type PlanSimulacion = { renovaciones: number; nuevos: number; recuperados: number; colaboraciones: number; minicursos: number; cursos: number };

const PASTILLA = {
  rosa: "border-rose-200 bg-rose-50 text-[#9F1239]",
  ambar: "border-amber-200 bg-amber-50 text-amber-800",
  cielo: "border-sky-200 bg-sky-50 text-sky-800",
  menta: "border-emerald-200 bg-emerald-50 text-emerald-800",
} as const;

function Deslizador({ id, titulo, detalle, valor, max, tono, onCambio }: {
  id: string;
  titulo: string;
  detalle: string;
  valor: number;
  max: number;
  tono: keyof typeof PASTILLA;
  onCambio: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-slate-200/75 bg-slate-50/90 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <label htmlFor={id} className="font-heading text-xs font-bold text-[#202333]">
            {titulo}
          </label>
          <span className="text-[10px] text-slate-600 tabular-nums">{detalle}</span>
        </div>
        <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums", PASTILLA[tono])} aria-hidden="true">
          {valor}
        </span>
      </div>
      <input id={id} type="range" min={0} max={max} step={1} value={valor} onChange={(e) => onCambio(Number(e.target.value))} className="caja-slider w-full" />
    </div>
  );
}

function Indicador({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col rounded-[18px] border border-white bg-white/95 p-2.5 backdrop-blur-md md:p-3.5", SOMBRA_TARJETA)}>
      <span className="text-[9px] font-bold tracking-wider text-slate-600 uppercase md:text-[10px]">{titulo}</span>
      {children}
    </div>
  );
}

function BarraAporte({ texto, monto, ancho, color }: { texto: string; monto: number; ancho: number; color: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between text-[10px] font-semibold text-white/95 tabular-nums md:text-[11px]">
        <span>{texto}</span>
        <span>+ {soles(monto)}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
        <div className={cn("h-full rounded-full transition-[width] duration-300", color)} style={{ width: `${Math.min(100, ancho * 100)}%` }} />
      </div>
    </div>
  );
}

function Hito({ nombre, monto, bono, estado, activo }: { nombre: string; monto: number; bono: number; estado: string; activo: boolean }) {
  return (
    <div className={cn("rounded-xl border px-2.5 py-1.5", activo ? "border-white/15 bg-white/10" : "border-white/10 bg-white/5")}>
      <div className="flex items-center justify-between gap-1">
        <span className={cn("text-[9px] font-bold uppercase", activo ? "text-white/85" : "text-white/75")}>{nombre}</span>
        <span className={cn("text-[9px] font-bold tabular-nums", activo ? "text-[#FDE047]" : "text-white/75")}>{estado}</span>
      </div>
      <p className="mt-0.5 font-heading text-[11px] font-extrabold text-white/95 tabular-nums">
        {soles(monto)} · {bono > 0 ? `Bono ${soles(bono)}` : "Sin bono"}
      </p>
    </div>
  );
}

type AnalisisSimulacion = { resumen: string; pasos: string[]; cuidado: string; modelo: string; aviso?: string };
type EstadoAnalisis = { id: string; estado: "ANALIZANDO" | "LISTO" | "ERROR"; analisis?: AnalisisSimulacion; error?: string };

/** Análisis con IA: el POST lo inicia en segundo plano y se consulta cada 2 s hasta que termina. */
function useAnalisisSimulacion() {
  const [trabajo, setTrabajo] = useState<{ id: string; plan: PlanSimulacion } | null>(null);
  const iniciar = useMutation({
    mutationFn: (plan: PlanSimulacion) => api<EstadoAnalisis>("/mi-meta/simular/ia", { method: "POST", body: plan }),
    onSuccess: (r, plan) => setTrabajo({ id: r.id, plan }),
    onError: (e) => toast.error("No se pudo analizar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });
  const estado = useQuery({
    queryKey: ["simulacion-ia", trabajo?.id],
    queryFn: () => api<EstadoAnalisis>(`/mi-meta/simular/ia/${trabajo!.id}`),
    enabled: !!trabajo,
    refetchInterval: (q) => (q.state.data?.estado === "LISTO" || q.state.data?.estado === "ERROR" ? false : 2000),
  });
  const actual = estado.data?.id === trabajo?.id ? estado.data : undefined;
  return {
    analizar: (plan: PlanSimulacion) => iniciar.mutate(plan),
    analizando: iniciar.isPending || (!!trabajo && (!actual || actual.estado === "ANALIZANDO") && !estado.isError),
    resultado: actual?.estado === "LISTO" ? actual.analisis : undefined,
    error: actual?.estado === "ERROR" ? actual.error : estado.isError ? (estado.error as Error).message : undefined,
    planAnalizado: trabajo?.plan,
  };
}

function SimuladorTab({ datos }: { datos: MiMeta }) {
  const [plan, setPlan] = useState<PlanSimulacion>({ renovaciones: 4, nuevos: 2, recuperados: 1, colaboraciones: 1, minicursos: 1, cursos: 0 });
  const ia = useAnalisisSimulacion();
  const ir = useIr();
  const pedido = useDebounce(plan, 300);
  const sim = useQuery({
    queryKey: ["simulacion", pedido],
    queryFn: () => api<Simulacion>("/mi-meta/simular", { body: pedido }),
    placeholderData: keepPreviousData,
  });
  const { segura, retadora } = metasDe(datos.ofertas);
  const r = sim.data;
  const hoy = datos.avance?.colocado ?? 0;
  const total = r?.colocacion ?? hoy;
  // Mientras la proyección no cubra la Segura se mide contra ella; cubierta, el reto pasa a la Retadora.
  const objetivo = total >= segura.monto_vigente ? retadora : segura;
  const retoHoy = hoy >= segura.monto_vigente;
  const nombreObjetivo = objetivo === segura ? "Segura" : "Retadora";
  const avanceHoy = hoy / objetivo.monto_vigente;
  const avanceTotal = total / objetivo.monto_vigente;
  const aporte = {
    renovacion: plan.renovaciones * (r?.criterios.renovacion.monto ?? 0),
    nuevo: plan.nuevos * (r?.criterios.nuevo.monto ?? 0),
    recuperado: plan.recuperados * (r?.criterios.recuperado.monto ?? 0),
  };
  const simulado = Math.max(0, total - hoy);
  const escala = Math.max(objetivo.monto_vigente - hoy, simulado, 1);
  const cumpleSegura = total >= segura.monto_vigente;
  const cumpleRetadora = total >= retadora.monto_vigente;
  const sube = r && r.nivel !== r.nivel_actual;
  const regla = r?.desarrollo.regla;
  const mes = r?.desarrollo.mes;
  const cambiar = (k: keyof PlanSimulacion) => (v: number) => setPlan((p) => ({ ...p, [k]: v }));

  return (
    <div className="flex flex-col gap-3.5">
      <section className="flex flex-col gap-0.5">
        <h2 className="font-heading text-sm font-extrabold text-[#202333] md:text-lg">
          Tu yo del futuro{retoHoy ? " · Reto Retadora" : ""}
        </h2>
        <p className="text-[11px] text-slate-600 text-pretty md:text-xs">
          {retoHoy
            ? `Meta Segura cumplida. Proyecta tu cierre hacia ${soles(retadora.monto_vigente)}.`
            : "Jala cada barra para ver tu bono, puntos y nivel al cierre del mes."}
        </p>
      </section>

      <div className="flex flex-col gap-3.5 md:grid md:grid-cols-2 md:items-stretch md:gap-5">
        {/* Izquierda: indicadores + proyección al cierre */}
        <div className="flex flex-col gap-3.5">
          <section className="grid grid-cols-3 gap-2 md:gap-3" aria-label="Indicadores proyectados" aria-live="polite">
            <Indicador titulo="Bono est.">
              <span className={cn("mt-0.5 font-heading text-base font-extrabold tabular-nums md:text-xl", r && r.bono > 0 ? "text-emerald-700" : "text-[#202333]")}>
                {r ? soles(r.bono) : "…"}
              </span>
            </Indicador>
            <Indicador titulo="Puntos">
              <span className="mt-0.5 font-heading text-base font-extrabold text-emerald-700 tabular-nums md:text-xl">{r ? `+${miles(r.puntos)} pts` : "…"}</span>
            </Indicador>
            <Indicador titulo={sube ? "Ascenso" : "Nivel"}>
              <span className="mt-0.5 font-heading text-[11px] leading-tight font-extrabold text-[#9F1239] md:text-sm">
                {r ? (sube ? `${nivelBonito(r.nivel_actual)} → ${nivelBonito(r.nivel)}` : nivelBonito(r.nivel)) : "…"}
              </span>
            </Indicador>
          </section>

          <section
            className="relative flex flex-1 flex-col justify-between gap-3.5 overflow-hidden rounded-[24px] bg-[radial-gradient(circle_at_top_right,#E11D48_0%,#BE123C_55%,#881337_100%)] p-4 text-white shadow-lg ring-1 shadow-rose-900/20 ring-white/25 ring-inset md:rounded-[26px] md:p-6"
            aria-live="polite"
          >
            <div className="pointer-events-none absolute -top-10 -right-10 size-36 rounded-full bg-white/15 blur-2xl" aria-hidden="true" />
            <div className="relative flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold tracking-wider uppercase md:text-xs">Proyección al cierre</span>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[10px] font-bold",
                  cumpleRetadora ? "bg-[#FDE047] font-extrabold text-[#202333]" : "border border-white/25 bg-white/20 text-white",
                )}
              >
                {cumpleRetadora ? "Retadora alcanzada" : cumpleSegura ? "Segura cumplida" : "Segura · En camino"}
              </span>
            </div>
            <div className="relative flex items-end justify-between gap-3">
              <div className="min-w-0">
                <RollingDigits value={total} format={soles} variant="count" durationMs={500} className="block font-heading text-3xl leading-none font-extrabold tracking-tight tabular-nums md:text-4xl" />
                <span className="mt-1 block text-[11px] font-semibold text-white/90 tabular-nums md:text-xs">
                  de {soles(objetivo.monto_vigente)} (Meta {nombreObjetivo})
                </span>
              </div>
              <div className="shrink-0 text-right">
                <span className="block font-heading text-4xl leading-none font-extrabold text-[#FDE047] tabular-nums md:text-5xl">{pct(avanceTotal)}</span>
                <span className="text-[10px] font-semibold text-white/90">alcanzado</span>
              </div>
            </div>
            <div className="relative">
              <div
                className="flex h-3 w-full overflow-hidden rounded-full bg-white/25"
                role="img"
                aria-label={`Hoy ${pct(avanceHoy)}, proyectado ${pct(avanceTotal)} de la ${nombreObjetivo}`}
              >
                <div className="h-full bg-white transition-[width] duration-300" style={{ width: `${Math.min(100, avanceHoy * 100)}%` }} />
                <div
                  className="h-full bg-[#FBBF24] transition-[width] duration-300"
                  style={{ width: `${Math.max(0, Math.min(100, avanceTotal * 100) - Math.min(100, avanceHoy * 100))}%` }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold tabular-nums md:text-xs">
                <span>
                  Hoy {soles(hoy)} + {soles(simulado)} sim.
                </span>
                <span>{r ? `${pct(r.probabilidad)} prob.` : ""}</span>
              </div>
            </div>
            <div className="relative flex flex-col gap-2.5 rounded-2xl border border-white/15 bg-black/20 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9px] font-bold tracking-wider text-white/85 uppercase md:text-[10px]">Composición proyectada</span>
                <span className="text-[10px] font-bold text-[#FDE047] tabular-nums">
                  {cumpleRetadora ? "¡Retadora alcanzada!" : `Faltan ${soles((cumpleSegura ? retadora : segura).monto_vigente - total)}`}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <BarraAporte texto="Renovaciones simuladas" monto={aporte.renovacion} ancho={aporte.renovacion / escala} color="bg-[#FBBF24]" />
                <BarraAporte texto="Nuevos desembolsos" monto={aporte.nuevo} ancho={aporte.nuevo / escala} color="bg-emerald-300" />
                <BarraAporte texto="Clientes recuperados" monto={aporte.recuperado} ancho={aporte.recuperado / escala} color="bg-sky-300" />
              </div>
              <div className="grid grid-cols-2 gap-2 border-t border-white/15 pt-2">
                <Hito
                  nombre="Segura"
                  monto={segura.monto_vigente}
                  bono={segura.bono_soles}
                  activo
                  estado={cumpleSegura ? "Cumplida" : pct(total / segura.monto_vigente)}
                />
                <Hito
                  nombre="Retadora"
                  monto={retadora.monto_vigente}
                  bono={retadora.bono_soles}
                  activo={cumpleSegura}
                  estado={cumpleRetadora ? "Alcanzada" : cumpleSegura ? `Faltan ${soles(retadora.monto_vigente - total)}` : "Opcional"}
                />
              </div>
            </div>
          </section>
        </div>

        {/* Derecha: variables del simulador */}
        <section className={cn("flex flex-col gap-3 rounded-[24px] border border-white bg-white/95 p-4 backdrop-blur-md md:rounded-[26px] md:p-5", SOMBRA_TARJETA)} aria-label="Variables del simulador">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#F43F5E] to-[#BE123C] text-white" aria-hidden="true">
              <Icono nombre="tune" className="text-[16px]" />
            </span>
            <div>
              <h2 className="font-heading text-xs font-extrabold text-[#202333] md:text-sm">Simula tus acciones del mes</h2>
              <p className="text-[10px] text-slate-600 md:text-[11px]">Clientes suman monto, bono y puntos. Colaboración y cursos, solo puntos y nivel.</p>
            </div>
          </div>
          <div className="flex flex-1 flex-col justify-between gap-2">
            <Deslizador
              id="sl-renov"
              titulo="Renovaciones"
              detalle={r ? `+ ${soles(r.criterios.renovacion.monto)} · ${r.criterios.renovacion.puntos} pts c/u` : "…"}
              valor={plan.renovaciones}
              max={30}
              tono="rosa"
              onCambio={cambiar("renovaciones")}
            />
            <Deslizador
              id="sl-nuevos"
              titulo="Nuevos desembolsos"
              detalle={r ? `+ ${soles(r.criterios.nuevo.monto)} · ${r.criterios.nuevo.puntos} pts c/u` : "…"}
              valor={plan.nuevos}
              max={30}
              tono="rosa"
              onCambio={cambiar("nuevos")}
            />
            <Deslizador
              id="sl-recup"
              titulo="Clientes recuperados"
              detalle={r ? `+ ${soles(r.criterios.recuperado.monto)} · ${r.criterios.recuperado.puntos} pts c/u` : "…"}
              valor={plan.recuperados}
              max={30}
              tono="ambar"
              onCambio={cambiar("recuperados")}
            />
            <Deslizador
              id="sl-colab"
              titulo="Colegas que ayudaste"
              detalle={regla ? `+ ${regla.colaboracion.puntos_util} pts · llevas ${mes!.colaboraciones} de ${regla.colaboracion.tope_mes}` : "…"}
              valor={plan.colaboraciones}
              max={20}
              tono="cielo"
              onCambio={cambiar("colaboraciones")}
            />
            <Deslizador
              id="sl-minicursos"
              titulo="Minicursos"
              detalle={regla ? `+ ${regla.aprendizaje.puntos_minicurso} pts c/u` : "…"}
              valor={plan.minicursos}
              max={20}
              tono="menta"
              onCambio={cambiar("minicursos")}
            />
            <Deslizador
              id="sl-cursos"
              titulo="Cursos"
              detalle={regla ? `+ ${regla.aprendizaje.puntos_curso} pts · llevas ${mes!.cursos} de ${regla.aprendizaje.tope_mes}` : "…"}
              valor={plan.cursos}
              max={20}
              tono="menta"
              onCambio={cambiar("cursos")}
            />
          </div>
          {r?.desarrollo.topado && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 text-pretty">
              Llegas al tope del mes: solo cuentan {r.desarrollo.contadas.colaboraciones} colaboraciones y{" "}
              {r.desarrollo.contadas.cursos + r.desarrollo.contadas.minicursos} cursos.
            </p>
          )}
          <button
            type="button"
            disabled={!r || ia.analizando}
            onClick={() => ia.analizar(plan)}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#E11D48] to-[#BE123C] py-2.5 text-xs font-bold text-white shadow-sm shadow-rose-600/20 transition-opacity hover:opacity-95 focus-visible:ring-2 focus-visible:ring-[#BE123C] focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-60"
          >
            <Icono nombre="auto_awesome" className={cn("text-[16px]", ia.analizando && "animate-spin")} />
            {ia.analizando ? "Analizando con IA…" : "Analizar simulación con IA"}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={ir("/ruta#buzon-dudas")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-[11px] font-bold text-slate-700 transition-colors hover:border-rose-200 hover:text-[#9F1239]"
            >
              <Icono nombre="forum" className="text-[15px]" />
              Buzón de dudas
            </button>
            <button
              type="button"
              onClick={ir("/aprende")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-[11px] font-bold text-slate-700 transition-colors hover:border-rose-200 hover:text-[#9F1239]"
            >
              <Icono nombre="school" className="text-[15px]" />
              Ver cursos
            </button>
          </div>
        </section>
      </div>

      {/* Recomendación con IA */}
      <section
        className={cn(
          "flex items-start gap-3 rounded-[22px] border bg-white/95 p-3.5 backdrop-blur-md transition-colors md:p-4",
          ia.resultado || ia.analizando ? "border-rose-200" : "border-white",
          SOMBRA_TARJETA,
        )}
        aria-label="Recomendación de IA"
        aria-live="polite"
        aria-busy={ia.analizando}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-rose-100 bg-gradient-to-br from-[#FFF1F2] to-[#FEF3C7] shadow-xs" aria-hidden="true">
          <Destello className={cn("size-5 text-[#E11D48]", ia.analizando && "animate-pulse")} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[9px] font-bold tracking-wider text-[#9F1239] uppercase">
              {ia.resultado?.modelo === "REGLAS" ? "Recomendación" : "Recomendación IA"}
            </span>
            {r && (
              <span className={cn("text-[10px] font-bold", sube ? "text-emerald-700" : "text-slate-600")}>
                {sube ? `Subes a ${nivelBonito(r.nivel)}` : `${nivelBonito(r.nivel)} · ${miles(r.puntos_12m)} pts en 12 meses`}
              </span>
            )}
          </div>
          {ia.analizando ? (
            <div className="mt-2 flex flex-col gap-1.5" aria-label="La IA está analizando tu simulación">
              <span className="h-2.5 w-11/12 animate-pulse rounded-full bg-slate-200" />
              <span className="h-2.5 w-4/5 animate-pulse rounded-full bg-slate-200" />
              <span className="h-2.5 w-2/3 animate-pulse rounded-full bg-slate-200" />
              <span className="mt-0.5 text-[10px] text-slate-500">Analizando tu simulación, puede tardar unos segundos…</span>
            </div>
          ) : ia.resultado ? (
            <div className="mt-1 flex flex-col gap-1.5 text-[11px] leading-relaxed text-slate-700 md:text-xs">
              <p className="text-pretty">{ia.resultado.resumen}</p>
              <ul className="flex flex-col gap-1">
                {ia.resultado.pasos.map((p) => (
                  <li key={p} className="flex items-start gap-1.5 text-pretty">
                    <Icono nombre="check_circle" relleno className="mt-0.5 shrink-0 text-[14px] text-emerald-600" />
                    {p}
                  </li>
                ))}
              </ul>
              {ia.resultado.cuidado && (
                <p className="flex items-start gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900 text-pretty">
                  <Icono nombre="shield" className="mt-0.5 shrink-0 text-[14px]" />
                  {ia.resultado.cuidado}
                </p>
              )}
              {ia.resultado.aviso && <p className="text-[10px] text-slate-500 text-pretty">{ia.resultado.aviso}</p>}
              {ia.planAnalizado && JSON.stringify(ia.planAnalizado) !== JSON.stringify(plan) && (
                <p className="text-[10px] font-semibold text-[#9F1239]">Cambiaste la simulación: vuelve a analizarla para actualizar la recomendación.</p>
              )}
            </div>
          ) : ia.error ? (
            <p className="mt-1 text-[11px] text-[#9F1239] text-pretty md:text-xs">{ia.error} Intenta de nuevo.</p>
          ) : (
            <p className="mt-1 text-[11px] leading-relaxed text-slate-700 text-pretty md:text-xs">
              Ajusta las barras y presiona <strong className="font-semibold text-[#202333]">Analizar simulación con IA</strong> para recibir tu ruta del mes.
            </p>
          )}
          <p className="mt-1.5 flex items-center gap-1 text-[10px] text-slate-500">
            <Icono nombre="verified_user" className="text-[13px]" />
            Cifras calculadas con las reglas de la liquidación, sujetas a la calidad de tu cartera.
          </p>
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ Contexto */

const ESTADO_EVENTO: Record<string, string> = {
  ALERTA: "En alerta",
  PROPUESTO: "En evaluación",
  VALIDADO_JEFATURA: "Validado por jefatura",
  ACTIVO: "Activo por jefatura",
};

/** Valores por defecto de la regla CONTEXTO_META, por si la API aún no la entrega. */
const CONTEXTO_POR_DEFECTO: ParamContexto = {
  titulo: "Realidad nacional y contexto de agencia",
  subtitulo: "Las condiciones de tu zona y los criterios con los que se calculó tu meta.",
  texto_sin_evento: "No hay eventos climáticos ni contingencias activas. Tu meta se mantiene en condiciones estándar.",
  nota_criterios: "Además pesan tu **historial**, la **demanda de tu zona**, tu **experiencia** y la **estacionalidad** del boletín SBS.",
  mostrar: { evento: true, condiciones: true, criterios: true, nota: true },
  condiciones: { evento: true, cierre: true, mora: true },
  criterios: { max_factores: 10, realidad_nacional: true },
};

/** Texto con **negrita** (lo único que admite la nota que escribe Gerencia). */
function ConNegrita({ texto }: { texto: string }) {
  return <>{texto.split("**").map((parte, i) => (i % 2 ? <strong key={i}>{parte}</strong> : parte))}</>;
}

function ContextoTab({ datos }: { datos: MiMeta }) {
  const eventos = useEventos();
  const evento = eventos.data?.find((e) => ["PROPUESTO", "VALIDADO_JEFATURA", "ACTIVO", "ALERTA"].includes(e.estado));
  const ajuste = evento?.agencias.find((a) => a.agencia === datos.ciclo.agencia);
  const { segura } = metasDe(datos.ofertas);
  const configurado = evento && ["VALIDADO_JEFATURA", "ACTIVO"].includes(evento.estado);
  const mora = datos.avance?.mora ?? null;
  const moraOk = mora === null || mora <= segura.mora_max;
  const cfg = datos.contexto ?? CONTEXTO_POR_DEFECTO;
  const verEvento = cfg.mostrar.evento;
  const verCondiciones = cfg.mostrar.condiciones && (cfg.condiciones.evento || cfg.condiciones.cierre || cfg.condiciones.mora);
  const verCriterios = cfg.mostrar.criterios;
  const izquierda = verEvento || verCondiciones;

  return (
    <div className="flex flex-col gap-3.5">
      <section className="flex flex-col gap-0.5">
        <div className="inline-flex items-start gap-1">
          <h2 className="font-heading text-sm font-extrabold text-[#202333] md:text-lg">{cfg.titulo}</h2>
          <Destello className="-mt-0.5 size-4 shrink-0" />
        </div>
        {cfg.subtitulo && <p className="text-[11px] text-slate-600 md:text-xs">{cfg.subtitulo}</p>}
      </section>

      <div className={cn("flex flex-col gap-3.5 md:items-stretch md:gap-5", izquierda && verCriterios && "md:grid md:grid-cols-2")}>
        {izquierda && (
          <div className="flex flex-col gap-3.5 md:gap-5">
            {verEvento && (
              <section className={cn(TARJETA, "flex items-center justify-between gap-3")}>
                <div className="flex min-w-0 flex-col items-start gap-2">
                  <span className="text-[10px] font-bold tracking-wider text-slate-600 uppercase">
                    {evento ? (configurado ? "Configurado por jefatura" : `Detectado en ${datos.ciclo.agencia}`) : `Realidad nacional · ${datos.ciclo.agencia}`}
                  </span>
                  {evento ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#E11D48] to-[#BE123C] px-3 py-1 text-[11px] font-bold text-white shadow-xs">
                      <Icono nombre="thunderstorm" className="text-[15px]" />
                      {evento.nombre.replace(/\s*\(simulación\)/i, "")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-700">
                      Sin eventos extraordinarios
                    </span>
                  )}
                  <p className="text-[11px] leading-relaxed text-slate-700 text-pretty md:text-xs">
                    {evento && ajuste ? (
                      <>
                        {configurado ? "La meta de la agencia pasa" : "Si se activa, la meta de la agencia pasaría"} de <strong>{soles(ajuste.meta_antes)}</strong> a{" "}
                        <strong>{soles(ajuste.meta_despues)}</strong>, según lo que pasó en {evento.analogo ?? "eventos parecidos"}.
                      </>
                    ) : evento ? (
                      "Tu agencia no tiene un ajuste de meta por este evento."
                    ) : (
                      cfg.texto_sin_evento
                    )}
                  </p>
                </div>
                {evento ? (
                  <img src="/img/cosecha.png" alt="" className="size-16 shrink-0 rounded-[14px] border border-rose-100 object-contain mix-blend-multiply" />
                ) : (
                  <span className="flex size-14 shrink-0 items-center justify-center rounded-[14px] border border-emerald-200 bg-emerald-50 text-emerald-700" aria-hidden="true">
                    <Icono nombre="eco" className="text-[26px]" />
                  </span>
                )}
              </section>
            )}

            {verCondiciones && (
              <section className={cn(TARJETA, "flex flex-1 flex-col gap-3")}>
                <h3 className="font-heading text-sm font-extrabold text-[#202333]">Condiciones del periodo</h3>
                <ul className="flex flex-col gap-2.5">
                  {cfg.condiciones.evento && (
                    <Condicion
                      icono="thunderstorm"
                      fondo={evento ? "bg-rose-50 text-[#BE123C]" : "bg-slate-100 text-slate-600"}
                      texto="Evento climático"
                      estado={evento ? ESTADO_EVENTO[evento.estado] ?? evento.estado : "Sin eventos"}
                      tono={evento ? (configurado ? "verde" : "rosa") : "gris"}
                    />
                  )}
                  {cfg.condiciones.cierre && (
                    <Condicion
                      icono="calendar_today"
                      fondo="bg-slate-100 text-slate-700"
                      texto={`Cierre: ${fechaCorta(datos.ciclo.fecha_fin)}`}
                      estado={datos.ciclo.estado === "PUBLICADO" ? "En curso" : nivelBonito(datos.ciclo.estado)}
                      tono="rosa"
                    />
                  )}
                  {cfg.condiciones.mora && (
                    <Condicion
                      icono="shield"
                      fondo="bg-emerald-50 text-emerald-700"
                      texto={`Mora máxima: ${pct(segura.mora_max, 1)}`}
                      estado={`Hoy ${pct(mora, 1)}`}
                      tono={moraOk ? "verde" : "rosa"}
                    />
                  )}
                </ul>
              </section>
            )}
          </div>
        )}

        {verCriterios && (
          <section className={cn(TARJETA, "flex flex-col justify-between gap-3")}>
            <div>
              <h3 className="font-heading text-sm font-extrabold text-[#9F1239]">Criterios considerados para tu meta</h3>
              <p className="text-[11px] text-slate-600">Lo que más pesó al calcular tu meta Segura</p>
            </div>
            <ul className="flex flex-col divide-y divide-slate-200/70 text-xs">
              {segura.factores.slice(0, cfg.criterios.max_factores).map((f) => (
                <li key={f.orden} className="flex items-center justify-between gap-2 py-2.5">
                  <span className="text-slate-700">
                    {f.factor}
                    {f.valor_texto ? (
                      <>
                        {" "}
                        · <strong>{f.valor_texto}</strong>
                      </>
                    ) : null}
                  </span>
                  <span className={cn("shrink-0 font-bold whitespace-nowrap tabular-nums", f.efecto_soles >= 0 ? "text-emerald-700" : "text-[#BE123C]")}>
                    {f.efecto_soles >= 0 ? "+" : "−"}
                    {soles(Math.abs(f.efecto_soles))}
                  </span>
                </li>
              ))}
              {cfg.criterios.realidad_nacional && (
                <li className="flex items-center justify-between gap-2 py-2.5">
                  <span className="text-slate-700">
                    Realidad nacional · <strong>{datos.ciclo.agencia}</strong>
                  </span>
                  <span className={cn("shrink-0 font-bold whitespace-nowrap", evento?.estado === "ACTIVO" && ajuste ? "text-amber-800" : "text-slate-600")}>
                    {evento?.estado === "ACTIVO" && ajuste ? "Aplicado" : evento && ajuste ? "En evaluación" : "Sin ajuste"}
                  </span>
                </li>
              )}
            </ul>
            {cfg.mostrar.nota && cfg.nota_criterios && (
              <p className="rounded-2xl border border-slate-200/80 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-700 text-pretty">
                <ConNegrita texto={cfg.nota_criterios} />
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

const TONO_CONDICION = {
  verde: "border-emerald-300 bg-emerald-50 text-emerald-800",
  rosa: "border-rose-200 bg-rose-50 text-[#9F1239]",
  gris: "border-slate-300 bg-slate-100 text-slate-700",
} as const;

function Condicion({ icono, fondo, texto, estado, tono }: { icono: string; fondo: string; texto: string; estado: string; tono: keyof typeof TONO_CONDICION }) {
  return (
    <li className="flex items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2.5 font-medium text-slate-800">
        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-[9px]", fondo)} aria-hidden="true">
          <Icono nombre={icono} className="text-[16px]" />
        </span>
        {texto}
      </div>
      <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap", TONO_CONDICION[tono])}>{estado}</span>
    </li>
  );
}

/* ------------------------------------------------------------------ Página */

const TABS = ["mi-meta", "simulador", "contexto"] as const;
const SUBTITULO: Record<(typeof TABS)[number], string> = {
  "mi-meta": "Tu avance del mes",
  simulador: "Proyecta tu cierre",
  contexto: "Contexto de tu meta",
};

export function Metas() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get("tab") as (typeof TABS)[number]) ? (params.get("tab") as (typeof TABS)[number]) : "mi-meta";
  const meta = useMiMeta();
  const ir = useIr();
  const irA = useMemo(() => (t: string) => setParams(t === "mi-meta" ? {} : { tab: t }, { replace: true }), [setParams]);

  return (
    <Pantalla>
      <Encabezado />
      <Tabs value={tab} onValueChange={irA} variant="pill" className="relative z-10">
        <div className="flex flex-col gap-3 px-page pt-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
            <Link
              to="/"
              aria-label="Volver a Inicio"
              className="flex size-9 shrink-0 items-center justify-center rounded-2xl border border-slate-200/80 bg-white/95 text-slate-600 shadow-2xs transition hover:text-[#9F1239] md:size-10"
            >
              <Icono nombre="arrow_back" className="text-[18px]" />
            </Link>
            <div className="min-w-0">
              <h1 className="font-heading text-xl leading-tight font-extrabold tracking-tight text-[#202333] md:text-2xl">Metas</h1>
              <p className="text-[11px] font-medium text-slate-600 md:text-xs">
                {meta.data ? `${meta.data.ciclo.agencia} · ` : ""}
                {SUBTITULO[tab]}
              </p>
            </div>
          </div>
          <TabsList
            aria-label="Vistas de metas"
            className="grid h-auto w-full grid-cols-3 gap-1 rounded-2xl border border-slate-200/80 bg-white/95 p-1 shadow-2xs backdrop-blur-md md:inline-flex md:w-auto [&>[data-slot=tabs-indicator]]:inset-y-1 [&>[data-slot=tabs-indicator]]:rounded-xl [&>[data-slot=tabs-indicator]]:bg-gradient-to-r [&>[data-slot=tabs-indicator]]:from-[#E11D48] [&>[data-slot=tabs-indicator]]:to-[#BE123C] [&>[data-slot=tabs-indicator]]:shadow-xs"
          >
            {TABS.map((t) => (
              <TabsTrigger
                key={t}
                value={t}
                className="rounded-xl py-2 text-xs font-semibold text-slate-700 hover:text-[#9F1239] aria-selected:font-bold aria-selected:text-white md:px-4"
              >
                {t === "mi-meta" ? "Mi Meta" : t === "simulador" ? "Simulador" : "Contexto"}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <main className="px-page pt-3.5 md:pt-5">
          {meta.isPending ? (
            <Cargando />
          ) : meta.isError ? (
            <ErrorCarga error={meta.error} reintentar={() => meta.refetch()} />
          ) : meta.data.ofertas.length === 0 ? (
            <section className={cn(TARJETA, "flex flex-col gap-2")}>
              <h2 className="font-heading text-sm font-extrabold text-[#202333]">Tus metas aún no están publicadas</h2>
              <p className="text-xs text-slate-600">{meta.data.puedeComprometerse.motivo}</p>
              <button
                type="button"
                onClick={ir("/")}
                className="self-start rounded-2xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:text-[#9F1239]"
              >
                Volver a Inicio
              </button>
            </section>
          ) : (
            <>
              <TabsContent value="mi-meta">
                <MiMetaTab datos={meta.data} irA={irA} />
              </TabsContent>
              <TabsContent value="simulador">
                <SimuladorTab datos={meta.data} />
              </TabsContent>
              <TabsContent value="contexto">
                <ContextoTab datos={meta.data} />
              </TabsContent>
            </>
          )}
        </main>
      </Tabs>
    </Pantalla>
  );
}
