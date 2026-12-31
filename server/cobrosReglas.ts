/**
 * Lo que los cobros necesitan de la base, escrito una sola vez: lo usa la web en cada cobro
 * (cobrosEsquema.ts) y de aquí salen las consultas de scripts/cobros (npx tsx scripts/cobros/generar.ts).
 * Solo texto SQL de lectura: este archivo no se conecta a nada.
 */
import { CABE, ESTADOS_PAGO, RANGOS_RAROS } from "../shared/cobros";
import { RANGOS_NUMERO } from "../shared/unicodeNumeros";
type Nulo = "NO" | "YES" | "*";
/** [columna, qué debe ser, si admite NULL (* = da igual)] */
type Columna = [string, string, Nulo];
type Tabla = { columnas: Columna[]; llaves: string[] };

const T = (letras: number) => `DATA_TYPE = 'varchar' AND CHARACTER_MAXIMUM_LENGTH >= ${letras} AND CHARACTER_SET_NAME IN ('utf8mb4','utf8mb3','utf8')`;
const LARGO = "DATA_TYPE IN ('text','mediumtext','longtext') AND CHARACTER_SET_NAME IN ('utf8mb4','utf8mb3','utf8')";
/** Con signo: un entero o un importe sin signo cambia lo que pasa al restar */
const ENTERO = "DATA_TYPE = 'int' AND COLUMN_TYPE NOT LIKE '%unsigned%'";
const LLAVE = `${ENTERO} AND EXTRA LIKE '%auto_increment%'`;
/** Dos decimales exactos: con otra escala MySQL redondea y las cuentas dejan de cuadrar */
const DINERO = "DATA_TYPE = 'decimal' AND NUMERIC_SCALE = 2 AND NUMERIC_PRECISION >= 10 AND COLUMN_TYPE NOT LIKE '%unsigned%'";
const UNO_DE = (...v: string[]) => `COLUMN_TYPE = '${`enum(${v.map(x => `'${x}'`).join(",")})`.replace(/'/g, "''")}'`;
/** Distingue mayúsculas y compara byte a byte: dos claves distintas nunca son la misma */
const ASCII = (tipo: string) => `COLUMN_TYPE = '${tipo}' AND COLLATION_NAME = 'ascii_bin'`;
const JUSTO = (tipo: string) => `COLUMN_TYPE = '${tipo}'`;
const FECHA = "DATA_TYPE = 'timestamp'";

