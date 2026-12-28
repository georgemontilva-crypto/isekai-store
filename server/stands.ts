import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { io } from "./_core/socket";
import { enTransaccion, type Tx } from "./transaccion";
import type { Ejecutor } from "./conexion";
import { CAMBIO, type Evidencia, claveBinance, conflictoDeReferencia, reclamarReferencia, usosDeStand } from "./binancePay";
import { resumenDe } from "./errores";
import { AVISO_CERRANDOSE, ordenCerrandose } from "./standCasheaTabla";
import { ESPERA_VERIFICACION_S, anotarAviso, pedirDespacho } from "./avisosTelegram";
import { DIAS_SALDO, finDelPlazo, fechaLimite } from "../shared/stands";

/** Aviso en vivo: la página de stands y el admin se actualizan solos */
export function avisarCambio() {
  try { io?.to("stands").emit("stands:cambio"); io?.to("admin").emit("stands:cambio"); } catch { /* sin canal en vivo */ }
}

/** Un stand pagado por completo le da a su tienda acceso a la Boletería */
function sincronizarTiendas() {
  void import("./standTiendas").then(m => m.sincronizarTiendasDeStands()).catch(e => console.warn("[Stands] tiendas:", e));
}

/**
 * Venta de stands del Isekai World Fest.
 *
 * - Cada stand es una mesa numerada (M-01…, G-01…, GG-01…) de un tipo:
 *   Mercader, Gremio o Gran Gremio. Puede tener su punto en el plano (x, y en %).
 * - Quien compra elige su mesa, deja sus datos y reporta su pago: completo, o
 *   el 50 % ahora y el resto en 15 días. Eso crea una SOLICITUD con el pago
 *   en revisión.
 * - Cashea se atiende a mano: la solicitud queda anotada (casheaPedidaEn) y la
 *   tienda sigue por WhatsApp. Cuando paga, el admin toca «Pagó con Cashea».
 * - La mesa NO se bloquea mientras se revisa: queda tomada solo cuando el
 *   admin confirma un pago. Esa confirmación es atómica: si dos personas
 *   pidieron la misma mesa, gana el primer pago confirmado y el segundo avisa.
 * - Con el 50 % la mesa queda «Apartada» con saldo pendiente y fecha límite
 *   (venceEn); al completar el pago queda «Pagada». Si el plazo se vence, el
 *   panel lo avisa: nada se anula solo, eso lo decide el administrador.
 * - Las reservas hechas antes de esta regla no tienen fecha límite (venceEn
 *   vacío) hasta que el administrador les ponga una.
 *
 * Las tablas se crean solas al arrancar (no hay que correr SQL a mano).
 */

export type TipoStand = "mercader" | "gremio" | "gran_gremio";

export const TIPOS_STAND: Record<TipoStand, { nombre: string; precio: number; prefijo: string; cantidad: number; color: string; incluye: string[] }> = {
  mercader: {
    nombre: "Mercader", precio: 299, prefijo: "M", cantidad: 60, color: "#38bdf8",
    incluye: ["Mesa en el corredor comercial", "1 misión en el Level Pass: tu stand da experiencia"],
  },
  gremio: {
    nombre: "Gremio", precio: 399, prefijo: "G", cantidad: 12, color: "#a78bfa",
    incluye: ["Mesa en el Gran Salón", "Punto oficial de venta de boletería", "Recuperas el 60% del valor del stand en ventas de boletos", "2 misiones en el Level Pass: tu stand da experiencia"],
  },
  gran_gremio: {
    nombre: "Gran Gremio", precio: 499, prefijo: "GG", cantidad: 8, color: "#fbbf24",
    incluye: ["Mesa en primera fila del Gran Salón, bordeando al público frente al escenario", "Punto oficial de venta de boletería", "Recuperas el 100% del valor del stand + 10% en ventas de boletos", "3 misiones en el Level Pass: tu stand da experiencia"],
  },
};

/**
 * Ubicación de cada mesa en el plano oficial (x, y en % del plano), sacada de
 * las mesas dibujadas en mapa-fest.svg. Se aplica sola a las mesas que aún no
 * tienen punto; si el admin mueve una mesa, se respeta su cambio.
 */
/** Subir al cambiar la distribución: reubica todas las mesas una vez */
export const VERSION_PLANO = "v2-gran-gremio-frente";

