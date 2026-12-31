import { RANGOS_NUMERO } from "./unicodeNumeros";
/** Lo que la web y el panel tienen que entender igual de los pagos de un pedido */
export const ESTADOS_PAGO = ["pending", "verifying", "approved", "rejected", "partial"] as const;
export type EstadoPago = (typeof ESTADOS_PAGO)[number];
/**
 * ¿Dice algo el estado de pago? La columna admite vacío, y vacío no es «pendiente»: es que no se sabe.
 * Lo que no esté en la lista se retiene; nunca se toma por pagado, por pendiente ni por rechazado.
 */
export const estadoPagoConocido = (e: unknown): e is EstadoPago => (ESTADOS_PAGO as readonly unknown[]).includes(e);

/**
 * Las cifras: los caracteres de categoría Number de Unicode, de una lista fija (shared/unicodeNumeros.ts), no del
 * motor que corra esto. «Comunes» son 0-9 y las de ancho completo; las demás, «raras». La base usa los mismos rangos.
 */
type Rangos = ReadonlyArray<readonly [number, number]>;
const COMUNES: Rangos = [[0x30, 0x39], [0xff10, 0xff19]];
const quitar = (r: Rangos, q: Rangos): [number, number][] => r.flatMap(([a, b]) => q.reduce<[number, number][]>((tramos, [x, y]) => tramos.flatMap(([i, f]) => (y < i || x > f ? [[i, f]] : [...(x > i ? [[i, x - 1] as [number, number]] : []), ...(y < f ? [[y + 1, f] as [number, number]] : [])])), [[a, b]]));
export const RANGOS_RAROS: Rangos = quitar(RANGOS_NUMERO, COMUNES);
const claseJs = (r: Rangos) => `[${r.map(([a, b]) => (a === b ? `\\u{${a.toString(16)}}` : `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`)).join("")}]`;
const NUMERAL = new RegExp(claseJs(RANGOS_NUMERO), "gu"), DE_OTRA_ESCRITURA = new RegExp(claseJs(RANGOS_RAROS), "u");
/**
 * ¿Lleva cifras que no son 0-9 ni las de ancho completo, y las bastantes para ser una referencia? La base no las
 * convierte, así que no se podría saber si repite otra. Tiene que decir lo mismo que CIFRAS_RARAS en server/cobrosReglas.ts
 */
export const cifrasRaras = (ref: string | null | undefined) => DE_OTRA_ESCRITURA.test(ref ?? "") && (ref!.match(NUMERAL) ?? []).length >= 4;
export const AVISO_CIFRAS = "Esa referencia tiene cifras que no se pueden comparar. No se guardó nada: escríbela con cifras del 0 al 9.";

/** Lo que cabe en el pedido, en caracteres como los cuenta MySQL: un emoji es uno, aunque en JavaScript mida dos */
export const CABE = { paymentReference: 200, receiptHolder: 200, receiptUrl: 500 } as const;
const NOMBRE = { paymentReference: "La referencia", receiptHolder: "El titular", receiptUrl: "El enlace del comprobante" } as const;
/**
 * ¿Se puede guardar tal cual lo que envió el cliente para demostrar su pago? Si no cabe entero, o lleva
 * caracteres rotos que la base cambiaría por otros, se dice y no se guarda nada: no se recorta una prueba.
 */
export function problemaDeEvidencia(d: { [K in keyof typeof CABE]?: string | null }): string | null {
  for (const k of Object.keys(CABE) as (keyof typeof CABE)[]) {
    const v = d[k];
    if (!v) continue;
    const letras = Array.from(v), largo = letras.length;
    if (largo > CABE[k]) return `${NOMBRE[k]} no cabe: admite ${CABE[k]} caracteres y tiene ${largo}. No se guardó nada. Revísalo y envíalo otra vez`;
    if (letras.some(x => x.length === 1 && x >= "\uD800" && x <= "\uDFFF")) return `${NOMBRE[k]} tiene un carácter dañado. No se guardó nada. Escríbelo de nuevo y envíalo otra vez`;
  }
  return cifrasRaras(d.paymentReference) ? AVISO_CIFRAS : null;
}

/**
 * ¿El enlace de una cotización dice «no transfieras todavía» en vez de mostrar a dónde pagar?
 * Con los cobros cerrados, siempre que quede algo por pagar, también si hay otro pago en revisión.
 */
export const avisarPausa = (c: { pagosAbiertos: boolean; yaPagada: boolean; saldoPendiente?: number | null; pagado: number; total: number; enRevision?: unknown }) =>
  !c.pagosAbiertos && (!c.yaPagada || (c.saldoPendiente ?? 0) > 0.01 || (!c.enRevision && c.pagado < c.total));
