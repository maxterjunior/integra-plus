import { cn } from "@/lib/utils";

export type Cuadrante = "conservar" | "retener" | "desarrollar" | "evaluar";

/** Un analista en la matriz: desempeño 0..100 (eje Y) y riesgo de fuga 0..1 (eje X). */
export interface PuntoMatriz {
  id: string;
  nombre: string;
  desempeno: number;
  riesgo: number;
  /** del lado del riesgo (nivel medio o alto): decide el cuadrante, no la posición */
  enRiesgo: boolean;
  /** texto extra para el lector de pantalla y el tooltip */
  detalle?: string;
}

/** Corte del eje Y: percentil 50 del índice de desempeño. */
export const CORTE_DESEMPENO = 50;

export function cuadranteDe(desempeno: number, enRiesgo: boolean): Cuadrante {
  if (desempeno >= CORTE_DESEMPENO) return enRiesgo ? "retener" : "conservar";
  return enRiesgo ? "evaluar" : "desarrollar";
}

export const CUADRANTES: Record<Cuadrante, { n: number; titulo: string; corto: string; ficha: string; accion: string; fondo: string; texto: string; punto: string; borde: string }> = {
  conservar: {
    n: 1,
    titulo: "Conservar y potenciar",
    corto: "Conservar",
    ficha: "Alto desempeño · estable",
    accion: "Reconocer su logro, darle mentorías o proponer su ascenso.",
    fondo: "bg-success-container/45",
    texto: "text-on-success-container",
    punto: "bg-success",
    borde: "border-success",
  },
  retener: {
    n: 2,
    titulo: "Retener con prioridad",
    corto: "Retener",
    ficha: "Alto desempeño · riesgo de salida",
    accion: "Conversación 1:1, plan de carrera y fondo de retención.",
    fondo: "bg-primary-container/60",
    texto: "text-brand-red",
    punto: "bg-brand-red",
    borde: "border-brand-red",
  },
  desarrollar: {
    n: 3,
    titulo: "Acompañar y desarrollar",
    corto: "Desarrollar",
    ficha: "En desarrollo · estable",
    accion: "Coaching semanal, acompañamiento en campo y cursos.",
    fondo: "bg-gold-container/50",
    texto: "text-on-gold-container",
    punto: "bg-gold",
    borde: "border-gold",
  },
  evaluar: {
    n: 4,
    titulo: "Evaluar · plan de mejora",
    corto: "Evaluar",
    ficha: "Bajo desempeño · alerta",
    accion: "Plan de mejora de 30 días con seguimiento quincenal.",
    fondo: "bg-surface-high/70",
    texto: "text-on-surface",
    punto: "bg-on-surface-variant",
    borde: "border-on-surface-variant",
  },
};

export const ORDEN_CUADRANTES: Cuadrante[] = ["conservar", "retener", "desarrollar", "evaluar"];

const iniciales = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
const corto = (n: string) => {
  const [a, b] = n.split(/\s+/);
  return b ? `${a} ${b[0]}.` : a;
};
const limitar = (x: number) => Math.max(3, Math.min(97, x));

/**
 * Matriz 2×2 desempeño × riesgo de fuga. El eje X se parte en el corte observado entre quienes tienen riesgo bajo y
 * quienes tienen riesgo medio o alto, así la línea central coincide con el nivel aunque el puntaje no sea lineal.
 */
