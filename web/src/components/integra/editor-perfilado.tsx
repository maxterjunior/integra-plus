import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Icono } from "@/components/integra/marca";
import { Campo, conValor, Version } from "@/components/integra/parametros";
import { toast } from "@/components/ui/toast";
import { api, ErrorApi } from "@/lib/api";
import { nivelBonito } from "@/lib/formato";
import { cn } from "@/lib/utils";

type Json = Record<string, any>;
/** kpi.get_parametros_perfil: versión vigente e historial de cada regla del perfilado. */
export type ParametrosPerfil = Record<string, { vigente: { id: number; version: number; parametros: Json }; versiones: { id: number; version: number }[] }>;

export const SENAL: Record<string, string> = {
  caida_colocacion: "Caída de colocación",
  caida_visitas: "Menos visitas de campo",
  caida_expedientes: "Menos expedientes",
  ausencias_no_programadas: "Permisos repentinos",
  cancelaciones_anticipadas: "Clientes que prepagan y no renuevan",
  meses_sin_bono: "Meses seguidos sin bono",
  competencia_zona: "Competencia activa en su zona",
  saturacion: "Cartera saturada",
  estancamiento: "Sin ascenso en su plazo",
};
const INDICADOR: Record<string, string> = { CAPSULAS: "cápsulas", PRACTICAS: "prácticas" };

export const titulo = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");
export const etiquetaSenal = (k: string) => SENAL[k] ?? titulo(k);

/**
 * Editor de las reglas del perfilado (PERFIL_CATEGORIAS y PERFIL_PONDERACION). Con `alCerrar` va dentro de un diálogo
 * (pantalla de Perfilado); sin él, embebido en el mantenedor de Parámetros de Gerencia.
 */
