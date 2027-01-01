import { useEffect, useRef, useState } from "react";
import { BRASAS_ATRAS, BRASAS_DELANTE, CINTAS, DESTELLOS_ATRAS, DESTELLOS_DELANTE } from "./magiaGuardian";

/**
 * La ilustración de la portada pública, en capas independientes:
 *
 *   1. el portal (fondo)          se mueve menos con el puntero y se queda más atrás al bajar
 *   2. la magia de atrás          sombra, aura, cintas y brasas; ritmo intermedio
 *   3. el Guardián (recorte)
 *   4. la magia de adelante       luz en los bordes, la cinta que cruza y brasas; la más cercana
 *   5. el velo                    da contraste al texto, que va encima y no se mueve
 *
 * La magia es decorativa: sin clics y oculta a los lectores de pantalla. La de adelante
 * nunca pasa sobre la máscara. Sus trazos y medidas están en magiaGuardian.ts.
 *
 * Todo es `transform` y `opacity`. No hay bucle fijo: se pide un cuadro solo mientras
 * algo se está moviendo. Con «menos movimiento» o ahorro de datos queda quieta; en
 * pantallas táctiles no hay puntero que seguir y salen menos brasas, y en un equipo que va
 * justo el aura y las cintas quedan fijas. Fuera de la vista, la magia se pausa. Si una imagen no carga, las demás capas siguen.
 * Su piel está en styles/guardian.css.
 */

/** Cuánto baja cada capa por píxel de scroll, y cuánto se corre (px) con el puntero en el borde */
export const RITMO = {
  fondo: { baja: 0.3, puntero: 5 },
  magia: { baja: 0.2, puntero: 11 },
  figura: { baja: 0.1, puntero: 18 },
  frente: { baja: 0.04, puntero: 25 },
} as const;
type Capa = keyof typeof RITMO;
const CAPAS = Object.keys(RITMO) as Capa[];

function Brasas({ de }: { de: typeof BRASAS_ATRAS | typeof BRASAS_DELANTE }) {
  return <>{de.map(([x, y, t, dur, ya, dx], i) => (
    <i key={i} className="pk-g-brasa" style={{ left: `${x}%`, top: `${y}%`, width: t, height: t * 1.7, animationDuration: `${dur}s`, animationDelay: `-${ya}s`, "--g-dx": `${dx}px` } as React.CSSProperties} />
  ))}</>;
}
function Destellos({ de }: { de: typeof DESTELLOS_ATRAS | typeof DESTELLOS_DELANTE }) {
  return <>{de.map(([x, y, t, dur, ya], i) => (
    <i key={i} className="pk-g-destello" style={{ left: `${x}%`, top: `${y}%`, width: t, height: t * 1.5, animationDuration: `${dur}s`, animationDelay: `-${ya}s` }} />
  ))}</>;
}
/** Cada cinta se dibuja dos veces: el resplandor, difuminado, y el trazo nítido encima */
function Cintas({ de }: { de: (typeof CINTAS)["atras"] | (typeof CINTAS)["delante"] }) {
  return <>{de.map(({ id, caja: [x, y, ancho, alto], d }) => (
    <span key={id} className={`pk-g-cinta pk-g-cinta-${id}`} style={{ left: `${x / 11.99}%`, top: `${y / 13.12}%`, width: `${ancho / 11.99}%`, height: `${alto / 13.12}%` }}>
      {["halo", "trazo"].map(c => (
        <svg key={c} className={`pk-g-${c}`} viewBox={`${x} ${y} ${ancho} ${alto}`} focusable="false">
          <defs><linearGradient id={`pk-g-${id}-${c}`} x1="0" y1="1" x2="1" y2="0"><stop offset="0" className="pk-g-t1" /><stop offset=".5" className="pk-g-t2" /><stop offset="1" className="pk-g-t3" /></linearGradient></defs>
          {d.map((t, i) => <path key={i} d={t} fill={`url(#pk-g-${id}-${c})`} />)}
        </svg>
      ))}
    </span>
  ))}</>;
}

