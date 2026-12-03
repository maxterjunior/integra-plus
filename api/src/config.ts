function requerida(nombre: string): string {
  const v = Bun.env[nombre];
  if (!v) throw new Error(`Falta la variable de entorno ${nombre} (ver .env.example)`);
  return v;
}

const jwtSecret = requerida("JWT_SECRET");
if (jwtSecret.length < 32) throw new Error("JWT_SECRET debe tener al menos 32 caracteres");

const fechaDemo = Bun.env.FECHA_DEMO ?? "2026-12-19";
if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaDemo)) throw new Error("FECHA_DEMO debe tener formato AAAA-MM-DD");

export const config = {
  databaseUrl: Bun.env.DATABASE_URL ?? "postgres://integra:integra@[::1]:5434/integra",
  jwtSecret,
  fechaDemo,
  /** Carpeta con la web compilada (web/dist). Si está definida, el mismo proceso la sirve fuera de /api. */
  staticDir: Bun.env.STATIC_DIR || null,
  port: Number(Bun.env.PORT ?? 3000),
  corsOrigin: (Bun.env.CORS_ORIGIN ?? "http://localhost:5173").split(",").map((s) => s.trim()),
};

/**
 * Reloj de la demo. Los datos sintéticos están cortados al 19-dic-2026, así que "hoy"
 * es FECHA_DEMO con la hora actual (zona Lima, UTC-5). Todo lo que la API escribe con
 * fecha usa este reloj para que la historia sea coherente.
 */
export function ahora(): Date {
  const n = new Date();
  const hh = String((n.getUTCHours() + 24 - 5) % 24).padStart(2, "0");
  const mm = String(n.getUTCMinutes()).padStart(2, "0");
  const ss = String(n.getUTCSeconds()).padStart(2, "0");
  return new Date(`${config.fechaDemo}T${hh}:${mm}:${ss}-05:00`);
}

export function hoy(): string {
  return config.fechaDemo;
}

/** Periodo AAAAMM de una fecha AAAA-MM-DD. */
export function periodoDe(fecha: string): number {
  return Number(fecha.slice(0, 4) + fecha.slice(5, 7));
}

export const periodoActual = (): number => periodoDe(hoy());