export function EditorPerfilado({ parametros, alCerrar, tituloId }: { parametros: ParametrosPerfil; alCerrar?: () => void; tituloId: string }) {
  const qc = useQueryClient();
  const originalCat = parametros.PERFIL_CATEGORIAS?.vigente.parametros ?? {};
  const originalPon = parametros.PERFIL_PONDERACION?.vigente.parametros ?? {};
  const [cat, setCat] = useState<Json>(originalCat);
  const [pon, setPon] = useState<Json>(originalPon);
  const [motivo, setMotivo] = useState("");
  const categorias = Object.entries(cat).sort((a, b) => (a[1].orden ?? 0) - (b[1].orden ?? 0));
  const umbrales = Object.entries(pon.fuga?.umbrales ?? {} as Record<string, number>).sort((a, b) => (a[1] as number) - (b[1] as number));
  const cambios = [
    ...(JSON.stringify(cat) !== JSON.stringify(originalCat) ? (["PERFIL_CATEGORIAS"] as const) : []),
    ...(JSON.stringify(pon) !== JSON.stringify(originalPon) ? (["PERFIL_PONDERACION"] as const) : []),
  ];
  const modificadas = Object.entries(parametros).filter(([, r]) => r.vigente.version > 1).map(([k]) => k);

  const terminar = (texto: string) => {
    qc.invalidateQueries({ queryKey: ["perfil"] });
    qc.invalidateQueries({ queryKey: ["perfil-parametros"] });
    toast.success(texto);
    alCerrar?.();
  };
  const fallo = (e: unknown) => toast.error("No se guardaron los parámetros", { description: e instanceof ErrorApi ? e.message : undefined });

  const guardar = useMutation({
    mutationFn: async () => {
      for (const codigo of cambios)
        await api(`/perfil/parametros/${codigo}`, { method: "PUT", body: { parametros: codigo === "PERFIL_CATEGORIAS" ? cat : pon, motivo: motivo || undefined } });
    },
    onSuccess: () => terminar("Parámetros actualizados: el perfil ya usa la versión nueva"),
    onError: fallo,
  });
  const restablecer = useMutation({
    mutationFn: async () => {
      for (const codigo of modificadas) await api(`/perfil/parametros/${codigo}`, { method: "PUT", body: { restablecer: true, motivo: "Restablecer valores iniciales" } });
    },
    onSuccess: () => terminar("Se restablecieron los valores iniciales"),
    onError: fallo,
  });

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (cambios.length) guardar.mutate();
  }

  const ocupado = guardar.isPending || restablecer.isPending;

  return (
    <form onSubmit={enviar} className={cn("flex flex-col", !alCerrar && "gap-4")}>
      {alCerrar ? (
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-outline-variant bg-surface-lowest px-5 py-4 md:px-6">
          <div className="flex flex-col gap-1">
            <h1 id={tituloId} className="font-display text-headline text-primary">
              Parámetros del perfilado
            </h1>
            <p className="text-body-sm text-on-surface-variant">
              Los cambios aplican al instante y quedan en la bitácora.
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={alCerrar}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-primary-container hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icono nombre="close" />
          </button>
        </header>
      ) : (
        <p id={tituloId} className="text-body-sm text-on-surface-variant text-pretty">
          Cartera ideal por categoría, pesos del índice de desempeño y del riesgo de fuga. Los cambios se aplican al instante al perfilado y quedan en la bitácora.
        </p>
      )}

      <div className={cn("flex flex-col gap-8", alCerrar && "px-5 py-5 md:px-6")}>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-title text-primary">
            Cartera ideal y supuestos por categoría
            <Version n={parametros.PERFIL_CATEGORIAS?.vigente.version} />
          </legend>
          <div className="grid gap-3 lg:grid-cols-3">
            {categorias.map(([k, v]) => (
              <div key={k} className="flex flex-col gap-3 rounded-[20px] bg-surface-lowest p-4 shadow-[0_4px_14px_-6px_rgb(139_0_41/0.12)]">
                <span className="text-title text-on-surface">{nivelBonito(k)}</span>
                <div className="grid grid-cols-2 gap-2">
                  <Campo etiqueta="Saldo mínimo" valor={v.saldo?.[0] ?? null} onCambio={(x) => setCat((c) => conValor(c, [k, "saldo", 0], x))} paso="1000" moneda />
                  <Campo etiqueta="Saldo máximo" valor={v.saldo?.[1] ?? null} min={1} onCambio={(x) => setCat((c) => conValor(c, [k, "saldo", 1], x))} paso="1000" moneda />
                  <Campo etiqueta="Clientes mínimo" valor={v.clientes?.[0] ?? null} onCambio={(x) => setCat((c) => conValor(c, [k, "clientes", 0], x))} paso="1" />
                  <Campo etiqueta="Clientes máximo" valor={v.clientes?.[1] ?? null} min={1} onCambio={(x) => setCat((c) => conValor(c, [k, "clientes", 1], x))} paso="1" />
                  <Campo etiqueta="Meta de crecimiento" valor={v.meta_crecimiento_mensual ?? null} onCambio={(x) => setCat((c) => conValor(c, [k, "meta_crecimiento_mensual"], x))} paso="500" moneda />
                  <Campo etiqueta="Mora máxima" valor={v.mora_max ?? null} escala={100} max={100} onCambio={(x) => setCat((c) => conValor(c, [k, "mora_max"], x))} paso="0.1" sufijo="%" />
                  <Campo etiqueta={`Mínimo de ${INDICADOR[v.formacion?.indicador] ?? String(v.formacion?.indicador ?? "formación").toLowerCase()}`} valor={v.formacion?.minimo ?? null} min={1} onCambio={(x) => setCat((c) => conValor(c, [k, "formacion", "minimo"], x))} paso="1" />
                  <Campo etiqueta="Peso señal clave" valor={v.fuga?.multiplicador ?? null} onCambio={(x) => setCat((c) => conValor(c, [k, "fuga", "multiplicador"], x))} paso="0.5" sufijo="×" />
                </div>
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-title text-primary">
            Peso de cada dimensión del desempeño
            <Version n={parametros.PERFIL_PONDERACION?.vigente.version} />
          </legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {Object.entries(pon.desempeno ?? {}).map(([k, d]: [string, any]) => (
              <Campo key={k} etiqueta={titulo(k)} valor={d.peso} escala={100} onCambio={(x) => setPon((p) => conValor(p, ["desempeno", k, "peso"], x))} paso="1" sufijo="%" />
            ))}
          </div>
          <p className="text-label-sm text-on-surface-variant">Los pesos se normalizan: no hace falta que sumen 100%.</p>
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-title text-primary">Riesgo de fuga</legend>
          <h3 className="text-label-lg text-on-surface">Desde qué puntaje cambia el nivel</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {umbrales.slice(1).map(([k, u]) => (
              <Campo key={k} etiqueta={`Riesgo ${k.toLowerCase()}`} valor={u as number} escala={100} max={100} onCambio={(x) => setPon((p) => conValor(p, ["fuga", "umbrales", k], x))} paso="1" sufijo="/100" />
            ))}
          </div>
          <h3 className="mt-3 text-label-lg text-on-surface">Peso de cada señal</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {Object.entries(pon.fuga?.senales ?? {}).map(([k, s]: [string, any]) => (
              <Campo key={k} etiqueta={etiquetaSenal(k)} valor={s.peso} escala={100} onCambio={(x) => setPon((p) => conValor(p, ["fuga", "senales", k, "peso"], x))} paso="1" sufijo="%" />
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${tituloId}-motivo`} className="text-label-sm text-on-surface-variant">
            Motivo del cambio (opcional)
          </label>
          <input
            id={`${tituloId}-motivo`}
            value={motivo}
            maxLength={500}
            onChange={(e) => setMotivo(e.target.value)}
            className="h-10 rounded-[12px] border border-outline-variant bg-surface-lowest px-3 text-body outline-none focus:border-primary"
          />
        </div>
      </div>

      <footer
        className={cn(
          "sticky bottom-0 z-10 flex items-center justify-between gap-2 border-outline-variant bg-surface-lowest",
          alCerrar ? "border-t px-5 py-3 md:px-6" : "-mx-1 rounded-[20px] border px-4 py-3 shadow-card",
        )}
      >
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
