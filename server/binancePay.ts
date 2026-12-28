import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import type { Ejecutor } from "./conexion";
import { errnoDe, resumenDe } from "./errores";
import type { Tx } from "./transaccion";

/**
 * Verificación automática de pagos por Binance Pay.
 *
 * Con una clave de API de SOLO LECTURA de la cuenta que recibe, se consulta
 * el historial de Binance Pay y se busca el pago por su número de
 * transacción (el que ve el comprador en su comprobante). Un pago se da por
 * bueno solo si coincide todo:
 *   - existe en el historial y es un ingreso a nuestra cuenta
 *   - es reciente
 *   - el monto cubre lo que se cobra, en una moneda estable (USDT…)
 *   - ese número de transacción no se usó antes en otra compra
 *
 * Verificar no gasta la transacción. Se gasta al aprobar, dentro de la misma
 * transacción de la base que guarda el pago (reclamarReferencia): si la aprobación
 * se deshace, queda libre para el mismo pago. Las aprobaciones a mano pasan por ahí
 * también, así que una transacción no puede pagar dos cosas por ningún camino.
 *
 * Si falta la clave, Binance no responde o algo no coincide, NO se aprueba:
 * el pago queda para revisión manual, como siempre.
 *
 * Variables de entorno: BINANCE_API_KEY y BINANCE_API_SECRET.
 * Opcional: BINANCE_API_BASE (por defecto https://api.binance.com).
 */
const ESTABLES = new Set(["USDT", "USDC", "FDUSD", "BUSD", "USD"]);
const VENTANA_MS = 72 * 3600_000;

export function binanceConfigurado() {
  return Boolean(process.env.BINANCE_API_KEY && process.env.BINANCE_API_SECRET);
}

export type PagoBinance = { transactionId: string; monto: number; moneda: string; fecha: number; tipo: string; pagador: string; pagadorId: string };
export type ResultadoBinance =
  | { ok: true; pago: PagoBinance }
  | { ok: false; motivo: "sin_configurar" | "formato" | "no_encontrado" | "no_es_ingreso" | "moneda" | "monto_menor" | "ya_usado" | "error"; detalle?: string; pago?: PagoBinance };

export const MENSAJE_BINANCE: Record<string, string> = {
  sin_configurar: "La verificación automática no está activa. Revisaremos tu pago a mano.",
  formato: "Ese número de transacción no tiene el formato de Binance. Cópialo del comprobante del pago.",
  no_encontrado: "Todavía no vemos ese pago en nuestra cuenta de Binance. Si acabas de pagar, espera un minuto y vuelve a verificar.",
  no_es_ingreso: "Esa transacción no es un pago recibido en nuestra cuenta.",
  moneda: "El pago debe hacerse en USDT.",
  monto_menor: "El monto de ese pago es menor al de tu compra. Lo revisaremos a mano.",
  ya_usado: "Ese número de transacción ya se usó en otra compra.",
  error: "No pudimos consultar Binance en este momento. Revisaremos tu pago a mano.",
};

// La consulta pesa mucho en el límite de Binance: se guarda unos segundos
let cache: { hasta: number; lista: PagoBinance[] } | null = null;
let enCurso: Promise<PagoBinance[]> | null = null;

async function historial(): Promise<PagoBinance[]> {
  if (cache && cache.hasta > Date.now()) return cache.lista;
  if (enCurso) return enCurso;
  enCurso = (async () => {
    const base = (process.env.BINANCE_API_BASE || "https://api.binance.com").replace(/\/+$/, "");
    const consulta = `startTime=${Date.now() - VENTANA_MS}&limit=100&recvWindow=60000&timestamp=${Date.now()}`;
    const firma = crypto.createHmac("sha256", process.env.BINANCE_API_SECRET as string).update(consulta).digest("hex");
    const r = await fetch(`${base}/sapi/v1/pay/transactions?${consulta}&signature=${firma}`, {
      headers: { "X-MBX-APIKEY": process.env.BINANCE_API_KEY as string },
      signal: AbortSignal.timeout(12_000),
    });
    const texto = await r.text();
    if (!r.ok) throw new Error(`Binance ${r.status}: ${texto.slice(0, 200)}`);
    const j = JSON.parse(texto);
    const lista: PagoBinance[] = (Array.isArray(j?.data) ? j.data : []).map((t: any) => ({
      transactionId: String(t.transactionId ?? ""),
      monto: parseFloat(t.amount ?? "0") || 0,
      moneda: String(t.currency ?? "").toUpperCase(),
      fecha: Number(t.transactionTime ?? 0),
      tipo: String(t.orderType ?? ""),
      pagador: String(t.payerInfo?.name ?? ""),
      pagadorId: String(t.payerInfo?.binanceId ?? ""),
    }));
    cache = { hasta: Date.now() + 15_000, lista };
    return lista;
  })().finally(() => { enCurso = null; });
  return enCurso;
}

