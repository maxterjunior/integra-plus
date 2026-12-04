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
  /** cómo se presenta la pestaña Contexto (regla CONTEXTO_META, la edita Gerencia) */
  contexto?: ParamContexto;
}

export interface ParamContexto {
  titulo: string;
  subtitulo: string;
  texto_sin_evento: string;
  /** admite **negrita** */
  nota_criterios: string;
  mostrar: { evento: boolean; condiciones: boolean; criterios: boolean; nota: boolean };
  condiciones: { evento: boolean; cierre: boolean; mora: boolean };
  criterios: { max_factores: number; realidad_nacional: boolean };
}

export interface ReglaDesarrollo {
  colaboracion: { puntos_util: number; tope_mes: number; tope_mismo_colega_mes: number };
  aprendizaje: { puntos_minicurso: number; puntos_curso: number; tope_mes: number };
}

/** Lo ganado en el mes por colaborar (buzón de dudas) y aprender (cursos). */
export interface DesarrolloMes {
  colaboraciones: number;
  puntos_colaboracion: number;
  cursos: number;
  puntos_aprendizaje: number;
}

export interface Simulacion {
  entradas: {
    renovaciones: number;
    nuevos: number;
    recuperados: number;
    montoRenovacion: number;
    montoNuevo: number;
    montoRecuperado: number;
    colaboraciones: number;
    minicursos: number;
    cursos: number;
  };
  /** Colaboración y aprendizaje: solo puntos, con los topes del mes (lo ya ganado se descuenta). */
  desarrollo: {
    regla: ReglaDesarrollo;
    mes: DesarrolloMes;
    contadas: { colaboraciones: number; minicursos: number; cursos: number };
    topado: boolean;
  };
  /** meta: por cumplir la Segura o la Retadora; gestion: por cada renovación, nuevo y recuperado. */
  puntos_detalle: { meta: number; gestion: number; colaboracion: number; aprendizaje: number };
  /** Lo que aporta cada criterio según la regla MI_META vigente (puntos y monto promedio). */
  criterios: Record<"renovacion" | "nuevo" | "recuperado", { puntos: number; monto: number }>;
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
  descripcion: string | null;
  /** ruta en web/public; sin imagen se dibuja el arte de la categoría */
  imagen: string | null;
  costo_puntos: number;
  costo_soles: number;
  stock: number | null;
  canjeable?: boolean;
  motivo?: string | null;
}

export type ModalidadEntrega = "AGENCIA" | "SUPERVISOR";
export type HorarioEntrega = "MANANA" | "TARDE";

export interface Canje {
  canje_id: string;
  codigo: string;
  estado: "SOLICITADO" | "APROBADO" | "ENTREGADO" | "ANULADO";
  creado_en: string;
  modalidad: ModalidadEntrega | null;
  horario: HorarioEntrega | null;
  recompensa_id: number;
  recompensa: string;
  categoria: Recompensa["categoria"];
  imagen: string | null;
  puntos: number;
}

/** Lo que devuelve POST /canjes. */
export interface CanjeHecho {
  canje_id: string;
  codigo: string;
  recompensa: string;
  modalidad: ModalidadEntrega;
  horario: HorarioEntrega;
  /** negativo: lo descontado */
  puntos: number;
  saldo_restante: number;
}

