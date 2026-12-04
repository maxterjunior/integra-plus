import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { Icono } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { NAV_GERENCIA, PantallaJefatura } from "@/components/integra/jefatura";
import { Campo, conValor, Version } from "@/components/integra/parametros";
import { EditorPerfilado, type ParametrosPerfil } from "@/components/integra/editor-perfilado";
import { toast } from "@/components/ui/toast";
import { Checkbox } from "@/components/ui/checkbox";
import { api, ErrorApi } from "@/lib/api";
import { claves } from "@/lib/consultas";
import type { ParamContexto } from "@/lib/tipos";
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

// ----------------------------------------------------------------------------- pestaña: contexto (meta.get_parametros_contexto)
interface ParametrosContexto {
  vigente: Regla<ParamContexto>["vigente"];
  versiones: Regla<ParamContexto>["versiones"];
  por_defecto: ParamContexto;
}

function Texto({ etiqueta, valor, onCambio, max, min = 0, lineas = 1, ayuda }: {
  etiqueta: string;
  valor: string;
  onCambio: (v: string) => void;
  max: number;
  min?: number;
  lineas?: number;
  ayuda?: string;
}) {
  const id = useId();
  const clase =
    "w-full rounded-[12px] border border-outline-variant bg-surface-lowest px-3 text-body outline-none focus:border-primary user-invalid:border-brand-red";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="flex justify-between gap-2 text-label-sm text-on-surface-variant">
        {etiqueta}
        <span className="tabular-nums" aria-hidden="true">
          {valor.length}/{max}
        </span>
      </label>
      {lineas > 1 ? (
        <textarea id={id} value={valor} rows={lineas} minLength={min} maxLength={max} required={min > 0} onChange={(e) => onCambio(e.target.value)} className={cn(clase, "py-2")} />
      ) : (
        <input id={id} value={valor} minLength={min} maxLength={max} required={min > 0} onChange={(e) => onCambio(e.target.value)} className={cn(clase, "h-10")} />
      )}
      {ayuda && <span className="text-label-sm text-on-surface-variant">{ayuda}</span>}
    </div>
  );
}