export default function PortadaGuardian({ fondo, figura, alt, lista }: { fondo: string; figura: string; alt: string; lista: boolean }) {
  const raiz = useRef<HTMLDivElement>(null);
  const capas = useRef<Partial<Record<Capa, HTMLDivElement | null>>>({});
  const [sinFondo, setSinFondo] = useState(false);
  const [sinFigura, setSinFigura] = useState(false);
  const silueta = { WebkitMaskImage: `url("${figura}")`, maskImage: `url("${figura}")` };

  useEffect(() => {
    const el = raiz.current;
    const hero = el?.parentElement;
    if (!el || !hero) return;
    const calma = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fino = window.matchMedia("(hover: hover) and (pointer: fine)");
    const ahorro = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    let raf = 0, visible = true;
    const meta = { x: 0, y: 0 }, va = { x: 0, y: 0 };

    const cuadro = () => {
      raf = 0;
      // El puntero se sigue con retraso; al llegar, se deja de pedir cuadros
      va.x += (meta.x - va.x) * 0.09;
      va.y += (meta.y - va.y) * 0.09;
      const llego = Math.abs(meta.x - va.x) + Math.abs(meta.y - va.y) < 0.004;
      if (llego) { va.x = meta.x; va.y = meta.y; }
      const baja = Math.min(window.scrollY, hero.clientHeight);
      for (const c of CAPAS) {
        const d = capas.current[c], r = RITMO[c];
        if (d) d.style.transform = `translate3d(${(-va.x * r.puntero).toFixed(2)}px, ${(baja * r.baja - va.y * r.puntero * 0.5).toFixed(2)}px, 0)`;
      }
      if (!llego) pedir();
    };
    const pedir = () => { if (!raf && visible) raf = requestAnimationFrame(cuadro); };
    const alBajar = () => pedir();
    const alMover = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      meta.x = (e.clientX / window.innerWidth) * 2 - 1;
      meta.y = (e.clientY / window.innerHeight) * 2 - 1;
      pedir();
    };
    const alSalir = () => { meta.x = 0; meta.y = 0; pedir(); };

    const parar = () => {
      window.removeEventListener("scroll", alBajar);
      hero.removeEventListener("pointermove", alMover);
      hero.removeEventListener("pointerleave", alSalir);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const armar = () => {
      parar();
      const quieta = calma.matches || ahorro;
      el.dataset.magia = quieta ? "no" : "si";
      if (quieta) { for (const c of CAPAS) capas.current[c]?.style.removeProperty("transform"); return; }
      window.addEventListener("scroll", alBajar, { passive: true });
      if (fino.matches) {
        hero.addEventListener("pointermove", alMover, { passive: true });
        hero.addEventListener("pointerleave", alSalir);
      } else { meta.x = meta.y = va.x = va.y = 0; }
      pedir();
    };
    const ojo = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      el.dataset.vista = visible ? "si" : "no";
      if (visible && el.dataset.magia === "si") pedir();
    });
    armar();
    ojo.observe(hero);
    calma.addEventListener("change", armar);
    fino.addEventListener("change", armar);
    return () => { parar(); ojo.disconnect(); calma.removeEventListener("change", armar); fino.removeEventListener("change", armar); };
  }, []);

  // Una sola medición, ya con todo en marcha: si el equipo no llega a unos 45 cuadros por segundo,
  // el aura y las cintas se quedan visibles pero fijas, y salen menos brasas
  useEffect(() => {
    const el = raiz.current;
    if (!el || !lista) return;
    let raf = 0;
    const espera = window.setTimeout(() => {
      if (el.dataset.magia !== "si" || el.dataset.vista !== "si") return;
      const saltos: number[] = [];
      let antes = 0;
      const mide = (t: number) => {
        if (antes) saltos.push(t - antes);
        antes = t;
        if (saltos.length < 40) { raf = requestAnimationFrame(mide); return; }
        const mitad = saltos.sort((a, b) => a - b)[20];
        if (mitad > 22 && !document.hidden) el.dataset.nivel = "ligero";
      };
      raf = requestAnimationFrame(mide);
    }, 1800);
    return () => { window.clearTimeout(espera); cancelAnimationFrame(raf); };
  }, [lista]);

  return (
    <div ref={raiz} className={`pk-hero-arte pk-g-escena ${lista ? "pk-g-lista" : ""}`} data-magia="no">
      <div ref={d => { capas.current.fondo = d; }} className="pk-g-capa pk-g-capa-fondo">
        {!sinFondo && <img src={fondo} alt="" width={1672} height={941} fetchPriority="high" decoding="async" className="pk-g-portal" onError={() => setSinFondo(true)} />}
      </div>
      <div ref={d => { capas.current.magia = d; }} className="pk-g-capa pk-g-capa-magia" aria-hidden="true">
        <Brasas de={BRASAS_ATRAS} />
        {!sinFigura && (
          <div className="pk-g-marco">
            {/* La sombra y el aura tienen la silueta del propio Guardián: su recorte sirve de máscara */}
            <span className="pk-g-silueta pk-g-sombra"><b><i style={silueta} /></b></span>
            <span className="pk-g-silueta pk-g-aura"><b><i style={silueta} /></b><b className="pk-g-filo"><i style={silueta} /></b></span>
            <Cintas de={CINTAS.atras} />
            <Destellos de={DESTELLOS_ATRAS} />
          </div>
        )}
      </div>
      <div ref={d => { capas.current.figura = d; }} className="pk-g-capa pk-g-capa-figura">
        {/* crossOrigin: las máscaras de CSS se piden así, y con el mismo modo la imagen se descarga una sola vez */}
        {!sinFigura && <div className="pk-g-marco"><img src={figura} alt={alt} width={1199} height={1312} crossOrigin="anonymous" fetchPriority="high" decoding="async" className="pk-g-figura" onError={() => setSinFigura(true)} /></div>}
      </div>
      {!sinFigura && (
        <div ref={d => { capas.current.frente = d; }} className="pk-g-capa pk-g-capa-frente" aria-hidden="true">
          <div className="pk-g-marco">
            <span className="pk-g-silueta pk-g-luz"><b><i style={silueta} /></b></span>
            <Cintas de={CINTAS.delante} />
            <Brasas de={BRASAS_DELANTE} />
            <Destellos de={DESTELLOS_DELANTE} />
          </div>
        </div>
      )}
      <span className="pk-hero-velo" aria-hidden="true" />
    </div>
  );
}
