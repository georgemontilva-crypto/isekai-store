import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { PANEL_STANDS, configAvisos, llamarTelegram, segundosDeEspera, textoAviso, type AvisoGuardado } from "./avisosTelegram";
import { comprobarEnlace, iniciarEnlace } from "./telegramEnlace";

vi.mock("./_core/notification", async original => ({ ...(await original<object>()), sendEmail: vi.fn(async () => true) }));
const binance = vi.hoisted(() => ({ ok: false }));
vi.mock("./binancePay", () => ({ MENSAJE_BINANCE: {}, verificarPagoBinance: vi.fn(async () => (binance.ok ? { ok: true } : { ok: false, motivo: "no_encontrado" })) }));

// Valores inventados: ningún mensaje sale de aquí, Telegram está simulado
const TOKEN = "123456789:PRUEBA_inventada_abcdefghijklmnopqrs", CHAT = "700000001";
type Llamada = { url: string; metodo: string; cuerpo: any };
const llamadas: Llamada[] = [];
let responder: (l: Llamada) => { status: number; json: any } | Error;
const bien = (result: unknown = { message_id: 1 }) => ({ status: 200, json: { ok: true, result } });
const mal = (status: number, extra: object = {}) => ({ status, json: { ok: false, error_code: status, description: "detalle de Telegram", ...extra } });
const enviados = () => llamadas.filter(l => l.metodo === "sendMessage");

const antes = { ...process.env };
const encender = () => { process.env.PAYMENTS_ALERTS_ENABLED = "true"; process.env.TELEGRAM_BOT_TOKEN = TOKEN; process.env.TELEGRAM_ADMIN_CHAT_ID = CHAT; };
let registro: string[] = [];

beforeEach(() => {
  llamadas.length = 0; registro = []; responder = () => bien(); binance.ok = false;
  encender();
  vi.stubGlobal("fetch", vi.fn(async (url: any, init: any) => {
    if (!String(url).startsWith("https://api.telegram.org/")) throw new Error("salida no permitida en las pruebas");
    const l = { url: String(url), metodo: String(url).split("/").pop()!, cuerpo: JSON.parse(init.body) };
    llamadas.push(l);
    const r = responder(l);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json), { status: r.status });
  }));
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a) => { registro.push(a.map(x => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === "string" ? x : JSON.stringify(x))).join(" ")); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
afterAll(() => { process.env = antes; });

describe("configuración", () => {
  const env = (x: object) => configAvisos({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_ADMIN_CHAT_ID: CHAT, PAYMENTS_ALERTS_ENABLED: "true", ...x } as any);
  it("está apagado por defecto y solo «true» lo enciende", () => {
    expect(configAvisos({} as any)).toEqual({ encendido: false, token: null, chat: null, operativo: false });
    for (const v of [undefined, "", "false", "0", "1", "si", "TRUE"]) expect(env({ PAYMENTS_ALERTS_ENABLED: v }).operativo).toBe(false);
    expect(env({}).operativo).toBe(true);
  });
  it("no acepta grupos, canales, varios destinos ni valores mal escritos", () => {
    for (const v of ["-1001234567890", "@canal", "700000001,700000002", "", "0"]) expect(env({ TELEGRAM_ADMIN_CHAT_ID: v }).operativo).toBe(false);
    for (const v of ["", "hola", "123:corto"]) expect(env({ TELEGRAM_BOT_TOKEN: v }).operativo).toBe(false);
  });
});