function EditorContexto({ datos }: { datos: ParametrosContexto }) {
  const qc = useQueryClient();
  const idMotivo = useId();
  const original = datos.vigente.parametros;
  const [c, setC] = useState<ParamContexto>(original);
  const [motivo, setMotivo] = useState("");
  const hayCambios = JSON.stringify(c) !== JSON.stringify(original);
  const esDefecto = JSON.stringify(original) === JSON.stringify(datos.por_defecto);
  const ninguna = !c.mostrar.evento && !c.mostrar.condiciones && !c.mostrar.criterios;
  const sinFilas = c.mostrar.condiciones && !c.condiciones.evento && !c.condiciones.cierre && !c.condiciones.mora;

  const terminar = (texto: string) => {
    qc.invalidateQueries({ queryKey: ["parametros-contexto"] });
    qc.invalidateQueries({ queryKey: claves.miMeta });
    setMotivo("");
    toast.success(texto);
  };
  const fallo = (e: unknown) => toast.error("No se guardó el contexto", { description: e instanceof ErrorApi ? e.message : undefined });
  const guardar = useMutation({
    mutationFn: () => api("/gerencia/parametros/contexto", { method: "PUT", body: { parametros: c, motivo: motivo || undefined } }),
    onSuccess: () => terminar("Contexto actualizado: los analistas ya ven la versión nueva"),
    onError: fallo,
  });
  const restablecer = useMutation({
    mutationFn: () => api("/gerencia/parametros/contexto", { method: "PUT", body: { restablecer: true, motivo: "Restablecer valores iniciales" } }),
    onSuccess: () => terminar("Se restablecieron los valores iniciales"),
    onError: fallo,
  });
  const ocupado = guardar.isPending || restablecer.isPending;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (hayCambios && !ninguna && !sinFilas) guardar.mutate();
  }

  const t = (ruta: string[]) => (x: string) => setC((p) => conValor(p, ruta, x));
  const b = (ruta: string[]) => (x: boolean) => setC((p) => conValor(p, ruta, x));
  const v = datos.vigente;

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <p className="text-body-sm text-on-surface-variant text-pretty">
        Qué ve el analista en la pestaña <strong className="font-semibold text-on-surface">Contexto</strong> de Metas. Los eventos, la mora máxima y los
        factores de la meta vienen de Coyuntura y del perfilado; aquí decides qué se muestra y con qué textos.
        {v.aprobada_en && v.version > 0 ? ` Último cambio: ${fechaDeMarca(v.aprobada_en)}${v.aprobada_por ? `, por ${v.aprobada_por}` : ""}.` : ""}
      </p>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Grupo icono="title" titulo="Encabezado" detalle="Lo primero que lee el analista al abrir la pestaña." version={v.version}>
          <Texto etiqueta="Título" valor={c.titulo} onCambio={t(["titulo"])} min={3} max={80} />
          <Texto etiqueta="Bajada" valor={c.subtitulo} onCambio={t(["subtitulo"])} max={200} lineas={2} ayuda="Déjala vacía para no mostrarla." />
        </Grupo>

        <Grupo icono="thunderstorm" titulo="Realidad nacional" detalle="Tarjeta con el evento de coyuntura de la agencia, si hay uno en curso." version={v.version}>
          <Checkbox variant="card" label="Mostrar la tarjeta del evento" checked={c.mostrar.evento} onCheckedChange={b(["mostrar", "evento"])} />
          <Texto etiqueta="Mensaje cuando no hay eventos" valor={c.texto_sin_evento} onCambio={t(["texto_sin_evento"])} min={3} max={300} lineas={2} />
        </Grupo>

        <Grupo icono="event_note" titulo="Condiciones del periodo" detalle="Filas con el estado del evento, el cierre del ciclo y la mora máxima." version={v.version}>
          <Checkbox variant="card" label="Mostrar las condiciones del periodo" checked={c.mostrar.condiciones} onCheckedChange={b(["mostrar", "condiciones"])} />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Checkbox label="Evento climático" disabled={!c.mostrar.condiciones} checked={c.condiciones.evento} onCheckedChange={b(["condiciones", "evento"])} />
            <Checkbox label="Cierre del ciclo" disabled={!c.mostrar.condiciones} checked={c.condiciones.cierre} onCheckedChange={b(["condiciones", "cierre"])} />
            <Checkbox label="Mora máxima" disabled={!c.mostrar.condiciones} checked={c.condiciones.mora} onCheckedChange={b(["condiciones", "mora"])} />
          </div>
          {sinFilas && <p className="text-label-sm text-brand-red">Deja al menos una fila visible o desactiva la sección.</p>}
        </Grupo>

        <Grupo icono="checklist" titulo="Criterios de la meta" detalle="Los factores que más pesaron al calcular la meta Segura, de mayor a menor." version={v.version}>
          <Checkbox variant="card" label="Mostrar los criterios" checked={c.mostrar.criterios} onCheckedChange={b(["mostrar", "criterios"])} />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Campo
              etiqueta="Factores a mostrar"
              valor={c.criterios.max_factores}
              min={1}
              max={10}
              paso="1"
              sufijo="máx."
              onCambio={(x) => setC((p) => conValor(p, ["criterios", "max_factores"], x))}
            />
            <Checkbox
              label="Fila de realidad nacional"
              description="Si el evento ya ajustó la meta de la agencia"
              disabled={!c.mostrar.criterios}
              checked={c.criterios.realidad_nacional}
              onCheckedChange={b(["criterios", "realidad_nacional"])}
            />
          </div>
          <Checkbox label="Mostrar la nota al pie" disabled={!c.mostrar.criterios} checked={c.mostrar.nota} onCheckedChange={b(["mostrar", "nota"])} />
          <Texto etiqueta="Nota al pie" valor={c.nota_criterios} onCambio={t(["nota_criterios"])} max={400} lineas={3} ayuda="Encierra entre **dobles asteriscos** lo que va en negrita." />
        </Grupo>
      </div>
      {ninguna && <p className="text-label-sm text-brand-red">Deja visible al menos una sección.</p>}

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
          disabled={esDefecto || ocupado}
          onClick={() => restablecer.mutate()}
          className="rounded-full px-3 py-2.5 text-label-lg text-primary hover:bg-primary-container disabled:opacity-40 sm:px-4"
        >
          Restablecer<span className="hidden sm:inline"> valores iniciales</span>
        </button>
        <span className="flex items-center gap-3">
          <span className="hidden text-label-sm text-on-surface-variant sm:inline" aria-live="polite">
            {hayCambios ? "Hay cambios sin guardar" : "Sin cambios"}
          </span>
          <button
            type="submit"
            disabled={!hayCambios || ninguna || sinFilas || ocupado}
            className="rounded-full bg-primary px-5 py-2.5 text-label-lg text-white hover:bg-brand-red disabled:opacity-40"
          >
            {guardar.isPending ? "Guardando…" : "Guardar y aplicar"}
          </button>
        </span>
      </footer>
    </form>
  );
}

function PestanaContexto() {
  const q = useQuery({ queryKey: ["parametros-contexto"], queryFn: () => api<ParametrosContexto>("/gerencia/parametros/contexto") });
  if (q.isPending) return <Cargando bloques={2} />;
  if (q.isError) return <ErrorCarga error={q.error} reintentar={() => q.refetch()} />;
  return <EditorContexto key={q.data.vigente.id ?? 0} datos={q.data} />;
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
  { v: "contexto", texto: "Contexto", icono: "public", panel: PestanaContexto },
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
