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

/** Ruta sugerida de clientes (GET /ruta): la lista la decide la base; el plan por días, reglas o IA. */
export type AccionRuta = "COBRANZA" | "COBRANZA_PREVENTIVA" | "COYUNTURA" | "RENOVAR" | "RECUPERAR";
export type CanalRuta = "VISITA" | "LLAMADA";

export interface ClienteRuta {
  prioridad: number;
  cliente_id: string;
  codigo: string;
  tipo_persona: "N" | "J";
  zona: string | null;
  zona_tipo: string | null;
  sector: string | null;
  accion: AccionRuta;
  canal: CanalRuta;
  puntaje: number;
  monto_potencial: number;
  saldo: number;
  dias_atraso: number;
  avance_cuotas: number;
  vence: string | null;
  peor_atraso_24m: number;
  ultima_visita: string | null;
  ultimo_pago: string | null;
  coyuntura: string | null;
  motivos: string[];
}

export interface PlanRuta {
  origen: "IA" | "REGLAS";
  modelo: string | null;
  resumen: string;
  dias: { fecha: string; enfoque: string; paradas: { codigo: string; consejo: string }[] }[];
  consejos: string[];
  cierres_para_meta: number | null;
  aviso?: string;
}

export interface RutaClientes {
  hoy: string;
  dias_habiles_restantes: number;
  meta: {
    nivel: "RETADORA" | "AMBICIOSA" | null;
    objetivo: number | null;
    colocado: number;
    falta: number;
    mora: number | null;
    mora_max: number | null;
  };
  resumen: { clientes: number; visitas: number; llamadas: number; potencial: number; por_accion: Partial<Record<AccionRuta, number>> } | null;
  aprendizajes: {
    devoluciones: { motivo: string; veces: number }[];
    informe: { periodo: number; para_atender: string[] | null; sugerencias: string[] | null } | null;
  };
  clientes: ClienteRuta[];
  plan: PlanRuta;
  /** estado: ARMANDO mientras la IA trabaja en segundo plano; LISTO o ERROR al terminar; null si no se pidió hoy. */
  ia: { disponible: boolean; estado: "ARMANDO" | "LISTO" | "ERROR" | null; aviso?: string; error?: string };
}
