import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { Icono } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { NAV_GERENCIA, PantallaJefatura } from "@/components/integra/jefatura";
import { Campo, conValor, Version } from "@/components/integra/parametros";
import { EditorPerfilado, type ParametrosPerfil } from "@/components/integra/editor-perfilado";
import { toast } from "@/components/ui/toast";
import { api, ErrorApi } from "@/lib/api";
import { fechaDeMarca, miles } from "@/lib/formato";
import { cn } from "@/lib/utils";

/**
 * Mantenedor de parámetros de Gerencia. Cada pestaña edita un grupo de reglas versionadas (inc.regla_version):
 * guardar publica una versión nueva que se aplica al instante y queda en la bitácora.
 */

// ----------------------------------------------------------------------------- tipos (meta.get_parametros_metas)
interface ParamMiMeta {
  segura: { puntos: number };
  retadora: { puntos: number };
  ambiciosa: { puntos_extra: number; tramos: Record<string, number> };
  puntos_renovacion: number;
  puntos_nuevo: number;
  puntos_recuperado: number;
  monto_recuperado: number;
  [k: string]: unknown;
}
interface ParamDesarrollo {
  colaboracion: { puntos_util: number; tope_mes: number; tope_mismo_colega_mes: number };
  aprendizaje: { puntos_minicurso: number; puntos_curso: number; tope_mes: number };
}
interface Regla<P> {
  vigente: { id: number | null; version: number; parametros: P; aprobada_en: string | null; aprobada_por: string | null };
  versiones: { id: number; version: number; aprobada_en: string | null; aprobada_por: string | null }[];
}
interface ParametrosMetas {
  MI_META: Regla<ParamMiMeta>;
  DESARROLLO: Regla<ParamDesarrollo>;
}

type Codigo = keyof ParametrosMetas;

// ----------------------------------------------------------------------------- piezas
function Grupo({ icono, titulo, detalle, version, children }: { icono: string; titulo: string; detalle: string; version?: number; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-[24px] bg-surface-lowest p-4 shadow-[0_8px_20px_-4px_rgb(139_0_41/0.08)] md:p-5">
      <legend className="sr-only">{titulo}</legend>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[14px] bg-primary-container text-brand-red">
          <Icono nombre={icono} className="text-[22px]" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-title text-primary" aria-hidden="true">
            {titulo}
            <Version n={version || undefined} />
          </span>
          <span className="text-body-sm text-on-surface-variant text-pretty">{detalle}</span>
        </div>
      </div>
      {children}
    </fieldset>
  );
}

const pts = (n: number | null | undefined) => `${miles(n ?? 0)} pts`;

