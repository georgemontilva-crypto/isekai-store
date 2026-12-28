import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { ponerEsquema } from "./esquemaEstado";
import { puedeUsarRuta } from "./permisosAdmin";

describe("quién puede tocar los avisos de Telegram", () => {
  const como = (user: any) => appRouter.createCaller({ user, req: { headers: {} }, res: {} } as any).avisosPagos;
  it("ni visitantes, ni clientes, ni un gestor de todas las apps", async () => {
    ponerEsquema({ estado: "listo", paso: null, codigo: null });
    for (const u of [null, { id: 5, role: "user" }, { id: 6, role: "user", adminApps: "tienda,fest,guild,web" }]) {
      const r = como(u);
      for (const f of [r.estado, r.enlazar, r.comprobar, r.probar]) await expect(f()).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|UNAUTHORIZED/) });
    }
    expect(puedeUsarRuta({ role: "admin" }, "avisosPagos.enlazar")).toBe(true);
  });
});
