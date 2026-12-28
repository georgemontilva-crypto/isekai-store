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
 *
 * READ COMMITTED: después de esperar un bloqueo, cada lectura ve lo que dejó
 * quien lo tenía. Con el modo por defecto podría leer la foto de antes de esperar.
 */
export async function enTransaccion<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  for (let intento = 1; ; intento++) {
    try { return await db.transaction(fn, { isolationLevel: "read committed" }); }
    catch (e) {
      const n = errnoDe(e);
      if (n === undefined) throw e;   // un «no se puede» nuestro, con su explicación
      if (n !== INTERBLOQUEO || intento >= 5) {
        // El error de MySQL trae la consulta con los datos de la tienda: ni al navegador ni al registro
        console.error(`[Base] transacción deshecha: mysql=${n}`);
        throw Object.assign(new Error("No se pudo guardar y no quedó nada a medias. Intenta de nuevo."), { errno: n });
      }
      await new Promise(r => setTimeout(r, Math.random() * 40 * intento));
    }
  }
}
