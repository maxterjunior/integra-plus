import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Buzon, Canje, Cartera, NotaCliente, Cursos, Duda, EventoCoyuntura, InformeResumen, Liquidacion, MiDesempeno, MiMeta, Mision, Puntos, Recompensa, ResumenPremios, RutaClientes } from "./tipos";

export const claves = {
  miMeta: ["mi-meta"] as const,
  puntos: ["puntos"] as const,
  recompensas: ["recompensas"] as const,
  canjes: ["canjes"] as const,
  resumenPremios: ["premios-resumen"] as const,
  misiones: ["misiones"] as const,
  eventos: ["coyuntura"] as const,
  historial: ["historial"] as const,
  informes: ["informes"] as const,
  miDesempeno: ["mi-desempeno"] as const,
  rutaClientes: ["ruta-clientes"] as const,
  dudas: ["dudas"] as const,
  duda: (id: string) => ["dudas", id] as const,
  cursos: ["cursos"] as const,
  cartera: ["cartera"] as const,
  notas: (cliente: string) => ["cartera", "notas", cliente] as const,
};

export const useMiMeta = () => useQuery({ queryKey: claves.miMeta, queryFn: () => api<MiMeta>("/mi-meta") });
export const usePuntos = () => useQuery({ queryKey: claves.puntos, queryFn: () => api<Puntos>("/puntos") });
export const useRecompensas = () => useQuery({ queryKey: claves.recompensas, queryFn: () => api<Recompensa[]>("/recompensas") });
export const useResumenPremios = () => useQuery({ queryKey: claves.resumenPremios, queryFn: () => api<ResumenPremios>("/premios/resumen") });
export const useCanjes = () => useQuery({ queryKey: claves.canjes, queryFn: () => api<Canje[]>("/canjes") });
export const useMisiones = () => useQuery({ queryKey: claves.misiones, queryFn: () => api<Mision[]>("/misiones") });
export const useEventos = () => useQuery({ queryKey: claves.eventos, queryFn: () => api<EventoCoyuntura[]>("/coyuntura/eventos") });
export const useHistorial = () => useQuery({ queryKey: claves.historial, queryFn: () => api<Liquidacion[]>("/mi-meta/historial") });
export const useMiDesempeno = () => useQuery({ queryKey: claves.miDesempeno, queryFn: () => api<MiDesempeno>("/perfil/mio") });
export const useInformes = () => useQuery({ queryKey: claves.informes, queryFn: () => api<InformeResumen[]>("/informes") });
// mientras la IA arma la ruta en segundo plano se consulta cada 3 s hasta que termine
export const useRutaClientes = () =>
  useQuery({
    queryKey: claves.rutaClientes,
    queryFn: () => api<RutaClientes>("/ruta"),
    refetchInterval: (q) => (q.state.data?.ia.estado === "ARMANDO" ? 3000 : false),
  });
export const useBuzon = () => useQuery({ queryKey: claves.dudas, queryFn: () => api<Buzon>("/dudas") });
// mientras la IA responde en segundo plano se consulta cada 3 s hasta que termine
export const useDuda = (id: string | null) =>
  useQuery({
    queryKey: claves.duda(id ?? ""),
    queryFn: () => api<Duda>(`/dudas/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.ia_estado === "PENDIENTE" ? 3000 : false),
  });
export const useCursos = () => useQuery({ queryKey: claves.cursos, queryFn: () => api<Cursos>("/cursos") });
export const useCartera = () => useQuery({ queryKey: claves.cartera, queryFn: () => api<Cartera>("/cartera") });
export const useNotasCliente = (cliente: string | null) =>
  useQuery({ queryKey: claves.notas(cliente ?? ""), queryFn: () => api<NotaCliente[]>(`/cartera/clientes/${cliente}/notas`), enabled: !!cliente });
