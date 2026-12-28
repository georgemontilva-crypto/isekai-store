import crypto from "crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { ENV } from "./_core/env";
import { RECARGO_CASHEA_PCT, aceptaCashea, precioCashea } from "../shared/payment";
import { TIPOS_STAND, aprobarEnTx, aprobarPago, avisarCambio, bloquearReserva, despuesDeAprobar, type TipoStand } from "./stands";
import { asegurarTablaCashea, ordenCerrandose } from "./standCasheaTabla";
import { fechaLimite } from "../shared/stands";
import { enTransaccion, type Tx } from "./transaccion";
import { ESPERA_VERIFICACION_S, anotarAviso, pedirDespacho } from "./avisosTelegram";

/**
 * Saldo de un stand: la página donde cada tienda paga lo que le falta.
 *
 * Cada reserva tiene un enlace personal (isekaiworld.co/stands/saldo/<clave>).
 * Desde ahí la tienda paga el saldo de dos formas:
 *
 *  - De contado (Pago Móvil, Binance Pay o efectivo): reporta el pago y queda
 *    en «Pagos por revisar», igual que el primer pago.
 *
 *  - Con Cashea, en cuotas. El stand pasa a costar su precio + 8 %. Lo que la
 *    tienda ya abonó cuenta como inicial y Cashea financia el resto. El flujo
 *    es el del botón de pago de Cashea:
 *      1. La tienda pone su cédula y toca «Continuar con Cashea» (el botón
 *         oficial crea la orden con la llave pública y la lleva a Cashea).
 *      2. En Cashea inicia sesión, ve su plan y confirma. Cashea la devuelve a
 *         /stands/saldo/<clave>/cashea?idNumber=<orden>.
 *      3. La orden queda «por confirmar» en el panel. El administrador revisa
 *         en su portal de Cashea que el monto sea el correcto y la confirma:
 *         ahí se avisa a Cashea que la inicial está pagada (llave privada) y
 *         el stand queda pagado por completo. También puede cancelarla. Si Cashea
 *         pide una inicial mayor a lo abonado, la tienda paga la diferencia de
 *         contado desde la misma página antes de que se confirme.
 *
 * Las tiendas nuevas también pueden reservar pagando todo con Cashea desde
 * /stands: ahí todavía no han pagado nada, así que al volver de Cashea pagan
 * la inicial que Cashea les indicó (de contado, en esta misma página) y con
 * ese pago aprobado se confirma la orden.
 *
 * Cashea solo se ofrece cuando están configuradas sus variables de entorno.
 */

const filas = <T>(r: unknown): T[] => ((r as [T[]])?.[0] ?? []) as T[];
const insertado = (r: unknown) => Number((r as any)?.[0]?.insertId);

// ─── Configuración de Cashea ───────────────────────────────────────────────
export function casheaConfig() {
  const c = {
    publicKey: process.env.CASHEA_PUBLIC_API_KEY ?? "",
    privateKey: process.env.CASHEA_PRIVATE_API_KEY ?? "",
    externalClientId: process.env.CASHEA_EXTERNAL_CLIENT_ID ?? "",
    storeId: Number(process.env.CASHEA_STORE_ID ?? 0) || 0,
    storeName: process.env.CASHEA_STORE_NAME ?? "",
    merchantName: process.env.CASHEA_MERCHANT_NAME || "Isekai World",
    apiUrl: (process.env.CASHEA_API_URL || "https://external.cashea.app").replace(/\/+$/, ""),
  };
  return { ...c, activo: !!(c.publicKey && c.privateKey && c.externalClientId && c.storeId && c.storeName) };
}

