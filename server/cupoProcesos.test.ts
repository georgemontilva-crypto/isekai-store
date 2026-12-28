/**
 * El último boleto, disputado por procesos de verdad: varios venden en tienda y varios
 * aprueban compras de la web, cada uno con su memoria y sus conexiones. Lo único común
 * es MySQL.
 */
import { spawn } from "child_process";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("cupo entre procesos (base de datos)", () => {
  let db: any, evento = 0; const vivos = new Set<ReturnType<typeof spawn>>();
  const una = async (q: any) => ((await db.execute(q)) as any)[0][0];
  const vendidos = async (tipo: number) => Number((await una(sql`SELECT COUNT(*) AS n FROM eventTickets WHERE ticketTypeId = ${tipo} AND status = 'sold'`)).n);
  const insertado = async (q: any) => Number(((await db.execute(q)) as any)[0].insertId);

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS; db = await (await import("./db")).getDb();
    await (await import("./esquemaStands")).prepararEsquema();
    await (await import("./tickets")).tiendaEnLinea();
    evento = await insertado(sql`INSERT INTO events (name, startDate, endDate, location, active, createdAt) VALUES ('prueba-cupo', CURDATE(), CURDATE(), 'X', 1, NOW())`);
  });
  const limpiar = async () => { for (const t of ["eventTickets", "ticketTypes", "festBoletoOrdenes"]) await db.execute(sql`DELETE FROM ${sql.raw(t)} WHERE eventId = ${evento}`); await db.execute(sql`DELETE FROM pagosBinanceUsados WHERE transactionId LIKE 'CUPO%'`); };
  afterEach(async () => { for (const p of vivos) p.kill("SIGKILL"); vivos.clear(); await limpiar(); });
  afterAll(async () => { if (evento) await db.execute(sql`DELETE FROM events WHERE id = ${evento}`); });

  const tipoCon = (cupo: number | null) => insertado(sql`INSERT INTO ticketTypes (eventId, name, priceUsd, days, active, sortOrder, esVip, bonos, archivado, cupo) VALUES (${evento}, 'VIP', 99, 2, 1, 0, 1, 0, 0, ${cupo})`);
  let serie = 0;
  const blancos = async (n: number) => { const r: string[] = []; for (let i = 0; i < n; i++) { const t = `cupo${evento}x${++serie}`; await db.execute(sql`INSERT INTO eventTickets (eventId, token, code, status, createdAt) VALUES (${evento}, ${t}, ${`C${evento}-${serie}`}, 'blank', NOW())`); r.push(t); } return r; };
  const ordenes = async (tipo: number, n: number, metodo = "pago_movil", cantidad = 1) => { const r: number[] = []; for (let i = 0; i < n; i++) r.push(await insertado(sql`INSERT INTO festBoletoOrdenes (clave, eventId, ticketTypeId, tipoNombre, cantidad, monto, nombre, apellido, telefono, email, metodo, referencia) VALUES (LEFT(REPLACE(UUID(), '-', ''), 24), ${evento}, ${tipo}, 'VIP', ${cantidad}, 99, 'N', 'A', '0', 'n@a.test', ${metodo}, ${metodo === "crypto" ? `CUPO7150510${1000000 + ++serie}` : null})`)); return r; };

  const proceso = (modo: "fisico" | "digital", tipo: number, que: (string | number)[], env: Record<string, string>) => {
    const { RESEND_API_KEY: _r, VITEST: _v, ...limpio } = process.env;
    const p = spawn(process.execPath, ["--import", "tsx", "server/cupoVendedor.fixture.ts", JSON.stringify({ modo, tipo, que })], { env: { ...limpio, DATABASE_URL: URL_PRUEBAS!, NODE_ENV: "test", ...env } as any, stdio: ["pipe", "pipe", "pipe"] });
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
      for (const x of todas.filter(x => x !== "ok")) expect(x).toMatch(/Se agotaron|Ya no quedan/);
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
});
