import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { Destello, Encabezado, Icono, Pantalla, Tarjeta } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { VistaInforme, type ContenidoInforme } from "@/components/integra/informe";
import { api, ErrorApi } from "@/lib/api";
import { mesDe } from "@/lib/formato";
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

function Salir() {
  const { salir } = useSesion();
  return (
    <Button variant="secondary" size="sm" roundness="full" onClick={salir}>
      <Icono nombre="logout" className="text-[16px]" />
      Salir
    </Button>
  );
}

export function Equipo() {
  const { usuario } = useSesion();
  const [filtro, setFiltro] = useState("pendientes");
  const q = useQuery({ queryKey: ["informes-equipo"], queryFn: () => api<FilaInforme[]>("/informes") });
  const lista = (q.data ?? []).filter((i) => (filtro === "pendientes" ? ["BORRADOR", "EN_REVISION", "APROBADO"].includes(i.estado) : i.estado === "PUBLICADO"));

  return (
    <Pantalla nav={false}>
      <Encabezado derecha={<Salir />} />
      <main className="relative z-10 flex flex-col gap-4 px-page pt-2 pb-8">
        <section className="flex flex-col gap-0.5">
          <h1 className="text-headline text-primary">Informes del equipo</h1>
          <p className="text-body-sm text-on-surface-variant text-pretty">
            Hola, {usuario?.nombre.split(" ")[0]}. La IA redacta el borrador; tú lo revisas, lo apruebas y lo publicas para cada analista.
          </p>
        </section>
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
          <ul className="flex flex-col gap-2 md:grid md:grid-cols-2 md:gap-3 lg:grid-cols-3">
            {lista.map((i) => (
              <li key={i.informe_id}>
                <Link to={`/equipo/${i.informe_id}`} className="flex h-full items-center gap-3 rounded-[24px] bg-surface-lowest p-4 shadow-card transition-colors hover:bg-surface-low">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-[16px] bg-primary-container text-primary">
                    <Icono nombre={i.origen === "LLM" ? "auto_awesome" : "description"} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-title text-primary">{i.analista}</span>
                    <span className="text-body-sm text-on-surface-variant first-letter:uppercase">
                      {mesDe(i.periodo_id)} · v{i.version ?? 0} {i.origen ? `(${ORIGEN[i.origen] ?? i.origen})` : ""} · {i.cifras_ok ?? 0}/{i.cifras_total ?? 0} cifras
                    </span>
                  </span>
                  <Badge size="sm" variant={ESTADO[i.estado]?.variante ?? "secondary"} className="shrink-0 rounded-full">
                    {ESTADO[i.estado]?.texto ?? i.estado}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </Pantalla>
  );
}

export function InformeEquipo() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["informe", id], queryFn: () => api<Detalle>(`/informes/${id}`) });
  const ia = useQuery({ queryKey: ["ia"], queryFn: () => api<{ disponible: boolean }>("/informes/ia") });
  const [verVersion, setVerVersion] = useState<number | null>(null);

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ["informe", id] });
    qc.invalidateQueries({ queryKey: ["informes-equipo"] });
  };
  const err = (titulo: string) => (e: unknown) => toast.error(titulo, { description: e instanceof ErrorApi ? e.message : undefined });

  const generar = useMutation({
    mutationFn: () => api<{ version: number; aprobable: boolean; intentos: number; verificacion: { ok: number; total: number } }>(`/informes/${id}/generar`, { method: "POST" }),
    onSuccess: (r) => {
      setVerVersion(null);
      refrescar();
      (r.aprobable ? toast.success : toast.warning)(`Borrador v${r.version} generado`, {
        description: `${r.verificacion.ok} de ${r.verificacion.total} cifras verificadas${r.intentos > 1 ? " (la IA corrigió su primer intento)" : ""}.`,
      });
    },
    onError: err("No se pudo generar el borrador"),
  });
  const aprobar = useMutation({ mutationFn: () => api(`/informes/${id}/aprobar`, { method: "POST" }), onSuccess: () => (refrescar(), toast.success("Informe aprobado")), onError: err("No se pudo aprobar") });
  const publicar = useMutation({
    mutationFn: () => api(`/informes/${id}/publicar`, { method: "POST" }),
    onSuccess: () => (refrescar(), toast.success("Informe publicado", { description: "El analista ya lo ve en su app." })),
    onError: err("No se pudo publicar"),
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
  const editable = d && ["BORRADOR", "EN_REVISION"].includes(d.estado);
  const aprobable = !!ultima && ultima.cifras_total > 0 && ultima.cifras_ok === ultima.cifras_total && !(ultima.terminos_prohibidos?.length);

  return (
    <Pantalla nav={false}>
      <Encabezado derecha={<Salir />} />
      <main className="relative z-10 flex flex-col gap-4 px-page pt-2 pb-8">
        <section className="flex items-start gap-3">
          <Link to="/equipo" aria-label="Volver a informes" className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-container text-primary hover:bg-outline-variant">
            <Icono nombre="arrow_back" />
          </Link>
          <div className="flex min-w-0 flex-col">
            <h1 className="text-headline text-primary">{d?.analista ?? "Informe"}</h1>
            {d && (
              <span className="flex items-center gap-2 text-body-sm text-on-surface-variant">
                Informe de {mesDe(d.periodo_id)}
                <Badge size="sm" variant={ESTADO[d.estado]?.variante ?? "secondary"} className="rounded-full normal-case">
                  {ESTADO[d.estado]?.texto ?? d.estado}
                </Badge>
              </span>
            )}
          </div>
        </section>

        {q.isPending ? (
          <Cargando />
        ) : q.isError || !d ? (
          <ErrorCarga error={q.error} reintentar={() => q.refetch()} />
        ) : (
          <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-6">
            {editable && (
              <section className="relative flex flex-col gap-3 overflow-hidden rounded-[24px] bg-tile-rose p-4 shadow-card lg:col-start-2 lg:row-start-1">
                <div className="flex items-start gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-red text-white">
                    <Icono nombre="auto_awesome" />
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <span className="inline-flex items-center gap-1 text-title text-primary">
                      Borrador con IA <Destello className="-mt-2 size-4" />
                    </span>
                    <span className="text-body-sm text-on-surface-variant text-pretty">
                      {ia.data?.disponible
                        ? `La IA redacta con los indicadores del mes. Cada cifra se verifica contra la tabla antes de que puedas aprobar.`
                        : "La IA no está configurada en el servidor (LLM_API_KEY)."}
                    </span>
                  </div>
                </div>
                <Button roundness="full" size="lg" className="w-full" disabled={!ia.data?.disponible} loading={generar.isPending} loadingLabel="Redactando…" onClick={() => generar.mutate()}>
                  <Icono nombre="auto_awesome" className="text-[18px]" />
                  {d.versiones.some((x) => x.origen === "LLM") ? "Generar nueva versión" : "Generar borrador"}
                </Button>
              </section>
            )}

            <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
            {d.versiones.length > 1 && (
              <div className="-mx-page flex gap-2 overflow-x-auto px-page lg:mx-0 lg:flex-wrap lg:px-0" role="tablist" aria-label="Versiones">
                {d.versiones.map((x) => (
                  <button
                    key={x.version}
                    type="button"
                    role="tab"
                    aria-selected={x.version === v?.version}
                    onClick={() => setVerVersion(x.version)}
                    className={cn(
                      "shrink-0 rounded-full px-3 py-1.5 text-label transition-colors",
                      x.version === v?.version ? "bg-primary text-white" : "border border-outline-variant bg-surface-lowest text-on-surface hover:bg-primary-container",
                    )}
                  >
                    v{x.version} · {ORIGEN[x.origen] ?? x.origen}
                  </button>
                ))}
              </div>
            )}

            {v && (
              <Tarjeta className="gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-label-sm tracking-wide text-on-surface-variant uppercase">
                    Versión {v.version} · {ORIGEN[v.origen] ?? v.origen}
                  </span>
                  <Badge size="sm" variant={v.cifras_ok === v.cifras_total && v.cifras_total > 0 ? "success" : "destructive"} className="rounded-full">
                    <Icono nombre="fact_check" className="text-[14px]" />
                    {v.cifras_ok}/{v.cifras_total} cifras verificadas
                  </Badge>
                </div>
                {!!v.terminos_prohibidos?.length && (
                  <p className="rounded-[12px] bg-primary-container px-3 py-2 text-body-sm text-on-primary-container">
                    Lenguaje no permitido: {v.terminos_prohibidos.join(", ")}.
                  </p>
                )}
                <VistaInforme c={v.contenido} verificadas={verificadas} />
              </Tarjeta>
            )}

            {esUltima && d.cifras.length > 0 && (
              <details className="rounded-[24px] bg-surface-lowest p-4 shadow-card">
                <summary className="cursor-pointer text-label-lg text-primary">Detalle del verificador</summary>
                <ul className="mt-3 flex flex-col gap-1.5">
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
            </div>

            <div className="flex flex-col gap-3 empty:hidden lg:col-start-2 lg:row-start-2">
            {editable && (
              <Button roundness="full" size="xl" className="w-full" disabled={!aprobable} loading={aprobar.isPending} onClick={() => aprobar.mutate()}>
                <Icono nombre="verified" className="text-[20px]" />
                {aprobable ? "Aprobar informe" : "Corrige las cifras para aprobar"}
              </Button>
            )}
            {d.estado === "APROBADO" && (
              <Button roundness="full" size="xl" className="w-full" loading={publicar.isPending} onClick={() => publicar.mutate()}>
                <Icono nombre="send" className="text-[20px]" />
                Publicar al analista
              </Button>
            )}
            {d.estado === "PUBLICADO" && <p className="text-center text-body-sm text-on-surface-variant">Publicado. El analista lo ve en su app, sección Más.</p>}
            </div>
          </div>
        )}
      </main>
    </Pantalla>
  );
}
