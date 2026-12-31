import { createHash } from "crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { orderItems, orderPayments, orders, quotes } from "../drizzle/schema";
import { AVISO_CIFRAS, cifrasRaras, estadoPagoConocido, problemaDeEvidencia } from "@shared/cobros";
import { getReferralCash, getReferralTickets } from "@shared/referral";
import { avisarComisionCosplayer, getDb, insertAdminNotification, isCosplayerEmail } from "./db";
import { enPausa, estadoCobros, exigirCobros } from "./cobrosEsquema";
import { COMPROBANTE, LEIDA, MISMA_REFERENCIA } from "./cobrosReglas";
import { CobroNoValido, CobrosCerrados, errnoDe } from "./errores";
import { soloConsulta } from "./mantenimiento";
import { enTransaccion, type Tx } from "./transaccion";
export { CobroNoValido, CobrosCerrados } from "./errores";

/**
 * Cobros de pedidos y comisiones de referido: el único lugar que aprueba dinero
 * y el único que lo acredita a un cosplayer.
 *
 * Todo va en una transacción y con los candados siempre en el mismo orden:
 *
 *   pedido → clave → abono → control → cosplayer
 *
 * Quien tiene el pedido bloqueado decide con lo que hay guardado en ese momento.
 * Si algo falla, o el servidor se cae a la mitad, no queda nada a medias: ni el
 * cobro, ni el estado del pedido, ni el saldo, ni el libro.
 *
 *   - Lo cobrado de un pedido es la suma de sus cobros aprobados (orderPayments), y nada más.
 *     El estado sale de esa suma: nadie lo «marca» y no se completa con lo que falte.
 *   - Lo que el cliente dice que pagó no es dinero hasta que alguien lo aprueba, con el
 *     importe confirmado y sobre el mismo comprobante que tuvo delante.
 *   - Un pedido de antes cuyo dinero no está anotado cobro por cobro se queda como está:
 *     no admite más cobros hasta conciliarlo, y nada lo completa solo.
 *   - Un pedido sin un estado de pago de la lista (vacío, o uno que no se reconoce) también espera: nada
 *     lo toma por pendiente ni por pagado, ni lo cambia.
 *   - Cada operación lleva su clave: repetirla devuelve el mismo resultado sin escribir.
 *   - Aprobar un pago no revive un pedido cancelado ni devuelve a producción uno entregado.
 *   - Una comisión por pedido: la llave de comisionesPedido lo impide en la base.
 */
type Pedido = typeof orders.$inferSelect;
type Fila = Record<string, any>;
const filas = (r: unknown): Fila[] => ((r as [Fila[]])?.[0] ?? []) as Fila[];
/** Cuentas en centavos: con decimales, 0,1 + 0,2 no da 0,3 */
export const centavos = (v: unknown) => Math.round((parseFloat(String(v ?? "0")) || 0) * 100);
const texto = (c: number) => (c / 100).toFixed(2);
const huellaDe = (...x: unknown[]) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

/**
 * Una operación de dinero. Se comprueba la base antes de empezar y, al terminar, que nadie
 * haya cerrado los cobros mientras tanto: quien los cierra espera a las que ya iban
 * y ninguna más se guarda.
 */
async function enCobro<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  soloConsulta();
  await exigirCobros();
  return enTransaccion(async tx => {
    const r = await fn(tx);
    const [c] = filas(await tx.execute(sql`SELECT cobros FROM comisionesControl WHERE id = 1 FOR SHARE`));
    if (c?.cobros !== "abiertos") throw new CobrosCerrados("cerrados");
    return r;
  });
}

// ─── Leer un pedido ───────────────────────────────────────────────────────────
type Dinero = Pick<Pedido, "paymentStatus" | "amountPaid" | "total">;
/** Lo que el pedido dice que lleva cobrado, en centavos. Antes un pago único se aprobaba dejando amountPaid en 0 */
export function cobradoDe(o: Dinero): number {
  if (o.paymentStatus === "approved") return centavos(o.amountPaid) || centavos(o.total);
  return o.paymentStatus === "partial" ? centavos(o.amountPaid) : 0;
}
/** ¿El cliente reportó un pago que nadie ha revisado? */
export const hayReporte = (o: Dinero) => o.paymentStatus === "verifying" || (o.paymentStatus === "pending" && centavos(o.amountPaid) > 0);
/** Cuánto dijo que pagó, en centavos. null = mandó el comprobante sin decir cuánto: no se supone */
export const reportadoDe = (o: Dinero): number | null => (hayReporte(o) ? centavos(o.amountPaid) || null : 0);

/** Los cobros anotados de un pedido. Con el pedido bloqueado nadie más los cambia */
type Libro = { aprobado: number; raros: number; filas: number };
async function libroDe(tx: Tx, id: number): Promise<Libro> {
  const [x] = filas(await tx.execute(sql`SELECT COALESCE(SUM(IF(status = 'approved', amount, 0)), 0) AS a, COALESCE(SUM(status = 'approved' AND amount <= 0), 0) AS r, COUNT(*) AS n FROM orderPayments WHERE orderId = ${id}`));
  return { aprobado: centavos(x.a), raros: Number(x.r), filas: Number(x.n) };
}
/** ¿Lo que dice el pedido es exactamente lo que suman sus cobros? */
export function cuadra(o: Dinero, l: Pick<Libro, "aprobado" | "raros">): boolean {
  const total = centavos(o.total), dice = centavos(o.amountPaid);
  if (l.raros > 0 || total < 0 || !estadoPagoConocido(o.paymentStatus)) return false;
  if (o.paymentStatus === "approved") return l.aprobado === total && dice === total;
  if (o.paymentStatus === "partial") return l.aprobado === dice && dice > 0 && dice < total;
  return l.aprobado === 0;
}
function exigirCuadrado(o: Pedido, l: Libro) {
  if (!cuadra(o, l)) throw new CobroNoValido("Este pedido tiene dinero de antes que no está anotado cobro por cobro. Queda en espera de conciliación: hasta entonces no se le suma ni se le confirma ningún pago", "conciliar");
}

const SIN_ESTADO = "El estado de pago de este pedido está vacío o no se reconoce. Queda en espera de conciliación: hasta entonces no se le suma, confirma ni rechaza ningún pago";
const CONFIRMANDO = "Estamos confirmando los pagos de este pedido. No pagues otra vez: guarda tus comprobantes y escríbenos";
/** Sin un estado conocido no se sabe si ya se cobró: no se mueve nada, ni siquiera para «arreglarlo» */
function exigirEstado(o: Pedido, aviso = SIN_ESTADO) {
  if (!estadoPagoConocido(o.paymentStatus)) throw new CobroNoValido(aviso, "conciliar");
}
/** Por aquí pasa toda operación de dinero sobre un pedido que ya existe */
async function bloquearPedido(tx: Tx, id: number, aviso?: string): Promise<Pedido> {
  const [o] = await tx.select().from(orders).where(eq(orders.id, id)).limit(1).for("update");
  if (!o) throw new CobroNoValido("El pedido no existe");
  exigirEstado(o, aviso);
  return o;
}
function exigirCobrable(o: Pedido) {
  if (o.status === "cancelled") throw new CobroNoValido("Este pedido está cancelado: no se le puede sumar un pago. Si el dinero llegó, decidan primero si se reabre o se devuelve");
}
function exigirSinReporte(o: Pedido) {
  if (hayReporte(o)) throw new CobroNoValido("Este pedido tiene un pago del cliente sin revisar: apruébalo o recházalo primero, en Pedidos");
}

// ─── Claves: repetir no es hacerlo dos veces ──────────────────────────────────
type TipoClave = "abono" | "cliente" | "venta" | "encargo" | "revision";
const FORMATO_CLAVE = /^[A-Za-z0-9_-]{8,64}$/;
/** Sin clave no se puede saber si es otro cobro o el mismo repetido: se niega antes de tocar la base */
function exigirClave(clave: unknown): asserts clave is string {
  if (typeof clave !== "string" || !FORMATO_CLAVE.test(clave)) throw new CobroNoValido("Falta la clave de esta operación. Recarga la página e intenta de nuevo", "clave");
}
async function buscarClave(tx: Tx, clave: string, tipo: TipoClave, huella: string) {
  const [x] = filas(await tx.execute(sql`SELECT tipo, huella, orderId, paymentId FROM pagoClaves WHERE clave = ${clave}`));
  if (!x) return null;
  if (x.tipo !== tipo || x.huella !== huella) throw new CobroNoValido(tipo === "revision"
    ? "Ese pago ya se resolvió de otra forma. Recarga para ver cómo quedó"
    : "Esa operación ya se guardó, con otros datos. Revisa lo anotado antes de volver a enviarla", tipo === "revision" ? "revision" : "clave");
  return { orderId: Number(x.orderId), paymentId: x.paymentId == null ? null : Number(x.paymentId) };
}
/** Aparta la clave. Si ya se usó para esto mismo, devuelve lo que se hizo entonces */
async function apartarClave(tx: Tx, clave: string, tipo: TipoClave, huella: string, orderId = 0) {
  const antes = await buscarClave(tx, clave, tipo, huella);
  if (antes) return antes;
  try { await tx.execute(sql`INSERT INTO pagoClaves (clave, tipo, huella, orderId) VALUES (${clave}, ${tipo}, ${huella}, ${orderId})`); return null; }
  catch (e) {
    if (errnoDe(e) !== 1062) throw e;
    return buscarClave(tx, clave, tipo, huella);   // otra petición con la misma clave se guardó mientras esta esperaba
  }
}
/** Una venta anotada sin pagar también tiene su clave, pero no movió dinero */
const CON_DINERO = sql`NOT (tipo = 'venta' AND paymentId IS NULL)`;
const cerrarClave = (tx: Tx, clave: string, orderId: number, paymentId: number | null) =>
  tx.execute(sql`UPDATE pagoClaves SET orderId = ${orderId}, paymentId = ${paymentId} WHERE clave = ${clave}`);

