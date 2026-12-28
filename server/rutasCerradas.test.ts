/** Llamadas reales a cada ruta que depende de la base de pagos o cambia boletos, con la base sin comprobar y después */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import http from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "./routers";
import { adminProcedure, router } from "./_core/trpc";
import { AVISO_BOLETERIA, AVISO_CERRADO, necesitaEsquema, ponerEsquema, sospechar } from "./esquemaEstado";

const cerrar = () => ponerEsquema({ estado: "cerrado", paso: "prueba", codigo: null }), abrir = () => ponerEsquema({ estado: "listo", paso: null, codigo: null });
const procedimientos = (appRouter as any)._def.procedures as Record<string, any>;
const afectadas = Object.keys(procedimientos).filter(r => necesitaEsquema(r, procedimientos[r]._def.type)), deBoletos = (r: string) => /^(tickets|levelPass)\.|^standTienda\.sincronizar$/.test(r);
const QUIEN = { nadie: null, cliente: { id: 5, role: "user" }, gestorTienda: { id: 6, role: "user", adminApps: "tienda,guild,web" }, gestorFest: { id: 7, role: "user", adminApps: "fest" }, admin: { id: 1, role: "admin" } } as const;
let s: http.Server, quien: keyof typeof QUIEN = "nadie";
const llamar = (ruta: string) => new Promise<{ status: number; json: any }>((ok, no) => {
  const q = http.request({ port: (s.address() as any).port, path: `/t/${ruta}`, method: procedimientos[ruta]._def.type === "query" ? "GET" : "POST", headers: { "content-type": "application/json" } }, r => { let t = ""; r.on("data", d => (t += d)); r.on("end", () => ok({ status: r.statusCode!, json: JSON.parse(t) })); });
  q.on("error", no); q.end(procedimientos[ruta]._def.type === "query" ? undefined : "{}");
});

