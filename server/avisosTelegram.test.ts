import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { PANEL_STANDS, configAvisos, llamarTelegram, segundosDeEspera, textoAviso, type AvisoGuardado } from "./avisosTelegram";

vi.mock("./_core/notification", async original => ({ ...(await original<object>()), sendEmail: vi.fn(async () => true) }));
const binance = vi.hoisted(() => ({ ok: false }));
vi.mock("./binancePay", async original => ({ ...(await original<object>()), MENSAJE_BINANCE: {}, verificarPagoBinance: vi.fn(async () => (binance.ok ? { ok: true, evidencia: { clave: "REF998877", monto: 9999, moneda: "USDT", fecha: Date.now(), pagador: "" } } : { ok: false, motivo: "no_encontrado" })) }));

// Valores inventados: ningún mensaje sale de aquí, Telegram está simulado
const TOKEN = "123456789:PRUEBA_inventada_abcdefghijklmnopqrs", CHAT = "700000001";
type Llamada = { url: string; metodo: string; cuerpo: any };
const llamadas: Llamada[] = [];
let responder: (l: Llamada) => { status: number; json: any } | Error;
const bien = (result: unknown = { message_id: 1 }) => ({ status: 200, json: { ok: true, result } });
const mal = (status: number, extra: object = {}) => ({ status, json: { ok: false, error_code: status, description: "detalle de Telegram", ...extra } });
const enviados = () => llamadas.filter(l => l.metodo === "sendMessage");

const YO = { id: 123456789, is_bot: true, username: "Isekaiworldfestbot" };
const antes = { ...process.env };
const encender = () => { process.env.PAYMENTS_ALERTS_ENABLED = "true"; process.env.TELEGRAM_BOT_TOKEN = TOKEN; process.env.TELEGRAM_ADMIN_CHAT_ID = CHAT; };
let registro: string[] = [];
/** true: la prueba responde también a getMe */
let quienSoy = false;

