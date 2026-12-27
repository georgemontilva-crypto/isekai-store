import { sql } from "drizzle-orm";
import { getDb } from "./db";

/**
 * Tablas de CredIsekai (pagos en 2 o 3 cuotas). Están en el esquema, pero ninguna
 * migración las crea: «Mi cuenta» respondía con un error 500 al consultarlas.
 */
export async function asegurarTablasCuotas() {
  const db = await getDb();
  if (!db) return;
  await db.execute(sql`CREATE TABLE IF NOT EXISTS installmentPlans (
    id int AUTO_INCREMENT PRIMARY KEY,
    userId int NOT NULL,
    productId int NOT NULL,
    productName varchar(256) NOT NULL,
    totalAmount decimal(10,2) NOT NULL,
    amountPaid decimal(10,2) NOT NULL DEFAULT 0,
    installments int NOT NULL DEFAULT 3,
    status enum('active','completed','cancelled') NOT NULL DEFAULT 'active',
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_cuotas_usuario (userId)
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS installmentPayments (
    id int AUTO_INCREMENT PRIMARY KEY,
    planId int NOT NULL,
    amount decimal(10,2) NOT NULL,
    paymentReference varchar(256) NULL,
    receiptUrl text NULL,
    receiptHolder varchar(256) NULL,
    paymentMethod varchar(64) NULL,
    status enum('pending','verifying','approved','rejected') NOT NULL DEFAULT 'pending',
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_cuotas_plan (planId)
  )`);
}
