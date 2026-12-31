/** La base de los cobros: qué se exige, qué pasa si falta algo, y qué rutas se cierran */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import express from "express";
import http from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "./routers";
import { AVISO_COBROS } from "./errores";
import { mueveDinero, ponerEsquema } from "./esquemaEstado";

const procedimientos = (appRouter as any)._def.procedures as Record<string, any>;
const QUIEN = { nadie: null, cliente: { id: 5, role: "user" }, tienda: { id: 6, role: "user", adminApps: "tienda" }, guild: { id: 8, role: "user", adminApps: "guild" }, fest: { id: 7, role: "user", adminApps: "fest" }, web: { id: 9, role: "user", adminApps: "web" }, todas: { id: 10, role: "user", adminApps: "tienda,fest,guild,web" }, admin: { id: 1, role: "admin" } } as const;
let s: http.Server, quien: keyof typeof QUIEN = "nadie";
const llamar = (ruta: string, cuerpo: unknown = {}) => new Promise<{ status: number; msg: string }>((ok, no) => {
  const q = http.request({ port: (s.address() as any).port, path: `/t/${ruta}`, method: "POST", headers: { "content-type": "application/json" } }, r => { let t = ""; r.on("data", d => (t += d)); r.on("end", () => ok({ status: r.statusCode!, msg: JSON.parse(t).error?.json?.message ?? "" })); });
  q.on("error", no); q.end(JSON.stringify({ json: cuerpo }));
});
beforeAll(async () => {
  const app = express(); app.use(express.json());
  app.use("/t", createExpressMiddleware({ router: appRouter, createContext: ({ req, res }: any) => ({ req, res, user: QUIEN[quien] }) as any }));
  s = app.listen(0); await new Promise(r => s.on("listening", r));
});
afterAll(() => { s.close(); });

describe("rutas que mueven dinero", () => {
  const rutas = Object.keys(procedimientos).filter(mueveDinero);
  it("están todas, y ninguna es de solo ver", () => {
    expect(rutas.sort()).toEqual(["comisiones.descartar", "comisiones.pagar", "cosplay.deleteCosplayer", "cosplay.processWithdrawal", "cosplay.requestWithdrawal", "encargos.crear", "encargos.registrarPago", "orders.aprobarAbono", "orders.createManual", "orders.delete", "orders.rechazarAbono", "orders.registrarAbono", "orders.submitReceipt", "orders.verifyPayment", "quotes.pay", "quotes.payBalance", "quotes.setStatus"]);
    for (const r of rutas) expect([r, procedimientos[r]._def.type]).toEqual([r, "mutation"]);
  });
  it("sin base comprobada responden 503 antes de leer lo que se mandó; sin permiso, se dice eso y no cómo está la base", async () => {
    const db = await import("./db"), base = vi.spyOn(db, "getDb").mockResolvedValue(null as any); vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const publicas = new Set(["quotes.pay", "quotes.payBalance"]), conSesion = new Set(["orders.submitReceipt", "cosplay.requestWithdrawal"]);
      for (const r of rutas) {
        quien = "admin"; expect([r, await llamar(r)]).toEqual([r, { status: 503, msg: AVISO_COBROS }]);
        quien = "nadie"; expect([r, (await llamar(r)).status]).toEqual([r, publicas.has(r) ? 503 : 401]);
        quien = "cliente"; expect([r, (await llamar(r)).status]).toEqual([r, publicas.has(r) || conSesion.has(r) ? 503 : 403]);
      }
    } finally { base.mockRestore(); vi.mocked(console.error).mockRestore(); }
  });
});