/** Llamada a la API de Cashea con la llave privada (solo desde el servidor) */
async function casheaApi(metodo: "POST" | "DELETE", ruta: string, cuerpo?: unknown): Promise<{ ok: boolean; status: number; texto: string }> {
  const c = casheaConfig();
  if (!c.activo) throw new Error("Cashea no está configurado");
  const control = new AbortController();
  const corte = setTimeout(() => control.abort(), 20_000);
  try {
    const res = await fetch(`${c.apiUrl}${ruta}`, {
      method: metodo,
      headers: { Authorization: `ApiKey ${c.privateKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      signal: control.signal,
    });
    const texto = (await res.text().catch(() => "")).slice(0, 280);
    return { ok: res.ok, status: res.status, texto };
  } catch (e: any) {
    throw new Error(e?.name === "AbortError" ? "Cashea no respondió a tiempo. Intenta de nuevo." : `No se pudo conectar con Cashea: ${e?.message ?? e}`);
  } finally {
    clearTimeout(corte);
  }
}

// ─── Enlace personal de cada reserva ───────────────────────────────────────
function firma(id: number) {
  return crypto.createHmac("sha256", ENV.cookieSecret || "isekai-stands").update(`stand-saldo:${id}`).digest("hex").slice(0, 20);
}
export function claveDeReserva(id: number) {
  return `${id.toString(36)}-${firma(id)}`;
}
export function reservaDeClave(clave: string): number | null {
  const m = /^([a-z0-9]{1,8})-([a-f0-9]{20})$/.exec(clave);
  if (!m) return null;
  const id = parseInt(m[1], 36);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const esperada = firma(id);
  return crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(esperada)) ? id : null;
}
export function enlaceDeSaldo(id: number, origen = "https://www.isekaiworld.co") {
  return `${origen}/stands/saldo/${claveDeReserva(id)}`;
}

// ─── Tabla de órdenes de Cashea ────────────────────────────────────────────
const asegurarTabla = asegurarTablaCashea;

type Reserva = { id: number; standId: number; tipo: TipoStand; precio: number; negocio: string; contacto: string; email: string; estado: string; pagado: number; modalidad: string; casheaPedidaEn: string | null; vence: Date | null };
type Orden = { id: number; reservaId: number; cedula: string; total: number; inicial: number; orderId: string | null; estado: string; detalle: string | null; creadoEn: string };

async function reservaDe(clave: string): Promise<{ r: Reserva; numero: string }> {
  const id = reservaDeClave(clave);
  const db = await getDb();
  if (!id || !db) throw new Error("Este enlace no es válido. Pídenos uno nuevo a ventas@isekaiworld.co.");
  const [f] = filas<any>(await db.execute(sql`SELECT r.*, s.numero, UNIX_TIMESTAMP(r.venceEn) AS venceTs FROM festStandReservas r JOIN festStands s ON s.id = r.standId WHERE r.id = ${id} LIMIT 1`));
  if (!f) throw new Error("Este enlace no es válido. Pídenos uno nuevo a ventas@isekaiworld.co.");
  return { r: { ...f, precio: Number(f.precio), pagado: Number(f.pagado), vence: f.venceTs ? new Date(Number(f.venceTs) * 1000) : null }, numero: String(f.numero) };
}

/**
 * Precio del stand con Cashea y cómo se reparte: lo que la tienda ya pagó
 * cuenta como inicial (en una reserva nueva todavía es cero: la inicial la
 * indica Cashea y la tienda la paga al volver).
 */
function planCashea(r: Reserva) {
  const total = precioCashea(r.precio);
  const inicial = Math.round(r.pagado * 100) / 100;
  return { total, inicial, financiado: Math.round((total - inicial) * 100) / 100, recargoPct: RECARGO_CASHEA_PCT };
}

async function ordenVigente(reservaId: number): Promise<Orden | null> {
  await asegurarTabla();
  const db = (await getDb())!;
  const [o] = filas<any>(await db.execute(sql`SELECT * FROM festStandCashea WHERE reservaId = ${reservaId}
    AND estado IN ('por_confirmar', 'error', 'confirmando', 'aceptada', 'cancelando', 'confirmada') ORDER BY id DESC LIMIT 1`));
  return o ? { ...o, total: Number(o.total), inicial: Number(o.inicial) } : null;
}

// ─── Lo que ve la tienda ───────────────────────────────────────────────────
export async function estadoSaldo(clave: string) {
  const { r, numero } = await reservaDe(clave);
  const db = (await getDb())!;
  const [{ enRevision }] = filas<{ enRevision: number }>(await db.execute(
    sql`SELECT COALESCE(SUM(monto), 0) AS enRevision FROM festStandPagos WHERE reservaId = ${r.id} AND estado = 'pendiente'`));
  const saldo = Math.max(0, Math.round((r.precio - r.pagado) * 100) / 100);
  const c = casheaConfig();
  const plan = planCashea(r);
  let orden: Orden | null = null;
  try { orden = await ordenVigente(r.id); } catch (e) { console.warn("[Saldo] órdenes de Cashea:", e); }
  // Una reserva sin pago confirmado todavía no tiene la mesa: otra tienda pudo tomarla
  const [mesa] = filas<{ estado: string; reservaId: number | null }>(await db.execute(sql`SELECT estado, reservaId FROM festStands WHERE id = ${r.standId} LIMIT 1`));
  const mesaLibre = !!mesa && (mesa.estado === "libre" || Number(mesa.reservaId) === r.id);
  // Cashea se ofrece con saldo por pagar, nada en revisión y sin otra orden viva:
  // a las tiendas que ya apartaron (preventa) y a las que reservan pagando con Cashea
  const casheaDisponible = c.activo && (r.estado === "apartado" || (r.estado === "pendiente" && mesaLibre)) && saldo > 0
    && Number(enRevision) === 0 && aceptaCashea(plan.total) && plan.financiado > 0 && !orden;
  // Cashea a mano: sin la integración, la tienda nos escribe por WhatsApp
  const { whatsappDeVentas } = await import("./standCashea");
  const porWhatsapp = !c.activo && r.estado === "apartado" && saldo > 0 && Number(enRevision) === 0 && Boolean(await whatsappDeVentas());
  return {
    vence: r.vence && saldo > 0 ? r.vence.toISOString() : null,
    casheaWhatsapp: { disponible: porWhatsapp, pedida: Boolean(r.casheaPedidaEn), recargoPct: RECARGO_CASHEA_PCT },
    numero, plan: TIPOS_STAND[r.tipo]?.nombre ?? r.tipo, negocio: r.negocio, modalidad: r.modalidad, mesaLibre,
    precio: r.precio, pagado: r.pagado, saldo, estado: r.estado, enRevision: Number(enRevision) || 0,
    cashea: { activo: c.activo, disponible: casheaDisponible, ...plan },
    orden: orden ? { orderId: orden.orderId, estado: orden.estado, total: orden.total } : null,
  };
}

/**
 * La tienda reporta un pago de contado: el saldo de un stand ya apartado, o
 * el primer pago de una reserva hecha con Cashea (su inicial). Queda por revisar.
 */
export async function reportarPagoSaldo(clave: string, d: { monto: number; metodo: string; referencia: string; comprobanteUrl?: string }) {
  const { r: { id: reservaId }, numero } = await reservaDe(clave);
  await asegurarTabla();
  const monto = Math.round(d.monto * 100) / 100;
  if (!(monto >= 1)) throw new Error("Indica el monto que pagaste.");
  // Con la reserva bloqueada: dos comprobantes a la vez entran de a uno y el segundo cuenta lo que reportó el primero
  const { r, pagoId } = await enTransaccion(async tx => {
    const r = await bloquearReserva(tx, reservaId);
    if (r?.estado === "pagado") throw new Error("Tu stand ya está pagado por completo.");
    if (r?.estado !== "apartado" && r?.estado !== "pendiente") throw new Error("Esta reserva no está activa. Escríbenos a ventas@isekaiworld.co.");
    if (await ordenCerrandose(tx, reservaId)) throw new Error("Estamos cerrando tu orden de Cashea. No hagas otro pago: te avisamos por correo.");
    if (r.estado === "pendiente") {
      const [mesa] = filas<{ estado: string; reservaId: number | null }>(await tx.execute(sql`SELECT estado, reservaId FROM festStands WHERE id = ${r.standId} FOR SHARE`));
      if (!mesa || (mesa.estado !== "libre" && Number(mesa.reservaId) !== Number(r.id))) throw new Error(`El stand ${numero} ya fue reservado por otra tienda. Escríbenos a ventas@isekaiworld.co y te asignamos otro.`);
    }
    const [{ enRevision }] = filas<{ enRevision: number }>(await tx.execute(
      sql`SELECT COALESCE(SUM(monto), 0) AS enRevision FROM festStandPagos WHERE reservaId = ${r.id} AND estado = 'pendiente'`));
    const porPagar = Math.round((Number(r.precio) - Number(r.pagado) - Number(enRevision)) * 100) / 100;
    if (porPagar <= 0) throw new Error("Ya reportaste el pago de tu saldo. Lo estamos revisando.");
    if (monto > porPagar) throw new Error(`El monto supera lo que falta por pagar ($${porPagar.toFixed(2)}).`);
    const id = insertado(await tx.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia, comprobanteUrl)
      VALUES (${r.id}, ${monto}, ${d.metodo}, ${d.referencia}, ${d.comprobanteUrl ?? null})`));
    await anotarAviso(tx, "reportado", id, d.metodo === "crypto" ? ESPERA_VERIFICACION_S : 0);
    return { r, pagoId: id };
  });
  pedirDespacho();

  // Binance Pay: con el número de transacción se verifica solo
  let aviso: string | null = null;
  if (d.metodo === "crypto") {
    try {
      const { verificarPagoBinance, MENSAJE_BINANCE } = await import("./binancePay");
      const v = await verificarPagoBinance({ transactionId: d.referencia, montoUsd: monto, uso: `stand:${r.id}:saldo:${pagoId}` });
      if (v.ok) {
        const res = await aprobarPago(pagoId);
        return { ok: true, aprobado: true, completo: Boolean((res as any).completo), monto, aviso: null as string | null };
      }
      aviso = MENSAJE_BINANCE[v.motivo] ?? null;
    } catch (e: any) { console.warn("[Saldo] verificación Binance:", e?.message ?? e); }
  }
  const deCashea = !!(await ordenCasheaDe(r.id));
  await avisarAdmin(`💵 ${deCashea ? "Inicial de Cashea" : r.estado === "pendiente" ? "Primer pago" : "Saldo"} del stand ${numero} · ${r.negocio}`,
    `Reportó $${monto.toFixed(2)}. Revisa el pago${deCashea ? " y después confirma la orden en la pestaña Cashea" : ""}.`, `saldo-${r.id}`);
  avisarCambio();
  return { ok: true, aprobado: false, completo: false, monto, aviso };
}

