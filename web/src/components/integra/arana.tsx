import { cn } from "@/lib/utils";

export interface EjeArana {
  clave: string;
  etiqueta: string;
  /** 0..100 */
  valor: number | null;
  /** 0..100: serie de comparación (p. ej. promedio de la agencia) */
  referencia?: number | null;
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
