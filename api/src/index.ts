import { app } from "./app";
import { config } from "./config";

app.listen({ port: config.port, hostname: "0.0.0.0" });
console.log(`INTEGRA+ API en http://localhost:${config.port}  ·  docs: http://localhost:${config.port}/docs  ·  hoy = ${config.fechaDemo}`);
