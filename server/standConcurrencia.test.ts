/**
 * Pagos de stands con varios servidores a la vez. Cada «servidor» es una copia aparte
 * de los módulos: su propia memoria (el candado de candado.ts no los une) y su propia
 * conexión, así que lo único que los ordena es MySQL, como en un despliegue real.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("./_core/notification", async original => ({ ...(await original<object>()), sendEmail: vi.fn(async () => true) }));

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
const antes = { ...process.env };
describe.skipIf(!URL_PRUEBAS)("pagos de stands con varios servidores (base de datos)", () => {
  type Servidor = { stands: typeof import("./stands"); saldo: typeof import("./standSaldo"); cashea: typeof import("./standCashea") };
  const S: Servidor[] = [];
  let db: any, mesa = 0, otra = 0;
  const todas = async (q: any) => ((await db.execute(q)) as any)[0] as any[];
  const una = async (q: any) => (await todas(q))[0];
  const abrir = async (): Promise<Servidor> => ({ stands: await import("./stands"), saldo: await import("./standSaldo"), cashea: await import("./standCashea") });
  const suma = async (id: number, estado: string) => Number((await una(sql`SELECT COALESCE(SUM(monto), 0) AS s FROM festStandPagos WHERE reservaId = ${id} AND estado = ${estado}`)).s);
  const reserva = (id: number) => una(sql`SELECT estado, pagado, precio FROM festStandReservas WHERE id = ${id}`);
  const avisos = async () => (await todas(sql`SELECT tipo FROM festAvisosTelegram ORDER BY id`)).map(a => a.tipo);
  const solicitar = (standId = mesa, s = S[0]) => s.stands.crearSolicitud({ standId, negocio: "T", contacto: "A", email: "a@a.test", whatsapp: "0414", modalidad: "abono", metodo: "pago_movil", referencia: "123" });
  const pagos = async (id: number, estado = "pendiente") => (await todas(sql`SELECT id FROM festStandPagos WHERE reservaId = ${id} AND estado = ${estado} ORDER BY id`)).map(p => Number(p.id));
  const apartada = async () => { const { reservaId } = await solicitar(); await S[0].stands.aprobarPago((await pagos(reservaId))[0]); return reservaId; };
  const reportar = (s: Servidor, id: number, monto: number) => s.saldo.reportarPagoSaldo(s.saldo.claveDeReserva(id), { monto, metodo: "pago_movil", referencia: "abc" });
  const bien = (r: PromiseSettledResult<any>[]) => r.filter(x => x.status === "fulfilled").length;
  /** Hace fallar la siguiente escritura en una tabla, como si la base se cayera ahí */
  const fallando = async <T,>(tabla: string, cuando: string, fn: () => Promise<T>) => {
    await db.execute(sql.raw(`CREATE TRIGGER falla_prueba BEFORE ${cuando} ON ${tabla} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla'`));
    try { return await fn(); } finally { await db.execute(sql.raw("DROP TRIGGER falla_prueba")); }
  };

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    Object.assign(process.env, { DATABASE_URL: URL_PRUEBAS, PAYMENTS_ALERTS_ENABLED: "true", TELEGRAM_BOT_TOKEN: "", CASHEA_PUBLIC_API_KEY: "p", CASHEA_PRIVATE_API_KEY: "k", CASHEA_EXTERNAL_CLIENT_ID: "c", CASHEA_STORE_ID: "1", CASHEA_STORE_NAME: "s", CASHEA_API_URL: "http://cashea.prueba" });
    db = await (await import("./db")).getDb();
    S.push(await abrir());
    await S[0].stands.asegurarTablasStands();
    await (await import("./facturaStand")).asegurarColumnasFactura();
    await (await import("./avisosTelegram")).asegurarTablaAvisos();
    for (let i = 0; i < 3; i++) { vi.resetModules(); S.push(await abrir()); }
  });
  beforeEach(async () => {
    await db.execute(sql.raw("DROP TRIGGER IF EXISTS falla_prueba"));
    for (const t of ["festStandPagos", "festStandReservas", "festStandCashea", "festAvisosTelegram"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
    await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
    mesa = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-01'`)).id);
    otra = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-02'`)).id);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  afterAll(() => { process.env = antes; });

  describe("reportar y aprobar", () => {
    it("doce comprobantes a la vez por todo el saldo: entra uno", async () => {
      const id = await apartada();
      const r = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => reportar(S[i % 4], id, 149.5)));
      expect(bien(r)).toBe(1);
      expect(await suma(id, "pendiente")).toBe(149.5);
      expect((await avisos()).filter(t => t === "reportado")).toHaveLength(2);   // el primer pago y este
    });
    it("reportes parciales a la vez nunca suman más que el saldo", async () => {
      const id = await apartada();
      const r = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => reportar(S[i % 4], id, 40)));
      expect(bien(r)).toBe(3);                                                    // 3 × 40 = 120; otro pasaría de 149,50
      expect(await suma(id, "pendiente")).toBe(120);
    });
    it("el mismo pago aprobado desde cuatro servidores cuenta una vez", async () => {
      const { reservaId } = await solicitar(), [p] = await pagos(reservaId);
      const r = await Promise.all(Array.from({ length: 12 }, (_, i) => S[i % 4].stands.aprobarPago(p)));
      expect(r.filter((x: any) => x.yaEstaba)).toHaveLength(11);
      expect(Number((await reserva(reservaId)).pagado)).toBe(149.5);
      expect((await avisos()).filter(t => t === "abono")).toHaveLength(1);
    });
    it("dos comprobantes de antes que juntos pasan del precio: se aprueba uno y se liquida una vez", async () => {
      const id = await apartada();
      // Así quedaban con el fallo: dos por todo el saldo
      for (let i = 0; i < 2; i++) await db.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo) VALUES (${id}, 149.5, 'pago_movil')`);
      const [a, b] = await pagos(id);
      const r = await Promise.allSettled([S[0].stands.aprobarPago(a), S[1].stands.aprobarPago(b)]);
      expect(bien(r)).toBe(1);
      expect((r.find(x => x.status === "rejected") as any).reason.message).toContain("ya está pagado por completo");
      expect([await suma(id, "aprobado"), Number((await reserva(id)).pagado)]).toEqual([299, 299]);
      expect((await avisos()).filter(t => t === "liquidado")).toHaveLength(1);
      // El que sobra se puede rechazar y el stand sigue pagado
      const [sobra] = await pagos(id); await S[2].stands.rechazarPago(sobra);
      expect((await reserva(id)).estado).toBe("pagado");
    });
    it("dos abonos distintos a la vez suman los dos", async () => {
      const id = await apartada();
      await reportar(S[0], id, 49.5); await reportar(S[1], id, 100);
      const [a, b] = await pagos(id);
      await Promise.all([S[2].stands.aprobarPago(a), S[3].stands.aprobarPago(b)]);
      expect(await reserva(id)).toMatchObject({ estado: "pagado", pagado: "299.00" });
      expect((await avisos()).slice(-2)).toEqual(["abono", "liquidado"]);
    });
    it("aprobar por más de lo que falta se rechaza y no cambia nada", async () => {
      const id = await apartada(); await reportar(S[0], id, 100);
      const [p] = await pagos(id);
      await expect(S[0].stands.aprobarPago(p, 150)).rejects.toThrow("$149.50 que faltan");
      expect(await pagos(id)).toEqual([p]);
    });
    it("aprobar y rechazar a la vez: gana uno, y el aviso y el saldo son los de ese", async () => {
      for (let v = 0; v < 8; v++) {
        for (const t of ["festStandPagos", "festStandReservas", "festAvisosTelegram"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
        await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
        const { reservaId } = await solicitar(), [p] = await pagos(reservaId);
        const r = await Promise.allSettled(v % 2 ? [S[1].stands.rechazarPago(p), S[0].stands.aprobarPago(p)] : [S[0].stands.aprobarPago(p), S[1].stands.rechazarPago(p)]);
        expect(bien(r)).toBe(1);
        const aprobado = (await pagos(reservaId, "aprobado")).length === 1;
        expect(await reserva(reservaId)).toMatchObject(aprobado ? { estado: "apartado", pagado: "149.50" } : { estado: "rechazada", pagado: "0.00" });
        expect((await avisos()).slice(1)).toEqual([aprobado ? "abono" : "rechazado"]);
      }
    });
    it("cuatro tiendas pagan la misma mesa a la vez: la toma una", async () => {
      const r4 = await Promise.all(S.map(s => solicitar(mesa, s)));
      const ps = await Promise.all(r4.map(async x => (await pagos(x.reservaId))[0]));
      expect(bien(await Promise.allSettled(ps.map((p, i) => S[i].stands.aprobarPago(p))))).toBe(1);
      expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStandReservas WHERE estado = 'apartado'`)).n)).toBe(1);
    });
    it("todo a la vez sobre una reserva: el dinero siempre cuadra", async () => {
      for (let v = 0; v < 5; v++) {
        await db.execute(sql`DELETE FROM festStandPagos`); await db.execute(sql`DELETE FROM festStandReservas`); await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
        const id = await apartada(); await reportar(S[0], id, 60); await reportar(S[0], id, 60);
        const [a, b] = await pagos(id);
        await Promise.allSettled([S[0].stands.aprobarPago(a), S[1].stands.aprobarPago(b), S[2].stands.registrarPagoAdmin(id, 80, "efectivo", ""), S[3].stands.registrarPagoAdmin(id, 29.5, "efectivo", ""),
          reportar(S[1], id, 29.5), S[2].stands.rechazarPago(b), S[3].stands.cambiarMesa(id, otra), S[0].cashea.pagoCashea(id, "")]);
        const r = await reserva(id), n = Number(r.pagado);
        expect(n).toBe(await suma(id, "aprobado"));
        expect(n).toBeLessThanOrEqual(Number(r.precio));
        expect(r.estado).toBe(n === Number(r.precio) ? "pagado" : "apartado");
        expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStands WHERE reservaId = ${id} AND estado = ${r.estado}`)).n)).toBe(1);
      }
    });
  });

  describe("cobros que anota el administrador", () => {
    it("el mismo envío repetido cobra una vez, también si era el que liquidaba", async () => {
      const id = await apartada(), clave = "2f1c1f0e-0000-4000-8000-000000000001";
      const r = await Promise.all(Array.from({ length: 8 }, (_, i) => S[i % 4].stands.registrarPagoAdmin(id, 149.5, "efectivo", "", { clave })));
      expect(r.every((x: any) => x.ok && x.completo)).toBe(true);
      expect(await suma(id, "aprobado")).toBe(299);
      expect((await avisos()).filter(t => t === "liquidado")).toHaveLength(1);
      const b = await S[0].stands.ventaDirecta({ standId: otra, negocio: "X", contacto: "Y", monto: 10, metodo: "efectivo" });
      expect(b.ok).toBe(true);
      const otraReserva = Number((await una(sql`SELECT MAX(id) AS id FROM festStandReservas`)).id);
      await expect(S[0].stands.registrarPagoAdmin(otraReserva, 5, "efectivo", "", { clave })).rejects.toThrow("otro stand");
    });
    it("si falla a mitad, ni la venta directa ni el cobro dejan rastro", async () => {
      const venta = () => S[0].stands.ventaDirecta({ standId: otra, negocio: "X", contacto: "Y", monto: 299, metodo: "efectivo" });
      const id = await apartada(), previos = (await avisos()).length;
      for (const [tabla, cuando] of [["festStandReservas", "UPDATE"], ["festStandPagos", "UPDATE"], ["festStands", "UPDATE"], ["festStandPagos", "INSERT"]]) {
        await fallando(tabla, cuando, async () => {
          const e = await venta().catch(x => x);
          expect(e.message).toBe("No se pudo guardar y no quedó nada a medias. Intenta de nuevo.");   // sin la consulta ni sus datos
          await expect(S[1].stands.registrarPagoAdmin(id, 149.5, "efectivo", "")).rejects.toThrow("No se pudo guardar");
        });
      }
      expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStandReservas`)).n)).toBe(1);
      expect((await una(sql`SELECT estado FROM festStands WHERE id = ${otra}`)).estado).toBe("libre");
      expect([await suma(id, "aprobado"), await suma(id, "pendiente")]).toEqual([149.5, 0]);
      expect(await avisos()).toHaveLength(previos);
      expect((await venta()).completo).toBe(true);
    });
    it("dos ventas directas de la misma mesa: una", async () => {
      expect(bien(await Promise.allSettled(S.map(s => s.stands.ventaDirecta({ standId: mesa, negocio: "X", contacto: "Y", monto: 299, metodo: "efectivo" }))))).toBe(1);
      expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStandReservas`)).n)).toBe(1);
    });
  });

  describe("confirmar una orden de Cashea", () => {
    let llamadas: { metodo: string; url: string }[] = [], responder: () => Response | Promise<Response>;
    beforeEach(() => {
      llamadas = []; responder = () => new Response("{}", { status: 200 });
      vi.stubGlobal("fetch", vi.fn(async (u: any, i: any) => { if (!String(u).startsWith("http://cashea.prueba/")) throw new Error("salida no permitida"); llamadas.push({ metodo: i.method, url: String(u) }); return responder(); }));
    });
    const conOrden = async (estado = "por_confirmar") => {
      const id = await apartada();
      await db.execute(sql`INSERT INTO festStandCashea (reservaId, cedula, total, inicial, orderId, estado) VALUES (${id}, 'V1', 322.92, 149.5, 'ORD1', ${estado})`);
      return { id, o: Number((await una(sql`SELECT MAX(id) AS id FROM festStandCashea`)).id) };
    };
    const orden = (o: number) => una(sql`SELECT estado, pagoId FROM festStandCashea WHERE id = ${o}`);
    const pasaUnMinuto = (o: number) => db.execute(sql`UPDATE festStandCashea SET actualizadoEn = NOW() - INTERVAL 2 MINUTE WHERE id = ${o}`);
    const cerrada = async (id: number, o: number) => {
      expect(await reserva(id)).toMatchObject({ estado: "pagado", pagado: "299.00" });
      expect(await suma(id, "aprobado")).toBe(299);
      expect((await orden(o)).estado).toBe("confirmada");
      expect((await orden(o)).pagoId).toBeGreaterThan(0);
      expect((await avisos()).filter(t => t === "liquidado")).toHaveLength(1);
    };

    it("ocho clics desde cuatro servidores: Cashea recibe una llamada y hay un pago", async () => {
      const { id, o } = await conOrden();
      responder = async () => { await new Promise(r => setTimeout(r, 60)); return new Response("{}", { status: 200 }); };
      const r = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => S[i % 4].saldo.casheaConfirmar(o)));
      expect(bien(r)).toBeGreaterThanOrEqual(1);
      expect(llamadas).toHaveLength(1);
      await cerrada(id, o);
      expect(await S[1].saldo.casheaConfirmar(o)).toMatchObject({ yaEstaba: true });
      await cerrada(id, o);
    });
    for (const [tabla, cuando] of [["festStandPagos", "INSERT"], ["festStandPagos", "UPDATE"], ["festStandReservas", "UPDATE"], ["festStands", "UPDATE"]]) {
      it(`Cashea acepta y la base falla (${cuando} ${tabla}): reintentar lo termina sin llamar otra vez`, async () => {
        const { id, o } = await conOrden();
        await fallando(tabla, cuando, () => expect(S[0].saldo.casheaConfirmar(o)).rejects.toThrow("No se pudo guardar"));
        expect(await orden(o)).toEqual({ estado: "aceptada", pagoId: null });
        expect([await suma(id, "aprobado"), await suma(id, "pendiente")]).toEqual([149.5, 0]);
        // Mientras tanto no entra otro pago ni se cancela o anula
        for (const f of [() => reportar(S[1], id, 149.5), () => S[1].stands.registrarPagoAdmin(id, 10, "efectivo", ""), () => S[1].stands.anularReserva(id), () => S[1].saldo.casheaCancelar(o), () => S[1].stands.cambiarMesa(id, otra)]) await expect(f()).rejects.toThrow(/Cashea|confirmada/);
        await S[2].saldo.casheaConfirmar(o);                                       // otro servidor, como tras un reinicio
        expect(llamadas).toHaveLength(1);
        await cerrada(id, o);
      });
    }
    it("sin respuesta de Cashea no se adivina: decide una persona", async () => {
      for (const falla of [() => { throw new Error("corte"); }, () => new Response("", { status: 502 }), () => new Response("ya estaba", { status: 409 })]) {
        for (const t of ["festStandPagos", "festStandReservas", "festStandCashea", "festAvisosTelegram"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
        await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`); llamadas = [];
        const { id, o } = await conOrden(); responder = falla as any;
        await expect(S[0].saldo.casheaConfirmar(o)).rejects.toThrow("No sabemos si Cashea");
        expect((await orden(o)).estado).toBe("confirmando");
        await expect(S[1].saldo.casheaConfirmar(o, undefined, true)).rejects.toThrow("Espera un minuto");
        await pasaUnMinuto(o);
        await expect(S[1].saldo.casheaConfirmar(o)).rejects.toThrow("No sabemos si Cashea");
        await expect(S[1].saldo.casheaCancelar(o)).rejects.toThrow("No sabemos si Cashea");
        expect(llamadas).toHaveLength(1);                                          // nunca se repite a ciegas
        await S[1].saldo.casheaConfirmar(o, undefined, true);
        expect(llamadas).toHaveLength(1);
        await cerrada(id, o);
      }
    });
    it("si no aparece en Cashea vuelve a quedar por confirmar, y entonces sí se puede repetir", async () => {
      const { id, o } = await conOrden("confirmando"); await pasaUnMinuto(o);      // el servidor se cayó llamando
      await S[0].saldo.casheaConfirmar(o, undefined, false);
      expect((await orden(o)).estado).toBe("por_confirmar"); expect(llamadas).toHaveLength(0);
      await S[0].saldo.casheaConfirmar(o); await cerrada(id, o);
    });
    it("una aprobación que esperaba su turno ve la orden que se empezó a cerrar mientras esperaba", async () => {
      const { id, o } = await conOrden(); await reportar(S[0], id, 100);
      const [p] = await pagos(id); let espera!: Promise<any>;
      await db.transaction(async (tx: any) => {
        await tx.execute(sql`SELECT id FROM festStandReservas WHERE id = ${id} FOR UPDATE`);
        espera = S[1].stands.aprobarPago(p).catch(e => e);
        await new Promise(r => setTimeout(r, 150));
        await tx.execute(sql`UPDATE festStandCashea SET estado = 'confirmando' WHERE id = ${o}`);
      });
      expect((await espera).message).toContain("orden de Cashea");
      expect(await suma(id, "aprobado")).toBe(149.5);
    });
    it("un no de Cashea deja la orden en error y el stand como estaba", async () => {
      const { id, o } = await conOrden(); responder = () => new Response("monto", { status: 422 });
      await expect(S[0].saldo.casheaConfirmar(o)).rejects.toThrow("no aceptó");
      expect((await orden(o)).estado).toBe("error"); expect((await reserva(id)).estado).toBe("apartado");
      responder = () => new Response("{}", { status: 200 }); await S[0].saldo.casheaConfirmar(o); await cerrada(id, o);
    });
    it("las que el fallo anterior dejó «confirmada» sin pagar se terminan, con o sin su pago a medias", async () => {
      for (const aMedias of [false, true]) {
        for (const t of ["festStandPagos", "festStandReservas", "festStandCashea", "festAvisosTelegram"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
        await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
        const { id, o } = await conOrden("confirmada");
        if (aMedias) await db.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia) VALUES (${id}, 149.5, 'cashea', 'Cashea orden ORD1 · total $322.92')`);
        await Promise.all(S.map(s => s.saldo.casheaConfirmar(o)));
        expect(llamadas).toHaveLength(0);
        await cerrada(id, o);
        expect(await pagos(id)).toEqual([]);
      }
    });
    it("confirmar y cancelar a la vez: solo una de las dos llega a Cashea", async () => {
      for (let v = 0; v < 6; v++) {
        for (const t of ["festStandPagos", "festStandReservas", "festStandCashea"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
        await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`); llamadas = [];
        const { id, o } = await conOrden();
        const c = () => S[0].saldo.casheaConfirmar(o), x = () => S[1].saldo.casheaCancelar(o);
        await Promise.allSettled(v % 2 ? [c(), x()] : [x(), c()]);
        expect(llamadas).toHaveLength(1);
        expect([(await orden(o)).estado, (await reserva(id)).estado]).toEqual(llamadas[0].metodo === "POST" ? ["confirmada", "pagado"] : ["cancelada", "apartado"]);
      }
    });
    it("con un pago por revisar no se confirma", async () => {
      const { id, o } = await conOrden(); await reportar(S[0], id, 149.5);
      await expect(S[0].saldo.casheaConfirmar(o)).rejects.toThrow("pago por revisar"); expect(llamadas).toHaveLength(0);
    });
    it("«Ya pagó con Cashea» a mano, repetido desde cuatro servidores, cobra una vez", async () => {
      const id = await apartada();
      expect(bien(await Promise.allSettled(S.map(s => s.cashea.pagoCashea(id, "77"))))).toBe(1);
      expect(await suma(id, "aprobado")).toBe(299);
    });
  });

  describe("Binance", () => {
    beforeEach(async () => {
      Object.assign(process.env, { BINANCE_API_KEY: "k", BINANCE_API_SECRET: "s", BINANCE_API_BASE: "http://binance.prueba" });
      await (await import("./binancePay")).asegurarTablaBinance();
      await db.execute(sql`DELETE FROM pagosBinanceUsados WHERE transactionId LIKE 'PRUEBA%'`);
      vi.stubGlobal("fetch", vi.fn(async (u: any) => { if (!String(u).startsWith("http://binance.prueba/")) throw new Error("salida no permitida");
        return new Response(JSON.stringify({ data: ["PRUEBA0001", "PRUEBA0002"].map(transactionId => ({ transactionId, amount: "149.5", currency: "USDT", transactionTime: Date.now() })) }), { status: 200 }); }));
    });
    afterEach(() => { for (const k of ["BINANCE_API_KEY", "BINANCE_API_SECRET", "BINANCE_API_BASE"]) delete process.env[k]; });
    const cripto = (s: Servidor, id: number, referencia: string) => s.saldo.reportarPagoSaldo(s.saldo.claveDeReserva(id), { monto: 149.5, metodo: "crypto", referencia });

    it("la misma transacción enviada varias veces paga un solo saldo", async () => {
      const a = await apartada();
      const { reservaId: b } = await solicitar(otra); await S[0].stands.aprobarPago((await pagos(b))[0]);
      const r = await Promise.allSettled([cripto(S[0], a, "PRUEBA0001"), cripto(S[1], a, "PRUEBA0001"), cripto(S[2], b, "PRUEBA0001"), cripto(S[3], b, "PRUEBA0001")]);
      expect(r.filter((x: any) => x.value?.aprobado)).toHaveLength(1);
      expect([(await reserva(a)).estado, (await reserva(b)).estado].sort()).toEqual(["apartado", "pagado"]);
      expect((await avisos()).filter(t => t === "liquidado")).toHaveLength(1);
    });
    it("verificada pero la aprobación falla: queda por revisar, sin perder el pago, y se aprueba a mano una vez", async () => {
      const id = await apartada();
      await fallando("festStandReservas", "UPDATE", async () => expect((await cripto(S[0], id, "PRUEBA0002")).aprobado).toBe(false));
      expect(await suma(id, "pendiente")).toBe(149.5);
      await expect(cripto(S[1], id, "PRUEBA0002")).rejects.toThrow("Ya reportaste");
      const [p] = await pagos(id);
      await Promise.all(S.map(s => s.stands.aprobarPago(p)));
      expect(await reserva(id)).toMatchObject({ estado: "pagado", pagado: "299.00" });
    });
  });

  it("migración: agrega lo nuevo sin tocar los datos, y se puede repetir", async () => {
    const id = await apartada();
    await db.execute(sql`INSERT INTO festStandCashea (reservaId, cedula, total, inicial, orderId, estado) VALUES (${id}, 'V1', 322.92, 149.5, 'VIEJA', 'por_confirmar')`);
    // Las tablas como están hoy en producción
    await db.execute(sql`ALTER TABLE festStandPagos DROP COLUMN clave`); await db.execute(sql`ALTER TABLE festStandCashea DROP COLUMN pagoId`);
    const foto = async () => JSON.stringify([await todas(sql`SELECT id, reservaId, monto, metodo, referencia, comprobanteUrl, estado, creadoEn, revisadoEn FROM festStandPagos`), await todas(sql`SELECT * FROM festStandReservas`), await todas(sql`SELECT id, reservaId, cedula, total, inicial, orderId, estado, detalle, creadoEn, actualizadoEn FROM festStandCashea`), await todas(sql`SELECT * FROM festStands`)]);
    const previa = await foto();
    for (let i = 0; i < 2; i++) { vi.resetModules(); await (await import("./stands")).asegurarTablasStands(); }
    expect(await foto()).toBe(previa);
    const columnas = (await todas(sql`SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME IN ('clave', 'pagoId') AND TABLE_NAME IN ('festStandPagos', 'festStandCashea') ORDER BY 1`)).map(x => x.c);
    expect(columnas).toEqual(["festStandCashea.pagoId", "festStandPagos.clave"]);
  });
});
