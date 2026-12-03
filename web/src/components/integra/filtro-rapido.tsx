import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/cn";
import { Icono } from "./marca";

const plano = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Coincide si cada palabra de la búsqueda aparece en alguno de los textos, sin distinguir tildes ni mayúsculas. */
export function coincide(busqueda: string, ...textos: (string | null | undefined)[]) {
  const palabras = plano(busqueda).split(/\s+/).filter(Boolean);
  if (!palabras.length) return true;
  const fuente = plano(textos.filter(Boolean).join(" "));
  return palabras.every((p) => fuente.includes(p));
}

export function FiltroRapido({
  valor,
  onCambio,
  etiqueta = "Filtrar",
  placeholder = "Filtrar…",
  className,
}: {
  valor: string;
  onCambio: (v: string) => void;
  etiqueta?: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <InputGroup className={cn("w-full rounded-full sm:max-w-xs", className)}>
      <InputGroupAddon>
        <Icono nombre="search" className="text-[18px] text-on-surface-variant" />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        aria-label={etiqueta}
        placeholder={placeholder}
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && valor && (e.stopPropagation(), onCambio(""))}
      />
      {valor && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Limpiar filtro" onClick={() => onCambio("")}>
            <Icono nombre="close" className="text-[16px]" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
