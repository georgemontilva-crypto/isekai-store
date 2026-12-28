/**
 * Los ajustes que la web entrega a cualquiera, sin sesión.
 *
 * Lista cerrada y aparte de la de edición (permisosAdmin.ts): que una app pueda
 * cambiar una imagen no quiere decir que la web la publique. Un ajuste sale solo si
 * una página pública lo dibuja y está aquí. Lo que tiene un momento para mostrarse
 * se decide en el servidor: mientras no llegue, ni el texto ni el enlace se envían.
 */
import { con } from "./permisosAdmin";

const PUBLICOS = new Set([
  // Toda la web
  "store_name", "store_logo_url", "store_logo_dark_url", "store_logo_height", "store_logo_height_footer", "texture_enabled", "promo_bar_enabled", "topbar_marquee_texts",
  "social_instagram", "social_facebook", "social_twitter", "social_youtube", "instagram_username", "bs_rate", "bs_rate_updated",
  "favicon_url", "icono_oficial", "textura_fondo", "textura_fondo_opacidad", "carga_textura", "lp_demo",
  // Tienda
  ...con(3, n => ["image", "title", "subtitle", "cta", "cta_url"].map(c => `hero_slide_${n}_${c}`)),
  ...con(3, n => ["category", "title", "cta", "image", "image_mobile"].map(c => `showcase_${n}_${c}`)),
  ...con(3, n => [`sale_banner_${n}_image`, `sale_banner_${n}_image_mobile`]),
  ...["video_url", "title", "subtitle", "cta", "cta_url"].map(c => `video_banner_${c}`),
  // Páginas
  "nosotros_hero_image", "nosotros_about_image", "nosotros_mision_image", "nosotros_filosofia_image", ...con(5, n => [`nosotros_gallery_${n}`]),
  "guild_proposito_foto", "guild_proposito_bg", "cosplay_hero_image", "cosplay_cta_image", "cosplay_guild_banner", "faq_image", "rp_fondo",
  ...["fondo", "hero", "media", "previa", "cierre"].map(c => `invitacion_${c}_image`),
  "linkbio_avatar_image", "linkbio_banner_image", "linkbio_bottom_image", "linkbio_bio_text",
  // Portada del Fest
  "worldfest_hero_image", "wf_hero_figura", "wf_hero_bg", "wf_mundo_bg", "wf_raid_jefe", "wf_boss_koi",
]);

/** La recompensa del raid: aparece cuando la comunidad derrota al jefe */
const DEL_JEFE = ["wf_raid_recompensa", "wf_raid_recompensa_en", "wf_raid_recompensa_img"];

/**
 * Lo que el panel guarda de un invitado sale solo con su marca en "1" y un nombre de
 * verdad, sea cual sea su lugar: un lugar se puede volver a usar para otra persona. En
 * blanco no se envía nada, y la portada muestra a quien ella misma ya tiene presentado
 * (ANUNCIADOS, en HomeEvento.tsx) o la tarjeta oculta. Cualquier otro valor lo oculta.
 */
const CON_LETRAS = new RegExp("[\\p{L}\\p{N}]", "u");
function invitado(n: number, todos: Record<string, string>): [string, string][] {
  const clave = (c: string) => `wf_invitado_${n}_${c}`, valor = (c: string) => (todos[clave(c)] ?? "").trim();
  const marca = valor("revelado");
  if (marca !== "" && marca !== "1") return [[clave("revelado"), "0"]];
  if (marca === "" || !CON_LETRAS.test(valor("nombre"))) return [];
  return [[clave("revelado"), "1"], ...["nombre", "rango", "foto"].filter(c => valor(c)).map((c): [string, string] => [clave(c), valor(c)])];
}

/** `jefeDerrotado` se consulta solo si hay una recompensa cargada. Si falla, la recompensa no sale */
export async function ajustesPublicos(todos: Record<string, string>, jefeDerrotado: () => Promise<boolean>): Promise<Record<string, string>> {
  const recompensa = DEL_JEFE.filter(k => todos[k]);
  const caido = recompensa.length > 0 && (await jefeDerrotado().catch(() => false));
  return Object.fromEntries([
    ...Object.entries(todos).filter(([k]) => PUBLICOS.has(k)),
    ...(caido ? recompensa.map((k): [string, string] => [k, todos[k]]) : []),
    ...[1, 2, 3].flatMap(n => invitado(n, todos)),
  ]);
}
