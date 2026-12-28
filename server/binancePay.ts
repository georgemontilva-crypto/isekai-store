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
 * Variables de entorno: BINANCE_API_KEY y BINANCE_API_SECRET (clave de solo lectura).
 * Con ellas solo se puede probar la conexión. Para que apruebe pagos sola hace falta
 * además BINANCE_AUTO_APPROVAL_ENABLED=true; con cualquier otro valor, todo va a revisión.
 * Opcional: BINANCE_API_BASE. En producción solo se acepta una dirección oficial de Binance.
 */
const ESTABLES = new Set(["USDT", "USDC", "FDUSD", "BUSD", "USD"]);
const VENTANA_MS = 72 * 3600_000;

export function binanceConfigurado() {
  return Boolean(process.env.BINANCE_API_KEY && process.env.BINANCE_API_SECRET);
}

/** Apagada salvo que diga exactamente «true» */
export const automaticaEncendida = () => process.env.BINANCE_AUTO_APPROVAL_ENABLED?.trim() === "true";

/** A dónde se manda la clave. Una dirección que no sea de Binance no se usa: se quedaría con ella */
function baseBinance(): string {
  const base = (process.env.BINANCE_API_BASE || "https://api.binance.com").replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production" && !/^https:\/\/api(-gcp|[1-4])?\.binance\.com$/.test(base)) throw new FalloBinance("base_no_permitida");
  return base;
}
class FalloBinance extends Error { constructor(public codigo: string) { super(codigo); } }

/** GET firmado, de solo lectura. El error lleva un código, nunca el texto de Binance (trae la IP) ni la dirección (trae la firma) */
async function pedirBinance(ruta: string, parametros: Record<string, string | number> | null): Promise<any> {
  let url = `${baseBinance()}${ruta}`; const headers: Record<string, string> = {};
  if (parametros) {
    const consulta = new URLSearchParams({ ...Object.fromEntries(Object.entries(parametros).map(([k, v]) => [k, String(v)])), recvWindow: "60000", timestamp: String(Date.now()) }).toString();
    url += `?${consulta}&signature=${crypto.createHmac("sha256", process.env.BINANCE_API_SECRET as string).update(consulta).digest("hex")}`;
    headers["X-MBX-APIKEY"] = process.env.BINANCE_API_KEY as string;
  }
  let r: Response;
  try { r = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(12_000) }); }
  catch (e: any) { throw new FalloBinance(e?.name === "TimeoutError" ? "tiempo_agotado" : "sin_conexion"); }
  const j: any = await r.json().catch(() => null), codigo = Number(j?.code);
  if (!r.ok || (Number.isInteger(codigo) && codigo < 0)) throw new FalloBinance(r.status !== 451 && Number.isInteger(codigo) && codigo < 0 ? `binance_${codigo}` : `http_${r.status}`);
  if (!j) throw new FalloBinance("respuesta_rara");
  return j;
}

export type PagoBinance = { transactionId: string; monto: number; moneda: string; fecha: number; tipo: string; pagador: string; pagadorId: string };
export type ResultadoBinance =
  | { ok: true; evidencia: Evidencia }
  | { ok: false; motivo: "sin_configurar" | "formato" | "no_encontrado" | "no_es_ingreso" | "moneda" | "monto_menor" | "ya_usado" | "error"; detalle?: string };

