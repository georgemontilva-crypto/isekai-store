import crypto from "crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { getDb } from "./db";

type Base = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** Lo que ejecuta SQL: la base, una transacción o una conexión propia */
export type Ejecutor = Pick<Base, "execute">;

export class Ocupado extends Error {}

/**
 * Un candado de MySQL: vale entre servidores, no solo dentro de este (para eso está
 * candado.ts). Usa una conexión propia que se cierra al terminar, así que si el
 * servidor se cae a la mitad, MySQL lo suelta solo.
 */
export async function conCandadoDb<T>(nombre: string, esperaS: number, fn: (ex: Ejecutor) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const cliente = (db as any).$client, con = await (typeof cliente.promise === "function" ? cliente.promise() : cliente).getConnection();
  try {
    const ex = drizzle({ client: con }) as unknown as Ejecutor;
    // El candado es de todo el servidor MySQL: el nombre lleva la base, resumido porque admite 64 letras
    const [[{ b }]] = await ex.execute(sql`SELECT DATABASE() AS b`) as unknown as [[{ b: string }]];
    // Una conexión que ya estaba abierta sigue con los permisos de cuando se abrió: volver a entrar a la base los pone al día
    await ex.execute(sql`USE ${sql.identifier(b)}`);
    const clave = `iw:${crypto.createHash("sha256").update(`${b}:${nombre}`).digest("hex").slice(0, 40)}`;
    const [[{ g }]] = await ex.execute(sql`SELECT GET_LOCK(${clave}, ${esperaS}) AS g`) as unknown as [[{ g: number | null }]];
    if (Number(g) !== 1) throw new Ocupado("Otro servidor lo está haciendo. Intenta de nuevo en un momento.");
    return await fn(ex);
  } finally { con.destroy(); }
}
