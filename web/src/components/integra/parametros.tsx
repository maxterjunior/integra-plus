import { useId } from "react";
import { soles } from "@/lib/formato";

/** Campos compartidos de los mantenedores de parámetros (perfilado y metas). */
type Json = Record<string, any>;

export function Campo({ etiqueta, valor, onCambio, escala = 1, min = 0, max, paso = "any", sufijo, moneda = false }: {
  etiqueta: string;
  valor: number | null;
  onCambio: (v: number | null) => void;
  escala?: number;
  min?: number;
  max?: number;
  paso?: string;
  sufijo?: string;
  /** soles: "S/" delante y el monto con separador de miles debajo, para leer cifras grandes */
  moneda?: boolean;
}) {
  const id = useId();
  const idAyuda = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="truncate text-label-sm text-on-surface-variant">
        {etiqueta}
      </label>
      <span className="flex items-center gap-1.5 rounded-[12px] border border-outline-variant bg-surface-lowest px-3 transition-colors focus-within:border-primary has-[:user-invalid]:border-brand-red">
        {moneda && (
          <span aria-hidden="true" className="text-body font-medium text-on-surface-variant">
            S/
          </span>
        )}
        <input
          id={id}
          type="number"
          inputMode="decimal"
          required
          min={min}
          max={max}
          step={paso}
          aria-describedby={moneda ? idAyuda : undefined}
          value={valor === null ? "" : +(valor * escala).toFixed(6)}
          onChange={(e) => onCambio(e.target.value === "" ? null : Number(e.target.value) / escala)}
          className="h-10 w-full min-w-0 bg-transparent text-body tabular-nums outline-none user-invalid:text-brand-red"
        />
        {sufijo && (
          <span aria-hidden="true" className="text-label text-on-surface-variant">
            {sufijo}
          </span>
        )}
      </span>
      {moneda && (
        <span id={idAyuda} className="text-label-sm tabular-nums text-on-surface-variant">
          {valor === null ? "Ingresa un monto" : soles(valor)}
        </span>
      )}
    </div>
  );
}

export const Version = ({ n }: { n: number | undefined }) =>
  n ? <span className="rounded-full bg-surface-high px-2 py-0.5 text-label-sm font-normal whitespace-nowrap text-on-surface-variant">versión {n}</span> : null;

/** Copia con un valor cambiado en una ruta. */
export function conValor<T extends Json>(obj: T, ruta: (string | number)[], v: unknown): T {
  const copia = structuredClone(obj);
  let n: any = copia;
  for (const k of ruta.slice(0, -1)) n = n[k];
  n[ruta[ruta.length - 1]!] = v;
  return copia;
}
