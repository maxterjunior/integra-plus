import { Elysia } from "elysia";
import { jwt } from "@elysiajs/jwt";
import { ahora, config } from "./config";
import { proc } from "./db";
import { noAutenticado, prohibido } from "./errores";

export type Rol = "ANALISTA" | "JEFATURA" | "GERENCIA" | "RRHH" | "ADMIN" | "AUDITOR" | "COMITE";

export interface Usuario {
  id: string;
  nombre: string;
  email: string;
  roles: { rol: Rol; agencia: number | null }[];
}

export const tieneRol = (u: Usuario, ...roles: Rol[]) => u.roles.some((r) => roles.includes(r.rol));

/** Autorización por rol (la hace el backend). El alcance por agencia lo aplica cada función SQL. */
export function exigirRol(u: Usuario | null, ...roles: Rol[]): Usuario {
  if (!u) throw noAutenticado();
  if (!tieneRol(u, ...roles)) throw prohibido(`Necesitas uno de estos roles: ${roles.join(", ")}.`);
  return u;
}

export function exigirSesion(u: Usuario | null): Usuario {
  if (!u) throw noAutenticado();
  return u;
}

/** Usuario activo con sus roles vigentes, desde org.get_usuario_sesion. null si no existe. */
export async function cargarUsuario(id: string): Promise<Usuario | null> {
  const u = await proc<Usuario | Record<string, never>>("org.get_usuario_sesion", { id, hoy: config.fechaDemo });
  return "id" in u ? (u as Usuario) : null;
}

/**
 * Datos que toda función SQL recibe en su req: quién actúa, el reloj de la demo y la IP para la bitácora.
 * Se mezclan con los parámetros del endpoint: `proc('esquema.fn', { ...contexto(u, ip), ...params })`.
 */
export function contexto(u: Usuario | null, ip: string | null) {
  return { usuario_id: u?.id ?? null, hoy: config.fechaDemo, ahora: ahora().toISOString(), ip };
}

export function ipDe(server: { requestIP(r: Request): { address: string } | null } | null, request: Request) {
  return server?.requestIP(request)?.address ?? null;
}

export const jwtPlugin = jwt({ name: "jwt", secret: config.jwtSecret, exp: "8h" });

/** Agrega `usuario` al contexto. El token solo lleva el id: roles y agencias se leen de la base en cada pedido. */
export const autenticacion = new Elysia({ name: "autenticacion" })
  .use(jwtPlugin)
  .derive({ as: "global" }, async ({ jwt, headers }) => {
    const h = headers.authorization;
    if (!h?.startsWith("Bearer ")) return { usuario: null as Usuario | null };
    const payload = await jwt.verify(h.slice(7));
    if (!payload || typeof payload.sub !== "string") return { usuario: null as Usuario | null };
    return { usuario: await cargarUsuario(payload.sub) };
  });