// ─── Resultado de un cobro ────────────────────────────────────────────────────
export type Cobro = {
  orderId: number; pagado: number; total: number; saldo: number; completo: boolean;
  /** Ya se había hecho: esta vez no se escribió nada, y no se avisa otra vez */
  repetido: boolean; pendiente: false;
};
type Aviso = { orderId: number; orderNumber: string; total: number; cosplayerId: number; monto: number; tickets: number };
type Resultado = { r: Cobro; aviso: Aviso | null; pausa: boolean };

const comoEsta = (o: Pedido, repetido: boolean): Resultado => ({
  r: { orderId: o.id, pagado: cobradoDe(o) / 100, total: centavos(o.total) / 100, saldo: Math.max(0, centavos(o.total) - cobradoDe(o)) / 100, completo: o.paymentStatus === "approved", repetido, pendiente: false },
  aviso: null, pausa: false,
});

/** La cotización dice lo mismo que su pedido. «verifying» = reportó un pago y falta revisarlo */
const estadoCotizacion = (o: Dinero) => (o.paymentStatus === "approved" ? "paid" : o.paymentStatus === "partial" ? "partial" : hayReporte(o) ? "verifying" : "rejected");
const alDiaCotizacion = (tx: Tx, o: Pedido) => tx.update(quotes).set({ status: estadoCotizacion(o) }).where(and(eq(quotes.orderId, o.id), sql`${quotes.status} <> 'cancelled'`));

/**
 * Deja el pedido como dicen sus cobros, sumados de nuevo en la base después de anotar el último.
 * Solo con el pedido bloqueado y cuadrado.
 */
async function asentar(tx: Tx, o: Pedido, extra: Partial<Pedido> = {}): Promise<Resultado> {
  const total = centavos(o.total), l = await libroDe(tx, o.id);
  if (l.raros > 0 || l.aprobado > total) throw new CobroNoValido(`Ese pago supera lo que falta por cobrar de este pedido (total $${texto(total)})`);
  const cambios = { ...extra, amountPaid: texto(l.aprobado), paymentStatus: l.aprobado === total ? "approved" as const : "partial" as const };
  await tx.update(orders).set(cambios).where(eq(orders.id, o.id));
  const despues: Pedido = { ...o, ...cambios };
  await alDiaCotizacion(tx, despues);
  const c = cambios.paymentStatus === "approved" ? await acreditarComision(tx, despues) : { aviso: null, pausa: false };
  return { ...comoEsta(despues, false), ...c };
}

/** Los avisos salen después de guardar, y solo de quien guardó: si fallan, el dinero ya quedó bien */
async function avisar({ aviso, pausa }: Pick<Resultado, "aviso" | "pausa">) {
  if (aviso) await avisarComisionCosplayer(aviso.cosplayerId, aviso.monto / 100, aviso.tickets, { id: aviso.orderId, orderNumber: aviso.orderNumber, total: aviso.total / 100 });
  if (pausa) {
    console.error("[Comisiones] EN PAUSA: el libro tiene comisiones que no escribió esta versión. ¿Sigue encendida una anterior?");
    await insertAdminNotification({ type: "new_order", title: "Comisiones en pausa", body: "Aparecieron comisiones que no acreditó esta versión de la web. Los cobros siguen; ninguna comisión se acredita hasta revisarlo." }).catch(() => {});
  }
}

// ─── Cobros ───────────────────────────────────────────────────────────────────
const montoValido = (monto: unknown) => {
  const c = typeof monto === "number" && Number.isFinite(monto) ? Math.round(monto * 100) : 0;
  if (!(c > 0) || c > 99_999_999 || Math.abs((monto as number) * 100 - c) > 0.001) throw new CobroNoValido("El monto debe ser mayor que cero y con dos decimales como mucho");
  return c;
};

// ─── El mismo pago en dos sitios ──────────────────────────────────────────────
/**
 * Por qué se aprueba aunque se parezca a otro. Lista cerrada: queda anotada, y sin datos de nadie. Las dos
 * afirman que alguien vio ESTE pago por separado en el banco; la web no puede comprobarlo por su cuenta.
 * La tabla también admite «un_pago_varios_pedidos», pero aquí no se acepta: nada prueba cuánto llegó en
 * total ni limita cuánto se reparte. Ese pago queda retenido hasta conciliarlo aparte.
 */
export const RESOLUCIONES = ["dos_pagos_verificados", "archivo_equivocado"] as const;
export const PAGO_COMPARTIDO = "Un pago que cubre varios pedidos no se puede sumar desde aquí. No se guardó nada: queda retenido y necesita conciliarse aparte";
/** La decisión de una persona sobre lo que se le mostró. Sin `huella` de un conflicto real no vale */
export type Resolucion = { huella: string; motivo: (typeof RESOLUCIONES)[number]; actorId: number };
type Coincidencia = { cobro: number; pedido: number; numero: string; monto: number; metodo: string | null; sinEstado: boolean; ilegible: boolean; visto: unknown[]; por: "referencia" | "comprobante" | "ambos" };

const normales = (x: string) => x.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
/**
 * Las cifras de una referencia, todas y en orden: «PM 0012-3456» es «00123456». Los ceros de delante se
 * conservan porque quien copia solo el final los copia; al comparar enteras no cuentan. El método tampoco,
 * porque lo escribe quien paga. Con menos de cuatro cifras no identifica un pago («Efectivo», «lote 2»): no
 * se compara. Tiene que dar lo mismo que CIFRAS en cobrosReglas.ts.
 */
export const cifrasDe = (ref: string | null | undefined) => { const c = normales((ref ?? "").replace(/[^0-9０-９]+/g, "")); return c.length >= 6 || c.replace(/^0+/, "").length >= 4 ? c : ""; };
/** Qué archivo es: su huella si la lleva en el nombre (todos los que se suben desde ahora) o su dirección sin parámetros */
export const comprobanteDe = (url: string | null | undefined) => (url ?? "").match(/sha256\.[0-9a-f]{64}/)?.[0] ?? (url ?? "").split("#")[0].split("?")[0].split("://").pop()!.toLowerCase();

/**
 * ¿Ya hay un cobro aprobado, en este pedido o en cualquier otro, con la misma referencia o el mismo
 * archivo? Puede ser el mismo pago dos veces o dos de verdad: no se decide solo ni se rechaza. Se
 * detiene, se muestra con cuál coincide, y solo sigue si una persona lo resuelve sobre eso mismo.
 *
 * Primero toma el candado de control, y lo conserva hasta terminar: dos personas que aprueban el mismo
 * comprobante en pedidos distintos, en cualquier servidor, pasan de una en una, y la segunda ya ve a la
 * primera. Un pago sin referencia ni archivo (efectivo) no se compara, y nunca se compara solo el monto.
 * Los pagos de antes se aprobaban sin anotar el cobro: su referencia se busca en el pedido, sin cambiarlo.
 * También en los que no tienen un estado conocido: no se sabe si ese pago ya se contó.
 */
