/**
 * Permisos del panel de administración por app.
 *
 *   administrador (role "admin") → todo
 *   gestor (columna users.adminApps, p. ej. "tienda,fest") → solo las rutas
 *     de sus apps; nunca las de Ajustes generales (personas, tasa, identidad)
 *
 * Cada ruta de administración se asigna a una app por su grupo
 * (orders.*, tickets.*…). Lo que no está en la lista es solo para el
 * administrador: un grupo nuevo queda cerrado hasta que se le asigne app.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";

export type AppGestor = "tienda" | "fest" | "guild" | "web";
export const APPS_GESTOR: AppGestor[] = ["tienda", "fest", "guild", "web"];
type Cualquiera = "*";

const GRUPOS: Record<string, AppGestor[] | Cualquiera> = {
  // Tienda
  categories: ["tienda"], products: ["tienda"], orders: ["tienda"], installments: ["tienda"], revenue: ["tienda"], finance: ["tienda"],
  encargos: ["tienda"], quotes: ["tienda"], giftCards: ["tienda"], admin: ["tienda"],
  // World Fest
  patrocinantes: ["fest"], marca: ["fest"], boletosOnline: ["fest"], standTienda: ["fest"], stands: ["fest"], prensa: ["fest"], equipo: ["fest"],
  raid: ["fest"], koi: ["fest"], levelPass: ["fest"], tickets: ["fest"],
  // Cosplay Guild
  cosplay: ["guild"], comisiones: ["guild"],
  // Web y comunidad
  media: ["web"], imagenes: ["web"], campanas: ["web"], newsletter: ["web"], subscribers: ["web"], feedback: ["web"], faq: ["web"],
  popups: ["web"], linkBio: ["web"], blog: ["web"],
  // Comunes a cualquier gestor
  notifications: "*", push: "*", settings: "*",
};
/** Rutas sueltas que usa más de una app */
const RUTAS: Record<string, AppGestor[] | Cualquiera> = {
  "products.uploadImage": "*",           // subir imágenes (patrocinantes, blog, encargos…)
  "users.searchByEmail": ["tienda", "fest"], // buscar al cliente al anotar una venta o sumar a alguien al equipo
  "users.findByEmail": ["tienda", "fest"],
  "cosplay.getAllCosplayers": ["guild", "tienda"], // el código de referido de un pedido manual
};

export function appsDeUsuario(u: { role?: string | null; adminApps?: string | null } | null | undefined): AppGestor[] {
  if (!u) return [];
  if (u.role === "admin") return [...APPS_GESTOR];
  const lista = String(u.adminApps ?? "").split(",").map(x => x.trim());
  return APPS_GESTOR.filter(a => lista.includes(a));
}
export const esGestor = (u: { role?: string | null; adminApps?: string | null } | null | undefined) => appsDeUsuario(u).length > 0;

/** Ajustes que cambia cada app; lo que no está aquí (imágenes de la web) es de Web, y lo general es solo del administrador */
const CLAVES_GENERALES = /^(store_name|store_logo_height|store_logo_height_footer|texture_enabled|promo_bar_enabled|topbar_marquee_texts|social_|instagram_username|bs_rate)/;
export function appsDeClave(clave: string): AppGestor[] {
  if (CLAVES_GENERALES.test(clave)) return [];
  if (/^(hero_slide_\d_(title|subtitle|cta|cta_url)|showcase_|video_banner_)/.test(clave)) return ["tienda"];
  if (clave === "cosplay_kit_product_id") return ["guild"];
  if (clave === "lp_demo" || clave === "stands_whatsapp") return ["fest"]; // el número al que las tiendas escriben para pagar
  return ["web"];
}

/** ¿Puede esta persona usar esta ruta de administración? */
export function puedeUsarRuta(u: { role?: string | null; adminApps?: string | null } | null | undefined, ruta: string, input?: unknown): boolean {
  if (!u) return false;
  if (u.role === "admin") return true;
  const mias = appsDeUsuario(u);
  if (!mias.length) return false;
  const regla = RUTAS[ruta] ?? GRUPOS[ruta.split(".")[0]];
  if (!regla) return false;
  if (ruta === "settings.upsert") {
    const clave = String((input as { key?: unknown } | undefined)?.key ?? "");
    return appsDeClave(clave).some(a => mias.includes(a));
  }
  return regla === "*" || regla.some(a => mias.includes(a));
}

export async function asegurarColumnaGestores() {
  const db = await getDb();
  if (!db) return;
  try {
    const [c] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'adminApps'`) as unknown as [{ c: string }[]];
    if ((c ?? []).length === 0) {
      await db.execute(sql`ALTER TABLE users ADD COLUMN adminApps VARCHAR(100) NULL`);
      console.log("[Permisos] columna creada: users.adminApps");
    }
  } catch (e) {
    console.error("[Permisos] No se pudo preparar la columna de gestores:", e);
  }
}
