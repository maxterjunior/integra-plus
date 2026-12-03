import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";
import { Pantalla } from "@/components/integra/marca";
import { ProveedorSesion, esAnalista, useSesion } from "@/lib/sesion";
import { ErrorApi } from "@/lib/api";
import { Login } from "@/pages/login";
import { Inicio } from "@/pages/inicio";
import { Metas } from "@/pages/metas";
import { Ruta } from "@/pages/ruta";
import { Premios } from "@/pages/premios";
import { Mas } from "@/pages/mas";
import { Equipo, InformeEquipo } from "@/pages/equipo";
import { MetasEquipo } from "@/pages/equipo-metas";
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

function Protegida({ children, rol }: { children: ReactNode; rol: "analista" | "jefatura" }) {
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
  const analista = esAnalista(usuario);
  if (rol === "analista" && !analista) return <Navigate to="/equipo" replace />;
  if (rol === "jefatura" && !usuario.roles.some((r) => r.rol === "JEFATURA")) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function Rutas() {
  const { usuario } = useSesion();
  return (
    <Routes>
      <Route path="/login" element={usuario ? <Navigate to={esAnalista(usuario) ? "/" : "/equipo"} replace /> : <Login />} />
      <Route path="/" element={<Protegida rol="analista"><Inicio /></Protegida>} />
      <Route path="/metas" element={<Protegida rol="analista"><Metas /></Protegida>} />
      <Route path="/ruta" element={<Protegida rol="analista"><Ruta /></Protegida>} />
      <Route path="/premios" element={<Protegida rol="analista"><Premios /></Protegida>} />
      <Route path="/mas" element={<Protegida rol="analista"><Mas /></Protegida>} />
      <Route path="/equipo" element={<Protegida rol="jefatura"><MetasEquipo /></Protegida>} />
      <Route path="/equipo/informes" element={<Protegida rol="jefatura"><Equipo /></Protegida>} />
      <Route path="/equipo/informes/:id" element={<Protegida rol="jefatura"><InformeEquipo /></Protegida>} />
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
