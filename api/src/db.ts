import { SQL } from "bun";
import { config } from "./config";
import { ErrorApi } from "./errores";

/**
 * Acceso a datos al estilo de la plantilla CorAll: toda la lógica vive en funciones PostgreSQL
 * `esquema.funcion(req json) RETURNS json` (carpeta postgres/) y el backend solo las llama.
 */
export const sql = new SQL(config.databaseUrl, { idleTimeout: 20, max: 10, connectionTimeout: 10 });

export interface IPgResult {
  result?: any;
  error?: string;
  /** Código estable de negocio (RN-09, PROHIBIDO, …) que manda aud.fallar en el HINT. */
  codigo?: string;
  status?: number;
}

type ErrorPg = { message?: string; errno?: string; code?: string; hint?: string; detail?: string };

/** Traduce el error de PostgreSQL: los de negocio traen 'CODIGO|status' en el HINT (ver postgres/aud/fallar.sql). */
function traducir(e: unknown): IPgResult {
  const err = e as ErrorPg;
  const msg = err.message ?? String(e);
  const hint = err.hint ?? "";
  const m = /^([A-Z0-9_-]+)\|(\d{3})$/.exec(hint);
  if (m) return { error: msg, codigo: m[1], status: Number(m[2]) };
  const code = err.errno ?? err.code;
  if (code === "23514" && /presupuesto/i.test(msg))
    return { error: "El presupuesto de la agencia no alcanza para esta operación (RN-10).", codigo: "PRESUPUESTO_INSUFICIENTE", status: 409 };
  if (code === "23514" && /oferta/i.test(msg))
    return { error: "La meta no puede quedar por debajo de la línea base (RN-01).", codigo: "RN-01", status: 422 };
  if (code === "23505") return { error: "El registro ya existe.", codigo: "DUPLICADO", status: 409 };
  // tabla o columna que no existe: la base no tiene aplicada una migración (postgres/migracion_*.sql)
  if (code === "42P01" || code === "42703") {
    console.error(`[DB] ${msg}: ¿falta aplicar una migración de postgres/?`);
    return { error: "Esta función necesita una actualización de la base que aún no se aplicó.", codigo: "MIGRACION_PENDIENTE", status: 503 };
  }
  if (code === "P0001" && /append-only/i.test(msg))
    return { error: "Ese registro es histórico y no se puede modificar.", codigo: "INMUTABLE", status: 409 };
  // cualquier otro es un defecto, no un mensaje de negocio
  return { error: msg, codigo: "BD", status: 500 };
}

/** Ejecuta `SELECT esquema.funcion($1)` y devuelve { result } o { error, codigo, status }. Nunca lanza. */
export async function execProcedure(procedimiento: string, req: Record<string, unknown>): Promise<IPgResult> {
  if (!/^[a-z_]+\.[a-z_]+$/.test(procedimiento)) return { error: `Procedimiento inválido: ${procedimiento}`, codigo: "BD", status: 500 };
  const inicio = Date.now();
  try {
    // el objeto va tal cual: Bun lo serializa como json (un string JSON llegaría como escalar de texto)
    const filas = await sql.unsafe(`SELECT ${procedimiento}($1::json) AS output`, [req]);
    if (Bun.env.LOG_SQL) console.log(`[DB] ${procedimiento} - ${Date.now() - inicio}ms`);
    return { result: filas[0]?.output };
  } catch (e) {
    const r = traducir(e);
    if (r.status === 500) console.error(`[DB] Error en ${procedimiento}:`, r.error);
    return r;
  }
}

/**
 * Atajo para los endpoints: devuelve el resultado o lanza ErrorApi con el código y status de la base.
 * Algunas funciones de flujo devuelven `{ error }` dentro del JSON (p. ej. compromiso vencido) para
 * conservar lo que grabaron; también se convierten en 409.
 */
export async function proc<T = any>(procedimiento: string, req: Record<string, unknown>): Promise<T> {
  const r = await execProcedure(procedimiento, req);
  if (r.error !== undefined) {
    if (r.status === 500) throw new ErrorApi(500, "INTERNO", "Ocurrió un error inesperado. Revisa el log del servidor.");
    throw new ErrorApi(r.status ?? 400, r.codigo ?? "ERROR", r.error);
  }
  if (r.result && typeof r.result === "object" && "error" in r.result && typeof r.result.error === "string") {
    throw new ErrorApi(409, r.result.estado ?? "CONFLICTO", r.result.error);
  }
  return r.result as T;
}
