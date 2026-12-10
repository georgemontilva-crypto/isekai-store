import { afterAll, describe, expect, it, vi } from "vitest";
import { appsDeClave, appsDeUsuario, puedeUsarRuta } from "./permisosAdmin";

vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async () => true) }));

const admin = { role: "admin", adminApps: null };
const tienda = { role: "user", adminApps: "tienda" };
const festGuild = { role: "user", adminApps: "fest,guild" };
const cliente = { role: "user", adminApps: null };

describe("permisos del panel por app", () => {
  it("el administrador puede todo; un cliente, nada", () => {
    expect(appsDeUsuario(admin)).toEqual(["tienda", "fest", "guild", "web"]);
    for (const r of ["orders.adminList", "users.setApps", "tasa.actualizarAhora", "grupoNuevo.algo"]) {
      expect(puedeUsarRuta(admin, r)).toBe(true);
      expect(puedeUsarRuta(cliente, r)).toBe(false);
    }
  });

  it("un gestor solo usa las rutas de sus apps", () => {
    expect(appsDeUsuario({ role: "user", adminApps: "tienda, web ,inventada" })).toEqual(["tienda", "web"]);
    expect(puedeUsarRuta(tienda, "orders.adminList")).toBe(true);
    expect(puedeUsarRuta(tienda, "encargos.registrarPago")).toBe(true);
    expect(puedeUsarRuta(tienda, "tickets.eventos")).toBe(false);
    expect(puedeUsarRuta(tienda, "cosplay.processWithdrawal")).toBe(false);
    expect(puedeUsarRuta(festGuild, "tickets.eventos")).toBe(true);
    expect(puedeUsarRuta(festGuild, "cosplay.processWithdrawal")).toBe(true);
    expect(puedeUsarRuta(festGuild, "orders.adminList")).toBe(false);
  });

  it("nadie más que el administrador toca personas, tasa ni grupos sin app", () => {
    for (const u of [tienda, festGuild]) {
      expect(puedeUsarRuta(u, "users.list")).toBe(false);
      expect(puedeUsarRuta(u, "users.setApps")).toBe(false);
      expect(puedeUsarRuta(u, "users.updateRole")).toBe(false);
      expect(puedeUsarRuta(u, "tasa.actualizarAhora")).toBe(false);
      expect(puedeUsarRuta(u, "grupoNuevo.algo")).toBe(false);
    }
  });

  it("rutas compartidas entre apps", () => {
    expect(puedeUsarRuta(festGuild, "products.uploadImage")).toBe(true); // imágenes de patrocinantes
    expect(puedeUsarRuta(festGuild, "products.update")).toBe(false);
    expect(puedeUsarRuta(tienda, "cosplay.getAllCosplayers")).toBe(true); // referido del pedido manual
    expect(puedeUsarRuta(tienda, "users.searchByEmail")).toBe(true);
    expect(puedeUsarRuta({ role: "user", adminApps: "web" }, "users.searchByEmail")).toBe(false);
  });

  it("los ajustes se cambian según la app de cada clave", () => {
    expect(appsDeClave("hero_slide_2_title")).toEqual(["tienda"]);
    expect(appsDeClave("cosplay_kit_product_id")).toEqual(["guild"]);
    expect(appsDeClave("lp_demo")).toEqual(["fest"]);
    expect(appsDeClave("hero_slide_2_image")).toEqual(["web"]);
    expect(appsDeClave("bs_rate")).toEqual([]);
    expect(appsDeClave("social_instagram")).toEqual([]);
    const up = (u: typeof tienda, key: string) => puedeUsarRuta(u, "settings.upsert", { key, value: "x" });
    expect(up(tienda, "showcase_1_title")).toBe(true);
    expect(up(tienda, "store_name")).toBe(false);
    expect(up(tienda, "bs_rate")).toBe(false);
    expect(up(tienda, "favicon_url")).toBe(false);
    expect(up({ role: "user", adminApps: "web" }, "favicon_url")).toBe(true);
    expect(up(festGuild, "lp_demo")).toBe(true);
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("permisos y aliados (base de datos real)", () => {
  const marca = `per${Date.now()}`;
  const restaurar: [string, string | null][] = [];
  let caller: (u: object) => any;

  afterAll(async () => {
    const { getDb, upsertSetting } = await import("./db");
    const db = await getDb();
    const { sql } = await import("drizzle-orm");
    await db!.execute(sql`DELETE FROM patrocinantes WHERE nombre LIKE ${`%${marca}%`}`);
    await db!.execute(sql`DELETE FROM users WHERE email LIKE ${`%${marca}%`}`);
    for (const [k, v] of restaurar) {
      if (v === null) await db!.execute(sql`DELETE FROM siteSettings WHERE \`key\` = ${k}`);
      else await upsertSetting(k, v);
    }
  });

  it("el servidor frena a un gestor fuera de sus apps", async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    const { appRouter } = await import("./routers");
    caller = (user: object) => appRouter.createCaller({ req: { headers: {}, socket: {} } as any, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user } as any);
    const g = caller({ id: 999001, role: "user", adminApps: "tienda", email: `g@${marca}.test`, openId: "g" });
    await expect(g.orders.resumenPendientes()).resolves.toHaveProperty("encargos");
    await expect(g.tickets.eventos()).rejects.toThrow(/No tienes permiso/);
    await expect(g.users.list({ role: "all" })).rejects.toThrow(/No tienes permiso/);
    await expect(g.settings.upsert({ key: "store_name", value: "Hackeado" })).rejects.toThrow(/No tienes permiso/);
    const c = caller({ id: 999002, role: "user", adminApps: null, email: `c@${marca}.test`, openId: "c" });
    await expect(c.orders.resumenPendientes()).rejects.toThrow(/No tienes permiso/);
  });

  it("el administrador da apps a una persona y el gestor entra a la app de Admin", async () => {
    const { getDb } = await import("./db");
    const { sql } = await import("drizzle-orm");
    const db = await getDb();
    await db!.execute(sql`INSERT INTO users (openId, email, name, role) VALUES (${`o-${marca}`}, ${`ana@${marca}.test`}, 'Ana', 'user')`);
    const [[u]] = await db!.execute(sql`SELECT id FROM users WHERE email = ${`ana@${marca}.test`}`) as any;
    const a = caller({ id: 1, role: "admin", email: `admin@${marca}.test`, openId: "a" });
    const { correoTieneAcceso } = await import("./accesoApp");
    expect(await correoTieneAcceso(`ana@${marca}.test`, "admin")).toBe(false);
    await a.users.setApps({ userId: u.id, apps: ["fest", "web"] });
    const equipo = await a.users.list({ role: "equipo", search: marca });
    expect(equipo.map((x: any) => [x.email, x.adminApps])).toEqual([[`ana@${marca}.test`, "fest,web"]]);
    expect(await correoTieneAcceso(`ana@${marca}.test`, "admin")).toBe(true);
    // Una gestora no puede darse más permisos
    const ana = caller({ id: u.id, role: "user", adminApps: "fest,web", email: `ana@${marca}.test`, openId: `o-${marca}` });
    await expect(ana.users.setApps({ userId: u.id, apps: ["tienda", "fest", "guild", "web"] })).rejects.toThrow(/No tienes permiso/);
    await a.users.setApps({ userId: u.id, apps: [] });
    expect(await correoTieneAcceso(`ana@${marca}.test`, "admin")).toBe(false);
  });

  it("los aliados de la tienda pasan una sola vez a patrocinantes con «Mostrar en la tienda»", async () => {
    const { getDb, upsertSetting } = await import("./db");
    const { sql } = await import("drizzle-orm");
    const db = await getDb();
    const leer = async (k: string) => { const [[f]] = await db!.execute(sql`SELECT value FROM siteSettings WHERE \`key\` = ${k}`) as any; return f ? (f.value as string) : null; };
    for (const k of ["aliados_migrados", "aliado_7_logo", "aliado_7_nombre", "aliado_7_url"]) restaurar.push([k, await leer(k)]);
    await upsertSetting("aliado_7_logo", "https://cdn.test/logo.png");
    await upsertSetting("aliado_7_nombre", `Marca ${marca}`);
    await upsertSetting("aliado_7_url", "https://marca.test");
    await upsertSetting("aliados_migrados", "false");
    const p = await import("./patrocinantes");
    await p.asegurarColumnasPatrocinantes();
    await p.importarAliadosTienda(); // la segunda vez no duplica
    const [filas] = await db!.execute(sql`SELECT activo, enTienda, enlace FROM patrocinantes WHERE nombre = ${`Marca ${marca}`}`) as any;
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ activo: 0, enTienda: 1, enlace: "https://marca.test" });
    expect((await p.aliadosTienda()).find(x => x.nombre === `Marca ${marca}`)).toMatchObject({ logo: "https://cdn.test/logo.png", enlace: "https://marca.test" });
    expect((await p.listarPublicos()).some((x: any) => x.nombre === `Marca ${marca}`)).toBe(false); // oculta en el Fest
    expect(await leer("aliados_migrados")).toBe("true");
  });
});
