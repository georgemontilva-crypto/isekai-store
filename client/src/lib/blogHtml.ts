import createDOMPurify from "dompurify";
import { ATRIBUTOS_BLOG, ETIQUETAS_BLOG, MAX_HTML_BLOG_LECTURA, REL_PESTANA_NUEVA, medidaSegura, urlSegura } from "@shared/blogHtml";

/** Instancia propia: sus reglas no afectan a otros usos de la librería */
const purificador = createDOMPurify(window);

// Segunda pasada por elemento, con las mismas reglas que el servidor
purificador.addHook("afterSanitizeAttributes", nodo => {
  const tag = nodo.nodeName.toLowerCase(), permitidos = ATRIBUTOS_BLOG[tag] ?? [];
  for (const { name } of Array.from(nodo.attributes ?? [])) if (!permitidos.includes(name)) nodo.removeAttribute(name);
  if (tag === "a") {
    const url = urlSegura(nodo.getAttribute("href"), "enlace");
    if (url) nodo.setAttribute("href", url); else nodo.removeAttribute("href");
    if (nodo.getAttribute("target")?.trim().toLowerCase() === "_blank") { nodo.setAttribute("target", "_blank"); nodo.setAttribute("rel", REL_PESTANA_NUEVA); }
    else { nodo.removeAttribute("target"); nodo.removeAttribute("rel"); }
  }
  if (tag === "img") {
    const url = urlSegura(nodo.getAttribute("src"), "imagen");
    if (url) nodo.setAttribute("src", url); else { nodo.parentNode?.removeChild(nodo); return; }
    for (const m of ["width", "height"]) if (!medidaSegura(nodo.getAttribute(m))) nodo.removeAttribute(m);
  }
});

/**
 * Última barrera antes de poner el HTML de un artículo en la página. El servidor ya lo entrega
 * limpio; aquí se vuelve a revisar con el analizador del propio navegador. Si no se puede
 * revisar, no se muestra.
 */
export function htmlDeArticulo(html: unknown): string {
  if (typeof html !== "string" || !html || html.length > MAX_HTML_BLOG_LECTURA || !purificador.isSupported) return "";
  try {
    return purificador.sanitize(html, {
      ALLOWED_TAGS: ETIQUETAS_BLOG,
      ALLOWED_ATTR: Array.from(new Set(Object.values(ATRIBUTOS_BLOG).flat())),
      ALLOWED_NAMESPACES: ["http://www.w3.org/1999/xhtml"],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    });
  } catch { return ""; }
}
