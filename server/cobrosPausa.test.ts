/** La versión en pausa frente a cada estado de su base: sin las tablas, con ellas, con el corte puesto y «abiertos», e incompatible */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { appRouter } from "./routers";
import { getDb } from "./db";
import { estadoCobros, estadoReciente, exigirCobros, revisarCobros } from "./cobrosEsquema";
import { TABLAS_COBROS, abrirCobrosDePrueba, crearTablasDePrueba } from "./cobros.fixture";
import { AVISO_COBROS, CobrosCerrados, mueveDinero } from "./mantenimiento";

const URL = process.env.TEST_DATABASE_URL;
const rutas = Object.keys((appRouter as any)._def.procedures).filter(mueveDinero);
const yo = () => appRouter.createCaller({ user: { id: 1, role: "admin" }, req: { headers: {}, socket: {} } } as any) as any;
const filas = async (q: any) => ((await (await getDb())!.execute(q)) as any)[0] as any[];
const quitar = async () => { for (const t of TABLAS_COBROS) await filas(sql.raw(`DROP TABLE IF EXISTS ${t}`)); };
const DINERO = ["orders", "orderPayments", "quotes", "cosplayers", "cosplayTicketLedger", "cosplayCashWithdrawals"];
const existen = async () => (await filas(sql`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`)).map(x => x.t as string).filter(t => TABLAS_COBROS.includes(t)).sort();
const foto = async () => JSON.stringify(await Promise.all([...DINERO, ...await existen()].map(t => filas(sql.raw(`SELECT * FROM ${t} ORDER BY 1`)))));

describe.skipIf(!URL)("cobros en pausa (base de datos real)", () => {
  let pedido = 0, cosplayer = 0;
  beforeAll(async () => {
    process.env.DATABASE_URL = URL; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "log").mockImplementation(() => {});
    cosplayer = Number((await filas(sql`INSERT INTO cosplayers (applicationId, artisticName, referralCode, username, isActive, tier) VALUES (0, 'Pausa', ${`P${Date.now()}`}, ${`p${Date.now()}`}, 1, 'bronce')`) as any).insertId);
  });
  afterAll(async () => { await crearTablasDePrueba(); vi.restoreAllMocks(); });

  /** Cerrado de verdad: rutas, funciones y consultas, sin que cambie una fila ni aparezca una tabla */
  const cerrado = async () => {
    const antes = await foto(), tablas = await existen();
    for (const r of rutas) { const [a, b] = r.split("."); await expect(yo()[a][b]({ orderId: pedido, id: pedido, monto: 5, clave: "k-pausa-1234567890" }), r).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: AVISO_COBROS }); }
    expect((await estadoCobros()).estado).not.toBe("abiertos"); expect((await estadoReciente()).estado).not.toBe("abiertos");
    await expect(exigirCobros()).rejects.toBeInstanceOf(CobrosCerrados); await expect((await import("./cobros")).revisarComisiones(false)).rejects.toBeInstanceOf(CobrosCerrados);
    expect((await yo().comisiones.revisar()).cerrado).toBe(true); expect((await yo().orders.adminList({ limit: 5 })).items).toBeInstanceOf(Array);
    expect(await existen()).toEqual(tablas); expect(await foto() === antes).toBe(true);
  };

  it("sin las cuatro tablas", async () => { await quitar(); await cerrado(); expect(await existen()).toEqual([]); });
  it("con las cuatro tablas y el corte sin inicializar: sigue sin inicializar", async () => {
    await crearTablasDePrueba(); await cerrado(); expect(await existen()).toHaveLength(4);
    expect((await filas(sql`SELECT cobros, modo, corteOrderId, corteLedgerId FROM comisionesControl`))).toEqual([{ cobros: "cerrados", modo: "retener", corteOrderId: null, corteLedgerId: null }]);
  });
  it("con el corte puesto, la base en «abiertos» y una comisión debida: la base sola no abre nada", async () => {
    await abrirCobrosDePrueba(); expect((await revisarCobros((await getDb())!)).estado).toBe("abiertos");   // la base sí está lista: lo que cierra es la pausa
    pedido = Number((await filas(sql`INSERT INTO orders (orderNumber, customerName, customerEmail, customerPhone, shippingAddress, total, subtotal, status, paymentStatus, amountPaid, referralCosplayerId)
      VALUES (${`ISK-PAUSA-${Date.now()}`}, 'x', 'pausa@prueba.test', '1', '{}', '100.00', '100.00', 'preparing', 'approved', '100.00', ${cosplayer})`) as any).insertId);
    await filas(sql`INSERT INTO orderPayments (orderId, amount, status, source) VALUES (${pedido}, '100.00', 'approved', 'admin')`);
    await cerrado(); expect(Number((await filas(sql`SELECT cashBalance AS b FROM cosplayers WHERE id = ${cosplayer}`))[0].b)).toBe(0);
  });
  it("con una tabla incompatible, o de menos", async () => {
    await filas(sql`ALTER TABLE pagoClaves DROP COLUMN huella`); await cerrado();
    await filas(sql`DROP TABLE pagoClaves`); await cerrado(); expect(await existen()).toHaveLength(3);
  });
});