describe("mensaje", () => {
  const a: AvisoGuardado = { id: 7, tipo: "reportado", stand: "M-01", monto: 149.5, saldo: 1299, moneda: "USD", conComprobante: true, ocurrioEn: new Date("2026-12-28T03:05:00Z") };
  it("un reporte nunca dice que el pago se recibió o se confirmó", () => {
    const t = textoAviso(a);
    expect(t).toContain("Comprobante por validar");
    expect(t).toContain("149,50 USD"); expect(t).toContain("1.299,00 USD");
    expect(t).toContain("27/12/2026"); expect(t).toContain("23:05");
    expect(t).toContain(PANEL_STANDS);
    expect(t).not.toMatch(/recibid|pago confirmado|✅/i);
    expect(textoAviso({ ...a, conComprobante: false })).toContain("sin comprobante");
  });
  it("distingue abono, liquidación y rechazo", () => {
    expect(textoAviso({ ...a, tipo: "abono" })).toMatch(/Abono validado[\s\S]*Saldo restante: 1\.299,00 USD/);
    expect(textoAviso({ ...a, tipo: "liquidado", saldo: 0 })).toMatch(/Stand liquidado[\s\S]*0,00 USD[\s\S]*pagado por completo/);
    expect(textoAviso({ ...a, tipo: "rechazado" })).toContain("Pago rechazado");
  });
});

describe("llamadas a Telegram", () => {
  it("un fallo se resume en un código, sin token ni dirección", async () => {
    responder = l => new Error(`fetch failed ${l.url}`);
    expect(await llamarTelegram(TOKEN, "sendMessage", {})).toEqual({ ok: false, codigo: "sin_conexion" });
    responder = () => mal(500);
    expect(await llamarTelegram(TOKEN, "sendMessage", {})).toEqual({ ok: false, codigo: "http_500" });
  });
  it("la espera crece, tiene tope y respeta la que pide Telegram", () => {
    const e = (n: number, r = {}) => segundosDeEspera(n, { codigo: "http_500", ...r }, 0.5);
    expect([1, 2, 3, 20].map(n => e(n))).toEqual([30, 60, 120, 3600]);
    expect(e(1, { codigo: "http_429", esperar: 77 })).toBe(77);
    expect(e(1, { codigo: "http_401" })).toBe(900);
  });
});

