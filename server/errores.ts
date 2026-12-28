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
