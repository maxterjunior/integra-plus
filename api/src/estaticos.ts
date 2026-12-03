import { Elysia } from "elysia";
import { join, resolve, sep } from "node:path";

/**
 * Sirve la web compilada (web/dist) en producción, fuera de /api. Las rutas que no son un archivo
 * devuelven index.html para que el router del SPA las resuelva. /assets lleva hash en el nombre,
 * así que se cachea un año; index.html nunca se cachea para que un deploy se vea al instante.
 */
export function estaticos(dir: string) {
  const raiz = resolve(dir);
  const indice = () => new Response(Bun.file(join(raiz, "index.html")), { headers: { "Cache-Control": "no-cache" } });

  return new Elysia({ name: "estaticos" }).get("/*", async ({ path, set }) => {
    if (path === "/api" || path.startsWith("/api/")) {
      set.status = 404;
      return { error: "RUTA_NO_ENCONTRADA", mensaje: "Esa ruta no existe. Revisa /api/docs." };
    }
    let archivo = "";
    try {
      archivo = resolve(raiz, "." + decodeURIComponent(path));
    } catch {
      // URL mal codificada: se trata como ruta del SPA
    }
    if (archivo.startsWith(raiz + sep)) {
      const f = Bun.file(archivo);
      if (await f.exists()) {
        const cache = path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
        return new Response(f, { headers: { "Cache-Control": cache } });
      }
    }
    return indice();
  });
}
