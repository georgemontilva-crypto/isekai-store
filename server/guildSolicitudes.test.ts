import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";

/**
 * Solicitudes al Guild y misiones, del lado del equipo.
 *
 * Con base de datos solo corre si existe TEST_DATABASE_URL (una base de
 * pruebas, NUNCA la de producción). El correo se reemplaza para no enviar nada.
 */
vi.mock("./_core/notification", async importar => {
  const real = await importar<typeof import("./_core/notification")>();
  return { ...real, sendEmail: vi.fn(async () => true), notifyCosplayApproved: vi.fn(async () => true), notifyCosplayRejected: vi.fn(async () => true) };
});
vi.mock("./storage", async importar => ({ ...(await importar<typeof import("./storage")>()), storageDelete: vi.fn(async () => undefined) }));

describe("fecha límite de una misión", () => {
  it("un día vale hasta el final de ese día en Venezuela", async () => {
    const { finDelDiaCaracas } = await import("./db");
    expect(finDelDiaCaracas("2026-12-20").toISOString()).toBe("2026-12-21T03:59:59.000Z");
    // Una fecha con hora se respeta tal cual
    expect(finDelDiaCaracas("2026-12-20T10:00:00Z").toISOString()).toBe("2026-12-20T10:00:00.000Z");
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("solicitudes al Guild (base de datos real)", () => {
  let db: any;
  let m: typeof import("./db");
  let t: typeof import("../drizzle/schema");
  const marca = `sol${Date.now()}`;
  const ids: number[] = [];

  const solicitud = async (extra: Record<string, unknown> = {}) => {
    await db.insert(t.cosplayApplications).values({
      artisticName: `Kira ${marca}`, fullName: "Ana", lastName: marca, age: 22, city: "Maracaibo", country: "Venezuela",
      address: "x", phone: "04141234567", email: `${marca}@prueba.test`, experience: 2, whyIsekai: "porque sí", status: "pending", ...extra,
    } as any);
    const filas = await db.select().from(t.cosplayApplications).where(eq(t.cosplayApplications.lastName, marca));
    const id = filas.at(-1).id as number;
    ids.push(id);
    return id;
  };
  const perfilesDe = (id: number) => db.select().from(t.cosplayers).where(eq(t.cosplayers.applicationId, id));

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    m = await import("./db");
    t = await import("../drizzle/schema");
    db = await m.getDb();
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of ids) {
      await db.delete(t.cosplayers).where(eq(t.cosplayers.applicationId, id));
      await db.delete(t.cosplayApplications).where(eq(t.cosplayApplications.id, id));
    }
    await db.delete(t.orders).where(like(t.orders.notes, `%Kira ${marca}%`));
  });

  it("aprobar dos veces a la vez crea UN solo perfil", async () => {
    const id = await solicitud();
    const r = await Promise.allSettled([
      m.approveCosplayApplication({ applicationId: id, tier: "bronce", totalFollowers: 0 }),
      m.approveCosplayApplication({ applicationId: id, tier: "bronce", totalFollowers: 0 }),
    ]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find(x => x.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/ya fue decidida/);
    expect(await perfilesDe(id)).toHaveLength(1);
  });

  it("una solicitud aprobada no se puede rechazar (no se borran las fotos del perfil)", async () => {
    const id = await solicitud();
    await m.approveCosplayApplication({ applicationId: id, tier: "bronce", totalFollowers: 0 });
    await expect(m.rejectCosplayApplication({ applicationId: id, reason: "no" })).rejects.toThrow(/ya fue decidida/);
    const [s] = await db.select().from(t.cosplayApplications).where(eq(t.cosplayApplications.id, id));
    expect(s.status).toBe("approved");
  });

  it("una rechazada no se puede aprobar después", async () => {
    const id = await solicitud();
    await m.rejectCosplayApplication({ applicationId: id, reason: "faltan fotos" });
    await expect(m.approveCosplayApplication({ applicationId: id, tier: "bronce", totalFollowers: 0 })).rejects.toThrow(/ya fue decidida/);
    expect(await perfilesDe(id)).toHaveLength(0);
  });

  it("dos cosplayers con el mismo nombre artístico tienen usuario y código distintos", async () => {
    const a = await solicitud(), b = await solicitud();
    await m.approveCosplayApplication({ applicationId: a, tier: "bronce", totalFollowers: 0 });
    await m.approveCosplayApplication({ applicationId: b, tier: "bronce", totalFollowers: 0 });
    const [pa] = await perfilesDe(a), [pb] = await perfilesDe(b);
    expect(pa.username).not.toBe(pb.username);
    expect(pb.username).toMatch(new RegExp(`^kira-${marca}`));
    expect(pa.referralCode).not.toBe(pb.referralCode);
  });

  it("la galería guardada como texto llega al perfil como lista", async () => {
    const id = await solicitud({ gallery: ["https://x.test/1.jpg", "https://x.test/2.jpg"] });
    await m.approveCosplayApplication({ applicationId: id, tier: "bronce", totalFollowers: 0 });
    const [p] = await perfilesDe(id);
    const g = typeof p.gallery === "string" ? JSON.parse(p.gallery) : p.gallery;
    expect(g).toEqual(["https://x.test/1.jpg", "https://x.test/2.jpg"]);
  });
});
