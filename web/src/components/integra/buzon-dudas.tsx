import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Destello, Icono, Tarjeta } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useBuzon, useDuda, useRutaClientes } from "@/lib/consultas";
import { fechaDeMarca, miles, pct } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { AccionDuda, Duda, MensajeDuda, MotivoInvitacion } from "@/lib/tipos";

const ACCION: Record<AccionDuda, { texto: string; variante: BadgeVariant }> = {
  COBRANZA: { texto: "Cobranza", variante: "destructive" },
  COBRANZA_PREVENTIVA: { texto: "Cobranza preventiva", variante: "warning" },
  RENOVAR: { texto: "Renovar", variante: "success" },
  RECUPERAR: { texto: "Recuperar", variante: "info" },
};

const EJEMPLOS = [
  "¿Puedo visitar a un cliente moroso un sábado?",
  "El cliente quiere prepagar su crédito, ¿le cobro comisión?",
  "¿Cuándo conviene reprogramar y cuándo refinanciar?",
];

/** "normalizó 44 de 48 casos parecidos": por qué se invitó a un colega, en palabras. */
export function textoMotivo(m: MotivoInvitacion) {
  const que = m.criterio === "NORMALIZO_ATRASO" ? "puso al día" : "colocó y le pagaron puntual";
  return `${que} ${m.exitos} de ${m.casos} clientes parecidos (${pct(m.tasa_exito)})`;
}

/** Texto con marcas de cita [n] como superíndices que apuntan a la lista de fuentes. */
function TextoConCitas({ texto, ancla }: { texto: string; ancla: string }) {
  return (
    <>
      {texto.split("\n").map((linea, i) => (
        <p key={i} className="text-body-sm text-on-surface text-pretty">
          {linea.split(/(\[\d+\])/).map((parte, j) => {
            const m = /^\[(\d+)\]$/.exec(parte);
            return m ? (
              <a key={j} href={`#${ancla}-${m[1]}`} className="mx-0.5 align-super text-[10px] font-semibold text-brand-red no-underline hover:underline">
                [{m[1]}]
              </a>
            ) : (
              <span key={j}>{parte}</span>
            );
          })}
        </p>
      ))}
    </>
  );
}

function Mensaje({ m, d, ancla, onUtil, marcando }: { m: MensajeDuda; d: Duda; ancla: string; onUtil: (id: number) => void; marcando: boolean }) {
  if (m.es_ia) {
    return (
      <li className="flex flex-col gap-2 rounded-[18px] border border-outline-variant/60 bg-surface-low p-3.5">
        <span className="flex items-center gap-1.5 text-label text-primary">
          <Destello className="size-3.5" />
          {m.modelo === "REGLAS" ? "Lo que encontró la base normativa" : "Respuesta de la IA"}
        </span>
        <TextoConCitas texto={m.texto} ancla={ancla} />
        {!!m.fuentes?.length && (
          <ol className="flex flex-col gap-1 border-t border-outline-variant/60 pt-2">
            {m.fuentes.map((f, i) => (
              <li key={f.codigo} id={`${ancla}-${i + 1}`} className="text-label-sm text-on-surface-variant text-pretty">
                <span className="font-semibold text-brand-red">[{i + 1}]</span> {f.titulo} · <span className="italic">{f.fuente}</span>
              </li>
            ))}
          </ol>
        )}
        <p className="text-label-sm text-on-surface-variant text-pretty">
          Resúmenes para orientarte, no el texto oficial. Antes de decidir un caso delicado, consulta con Riesgos, Cumplimiento o Legal.
        </p>
      </li>
    );
  }
  const propio = m.es_autor_duda;
  return (
    <li className={cn("flex flex-col gap-1.5 rounded-[18px] p-3.5", propio ? "ml-6 bg-primary-container/50" : "mr-6 border border-outline-variant/60 bg-surface-lowest")}>
      <span className="flex flex-wrap items-center gap-x-2 text-label text-on-surface">
        {m.autor}
        <span className="text-label-sm text-on-surface-variant">{propio ? "pregunta" : "colega"} · {fechaDeMarca(m.creado_en)}</span>
      </span>
      <p className="whitespace-pre-line text-body-sm text-on-surface text-pretty">{m.texto}</p>
      {!propio &&
        (m.util ? (
          <span className="inline-flex items-center gap-1 self-start rounded-full bg-success-container px-2.5 py-0.5 text-label-sm text-on-success-container">
            <Icono nombre="thumb_up" relleno className="text-[14px]" />
            Le ayudó{m.puntos ? ` · +${m.puntos} pts para ${m.autor?.split(" ")[0]}` : ""}
          </span>
        ) : (
          d.soy_autor && (
            <Button variant="outline" size="sm" roundness="full" className="self-start" loading={marcando} onClick={() => onUtil(m.mensaje_id)}>
              <Icono nombre="thumb_up" className="text-[16px]" />
              Me ayudó · +{d.puntos_util} pts para {m.autor?.split(" ")[0]}
            </Button>
          )
        ))}
    </li>
  );
}

