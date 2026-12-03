import { ahora, periodoActual } from "../config";
import { sql, type Tx } from "../db";
import type { Rol, Usuario } from "../auth";
import type { ReglaMeta, NivelDef } from "../reglas/meta";
import { conflicto } from "../errores";

type Ejecutor = typeof sql | Tx;

/** Parámetros vigentes de una regla versionada (MI_META, NIVELES, MISION_PUNTOS, COYUNTURA_PESOS). */
export async function regla<T>(codigo: string, periodo = periodoActual(), db: Ejecutor = sql) {
  const [r] = await db`
    select regla_version_id, version, parametros from inc.regla_version
    where codigo = ${codigo} and vigente_desde_periodo <= ${periodo}
      and (vigente_hasta_periodo is null or vigente_hasta_periodo >= ${periodo})
    order by version desc limit 1`;
  if (!r) throw conflicto("SIN_REGLA", `No hay una versión vigente de la regla ${codigo}.`);
  return { id: r.regla_version_id as number, version: r.version as number, p: r.parametros as T };
}

export const reglaMeta = (periodo?: number, db?: Ejecutor) => regla<ReglaMeta>("MI_META", periodo, db);

export async function niveles(db: Ejecutor = sql): Promise<NivelDef[]> {
  return (await db`select nivel, orden, puntos_min, puntos_max from inc.nivel_def order by orden`) as NivelDef[];
}

/** Registra en la bitácora (append-only). */
export async function bitacora(
  db: Ejecutor,
  actor: Usuario | null,
  accion: string,
  entidad: string,
  entidadId: string,
  antes: unknown,
  despues: unknown,
  ip: string | null,
) {
  await db`
    insert into aud.bitacora (actor_id, accion, entidad, entidad_id, antes, despues, ip, ocurrido_en)
    values (${actor?.id ?? null}, ${accion}, ${entidad}, ${entidadId},
            ${antes === null ? null : antes}::jsonb, ${despues === null ? null : despues}::jsonb,
            ${ip}::inet, ${ahora()})`;
}

/** Registra una decisión en meta.aprobacion (append-only, exige motivo si no es APROBADO). */
export async function aprobacion(
  db: Ejecutor,
  a: {
    objetoTipo: "OFERTA" | "CICLO" | "COMPROMISO" | "LIQUIDACION" | "COYUNTURA" | "INFORME" | "REGLA" | "NIVEL";
    objetoId: string;
    etapa: "REVISION" | "APROBACION" | "CONFIRMACION" | "APELACION";
    actor: Usuario;
    rol: Rol;
    decision: "APROBADO" | "AJUSTADO" | "DEVUELTO" | "RECHAZADO";
    antes?: unknown;
    despues?: unknown;
    ajustePct?: number | null;
    motivo?: string | null;
  },
) {
  const [r] = await db`
    insert into meta.aprobacion (objeto_tipo, objeto_id, etapa, actor_id, rol_id, decision,
                                 valor_antes, valor_despues, ajuste_pct, motivo, decidido_en)
    values (${a.objetoTipo}, ${a.objetoId}, ${a.etapa}, ${a.actor.id}, ${a.rol}, ${a.decision},
            ${a.antes ?? null}::jsonb, ${a.despues ?? null}::jsonb, ${a.ajustePct ?? null},
            ${a.motivo ?? null}, ${ahora()})
    returning aprobacion_id`;
  return r.aprobacion_id as string;
}

/** Saldo de puntos: lo validado y ya disponible, lo pendiente de maduración y los puntos de 12 meses. */
export async function saldoPuntos(analistaId: string, fecha: string, db: Ejecutor = sql) {
  const desde = sumarPeriodo(Number(fecha.slice(0, 4) + fecha.slice(5, 7)), -11); // 12 periodos con el actual
  const [r] = await db`
    select
      coalesce(sum(puntos) filter (where estado = 'VALIDADO' and (disponible_desde is null or disponible_desde <= ${fecha}::date)), 0)::int as disponible,
      coalesce(sum(puntos) filter (where estado = 'PENDIENTE' or (estado = 'VALIDADO' and disponible_desde > ${fecha}::date)), 0)::int as pendiente,
      coalesce(sum(puntos) filter (where estado = 'VALIDADO' and puntos > 0 and origen <> 'CANJE' and periodo_id >= ${desde}), 0)::int as puntos_12m
    from inc.libro_puntos where analista_id = ${analistaId}`;
  return r as { disponible: number; pendiente: number; puntos_12m: number };
}

/** Suma n meses a un periodo AAAAMM (n puede ser negativo). */
export function sumarPeriodo(p: number, n: number): number {
  const m = Math.floor(p / 100) * 12 + (p % 100) - 1 + n;
  return Math.floor(m / 12) * 100 + (m % 12) + 1;
}

export function ipDe(server: { requestIP(r: Request): { address: string } | null } | null, request: Request) {
  return server?.requestIP(request)?.address ?? null;
}