// ----------------------------------------------------------------------------- pestaña: metas
function EditorMetas({ datos }: { datos: ParametrosMetas }) {
  const qc = useQueryClient();
  const idMotivo = useId();
  const original = { MI_META: datos.MI_META.vigente.parametros, DESARROLLO: datos.DESARROLLO.vigente.parametros };
  const [meta, setMeta] = useState<ParamMiMeta>(original.MI_META);
  const [des, setDes] = useState<ParamDesarrollo>(original.DESARROLLO);
  const [motivo, setMotivo] = useState("");

  const actual = { MI_META: meta, DESARROLLO: des };
  const cambios = (Object.keys(actual) as Codigo[]).filter((c) => JSON.stringify(actual[c]) !== JSON.stringify(original[c]));
  const modificadas = (Object.keys(datos) as Codigo[]).filter((c) => datos[c].vigente.version > 1);
  const tramos = meta.ambiciosa?.tramos ?? {};

  const terminar = (texto: string) => {
    qc.invalidateQueries({ queryKey: ["parametros-metas"] });
    qc.invalidateQueries({ queryKey: ["simulacion"] });
    setMotivo("");
    toast.success(texto);
  };
  const fallo = (e: unknown) => toast.error("No se guardaron los parámetros", { description: e instanceof ErrorApi ? e.message : undefined });

  const guardar = useMutation({
    mutationFn: async () => {
      for (const codigo of cambios)
        await api(`/gerencia/parametros/metas/${codigo}`, { method: "PUT", body: { parametros: actual[codigo], motivo: motivo || undefined } });
    },
    onSuccess: () => terminar("Puntos actualizados: el simulador ya usa la versión nueva"),
    onError: fallo,
  });
  const restablecer = useMutation({
    mutationFn: async () => {
      for (const codigo of modificadas)
        await api(`/gerencia/parametros/metas/${codigo}`, { method: "PUT", body: { restablecer: true, motivo: "Restablecer valores iniciales" } });
    },
    onSuccess: () => terminar("Se restablecieron los valores iniciales"),
    onError: fallo,
  });
  const ocupado = guardar.isPending || restablecer.isPending;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (cambios.length) guardar.mutate();
  }

  const m = (ruta: string[]) => (x: number | null) => setMeta((p) => conValor(p, ruta, x));
  const d = (ruta: string[]) => (x: number | null) => setDes((p) => conValor(p, ruta, x));
  const ultimo = [datos.MI_META.vigente, datos.DESARROLLO.vigente]
    .filter((v) => v.aprobada_en && v.version > 1)
    .sort((a, b) => (b.aprobada_en ?? "").localeCompare(a.aprobada_en ?? ""))[0];

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <p className="text-body-sm text-on-surface-variant text-pretty">
        Cuántos puntos aporta cada criterio del simulador <strong className="font-semibold text-on-surface">Tu yo del futuro</strong> y de la liquidación. Los
        cambios se aplican al instante y quedan en la bitácora.
        {ultimo ? ` Último cambio: ${fechaDeMarca(ultimo.aprobada_en!)}${ultimo.aprobada_por ? `, por ${ultimo.aprobada_por}` : ""}.` : ""}
      </p>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Grupo icono="flag" titulo="Por cumplir la meta" detalle="Una vez por ciclo, al cierre. El piso no puede dar más que la Segura." version={datos.MI_META.vigente.version}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Campo etiqueta="Llegar al piso de la Segura" valor={meta.segura?.puntos ?? null} onCambio={m(["segura", "puntos"])} paso="1" sufijo="pts" />
            <Campo etiqueta="Cumplir la Segura" valor={meta.retadora?.puntos ?? null} onCambio={m(["retadora", "puntos"])} paso="1" sufijo="pts" />
            <Campo etiqueta="Extra al 100 % de la Retadora" valor={meta.ambiciosa?.puntos_extra ?? null} onCambio={m(["ambiciosa", "puntos_extra"])} paso="1" sufijo="pts" />
          </div>
          {Object.keys(tramos).length > 0 && (
            <p className="text-label-sm text-on-surface-variant tabular-nums">
              El extra se paga por tramo:{" "}
              {Object.entries(tramos)
                .map(([t, f]) => `${t.replace("T", "")} % → ${pts(Math.round((meta.ambiciosa?.puntos_extra ?? 0) * f))}`)
                .join(" · ")}
            </p>
          )}
        </Grupo>

        <Grupo
          icono="handshake"
          titulo="Por cada cliente gestionado"
          detalle="Se suman a los de la meta por cada operación. Se retienen si hay una alerta de calidad o la mora supera el máximo (RN-07)."
          version={datos.MI_META.vigente.version}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Campo etiqueta="Renovación" valor={meta.puntos_renovacion ?? null} onCambio={m(["puntos_renovacion"])} paso="1" sufijo="pts" />
            <Campo etiqueta="Nuevo desembolso" valor={meta.puntos_nuevo ?? null} onCambio={m(["puntos_nuevo"])} paso="1" sufijo="pts" />
            <Campo etiqueta="Cliente recuperado" valor={meta.puntos_recuperado ?? null} onCambio={m(["puntos_recuperado"])} paso="1" sufijo="pts" />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Campo etiqueta="Monto promedio del recuperado" valor={meta.monto_recuperado ?? null} onCambio={m(["monto_recuperado"])} paso="100" moneda />
            <p className="self-center text-label-sm text-on-surface-variant text-pretty sm:col-span-2">
              Lo que suma a la colocación cada cliente recuperado. Renovaciones y nuevos usan el promedio de los últimos 6 meses de cada analista.
            </p>
          </div>
        </Grupo>

        <Grupo
          icono="diversity_3"
          titulo="Por colaborar"
          detalle="Cuando a un colega le sirvió una respuesta en el buzón de dudas. Suma puntos y nivel, no monto ni bono."
          version={datos.DESARROLLO.vigente.version}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Campo etiqueta="Colega que ayudaste" valor={des.colaboracion?.puntos_util ?? null} onCambio={d(["colaboracion", "puntos_util"])} paso="1" sufijo="pts" />
            <Campo etiqueta="Tope al mes" valor={des.colaboracion?.tope_mes ?? null} max={100} onCambio={d(["colaboracion", "tope_mes"])} paso="1" sufijo="veces" />
            <Campo etiqueta="Tope por colega al mes" valor={des.colaboracion?.tope_mismo_colega_mes ?? null} max={100} onCambio={d(["colaboracion", "tope_mismo_colega_mes"])} paso="1" sufijo="veces" />
          </div>
        </Grupo>

        <Grupo icono="school" titulo="Por aprender" detalle="Cursos y minicursos completados. El tope del mes es compartido entre ambos." version={datos.DESARROLLO.vigente.version}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Campo etiqueta="Minicurso" valor={des.aprendizaje?.puntos_minicurso ?? null} onCambio={d(["aprendizaje", "puntos_minicurso"])} paso="1" sufijo="pts" />
            <Campo etiqueta="Curso" valor={des.aprendizaje?.puntos_curso ?? null} onCambio={d(["aprendizaje", "puntos_curso"])} paso="1" sufijo="pts" />
            <Campo etiqueta="Tope al mes" valor={des.aprendizaje?.tope_mes ?? null} max={100} onCambio={d(["aprendizaje", "tope_mes"])} paso="1" sufijo="cursos" />
          </div>
        </Grupo>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={idMotivo} className="text-label-sm text-on-surface-variant">
          Motivo del cambio (opcional)
        </label>
        <input
          id={idMotivo}
          value={motivo}
          maxLength={500}
          onChange={(e) => setMotivo(e.target.value)}
          className="h-10 rounded-[12px] border border-outline-variant bg-surface-lowest px-3 text-body outline-none focus:border-primary"
        />
      </div>

      <footer className="sticky bottom-0 z-10 -mx-1 flex items-center justify-between gap-2 rounded-[20px] border border-outline-variant bg-surface-lowest px-4 py-3 shadow-card">
        <button
          type="button"
          disabled={!modificadas.length || ocupado}
          onClick={() => restablecer.mutate()}
          className="rounded-full px-3 py-2.5 text-label-lg text-primary hover:bg-primary-container disabled:opacity-40 sm:px-4"
        >
          Restablecer<span className="hidden sm:inline"> valores iniciales</span>
        </button>
        <span className="flex items-center gap-3">
          <span className="hidden text-label-sm text-on-surface-variant sm:inline" aria-live="polite">
            {cambios.length ? "Hay cambios sin guardar" : "Sin cambios"}
          </span>
          <button type="submit" disabled={!cambios.length || ocupado} className="rounded-full bg-primary px-5 py-2.5 text-label-lg text-white hover:bg-brand-red disabled:opacity-40">
            {guardar.isPending ? "Guardando…" : "Guardar y aplicar"}
          </button>
        </span>
      </footer>
    </form>
  );
}

