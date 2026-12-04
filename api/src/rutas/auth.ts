import { Elysia, t } from "elysia";
import { autenticacion, exigirSesion, type Usuario } from "../auth";
import { config } from "../config";
import { proc } from "../db";
import { ErrorApi } from "../errores";

// Hash de relleno: si el correo no existe se verifica igual, así el tiempo de respuesta no revela qué correos existen.
const HASH_RELLENO = await Bun.password.hash("relleno-sin-usuario", { algorithm: "bcrypt", cost: 10 });

/**
 * Login con correo y contraseña. La base guarda la contraseña como bcrypt (org.usuario.clave_hash)
 * y aquí se verifica con Bun.password. En producción esto se reemplaza por el SSO de la Caja.
 */
export const rutasAuth = new Elysia({ prefix: "/auth", tags: ["Sesión"] })
  .use(autenticacion)
  .post(
    "/login",
    async ({ body, jwt }) => {
      const r = await proc<{ clave_hash: string; usuario: Usuario } | Record<string, never>>("org.get_usuario_login", {
        email: body.email,
        hoy: config.fechaDemo,
      });
      const existe = "usuario" in r;
      const claveOk = await Bun.password.verify(body.password, existe ? r.clave_hash : HASH_RELLENO);
      if (!existe || !claveOk) throw new ErrorApi(401, "CREDENCIALES", "Correo o contraseña incorrectos.");
      const { usuario } = r;
      if (usuario.roles.length === 0) throw new ErrorApi(403, "SIN_ROL", "Tu usuario no tiene un rol vigente en INTEGRA 360.");
      const token = await jwt.sign({ sub: usuario.id });
      return { token, usuario };
    },
    {
      body: t.Object({ email: t.String({ format: "email" }), password: t.String({ minLength: 1 }) }),
      detail: { summary: "Inicia sesión con correo y contraseña y devuelve un JWT (8 h)" },
    },
  )
  .get("/me", ({ usuario }) => exigirSesion(usuario), { detail: { summary: "Usuario de la sesión con sus roles y agencias" } });
