import { SQL } from "bun";
import { config } from "./config";

/**
 * Cliente PostgreSQL nativo de Bun.
 * Notas del driver: NUMERIC llega como string (por eso las consultas castean a ::float8),
 * los objetos JS se pasan tal cual a columnas jsonb (`${obj}::jsonb`) y los arreglos
 * sirven para `= any(${arr})`.
 */
export const sql = new SQL(config.databaseUrl);

export type Tx = typeof sql;