async function buscarParecidos(tx: Tx, o: Pedido, c: number, d: { referencia?: string | null; comprobante?: string | null; exceptoId?: number; resolucion?: Resolucion }, nuevo = false) {
  // Sin poder leerla no se sabe si repite otra: se retiene. Lo guardado no se toca
  if (cifrasRaras(d.referencia)) throw new CobroNoValido(`${AVISO_CIFRAS} Si la envió el cliente, comprueba el pago en el banco, recházalo aquí y anótalo con la referencia bien escrita`, "conciliar");
  const ref = cifrasDe(d.referencia), archivo = comprobanteDe(d.comprobante);
  let encontradas: Coincidencia[] = [];
  if (ref || archivo) {
    await controlDe(tx);
    const leido = (referencia: string, enlace: string) => sql.raw(`${LEIDA(referencia)}, ${COMPROBANTE(enlace)} AS u, SHA2(CONCAT_WS('|', COALESCE(${referencia}, ''), COALESCE(${enlace}, '')), 256) AS tal`);
    encontradas = filas(await tx.execute(sql`SELECT t.*, ${sql.raw(MISMA_REFERENCIA("t", "n"))} AS porReferencia, (n.u <> '' AND t.u = CONVERT(n.u USING utf8mb4)) AS porArchivo FROM (
        SELECT p.id AS cobro, p.orderId AS pedido, COALESCE(x.orderNumber, '') AS numero, p.amount AS monto, p.method AS metodo, 0 AS sinEstado, 'approved' AS estado, ${leido("p.reference", "p.receiptUrl")}
        FROM orderPayments p LEFT JOIN orders x ON x.id = p.orderId WHERE p.status = 'approved' AND p.id <> ${d.exceptoId ?? 0}
        UNION ALL
        SELECT 0, x.id, x.orderNumber, IF(x.paymentStatus = 'approved', x.total, COALESCE(x.amountPaid, 0)), x.paymentMethod, (x.paymentStatus IN ('approved','partial')) IS NOT TRUE, COALESCE(x.paymentStatus, 'vacío'), ${leido("x.paymentReference", "x.receiptUrl")}
        FROM orders x WHERE (x.paymentStatus IN ('pending','verifying','rejected')) IS NOT TRUE AND x.id <> ${o.id} AND NOT EXISTS (SELECT 1 FROM orderPayments y WHERE y.orderId = x.id AND y.status = 'approved')
      ) t JOIN (SELECT CONVERT(${ref} USING ascii) AS r, TRIM(LEADING '0' FROM CONVERT(${ref} USING ascii)) AS c, 0 AS x, ${archivo} AS u) n HAVING porReferencia OR porArchivo ORDER BY cobro, pedido LIMIT 51`)).map(x => ({ cobro: Number(x.cobro), pedido: Number(x.pedido), numero: String(x.numero), monto: centavos(x.monto), metodo: x.metodo ?? null, sinEstado: Number(x.sinEstado) === 1,
        ilegible: Number(x.x) === 1 && !Number(x.porArchivo), visto: [String(x.estado), String(x.tal)], por: Number(x.porReferencia) && Number(x.porArchivo) ? "ambos" : Number(x.porArchivo) ? "comprobante" : "referencia" }));
  }
  if (!encontradas.length) {
    if (d.resolucion) throw new CobroNoValido("Este pago ya no coincide con ningún otro: no hay nada que confirmar. Envíalo de nuevo", "revision");
    return null;
  }
  if (encontradas.length > 50) throw new CobroNoValido("Esa referencia o ese comprobante ya está en más de 50 cobros. Revísenlo antes de sumar otro", "conciliar");
  // Un pedido que se crea en esta misma operación cambia de número en cada intento: no entra en la huella.
  // Lo que se le mostró a quien decide: si aparece otra coincidencia, o cambia el pago o lo que hay guardado del otro (su evidencia o su estado), hay que volver a mirar
  const huella = huellaDe("conflicto", nuevo ? 0 : o.id, c, ref, archivo, d.exceptoId ?? 0, encontradas.map(x => [x.cobro, x.pedido, x.monto, x.por, x.visto]));
  const y = d.resolucion, conflicto = { huella, coincidencias: encontradas.map(x => ({ pedido: x.numero, monto: x.monto / 100, metodo: x.metodo, por: x.por })) };
  if (y && !RESOLUCIONES.includes(y.motivo)) throw new CobroNoValido((y.motivo as string) === "un_pago_varios_pedidos" ? PAGO_COMPARTIDO : "Falta por qué se confirma", "parecido", conflicto);
  if (y && y.huella === huella) {
    if (!Number.isInteger(y.actorId) || y.actorId <= 0) throw new CobroNoValido("Falta quién confirma", "parecido");
    return (paymentId: number) => tx.execute(sql`INSERT INTO pagoCoincidencias (paymentId, orderId, parecidoOrderId, parecidoPaymentId, parecidoMonto, coincide, conflicto, motivo, actorId)
      VALUES ${sql.join(encontradas.map(x => sql`(${paymentId}, ${o.id}, ${x.pedido}, ${x.cobro}, ${texto(x.monto)}, ${x.por}, ${huella}, ${y.motivo}, ${y.actorId})`), sql`, `)}`);
  }
  throw new CobroNoValido(`${y ? "Lo que confirmaste cambió. " : ""}Ya hay ${encontradas.every(x => x.ilegible) ? "un cobro con una referencia que no se puede leer entera; puede ser" : encontradas.some(x => x.sinEstado) ? "un pedido por conciliar con" : encontradas.length === 1 ? "un cobro aprobado con" : `${encontradas.length} cobros aprobados con`} esta misma referencia o comprobante. No se guardó nada: míralo antes de seguir`, "parecido", conflicto);
}
/** Una referencia escrita en la nota no se podría comparar con las demás */
function exigirReferenciaEnSuSitio(d: { nota?: string; referencia?: string }) {
  if (!d.referencia?.trim() && /\d{6,}/.test(normales(d.nota ?? "").replace(/(\d)[\s.-]+(?=\d)/g, "$1"))) throw new CobroNoValido("Ese número parece la referencia del pago: escríbelo en «Referencia», no en la nota");
}

export type DatosCobro = {
  /** Una por intento: la misma al reintentar, otra para un cobro nuevo */
  clave: string;
  metodo?: string; referencia?: string; comprobante?: string; nota?: string;
  /** Quien lo anota vio con qué cobro coincide y lo resolvió */
  resolucion?: Resolucion;
};
/** Anota un cobro que ya llegó, dentro de una transacción */
async function cobrarPedido(tx: Tx, orderId: number, c: number, d: DatosCobro, nuevo = false): Promise<Resultado> {
  const o = await bloquearPedido(tx, orderId);
  if (await apartarClave(tx, d.clave, "abono", huellaDe(orderId, c, d.metodo ?? "", d.referencia ?? "", d.comprobante ?? "", d.nota ?? ""), orderId)) return comoEsta(o, true);
  exigirCobrable(o); exigirSinReporte(o); exigirReferenciaEnSuSitio(d);
  const l = await libroDe(tx, orderId), falta = centavos(o.total) - l.aprobado;
  exigirCuadrado(o, l);
  if (falta <= 0) throw new CobroNoValido("Este pedido ya está pagado por completo");
  if (c > falta) throw new CobroNoValido(`Ese abono supera el saldo pendiente ($${texto(falta)})`);
  const anotar = await buscarParecidos(tx, o, c, d, nuevo);
  const [ins] = await tx.insert(orderPayments).values({
    orderId, amount: texto(c), method: d.metodo ?? null, reference: d.referencia?.trim() || null,   // la nota queda en el pedido: aquí solo va lo que se compara
    receiptUrl: d.comprobante ?? null, status: "approved", source: "admin",
  });
  await anotar?.(ins.insertId);
  await cerrarClave(tx, d.clave, orderId, ins.insertId);
  return asentar(tx, o, d.nota ? { notes: `${o.notes ? o.notes + " · " : ""}Abono $${texto(c)}: ${d.nota}` } : {});
}

/** Anota un cobro que ya llegó (efectivo, transferencia, WhatsApp). La clave es obligatoria */
export async function registrarAbono(orderId: number, monto: number, d: DatosCobro): Promise<Cobro> {
  soloConsulta();
  exigirClave(d?.clave);
  const c = montoValido(monto), x = await enCobro(tx => cobrarPedido(tx, orderId, c, d));
  await avisar(x);
  return x.r;
}

/**
 * Pago que reporta el cliente para el saldo de su pedido. Queda pendiente: no suma hasta que
 * alguien lo aprueba. La misma petición, o el mismo comprobante todavía sin revisar, no crea otro.
 */
export async function crearAbono(d: { orderId: number; amount: number; clave: string; method?: string; reference?: string; holder?: string; receiptUrl?: string }) {
  soloConsulta();
  exigirClave(d?.clave);
  if (cifrasRaras(d.reference)) throw new CobroNoValido(AVISO_CIFRAS);
  const c = montoValido(d.amount), ref = d.reference?.trim() || null, url = d.receiptUrl || null;
  return enCobro(async tx => {
    const o = await bloquearPedido(tx, d.orderId, CONFIRMANDO), total = centavos(o.total);
    const l = await libroDe(tx, o.id), cobrado = Math.max(cobradoDe(o), l.aprobado), saldo = total - cobrado - (reportadoDe(o) ?? total);
    const r = (repetido: boolean) => ({ pendiente: true as const, repetido, saldo: Math.max(0, saldo) / 100, total: total / 100 });
    const huella = huellaDe(o.id, c, d.method ?? "", ref, d.holder ?? "", url);
    if (await buscarClave(tx, d.clave, "cliente", huella)) return r(true);
    if ((ref || url) && filas(await tx.execute(sql`SELECT 1 FROM orderPayments WHERE orderId = ${o.id} AND status = 'pending' AND amount = ${texto(c)} AND reference <=> ${ref} AND receiptUrl <=> ${url} LIMIT 1`)).length) return r(true);
    exigirCobrable(o);
    // Lo que ya pagó no se puede confirmar con lo anotado: pedirle otro pago sería cobrarle dos veces
    if (!cuadra(o, l)) throw new CobroNoValido(CONFIRMANDO, "conciliar");
    if (cobrado >= total) throw new CobroNoValido("Este pedido ya está pagado por completo");
    if (saldo <= 0) throw new CobroNoValido("Ya enviaste un pago: lo estamos revisando");
    if (c > saldo) throw new CobroNoValido(`Ese monto supera el saldo pendiente ($${texto(saldo)})`);
    await apartarClave(tx, d.clave, "cliente", huella, o.id);
    const [ins] = await tx.insert(orderPayments).values({ orderId: o.id, amount: texto(c), method: d.method, reference: ref, holder: d.holder, receiptUrl: url, source: "cliente", status: "pending" });
    await cerrarClave(tx, d.clave, o.id, ins.insertId);
    return r(false);
  });
}