export const PLANO_STANDS: [string, TipoStand, number, number][] = [
  ["GG-01", "gran_gremio", 66.78, 36.69],
  ["GG-02", "gran_gremio", 70.05, 36.69],
  ["GG-03", "gran_gremio", 73.25, 36.69],
  ["GG-04", "gran_gremio", 76.45, 36.69],
  ["GG-05", "gran_gremio", 66.78, 56.2],
  ["GG-06", "gran_gremio", 70.05, 56.2],
  ["GG-07", "gran_gremio", 73.25, 56.2],
  ["GG-08", "gran_gremio", 76.45, 56.2],
  ["G-01", "gremio", 60.38, 36.69],
  ["G-02", "gremio", 63.58, 36.69],
  ["G-03", "gremio", 57.85, 41.39],
  ["G-04", "gremio", 57.85, 46.57],
  ["G-05", "gremio", 57.85, 51.75],
  ["G-06", "gremio", 60.38, 56.2],
  ["G-07", "gremio", 63.58, 56.2],
  ["G-08", "gremio", 53.98, 35.12],
  ["G-09", "gremio", 53.98, 40.3],
  ["G-10", "gremio", 53.98, 45.48],
  ["G-11", "gremio", 53.98, 50.66],
  ["G-12", "gremio", 53.98, 55.84],
  ["M-01", "mercader", 54.43, 66.08],
  ["M-02", "mercader", 57.55, 66.08],
  ["M-03", "mercader", 60.68, 66.08],
  ["M-04", "mercader", 63.8, 66.08],
  ["M-05", "mercader", 66.93, 66.08],
  ["M-06", "mercader", 70.13, 66.08],
  ["M-07", "mercader", 73.25, 66.08],
  ["M-08", "mercader", 76.38, 66.08],
  ["M-09", "mercader", 50.26, 71.87],
  ["M-10", "mercader", 53.39, 71.87],
  ["M-11", "mercader", 56.58, 71.87],
  ["M-12", "mercader", 59.71, 71.87],
  ["M-13", "mercader", 62.83, 71.87],
  ["M-14", "mercader", 66.03, 71.87],
  ["M-15", "mercader", 69.16, 71.87],
  ["M-16", "mercader", 72.28, 71.87],
  ["M-17", "mercader", 75.48, 71.87],
  ["M-18", "mercader", 78.61, 71.87],
  ["M-19", "mercader", 52.34, 62.41],
  ["M-20", "mercader", 16.48, 47.89],
  ["M-21", "mercader", 19.68, 47.89],
  ["M-22", "mercader", 22.88, 47.89],
  ["M-23", "mercader", 26.08, 47.89],
  ["M-24", "mercader", 29.28, 47.89],
  ["M-25", "mercader", 32.48, 47.89],
  ["M-26", "mercader", 34.71, 47.89],
  ["M-27", "mercader", 8.67, 57.05],
  ["M-28", "mercader", 11.87, 57.05],
  ["M-29", "mercader", 15.07, 57.05],
  ["M-30", "mercader", 23.92, 57.05],
  ["M-31", "mercader", 27.12, 57.05],
  ["M-32", "mercader", 30.32, 57.05],
  ["M-33", "mercader", 33.52, 57.05],
  ["M-34", "mercader", 8.67, 58.73],
  ["M-35", "mercader", 11.87, 58.73],
  ["M-36", "mercader", 15.07, 58.73],
  ["M-37", "mercader", 23.92, 58.73],
  ["M-38", "mercader", 27.12, 58.73],
  ["M-39", "mercader", 30.32, 58.73],
  ["M-40", "mercader", 33.52, 58.73],
  ["M-41", "mercader", 24.52, 78.13],
  ["M-42", "mercader", 27.72, 78.13],
  ["M-43", "mercader", 30.92, 78.13],
  ["M-44", "mercader", 24.52, 79.82],
  ["M-45", "mercader", 27.72, 79.82],
  ["M-46", "mercader", 30.92, 79.82],
  ["M-47", "mercader", 58.15, 29.46],
  ["M-48", "mercader", 61.35, 29.46],
  ["M-49", "mercader", 64.55, 29.46],
  ["M-50", "mercader", 67.75, 29.46],
  ["M-51", "mercader", 70.94, 29.46],
  ["M-52", "mercader", 74.14, 29.46],
  ["M-53", "mercader", 77.34, 29.46],
  ["M-54", "mercader", 58.15, 63.55],
  ["M-55", "mercader", 61.35, 63.55],
  ["M-56", "mercader", 64.55, 63.55],
  ["M-57", "mercader", 67.75, 63.55],
  ["M-58", "mercader", 70.94, 63.55],
  ["M-59", "mercader", 74.14, 63.55],
  ["M-60", "mercader", 77.34, 63.55],
];

/** Primer pago para apartar; el resto se paga en DIAS_SALDO días */
export const ABONO_PCT = 50;

const filas = <T>(r: unknown): T[] => ((r as [T[]])?.[0] ?? []) as T[];
/** Los TIMESTAMP crudos llegan como texto sin zona horaria: se piden en segundos y se mandan en ISO */
const iso = (segundos: unknown): string | null => (segundos == null ? null : new Date(Number(segundos) * 1000).toISOString());

export async function asegurarTablasStands(db: Ejecutor) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festStands (
    id int AUTO_INCREMENT PRIMARY KEY,
    numero varchar(10) NOT NULL,
    tipo varchar(20) NOT NULL,
    x decimal(6,3) NULL,
    y decimal(6,3) NULL,
    estado varchar(20) NOT NULL DEFAULT 'libre',
    reservaId int NULL,
    actualizadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_stand_numero (numero)
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festStandReservas (
    id int AUTO_INCREMENT PRIMARY KEY,
    standId int NOT NULL,
    tipo varchar(20) NOT NULL,
    precio decimal(10,2) NOT NULL,
    negocio varchar(150) NOT NULL,
    contacto varchar(150) NOT NULL,
    email varchar(320) NOT NULL,
    whatsapp varchar(40) NOT NULL,
    rif varchar(40) NULL,
    modalidad varchar(20) NOT NULL,
    estado varchar(20) NOT NULL DEFAULT 'pendiente',
    pagado decimal(10,2) NOT NULL DEFAULT 0,
    notas text NULL,
    creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    confirmadaEn timestamp NULL,
    INDEX idx_reserva_stand (standId),
    INDEX idx_reserva_estado (estado)
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festStandPagos (
    id int AUTO_INCREMENT PRIMARY KEY,
    reservaId int NOT NULL,
    monto decimal(10,2) NOT NULL,
    metodo varchar(30) NOT NULL,
    referencia varchar(120) NULL,
    comprobanteUrl varchar(600) NULL,
    estado varchar(20) NOT NULL DEFAULT 'pendiente',
    creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revisadoEn timestamp NULL,
    INDEX idx_pago_reserva (reservaId)
  )`);
  // Plazo para pagar el resto y solicitudes de Cashea por WhatsApp
  const columnas = new Set(filas<{ c: string }>(await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'festStandReservas'`)).map(x => x.c));
  for (const [c, tipo] of [["plazoDias", "int NULL"], ["venceEn", "timestamp NULL"], ["casheaPedidaEn", "timestamp NULL"]] as const) {
    if (!columnas.has(c)) await db.execute(sql.raw(`ALTER TABLE festStandReservas ADD COLUMN \`${c}\` ${tipo}`));
  }
  // Las mesas se crean la primera vez con su numeración
  const [[{ n }]] = await db.execute(sql`SELECT COUNT(*) AS n FROM festStands`) as unknown as [[{ n: number }]];
  if (Number(n) === 0) {
    for (const [tipo, t] of Object.entries(TIPOS_STAND) as [TipoStand, (typeof TIPOS_STAND)[TipoStand]][]) {
      for (let i = 1; i <= t.cantidad; i++) {
        const numero = `${t.prefijo}-${String(i).padStart(2, "0")}`;
        await db.execute(sql`INSERT IGNORE INTO festStands (numero, tipo) VALUES (${numero}, ${tipo})`);
      }
    }
    console.log("[Stands] Mesas creadas: 60 Mercader, 12 Gremio, 8 Gran Gremio");
  }
  // Cada mesa en su lugar del plano. Cuando cambia la versión del plano se
  // reubican todas una vez; después solo las que no tienen punto, así se
  // respetan los cambios que haga el admin.
  await db.execute(sql`CREATE TABLE IF NOT EXISTS festStandsMeta (clave varchar(40) PRIMARY KEY, valor varchar(100) NOT NULL)`);
  const [[meta]] = await db.execute(sql`SELECT valor FROM festStandsMeta WHERE clave = 'plano'`) as unknown as [[{ valor: string } | undefined]];
  const forzar = meta?.valor !== VERSION_PLANO;
  for (const [numero, , x, y] of PLANO_STANDS) {
    if (forzar) await db.execute(sql`UPDATE festStands SET x = ${x}, y = ${y} WHERE numero = ${numero}`);
    else await db.execute(sql`UPDATE festStands SET x = ${x}, y = ${y} WHERE numero = ${numero} AND x IS NULL`);
  }
  if (forzar) {
    await db.execute(sql`INSERT INTO festStandsMeta (clave, valor) VALUES ('plano', ${VERSION_PLANO}) ON DUPLICATE KEY UPDATE valor = ${VERSION_PLANO}`);
    console.log(`[Stands] Plano ${VERSION_PLANO}: mesas reubicadas`);
  }
}

