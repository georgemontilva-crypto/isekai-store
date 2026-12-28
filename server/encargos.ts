import { randomBytes } from "crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { orderItems, orders, quotes, users } from "../drizzle/schema";
import { createAuthToken, crearAbono, createQuote, getDb, insertAdminNotification, updateOrderStatus, upsertUser } from "./db";
import { storagePut } from "./storage";
import { soloConsulta } from "./mantenimiento";
import { enlaceTienda } from "./_core/apps";
import { notifyQuoteReady, sendEmail } from "./_core/notification";

/**
 * Encargos: trabajos a medida (impresiones 3D, props) que se cobran por
 * partes. Se apoyan en las cotizaciones de siempre:
 *
 *   · la cotización es el encargo (cliente, qué es, precio, enlace de pago);
 *   · el primer pago —lo registre el equipo o lo pague el cliente desde el
 *     enlace— crea su pedido, y cada pago siguiente es un abono de ese
 *     pedido, así que todo cuadra en Pedidos y en Finanzas;
 *   · la etapa (en producción, listo, entregado) es el estado del pedido.
 *
 * Antes, si el cliente pagaba la mitad por WhatsApp no había dónde anotarlo
 * y el encargo se perdía.
 */

export type Etapa = "solicitud" | "por_cobrar" | "por_producir" | "produccion" | "listo" | "entregado" | "cerrado";
export type EtapaManual = "pendiente" | "produccion" | "listo" | "entregado";
const A_PEDIDO: Record<EtapaManual, "pending" | "printing" | "packed" | "delivered"> = {
  pendiente: "pending", produccion: "printing", listo: "packed", entregado: "delivered",
};

const filas = <T,>(r: unknown): T[] => ((r as any)?.[0] ?? []) as T[];
const num = (v: unknown) => parseFloat(String(v ?? "0")) || 0;

/** Fecha de entrega estimada en cada cotización */
export async function asegurarColumnasEncargos() {
  const db = await getDb();
  if (!db) return;
  try {
    const [c] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'quotes' AND COLUMN_NAME = 'entregaEstimada'`) as unknown as [{ c: string }[]];
    if ((c ?? []).length === 0) {
      await db.execute(sql`ALTER TABLE quotes ADD COLUMN entregaEstimada DATE NULL`);
      console.log("[Encargos] columna creada: quotes.entregaEstimada");
    }
    const [o] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'quotes' AND COLUMN_NAME = 'origen'`) as unknown as [{ c: string }[]];
    if ((o ?? []).length === 0) {
      await db.execute(sql`ALTER TABLE quotes ADD COLUMN origen VARCHAR(10) NULL`);
      console.log("[Encargos] columna creada: quotes.origen");
    }
  } catch (e) {
    console.error("[Encargos] No se pudo preparar las columnas de encargos:", e);
  }
}

function etapaDe(estadoCot: string, estadoPedido: string | null, pagado: number, origen?: string | null): Etapa {
  // Pedida desde la tienda y todavía sin precio
  if (origen === "web" && estadoCot === "draft") return "solicitud";
  if (estadoCot === "cancelled" || estadoCot === "expired" || estadoPedido === "cancelled") return "cerrado";
  if (estadoPedido === "delivered") return "entregado";
  if (estadoPedido === "packed" || estadoPedido === "shipped") return "listo";
  if (estadoPedido === "preparing" || estadoPedido === "printing" || estadoPedido === "post_printing") return "produccion";
  return pagado > 0.009 ? "por_producir" : "por_cobrar";
}

/** Todos los encargos con lo pagado, lo que falta y su etapa */
export async function listarEncargos() {
  const db = await getDb();
  if (!db) return [];
  const rows = filas<any>(await db.execute(sql`
    SELECT q.*, DATE_FORMAT(q.entregaEstimada, '%Y-%m-%d') AS entrega, o.orderNumber AS pedidoNumero, o.status AS pedidoEstado, o.amountPaid AS pedidoPagado, o.total AS pedidoTotal, o.paymentStatus AS pedidoPago,
      (SELECT COUNT(*) FROM orderPayments p WHERE p.orderId = q.orderId AND p.status = 'pending') AS porVerificar
    FROM quotes q LEFT JOIN orders o ON o.id = q.orderId
    ORDER BY q.id DESC LIMIT 300`));
  return rows.map(r => {
    const total = r.orderId ? num(r.pedidoTotal) : num(r.total);
    // Un pago completo de una vez puede dejar amountPaid en 0: manda el estado del pago
    const pagado = r.orderId ? (r.pedidoPago === "approved" ? total : num(r.pedidoPagado)) : 0;
    const saldo = Math.max(0, Math.round((total - pagado) * 100) / 100);
    const vencida = r.status === "sent" && r.expiresAt && new Date(r.expiresAt).getTime() < Date.now() && pagado === 0;
    return {
      ...r,
      status: vencida ? "expired" : r.status,
      total, pagado, saldo, porVerificar: Number(r.porVerificar ?? 0),
      etapa: etapaDe(vencida ? "expired" : r.status, r.pedidoEstado ?? null, pagado, r.origen),
    };
  });
}

