import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

/**
 * Lo que el público y un cosplayer suspendido NO deben poder ver ni hacer.
 * Con base de datos solo corre si existe TEST_DATABASE_URL (NUNCA la de producción).
 */
vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async () => true) }));

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("seguridad del Guild (base de datos real)", () => {
  let db: any; let caller: (user: any) => any;
  const marca = `sg${Date.now()}`;
  const userId = 970000 + Math.floor(Math.random() * 9999);
  let cosplayerId = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb();
    await db.execute(sql`INSERT INTO cosplayers (userId, applicationId, artisticName, tier, username, referralCode, isActive, cashBalance, ticketBalance)
      VALUES (${userId}, 0, ${`Kira ${marca}`}, 'oro', ${marca}, ${`ISK-${marca.toUpperCase()}`}, 1, 75.50, 900)`);
    cosplayerId = ((await db.execute(sql`SELECT id FROM cosplayers WHERE username = ${marca}`)) as any)[0][0].id;
    const { appRouter } = await import("./routers");
    caller = (user: any) => appRouter.createCaller({ req: { headers: {}, socket: {} } as any, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user } as any);
  });

  afterAll(async () => {
    if (db) await db.execute(sql`DELETE FROM cosplayers WHERE id = ${cosplayerId}`);
  });

  it("el directorio y el perfil público no muestran saldo, tickets, código ni ids internos", async () => {
    const publico = caller(null);
    const enLista = (await publico.cosplay.getApprovedCosplayers()).find((c: any) => c.id === cosplayerId);
    const perfil = await publico.cosplay.getCosplayerByUsername({ username: marca });
    const porId = await publico.cosplay.getCosplayerProfile({ id: cosplayerId });
    for (const c of [enLista, perfil, porId]) {
      expect(c).toMatchObject({ artisticName: `Kira ${marca}`, tier: "oro" });
      for (const k of ["cashBalance", "ticketBalance", "referralCode", "userId", "kitOrderId", "applicationId", "isActive"]) expect(c).not.toHaveProperty(k);
    }
  });

  it("suspendido: no aparece, no entrega misiones ni canjea tickets", async () => {
    await db.execute(sql`UPDATE cosplayers SET isActive = 0 WHERE id = ${cosplayerId}`);
    const publico = caller(null);
    expect(await publico.cosplay.getCosplayerProfile({ id: cosplayerId })).toBeNull();
    expect(await publico.cosplay.getCosplayerByUsername({ username: marca })).toBeNull();

    const yo = caller({ id: userId, role: "user", email: `${marca}@x.test`, openId: marca });
    await expect(yo.cosplay.redeemDiscount({ discountPercent: 10 })).rejects.toThrow(/suspendida/);
    await expect(yo.cosplay.submitActivity({ activityId: 1, evidenceUrl: "https://instagram.com/p/x" })).rejects.toThrow(/suspendida/);
    const [fila] = ((await db.execute(sql`SELECT ticketBalance FROM cosplayers WHERE id = ${cosplayerId}`)) as any)[0];
    expect(Number(fila.ticketBalance)).toBe(900);
  });

  it("ya no existe la ruta que descontaba saldo sin un pedido", async () => {
    const { appRouter } = await import("./routers");
    expect((appRouter as any)._def.procedures["cosplay.applyCashToOrder"]).toBeUndefined();
  });
});
