import { useState } from "react";
import { Check, ChevronDown, Copy, ShoppingBag, Tag, Ticket } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * Descuentos del cosplayer: cambiar tickets por un código de descuento y
 * tener a mano los que ya canjeó.
 *
 * Orden de la pantalla, de lo que ya tiene a lo que puede conseguir:
 *   1. Sus descuentos disponibles (lo accionable): el código grande y copiar.
 *   2. Canjear: las cuatro opciones a la vista, con cuánto le falta a cada una.
 *   3. Los ya usados, plegados.
 *
 * Canjear gasta tickets y no se deshace, así que pide confirmar y, al
 * terminar, muestra el código nuevo en el mismo diálogo para copiarlo.
 */

type Opcion = { pct: number; cost: number; label: string };
type Codigo = { id: number; code: string; discountPercent: number; used?: boolean | null; usedAt?: string | Date | null; createdAt?: string | Date | null };

type Props = {
  tickets: number;
  tierColor: string;
  opciones: Opcion[];
  codigos: Codigo[];
  canjeando: boolean;
  canjear: (pct: number) => Promise<{ code: string }>;
  urlTienda: string;
};

const tarjeta = "rounded-2xl border border-white/10 bg-[#16191f]";
const fecha = (d?: string | Date | null) => (d ? new Date(d).toLocaleDateString("es-VE", { day: "numeric", month: "short", year: "numeric" }) : "");

