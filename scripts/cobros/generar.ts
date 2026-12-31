/** Escribe las consultas que salen de server/cobrosReglas.ts: npx tsx scripts/cobros/generar.ts */
import fs from "fs";
import { pathToFileURL } from "url";
import { CIFRAS_RARAS, COMPROBACIONES, DE_SIEMPRE, EVIDENCIAS, MISMA_REFERENCIA, problemasDeEsquema } from "../../server/cobrosReglas";

const LEER = "SET SESSION TRANSACTION READ ONLY;\nSTART TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY;";
const MALAS = `-- Las mismas comprobaciones de 4-comprobar, sumadas. Si alguna falla o no se puede calcular, no se abre nada.\nSET @malas = (\n${COMPROBACIONES.map(([, q]) => `(${q})`).join("\n+ ")}\n);`;
const ANOTADO = "(SELECT COALESCE(SUM(p.amount), 0) FROM orderPayments p WHERE p.orderId = o.id AND p.status = 'approved')";
const CUADRA = `((o.paymentStatus = 'approved' AND ${ANOTADO} = o.total AND o.amountPaid = o.total) OR (o.paymentStatus = 'partial' AND ${ANOTADO} = o.amountPaid AND o.amountPaid > 0 AND o.amountPaid < o.total)
      OR (o.paymentStatus IN ('pending','verifying','rejected') AND ${ANOTADO} = 0)) AND NOT EXISTS (SELECT 1 FROM orderPayments p WHERE p.orderId = o.id AND p.status = 'approved' AND (p.amount > 0) IS NOT TRUE)`;

