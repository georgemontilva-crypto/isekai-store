import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { diasRestantes, finDelPlazo, fechaLimite, numeroWhatsapp } from "../shared/stands";

vi.mock("./_core/notification", async original => ({ ...(await original<object>()), sendEmail: vi.fn(async () => true) }));

describe("plazo del saldo", () => {
  it("vence al final del día 15, hora de Venezuela", () => {
    // 27 dic, 11 p. m. en Caracas: ya es 28 en UTC, pero el plazo cuenta desde el 27
    const fin = finDelPlazo(15, new Date("2026-12-28T03:00:00Z"));
    expect(fin.toISOString()).toBe("2027-01-12T03:59:59.000Z");
    expect(fechaLimite(fin)).toBe("11 de enero de 2027");
  });
  it("cuenta los días por calendario", () => {
    const fin = finDelPlazo(15, new Date("2026-12-28T03:00:00Z"));
    expect(diasRestantes(fin, new Date("2026-12-28T03:00:00Z"))).toBe(15);
    expect(diasRestantes(fin, new Date("2027-01-12T03:00:00Z"))).toBe(0);
    expect(diasRestantes(fin, new Date("2027-01-12T05:00:00Z"))).toBe(-1);
  });
  it("deja los teléfonos como los entiende WhatsApp", () => {
    expect(numeroWhatsapp("0414 123-4567")).toBe("584141234567");
    expect(numeroWhatsapp("+57 300 000 0000")).toBe("573000000000");
    expect(numeroWhatsapp("hola")).toBe("");
    expect(numeroWhatsapp("12345")).toBe("");
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("pagos de stands (base de datos)", () => {
  type S = typeof import("./stands");
  let stands: S, cashea: typeof import("./standCashea"), saldo: typeof import("./standSaldo"), db: any, correo: any;
  let mesa = 0, otra = 0;
  const una = async (q: any) => ((await db.execute(q)) as any)[0][0];
  const tienda = (standId: number, email = "t@prueba.test") => ({ standId, negocio: "Tienda", contacto: "Ana", email, whatsapp: "04140000000" });
  const reserva = (id: number) => una(sql`SELECT *, UNIX_TIMESTAMP(venceEn) AS v FROM festStandReservas WHERE id = ${id}`);
  const pagoDe = async (id: number) => Number((await una(sql`SELECT id FROM festStandPagos WHERE reservaId = ${id} ORDER BY id DESC LIMIT 1`)).id);

  beforeAll(async () => {
    // Estas pruebas vacían las reservas: solo en una base que se llame de prueba
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb();
    [stands, cashea, saldo] = await Promise.all([import("./stands"), import("./standCashea"), import("./standSaldo")]);
    correo = (await import("./_core/notification")).sendEmail;
    await stands.asegurarTablasStands();
    await (await import("./facturaStand")).asegurarColumnasFactura();
  });
  beforeEach(async () => {
    for (const t of ["festStandPagos", "festStandReservas"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
    await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
    mesa = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-01'`)).id);
    otra = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-02'`)).id);
    await cashea.guardarWhatsapp("+58 414 0000000");
    correo.mockClear();
  });
  afterAll(async () => { if (db) await cashea.guardarWhatsapp(""); });

  it("el primer pago es la mitad y el plazo empieza al confirmarlo", async () => {
    const s = await stands.crearSolicitud({ ...tienda(mesa), modalidad: "abono", metodo: "pago_movil", referencia: "123" });
    expect(s.monto).toBe(149.5);
    expect((await reserva(s.reservaId)).v).toBeNull();             // en revisión todavía no corre el plazo
    await stands.aprobarPago(await pagoDe(s.reservaId));
    const r = await reserva(s.reservaId);
    expect(r.estado).toBe("apartado");
    expect(diasRestantes(new Date(Number(r.v) * 1000))).toBe(15);
    expect(correo.mock.calls[0][2]).toContain(fechaLimite(new Date(Number(r.v) * 1000)));
    const e = await saldo.estadoSaldo(saldo.claveDeReserva(s.reservaId));
    expect(e.saldo).toBe(149.5);
    expect(diasRestantes(e.vence!)).toBe(15);
  });

  it("otro pago parcial no reinicia el plazo, y al completar desaparece", async () => {
    const s = await stands.crearSolicitud({ ...tienda(mesa), modalidad: "abono", metodo: "pago_movil", referencia: "123" });
    await stands.aprobarPago(await pagoDe(s.reservaId));
    await stands.fijarPlazo(s.reservaId, "2027-01-05");
    const v = (await reserva(s.reservaId)).v;
    await stands.registrarPagoAdmin(s.reservaId, 49.5, "efectivo", "");
    expect((await reserva(s.reservaId)).v).toBe(v);
    await stands.registrarPagoAdmin(s.reservaId, 100, "efectivo", "");
    const r = await reserva(s.reservaId);
    expect([r.estado, Number(r.pagado), r.v]).toEqual(["pagado", 299, null]);
    expect(r.facturaNumero).toBeGreaterThan(0);
  });

  it("las reservas de antes (30 %) siguen sin fecha límite y nada se anula solo", async () => {
    await db.execute(sql`INSERT INTO festStandReservas (standId, tipo, precio, negocio, contacto, email, whatsapp, modalidad) VALUES (${mesa}, 'mercader', 299, 'Vieja', 'Ana', 'v@prueba.test', '0414', 'abono')`);
    const id = Number((await una(sql`SELECT MAX(id) AS id FROM festStandReservas`)).id);
    await stands.registrarPagoAdmin(id, 89.7, "pago_movil", "");
    expect((await reserva(id)).v).toBeNull();
    await stands.fijarPlazo(id, "2020-01-01");                     // vencida
    expect((await reserva(id)).estado).toBe("apartado");
    expect((await una(sql`SELECT estado FROM festStands WHERE id = ${mesa}`)).estado).toBe("apartado");
  });

  it("dos aprobaciones a la vez no pierden ninguno de los dos pagos", async () => {
    const s = await stands.crearSolicitud({ ...tienda(mesa), modalidad: "abono", metodo: "pago_movil", referencia: "123" });
    await db.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia) VALUES (${s.reservaId}, 100, 'pago_movil', 'x')`);
    const ids = ((await db.execute(sql`SELECT id FROM festStandPagos WHERE reservaId = ${s.reservaId}`)) as any)[0].map((x: any) => x.id);
    await Promise.all([...ids, ...ids].map((i: number) => stands.aprobarPago(i)));
    expect(Number((await reserva(s.reservaId)).pagado)).toBe(249.5);
  });

  it("no deja registrar más de lo que falta", async () => {
    const s = await stands.crearSolicitud({ ...tienda(mesa), modalidad: "abono", metodo: "pago_movil", referencia: "123" });
    await stands.aprobarPago(await pagoDe(s.reservaId));
    await expect(stands.registrarPagoAdmin(s.reservaId, 299, "efectivo", "")).rejects.toThrow(/149\.50/);
  });

  it("Cashea nueva: deja una sola solicitud, no toma la mesa y abre WhatsApp", async () => {
    const r = await cashea.pedirCasheaNueva(tienda(mesa));
    await cashea.pedirCasheaNueva(tienda(mesa));
    expect(r.enlace.startsWith("https://wa.me/584140000000?text=")).toBe(true);
    expect(decodeURIComponent(r.enlace)).toContain("M-01");
    expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStandReservas`)).n)).toBe(1);
    expect((await una(sql`SELECT estado FROM festStands WHERE id = ${mesa}`)).estado).toBe("libre");
  });

  it("«Pagó con Cashea» deja el stand pagado una sola vez, aunque se toque dos veces", async () => {
    await cashea.pedirCasheaNueva(tienda(mesa));
    const id = Number((await una(sql`SELECT MAX(id) AS id FROM festStandReservas`)).id);
    const res = await Promise.allSettled([cashea.pagoCashea(id, "778"), cashea.pagoCashea(id, "778")]);
    expect(res.filter(x => x.status === "fulfilled")).toHaveLength(1);
    const r = await reserva(id);
    expect([r.estado, Number(r.pagado), r.casheaPedidaEn]).toEqual(["pagado", 299, null]);
    expect(await una(sql`SELECT COUNT(*) AS n, MAX(metodo) AS m FROM festStandPagos WHERE reservaId = ${id}`)).toMatchObject({ n: 1, m: "cashea" });
  });

  it("quien ya había abonado completa con Cashea solo lo que faltaba", async () => {
    const s = await stands.crearSolicitud({ ...tienda(mesa), modalidad: "abono", metodo: "pago_movil", referencia: "123" });
    await expect(cashea.pagoCashea(s.reservaId, "")).rejects.toThrow(/por revisar/);
    await stands.aprobarPago(await pagoDe(s.reservaId));
    const { enlace } = await cashea.pedirCasheaSaldo(saldo.claveDeReserva(s.reservaId));
    expect(decodeURIComponent(enlace)).toContain("$149.50");
    expect((await stands.panelStands()).reservas[0].casheaPedidaEn).toMatch(/Z$/);
    await cashea.pagoCashea(s.reservaId, "");
    expect(Number((await una(sql`SELECT monto FROM festStandPagos WHERE metodo = 'cashea'`)).monto)).toBe(149.5);
    expect((await reserva(s.reservaId)).estado).toBe("pagado");
  });

  it("si la mesa ya es de otra tienda, no queda un pago fantasma por revisar", async () => {
    await cashea.pedirCasheaNueva(tienda(mesa));
    const id = Number((await una(sql`SELECT MAX(id) AS id FROM festStandReservas`)).id);
    await stands.ventaDirecta({ ...tienda(mesa, "x@prueba.test"), monto: 299, metodo: "efectivo" });
    await expect(cashea.pagoCashea(id, "")).rejects.toThrow(/ya es de/);
    expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStandPagos WHERE estado = 'pendiente'`)).n)).toBe(0);
    await stands.cambiarMesa(id, otra);
    expect((await cashea.pagoCashea(id, "")).completo).toBe(true);
  });

  it("descartar Cashea conserva la reserva de quien ya apartó", async () => {
    const s = await stands.crearSolicitud({ ...tienda(mesa), modalidad: "abono", metodo: "pago_movil", referencia: "123" });
    await stands.aprobarPago(await pagoDe(s.reservaId));
    await cashea.pedirCasheaSaldo(saldo.claveDeReserva(s.reservaId));
    await cashea.descartarCashea(s.reservaId);
    const r = await reserva(s.reservaId);
    expect([r.estado, r.casheaPedidaEn]).toEqual(["apartado", null]);
  });

  it("sin número de WhatsApp la opción de Cashea no se ofrece", async () => {
    await cashea.guardarWhatsapp("");
    await expect(cashea.pedirCasheaNueva(tienda(mesa))).rejects.toThrow(/no está disponible/);
    await expect(cashea.guardarWhatsapp("123")).rejects.toThrow(/código del país/);
  });
});
