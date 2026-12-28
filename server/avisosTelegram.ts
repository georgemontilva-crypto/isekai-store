/**
 * Avisos privados de pagos de stands por Telegram (@Isekaiworldfestbot).
 *
 *   1. El aviso se anota en `festAvisosTelegram` DENTRO de la misma transacción
 *      que guarda el pago (bandeja de salida): si el pago se deshace, el aviso
 *      también. Los datos se copian de las tablas, no de lo que mandó el navegador.
 *   2. Después del commit, un despachador aparte los envía. Que Telegram falle o
 *      tarde no frena ni deshace un pago.
 *
 * Un solo destino. Para que salga algo tienen que coincidir a la vez las variables
 * del servidor (interruptor, token y chat) y un emparejamiento guardado que hizo un
 * administrador con ESE token y ESE chat (telegramEnlace.ts). Cambiar cualquiera de
 * los dos, sin volver a emparejar, lo deja cerrado.
 *
 * El mensaje lleva el código del stand, montos, fecha y estado. Nunca la tienda,
 * el contacto, el correo, el teléfono, la cédula, la referencia ni el comprobante.
 *
 * Entrega «al menos una vez»: si el servidor se cae justo después de que Telegram
 * recibe un aviso y antes de anotarlo, puede llegar repetido, con el mismo número.
 * Telegram no ofrece una clave para evitarlo; perder un aviso de pago sería peor.
 */
import crypto from "crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { ENV } from "./_core/env";
import type { Ejecutor } from "./conexion";
import { errnoDe } from "./errores";
import { esquemaListo } from "./esquemaEstado";
import { enTransaccion, escribir, type Tx } from "./transaccion";

export type TipoAviso = "reportado" | "abono" | "liquidado" | "rechazado";
export type AvisoGuardado = {
  id: number; tipo: TipoAviso | "prueba"; stand: string; monto: number; saldo: number; moneda: string; conComprobante: boolean; ocurrioEn: Date; repetido?: boolean;
};

export const MAX_INTENTOS = 8;
/** Pasado este tiempo el aviso ya no es noticia: no se envía (p. ej. si estuvo mal configurado varios días) */
export const HORAS_VIGENCIA = 48;
/** Un pago con Binance suele verificarse solo en segundos: se espera antes de pedir que alguien lo valide */
export const ESPERA_VERIFICACION_S = 120;
/** Un envío tarda 10 s como mucho; el turno se renueva antes de cada uno */
const TURNO_S = 60;
/** Telegram pide cerca de un mensaje por segundo en cada chat */
export const ritmo = { ms: 1100 };
const CADA_MS = 15_000;

// ─── Configuración (solo variables del servidor) ───────────────────────────
/** Se lee en cada uso. Apagado salvo que diga exactamente «true». Un chat de grupo o canal (número negativo) no se acepta */
export function configAvisos(env: NodeJS.ProcessEnv = process.env) {
  const token = (env.TELEGRAM_BOT_TOKEN ?? "").trim(), chat = (env.TELEGRAM_ADMIN_CHAT_ID ?? "").trim();
  const c = {
    encendido: env.PAYMENTS_ALERTS_ENABLED?.trim() === "true",
    token: /^\d{6,14}:[A-Za-z0-9_-]{30,80}$/.test(token) ? token : null,
    chat: /^[1-9]\d{4,15}$/.test(chat) ? chat : null,
  };
  return { ...c, completo: Boolean(c.encendido && c.token && c.chat) };
}

/** El bot que esperamos. Solo cambia en un entorno de pruebas, que usa el suyo */
export const BOT = /^\w{5,32}$/.test(process.env.TELEGRAM_BOT_USERNAME ?? "") ? process.env.TELEGRAM_BOT_USERNAME! : "Isekaiworldfestbot";

/** Marca del token para reconocerlo sin guardarlo. Sin JWT_SECRET no se puede leer ni adivinar */
export const huellaToken = (token: string) => crypto.createHmac("sha256", ENV.cookieSecret).update(`telegram:${BOT.toLowerCase()}:${token}`).digest("hex");

