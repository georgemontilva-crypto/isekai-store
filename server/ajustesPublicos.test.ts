/** Lo que la web entrega a cualquiera: solo lo que dibuja, y solo cuando toca */
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { ajustesPublicos } from "./ajustesPublicos";

const no = async () => false, si = async () => true;
const cliente = (f: string) => readFileSync(new URL(`../client/src/${f}`, import.meta.url), "utf8");
const inv = (n: number, revelado?: string, nombre = `Secreto ${n}`) => ({ [`wf_invitado_${n}_nombre`]: nombre, [`wf_invitado_${n}_rango`]: "S", [`wf_invitado_${n}_foto`]: `https://cdn.test/secreto-${n}.png`, ...(revelado === undefined ? {} : { [`wf_invitado_${n}_revelado`]: revelado }) });
const VALORES = [undefined, "", "0", "1", " 1 ", "true", "TRUE", "si", "yes", "on", "2", "01", "false", "null", "1,0"];

describe("invitados", () => {
  const deN = (r: Record<string, string>, n: number) => Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith(`wf_invitado_${n}_`)));
  it("en los tres lugares, lo del panel sale solo con la marca en 1", async () => {
    for (const n of [1, 2, 3]) for (const m of VALORES) {
      const r = await ajustesPublicos(inv(n, m), no), marca = (m ?? "").trim();
      expect(deN(r, n), `${n} ${m}`).toEqual(marca === "1" ? { ...inv(n, "1") } : marca === "" ? {} : { [`wf_invitado_${n}_revelado`]: "0" });
      expect(JSON.stringify(r).includes("ecreto"), `${n} ${m}`).toBe(marca === "1");
    }
  });
  it("y con un nombre de verdad: sin él no sale ni la foto", async () => {
    for (const n of [1, 2, 3]) for (const nombre of ["", "  ", "?", "—", "...", "\u200b"]) expect(await ajustesPublicos(inv(n, "1", nombre), no), `${n} ${nombre}`).toEqual({});
    for (const nombre of ["Ñ", "李", "2B"]) expect((await ajustesPublicos(inv(2, "1", nombre), no)).wf_invitado_2_nombre).toBe(nombre);
  });
  it("un lugar no arrastra a los otros, y sin nada en el panel no se envía nada", async () => {
    expect(await ajustesPublicos({}, no)).toEqual({});
    const r = await ajustesPublicos({ ...inv(1), ...inv(2, "1"), ...inv(3, "false") }, no);
    expect(r).toEqual({ ...inv(2, "1"), wf_invitado_3_revelado: "0" });
  });
  it("los dos ya presentados siguen en la portada con sus datos fijos, sin nada del panel", () => {
    const fijos = [...cliente("pages/HomeEvento.tsx").split("const ANUNCIADOS")[1].split("\n};")[0].matchAll(/^  (\d+): \{ nombre: "([^"]+)", rango: "([^"]+)", foto: "([^"]+)"/gm)].map(m => m.slice(1, 5));
    expect(fijos).toEqual([["2", "Prince De Guzman", "S", "/invitados/prince-de-guzman-foto.webp"], ["3", "Lorraine", "S", "/invitados/lorraine-foto.webp"]]);
    for (const [, , , foto] of fijos) expect(readFileSync(new URL(`../client/public${foto}`, import.meta.url)).length).toBeGreaterThan(1000);
  });
  it("uno que la portada no tiene no sale nunca", async () => {
    expect(JSON.stringify(await ajustesPublicos({ ...inv(4, "1"), ...inv(0, "1"), wf_invitado_1_foto_vieja: "secreto", wf_invitado_1_nota: "secreto" }, si))).not.toContain("ecreto");
  });
});

describe("recompensas", () => {
  const todos = { wf_raid_recompensa: "Secreto", wf_raid_recompensa_en: "Secreto", wf_raid_recompensa_img: "https://cdn.test/secreto.png", wf_premio_image: "https://cdn.test/secreto-2.png" };
  it("la del raid sale cuando cae el jefe, y si no se sabe, no sale", async () => {
    for (const f of [no, async () => { throw new Error("sin base"); }]) expect(JSON.stringify(await ajustesPublicos(todos, f))).not.toContain("ecreto");
    expect(Object.keys(await ajustesPublicos(todos, si)).filter(k => k.startsWith("wf_raid")).sort()).toEqual(["wf_raid_recompensa", "wf_raid_recompensa_en", "wf_raid_recompensa_img"]);
  });
  it("sin recompensa cargada no se pregunta por el jefe", async () => {
    const f = vi.fn(si); await ajustesPublicos({ store_name: "x", wf_raid_recompensa: "" }, f);
    expect(f).not.toHaveBeenCalled();
  });
  it("la pieza del rango S no sale ni con el jefe derrotado", async () => { expect(await ajustesPublicos(todos, si)).not.toHaveProperty("wf_premio_image"); });
});

