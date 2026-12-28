/**
 * Avisos privados de pagos de stands por Telegram (@Isekaiworldfestbot).
 *
 *   1. El aviso se anota en `festAvisosTelegram` DENTRO de la misma transacción
 *      que guarda el pago (bandeja de salida): si el pago se deshace, el aviso
 *      también. Los datos se copian de las tablas, no de lo que mandó el navegador.
 *   2. Después del commit, un despachador aparte los envía. Que Telegram falle o
 *      tarde no frena ni deshace un pago.
 *
 * Un solo destino, fijo en el servidor: TELEGRAM_ADMIN_CHAT_ID. El bot no lee
 * órdenes ni le contesta a nadie; ver telegramEnlace.ts para saber cuál es ese chat.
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
import { errnoDe, type Tx } from "./transaccion";

export type TipoAviso = "reportado" | "abono" | "liquidado" | "rechazado";
export type AvisoGuardado = {
  id: number; tipo: TipoAviso | "prueba"; stand: string; monto: number; saldo: number; moneda: string; conComprobante: boolean; ocurrioEn: Date;
};

export const MAX_INTENTOS = 8;
/** Pasado este tiempo el aviso ya no es noticia: no se envía (p. ej. si estuvo mal configurado varios días) */
export const HORAS_VIGENCIA = 48;
/** Un pago con Binance suele verificarse solo en segundos: se espera antes de pedir que alguien lo valide */
export const ESPERA_VERIFICACION_S = 120;
const RESERVA_S = 120;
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
  return { ...c, operativo: Boolean(c.encendido && c.token && c.chat) };
}

const filas = <T>(r: unknown): T[] => ((r as [T[]])?.[0] ?? []) as T[];
const afectadas = (r: unknown) => Number((r as any)?.[0]?.affectedRows ?? 0);

