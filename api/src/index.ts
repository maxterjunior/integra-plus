import { Elysia } from "elysia";
import { app } from "./app";
import { config } from "./config";
import { estaticos } from "./estaticos";

// En producción (STATIC_DIR definido) el mismo proceso sirve la web y la API bajo /api.
const servidor = config.staticDir ? new Elysia({ systemRouter: false }).use(app).use(estaticos(config.staticDir)) : app;

servidor.listen({ port: config.port, hostname: "0.0.0.0" });
console.log(
  `INTEGRA 360 en http://localhost:${config.port}${config.staticDir ? " (web + /api)" : "/api"}  ·  ` +
    `docs: http://localhost:${config.port}/api/docs  ·  hoy = ${config.fechaDemo}`,
);
