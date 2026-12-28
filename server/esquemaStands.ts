/**
 * Prepara y comprueba las tablas de los pagos de stands, sus avisos y los boletos.
 *
 * Nada que dependa de ellas funciona hasta que la comprobación pasa: las rutas
 * responden 503 y los avisos no arrancan (esquemaEstado.ts). El resto de la web
 * sigue abierta. Si falla, se reintenta solo y, si se encendió, avisa por correo (alertaEsquema.ts).
 *
 *   - Cada paso se puede repetir y completa lo que otro dejó a medias.
 *   - Un solo servidor migra a la vez (candado de MySQL); los demás esperan y comprueban.
 *   - Solo agrega: tablas nuevas y columnas que pueden ir vacías. La versión anterior
 *     del código sigue funcionando, también mientras convive con esta en un despliegue.
 *   - Si una tabla está ocupada, se rinde a los 10 s en vez de dejar esperando a toda la web.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { conCandadoDb, Ocupado, type Ejecutor } from "./conexion";
import { errnoDe } from "./errores";
import { alertarEsquema } from "./alertaEsquema";
import { alCerrarse, esquemaListo, estadoEsquema, ponerEsquema } from "./esquemaEstado";

export const VERSION_ESQUEMA = 1;
const ESPERA_CANDADO_S = 30;

const filas = <T>(r: unknown): T[] => ((r as [T[]])?.[0] ?? []) as T[];

/** Lo que el código usa. Las tablas tienen que ser InnoDB: sin transacciones, «todo o nada» no se cumple */
const COLUMNAS: Record<string, string> = {
  festStands: "id numero tipo estado reservaId x y",
  festStandReservas: "id standId tipo precio negocio contacto email whatsapp rif modalidad estado pagado notas creadoEn confirmadaEn plazoDias venceEn casheaPedidaEn facturaNumero facturaClave pagadoEn",
  festStandPagos: "id reservaId monto metodo referencia comprobanteUrl estado creadoEn revisadoEn clave referenciaRevisada",
  festStandCashea: "id reservaId cedula total inicial orderId estado detalle creadoEn actualizadoEn pagoId",
  festStandsMeta: "clave valor",
  pagosBinanceUsados: "transactionId uso monto pagador creadoEn",
  festBinanceConciliaciones: "id pagoId adminId referenciaAntes referenciaDespues usoAntes motivo creadoEn",
  festBoletoOrdenes: "id clave eventId ticketTypeId cantidad monto metodo referencia estado verificacion lote revisadoEn",
  // Las de la boletería ya existían: no se crean aquí, solo se comprueba que emitir y aprobar puedan ir juntos
  stores: "id name active cupoBoletos vendeBoletos standReservaId",
  ticketTypes: "id eventId name priceUsd active cupo",
  eventTickets: "id eventId token code status ticketTypeId storeId buyerName buyerLastName buyerPhone buyerEmail priceUsd rateBs priceBs cashea soldAt batch",
  ticketCanjes: "id ticketId tipo storeId userId creadoEn repetidoDe kitDe",
  festMisionExtras: "id metodo referencia estado",
  festAvisosTelegram: "id evento tipo pagoId stand monto saldo moneda conComprobante ocurrioEn estado intentos proximoEn codigo repetido enviadoEn",
  festAvisosTurno: "id turno turnoHasta pausaHasta motivo",
  festAvisosEnlaces: "id adminId codigoHuella tokenHuella creadoEn venceEn comprobaciones chatId nombre verificadoEn",
};
/** Las claves únicas son las que impiden cobrar o avisar dos veces */
const UNICAS = ["festStandPagos.clave", "festAvisosTelegram.evento", "festAvisosEnlaces.codigoHuella", "pagosBinanceUsados.transactionId", "festStandsMeta.clave", "festStands.numero", "festBoletoOrdenes.clave", "eventTickets.token", "eventTickets.code", "ticketCanjes.kitDe"];

class EsquemaInvalido extends Error { constructor(public falta: string) { super(`Falta ${falta}`); } }

