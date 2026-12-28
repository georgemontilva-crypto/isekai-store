/**
 * ¿Las tablas de pagos de stands están como este código las necesita? Lo pone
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
export const necesitaEsquema = (ruta: string) => RUTAS.test(ruta);
export const AVISO_CERRADO = "Los pagos de stands están en mantenimiento por unos minutos. No repitas tu pago: guarda el comprobante e intenta de nuevo en un momento.";
