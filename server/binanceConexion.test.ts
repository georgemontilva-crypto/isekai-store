/** Prueba de conexión con Binance y correo del esquema: todo simulado, nada sale a Internet */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probarBinance, verificarPagoBinance } from "./binancePay";
import { alertarEsquema, alertasEncendidas } from "./alertaEsquema";

const CLAVE = "clave-publica-inventada", SECRETO = "secreto-inventado-123", antes = { ...process.env };
let pedidas: { url: string; init: any }[] = [], responder: (ruta: string) => { status: number; json: any } | Error, registro = "";
const PERMISOS = { ipRestrict: true, createTime: 1, enableReading: true, enableWithdrawals: false, enableInternalTransfer: false, enableMargin: false, enableFutures: false, permitsUniversalTransfer: false, enableVanillaOptions: false, enableSpotAndMarginTrading: false };
const normal = (permisos: object = {}) => (ruta: string) => ({ status: 200, json: ruta === "/api/v3/time" ? { serverTime: Date.now() } : ruta === "/sapi/v1/pay/transactions" ? { code: "000000", message: "success", data: [{ transactionId: "M_P_71505104267788288", amount: "23.72", payerInfo: { name: "Persona Privada", binanceId: 86128429 } }] } : { ...PERMISOS, ...permisos } });
beforeEach(() => {
  pedidas = []; registro = ""; responder = normal();
  Object.assign(process.env, { BINANCE_API_KEY: CLAVE, BINANCE_API_SECRET: SECRETO, BINANCE_API_BASE: "", NODE_ENV: "production" }); delete process.env.BINANCE_AUTO_APPROVAL_ENABLED;
  vi.stubGlobal("fetch", vi.fn(async (u: any, init: any) => { pedidas.push({ url: String(u), init }); const r = responder(new URL(String(u)).pathname); if (r instanceof Error) throw r; return new Response(typeof r.json === "string" ? r.json : JSON.stringify(r.json), { status: r.status }); }));
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a) => { registro += a.map(x => x?.stack ?? String(x)).join(" ") + "\n"; });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); process.env = { ...antes }; });

describe("probar la conexión con Binance", () => {
  it("consulta lo justo, en orden, solo con GET y solo a Binance; no enseña nada de los pagos", async () => {
    const r = await probarBinance();
    expect(r).toEqual({ ok: true, paso: "permisos", codigo: "ok", ipRestringida: true, mensaje: expect.stringContaining("solo lectura") });
    expect(pedidas.map(p => p.url.split("?")[0])).toEqual(["https://api.binance.com/api/v3/time", "https://api.binance.com/sapi/v1/pay/transactions", "https://api.binance.com/sapi/v1/account/apiRestrictions"]);
    expect(pedidas.every(p => !p.init.method && p.init.redirect === "error")).toBe(true);
    expect(pedidas[0].init.headers).toEqual({});                                   // la primera va sin clave
    expect(new URL(pedidas[1].url).searchParams.get("limit")).toBe("1");
    for (const x of ["23.72", "Persona", "86128429", "M_P_", CLAVE, SECRETO, "signature"]) expect(JSON.stringify(r) + registro).not.toContain(x);
  });
  it("funciona sin encender la aprobación automática, y no la enciende", async () => {
    expect((await probarBinance()).ok).toBe(true); pedidas = [];
    expect(await verificarPagoBinance({ transactionId: "M_P_71505104267788288", montoUsd: 1, usos: [] })).toEqual({ ok: false, motivo: "sin_configurar" });
    expect(pedidas).toEqual([]);
  });
  it("avisa si la clave sirve desde cualquier IP, y falla si puede hacer más que leer", async () => {
    responder = normal({ ipRestrict: false }); expect(await probarBinance()).toMatchObject({ ok: true, ipRestringida: false, mensaje: expect.stringContaining("Limítala") });
    for (const p of ["enableWithdrawals", "enableSpotAndMarginTrading", "enableInternalTransfer", "permitsUniversalTransfer", "enableAlgoNuevo"]) { responder = normal({ [p]: true }); expect(await probarBinance(), p).toMatchObject({ ok: false, codigo: "permisos_de_mas" }); }
    responder = normal({ enableReading: false }); expect((await probarBinance()).ok).toBe(false);
  });
  it("cada fallo da su código y se para ahí, sin repetir el texto de Binance", async () => {
    const texto = "Service unavailable from a restricted location. request ip: 203.0.113.9";
    const casos: [string, { status: number; json: any } | Error, string, string][] = [
      ["/api/v3/time", { status: 451, json: { code: 0, msg: texto } }, "http_451", "alcance"], ["/api/v3/time", { status: 403, json: texto }, "http_403", "alcance"], ["/api/v3/time", new Error(`fetch failed ${SECRETO}`), "sin_conexion", "alcance"], ["/api/v3/time", Object.assign(new Error("x"), { name: "TimeoutError" }), "tiempo_agotado", "alcance"],
      ["/sapi/v1/pay/transactions", { status: 401, json: { code: -2015, msg: texto } }, "binance_-2015", "pagos"], ["/sapi/v1/pay/transactions", { status: 400, json: { code: -1022, msg: "firma" } }, "binance_-1022", "pagos"], ["/sapi/v1/pay/transactions", { status: 429, json: texto }, "http_429", "pagos"], ["/sapi/v1/pay/transactions", { status: 200, json: { code: "1", data: null } }, "respuesta_rara", "pagos"],
      ["/sapi/v1/account/apiRestrictions", { status: 500, json: texto }, "http_500", "permisos"],
    ];
    for (const [ruta, falla, codigo, paso] of casos) {
      pedidas = []; responder = r => (r === ruta ? falla : normal()(r));
      const r = await probarBinance(); expect(r).toMatchObject({ ok: false, codigo, paso });
      expect(pedidas.at(-1)!.url).toContain(ruta);
      for (const x of ["203.0.113.9", "restricted", SECRETO, CLAVE, "signature"]) expect(JSON.stringify(r) + registro).not.toContain(x);
    }
  });
  it("sin claves no llama a nadie, y la clave nunca va a una dirección que no sea de Binance", async () => {
    for (const b of ["https://api.binance.com.malo.test", "http://api.binance.com", "https://malo.test", "https://api.binance.com@malo.test"]) { process.env.BINANCE_API_BASE = b; expect(await probarBinance(), b).toMatchObject({ ok: false, codigo: "base_no_permitida" }); }
    delete process.env.BINANCE_API_SECRET; expect(await probarBinance()).toMatchObject({ ok: false, codigo: "sin_claves" });
    expect(pedidas).toEqual([]);
  });
});

