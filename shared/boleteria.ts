/**
 * La app de Boletería: ahí se compran los boletos y ahí se ven sus QR.
 * Si cambia de dirección, se cambia solo aquí.
 */
export const BOLETERIA = "https://boletos.isekaiworld.co";
export const COMPRAR_BOLETOS = `${BOLETERIA}/comprar`;
export const MIS_BOLETOS = `${BOLETERIA}/entrar`;

/**
 * Botones públicos de compra de boletos. En false se ocultan mientras se
 * definen los precios; en true vuelven todos. Solo cambia lo que se ve: no
 * cierra la venta ni toca los boletos y pedidos que ya existen.
 */
export const MOSTRAR_COMPRA_PUBLICA: boolean = false;
