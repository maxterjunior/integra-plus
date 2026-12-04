import { useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { toast } from "@/components/ui/toast";
import { RollingDigits } from "@/components/text/rolling-digits";
import { BarraHero, BotonVolver, Destello, Encabezado, Icono, Pantalla, Tarjeta } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useEventos, useMiMeta } from "@/lib/consultas";
import { esMetaVisible, fechaCorta, mesDe, mesMayus, miles, NOMBRE_META, nivelBonito, pct, soles, type NivelVisible } from "@/lib/formato";
import { useDebounce, useIr } from "@/lib/usar";
import { cn } from "@/lib/utils";
import type { MiMeta, Oferta, Simulacion } from "@/lib/tipos";

const TONO: Record<NivelVisible, { nombre: string; prob: string; descripcion: string }> = {
  RETADORA: { nombre: "text-brand-red", prob: "text-primary", descripcion: "Tu meta del mes: al cumplirla cobras el bono si cuidas la mora." },
  AMBICIOSA: { nombre: "text-primary", prob: "text-brand-red", descripcion: "Mayor exigencia comercial y bono superior. Te comprometes por decisión propia." },
};

/** Las dos metas del analista, de la Segura a la Retadora. */
const metasDe = (ofertas: Oferta[]) =>
  ofertas.filter((o): o is Oferta & { nivel_meta: NivelVisible } => esMetaVisible(o.nivel_meta)).sort((a, b) => a.monto_vigente - b.monto_vigente);

/* ------------------------------------------------------------------ Mi Meta */

function TarjetaOferta({ o, elegida, comprometida, onElegir }: { o: Oferta & { nivel_meta: NivelVisible }; elegida: boolean; comprometida: boolean; onElegir: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={elegida}
      onClick={onElegir}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-[24px] p-3 text-left transition-colors",
        elegida ? "border-2 border-primary bg-primary-container/60 shadow-card-strong" : "border border-outline-variant bg-surface-lowest shadow-card",
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("text-title", TONO[o.nivel_meta].nombre)}>{NOMBRE_META[o.nivel_meta]}</span>
          {comprometida && (
            <Badge variant="default" fill="solid" size="sm" className="rounded-full">
              Comprometida
            </Badge>
          )}
          {elegida && !comprometida && (
            <Badge variant="default" fill="solid" size="sm" className="rounded-full">
              Seleccionada
            </Badge>
          )}
        </div>
        <span className="text-headline text-primary tabular-nums">{soles(o.monto_vigente)}</span>
        <span className="text-body-sm text-on-surface-variant">
          {o.bono_soles > 0 ? `Bono potencial hasta ${soles(o.bono_soles)}` : `${o.puntos} puntos, sin bono`}
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-end">
        <span className={cn("text-headline tabular-nums", TONO[o.nivel_meta].prob)}>{pct(o.probabilidad)}</span>
        <span className="text-label-sm text-on-surface-variant">Prob. estimada</span>
      </div>
    </button>
  );
}

