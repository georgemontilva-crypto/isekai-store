import { getDb } from "./db";

type Base = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** Conexión con una transacción abierta */
export type Tx = Parameters<Parameters<Base["transaction"]>[0]>[0];

/** Número de error de MySQL, venga directo o envuelto por Drizzle. Nunca se registra el mensaje: trae la consulta con sus datos */
export const errnoDe = (e: any): number | undefined => e?.errno ?? e?.cause?.errno;
const INTERBLOQUEO = 1213;

/**
 * Varias escrituras que valen todas o ninguna. Si MySQL la elige para romper un
 * interbloqueo, deshace todo por su cuenta: se intenta de nuevo desde cero.
 */
export async function enTransaccion<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  for (let intento = 1; ; intento++) {
    try { return await db.transaction(fn); }
    catch (e) { if (errnoDe(e) !== INTERBLOQUEO || intento >= 3) throw e; }
  }
}
