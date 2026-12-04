import { Icono } from "@/components/integra/marca";
import { cn } from "@/lib/utils";
import type { Canje, HorarioEntrega, ModalidadEntrega, Recompensa } from "@/lib/tipos";

type Categoria = Recompensa["categoria"];

/** Tarjeta blanca del rediseño (misma sombra que Mi Ruta). */
export const TARJETA =
  "rounded-[24px] border border-white bg-white/95 p-4 shadow-[0_8px_24px_-6px_rgb(15_23_42/0.07),0_0_0_1px_rgb(203_213_225/0.75)] md:rounded-[26px] md:p-5";

/** Botón principal en degradado carmesí. */
export const BOTON_PRIMARIO =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E11D48] to-[#BE123C] font-bold text-white shadow-xs transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#BE123C] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:from-slate-300 disabled:to-slate-300 disabled:shadow-none disabled:hover:brightness-100";

export const BOTON_SECUNDARIO =
  "inline-flex items-center justify-center rounded-xl bg-slate-100 font-bold text-slate-700 transition hover:bg-slate-200/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400";

/** Orden de los filtros como en el diseño. */
export const CATEGORIAS: Categoria[] = ["EXPERIENCIA", "RECONOCIMIENTO", "MENTORIA", "TIEMPO_LIBRE", "FORMACION"];

export const CATEGORIA: Record<Categoria, { texto: string; chip: string; icono: string; arte: string; tinta: string }> = {
  EXPERIENCIA: { texto: "Experiencias", chip: "border-amber-200 text-amber-900", icono: "confirmation_number", arte: "from-amber-100 via-orange-50 to-rose-100", tinta: "text-amber-600" },
  RECONOCIMIENTO: { texto: "Reconocimiento", chip: "border-amber-200 text-amber-900", icono: "military_tech", arte: "from-amber-100 via-yellow-50 to-amber-200", tinta: "text-amber-600" },
  MENTORIA: { texto: "Mentoría", chip: "border-rose-200 text-[#9F1239]", icono: "diversity_3", arte: "from-rose-100 via-pink-50 to-rose-200", tinta: "text-[#BE123C]" },
  TIEMPO_LIBRE: { texto: "Tiempo libre", chip: "border-emerald-200 text-emerald-800", icono: "beach_access", arte: "from-emerald-100 via-teal-50 to-emerald-200", tinta: "text-emerald-600" },
  FORMACION: { texto: "Formación", chip: "border-sky-200 text-sky-800", icono: "school", arte: "from-sky-100 via-indigo-50 to-sky-200", tinta: "text-sky-600" },
};

/** Ícono propio de algunos premios del catálogo; el resto usa el de su categoría. */
const ICONO_PREMIO: [RegExp, string][] = [
  [/cine/i, "movie"],
  [/kit|mochila/i, "backpack"],
  [/almuerzo/i, "restaurant"],
  [/medio d[ií]a/i, "schedule"],
  [/bienestar|spa/i, "spa"],
  [/reconocimiento/i, "military_tech"],
];

export const iconoDe = (nombre: string, categoria: Categoria) => ICONO_PREMIO.find(([re]) => re.test(nombre))?.[1] ?? CATEGORIA[categoria].icono;

/** Foto del premio o, si el catálogo no tiene imagen, un arte con el ícono sobre el degradado de su categoría. */
export function ArtePremio({ nombre, categoria, imagen, className, tamIcono = 44 }: { nombre: string; categoria: Categoria; imagen: string | null; className?: string; tamIcono?: number }) {
  const c = CATEGORIA[categoria];
  if (imagen) return <img src={imagen} alt={nombre} className={cn("object-cover", className)} />;
  return (
    <div role="img" aria-label={nombre} className={cn("relative flex items-center justify-center overflow-hidden bg-gradient-to-br", c.arte, className)}>
      <span aria-hidden="true" className="absolute -top-6 -right-6 size-20 rounded-full bg-white/40" />
      <span aria-hidden="true" className="absolute -bottom-8 -left-4 size-20 rounded-full bg-white/30" />
      <Icono nombre={iconoDe(nombre, categoria)} relleno className={cn(`text-[${tamIcono}px]`, "relative drop-shadow-sm", c.tinta)} />
    </div>
  );
}

export function ChipCategoria({ categoria, className }: { categoria: Categoria; className?: string }) {
  const c = CATEGORIA[categoria];
  return <span className={cn("rounded-full border bg-white/95 px-2.5 py-0.5 text-[10px] font-bold shadow-2xs", c.chip, className)}>{c.texto}</span>;
}

export const MODALIDAD: Record<ModalidadEntrega, { texto: (agencia: string) => string; detalle: string }> = {
  AGENCIA: { texto: (agencia) => `Retiro en ${agencia}`, detalle: "Entrega en 24–48 h hábiles en recepción." },
  SUPERVISOR: { texto: () => "Envío con supervisor", detalle: "Entrega en tu próxima reunión de equipo." },
};

export const HORARIO: Record<HorarioEntrega, string> = {
  MANANA: "Mañana (8:30 – 12:30)",
  TARDE: "Tarde (14:30 – 17:30)",
};

export const ESTADO_CANJE: Record<Canje["estado"], { texto: string; detalle: string; clase: string }> = {
  SOLICITADO: { texto: "En proceso", detalle: "Canje registrado", clase: "border-amber-200 bg-amber-50 text-amber-800" },
  APROBADO: { texto: "Aprobado", detalle: "Listo para entregarse", clase: "border-sky-200 bg-sky-50 text-sky-800" },
  ENTREGADO: { texto: "Entregado", detalle: "Ya lo recibiste", clase: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  ANULADO: { texto: "Anulado", detalle: "Se devolvieron tus puntos", clase: "border-slate-200 bg-slate-50 text-slate-600 line-through" },
};