export const MENSAJE_BINANCE: Record<string, string> = {
  sin_configurar: "Revisaremos tu pago a mano.",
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
    const j = await pedirBinance("/sapi/v1/pay/transactions", { startTime: Date.now() - VENTANA_MS, limit: 100 });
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
/** Tiene la forma de un número de Binance (largo): en otro proveedor no aparece por casualidad */
const formaBinance = (c: string) => /^\d{15,}$/.test(c) || (c.length >= 12 && /\d/.test(c) && /[A-Z]/.test(c));
/** Estos métodos tienen su propia numeración. En los demás («otro», efectivo) no se sabe de dónde salió el número */
const CON_NUMERACION = new Set(["pago_movil", "transferencia", "zelle", "cashea"]);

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
 * («repetida»)? Mira lo anotado y además los pagos aprobados antes de que se anotaran.
 * `liberable`: quedó anotada en un pago de stand que se rechazó.
 *
 *   Binance con Binance   la misma transacción, aunque esté escrita de otra forma
 *   Binance con otro      número idéntico, y solo si tiene forma de transacción de Binance
 *                         o el otro método no tiene numeración propia. Un pago móvil con un
 *                         número corto que coincide es de otro banco: no se bloquea
 *   otro con otro         no se compara: no es asunto de Binance
 */
export async function conflictoDeReferencia(ex: Ejecutor, d: { referencia: string | null; metodo?: string; usos: string[]; pagoId?: number; bloquear?: boolean }): Promise<Conflicto | null> {
  const clave = claveBinance(d.referencia), metodo = d.metodo ?? "crypto", cripto = metodo === "crypto";
  if (!clave) return cripto ? { tipo: "invalida", por: "" } : null;
  if (d.bloquear) await bloquearBinance(ex);
  const choca = (otra: string | null, m = "crypto") => {
    const c = claveBinance(otra);
    if (cripto && m === "crypto") return coinciden(c, clave);
    return (cripto || m === "crypto") && c === clave && (formaBinance(clave) || !CON_NUMERACION.has(cripto ? m : metodo));
  };
  const pagos = filas<{ id: number; ref: string | null; metodo: string; estado: string; numero: string }>(await ex.execute(sql`SELECT p.id, COALESCE(p.referenciaRevisada, p.referencia) AS ref, p.metodo, p.estado, s.numero
    FROM festStandPagos p JOIN festStandReservas r ON r.id = p.reservaId JOIN festStands s ON s.id = r.standId`)).filter(p => Number(p.id) !== d.pagoId);
  const stand = (p: { id: number; numero: string }) => `stand ${p.numero} (pago n.º ${p.id})`;

  for (const u of filas<{ transactionId: string; uso: string }>(await ex.execute(sql`SELECT transactionId, uso FROM pagosBinanceUsados`))) {
    if (d.usos.includes(u.uso) || !choca(u.transactionId)) continue;
    const id = Number(/^stand-pago:(\d+)$/.exec(u.uso)?.[1] ?? /^stand:\d+:saldo:(\d+)$/.exec(u.uso)?.[1] ?? 0), dueno = pagos.find(p => Number(p.id) === id);
    return { tipo: "usada", por: dueno ? stand(dueno) : u.uso.replace(/^boleto:/, "compra de boletos n.º ").replace(/^mision-extra:/, "misión extra n.º ").replace(/^stand(-pago)?:/, "pago de stand n.º "), ...(dueno?.estado === "rechazado" ? { liberable: u } : {}) };
  }
  const aprobado = pagos.find(p => p.estado === "aprobado" && choca(p.ref, p.metodo));
  if (aprobado) return { tipo: "usada", por: stand(aprobado) };
  for (const [tabla, uso, nombre] of [["festBoletoOrdenes", "boleto", "compra de boletos"], ["festMisionExtras", "mision-extra", "misión extra"]] as const) {
    const o = filas<{ id: number; referencia: string | null; metodo: string }>(await ex.execute(sql`SELECT id, referencia, metodo FROM ${sql.raw(tabla)} WHERE estado = 'aprobado'`)).find(x => !d.usos.includes(`${uso}:${x.id}`) && choca(x.referencia, x.metodo));
    if (o) return { tipo: "usada", por: `${nombre} n.º ${o.id}` };
  }
  const repetido = cripto && pagos.find(p => p.estado === "pendiente" && p.metodo === "crypto" && choca(p.ref));
  return repetido ? { tipo: "repetida", por: stand(repetido) } : null;
}

async function bloquearBinance(ex: Ejecutor) {
  if (!filas(await ex.execute(sql`SELECT 1 FROM festStandsMeta WHERE clave = 'binance' FOR UPDATE`)).length) throw new Error("La base no está lista para aprobar pagos de Binance");
}

/**
 * Lo que Binance dijo de una transacción concreta. Es lo único que permite aprobar sola,
 * y vale para ese número: si mientras tanto alguien cambió la referencia del pago, no sirve.
 */
export type Evidencia = { clave: string; monto: number; moneda: string; fecha: number; pagador: string };

/** Un pago cuya referencia ya no es la que se comprobó o la que se vio en pantalla */
export const CAMBIO = "El número de transacción cambió mientras se revisaba. Recarga y vuelve a comprobarlo.";

/**
 * Anota que esta transacción pagó esto. Va dentro de la transacción que aprueba: valen
 * las dos o ninguna. Lanza si ya pagó otra cosa. Repetirla para el mismo pago no hace nada.
 *
 * Quien llama ya bloqueó la fila del pago y leyó de ahí la referencia: es la que vale.
 * Con `evidencia` (aprobación automática) tiene que ser exactamente la que Binance
 * confirmó, y alcanzar el monto. Los demás métodos no se anotan, pero se comparan.
 */
export async function reclamarReferencia(tx: Tx, d: { metodo: string; referencia: string | null; monto: number; usos: string[]; pagoId?: number; evidencia?: Evidencia }) {
  const clave = claveBinance(d.referencia), cripto = d.metodo === "crypto", e = d.evidencia;
  if (e) {
    if (!automaticaEncendida()) throw new Error("La aprobación automática está apagada");
    if (!cripto || !clave || e.clave !== clave) throw new Error(CAMBIO);
    if (!cumple(e, d.monto)) throw new Error("Lo que confirmó Binance no alcanza para este pago");
  }
  if (!clave) { if (cripto) throw new Error("Falta el número de transacción de Binance, o está incompleto. Corrígelo antes de aprobar."); return; }
  const c = await conflictoDeReferencia(tx, { ...d, bloquear: true });
  if (c?.tipo === "usada") throw new Error(`Esa transacción de Binance ya pagó otra cosa: ${c.por}. No se puede aprobar dos veces.`);
  if (!cripto) return;
  // Sola no decide entre dos que dicen lo mismo: aprueba la primera que llegó; las demás, una persona
  if (e && c?.tipo === "repetida") {
    const antes = filas<{ ref: string | null }>(await tx.execute(sql`SELECT COALESCE(referenciaRevisada, referencia) AS ref FROM festStandPagos WHERE metodo = 'crypto' AND estado = 'pendiente' AND id < ${d.pagoId ?? Number.MAX_SAFE_INTEGER}`));
    if (antes.some(p => coinciden(claveBinance(p.ref), clave))) throw new Error("Otra tienda reportó antes esa misma transacción");
  }
  try {
    await tx.execute(sql`INSERT INTO pagosBinanceUsados (transactionId, uso, monto, pagador) VALUES (${clave}, ${d.usos[0]}, ${e?.monto ?? d.monto}, ${e ? e.pagador.slice(0, 200) : null})`);
  } catch (err) {
    if (errnoDe(err) !== 1062) throw err;
    // Ya estaba anotada a nombre de este mismo pago (lo de otros se descartó arriba)
    const [ya] = filas<{ uso: string }>(await tx.execute(sql`SELECT uso FROM pagosBinanceUsados WHERE transactionId = ${clave}`));
    if (!ya || !d.usos.includes(ya.uso)) throw new Error("Esa transacción de Binance ya pagó otra cosa. No se puede aprobar dos veces.");
  }
}
const cumple = (e: { monto: number; moneda: string; fecha: number }, monto: number) => e.monto > 0 && ESTABLES.has(e.moneda) && e.monto + 0.011 >= monto && e.fecha > Date.now() - VENTANA_MS - 3600_000;

/** Busca el pago en nuestra cuenta de Binance y comprueba que coincida todo. No lo gasta: eso pasa al aprobar */
export async function verificarPagoBinance(d: { transactionId: string; montoUsd: number; usos: string[] }): Promise<ResultadoBinance> {
  if (!automaticaEncendida() || !binanceConfigurado()) return { ok: false, motivo: "sin_configurar" };
  const clave = claveBinance(d.transactionId);
  if (!clave) return { ok: false, motivo: "formato" };
  const db = await getDb();
  if (!db) return { ok: false, motivo: "error", detalle: "sin base de datos" };

  let lista: PagoBinance[];
  try { lista = await historial(); }
  catch (e: any) {
    console.warn(`[Binance] consulta: ${e instanceof FalloBinance ? e.codigo : resumenDe(e)}`);
    return { ok: false, motivo: "error", detalle: "sin respuesta" };
  }
  const pago = lista.find(p => claveBinance(p.transactionId) === clave);
  if (!pago) return { ok: false, motivo: "no_encontrado" };
  if (pago.monto <= 0) return { ok: false, motivo: "no_es_ingreso" };
  if (!ESTABLES.has(pago.moneda)) return { ok: false, motivo: "moneda" };
  if (!cumple(pago, d.montoUsd)) return { ok: false, motivo: "monto_menor" };
  if ((await conflictoDeReferencia(db, { referencia: clave, usos: d.usos }))?.tipo === "usada") return { ok: false, motivo: "ya_usado" };
  return { ok: true, evidencia: { clave, monto: pago.monto, moneda: pago.moneda, fecha: pago.fecha, pagador: `${pago.pagador} ${pago.pagadorId}`.trim() } };
}

// ─── Probar la conexión (solo lectura) ─────────────────────────────────────
const EXPLICACION: Record<string, string> = {
  sin_claves: "Binance atiende desde el servidor. Faltan BINANCE_API_KEY y BINANCE_API_SECRET en Railway para leer los pagos.",
  base_no_permitida: "BINANCE_API_BASE no es una dirección oficial de Binance. Bórrala.",
  http_451: "Binance no atiende desde la región del servidor. No se arregla con la clave ni con la IP: hay que seguir con revisión a mano.",
  http_403: "Binance bloqueó la conexión desde esta IP.",
  http_429: "Demasiadas consultas. Espera unos minutos.", http_418: "Binance bloqueó esta IP un rato por demasiadas consultas.",
  "binance_-2015": "Binance rechazó la clave: puede ser la clave, su permiso de lectura o que la IP del servidor no está en su lista.",
  "binance_-2014": "La clave tiene un formato que Binance no reconoce. Cópiala otra vez.",
  "binance_-1022": "La firma no coincide: BINANCE_API_SECRET no es el de esta clave.",
  "binance_-1021": "El reloj del servidor no coincide con el de Binance.",
  tiempo_agotado: "Binance no respondió a tiempo.", sin_conexion: "No se pudo conectar con Binance.",
};
/** `alcance`: ¿Binance atiende desde este servidor? null si no se llegó a saber */
export type PruebaBinance = { ok: boolean; paso: "configuracion" | "alcance" | "pagos" | "permisos"; codigo: string; mensaje: string; alcance: boolean | null; ipRestringida: boolean | null };

/**
 * ¿Podemos consultar los pagos? Prueba, en orden: que Binance atienda desde aquí (una
 * consulta pública, sin clave), la misma consulta que usa la verificación, y qué permisos
 * tiene la clave. Sin claves se queda en el primer paso: sirve para saber si vale la pena
 * ponerlas. Si Binance no atiende, se detiene ahí y la clave no se envía.
 * Nada de lo que responde Binance sale de esta función: ni pagos, ni cuántos hay.
 * No aprueba, no guarda y no enciende nada.
 */
export async function probarBinance(): Promise<PruebaBinance> {
  let paso: PruebaBinance["paso"] = "alcance", alcance: boolean | null = null;
  const mal = (codigo: string, ipRestringida: boolean | null = null): PruebaBinance => ({ ok: false, paso, codigo, mensaje: EXPLICACION[codigo] ?? "Binance respondió algo inesperado. Intenta más tarde.", alcance, ipRestringida });
  try {
    if (!(Number((await pedirBinance("/api/v3/time", null)).serverTime) > 0)) return mal("respuesta_rara");
    alcance = true;
    if (!binanceConfigurado()) { paso = "configuracion"; return mal("sin_claves"); }
    paso = "pagos";
    const p = await pedirBinance("/sapi/v1/pay/transactions", { startTime: Date.now() - 60_000, limit: 1 });
    if (String(p.code) !== "000000" || !Array.isArray(p.data)) return mal("respuesta_rara");
    paso = "permisos";
    const r = await pedirBinance("/sapi/v1/account/apiRestrictions", {});
    if (r.enableReading !== true) return mal("sin_lectura");
    const ip = r.ipRestrict === true;
    if (Object.entries(r).some(([k, v]) => v === true && /^(enable|permits)/.test(k) && k !== "enableReading" && k !== "enableFixReadOnly")) return { ...mal("permisos_de_mas", ip), mensaje: "La clave puede hacer más que leer. Bórrala en Binance y crea otra de solo lectura." };
    return { ok: true, paso, codigo: "ok", alcance, ipRestringida: ip, mensaje: ip ? "Conecta, lee los pagos y la clave es de solo lectura, limitada por IP." : "Conecta, lee los pagos y la clave es de solo lectura, pero sirve desde cualquier IP. Limítala en Binance." };
  } catch (e) {
    const codigo = e instanceof FalloBinance ? e.codigo : "error";
    // Rechazó desde aquí: es una respuesta, no una duda
    if (paso === "alcance" && /^http_(451|403|418)$/.test(codigo)) alcance = false;
    return mal(codigo);
  }
}