/** Encargo nuevo en un paso: cliente, qué es y precio. Opcionalmente, la inicial ya pagada. */
export async function crearEncargo(input: {
  customerName: string; customerPhone?: string; customerEmail?: string;
  title: string; total: number; inicialPct?: number; description?: string;
  referenceImages?: string[]; entregaEstimada?: string; expiresInDays?: number;
  pagoInicial?: { monto: number; metodo?: string; referencia?: string; comprobante?: string };
}) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  if (!(input.total > 0)) throw new Error("Escribe el precio del encargo");
  const pct = Math.min(100, Math.max(1, Math.round(input.inicialPct ?? 50)));
  const inicial = Math.round(input.total * pct) / 100;
  const cot = await createQuote({
    customerName: input.customerName, customerPhone: input.customerPhone, customerEmail: input.customerEmail,
    title: input.title, description: input.description, referenceImages: input.referenceImages,
    items: [{ concepto: input.title, cantidad: 1, precio: input.total.toFixed(2) }],
    expiresInDays: input.expiresInDays,
    depositPercent: pct,
    depositAmount: pct < 100 ? inicial.toFixed(2) : null,
  });
  if (!cot) throw new Error("No se pudo crear el encargo");
  // entregaEstimada no está en el esquema de Drizzle (se agrega al arrancar): va con SQL directo
  if (input.entregaEstimada) await db.execute(sql`UPDATE quotes SET entregaEstimada = ${input.entregaEstimada} WHERE id = ${cot.id}`);
  let pago = null;
  if (input.pagoInicial && input.pagoInicial.monto > 0) pago = await registrarPagoEncargo(cot.id, input.pagoInicial);
  return { id: cot.id, token: cot.token, quoteNumber: cot.quoteNumber, pago };
}

/**
 * Anota un pago que llegó por fuera del enlace (transferencia, efectivo,
 * Pago Móvil por WhatsApp). El primero crea el pedido del encargo.
 */
export async function registrarPagoEncargo(quoteId: number, pago: { monto: number; metodo?: string; referencia?: string; comprobante?: string }) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [q] = await db.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  if (!q) throw new Error("El encargo no existe");
  if (q.status === "cancelled") throw new Error("El encargo está cancelado");
  const monto = Math.round(pago.monto * 100) / 100;
  if (!(monto > 0)) throw new Error("El pago debe ser mayor que cero");

  let orderId = q.orderId as number | null;
  if (!orderId) {
    const total = num(q.total);
    if (monto > total + 0.01) throw new Error(`Ese pago supera el total del encargo ($${total.toFixed(2)})`);
    const orderNumber = `IW-${Date.now()}`;
    await db.insert(orders).values({
      orderNumber,
      customerName: q.customerName || "Cliente",
      customerEmail: q.customerEmail ?? "",
      customerPhone: q.customerPhone ?? "",
      shippingAddress: { street: "", city: "", state: "", country: "", zip: "" },
      subtotal: String(q.subtotal), total: String(q.total),
      status: "pending", paymentStatus: "pending", amountPaid: "0",
      notes: `Encargo ${q.quoteNumber}: ${q.title}`,
    } as any);
    const [nuevo] = await db.select({ id: orders.id }).from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
    if (!nuevo) throw new Error("No se pudo crear el pedido del encargo");
    // Solo uno se queda con el encargo, aunque se registren dos pagos a la vez
    const [res] = await db.update(quotes).set({ orderId: nuevo.id }).where(and(eq(quotes.id, quoteId), isNull(quotes.orderId))) as any;
    if (!(res?.affectedRows ?? res?.rowsAffected)) {
      await db.delete(orders).where(eq(orders.id, nuevo.id));
      const [otra] = await db.select({ orderId: quotes.orderId }).from(quotes).where(eq(quotes.id, quoteId)).limit(1);
      orderId = otra?.orderId ?? null;
      if (!orderId) throw new Error("No se pudo registrar el pago. Inténtalo de nuevo.");
    } else {
      orderId = nuevo.id;
      const lineas = Array.isArray(q.items) ? q.items : (() => { try { return JSON.parse(String(q.items ?? "[]")); } catch { return []; } })();
      for (const l of lineas as { concepto: string; cantidad: number; precio: string }[]) {
        await db.insert(orderItems).values({ orderId, productName: String(l.concepto).slice(0, 250), quantity: Number(l.cantidad) || 1, price: String(l.precio) } as any);
      }
    }
  }
  const r = await crearAbono({ orderId, amount: monto, method: pago.metodo, reference: pago.referencia, receiptUrl: pago.comprobante, source: "admin", autoAprobar: true }) as any;
  if (!r.completo) await db.update(quotes).set({ status: "partial" }).where(eq(quotes.id, quoteId));
  return { pagado: r.pagado as number, total: r.total as number, saldo: r.saldo as number, completo: Boolean(r.completo) };
}