/** Las que ya existían: solo las columnas que estos cambios leen o escriben */
export const DE_SIEMPRE: Record<string, Tabla> = {
  orders: { llaves: ["PRIMARY:id", "unica:orderNumber"], columnas: [
    ["id", LLAVE, "NO"], ["orderNumber", T(32), "NO"], ["customerName", T(200), "NO"], ["customerEmail", T(254), "NO"],
    ["subtotal", DINERO, "NO"], ["total", DINERO, "NO"], ["amountPaid", DINERO, "*"],
    ["status", UNO_DE("pending", "preparing", "printing", "post_printing", "packed", "shipped", "delivered", "cancelled"), "NO"],
    // Puede admitir vacío: un pedido sin un estado de la lista se retiene en cada operación, y las comprobaciones 6 y 11 lo cuentan.
    // Con el mismo valor de partida, quien no lo escriba no crea uno vacío
    ["paymentStatus", `${UNO_DE(...ESTADOS_PAGO)} AND COLUMN_DEFAULT = 'pending'`, "*"],
    // Lo que se guarda aquí se mide antes con las mismas cifras (problemaDeEvidencia): no se recorta
    ["paymentMethod", T(50), "YES"], ["paymentReference", T(CABE.paymentReference), "YES"], ["receiptHolder", T(CABE.receiptHolder), "YES"], ["receiptUrl", `((${T(CABE.receiptUrl)}) OR (${LARGO}))`, "YES"],
    ["referralCosplayerId", ENTERO, "YES"], ["notes", LARGO, "YES"]] },
  orderItems: { llaves: ["PRIMARY:id"], columnas: [["id", LLAVE, "NO"], ["orderId", ENTERO, "NO"], ["productId", ENTERO, "YES"], ["variantId", ENTERO, "YES"], ["productName", T(250), "NO"], ["price", DINERO, "NO"], ["quantity", ENTERO, "NO"]] },
  orderPayments: { llaves: ["PRIMARY:id"], columnas: [
    ["id", LLAVE, "NO"], ["orderId", ENTERO, "NO"], ["amount", DINERO, "NO"], ["method", T(50), "YES"], ["reference", T(256), "YES"], ["holder", T(256), "YES"],
    ["receiptUrl", LARGO, "YES"], ["status", T(8), "NO"], ["source", T(7), "NO"]] },
  quotes: { llaves: ["PRIMARY:id", "unica:token"], columnas: [["id", LLAVE, "NO"], ["token", T(48), "NO"], ["orderId", ENTERO, "YES"], ["status", T(9), "NO"], ["subtotal", DINERO, "NO"], ["total", DINERO, "NO"], ["items", "DATA_TYPE = 'json'", "*"]] },
  cosplayers: { llaves: ["PRIMARY:id"], columnas: [["id", LLAVE, "NO"], ["cashBalance", DINERO, "*"], ["ticketBalance", ENTERO, "*"]] },
  cosplayTicketLedger: { llaves: ["PRIMARY:id"], columnas: [
    ["id", LLAVE, "NO"], ["cosplayerId", ENTERO, "NO"], ["amount", ENTERO, "NO"], ["cashAmount", DINERO, "*"], ["type", T(6), "NO"], ["ledgerType", T(7), "*"], ["description", T(100), "*"]] },
};
/** Las nuevas (scripts/cobros/1-tablas.sql): exactamente así */
export const NUEVAS: Record<string, Tabla> = {
  comisionesPedido: { llaves: ["PRIMARY:orderId", "unica:orderNumber"], columnas: [
    ["orderId", JUSTO("int"), "NO"], ["orderNumber", ASCII("varchar(32)"), "NO"], ["cosplayerId", JUSTO("int"), "NO"], ["base", JUSTO("decimal(10,2)"), "NO"], ["monto", JUSTO("decimal(10,2)"), "NO"], ["tickets", JUSTO("int"), "NO"],
    ["estado", UNO_DE("acreditada", "retenida", "descartada"), "NO"], ["motivo", T(40), "YES"], ["creadoEn", FECHA, "NO"]] },
  pagoClaves: { llaves: ["PRIMARY:clave", "unica:paymentId"], columnas: [
    ["clave", ASCII("varchar(80)"), "NO"], ["tipo", UNO_DE("abono", "cliente", "venta", "encargo", "revision"), "NO"], ["huella", ASCII("char(64)"), "NO"], ["orderId", JUSTO("int"), "NO"], ["paymentId", JUSTO("int"), "YES"], ["creadoEn", FECHA, "NO"]] },
  pagoCoincidencias: { llaves: ["PRIMARY:paymentId,parecidoOrderId,parecidoPaymentId"], columnas: [
    ["paymentId", JUSTO("int"), "NO"], ["orderId", JUSTO("int"), "NO"], ["parecidoOrderId", JUSTO("int"), "NO"], ["parecidoPaymentId", JUSTO("int"), "NO"], ["parecidoMonto", JUSTO("decimal(10,2)"), "NO"],
    ["coincide", UNO_DE("referencia", "comprobante", "ambos"), "NO"], ["conflicto", ASCII("char(64)"), "NO"], ["motivo", UNO_DE("un_pago_varios_pedidos", "dos_pagos_verificados", "archivo_equivocado"), "NO"], ["actorId", JUSTO("int"), "NO"], ["creadoEn", FECHA, "NO"]] },
  comisionesControl: { llaves: ["PRIMARY:id"], columnas: [
    ["id", JUSTO("tinyint"), "NO"], ["cobros", UNO_DE("cerrados", "abiertos"), "NO"], ["modo", UNO_DE("retener", "activa"), "NO"], ["corteOrderId", JUSTO("int"), "YES"], ["corteLedgerId", JUSTO("int"), "YES"], ["motivo", T(60), "YES"], ["cambiadoEn", FECHA, "NO"]] },
};

