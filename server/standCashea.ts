import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { conCandado } from "./candado";
import { RECARGO_CASHEA_PCT, precioCashea } from "../shared/payment";
import { numeroWhatsapp } from "../shared/stands";
import { TIPOS_STAND, anularReserva, avisarCambio, registrarPagoAdmin, type TipoStand } from "./stands";

/**
 * Cashea por WhatsApp, atendido a mano.
 *
 *  1. La tienda elige Cashea en /stands (o en su página de saldo). Queda una
 *     solicitud anotada y se le abre WhatsApp con el mensaje ya escrito.
 *  2. El administrador le envía su enlace de Cashea por el chat.
 *  3. Cuando paga, el administrador toca «Pagó con Cashea»: se registra lo que
 *     faltaba y el stand queda pagado, con su factura y su acceso a la
 *     boletería, igual que cualquier otro.
 *
 * Una solicitud no toma la mesa: igual que con los demás pagos, la mesa es de
 * quien paga primero.
 */
const filas = <T>(r: unknown): T[] => ((r as [T[]])?.[0] ?? []) as T[];
const CLAVE = "stands_whatsapp";

async function base() {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  return db;
}

/** El WhatsApp de ventas, listo para wa.me; vacío si no se ha configurado */
export async function whatsappDeVentas(): Promise<string> {
  const db = await getDb();
  if (!db) return "";
  const [f] = filas<{ value: string }>(await db.execute(sql`SELECT value FROM siteSettings WHERE \`key\` = ${CLAVE} LIMIT 1`));
  return numeroWhatsapp(f?.value ?? "");
}

export async function guardarWhatsapp(texto: string) {
  const numero = numeroWhatsapp(texto);
  if (texto.trim() && !numero) throw new Error("Escribe el número completo, con el código del país. Por ejemplo +58 414 1234567");
  await (await import("./db")).upsertSetting(CLAVE, numero);
  avisarCambio();
  return { ok: true, numero };
}

