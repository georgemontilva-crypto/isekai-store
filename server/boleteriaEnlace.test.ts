import crypto from "crypto";
import express from "express";
import { createServer } from "http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn();
vi.mock("./db", () => ({ getDb: async () => ({ execute }) }));
import { firmaValida, registerBoleteriaEnlace, respuestaStands } from "./boleteriaEnlace";

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const publica = publicKey.export({ format: "jwk" }).x!;
const firmar = (hora: string, asunto = "isekai-boleteria/stands/v1", k = privateKey) => crypto.sign(null, Buffer.from(`${asunto}\n${hora}`), k).toString("base64url");
const fila = { id: 5, numero: "G-05", tipo: "gremio", negocio: "Kaito", contacto: "Ana", email: "ana@test.co", estado: "pagado" };

describe("firma de la Boletería", () => {
  const ahora = Date.now(), hora = String(ahora);
  it("acepta la suya y solo durante unos minutos", () => {
    expect(firmaValida(publica, hora, firmar(hora), ahora)).toBe(true);
    expect(firmaValida(publica, hora, firmar(hora), ahora + 6 * 60_000)).toBe(false);
    expect(firmaValida(publica, hora, firmar(hora), ahora - 6 * 60_000)).toBe(false);
  });
  it("rechaza otra clave, otra hora, otro asunto y datos rotos", () => {
    const otra = crypto.generateKeyPairSync("ed25519").privateKey;
    expect(firmaValida(publica, hora, firmar(hora, undefined, otra), ahora)).toBe(false);
    expect(firmaValida(publica, String(ahora + 1), firmar(hora), ahora)).toBe(false);
    expect(firmaValida(publica, hora, firmar(hora, "otra-cosa"), ahora)).toBe(false);
    for (const f of [undefined, "", "x", ["a"], "A".repeat(86)]) expect(firmaValida(publica, hora, f, ahora)).toBe(false);
    expect(firmaValida("no-es-clave", hora, firmar(hora), ahora)).toBe(false);
  });
});

describe("lo que se entrega", () => {
  it("nada de más: ni montos ni teléfonos, y de lo no pagado solo el número", () => {
    const r = respuestaStands([{ ...fila, precio: 399, whatsapp: "0414", rif: "J-1" } as any, { ...fila, id: 6, estado: "apartado" }, { ...fila, id: 7, estado: "rechazada" }]);
    expect(r).toEqual({ v: 1, stands: [{ id: 5, paid: true, stand: "G-05", plan: "gremio", business: "Kaito", contact: "Ana", email: "ana@test.co" }, { id: 6, paid: false }, { id: 7, paid: false }] });
  });
});

describe("la ruta", () => {
  let base = "", cerrar = () => {};
  beforeEach(async () => {
    execute.mockReset().mockResolvedValue([[fila]]);
    const app = express(); registerBoleteriaEnlace(app);
    const s = createServer(app); await new Promise<void>(r => s.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(s.address() as any).port}/api/boleteria/stands`; cerrar = () => s.close();
  });
  afterEach(() => { cerrar(); delete process.env.BOLETERIA_PUBLIC_KEY; });
  const pedir = (firmada = true) => { const hora = String(Date.now()); return fetch(base, firmada ? { headers: { "x-boleteria-time": hora, "x-boleteria-signature": firmar(hora) } } : {}); };
  it("apagada sin la clave, cerrada sin firma, y sin consultar la base en ninguno de los dos casos", async () => {
    expect((await pedir()).status).toBe(503);
    process.env.BOLETERIA_PUBLIC_KEY = publica;
    expect((await pedir(false)).status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });
  it("con firma contesta los stands, sin caché; si la base falla no cuenta por qué", async () => {
    process.env.BOLETERIA_PUBLIC_KEY = publica;
    const r = await pedir();
    expect(r.status).toBe(200); expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await r.json()).stands).toHaveLength(1);
    execute.mockRejectedValue(new Error("clave de la base"));
    const mal = await pedir();
    expect(mal.status).toBe(500); expect(await mal.text()).not.toContain("clave");
  });
});
