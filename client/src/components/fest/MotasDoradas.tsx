/**
 * Motas doradas: polvo del portal suspendido en el aire. Decorativas, sin clics y ocultas a los lectores de pantalla.
 *
 * Están puestas donde no hay nada que leer: en la portada, lejos del texto y de la máscara; en las secciones, en el
 * margen que sobra a los lados (pantallas anchas) y en la franja vacía con que termina cada una. Solo cambian
 * `transform` y `opacity`. Se pausan fuera de la vista o con la pestaña oculta, y con «menos movimiento», ahorro de
 * datos o un equipo que va justo quedan quietas (lo marca PortadaGuardian en .pk-guardian). Estilos: home-magia.css.
 */
/** izquierda %, arriba %, tamaño (×1,5 px), duración s, adelanto s, deriva px. Las siete primeras son las del teléfono */
const ATRAS = [
  [7, 15, 5, 13, 2, 8], [91, 13, 4, 16, 9, -7], [20, 10, 3, 12, 5, 6], [84, 24, 5, 15, 11, -9], [1.8, 32, 4, 14, 7, 5], [96, 33, 4, 17, 3, -6], [72, 9, 3, 13, 8, 6],
  [46, 14, 4, 16, 12, 9], [52, 40, 5, 14, 4, 8], [48, 64, 4, 17, 10, 10], [93, 52, 5, 15, 6, -8], [30, 12, 3, 13, 1, 7], [56, 82, 5, 16, 13, 8], [97, 70, 4, 14, 2, -7], [14, 86, 4, 15, 8, 8], [38, 88, 5, 17, 5, 9],
  [43, 30, 3, 13, 9, 7], [50, 18, 5, 16, 2, -8], [95, 20, 5, 14, 12, -7], [61, 90, 4, 15, 4, 8],
] as const;
/** Sobre el recorte del Guardián, en % de su marco: a los lados de la máscara y sobre la túnica */
const DELANTE = [[24, 34, 4, 14, 3, 7], [72, 40, 5, 16, 8, -8], [12, 50, 4, 13, 6, 6], [88, 30, 3, 15, 11, -6], [40, 56, 4, 17, 1, 7], [62, 66, 5, 14, 9, -7]] as const;
/** Franja de abajo de una sección: izquierda %, px desde el borde */
const FRANJA = [[9, 8, 4, 14, 2, 7], [34, 14, 3, 16, 9, -6], [63, 6, 4, 13, 5, 6], [88, 12, 3, 17, 12, -7]] as const;
/** Márgenes laterales: fracción del margen (negativa, a la derecha), arriba % */
const MARGEN = [[0.3, 14, 5, 15, 3, 7], [-0.55, 24, 4, 17, 8, -6], [0.62, 42, 3, 14, 11, 6], [-0.25, 56, 5, 16, 1, -7], [0.2, 72, 4, 13, 6, 6], [-0.7, 84, 4, 15, 13, -6]] as const;

type Mota = readonly [number, number, number, number, number, number];
const estilo = ([, , t, dur, ya, dx]: Mota, sitio: React.CSSProperties) =>
  ({ ...sitio, width: t * 1.5, height: t * 1.5, animationDuration: `${dur}s`, animationDelay: `-${ya}s`, "--m-dx": `${dx}px` }) as React.CSSProperties;

export default function MotasDoradas({ donde }: { donde: "atras" | "delante" | "seccion" }) {
  if (donde === "seccion") return (
    <span className="pk-motas pk-motas-seccion" aria-hidden="true">
      {FRANJA.map((m, i) => <i key={`f${i}`} className="pk-mota" style={estilo(m, { left: `${m[0]}%`, bottom: m[1] })} />)}
      {MARGEN.map((m, i) => <i key={`m${i}`} className="pk-mota pk-mota-margen" style={estilo(m, { [m[0] > 0 ? "left" : "right"]: `calc((100% - 1136px) / 2 * ${Math.abs(m[0])})`, top: `${m[1]}%` })} />)}
    </span>
  );
  return (
    <span className={`pk-motas pk-motas-${donde}`} aria-hidden="true">
      {(donde === "atras" ? ATRAS : DELANTE).map((m, i) => <i key={i} className="pk-mota" style={estilo(m, { left: `${m[0]}%`, top: `${m[1]}%` })} />)}
    </span>
  );
}
