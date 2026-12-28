/** Lo que un artículo del blog puede llevar, y lo que el público puede ver de artículos y comentarios */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import sanitizeHtml from "sanitize-html";
import { ATRIBUTOS_BLOG, ETIQUETAS_BLOG, MAX_HTML_BLOG, MAX_HTML_BLOG_LECTURA, urlSegura } from "@shared/blogHtml";
import { sanearHtmlBlog } from "./blogHtml";

const avisos = vi.hoisted(() => ({ dueno: [] as { title: string; content: string }[] }));
vi.mock("./_core/notification", async importar => ({ ...(await importar<typeof import("./_core/notification")>()), sendEmail: vi.fn(async () => true), notifyOwner: vi.fn(async (a: any) => { avisos.dueno.push(a); return true; }) }));

/** Vuelve a leer el resultado con un analizador de HTML y dice qué etiquetas y atributos quedaron */
const leer = (html: string) => {
  const nodos: { tag: string; attribs: Record<string, string> }[] = [];
  sanitizeHtml(html, { allowedTags: false, allowedAttributes: false, allowVulnerableTags: true, onOpenTag: (tag, attribs) => { nodos.push({ tag, attribs: { ...attribs } }); } });
  return nodos;
};
const soloLoPermitido = (html: string) => {
  for (const { tag, attribs } of leer(html)) {
    expect(ETIQUETAS_BLOG, html).toContain(tag);
    for (const [k, v] of Object.entries(attribs)) {
      expect(ATRIBUTOS_BLOG[tag] ?? [], `${tag}[${k}] en ${html}`).toContain(k);
      if (k === "href" || k === "src") expect(urlSegura(v, k === "src" ? "imagen" : "enlace"), html).toBe(v);
    }
  }
};
const JS = "alert(1)";

describe("direcciones de un artículo", () => {
  it("acepta las normales y las devuelve sin cambios", () => {
    for (const u of ["https://www.isekaiworld.co/faq?a=1&b=2#c", "http://ejemplo.test/x", "/blog/otra", "/", "guia", "../faq", "#paso", "?p=2", "/icons/foto uno.png", "https://cdn.test/foto%20uno.webp", "/apidays", "https://ejemplo.test/api/x"]) for (const uso of ["enlace", "imagen"] as const) expect(urlSegura(u, uso), u).toBe(u);
    for (const u of ["mailto:hola@isekaiworld.co", "tel:+580000000"]) { expect(urlSegura(u, "enlace")).toBe(u); expect(urlSegura(u, "imagen")).toBeNull(); }
    expect(urlSegura("  https://a.test/x ", "enlace")).toBe("https://a.test/x");
  });
  it("rechaza lo que ejecuta, lo disfrazado y lo desmedido", () => {
    for (const u of [`javascript:${JS}`, `JaVaScRiPt:${JS}`, ` \u0001javascript:${JS}`, `java\tscript:${JS}`, `java\nscript:${JS}`, `\u00a0javascript:${JS}`, `vbscript:${JS}`, `data:text/html,<script>${JS}</script>`, "data:image/svg+xml,<svg/>", "data:image/png;base64,AAAA", "blob:https://a.test/1", "file:///etc/passwd", "filesystem:https://a.test/x", "view-source:https://a.test",
      "//otro.test/x", "/\\otro.test", "\\\\otro.test", "https:otro.test", "https:/otro.test", "https://usuario:clave@a.test/", "https://", "", "   ", `https://a.test/${"x".repeat(2100)}`, "https://a.test/\u0000",
      "/api/auth/verify?token=x", "/API/auth/recibir", "../api/x", "/blog/../api/x", "/%61pi/x", "/%", "https://www.isekaiworld.co/api/x", "https://isekaiworld.co./api/x", null, undefined, 7, {}]) for (const uso of ["enlace", "imagen"] as const) expect(urlSegura(u, uso), String(u)).toBeNull();
  });
});

