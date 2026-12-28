/** Aprobar a mano un pago de Binance por las rutas del panel: solo vale el número que la persona vio */
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("./_core/notification", async original => ({ ...(await original<object>()), sendEmail: vi.fn(async () => true) }));

describe("las pantallas mandan el número que muestran", () => {
  it("toda aprobación de un pago de stand o de una compra de boletos lleva «vista»", () => {
    const raiz = new URL("../client/src/", import.meta.url), sin: string[] = [];
    let vistas = 0;
    for (const f of readdirSync(raiz, { recursive: true }) as string[]) {
      if (!f.endsWith(".tsx")) continue;
      const t = readFileSync(new URL(f, raiz), "utf8");
      if (!/trpc\.(stands\.aprobarPago|boletosOnline\.revisar)\b/.test(t)) continue;
      for (const [llamada] of t.matchAll(/(?:aprobar\.mutate\(\{ pagoId[^}]*\}|revisar\.mutate\(\{ id: o\.id, aprobar: true[^}]*\})\)[^\n]*/g)) {
        // «Emitir» repite una compra ya aprobada: ahí no se aprueba ningún número
        if (llamada.includes("Emitir y enviar boletos")) continue;
        vistas++;
        if (!/^[^}]*\bvista\b/.test(llamada)) sin.push(`${f}: ${llamada.slice(0, 80)}`);
      }
    }
    expect(sin).toEqual([]);
    expect(vistas).toBe(6);   // dos por pantalla de stands y una por pantalla de boletos, en el panel y en la app del Equipo
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
const antes = { ...process.env };
describe.skipIf(!URL_PRUEBAS)("aprobar por la ruta del panel (base de datos)", () => {
  let db: any, router: any, evento = 0, tipo = 0;
  const VIEJO = "PRUEBA7150510426", NUEVO = "CORREGIDA99998888", marca = `apm${Date.now()}`;
  const filas = async (q: any) => ((await db.execute(q)) as any)[0] as any[];
  const como = (user: any) => router.createCaller({ user, req: { headers: {}, socket: {} }, res: { setHeader() {}, cookie() {}, clearCookie() {} } } as any);
  const admin = () => como({ id: 1, role: "admin", email: "a@prueba.test", openId: "a" }), gestor = (adminApps: string) => como({ id: 2, role: "user", adminApps, email: "g@prueba.test", openId: "g" });
  const usadas = async () => (await filas(sql`SELECT transactionId, uso FROM pagosBinanceUsados ORDER BY transactionId`)).map(x => `${x.transactionId}=${x.uso}`);

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    Object.assign(process.env, { DATABASE_URL: URL_PRUEBAS, PAYMENTS_ALERTS_ENABLED: "", TELEGRAM_BOT_TOKEN: "", BINANCE_AUTO_APPROVAL_ENABLED: "" });
    db = await (await import("./db")).getDb();
    await (await import("./esquemaStands")).prepararEsquema();
    router = (await import("./routers")).appRouter;
    await db.execute(sql`INSERT INTO events (name, startDate, endDate, location, active) VALUES (${marca}, CURDATE(), CURDATE(), 'x', 1)`);
    evento = Number((await filas(sql`SELECT id FROM events WHERE name = ${marca}`))[0].id);
    await db.execute(sql`INSERT INTO ticketTypes (eventId, name, priceUsd, active) VALUES (${evento}, ${marca}, 20, 1)`);
    tipo = Number((await filas(sql`SELECT id FROM ticketTypes WHERE eventId = ${evento}`))[0].id);
  });
  beforeEach(async () => {
    for (const t of ["festStandPagos", "festStandReservas", "pagosBinanceUsados"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
    await db.execute(sql`DELETE FROM festBoletoOrdenes WHERE eventId = ${evento}`); await db.execute(sql`DELETE FROM eventTickets WHERE eventId = ${evento}`);
    await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(async () => {
    for (const t of ["festStandPagos", "festStandReservas", "pagosBinanceUsados"]) await db?.execute(sql.raw(`DELETE FROM ${t}`));
    await db?.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
    for (const t of ["festBoletoOrdenes", "eventTickets", "ticketTypes"]) await db?.execute(sql.raw(`DELETE FROM ${t} WHERE eventId = ${evento}`));
    await db?.execute(sql`DELETE FROM events WHERE id = ${evento}`);
    process.env = antes; vi.restoreAllMocks();
  });

  /** Un pago reportado en la web, y lo que quedó escrito de él */
  const stand = {
    crear: async (metodo = "crypto") => {
      const [{ id }] = await filas(sql`SELECT id FROM festStands WHERE numero = 'M-01'`);
      const { reservaId } = await (await import("./stands")).crearSolicitud({ standId: Number(id), negocio: "T", contacto: "A", email: "a@a.test", whatsapp: "0414", modalidad: "completo", metodo, referencia: VIEJO });
      return Number((await filas(sql`SELECT id FROM festStandPagos WHERE reservaId = ${reservaId}`))[0].id);
    },
    cambiar: (id: number) => admin().stands.conciliarBinance({ pagoId: id, referencia: NUEVO, motivo: "la tienda mandó otro" }),
    enPantalla: async (id: number) => { const p = (await admin().stands.panel()).pagos.find((x: any) => x.id === id); return p.referenciaRevisada ?? p.referencia; },
    aprobar: (u: any, id: number, vista?: string) => u.stands.aprobarPago({ pagoId: id, vista }),
    estado: async (id: number) => { const [x] = await filas(sql`SELECT p.estado, r.pagado, s.estado AS mesa FROM festStandPagos p JOIN festStandReservas r ON r.id = p.reservaId JOIN festStands s ON s.id = r.standId WHERE p.id = ${id}`); return [x.estado, Number(x.pagado), x.mesa]; },
    pendiente: ["pendiente", 0, "libre"], aprobado: ["aprobado", 299, "pagado"], uso: (id: number) => `stand-pago:${id}`, choque: "CONFLICT",
  };
  const compra = {
    crear: async (metodo = "crypto") => {
      const clave = `${marca}${Math.random().toString(36).slice(2, 12)}`;
      await db.execute(sql`INSERT INTO festBoletoOrdenes (clave, eventId, ticketTypeId, tipoNombre, cantidad, nombre, apellido, telefono, email, monto, metodo, referencia) VALUES (${clave}, ${evento}, ${tipo}, 'T', 2, 'A', 'B', '0414', 'a@a.test', 40, ${metodo}, ${VIEJO})`);
      return Number((await filas(sql`SELECT id FROM festBoletoOrdenes WHERE clave = ${clave}`))[0].id);
    },
    cambiar: (id: number) => db.execute(sql`UPDATE festBoletoOrdenes SET referencia = ${NUEVO} WHERE id = ${id}`),
    enPantalla: async (id: number) => (await admin().boletosOnline.ordenes()).find((x: any) => x.id === id).referencia,
    aprobar: (u: any, id: number, vista?: string) => u.boletosOnline.revisar({ id, aprobar: true, vista }),
    estado: async (id: number) => [(await filas(sql`SELECT estado FROM festBoletoOrdenes WHERE id = ${id}`))[0].estado, Number((await filas(sql`SELECT COUNT(*) AS n FROM eventTickets WHERE eventId = ${evento} AND batch = ${`WEB${id}`}`))[0].n)],
    pendiente: ["pendiente", 0], aprobado: ["aprobado", 2], uso: (id: number) => `boleto:${id}`, choque: "BAD_REQUEST",
  };

  for (const [nombre, c] of [["pago de stand", stand], ["compra de boletos", compra]] as [string, any][]) {
    it(`${nombre}: sin el número visto, o con otro, no se aprueba nada; con el de la pantalla, sí`, async () => {
      const id = await c.crear();
      for (const vista of [undefined, "", NUEVO, VIEJO.toLowerCase(), VIEJO.slice(0, -1)]) await expect(c.aprobar(admin(), id, vista), String(vista)).rejects.toMatchObject({ code: c.choque, message: expect.stringContaining("cambió mientras se revisaba") });
      expect([await c.estado(id), await usadas()]).toEqual([c.pendiente, []]);
      await c.aprobar(admin(), id, await c.enPantalla(id));
      expect([await c.estado(id), await usadas()]).toEqual([c.aprobado, [`${VIEJO}=${c.uso(id)}`]]);
    });
    it(`${nombre}: si lo corrigen con la pantalla abierta, el número viejo se rechaza y el nuevo vale tras refrescar`, async () => {
      const id = await c.crear(), viejo = await c.enPantalla(id);
      await c.cambiar(id);
      await expect(c.aprobar(admin(), id, viejo)).rejects.toThrow("cambió mientras se revisaba");
      expect(await c.estado(id)).toEqual(c.pendiente);
      expect(await c.enPantalla(id)).toBe(NUEVO);
      await c.aprobar(admin(), id, NUEVO);
      expect([await c.estado(id), await usadas()]).toEqual([c.aprobado, [`${NUEVO}=${c.uso(id)}`]]);
    });
    it(`${nombre}: ocho toques a la vez aprueban una sola vez`, async () => {
      const id = await c.crear();
      const r = await Promise.allSettled(Array.from({ length: 8 }, () => c.aprobar(admin(), id, VIEJO)));
      expect(r.filter(x => x.status === "fulfilled" && !(x.value as any).yaEstaba)).toHaveLength(1);
      expect([await c.estado(id), await usadas()]).toEqual([c.aprobado, [`${VIEJO}=${c.uso(id)}`]]);
    });
    it(`${nombre}: pago móvil no exige número, y quien no es del Fest no aprueba`, async () => {
      const id = await c.crear("pago_movil");
      for (const u of [gestor("tienda,guild,web"), como({ id: 3, role: "user", adminApps: null, openId: "c" })]) await expect(c.aprobar(u, id, VIEJO)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(await c.estado(id)).toEqual(c.pendiente);
      await c.aprobar(gestor("fest"), id);
      expect(await c.estado(id)).toEqual(c.aprobado);
    });
  }

  it("una transacción que ya pagó un stand no aprueba una compra de boletos, aunque el número visto sea ese", async () => {
    const p = await stand.crear(), o = await compra.crear();
    await stand.aprobar(admin(), p, VIEJO);
    await expect(compra.aprobar(admin(), o, VIEJO)).rejects.toThrow("ya pagó otra cosa");
    expect(await compra.estado(o)).toEqual(compra.pendiente);
  });
  it("el mismo cobro anotado dos veces con su clave entra una vez", async () => {
    const p = await stand.crear("pago_movil"), [{ reservaId }] = await filas(sql`SELECT reservaId FROM festStandPagos WHERE id = ${p}`);
    await admin().stands.aprobarPago({ pagoId: p, monto: 100 });
    const cobro = { reservaId: Number(reservaId), monto: 50, metodo: "efectivo", referencia: "", clave: crypto.randomUUID() };
    await Promise.all([admin().stands.registrarPago(cobro), admin().stands.registrarPago(cobro)]); await admin().stands.registrarPago(cobro);
    expect((await stand.estado(p))[1]).toBe(150);
  });
});