export type StandPublico = { id: number; numero: string; tipo: TipoStand; x: number | null; y: number | null; libre: boolean };

/** Mapa público: qué mesas están libres (sin datos de quién compró) */
export async function standsPublicos(): Promise<{ stands: StandPublico[]; disponibles: Record<TipoStand, number> }> {
  const db = await getDb();
  const disponibles = { mercader: 0, gremio: 0, gran_gremio: 0 } as Record<TipoStand, number>;
  if (!db) return { stands: [], disponibles };
  const r = filas<{ id: number; numero: string; tipo: TipoStand; x: string | null; y: string | null; estado: string }>(
    await db.execute(sql`SELECT id, numero, tipo, x, y, estado FROM festStands ORDER BY tipo, numero`),
  );
  const stands = r.map(s => ({
    id: s.id, numero: s.numero, tipo: s.tipo,
    x: s.x === null ? null : Number(s.x), y: s.y === null ? null : Number(s.y),
    libre: s.estado === "libre",
  }));
  for (const s of stands) if (s.libre && s.tipo in disponibles) disponibles[s.tipo]++;
  return { stands, disponibles };
}

export type DatosSolicitud = {
  standId: number; negocio: string; contacto: string; email: string; whatsapp: string; rif?: string;
  modalidad: "abono" | "completo"; metodo: string; referencia: string; comprobanteUrl?: string;
};

