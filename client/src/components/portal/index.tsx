import { useId, useRef, type ButtonHTMLAttributes, type AnchorHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * Piezas del sistema Portal (ver client/src/styles/sistema.css).
 *
 * Son delgadas a propósito: ponen las clases pt- y la accesibilidad (roles,
 * teclado, etiquetas y errores asociados). Cada app las usa igual, así un
 * botón o una pestaña se ven y se comportan igual en todas.
 */

// ── Botón ───────────────────────────────────────────────────────────────
type Variante = "primario" | "oro" | "secundario" | "fantasma" | "peligro";
type Tamano = "chico" | "normal" | "grande";
type BaseBoton = { variante?: Variante; tamano?: Tamano; bloque?: boolean; icono?: ReactNode; children?: ReactNode; className?: string };

const clasesBoton = ({ variante = "secundario", tamano = "normal", bloque, className }: BaseBoton) =>
  cn("pt-boton", `pt-boton--${variante}`, tamano !== "normal" && `pt-boton--${tamano}`, bloque && "pt-boton--bloque", className);

export function Boton({ variante, tamano, bloque, icono, children, className, type = "button", ...resto }: BaseBoton & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={clasesBoton({ variante, tamano, bloque, className })} {...resto}>{icono}{children}</button>;
}

export function BotonEnlace({ variante, tamano, bloque, icono, children, className, ...resto }: BaseBoton & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a className={clasesBoton({ variante, tamano, bloque, className })} {...resto}>{icono}{children}</a>;
}

// ── Tarjeta ─────────────────────────────────────────────────────────────
export function Tarjeta({ portal, hud, tocable, className, children, ...resto }: { portal?: boolean; hud?: boolean | "oro" | "cian"; tocable?: boolean } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("pt-tarjeta", portal && "pt-tarjeta--portal", hud && "pt-hud", hud === "oro" && "pt-hud--oro", hud === "cian" && "pt-hud--cian", tocable && "pt-tocable", className)} {...resto}>
      {children}
    </div>
  );
}

// ── Textos ──────────────────────────────────────────────────────────────
export const Eyebrow = ({ className, ...p }: HTMLAttributes<HTMLParagraphElement>) => <p className={cn("pt-eyebrow", className)} {...p} />;

/** Encabezado de sección: antetítulo, título y bajada */
export function Encabezado({ eyebrow, titulo, children, accion, nivel = 1, className }: { eyebrow?: ReactNode; titulo: ReactNode; children?: ReactNode; accion?: ReactNode; nivel?: 1 | 2; className?: string }) {
  const H = nivel === 1 ? "h1" : "h2";
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-3", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="pt-eyebrow mb-2">{eyebrow}</p>}
        <H className={cn("pt-titulo", nivel === 1 ? "text-[28px] sm:text-[34px]" : "text-[20px] sm:text-[22px]")}>{titulo}</H>
        {children && <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-pt-texto-2">{children}</p>}
      </div>
      {accion}
    </header>
  );
}

/** Una cifra con su rótulo (ventana de estado) */
export function Cifra({ valor, rotulo, detalle, tono, className }: { valor: ReactNode; rotulo: ReactNode; detalle?: ReactNode; tono?: "oro" | "magenta" | "exito"; className?: string }) {
  const color = tono === "oro" ? "var(--pt-oro)" : tono === "magenta" ? "var(--pt-magenta-texto)" : tono === "exito" ? "var(--pt-exito)" : "var(--pt-texto)";
  return (
    <div className={className}>
      <p className="pt-eyebrow">{rotulo}</p>
      <p className="pt-cifra mt-2 text-[26px]" style={{ color }}>{valor}</p>
      {detalle && <p className="mt-1.5 text-xs text-pt-tenue">{detalle}</p>}
    </div>
  );
}

// ── Chip ────────────────────────────────────────────────────────────────
export function Chip({ tono, icono, className, children, ...resto }: { tono?: "magenta" | "oro" | "exito" | "error" | "violeta" | "cian"; icono?: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn("pt-chip", tono && `pt-chip--${tono}`, className)} {...resto}>{icono}{children}</span>;
}

// ── Pestañas ────────────────────────────────────────────────────────────
export type Pestana<T extends string> = { id: T; etiqueta: ReactNode; n?: number; vivo?: boolean };

