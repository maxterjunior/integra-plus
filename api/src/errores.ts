/** Error de negocio con código HTTP y un código estable que el frontend puede interpretar. */
export class ErrorApi extends Error {
  constructor(
    public status: number,
    public codigo: string,
    mensaje: string,
    public detalle?: unknown,
  ) {
    super(mensaje);
  }
}

export const noAutenticado = () =>
  new ErrorApi(401, "NO_AUTENTICADO", "Inicia sesión para usar este recurso.");
export const prohibido = (msg = "No tienes permiso para esta acción.") =>
  new ErrorApi(403, "PROHIBIDO", msg);
export const noEncontrado = (que: string) => new ErrorApi(404, "NO_ENCONTRADO", `${que} no existe.`);
export const conflicto = (codigo: string, msg: string, detalle?: unknown) =>
  new ErrorApi(409, codigo, msg, detalle);
export const reglaIncumplida = (codigo: string, msg: string, detalle?: unknown) =>
  new ErrorApi(422, codigo, msg, detalle);

/** Traduce los errores de PostgreSQL que la base usa como reglas de negocio. */
export function desdePostgres(e: unknown): ErrorApi | null {
  const err = e as { errno?: string; code?: string; message?: string; constraint?: string };
  const code = err.errno ?? err.code;
  const msg = err.message ?? "";
  if (code === "23514" || /check constraint/i.test(msg)) {
    if (/presupuesto/i.test(msg))
      return conflicto("PRESUPUESTO_INSUFICIENTE", "El presupuesto de la agencia no alcanza para esta operación (RN-10).");
    if (/oferta/i.test(msg))
      return reglaIncumplida("RN-01", "La meta no puede quedar por debajo de la línea base (RN-01).");
    return reglaIncumplida("RESTRICCION", "Los datos no cumplen una regla de la base.", msg);
  }
  if (code === "23505" || /duplicate key/i.test(msg)) {
    if (/hash_contenido/i.test(msg))
      return conflicto("EVIDENCIA_DUPLICADA", "Esa evidencia ya fue cargada antes.");
    return conflicto("DUPLICADO", "El registro ya existe.", msg);
  }
  if (code === "P0001" && /append-only/i.test(msg))
    return conflicto("INMUTABLE", "Ese registro es histórico y no se puede modificar.");
  return null;
}