/** Solicitud de compra: queda en revisión hasta que el admin confirme el pago */
export async function crearSolicitud(d: DatosSolicitud) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [stand] = filas<{ id: number; numero: string; tipo: TipoStand; estado: string }>(
    await db.execute(sql`SELECT id, numero, tipo, estado FROM festStands WHERE id = ${d.standId} LIMIT 1`),
  );
  if (!stand) throw new Error("Ese stand no existe");
  if (stand.estado !== "libre") throw new Error(`El stand ${stand.numero} ya fue reservado. Elige otro, por favor.`);
  const t = TIPOS_STAND[stand.tipo];
  const monto = d.modalidad === "abono" ? Math.round(t.precio * ABONO_PCT) / 100 : t.precio;
  // La solicitud, su pago y el aviso quedan guardados juntos, o ninguno
  const { reservaId, pagoId } = await enTransaccion(async tx => {
    const [m] = filas<{ estado: string }>(await tx.execute(sql`SELECT estado FROM festStands WHERE id = ${stand.id} FOR SHARE`));
    if (m?.estado !== "libre") throw new Error(`El stand ${stand.numero} ya fue reservado. Elige otro, por favor.`);
    const res = await tx.execute(sql`INSERT INTO festStandReservas
      (standId, tipo, precio, negocio, contacto, email, whatsapp, rif, modalidad, plazoDias)
      VALUES (${stand.id}, ${stand.tipo}, ${t.precio}, ${d.negocio}, ${d.contacto}, ${d.email}, ${d.whatsapp}, ${d.rif ?? null}, ${d.modalidad}, ${d.modalidad === "abono" ? DIAS_SALDO : null})`);
    const reservaId = Number((res as any)?.[0]?.insertId);
    const insPago = await tx.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia, comprobanteUrl)
      VALUES (${reservaId}, ${monto}, ${d.metodo}, ${d.referencia}, ${d.comprobanteUrl ?? null})`);
    const pagoId = Number((insPago as any)?.[0]?.insertId);
    await anotarAviso(tx, "reportado", pagoId, d.metodo === "crypto" ? ESPERA_VERIFICACION_S : 0);
    return { reservaId, pagoId };
  });
  pedirDespacho();
  // Binance Pay: con el número de transacción se verifica solo. Si coincide,
  // la mesa queda reservada al instante; si no, sigue a revisión manual.
  let avisoBinance: string | null = null;
  if (d.metodo === "crypto") {
    try {
      const { verificarPagoBinance, MENSAJE_BINANCE } = await import("./binancePay");
      const v = await verificarPagoBinance({ transactionId: d.referencia, montoUsd: monto, usos: [`stand-pago:${pagoId}`] });
      if (v.ok) {
        await aprobarPago(pagoId, undefined, { evidencia: v.evidencia });
        return { ok: true, reservaId, numero: stand.numero, monto, tipo: t.nombre, aprobado: true, aviso: null as string | null };
      }
      avisoBinance = MENSAJE_BINANCE[v.motivo] ?? null;
    } catch (e: any) { console.warn(`[Stands] verificación Binance: ${resumenDe(e)}`); }
  }
  // Aviso al admin (no frena la solicitud si falla)
  try {
    const { insertAdminNotification } = await import("./db");
    await insertAdminNotification({ type: "new_order", title: "Nueva solicitud de stand", body: `${stand.numero} · ${t.nombre} · ${d.negocio} · $${monto} (${d.modalidad === "abono" ? `primer pago del ${ABONO_PCT}%` : "pago completo"})` });
    const { enviarPushAdmins } = await import("./push");
    await enviarPushAdmins({ titulo: `🏪 Stand ${stand.numero} · ${d.negocio}`, cuerpo: `${t.nombre} · reportó $${monto}. Revisa el pago.`, url: "/admin?tab=stands", etiqueta: `stand-${reservaId}` });
  } catch (e) { console.warn("[Stands] aviso al admin:", e); }
  avisarCambio();
  return { ok: true, reservaId, numero: stand.numero, monto, tipo: t.nombre, aprobado: false, aviso: avisoBinance };
}

/** Todo para el admin: mesas, solicitudes y pagos */
export async function panelStands() {
  const db = await getDb();
  if (!db) return { stands: [], reservas: [], pagos: [], cashea: { activo: false, ordenes: [] }, whatsapp: "" };
  const stands = filas<any>(await db.execute(sql`SELECT * FROM festStands ORDER BY tipo, numero`))
    .map(s => ({ ...s, x: s.x === null ? null : Number(s.x), y: s.y === null ? null : Number(s.y) }));
  const reservas = filas<any>(await db.execute(sql`SELECT r.*, s.numero, UNIX_TIMESTAMP(r.creadoEn) AS creadoTs, UNIX_TIMESTAMP(r.confirmadaEn) AS confirmadaTs,
      UNIX_TIMESTAMP(r.venceEn) AS venceTs, UNIX_TIMESTAMP(r.casheaPedidaEn) AS casheaTs
    FROM festStandReservas r JOIN festStands s ON s.id = r.standId ORDER BY r.creadoEn DESC`))
    .map(({ creadoTs, confirmadaTs, venceTs, casheaTs, ...r }) => ({
      ...r, precio: Number(r.precio), pagado: Number(r.pagado),
      creadoEn: iso(creadoTs), confirmadaEn: iso(confirmadaTs), venceEn: iso(venceTs), casheaPedidaEn: iso(casheaTs),
    }));
  const pagos = filas<any>(await db.execute(sql`SELECT *, UNIX_TIMESTAMP(creadoEn) AS creadoTs FROM festStandPagos ORDER BY creadoEn DESC`))
    .map(({ creadoTs, ...p }) => ({ ...p, monto: Number(p.monto), creadoEn: iso(creadoTs), binance: null as Awaited<ReturnType<typeof conflictoDeReferencia>> }));
  // Los de Binance por revisar: si esa transacción ya pagó otra cosa, o si otra tienda reportó la misma
  for (const p of pagos) if (p.estado === "pendiente" && p.metodo === "crypto") {
    p.binance = await conflictoDeReferencia(db, { referencia: p.referenciaRevisada ?? p.referencia, usos: await usosDeStand(db, p), pagoId: Number(p.id) });
  }
  // Enlace personal de cada tienda para pagar su saldo, y las órdenes de Cashea
  const saldo = await import("./standSaldo");
  const { whatsappDeVentas } = await import("./standCashea");
  return {
    stands, pagos, whatsapp: await whatsappDeVentas(),
    reservas: reservas.map(r => ({ ...r, enlaceSaldo: saldo.enlaceDeSaldo(Number(r.id)) })),
    cashea: { activo: saldo.casheaConfig().activo, ordenes: await saldo.casheaPanel() },
  };
}

/**
 * Aprobar un pago. Si la solicitud aún no tiene mesa tomada, la toma en este
 * momento SOLO si sigue libre (o ya es suya): así nadie más puede quedarse con
 * ella. Devuelve error claro si otra persona la confirmó antes.
 */
export async function aprobarPago(pagoId: number, montoReal?: number, op: { evidencia?: Evidencia; vista?: string } = {}) {
  return despuesDeAprobar(await enTransaccion(tx => aprobarEnTx(tx, pagoId, { monto: montoReal, ...op })));
}

const centimos = (n: unknown) => Math.round(Number(n) * 100);

/**
 * Todo lo que mueve dinero de una reserva empieza por bloquear su fila, y en este
 * orden: reserva → pagos → mesa → avisos. Así, aunque haya dos servidores, los
 * pagos de un mismo stand entran de a uno y cada uno ve lo que dejó el anterior.
 */
export async function bloquearReserva(tx: Tx, reservaId: number) {
  const [r] = filas<any>(await tx.execute(sql`SELECT * FROM festStandReservas WHERE id = ${reservaId} FOR UPDATE`));
  return r;
}

type Aprobado = { yaEstaba: boolean; reserva: any; monto: number; pagado: number; completo: boolean };
/** Aprueba un pago dentro de una transacción: pago, saldo, mesa y aviso, juntos o ninguno */
export async function aprobarEnTx(tx: Tx, pagoId: number, op: { monto?: number; cierraCashea?: boolean; evidencia?: Evidencia; vista?: string } = {}): Promise<Aprobado> {
  const [de] = filas<{ reservaId: number }>(await tx.execute(sql`SELECT reservaId FROM festStandPagos WHERE id = ${pagoId}`));
  if (!de) throw new Error("Pago no encontrado");
  const reserva = await bloquearReserva(tx, de.reservaId);
  if (!reserva) throw new Error("Solicitud no encontrada");
  const [pago] = filas<any>(await tx.execute(sql`SELECT * FROM festStandPagos WHERE id = ${pagoId} FOR UPDATE`));
  if (!pago) throw new Error("Pago no encontrado");
  if (pago.estado === "aprobado") return { yaEstaba: true, reserva, monto: Number(pago.monto), pagado: Number(reserva.pagado), completo: reserva.estado === "pagado" };
  if (pago.estado !== "pendiente") throw new Error("Ese pago ya fue rechazado");
  if (reserva.estado === "rechazada") throw new Error("Esta solicitud fue rechazada");
  if (!op.cierraCashea && await ordenCerrandose(tx, reserva.id)) throw new Error(AVISO_CERRANDOSE);

  // En céntimos, con lo pagado que hay ahora mismo y no el que se vio al abrir el panel
  const cent = centimos(op.monto ?? pago.monto), falta = centimos(reserva.precio) - centimos(reserva.pagado);
  if (!(cent > 0)) throw new Error("El monto debe ser mayor que cero");
  if (falta <= 0) throw new Error("Este stand ya está pagado por completo. Si este pago llegó de más, recházalo aquí y devuélvelo a la tienda.");
  if (cent > falta) throw new Error(`Son más de los $${(falta / 100).toFixed(2)} que faltan por pagar. Aprueba solo lo que falta o rechaza el pago.`);
  // La persona aprueba el número que vio en pantalla, no el que otra persona puso mientras tanto
  if (op.vista !== undefined && pago.metodo === "crypto" && op.vista !== String(pago.referenciaRevisada ?? pago.referencia ?? "")) throw new Error(CAMBIO);
  // Una transacción de Binance paga una sola cosa, la apruebe quien la apruebe
  await reclamarReferencia(tx, { metodo: pago.metodo, referencia: pago.referenciaRevisada ?? pago.referencia, monto: cent / 100, usos: await usosDeStand(tx, pago), pagoId, evidencia: op.evidencia });
  const monto = cent / 100, pagado = (centimos(reserva.pagado) + cent) / 100, completo = cent === falta;
  const estadoMesa = completo ? "pagado" : "apartado";

  // Toma de la mesa: atómica. Solo si está libre o ya es de esta solicitud.
  const [res] = await tx.execute(sql`UPDATE festStands SET estado = ${estadoMesa}, reservaId = ${reserva.id}
    WHERE id = ${reserva.standId} AND (estado = 'libre' OR reservaId = ${reserva.id})`) as any;
  if (!res?.affectedRows) {
    const [otra] = filas<any>(await tx.execute(sql`SELECT s.numero, r.negocio FROM festStands s LEFT JOIN festStandReservas r ON r.id = s.reservaId WHERE s.id = ${reserva.standId}`));
    throw new Error(`La mesa ${otra?.numero ?? ""} ya es de «${otra?.negocio ?? "otra tienda"}». Asígnale otra mesa libre a esta solicitud antes de aprobar.`);
  }
  await tx.execute(sql`UPDATE festStandPagos SET estado = 'aprobado', monto = ${monto}, revisadoEn = NOW() WHERE id = ${pagoId}`);
  // El plazo para el resto empieza con el primer pago confirmado, no con la solicitud
  const plazo = !completo && reserva.plazoDias && !reserva.confirmadaEn ? finDelPlazo(Number(reserva.plazoDias)) : null;
  await tx.execute(sql`UPDATE festStandReservas SET pagado = ${pagado}, estado = ${estadoMesa},
    confirmadaEn = COALESCE(confirmadaEn, NOW()) WHERE id = ${reserva.id}`);
  if (completo) await tx.execute(sql`UPDATE festStandReservas SET venceEn = NULL, casheaPedidaEn = NULL WHERE id = ${reserva.id}`);
  else if (plazo) await tx.execute(sql`UPDATE festStandReservas SET venceEn = FROM_UNIXTIME(${Math.floor(plazo.getTime() / 1000)}) WHERE id = ${reserva.id}`);
  await anotarAviso(tx, completo ? "liquidado" : "abono", pagoId);
  return { yaEstaba: false, reserva, monto, pagado, completo };
}

/** Lo que sigue al commit: aviso, factura y correo. Si algo de esto falla, el pago ya quedó guardado */
export async function despuesDeAprobar(hecho: Aprobado) {
  const { reserva, monto, pagado, completo } = hecho;
  if (hecho.yaEstaba) return { ok: true, yaEstaba: true, completo };
  const db = (await getDb())!;
  pedirDespacho();
  const [{ venceTs }] = filas<{ venceTs: number | null }>(await db.execute(sql`SELECT UNIX_TIMESTAMP(venceEn) AS venceTs FROM festStandReservas WHERE id = ${reserva.id}`));
  const limite = venceTs ? fechaLimite(new Date(Number(venceTs) * 1000)) : null;

  // Pagado por completo: se emite la factura (una sola vez)
  let factura: { numero: string; url: string } | null = null;
  if (completo) {
    try { factura = await (await import("./facturaStand")).emitirFactura(reserva.id); }
    catch (e) { console.warn("[Stands] factura:", e); }
  }

  // Correo al cliente con su mesa confirmada y el saldo
  try {
    const [s] = filas<any>(await db.execute(sql`SELECT numero FROM festStands WHERE id = ${reserva.standId}`));
    if (!reserva.email) throw new Error("sin correo");
    const { sendEmail } = await import("./_core/notification");
    const t = TIPOS_STAND[reserva.tipo as TipoStand];
    const saldo = Math.max(0, Number(reserva.precio) - pagado);
    const { enlaceDeSaldo, casheaConfig, ordenCasheaDe } = await import("./standSaldo");
    const enlaceSaldo = enlaceDeSaldo(Number(reserva.id));
    const casheaActivo = casheaConfig().activo;
    // Si la tienda paga con Cashea, el resto no lo paga aquí: lo financia Cashea
    const ordenCashea = completo ? null : await ordenCasheaDe(Number(reserva.id));
    const fila = (k: string, v: string) => `<tr><td style="padding:8px 0;color:#9a93a6">${k}</td><td style="padding:8px 0;text-align:right;font-weight:700;color:#ffffff">${v}</td></tr>`;
    const asunto = completo
      ? `✅ Tu stand ${s?.numero} está pagado · Isekai World Fest 2027`
      : `✅ Tu lugar quedó apartado: stand ${s?.numero} · Isekai World Fest 2027`;
    await sendEmail(reserva.email, asunto, `
      <h2>${completo ? "¡Tu stand está pagado!" : "¡Tu lugar quedó apartado!"}</h2>
      <p>Hola, ${reserva.contacto}. Confirmamos el pago de <strong>$${monto.toFixed(2)}</strong> de <strong>${reserva.negocio}</strong>.
      ${completo ? "Tu stand está pagado por completo." : "Tu mesa ya está reservada a tu nombre."} Nadie más puede apartarla.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #2a2433;border-bottom:1px solid #2a2433">
        ${fila("Stand", `${s?.numero ?? ""} · ${t?.nombre ?? reserva.tipo}`)}
        ${fila("Precio del stand", `$${Number(reserva.precio).toFixed(2)}`)}
        ${fila("Pagado hasta hoy", `$${pagado.toFixed(2)}`)}
        ${fila(saldo > 0 ? (ordenCashea ? "Resto (con Cashea)" : "Saldo pendiente") : "Saldo", saldo > 0 ? `$${saldo.toFixed(2)}` : "Pagado ✓")}
        ${saldo > 0 && limite ? fila("Fecha límite del saldo", limite) : ""}
        ${factura ? fila("Factura", `N.º ${factura.numero}`) : ""}
      </table>
      ${factura ? `<div style="text-align:center;margin:20px 0 4px"><a href="${factura.url}" class="btn">Ver y descargar tu factura →</a></div>
      <p style="text-align:center;color:#9a93a6;font-size:13px">Ábrela y toca «Imprimir o guardar en PDF» para conservarla.</p>` : ""}
      ${saldo > 0 && ordenCashea ? `<p>Con este pago queda cubierta tu inicial. Ahora cerramos tu orden de Cashea n.º ${ordenCashea.orderId ?? ""}: el resto lo pagas en cuotas a Cashea. Te avisamos por correo cuando tu stand quede pagado.</p>
      <div style="text-align:center;margin:20px 0 4px"><a href="${enlaceSaldo}" class="btn">Ver tu stand →</a></div>` : saldo > 0 ? `<p>El saldo de <strong>$${saldo.toFixed(2)}</strong> ${limite ? `se paga a más tardar el <strong>${limite}</strong>` : "lo puedes pagar antes del evento"}, desde tu enlace personal${casheaActivo ? ": de contado o en cuotas con Cashea" : ""}. Guarda este correo para tenerlo a mano.</p>
      <div style="text-align:center;margin:20px 0 4px"><a href="${enlaceSaldo}" class="btn">Pagar el saldo de tu stand →</a></div>
      <p style="text-align:center;color:#9a93a6;font-size:13px">¿Dudas? Escríbenos a <a href="mailto:ventas@isekaiworld.co">ventas@isekaiworld.co</a>.</p>` : ""}
      <div style="text-align:center;margin:24px 0"><a href="https://www.isekaiworld.co/stands" ${saldo > 0 ? 'style="color:#9a93a6"' : 'class="btn"'}>Ver el plano de stands →</a></div>
      <p style="color:#9a93a6">Isekai World Fest 2027 · 14 y 15 de agosto · Maracaibo, Venezuela</p>`,
      completo ? `Stand ${s?.numero} pagado por completo` : `Tu stand ${s?.numero} quedó apartado a tu nombre`);
  } catch (e) { console.warn("[Stands] correo al cliente:", e); }
  avisarCambio();
  sincronizarTiendas();
  return { ok: true, completo, pagado, factura };
}

export async function rechazarPago(pagoId: number) {
  await enTransaccion(async tx => {
    const [de] = filas<{ reservaId: number }>(await tx.execute(sql`SELECT reservaId FROM festStandPagos WHERE id = ${pagoId}`));
    if (!de) throw new Error("Pago no encontrado");
    const r = await bloquearReserva(tx, de.reservaId);
    const [pago] = filas<any>(await tx.execute(sql`SELECT * FROM festStandPagos WHERE id = ${pagoId} FOR UPDATE`));
    if (pago.estado === "aprobado") throw new Error("Ese pago ya fue aprobado");
    if (pago.estado === "rechazado") return;
    await tx.execute(sql`UPDATE festStandPagos SET estado = 'rechazado', revisadoEn = NOW() WHERE id = ${pagoId}`);
    // Si la solicitud no tenía nada confirmado, queda rechazada
    if (r && r.estado === "pendiente" && Number(r.pagado) === 0) {
      await tx.execute(sql`UPDATE festStandReservas SET estado = 'rechazada' WHERE id = ${r.id}`);
    }
    await anotarAviso(tx, "rechazado", pagoId);
  });
  pedirDespacho();
  avisarCambio();
  return { ok: true };
}

/**
 * Venta registrada por el admin o un agente: para quien ya pagó (por ejemplo
 * en efectivo). Crea la reserva y aprueba el pago en un paso: la mesa queda
 * tomada al instante si sigue libre.
 */
export async function ventaDirecta(d: {
  standId: number; negocio: string; contacto: string; email?: string; whatsapp?: string;
  monto: number; metodo: string; referencia?: string;
}) {
  // La reserva, el pago y la mesa quedan juntos: si algo falla no queda una reserva fantasma
  return despuesDeAprobar(await enTransaccion(async tx => {
    const [stand] = filas<{ id: number; numero: string; tipo: TipoStand; estado: string }>(
      await tx.execute(sql`SELECT id, numero, tipo, estado FROM festStands WHERE id = ${d.standId} FOR UPDATE`));
    if (!stand) throw new Error("Ese stand no existe");
    if (stand.estado !== "libre") throw new Error(`El stand ${stand.numero} no está libre`);
    const t = TIPOS_STAND[stand.tipo];
    const modalidad = d.monto + 0.009 >= t.precio ? "completo" : "abono";
    const res = await tx.execute(sql`INSERT INTO festStandReservas
      (standId, tipo, precio, negocio, contacto, email, whatsapp, modalidad, plazoDias, notas)
      VALUES (${stand.id}, ${stand.tipo}, ${t.precio}, ${d.negocio}, ${d.contacto}, ${d.email ?? ""}, ${d.whatsapp ?? ""}, ${modalidad}, ${modalidad === "abono" && d.metodo !== "cashea" ? DIAS_SALDO : null}, ${"Venta registrada en el admin"})`);
    const p = await tx.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia) VALUES (${Number((res as any)?.[0]?.insertId)}, ${d.monto}, ${d.metodo}, ${d.referencia ?? ""})`);
    return aprobarEnTx(tx, Number((p as any)?.[0]?.insertId));
  }));
}

