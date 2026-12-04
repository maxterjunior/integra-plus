import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { coincide, FiltroRapido } from "@/components/integra/filtro-rapido";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { Icono } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { CabeceraJefatura, Ficha, Panel, PantallaJefatura } from "@/components/integra/jefatura";
import { api, ErrorApi } from "@/lib/api";
import { fechaCorta, mesDe, miles, pct, primerNombre, soles } from "@/lib/formato";
import { cn } from "@/lib/utils";

interface CicloFila {
  ciclo_id: number;
  agencia: string;
  periodo_id: number;
  estado: string;
}

interface OfertaCiclo {
  oferta_id: string;
  analista_id: string;
  analista: string;
  nivel_meta: "SEGURA" | "RETADORA" | "AMBICIOSA";
  monto_propuesto: number;
  monto_vigente: number;
  probabilidad: number;
  linea_base: number;
  bono_soles: number;
  revision: "PENDIENTE" | "APROBADO" | "AJUSTADO" | "DEVUELTO";
  motivo_revision: string | null;
}

interface Avance {
  analista_id: string;
  fecha: string;
  colocado: number;
  mora: number | null;
}

interface DetalleCiclo {
  avances: Avance[];
  ciclo: { ciclo_id: number; agencia_id: number; agencia: string; periodo_id: number; estado: string; meta_agencia: number; mora_max_agencia: number };
  ofertas: OfertaCiclo[];
  resumen: {
    analistas: number;
    suma_retadora: number;
    cobertura_meta_agencia: number | null;
    bonos_retadora: number;
    presupuesto: { monto_asignado: number; monto_reservado: number; monto_ejecutado: number } | null;
    rn10_ok: boolean | null;
    pendientes: string[];
  };
}

interface Compromiso {
  compromiso_id: string;
  estado: "PENDIENTE" | "CONFIRMADO" | "RECHAZADO" | "VENCIDO";
  analista: string;
  periodo_id: number;
  agencia_id: number;
  monto_ambiciosa: number;
  probabilidad: number;
}

interface Liquidacion {
  ciclo: { periodo_id: number };
  detalle: { analista_id: string; analista: string; cumple_retadora: boolean; comprometido: boolean }[];
}

const ESTADO_CICLO: Record<string, string> = {
  PROPUESTO: "Propuesto",
  EN_REVISION: "En revisión",
  ENVIADO_GERENCIA: "En Gerencia",
  APROBADO: "Aprobado por Gerencia",
  PUBLICADO: "Publicado",
  LIQUIDADO: "Liquidado",
};

/**
 * Fila de la tabla: un analista con sus ofertas, lo que eligió y su avance.
 * Solo hay dos metas en pantalla: la Segura (oferta RETADORA de la base, la obligatoria) y la Retadora
 * (oferta AMBICIOSA, la que el analista pide y la jefatura confirma). La oferta SEGURA de la base no se muestra.
 */
interface Fila {
  analista_id: string;
  nombre: string;
  segura?: OfertaCiclo;
  retadora?: OfertaCiclo;
  ambiciosa?: OfertaCiclo;
  pendiente: boolean;
  compromiso?: Compromiso;
  avance?: Avance;
}

const nombreCorto = (n: string) => n.split(" ").slice(0, 2).join(" ");
const milesK = (n: number) => `S/ ${miles(n / 1000)}k`;

/** La meta en juego: la Retadora (oferta AMBICIOSA) si la jefatura la confirmó; si no, la Segura (oferta RETADORA). */
function enJuego(f: Fila) {
  return f.compromiso?.estado === "CONFIRMADO" && f.ambiciosa ? f.ambiciosa : f.retadora;
}

