import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, guardarToken, leerToken, onSesionExpirada } from "./api";
import type { Usuario } from "./tipos";

interface Sesion {
  usuario: Usuario | null;
  cargando: boolean;
  entrar: (email: string, password: string, recordar: boolean) => Promise<Usuario>;
  salir: () => void;
}

const Ctx = createContext<Sesion | null>(null);

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [cargando, setCargando] = useState(() => leerToken() !== null);

  useEffect(() => {
    onSesionExpirada(() => {
      guardarToken(null);
      setUsuario(null);
      qc.clear();
    });
    if (!leerToken()) return;
    api<Usuario>("/auth/me")
      .then(setUsuario)
      .catch(() => guardarToken(null))
      .finally(() => setCargando(false));
  }, [qc]);

  const valor = useMemo<Sesion>(
    () => ({
      usuario,
      cargando,
      entrar: async (email, password, recordar) => {
        const r = await api<{ token: string; usuario: Usuario }>("/auth/login", { body: { email, password } });
        guardarToken(r.token, recordar);
        qc.clear();
        setUsuario(r.usuario);
        return r.usuario;
      },
      salir: () => {
        guardarToken(null);
        qc.clear();
        setUsuario(null);
      },
    }),
    [usuario, cargando, qc],
  );

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useSesion() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSesion fuera de ProveedorSesion");
  return s;
}

export const esAnalista = (u: Usuario | null) => !!u?.roles.some((r) => r.rol === "ANALISTA");

export const esGerencia = (u: Usuario | null) => !!u?.roles.some((r) => r.rol === "GERENCIA" || r.rol === "ADMIN");

/** Quién ve el perfilado (la API filtra por agencia a la jefatura) y quién cambia sus parámetros. */
export const vePerfilado = (u: Usuario | null) =>
  !!u?.roles.some((r) => ["JEFATURA", "GERENCIA", "ADMIN", "RRHH", "COMITE", "AUDITOR"].includes(r.rol));
export const editaPerfilado = (u: Usuario | null) => !!u?.roles.some((r) => ["GERENCIA", "ADMIN", "RRHH", "COMITE"].includes(r.rol));

/** Pantalla de inicio según el rol: analista → Inicio, jefatura → Metas del equipo, gerencia → tablero, RRHH/Comité → perfilado. */
export const inicioDe = (u: Usuario | null) =>
  esAnalista(u) ? "/" : u?.roles.some((r) => r.rol === "JEFATURA") ? "/equipo" : esGerencia(u) ? "/gerencia" : vePerfilado(u) ? "/perfilado" : "/login";