/** ¿Un administrador, que lo sigue siendo, emparejó este token con este chat? */
export async function destinoVerificado(c = configAvisos()): Promise<boolean> {
  const db = await getDb();
  if (!db || !c.token || !c.chat || !ENV.cookieSecret) return false;
  return filas(await db.execute(sql`SELECT 1 FROM festAvisosEnlaces e JOIN users u ON u.id = e.adminId AND u.role = 'admin'
    WHERE e.tokenHuella = ${huellaToken(c.token)} AND e.chatId = ${c.chat} AND e.verificadoEn IS NOT NULL LIMIT 1`)).length > 0;
}

/** ¿El token es de nuestro bot? Devuelve null si lo es, o el código del fallo */
export async function identidadDelBot(token: string): Promise<{ codigo: string; esperar?: number } | null> {
  const r = await llamarTelegram(token, "getMe", {});
  if (!r.ok) return r;
  const yo = r.resultado;
  return yo?.is_bot === true && String(yo.id) === token.split(":")[0] && String(yo.username).toLowerCase() === BOT.toLowerCase() ? null : { codigo: "otro_bot" };
}

const filas = <T>(r: unknown): T[] => ((r as [T[]])?.[0] ?? []) as T[];
const afectadas = (r: unknown) => Number((r as any)?.[0]?.affectedRows ?? 0);

