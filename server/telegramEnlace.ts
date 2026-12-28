/**
 * Saber cuál es el chat privado de George, sin fiarse del primero que escriba.
 *
 *   1. Un administrador con sesión abre el panel y pide un enlace. Lleva un código
 *      al azar, de un solo uso, que vence en 10 minutos.
 *   2. Lo toca en su teléfono: Telegram le manda al bot «/start <código>».
 *   3. El mismo administrador pulsa «Comprobar» y el panel le muestra el número de
 *      ese chat, solo si el código coincide y el chat es privado.
 *   4. Él lo pone a mano en Railway (TELEGRAM_ADMIN_CHAT_ID).
 *
 * El servidor nunca se queda con el chat ni cambia el destino por su cuenta. Lo que
 * escriban otras personas al bot se descarta sin contestar ni registrarse.
 */
import crypto from "crypto";
import { configAvisos, llamarTelegram } from "./avisosTelegram";

/** Solo cambia en un entorno de pruebas, que usa su propio bot */
export const BOT = /^\w{5,32}$/.test(process.env.TELEGRAM_BOT_USERNAME ?? "") ? process.env.TELEGRAM_BOT_USERNAME! : "Isekaiworldfestbot";
const VIGENCIA_MS = 10 * 60_000;
const MAX_COMPROBACIONES = 20;

type Reto = { huella: Buffer; admin: number; creado: number; usos: number };
let reto: Reto | null = null;
const huellaDe = (s: string) => crypto.createHash("sha256").update(s).digest();
const FALLO: Record<string, string> = {
  http_401: "Telegram no reconoce el token. Revísalo en Railway.", http_404: "Telegram no reconoce el token. Revísalo en Railway.",
  http_409: "El bot está conectado a otro programa. Desconéctalo y vuelve a intentar.",
};
const fallo = (codigo: string) => new Error(FALLO[codigo] ?? "Telegram no respondió. Intenta de nuevo en un momento.");

export async function iniciarEnlace(admin: number, ahora = Date.now()) {
  const { token } = configAvisos();
  if (!token) throw new Error("Primero pon TELEGRAM_BOT_TOKEN en Railway");
  const yo = await llamarTelegram(token, "getMe", {});
  if (!yo.ok) throw fallo(yo.codigo);
  if (!yo.resultado?.is_bot || String(yo.resultado.username).toLowerCase() !== BOT.toLowerCase()) throw new Error(`El token de Railway es de otro bot, no de @${BOT}`);
  const codigo = crypto.randomBytes(24).toString("base64url");
  reto = { huella: huellaDe(codigo), admin, creado: ahora, usos: 0 }; // el anterior deja de servir
  return { enlace: `https://t.me/${BOT}?start=${codigo}`, venceEn: new Date(ahora + VIGENCIA_MS).toISOString() };
}

export type Enlace = { encontrado: false } | { encontrado: true; chatId: string; nombre: string; yaConfigurado: boolean };
export async function comprobarEnlace(admin: number, ahora = Date.now()): Promise<Enlace> {
  const c = configAvisos(), r = reto;
  if (!c.token) throw new Error("Primero pon TELEGRAM_BOT_TOKEN en Railway");
  if (!r || r.admin !== admin) throw new Error("Pide un enlace nuevo");
  if (ahora - r.creado > VIGENCIA_MS || ++r.usos > MAX_COMPROBACIONES) { reto = null; throw new Error("El enlace venció. Pide uno nuevo."); }

  let offset: number | undefined;
  for (let pagina = 0; pagina < 10; pagina++) {
    const res = await llamarTelegram(c.token, "getUpdates", { limit: 100, timeout: 0, allowed_updates: ["message"], ...(offset === undefined ? {} : { offset }) });
    if (!res.ok) throw fallo(res.codigo);
    const lista = Array.isArray(res.resultado) ? res.resultado : [];
    if (!lista.length) break;
    offset = Math.max(...lista.map((u: any) => Number(u.update_id))) + 1;
    for (const u of lista) {
      const msj = u?.message, codigo = /^\/start ([A-Za-z0-9_-]{32})$/.exec(String(msj?.text ?? ""))?.[1];
      if (!codigo || !crypto.timingSafeEqual(huellaDe(codigo), r.huella)) continue;
      // Un chat privado tiene el mismo número que la persona que escribe
      if (msj.chat?.type !== "private" || msj.from?.is_bot || msj.chat.id !== msj.from?.id || !/^[1-9]\d{4,15}$/.test(String(msj.chat.id))) continue;
      if (reto !== r) throw new Error("Pide un enlace nuevo");
      reto = null; // un solo uso
      await llamarTelegram(c.token, "getUpdates", { offset, limit: 1, timeout: 0 }); // da por leídos los mensajes
      const chatId = String(msj.chat.id);
      return { encontrado: true, chatId, nombre: String(msj.from.first_name ?? "").slice(0, 60), yaConfigurado: chatId === c.chat };
    }
  }
  return { encontrado: false };
}