// ─── Cómo llega la tienda a su página de saldo ─────────────────────────────
type Resumen = { clave: string; numero: string; plan: string; negocio: string; precio: number; pagado: number; saldo: number; estado: string };
function resumen(f: any): Resumen {
  const precio = Number(f.precio), pagado = Number(f.pagado);
  return {
    clave: claveDeReserva(Number(f.id)), numero: String(f.numero), plan: TIPOS_STAND[f.tipo as TipoStand]?.nombre ?? String(f.tipo),
    negocio: String(f.negocio), precio, pagado, saldo: Math.max(0, Math.round((precio - pagado) * 100) / 100), estado: String(f.estado),
  };
}

/** Los stands de quien entró con su cuenta: se reconocen por el correo de la reserva */
export async function reservasDeCorreo(email: string | null | undefined): Promise<Resumen[]> {
  const correo = (email ?? "").trim().toLowerCase();
  const db = await getDb();
  if (!correo || !db) return [];
  const rs = filas<any>(await db.execute(sql`SELECT r.id, r.tipo, r.precio, r.pagado, r.estado, r.negocio, s.numero
    FROM festStandReservas r JOIN festStands s ON s.id = r.standId
    WHERE LOWER(r.email) = ${correo} AND r.estado IN ('apartado', 'pagado') ORDER BY r.id DESC LIMIT 10`));
  return rs.map(resumen);
}

