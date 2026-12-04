import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { RollingDigits } from "@/components/text/rolling-digits";
import { Avisos } from "@/components/integra/avisos";
import { BarraHero, CerroMeta, Destello, Encabezado, Icono, Pantalla, Tarjeta } from "@/components/integra/marca";
import { Cargando, ErrorCarga } from "@/components/integra/estados";
import { useMiMeta, useMisiones, usePuntos } from "@/lib/consultas";
import { iniciales, mesMayus, mesDe, miles, pct, primerNombre, soles } from "@/lib/formato";
import { useSesion } from "@/lib/sesion";
import { useIr } from "@/lib/usar";
import type { Mision } from "@/lib/tipos";

const ORIGEN: Record<string, string> = {
  META_RETADORA: "por cumplir tu meta Segura",
  META_SEGURA: "por llegar al piso de tu meta Segura",
  META_TRAMO: "por tu avance en la Retadora",
  MISION: "por completar una misión",
  RECUPERACION: "por recuperar clientes en mora",
  PISO_COYUNTURA: "por tu esfuerzo en coyuntura",
  COLABORACION: "por ayudar a un colega con su duda",
  APRENDIZAJE: "por completar un curso",
};

/** Pasos de una misión: confirmada → evidencias → validada. */
function pasosMision(m: Mision) {
  const orden = ["CONFIRMADA", "EN_CURSO", "EN_VALIDACION", "CUMPLIDA"];
  const i = orden.indexOf(m.estado);
  return { hechos: m.estado === "CUMPLIDA" ? 3 : Math.max(1, i), texto: m.estado === "EN_VALIDACION" ? "Evidencias enviadas, falta validación" : m.estado === "CUMPLIDA" ? "Misión cumplida" : "Carga tus evidencias" };
}

function Pasos({ hechos }: { hechos: number }) {
  return (
    <div className="mt-1.5 flex items-center pr-2" aria-label={`Progreso ${hechos} de 3 pasos`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className="contents">
          {i > 0 && <span className={i < hechos ? "h-0.5 flex-1 bg-primary" : "h-0.5 flex-1 bg-outline-variant"} />}
          {i < hechos ? (
            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-white">
              <Icono nombre="check" className="text-[13px]" />
            </span>
          ) : (
            <span className="size-5 shrink-0 rounded-full bg-surface-high" />
          )}
        </span>
      ))}
    </div>
  );
}

