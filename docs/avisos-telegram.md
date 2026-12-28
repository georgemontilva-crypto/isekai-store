# Avisos de pagos de stands por Telegram

El servidor manda a **un solo chat privado** un aviso cuando un pago de stand cambia. Está apagado hasta que se encienda a mano. No usa IA ni servicios de pago, y no recibe órdenes.

| Suceso | Aviso |
|---|---|
| La tienda reporta un pago | 🧾 Reportaron un pago con comprobante (o sin él), por validar. Nunca dice que se recibió |
| Se valida y queda saldo | ✅ Abono validado |
| Se valida y completa el precio | 🎉 Stand liquidado |
| Se rechaza, o se anula la reserva con un pago en revisión | ❌ Pago rechazado |

Lleva el código del stand, monto y moneda, saldo, fecha, estado y el enlace al panel, que pide sesión. Nunca lleva la tienda, el contacto, correo, teléfono, cédula, referencia ni comprobante.

- Un pago que registra el propio administrador avisa como validado, no como «por validar».
- Un pago con Binance que el servidor verifica solo avisa como validado. Si no se puede verificar, sale «por validar» a los 2 minutos.
- Los montos se guardan en dólares (USD) y así se muestran.

## Cómo funciona

`festStandPagos` es la fuente de verdad. El aviso se anota en `festAvisosTelegram` en la misma transacción que el pago (`server/transaccion.ts`), con un identificador único por pago y suceso. Un despachador lo envía después del commit (`server/avisosTelegram.ts`).

- **Un servidor a la vez.** El turno para enviar está en la base (`festAvisosTurno`) y vence en 60 s si quien lo tenía se cae.
- **Una pausa para todos.** Si Telegram pide esperar o falla, no sale ningún aviso, de ningún servidor, hasta que se cumpla. Por eso salen en orden.
- **Reintentos.** Hasta 8, de 30 s a 1 h entre ellos. El límite de Telegram (429) y un token o chat mal puesto no gastan intentos. Un aviso de más de 48 h ya no se envía.
- **«Por validar» no sale después de decidido.** Aprobar o rechazar lo quita de la cola en la misma transacción. Si ya iba en camino, llega antes que el de la decisión: por eso cada mensaje cuenta cómo estaba todo a esa hora, no cómo está ahora.
- Con el interruptor apagado no se anota nada, así que al encenderlo no llegan avisos atrasados.
- **Al menos una vez, no exactamente una.** Telegram no ofrece una clave para evitar repetidos. Si no sabemos si uno llegó, se reenvía con el mismo «Aviso n.º» y lo dice.
- El registro guarda número de aviso, tipo, intento y un código. Nunca el token, el chat ni la dirección de la llamada.

## Cuándo se envía algo

Tienen que cumplirse todas. Si falta una, no sale nada:

1. `PAYMENTS_ALERTS_ENABLED=true`, con token y chat bien escritos.
2. Hay un emparejamiento guardado (`festAvisosEnlaces`) de **ese** token con **ese** chat. Cambiar cualquiera de los dos obliga a emparejar otra vez. Del token se guarda solo una huella.
3. Quien lo emparejó sigue siendo administrador con acceso completo.
4. Telegram confirma que el token es de @Isekaiworldfestbot. Se comprueba antes de mandar datos.

Otro administrador puede emparejar su propio chat, pero no desvía los avisos (el destino está en Railway) ni corta los de George. Cambiar `JWT_SECRET` también obliga a emparejar otra vez.

## Variables (secretas, solo en el servidor)

| Variable | Valor |
|---|---|
| `TELEGRAM_BOT_TOKEN` | El token que da @BotFather |
| `TELEGRAM_ADMIN_CHAT_ID` | El número que muestra el panel al verificar el chat. Solo chats privados |
| `PAYMENTS_ALERTS_ENABLED` | `true` para encender. Cualquier otro valor, o vacío, es apagado |

En Railway: proyecto `terrific-commitment` → entorno → servicio `isekai-store` → **Variables**. No van en MySQL, ni en la Boletería, ni como variables compartidas. Después de guardar el token y el chat, conviene sellarlos (menú de la variable → *Seal*): ya nadie los puede volver a leer.

El token no se escribe en un chat, un correo, una captura ni el repositorio. Si se expone, se cambia en @BotFather con `/revoke`.

## Enlazar el chat

