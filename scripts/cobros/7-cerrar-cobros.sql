-- PROPUESTA PARA REVISIÓN. NO EJECUTADA. Freno total: ningún cobro ni comisión se guarda desde que esto termina, en ningún proceso.
-- Espera a los cobros que ya iban a la mitad. Tampoco entra ningún retiro nuevo (uno que ya hubiera entrado puede terminar). La tienda y las consultas siguen.
UPDATE comisionesControl SET cobros = 'cerrados' WHERE id = 1;
-- Para volver a abrir: 8-reabrir-cobros.sql