function PestanaMetas() {
  const q = useQuery({ queryKey: ["parametros-metas"], queryFn: () => api<ParametrosMetas>("/gerencia/parametros/metas") });
  if (q.isPending) return <Cargando bloques={2} />;
  if (q.isError) return <ErrorCarga error={q.error} reintentar={() => q.refetch()} />;
  // al publicar una versión nueva el formulario se reinicia con lo guardado
  return <EditorMetas key={`${q.data.MI_META.vigente.id}-${q.data.DESARROLLO.vigente.id}`} datos={q.data} />;
}

// ----------------------------------------------------------------------------- pestaña: perfilado
function PestanaPerfilado() {
  const idTitulo = useId();
  const q = useQuery({ queryKey: ["perfil-parametros"], queryFn: () => api<ParametrosPerfil>("/perfil/parametros") });
  if (q.isPending) return <Cargando bloques={2} />;
  if (q.isError) return <ErrorCarga error={q.error} reintentar={() => q.refetch()} />;
  return <EditorPerfilado key={JSON.stringify(Object.values(q.data).map((p) => p.vigente.id))} parametros={q.data} tituloId={idTitulo} />;
}

// ----------------------------------------------------------------------------- página
/** Pestañas del mantenedor: cada grupo de parámetros nuevo se agrega aquí. */
const PESTANAS = [
  { v: "metas", texto: "Metas", icono: "flag", panel: PestanaMetas },
  { v: "perfilado", texto: "Perfilado", icono: "person_search", panel: PestanaPerfilado },
] as const;

export function ParametrosGerencia() {
  const [params, setParams] = useSearchParams();
  const activa = PESTANAS.find((p) => p.v === params.get("tab")) ?? PESTANAS[0];
  const Panel = activa.panel;

  return (
    <PantallaJefatura items={NAV_GERENCIA} rol="Gerencia" vista="Vista de gerencia">
      <section className="flex flex-col gap-1">
        <h1 className="font-display text-headline text-primary">Parámetros</h1>
        <p className="text-body-sm text-on-surface-variant">Reglas que Gerencia ajusta sin pasar por sistemas. Cada cambio es una versión nueva.</p>
      </section>
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Grupo de parámetros">
        {PESTANAS.map((p) => (
          <button
            key={p.v}
            type="button"
            role="tab"
            aria-selected={p.v === activa.v}
            onClick={() => setParams({ tab: p.v }, { replace: true })}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-label transition-colors",
              p.v === activa.v ? "bg-primary text-white" : "border border-outline-variant bg-surface-lowest text-on-surface hover:bg-primary-container",
            )}
          >
            <Icono nombre={p.icono} className="text-[18px]" />
            {p.texto}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={activa.texto}>
        <Panel />
      </div>
    </PantallaJefatura>
  );
}