/**
 * La tienda busca su stand sin cuenta: con el correo y el WhatsApp con los
 * que reservó. Tienen que coincidir los dos (del WhatsApp, los últimos 7
 * dígitos, para no depender de cómo escribió el código del país).
 */
export async function buscarReservas(email: string, whatsapp: string): Promise<Resumen[]> {
  const correo = email.trim().toLowerCase();
  const cola = whatsapp.replace(/\D/g, "").slice(-7);
  const db = await getDb();
  if (!correo || cola.length < 7 || !db) return [];
  const rs = filas<any>(await db.execute(sql`SELECT r.id, r.tipo, r.precio, r.pagado, r.estado, r.negocio, r.whatsapp, s.numero
    FROM festStandReservas r JOIN festStands s ON s.id = r.standId
    WHERE LOWER(r.email) = ${correo} AND r.estado IN ('apartado', 'pagado') ORDER BY r.id DESC LIMIT 10`));
  return rs.filter(r => String(r.whatsapp ?? "").replace(/\D/g, "").slice(-7) === cola).map(resumen);
}

/** Correo con el enlace de saldo a todas las tiendas que deben (lo dispara el administrador) */
export async function enviarEnlacesDeSaldo(): Promise<{ enviados: number; sinCorreo: number; fallidos: number }> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const rs = filas<any>(await db.execute(sql`SELECT r.id, r.tipo, r.precio, r.pagado, r.negocio, r.contacto, r.email, s.numero, UNIX_TIMESTAMP(r.venceEn) AS venceTs
    FROM festStandReservas r JOIN festStands s ON s.id = r.standId
    WHERE r.estado = 'apartado' AND r.precio > r.pagado ORDER BY r.id`));
  const { sendEmail } = await import("./_core/notification");
  const conCashea = casheaConfig().activo;
  let enviados = 0, sinCorreo = 0, fallidos = 0;
  for (const r of rs) {
    if (!r.email || !/\S+@\S+\.\S+/.test(String(r.email))) { sinCorreo++; continue; }
    const saldo = Math.round((Number(r.precio) - Number(r.pagado)) * 100) / 100;
    try {
      const ok = await sendEmail(String(r.email), `Paga el saldo de tu stand ${r.numero} · Isekai World Fest 2027`, `
        <h2>Paga el saldo de tu stand</h2>
        <p>Hola, ${r.contacto}. El stand <strong>${r.numero}</strong> de <strong>${r.negocio}</strong> está apartado a tu nombre. Te falta por pagar <strong>$${saldo.toFixed(2)}</strong>.</p>
        <p>${r.venceTs ? `La fecha límite es el <strong>${fechaLimite(new Date(Number(r.venceTs) * 1000))}</strong>. ` : ""}Desde tu enlace personal puedes pagarlo${conCashea ? ", de contado o en cuotas con Cashea" : " por Pago Móvil, Binance Pay o efectivo"}. Puedes pagar todo o una parte.</p>
        <div style="text-align:center;margin:24px 0"><a href="${enlaceDeSaldo(Number(r.id))}" class="btn">Pagar el saldo de tu stand →</a></div>
        <p style="color:#9a93a6">Este enlace es personal: no lo compartas. ¿Dudas? Escríbenos a <a href="mailto:ventas@isekaiworld.co">ventas@isekaiworld.co</a>.</p>`,
        `Te falta por pagar $${saldo.toFixed(2)} de tu stand ${r.numero}`);
      if (ok) enviados++; else fallidos++;
    } catch (e) { fallidos++; console.warn("[Saldo] correo de enlace:", e); }
  }
  return { enviados, sinCorreo, fallidos };
}

/** La orden de Cashea que una reserva tiene esperando confirmación (o nada) */
export async function ordenCasheaDe(reservaId: number): Promise<{ orderId: string | null; total: number } | null> {
  try {
    const o = await ordenVigente(reservaId);
    return o && o.estado !== "confirmada" ? { orderId: o.orderId, total: o.total } : null;
  } catch { return null; }
}

