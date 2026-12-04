import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";
import { Pantalla } from "@/components/integra/marca";
import { ProveedorSesion, esAnalista, esGerencia, inicioDe, useSesion, vePerfilado } from "@/lib/sesion";
import { ErrorApi } from "@/lib/api";
import { Login } from "@/pages/login";
import { Inicio } from "@/pages/inicio";
import { Metas } from "@/pages/metas";
import { Ruta } from "@/pages/ruta";
import { Premios } from "@/pages/premios";
import { ProcesoCanje } from "@/pages/canje";
import { Aprende } from "@/pages/aprende";
import { Mas, MisInformes } from "@/pages/mas";
import { MiCartera } from "@/pages/cartera";
import { Equipo, InformeEquipo } from "@/pages/equipo";
import { MetasEquipo } from "@/pages/equipo-metas";
import { TableroGerencia } from "@/pages/gerencia";
import { ParametrosGerencia } from "@/pages/parametros";
import { Perfilado } from "@/pages/perfilado";
import "./index.css";

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (n, e) => !(e instanceof ErrorApi && e.status < 500) && n < 2,
    },
  },
});

function Protegida({ children, rol }: { children: ReactNode; rol: "analista" | "jefatura" | "gerencia" | "perfilado" }) {
  const { usuario, cargando } = useSesion();
  if (cargando)
    return (
      <Pantalla nav={false}>
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      </Pantalla>
    );
  if (!usuario) return <Navigate to="/login" replace />;
  const permitido =
    rol === "analista"
      ? esAnalista(usuario)
      : rol === "jefatura"
        ? usuario.roles.some((r) => r.rol === "JEFATURA")
        : rol === "perfilado"
          ? vePerfilado(usuario)
          : esGerencia(usuario);
  if (!permitido) {
    const inicio = inicioDe(usuario);
    // un rol sin pantalla propia (RRHH, Auditoría…) no tiene a dónde ir: se cierra la sesión en vez de rebotar
    return inicio === "/login" ? <SinVista /> : <Navigate to={inicio} replace />;
  }
  return <>{children}</>;
}

function SinVista() {
  const { salir } = useSesion();
  return (
    <Pantalla nav={false}>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-page text-center">
        <p className="text-body text-on-surface-variant">Tu rol todavía no tiene una vista en Integra 360.</p>
        <button type="button" onClick={salir} className="rounded-full bg-primary px-5 py-2.5 text-label-lg text-white">
          Cerrar sesión
        </button>
      </div>
    </Pantalla>
  );
}

function Rutas() {
  const { usuario } = useSesion();
  return (
    <Routes>
      <Route path="/login" element={!usuario ? <Login /> : inicioDe(usuario) === "/login" ? <SinVista /> : <Navigate to={inicioDe(usuario)} replace />} />
      <Route path="/" element={<Protegida rol="analista"><Inicio /></Protegida>} />
      <Route path="/metas" element={<Protegida rol="analista"><Metas /></Protegida>} />
      <Route path="/ruta" element={<Protegida rol="analista"><Ruta /></Protegida>} />
      <Route path="/premios" element={<Protegida rol="analista"><Premios /></Protegida>} />
      <Route path="/premios/canjear/:id" element={<Protegida rol="analista"><ProcesoCanje /></Protegida>} />
      <Route path="/aprende" element={<Protegida rol="analista"><Aprende /></Protegida>} />
      <Route path="/cartera" element={<Protegida rol="analista"><MiCartera /></Protegida>} />
      <Route path="/mas" element={<Protegida rol="analista"><Mas /></Protegida>} />
      <Route path="/mas/informes" element={<Protegida rol="analista"><MisInformes /></Protegida>} />
      <Route path="/equipo" element={<Protegida rol="jefatura"><MetasEquipo /></Protegida>} />
      <Route path="/equipo/informes" element={<Protegida rol="jefatura"><Equipo /></Protegida>} />
      <Route path="/equipo/informes/:id" element={<Protegida rol="jefatura"><InformeEquipo /></Protegida>} />
      <Route path="/gerencia" element={<Protegida rol="gerencia"><TableroGerencia /></Protegida>} />
      <Route path="/gerencia/parametros" element={<Protegida rol="gerencia"><ParametrosGerencia /></Protegida>} />
      <Route path="/perfilado" element={<Protegida rol="perfilado"><Perfilado /></Protegida>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <ProveedorSesion>
          <Rutas />
          <Toaster position="top-center" />
        </ProveedorSesion>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
