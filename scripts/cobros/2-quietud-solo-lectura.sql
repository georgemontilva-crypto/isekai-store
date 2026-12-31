-- PROPUESTA PARA REVISIÓN. NO EJECUTADA. Solo lectura y solo totales.
-- Con la versión de mantenimiento publicada y la anterior retirada: correrla DOS veces, con 10 minutos o más de separación.
-- Las dos salidas deben ser idénticas, menos la fila «hora» y la de pedidos nuevos de la tienda. Si algo más cambia, alguien sigue escribiendo: no continuar.
SET SESSION TRANSACTION READ ONLY;
START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY;
SELECT 'hora' AS consulta, NOW() AS valor;
SELECT 'cobros' AS consulta, COUNT(*) AS filas, COALESCE(MAX(id), 0) AS ultimo, COALESCE(SUM(amount), 0) AS suma, COALESCE(SUM(IF(status = 'approved', amount, 0)), 0) AS aprobado, COALESCE(SUM(CRC32(CONCAT_WS('|', id, orderId, amount, status))), 0) AS huella FROM orderPayments;
SELECT 'pedidos con dinero' AS consulta, COUNT(*) AS filas, COALESCE(SUM(amountPaid), 0) AS suma, COALESCE(SUM(CRC32(CONCAT_WS('|', id, paymentStatus, amountPaid, total, referralCosplayerId))), 0) AS huella FROM orders WHERE paymentStatus IN ('approved','partial','rejected');
-- El saldo se mira aparte del libro: se guardan en tablas distintas
SELECT 'saldos' AS consulta, COUNT(*) AS filas, COALESCE(SUM(cashBalance), 0) AS dolares, COALESCE(SUM(CRC32(CONCAT_WS('|', id, cashBalance))), 0) AS huella FROM cosplayers;
SELECT 'libro en dólares y comisiones' AS consulta, COUNT(*) AS filas, COALESCE(MAX(id), 0) AS ultimo, COALESCE(SUM(cashAmount), 0) AS dolares, COALESCE(SUM(amount), 0) AS tickets FROM cosplayTicketLedger WHERE ledgerType = 'cash' OR description LIKE '%por venta%Orden %';
SELECT 'retiros' AS consulta, COUNT(*) AS filas, COALESCE(SUM(amount), 0) AS suma, SUM(status = 'pending') AS pendientes FROM cosplayCashWithdrawals;
SELECT 'cotizaciones con pedido' AS consulta, COUNT(*) AS filas, COALESCE(SUM(CRC32(CONCAT_WS('|', id, status, orderId))), 0) AS huella FROM quotes WHERE orderId IS NOT NULL;
SELECT 'pedidos nuevos de la tienda (puede subir)' AS consulta, COUNT(*) AS filas FROM orders WHERE paymentStatus IN ('pending','verifying');
COMMIT;
