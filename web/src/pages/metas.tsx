import { useMemo, useState } from "react";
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

function Contador({ titulo, detalle, valor, onCambio, max = 30 }: { titulo: string; detalle: string; valor: number; onCambio: (v: number) => void; max?: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col">
        <span className="text-title text-primary">{titulo}</span>
        <span className="text-body-sm text-on-surface-variant tabular-nums">{detalle}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="secondary" size="icon" roundness="full" aria-label={`Reducir ${titulo.toLowerCase()}`} disabled={valor <= 0} onClick={() => onCambio(valor - 1)}>
          <Icono nombre="remove" className="text-[18px]" />
        </Button>
        <span className="w-6 text-center text-title text-primary tabular-nums" aria-live="polite">
          {valor}
        </span>
        <Button size="icon" roundness="full" aria-label={`Aumentar ${titulo.toLowerCase()}`} disabled={valor >= max} onClick={() => onCambio(valor + 1)}>
          <Icono nombre="add" className="text-[18px]" />
        </Button>
      </div>
    </div>
  );
}

function SimuladorTab({ datos }: { datos: MiMeta }) {
  const [plan, setPlan] = useState({ renovaciones: 4, nuevos: 2, recuperados: 1, colaboraciones: 1, minicursos: 1, cursos: 0 });
  const ir = useIr();
  const pedido = useDebounce(plan, 300);
  const sim = useQuery({
    queryKey: ["simulacion", pedido],
    queryFn: () => api<Simulacion>("/mi-meta/simular", { body: pedido }),
    placeholderData: keepPreviousData,
  });
  const reto = datos.ofertas.find((o) => o.nivel_meta === "AMBICIOSA")!;
  const r = sim.data;
  const base = (datos.avance?.colocado ?? 0) / reto.monto_vigente;
  const total = r ? r.colocacion / reto.monto_vigente : base;

  return (
    <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-start md:gap-x-5 md:gap-y-4 lg:gap-x-6">
      <section className="flex flex-col gap-0.5 md:col-span-2">
        <h1 className="text-headline text-primary">Tu yo del futuro</h1>
        <p className="text-body-sm text-on-surface-variant text-pretty">Tu bono, puntos y nivel si gestionas estas oportunidades, ayudas a tus colegas y sigues aprendiendo.</p>
      </section>
      <section className="flex flex-col gap-2 rounded-[24px] bg-gradient-to-br from-brand-red to-primary p-4 text-white shadow-hero" aria-live="polite">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label-sm tracking-wide uppercase opacity-90">Proyección al cierre</span>
          <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-label-sm">{r ? (r.tramo === "NINGUNO" ? "Sin tramo" : `Tramo ${r.tramo}`) : "…"}</span>
        </div>
        <div className="flex flex-wrap items-baseline gap-2">
          <RollingDigits value={r?.colocacion ?? datos.avance?.colocado ?? 0} format={soles} variant="count" durationMs={500} className="text-display tabular-nums" />
          <span className="text-body-sm tabular-nums opacity-90">
            de {soles(reto.monto_vigente)} ({pct(total)}) de la Retadora
          </span>
        </div>
        <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-white/25" role="img" aria-label={`Hoy ${pct(base)}, proyectado ${pct(total)} de la Retadora`}>
          <div className="h-full bg-surface-lowest transition-[width] duration-300" style={{ width: `${Math.min(100, base * 100)}%` }} />
          <div className="h-full bg-gold transition-[width] duration-300" style={{ width: `${Math.max(0, Math.min(100, total * 100) - Math.min(100, base * 100))}%` }} />
        </div>
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-body-sm tabular-nums">
            Hoy {soles(datos.avance?.colocado ?? 0)} + {soles((r?.colocacion ?? 0) - (r?.colocado_hoy ?? 0))}
          </span>
          <span className="text-label tabular-nums">{r ? `${pct(r.probabilidad)} prob.` : ""}</span>
        </div>
      </section>
      <Tarjeta className="gap-4 md:col-start-2 md:row-start-2">
        <Contador
          titulo="Renovaciones"
          detalle={r ? `+ ${soles(r.criterios.renovacion.monto)} y ${r.criterios.renovacion.puntos} pts c/u` : "…"}
          valor={plan.renovaciones}
          onCambio={(v) => setPlan((p) => ({ ...p, renovaciones: v }))}
        />
        <span className="h-px w-full bg-outline-variant" aria-hidden="true" />
        <Contador
          titulo="Nuevos desembolsos"
          detalle={r ? `+ ${soles(r.criterios.nuevo.monto)} y ${r.criterios.nuevo.puntos} pts c/u` : "…"}
          valor={plan.nuevos}
          onCambio={(v) => setPlan((p) => ({ ...p, nuevos: v }))}
        />
        <span className="h-px w-full bg-outline-variant" aria-hidden="true" />
        <Contador titulo="Clientes recuperados" detalle={r ? `+ ${soles(r.criterios.recuperado.monto)} y ${r.criterios.recuperado.puntos} pts c/u` : "…"} valor={plan.recuperados} onCambio={(v) => setPlan((p) => ({ ...p, recuperados: v }))} />
      </Tarjeta>
      <TarjetaDesarrollo plan={plan} setPlan={setPlan} r={r} ir={ir} />
      {r && (
        <section className="grid grid-cols-3 gap-2 md:col-start-1" aria-label="Resultado de la simulación">
          <div className="flex flex-col gap-0.5 rounded-[20px] bg-surface-lowest p-3 shadow-card">
            <span className="text-label-sm text-on-surface-variant">Bono</span>
            <span className="text-title-lg text-primary tabular-nums">{soles(r.bono)}</span>
          </div>
          <div className="flex flex-col gap-0.5 rounded-[20px] bg-surface-lowest p-3 shadow-card">
            <span className="text-label-sm text-on-surface-variant">Puntos</span>
            <span className="text-title-lg text-primary tabular-nums">+{miles(r.puntos)}</span>
            {r.puntos !== r.puntos_detalle.meta && (
              <span className="text-label-sm text-on-surface-variant tabular-nums">{miles(r.puntos_detalle.meta)} de tu meta</span>
            )}
          </div>
          <div className="flex flex-col gap-0.5 rounded-[20px] bg-surface-lowest p-3 shadow-card">
            <span className="text-label-sm text-on-surface-variant">Nivel</span>
            <span className={cn("text-title-lg tabular-nums", r.nivel !== r.nivel_actual ? "text-brand-red" : "text-primary")}>{nivelBonito(r.nivel)}</span>
          </div>
        </section>
      )}
      {r && r.puntos !== r.puntos_detalle.meta && (
        <section className="flex flex-wrap gap-2 md:col-start-1" aria-label="De dónde salen tus puntos">
          <FuentePuntos icono="flag" texto="Meta" valor={r.puntos_detalle.meta} />
          <FuentePuntos icono="handshake" texto="Clientes" valor={r.puntos_detalle.gestion} />
          <FuentePuntos icono="diversity_3" texto="Colaboración" valor={r.puntos_detalle.colaboracion} />
          <FuentePuntos icono="school" texto="Aprendizaje" valor={r.puntos_detalle.aprendizaje} />
        </section>
      )}
      <article className="flex items-start gap-3 rounded-[24px] border border-outline-variant/60 bg-surface-low px-4 py-3 md:col-start-1">
        <Icono nombre="verified_user" className="mt-0.5 shrink-0 text-[22px] text-primary" />
        <p className="text-body-sm text-on-surface text-pretty">
          {r ? `${r.explicacion} ` : ""}Se calcula con las mismas reglas de la liquidación y sujeto a la calidad de tu cartera.
          {r && r.nivel !== r.nivel_actual ? ` Pasarías de ${nivelBonito(r.nivel_actual)} a ${nivelBonito(r.nivel)} (${miles(r.puntos_12m)} pts en 12 meses).` : ""}
        </p>
      </article>
    </div>
  );
}