/** El admin registra un pago recibido (abono siguiente o el resto) */
export async function registrarPagoAdmin(reservaId: number, monto: number | "todo", metodo: string, referencia: string, op: { clave?: string; sinPendientes?: boolean } = {}) {
  return despuesDeAprobar(await enTransaccion(async tx => {
    const r = await bloquearReserva(tx, reservaId);
    if (!r) throw new Error("Reserva no encontrada");
    if (op.clave) {
      const [ya] = filas<{ id: number; reservaId: number }>(await tx.execute(sql`SELECT id, reservaId FROM festStandPagos WHERE clave = ${op.clave}`));
      if (ya && Number(ya.reservaId) !== Number(r.id)) throw new Error("Este cobro ya se registró en otro stand. Recarga la página.");
      if (ya) return aprobarEnTx(tx, Number(ya.id));   // el mismo envío otra vez: no se cobra de nuevo
    }
    if (r.estado === "pagado") throw new Error("Este stand ya está pagado por completo");
    if (r.estado === "rechazada") throw new Error("Esta reserva está anulada");
    if (op.sinPendientes) {
      const [{ n }] = filas<{ n: number }>(await tx.execute(sql`SELECT COUNT(*) AS n FROM festStandPagos WHERE reservaId = ${reservaId} AND estado = 'pendiente'`));
      if (Number(n) > 0) throw new Error("Esta tienda tiene un pago por revisar. Apruébalo o recházalo primero, para no contarlo dos veces.");
    }
    const falta = (centimos(r.precio) - centimos(r.pagado)) / 100;
    if (monto !== "todo" && centimos(monto) > centimos(falta)) throw new Error(`Son más de los $${falta.toFixed(2)} que faltan por pagar`);
    const res = await tx.execute(sql`INSERT INTO festStandPagos (reservaId, monto, metodo, referencia, clave) VALUES (${reservaId}, ${monto === "todo" ? falta : monto}, ${metodo}, ${referencia}, ${op.clave ?? null})`);
    return aprobarEnTx(tx, Number((res as any)?.[0]?.insertId));
  }));
}

