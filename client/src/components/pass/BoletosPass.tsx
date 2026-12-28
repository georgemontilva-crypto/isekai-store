import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ChevronLeft, ChevronRight, Clock, Crown, MapPin, Plus, QrCode, Sun, Ticket, X, XCircle } from "lucide-react";
import { Chip, Encabezado, Vacio } from "@/components/portal";
import { rangoDeFechas, colorDe, type Boleto, type Orden } from "./comun";

/**
 * Mis boletos: todos los que están a nombre del correo de la cuenta, cada
 * uno con su QR para la entrada (y para que el personal marque misiones).
 * Arriba, las compras en línea que aún esperan la confirmación del pago.
 */

const PAPEL = "#f7f5fb", TINTA = "#0b0a10", GRIS = "#57526a";

/** El QR lleva la misma dirección que el del correo: lo lee el portero y el personal */
export const urlDelQR = (token: string) => `https://www.isekaiworld.co/vender/${token}`;

function estadoDe(b: Boleto): { texto: string; tono: "exito" | "error" | "cian" | undefined } {
  if (b.anulado) return { texto: "Anulado", tono: "error" };
  if (b.pasado) return { texto: "Evento terminado", tono: undefined };
  if (b.ingresos > 0) return { texto: b.dias > 1 ? `Entró ${b.ingresos} de ${b.dias} días` : "Ya entró", tono: "cian" };
  return { texto: "Válido", tono: "exito" };
}

