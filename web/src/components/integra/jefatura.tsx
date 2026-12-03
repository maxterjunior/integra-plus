import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { iniciales } from "@/lib/formato";
import { useSesion } from "@/lib/sesion";
import { cn } from "@/lib/utils";
import { Icono } from "./marca";

const NAV = [
  { a: "/equipo", icono: "track_changes", texto: "Metas", fin: true },
  { a: "/equipo/informes", icono: "description", texto: "Informes", fin: false },
];

/** Integra+ en blanco sobre el guinda, con la cruz dorada. */
function LogoBlanco({ grande = false }: { grande?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      {grande && (
        <span className="flex size-10 items-center justify-center rounded-[12px] bg-white text-brand-red">
          <Icono nombre="home" relleno className="text-[24px]" />
        </span>
      )}
      <span className={cn("inline-flex items-start font-bold tracking-tight text-white", grande ? "text-headline-lg" : "text-title-lg")}>
        Integra
        <svg viewBox="0 0 16 16" aria-hidden="true" className={cn("ml-0.5 shrink-0 text-brand-rose-soft", grande ? "mt-1 size-4" : "mt-0.5 size-3.5")}>
          <path d="M8 2V14M2 8H14" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      </span>
    </span>
  );
}

function Navegacion({ horizontal = false }: { horizontal?: boolean }) {
  return (
    <nav aria-label="Navegación de jefatura" className={cn("flex gap-1", horizontal ? "flex-row" : "flex-col")}>
      {NAV.map((n) => (
        <NavLink
          key={n.a}
          to={n.a}
          end={n.fin}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 rounded-[16px] text-label-lg transition-colors",
              horizontal ? "px-4 py-2" : "px-4 py-3",
              isActive ? "bg-white text-brand-red shadow-card" : "text-white/90 hover:bg-white/10 hover:text-white",
            )
          }
        >
          {({ isActive }) => (
            <>
              <Icono nombre={n.icono} relleno={isActive} className="text-[22px]" />
              <span>{n.texto}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/**
 * Marco de la vista de jefatura (Anexo E): barra lateral guinda y cabecera con el rol.
 * En móvil y tablet la navegación pasa a pestañas bajo la cabecera.
 */
export function PantallaJefatura({ children }: { children: ReactNode }) {
  const { usuario, salir } = useSesion();
  const agenciaId = usuario?.roles.find((r) => r.rol === "JEFATURA")?.agencia ?? null;
  const agencias = useQuery({ queryKey: ["agencias"], queryFn: () => api<{ agencia_id: number; nombre: string }[]>("/agencias"), staleTime: Infinity });
  const agencia = agencias.data?.find((a) => a.agencia_id === agenciaId)?.nombre;

  return (
    <div className="min-h-dvh bg-surface lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col gap-8 bg-linear-to-b from-brand-red to-brand-wine px-4 py-6 lg:flex">
        <div className="px-2">
          <LogoBlanco grande />
        </div>
        <Navegacion />
      </aside>

      <header className="sticky top-0 z-20 bg-linear-to-r from-brand-wine to-brand-red text-white shadow-hero">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-page py-3">
          <div className="flex min-w-0 items-center gap-3">
            <LogoBlanco />
            <span aria-hidden="true" className="h-6 w-px bg-white/30" />
            <span className="truncate text-body text-white/90">Vista de jefatura</span>
          </div>
          {usuario && (
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-container text-label-lg text-brand-red">
                {iniciales(usuario.nombre)}
              </span>
              <span className="hidden min-w-0 flex-col leading-tight sm:flex">
                <span className="truncate text-label-lg">{usuario.nombre}</span>
                <span className="truncate text-body-sm text-white/80">Jefatura{agencia ? ` · ${agencia}` : ""}</span>
              </span>
              <button
                type="button"
                onClick={salir}
                aria-label="Cerrar sesión"
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
              >
                <Icono nombre="logout" />
              </button>
            </div>
          )}
        </div>
        <div className="mx-auto max-w-7xl px-page pb-3 lg:hidden">
          <Navegacion horizontal />
        </div>
      </header>

      <main className="mx-auto flex max-w-7xl flex-col gap-5 px-page pt-5 pb-12 lg:pt-7">{children}</main>
    </div>
  );
}

/** Título grande en guinda con subtítulo y fichas a la derecha. */
export function CabeceraJefatura({ titulo, subtitulo, fichas, antes }: { titulo: string; subtitulo?: ReactNode; fichas?: ReactNode; antes?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        {antes}
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-headline-lg text-primary text-balance md:text-[30px] md:leading-9">{titulo}</h1>
          {subtitulo && <p className="max-w-3xl text-body text-on-surface-variant text-pretty">{subtitulo}</p>}
        </div>
      </div>
      {fichas && <div className="flex shrink-0 flex-wrap gap-2">{fichas}</div>}
    </section>
  );
}

export function Ficha({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1.5 rounded-[14px] border border-outline-variant bg-surface-lowest px-3.5 py-2 text-label-lg text-on-surface", className)}>{children}</span>;
}

/** Panel blanco con borde fino, como los del mockup. */
export function Panel({ children, className, tono = "neutro" }: { children: ReactNode; className?: string; tono?: "neutro" | "ia" }) {
  return (
    <section
      className={cn(
        "flex flex-col gap-4 rounded-[24px] border bg-surface-lowest p-4 md:p-5",
        tono === "ia" ? "border-ambiciosa/60" : "border-outline-variant",
        className,
      )}
    >
      {children}
    </section>
  );
}

/** Etiqueta violeta con destello para lo que propone el sistema o redacta la IA. */
export function EtiquetaIa({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-ambiciosa-container px-3 py-1 text-label-lg text-on-ambiciosa-container">
      <Icono nombre="auto_awesome" className="text-[18px] text-ambiciosa" />
      {children}
    </span>
  );
}
