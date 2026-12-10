import { and, eq, isNull, sql } from "drizzle-orm";
import { orderItems, orders, quotes } from "../drizzle/schema";
import { crearAbono, createQuote, getDb, updateOrderStatus } from "./db";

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

export type Etapa = "por_cobrar" | "por_producir" | "produccion" | "listo" | "entregado" | "cerrado";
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
  } catch (e) {
    console.error("[Encargos] No se pudo preparar la columna de entrega:", e);
  }
}

function etapaDe(estadoCot: string, estadoPedido: string | null, pagado: number): Etapa {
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
      etapa: etapaDe(vencida ? "expired" : r.status, r.pedidoEstado ?? null, pagado),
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
