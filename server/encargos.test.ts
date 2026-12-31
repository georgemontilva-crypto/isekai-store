import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

/**
 * Encargos cobrados por partes. Solo corre con TEST_DATABASE_URL.
 */
vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async () => true) }));

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("encargos (base de datos real)", () => {
  let db: any; let e: typeof import("./encargos");
  const marca = `enc${Date.now()}`;
  const filas = async (q: any) => ((await db.execute(q)) as any)[0];
  const encargo = async (id: number) => (await e.listarEncargos()).find((x: any) => x.id === id)!;
  let cosplayerId = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    e = await import("./encargos");
    db = await (await import("./db")).getDb();
    await e.asegurarColumnasEncargos();
    await (await import("./cobros.fixture")).abrirCobrosDePrueba();
    await db.execute(sql`INSERT INTO cosplayers (applicationId, artisticName, tier, username, referralCode, isActive, cashBalance) VALUES (0, ${`Ref ${marca}`}, 'bronce', ${marca}, ${`ISK-${marca.toUpperCase()}`}, 1, 0)`);
    cosplayerId = (await filas(sql`SELECT id FROM cosplayers WHERE username = ${marca}`))[0].id;
  });

  afterAll(async () => {
    if (!db) return;
    const ids = (await filas(sql`SELECT id FROM orders WHERE customerName LIKE ${`%${marca}%`}`)).map((f: any) => f.id);
    if (ids.length) {
      for (const t of ["orderPayments", "orderItems"]) await db.execute(sql`DELETE FROM ${sql.raw(t)} WHERE orderId IN (${sql.join(ids, sql`, `)})`);
      await db.execute(sql`DELETE FROM orders WHERE id IN (${sql.join(ids, sql`, `)})`);
    }
    await db.execute(sql`DELETE FROM quotes WHERE customerName LIKE ${`%${marca}%`}`);
    await db.execute(sql`DELETE FROM cosplayTicketLedger WHERE cosplayerId = ${cosplayerId}`);
    await db.execute(sql`DELETE FROM cosplayers WHERE id = ${cosplayerId}`);
  });

  it("mitad y mitad: cada pago queda anotado, el estado y lo que falta se actualizan solos", async () => {
    const { resumenPendientesPedidos } = await import("./db");
    const antes = await resumenPendientesPedidos();
    const c = await e.crearEncargo({ customerName: `Ana ${marca}`, customerPhone: "04141234567", title: "Casco de Mandaloriano", total: 80, entregaEstimada: "2026-12-24" });
    let x = await encargo(c.id);
    expect(x).toMatchObject({ etapa: "por_cobrar", total: 80, pagado: 0, saldo: 80 });
    expect(x.entrega).toBe("2026-12-24");
    expect(Number(x.depositAmount)).toBe(40); // 50 % por defecto

    // Producción sin pedido todavía: se pide registrar un pago primero
    await expect(e.cambiarEtapaEncargo(c.id, "produccion")).rejects.toThrow(/Primero registra un pago/);
    await expect(e.registrarPagoEncargo(c.id, { clave: `${marca}-1`, monto: 81 })).rejects.toThrow(/supera el total/);

    const p1 = await e.registrarPagoEncargo(c.id, { clave: `${marca}-2`, monto: 40, metodo: "zelle", referencia: "ZL-1" });
    expect(p1).toMatchObject({ pagado: 40, saldo: 40, completo: false });
    x = await encargo(c.id);
    expect(x).toMatchObject({ etapa: "por_producir", pagado: 40, saldo: 40, status: "partial" });
    expect(x.orderId).toBeTruthy();
    // Aparece en Inicio como encargo por producir, no como pedido por preparar
    const ahora = await resumenPendientesPedidos();
    expect(ahora.encargos - antes.encargos).toBe(1);
    expect(ahora.empezar - antes.empezar).toBe(0);

    await e.cambiarEtapaEncargo(c.id, "produccion");
    expect((await encargo(c.id)).etapa).toBe("produccion");
    await expect(e.registrarPagoEncargo(c.id, { clave: `${marca}-3`, monto: 41 })).rejects.toThrow(/supera el saldo/);

    const p2 = await e.registrarPagoEncargo(c.id, { clave: `${marca}-4`, monto: 40, metodo: "pago_movil" });
    expect(p2).toMatchObject({ saldo: 0, completo: true });
    await e.cambiarEtapaEncargo(c.id, "listo");
    x = await encargo(c.id);
    expect(x).toMatchObject({ etapa: "listo", status: "paid", saldo: 0 });
    await e.cambiarEtapaEncargo(c.id, "entregado");
    expect((await encargo(c.id)).etapa).toBe("entregado");

    // Los dos pagos quedan como movimientos verificados (Finanzas)
    const pagos = await filas(sql`SELECT amount, method, status, source FROM orderPayments WHERE orderId = ${x.orderId} ORDER BY id`);
    expect(pagos.map((p: any) => [Number(p.amount), p.method, p.status, p.source])).toEqual([[40, "zelle", "approved", "admin"], [40, "pago_movil", "approved", "admin"]]);
    const [pedido] = await filas(sql`SELECT paymentStatus, status, total FROM orders WHERE id = ${x.orderId}`);
    expect(pedido).toMatchObject({ paymentStatus: "approved", status: "delivered" });
  });

  it("al crear se puede anotar la inicial que ya pagó", async () => {
    const c = await e.crearEncargo({ customerName: `Luis ${marca}`, title: "Espada", total: 50, inicialPct: 60, clave: `${marca}-5`, pagoInicial: { monto: 30, metodo: "efectivo" } });
    expect(c.pago).toMatchObject({ pagado: 30, saldo: 20 });
    expect(await encargo(c.id)).toMatchObject({ etapa: "por_producir", pagado: 30 });
  });

  it("un abono a mano que completa el pago acredita la comisión del cosplayer una sola vez", async () => {
    const { appRouter } = await import("./routers");
    const admin = appRouter.createCaller({ req: { headers: {}, socket: {} } as any, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user: { id: 1, role: "admin", email: "a@x.test", openId: "a" } } as any);
    const numero = `IW-${marca}`;
    await db.execute(sql`INSERT INTO orders (orderNumber, customerName, customerEmail, status, paymentStatus, total, subtotal, amountPaid, referralCosplayerId)
      VALUES (${numero}, ${`Mia ${marca}`}, 'mia@x.test', 'pending', 'pending', 100, 100, 0, ${cosplayerId})`);
    const [o] = await filas(sql`SELECT id FROM orders WHERE orderNumber = ${numero}`);
    expect((await admin.orders.registrarAbono({ orderId: o.id, monto: 50, clave: `${marca}-6` })).completo).toBe(false);
    const r = await admin.orders.registrarAbono({ orderId: o.id, monto: 50, nota: "saldo", clave: `${marca}-7` });
    expect(r.completo).toBe(true);
    const libro = await filas(sql`SELECT COUNT(*) AS n FROM cosplayTicketLedger WHERE cosplayerId = ${cosplayerId} AND description LIKE 'Comisi%' AND description LIKE ${`%${numero}%`}`);
    expect(Number(libro[0].n)).toBe(1); // antes salían dos: la ruta volvía a acreditarla
    const [pago] = await filas(sql`SELECT amount, status FROM orderPayments WHERE orderId = ${o.id}`);
    expect(pago).toMatchObject({ status: "approved" }); // y queda en los movimientos
  });
});