export async function asegurarTablaAvisos() {
  const db = await getDb();
  if (!db) return;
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
    reclamo char(36) NULL,
    reclamoHasta timestamp NULL,
    codigo varchar(40) NULL,
    enviadoEn timestamp NULL,
    UNIQUE KEY uniq_aviso_evento (evento),
    INDEX idx_aviso_cola (estado, proximoEn)
  )`);
}

// ─── 1. Anotar (dentro de la transacción del pago) ─────────────────────────
/**
 * Anota el aviso de un pago con lo que ya quedó escrito en esta transacción.
 * El identificador sale del pago y del suceso: repetirlo no crea otro.
 *
 * Si la anotación falla (falta la tabla, por ejemplo), el pago sigue: MySQL solo
 * deshace esa instrucción. La excepción es un interbloqueo, que ya deshizo la
 * transacción entera y tiene que subir para que se repita completa.
 */
export async function anotarAviso(tx: Tx, tipo: TipoAviso, pagoId: number, esperaSegundos = 0) {
  if (!configAvisos().encendido) return;
  try {
    await tx.execute(sql`INSERT INTO festAvisosTelegram (evento, tipo, pagoId, stand, monto, saldo, conComprobante, proximoEn)
      SELECT CONCAT('pago:', p.id, ':', ${tipo}), ${tipo}, p.id, s.numero, p.monto, GREATEST(0, r.precio - r.pagado),
        p.comprobanteUrl IS NOT NULL AND p.comprobanteUrl <> '', NOW() + INTERVAL ${esperaSegundos} SECOND
      FROM festStandPagos p JOIN festStandReservas r ON r.id = p.reservaId JOIN festStands s ON s.id = r.standId
      WHERE p.id = ${pagoId}
      ON DUPLICATE KEY UPDATE evento = festAvisosTelegram.evento`);
  } catch (e) {
    if (errnoDe(e) === 1213) throw e;
    console.error(`[Avisos] no se pudo anotar: tipo=${tipo} pago=${pagoId} mysql=${errnoDe(e) ?? "?"}`);
  }
}

// ─── El mensaje ────────────────────────────────────────────────────────────
export const PANEL_STANDS = `${(process.env.URL_APP_ADMIN || "https://admin.isekaiworld.co").replace(/\/+$/, "")}/admin?tab=stands`;
const dinero = (n: number, moneda: string) => `${n.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")} ${moneda}`;
const cuando = (d: Date) => `${new Intl.DateTimeFormat("es-VE", { timeZone: "America/Caracas", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d)} (hora de Venezuela)`;

export function textoAviso(a: AvisoGuardado): string {
  if (a.tipo === "prueba") return ["🔔 Prueba de avisos", "Este chat recibirá los avisos de pagos de stands.", `Fecha: ${cuando(a.ocurrioEn)}`, "", `Aviso n.º ${a.id}`].join("\n");
  const [titulo, monto, saldo, estado] = {
    reportado: [a.conComprobante ? "🧾 Comprobante por validar" : "🧾 Pago reportado sin comprobante, por validar", "Monto reportado", "Saldo actual, sin contar este reporte", "por validar. Todavía no está confirmado"],
    abono: ["✅ Abono validado", "Monto validado", "Saldo restante", "apartado, con saldo pendiente"],
    liquidado: ["🎉 Stand liquidado", "Último pago validado", "Saldo restante", "pagado por completo"],
    rechazado: ["❌ Pago rechazado", "Monto rechazado", "Saldo, sin contar este pago", "rechazado"],
  }[a.tipo];
  return [titulo, `Stand: ${a.stand}`, `${monto}: ${dinero(a.monto, a.moneda)}`, `${saldo}: ${dinero(a.saldo, a.moneda)}`, `Fecha: ${cuando(a.ocurrioEn)}`, `Estado: ${estado}`,
    "", `Panel (pide tu sesión): ${PANEL_STANDS}`, `Aviso n.º ${a.id}`].join("\n");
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
  return { ok: false, codigo: `http_${r.status}`, ...(Number.isFinite(espera) && espera > 0 ? { esperar: Math.min(espera, 3600) } : {}) };
}

/** Token o chat mal puestos, o el bot bloqueado: insistir cada pocos segundos no lo arregla */
const DE_CONFIGURACION = /^http_40[0134]$/;
/** 30 s, 1 min, 2 min… hasta 1 h, con algo de azar. Respeta la espera que pida Telegram */
export function segundosDeEspera(intentos: number, r: { codigo: string; esperar?: number }, azar = Math.random()): number {
  const base = Math.min(3600, 30 * 2 ** (intentos - 1)) * (0.8 + azar * 0.4);
  return Math.round(Math.max(base, r.esperar ?? 0, DE_CONFIGURACION.test(r.codigo) ? 900 : 0));
}

// ─── 2. Despachar (después del commit) ─────────────────────────────────────
export type Resumen = { enviados: number; fallidos: number; reintentos: number; omitidos: number };
let enCurso: Promise<Resumen> | null = null;

export function despacharAvisos(pausaMs = 1100): Promise<Resumen> {
  enCurso ??= despachar(pausaMs).finally(() => { enCurso = null; });
  return enCurso;
}

async function despachar(pausaMs: number): Promise<Resumen> {
  const total: Resumen = { enviados: 0, fallidos: 0, reintentos: 0, omitidos: 0 }, c = configAvisos(), db = await getDb();
  if (!c.operativo || !db) return total;
  // Quedó a medias (el servidor se reinició): vuelve a la cola, o se da por fallido si ya no le quedan intentos
  await db.execute(sql`UPDATE festAvisosTelegram SET estado = IF(intentos >= ${MAX_INTENTOS}, 'fallido', 'pendiente'), codigo = 'interrumpido', reclamo = NULL
    WHERE estado = 'enviando' AND reclamoHasta < NOW()`);
  await db.execute(sql`UPDATE festAvisosTelegram SET estado = 'fallido', codigo = 'vencido' WHERE estado = 'pendiente' AND ocurrioEn < NOW() - INTERVAL ${HORAS_VIGENCIA} HOUR`);
  // Ya lo aprobaron o rechazaron antes de que saliera: pedir que lo validen confundiría
  total.omitidos = afectadas(await db.execute(sql`UPDATE festAvisosTelegram a LEFT JOIN festStandPagos p ON p.id = a.pagoId SET a.estado = 'omitido', a.codigo = 'ya_revisado'
    WHERE a.estado = 'pendiente' AND a.tipo = 'reportado' AND (p.id IS NULL OR p.estado <> 'pendiente')`));

  const cola = filas<{ id: number }>(await db.execute(sql`SELECT id FROM festAvisosTelegram WHERE estado = 'pendiente' AND proximoEn <= NOW() ORDER BY id LIMIT 20`));
  for (let i = 0; i < cola.length; i++) {
    const { id } = cola[i];
    // Lo toma uno solo, aunque durante un despliegue haya dos servidores a la vez
    const reclamo = crypto.randomUUID();
    if (!afectadas(await db.execute(sql`UPDATE festAvisosTelegram SET estado = 'enviando', reclamo = ${reclamo}, reclamoHasta = NOW() + INTERVAL ${RESERVA_S} SECOND, intentos = intentos + 1
      WHERE id = ${id} AND estado = 'pendiente' AND proximoEn <= NOW()`))) continue;
    if (i > 0 && pausaMs) await new Promise(r => setTimeout(r, pausaMs)); // Telegram pide cerca de un mensaje por segundo en cada chat
    const [f] = filas<any>(await db.execute(sql`SELECT *, UNIX_TIMESTAMP(ocurrioEn) AS ts FROM festAvisosTelegram WHERE id = ${id}`));
    const r = await llamarTelegram(c.token!, "sendMessage", {
      chat_id: c.chat, text: textoAviso({ id, tipo: f.tipo, stand: f.stand, monto: Number(f.monto), saldo: Number(f.saldo), moneda: f.moneda, conComprobante: Boolean(Number(f.conComprobante)), ocurrioEn: new Date(Number(f.ts) * 1000) }),
      link_preview_options: { is_disabled: true }, protect_content: true,
    });
    const n = Number(f.intentos);
    if (r.ok) {
      await db.execute(sql`UPDATE festAvisosTelegram SET estado = 'enviado', enviadoEn = NOW(), codigo = NULL, reclamo = NULL WHERE id = ${id} AND reclamo = ${reclamo}`);
      total.enviados++;
    } else {
      const fin = n >= MAX_INTENTOS;
      await db.execute(sql`UPDATE festAvisosTelegram SET estado = ${fin ? "fallido" : "pendiente"}, codigo = ${r.codigo}, reclamo = NULL,
        proximoEn = NOW() + INTERVAL ${segundosDeEspera(n, r)} SECOND WHERE id = ${id} AND reclamo = ${reclamo}`);
      fin ? total.fallidos++ : total.reintentos++;
    }
    console.log(`[Avisos] aviso=${id} tipo=${f.tipo} intento=${n} resultado=${r.ok ? "enviado" : r.codigo}`);
    // Si el problema es del token, del chat o del límite, los demás fallarían igual: se dejan sin gastarles intentos
    if (!r.ok && (DE_CONFIGURACION.test(r.codigo) || r.codigo === "http_429")) break;
  }
  return total;
}

/** Se llama después del commit. No se espera: el pago ya terminó */
export function pedirDespacho() {
  if (!configAvisos().operativo) return;
  setImmediate(() => { despacharAvisos().catch(e => console.error(`[Avisos] despachador: mysql=${errnoDe(e) ?? "?"}`)); });
}

export async function iniciarAvisos() {
  const c = configAvisos();
  console.log(`[Avisos] Telegram: ${!c.encendido ? "apagado" : c.operativo ? "encendido" : `encendido sin configurar (${[!c.token && "falta el token", !c.chat && "falta el chat"].filter(Boolean).join(", ")})`}`);
  await asegurarTablaAvisos();
  setInterval(pedirDespacho, CADA_MS).unref();
}

// ─── Para el panel ─────────────────────────────────────────────────────────
/** Solo dice si cada cosa está puesta; nunca su valor */
export async function estadoAvisos() {
  const c = configAvisos(), db = await getDb();
  const ultimos = db ? filas<any>(await db.execute(sql`SELECT id, tipo, stand, estado, intentos, codigo, UNIX_TIMESTAMP(COALESCE(enviadoEn, ocurrioEn)) AS ts FROM festAvisosTelegram ORDER BY id DESC LIMIT 15`)) : [];
  return {
    encendido: c.encendido, token: Boolean(c.token), chat: Boolean(c.chat), operativo: c.operativo,
    ultimos: ultimos.map(u => ({ id: Number(u.id), tipo: String(u.tipo), stand: String(u.stand), estado: String(u.estado), intentos: Number(u.intentos), codigo: u.codigo ? String(u.codigo) : null, en: new Date(Number(u.ts) * 1000).toISOString() })),
  };
}

/** Un aviso de prueba, por la misma cola y al mismo chat fijo */
export async function enviarPrueba() {
  const db = await getDb();
  if (!db || !configAvisos().operativo) throw new Error("Los avisos todavía no están encendidos y configurados en Railway");
  await db.execute(sql`INSERT INTO festAvisosTelegram (evento, tipo, stand, monto, saldo) VALUES (${`prueba:${crypto.randomUUID()}`}, 'prueba', '-', 0, 0)`);
  pedirDespacho();
  return { ok: true };
}