export async function asegurarTablaBinance(db: Ejecutor) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS pagosBinanceUsados (
    transactionId varchar(80) PRIMARY KEY,
    uso varchar(80) NOT NULL,
    monto decimal(12,2) NOT NULL,
    pagador varchar(200) NULL,
    creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festBinanceConciliaciones (
    id int AUTO_INCREMENT PRIMARY KEY,
    pagoId int NOT NULL,
    adminId int NOT NULL,
    referenciaAntes varchar(120) NOT NULL,
    referenciaDespues varchar(120) NOT NULL,
    usoAntes varchar(80) NULL,
    motivo varchar(300) NOT NULL,
    creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_conciliacion_pago (pagoId)
  )`);
  // Fila que ordena las aprobaciones: de a una, aunque haya varios servidores
  await db.execute(sql`INSERT IGNORE INTO festStandsMeta (clave, valor) VALUES ('binance', '1')`);
}

// ─── Una transacción paga una sola cosa ────────────────────────────────────
const MIN = 8;
const filas = <T>(r: unknown): T[] => ((r as [T[]])?.[0] ?? []) as T[];

/**
 * El número de transacción en su forma única: sin espacios, guiones, mayúsculas ni
 * letras de ancho raro, para que «PRUEBA-0001» y «prueba 0001» sean la misma. Vacío
 * si no puede ser una transacción de Binance.
 */
export function claveBinance(referencia: string | null | undefined): string {
  const c = String(referencia ?? "").normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length >= MIN && c.length <= 80 ? c : "";
}
/** La misma, también si a una le agregaron texto («ID 12345678») */
const coinciden = (a: string, b: string) => Boolean(a && b) && (a === b || a.includes(b) || b.includes(a));

/** Con qué nombre pudo quedar anotado este pago de stand, contando los nombres de antes */
export async function usosDeStand(ex: Ejecutor, p: { id: number; reservaId: number }): Promise<string[]> {
  const [{ primero }] = filas<{ primero: number }>(await ex.execute(sql`SELECT MIN(id) AS primero FROM festStandPagos WHERE reservaId = ${p.reservaId}`));
  return [`stand-pago:${p.id}`, `stand:${p.reservaId}:saldo:${p.id}`, ...(Number(primero) === Number(p.id) ? [`stand:${p.reservaId}`] : [])];
}

export type Conflicto = { tipo: "invalida" | "usada" | "repetida"; por: string; liberable?: { transactionId: string; uso: string } };
/**
 * ¿Esa transacción ya pagó otra cosa («usada»), o la reportó también otra tienda
 * («repetida»)? Mira lo anotado y además los pagos de Binance aprobados antes de que
 * se anotaran. `liberable`: quedó anotada en un pago de stand que se rechazó.
 */
export async function conflictoDeReferencia(ex: Ejecutor, d: { referencia: string | null; usos: string[]; pagoId?: number; bloquear?: boolean; exacta?: boolean }): Promise<Conflicto | null> {
  const clave = claveBinance(d.referencia);
  if (!clave) return { tipo: "invalida", por: "" };
  if (d.bloquear) await bloquearBinance(ex);
  const choca = (otra: string | null) => (d.exacta ? claveBinance(otra) === clave : coinciden(claveBinance(otra), clave));
  const pagos = filas<{ id: number; ref: string | null; estado: string; numero: string }>(await ex.execute(sql`SELECT p.id, COALESCE(p.referenciaRevisada, p.referencia) AS ref, p.estado, s.numero
    FROM festStandPagos p JOIN festStandReservas r ON r.id = p.reservaId JOIN festStands s ON s.id = r.standId WHERE p.metodo = 'crypto'`)).filter(p => Number(p.id) !== d.pagoId);
  const stand = (p: { id: number; numero: string }) => `stand ${p.numero} (pago n.º ${p.id})`;

  for (const u of filas<{ transactionId: string; uso: string }>(await ex.execute(sql`SELECT transactionId, uso FROM pagosBinanceUsados`))) {
    if (d.usos.includes(u.uso) || !choca(u.transactionId)) continue;
    const id = Number(/^stand-pago:(\d+)$/.exec(u.uso)?.[1] ?? /^stand:\d+:saldo:(\d+)$/.exec(u.uso)?.[1] ?? 0), dueno = pagos.find(p => Number(p.id) === id);
    return { tipo: "usada", por: dueno ? stand(dueno) : u.uso.replace(/^boleto:/, "compra de boletos n.º ").replace(/^mision-extra:/, "misión extra n.º ").replace(/^stand(-pago)?:/, "pago de stand n.º "), ...(dueno?.estado === "rechazado" ? { liberable: u } : {}) };
  }
  const aprobado = pagos.find(p => p.estado === "aprobado" && choca(p.ref));
  if (aprobado) return { tipo: "usada", por: stand(aprobado) };
  for (const [tabla, uso, nombre] of [["festBoletoOrdenes", "boleto", "compra de boletos"], ["festMisionExtras", "mision-extra", "misión extra"]] as const) {
    const o = filas<{ id: number; referencia: string | null }>(await ex.execute(sql`SELECT id, referencia FROM ${sql.raw(tabla)} WHERE metodo = 'crypto' AND estado = 'aprobado'`)).find(x => !d.usos.includes(`${uso}:${x.id}`) && choca(x.referencia));
    if (o) return { tipo: "usada", por: `${nombre} n.º ${o.id}` };
  }
  const repetido = pagos.find(p => p.estado === "pendiente" && choca(p.ref));
  return repetido ? { tipo: "repetida", por: stand(repetido) } : null;
}

async function bloquearBinance(ex: Ejecutor) {
  if (!filas(await ex.execute(sql`SELECT 1 FROM festStandsMeta WHERE clave = 'binance' FOR UPDATE`)).length) throw new Error("La base no está lista para aprobar pagos de Binance");
}

/**
 * Anota que esta transacción pagó esto. Va dentro de la transacción que aprueba: valen
 * las dos o ninguna. Lanza si ya pagó otra cosa. Repetirla para el mismo pago no hace nada.
 *
 * Los demás métodos no se anotan, pero tampoco pueden llevar el número de una
 * transacción de Binance ya usada: si no, bastaría con cambiar el método.
 */
export async function reclamarReferencia(tx: Tx, d: { metodo: string; referencia: string | null; monto: number; usos: string[]; pagoId?: number; automatica?: boolean }) {
  const clave = claveBinance(d.referencia), cripto = d.metodo === "crypto";
  if (!clave) { if (cripto) throw new Error("Falta el número de transacción de Binance, o está incompleto. Corrígelo antes de aprobar."); return; }
  const c = await conflictoDeReferencia(tx, { ...d, bloquear: true, exacta: !cripto });
  if (c?.tipo === "usada") throw new Error(`Esa transacción de Binance ya pagó otra cosa: ${c.por}. No se puede aprobar dos veces.`);
  if (!cripto) return;
  // Sola no decide entre dos que dicen lo mismo: aprueba la primera que llegó; las demás, una persona
  if (d.automatica && c?.tipo === "repetida") {
    const antes = filas<{ ref: string | null }>(await tx.execute(sql`SELECT COALESCE(referenciaRevisada, referencia) AS ref FROM festStandPagos WHERE metodo = 'crypto' AND estado = 'pendiente' AND id < ${d.pagoId ?? 0}`));
    if (antes.some(p => coinciden(claveBinance(p.ref), clave))) throw new Error("Otra tienda reportó antes esa misma transacción");
  }
  const visto = cache?.lista.find(p => claveBinance(p.transactionId) === clave);
  try {
    await tx.execute(sql`INSERT INTO pagosBinanceUsados (transactionId, uso, monto, pagador)
      VALUES (${clave}, ${d.usos[0]}, ${visto?.monto ?? d.monto}, ${visto ? `${visto.pagador} ${visto.pagadorId}`.trim().slice(0, 200) : null})`);
  } catch (e) {
    if (errnoDe(e) !== 1062) throw e;
    // Ya estaba anotada a nombre de este mismo pago (lo de otros se descartó arriba)
    const [ya] = filas<{ uso: string }>(await tx.execute(sql`SELECT uso FROM pagosBinanceUsados WHERE transactionId = ${clave}`));
    if (!ya || !d.usos.includes(ya.uso)) throw new Error("Esa transacción de Binance ya pagó otra cosa. No se puede aprobar dos veces.");
  }
}

/** Busca el pago en nuestra cuenta de Binance y comprueba que coincida todo. No lo gasta: eso pasa al aprobar */
export async function verificarPagoBinance(d: { transactionId: string; montoUsd: number; usos: string[] }): Promise<ResultadoBinance> {
  if (!binanceConfigurado()) return { ok: false, motivo: "sin_configurar" };
  const clave = claveBinance(d.transactionId);
  if (!clave) return { ok: false, motivo: "formato" };
  const db = await getDb();
  if (!db) return { ok: false, motivo: "error", detalle: "sin base de datos" };

  let lista: PagoBinance[];
  try { lista = await historial(); }
  catch (e: any) {
    console.warn(`[Binance] consulta: ${resumenDe(e)}`);
    return { ok: false, motivo: "error", detalle: "sin respuesta" };
  }
  const pago = lista.find(p => claveBinance(p.transactionId) === clave);
  if (!pago) return { ok: false, motivo: "no_encontrado" };
  if (pago.monto <= 0) return { ok: false, motivo: "no_es_ingreso", pago };
  if (!ESTABLES.has(pago.moneda)) return { ok: false, motivo: "moneda", pago };
  if (pago.monto + 0.011 < d.montoUsd) return { ok: false, motivo: "monto_menor", pago };
  if ((await conflictoDeReferencia(db, { referencia: clave, usos: d.usos }))?.tipo === "usada") return { ok: false, motivo: "ya_usado", pago };
  return { ok: true, pago };
}
