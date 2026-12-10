/**
 * Qué apps del panel puede gestionar una persona.
 *
 *   administrador (role admin)   → todas, incluidos los Ajustes generales
 *   gestor (con adminApps)       → solo las que se le dieron
 *
 * El servidor aplica lo mismo en cada ruta: esto solo decide qué se muestra.
 */
export type AppAdmin = "tienda" | "fest" | "guild" | "web" | "general";
export const APPS_GESTOR: Exclude<AppAdmin, "general">[] = ["tienda", "fest", "guild", "web"];

export function appsDe(user: { role?: string | null; adminApps?: string | null } | null | undefined): AppAdmin[] {
  if (!user) return [];
  if (user.role === "admin") return ["tienda", "fest", "guild", "web", "general"];
  const lista = String(user.adminApps ?? "").split(",").map(x => x.trim());
  return APPS_GESTOR.filter(a => lista.includes(a));
}
/** ¿Puede entrar al panel? (administrador o gestor de alguna app) */
export const esGestor = (user: { role?: string | null; adminApps?: string | null } | null | undefined) => appsDe(user).length > 0;
