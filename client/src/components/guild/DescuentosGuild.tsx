import { useState } from "react";
import { Check, ChevronDown, Copy, ShoppingBag, Tag, Ticket } from "lucide-react";
import { toast } from "sonner";
import { Encabezado } from "@/components/portal";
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

const tarjeta = "pt-tarjeta";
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
      className={grande ? "pt-boton pt-boton--primario pt-boton--bloque pt-boton--grande" : "pt-boton pt-boton--secundario pt-boton--chico shrink-0"}
      aria-label={grande ? undefined : `Copiar el código ${texto}`}>
      {hecho ? <Check aria-hidden /> : <Copy aria-hidden />}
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
      <Encabezado eyebrow="Cosplay Guild" titulo="Descuentos" accion={
        <p className="pt-tarjeta pt-hud px-4 py-3 text-right">
          <span className="pt-eyebrow block">Tienes</span>
          <span className="pt-cifra mt-1.5 flex items-center justify-end gap-1.5 text-[22px] text-pt-magenta-texto">
            <Ticket className="h-4 w-4" aria-hidden />
            {p.tickets.toLocaleString("es-VE")}
          </span>
        </p>
      }>Cambia tus tickets por un descuento para la tienda.</Encabezado>

      {/* 1. Lo que ya tiene */}
      {disponibles.length > 0 && (
        <section aria-labelledby="desc-disponibles">
          <h3 id="desc-disponibles" className="pt-eyebrow mb-3">
            Listos para usar · {disponibles.length}
          </h3>
          <ul className="flex flex-col gap-3">
            {disponibles.map(c => (
              <li key={c.id} className="pt-tarjeta pt-tarjeta--portal flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-pt-texto">{c.discountPercent}% de descuento</p>
                  <p className="pt-cifra mt-2 truncate text-[20px] tracking-[0.06em] text-pt-magenta-texto">{c.code}</p>
                  <p className="mt-1 text-xs text-pt-tenue">Canjeado el {fecha(c.createdAt)} · sirve para una compra</p>
                </div>
                <BotonCopiar texto={c.code} />
              </li>
            ))}
          </ul>
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-pt-tenue">
            <ShoppingBag className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>Al pagar en la tienda, pégalo en <strong className="text-pt-texto">Tarjeta de regalo / Cupón</strong>. <a href={p.urlTienda} className="font-semibold text-pt-magenta-texto underline-offset-2 hover:underline">Ir a la tienda</a></span>
          </p>
        </section>
      )}

      {/* 2. Canjear */}
      <section aria-labelledby="desc-canjear">
        <h3 id="desc-canjear" className="pt-eyebrow mb-3">Canjear tickets</h3>
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {p.opciones.map(o => {
            const alcanza = p.tickets >= o.cost;
            const avance = Math.min(100, Math.round((p.tickets / o.cost) * 100));
            return (
              <li key={o.pct} className={`pt-tarjeta flex flex-col p-4 sm:p-5 ${alcanza ? "pt-hud pt-tocable" : ""}`}>
                <p className="pt-cifra text-[38px]" style={{ color: alcanza ? "var(--pt-magenta-texto)" : "var(--pt-tenue)" }}>{o.pct}%</p>
                <p className="mt-1.5 text-[13px] font-semibold text-pt-texto">{o.label}</p>
                <p className="mt-0.5 text-xs tabular-nums text-pt-tenue">{o.cost.toLocaleString("es-VE")} tickets</p>
                {!alcanza && (
                  <div className="pt-progreso mt-3" aria-hidden><span style={{ width: `${avance}%` }} /></div>
                )}
                <button type="button" disabled={!alcanza || p.canjeando} onClick={() => setElegida(o)}
                  className={`pt-boton pt-boton--bloque mt-auto ${alcanza ? "pt-boton--secundario" : "pt-boton--secundario"}`}
                  style={{ marginTop: alcanza ? 16 : 12, ...(alcanza ? { borderColor: "var(--pt-magenta-texto)", color: "var(--pt-texto)" } : {}) }}>
                  {alcanza ? "Canjear" : `Faltan ${(o.cost - p.tickets).toLocaleString("es-VE")}`}
                </button>
              </li>
            );
          })}
        </ul>
        {disponibles.length === 0 && (
          <p className="mt-3 text-xs leading-relaxed text-pt-tenue">
            Cada descuento te da un código para una compra en la tienda. Ganas tickets con las actividades y con las ventas de tu código.
          </p>
        )}
      </section>

      {/* 3. Usados, plegados */}
      {usados.length > 0 && (
        <section className={`${tarjeta} overflow-hidden`}>
          <button type="button" onClick={() => setVerUsados(v => !v)} aria-expanded={verUsados}
            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 text-left text-sm font-semibold text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-5">
            <span className="flex items-center gap-2"><Tag className="h-4 w-4" aria-hidden /> Ya usados · {usados.length}</span>
            <ChevronDown className={`h-4 w-4 transition-transform ${verUsados ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {verUsados && (
            <ul className="divide-y divide-pt-linea border-t border-pt-linea">
              {usados.map(c => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-sm text-pt-tenue line-through decoration-pt-linea-fuerte">{c.code}</span>
                    <span className="block text-xs text-pt-tenue">{c.discountPercent}% · usado {c.usedAt ? `el ${fecha(c.usedAt)}` : ""}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Confirmar canje y mostrar el código nuevo */}
      <Dialog open={!!elegida} onOpenChange={abierto => { if (!abierto) cerrar(); }}>
        <DialogContent className="pt-dialogo max-w-sm" showCloseButton={!p.canjeando}>
          {elegida && !nuevo && (
            <>
              <DialogTitle className="pt-titulo text-[20px]">¿Canjear por un {elegida.pct}% de descuento?</DialogTitle>
              <DialogDescription className="text-sm leading-relaxed text-pt-texto-2">
                Se descuentan <strong className="text-pt-texto">{elegida.cost.toLocaleString("es-VE")} tickets</strong> y te quedarán {(p.tickets - elegida.cost).toLocaleString("es-VE")}. Un canje no se puede deshacer.
              </DialogDescription>
              <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row">
                <button type="button" onClick={cerrar} disabled={p.canjeando} className="pt-boton pt-boton--secundario flex-1">
                  Cancelar
                </button>
                <button type="button" onClick={confirmar} disabled={p.canjeando} autoFocus className="pt-boton pt-boton--primario flex-1">
                  {p.canjeando ? "Canjeando…" : "Sí, canjear"}
                </button>
              </div>
            </>
          )}
          {elegida && nuevo && (
            <>
              <DialogTitle className="pt-titulo text-[20px]">Tu código del {elegida.pct}%</DialogTitle>
              <DialogDescription className="text-sm leading-relaxed text-pt-texto-2">
                Úsalo una vez al pagar en la tienda, en <strong className="text-pt-texto">Tarjeta de regalo / Cupón</strong>. También queda guardado aquí.
              </DialogDescription>
              <p className="pt-cifra mt-1 break-all rounded-pt border border-dashed border-pt-magenta/60 bg-pt-hundido px-4 py-4 text-center text-[22px] tracking-[0.06em] text-pt-magenta-texto" aria-live="polite">{nuevo}</p>
              <BotonCopiar texto={nuevo} grande />
              <button type="button" onClick={cerrar} className="pt-boton pt-boton--fantasma pt-boton--bloque">Listo</button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
