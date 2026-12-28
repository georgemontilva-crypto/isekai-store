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

/**
 * Qué ajustes cambia cada app, con la clave exacta. Es una lista cerrada: lo que no
 * está aquí (la tasa, la identidad, los datos internos de otros módulos o una clave
 * nueva) lo lee y lo cambia solo el administrador.
 */
export const con = (n: number, claves: (i: number) => string[]) => Array.from({ length: n }, (_, i) => claves(i + 1)).flat();
const AJUSTES: Record<AppGestor, string[]> = {
  tienda: [
    ...con(3, n => ["title", "subtitle", "cta", "cta_url"].map(c => `hero_slide_${n}_${c}`)),
    ...con(3, n => ["category", "title", "cta", "image", "image_mobile"].map(c => `showcase_${n}_${c}`)),
    ...["video_url", "title", "subtitle", "cta", "cta_url"].map(c => `video_banner_${c}`),
  ],
  fest: ["lp_demo", "stands_whatsapp"], // el número al que las tiendas escriben para pagar
  guild: ["cosplay_kit_product_id"],
  // Los espacios de Imágenes y video (ImageSlots.tsx) y el texto del link in bio
  web: [
    "store_logo_url", "store_logo_dark_url", "email_logo_url", "favicon_url", "pwa_icon_url", "icono_oficial", "textura_fondo", "carga_textura",
    ...con(3, n => [`hero_slide_${n}_image`, `sale_banner_${n}_image`, `sale_banner_${n}_image_mobile`]),
    "brand_story_image", "product_sidebar_banner_image", "giftcard_template", "faq_image",
    "nosotros_hero_image", "nosotros_about_image", "nosotros_mision_image", "nosotros_filosofia_image", ...con(5, n => [`nosotros_gallery_${n}`]),
    "guild_proposito_foto", "guild_proposito_bg", "cosplay_hero_image", "cosplay_cta_image", "cosplay_guild_banner", "cosplay_apply_banner",
    "worldfest_hero_image", "wf_hero_figura", "wf_hero_bg", "wf_mundo_bg", "wf_intro_bg", "wf_premio_image", "wf_raid_jefe", "wf_raid_recompensa_img", "wf_boss_koi", "rp_fondo",
    ...con(3, n => [`wf_invitado_${n}_foto`, `wf_slide_${n}_image`]),
    ...["fondo", "hero", "media", "previa", "cierre"].map(c => `invitacion_${c}_image`),
    "linkbio_avatar_image", "linkbio_banner_image", "linkbio_bottom_image", "linkbio_bio_text",
  ],
};
const APP_DE_AJUSTE = new Map(APPS_GESTOR.flatMap(a => AJUSTES[a].map(k => [k, a] as const)));
export function appsDeClave(clave: string): AppGestor[] {
  const app = APP_DE_AJUSTE.get(clave);
  return app ? [app] : [];
}

/** Lo que una app necesita ver en su pantalla aunque lo cambie otra */
const LEE_TAMBIEN = new Map<string, AppGestor>([["giftcard_template", "tienda"]]); // el fondo de sus tarjetas de regalo

type Persona = { role?: string | null; adminApps?: string | null } | null | undefined;
/** Los ajustes que esta persona ve en el panel: el administrador, todos; un gestor, los de sus apps */
export function ajustesDelPanel(u: Persona, todos: Record<string, string>): Record<string, string> {
  if (u?.role === "admin") return todos;
  const mias = appsDeUsuario(u);
  return Object.fromEntries(Object.entries(todos).filter(([k]) => [...appsDeClave(k), LEE_TAMBIEN.get(k)].some(a => a && mias.includes(a))));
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
