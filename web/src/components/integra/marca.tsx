import { createContext, useContext, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { useSesion } from "@/lib/sesion";
import { iniciales } from "@/lib/formato";

/** Ícono de Material Symbols (la misma familia que usa el diseño de Stitch). */
export function Icono({ nombre, className, relleno = false }: { nombre: string; className?: string; relleno?: boolean }) {
  // La hoja de Google Fonts fija font-size: 24px fuera de las capas de Tailwind y le gana a text-[Npx];
  // por eso el tamaño se aplica en línea.
  const tam = className?.match(/text-\[(\d+)px\]/)?.[1];
  return (
    <span
      aria-hidden="true"
      className={cn("material-symbols-outlined", relleno && "icon-fill", className)}
      style={{ fontSize: tam ? `${tam}px` : "20px" }}
    >
      {nombre}
    </span>
  );
}

/** Destello ámbar de tres trazos que acompaña títulos e ilustraciones. */
export function Destello({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn("text-gold", className)}>
      <path d="M5 12L9 4M11 14L19 10M12 18L20 19" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

/** "360" dorado que acompaña a "Integra" en el logotipo. */
function TresSesenta({ className }: { className?: string }) {
  return <span className={cn("shrink-0 font-extrabold not-italic tracking-tight text-gold", className)}>360</span>;
}

/** Logotipo Caja Trujillo | Integra 360 */
export function Marca({ grande = false }: { grande?: boolean }) {
  return (
    <div className={cn("flex items-center", grande ? "gap-3" : "gap-2")}>
      <div className="flex items-center gap-2">
        <svg viewBox="0 0 40 42" className={cn("shrink-0", grande ? "size-9" : "size-8")} aria-hidden="true">
          <circle cx="20" cy="4.5" r="3" className="text-brand-red" fill="currentColor" />
          <path
            d="M8 16C8 11.58 11.58 8 16 8H24C28.42 8 32 11.58 32 16V33H25V24H15V33H8V16ZM15 15V19H25V15C25 13.9 24.1 13 23 13H17C15.9 13 15 13.9 15 15Z"
            className="text-brand-red"
            fill="currentColor"
          />
          <path d="M6 36.5C14 38.5 26 37.5 34 39.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="text-gold" />
        </svg>
        <div className={cn("flex flex-col font-bold leading-none tracking-tight text-brand-red", grande ? "text-label-lg" : "text-label")}>
          <span>CAJA</span>
          <span>TRUJILLO</span>
        </div>
      </div>
      <span aria-hidden="true" className={cn("w-px bg-outline-variant", grande ? "h-7" : "mx-1 h-6")} />
      <div className="flex items-center">
        <span className={cn("font-bold italic tracking-tight text-brand-red", grande ? "text-headline" : "text-title-lg")}>Integra</span>
        <TresSesenta className={cn("ml-1", grande ? "text-headline" : "text-title-lg")} />
      </div>
    </div>
  );
}

export function TituloIntegra({ children }: { children: ReactNode }) {
  return (
    <span className="relative inline-flex items-baseline">
      {children}
      <TresSesenta className="ml-1.5" />
    </span>
  );
}

/** Ola rosada decorativa de la esquina superior. */
export function OlaSuperior({ alto = "h-44", doble = false, className }: { alto?: string; doble?: boolean; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-x-0 top-0 overflow-hidden", alto, className)}>
      <svg viewBox={doble ? "0 0 390 280" : "0 0 390 180"} fill="none" preserveAspectRatio="none" className="size-full text-primary-container">
        {doble ? (
          <>
            <path d="M0 0H390V170C310 220 190 120 0 210V0Z" fill="currentColor" opacity="0.65" />
            <path d="M220 0H390V115C335 140 275 80 220 0Z" fill="currentColor" opacity="0.85" />
          </>
        ) : (
          <path d="M180 0H390V145C320 175 245 120 180 0Z" fill="currentColor" opacity="0.65" />
        )}
      </svg>
    </div>
  );
}

/** Barra de avance blanca sobre la tarjeta guinda (Progress de baby-ui con colores de la marca). */
export function BarraHero({ valor, etiqueta }: { valor: number; etiqueta: string }) {
  return (
    <Progress
      value={Math.round(Math.min(1, Math.max(0, valor)) * 100)}
      size="lg"
      label={etiqueta}
      className="barra-hero [--track:rgb(255_255_255/0.25)]"
    />
  );
}

/** Barra fina de avance sobre fondo claro. */
export function BarraSuave({ valor, etiqueta, tono = "default" }: { valor: number; etiqueta: string; tono?: "default" | "success" }) {
  return <Progress value={Math.round(Math.min(1, Math.max(0, valor)) * 100)} size="sm" tone={tono} label={etiqueta} />;
}

/** true dentro de una Pantalla con navegación: en escritorio la marca ya está en la barra lateral. */
const ConNav = createContext(false);

/**
 * Logotipo arriba de la pantalla. En móvil (< 768 px) no se muestra para ganar espacio: queda solo el margen
 * superior (y lo que venga en `derecha`). En escritorio con navegación lo reemplaza la barra lateral.
 */
export function Encabezado({ derecha }: { derecha?: ReactNode }) {
  const conNav = useContext(ConNav);
  return (
    <header
      className={cn(
        "relative z-10 flex items-center justify-between px-page pt-4 pb-2 md:pt-6",
        !derecha && "max-md:pt-3 max-md:pb-0",
        conNav && !derecha && "lg:hidden",
      )}
    >
      <span className="max-md:hidden">
        <Marca />
      </span>
      {derecha}
    </header>
  );
}

export function BotonVolver({ a = "/", etiqueta = "Volver a Inicio" }: { a?: string; etiqueta?: string }) {
  return (
    <Link
      to={a}
      aria-label={etiqueta}
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-container text-primary transition-colors hover:bg-outline-variant lg:hidden"
    >
      <Icono nombre="arrow_back" />
    </Link>
  );
}

/** Volver al menú "Más" desde las secciones que viven dentro de él (Premios, Academia 360, Mis informes). */
export function VolverAMas() {
  return (
    <Link
      to="/mas"
      aria-label="Volver a Más"
      className="flex size-9 shrink-0 items-center justify-center rounded-2xl border border-slate-200/80 bg-white/95 text-slate-600 shadow-2xs transition hover:text-[#9F1239] md:size-10"
    >
      <Icono nombre="arrow_back" className="text-[18px]" />
    </Link>
  );
}

export interface ItemNav {
  a: string;
  icono: string;
  texto: string;
  /** solo activo en la ruta exacta (por defecto, solo "/") */
  fin?: boolean;
  /** otras rutas que también lo marcan activo (las secciones que viven dentro de "Más") */
  tambien?: string[];
}

/** Activo por su propia ruta o por alguna de `tambien` (prefijo). */
function useActivoExtra() {
  const { pathname } = useLocation();
  return (n: ItemNav) => !!n.tambien?.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

const NAV: ItemNav[] = [
  { a: "/", icono: "home", texto: "Inicio" },
  { a: "/metas", icono: "track_changes", texto: "Metas" },
  { a: "/ruta", icono: "flag", texto: "Ruta" },
  { a: "/cartera", icono: "groups", texto: "Cartera" },
  { a: "/mas", icono: "grid_view", texto: "Más", tambien: ["/premios", "/aprende"] },
];

export function BarraNavegacion() {
  const extra = useActivoExtra();
  return (
    <nav
      aria-label="Navegación principal"
      className="fixed inset-x-0 bottom-0 z-30 mx-auto grid max-w-[430px] grid-cols-5 md:max-w-[560px] lg:hidden items-center rounded-t-[28px] bg-surface-lowest px-2 pt-2 shadow-nav"
      style={{ paddingBottom: "max(8px, env(safe-area-inset-bottom))" }}
    >
      {NAV.map((n) => (
        <NavLink
          key={n.a}
          to={n.a}
          end={n.a === "/"}
          className={({ isActive }) =>
            cn(
              "flex flex-col items-center justify-center gap-0.5 rounded-[20px] py-1.5 text-label-sm transition-colors",
              isActive || extra(n) ? "bg-primary-container text-primary" : "text-on-surface-variant hover:text-primary",
            )
          }
        >
          {({ isActive }) => (
            <>
              <Icono nombre={n.icono} relleno={isActive || extra(n)} className="text-[22px]" />
              <span>{n.texto}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/** Navegación lateral de escritorio (≥1024 px), la misma para analistas y jefatura. */
export function BarraLateral({ items = NAV, rol }: { items?: ItemNav[]; rol?: string }) {
  const { usuario, salir } = useSesion();
  const extra = useActivoExtra();
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col gap-6 bg-surface-lowest px-4 py-6 shadow-[6px_0_20px_-8px_rgb(139_0_41/0.1)] lg:flex">
      <div className="px-2">
        <Marca />
      </div>
      <nav aria-label="Navegación principal" className="flex flex-col gap-1">
        {items.map((n) => (
          <NavLink
            key={n.a}
            to={n.a}
            end={n.fin ?? n.a === "/"}
            className={({ isActive }) =>
              cn(
                "flex items-center gap-3 rounded-full px-4 py-2.5 text-label-lg transition-colors",
                isActive || extra(n) ? "bg-primary-container text-primary" : "text-on-surface-variant hover:bg-surface-low hover:text-primary",
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icono nombre={n.icono} relleno={isActive || extra(n)} className="text-[22px]" />
                <span>{n.texto}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
      {usuario && (
        <div className="mt-auto flex items-center gap-3 rounded-[20px] bg-surface-low p-3">
          <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-label-lg text-white">
            {iniciales(usuario.nombre)}
          </span>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-label text-on-surface">{usuario.nombre}</span>
            {rol && <span className="truncate text-label-sm text-on-surface-variant">{rol}</span>}
          </span>
          <button
            type="button"
            onClick={salir}
            aria-label="Cerrar sesión"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-primary-container hover:text-primary"
          >
            <Icono nombre="logout" />
          </button>
        </div>
      )}
    </aside>
  );
}

/**
 * Marco de pantalla. Móvil: columna de 430 px con barra inferior. Tablet (≥768 px): columna de 768 px.
 * Escritorio (≥1024 px): barra lateral y contenido de hasta 1152 px.
 */
export function Pantalla({ children, ola = true, nav = true }: { children: ReactNode; ola?: boolean; nav?: boolean }) {
  return (
    <ConNav.Provider value={nav}>
      <div className={cn("relative min-h-dvh bg-surface", nav && "lg:pl-64")}>
        {ola && <OlaSuperior className="md:left-auto md:w-[560px] md:h-52" />}
        <div className={cn("relative mx-auto flex min-h-dvh w-full max-w-[430px] flex-col overflow-x-hidden md:max-w-3xl lg:max-w-6xl", nav && "pb-28 lg:pt-6 lg:pb-12", !nav && "lg:pb-12")}>
          {children}
        </div>
        {nav && <BarraNavegacion />}
        {nav && <BarraLateral />}
      </div>
    </ConNav.Provider>
  );
}

export function Tarjeta({ className, children }: { className?: string; children: ReactNode }) {
  return <article className={cn("flex flex-col gap-3 rounded-[24px] bg-surface-lowest p-4 shadow-card", className)}>{children}</article>;
}

export function TituloPagina({ titulo, subtitulo, volver = true }: { titulo: string; subtitulo?: string; volver?: boolean }) {
  return (
    <section className="flex items-start gap-3">
      {volver && <BotonVolver />}
      <div className="flex min-w-0 flex-col">
        <h1 className="text-headline text-primary text-balance">{titulo}</h1>
        {subtitulo && <p className="text-body-sm text-on-surface-variant text-pretty">{subtitulo}</p>}
      </div>
    </section>
  );
}
