import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { VistaInformeJefatura, type ContenidoInforme } from "@/components/integra/informe";
import { Icono } from "@/components/integra/marca";
import { coincide, FiltroRapido } from "@/components/integra/filtro-rapido";
import { Cargando, ErrorCarga, Vacio } from "@/components/integra/estados";
import { CabeceraJefatura, NAV_GERENCIA, NAV_INSTITUCIONAL, NAV_JEFATURA, PantallaJefatura } from "@/components/integra/jefatura";
import { toast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";
import { api, ErrorApi } from "@/lib/api";
import { fechaCorta, mesDe, miles, nivelBonito, pct, soles, solesMil } from "@/lib/formato";
import { editaPerfilado, esGerencia, useSesion } from "@/lib/sesion";
import { cn } from "@/lib/utils";

// ----------------------------------------------------------------------------- tipos (kpi.get_perfil_analistas)
type Num = number | null;

interface Senal {
  valor: Num;
  puntaje: Num;
  peso: number;
}

interface PerfilAnalista {
  analista_id: string;
  agencia_id: number;
  nombre: string;
  agencia: string;
  zona: string;
  zona_tipo: string;
  perfil: {
    categoria: string;
    segmento: string;
    fecha_ingreso: string;
    antiguedad_anios: number;
    rango_antiguedad: [number, Num];
    edad: Num;
    ascensos: number;
    ultimo_ascenso: string | null;
    en_categoria_desde: string | null;
    reingresos: number;
  };
  cartera: {
    saldo: Num;
    clientes: Num;
    creditos: Num;
    ticket_promedio: Num;
    pct_negocio: number;
    pct_personal: number;
    recurrentes_pct: Num;
    antiguedad_clientes_anios: Num;
    saturacion_saldo: Num;
    saturacion_clientes: Num;
    ideal: { saldo: [number, number]; clientes: [number, number] };
  };
  calidad: {
    mora_temprana: Num;
    mora: Num;
    mora_dura: Num;
    mora_max: Num;
    tramos_dias: { temprana: number; mora: number; dura: number };
    provision: Num;
    provision_pct: Num;
    refinanciado_pct: Num;
    tasa_promedio: Num;
    tasa_devolucion: Num;
  };
  productividad: {
    colocacion: Num;
    meta: Num;
    nivel_meta: string;
    cumplimiento_meta: Num;
    crecimiento_mensual: Num;
    meta_crecimiento: Num;
    desembolsos: Num;
    clientes_nuevos: Num;
    tasa_renovacion: Num;
  };
  incentivos: {
    bono_ultimo: Num;
    bonos: { periodo: number; bono: number }[];
    meses_sin_bono: Num;
    distancia_meta: Num;
    formacion: { tipo: string; indicador: string; valor: Num; minimo: Num };
    misiones_cumplidas: number;
    nivel: string | null;
    puntos_12m: Num;
    reconocimientos: number;
    ultimo_reconocimiento: string | null;
  };
  actividad: {
    colocacion_reciente: Num;
    colocacion_base: Num;
    expedientes_reciente: Num;
    expedientes_base: Num;
    visitas_reciente: Num;
    visitas_base: Num;
    ausencias_no_programadas: { dias: number; veces: number };
    cancelaciones_anticipadas: number;
    competencia: { periodo: number; entidad: string; tipo: string; intensidad: number; detalle: string }[];
  };
  desempeno: { indice: Num; dimensiones: Record<string, { puntaje: number; peso: number; metricas: Record<string, number> }> | null };
  fuga: {
    puntaje: Num;
    nivel: string;
    nivel_tipico: string | null;
    motivo_tipico: string | null;
    senal_clave: string | null;
    motivos: string[];
    senales: Record<string, Senal>;
    costo_salida: string | null;
    prioridad_retencion: Num;
  };
  /** Modelo de fuga × costo de perderlo (postgres/ret); null si el mes no está puntuado. */
  retencion: Retencion | null;
}

interface Retencion {
  prioridad: number;
  prob_3m: number;
  perdida_esperada: number;
  costo: {
    total: number;
    cartera_se_lleva: number;
    mora_huerfana: number;
    reemplazo: number;
    saldo: number;
    pct_recurrente: number;
    pct_fiel: number;
    saldo_queda: number;
    provision_incremental: number;
    coloc_mensual: number;
    coloc_nuevo: number;
  };
  causas: { variable: string; valor: number; aporte: number; texto: string }[];
  acciones: string[];
  monto_sugerido: number;
  /** Lo que aportó a la Caja en 12 meses (postgres/ret/aporte_caja.sql); null si no tuvo cartera. */
  aporte: Aporte | null;
}

interface Aporte {
  total: number;
  mensual: number;
  meses: number;
  saldo_promedio: number;
  margen: number;
  provision: number;
  costo_analista: number;
}

/** Supuestos del costo de salida, del aporte y del fondo (ret.parametro_version). */
interface ParametrosRetencion {
  margen_financiero_anual: number;
  tasa_arrastre_recurrentes: number;
  aumento_mora_huerfana: number;
  costo_seleccion: number;
  costo_capacitacion: number;
  meses_vacante: number;
  meses_rampa: number;
  anios_saldo_por_sol: number;
  fondo_pct_bolsa: number;
  tope_por_analista: number;
  umbral_perdida_esperada: number;
  costo_analista_mensual?: number;
}

interface RetencionGeneral {
  modelo: { version: string; datos: string; auc: number; auc_maximo: number; captura_top20: number; tasa_base: number } | null;
  periodo_bolsa: number;
  parametros: ParametrosRetencion | null;
  notas?: Record<string, string> | null;
  tramos_provision?: { tasa: number; hasta: number | null; categoria: string }[] | null;
  fondo: { agencia_id: number; agencia: string; bolsa: number; fondo: number; sugerido: number }[];
}

interface RespuestaPerfil {
  periodo: number;
  reglas: Record<string, { id: number; version: number }>;
  retencion: RetencionGeneral;
  analistas: PerfilAnalista[];
}

type Json = Record<string, any>;
type Parametros = Record<string, { vigente: { id: number; version: number; parametros: Json }; versiones: { id: number; version: number }[] }>;

// ----------------------------------------------------------------------------- textos
const SENAL: Record<string, string> = {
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
const METRICA: Record<string, string> = {
  cumplimiento_meta: "Cumplimiento de meta",
  cumplimiento_crecimiento: "Crecimiento vs. meta",
  desembolsos: "Desembolsos",
  clientes_nuevos: "Clientes nuevos",
  tasa_renovacion: "Tasa de renovación",
  mora_vs_max: "Mora vs. su máximo",
  mora_temprana: "Mora temprana",
  mora: "Mora",
  mora_dura: "Mora dura",
  provision_pct: "Provisión",
  refinanciado_pct: "Refinanciados",
  tasa_devolucion: "Devolución de expedientes",
  uso_capacidad: "Uso de su capacidad",
  recurrentes_pct: "Clientes recurrentes",
  antiguedad_clientes: "Antigüedad de clientes",
  formacion_vs_minimo: "Formación vs. mínimo",
  misiones_cumplidas: "Misiones cumplidas",
  puntos_12m: "Puntos 12 meses",
  reconocimientos: "Reconocimientos",
};
/** Nombre de los indicadores de formación tal como se leen en pantalla. */
const INDICADOR: Record<string, string> = { CAPSULAS: "cápsulas", PRACTICAS: "prácticas" };
const COSTO: Record<string, string> ={ BAJO: "Bajo", MEDIO: "Medio", ALTO: "Alto", MUY_ALTO: "Muy alto" };
const ROL_TEXTO: Record<string, string> = { RRHH: "Recursos Humanos", COMITE: "Comité", AUDITOR: "Auditoría", ADMIN: "Administración" };

const titulo = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");
const etiquetaSenal = (k: string) => SENAL[k] ?? titulo(k);
const etiquetaMetrica = (k: string) => METRICA[k] ?? titulo(k);
const num = (x: Num, dec = 0) => (x === null || x === undefined ? "—" : x.toFixed(dec).replace(".", ","));
const solesN = (x: Num) => (x === null || x === undefined ? "—" : soles(x));
const anios = (x: Num) => (x === null ? "—" : `${num(x, 1)} años`);

/** Valor crudo de cada señal en su unidad. */
function valorSenal(k: string, v: Num): string {
  if (v === null || v === undefined) return "sin datos";
  switch (k) {
    case "caida_colocacion":
    case "caida_visitas":
    case "caida_expedientes":
      return v >= 0 ? `${pct(v)} menos` : `${pct(-v)} más`;
    case "ausencias_no_programadas":
      return `${num(v)} días en el periodo`;
    case "cancelaciones_anticipadas":
      return `${pct(v, 1)} de sus clientes`;
    case "meses_sin_bono":
      return `${num(v)} ${v === 1 ? "mes" : "meses"}`;
    case "competencia_zona":
      return v ? `intensidad ${num(v)} de 3` : "sin movimientos";
    case "saturacion":
      return `${pct(v)} de su tope`;
    case "estancamiento":
      return v ? `${num(v, 1)} años de más` : "en su plazo";
    default:
      return num(v, 2);
  }
}

/** Fichas de nivel de riesgo: ALTO guinda, MEDIO dorado, el resto verde. */
function estiloNivel(nivel: string | null) {
  if (nivel === "ALTO") return "bg-primary-container text-primary";
  if (nivel === "MEDIO") return "bg-gold-container text-on-gold-container";
  return "bg-success-container text-on-success-container";
}

function FichaNivel({ nivel, className }: { nivel: string | null; className?: string }) {
  return (
    <span className={cn("inline-flex w-fit items-center rounded-full px-2.5 py-0.5 text-label-sm whitespace-nowrap", estiloNivel(nivel), className)}>
      Riesgo {nivel ? nivel.toLowerCase() : "—"}
    </span>
  );
}

/** Barra 0..1 decorativa: la cifra siempre va escrita al lado. */
function Barra({ valor, tono = "neutro", className }: { valor: Num; tono?: "neutro" | "fuga" | "bien"; className?: string }) {
  const v = Math.max(0, Math.min(1, valor ?? 0));
  const color = tono === "fuga" ? (v >= 0.5 ? "bg-brand-red" : v >= 0.3 ? "bg-gold" : "bg-success") : tono === "bien" ? "bg-success" : "bg-primary";
  return (
    <span aria-hidden="true" className={cn("block h-2 w-full overflow-hidden rounded-full bg-track", className)}>
      <span className={cn("block h-full rounded-full", color)} style={{ width: `${v * 100}%` }} />
    </span>
  );
}

// ----------------------------------------------------------------------------- tabla ordenable
interface Columna<T> {
  id: string;
  titulo: string;
  /** valor para ordenar; sin él la columna no se ordena */
  valor?: (f: T) => number | string | null;
  celda: (f: T, posicion: number) => ReactNode;
  clase?: string;
  /** primera columna de la fila: se marca como encabezado de fila */
  fila?: boolean;
  /** cifras: alineadas a la derecha para comparar de un vistazo */
  numero?: boolean;
}

type Orden = { id: string; dir: "ascending" | "descending" };

const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

/**
 * Tabla semántica con botones de orden en los encabezados (aria-sort solo en la columna activa) y un único
 * aviso role="status" por cada cambio de orden. La posición (#) es la del orden visible.
 * En pantallas angostas la misma lista se muestra como tarjetas, con un selector de orden.
 */
function TablaOrdenable<T extends { analista_id: string }>({
  filas,
  columnas,
  titulo: tituloTabla,
  inicial,
  tarjeta,
  buscar,
}: {
  filas: T[];
  columnas: Columna<T>[];
  titulo: string;
  inicial: Orden;
  /** cómo se ve cada fila en móvil */
  tarjeta: (f: T, posicion: number) => ReactNode;
  /** textos en los que busca el filtro rápido */
  buscar: (f: T) => (string | null | undefined)[];
}) {
  const [orden, setOrden] = useState(inicial);
  const [filtro, setFiltro] = useState("");
  const [aviso, setAviso] = useState("");
  const idCaption = useId();
  const idOrden = useId();
  const ordenables = columnas.filter((c) => c.valor);

  const ordenadas = useMemo(() => {
    const col = columnas.find((c) => c.id === orden.id);
    if (!col?.valor) return filas;
    const f = orden.dir === "ascending" ? 1 : -1;
    const val = col.valor;
    // los vacíos siempre al final, en cualquier dirección
    return [...filas].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return f * (typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y)));
    });
  }, [filas, columnas, orden]);
  // la posición se mantiene la del orden completo: filtrar no cambia el puesto de nadie
  const visibles = useMemo(
    () => ordenadas.map((f, i) => ({ f, n: i + 1 })).filter(({ f }) => coincide(filtro, ...buscar(f))),
    [ordenadas, filtro, buscar],
  );

  function aplicar(o: Orden) {
    const c = columnas.find((x) => x.id === o.id);
    setOrden(o);
    setAviso(`Ordenado por ${c?.titulo ?? o.id}, ${o.dir === "ascending" ? "de menor a mayor" : "de mayor a menor"}, ${filas.length} analistas`);
  }
  const ordenar = (c: Columna<T>) => aplicar({ id: c.id, dir: orden.id === c.id && orden.dir === "ascending" ? "descending" : "ascending" });

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <FiltroRapido valor={filtro} onCambio={setFiltro} etiqueta="Filtrar analistas" placeholder="Nombre, agencia o categoría" />
        {filtro && (
          <span className="text-label-sm text-on-surface-variant tabular-nums">
            {visibles.length} de {filas.length}
          </span>
        )}
      </div>
      {filtro && !visibles.length && <p className="py-4 text-body-sm text-on-surface-variant">Ningún analista coincide con «{filtro.trim()}».</p>}
      {/* móvil: tarjetas con selector de orden */}
      <div className="flex flex-col gap-3 lg:hidden">
        <div className="flex items-center gap-2 sm:max-w-md">
          <label htmlFor={idOrden} className="shrink-0 text-label-sm text-on-surface-variant">
            Ordenar por
          </label>
          <select
            id={idOrden}
            value={`${orden.id}:${orden.dir}`}
            onChange={(e) => {
              const [id, dir] = e.target.value.split(":") as [string, Orden["dir"]];
              aplicar({ id, dir });
            }}
            className="h-10 min-w-0 flex-1 rounded-[12px] border border-outline-variant bg-surface-lowest px-3 text-body text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
          >
            {ordenables.flatMap((c) => [
              <option key={`${c.id}-d`} value={`${c.id}:descending`}>
                {c.titulo} · de mayor a menor
              </option>,
              <option key={`${c.id}-a`} value={`${c.id}:ascending`}>
                {c.titulo} · de menor a mayor
              </option>,
            ])}
          </select>
        </div>
        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label={tituloTabla}>
          {visibles.map(({ f, n }) => (
            <li key={f.analista_id}>{tarjeta(f, n)}</li>
          ))}
        </ol>
      </div>

      <div tabIndex={0} role="region" aria-labelledby={idCaption} className="-mx-5 hidden overflow-x-auto px-5 focus-visible:outline-2 focus-visible:outline-primary lg:block">
        <table className="w-full min-w-[720px] border-separate border-spacing-0 text-body-sm">
          <caption id={idCaption} className="sr-only">
            {tituloTabla}
          </caption>
          <thead>
            <tr>
              {columnas.map((c) => (
                <th
                  key={c.id}
                  scope="col"
                  aria-sort={orden.id === c.id && c.valor ? orden.dir : undefined}
                  className={cn(
                    "border-b border-outline-variant text-label-sm font-medium whitespace-nowrap text-on-surface-variant",
                    c.numero ? "text-right" : "text-left",
                    c.valor ? "p-0" : "px-2 py-2",
                    c.clase,
                  )}
                >
                  {c.valor ? (
                    <button
                      type="button"
                      onClick={() => ordenar(c)}
                      {...({ "aria-description": "Ordenable" } as object)}
                      className={cn(
                        "group inline-flex min-h-9 w-full items-center gap-1 rounded-[10px] px-2 py-2 hover:text-primary focus-visible:outline-2 focus-visible:outline-primary",
                        c.numero ? "justify-end text-right" : "text-left",
                      )}
                    >
                      {c.titulo}
                      <Icono
                        nombre={orden.id === c.id ? (orden.dir === "ascending" ? "arrow_upward" : "arrow_downward") : "unfold_more"}
                        className={cn("text-[16px]", orden.id === c.id ? "text-primary" : "opacity-40 group-hover:opacity-80")}
                      />
                    </button>
                  ) : (
                    c.titulo
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibles.map(({ f, n }) => (
              <tr key={f.analista_id} className="align-middle hover:bg-surface-low">
                {columnas.map((c) => {
                  const Celda = c.fila ? "th" : "td";
                  return (
                    <Celda
                      key={c.id}
                      {...(c.fila ? { scope: "row" } : {})}
                      className={cn("border-b border-outline-variant/60 px-2 py-3 font-normal", c.numero ? "text-right tabular-nums" : "text-left", c.clase)}
                    >
                      {c.celda(f, n)}
                    </Celda>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <span role="status" className="sr-only">
        {aviso}
      </span>
    </>
  );
}

// ----------------------------------------------------------------------------- diálogo nativo
/**
 * <dialog> modal nativo: foco, Esc, fondo inerte y retorno del foco los pone el navegador.
 * `lado` lo muestra como panel lateral derecho en pantallas anchas.
 */
function Dialogo({
  abierto,
  alCerrar,
  tituloId,
  children,
  lado = false,
}: {
  abierto: boolean;
  alCerrar: () => void;
  tituloId: string;
  children: ReactNode;
  lado?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={tituloId}
      onClose={alCerrar}
      {...({ closedby: "any" } as object)}
      className={cn(
        // el propio <dialog> es el único contenedor de scroll: con un scroller anidado dentro de un diálogo con
        // overscroll-behavior, algunos navegadores solo desplazan con la barra y no con la rueda
        "overflow-y-auto overscroll-contain bg-surface p-0 text-on-surface shadow-overlay backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[rgb(40_0_12/0.45)]",
        lado
          ? "m-0 ml-auto h-dvh max-h-dvh w-full max-w-[680px] rounded-l-[28px]"
          : "m-auto max-h-[92dvh] w-[min(960px,calc(100vw-2rem))] max-w-none rounded-[28px]",
      )}
    >
      {abierto && children}
    </dialog>
  );
}

function BotonCerrar() {
  return (
    <form method="dialog">
      <button
        type="submit"
        aria-label="Cerrar"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-primary-container hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icono nombre="close" />
      </button>
    </form>
  );
}

// ----------------------------------------------------------------------------- ficha del analista
function Dato({ etiqueta, valor, nota }: { etiqueta: string; valor: ReactNode; nota?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-[16px] bg-surface-lowest p-3">
      <dt className="text-label-sm text-on-surface-variant">{etiqueta}</dt>
      <dd className="text-title tabular-nums text-on-surface">{valor}</dd>
      {nota && <dd className="text-label-sm text-on-surface-variant">{nota}</dd>}
    </div>
  );
}

function Seccion({ icono, titulo: t, children, extra }: { icono: string; titulo: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-title text-primary">
          <Icono nombre={icono} className="text-[20px] text-brand-red" />
          {t}
        </h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

const rango = (r: [number, Num], fmt: (x: number) => string) => (r[1] === null ? `más de ${fmt(r[0])}` : r[0] === r[1] ? fmt(r[0]) : `${fmt(r[0])} a ${fmt(r[1])}`);

/** Una fórmula con las cifras del analista: "Pérdida esperada = 12,3 % × S/ 150.000 = S/ 18.450". */
function Formula({ nombre, expresion, resultado }: { nombre: string; expresion: ReactNode; resultado: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-[12px] bg-surface-lowest px-3 py-2">
      <span className="text-label-sm text-on-surface-variant">{nombre}</span>
      <span className="text-body-sm tabular-nums text-on-surface">
        {expresion} = <strong className="font-semibold">{resultado}</strong>
      </span>
    </div>
  );
}

const tasa = (x: number | undefined, dec = 0) => (x === undefined ? "—" : pct(x, dec));

/** Valor para la Caja: lo que aportó en 12 meses, de dónde sale y a cuántos meses de aporte equivale perderlo. */
function SeccionAporte({ ap, costo, par }: { ap: Aporte; costo: number; par: ParametrosRetencion | null }) {
  const veces = ap.costo_analista > 0 ? ap.margen / ap.costo_analista : null;
  return (
    <Seccion icono="savings" titulo="Valor para la Caja" extra={<span className="text-label-lg tabular-nums text-on-surface">{ap.meses} meses</span>}>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Dato etiqueta="Aporte neto" valor={<span className={ap.total < 0 ? "text-brand-red" : "text-success-strong"}>{soles(ap.total)}</span>} nota={`${soles(ap.mensual)} al mes`} />
        <Dato etiqueta="Margen que generó" valor={soles(ap.margen)} nota={`saldo medio ${solesMil(ap.saldo_promedio)}`} />
        <Dato etiqueta="Provisión de su cartera" valor={soles(ap.provision)} nota="según días de atraso" />
        <Dato etiqueta="Costo del analista" valor={soles(ap.costo_analista)} nota={veces !== null ? `su margen lo cubre ${num(veces, 1)} veces` : undefined} />
      </dl>
      <div className="flex flex-col gap-2 rounded-[16px] bg-surface-low p-3">
        <span className="text-label-lg text-on-surface">Cómo se calcula</span>
        <Formula
          nombre="Aporte neto (12 meses)"
          expresion={<>margen {soles(ap.margen)} − provisión {soles(ap.provision)} − costo {soles(ap.costo_analista)}</>}
          resultado={soles(ap.total)}
        />
        <Formula
          nombre="Margen"
          expresion={<>Σ saldo de cada cierre × {tasa(par?.margen_financiero_anual)} anual ÷ 12 (saldo medio {solesMil(ap.saldo_promedio)} × {ap.meses} meses)</>}
          resultado={soles(ap.margen)}
        />
        <Formula nombre="Costo del analista" expresion={<>{soles(par?.costo_analista_mensual ?? 4500)} al mes × {ap.meses} meses</>} resultado={soles(ap.costo_analista)} />
        {ap.mensual > 0 && costo > 0 && (
          <p className="text-label-sm text-on-surface-variant text-pretty">
            Perderlo costaría {soles(costo)}: el equivalente a {num(costo / ap.mensual, 1)} meses de lo que aporta.
          </p>
        )}
        {ap.total < 0 && (
          <p className="text-label-sm text-on-surface-variant text-pretty">
            Aporte negativo: la provisión de su cartera y su costo superan el margen. Suele pasar con carteras chicas (analistas nuevos) o con mora alta.
          </p>
        )}
      </div>
    </Seccion>
  );
}

/** Retención: probabilidad del modelo, costo de perderlo en soles, causas y lo que se sugiere hacer. */
function SeccionRetencion({ r, par }: { r: Retencion; par: ParametrosRetencion | null }) {
  const c = r.costo;
  return (
    <Seccion icono="shield_person" titulo="Retención" extra={<span className="text-label-lg tabular-nums text-on-surface">prioridad {r.prioridad}</span>}>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Dato etiqueta="Prob. de irse en 3 meses" valor={pct(r.prob_3m, 1)} nota="modelo de fuga" />
        <Dato etiqueta="Costo si se va" valor={soles(c.total)} />
        <Dato etiqueta="Pérdida esperada" valor={soles(r.perdida_esperada)} nota="probabilidad × costo" />
        <Dato etiqueta="Fondo sugerido" valor={r.monto_sugerido > 0 ? soles(r.monto_sugerido) : "—"} nota={r.monto_sugerido > 0 ? "del fondo de retención" : "no alcanza el umbral"} />
      </dl>
      <div className="flex flex-col gap-2 rounded-[16px] bg-surface-low p-3">
        <span className="text-label-lg text-on-surface">De dónde sale el costo</span>
        <dl className="flex flex-col gap-1.5 text-body-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-on-surface-variant">
              Cartera que se lleva <span className="text-label-sm">({pct(c.pct_fiel)} de su saldo de {solesMil(c.saldo)} le es fiel)</span>
            </dt>
            <dd className="tabular-nums text-on-surface">{soles(c.cartera_se_lleva)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-on-surface-variant">
              Mora de la cartera que queda sin dueño <span className="text-label-sm">(sobre {solesMil(c.saldo_queda)})</span>
            </dt>
            <dd className="tabular-nums text-on-surface">{soles(c.mora_huerfana)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-on-surface-variant">
              Reemplazo <span className="text-label-sm">(coloca {solesMil(c.coloc_mensual)} al mes; alguien nuevo, {solesMil(c.coloc_nuevo)})</span>
            </dt>
            <dd className="tabular-nums text-on-surface">{soles(c.reemplazo)}</dd>
          </div>
        </dl>
      </div>
      <div className="flex flex-col gap-2 rounded-[16px] bg-surface-low p-3">
        <span className="text-label-lg text-on-surface">Cómo se calcula</span>
        <Formula
          nombre="Costo si se va"
          expresion={<>cartera que se lleva {soles(c.cartera_se_lleva)} + mora huérfana {soles(c.mora_huerfana)} + reemplazo {soles(c.reemplazo)}</>}
          resultado={soles(c.total)}
        />
        <Formula
          nombre="Cartera que se lleva"
          expresion={<>saldo {soles(c.saldo)} × {pct(c.pct_recurrente)} en clientes recurrentes × {tasa(par?.tasa_arrastre_recurrentes)} que se irían con él × margen {tasa(par?.margen_financiero_anual)}</>}
          resultado={soles(c.cartera_se_lleva)}
        />
        <Formula
          nombre="Mora huérfana"
          expresion={<>saldo que queda {soles(c.saldo_queda)} × {tasa(par?.aumento_mora_huerfana)} más de mora × {pct(c.provision_incremental)} de provisión adicional</>}
          resultado={soles(c.mora_huerfana)}
        />
        <Formula
          nombre="Reemplazo"
          expresion={
            <>
              selección y capacitación {soles((par?.costo_seleccion ?? 0) + (par?.costo_capacitacion ?? 0))} + (colocación {solesMil(c.coloc_mensual)} × {par?.meses_vacante ?? "—"} mes de vacante +
              brecha {solesMil(Math.max(0, c.coloc_mensual - c.coloc_nuevo))} × {par?.meses_rampa ?? "—"} meses de rampa ÷ 2) × margen {tasa(par?.margen_financiero_anual)} ×{" "}
              {num(par?.anios_saldo_por_sol ?? null, 2)} años de saldo por sol
            </>
          }
          resultado={soles(c.reemplazo)}
        />
        <Formula nombre="Pérdida esperada" expresion={<>{pct(r.prob_3m, 1)} de probabilidad de irse en 3 meses × {soles(c.total)}</>} resultado={soles(r.perdida_esperada)} />
        <Formula
          nombre="Fondo sugerido"
          expresion={
            r.perdida_esperada < (par?.umbral_perdida_esperada ?? 0) ? (
              <>su pérdida esperada no llega al umbral de {soles(par?.umbral_perdida_esperada ?? 0)}</>
            ) : (
              <>parte del fondo proporcional a su pérdida esperada, con tope de {soles(par?.tope_por_analista ?? 0)}</>
            )
          }
          resultado={r.monto_sugerido > 0 ? soles(r.monto_sugerido) : "S/ 0"}
        />
      </div>
      {r.causas.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label-lg text-on-surface">Qué sube su riesgo</span>
          <ul className="flex flex-wrap gap-1.5">
            {r.causas.map((z) => (
              <li key={z.variable} className="rounded-full bg-primary-container px-2.5 py-0.5 text-label-sm text-primary">
                {z.texto}
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.acciones.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label-lg text-on-surface">Qué se sugiere hacer</span>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-body-sm text-on-surface">
            {r.acciones.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-label-sm text-on-surface-variant">Sugerencia: no reserva presupuesto.</p>
    </Seccion>
  );
}

function FichaAnalista({ a, tituloId, par }: { a: PerfilAnalista; tituloId: string; par: ParametrosRetencion | null }) {
  const f = a.fuga, c = a.cartera, q = a.calidad, p = a.productividad, inc = a.incentivos, act = a.actividad, pf = a.perfil;
  const senales = Object.entries(f.senales).sort((x, y) => (y[1].peso * (y[1].puntaje ?? 0)) - (x[1].peso * (x[1].puntaje ?? 0)));
  const dims = Object.entries(a.desempeno.dimensiones ?? {}).sort((x, y) => y[1].peso - x[1].peso);
  const fueraDeRango = pf.rango_antiguedad[1] !== null && pf.antiguedad_anios > pf.rango_antiguedad[1];
  // cada pulsación de "Ver informe" abre el último informe y baja hasta él
  const [pedido, setPedido] = useState(0);

  return (
    <>
      <header className="sticky top-0 z-10 flex flex-col gap-3 border-b border-outline-variant bg-surface-lowest px-5 pt-4 pb-3.5 md:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 id={tituloId} className="font-display text-headline text-primary text-balance">
              {a.nombre}
            </h1>
            <p className="text-body-sm text-on-surface-variant">
              {a.agencia} · {a.zona} · {nivelBonito(pf.categoria)} · {titulo(pf.segmento.toLowerCase())}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setPedido((n) => n + 1)}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-outline-variant px-3.5 text-label-lg text-primary transition-colors hover:bg-primary-container focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icono nombre="description" className="text-[18px]" />
              <span className="sm:hidden">Informe</span>
              <span className="hidden sm:inline">Ver informe</span>
            </button>
            <BotonCerrar />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <FichaNivel nivel={f.nivel} />
          <span className="inline-flex items-center rounded-full bg-tile-lavender px-2.5 py-0.5 text-label-sm text-primary">Desempeño {num(a.desempeno.indice)}/100</span>
          {a.retencion?.aporte && (
            <span className="inline-flex items-center rounded-full bg-success-container px-2.5 py-0.5 text-label-sm text-on-success-container">Aportó {solesMil(a.retencion.aporte.total)} en 12 meses</span>
          )}
          {a.retencion ? (
            <span className="inline-flex items-center rounded-full bg-surface-high px-2.5 py-0.5 text-label-sm text-on-surface">Costo si se va: {solesMil(a.retencion.costo.total)}</span>
          ) : (
            f.costo_salida && (
              <span className="inline-flex items-center rounded-full bg-surface-high px-2.5 py-0.5 text-label-sm text-on-surface">Costo si se va: {(COSTO[f.costo_salida] ?? f.costo_salida).toLowerCase()}</span>
            )
          )}
        </div>
      </header>

      <div className="flex flex-col gap-7 px-5 py-5 md:px-6">
        {a.retencion?.aporte && <SeccionAporte ap={a.retencion.aporte} costo={a.retencion.costo.total} par={par} />}
        {a.retencion && <SeccionRetencion r={a.retencion} par={par} />}

        <Seccion icono="directions_run" titulo={a.retencion ? "Señales de fuga" : "Riesgo de fuga"} extra={<span className="text-label-lg tabular-nums text-on-surface">{num((f.puntaje ?? 0) * 100)}/100</span>}>
          {f.nivel_tipico && (
            <p className="rounded-[16px] bg-surface-low px-3.5 py-2.5 text-body-sm text-on-surface-variant">
              Riesgo típico de un {pf.categoria.toLowerCase()}: <strong className="text-on-surface">{f.nivel_tipico.toLowerCase()}</strong>
              {f.motivo_tipico ? ` · ${f.motivo_tipico.toLowerCase()}` : ""}. Su señal clave ({etiquetaSenal(f.senal_clave ?? "").toLowerCase()}) pesa más en su puntaje.
            </p>
          )}
          <ul className="flex flex-col gap-2.5">
            {senales.map(([k, s]) => (
              <li key={k} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1", !s.puntaje && "opacity-60")}>
                <span className="flex min-w-0 items-center gap-1.5 text-body-sm text-on-surface">
                  <span className="truncate">{etiquetaSenal(k)}</span>
                  {k === f.senal_clave && <span className="rounded-full bg-primary-container px-2 text-label-sm text-primary">clave</span>}
                </span>
                <span className="text-label-sm tabular-nums text-on-surface-variant">{valorSenal(k, s.valor)}</span>
                <Barra valor={s.puntaje} tono="fuga" className="col-span-2" />
              </li>
            ))}
          </ul>
        </Seccion>

        <Seccion icono="leaderboard" titulo="Desempeño" extra={<span className="text-label-lg tabular-nums text-on-surface">{num(a.desempeno.indice)}/100</span>}>
          <p className="text-label-sm text-on-surface-variant">Cada cifra es su percentil frente a todos los analistas del mes (100 = el mejor).</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {dims.map(([k, d]) => (
              <div key={k} className="flex flex-col gap-2 rounded-[16px] bg-surface-lowest p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-label-lg text-on-surface">{titulo(k)}</span>
                  <span className="text-label-sm tabular-nums text-on-surface-variant">
                    {num(d.puntaje)} · peso {pct(d.peso)}
                  </span>
                </div>
                <Barra valor={d.puntaje / 100} />
                <dl className="flex flex-col gap-1 text-label-sm">
                  {Object.entries(d.metricas).map(([m, v]) => (
                    <div key={m} className="flex justify-between gap-2">
                      <dt className="text-on-surface-variant">{etiquetaMetrica(m)}</dt>
                      <dd className="tabular-nums text-on-surface">{num(v)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </Seccion>

        <InformesAnalista analistaId={a.analista_id} anclaId={`${tituloId}-informes`} pedido={pedido} />

        <Seccion icono="account_balance_wallet" titulo="Cartera">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Dato etiqueta="Saldo" valor={solesN(c.saldo)} nota={`ideal ${rango([c.ideal.saldo[0], c.ideal.saldo[1]], soles)} · ${pct(c.saturacion_saldo)} del tope`} />
            <Dato etiqueta="Clientes" valor={num(c.clientes)} nota={`ideal ${rango([c.ideal.clientes[0], c.ideal.clientes[1]], miles)} · ${pct(c.saturacion_clientes)} del tope`} />
            <Dato etiqueta="Ticket promedio" valor={solesN(c.ticket_promedio)} />
            <Dato etiqueta="Negocios / personal" valor={`${pct(c.pct_negocio)} / ${pct(c.pct_personal)}`} />
            <Dato etiqueta="Clientes recurrentes" valor={pct(c.recurrentes_pct)} />
            <Dato etiqueta="Antigüedad de clientes" valor={anios(c.antiguedad_clientes_anios)} />
          </dl>
        </Seccion>

        <Seccion icono="health_and_safety" titulo="Calidad">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Dato etiqueta={`Mora > ${q.tramos_dias.temprana} días`} valor={pct(q.mora_temprana, 1)} />
            <Dato
              etiqueta={`Mora > ${q.tramos_dias.mora} días`}
              valor={<span className={cn(q.mora !== null && q.mora_max !== null && q.mora > q.mora_max && "text-brand-red")}>{pct(q.mora, 1)}</span>}
              nota={`máximo esperado ${pct(q.mora_max, 1)}`}
            />
            <Dato etiqueta={`Mora > ${q.tramos_dias.dura} días`} valor={pct(q.mora_dura, 1)} />
            <Dato etiqueta="Provisión que genera" valor={solesN(q.provision)} nota={`${pct(q.provision_pct, 1)} de su saldo`} />
            <Dato etiqueta="Refinanciados" valor={pct(q.refinanciado_pct, 1)} />
            <Dato etiqueta="Tasa promedio (TEA)" valor={pct(q.tasa_promedio, 1)} nota={`devolución de expedientes ${pct(q.tasa_devolucion)}`} />
          </dl>
        </Seccion>

        <Seccion icono="trending_up" titulo="Productividad">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Dato etiqueta="Colocación del mes" valor={solesN(p.colocacion)} nota={`meta ${titulo(p.nivel_meta.toLowerCase())} ${solesN(p.meta)} · ${pct(p.cumplimiento_meta)}`} />
            <Dato etiqueta="Crecimiento mensual" valor={solesN(p.crecimiento_mensual)} nota={`meta ${solesN(p.meta_crecimiento)}`} />
            <Dato etiqueta="Desembolsos" valor={num(p.desembolsos)} nota={`${num(p.clientes_nuevos)} clientes nuevos`} />
            <Dato etiqueta="Tasa de renovación" valor={pct(p.tasa_renovacion)} />
          </dl>
        </Seccion>

        <Seccion icono="workspace_premium" titulo="Incentivos">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Dato etiqueta="Último bono" valor={solesN(inc.bono_ultimo)} nota={inc.meses_sin_bono !== null ? `${num(inc.meses_sin_bono)} meses seguidos sin bono` : undefined} />
            <Dato etiqueta="Distancia a la meta" valor={solesN(inc.distancia_meta)} />
            <Dato etiqueta={inc.formacion.tipo} valor={`${num(inc.formacion.valor)} de ${num(inc.formacion.minimo)}`} nota={titulo(inc.formacion.indicador.toLowerCase())} />
            <Dato etiqueta="Nivel" valor={inc.nivel ? nivelBonito(inc.nivel) : "—"} nota={`${miles(inc.puntos_12m ?? 0)} puntos en 12 meses`} />
            <Dato etiqueta="Misiones cumplidas" valor={num(inc.misiones_cumplidas)} />
            <Dato etiqueta="Reconocimientos" valor={num(inc.reconocimientos)} nota={inc.ultimo_reconocimiento ? `último el ${fechaCorta(inc.ultimo_reconocimiento)}` : "ninguno en 12 meses"} />
          </dl>
          {inc.bonos.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Bono por mes">
              {inc.bonos.map((b) => (
                <li key={b.periodo} className={cn("rounded-[12px] px-2.5 py-1 text-label-sm tabular-nums", b.bono > 0 ? "bg-success-container text-on-success-container" : "bg-surface-high text-on-surface-variant")}>
                  {mesDe(b.periodo).slice(0, 3)} {b.bono > 0 ? soles(b.bono) : "sin bono"}
                </li>
              ))}
            </ul>
          )}
        </Seccion>

        <Seccion icono="badge" titulo="Perfil">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Dato
              etiqueta="Antigüedad"
              valor={anios(pf.antiguedad_anios)}
              nota={<span className={cn(fueraDeRango && "text-brand-red")}>{`típico de ${pf.categoria.toLowerCase()}: ${rango(pf.rango_antiguedad, (x) => `${x}`)} años`}</span>}
            />
            <Dato etiqueta="Ingreso" valor={fechaCorta(pf.fecha_ingreso)} nota={pf.fecha_ingreso.slice(0, 4)} />
            <Dato etiqueta="Ascensos" valor={num(pf.ascensos)} nota={pf.ultimo_ascenso ? `último ${fechaCorta(pf.ultimo_ascenso)} ${pf.ultimo_ascenso.slice(0, 4)}` : "sin ascensos"} />
            <Dato etiqueta="Se fue y volvió" valor={pf.reingresos ? `Sí (${pf.reingresos})` : "No"} />
            <Dato etiqueta="Edad" valor={pf.edad === null ? "—" : `${pf.edad} años`} nota="no entra en los puntajes" />
          </dl>
        </Seccion>

        <Seccion icono="monitoring" titulo="Actividad reciente frente a su base">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Dato etiqueta="Colocación mensual" valor={solesN(act.colocacion_reciente)} nota={`antes ${solesN(act.colocacion_base)}`} />
            <Dato etiqueta="Visitas al mes" valor={num(act.visitas_reciente)} nota={`antes ${num(act.visitas_base)}`} />
            <Dato etiqueta="Expedientes al mes" valor={num(act.expedientes_reciente, 1)} nota={`antes ${num(act.expedientes_base, 1)}`} />
            <Dato etiqueta="Permisos no programados" valor={`${act.ausencias_no_programadas.dias} días`} nota={`${act.ausencias_no_programadas.veces} veces`} />
            <Dato etiqueta="Prepagos sin renovar" valor={num(act.cancelaciones_anticipadas)} />
          </dl>
          {act.competencia.length > 0 && (
            <ul className="flex flex-col gap-2">
              {act.competencia.map((e, i) => (
                <li key={i} className="flex items-start gap-2.5 rounded-[16px] border border-outline-variant bg-surface-lowest p-3 text-body-sm">
                  <Icono nombre="storefront" className="text-[20px] text-brand-red" />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-on-surface">
                      {e.entidad}: {e.detalle.toLowerCase()}
                    </span>
                    <span className="text-label-sm text-on-surface-variant">
                      {mesDe(e.periodo)} · intensidad {e.intensidad} de 3
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Seccion>
      </div>
    </>
  );
}

// ----------------------------------------------------------------------------- informes del analista
interface InformeLista {
  informe_id: string;
  periodo_id: number;
  estado: string;
}

interface InformeDetalle {
  informe_id: string;
  periodo_id: number;
  estado: string;
  aprobado_por: string | null;
  versiones: { version: number; origen: string; contenido: ContenidoInforme; cifras_total: number; cifras_ok: number; autor: string | null }[];
  cifras: { texto_cifra: string; coincide: boolean }[];
}

const ESTADO_INFORME: Record<string, { texto: string; clase: string }> = {
  BORRADOR: { texto: "Borrador", clase: "bg-surface-high text-on-surface" },
  EN_REVISION: { texto: "En revisión", clase: "bg-gold-container text-on-gold-container" },
  APROBADO: { texto: "Aprobado", clase: "bg-tile-lavender text-primary" },
  PUBLICADO: { texto: "Publicado", clase: "bg-success-container text-on-success-container" },
};
const ORIGEN_INFORME: Record<string, string> = { LLM: "redactado con IA", EDICION_HUMANA: "editado por jefatura", PLANTILLA_REGLAS: "plantilla" };

/** Última versión del informe con sus cifras verificadas resaltadas (mismo criterio que la pantalla de Informes). */
function DetalleInforme({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["informe", id], queryFn: () => api<InformeDetalle>(`/informes/${id}`) });
  // el verificador guarda la cifra tal como se escribió ("S/ 104.200", "4,3%"); la vista la busca por ese texto
  const verificadas = useMemo(() => (q.data ? new Map(q.data.cifras.map((c) => [c.texto_cifra, c.coincide])) : undefined), [q.data]);
  if (q.isPending) return <Cargando bloques={1} />;
  if (q.isError) return <ErrorCarga error={q.error} reintentar={() => q.refetch()} />;
  const v = q.data.versiones.at(-1);
  if (!v) return <p className="text-body-sm text-on-surface-variant">El informe todavía no tiene contenido.</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-label-sm text-on-surface-variant">
        Versión {v.version} · {ORIGEN_INFORME[v.origen] ?? v.origen}
        {v.autor ? ` · ${v.autor}` : ""} · {v.cifras_ok} de {v.cifras_total} cifras verificadas
        {q.data.aprobado_por ? ` · aprobado por ${q.data.aprobado_por}` : ""}
      </p>
      <VistaInformeJefatura c={v.contenido} verificadas={verificadas} />
    </div>
  );
}

/** Informes mensuales del analista. "Ver informe" (pedido) abre el último y baja hasta él; la jefatura puede ir a editarlo. */
function InformesAnalista({ analistaId, anclaId, pedido }: { analistaId: string; anclaId: string; pedido: number }) {
  const { usuario } = useSesion();
  const jefatura = !!usuario?.roles.some((r) => r.rol === "JEFATURA");
  const q = useQuery({ queryKey: ["informes-analista", analistaId], queryFn: () => api<InformeLista[]>(`/informes?analista=${analistaId}`) });
  const [abierto, setAbierto] = useState<string | null>(null);
  const ref = useRef<HTMLElement>(null);
  const lista = q.data ?? [];
  const ultimo = lista[0]?.informe_id ?? null;

  useEffect(() => {
    if (!pedido) return;
    if (ultimo) setAbierto(ultimo);
    const reducir = matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollIntoView({ behavior: reducir ? "auto" : "smooth", block: "start" });
  }, [pedido, ultimo]);

  return (
    <section ref={ref} id={anclaId} aria-labelledby={`${anclaId}-titulo`} className="flex scroll-mt-40 flex-col gap-3">
      <h2 id={`${anclaId}-titulo`} className="flex items-center gap-2 text-title text-primary">
        <Icono nombre="description" className="text-[20px] text-brand-red" />
        Informes del analista
      </h2>
      {q.isPending ? (
        <Cargando bloques={1} />
      ) : q.isError ? (
        <ErrorCarga error={q.error} reintentar={() => q.refetch()} />
      ) : !lista.length ? (
        <p className="rounded-[16px] bg-surface-lowest p-3 text-body-sm text-on-surface-variant">
          Todavía no tiene informes mensuales.
          {jefatura && (
            <>
              {" "}
              <Link to="/equipo/informes" className="text-primary underline underline-offset-2">
                Crear uno en Informes
              </Link>
            </>
          )}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lista.map((i) => {
            const est = ESTADO_INFORME[i.estado] ?? { texto: i.estado, clase: "bg-surface-high text-on-surface" };
            const visible = abierto === i.informe_id;
            const idCuerpo = `${anclaId}-${i.informe_id}`;
            return (
              <li key={i.informe_id} className="flex flex-col gap-3 rounded-[20px] border border-outline-variant bg-surface-lowest p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-expanded={visible}
                    aria-controls={idCuerpo}
                    onClick={() => setAbierto(visible ? null : i.informe_id)}
                    className="flex items-center gap-2 text-left text-label-lg text-on-surface hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <Icono nombre={visible ? "expand_less" : "expand_more"} className="text-[20px]" />
                    Informe de {mesDe(i.periodo_id)} {Math.floor(i.periodo_id / 100)}
                  </button>
                  <span className="flex items-center gap-2">
                    <span className={cn("rounded-full px-2.5 py-0.5 text-label-sm", est.clase)}>{est.texto}</span>
                    {jefatura && (
                      <Link
                        to={`/equipo/informes/${i.informe_id}`}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-label-sm text-primary hover:bg-primary-container focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        Abrir en Informes
                        <Icono nombre="open_in_new" className="text-[16px]" />
                      </Link>
                    )}
                  </span>
                </div>
                {visible && (
                  <div id={idCuerpo}>
                    <DetalleInforme id={i.informe_id} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ----------------------------------------------------------------------------- editor de parámetros
function Campo({ etiqueta, valor, onCambio, escala = 1, min = 0, max, paso = "any", sufijo, moneda = false }: {
  etiqueta: string;
  valor: number | null;
  onCambio: (v: number | null) => void;
  escala?: number;
  min?: number;
  max?: number;
  paso?: string;
  sufijo?: string;
  /** soles: "S/" delante y el monto con separador de miles debajo, para leer cifras grandes */
  moneda?: boolean;
}) {
  const id = useId();
  const idAyuda = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="truncate text-label-sm text-on-surface-variant">
        {etiqueta}
      </label>
      <span className="flex items-center gap-1.5 rounded-[12px] border border-outline-variant bg-surface-lowest px-3 transition-colors focus-within:border-primary has-[:user-invalid]:border-brand-red">
        {moneda && (
          <span aria-hidden="true" className="text-body font-medium text-on-surface-variant">
            S/
          </span>
        )}
        <input
          id={id}
          type="number"
          inputMode="decimal"
          required
          min={min}
          max={max}
          step={paso}
          aria-describedby={moneda ? idAyuda : undefined}
          value={valor === null ? "" : +(valor * escala).toFixed(6)}
          onChange={(e) => onCambio(e.target.value === "" ? null : Number(e.target.value) / escala)}
          className="h-10 w-full min-w-0 bg-transparent text-body tabular-nums outline-none user-invalid:text-brand-red"
        />
        {sufijo && (
          <span aria-hidden="true" className="text-label text-on-surface-variant">
            {sufijo}
          </span>
        )}
      </span>
      {moneda && (
        <span id={idAyuda} className="text-label-sm tabular-nums text-on-surface-variant">
          {valor === null ? "Ingresa un monto" : soles(valor)}
        </span>
      )}
    </div>
  );
}

const Version = ({ n }: { n: number | undefined }) =>
  n ? <span className="rounded-full bg-surface-high px-2 py-0.5 text-label-sm font-normal whitespace-nowrap text-on-surface-variant">versión {n}</span> : null;

/** Copia con un valor cambiado en una ruta. */
function conValor(obj: Json, ruta: (string | number)[], v: unknown): Json {
  const copia = structuredClone(obj);
  let n: any = copia;
  for (const k of ruta.slice(0, -1)) n = n[k];
  n[ruta[ruta.length - 1]!] = v;
  return copia;
}

function EditorParametros({ parametros, alGuardar, tituloId }: { parametros: Parametros; alGuardar: () => void; tituloId: string }) {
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
    alGuardar();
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
    <form onSubmit={enviar} className="flex flex-col">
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
          onClick={alGuardar}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-primary-container hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
        >
          <Icono nombre="close" />
        </button>
      </header>

      <div className="flex flex-col gap-8 px-5 py-5 md:px-6">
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

      <footer className="sticky bottom-0 z-10 flex items-center justify-between gap-2 border-t border-outline-variant bg-surface-lowest px-5 py-3 md:px-6">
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

// ----------------------------------------------------------------------------- página
function Kpi({ icono, titulo: t, valor, nota, tono }: { icono: string; titulo: string; valor: string; nota: string; tono: string }) {
  return (
    <article className="flex min-w-0 items-center gap-3.5 rounded-[24px] bg-surface-lowest p-3.5 shadow-[0_8px_20px_-4px_rgb(139_0_41/0.08)] sm:p-4">
      <span className={cn("hidden size-11 shrink-0 items-center justify-center rounded-[16px] sm:flex", tono)}>
        <Icono nombre={icono} className="text-[22px]" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-body-sm text-on-surface-variant">{t}</span>
        <span className="truncate font-display text-title-lg tabular-nums text-on-surface sm:text-headline">{valor}</span>
        <span className="truncate text-label-sm text-on-surface-variant">{nota}</span>
      </span>
    </article>
  );
}

/** Grupo de filtros con su rótulo visible; en móvil se desliza en una sola fila. */
function Filtro<T extends string | number | null>({ opciones, valor, onCambio, etiqueta }: { opciones: { v: T; texto: string }[]; valor: T; onCambio: (v: T) => void; etiqueta: string }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <span id={id} className="shrink-0 text-label-sm text-on-surface-variant sm:w-20">
        {etiqueta}
      </span>
      <div role="group" aria-labelledby={id} className="-mx-page flex min-w-0 gap-2 overflow-x-auto px-page [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
        {opciones.map((o) => (
          <button
            key={String(o.v)}
            type="button"
            aria-pressed={o.v === valor}
            onClick={() => onCambio(o.v)}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-1.5 text-label whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
              o.v === valor ? "bg-primary text-white" : "border border-outline-variant bg-surface-lowest text-on-surface hover:bg-primary-container",
            )}
          >
            {o.texto}
          </button>
        ))}
      </div>
    </div>
  );
}

const textosAnalista = (a: PerfilAnalista) => [a.nombre, a.agencia, a.perfil.categoria];

function NombreAnalista({ a, abrir }: { a: PerfilAnalista; abrir: (a: PerfilAnalista) => void }) {
  return (
    <span className="flex min-w-0 flex-col">
      <button
        type="button"
        onClick={() => abrir(a)}
        className="w-fit text-left text-label-lg text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
      >
        {a.nombre}
      </button>
      <span className="text-label-sm text-on-surface-variant">
        {a.agencia.replace(/^Agencia /, "")} · {nivelBonito(a.perfil.categoria)}
      </span>
    </span>
  );
}

const Posicion = ({ n }: { n: number }) => (
  <span className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-full text-label-sm tabular-nums", n <= 3 ? "bg-primary text-white" : "bg-surface-high text-on-surface")}>{n}</span>
);

/** Hasta dos motivos visibles; el resto se resume en "+N" con el detalle como texto accesible. */
function Motivos({ a, max = 2 }: { a: PerfilAnalista; max?: number }) {
  if (!a.fuga.motivos.length) return <span className="text-label-sm text-on-surface-variant">Sin señales</span>;
  const visibles = a.fuga.motivos.slice(0, max);
  const resto = a.fuga.motivos.slice(max);
  return (
    <ul className="flex flex-wrap gap-1">
      {visibles.map((m) => (
        <li key={m} className={cn("rounded-full px-2 py-0.5 text-label-sm whitespace-nowrap", m === a.fuga.senal_clave ? "bg-primary-container text-primary" : "bg-surface-high text-on-surface")}>
          {etiquetaSenal(m)}
        </li>
      ))}
      {resto.length > 0 && (
        <li className="rounded-full bg-surface-high px-2 py-0.5 text-label-sm text-on-surface-variant" title={resto.map(etiquetaSenal).join(", ")}>
          +{resto.length}
          <span className="sr-only">: {resto.map(etiquetaSenal).join(", ")}</span>
        </li>
      )}
    </ul>
  );
}

/** Causas del modelo (o las señales por reglas si el mes no está puntuado). */
function PorQue({ a }: { a: PerfilAnalista }) {
  const causas = a.retencion?.causas;
  if (!causas) return <Motivos a={a} />;
  const [primera, ...resto] = causas;
  if (!primera) return <span className="text-label-sm text-on-surface-variant">Sin causas destacadas</span>;
  return (
    <ul className="flex flex-wrap gap-1">
      <li className="rounded-full bg-surface-high px-2 py-0.5 text-label-sm text-on-surface">{primera.texto}</li>
      {resto.length > 0 && (
        <li className="rounded-full bg-surface-high px-2 py-0.5 text-label-sm text-on-surface-variant" title={resto.map((z) => z.texto).join(" · ")}>
          +{resto.length}
          <span className="sr-only">: {resto.map((z) => z.texto).join(", ")}</span>
        </li>
      )}
    </ul>
  );
}

const costoDe = (a: PerfilAnalista) => (a.retencion ? solesMil(a.retencion.costo.total) : (COSTO[a.fuga.costo_salida ?? ""] ?? "—").toLowerCase());
/** Prioridad de retención: pérdida esperada en soles (modelo) o, sin puntuación, la de las reglas. */
const prioridadDe = (a: PerfilAnalista) => a.retencion?.perdida_esperada ?? a.fuga.prioridad_retencion;
const nombreCorto = (n: string) => n.split(" ").slice(0, 2).join(" ");

/** Control segmentado (pestañas) para elegir el ranking. */
function Pestanas<T extends string>({ valor, onCambio, opciones, panel }: { valor: T; onCambio: (v: T) => void; opciones: { v: T; texto: string; extra?: ReactNode }[]; panel: string }) {
  return (
    <div role="tablist" aria-label="Ranking" className="inline-flex w-full rounded-full bg-surface-high p-1 sm:w-auto sm:self-start">
      {opciones.map((o) => (
        <button
          key={o.v}
          type="button"
          role="tab"
          id={`${panel}-${o.v}`}
          aria-selected={o.v === valor}
          aria-controls={panel}
          onClick={() => onCambio(o.v)}
          className={cn(
            "inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-label-lg whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-primary sm:flex-none",
            o.v === valor ? "bg-surface-lowest text-primary shadow-[0_2px_8px_-2px_rgb(139_0_41/0.2)]" : "text-on-surface-variant hover:text-primary",
          )}
        >
          {o.texto}
          {o.extra}
        </button>
      ))}
    </div>
  );
}

/** Columna "Aporte a la Caja": margen de su cartera − provisión − su costo, en 12 meses (ret.aporte_caja). */
const colAporte: Columna<PerfilAnalista> = {
  id: "aporte",
  titulo: "Aporte a la Caja",
  numero: true,
  valor: (a) => a.retencion?.aporte?.total ?? null,
  celda: (a) => {
    const ap = a.retencion?.aporte;
    if (!ap) return "—";
    return (
      <span className="flex flex-col items-end">
        <span className={cn("whitespace-nowrap font-medium", ap.total < 0 ? "text-brand-red" : "text-success-strong")}>{soles(ap.total)}</span>
        <span className="text-label-sm whitespace-nowrap text-on-surface-variant">{ap.meses} meses</span>
      </span>
    );
  },
};

/**
 * Criterios para ponerle valor en soles a un analista y fórmulas de aporte, costo si se va, pérdida esperada y fondo
 * sugerido, con los supuestos vigentes (ret.parametro_version) y los tramos de provisión SBS.
 */
function Metodologia({ ret, tituloId }: { ret: RetencionGeneral; tituloId: string }) {
  const p = ret.parametros;
  const notas = ret.notas ?? {};
  const tramos = ret.tramos_provision ?? [];
  const CRITERIOS: { criterio: string; como: string; estado: "EN_CALCULO" | "PROPUESTO" }[] = [
    { criterio: "Margen de su cartera", como: "Saldo de cada cierre × margen financiero anual ÷ 12. Es el ingreso que la cartera deja después del costo de fondeo.", estado: "EN_CALCULO" },
    { criterio: "Calidad de la cartera", como: "Provisión que exige su cartera según días de atraso (tramos SBS). Se resta: es dinero que la Caja inmoviliza.", estado: "EN_CALCULO" },
    { criterio: "Costo del analista", como: "Sueldo, cargas sociales, movilidad y equipo por mes con cartera. Se resta.", estado: "EN_CALCULO" },
    { criterio: "Clientes fieles al analista", como: "% del saldo en clientes con 2 o más créditos con él × tasa de arrastre: la cartera que se iría con él.", estado: "EN_CALCULO" },
    { criterio: "Cartera que queda sin dueño", como: "Más mora en la cartera reasignada × la provisión adicional que genera.", estado: "EN_CALCULO" },
    { criterio: "Costo de reemplazo", como: "Selección, capacitación, colocación perdida en la vacante y brecha mientras el nuevo aprende (rampa).", estado: "EN_CALCULO" },
    { criterio: "Probabilidad de irse", como: "Modelo de fuga (LightGBM): convierte el costo en pérdida esperada a 3 meses.", estado: "EN_CALCULO" },
    { criterio: "Colaboración con colegas", como: "Respuestas útiles en el buzón de dudas × valor de una hora de mentoría o de la mora que se evitó en el caso del colega.", estado: "PROPUESTO" },
    { criterio: "Formación", como: "Cursos completados: menor devolución de expedientes y menos mora frente a pares sin el curso (medir antes y después).", estado: "PROPUESTO" },
    { criterio: "Venta cruzada", como: "Ahorros, seguros y otros productos que vende a sus clientes × su margen. Falta el dato en la réplica del core.", estado: "PROPUESTO" },
    { criterio: "Satisfacción y referidos", como: "Clientes nuevos que llegan referidos por sus clientes × valor de un cliente nuevo (margen esperado de su primer crédito).", estado: "PROPUESTO" },
  ];
  const sup = (k: keyof ParametrosRetencion, fmt: (x: number) => string) => (p && p[k] !== undefined ? fmt(p[k] as number) : "—");

  return (
    <>
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-outline-variant bg-surface-lowest px-5 pt-4 pb-3.5 md:px-6">
        <div className="flex flex-col gap-0.5">
          <h1 id={tituloId} className="font-display text-headline text-primary">Cuánto vale un analista para la Caja</h1>
          <p className="text-body-sm text-on-surface-variant">Criterios, fórmulas y supuestos vigentes. Las cifras de cada analista están en su ficha.</p>
        </div>
        <BotonCerrar />
      </header>
      <div className="flex flex-col gap-7 px-5 py-5 md:px-6">
        <Seccion icono="checklist" titulo="Criterios para ponerle valor">
          <ul className="flex flex-col gap-2">
            {CRITERIOS.map((c) => (
              <li key={c.criterio} className="flex flex-col gap-0.5 rounded-[14px] bg-surface-low px-3.5 py-2.5">
                <span className="flex flex-wrap items-center gap-2 text-label-lg text-on-surface">
                  {c.criterio}
                  <span className={cn("rounded-full px-2 py-0.5 text-label-sm", c.estado === "EN_CALCULO" ? "bg-success-container text-on-success-container" : "bg-gold-container text-on-gold-container")}>
                    {c.estado === "EN_CALCULO" ? "en el cálculo" : "propuesto"}
                  </span>
                </span>
                <span className="text-body-sm text-on-surface-variant text-pretty">{c.como}</span>
              </li>
            ))}
          </ul>
        </Seccion>

        <Seccion icono="functions" titulo="Fórmulas">
          <div className="flex flex-col gap-2">
            <Formula
              nombre="Aporte a la Caja (12 meses)"
              expresion={<>Σ (saldo de su cartera en cada cierre × {sup("margen_financiero_anual", (x) => pct(x))} ÷ 12) − provisión de su cartera − {sup("costo_analista_mensual", soles)} × meses con cartera</>}
              resultado="aporte neto"
            />
            <Formula nombre="Costo si se va" expresion={<>cartera que se lleva + mora de la cartera que queda sin dueño + reemplazo</>} resultado="costo" />
            <Formula
              nombre="· Cartera que se lleva"
              expresion={<>saldo × (% del saldo en clientes recurrentes × {sup("tasa_arrastre_recurrentes", (x) => pct(x))} de arrastre) × {sup("margen_financiero_anual", (x) => pct(x))} de margen</>}
              resultado="cartera que se lleva"
            />
            <Formula
              nombre="· Mora huérfana"
              expresion={<>saldo que queda × {sup("aumento_mora_huerfana", (x) => pct(x))} más de mora × (provisión media de la cartera en mora − provisión normal)</>}
              resultado="mora huérfana"
            />
            <Formula
              nombre="· Reemplazo"
              expresion={
                <>
                  {sup("costo_seleccion", soles)} de selección + {sup("costo_capacitacion", soles)} de capacitación + (colocación mensual × {sup("meses_vacante", (x) => String(x))} mes de vacante + (su colocación −
                  la de un nuevo) × {sup("meses_rampa", (x) => String(x))} meses ÷ 2) × margen × {sup("anios_saldo_por_sol", (x) => num(x, 2))} años de saldo por sol colocado
                </>
              }
              resultado="reemplazo"
            />
            <Formula nombre="Pérdida esperada" expresion={<>probabilidad de irse en 3 meses × costo si se va</>} resultado="prioridad de retención" />
            <Formula
              nombre="Fondo sugerido"
              expresion={
                <>
                  fondo = {sup("fondo_pct_bolsa", (x) => pct(x))} de las bolsas de bonos del mes siguiente; se reparte en proporción a la pérdida esperada entre quienes superan{" "}
                  {sup("umbral_perdida_esperada", soles)}, con tope de {sup("tope_por_analista", soles)} por analista y sin pasar su pérdida esperada (lo que liberan los topados se reparte de nuevo)
                </>
              }
              resultado="monto sugerido"
            />
          </div>
          {tramos.length > 0 && (
            <p className="text-label-sm text-on-surface-variant text-pretty">
              Provisión por días de atraso (regla PROVISION_SBS):{" "}
              {tramos.map((t, i) => `${t.categoria} ${pct(t.tasa)} ${t.hasta === null ? `más de ${tramos[i - 1]?.hasta ?? 0} días` : `hasta ${t.hasta} días`}`).join(" · ")}.
            </p>
          )}
        </Seccion>

        <Seccion icono="rule" titulo="Supuestos y de dónde salen">
          <dl className="flex flex-col gap-1.5">
            {Object.entries(notas).map(([k, v]) => (
              <div key={k} className="flex flex-col gap-0.5 rounded-[12px] bg-surface-low px-3 py-2 sm:flex-row sm:gap-3">
                <dt className="shrink-0 text-label text-on-surface sm:w-56">
                  {titulo(k)}
                  {typeof (p as unknown as Record<string, unknown> | null)?.[k] === "number" && (
                    <span className="tabular-nums text-on-surface-variant"> ({String((p as unknown as Record<string, number>)[k]).replace(".", ",")})</span>
                  )}
                </dt>
                <dd className="text-body-sm text-on-surface-variant text-pretty">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-label-sm text-on-surface-variant text-pretty">
            Son sugerencias para priorizar, no reservan presupuesto. Con datos reales, el margen y la provisión salen de los EEFF de la Caja y el costo del analista, de planillas.
          </p>
        </Seccion>
      </div>
    </>
  );
}

export function Perfilado() {
  const { usuario } = useSesion();
  const jefatura = !!usuario?.roles.some((r) => r.rol === "JEFATURA");
  const gerencia = esGerencia(usuario);
  const institucional = !!usuario?.roles.some((r) => ["GERENCIA", "ADMIN", "RRHH", "COMITE", "AUDITOR"].includes(r.rol));
  const editor = editaPerfilado(usuario);
  const items = jefatura ? NAV_JEFATURA : gerencia ? NAV_GERENCIA : NAV_INSTITUCIONAL;
  const rolTexto = jefatura ? undefined : gerencia ? "Gerencia" : ROL_TEXTO[usuario?.roles[0]?.rol ?? ""] ?? "Institucional";

  const [agencia, setAgencia] = useState<number | null>(null);
  const [categoria, setCategoria] = useState<string | null>(null);
  const [vista, setVista] = useState<"fuga" | "desempeno">("fuga");
  const [elegido, setElegido] = useState<PerfilAnalista | null>(null);
  const [editando, setEditando] = useState(false);
  const idEditor = useId();
  const idFicha = useId();
  const idPanel = useId();

  const agencias = useQuery({ queryKey: ["agencias"], queryFn: () => api<{ agencia_id: number; nombre: string }[]>("/agencias"), staleTime: Infinity, enabled: institucional });
  const perfil = useQuery({
    queryKey: ["perfil", agencia],
    queryFn: () => api<RespuestaPerfil>(`/perfil/analistas${agencia ? `?agencia=${agencia}` : ""}`),
    placeholderData: (prev) => prev,
  });
  const parametros = useQuery({ queryKey: ["perfil-parametros"], queryFn: () => api<Parametros>("/perfil/parametros"), enabled: editor && editando });

  const r = perfil.data;
  const categorias = useMemo(() => [...new Set((r?.analistas ?? []).map((a) => a.perfil.categoria))].sort((a, b) => collator.compare(a, b)), [r]);
  const filas = useMemo(() => (r?.analistas ?? []).filter((a) => !categoria || a.perfil.categoria === categoria), [r, categoria]);
  const dimensiones = useMemo(() => {
    const d = filas.find((a) => a.desempeno.dimensiones)?.desempeno.dimensiones ?? {};
    return Object.entries(d).sort((x, y) => y[1].peso - x[1].peso).map(([k]) => k);
  }, [filas]);

  const [metodo, setMetodo] = useState(false);
  const idMetodo = useId();

  const colFuga: Columna<PerfilAnalista>[] = useMemo(
    () => [
      { id: "pos", titulo: "#", celda: (_, n) => <Posicion n={n} />, clase: "w-12" },
      { id: "nombre", titulo: "Analista", valor: (a) => a.nombre, celda: (a) => <NombreAnalista a={a} abrir={setElegido} />, fila: true, clase: "min-w-52" },
      {
        id: "riesgo",
        titulo: "Riesgo de fuga",
        valor: (a) => a.retencion?.prob_3m ?? a.fuga.puntaje,
        clase: "w-44",
        celda: (a) =>
          a.retencion ? (
            <span className="flex flex-col gap-1">
              <span className="whitespace-nowrap tabular-nums text-on-surface">
                <span className="font-medium">{pct(a.retencion.prob_3m, 1)}</span> en 3 meses
              </span>
              <FichaNivel nivel={a.fuga.nivel} />
            </span>
          ) : (
            <span className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between gap-2">
                <FichaNivel nivel={a.fuga.nivel} />
                <span className="tabular-nums text-on-surface">{num((a.fuga.puntaje ?? 0) * 100)}</span>
              </span>
              <Barra valor={a.fuga.puntaje} tono="fuga" />
            </span>
          ),
      },
      { id: "motivos", titulo: "Por qué", celda: (a) => <PorQue a={a} /> },
      colAporte,
      {
        id: "costo",
        titulo: "Costo si se va",
        numero: true,
        valor: (a) => a.retencion?.costo.total ?? (a.fuga.prioridad_retencion !== null && a.fuga.puntaje ? a.fuga.prioridad_retencion / a.fuga.puntaje : null),
        celda: (a) => <span className="whitespace-nowrap">{a.retencion ? soles(a.retencion.costo.total) : (COSTO[a.fuga.costo_salida ?? ""] ?? "—")}</span>,
      },
      {
        id: "prioridad",
        titulo: "Pérdida esperada",
        numero: true,
        valor: prioridadDe,
        celda: (a) => <span className="whitespace-nowrap font-medium text-on-surface">{a.retencion ? soles(a.retencion.perdida_esperada) : num(a.fuga.prioridad_retencion, 2)}</span>,
      },
      {
        id: "fondo",
        titulo: "Fondo sugerido",
        numero: true,
        valor: (a) => a.retencion?.monto_sugerido ?? null,
        celda: (a) => <span className="whitespace-nowrap">{a.retencion?.monto_sugerido ? soles(a.retencion.monto_sugerido) : "—"}</span>,
      },
    ],
    [],
  );

  const colDesempeno: Columna<PerfilAnalista>[] = useMemo(
    () => [
      { id: "pos", titulo: "#", celda: (_, n) => <Posicion n={n} />, clase: "w-12" },
      { id: "nombre", titulo: "Analista", valor: (a) => a.nombre, celda: (a) => <NombreAnalista a={a} abrir={setElegido} />, fila: true, clase: "min-w-52" },
      {
        id: "indice",
        titulo: "Índice",
        valor: (a) => a.desempeno.indice,
        clase: "w-44",
        celda: (a) => (
          <span className="flex items-center gap-2.5">
            <span className="w-8 text-right font-medium tabular-nums text-on-surface">{num(a.desempeno.indice)}</span>
            <Barra valor={(a.desempeno.indice ?? 0) / 100} />
          </span>
        ),
      },
      ...dimensiones.map<Columna<PerfilAnalista>>((d) => ({
        id: d,
        titulo: titulo(d),
        numero: true,
        valor: (a) => a.desempeno.dimensiones?.[d]?.puntaje ?? null,
        celda: (a) => num(a.desempeno.dimensiones?.[d]?.puntaje ?? null),
      })),
      colAporte,
      { id: "fuga", titulo: "Riesgo de fuga", valor: (a) => a.fuga.puntaje, celda: (a) => <FichaNivel nivel={a.fuga.nivel} />, clase: "pl-4" },
    ],
    [dimensiones],
  );

  const tarjetaFuga = (a: PerfilAnalista, n: number) => (
    <article className="flex flex-col gap-2.5 rounded-[20px] border border-outline-variant/70 bg-surface-lowest p-3.5">
      <div className="flex items-start gap-3">
        <Posicion n={n} />
        <NombreAnalista a={a} abrir={setElegido} />
        <span className="ml-auto flex shrink-0 flex-col items-end gap-0.5">
          {a.retencion ? (
            <>
              <span className="font-display text-title tabular-nums text-on-surface">{pct(a.retencion.prob_3m, 1)}</span>
              <span className="text-label-sm whitespace-nowrap text-on-surface-variant">en 3 meses</span>
            </>
          ) : (
            <>
              <span className="font-display text-title tabular-nums text-on-surface">{num((a.fuga.puntaje ?? 0) * 100)}</span>
              <span className="text-label-sm whitespace-nowrap text-on-surface-variant">de 100</span>
            </>
          )}
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        <FichaNivel nivel={a.fuga.nivel} />
        {!a.retencion && <Barra valor={a.fuga.puntaje} tono="fuga" />}
      </div>
      <PorQue a={a} />
      <p className="text-label-sm text-on-surface-variant">
        {a.retencion ? (
          <>
            {a.retencion.aporte && <>Aportó {soles(a.retencion.aporte.total)} en 12 meses · </>}
            Costo si se va {costoDe(a)} · pérdida esperada <span className="font-medium text-on-surface tabular-nums">{soles(a.retencion.perdida_esperada)}</span>
            {a.retencion.monto_sugerido > 0 && <> · fondo {soles(a.retencion.monto_sugerido)}</>}
          </>
        ) : (
          <>
            Costo de salida {costoDe(a)} · prioridad <span className="font-medium text-on-surface tabular-nums">{num(a.fuga.prioridad_retencion, 2)}</span>
          </>
        )}
      </p>
    </article>
  );

  const tarjetaDesempeno = (a: PerfilAnalista, n: number) => (
    <article className="flex flex-col gap-2.5 rounded-[20px] border border-outline-variant/70 bg-surface-lowest p-3.5">
      <div className="flex items-start gap-3">
        <Posicion n={n} />
        <NombreAnalista a={a} abrir={setElegido} />
        <span className="ml-auto flex shrink-0 flex-col items-end gap-0.5">
          <span className="font-display text-title tabular-nums text-on-surface">{num(a.desempeno.indice)}</span>
          <span className="text-label-sm whitespace-nowrap text-on-surface-variant">índice</span>
        </span>
      </div>
      <Barra valor={(a.desempeno.indice ?? 0) / 100} />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-label-sm">
        {dimensiones.map((d) => (
          <div key={d} className="flex justify-between gap-2">
            <dt className="text-on-surface-variant">{titulo(d)}</dt>
            <dd className="tabular-nums text-on-surface">{num(a.desempeno.dimensiones?.[d]?.puntaje ?? null)}</dd>
          </div>
        ))}
      </dl>
      <FichaNivel nivel={a.fuga.nivel} />
    </article>
  );

  let cuerpo: ReactNode;
  if (perfil.isPending) cuerpo = <Cargando />;
  else if (perfil.isError) cuerpo = <ErrorCarga error={perfil.error} reintentar={() => perfil.refetch()} />;
  else if (!r || !filas.length) cuerpo = <Vacio titulo="Sin analistas" texto="No hay analistas con datos en el último mes cerrado para este filtro." />;
  else {
    const altos = filas.filter((a) => a.fuga.nivel === "ALTO");
    const medios = filas.filter((a) => a.fuga.nivel === "MEDIO");
    const indices = filas.flatMap((a) => (a.desempeno.indice !== null ? [a.desempeno.indice] : []));
    const promedio = indices.length ? indices.reduce((s, x) => s + x, 0) / indices.length : null;
    const primero = [...filas].sort((a, b) => (prioridadDe(b) ?? 0) - (prioridadDe(a) ?? 0))[0];
    const ret = r.retencion;
    const fondo = ret.fondo.reduce((t, f) => ({ fondo: t.fondo + f.fondo, sugerido: t.sugerido + f.sugerido }), { fondo: 0, sugerido: 0 });
    const mejor = [...filas].sort((a, b) => (b.desempeno.indice ?? -1) - (a.desempeno.indice ?? -1))[0];

    cuerpo = (
      <div className={cn("flex flex-col gap-5 transition-opacity", perfil.isPlaceholderData && "opacity-60")}>
        <section className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4" aria-label="Resumen">
          <Kpi icono="group" titulo="Analistas" valor={miles(filas.length)} nota={`cierre de ${mesDe(r.periodo)}`} tono="bg-tile-lavender text-primary" />
          <Kpi icono="crisis_alert" titulo="Riesgo alto de fuga" valor={miles(altos.length)} nota={`${miles(medios.length)} más en riesgo medio`} tono="bg-primary-container text-brand-red" />
          <Kpi icono="person_alert" titulo="Retener primero" valor={primero ? nombreCorto(primero.nombre) : "—"} nota={primero ? (primero.retencion ? `pérdida esperada ${soles(primero.retencion.perdida_esperada)}` : `${nivelBonito(primero.perfil.categoria)} · costo ${costoDe(primero)}`) : ""} tono="bg-gold-container text-on-gold-container" />
          <Kpi icono="military_tech" titulo="Desempeño promedio" valor={`${num(promedio)}/100`} nota={mejor ? `mejor: ${nombreCorto(mejor.nombre)} (${num(mejor.desempeno.indice)})` : ""} tono="bg-success-container text-on-success-container" />
        </section>

        <article className="flex flex-col gap-4 rounded-[24px] bg-surface-lowest p-4 shadow-[0_8px_24px_-4px_rgb(139_0_41/0.08)] md:p-5">
          <Pestanas
            valor={vista}
            onCambio={setVista}
            panel={idPanel}
            opciones={[
              {
                v: "fuga",
                texto: "Riesgo de fuga",
                extra: altos.length > 0 && <span className="rounded-full bg-primary-container px-1.5 text-label-sm text-primary tabular-nums">{altos.length}</span>,
              },
              { v: "desempeno", texto: "Desempeño" },
            ]}
          />
          <div id={idPanel} role="tabpanel" aria-labelledby={`${idPanel}-${vista}`} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-title text-primary">{vista === "fuga" ? "Quiénes tienen más riesgo de dejar la Caja" : "Ranking de desempeño"}</h2>
              <p className="max-w-3xl text-body-sm text-on-surface-variant text-pretty">
                {vista === "fuga"
                  ? ret.modelo
                    ? "Ordenado por pérdida esperada: probabilidad de irse en 3 meses × costo de perderlo."
                    : "Ordenado por prioridad de retención: riesgo de fuga × costo de perderlo."
                  : "Índice de 0 a 100: percentil ponderado por dimensión."}
              </p>
            </div>
            {vista === "fuga" && ret.modelo && (
              <p className="rounded-[16px] bg-surface-low px-3.5 py-2.5 text-label-sm text-on-surface-variant text-pretty">
                Fondo de retención de {mesDe(ret.periodo_bolsa)}: {soles(fondo.fondo)} ({pct(ret.parametros?.fondo_pct_bolsa ?? 0)} de la bolsa de bonos). Sugerido:{" "}
                <strong className="text-on-surface">{soles(fondo.sugerido)}</strong>, tope {soles(ret.parametros?.tope_por_analista ?? 0)} por persona. El 20 % de mayor riesgo concentró el{" "}
                {pct(ret.modelo.captura_top20)} de las salidas en la prueba del modelo (datos sintéticos).
              </p>
            )}
            {vista === "fuga" ? (
              <TablaOrdenable key="fuga" filas={filas} columnas={colFuga} titulo="Analistas con más riesgo de dejar la Caja" inicial={{ id: "prioridad", dir: "descending" }} tarjeta={tarjetaFuga} buscar={textosAnalista} />
            ) : (
              <TablaOrdenable
                key={`desempeno-${dimensiones.join()}`}
                filas={filas}
                columnas={colDesempeno}
                titulo="Ranking de desempeño de analistas"
                inicial={{ id: "indice", dir: "descending" }}
                tarjeta={tarjetaDesempeno}
                buscar={textosAnalista}
              />
            )}
          </div>
        </article>
      </div>
    );
  }

  const versiones = r
    ? `reglas vigentes: categorías v${r.reglas.PERFIL_CATEGORIAS?.version ?? "—"}, ponderación v${r.reglas.PERFIL_PONDERACION?.version ?? "—"}, provisión v${r.reglas.PROVISION_SBS?.version ?? "—"}`
    : null;

  return (
    <PantallaJefatura items={items} rol={rolTexto} vista="Perfilado">
      <CabeceraJefatura
        titulo="Perfilado de analistas"
        subtitulo={
          <>
            Desempeño y riesgo de fuga de cada analista al último mes cerrado.
            {versiones && <span className="mt-1 block text-label-sm text-on-surface-variant/80">{versiones}</span>}
          </>
        }
        fichas={
          <span className="flex items-center gap-3">
            {/* el perfil se calcula al vuelo y puede tardar unos segundos: se avisa mientras se mantienen los datos
                anteriores. Va aquí y no junto a los filtros para no empujarlos a otra línea al aparecer. */}
            <span role="status" className="inline-flex items-center gap-2 text-label-sm text-on-surface-variant">
              {perfil.isFetching && r && (
                <>
                  {/* el Spinner trae su propio role="status": se oculta para que el aviso sea uno solo, en español */}
                  <span aria-hidden="true" className="inline-flex">
                    <Spinner className="size-4" />
                  </span>
                  Actualizando…
                </>
              )}
            </span>
            {r && (
              <button
                type="button"
                onClick={() => setMetodo(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-outline-variant px-4 text-label-lg text-primary transition-colors hover:bg-primary-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <Icono nombre="functions" className="text-[18px]" />
                Criterios y fórmulas
              </button>
            )}
            {editor && (
              <button
                type="button"
                onClick={() => setEditando(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-label-lg text-white transition-colors hover:bg-brand-red focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <Icono nombre="tune" className="text-[18px]" />
                Parámetros
              </button>
            )}
          </span>
        }
      />

      {(institucional && (agencias.data?.length ?? 0) > 1) || categorias.length > 1 ? (
        <section aria-label="Filtros" className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-8">
          {institucional && (agencias.data?.length ?? 0) > 1 && (
            <Filtro
              etiqueta="Agencia"
              valor={agencia}
              onCambio={setAgencia}
              opciones={[{ v: null, texto: "Todas" }, ...(agencias.data ?? []).map((a) => ({ v: a.agencia_id as number | null, texto: a.nombre.replace(/^Agencia /, "") }))]}
            />
          )}
          {categorias.length > 1 && (
            <Filtro etiqueta="Categoría" valor={categoria} onCambio={setCategoria} opciones={[{ v: null, texto: "Todas" }, ...categorias.map((c) => ({ v: c as string | null, texto: nivelBonito(c) }))]} />
          )}
        </section>
      ) : null}

      {cuerpo}

      <Dialogo abierto={!!elegido} alCerrar={() => setElegido(null)} tituloId={idFicha} lado>
        {elegido && <FichaAnalista a={elegido} tituloId={idFicha} par={r?.retencion.parametros ?? null} />}
      </Dialogo>
      <Dialogo abierto={metodo} alCerrar={() => setMetodo(false)} tituloId={idMetodo}>
        {r && <Metodologia ret={r.retencion} tituloId={idMetodo} />}
      </Dialogo>
      {editor && (
        <Dialogo abierto={editando} alCerrar={() => setEditando(false)} tituloId={idEditor}>
          {parametros.isPending ? (
            <div className="p-6">
              <Cargando bloques={2} />
            </div>
          ) : parametros.isError ? (
            <div className="p-6">
              <ErrorCarga error={parametros.error} reintentar={() => parametros.refetch()} />
            </div>
          ) : (
            <EditorParametros key={JSON.stringify(Object.values(parametros.data).map((p) => p.vigente.id))} parametros={parametros.data} alGuardar={() => setEditando(false)} tituloId={idEditor} />
          )}
        </Dialogo>
      )}
    </PantallaJefatura>
  );
}