/** Cambiar la fecha límite del saldo (día completo, hora de Venezuela) o quitarla */
export async function fijarPlazo(reservaId: number, dia: string | null) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [r] = filas<{ estado: string }>(await db.execute(sql`SELECT estado FROM festStandReservas WHERE id = ${reservaId} LIMIT 1`));
  if (!r) throw new Error("Reserva no encontrada");
  if (r.estado !== "apartado") throw new Error("Solo se pone plazo a un stand apartado que todavía debe saldo");
  if (dia) {
    const fin = new Date(`${dia}T23:59:59-04:00`);
    if (Number.isNaN(fin.getTime())) throw new Error("Esa fecha no es válida");
    await db.execute(sql`UPDATE festStandReservas SET venceEn = FROM_UNIXTIME(${Math.floor(fin.getTime() / 1000)}) WHERE id = ${reservaId}`);
  } else await db.execute(sql`UPDATE festStandReservas SET venceEn = NULL WHERE id = ${reservaId}`);
  avisarCambio();
  return { ok: true };
}

/** Corregir los datos de contacto de una reserva. El correo es con el que la tienda recibe sus accesos. */
export async function editarContacto(reservaId: number, d: { negocio: string; contacto: string; email: string; whatsapp: string }) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [r] = filas<any>(await db.execute(sql`SELECT id FROM festStandReservas WHERE id = ${reservaId}`));
  if (!r) throw new Error("Reserva no encontrada");
  await db.execute(sql`UPDATE festStandReservas SET negocio = ${d.negocio}, contacto = ${d.contacto}, email = ${d.email}, whatsapp = ${d.whatsapp} WHERE id = ${reservaId}`);
  avisarCambio();
  return { ok: true };
}