/** Hilo de una duda: respuesta de la IA con fuentes, colegas sugeridos, respuestas y "me ayudó". */
function Hilo({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const q = useDuda(id);
  const qc = useQueryClient();
  const ancla = useId().replace(/:/g, "");
  const [texto, setTexto] = useState("");
  const refrescar = (d?: Duda) => {
    if (d) qc.setQueryData(claves.duda(id), d);
    else qc.invalidateQueries({ queryKey: claves.duda(id) });
    qc.invalidateQueries({ queryKey: claves.dudas });
  };
  const error = (titulo: string) => (e: unknown) => toast.error(titulo, { description: e instanceof ErrorApi ? e.message : undefined });

  // cuando la IA termina (el hilo se consulta solo mientras está PENDIENTE) se actualiza también la lista del buzón
  const estadoIa = q.data?.ia_estado;
  const estadoPrevio = useRef(estadoIa);
  useEffect(() => {
    if (estadoPrevio.current === "PENDIENTE" && estadoIa && estadoIa !== "PENDIENTE") qc.invalidateQueries({ queryKey: claves.dudas });
    estadoPrevio.current = estadoIa;
  }, [estadoIa, qc]);

  const responder = useMutation({
    mutationFn: () => api(`/dudas/${id}/mensajes`, { body: { texto } }),
    onSuccess: () => {
      setTexto("");
      refrescar();
    },
    onError: error("No se pudo enviar"),
  });
  const util = useMutation({
    mutationFn: (mensaje: number) => api<{ puntos: number; motivo: string | null }>(`/dudas/mensajes/${mensaje}/util`, { method: "POST" }),
    onSuccess: (r) => {
      if (r.puntos > 0) toast.success("¡Gracias por reconocerlo!", { description: `Tu colega ganó ${r.puntos} puntos de colaboración.` });
      else toast.info("Lo marcaste como útil", { description: r.motivo ?? undefined });
      refrescar();
    },
    onError: error("No se pudo marcar"),
  });
  const cerrar = useMutation({
    mutationFn: () => api(`/dudas/${id}/cerrar`, { method: "POST" }),
    onSuccess: () => {
      toast.success("Duda resuelta");
      refrescar();
      onCerrar();
    },
    onError: error("No se pudo cerrar"),
  });
  const reintentar = useMutation({
    mutationFn: () => api<Duda>(`/dudas/${id}/reintentar`, { method: "POST" }),
    onSuccess: (d) => refrescar(d),
    onError: error("No se pudo reintentar"),
  });

  if (q.isPending) return <div className="p-4"><Cargando bloques={2} /></div>;
  if (q.isError) return <div className="p-4"><ErrorCarga error={q.error} reintentar={() => q.refetch()} /></div>;
  const d = q.data;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (texto.trim().length >= 2) responder.mutate();
  }

  return (
    <div className="flex max-h-[78vh] flex-col gap-3 overflow-y-auto px-4 pb-5">
      <DrawerHeader className="px-0">
        <div className="flex flex-wrap items-center gap-2">
          {d.accion && (
            <Badge variant={ACCION[d.accion].variante} size="sm" className="rounded-full">
              {ACCION[d.accion].texto}
            </Badge>
          )}
          <Badge variant={d.estado === "RESUELTA" ? "success" : "secondary"} size="sm" className="rounded-full">
            {d.estado === "RESUELTA" ? "Resuelta" : "Abierta"}
          </Badge>
          <span className="text-label-sm text-on-surface-variant">
            {d.soy_autor ? "Tu duda" : d.autor.nombre} · {fechaDeMarca(d.creado_en)}
          </span>
        </div>
        <DrawerTitle className="text-title text-primary text-pretty">{d.texto}</DrawerTitle>
        <DrawerDescription className="text-label-sm">
          {d.cliente
            ? `${d.cliente.codigo ? `Cliente ${d.cliente.codigo} · ` : ""}${d.cliente.producto} · ${d.cliente.sector ?? "sin sector"} · ${d.cliente.monto_rango}${d.cliente.dias_atraso ? ` · ${d.cliente.dias_atraso} días de atraso` : ""}`
            : "Duda general, sin cliente."}
          {d.soy_invitado && !d.soy_autor && " Te invitaron por tu experiencia con clientes parecidos; no ves sus datos personales."}
        </DrawerDescription>
      </DrawerHeader>

      <ul className="flex flex-col gap-2">
        {d.mensajes.map((m) => (
          <Mensaje key={m.mensaje_id} m={m} d={d} ancla={ancla} onUtil={(x) => util.mutate(x)} marcando={util.isPending && util.variables === m.mensaje_id} />
        ))}
      </ul>

      {d.ia_estado === "PENDIENTE" && (
        <p role="status" className="flex items-center gap-2 rounded-[16px] bg-surface-low px-3.5 py-3 text-body-sm text-on-surface-variant">
          <Spinner className="size-4" />
          La IA está revisando la normativa y buscando colegas que hayan tenido casos parecidos…
        </p>
      )}
      {d.ia_estado === "ERROR" && d.soy_autor && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-tile-amber px-3.5 py-3">
          <span className="text-body-sm text-on-gold-container">No pudimos responder tu duda. {d.ia_error}</span>
          <Button size="sm" roundness="full" loading={reintentar.isPending} onClick={() => reintentar.mutate()}>
            Reintentar
          </Button>
        </div>
      )}

      {d.invitados.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[18px] bg-tile-lavender/60 p-3.5" aria-label="Colegas sugeridos">
          <span className="flex items-center gap-1.5 text-label text-primary">
            <Icono nombre="diversity_3" className="text-[18px]" />
            Colegas que pueden ayudarte
          </span>
          <ul className="flex flex-col gap-1.5">
            {d.invitados.map((i) => (
              <li key={i.analista_id} className="flex items-start justify-between gap-2 text-body-sm">
                <span className="flex flex-col">
                  <span className="text-on-surface">
                    {i.nombre} <span className="text-label-sm text-on-surface-variant">· {i.agencia.replace(/^Agencia /, "")}</span>
                  </span>
                  <span className="text-label-sm text-on-surface-variant">{textoMotivo(i.motivo)}</span>
                </span>
                <Badge variant={i.respondio ? "success" : "secondary"} size="sm" className="shrink-0 rounded-full">
                  {i.respondio ? "Respondió" : "Invitado"}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="text-label-sm text-on-surface-variant text-pretty">
            Elegidos por estar activos y tener éxito con clientes del mismo sector, tipo de crédito y monto. Si su respuesta te ayuda, márcala y gana {d.puntos_util} puntos.
          </p>
        </section>
      )}

      {d.puedo_responder && (
        <form onSubmit={enviar} className="flex flex-col gap-2">
          <label htmlFor={`${ancla}-respuesta`} className="text-label text-on-surface">
            {d.soy_autor ? "Agrega un detalle o responde a tus colegas" : "Tu respuesta"}
          </label>
          <Textarea
            id={`${ancla}-respuesta`}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            autoGrow
            rows={2}
            maxLength={4000}
            placeholder={d.soy_autor ? "Escribe aquí…" : "Cuéntale cómo lo resolviste tú, sin datos del cliente."}
          />
          <div className="flex flex-wrap justify-end gap-2">
            {d.soy_autor && d.estado === "ABIERTA" && (
              <Button type="button" variant="outline" roundness="full" loading={cerrar.isPending} onClick={() => cerrar.mutate()}>
                <Icono nombre="task_alt" className="text-[16px]" />
                Marcar como resuelta
              </Button>
            )}
            <Button type="submit" roundness="full" loading={responder.isPending} disabled={texto.trim().length < 2}>
              Enviar
              <Icono nombre="send" className="text-[16px]" />
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Formulario de una duda nueva: texto y, si es sobre un cliente, cuál (de la ruta sugerida). */
function NuevaDuda({ onCreada }: { onCreada: (d: Duda) => void }) {
  const ruta = useRutaClientes();
  const qc = useQueryClient();
  const id = useId();
  const [texto, setTexto] = useState("");
  const [cliente, setCliente] = useState("");
  const crear = useMutation({
    mutationFn: () => api<Duda>("/dudas", { body: { texto: texto.trim(), ...(cliente ? { cliente_id: cliente } : {}) } }),
    onSuccess: (d) => {
      qc.setQueryData(claves.duda(d.duda_id), d);
      qc.invalidateQueries({ queryKey: claves.dudas });
      setTexto("");
      setCliente("");
      onCreada(d);
    },
    onError: (e) => toast.error("No se pudo enviar tu duda", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  return (
    <form
      className="flex flex-col gap-3 px-4 pb-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (texto.trim().length >= 10) crear.mutate();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-texto`} className="text-label text-on-surface">
          ¿Cuál es tu duda?
        </label>
        <Textarea id={`${id}-texto`} value={texto} onChange={(e) => setTexto(e.target.value)} autoGrow rows={3} maxLength={2000} placeholder="Escribe tu pregunta con tus palabras." />
        <div className="flex flex-wrap gap-1.5">
          {EJEMPLOS.map((x) => (
            <button key={x} type="button" onClick={() => setTexto(x)} className="rounded-full bg-surface-high px-2.5 py-1 text-label-sm text-on-surface-variant hover:bg-primary-container">
              {x}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-cliente`} className="text-label text-on-surface">
          ¿Es sobre un cliente? <span className="text-on-surface-variant">(opcional)</span>
        </label>
        <select
          id={`${id}-cliente`}
          value={cliente}
          onChange={(e) => setCliente(e.target.value)}
          className="h-11 rounded-[14px] border border-outline-variant bg-surface-lowest px-3 text-body-sm text-on-surface"
        >
          <option value="">No, es una duda general</option>
          {(ruta.data?.clientes ?? []).map((c) => (
            <option key={c.cliente_id} value={c.cliente_id}>
              Cliente {c.codigo} · {ACCION[c.accion as AccionDuda]?.texto ?? "Coyuntura"} · {c.sector ?? "sin sector"}
            </option>
          ))}
        </select>
        <p className="text-label-sm text-on-surface-variant text-pretty">
          Con un cliente, la IA te sugiere colegas activos que tuvieron éxito con clientes parecidos. Ellos ven solo su perfil (sector, producto, monto), no sus datos.
        </p>
      </div>
      <Button type="submit" roundness="full" size="lg" loading={crear.isPending} loadingLabel="Enviando…" disabled={texto.trim().length < 10}>
        <Icono nombre="send" className="text-[18px]" />
        Enviar duda
      </Button>
    </form>
  );
}

/**
 * Buzón de dudas de Mi Ruta. La IA responde con la normativa de la Caja (búsqueda en la base, con citas) y, si la
 * duda es sobre un cliente, invita a colegas activos con éxito en clientes parecidos. Si un colega ayuda, gana
 * puntos de colaboración: los mismos que proyecta el simulador de Metas.
 */
export function BuzonDudasSeccion({ className }: { className?: string }) {
  const q = useBuzon();
  const [vista, setVista] = useState<"mias" | "ayuda">("mias");
  const [abierta, setAbierta] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const { hash } = useLocation();

  // el simulador de Metas enlaza a /ruta#buzon-dudas; se espera a que carguen las secciones de arriba (la ruta de
  // clientes), que si no empujan el buzón hacia abajo después del scroll
  const ruta = useRutaClientes();
  const listo = q.isSuccess && !ruta.isPending;
  useEffect(() => {
    if (hash !== "#buzon-dudas" || !listo) return;
    const t = setTimeout(() => document.getElementById("buzon-dudas")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    return () => clearTimeout(t);
  }, [hash, listo]);

  const b = q.data;
  const pendientes = b?.te_piden_ayuda.filter((x) => !x.respondiste && x.estado === "ABIERTA").length ?? 0;

  return (
    <section id="buzon-dudas" className={cn("flex scroll-mt-4 flex-col gap-3", className)} aria-labelledby="titulo-buzon">
      <Tarjeta className="gap-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="titulo-buzon" className="text-title text-primary">
                Buzón de dudas
              </h2>
              <Badge variant="info" size="sm" className="rounded-full">
                <Icono nombre="auto_awesome" className="text-[12px]" />
                IA + colegas
              </Badge>
            </div>
            <p className="max-w-prose text-body-sm text-on-surface-variant text-pretty">
              Pregunta sobre normativa o cómo abordar a un cliente. La IA responde con la normativa de la Caja y te conecta con colegas que ya resolvieron casos parecidos.
            </p>
          </div>
          <Button roundness="full" onClick={() => setNueva(true)}>
            <Icono nombre="add_comment" className="text-[18px]" />
            Nueva duda
          </Button>
        </div>
        {b && (
          <div className="flex flex-wrap items-center gap-2 rounded-[16px] bg-surface-high/60 px-3 py-2 text-body-sm text-on-surface">
            <Icono nombre="diversity_3" className="text-[20px] text-primary" />
            Este mes ayudaste a <strong className="font-semibold tabular-nums">{b.mes.colaboraciones}</strong> colega{b.mes.colaboraciones === 1 ? "" : "s"}:
            <strong className="font-semibold text-primary tabular-nums">+{miles(b.mes.puntos_colaboracion)} pts</strong>
            <span className="text-label-sm text-on-surface-variant">
              ({b.regla.puntos_util} por respuesta útil, hasta {b.regla.tope_mes} al mes)
            </span>
          </div>
        )}
      </Tarjeta>

      <Tarjeta className="gap-3 md:p-6">
        <Tabs value={vista} onValueChange={(v) => setVista(v as typeof vista)} variant="segment">
          <TabsList className="grid w-full grid-cols-2 md:max-w-sm">
            <TabsTrigger value="mias">
              Mis dudas
              {!!b?.mis_dudas.length && <span className="ml-1 text-label-sm opacity-70 tabular-nums">{b.mis_dudas.length}</span>}
            </TabsTrigger>
            <TabsTrigger value="ayuda">
              Te piden ayuda
              {pendientes > 0 && (
                <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-label-sm text-white tabular-nums" aria-label={`${pendientes} sin responder`}>
                  {pendientes}
                </span>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {q.isPending ? (
          <Cargando bloques={2} />
        ) : q.isError ? (
          <ErrorCarga error={q.error} reintentar={() => q.refetch()} />
        ) : vista === "mias" ? (
          b!.mis_dudas.length === 0 ? (
            <Vacio titulo="Aún no tienes dudas" texto="Cuando tengas una pregunta sobre una norma o un cliente, escríbela aquí." />
          ) : (
            <ul className="flex flex-col gap-2">
              {b!.mis_dudas.map((x) => (
                <li key={x.duda_id}>
                  <button type="button" onClick={() => setAbierta(x.duda_id)} className="flex w-full items-start gap-3 rounded-[18px] border border-outline-variant/60 bg-surface-lowest p-3 text-left transition-colors hover:bg-primary-container/40">
                    <Icono nombre={x.estado === "RESUELTA" ? "task_alt" : x.ia_estado === "PENDIENTE" ? "hourglass_top" : "forum"} className={cn("mt-0.5 shrink-0 text-[20px]", x.estado === "RESUELTA" ? "text-success" : "text-primary")} />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="line-clamp-2 text-body-sm text-on-surface">{x.texto}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-on-surface-variant">
                        {fechaDeMarca(x.creado_en)}
                        {x.cliente && <span>· Cliente {x.cliente}</span>}
                        {x.ia_estado === "PENDIENTE" ? <span>· la IA está respondiendo</span> : <span>· {x.respuestas} respuesta{x.respuestas === 1 ? "" : "s"} de colegas</span>}
                        {x.invitados > 0 && <span>· {x.invitados} colega{x.invitados === 1 ? "" : "s"} invitado{x.invitados === 1 ? "" : "s"}</span>}
                      </span>
                    </span>
                    <Icono nombre="chevron_right" className="shrink-0 text-on-surface-variant" />
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : b!.te_piden_ayuda.length === 0 ? (
          <Vacio titulo="Nadie te ha pedido ayuda todavía" texto="Cuando un colega tenga un caso parecido a los que resolviste bien, la IA te invitará a su duda." />
        ) : (
          <ul className="flex flex-col gap-2">
            {b!.te_piden_ayuda.map((x) => (
              <li key={x.duda_id}>
                <button type="button" onClick={() => setAbierta(x.duda_id)} className="flex w-full items-start gap-3 rounded-[18px] border border-outline-variant/60 bg-surface-lowest p-3 text-left transition-colors hover:bg-primary-container/40">
                  <Icono nombre={x.te_agradecieron ? "thumb_up" : x.respondiste ? "mark_chat_read" : "contact_support"} className={cn("mt-0.5 shrink-0 text-[20px]", x.te_agradecieron ? "text-success" : "text-brand-red")} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="line-clamp-2 text-body-sm text-on-surface">{x.texto}</span>
                    <span className="text-label-sm text-on-surface-variant">
                      {x.autor} · {x.agencia.replace(/^Agencia /, "")} · tú {textoMotivo(x.motivo)}
                    </span>
                  </span>
                  <Badge variant={x.te_agradecieron ? "success" : x.respondiste ? "secondary" : "default"} size="sm" className="shrink-0 rounded-full">
                    {x.te_agradecieron ? "Le ayudaste" : x.respondiste ? "Respondiste" : x.estado === "RESUELTA" ? "Resuelta" : "Responder"}
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Tarjeta>

      <Drawer open={nueva} onOpenChange={setNueva}>
        <DrawerContent className="mx-auto max-w-[430px] md:max-w-xl">
          <DrawerHeader className="px-4">
            <DrawerTitle className="text-title-lg text-primary">Nueva duda</DrawerTitle>
            <DrawerDescription>La IA te responde en unos segundos; tus colegas, cuando puedan.</DrawerDescription>
          </DrawerHeader>
          <NuevaDuda
            onCreada={(d) => {
              setNueva(false);
              setVista("mias");
              setAbierta(d.duda_id);
            }}
          />
        </DrawerContent>
      </Drawer>

      <Drawer open={!!abierta} onOpenChange={(o) => !o && setAbierta(null)}>
        <DrawerContent className="mx-auto max-w-[430px] md:max-w-2xl">{abierta && <Hilo id={abierta} onCerrar={() => setAbierta(null)} />}</DrawerContent>
      </Drawer>
    </section>
  );
}