export async function validarEsquema(ex: Ejecutor) {
  const iguales = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const tablas = filas<{ t: string; e: string | null }>(await ex.execute(sql`SELECT TABLE_NAME AS t, ENGINE AS e FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()`));
  const columnas = filas<{ t: string; c: string; g: string }>(await ex.execute(sql`SELECT TABLE_NAME AS t, COLUMN_NAME AS c, GENERATION_EXPRESSION AS g FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()`));
  const unicas = filas<{ t: string; c: string }>(await ex.execute(sql`SELECT TABLE_NAME AS t, MAX(COLUMN_NAME) AS c FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND NON_UNIQUE = 0 GROUP BY TABLE_NAME, INDEX_NAME HAVING COUNT(*) = 1`));
  for (const [t, cs] of Object.entries(COLUMNAS)) {
    if (!tablas.some(x => iguales(x.t, t) && iguales(x.e ?? "", "InnoDB"))) throw new EsquemaInvalido(t);
    for (const c of cs.split(" ")) if (!columnas.some(x => iguales(x.t, t) && iguales(x.c, c))) throw new EsquemaInvalido(`${t}.${c}`);
  }
  // La primera columna de cada tabla es su llave: sin ella, bloquear una fila bloquearía la tabla o ninguna
  for (const u of [...UNICAS, ...Object.entries(COLUMNAS).map(([t, cs]) => `${t}.${cs.split(" ")[0]}`)]) { const [t, c] = u.split("."); if (!unicas.some(x => iguales(x.t, t) && iguales(x.c, c))) throw new EsquemaInvalido(`${u} (clave única)`); }
  for (const [n, q] of [["festAvisosTurno: su fila", sql`SELECT 1 FROM festAvisosTurno WHERE id = 1`], ["festStandsMeta: binance", sql`SELECT 1 FROM festStandsMeta WHERE clave = 'binance'`]] as const) {
    if (!filas(await ex.execute(q)).length) throw new EsquemaInvalido(n);
  }
  // ¿Se puede escribir? MySQL comprueba el permiso aunque no haya ninguna fila que tocar
  for (const [t, cs] of Object.entries(COLUMNAS)) {
    const c = cs.split(" ")[0], todas = columnas.filter(x => iguales(x.t, t) && !x.g).map(x => `\`${x.c}\``).join(", ");   // las calculadas no se escriben
    await ex.execute(sql.raw(`INSERT INTO \`${t}\` (${todas}) SELECT ${todas} FROM \`${t}\` WHERE 1 = 0`));
    await ex.execute(sql.raw(`UPDATE \`${t}\` SET \`${c}\` = \`${c}\` WHERE 1 = 0`));
  }
}

/** Agrega una columna que puede ir vacía, y su clave única, cada una solo si falta */
async function agregar(ex: Ejecutor, tabla: string, columna: string, tipo: string, unica?: string) {
  const hay = async (de: string, campo: string, valor: string) => filas(await ex.execute(sql`SELECT 1 FROM ${sql.raw(`INFORMATION_SCHEMA.${de}`)} WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${tabla} AND ${sql.raw(campo)} = ${valor} LIMIT 1`)).length > 0;
  if (!(await hay("COLUMNS", "COLUMN_NAME", columna))) await ex.execute(sql.raw(`ALTER TABLE \`${tabla}\` ADD COLUMN \`${columna}\` ${tipo} NULL`));
  if (unica && !(await hay("STATISTICS", "INDEX_NAME", unica))) await ex.execute(sql.raw(`ALTER TABLE \`${tabla}\` ADD UNIQUE KEY \`${unica}\` (\`${columna}\`)`));
}

let paso = "";
/** Un intento completo. Lanza si no quedó listo */
export async function prepararEsquema(esperaTablaS = 10): Promise<void> {
  paso = "conexion";
  const db = await getDb();
  if (!db) throw new Error("sin base");
  await conCandadoDb("esquema-stands", ESPERA_CANDADO_S, async ex => {
    await ex.execute(sql.raw(`SET SESSION lock_wait_timeout = ${Math.max(1, Math.round(esperaTablaS))}`));
    const [stands, factura, tiendas, boletos, binance, avisos, cashea] = await Promise.all([import("./stands"), import("./facturaStand"), import("./standTiendas"), import("./boletosOnline"), import("./binancePay"), import("./avisosTelegram"), import("./standCasheaTabla")]);
    const { asegurarTablaCanjes } = await import("./beneficios");
    const pasos: [string, () => Promise<unknown>][] = [
      ["stands", () => stands.asegurarTablasStands(ex)],
      ["factura", () => factura.asegurarColumnasFactura(ex)],
      ["pagos", async () => { await agregar(ex, "festStandPagos", "clave", "varchar(64)", "uniq_pago_clave"); await agregar(ex, "festStandPagos", "referenciaRevisada", "varchar(120)"); }],
      ["cashea", async () => { await cashea.crearTablaCashea(ex); await agregar(ex, "festStandCashea", "pagoId", "int"); }],
      ["misiones", () => tiendas.asegurarTablasStandTiendas(ex)],
      ["boletos", () => boletos.asegurarTablasBoletosOnline(ex)],
      ["canjes", () => asegurarTablaCanjes(ex)],
      ["binance", () => binance.asegurarTablaBinance(ex)],
      ["avisos", () => avisos.asegurarTablaAvisos(ex)],
      ["comprobar", () => validarEsquema(ex)],
      // Informativa: lo que decide es la comprobación. Nunca baja, por si se vuelve a una versión anterior
      ["version", () => ex.execute(sql`INSERT INTO festStandsMeta (clave, valor) VALUES ('esquema', ${String(VERSION_ESQUEMA)}) ON DUPLICATE KEY UPDATE valor = GREATEST(CAST(valor AS UNSIGNED), ${VERSION_ESQUEMA})`)],
    ];
    for (const [nombre, fn] of pasos) { paso = nombre; await fn(); }
  });
  ponerEsquema({ estado: "listo", paso: null, codigo: null });
}

