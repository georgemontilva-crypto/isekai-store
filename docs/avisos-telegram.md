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

- Hasta 8 intentos, de 30 s a 1 h entre ellos. Respeta la espera que pida Telegram. Un aviso de más de 48 h ya no se envía.
- Con el interruptor apagado no se anota nada, así que al encenderlo no llegan avisos atrasados.
- Entrega «al menos una vez»: si el servidor se cae entre que Telegram recibe el aviso y se anota, puede llegar repetido, con el mismo «Aviso n.º».
- El registro guarda número de aviso, tipo, intento y un código. Nunca el token, el chat ni la dirección de la llamada.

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
5. Copia el número en `TELEGRAM_ADMIN_CHAT_ID`. El servidor no lo guarda ni lo cambia solo.
6. Pon `PAYMENTS_ALERTS_ENABLED=true`, aplica y toca **Enviar una prueba**.

Lo que escriba otra persona al bot se descarta sin respuesta. Si el servidor se reinicia a mitad del paso 3, pide otro enlace.

## Apagar

`PAYMENTS_ALERTS_ENABLED=false`. Los pagos siguen igual. Volver a una versión anterior del código tampoco afecta: la tabla de avisos queda sin uso.

## Staging

Un entorno aparte con su propio MySQL vacío, su propio bot de pruebas y sin las claves de producción (correo, archivos, notificaciones, Binance). El bot tiene un nombre fijo en `server/telegramEnlace.ts` (`BOT`), que se puede cambiar en ese entorno con `TELEGRAM_BOT_USERNAME`.