1. Pon `TELEGRAM_BOT_TOKEN` en Railway y deja `PAYMENTS_ALERTS_ENABLED=false`. Aplica los cambios.
2. En el panel, con acceso completo: Stands → Mesas y ajustes → Avisos de pagos por Telegram → **Verificar mi chat**.
3. Abre el enlace en tu teléfono y toca **Iniciar**. Aunque ya lo hayas tocado antes, hace falta este: lleva un código al azar que sirve una vez y vence a los 10 minutos.
4. Vuelve al panel y toca **comprobar**. Muestra el nombre y el número del chat que envió ese código. Revisa que el nombre sea el tuyo.
5. Copia el número en `TELEGRAM_ADMIN_CHAT_ID`. El servidor recuerda que lo verificaste, pero no cambia el destino solo.
6. Pon `PAYMENTS_ALERTS_ENABLED=true`, aplica y toca **Enviar una prueba**.

Lo que escriba otra persona al bot se descarta sin respuesta. Si el servidor se reinicia a mitad del paso 3, pide otro enlace.

## Apagar

`PAYMENTS_ALERTS_ENABLED=false`. Los pagos siguen igual. Volver a una versión anterior del código tampoco afecta: la tabla de avisos queda sin uso.

## Pagos: cómo se guardan

Todo lo que mueve dinero de un stand bloquea primero la fila de su reserva, y después pagos, mesa y avisos. Con eso los pagos de un stand entran de a uno, aunque haya dos servidores.

- El saldo se comprueba dentro de la transacción, al reportar y al aprobar. No se puede aprobar más de lo que falta.
- Cada cobro del panel lleva una clave: enviarlo dos veces no cobra dos veces.
- Confirmar una orden de Cashea pasa por `confirmando` → `aceptada` → `confirmada` (`server/standCasheaTabla.ts`). Si se corta sin respuesta, el panel pide mirar el portal de Cashea; no se repite a ciegas.

### Una transacción de Binance paga una sola cosa

La transacción se anota en `pagosBinanceUsados` al aprobar, en la misma transacción de la base que guarda el pago. Vale para la aprobación automática y para la manual, en stands, boletos y misiones extra.

- Si la aprobación se deshace, la transacción queda libre para ese mismo pago.
- El número se compara sin espacios, guiones ni mayúsculas, y también contra los pagos aprobados antes de este cambio.
- Si dos tiendas reportan la misma, el panel lo dice. Sola solo se aprueba la primera que llegó.
- La aprobación automática usa solo lo que Binance confirmó: número, monto, moneda y fecha. Si el número del pago cambia mientras tanto, no se aprueba.
- Quien aprueba a mano aprueba el número que vio en pantalla; si otra persona lo cambió, tiene que recargar.
- Con otro método (pago móvil, transferencia, Zelle), un número idéntico se bloquea solo si tiene forma de transacción de Binance. Los números cortos de otro banco no se confunden.
- Un número mal escrito lo corrige un administrador con acceso completo, con motivo. Lo que reportó la tienda no se borra y el cambio queda en `festBinanceConciliaciones`.

### Boletos en línea y misiones extra

La transacción, el estado de la compra y sus boletos se guardan juntos o no se guarda nada. Las compras que el código anterior dejó aprobadas sin boletos salen en el panel como «Aprobada sin boletos», con un botón para emitirlos una sola vez.

**Cupos.** Hay dos: el de cada tipo (VIP, FanBox) y el de cada tienda con stand (`cupoBoletos`). La venta en tienda, la compra por la web, el cambio de tipo y la reactivación de un anulado pasan por los mismos topes, dentro de una transacción de MySQL (`server/tickets.ts`), así que valen aunque haya varios servidores.

- **Orden de los candados, siempre el mismo:** compra de la web → tienda → tipos de menor a mayor id → boleto. Con eso no se bloquean entre sí. Si aun así MySQL rompe un interbloqueo, la operación se deshace entera y se intenta de nuevo, hasta 5 veces en total.
- **No hay contadores.** Lo vendido se cuenta en `eventTickets` cada vez: repetir algo no suma dos veces y devolver un boleto no deja números negativos.
- **Cambiar el tipo de un boleto vendido** ocupa un lugar del tipo nuevo. Si no hay, se queda como estaba, con su precio. No cambia el cupo de la tienda: sigue siendo un boleto suyo.
- **Reactivar un anulado** ocupa un lugar de su tipo y otro de su tienda.
- **Kit y bonos.** Entregar el kit y canjear un bono piden el tipo y el boleto en ese mismo orden, y deciden con lo que el boleto es en ese momento, no con lo que era al escanearlo. La base acepta un solo kit por boleto (`ticketCanjes.kitDe`, calculada y con clave única), también si lo escribe la versión anterior.
- **Con el kit entregado o un bono usado**, el boleto no se puede anular, cambiar de tipo ni deshacer su venta: ese lugar ya se gastó. No hay excepción en el panel. Si hay que reembolsar, se decide aparte qué pasa con la caja, y el boleto sigue vendido.
- **El cupo de un tipo** no se puede poner por debajo de lo vendido.
- **Si un stand baja de plan** y la tienda ya vendió más que su cupo nuevo, sus boletos no se tocan. La tienda queda cerrada y muestra cero.
- **Mientras conviven dos versiones** en un despliegue, la anterior todavía vende sin estos candados. Se publica con las ventas cerradas.
- **Anular** un boleto sin kit ni bonos libera su lugar.

