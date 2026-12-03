import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icono } from "./marca";

/** Resalta cada cifra citada "S/ 104.200 [T1]": se muestra la cifra y la marca queda como referencia discreta. */
export function ConCifras({ texto, verificadas, jefatura = false }: { texto: string; verificadas?: Map<string, boolean>; jefatura?: boolean }) {
  const partes: ReactNode[] = [];
  const re = /((?:S\/\s?)?-?\d{1,3}(?:\.\d{3})*(?:,\d+)?%?|\d+(?:,\d+)?%?)\s*\[(T\d+)\]/g;
  let ultimo = 0;
  for (const m of texto.matchAll(re)) {
    partes.push(texto.slice(ultimo, m.index));
    const ok = verificadas?.get(m[1] ?? "");
    partes.push(
      <span
        key={m.index}
        title={ok === false ? `No coincide con la fila ${m[2]}` : `Dato verificado (${m[2]})`}
        className={cn(
          "rounded-md px-1 font-semibold tabular-nums",
          ok === false ? "bg-primary-container text-brand-red line-through" : jefatura ? "bg-ambiciosa-container text-ambiciosa" : "bg-tile-amber text-primary",
        )}
      >
        {m[1]}
      </span>,
    );
    ultimo = (m.index ?? 0) + m[0].length;
  }
  partes.push(texto.slice(ultimo));
  return <>{partes.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}

export interface ContenidoInforme {
  resumen: string;
  fortalezas: string[];
  para_atender: string[];
  sugerencias: string[];
  satisfaccion?: string;
}

function Bloque({ icono, titulo, items, tono, verificadas }: { icono: string; titulo: string; items: string[]; tono: string; verificadas?: Map<string, boolean> }) {
  if (!items.length) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-label-lg text-primary">
        <Icono nombre={icono} relleno className={cn("text-[18px]", tono)} />
        {titulo}
      </h3>
      <ul className="flex flex-col gap-1.5">
        {items.map((t, i) => (
          <li key={i} className="text-body text-on-surface text-pretty">
            <ConCifras texto={t} verificadas={verificadas} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function VistaInforme({ c, verificadas }: { c: ContenidoInforme; verificadas?: Map<string, boolean> }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-on-surface text-pretty">
        <ConCifras texto={c.resumen} verificadas={verificadas} />
      </p>
      <Bloque icono="star" titulo="Fortalezas" items={c.fortalezas} tono="text-gold" verificadas={verificadas} />
      <Bloque icono="flag" titulo="Para atender" items={c.para_atender} tono="text-brand-red" verificadas={verificadas} />
      <Bloque icono="lightbulb" titulo="Sugerencias" items={c.sugerencias} tono="text-success" verificadas={verificadas} />
      {c.satisfaccion && <Bloque icono="sentiment_satisfied" titulo="Tus clientes" items={[c.satisfaccion]} tono="text-primary" verificadas={verificadas} />}
    </div>
  );
}

/** Borrador en la vista de jefatura (Anexo E): secciones en mayúsculas y cifras citadas en violeta. */
export function VistaInformeJefatura({ c, verificadas }: { c: ContenidoInforme; verificadas?: Map<string, boolean> }) {
  const secciones: [string, string[]][] = [
    ["Resumen", [c.resumen]],
    ["Fortalezas", c.fortalezas],
    ["Para atender", c.para_atender],
    ["Sugerencias de desarrollo", c.sugerencias],
    ["Sus clientes", c.satisfaccion ? [c.satisfaccion] : []],
  ];
  return (
    <div className="flex flex-col gap-4">
      {secciones
        .filter(([, items]) => items.some((t) => t.trim()))
        .map(([titulo, items]) => (
          <section key={titulo} className="flex flex-col gap-1.5">
            <h3 className="text-label-lg tracking-wider text-ambiciosa uppercase">{titulo}</h3>
            {items.map((t, i) => (
              <p key={i} className="text-body leading-6 text-on-surface text-pretty md:text-[15px] md:leading-7">
                <ConCifras texto={t} verificadas={verificadas} jefatura />
              </p>
            ))}
          </section>
        ))}
    </div>
  );
}