const lista = (x: string[]) => x.map(t => `'${t}'`).join(", ");
const comoTabla = (x: string[]) => `JSON_TABLE('${JSON.stringify(x)}', '$[*]' COLUMNS (nombre varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$')) n`;
const texto = (x: string) => `CONVERT(${x} USING utf8mb4) COLLATE utf8mb4_bin`;
/**
 * Una fila por cada cosa que falta o no es como debe, con su nombre: nunca datos. Parte de la lista
 * de lo necesario y le quita lo que está bien: así, lo que no existe también sale.
 */
export function problemasDeEsquema(tablas: Record<string, Tabla>): string {
  const nombres = Object.keys(tablas), en = `TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${lista(nombres)})`;
  const columnas = Object.entries(tablas).flatMap(([t, x]) => x.columnas.map(([c, regla, nulo]) => [`${t}.${c}`, `${regla}${nulo === "*" ? "" : ` AND IS_NULLABLE = '${nulo}'`}`]));
  const llaves = Object.entries(tablas).flatMap(([t, x]) => x.llaves.map(l => `${t}.${l}`));
  return `SELECT CONCAT('tabla ', n.nombre) AS problema FROM ${comoTabla(nombres)} WHERE n.nombre NOT IN (
    SELECT ${texto("TABLE_NAME")} FROM INFORMATION_SCHEMA.TABLES WHERE ${en} AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB')
  UNION ALL SELECT CONCAT('columna ', n.nombre) FROM ${comoTabla(columnas.map(c => c[0]))} WHERE n.nombre NOT IN (
    SELECT ${texto("CONCAT(TABLE_NAME, '.', COLUMN_NAME)")} FROM INFORMATION_SCHEMA.COLUMNS WHERE ${en} AND COALESCE(GENERATION_EXPRESSION, '') = '' AND CASE CONCAT(TABLE_NAME, '.', COLUMN_NAME)
${columnas.map(([c, regla]) => `      WHEN '${c}' THEN ${regla}`).join("\n")}
      ELSE FALSE END)
  UNION ALL SELECT CONCAT('llave ', n.nombre) FROM ${comoTabla(llaves)} WHERE n.nombre NOT IN (
    SELECT ${texto("CONCAT(TABLE_NAME, '.', IF(INDEX_NAME = 'PRIMARY', 'PRIMARY:', 'unica:'), GROUP_CONCAT(CONCAT(COALESCE(COLUMN_NAME, '(expresion)'), IF(SUB_PART IS NULL, '', '*')) ORDER BY SEQ_IN_INDEX))")}
    FROM INFORMATION_SCHEMA.STATISTICS WHERE ${en} AND NON_UNIQUE = 0 GROUP BY TABLE_NAME, INDEX_NAME)
  UNION ALL SELECT 'modo estricto de MySQL' FROM DUAL WHERE NOT (@@GLOBAL.sql_mode REGEXP 'STRICT_(TRANS|ALL)_TABLES' AND @@SESSION.sql_mode REGEXP 'STRICT_(TRANS|ALL)_TABLES')`;
}
/** Cuánto está mal en la fila de control. NULL también cuenta como mal */
export const PROBLEMAS_DE_CONTROL = `SELECT ABS(COUNT(*) - 1) + COALESCE(SUM((id = 1 AND (corteOrderId IS NULL) = (corteLedgerId IS NULL)
    AND (corteOrderId IS NOT NULL OR (cobros = 'cerrados' AND modo = 'retener')) AND COALESCE(corteOrderId, 0) >= 0 AND COALESCE(corteLedgerId, 0) >= 0) IS NOT TRUE), 0) FROM comisionesControl`;

