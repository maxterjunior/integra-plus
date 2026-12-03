import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Icono } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { VistaInformeJefatura, type ContenidoInforme } from "@/components/integra/informe";
import { CabeceraJefatura, EtiquetaIa, Ficha, Panel, PantallaJefatura } from "@/components/integra/jefatura";
import { api, ErrorApi } from "@/lib/api";
import { mesDe, primerNombre, soles } from "@/lib/formato";
import { useSesion } from "@/lib/sesion";
import { cn } from "@/lib/utils";

interface FilaInforme {
  informe_id: string;
  analista: string;
  periodo_id: number;
  estado: string;
  version: number | null;
  origen: string | null;
  cifras_total: number | null;
  cifras_ok: number | null;
}

interface Detalle {
  informe_id: string;
  analista: string;
  periodo_id: number;
  estado: string;
  aprobado_por: string | null;
  tabla_entrada: Record<string, unknown>;
  versiones: {
    version: number;
    origen: string;
    contenido: ContenidoInforme;
    cifras_total: number;
    cifras_ok: number;
    terminos_prohibidos: string[] | null;
    creado_en: string;
    autor: string | null;
  }[];
  cifras: { orden: number; texto_cifra: string; indicador_id: string | null; valor_tabla: number | null; coincide: boolean }[];
}

const ESTADO: Record<string, { texto: string; variante: "secondary" | "warning" | "success" | "default" }> = {
  BORRADOR: { texto: "Borrador", variante: "secondary" },
  EN_REVISION: { texto: "En revisión", variante: "warning" },
  APROBADO: { texto: "Aprobado", variante: "default" },
  PUBLICADO: { texto: "Publicado", variante: "success" },
};

const ORIGEN: Record<string, string> = { LLM: "IA", EDICION_HUMANA: "Edición", PLANTILLA_REGLAS: "Plantilla" };

const mesAnio = (p: number) => `${mesDe(p)} ${Math.floor(p / 100)}`;
const dec = (n: number, d = 1) => (Number.isInteger(n) ? String(n) : n.toFixed(d).replace(".", ","));
const conSigno = (n: number, sufijo = "") => `${n > 0 ? "+" : n < 0 ? "−" : ""}${dec(Math.abs(n))}${sufijo}`;