describe("rutas de pagos con la base sin comprobar", () => {
  beforeAll(async () => {
    const app = express(); app.use(express.json());
    app.use("/t", createExpressMiddleware({ router: appRouter, createContext: ({ req, res }: any) => ({ req, res, user: QUIEN[quien] }) as any }));
    s = app.listen(0); await new Promise(r => s.on("listening", r));
  });
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterAll(() => { s.close(); });

  it("la lista cubre las que mueven pagos", () => {
    for (const r of ["stands.aprobarPago", "stands.rechazarPago", "stands.registrarPago", "stands.ventaDirecta", "stands.pagoCashea", "stands.casheaConfirmar", "stands.casheaCancelar", "stands.conciliarBinance", "stands.probarBinance", "stands.guardarWhatsapp", "stands.panel", "stands.anular", "stands.cambiarMesa", "stands.solicitar", "stands.pagarSaldo", "avisosPagos.estado", "avisosPagos.enlazar", "avisosPagos.comprobar", "avisosPagos.probar", "standTienda.revisarExtra", "boletosOnline.revisar", "boletosOnline.verificar"]) expect(afectadas, r).toContain(r);
    expect(afectadas).not.toContain("stands.publico");
  });
  it("administrador: todas responden 503, sin llegar a leer lo que mandó", async () => {
    cerrar(); quien = "admin";
    for (const r of afectadas) { const x = await llamar(r); expect([r, x.status, x.json.error.json.message]).toEqual([r, 503, deBoletos(r) ? AVISO_BOLETERIA : AVISO_CERRADO]); }
  });
  it("boletería: todo cambio está cerrado salvo los que se decidieron, y ver sigue abierto", async () => {
    const abiertos = ["tickets.borrarPortero", "tickets.crearPortero", "tickets.editarEvento", "tickets.editarPortero", "tickets.editarTienda", "tickets.reenviarAcceso", "tickets.reenviarComprobante", "tickets.sincronizarIngresos", "tickets.validarIngreso"];
    const rutas = Object.keys(procedimientos).filter(r => r.startsWith("tickets.")), tipo = (r: string) => procedimientos[r]._def.type;
    expect(rutas.filter(r => tipo(r) !== "query" && !afectadas.includes(r)).sort()).toEqual(abiertos);
    expect(rutas.filter(r => tipo(r) === "query" && afectadas.includes(r))).toEqual([]);
    for (const r of ["vender", "corregir", "deshacerVenta", "canjearBono", "entregarKit", "generar", "crearTipo", "editarTipo", "borrarTipo", "borrarTienda", "plantilla2027", "reiniciar2027"]) expect(afectadas).toContain(`tickets.${r}`);
    for (const r of ["levelPass.crearPrueba", "levelPass.borrarPrueba", "standTienda.sincronizar"]) expect(afectadas).toContain(r);
    cerrar(); quien = "admin"; for (const r of rutas) expect([r, (await llamar(r)).status === 503]).toEqual([r, afectadas.includes(r)]);
  });
  it("sin permiso se responde eso, y no cómo está la base", async () => {
    cerrar();
    for (const [q, r, estado] of [["nadie", "stands.aprobarPago", 401], ["cliente", "stands.aprobarPago", 403], ["gestorTienda", "stands.conciliarBinance", 403], ["cliente", "avisosPagos.estado", 403], ["gestorFest", "avisosPagos.enlazar", 403], ["gestorFest", "stands.aprobarPago", 503], ["nadie", "tickets.corregir", 401], ["cliente", "tickets.corregir", 403], ["cliente", "tickets.vender", 403], ["cliente", "tickets.canjearBono", 403], ["nadie", "tickets.entregarKit", 401]] as const) { quien = q; expect([q, r, (await llamar(r)).status]).toEqual([q, r, estado]); }
  });
  it("al recuperarse, las mismas llamadas vuelven a entrar; y si algo falta otra vez, se cierran", async () => {
    abrir(); quien = "admin";
    for (const r of ["stands.aprobarPago", "stands.conciliarBinance", "stands.registrarPago", "boletosOnline.revisar", "tickets.corregir", "tickets.vender", "tickets.entregarKit"]) expect([r, (await llamar(r)).status]).toEqual([r, 400]);   // ya mira lo que mandó: está vacío
    sospechar("mysql=1142");
    for (const r of ["stands.aprobarPago", "tickets.vender"]) expect((await llamar(r)).status).toBe(503);
  });
  it("el reinicio masivo está deshabilitado: administrador y gestor del Fest reciben 403 sin tocar la base", async () => {
    // Sin base a propósito: aunque la ruta volviera a borrar, aquí no habría nada a lo que llegar
    const base = vi.spyOn(await import("./db"), "getDb").mockResolvedValue(null);
    const como = (q: "admin" | "gestorFest") => appRouter.createCaller({ user: QUIEN[q] } as any).tickets;
    try {
      for (const q of ["admin", "gestorFest"] as const) {
        abrir(); await expect(como(q).reiniciar2027({ confirmo: "BORRAR" })).rejects.toMatchObject({ code: "FORBIDDEN", message: "El reinicio masivo está deshabilitado para proteger el historial del evento." });
        cerrar(); await expect(como(q).reiniciar2027({ confirmo: "BORRAR" })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: AVISO_BOLETERIA });
      }
      expect(base).not.toHaveBeenCalled();
      // El espía sí ve la base: el conteo, que solo lee, pasa por ella
      expect(await como("gestorFest").conteoReinicio()).toMatchObject({ eventos: 0, boletos: 0 }); expect(base).toHaveBeenCalledTimes(1);
      expect(await import("./beneficios")).not.toHaveProperty("reiniciarCon2027");
    } finally { base.mockRestore(); }
  });
  it("el adminProcedure de _core también espera a la base, después del rol", async () => {
    const r = router({ avisosPagos: router({ x: adminProcedure.query(() => 1) }) }), como = (user: any) => r.createCaller({ user } as any).avisosPagos.x();
    cerrar(); await expect(como(QUIEN.cliente)).rejects.toMatchObject({ code: "FORBIDDEN" }); await expect(como(QUIEN.admin)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    abrir(); expect(await como(QUIEN.admin)).toBe(1);
  });
});
