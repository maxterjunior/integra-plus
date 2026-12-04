import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { config } from "./config";
import { sql } from "./db";
import { ErrorApi } from "./errores";
import { rutasAuth } from "./rutas/auth";
import { rutasCatalogo } from "./rutas/catalogo";
import { rutasMiMeta } from "./rutas/mimeta";
import { rutasCiclos } from "./rutas/ciclos";
import { rutasMisiones } from "./rutas/misiones";
import { rutasPuntos } from "./rutas/puntos";
import { rutasCoyuntura } from "./rutas/coyuntura";
import { rutasInformes } from "./rutas/informes";
import { rutasGerencia } from "./rutas/gerencia";
import { rutasPerfil } from "./rutas/perfil";
import { rutasRetencion } from "./rutas/retencion";
import { rutasRuta } from "./rutas/ruta";
import { rutasCursos, rutasDudas } from "./rutas/dudas";
import { rutasCartera } from "./rutas/cartera";

// systemRouter: false → el router nativo de Bun entrega params congelados y Elysia no puede convertir :id a número.
// Toda la API vive bajo /api (igual en desarrollo y en producción, donde el mismo proceso sirve la web).
export const app = new Elysia({ systemRouter: false, prefix: "/api" })
  .use(cors({ origin: config.corsOrigin, credentials: false }))
  .use(
    openapi({
      path: "/docs",
      documentation: {
        info: {
          title: "INTEGRA 360 API",
          version: "0.1.0",
          description:
            "API de la demo INTEGRA 360 (Cajathon, Caja Trujillo). Datos sintéticos calibrados con el boletín SBS. " +
            `Fecha de la demo: ${config.fechaDemo}. Inicia sesión en POST /api/auth/login y usa el token como Bearer.`,
        },
        components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } } },
        security: [{ bearer: [] }],
      },
    }),
  )
  .onError(({ error, code, set }) => {
    if (error instanceof ErrorApi) {
      // los errores de negocio (4xx) son respuestas normales; los 5xx (IA, servicios externos) van al log
      if (error.status >= 500) console.error(`[API] ${error.status} ${error.codigo}: ${error.message}`, error.detalle ?? "");
      set.status = error.status;
      return { error: error.codigo, mensaje: error.message, detalle: error.detalle };
    }
    if (code === "VALIDATION") {
      set.status = 400;
      return { error: "VALIDACION", mensaje: "Los datos enviados no son válidos.", detalle: error.all?.map((e: { path?: string; message?: string; summary?: string }) => (e.path ? `${e.path}: ${e.message}` : e.summary)) };
    }
    if (code === "NOT_FOUND") {
      set.status = 404;
      return { error: "RUTA_NO_ENCONTRADA", mensaje: "Esa ruta no existe. Revisa /api/docs." };
    }
    if (code === "PARSE") {
      set.status = 400;
      return { error: "JSON_INVALIDO", mensaje: "El cuerpo no es JSON válido." };
    }
    console.error(error);
    set.status = 500;
    return { error: "INTERNO", mensaje: "Ocurrió un error inesperado. Revisa el log del servidor." };
  })
  .get("/salud", async () => {
    const [r] = await sql`select now()::text as db`;
    return { ok: true, db: r.db, fecha_demo: config.fechaDemo };
  }, { detail: { summary: "Estado del servicio y de la base", tags: ["Sistema"] } })
  .use(rutasAuth)
  .use(rutasCatalogo)
  .use(rutasMiMeta)
  .use(rutasCiclos)
  .use(rutasMisiones)
  .use(rutasPuntos)
  .use(rutasCoyuntura)
  .use(rutasInformes)
  .use(rutasGerencia)
  .use(rutasPerfil)
  .use(rutasRetencion)
  .use(rutasRuta)
  .use(rutasCartera)
  .use(rutasDudas)
  .use(rutasCursos);

export type App = typeof app;
