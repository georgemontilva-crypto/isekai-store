# Avisos de pagos de stands por Telegram

El servidor manda a **un solo chat privado** un aviso cuando un pago de stand cambia. Está apagado hasta que se encienda a mano. No usa IA ni servicios de pago, y no recibe órdenes.

| Suceso | Aviso |
|---|---|
| La tienda reporta un pago | 🧾 Comprobante por validar (o «reportado sin comprobante»). Nunca dice que se recibió |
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
- **«Por validar» no sale después de decidido.** Aprobar o rechazar lo quita de la cola en la misma transacción. Si ya iba en camino, llega antes que el de la decisión.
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

Al arrancar se crean tres tablas de avisos y la de órdenes de Cashea, si falta, y se agregan dos columnas que pueden ir vacías: `festStandPagos.clave` y `festStandCashea.pagoId`. No se modifica ninguna fila. La versión anterior del código funciona sobre la base ya migrada.

Antes de volver a una versión anterior, revisa que no haya órdenes de Cashea en `confirmando` o `aceptada`: esa versión no las sabe terminar.

## Pruebas

Necesitan un MySQL de pruebas, en una base cuyo nombre contenga `test`. Telegram, Cashea y Binance están simulados.

```
TEST_DATABASE_URL=mysql://usuario:clave@127.0.0.1:3306/isekai_test JWT_SECRET=<32 caracteres o más> npx vitest run --no-file-parallelism
```

## Staging

Un entorno aparte con su propio MySQL vacío, su propio bot de pruebas y sin las claves de producción (correo, archivos, notificaciones, Binance). El bot tiene un nombre fijo en `server/telegramEnlace.ts` (`BOT`), que se puede cambiar en ese entorno con `TELEGRAM_BOT_USERNAME`.
