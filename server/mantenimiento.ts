/**
 * VERSIÓN DE MANTENIMIENTO: el dinero de pedidos y de cosplayers solo se consulta.
 *
 * Ninguna ruta, función ni tarea periódica de esta versión registra, aprueba, rechaza,
 * acredita, descarta, retira o borra. No hay interruptor: para volver a cobrar se publica
 * otra versión. La tienda sigue recibiendo pedidos, que nacen «por revisar» y no cobran nada.
 *
 * El módulo de cobros (cobros.ts) ya está, pero debajo de esto: aunque su base exista y
 * alguien la ponga en «abiertos», aquí no se guarda ningún cobro.
 */
import { AVISO_COBROS, CobrosCerrados } from "./errores";
export { AVISO_COBROS, CobrosCerrados };

const COBROS = new Set([
  "orders.submitReceipt", "orders.verifyPayment", "orders.updatePaymentStatus", "orders.createManual", "orders.aprobarAbono", "orders.rechazarAbono", "orders.registrarAbono", "orders.delete",
  "quotes.pay", "quotes.payBalance", "quotes.setStatus", "encargos.crear", "encargos.registrarPago",
  "comisiones.pagar", "comisiones.descartar",
  "cosplay.requestWithdrawal", "cosplay.processWithdrawal", "cosplay.deleteCosplayer",
]);
export const mueveDinero = (ruta: string) => COBROS.has(ruta);

/** Segunda barrera, en cada función que escribe: por si algo la llama sin pasar por su ruta */
export function soloConsulta(): void { throw new CobrosCerrados("mantenimiento"); }
