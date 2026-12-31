import fs from "fs";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { revisarCobros } from "./cobrosEsquema";

/**
 * Solo para las pruebas. En la web, crear las tablas, abrir los cobros y fijar el corte lo
 * hace una persona a propósito, nunca el código: este archivo no lo importa nadie más.
 */
const base = async () => {
  const db = (await getDb())!;
  const [[{ b }]] = await db.execute(sql`SELECT DATABASE() AS b`) as unknown as [[{ b: string }]];
  if (!b.endsWith("_test")) throw new Error("Las tablas de prueba solo se crean en una base de pruebas");
  return db;
};
export const TABLAS_COBROS = ["comisionesPedido", "pagoClaves", "pagoCoincidencias", "comisionesControl"];
const TEXTO = "CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT";
/** Las cuatro columnas de pedidos tal como están en la base publicada: más estrechas, y el estado de pago admite vacío */
export const ORDERS_PUBLICADO = `ALTER TABLE orders MODIFY paymentStatus enum('pending','verifying','approved','rejected','partial') ${TEXTO} 'pending',
  MODIFY paymentReference varchar(200) ${TEXTO} NULL, MODIFY receiptHolder varchar(200) ${TEXTO} NULL, MODIFY receiptUrl varchar(500) ${TEXTO} NULL`;
/** Con el mismo archivo que se propone para la base real */
export async function crearTablasDePrueba() {
  const db = await base();
  await db.execute(sql.raw(ORDERS_PUBLICADO));
  for (const t of TABLAS_COBROS) await db.execute(sql.raw(`DROP TABLE IF EXISTS ${t}`));
  const archivo = fs.readFileSync("scripts/cobros/1-tablas.sql", "utf8").replace(/^--.*$/gm, "");
  for (const q of archivo.split(";").map(x => x.trim()).filter(Boolean)) await db.execute(sql.raw(q));
}
/** Cobros abiertos y comisiones activas, con el corte en lo que hay ahora */
export async function abrirCobrosDePrueba() {
  const db = await base();
  if ((await revisarCobros(db)).estado === "sin_preparar") await crearTablasDePrueba();
  await db.execute(sql`UPDATE comisionesControl SET cobros = 'abiertos', modo = 'activa', motivo = 'prueba',
    corteOrderId = (SELECT COALESCE(MAX(id), 0) FROM orders), corteLedgerId = (SELECT COALESCE(MAX(id), 0) FROM cosplayTicketLedger) WHERE id = 1`);
}