function MiMetaTab({ datos, irA }: { datos: MiMeta; irA: (tab: string) => void }) {
  const qc = useQueryClient();
  const comprometida = datos.compromiso && ["PENDIENTE", "CONFIRMADO"].includes(datos.compromiso.estado);
  const [nivel, setNivel] = useState<NivelVisible>(comprometida ? "AMBICIOSA" : "RETADORA");
  const metas = metasDe(datos.ofertas);
  const [vista, setVista] = useState<"elegir" | "seguir">(datos.compromiso?.estado === "CONFIRMADO" ? "seguir" : "elegir");
  const [porQue, setPorQue] = useState(false);
  const o = metas.find((x) => x.nivel_meta === nivel)!;
  const colocado = datos.avance?.colocado ?? 0;
  const mes = mesDe(datos.ciclo.periodo_id);

  const comprometer = useMutation({
    mutationFn: () => api<{ mensaje: string }>("/mi-meta/compromiso", { method: "POST" }),
    onSuccess: (r) => {
      toast.success("Compromiso enviado", { description: r.mensaje });
      qc.invalidateQueries({ queryKey: claves.miMeta });
    },
    onError: (e) => toast.error("No se pudo registrar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  if (vista === "seguir") {
    const avance = colocado / o.monto_vigente;
    const mora = datos.avance?.mora ?? null;
    const moraOk = mora === null || mora <= o.mora_max;
    return (
      <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-x-5 md:gap-y-4 lg:gap-x-6">
        <section className="flex items-baseline justify-between gap-2 md:col-span-2">
          <h1 className="text-headline text-primary">{nivel === "AMBICIOSA" ? "Tu compromiso activo" : "Tu meta en curso"}</h1>
          <button type="button" onClick={() => setVista("elegir")} className="text-label text-brand-red hover:underline">
            Ver opciones
          </button>
        </section>
        <section className="flex flex-col gap-3 rounded-[24px] bg-gradient-to-br from-brand-red to-primary p-4 text-white shadow-hero">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label-sm tracking-wide uppercase opacity-95">
              META {NOMBRE_META[nivel].toUpperCase()} · {mesMayus(datos.ciclo.periodo_id)}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-lowest px-2.5 py-1 text-label-sm text-on-success-container shadow-sm">
              <span className="size-2 rounded-full bg-success" />
              En curso
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-2">
            <RollingDigits value={colocado} format={soles} variant="count" className="text-display tabular-nums" />
            <span className="text-body tabular-nums opacity-90">de {soles(o.monto_vigente)}</span>
          </div>
          <BarraHero valor={avance} etiqueta={`Avance de la meta ${NOMBRE_META[nivel]}`} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-label tabular-nums">{pct(avance)} alcanzado</span>
            <span className="text-body-sm tabular-nums">Faltan {soles(Math.max(0, o.monto_vigente - colocado))}</span>
          </div>
        </section>
        <Tarjeta>
          <div className="flex items-center justify-between gap-2">
            <span className="text-title text-primary">Condiciones de calidad</span>
            <span className="rounded-full bg-gold-container px-2.5 py-1 text-label-sm text-on-gold-container tabular-nums">
              Bono hasta {soles(o.bono_soles)}
            </span>
          </div>
          <ul className="flex flex-col gap-2">
            <li className="flex items-center gap-2 text-body-sm">
              <Icono nombre={moraOk ? "check_circle" : "error"} relleno className={cn("text-[18px]", moraOk ? "text-success" : "text-brand-red")} />
              Mora {pct(mora, 1)} {moraOk ? "dentro" : "fuera"} del máximo de {pct(o.mora_max, 1)}
            </li>
            <li className="flex items-center gap-2 text-body-sm">
              <Icono
                nombre={datos.avance?.alertas_pendientes ? "pending" : "check_circle"}
                relleno
                className={cn("text-[18px]", datos.avance?.alertas_pendientes ? "text-gold" : "text-success")}
              />
              {datos.avance?.alertas_pendientes ? `${datos.avance.alertas_pendientes} alerta(s) de calidad por revisar` : "Sin alertas de calidad pendientes"}
            </li>
          </ul>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" roundness="full" size="lg" onClick={() => irA("simulador")}>
              <Icono nombre="tune" className="text-[16px]" />
              Simular
            </Button>
            <Button roundness="full" size="lg" onClick={() => irA("contexto")}>
              Contexto
              <Icono nombre="arrow_forward" className="text-[18px]" />
            </Button>
          </div>
        </Tarjeta>
      </div>
    );
  }

  const esRetadora = nivel === "AMBICIOSA";
  const estadoCompromiso = datos.compromiso?.estado;

  return (
    <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-x-5 md:gap-y-4 lg:gap-x-6">
      <section className="flex flex-col gap-0.5 md:col-span-2">
        <h1 className="text-headline text-primary">Tus metas de {mes}</h1>
        <p className="text-body-sm text-on-surface-variant text-pretty">
          La Segura es tu meta del mes. La Retadora la eliges tú, hasta el día 10.
        </p>
      </section>
      <section role="radiogroup" aria-label="Alternativas de meta" className="flex flex-col gap-2 md:row-span-2">
        {metas.map((x) => (
          <TarjetaOferta key={x.oferta_id} o={x} elegida={x.nivel_meta === nivel} comprometida={x.nivel_meta === "AMBICIOSA" && !!comprometida} onElegir={() => setNivel(x.nivel_meta)} />
        ))}
      </section>
      <Tarjeta className="md:col-start-2">
        <span className="text-label-sm tracking-wide text-on-surface-variant uppercase">Meta seleccionada</span>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-title text-primary tabular-nums">
            {NOMBRE_META[nivel]} · {soles(o.monto_vigente)}
          </span>
          <span className="text-label text-primary tabular-nums">{pct(o.probabilidad)} prob.</span>
        </div>
        <p className="text-body-sm text-on-surface-variant text-pretty">
          {TONO[nivel].descripcion} Mora máxima {pct(o.mora_max, 1)}.
        </p>
        {esRetadora && estadoCompromiso && (
          <p className="rounded-[12px] bg-tile-amber px-3 py-2 text-body-sm text-on-gold-container">
            Compromiso {estadoCompromiso.toLowerCase()} el {fechaCorta(datos.compromiso!.solicitado_en)}.
          </p>
        )}
        {esRetadora && !estadoCompromiso && !datos.puedeComprometerse.valor && (
          <p className="rounded-[12px] bg-tile-amber px-3 py-2 text-body-sm text-on-gold-container">{datos.puedeComprometerse.motivo}</p>
        )}
        <div className="mt-1 grid grid-cols-2 gap-2">
          <Button variant="secondary" roundness="full" size="lg" onClick={() => irA("simulador")}>
            <Icono nombre="tune" className="text-[16px]" />
            Simular meta
          </Button>
          {esRetadora && !estadoCompromiso ? (
            <Button
              roundness="full"
              size="lg"
              disabled={!datos.puedeComprometerse.valor}
              loading={comprometer.isPending}
              loadingLabel="Enviando…"
              onClick={() => comprometer.mutate()}
            >
              Comprometerme
              <Icono nombre="check" className="text-[18px]" />
            </Button>
          ) : (
            <Button roundness="full" size="lg" onClick={() => setVista("seguir")}>
              Ver avance
              <Icono nombre="arrow_forward" className="text-[18px]" />
            </Button>
          )}
        </div>
      </Tarjeta>
      <button
        type="button"
        onClick={() => setPorQue(true)}
        className="flex w-full items-center justify-between gap-3 rounded-[24px] border border-outline-variant/60 bg-tile-rose px-4 py-3 text-left md:col-start-2 transition-colors hover:bg-primary-container/50"
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-label text-primary">¿Por qué me recomiendan esta meta?</span>
          <span className="text-label-sm text-on-surface-variant">Historial, cartera, zona, experiencia y estacionalidad.</span>
        </div>
        <Icono nombre="chevron_right" className="shrink-0 text-primary" />
      </button>

      <Drawer open={porQue} onOpenChange={setPorQue}>
        <DrawerContent className="mx-auto max-w-[430px] md:max-w-xl">
          <DrawerHeader>
            <DrawerTitle className="text-title-lg text-primary">Cálculo de tu meta</DrawerTitle>
            <DrawerDescription>
              Parte de analistas comparables (zona, segmento y antigüedad) y de tu historial. Lo que más pesó:
            </DrawerDescription>
          </DrawerHeader>
          <ul className="flex flex-col gap-2 px-4">
            {o.factores.map((f) => (
              <li key={f.orden} className="flex items-center justify-between gap-3 rounded-[16px] bg-surface-container px-4 py-3">
                <span className="flex flex-col">
                  <span className="text-label-lg text-on-surface">{f.factor}</span>
                  {f.valor_texto && <span className="text-body-sm text-on-surface-variant">{f.valor_texto}</span>}
                </span>
                <span className={cn("text-label-lg tabular-nums", f.efecto_soles >= 0 ? "text-success" : "text-brand-red")}>
                  {f.efecto_soles >= 0 ? "+" : "−"}
                  {soles(Math.abs(f.efecto_soles))}
                </span>
              </li>
            ))}
          </ul>
          <div className="p-4">
            <Button
              roundness="full"
              size="lg"
              className="w-full"
              onClick={() => {
                setPorQue(false);
                irA("contexto");
              }}
            >
              Ver Contexto Inteligente
              <Icono nombre="arrow_forward" className="text-[18px]" />
            </Button>
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

/* ------------------------------------------------------------------ Simulador */

type PlanSimulacion = { renovaciones: number; nuevos: number; recuperados: number; colaboraciones: number; minicursos: number; cursos: number };

const SOMBRA_TARJETA = "shadow-[0_8px_24px_-6px_rgba(15,23,42,0.07),0_0_0_1px_rgba(203,213,225,0.75)]";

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
  const segura = datos.ofertas.find((o) => o.nivel_meta === "RETADORA")!;
  const retadora = datos.ofertas.find((o) => o.nivel_meta === "AMBICIOSA")!;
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
        <h1 className="font-heading text-sm font-extrabold text-[#202333] md:text-lg">
          Tu yo del futuro{retoHoy ? " · Reto Retadora" : ""}
        </h1>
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

function ContextoTab({ datos }: { datos: MiMeta }) {
  const eventos = useEventos();
  const evento = eventos.data?.find((e) => ["PROPUESTO", "VALIDADO_JEFATURA", "ACTIVO", "ALERTA"].includes(e.estado));
  const ajuste = evento?.agencias.find((a) => a.agencia === datos.ciclo.agencia);
  const segura = datos.ofertas.find((o) => o.nivel_meta === "RETADORA")!;
  const estadoEvento: Record<string, string> = {
    ALERTA: "En alerta",
    PROPUESTO: "En evaluación",
    VALIDADO_JEFATURA: "Validado por jefatura",
    ACTIVO: "Activo",
  };

  return (
    <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-x-5 md:gap-y-4 lg:gap-x-6">
      <section className="flex flex-col gap-0.5 md:col-span-2">
        <div className="inline-flex items-start gap-1">
          <h1 className="text-headline text-primary">Contexto Inteligente</h1>
          <Destello className="-mt-1 size-4 shrink-0" />
        </div>
        <p className="text-body-sm text-on-surface-variant text-pretty">Lo que la IA consideró para tu meta.</p>
      </section>
      <section className="relative flex items-center justify-between gap-2 overflow-hidden rounded-[24px] bg-tile-rose p-4 shadow-card md:col-start-1">
        <div className="flex max-w-[230px] flex-col items-start gap-2 md:max-w-none">
          <span className="text-label-sm tracking-wider text-primary uppercase">Detectado en {datos.ciclo.agencia}</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-red px-3 py-2 text-label text-white shadow-sm">
            <Icono nombre={evento ? "thunderstorm" : "eco"} className="text-[18px]" />
            {evento ? evento.nombre.replace(/\s*\(simulación\)/i, "") : "Temporada regular"}
          </span>
          <p className="text-body-sm text-on-surface-variant text-pretty">
            {evento && ajuste
              ? `Si Gerencia lo activa, la meta de la agencia pasa de ${soles(ajuste.meta_antes)} a ${soles(ajuste.meta_despues)}, según lo que pasó en ${evento.analogo ?? "eventos parecidos"}.`
              : "No hay eventos que justifiquen ajustar tu meta este mes."}
          </p>
        </div>
        <img src="/img/cosecha.png" alt="" className="size-20 shrink-0 rounded-[12px] object-contain mix-blend-multiply" />
      </section>
      <Tarjeta className="gap-2 md:col-start-1">
        <span className="text-title text-primary">Condiciones del periodo</span>
        <Condicion icono="thunderstorm" texto="Evento climático" estado={evento ? estadoEvento[evento.estado] ?? evento.estado : "Sin incidencias"} activo={!!evento} />
        <span className="h-px w-full bg-outline-variant" aria-hidden="true" />
        <Condicion icono="calendar_today" texto={`Cierre del ciclo: ${fechaCorta(datos.ciclo.fecha_fin)}`} estado={datos.ciclo.estado === "PUBLICADO" ? "En curso" : datos.ciclo.estado} />
        <span className="h-px w-full bg-outline-variant" aria-hidden="true" />
        <Condicion icono="shield" texto={`Mora máxima de tu Segura: ${pct(segura.mora_max, 1)}`} estado={`Hoy ${pct(datos.avance?.mora, 1)}`} activo={(datos.avance?.mora ?? 0) <= segura.mora_max} />
      </Tarjeta>
      <article className="flex flex-col gap-2 rounded-[24px] border border-outline-variant/60 bg-surface-low p-4 md:col-start-2 md:row-span-2 md:row-start-2">
        <span className="text-label text-primary">Variables consideradas por la IA</span>
        <ul className="flex flex-col gap-1.5">
          {segura.factores.map((f) => (
            <li key={f.orden} className="flex items-center justify-between gap-3 text-body-sm">
              <span className="text-on-surface">
                {f.factor}
                {f.valor_texto ? <span className="text-on-surface-variant"> · {f.valor_texto}</span> : null}
              </span>
              <span className={cn("shrink-0 tabular-nums", f.efecto_soles >= 0 ? "text-success" : "text-brand-red")}>
                {f.efecto_soles >= 0 ? "+" : "−"}
                {soles(Math.abs(f.efecto_soles))}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-body-sm text-on-surface-variant text-pretty">
          Además pesan tu <strong className="font-semibold text-on-surface">historial</strong>, la demanda de tu{" "}
          <strong className="font-semibold text-on-surface">zona</strong>, tu <strong className="font-semibold text-on-surface">experiencia</strong> y la{" "}
          <strong className="font-semibold text-on-surface">estacionalidad</strong> del boletín SBS.
        </p>
      </article>
    </div>
  );
}

function Condicion({ icono, texto, estado, activo = false }: { icono: string; texto: string; estado: string; activo?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <div className="flex items-center gap-2">
        <Icono nombre={icono} className={cn("text-[20px]", activo ? "text-brand-red" : "text-on-surface-variant")} />
        <span className="text-body text-on-surface">{texto}</span>
      </div>
      <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-label-sm", activo ? "bg-success-container text-on-success-container" : "bg-surface-container text-on-surface-variant")}>
        {estado}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ Página */

const TABS = ["mi-meta", "simulador", "contexto"] as const;

export function Metas() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get("tab") as (typeof TABS)[number]) ? (params.get("tab") as string) : "mi-meta";
  const meta = useMiMeta();
  const ir = useIr();
  const irA = useMemo(() => (t: string) => setParams(t === "mi-meta" ? {} : { tab: t }, { replace: true }), [setParams]);

  return (
    <Pantalla>
      <Encabezado />
      <div className="relative z-10 flex items-center justify-between px-page pt-1 pb-2 md:justify-start md:gap-3 md:pt-2">
        <BotonVolver />
        <span className="text-headline text-primary">Metas</span>
        <span className="size-9 shrink-0 md:hidden" aria-hidden="true" />
      </div>
      <Tabs value={tab} onValueChange={irA} variant="underline" className="relative z-10">
        <div className="px-page">
          <TabsList className="grid w-full grid-cols-3 border-outline-variant md:max-w-md">
            <TabsTrigger value="mi-meta" className="text-label">Mi Meta</TabsTrigger>
            <TabsTrigger value="simulador" className="text-label">Simulador</TabsTrigger>
            <TabsTrigger value="contexto" className="text-label">Contexto</TabsTrigger>
          </TabsList>
        </div>
        <main className="px-page pt-4">
          {meta.isPending ? (
            <Cargando />
          ) : meta.isError ? (
            <ErrorCarga error={meta.error} reintentar={() => meta.refetch()} />
          ) : meta.data.ofertas.length === 0 ? (
            <Tarjeta>
              <h2 className="text-title text-primary">Tus metas aún no están publicadas</h2>
              <p className="text-body-sm text-on-surface-variant">{meta.data.puedeComprometerse.motivo}</p>
              <Button variant="secondary" roundness="full" onClick={ir("/")}>
                Volver a Inicio
              </Button>
            </Tarjeta>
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
