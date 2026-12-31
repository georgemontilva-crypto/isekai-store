import express from "express";
import { rateLimit } from "express-rate-limit";
import { createServer, type Server } from "http";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENV } from "./_core/env";
import { claveDeLimite, ipReal } from "./_core/ip";
import { getSessionCookieOptions } from "./_core/cookies";
import { registerStorageProxy } from "./_core/storageProxy";

const abrir = async (app: any) => { const s: Server = createServer(app); await new Promise<void>(r => s.listen(0, "127.0.0.1", r)); return { base: `http://127.0.0.1:${(s.address() as any).port}`, cerrar: () => s.close() }; };
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><script>document.title="robado"</script></svg>`;

describe("límites por visitante detrás de Railway", () => {
  it("cada persona tiene su cuenta: el que se pasa no bloquea a los demás", async () => {
    const app = express(); app.use(rateLimit({ windowMs: 60_000, max: 2, keyGenerator: claveDeLimite })); app.get("/", (_q, r) => { r.send("ok"); });
    const { base, cerrar } = await abrir(app), pedir = async (ip: string, extra = {}) => (await fetch(base, { headers: { "x-real-ip": ip, ...extra } })).status;
    expect([await pedir("190.1.1.1"), await pedir("190.1.1.1"), await pedir("190.1.1.1")]).toEqual([200, 200, 429]);
    expect(await pedir("190.2.2.2")).toBe(200);
    expect(await pedir("190.1.1.1", { "x-forwarded-for": "8.8.8.8" })).toBe(429); // inventar otra dirección no sirve
    cerrar();
  });
  it("sin una dirección válida usa la de la conexión", () => { expect(ipReal({ headers: { "x-real-ip": "<script>" }, ip: "10.0.0.1" })).toBe("10.0.0.1"); });
});

describe("sesión y medios", () => {
  it("la sesión no viaja en envíos hechos desde otras webs", () => {
    expect(getSessionCookieOptions({ protocol: "https", headers: {} } as any)).toMatchObject({ sameSite: "lax", secure: true, httpOnly: true });
  });
  it("un SVG con código no puede ejecutarse en nuestro dominio", async () => {
    const r2 = express(); r2.get("/x.svg", (_q, r) => { r.type("image/svg+xml").send(SVG); }); const origen = await abrir(r2), antes = ENV.r2PublicUrl; (ENV as any).r2PublicUrl = origen.base;
    const app = express(); registerStorageProxy(app); const web = await abrir(app), r = await fetch(`${web.base}/api/media-proxy?u=${encodeURIComponent(origen.base + "/x.svg")}`);
    expect(r.status).toBe(200); expect(r.headers.get("content-security-policy")).toMatch(/default-src 'none'.*sandbox/); expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    (ENV as any).r2PublicUrl = antes; origen.cerrar(); web.cerrar();
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("cuentas y dinero (base de datos real)", () => {
  let db: any, t: typeof import("../drizzle/schema"), m: typeof import("./db"), router: any;
  const marca = `corr${Date.now()}`, correo = (n: string) => `${n}.${marca}@test.local`;
  const req: any = { headers: {}, ip: "127.0.0.1", socket: {}, protocol: "http", get: () => "" }, res: any = { cookie() {}, clearCookie() {}, setHeader() {} };
  const como = (user: any = null) => router.createCaller({ req, res, user });
  const cotizar = (total = "100.00", extra = {}) => m.createQuote({ title: marca, items: [{ concepto: "Figura", cantidad: 1, precio: total }], ...extra } as any) as Promise<any>;
  const pagar = (token: string, email: string, extra = {}) => como().quotes.pay({ token, customerName: "Ana Prueba", customerEmail: email, elapsedMs: 9000, ...extra });
  const pedidosDe = (email: string) => db.select().from(t.orders).where(eq(t.orders.customerEmail, email));

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS; m = await import("./db"); t = await import("../drizzle/schema"); db = await m.getDb(); router = (await import("./routers")).appRouter;
    await (await import("./cuotas")).asegurarTablasCuotas(); await (await import("./cobros.fixture")).abrirCobrosDePrueba();
  });
  afterAll(async () => {
    if (!db) return;
    const ped = (await db.select({ id: t.orders.id }).from(t.orders).where(like(t.orders.customerEmail, `%${marca}%`))).map((x: any) => x.id);
    await db.delete(t.quotes).where(eq(t.quotes.title, marca));
    if (ped.length) { for (const x of [t.orderPayments, t.orderItems, t.orderNotifications]) await db.delete(x).where(inArray((x as any).orderId, ped)); await db.delete(t.orders).where(inArray(t.orders.id, ped)); }
    await db.delete(t.giftCards).where(eq(t.giftCards.notes, marca)); await db.delete(t.users).where(like(t.users.email, `%${marca}%`));
  });

  it("quien paga una cotización y después entra con su correo ve su pedido, sin una segunda cuenta", async () => {
    const e = correo("ana"), q = await cotizar(); await pagar(q.token, e);
    const { abrirSesionPorCorreo } = await import("./_core/oauth"); await abrirSesionPorCorreo(req, res, e);
    const cuentas = await db.select().from(t.users).where(eq(t.users.email, e)); expect(cuentas).toHaveLength(1);
    expect((await como(cuentas[0]).orders.myOrders()).total).toBe(1);
  });
  it("quien ya tiene dos cuentas con su correo ve lo de ambas, y nadie más lo ve", async () => {
    const e = correo("luis"), q = await cotizar(); await pagar(q.token, e);
    await db.insert(t.users).values([{ openId: `google:${marca}`, email: e.toUpperCase(), name: "Luis" }, { openId: `google:otro${marca}`, email: correo("otro"), name: "Otro" }]);
    const u = async (o: string) => (await db.select().from(t.users).where(eq(t.users.openId, o)))[0], luis = await u(`google:${marca}`), otro = await u(`google:otro${marca}`);
    const mios = await como(luis).orders.myOrders(); expect(mios.total).toBe(1);
    expect((await como(luis).orders.byNumber({ orderNumber: mios.items[0].orderNumber })).id).toBe(mios.items[0].id);
    await expect(como(otro).orders.byNumber({ orderNumber: mios.items[0].orderNumber })).rejects.toThrow(); expect((await como(otro).orders.myOrders()).total).toBe(0);
  });
  it("dos toques en «Pagar» crean un solo pedido", async () => {
    const e = correo("doble"), q = await cotizar(), r = await Promise.allSettled([pagar(q.token, e), pagar(q.token, e)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1); expect(await pedidosDe(e)).toHaveLength(1);
  });
  it("una solicitud sin precio no se puede «pagar» en cero", async () => { const q = await cotizar("0.00"); await expect(pagar(q.token, correo("cero"))).rejects.toThrow(/precio/); });
  it("un abono aprobado dos veces se suma una, y dos abonos a la vez se suman los dos", async () => {
    const e = correo("abono"), q = await cotizar("100.00", { depositAmount: "20.00" }); await pagar(q.token, e, { amountPaid: "20.00" });
    const [o] = await pedidosDe(e);
    // Lo que el cliente dice que pagó no cuenta hasta que se aprueba
    expect(o.paymentStatus).toBe("verifying"); await m.verifyOrderPayment(o.id, true, { revision: (await m.dineroDe([o])).get(o.id)!.revision!, monto: 20 });
    await m.crearAbono({ orderId: o.id, amount: 30, clave: `${marca}-1` }); await m.crearAbono({ orderId: o.id, amount: 25, clave: `${marca}-2` });
    const [a, b] = await db.select().from(t.orderPayments).where(and(eq(t.orderPayments.orderId, o.id), eq(t.orderPayments.status, "pending")));
    const de = (x: any) => m.aprobarAbono(x.id, { monto: Number(x.amount) }), r = await Promise.all([de(a), de(a), de(b)]); expect(r.filter(x => x.repetido)).toHaveLength(1); // la repetida no falla: dice que ya estaba
    expect((await pedidosDe(e))[0].amountPaid).toBe("75.00"); await expect(m.rechazarAbono(a.id)).rejects.toThrow(/aprobado/); expect((await pedidosDe(e))[0].amountPaid).toBe("75.00");
  });
  it("un cupón de un solo uso no descuenta en dos cotizaciones a la vez", async () => {
    const code = `C${marca}`.toUpperCase(); await db.insert(t.giftCards).values({ code, amount: "0.00", discountType: "percent", discountPercent: "50", maxUses: 1, status: "active", notes: marca } as any);
    const a = await cotizar(), b = await cotizar(), r = await Promise.allSettled([m.aplicarCuponACotizacion(a.token, code), m.aplicarCuponACotizacion(b.token, code)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1); expect((await db.select().from(t.giftCards).where(eq(t.giftCards.code, code)))[0].currentUses).toBe(1);
  });
  it("el enlace de acceso sirve una sola vez, aunque se abra dos veces a la vez", async () => {
    const token = `tk${marca}`; await m.createAuthToken({ token, email: correo("enlace"), type: "magic_link", expiresAt: new Date(Date.now() + 60_000) });
    expect((await Promise.all([m.markAuthTokenUsed(token), m.markAuthTokenUsed(token)])).filter(Boolean)).toHaveLength(1);
  });
  it("no acepta enlaces «javascript:» como comprobante ni SVG en las subidas del público", async () => {
    const q = await cotizar(); await expect(pagar(q.token, correo("js"), { receiptUrl: "javascript:alert(1)" })).rejects.toThrow(/enlace/i);
    await expect(como().orders.uploadReceiptPublic({ fileName: "a.svg", fileType: "image/svg+xml", fileBase64: Buffer.from(SVG).toString("base64") })).rejects.toThrow(/SVG/);
  });
  it("«Mi cuenta» puede consultar las cuotas", async () => {
    const [u] = await db.select().from(t.users).where(eq(t.users.openId, `google:${marca}`)); expect(await como(u).installments.getMyPlans()).toEqual([]);
  });
});
