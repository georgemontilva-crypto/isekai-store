/**
 * Rutas armadas con el «slug» que hay en la base. Los de antes se guardaban sin revisar: uno
 * puede traer «?», «#», «/», «..» o marcas, y pegado tal cual a una ruta lleva a otra parte.
 */

const CONTROLES = /[\u0000-\u001f\u007f-\u009f]/;
const MAX_SLUG = 500;

/** Un valor para la consulta (?category=…), codificado; null si no se puede usar */
export function parametroSeguro(valor: unknown): string | null {
  if (typeof valor !== "string" || !valor.trim() || valor.length > MAX_SLUG || CONTROLES.test(valor)) return null;
  try { return encodeURIComponent(valor); } catch { return null; } // medio carácter Unicode suelto
}

/**
 * Un tramo de ruta, codificado; null si no hay forma segura. «.» y «..» no se pueden proteger
 * codificándolos (el navegador entiende «%2e%2e» como «..»), y tampoco se admiten entre barras,
 * por si un servidor intermedio decodifica «%2F».
 */
export function segmentoSeguro(valor: unknown): string | null {
  const s = parametroSeguro(valor);
  return s === null || (valor as string).split(/[/\\]/).some(t => /^\.{1,2}$/.test(t.trim())) ? null : s;
}

/** La página de un artículo del blog; null si su slug no tiene una dirección segura */
export function rutaDeArticulo(slug: unknown): string | null {
  const s = segmentoSeguro(slug);
  return s && `/blog/${s}`;
}

/** Lo contrario de rutaDeArticulo, desde window.location.pathname (que llega sin decodificar) */
export function slugDeRuta(pathname: string): string {
  const m = /^\/blog\/([^/]+)\/?$/.exec(pathname);
  try { return m ? decodeURIComponent(m[1]) : ""; } catch { return ""; }
}