export async function avisarAdmin(titulo: string, cuerpo: string, etiqueta: string) {
  try {
    const { insertAdminNotification } = await import("./db");
    await insertAdminNotification({ type: "new_order", title: titulo.replace(/^\S+\s/, ""), body: cuerpo });
    const { enviarPushAdmins } = await import("./push");
    await enviarPushAdmins({ titulo, cuerpo, url: "/admin?tab=stands", etiqueta });
  } catch (e) { console.warn("[Saldo] aviso al admin:", e); }
}

// ─── Cashea: lo que hace la tienda ─────────────────────────────────────────
/** Paso 1: prepara la orden y devuelve lo que necesita el botón oficial de Cashea */
export async function casheaIniciar(clave: string, cedula: string, origen: string) {
  const estado = await estadoSaldo(clave);
  if (!estado.cashea.activo) throw new Error("El pago con Cashea todavía no está disponible.");
  if (estado.orden) throw new Error("Ya tienes una orden de Cashea. Te avisamos cuando la confirmemos.");
  if (!estado.cashea.disponible) throw new Error("Ahora mismo no se puede pagar este saldo con Cashea.");
  const { r, numero } = await reservaDe(clave);
  await asegurarTabla();
  const db = (await getDb())!;
  const c = casheaConfig();
  const plan = planCashea(r);
  // Los intentos anteriores que no llegaron a Cashea se descartan
  await db.execute(sql`UPDATE festStandCashea SET estado = 'abandonada' WHERE reservaId = ${r.id} AND estado = 'creada'`);
  const id = insertado(await db.execute(sql`INSERT INTO festStandCashea (reservaId, cedula, total, inicial)
    VALUES (${r.id}, ${cedula}, ${plan.total}, ${plan.inicial})`));
  const nombrePlan = TIPOS_STAND[r.tipo]?.nombre ?? r.tipo;
  return {
    publicKey: c.publicKey,
    payload: {
      identificationNumber: cedula,
      externalClientId: c.externalClientId,
      deliveryMethod: "IN_STORE",
      merchantName: c.merchantName,
      // Sin parámetros: Cashea le agrega ?idNumber=<orden> al volver
      redirectUrl: `${origen}/stands/saldo/${clave}/cashea`,
      deliveryPrice: 0,
      invoiceId: `stand-${r.id}-${id}`,
      orders: [{
        store: { id: c.storeId, name: c.storeName, enabled: true },
        products: [{
          id: `stand-${numero}`,
          name: `Stand ${numero} · ${nombrePlan}`,
          sku: `STAND-${numero}`,
          description: `Stand ${nombrePlan} del Isekai World Fest 2027 (14 y 15 de agosto, Maracaibo)`,
          imageUrl: "https://www.isekaiworld.co/icons/isekai-512.png",
          quantity: 1,
          price: plan.total,
          tax: 0,
          discount: 0,
        }],
      }],
    },
  };
}

/**
 * Reserva nueva pagando con Cashea desde la página de stands: se guarda la
 * solicitud (sin pago todavía) y se devuelve lo que necesita el botón de
 * Cashea. La mesa se toma cuando se aprueba el pago de la inicial.
 */
export async function crearReservaCashea(d: { standId: number; negocio: string; contacto: string; email: string; whatsapp: string; rif?: string; cedula: string }, origen: string) {
  const c = casheaConfig();
  if (!c.activo) throw new Error("El pago con Cashea todavía no está disponible.");
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [stand] = filas<{ id: number; numero: string; tipo: TipoStand; estado: string }>(
    await db.execute(sql`SELECT id, numero, tipo, estado FROM festStands WHERE id = ${d.standId} LIMIT 1`));
  if (!stand) throw new Error("Ese stand no existe");
  if (stand.estado !== "libre") throw new Error(`El stand ${stand.numero} ya fue reservado. Elige otro, por favor.`);
  const t = TIPOS_STAND[stand.tipo];
  if (!aceptaCashea(precioCashea(t.precio))) throw new Error("Este stand no se puede pagar con Cashea.");

  // Si la misma tienda repite el intento, se sigue con su misma solicitud
  const [previa] = filas<{ id: number }>(await db.execute(sql`SELECT r.id FROM festStandReservas r
    WHERE r.standId = ${stand.id} AND r.email = ${d.email} AND r.modalidad = 'cashea' AND r.estado = 'pendiente'
      AND NOT EXISTS (SELECT 1 FROM festStandPagos p WHERE p.reservaId = r.id) ORDER BY r.id DESC LIMIT 1`));
  let reservaId = previa ? Number(previa.id) : 0;
  if (reservaId) {
    await db.execute(sql`UPDATE festStandReservas SET negocio = ${d.negocio}, contacto = ${d.contacto}, whatsapp = ${d.whatsapp}, rif = ${d.rif ?? null} WHERE id = ${reservaId}`);
  } else {
    reservaId = insertado(await db.execute(sql`INSERT INTO festStandReservas
      (standId, tipo, precio, negocio, contacto, email, whatsapp, rif, modalidad)
      VALUES (${stand.id}, ${stand.tipo}, ${t.precio}, ${d.negocio}, ${d.contacto}, ${d.email}, ${d.whatsapp}, ${d.rif ?? null}, 'cashea')`));
  }
  const clave = claveDeReserva(reservaId);
  return { clave, numero: stand.numero, ...(await casheaIniciar(clave, d.cedula, origen)) };
}