describe("HTML de un artículo", () => {
  const LEGITIMO = `<h1>Guía</h1><h2>Materiales &amp; pintura</h2><h3>Uno</h3><h4>Dos</h4><h5>Tres</h5><h6>Cuatro</h6>
<p>Con <strong>fuerza</strong>, <em>énfasis</em>, <b>b</b>, <i>i</i> y <code>if (a &lt; b &amp;&amp; c &gt; d)</code>.<br />5 &lt; 6 — ñandú 異世界 🎌</p>
<ul><li>Uno<ul><li>Uno.uno</li></ul></li></ul><ol><li>Primero</li></ol><blockquote><p>Cita</p></blockquote><pre><code>npm run dev
  &lt;script&gt; como texto</code></pre><hr />
<p><a href="https://www.isekaiworld.co/faq?a=1&amp;b=2#c">A</a><a href="/blog/otra" title="Otra">B</a><a href="#paso">C</a><a href="https://a.test/" target="_blank" rel="noopener noreferrer">D</a></p>
<p><img src="https://pub-x.r2.dev/foto%20uno.webp" alt="Foto &quot;uno&quot;" width="800" height="600" /><img src="/icons/isekai-192.png" alt="" /></p><div>Uno</div><div>Dos</div>`;

  it("el HTML correcto sale idéntico", () => { expect(sanearHtmlBlog(LEGITIMO)).toBe(LEGITIMO); });
  it("quita todo lo activo y conserva el texto del artículo", () => {
    const casos = [`<script>${JS}</script>`, `<SCRIPT/src=x>${JS}</SCRIPT >`, `<img src=x onerror=${JS}>`, `<IMG """><img/src='x'/onerror='${JS}'>`, `<svg onload=${JS}><script>${JS}</script></svg>`, `<svg><animate onbegin=${JS} attributeName=x></svg>`, `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=${JS}&gt;">`,
      `<iframe src="https://a.test"></iframe>`, `<iframe srcdoc="<script>${JS}</script>"></iframe>`, `<object data="x"></object><embed src="x">`, `<form action="/x"><input name=a autofocus onfocus=${JS}><button formaction="javascript:${JS}">x</button></form>`, `<a href="jav&#x09;ascript:${JS}">x</a>`, `<a href="&#106;avascript&colon;${JS}">x</a>`,
      `<p style="position:fixed" class="x" id="root" name="cookie" data-x="1" onclick="${JS}">x</p>`, `<style>*{display:none}</style><link rel=stylesheet href=x><meta http-equiv=refresh content="0;url=x"><base href="https://a.test/">`, `<noscript><p title="</noscript><img src=x onerror=${JS}>"></noscript>`, `<textarea></p><img src=x onerror=${JS}></textarea>`, `<template><img src=x onerror=${JS}></template>`, `<xmp><img src=x onerror=${JS}></xmp>`,
      `<video><source onerror=${JS}></video><audio src=x onerror=${JS}>`, `<details open ontoggle=${JS}>x</details>`, `<!--><img src=x onerror=${JS}>-->`, `<![CDATA[><img src=x onerror=${JS}>]]>`, `<img src=x onerror=${JS} `, `<a href="/x" target="otra" rel="opener" ping="https://a.test">x</a>`, `<img srcset="x 1x" src="data:image/png;base64,AA">`, `<img src="/a.png" width="100%" height="-1">`, `<a xlink:href="javascript:${JS}">x</a>`,
      `<p title="</style>"><video><blockquote><tr><img src=x><video><table></select>`];
    for (const c of casos) { const r = sanearHtmlBlog(`<p>antes</p>${c}`); expect(r).toMatch(/^<p>antes<\/p>/); soloLoPermitido(r); expect(sanearHtmlBlog(r), c).toBe(r); }
    expect(sanearHtmlBlog("<section><span>uno</span> <u>dos</u></section>")).toBe("uno dos");
    expect(sanearHtmlBlog(`<img src="/a.png" width="100%" height="50">`)).toBe(`<img src="/a.png" height="50" />`);
    expect(sanearHtmlBlog(`<a href="/x" target="_BLANK" rel="opener">x</a>`)).toBe(`<a href="/x" target="_blank" rel="noopener noreferrer">x</a>`);
  });
  it("lo que no se puede revisar no se muestra, y un artículo hostil no frena el servidor", () => {
    for (const x of [null, undefined, 5, {}, ["<p>x</p>"], ""]) expect(sanearHtmlBlog(x)).toBe("");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(sanearHtmlBlog("a".repeat(MAX_HTML_BLOG_LECTURA + 1))).toBe("");
    const t = Date.now();
    for (const x of ["<div>".repeat(MAX_HTML_BLOG / 5), "<a href='".repeat(MAX_HTML_BLOG / 9), "<!--".repeat(MAX_HTML_BLOG / 4), "&".repeat(MAX_HTML_BLOG), `<p ${"a=1 ".repeat(MAX_HTML_BLOG / 4 - 1)}>`, "<noscript>".repeat(MAX_HTML_BLOG / 10)]) { const r = sanearHtmlBlog(x); expect(r.length).toBeLessThanOrEqual(MAX_HTML_BLOG_LECTURA); }
    expect(Date.now() - t).toBeLessThan(5000);
  });
});

