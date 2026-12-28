import sanitizeHtml from "sanitize-html";
import { ATRIBUTOS_BLOG, ETIQUETAS_BLOG, MAX_HTML_BLOG_LECTURA, REL_PESTANA_NUEVA, medidaSegura, urlSegura } from "@shared/blogHtml";

const OPCIONES: sanitizeHtml.IOptions = {
  allowedTags: ETIQUETAS_BLOG,
  allowedAttributes: ATRIBUTOS_BLOG,
  allowedSchemes: ["https", "http", "mailto", "tel"],
  allowedSchemesByTag: { img: ["https", "http"] },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  // De estas tampoco se conserva lo de dentro: no es texto del artículo
  nonTextTags: ["script", "style", "textarea", "option", "select", "xmp", "noscript", "iframe", "noembed", "noframes", "plaintext", "template", "title", "svg", "math", "object"],
  nestingLimit: 60,
  transformTags: {
    a: (tagName, { href, title, target }) => {
      const url = urlSegura(href, "enlace");
      return { tagName, attribs: { ...(url ? { href: url } : {}), ...(title ? { title } : {}), ...(target?.trim().toLowerCase() === "_blank" ? { target: "_blank", rel: REL_PESTANA_NUEVA } : {}) } };
    },
    img: (tagName, { src, alt, title, width, height }) => {
      const url = urlSegura(src, "imagen");
      return { tagName, attribs: { ...(url ? { src: url } : {}), ...(alt !== undefined ? { alt } : {}), ...(title ? { title } : {}), ...(medidaSegura(width) ? { width } : {}), ...(medidaSegura(height) ? { height } : {}) } };
    },
  },
  exclusiveFilter: frame => frame.tag === "img" && !frame.attribs.src,
};

/**
 * El HTML de un artículo, reducido a lo permitido en shared/blogHtml.ts. Se aplica al guardar
 * y también al leer: los artículos anteriores a este filtro siguen como estaban en la base.
 * Si algo no se puede revisar, no se muestra.
 */
export function sanearHtmlBlog(html: unknown): string {
  if (typeof html !== "string" || !html) return "";
  if (html.length > MAX_HTML_BLOG_LECTURA) { console.warn(`[Blog] Artículo demasiado largo para mostrarlo: ${html.length} caracteres`); return ""; }
  try {
    // Con etiquetas mal anidadas, quitar unas cambia cómo se cierran las otras: se repite hasta que ya no cambia
    let limpio = sanitizeHtml(html, OPCIONES);
    for (let i = 0; i < 4; i++) { const otra = sanitizeHtml(limpio, OPCIONES); if (otra === limpio) break; limpio = otra; }
    return limpio;
  }
  // Sin el error: su mensaje podría traer un trozo del artículo
  catch { console.error("[Blog] No se pudo revisar el HTML de un artículo: no se muestra"); return ""; }
}