export const CONSULTAS: Record<string, string> = {
"0-preflight-solo-lectura.sql": `-- PROPUESTA PARA REVISIÓN. NO EJECUTADA.
-- Solo lectura y solo totales: ningún nombre, correo, referencia, número de pedido ni id.
-- Corre en la versión publicada hoy: usa solo tablas que ya existen. El bloque A debe dar 0 para seguir;
-- si no, detenerse y decidir: nada de esto cambia una tabla existente.
${LEER}
SELECT 'motor' AS consulta, VERSION() AS valor, @@GLOBAL.sql_mode AS detalle;

-- A. Esquema: lo mismo que comprobará la web, columna por columna
SELECT 'A esquema: tablas, columnas o llaves que no son como deben (esperado 0)' AS consulta, COUNT(*) AS valor FROM (${problemasDeEsquema(DE_SIEMPRE)}) e;
SELECT 'A detalle' AS consulta, e.problema FROM (${problemasDeEsquema(DE_SIEMPRE)}) e;
SELECT 'A tablas nuevas que ya existen (esperado 0)' AS consulta, COUNT(*) AS valor FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('comisionesPedido','comisionesControl','pagoClaves','pagoCoincidencias');

-- B. LA DECISIÓN DEL DUEÑO: pedidos cuyo dinero no es la suma de sus cobros anotados. Quedarán retenidos:
--    ni se les confirma un pago ni se invita al cliente a pagar otra vez, hasta resolver caso por caso.
SELECT 'B abonados o por revisar que quedarían retenidos' AS consulta, COUNT(*) AS valor FROM orders o WHERE o.paymentStatus IN ('partial','verifying') AND o.status <> 'cancelled' AND (${CUADRA}) IS NOT TRUE;
SELECT 'B por conciliar, todos' AS consulta, o.paymentStatus, IF(o.status = 'cancelled', 'cancelado', IF(o.status = 'delivered', 'entregado', 'en curso')) AS etapa, COUNT(*) AS valor
FROM orders o WHERE (${CUADRA}) IS NOT TRUE GROUP BY o.paymentStatus, etapa ORDER BY o.paymentStatus, etapa;
SELECT 'B con un abono pendiente enviado por el cliente' AS consulta, COUNT(DISTINCT o.id) AS valor FROM orders o JOIN orderPayments x ON x.orderId = o.id AND x.status = 'pending' WHERE (${CUADRA}) IS NOT TRUE;
SELECT 'B cobros aprobados sin pedido' AS consulta, COUNT(*) AS valor FROM orderPayments p LEFT JOIN orders o ON o.id = p.orderId WHERE p.status = 'approved' AND o.id IS NULL;

-- C. Comisiones escritas más de una vez, y pedidos con código por estado
SELECT 'C pedidos con comisión repetida' AS consulta, ledgerType, COUNT(*) AS valor, SUM(n - 1) AS apuntes_de_mas, SUM(dolares - uno) AS dolares_de_mas, SUM(tickets - uno_t) AS tickets_de_mas
FROM (SELECT ledgerType, description, COUNT(*) AS n, COALESCE(SUM(cashAmount), 0) AS dolares, COALESCE(MIN(cashAmount), 0) AS uno, SUM(amount) AS tickets, MIN(amount) AS uno_t FROM cosplayTicketLedger
      WHERE type = 'earned' AND description LIKE '%por venta%Orden %' GROUP BY ledgerType, description HAVING COUNT(*) > 1) r GROUP BY ledgerType;
SELECT 'C pedidos con cosplayer' AS consulta, paymentStatus, IF(status = 'cancelled', 'cancelado', IF(status = 'delivered', 'entregado', 'en curso')) AS etapa, COUNT(*) AS valor
FROM orders WHERE referralCosplayerId IS NOT NULL GROUP BY paymentStatus, etapa ORDER BY paymentStatus, etapa;

-- D. Trabajo en curso que cambia de regla
SELECT 'D pagos por revisar' AS consulta, COUNT(*) AS valor, COALESCE(SUM(COALESCE(amountPaid, 0) = 0), 0) AS sin_decir_cuanto FROM orders WHERE paymentStatus = 'verifying';
SELECT 'D abonos pendientes' AS consulta, COUNT(*) AS valor, COALESCE(SUM(o.status = 'cancelled'), 0) AS de_cancelados FROM orderPayments p LEFT JOIN orders o ON o.id = p.orderId WHERE p.status = 'pending';
SELECT 'D cobros aprobados cuya referencia puede ser la de otro' AS consulta, COUNT(*) AS valor FROM ${EVIDENCIAS} a WHERE EXISTS (SELECT 1 FROM ${EVIDENCIAS} b WHERE b.id <> a.id AND ${MISMA_REFERENCIA("a", "b")});
SELECT 'D cobros aprobados con cifras que no se pueden comparar' AS consulta, COUNT(*) AS valor FROM orderPayments WHERE status = 'approved' AND ${CIFRAS_RARAS("reference")};

-- E. Saldos y retiros, para decidir la conciliación
SELECT 'E cosplayers con saldo negativo' AS consulta, COUNT(*) AS valor FROM cosplayers WHERE cashBalance < 0 OR ticketBalance < 0;
SELECT 'E retiros pendientes' AS consulta, COUNT(*) AS valor FROM cosplayCashWithdrawals WHERE status = 'pending';
COMMIT;
`,
"3-abrir-cobros.sql": `-- PROPUESTA PARA REVISIÓN. NO EJECUTADA. Escribe UNA fila de control. La ejecuta el dueño, no el código.
-- Requisitos: la versión nueva publicada, TODAS las anteriores retiradas (también la de mantenimiento) y 2-quietud idéntica dos veces.
-- Fija el corte para siempre y abre los cobros. Las comisiones siguen SIN acreditarse: eso es 5-activar.
-- Repetirlo no mueve el corte.
START TRANSACTION;
SELECT id FROM comisionesControl WHERE id = 1 FOR UPDATE;
${MALAS}
SET @corte := (SELECT COALESCE(MAX(id), 0) FROM orders), @libro := (SELECT COALESCE(MAX(id), 0) FROM cosplayTicketLedger);
UPDATE comisionesControl SET cobros = 'abiertos', modo = 'retener', corteOrderId = @corte, corteLedgerId = @libro, motivo = NULL
WHERE id = 1 AND @malas = 0 AND cobros = 'cerrados' AND corteOrderId IS NULL AND corteLedgerId IS NULL;
SELECT CASE WHEN ROW_COUNT() = 1 THEN 'ABIERTOS' WHEN COALESCE(@malas, -1) <> 0 THEN 'NO SE ABRIÓ: 4-comprobar tiene problemas' ELSE 'SIN CAMBIOS: ya tenía corte' END AS resultado;
COMMIT;
`,
"4-comprobar-solo-lectura.sql": `-- PROPUESTA PARA REVISIÓN. NO EJECUTADA. Solo lectura y solo totales. Después de publicar, y cuando se quiera.
-- Cuenta lo que no se puede afirmar que esté bien: una fila que falta o un valor vacío suma como problema.
-- Si la última línea no aparece o no dice 0 de ${COMPROBACIONES.length}, no está comprobado.
${LEER}
SELECT 'control' AS consulta, cobros, modo, corteOrderId IS NOT NULL AS tiene_corte, motivo, cambiadoEn FROM comisionesControl;
SELECT 'comisiones por estado' AS consulta, estado, motivo, COUNT(*) AS valor, SUM(monto) AS dolares, SUM(tickets) AS tickets FROM comisionesPedido GROUP BY estado, motivo ORDER BY estado, motivo;
SELECT 'coincidencias resueltas por una persona' AS consulta, motivo, COUNT(*) AS valor FROM pagoCoincidencias GROUP BY motivo;
SET @con_problemas = 0, @hechas = 0;

${COMPROBACIONES.map(([que, q], i) => `SET @n = (${q});\nSELECT '${i + 1}. ${que} (esperado 0)' AS consulta, @n AS valor;\nSET @hechas = @hechas + 1, @con_problemas = @con_problemas + ((@n = 0) IS NOT TRUE);`).join("\n")}

SELECT 'TOTAL de comprobaciones con problemas (esperado 0)' AS consulta, @con_problemas AS valor, CONCAT('de ', @hechas) AS hechas;
COMMIT;
`,
"5-activar-comisiones.sql": `-- PROPUESTA PARA REVISIÓN. NO EJECUTADA. La ejecuta el dueño, aparte de abrir los cobros y cuando lo decida.
-- Acredita solas las comisiones de pedidos posteriores al corte, también las que esperaban. Las anteriores siguen retenidas.
-- No actúa si algo no cuadra, si los cobros están cerrados, si falta el corte o si se pausó por haber detectado otra versión escribiendo.
START TRANSACTION;
SELECT id FROM comisionesControl WHERE id = 1 FOR UPDATE;
${MALAS}
UPDATE comisionesControl SET modo = 'activa', motivo = NULL WHERE id = 1 AND @malas = 0 AND cobros = 'abiertos' AND corteOrderId IS NOT NULL AND modo = 'retener' AND COALESCE(motivo, '') <> 'escritor_anterior';
SELECT CASE WHEN ROW_COUNT() = 1 THEN 'ACTIVADAS' WHEN COALESCE(@malas, -1) <> 0 THEN 'NO SE ACTIVÓ: 4-comprobar tiene problemas' ELSE 'SIN CAMBIOS' END AS resultado;
COMMIT;
`,
"8-reabrir-cobros.sql": `-- PROPUESTA PARA REVISIÓN. NO EJECUTADA. Después de 7-cerrar, cuando ya se corrigió. Conserva el corte original.
-- No abre si algo no cuadra o si no se puede comprobar.
START TRANSACTION;
SELECT id FROM comisionesControl WHERE id = 1 FOR UPDATE;
${MALAS}
UPDATE comisionesControl SET cobros = 'abiertos' WHERE id = 1 AND @malas = 0 AND cobros = 'cerrados' AND corteOrderId IS NOT NULL AND corteLedgerId IS NOT NULL;
SELECT CASE WHEN ROW_COUNT() = 1 THEN 'ABIERTOS' WHEN COALESCE(@malas, -1) <> 0 THEN 'NO SE ABRIÓ: 4-comprobar tiene problemas' ELSE 'SIN CAMBIOS' END AS resultado;
COMMIT;
`,
};
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) for (const [f, t] of Object.entries(CONSULTAS)) fs.writeFileSync(new URL(f, import.meta.url), t);