const enlaceWa = (numero: string, texto: string) => `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;

async function numeroOError() {
  const n = await whatsappDeVentas();
  if (!n) throw new Error("El pago con Cashea no está disponible ahora. Escríbenos a ventas@isekaiworld.co.");
  return n;
}

/** Desde la página de venta: deja la solicitud y devuelve el enlace de WhatsApp */
export async function pedirCasheaNueva(d: { standId: number; negocio: string; contacto: string; email: string; whatsapp: string; rif?: string }) {
  const numero = await numeroOError();
  const db = await base();
  return conCandado(`cashea-nueva:${d.standId}:${d.email}`, async () => {
    const [stand] = filas<{ id: number; numero: string; tipo: TipoStand; estado: string }>(
      await db.execute(sql`SELECT id, numero, tipo, estado FROM festStands WHERE id = ${d.standId} LIMIT 1`));
    if (!stand) throw new Error("Ese stand no existe");
    if (stand.estado !== "libre") throw new Error(`El stand ${stand.numero} ya fue reservado. Elige otro, por favor.`);
    const t = TIPOS_STAND[stand.tipo];
    // Quien repite el intento sigue con su misma solicitud
    const [previa] = filas<{ id: number }>(await db.execute(sql`SELECT r.id FROM festStandReservas r
      WHERE r.standId = ${stand.id} AND r.email = ${d.email} AND r.modalidad = 'cashea' AND r.estado = 'pendiente'
        AND NOT EXISTS (SELECT 1 FROM festStandPagos p WHERE p.reservaId = r.id) ORDER BY r.id DESC LIMIT 1`));
    if (previa) {
      await db.execute(sql`UPDATE festStandReservas SET negocio = ${d.negocio}, contacto = ${d.contacto}, whatsapp = ${d.whatsapp},
        rif = ${d.rif ?? null}, casheaPedidaEn = COALESCE(casheaPedidaEn, NOW()) WHERE id = ${previa.id}`);
    } else {
      const res = await db.execute(sql`INSERT INTO festStandReservas
        (standId, tipo, precio, negocio, contacto, email, whatsapp, rif, modalidad, casheaPedidaEn)
        VALUES (${stand.id}, ${stand.tipo}, ${t.precio}, ${d.negocio}, ${d.contacto}, ${d.email}, ${d.whatsapp}, ${d.rif ?? null}, 'cashea', NOW())`);
      const { avisarAdmin } = await import("./standSaldo");
      await avisarAdmin(`💬 Cashea · stand ${stand.numero} · ${d.negocio}`, `Quiere pagar con Cashea. Escríbele a ${d.whatsapp} y envíale su enlace.`, `cashea-${(res as any)?.[0]?.insertId}`);
    }
    avisarCambio();
    return {
      numero: stand.numero, tipo: t.nombre,
      enlace: enlaceWa(numero, `Hola, quiero pagar con Cashea el stand ${stand.numero} (${t.nombre}) del Isekai World Fest.\nTienda: ${d.negocio}\nContacto: ${d.contacto}\nPrecio con Cashea: $${precioCashea(t.precio)}`),
    };
  });
}

/** Desde la página de saldo: una tienda que ya apartó quiere pagar el resto con Cashea */
export async function pedirCasheaSaldo(clave: string) {
  const { estadoSaldo, reservaDeClave, avisarAdmin } = await import("./standSaldo");
  const e = await estadoSaldo(clave);
  if (!e.casheaWhatsapp.disponible) throw new Error("Ahora mismo no se puede pagar este saldo con Cashea.");
  const numero = await numeroOError();
  const id = reservaDeClave(clave)!;
  const db = await base();
  await db.execute(sql`UPDATE festStandReservas SET casheaPedidaEn = COALESCE(casheaPedidaEn, NOW()) WHERE id = ${id}`);
  if (!e.casheaWhatsapp.pedida) {
    await avisarAdmin(`💬 Cashea · stand ${e.numero} · ${e.negocio}`, `Quiere pagar con Cashea los $${e.saldo.toFixed(2)} que le faltan. Envíale su enlace por WhatsApp.`, `cashea-${id}`);
    avisarCambio();
  }
  return { enlace: enlaceWa(numero, `Hola, quiero pagar con Cashea el saldo de mi stand ${e.numero} (${e.plan}) del Isekai World Fest.\nTienda: ${e.negocio}\nMe falta: $${e.saldo.toFixed(2)} (más ${RECARGO_CASHEA_PCT} % con Cashea)`) };
}

/**
 * La tienda ya pagó con Cashea: se registra lo que faltaba y el stand queda
 * pagado. Un segundo toque no cobra dos veces, porque ya no queda saldo.
 */
export async function pagoCashea(reservaId: number, orden: string) {
  return conCandado(`stand-cashea:${reservaId}`, async () => {
    const db = await base();
    const [r] = filas<any>(await db.execute(sql`SELECT * FROM festStandReservas WHERE id = ${reservaId} LIMIT 1`));
    if (!r) throw new Error("Reserva no encontrada");
    if (r.estado === "pagado") throw new Error("Este stand ya está pagado por completo");
    if (r.estado === "rechazada") throw new Error("Esta reserva está anulada");
    const [{ n }] = filas<{ n: number }>(await db.execute(sql`SELECT COUNT(*) AS n FROM festStandPagos WHERE reservaId = ${reservaId} AND estado = 'pendiente'`));
    if (Number(n) > 0) throw new Error("Esta tienda tiene un pago por revisar. Apruébalo o recházalo primero, para no contarlo dos veces.");
    const falta = Math.round((Number(r.precio) - Number(r.pagado)) * 100) / 100;
    return registrarPagoAdmin(reservaId, falta, "cashea", orden ? `Cashea · orden ${orden}` : "Cashea");
  });
}

/** La tienda al final no pagó con Cashea: sale de la lista. Si ya había apartado, conserva su reserva */
export async function descartarCashea(reservaId: number) {
  const db = await base();
  const [r] = filas<{ estado: string }>(await db.execute(sql`SELECT estado FROM festStandReservas WHERE id = ${reservaId} LIMIT 1`));
  if (!r) throw new Error("Reserva no encontrada");
  if (r.estado === "pendiente") return anularReserva(reservaId);
  await db.execute(sql`UPDATE festStandReservas SET casheaPedidaEn = NULL WHERE id = ${reservaId}`);
  avisarCambio();
  return { ok: true };
}