// ─── Comprobar las cuentas ────────────────────────────────────────────────────
/** El mismo texto que escribe cobros.ts, comparado letra por letra */
const APUNTE = (que: string, num: string) => `CONCAT('${que} por venta — Orden ', ${texto(num)})`;
const DESC = texto("l.description");
const CORTE = "(SELECT corteOrderId FROM comisionesControl WHERE id = 1)";
const APROBADO = (o: string) => `(SELECT COALESCE(SUM(p.amount), 0) FROM orderPayments p WHERE p.orderId = ${o} AND p.status = 'approved')`;
/**
 * Las cifras de una referencia, TODAS y en orden, también los ceros de delante: «012345» puede ser el final
 * de «882012345». Valen las normales y las de ancho completo (０-９). El mismo resultado que cifrasDe en cobros.ts.
 */
export const CIFRAS = (x: string) => `CONVERT(${Array.from("０１２３４５６７８９").reduce((r, ancha, i) => `REPLACE(${r}, '${ancha}', '${i}')`, `REGEXP_REPLACE(COALESCE(${x}, ''), '[^0-9０-９]+', '')`)} USING ascii)`;
/** ¿Lleva cifras de otra escritura (٣, 𝟑, ③) y las bastantes para ser una referencia? No se convierten: no se puede afirmar que sea distinta */
/**
 * La clase de caracteres va como bytes UTF-8 en hexadecimal: no depende del juego de caracteres de la conexión, ni de
 * cómo trate sql_mode las barras, ni del Unicode del ICU del servidor (son rangos fijos, no [[:N:]]). Se compara en
 * utf8mb4_bin: punto de código a punto de código, sin mayúsculas ni equivalencias.
 */
const claseSql = (r: ReadonlyArray<readonly [number, number]>, cola = "") => {
  const txt = `[${cola.startsWith("^") ? "^" : ""}${r.map(([a, b]) => (a === b ? String.fromCodePoint(a) : `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`)).join("")}]${cola.replace(/^\^/, "")}`;
  return `CONVERT(X'${Buffer.from(txt, "utf8").toString("hex").toUpperCase()}' USING utf8mb4) COLLATE utf8mb4_bin`;
};
const RARAS_SQL = claseSql(RANGOS_RAROS), NO_NUMERALES_SQL = claseSql(RANGOS_NUMERO, "^+");
const BIN = (x: string) => `CONVERT(COALESCE(${x}, '') USING utf8mb4) COLLATE utf8mb4_bin`;
export const CIFRAS_RARAS = (x: string) => `(${BIN(x)} REGEXP ${RARAS_SQL} AND CHAR_LENGTH(REGEXP_REPLACE(${BIN(x)}, ${NO_NUMERALES_SQL}, '')) >= 4)`;
const MISMO_FINAL = (a: string, b: string) => `(CHAR_LENGTH(${a}) >= 6 AND CHAR_LENGTH(${b}) >= 6 AND (RIGHT(${a}, CHAR_LENGTH(${b})) = ${b} OR RIGHT(${b}, CHAR_LENGTH(${a})) = ${a}))`;
const COMPARABLE = (t: string) => `(CHAR_LENGTH(${t}.r) >= 6 OR CHAR_LENGTH(${t}.c) >= 4)`;
/** Lo que se compara de una referencia: r = todas sus cifras, c = sin los ceros de delante, x = no se puede leer entera */
export const LEIDA = (x: string) => `${CIFRAS(x)} AS r, TRIM(LEADING '0' FROM ${CIFRAS(x)}) AS c, ${CIFRAS_RARAS(x)} AS x`;
/**
 * ¿Pueden ser la misma referencia? `a` y `b` son dos filas con LEIDA. La usan el cobro, la comprobación 12 y la
 * consulta previa, y no importa el orden.
 *   - la misma sin contar los ceros de delante, desde cuatro cifras; o
 *   - una es el final de la otra, desde seis cifras en las dos, contando los ceros o sin contarlos; o
 *   - una no se puede leer entera y la otra sí se podría comparar: la mira una persona.
 */
export const MISMA_REFERENCIA = (a: string, b: string) => `((${a}.c = ${b}.c AND CHAR_LENGTH(${b}.c) >= 4) OR ${MISMO_FINAL(`${a}.r`, `${b}.r`)} OR ${MISMO_FINAL(`${a}.c`, `${b}.c`)}
      OR (${a}.x AND ${COMPARABLE(b)}) OR (${b}.x AND ${COMPARABLE(a)}))`;
