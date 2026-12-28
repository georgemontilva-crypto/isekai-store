/**
 * Reglas de cobro de los stands que comparten el servidor, la página de venta
 * y el panel.
 */

/** Días para pagar el resto después del primer pago */
export const DIAS_SALDO = 15;

const DIA = 24 * 60 * 60 * 1000;
const ZONA = "America/Caracas";
const diaCaracas = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** El último segundo del día en que se cumple el plazo, hora de Venezuela (UTC-4, sin horario de verano) */
export function finDelPlazo(dias: number, desde = new Date()): Date {
  return new Date(`${diaCaracas(new Date(desde.getTime() + dias * DIA))}T23:59:59-04:00`);
}

/** «12 de enero de 2027» */
export const fechaLimite = (d: Date | string) =>
  new Intl.DateTimeFormat("es-VE", { timeZone: ZONA, day: "numeric", month: "long", year: "numeric" }).format(new Date(d));

/** Días que quedan contando por calendario: 0 es hoy, negativo es vencido */
export function diasRestantes(vence: Date | string, ahora = new Date()): number {
  return Math.round((Date.parse(diaCaracas(new Date(vence))) - Date.parse(diaCaracas(ahora))) / DIA);
}

/** Número para wa.me. 0414… de Venezuela va con el 58; vacío si no parece un teléfono */
export function numeroWhatsapp(texto: string): string {
  const d = texto.replace(/\D/g, "").replace(/^00/, "");
  const n = /^0[24]\d{9}$/.test(d) ? `58${d.slice(1)}` : d;
  return /^[1-9]\d{9,14}$/.test(n) ? n : "";
}