/** El abono y su pedido, bloqueados en orden: primero el pedido */
async function bloquearAbono(tx: Tx, abonoId: number) {
  const [antes] = await tx.select({ orderId: orderPayments.orderId }).from(orderPayments).where(eq(orderPayments.id, abonoId)).limit(1);
  if (!antes) throw new CobroNoValido("El abono no existe");
  const o = await bloquearPedido(tx, antes.orderId);
  const [abono] = await tx.select().from(orderPayments).where(eq(orderPayments.id, abonoId)).limit(1).for("update");
  if (!abono) throw new CobroNoValido("El abono no existe");
  return { o, abono };
}

/** Aprueba un pago pendiente. `monto` es el que tuvo delante quien lo revisó: si no es ese, no se aprueba */
export async function aprobarAbono(abonoId: number, d: { monto: number; resolucion?: Resolucion }): Promise<Cobro> {
  soloConsulta();
  const c = montoValido(d?.monto);
  const x = await enCobro(async tx => {
    const { o, abono } = await bloquearAbono(tx, abonoId);
    if (centavos(abono.amount) !== c) throw new CobroNoValido("Ese abono no es por ese monto. Recarga y revísalo de nuevo", "revision");
    if (abono.status === "approved") return comoEsta(o, true);
    if (abono.status !== "pending") throw new CobroNoValido("Ese abono fue rechazado. Si el dinero llegó, regístralo como un abono nuevo");
    exigirCobrable(o); exigirSinReporte(o);
    const l = await libroDe(tx, o.id), falta = centavos(o.total) - l.aprobado;
    exigirCuadrado(o, l);
    if (c > falta) throw new CobroNoValido(`Ese abono supera el saldo pendiente ($${texto(falta)})`);
    const anotar = await buscarParecidos(tx, o, c, { referencia: abono.reference, comprobante: abono.receiptUrl, exceptoId: abono.id, resolucion: d.resolucion });
    await anotar?.(abono.id);
    await tx.update(orderPayments).set({ status: "approved" }).where(eq(orderPayments.id, abonoId));
    return asentar(tx, o);
  });
  await avisar(x);
  return x.r;
}

export async function rechazarAbono(abonoId: number): Promise<{ repetido: boolean }> {
  soloConsulta();
  return enCobro(async tx => {
    const { abono } = await bloquearAbono(tx, abonoId);
    // Un abono aprobado ya se sumó al pedido: rechazarlo después dejaba el dinero contado
    if (abono.status === "approved") throw new CobroNoValido("Ese abono ya fue aprobado y está sumado al pedido");
    if (abono.status === "rejected") return { repetido: true };
    await tx.update(orderPayments).set({ status: "rejected" }).where(eq(orderPayments.id, abonoId));
    return { repetido: false };
  });
}

// ─── El pago que el cliente reporta con su pedido ─────────────────────────────
/** El cliente sube, o cambia, el comprobante de un pedido que no ha pagado */
export async function submitOrderReceipt(orderId: number, d: { receiptUrl: string; paymentReference: string; receiptHolder: string }): Promise<{ repetido: boolean }> {
  soloConsulta();
  const no = problemaDeEvidencia(d);
  if (no) throw new CobroNoValido(no);
  return enCobro(async tx => {
    const o = await bloquearPedido(tx, orderId, CONFIRMANDO);
    exigirCobrable(o);
    const l = await libroDe(tx, orderId);
    if (o.paymentStatus === "approved") throw new CobroNoValido("Este pedido ya está pagado");
    if (o.paymentStatus === "partial" || l.aprobado > 0) throw new CobroNoValido("Este pedido ya tiene un abono: envía el pago del saldo");
    if (o.paymentStatus === "verifying" && o.receiptUrl === d.receiptUrl && o.paymentReference === d.paymentReference && o.receiptHolder === d.receiptHolder) return { repetido: true };
    const despues: Pedido = { ...o, receiptUrl: d.receiptUrl, paymentReference: d.paymentReference, receiptHolder: d.receiptHolder, paymentStatus: "verifying",
      // El monto que dijo la vez anterior no vale para un pago nuevo después de un rechazo
      amountPaid: o.paymentStatus === "rejected" ? "0.00" : o.amountPaid };
    await tx.update(orders).set({ receiptUrl: despues.receiptUrl, paymentReference: despues.paymentReference, receiptHolder: despues.receiptHolder, paymentStatus: "verifying", amountPaid: despues.amountPaid }).where(eq(orders.id, orderId));
    await alDiaCotizacion(tx, despues);
    return { repetido: false };
  });
}

/**
 * Lo que tiene delante quien revisa un pago, resumido: si cambia el monto, la referencia, el
 * comprobante, el titular, el método o el estado, la revisión es otra. Cuenta también las
 * decisiones anteriores: después de rechazar, el mismo comprobante enviado otra vez es otro reporte.
 */
const revisionDe = (o: Pedido, aprobado: number, decisiones: number) =>
  huellaDe(o.id, o.status, o.paymentStatus, centavos(o.total), centavos(o.amountPaid), o.paymentMethod, o.paymentReference, o.receiptHolder, o.receiptUrl, aprobado, decisiones);

/**
 * Aprueba o rechaza el pago que el cliente reportó con su pedido.
 *
 * `revision` es la que recibió el panel con lo que mostró: si algo cambió desde entonces (el
 * cliente subió otro comprobante, otro panel ya decidió) no se guarda nada. `monto` es lo que
 * esa persona confirmó que llegó: nunca se supone. Repetir la misma decisión no escribe ni avisa.
 */
export async function verifyOrderPayment(orderId: number, approved: boolean, d: { revision: string; monto?: number; resolucion?: Resolucion }): Promise<Cobro> {
  soloConsulta();
  if (typeof d?.revision !== "string" || !/^[0-9a-f]{64}$/.test(d.revision)) throw new CobroNoValido("Recarga la página: falta saber qué comprobante revisaste", "revision");
  if (approved && !(typeof d.monto === "number" && Number.isFinite(d.monto) && d.monto >= 0)) throw new CobroNoValido("Escribe cuánto llegó de verdad antes de aprobar");
  const clave = `rev-${d.revision}`, c = approved ? (d.monto === 0 ? 0 : montoValido(d.monto)) : null;
  const x = await enCobro(async (tx): Promise<Resultado> => {
    const o = await bloquearPedido(tx, orderId), huella = huellaDe(orderId, approved, c);
    if (await buscarClave(tx, clave, "revision", huella)) return comoEsta(o, true);
    const l = await libroDe(tx, orderId);
    const [n] = filas(await tx.execute(sql`SELECT COUNT(*) AS n FROM pagoClaves WHERE orderId = ${orderId} AND tipo = 'revision'`));
    if (revisionDe(o, l.aprobado, Number(n.n)) !== d.revision) throw new CobroNoValido("Este pago cambió desde que lo abriste. No se guardó nada: míralo otra vez antes de decidir", "revision");
    if (!hayReporte(o)) throw new CobroNoValido("Este pedido no tiene un pago reportado por revisar. Si te pagó, regístralo como abono");
    exigirCuadrado(o, l);   // con cobros ya aprobados, lo reportado no se puede interpretar: a conciliación
    const total = centavos(o.total), dijo = reportadoDe(o);
    const fila = { orderId, method: o.paymentMethod?.slice(0, 50) ?? null, reference: o.paymentReference, holder: o.receiptHolder, receiptUrl: o.receiptUrl, source: "cliente" };
    await apartarClave(tx, clave, "revision", huella, orderId);

    if (c === null) {
      // Queda constancia de lo que se rechazó, con el monto que dijo el cliente (0 = no lo dijo)
      const [ins] = await tx.insert(orderPayments).values({ ...fila, amount: texto(dijo ?? 0), status: "rejected" });
      await cerrarClave(tx, clave, orderId, ins.insertId);
      const despues: Pedido = { ...o, paymentStatus: "rejected", amountPaid: "0.00" };
      await tx.update(orders).set({ paymentStatus: "rejected", amountPaid: "0.00" }).where(eq(orders.id, orderId));
      await alDiaCotizacion(tx, despues);
      return comoEsta(despues, false);
    }
    exigirCobrable(o);
    if (c > total) throw new CobroNoValido(`Ese monto supera el total del pedido ($${texto(total)})`);
    if (c === 0 && total > 0) throw new CobroNoValido("Escribe cuánto llegó de verdad antes de aprobar");
    const anotar = c > 0 ? await buscarParecidos(tx, o, c, { referencia: o.paymentReference, comprobante: o.receiptUrl, resolucion: d.resolucion }) : null;
    if (c > 0) {
      const [ins] = await tx.insert(orderPayments).values({ ...fila, amount: texto(c), status: "approved" });
      await anotar?.(ins.insertId);
      await cerrarClave(tx, clave, orderId, ins.insertId);
    }
    const nota = dijo !== null && dijo !== c ? `El cliente reportó $${texto(dijo)} y se confirmó $${texto(c)}` : "";
    return asentar(tx, o, { ...(o.status === "pending" ? { status: "preparing" as const } : {}), ...(nota ? { notes: o.notes ? `${o.notes} · ${nota}` : nota } : {}) });
  });
  await avisar(x);
  return x.r;
}

