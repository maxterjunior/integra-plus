import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { config } from "./config";
import { sql } from "./db";
import { ErrorApi, desdePostgres } from "./errores";
import { rutasAuth } from "./rutas/auth";
import { rutasCatalogo } from "./rutas/catalogo";
import { rutasMiMeta } from "./rutas/mimeta";
import { rutasCiclos } from "./rutas/ciclos";
import { rutasMisiones } from "./rutas/misiones";
import { rutasPuntos } from "./rutas/puntos";
import { rutasCoyuntura } from "./rutas/coyuntura";
import { rutasInformes } from "./rutas/informes";

// systemRouter: false → el router nativo de Bun entrega params congelados y Elysia no puede convertir :id a número
export const app = new Elysia({ systemRouter: false })
  .use(cors({ origin: config.corsOrigin, credentials: false }))
  .use(
    openapi({
      path: "/docs",
      documentation: {
        info: {
          title: "INTEGRA+ API",
          version: "0.1.0",
          description:
            "API de la demo INTEGRA+ (Cajathon, Caja Trujillo). Datos sintéticos calibrados con el boletín SBS. " +
            `Fecha de la demo: ${config.fechaDemo}. Inicia sesión en POST /auth/login y usa el token como Bearer.`,
        },
        components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } } },
        security: [{ bearer: [] }],
      },
    }),
  )
  .onError(({ error, code, set }) => {
    if (error instanceof ErrorApi) {
      set.status = error.status;
      return { error: error.codigo, mensaje: error.message, detalle: error.detalle };
    }
    if (code === "VALIDATION") {
      set.status = 400;
      return { error: "VALIDACION", mensaje: "Los datos enviados no son válidos.", detalle: error.all?.map((e: { path?: string; message?: string; summary?: string }) => (e.path ? `${e.path}: ${e.message}` : e.summary)) };
    }
    if (code === "NOT_FOUND") {
      set.status = 404;
      return { error: "RUTA_NO_ENCONTRADA", mensaje: "Esa ruta no existe. Revisa /docs." };
    }
    if (code === "PARSE") {
      set.status = 400;
      return { error: "JSON_INVALIDO", mensaje: "El cuerpo no es JSON válido." };
    }
    const pg = desdePostgres(error);
    if (pg) {
      set.status = pg.status;
      return { error: pg.codigo, mensaje: pg.message, detalle: pg.detalle };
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
  .use(rutasInformes);

export type App = typeof app;
