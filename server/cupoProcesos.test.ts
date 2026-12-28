/**
 * El último lugar, disputado por procesos de verdad: venden en tienda, aprueban compras de
 * la web, cambian boletos de tipo, los reactivan y deshacen ventas, cada uno con su memoria y sus conexiones. Lo único común
 * es MySQL.
 */
import { spawn } from "child_process";
import type { Modo } from "./cupoVendedor.fixture";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("cupo entre procesos (base de datos)", () => {
  let db: any, evento = 0, abierta = 0; const vivos = new Set<ReturnType<typeof spawn>>();
  const una = async (q: any) => ((await db.execute(q)) as any)[0][0];
  const vendidos = async (tipo: number) => Number((await una(sql`SELECT COUNT(*) AS n FROM eventTickets WHERE ticketTypeId = ${tipo} AND status = 'sold'`)).n);
  const insertado = async (q: any) => Number(((await db.execute(q)) as any)[0].insertId);

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS; db = await (await import("./db")).getDb();
    await (await import("./esquemaStands")).prepararEsquema();
    await (await import("./tickets")).tiendaEnLinea();
    evento = await insertado(sql`INSERT INTO events (name, startDate, endDate, location, active, createdAt) VALUES ('prueba-cupo', CURDATE(), CURDATE(), 'X', 1, NOW())`);
    abierta = await tiendaCon(null);
  });
  const limpiar = async () => { for (const t of ["eventTickets", "ticketTypes", "festBoletoOrdenes"]) await db.execute(sql`DELETE FROM ${sql.raw(t)} WHERE eventId = ${evento}`); await db.execute(sql`DELETE FROM pagosBinanceUsados WHERE transactionId LIKE 'CUPO%'`); await db.execute(sql`DELETE FROM stores WHERE name LIKE 'Tienda cupo%' AND id <> ${abierta}`); };
  afterEach(async () => { for (const p of vivos) p.kill("SIGKILL"); vivos.clear(); await limpiar(); });
  afterAll(async () => { if (evento) await db.execute(sql`DELETE FROM events WHERE id = ${evento}`); await db.execute(sql`DELETE FROM stores WHERE id = ${abierta}`); });

  const tipoCon = (cupo: number | null) => insertado(sql`INSERT INTO ticketTypes (eventId, name, priceUsd, days, active, sortOrder, esVip, bonos, archivado, cupo) VALUES (${evento}, 'VIP', 99, 2, 1, 0, 1, 0, 0, ${cupo})`);
  let serie = 0;
  const tiendaCon = (cupo: number | null) => insertado(sql`INSERT INTO stores (name, active, vendeBoletos, cupoBoletos, createdAt) VALUES (${`Tienda cupo ${++serie}`}, 1, 1, ${cupo}, NOW())`);
  const boleto = (tipo: number, estado = "sold", tienda = abierta) => insertado(sql`INSERT INTO eventTickets (eventId, token, code, status, ticketTypeId, storeId, buyerName, priceUsd, rateBs, soldAt, createdAt) VALUES (${evento}, ${`cupo${evento}x${++serie}`}, ${`C${evento}-${serie}`}, ${estado}, ${tipo}, ${tienda}, 'N', 25, 10, NOW(), NOW())`);
  const boletosCon = async (n: number, ...a: Parameters<typeof boleto>) => { const r: number[] = []; for (let i = 0; i < n; i++) r.push(await boleto(...a)); return r; };
  const deTienda = async (id: number) => Number((await una(sql`SELECT COUNT(*) AS n FROM eventTickets WHERE storeId = ${id} AND status = 'sold'`)).n);
  const blancos = async (n: number) => { const r: string[] = []; for (let i = 0; i < n; i++) { const t = `cupo${evento}x${++serie}`; await db.execute(sql`INSERT INTO eventTickets (eventId, token, code, status, createdAt) VALUES (${evento}, ${t}, ${`C${evento}-${serie}`}, 'blank', NOW())`); r.push(t); } return r; };
  const ordenes = async (tipo: number, n: number, metodo = "pago_movil", cantidad = 1) => { const r: number[] = []; for (let i = 0; i < n; i++) r.push(await insertado(sql`INSERT INTO festBoletoOrdenes (clave, eventId, ticketTypeId, tipoNombre, cantidad, monto, nombre, apellido, telefono, email, metodo, referencia) VALUES (LEFT(REPLACE(UUID(), '-', ''), 24), ${evento}, ${tipo}, 'VIP', ${cantidad}, 99, 'N', 'A', '0', 'n@a.test', ${metodo}, ${metodo === "crypto" ? `CUPO7150510${1000000 + ++serie}` : null})`)); return r; };

  const proceso = (modo: Modo, tipo: number, que: (string | number)[], env: Record<string, string> = APAGADO, mas: { tienda?: number; otro?: number } = {}) => {
    const { RESEND_API_KEY: _r, VITEST: _v, ...limpio } = process.env;
    const p = spawn(process.execPath, ["--import", "tsx", "server/cupoVendedor.fixture.ts", JSON.stringify({ modo, tipo, que, tienda: abierta, ...mas })], { env: { ...limpio, DATABASE_URL: URL_PRUEBAS!, NODE_ENV: "test", ...env } as any, stdio: ["pipe", "pipe", "pipe"] });
    vivos.add(p); let salida = "", error = "";
    p.stderr!.on("data", d => { error += d; });
    const esperar = (marca: RegExp) => new Promise<RegExpExecArray>((ok, no) => { const ver = () => { const m = marca.exec(salida); if (m) ok(m); }; p.stdout!.on("data", d => { salida += d; ver(); }); p.on("exit", () => { ver(); no(new Error(`se cerró: ${error.slice(-600)}`)); }); });
    const listo = esperar(/LISTO\n/), fin = esperar(/FIN (.*)\n/); fin.catch(() => {});
    return { pid: p.pid, listo, empezar: () => p.stdin!.write("ya\n"), fin: fin.then(m => JSON.parse(m[1]) as string[]) };
  };
  const carrera = async (ps: ReturnType<typeof proceso>[]) => { await Promise.all(ps.map(p => p.listo)); expect(new Set(ps.map(p => p.pid)).size).toBe(ps.length); ps.forEach(p => p.empezar()); return Promise.all(ps.map(p => p.fin)); };

  const APAGADO = { PAYMENTS_ALERTS_ENABLED: "false", BINANCE_AUTO_APPROVAL_ENABLED: "false" };
  const ENCENDIDO = { PAYMENTS_ALERTS_ENABLED: "true", BINANCE_AUTO_APPROVAL_ENABLED: "true", TELEGRAM_BOT_TOKEN: "", BINANCE_API_KEY: "" };
  for (const [nombre, env] of [["banderas apagadas", APAGADO], ["banderas encendidas", ENCENDIDO]] as const) {
    it(`tres procesos en tienda y tres por la web, con pago móvil y Binance: se vende exactamente el cupo (${nombre})`, async () => {
      const tipo = await tipoCon(7);
      const r = await carrera([
        ...await Promise.all([1, 2, 3].map(async () => proceso("fisico", tipo, await blancos(6), env))),
        proceso("digital", tipo, await ordenes(tipo, 6), env), proceso("digital", tipo, await ordenes(tipo, 6), env), proceso("digital", tipo, await ordenes(tipo, 6, "crypto"), env),
      ]);
      expect(await vendidos(tipo)).toBe(7);
      const todas = r.flat(); expect(todas.filter(x => x === "ok")).toHaveLength(7);
      for (const x of todas.filter(x => x !== "ok")) expect(x).toMatch(/Ya no quedan/);
      // Cada compra aprobada tiene su boleto, y la que no entró sigue por revisar sin gastar su transacción
      expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festBoletoOrdenes o WHERE o.eventId = ${evento} AND (o.estado = 'aprobado') <> EXISTS (SELECT 1 FROM eventTickets t WHERE t.batch = CONCAT('WEB', o.id) AND t.eventId = o.eventId)`)).n)).toBe(0);
      expect(Number((await una(sql`SELECT COUNT(*) AS n FROM pagosBinanceUsados WHERE transactionId LIKE 'CUPO%'`)).n)).toBe(Number((await una(sql`SELECT COUNT(*) AS n FROM festBoletoOrdenes WHERE eventId = ${evento} AND metodo = 'crypto' AND estado = 'aprobado'`)).n));
    }, 60_000);
  }
  it("el último boleto, veinte veces: uno en tienda y uno por la web, siempre gana uno", async () => {
    for (let ronda = 0; ronda < 4; ronda++) {
      const tipos = await Promise.all(Array.from({ length: 5 }, () => tipoCon(1)));
      const ps = []; for (const t of tipos) ps.push(proceso("fisico", t, await blancos(1), APAGADO), proceso("digital", t, await ordenes(t, 1), APAGADO));
      await carrera(ps);
      expect(await Promise.all(tipos.map(vendidos))).toEqual([1, 1, 1, 1, 1]);
    }
  }, 120_000);
  it("una compra de varios no entra a medias: o caben todos o ninguno", async () => {
    const tipo = await tipoCon(5);
    await carrera([proceso("digital", tipo, await ordenes(tipo, 3, "pago_movil", 3), APAGADO), proceso("fisico", tipo, await blancos(4), APAGADO), proceso("digital", tipo, await ordenes(tipo, 3, "pago_movil", 3), APAGADO)]);
    expect(await vendidos(tipo)).toBeLessThanOrEqual(5);
    expect(Number((await una(sql`SELECT COUNT(*) AS n FROM (SELECT batch, COUNT(*) AS c FROM eventTickets WHERE eventId = ${evento} AND batch IS NOT NULL GROUP BY batch) x WHERE c <> 3`)).n)).toBe(0);
  }, 60_000);
  it("el mismo boleto de papel en tres procesos se vende una vez, y sin cupo nadie se queda sin vender", async () => {
    const tipo = await tipoCon(null), [t] = await blancos(1), otros = await blancos(6);
    const r = await carrera([0, 1, 2].map(i => proceso("fisico", tipo, [t, ...otros.slice(i * 2, i * 2 + 2)], APAGADO)));
    expect(r.map(x => x[0]).filter(x => x === "ok")).toHaveLength(1);
    expect(r.flatMap(x => x.slice(1))).toEqual(Array(6).fill("ok"));
  }, 60_000);

  const okDe = (r: string[][]) => r.flat().filter(x => x === "ok").length;
  /** Lo que no salió, salió por el cupo: nunca por un interbloqueo ni por un error de la base */
  const soloCupo = (r: string[][]) => { for (const x of r.flat()) if (x !== "ok") expect(x).toMatch(/Ya no quedan|ya vendió sus/); };
  const mientras = async (bloqueo: any, fn: (tx: any) => Promise<unknown>) => db.transaction(async (tx: any) => { await tx.execute(bloqueo); return fn(tx); }, { isolationLevel: "read committed" });
  const pausa = (ms = 250) => new Promise(r => setTimeout(r, ms));
  const T = () => import("./tickets");
  const venta = (token: string, tipo: number, tienda = abierta) => ({ token, ticketTypeId: tipo, buyerName: "N", buyerLastName: "A", buyerPhone: "0000", storeId: tienda, userId: 0 });

  describe("cupo de cada tienda", () => {
    for (const [nombre, env] of [["apagadas", APAGADO], ["encendidas", ENCENDIDO]] as const) it(`cuatro procesos de la misma tienda, cada uno con otro tipo: vende exactamente su cupo (banderas ${nombre})`, async () => {
      const tienda = await tiendaCon(7), r = await carrera(await Promise.all([1, 2, 3, 4].map(async () => proceso("fisico", await tipoCon(null), await blancos(5), env, { tienda }))));
      expect([await deTienda(tienda), okDe(r)]).toEqual([7, 7]); soloCupo(r);
    }, 60_000);
    it("el último lugar de la tienda, veinte veces: una venta y un anulado que se reactiva, gana uno", async () => {
      for (let ronda = 0; ronda < 4; ronda++) {
        const tipo = await tipoCon(null), otro = await tipoCon(null), tiendas = await Promise.all(Array.from({ length: 5 }, () => tiendaCon(1)));
        const ps = []; for (const tienda of tiendas) ps.push(proceso("fisico", tipo, await blancos(1), APAGADO, { tienda }), proceso("reactivar", otro, [await boleto(otro, "void", tienda)]));
        const r = await carrera(ps); soloCupo(r);
        expect(await Promise.all(tiendas.map(deTienda))).toEqual([1, 1, 1, 1, 1]);
      }
    }, 120_000);
    it("la tienda bloqueada en otra conexión: la venta espera y cuenta lo que dejó; si se suspendió o cambió su plan, no vende", async () => {
      const { venderBoleto } = await T(), tipo = await tipoCon(null), tienda = await tiendaCon(1), [a, b, c] = await blancos(3); let hecho = false, espera!: Promise<any>;
      await mientras(sql`SELECT id FROM stores WHERE id = ${tienda} FOR UPDATE`, async tx => {
        espera = venderBoleto(venta(a, tipo, tienda)).catch(e => e).finally(() => { hecho = true; }); await pausa(); expect(hecho).toBe(false);
        await tx.execute(sql`UPDATE eventTickets SET status = 'sold', ticketTypeId = ${tipo}, storeId = ${tienda} WHERE token = ${b}`);
      });
      expect((await espera).message).toContain("ya vendió sus 1 boletos"); expect(await deTienda(tienda)).toBe(1);
      for (const [cambio, dice] of [[sql`active = 0`, "desactivada"], [sql`active = 1, vendeBoletos = 0`, "no incluye venta"]] as const) {
        await mientras(sql`UPDATE stores SET cupoBoletos = 9, ${cambio} WHERE id = ${tienda}`, async () => { espera = venderBoleto(venta(c, tipo, tienda)).catch(e => e); await pausa(); });
        expect((await espera).message).toContain(dice);
      }
      expect(await deTienda(tienda)).toBe(1);
    });
    it("si el plan baja por debajo de lo vendido no se toca ningún boleto: queda cerrada, muestra cero y puede corregir sin vender más", async () => {
      const { venderBoleto, corregirBoleto, deshacerVenta } = await T(), { estadoCupo } = await import("./standTiendas"), tipo = await tipoCon(null), otro = await tipoCon(null), tienda = await tiendaCon(5), ids = await boletosCon(4, tipo, "sold", tienda);
      await db.execute(sql`UPDATE stores SET cupoBoletos = 2 WHERE id = ${tienda}`); const [papel] = await blancos(1);
      const ver = () => estadoCupo({ id: tienda, plan: "gremio", cupoBoletos: 2, vendeBoletos: true }), vender = () => venderBoleto(venta(papel, tipo, tienda));
      expect(await ver()).toMatchObject({ vendidos: 4, restantes: 0, agotado: true });
      await expect(vender()).rejects.toThrow("ya vendió sus 2");
      await corregirBoleto(ids[0], { ticketTypeId: otro }); expect(await deTienda(tienda)).toBe(4);
      await deshacerVenta(ids[0]); await deshacerVenta(ids[0]); await corregirBoleto(ids[1], { status: "void" });
      expect(await ver()).toMatchObject({ vendidos: 2, restantes: 0 }); await expect(vender()).rejects.toThrow("ya vendió sus 2"); await expect(corregirBoleto(ids[1], { status: "sold" })).rejects.toThrow("ya vendió sus 2");
      await corregirBoleto(ids[2], { status: "void" }); await vender(); expect(await ver()).toMatchObject({ vendidos: 2, restantes: 0 });
    });
    it("cuatro servidores arrancan a la vez con un stand recién pagado: nace una sola tienda, con un solo cupo", async () => {
      const mesa = await una(sql`SELECT id FROM festStands WHERE tipo = 'gremio' AND reservaId IS NULL LIMIT 1`);
      const reserva = await insertado(sql`INSERT INTO festStandReservas (standId, tipo, precio, negocio, contacto, email, whatsapp, modalidad, estado, pagado) VALUES (${mesa.id}, 'gremio', 10, 'Tienda cupo de stand', 'N', '', '0', 'completo', 'pagado', 10)`);
      await db.execute(sql`UPDATE festStands SET reservaId = ${reserva} WHERE id = ${mesa.id}`);
      try {
        await carrera([1, 2, 3, 4].map(() => proceso("sincronizar", 0, [0])));
        expect(await una(sql`SELECT COUNT(*) AS n, SUM(cupoBoletos) AS cupo FROM stores WHERE standReservaId = ${reserva}`)).toMatchObject({ n: 1, cupo: "240" });
      } finally { await db.execute(sql`UPDATE festStands SET reservaId = NULL WHERE id = ${mesa.id}`); await db.execute(sql`DELETE FROM festStandReservas WHERE id = ${reserva}`); }
    }, 60_000);
  });

  describe("cambio de tipo y reactivación", () => {
    it("el último cupo, veinte veces: tienda, web, cambio de tipo y reactivación en procesos distintos, gana uno", async () => {
      for (let ronda = 0; ronda < 5; ronda++) {
        const otro = await tipoCon(null), tipos = await Promise.all(Array.from({ length: 4 }, () => tipoCon(1))), movidos = await boletosCon(4, otro);
        const papel = await blancos(4), web = (await Promise.all(tipos.map(t => ordenes(t, 1)))).flat(), nulos: number[] = []; for (const t of tipos) nulos.push(await boleto(t, "void"));
        // Tres de los cuatro caminos por cupo, para que se turnen
        const ps = tipos.flatMap((t, i) => ([["fisico", papel[i]], ["digital", web[i]], ["cambiar", movidos[i]], ["reactivar", nulos[i]]] as const).filter((_, c) => c !== (i + ronda) % 4).map(([modo, q]) => proceso(modo, t, [q])));
        const r = await carrera(ps); soloCupo(r);
        expect([await Promise.all(tipos.map(vendidos)), okDe(r)]).toEqual([[1, 1, 1, 1], 4]);
        // Quien no cupo sigue siendo del tipo de antes, con su precio
        expect(Number((await una(sql`SELECT COUNT(*) AS n FROM eventTickets WHERE eventId = ${evento} AND ticketTypeId = ${otro} AND (status <> 'sold' OR priceUsd <> 25)`)).n)).toBe(0);
        await limpiar();
      }
    }, 180_000);
    it("cambios cruzados, ventas y deshacer a la vez entre dos tipos con cupo: sin interbloqueos y sin pasarse", async () => {
      const a = await tipoCon(12), b = await tipoCon(12), tienda = await tiendaCon(20), deA = await boletosCon(5, a, "sold", tienda), deB = await boletosCon(5, b, "sold", tienda), fuera = await boletosCon(3, b);
      const r = await carrera([
        proceso("ir_y_volver", b, deA, APAGADO, { otro: a }), proceso("ir_y_volver", a, deB, APAGADO, { otro: b }),
        proceso("fisico", a, await blancos(8), APAGADO, { tienda }), proceso("fisico", b, await blancos(8), APAGADO, { tienda }), proceso("digital", a, await ordenes(a, 4)), proceso("deshacer", b, fuera),
      ]);
      soloCupo(r); expect(await vendidos(a)).toBeLessThanOrEqual(12); expect(await vendidos(b)).toBeLessThanOrEqual(12); expect(await deTienda(tienda)).toBeLessThanOrEqual(20);
      expect(await deTienda(tienda)).toBe(10 + r[2].concat(r[3]).filter(x => x === "ok").length);
    }, 60_000);
    it("los candados se piden de menor a mayor, y el del boleto de último", async () => {
      const { corregirBoleto } = await T(), a = await tipoCon(5), b = await tipoCon(5), libre = async (q: any) => { try { await db.transaction((tx: any) => tx.execute(q)); return true; } catch { return false; } };
      for (const [de, hacia] of [[a, b], [b, a]]) {
        const tienda = await tiendaCon(5), id = await boleto(de, "sold", tienda), ticket = sql`SELECT id FROM eventTickets WHERE id = ${id} FOR UPDATE NOWAIT`, tipoB = sql`SELECT id FROM ticketTypes WHERE id = ${b} FOR UPDATE NOWAIT`, tiendaQ = sql`SELECT id FROM stores WHERE id = ${tienda} FOR UPDATE NOWAIT`; let espera!: Promise<any>;
        await mientras(sql`SELECT id FROM ticketTypes WHERE id = ${a} FOR UPDATE`, async () => { espera = corregirBoleto(id, { ticketTypeId: hacia }); await pausa(); expect([await libre(tiendaQ), await libre(tipoB), await libre(ticket)]).toEqual([false, true, true]); });
        await espera;
        expect((await una(sql`SELECT ticketTypeId AS t FROM eventTickets WHERE id = ${id}`)).t).toBe(hacia);
      }
    });
    it("si MySQL rompe un interbloqueo contra la corrección, se repite sola y cuenta una vez", async () => {
      const { corregirBoleto } = await T(), a = await tipoCon(5), b = await tipoCon(1), id = await boleto(a); let espera!: Promise<any>;
      // El otro pide los candados al revés, a propósito, y lleva más escrito: MySQL sacrifica la corrección
      await mientras(sql`UPDATE eventTickets SET buyerPhone = '1' WHERE id = ${id}`, async tx => {
        for (let i = 0; i < 5; i++) await tx.execute(sql`INSERT INTO eventTickets (eventId, token, code, status, createdAt) VALUES (${evento}, UUID(), ${`P${evento}-${++serie}`}, 'blank', NOW())`);
        espera = corregirBoleto(id, { ticketTypeId: b }).catch(e => e); await pausa();
        await tx.execute(sql`SELECT id FROM ticketTypes WHERE id = ${a} FOR UPDATE`);
      });
      expect(await espera).toEqual({ ok: true }); expect([await vendidos(a), await vendidos(b)]).toEqual([0, 1]);
    });
    it("si la base falla a mitad, el boleto queda como estaba y el lugar sigue libre; al repetirlo entra una vez", async () => {
      const { corregirBoleto } = await T(), a = await tipoCon(5), b = await tipoCon(1), id = await boleto(a), foto = () => una(sql`SELECT * FROM eventTickets WHERE id = ${id}`), antes = await foto();
      vi.spyOn(console, "error").mockImplementation(() => {});
      await db.execute(sql.raw("CREATE TRIGGER falla_cupo AFTER UPDATE ON eventTickets FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla de prueba'"));
      try { await expect(corregirBoleto(id, { ticketTypeId: b, buyerName: "Otro" })).rejects.toThrow("no quedó nada a medias"); }
      finally { await db.execute(sql.raw("DROP TRIGGER falla_cupo")); vi.restoreAllMocks(); }
      expect(await foto()).toEqual(antes); expect(await vendidos(b)).toBe(0);
      await Promise.all(Array.from({ length: 4 }, () => corregirBoleto(id, { ticketTypeId: b }))); expect([await vendidos(a), await vendidos(b)]).toEqual([0, 1]);
      expect(await foto()).toMatchObject({ priceUsd: "99.00", priceBs: "990.00", buyerName: "N" });
    });
    it("si el proceso muere con los candados puestos, MySQL los suelta y no queda nada escrito", async () => {
      const a = await tipoCon(null), b = await tipoCon(1), id = await boleto(a); let p!: ReturnType<typeof proceso>;
      await mientras(sql`SELECT id FROM eventTickets WHERE id = ${id} FOR UPDATE`, async () => { p = proceso("cambiar", b, [id]); p.fin.catch(() => {}); await p.listo; p.empezar(); await pausa(800); process.kill(p.pid!, "SIGKILL"); await pausa(); });
      await expect(p.fin).rejects.toThrow("se cerró"); expect([await vendidos(a), await vendidos(b)]).toEqual([1, 0]);
      const r = await carrera([proceso("fisico", b, await blancos(1))]); expect(r).toEqual([["ok"]]);
    }, 60_000);
    it("el boleto cambia mientras la corrección espera: vuelve a mirar y decide con lo nuevo", async () => {
      const { corregirBoleto } = await T(), a = await tipoCon(null), lleno = await tipoCon(1), id = await boleto(a, "void"); await boleto(lleno); let espera!: Promise<any>;
      await mientras(sql`UPDATE eventTickets SET ticketTypeId = ${lleno} WHERE id = ${id}`, async () => { espera = corregirBoleto(id, { status: "sold" }).catch(e => e); await pausa(); });
      expect((await espera).message).toContain("Ya no quedan"); expect(await vendidos(lleno)).toBe(1);
      const otro = await boleto(a, "void");
      await mientras(sql`UPDATE eventTickets SET status = 'blank', ticketTypeId = NULL, storeId = NULL, buyerName = NULL, soldAt = NULL WHERE id = ${otro}`, async () => { espera = corregirBoleto(otro, { status: "sold" }).catch(e => e); await pausa(); });
      expect((await espera).message).toContain("véndelo desde el portal");
    });
    it("lo que no ocupa un lugar se puede con el cupo lleno, y uno en blanco no se vende corrigiéndolo", async () => {
      const { corregirBoleto, boletoPorToken } = await T(), a = await tipoCon(1), b = await tipoCon(1), id = await boleto(a), nulo = await boleto(a, "void"); await boleto(b);
      await corregirBoleto(id, { buyerName: "Ana", ticketTypeId: a, status: "sold" }); expect(await vendidos(a)).toBe(1);
      await corregirBoleto(nulo, { ticketTypeId: b }); await expect(corregirBoleto(nulo, { status: "sold" })).rejects.toThrow("Ya no quedan");
      await corregirBoleto(id, { status: "void", ticketTypeId: b }); expect([await vendidos(a), await vendidos(b)]).toEqual([0, 1]);
      await expect(corregirBoleto(id, { status: "sold", ticketTypeId: a })).resolves.toEqual({ ok: true });
      const [t] = await blancos(1), papel = (await boletoPorToken(t))!.ticket.id;
      await corregirBoleto(papel, { buyerName: "Sin pagar", ticketTypeId: a }); await expect(corregirBoleto(papel, { status: "sold" })).rejects.toThrow("véndelo desde el portal");
      await corregirBoleto(papel, { status: "void" }); await expect(corregirBoleto(papel, { status: "sold" })).rejects.toThrow("véndelo desde el portal");
    });
    it("con el kit entregado o un bono usado no se devuelve su lugar: ni cambiando el tipo ni deshaciendo la venta", async () => {
      const { corregirBoleto, deshacerVenta } = await T(), caja = await tipoCon(1), otro = await tipoCon(null), id = await boleto(caja);
      await db.execute(sql`INSERT INTO ticketCanjes (ticketId, tipo) VALUES (${id}, 'kit')`);
      try {
        await expect(corregirBoleto(id, { ticketTypeId: otro })).rejects.toThrow("ya recibió su kit"); await expect(deshacerVenta(id)).rejects.toThrow("ya recibió su kit");
        await corregirBoleto(id, { buyerName: "Ana" }); expect(await vendidos(caja)).toBe(1);
      } finally { await db.execute(sql`DELETE FROM ticketCanjes WHERE ticketId = ${id}`); }
    });
    it("el cupo no baja de lo vendido, y un tipo o una tienda no se borran mientras alguien les vende", async () => {
      const { editarTipo, borrarTipo, borrarTienda, venderBoleto } = await T(), tipo = await tipoCon(3); await boletosCon(2, tipo);
      await expect(editarTipo(tipo, { cupo: 1 })).rejects.toThrow("Ya hay 2 boletos"); await editarTipo(tipo, { cupo: 2 });
      await expect(venderBoleto(venta((await blancos(1))[0], tipo))).rejects.toThrow("Ya no quedan");
      for (const que of ["tipo", "tienda"] as const) {
        const t = await tipoCon(null), tienda = await tiendaCon(null), [papel] = await blancos(1); let borrado!: Promise<any>;
        await mientras(que === "tipo" ? sql`SELECT id FROM ticketTypes WHERE id = ${t} FOR UPDATE` : sql`SELECT id FROM stores WHERE id = ${tienda} FOR UPDATE`, async tx => { borrado = que === "tipo" ? borrarTipo(t) : borrarTienda(tienda); await pausa(); await tx.execute(sql`UPDATE eventTickets SET status = 'sold', ticketTypeId = ${t}, storeId = ${tienda} WHERE token = ${papel}`); });
        await borrado; expect(Number((await una(sql`SELECT COUNT(*) AS n FROM ${sql.raw(que === "tipo" ? "ticketTypes" : "stores")} WHERE id = ${que === "tipo" ? t : tienda} AND archivado = 1`)).n)).toBe(1);
      }
    });
  });
});
