import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

/**
 * App del Level Pass: «mis boletos» contra una base de datos REAL.
 * Solo corre si existe TEST_DATABASE_URL (una base de pruebas, NUNCA la de producción).
 */
const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("misBoletos (base de datos real)", () => {
  let db: any;
  let lp: typeof import("./levelPass");
  const marca = `lp${Date.now()}`;
  const correo = `${marca}@prueba.test`;
  let eventId = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    const m = await import("./db");
    lp = await import("./levelPass");
    db = await m.getDb();
    await (await import("./boletosOnline")).asegurarTablasBoletosOnline(db);
    // «Hoy» en Caracas, no en UTC: entre las 8 p. m. y la medianoche son días distintos
    await db.execute(sql`INSERT INTO events (name, startDate, endDate, location, active, createdAt) VALUES (${marca}, DATE(UTC_TIMESTAMP() - INTERVAL 4 HOUR), DATE(UTC_TIMESTAMP() - INTERVAL 4 HOUR) + INTERVAL 1 DAY, 'Maracaibo', 0, NOW())`);
    const [[ev]] = await db.execute(sql`SELECT id FROM events WHERE name = ${marca}`);
    eventId = ev.id;
    await db.execute(sql`INSERT INTO ticketTypes (eventId, name, priceUsd, days, active, sortOrder, esVip, bonos, archivado) VALUES (${eventId}, 'General', 15, 2, 1, 0, 0, 0, 0)`);
    const [[tipo]] = await db.execute(sql`SELECT id FROM ticketTypes WHERE eventId = ${eventId}`);
    const boleto = (sufijo: string, estado: string, email: string, nombre: string) =>
      db.execute(sql`INSERT INTO eventTickets (eventId, token, code, status, ticketTypeId, buyerName, buyerLastName, buyerEmail, createdAt)
        VALUES (${eventId}, ${`${marca}${sufijo}tokentokentoken`}, ${`T${marca.slice(-6)}${sufijo}`}, ${estado}, ${tipo.id}, ${nombre}, 'Prueba', ${email}, NOW())`);
    await boleto("A", "sold", correo, "Ana");
    await boleto("B", "sold", correo, "Luis");
    await boleto("C", "void", correo, "Ana");
    await boleto("D", "sold", `otro-${correo}`, "Otro");
    await boleto("E", "blank", correo, "Nadie");
    await db.execute(sql`INSERT INTO festBoletoOrdenes (clave, eventId, ticketTypeId, tipoNombre, cantidad, monto, nombre, apellido, telefono, email, metodo, estado)
      VALUES (${`O-${marca}`}, ${eventId}, ${tipo.id}, 'General', 2, 30, 'Ana', 'Prueba', '04140000000', ${correo}, 'pago_movil', 'pendiente')`);
  });

  afterAll(async () => {
    if (!db || !eventId) return;
    await db.execute(sql`DELETE FROM festBoletoOrdenes WHERE eventId = ${eventId}`);
    await db.execute(sql`DELETE FROM eventTickets WHERE eventId = ${eventId}`);
    await db.execute(sql`DELETE FROM ticketTypes WHERE eventId = ${eventId}`);
    await db.execute(sql`DELETE FROM events WHERE id = ${eventId}`);
  });

  it("trae solo los boletos vendidos o anulados de ese correo, y su compra pendiente", async () => {
    const r = await lp.misBoletos(correo.toUpperCase());
    const nombres = r.boletos.map(b => b.nombre).sort();
    expect(nombres).toEqual(["Ana Prueba", "Ana Prueba", "Luis Prueba"]);
    expect(r.boletos.filter(b => b.anulado)).toHaveLength(1);
    expect(r.boletos.every(b => b.rango === "E" && b.xpTotal === 0)).toBe(true);
    // El evento es hoy: el pase está activo (salvo el anulado)
    expect(r.boletos.filter(b => b.pasActivo)).toHaveLength(2);
    expect(r.ordenes).toEqual([expect.objectContaining({ clave: `O-${marca}`, cantidad: 2, estado: "pendiente" })]);
  });

  it("sin correo no devuelve nada", async () => {
    expect(await lp.misBoletos("")).toEqual({ boletos: [], ordenes: [] });
  });
});
