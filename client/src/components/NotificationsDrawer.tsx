import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";
import { X, ShoppingBag, Mail, User, BellOff, ChevronRight } from "lucide-react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";

type Props = {
  open: boolean;
  onClose: () => void;
};

/**
 * Avisos leídos en otra pestaña o ventana del panel: se avisa por este canal
 * para que su campana se ponga al día sin esperar al refresco periódico.
 */
const CANAL_AVISOS = "isekai-admin-avisos";
export function avisarOtrasPestanas() {
  try { const c = new BroadcastChannel(CANAL_AVISOS); c.postMessage("leido"); c.close(); } catch { /* navegador sin BroadcastChannel */ }
}
export function useAvisosDeOtrasPestanas() {
  const utils = trpc.useUtils();
  useEffect(() => {
    let c: BroadcastChannel | null = null;
    try {
      c = new BroadcastChannel(CANAL_AVISOS);
      c.onmessage = () => { void utils.notifications.unreadCount.invalidate(); void utils.notifications.getAll.invalidate(); };
    } catch { /* sin BroadcastChannel: queda el refresco al volver a la pestaña */ }
    return () => c?.close();
  }, [utils]);
}

/**
 * Marca como leído UN aviso: el que se abrió. Abrir la campana no marca nada.
 * Cada llamada lleva su propia promesa (mutateAsync) y suelta su id al terminar,
 * pase lo que pase, aunque en medio se marque otro aviso. El número baja solo
 * cuando el servidor confirma; si falla, el aviso sigue sin leer, se dice una
 * vez por aviso y se puede volver a intentar. Dos toques al mismo aviso mientras
 * va el primero hacen una sola llamada, aunque la campana se haya cerrado y abierto. Devuelve si quedó marcado.
 */
export const AVISO_NO_MARCADO = "No se pudo marcar el aviso como leído. Sigue en la campana; inténtalo de nuevo.";
// Los avisos que se están marcando, para toda la página: la campana se cierra (y se desmonta) al abrir un
// aviso, y al volver a abrirla esa llamada sigue en curso. Así un segundo toque no hace otra
const avisosEnCurso = new Set<number>();
export function useMarcarAvisoLeido() {
  const utils = trpc.useUtils();
  const { mutateAsync } = trpc.notifications.markRead.useMutation();
  return useCallback(async (id: number): Promise<boolean> => {
    if (avisosEnCurso.has(id)) return false;
    avisosEnCurso.add(id);
    try {
      await mutateAsync({ id });
      void utils.notifications.unreadCount.invalidate();
      void utils.notifications.getAll.invalidate();
      avisarOtrasPestanas();
      return true;
    } catch {
      toast.error(AVISO_NO_MARCADO, { id: `aviso-no-marcado-${id}` }); // el mismo aviso no se apila
      return false;
    } finally {
      avisosEnCurso.delete(id);
    }
  }, [mutateAsync, utils]);
}

function relativeTime(date: Date | string): string {
  const ms = Date.now() - new Date(date).getTime();
  const secs = Math.floor(ms / 1000);
  if (secs < 60) return "hace un momento";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `hace ${hours}h`;
  const days = Math.floor(hours / 24);
  return `hace ${days}d`;
}

const typeIcon: Record<string, React.ReactNode> = {
  new_order: <ShoppingBag className="w-4 h-4 text-primary" />,
  new_subscriber: <Mail className="w-4 h-4 text-blue-500" />,
  new_user: <User className="w-4 h-4 text-green-500" />,
};

/** A qué sección del panel lleva cada tipo de notificación */
const typeDestino: Record<string, { tab: string; label: string; sub?: string }> = {
  new_order:      { tab: "orders",      label: "Ver el pedido" },
  new_subscriber: { tab: "subscribers", label: "Ver suscriptores" },
  new_user:       { tab: "users",       label: "Ver usuarios" },
};

/**
 * Destino de una notificación concreta.
 *
 * Algunos avisos reutilizan un tipo genérico —las solicitudes del Guild llegan
 * como "new_subscriber"— así que el tipo solo no basta: hay que mirar también
 * el título para mandarlas a su sección real.
 */
function destinoDe(n: { type: string; title?: string | null; body: string }) {
  const titulo = n.title ?? "";
  if (/solicitud de encargo/i.test(titulo)) {
    return { tab: "quotes", label: "Ponerle precio" };
  }
  if (n.type === "new_subscriber" && /solicitud cosplay guild/i.test(titulo)) {
    return { tab: "cosplay", sub: "applications", label: "Ver la solicitud" };
  }
  if (n.type === "new_user" && /https?:\/\//.test(n.body)) {
    return { tab: "cosplay", sub: "evaluations", label: "Revisar entrega" };
  }
  if (n.type === "new_user" && /comentó en el blog/i.test(titulo)) {
    return { tab: "blog", sub: "comments", label: "Moderar comentario" };
  }
  return typeDestino[n.type];
}

