import type { Express } from "express";
import { parametroSeguro, segmentoSeguro } from "@shared/rutas";
import { appActiva, appDeHost, direccionDeApp } from "./_core/apps";
import * as db from "./db";

const WWW = "https://www.isekaiworld.co", TIENDA = "https://tienda.isekaiworld.co";
type Entrada = { loc: string; priority: string };

const escaparXml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** La dirección configurada si es http(s) y nada más que eso; si no, la oficial */
export function origenSeguro(valor: string, oficial: string): string {
  try {
    const u = new URL(valor);
    if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && !u.search && !u.hash) return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch { /* no es una dirección */ }
  return oficial;
}

/** Las entradas de algo con slug. La que no tiene una dirección segura se omite, y las demás siguen */
const conSlug = (filas: { slug: string }[], base: string, codificar: (v: unknown) => string | null, priority: string): Entrada[] =>
  filas.flatMap(f => { const s = codificar(f.slug); return s ? [{ loc: `${base}${s}`, priority }] : []; });

export function xmlSitemap(urls: Entrada[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url>\n    <loc>${escaparXml(u.loc)}</loc>\n    <priority>${escaparXml(u.priority)}</priority>\n    <changefreq>weekly</changefreq>\n  </url>`).join("\n")}\n</urlset>`;
}

/** Sitemap: cada dirección lista lo suyo. Con la tienda en su dirección, sus páginas salen de su sitemap */
export function registerSitemap(app: Express) {
  app.get("/sitemap.xml", async (req, res) => {
    try {
      const enTienda = appDeHost(req) === "tienda";
      const tiendaAparte = enTienda || appActiva("tienda");
      const [productos, categorias, articulos] = await Promise.all([
        // Solo lo publicado: un borrador no se anuncia a los buscadores
        tiendaAparte && !enTienda ? [] : db.getProducts({ status: "published", limit: 1000 }).then(r => r.items, () => []),
        tiendaAparte && !enTienda ? [] : db.getAllCategories().catch(() => []),
        enTienda ? [] : db.getBlogPosts({ status: "published", limit: 500 }).catch(() => []),
      ]);
      const base = enTienda ? origenSeguro(direccionDeApp("tienda"), TIENDA) : WWW;
      const deTienda = [...conSlug(productos, `${base}/product/`, segmentoSeguro, "0.8"), ...conSlug(categorias, `${base}/catalog?category=`, parametroSeguro, "0.7")];
      const urls: Entrada[] = enTienda ? [
        { loc: `${base}/`, priority: "1.0" },
        { loc: `${base}/catalog`, priority: "0.9" },
        { loc: `${base}/collections`, priority: "0.8" },
        ...deTienda,
      ] : [
        { loc: `${base}/`, priority: "1.0" },
        ...(tiendaAparte ? [] : [{ loc: `${base}/tienda`, priority: "0.9" }, { loc: `${base}/catalog`, priority: "0.9" }]),
        { loc: `${base}/blog`, priority: "0.8" },
        { loc: `${base}/nosotros`, priority: "0.7" },
        { loc: `${base}/faq`, priority: "0.6" },
        ...deTienda,
        ...conSlug(articulos, `${base}/blog/`, segmentoSeguro, "0.7"),
      ];
      res.header("Content-Type", "application/xml");
      res.setHeader("Vary", "Host");
      res.send(xmlSitemap(urls));
    } catch {
      res.status(500).send('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>');
    }
  });
}
