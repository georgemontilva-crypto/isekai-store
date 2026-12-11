import type { Request } from "express";

/**
 * Apps aparte que salen del mismo servidor, según la dirección de entrada:
 *   equipo.isekaiworld.co → app del Equipo (tiendas y personal del evento)
 *   admin.isekaiworld.co  → app de Administración
 *   guild.isekaiworld.co  → app del Cosplay Guild (el portal de los cosplayers)
 *   pass.isekaiworld.co   → app del Level Pass (boletos, rango y misiones de quien va al Fest)
 *   marcas.isekaiworld.co → portal de las marcas patrocinantes
 *   tienda.isekaiworld.co → la tienda (catálogo, productos, carrito, pedidos)
 *
 * Equipo y Admin son apps CERRADAS: solo entra el correo con rol, por su
 * puerta (clave o huella). El Guild es una app ABIERTA: se entra con la cuenta
 * de siempre (correo o Google), igual que en la web.
 */
export type AppDeHost = "web" | "equipo" | "admin" | "guild" | "pass" | "marcas" | "tienda";
export type AppCerrada = "equipo" | "admin";
export const esAppCerrada = (app: AppDeHost): app is AppCerrada => app === "equipo" || app === "admin";

export function anfitrion(req: Request): string {
  const reenviado = String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim();
  return (reenviado || req.headers.host || "").toLowerCase().replace(/:\d+$/, "");
}

export function appDeHost(req: Request): AppDeHost {
  const h = anfitrion(req);
  return h.startsWith("equipo.") ? "equipo" : h.startsWith("admin.") ? "admin" : h.startsWith("guild.") ? "guild" : h.startsWith("pass.") ? "pass" : h.startsWith("marcas.") ? "marcas" : h.startsWith("tienda.") ? "tienda" : "web";
}

/**
 * Dirección a la que debe volver el enlace de entrada del correo: la de la
 * app desde la que se pidió, para que la sesión quede abierta ahí mismo.
 * Solo se aceptan las direcciones propias; cualquier otra cosa vuelve a la web.
 */
export function origenParaEnlace(req: Request): string {
  const h = anfitrion(req);
  if (/^(equipo|admin|guild|pass|marcas|tienda)\.isekaiworld\.co$/.test(h)) return `https://${h}`;
  // Pruebas en la propia máquina (equipo.localhost, admin.localhost, guild.localhost)
  if (process.env.NODE_ENV !== "production" && /^(equipo|admin|guild|pass|marcas|tienda)\.localhost$/.test(h)) return `http://${req.headers.host}`;
  return "https://www.isekaiworld.co";
}

/**
 * ¿Ya responde cada app en su propia dirección?
 *
 * Mientras una dirección no funcione (el dominio sin conectar, un registro
 * mal puesto), la web sigue dando la entrada de siempre: nadie se queda sin
 * su panel. En cuanto responde, la web retira esos accesos y las direcciones
 * viejas llevan a la app. Se comprueba solo, sin tocar nada a mano.
 */
export type AppAparte = "equipo" | "admin" | "guild" | "pass" | "marcas" | "tienda";
const APPS_APARTE = ["equipo", "admin", "guild", "pass", "marcas", "tienda"] as const;
const DIRECCION: Record<AppAparte, string> = {
  equipo: (process.env.URL_APP_EQUIPO || "https://equipo.isekaiworld.co").replace(/\/+$/, ""),
  admin: (process.env.URL_APP_ADMIN || "https://admin.isekaiworld.co").replace(/\/+$/, ""),
  guild: (process.env.URL_APP_GUILD || "https://guild.isekaiworld.co").replace(/\/+$/, ""),
  pass: (process.env.URL_APP_PASS || "https://pass.isekaiworld.co").replace(/\/+$/, ""),
  marcas: (process.env.URL_APP_MARCAS || "https://marcas.isekaiworld.co").replace(/\/+$/, ""),
  tienda: (process.env.URL_APP_TIENDA || "https://tienda.isekaiworld.co").replace(/\/+$/, ""),
};
const activa: Record<AppAparte, boolean> = { equipo: false, admin: false, guild: false, pass: false, marcas: false, tienda: false };
const fallos: Record<AppAparte, number> = { equipo: 0, admin: 0, guild: 0, pass: 0, marcas: 0, tienda: 0 };

/** Dirección de una app aparte (funcione ya o no) */
export const direccionDeApp = (app: AppAparte): string => DIRECCION[app];
/** ¿Ya responde esa app en su dirección? */
export const appActiva = (app: AppAparte): boolean => activa[app];

/** La dirección de cada app si ya funciona; si no, null */
export function appsActivas(): Record<AppAparte, string | null> {
  return {
    equipo: activa.equipo ? DIRECCION.equipo : null,
    admin: activa.admin ? DIRECCION.admin : null,
    guild: activa.guild ? DIRECCION.guild : null,
    pass: activa.pass ? DIRECCION.pass : null,
    marcas: activa.marcas ? DIRECCION.marcas : null,
    tienda: activa.tienda ? DIRECCION.tienda : null,
  };
}

/** Enlace para un correo: a la app si ya funciona, si no a la web de siempre */
export function enlaceDeApp(app: AppAparte, ruta: string): string {
  return `${activa[app] ? DIRECCION[app] : "https://www.isekaiworld.co"}${ruta}`;
}

async function responde(app: AppAparte): Promise<boolean> {
  try {
    const r = await fetch(`${DIRECCION[app]}/api/app-ping`, { signal: AbortSignal.timeout(8000), redirect: "error", cache: "no-store" });
    if (!r.ok) return false;
    const j = (await r.json()) as { app?: string };
    // Tiene que contestar ESTE servidor reconociéndose como esa app
    return j?.app === app;
  } catch { return false; }
}

export function vigilarApps() {
  const revisar = async () => {
    for (const app of APPS_APARTE) {
      const ok = await responde(app);
      if (ok) {
        fallos[app] = 0;
        if (!activa[app]) { activa[app] = true; console.log(`[Apps] ${DIRECCION[app]} ya responde: la web deja de dar ese acceso`); }
      } else if (activa[app] && ++fallos[app] >= 3) {
        // Tres fallos seguidos: la dirección se cayó, la web vuelve a dar la entrada
        activa[app] = false; fallos[app] = 0;
        console.warn(`[Apps] ${DIRECCION[app]} dejó de responder: la web vuelve a dar ese acceso`);
      }
    }
  };
  setTimeout(() => void revisar(), 8_000);
  setInterval(() => void revisar(), 2 * 60_000).unref?.();
}

/**
 * La tienda en su propia dirección (tienda.isekaiworld.co).
 *
 * Estas rutas de la web son de la tienda. Cuando la dirección de la tienda
 * responde, la web las manda allá: /tienda pasa a ser la portada de la tienda
 * y el resto conserva su ruta.
 */
export const RUTAS_TIENDA = /^\/(tienda|catalog|product|checkout|account|collections|cotizacion|encargo)(\/|$)/;
/** Rutas con sesión: se pasa con un pase para no tener que volver a entrar */
export const RUTAS_TIENDA_CON_SESION = /^\/(checkout|account|cotizacion)(\/|$)/;
export const rutaEnTienda = (ruta: string) => ruta.replace(/^\/tienda(?=\/|\?|$)/, "") || "/";

/** Enlace a la tienda para un correo: a su dirección si ya funciona, si no a la web */
export function enlaceTienda(ruta: string): string {
  return activa.tienda ? `${DIRECCION.tienda}${rutaEnTienda(ruta)}` : `https://www.isekaiworld.co${ruta}`;
}
