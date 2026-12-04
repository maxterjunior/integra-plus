import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { Icono, Tarjeta } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { api, ErrorApi } from "@/lib/api";
import { claves, useRutaClientes } from "@/lib/consultas";
import { soles } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { AccionRuta, ClienteRuta, RutaClientes } from "@/lib/tipos";

const ACCION: Record<AccionRuta, { texto: string; variante: BadgeVariant; tono: string }> = {
  COBRANZA: { texto: "Cobranza", variante: "destructive", tono: "bg-[color-mix(in_oklch,var(--destructive)_14%,transparent)] text-destructive-strong" },
  COBRANZA_PREVENTIVA: { texto: "Cobranza preventiva", variante: "warning", tono: "bg-[color-mix(in_oklch,var(--warning)_16%,transparent)] text-warning-strong" },
  COYUNTURA: { texto: "Coyuntura", variante: "gold", tono: "bg-gold-container text-on-gold-container" },
  RENOVAR: { texto: "Renovar", variante: "success", tono: "bg-[color-mix(in_oklch,var(--success)_14%,transparent)] text-success-strong" },
  RECUPERAR: { texto: "Recuperar cliente", variante: "info", tono: "bg-[color-mix(in_oklch,var(--info)_14%,transparent)] text-info-strong" },
};

