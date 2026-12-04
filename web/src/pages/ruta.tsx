import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BarraSuave, Encabezado, Icono, Pantalla, Tarjeta, TituloPagina } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { RutaClientesSeccion } from "@/components/integra/ruta-clientes";
import { BuzonDudasSeccion } from "@/components/integra/buzon-dudas";
import { useMiMeta, useMisiones } from "@/lib/consultas";
import { fechaCorta, pct, soles } from "@/lib/formato";
import { useIr } from "@/lib/usar";
import { cn } from "@/lib/utils";
import type { Mision } from "@/lib/tipos";

type EstadoHito = "COMPLETADO" | "EN_CURSO" | "EN_VALIDACION" | "BLOQUEADO";

interface Hito {
  id: string;
  titulo: string;
  icono: string;
  estado: EstadoHito;
  avance: number;
  detalle: string;
  accion?: { texto: string; a: string };
}

const ETIQUETA: Record<EstadoHito, string> = {
  COMPLETADO: "Completado",
  EN_CURSO: "En curso",
  EN_VALIDACION: "En validación",
  BLOQUEADO: "Bloqueado",
};

/** Avance de una misión: cuánto del camino entre la línea base y el objetivo se recorrió. */
function avanceMision(m: Mision) {
  if (m.estado === "CUMPLIDA") return 1;
  if (m.resultado === null) return 0;
  const recorrido = m.linea_base - m.resultado;
  const total = m.linea_base - m.objetivo;
  return total === 0 ? 0 : Math.max(0, Math.min(1, recorrido / total));
}

/**
 * Carretera del mapa (viewBox 358×340), de abajo-izquierda a la cima. En cada unión, el punto de control de salida
 * está alineado con el de llegada para que no haya quiebres, y los arcos son amplios para que las curvas se vean suaves.
 */
const CAMINO = "M40 322 C 200 322, 330 280, 290 210 C 262 162, 160 178, 172 122 C 182 80, 232 60, 280 50";
/** Fracción del camino donde queda cada chip de meta (medida sobre CAMINO con getPointAtLength). */
const TRAMO = { segura: 0.18, retadora: 0.54, ambiciosa: 1 };

/** Cuánto del camino pintar según lo colocado: lineal entre los hitos Segura → Retadora → Ambiciosa. */
function recorridoCamino(colocado: number, montos: { segura?: number; retadora?: number; ambiciosa?: number }) {
  const paradas = [
    { monto: 0, f: 0 },
    ...(["segura", "retadora", "ambiciosa"] as const).filter((k) => montos[k]).map((k) => ({ monto: montos[k]!, f: TRAMO[k] })),
  ];
  for (let i = 1; i < paradas.length; i++) {
    const a = paradas[i - 1], b = paradas[i];
    if (colocado < b.monto) return a.f + ((b.f - a.f) * (colocado - a.monto)) / (b.monto - a.monto);
  }
  return paradas.length > 1 ? paradas[paradas.length - 1].f : 0;
}

function Chip({ h, className, activo, onClick }: { h: Hito; className: string; activo: boolean; onClick: () => void }) {
  const hecho = h.estado === "COMPLETADO";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={activo}
      className={cn(
        "absolute z-10 flex items-center gap-2 bg-surface-lowest py-1.5 pr-4 pl-1.5 shadow-[0_8px_20px_-4px_rgb(139_0_41/0.1)] transition-transform hover:scale-[1.02]",
        activo ? "rounded-[20px] border-2 border-primary" : "rounded-full",
        className,
      )}
    >
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", hecho ? "bg-success text-white" : h.estado === "BLOQUEADO" ? "bg-surface-high text-on-surface-variant" : "bg-primary text-white")}>
        <Icono nombre={h.estado === "BLOQUEADO" ? "lock" : h.icono} className="text-[20px]" />
      </span>
      <span className="flex flex-col text-left leading-tight">
        <span className={cn("text-label", activo ? "text-primary" : "text-on-surface")}>{h.titulo}</span>
        {hecho ? (
          <span className="inline-flex items-center gap-1 text-label-sm text-on-success-container">
            <Icono nombre="check_circle" relleno className="text-[12px] text-success" />
            Completado
          </span>
        ) : (
          <span className="self-start rounded-full bg-primary-container px-2 py-0.5 text-label-sm text-primary">{ETIQUETA[h.estado]}</span>
        )}
      </span>
    </button>
  );
}

