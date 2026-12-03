import { Elysia, t } from "elysia";
import { timingSafeEqual, createHash } from "node:crypto";
import { autenticacion, exigirSesion, type Usuario } from "../auth";
import { config } from "../config";
import { proc } from "../db";
import { ErrorApi } from "../errores";

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Login de la demo. La base no guarda contraseñas: todos los usuarios demo comparten
 * DEMO_PASSWORD (variable de entorno). En producción esto se reemplaza por el SSO de la Caja.
 */
export const rutasAuth = new Elysia({ prefix: "/auth", tags: ["Sesión"] })
  .use(autenticacion)
  .post(
    "/login",
    async ({ body, jwt }) => {
      const usuario = await proc<Usuario | Record<string, never>>("org.get_usuario_login", { email: body.email, hoy: config.fechaDemo });
      const claveOk = timingSafeEqual(digest(body.password), digest(config.demoPassword));
      if (!("id" in usuario) || !claveOk) throw new ErrorApi(401, "CREDENCIALES", "Correo o contraseña incorrectos.");
      if (usuario.roles.length === 0) throw new ErrorApi(403, "SIN_ROL", "Tu usuario no tiene un rol vigente en INTEGRA+.");
      const token = await jwt.sign({ sub: usuario.id });
      return { token, usuario };
    },
    {
      body: t.Object({ email: t.String({ format: "email" }), password: t.String({ minLength: 1 }) }),
      detail: { summary: "Inicia sesión con un usuario demo y devuelve un JWT (8 h)" },
    },
  )
  .get("/me", ({ usuario }) => exigirSesion(usuario), { detail: { summary: "Usuario de la sesión con sus roles y agencias" } });
