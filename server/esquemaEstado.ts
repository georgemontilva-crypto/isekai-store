/**
 * ¿Las tablas de los pagos de stands y de los boletos están como este código las necesita? Lo pone
 * esquemaStands.ts después de comprobarlo en la base; hasta entonces, cerrado.
 */
export type EstadoEsquema = { estado: "preparando" | "listo" | "cerrado"; paso: string | null; codigo: string | null };
let actual: EstadoEsquema = { estado: "preparando", paso: null, codigo: null };
let alSospechar: (() => void) | null = null;

export const estadoEsquema = (): EstadoEsquema => actual;
export const esquemaListo = () => actual.estado === "listo";
export const ponerEsquema = (e: EstadoEsquema) => { actual = e; };
export const alCerrarse = (fn: () => void) => { alSospechar = fn; };

/** Falta una tabla o una columna que ya se había comprobado (se restauró una copia vieja, por ejemplo): se cierra y se revisa otra vez */
export function sospechar(codigo: string) {
  if (actual.estado !== "listo") return;
  actual = { estado: "cerrado", paso: "en-uso", codigo };
  alSospechar?.();
}

/** Rutas que leen o escriben las tablas nuevas. La lista pública de mesas no: es la de siempre */
const RUTAS = /^(stands\.(?!publico$)|avisosPagos\.|standTienda\.(comprarExtra|revisarExtra|extras)$|boletosOnline\.(verificar|revisar)$)/;
/**
 * De la boletería se cierran TODOS los cambios menos estos: uno nuevo nace cerrado hasta que
 * alguien decida lo contrario. Ver (escanear, listar, buscar) sigue abierto siempre.
 *   - validarIngreso y sincronizarIngresos: la puerta no se frena. Su freno a la doble
 *     entrada es la clave única de ticketCheckins, que no depende de estas tablas.
 *   - editarEvento y editarTienda: con ellas se cierra una venta o se suspende un punto.
 *   - Las demás solo mandan un correo o cambian al personal de la puerta.
 */
const BOLETERIA_ABIERTA = new Set(["validarIngreso", "sincronizarIngresos", "editarEvento", "editarTienda", "reenviarComprobante", "reenviarAcceso", "crearPortero", "editarPortero", "borrarPortero"].map(r => `tickets.${r}`));
/** Fuera de tickets.*, lo que también crea o borra boletos, o pone el cupo de una tienda */
const OTRAS_DE_BOLETOS = new Set(["levelPass.crearPrueba", "levelPass.borrarPrueba", "standTienda.sincronizar"]);
const cambiaBoletos = (ruta: string, tipo: string) => OTRAS_DE_BOLETOS.has(ruta) || (ruta.startsWith("tickets.") && tipo !== "query" && !BOLETERIA_ABIERTA.has(ruta));

export const necesitaEsquema = (ruta: string, tipo: string) => RUTAS.test(ruta) || cambiaBoletos(ruta, tipo);
export const avisoCerrado = (ruta: string) => (RUTAS.test(ruta) ? AVISO_CERRADO : AVISO_BOLETERIA);
export const AVISO_BOLETERIA = "La boletería está en mantenimiento por unos minutos. No se guardó ningún cambio: espera un momento antes de repetirlo.";
export const AVISO_CERRADO = "Los pagos de stands están en mantenimiento por unos minutos. No repitas tu pago: guarda el comprobante e intenta de nuevo en un momento.";

/**
 * Las rutas que mueven dinero de pedidos o de cosplayers. Con los cobros cerrados
 * (cobrosEsquema.ts) responden 503 después del rol y antes de mirar lo que se mandó.
 * Ver sigue abierto, y también comprar en la tienda: ese pedido nace «por revisar» y no cobra nada.
 */
const COBROS = new Set([
  "orders.submitReceipt", "orders.verifyPayment", "orders.createManual", "orders.aprobarAbono", "orders.rechazarAbono", "orders.registrarAbono", "orders.delete",
  "quotes.pay", "quotes.payBalance", "quotes.setStatus", "encargos.crear", "encargos.registrarPago",
  "comisiones.pagar", "comisiones.descartar",
  "cosplay.requestWithdrawal", "cosplay.processWithdrawal", "cosplay.deleteCosplayer",
]);
export const mueveDinero = (ruta: string) => COBROS.has(ruta);
