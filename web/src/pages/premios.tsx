import { useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/toast";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RollingDigits } from "@/components/text/rolling-digits";
import { BarraSuave, BotonVolver, Destello, Encabezado, Icono, Pantalla } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useCanjes, useCursos, usePuntos, useRecompensas } from "@/lib/consultas";
import { fechaCorta, fechaDeMarca, miles, nivelBonito } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { Canje, Curso, Recompensa } from "@/lib/tipos";

const CATEGORIAS: { id: Recompensa["categoria"] | "TODOS"; texto: string; icono: string }[] = [
  { id: "TODOS", texto: "Todos", icono: "grid_view" },
  { id: "FORMACION", texto: "Formación", icono: "school" },
  { id: "TIEMPO_LIBRE", texto: "Tiempo libre", icono: "beach_access" },
  { id: "EXPERIENCIA", texto: "Experiencias", icono: "favorite" },
  { id: "MENTORIA", texto: "Mentoría", icono: "diversity_3" },
  { id: "RECONOCIMIENTO", texto: "Reconocimiento", icono: "military_tech" },
];

const ARTE: Record<Recompensa["categoria"], { icono: string; fondo: string; color: string }> = {
  FORMACION: { icono: "school", fondo: "bg-tile-lavender", color: "text-primary" },
  TIEMPO_LIBRE: { icono: "beach_access", fondo: "bg-tile-mint", color: "text-success" },
  EXPERIENCIA: { icono: "restaurant", fondo: "bg-tile-amber", color: "text-gold" },
  MENTORIA: { icono: "diversity_3", fondo: "bg-tile-rose", color: "text-brand-red" },
  RECONOCIMIENTO: { icono: "military_tech", fondo: "bg-gold-container", color: "text-gold" },
};

const ESTADO_CANJE: Record<Canje["estado"], { texto: string; detalle: string; variante: "warning" | "default" | "success" | "secondary" }> = {
  SOLICITADO: { texto: "Solicitado", detalle: "Recursos Humanos coordinará la entrega", variante: "warning" },
  APROBADO: { texto: "Aprobado", detalle: "Listo para entregarse", variante: "default" },
  ENTREGADO: { texto: "Entregado", detalle: "Ya lo recibiste", variante: "success" },
  ANULADO: { texto: "Anulado", detalle: "Se devolvieron tus puntos", variante: "secondary" },
};

