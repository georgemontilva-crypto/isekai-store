/**
 * Emparejar el chat privado de George, sin fiarse del primero que escriba.
 *
 *   1. Un administrador con acceso completo pide un enlace en el panel. Lleva un
 *      código al azar, de un solo uso, que vence en 10 minutos.
 *   2. Lo toca en su teléfono: Telegram le manda al bot «/start <código>».
 *   3. Pulsa «Comprobar» y el panel le muestra el número de ese chat, solo si el
 *      código coincide y el chat es privado. Queda guardado que él lo verificó con
 *      este token.
 *   4. Lo pone a mano en Railway (TELEGRAM_ADMIN_CHAT_ID).
 *
 * Hacen falta las dos cosas: el emparejamiento guardado y la variable. Otro
 * administrador puede emparejar su propio chat, pero no desviar los avisos (no
 * cambia la variable) ni cortar los de George (cada emparejamiento es una fila).
 * Lo que escriban los demás al bot se descarta sin contestar ni registrarse.
 */
import crypto from "crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { conCandadoDb } from "./conexion";
import { BOT, configAvisos, huellaToken, identidadDelBot, llamarTelegram } from "./avisosTelegram";

const VIGENCIA_MIN = 10;
const MAX_COMPROBACIONES = 20;

const huellaDe = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const FALLO: Record<string, string> = {
  http_401: "Telegram no reconoce el token. Revísalo en Railway.", http_404: "Telegram no reconoce el token. Revísalo en Railway.",
  http_409: "El bot está conectado a otro programa. Desconéctalo y vuelve a intentar.",
  otro_bot: `El token de Railway es de otro bot, no de @${BOT}`,
};
const fallo = (codigo: string) => new Error(FALLO[codigo] ?? "Telegram no respondió. Intenta de nuevo en un momento.");

async function preparar() {
  const { token, chat } = configAvisos(), db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  if (!token) throw new Error("Primero pon TELEGRAM_BOT_TOKEN en Railway");
  return { db, token, chat, tokenHuella: huellaToken(token) };
}

export async function iniciarEnlace(admin: number) {
  const { db, token, tokenHuella } = await preparar();
  const mal = await identidadDelBot(token);
  if (mal) throw fallo(mal.codigo);
  // Los códigos anteriores de este administrador dejan de servir; los de otros, no
  await db.execute(sql`DELETE FROM festAvisosEnlaces WHERE verificadoEn IS NULL AND (adminId = ${admin} OR venceEn < NOW() - INTERVAL 1 DAY)`);
  const codigo = crypto.randomBytes(24).toString("base64url");
  await db.execute(sql`INSERT INTO festAvisosEnlaces (adminId, codigoHuella, tokenHuella, venceEn) VALUES (${admin}, ${huellaDe(codigo)}, ${tokenHuella}, NOW() + INTERVAL ${VIGENCIA_MIN} MINUTE)`);
  return { enlace: `https://t.me/${BOT}?start=${codigo}`, venceEn: new Date(Date.now() + VIGENCIA_MIN * 60_000).toISOString() };
}

export type Enlace = { encontrado: false } | { encontrado: true; chatId: string; nombre: string; yaConfigurado: boolean };
export async function comprobarEnlace(admin: number): Promise<Enlace> {
  const { db, token, chat, tokenHuella } = await preparar();
  const mio = async () => ((await db.execute(sql`SELECT id, chatId, nombre, comprobaciones, venceEn > NOW() AS vigente FROM festAvisosEnlaces
    WHERE adminId = ${admin} AND tokenHuella = ${tokenHuella} ORDER BY id DESC LIMIT 1`)) as any)[0][0];
  const f = await mio();
  if (!f) throw new Error("Pide un enlace nuevo");
  if (!Number(f.vigente) || Number(f.comprobaciones) >= MAX_COMPROBACIONES) throw new Error("El enlace venció. Pide uno nuevo.");
  await db.execute(sql`UPDATE festAvisosEnlaces SET comprobaciones = comprobaciones + 1 WHERE id = ${f.id}`);
  // Telegram no deja leer a dos a la vez: uno solo entre todos los servidores. Mientras espera, el otro pudo encontrar mi código
  if (!f.chatId) await conCandadoDb("telegram-mensajes", 15, async () => { if (!(await mio())?.chatId) await leerMensajes(token, tokenHuella); });
  const r = await mio();
  return r?.id === f.id && r.chatId ? { encontrado: true, chatId: String(r.chatId), nombre: String(r.nombre ?? ""), yaConfigurado: String(r.chatId) === chat } : { encontrado: false };
}

/** Lee lo que le escribieron al bot y verifica los códigos que encuentre, sean del administrador que sea: leídos, Telegram los borra */
async function leerMensajes(token: string, tokenHuella: string) {
  const db = (await getDb())!;
  let offset: number | undefined;
  for (let pagina = 0; pagina < 10; pagina++) {
    const res = await llamarTelegram(token, "getUpdates", { limit: 100, timeout: 0, allowed_updates: ["message"], ...(offset === undefined ? {} : { offset }) });
    if (!res.ok) throw fallo(res.codigo);
    const lista = Array.isArray(res.resultado) ? res.resultado : [];
    if (!lista.length) return;
    for (const u of lista) {
      const msj = u?.message, codigo = /^\/start ([A-Za-z0-9_-]{32})$/.exec(String(msj?.text ?? ""))?.[1];
      // Un chat privado tiene el mismo número que la persona que escribe
      if (!codigo || msj.chat?.type !== "private" || msj.from?.is_bot || msj.chat.id !== msj.from?.id || !/^[1-9]\d{4,15}$/.test(String(msj.chat.id))) continue;
      await db.execute(sql`UPDATE festAvisosEnlaces SET chatId = ${String(msj.chat.id)}, nombre = ${String(msj.from.first_name ?? "").slice(0, 60)}, verificadoEn = NOW()
        WHERE codigoHuella = ${huellaDe(codigo)} AND tokenHuella = ${tokenHuella} AND chatId IS NULL AND venceEn > NOW()`);
    }
    offset = Math.max(...lista.map((u: any) => Number(u.update_id))) + 1; // al pedir la página siguiente, esta se da por leída
  }
}
