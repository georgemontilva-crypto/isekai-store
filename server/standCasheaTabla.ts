import { sql } from "drizzle-orm";
import type { Ejecutor } from "./conexion";
import type { Tx } from "./transaccion";

/**
 * Órdenes de Cashea. El estado de una orden mientras se confirma:
 *
 *   por_confirmar / error → confirmando → aceptada → confirmada
 *
 *   confirmando  se le está avisando a Cashea. Si el servidor se cae aquí, no se
 *                sabe si Cashea lo recibió: lo decide una persona mirando su portal
 *   aceptada     Cashea dijo que sí y falta anotar el pago del stand. Reintentar
 *                es seguro: ya no se vuelve a llamar a Cashea
 *   confirmada   el pago del stand quedó anotado (pagoId), en la misma transacción
 *   cancelando   se está cancelando en Cashea; se puede repetir
 */
export async function crearTablaCashea(ex: Ejecutor) {
  await ex.execute(sql`CREATE TABLE IF NOT EXISTS festStandCashea (
    id int AUTO_INCREMENT PRIMARY KEY,
    reservaId int NOT NULL,
    cedula varchar(20) NOT NULL,
    total decimal(10,2) NOT NULL,
    inicial decimal(10,2) NOT NULL,
    orderId varchar(40) NULL,
    estado varchar(20) NOT NULL DEFAULT 'creada',
    detalle varchar(300) NULL,
    creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_cashea_reserva (reservaId),
    INDEX idx_cashea_estado (estado)
  )`);
}

/**
 * Con la reserva ya bloqueada: ¿Cashea aceptó (o está aceptando) el resto y falta
 * anotarlo? Mientras tanto no entra ningún otro pago, o se cobraría dos veces.
 */
export async function ordenCerrandose(tx: Tx, reservaId: number): Promise<boolean> {
  const [f] = await tx.execute(sql`SELECT 1 FROM festStandCashea WHERE reservaId = ${reservaId} AND estado IN ('confirmando', 'aceptada', 'confirmada') LIMIT 1`) as unknown as [unknown[]];
  return f.length > 0;
}
export const AVISO_CERRANDOSE = "Hay una orden de Cashea de este stand sin terminar de cerrar. Termínala primero en «Órdenes de Cashea».";