/** Paso 2: la tienda vuelve de Cashea con el número de su orden */
export async function casheaVolver(clave: string, orderId: string) {
  const { r, numero } = await reservaDe(clave);
  await asegurarTabla();
  const db = (await getDb())!;
  const [misma] = filas<any>(await db.execute(sql`SELECT id, reservaId, estado FROM festStandCashea WHERE orderId = ${orderId} LIMIT 1`));
  if (misma) {
    if (Number(misma.reservaId) !== r.id) throw new Error("Esa orden de Cashea pertenece a otro stand.");
    return { ok: true, orderId, estado: String(misma.estado) };
  }
  const [intento] = filas<any>(await db.execute(sql`SELECT id, total FROM festStandCashea WHERE reservaId = ${r.id} AND estado = 'creada' ORDER BY id DESC LIMIT 1`));
  if (!intento) throw new Error("No encontramos tu intento de pago con Cashea. Vuelve a empezar desde tu enlace de saldo.");
  await db.execute(sql`UPDATE festStandCashea SET orderId = ${orderId}, estado = 'por_confirmar' WHERE id = ${intento.id} AND estado = 'creada'`);
  const faltaInicial = r.pagado <= 0;
  await avisarAdmin(`🟡 Cashea · stand ${numero} · ${r.negocio}`,
    `Orden ${orderId} por $${Number(intento.total).toFixed(2)}. ${faltaInicial ? "Falta que la tienda pague la inicial." : "Revísala y confírmala."}`, `cashea-${r.id}`);
  // Correo a la tienda con su enlace, por si cierra la página antes de pagar la inicial
  if (r.email) {
    try {
      const { sendEmail } = await import("./_core/notification");
      await sendEmail(r.email, `Tu orden de Cashea del stand ${numero} · Isekai World Fest 2027`, `
        <h2>Recibimos tu orden de Cashea</h2>
        <p>Hola, ${r.contacto}. Registramos la orden <strong>n.º ${orderId}</strong> de <strong>${r.negocio}</strong> por el stand <strong>${numero}</strong> ($${Number(intento.total).toFixed(2)} con Cashea).</p>
        ${faltaInicial
          ? `<p><strong>Falta un paso:</strong> paga la inicial que te indicó Cashea desde tu enlace personal. Cuando la confirmemos, cerramos tu orden con Cashea y tu stand queda reservado y pagado.</p>
             <div style="text-align:center;margin:24px 0"><a href="${enlaceDeSaldo(r.id)}" class="btn">Pagar la inicial →</a></div>`
          : `<p>La estamos confirmando con Cashea. Te avisamos por correo cuando tu stand quede pagado.</p>
             <div style="text-align:center;margin:24px 0"><a href="${enlaceDeSaldo(r.id)}" class="btn">Ver tu stand →</a></div>`}
        <p style="color:#9a93a6">¿Dudas? Escríbenos a <a href="mailto:ventas@isekaiworld.co">ventas@isekaiworld.co</a>.</p>`,
        faltaInicial ? "Falta pagar la inicial que te indicó Cashea" : "Estamos confirmando tu orden con Cashea");
    } catch (e) { console.warn("[Saldo] correo de la orden de Cashea:", e); }
  }
  avisarCambio();
  return { ok: true, orderId, estado: "por_confirmar" };
}

// ─── Cashea: lo que hace el administrador ──────────────────────────────────
export async function casheaPanel() {
  try {
    await asegurarTabla();
    const db = (await getDb())!;
    const ordenes = filas<any>(await db.execute(sql`SELECT c.*, r.negocio, r.precio, r.pagado, r.estado AS estadoReserva, s.numero
      FROM festStandCashea c JOIN festStandReservas r ON r.id = c.reservaId JOIN festStands s ON s.id = r.standId
      WHERE c.estado IN ('por_confirmar', 'error', 'confirmando', 'aceptada', 'cancelando', 'confirmada', 'cancelada') ORDER BY c.id DESC LIMIT 100`));
    return ordenes.map(o => ({
      id: Number(o.id), reservaId: Number(o.reservaId), numero: String(o.numero), negocio: String(o.negocio), cedula: String(o.cedula),
      total: Number(o.total), inicial: Number(o.inicial), pagado: Number(o.pagado), precio: Number(o.precio),
      orderId: o.orderId ? String(o.orderId) : null, estado: String(o.estado), detalle: o.detalle ? String(o.detalle) : null, creadoEn: o.creadoEn,
      estadoReserva: String(o.estadoReserva),
    }));
  } catch (e) { console.warn("[Saldo] panel de Cashea:", e); return []; }
}