/**
 * El dinero de cada pedido tal como está en la base, para que el panel muestre lo cobrado, lo
 * reportado y la revisión que hay que devolver al aprobar o rechazar.
 */
export type DineroPedido = {
  /** Cobros aprobados y anotados, en dólares */
  cobrado: number;
  /** Lo que el cliente reportó sin revisar. null = no dijo cuánto; undefined = no hay reporte */
  reportado?: number | null;
  /** null = ahora no se pueden mover cobros */
  revision: string | null;
  /** El dinero del pedido no está anotado cobro por cobro: no admite más cobros hasta conciliarlo */
  conciliar: boolean;
  /** Sin pagos, comprobantes ni movimientos: se puede eliminar */
  borrable: boolean;
};
export async function dineroDe(pedidos: Pedido[]): Promise<Map<number, DineroPedido>> {
  const salida = new Map<number, DineroPedido>(), db = await getDb(), ids = pedidos.map(o => o.id);
  if (!db || !ids.length) return salida;
  const abiertos = (await estadoCobros()).estado === "abiertos", lista = sql.join(ids.map(i => sql`${i}`), sql`, `);
  const libro = new Map(filas(await db.execute(sql`SELECT orderId, COALESCE(SUM(IF(status = 'approved', amount, 0)), 0) AS a, COALESCE(SUM(status = 'approved' AND amount <= 0), 0) AS r, COUNT(*) AS n FROM orderPayments WHERE orderId IN (${lista}) GROUP BY orderId`)).map(x => [Number(x.orderId), x]));
  const claves = new Map(abiertos ? filas(await db.execute(sql`SELECT orderId, SUM(tipo = 'revision') AS v, SUM(${CON_DINERO}) AS n FROM pagoClaves WHERE orderId IN (${lista}) GROUP BY orderId`)).map(x => [Number(x.orderId), x]) : []);
  for (const o of pedidos) {
    const x = libro.get(o.id), l = { aprobado: centavos(x?.a), raros: Number(x?.r ?? 0), filas: Number(x?.n ?? 0) }, k = claves.get(o.id), dijo = reportadoDe(o);
    salida.set(o.id, {
      cobrado: l.aprobado / 100, reportado: hayReporte(o) ? (dijo === null ? null : dijo / 100) : undefined,
      revision: abiertos ? revisionDe(o, l.aprobado, Number(k?.v ?? 0)) : null,
      conciliar: !cuadra(o, l), borrable: porQueNoSeBorra(o, l.filas, Number(k?.n ?? 0)) === null,
    });
  }
  return salida;
}

/**
 * Lo que se le puede decir al cliente de sus pagos. Solo se afirma lo que está anotado cobro por cobro;
 * si no cuadra, no se dice «pagado» ni se le pide más dinero.
 */
export async function cuentaDelCliente(o: Pedido) {
  const d = (await dineroDe([o])).get(o.id), total = centavos(o.total);
  if (!d || d.conciliar) return { pagado: 0, saldoPendiente: 0, enRevision: null, conciliar: { registrado: cobradoDe(o) / 100 } };
  const db = (await getDb())!, [p] = filas(await db.execute(sql`SELECT COALESCE(SUM(amount), 0) AS s, COUNT(*) AS n FROM orderPayments WHERE orderId = ${o.id} AND status = 'pending'`));
  const cobrado = centavos(d.cobrado), dijo = d.reportado === undefined ? 0 : d.reportado === null ? null : centavos(d.reportado), enviado = centavos(p.s);
  return {
    pagado: cobrado / 100, conciliar: null,
    // Lo que ya mandó y falta revisar tampoco se le vuelve a pedir. null = no dijo cuánto
    enRevision: d.reportado !== undefined || Number(p.n) > 0 ? { monto: dijo === null ? null : (dijo + enviado) / 100 } : null,
    saldoPendiente: dijo === null ? 0 : Math.max(0, total - cobrado - dijo - enviado) / 100,
  };
}