describe("correo cuando se cierran los pagos", () => {
  const env = (x: object = {}) => ({ SCHEMA_ALERTS_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "production", RESEND_API_KEY: "re_inventada", OWNER_EMAIL: "duena@prueba.test", ...x });
  it("apagado por defecto, en otro entorno, sin clave y siempre en las pruebas", async () => {
    for (const x of [{ SCHEMA_ALERTS_ENV: undefined }, { SCHEMA_ALERTS_ENV: "" }, { SCHEMA_ALERTS_ENV: "true" }, { RAILWAY_ENVIRONMENT_NAME: "staging" }, { RAILWAY_ENVIRONMENT_NAME: undefined }, { RESEND_API_KEY: "" }, { OWNER_EMAIL: undefined }, { VITEST: "true" }]) { expect(alertasEncendidas(env(x)), JSON.stringify(x)).toBe(false); expect(await alertarEsquema("cerrado", env(x))).toBe("apagada"); }
    Object.assign(process.env, env()); expect(process.env.VITEST).toBeTruthy(); expect(await alertarEsquema("cerrado")).toBe("apagada");
    expect(pedidas).toEqual([]);
  });
  it("varios servidores mandan la misma clave y el mismo texto: sale uno. Los fallos no revelan nada", async () => {
    responder = () => ({ status: 200, json: {} }); const t = 1_800_000_000_000;
    expect(await alertarEsquema("cerrado", env(), t)).toBe("enviada");
    responder = () => ({ status: 409, json: {} }); expect(await alertarEsquema("cerrado", env(), t + 60_000)).toBe("ya_enviada");
    expect(pedidas[0].init.headers["Idempotency-Key"]).toBe(pedidas[1].init.headers["Idempotency-Key"]); expect(pedidas[0].init.body).toBe(pedidas[1].init.body);
    await alertarEsquema("abierto", env(), t); expect(pedidas[2].init.headers["Idempotency-Key"]).not.toBe(pedidas[0].init.headers["Idempotency-Key"]);
    responder = () => ({ status: 422, json: { message: "duena@prueba.test no vale" } }); expect(await alertarEsquema("cerrado", env(), t)).toBe("fallo");
    responder = () => new Error("re_inventada"); expect(await alertarEsquema("cerrado", env(), t)).toBe("fallo");
    for (const x of ["re_inventada", "duena@"]) expect(registro).not.toContain(x);
  });
});
