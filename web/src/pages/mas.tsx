import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Encabezado, Icono, Pantalla, Tarjeta, TituloPagina } from "@/components/integra/marca";
import { Cargando, Vacio } from "@/components/integra/estados";
import { VistaInforme } from "@/components/integra/informe";
import { api } from "@/lib/api";
import { useHistorial, useInformes } from "@/lib/consultas";
import { mesDe, pct, soles } from "@/lib/formato";
import { useSesion } from "@/lib/sesion";
import type { InformeDetalle } from "@/lib/tipos";

const REGLA: Record<string, string> = {
  "RN-02": "Cumpliste la meta",
  "RN-03": "Compromiso cumplido",
  "RN-04": "Compromiso sin llegar al 85%",
  "RN-05": "Superaste sin compromiso",
  "RN-07": "Retenido por calidad",
  "RN-11": "Plan de acompañamiento",
};

function DetalleInforme({ id, onCerrar }: { id: string | null; onCerrar: () => void }) {
  const q = useQuery({ queryKey: ["informe", id], queryFn: () => api<InformeDetalle>(`/informes/${id}`), enabled: !!id });
  const v = q.data?.versiones.at(-1);
  return (
    <Drawer open={!!id} onOpenChange={(o) => !o && onCerrar()}>
      <DrawerContent className="mx-auto max-h-[88dvh] max-w-[430px]">
        <DrawerHeader>
          <DrawerTitle className="text-title-lg text-primary">Tu informe de {q.data ? mesDe(q.data.periodo_id) : "…"}</DrawerTitle>
          <DrawerDescription>
            Redactado con IA y revisado por tu jefatura. Las cifras resaltadas salen de tus indicadores verificados.
          </DrawerDescription>
        </DrawerHeader>
        <div className="overflow-y-auto px-4 pb-6">{v ? <VistaInforme c={v.contenido} /> : <Cargando bloques={1} />}</div>
      </DrawerContent>
    </Drawer>
  );
}

export function Mas() {
  const { usuario, salir } = useSesion();
  const historial = useHistorial();
  const informes = useInformes();
  const [abierto, setAbierto] = useState<string | null>(null);

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-4 px-page pt-2">
        <TituloPagina titulo="Más" subtitulo={usuario?.nombre} />

        <div className="flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start md:gap-5 lg:gap-6">
        <section className="flex flex-col gap-2">
          <h2 className="text-title-lg text-primary">Mis informes</h2>
          {informes.isPending ? (
            <Cargando bloques={1} />
          ) : !informes.data?.length ? (
            <Vacio titulo="Aún no tienes informes publicados" texto="Tu jefatura publica tu informe mensual después del cierre." />
          ) : (
            informes.data.map((i) => (
              <button
                key={i.informe_id}
                type="button"
                onClick={() => setAbierto(i.informe_id)}
                className="flex items-center gap-3 rounded-[24px] bg-surface-lowest p-4 text-left shadow-card transition-colors hover:bg-surface-low"
              >
                <span className="flex size-11 shrink-0 items-center justify-center rounded-[16px] bg-primary-container text-primary">
                  <Icono nombre="description" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-title text-primary">Informe de {mesDe(i.periodo_id)}</span>
                  <span className="text-body-sm text-on-surface-variant">
                    {i.cifras_ok} de {i.cifras_total} cifras verificadas
                  </span>
                </span>
                <Icono nombre="chevron_right" className="text-on-surface-variant" />
              </button>
            ))
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-title-lg text-primary">Liquidaciones anteriores</h2>
          {historial.isPending ? (
            <Cargando bloques={1} />
          ) : !historial.data?.length ? (
            <Vacio titulo="Sin liquidaciones todavía" texto="Aparecen al cerrar cada ciclo de Mi Meta." />
          ) : (
            <Tarjeta className="gap-0 p-2">
              {historial.data.map((l, i) => (
                <div key={l.periodo_id} className={i ? "border-t border-outline-variant" : ""}>
                  <div className="flex items-center justify-between gap-3 px-2 py-3">
                    <div className="flex min-w-0 flex-col">
                      <span className="text-label-lg text-on-surface first-letter:uppercase">{mesDe(l.periodo_id)}</span>
                      <span className="text-body-sm text-on-surface-variant tabular-nums">
                        {soles(l.colocado_final)} · mora {pct(l.mora_final, 1)}
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-title text-primary tabular-nums">{l.bono_soles > 0 ? soles(l.bono_soles) : `${l.puntos} pts`}</span>
                      <Badge size="sm" variant={l.bloqueado_por_calidad ? "destructive" : l.cumple_retadora ? "success" : "secondary"} className="rounded-full">
                        {REGLA[l.regla_aplicada] ?? l.regla_aplicada}
                      </Badge>
                    </div>
                  </div>
                </div>
              ))}
            </Tarjeta>
          )}
        </section>
        </div>

        <Button variant="secondary" roundness="full" size="xl" className="w-full md:mx-auto md:max-w-sm lg:hidden" onClick={salir}>
          <Icono nombre="logout" className="text-[20px]" />
          Cerrar sesión
        </Button>
        <p className="pb-2 text-center text-label-sm text-on-surface-variant text-pretty">
          Demostración para la Cajathon con datos sintéticos calibrados con el boletín SBS. No son datos reales de clientes.
        </p>
      </main>
      <DetalleInforme id={abierto} onCerrar={() => setAbierto(null)} />
    </Pantalla>
  );
}
