/** Rutas armadas con slugs antiguos, y el sitemap.xml que de verdad responde cada dirección */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import express from "express";
import http from "http";
import sanitizeHtml from "sanitize-html";
import { parametroSeguro, rutaDeArticulo, segmentoSeguro, slugDeRuta } from "@shared/rutas";

const apps = vi.hoisted(() => ({ tiendaActiva: false, tienda: "https://tienda.isekaiworld.co" }));
vi.mock("./_core/apps", async original => ({ ...(await original<typeof import("./_core/apps")>()), appActiva: (a: string) => a === "tienda" && apps.tiendaActiva, direccionDeApp: () => apps.tienda }));

const MARCA = '<x:script xmlns:x="http://www.w3.org/1999/xhtml">alert(1)</x:script>';
/** Raros, pero con una dirección que sí lleva a su página */
const CON_RUTA = ["guia-normal", "guía-ñandú-異世界-🎌", "a b", "100%", "50%25", "a#b", "a%23b", "a?x=1&y=2", "C&C", `"comillas"`, "l'art", MARCA, "</loc></url><url><loc>https://malo.test/", "]]>", "<!--", "&lt;x&gt;", "javascript:alert(1)", "//malo.test/x", "https://malo.test/x", "guia/parte", "a\\b", "%2e%2e", "...", "api", "~x"];
/** Sin forma segura: no se enlazan */
const SIN_RUTA = ["", "   ", ".", "..", " .. ", "../api/x", "..\\..\\api", "../../admin", "x/../../api/auth/verify", "x/.", "a\nb", "a\tb", "\u0000", "\u009f", "\ud800", "x".repeat(501)];