describe("reinicio masivo de la boletería", () => {
  it("nadie puede: ningún rol, ni el administrador, y sin tocar la base", async () => {
    ponerEsquema({ estado: "listo", paso: null, codigo: null }); const base = vi.spyOn(await import("./db"), "getDb").mockResolvedValue(null as any);
    try {
      for (const q of Object.keys(QUIEN) as (keyof typeof QUIEN)[]) { quien = q; expect([q, (await llamar("tickets.reiniciar2027", { confirmo: "BORRAR" })).status]).toEqual([q, q === "nadie" ? 401 : 403]); }
      expect(base).not.toHaveBeenCalled(); expect(await import("./beneficios")).not.toHaveProperty("reiniciarCon2027");
    } finally { base.mockRestore(); }
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("la base de los cobros (base de datos real)", () => {
  let db: any, e: typeof import("./cobrosEsquema"), f: typeof import("./cobros.fixture"), c: typeof import("./cobros");
  const filas = async (q: any) => ((await db.execute(q)) as any)[0] as any[], correr = async (...qs: string[]) => { for (const q of qs) await db.execute(sql.raw(q)); };
  const m = `esq${Date.now()}`; let pedido = 0;
  const dinero = async () => JSON.stringify(await Promise.all(["orders", "cosplayers"].map(t => filas(sql.raw(`SELECT * FROM ${t} ORDER BY 1`)))));
  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS; db = await (await import("./db")).getDb(); e = await import("./cobrosEsquema"); f = await import("./cobros.fixture"); c = await import("./cobros"); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "log").mockImplementation(() => {});
    pedido = Number((await filas(sql`INSERT INTO orders (orderNumber, customerName, customerEmail, status, paymentStatus, total, subtotal, amountPaid) VALUES (${`IW-${m}`}, 'Prueba', ${`${m}@x.test`}, 'pending', 'pending', 100, 100, 0)`) as any).insertId);
  });
  afterAll(async () => { if (!db) return; await f.crearTablasDePrueba(); await db.execute(sql`DELETE FROM orderPayments WHERE orderId = ${pedido}`); await db.execute(sql`DELETE FROM orders WHERE id = ${pedido}`); vi.restoreAllMocks(); });

  it("la web no crea nada: sin tablas queda cerrada, y sigue sin tablas", async () => {
    for (const t of f.TABLAS_COBROS) await correr(`DROP TABLE IF EXISTS ${t}`);
    expect((await e.estadoCobros()).estado).toBe("sin_preparar"); await expect(c.registrarAbono(pedido, 1, { clave: `${m}-1` })).rejects.toBeInstanceOf(c.CobrosCerrados); expect(await c.revisarComisiones(true)).toMatchObject({ pendientes: [], cerrado: true }); expect((await c.dineroDe([(await filas(sql`SELECT * FROM orders WHERE id = ${pedido}`))[0]])).get(pedido)?.revision).toBeNull();
    expect(await filas(sql`SELECT TABLE_NAME AS t FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('comisionesPedido','pagoClaves','pagoCoincidencias','comisionesControl')`)).toEqual([]);
  });
  it("recién creadas nacen cerradas y reteniendo; abrir sin corte no abre", async () => {
    await f.crearTablasDePrueba(); expect(await e.revisarCobros(db)).toEqual({ estado: "cerrados", problemas: [] }); expect(await filas(sql`SELECT cobros, modo, corteOrderId FROM comisionesControl`)).toEqual([{ cobros: "cerrados", modo: "retener", corteOrderId: null }]);
    await correr("UPDATE comisionesControl SET cobros = 'abiertos'"); expect((await e.revisarCobros(db)).estado).toBe("sin_preparar"); await f.crearTablasDePrueba(); await f.abrirCobrosDePrueba(); expect((await e.revisarCobros(db)).estado).toBe("abiertos");
  });
  const roturas: [string, string[], string[]?][] = [
    ...["comisionesPedido", "pagoClaves", "pagoCoincidencias", "comisionesControl"].flatMap((t): [string, string[]][] => [[`falta ${t}`, [`DROP TABLE ${t}`]], [`${t} en MyISAM`, [`ALTER TABLE ${t} ENGINE = MyISAM`]], [`${t} sin llave primaria`, [`ALTER TABLE ${t} DROP PRIMARY KEY`]]]),
    ["comisión sin número único", ["ALTER TABLE comisionesPedido DROP KEY uq_comision_numero"]], ["número único a medias", ["ALTER TABLE comisionesPedido DROP KEY uq_comision_numero, ADD UNIQUE KEY uq_comision_numero (orderNumber(8))"]], ["único cambiado por índice normal", ["ALTER TABLE comisionesPedido DROP KEY uq_comision_numero, ADD KEY uq_comision_numero (orderNumber)"]],
    ["cobro sin clave única", ["ALTER TABLE pagoClaves DROP KEY uq_clave_cobro"]], ["columna de menos", ["ALTER TABLE pagoClaves DROP COLUMN huella"]], ["monto con otro tipo", ["ALTER TABLE comisionesPedido MODIFY monto float NOT NULL"]], ["estado sin «descartada»", ["ALTER TABLE comisionesPedido MODIFY estado enum('acreditada','retenida') NOT NULL"]], ["columna que admite vacío", ["ALTER TABLE pagoClaves MODIFY huella char(64) NULL"]],
    ["control vacío", ["DELETE FROM comisionesControl"]], ["dos controles", ["INSERT INTO comisionesControl (id) VALUES (2)"]], ["corte a medias", ["UPDATE comisionesControl SET corteLedgerId = NULL"]], ["activa sin corte", ["UPDATE comisionesControl SET corteLedgerId = NULL, corteOrderId = NULL"]],
    ...["orderPayments", "cosplayTicketLedger"].map((t): [string, string[], string[]] => [`${t} en MyISAM`, [`ALTER TABLE ${t} ENGINE = MyISAM`], [`ALTER TABLE ${t} ENGINE = InnoDB`]]),
    ...["orders", "orderItems", "orderPayments", "quotes", "cosplayers", "cosplayTicketLedger"].map((t): [string, string[], string[]] => [`falta ${t}`, [`RENAME TABLE ${t} TO ${t}_fuera`], [`RENAME TABLE ${t}_fuera TO ${t}`]]),
  ];
  it.each(roturas)("%s: cerrado del todo y sin escribir; al arreglarlo vuelve solo", async (_n, romper, arreglar) => {
    await f.crearTablasDePrueba(); await f.abrirCobrosDePrueba(); const antes = await dinero();
    await correr(...romper);
    try {
      const r = await e.revisarCobros(db); expect(r.estado).toBe("sin_preparar"); expect(r.problemas.length).toBeGreaterThan(0);
      await expect(c.registrarAbono(pedido, 1, { clave: `${m}-x` })).rejects.toBeInstanceOf(c.CobrosCerrados); await expect(c.revisarComisiones(false)).rejects.toBeInstanceOf(c.CobrosCerrados);
    } finally { if (arreglar) await correr(...arreglar); else await f.crearTablasDePrueba(); }
    if (!arreglar) await f.abrirCobrosDePrueba();
    expect(await dinero()).toBe(antes); expect((await e.revisarCobros(db)).estado).toBe("abiertos");
  });
  it("se comprueba en cada cobro, no solo al arrancar", async () => {
    await f.crearTablasDePrueba(); await f.abrirCobrosDePrueba(); await c.registrarAbono(pedido, 1, { clave: `${m}-a1` }); await correr("ALTER TABLE pagoClaves DROP KEY uq_clave_cobro"); await expect(c.registrarAbono(pedido, 1, { clave: `${m}-a2` })).rejects.toBeInstanceOf(c.CobrosCerrados);
    await correr("ALTER TABLE pagoClaves ADD UNIQUE KEY uq_clave_cobro (paymentId)"); await c.registrarAbono(pedido, 1, { clave: `${m}-a2` }); expect(await filas(sql`SELECT amountPaid FROM orders WHERE id = ${pedido}`)).toEqual([{ amountPaid: "2.00" }]);
  });
});
