import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { Encabezado, Icono, Pantalla } from "@/components/integra/marca";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { ArtePremio, BOTON_PRIMARIO, BOTON_SECUNDARIO, CATEGORIA, HORARIO, MODALIDAD, TARJETA } from "@/components/integra/premios";
import { api, ErrorApi } from "@/lib/api";
import { claves, usePuntos, useRecompensas, useResumenPremios } from "@/lib/consultas";
import { miles } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { CanjeHecho, HorarioEntrega, ModalidadEntrega, Recompensa } from "@/lib/tipos";

const CAMPO =
  "w-full rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 py-2.5 text-xs font-semibold text-[#202333] focus-visible:border-[#BE123C] focus-visible:ring-2 focus-visible:ring-[#BE123C]/30 focus-visible:outline-none";
const ETIQUETA = "mb-1.5 block text-xs font-bold text-[#202333]";
const TELEFONO = /^\+?[0-9 ]{6,20}$/;

function Paso({ n, titulo, estado }: { n: number; titulo: string; estado: "hecho" | "actual" | "pendiente" }) {
  return (
    <li className="flex min-w-0 items-center gap-2 md:gap-3" aria-current={estado === "actual" ? "step" : undefined}>
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold md:size-8",
          estado === "hecho" && "bg-emerald-600 text-white shadow-xs",
          estado === "actual" && "bg-gradient-to-br from-[#E11D48] to-[#BE123C] text-white ring-4 ring-rose-100",
          estado === "pendiente" && "border border-slate-300 bg-slate-100 text-slate-500",
        )}
      >
        {estado === "hecho" ? <Icono nombre="check" className="text-[16px]" /> : n}
      </span>
      <div className="min-w-0">
        <p
          className={cn(
            "text-[10px] font-bold tracking-wider uppercase",
            estado === "hecho" ? "text-emerald-700" : estado === "actual" ? "text-[#9F1239]" : "text-slate-400",
          )}
        >
          Paso {n}
        </p>
        <p className={cn("truncate text-xs font-bold", estado === "pendiente" ? "text-slate-600" : "text-[#202333]")}>{titulo}</p>
      </div>
    </li>
  );
}

function Pasos({ hecho }: { hecho: boolean }) {
  return (
    <section aria-label="Pasos del proceso de canje" className={cn(TARJETA, "px-3 py-3 md:px-6 md:py-4")}>
      <ol className="grid grid-cols-3 items-center gap-2 md:gap-4">
        <Paso n={1} titulo="Premio elegido" estado="hecho" />
        <Paso n={2} titulo="Confirmar entrega" estado={hecho ? "hecho" : "actual"} />
        <Paso n={3} titulo="Comprobante" estado={hecho ? "hecho" : "pendiente"} />
      </ol>
    </section>
  );
}

function PremioElegido({ r }: { r: Recompensa }) {
  const c = CATEGORIA[r.categoria];
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-200/90 bg-[#F8FAFC] p-3 md:gap-4 md:p-3.5">
      <ArtePremio nombre={r.nombre} categoria={r.categoria} imagen={r.imagen} tamIcono={30} className="h-16 w-20 shrink-0 rounded-xl shadow-xs md:h-20 md:w-28" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-full border bg-white px-2 py-0.5 text-[10px] font-bold", c.chip)}>{c.texto}</span>
          {r.stock !== null && <span className="text-[11px] font-semibold text-emerald-700">Disp. ({r.stock})</span>}
        </div>
        <h3 className="mt-1 font-heading text-sm leading-snug font-extrabold text-[#202333] md:text-base">{r.nombre}</h3>
        {r.descripcion && <p className="text-xs text-slate-500">{r.descripcion}</p>}
      </div>
      <div className="hidden shrink-0 text-right sm:block">
        <span className="block text-[10px] font-bold tracking-wider text-slate-400 uppercase">Precio</span>
        <span className="font-heading text-lg font-extrabold text-[#9F1239] tabular-nums">{miles(r.costo_puntos)} pts</span>
      </div>
    </div>
  );
}