function filasDe(d: DetalleCiclo, compromisos: Compromiso[]): Fila[] {
  const m = new Map<string, Fila>();
  for (const o of d.ofertas) {
    const f = m.get(o.analista_id) ?? { analista_id: o.analista_id, nombre: o.analista, pendiente: false };
    f[o.nivel_meta.toLowerCase() as "segura" | "retadora" | "ambiciosa"] = o;
    if (o.revision === "PENDIENTE" || o.revision === "DEVUELTO") f.pendiente = true;
    m.set(o.analista_id, f);
  }
  const filas = [...m.values()];
  for (const a of d.avances ?? []) {
    const f = m.get(a.analista_id);
    if (f) f.avance = a;
  }
  for (const k of compromisos) {
    if (k.periodo_id !== d.ciclo.periodo_id || k.agencia_id !== d.ciclo.agencia_id || k.estado === "VENCIDO") continue;
    const f = filas.find((x) => x.nombre === k.analista);
    if (f && (!f.compromiso || k.estado !== "RECHAZADO")) f.compromiso = k;
  }
  // los pendientes al final, como en el mockup; el resto por nombre
  return filas.sort((a, b) => Number(a.pendiente) - Number(b.pendiente) || a.nombre.localeCompare(b.nombre));
}

function Kpi({ titulo, valor, nota, tono = "neutro" }: { titulo: string; valor: string; nota: string; tono?: "neutro" | "ok" | "alerta" }) {
  return (
    <article className="flex flex-col gap-1 rounded-[22px] border border-outline-variant bg-surface-lowest p-4 md:p-5">
      <span className="text-body text-on-surface-variant">{titulo}</span>
      <span className="font-display text-headline-lg tabular-nums text-on-surface md:text-[30px] md:leading-9">{valor}</span>
      <span className={cn("text-label-lg", tono === "ok" ? "text-success" : tono === "alerta" ? "text-retadora" : "text-on-surface-variant")}>{nota}</span>
    </article>
  );
}

function ChipEleccion({ f }: { f: Fila }) {
  if (f.pendiente)
    return <span className="inline-flex rounded-[10px] border border-dashed border-outline px-2.5 py-1 text-label text-on-surface-variant">Por aprobar</span>;
  if (f.compromiso?.estado === "CONFIRMADO")
    return <span className="inline-flex rounded-[10px] bg-ambiciosa-container px-2.5 py-1 text-label text-ambiciosa">Retadora</span>;
  if (f.compromiso?.estado === "PENDIENTE")
    return <span className="inline-flex rounded-[10px] border border-ambiciosa/50 px-2.5 py-1 text-label text-ambiciosa">Segura · pide Retadora</span>;
  return <span className="inline-flex rounded-[10px] bg-retadora-container px-2.5 py-1 text-label text-on-retadora-container">Segura</span>;
}

function colorBarra(f: Fila, p: number) {
  if (f.pendiente) return "bg-on-surface-variant";
  if (f.compromiso?.estado === "CONFIRMADO") return "bg-ambiciosa";
  return p >= 0.75 ? "bg-success" : "bg-retadora";
}

