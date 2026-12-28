/** El arranque: migrar, comprobar, cerrar lo que no esté listo, avisar y recuperarse */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("./_core/notification", async original => ({ ...(await original<object>()), sendEmail: vi.fn(async () => true) }));
const correo = vi.hoisted(() => ({ tipos: [] as string[], resultado: "enviada" as string }));
vi.mock("./alertaEsquema", async original => ({ ...(await original<object>()), alertarEsquema: vi.fn(async (t: string) => { correo.tipos.push(t); return correo.resultado; }) }));

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("esquema de los pagos de stands (base de datos)", () => {
  type E = typeof import("./esquemaStands");
  let db: any, registro: string[] = [];
  const TABLAS_NUEVAS = ["festAvisosTelegram", "festAvisosTurno", "festAvisosEnlaces", "festBinanceConciliaciones"];
  const todas = async (q: any) => ((await db.execute(q)) as any)[0] as any[];
  const existe = async (tabla: string, columna?: string) => (await todas(sql`SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${tabla} AND (${columna ?? null} IS NULL OR COLUMN_NAME = ${columna ?? null}) LIMIT 1`)).length > 0;
  const servidor = async () => { vi.resetModules(); const e: E = await import("./esquemaStands"); return { e, estado: await import("./esquemaEstado"), trpc: (await import("./routers")).appRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as any) }; };
  /** Las tablas como están hoy en producción, antes de este cambio */
  const comoEnMain = async () => {
    for (const t of TABLAS_NUEVAS) await db.execute(sql.raw(`DROP TABLE IF EXISTS ${t}`));
    for (const [t, c] of [["festStandPagos", "clave"], ["festStandPagos", "referenciaRevisada"], ["festStandCashea", "pagoId"]]) if (await existe(t, c)) await db.execute(sql.raw(`ALTER TABLE ${t} DROP COLUMN ${c}`));
    if (await existe("ticketCanjes", "kitDe")) await db.execute(sql`ALTER TABLE ticketCanjes DROP INDEX uniq_canje_kit, DROP COLUMN kitDe`);
    if (await existe("ticketCanjes", "repetidoDe")) await db.execute(sql`ALTER TABLE ticketCanjes DROP COLUMN repetidoDe`);
    await db.execute(sql`DELETE FROM festStandsMeta WHERE clave IN ('esquema', 'binance')`);
  };
  const foto = async () => JSON.stringify([await todas(sql`SELECT id, reservaId, monto, metodo, referencia, comprobanteUrl, estado, creadoEn, revisadoEn FROM festStandPagos ORDER BY id`), await todas(sql`SELECT * FROM festStandReservas ORDER BY id`), await todas(sql`SELECT id, reservaId, cedula, total, inicial, orderId, estado, detalle, creadoEn, actualizadoEn FROM festStandCashea ORDER BY id`), await todas(sql`SELECT * FROM festStands ORDER BY id`), await todas(sql`SELECT * FROM pagosBinanceUsados ORDER BY 1`), await todas(sql`SELECT * FROM eventTickets ORDER BY id`), await todas(sql`SELECT * FROM ticketTypes ORDER BY id`), await todas(sql`SELECT * FROM festBoletoOrdenes ORDER BY id`), await todas(sql`SELECT id, ticketId, tipo, storeId, userId, creadoEn FROM ticketCanjes ORDER BY id`)]);
  /** Deja una lectura abierta sobre una tabla: MySQL no permite cambiarla mientras tanto */
  const ocupando = async <T,>(tabla: string, fn: () => Promise<T>) => db.transaction(async (tx: any) => { await tx.execute(sql.raw(`SELECT COUNT(*) FROM ${tabla}`)); return fn(); }) as Promise<T>;

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb();
    await (await import("./esquemaStands")).prepararEsquema(); await (await import("./indices")).asegurarIndices();
    const m = (await todas(sql`SELECT id FROM festStands WHERE numero = 'M-01'`))[0].id;
    for (const t of ["festStandPagos", "festStandReservas", "festStandCashea", "pagosBinanceUsados"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
    const r: any = await db.execute(sql`INSERT INTO festStandReservas (standId, tipo, precio, negocio, contacto, email, whatsapp, modalidad, estado, pagado) VALUES (${m}, 'mercader', 299, 'Tienda Secreta', 'Ana', 'ana@privado.test', '0414', 'abono', 'apartado', 149.5)`);
    await db.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia, estado) VALUES (${r[0].insertId}, 149.5, 'pago_movil', '1', 'aprobado'), (${r[0].insertId}, 50, 'crypto', 'PRUEBA0001', 'pendiente')`);
    await db.execute(sql`INSERT INTO festStandCashea (reservaId, cedula, total, inicial, orderId, estado) VALUES (${r[0].insertId}, 'V1', 322.92, 149.5, 'VIEJA', 'por_confirmar')`);
  });
  beforeEach(() => {
    correo.tipos.length = 0; correo.resultado = "enviada"; registro = [];
    for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a) => { registro.push(a.map(String).join(" ")); });
  });
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => { await (await import("./esquemaStands")).prepararEsquema(); for (const t of ["festStandPagos", "festStandReservas", "festStandCashea"]) await db.execute(sql.raw(`DELETE FROM ${t}`)); });

  it("desde las tablas de hoy: agrega lo nuevo, no cambia ni una fila, y repetirlo no hace nada", async () => {
    await comoEnMain(); const antes = await foto();
    for (let i = 0; i < 3; i++) { const { e } = await servidor(); await e.prepararEsquema(); expect(await foto()).toBe(antes); }
    for (const t of TABLAS_NUEVAS) expect(await existe(t)).toBe(true);
    expect((await todas(sql`SELECT valor FROM festStandsMeta WHERE clave = 'esquema'`))[0].valor).toBe("1");
  });

  it("cinco servidores arrancan a la vez sobre las tablas de hoy: todos terminan listos", async () => {
    await comoEnMain(); const antes = await foto();
    const s = []; for (let i = 0; i < 5; i++) s.push(await servidor());
    await Promise.all(s.map(x => x.e.prepararEsquema()));
    expect(s.map(x => x.estado.esquemaListo())).toEqual([true, true, true, true, true]);
    expect(await foto()).toBe(antes);
    expect((await todas(sql`SELECT COUNT(DISTINCT INDEX_NAME) AS n FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'festStandPagos' AND COLUMN_NAME = 'clave'`))[0].n).toBe(1);
  });

  it("completa lo que otro servidor dejó a medias", async () => {
    await comoEnMain();
    await db.execute(sql`ALTER TABLE festStandPagos ADD COLUMN clave varchar(64) NULL`);   // se cayó antes de la clave única
    const { e } = await servidor(); await e.prepararEsquema();
    await db.execute(sql`UPDATE festStandPagos SET clave = 'x' ORDER BY id LIMIT 1`);
    await expect(db.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, clave) VALUES (0, 1, 'x', 'x')`)).rejects.toThrow();
    await db.execute(sql`UPDATE festStandPagos SET clave = NULL`);
  });

  it("no da por buena una tabla sin transacciones ni una sin su clave única", async () => {
    const { e, estado } = await servidor();
    await db.execute(sql`ALTER TABLE festAvisosTurno ENGINE = MyISAM`);
    await expect(e.prepararEsquema()).rejects.toThrow("festAvisosTurno"); expect(estado.esquemaListo()).toBe(false);
    await db.execute(sql`ALTER TABLE festAvisosTurno ENGINE = InnoDB`);
    await db.execute(sql`ALTER TABLE festAvisosTelegram DROP INDEX uniq_aviso_evento`);
    await expect(e.prepararEsquema()).rejects.toThrow("festAvisosTelegram.evento (clave única)");
    await db.execute(sql`ALTER TABLE festAvisosTelegram ADD UNIQUE KEY uniq_aviso_evento (evento)`);
    await e.prepararEsquema(); expect(estado.esquemaListo()).toBe(true);
  });

  it("tampoco si los boletos no pueden ir en la misma transacción que su compra", async () => {
    const { e, estado } = await servidor();
    for (const [romper, arreglar, falta] of [
      ["ALTER TABLE eventTickets DROP INDEX idx_boletos_correo, ENGINE = MyISAM", "ALTER TABLE eventTickets ADD INDEX idx_boletos_correo (buyerEmail), ENGINE = InnoDB", "eventTickets"],
      ["ALTER TABLE ticketTypes ENGINE = MyISAM", "ALTER TABLE ticketTypes ENGINE = InnoDB", "ticketTypes"],
      ["ALTER TABLE eventTickets DROP INDEX eventTickets_token_unique", "ALTER TABLE eventTickets ADD UNIQUE KEY eventTickets_token_unique (token)", "eventTickets.token (clave única)"],
      ["ALTER TABLE eventTickets DROP INDEX eventTickets_code_unique", "ALTER TABLE eventTickets ADD UNIQUE KEY eventTickets_code_unique (code)", "eventTickets.code (clave única)"],
      ["ALTER TABLE ticketTypes MODIFY id int NOT NULL, DROP PRIMARY KEY", "ALTER TABLE ticketTypes ADD PRIMARY KEY (id), MODIFY id int NOT NULL AUTO_INCREMENT", "ticketTypes.id (clave única)"],
      ["ALTER TABLE ticketCanjes RENAME COLUMN storeId TO storeX", "ALTER TABLE ticketCanjes RENAME COLUMN storeX TO storeId", "ticketCanjes.storeId"],
      ["ALTER TABLE ticketCanjes DROP INDEX uniq_canje_kit, ADD INDEX uniq_canje_kit (kitDe)", "ALTER TABLE ticketCanjes DROP INDEX uniq_canje_kit, ADD UNIQUE KEY uniq_canje_kit (kitDe)", "ticketCanjes.kitDe (clave única)"],
      ["ALTER TABLE stores ENGINE = MyISAM", "ALTER TABLE stores ENGINE = InnoDB", "stores"],
      ["ALTER TABLE stores RENAME COLUMN cupoBoletos TO cupoX", "ALTER TABLE stores RENAME COLUMN cupoX TO cupoBoletos", "stores.cupoBoletos"],
      ["ALTER TABLE ticketTypes RENAME COLUMN cupo TO cupoX", "ALTER TABLE ticketTypes RENAME COLUMN cupoX TO cupo", "ticketTypes.cupo"],
    ]) {
      await db.execute(sql.raw(romper));
      try { await expect(e.prepararEsquema(), falta).rejects.toThrow(`Falta ${falta}`); expect(estado.esquemaListo()).toBe(false); } finally { await db.execute(sql.raw(arreglar)); }
    }
    await e.prepararEsquema(); expect(estado.esquemaListo()).toBe(true);
  });

  it("kits repetidos de antes: no se borra ninguno, vale el primero, los demás quedan marcados, y desde ahí la base no acepta otro", async () => {
    await comoEnMain(); const T = 900_001, meter = (t: number, tipo: string) => db.execute(sql`INSERT INTO ticketCanjes (ticketId, tipo, userId) VALUES (${t}, ${tipo}, 1)`);
    try {
      for (const [t, tipo] of [[T, "kit"], [T, "bono"], [T, "bono"], [T, "kit"], [T, "kit"], [T + 1, "kit"], [T + 2, "bono"]] as const) await meter(t, tipo);
      const antes = await foto(), { e, estado } = await servidor();
      // Cortada a medias: con las columnas puestas y sin la clave, también termina
      await db.execute(sql`ALTER TABLE ticketCanjes ADD COLUMN repetidoDe int NULL`);
      await e.prepararEsquema(); await e.prepararEsquema(); expect(estado.esquemaListo()).toBe(true); expect(await foto()).toBe(antes);
      const kits = await todas(sql`SELECT id, repetidoDe, kitDe FROM ticketCanjes WHERE ticketId = ${T} AND tipo = 'kit' ORDER BY id`);
      expect(kits.map(k => [k.repetidoDe, k.kitDe])).toEqual([[null, T], [kits[0].id, null], [kits[0].id, null]]);
      expect(registro.join("\n")).toContain("2 entregas de kit estaban repetidas");
      await expect(meter(T, "kit")).rejects.toMatchObject({ cause: { errno: 1062 } }); await expect(meter(T + 1, "kit")).rejects.toMatchObject({ cause: { errno: 1062 } }); await meter(T + 2, "kit"); await meter(T, "bono");
    } finally { await db.execute(sql`DELETE FROM ticketCanjes WHERE ticketId >= ${T}`); }
  });

  it("con una tabla de boletos sin transacciones, por HTTP: los cambios responden 503 y no escriben nada, ver sigue abierto, y al repararla se abre", async () => {
    const { default: express } = await import("express"), { createExpressMiddleware } = await import("@trpc/server/adapters/express"), { e } = await servidor(), { appRouter } = await import("./routers"); e.ritmoEsquema.baseS = 0.2;
    const app = express(); app.use(express.json()); app.use("/t", createExpressMiddleware({ router: appRouter, createContext: ({ req, res }: any) => ({ req, res, user: { id: 1, role: "admin", email: "a@a.test" } }) as any }));
    const s = app.listen(0); await new Promise(r => s.on("listening", r));
    const ir = async (ruta: string, entrada: object, ver = false) => { const x = encodeURIComponent(JSON.stringify({ json: entrada })); return (await fetch(`http://127.0.0.1:${(s.address() as any).port}/t/${ruta}${ver ? `?input=${x}` : ""}`, ver ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: entrada }) })).status; };
    const nuevo = async (q: any) => Number(((await db.execute(q)) as any)[0].insertId);
    const ev = await nuevo(sql`INSERT INTO events (name, startDate, endDate, location, active, createdAt) VALUES ('prueba-503', CURDATE(), CURDATE(), 'X', 1, NOW())`), tipo = await nuevo(sql`INSERT INTO ticketTypes (eventId, name, priceUsd, days, active, entregaKit, bonos) VALUES (${ev}, 'Caja', 79, 2, 1, 'Caja', 2)`), tienda = await nuevo(sql`INSERT INTO stores (name, active) VALUES ('prueba-503', 1)`);
    const id = await nuevo(sql`INSERT INTO eventTickets (eventId, token, code, status, ticketTypeId, storeId, buyerName, soldAt) VALUES (${ev}, 'prueba503', 'IW-P503', 'sold', ${tipo}, ${tienda}, 'N', NOW())`), nulo = await nuevo(sql`INSERT INTO eventTickets (eventId, token, code, status, ticketTypeId, storeId, buyerName, soldAt) VALUES (${ev}, 'prueba503n', 'IW-N503', 'void', ${tipo}, ${tienda}, 'N', NOW())`);
    const cambios: [string, object][] = [["corregir", { id, buyerName: "Otro" }], ["corregir", { id, status: "void" }], ["corregir", { id: nulo, status: "sold" }], ["deshacerVenta", { id }], ["entregarKit", { token: "prueba503" }], ["canjearBono", { token: "prueba503" }], ["editarTipo", { id: tipo, cupo: 5 }], ["borrarTipo", { id: tipo }], ["borrarTienda", { id: tienda }], ["generar", { eventId: ev, cantidad: 1 }], ["vender", { token: "prueba503", ticketTypeId: tipo, buyerName: "N", buyerLastName: "A", buyerPhone: "0000" }]];
    try {
      await db.execute(sql`ALTER TABLE ticketTypes ENGINE = MyISAM`); await e.arrancarEsquema([]); const antes = await foto();
      for (const [r, x] of cambios) expect([r, await ir(`tickets.${r}`, x)]).toEqual([r, 503]);
      for (const [r, x] of [["listar", { eventId: ev }], ["escanear", { token: "prueba503" }], ["beneficios", { token: "prueba503" }], ["resumen", { eventId: ev }], ["detalle", { id }]] as const) expect([r, await ir(`tickets.${r}`, x, true)]).toEqual([r, 200]);
      expect(await ir("tickets.editarEvento", { id: ev, active: false })).toBe(200);   // cerrar una venta se puede siempre
      expect(await foto()).toBe(antes);
      await db.execute(sql`ALTER TABLE ticketTypes ENGINE = InnoDB`); await vi.waitFor(async () => expect(await ir("tickets.corregir", { id, buyerName: "Otro" })).toBe(200), 8000);
      expect([await ir("tickets.entregarKit", { token: "prueba503" }), await ir("tickets.corregir", { id, status: "void" })]).toEqual([200, 400]);
    } finally { e.detenerEsquema(); s.close(); await db.execute(sql`ALTER TABLE ticketTypes ENGINE = InnoDB`); await db.execute(sql`DELETE FROM ticketCanjes WHERE ticketId = ${id}`); for (const [t, c, v] of [["eventTickets", "eventId", ev], ["ticketTypes", "eventId", ev], ["events", "id", ev], ["stores", "id", tienda]] as const) await db.execute(sql`DELETE FROM ${sql.raw(t)} WHERE ${sql.raw(c)} = ${v}`); }
  }, 30_000);

  it("con la tabla ocupada se rinde pronto en vez de dejar la web esperando, y luego lo logra", async () => {
    await comoEnMain(); const antes = await foto(), { e, estado } = await servidor();
    const t0 = Date.now();
    await ocupando("festStandPagos", async () => { await expect(e.prepararEsquema(1)).rejects.toThrow(); });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(estado.esquemaListo()).toBe(false);
    expect(await existe("festStandPagos", "clave")).toBe(false); expect(await foto()).toBe(antes);
    await e.prepararEsquema(); expect(estado.esquemaListo()).toBe(true);
  });

  it("al arrancar con la base mala: rutas en 503, avisos sin arrancar, alerta sin datos, y se abre sola al repararse", async () => {
    await comoEnMain(); await db.execute(sql`ALTER TABLE festStandCashea ENGINE = MyISAM`);
    const { e, estado, trpc } = await servidor(); e.ritmoEsquema.baseS = 0.2; let arrancaron = 0;
    try {
      expect(await e.arrancarEsquema([() => { arrancaron++; }])).toBe(false);
      for (const f of [() => trpc.stands.saldo({ clave: "x" }), () => trpc.stands.mios(), () => trpc.boletosOnline.verificar({ clave: "a".repeat(20), transactionId: "12345678" })]) await expect(f()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      await expect(trpc.stands.saldo({ clave: "x" })).rejects.toThrow("No repitas tu pago");
      expect((await trpc.stands.publico()).stands.length).toBeGreaterThan(0);              // la lista de mesas sigue abierta
      await vi.waitFor(() => expect(correo.tipos).toEqual(["cerrado"]), 5000);
      expect(arrancaron).toBe(0);
      await db.execute(sql`ALTER TABLE festStandCashea ENGINE = InnoDB`);
      await vi.waitFor(() => expect(estado.esquemaListo()).toBe(true), 8000);
      await vi.waitFor(() => expect(correo.tipos).toEqual(["cerrado", "abierto"]), 2000);               // una de cierre y una de vuelta, aunque fallara más veces
      expect(arrancaron).toBe(1);
      await expect(trpc.stands.saldo({ clave: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      const dicho = registro.join("\\n");
      expect(dicho).toContain("festStandCashea"); expect(dicho).toContain("ALERTA");
      const u = new URL(URL_PRUEBAS!);
      for (const x of ["Tienda Secreta", "ana@privado.test", u.password, u.host, "SELECT ", "ALTER TABLE", "Failed query"]) expect(dicho).not.toContain(x);
    } finally { e.detenerEsquema(); await db.execute(sql`ALTER TABLE festStandCashea ENGINE = InnoDB`); }
  }, 20_000);

  it("si el correo falla se reintenta un número limitado de veces, y no se manda el de vuelta si nunca salió el de cierre", async () => {
    correo.resultado = "fallo"; await db.execute(sql`ALTER TABLE festStandCashea ENGINE = MyISAM`);
    const { e, estado } = await servidor(); e.ritmoEsquema.baseS = 0.01;
    try {
      await e.arrancarEsquema([]);
      await vi.waitFor(() => expect(correo.tipos).toHaveLength(5), 8000);
      await new Promise(r => setTimeout(r, 400)); expect(correo.tipos).toHaveLength(5);
      await db.execute(sql`ALTER TABLE festStandCashea ENGINE = InnoDB`);
      await vi.waitFor(() => expect(estado.esquemaListo()).toBe(true), 15_000);
      expect(correo.tipos.every(t => t === "cerrado")).toBe(true);
    } finally { e.detenerEsquema(); await db.execute(sql`ALTER TABLE festStandCashea ENGINE = InnoDB`); }
  }, 30_000);

  it("si la base no responde al arrancar, no espera para siempre", async () => {
    const { e } = await servidor(); const t0 = Date.now();
    await e.prepararEsquema(); e.ritmoEsquema.baseS = 60;
    const { conCandadoDb } = await import("./conexion"); let soltar!: () => void;
    const otro = conCandadoDb("esquema-stands", 1, () => new Promise<void>(r => { soltar = r; })); await new Promise(r => setTimeout(r, 200));
    const lento = await servidor();
    expect(await lento.e.arrancarEsquema([], 500)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(10_000);
    soltar(); await otro; await vi.waitFor(() => expect(lento.estado.esquemaListo()).toBe(true), 5000);
    lento.e.detenerEsquema(); e.detenerEsquema();
  }, 20_000);
});