/** Cursos y minicursos: completarlos da puntos de aprendizaje (regla DESARROLLO, con tope por mes). */
function Aprende() {
  const q = useCursos();
  const qc = useQueryClient();
  const completar = useMutation({
    mutationFn: (c: Curso) => api<{ puntos: number; motivo: string | null }>(`/cursos/${c.curso_id}/completar`, { method: "POST" }),
    onSuccess: (r, c) => {
      if (r.puntos > 0) toast.success(`+${r.puntos} puntos`, { description: `Completaste ${c.nombre}.` });
      else toast.info("Curso registrado", { description: r.motivo ?? undefined });
      qc.invalidateQueries({ queryKey: claves.cursos });
      qc.invalidateQueries({ queryKey: claves.puntos });
    },
    onError: (e) => toast.error("No se pudo registrar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });
  if (q.isPending) return <Cargando bloques={2} />;
  if (q.isError) return <ErrorCarga error={q.error} reintentar={() => q.refetch()} />;
  const { regla, mes, cursos } = q.data;
  return (
    <section aria-labelledby="titulo-aprende" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="titulo-aprende" className="text-title-lg text-primary">Aprende y gana puntos</h2>
        <p className="text-body-sm text-on-surface-variant text-pretty">
          Minicurso +{regla.puntos_minicurso} pts, curso +{regla.puntos_curso} pts, hasta {regla.tope_mes} al mes. Este mes llevas {mes.cursos} (+{miles(mes.puntos_aprendizaje)} pts). Suman a tu nivel, no a tu meta.
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-3">
        {cursos.map((c) => (
          <li key={c.curso_id} className={cn("flex gap-3 rounded-[20px] border border-outline-variant/60 bg-surface-lowest p-3.5", c.completado_en && "opacity-80")}>
            <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-[14px]", c.tipo === "CURSO" ? "bg-tile-lavender text-primary" : "bg-tile-mint text-success")}>
              <Icono nombre={c.tipo === "CURSO" ? "school" : "play_lesson"} className="text-[22px]" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-label-lg text-on-surface">{c.nombre}</span>
              </div>
              <span className="text-label-sm text-on-surface-variant">
                {c.tipo === "CURSO" ? "Curso" : "Minicurso"} · {c.tema} · {c.minutos} min
              </span>
              {c.descripcion && <p className="text-body-sm text-on-surface-variant text-pretty">{c.descripcion}</p>}
              {c.completado_en ? (
                <Badge variant="success" size="sm" className="self-start rounded-full">
                  <Icono nombre="check" className="text-[12px]" />
                  Completado {fechaDeMarca(c.completado_en)}{c.puntos_ganados ? ` · +${c.puntos_ganados} pts` : " · sin puntos (tope)"}
                </Badge>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  roundness="full"
                  className="self-start"
                  loading={completar.isPending && completar.variables?.curso_id === c.curso_id}
                  onClick={() => completar.mutate(c)}
                >
                  Marcar como completado · +{c.puntos} pts
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-on-surface-variant text-pretty">
        En la demo marcas el curso tú; en producción el avance llegaría de la plataforma de cursos de la Caja.
      </p>
    </section>
  );
}

/** Historial de premios canjeados con su estado de entrega. */
function MisCanjes() {
  const canjes = useCanjes();
  if (canjes.isPending) return <Cargando bloques={1} />;
  if (canjes.isError) return <ErrorCarga error={canjes.error} reintentar={() => canjes.refetch()} />;
  if (!canjes.data.length) return <Vacio titulo="Aún no canjeas premios" texto="Cuando canjees una recompensa del catálogo, aquí verás si ya te la entregaron." />;
  return (
    <ul aria-label="Premios canjeados" className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-3">
      {canjes.data.map((c) => {
        const arte = ARTE[c.categoria];
        const est = ESTADO_CANJE[c.estado];
        return (
          <li key={c.canje_id} className="flex items-center gap-3 rounded-[24px] bg-surface-lowest p-3 shadow-card">
            <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-[16px]", arte.fondo)}>
              <Icono nombre={arte.icono} relleno className={cn("text-[24px]", arte.color)} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-label-lg leading-snug text-on-surface">{c.recompensa}</span>
              <span className="text-body-sm text-on-surface-variant">
                {fechaCorta(c.creado_en)} · <span className="tabular-nums">−{miles(c.puntos)} pts</span>
              </span>
              <span className="text-label-sm text-on-surface-variant">{est.detalle}</span>
            </div>
            <Badge size="sm" variant={est.variante} className={cn("shrink-0 rounded-full", c.estado === "ANULADO" && "line-through")}>
              {est.texto}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

const ORDEN = [
  { id: "costo", texto: "Menos puntos" },
  { id: "costo-desc", texto: "Más puntos" },
  { id: "nombre", texto: "Nombre" },
] as const;

export function Premios() {
  const qc = useQueryClient();
  const puntos = usePuntos();
  const catalogo = useRecompensas();
  const [cat, setCat] = useState<(typeof CATEGORIAS)[number]["id"]>("TODOS");
  const [orden, setOrden] = useState<(typeof ORDEN)[number]["id"]>("costo");
  const [aCanjear, setACanjear] = useState<Recompensa | null>(null);
  const [params, setParams] = useSearchParams();
  const vista = ["canjes", "aprende"].includes(params.get("vista") ?? "") ? params.get("vista")! : "catalogo";
  const setVista = (v: string) => setParams(v === "catalogo" ? {} : { vista: v }, { replace: true });
  const canjes = useCanjes();
  const porEntregar = canjes.data?.filter((c) => c.estado === "SOLICITADO" || c.estado === "APROBADO").length ?? 0;

  const canjear = useMutation({
    mutationFn: (r: Recompensa) => api<{ saldo_restante: number; recompensa: string }>("/canjes", { body: { recompensa_id: r.recompensa_id } }),
    onSuccess: (r) => {
      toast.success(`Canjeaste ${r.recompensa}`, { description: `Te quedan ${miles(r.saldo_restante)} puntos. Recursos Humanos coordinará la entrega.` });
      qc.invalidateQueries({ queryKey: claves.puntos });
      qc.invalidateQueries({ queryKey: claves.recompensas });
      qc.invalidateQueries({ queryKey: claves.canjes });
    },
    onError: (e) => toast.error("No se pudo canjear", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  const lista = (catalogo.data ?? [])
    .filter((r) => cat === "TODOS" || r.categoria === cat)
    .sort((a, b) => (orden === "nombre" ? a.nombre.localeCompare(b.nombre) : orden === "costo" ? a.costo_puntos - b.costo_puntos : b.costo_puntos - a.costo_puntos));
  const p = puntos.data;
  const avanceNivel = p?.siguiente_nivel ? p.puntos_12m / (p.puntos_12m + p.siguiente_nivel.faltan) : 1;

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-4 px-page pt-2">
        <section aria-label="Encabezado de premios" className="relative flex items-center justify-between gap-2">
          <div className="flex max-w-[260px] items-start gap-2 md:max-w-none">
            <BotonVolver />
            <div className="flex flex-col gap-1">
              <h1 className="text-headline-lg text-primary">Premios</h1>
              <p className="text-body-sm text-on-surface-variant text-pretty">Canjea tus puntos por formación, tiempo libre y experiencias.</p>
            </div>
          </div>
          <div className="relative flex size-24 shrink-0 items-center justify-center">
            <Destello className="absolute top-1 -left-2 size-5" />
            <img src="/img/regalo.png" alt="" className="size-20 rounded-[20px] object-contain mix-blend-multiply" />
          </div>
        </section>

        {puntos.isPending ? (
          <Cargando bloques={1} />
        ) : puntos.isError ? (
          <ErrorCarga error={puntos.error} reintentar={() => puntos.refetch()} />
        ) : (
          <section aria-label="Resumen de puntos y nivel" className="grid grid-cols-2 items-stretch gap-2 md:gap-4 lg:max-w-3xl">
            <div className="flex flex-col justify-between gap-2 rounded-[24px] bg-gradient-to-br from-brand-red to-primary p-3 text-white md:p-5 shadow-[0_10px_24px_-6px_rgb(139_0_41/0.3)]">
              <div className="inline-flex items-center gap-1.5">
                <Icono nombre="database" className="text-[18px]" />
                <span className="text-body-sm opacity-95">Tu saldo de puntos</span>
              </div>
              <div className="flex items-baseline gap-1">
                <RollingDigits value={p!.disponible} format={miles} className="text-headline-lg tabular-nums" />
                <span className="text-title">pts</span>
              </div>
              {p!.pendiente > 0 && <span className="text-label-sm opacity-90">+{miles(p!.pendiente)} por madurar</span>}
            </div>
            <div className="flex flex-col justify-between gap-1 rounded-[24px] bg-surface-lowest p-3 shadow-card md:p-5">
              <div className="flex items-center justify-between gap-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Icono nombre="crown" relleno className="shrink-0 text-[22px] text-gold" />
                  <div className="flex min-w-0 flex-col leading-tight">
                    <span className="text-label-sm text-on-surface-variant">Nivel actual</span>
                    <span className="text-title text-primary">{nivelBonito(p!.nivel)}</span>
                  </div>
                </div>
                <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gold-container">
                  <Icono nombre="stars" relleno className="text-[18px] text-gold" />
                </div>
              </div>
              <BarraSuave valor={avanceNivel} etiqueta="Avance al siguiente nivel" tono="success" />
              <span className="text-label-sm text-on-surface-variant tabular-nums">
                {p!.siguiente_nivel ? `${miles(p!.siguiente_nivel.faltan)} pts para ${nivelBonito(p!.siguiente_nivel.nivel)}` : "Nivel máximo alcanzado"}
              </span>
            </div>
          </section>
        )}

        <Tabs value={vista} onValueChange={setVista} variant="segment" className="md:max-w-sm">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="catalogo">Catálogo</TabsTrigger>
            <TabsTrigger value="canjes">
              Mis canjes
              {porEntregar > 0 && (
                <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-label-sm text-white tabular-nums" aria-label={`${porEntregar} por entregar`}>
                  {porEntregar}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="aprende">Aprende</TabsTrigger>
          </TabsList>
        </Tabs>

        {vista === "canjes" ? (
          <MisCanjes />
        ) : vista === "aprende" ? (
          <Aprende />
        ) : (
        <>
        <section aria-label="Categorías de premios" className="-mx-page flex items-center gap-2 overflow-x-auto px-page pb-1 md:mx-0 md:flex-wrap md:px-0">
          {CATEGORIAS.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={cat === c.id}
              onClick={() => setCat(c.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-label transition-colors",
                cat === c.id ? "bg-primary text-white" : "border border-outline-variant bg-surface-lowest text-on-surface hover:bg-primary-container",
              )}
            >
              <Icono nombre={c.icono} className={cn("text-[16px]", cat !== c.id && "text-primary")} />
              {c.texto}
            </button>
          ))}
        </section>

        <div className="flex items-center justify-between">
          <h2 className="text-title-lg text-primary">Catálogo de recompensas</h2>
          <label className="inline-flex items-center gap-1 text-label text-on-surface-variant">
            <span className="sr-only">Ordenar por</span>
            <select
              id="orden"
              value={orden}
              onChange={(e) => setOrden(e.target.value as typeof orden)}
              className="cursor-pointer rounded-full border border-outline-variant bg-surface-lowest px-3 py-1 text-label text-on-surface-variant"
            >
              {ORDEN.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.texto}
                </option>
              ))}
            </select>
          </label>
        </div>

        {catalogo.isPending ? (
          <Cargando bloques={2} />
        ) : catalogo.isError ? (
          <ErrorCarga error={catalogo.error} reintentar={() => catalogo.refetch()} />
        ) : lista.length === 0 ? (
          <Vacio titulo="Sin recompensas en esta categoría" texto="Prueba con otra categoría." />
        ) : (
          <section aria-label="Recompensas disponibles" className="grid grid-cols-2 items-stretch gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-4">
            {lista.map((r) => {
              const arte = ARTE[r.categoria];
              const sinStock = r.stock !== null && r.stock <= 0;
              return (
                <article key={r.recompensa_id} className="flex h-full flex-col justify-between gap-2 rounded-[24px] bg-surface-lowest p-2 shadow-card">
                  <div className="flex flex-col gap-2">
                    <div className={cn("relative flex h-24 items-center justify-center overflow-hidden rounded-[16px]", arte.fondo)}>
                      <Icono nombre={arte.icono} relleno className={cn("text-[44px]", arte.color)} />
                      {r.nivel_minimo && (
                        <span className="absolute top-1.5 right-1.5 rounded-full bg-surface-lowest/90 px-2 py-0.5 text-label-sm text-primary">{nivelBonito(r.nivel_minimo)}+</span>
                      )}
                    </div>
                    <h3 className="px-1 text-label-lg leading-snug text-on-surface">{r.nombre}</h3>
                    <span className="ml-1 inline-flex items-center gap-1 self-start rounded-full bg-primary-container px-2.5 py-0.5 text-label text-primary tabular-nums">
                      <Icono nombre="database" className="text-[14px]" />
                      {miles(r.costo_puntos)} pts
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1 px-1 pt-1">
                    {r.canjeable ? (
                      <span className="inline-flex items-center gap-1 text-label-sm text-on-success-container">
                        <Icono nombre="check_circle" relleno className="text-[14px] text-success" />
                        {r.stock !== null ? `Disp. (${r.stock})` : "Disponible"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-label-sm text-on-gold-container">
                        <Icono nombre={sinStock ? "block" : "schedule"} className="text-[14px]" />
                        {r.motivo === "Puntos insuficientes" ? "Te faltan pts" : r.motivo === "Requiere un nivel mayor" ? "Sube de nivel" : (r.motivo ?? "No disponible")}
                      </span>
                    )}
                    <Button size="xs" roundness="full" disabled={!r.canjeable} onClick={() => setACanjear(r)} className="px-3">
                      Canjear
                    </Button>
                  </div>
                </article>
              );
            })}
          </section>
        )}
        </>
        )}
      </main>

      <AlertDialog open={aCanjear !== null} onOpenChange={(o) => !o && setACanjear(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Canjear {aCanjear?.nombre}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se descontarán {miles(aCanjear?.costo_puntos ?? 0)} puntos de tu saldo. Recursos Humanos coordinará la entrega.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Cancelar</AlertDialogCancel>
            <AlertDialogAction className="rounded-full" onClick={() => aCanjear && canjear.mutate(aCanjear)}>
              Canjear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Pantalla>
  );
}
