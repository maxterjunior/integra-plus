import { useState } from "react";
import { Link } from "react-router";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { useEventos, useMiMeta, useMisiones } from "@/lib/consultas";
import { fechaCorta } from "@/lib/formato";
import { Icono } from "./marca";

interface Aviso {
  icono: string;
  titulo: string;
  texto: string;
  a: string;
}

/** Campana con los avisos que salen de los datos: compromiso, misiones por validar y coyuntura. */
export function Avisos() {
  const [abierto, setAbierto] = useState(false);
  const meta = useMiMeta();
  const misiones = useMisiones();
  const eventos = useEventos();

  const avisos: Aviso[] = [];
  const k = meta.data?.compromiso;
  if (k?.estado === "PENDIENTE")
    avisos.push({ icono: "hourglass_top", titulo: "Compromiso por confirmar", texto: "Tu jefatura tiene 48 horas para confirmar tu compromiso con la Ambiciosa.", a: "/metas" });
  if (k?.estado === "CONFIRMADO")
    avisos.push({ icono: "verified", titulo: "Compromiso confirmado", texto: "Vas por la Ambiciosa este mes. Si llegas al 85% cobras parte del extra.", a: "/metas" });
  for (const m of misiones.data ?? []) {
    if (m.estado === "EN_VALIDACION")
      avisos.push({ icono: "fact_check", titulo: `${m.nombre}: en validación`, texto: "Tu jefatura está revisando las evidencias que cargaste.", a: "/ruta" });
  }
  for (const e of eventos.data ?? []) {
    if (["PROPUESTO", "VALIDADO_JEFATURA", "ACTIVO"].includes(e.estado))
      avisos.push({
        icono: "thunderstorm",
        titulo: e.estado === "ACTIVO" ? "Modo Coyuntura activo" : "Posible ajuste por coyuntura",
        texto: `${e.nombre}, desde el ${fechaCorta(e.fecha_inicio)}. ${e.estado === "ACTIVO" ? "Tus metas ya están ajustadas." : "Gerencia evalúa ajustar las metas de la agencia."}`,
        a: "/metas?tab=contexto",
      });
  }

  return (
    <>
      <button
        type="button"
        aria-label={avisos.length ? `Avisos: ${avisos.length} nuevos` : "Avisos"}
        onClick={() => setAbierto(true)}
        className="relative inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-outline-variant bg-surface-lowest text-on-surface shadow-sm transition-colors hover:bg-primary-container"
      >
        <Icono nombre="notifications" className="text-[22px]" />
        {avisos.length > 0 && <span className="absolute top-2 right-2.5 size-2 rounded-full bg-brand-red ring-2 ring-surface-lowest" />}
      </button>
      <Drawer open={abierto} onOpenChange={setAbierto}>
        <DrawerContent className="mx-auto max-w-[430px] md:max-w-xl">
          <DrawerHeader>
            <DrawerTitle className="text-title-lg text-primary">Avisos</DrawerTitle>
            <DrawerDescription>{avisos.length ? "Lo que pasó con tus metas y misiones." : "No tienes avisos nuevos."}</DrawerDescription>
          </DrawerHeader>
          <ul className="flex flex-col gap-2 px-4 pb-6">
            {avisos.map((a) => (
              <li key={a.titulo}>
                <Link
                  to={a.a}
                  onClick={() => setAbierto(false)}
                  className="flex items-start gap-3 rounded-[20px] bg-tile-rose px-4 py-3 transition-colors hover:bg-primary-container"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-lowest text-brand-red">
                    <Icono nombre={a.icono} />
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="text-label-lg text-primary">{a.titulo}</span>
                    <span className="text-body-sm text-on-surface-variant text-pretty">{a.texto}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </DrawerContent>
      </Drawer>
    </>
  );
}
