import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

/**
 * Campana del panel: un aviso se marca leído solo cuando se abre, de uno en uno, sin tocar los demás.
 * Solo corre con TEST_DATABASE_URL (base local descartable).
 */
const push = vi.hoisted(() => ({ urls: [] as string[] }));
vi.mock("./push", async importar => ({ ...(await importar<any>()), enviarPushAdmins: vi.fn(async (d: { url: string }) => { push.urls.push(d.url); }) }));

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;

describe.skipIf(!URL_PRUEBAS)("campana del panel (base de datos real)", () => {
  const marca = `aviso${Date.now()}`;
  let db: any; let d: typeof import("./db"); let router: typeof import("./routers")["appRouter"];
  const filas = async (q: any) => ((await db.execute(q)) as any)[0] as any[];
  const quien = (user: object | null) => router.createCaller({ req: { headers: {}, socket: {} } as any, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user } as any) as any;
  const adminA = () => quien({ id: 900101, role: "admin", adminApps: null, email: `a@${marca}.test`, openId: "a" });
  const adminB = () => quien({ id: 900102, role: "admin", adminApps: null, email: `b@${marca}.test`, openId: "b" });
  const gestora = () => quien({ id: 900103, role: "user", adminApps: "web", email: `g@${marca}.test`, openId: "g" });
  const cliente = () => quien({ id: 900104, role: "user", adminApps: null, email: `c@${marca}.test`, openId: "c" });
  const anonimo = () => quien(null);
  const ids = async () => (await filas(sql`SELECT id, \`read\` AS r FROM adminNotifications WHERE title LIKE ${`${marca}%`} ORDER BY id`)).map(f => ({ id: Number(f.id), leido: Boolean(f.r) }));
  const nuevo = async (n: string, leido = false, hace = 0) => {
    await db.execute(sql`INSERT INTO adminNotifications (type, title, body, \`read\`, createdAt) VALUES ('new_order', ${`${marca} ${n}`}, 'cuerpo sintético', ${leido ? 1 : 0}, DATE_SUB(NOW(), INTERVAL ${hace} MINUTE))`);
    return Number((await filas(sql`SELECT MAX(id) AS id FROM adminNotifications WHERE title = ${`${marca} ${n}`}`))[0].id);
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    d = await import("./db");
    db = await d.getDb();
    router = (await import("./routers")).appRouter;
  });
  afterAll(async () => { if (db) await db.execute(sql`DELETE FROM adminNotifications WHERE title LIKE ${`${marca}%`}`); });

  it("abrir la lista no marca nada; abrir un aviso marca solo ese, y repetirlo no cambia nada", async () => {
    const [x, y, z] = [await nuevo("x"), await nuevo("y"), await nuevo("z")];
    const lista = await adminA().notifications.getAll();
    expect(lista.map((n: any) => n.id)).toEqual(expect.arrayContaining([x, y, z]));
    expect((await ids()).every(n => !n.leido)).toBe(true); // ver la lista no lee
    expect(await adminA().notifications.markRead({ id: y })).toEqual({ marcado: true });
    expect(await ids()).toEqual([{ id: x, leido: false }, { id: y, leido: true }, { id: z, leido: false }]);
    expect(await adminA().notifications.markRead({ id: y })).toEqual({ marcado: false }); // idempotente
    expect(await adminA().notifications.markRead({ id: 2_000_000_000 })).toEqual({ marcado: false }); // no existe: nada
    expect(await ids()).toEqual([{ id: x, leido: false }, { id: y, leido: true }, { id: z, leido: false }]);
  });

  it("el número es el de la base y coincide para todo el equipo (la campana es compartida)", async () => {
    const real = Number((await filas(sql`SELECT COUNT(*) AS n FROM adminNotifications WHERE \`read\` = 0`))[0].n);
    const [a, b, g] = await Promise.all([adminA().notifications.unreadCount(), adminB().notifications.unreadCount(), gestora().notifications.unreadCount()]);
    expect([a, b, g]).toEqual([real, real, real]);
    const w = await nuevo("w");
    await gestora().notifications.markRead({ id: w }); // un gestor también abre avisos, como hasta ahora
    expect((await ids()).find(n => n.id === w)?.leido).toBe(true);
  });

  it("dos toques a la vez sobre el mismo aviso: lo marca una sola llamada; otro aviso nuevo sigue sin leer", async () => {
    const v = await nuevo("v");
    const r = await Promise.all(Array.from({ length: 6 }, () => adminA().notifications.markRead({ id: v })));
    expect(r.filter((x: any) => x.marcado)).toHaveLength(1);
    const nuevo2 = await nuevo("llega-mientras");
    expect((await ids()).find(n => n.id === nuevo2)?.leido).toBe(false);
  });

  it("todo aviso que cuenta el número aparece en la lista, aunque haya más de 50 más recientes", async () => {
    const viejo = await nuevo("viejo-sin-leer", false, 600);
    for (let i = 0; i < 55; i++) await nuevo(`reciente-${i}`, true, i);
    const lista = await adminA().notifications.getAll();
    const enLista = new Set(lista.map((n: any) => n.id));
    // Los 200 sin leer más recientes están siempre; si hay 200 o menos sin leer, están todos (incluido el viejo).
    // Si hay más, los siguientes entran a la lista a medida que se abren: ninguno queda contado y sin forma de abrirse
    const sinLeer = (await filas(sql`SELECT id FROM adminNotifications WHERE \`read\` = 0 ORDER BY createdAt DESC, id DESC`)).map(f => Number(f.id));
    expect(sinLeer.slice(0, 200).every(id => enLista.has(id))).toBe(true);
    if (sinLeer.length <= 200) expect(enLista.has(viejo)).toBe(true);
    else expect(sinLeer.indexOf(viejo)).toBeGreaterThanOrEqual(200);
    const fechas = lista.map((n: any) => new Date(n.createdAt).getTime());
    expect([...fechas].sort((p, q) => q - p)).toEqual(fechas); // de lo más nuevo a lo más viejo
  });

  it("sin permiso no se lee ni se marca; datos inválidos se rechazan", async () => {
    const u = await nuevo("u");
    for (const llamada of [() => cliente().notifications.markRead({ id: u }), () => cliente().notifications.unreadCount(), () => cliente().notifications.getAll()])
      await expect(llamada()).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const llamada of [() => anonimo().notifications.markRead({ id: u }), () => anonimo().notifications.unreadCount()])
      await expect(llamada()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    for (const id of [0, -3, 1.5]) await expect(adminA().notifications.markRead({ id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await ids()).find(n => n.id === u)?.leido).toBe(false);
  });

  it("la notificación del teléfono lleva el aviso para marcarlo al abrirla", async () => {
    push.urls.length = 0;
    await d.insertAdminNotification({ type: "new_user", title: `${marca} push`, body: "cuerpo sintético" });
    await new Promise(r => setTimeout(r, 50));
    const id = Number((await filas(sql`SELECT id FROM adminNotifications WHERE title = ${`${marca} push`}`))[0].id);
    expect(push.urls).toContain(`/admin?aviso=${id}`);
  });

  it("el aviso del enlace se pide por su id, con el mismo permiso, y pedirlo no lo marca", async () => {
    const [x, y] = [await nuevo("enlace x"), await nuevo("enlace y")];
    const [solo] = await adminA().notifications.getAll({ id: x });
    expect(await adminA().notifications.getAll({ id: x })).toHaveLength(1);
    expect(solo).toMatchObject({ id: x, title: `${marca} enlace x`, body: "cuerpo sintético", read: false });
    expect((await gestora().notifications.getAll({ id: y }))[0].id).toBe(y); // quien ya veía la campana
    expect(await adminA().notifications.getAll({ id: 2_000_000_000 })).toEqual([]);
    expect((await ids()).filter(n => [x, y].includes(n.id)).every(n => !n.leido)).toBe(true);
    for (const [c, code] of [[cliente(), "FORBIDDEN"], [anonimo(), "UNAUTHORIZED"]] as const) await expect(c.notifications.getAll({ id: x })).rejects.toMatchObject({ code });
    for (const malo of [0, -1, 1.5, "1" as any]) await expect(adminA().notifications.getAll({ id: malo })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // Sin id, la lista de siempre
    expect((await adminB().notifications.getAll()).map((n: any) => n.id)).toEqual(expect.arrayContaining([x, y]));
    // Presentado y marcado: solo ese; el otro sigue
    expect(await adminA().notifications.markRead({ id: x })).toEqual({ marcado: true });
    expect((await ids()).filter(n => [x, y].includes(n.id))).toEqual([{ id: x, leido: true }, { id: y, leido: false }]);
  });
});