const codigoDe = (e: any): string => (e instanceof Ocupado ? "otro servidor está migrando" : e instanceof EsquemaInvalido ? `falta ${e.falta}` : errnoDe(e) !== undefined ? `mysql=${errnoDe(e)}` : "sin conexión");

// ─── Arranque: reintentos y alerta ─────────────────────────────────────────
const alListo: (() => void | Promise<unknown>)[] = [];
let arrancado = false, intentando: Promise<void> | null = null, fallos = 0, alertado = false, correos = 0, reloj: ReturnType<typeof setTimeout> | null = null;
export const ritmoEsquema = { baseS: 5 };
export const esperaTras = (n: number) => Math.min(300, ritmoEsquema.baseS * 2 ** Math.max(0, n - 1));

/** El correo de vuelta se intenta hasta tres veces; el de cierre, en cada reintento de la base hasta cinco */
async function avisarVuelta(n = 1) {
  if ((await alertarEsquema("abierto")) === "fallo" && n < 3) setTimeout(() => void avisarVuelta(n + 1), ritmoEsquema.baseS * 1000 * n).unref();
}

function intentar(): Promise<void> {
  intentando ??= (async () => {
    if (reloj) { clearTimeout(reloj); reloj = null; }
    try {
      await prepararEsquema();
      console.log(`[Esquema] pagos de stands y boletos: listo (versión ${VERSION_ESQUEMA})`);
      if (alertado) void avisarVuelta();
      fallos = 0; alertado = false; correos = 0;
      for (const fn of alListo) void Promise.resolve().then(fn).catch((e: any) => console.error(`[Esquema] después de preparar: ${codigoDe(e)}`));
      if (!arrancado) { arrancado = true; alListo.length = 0; }
    } catch (e) {
      const codigo = codigoDe(e);
      ponerEsquema({ estado: "cerrado", paso, codigo });
      fallos++;
      const en = esperaTras(fallos);
      console.error(`[Esquema] ALERTA: pagos de stands, sus avisos y los cambios de boletos CERRADOS. paso=${paso} ${codigo} intento=${fallos} siguiente=${en}s`);
      if (fallos >= 2 && !alertado && correos < 5) {
        correos++;
        void alertarEsquema("cerrado").then(r => { if (r === "enviada" || r === "ya_enviada") alertado = true; });
      }
      reloj = setTimeout(() => void intentar(), en * 1000); reloj.unref();
    }
  })().finally(() => { intentando = null; });
  return intentando;
}

/**
 * Se llama antes de aceptar visitas. Espera el primer intento, pero no más de
 * `maxMs`: con la base lenta, la web abre y solo los pagos de stands esperan.
 */
export async function arrancarEsquema(despues: (() => void | Promise<unknown>)[], maxMs = 20_000) {
  alListo.push(...despues);
  alCerrarse(() => void intentar());
  let t: ReturnType<typeof setTimeout>;
  await Promise.race([intentar(), new Promise<void>(r => { t = setTimeout(r, maxMs); })]);
  clearTimeout(t!);
  return esquemaListo();
}

/** Solo para las pruebas: olvida los reintentos */
export function detenerEsquema() { if (reloj) clearTimeout(reloj); reloj = null; fallos = 0; alertado = false; correos = 0; arrancado = false; alListo.length = 0; }
export { estadoEsquema };
