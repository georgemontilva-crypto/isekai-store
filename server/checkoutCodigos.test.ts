import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";

/**
 * Códigos de descuento en el checkout, contra una base de datos REAL.
 *
 * Se compra de verdad por la API (orders.create): lo que importa es qué
 * queda guardado cuando dos compras usan el mismo código a la vez.
 *
 * Solo corre con TEST_DATABASE_URL (base de PRUEBAS: crea y borra filas).
 */
const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("códigos de descuento en el checkout (base de datos real)", () => {
  let db: any;
  let t: typeof import("../drizzle/schema");
  let caller: any;
  const marca = `pr${Date.now()}`;
  let productoId = 0;
  const pedidos: number[] = [];

  const comprar = (giftCardCode?: string, cantidad = 1) => caller.orders.create({
    customerName: "Cliente Prueba",
    customerEmail: `${marca}@test.local`,
    subtotal: "100.00",
    total: "100.00",
    paymentMethod: "pago_movil",
    giftCardCode,
    items: [{ productId: productoId, productName: "Producto", price: "100.00", quantity: cantidad }],
  }).then((o: any) => { pedidos.push(o.id); return o; });

  const nuevoCodigoCosplay = async (pct = 20) => {
    const code = `ISK-${pct}OFF-${marca}${Math.floor(Math.random() * 1e6)}`.toUpperCase();
    await db.insert(t.cosplayDiscountCodes).values({ cosplayerId: 0, code, discountPercent: pct, ticketCost: 1000 });
    return code;
  };
  const codigoCosplay = async (code: string) => (await db.select().from(t.cosplayDiscountCodes).where(eq(t.cosplayDiscountCodes.code, code)))[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    const m = await import("./db");
    t = await import("../drizzle/schema");
    db = await m.getDb();
    const { appRouter } = await import("./routers");
    const req: any = { headers: { host: "localhost", cookie: "" }, ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" }, protocol: "http", get: () => "" };
    caller = appRouter.createCaller({ req, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user: null } as any);
    await db.insert(t.products).values({ name: `Prueba ${marca}`, slug: marca, price: "100.00", stock: 50, status: "published" });
    productoId = (await db.select().from(t.products).where(eq(t.products.slug, marca)))[0].id;
  });

  afterAll(async () => {
    if (!db) return;
    if (pedidos.length) {
      await db.delete(t.orderItems).where(inArray(t.orderItems.orderId, pedidos));
      await db.delete(t.orders).where(inArray(t.orders.id, pedidos));
    }
    await db.delete(t.cosplayDiscountCodes).where(eq(t.cosplayDiscountCodes.cosplayerId, 0));
    await db.delete(t.giftCards).where(eq(t.giftCards.notes, marca));
    await db.delete(t.products).where(eq(t.products.id, productoId));
  });

  it("el código de un cosplayer se acepta en el checkout y descuenta", async () => {
    const code = await nuevoCodigoCosplay(20);
    const { validateGiftCard } = await import("./db");
    const v: any = await validateGiftCard(code, undefined, 100);
    expect(v.valid).toBe(true);
    expect(v.card.discount).toBe("20.00");          // antes: sin `card`, salía «Código no válido»

    const pedido = await comprar(code);             // antes: «Esa tarjeta de regalo no existe»
    const [o] = await db.select().from(t.orders).where(eq(t.orders.id, pedido.id));
    expect(o.total).toBe("80.00");
    expect((await codigoCosplay(code)).used).toBe(true);
  });

  it("dos compras a la vez con el mismo código: solo una recibe el descuento", async () => {
    const code = await nuevoCodigoCosplay(20);
    const r = await Promise.allSettled([comprar(code), comprar(code), comprar(code)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
  });

  it("una tarjeta de regalo de un solo uso no sirve en dos compras simultáneas", async () => {
    const code = `GR-${marca}`.toUpperCase();
    await db.insert(t.giftCards).values({ code, amount: "15.00", maxUses: 1, notes: marca });
    const r = await Promise.allSettled([comprar(code), comprar(code)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    const [c] = await db.select().from(t.giftCards).where(eq(t.giftCards.code, code));
    expect(c.currentUses).toBe(1);
    expect(c.status).toBe("used");
    expect(c.orderId).toBeTruthy();
  });

  it("si la compra falla, el código queda libre para usarse", async () => {
    const code = await nuevoCodigoCosplay(10);
    await expect(comprar(code, 9999)).rejects.toThrow();   // sin stock suficiente
    expect((await codigoCosplay(code)).used).toBe(false);
    await expect(comprar(code)).resolves.toBeTruthy();
  });

  it("la compra mínima de una tarjeta también se exige al comprar, no solo en pantalla", async () => {
    const code = `GRMIN-${marca}`.toUpperCase();
    await db.insert(t.giftCards).values({ code, amount: "10.00", maxUses: 5, minOrderAmount: "500.00", notes: marca });
    await expect(comprar(code)).rejects.toThrow(/mínima/);
    const [c] = await db.select().from(t.giftCards).where(eq(t.giftCards.code, code));
    expect(c.currentUses ?? 0).toBe(0);
  });
});