/** Cashea contesta en 20 s como mucho: pasado este tiempo, ese intento se cortó */
const CONFIRMANDO_S = 60;
const DUDA = "No sabemos si Cashea recibió la confirmación. Búscala en tu portal de Cashea y dinos aquí si aparece con la inicial pagada.";

/**
 * Confirma la orden: avisa a Cashea que la inicial está pagada (lo que la
 * tienda ya abonó, o el monto que indique el administrador si Cashea pide
 * otra inicial) y deja el stand pagado por completo.
 *
 * Cashea y nuestra base no pueden guardar a la vez, así que cada paso queda
 * anotado antes de dar el siguiente (ver standCasheaTabla.ts). Repetirla termina
 * lo que falte, también en órdenes confirmadas antes que quedaron sin su pago.
 *
 * `enCashea` es la respuesta de la persona cuando el intento anterior se cortó
 * sin saber si llegó: sí (se anota el pago) o no (la orden vuelve a quedar por confirmar).
 */
export async function casheaConfirmar(id: number, inicialIndicada?: number, enCashea?: boolean) {
  await asegurarTabla();
  const db = (await getDb())!;
  const paso = await enTransaccion(async tx => {
    const { o, r } = await bloquearOrden(tx, id);
    if (o.estado === "aceptada" || o.estado === "confirmada") return { hacer: "anotar" as const };
    if (o.estado === "confirmando") {
      if (Number(o.segundos) < CONFIRMANDO_S) throw new Error("Esta orden ya se está confirmando. Espera un minuto y recarga la página.");
      if (enCashea === undefined) throw new Error(DUDA);
      await tx.execute(sql`UPDATE festStandCashea SET estado = ${enCashea ? "aceptada" : "por_confirmar"}, detalle = NULL WHERE id = ${id}`);
      return { hacer: enCashea ? "anotar" as const : "nada" as const };
    }
    if (enCashea !== undefined) throw new Error("Esta orden ya cambió. Recarga la página.");
    if (!["por_confirmar", "error"].includes(o.estado) || !o.orderId) throw new Error("Esta orden no se puede confirmar");
    if (!casheaConfig().activo) throw new Error("Cashea no está configurado");
    if (r.estado === "pagado") throw new Error("Este stand ya está pagado por completo. Cancela la orden de Cashea.");
    if (r.estado === "pendiente") throw new Error("La tienda todavía no tiene la inicial pagada. Si ya la reportó, apruébala primero en «Pagos por revisar».");
    if (r.estado !== "apartado") throw new Error("Esta reserva no está activa");
    if (await ordenCerrandose(tx, Number(r.id))) throw new Error("Este stand tiene otra orden de Cashea sin terminar de cerrar");
    const [{ n }] = filas<{ n: number }>(await tx.execute(sql`SELECT COUNT(*) AS n FROM festStandPagos WHERE reservaId = ${r.id} AND estado = 'pendiente'`));
    if (Number(n) > 0) throw new Error("Esta tienda tiene un pago por revisar. Apruébalo o recházalo primero, para no contarlo dos veces.");
    // La inicial que se le confirma a Cashea: por defecto, todo lo que la tienda ya pagó
    const pagado = Math.round(Number(r.pagado) * 100) / 100;
    const inicial = Math.round((inicialIndicada ?? pagado) * 100) / 100;
    if (inicial <= 0) throw new Error("Indica la inicial que se va a confirmar");
    if (inicial > pagado) {
      throw new Error(`La tienda ha pagado $${pagado.toFixed(2)} y la inicial es de $${inicial.toFixed(2)}: le faltan $${(inicial - pagado).toFixed(2)}. Regístrale ese pago antes de confirmar.`);
    }
    await tx.execute(sql`UPDATE festStandCashea SET estado = 'confirmando', inicial = ${inicial}, detalle = NULL, actualizadoEn = NOW() WHERE id = ${id}`);
    return { hacer: "llamar" as const, orderId: String(o.orderId), inicial };
  });
  if (paso.hacer === "nada") { avisarCambio(); return { ok: true, completo: false, pendiente: true }; }

  if (paso.hacer === "llamar") {
    const anotar = (estado: string, detalle: string | null) => db.execute(sql`UPDATE festStandCashea SET estado = ${estado}, detalle = ${detalle?.slice(0, 300) ?? null} WHERE id = ${id} AND estado = 'confirmando'`);
    let res: Awaited<ReturnType<typeof casheaApi>>;
    // Sin respuesta: pudo llegar o no. Se queda en «confirmando» hasta que alguien lo compruebe
    try { res = await casheaApi("POST", `/orders/${encodeURIComponent(paso.orderId)}/down-payment`, { amount: paso.inicial }); }
    catch { await anotar("confirmando", "Cashea no respondió"); avisarCambio(); throw new Error(DUDA); }
    if (!res.ok) {
      const detalle = `Cashea respondió ${res.status}${res.texto ? `: ${res.texto}` : ""}`;
      const dudoso = res.status >= 500 || res.status === 408 || res.status === 409;
      await anotar(dudoso ? "confirmando" : "error", detalle);
      avisarCambio();
      throw new Error(dudoso ? DUDA : `Cashea no aceptó la confirmación (${res.status}). ${res.texto || "Revisa la orden en tu portal de Cashea."}`);
    }
    await anotar("aceptada", null); // desde aquí, repetir ya no llama a Cashea
  }

  const hecho = await enTransaccion(tx => anotarPagoCashea(tx, id));
  if (!hecho) { avisarCambio(); return { ok: true, yaEstaba: true, completo: true }; }
  const pago = await despuesDeAprobar(hecho);
  return { ok: true, completo: pago.completo };
}

