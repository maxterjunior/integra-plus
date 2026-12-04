/**
 * Instala (o actualiza) todas las funciones SQL de postgres/<esquema>/** en una sola transacción.
 * Es reejecutable: cada archivo usa CREATE OR REPLACE. No toca tablas ni datos (eso es tables.sql y etl/), salvo
 * los catálogos de referencia de postgres/col/datos_referencia.sql (cursos y base normativa), que son upserts por código.
 *
 *   bun run db:funciones
 *
 * check_function_bodies se apaga dentro de la transacción para que el orden de los archivos no importe
 * (una función SQL puede referirse a otra que se crea más adelante).
 */
import { SQL } from "bun";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const RAIZ = join(import.meta.dir, "..", "..", "postgres");
const EXCLUIR = new Set(["tables.sql"]);

function archivos(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return archivos(p);
      return n.endsWith(".sql") && !EXCLUIR.has(n) && dir !== RAIZ ? [p] : [];
    });
}

const url = Bun.env.DATABASE_URL ?? "postgres://integra:integra@[::1]:5434/integra";
const db = new SQL(url);
const lista = archivos(RAIZ);

await db.begin(async (tx) => {
  await tx.unsafe("SET LOCAL check_function_bodies = off");
  for (const f of lista) {
    try {
      await tx.unsafe(readFileSync(f, "utf8"));
    } catch (e) {
      throw new Error(`${relative(RAIZ, f)}: ${(e as Error).message}`);
    }
  }
});
const [{ n }] = await db`
  select count(*)::int as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname in ('org','core','kpi','mis','inc','meta','coy','inf','aud','ret','col')`;
console.log(`${lista.length} archivos aplicados · ${n} funciones en la base`);
await db.close();
