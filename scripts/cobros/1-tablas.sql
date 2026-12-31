-- Tablas de los cobros de pedidos y de las comisiones de referido.
-- Las crea una persona, una sola vez y con respaldo reciente. La web nunca las crea ni las cambia:
-- las comprueba, y si no están exactamente así, los cobros quedan cerrados.
-- Solo agrega. No toca ninguna tabla ni ningún dato existente, y si una ya existe, se detiene.

-- Una fila por pedido con código de cosplayer: qué se decidió con su comisión
CREATE TABLE comisionesPedido (
  orderId int NOT NULL,
  orderNumber varchar(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cosplayerId int NOT NULL,
  base decimal(10,2) NOT NULL,
  monto decimal(10,2) NOT NULL,
  tickets int NOT NULL,
  estado enum('acreditada','retenida','descartada') NOT NULL,
  motivo varchar(40) CHARACTER SET utf8mb4 NULL,
  creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (orderId),
  UNIQUE KEY uq_comision_numero (orderNumber),
  KEY idx_comision_cosplayer (cosplayerId)
) ENGINE=InnoDB;

-- La llave de cada operación de dinero: repetirla no la hace dos veces
CREATE TABLE pagoClaves (
  clave varchar(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  tipo enum('abono','cliente','venta','encargo','revision') NOT NULL,
  huella char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  orderId int NOT NULL,
  paymentId int NULL,
  creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (clave),
  UNIQUE KEY uq_clave_cobro (paymentId),
  KEY idx_clave_pedido (orderId)
) ENGINE=InnoDB;

-- Un cobro aprobado con la misma referencia o comprobante que otro: quién lo resolvió, por qué y qué vio.
-- Solo guarda números internos: ni la referencia, ni el archivo, ni nombres.
CREATE TABLE pagoCoincidencias (
  paymentId int NOT NULL,
  orderId int NOT NULL,
  parecidoOrderId int NOT NULL,
  parecidoPaymentId int NOT NULL COMMENT '0 = pago de antes, sin su cobro anotado',
  parecidoMonto decimal(10,2) NOT NULL,
  coincide enum('referencia','comprobante','ambos') NOT NULL,
  conflicto char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'huella de lo que se le mostró',
  motivo enum('un_pago_varios_pedidos','dos_pagos_verificados','archivo_equivocado') NOT NULL,
  actorId int NOT NULL,
  creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (paymentId, parecidoOrderId, parecidoPaymentId)
) ENGINE=InnoDB;

-- Los dos interruptores y el corte. Nace con los cobros cerrados y las comisiones reteniendo
CREATE TABLE comisionesControl (
  id tinyint NOT NULL,
  cobros enum('cerrados','abiertos') NOT NULL DEFAULT 'cerrados',
  modo enum('retener','activa') NOT NULL DEFAULT 'retener',
  corteOrderId int NULL,
  corteLedgerId int NULL,
  motivo varchar(60) CHARACTER SET utf8mb4 NULL,
  cambiadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB;

INSERT INTO comisionesControl (id) VALUES (1);
