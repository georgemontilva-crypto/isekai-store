/** La versión de mantenimiento no escribe dinero por ningún camino, y el reinicio masivo sigue cerrado */
import fs from "fs";
import { describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { AVISO_COBROS, CobrosCerrados, mueveDinero } from "./mantenimiento";
import { ponerEsquema } from "./esquemaEstado";
import { avisarPausa } from "@shared/cobros";

const rutas = Object.keys((appRouter as any)._def.procedures).filter(mueveDinero);
const QUIEN = [null, { id: 5, role: "user" }, { id: 6, role: "user", adminApps: "tienda" }, { id: 7, role: "user", adminApps: "fest" }, { id: 8, role: "user", adminApps: "tienda,fest,guild,web" }, { id: 1, role: "admin" }];
const llamar = (user: any, ruta: string, x: any) => { const [a, b] = ruta.split("."); return (appRouter.createCaller({ user, req: { headers: {}, socket: {} } } as any) as any)[a][b](x); };

describe("versión de mantenimiento", () => {
  it("las 18 rutas de dinero responden 503 al administrador, sin tocar la base", async () => {
    const base = vi.spyOn(await import("./db"), "getDb").mockResolvedValue(null as any); expect(rutas).toHaveLength(18);
    for (const r of rutas) await expect(llamar(QUIEN[5], r, {}), r).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: AVISO_COBROS }); expect(base).not.toHaveBeenCalled(); base.mockRestore();
  });
  it("sin permiso se responde eso", async () => { for (const r of rutas.filter(x => !/^quotes\.pay|submitReceipt|requestWithdrawal/.test(x))) { await expect(llamar(null, r, {}), r).rejects.toMatchObject({ code: "UNAUTHORIZED" }); await expect(llamar(QUIEN[1], r, {}), r).rejects.toMatchObject({ code: "FORBIDDEN" }); } });
  it("tampoco si algo llama a la función sin pasar por su ruta", async () => {
    const d = await import("./db") as any, e = await import("./encargos") as any, c = await import("./cobros") as any;
    // Las de cobros.ts no van en una lista: cualquiera que se añada tiene que estar cerrada o apuntada aquí como lectura
    const LEEN = ["dineroDe", "cuentaDelCliente", "getAbonos", "comprobarEstadoDePago", "revisarComisiones"], SIN_DINERO = ["corregirCotizacion"];
    const escriben = Object.keys(c).filter(f => c[f]?.constructor?.name === "AsyncFunction" && ![...LEEN, ...SIN_DINERO].includes(f)); expect(escriben.sort()).toEqual(["aprobarAbono", "borrarPedido", "cambiarEstadoCotizacion", "crearAbono", "crearCotizacionCobrada", "crearPedidoCobrado", "descartarComision", "pedidoDeCotizacion", "rechazarAbono", "registrarAbono", "registrarPagoCotizacion", "submitOrderReceipt", "verifyOrderPayment"]);
    const base = vi.spyOn(d, "getDb");
    for (const f of escriben) await expect(c[f](1, 1), f).rejects.toBeInstanceOf(CobrosCerrados);
    for (const f of ["processWithdrawal", "requestCashWithdrawal", "deductCosplayerCash", "deleteCosplayer"]) await expect(d[f](1, 1), f).rejects.toBeInstanceOf(CobrosCerrados);
    await expect(c.revisarComisiones(false)).rejects.toBeInstanceOf(CobrosCerrados); await expect(e.registrarPagoEncargo(1, { monto: 1 })).rejects.toBeInstanceOf(CobrosCerrados);
    expect(base).not.toHaveBeenCalled(); base.mockRestore();
    vi.useFakeTimers(); c.iniciarRevisionComisiones(); expect(vi.getTimerCount()).toBe(0); vi.useRealTimers();
  });
  it("no hay interruptor: la pausa no lee nada de fuera, y el doble de las pruebas no lo usa ningún archivo de la web", () => {
    const texto = (f: string) => fs.readFileSync(f, "utf8"); expect(texto("server/mantenimiento.ts")).not.toMatch(/process\.|import\.meta|getDb|require\(|await |globalThis/);
    const web = ["server", "shared", "client/src"].flatMap(d => fs.readdirSync(d, { recursive: true }).map(f => `${d}/${f}`)).filter(f => /\.tsx?$/.test(f) && !/\.test\.ts$|mantenimiento\.arnes\.ts$/.test(f)); expect(web.length).toBeGreaterThan(200);
    expect(web.filter(f => texto(f).includes("mantenimiento.arnes"))).toEqual([]);
  });
  it("el enlace del cliente no muestra a dónde pagar mientras quede algo por pagar", () => {
    const c = (x: object) => avisarPausa({ pagosAbiertos: false, yaPagada: true, saldoPendiente: 0, pagado: 0, total: 100, enRevision: null, ...x });
    expect(c({ yaPagada: false, saldoPendiente: 100 })).toBe(true); expect(c({ pagado: 40, saldoPendiente: 60 })).toBe(true);
    expect(c({ enRevision: { monto: 40 }, saldoPendiente: 60 })).toBe(true); expect(c({ pagado: 40, enRevision: { monto: 20 }, saldoPendiente: 40 })).toBe(true);
    expect(c({ enRevision: { monto: 100 } })).toBe(false); expect(c({ pagado: 100 })).toBe(false); expect(c({ pagosAbiertos: true, saldoPendiente: 60 })).toBe(false);
  });
  it("nadie puede reiniciar la boletería", async () => { ponerEsquema({ estado: "listo", paso: null, codigo: null }); for (const u of QUIEN) await expect(llamar(u, "tickets.reiniciar2027", { confirmo: "BORRAR" })).rejects.toMatchObject({ code: u ? "FORBIDDEN" : "UNAUTHORIZED" }); expect(await import("./beneficios")).not.toHaveProperty("reiniciarCon2027"); });
});