/** Popup de canje realizado: código de seguimiento, entrega y nuevo saldo. */
function PopupCanjeado({ hecho, r, entrega, abierto, onCerrar }: { hecho: CanjeHecho; r: Recompensa; entrega: string; abierto: boolean; onCerrar: () => void }) {
  const navegar = useNavigate();
  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="w-[min(30rem,calc(100vw-2rem))] gap-0 overflow-hidden rounded-[28px] border border-white bg-white p-0 shadow-2xl">
        <div className="relative bg-gradient-to-r from-[#E11D48] via-[#BE123C] to-[#9F1239] px-6 py-5 text-center text-white">
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar"
            className="absolute top-4 right-4 flex size-8 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <Icono nombre="close" className="text-[18px]" />
          </button>
          <span aria-hidden="true" className="mx-auto flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg ring-4 ring-white/25">
            <Icono nombre="check" className="text-[30px]" />
          </span>
          <DialogTitle className="mt-3 font-heading text-xl font-extrabold text-white">¡Canje realizado con éxito!</DialogTitle>
          <DialogDescription className="mt-1 text-xs text-white/90">
            Código de seguimiento: <strong className="text-[#FDE047]">#{hecho.codigo}</strong>
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-4 p-5 md:p-6">
          <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200/90 bg-[#F8FAFC] p-3.5">
            <ArtePremio nombre={r.nombre} categoria={r.categoria} imagen={r.imagen} tamIcono={28} className="h-16 w-20 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1">
              <span className="inline-block rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">En proceso de entrega</span>
              <h3 className="mt-1 font-heading text-sm leading-snug font-extrabold text-[#202333]">{r.nombre}</h3>
              <p className="mt-0.5 text-[11px] text-slate-500">{entrega}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 p-3">
              <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">Puntos canjeados</p>
              <p className="mt-0.5 font-heading text-lg font-extrabold text-[#9F1239] tabular-nums">- {miles(-hecho.puntos)} pts</p>
            </div>
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3">
              <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">Nuevo saldo</p>
              <p className="mt-0.5 font-heading text-lg font-extrabold text-emerald-700 tabular-nums">{miles(hecho.saldo_restante)} pts</p>
            </div>
          </div>
          <div className="flex flex-col gap-2 pt-1">
            <button type="button" onClick={() => navegar("/premios?vista=canjes")} className={cn(BOTON_PRIMARIO, "w-full px-4 py-2.5 text-xs")}>
              Ver en Mis canjes
            </button>
            <button type="button" onClick={() => navegar("/premios")} className={cn(BOTON_SECUNDARIO, "w-full px-4 py-2.5 text-xs")}>
              Seguir explorando premios
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Comprobante (paso 3): queda en la pantalla al cerrar el popup. */
function Comprobante({ hecho, r, entrega }: { hecho: CanjeHecho; r: Recompensa; entrega: string }) {
  return (
    <section className={cn(TARJETA, "mx-auto flex w-full max-w-[680px] flex-col gap-5 p-6 text-center md:p-8")}>
      <span aria-hidden="true" className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 ring-8 ring-emerald-50">
        <Icono nombre="check_circle" relleno className="text-[34px]" />
      </span>
      <div className="flex flex-col items-center gap-1">
        <span className="inline-block rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">Canje registrado · Código #{hecho.codigo}</span>
        <h2 className="pt-1 font-heading text-2xl font-extrabold text-[#202333]">¡Tu canje fue confirmado!</h2>
        <p className="text-sm text-slate-600">Ya reservamos tu premio y notificamos a tu agencia para la entrega.</p>
      </div>
      <div className="flex items-center gap-4 rounded-2xl border border-slate-200/90 bg-[#F8FAFC] p-4 text-left">
        <ArtePremio nombre={r.nombre} categoria={r.categoria} imagen={r.imagen} tamIcono={28} className="h-16 w-20 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <h3 className="font-heading text-sm font-extrabold text-[#202333]">{r.nombre}</h3>
          <p className="text-xs text-slate-500">{entrega}</p>
          <p className="mt-1 text-xs text-slate-600">
            Nuevo saldo: <strong className="text-emerald-700 tabular-nums">{miles(hecho.saldo_restante)} pts</strong>
          </p>
        </div>
        <span className="hidden shrink-0 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800 sm:inline">En proceso</span>
      </div>
      <Link to="/premios" className={cn(BOTON_PRIMARIO, "mx-auto px-5 py-2.5 text-sm")}>
        Volver al catálogo de Premios
      </Link>
    </section>
  );
}

export function ProcesoCanje() {
  const { id } = useParams();
  const qc = useQueryClient();
  const catalogo = useRecompensas();
  const puntos = usePuntos();
  const resumen = useResumenPremios();
  const [modalidad, setModalidad] = useState<ModalidadEntrega>("AGENCIA");
  const [horario, setHorario] = useState<HorarioEntrega>("MANANA");
  const [telefono, setTelefono] = useState("");
  const [nota, setNota] = useState("");
  const [popup, setPopup] = useState(false);

  // el teléfono del último canje llega con el resumen
  const telefonoPrevio = resumen.data?.telefono;
  useEffect(() => {
    if (telefonoPrevio) setTelefono((t) => t || telefonoPrevio);
  }, [telefonoPrevio]);

  const canjear = useMutation({
    mutationFn: (r: Recompensa) =>
      api<CanjeHecho>("/canjes", {
        body: { recompensa_id: r.recompensa_id, modalidad, horario, telefono: telefono.trim() || undefined, nota: nota.trim() || undefined },
      }),
    onSuccess: () => {
      setPopup(true);
      qc.invalidateQueries({ queryKey: claves.puntos });
      qc.invalidateQueries({ queryKey: claves.recompensas });
      qc.invalidateQueries({ queryKey: claves.canjes });
      qc.invalidateQueries({ queryKey: claves.resumenPremios });
    },
    onError: (e) => toast.error("No se pudo canjear", { description: e instanceof ErrorApi ? e.message : undefined }),
  });

  // tras el canje el catálogo se recarga con el stock nuevo: se conserva el premio que se canjeó
  const [elegido, setElegido] = useState<Recompensa | null>(null);
  const actual = catalogo.data?.find((x) => String(x.recompensa_id) === id) ?? null;
  const r = canjear.isSuccess ? elegido : actual;

  const agencia = resumen.data?.agencia ?? "tu agencia";
  const hecho = canjear.data;
  const entrega = `${MODALIDAD[hecho?.modalidad ?? modalidad].texto(agencia)} · ${HORARIO[hecho?.horario ?? horario]}`;
  const saldo = puntos.data?.disponible ?? 0;
  const telefonoInvalido = telefono.trim() !== "" && !TELEFONO.test(telefono.trim());

  const cuerpo = () => {
    if (catalogo.isPending || puntos.isPending) return <Cargando bloques={2} />;
    if (catalogo.isError) return <ErrorCarga error={catalogo.error} reintentar={() => catalogo.refetch()} />;
    if (puntos.isError) return <ErrorCarga error={puntos.error} reintentar={() => puntos.refetch()} />;
    if (!r) return <Vacio titulo="Este premio ya no está en el catálogo" texto="Vuelve a Premios para elegir otro." />;
    if (hecho) return <Comprobante hecho={hecho} r={r} entrega={entrega} />;

    const restante = saldo - r.costo_puntos;
    const puede = !!r.canjeable && !telefonoInvalido;
    return (
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12 lg:gap-5">
        <div className="flex flex-col gap-4 lg:col-span-7 lg:gap-5">
          <section className={cn(TARJETA, "flex flex-col gap-3")}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-heading text-sm font-extrabold text-[#202333]">1. Premio seleccionado</h2>
              <Link to="/premios" className="text-xs font-bold text-[#9F1239] hover:underline">
                Cambiar premio
              </Link>
            </div>
            <PremioElegido r={r} />
          </section>

          <section className={cn(TARJETA, "flex flex-col gap-4")}>
            <h2 className="font-heading text-sm font-extrabold text-[#202333]">2. Modalidad y coordinación de entrega</h2>
            <div role="radiogroup" aria-label="Modalidad de entrega" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(Object.keys(MODALIDAD) as ModalidadEntrega[]).map((m) => (
                <label
                  key={m}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-2xl p-3.5 transition",
                    modalidad === m ? "border-2 border-[#BE123C] bg-rose-50/40" : "border border-slate-200 bg-[#F8FAFC] hover:border-rose-200",
                  )}
                >
                  <input
                    type="radio"
                    name="modalidad"
                    value={m}
                    checked={modalidad === m}
                    onChange={() => setModalidad(m)}
                    className="mt-0.5 accent-[#BE123C]"
                  />
                  <div>
                    <p className="text-xs font-extrabold text-[#202333]">{MODALIDAD[m].texto(agencia)}</p>
                    <p className="mt-0.5 text-[11px] text-slate-600">{MODALIDAD[m].detalle}</p>
                  </div>
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="horario" className={ETIQUETA}>
                  Horario preferido
                </label>
                <select id="horario" value={horario} onChange={(e) => setHorario(e.target.value as HorarioEntrega)} className={cn(CAMPO, "cursor-pointer")}>
                  {(Object.keys(HORARIO) as HorarioEntrega[]).map((h) => (
                    <option key={h} value={h}>
                      {HORARIO[h]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="telefono" className={ETIQUETA}>
                  Teléfono de contacto
                </label>
                <input
                  id="telefono"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={20}
                  placeholder="948 312 604"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  aria-invalid={telefonoInvalido || undefined}
                  aria-describedby={telefonoInvalido ? "telefono-error" : undefined}
                  className={cn(CAMPO, telefonoInvalido && "border-[#BE123C]")}
                />
                {telefonoInvalido && (
                  <p id="telefono-error" className="mt-1 text-[11px] font-semibold text-[#BE123C]">
                    Usa solo números y espacios (mínimo 6).
                  </p>
                )}
              </div>
            </div>
            <div>
              <label htmlFor="nota" className={ETIQUETA}>
                Nota para coordinación (opcional)
              </label>
              <input
                id="nota"
                type="text"
                maxLength={200}
                placeholder="Coordinar entrega al cierre de ruta."
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                className={cn(CAMPO, "font-normal")}
              />
            </div>
          </section>
        </div>

        <aside className={cn(TARJETA, "flex flex-col gap-4 lg:sticky lg:top-6 lg:col-span-5")}>
          <h2 className="font-heading text-base font-extrabold text-[#202333]">Resumen del canje</h2>
          <dl className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="font-medium text-slate-600">Tu saldo actual</dt>
              <dd className="font-bold text-[#202333] tabular-nums">{miles(saldo)} pts</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="truncate font-medium text-slate-600">{r.nombre} (x1)</dt>
              <dd className="shrink-0 font-bold text-[#9F1239] tabular-nums">- {miles(r.costo_puntos)} pts</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="font-medium text-slate-600">Costo de envío / gestión</dt>
              <dd className="font-bold text-emerald-700">Sin costo</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-slate-200 pt-3">
              <dt className="font-bold text-[#202333]">Saldo restante</dt>
              <dd className={cn("font-heading text-2xl font-extrabold tabular-nums", restante >= 0 ? "text-emerald-700" : "text-[#BE123C]")}>{miles(restante)} pts</dd>
            </div>
          </dl>
          {r.canjeable ? (
            <p className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/80 p-3 text-[11px] text-amber-950">
              <Icono nombre="info" className="text-[16px] text-amber-600" />
              <span>
                Al confirmar, se descontarán <strong>{miles(r.costo_puntos)} pts</strong> de tu saldo y recibirás tu código de seguimiento al instante.
              </span>
            </p>
          ) : (
            <p role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] text-[#9F1239]">
              <Icono nombre="error" className="text-[16px]" />
              <span>
                {r.motivo === "Puntos insuficientes"
                  ? `Te faltan ${miles(r.costo_puntos - saldo)} pts para este premio.`
                  : (r.motivo ?? "Este premio no se puede canjear ahora.")}
              </span>
            </p>
          )}
          <button
            type="button"
            disabled={!puede || canjear.isPending}
            onClick={() => {
              setElegido(r);
              canjear.mutate(r);
            }}
            className={cn(BOTON_PRIMARIO, "w-full px-4 py-3 text-sm shadow-md shadow-rose-600/20")}
          >
            {canjear.isPending ? (
              <>
                <Icono nombre="progress_activity" className="animate-spin text-[18px]" />
                Canjeando…
              </>
            ) : (
              <>
                <Icono nombre="redeem" className="text-[18px]" />
                Confirmar canje ({miles(r.costo_puntos)} pts)
              </>
            )}
          </button>
          <Link to="/premios" className={cn(BOTON_SECUNDARIO, "w-full px-4 py-2.5 text-xs")}>
            Cancelar y volver
          </Link>
        </aside>
      </div>
    );
  };

  return (
    <Pantalla>
      <Encabezado />
      <main className="relative z-10 flex flex-col gap-3 px-page pt-2 md:gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <Link to="/premios" className="inline-flex items-center gap-1 self-start text-xs font-bold text-[#9F1239] hover:underline">
              <Icono nombre="arrow_back" className="text-[16px]" />
              Volver al catálogo de Premios
            </Link>
            <h1 className="font-heading text-lg leading-tight font-extrabold text-on-surface md:text-2xl md:tracking-tight">Proceso de canje</h1>
            <p className="text-[11px] font-medium text-slate-600 md:text-xs">Confirma los datos de entrega y valida tus puntos antes de generar tu comprobante.</p>
          </div>
          {puntos.data && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/95 px-3 py-1.5 text-[11px] font-semibold text-slate-700 shadow-2xs md:px-3.5 md:py-2 md:text-xs">
              <span aria-hidden="true" className="size-2 rounded-full bg-emerald-600" />
              Saldo disponible: <strong className="text-[#202333] tabular-nums">{miles(hecho ? hecho.saldo_restante : saldo)} pts</strong>
            </span>
          )}
        </div>
        <Pasos hecho={!!hecho} />
        {cuerpo()}
      </main>
      {hecho && r && <PopupCanjeado hecho={hecho} r={r} entrega={entrega} abierto={popup} onCerrar={() => setPopup(false)} />}
    </Pantalla>
  );
}
