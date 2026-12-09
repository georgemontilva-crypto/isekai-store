import { useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Ticket, Wallet } from "lucide-react";

/**
 * Billetera del cosplayer: dos contenedores, Tickets y Dinero, uno al lado
 * del otro, que se deslizan de lado (con el dedo, la rueda o el selector).
 *
 * Cada contenedor es completo por sí solo: su saldo, su acción principal y
 * SOLO sus movimientos. Antes todo iba mezclado en un único historial.
 *
 * En teléfono se asoma el borde del siguiente contenedor para que se note
 * que hay más a la derecha; el selector de arriba dice en cuál estás.
 */

type Movimiento = { id: number; description?: string | null; createdAt: string | Date; amount?: number | null; cashAmount?: string | number | null };
type Retiro = { id: number; amount: string | number; status: string; paymentMethod?: string | null; notes?: string | null; createdAt?: string | Date | null };

type Props = {
  tickets: number;
  dinero: number;
  minimoRetiro: number;
  movimientos: Movimiento[];
  retiros: Retiro[];
  tierColor: string;
  onCanjear: () => void;
  onRetirar: () => void;
};

const ORO = "var(--pt-oro)";
const VISIBLES = 6;
const fecha = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString("es-VE", { day: "numeric", month: "short", year: "numeric" }) : "";

const NOMBRE_METODO: Record<string, string> = { binance: "Binance Pay", zelle: "Zelle", pago_movil: "Pago Móvil", paypal: "PayPal" };

/** Lista de movimientos de un contenedor: muestra los últimos y se despliega */
function Lista({ vacio, children, total }: { vacio: string; children: React.ReactNode[]; total: number }) {
  const [todos, setTodos] = useState(false);
  if (total === 0) return <p className="py-6 text-center text-sm text-pt-tenue">{vacio}</p>;
  return (
    <>
      <ul className="divide-y divide-pt-linea">{todos ? children : children.slice(0, VISIBLES)}</ul>
      {total > VISIBLES && (
        <button type="button" onClick={() => setTodos(v => !v)} className="pt-boton pt-boton--fantasma pt-boton--bloque mt-1">
          {todos ? "Ver menos" : `Ver todos (${total})`}
        </button>
      )}
    </>
  );
}

function Fila({ titulo, detalle, monto, color, entra }: { titulo: string; detalle: string; monto: string; color: string; entra: boolean }) {
  const Flecha = entra ? ArrowDownLeft : ArrowUpRight;
  return (
    <li className="flex items-center gap-3 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-pt-s bg-white/[0.05]">
        <Flecha className="h-3.5 w-3.5" style={{ color }} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block text-sm leading-snug text-pt-texto">{titulo}</span>
        <span className="block truncate text-xs text-pt-tenue">{detalle}</span>
      </span>
      <span className="pt-cifra shrink-0 text-[15px]" style={{ color }}>{monto}</span>
    </li>
  );
}

