import { useEffect, useRef, type ReactNode } from "react";
import { ChevronRight, X, type LucideIcon } from "lucide-react";

/**
 * Piezas visuales de la navegación del panel: contador, filas de pendientes,
 * barra de abajo y hoja. Solo dibujan lo que reciben: ni consultan datos, ni
 * deciden permisos, ni conocen las secciones (todo eso vive en PanelAdmin).
 */

/**
 * Qué tan de fiar es un número de pendientes.
 *   cargando  todavía no llega   ·   ok  recién consultado
 *   viejo     hay un número, pero la última consulta falló
 *   no        no se pudo consultar: nunca se dibuja como cero
 */
export type Fiable = "cargando" | "ok" | "viejo" | "no";
export type Cuenta = { n: number; estado: Fiable };

export const juntar = (l: Fiable[]): Fiable =>
  l.includes("no") ? "no" : l.includes("viejo") ? "viejo" : l.includes("cargando") ? "cargando" : "ok";
const tope = (n: number) => (n > 99 ? "99+" : String(n));

/** Número de pendientes. Sin dato fiable enseña «…» o «?», jamás un cero ni un hueco */
export function Contador({ n, estado = "ok" }: { n?: number; estado?: Fiable }) {
  const v = n ?? 0;
  if (v === 0 && estado === "ok") return null;
  const [ve, oye] = v > 0
    ? [estado === "no" && v <= 99 ? `${v}+` : tope(v), estado === "ok" ? `${v} por atender` : estado === "no" ? `al menos ${v} por atender; falta información` : estado === "viejo" ? `${v} por atender, sin actualizar` : `${v} por atender, consultando`]
    : estado === "cargando" ? ["…", "consultando pendientes"] : ["?", "pendientes no disponibles"];
  return <span className={`pa-n${v > 0 ? "" : " pa-n--duda"}`}><span aria-hidden="true">{ve}</span><span className="pa-oculto"> ({oye})</span></span>;
}

export type FilaPendiente = { n: number; titulo: string; detalle: string; ir: () => void };
/** Cada fila lleva a donde se resuelve; aquí no se aprueba ni se paga nada */
export function FilasPendientes({ filas, detalle = true }: { filas: FilaPendiente[]; detalle?: boolean }) {
  return (
    <ul className="pa-filas">
      {filas.map(f => (
        <li key={f.titulo}>
          <button type="button" onClick={f.ir}>
            <span className="pa-filas__n">{tope(f.n)}</span>
            <span className="pa-filas__texto"><strong>{f.titulo}</strong>{detalle && <small>{f.detalle}</small>}</span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export type BotonBarra = { id: string; texto: string; Icono: LucideIcon; cuenta?: Cuenta; aqui?: boolean; abierta?: boolean; alTocar: (origen: HTMLElement) => void };
/** Teléfono: siempre los mismos cuatro botones, en el mismo sitio, en todo el panel */
export function BarraInferior({ botones }: { botones: BotonBarra[] }) {
  return (
    <nav className="pa-barra" aria-label="Navegación del panel" data-pa-capa>
      {botones.map(b => (
        <button key={b.id} type="button" data-pa-barra={b.id} className={b.abierta || b.aqui ? "is-on" : undefined}
          aria-current={b.aqui ? (b.id === "inicio" ? "page" : "true") : undefined}
          aria-haspopup={b.abierta === undefined ? undefined : "dialog"} aria-expanded={b.abierta}
          onClick={e => b.alTocar(e.currentTarget)}>
          <span className="pa-barra__ico"><b.Icono size={22} aria-hidden="true" />{b.cuenta && <Contador {...b.cuenta} />}</span>
          <span>{b.texto}</span>
        </button>
      ))}
    </nav>
  );
}

const ENFOCABLES = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])";
/**
 * Hoja sobre la barra de abajo (teléfono) o cajón a la derecha (computadora).
 * Lo de detrás sigue montado: un formulario a medias no se pierde. El foco
 * entra al título y Tab da la vuelta entre la hoja y la barra, que sigue activa.
 */
export function Hoja({ titulo, lead, alCerrar, children }: { titulo: string; lead?: ReactNode; alCerrar: () => void; children: ReactNode }) {
  const cabeza = useRef<HTMLHeadingElement>(null);
  const cerrar = useRef(alCerrar);
  cerrar.current = alCerrar;
  useEffect(() => { cabeza.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); cerrar.current(); return; }
      if (e.key !== "Tab") return;
      const todo = Array.from(document.querySelectorAll("[data-pa-capa]")).flatMap(c => Array.from(c.querySelectorAll<HTMLElement>(ENFOCABLES))).filter(x => x.getClientRects().length > 0);
      if (todo.length === 0) return;
      const i = todo.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); todo[todo.length - 1].focus(); }
      else if (!e.shiftKey && i === todo.length - 1) { e.preventDefault(); todo[0].focus(); }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);
  return (
    <div className="pa-hoja" onClick={e => { if (e.target === e.currentTarget) alCerrar(); }}>
      <div className="pa-hoja__caja" role="dialog" aria-labelledby="pa-hoja-titulo" data-pa-capa>
        <div className="pa-hoja__cabeza">
          <h2 id="pa-hoja-titulo" ref={cabeza} tabIndex={-1}>{titulo}</h2>
          <button type="button" onClick={alCerrar} aria-label="Cerrar"><X size={22} aria-hidden="true" /></button>
        </div>
        {lead && <p className="pa-hoja__lead">{lead}</p>}
        {children}
      </div>
    </div>
  );
}
