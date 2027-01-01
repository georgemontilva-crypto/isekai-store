/**
 * Los trazos de la magia del Guardián. Las medidas son las de su recorte (1199×1312),
 * así las cintas nacen en la mano alzada y llegan a la palma abierta en cualquier tamaño.
 * La máscara ocupa x 548–725, y 93–278: ningún trazo de adelante pasa por ahí.
 */
type Punto = readonly [number, number];

/** Trazo afilado en las dos puntas que sigue una curva suave por los puntos dados */
function hebra(puntos: readonly Punto[], grosor: number): string {
  const en = (i: number) => puntos[Math.max(0, Math.min(puntos.length - 1, i))];
  const centro: [number, number][] = [];
  const pasos = 12;
  for (let i = 0; i < puntos.length - 1; i++) for (let k = 0; k < pasos + (i === puntos.length - 2 ? 1 : 0); k++) {
    const t = k / pasos, [a, b, c, d] = [en(i - 1), en(i), en(i + 1), en(i + 2)];
    const eje = (n: 0 | 1) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3);
    centro.push([eje(0), eje(1)]);
  }
  const ida: string[] = [], vuelta: string[] = [];
  centro.forEach(([x, y], i) => {
    const [x0, y0] = centro[Math.max(0, i - 1)], [x1, y1] = centro[Math.min(centro.length - 1, i + 1)];
    const largo = Math.hypot(x1 - x0, y1 - y0) || 1, g = (grosor / 2) * Math.sin((Math.PI * i) / (centro.length - 1)) ** 0.9;
    const dx = (-(y1 - y0) / largo) * g, dy = ((x1 - x0) / largo) * g;
    ida.push(`${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}`);
    vuelta.unshift(`${(x - dx).toFixed(1)} ${(y - dy).toFixed(1)}`);
  });
  return `M${ida.join("L")}L${vuelta.join("L")}Z`;
}

/** Cintas. `caja` es el recuadro que ocupan (x, y, ancho, alto): así la capa que se anima es solo de ese tamaño */
export const CINTAS = {
  atras: [
    { id: "llama", caja: [20, -150, 310, 710], d: [
      hebra([[165, 520], [95, 380], [205, 270], [120, 130], [215, -10], [170, -110]], 20),
      hebra([[150, 500], [190, 390], [90, 290], [190, 160], [105, 30]], 10),
      hebra([[175, 470], [255, 350], [215, 230], [290, 110]], 7),
      hebra([[140, 480], [60, 340], [130, 210], [60, 80]], 5),
      hebra([[170, 500], [135, 360], [235, 250], [165, 110], [250, 0]], 4),
    ] },
    { id: "vuelo", caja: [80, -100, 1210, 570], d: [
      hebra([[120, 430], [250, 300], [420, 210], [640, 190], [880, 250], [1080, 210], [1190, 60], [1150, -60]], 17),
      hebra([[150, 400], [330, 210], [560, 90], [800, 130], [1010, 270], [1210, 230]], 8),
      hebra([[130, 420], [270, 285], [450, 180], [660, 160], [890, 215], [1060, 170], [1150, 40]], 5),
      hebra([[980, 330], [1120, 300], [1230, 180], [1210, 50]], 8),
      hebra([[940, 300], [1090, 260], [1170, 130], [1260, 90]], 4),
    ] },
  ],
  delante: [
    { id: "cruce", caja: [-100, 440, 1250, 440], d: [
      hebra([[-60, 600], [70, 735], [290, 815], [530, 815], [750, 785], [920, 735], [1050, 640], [1110, 480]], 15),
      hebra([[-30, 660], [130, 790], [360, 842], [600, 825], [820, 775], [980, 690]], 7),
      hebra([[-50, 560], [90, 700], [310, 785], [540, 792], [770, 755], [950, 680], [1080, 540]], 4),
    ] },
    { id: "palma", caja: [820, 250, 410, 550], d: [
      hebra([[860, 760], [980, 720], [1090, 650], [1160, 530], [1120, 410], [1185, 290]], 10),
      hebra([[900, 740], [985, 650], [940, 540], [1000, 440]], 6),
      hebra([[930, 740], [1030, 640], [1010, 520], [1080, 400], [1050, 300]], 4),
    ] },
  ],
} as const;

/** Brasas del fondo, sobre toda la portada: izquierda %, arriba %, tamaño px, duración s, adelanto s, deriva px. Las siete primeras son las del teléfono; nacen donde la figura no las tapa */
export const BRASAS_ATRAS = [
  [12, 50, 8, 11, 2, 22], [92, 40, 8, 13, 7, -18], [30, 34, 6, 12, 5, 16], [80, 30, 6, 14, 10, -20], [5, 62, 9, 15, 3, 18], [96, 58, 7, 12, 8, -14], [66, 20, 6, 13, 1, 14],
  [46, 78, 9, 13, 12, 20], [51, 52, 8, 11, 4, 18], [43, 60, 7, 14, 6, 24], [56, 36, 8, 12, 9, 16], [96, 74, 9, 13, 11, -18], [84, 34, 6, 12, 6, 14], [48, 90, 10, 15, 14, 12], [98, 46, 8, 14, 3, -22], [60, 24, 6, 13, 8, 18],
] as const;
/** Brasas de adelante, sobre el recorte y a los lados de la máscara. Las cuatro primeras son las del teléfono */
export const BRASAS_DELANTE = [
  [17, 66, 9, 9, 1, 14], [86, 72, 11, 11, 5, -16], [31, 82, 7, 10, 7, -12], [75, 60, 7, 12, 3, 12],
  [7, 84, 12, 12, 9, 18], [94, 58, 9, 10, 2, 12], [24, 58, 6, 11, 4, -14], [80, 86, 8, 13, 10, -10], [37, 74, 6, 12, 6, -10], [90, 88, 7, 11, 8, 14],
] as const;
/** Destellos de cuatro puntas: izquierda %, arriba %, tamaño px, duración s, adelanto s */
export const DESTELLOS_ATRAS = [[12.5, 20, 34, 5.5, 0], [4, 27, 17, 4.5, 2], [22, 22, 20, 6.5, 3.5], [15, 9, 14, 5, 1.2], [93, 17, 24, 6, 2.6], [98, 8, 13, 5.2, 4]] as const;
export const DESTELLOS_DELANTE = [[80, 50, 30, 5, 1.6], [87, 43, 15, 6, 3.4], [34, 72, 16, 5.6, 0.6], [92, 52, 11, 4.6, 2.4]] as const;
