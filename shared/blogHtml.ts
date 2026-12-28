/**
 * Qué HTML puede llevar un artículo del blog. Es la única lista: la usan el servidor
 * (server/blogHtml.ts, al guardar y al leer) y el navegador (client/src/lib/blogHtml.ts,
 * justo antes de mostrarlo), para que no se separen.
 *
 * Todo lo que no está aquí se quita. De una etiqueta de formato desconocida se conserva el
 * texto. No se admiten id, name, class ni style: con ellos un artículo podría tapar la
 * página o hacerse pasar por una parte de ella.
 */
export const ETIQUETAS_BLOG = [
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "br", "hr", "strong", "b", "em", "i",
  "ul", "ol", "li", "blockquote", "pre", "code", "a", "img",
];

export const ATRIBUTOS_BLOG: Record<string, string[]> = {
  a: ["href", "title", "target", "rel"],
  img: ["src", "alt", "title", "width", "height"],
};

/** Los enlaces que abren otra pestaña no le dan a la otra página acceso a esta */
export const REL_PESTANA_NUEVA = "noopener noreferrer";

/** Lo que se acepta al guardar un artículo, en caracteres */
export const MAX_HTML_BLOG = 200_000;
/** Al leer cabe diez veces más: al sanear, un «&» suelto pasa a ser «&amp;» y el texto crece */
export const MAX_HTML_BLOG_LECTURA = MAX_HTML_BLOG * 10;
const MAX_URL = 2048;

const PROTOCOLOS = { enlace: ["https:", "http:", "mailto:", "tel:"], imagen: ["https:", "http:"] };
/** Un artículo vive en /blog/…: las rutas relativas se resuelven desde ahí, igual que en el navegador */
const BASE = "https://relativa.invalid/blog/articulo";
const HOST_BASE = new URL(BASE).hostname;

/**
 * La dirección tal como venía (sin espacios a los lados) si es segura; si no, null.
 * Decide el analizador de direcciones estándar, el mismo criterio que usa el navegador.
 */
export function urlSegura(valor: unknown, uso: keyof typeof PROTOCOLOS): string | null {
  if (typeof valor !== "string") return null;
  const v = valor.trim();
  // Los caracteres de control y la barra invertida los «arregla» el navegador en silencio: «java⇥script:», «/\sitio»
  if (!v || v.length > MAX_URL || /[\u0000-\u001f\u007f-\u009f\\]/.test(v)) return null;
  let u: URL;
  try { u = new URL(v, BASE); } catch { return null; }
  if (!PROTOCOLOS[uso].includes(u.protocol) || u.username || u.password) return null;
  const web = u.protocol === "https:" || u.protocol === "http:";
  if (!web) return v;
  const completa = /^https?:\/\//i.test(v);
  // Sin «https://» delante tiene que ser una ruta de esta web: ni «//otro-sitio» ni «https:otra-cosa»
  if (!completa && (u.hostname !== HOST_BASE || /^(\/\/|https?:)/i.test(v))) return null;
  // Las rutas internas del servidor (entrar, pases de sesión…) no son contenido
  const host = u.hostname.replace(/\.$/, "");
  if (!completa || host === "isekaiworld.co" || host.endsWith(".isekaiworld.co")) {
    let ruta = u.pathname;
    try { ruta = decodeURIComponent(ruta); } catch { return null; }
    if (/^\/+api(\/|$)/i.test(ruta)) return null;
  }
  return v;
}

/** Ancho y alto de una imagen: solo un número */
export const medidaSegura = (v: unknown): v is string => typeof v === "string" && /^\d{1,4}$/.test(v);
