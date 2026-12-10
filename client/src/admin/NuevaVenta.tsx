import { useState } from "react";
import { FileText, Package } from "lucide-react";
import { Panel } from "./ui";
import PedidoManual from "./PedidoManual";
import { NuevoEncargo } from "./Cotizaciones";

/**
 * Nueva venta: la única entrada para anotar una venta a mano.
 *
 *   Producto de la tienda → un pedido con artículos del inventario
 *   Encargo a medida      → se fabrica: inicial, saldo y etapas de producción
 */
export default function NuevaVenta({ alPedido, alEncargo }: { alPedido: (numero: string) => void; alEncargo: (id: number) => void }) {
  const [paso, setPaso] = useState<"cerrado" | "elegir" | "producto" | "encargo">("cerrado");
  if (paso === "cerrado") {
    return (
      <div className="pm-abrir">
        <button type="button" className="btn btn--small" onClick={() => setPaso("elegir")}>Nueva venta</button>
        <span className="pa-tenue">Un producto de la tienda o un encargo a medida, vendido por WhatsApp, Instagram o en persona</span>
      </div>
    );
  }
  if (paso === "producto") return <PedidoManual alCrear={n => { setPaso("cerrado"); alPedido(n); }} alCerrar={() => setPaso("cerrado")} />;
  if (paso === "encargo") {
    return (
      <Panel title="Nueva venta · encargo a medida" lead="Una pieza que se fabrica: se cobra por partes y la mueves hasta entregarla."
        action={<button type="button" className="pa-accion" onClick={() => setPaso("cerrado")}>Cerrar</button>}>
        <NuevoEncargo alTerminar={id => { setPaso("cerrado"); if (id) alEncargo(id); }} />
      </Panel>
    );
  }
  return (
    <Panel title="Nueva venta" lead="¿Qué vendiste?" action={<button type="button" className="pa-accion" onClick={() => setPaso("cerrado")}>Cerrar</button>}>
      <div className="nv__opciones">
        <button type="button" className="pa-app" onClick={() => setPaso("producto")}>
          <Package aria-hidden size={26} className="pa-app__ico" />
          <span className="pa-app__texto"><strong>Producto de la tienda</strong><small>Algo que ya está hecho: sale del inventario y se crea un pedido</small></span>
        </button>
        <button type="button" className="pa-app" onClick={() => setPaso("encargo")}>
          <FileText aria-hidden size={26} className="pa-app__ico" />
          <span className="pa-app__texto"><strong>Encargo a medida</strong><small>Una pieza que se fabrica: inicial, saldo y etapas hasta entregarla</small></span>
        </button>
      </div>
    </Panel>
  );
}