export async function asegurarTablaAvisos(db: Ejecutor) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festAvisosTelegram (
    id int AUTO_INCREMENT PRIMARY KEY,
    evento varchar(80) NOT NULL,
    tipo varchar(20) NOT NULL,
    pagoId int NULL,
    stand varchar(10) NOT NULL,
    monto decimal(10,2) NOT NULL,
    saldo decimal(10,2) NOT NULL,
    moneda char(3) NOT NULL DEFAULT 'USD',
    conComprobante tinyint NOT NULL DEFAULT 0,
    ocurrioEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    estado varchar(20) NOT NULL DEFAULT 'pendiente',
    intentos int NOT NULL DEFAULT 0,
    proximoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    codigo varchar(40) NULL,
    repetido tinyint NOT NULL DEFAULT 0,
    enviadoEn timestamp NULL,
    UNIQUE KEY uniq_aviso_evento (evento),
    INDEX idx_aviso_cola (estado, id)
  )`);
  // Una sola fila: quién está enviando y hasta cuándo hay que esperar. Vale para todos los avisos y todos los servidores
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festAvisosTurno (
    id tinyint PRIMARY KEY,
    turno char(36) NULL,
    turnoHasta timestamp(3) NULL,
    pausaHasta timestamp(3) NULL,
    motivo varchar(40) NULL
  )`);
  await db.execute(sql`INSERT IGNORE INTO festAvisosTurno (id) VALUES (1)`);
  // Emparejamientos: del token solo la huella, y del código solo su resumen
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festAvisosEnlaces (
    id int AUTO_INCREMENT PRIMARY KEY,
    adminId int NOT NULL,
    codigoHuella char(64) NOT NULL,
    tokenHuella char(64) NOT NULL,
    creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    venceEn timestamp NOT NULL,
    comprobaciones int NOT NULL DEFAULT 0,
    chatId varchar(20) NULL,
    nombre varchar(60) NULL,
    verificadoEn timestamp NULL,
    UNIQUE KEY uniq_enlace_codigo (codigoHuella),
    INDEX idx_enlace_destino (tokenHuella, chatId)
  )`);
}

// ─── 1. Anotar (dentro de la transacción del pago) ─────────────────────────
/**
 * Anota el aviso de un pago con lo que ya quedó escrito en esta transacción.
 * El identificador sale del pago y del suceso: repetirlo no crea otro.
 *
 * Con los avisos encendidos, si no se puede anotar se deshace el pago entero y la
 * persona lo intenta de nuevo: es la base la que falla, no Telegram, y guardar el
 * pago perdiendo su aviso sin que nadie se entere es peor.
 */
export async function anotarAviso(tx: Tx, tipo: TipoAviso, pagoId: number, esperaSegundos = 0) {
  if (!configAvisos().encendido) return;
  await tx.execute(sql`INSERT INTO festAvisosTelegram (evento, tipo, pagoId, stand, monto, saldo, conComprobante, proximoEn)
    SELECT CONCAT('pago:', p.id, ':', ${tipo}), ${tipo}, p.id, s.numero, p.monto, GREATEST(0, r.precio - r.pagado),
      p.comprobanteUrl IS NOT NULL AND p.comprobanteUrl <> '', NOW() + INTERVAL ${esperaSegundos} SECOND
    FROM festStandPagos p JOIN festStandReservas r ON r.id = p.reservaId JOIN festStands s ON s.id = r.standId
    WHERE p.id = ${pagoId}
    ON DUPLICATE KEY UPDATE evento = festAvisosTelegram.evento`);
  // Ya se decidió sobre este pago: si «por validar» seguía en la cola, ya no sale
  if (tipo !== "reportado") await tx.execute(sql`UPDATE festAvisosTelegram SET estado = 'omitido', codigo = 'ya_revisado' WHERE evento = ${`pago:${pagoId}:reportado`} AND estado = 'pendiente'`);
}

// ─── El mensaje ────────────────────────────────────────────────────────────
export const PANEL_STANDS = `${(process.env.URL_APP_ADMIN || "https://admin.isekaiworld.co").replace(/\/+$/, "")}/admin?tab=stands`;
const dinero = (n: number, moneda: string) => `${n.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")} ${moneda}`;
const cuando = (d: Date) => `${new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d)} (hora de Venezuela)`;

/** El mismo suceso lleva siempre el mismo número, también si se reenvía */
const numero = (a: AvisoGuardado) => `Aviso n.º ${a.id}${a.repetido ? " (reenvío: puede que ya te haya llegado)" : ""}`;

export function textoAviso(a: AvisoGuardado): string {
  if (a.tipo === "prueba") return ["🔔 Prueba de avisos", "Este chat recibirá los avisos de pagos de stands.", `Fecha: ${cuando(a.ocurrioEn)}`, "", numero(a)].join("\n");
  const [titulo, monto, saldo, estado] = {
    // Pudieron revisarlo mientras el mensaje viajaba: cuenta lo que pasó a esa hora, no cómo está ahora
    reportado: [a.conComprobante ? "🧾 Reportaron un pago con comprobante" : "🧾 Reportaron un pago sin comprobante", "Monto reportado", "Saldo en ese momento, sin contar este reporte", "por validar, sin confirmar. Puede haber cambiado: míralo en el panel"],
    abono: ["✅ Abono validado", "Monto validado", "Saldo en ese momento", "apartado, con saldo pendiente"],
    liquidado: ["🎉 Stand liquidado", "Último pago validado", "Saldo en ese momento", "pagado por completo"],
    rechazado: ["❌ Pago rechazado", "Monto rechazado", "Saldo en ese momento, sin contar este pago", "rechazado"],
  }[a.tipo];
  return [titulo, `Stand: ${a.stand}`, `${monto}: ${dinero(a.monto, a.moneda)}`, `${saldo}: ${dinero(a.saldo, a.moneda)}`, `Fecha: ${cuando(a.ocurrioEn)}`, `Estado en ese momento: ${estado}`,
    "", `Panel (pide tu sesión): ${PANEL_STANDS}`, numero(a)].join("\n");
}

// ─── Llamadas a Telegram ───────────────────────────────────────────────────
export type Respuesta = { ok: true; resultado: any } | { ok: false; codigo: string; esperar?: number };
/**
 * Telegram exige el token en la dirección de la llamada, que va cifrada y solo del
 * servidor a api.telegram.org. Por eso nunca se registra ni se devuelve la dirección,
 * el error original ni el texto de la respuesta: solo un código propio.
 */
export async function llamarTelegram(token: string, metodo: string, cuerpo: object, ms = 10_000): Promise<Respuesta> {
  let r: Response;
  try {
    r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo), redirect: "error", signal: AbortSignal.timeout(ms),
    });
  } catch (e: any) { return { ok: false, codigo: e?.name === "TimeoutError" ? "tiempo_agotado" : "sin_conexion" }; }
  const j: any = await r.json().catch(() => null);
  if (r.ok && j?.ok === true) return { ok: true, resultado: j.result };
  const espera = Number(j?.parameters?.retry_after);
  return { ok: false, codigo: `http_${r.status}`, ...(Number.isFinite(espera) && espera > 0 ? { esperar: Math.min(espera, 86_400) } : {}) };
}