/** A dónde lleva abrir un aviso (la pestaña, y el pedido si el aviso trae su número) */
function direccionDeAviso(n: { type: string; title?: string | null; body: string }): string | null {
  const destino = destinoDe(n);
  if (!destino) return null;
  const params = new URLSearchParams({ tab: destino.tab });
  if (destino.sub) params.set("sub", destino.sub);
  if (n.type === "new_order" && destino.tab === "orders") {
    // El cuerpo del aviso trae el número de orden (ej. "ISK-1234-ABCD")
    const orden = n.body.match(/[A-Z]{2,4}-[A-Z0-9-]+/i)?.[0];
    if (orden) params.set("orden", orden);
  }
  return `/admin?${params.toString()}`;
}

/**
 * El aviso que abrió la notificación del teléfono (?aviso=id). Se pide ese id y nada más,
 * con el mismo permiso que la campana; se muestra entero, y solo cuando ya está en pantalla
 * y la página se ve se marca leído ese aviso. Si no existe, falla o no llega a verse, no se
 * marca nada. Un aviso ya leído no se vuelve a marcar.
 */
export function AvisoDelEnlace({ id, onCerrar, onPresentado }: { id: number; onCerrar: () => void; onPresentado: () => void }) {
  const consulta = trpc.notifications.getAll.useQuery({ id }, { retry: false, refetchOnWindowFocus: false });
  const marcar = useMarcarAvisoLeido();
  const [, navigate] = useLocation();
  const titulo = useId(), texto = useId();
  const caja = useRef<HTMLDivElement>(null);
  const encabezado = useRef<HTMLHeadingElement>(null);
  const n = consulta.data?.[0];
  const noExiste = consulta.isSuccess && !n;
  const [marca, setMarca] = useState<"" | "marcando" | "leido" | "fallo">("");
  const intentado = useRef(false);

  const reintentar = async (aid: number) => { setMarca("marcando"); setMarca((await marcar(aid)) ? "leido" : "fallo"); };

  // Presentado = el aviso ya se pintó y la página está a la vista. Antes de eso no se marca
  useEffect(() => {
    if (!n) return;
    onPresentado();
    encabezado.current?.focus({ preventScroll: true });
    if (n.read || intentado.current) return;
    const intentar = () => {
      if (document.visibilityState !== "visible" || intentado.current) return;
      intentado.current = true;
      void reintentar(n.id);
    };
    const cuadro = requestAnimationFrame(() => requestAnimationFrame(intentar));
    document.addEventListener("visibilitychange", intentar);
    return () => { cancelAnimationFrame(cuadro); document.removeEventListener("visibilitychange", intentar); };
  }, [n?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (noExiste) onPresentado(); }, [noExiste]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape cierra; Tab no se sale de la ventana; al cerrar, el foco vuelve a la campana
  useEffect(() => {
    const teclas = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onCerrar(); return; }
      if (e.key !== "Tab" || !caja.current) return;
      const f = Array.from(caja.current.querySelectorAll<HTMLElement>("button:not([disabled]), [tabindex='0']"));
      if (!f.length) return;
      const [primero, ultimo] = [f[0], f[f.length - 1]];
      if (e.shiftKey && (document.activeElement === primero || !caja.current.contains(document.activeElement))) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
    };
    document.addEventListener("keydown", teclas);
    caja.current?.focus({ preventScroll: true });
    return () => { document.removeEventListener("keydown", teclas); document.querySelector<HTMLElement>(".pa-campana")?.focus({ preventScroll: true }); };
  }, [onCerrar]);

  const ir = n ? direccionDeAviso(n) : null;
  const boton = "px-3 py-2 rounded-lg text-sm font-semibold border border-border hover:bg-muted/70 transition-colors";
  return (
    <div className="fixed inset-0 z-[999] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div ref={caja} role="dialog" aria-modal="true" aria-labelledby={titulo} aria-describedby={n ? texto : undefined} tabIndex={-1} style={{ outline: "none", maxWidth: "28rem", maxHeight: "85vh" }}
        className="aviso-enlace w-full overflow-y-auto bg-background border border-border rounded-2xl shadow-2xl p-5">
        {consulta.isLoading && <p role="status" className="text-sm text-muted-foreground" id={titulo}>Abriendo el aviso…</p>}
        {consulta.isError && (<>
          <h2 id={titulo} className="font-semibold">No se pudo abrir el aviso</h2>
          <p role="alert" className="text-sm text-muted-foreground mt-1">No se marcó nada. Sigue en la campana.</p>
          <div className="mt-4 flex gap-2 justify-end"><button type="button" className={boton} onClick={() => void consulta.refetch()}>Reintentar</button><button type="button" className={boton} onClick={onCerrar}>Cerrar</button></div>
        </>)}
        {noExiste && (<>
          <h2 id={titulo} className="font-semibold">Ese aviso ya no está</h2>
          <p role="alert" className="text-sm text-muted-foreground mt-1">No se marcó nada.</p>
          <div className="mt-4 flex justify-end"><button type="button" className={boton} onClick={onCerrar}>Cerrar</button></div>
        </>)}
        {n && (<>
          <div className="flex items-start gap-3">
            <div className="mt-0.5 shrink-0 w-8 h-8 rounded-full bg-background border border-border flex items-center justify-center" aria-hidden="true">{typeIcon[n.type] ?? <ShoppingBag className="w-4 h-4" />}</div>
            <div className="min-w-0 flex-1">
              <h2 id={titulo} ref={encabezado} tabIndex={-1} style={{ outline: "none" }} className="font-semibold leading-snug">{n.title}</h2>
              <p className="text-[11px] text-muted-foreground/60 mt-0.5"><time dateTime={new Date(n.createdAt).toISOString()}>{relativeTime(n.createdAt)}</time></p>
            </div>
            <button type="button" onClick={onCerrar} className="p-1.5 rounded-lg hover:bg-accent transition-colors" aria-label="Cerrar el aviso"><X className="w-4 h-4" /></button>
          </div>
          <p id={texto} className="mt-3 text-sm" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.body}</p>
          <p role="status" className="mt-3 text-xs text-muted-foreground">
            {marca === "marcando" ? "Marcando como leído…" : marca === "leido" || (n.read && marca === "") ? "Leído" : marca === "fallo" ? "No se pudo marcar como leído; sigue en la campana." : ""}
          </p>
          <div className="mt-4 flex flex-wrap gap-2 justify-end">
            {marca === "fallo" && <button type="button" className={boton} onClick={() => void reintentar(n.id)}>Marcar como leído</button>}
            {ir && <button type="button" className={boton} onClick={() => { onCerrar(); navigate(ir); }}>{destinoDe(n)!.label}</button>}
            <button type="button" className={boton} onClick={onCerrar}>Cerrar</button>
          </div>
        </>)}
      </div>
    </div>
  );
}

