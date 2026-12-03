export type Rol = "ANALISTA" | "JEFATURA" | "GERENCIA" | "RRHH" | "ADMIN" | "AUDITOR" | "COMITE";

export interface Usuario {
  id: string;
  nombre: string;
  email: string;
  roles: { rol: Rol; agencia: number | null }[];
}

export type NivelMeta = "SEGURA" | "RETADORA" | "AMBICIOSA";

export interface Factor {
  orden: number;
  factor: string;
  valor_texto: string | null;
  efecto_soles: number;
}

export interface Oferta {
  oferta_id: string;
  nivel_meta: NivelMeta;
  obligatoria: boolean;
  monto_vigente: number;
  probabilidad: number;
  mora_max: number;
  linea_base: number;
  bono_soles: number;
  puntos: number;
  factores: Factor[];
}

export interface MiMeta {
  hoy: string;
  ciclo: {
    ciclo_id: number;
    periodo_id: number;
    estado: string;
    agencia: string;
    meta_agencia: number;
    coyuntura_evento_id: string | null;
    fecha_fin: string;
  };
  ofertas: Oferta[];
  avance: {
    fecha: string;
    colocado: number;
    mora: number | null;
    alertas_pendientes: number;
    pct_retadora: number | null;
    falta_retadora: number | null;
  } | null;
  compromiso: { compromiso_id: string; estado: string; solicitado_en: string } | null;
  puedeComprometerse: { valor: boolean; motivo: string | null };
}

export interface Simulacion {
  entradas: { renovaciones: number; nuevos: number; recuperados: number; montoRenovacion: number; montoNuevo: number };
  colocado_hoy: number;
  mora_hoy: number;
  colocacion: number;
  pct_ambiciosa: number;
  tramo: string;
  bono: number;
  puntos: number;
  puntos_12m: number;
  nivel_actual: string;
  nivel: string;
  probabilidad: number;
  regla: string;
  explicacion: string;
}

export interface Puntos {
  disponible: number;
  pendiente: number;
  puntos_12m: number;
  nivel: string;
  siguiente_nivel: { nivel: string; faltan: number } | null;
  movimientos: { movimiento_id: number; origen: string; puntos: number; estado: string; creado_en: string }[];
}

export interface Recompensa {
  recompensa_id: number;
  nombre: string;
  categoria: "FORMACION" | "MENTORIA" | "RECONOCIMIENTO" | "EXPERIENCIA" | "TIEMPO_LIBRE";
  costo_puntos: number;
  costo_soles: number;
  nivel_minimo: string | null;
  stock: number | null;
  canjeable?: boolean;
  motivo?: string | null;
}

export interface Canje {
  canje_id: string;
  estado: "SOLICITADO" | "APROBADO" | "ENTREGADO" | "ANULADO";
  creado_en: string;
  recompensa_id: number;
  recompensa: string;
  categoria: Recompensa["categoria"];
  puntos: number;
}

export interface Mision {
  asignacion_id: string;
  codigo: string;
  nombre: string;
  estado: string;
  linea_base: number;
  objetivo: number;
  resultado: number | null;
  fecha_inicio: string;
  fecha_fin: string;
  puntos_base: number;
  evidencias: number;
}

export interface EventoCoyuntura {
  evento_id: string;
  nombre: string;
  estado: string;
  fecha_inicio: string;
  fecha_fin: string;
  analogo: string | null;
  agencias: { agencia: string; factor: number; meta_antes: number; meta_despues: number }[];
}

export interface Liquidacion {
  periodo_id: number;
  colocado_final: number;
  mora_final: number;
  cumple_segura: boolean;
  cumple_retadora: boolean;
  tramo_ambiciosa: string | null;
  bloqueado_por_calidad: boolean;
  bono_soles: number;
  puntos: number;
  regla_aplicada: string;
}

export interface InformeResumen {
  informe_id: string;
  periodo_id: number;
  estado: string;
  cifras_total: number;
  cifras_ok: number;
}

export interface InformeDetalle {
  informe_id: string;
  periodo_id: number;
  estado: string;
  versiones: {
    version: number;
    origen: string;
    contenido: { resumen: string; fortalezas: string[]; para_atender: string[]; sugerencias: string[]; satisfaccion?: string };
    cifras_total: number;
    cifras_ok: number;
  }[];
}
