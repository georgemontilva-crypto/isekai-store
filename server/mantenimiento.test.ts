/** La versión de mantenimiento no escribe dinero por ningún camino, y el reinicio masivo sigue cerrado */
import { describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { AVISO_COBROS, CobrosCerrados, mueveDinero } from "./mantenimiento";
import { ponerEsquema } from "./esquemaEstado";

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
    const d = await import("./db") as any, e = await import("./encargos") as any;
    for (const f of ["submitOrderReceipt", "verifyOrderPayment", "updateOrderPaymentStatus", "createManualOrder", "creditCashToReferrer", "processWithdrawal", "requestCashWithdrawal", "deductCosplayerCash", "deleteCosplayer", "deleteOrder", "registrarAbono", "crearAbono", "aplicarAbono", "aprobarAbono", "rechazarAbono", "marcarPedidoPagado", "descartarComision"]) await expect(d[f](1, 1), f).rejects.toBeInstanceOf(CobrosCerrados);
    await expect(d.revisarComisiones(false)).rejects.toBeInstanceOf(CobrosCerrados); await expect(e.registrarPagoEncargo(1, { monto: 1 })).rejects.toBeInstanceOf(CobrosCerrados);
    vi.useFakeTimers(); d.iniciarRevisionComisiones(); expect(vi.getTimerCount()).toBe(0); vi.useRealTimers();
  });
  it("nadie puede reiniciar la boletería", async () => { ponerEsquema({ estado: "listo", paso: null, codigo: null }); for (const u of QUIEN) await expect(llamar(u, "tickets.reiniciar2027", { confirmo: "BORRAR" })).rejects.toMatchObject({ code: u ? "FORBIDDEN" : "UNAUTHORIZED" }); expect(await import("./beneficios")).not.toHaveProperty("reiniciarCon2027"); });
});