/** Control segmentado accesible: flechas izquierda/derecha, Inicio y Fin */
export function Pestanas<T extends string>({ pestanas, activa, alCambiar, etiqueta, idPanel, className }: { pestanas: Pestana<T>[]; activa: T; alCambiar: (id: T) => void; etiqueta: string; idPanel?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const mover = (e: KeyboardEvent) => {
    const i = pestanas.findIndex(p => p.id === activa);
    let j = i;
    if (e.key === "ArrowRight") j = (i + 1) % pestanas.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + pestanas.length) % pestanas.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = pestanas.length - 1;
    else return;
    e.preventDefault();
    alCambiar(pestanas[j].id);
    ref.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[j]?.focus();
  };
  return (
    <div ref={ref} role="tablist" aria-label={etiqueta} className={cn("pt-pestanas", className)} onKeyDown={mover}>
      {pestanas.map(p => (
        <button key={p.id} type="button" role="tab" aria-selected={p.id === activa} aria-controls={idPanel} tabIndex={p.id === activa ? 0 : -1} onClick={() => alCambiar(p.id)}>
          {p.etiqueta}
          {p.n ? <span className={cn("pt-contador", p.vivo && "pt-contador--vivo")}>{p.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

// ── Campos ──────────────────────────────────────────────────────────────
type BaseCampo = { etiqueta: ReactNode; ayuda?: ReactNode; error?: ReactNode | null; className?: string };

function Marco({ id, etiqueta, ayuda, error, className, children }: BaseCampo & { id: string; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="pt-etiqueta">{etiqueta}</label>
      {children}
      {error ? <p id={`${id}-error`} className="pt-error" role="alert">{error}</p> : ayuda ? <p id={`${id}-ayuda`} className="pt-ayuda">{ayuda}</p> : null}
    </div>
  );
}
const describe = (id: string, error: unknown, ayuda: unknown) => (error ? `${id}-error` : ayuda ? `${id}-ayuda` : undefined);

export function Campo({ etiqueta, ayuda, error, className, id: idDado, ...input }: BaseCampo & InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId(), id = idDado ?? auto;
  return <Marco id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} className={className}><input id={id} className="pt-entrada" aria-invalid={error ? true : undefined} aria-describedby={describe(id, error, ayuda)} {...input} /></Marco>;
}
export function CampoTexto({ etiqueta, ayuda, error, className, id: idDado, ...area }: BaseCampo & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const auto = useId(), id = idDado ?? auto;
  return <Marco id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} className={className}><textarea id={id} className="pt-entrada" aria-invalid={error ? true : undefined} aria-describedby={describe(id, error, ayuda)} {...area} /></Marco>;
}
export function CampoLista({ etiqueta, ayuda, error, className, id: idDado, children, ...sel }: BaseCampo & SelectHTMLAttributes<HTMLSelectElement>) {
  const auto = useId(), id = idDado ?? auto;
  return <Marco id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} className={className}><select id={id} className="pt-entrada" aria-invalid={error ? true : undefined} aria-describedby={describe(id, error, ayuda)} {...sel}>{children}</select></Marco>;
}

// ── Progreso ────────────────────────────────────────────────────────────
export function Progreso({ valor, max = 100, etiqueta, className }: { valor: number; max?: number; etiqueta: string; className?: string }) {
  const pct = Math.max(0, Math.min(100, max > 0 ? (valor / max) * 100 : 0));
  return <div className={cn("pt-progreso", className)} role="progressbar" aria-label={etiqueta} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(valor, max)}><span style={{ width: `${pct}%` }} /></div>;
}
export function Segmentos({ total, llenos, etiqueta, className }: { total: number; llenos: number; etiqueta: string; className?: string }) {
  return <div className={cn("pt-segmentos", className)} role="img" aria-label={etiqueta}>{Array.from({ length: total }, (_, i) => <span key={i} data-lleno={i < llenos} />)}</div>;
}

// ── Avisos y estados ────────────────────────────────────────────────────
export function Aviso({ tono, icono, className, children }: { tono?: "error" | "exito" | "oro"; icono?: ReactNode; className?: string; children: ReactNode }) {
  return <div className={cn("pt-aviso", tono && `pt-aviso--${tono}`, className)} role={tono === "error" ? "alert" : undefined}>{icono}<div className="min-w-0">{children}</div></div>;
}
export function Vacio({ icono, titulo, children, accion, className }: { icono?: ReactNode; titulo: ReactNode; children?: ReactNode; accion?: ReactNode; className?: string }) {
  return (
    <div className={cn("pt-tarjeta pt-vacio", className)}>
      {icono}
      <p className="mt-3 text-[15px] font-semibold text-pt-texto">{titulo}</p>
      {children && <p className="mt-1 max-w-[42ch] text-sm leading-relaxed text-pt-tenue">{children}</p>}
      {accion && <div className="mt-5">{accion}</div>}
    </div>
  );
}
export const Cargando = ({ texto = "Cargando" }: { texto?: string }) => (
  <div className="flex min-h-[50dvh] items-center justify-center"><div className="pt-giro" role="status" aria-label={texto} /></div>
);
