/**
 * La galería de un cosplayer puede llegar como lista o como texto JSON, según
 * la base de datos (la columna es JSON y algunos motores la entregan como
 * texto). Leída como texto, las pantallas se rompían con «gallery.map is not
 * a function». Esto siempre devuelve una lista de direcciones.
 */
export function galeriaComoLista(g: unknown): string[] {
  if (Array.isArray(g)) return g.filter((x): x is string => typeof x === "string");
  if (typeof g === "string" && g.trim()) {
    try {
      const v = JSON.parse(g);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}