/** La dirección de un comprobante sin protocolo, parámetros ni ancla; si lleva la huella del archivo, la huella */
export const COMPROBANTE = (x: string) => `COALESCE(REGEXP_SUBSTR(${x}, 'sha256[.][0-9a-f]{64}'), LOWER(SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(COALESCE(${x}, ''), '#', 1), CHAR(63), 1), '://', -1)))`;   // CHAR(63) = «?»: escrito tal cual, el conector lo toma por un hueco

/** Los cobros aprobados con lo que se compara. El LIMIT hace que MySQL lo calcule una vez por cobro y no una por cada pareja */
export const EVIDENCIAS = `(SELECT p.id, p.orderId, ${LEIDA("p.reference")}, ${COMPROBANTE("p.receiptUrl")} AS u FROM orderPayments p WHERE p.status = 'approved' LIMIT 18446744073709551615)`;

/**
 * [qué se cuenta, consulta que da UN número]. Todas deben dar 0. Se cuenta lo que NO se puede afirmar
 * que esté bien («IS NOT TRUE»): una fila que falta o un valor vacío suma como fallo, nunca como acierto.
 */
export const COMPROBACIONES: [string, string][] = [
  ["esquema: tablas, columnas o llaves que no son como deben", `SELECT COUNT(*) FROM (${problemasDeEsquema({ ...DE_SIEMPRE, ...NUEVAS })}) e`],
  ["control: filas de más o de menos, o corte a medias", PROBLEMAS_DE_CONTROL],
  ["acreditadas sin exactamente un apunte en dólares, del mismo cosplayer y monto", `SELECT COUNT(*) FROM comisionesPedido c WHERE c.estado = 'acreditada' AND (
    SELECT COUNT(*) = 1 AND MIN(l.type <=> 'earned' AND l.ledgerType <=> 'cash' AND l.cosplayerId <=> c.cosplayerId AND l.cashAmount <=> c.monto AND l.amount <=> 0) = 1
    FROM cosplayTicketLedger l WHERE ${DESC} = ${APUNTE("Comisión", "c.orderNumber")}) IS NOT TRUE`],
  ["acreditadas sin exactamente un apunte en tickets, del mismo cosplayer y cantidad", `SELECT COUNT(*) FROM comisionesPedido c WHERE c.estado = 'acreditada' AND (
    SELECT (c.tickets = 0 AND COUNT(*) = 0) OR (c.tickets > 0 AND COUNT(*) = 1 AND MIN(l.type <=> 'earned' AND l.ledgerType <=> 'tickets' AND l.cosplayerId <=> c.cosplayerId AND l.amount <=> c.tickets AND l.cashAmount <=> 0) = 1)
    FROM cosplayTicketLedger l WHERE ${DESC} = ${APUNTE("Tickets", "c.orderNumber")}) IS NOT TRUE`],
  ["apuntes de venta después del corte sin una comisión acreditada que los explique", `SELECT COUNT(*) FROM cosplayTicketLedger l WHERE (l.id > (SELECT corteLedgerId FROM comisionesControl WHERE id = 1)) AND l.description LIKE '%por venta%Orden %'
    AND NOT EXISTS (SELECT 1 FROM comisionesPedido c WHERE c.estado = 'acreditada' AND c.cosplayerId = l.cosplayerId AND ${DESC} IN (${APUNTE("Comisión", "c.orderNumber")}, ${APUNTE("Tickets", "c.orderNumber")}))`],
  ["comisiones que no corresponden con su pedido: número, cosplayer, total, estado o corte", `SELECT COUNT(*) FROM comisionesPedido c LEFT JOIN orders o ON o.id = c.orderId
    WHERE (o.id IS NOT NULL AND ${texto("o.orderNumber")} = ${texto("c.orderNumber")} AND (c.estado <> 'acreditada' OR (c.motivo IS NULL AND c.cosplayerId <=> o.referralCosplayerId AND c.monto > 0 AND c.tickets >= 0
      AND o.paymentStatus = 'approved' AND c.base = o.total AND o.amountPaid = o.total AND o.id > ${CORTE})) AND (c.estado = 'acreditada' OR c.motivo IS NOT NULL)) IS NOT TRUE`],
  ["comisiones acreditadas cuyos cobros aprobados no suman exactamente el total", `SELECT COUNT(*) FROM comisionesPedido c WHERE c.estado = 'acreditada' AND (c.base = ${APROBADO("c.orderId")}) IS NOT TRUE`],
  ["claves sin su pedido, sin su cobro o con el cobro de otro", `SELECT COUNT(*) FROM pagoClaves k LEFT JOIN orders o ON o.id = k.orderId LEFT JOIN orderPayments p ON p.id = k.paymentId
    WHERE (k.huella REGEXP '^[0-9a-f]{64}$' AND IF(k.paymentId IS NULL, (k.tipo = 'venta') OR (o.id IS NOT NULL AND (k.tipo = 'encargo' OR (k.tipo = 'revision' AND o.total = 0))),
      o.id IS NOT NULL AND p.orderId = k.orderId AND k.tipo <> 'encargo' AND (k.tipo NOT IN ('abono','venta') OR p.status = 'approved'))) IS NOT TRUE`],
  ["cobros aprobados sin su clave, en pedidos posteriores al corte", `SELECT COUNT(*) FROM orderPayments p WHERE p.status = 'approved' AND p.orderId > ${CORTE} AND NOT EXISTS (SELECT 1 FROM pagoClaves k WHERE k.paymentId = p.id AND k.orderId = p.orderId)`],
  ["cobros posteriores al corte sin pedido, con monto o estado imposible", `SELECT COUNT(*) FROM orderPayments p LEFT JOIN orders o ON o.id = p.orderId WHERE p.orderId > ${CORTE}
    AND (o.id IS NOT NULL AND p.status IN ('pending','approved','rejected') AND (p.amount > 0 OR (p.amount = 0 AND p.status = 'rejected'))) IS NOT TRUE`],
  ["pedidos posteriores al corte cuyo estado no es la suma de sus cobros", `SELECT COUNT(*) FROM (SELECT o.paymentStatus AS e, o.total, o.amountPaid AS dice, ${APROBADO("o.id")} AS anotado FROM orders o WHERE o.id > ${CORTE}) x
    WHERE ((e = 'approved' AND anotado = total AND dice = total) OR (e = 'partial' AND anotado = dice AND dice > 0 AND dice < total) OR (e IN ('pending','verifying','rejected') AND anotado = 0)) IS NOT TRUE`],
  ["cobros aprobados con la misma referencia o comprobante que otro, sin que nadie lo resolviera", `SELECT COUNT(*) FROM ${EVIDENCIAS} a
    JOIN ${EVIDENCIAS} b ON a.id < b.id AND (${MISMA_REFERENCIA("a", "b")} OR (a.u = b.u AND a.u <> ''))
    WHERE GREATEST(a.orderId, b.orderId) > ${CORTE} AND NOT EXISTS (SELECT 1 FROM pagoCoincidencias m WHERE (m.paymentId = a.id AND m.parecidoPaymentId = b.id) OR (m.paymentId = b.id AND m.parecidoPaymentId = a.id))`],
  ["coincidencias resueltas sin cobro aprobado, sin el otro cobro o sin persona", `SELECT COUNT(*) FROM pagoCoincidencias m LEFT JOIN orderPayments p ON p.id = m.paymentId LEFT JOIN orderPayments x ON x.id = m.parecidoPaymentId LEFT JOIN orders o ON o.id = m.parecidoOrderId
    WHERE (p.status = 'approved' AND p.orderId = m.orderId AND o.id IS NOT NULL AND m.actorId > 0 AND m.conflicto REGEXP '^[0-9a-f]{64}$'
      AND (m.parecidoPaymentId = 0 OR (x.status = 'approved' AND x.orderId = m.parecidoOrderId AND x.amount = m.parecidoMonto))) IS NOT TRUE`],
];
