import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";

/**
 * Billetera del Cosplay Guild contra una base de datos REAL.
 *
 * Las reglas del dinero no se pueden probar con funciones simuladas: lo que
 * importa es qué queda guardado cuando dos operaciones llegan a la vez.
 *
 * Solo corre si existe TEST_DATABASE_URL (una base de pruebas, NUNCA la de
 * producción: aquí se crean y se borran filas). Sin esa variable, se omite.
 *
 *   TEST_DATABASE_URL=mysql://usuario:clave@127.0.0.1:3306/isekai_pruebas pnpm test
 */
const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("billetera del Cosplay Guild (base de datos real)", () => {
  let db: any;
  let m: typeof import("./db");
  let t: typeof import("../drizzle/schema");
  let cosplayerId = 0;
  let activityId = 0;

  const saldo = async () => {
    const [c] = await db.select().from(t.cosplayers).where(eq(t.cosplayers.id, cosplayerId));
    return { usd: parseFloat(c.cashBalance ?? "0"), tickets: c.ticketBalance ?? 0 };
  };
  const ponerSaldo = (usd: string, tickets: number) =>
    db.update(t.cosplayers).set({ cashBalance: usd, ticketBalance: tickets }).where(eq(t.cosplayers.id, cosplayerId));

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    m = await import("./db");
    t = await import("../drizzle/schema");
    db = await m.getDb();
    const marca = `prueba-${Date.now()}`;
    await db.insert(t.cosplayers).values({ applicationId: 0, artisticName: marca, tier: "bronce", username: marca, referralCode: marca.toUpperCase() });
    const [c] = await db.select().from(t.cosplayers).where(eq(t.cosplayers.username, marca));
    cosplayerId = c.id;
    await db.insert(t.cosplayActivities).values({ title: marca, basePoints: 100, type: "post", phases: 1 } as any);
    const [a] = await db.select().from(t.cosplayActivities).where(eq(t.cosplayActivities.title, marca));
    activityId = a.id;
  });

  afterAll(async () => {
    if (!db || !cosplayerId) return;
    await db.delete(t.cosplayCashWithdrawals).where(eq(t.cosplayCashWithdrawals.cosplayerId, cosplayerId));
    await db.delete(t.cosplaySubmissions).where(eq(t.cosplaySubmissions.cosplayerId, cosplayerId));
    await db.delete(t.cosplayTicketLedger).where(eq(t.cosplayTicketLedger.cosplayerId, cosplayerId));
    await db.delete(t.cosplayDiscountCodes).where(eq(t.cosplayDiscountCodes.cosplayerId, cosplayerId));
    await db.delete(t.cosplayActivities).where(eq(t.cosplayActivities.id, activityId));
    await db.delete(t.cosplayers).where(eq(t.cosplayers.id, cosplayerId));
  });

  it("dos retiros a la vez no dejan el saldo en negativo", async () => {
    await ponerSaldo("30.00", 0);
    const r = await Promise.allSettled([
      m.requestCashWithdrawal(cosplayerId, 20, "Pago Móvil", "x"),
      m.requestCashWithdrawal(cosplayerId, 20, "Pago Móvil", "x"),
    ]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await saldo()).usd).toBe(10);
    const retiros = await db.select().from(t.cosplayCashWithdrawals).where(eq(t.cosplayCashWithdrawals.cosplayerId, cosplayerId));
    expect(retiros).toHaveLength(1);
  });

  it("rechazar un retiro devuelve el saldo una sola vez", async () => {
    const [w] = await db.select().from(t.cosplayCashWithdrawals).where(eq(t.cosplayCashWithdrawals.cosplayerId, cosplayerId));
    const r = await Promise.allSettled([
      m.processWithdrawal(w.id, "rejected"),
      m.processWithdrawal(w.id, "rejected"),
    ]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await saldo()).usd).toBe(30);
    await expect(m.processWithdrawal(w.id, "rejected")).rejects.toThrow();
    expect((await saldo()).usd).toBe(30);
  });

  it("un retiro ya pagado no se puede rechazar después", async () => {
    await m.requestCashWithdrawal(cosplayerId, 20, "Pago Móvil", "x");
    const filas = await db.select().from(t.cosplayCashWithdrawals)
      .where(sql`${t.cosplayCashWithdrawals.cosplayerId} = ${cosplayerId} AND ${t.cosplayCashWithdrawals.status} = 'pending'`);
    await m.processWithdrawal(filas[0].id, "completed");
    await expect(m.processWithdrawal(filas[0].id, "rejected")).rejects.toThrow();
    expect((await saldo()).usd).toBe(10);
  });

  it("aprobar la misma entrega dos veces acredita los tickets una sola vez", async () => {
    await ponerSaldo("0.00", 0);
    await db.insert(t.cosplaySubmissions).values({ cosplayerId, activityId, evidenceUrl: "https://ejemplo.test/p", phase: 1 });
    const [s] = await db.select().from(t.cosplaySubmissions).where(eq(t.cosplaySubmissions.cosplayerId, cosplayerId));
    const r = await Promise.allSettled([
      m.evaluateCosplaySubmission({ submissionId: s.id, pointsAwarded: 100, status: "approved" }),
      m.evaluateCosplaySubmission({ submissionId: s.id, pointsAwarded: 100, status: "approved" }),
    ]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await saldo()).tickets).toBe(100);
  });

  it("dos canjes a la vez con tickets para uno solo entregan un solo código", async () => {
    await ponerSaldo("0.00", 500);
    // El cosplayer se busca por su cuenta: se le asigna una de prueba
    const openId = `prueba-${cosplayerId}`;
    await db.insert(t.users).values({ openId, name: "Prueba", email: `${openId}@test.local`, loginMethod: "magic" });
    const [u] = await db.select().from(t.users).where(eq(t.users.openId, openId));
    await db.update(t.cosplayers).set({ userId: u.id }).where(eq(t.cosplayers.id, cosplayerId));
    try {
      const r = await Promise.allSettled([
        m.redeemCosplayDiscountCode(u.id, 10),
        m.redeemCosplayDiscountCode(u.id, 10),
      ]);
      expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
      expect((await saldo()).tickets).toBe(0);
    } finally {
      await db.delete(t.users).where(eq(t.users.id, u.id));
    }
  });
});
