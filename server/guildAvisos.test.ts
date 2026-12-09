import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

/**
 * Avisos al cosplayer y motivo de rechazo.
 *
 * El correo se reemplaza por una función que solo anota lo que se envió;
 * todo lo demás corre de verdad. Las pruebas con base de datos solo corren
 * si existe TEST_DATABASE_URL (una base de pruebas, NUNCA la de producción).
 */
const enviados: { para: string; asunto: string; html: string }[] = [];
vi.mock("./_core/notification", async importar => {
  const real = await importar<typeof import("./_core/notification")>();
  return {
    ...real,
    sendEmail: vi.fn(async (para: string, asunto: string, html: string) => { enviados.push({ para, asunto, html }); return true; }),
  };
});

describe("textos de los avisos", () => {
  it("el motivo escrito por el equipo nunca entra como HTML", async () => {
    const a = await import("./guildAvisos");
    const aviso = a.avisoEntregaRechazada({ mision: "Reel <b>", fase: 1, fases: 1, motivo: `<img src=x onerror="alert(1)">` })("Kira");
    expect(aviso.html).not.toContain("<img");
    expect(aviso.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(aviso.html).toContain("Reel &lt;b&gt;");
  });

  it("una fase aprobada dice cuántas faltan", async () => {
    const a = await import("./guildAvisos");
    expect(a.avisoFaseAprobada({ mision: "Saga", fase: 1, fases: 3, aprobadas: 1 })("K").resumen).toContain("faltan 2 fases");
    expect(a.avisoFaseAprobada({ mision: "Saga", fase: 2, fases: 3, aprobadas: 2 })("K").resumen).toContain("falta 1 fase");
  });

  it("sin la app del Guild activa, el enlace va al portal en la web", async () => {
    const a = await import("./guildAvisos");
    expect(a.enlaceGuild("actividades")).toBe("https://www.isekaiworld.co/cosplay/dashboard#actividades");
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("avisos del Guild (base de datos real)", () => {
  let db: any;
  let m: typeof import("./db");
  let t: typeof import("../drizzle/schema");
  let userId = 0, cosplayerId = 0, activityId = 0, faseadaId = 0;
  const marca = `aviso-${Date.now()}`;
  const correo = `${marca}@prueba.test`;

  const entregar = async (actividad: number, fase = 1) => {
    await db.insert(t.cosplaySubmissions).values({ cosplayerId, activityId: actividad, evidenceUrl: "https://instagram.com/p/x", phase: fase, status: "pending" });
    const [s] = await db.select().from(t.cosplaySubmissions).where(eq(t.cosplaySubmissions.cosplayerId, cosplayerId)).orderBy(t.cosplaySubmissions.id);
    const filas = await db.select().from(t.cosplaySubmissions).where(eq(t.cosplaySubmissions.cosplayerId, cosplayerId));
    return (filas.at(-1) ?? s).id as number;
  };
  const esperarCorreo = (asunto: RegExp) => vi.waitFor(() => {
    const c = enviados.find(e => asunto.test(e.asunto));
    if (!c) throw new Error("aún sin correo");
    return c;
  }, { timeout: 3000 });

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    m = await import("./db");
    t = await import("../drizzle/schema");
    db = await m.getDb();
    await (await import("./guildAvisos")).asegurarColumnasGuild();
    await db.insert(t.users).values({ openId: marca, email: correo, name: marca, loginMethod: "email" } as any);
    const [u] = await db.select().from(t.users).where(eq(t.users.openId, marca));
    userId = u.id;
    await db.insert(t.cosplayers).values({ userId, applicationId: 0, artisticName: "Kira <Prueba>", tier: "bronce", username: marca, referralCode: marca.toUpperCase() });
    const [c] = await db.select().from(t.cosplayers).where(eq(t.cosplayers.username, marca));
    cosplayerId = c.id;
    await db.insert(t.cosplayActivities).values({ title: `${marca}-simple`, basePoints: 100, type: "post", phases: 1 } as any);
    await db.insert(t.cosplayActivities).values({ title: `${marca}-fases`, basePoints: 300, type: "post", phases: 2 } as any);
    activityId = (await db.select().from(t.cosplayActivities).where(eq(t.cosplayActivities.title, `${marca}-simple`)))[0].id;
    faseadaId = (await db.select().from(t.cosplayActivities).where(eq(t.cosplayActivities.title, `${marca}-fases`)))[0].id;
  });

  afterAll(async () => {
    if (!db || !cosplayerId) return;
    await db.delete(t.cosplayCashWithdrawals).where(eq(t.cosplayCashWithdrawals.cosplayerId, cosplayerId));
    await db.delete(t.cosplaySubmissions).where(eq(t.cosplaySubmissions.cosplayerId, cosplayerId));
    await db.delete(t.cosplayTicketLedger).where(eq(t.cosplayTicketLedger.cosplayerId, cosplayerId));
    for (const id of [activityId, faseadaId]) await db.delete(t.cosplayActivities).where(eq(t.cosplayActivities.id, id));
    await db.delete(t.cosplayers).where(eq(t.cosplayers.id, cosplayerId));
    await db.delete(t.users).where(eq(t.users.id, userId));
  });

  it("al rechazar, el motivo queda guardado, el cosplayer lo ve y le llega por correo", async () => {
    enviados.length = 0;
    const id = await entregar(activityId);
    await m.evaluateCosplaySubmission({ submissionId: id, pointsAwarded: 0, status: "rejected", motivo: "  El enlace no abre  " });
    const mias = await m.getMyCosplayerSubmissions(userId);
    expect(mias.find(s => s.id === id)?.rejectionReason).toBe("El enlace no abre");
    const c = await esperarCorreo(/necesita cambios/);
    expect(c.para).toBe(correo);
    expect(c.html).toContain("El enlace no abre");
    // El nombre artístico también se escapa
    expect(c.html).toContain("Kira &lt;Prueba&gt;");
  });

  it("al aprobar, el correo dice los tickets acreditados", async () => {
    enviados.length = 0;
    const id = await entregar(activityId);
    await m.evaluateCosplaySubmission({ submissionId: id, pointsAwarded: 100, status: "approved" });
    const c = await esperarCorreo(/Misión aprobada/);
    expect(c.html).toContain("100 tickets");
    const [s] = await db.select().from(t.cosplaySubmissions).where(eq(t.cosplaySubmissions.id, id));
    expect(s.rejectionReason).toBeNull();
  });

  it("aprobar una fase suelta avisa cuántas faltan, sin acreditar tickets", async () => {
    enviados.length = 0;
    const id = await entregar(faseadaId, 1);
    await m.evaluateCosplaySubmission({ submissionId: id, pointsAwarded: 300, status: "approved" });
    const c = await esperarCorreo(/Fase 1 aprobada/);
    expect(c.html).toContain("1 de 2");
  });

  it("un retiro pagado y uno rechazado avisan con la nota del equipo, y el cosplayer la ve", async () => {
    await db.update(t.cosplayers).set({ cashBalance: "50.00" }).where(eq(t.cosplayers.id, cosplayerId));
    await m.requestCashWithdrawal(cosplayerId, 20, "zelle", "kira@zelle.test");
    await m.requestCashWithdrawal(cosplayerId, 10, "zelle", "kira@zelle.test");
    const [r1, r2] = (await m.getCashWithdrawalsOfCosplayer(cosplayerId)).sort((a: any, b: any) => a.id - b.id);

    enviados.length = 0;
    await m.processWithdrawal(r1.id, "completed", "Ref 12345");
    expect((await esperarCorreo(/Te pagamos \$20\.00/)).html).toContain("Ref 12345");

    await m.processWithdrawal(r2.id, "rejected", "El correo de Zelle no existe");
    expect((await esperarCorreo(/no se pudo pagar/)).html).toContain("volvió completo a tu saldo");

    const lista = await m.getCashWithdrawalsOfCosplayer(cosplayerId);
    expect(lista.find((r: any) => r.id === r2.id)?.notes).toBe("El correo de Zelle no existe");
  });
});