/** Token o chat mal puestos, o el bot bloqueado: insistir cada pocos segundos no lo arregla */
const DE_CONFIGURACION = /^(http_40[134]|otro_bot)$/;
/** Pudo llegar aunque no nos lo confirmaran */
const DUDOSO = /^(tiempo_agotado|sin_conexion|http_5\d\d)$/;
/** 30 s, 1 min, 2 min… hasta 1 h, con algo de azar. Respeta la espera que pida Telegram */
export function segundosDeEspera(intentos: number, r: { codigo: string; esperar?: number }, azar = Math.random()): number {
  const base = Math.min(3600, 30 * 2 ** (intentos - 1)) * (0.8 + azar * 0.4);
  return Math.round(Math.max(base, r.esperar ?? 0, DE_CONFIGURACION.test(r.codigo) ? 900 : 0));
}

// ─── 2. Despachar (después del commit) ─────────────────────────────────────
/**
 * Un solo servidor envía a la vez: el que tiene el turno, guardado en la base. La
 * pausa también está en la base y es común a todos los avisos: si Telegram pide
 * esperar o falla, nadie envía nada hasta que se cumpla, ni otro servidor ni otro
 * aviso. Por eso salen en orden: uno no adelanta a otro anterior que está fallando.
 * La única excepción es el pago de Binance que espera su verificación automática.
 */
export type Resumen = { enviados: number; fallidos: number; reintentos: number };
let enCurso: Promise<Resumen> | null = null;
/** Última vez que Telegram confirmó de quién es el token */
let identidad: { huella: string; hasta: number } | null = null;

export function despacharAvisos(pausaMs = ritmo.ms): Promise<Resumen> {
  enCurso ??= despachar(pausaMs).finally(() => { enCurso = null; });
  return enCurso;
}

