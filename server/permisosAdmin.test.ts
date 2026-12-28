import { afterAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { ajustesDelPanel, appsDeClave, appsDeUsuario, puedeUsarRuta } from "./permisosAdmin";

vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async () => true) }));

const admin = { role: "admin", adminApps: null };
const tienda = { role: "user", adminApps: "tienda" };
const festGuild = { role: "user", adminApps: "fest,guild" };
const cliente = { role: "user", adminApps: null };
const gestor = (adminApps: string) => ({ role: "user", adminApps });
const APPS = ["tienda", "fest", "guild", "web"];
/** Datos internos, privados o de otro módulo: solo el administrador */
const DE_NADIE = [
  "rn_staff", "instagram_access_token", "revenue_reset_at", "koi_visores", "aliados_migrados", "aliado_1_logo", "linkbio_visit_count", "wf_invitado_1_nombre", "wf_invitado_1_rango", "wf_invitado_1_revelado", "wf_raid_recompensa",
  "wf_raid_recordatorio_dia", "wf_raid_recordatorio_reintento", "wf_raid_reinicio_20261122", "wf_raid_premio_texto",
  "bs_rate", "bs_rate_auto", "bs_rate_margin", "store_name", "social_instagram", "instagram_username", "clave_que_aun_no_existe",
];
const fuente = (f: string) => readFileSync(new URL(`../client/src/${f}`, import.meta.url), "utf8");
/** Las claves escritas en un archivo del panel; `${n}` son las tres de cada grupo */
const clavesDe = (texto: string) => [...texto.matchAll(/key: ["`]([^"`]+)["`]/g)].flatMap(m => (m[1].includes("${n}") ? [1, 2, 3].map(n => m[1].replace("${n}", String(n))) : [m[1]]));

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

  it("un ajuste que nadie asignó a una app es solo del administrador", () => {
    const todas = gestor(APPS.join(","));
    for (const k of [...DE_NADIE, "", " faq_image", "faq_image ", "FAQ_IMAGE", "RN_STAFF", "hero_slide_4_title", "hero_slide_1_image_x", "showcase_", "constructor", "__proto__"]) {
      expect(appsDeClave(k), k).toEqual([]);
      expect(puedeUsarRuta(todas, "settings.upsert", { key: k, value: "x" }), k).toBe(false);
      expect(puedeUsarRuta(admin, "settings.upsert", { key: k, value: "x" }), k).toBe(true);
    }
    for (const raro of [undefined, null, {}, { key: null }, { key: ["rn_staff"] }]) expect(puedeUsarRuta(todas, "settings.upsert", raro)).toBe(false);
  });

  it("cada campo del panel lo guarda su app y ninguna otra", () => {
    const ajustes = fuente("admin/Ajustes.tsx"), trozo = (de: string, a?: string) => ajustes.slice(ajustes.indexOf(de), a ? ajustes.indexOf(a) : undefined);
    const campos: Record<string, string[]> = {
      web: [...clavesDe(fuente("components/admin/ImageSlots.tsx")), ...clavesDe(fuente("admin/Web.tsx"))],
      tienda: clavesDe(trozo("export function AjustesTienda", "export function AjustesGuild")),
      guild: clavesDe(trozo("export function AjustesGuild")),
      fest: clavesDe(fuente("components/admin/TarjetaDemoLevelPass.tsx")),
      nadie: [...clavesDe(trozo("export function AjustesGenerales", "/** La portada de /tienda")), ...clavesDe(fuente("admin/TasaDelDia.tsx"))],
    };
    expect(Object.fromEntries(Object.entries(campos).map(([a, l]) => [a, new Set(l).size]))).toEqual({ web: 61, tienda: 26, guild: 1, fest: 1, nadie: 16 });
    for (const [app, claves] of Object.entries(campos)) for (const k of claves) {
      expect(APPS.filter(a => puedeUsarRuta(gestor(a), "settings.upsert", { key: k, value: "x" })), k).toEqual(app === "nadie" ? [] : [app]);
    }
  });

  it("un gestor ve en el panel solo los ajustes de sus apps", () => {
    const todos = Object.fromEntries([...DE_NADIE, "faq_image", "hero_slide_1_title", "lp_demo", "cosplay_kit_product_id", "giftcard_template"].map(k => [k, "x"]));
    expect(ajustesDelPanel(admin, todos)).toEqual(todos);
    expect(ajustesDelPanel(gestor("web"), todos)).toEqual({ faq_image: "x", giftcard_template: "x" });
    expect(ajustesDelPanel(tienda, todos)).toEqual({ hero_slide_1_title: "x", giftcard_template: "x" });   // la usa en sus tarjetas, no la cambia
    expect(ajustesDelPanel(festGuild, todos)).toEqual({ lp_demo: "x", cosplay_kit_product_id: "x" });
    for (const u of [cliente, null, undefined]) expect(ajustesDelPanel(u, todos)).toEqual({});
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

  it("un gestor no lee ni cambia los ajustes de otros, ni se da acceso con ellos", async () => {
    const { getDb, upsertSetting } = await import("./db");
    const { sql } = await import("drizzle-orm");
    const db = await getDb();
    const leer = async (k: string) => { const [[f]] = await db!.execute(sql`SELECT value FROM siteSettings WHERE \`key\` = ${k}`) as any; return f ? (f.value as string) : null; };
    const claves = [...DE_NADIE, "faq_image", "hero_slide_1_title", "lp_demo", "cosplay_kit_product_id"];
    for (const k of claves) { restaurar.push([k, await leer(k)]); await upsertSetting(k, k === "rn_staff" ? "[]" : `antes-${marca}`); }
    const propia: Record<string, string> = { web: "faq_image", tienda: "hero_slide_1_title", fest: "lp_demo", guild: "cosplay_kit_product_id" };
    for (const [i, app] of APPS.entries()) {
      const correo = `${app}@${marca}.test`, g = caller({ id: 999010 + i, role: "user", adminApps: app, email: correo, openId: app });
      await expect(g.prensa.lista(), app).rejects.toThrow(/no tiene acceso/);
      for (const k of claves.filter(x => x !== propia[app])) await expect(g.settings.upsert({ key: k, value: k === "rn_staff" ? JSON.stringify([{ email: correo, nombre: "x" }]) : "cambiado" }), `${app} ${k}`).rejects.toThrow(/No tienes permiso/);
      expect(await g.prensa.miAcceso(), app).toEqual({ puede: false, esAdmin: false });
      await expect(g.prensa.lista(), app).rejects.toThrow(/no tiene acceso/);
      const ve = await g.settings.getAdmin();
      expect(claves.filter(k => k in ve), app).toEqual([propia[app]]);
      await g.settings.upsert({ key: propia[app], value: "suyo" });   // lo de su app lo sigue cambiando
      expect(await leer(propia[app])).toBe("suyo");
    }
    for (const k of DE_NADIE) expect(await leer(k), k).toBe(k === "rn_staff" ? "[]" : `antes-${marca}`);
    const a = caller({ id: 1, role: "admin", email: `admin@${marca}.test`, openId: "a" }), todo = await a.settings.getAdmin();
    for (const k of claves) expect(k in todo, k).toBe(true);
    const calle = await caller(null as any).settings.getAll();
    expect(claves.filter(k => k in calle).sort()).toEqual(["bs_rate", "faq_image", "hero_slide_1_title", "instagram_username", "lp_demo", "social_instagram", "store_name", "wf_invitado_1_revelado"]);
    expect(calle.wf_invitado_1_revelado).toBe("0");   // solo dice que sigue oculto
    await a.settings.upsert({ key: "koi_visores", value: "" });
    expect(await leer("koi_visores")).toBe("");
    const sinSesion = caller(null as any), c = caller({ id: 999020, role: "user", adminApps: null, email: `c@${marca}.test`, openId: "c" });
    for (const u of [sinSesion, c]) { await expect(u.settings.getAdmin()).rejects.toThrow(); await expect(u.settings.upsert({ key: "faq_image", value: "x" })).rejects.toThrow(); }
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