## Conexión con Binance

| Variable | Para qué |
|---|---|
| `BINANCE_API_KEY`, `BINANCE_API_SECRET` | Clave de solo lectura. Con ellas «Probar conexión» comprueba también la clave |
| `BINANCE_AUTO_APPROVAL_ENABLED` | `true` para que apruebe pagos sola. Cualquier otro valor, o vacío, es apagado |

En el panel, con acceso completo: Stands → Mesas y ajustes → Conexión con Binance → **Probar conexión**. Primero hace una consulta pública, sin clave, para saber si Binance atiende desde el servidor; si no atiende, se detiene y la clave no se envía. Sin claves termina ahí. Con ellas comprueba además que se pueda leer el historial de pagos y que la clave sea de solo lectura. Devuelve un código, nunca pagos ni la clave.

`http_451` significa que Binance no atiende desde la región del servidor. No se arregla con la clave ni con una IP fija: hay que seguir con revisión a mano.

## Arranque y base de datos

`server/esquemaStands.ts` prepara las tablas y comprueba tablas, columnas, claves únicas y motor **antes** de aceptar visitas.

- Un solo servidor migra a la vez. Los pasos se pueden repetir y completan lo que otro dejó a medias.
- **Kits repetidos de antes:** no se borra ninguno. Vale el primero y los demás quedan marcados en `ticketCanjes.repetidoDe` con el id del que vale.
- Comprueba también `eventTickets`, `ticketTypes` y `stores`, que no crea: tienen que ser InnoDB y conservar sus claves únicas para que la compra y sus boletos se guarden juntos.
- Si la base no queda lista, los pagos de stands, sus avisos y los cambios de boletos responden 503 y no arranca ningún envío. La portada, la tienda y la lista de mesas siguen abiertas.
- **En la boletería se cierra todo cambio**: vender, corregir, reactivar, deshacer, entregar kits, canjear bonos, generar y editar tipos. Uno nuevo nace cerrado (`BOLETERIA_ABIERTA` en `server/esquemaEstado.ts`). Siguen abiertos ver y escanear, registrar entradas en la puerta (no dependen de estas tablas), cerrar un evento, suspender una tienda, el personal de la puerta y reenviar correos.
- Se reintenta solo, de 5 s a 5 min. Si el usuario de la base pierde un permiso o desaparece una tabla en marcha, también se cierra.
- **Correo, apagado por defecto.** Solo se envía si `SCHEMA_ALERTS_ENV` es igual al nombre del entorno en Railway (`RAILWAY_ENVIRONMENT_NAME`), así que una copia del entorno no lo manda. Sale uno al segundo fallo y otro al volver, aunque haya varios servidores. En las pruebas no sale nunca.
- `GET /api/salud/stands` responde 200 o 503, para un vigilante externo.
- Con los avisos encendidos, si un aviso no se puede anotar en la base, el pago tampoco se guarda: se intenta de nuevo. Que falle Telegram no afecta a los pagos.

Solo agrega: cuatro tablas de avisos y conciliación, las que falten de stands, tres columnas que pueden ir vacías (`festStandPagos.clave`, `festStandPagos.referenciaRevisada` y `festStandCashea.pagoId`) y dos en `ticketCanjes` (`repetidoDe` y `kitDe`). No modifica ninguna fila de pagos, reservas, mesas ni boletos.

## Cerrar todas las ventas antes de publicar

La versión que está en producción vende sin candados de base, y las dos conviven unos segundos al publicar. **Desactivar el evento no basta**: aprobar una compra de la web no mira si está activo.

| Por dónde se vende o se mueve un cupo en la versión anterior | Qué lo cierra |
|---|---|
| Tienda y taquilla del administrador (`tickets.vender`) | Todos los eventos desactivados. Además, todas las tiendas suspendidas |
| Aprobar una compra de la web en el panel (`boletosOnline.revisar`) | **Nada en la configuración.** Que no quede ninguna pendiente y que nadie apruebe |
| El comprador reenvía su número de Binance (`boletosOnline.verificar`) | Que no existan `BINANCE_API_KEY` ni `BINANCE_API_SECRET`: sin ellas no aprueba |
| Corregir, reactivar, anular o deshacer (`tickets.corregir`, `tickets.deshacerVenta`) | **Nada en la configuración.** Que nadie use el panel |
| Entregar kits y canjear bonos | Nada en la configuración. No publicar durante el evento |
| Crear el entorno de prueba del Level Pass | Que nadie use el panel |