function BotonCopiar({ texto, grande = false }: { texto: string; grande?: boolean }) {
  const [hecho, setHecho] = useState(false);
  const copiar = () => {
    navigator.clipboard.writeText(texto).then(() => {
      setHecho(true);
      toast.success("Código copiado");
      setTimeout(() => setHecho(false), 1600);
    }).catch(() => toast.error("No se pudo copiar. Mantén presionado el código para copiarlo."));
  };
  return (
    <button type="button" onClick={copiar}
      className={`flex shrink-0 items-center justify-center gap-1.5 rounded-full font-bold transition-colors ${grande ? "min-h-[48px] w-full bg-[#e5007d] text-[15px] text-white hover:bg-[#c4006b]" : "min-h-[40px] border border-white/15 px-4 text-sm text-white hover:border-white/40"}`}
      aria-label={grande ? undefined : `Copiar el código ${texto}`}>
      {hecho ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
      {hecho ? "Copiado" : grande ? "Copiar código" : "Copiar"}
    </button>
  );
}

export default function DescuentosGuild(p: Props) {
  const [elegida, setElegida] = useState<Opcion | null>(null);
  const [nuevo, setNuevo] = useState<string | null>(null);
  const [verUsados, setVerUsados] = useState(false);

  const disponibles = p.codigos.filter(c => !c.used);
  const usados = p.codigos.filter(c => c.used);

  const cerrar = () => { if (!p.canjeando) { setElegida(null); setNuevo(null); } };
  const confirmar = async () => {
    if (!elegida) return;
    try {
      const r = await p.canjear(elegida.pct);
      setNuevo(r.code);
    } catch (e) {
      toast.error((e as Error).message || "No se pudo canjear. Inténtalo de nuevo.");
      setElegida(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">

      {/* Encabezado: cuántos tickets tiene */}
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-black tracking-tight text-white">Descuentos</h2>
          <p className="mt-1 text-sm text-[#8a8a96]">Cambia tus tickets por un descuento para la tienda.</p>
        </div>
        <p className="shrink-0 text-right">
          <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a8a96]">Tienes</span>
          <span className="flex items-center gap-1.5 text-lg font-black tabular-nums text-white">
            <Ticket className="h-4 w-4" style={{ color: p.tierColor }} aria-hidden />
            {p.tickets.toLocaleString("es-VE")}
          </span>
        </p>
      </div>

      {/* 1. Lo que ya tiene */}
      {disponibles.length > 0 && (
        <section aria-labelledby="desc-disponibles">
          <h3 id="desc-disponibles" className="mb-3 text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a8a96]">
            Listos para usar · {disponibles.length}
          </h3>
          <ul className="flex flex-col gap-3">
            {disponibles.map(c => (
              <li key={c.id} className={`${tarjeta} flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5`} style={{ borderColor: "#e5007d55" }}>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-white">{c.discountPercent}% de descuento</p>
                  <p className="mt-1 truncate font-mono text-lg font-black tracking-wider text-[#ff5fb0]">{c.code}</p>
                  <p className="mt-1 text-xs text-[#8a8a96]">Canjeado el {fecha(c.createdAt)} · sirve para una compra</p>
                </div>
                <BotonCopiar texto={c.code} />
              </li>
            ))}
          </ul>
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-[#8a8a96]">
            <ShoppingBag className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>Al pagar en la tienda, pégalo en <strong className="text-white">Tarjeta de regalo / Cupón</strong>. <a href={p.urlTienda} className="font-semibold text-[#ff5fb0] underline-offset-2 hover:underline">Ir a la tienda</a></span>
          </p>
        </section>
      )}

      {/* 2. Canjear */}
      <section aria-labelledby="desc-canjear">
        <h3 id="desc-canjear" className="mb-3 text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a8a96]">Canjear tickets</h3>
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {p.opciones.map(o => {
            const alcanza = p.tickets >= o.cost;
            const avance = Math.min(100, Math.round((p.tickets / o.cost) * 100));
            return (
              <li key={o.pct} className={`${tarjeta} flex flex-col p-4 transition-colors ${alcanza ? "hover:border-[#e5007d]/60" : ""}`}>
                <p className="text-[32px] font-black leading-none tracking-tight" style={{ color: alcanza ? "#ff5fb0" : "#6f6f7a" }}>{o.pct}%</p>
                <p className="mt-1.5 text-[13px] font-semibold text-white">{o.label}</p>
                <p className="mt-0.5 text-xs tabular-nums text-[#8a8a96]">{o.cost.toLocaleString("es-VE")} tickets</p>
                {!alcanza && (
                  <div className="mt-3" aria-hidden>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="h-full rounded-full bg-[#e5007d]/70" style={{ width: `${avance}%` }} />
                    </div>
                  </div>
                )}
                <button type="button" disabled={!alcanza || p.canjeando} onClick={() => setElegida(o)}
                  className="mt-auto min-h-[44px] w-full rounded-full pt-0 text-sm font-bold transition-colors disabled:cursor-not-allowed"
                  style={{ marginTop: alcanza ? 16 : 10, ...(alcanza ? { background: "#e5007d", color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "#8a8a96" }) }}>
                  {alcanza ? "Canjear" : `Faltan ${(o.cost - p.tickets).toLocaleString("es-VE")}`}
                </button>
              </li>
            );
          })}
        </ul>
        {disponibles.length === 0 && (
          <p className="mt-3 text-xs leading-relaxed text-[#8a8a96]">
            Cada descuento te da un código para una compra en la tienda. Ganas tickets con las actividades y con las ventas de tu código.
          </p>
        )}
      </section>

      {/* 3. Usados, plegados */}
      {usados.length > 0 && (
        <section className={`${tarjeta} overflow-hidden`}>
          <button type="button" onClick={() => setVerUsados(v => !v)} aria-expanded={verUsados}
            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 text-left text-sm font-semibold text-[#b4b4c2] transition-colors hover:text-white sm:px-5">
            <span className="flex items-center gap-2"><Tag className="h-4 w-4" aria-hidden /> Ya usados · {usados.length}</span>
            <ChevronDown className={`h-4 w-4 transition-transform ${verUsados ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {verUsados && (
            <ul className="divide-y divide-white/[0.06] border-t border-white/[0.08]">
              {usados.map(c => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-sm text-[#8a8a96] line-through decoration-white/20">{c.code}</span>
                    <span className="block text-xs text-[#6f6f7a]">{c.discountPercent}% · usado {c.usedAt ? `el ${fecha(c.usedAt)}` : ""}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Confirmar canje y mostrar el código nuevo */}
      <Dialog open={!!elegida} onOpenChange={abierto => { if (!abierto) cerrar(); }}>
        <DialogContent className="max-w-sm border-white/10 bg-[#16191f] text-white sm:rounded-2xl" showCloseButton={!p.canjeando}>
          {elegida && !nuevo && (
            <>
              <DialogTitle className="text-lg font-black" style={{ color: "#ffffff" }}>¿Canjear por un {elegida.pct}% de descuento?</DialogTitle>
              <DialogDescription className="text-sm leading-relaxed text-[#b4b4c2]">
                Se descuentan <strong className="text-white">{elegida.cost.toLocaleString("es-VE")} tickets</strong> y te quedarán {(p.tickets - elegida.cost).toLocaleString("es-VE")}. Un canje no se puede deshacer.
              </DialogDescription>
              <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row">
                <button type="button" onClick={cerrar} disabled={p.canjeando}
                  className="min-h-[44px] flex-1 rounded-full border border-white/15 text-sm font-bold text-white transition-colors hover:border-white/40 disabled:opacity-50">
                  Cancelar
                </button>
                <button type="button" onClick={confirmar} disabled={p.canjeando} autoFocus
                  className="min-h-[44px] flex-1 rounded-full bg-[#e5007d] text-sm font-bold text-white transition-colors hover:bg-[#c4006b] disabled:opacity-60">
                  {p.canjeando ? "Canjeando…" : "Sí, canjear"}
                </button>
              </div>
            </>
          )}
          {elegida && nuevo && (
            <>
              <DialogTitle className="text-lg font-black" style={{ color: "#ffffff" }}>Tu código del {elegida.pct}%</DialogTitle>
              <DialogDescription className="text-sm leading-relaxed text-[#b4b4c2]">
                Úsalo una vez al pagar en la tienda, en <strong className="text-white">Tarjeta de regalo / Cupón</strong>. También queda guardado aquí.
              </DialogDescription>
              <p className="mt-1 rounded-xl border border-dashed border-[#e5007d]/60 bg-black/30 px-4 py-4 text-center font-mono text-xl font-black tracking-wider text-[#ff5fb0] break-all" aria-live="polite">{nuevo}</p>
              <BotonCopiar texto={nuevo} grande />
              <button type="button" onClick={cerrar} className="min-h-[44px] w-full rounded-full text-sm font-semibold text-[#b4b4c2] hover:text-white">Listo</button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