/** Mueve el encargo de etapa: es el estado de su pedido */
export async function cambiarEtapaEncargo(quoteId: number, etapa: EtapaManual) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [q] = await db.select({ orderId: quotes.orderId, status: quotes.status }).from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  if (!q) throw new Error("El encargo no existe");
  if (!q.orderId) throw new Error("Primero registra un pago: con el primero se crea el pedido del encargo");
  await updateOrderStatus(q.orderId, A_PEDIDO[etapa]);
  return { ok: true };
}

export async function cambiarEntregaEncargo(quoteId: number, fecha: string | null) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  await db.execute(sql`UPDATE quotes SET entregaEstimada = ${fecha} WHERE id = ${quoteId}`);
  return { ok: true };
}


// ─── Solicitudes desde la tienda ─────────────────────────────────────────────
/**
 * Alguien pide un encargo desde la tienda (/encargo): qué quiere, sus datos y
 * fotos de referencia. Llega al panel como «solicitud» (sin precio). El equipo
 * le pone precio y el encargo sigue como cualquier otro.
 *
 * Si no tiene cuenta, se le crea una con su correo, solo si aceptó. No se le
 * abre la sesión: se le manda un enlace al correo para entrar. Así nadie entra
 * a una cuenta con solo escribir un correo ajeno.
 */
const IMAGENES = { "image/jpeg": [0xff, 0xd8, 0xff], "image/png": [0x89, 0x50, 0x4e, 0x47], "image/webp": [0x52, 0x49, 0x46, 0x46] } as Record<string, number[]>;
const MAX_FOTO = 6 * 1024 * 1024;

export async function solicitarEncargo(input: {
  nombre: string; correo: string; telefono: string; titulo: string; detalles?: string;
  fotos?: { tipo: string; base64: string }[]; acepta: boolean;
}, usuario: { id: number; email: string | null; name: string | null } | null, origen: string) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const correo = (usuario?.email || input.correo).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new Error("Escribe un correo válido");

  // Cuenta: la de quien ya entró, una que ya existe con ese correo, o una nueva si aceptó
  let cuentaNueva = false, cuentaExistente = false;
  if (!usuario) {
    const [ya] = await db.select({ id: users.id }).from(users).where(eq(users.email, correo)).limit(1);
    if (ya) cuentaExistente = true;
    else {
      if (!input.acepta) throw new Error("Para recibir tu solicitud necesitamos crear tu cuenta con ese correo. Marca la casilla para aceptarlo.");
      await upsertUser({ openId: `magic:${correo}`, email: correo, name: input.nombre.trim().slice(0, 100), loginMethod: "magic_link", role: "user", lastSignedIn: new Date() } as any);
      cuentaNueva = true;
    }
  }

  // Fotos de referencia: solo imágenes, comprobadas por su contenido
  const fotos: string[] = [];
  const lista = (input.fotos ?? []).slice(0, 4);
  for (let i = 0; i < lista.length; i++) {
    const f = lista[i];
    const firma = IMAGENES[f.tipo];
    const buf = Buffer.from(f.base64, "base64");
    if (!firma || buf.length > MAX_FOTO || !firma.every((b, k) => buf[k] === b)) throw new Error(`La foto ${i + 1} no es una imagen JPG, PNG o WebP de hasta 6 MB`);
    const ext = f.tipo === "image/png" ? "png" : f.tipo === "image/webp" ? "webp" : "jpg";
    const { url } = await storagePut(`solicitudes/${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`, buf, f.tipo);
    fotos.push(url);
  }

  const cot = await createQuote({
    customerName: input.nombre.trim(), customerEmail: correo, customerPhone: input.telefono.trim(),
    title: input.titulo.trim(), description: input.detalles?.trim() || undefined, referenceImages: fotos,
    items: [{ concepto: input.titulo.trim(), cantidad: 1, precio: "0.00" }],
  });
  if (!cot) throw new Error("No se pudo guardar la solicitud");
  await db.execute(sql`UPDATE quotes SET status = 'draft', origen = 'web' WHERE id = ${cot.id}`);

  // Aviso al equipo (campanita, push y correo)
  await insertAdminNotification({ type: "new_order", title: "Nueva solicitud de encargo", body: `${input.nombre.trim()} quiere: ${input.titulo.trim()}`.slice(0, 480) }).catch(() => {});

  // Correo al cliente: lo recibimos y, si hace falta, su enlace para entrar
  let enlace = "";
  if (!usuario) {
    const token = randomBytes(32).toString("hex");
    await createAuthToken({ token, email: correo, type: "magic_link", expiresAt: new Date(Date.now() + 7 * 86400000) });
    enlace = `${origen}/api/auth/verify?token=${token}`;
  }
  const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  void sendEmail(correo, `Recibimos tu solicitud de encargo · ${cot.quoteNumber}`, `
    <h1>¡Recibimos tu solicitud!</h1>
    <p>Hola ${esc(input.nombre.trim())}, ya tenemos tu pedido de <strong>${esc(input.titulo.trim())}</strong>. Lo revisamos y te enviamos el precio por WhatsApp o por este correo.</p>
    <div class="order-box"><p><strong>Solicitud:</strong> ${cot.quoteNumber}</p></div>
    ${cuentaNueva ? `<p>Creamos tu cuenta de Isekai World con este correo, como aceptaste. Desde ella sigues tu encargo.</p>` : ""}
    ${enlace ? `<div style="text-align:center"><a href="${enlace}" class="btn">Entrar a mi cuenta →</a></div><p style="font-size:12px;color:#888">El enlace sirve durante 7 días. Si no fuiste tú, ignora este correo.</p>`
      : `<div style="text-align:center"><a href="${enlaceTienda("/account?tab=encargos")}" class="btn">Ver mis encargos →</a></div>`}
  `, "Ya tenemos tu solicitud; te enviamos el precio pronto").catch(() => {});

  return { numero: cot.quoteNumber, cuentaNueva, cuentaExistente };
}