const URL_PRUEBAS = process.env.TEST_DATABASE_URL;
describe.skipIf(!URL_PRUEBAS)("blog público (base de datos real)", () => {
  const marca = `blog${Date.now()}`;
  let db: any, como: (u: any, ip?: string) => any, n = 0;
  const QUIEN = { admin: { id: 990001, role: "admin" }, web: { id: 990002, role: "user", adminApps: "web" }, tienda: { id: 990003, role: "user", adminApps: "tienda" }, guild: { id: 990004, role: "user", adminApps: "guild" }, fest: { id: 990005, role: "user", adminApps: "fest" }, cliente: { id: 990006, role: "user", adminApps: null } };
  const una = async (q: any) => ((await db.execute(q)) as any)[0][0];
  const fila = (slug: string) => una(sql`SELECT * FROM blogPosts WHERE slug = ${slug}`);
  /** Un artículo de antes de este filtro: entra directo a la base */
  const antiguo = async (slug: string, status: string, content = "<p>x</p>", cover: string | null = null) => { await db.execute(sql`INSERT INTO blogPosts (title, slug, content, status, category, coverImage, metaKeywords, publishedAt) VALUES (${slug}, ${slug}, ${content}, ${status}, ${marca}, ${cover}, 'interno', ${status === "published" ? new Date() : null})`); return (await fila(slug)).id as number; };

  beforeAll(async () => {
    if (!/test/.test(new URL(URL_PRUEBAS!).pathname)) throw new Error("TEST_DATABASE_URL debe apuntar a una base de pruebas");
    process.env.DATABASE_URL = URL_PRUEBAS;
    db = await (await import("./db")).getDb();
    const { appRouter } = await import("./routers");
    como = (user, ip) => appRouter.createCaller({ req: { headers: {}, socket: { remoteAddress: ip ?? `10.9.0.${++n}` }, ip: ip ?? `10.9.0.${n}` } as any, res: { cookie() {}, clearCookie() {}, setHeader() {} } as any, user } as any);
  });
  afterAll(async () => {
    await db.execute(sql`DELETE FROM blogComments WHERE content LIKE ${`${marca}%`}`);
    await db.execute(sql`DELETE FROM blogPosts WHERE category = ${marca} OR slug LIKE ${`${marca}%`}`);
    await db.execute(sql`DELETE FROM adminNotifications WHERE body LIKE ${`${marca}%`}`);
  });

  it("al crear y al editar se guarda saneado; sin contenido no se toca el que había", async () => {
    const slug = `${marca}-nuevo`, web = como(QUIEN.web);
    await web.blog.createPost({ title: "Nuevo", slug, category: marca, status: "published", content: `<h2>Hola</h2><img src=x onerror=${JS}>`, coverImage: "/icons/isekai-192.png" });
    expect((await fila(slug)).content).toBe(`<h2>Hola</h2><img src="x" />`);
    const { id } = await fila(slug);
    await web.blog.updatePost({ id, status: "published", content: `<p>Dos</p><script>${JS}</script>` });
    expect((await fila(slug)).content).toBe("<p>Dos</p>");
    await web.blog.updatePost({ id, status: "published", title: "Otro título" });
    expect(await fila(slug)).toMatchObject({ content: "<p>Dos</p>", title: "Otro título", coverImage: "/icons/isekai-192.png" });
    await web.blog.updatePost({ id, status: "published", content: "" });
    expect((await fila(slug)).content).toBe("");
  });
  it("rechaza direcciones, portadas y tamaños que no valen", async () => {
    const web = como(QUIEN.web), base = { title: "x", category: marca, status: "draft" as const };
    for (const mal of [{ slug: "a/b" }, { slug: "<x>" }, { slug: "Ñu" }, { slug: `${marca}-p1`, coverImage: `javascript:${JS}` }, { slug: `${marca}-p2`, coverImage: "data:image/svg+xml,<svg/>" }, { slug: `${marca}-p3`, coverImage: `https://a.test/${"x".repeat(500)}` }, { slug: `${marca}-p4`, content: "x".repeat(MAX_HTML_BLOG + 1) }]) {
      await expect(web.blog.createPost({ ...base, ...mal }), JSON.stringify(mal).slice(0, 80)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(web.blog.updatePost({ id: 1, ...mal })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect((await una(sql`SELECT COUNT(*) AS n FROM blogPosts WHERE slug LIKE ${`${marca}-p%`}`)).n).toBe(0);
  });
  it("un artículo antiguo sale saneado sin reescribir la base, y el panel lo sigue viendo tal cual", async () => {
    const crudo = `<p class="x">Hola</p><img src=x onerror=${JS}><a href="javascript:${JS}">y</a>`, slug = `${marca}-antiguo`;
    await antiguo(slug, "published", crudo, `javascript:${JS}`);
    const p = await como(null).blog.getPostBySlug({ slug });
    expect(p).toMatchObject({ content: `<p>Hola</p><img src="x" /><a>y</a>`, coverImage: null });
    expect((await como(null).blog.getPosts({ category: marca })).find((x: any) => x.slug === slug).coverImage).toBeNull();
    expect((await fila(slug)).content).toBe(crudo);
    expect((await como(QUIEN.web).blog.getAllPosts({ status: "published" })).find((x: any) => x.slug === slug).content).toBe(crudo);
  });
  it("la lista pública solo trae publicados y sus campos, pida lo que pida", async () => {
    await antiguo(`${marca}-borrador`, "draft"); await antiguo(`${marca}-raro`, "archivado");
    for (const status of [undefined, "all", "draft", "", "archivado"]) {
      const l = await como(null).blog.getPosts({ status, category: marca, limit: 50 });
      expect(l.map((x: any) => x.slug).sort(), String(status)).toEqual([`${marca}-antiguo`, `${marca}-nuevo`]);
      for (const x of l) expect(Object.keys(x).sort()).toEqual(["category", "coverImage", "excerpt", "id", "publishedAt", "slug", "title", "views"]);
    }
    const [a] = await como(null).blog.getPosts({ category: marca, limit: 1 }), [b] = await como(null).blog.getPosts({ category: marca, limit: 1, offset: 1 });
    expect(a.id).not.toBe(b.id);
    for (const mal of [{ limit: 51 }, { limit: 0 }, { limit: -1 }, { limit: 1.5 }, { limit: Infinity }, { offset: -1 }, { offset: 10_001 }]) await expect(como(null).blog.getPosts(mal), JSON.stringify(mal)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("un artículo por su dirección: el publicado suma una visita; el borrador no existe para nadie", async () => {
    const slug = `${marca}-antiguo`, antes = (await fila(slug)).views;
    const p = await como(null).blog.getPostBySlug({ slug });
    expect(Object.keys(p).sort()).toEqual(["authorName", "category", "content", "coverImage", "excerpt", "id", "metaDescription", "metaTitle", "publishedAt", "slug", "tags", "title", "views"]);
    expect((await fila(slug)).views).toBe(antes + 1);
    for (const u of [null, QUIEN.cliente, QUIEN.admin]) for (const s of [`${marca}-borrador`, `${marca}-raro`, `${marca}-no-existe`, ""]) expect(await como(u).blog.getPostBySlug({ slug: s })).toBeNull();
    expect((await fila(`${marca}-borrador`)).views).toBe(0);
    // Para MySQL estas dos son iguales: cada una abre la suya, y la que solo cambia en mayúsculas sigue encontrando algo
    await antiguo(`${marca}-guia-n`, "published", "<p>sin tilde</p>"); await antiguo(`${marca}-guía-ñ`, "published", "<p>con tilde</p>");
    expect((await como(null).blog.getPostBySlug({ slug: `${marca}-guía-ñ` })).content).toBe("<p>con tilde</p>");
    expect((await como(null).blog.getPostBySlug({ slug: `${marca}-guia-n` })).content).toBe("<p>sin tilde</p>");
    expect((await como(null).blog.getPostBySlug({ slug: `${marca}-GUIA-N` })).content).toBe("<p>sin tilde</p>");
    // Con la misma dirección repetida en un borrador, sale el publicado
    await antiguo(`${marca}-doble`, "draft", "<p>borrador</p>"); await antiguo(`${marca}-doble`, "published", "<p>publicado</p>");
    expect((await como(null).blog.getPostBySlug({ slug: `${marca}-doble` })).content).toBe("<p>publicado</p>");
  });
  it("los comentarios públicos: aprobados, de un artículo publicado y sin datos privados", async () => {
    const pub = (await fila(`${marca}-antiguo`)).id, bor = (await fila(`${marca}-borrador`)).id;
    for (const [id, st] of [[pub, "approved"], [pub, "pending"], [pub, "rejected"], [bor, "approved"]] as const) await db.execute(sql`INSERT INTO blogComments (postId, userId, guestName, guestEmail, content, status) VALUES (${id}, 7, 'Ana', 'ana@prueba.test', ${`${marca} ${st}`}, ${st})`);
    const l = await como(null).blog.getComments({ postId: pub });
    expect(l).toEqual([{ id: expect.any(Number), guestName: "Ana", content: `${marca} approved`, createdAt: expect.any(Date) }]);
    expect(await como(null).blog.getComments({ postId: bor })).toEqual([]);
    const panel = await como(QUIEN.web).blog.getAllComments({ status: "pending" });
    expect(panel.find((c: any) => c.content === `${marca} pending`)).toMatchObject({ guestEmail: "ana@prueba.test", postId: pub });
  });
  it("comentar: la identidad sale de la sesión, queda por revisar y solo en artículos publicados", async () => {
    const postId = (await fila(`${marca}-antiguo`)).id, bor = (await fila(`${marca}-borrador`)).id;
    const deCuenta = await como(QUIEN.cliente).blog.addComment({ postId, userId: 1, status: "approved", guestName: "<b>Beto</b>", guestEmail: "beto@prueba.test", content: `${marca} cuenta` } as any);
    const anonimo = await como(null).blog.addComment({ postId, userId: 1, content: `${marca} anonimo` } as any);
    expect([deCuenta, anonimo]).toEqual([undefined, undefined]);
    expect(await una(sql`SELECT userId, status, guestEmail FROM blogComments WHERE content = ${`${marca} cuenta`}`)).toEqual({ userId: QUIEN.cliente.id, status: "pending", guestEmail: "beto@prueba.test" });
    expect(await una(sql`SELECT userId, status FROM blogComments WHERE content = ${`${marca} anonimo`}`)).toEqual({ userId: null, status: "pending" });
    expect(avisos.dueno.at(-2)!.content).toContain("&lt;b&gt;Beto");
    for (const id of [bor, 2_000_000_000]) await expect(como(null).blog.addComment({ postId: id, content: `${marca} no` })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await una(sql`SELECT COUNT(*) AS n FROM blogComments WHERE content = ${`${marca} no`}`)).n).toBe(0);
    // El antispam sigue igual: trampa, prisa y cuatro por conexión
    await expect(como(null).blog.addComment({ postId, content: `${marca} bot`, hp: "x" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(como(null).blog.addComment({ postId, content: `${marca} bot`, elapsedMs: 10 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const mismo = como(null, "10.8.0.1");
    for (let i = 0; i < 4; i++) await mismo.blog.addComment({ postId, content: `${marca} rafaga` });
    await expect(mismo.blog.addComment({ postId, content: `${marca} rafaga` })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });
  it("el panel del blog es del administrador y del gestor de Web, como antes", async () => {
    const id = (await fila(`${marca}-borrador`)).id;
    for (const u of [QUIEN.admin, QUIEN.web]) {
      expect((await como(u).blog.getAllPosts({ status: "draft" })).some((x: any) => x.id === id)).toBe(true);
      await como(u).blog.updatePost({ id, status: "draft", content: "<p>editado</p>" });
      expect(await fila(`${marca}-borrador`)).toMatchObject({ status: "draft", content: "<p>editado</p>" });
    }
    for (const u of [null, QUIEN.cliente, QUIEN.tienda, QUIEN.guild, QUIEN.fest]) {
      const c = como(u).blog, code = u ? "FORBIDDEN" : "UNAUTHORIZED";
      for (const f of [() => c.getAllPosts({}), () => c.createPost({ title: "x", status: "published" }), () => c.updatePost({ id, title: "x" }), () => c.deletePost({ id }), () => c.getAllComments({}), () => c.updateCommentStatus({ id: 1, status: "approved" }), () => c.deleteComment({ id: 1 })]) await expect(f()).rejects.toMatchObject({ code });
    }
  });
});
