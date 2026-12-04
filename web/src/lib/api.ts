/** Cliente de la API INTEGRA 360 (siempre bajo /api). En desarrollo Vite lo redirige a http://localhost:3000. */

const BASE = import.meta.env.VITE_API_URL ?? "/api";
const CLAVE_TOKEN = "integra.token";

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

export function leerToken(): string | null {
  try {
    return localStorage.getItem(CLAVE_TOKEN) ?? sessionStorage.getItem(CLAVE_TOKEN);
  } catch {
    return null;
  }
}

export function guardarToken(token: string | null, recordar = true) {
  try {
    localStorage.removeItem(CLAVE_TOKEN);
    sessionStorage.removeItem(CLAVE_TOKEN);
    if (token) (recordar ? localStorage : sessionStorage).setItem(CLAVE_TOKEN, token);
  } catch {
    /* almacenamiento bloqueado: la sesión dura lo que la pestaña */
  }
}

let alExpirar: (() => void) | null = null;
export const onSesionExpirada = (fn: () => void) => {
  alExpirar = fn;
};

export async function api<T>(ruta: string, opciones: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = leerToken();
  const res = await fetch(BASE + ruta, {
    method: opciones.method ?? (opciones.body ? "POST" : "GET"),
    headers: {
      ...(opciones.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opciones.body !== undefined ? JSON.stringify(opciones.body) : undefined,
  });
  const texto = await res.text();
  const datos = texto ? JSON.parse(texto) : null;
  if (!res.ok) {
    if (res.status === 401 && token) alExpirar?.();
    throw new ErrorApi(
      res.status,
      datos?.error ?? "ERROR",
      datos?.mensaje ?? "No pudimos completar la operación. Intenta de nuevo.",
      datos?.detalle,
    );
  }
  return datos as T;
}