/** Cambiar la mesa de una solicitud (si la que pidió ya la tomó otro) */
export async function cambiarMesa(reservaId: number, standId: number) {
  await enTransaccion(async tx => {
    const r = await bloquearReserva(tx, reservaId);
    if (!r) throw new Error("Solicitud no encontrada");
    const [nueva] = filas<any>(await tx.execute(sql`SELECT * FROM festStands WHERE id = ${standId}`));
    if (!nueva) throw new Error("Mesa no encontrada");
    if (nueva.estado !== "libre") throw new Error(`La mesa ${nueva.numero} no está libre`);
    // Cambia el precio: no mientras Cashea está cerrando el resto
    if (r.estado !== "pagado" && await ordenCerrandose(tx, reservaId)) throw new Error(AVISO_CERRANDOSE);
    if (r.estado === "apartado" || r.estado === "pagado") {
      // Mueve la mesa tomada: toma la nueva (si sigue libre) y libera la anterior
      const [res] = await tx.execute(sql`UPDATE festStands SET estado = ${r.estado}, reservaId = ${r.id} WHERE id = ${standId} AND estado = 'libre'`) as any;
      if (!res?.affectedRows) throw new Error(`La mesa ${nueva.numero} acaba de ocuparse`);
      await tx.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL WHERE id = ${r.standId} AND reservaId = ${r.id}`);
    }
    // El precio sigue al tipo de la mesa nueva
    const precio = TIPOS_STAND[nueva.tipo as TipoStand]?.precio ?? Number(r.precio);
    await tx.execute(sql`UPDATE festStandReservas SET standId = ${standId}, tipo = ${nueva.tipo}, precio = ${precio} WHERE id = ${reservaId}`);
  });
  avisarCambio();
  sincronizarTiendas();
  return { ok: true };
}

/** Anular una reserva: libera la mesa (lo pagado queda registrado) */
export async function anularReserva(reservaId: number) {
  await enTransaccion(async tx => {
    const r = await bloquearReserva(tx, reservaId);
    if (r && r.estado !== "pagado" && await ordenCerrandose(tx, reservaId)) throw new Error(AVISO_CERRANDOSE);
    const enRevision = filas<{ id: number }>(await tx.execute(sql`SELECT id FROM festStandPagos WHERE reservaId = ${reservaId} AND estado = 'pendiente' FOR UPDATE`));
    await tx.execute(sql`UPDATE festStandReservas SET estado = 'rechazada' WHERE id = ${reservaId}`);
    await tx.execute(sql`UPDATE festStands SET estado = 'libre', reservaId = NULL WHERE reservaId = ${reservaId}`);
    await tx.execute(sql`UPDATE festStandPagos SET estado = 'rechazado', revisadoEn = NOW() WHERE reservaId = ${reservaId} AND estado = 'pendiente'`);
    for (const p of enRevision) await anotarAviso(tx, "rechazado", Number(p.id));
  });
  pedirDespacho();
  avisarCambio();
  sincronizarTiendas();
  return { ok: true };
}

/** Ubicar una mesa en el plano (x, y en % del plano) o quitarla */
export async function ubicarStand(standId: number, x: number | null, y: number | null) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  await db.execute(sql`UPDATE festStands SET x = ${x}, y = ${y} WHERE id = ${standId}`);
  avisarCambio();
  return { ok: true };
}

/** Bloquear una mesa (para uso interno) o volverla a poner a la venta */
export async function bloquearStand(standId: number, bloquear: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  if (bloquear) await db.execute(sql`UPDATE festStands SET estado = 'bloqueado' WHERE id = ${standId} AND estado = 'libre'`);
  else await db.execute(sql`UPDATE festStands SET estado = 'libre' WHERE id = ${standId} AND estado = 'bloqueado'`);
  avisarCambio();
  return { ok: true };
}

/**
 * Un pago de Binance que no se puede aprobar por su número: el administrador escribe
 * el correcto, o confirma que la transacción se había quedado en un pago ya rechazado.
 *
 * No aprueba nada ni borra nada: lo que reportó la tienda queda igual en `referencia`,
 * y cada cambio se anota con quién, cuándo y por qué. Una transacción que ya pagó algo
 * aprobado no se le quita a nadie.
 */
export async function conciliarBinance(pagoId: number, d: { referencia?: string; motivo: string }, adminId: number) {
  const motivo = d.motivo.trim().slice(0, 300);
  if (motivo.length < 5) throw new Error("Escribe el motivo del cambio");
  await enTransaccion(async tx => {
    const [de] = filas<{ reservaId: number }>(await tx.execute(sql`SELECT reservaId FROM festStandPagos WHERE id = ${pagoId}`));
    if (!de) throw new Error("Pago no encontrado");
    await bloquearReserva(tx, de.reservaId);
    const [pago] = filas<any>(await tx.execute(sql`SELECT * FROM festStandPagos WHERE id = ${pagoId} FOR UPDATE`));
    if (pago.metodo !== "crypto") throw new Error("Este pago no es de Binance");
    if (pago.estado !== "pendiente") throw new Error("Solo se puede corregir un pago por revisar");
    const antes = String(pago.referenciaRevisada ?? pago.referencia ?? ""), despues = (d.referencia ?? antes).trim().slice(0, 120);
    if (!claveBinance(despues)) throw new Error("Escribe el número de transacción completo, como sale en el comprobante de Binance");
    const c = await conflictoDeReferencia(tx, { referencia: despues, usos: await usosDeStand(tx, pago), pagoId, bloquear: true });
    if (c?.tipo === "usada" && !c.liberable) throw new Error(`Esa transacción ya pagó otra cosa: ${c.por}. No se puede usar aquí.`);
    if (!c?.liberable && claveBinance(despues) === claveBinance(antes)) throw new Error("No hay nada que corregir: esa referencia está libre");
    if (c?.liberable) await tx.execute(sql`UPDATE pagosBinanceUsados SET uso = ${`stand-pago:${pagoId}`} WHERE transactionId = ${c.liberable.transactionId} AND uso = ${c.liberable.uso}`);
    await tx.execute(sql`UPDATE festStandPagos SET referenciaRevisada = ${despues} WHERE id = ${pagoId}`);
    await tx.execute(sql`INSERT INTO festBinanceConciliaciones (pagoId, adminId, referenciaAntes, referenciaDespues, usoAntes, motivo) VALUES (${pagoId}, ${adminId}, ${antes}, ${despues}, ${c?.liberable?.uso ?? null}, ${motivo})`);
  });
  avisarCambio();
  return { ok: true };
}