export function Ruta() {
  const meta = useMiMeta();
  const misiones = useMisiones();
  const ir = useIr();
  const [elegido, setElegido] = useState<string | null>(null);
  const [trazo, setTrazo] = useState<SVGPathElement | null>(null);

  if (meta.isPending || misiones.isPending)
    return (
      <Pantalla>
        <Encabezado />
        <main className="relative z-10 px-page pt-2">
          <Cargando />
        </main>
      </Pantalla>
    );
  if (meta.isError || misiones.isError)
    return (
      <Pantalla>
        <Encabezado />
        <main className="relative z-10 px-page pt-2">
          <ErrorCarga error={meta.error ?? misiones.error} reintentar={() => (meta.refetch(), misiones.refetch())} />
        </main>
      </Pantalla>
    );

  const of = Object.fromEntries(meta.data.ofertas.map((o) => [o.nivel_meta, o]));
  const colocado = meta.data.avance?.colocado ?? 0;
  const seg = of.SEGURA, ret = of.RETADORA, amb = of.AMBICIOSA;
  const mision = misiones.data.find((m) => ["CONFIRMADA", "EN_CURSO", "EN_VALIDACION"].includes(m.estado)) ?? misiones.data[0];

  const hitos: Hito[] = [];
  if (seg)
    hitos.push({
      id: "segura",
      titulo: "Meta Segura",
      icono: "sync",
      estado: colocado >= seg.monto_vigente ? "COMPLETADO" : "EN_CURSO",
      avance: colocado / seg.monto_vigente,
      detalle: colocado >= seg.monto_vigente ? `Superaste los ${soles(seg.monto_vigente)} de tu meta Segura.` : `Te faltan ${soles(seg.monto_vigente - colocado)} para asegurar tus puntos del mes.`,
      accion: { texto: "Simular cómo llegar", a: "/metas?tab=simulador" },
    });
  if (mision)
    hitos.push({
      id: "mision",
      titulo: mision.nombre.split(" ")[0] === "Calidad" ? "Calidad" : mision.nombre,
      icono: "fact_check",
      estado: mision.estado === "CUMPLIDA" ? "COMPLETADO" : mision.estado === "EN_VALIDACION" ? "EN_VALIDACION" : "EN_CURSO",
      avance: avanceMision(mision),
      detalle:
        mision.estado === "EN_VALIDACION"
          ? `${mision.nombre}: pasaste de ${pct(mision.linea_base)} a ${pct(mision.resultado)} (objetivo ${pct(mision.objetivo)}). Tu jefatura está validando. Vale ${mision.puntos_base} puntos.`
          : `${mision.nombre}: objetivo ${pct(mision.objetivo)} hasta el ${fechaCorta(mision.fecha_fin)}. Vale ${mision.puntos_base} puntos.`,
    });
  if (ret)
    hitos.push({
      id: "retadora",
      titulo: "Retadora",
      icono: "groups",
      estado: colocado >= ret.monto_vigente ? "COMPLETADO" : "EN_CURSO",
      avance: colocado / ret.monto_vigente,
      detalle:
        colocado >= ret.monto_vigente
          ? `¡Superaste la Retadora! Tu bono de ${soles(ret.bono_soles)} queda asegurado si la mora se mantiene bajo ${pct(ret.mora_max, 1)}.`
          : `Llevas ${soles(colocado)} de ${soles(ret.monto_vigente)}. Al llegar ganas ${soles(ret.bono_soles)} y ${ret.puntos} puntos.`,
      accion: { texto: "Simular cómo llegar", a: "/metas?tab=simulador" },
    });
  const cima: Hito | null = amb
    ? {
        id: "ambiciosa",
        titulo: "Ambiciosa",
        icono: "emoji_events",
        estado: colocado >= amb.monto_vigente ? "COMPLETADO" : meta.data.compromiso?.estado === "CONFIRMADO" ? "EN_CURSO" : "BLOQUEADO",
        avance: colocado / amb.monto_vigente,
        detalle:
          meta.data.compromiso?.estado === "CONFIRMADO"
            ? `Tu compromiso está confirmado. Desde ${soles(amb.monto_vigente * 0.85)} (85%) empiezas a cobrar el extra.`
            : "La cima se desbloquea si te comprometes con la Ambiciosa antes del día 10.",
        accion: { texto: "Ver mis metas", a: "/metas" },
      }
    : null;

  const todos = cima ? [...hitos, cima] : hitos;
  const activo = todos.find((h) => h.id === elegido) ?? todos.find((h) => h.estado !== "COMPLETADO") ?? todos[0];
  const general = ret ? Math.min(1, colocado / ret.monto_vigente) : 0;
  const recorrido = recorridoCamino(colocado, { segura: seg?.monto_vigente, retadora: ret?.monto_vigente, ambiciosa: amb?.monto_vigente });
  // el avatar se para donde termina el tramo pintado
  const punto = trazo ? trazo.getPointAtLength(recorrido * trazo.getTotalLength()) : null;
  // posiciones en el mapa, de abajo hacia arriba
  const pos = ["bottom-6 left-3", "top-24 left-4", "top-44 right-2"];

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-3 px-page pt-2 md:grid md:grid-cols-[340px_minmax(0,1fr)] lg:grid-cols-[380px_minmax(0,1fr)] md:items-start md:gap-x-6 md:gap-y-4">
        <div className="md:col-span-2">
        <TituloPagina titulo="Mi Ruta" />
        </div>

        <Tarjeta className="flex-row items-center justify-between gap-2 py-3 md:col-start-2 md:row-start-2 lg:px-6 lg:py-5">
          <div className="flex items-center gap-2">
            <Icono nombre="track_changes" className="text-[26px] text-brand-red" />
            <div className="flex flex-col">
              <span className="whitespace-nowrap text-label-sm text-on-surface-variant">Meta Retadora</span>
              <span className="whitespace-nowrap text-headline text-primary tabular-nums">{ret ? soles(ret.monto_vigente) : "—"}</span>
            </div>
          </div>
          <span aria-hidden="true" className="h-10 w-px bg-outline-variant" />
          <div className="flex items-center gap-2">
            <div className="flex w-24 flex-col gap-1">
              <span className="whitespace-nowrap text-label-sm text-on-surface-variant">Avance general</span>
              <span className="text-headline leading-none text-primary tabular-nums">{pct(general)}</span>
              <BarraSuave valor={general} etiqueta="Avance general" />
            </div>
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold-container">
              <Icono nombre="emoji_events" relleno className="text-[24px] text-gold" />
            </div>
          </div>
        </Tarjeta>

        <section className="relative h-[340px] w-full md:col-start-1 md:row-span-2 md:row-start-2 md:mx-auto md:max-w-[380px]" aria-label="Mapa de hitos">
          <svg viewBox="0 0 358 340" aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
            <path d="M12 150L75 68L115 112L145 150H12Z" className="text-brand-rose-soft" fill="currentColor" opacity="0.5" />
            <path d="M75 68L115 150H42L75 68Z" className="text-brand-red" fill="currentColor" opacity="0.45" />
            <line x1="75" y1="68" x2="75" y2="42" stroke="currentColor" strokeWidth="2.5" className="text-primary" />
            <path d="M75 42L95 49L75 56V42Z" className="text-brand-red" fill="currentColor" />
            {/* carretera: un solo trazo continuo; encima, el tramo recorrido en rojo */}
            <path d={CAMINO} stroke="currentColor" strokeWidth="20" fill="none" strokeLinecap="round" className="text-outline-variant" />
            <path
              ref={setTrazo}
              d={CAMINO}
              pathLength={1}
              strokeDasharray="1 1"
              strokeDashoffset={1 - recorrido}
              stroke="currentColor"
              strokeWidth="20"
              fill="none"
              strokeLinecap="round"
              className={cn("text-brand-red motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-out", recorrido === 0 && "opacity-0")}
            />
            <path d={CAMINO} stroke="#fff" strokeWidth="2" fill="none" strokeDasharray="7 7" />
            {punto && (
              <g transform={`translate(${punto.x} ${punto.y})`}>
                <ellipse cx="0" cy="0" rx="24" ry="6" className="fill-gold-container stroke-gold" strokeWidth="2" />
                <image href="/img/avatar-ruta.png" x="-28" y="-62" width="56" height="64" preserveAspectRatio="xMidYMin slice" style={{ mixBlendMode: "multiply" }} />
              </g>
            )}
          </svg>

          {cima && (
            <button type="button" onClick={() => setElegido(cima.id)} aria-pressed={activo?.id === cima.id} className="absolute top-2 right-4 flex flex-col items-end gap-1">
              <span className="mr-8 flex size-12 items-center justify-center rounded-full border-2 border-brand-rose-soft bg-primary-container shadow-sm">
                <Icono nombre="emoji_events" relleno className="text-[26px] text-gold" />
              </span>
              <span className="flex items-center gap-2 rounded-full bg-surface-lowest px-3 py-1.5 shadow-sm">
                <Icono nombre={cima.estado === "BLOQUEADO" ? "lock" : cima.estado === "COMPLETADO" ? "check_circle" : "flag"} className="text-[16px] text-on-surface-variant" />
                <span className="text-label text-on-surface">Ambiciosa</span>
              </span>
            </button>
          )}

          {hitos.map((h, i) => (
            <Chip key={h.id} h={h} className={pos[i] ?? ""} activo={activo?.id === h.id} onClick={() => setElegido(h.id)} />
          ))}
        </section>

        {activo && (
          <Tarjeta className="gap-3 shadow-[0_8px_28px_-4px_rgb(139_0_41/0.12)] md:col-start-2 md:row-start-3 md:p-6">
            <div aria-hidden="true" className="mx-auto h-1 w-10 rounded-full bg-outline-variant md:hidden" />
            <div className="flex items-center gap-3">
              <img src={activo.id === "ambiciosa" ? "/img/meta-ambiciosa.png" : "/img/medalla.png"} alt="" className="size-20 shrink-0 rounded-[12px] object-contain mix-blend-multiply" />
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-title text-primary">{activo.titulo}</h2>
                  <Badge variant={activo.estado === "COMPLETADO" ? "success" : "default"} fill="solid" size="sm" className="rounded-full">
                    {ETIQUETA[activo.estado]}
                  </Badge>
                </div>
                <p className="text-body-sm text-on-surface-variant text-pretty">{activo.detalle}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="shrink-0 text-body-sm text-on-surface-variant">Progreso del hito</span>
              <div className="flex-1">
                <BarraSuave valor={activo.avance} etiqueta={`Progreso de ${activo.titulo}`} tono={activo.estado === "COMPLETADO" ? "success" : "default"} />
              </div>
              <span className="shrink-0 text-label-lg text-primary tabular-nums">{pct(Math.min(1, activo.avance))}</span>
            </div>
            <Button roundness="full" size="lg" className="w-full" onClick={ir(activo.accion?.a ?? "/premios")}>
              {activo.accion?.texto ?? "Ver mis premios"}
              <Icono nombre="chevron_right" className="text-[18px]" />
            </Button>
          </Tarjeta>
        )}

        <RutaClientesSeccion className="md:col-span-2 md:row-start-4" />
        <BuzonDudasSeccion className="pb-6 md:col-span-2 md:row-start-5" />
      </main>
    </Pantalla>
  );
}