La app de Boletería es otra base de datos y no toca estas tablas.

**Orden:**

1. Avisar a todos los que tienen acceso al panel y a las tiendas, con hora de inicio y de fin.
2. Desactivar todos los eventos y suspender todas las tiendas. Anotar cuáles estaban activos.
3. Resolver las compras pendientes. **Rechazar envía un correo al comprador**: no se rechaza una compra solo para cerrar. Si queda alguna por decidir, no se publica o se usa el cierre completo.
4. Correr esta consulta, que no lee datos de nadie, y guardar el resultado:

```sql
SELECT (SELECT COUNT(*) FROM events WHERE active = 1) AS eventos, (SELECT COUNT(*) FROM stores WHERE active = 1) AS tiendas,
       (SELECT COUNT(*) FROM festBoletoOrdenes WHERE estado = 'pendiente') AS pendientes, (SELECT COUNT(*) FROM ticketCanjes) AS canjes;
SELECT status, ticketTypeId, storeId, COUNT(*) AS n, MAX(soldAt) AS ultima FROM eventTickets GROUP BY status, ticketTypeId, storeId;
```

5. Seguir solo con `eventos`, `tiendas` y `pendientes` en cero. Hacer el respaldo y publicar.
6. Con `/api/salud/stands` en 200 y el despliegue anterior ya retirado, repetir la consulta. La segunda parte y `canjes` tienen que salir iguales: así se sabe que nadie vendió en medio.
7. Reactivar las tiendas y, de último, el evento. Solo si George lo pide.

**Cierre completo, si no se puede garantizar que nadie use el panel:** retirar en Railway el despliegue activo antes de fusionar. La web queda fuera de línea hasta que arranque la nueva, y no hay ninguna versión anterior que pueda vender.

## Volver atrás

1. Pon `PAYMENTS_ALERTS_ENABLED=false` y aplica. Los pagos siguen y dejan de salir avisos.
2. En el panel, termina o cancela las órdenes de Cashea en «Sin respuesta», «Falta anotar el pago» o «Cancelación a medias»: la versión anterior no las sabe terminar.
3. Cierra las ventas como arriba: la versión anterior vende sin candados de base.
4. En Railway, vuelve al despliegue anterior del servicio `isekai-store`.
5. **No borres tablas ni columnas.** La versión anterior funciona con ellas y ahí queda la evidencia.

La versión anterior vuelve a permitir los fallos corregidos (saldo, Cashea y transacciones de Binance repetidas): mientras esté puesta, aprueba los pagos de a uno y revisa cada número de transacción. Al volver a esta versión, los pagos aprobados mientras tanto también cuentan como usados.

## Pruebas

Para comprobar una base antes de publicar, sin leer datos:

```sql
SELECT table_name, engine FROM information_schema.tables
 WHERE table_schema = DATABASE() AND table_name IN ('eventTickets','ticketTypes','stores','ticketCanjes','festBoletoOrdenes','festStandPagos','festStandReservas','festStands');
SELECT table_name, index_name, column_name FROM information_schema.statistics
 WHERE table_schema = DATABASE() AND non_unique = 0 AND table_name IN ('eventTickets','ticketTypes','stores','ticketCanjes','festBoletoOrdenes');
```

Todas tienen que decir InnoDB, y `eventTickets` tener claves únicas en `id`, `token` y `code`.

### Entorno de pruebas aparte

Además de su propia base y su `JWT_SECRET`, tiene que llevar **las seis `URL_APP_*` con su propia dirección**. Sin ellas detecta que el panel real responde y manda allá a quien entre. Sin claves de Resend, R2, Google, Mailchimp, VAPID, Telegram ni Binance no sale nada a nombre de Isekai.

### Cómo se corren

Necesitan un MySQL de pruebas, en una base cuyo nombre contenga `test`. Telegram, Cashea y Binance están simulados.

```
TEST_DATABASE_URL=mysql://usuario:clave@127.0.0.1:3306/isekai_test JWT_SECRET=<32 caracteres o más> npx vitest run --no-file-parallelism
```

## Staging

Un entorno aparte con su propio MySQL vacío, su propio bot de pruebas y sin las claves de producción (correo, archivos, notificaciones, Binance). El bot tiene un nombre fijo en `server/telegramEnlace.ts` (`BOT`), que se puede cambiar en ese entorno con `TELEGRAM_BOT_USERNAME`.
