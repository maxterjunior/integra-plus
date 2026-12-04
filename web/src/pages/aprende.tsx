import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Badge } from "@/components/ui/badge";
import { Encabezado, Icono, Pantalla, TituloPagina } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useCursos } from "@/lib/consultas";
import { fechaDeMarca, miles } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { Curso } from "@/lib/tipos";

/** Cursos y minicursos: completarlos da puntos de aprendizaje (regla DESARROLLO, con tope por mes). */
function CursosAprende() {
  const q = useCursos();
  const qc = useQueryClient();
  const completar = useMutation({
    mutationFn: (c: Curso) => api<{ puntos: number; motivo: string | null }>(`/cursos/${c.curso_id}/completar`, { method: "POST" }),
    onSuccess: (r, c) => {
      if (r.puntos > 0) toast.success(`+${r.puntos} puntos`, { description: `Completaste ${c.nombre}.` });
      else toast.info("Curso registrado", { description: r.motivo ?? undefined });
      qc.invalidateQueries({ queryKey: claves.cursos });
      qc.invalidateQueries({ queryKey: claves.puntos });
      qc.invalidateQueries({ queryKey: claves.resumenPremios });
    },
    onError: (e) => toast.error("No se pudo registrar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });
  if (q.isPending) return <Cargando bloques={2} />;
  if (q.isError) return <ErrorCarga error={q.error} reintentar={() => q.refetch()} />;
  const { regla, mes, cursos } = q.data;
  return (
    <section aria-labelledby="titulo-aprende" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="titulo-aprende" className="text-title-lg text-primary">Aprende y gana puntos</h2>
        <p className="text-body-sm text-on-surface-variant text-pretty">
          Minicurso +{regla.puntos_minicurso} pts, curso +{regla.puntos_curso} pts, hasta {regla.tope_mes} al mes. Este mes llevas {mes.cursos} (+{miles(mes.puntos_aprendizaje)} pts). Suman a tu nivel, no a tu meta.
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-3">
        {cursos.map((c) => (
          <li key={c.curso_id} className={cn("flex gap-3 rounded-[20px] border border-outline-variant/60 bg-surface-lowest p-3.5", c.completado_en && "opacity-80")}>
            <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-[14px]", c.tipo === "CURSO" ? "bg-tile-lavender text-primary" : "bg-tile-mint text-success")}>
              <Icono nombre={c.tipo === "CURSO" ? "school" : "play_lesson"} className="text-[22px]" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-label-lg text-on-surface">{c.nombre}</span>
              </div>
              <span className="text-label-sm text-on-surface-variant">
                {c.tipo === "CURSO" ? "Curso" : "Minicurso"} · {c.tema} · {c.minutos} min
              </span>
              {c.descripcion && <p className="text-body-sm text-on-surface-variant text-pretty">{c.descripcion}</p>}
              {c.completado_en ? (
                <Badge variant="success" size="sm" className="self-start rounded-full">
                  <Icono nombre="check" className="text-[12px]" />
                  Completado {fechaDeMarca(c.completado_en)}{c.puntos_ganados ? ` · +${c.puntos_ganados} pts` : " · sin puntos (tope)"}
                </Badge>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  roundness="full"
                  className="self-start"
                  loading={completar.isPending && completar.variables?.curso_id === c.curso_id}
                  onClick={() => completar.mutate(c)}
                >
                  Marcar como completado · +{c.puntos} pts
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-on-surface-variant text-pretty">
        En la demo marcas el curso tú; en producción el avance llegaría de la plataforma de cursos de la Caja.
      </p>
    </section>
  );
}

/** Aprende: cursos y minicursos que suman puntos de desarrollo (antes era una pestaña de Premios). */
export function Aprende() {
  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-4 px-page pt-2">
        <TituloPagina titulo="Aprende" subtitulo="Completa cursos y minicursos para sumar puntos y canjearlos en Premios." />
        <CursosAprende />
      </main>
    </Pantalla>
  );
}
