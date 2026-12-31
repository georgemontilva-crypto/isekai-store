-- PROPUESTA PARA REVISIÓN. NO EJECUTADA. Los cobros siguen; ninguna comisión se acredita. No pierde nada: esperan.
-- Conserva el aviso si la pausa la puso la propia web. Para reanudar: 5-activar-comisiones.sql
UPDATE comisionesControl SET modo = 'retener', motivo = IF(motivo = 'escritor_anterior', motivo, 'pausa_manual') WHERE id = 1;