/** El equipo le pone precio a una solicitud: queda lista para cobrar y, si se pide, se le avisa por correo */
export async function ponerPrecioSolicitud(id: number, d: { total: number; inicialPct?: number; entregaEstimada?: string | null; nota?: string; avisar?: boolean; diasVigencia?: number }) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [q] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
  if (!q) throw new Error("La solicitud no existe");
  if (q.status !== "draft") throw new Error("Esta solicitud ya tiene precio");
  if (!(d.total > 0)) throw new Error("Escribe el precio");
  const pct = Math.min(100, Math.max(1, Math.round(d.inicialPct ?? 50)));
  const total = Math.round(d.total * 100) / 100;
  const inicial = Math.round(total * pct) / 100;
  const vence = new Date(Date.now() + (d.diasVigencia ?? 15) * 86400000);
  await db.update(quotes).set({
    items: [{ concepto: q.title, cantidad: 1, precio: total.toFixed(2) }] as any,
    subtotal: total.toFixed(2), total: total.toFixed(2),
    depositPercent: pct, depositAmount: pct < 100 ? inicial.toFixed(2) : null,
    status: "sent", expiresAt: vence,
    ...(d.nota?.trim() ? { notes: d.nota.trim() } : {}),
  } as any).where(eq(quotes.id, id));
  if (d.entregaEstimada) await db.execute(sql`UPDATE quotes SET entregaEstimada = ${d.entregaEstimada} WHERE id = ${id}`);
  let avisado = false;
  if (d.avisar && q.customerEmail) {
    avisado = await notifyQuoteReady(q.customerEmail, q.customerName ?? "", { quoteNumber: q.quoteNumber, title: q.title, total: total.toFixed(2), token: q.token, depositPercent: pct, expiresAt: vence }).catch(() => false);
  }
  return { ok: true, token: q.token, avisado };
}

/** Los encargos de quien entró (por su correo), para «Mi cuenta» */
export async function misEncargos(correo: string | null) {
  if (!correo) return [];
  const todos = await listarEncargos();
  const mio = correo.trim().toLowerCase();
  return todos.filter((e: any) => (e.customerEmail ?? "").trim().toLowerCase() === mio).slice(0, 30).map((e: any) => ({
    id: e.id as number, numero: e.quoteNumber as string, titulo: e.title as string, etapa: e.etapa as Etapa,
    total: e.total as number, pagado: e.pagado as number, saldo: e.saldo as number, entrega: (e.entrega ?? null) as string | null,
    // El enlace de pago solo cuando ya tiene precio y no está cerrado
    token: e.etapa === "solicitud" || e.etapa === "cerrado" ? null : (e.token as string),
    creado: e.createdAt,
  }));
}
