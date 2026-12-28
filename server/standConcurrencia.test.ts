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
    await (await import("./esquemaStands")).prepararEsquema();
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
      Object.assign(process.env, { BINANCE_API_KEY: "k", BINANCE_API_SECRET: "s", BINANCE_API_BASE: "http://binance.prueba", BINANCE_AUTO_APPROVAL_ENABLED: "true" });
      await db.execute(sql`DELETE FROM pagosBinanceUsados`); await db.execute(sql`DELETE FROM festBinanceConciliaciones`);
      vi.stubGlobal("fetch", vi.fn(async (u: any) => { if (!String(u).startsWith("http://binance.prueba/")) throw new Error("salida no permitida");
        return new Response(JSON.stringify({ data: ["PRUEBA7150510426", "PRUEBA7150510427"].map(transactionId => ({ transactionId, amount: "149.5", currency: "USDT", transactionTime: Date.now() })) }), { status: 200 }); }));
    });
    afterEach(() => { for (const k of ["BINANCE_API_KEY", "BINANCE_API_SECRET", "BINANCE_API_BASE", "BINANCE_AUTO_APPROVAL_ENABLED"]) delete process.env[k]; });
    const cripto = (s: Servidor, id: number, referencia: string) => s.saldo.reportarPagoSaldo(s.saldo.claveDeReserva(id), { monto: 149.5, metodo: "crypto", referencia });

    const apartadaEn = async (standId: number) => { const { reservaId } = await solicitar(standId); await S[0].stands.aprobarPago((await pagos(reservaId))[0]); return reservaId; };
    const reclamos = async () => (await todas(sql`SELECT transactionId AS t, uso FROM pagosBinanceUsados ORDER BY t`)).map(u => `${u.t}=${u.uso}`);
    const panel = async (id: number) => (await S[0].stands.panelStands()).pagos.find((p: any) => Number(p.id) === id)?.binance as any;
    /** Como hoy en producción: sin claves de Binance todo se revisa a mano */
    const sinVerificar = () => { delete process.env.BINANCE_API_KEY; };

    it("la misma transacción enviada varias veces a la vez paga un solo saldo", async () => {
      const a = await apartada(), b = await apartadaEn(otra);
      const r = await Promise.allSettled([cripto(S[0], a, "PRUEBA7150510426"), cripto(S[1], a, "PRUEBA7150510426"), cripto(S[2], b, "PRUEBA7150510426"), cripto(S[3], b, "PRUEBA7150510426")]);
      expect(r.filter((x: any) => x.value?.aprobado)).toHaveLength(1);
      expect([(await reserva(a)).estado, (await reserva(b)).estado].sort()).toEqual(["apartado", "pagado"]);
      expect((await avisos()).filter(t => t === "liquidado")).toHaveLength(1);
      expect(await reclamos()).toHaveLength(1);
      // El que perdió queda por revisar, y a mano tampoco pasa: ni desde otro servidor, ni con otro monto
      const [pierde] = [...await pagos(a), ...await pagos(b)];
      for (const s of S) await expect(s.stands.aprobarPago(pierde)).rejects.toThrow("ya pagó otra cosa: stand");
      await expect(S[0].stands.aprobarPago(pierde, 1)).rejects.toThrow("ya pagó otra cosa");
      expect(await panel(pierde)).toMatchObject({ tipo: "usada" });
    });
    it("revisión a mano de dos comprobantes con la misma transacción: el panel lo dice y, aprobados a la vez, pasa uno", async () => {
      sinVerificar();
      const a = await apartada(), b = await apartadaEn(otra);
      await cripto(S[0], a, "PRUEBA7150510426"); await cripto(S[1], b, "prueba-7150510426 ");
      const [pa] = await pagos(a), [pb] = await pagos(b);
      expect([(await panel(pa)).tipo, (await panel(pb)).tipo]).toEqual(["repetida", "repetida"]);
      expect((await panel(pb)).por).toContain("M-01");
      const r = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => S[i % 4].stands.aprobarPago(i % 2 ? pa : pb)));
      expect(r.filter((x: any) => x.status === "fulfilled" && !x.value.yaEstaba)).toHaveLength(1);
      expect([(await reserva(a)).estado, (await reserva(b)).estado].sort()).toEqual(["apartado", "pagado"]);
      expect(await reclamos()).toHaveLength(1);
    });
    it("no se esquiva escribiendo el número de otra forma, con otro método, ni por la venta directa", async () => {
      sinVerificar();
      const a = await apartada(); await cripto(S[0], a, "PRUEBA7150510426"); await S[0].stands.aprobarPago((await pagos(a))[0]);
      const b = await apartadaEn(otra);
      for (const ref of ["prueba7150510426", "PRUEBA 7150510426", "PRUEBA_7150510426", "ID: PRUEBA7150510426", "ＰＲＵＥＢＡ７１５０５１０４２６", "PRUEBA\u200b7150510426", "PRUEBA7150510426/pago"]) {
        await cripto(S[1], b, ref); const [p] = await pagos(b);
        await expect(S[1].stands.aprobarPago(p), ref).rejects.toThrow("ya pagó otra cosa");
        await S[1].stands.rechazarPago(p);
      }
      await expect(S[0].stands.registrarPagoAdmin(b, 149.5, "crypto", "PRUEBA7150510426")).rejects.toThrow("ya pagó otra cosa");
      await expect(S[0].stands.registrarPagoAdmin(b, 149.5, "transferencia", "PRUEBA7150510426")).rejects.toThrow("ya pagó otra cosa");
      await expect(S[0].stands.registrarPagoAdmin(b, 149.5, "crypto", "")).rejects.toThrow("Falta el número");
      const m3 = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-03'`)).id);
      await expect(S[0].stands.ventaDirecta({ standId: m3, negocio: "X", contacto: "Y", monto: 299, metodo: "crypto", referencia: "PRUEBA7150510426" })).rejects.toThrow("ya pagó otra cosa");
      expect(await suma(b, "aprobado")).toBe(149.5); expect(await reclamos()).toHaveLength(1);
    });
    it("un pago aprobado antes de que se anotaran las transacciones también cuenta como usado", async () => {
      sinVerificar();
      const a = await apartada(), b = await apartadaEn(otra);
      await db.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia, estado) VALUES (${a}, 1, 'crypto', 'VIEJA-12345', 'aprobado')`);
      await cripto(S[0], b, "vieja12345");
      await expect(S[0].stands.aprobarPago((await pagos(b))[0])).rejects.toThrow("ya pagó otra cosa: stand M-01");
    });
    it("verificada, pero la aprobación se deshace: la transacción no se pierde, nadie se la quita y el legítimo la recupera", async () => {
      const a = await apartada(), b = await apartadaEn(otra);
      await fallando("festStandReservas", "UPDATE", async () => expect((await cripto(S[0], a, "PRUEBA7150510427")).aprobado).toBe(false));
      expect(await suma(a, "pendiente")).toBe(149.5);
      expect(await reclamos()).toEqual([]);                                        // no quedó gastada a medias
      // Otra tienda la reporta después: sola no se aprueba, porque hay un reporte anterior
      expect((await cripto(S[1], b, "PRUEBA7150510427")).aprobado).toBe(false);
      const [p] = await pagos(a), [q] = await pagos(b);
      const r = await Promise.all(S.map(s => s.stands.aprobarPago(p)));
      expect(r.filter((x: any) => !x.yaEstaba)).toHaveLength(1);
      expect(await reserva(a)).toMatchObject({ estado: "pagado", pagado: "299.00" });
      expect(await reclamos()).toEqual([`PRUEBA7150510427=stand-pago:${p}`]);
      expect((await una(sql`SELECT monto FROM pagosBinanceUsados`)).monto).toBe("149.50");
      await expect(S[3].stands.aprobarPago(q)).rejects.toThrow("ya pagó otra cosa");
    });
    it("lo que el código anterior dejó anotado sigue siendo de su pago, y solo de ese", async () => {
      sinVerificar();
      const a = await apartada(), b = await apartadaEn(otra); await cripto(S[0], a, "PRUEBA7150510426"); await cripto(S[0], b, "PRUEBA7150510426");
      const [p] = await pagos(a), [q] = await pagos(b);
      await db.execute(sql`INSERT INTO pagosBinanceUsados (transactionId, uso, monto) VALUES ('PRUEBA7150510426', ${`stand:${a}:saldo:${p}`}, 149.5)`);
      await expect(S[0].stands.aprobarPago(q)).rejects.toThrow("ya pagó otra cosa");
      await S[1].stands.aprobarPago(p);
      expect((await reserva(a)).estado).toBe("pagado");
    });

    it("sin encender la automática, con las claves puestas: nada se consulta ni se aprueba solo", async () => {
      for (const v of [undefined, "", "false", "1", "TRUE", "si"]) {
        if (v === undefined) delete process.env.BINANCE_AUTO_APPROVAL_ENABLED; else process.env.BINANCE_AUTO_APPROVAL_ENABLED = v;
        const { reservaId } = await S[0].stands.crearSolicitud({ standId: mesa, negocio: "T", contacto: "A", email: "a@a.test", whatsapp: "0414", modalidad: "abono", metodo: "crypto", referencia: "PRUEBA7150510426" });
        expect((await reserva(reservaId)).estado).toBe("pendiente");
      }
      expect(globalThis.fetch).not.toHaveBeenCalled(); expect(await reclamos()).toEqual([]);
      // Apagarla entre la consulta y la aprobación también la detiene
      const [p] = (await todas(sql`SELECT id FROM festStandPagos ORDER BY id LIMIT 1`)).map(x => Number(x.id));
      await expect(S[0].stands.aprobarPago(p, undefined, { evidencia: { clave: "PRUEBA7150510426", monto: 999, moneda: "USDT", fecha: Date.now(), pagador: "" } })).rejects.toThrow("apagada");
    });
    it("lo que Binance confirmó vale solo para ese número, ese monto y esa moneda", async () => {
      const a = await apartada(); await db.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia) VALUES (${a}, 149.5, 'crypto', 'PRUEBA7150510426')`);
      const [p] = await pagos(a), buena = { clave: "PRUEBA7150510426", monto: 149.5, moneda: "USDT", fecha: Date.now(), pagador: "X" };
      for (const mala of [{ clave: "PRUEBA7150510427" }, { clave: "PRUEBA715051042" }, { clave: "" }, { monto: 149 }, { monto: -149.5 }, { moneda: "BNB" }, { fecha: Date.now() - 5 * 86400_000 }]) await expect(S[0].stands.aprobarPago(p, undefined, { evidencia: { ...buena, ...mala } }), JSON.stringify(mala)).rejects.toThrow();
      expect(await reclamos()).toEqual([]); expect(await pagos(a)).toEqual([p]);
      await S[0].stands.aprobarPago(p, undefined, { evidencia: buena });
      expect((await reserva(a)).estado).toBe("pagado");
    });
    it("carrera: un administrador corrige el número mientras Binance contesta por el anterior", async () => {
      const a = await apartada(); let soltar!: () => void; const espera = new Promise<void>(r => { soltar = r; });
      const falso = globalThis.fetch; let preguntando!: () => void; const pregunta = new Promise<void>(r => { preguntando = r; });
      vi.stubGlobal("fetch", async (u: any, i: any) => { preguntando(); await espera; return falso(u, i); });
      vi.resetModules(); const fresco = await abrir();                              // sin historial recordado
      const reporte = cripto(fresco, a, "PRUEBA7150510426"); await pregunta;
      const [p] = await pagos(a);
      await S[1].stands.conciliarBinance(p, { referencia: "OTRA99998888777766", motivo: "la tienda mandó otro" }, 7);
      soltar();
      expect((await reporte).aprobado).toBe(false);                                 // Binance dijo que sí al número viejo: no sirve para el nuevo
      expect(await pagos(a)).toEqual([p]); expect(await reclamos()).toEqual([]);
      // Y quien tenía abierta la pantalla con el número viejo tampoco aprueba el nuevo sin verlo
      await expect(S[2].stands.aprobarPago(p, undefined, { vista: "PRUEBA7150510426" })).rejects.toThrow("cambió mientras se revisaba");
      await S[2].stands.aprobarPago(p, undefined, { vista: "OTRA99998888777766" });
      expect(await reclamos()).toEqual([`OTRA99998888777766=stand-pago:${p}`]);
    });
    it("el mismo número con otro método: se bloquea si es de Binance, y no si es una casualidad de otro banco", async () => {
      sinVerificar();
      const a = await apartada(), b = await apartadaEn(otra), largo = "287654321098765432";
      // Primero como transferencia y después como Binance: es la misma, no paga dos veces
      await S[0].stands.registrarPagoAdmin(a, 10, "transferencia", largo);
      await expect(S[0].stands.registrarPagoAdmin(b, 10, "crypto", largo)).rejects.toThrow("ya pagó otra cosa: stand M-01");
      // Números cortos: el de un pago móvil no es el de Binance
      await S[0].stands.registrarPagoAdmin(a, 10, "crypto", "12345678");
      for (const m of ["pago_movil", "zelle", "transferencia"]) expect((await S[0].stands.registrarPagoAdmin(b, 1, m, "12345678")).ok).toBe(true);
      for (const m of ["otro", "efectivo"]) await expect(S[0].stands.registrarPagoAdmin(b, 1, m, "12345678"), m).rejects.toThrow("ya pagó otra cosa");
      // Dos pagos móviles con la misma referencia: no es asunto de Binance
      for (const r of [a, b]) expect((await S[0].stands.registrarPagoAdmin(r, 1, "pago_movil", "00112233")).ok).toBe(true);
    });

    describe("corregir una transacción", () => {
      beforeEach(sinVerificar);
      const bitacora = () => todas(sql`SELECT pagoId, adminId, referenciaAntes, referenciaDespues, usoAntes, motivo FROM festBinanceConciliaciones ORDER BY id`);
      it("un número incompleto se corrige con motivo; lo que reportó la tienda no se borra", async () => {
        const a = await apartada(); await cripto(S[0], a, "abc"); const [p] = await pagos(a);
        expect(await panel(p)).toMatchObject({ tipo: "invalida" });
        await expect(S[0].stands.aprobarPago(p)).rejects.toThrow("Falta el número de transacción");
        await expect(S[0].stands.conciliarBinance(p, { referencia: "PRUEBA7150510426", motivo: " " }, 7)).rejects.toThrow("motivo");
        await S[0].stands.conciliarBinance(p, { referencia: "PRUEBA7150510426", motivo: "Lo mandó por WhatsApp" }, 7);
        expect((await pagos(a))).toEqual([p]);                                     // corregir no aprueba
        expect(await una(sql`SELECT referencia, referenciaRevisada FROM festStandPagos WHERE id = ${p}`)).toEqual({ referencia: "abc", referenciaRevisada: "PRUEBA7150510426" });
        expect(await bitacora()).toEqual([{ pagoId: p, adminId: 7, referenciaAntes: "abc", referenciaDespues: "PRUEBA7150510426", usoAntes: null, motivo: "Lo mandó por WhatsApp" }]);
        await S[0].stands.aprobarPago(p); expect((await reserva(a)).estado).toBe("pagado");
        await expect(S[0].stands.conciliarBinance(p, { referencia: "PRUEBA7150510427", motivo: "otro intento" }, 7)).rejects.toThrow("por revisar");
      });
      it("no le quita a nadie una transacción que ya pagó algo aprobado", async () => {
        const a = await apartada(), b = await apartadaEn(otra);
        await cripto(S[0], a, "PRUEBA7150510426"); await S[0].stands.aprobarPago((await pagos(a))[0]);
        await cripto(S[0], b, "PRUEBA7150510499"); const [q] = await pagos(b);
        await expect(S[0].stands.conciliarBinance(q, { referencia: "prueba 7150510426", motivo: "es de esta tienda" }, 7)).rejects.toThrow("No se puede usar aquí");
        expect(await bitacora()).toEqual([]);
      });
      it("si quedó anotada en un pago rechazado, se pasa al correcto y se guarda de quién era", async () => {
        const a = await apartada(), b = await apartadaEn(otra);
        await cripto(S[0], a, "PRUEBA7150510426"); const [p] = await pagos(a);
        await db.execute(sql`INSERT INTO pagosBinanceUsados (transactionId, uso, monto) VALUES ('PRUEBA7150510426', ${`stand-pago:${p}`}, 149.5)`);
        await cripto(S[0], b, "PRUEBA7150510426"); const [q] = await pagos(b);
        await expect(S[0].stands.conciliarBinance(q, { motivo: "era de esta tienda" }, 7)).rejects.toThrow("ya pagó otra cosa");   // el otro sigue por revisar
        await S[0].stands.rechazarPago(p);
        expect((await panel(q)).liberable).toBeTruthy();
        await expect(S[0].stands.aprobarPago(q)).rejects.toThrow("ya pagó otra cosa");   // nunca sola: primero la corrige una persona
        await S[0].stands.conciliarBinance(q, { motivo: "era de esta tienda" }, 7);
        expect((await bitacora())[0]).toMatchObject({ pagoId: q, usoAntes: `stand-pago:${p}` });
        await S[0].stands.aprobarPago(q);
        expect(await reclamos()).toEqual([`PRUEBA7150510426=stand-pago:${q}`]);
      });
      it("solo el administrador con acceso completo", async () => {
        const { appRouter } = await import("./routers"); (await import("./esquemaEstado")).ponerEsquema({ estado: "listo", paso: null, codigo: null });
        const como = (user: any) => appRouter.createCaller({ user, req: { headers: {} }, res: {} } as any).stands.conciliarBinance({ pagoId: 1, motivo: "prueba de permiso" });
        await expect(como({ id: 6, role: "user", adminApps: "tienda,fest,guild,web" })).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(como(null)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
        await expect(como({ id: 1, role: "admin" })).rejects.toThrow("Pago no encontrado");
      });
    });

    it("boletos y misiones extra comparten la regla, en los dos sentidos", async () => {
      sinVerificar();
      const boletos = await import("./boletosOnline"), tiendas = await import("./standTiendas");
      const orden = async (ref: string, estado: string) => { const r: any = await db.execute(sql`INSERT INTO festBoletoOrdenes (clave, eventId, ticketTypeId, tipoNombre, cantidad, monto, nombre, apellido, telefono, email, metodo, referencia, estado) VALUES (LEFT(REPLACE(UUID(), '-', ''), 24), 0, 0, 'X', 1, 10, 'N', 'A', '0', 'n@a.test', 'crypto', ${ref}, ${estado})`); return Number(r[0].insertId); };
      const extra = async (ref: string, estado = "pendiente") => { const r: any = await db.execute(sql`INSERT INTO festMisionExtras (storeId, cantidad, monto, metodo, referencia, estado) VALUES (0, 1, 20, 'crypto', ${ref}, ${estado})`); return Number(r[0].insertId); };
      try {
        await orden("BOLETO0001", "aprobado"); await extra("MISION0001", "aprobado");
        const a = await apartada();
        for (const [ref, por] of [["BOLETO0001", "compra de boletos"], ["MISION0001", "misión extra"]]) {
          await cripto(S[0], a, ref); const [p] = await pagos(a);
          await expect(S[0].stands.aprobarPago(p)).rejects.toThrow(por); await S[0].stands.rechazarPago(p);
        }
        await cripto(S[0], a, "PRUEBA7150510426"); await S[0].stands.aprobarPago((await pagos(a))[0]);
        const o = await orden("PRUEBA7150510426", "pendiente"), e = await extra("PRUEBA7150510426"), e2 = await extra("PRUEBA7150510427");
        await expect(boletos.aprobarOrden(o)).rejects.toThrow("ya pagó otra cosa: stand M-01");
        await expect(tiendas.revisarExtra(e, true)).rejects.toThrow("ya pagó otra cosa: stand M-01");
        expect([(await una(sql`SELECT estado FROM festBoletoOrdenes WHERE id = ${o}`)).estado, (await una(sql`SELECT estado FROM festMisionExtras WHERE id = ${e}`)).estado]).toEqual(["pendiente", "pendiente"]);
        expect(await tiendas.revisarExtra(e, false)).toMatchObject({ ok: true });   // rechazar sí
        await Promise.all([tiendas.revisarExtra(e2, true), tiendas.revisarExtra(e2, true)]);
        expect(await reclamos()).toContain(`PRUEBA7150510427=mision-extra:${e2}`);
      } finally { await db.execute(sql`DELETE FROM festBoletoOrdenes WHERE email = 'n@a.test'`); await db.execute(sql`DELETE FROM festMisionExtras WHERE storeId = 0`); }
    });

    describe("boletos en línea y misiones extra", () => {
      let boletos: typeof import("./boletosOnline"), tiendas: typeof import("./standTiendas"), evento = 0, tipo = 0;
      const REF = "PRUEBA7150510426", clave = () => una(sql`SELECT LEFT(REPLACE(UUID(), '-', ''), 24) AS c`).then(x => x.c as string);
      const orden = async (ref = REF, metodo = "crypto", cantidad = 2) => { const c = await clave(); const r: any = await db.execute(sql`INSERT INTO festBoletoOrdenes (clave, eventId, ticketTypeId, tipoNombre, cantidad, monto, nombre, apellido, telefono, email, metodo, referencia) VALUES (${c}, ${evento}, ${tipo}, 'X', ${cantidad}, 100, 'N', 'A', '0', 'n@a.test', ${metodo}, ${ref})`); return { id: Number(r[0].insertId), clave: c }; };
      const estado = async (id: number) => (await una(sql`SELECT estado FROM festBoletoOrdenes WHERE id = ${id}`)).estado;
      const emitidos = async (id: number) => Number((await una(sql`SELECT COUNT(*) AS n FROM eventTickets WHERE batch = ${`WEB${id}`} AND eventId = ${evento}`)).n);
      const extra = async (ref = REF) => { const r: any = await db.execute(sql`INSERT INTO festMisionExtras (storeId, cantidad, monto, metodo, referencia) VALUES (0, 1, 20, 'crypto', ${ref})`); return Number(r[0].insertId); };
      beforeEach(async () => {
        boletos = await import("./boletosOnline"); tiendas = await import("./standTiendas");
        await db.execute(sql`INSERT INTO events (name, startDate, endDate, location, active, createdAt) VALUES ('prueba-emision', CURDATE(), CURDATE(), 'X', 0, NOW())`); evento = Number((await una(sql`SELECT MAX(id) AS id FROM events`)).id);
        await db.execute(sql`INSERT INTO ticketTypes (eventId, name, priceUsd, days, active, sortOrder, esVip, bonos, archivado, cupo) VALUES (${evento}, 'X', 15, 2, 1, 0, 0, 0, 0, 3)`); tipo = Number((await una(sql`SELECT MAX(id) AS id FROM ticketTypes`)).id);
      });
      afterEach(async () => {
        await db.execute(sql.raw("DROP TRIGGER IF EXISTS falla_prueba"));
        for (const [t, c] of [["eventTickets", "eventId"], ["ticketTypes", "eventId"], ["events", "id"]]) await db.execute(sql`DELETE FROM ${sql.raw(t)} WHERE ${sql.raw(c)} = ${evento}`);
        await db.execute(sql`DELETE FROM festBoletoOrdenes WHERE email = 'n@a.test'`); await db.execute(sql`DELETE FROM festMisionExtras WHERE storeId = 0`);
      });

      it("si falla la emisión no queda aprobada, ni gastada la transacción, ni boletos sueltos; al reintentar salen una vez", async () => {
        const { id } = await orden();
        await fallando("eventTickets", "INSERT", () => expect(boletos.aprobarOrden(id)).rejects.toThrow("no quedó nada a medias"));
        expect([await estado(id), await emitidos(id), await reclamos()]).toEqual(["pendiente", 0, []]);
        const r = await Promise.all(Array.from({ length: 6 }, () => boletos.aprobarOrden(id)));
        expect(r.filter((x: any) => !x.yaEstaba)).toHaveLength(1);
        expect([await estado(id), await emitidos(id), await reclamos()]).toEqual(["aprobado", 2, [`${REF}=boleto:${id}`]]);
      });
      it("sin cupo: sigue por revisar, sin gastar la transacción", async () => {
        const a = await orden(), b = await orden("PRUEBA7150510427");
        await boletos.aprobarOrden(a.id);
        await expect(boletos.aprobarOrden(b.id)).rejects.toThrow("Ya no quedan suficientes");
        expect([await estado(b.id), await emitidos(b.id), await reclamos()]).toEqual(["pendiente", 0, [`${REF}=boleto:${a.id}`]]);
      });
      it("el cupo vale entre servidores: espera a quien está emitiendo y cuenta lo que dejó", async () => {
        const { id } = await orden("", "pago_movil"); let espera!: Promise<any>;
        await db.transaction(async (tx: any) => {
          await tx.execute(sql`SELECT id FROM ticketTypes WHERE id = ${tipo} FOR UPDATE`);
          espera = boletos.aprobarOrden(id).catch(e => e);
          await new Promise(r => setTimeout(r, 200));
          for (const n of [1, 2]) await tx.execute(sql`INSERT INTO eventTickets (eventId, token, code, status, ticketTypeId, createdAt) VALUES (${evento}, UUID(), ${`X${evento}-${n}`}, 'sold', ${tipo}, NOW())`);
        });
        expect((await espera).message).toContain("Ya no quedan suficientes");
        expect([await estado(id), await emitidos(id)]).toEqual(["pendiente", 0]);
      });
      it("una compra que el código anterior dejó aprobada sin boletos: se marca, y terminarla los emite una vez sin volver a cobrar", async () => {
        const { id } = await orden(); await db.execute(sql`UPDATE festBoletoOrdenes SET estado = 'aprobado', lote = ${`WEB${id}`} WHERE id = ${id}`);
        expect((await boletos.panelOrdenes()).find((o: any) => o.id === id).sinBoletos).toBe(true);
        await Promise.all([boletos.aprobarOrden(id), boletos.aprobarOrden(id)]);
        expect(await emitidos(id)).toBe(2);
        expect((await boletos.panelOrdenes()).find((o: any) => o.id === id).sinBoletos).toBe(false);
      });
      it("aprobar y rechazar a la vez: gana uno, y si gana el rechazo no se gasta la transacción (boletos y misiones)", async () => {
        for (let v = 0; v < 8; v++) {
          await db.execute(sql`DELETE FROM pagosBinanceUsados`); await db.execute(sql`DELETE FROM eventTickets WHERE eventId = ${evento}`); await db.execute(sql`UPDATE festBoletoOrdenes SET estado = 'rechazado' WHERE email = 'n@a.test'`); await db.execute(sql`UPDATE festMisionExtras SET estado = 'rechazado' WHERE storeId = 0`);
          const { id } = await orden(), si = () => boletos.aprobarOrden(id), no = () => boletos.rechazarOrden(id);
          await Promise.allSettled(v % 2 ? [si(), no()] : [no(), si()]);
          const e = await estado(id); expect([await emitidos(id), (await reclamos()).length]).toEqual(e === "aprobado" ? [2, 1] : [0, 0]);
          const m = await extra("PRUEBA7150510427"), msi = () => tiendas.revisarExtra(m, true), mno = () => tiendas.revisarExtra(m, false);
          await Promise.allSettled(v % 2 ? [msi(), mno()] : [mno(), msi()]);
          const em = (await una(sql`SELECT estado FROM festMisionExtras WHERE id = ${m}`)).estado;
          expect((await reclamos()).some(x => x.startsWith("PRUEBA7150510427"))).toBe(em === "aprobado");
        }
      });
      it("una misión ya rechazada no gasta la transacción, y si la base falla queda por revisar y se puede repetir", async () => {
        const m = await extra(); await tiendas.revisarExtra(m, false); await tiendas.revisarExtra(m, true);
        expect(await reclamos()).toEqual([]);
        const n = await extra();
        await fallando("festMisionExtras", "UPDATE", () => expect(tiendas.revisarExtra(n, true)).rejects.toThrow("no quedó nada a medias"));
        expect([(await una(sql`SELECT estado FROM festMisionExtras WHERE id = ${n}`)).estado, await reclamos()]).toEqual(["pendiente", []]);
        await tiendas.revisarExtra(n, true); expect(await reclamos()).toEqual([`${REF}=mision-extra:${n}`]);
      });
      it("carrera: dos solicitudes del comprador cambian el número mientras Binance contesta. Solo se aprueba el que Binance confirmó", async () => {
        for (const ganaElMalo of [true, false]) {
          await db.execute(sql`DELETE FROM pagosBinanceUsados`); await db.execute(sql`DELETE FROM eventTickets WHERE eventId = ${evento}`);
          const o = await orden("INICIAL00000000000"); let soltar!: () => void, preguntando!: () => void;
          const espera = new Promise<void>(r => { soltar = r; }), pregunta = new Promise<void>(r => { preguntando = r; });
          vi.stubGlobal("fetch", vi.fn(async () => { preguntando(); await espera; return new Response(JSON.stringify({ code: "000000", data: [{ transactionId: REF, amount: "100", currency: "USDT", transactionTime: Date.now() }] }), { status: 200 }); }));
          vi.resetModules(); const b = await import("./boletosOnline");
          const buena = b.reintentarVerificacion(o.clave, REF); await pregunta;
          if (ganaElMalo) await db.execute(sql`UPDATE festBoletoOrdenes SET referencia = 'ROBADA777766665555' WHERE id = ${o.id}`);
          else await Promise.race([b.reintentarVerificacion(o.clave, "ROBADA777766665555").catch(() => {}), new Promise(r => setTimeout(r, 80))]).then(() => db.execute(sql`UPDATE festBoletoOrdenes SET referencia = ${REF} WHERE id = ${o.id}`));
          soltar(); const r = await buena;
          if (ganaElMalo) { expect(r.estado).toBe("pendiente"); expect(r.mensaje).toContain("cambió"); expect([await estado(o.id), await emitidos(o.id), await reclamos()]).toEqual(["pendiente", 0, []]); }
          else { expect(r.estado).toBe("aprobado"); expect(await reclamos()).toEqual([`${REF}=boleto:${o.id}`]); }
          expect((await una(sql`SELECT verificacion FROM festBoletoOrdenes WHERE id = ${o.id}`)).verificacion).toBe(ganaElMalo ? null : "binance_ok");
        }
      });
      it("el número no se puede cambiar después de aprobar ni de rechazar, y el administrador aprueba el que vio", async () => {
        sinVerificar();
        const o = await orden();
        await boletos.reintentarVerificacion(o.clave, "CAMBIADA5555444433");
        await expect(boletos.aprobarOrden(o.id, { vista: REF })).rejects.toThrow("cambió mientras se revisaba");
        await boletos.aprobarOrden(o.id, { vista: "CAMBIADA5555444433" });
        expect(await boletos.reintentarVerificacion(o.clave, "NUEVA11112222333")).toMatchObject({ estado: "aprobado" });
        expect((await una(sql`SELECT referencia FROM festBoletoOrdenes WHERE id = ${o.id}`)).referencia).toBe("CAMBIADA5555444433");
        const p = await orden("PRUEBA7150510427"); await boletos.rechazarOrden(p.id);
        await expect(boletos.reintentarVerificacion(p.clave, "NUEVA11112222333")).rejects.toThrow("rechazada");
        await expect(boletos.aprobarOrden(p.id)).rejects.toThrow("rechazada");
      });
    });
  });
});
