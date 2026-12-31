/** Número de error de MySQL, venga directo o envuelto por Drizzle */
export const errnoDe = (e: any): number | undefined => e?.errno ?? e?.cause?.errno;

/**
 * ¿El mensaje sale de la base? Trae la consulta con sus datos (tiendas, correos,
 * códigos) o la dirección del servidor: no puede llegar al navegador ni al registro.
 */
export const esDeBase = (e: any): boolean => (errnoDe(e) !== undefined && !e?.seguro) || esTextoDeBase(e?.message) || esTextoDeBase(e?.cause?.message);
export const esTextoDeBase = (t: unknown): boolean => typeof t === "string" && /^Failed query:|\bparams: |ER_[A-Z_]{4,}|ECONN|ETIMEDOUT|ENOTFOUND|Access denied for user|You have an error in your SQL/i.test(t);

export const ERROR_GENERICO = "No se pudo completar. Intenta de nuevo en un momento.";
/** Para mostrar a una persona */
export const mensajeSeguro = (e: any): string => (esDeBase(e) ? ERROR_GENERICO : String(e?.message ?? ERROR_GENERICO));
/** Para el registro */
export const resumenDe = (e: any): string => (esDeBase(e) ? `mysql=${errnoDe(e) ?? "?"}` : String(e?.message ?? e).slice(0, 200));

/** Por qué no se hizo un cobro, para que el panel sepa qué ofrecer: recargar, confirmar o renovar la clave */
export type MotivoCobro = "clave" | "revision" | "parecido" | "conciliar";
/** Otro cobro ya aprobado con la misma referencia o comprobante: lo que ve quien tiene que decidir */
export type ConflictoCobro = { /** Resumen exacto de lo que se muestra: hay que devolverlo para resolver */ huella: string; coincidencias: { pedido: string; monto: number; metodo: string | null; por: "referencia" | "comprobante" | "ambos" }[] };
/** Un «no se puede» con su explicación para la persona: no es un fallo, y no se guardó nada */
export class CobroNoValido extends Error { constructor(mensaje: string, readonly motivo?: MotivoCobro, readonly conflicto?: ConflictoCobro) { super(mensaje); } }
export const AVISO_COBROS = "Los cobros están en mantenimiento por unos minutos. No se guardó nada: conserva el comprobante y no repitas el pago.";
/** Los cobros están cerrados, a propósito o porque su base no está como este código la necesita */
export class CobrosCerrados extends Error { constructor(readonly paso: string) { super(AVISO_COBROS); } }
