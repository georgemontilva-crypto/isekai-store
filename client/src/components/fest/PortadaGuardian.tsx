import { useEffect, useRef, useState } from "react";
import { BRASAS_ATRAS, BRASAS_DELANTE, CINTAS, DESTELLOS_ATRAS, DESTELLOS_DELANTE } from "./magiaGuardian";
import MotasDoradas from "./MotasDoradas";

/**
 * La ilustración de la portada pública, en capas independientes:
 *
 *   1. el portal (fondo)          el que menos se mueve; al bajar se queda un poco atrás
 *   2. la magia de atrás          sombra, aura, cintas, brasas y motas; ritmo intermedio
 *   3. el Guardián (recorte)      al bajar se adelanta un poco: está más cerca
 *   4. la magia de adelante       luz en los bordes, la cinta que cruza, brasas y motas; la más cercana
 *   5. el velo                    da contraste al texto, que va encima y no se mueve
 *
 * La magia es decorativa: sin clics y oculta a los lectores de pantalla. La de adelante
 * nunca pasa sobre la máscara. Sus trazos y medidas están en magiaGuardian.ts.
 *
 * Todo es `transform` y `opacity`. No hay bucle fijo: se pide un cuadro solo mientras
 * algo se está moviendo. El vaivén en reposo es una animación de CSS de pocos píxeles. Con «menos movimiento» o ahorro de datos queda quieta; en
 * pantallas táctiles no hay puntero que seguir y salen menos brasas, y en un equipo que va
 * justo el aura y las cintas quedan fijas. Fuera de la vista o con la pestaña oculta, la magia se pausa. Si una imagen no carga, las demás capas siguen.
 * Su piel está en styles/guardian.css.
 */

/**
 * Recorrido máximo desde el reposo, en px y en cada eje, sumando puntero, scroll y vaivén:
 * el fondo, de 4 a 12; el Guardián, de 12 a 24. En pantallas chicas, el mínimo.
 * El fondo sobra un 1,5 % por cada borde, así que nunca llega a destaparlos.
 */
export const recorrido = (ancho: number, alto: number) => ({
  fondo: Math.min(12, Math.max(4, Math.min(ancho, alto) * 0.013)),
  figura: Math.min(24, Math.max(12, ancho * 0.0167)),
});
/** Lo que pone el vaivén de CSS (pk-g-vaiven en home-magia.css); se descuenta de lo anterior */
const VAIVEN = { fondo: 1.5, figura: 2.5 } as const;
/** Cuánto se corre cada capa: con el puntero, y al bajar (hacia abajo se queda atrás; hacia arriba se adelanta) */
const RITMO = {
  fondo: { de: "fondo", puntero: 1, baja: 1 },
  magia: { de: "figura", puntero: 0.7, baja: -0.3 },
  figura: { de: "figura", puntero: 1, baja: -1 },
  frente: { de: "figura", puntero: 1.2, baja: -1.2 },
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
    let raf = 0, visible = true, antes = 0;
    const meta = { x: 0, y: 0, s: 0 }, va = { x: 0, y: 0, s: 0 };
    const pagina = el.closest<HTMLElement>(".pk-guardian");

    const cuadro = (t: number) => {
      raf = 0;
      // Según el tiempo, no según los cuadros: igual de suave a 60 que a 120 Hz
      const dt = antes ? Math.min(0.1, (t - antes) / 1000) : 1 / 60;
      antes = t;
      const sigue = (porSegundo: number) => 1 - Math.exp(-porSegundo * dt);
      // Puntero y scroll se siguen con retraso, para que el movimiento sea suave; al llegar, se deja de pedir cuadros
      const alto = hero.clientHeight, max = recorrido(window.innerWidth, alto);
      meta.s = Math.min(1, Math.max(0, window.scrollY / (alto * 0.9)));
      va.x += (meta.x - va.x) * sigue(5);
      va.y += (meta.y - va.y) * sigue(5);
      va.s += (meta.s - va.s) * sigue(9);
      const llego = Math.abs(meta.x - va.x) + Math.abs(meta.y - va.y) + Math.abs(meta.s - va.s) < 0.004;
      if (llego) { va.x = meta.x; va.y = meta.y; va.s = meta.s; }
      for (const c of CAPAS) {
        const d = capas.current[c], r = RITMO[c], px = max[r.de] - VAIVEN[r.de];
        if (!d) continue;
        const tope = Math.max(r.puntero, Math.abs(r.baja));
        const y = Math.min(tope, Math.max(-tope, va.s * r.baja - va.y * r.puntero * 0.5));
        d.style.transform = `translate3d(${(-va.x * r.puntero * px).toFixed(2)}px, ${(y * px).toFixed(2)}px, 0)`;
      }
      if (llego) antes = 0; else pedir();
    };
    const pedir = () => { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(cuadro); };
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
      raf = antes = 0;
    };
    const armar = () => {
      parar();
      const quieta = calma.matches || ahorro;
      el.dataset.magia = quieta ? "no" : "si";
      if (pagina) { pagina.dataset.magia = el.dataset.magia; pagina.dataset.ahorro = ahorro ? "si" : "no"; }   // el resto del home sigue la misma decisión
      if (quieta) { for (const c of CAPAS) capas.current[c]?.style.removeProperty("transform"); return; }
      window.addEventListener("scroll", alBajar, { passive: true });
      if (fino.matches) {
        hero.addEventListener("pointermove", alMover, { passive: true });
        hero.addEventListener("pointerleave", alSalir);
      } else { meta.x = meta.y = va.x = va.y = 0; }
      va.s = Math.min(1, window.scrollY / (hero.clientHeight * 0.9));   // si se entra a media página, sin recorrido de arranque
      pedir();
    };
    const ojo = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      el.dataset.vista = visible ? "si" : "no";
      if (visible && el.dataset.magia === "si") pedir();
    });
    const alOcultar = () => {
      if (pagina) pagina.dataset.pestana = document.hidden ? "no" : "si";
      if (document.hidden) { cancelAnimationFrame(raf); raf = antes = 0; } else if (el.dataset.magia === "si") pedir();
    };
    armar();
    document.addEventListener("visibilitychange", alOcultar);
    ojo.observe(hero);
    calma.addEventListener("change", armar);
    fino.addEventListener("change", armar);
    return () => { parar(); ojo.disconnect(); document.removeEventListener("visibilitychange", alOcultar); calma.removeEventListener("change", armar); fino.removeEventListener("change", armar); };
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
        if (mitad > 22 && !document.hidden) {
          el.dataset.nivel = "ligero";
          const pagina = el.closest<HTMLElement>(".pk-guardian");
          if (pagina) pagina.dataset.nivel = "ligero";
        }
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
        <MotasDoradas donde="atras" />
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
            <MotasDoradas donde="delante" />
          </div>
        </div>
      )}
      <span className="pk-hero-velo" aria-hidden="true" />
    </div>
  );
}
