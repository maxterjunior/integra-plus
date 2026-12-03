import { Elysia } from "elysia";
import { jwt } from "@elysiajs/jwt";
import { config } from "./config";
import { sql } from "./db";
import { noAutenticado, noEncontrado, prohibido } from "./errores";

export type Rol = "ANALISTA" | "JEFATURA" | "GERENCIA" | "RRHH" | "ADMIN" | "AUDITOR" | "COMITE";

export interface Usuario {
  id: string;
  nombre: string;
  email: string;
  roles: { rol: Rol; agencia: number | null }[];
}

const INSTITUCIONALES: Rol[] = ["GERENCIA", "RRHH", "COMITE", "AUDITOR", "ADMIN"];

export const tieneRol = (u: Usuario, ...roles: Rol[]) => u.roles.some((r) => roles.includes(r.rol));
export const esInstitucional = (u: Usuario) => tieneRol(u, ...INSTITUCIONALES);
export const agenciasJefatura = (u: Usuario) =>
  u.roles.filter((r) => r.rol === "JEFATURA" && r.agencia !== null).map((r) => r.agencia as number);

export function exigirRol(u: Usuario | null, ...roles: Rol[]): Usuario {
  if (!u) throw noAutenticado();
  if (!tieneRol(u, ...roles)) throw prohibido(`Necesitas uno de estos roles: ${roles.join(", ")}.`);
  return u;
}

/** Agencias que el usuario puede ver: todas (null) si es institucional; si no, las de su rol. */
export function agenciasVisibles(u: Usuario): number[] | null {
  if (esInstitucional(u)) return null;
  return [...new Set(u.roles.map((r) => r.agencia).filter((a): a is number => a !== null))];
}

export async function agenciaDeAnalista(analistaId: string): Promise<number> {
  const [a] = await sql`select agencia_id from org.analista where analista_id = ${analistaId}`;
  if (!a) throw noEncontrado("El analista");
  return a.agencia_id as number;
}

/** Un analista ve lo suyo; la jefatura, su agencia; los roles institucionales, todo. */
export async function exigirAccesoAnalista(u: Usuario, analistaId: string): Promise<number> {
  const agencia = await agenciaDeAnalista(analistaId);
  if (u.id === analistaId || esInstitucional(u) || agenciasJefatura(u).includes(agencia)) return agencia;
  throw prohibido("Solo puedes ver datos de tu propia cartera o de tu agencia.");
}

export function exigirJefaturaDe(u: Usuario, agenciaId: number): void {
  if (!agenciasJefatura(u).includes(agenciaId))
    throw prohibido("Solo la jefatura de esta agencia puede hacer esto.");
}

export async function cargarUsuario(id: string, fecha: string): Promise<Usuario | null> {
  const [u] = await sql`
    select usuario_id, nombres || ' ' || apellidos as nombre, email
    from org.usuario where usuario_id = ${id} and activo`;
  if (!u) return null;
  const roles = await sql`
    select rol_id, agencia_id from org.usuario_rol
    where usuario_id = ${id} and vigente_desde <= ${fecha}::date
      and (vigente_hasta is null or vigente_hasta >= ${fecha}::date)`;
  return {
    id: u.usuario_id,
    nombre: u.nombre,
    email: u.email,
    roles: roles.map((r: { rol_id: Rol; agencia_id: number | null }) => ({ rol: r.rol_id, agencia: r.agencia_id })),
  };
}

export const jwtPlugin = jwt({ name: "jwt", secret: config.jwtSecret, exp: "8h" });

/**
 * Agrega `usuario` al contexto. El token solo lleva el id: roles y agencias se leen de la base
 * en cada pedido, así un cambio de rol o una baja surten efecto de inmediato.
 */
export const autenticacion = new Elysia({ name: "autenticacion" })
  .use(jwtPlugin)
  .derive({ as: "global" }, async ({ jwt, headers }) => {
    const h = headers.authorization;
    if (!h?.startsWith("Bearer ")) return { usuario: null as Usuario | null };
    const payload = await jwt.verify(h.slice(7));
    if (!payload || typeof payload.sub !== "string") return { usuario: null as Usuario | null };
    return { usuario: await cargarUsuario(payload.sub, config.fechaDemo) };
  });

export function exigirSesion(u: Usuario | null): Usuario {
  if (!u) throw noAutenticado();
  return u;
}