// ─── Pedidos que nacen con su cobro ───────────────────────────────────────────
/** Número de un pedido hecho a mano. Con dos cifras al azar: dos a la vez no chocan */
const numeroAMano = () => `IW-${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
type Articulo = { productName: string; quantity: number; price: string };

/**
 * Venta anotada a mano, con sus artículos y su cobro: todo o nada. La misma clave
 * devuelve el pedido que ya se creó, sin otro cobro y sin otro correo. `cobrado` va en centavos.
 */
export async function crearPedidoCobrado(d: { clave: string; pedido: Omit<typeof orders.$inferInsert, "orderNumber">; cobrado: number; metodo?: string | null; referencia?: string; resolucion?: Resolucion; articulos: Articulo[] }) {
  soloConsulta();
  exigirClave(d?.clave);
  const total = centavos(d.pedido.total);
  if (!Number.isInteger(d.cobrado) || d.cobrado < 0 || d.cobrado > total || total <= 0) throw new CobroNoValido("El monto cobrado no corresponde con el total de la venta");
  const huella = huellaDe(d.pedido.customerEmail, d.pedido.customerName, d.pedido.customerPhone ?? "", d.pedido.referralCosplayerId ?? null, d.pedido.notes ?? "", total, d.cobrado, d.metodo ?? "", d.referencia ?? "", d.articulos);
  if (d.cobrado > 0) exigirReferenciaEnSuSitio({ referencia: d.referencia, nota: d.pedido.notes ?? undefined });
  const x = await enCobro(async tx => {
    const antes = await apartarClave(tx, d.clave, "venta", huella);
    if (antes) {
      const [o] = await tx.select().from(orders).where(eq(orders.id, antes.orderId)).limit(1);
      if (!o) throw new CobroNoValido("Esa venta ya se había guardado y después se eliminó. Recarga la página", "clave");
      exigirEstado(o);
      return { ...comoEsta(o, true), orderNumber: o.orderNumber };
    }
    const [ins] = await tx.insert(orders).values({ ...d.pedido, orderNumber: numeroAMano(), paymentStatus: "pending", amountPaid: "0.00" });
    const o = await bloquearPedido(tx, ins.insertId);
    await tx.insert(orderItems).values(d.articulos.map(a => ({ ...a, orderId: o.id })));
    if (d.cobrado === 0) { await cerrarClave(tx, d.clave, o.id, null); return { ...comoEsta(o, false), orderNumber: o.orderNumber }; }
    const anotar = await buscarParecidos(tx, o, d.cobrado, d, true);
    const [p] = await tx.insert(orderPayments).values({ orderId: o.id, amount: texto(d.cobrado), method: d.metodo ?? null, reference: d.referencia?.trim() || null, status: "approved", source: "admin" });
    await anotar?.(p.insertId);
    await cerrarClave(tx, d.clave, o.id, p.insertId);
    return { ...(await asentar(tx, o)), orderNumber: o.orderNumber };
  });
  await avisar(x);
  return { id: x.r.orderId, orderNumber: x.orderNumber, repetido: x.r.repetido };
}

type Cotizacion = typeof quotes.$inferSelect;
class OtraVez extends Error {}
/** Repite la operación si la cotización recibió su pedido justo mientras se esperaba */
async function conPedidoNuevo<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) { try { return await fn(); } catch (e) { if (!(e instanceof OtraVez) || i >= 3) throw e; } }
}

/** El primer pago de un encargo crea su pedido; los demás son abonos de ese pedido */
async function cobrarCotizacion(tx: Tx, q: Cotizacion, c: number, d: DatosCobro): Promise<Resultado> {
  if (q.orderId) return cobrarPedido(tx, q.orderId, c, d);
  // El pedido va antes que la cotización en el orden de candados: aquí todavía no hay pedido que esperar
  const [ahora] = await tx.select().from(quotes).where(eq(quotes.id, q.id)).limit(1).for("update");
  if (!ahora) throw new CobroNoValido("El encargo no existe");
  if (ahora.orderId) throw new OtraVez();
  if (ahora.status === "cancelled") throw new CobroNoValido("El encargo está cancelado");
  const total = centavos(ahora.total);
  if (total <= 0) throw new CobroNoValido("Ponle precio al encargo antes de registrar un pago");
  if (c > total) throw new CobroNoValido(`Ese pago supera el total del encargo ($${texto(total)})`);
  const [ins] = await tx.insert(orders).values({
    orderNumber: numeroAMano(), customerName: ahora.customerName || "Cliente", customerEmail: ahora.customerEmail ?? "", customerPhone: (ahora.customerPhone ?? "").slice(0, 32),
    shippingAddress: { street: "", city: "", state: "", country: "", zip: "" }, subtotal: ahora.subtotal, total: ahora.total,
    status: "pending", paymentStatus: "pending", amountPaid: "0.00", notes: `Encargo ${ahora.quoteNumber}: ${ahora.title}`,
  });
  const lineas = (typeof ahora.items === "string" ? JSON.parse(ahora.items) : ahora.items ?? []) as { concepto: string; cantidad: number; precio: string }[];
  if (lineas.length) await tx.insert(orderItems).values(lineas.map(l => ({ orderId: ins.insertId, productName: String(l.concepto).slice(0, 250), quantity: Number(l.cantidad) || 1, price: String(l.precio) })));
  await tx.update(quotes).set({ orderId: ins.insertId }).where(eq(quotes.id, q.id));
  return cobrarPedido(tx, ins.insertId, c, d, true);
}

/** Pago de un encargo que llegó por fuera del enlace. La clave es obligatoria */
export async function registrarPagoCotizacion(quoteId: number, monto: number, d: DatosCobro): Promise<Cobro> {
  soloConsulta();
  exigirClave(d?.clave);
  const c = montoValido(monto);
  const x = await conPedidoNuevo(() => enCobro(async tx => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
    if (!q) throw new CobroNoValido("El encargo no existe");
    if (q.status === "cancelled") throw new CobroNoValido("El encargo está cancelado");
    return cobrarCotizacion(tx, q, c, d);
  }));
  await avisar(x);
  return x.r;
}

/** Encargo nuevo con la inicial ya pagada: la cotización, su pedido y su cobro, todo o nada */
export async function crearCotizacionCobrada(d: { clave: string; monto: number; metodo?: string; referencia?: string; comprobante?: string; resolucion?: Resolucion; datos: unknown; crear: (tx: Tx) => Promise<Cotizacion> }) {
  soloConsulta();
  exigirClave(d?.clave);
  const c = montoValido(d.monto), huella = huellaDe(d.datos, c, d.metodo ?? "", d.referencia ?? "", d.comprobante ?? "");
  const x = await enCobro(async tx => {
    const antes = await apartarClave(tx, d.clave, "encargo", huella);
    if (antes) {
      const [q] = await tx.select().from(quotes).where(eq(quotes.orderId, antes.orderId)).limit(1);
      if (!q) throw new CobroNoValido("Ese encargo ya se había creado y después se eliminó. Recarga la página", "clave");
      return { ...comoEsta(await bloquearPedido(tx, antes.orderId), true), cotizacion: q };
    }
    const q = await d.crear(tx);
    // El cobro lleva su propia clave, derivada de la del encargo
    const r = await cobrarCotizacion(tx, q, c, { clave: `enc-${huellaDe(d.clave).slice(0, 48)}`, metodo: d.metodo, referencia: d.referencia, comprobante: d.comprobante, resolucion: d.resolucion });
    await cerrarClave(tx, d.clave, r.r.orderId, null);
    return { ...r, cotizacion: q };
  });
  await avisar(x);
  return { cotizacion: x.cotizacion, pago: x.r };
}

/**
 * El cliente paga su cotización desde el enlace: se crea el pedido con lo que dice que pagó,
 * por revisar. Una cotización tiene un solo pedido, así que repetirlo no crea otro.
 */
export async function pedidoDeCotizacion(vista: Cotizacion, crear: (tx: Tx) => Promise<Pedido>): Promise<Pedido> {
  soloConsulta();
  return enCobro(async tx => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, vista.id)).limit(1).for("update");
    if (!q) throw new CobroNoValido("Cotización no encontrada");
    if (q.orderId) throw new CobroNoValido("Ya enviaste un pago de esta cotización. Recarga la página para ver cómo va");
    const leida = (x: Cotizacion) => JSON.stringify([x.status, centavos(x.total), centavos(x.subtotal), x.title, x.items, x.couponCode, x.depositPercent, x.depositAmount]);
    if (leida(q) !== leida(vista)) throw new CobroNoValido("La cotización cambió mientras la pagabas. Recarga la página antes de enviar", "revision");
    const o = await crear(tx);
    exigirEstado(o);
    await tx.update(quotes).set({ orderId: o.id, status: estadoCotizacion(o) }).where(eq(quotes.id, q.id));
    return o;
  });
}

/** La cotización y su pedido, bloqueados en orden y leídos de nuevo: si mientras tanto apareció un pedido, se empieza otra vez */
async function bloquearCotizacion(tx: Tx, id: number) {
  const [antes] = await tx.select({ orderId: quotes.orderId }).from(quotes).where(eq(quotes.id, id)).limit(1);
  if (!antes) throw new CobroNoValido("La cotización no existe");
  const o = antes.orderId ? await bloquearPedido(tx, antes.orderId) : null;
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, id)).limit(1).for("update");
  if (!q) throw new CobroNoValido("La cotización no existe");
  if (q.orderId !== antes.orderId) throw new OtraVez();
  return { q, o };
}

/** Con un pedido detrás, el estado de la cotización sale de su dinero; sin él, «pagada» no se puede poner a mano */
export async function cambiarEstadoCotizacion(id: number, status: "draft" | "sent" | "partial" | "paid" | "cancelled") {
  soloConsulta();
  return conPedidoNuevo(() => enCobro(async tx => {
    const { o } = await bloquearCotizacion(tx, id);
    if (o && status === "cancelled" && (hayReporte(o) || cobradoDe(o) > 0)) throw new CobroNoValido("Esta cotización ya tiene un pago del cliente: revísalo en Pedidos antes de cancelarla", "revision");
    if (!o && (status === "paid" || status === "partial")) throw new CobroNoValido("Registra el pago del encargo: al hacerlo, su estado cambia solo");
    if (o && status !== "cancelled" && estadoCotizacion(o) !== status) throw new CobroNoValido("Esta cotización ya tiene un pedido: su estado sale de los cobros anotados");
    await tx.update(quotes).set({ status }).where(eq(quotes.id, id));
    return { status };
  }));
}

/** Corrige una cotización que nadie ha empezado a pagar. Con un pedido, cambiar el precio dejaría dos cuentas distintas */
export async function corregirCotizacion(id: number, cambios: Partial<Cotizacion>, exigir: (q: Cotizacion) => string | null = () => null) {
  return enTransaccion(async tx => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, id)).limit(1).for("update");
    if (!q) throw new CobroNoValido("La cotización no existe");
    if (q.orderId) throw new CobroNoValido("Esta cotización ya tiene un pago o un pedido: no se puede corregir");
    const no = exigir(q);
    if (no) throw new CobroNoValido(no);
    if (Object.keys(cambios).length) await tx.update(quotes).set(cambios).where(eq(quotes.id, id));
    return (await tx.select().from(quotes).where(eq(quotes.id, id)).limit(1))[0];
  });
}

/** El estado del pago sale del dinero anotado. Se conserva la ruta para explicarlo a una pestaña vieja: no cambia nada */
export async function comprobarEstadoDePago(orderId: number, pedido: "pending" | "partial" | "approved") {
  const db = await getDb(), [o] = db ? await db.select().from(orders).where(eq(orders.id, orderId)).limit(1) : [];
  if (!o) throw new CobroNoValido("El pedido no existe");
  if (o.paymentStatus === pedido) return;
  throw new CobroNoValido(pedido === "pending" ? "El pago no se puede quitar cambiando el estado"
    : hayReporte(o) ? "Aprueba o rechaza el pago que envió el cliente"
    : "Registra el cobro como abono: al completarse el total, el pedido queda pagado solo");
}

// ─── Eliminar un pedido ───────────────────────────────────────────────────────
/** Solo se elimina un pedido sin rastro de dinero: ni pagado, ni reportado, ni con comprobante, ni con movimientos */
function porQueNoSeBorra(o: Pedido, cobros: number, claves: number): string | null {
  if (o.paymentStatus === "approved" || o.paymentStatus === "partial") return "tiene dinero cobrado";
  if (!estadoPagoConocido(o.paymentStatus)) return "no se sabe si tiene dinero cobrado";
  if (hayReporte(o) || centavos(o.amountPaid) !== 0 || o.receiptUrl) return "tiene un pago reportado o un comprobante";
  return cobros > 0 || claves > 0 ? "tiene movimientos de dinero anotados" : null;
}
/**
 * Elimina para siempre un pedido que no tiene nada que ver con dinero (duplicados, pruebas).
 * Los demás se archivan. No deshace cobros, saldos ni comisiones: para eso no sirve.
 */
export async function borrarPedido(id: number) {
  soloConsulta();
  const x = await enCobro(async tx => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, id)).limit(1).for("update");
    if (!o) return null;
    const [n] = filas(await tx.execute(sql`SELECT (SELECT COUNT(*) FROM orderPayments WHERE orderId = ${id}) AS p, (SELECT COUNT(*) FROM pagoClaves WHERE orderId = ${id} AND ${CON_DINERO}) AS k,
      (SELECT COUNT(*) FROM comisionesPedido WHERE orderId = ${id}) + (SELECT COUNT(*) FROM cosplayTicketLedger WHERE description LIKE ${`% Orden ${o.orderNumber}`}) AS c`));
    const motivo = porQueNoSeBorra(o, Number(n.p), Number(n.k)) ?? (Number(n.c) > 0 ? "tiene una comisión anotada" : null);
    if (motivo) throw new CobroNoValido(`Este pedido no se puede eliminar porque ${motivo}. Archívalo: sale de la bandeja y conserva su historial`);
    const lineas = await tx.select().from(orderItems).where(eq(orderItems.orderId, id));
    await tx.delete(orderItems).where(eq(orderItems.orderId, id));
    await tx.delete(orders).where(eq(orders.id, id));
    return { o, lineas };
  });
  if (!x) return { ok: false };
  // Las unidades apartadas vuelven al inventario, como siempre, si el pedido no estaba cancelado
  const devolver = x.o.status === "cancelled" ? [] : x.lineas.filter(l => l.productId).map(l => ({ productId: l.productId!, variantId: l.variantId ?? null, quantity: l.quantity }));
  if (devolver.length) {
    try { await (await import("./orderValidation")).devolverStock(devolver); }
    catch { console.error("[Pedido] No se pudo devolver el stock al eliminar"); }
  }
  return { ok: true };
}

// ─── Comisión de referido ─────────────────────────────────────────────────────
export const MOTIVOS = {
  sin_corte: "Retenida: las comisiones automáticas todavía no se han activado",
  previa_al_corte: "Retenida: el pedido es anterior al corte y espera conciliación",
  sin_respaldo: "Retenida: los cobros anotados no cubren exactamente el total del pedido",
  ya_en_libro: "Retenida: el libro ya tiene una comisión de este pedido, de una versión anterior",
  en_pausa: "En espera: las comisiones están en pausa",
  cancelado: "El pedido está cancelado",
  del_guild: "Quien compró es del Guild: entre cosplayers no se pagan comisiones",
  sin_cosplayer: "El cosplayer de ese código ya no existe en el Guild",
} as const;
type Motivo = keyof typeof MOTIVOS;
/** Los únicos que se pueden quitar de la lista: no hay nada que averiguar ni que conciliar */
const DEFINITIVOS: Motivo[] = ["cancelado", "del_guild", "sin_cosplayer"];
const enLibro = (orderNumber: string) => `Comisión por venta — Orden ${orderNumber}`;
const enLibroTickets = (orderNumber: string) => `Tickets por venta — Orden ${orderNumber}`;

/** Por qué no se acredita ahora la comisión de un pedido pagado. null = se acredita */
function motivoDe(o: Pedido, x: { corte: number | null; activa: boolean; libro: Pick<Libro, "aprobado" | "raros">; enLibro: boolean; delGuild: boolean; existe: boolean }): Motivo | null {
  // Primero lo que toca conciliar: un pedido viejo o dudoso no se despacha por otro motivo
  if (x.corte === null) return "sin_corte";
  if (o.id <= x.corte) return "previa_al_corte";
  if (!cuadra(o, x.libro)) return "sin_respaldo";
  if (x.enLibro) return "ya_en_libro";
  if (o.status === "cancelled") return "cancelado";
  if (x.delGuild) return "del_guild";
  if (!x.existe) return "sin_cosplayer";
  return x.activa ? null : "en_pausa";
}

async function controlDe(tx: Tx) {
  const [c] = filas(await tx.execute(sql`SELECT modo, corteOrderId, corteLedgerId FROM comisionesControl WHERE id = 1 FOR UPDATE`));
  if (!c) throw new Error("Falta la fila de control de comisiones");
  return { activa: c.modo === "activa", corte: c.corteOrderId == null ? null : Number(c.corteOrderId), libro: Number(c.corteLedgerId ?? 0) };
}
/** El motivo, mirado en la base con el pedido bloqueado */
async function motivoAhora(tx: Tx, o: Pedido, control: { corte: number | null; activa: boolean }) {
  const ya = filas(await tx.execute(sql`SELECT 1 FROM cosplayTicketLedger WHERE type = 'earned' AND description IN (${enLibro(o.orderNumber)}, ${enLibroTickets(o.orderNumber)}) LIMIT 1`)).length > 0;
  const existe = filas(await tx.execute(sql`SELECT id FROM cosplayers WHERE id = ${o.referralCosplayerId} FOR UPDATE`)).length > 0;
  return motivoDe(o, { ...control, libro: await libroDe(tx, o.id), enLibro: ya, existe, delGuild: Boolean(o.customerEmail && await isCosplayerEmail(o.customerEmail, tx)) });
}

/**
 * ¿Escribió alguien más en el libro después del corte? Desde ese momento cada
 * comisión del libro tiene su fila en comisionesPedido, porque se guardan juntas.
 * Si hay una sin fila, o dos del mismo pedido, sigue encendida una versión
 * anterior: se para antes de duplicar. Es la última defensa, no la primera: no ve un
 * saldo sumado sin su apunte. Por eso el corte se fija con todas las demás apagadas.
 */
async function hayOtroEscritor(tx: Tx, libro: number) {
  return filas(await tx.execute(sql`SELECT l.ledgerType, COUNT(*) AS escritas, COUNT(DISTINCT c.orderId) AS nuestras
    FROM cosplayTicketLedger l LEFT JOIN comisionesPedido c ON c.estado = 'acreditada'
      AND c.orderNumber = CONVERT(SUBSTRING_INDEX(l.description, ' Orden ', -1) USING ascii) COLLATE ascii_bin
    WHERE l.id > ${libro} AND l.type = 'earned' AND (l.description LIKE 'Comisión por venta%' OR l.description LIKE 'Tickets por venta%')
    GROUP BY l.ledgerType`)).some(n => Number(n.escritas) > Number(n.nuestras));
}

const guardarComision = (tx: Tx, o: Pedido, estado: "acreditada" | "retenida" | "descartada", motivo: Motivo | null) => {
  const total = centavos(o.total);
  return tx.execute(sql`INSERT INTO comisionesPedido (orderId, orderNumber, cosplayerId, base, monto, tickets, estado, motivo)
    VALUES (${o.id}, ${o.orderNumber}, ${o.referralCosplayerId}, ${texto(total)}, ${texto(Math.round(getReferralCash(total / 100) * 100))}, ${getReferralTickets(total / 100)}, ${estado}, ${motivo})`);
};
const yaResuelta = async (tx: Tx, orderId: number) => filas(await tx.execute(sql`SELECT 1 FROM comisionesPedido WHERE orderId = ${orderId}`)).length > 0;

/**
 * El único punto que da dinero a un cosplayer por una venta. Solo con el pedido
 * bloqueado y ya cobrado. Si no corresponde, lo deja dicho y no paga; lo dudoso
 * queda «retenida» en la base, y ningún proceso automático vuelve a tocarla.
 */
async function acreditarComision(tx: Tx, o: Pedido): Promise<{ aviso: Aviso | null; pausa: boolean }> {
  const nada = { aviso: null, pausa: false }, total = centavos(o.total);
  if (!o.referralCosplayerId || o.paymentStatus !== "approved" || total <= 0 || await yaResuelta(tx, o.id)) return nada;
  const control = await controlDe(tx), motivo = await motivoAhora(tx, o, control);
  if (motivo) {
    // En pausa, la revisión periódica la retoma al reanudar; un motivo definitivo lo resuelve una persona
    if (motivo !== "en_pausa" && !DEFINITIVOS.includes(motivo)) await guardarComision(tx, o, "retenida", motivo);
    return nada;
  }
  if (await hayOtroEscritor(tx, control.libro)) {
    await tx.execute(sql`UPDATE comisionesControl SET modo = 'retener', motivo = 'escritor_anterior' WHERE id = 1`);
    return { aviso: null, pausa: true };
  }
  const monto = Math.round(getReferralCash(total / 100) * 100), tickets = getReferralTickets(total / 100);
  await guardarComision(tx, o, "acreditada", null);
  await tx.execute(sql`UPDATE cosplayers SET cashBalance = COALESCE(cashBalance, 0) + ${texto(monto)}, ticketBalance = COALESCE(ticketBalance, 0) + ${tickets} WHERE id = ${o.referralCosplayerId}`);
  await tx.execute(sql`INSERT INTO cosplayTicketLedger (cosplayerId, amount, cashAmount, type, ledgerType, description) VALUES
    (${o.referralCosplayerId}, 0, ${texto(monto)}, 'earned', 'cash', ${enLibro(o.orderNumber)})`);
  if (tickets > 0) await tx.execute(sql`INSERT INTO cosplayTicketLedger (cosplayerId, amount, cashAmount, type, ledgerType, description) VALUES
    (${o.referralCosplayerId}, ${tickets}, '0.00', 'earned', 'tickets', ${enLibroTickets(o.orderNumber)})`);
  return { aviso: { orderId: o.id, orderNumber: o.orderNumber, total, cosplayerId: o.referralCosplayerId, monto, tickets }, pausa: false };
}

type Pendiente = { orderId: number; orderNumber: string; cliente: string; total: number; cosplayerId: number; cosplayer: string | null; comision: number; tickets: number; codigo: Motivo | null; motivo: string | null; retenida: boolean };

/** Pedidos pagados con código de cosplayer y sin comisión acreditada, con el porqué de cada uno */
async function pendientesDeComision(): Promise<Pendiente[]> {
  const db = await getDb();
  if (!db) return [];
  const [control] = filas(await db.execute(sql`SELECT modo, corteOrderId FROM comisionesControl WHERE id = 1`));
  const x = { activa: control?.modo === "activa", corte: control?.corteOrderId == null ? null : Number(control.corteOrderId) };
  const lista = await db.select().from(orders).where(and(eq(orders.paymentStatus, "approved"), sql`${orders.referralCosplayerId} IS NOT NULL`, sql`${orders.total} > 0`)).orderBy(desc(orders.id));
  if (!lista.length) return [];
  const resueltas = new Map(filas(await db.execute(sql`SELECT orderId, estado, motivo FROM comisionesPedido`)).map(c => [Number(c.orderId), c]));
  const abiertas = lista.filter(o => !["acreditada", "descartada"].includes(resueltas.get(o.id)?.estado));
  if (!abiertas.length) return [];
  const libro = new Set(filas(await db.execute(sql`SELECT description AS d FROM cosplayTicketLedger WHERE type = 'earned' AND description LIKE '% Orden %'`)).map(l => String(l.d).split(" Orden ").pop()));
  const quienes = new Map(filas(await db.execute(sql`SELECT id, artisticName FROM cosplayers`)).map(c => [Number(c.id), String(c.artisticName)]));
  const cobros = new Map(filas(await db.execute(sql`SELECT orderId, COALESCE(SUM(amount), 0) AS a, SUM(amount <= 0) AS r FROM orderPayments WHERE status = 'approved' AND orderId IN (${sql.join(abiertas.map(o => sql`${o.id}`), sql`, `)}) GROUP BY orderId`)).map(p => [Number(p.orderId), p]));
  const salida: Pendiente[] = [];
  for (const o of abiertas) {
    const fila = resueltas.get(o.id), ya = libro.has(o.orderNumber);
    // Las que pagó la versión anterior, antes del corte, ya están en el libro: no son pendientes
    if (!fila && ya && (x.corte === null || o.id <= x.corte)) continue;
    const p = cobros.get(o.id), codigo: Motivo | null = fila ? (fila.motivo as Motivo) : motivoDe(o, {
      ...x, enLibro: ya, libro: { aprobado: centavos(p?.a), raros: Number(p?.r ?? 0) }, existe: quienes.has(o.referralCosplayerId!), delGuild: Boolean(o.customerEmail && await isCosplayerEmail(o.customerEmail)),
    });
    const total = centavos(o.total) / 100;
    salida.push({ orderId: o.id, orderNumber: o.orderNumber, cliente: o.customerName, total, cosplayerId: o.referralCosplayerId!, cosplayer: quienes.get(o.referralCosplayerId!) ?? null, comision: getReferralCash(total), tickets: getReferralTickets(total),
      codigo, motivo: codigo ? MOTIVOS[codigo] ?? "Retenida: espera conciliación" : null, retenida: codigo !== null && !DEFINITIVOS.includes(codigo) });
  }
  return salida;
}

/**
 * Lista las comisiones sin acreditar y, si se pide, acredita las que corresponden.
 * Cada una pasa por el mismo punto que un cobro, con su pedido bloqueado: lo que
 * cambió desde que se hizo la lista (una cancelación, otro panel) se respeta.
 */
export async function revisarComisiones(soloMirar = true) {
  if (!soloMirar) soloConsulta();
  const { estado } = await estadoCobros(), vacio = { pendientes: [] as Pendiente[], pagadas: 0, total: 0, noPagadas: [] as { orderNumber: string; motivo: string }[] };
  if (!soloMirar && estado !== "abiertos") throw new CobrosCerrados(estado);
  if (estado === "sin_preparar") return { ...vacio, cerrado: true };
  const pendientes = await pendientesDeComision();
  const pagables = pendientes.filter(p => !p.motivo);
  const total = pagables.reduce((a, p) => a + Math.round(p.comision * 100), 0) / 100;
  if (soloMirar) return { ...vacio, pendientes, total, cerrado: estado !== "abiertos" };

  let pagadas = 0;
  const noPagadas = pendientes.filter(p => p.motivo).map(p => ({ orderNumber: p.orderNumber, motivo: p.motivo! }));
  for (const p of pagables) {
    try {
      const x = await enCobro(async tx => acreditarComision(tx, await bloquearPedido(tx, p.orderId)));
      await avisar(x);
      if (x.aviso) pagadas++;
      else noPagadas.push({ orderNumber: p.orderNumber, motivo: x.pausa ? MOTIVOS.en_pausa : "Cambió mientras se revisaba: vuelve a mirar la lista" });
      if (x.pausa) break;
    } catch (e: any) {
      if (e instanceof CobrosCerrados) break;
      console.error(`[Comisiones] No se pudo acreditar un pedido: mysql=${errnoDe(e) ?? "?"}`);
      noPagadas.push({ orderNumber: p.orderNumber, motivo: "No se pudo acreditar: se intentará de nuevo" });
    }
  }
  return { pendientes, pagadas, total, noPagadas, cerrado: false };
}

/**
 * Quita de la lista un pedido cuya comisión no corresponde (cancelado, comprador del Guild,
 * cosplayer que ya no existe). `codigo` es el motivo que mostró el panel: con el pedido
 * bloqueado se vuelve a mirar, y si ya no es ese no se hace nada. Lo anterior al corte y lo
 * dudoso no se quita: espera conciliación. No borra nada: deja escrito que se descartó.
 */
export async function descartarComision(orderNumber: string, codigo: string) {
  soloConsulta();
  return enCobro(async tx => {
    const [antes] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
    if (!antes) throw new CobroNoValido("Ese pedido no tiene una comisión pendiente");
    const o = await bloquearPedido(tx, antes.id), control = await controlDe(tx);
    const [fila] = filas(await tx.execute(sql`SELECT estado, motivo FROM comisionesPedido WHERE orderId = ${o.id}`));
    if (fila?.estado === "descartada" && fila.motivo === codigo) return { ok: true, motivo: MOTIVOS[fila.motivo as Motivo], repetido: true };
    if (fila?.estado === "acreditada" || fila?.estado === "descartada" || !o.referralCosplayerId || o.paymentStatus !== "approved" || centavos(o.total) <= 0) throw new CobroNoValido("Esa comisión cambió mientras tanto: vuelve a mirar la lista", "revision");
    const motivo = fila ? (fila.motivo as Motivo) : await motivoAhora(tx, o, control);
    if (fila || (motivo && motivo !== "en_pausa" && !DEFINITIVOS.includes(motivo))) throw new CobroNoValido("Esa comisión está retenida: se resuelve en la conciliación, no desde aquí", "conciliar");
    if (!motivo || motivo === "en_pausa") throw new CobroNoValido("Esa comisión sí corresponde: no se puede quitar");
    if (motivo !== codigo) throw new CobroNoValido("El motivo cambió mientras tanto: vuelve a mirar la lista", "revision");
    await guardarComision(tx, o, "descartada", motivo);
    return { ok: true, motivo: MOTIVOS[motivo], repetido: false };
  });
}

/**
 * Revisión periódica. Un cobro y su comisión se guardan juntos, así que en marcha
 * normal no encuentra nada: está para retomar lo que esperó durante una pausa.
 */
export function iniciarRevisionComisiones() {
  if (enPausa()) return;   // en pausa no se acredita nada: ni se programa
  const revisar = async () => {
    try {
      if ((await estadoCobros()).estado !== "abiertos") return;
      const r = await revisarComisiones(false);
      if (r.pagadas > 0) console.log(`[Comisiones] Acreditadas ${r.pagadas} que esperaban`);
    } catch (e: any) { console.error(`[Comisiones] Fallo en la revisión periódica: mysql=${errnoDe(e) ?? "?"}`); }
  };
  // Al arrancar, con margen para que la base esté lista
  setTimeout(() => void revisar(), 25_000);
  setInterval(() => void revisar(), 5 * 60 * 1000);
}

/** Abonos de un pedido, para ver el historial completo */
export async function getAbonos(orderId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(orderPayments).where(eq(orderPayments.orderId, orderId)).orderBy(desc(orderPayments.id));
}
