import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async () => true) }));

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("comisiones sin acreditar: dice por qué", () => {
  let db: any; let d: typeof import("./db");
  const m = `com${Date.now()}`;
  const filas = async (q: any) => ((await db.execute(q)) as any)[0];
  let cosplayer = 0, guildUser = 0;
  // Pagado y con su cobro anotado: sin él, la comisión se retiene
  const pedido = async (num: string, email: string, ref: number) => {
    const [r] = await db.execute(sql`INSERT INTO orders (orderNumber, customerName, customerEmail, status, paymentStatus, total, subtotal, amountPaid, referralCosplayerId)
      VALUES (${num}, ${`Cliente ${m}`}, ${email}, 'pending', 'approved', 100, 100, 100, ${ref})`);
    await db.execute(sql`INSERT INTO orderPayments (orderId, amount, status, source) VALUES (${r.insertId}, 100, 'approved', 'admin')`);
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    d = await import("./db");
    db = await d.getDb();
    await (await import("./cobros.fixture")).abrirCobrosDePrueba();
    await db.execute(sql`INSERT INTO cosplayers (applicationId, artisticName, tier, username, referralCode, isActive, cashBalance) VALUES (0, ${`Ref ${m}`}, 'bronce', ${m}, ${`ISK-${m.toUpperCase()}`}, 1, 0)`);
    cosplayer = (await filas(sql`SELECT id FROM cosplayers WHERE username = ${m}`))[0].id;
    await db.execute(sql`INSERT INTO users (openId, email, name, role) VALUES (${`o-${m}`}, ${`cos@${m}.test`}, 'Cos', 'user')`);
    guildUser = (await filas(sql`SELECT id FROM users WHERE openId = ${`o-${m}`}`))[0].id;
    await db.execute(sql`INSERT INTO cosplayers (applicationId, userId, artisticName, tier, username, referralCode, isActive, cashBalance) VALUES (0, ${guildUser}, ${`Comprador ${m}`}, 'bronce', ${`${m}b`}, ${`ISK-${m.toUpperCase()}B`}, 1, 0)`);
    await pedido(`ISK-${m}-OK`, `cliente@${m}.test`, cosplayer);
    await pedido(`ISK-${m}-GUILD`, `cos@${m}.test`, cosplayer);
  });
  afterAll(async () => {
    if (!db) return;
    await db.execute(sql`DELETE FROM cosplayTicketLedger WHERE description LIKE ${`%${m}%`}`);
    await db.execute(sql`DELETE FROM orderPayments WHERE orderId IN (SELECT id FROM orders WHERE orderNumber LIKE ${`ISK-${m}%`})`);
    await db.execute(sql`DELETE FROM orders WHERE orderNumber LIKE ${`ISK-${m}%`}`);
    await db.execute(sql`DELETE FROM cosplayers WHERE username LIKE ${`${m}%`}`);
    await db.execute(sql`DELETE FROM users WHERE openId = ${`o-${m}`}`);
  });

  it("la lista explica la que no se paga; «Acreditar» paga la otra y dice por qué no la primera", async () => {
    const mias = (r: any) => r.pendientes.filter((x: any) => x.orderNumber.includes(m));
    const antes = mias(await d.revisarComisiones(true));
    expect(antes.find((x: any) => x.orderNumber.endsWith("-OK")).motivo).toBeNull();
    expect(antes.find((x: any) => x.orderNumber.endsWith("-GUILD")).motivo).toMatch(/del Guild/);

    const r = await d.revisarComisiones(false);
    expect(r.pagadas).toBeGreaterThanOrEqual(1);
    expect(r.noPagadas.find(x => x.orderNumber.endsWith("-GUILD"))?.motivo).toMatch(/del Guild/);
    const [c] = await filas(sql`SELECT cashBalance FROM cosplayers WHERE id = ${cosplayer}`);
    expect(Number(c.cashBalance)).toBeGreaterThan(0);

    const despues = mias(await d.revisarComisiones(true));
    expect(despues.map((x: any) => x.orderNumber)).toEqual([`ISK-${m}-GUILD`]);
  });

  it("quitar de la lista solo deja quitar las que no se pagan", async () => {
    await pedido(`ISK-${m}-OK2`, `otro@${m}.test`, cosplayer);
    await expect(d.descartarComision(`ISK-${m}-OK2`, "del_guild")).rejects.toThrow(/sí corresponde/);
    await d.descartarComision(`ISK-${m}-GUILD`, "del_guild");
    // Queda escrito que se descartó, y el pedido conserva de quién era el código
    const [o] = await filas(sql`SELECT o.referralCosplayerId AS ref, c.estado, c.motivo FROM orders o JOIN comisionesPedido c ON c.orderId = o.id WHERE o.orderNumber = ${`ISK-${m}-GUILD`}`);
    expect(o).toEqual({ ref: cosplayer, estado: "descartada", motivo: "del_guild" });
    const quedan = (await d.revisarComisiones(true)).pendientes.filter((x: any) => x.orderNumber.includes(m)).map((x: any) => x.orderNumber);
    expect(quedan).toEqual([`ISK-${m}-OK2`]);
  });
});
