import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge, fecha } from "./ui";

const TIPO: Record<string, string> = { reportado: "Por validar", abono: "Abono validado", liquidado: "Stand liquidado", rechazado: "Pago rechazado", prueba: "Prueba" };
const ESTADO: Record<string, string> = { pendiente: "En cola", enviando: "Enviando", enviado: "Enviado", fallido: "No se pudo enviar", omitido: "Ya estaba revisado" };

/**
 * Avisos de pagos por Telegram: si están puestos, y cómo saber el número del chat
 * de George. El token y el chat se escriben a mano en Railway, nunca aquí.
 */
export default function AvisosTelegram() {
  const estado = trpc.avisosPagos.estado.useQuery();
  const [chat, setChat] = useState<{ id: string; nombre: string; ya: boolean } | null>(null);
  const alFallar = (e: { message: string }) => toast.error(e.message, { duration: 8000 });
  const enlazar = trpc.avisosPagos.enlazar.useMutation({ onMutate: () => setChat(null), onError: alFallar });
  const comprobar = trpc.avisosPagos.comprobar.useMutation({
    onSuccess: r => { if (r.encontrado) { setChat({ id: r.chatId, nombre: r.nombre, ya: r.yaConfigurado }); enlazar.reset(); void estado.refetch(); } else toast.message("Todavía no llega. Abre el enlace en Telegram, toca «Iniciar» y vuelve a comprobar."); },
    onError: e => { alFallar(e); if (/enlace/i.test(e.message)) enlazar.reset(); },
  });
  const probar = trpc.avisosPagos.probar.useMutation({ onSuccess: () => { toast.success("Prueba en camino a Telegram"); setTimeout(() => void estado.refetch(), 4000); }, onError: alFallar });
  const e = estado.data;
  return (
    <details className="sta__ajuste">
      <summary>Avisos de pagos por Telegram</summary>
      {estado.isError ? <p className="notice">No se pudo leer el estado. Recarga la página.</p> : !e ? <p className="pa-tenue">Cargando…</p> : (
        <>
          <p>{e.operativo ? "Encendidos: cada pago reportado, validado o rechazado llega a tu chat privado." : "Apagados: no se envía nada."}</p>
          <dl className="sta__canales">
            <div><dt>Bot</dt><dd>{e.token ? "Token puesto en Railway" : "Falta TELEGRAM_BOT_TOKEN en Railway"}</dd></div>
            <div><dt>Chat</dt><dd>{!e.chat ? "Falta TELEGRAM_ADMIN_CHAT_ID en Railway" : e.verificado ? "Puesto en Railway y verificado con este bot" : "Puesto en Railway, pero sin verificar con este bot: no se envía nada"}</dd></div>
            <div><dt>Interruptor</dt><dd>{e.encendido ? "Encendido" : "Apagado (PAYMENTS_ALERTS_ENABLED)"}</dd></div>
          </dl>
          {e.pausa && <p className="notice">Telegram no está recibiendo los avisos ({e.pausa.motivo}). Siguen en cola y se reintenta el {fecha(e.pausa.hasta)}.</p>}
          {chat ? (
            <p className="notice notice--info">{chat.ya ? "Este chat ya es el que está puesto en Railway." : <>Chat verificado{chat.nombre ? ` (${chat.nombre})` : ""}: <strong>{chat.id}</strong>. Cópialo en Railway como TELEGRAM_ADMIN_CHAT_ID. Hasta entonces no se envía nada.</>}</p>
          ) : enlazar.data ? (
            <div className="ped__paso">
              <h3>Verifica tu chat</h3>
              <p>1. Abre el enlace con tu Telegram y toca «Iniciar». 2. Vuelve aquí y comprueba. Sirve una sola vez y vence a los 10 minutos. No lo compartas.</p>
              <div className="eq-acciones">
                <a className="btn btn--small" href={enlazar.data.enlace} target="_blank" rel="noreferrer">Abrir Telegram</a>
                <button type="button" className="pa-accion" disabled={comprobar.isPending} onClick={() => comprobar.mutate()}>{comprobar.isPending ? "Comprobando…" : "Ya toqué Iniciar: comprobar"}</button>
              </div>
            </div>
          ) : null}
          <div className="eq-acciones">
            {!enlazar.data && <button type="button" className="pa-accion" disabled={!e.token || enlazar.isPending} onClick={() => enlazar.mutate()}>{enlazar.isPending ? "Preparando…" : e.chat ? "Verificar otro chat" : "Verificar mi chat"}</button>}
            {e.operativo && <button type="button" className="pa-accion" disabled={probar.isPending} onClick={() => probar.mutate()}>Enviar una prueba</button>}
          </div>
          {e.ultimos.length > 0 && (
            <ul className="fes__lista">
              {e.ultimos.map(u => <li key={u.id}><strong>{u.stand === "-" ? "Prueba" : u.stand}</strong> {TIPO[u.tipo] ?? u.tipo} · {fecha(u.en)} <Badge tone={u.estado === "enviado" ? "ok" : u.estado === "fallido" ? "warn" : "plain"}>{ESTADO[u.estado] ?? u.estado}</Badge></li>)}
            </ul>
          )}
        </>
      )}
    </details>
  );
}