beforeEach(() => {
  llamadas.length = 0; registro = []; responder = () => bien(); binance.ok = false; quienSoy = false;
  encender();
  vi.stubGlobal("fetch", vi.fn(async (url: any, init: any) => {
    if (!String(url).startsWith("https://api.telegram.org/")) throw new Error("salida no permitida en las pruebas");
    const l = { url: String(url), metodo: String(url).split("/").pop()!, cuerpo: JSON.parse(init.body) };
    llamadas.push(l);
    const r = l.metodo === "getMe" && !quienSoy ? bien(YO) : responder(l);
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
    expect(configAvisos({} as any)).toEqual({ encendido: false, token: null, chat: null, completo: false });
    for (const v of [undefined, "", "false", "0", "1", "si", "TRUE"]) expect(env({ PAYMENTS_ALERTS_ENABLED: v }).completo).toBe(false);
    expect(env({}).completo).toBe(true);
  });
  it("no acepta grupos, canales, varios destinos ni valores mal escritos", () => {
    for (const v of ["-1001234567890", "@canal", "700000001,700000002", "", "0"]) expect(env({ TELEGRAM_ADMIN_CHAT_ID: v }).completo).toBe(false);
    for (const v of ["", "hola", "123:corto"]) expect(env({ TELEGRAM_BOT_TOKEN: v }).completo).toBe(false);
  });
});

describe("mensaje", () => {
  const a: AvisoGuardado = { id: 7, tipo: "reportado", stand: "M-01", monto: 149.5, saldo: 1299, moneda: "USD", conComprobante: true, ocurrioEn: new Date("2026-12-28T03:05:00Z") };
  it("un reporte nunca dice que el pago se recibió o se confirmó", () => {
    const t = textoAviso(a);
    expect(t).toContain("Reportaron un pago con comprobante");
    expect(t).toContain("149,50 USD"); expect(t).toContain("1.299,00 USD");
    expect(t).toContain("27/12/2026"); expect(t).toContain("23:05");
    expect(t).toContain(PANEL_STANDS);
    expect(t).not.toMatch(/recibid|pago confirmado|✅/i);
    expect(textoAviso({ ...a, conComprobante: false })).toContain("sin comprobante");
  });
  it("un reenvío lo dice y conserva el número", () => {
    expect(textoAviso(a)).toMatch(/Aviso n\.º 7$/);
    expect(textoAviso({ ...a, repetido: true })).toContain("Aviso n.º 7 (reenvío: puede que ya te haya llegado)");
  });
  it("distingue abono, liquidación y rechazo", () => {
    expect(textoAviso({ ...a, tipo: "abono" })).toMatch(/Abono validado[\s\S]*Saldo en ese momento: 1\.299,00 USD/);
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
    expect(e(1, { codigo: "otro_bot" })).toBe(900);
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("avisos de pagos (base de datos)", () => {
  let esquema: typeof import("./esquemaStands"), estado: typeof import("./esquemaEstado");
  let enlace: typeof import("./telegramEnlace"), george = 0, otroAdmin = 0;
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
  /** Pasa el tiempo: se cumplen la pausa común y la espera de Binance */
  const yaMismo = async () => { await db.execute(sql`UPDATE festAvisosTurno SET pausaHasta = NULL`); await tr.escribir(sql`UPDATE festAvisosTelegram SET proximoEn = NOW() - INTERVAL 1 SECOND WHERE estado = 'pendiente'`); };
  const pausa = async () => Number((await una(sql`SELECT GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(3), pausaHasta)) AS s FROM festAvisosTurno`)).s ?? 0);
  const emparejar = (admin = george, token = TOKEN, chat = CHAT) => db.execute(sql`INSERT INTO festAvisosEnlaces (adminId, codigoHuella, tokenHuella, venceEn, chatId, nombre, verificadoEn) VALUES (${admin}, SHA2(UUID(), 256), ${av.huellaToken(token)}, NOW(), ${chat}, 'George', NOW())`);
  const usuario = async (openId: string, role: string) => { await db.execute(sql`INSERT INTO users (openId, name, role) VALUES (${openId}, ${openId}, ${role}) ON DUPLICATE KEY UPDATE role = ${role}`); return Number((await una(sql`SELECT id FROM users WHERE openId = ${openId}`)).id); };

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb();
    [stands, saldo, av, tr] = await Promise.all([import("./stands"), import("./standSaldo"), import("./avisosTelegram"), import("./transaccion")]);
    esquema = await import("./esquemaStands"); estado = await import("./esquemaEstado"); await esquema.prepararEsquema();
    enlace = await import("./telegramEnlace");
    av.ritmo.ms = 0;                              // sin el segundo entre mensajes
  });
  beforeEach(async () => {
    await quieto();
    for (const t of ["festAvisosTelegram", "festAvisosEnlaces", "pagosBinanceUsados", "festStandPagos", "festStandReservas", "festStandCashea"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
    await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
    mesa = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-01'`)).id);
    otra = Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-02'`)).id);
    await db.execute(sql`UPDATE festAvisosTurno SET turno = NULL, turnoHasta = NULL, pausaHasta = NULL, motivo = NULL`);
    george = await usuario("prueba-george", "admin"); otroAdmin = await usuario("prueba-otro-admin", "admin");
    await emparejar();
    llamadas.length = 0; registro = [];
  });

  it("reporte, abono y liquidación avisan cada uno con lo que quedó guardado", async () => {
    const s = await solicitar(); await quieto();
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0].cuerpo.text).toMatch(/Reportaron un pago con comprobante\nStand: M-01\nMonto reportado: 149,50 USD\nSaldo en ese momento, sin contar este reporte: 299,00 USD/);
    await stands.aprobarPago(await pagoDe(s.reservaId)); await quieto();
    expect(enviados()[1].cuerpo.text).toMatch(/Abono validado\nStand: M-01\nMonto validado: 149,50 USD\nSaldo en ese momento: 149,50 USD/);
    await saldo.reportarPagoSaldo(saldo.claveDeReserva(s.reservaId), { monto: 149.5, metodo: "pago_movil", referencia: REF });
    await quieto();
    expect(enviados()[2].cuerpo.text).toContain("Reportaron un pago sin comprobante");
    await stands.aprobarPago(await pagoDe(s.reservaId)); await quieto();
    expect(enviados()[3].cuerpo.text).toMatch(/Stand liquidado[\s\S]*Saldo en ese momento: 0,00 USD/);
    expect(enviados()).toHaveLength(4);
    expect((await avisos()).map(a => [a.tipo, a.estado])).toEqual([["reportado", "enviado"], ["abono", "enviado"], ["reportado", "enviado"], ["liquidado", "enviado"]]);
  });

  it("si el administrador corrige el monto, el aviso lleva el validado", async () => {
    const s = await solicitar(); await stands.aprobarPago(await pagoDe(s.reservaId), 100); await quieto();
    expect(enviados().at(-1)!.cuerpo.text).toMatch(/Monto validado: 100,00 USD\nSaldo en ese momento: 199,00 USD/);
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

  const juntar = async (...mesas: number[]) => { process.env.TELEGRAM_BOT_TOKEN = ""; const r = []; for (const m of mesas) r.push(await solicitar(m)); await quieto(); encender(); return r; };
  const gemelo = async () => { vi.resetModules(); const m = await import("./avisosTelegram"); (await import("./esquemaEstado")).ponerEsquema({ estado: "listo", paso: null, codigo: null }); return m; };  // otro servidor: otra memoria y otra conexión

  it("429: la pausa es de todos los avisos y de todos los servidores, y no gasta intentos", async () => {
    await juntar(mesa, otra);
    responder = () => mal(429, { parameters: { retry_after: 300 } });
    await av.despacharAvisos(0);
    expect(enviados()).toHaveLength(1);
    expect(await pausa()).toBeGreaterThan(290);
    // Ni el otro aviso, ni otro servidor, ni un suceso nuevo se adelantan
    const b = await gemelo();
    responder = () => bien();
    await solicitar(Number((await una(sql`SELECT id FROM festStands WHERE numero = 'M-03'`)).id));
    for (let i = 0; i < 3; i++) await Promise.all([av.despacharAvisos(0), b.despacharAvisos(0)]);
    expect(enviados()).toHaveLength(1);
    expect((await avisos()).map(a => [a.estado, a.intentos])).toEqual([["pendiente", 0], ["pendiente", 0], ["pendiente", 0]]);
    expect((await av.estadoAvisos()).pausa?.motivo).toBe("http_429");
    await yaMismo(); await b.despacharAvisos(0);
    expect(enviados().slice(1).map(l => /M-0\d/.exec(l.cuerpo.text)![0])).toEqual(["M-01", "M-02", "M-03"]);
  });

  it("uno que falla no deja pasar a los siguientes: salen en orden", async () => {
    await juntar(mesa, otra);
    let caida = true; responder = () => (caida ? mal(500) : bien());
    await av.despacharAvisos(0); await yaMismo(); await av.despacharAvisos(0);
    expect(enviados().every(l => l.cuerpo.text.includes("M-01"))).toBe(true);
    caida = false; await yaMismo(); await av.despacharAvisos(0);
    expect(enviados().slice(2).map(l => /M-0\d/.exec(l.cuerpo.text)![0])).toEqual(["M-01", "M-02"]);
    // El reenvío lleva el mismo número y lo dice
    const n = enviados().slice(0, 3).map(l => /Aviso n\.º (\d+)/.exec(l.cuerpo.text)![1]);
    expect(new Set(n).size).toBe(1);
    expect(enviados().map(l => l.cuerpo.text.includes("reenvío"))).toEqual([false, true, true, false]);
  });

  it("cinco servidores a la vez mandan cada aviso una sola vez, y nunca dos a la par", async () => {
    await juntar(mesa, otra);
    const s = [av]; for (let i = 0; i < 4; i++) s.push(await gemelo());
    let dentro = 0, maximo = 0;
    const falso = globalThis.fetch;
    vi.stubGlobal("fetch", async (u: any, i: any) => { if (!String(u).endsWith("sendMessage")) return falso(u, i); maximo = Math.max(maximo, ++dentro); await new Promise(r => setTimeout(r, 30)); dentro--; return falso(u, i); });
    for (let i = 0; i < 3; i++) await Promise.all(s.map(x => x.despacharAvisos(0)));
    expect(enviados().map(l => /M-0\d/.exec(l.cuerpo.text)![0])).toEqual(["M-01", "M-02"]);
    expect(maximo).toBe(1);
  });

  it("un servidor caído a mitad de envío: otro lo recupera al vencer el turno, avisando del posible repetido", async () => {
    await juntar(mesa);
    await db.execute(sql`UPDATE festAvisosTelegram SET estado = 'enviando', intentos = 1`);
    await db.execute(sql`UPDATE festAvisosTurno SET turno = 'caido', turnoHasta = NOW(3) + INTERVAL 30 SECOND`);
    await av.despacharAvisos(0);
    expect(enviados()).toHaveLength(0);           // el turno todavía es del otro
    await db.execute(sql`UPDATE festAvisosTurno SET turnoHasta = NOW(3) - INTERVAL 1 SECOND`);
    await av.despacharAvisos(0);
    expect(enviados().map(l => l.cuerpo.text.includes("reenvío"))).toEqual([true]);
    expect((await avisos())[0].estado).toBe("enviado");
  });

  it("aprobar mientras se despacha: «por validar» nunca sale después de decidido", async () => {
    for (let v = 0; v < 12; v++) {
      for (const t of ["festAvisosTelegram", "festStandPagos", "festStandReservas"]) await db.execute(sql.raw(`DELETE FROM ${t}`));
      await db.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL`);
      const [s] = await juntar(mesa), p = await pagoDe(s.reservaId); llamadas.length = 0;
      let aprobado = 0; const orden: string[] = [];
      responder = l => { if (l.metodo === "sendMessage") orden.push(l.cuerpo.text.includes("por validar") ? "reporte" : "abono"); return bien(); };
      const b = await gemelo();
      await Promise.all([av.despacharAvisos(0), new Promise(r => setTimeout(r, v * 2)).then(() => stands.aprobarPago(p)).then(() => { aprobado = 1; }), b.despacharAvisos(0)]);
      await quieto();
      expect(aprobado).toBe(1);
      expect([["abono"], ["reporte", "abono"]]).toContainEqual(orden);
    }
  });

  it("si falla el envío de «por validar» y entretanto se aprueba, el reintento ya no lo manda", async () => {
    responder = () => mal(500);
    const s = await solicitar(); await quieto();
    responder = () => bien(); await stands.aprobarPago(await pagoDe(s.reservaId));
    await yaMismo(); await quieto();
    expect(enviados().map(l => l.cuerpo.text.split("\n")[0])).toEqual(["🧾 Reportaron un pago con comprobante", "✅ Abono validado"]);
    expect((await avisos()).map(a => a.estado)).toEqual(["omitido", "enviado"]);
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
    binance.ok = true; process.env.BINANCE_AUTO_APPROVAL_ENABLED = "true";
    await solicitar(mesa, { metodo: "crypto" }); await quieto();
    expect(enviados().map(l => l.cuerpo.text.split("\n")[0])).toEqual(["✅ Abono validado"]);
    binance.ok = false; await solicitar(otra, { metodo: "crypto", referencia: "REF112233" }); await quieto();
    expect(enviados()).toHaveLength(1);
    await yaMismo(); await quieto();
    expect(enviados()[1].cuerpo.text).toContain("Reportaron un pago con comprobante");
  });

  it("apagado no anota ni envía, y al encenderlo no salen los de antes", async () => {
    delete process.env.PAYMENTS_ALERTS_ENABLED;
    const s = await solicitar(); await stands.aprobarPago(await pagoDe(s.reservaId)); await quieto();
    expect(await avisos()).toHaveLength(0); expect(llamadas).toHaveLength(0);
    encender(); await quieto();
    expect(llamadas).toHaveLength(0);
    await expect((async () => { process.env.PAYMENTS_ALERTS_ENABLED = "false"; await av.enviarPrueba(); })()).rejects.toThrow("no están encendidos");
  });

  describe("destino", () => {
    const nada = async () => { await solicitar(); await yaMismo(); await quieto(); expect(enviados()).toHaveLength(0); expect((await avisos())[0].estado).toBe("pendiente"); };
    it("token y chat bien escritos, pero sin emparejar: cerrado, ni siquiera llama a Telegram", async () => {
      await db.execute(sql`DELETE FROM festAvisosEnlaces`); await nada();
      expect(llamadas).toHaveLength(0);
      expect(await av.estadoAvisos()).toMatchObject({ encendido: true, token: true, chat: true, verificado: false, operativo: false });
      await expect(av.enviarPrueba()).rejects.toThrow("no está verificado");
    });
    it("cambiar el chat o el token sin volver a emparejar lo cierra", async () => {
      process.env.TELEGRAM_ADMIN_CHAT_ID = "700000002"; await nada();
      encender(); process.env.TELEGRAM_BOT_TOKEN = TOKEN.replace("abc", "xyz"); await yaMismo(); await quieto();
      expect(llamadas).toHaveLength(0);
      encender(); await yaMismo(); await quieto();
      expect(enviados()).toHaveLength(1);
    });
    it("si Telegram dice que el token es de otro bot, no se le manda nada", async () => {
      const b = await gemelo();                    // sin identidad recordada
      quienSoy = true;
      for (const yo of [{ ...YO, username: "otrobot" }, { ...YO, id: 5 }, { ...YO, is_bot: false }, null]) {
        responder = () => bien(yo);
        if (!(await avisos()).length) { process.env.TELEGRAM_BOT_TOKEN = ""; await solicitar(); await quieto(); encender(); }
        await yaMismo(); await b.despacharAvisos(0);
        expect(enviados()).toHaveLength(0);
        expect((await b.estadoAvisos()).pausa?.motivo).toBe("otro_bot");
      }
      expect((await avisos())[0].intentos).toBe(0);
    });
    it("si quien lo emparejó deja de ser administrador, se cierra", async () => {
      await usuario("prueba-george", "user"); await nada();
    });
    it("emparejado un segundo antes, revocado a mitad de la cola: el siguiente ya no sale", async () => {
      await juntar(mesa, otra);
      responder = () => bien();
      const falso = globalThis.fetch;
      vi.stubGlobal("fetch", async (u: any, i: any) => { const r = await falso(u, i); if (String(u).endsWith("sendMessage")) await db.execute(sql`DELETE FROM festAvisosEnlaces`); return r; });
      await av.despacharAvisos(0);
      expect(enviados()).toHaveLength(1);
    });
  });

  describe("emparejar el chat", () => {
    let cola: any[] = [];
    const mensaje = (text: string, x: any = {}) => cola.push({ update_id: cola.length + 1, message: { text, chat: { id: 700000001, type: "private" }, from: { id: 700000001, is_bot: false, first_name: "George" }, ...x } });
    const de = (id: number, nombre = "Otro") => ({ chat: { id, type: "private" }, from: { id, is_bot: false, first_name: nombre } });
    const codigoDe = (e: { enlace: string }) => new URL(e.enlace).searchParams.get("start")!;
    beforeEach(async () => {
      await db.execute(sql`DELETE FROM festAvisosEnlaces`); cola = [];
      // Como Telegram: lo leído se borra al pedir lo siguiente
      responder = l => { if (l.metodo !== "getUpdates") return bien(); cola = cola.filter(u => u.update_id >= (l.cuerpo.offset ?? 0)); return bien([...cola]); };
    });

    it("el primero que escribe no queda enlazado, ni con /start ni con otro código", async () => {
      await enlace.iniciarEnlace(george);
      mensaje("/start"); mensaje("hola"); mensaje(`/start ${"x".repeat(32)}`, de(666666));
      expect(await enlace.comprobarEnlace(george)).toEqual({ encontrado: false });
      expect(await av.destinoVerificado()).toBe(false);
      expect(enviados()).toHaveLength(0);          // a los desconocidos no se les contesta
    });
    it("con su código queda verificado, y solo abre si Railway tiene ese mismo chat", async () => {
      process.env.TELEGRAM_ADMIN_CHAT_ID = "";
      const c = codigoDe(await enlace.iniciarEnlace(george));
      expect(c).toHaveLength(32);
      mensaje("/start intruso", de(666666)); mensaje(`/start ${c}`); mensaje(`/start ${c}`, de(666667));  // el código no sirve dos veces
      expect(await enlace.comprobarEnlace(george)).toEqual({ encontrado: true, chatId: CHAT, nombre: "George", yaConfigurado: false });
      expect(await av.destinoVerificado()).toBe(false);
      process.env.TELEGRAM_ADMIN_CHAT_ID = "666667"; expect(await av.destinoVerificado()).toBe(false);
      process.env.TELEGRAM_ADMIN_CHAT_ID = CHAT; expect(await av.destinoVerificado()).toBe(true);
    });
    it("dos administradores a la vez: cada uno ve lo suyo, y el segundo no desvía ni corta los avisos", async () => {
      const a = codigoDe(await enlace.iniciarEnlace(george)), b = codigoDe(await enlace.iniciarEnlace(otroAdmin));
      mensaje(`/start ${a}`); mensaje(`/start ${b}`, de(800000001));
      // El otro comprueba primero y lee los mensajes de los dos: el de George no se pierde
      expect(await enlace.comprobarEnlace(otroAdmin)).toMatchObject({ encontrado: true, chatId: "800000001", nombre: "Otro" });
      expect(await enlace.comprobarEnlace(george)).toMatchObject({ encontrado: true, chatId: CHAT, yaConfigurado: true });
      expect(await av.destinoVerificado()).toBe(true);
      await solicitar(); await yaMismo(); await quieto();
      expect(enviados().map(l => l.cuerpo.chat_id)).toEqual([CHAT]);
      await expect(enlace.comprobarEnlace(99999)).rejects.toThrow("enlace nuevo");
    });
    it("no vale en un grupo, vencido, reemplazado, tras muchas comprobaciones ni con otro token", async () => {
      let c = codigoDe(await enlace.iniciarEnlace(george));
      mensaje(`/start ${c}`, { chat: { id: -100123456, type: "group" } }); mensaje(`/start ${c}`, { from: { id: 5, is_bot: false } });
      expect(await enlace.comprobarEnlace(george)).toEqual({ encontrado: false });
      await enlace.iniciarEnlace(george); mensaje(`/start ${c}`);
      expect(await enlace.comprobarEnlace(george)).toEqual({ encontrado: false });
      c = codigoDe(await enlace.iniciarEnlace(george)); mensaje(`/start ${c}`);
      await db.execute(sql`UPDATE festAvisosEnlaces SET venceEn = NOW() - INTERVAL 1 SECOND`);
      await expect(enlace.comprobarEnlace(george)).rejects.toThrow("venció");
      await enlace.iniciarEnlace(george); await db.execute(sql`UPDATE festAvisosEnlaces SET comprobaciones = 20`);
      await expect(enlace.comprobarEnlace(george)).rejects.toThrow("venció");
      await enlace.iniciarEnlace(george); process.env.TELEGRAM_BOT_TOKEN = TOKEN.replace("abc", "xyz");
      await expect(enlace.comprobarEnlace(george)).rejects.toThrow("enlace nuevo");
    });
    it("dos servidores leen a la vez: Telegram nunca recibe dos lecturas juntas y nadie pierde su código", async () => {
      const a = codigoDe(await enlace.iniciarEnlace(george)), b = codigoDe(await enlace.iniciarEnlace(otroAdmin));
      mensaje(`/start ${a}`); mensaje(`/start ${b}`, de(800000001));
      let dentro = 0, choques = 0; const falso = globalThis.fetch;
      // Como Telegram: dos getUpdates a la vez dan 409
      vi.stubGlobal("fetch", async (u: any, i: any) => {
        if (!String(u).endsWith("getUpdates")) return falso(u, i);
        if (dentro) { choques++; return new Response(JSON.stringify({ ok: false, error_code: 409 }), { status: 409 }); }
        dentro++; await new Promise(r => setTimeout(r, 40)); try { return await falso(u, i); } finally { dentro--; }
      });
      vi.resetModules(); const otro = await import("./telegramEnlace");
      const r = await Promise.all([enlace.comprobarEnlace(george), otro.comprobarEnlace(otroAdmin), enlace.comprobarEnlace(george), otro.comprobarEnlace(otroAdmin)]);
      expect(choques).toBe(0);
      expect(r.map((x: any) => x.chatId)).toEqual([CHAT, "800000001", CHAT, "800000001"]);
    });
    it("si otro programa ajeno está leyendo el bot (409), se avisa y el código sigue sirviendo", async () => {
      const c = codigoDe(await enlace.iniciarEnlace(george)); mensaje(`/start ${c}`);
      const normal = responder; responder = l => (l.metodo === "getUpdates" ? mal(409) : normal(l));
      await expect(enlace.comprobarEnlace(george)).rejects.toThrow("otro programa");
      responder = normal;
      expect(await enlace.comprobarEnlace(george)).toMatchObject({ encontrado: true, chatId: CHAT });
    });
    it("un error de la base no le muestra a nadie la consulta, el código ni el chat, ni quedan en el registro", async () => {
      const { appRouter } = await import("./routers"); const express = (await import("express")).default; const { createExpressMiddleware } = await import("@trpc/server/adapters/express");
      (await import("./esquemaEstado")).ponerEsquema({ estado: "listo", paso: null, codigo: null });
      const { esDeBase, resumenDe } = await import("./errores");
      const c = codigoDe(await enlace.iniciarEnlace(george)); mensaje(`/start ${c}`);
      const app = express(); app.use(express.json());
      app.use("/t", createExpressMiddleware({ router: appRouter, createContext: ({ req, res }: any) => ({ req, res, user: { id: george, role: "admin" } }) as any, onError: ({ error, path }) => console.error(path, esDeBase(error) || esDeBase(error.cause) ? resumenDe(error.cause ?? error) : error) }));
      const s = app.listen(0); const real = (await vi.importActual<any>("http"));
      const pedir = (ruta: string, metodo = "POST") => new Promise<string>((ok, no) => { const q = real.request({ port: (s.address() as any).port, path: `/t/${ruta}`, method: metodo, headers: { "content-type": "application/json" } }, (r: any) => { let t = ""; r.on("data", (d: any) => (t += d)); r.on("end", () => ok(t)); }); q.on("error", no); q.end(metodo === "POST" ? "{}" : undefined); });
      await db.execute(sql`ALTER TABLE festAvisosEnlaces RENAME COLUMN chatId TO chatIdX`);
      let salida = "";
      try { for (const r of ["avisosPagos.comprobar", "avisosPagos.enlazar", "avisosPagos.probar"]) salida += await pedir(r); salida += await pedir("avisosPagos.estado", "GET"); }
      finally { await db.execute(sql`ALTER TABLE festAvisosEnlaces RENAME COLUMN chatIdX TO chatId`); s.close(); }
      expect(salida).toContain("No se pudo completar");
      for (const t of [salida, registro.join("\n")]) for (const x of [/Failed query/, /params:/, /SELECT|UPDATE|INSERT/, /chatId/, new RegExp(CHAT), new RegExp(c), new RegExp(TOKEN)]) expect(t).not.toMatch(x);
    });
    it("rechaza el token de otro bot; en la base no quedan ni el token ni el código, y los errores no los dicen", async () => {
      const c = codigoDe(await enlace.iniciarEnlace(george));
      const guardado = JSON.stringify(await todas(sql`SELECT * FROM festAvisosEnlaces`));
      expect(guardado).not.toContain(TOKEN); expect(guardado).not.toContain(c);
      quienSoy = true; responder = () => bien({ ...YO, username: "otrobot" });
      await expect(enlace.iniciarEnlace(george)).rejects.toThrow("es de otro bot");
      responder = () => mal(401);
      const e = await enlace.iniciarEnlace(george).catch((x: any) => x);
      expect(e.message).toContain("no reconoce el token"); expect(e.message).not.toContain(TOKEN);
      expect(registro.join("\n")).not.toContain(TOKEN); expect(registro.join("\n")).not.toContain(c);
    });
  });

  it("un interbloqueo al anotar que ya se envió no hace que se repita", async () => {
    await juntar(mesa);
    // Otra conexión toma el turno y la fila en el orden contrario justo después del envío
    const falso = globalThis.fetch; let otra1: Promise<any> | null = null;
    vi.stubGlobal("fetch", async (u: any, i: any) => {
      const r = await falso(u, i);
      if (String(u).endsWith("sendMessage") && !otra1) {
        let lista!: () => void; const tomada = new Promise<void>(x => { lista = x; });
        otra1 = db.transaction(async (tx: any) => { await tx.execute(sql`SELECT * FROM festAvisosTelegram WHERE id > 0 FOR UPDATE`); lista(); await new Promise(x => setTimeout(x, 150)); await tx.execute(sql`INSERT INTO festAvisosTelegram (evento, tipo, stand, monto, saldo, estado) VALUES ('otro', 'prueba', '-', 0, 0, 'omitido')`); }).catch(() => {});
        await tomada;
      }
      return r;
    });
    await av.despacharAvisos(0); await otra1;
    vi.stubGlobal("fetch", falso); await yaMismo(); await quieto();
    expect(enviados()).toHaveLength(1);
    expect((await avisos()).find(a => a.tipo === "reportado")!.estado).toBe("enviado");
  });

  it("si la tabla de avisos desaparece, no se pierde ninguno en silencio: el pago no se guarda, se cierra, se repara y entonces entra con su aviso", async () => {
    let cerrado = 0; estado.alCerrarse(() => { cerrado++; });
    await db.execute(sql`DROP TABLE festAvisosTelegram`);
    await expect(solicitar()).rejects.toThrow("no quedó nada a medias");
    expect(Number((await una(sql`SELECT COUNT(*) AS n FROM festStandReservas`)).n)).toBe(0);
    expect([cerrado, estado.esquemaListo()]).toEqual([1, false]);
    await esquema.prepararEsquema();
    await solicitar(); await quieto();
    expect(enviados()).toHaveLength(1);
  });

  it("con los avisos apagados, los pagos no dependen de su tabla", async () => {
    process.env.PAYMENTS_ALERTS_ENABLED = "false";
    await db.execute(sql`DROP TABLE festAvisosTelegram`);
    try { const s = await solicitar(); await stands.aprobarPago(await pagoDe(s.reservaId)); expect((await una(sql`SELECT estado FROM festStandReservas`)).estado).toBe("apartado"); }
    finally { await esquema.prepararEsquema(); }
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