async function despachar(pausaMs: number): Promise<Resumen> {
  const total: Resumen = { enviados: 0, fallidos: 0, reintentos: 0 }, c = configAvisos(), db = await getDb();
  if (!c.completo || !db || !esquemaListo() || !(await destinoVerificado(c))) return total;
  const turno = crypto.randomUUID();
  if (!afectadas(await db.execute(sql`UPDATE festAvisosTurno SET turno = ${turno}, turnoHasta = NOW(3) + INTERVAL ${TURNO_S} SECOND
    WHERE id = 1 AND (turno IS NULL OR turnoHasta < NOW(3)) AND (pausaHasta IS NULL OR pausaHasta <= NOW(3))`))) return total;
  const pausar = (segundos: number, motivo: string | null) => escribir(sql`UPDATE festAvisosTurno SET pausaHasta = NOW(3) + INTERVAL ${Math.round(segundos * 1000) * 1000} MICROSECOND, motivo = ${motivo} WHERE id = 1 AND turno = ${turno}`);
  try {
    // El turno es nuestro: lo que siga «enviando» lo dejó a medias un servidor que se cayó. No sabemos si llegó
    await escribir(sql`UPDATE festAvisosTelegram SET estado = IF(intentos >= ${MAX_INTENTOS}, 'fallido', 'pendiente'), codigo = 'interrumpido', repetido = 1 WHERE estado = 'enviando'`);

    for (let i = 0; i < 20; i++) {
      const f = await tomarSiguiente(turno);
      if (!f) break;
      // Antes de mandar un dato de pagos, Telegram tiene que confirmar que el token es de nuestro bot
      const huella = huellaToken(c.token!);
      let mal: Awaited<ReturnType<typeof identidadDelBot>> = null;
      if (identidad?.huella !== huella || identidad.hasta < Date.now()) {
        mal = await identidadDelBot(c.token!);
        identidad = mal ? null : { huella, hasta: Date.now() + 10 * 60_000 };
      }
      const r: Respuesta = mal ? { ok: false, ...mal } : await llamarTelegram(c.token!, "sendMessage", {
        chat_id: c.chat, text: textoAviso({ id: f.id, tipo: f.tipo, stand: f.stand, monto: Number(f.monto), saldo: Number(f.saldo), moneda: f.moneda, conComprobante: Boolean(Number(f.conComprobante)), ocurrioEn: new Date(Number(f.ts) * 1000), repetido: Boolean(Number(f.repetido)) }),
        link_preview_options: { is_disabled: true }, protect_content: true,
      });
      console.log(`[Avisos] aviso=${f.id} tipo=${f.tipo} intento=${f.intentos} resultado=${r.ok ? "enviado" : r.codigo}`);
      if (r.ok) {
        await escribir(sql`UPDATE festAvisosTelegram SET estado = 'enviado', enviadoEn = NOW(), codigo = NULL WHERE id = ${f.id} AND estado = 'enviando'`);
        total.enviados++;
        await pausar(pausaMs / 1000, null);
        if (pausaMs) await new Promise(x => setTimeout(x, pausaMs));
        continue;
      }
      // El límite de Telegram y un token o chat mal puestos no son culpa del aviso: no le gastan intentos (vence a las 48 h)
      const deTodos = r.codigo === "http_429" || DE_CONFIGURACION.test(r.codigo) || mal !== null, fin = !deTodos && f.intentos >= MAX_INTENTOS;
      if (DE_CONFIGURACION.test(r.codigo)) identidad = null;
      await pausar(segundosDeEspera(deTodos ? 2 : f.intentos, r), r.codigo); // primero la pausa: si nos caemos aquí, se respeta
      await escribir(sql`UPDATE festAvisosTelegram SET estado = ${fin ? "fallido" : "pendiente"}, codigo = ${r.codigo}, intentos = intentos - ${deTodos ? 1 : 0},
        repetido = IF(${!mal && DUDOSO.test(r.codigo) ? 1 : 0}, 1, repetido) WHERE id = ${f.id} AND estado = 'enviando'`);
      fin ? total.fallidos++ : total.reintentos++;
      break;
    }
  } finally {
    await db.execute(sql`UPDATE festAvisosTurno SET turno = NULL, turnoHasta = NULL WHERE id = 1 AND turno = ${turno}`).catch(() => {});
  }
  return total;
}

type Tomado = { id: number; tipo: AvisoGuardado["tipo"]; pagoId: number | null; stand: string; monto: string; saldo: string; moneda: string; conComprobante: number; repetido: number; intentos: number; ts: number };
/**
 * El aviso más antiguo que toca enviar, marcado como «enviando». Todo se comprueba en
 * la misma transacción: que el turno siga siendo nuestro, que el destino siga
 * verificado y que un «por validar» siga sin validar. Aprobar o rechazar un pago
 * modifica esta misma fila, así que o lo quita de la cola antes, o pasa después.
 */