/** Movimiento del mes en Premios, agencia del analista y el último teléfono que dejó al canjear. */
export interface ResumenPremios {
  periodo_id: number;
  ganados_mes: number;
  canjeados_mes: number;
  entregados_mes: number;
  agencia: string | null;
  telefono: string | null;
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

/** Desempeño del propio analista por dimensión (kpi.get_mi_desempeno): percentil 0..100 y promedio de su agencia. */
export interface MiDesempeno {
  periodo: number;
  indice: number | null;
  dimensiones: Record<string, { puntaje: number; peso: number; metricas: Record<string, number> }> | null;
  agencia: Record<string, number> | null;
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

/* ------------------------------------------------------------------ Buzón de dudas (Mi Ruta) */

export type AccionDuda = "COBRANZA" | "COBRANZA_PREVENTIVA" | "RENOVAR" | "RECUPERAR";

/** Por qué se invitó a un colega: casos parecidos que tuvo y cuántos salieron bien. */
export interface MotivoInvitacion {
  criterio: "NORMALIZO_ATRASO" | "PAGO_PUNTUAL";
  casos: number;
  exitos: number;
  tasa_exito: number;
  misma_agencia: boolean;
}

export interface DudaResumen {
  duda_id: string;
  texto: string;
  estado: "ABIERTA" | "RESUELTA";
  ia_estado: "PENDIENTE" | "LISTA" | "ERROR";
  accion: AccionDuda | null;
  creado_en: string;
  con_cliente: boolean;
  cliente: string | null;
  respuestas: number;
  invitados: number;
}

export interface PedidoAyuda {
  duda_id: string;
  texto: string;
  estado: "ABIERTA" | "RESUELTA";
  accion: AccionDuda | null;
  creado_en: string;
  motivo: MotivoInvitacion;
  autor: string;
  agencia: string;
  respondiste: boolean;
  te_agradecieron: boolean;
}

export interface Buzon {
  regla: ReglaDesarrollo["colaboracion"];
  mes: DesarrolloMes;
  mis_dudas: DudaResumen[];
  te_piden_ayuda: PedidoAyuda[];
}

export interface MensajeDuda {
  mensaje_id: number;
  texto: string;
  creado_en: string;
  es_ia: boolean;
  modelo: string | null;
  fuentes: { codigo: string; titulo: string; fuente: string }[] | null;
  autor_id: string | null;
  autor: string | null;
  es_autor_duda: boolean;
  util: boolean;
  puntos: number | null;
}

export interface Duda {
  duda_id: string;
  texto: string;
  estado: "ABIERTA" | "RESUELTA";
  accion: AccionDuda | null;
  ia_estado: "PENDIENTE" | "LISTA" | "ERROR";
  ia_error: string | null;
  creado_en: string;
  resuelta_en: string | null;
  autor: { analista_id: string; nombre: string; agencia: string };
  /** El código solo lo ven quien preguntó y su jefatura; los colegas invitados ven el perfil. */
  cliente: { codigo?: string; sector: string | null; tipo_credito: string; producto: string; zona_tipo: string | null; monto_rango: string; dias_atraso: number | null } | null;
  soy_autor: boolean;
  soy_invitado: boolean;
  puedo_responder: boolean;
  puntos_util: number;
  invitados: { analista_id: string; nombre: string; agencia: string; motivo: MotivoInvitacion; respondio: boolean }[];
  mensajes: MensajeDuda[];
}

/* ------------------------------------------------------------------ Aprendizaje */

export interface Curso {
  curso_id: number;
  codigo: string;
  nombre: string;
  tipo: "MINICURSO" | "CURSO";
  tema: string;
  categoria: "VENTAS" | "LIDERAZGO" | "MORA" | null;
  /** nivel de la academia que lo desbloquea */
  nivel: number;
  minutos: number;
  descripcion: string | null;
  /** '3 pasos · Caso bodega Virú + reto' */
  resumen: string | null;
  contenido: ContenidoCurso | null;
  puntos: number;
  bloqueado: boolean;
  completado_en: string | null;
  puntos_ganados: number | null;
}

/** Microcurso de 3 pasos: caso real, técnica clave y reto. */
export interface ContenidoCurso {
  caso: string;
  tecnica: string[];
  pregunta: string;
  opciones: { texto: string; ok: boolean; feedback: string }[];
}

export interface NivelAcademia {
  nivel: number;
  nombre: string;
  puntos_min: number;
  desbloquea: string | null;
}

export interface Cursos {
  regla: ReglaDesarrollo["aprendizaje"];
  mes: DesarrolloMes;
  academia: { puntos: number; racha_dias: number; nivel: NivelAcademia; siguiente: NivelAcademia | null; niveles: NivelAcademia[] };
  cursos: Curso[];
}

/** Lo que devuelve POST /cursos/:id/completar. */
export interface CursoCompletado {
  curso_id: number;
  puntos: number;
  motivo: string | null;
  puntos_academia: number;
  nuevo_nivel: NivelAcademia | null;
}

/* ------------------------------------------------------------------ Mi Cartera */

export type EstadoCliente = "AL_DIA" | "ATRASO" | "MORA";
export type TipoNota = "NOTA" | "ACUERDO" | "RECORDATORIO";

export interface ClienteCartera {
  cliente_id: string;
  codigo: string;
  tipo_persona: "N" | "J";
  zona: string | null;
  sector: string;
  estado: EstadoCliente;
  saldo: number;
  dias_atraso: number;
  creditos: number;
  vence: string | null;
  notas: number;
  ultima_nota: string | null;
  ultima_nota_en: string | null;
}

export interface Cartera {
  hoy: string;
  periodo_foto: number | null;
  resumen: {
    clientes: number;
    /** tope de clientes de la categoría del analista; null si no tiene categoría */
    capacidad: number | null;
    al_dia: number;
    atraso: number;
    mora: number;
    saldo: number;
    saldo_anterior: number | null;
    mora_pct: number;
    mora_max: number | null;
    con_notas: number;
  };
  cobros: { mes: number; cuotas_mes: number; hoy: number; cuotas_hoy: number };
  sectores: { sector: string; clientes: number; saldo: number }[];
  clientes: ClienteCartera[];
}

export interface NotaCliente {
  nota_id: number;
  texto: string;
  tipo: TipoNota;
  creado_en: string;
}
