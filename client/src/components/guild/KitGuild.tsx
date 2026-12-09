import type { ElementType } from "react";
import { Check, Copy, Package, XCircle } from "lucide-react";
import { toast } from "sonner";

/**
 * El kit de bienvenida del cosplayer y en qué paso va.
 *
 * Antes el título decía siempre «Tu kit está en camino» (aunque no tuviera kit
 * o ya lo hubiera recibido), el estado salía en inglés técnico («pending») y el
 * número de guía solo se veía mientras el pedido estaba «enviado».
 */

type Paso = { key: string; label: string; icon: ElementType };

type Props = {
  tieneKit: boolean;
  cargando: boolean;
  pedido: { orderNumber: string; status: string; trackingNumber?: string | null; trackingCarrier?: string | null; updatedAt?: string | Date | null } | null;
  pasos: Paso[];
};

const tarjeta = "rounded-2xl border border-white/10 bg-[#16191f]";

export default function KitGuild({ tieneKit, cargando, pedido, pasos }: Props) {
  const indice = pedido ? pasos.findIndex(s => s.key === pedido.status) : -1;
  const cancelado = pedido?.status === "cancelled";
  const entregado = pedido?.status === "delivered";
  const actual = indice >= 0 ? pasos[indice] : null;

  const titulo = !tieneKit ? "Tu kit se asignará pronto"
    : cancelado ? "Tu kit fue cancelado"
    : entregado ? "Tu kit ya fue entregado"
    : pedido?.status === "shipped" ? "Tu kit va en camino"
    : "Estamos preparando tu kit";

  const copiarGuia = () => {
    if (!pedido?.trackingNumber) return;
    navigator.clipboard.writeText(pedido.trackingNumber).then(() => toast.success("Número de guía copiado")).catch(() => {});
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#ff5fb0]">Kit de bienvenida</p>
        <h2 className="mt-1 text-xl font-black tracking-tight text-white">{titulo}</h2>
      </div>

      {!tieneKit ? (
        <div className={`${tarjeta} px-6 py-12 text-center`}>
          <Package className="mx-auto h-8 w-8 text-[#3a3a44]" aria-hidden />
          <p className="mt-3 text-sm text-[#8a8a96]">Cuando el equipo te asigne el kit, aquí verás cada paso hasta que llegue a tus manos.</p>
        </div>
      ) : cargando || !pedido ? (
        <div className={`${tarjeta} flex justify-center px-6 py-12`} role="status" aria-label="Cargando tu kit">
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-[#e5007d] border-t-transparent" />
        </div>
      ) : (
        <>
          <section className={`${tarjeta} p-4 sm:p-6`} aria-label="Estado del kit">
            <div className="mb-5 flex items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
              <div className="min-w-0">
                <p className="text-xs text-[#8a8a96]">Pedido</p>
                <p className="truncate font-mono text-sm font-bold text-white">{pedido.orderNumber}</p>
              </div>
              <span className="shrink-0 rounded-full px-3 py-1 text-xs font-bold"
                style={cancelado ? { color: "#f87171", background: "rgba(248,113,113,0.12)" } : entregado ? { color: "#4ade80", background: "rgba(74,222,128,0.12)" } : { color: "#ff5fb0", background: "rgba(229,0,125,0.12)" }}>
                {cancelado ? "Cancelado" : actual?.label ?? "En proceso"}
              </span>
            </div>

            {cancelado ? (
              <p className="flex items-start gap-2 text-sm text-[#b4b4c2]">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden />
                Si no sabes por qué, escríbele al equipo del Guild.
              </p>
            ) : (
              <ol className="flex flex-col">
                {pasos.map((paso, i) => {
                  const hecho = i < indice || (entregado && i === indice);
                  const ahora = i === indice && !entregado;
                  const Icono = hecho ? Check : paso.icon;
                  return (
                    <li key={paso.key} className="flex gap-3" aria-current={ahora ? "step" : undefined}>
                      <div className="flex flex-col items-center">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                          style={hecho ? { background: "#16a34a", color: "#fff" } : ahora ? { background: "#e5007d", color: "#fff" } : { background: "rgba(255,255,255,0.06)", color: "#6f6f7a" }}>
                          <Icono className="h-4 w-4" aria-hidden />
                        </span>
                        {i < pasos.length - 1 && <span className="h-6 w-0.5" style={{ background: hecho ? "#16a34a" : "rgba(255,255,255,0.08)" }} />}
                      </div>
                      <p className="pt-1.5 text-sm font-semibold" style={{ color: ahora ? "#ff5fb0" : hecho ? "#d6d6de" : "#6f6f7a" }}>
                        {paso.label}
                        {ahora && <span className="ml-2 text-xs font-normal text-[#8a8a96]">ahora</span>}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {pedido.trackingNumber && !cancelado && (
            <section className={`${tarjeta} flex items-center justify-between gap-3 p-4 sm:p-5`} aria-label="Envío">
              <div className="min-w-0">
                <p className="text-xs text-[#8a8a96]">Número de guía{pedido.trackingCarrier ? ` · ${pedido.trackingCarrier}` : ""}</p>
                <p className="truncate font-mono text-base font-bold text-white">{pedido.trackingNumber}</p>
              </div>
              <button type="button" onClick={copiarGuia} className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-4 text-sm font-bold text-white hover:border-white/40">
                <Copy className="h-4 w-4" aria-hidden /> Copiar
              </button>
            </section>
          )}
        </>
      )}
    </div>
  );
}