async function tomarSiguiente(turno: string): Promise<Tomado | null> {
  if (!configAvisos().completo || !(await destinoVerificado())) return null;
  return enTransaccion(async tx => {
    if (!afectadas(await tx.execute(sql`UPDATE festAvisosTurno SET turnoHasta = NOW(3) + INTERVAL ${TURNO_S} SECOND WHERE id = 1 AND turno = ${turno}`))) return null;
    for (;;) {
      const [f] = filas<Tomado & { viejo: number }>(await tx.execute(sql`SELECT *, UNIX_TIMESTAMP(ocurrioEn) AS ts, ocurrioEn < NOW() - INTERVAL ${HORAS_VIGENCIA} HOUR AS viejo
        FROM festAvisosTelegram WHERE estado = 'pendiente' AND proximoEn <= NOW() ORDER BY id LIMIT 1 FOR UPDATE`));
      if (!f) return null;
      const quitar = (estado: string, codigo: string) => tx.execute(sql`UPDATE festAvisosTelegram SET estado = ${estado}, codigo = ${codigo} WHERE id = ${f.id}`);
      if (Number(f.viejo)) { await quitar("fallido", "vencido"); continue; }
      if (f.tipo === "reportado") {
        const [p] = filas<{ estado: string }>(await tx.execute(sql`SELECT estado FROM festStandPagos WHERE id = ${f.pagoId}`));
        if (p?.estado !== "pendiente") { await quitar("omitido", "ya_revisado"); continue; }
      }
      await tx.execute(sql`UPDATE festAvisosTelegram SET estado = 'enviando', intentos = intentos + 1 WHERE id = ${f.id}`);
      return { ...f, intentos: Number(f.intentos) + 1 };
    }
  });
}

/** Se llama después del commit. No se espera: el pago ya terminó */
export function pedirDespacho() {
  if (!configAvisos().completo) return;
  setImmediate(() => { despacharAvisos().catch(e => console.error(`[Avisos] despachador: mysql=${errnoDe(e) ?? "?"}`)); });
}

export async function iniciarAvisos() {
  const c = configAvisos();
  const falta = [!c.token && "falta el token", !c.chat && "falta el chat", c.completo && !(await destinoVerificado(c)) && "este token y este chat no están emparejados"].filter(Boolean);
  console.log(`[Avisos] Telegram: ${!c.encendido ? "apagado" : falta.length ? `cerrado (${falta.join(", ")})` : "encendido"}`);
  setInterval(pedirDespacho, CADA_MS).unref();
}

// ─── Para el panel ─────────────────────────────────────────────────────────
/** Solo dice si cada cosa está puesta; nunca su valor */
export async function estadoAvisos() {
  const c = configAvisos(), db = await getDb(), verificado = await destinoVerificado(c);
  const ultimos = db ? filas<any>(await db.execute(sql`SELECT id, tipo, stand, estado, intentos, codigo, UNIX_TIMESTAMP(COALESCE(enviadoEn, ocurrioEn)) AS ts FROM festAvisosTelegram ORDER BY id DESC LIMIT 15`)) : [];
  const [t] = db ? filas<any>(await db.execute(sql`SELECT motivo, UNIX_TIMESTAMP(pausaHasta) AS ts FROM festAvisosTurno WHERE id = 1 AND pausaHasta > NOW(3) AND motivo IS NOT NULL`)) : [];
  return {
    encendido: c.encendido, token: Boolean(c.token), chat: Boolean(c.chat), verificado, operativo: c.completo && verificado,
    pausa: t ? { motivo: String(t.motivo), hasta: new Date(Number(t.ts) * 1000).toISOString() } : null,
    ultimos: ultimos.map(u => ({ id: Number(u.id), tipo: String(u.tipo), stand: String(u.stand), estado: String(u.estado), intentos: Number(u.intentos), codigo: u.codigo ? String(u.codigo) : null, en: new Date(Number(u.ts) * 1000).toISOString() })),
  };
}

/** Un aviso de prueba, por la misma cola y al mismo chat */
export async function enviarPrueba() {
  const db = await getDb(), c = configAvisos();
  if (!db || !c.completo) throw new Error("Los avisos todavía no están encendidos y configurados en Railway");
  if (!(await destinoVerificado(c))) throw new Error("El chat de Railway no está verificado con este bot. Verifícalo primero.");
  await db.execute(sql`INSERT INTO festAvisosTelegram (evento, tipo, stand, monto, saldo) VALUES (${`prueba:${crypto.randomUUID()}`}, 'prueba', '-', 0, 0)`);
  pedirDespacho();
  return { ok: true };
}