const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function etiquetaDia(fecha: string, hoy: string) {
  if (fecha === hoy) return "Hoy";
  const d = new Date(`${fecha}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()}`;
}

function Parada({ c, consejo }: { c: ClienteRuta; consejo: string }) {
  const a = ACCION[c.accion];
  const llamada = c.canal === "LLAMADA";
  return (
    <li className="flex gap-3 rounded-[18px] border border-outline-variant/60 bg-surface-lowest p-3">
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", a.tono)} title={llamada ? "Llamada" : "Visita"}>
        <Icono nombre={llamada ? "call" : "directions_walk"} className="text-[20px]" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-label-lg text-on-surface tabular-nums">Cliente {c.codigo}</span>
          <Badge variant={a.variante} size="sm" className="rounded-full">
            {a.texto}
          </Badge>
          <span className="text-label-sm text-on-surface-variant">{llamada ? "Llamada" : "Visita"}</span>
        </div>
        <span className="truncate text-body-sm text-on-surface-variant">
          {[c.zona, c.sector].filter(Boolean).join(" · ")}
        </span>
        <p className="text-body-sm text-on-surface text-pretty">{consejo}</p>
        <ul className="flex flex-wrap gap-1.5">
          {c.motivos.map((m) => (
            <li key={m} className="rounded-full bg-surface-high px-2 py-0.5 text-label-sm text-on-surface-variant">
              {m}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
        {c.monto_potencial > 0 ? (
          <>
            <span className="text-label-sm text-on-surface-variant">Potencial</span>
            <span className="text-label-lg text-success-strong tabular-nums">+{soles(c.monto_potencial)}</span>
          </>
        ) : (
          <>
            <span className="text-label-sm text-on-surface-variant">Saldo</span>
            <span className="text-label-lg text-on-surface tabular-nums">{soles(c.saldo)}</span>
          </>
        )}
        <span className="text-label-sm text-on-surface-variant tabular-nums">#{c.prioridad}</span>
      </div>
    </li>
  );
}

function Dato({ icono, etiqueta, valor }: { icono: string; etiqueta: string; valor: string }) {
  return (
    <div className="flex items-center gap-2 rounded-[16px] bg-surface-high/60 px-3 py-2">
      <Icono nombre={icono} className="text-[20px] text-primary" />
      <div className="flex flex-col leading-tight">
        <span className="text-label-sm text-on-surface-variant">{etiqueta}</span>
        <span className="text-label-lg text-on-surface tabular-nums">{valor}</span>
      </div>
    </div>
  );
}

/**
 * Ruta sugerida de clientes: a quién visitar o llamar cada día para llegar a la meta sin descuidar la mora.
 * La lista (acción, canal, prioridad) sale de reglas en la base; la IA solo ordena el recorrido y redacta consejos.
 */
export function RutaClientesSeccion({ className }: { className?: string }) {
  const q = useRutaClientes();
  const qc = useQueryClient();
  const [dia, setDia] = useState<string | null>(null);

  // POST /ruta/ia solo inicia el trabajo (la IA tarda más de lo que aguanta una petición); useRutaClientes
  // consulta cada pocos segundos mientras ia.estado sea ARMANDO y aquí se avisa cuando termina.
  const armar = useMutation({
    mutationFn: () => api<RutaClientes>("/ruta/ia", { body: {} }),
    onSuccess: (r) => qc.setQueryData(claves.rutaClientes, r),
    onError: (e) => toast.error("No se pudo armar la ruta con IA", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  const estadoIa = q.data?.ia.estado ?? null;
  const estadoPrevio = useRef(estadoIa);
  useEffect(() => {
    const antes = estadoPrevio.current;
    estadoPrevio.current = estadoIa;
    if (antes !== "ARMANDO" || estadoIa === "ARMANDO" || !q.data) return;
    if (estadoIa === "ERROR") toast.error("No se pudo armar la ruta con IA", { description: q.data.ia.error });
    else if (q.data.ia.aviso) toast.warning("Plan por reglas", { description: q.data.ia.aviso });
    else {
      setDia(null);
      toast.success("Ruta armada con IA", { description: "Revisa el consejo de cada cliente antes de salir." });
    }
  }, [estadoIa, q.data]);
  const armando = armar.isPending || estadoIa === "ARMANDO";

  if (q.isPending)
    return (
      <section className={className} aria-label="Ruta sugerida de clientes">
        <Cargando bloques={2} />
      </section>
    );
  if (q.isError)
    return (
      <section className={className} aria-label="Ruta sugerida de clientes">
        <ErrorCarga error={q.error} reintentar={() => q.refetch()} />
      </section>
    );

  const r = q.data;
  const { plan } = r;
  const porCodigo = new Map(r.clientes.map((c) => [c.codigo, c]));
  const activo = plan.dias.find((x) => x.fecha === dia) ?? plan.dias[0];

  return (
    <section className={cn("flex flex-col gap-3", className)} aria-labelledby="titulo-ruta-clientes">
      <Tarjeta className="gap-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="titulo-ruta-clientes" className="text-title text-primary">
                Ruta sugerida de clientes
              </h2>
              <Badge variant={plan.origen === "IA" ? "info" : "secondary"} size="sm" className="rounded-full">
                <Icono nombre={plan.origen === "IA" ? "auto_awesome" : "rule"} className="text-[12px]" />
                {plan.origen === "IA" ? "Armada con IA" : "Por prioridad"}
              </Badge>
            </div>
            <p className="max-w-prose text-body-sm text-on-surface-variant text-pretty">{plan.resumen}</p>
          </div>
          {r.ia.disponible && r.clientes.length > 0 && (
            <Button variant={plan.origen === "IA" ? "outline" : "default"} roundness="full" onClick={() => armar.mutate()} disabled={armando}>
              {armando ? <Spinner className="size-4" /> : <Icono nombre="auto_awesome" className="text-[18px]" />}
              {armando ? "Armando tu ruta…" : plan.origen === "IA" ? "Volver a armar" : "Armar mi ruta con IA"}
            </Button>
          )}
        </div>

        {r.resumen && r.clientes.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Dato icono="directions_walk" etiqueta="Visitas" valor={String(r.resumen.visitas)} />
            <Dato icono="call" etiqueta="Llamadas" valor={String(r.resumen.llamadas)} />
            <Dato icono="trending_up" etiqueta="Potencial" valor={soles(r.resumen.potencial)} />
            <Dato
              icono="flag"
              etiqueta="Cierres para la meta"
              valor={plan.cierres_para_meta === null ? "No alcanza" : plan.cierres_para_meta === 0 ? "Meta lograda" : String(plan.cierres_para_meta)}
            />
          </div>
        )}
      </Tarjeta>

      {r.clientes.length === 0 ? (
        <Vacio titulo="Sin clientes por priorizar" texto="Tu cartera está al día y no hay renovaciones listas. Aprovecha para prospectar clientes nuevos." />
      ) : (
        <div className="flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,1fr)_320px] md:items-start md:gap-4">
          <Tarjeta className="gap-3 md:p-6">
            <Tabs value={activo?.fecha ?? ""} onValueChange={setDia} variant="segment">
              <TabsList className="flex w-full overflow-x-auto">
                {plan.dias.map((x) => (
                  <TabsTrigger key={x.fecha} value={x.fecha} className="flex-1 whitespace-nowrap">
                    {etiquetaDia(x.fecha, r.hoy)}
                    <span className="ml-1 text-label-sm opacity-70 tabular-nums">{x.paradas.length}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {activo && (
              <>
                <p className="flex items-center gap-2 text-label text-on-surface-variant">
                  <Icono nombre="route" className="text-[18px] text-primary" />
                  {activo.enfoque}
                </p>
                <ol className="flex flex-col gap-2">
                  {activo.paradas.map((p) => {
                    const c = porCodigo.get(p.codigo);
                    return c ? <Parada key={p.codigo} c={c} consejo={p.consejo} /> : null;
                  })}
                </ol>
              </>
            )}
          </Tarjeta>

          <Tarjeta className="gap-3 md:p-6">
            <h3 className="flex items-center gap-2 text-label-lg text-primary">
              <Icono nombre="lightbulb" className="text-[20px] text-gold" />
              Según tus evaluaciones previas
            </h3>
            {plan.consejos.length ? (
              <ul className="flex flex-col gap-2">
                {plan.consejos.map((t) => (
                  <li key={t} className="flex gap-2 text-body-sm text-on-surface text-pretty">
                    <Icono nombre="check_circle" className="mt-0.5 shrink-0 text-[16px] text-success" />
                    {t}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm text-on-surface-variant">Sin observaciones recientes. ¡Sigue así!</p>
            )}
            {r.aprendizajes.devoluciones.length > 0 && (
              <div className="flex flex-col gap-1.5 border-t border-outline-variant/60 pt-3">
                <span className="text-label-sm text-on-surface-variant">Motivos de devolución (6 meses)</span>
                <div className="flex flex-wrap gap-1.5">
                  {r.aprendizajes.devoluciones.map((d) => (
                    <span key={d.motivo} className="rounded-full bg-surface-high px-2 py-0.5 text-label-sm text-on-surface-variant">
                      {d.motivo.replaceAll("_", " ").toLowerCase()} · {d.veces}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <p className="text-label-sm text-on-surface-variant text-pretty">
              La lista y el canal salen de tu cartera (atraso, cuotas pagadas, historial y última visita). Es una sugerencia: tú decides.
            </p>
          </Tarjeta>
        </div>
      )}
    </section>
  );
}
