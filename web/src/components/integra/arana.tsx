import { useId } from "react";
import { Icono } from "@/components/integra/marca";
import { cn } from "@/lib/utils";

/** Nombre de cada métrica del desempeño tal como se lee en pantalla. */
export const METRICA: Record<string, string> = {
  cumplimiento_meta: "Cumplimiento de meta",
  cumplimiento_crecimiento: "Crecimiento vs. meta",
  desembolsos: "Desembolsos",
  clientes_nuevos: "Clientes nuevos",
  tasa_renovacion: "Tasa de renovación",
  mora_vs_max: "Mora vs. su máximo",
  mora_temprana: "Mora temprana",
  mora: "Mora",
  mora_dura: "Mora dura",
  provision_pct: "Provisión",
  refinanciado_pct: "Refinanciados",
  tasa_devolucion: "Devolución de expedientes",
  uso_capacidad: "Uso de su capacidad",
  recurrentes_pct: "Clientes recurrentes",
  antiguedad_clientes: "Antigüedad de clientes",
  formacion_vs_minimo: "Formación vs. mínimo",
  misiones_cumplidas: "Misiones cumplidas",
  puntos_12m: "Puntos 12 meses",
  reconocimientos: "Reconocimientos",
};
const etiquetaMetrica = (k: string) => METRICA[k] ?? (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");

export interface EjeArana {
  clave: string;
  etiqueta: string;
  /** 0..100 */
  valor: number | null;
  /** 0..100: serie de comparación (p. ej. promedio de la agencia) */
  referencia?: number | null;
  /** peso de la dimensión en el índice (0..1) y métricas que promedia: alimentan la explicación */
  peso?: number;
  metricas?: string[];
}

const N = (x: number) => Math.round(x * 10) / 10;
const fmt = (x: number | null | undefined) => (x === null || x === undefined ? "—" : Math.round(x).toString());

/**
 * Gráfico de araña (radar) de 0 a 100 por eje. Dibuja la serie principal y, si viene, una de referencia punteada.
 * Las cifras van escritas en cada etiqueta; el SVG es decorativo y la tabla oculta las da a lectores de pantalla.
 */
export function GraficoArana({
  ejes,
  serie = "Analista",
  referencia,
  className,
}: {
  ejes: EjeArana[];
  serie?: string;
  /** nombre de la serie de referencia; sin él no se dibuja */
  referencia?: string;
  className?: string;
}) {
  const idAyuda = useId();
  if (ejes.length < 3) return null;
  const R = 100;
  const C = 160; // centro: deja margen para las etiquetas
  const ang = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / ejes.length;
  const punto = (i: number, v: number) => {
    const r = (Math.max(0, Math.min(100, v)) / 100) * R;
    return [N(C + r * Math.cos(ang(i))), N(C + r * Math.sin(ang(i)))] as const;
  };
  const poligono = (vals: (number | null | undefined)[]) => vals.map((v, i) => punto(i, v ?? 0).join(",")).join(" ");
  const conRef = !!referencia && ejes.some((e) => e.referencia !== null && e.referencia !== undefined);

  return (
    <figure className={cn("flex flex-col items-center gap-2", className)}>
      <svg viewBox="-60 0 440 320" className="w-full max-w-[420px] overflow-visible" aria-hidden="true">
        {[25, 50, 75, 100].map((nivel) => (
          <polygon key={nivel} points={poligono(ejes.map(() => nivel))} className="fill-none stroke-outline-variant" strokeWidth={1} />
        ))}
        {ejes.map((_, i) => {
          const [x, y] = punto(i, 100);
          return <line key={i} x1={C} y1={C} x2={x} y2={y} className="stroke-outline-variant" strokeWidth={1} />;
        })}
        <text x={C + 3} y={C - R / 2 + 3} className="fill-on-surface-variant text-[9px]">50</text>
        <text x={C + 3} y={C - R + 3} className="fill-on-surface-variant text-[9px]">100</text>
        {conRef && (
          <polygon
            points={poligono(ejes.map((e) => e.referencia))}
            className="fill-gold/15 stroke-gold"
            strokeWidth={1.75}
            strokeDasharray="5 4"
            strokeLinejoin="round"
          />
        )}
        <polygon points={poligono(ejes.map((e) => e.valor))} className="fill-primary/20 stroke-primary" strokeWidth={2.25} strokeLinejoin="round" />
        {ejes.map((e, i) => {
          const [x, y] = punto(i, e.valor ?? 0);
          return <circle key={e.clave} cx={x} cy={y} r={3.5} className="fill-primary stroke-surface-lowest" strokeWidth={1.5} />;
        })}
        {ejes.map((e, i) => {
          const a = ang(i);
          const lx = N(C + (R + 18) * Math.cos(a));
          const ly = N(C + (R + 18) * Math.sin(a));
          const cos = Math.cos(a);
          const ancla = Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end";
          const arriba = Math.sin(a) < -0.5;
          const abajo = Math.sin(a) > 0.5;
          const y0 = arriba ? ly - 14 : abajo ? ly + 4 : ly - 5;
          return (
            <text key={e.clave} x={lx} y={y0} textAnchor={ancla} className="fill-on-surface text-[11px] font-medium">
              <tspan x={lx} dy="0">
                {e.etiqueta}
              </tspan>
              <tspan x={lx} dy="14" className="fill-primary text-[12px] font-bold tabular-nums">
                {fmt(e.valor)}
                {conRef && <tspan className="fill-on-surface-variant text-[10px] font-normal">{` / ${fmt(e.referencia)}`}</tspan>}
              </tspan>
            </text>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-label-sm text-on-surface-variant">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block size-2.5 rounded-full bg-primary" />
          {serie}
        </span>
        {conRef && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-0 w-4 border-t-2 border-dashed border-gold" />
            {referencia}
          </span>
        )}
        <button
          type="button"
          popoverTarget={idAyuda}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-primary underline decoration-dotted underline-offset-2 hover:bg-primary-container focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icono nombre="info" className="text-[16px]" />
          ¿Cómo se calcula?
        </button>
        <AyudaArana id={idAyuda} ejes={ejes} referencia={conRef ? referencia : undefined} />
      </figcaption>
      <table className="sr-only">
        <caption>Puntaje de 0 a 100 por dimensión</caption>
        <thead>
          <tr>
            <th scope="col">Dimensión</th>
            <th scope="col">{serie}</th>
            {conRef && <th scope="col">{referencia}</th>}
          </tr>
        </thead>
        <tbody>
          {ejes.map((e) => (
            <tr key={e.clave}>
              <th scope="row">{e.etiqueta}</th>
              <td>{fmt(e.valor)}</td>
              {conRef && <td>{fmt(e.referencia)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Explicación del cálculo en un popover (toggletip): no ocupa espacio hasta que se pide. */
function AyudaArana({ id, ejes, referencia }: { id: string; ejes: EjeArana[]; referencia?: string }) {
  const conPesos = ejes.some((e) => e.peso !== undefined);
  return (
    <div
      id={id}
      popover="auto"
      role="tooltip"
      className="arana-ayuda max-h-[min(70dvh,32rem)] w-[min(92vw,24rem)] overflow-y-auto rounded-[16px] border border-outline-variant bg-surface-lowest p-4 text-left text-body-sm text-on-surface shadow-lg"
    >
      <p className="mb-2 text-label-lg text-primary">¿Cómo se calcula?</p>
      <ul className="flex list-disc flex-col gap-1.5 pl-4 text-on-surface-variant">
        <li>
          Cada punta es una dimensión. Su valor es el <strong className="text-on-surface">percentil</strong> frente a todos los analistas de la Caja en el último mes
          cerrado: 0 = el más bajo, 100 = el mejor.
        </li>
        <li>
          Cada métrica se ordena entre todos los analistas y el puntaje de la dimensión promedia esos percentiles. En calidad se invierte:{" "}
          <strong className="text-on-surface">menos mora, provisión o refinanciados suma más</strong>.
        </li>
        {referencia && <li>La línea punteada es la referencia ({referencia}): el promedio simple de cada dimensión entre sus analistas.</li>}
        <li>El índice total es el promedio ponderado de las dimensiones{conPesos ? " (pesos abajo)" : ""}.</li>
        <li>Es relativo: un 50 significa que la mitad está mejor y la mitad peor. Si todos mejoran a la vez, el punto casi no se mueve.</li>
      </ul>
      {ejes.some((e) => e.metricas?.length) && (
        <dl className="mt-3 flex flex-col gap-1.5 border-t border-outline-variant pt-3 text-label-sm">
          {ejes.map((e) => (
            <div key={e.clave}>
              <dt className="text-on-surface">
                {e.etiqueta}
                {e.peso !== undefined && <span className="text-on-surface-variant"> · peso {Math.round(e.peso * 100)}%</span>}
              </dt>
              {e.metricas?.length ? <dd className="text-on-surface-variant">{e.metricas.map(etiquetaMetrica).join(", ")}</dd> : null}
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
