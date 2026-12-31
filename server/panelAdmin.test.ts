import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { vi } from "vitest";

vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async () => true) }));

/**
 * Panel: los contadores dicen lo mismo que la bandeja «Por atender», y nadie
 * deja al panel sin administradores. Solo corre con TEST_DATABASE_URL.
 */
const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("panel de administración (base de datos real)", () => {
  let db: any; let m: typeof import("./db");
  const marca = `pa${Date.now()}`;
  const ids: number[] = [];
  let yo = 0, otro = 0;
  const filas = async (q: any) => ((await db.execute(q)) as any)[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    m = await import("./db");
    db = await m.getDb();
  });
  afterAll(async () => {
    if (!db) return;
    if (ids.length) {
      await db.execute(sql`DELETE FROM orderPayments WHERE orderId IN (${sql.join(ids, sql`, `)})`);
      await db.execute(sql`DELETE FROM orderItems WHERE orderId IN (${sql.join(ids, sql`, `)})`);
      await db.execute(sql`DELETE FROM orders WHERE id IN (${sql.join(ids, sql`, `)})`);
    }
    await db.execute(sql`DELETE FROM users WHERE openId LIKE ${`${marca}%`}`);
  });

  const pedido = async (sufijo: string, status: string, pago: string, extra: { archived?: boolean; kit?: boolean } = {}) => {
    const numero = `${extra.kit ? "IW-KIT-" : "IW-"}${marca}-${sufijo}`;
    await db.execute(sql`INSERT INTO orders (orderNumber, customerName, customerEmail, status, paymentStatus, total, subtotal, archived)
      VALUES (${numero}, 'Cliente', 'c@x.test', ${status}, ${pago}, 10, 10, ${extra.archived ? 1 : 0})`);
    const [f] = await filas(sql`SELECT id FROM orders WHERE orderNumber = ${numero}`);
    ids.push(f.id);
    return f.id as number;
  };

  it("los contadores cuentan solo lo que espera al equipo", async () => {
    const antes = await m.resumenPendientesPedidos();
    await pedido("espera", "pending", "pending");              // el cliente no ha pagado: no es trabajo del equipo
    await pedido("comp", "pending", "verifying");             // comprobante por revisar
    await pedido("pagado", "pending", "approved");            // pagado, por preparar
    await pedido("prep", "preparing", "approved");            // ya en preparación
    await pedido("kit", "pending", "verifying", { kit: true }); // los kits van aparte
    await pedido("arch", "pending", "verifying", { archived: true });
    const abono = await pedido("abono", "preparing", "partial");
    await db.execute(sql`INSERT INTO orderPayments (orderId, amount, method, status, source) VALUES (${abono}, 5, 'zelle', 'pending', 'cliente')`);
    const r = await m.resumenPendientesPedidos();
    expect(r.pagos - antes.pagos).toBe(2);    // el comprobante y el abono
    expect(r.empezar - antes.empezar).toBe(1); // solo el pagado sin empezar
  });

  it("nadie se quita su propio acceso ni deja el panel sin administradores", async () => {
    await db.execute(sql`INSERT INTO users (openId, email, name, role, loginMethod) VALUES (${`${marca}-a`}, ${`${marca}a@x.test`}, 'A', 'admin', 'email'), (${`${marca}-b`}, ${`${marca}b@x.test`}, 'B', 'user', 'email')`);
    yo = (await filas(sql`SELECT id FROM users WHERE openId = ${`${marca}-a`}`))[0].id;
    otro = (await filas(sql`SELECT id FROM users WHERE openId = ${`${marca}-b`}`))[0].id;
    await expect(m.updateUserRole(yo, "user", yo)).rejects.toThrow(/propio acceso/);
    await expect(m.deleteUser(yo, yo)).rejects.toThrow(/propia cuenta/);
    await m.updateUserRole(otro, "admin", yo);
    expect((await filas(sql`SELECT role FROM users WHERE id = ${otro}`))[0].role).toBe("admin");
    await m.updateUserRole(otro, "user", yo);
    expect((await filas(sql`SELECT role FROM users WHERE id = ${otro}`))[0].role).toBe("user");
  });

  it("si es el único administrador, no se le puede quitar el acceso ni borrar", async () => {
    // Base de pruebas aislada: se deja temporalmente a «yo» como único admin
    const otrosAdmins = (await filas(sql`SELECT id FROM users WHERE role = 'admin' AND id <> ${yo}`)).map((f: any) => f.id);
    if (otrosAdmins.length) await db.execute(sql`UPDATE users SET role = 'user' WHERE id IN (${sql.join(otrosAdmins, sql`, `)})`);
    try {
      await expect(m.updateUserRole(yo, "user", otro)).rejects.toThrow(/único administrador/);
      await expect(m.deleteUser(yo, otro)).rejects.toThrow(/único administrador/);
    } finally {
      if (otrosAdmins.length) await db.execute(sql`UPDATE users SET role = 'admin' WHERE id IN (${sql.join(otrosAdmins, sql`, `)})`);
    }
  });

  it("pedido a mano: el total sale de los artículos y el abono queda registrado", async () => {
    const { appRouter } = await import("./routers");
    const admin = appRouter.createCaller({ req: { headers: {}, socket: {} } as any, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user: { id: 1, role: "admin", email: "a@x.test", openId: "a" } } as any);
    await (await import("./cobros.fixture")).abrirCobrosDePrueba();
    const base = { clave: `${marca}-venta`, customerName: "Cliente Manual", customerEmail: `${marca}@x.test`, items: [{ productName: "Figura", quantity: 2, price: "30.00" }, { productName: "Llavero", quantity: 1, price: "5.00" }] };
    await expect(admin.orders.createManual({ ...base, total: "1.00", paymentStatus: "partial", amountPaid: "65" })).rejects.toThrow(/menor que el total/);
    const r = await admin.orders.createManual({ ...base, total: "1.00", paymentStatus: "partial", amountPaid: "20", paymentMethod: "zelle" });
    const [o] = await filas(sql`SELECT id, total, amountPaid, paymentStatus FROM orders WHERE orderNumber = ${r.orderNumber}`);
    ids.push(o.id);
    expect(Number(o.total)).toBe(65);            // 2 × 30 + 5, no el «1.00» que mandó el navegador
    expect(Number(o.amountPaid)).toBe(20);
    const [pago] = await filas(sql`SELECT amount, method, status, source FROM orderPayments WHERE orderId = ${o.id}`);
    expect(pago).toMatchObject({ method: "zelle", status: "approved", source: "admin" });
    expect(Number(pago.amount)).toBe(20);
    await expect(admin.orders.createManual({ ...base, items: [], total: "0" })).rejects.toThrow(/al menos un artículo/);
  });
});