export default function BilleteraGuild(p: Props) {
  const carril = useRef<HTMLDivElement>(null);
  const [actual, setActual] = useState(0);

  // El selector sigue al deslizamiento
  useEffect(() => {
    const el = carril.current;
    if (!el) return;
    const alMover = () => {
      const panel = el.firstElementChild as HTMLElement | null;
      if (!panel) return;
      const paso = panel.offsetWidth + 12; // ancho + separación (gap-3)
      setActual(Math.min(1, Math.max(0, Math.round(el.scrollLeft / paso))));
    };
    el.addEventListener("scroll", alMover, { passive: true });
    return () => el.removeEventListener("scroll", alMover);
  }, []);

  // El carril toma la altura del panel a la vista: si no, el más alto
  // (casi siempre Dinero) dejaba un hueco grande debajo de Tickets.
  const [altura, setAltura] = useState<number | undefined>(undefined);
  useEffect(() => {
    const el = carril.current;
    const panel = el?.children[actual] as HTMLElement | undefined;
    if (!panel || typeof ResizeObserver === "undefined") return;
    const medir = () => setAltura(panel.offsetHeight + 4); // + el pb-1 del carril
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(panel);
    return () => ro.disconnect();
  }, [actual]);

  const ir = (i: number) => {
    const el = carril.current;
    const panel = el?.children[i] as HTMLElement | undefined;
    if (!el || !panel) return;
    const suave = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: panel.offsetLeft - el.offsetLeft, behavior: suave ? "smooth" : "auto" });
    setActual(i);
  };

  const movTickets = p.movimientos.filter(m => (m.amount ?? 0) !== 0);
  const movDinero = p.movimientos.filter(m => (parseFloat(String(m.cashAmount ?? "0")) || 0) > 0);
  const puedeRetirar = p.dinero >= p.minimoRetiro;
  const retirosAbiertos = p.retiros.filter(r => r.status === "pending");

  const opciones = [
    { etiqueta: "Tickets", valor: p.tickets.toLocaleString("es-VE"), Icono: Ticket, color: "var(--pt-magenta-texto)" },
    { etiqueta: "Dinero", valor: `$${p.dinero.toFixed(2)}`, Icono: Wallet, color: ORO },
  ];

  return (
    <section aria-label="Tu billetera" className="mb-8">
      {/* Selector: dice en cuál estás y lleva al otro */}
      <div role="tablist" aria-label="Tickets o dinero" className="pt-pestanas mb-3">
        {opciones.map((o, i) => {
          const activo = actual === i;
          return (
            <button
              key={o.etiqueta}
              type="button"
              role="tab"
              id={`billetera-tab-${i}`}
              aria-selected={activo}
              aria-controls={`billetera-panel-${i}`}
              onClick={() => ir(i)}
              className="flex-1"
            >
              <o.Icono className="h-4 w-4" style={{ color: activo ? o.color : undefined }} aria-hidden />
              {o.etiqueta}
              <span className="pt-cifra text-[14px]" style={{ color: activo ? o.color : undefined }}>{o.valor}</span>
            </button>
          );
        })}
      </div>

      {/* Carril: los dos contenedores, de lado */}
      <div
        ref={carril}
        className="-mx-4 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ scrollPaddingInline: 16, overscrollBehaviorX: "contain", height: altura, overflowY: "hidden", transition: "height var(--pt-medio) var(--pt-curva)" }}
      >
        {/* ── Tickets ── */}
        <div id="billetera-panel-0" role="tabpanel" aria-labelledby="billetera-tab-0"
          className="pt-tarjeta pt-hud w-[88%] shrink-0 snap-start p-5 sm:w-full sm:p-6">
          <p className="pt-eyebrow flex items-center gap-2">
            <Ticket className="h-4 w-4 text-pt-magenta-texto" aria-hidden /> Tickets
          </p>
          <p className="pt-cifra mt-3 text-[40px] text-pt-magenta-texto">{p.tickets.toLocaleString("es-VE")}</p>
          <p className="mt-2 text-[13px] text-pt-texto-2">Los ganas con actividades y ventas. Se canjean por descuentos.</p>
          <button type="button" onClick={p.onCanjear} className="pt-boton pt-boton--primario pt-boton--bloque mt-5">
            Canjear por descuentos
          </button>

          <h3 className="pt-eyebrow mt-6 border-t border-pt-linea pt-5">Movimientos de tickets</h3>
          <Lista vacio="Aún no tienes movimientos de tickets." total={movTickets.length}>
            {movTickets.map(m => {
              const n = m.amount ?? 0;
              return <Fila key={m.id} titulo={m.description || (n > 0 ? "Tickets recibidos" : "Tickets usados")} detalle={fecha(m.createdAt)}
                monto={`${n > 0 ? "+" : ""}${n.toLocaleString("es-VE")}`} color={n > 0 ? "var(--pt-exito)" : "var(--pt-error-texto)"} entra={n > 0} />;
            })}
          </Lista>
        </div>

        {/* ── Dinero ── */}
        <div id="billetera-panel-1" role="tabpanel" aria-labelledby="billetera-tab-1"
          className="pt-tarjeta pt-hud pt-hud--oro w-[88%] shrink-0 snap-start p-5 sm:w-full sm:p-6">
          <p className="pt-eyebrow flex items-center gap-2">
            <Wallet className="h-4 w-4 text-pt-oro" aria-hidden /> Dinero
          </p>
          <p className="pt-cifra mt-3 text-[40px] text-pt-oro">
            ${p.dinero.toFixed(2)} <span className="text-[15px] font-bold text-pt-tenue">USD</span>
          </p>
          <p className="mt-2 text-[13px] text-pt-texto-2">Tus comisiones por ventas con tu código.</p>
          <button type="button" onClick={p.onRetirar} disabled={!puedeRetirar} className="pt-boton pt-boton--oro pt-boton--bloque mt-5">
            Retirar dinero
          </button>
          {!puedeRetirar && (
            <p className="mt-2 text-center text-xs text-pt-tenue">
              Puedes retirar desde ${p.minimoRetiro.toFixed(2)}. Te faltan ${(p.minimoRetiro - p.dinero).toFixed(2)}.
            </p>
          )}

          {p.retiros.length > 0 && (
            <>
              <h3 className="pt-eyebrow mt-6 border-t border-pt-linea pt-5">
                Mis retiros{retirosAbiertos.length > 0 ? ` · ${retirosAbiertos.length} en revisión` : ""}
              </h3>
              <Lista vacio="" total={p.retiros.length}>
                {p.retiros.map(r => {
                  const estado = r.status === "completed" ? { t: "Pagado", tono: "exito" }
                    : r.status === "rejected" ? { t: "Devuelto", tono: "error" }
                    : { t: "En revisión", tono: "oro" };
                  return (
                    <li key={r.id} className="flex items-start gap-3 py-3">
                      <span className="min-w-0 flex-1">
                        <span className="pt-cifra block text-[16px] text-pt-texto">${(parseFloat(String(r.amount)) || 0).toFixed(2)}</span>
                        <span className="block truncate text-xs text-pt-tenue">
                          {[NOMBRE_METODO[r.paymentMethod ?? ""] ?? r.paymentMethod, fecha(r.createdAt)].filter(Boolean).join(" · ")}
                        </span>
                        {r.notes && r.status !== "pending" && (
                          <span className="mt-1 block text-xs leading-relaxed" style={{ color: r.status === "rejected" ? "var(--pt-error-texto)" : "var(--pt-texto-2)", overflowWrap: "anywhere" }}>
                            {r.status === "rejected" ? "Motivo" : "Nota del equipo"}: {r.notes}
                          </span>
                        )}
                      </span>
                      <span className={`pt-chip pt-chip--${estado.tono} shrink-0`}>{estado.t}</span>
                    </li>
                  );
                })}
              </Lista>
            </>
          )}

          <h3 className="pt-eyebrow mt-6 border-t border-pt-linea pt-5">Comisiones recibidas</h3>
          <Lista vacio="Aún no tienes comisiones. Comparte tu código para ganar." total={movDinero.length}>
            {movDinero.map(m => (
              <Fila key={m.id} titulo={m.description || "Comisión"} detalle={fecha(m.createdAt)}
                monto={`+$${(parseFloat(String(m.cashAmount)) || 0).toFixed(2)}`} color={ORO} entra />
            ))}
          </Lista>
        </div>
      </div>

      {/* Puntos: otra pista de que hay dos contenedores (solo teléfono) */}
      <div className="mt-3 flex justify-center gap-1.5 sm:hidden" aria-hidden>
        {[0, 1].map(i => (
          <span key={i} className="h-1.5 rounded-full transition-all" style={{ width: actual === i ? 18 : 6, background: actual === i ? "var(--pt-magenta)" : "var(--pt-linea-fuerte)" }} />
        ))}
      </div>
    </section>
  );
}