export default function NotificationsDrawer({ open, onClose }: Props) {
  const { data: notifications } = trpc.notifications.getAll.useQuery(undefined, { enabled: open, refetchOnMount: "always" });
  const marcarLeido = useMarcarAvisoLeido();

  const [, navigate] = useLocation();
  const drawerRef = useRef<HTMLDivElement>(null);

  /**
   * Lleva al lugar donde ocurrió la notificación. La pestaña del panel se pasa
   * por la URL, y en el caso de un pedido se incluye su número para que el
   * panel lo abra directamente en vez de dejar al usuario buscándolo.
   */
  const irA = (n: { id: number; read: boolean; type: string; title?: string | null; body: string }) => {
    // Este aviso se abrió: se marca solo este (ninguno más)
    if (!n.read) void marcarLeido(n.id);
    const ir = direccionDeAviso(n);
    onClose();
    if (ir) navigate(ir);
  };

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="backdrop"
            className="fixed inset-0 z-[998] bg-black/30"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
          />
          <motion.div
            key="drawer"
            ref={drawerRef}
            className="fixed right-0 top-0 bottom-0 z-[999] w-80 bg-background border-l border-border shadow-2xl flex flex-col"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-4 border-b border-border shrink-0">
              <h2 className="font-semibold text-sm">Notificaciones</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={onClose}
                  className="p-1.5 rounded-lg hover:bg-accent transition-colors"
                  aria-label="Cerrar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto">
              {!notifications || notifications.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
                  <BellOff className="w-10 h-10 opacity-30" />
                  <p className="text-sm">Sin notificaciones</p>
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {notifications.map((n) => {
                    const destino = destinoDe(n);
                    return (
                    <li key={n.id} className={n.read ? "bg-background" : "bg-muted/40"}>
                      <button
                        onClick={() => irA(n)}
                        className="w-full px-4 py-3 flex items-start gap-3 text-left transition-colors hover:bg-muted/70"
                      >
                        <div className="mt-0.5 shrink-0 w-7 h-7 rounded-full bg-background border border-border flex items-center justify-center">
                          {typeIcon[n.type] ?? <ShoppingBag className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium leading-snug">{!n.read && <span className="sr-only">Sin leer: </span>}{n.title}</p>
                          <p className="text-xs text-muted-foreground mt-0.5 truncate">{n.body}</p>
                          <div className="mt-1 flex items-center gap-2">
                            <p className="text-[11px] text-muted-foreground/60">{relativeTime(n.createdAt)}</p>
                            {destino && (
                              <span className="text-[11px] font-semibold text-primary">· {destino.label}</span>
                            )}
                          </div>
                        </div>
                        <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground/50" />
                      </button>
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