/** La reserva primero, como en todo lo que mueve dinero, y después su orden */
async function bloquearOrden(tx: Tx, id: number) {
  const [de] = filas<{ reservaId: number }>(await tx.execute(sql`SELECT reservaId FROM festStandCashea WHERE id = ${id}`));
  if (!de) throw new Error("Orden no encontrada");
  const r = await bloquearReserva(tx, Number(de.reservaId));
  if (!r) throw new Error("Reserva no encontrada");
  const [o] = filas<any>(await tx.execute(sql`SELECT *, TIMESTAMPDIFF(SECOND, actualizadoEn, NOW()) AS segundos FROM festStandCashea WHERE id = ${id} FOR UPDATE`));
  return { o, r };
}

/** Cashea ya aceptó: el pago, el saldo, la mesa, la orden y el aviso, en una sola transacción. Devuelve null si ya estaba todo */
async function anotarPagoCashea(tx: Tx, id: number) {
  const { o, r } = await bloquearOrden(tx, id);
  if (o.estado !== "aceptada" && o.estado !== "confirmada") throw new Error("Esta orden cambió. Recarga la página.");
  const referencia = `Cashea orden ${o.orderId}`;
  // El pago de esta orden, si un intento anterior alcanzó a escribirlo
  const [previo] = filas<{ id: number; estado: string }>(await tx.execute(sql`SELECT id, estado FROM festStandPagos
    WHERE reservaId = ${r.id} AND (id = ${o.pagoId ?? 0} OR (metodo = 'cashea' AND LEFT(referencia, ${referencia.length + 1}) = ${`${referencia} `})) AND estado <> 'rechazado' ORDER BY id LIMIT 1 FOR UPDATE`));
  const cerrar = (pagoId: number | null, detalle: string | null = null) => tx.execute(sql`UPDATE festStandCashea SET estado = 'confirmada', pagoId = ${pagoId}, detalle = ${detalle} WHERE id = ${id}`);
  if (previo?.estado === "aprobado") { await cerrar(Number(previo.id)); return null; }
  if (r.estado === "pagado") {
    if (o.estado === "aceptada") await cerrar(null, "El stand ya estaba pagado por otra vía. Revisa si la tienda pagó dos veces.");
    return null;
  }
  const saldo = Math.round((Number(r.precio) - Number(r.pagado)) * 100) / 100;
  const pagoId = previo ? Number(previo.id) : insertado(await tx.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia)
    VALUES (${r.id}, ${saldo}, 'cashea', ${`${referencia} · total $${Number(o.total).toFixed(2)}`})`));
  const hecho = await aprobarEnTx(tx, pagoId, { monto: saldo, cierraCashea: true });
  await cerrar(pagoId);
  return hecho;
}

/** Cancela la orden en Cashea (la tienda no completó, o el monto no cuadra) */
export async function casheaCancelar(id: number) {
  await asegurarTabla();
  const db = (await getDb())!;
  // Se aparta antes de llamar a Cashea, para que nadie la confirme mientras se cancela
  const o = await enTransaccion(async tx => {
    const { o } = await bloquearOrden(tx, id);
    if (o.estado === "confirmada" || o.estado === "aceptada") throw new Error("Esta orden ya fue confirmada: no se puede cancelar desde aquí");
    if (o.estado === "confirmando") throw new Error(Number(o.segundos) < CONFIRMANDO_S ? "Esta orden se está confirmando. Espera un minuto y recarga la página." : DUDA);
    if (o.estado !== "cancelada") await tx.execute(sql`UPDATE festStandCashea SET estado = 'cancelando' WHERE id = ${id}`);
    return o;
  });
  if (o.estado === "cancelada") return { ok: true };
  if (o.orderId) {
    // Si no responde queda «cancelando»: repetir es seguro, porque una orden que ya no está devuelve 404
    const res = await casheaApi("DELETE", `/orders/${encodeURIComponent(o.orderId)}`);
    // 404: Cashea ya no la tiene; se da por cancelada
    if (!res.ok && res.status !== 404) {
      if (res.status < 500) await db.execute(sql`UPDATE festStandCashea SET estado = 'por_confirmar' WHERE id = ${id} AND estado = 'cancelando'`);
      throw new Error(`Cashea no pudo cancelar la orden (${res.status}). ${res.texto}`);
    }
  }
  await db.execute(sql`UPDATE festStandCashea SET estado = 'cancelada' WHERE id = ${id} AND estado = 'cancelando'`);
  avisarCambio();
  return { ok: true };
}