export function MatrizCuadrantes({
  puntos,
  filtro,
  onFiltro,
  abrir,
  className,
}: {
  puntos: PuntoMatriz[];
  filtro: Cuadrante | null;
  onFiltro: (c: Cuadrante | null) => void;
  abrir: (id: string) => void;
  className?: string;
}) {
  const estables = puntos.filter((p) => !p.enRiesgo).map((p) => p.riesgo);
  const riesgosos = puntos.filter((p) => p.enRiesgo).map((p) => p.riesgo);
  const maxEstable = estables.length ? Math.max(...estables) : 0;
  const minRiesgo = riesgosos.length ? Math.min(...riesgosos) : 1;
  const corte = Math.min(0.99, Math.max(0.01, estables.length && riesgosos.length ? (maxEstable + minRiesgo) / 2 : estables.length ? maxEstable + 0.01 : minRiesgo - 0.01));
  const posX = (r: number) => (r <= corte ? (r / corte) * 50 : 50 + ((r - corte) / (1 - corte)) * 50);

  const conteo = Object.fromEntries(ORDEN_CUADRANTES.map((c) => [c, 0])) as Record<Cuadrante, number>;
  for (const p of puntos) conteo[cuadranteDe(p.desempeno, p.enRiesgo)]++;
  const etiquetas = puntos.length <= 40; // con muchos analistas solo se ven los puntos (el nombre va en el tooltip)

  // posiciones en %: si dos fichas chocan se aparta la segunda en vertical, alejándose del corte y sin cruzarlo
  const [anchoX, altoY] = etiquetas ? [14, 6.5] : [3, 4];
  const colocados: { x: number; y: number }[] = [];
  const pos = new Map<string, { x: number; y: number }>();
  for (const p of [...puntos].sort((a, b) => b.desempeno - a.desempeno)) {
    const x = limitar(posX(p.riesgo));
    let y = limitar(100 - p.desempeno);
    const arriba = p.desempeno >= CORTE_DESEMPENO;
    for (let i = 0; i < 12 && colocados.some((o) => Math.abs(o.x - x) < anchoX && Math.abs(o.y - y) < altoY); i++) {
      const siguiente = arriba ? y - altoY : y + altoY;
      y = arriba ? (siguiente < 3 ? Math.min(47, y + altoY) : siguiente) : siguiente > 97 ? Math.max(53, y - altoY) : siguiente;
    }
    colocados.push({ x, y });
    pos.set(p.id, { x, y });
  }
  const total = puntos.length || 1;

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <div role="group" aria-label="Filtrar por cuadrante" className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-pressed={filtro === null}
          onClick={() => onFiltro(null)}
          className={cn(
            "rounded-full px-3 py-1.5 text-label-lg transition-colors focus-visible:outline-2 focus-visible:outline-primary",
            filtro === null ? "bg-primary text-white" : "bg-surface-high text-on-surface-variant hover:text-primary",
          )}
        >
          Todos ({puntos.length})
        </button>
        {ORDEN_CUADRANTES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={filtro === c}
            onClick={() => onFiltro(filtro === c ? null : c)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-label-lg transition-colors focus-visible:outline-2 focus-visible:outline-primary",
              filtro === c ? "bg-primary text-white" : "bg-surface-high text-on-surface-variant hover:text-primary",
            )}
          >
            <span aria-hidden="true" className={cn("size-2.5 rounded-full", CUADRANTES[c].punto)} />
            {CUADRANTES[c].corto} ({conteo[c]})
          </button>
        ))}
      </div>

      <div className="flex items-stretch gap-2">
        <div className="flex w-5 shrink-0 items-center justify-center">
          <span className="-rotate-90 text-label-sm whitespace-nowrap text-on-surface-variant uppercase">Desempeño ↑</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="relative grid h-[340px] grid-cols-2 grid-rows-2 overflow-hidden rounded-[16px] border border-outline-variant sm:h-[400px]">
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 z-10 w-px bg-outline" />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 z-10 h-px bg-outline" />
            {ORDEN_CUADRANTES.map((c) => {
              const q = CUADRANTES[c];
              const abajo = c === "desarrollar" || c === "evaluar";
              return (
                <div key={c} className={cn("flex p-2.5 transition-opacity", q.fondo, abajo ? "items-end" : "items-start", filtro && filtro !== c && "opacity-40")}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cn("text-label-lg", q.texto)}>
                      {q.n}. {q.titulo} ({conteo[c]})
                    </span>
                    <span className="hidden rounded-full bg-surface-lowest/70 px-2 py-0.5 text-label-sm text-on-surface-variant md:inline">{q.ficha}</span>
                  </div>
                </div>
              );
            })}
            {puntos.map((p) => {
              const c = cuadranteDe(p.desempeno, p.enRiesgo);
              const q = CUADRANTES[c];
              const visible = !filtro || filtro === c;
              const { x, y } = pos.get(p.id) ?? { x: 50, y: 50 };
              const izquierda = x > 78; // cerca del borde derecho el nombre va a la izquierda de la burbuja
              const texto = `${p.nombre}: desempeño ${Math.round(p.desempeno)} de 100, riesgo de fuga ${Math.round(p.riesgo * 100)} de 100. ${q.titulo}.${p.detalle ? ` ${p.detalle}` : ""}`;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => abrir(p.id)}
                  title={texto}
                  aria-label={texto}
                  tabIndex={visible ? 0 : -1}
                  aria-hidden={!visible}
                  style={{ left: `${x}%`, top: `${y}%` }}
                  className={cn(
                    // la burbuja de iniciales (2px de borde + 2px de relleno + 12px de radio) cae justo en el punto
                    "absolute z-20 flex -translate-y-1/2 items-center gap-1 rounded-full border-2 bg-surface-lowest shadow-sm transition-[scale,opacity] hover:z-30 hover:scale-110 focus-visible:z-30 focus-visible:outline-2 focus-visible:outline-primary",
                    q.borde,
                    !etiquetas
                      ? "-translate-x-1/2 p-0.5"
                      : izquierda
                        ? "-translate-x-1/2 flex-row-reverse p-0.5 sm:translate-x-[calc(16px-100%)] sm:pl-2"
                        : "-translate-x-1/2 p-0.5 sm:-translate-x-[16px] sm:pr-2",
                    !visible && "pointer-events-none opacity-0",
                  )}
                >
                  <span className={cn("flex size-6 items-center justify-center rounded-full text-[10px] font-bold text-white", q.punto)}>{iniciales(p.nombre)}</span>
                  {etiquetas && <span className="hidden text-[10px] font-semibold whitespace-nowrap text-on-surface sm:inline">{corto(p.nombre)} · {Math.round(p.desempeno)}</span>}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 px-1 text-label-sm text-on-surface-variant uppercase">
            <span>← Riesgo bajo (estable)</span>
            <span className="hidden sm:inline">Riesgo de fuga →</span>
            <span>Riesgo medio o alto →</span>
          </div>
        </div>
      </div>

      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {ORDEN_CUADRANTES.map((c) => {
          const q = CUADRANTES[c];
          const share = conteo[c] / total;
          return (
            <li key={c} className="flex flex-col gap-1.5 rounded-[14px] bg-surface-low px-3.5 py-2.5">
              <span className="flex items-center justify-between gap-2 text-label-lg">
                <span className={q.texto}>
                  {q.n}. {q.titulo}
                </span>
                <span className="tabular-nums text-on-surface">
                  {Math.round(share * 100)} % ({conteo[c]})
                </span>
              </span>
              <span aria-hidden="true" className="block h-2 w-full overflow-hidden rounded-full bg-track">
                <span className={cn("block h-full rounded-full", q.punto)} style={{ width: `${share * 100}%` }} />
              </span>
              <span className="text-label-sm text-on-surface-variant text-pretty">{q.accion}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
