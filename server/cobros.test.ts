import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { centavos, cobradoDe, cuadra, hayReporte, reportadoDe } from "./cobros";

const correos = vi.hoisted(() => ({ cliente: 0, cosplayer: 0, dueno: 0, envio: 0 }));
vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()),
  sendEmail: vi.fn(async () => { correos.envio++; return true; }), notifyOwner: vi.fn(async () => { correos.dueno++; return true; }),
  notifyCosplayReferralEarned: vi.fn(async () => { correos.cosplayer++; return true; }), notifyCustomerOrderStatus: vi.fn(async () => { correos.cliente++; return true; }) }));

vi.mock("./storage", async importar => ({ ...(await importar<typeof import("./storage")>()), storagePut: vi.fn(async (k: string) => ({ key: k, url: `https://cdn.test/${k.replace(/(\.\w+)$/, `_${Math.random().toString(36).slice(2, 10)}$1`)}` })) }));

describe("leer el dinero de un pedido", () => {
  const o = (paymentStatus: any, amountPaid: string | null, total = "100.00") => ({ paymentStatus, amountPaid, total });
  it("lo que el cliente dice que pagó no es dinero cobrado, y si no dijo cuánto no se supone", () => {
    expect([cobradoDe(o("verifying", "40.00")), reportadoDe(o("verifying", "40.00"))]).toEqual([0, 4000]);
    expect([cobradoDe(o("verifying", "0.00")), reportadoDe(o("verifying", "0.00")), hayReporte(o("verifying", "0.00"))]).toEqual([0, null, true]);
    expect([cobradoDe(o("pending", "40.00")), reportadoDe(o("pending", "40.00"))]).toEqual([0, 4000]);
    expect([cobradoDe(o("rejected", "100.00")), reportadoDe(o("rejected", "100.00"))]).toEqual([0, 0]);
  });
  it("cuadra solo si el pedido dice exactamente lo que suman sus cobros", () => {
    const l = (aprobado: number, raros = 0) => ({ aprobado, raros });
    for (const [x, y] of [[o("approved", "100.00"), 10000], [o("partial", "40.00"), 4000], [o("pending", "0.00"), 0], [o("verifying", "40.00"), 0], [o("rejected", "100.00"), 0], [o("approved", "0.00", "0.00"), 0]] as const) expect(cuadra(x, l(y))).toBe(true);
    for (const [x, y] of [[o("approved", "0.00"), 0], [o("approved", "100.00"), 6000], [o("partial", "40.00"), 0], [o("partial", "100.00"), 10000], [o("verifying", "40.00"), 4000], [o("pending", "0.00"), 100]] as const) expect(cuadra(x, l(y))).toBe(false);
    expect(cuadra(o("approved", "100.00"), l(10000, 1))).toBe(false);
    // Sin un estado de la lista no se sabe: ni cuadra, ni cuenta como cobrado, ni como reportado
    for (const e of [null, undefined, "", "Pending", "paid"]) for (const [x, y] of [["0.00", 0], ["40.00", 4000], ["100.00", 10000], [null, 0]] as const) expect([e, cuadra(o(e, x), l(y)), cobradoDe(o(e, x)), hayReporte(o(e, x))]).toEqual([e, false, 0, false]);
  });
  it("cuenta en centavos", () => { expect(centavos("0.10") + centavos("0.20")).toBe(centavos("0.30")); expect(centavos("19.99")).toBe(1999); });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("cobros y comisiones (base de datos real)", () => {
  let db: any, c: typeof import("./cobros"), f: typeof import("./cobros.fixture"), router: any, t: typeof import("../drizzle/schema");
  const m = `cob${Date.now()}`; let n = 0;
  const filas = async (q: any) => ((await db.execute(q)) as any)[0] as any[];
  const clave = () => `${m}-${++n}`;
  const cosplayer = async () => { const u = `${m}c${++n}`; return Number((await filas(sql`INSERT INTO cosplayers (applicationId, artisticName, tier, username, referralCode, isActive, cashBalance, ticketBalance) VALUES (0, ${u}, 'bronce', ${u}, ${`ISK-${u}`}, 1, 0, 0)`) as any).insertId); };
  const pedido = async (ref: number | null, x: { pago?: string; pagado?: number; estado?: string; total?: number; recibo?: string; referencia?: string; correo?: string } = {}) =>
    Number((await filas(sql`INSERT INTO orders (orderNumber, customerName, customerEmail, status, paymentStatus, total, subtotal, amountPaid, referralCosplayerId, receiptUrl, paymentReference)
      VALUES (${`IW-${m}-${++n}`}, 'Prueba', ${x.correo ?? `${m}@x.test`}, ${x.estado ?? "pending"}, ${x.pago ?? "verifying"}, ${x.total ?? 100}, ${x.total ?? 100}, ${x.pagado ?? 0}, ${ref}, ${x.recibo ?? null}, ${x.referencia ?? null})`) as any).insertId);
  const leer = async (id: number) => (await db.select().from(t.orders).where(sql`id = ${id}`))[0];
  const dinero = async (id: number) => (await c.dineroDe([await leer(id)])).get(id)!;
  const revision = async (id: number) => (await dinero(id)).revision!;
  const aprobar = async (id: number, monto = 100, r?: string, x = {}) => c.verifyOrderPayment(id, true, { revision: r ?? await revision(id), monto, ...x });
  const rechazar = async (id: number, r?: string) => c.verifyOrderPayment(id, false, { revision: r ?? await revision(id) });
  const cobrar = (id: number, monto: number, k = clave(), x = {}) => c.registrarAbono(id, monto, { clave: k, ...x });
  const abono = async (orderId: number, monto: number, x = {}) => { await c.crearAbono({ orderId, amount: monto, clave: clave(), ...x }); return Number((await filas(sql`SELECT MAX(id) AS id FROM orderPayments WHERE orderId = ${orderId}`))[0].id); };
  const ver = async (id: number) => { const [o] = await filas(sql`SELECT status, paymentStatus, amountPaid, (SELECT COALESCE(SUM(amount), 0) FROM orderPayments WHERE orderId = ${id} AND status = 'approved') AS anotado FROM orders WHERE id = ${id}`); return [o.status, o.paymentStatus, Number(o.amountPaid), Number(o.anotado)]; };
  /** [dólares, tickets, apuntes en dólares, apuntes en tickets] */
  const ganado = async (id: number) => { const [x] = await filas(sql`SELECT cashBalance AS b, ticketBalance AS t, (SELECT COUNT(*) FROM cosplayTicketLedger WHERE cosplayerId = ${id} AND ledgerType = 'cash') AS n, (SELECT COUNT(*) FROM cosplayTicketLedger WHERE cosplayerId = ${id} AND ledgerType = 'tickets') AS k FROM cosplayers WHERE id = ${id}`); return [Number(x.b), Number(x.t), Number(x.n), Number(x.k)]; };
  const motivo = async (id: number) => (await filas(sql`SELECT estado, motivo FROM comisionesPedido WHERE orderId = ${id}`))[0] ?? null;
  const aLaVez = async (veces: number, fn: (i: number) => Promise<any>) => { const r = await Promise.allSettled(Array.from({ length: veces }, (_, i) => fn(i))); const ok = r.filter(x => x.status === "fulfilled").map(x => (x as any).value); return { ok: ok.length, nuevos: ok.filter(x => !x?.repetido).length, errores: r.filter(x => x.status === "rejected").map(x => (x as any).reason.message as string) }; };
  /** Todo lo que se guarda de dinero, para comprobar que una petición negada no escribió nada */
  const foto = async () => JSON.stringify(await Promise.all(["orders", "orderPayments", "quotes", "pagoClaves", "pagoCoincidencias", "comisionesPedido", "cosplayTicketLedger", "cosplayers"].map(async x => filas(sql.raw(`SELECT * FROM ${x} ORDER BY 1`)))));
  const UNA = [7, 1200, 1, 1], NADA = [0, 0, 0, 0];
  const como = (user: any) => router.createCaller({ req: { headers: { "x-real-ip": `10.9.${++n >> 8 & 255}.${n & 255}` }, socket: {}, ip: "127.0.0.1" }, res: { cookie() {}, clearCookie() {}, setHeader() {} }, user });
  const admin = () => como({ id: 1, role: "admin", email: "a@x.test", openId: "a" });

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb(); c = await import("./cobros"); f = await import("./cobros.fixture"); t = await import("../drizzle/schema"); router = (await import("./routers")).appRouter;
    await (await import("./encargos")).asegurarColumnasEncargos();
    await f.crearTablasDePrueba();
  });
  beforeEach(async () => { await f.abrirCobrosDePrueba(); Object.assign(correos, { cliente: 0, cosplayer: 0, dueno: 0, envio: 0 }); });
  afterAll(async () => {
    if (!db) return;
    const o = sql`(SELECT id FROM orders WHERE customerEmail LIKE ${`%${m}%`})`;
    for (const q of [sql`DELETE FROM pagoCoincidencias WHERE orderId IN ${o}`, sql`DELETE FROM pagoClaves WHERE orderId IN ${o} OR clave LIKE ${`${m}%`}`, sql`DELETE FROM comisionesPedido WHERE orderId IN ${o}`, sql`DELETE FROM orderPayments WHERE orderId IN ${o}`, sql`DELETE FROM orderItems WHERE orderId IN ${o}`, sql`DELETE FROM orderNotifications WHERE orderId IN ${o}`, sql`DELETE FROM cosplayTicketLedger WHERE cosplayerId IN (SELECT id FROM cosplayers WHERE username LIKE ${`${m}%`})`, sql`DELETE FROM quotes WHERE title LIKE ${`${m}%`}`, sql`DELETE FROM orders WHERE customerEmail LIKE ${`%${m}%`}`, sql`DELETE FROM cosplayers WHERE username LIKE ${`${m}%`}`, sql`DELETE FROM users WHERE email LIKE ${`%${m}%`}`]) await db.execute(q);
  });

  describe("una comisión por venta", () => {
    it("pago único, por partes y con el último abono aprobado a la vez: una sola, en dólares y en tickets, y un solo aviso", async () => {
      const a = await cosplayer(), o = await pedido(a), r = await revision(o);
      expect(await aLaVez(6, () => aprobar(o, 100, r))).toMatchObject({ ok: 6, nuevos: 1 });   // repetir no falla: no hace nada
      expect(await ver(o)).toEqual(["preparing", "approved", 100, 100]); expect(await ganado(a)).toEqual(UNA);
      const b = await cosplayer(), p = await pedido(b, { pagado: 40 }); await aprobar(p, 40);
      expect(await ver(p)).toEqual(["preparing", "partial", 40, 40]); expect(await ganado(b)).toEqual(NADA);
      const ab = await abono(p, 60); expect(await aLaVez(6, () => c.aprobarAbono(ab, { monto: 60 }))).toMatchObject({ ok: 6, nuevos: 1 });
      expect(await ver(p)).toEqual(["preparing", "approved", 100, 100]); expect(await ganado(b)).toEqual(UNA);
    });
    it("lo anterior al corte se cobra, pero su comisión queda retenida para siempre", async () => {
      const a = await cosplayer(), o = await pedido(a); await f.abrirCobrosDePrueba(); await aprobar(o);
      expect(await ver(o)).toEqual(["preparing", "approved", 100, 100]); expect(await motivo(o)).toEqual({ estado: "retenida", motivo: "previa_al_corte" });
      await c.revisarComisiones(false); expect(await ganado(a)).toEqual(NADA);
      const [x] = (await c.revisarComisiones(true)).pendientes.filter(p => p.orderId === o); expect(x).toMatchObject({ retenida: true, codigo: "previa_al_corte" });
      for (const k of ["previa_al_corte", "del_guild"]) await expect(c.descartarComision(x.orderNumber, k)).rejects.toThrow(/conciliación/);
    });
    it("en pausa se cobra y la comisión espera; la revisión tardía la paga una vez", async () => {
      const a = await cosplayer(), o = await pedido(a); await db.execute(sql`UPDATE comisionesControl SET modo = 'retener' WHERE id = 1`); await aprobar(o); await c.revisarComisiones(false); expect(await ganado(a)).toEqual(NADA); expect(await motivo(o)).toBeNull();
      await db.execute(sql`UPDATE comisionesControl SET modo = 'activa' WHERE id = 1`); await Promise.all(Array.from({ length: 5 }, () => c.revisarComisiones(false))); expect(await ganado(a)).toEqual(UNA);
    });
    it("si otra versión escribe en el libro, se pausa en vez de duplicar", async () => {
      const a = await cosplayer(), b = await cosplayer(), o = await pedido(a), p = await pedido(b);
      await db.execute(sql`INSERT INTO cosplayTicketLedger (cosplayerId, amount, cashAmount, type, ledgerType, description) VALUES (${b}, 0, 7, 'earned', 'cash', ${`Comisión por venta — Orden IW-${m}-${n}`})`);
      await aprobar(o); expect((await ver(o))[1]).toBe("approved"); expect(await ganado(a)).toEqual(NADA);
      expect((await filas(sql`SELECT modo, motivo FROM comisionesControl WHERE id = 1`))[0]).toEqual({ modo: "retener", motivo: "escritor_anterior" });
      await aprobar(p); expect(await motivo(p)).toMatchObject({ motivo: "ya_en_libro" }); expect(await ganado(b)).toEqual([0, 0, 1, 0]);
    });
  });

  describe("claves: repetir no es cobrar otra vez", () => {
    it("sin clave, ni la función ni la ruta escriben nada", async () => {
      const o = await pedido(null, { pago: "pending" }), q = await filas(sql`INSERT INTO quotes (token, quoteNumber, title, items, subtotal, total, status) VALUES (${`${m}tok${++n}`}, ${`COT-${m.slice(-8)}-${n}`}, ${m}, '[]', 100, 100, 'sent')`) as any, antes = await foto();
      for (const k of [undefined, "", "corta", "con espacios no", "x".repeat(65)] as any[]) {
        await expect(c.registrarAbono(o, 10, { clave: k })).rejects.toMatchObject({ motivo: "clave" }); await expect(c.registrarAbono(o, 10, undefined as any)).rejects.toMatchObject({ motivo: "clave" });
        await expect(c.registrarPagoCotizacion(q.insertId, 10, { clave: k })).rejects.toMatchObject({ motivo: "clave" }); await expect(c.crearAbono({ orderId: o, amount: 10, clave: k })).rejects.toMatchObject({ motivo: "clave" });
        await expect(c.crearPedidoCobrado({ clave: k, pedido: { customerName: "x", customerEmail: `${m}@x.test`, subtotal: "10", total: "10" }, cobrado: 1000, articulos: [{ productName: "x", quantity: 1, price: "10" }] })).rejects.toMatchObject({ motivo: "clave" });
        await expect(admin().orders.registrarAbono({ orderId: o, monto: 10, clave: k })).rejects.toMatchObject({ code: "BAD_REQUEST" }); await expect(admin().encargos.registrarPago({ id: q.insertId, monto: 10, clave: k })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(admin().orders.createManual({ clave: k, customerName: "x", customerEmail: `${m}@x.test`, items: [{ productName: "x", quantity: 1, price: "10" }], total: "10" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(admin().encargos.crear({ clave: k, customerName: "x", title: m, total: 10, pagoInicial: { monto: 5 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      }
      expect(await foto()).toBe(antes);
    });
    it("la misma clave suma una vez, también a la vez; con otros datos o en otro pedido se niega", async () => {
      const o = await pedido(null, { pago: "pending" }), k = clave();
      expect(await aLaVez(5, () => cobrar(o, 30, k, { nota: "Efectivo" }))).toMatchObject({ ok: 5, nuevos: 1 }); expect(await ver(o)).toEqual(["pending", "partial", 30, 30]);
      for (const [monto, x] of [[31, { nota: "Efectivo" }], [30, { nota: "Zelle" }], [30, { nota: "Efectivo", referencia: "9" }], [30, { nota: "Efectivo", comprobante: "https://x.test/a.png" }]] as const) await expect(cobrar(o, monto, k, x)).rejects.toMatchObject({ motivo: "clave" });
      const p = await pedido(null, { pago: "pending" }), q = await pedido(null, { pago: "pending" }); await expect(cobrar(p, 30, k, { nota: "Efectivo" })).rejects.toMatchObject({ motivo: "clave" });
      const k2 = clave(); expect(await aLaVez(2, i => cobrar([p, q][i], 30, k2))).toMatchObject({ ok: 1, nuevos: 1 }); expect((await ver(p))[2] + (await ver(q))[2]).toBe(30);
      expect(await ver(o)).toEqual(["pending", "partial", 30, 30]);
    });
    it("dos cobros iguales de verdad, con claves distintas, suman los dos", async () => {
      const o = await pedido(null, { pago: "pending" }); await cobrar(o, 20); await cobrar(o, 20); expect(await ver(o)).toEqual(["pending", "partial", 40, 40]);
    });
    it("la misma venta a mano no crea dos pedidos ni dos correos", async () => {
      const a = await cosplayer(), venta = { clave: clave(), customerName: "Ana", customerEmail: `venta${++n}.${m}@x.test`, items: [{ productName: "Figura", quantity: 2, price: "50.00" }], total: "100", paymentStatus: "approved" as const, referralCode: (await filas(sql`SELECT referralCode AS r FROM cosplayers WHERE id = ${a}`))[0].r };
      const r = await aLaVez(5, () => admin().orders.createManual(venta)); expect(r).toMatchObject({ ok: 5, nuevos: 1 }); expect(correos.envio).toBe(1); expect(await ganado(a)).toEqual(UNA);
      expect(await filas(sql`SELECT COUNT(*) AS n FROM orders WHERE customerEmail = ${venta.customerEmail}`)).toEqual([{ n: 1 }]);
      await expect(admin().orders.createManual({ ...venta, items: [{ productName: "Figura", quantity: 1, price: "50.00" }] })).rejects.toMatchObject({ code: "CONFLICT" });
      await admin().orders.createManual({ ...venta, clave: clave() }); expect((await ganado(a))[2]).toBe(2);   // otra venta igual, a propósito
      for (const price of ["-5", "1e3", "abc", "5.001"]) await expect(admin().orders.createManual({ ...venta, clave: clave(), items: [{ productName: "x", quantity: 1, price }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
    it("el cliente que envía dos veces el mismo pago pendiente crea uno; dos pagos distintos quedan los dos por revisar", async () => {
      const o = await pedido(null, { pago: "pending" }), n0 = async () => (await filas(sql`SELECT COUNT(*) AS n FROM orderPayments WHERE orderId = ${o}`))[0].n, x = { reference: "REF 123456", receiptUrl: "https://x.test/r1.png" }, k = clave();
      expect(await aLaVez(4, () => c.crearAbono({ orderId: o, amount: 40, clave: k, ...x }))).toMatchObject({ ok: 4, nuevos: 1 });
      expect(await c.crearAbono({ orderId: o, amount: 40, clave: clave(), ...x })).toMatchObject({ repetido: true }); expect(await n0()).toBe(1);
      await c.crearAbono({ orderId: o, amount: 40, clave: clave() }); await c.crearAbono({ orderId: o, amount: 40, clave: clave() }); expect(await n0()).toBe(3);   // por la cantidad sola no se decide
      expect(await ver(o)).toEqual(["pending", "pending", 0, 0]);
    });
  });

  describe("el mismo pago en dos sitios", () => {
    let k = 0; const ref = () => `${Date.now()}${++k}`.slice(-9);
    const quien = { actorId: 77 }, choque = async (fn: () => Promise<any>) => { const e = await fn().then(() => null, x => x); expect(e).toMatchObject({ motivo: "parecido" }); return e.conflicto as { huella: string; coincidencias: any[] }; };
    const resuelto = async (id: number) => filas(sql`SELECT paymentId, orderId, parecidoOrderId, parecidoPaymentId, parecidoMonto, coincide, conflicto, motivo, actorId FROM pagoCoincidencias WHERE orderId = ${id}`);
    const nuevoP = (x = {}) => pedido(null, { pago: "pending", ...x });
    it("dos personas aprueban a la vez el mismo comprobante o la misma referencia en pedidos distintos, 12 rondas: entra uno", async () => {
      for (let i = 0; i < 12; i++) {
        const x = i % 3 === 0 ? { recibo: `https://x.test/${m}-igual-${i}.png` } : i % 3 === 1 ? { referencia: ref() } : { recibo: `https://x.test/${m}-ambos-${i}.png`, referencia: ref() };
        const a = await cosplayer(), b = await cosplayer(), o = await pedido(a, { pagado: 100, ...x }), p = await pedido(b, { pagado: 100, ...x }), ro = await revision(o), rp = await revision(p);
        const q = await Promise.allSettled([aprobar(o, 100, ro), aprobar(p, 100, rp)]); expect(q.filter(y => y.status === "fulfilled")).toHaveLength(1); expect((q.find(y => y.status === "rejected") as any).reason.motivo).toBe("parecido");
        expect([(await ver(o))[3], (await ver(p))[3]].sort()).toEqual([0, 100]); expect((await ganado(a))[0] + (await ganado(b))[0]).toBe(7);
      }
    });
    it("por los cuatro caminos a la vez —pago del cliente, abono suyo, abono a mano y venta a mano—, entra uno", async () => {
      for (let i = 0; i < 5; i++) {
        const r = ref(), o1 = await pedido(null, { pagado: 100, referencia: r }), o2 = await nuevoP(), ab = await abono(o2, 100, { reference: `PM ${r}` }), o3 = await nuevoP(), rv = await revision(o1);
        const x = await aLaVez(4, n => [() => aprobar(o1, 100, rv), () => c.aprobarAbono(ab, { monto: 100 }), () => cobrar(o3, 100, undefined, { referencia: `00${r}`, metodo: "zelle" }),
          () => c.crearPedidoCobrado({ clave: clave(), pedido: { customerName: "x", customerEmail: `cam${i}.${m}@x.test`, subtotal: "100", total: "100" }, cobrado: 10000, referencia: r.split("").join(" "), articulos: [{ productName: "x", quantity: 1, price: "100" }] })][n]()); expect(x.ok).toBe(1);
        expect(await filas(sql`SELECT COUNT(*) AS n FROM pagoCoincidencias WHERE conflicto <> ''  AND orderId IN (${o1}, ${o2}, ${o3})`)).toEqual([{ n: 0 }]);
      }
    });
    it("reconoce la misma referencia escrita de otra forma, y el mismo archivo con otra dirección; no confunde lo distinto", async () => {
      const base = ref(), sello = "ab".repeat(32); await cobrar(await nuevoP(), 10, clave(), { referencia: `PM-${base}`, metodo: "pago_movil", comprobante: `https://cdn.test/receipts/1-sha256.${sello}-a_1f.png` });
      const o = await nuevoP();
      for (const x of [{ referencia: base }, { referencia: ` pm ${base} ` }, { referencia: `#000${base}`, metodo: "zelle" }, { referencia: base.slice(-6) }, { referencia: `0134${base}` }, { referencia: base.replace(/./g, d => String.fromCharCode(d.charCodeAt(0) + 0xfee0)) }, { comprobante: `https://otro.test/receipts/99-sha256.${sello}-otro-nombre_9.jpg?v=2` }])
        await expect(cobrar(o, 10, clave(), x), JSON.stringify(x)).rejects.toMatchObject({ motivo: "parecido" });
      const url = `https://x.test/${m}/Uno.png`; await cobrar(await nuevoP(), 10, clave(), { comprobante: url }); for (const u of [`${url}?t=1`, `${url}#p`, url.replace("https", "http"), url.toLowerCase()]) await expect(cobrar(o, 10, clave(), { comprobante: u }), u).rejects.toMatchObject({ motivo: "parecido" });
      expect((await ver(o))[3]).toBe(0);
      for (const x of [{ referencia: ref() }, { referencia: base.slice(-4) }, { comprobante: `https://x.test/${m}/Dos.png` }, { comprobante: `https://cdn.test/receipts/1-sha256.${"cd".repeat(32)}-a_1f.png` }, {}, {}, { metodo: "efectivo", nota: "Efectivo" }, { metodo: "efectivo", nota: "Efectivo" }]) await cobrar(o, 10, clave(), x);
      expect((await ver(o))[3]).toBe(80);   // iguales en monto, sin nada que comparar o con otra referencia: todos entran
    });
    const ancho = (s: string) => s.replace(/[0-9]/g, x => String.fromCharCode(x.charCodeAt(0) + 0xfee0)), sin = (id: number) => db.execute(sql`UPDATE orderPayments SET reference = NULL WHERE orderId = ${id}`);
    /** [una, otra, ¿hay que mirarlas?]: en los dos órdenes sale lo mismo */
    const pares = (): [string, string, boolean][] => { const p = () => `${7 + (++k % 3)}${String(Date.now()).slice(-6)}${k % 10}`; return [
      [`${p()}012345`, "012345", true], [`${p()}001234`, "001234", true], [`${p()}000012`, "000012", true], [`${p()}123456`, "0123456".slice(1), true], [`000${p()}9`, "", true], ["0045678", "45678", true], [`${p()}654321`, "000654321", true], [`${p()}７`, "", true], [`${p()}012340`, ancho("012340"), true], [ancho(`${p()}012341`), "012341", true],
      [`${p()}012342`, "012343", false], [`${p()}012344`, "12344", false], [`${p()}100234`, "1234", false], [`${p()}812346`, "0012346", false], [`${p()}1`, `${p()}2`, false]].map(([a, b, x]) => [a, b || (a as string).replace(/^0+/, "").replace("７", "7"), x]) as [string, string, boolean][]; };
    it("los ceros de delante cuentan en un final y no en una referencia entera, en los dos órdenes y con cifras de ancho completo", async () => {
      for (const [a, b, mirar] of pares()) for (const [x, y] of [[a, b], [b, a]]) {
        const u = await nuevoP(), v = await nuevoP(); await cobrar(u, 10, clave(), { referencia: x }); const antes = await foto(), avisos = { ...correos }, r = await cobrar(v, 10, clave(), { referencia: y }).then(() => "entra", (e: any) => e.motivo);
        expect([x, y, r]).toEqual([x, y, mirar ? "parecido" : "entra"]); if (mirar) { expect(await foto()).toBe(antes); expect(correos).toEqual(avisos); } await sin(u); await sin(v);
      }
    });
    it("el final con cero y la completa, aprobadas a la vez en pedidos distintos, 10 rondas: entra una; la otra solo con su motivo, y nunca como pago compartido", async () => {
      for (let i = 0; i < 10; i++) {
        const fin = `0${String(10000 + i * 7).slice(-5)}`, a = await cosplayer(), b = await cosplayer(), x = i % 2 ? `99${i}${fin}` : ancho(`99${i}${fin}`), o = await pedido(a, { pagado: 100, referencia: x }), p = await pedido(b, { pagado: 100, referencia: i % 3 ? fin : ancho(fin) }), ro = await revision(o), rp = await revision(p);
        const q = await Promise.allSettled([aprobar(o, 100, ro), aprobar(p, 100, rp)]); expect(q.filter(z => z.status === "fulfilled")).toHaveLength(1); const [queda, rq, cq, gana] = (await ver(o))[3] === 100 ? [p, rp, b, o] : [o, ro, a, p]; expect((await ganado(a))[0] + (await ganado(b))[0]).toBe(7);
        const e = await choque(() => aprobar(queda, 100, rq)), antes = await foto(), avisos = { ...correos };
        await expect(aprobar(queda, 100, rq, { resolucion: { ...quien, huella: e.huella, motivo: "un_pago_varios_pedidos" } })).rejects.toThrow(c.PAGO_COMPARTIDO); await expect(admin().orders.verifyPayment({ orderId: queda, approved: true, revision: rq, monto: 100, resolver: { huella: e.huella, motivo: "un_pago_varios_pedidos" } } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); await expect(aprobar(queda, 100, rq, { resolucion: { ...quien, huella: "0".repeat(64), motivo: "dos_pagos_verificados" } })).rejects.toMatchObject({ motivo: "parecido" });
        expect(await foto()).toBe(antes); expect(correos).toEqual(avisos); expect(await ganado(cq)).toEqual(NADA);
        if (i < 3) { expect(await aLaVez(3, () => aprobar(queda, 100, rq, { resolucion: { ...quien, huella: e.huella, motivo: "dos_pagos_verificados" } }))).toMatchObject({ ok: 3, nuevos: 1 }); expect(await ganado(cq)).toEqual(UNA); expect(await resuelto(queda)).toMatchObject([{ parecidoOrderId: gana, coincide: "referencia", motivo: "dos_pagos_verificados", actorId: 77 }]); }
      }
    });
    it("también por el abono del cliente, el abono a mano, la venta y el encargo", async () => {
      const r = `98${ref().slice(-4)}012399`, f = "012399"; await cobrar(await nuevoP(), 10, clave(), { referencia: r }); const o = await nuevoP(), ab = await abono(o, 10, { reference: ancho(f) }), g = await admin().encargos.crear({ clave: clave(), customerName: "Eva", customerEmail: `cero${++n}.${m}@x.test`, title: `${m} casco`, total: 50 }), antes = await foto();
      for (const fn of [() => admin().orders.aprobarAbono({ id: ab, monto: 10 }), () => admin().orders.registrarAbono({ orderId: o, monto: 10, clave: clave(), referencia: f }), () => admin().encargos.registrarPago({ id: g.id, monto: 25, clave: clave(), referencia: f }), () => admin().orders.createManual({ clave: clave(), customerName: "Ana", customerEmail: `ana.${m}@x.test`, items: [{ productName: "x", quantity: 1, price: "10.00" }], total: "10", paymentReference: f })]) await expect(fn()).rejects.toMatchObject({ code: "CONFLICT", cause: { motivo: "parecido" } }); expect(await foto()).toBe(antes);
    });
    it("lo decidido vale solo mientras el otro siga igual: si cambian su evidencia o su estado, hay que volver a mirar", async () => {
      const mysql = (await import("mysql2/promise")).default, suelta = await mysql.createConnection(URL_PRUEBAS!); await suelta.query("SET SESSION sql_mode = ''"); try {
        const f = `0${ref().slice(-6)}`, v = await pedido(null, { pagado: 30, referencia: `97${f}`, recibo: `https://x.test/${m}-v.png` }); await suelta.query("UPDATE orders SET paymentStatus = NULL WHERE id = ?", [v]); const o = await nuevoP(), x = { referencia: f };
        for (const cambio of [`paymentReference = '96${f}'`, `paymentReference = '${ancho(`96${f}`)}'`, "receiptUrl = 'https://x.test/otro.png'", "paymentStatus = 'nada'", "amountPaid = 31", "paymentStatus = 'partial'"]) {
          const e = await choque(() => cobrar(o, 10, clave(), x)); await suelta.query(`UPDATE orders SET ${cambio} WHERE id = ?`, [v]); const antes = await foto(), z = await cobrar(o, 10, clave(), { ...x, resolucion: { ...quien, huella: e.huella, motivo: "dos_pagos_verificados" } }).then(() => null, (y: any) => y); expect([cambio, z?.motivo, z?.conflicto?.huella !== e.huella]).toEqual([cambio, "parecido", true]); expect(z.message).toMatch(/Lo que confirmaste cambió/); expect(await foto()).toBe(antes);
        }
        const e = await choque(() => cobrar(o, 10, clave(), x)); await cobrar(o, 10, clave(), { ...x, resolucion: { ...quien, huella: e.huella, motivo: "dos_pagos_verificados" } }); expect((await ver(o))[3]).toBe(10); expect(await resuelto(o)).toMatchObject([{ parecidoOrderId: v, parecidoPaymentId: 0 }]);
      } finally { await suelta.end(); }
    });
    it("cifras de otra escritura: se pide escribirlas bien, y lo ya guardado así se retiene sin cambiarlo", async () => {
      const raras = ["٨٨٢٠١٢٣٤٥", "𝟖𝟖𝟐𝟎𝟏𝟐𝟑", "88201234①", "PM ८८२०१२"], prod = { hp: "", elapsedMs: 9000 }, { createQuote } = await import("./db"); let antes = "";
      for (const r of raras) {
        const o = await nuevoP(), q = await createQuote({ title: `${m} ${++n}`, items: [{ concepto: "Casco", cantidad: 1, precio: "100.00" }] }) as any, qp = await createQuote({ title: `${m} ${++n}`, items: [{ concepto: "Casco", cantidad: 1, precio: "100.00" }] }) as any; await db.execute(sql`UPDATE quotes SET orderId = ${o}, status = 'sent' WHERE id = ${qp.id}`); antes = await foto();
        for (const fn of [() => como(null).quotes.pay({ token: q.token, customerName: "Eva Paz", customerEmail: `ra${++n}.${m}@x.test`, paymentReference: r, ...prod }), () => como(null).quotes.payBalance({ token: qp.token, amount: "10.00", clave: clave(), paymentReference: r, ...prod }), () => c.submitOrderReceipt(o, { receiptUrl: "https://x.test/r.png", paymentReference: r, receiptHolder: "E" }), () => admin().orders.registrarAbono({ orderId: o, monto: 10, clave: clave(), referencia: r }), () => admin().orders.createManual({ clave: clave(), customerName: "Ana", customerEmail: `ana.${m}@x.test`, items: [{ productName: "x", quantity: 1, price: "10.00" }], total: "10", paymentReference: r })]) await expect(fn(), r).rejects.toThrow(/No se guardó nada: escríbela con cifras del 0 al 9/);
        expect(await foto()).toBe(antes);
        // Enviada antes de esta versión: no se aprueba a ciegas; se rechaza y se anota bien escrita
        const v = await pedido(null, { pagado: 10, referencia: r }); antes = await foto(); await expect(aprobar(v, 10)).rejects.toMatchObject({ motivo: "conciliar" }); expect(await foto()).toBe(antes); await rechazar(v); expect((await leer(v)).paymentReference).toBe(r); await cobrar(v, 10, clave(), { referencia: ref() });
      }
      const h = await pedido(null, { pago: "pending" }); await db.execute(sql`INSERT INTO orderPayments (orderId, amount, reference, status, source) VALUES (${h}, 10, ${raras[0]}, 'approved', 'admin')`); const o = await nuevoP(), e = await cobrar(o, 10, clave(), { referencia: "99112233" }).then(() => null, (z: any) => z); expect(e).toMatchObject({ motivo: "parecido", message: expect.stringMatching(/no se puede leer entera/) });
      await cobrar(o, 10); await cobrar(o, 10, clave(), { referencia: "½" }); await cobrar(o, 10, clave(), { referencia: "99112233", resolucion: { ...quien, huella: e.conflicto.huella, motivo: "dos_pagos_verificados" } }); expect((await ver(o))[3]).toBe(30); expect((await filas(sql`SELECT reference FROM orderPayments WHERE orderId = ${h}`))[0].reference).toBe(raras[0]); await sin(h);
    });
    it("una nota no es una referencia: dos efectivos con la misma nota entran, y la nota queda en el pedido", async () => {
      const doce = async () => Number(Object.values((await filas(sql.raw((await import("./cobrosReglas")).COMPROBACIONES[11][1])))[0])[0]), base = await doce(), o = await nuevoP(), p = await nuevoP(), nota = "Efectivo 28/12 10:30"; await cobrar(o, 10, clave(), { metodo: "efectivo", nota }); await cobrar(p, 10, clave(), { metodo: "efectivo", nota });
      expect((await filas(sql`SELECT reference FROM orderPayments WHERE orderId IN (${o}, ${p})`)).map(x => x.reference)).toEqual([null, null]); expect((await leer(p)).notes).toContain(nota); expect(await doce()).toBe(base); await expect(cobrar(o, 10, clave(), { nota: "Zelle ８８７７６６５５" })).rejects.toThrow(/escríbelo en «Referencia»/);
    });
    it("la web y la base leen las mismas cifras de cualquier texto: la lista oficial entera, sus bordes y textos con semilla fija; cero diferencias en cualquier motor", async () => {
      const { CIFRAS, CIFRAS_RARAS, LEIDA, MISMA_REFERENCIA } = await import("./cobrosReglas"), { cifrasRaras } = await import("@shared/cobros"), U = await import("@shared/unicodeNumeros");
      expect(U.NUMEROS_UNICODE).toMatchObject({ version: "17.0.0", origen: "oficial", categorias: ["Nd", "Nl", "No"] });
      // Semilla fija: si algo falla, se repite igual
      let s = 20261229; const azar = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      // La referencia, escrita aquí de la forma más simple: ¿está en la lista?, ¿es 0-9 o de ancho completo?
      const R = U.RANGOS_NUMERO, esN = (cp: number) => { let i = 0, j = R.length - 1; while (i <= j) { const k = (i + j) >> 1; if (cp < R[k][0]) j = k - 1; else if (cp > R[k][1]) i = k + 1; else return true; } return false; };
      const comun = (cp: number) => (cp >= 0x30 && cp <= 0x39) || (cp >= 0xff10 && cp <= 0xff19);
      const esperado = (t: string) => { const cps = Array.from(t, x => x.codePointAt(0)!); return cps.some(cp => esN(cp) && !comun(cp)) && cps.filter(esN).length >= 4; };
      const todos: string[] = []; for (const [a, b] of R) for (let x = a; x <= b; x++) todos.push(String.fromCodePoint(x));
      expect(todos.length).toBe(U.NUMEROS_UNICODE.total);
      const valido = (cp: number) => cp >= 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff);
      const bordes = R.flatMap(([a, b]) => [a - 1, b + 1]).filter(cp => valido(cp) && !esN(cp)).map(cp => String.fromCodePoint(cp));
      const trece = [...Array.from({ length: 10 }, (_, i) => 0x11de0 + i), 0x16ff4, 0x16ff5, 0x16ff6];
      expect(trece.every(esN)).toBe(true); // las 13 de Unicode 17: dígitos Tolong Siki (Nd) y signos Yangqin (Nl), según el UnicodeData.txt oficial
      expect(U.NUMEROS_UNICODE).toMatchObject({ total: 1924, porCategoria: { Nd: 770, Nl: 239, No: 915 }, rangos: 146, fuente: { url: "https://www.unicode.org/Public/17.0.0/ucd/UnicodeData.txt", sha256: "2e1efc1dcb59c575eedf5ccae60f95229f706ee6d031835247d843c11d96470c", bytes: 2198209, lineas: 40575 } });
      const recientes = trece.map(cp => String.fromCodePoint(cp));
      const letras = [..."0001234567890０１９", " ", "-", "#", "P", "ñ", "🧾", "½", "٣", "①", "Ⅻ", "\u200b", "\u200d", "\ufe0f", "\u20e3", "𑷠", "𖿴"];
      const especiales = ["", "3️⃣123456", "PM 0012-3456", "\u200b1234", "12\u200d34", "0000١", "٠٠٠١", "🧾1234", "a١b٢c٣d٤", "１２３٤", "Ⅻ123", "½½½½", "①②③", "𑷠𑷡𑷢", "𑷠𑷡𑷢𑷣", "00𖿴𖿵", "000𖿴𖿵𖿶", "Zelle ８８７７６６５５", "P\u0301M 1234"];
      const textos = [...todos.flatMap(x => [`123${x}`, `12${x}`]), ...bordes.map(x => `123${x}`), ...recientes.map(x => `${x}${x}${x}${x}`), ...especiales,
        ...Array.from({ length: 400 }, () => Array.from({ length: 1 + Math.floor(azar() * 14) }, () => letras[Math.floor(azar() * letras.length)]).join(""))];
      const mal: string[] = []; let raras = 0;
      for (let i = 0; i < textos.length; i += 250) {
        const t = textos.slice(i, i + 250), r = await filas(sql`SELECT ${sql.raw(CIFRAS("j.t"))} AS r, ${sql.raw(CIFRAS_RARAS("j.t"))} AS x FROM JSON_TABLE(${JSON.stringify(t)}, '$[*]' COLUMNS (n FOR ORDINALITY, t varchar(200) CHARACTER SET utf8mb4 PATH '$')) j ORDER BY j.n`);
        t.forEach((y, k) => { const d = String(r[k].r), vale = d.length >= 6 || d.replace(/^0+/, "").length >= 4, e = esperado(y); if (e) raras++; if (c.cifrasDe(y) !== (vale ? d : "") || (Number(r[k].x) === 1) !== e || cifrasRaras(y) !== e) mal.push(`${y} U+${Array.from(y).map(z => z.codePointAt(0)!.toString(16)).join(" ")}`); });
      }
      expect(mal).toEqual([]); expect(raras).toBeGreaterThan(1800);
      // La regla de comparar, escrita otra vez aquí de la forma más simple, y en los dos órdenes
      const fin = (a: string, b: string) => a.length >= 6 && b.length >= 6 && (a.endsWith(b) || b.endsWith(a)), z = (x: string) => x.replace(/^0+/, ""), misma = (a: string, b: string) => (z(a) === z(b) && z(b).length >= 4) || fin(a, b) || fin(z(a), z(b)), cif = (k: number) => Array.from({ length: k }, () => "001275"[Math.floor(azar() * 6)]).join("");
      const dos = Array.from({ length: 600 }, () => { const a = cif(3 + Math.floor(azar() * 9)), b = azar() < 0.6 ? a.slice(-(3 + Math.floor(azar() * 6))) : cif(3 + Math.floor(azar() * 7)); return [a, azar() < 0.3 ? `00${b}` : b]; }), w = await filas(sql`SELECT ${sql.raw(MISMA_REFERENCIA("a", "b"))} AS ida, ${sql.raw(MISMA_REFERENCIA("b", "a"))} AS vuelta FROM (SELECT j.n, ${sql.raw(LEIDA("j.t"))} FROM JSON_TABLE(${JSON.stringify(dos.map(x => x[0]))}, '$[*]' COLUMNS (n FOR ORDINALITY, t varchar(40) CHARACTER SET utf8mb4 PATH '$')) j) a JOIN (SELECT j.n, ${sql.raw(LEIDA("j.t"))} FROM JSON_TABLE(${JSON.stringify(dos.map(x => x[1]))}, '$[*]' COLUMNS (n FOR ORDINALITY, t varchar(40) CHARACTER SET utf8mb4 PATH '$')) j) b ON a.n = b.n ORDER BY a.n`);
      expect(dos.filter(([a, b], i) => Boolean(Number(w[i].ida)) !== misma(a, b) || w[i].ida !== w[i].vuelta)).toEqual([]); expect(dos.filter(([a, b]) => misma(a, b)).length).toBeGreaterThan(50);
    });
    it("todos los puntos de código válidos (1 112 064, dentro y fuera de la lista): la base y la web dicen lo mismo que la lista oficial", async () => {
      const { CIFRAS_RARAS } = await import("./cobrosReglas"), { cifrasRaras } = await import("@shared/cobros"), U = await import("@shared/unicodeNumeros");
      const R = U.RANGOS_NUMERO, esN = (cp: number) => { let i = 0, j = R.length - 1; while (i <= j) { const k = (i + j) >> 1; if (cp < R[k][0]) j = k - 1; else if (cp > R[k][1]) i = k + 1; else return true; } return false; };
      const rara = (cp: number) => esN(cp) && !((cp >= 0x30 && cp <= 0x39) || (cp >= 0xff10 && cp <= 0xff19));
      const cps: number[] = []; for (let c = 0; c <= 0x10ffff; c++) if (c < 0xd800 || c > 0xdfff) cps.push(c);
      expect(cps.length).toBe(1112064);
      const malJs = cps.filter(c => cifrasRaras(`123${String.fromCodePoint(c)}`) !== rara(c) || cifrasRaras(`12${String.fromCodePoint(c)}`)); expect(malJs).toEqual([]);
      const malSql: number[] = []; let si = 0;
      for (let i = 0; i < cps.length; i += 8000) {
        const t = cps.slice(i, i + 8000), r = await filas(sql`SELECT j.n, ${sql.raw(CIFRAS_RARAS("CONCAT('123', j.t)"))} AS x, ${sql.raw(CIFRAS_RARAS("CONCAT('12', j.t)"))} AS y FROM JSON_TABLE(${JSON.stringify(t.map(c => String.fromCodePoint(c)))}, '$[*]' COLUMNS (n FOR ORDINALITY, t varchar(4) CHARACTER SET utf8mb4 PATH '$')) j ORDER BY j.n`);
        expect(r.length).toBe(t.length);
        t.forEach((c, k) => { const x = Number(r[k].x) === 1; if (x) si++; if (x !== rara(c) || Number(r[k].y) === 1) malSql.push(c); });
      }
      expect(malSql.map(c => `U+${c.toString(16)}`)).toEqual([]); expect(si).toBe(U.NUMEROS_UNICODE.total - 20);
    });
    it("cifras de Unicode 17 (Tolong Siki, Yangqin): no entran, y una guardada antes retiene a una comparable sin escribir, en los dos órdenes, a la vez y con su huella", async () => {
      const { COMPROBACIONES } = await import("./cobrosReglas");
      const doce = async () => Number(Object.values((await filas(sql.raw(COMPROBACIONES[11][1])))[0])[0]);
      const avisos = async () => Number((await filas(sql`SELECT (SELECT COUNT(*) FROM adminNotifications) + (SELECT COUNT(*) FROM orderNotifications) AS n`))[0].n);
      for (const cp of [0x11de0, 0x11de9, 0x16ff4, 0x16ff6]) { // dígitos Tolong Siki y signos Yangqin, nuevos en Unicode 17
        const x = String.fromCodePoint(cp), rara = `88${x}${x}${x}${x}`;
        // Nueva: se pide escribirla bien y no se guarda nada
        const o = await nuevoP(), antes = await foto(), av = await avisos(); await expect(cobrar(o, 10, clave(), { referencia: rara }), `U+${cp.toString(16)}`).rejects.toThrow(/No se guardó nada: escríbela con cifras del 0 al 9/); expect(await foto()).toBe(antes); expect(await avisos()).toBe(av);
        // Guardada antes (histórica) y una comparable ahora: se retiene sin escribir, cobrar ni avisar
        const h = await pedido(null, { pago: "pending" }); await db.execute(sql`INSERT INTO orderPayments (orderId, amount, reference, status, source) VALUES (${h}, 10, ${rara}, 'approved', 'admin')`);
        const comparable = `${Date.now()}`.slice(-8), p = await nuevoP(), f0 = await foto(), a0 = await avisos();
        const [e1, e2] = await Promise.all([cobrar(p, 10, clave(), { referencia: comparable }).then(() => null, (z: any) => z), cobrar(p, 10, clave(), { referencia: comparable }).then(() => null, (z: any) => z)]);
        for (const e of [e1, e2]) expect(e, `U+${cp.toString(16)}`).toMatchObject({ motivo: "parecido", message: expect.stringMatching(/no se puede leer entera/) });
        expect(e1.conflicto.huella).toBe(e2.conflicto.huella); expect(await foto()).toBe(f0); expect(await avisos()).toBe(a0);
        // Dos pagos distintos y verificados: con su huella entra una vez, sin cambiar la guardada
        await cobrar(p, 10, clave(), { referencia: comparable, resolucion: { ...quien, huella: e1.conflicto.huella, motivo: "dos_pagos_verificados" } }); expect((await ver(p))[3]).toBe(10);
        expect((await filas(sql`SELECT reference FROM orderPayments WHERE orderId = ${h}`))[0].reference).toBe(rara);
        // Orden inverso: primero la comparable guardada, después la rara (las dos históricas): la comprobación 12 cuenta igual
        const d0 = await doce(), g = await pedido(null, { pago: "pending" }), k = await pedido(null, { pago: "pending" }), r2 = `${Date.now()}`.slice(-8);
        await db.execute(sql`INSERT INTO orderPayments (orderId, amount, reference, status, source) VALUES (${g}, 10, ${r2}, 'approved', 'admin')`); await db.execute(sql`INSERT INTO orderPayments (orderId, amount, reference, status, source) VALUES (${k}, 10, ${rara}, 'approved', 'admin')`);
        const d1 = await doce(); await sin(g); await sin(k);
        const g2 = await pedido(null, { pago: "pending" }), k2 = await pedido(null, { pago: "pending" });
        await db.execute(sql`INSERT INTO orderPayments (orderId, amount, reference, status, source) VALUES (${k2}, 10, ${rara}, 'approved', 'admin')`); await db.execute(sql`INSERT INTO orderPayments (orderId, amount, reference, status, source) VALUES (${g2}, 10, ${r2}, 'approved', 'admin')`);
        expect(await doce()).toBe(d1); expect(d1).toBeGreaterThan(d0); await sin(g2); await sin(k2); await sin(h);
      }
    });
    it("el mismo archivo subido dos veces, por el cliente y por el equipo, con nombres distintos, se reconoce", async () => {
      const png = (x: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(m + x)]).toString("base64"), sube = async (quien: any, fileName: string, x = "") => (await quien.orders[quien === publico ? "uploadReceiptPublic" : "uploadReceipt"]({ fileName, fileType: "image/png", fileBase64: png(x) })).url as string, publico = como(null), equipo = admin();
      const a = await sube(publico, "captura.png"), b = await sube(equipo, `${"otro nombre ".repeat(12)}.png`), d = await sube(publico, "captura.png", "otro"); expect(new Set([a, b, d]).size).toBe(3); expect(a).toMatch(/receipts\/\d+-sha256\.[0-9a-f]{64}-captura/); expect([c.comprobanteDe(a) === c.comprobanteDe(b), c.comprobanteDe(a) === c.comprobanteDe(d)]).toEqual([true, false]);
      await cobrar(await nuevoP(), 10, clave(), { comprobante: a }); const o = await nuevoP(); await expect(cobrar(o, 10, clave(), { comprobante: b })).rejects.toMatchObject({ motivo: "parecido" }); await cobrar(o, 10, clave(), { comprobante: d });
    });
    it("una referencia escrita en la nota no se cuela sin comparar", async () => { const o = await nuevoP(), antes = await foto(); for (const nota of ["Zelle 88776655", "ref 8877 6655", "88-77-66"]) await expect(cobrar(o, 10, clave(), { nota }), nota).rejects.toThrow(/Referencia/); expect(await foto()).toBe(antes); await cobrar(o, 10, clave(), { nota: "Efectivo, 28/12 a las 3" }); });
    it("un pago de antes, aprobado sin anotar el cobro, también cuenta: se compara sin cambiarlo", async () => {
      const r = ref(), viejo = await pedido(null, { pago: "approved", referencia: r }), otro = await pedido(null, { pago: "partial", pagado: 40, recibo: `https://x.test/${m}-antes.png` }), o = await nuevoP(), antes = [await leer(viejo), await leer(otro)];
      const x = await choque(() => cobrar(o, 10, clave(), { referencia: r })); expect(x.coincidencias).toEqual([{ pedido: antes[0].orderNumber, monto: 100, metodo: null, por: "referencia" }]); await expect(cobrar(o, 10, clave(), { comprobante: `https://x.test/${m}-antes.png` })).rejects.toMatchObject({ motivo: "parecido" });
      await cobrar(o, 10, clave(), { referencia: r, resolucion: { ...quien, huella: x.huella, motivo: "dos_pagos_verificados" } }); expect(await resuelto(o)).toMatchObject([{ parecidoOrderId: viejo, parecidoPaymentId: 0, parecidoMonto: "100.00" }]); expect([await leer(viejo), await leer(otro)]).toEqual(antes);
    });
    it("solo sigue quien vio el conflicto: sin huella, inventada, vieja, de otro monto, sin motivo o sin persona, se niega", async () => {
      const r = ref(), p1 = await nuevoP(); await cobrar(p1, 10, clave(), { referencia: r }); const o = await nuevoP(), z = await nuevoP(), x = await choque(() => cobrar(o, 10, clave(), { referencia: r })), y = { ...quien, huella: x.huella, motivo: "dos_pagos_verificados" as const }, antes = await foto();
      for (const malo of [{ distinto: true }, { resolucion: true }, { resolucion: { ...quien, motivo: y.motivo } }, { resolucion: { ...y, huella: "0".repeat(64) } }, { resolucion: { ...y, motivo: "porque sí" } }, { resolucion: { ...y, actorId: 0 } }, { resolucion: { ...y, actorId: undefined } }] as any[]) await expect(cobrar(o, 10, clave(), { referencia: r, ...malo }), JSON.stringify(malo)).rejects.toMatchObject({ motivo: "parecido" });
      await expect(cobrar(o, 11, clave(), { referencia: r, resolucion: y })).rejects.toMatchObject({ motivo: "parecido" }); await expect(cobrar(z, 10, clave(), { referencia: r, resolucion: y })).rejects.toMatchObject({ motivo: "parecido" });
      await expect(cobrar(o, 10, clave(), { referencia: ref(), resolucion: y })).rejects.toThrow(/no hay nada que confirmar/); await expect(cobrar(o, 10, clave(), { metodo: "efectivo", resolucion: y })).rejects.toThrow(/no hay nada que confirmar/); expect(await foto()).toBe(antes);
      // Aparece otra coincidencia después de mirar: lo que confirmó ya no es lo que hay
      await cobrar(z, 5, clave(), { referencia: r, resolucion: { ...quien, motivo: "dos_pagos_verificados", huella: (await choque(() => cobrar(z, 5, clave(), { referencia: r }))).huella } }); const x2 = await choque(() => cobrar(o, 10, clave(), { referencia: r, resolucion: y })); expect(x2.coincidencias).toHaveLength(2);
      const k1 = clave(), d = { referencia: r, resolucion: { ...y, huella: x2.huella } }; expect(await aLaVez(4, () => cobrar(o, 10, k1, d))).toMatchObject({ ok: 4, nuevos: 1 });
      const [cobro] = await filas(sql`SELECT id FROM orderPayments WHERE orderId = ${o}`), anotado = await resuelto(o); expect(anotado).toHaveLength(2); for (const a of anotado) expect(a).toMatchObject({ paymentId: cobro.id, orderId: o, coincide: "referencia", conflicto: x2.huella, motivo: "dos_pagos_verificados", actorId: 77 });
    });
    it("por la ruta: «distinto: true» no sirve, y queda anotada la persona de la sesión, no la que diga la petición", async () => {
      const r = ref(); await cobrar(await nuevoP(), 10, clave(), { referencia: r }); const o = await nuevoP(), k = clave(), en = (x = {}) => admin().orders.registrarAbono({ orderId: o, monto: 10, referencia: r, clave: k, ...x } as any);
      await expect(en({ distinto: true })).rejects.toMatchObject({ code: "CONFLICT" }); const e = await en().then(() => null, (z: any) => z.cause); await expect(en({ resolver: { huella: e.conflicto.huella, motivo: "otro" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await en({ resolver: { huella: e.conflicto.huella, motivo: "dos_pagos_verificados", actorId: 999 } }); expect(await en({ resolver: { huella: e.conflicto.huella, motivo: "dos_pagos_verificados" } })).toMatchObject({ repetido: true }); expect(await resuelto(o)).toMatchObject([{ actorId: 1, motivo: "dos_pagos_verificados" }]);
      const url = `https://x.test/${m}-ruta.png`, a = await pedido(null, { pagado: 100, recibo: url }), b = await pedido(null, { pagado: 100, recibo: url }); await admin().orders.verifyPayment({ orderId: a, approved: true, revision: await revision(a), monto: 100 }); const v = { orderId: b, approved: true, revision: await revision(b), monto: 100 }, e2 = await admin().orders.verifyPayment(v).then(() => null, (z: any) => z.cause); await admin().orders.verifyPayment({ ...v, resolver: { huella: e2.conflicto.huella, motivo: "archivo_equivocado" } });
      expect(await admin().orders.verifyPayment(v)).toMatchObject({ repetido: true }); expect(await resuelto(b)).toMatchObject([{ parecidoOrderId: a, coincide: "comprobante", actorId: 1 }]);
    });
    it("un solo pago para varios pedidos no se puede sumar por ninguna ruta ni función: no escribe, no acredita y no avisa", async () => {
      const COMPARTIDO = "un_pago_varios_pedidos", url = `https://x.test/${m}-compartido.png`, r = ref(), [ca, cb] = [await cosplayer(), await cosplayer()];
      // Dos personas aprueban a la vez el mismo comprobante en dos pedidos: entra uno
      const a = await pedido(ca, { pagado: 100, recibo: url }), b = await pedido(cb, { pagado: 100, recibo: url }), va = await revision(a), vb = await revision(b);
      expect(await aLaVez(2, i => aprobar([a, b][i], 100, [va, vb][i]))).toMatchObject({ ok: 1 }); const [gana, queda, cq] = (await ver(a))[3] === 100 ? [a, b, cb] : [b, a, ca]; expect((await ver(gana))[3]).toBe(100);
      const v = { orderId: queda, approved: true, revision: queda === a ? va : vb, monto: 100 }, suyo = async (f: () => Promise<any>) => (await f().then(() => null, (z: any) => z.cause)).conflicto.huella as string;
      await cobrar(await nuevoP(), 10, clave(), { referencia: r }); const o = await nuevoP(), ab = await pedido(null, { pago: "pending" }), abonoId = await abono(ab, 20, { reference: r });
      const g = await admin().encargos.crear({ clave: clave(), customerName: "Eva", customerEmail: `res${++n}.${m}@x.test`, title: `${m} casco`, total: 50 }), e = { clave: clave(), customerName: "Luis", customerEmail: `res${++n}.${m}@x.test`, title: `${m} botas`, total: 50, pagoInicial: { monto: 25, referencia: r } };
      const rutas: [string, (x: any) => Promise<any>][] = [
        ["orders.verifyPayment", x => admin().orders.verifyPayment({ ...v, ...x })],
        ["orders.registrarAbono", x => admin().orders.registrarAbono({ orderId: o, monto: 10, referencia: r, clave: clave(), ...x })],
        ["orders.aprobarAbono", x => admin().orders.aprobarAbono({ id: abonoId, monto: 20, ...x })],
        ["orders.createManual", x => admin().orders.createManual({ clave: clave(), customerName: "Ana", customerEmail: `ana.${m}@x.test`, items: [{ productName: "x", quantity: 1, price: "10.00" }], total: "10", paymentReference: r, ...x })],
        ["encargos.crear", x => admin().encargos.crear({ ...e, ...x })],
        ["encargos.registrarPago", x => admin().encargos.registrarPago({ id: g.id, monto: 25, referencia: r, clave: clave(), ...x })],
      ];
      const conResolver = Object.entries((router as any)._def.procedures).filter(([, p]: any) => p._def.inputs.some((i: any) => i?.shape?.resolver)).map(([k]) => k).sort(); expect(conResolver).toEqual(rutas.map(x => x[0]).sort());
      const antes = await foto(), avisos = { ...correos };
      for (const [nombre, llamar] of rutas) {
        const huella = await suyo(() => llamar({}));   // el conflicto es real y está al día: lo único que no vale es el motivo
        const x = await aLaVez(3, () => llamar({ resolver: { huella, motivo: COMPARTIDO } })); expect([nombre, x.ok]).toEqual([nombre, 0]);
        await expect(llamar({ resolver: { huella, motivo: COMPARTIDO } }), nombre).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("conciliarse aparte") });
      }
      // Sin pasar por la ruta tampoco, ni con una huella vieja
      const h = await suyo(() => rutas[0][1]({})), h2 = await suyo(() => rutas[1][1]({}));
      for (const huella of [h, "0".repeat(64)]) await expect(aprobar(queda, 100, v.revision, { resolucion: { ...quien, huella, motivo: COMPARTIDO } })).rejects.toMatchObject({ motivo: "parecido", message: c.PAGO_COMPARTIDO });
      await expect(cobrar(o, 10, clave(), { referencia: r, resolucion: { ...quien, huella: h2, motivo: COMPARTIDO } })).rejects.toThrow(c.PAGO_COMPARTIDO);
      await new Promise(x => setTimeout(x, 100)); expect(await foto()).toBe(antes); expect(correos).toEqual(avisos); expect([await ver(queda), await ganado(cq)]).toEqual([["pending", "verifying", 100, 0], NADA]);
      // Con lo mismo delante, una coincidencia que no era el mismo pago sí se resuelve, y queda anotada
      await rutas[0][1]({ resolver: { huella: h, motivo: "archivo_equivocado" } }); expect((await ver(queda))[3]).toBe(100); expect(await ganado(cq)).toEqual(UNA); expect(await resuelto(queda)).toMatchObject([{ parecidoOrderId: gana, coincide: "comprobante", motivo: "archivo_equivocado", actorId: 1 }]);
    });
    it("una venta y un encargo nuevos se pueden resolver aunque el pedido se cree en el mismo paso", async () => {
      const r = ref(); await cobrar(await nuevoP(), 10, clave(), { referencia: r }); const v = { clave: clave(), customerName: "Ana", customerEmail: `res${++n}.${m}@x.test`, items: [{ productName: "x", quantity: 1, price: "10.00" }], total: "10", paymentReference: r };
      const e = await admin().orders.createManual(v).then(() => null, (z: any) => z.cause); const x = await admin().orders.createManual({ ...v, resolver: { huella: e.conflicto.huella, motivo: "dos_pagos_verificados" } }); expect(await resuelto(x.id)).toHaveLength(1); expect(await admin().orders.createManual(v)).toMatchObject({ repetido: true, id: x.id });
      const g = { clave: clave(), customerName: "Luis", customerEmail: `res${++n}.${m}@x.test`, title: `${m} capa`, total: 50, pagoInicial: { monto: 25, referencia: r } }, e3 = await admin().encargos.crear(g).then(() => null, (z: any) => z.cause); expect(await filas(sql`SELECT COUNT(*) AS n FROM quotes WHERE title = ${g.title}`)).toEqual([{ n: 0 }]); expect((await admin().encargos.crear({ ...g, resolver: { huella: e3.conflicto.huella, motivo: "dos_pagos_verificados" } })).pago).toMatchObject({ pagado: 25 });
    });
    it("si falla al anotar la decisión no queda ni el cobro ni la decisión, y el reintento sale completo una vez", async () => {
      const r = ref(); await cobrar(await nuevoP(), 10, clave(), { referencia: r }); const a = await cosplayer(), o = await pedido(a, { pago: "pending" }), x = await choque(() => cobrar(o, 100, clave(), { referencia: r })), k = clave(), d = { referencia: r, resolucion: { ...quien, huella: x.huella, motivo: "dos_pagos_verificados" as const } };
      for (const donde of ["pagoCoincidencias", "cosplayTicketLedger"]) { const antes = await foto(); await db.execute(sql.raw(`CREATE TRIGGER falla_res BEFORE INSERT ON ${donde} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla'`)); try { await expect(cobrar(o, 100, k, d)).rejects.toThrow(/no quedó nada a medias/); } finally { await db.execute(sql.raw("DROP TRIGGER falla_res")); } expect(await foto()).toBe(antes); }
      await cobrar(o, 100, k, d); expect(await ganado(a)).toEqual(UNA); expect(await resuelto(o)).toHaveLength(1);
    });
  });

  describe("el estado sale de los cobros anotados", () => {
    it("los abonos simultáneos no se pisan ni pasan del total", async () => {
      const a = await cosplayer(), o = await pedido(a, { pago: "pending" });
      expect((await aLaVez(5, () => cobrar(o, 10))).ok).toBe(5); expect(await ver(o)).toEqual(["pending", "partial", 50, 50]);
      expect((await aLaVez(5, () => cobrar(o, 50))).ok).toBe(1); expect(await ver(o)).toEqual(["pending", "approved", 100, 100]); expect(await ganado(a)).toEqual(UNA);
      await expect(cobrar(o, 0.01)).rejects.toThrow(/pagado por completo/);
      const p = await pedido(null, { pago: "pending" }), x = await abono(p, 100), y = await abono(p, 100);
      expect((await aLaVez(2, i => c.aprobarAbono([x, y][i], { monto: 100 }))).ok).toBe(1); expect(await ver(p)).toEqual(["pending", "approved", 100, 100]);
    });
    it("con $40 cobrados de $100, ni un centavo más de $60 por ningún camino", async () => {
      const q = await pedido(null, { pago: "pending" }); await cobrar(q, 40); const x = await abono(q, 60), antes = await foto();
      await expect(cobrar(q, 60.01)).rejects.toThrow(/supera el saldo pendiente \(\$60\.00\)/); await expect(abono(q, 60.01)).rejects.toThrow(/supera/); expect(await foto()).toBe(antes);
      await cobrar(q, 0.01); await expect(c.aprobarAbono(x, { monto: 60 })).rejects.toThrow(/supera el saldo pendiente \(\$59\.99\)/); expect(await ver(q)).toEqual(["pending", "partial", 40.01, 40.01]);
    });
    it("montos imposibles se niegan antes de escribir", async () => {
      const o = await pedido(null, { pago: "pending" }), antes = await foto();
      for (const x of [0, -5, NaN, Infinity, 0.001, 10.005, 1e9, "10" as any]) await expect(cobrar(o, x)).rejects.toThrow(); expect(await foto()).toBe(antes);
    });
    it("abono de antes sin anotar + 60: no queda pagado, no se inventa el que falta y no se paga comisión", async () => {
      const a = await cosplayer(), o = await pedido(a, { pago: "partial", pagado: 40 }), antes = await foto();
      await expect(cobrar(o, 60)).rejects.toMatchObject({ motivo: "conciliar" }); expect(await foto()).toBe(antes); expect(await dinero(o)).toMatchObject({ conciliar: true, cobrado: 0, borrable: false });
      // Al cliente no se le acepta otro pago por algo que quizá ya pagó; uno que ya había mandado se conserva sin aprobar
      await expect(abono(o, 60)).rejects.toMatchObject({ motivo: "conciliar" }); expect(await foto()).toBe(antes); const ab = Number((await filas(sql`INSERT INTO orderPayments (orderId, amount, status, source) VALUES (${o}, 60, 'pending', 'cliente')`) as any).insertId); await expect(c.aprobarAbono(ab, { monto: 60 })).rejects.toMatchObject({ motivo: "conciliar" }); await c.revisarComisiones(false);
      expect(await ver(o)).toEqual(["pending", "partial", 40, 0]); expect(await ganado(a)).toEqual(NADA); expect(await motivo(o)).toBeNull();
    });
    it("cobros que suman de más, negativos o en un pedido sin pagar: en espera, sin tocar nada", async () => {
      for (const [x, montos] of [[{ pago: "partial", pagado: 40 }, [50]], [{ pago: "partial", pagado: 40 }, [60, -20]], [{ pago: "pending" }, [40]], [{ pago: "verifying", pagado: 60 }, [40]], [{ pago: "approved", pagado: 100 }, [60]]] as const) {
        const a = await cosplayer(), o = await pedido(a, x as any); for (const y of montos) await db.execute(sql`INSERT INTO orderPayments (orderId, amount, status, source) VALUES (${o}, ${y}, 'approved', 'admin')`);
        const r = await revision(o), antes = await foto(); await expect(cobrar(o, 10)).rejects.toThrow(); if (x.pago === "verifying") for (const si of [true, false]) await expect(c.verifyOrderPayment(o, si, { revision: r, monto: 60 })).rejects.toMatchObject({ motivo: "conciliar" });
        await c.revisarComisiones(false); expect(await foto()).toBe(antes); expect(await dinero(o)).toMatchObject({ conciliar: true });
      }
    });
    it("un «pagado» de antes sin cobros anotados se conserva igual y no paga comisión", async () => {
      const a = await cosplayer(), o = await pedido(a, { pago: "approved" }); await pedido(a, { pago: "approved", pagado: 100, estado: "cancelled" }); await c.revisarComisiones(false); expect(await ganado(a)).toEqual(NADA); expect(await ver(o)).toEqual(["pending", "approved", 0, 0]);
      await expect(c.comprobarEstadoDePago(await pedido(null, { pago: "pending" }), "approved")).rejects.toThrow(/Registra el cobro/);
    });
    it("un cancelado no se cobra ni revive; un entregado se cobra y sigue entregado", async () => {
      const a = await cosplayer(), o = await pedido(a, { estado: "cancelled" }); await expect(aprobar(o)).rejects.toThrow(/cancelado/); await expect(cobrar(await pedido(a, { estado: "cancelled", pago: "pending" }), 100)).rejects.toThrow(/cancelado/);
      expect((await ver(o))[0]).toBe("cancelled"); expect(await ganado(a)).toEqual(NADA);
      const b = await cosplayer(), p = await pedido(b, { estado: "delivered" }); await aprobar(p); expect(await ver(p)).toEqual(["delivered", "approved", 100, 100]); expect(await ganado(b)).toEqual(UNA);
    });
    it("un regalo de total cero se aprueba con cero, y solo él", async () => {
      const o = await pedido(null, { total: 0 }), p = await pedido(null); await aprobar(o, 0); expect(await ver(o)).toEqual(["preparing", "approved", 0, 0]); await expect(aprobar(p, 0)).rejects.toThrow(/cuánto llegó/); expect((await ver(p))[1]).toBe("verifying");
    });
    it("cancelar y aprobar a la vez: siempre queda cancelado, con todo o con nada", async () => {
      const { updateOrderStatus } = await import("./db");
      for (let i = 0; i < 8; i++) { const a = await cosplayer(), o = await pedido(a), r = await revision(o); const [x] = await Promise.allSettled([aprobar(o, 100, r), updateOrderStatus(o, "cancelled")]); const v = await ver(o), g = await ganado(a); expect(v[0]).toBe("cancelled"); expect([v[1], g]).toEqual(x.status === "fulfilled" ? ["approved", UNA] : ["verifying", NADA]); }
    });
  });

  describe("se aprueba lo que se revisó", () => {
    const comprobante = (i: number) => ({ receiptUrl: `https://x.test/${m}-${i}.png`, paymentReference: `R${i}`, receiptHolder: "Ana" });
    it("si el cliente cambia el comprobante, la revisión vieja no aprueba ni rechaza, y no avisa", async () => {
      const a = await cosplayer(), o = await pedido(a, { pagado: 100, recibo: "https://x.test/viejo.png" }), vieja = await revision(o); await c.submitOrderReceipt(o, comprobante(1)); const antes = await foto();
      for (const approved of [true, false]) { await expect(admin().orders.verifyPayment({ orderId: o, approved, revision: vieja, monto: 100 })).rejects.toMatchObject({ code: "CONFLICT" }); }
      expect(await foto()).toBe(antes); expect(correos.cliente).toBe(0); expect(await ganado(a)).toEqual(NADA);
      await admin().orders.verifyPayment({ orderId: o, approved: true, revision: await revision(o), monto: 100 }); expect(correos.cliente).toBe(1); expect(await ganado(a)).toEqual(UNA);
    });
    it("cada dato que se ve cambia la revisión", async () => {
      const o = await pedido(null, { pagado: 40, recibo: "https://x.test/a.png", referencia: "1" }), vistas = new Set([await revision(o)]);
      for (const x of ["amountPaid = 41", "total = 101", "paymentReference = '2'", "receiptUrl = 'https://x.test/b.png'", "receiptHolder = 'Otro'", "paymentMethod = 'zelle'", "status = 'preparing'"]) { await db.execute(sql.raw(`UPDATE orders SET ${x} WHERE id = ${o}`)); vistas.add(await revision(o)); }
      expect(vistas.size).toBe(8); expect(await revision(o)).toBe(await revision(o));
    });
    it("comprobante nuevo y aprobación a la vez: gana uno, y nunca se aprueba lo que nadie vio", async () => {
      for (let i = 0; i < 8; i++) {
        const o = await pedido(null, { pagado: 100, recibo: `https://x.test/uno-${m}-${i}.png` }), r = await revision(o); const [ap, su] = await Promise.allSettled([aprobar(o, 100, r), c.submitOrderReceipt(o, comprobante(100 + i))]);
        const p = await filas(sql`SELECT receiptUrl FROM orderPayments WHERE orderId = ${o}`); expect([ap.status, su.status].filter(x => x === "fulfilled")).toHaveLength(1);
        expect(p).toEqual(ap.status === "fulfilled" ? [{ receiptUrl: `https://x.test/uno-${m}-${i}.png` }] : []);
      }
    });
    it("dos paneles: la misma decisión se repite sin efecto y la contraria se niega", async () => {
      const o = await pedido(null, { pagado: 100 }), r = await revision(o); expect(await aLaVez(2, i => c.verifyOrderPayment(o, i === 0, { revision: r, monto: 100 }))).toMatchObject({ ok: 1, nuevos: 1 });
      const p = await pedido(null, { pagado: 100 }), rp = await revision(p); await aprobar(p, 100, rp); expect(await aprobar(p, 100, rp)).toMatchObject({ repetido: true, completo: true }); await expect(aprobar(p, 90, rp)).rejects.toMatchObject({ motivo: "revision" }); await expect(rechazar(p, rp)).rejects.toMatchObject({ motivo: "revision" });
    });
    it("rechazar quita lo declarado y deja pagar otra vez; el mismo comprobante reenviado es otra revisión", async () => {
      const a = await cosplayer(), o = await pedido(a, { pagado: 100 }); await c.submitOrderReceipt(o, comprobante(5)); const r1 = await revision(o); await rechazar(o, r1); expect(await rechazar(o, r1)).toMatchObject({ repetido: true }); expect(await ver(o)).toEqual(["pending", "rejected", 0, 0]);
      expect(await c.submitOrderReceipt(o, comprobante(5))).toEqual({ repetido: false }); expect(await c.submitOrderReceipt(o, comprobante(5))).toEqual({ repetido: true }); expect((await dinero(o)).reportado).toBeNull();   // lo que dijo la primera vez ya no vale
      const r2 = await revision(o); expect(r2).not.toBe(r1); await expect(aprobar(o, 100, r1)).rejects.toMatchObject({ motivo: "revision" });
      // Rechazado y reenviado otra vez, sin cambiar ni una letra: sigue siendo una revisión nueva, que se puede aprobar
      await rechazar(o, r2); await c.submitOrderReceipt(o, comprobante(5)); const r3 = await revision(o); expect(r3).not.toBe(r2); await expect(aprobar(o, 100, r2)).rejects.toMatchObject({ motivo: "revision" }); await aprobar(o, 100, r3); expect(await ganado(a)).toEqual(UNA);
    });
    it("se cobra lo que se confirmó, no lo que dijo el cliente; sin monto no se aprueba", async () => {
      const a = await cosplayer(), o = await pedido(a, { pagado: 100 }), r = await revision(o); for (const x of [undefined, NaN, -1, 101] as any[]) await expect(c.verifyOrderPayment(o, true, { revision: r, monto: x })).rejects.toThrow(); expect((await ver(o))[1]).toBe("verifying");
      await aprobar(o, 35, r); expect(await ver(o)).toEqual(["preparing", "partial", 35, 35]); expect((await leer(o)).notes).toMatch(/reportó \$100\.00 y se confirmó \$35\.00/); expect(await ganado(a)).toEqual(NADA);
      await expect(admin().orders.verifyPayment({ orderId: o, approved: true } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });   // una pestaña vieja
    });
    it("abonos: otro monto no aprueba; repetir devuelve lo mismo; lo contrario se niega", async () => {
      const o = await pedido(null, { pago: "pending" }), x = await abono(o, 40), y = await abono(o, 30); await expect(c.aprobarAbono(x, { monto: 41 })).rejects.toMatchObject({ motivo: "revision" }); await expect(c.aprobarAbono(x, {} as any)).rejects.toThrow();
      await c.aprobarAbono(x, { monto: 40 }); expect(await c.aprobarAbono(x, { monto: 40 })).toMatchObject({ repetido: true, pagado: 40 }); await expect(c.rechazarAbono(x)).rejects.toThrow(/aprobado/);
      expect([await c.rechazarAbono(y), await c.rechazarAbono(y)]).toEqual([{ repetido: false }, { repetido: true }]); await expect(c.aprobarAbono(y, { monto: 30 })).rejects.toThrow(/rechazado/); expect(await ver(o)).toEqual(["pending", "partial", 40, 40]);
    });
    it("con un pago del cliente sin revisar no se suma otro, y lo reportado más lo nuevo no pasa del total", async () => {
      const p = await pedido(null, { pagado: 40 }), x = await abono(p, 60); await expect(c.aprobarAbono(x, { monto: 60 })).rejects.toThrow(/sin revisar/); await expect(cobrar(p, 60)).rejects.toThrow(/sin revisar/); await expect(abono(p, 61)).rejects.toThrow(/supera el saldo/);
    });
  });

  describe("todo o nada", () => {
    it("un fallo en cualquier paso no deja nada, y el reintento con la misma clave sale completo", async () => {
      const pasos = ["orderPayments", "pagoClaves", "comisionesPedido", "cosplayTicketLedger"];
      for (const [i, donde] of [...pasos.map(x => ["INSERT", x]), ["UPDATE", "pagoClaves"], ["UPDATE", "orders"], ["UPDATE", "cosplayers"]].entries()) {
        const a = await cosplayer(), o = await pedido(a, { pago: "pending" }), k = clave(), antes = await foto(), nombre = `falla_${i}`;
        await db.execute(sql.raw(`CREATE TRIGGER ${nombre} BEFORE ${donde[0]} ON ${donde[1]} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla'`));
        try { await expect(cobrar(o, 100, k)).rejects.toThrow(/no quedó nada a medias/); } finally { await db.execute(sql.raw(`DROP TRIGGER ${nombre}`)); }
        expect(await foto()).toBe(antes); await cobrar(o, 100, k); expect(await ver(o)).toEqual(["pending", "approved", 100, 100]); expect(await ganado(a)).toEqual(UNA);
      }
    });
    it("si los avisos fallan, el cobro y la comisión ya están guardados", async () => {
      const a = await cosplayer(), o = await pedido(a), av = await import("./_core/notification"); vi.mocked(av.notifyCosplayReferralEarned).mockRejectedValueOnce(new Error("sin correo")); vi.spyOn(console, "error").mockImplementation(() => {}); await aprobar(o).catch(() => {}); vi.mocked(console.error).mockRestore(); expect(await ver(o)).toEqual(["preparing", "approved", 100, 100]); expect(await ganado(a)).toEqual(UNA);
    });
  });

  describe("encargos y cotizaciones", () => {
    const cotizar = async (x = {}) => (await import("./db")).createQuote({ title: `${m} ${++n}`, customerName: "Ana", customerEmail: `cot${n}.${m}@x.test`, items: [{ concepto: "Casco", cantidad: 1, precio: "100.00" }], ...x }) as Promise<any>;
    const pagar = (q: any, x = {}) => como(null).quotes.pay({ token: q.token, customerName: "Ana Prueba", customerEmail: q.customerEmail, elapsedMs: 9000, ...x });
    const cot = async (id: number) => (await filas(sql`SELECT status, orderId FROM quotes WHERE id = ${id}`))[0];
    it("primer pago desde el enlace: por revisar, no pagada; al confirmarlo cambia sola", async () => {
      const q = await cotizar(); await pagar(q, { amountPaid: "100.00" }); const x = await cot(q.id); expect(x.status).toBe("verifying");
      expect(await como(null).quotes.byToken({ token: q.token })).toMatchObject({ pagado: 0, saldoPendiente: 0, enRevision: { monto: 100 }, conPedido: true });
      expect((await (await import("./encargos")).listarEncargos()).find((e: any) => e.id === q.id)).toMatchObject({ pagado: 0, reportado: 100, etapa: "por_cobrar", porVerificar: 1 });
      await expect(admin().quotes.setStatus({ id: q.id, status: "paid" })).rejects.toMatchObject({ code: "CONFLICT" }); await aprobar(x.orderId, 100); expect((await cot(q.id)).status).toBe("paid");
      const s = await cotizar(); await expect(admin().quotes.setStatus({ id: s.id, status: "paid" })).rejects.toMatchObject({ code: "CONFLICT" }); await admin().quotes.setStatus({ id: s.id, status: "cancelled" }); await admin().quotes.setStatus({ id: s.id, status: "sent" }); expect((await cot(s.id)).status).toBe("sent");
    });
    it("enlace y panel a la vez, tres rondas: un solo pedido por cotización", async () => {
      for (let i = 0; i < 3; i++) { const q = await cotizar(); await Promise.allSettled([pagar(q), pagar(q), c.registrarPagoCotizacion(q.id, 100, { clave: clave() }), c.registrarPagoCotizacion(q.id, 100, { clave: clave() })]);
        const os = await filas(sql`SELECT o.id FROM orders o WHERE o.notes LIKE ${`%${q.quoteNumber}%`}`); expect(os).toHaveLength(1); expect((await cot(q.id)).orderId).toBe(os[0].id); expect((await ver(os[0].id))[3]).toBeLessThanOrEqual(100); }
    });
    it("el enlace no dice «pagado» ni pide otro pago por dinero de antes sin anotar", async () => {
      const caso = async (pago: string, pagado: number, filasDe: number[] = []) => { const q = await cotizar(), o = await pedido(null, { pago, pagado, correo: q.customerEmail }); await db.execute(sql`UPDATE quotes SET orderId = ${o}, status = ${pago === "approved" ? "paid" : "partial"} WHERE id = ${q.id}`); for (const x of filasDe) await db.execute(sql`INSERT INTO orderPayments (orderId, amount, status, source) VALUES (${o}, ${x}, 'approved', 'admin')`); return { q, o }; };
      for (const [pago, pagado, fs, registrado] of [["partial", 40, [], 40], ["approved", 0, [], 100], ["approved", 100, [60], 100], ["partial", 40, [50], 40]] as const) {
        const { q, o } = await caso(pago, pagado, [...fs]), v = await como(null).quotes.byToken({ token: q.token }); expect(v).toMatchObject({ pagado: 0, saldoPendiente: 0, enRevision: null, conciliar: { registrado }, conPedido: true }); const antes = await foto();
        await expect(como(null).quotes.payBalance({ token: q.token, amount: "10.00", clave: clave(), elapsedMs: 9000 })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(pago === "approved" ? /./ : /No pagues otra vez/) }); expect(await foto()).toBe(antes);
        const mio = (await (await import("./encargos")).misEncargos(q.customerEmail))[0]; expect(mio).toMatchObject({ conciliar: true, pagado: 0 }); void o;
      }
      const { q } = await caso("partial", 40, [40]), v = await como(null).quotes.byToken({ token: q.token }); expect(v).toMatchObject({ pagado: 40, saldoPendiente: 60, conciliar: null, pagosAbiertos: true }); await como(null).quotes.payBalance({ token: q.token, amount: "60.00", clave: clave(), elapsedMs: 9000 }); expect(await como(null).quotes.byToken({ token: q.token })).toMatchObject({ pagado: 40, saldoPendiente: 0, enRevision: { monto: 60 } });
    });
    it("corregir, poner cupón o cambiar el estado mientras el cliente paga: nunca quedan dos precios ni vuelve a «enviada»", async () => {
      const d = await import("./db"); let conPago = 0;
      for (let i = 0; i < 24; i++) {
        const q = await cotizar(), pct = `CUP${m}${i}`.toUpperCase(); if (i % 4 === 1) await db.insert(t.giftCards).values({ code: pct, amount: "0.00", discountType: "percent", discountPercent: "50", maxUses: 1, status: "active", notes: m } as any);
        const otra = [() => admin().quotes.edit({ id: q.id, items: [{ concepto: "Otro", cantidad: 1, precio: "10.00" }] }), () => d.aplicarCuponACotizacion(q.token, pct), () => admin().quotes.setStatus({ id: q.id, status: i % 8 === 2 ? "draft" : "sent" }), () => admin().quotes.setStatus({ id: q.id, status: "cancelled" })][i % 4];
        const pago = i % 2 ? () => pagar(q) : () => c.registrarPagoCotizacion(q.id, 10, { clave: clave() }); const [p, z] = i % 3 ? await Promise.allSettled([pago(), otra()]) : (await Promise.allSettled([otra(), pago()])).reverse();
        const [x] = await filas(sql`SELECT q.status, q.total, q.orderId, q.couponCode, o.total AS cobra, (SELECT GROUP_CONCAT(i.productName) FROM orderItems i WHERE i.orderId = o.id) AS lleva, q.items FROM quotes q LEFT JOIN orders o ON o.id = q.orderId WHERE q.id = ${q.id}`);
        if (x.orderId) { conPago++; expect(p.status).toBe("fulfilled"); expect([i, x.cobra]).toEqual([i, x.total]); expect(x.lleva).toBe((typeof x.items === "string" ? JSON.parse(x.items) : x.items)[0].concepto); expect(["verifying", "partial", "paid"], `${i}`).toContain(x.status); }
        if (i % 4 === 1) expect((await filas(sql`SELECT currentUses AS u FROM giftCards WHERE code = ${pct}`))[0].u).toBe(x.couponCode ? 1 : 0); if (i % 4 === 0 && z.status === "fulfilled") expect(Number(x.total)).toBe(10);
      }
      expect(conPago).toBeGreaterThan(8); await db.execute(sql`DELETE FROM giftCards WHERE notes = ${m}`);
    });
    it("si el pedido aparece justo mientras se cancela o se corrige, manda el pedido", async () => {
      const mysql = (await import("mysql2/promise")).default;
      for (const accion of [(id: number) => admin().quotes.setStatus({ id, status: "cancelled" }), (id: number) => admin().quotes.setStatus({ id, status: "draft" }), (id: number) => admin().quotes.edit({ id, items: [{ concepto: "Otro", cantidad: 1, precio: "10.00" }] })]) {
        const q = await cotizar(), o = await pedido(null, { pago: "verifying", pagado: 100 }), otra = await mysql.createConnection(URL_PRUEBAS!);
        try {
          await otra.beginTransaction(); await otra.query("SELECT id FROM quotes WHERE id = ? FOR UPDATE", [q.id]);
          let listo = false; const r = accion(q.id).then(() => "pasó", (e: any) => e.code).finally(() => { listo = true; });
          await new Promise(x => setTimeout(x, 400)); expect(listo).toBe(false);   // ya leyó que no había pedido, y espera
          await otra.query("UPDATE quotes SET orderId = ? WHERE id = ?", [o, q.id]); await otra.commit();
          expect(await r).toBe("CONFLICT"); expect((await filas(sql`SELECT orderId, status, total FROM quotes WHERE id = ${q.id}`))[0]).toMatchObject({ orderId: o, status: "sent", total: "100.00" });
        } finally { await otra.end(); }
      }
    });
    it("con un pago enviado no se corrige ni se cancela", async () => { const q = await cotizar(); await pagar(q); const antes = await foto(); await expect(admin().quotes.edit({ id: q.id, title: "Otro" })).rejects.toMatchObject({ code: "CONFLICT" }); await expect(admin().quotes.setStatus({ id: q.id, status: "cancelled" })).rejects.toMatchObject({ code: "CONFLICT" }); expect(await foto()).toBe(antes); });
    it("abonos de un encargo: misma clave una vez, 40 + 60 completa, y rechazado se puede volver a pagar", async () => {
      const q = await cotizar(), k = clave(); expect(await aLaVez(4, () => c.registrarPagoCotizacion(q.id, 40, { clave: k }))).toMatchObject({ ok: 4, nuevos: 1 }); await c.registrarPagoCotizacion(q.id, 60, { clave: clave() }); expect((await ver((await cot(q.id)).orderId)).slice(1)).toEqual(["approved", 100, 100]);
      const s = await cotizar(); await pagar(s); const o = (await cot(s.id)).orderId; await rechazar(o); expect((await cot(s.id)).status).toBe("rejected"); expect((await como(null).quotes.byToken({ token: s.token })).saldoPendiente).toBe(100);
      const p = { token: s.token, amount: "100.00", elapsedMs: 9000, clave: clave(), paymentReference: "77771111" }; correos.dueno = 0; await como(null).quotes.payBalance(p); await como(null).quotes.payBalance(p); expect(correos.dueno).toBe(1);
      const [ab] = await filas(sql`SELECT id FROM orderPayments WHERE orderId = ${o} AND status = 'pending'`); await c.aprobarAbono(ab.id, { monto: 100 }); expect((await cot(s.id)).status).toBe("paid");
    });
    it("un encargo con la inicial pagada se crea una vez, y si el cobro falla no queda el encargo", async () => {
      const e = await import("./encargos"), d = { clave: clave(), customerName: "Luis", customerEmail: `enc${++n}.${m}@x.test`, title: `${m} espada`, total: 50, pagoInicial: { monto: 25 } }; const r = await aLaVez(4, () => e.crearEncargo(d)); expect(r.ok).toBe(4); expect(await filas(sql`SELECT COUNT(*) AS n FROM quotes WHERE title = ${d.title}`)).toEqual([{ n: 1 }]);
      const t2 = `${m} roto`; await expect(e.crearEncargo({ ...d, clave: clave(), title: t2, pagoInicial: { monto: 51 } })).rejects.toThrow(/supera/); expect(await filas(sql`SELECT COUNT(*) AS n FROM quotes WHERE title = ${t2}`)).toEqual([{ n: 0 }]);
    });
  });

  describe("un pedido sin un estado de pago conocido", () => {
    const VACIOS = [null, ""] as const;   // "" es lo que deja MySQL sin modo estricto al escribir un estado que no existe
    let suelta: any; beforeAll(async () => { suelta = await (await import("mysql2/promise")).default.createConnection(URL_PRUEBAS!); await suelta.query("SET SESSION sql_mode = ''"); }); afterAll(async () => { await suelta?.end(); });
    const dejar = async (id: number, e: null | "") => { await suelta.query("UPDATE orders SET paymentStatus = ? WHERE id = ?", [e === null ? null : "otro", id]); expect((await leer(id)).paymentStatus).toBe(e); };
    const cotizado = async () => { const q = await (await import("./db")).createQuote({ title: `${m} ${++n}`, customerName: "Ana", customerEmail: `se${n}.${m}@x.test`, items: [{ concepto: "Casco", cantidad: 1, precio: "100.00" }] }) as any; return q as { id: number; token: string }; };
    const antiSpam = { hp: "", elapsedMs: 9000 };

    it("ninguna operación de dinero lo toca: ni cobra, ni rechaza, ni revive, ni acredita, ni borra, ni avisa", async () => {
      for (const e of VACIOS) for (const [nombre, x, anotado, recibo] of [["vacío del todo", { pago: "pending" }, 0, undefined], ["dice que pagó", { pagado: 100 }, 0, "https://x.test/v.png"], ["cobrado y anotado", { pago: "pending" }, 100, undefined], ["abonado y anotado", { pago: "pending" }, 40, undefined], ["cancelado", { pago: "pending", estado: "cancelled" }, 0, undefined]] as const) {
        const a = await cosplayer(), q = await cotizado(), o = await pedido(null, { ...x, recibo: recibo && `${recibo}?${++n}` }), email = `dueno${++n}.${m}@x.test`;
        await db.execute(sql`INSERT INTO users (openId, name, email, role) VALUES (${email}, 'D', ${email}, 'user')`); const u = (await filas(sql`SELECT id, openId, role, email FROM users WHERE email = ${email}`))[0];
        if (anotado) await cobrar(o, anotado); await db.execute(sql`UPDATE orders SET userId = ${u.id}, referralCosplayerId = ${a} WHERE id = ${o}`); await db.execute(sql`UPDATE quotes SET orderId = ${o}, status = 'sent' WHERE id = ${q.id}`);
        const abonoId = Number((await filas(sql`INSERT INTO orderPayments (orderId, amount, status, source) VALUES (${o}, 10, 'pending', 'cliente')`) as any).insertId);
        await dejar(o, e); const r = await revision(o), num = (await leer(o)).orderNumber, envio = { receiptUrl: "https://x.test/n.png", paymentReference: "123456", receiptHolder: "Ana" };
        Object.assign(correos, { cliente: 0, cosplayer: 0, dueno: 0, envio: 0 }); const antes = await foto();
        const intentos: [string, () => Promise<any>][] = [
          ["aprobar lo reportado", () => admin().orders.verifyPayment({ orderId: o, approved: true, revision: r, monto: 100 })], ["rechazar lo reportado", () => admin().orders.verifyPayment({ orderId: o, approved: false, revision: r })],
          ["sumar un abono", () => admin().orders.registrarAbono({ orderId: o, monto: 10, clave: clave() })], ["aprobar un abono", () => admin().orders.aprobarAbono({ id: abonoId, monto: 10 })], ["rechazar un abono", () => c.rechazarAbono(abonoId)],
          ["cobrar el encargo", () => admin().encargos.registrarPago({ id: q.id, monto: 10, clave: clave() })], ["cancelar la cotización", () => admin().quotes.setStatus({ id: q.id, status: "cancelled" })], ["darla por pagada", () => admin().quotes.setStatus({ id: q.id, status: "paid" })],
          ["el cliente paga el saldo", () => como(null).quotes.payBalance({ token: q.token, amount: "10.00", clave: clave(), ...antiSpam })], ["el cliente manda otro comprobante", () => como(u).orders.submitReceipt({ orderId: o, ...envio })],
          ["marcarlo pagado", () => admin().orders.updatePaymentStatus({ orderId: o, paymentStatus: "approved" })], ["marcarlo pendiente", () => admin().orders.updatePaymentStatus({ orderId: o, paymentStatus: "pending" })], ["eliminarlo", () => admin().orders.delete({ id: o })], ["quitar su comisión", () => c.descartarComision(num, "cancelado")],
        ];
        for (const [que, f] of intentos) { const y = await f().then(() => "se hizo", (z: any) => z.code ?? z.motivo); expect([nombre, e, que, y]).toEqual([nombre, e, que, expect.stringMatching(/^(CONFLICT|conciliar)$/)]); }
        for (const que of [intentos[8], intentos[9]]) await expect(que[1]()).rejects.toMatchObject({ message: expect.stringMatching(/No pagues otra vez/) });
        const rev = await c.revisarComisiones(false); expect(rev.pendientes.some(p => p.orderId === o)).toBe(false);
        expect(await foto()).toBe(antes); expect(correos).toEqual({ cliente: 0, cosplayer: 0, dueno: 0, envio: 0 }); expect(await ganado(a)).toEqual(NADA);
        // Lo que ve cada quien: retenido, sin «pagado», sin saldo por pagar y sin invitar a otro pago
        expect(await dinero(o)).toMatchObject({ conciliar: true, borrable: false, cobrado: anotado, reportado: undefined }); expect(await como(null).quotes.byToken({ token: q.token })).toMatchObject({ pagado: 0, saldoPendiente: 0, enRevision: null, conciliar: { registrado: 0 } });
        expect((await como(u).orders.myOrders()).items[0]).toMatchObject({ id: o, conciliar: true, paymentStatus: e }); expect((await (await import("./encargos")).listarEncargos()).find((z: any) => z.id === q.id)).toMatchObject({ conciliar: true, pagado: 0 });
      }
    }, 60_000);
    it("sin ningún otro rastro de dinero tampoco se elimina: no se sabe si se cobró", async () => {
      for (const e of VACIOS) { const o = await pedido(null, { pago: "pending" }); expect((await dinero(o)).borrable).toBe(true); await dejar(o, e); expect((await dinero(o)).borrable).toBe(false); await expect(admin().orders.delete({ id: o })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/no se sabe.*Archívalo/) }); expect(await leer(o)).toBeTruthy(); }
    });
    it("los resúmenes no lo suman ni como cobrado ni como pendiente: solo dicen cuántos hay", async () => {
      const d = await import("./db"), leerTodo = async () => { const mes = (await d.ventasPorMes(1)).at(0); return { r: await d.getFinanceSummary(), mes: [mes?.ingresos, mes?.pendiente], caja: (await d.getDashboardMetrics()).totalRevenue, porPagar: await d.getPendingPaymentsCount(), bandeja: (await d.resumenPendientesPedidos()).pagos }; };
      const ids = [await pedido(null, { pago: "rejected" }), await pedido(null, { pago: "rejected", pagado: 40 })]; await db.execute(sql`UPDATE orders SET archived = 1 WHERE id IN (${ids[0]}, ${ids[1]})`); await db.execute(sql`UPDATE orders SET status = 'cancelled' WHERE id IN (${ids[0]}, ${ids[1]})`); const antes = await leerTodo();
      await db.execute(sql`UPDATE orders SET archived = 0, status = 'preparing' WHERE id IN (${ids[0]}, ${ids[1]})`); await dejar(ids[0], null); await dejar(ids[1], "");
      expect(await leerTodo()).toEqual({ ...antes, r: { ...antes.r, sinEstado: antes.r.sinEstado + 2 }, bandeja: antes.bandeja + 2 });
    });
    it("eliminar a un cosplayer no le quita el código a un pedido que no se sabe si está pagado", async () => {
      const d = await import("./db"), a = await cosplayer(), [x, y, z, w] = [await pedido(a), await pedido(a), await pedido(a), await pedido(a, { pago: "approved", pagado: 100 })]; await dejar(x, null); await dejar(y, "");
      expect(await d.resumenAntesDeEliminar(a)).toMatchObject({ pedidosSinPagar: 1 }); await d.deleteCosplayer(a); expect(await Promise.all([x, y, z, w].map(async i => (await leer(i)).referralCosplayerId))).toEqual([a, a, null, a]);
    });
    it("si queda vacío mientras se aprueba, o con la revisión de antes en la mano, no se guarda nada; al volver, sí", async () => {
      for (const e of VACIOS) {
        const a = await cosplayer(), o = await pedido(a, { pagado: 100 }), r = await revision(o); await dejar(o, e); const antes = await foto(); expect(await aLaVez(4, i => (i % 2 ? aprobar(o, 100, r) : cobrar(o, 100)))).toMatchObject({ ok: 0 }); expect(await foto()).toBe(antes);
        await db.execute(sql`UPDATE orders SET paymentStatus = 'verifying' WHERE id = ${o}`);
        const otra = await (await import("mysql2/promise")).default.createConnection(URL_PRUEBAS!); try {
          await otra.query("SET SESSION sql_mode = ''"); await otra.beginTransaction(); await otra.query("UPDATE orders SET paymentStatus = ? WHERE id = ?", [e === null ? null : "otro", o]); let listo = false; const van = aLaVez(3, () => aprobar(o, 100, r)).finally(() => { listo = true; });
          await new Promise(x => setTimeout(x, 300)); expect(listo).toBe(false); await otra.commit(); expect(await van).toMatchObject({ ok: 0 }); expect(await ganado(a)).toEqual(NADA); expect((await ver(o)).slice(1)).toEqual([e, 100, 0]);
        } finally { await otra.end(); }
        await db.execute(sql`UPDATE orders SET paymentStatus = 'verifying' WHERE id = ${o}`); expect(await aLaVez(4, () => aprobar(o, 100, r))).toMatchObject({ ok: 4, nuevos: 1 }); expect(await ganado(a)).toEqual(UNA);
      }
    });
    it("su comprobante o su referencia pueden ser de un pago ya contado: en otro pedido se detiene hasta que alguien lo mire", async () => {
      for (const e of VACIOS) {
        const url = `https://x.test/${m}-${++n}.png`, r = `${Date.now()}${++n}`.slice(-9), v = await pedido(null, { pagado: 30, recibo: url, referencia: r }); await dejar(v, e); const o = await pedido(null, { pago: "pending" }), antes = await foto(), num = (await leer(v)).orderNumber;
        const x = await cobrar(o, 10, clave(), { referencia: `PM ${r}` }).then(() => null, (z: any) => z); expect(x).toMatchObject({ motivo: "parecido", message: expect.stringMatching(/por conciliar/), conflicto: { coincidencias: [{ pedido: num, monto: 30, por: "referencia" }] } }); await expect(cobrar(o, 10, clave(), { comprobante: url })).rejects.toMatchObject({ motivo: "parecido" }); expect(await foto()).toBe(antes);
        await cobrar(o, 10, clave(), { referencia: `PM ${r}`, resolucion: { huella: x.conflicto.huella, motivo: "dos_pagos_verificados", actorId: 7 } }); expect((await ver(o))[3]).toBe(10); expect((await leer(v)).paymentStatus).toBe(e);
      }
      const p = await pedido(null, { pago: "pending", referencia: "555666777" }); await cobrar(await pedido(null, { pago: "pending" }), 10, clave(), { referencia: "555666777" }); expect((await ver(p))[1]).toBe("pending");   // la de un pedido sin pagar no estorba
    });
    it("un pedido nuevo siempre nace con su estado, también si no se escribe", async () => {
      await db.execute(sql`INSERT INTO orders (orderNumber, customerName, customerEmail, total, subtotal) VALUES (${`IW-${m}-d`}, 'x', ${`${m}@x.test`}, 10, 10)`); const [o] = await filas(sql`SELECT id, paymentStatus FROM orders WHERE orderNumber = ${`IW-${m}-d`}`); expect(o.paymentStatus).toBe("pending"); await cobrar(o.id, 10); expect((await ver(o.id)).slice(1)).toEqual(["approved", 10, 10]);
    });
  });

  describe("lo que envía el cliente cabe entero o no se guarda", () => {
    const anti = { hp: "", elapsedMs: 9000 }, largo = (s: string) => Array.from(s).length, REFS = ["7".repeat(200), "🧾".repeat(200), "ñ".repeat(100) + "e\u0301".repeat(50), `  ${"x".repeat(196)}  `];
    const URLS = (k: number) => { const b = `https://cdn.test/receipts/${m}-${k}-`; return [b.padEnd(500, "a"), b + "🧾".repeat(500 - b.length), `${b}sha256.${"ab".repeat(32)}-`.padEnd(496, "z") + ".png"]; };
    const producto = async () => { const s = `${m}-p${++n}`; await db.execute(sql`INSERT INTO products (name, slug, price, stock, status) VALUES (${s}, ${s}, 10, 5, 'published')`); return Number((await filas(sql`SELECT id FROM products WHERE slug = ${s}`))[0].id); };
    const stock = async (id: number) => Number((await filas(sql`SELECT stock FROM products WHERE id = ${id}`))[0].stock);
    const guardado = async (o: number) => { const x = await leer(o); return [x.paymentReference, x.receiptHolder, x.receiptUrl]; };
    afterAll(async () => { await db.execute(sql`DELETE FROM orderItems WHERE productId IN (SELECT id FROM products WHERE slug LIKE ${`${m}-p%`})`); await db.execute(sql`DELETE FROM products WHERE slug LIKE ${`${m}-p%`}`); });

    it("en la tienda, en la cotización y al subirlo después: 200, 200 y 500 caracteres llegan intactos; uno más se rechaza sin tocar nada", async () => {
      const email = `ev${++n}.${m}@x.test`; await db.execute(sql`INSERT INTO users (openId, name, email, role) VALUES (${email}, 'E', ${email}, 'user')`); const u = (await filas(sql`SELECT id, openId, role, email FROM users WHERE email = ${email}`))[0], prod = await producto();
      const { createQuote } = await import("./db"), datos = () => ({ customerName: "Eva Paz", customerEmail: `ev${++n}.${m}@x.test` });
      const rutas: [string, (d: any) => Promise<number>][] = [
        ["orders.create", async d => (await como(null).orders.create({ ...datos(), subtotal: "10.00", total: "10.00", items: [{ productId: prod, productName: "x", price: "10.00", quantity: 1 }], ...d })).id],
        ["quotes.pay", async d => { const q = await createQuote({ title: `${m} ${++n}`, items: [{ concepto: "Casco", cantidad: 1, precio: "100.00" }] }) as any; await como(null).quotes.pay({ token: q.token, ...datos(), ...anti, ...d }); return Number((await filas(sql`SELECT orderId FROM quotes WHERE id = ${q.id}`))[0].orderId); }],
        ["orders.submitReceipt", async d => { const o = await pedido(null, { pago: "pending" }); await db.execute(sql`UPDATE orders SET userId = ${u.id} WHERE id = ${o}`); await como(u).orders.submitReceipt({ orderId: o, ...d }); return o; }],
      ];
      for (const [ruta, enviar] of rutas) for (let i = 0; i < REFS.length; i++) {
        const d = { paymentReference: REFS[i], receiptHolder: REFS[(i + 1) % REFS.length], receiptUrl: URLS(++n)[i % 3] }; expect([largo(d.paymentReference), largo(d.receiptHolder), largo(d.receiptUrl)]).toEqual([200, 200, 500]);
        await db.execute(sql`UPDATE products SET stock = 5 WHERE id = ${prod}`);
        const o = await enviar(d); expect(await guardado(o), ruta).toEqual([d.paymentReference, d.receiptHolder, d.receiptUrl]); expect(c.comprobanteDe((await leer(o)).receiptUrl)).toBe(c.comprobanteDe(d.receiptUrl));
        const mal: [string, any][] = [["La referencia", { paymentReference: d.paymentReference + "🧾" }], ["El titular", { receiptHolder: d.receiptHolder + "x" }], ["El enlace", { receiptUrl: d.receiptUrl + "a" }], ["La referencia", { paymentReference: "123\uD83E" }], ["La referencia", { paymentReference: "9".repeat(3000) }]];
        const hay = async () => [await foto(), await stock(prod), await filas(sql`SELECT COUNT(*) AS n FROM users`), { ...correos }];
        for (const [que, cambio] of mal) {
          let antes: any, q: any; const previo = ruta === "quotes.pay" ? (q = await createQuote({ title: `${m} ${++n}`, items: [{ concepto: "Casco", cantidad: 1, precio: "100.00" }] }), null) : ruta === "orders.submitReceipt" ? o : null; antes = await hay();
          const p = ruta === "quotes.pay" ? como(null).quotes.pay({ token: q.token, ...datos(), ...anti, ...d, ...cambio }) : ruta === "orders.submitReceipt" ? como(u).orders.submitReceipt({ orderId: previo!, ...d, ...cambio }) : enviar({ ...d, ...cambio });
          await expect(p, `${ruta} ${que}`).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(new RegExp(`^${que}.*No se guardó nada`)) }); expect(await hay(), `${ruta} ${que}`).toEqual(antes);
        }
      }
      // Sin pasar por la ruta, tampoco
      const o = await pedido(null, { pago: "pending" }), antes = await foto(); await expect(c.submitOrderReceipt(o, { paymentReference: "1".repeat(201), receiptHolder: "a", receiptUrl: "https://x.test/a" })).rejects.toBeInstanceOf(c.CobroNoValido); await expect((await import("./db")).createOrder({ ...datos(), subtotal: "1", total: "1", items: [], receiptUrl: `https://x.test/${"a".repeat(500)}` })).rejects.toThrow(/No se guardó nada/); expect(await foto()).toBe(antes);
    }, 60_000);
    it("al aprobar pasa entero al cobro, y los enlaces que genera la web siempre caben y conservan su huella", async () => {
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`${m}-largo`)]).toString("base64"), sube = async (fileName: string) => (await como(null).orders.uploadReceiptPublic({ fileName, fileType: "image/png", fileBase64: png })).url as string;
      const a = await sube(`${"ñ🧾 ".repeat(60)}.png`), b = await sube("x.png"); expect(a.length).toBeLessThan(230); expect(a).not.toBe(b); expect(c.comprobanteDe(a)).toMatch(/^sha256\.[0-9a-f]{64}$/); expect(c.comprobanteDe(a)).toBe(c.comprobanteDe(b));
      const r = `${Date.now()}${"🧾".repeat(180)}`, o = await pedido(null, { pago: "pending" }); await c.submitOrderReceipt(o, { receiptUrl: a, paymentReference: r, receiptHolder: "É".repeat(200) }); await aprobar(o, 100);
      expect((await filas(sql`SELECT reference, holder, receiptUrl FROM orderPayments WHERE orderId = ${o}`))[0]).toEqual({ reference: r, holder: "É".repeat(200), receiptUrl: a });
      const p = await pedido(null, { pago: "pending" }); await c.submitOrderReceipt(p, { receiptUrl: b, paymentReference: "sin número", receiptHolder: "x" }); await expect(aprobar(p, 100)).rejects.toMatchObject({ motivo: "parecido" });
    });
  });

  describe("quitar una comisión de la lista", () => {
    const num = async (id: number) => (await leer(id)).orderNumber;
    it("mira otra vez con el pedido bloqueado: si el motivo cambió, no quita nada", async () => {
      const a = await cosplayer(), o = await pedido(a, { pago: "pending" }); await db.execute(sql`UPDATE comisionesControl SET modo = 'retener' WHERE id = 1`); await cobrar(o, 100); await expect(c.descartarComision(await num(o), "cancelado")).rejects.toThrow(/sí corresponde/);
      await db.execute(sql`UPDATE orders SET status = 'cancelled' WHERE id = ${o}`); await expect(c.descartarComision(await num(o), "del_guild")).rejects.toMatchObject({ motivo: "revision" }); expect(await c.descartarComision(await num(o), "cancelado")).toMatchObject({ ok: true, repetido: false }); expect(await c.descartarComision(await num(o), "cancelado")).toMatchObject({ repetido: true });
      // Descartada es para siempre: reabrir el pedido y revisar no la resucita, y se conserva de quién era
      await db.execute(sql`UPDATE orders SET status = 'preparing' WHERE id = ${o}`); await db.execute(sql`UPDATE comisionesControl SET modo = 'activa' WHERE id = 1`); await c.revisarComisiones(false); expect(await ganado(a)).toEqual(NADA); expect((await leer(o)).referralCosplayerId).toBe(a);
    });
    it("acreditar, quitar y cancelar a la vez: nunca las dos cosas", async () => {
      const { updateOrderStatus } = await import("./db");
      for (let i = 0; i < 8; i++) { const a = await cosplayer(), o = await pedido(a, { pago: "pending" }); await db.execute(sql`UPDATE comisionesControl SET modo = 'retener' WHERE id = 1`); await cobrar(o, 100); await db.execute(sql`UPDATE comisionesControl SET modo = 'activa' WHERE id = 1`); const k = await num(o);
        await Promise.allSettled([c.revisarComisiones(false), updateOrderStatus(o, "cancelled").then(() => c.descartarComision(k, "cancelado")), c.revisarComisiones(false)]); const e = await motivo(o); expect(await ganado(a)).toEqual(e?.estado === "acreditada" ? UNA : NADA); expect(["acreditada", "descartada"]).toContain(e?.estado); }
    });
  });

  describe("eliminar un pedido", () => {
    it("con cualquier rastro de dinero se niega y no se pierde nada", async () => {
      const a = await cosplayer(), casos = [await pedido(null, { pago: "approved" }), await pedido(null, { pago: "partial", pagado: 40 }), await pedido(null), await pedido(null, { pago: "pending", pagado: 5 }), await pedido(null, { pago: "rejected", pagado: 5 }), await pedido(null, { pago: "pending", recibo: "https://x.test/z.png" }), await pedido(null, { pago: "approved", total: 0 })];
      const p = await pedido(a, { pago: "pending" }); await cobrar(p, 100); const q = await pedido(null, { pago: "pending" }); await abono(q, 5); const r = await pedido(null, { pagado: 9 }); await rechazar(r); casos.push(p, q, r);
      const l = await pedido(a, { pago: "pending" }); await db.execute(sql`INSERT INTO cosplayTicketLedger (cosplayerId, amount, type, ledgerType, description) VALUES (${a}, 1, 'earned', 'tickets', ${`Tickets por venta — Orden ${(await leer(l)).orderNumber}`})`); casos.push(l);
      for (const o of casos) { if (o !== l) expect((await dinero(o)).borrable, String(o)).toBe(false); const antes = await foto(); await expect(admin().orders.delete({ id: o }), String(o)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/Archívalo/) }); expect(await foto()).toBe(antes); }
      await db.execute(sql`DELETE FROM cosplayTicketLedger WHERE cosplayerId = ${a} AND description LIKE ${`%${(await leer(l)).orderNumber}`}`);
    });
    it("sin dinero sí se elimina; y borrar y cobrar a la vez no deja un cobro sin pedido", async () => {
      const o = await pedido(null, { pago: "pending" }); expect((await dinero(o)).borrable).toBe(true); expect(await admin().orders.delete({ id: o })).toEqual({ ok: true }); expect(await admin().orders.delete({ id: o })).toEqual({ ok: false });
      const v = { clave: clave(), customerName: "Ana", customerEmail: `sin${++n}.${m}@x.test`, items: [{ productName: "x", quantity: 1, price: "10.00" }], total: "10", paymentStatus: "pending" as const }, r = await admin().orders.createManual(v); expect(await admin().orders.delete({ id: r.id })).toEqual({ ok: true });
      await expect(admin().orders.createManual(v)).rejects.toMatchObject({ code: "CONFLICT" });   // la misma petición no la vuelve a crear
      for (let i = 0; i < 8; i++) { const p = await pedido(null, { pago: "pending" }); await Promise.allSettled([c.borrarPedido(p), cobrar(p, 10)]); const [x] = await filas(sql`SELECT (SELECT COUNT(*) FROM orders WHERE id = ${p}) AS o, (SELECT COUNT(*) FROM orderPayments WHERE orderId = ${p}) AS c, (SELECT COUNT(*) FROM pagoClaves WHERE orderId = ${p}) AS k`); expect([[1, 1, 1], [0, 0, 0]]).toContainEqual([x.o, x.c, x.k]); }
    });
  });

  describe("cobros cerrados", () => {
    it("nadie cobra ni acredita, y quien cierra espera a los que ya iban", async () => {
      const a = await cosplayer(), o = await pedido(a), p = await pedido(null, { pago: "pending" }), r = await revision(o); await db.execute(sql`UPDATE comisionesControl SET cobros = 'cerrados' WHERE id = 1`); const antes = await foto();
      for (const fn of [() => aprobar(o, 100, r), () => cobrar(p, 1), () => abono(p, 1), () => c.borrarPedido(p), () => c.submitOrderReceipt(o, { receiptUrl: "https://x.test/1", paymentReference: "1", receiptHolder: "1" }), () => c.revisarComisiones(false)]) await expect(fn()).rejects.toBeInstanceOf(c.CobrosCerrados);
      expect(await foto()).toBe(antes); expect((await dinero(p)).revision).toBeNull(); expect(await c.revisarComisiones(true)).toMatchObject({ cerrado: true });
      await f.abrirCobrosDePrueba(); const s = await pedido(null, { pago: "pending" }); const van = aLaVez(12, () => cobrar(s, 1)); await new Promise(x => setTimeout(x, 25)); await db.execute(sql`UPDATE comisionesControl SET cobros = 'cerrados' WHERE id = 1`); const alCerrar = await ver(s); const v = await van; expect(await ver(s)).toEqual(alCerrar); expect(alCerrar[2]).toBe(v.ok); expect(v.errores.every(e => /mantenimiento/.test(e))).toBe(true);
    });
  });
});