describe("la lista es la de lo que se dibuja", () => {
  it("ni falta un ajuste que una página lee, ni sobra uno que ninguna lee", async () => {
    const raiz = new URL("../client/src/", import.meta.url), usadas = new Set(["social_facebook", "social_twitter", "social_instagram", "social_youtube"]);   // estos se leen con una variable
    for (const f of readdirSync(raiz, { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(f) || /^(admin|components\/admin)\//.test(f)) continue;
      const t = cliente(f);
      if (!t.includes("settings.getAll")) continue;
      for (const m of t.matchAll(/(?:\b(?:settings|siteSettings|ajustes|ajustesGuild)(?: as any\))?\?\.\[|\bs\()(["'`])([a-zA-Z0-9_${}]+)\1[\])]/g)) {
        for (const n of !m[2].includes("${") ? [0] : m[2].startsWith("nosotros_gallery") ? [1, 2, 3, 4, 5] : [1, 2, 3]) usadas.add(m[2].replace(/\$\{\w+\}/, String(n)));
      }
    }
    const fuente = ["ImageSlots.tsx", "MediaLibrary.tsx"].map(f => cliente(`components/admin/${f}`)).join("") + cliente("admin/Ajustes.tsx") + cliente("admin/TasaDelDia.tsx") + cliente("admin/Web.tsx");
    const panel = [...fuente.matchAll(/key: ["`]([^"`]+)["`]/g)].flatMap(m => (m[1].includes("${n}") ? [1, 2, 3].map(n => m[1].replace("${n}", String(n))) : [m[1]]));
    const internas = ["rn_staff", "instagram_access_token", "revenue_reset_at", "koi_visores", "aliados_migrados", "aliado_1_logo", "linkbio_visit_count", "wf_raid_recordatorio_dia", "wf_raid_recordatorio_reintento", "wf_raid_reinicio_20261122", "wf_raid_premio_texto", "stands_whatsapp", "cosplay_kit_product_id", "clave_nueva", "constructor", "RN_STAFF"];
    const todos = Object.fromEntries([...usadas, ...panel, ...internas].map(k => [k, k.endsWith("_revelado") ? "1" : "x"]));
    const salen = Object.keys(await ajustesPublicos(todos, si)).sort();
    expect(salen).toEqual([...usadas].filter(k => k !== "wf_premio_image").sort());   // esa no se publica a propósito
    expect(salen.length).toBeGreaterThan(80);
    for (const k of ["email_logo_url", "pwa_icon_url", "giftcard_template", "brand_story_image", "product_sidebar_banner_image", "cosplay_apply_banner", "wf_intro_bg", "wf_slide_1_image", "bs_rate_margin", "bs_rate_auto", "bs_rate_source"]) expect(salen, k).not.toContain(k);
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("por la ruta pública (base de datos)", () => {
  const CLAVES = [...[1, 2, 3].flatMap(n => ["nombre", "rango", "foto", "revelado"].map(c => `wf_invitado_${n}_${c}`)), "wf_raid_recompensa", "wf_raid_recompensa_img", "wf_premio_image"];
  let db: any, router: any, raid = 0, antes: any[] = [], activos: number[] = [];
  const como = (user: any) => router.createCaller({ user, req: { headers: {}, socket: {} }, res: { setHeader() {}, cookie() {}, clearCookie() {} } } as any);
  const gestor = (adminApps: string | null) => como({ id: 999100, role: "user", adminApps, email: "g@publicos.test", openId: "g" });
  const poner = async (d: Record<string, string>) => { const { upsertSetting } = await import("./db"); await db.execute(sql`DELETE FROM siteSettings WHERE \`key\` LIKE 'wf\\_%'`); for (const [k, v] of Object.entries(d)) await upsertSetting(k, v); };
  const filas = async (q: any) => ((await db.execute(q)) as any)[0] as any[];
  beforeAll(async () => {
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb(); router = (await import("./routers")).appRouter;
    antes = await filas(sql`SELECT \`key\` AS k, value AS v FROM siteSettings WHERE \`key\` LIKE 'wf\\_%'`);
    activos = (await filas(sql`SELECT id FROM wfRaid WHERE activo = 1`)).map(x => Number(x.id));
    await db.execute(sql`UPDATE wfRaid SET activo = 0`);
    await db.execute(sql`INSERT INTO wfRaid (nombre, vidaMax, danio, activo) VALUES ('Prueba publicos', 1000, 0, 1)`);
    raid = Number((await filas(sql`SELECT MAX(id) AS id FROM wfRaid`))[0].id);
  });
  afterAll(async () => {
    if (!db) return;
    await poner(Object.fromEntries(antes.map(x => [x.k, x.v ?? ""])));
    await db.execute(sql`DELETE FROM wfRaid WHERE id = ${raid}`);
    for (const id of activos) await db.execute(sql`UPDATE wfRaid SET activo = 1 WHERE id = ${id}`);
  });

  it("nadie recibe a un invitado oculto; en el panel solo lo ven quien lo edita y el administrador", async () => {
    for (const m of [undefined, "", "0", "false"]) {
      await poner({ ...inv(1, m), ...inv(2, m), ...inv(3, m) });
      for (const u of [null, { id: 1, role: "user", adminApps: null }, ...["tienda", "fest", "guild", "web"].map(adminApps => ({ id: 2, role: "user", adminApps })), { id: 3, role: "admin" }]) expect(JSON.stringify(await como(u).settings.getAll()), JSON.stringify(u)).not.toContain("ecreto");
      for (const a of ["tienda", "fest", "guild"]) expect(JSON.stringify(await gestor(a).settings.getAdmin()), a).not.toContain("ecreto");
    }
    const web = await gestor("web").settings.getAdmin();
    expect([web.wf_invitado_1_foto, web.wf_invitado_1_nombre]).toEqual(["https://cdn.test/secreto-1.png", undefined]);   // pone la foto; el nombre y la marca, solo el administrador
    for (const k of ["wf_invitado_1_nombre", "wf_invitado_1_revelado"]) await expect(gestor("web").settings.upsert({ key: k, value: "1" })).rejects.toThrow(/No tienes permiso/);
    const admin = como({ id: 3, role: "admin", email: "a@publicos.test", openId: "a" });
    expect((await admin.settings.getAdmin()).wf_invitado_1_nombre).toBe("Secreto 1");
    await admin.settings.upsert({ key: "wf_invitado_1_revelado", value: "1" });
    expect(await como(null).settings.getAll()).toMatchObject({ wf_invitado_1_nombre: "Secreto 1", wf_invitado_1_foto: "https://cdn.test/secreto-1.png", wf_invitado_2_revelado: "0", wf_invitado_3_revelado: "0" });
    await admin.settings.upsert({ key: "wf_invitado_1_revelado", value: "0" });   // y se puede volver a ocultar
    expect(JSON.stringify(await como(null).settings.getAll())).not.toContain("ecreto");
  });
  it("la recompensa del raid llega al caer el jefe de ahora, y se esconde con uno nuevo o sin ninguno", async () => {
    await poner({ wf_raid_recompensa: "Secreto", wf_raid_recompensa_img: "https://cdn.test/secreto.png", wf_premio_image: "https://cdn.test/secreto-2.png" });
    const ve = async () => Object.keys(await como(null).settings.getAll()).filter(k => /recompensa|premio/.test(k)).sort();
    expect(await ve()).toEqual([]);
    await db.execute(sql`UPDATE wfRaid SET danio = 999 WHERE id = ${raid}`); expect(await ve()).toEqual([]);
    await db.execute(sql`UPDATE wfRaid SET danio = 1000 WHERE id = ${raid}`); expect(await ve()).toEqual(["wf_raid_recompensa", "wf_raid_recompensa_img"]);
    await db.execute(sql`UPDATE wfRaid SET activo = 0 WHERE id = ${raid}`); expect(await ve()).toEqual([]);
    await db.execute(sql`UPDATE wfRaid SET activo = 1, danio = 0 WHERE id = ${raid}`); expect(await ve()).toEqual([]);
  });
  it("ninguna de estas claves queda abierta a otro gestor", async () => {
    for (const k of CLAVES) for (const a of ["tienda", "fest", "guild"]) await expect(gestor(a).settings.upsert({ key: k, value: "x" }), `${a} ${k}`).rejects.toThrow(/No tienes permiso/);
  });
});
