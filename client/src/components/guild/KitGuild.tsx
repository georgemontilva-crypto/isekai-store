import type { ElementType } from "react";
import { Check, Copy, Package, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Encabezado } from "@/components/portal";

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

const tarjeta = "pt-tarjeta";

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
      <Encabezado eyebrow="Kit de bienvenida" titulo={titulo} />

      {!tieneKit ? (
        <div className="pt-tarjeta pt-vacio">
          <Package aria-hidden />
          <p className="mt-3 text-sm text-pt-tenue">Cuando el equipo te asigne el kit, aquí verás cada paso hasta que llegue a tus manos.</p>
        </div>
      ) : cargando || !pedido ? (
        <div className={`${tarjeta} flex justify-center px-6 py-12`} role="status" aria-label="Cargando tu kit">
          <span className="pt-giro" />
        </div>
      ) : (
        <>
          <section className="pt-tarjeta pt-tarjeta--portal p-5 sm:p-6" aria-label="Estado del kit">
            <div className="mb-5 flex items-center justify-between gap-3 border-b border-pt-linea pb-4">
              <div className="min-w-0">
                <p className="pt-eyebrow">Pedido</p>
                <p className="pt-cifra mt-1.5 truncate text-[17px] text-pt-texto">{pedido.orderNumber}</p>
              </div>
              <span className={`pt-chip shrink-0 ${cancelado ? "pt-chip--error" : entregado ? "pt-chip--exito" : "pt-chip--magenta"}`}>
                {cancelado ? "Cancelado" : actual?.label ?? "En proceso"}
              </span>
            </div>

            {cancelado ? (
              <p className="flex items-start gap-2 text-sm text-pt-texto-2">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-pt-error-texto" aria-hidden />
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
                          style={hecho ? { background: "rgba(74,222,128,0.16)", color: "var(--pt-exito)" } : ahora ? { background: "var(--pt-magenta-fondo)", color: "#fff", boxShadow: "var(--pt-brillo)" } : { background: "rgba(255,255,255,0.06)", color: "var(--pt-tenue)" }}>
                          <Icono className="h-4 w-4" aria-hidden />
                        </span>
                        {i < pasos.length - 1 && <span className="h-6 w-0.5" style={{ background: hecho ? "var(--pt-portal)" : "var(--pt-linea)" }} />}
                      </div>
                      <p className="pt-1.5 text-sm font-semibold" style={{ color: ahora ? "var(--pt-texto)" : hecho ? "var(--pt-texto-2)" : "var(--pt-tenue)", fontFamily: "var(--pt-display)" }}>
                        {paso.label}
                        {ahora && <span className="ml-2 text-xs font-normal text-pt-tenue">ahora</span>}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {pedido.trackingNumber && !cancelado && (
            <section className="pt-tarjeta flex items-center justify-between gap-3 p-5" aria-label="Envío">
              <div className="min-w-0">
                <p className="pt-eyebrow">Número de guía{pedido.trackingCarrier ? ` · ${pedido.trackingCarrier}` : ""}</p>
                <p className="pt-cifra mt-1.5 truncate text-[17px] text-pt-texto">{pedido.trackingNumber}</p>
              </div>
              <button type="button" onClick={copiarGuia} className="pt-boton pt-boton--secundario pt-boton--chico shrink-0">
                <Copy aria-hidden /> Copiar
              </button>
            </section>
          )}
        </>
      )}
    </div>
  );
}