describe("emparejar el chat", () => {
  const yo = { id: 1, is_bot: true, username: "Isekaiworldfestbot" };
  let cola: any[] = [];
  const mensaje = (text: string, x: any = {}) => ({ update_id: cola.length + 1, message: { text, chat: { id: 700000001, type: "private" }, from: { id: 700000001, is_bot: false, first_name: "George" }, ...x } });
  beforeEach(() => { cola = []; responder = l => (l.metodo === "getMe" ? bien(yo) : bien(cola.filter(u => u.update_id >= (l.cuerpo.offset ?? 0)))); });
  const codigoDe = (e: { enlace: string }) => new URL(e.enlace).searchParams.get("start")!;

  it("el primero que escribe no queda enlazado, ni con /start ni con otro código", async () => {
    await iniciarEnlace(1);
    cola.push(mensaje("/start"), mensaje("hola"), mensaje(`/start ${"x".repeat(32)}`));
    expect(await comprobarEnlace(1)).toEqual({ encontrado: false });
    expect(enviados()).toHaveLength(0);          // a los desconocidos no se les contesta
  });
  it("con el código correcto muestra el chat una sola vez, y no cambia el destino", async () => {
    process.env.TELEGRAM_ADMIN_CHAT_ID = "";
    const c = codigoDe(await iniciarEnlace(1));
    expect(c).toHaveLength(32);
    cola.push(mensaje("/start intruso", { chat: { id: 666666, type: "private" }, from: { id: 666666 } }), mensaje(`/start ${c}`));
    expect(await comprobarEnlace(1)).toEqual({ encontrado: true, chatId: CHAT, nombre: "George", yaConfigurado: false });
    expect(configAvisos().chat).toBeNull();
    await expect(comprobarEnlace(1)).rejects.toThrow("enlace nuevo");
  });
  it("no vale en un grupo, para otro administrador, vencido ni si se pidió otro después", async () => {
    let c = codigoDe(await iniciarEnlace(1));
    cola.push(mensaje(`/start ${c}`, { chat: { id: -100123456, type: "group" } }));
    expect(await comprobarEnlace(1)).toEqual({ encontrado: false });
    await expect(comprobarEnlace(2)).rejects.toThrow("enlace nuevo");
    await iniciarEnlace(1);
    cola.push(mensaje(`/start ${c}`));
    expect(await comprobarEnlace(1)).toEqual({ encontrado: false });
    await iniciarEnlace(1, Date.now() - 11 * 60_000);
    await expect(comprobarEnlace(1)).rejects.toThrow("venció");
  });
  it("rechaza el token de otro bot, y los errores no llevan el token", async () => {
    responder = () => bien({ ...yo, username: "otrobot" });
    await expect(iniciarEnlace(1)).rejects.toThrow("es de otro bot");
    responder = () => mal(401);
    const e = await iniciarEnlace(1).catch(x => x);
    expect(e.message).toContain("no reconoce el token"); expect(e.message).not.toContain(TOKEN);
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("avisos de pagos (base de datos)", () => {
  let stands: typeof import("./stands"), saldo: typeof import("./standSaldo"), av: typeof import("./avisosTelegram"), tr: typeof import("./transaccion"), db: any;
  let mesa = 0, otra = 0;
  const todas = async (q: any) => ((await db.execute(q)) as any)[0] as any[];
  const una = async (q: any) => (await todas(q))[0];
  const avisos = () => todas(sql`SELECT * FROM festAvisosTelegram ORDER BY id`);
  const PII = { negocio: "Tienda Secreta", contacto: "Ana Reservada", email: "ana@privado.test", whatsapp: "04141234567", rif: "V-12345678" };
  const REF = "REF998877", COMP = "https://archivos.test/comprobante-privado.jpg";
  const solicitar = (standId = mesa, x: object = {}) => stands.crearSolicitud({ standId, ...PII, modalidad: "abono", metodo: "pago_movil", referencia: REF, comprobanteUrl: COMP, ...x } as any);
  const pagoDe = async (id: number) => Number((await una(sql`SELECT id FROM festStandPagos WHERE reservaId = ${id} ORDER BY id DESC LIMIT 1`)).id);
  const quieto = async () => { for (let i = 0; i < 5; i++) { await new Promise(r => setTimeout(r, 10)); await av.despacharAvisos(0); } };
  const yaMismo = () => db.execute(sql`UPDATE festAvisosTelegram SET proximoEn = NOW() - INTERVAL 1 SECOND WHERE estado = 'pendiente'`);

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb();
    [stands, saldo, av, tr] = await Promise.all([import("./stands"), import("./standSaldo"), import("./avisosTelegram"), import("./transaccion")]);
    await stands.asegurarTablasStands();
    await (await import("./facturaStand")).asegurarColumnasFactura();
    await av.asegurarTablaAvisos();
  });
  beforeEach(async () => {
    await quieto();
    for (const t of ["festAvisosTelegram", "festStandPagos", "festStandReservas"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
    await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
    mesa = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-01'`)).id);
    otra = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-02'`)).id);
    llamadas.length = 0; registro = [];
  });

  it("reporte, abono y liquidación avisan cada uno con lo que quedó guardado", async () => {
    const s = await solicitar(); await quieto();
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0].cuerpo.text).toMatch(/Comprobante por validar\nStand: M-01\nMonto reportado: 149,50 USD\nSaldo actual, sin contar este reporte: 299,00 USD/);
    await stands.aprobarPago(await pagoDe(s.reservaId)); await quieto();
    expect(enviados()[1].cuerpo.text).toMatch(/Abono validado\nStand: M-01\nMonto validado: 149,50 USD\nSaldo restante: 149,50 USD/);
    await saldo.reportarPagoSaldo(saldo.claveDeReserva(s.reservaId), { monto: 149.5, metodo: "pago_movil", referencia: REF });
    await quieto();
    expect(enviados()[2].cuerpo.text).toContain("sin comprobante, por validar");
    await stands.aprobarPago(await pagoDe(s.reservaId)); await quieto();
    expect(enviados()[3].cuerpo.text).toMatch(/Stand liquidado[\s\S]*Saldo restante: 0,00 USD/);
    expect(enviados()).toHaveLength(4);
    expect((await avisos()).map(a => [a.tipo, a.estado])).toEqual([["reportado", "enviado"], ["abono", "enviado"], ["reportado", "enviado"], ["liquidado", "enviado"]]);
  });

  it("si el administrador corrige el monto, el aviso lleva el validado", async () => {
    const s = await solicitar(); await stands.aprobarPago(await pagoDe(s.reservaId), 100); await quieto();
    expect(enviados().at(-1)!.cuerpo.text).toMatch(/Monto validado: 100,00 USD\nSaldo restante: 199,00 USD/);
  });

  it("un pago que registra el administrador avisa validado, nunca «por validar»", async () => {
    await stands.ventaDirecta({ standId: mesa, negocio: "X", contacto: "Y", monto: 299, metodo: "efectivo" }); await quieto();
    expect((await avisos()).map(a => a.tipo)).toEqual(["liquidado"]);
  });

  it("rechazar un pago y anular una reserva avisan una vez cada pago", async () => {
    const a = await solicitar(), b = await solicitar(otra); await quieto(); llamadas.length = 0;
    const p = await pagoDe(a.reservaId);
    await stands.rechazarPago(p); await stands.rechazarPago(p);
    await stands.anularReserva(b.reservaId); await stands.anularReserva(b.reservaId); await quieto();
    expect(enviados().map(l => /❌ Pago rechazado\nStand: (M-0\d)/.exec(l.cuerpo.text)?.[1])).toEqual(["M-01", "M-02"]);
  });

  it("aprobar dos veces a la vez cobra y avisa una sola vez", async () => {
    const s = await solicitar(), p = await pagoDe(s.reservaId);
    const r = await Promise.all([stands.aprobarPago(p), stands.aprobarPago(p), stands.aprobarPago(p)]); await quieto();
    expect(r.filter((x: any) => x.yaEstaba)).toHaveLength(2);
    expect(Number((await una(sql`SELECT pagado FROM festStandReservas WHERE id = ${s.reservaId}`)).pagado)).toBe(149.5);
    expect((await avisos()).filter(a => a.tipo === "abono")).toHaveLength(1);
    expect(enviados().filter(l => l.cuerpo.text.includes("Abono validado"))).toHaveLength(1);
  });

  it("anotar otra vez el mismo suceso no crea otro aviso", async () => {
    const s = await solicitar(), p = await pagoDe(s.reservaId);
    for (let i = 0; i < 3; i++) await tr.enTransaccion(tx => av.anotarAviso(tx, "reportado", p));
    expect(await avisos()).toHaveLength(1);
  });

  it("si la transacción se deshace, no queda ni el pago ni el aviso", async () => {
    await quieto();
    await expect(tr.enTransaccion(async tx => {
      const r: any = await tx.execute(sql`INSERT INTO festStandReservas (standId, tipo, precio, negocio, contacto, email, whatsapp, modalidad) VALUES (${mesa}, 'mercader', 299, 'X', 'Y', '', '', 'abono')`);
      const p: any = await tx.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia) VALUES (${r[0].insertId}, 10, 'efectivo', '')`);
      await av.anotarAviso(tx, "reportado", p[0].insertId);
      expect(Number(((await tx.execute(sql`SELECT COUNT(*) AS n FROM festAvisosTelegram`)) as any)[0][0].n)).toBe(1);
      throw new Error("falla a la mitad");
    })).rejects.toThrow("falla a la mitad");
    await quieto();
    expect(await avisos()).toHaveLength(0);
    expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStandPagos`)).n)).toBe(0);
    expect(enviados()).toHaveLength(0);
  });

  it("si la mesa ya es de otra tienda, la aprobación se deshace y no avisa", async () => {
    const a = await solicitar(), b = await solicitar(); await stands.aprobarPago(await pagoDe(a.reservaId)); await quieto(); llamadas.length = 0;
    await expect(stands.aprobarPago(await pagoDe(b.reservaId))).rejects.toThrow("ya es de");
    await quieto();
    expect(enviados()).toHaveLength(0);
    expect((await una(sql`SELECT estado FROM festStandPagos WHERE reservaId = ${b.reservaId}`)).estado).toBe("pendiente");
  });

  it("si la base falla a mitad de una aprobación, la mesa sigue libre, el pago por revisar y no avisa", async () => {
    const s = await solicitar(); await quieto(); llamadas.length = 0;
    await db.execute(sql.raw("CREATE TRIGGER falla_prueba BEFORE UPDATE ON festStandReservas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla'"));
    try { await expect(stands.aprobarPago(await pagoDe(s.reservaId))).rejects.toThrow(); }
    finally { await db.execute(sql.raw("DROP TRIGGER falla_prueba")); }
    await quieto();
    expect((await una(sql`SELECT estado FROM festStands WHERE id = ${mesa}`)).estado).toBe("libre");
    expect((await una(sql`SELECT estado FROM festStandPagos WHERE reservaId = ${s.reservaId}`)).estado).toBe("pendiente");
    expect(enviados()).toHaveLength(0);
  });

  it("con Telegram caído el pago se guarda igual, y el aviso sale cuando vuelve", async () => {
    responder = l => new Error(`fetch failed ${l.url}`);
    const s = await solicitar(); await quieto();
    expect(s.ok).toBe(true);
    let [a] = await avisos();
    expect([a.estado, a.intentos, a.codigo]).toEqual(["pendiente", 1, "sin_conexion"]);
    expect(enviados()).toHaveLength(1);           // no insiste antes de tiempo
    responder = () => bien(); await yaMismo(); await quieto();
    [a] = await avisos();
    expect([a.estado, a.intentos]).toEqual(["enviado", 2]);
  });

  it("los reintentos se acaban", async () => {
    responder = () => mal(500);
    await solicitar();
    for (let i = 0; i < av.MAX_INTENTOS + 3; i++) { await yaMismo(); await quieto(); }
    const [a] = await avisos();
    expect([a.estado, a.intentos]).toEqual(["fallido", av.MAX_INTENTOS]);
    expect(enviados()).toHaveLength(av.MAX_INTENTOS);
  });

  it("con un límite de Telegram espera lo que pide y no gasta los demás avisos", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "";          // se juntan dos en la cola
    await solicitar(); await solicitar(otra); await quieto();
    encender(); responder = () => mal(429, { parameters: { retry_after: 300 } });
    await av.despacharAvisos(0);
    const f = await todas(sql`SELECT intentos, TIMESTAMPDIFF(SECOND, NOW(), proximoEn) AS s FROM festAvisosTelegram ORDER BY id`);
    expect(enviados()).toHaveLength(1);
    expect(f.map(x => x.intentos)).toEqual([1, 0]);
    expect(Number(f[0].s)).toBeGreaterThan(290);
  });

  it("dos despachadores a la vez no mandan el mismo aviso, y uno interrumpido se recupera", async () => {
    process.env.TELEGRAM_BOT_TOKEN = ""; await solicitar(); await quieto(); encender();
    vi.resetModules();                            // como si hubiera otro servidor durante un despliegue
    const gemelo = await import("./avisosTelegram");
    await Promise.all([av.despacharAvisos(0), gemelo.despacharAvisos(0)]);
    expect(enviados()).toHaveLength(1);
    await db.execute(sql`UPDATE festAvisosTelegram SET estado = 'enviando', enviadoEn = NULL, reclamo = 'x', reclamoHasta = NOW() - INTERVAL 1 SECOND`);
    await av.despacharAvisos(0);
    expect((await avisos())[0].estado).toBe("enviado");
  });

  it("un reporte que ya se revisó antes de salir no se envía, y uno viejo tampoco", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "";
    const s = await solicitar(); await stands.aprobarPago(await pagoDe(s.reservaId)); await solicitar(otra); await quieto();
    await db.execute(sql`UPDATE festAvisosTelegram SET ocurrioEn = NOW() - INTERVAL 3 DAY WHERE stand = 'M-02'`);
    encender(); await quieto();
    expect((await avisos()).map(a => [a.stand, a.tipo, a.estado])).toEqual([["M-01", "reportado", "omitido"], ["M-01", "abono", "enviado"], ["M-02", "reportado", "fallido"]]);
    expect(enviados()).toHaveLength(1);
  });

  it("Binance: si se verifica solo, avisa validado; si no, espera antes de pedir revisión", async () => {
    binance.ok = true;
    await solicitar(mesa, { metodo: "crypto" }); await quieto();
    expect(enviados().map(l => l.cuerpo.text.split("\n")[0])).toEqual(["✅ Abono validado"]);
    binance.ok = false; await solicitar(otra, { metodo: "crypto" }); await quieto();
    expect(enviados()).toHaveLength(1);
    await yaMismo(); await quieto();
    expect(enviados()[1].cuerpo.text).toContain("Comprobante por validar");
  });

  it("apagado no anota ni envía, y al encenderlo no salen los de antes", async () => {
    delete process.env.PAYMENTS_ALERTS_ENABLED;
    const s = await solicitar(); await stands.aprobarPago(await pagoDe(s.reservaId)); await quieto();
    expect(await avisos()).toHaveLength(0); expect(llamadas).toHaveLength(0);
    encender(); await quieto();
    expect(llamadas).toHaveLength(0);
    await expect((async () => { process.env.PAYMENTS_ALERTS_ENABLED = "false"; await av.enviarPrueba(); })()).rejects.toThrow("no están encendidos");
  });

  it("si faltara la tabla de avisos, el pago se aprueba igual", async () => {
    await db.execute(sql`RENAME TABLE festAvisosTelegram TO festAvisosTelegram_x`);
    try {
      const s = await solicitar(); await stands.aprobarPago(await pagoDe(s.reservaId));
      expect((await una(sql`SELECT estado FROM festStandReservas WHERE id = ${s.reservaId}`)).estado).toBe("apartado");
    } finally { await db.execute(sql`RENAME TABLE festAvisosTelegram_x TO festAvisosTelegram`); }
    expect(registro.join("\n")).toContain("no se pudo anotar");
  });

  it("todo va al chat fijo, y no se filtran el token ni datos de la tienda", async () => {
    const s = await solicitar(); await quieto();
    responder = l => new Error(`fetch failed ${l.url}`);
    await stands.aprobarPago(await pagoDe(s.reservaId)); await quieto();
    responder = () => mal(403); await yaMismo(); await quieto();
    expect(enviados().length).toBeGreaterThanOrEqual(3);
    for (const l of enviados()) expect([l.cuerpo.chat_id, l.cuerpo.protect_content]).toEqual([CHAT, true]);
    const fuera = JSON.stringify([enviados().map(l => l.cuerpo), await avisos(), await av.estadoAvisos()]);
    for (const x of [TOKEN, ...Object.values(PII), REF, COMP, "archivos.test"]) expect(fuera).not.toContain(x);
    const propios = registro.filter(x => x.includes("[Avisos]")).join("\n");
    expect(propios).toContain("resultado=http_403");
    for (const x of [CHAT, ...Object.values(PII), REF, COMP]) expect(propios).not.toContain(x);
    expect(registro.join("\n")).not.toContain(TOKEN);
    expect(JSON.stringify(await av.estadoAvisos())).not.toContain(CHAT);
  });
});