/** Un boleto como objeto: franja de color del tipo, muescas y talón con el código */
function TarjetaBoleto({ b, alMostrar }: { b: Boleto; alMostrar: () => void }) {
  const estado = estadoDe(b);
  const color = b.color || "var(--pt-magenta)";
  const apagado = b.anulado || b.pasado;
  return (
    <li className={`pt-tarjeta overflow-hidden ${apagado ? "opacity-70" : ""}`}>
      <div className="h-1.5" style={{ background: apagado ? "var(--pt-linea-fuerte)" : color }} aria-hidden />
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="pt-eyebrow">{b.evento}</p>
            <h3 className="pt-titulo mt-1.5 flex items-center gap-2 text-[20px]">
              {b.esVip && <Crown className="h-4 w-4 shrink-0 text-pt-oro" aria-label="VIP" />}
              <span className="min-w-0" style={{ overflowWrap: "anywhere" }}>{b.tipo}</span>
            </h3>
          </div>
          <Chip tono={estado.tono}>{estado.texto}</Chip>
        </div>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-pt-texto-2">
          <span>{rangoDeFechas(b.inicio, b.fin)}</span>
          {b.lugar && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-pt-tenue" aria-hidden />{b.lugar}</span>}
        </p>
        <p className="mt-3 text-[13px] text-pt-tenue">A nombre de <strong className="font-semibold text-pt-texto">{b.nombre || "—"}</strong></p>
      </div>
      {/* Talón */}
      <div className="relative flex items-center justify-between gap-3 border-t-2 border-dashed border-pt-linea bg-pt-fondo-2/70 px-5 py-4">
        <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-pt-fondo" aria-hidden />
        <span className="absolute -right-3 -top-3 h-6 w-6 rounded-full bg-pt-fondo" aria-hidden />
        <div className="min-w-0">
          <p className="pt-eyebrow">Código</p>
          <p className="pt-cifra mt-1 truncate text-[19px] tracking-[0.1em]">{b.codigo}</p>
          {!b.anulado && <p className="mt-1 text-[12px]" style={{ color: colorDe(b.rango) }}>Rango {b.rango} · {b.xpTotal.toLocaleString("es-VE")} EXP</p>}
        </div>
        {!b.anulado && (
          <button type="button" onClick={alMostrar} className="pt-boton pt-boton--secundario shrink-0" style={apagado ? undefined : { borderColor: "var(--pt-magenta-texto)" }}>
            <QrCode aria-hidden /> Mostrar QR
          </button>
        )}
      </div>
    </li>
  );
}

/** El QR a pantalla completa, con el brillo de un papel: lo que se muestra en la puerta */
export function QRCompleto({ boletos, inicio, alCerrar }: { boletos: Boleto[]; inicio: number; alCerrar: () => void }) {
  const [i, setI] = useState(inicio);
  const [qr, setQr] = useState("");
  const b = boletos[i];

  useEffect(() => {
    setQr("");
    if (!b) return;
    void QRCode.toDataURL(urlDelQR(b.token), { width: 640, margin: 1, errorCorrectionLevel: "M" }).then(setQr).catch(() => {});
  }, [b?.token]);

  // Pantalla encendida mientras se muestra, y Esc o flechas para moverse
  useEffect(() => {
    let candado: any = null;
    (navigator as any).wakeLock?.request?.("screen").then((c: any) => { candado = c; }).catch(() => {});
    const teclas = (e: KeyboardEvent) => {
      if (e.key === "Escape") alCerrar();
      if (e.key === "ArrowRight") setI(v => Math.min(boletos.length - 1, v + 1));
      if (e.key === "ArrowLeft") setI(v => Math.max(0, v - 1));
    };
    window.addEventListener("keydown", teclas);
    const desplazar = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", teclas); document.body.style.overflow = desplazar; try { candado?.release?.(); } catch { /* */ } };
  }, [boletos.length, alCerrar]);

  if (!b) return null;
  return (
    // Colores en línea: la capa vieja del modo oscuro convierte los fondos blancos
    // en negros, y aquí el blanco es a propósito (más luz para el lector de la puerta)
    <div className="fixed inset-0 z-[120] flex flex-col" role="dialog" aria-modal="true" aria-label={`Código QR del boleto ${b.codigo}`}
      style={{ background: PAPEL, color: TINTA, colorScheme: "light", paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="flex items-center justify-between px-4 pt-3">
        <p className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: GRIS }}><Sun className="h-4 w-4" aria-hidden /> Sube el brillo de la pantalla</p>
        <button type="button" onClick={alCerrar} className="flex h-11 w-11 items-center justify-center rounded-full" style={{ background: "rgba(11,10,16,0.07)", color: TINTA }} aria-label="Cerrar" autoFocus>
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="font-pt-display text-[11px] font-bold uppercase tracking-[0.2em]" style={{ fontStretch: "125%", color: "#c20065" }}>{b.evento}</p>
        <p className="font-pt-display mt-1.5 text-[24px] font-extrabold leading-tight" style={{ fontStretch: "112%", color: TINTA }}>{b.tipo}</p>
        <p className="mt-1 text-[14px]" style={{ color: GRIS }}>{b.nombre}</p>
        <div className="mt-6 w-full max-w-[320px] rounded-[22px] p-4" style={{ background: "#ffffff", boxShadow: "0 20px 50px -20px rgba(11,10,16,0.35), 0 0 0 1px rgba(11,10,16,0.06)" }}>
          {qr ? <img src={qr} alt={`Código QR del boleto ${b.codigo}`} className="block w-full" style={{ imageRendering: "pixelated" }} />
            : <div className="aspect-square animate-pulse rounded-xl motion-reduce:animate-none" style={{ background: "#ece9f3" }} />}
        </div>
        <p className="font-pt-display mt-5 text-[30px] font-extrabold tracking-[0.14em] tabular-nums" style={{ color: TINTA }}>{b.codigo}</p>
        <p className="mt-2 max-w-[30ch] text-[13px] leading-snug" style={{ color: GRIS }}>
          Muéstralo en la entrada{b.dias > 1 ? " (vale los dos días)" : ""} y en cada misión para sumar EXP.
        </p>
      </div>
      {boletos.length > 1 && (
        <div className="flex items-center justify-between gap-3 px-4 pb-4">
          <button type="button" onClick={() => setI(v => Math.max(0, v - 1))} disabled={i === 0}
            className="flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-30" style={{ background: "rgba(11,10,16,0.07)", color: TINTA }} aria-label="Boleto anterior">
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
          <p className="text-[13px] font-semibold" style={{ color: GRIS }} aria-live="polite">Boleto {i + 1} de {boletos.length}</p>
          <button type="button" onClick={() => setI(v => Math.min(boletos.length - 1, v + 1))} disabled={i === boletos.length - 1}
            className="flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-30" style={{ background: "rgba(11,10,16,0.07)", color: TINTA }} aria-label="Boleto siguiente">
            <ChevronRight className="h-5 w-5" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}

export default function BoletosPass({ boletos, ordenes, cargando, alMostrarQR, urlComprar }: {
  boletos: Boleto[]; ordenes: Orden[]; cargando: boolean; alMostrarQR: (codigo: string) => void;
  /** Sin dirección, no se ofrece comprar */
  urlComprar?: string;
}) {
  const vigentes = boletos.filter(b => !b.pasado && !b.anulado);
  const otros = boletos.filter(b => b.pasado || b.anulado);
  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Isekai World Fest" titulo="Mis boletos" accion={urlComprar &&
        <a href={urlComprar} className="pt-boton pt-boton--secundario pt-boton--chico"><Plus aria-hidden /> Comprar</a>
      }>Los boletos a nombre de tu correo. Muestra el QR en la entrada y en cada misión.</Encabezado>

      {ordenes.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label="Compras en línea">
          {ordenes.map(o => (
            <li key={o.clave}>
              <a href={`/boletos?orden=${o.clave}`} className={`pt-aviso ${o.estado === "rechazado" ? "pt-aviso--error" : "pt-aviso--oro"} pt-tocable items-center !py-3.5`}>
                {o.estado === "rechazado" ? <XCircle aria-hidden /> : <Clock aria-hidden />}
                <span className="min-w-0 flex-1">
                  <strong className="block text-pt-texto">{o.cantidad} × {o.tipo}</strong>
                  {o.estado === "rechazado" ? "No pudimos confirmar el pago. Toca para ver qué pasó." : "Pago en revisión. Te llegarán por correo y aparecerán aquí."}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}

      {cargando ? (
        <div className="flex flex-col gap-3">{[0, 1].map(k => <div key={k} className="pt-esqueleto h-[220px] !rounded-pt-l" />)}</div>
      ) : boletos.length === 0 ? (
        <Vacio icono={<Ticket aria-hidden />} titulo="No hay boletos a nombre de este correo"
          accion={urlComprar && <a href={urlComprar} className="pt-boton pt-boton--primario">Comprar boletos</a>}>
          Si los compraste con otro correo, sal y entra con ese. Si los compraste en una tienda, pide que registren tu correo.
        </Vacio>
      ) : (
        <>
          {vigentes.length > 0 && <ul className="flex flex-col gap-4">{vigentes.map(b => <TarjetaBoleto key={b.codigo} b={b} alMostrar={() => alMostrarQR(b.codigo)} />)}</ul>}
          {otros.length > 0 && (
            <section aria-labelledby="boletos-otros">
              <h2 id="boletos-otros" className="pt-eyebrow mb-3 mt-2">Anteriores y anulados</h2>
              <ul className="flex flex-col gap-4">{otros.map(b => <TarjetaBoleto key={b.codigo} b={b} alMostrar={() => alMostrarQR(b.codigo)} />)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
