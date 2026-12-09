/**
 * Qué app se está viendo, según la dirección por la que se entró:
 *
 *   equipo.isekaiworld.co → la app del Equipo (tiendas y personal del evento)
 *   admin.isekaiworld.co  → la app de Administración
 *   guild.isekaiworld.co  → la app del Cosplay Guild (portal de los cosplayers)
 *   pass.isekaiworld.co   → la app del Level Pass (boletos, rango y misiones)
 *   cualquier otra        → la web pública
 *
 * Todas salen del mismo servidor; solo cambia lo que se muestra. Quien
 * entra por una app no ve la web ni tiene enlaces hacia ella.
 *
 * ES_APP son las apps CERRADAS (Equipo y Admin): se entra por su puerta, con
 * el correo que tiene el rol. El Guild es una app ABIERTA: se entra con la
 * cuenta de siempre (correo o Google).
 */
export type AppActual = "web" | "equipo" | "admin" | "guild" | "pass";

const anfitrion = typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";

export const APP: AppActual = anfitrion.startsWith("equipo.") ? "equipo" : anfitrion.startsWith("admin.") ? "admin" : anfitrion.startsWith("guild.") ? "guild" : anfitrion.startsWith("pass.") ? "pass" : "web";
export const ES_APP = APP === "equipo" || APP === "admin";
export const ES_GUILD = APP === "guild";
export const ES_PASS = APP === "pass";

/** Enlace a una página de la web pública desde cualquier app */
export const enLaWeb = (ruta: string): string => (APP === "web" ? ruta : `https://www.isekaiworld.co${ruta}`);

/**
 * El enlace del correo puede traer «clave=1»: la persona llegó para crear su
 * clave (primera vez o la olvidó). Se anota aquí, al cargar, porque la
 * dirección se limpia enseguida.
 */
try {
  if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("clave") === "1") {
    sessionStorage.setItem("iw_crear_clave", "1");
  }
} catch { /* modo privado */ }