describe("rutas con slugs antiguos", () => {
  it("cada slug utilizable va y vuelve igual, siempre dentro de /blog/ y de esta web", () => {
    for (const s of CON_RUTA) {
      const r = rutaDeArticulo(s)!, u = new URL(r, "https://www.isekaiworld.co/blog/otro");
      expect(r, s).toMatch(/^\/blog\/[^/\\?#<>"&\s]+$/);
      expect([u.origin, u.pathname, u.search, u.hash], s).toEqual(["https://www.isekaiworld.co", r, "", ""]);
      expect(slugDeRuta(u.pathname)).toBe(s);
    }
    expect(rutaDeArticulo("guia-normal")).toBe("/blog/guia-normal");
  });
  it("lo que no tiene ruta segura da null", () => {
    for (const s of [...SIN_RUTA, null, undefined, 5, {}]) { expect(segmentoSeguro(s), JSON.stringify(s)).toBeNull(); expect(rutaDeArticulo(s)).toBeNull(); }
    for (const s of ["", " ", "a\nb", "\ud800", null, 5]) expect(parametroSeguro(s)).toBeNull();
    expect(parametroSeguro("..")).toBe("..");   // en una consulta no cambia de ruta
  });
  it("una dirección que no es de un artículo no da slug", () => {
    for (const p of ["/", "/blog", "/blog/", "/blog/a/b", "/otra/a", "/blog/%", "/blog/%ff"]) expect(slugDeRuta(p), p).toBe("");
    expect(slugDeRuta("/blog/guia/")).toBe("guia");
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("sitemap.xml (servidor y base de datos reales)", () => {
  const m = `sm${Date.now()}`, largo = (s: string, n: number) => s.length <= n;
  let db: any, s: http.Server, origen: typeof import("./sitemap").origenSeguro;
  const pedir = (host: string) => new Promise<{ status: number; tipo: string; xml: string }>((ok, no) => { http.get({ port: (s.address() as any).port, path: "/sitemap.xml", headers: { host } }, r => { let t = ""; r.setEncoding("utf8"); r.on("data", d => (t += d)); r.on("end", () => ok({ status: r.statusCode!, tipo: String(r.headers["content-type"]), xml: t })); }).on("error", no); });
  /** Lee el XML con un analizador y devuelve las etiquetas y el texto de cada <loc> */
  const leer = (xml: string) => {
    const tags: Record<string, number> = {}; let atributos = 0;
    sanitizeHtml(xml, { allowedTags: false, allowedAttributes: false, allowVulnerableTags: true, parser: { xmlMode: true }, onOpenTag: (t, a) => { tags[t] = (tags[t] ?? 0) + 1; atributos += Object.keys(a).length; } });
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(x => x[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"));
    return { tags, atributos, locs };
  };
  const revisar = (xml: string, base: string) => {
    const { tags, atributos, locs } = leer(xml), n = locs.length;
    expect(tags).toEqual({ urlset: 1, url: n, loc: n, priority: n, changefreq: n });
    expect(atributos).toBe(1);   // solo el xmlns de urlset
    expect(xml.replace(/&(amp|lt|gt|quot|apos);/g, "")).not.toContain("&");
    for (const l of locs) { const u = new URL(l); expect(u.origin, l).toBe(base); expect(u.href, l).toBe(l.replace(/'/g, u.search ? "%27" : "'")); expect(u.pathname + (u.search && "?"), l).toMatch(/^\/(|tienda|blog|nosotros|faq|collections|catalog|catalog\?|product\/[^/]+|blog\/[^/]+)$/); expect(u.hash).toBe(""); }
    return locs;
  };

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb();
    for (const [i, x] of [...CON_RUTA, ...SIN_RUTA.filter(x => x.trim() && x !== "\ud800")].entries()) {
      const slug = i < CON_RUTA.length ? `${m}-${x}` : x;   // los que no tienen ruta van tal cual: con algo delante dejarían de serlo
      if (largo(slug, 256)) await db.execute(sql`INSERT IGNORE INTO products (name, slug, price, status) VALUES (${m}, ${slug}, '1.00', 'published')`);
      if (largo(slug, 128)) await db.execute(sql`INSERT IGNORE INTO categories (name, slug, isActive) VALUES (${m}, ${slug}, 1)`);
      if (largo(slug, 500)) await db.execute(sql`INSERT INTO blogPosts (title, slug, status, publishedAt) VALUES (${m}, ${slug}, 'published', NOW())`);
    }
    await db.execute(sql`INSERT INTO products (name, slug, price, status) VALUES (${m}, ${`${m}-borrador`}, '1.00', 'draft')`);
    await db.execute(sql`INSERT INTO categories (name, slug, isActive) VALUES (${m}, ${`${m}-oculta`}, 0)`);
    await db.execute(sql`INSERT INTO blogPosts (title, slug, status) VALUES (${m}, ${`${m}-borrador`}, 'draft')`);
    const mod = await import("./sitemap"); origen = mod.origenSeguro;
    const app = express(); mod.registerSitemap(app); s = app.listen(0); await new Promise(r => s.on("listening", r));
  });
  afterAll(async () => { s?.close(); for (const t of ["products", "categories"]) await db.execute(sql.raw(`DELETE FROM ${t} WHERE name = '${m}'`)); await db.execute(sql`DELETE FROM blogPosts WHERE title = ${m}`); });

  const esperados = (ruta: string, max: number) => CON_RUTA.map(x => `${m}-${x}`).filter(x => largo(x, max)).map(x => `${ruta}${encodeURIComponent(x)}`);
  it("web con la tienda dentro: productos, colecciones y artículos, cada uno en su dirección", async () => {
    apps.tiendaActiva = false;
    const r = await pedir("www.isekaiworld.co"); expect([r.status, r.tipo]).toEqual([200, "application/xml; charset=utf-8"]);
    const W = "https://www.isekaiworld.co", locs = revisar(r.xml, W);
    for (const f of ["/", "/tienda", "/catalog", "/blog", "/nosotros", "/faq"]) expect(locs).toContain(W + f);
    for (const e of [...esperados(`${W}/product/`, 256), ...esperados(`${W}/catalog?category=`, 128), ...esperados(`${W}/blog/`, 500)]) expect(locs).toContain(e);
    expect(locs.filter(l => /borrador|oculta/.test(l) && l.includes(m))).toEqual([]);
    expect(locs.filter(l => /\/(product|blog)\/(\.|%2e|\.\.%|x%2F\.)/i.test(l))).toEqual([]);
  });
  it("web con la tienda aparte: solo lo suyo", async () => {
    apps.tiendaActiva = true;
    const W = "https://www.isekaiworld.co", locs = revisar((await pedir("www.isekaiworld.co")).xml, W);
    expect(locs.filter(l => /\/(product|catalog|tienda)/.test(l))).toEqual([]);
    for (const e of esperados(`${W}/blog/`, 500)) expect(locs).toContain(e);
  });
  it("host de la tienda: productos y colecciones, sin blog", async () => {
    const T = "https://tienda.isekaiworld.co", locs = revisar((await pedir("tienda.isekaiworld.co")).xml, T);
    for (const e of [`${T}/`, `${T}/catalog`, `${T}/collections`, ...esperados(`${T}/product/`, 256), ...esperados(`${T}/catalog?category=`, 128)]) expect(locs).toContain(e);
    expect(locs.filter(l => l.includes("/blog"))).toEqual([]);
    expect(locs.filter(l => l.includes(`${m}-borrador`) || l.includes(`${m}-oculta`))).toEqual([]);
  });
  it("una dirección de la tienda mal configurada no entra en el XML", async () => {
    const O = "https://tienda.isekaiworld.co";
    for (const mal of ["", "javascript:alert(1)", "tienda.isekaiworld.co", "https://u:p@malo.test", "https://a.test/?x", `https://a.test/#${MARCA}`, "data:text/xml,x"]) expect(origen(mal, O), mal).toBe(O);
    for (const [v, r] of [["http://tienda.localhost:3000", "http://tienda.localhost:3000"], ["https://tienda.prueba.test/", "https://tienda.prueba.test"], ["https://a.test/tienda/", "https://a.test/tienda"]]) expect(origen(v, O)).toBe(r);
    apps.tienda = `javascript:${MARCA}`; try { revisar((await pedir("tienda.isekaiworld.co")).xml, O); } finally { apps.tienda = O; }
  });
});