type PlanSimulacion = { renovaciones: number; nuevos: number; recuperados: number; colaboraciones: number; minicursos: number; cursos: number };

function FuentePuntos({ icono, texto, valor }: { icono: string; texto: string; valor: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-lowest px-3 py-1.5 text-label text-on-surface shadow-card">
      <Icono nombre={icono} className="text-[16px] text-brand-red" />
      {texto}
      <span className="text-primary tabular-nums">+{miles(valor)}</span>
    </span>
  );
}

/**
 * Colaboración (colegas a los que ayudaste en el buzón de dudas de Mi Ruta) y aprendizaje (cursos y minicursos):
 * suman puntos y nivel, pero no monto ni bono. Usan la regla DESARROLLO con sus topes del mes.
 */
function TarjetaDesarrollo({ plan, setPlan, r, ir }: {
  plan: PlanSimulacion;
  setPlan: (f: (p: PlanSimulacion) => PlanSimulacion) => void;
  r: Simulacion | undefined;
  ir: ReturnType<typeof useIr>;
}) {
  const d = r?.desarrollo;
  const regla = d?.regla;
  const mes = d?.mes;
  return (
    <Tarjeta className="gap-4 md:col-start-2 md:row-span-3 md:row-start-3">
      <div className="flex flex-col gap-0.5">
        <span className="flex items-center gap-2 text-title text-primary">
          <Icono nombre="diversity_3" className="text-[20px] text-brand-red" />
          Colaboración y aprendizaje
        </span>
        <span className="text-body-sm text-on-surface-variant text-pretty">Suman puntos y nivel, no monto ni bono.</span>
      </div>
      <Contador
        titulo="Colegas que ayudaste"
        detalle={regla ? `+ ${regla.colaboracion.puntos_util} pts si les sirvió · llevas ${mes!.colaboraciones} de ${regla.colaboracion.tope_mes}` : "…"}
        valor={plan.colaboraciones}
        max={20}
        onCambio={(v) => setPlan((p) => ({ ...p, colaboraciones: v }))}
      />
      <span className="h-px w-full bg-outline-variant" aria-hidden="true" />
      <Contador
        titulo="Minicursos"
        detalle={regla ? `+ ${regla.aprendizaje.puntos_minicurso} pts c/u` : "…"}
        valor={plan.minicursos}
        max={20}
        onCambio={(v) => setPlan((p) => ({ ...p, minicursos: v }))}
      />
      <span className="h-px w-full bg-outline-variant" aria-hidden="true" />
      <Contador
        titulo="Cursos"
        detalle={regla ? `+ ${regla.aprendizaje.puntos_curso} pts c/u · llevas ${mes!.cursos} de ${regla.aprendizaje.tope_mes} con minicursos` : "…"}
        valor={plan.cursos}
        max={20}
        onCambio={(v) => setPlan((p) => ({ ...p, cursos: v }))}
      />
      {d?.topado && (
        <p className="rounded-[12px] bg-tile-amber px-3 py-2 text-body-sm text-on-gold-container text-pretty">
          Llegas al tope del mes: solo cuentan {d.contadas.colaboraciones} colaboraciones y {d.contadas.cursos + d.contadas.minicursos} cursos.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" roundness="full" onClick={ir("/ruta#buzon-dudas")}>
          <Icono nombre="forum" className="text-[16px]" />
          Buzón de dudas
        </Button>
        <Button variant="secondary" roundness="full" onClick={ir("/premios?vista=aprende")}>
          <Icono nombre="school" className="text-[16px]" />
          Ver cursos
        </Button>
      </div>
    </Tarjeta>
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