function TablaCompromisos({ filas, meta }: { filas: Fila[]; meta: number }) {
  const enRetadora = filas.filter((f) => f.compromiso?.estado === "CONFIRMADO").length;
  const enSegura = filas.filter((f) => !f.pendiente && f.compromiso?.estado !== "CONFIRMADO").length;
  const total = filas.reduce((s, f) => s + (enJuego(f)?.monto_vigente ?? 0), 0);
  const escala = Math.max(total, meta) * 1.04;
  const [filtro, setFiltro] = useState("");
  const etiquetaChip = (f: Fila) =>
    f.pendiente ? "Por aprobar" : f.compromiso?.estado === "CONFIRMADO" ? "Retadora" : f.compromiso?.estado === "PENDIENTE" ? "Segura pide Retadora" : "Segura";
  const visibles = filas.filter((f) => coincide(filtro, f.nombre, etiquetaChip(f)));

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-title-lg text-on-surface">Compromisos del equipo</h2>
        <div className="flex flex-wrap gap-2">
          <span className="rounded-[10px] bg-retadora-container px-2.5 py-1 text-label text-on-retadora-container">{enSegura} en Segura</span>
          <span className="rounded-[10px] bg-ambiciosa-container px-2.5 py-1 text-label text-ambiciosa">{enRetadora} en Retadora</span>
        </div>
      </div>

      <FiltroRapido valor={filtro} onCambio={setFiltro} etiqueta="Filtrar analistas" placeholder="Nombre o compromiso" />
      <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
        <table className="w-full min-w-[720px] border-collapse text-body">
          <thead>
            <tr className="border-b border-outline-variant text-left text-label-sm tracking-wider text-on-surface-variant uppercase">
              <th className="py-2 pr-3 font-semibold">Analista</th>
              <th className="py-2 pr-3 font-semibold">Compromiso</th>
              <th className="py-2 pr-3 text-right font-semibold">Meta</th>
              <th className="py-2 pr-3 font-semibold">Avance</th>
              <th className="py-2 pr-3 font-semibold">Probabilidad</th>
              <th className="py-2 text-right font-semibold">Bono máx.</th>
            </tr>
          </thead>
          <tbody>
            {filtro.trim() && !visibles.length && (
              <tr>
                <td colSpan={6} className="py-4 text-body-sm text-on-surface-variant">
                  Ningún analista coincide con «{filtro.trim()}».
                </td>
              </tr>
            )}
            {visibles.map((f) => {
              const o = enJuego(f);
              const p = o?.probabilidad ?? 0;
              const colocado = f.avance?.colocado ?? null;
              const av = o && colocado !== null && o.monto_vigente > 0 ? colocado / o.monto_vigente : null;
              return (
                <tr key={f.analista_id} className={cn("border-b border-outline-variant/70 last:border-0", f.pendiente && "bg-tile-amber")}>
                  <td className="py-2.5 pr-3 text-label-lg text-on-surface">{nombreCorto(f.nombre)}</td>
                  <td className="py-2.5 pr-3">
                    <ChipEleccion f={f} />
                  </td>
                  <td className={cn("py-2.5 pr-3 text-right tabular-nums", f.pendiente && "text-on-surface-variant")}>
                    {o ? milesK(o.monto_vigente) : "—"}
                    {f.pendiente && "*"}
                    {o?.revision === "AJUSTADO" && (
                      <span title={o.motivo_revision ?? "Ajustada por la jefatura"} className="ml-1 text-label-sm text-retadora">
                        aj.
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    {av === null ? (
                      <span className="text-on-surface-variant">—</span>
                    ) : (
                      <span className="flex flex-col gap-1" title={`${soles(colocado!)} de ${soles(o!.monto_vigente)} al ${fechaCorta(f.avance!.fecha)}`}>
                        <span className="flex items-baseline justify-between gap-2">
                          <span className={cn("text-label-lg tabular-nums", av >= 1 ? "text-success" : "text-on-surface")}>{pct(av)}</span>
                          <span className="text-label-sm text-on-surface-variant tabular-nums">{milesK(colocado!)}</span>
                        </span>
                        <span
                          className="h-1.5 w-28 overflow-hidden rounded-full bg-primary-container"
                          role="progressbar"
                          aria-label={`Avance ${pct(av)}`}
                          aria-valuenow={Math.round(Math.min(1, av) * 100)}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <span
                            className={cn("block h-full rounded-full", av >= 1 ? "bg-success" : f.compromiso?.estado === "CONFIRMADO" ? "bg-ambiciosa" : "bg-retadora")}
                            style={{ width: `${Math.min(1, av) * 100}%` }}
                          />
                        </span>
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="flex items-center gap-3">
                      <span className="h-2 w-24 shrink-0 overflow-hidden rounded-full bg-primary-container" role="img" aria-label={`Probabilidad ${pct(p)}`}>
                        <span className={cn("block h-full rounded-full", colorBarra(f, p))} style={{ width: `${Math.round(p * 100)}%` }} />
                      </span>
                      <span className="tabular-nums">{pct(p)}</span>
                    </span>
                  </td>
                  <td className={cn("py-2.5 text-right tabular-nums", f.pendiente && "text-on-surface-variant")}>
                    {o ? soles(o.bono_soles) : "—"}
                    {f.pendiente && "*"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* compromisos apilados frente a la meta de la agencia */}
      <div className="flex flex-col gap-1.5 pt-1">
        <div className="relative pt-5">
          <span className="absolute top-0 -translate-x-full pr-1.5 text-label whitespace-nowrap text-on-surface" style={{ left: `${(meta / escala) * 100}%` }}>
            Meta agencia {milesK(meta)}
          </span>
          <div className="flex h-9 gap-0.5 overflow-hidden rounded-[10px]">
            {filas.map((f) => {
              const o = enJuego(f);
              if (!o) return null;
              return (
                <span
                  key={f.analista_id}
                  title={`${nombreCorto(f.nombre)} · ${soles(o.monto_vigente)}`}
                  className={cn(
                    "h-full",
                    f.pendiente ? "bg-[repeating-linear-gradient(135deg,var(--color-primary-container)_0_6px,#fff_6px_12px)]" : colorBarra(f, o.probabilidad),
                  )}
                  style={{ width: `${(o.monto_vigente / escala) * 100}%` }}
                />
              );
            })}
          </div>
          <span aria-hidden="true" className="absolute top-4 bottom-0 w-0.5 bg-on-surface" style={{ left: `${(meta / escala) * 100}%` }} />
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-label text-on-surface-variant">
          <span>Compromisos apilados por analista · {soles(total)}</span>
          {filas.some((f) => f.pendiente) && <span>* Propuesta pendiente de tu aprobación</span>}
        </div>
      </div>
    </Panel>
  );
}

function Chequeo({ ok, texto, valor }: { ok: boolean; texto: string; valor: string }) {
  return (
    <li className="flex items-center gap-2.5 text-body">
      <Icono nombre={ok ? "check" : "warning"} className={cn("text-[20px]", ok ? "text-success" : "text-retadora")} />
      <span className="flex-1 text-on-surface">{texto}</span>
      <span className={cn("text-label-lg tabular-nums", ok ? "text-on-surface" : "text-retadora")}>{valor}</span>
    </li>
  );
}

function Revision({ d, filas, recargar }: { d: DetalleCiclo; filas: Fila[]; recargar: () => void }) {
  const qc = useQueryClient();
  const [ajustar, setAjustar] = useState<Fila | null>(null);
  const [rechazar, setRechazar] = useState<Compromiso | null>(null);
  const editable = ["PROPUESTO", "EN_REVISION"].includes(d.ciclo.estado);
  const err = (titulo: string) => (e: unknown) => toast.error(titulo, { description: e instanceof ErrorApi ? e.message : undefined });

  const r = d.resumen;
  const presupuesto = r.presupuesto?.monto_asignado ?? null;
  const pendientes = filas.filter((f) => f.pendiente);
  const sobreBase = filas.filter((f) => f.retadora && f.retadora.monto_vigente >= f.retadora.linea_base).length;
  const revisadas = filas.length - pendientes.length;
  const sumaSinPend = filas.filter((f) => !f.pendiente).reduce((s, f) => s + (f.retadora?.monto_vigente ?? 0), 0);
  const coberturaSin = d.ciclo.meta_agencia > 0 ? sumaSinPend / d.ciclo.meta_agencia : null;
  const cobertura = r.cobertura_meta_agencia;
  const primero = pendientes[0];
  const solicitados = filas.filter((f) => f.compromiso?.estado === "PENDIENTE");

  const aprobar = useMutation({
    mutationFn: async (f: Fila) => {
      for (const o of [f.segura, f.retadora, f.ambiciosa])
        if (o && (o.revision === "PENDIENTE" || o.revision === "DEVUELTO"))
          await api(`/ofertas/${o.oferta_id}/revision`, { method: "POST", body: { decision: "APROBADO" } });
    },
    onSuccess: (_, f) => (recargar(), toast.success(`Metas de ${primerNombre(f.nombre)} aprobadas`)),
    onError: err("No se pudieron aprobar las metas"),
  });
  const enviar = useMutation({
    mutationFn: () => api(`/ciclos/${d.ciclo.ciclo_id}/enviar`, { method: "POST" }),
    onSuccess: () => (recargar(), qc.invalidateQueries({ queryKey: ["ciclos"] }), toast.success("Ciclo enviado a Gerencia")),
    onError: err("No se pudo enviar a Gerencia"),
  });
  const confirmar = useMutation({
    mutationFn: (k: Compromiso) => api(`/compromisos/${k.compromiso_id}/decision`, { method: "POST", body: { decision: "CONFIRMADO" } }),
    onSuccess: (_, k) => (recargar(), toast.success(`Retadora de ${primerNombre(k.analista)} confirmada`)),
    onError: err("No se pudo confirmar el compromiso"),
  });

  return (
    <Panel tono="ia" className="gap-3">
      <h2 className="flex items-center gap-2 text-title-lg text-ambiciosa">
        <Icono nombre="auto_awesome" className="text-[22px]" />
        Revisión del conjunto
      </h2>
      <p className="rounded-[14px] bg-ambiciosa-container/70 px-3.5 py-3 font-mono text-[13px] leading-6 text-on-ambiciosa-container">
        Σ Seguras ≥ meta agencia {milesK(d.ciclo.meta_agencia)}
        <br />Σ bonos ≤ {presupuesto !== null ? soles(presupuesto) : "presupuesto"}
        <br />meta ≥ línea base · mora agencia ≤ {pct(d.ciclo.mora_max_agencia, 1)}
      </p>
      <ul className="flex flex-col gap-2">
        {presupuesto !== null && (
          <Chequeo ok={r.rn10_ok !== false} texto="Bonos de la Segura dentro del presupuesto" valor={`${soles(r.bonos_retadora)} ≤ ${soles(presupuesto)}`} />
        )}
        <Chequeo ok={sobreBase === filas.length} texto="Ninguna meta bajo su línea base" valor={`${sobreBase} de ${filas.length}`} />
        <Chequeo ok={revisadas === filas.length} texto="Metas revisadas" valor={`${revisadas} de ${filas.length}`} />
        {cobertura !== null && (
          <Chequeo
            ok={(pendientes.length ? (coberturaSin ?? 0) : cobertura) >= 1}
            texto="Meta de la agencia cubierta"
            valor={pendientes.length && coberturaSin !== null ? `${pct(coberturaSin)} → ${pct(cobertura)}` : pct(cobertura)}
          />
        )}
      </ul>

      {editable && primero?.retadora && (
        <div className="flex flex-col gap-3 rounded-[18px] bg-tile-amber p-4">
          <p className="text-body text-on-surface text-pretty">
            <strong>Por aprobar, {nombreCorto(primero.nombre)}:</strong> Segura de {soles(primero.retadora.monto_vigente)} con {pct(primero.retadora.probabilidad)} de
            probabilidad y bono de {soles(primero.retadora.bono_soles)}.
            {coberturaSin !== null && cobertura !== null && ` Con ella, las Seguras cubren ${pct(cobertura)} de la meta de la agencia (hoy ${pct(coberturaSin)}).`}
            {pendientes.length > 1 && ` Quedan ${pendientes.length - 1} más.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button roundness="full" size="lg" loading={aprobar.isPending} onClick={() => aprobar.mutate(primero)}>
              Aprobar metas de {primerNombre(primero.nombre)}
            </Button>
            <Button roundness="full" size="lg" variant="outline" className="border-brand-red text-brand-red" onClick={() => setAjustar(primero)}>
              Ajustar
            </Button>
          </div>
        </div>
      )}

      {editable && solicitados.map((f) => (
        <div key={f.compromiso!.compromiso_id} className="flex flex-col gap-3 rounded-[18px] bg-ambiciosa-container/60 p-4">
          <p className="text-body text-on-surface text-pretty">
            <strong>{nombreCorto(f.nombre)} pide la Retadora</strong> de {soles(f.compromiso!.monto_ambiciosa)} ({pct(f.compromiso!.probabilidad)} de probabilidad). Tienes 48 h para responder.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button roundness="full" loading={confirmar.isPending} onClick={() => confirmar.mutate(f.compromiso!)}>
              Confirmar
            </Button>
            <Button roundness="full" variant="outline" onClick={() => setRechazar(f.compromiso!)}>
              Rechazar
            </Button>
          </div>
        </div>
      ))}

      {editable && pendientes.length === 0 && (
        <div className="flex flex-col gap-3 rounded-[18px] bg-tile-mint p-4">
          <p className="text-body text-on-surface text-pretty">Revisaste todas las metas. Envía el ciclo a Gerencia para que apruebe el presupuesto y las publique.</p>
          <Button roundness="full" size="lg" className="w-fit" loading={enviar.isPending} disabled={r.rn10_ok === false} onClick={() => enviar.mutate()}>
            <Icono nombre="send" className="text-[18px]" />
            Enviar a Gerencia
          </Button>
        </div>
      )}
      {!editable && (
        <p className="rounded-[18px] bg-surface-low p-4 text-body text-on-surface-variant">
          Ciclo {ESTADO_CICLO[d.ciclo.estado]?.toLowerCase() ?? d.ciclo.estado}: las metas ya no se pueden ajustar.
        </p>
      )}

      <DialogoAjuste fila={ajustar} cerrar={() => setAjustar(null)} listo={recargar} />
      <DialogoRechazo compromiso={rechazar} cerrar={() => setRechazar(null)} listo={recargar} />
    </Panel>
  );
}

function DialogoAjuste({ fila, cerrar, listo }: { fila: Fila | null; cerrar: () => void; listo: () => void }) {
  const o = fila?.retadora;
  const [monto, setMonto] = useState("");
  const [motivo, setMotivo] = useState("");
  useEffect(() => {
    if (o) setMonto(String(Math.round(o.monto_vigente)));
    setMotivo("");
  }, [o]);
  const guardar = useMutation({
    mutationFn: async () => {
      if (!fila || !o) return;
      await api(`/ofertas/${o.oferta_id}/revision`, { method: "POST", body: { decision: "AJUSTADO", monto: Number(monto), motivo } });
      for (const x of [fila.segura, fila.ambiciosa])
        if (x && (x.revision === "PENDIENTE" || x.revision === "DEVUELTO"))
          await api(`/ofertas/${x.oferta_id}/revision`, { method: "POST", body: { decision: "APROBADO" } });
    },
    onSuccess: () => (listo(), cerrar(), toast.success("Segura ajustada")),
    onError: (e) => toast.error("No se pudo ajustar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });
  const min = o ? Math.round(Math.max(o.linea_base, o.monto_propuesto * 0.9)) : 0;
  const max = o ? Math.round(o.monto_propuesto * 1.1) : 0;

  return (
    <Dialog open={!!fila} onOpenChange={(v) => !v && cerrar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ajustar la Segura de {fila ? primerNombre(fila.nombre) : ""}</DialogTitle>
          <DialogDescription>
            Hasta ±10% de la propuesta ({o ? soles(o.monto_propuesto) : ""}) y nunca bajo la línea base. Entre {soles(min)} y {soles(max)}. La Retadora se aprueba como está.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-label-lg">
            Monto de la Segura (S/)
            <Input type="number" inputMode="numeric" min={min} max={max} step={1000} value={monto} onChange={(e) => setMonto(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1.5 text-label-lg">
            Motivo
            <Textarea rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por ejemplo: cartera agrícola con cosecha en febrero" />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" roundness="full" onClick={cerrar}>
            Cancelar
          </Button>
          <Button roundness="full" loading={guardar.isPending} disabled={!motivo.trim() || !monto} onClick={() => guardar.mutate()}>
            Guardar ajuste
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DialogoRechazo({ compromiso, cerrar, listo }: { compromiso: Compromiso | null; cerrar: () => void; listo: () => void }) {
  const [motivo, setMotivo] = useState("");
  const rechazar = useMutation({
    mutationFn: () => api(`/compromisos/${compromiso!.compromiso_id}/decision`, { method: "POST", body: { decision: "RECHAZADO", motivo } }),
    onSuccess: () => (listo(), cerrar(), setMotivo(""), toast.success("Compromiso rechazado")),
    onError: (e) => toast.error("No se pudo rechazar", { description: e instanceof ErrorApi ? e.message : undefined }),
  });
  return (
    <Dialog open={!!compromiso} onOpenChange={(v) => !v && cerrar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rechazar la Retadora de {compromiso ? primerNombre(compromiso.analista) : ""}</DialogTitle>
          <DialogDescription>El analista verá el motivo y seguirá con su Segura.</DialogDescription>
        </DialogHeader>
        <Textarea rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por ejemplo: mora proyectada sobre el límite" />
        <DialogFooter>
          <Button variant="outline" roundness="full" onClick={cerrar}>
            Cancelar
          </Button>
          <Button variant="destructive" roundness="full" loading={rechazar.isPending} disabled={!motivo.trim()} onClick={() => rechazar.mutate()}>
            Rechazar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Observaciones sacadas de los datos del ciclo y de la última liquidación; no las redacta la IA. */
function Lectura({ filas, liq }: { filas: Fila[]; liq?: Liquidacion }) {
  const notas: string[] = [];
  const nombres = (fs: { nombre: string }[]) => {
    const n = fs.map((f) => nombreCorto(f.nombre));
    return n.length > 1 ? `${n.slice(0, -1).join(", ")} y ${n.at(-1)}` : n[0];
  };

  const ambiciosasBajas = filas.filter((f) => f.compromiso?.estado === "CONFIRMADO" && (f.ambiciosa?.probabilidad ?? 1) < 0.5);
  if (ambiciosasBajas.length)
    notas.push(
      `${nombres(ambiciosasBajas)} ${ambiciosasBajas.length > 1 ? "se comprometieron" : "se comprometió"} a la Retadora con menos de 50% de probabilidad. Conviene darles prospectos de alta aprobación y seguirlos de cerca.`,
    );

  if (liq) {
    const listos = liq.detalle.filter((x) => x.cumple_retadora && !x.comprometido && filas.some((f) => f.analista_id === x.analista_id && f.compromiso?.estado !== "CONFIRMADO"));
    if (listos.length)
      notas.push(
        `${nombres(listos.slice(0, 3).map((x) => ({ nombre: x.analista })))} ${listos.length > 1 ? "superaron" : "superó"} su Segura en ${mesDe(liq.ciclo.periodo_id)} sin comprometerse a la Retadora; ${listos.length > 1 ? "podrían intentarla" : "podría intentarla"}. Conviene conversarlo.`,
      );
  }

  const conRet = filas.filter((f) => f.retadora && !f.pendiente);
  const baja = [...conRet].sort((a, b) => a.retadora!.probabilidad - b.retadora!.probabilidad)[0];
  if (baja && baja.retadora!.probabilidad < 0.6)
    notas.push(`La Segura de ${primerNombre(baja.nombre)} es la menos probable del equipo (${pct(baja.retadora!.probabilidad)}). Revisa con su ruta qué renovaciones puede adelantar.`);

  if (!notas.length) notas.push("Metas dentro de lo esperado y sin compromisos en riesgo.");

  return (
    <section className="flex flex-col gap-3 rounded-[24px] bg-ambiciosa-container/70 p-4 md:p-5">
      <h2 className="flex items-center gap-2 text-title-lg text-ambiciosa">
        <Icono nombre="auto_awesome" className="text-[22px]" />
        Lectura del equipo
      </h2>
      <ul className="flex list-disc flex-col gap-2 pl-5 text-body text-on-surface marker:text-ambiciosa">
        {notas.map((n) => (
          <li key={n} className="text-pretty">
            {n}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MetasEquipo() {
  const qc = useQueryClient();
  const ciclos = useQuery({ queryKey: ["ciclos"], queryFn: () => api<CicloFila[]>("/ciclos") });
  const [cicloId, setCicloId] = useState<number | null>(null);
  // por defecto el ciclo que está en revisión; si no hay, el más reciente
  const elegido = cicloId ?? ciclos.data?.find((c) => ["PROPUESTO", "EN_REVISION"].includes(c.estado))?.ciclo_id ?? ciclos.data?.[0]?.ciclo_id ?? null;
  const detalle = useQuery({ queryKey: ["ciclo", elegido], queryFn: () => api<DetalleCiclo>(`/ciclos/${elegido}`), enabled: elegido !== null });
  const compromisos = useQuery({ queryKey: ["compromisos"], queryFn: () => api<Compromiso[]>("/compromisos") });
  const ultimoLiquidado = ciclos.data?.find((c) => c.estado === "LIQUIDADO");
  const liq = useQuery({
    queryKey: ["liquidacion", ultimoLiquidado?.ciclo_id],
    queryFn: () => api<Liquidacion>(`/ciclos/${ultimoLiquidado!.ciclo_id}/liquidacion`),
    enabled: !!ultimoLiquidado,
  });

  const d = detalle.data;
  const filas = useMemo(() => (d ? filasDe(d, compromisos.data ?? []) : []), [d, compromisos.data]);
  const recargar = () => {
    qc.invalidateQueries({ queryKey: ["ciclo", elegido] });
    qc.invalidateQueries({ queryKey: ["compromisos"] });
    qc.invalidateQueries({ queryKey: ["ciclos"] });
  };

  const visibles = (ciclos.data ?? []).slice(0, 4);
  const retadoras = filas.flatMap((f) => (f.retadora ? [f.retadora] : []));
  const probMedia = retadoras.length ? retadoras.reduce((s, o) => s + o.probabilidad, 0) / retadoras.length : null;
  const costoEsperado = filas.reduce((s, f) => {
    const o = enJuego(f);
    return s + (o ? o.bono_soles * o.probabilidad : 0);
  }, 0);
  const pendientes = filas.filter((f) => f.pendiente).length;
  const presupuesto = d?.resumen.presupuesto?.monto_asignado ?? null;

  return (
    <PantallaJefatura>
      <CabeceraJefatura
        titulo={d ? `Metas del equipo · ${mesDe(d.ciclo.periodo_id)} ${Math.floor(d.ciclo.periodo_id / 100)}` : "Metas del equipo"}
        subtitulo="La Segura es obligatoria; la Retadora, voluntaria."
        fichas={
          d && (
            <>
              <Ficha>{d.ciclo.agencia}</Ficha>
              <Ficha className={pendientes ? "border-retadora/40" : undefined}>
                {filas.length - pendientes} de {filas.length} aprobadas
              </Ficha>
            </>
          )
        }
      />

      {visibles.length > 1 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Ciclos">
          {visibles.map((c) => (
            <button
              key={c.ciclo_id}
              type="button"
              role="tab"
              aria-selected={c.ciclo_id === elegido}
              onClick={() => setCicloId(c.ciclo_id)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-label first-letter:uppercase transition-colors",
                c.ciclo_id === elegido ? "bg-primary text-white" : "border border-outline-variant bg-surface-lowest text-on-surface hover:bg-primary-container",
              )}
            >
              {mesDe(c.periodo_id)} · {ESTADO_CICLO[c.estado] ?? c.estado}
            </button>
          ))}
        </div>
      )}

      {ciclos.isPending || (elegido !== null && detalle.isPending) ? (
        <Cargando />
      ) : ciclos.isError ? (
        <ErrorCarga error={ciclos.error} reintentar={() => ciclos.refetch()} />
      ) : detalle.isError ? (
        <ErrorCarga error={detalle.error} reintentar={() => detalle.refetch()} />
      ) : !d ? (
        <Vacio titulo="Sin ciclos de metas" texto="Cuando el sistema proponga las metas del mes, las verás aquí para revisarlas." />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
            <Kpi titulo="Meta de la agencia" valor={soles(d.ciclo.meta_agencia)} nota={`Colocación de ${mesDe(d.ciclo.periodo_id)}`} />
            <Kpi
              titulo="Comprometido por el equipo"
              valor={soles(d.resumen.suma_retadora)}
              nota={`${pct(d.resumen.cobertura_meta_agencia)} de la meta${pendientes ? ` · falta aprobar ${pendientes}` : ""}`}
              tono={pendientes ? "alerta" : (d.resumen.cobertura_meta_agencia ?? 0) >= 1 ? "ok" : "alerta"}
            />
            <Kpi
              titulo="Probabilidad media de la Segura"
              valor={pct(probMedia)}
              nota={retadoras.length ? `entre ${pct(Math.min(...retadoras.map((o) => o.probabilidad)))} y ${pct(Math.max(...retadoras.map((o) => o.probabilidad)))}` : "—"}
              tono="ok"
            />
            <Kpi
              titulo="Presupuesto de bonos"
              valor={presupuesto !== null ? `${soles(d.resumen.bonos_retadora)} / ${soles(presupuesto).replace("S/ ", "")}` : soles(d.resumen.bonos_retadora)}
              nota={`Costo esperado ${soles(costoEsperado)}`}
              tono={d.resumen.rn10_ok === false ? "alerta" : "ok"}
            />
          </div>

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
            <TablaCompromisos filas={filas} meta={d.ciclo.meta_agencia} />
            <div className="flex flex-col gap-5">
              <Revision d={d} filas={filas} recargar={recargar} />
              <Lectura filas={filas} liq={liq.data} />
            </div>
          </div>
        </>
      )}
    </PantallaJefatura>
  );
}