export function Inicio() {
  const { usuario } = useSesion();
  const ir = useIr();
  const meta = useMiMeta();
  const misiones = useMisiones();
  const puntos = usePuntos();

  const retadora = meta.data?.ofertas.find((o) => o.nivel_meta === "RETADORA");
  const colocado = meta.data?.avance?.colocado ?? 0;
  const avance = retadora ? colocado / retadora.monto_vigente : 0;
  const activa = misiones.data?.find((m) => ["CONFIRMADA", "EN_CURSO", "EN_VALIDACION"].includes(m.estado));
  const reciente = puntos.data?.movimientos.find((m) => m.puntos > 0);
  const nombre = usuario ? primerNombre(usuario.nombre) : "";

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-4 px-page pt-2">
        <section aria-label="Perfil" className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="flex size-16 shrink-0 items-center justify-center rounded-full border-2 border-surface-lowest bg-primary text-title-lg text-white shadow-sm">
              {usuario ? iniciales(usuario.nombre) : ""}
            </span>
            <div className="flex flex-col">
              <div className="inline-flex items-center gap-1.5">
                <h1 className="text-headline text-primary">Hola, {nombre}</h1>
                <Icono nombre="waving_hand" relleno className="text-[20px] text-gold" />
              </div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-body-sm text-on-surface-variant">
                <Icono nombre="location_on" className="text-[15px]" />
                {meta.data?.ciclo.agencia ?? "…"}
              </div>
            </div>
          </div>
          <Avisos />
        </section>

        {meta.isPending ? (
          <Cargando />
        ) : meta.isError ? (
          <ErrorCarga error={meta.error} reintentar={() => meta.refetch()} />
        ) : !retadora ? (
          <Tarjeta>
            <h2 className="text-title text-primary">Tus metas aún no están publicadas</h2>
            <p className="text-body-sm text-on-surface-variant">{meta.data.puedeComprometerse.motivo}</p>
          </Tarjeta>
        ) : (
          <div className="flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start md:gap-5 lg:gap-6">
            <section
              aria-label={`Meta Segura de ${mesDe(meta.data.ciclo.periodo_id)}`}
              className="relative flex flex-col gap-3 overflow-hidden rounded-[24px] bg-gradient-to-br from-brand-red to-primary p-4 pb-20 text-white shadow-hero md:min-h-[300px] md:p-6 md:pb-24 lg:min-h-[340px] lg:pb-36"
            >
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-label-sm tracking-wide uppercase opacity-95">META RETADORA · {mesMayus(meta.data.ciclo.periodo_id)}</span>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface-lowest px-2.5 py-1 text-label-sm text-on-success-container shadow-sm">
                  <span className="size-2 rounded-full bg-success" />
                  {meta.data.ciclo.estado === "PUBLICADO" ? "En curso" : "Cerrado"}
                </span>
              </div>
              <div className="relative z-10 flex flex-wrap items-baseline gap-2">
                <RollingDigits value={colocado} format={soles} className="text-display tabular-nums" variant="count" startOnView />
                <span className="text-body tabular-nums opacity-90">de {soles(retadora.monto_vigente)}</span>
              </div>
              <div className="relative z-10">
                <BarraHero valor={avance} etiqueta="Avance de la meta Segura" />
              </div>
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-label tabular-nums">{pct(avance)} alcanzado</span>
                <span className="text-body-sm tabular-nums opacity-95">
                  {colocado >= retadora.monto_vigente ? (
                    <strong className="font-semibold">¡Meta superada!</strong>
                  ) : (
                    <>
                      Faltan <strong className="font-semibold">{soles(retadora.monto_vigente - colocado)}</strong>
                    </>
                  )}
                </span>
              </div>
              <CerroMeta />
            </section>

            <div className="flex flex-col gap-4">
            <section aria-label="Siguiente paso" className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-headline text-primary">Tu siguiente paso</h2>
                <span className="text-body-sm text-on-surface-variant">Esta semana</span>
              </div>
              <Tarjeta>
                {activa ? (
                  <div className="flex items-center gap-3">
                    <div className="flex size-12 shrink-0 items-center justify-center rounded-[16px] bg-primary-container text-primary">
                      <Icono nombre="fact_check" className="text-[24px]" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <h3 className="text-title leading-tight text-primary">{activa.nombre}</h3>
                      <span className="text-body-sm text-on-surface-variant">{pasosMision(activa).texto}</span>
                      <Pasos hechos={pasosMision(activa).hechos} />
                    </div>
                    <div className="relative flex size-16 shrink-0 items-center justify-center">
                      <Destello className="absolute -top-1 -right-1 size-4" />
                      <img src="/img/medalla.png" alt="" className="size-14 rounded-[12px] object-contain mix-blend-multiply" />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <div className="flex size-12 shrink-0 items-center justify-center rounded-[16px] bg-primary-container text-primary">
                      <Icono nombre="sync" className="text-[24px]" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <h3 className="text-title leading-tight text-primary">Acércate a tu Segura</h3>
                      <span className="text-body-sm text-on-surface-variant">Simula cuántas renovaciones necesitas para llegar.</span>
                    </div>
                  </div>
                )}
                <Button onClick={ir(activa ? "/ruta" : "/metas?tab=simulador")} roundness="full" size="lg" className="w-full text-label-lg">
                  {activa ? "Ver siguiente hito" : "Abrir simulador"}
                  <Icono nombre="chevron_right" className="text-[18px]" />
                </Button>
              </Tarjeta>
            </section>

            {reciente && (
              <Link to="/premios" className="flex items-center gap-3 rounded-[24px] bg-surface-lowest p-4 shadow-card transition-colors hover:bg-surface-low">
                <div className="relative flex size-14 shrink-0 items-center justify-center rounded-[16px] bg-primary-container/70">
                  <Destello className="absolute -top-1.5 -right-1.5 size-4" />
                  <img src="/img/medalla.png" alt="" className="size-11 rounded-[12px] object-contain mix-blend-multiply" />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <h3 className="text-title text-primary">Reconocimiento reciente</h3>
                  <p className="text-body-sm text-on-surface-variant text-pretty">
                    Sumaste {miles(reciente.puntos)} puntos {ORIGEN[reciente.origen] ?? ""}.
                  </p>
                </div>
                <Icono nombre="chevron_right" className="shrink-0 text-on-surface-variant" />
              </Link>
            )}
            </div>
          </div>
        )}
      </main>
    </Pantalla>
  );
}
