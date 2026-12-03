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

export const noAutenticado = () => new ErrorApi(401, "NO_AUTENTICADO", "Inicia sesión para usar este recurso.");
export const prohibido = (msg = "No tienes permiso para esta acción.") => new ErrorApi(403, "PROHIBIDO", msg);