export function Equipo() {
  const { usuario } = useSesion();
  const [filtro, setFiltro] = useState("pendientes");
  const q = useQuery({ queryKey: ["informes-equipo"], queryFn: () => api<FilaInforme[]>("/informes") });
  const lista = (q.data ?? []).filter((i) => (filtro === "pendientes" ? ["BORRADOR", "EN_REVISION", "APROBADO"].includes(i.estado) : i.estado === "PUBLICADO"));

  return (
    <PantallaJefatura>
      <CabeceraJefatura
        titulo="Informes del equipo"
        subtitulo={`Hola, ${usuario ? primerNombre(usuario.nombre) : ""}. La IA convierte los indicadores del mes en un informe en texto; tú lo revisas, lo apruebas y lo compartes con cada analista.`}
      />
      <Tabs value={filtro} onValueChange={setFiltro} variant="segment" className="md:max-w-sm">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="pendientes">Por revisar</TabsTrigger>
          <TabsTrigger value="publicados">Publicados</TabsTrigger>
        </TabsList>
      </Tabs>
      {q.isPending ? (
        <Cargando />
      ) : q.isError ? (
        <ErrorCarga error={q.error} reintentar={() => q.refetch()} />
      ) : lista.length === 0 ? (
        <Vacio titulo="Nada por aquí" texto={filtro === "pendientes" ? "No hay informes pendientes de revisión." : "Aún no hay informes publicados."} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {lista.map((i) => {
            const ok = (i.cifras_total ?? 0) > 0 && i.cifras_ok === i.cifras_total;
            return (
              <li key={i.informe_id}>
                <Link
                  to={`/equipo/informes/${i.informe_id}`}
                  className="flex h-full items-center gap-3 rounded-[22px] border border-outline-variant bg-surface-lowest p-4 transition-colors hover:border-ambiciosa/50 hover:bg-surface-low"
                >
                  <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-[14px]", i.origen === "LLM" ? "bg-ambiciosa-container text-ambiciosa" : "bg-primary-container text-primary")}>
                    <Icono nombre={i.origen === "LLM" ? "auto_awesome" : "description"} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-title text-on-surface">{i.analista}</span>
                    <span className="flex flex-wrap items-center gap-x-1 text-body-sm text-on-surface-variant first-letter:uppercase">
                      <span>
                        {mesAnio(i.periodo_id)} · v{i.version ?? 0} {i.origen ? `(${ORIGEN[i.origen] ?? i.origen})` : ""} ·
                      </span>
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Icono nombre={ok ? "check" : "warning"} className={cn("text-[14px]", ok ? "text-success" : "text-retadora")} />
                        {i.cifras_ok ?? 0}/{i.cifras_total ?? 0} cifras
                      </span>
                    </span>
                  </span>
                  <Badge size="sm" variant={ESTADO[i.estado]?.variante ?? "secondary"} className="shrink-0 rounded-full">
                    {ESTADO[i.estado]?.texto ?? i.estado}
                  </Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </PantallaJefatura>
  );
}

/** Filas de la tabla de entrada (inf.crear_informe: T1..T11 más campos auxiliares con "_"). */
function indicadores(tabla: Record<string, unknown>) {
  const v = new Map<string, number>();
  for (const x of Object.values(tabla)) if (Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number") v.set(x[0], x[1]);
  const g = (k: string) => v.get(k);
  const aux = (k: string) => (typeof tabla[k] === "number" ? (tabla[k] as number) : undefined);
  const filas: { nombre: string; valor: string; ref: string; lectura: string }[] = [];
  const col = g("COLOCACION"), meta = g("META_RETADORA"), cumpl = g("CUMPLIMIENTO");
  if (col !== undefined) filas.push({ nombre: "Colocación neta", valor: soles(col), ref: meta !== undefined ? soles(meta) : "—", lectura: cumpl !== undefined ? `${dec(cumpl)}%` : "—" });
  const mora = g("MORA_30"), moraAnt = g("MORA_30_ANT");
  if (mora !== undefined) filas.push({ nombre: "Mora mayor a 30 días", valor: `${dec(mora)}%`, ref: moraAnt !== undefined ? `antes ${dec(moraAnt)}%` : "—", lectura: moraAnt !== undefined ? conSigno(mora - moraAnt, " pp") : "—" });
  const ren = g("RENOVACIONES"), renov = g("RENOVABLES");
  if (ren !== undefined) filas.push({ nombre: "Renovaciones", valor: renov ? `${ren} de ${renov}` : String(ren), ref: "—", lectura: renov ? `${Math.round((ren / renov) * 100)}%` : "—" });
  const nuevos = g("CLIENTES_NUEVOS");
  if (nuevos !== undefined) filas.push({ nombre: "Clientes nuevos", valor: String(nuevos), ref: "—", lectura: "—" });
  const dev = g("TASA_DEVOLUCION"), devAnt = g("TASA_DEVOLUCION_ANT");
  if (dev !== undefined) filas.push({ nombre: "Expedientes devueltos", valor: `${dec(dev)}%`, ref: devAnt !== undefined ? `antes ${dec(devAnt)}%` : "—", lectura: devAnt !== undefined ? conSigno(dev - devAnt, " pp") : "—" });
  const sat = g("SATISFACCION"), satAg = aux("_agencia_satisfaccion");
  if (sat !== undefined) filas.push({ nombre: "Satisfacción del cliente", valor: `${dec(sat)} / 5`, ref: satAg !== undefined ? `${dec(satAg)} agencia` : "—", lectura: satAg !== undefined ? conSigno(Math.round((sat - satAg) * 10) / 10) : "—" });
  const cap = aux("_capsulas"), prac = aux("_practicas");
  if (cap !== undefined || prac !== undefined) filas.push({ nombre: "Cápsulas y prácticas", valor: `${cap ?? 0} y ${prac ?? 0}`, ref: "—", lectura: "—" });
  return filas;
}

function Control({ estado, texto, valor }: { estado: "ok" | "mal" | "pendiente"; texto: string; valor: string }) {
  return (
    <li className="flex items-center gap-2.5 text-body">
      <Icono
        nombre={estado === "ok" ? "check" : estado === "mal" ? "close" : "warning"}
        className={cn("text-[20px]", estado === "ok" ? "text-success" : estado === "mal" ? "text-brand-red" : "text-retadora")}
      />
      <span className="flex-1 text-on-surface">{texto}</span>
      <span className={cn("text-label-lg tabular-nums", estado === "ok" ? "text-on-surface" : estado === "mal" ? "text-brand-red" : "text-retadora")}>{valor}</span>
    </li>
  );
}

const aLineas = (xs: string[]) => xs.join("\n");
const deLineas = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function InformeEquipo() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["informe", id], queryFn: () => api<Detalle>(`/informes/${id}`) });
  const ia = useQuery({ queryKey: ["ia"], queryFn: () => api<{ disponible: boolean }>("/informes/ia") });
  const [verVersion, setVerVersion] = useState<number | null>(null);
  const [edicion, setEdicion] = useState<{ resumen: string; fortalezas: string; para_atender: string; sugerencias: string; satisfaccion: string } | null>(null);

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ["informe", id] });
    qc.invalidateQueries({ queryKey: ["informes-equipo"] });
  };
  const err = (titulo: string) => (e: unknown) => toast.error(titulo, { description: e instanceof ErrorApi ? e.message : undefined });

  const generar = useMutation({
    mutationFn: () => api<{ version: number; aprobable: boolean; intentos: number; verificacion: { ok: number; total: number } }>(`/informes/${id}/generar`, { method: "POST" }),
    onSuccess: (r) => {
      setVerVersion(null);
      setEdicion(null);
      refrescar();
      (r.aprobable ? toast.success : toast.warning)(`Borrador ${r.version} generado`, {
        description: `${r.verificacion.ok} de ${r.verificacion.total} cifras verificadas${r.intentos > 1 ? " (la IA corrigió su primer intento)" : ""}.`,
      });
    },
    onError: err("No se pudo generar el borrador"),
  });
  const guardar = useMutation({
    mutationFn: (contenido: ContenidoInforme) => api<{ version: number }>(`/informes/${id}/versiones`, { method: "POST", body: { contenido } }),
    onSuccess: () => (setVerVersion(null), setEdicion(null), refrescar(), toast.success("Edición guardada", { description: "Se verificaron de nuevo las cifras." })),
    onError: err("No se pudo guardar la edición"),
  });
  const aprobarYCompartir = useMutation({
    mutationFn: async (aprobar: boolean) => {
      if (aprobar) await api(`/informes/${id}/aprobar`, { method: "POST" });
      await api(`/informes/${id}/publicar`, { method: "POST" });
    },
    onSuccess: () => (refrescar(), toast.success("Informe compartido", { description: "El analista ya lo ve en su app." })),
    onError: (e) => (refrescar(), err("No se pudo aprobar y compartir")(e)),
  });

  const d = q.data;
  const ultima = d?.versiones.at(-1);
  const v = d?.versiones.find((x) => x.version === (verVersion ?? ultima?.version)) ?? ultima;
  const esUltima = v?.version === ultima?.version;
  const verificadas = useMemo(() => {
    if (!d || !esUltima) return undefined;
    // el verificador guarda la cifra tal como se escribió ("S/ 104.200", "4,3%"); la vista la busca por ese texto
    return new Map(d.cifras.map((c) => [c.texto_cifra, c.coincide]));
  }, [d, esUltima]);
  const filas = useMemo(() => (d ? indicadores(d.tabla_entrada) : []), [d]);
  const editable = !!d && ["BORRADOR", "EN_REVISION"].includes(d.estado);
  const cifrasOk = !!ultima && ultima.cifras_total > 0 && ultima.cifras_ok === ultima.cifras_total;
  const lenguajeOk = !ultima?.terminos_prohibidos?.length;
  const aprobable = cifrasOk && lenguajeOk;
  const nombre = d ? primerNombre(d.analista) : "el analista";

  const empezarEdicion = () => {
    if (!v) return;
    setVerVersion(null);
    const c = (ultima ?? v).contenido;
    setEdicion({ resumen: c.resumen, fortalezas: aLineas(c.fortalezas), para_atender: aLineas(c.para_atender), sugerencias: aLineas(c.sugerencias), satisfaccion: c.satisfaccion ?? "" });
  };

  const etiquetaOrigen = v?.origen === "LLM" ? "Borrador generado con IA" : v?.origen === "EDICION_HUMANA" ? "Borrador editado por jefatura" : "Borrador de plantilla";

  return (
    <PantallaJefatura>
      <CabeceraJefatura
        antes={
          <Link
            to="/equipo/informes"
            aria-label="Volver a informes"
            className="mt-1 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-container text-primary hover:bg-outline-variant"
          >
            <Icono nombre="arrow_back" />
          </Link>
        }
        titulo={d ? `Informe de desempeño · ${d.analista.split(" ").slice(0, 2).join(" ")}` : "Informe de desempeño"}
        subtitulo={`La IA convierte la tabla de indicadores en un informe en texto. Tú lo revisas, lo editas y lo apruebas antes de que ${nombre} lo vea.`}
        fichas={
          d && (
            <>
              <Ficha className="first-letter:uppercase">{mesAnio(d.periodo_id)}</Ficha>
              <Ficha>{editable ? `Borrador ${ultima?.version ?? 1}` : (ESTADO[d.estado]?.texto ?? d.estado)}</Ficha>
            </>
          )
        }
      />

      {q.isPending ? (
        <Cargando />
      ) : q.isError || !d ? (
        <ErrorCarga error={q.error} reintentar={() => q.refetch()} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="flex min-w-0 flex-col gap-5">
            <Panel>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-title-lg text-on-surface">Indicadores de entrada</h2>
                <span className="rounded-[10px] bg-success-container px-2.5 py-1 text-label text-on-success-container">Fuente: core e Integra+</span>
              </div>
              <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
                <table className="w-full min-w-[420px] border-collapse text-body">
                  <thead>
                    <tr className="border-b border-outline-variant text-label-sm tracking-wider text-on-surface-variant uppercase">
                      <th className="py-2 pr-3 text-left font-semibold">Indicador</th>
                      <th className="py-2 pr-3 text-right font-semibold">{nombre}</th>
                      <th className="py-2 pr-3 text-right font-semibold">Referencia</th>
                      <th className="py-2 text-right font-semibold">Lectura</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filas.map((f) => (
                      <tr key={f.nombre} className="border-b border-outline-variant/70 last:border-0">
                        <td className="py-2.5 pr-3 text-on-surface">{f.nombre}</td>
                        <td className="py-2.5 pr-3 text-right font-semibold whitespace-nowrap tabular-nums">{f.valor}</td>
                        <td className="py-2.5 pr-3 text-right whitespace-nowrap text-on-surface-variant tabular-nums">{f.ref}</td>
                        <td className="py-2.5 text-right whitespace-nowrap tabular-nums">{f.lectura}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            {ultima && (
              <Panel className="gap-3">
                <h2 className="text-title-lg text-on-surface">Controles antes de mostrarlo</h2>
                <ul className="flex flex-col gap-2">
                  <Control estado={cifrasOk ? "ok" : "mal"} texto="Cifras del texto que coinciden con la tabla" valor={`${ultima.cifras_ok} de ${ultima.cifras_total}`} />
                  <Control estado={lenguajeOk ? "ok" : "mal"} texto="Sin juicios sobre la persona, solo sobre resultados" valor={lenguajeOk ? "OK" : ultima.terminos_prohibidos!.join(", ")} />
                  <Control
                    estado={editable ? "pendiente" : "ok"}
                    texto={editable ? "Revisión humana pendiente" : "Revisado y aprobado"}
                    valor={editable ? "Tú" : (d.aprobado_por ?? "OK")}
                  />
                </ul>
                {d.cifras.length > 0 && (
                  <details className="rounded-[14px] bg-surface-low px-3 py-2">
                    <summary className="cursor-pointer text-label-lg text-primary">Detalle del verificador</summary>
                    <ul className="mt-2 flex flex-col gap-1.5">
                      {d.cifras.map((c) => (
                        <li key={c.orden} className="flex items-center justify-between gap-2 text-body-sm">
                          <span className="flex items-center gap-1.5">
                            <Icono nombre={c.coincide ? "check_circle" : "cancel"} relleno className={cn("text-[16px]", c.coincide ? "text-success" : "text-brand-red")} />
                            {c.texto_cifra}
                          </span>
                          <span className="text-on-surface-variant tabular-nums">
                            {c.indicador_id ?? "tabla"} = {c.valor_tabla ?? "—"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </Panel>
            )}
          </div>

          <Panel tono="ia" className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <EtiquetaIa>{edicion ? "Editando el borrador" : etiquetaOrigen}</EtiquetaIa>
              <span className="text-label-lg text-on-surface-variant">{editable ? "Requiere tu aprobación" : d.estado === "APROBADO" ? "Aprobado, falta compartir" : "Compartido con el analista"}</span>
            </div>

            {d.versiones.length > 1 && !edicion && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Versiones">
                {d.versiones.map((x) => (
                  <button
                    key={x.version}
                    type="button"
                    role="tab"
                    aria-selected={x.version === v?.version}
                    onClick={() => setVerVersion(x.version)}
                    className={cn(
                      "rounded-full px-3 py-1 text-label transition-colors",
                      x.version === v?.version ? "bg-ambiciosa text-white" : "border border-outline-variant bg-surface-lowest text-on-surface hover:bg-ambiciosa-container",
                    )}
                  >
                    v{x.version} · {ORIGEN[x.origen] ?? x.origen}
                  </button>
                ))}
              </div>
            )}

            {edicion ? (
              <div className="flex flex-col gap-3">
                <p className="rounded-[12px] bg-ambiciosa-container/60 px-3 py-2 text-body-sm text-on-ambiciosa-container">
                  Mantén la referencia de cada cifra, por ejemplo <code>S/ 104.200 [T1]</code>: al guardar se verifica de nuevo contra la tabla. En las listas, una idea por línea.
                </p>
                {(
                  [
                    ["resumen", "Resumen", 4],
                    ["fortalezas", "Fortalezas", 4],
                    ["para_atender", "Para atender", 3],
                    ["sugerencias", "Sugerencias de desarrollo", 3],
                    ["satisfaccion", "Sus clientes", 2],
                  ] as const
                ).map(([k, titulo, filasTxt]) => (
                  <label key={k} className="flex flex-col gap-1.5">
                    <span className="text-label-lg tracking-wider text-ambiciosa uppercase">{titulo}</span>
                    <Textarea rows={filasTxt} autoGrow value={edicion[k]} onChange={(e) => setEdicion({ ...edicion, [k]: e.target.value })} />
                  </label>
                ))}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" roundness="full" size="lg" onClick={() => setEdicion(null)}>
                    Cancelar
                  </Button>
                  <Button
                    roundness="full"
                    size="lg"
                    loading={guardar.isPending}
                    disabled={!edicion.resumen.trim()}
                    onClick={() =>
                      guardar.mutate({
                        resumen: edicion.resumen.trim(),
                        fortalezas: deLineas(edicion.fortalezas),
                        para_atender: deLineas(edicion.para_atender),
                        sugerencias: deLineas(edicion.sugerencias),
                        ...(edicion.satisfaccion.trim() ? { satisfaccion: edicion.satisfaccion.trim() } : {}),
                      })
                    }
                  >
                    Guardar edición
                  </Button>
                </div>
              </div>
            ) : (
              v && (
                <>
                  {!esUltima && <p className="text-body-sm text-on-surface-variant">Estás viendo una versión anterior. Las cifras se resaltan sin verificar.</p>}
                  <VistaInformeJefatura c={v.contenido} verificadas={verificadas} />
                </>
              )
            )}

            {!edicion && editable && (
              <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-[1fr_1fr_1.4fr]">
                <Button variant="outline" roundness="full" size="xl" className="border-brand-red text-brand-red" onClick={empezarEdicion}>
                  Editar
                </Button>
                <Button
                  variant="outline"
                  roundness="full"
                  size="xl"
                  className="border-brand-red text-brand-red"
                  disabled={!ia.data?.disponible}
                  title={ia.data?.disponible ? undefined : "La IA no está configurada en el servidor"}
                  loading={generar.isPending}
                  loadingLabel="Redactando…"
                  onClick={() => generar.mutate()}
                >
                  Regenerar
                </Button>
                <Button
                  roundness="full"
                  size="xl"
                  disabled={!aprobable}
                  title={aprobable ? undefined : "Corrige las cifras o el lenguaje para aprobar"}
                  loading={aprobarYCompartir.isPending}
                  onClick={() => aprobarYCompartir.mutate(true)}
                >
                  Aprobar y compartir
                </Button>
              </div>
            )}
            {d.estado === "APROBADO" && (
              <Button roundness="full" size="xl" className="w-full" loading={aprobarYCompartir.isPending} onClick={() => aprobarYCompartir.mutate(false)}>
                <Icono nombre="send" className="text-[20px]" />
                Compartir con {nombre}
              </Button>
            )}
            {d.estado === "PUBLICADO" && <p className="text-body-sm text-on-surface-variant">{nombre} ya lo ve en su app, sección Más.</p>}
          </Panel>
        </div>
      )}
    </PantallaJefatura>
  );
}
