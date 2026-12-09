import { useEffect, useRef, useState } from "react";

/**
 * Lo común de la app del Level Pass: rangos, nombres, colores y tipos.
 *
 * Los umbrales son los mismos del servidor (server/levelPass.ts → RANGOS):
 * si cambian allá, cambian aquí.
 */

export const RANGOS = [
  { rango: "E", desde: 0 },
  { rango: "D", desde: 60 },
  { rango: "C", desde: 140 },
  { rango: "B", desde: 240 },
  { rango: "A", desde: 360 },
  { rango: "S", desde: 500 },
] as const;

/** Cada rango tiene su color: sube de frío a cálido, y S es el único rojo */
export const COLOR_RANGO: Record<string, string> = {
  E: "#9a94ad",
  D: "#4ade80",
  C: "#38bdf8",
  B: "#a78bfa",
  A: "#fbbf24",
  S: "#fb7185",
};

export const NOMBRE_RANGO: Record<string, string> = {
  E: "Despertado", D: "Explorador", C: "Cazador", B: "Élite", A: "Élite superior", S: "El Despertado",
};

export const colorDe = (rango?: string | null) => COLOR_RANGO[rango ?? "E"] ?? COLOR_RANGO.E;

export function rangoDeXp(xp: number) {
  let r = "E";
  for (const x of RANGOS) if (xp >= x.desde) r = x.rango;
  return r;
}

export function siguienteDeXp(xp: number) {
  const prox = RANGOS.find(r => xp < r.desde);
  if (!prox) return null;
  const act = [...RANGOS].reverse().find(r => xp >= r.desde) ?? RANGOS[0];
  const tramo = prox.desde - act.desde;
  return { rango: prox.rango, faltan: prox.desde - xp, progreso: tramo > 0 ? Math.round(((xp - act.desde) / tramo) * 100) : 100 };
}

export type Mision = { id: number; name: string; description?: string | null; xp: number; ubicacion?: string | null; completada: boolean; veces: number; tope: number };
export type EstadoPase = {
  codigo: string;
  nombre: string;
  xpTotal: number;
  rango: string;
  siguiente: { rango: string; faltan: number; progreso: number } | null;
  esRangoS: boolean;
  actividades: Mision[];
  historial: { actividad: string; xp: number; fecha: string | Date }[];
};
export type Boleto = {
  codigo: string; token: string; anulado: boolean; nombre: string; tipo: string; dias: number;
  color: string | null; esVip: boolean; evento: string; inicio: string | Date; fin: string | Date; lugar: string | null;
  ingresos: number; xpTotal: number; rango: string; pasActivo: boolean; pasado: boolean;
};
export type Orden = { clave: string; tipo: string; cantidad: number; monto: number; metodo: string; estado: "pendiente" | "rechazado"; fecha: string | Date };

export type SeccionPass = "inicio" | "boletos" | "misiones" | "marcas" | "historial";

/** Las fechas del evento se guardan a medianoche UTC: se muestran en UTC para no correr un día */
export const fechaEvento = (d: string | Date, opciones: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" }) =>
  new Date(d).toLocaleDateString("es-VE", { timeZone: "UTC", ...opciones });
export function rangoDeFechas(inicio: string | Date, fin: string | Date) {
  const a = new Date(inicio), b = new Date(fin);
  const largo = fechaEvento(fin, { day: "numeric", month: "long", year: "numeric" });
  if (a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10)) return largo;
  // Mismo mes: «9 y 10 de diciembre de 2026»
  if (a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()) return `${a.getUTCDate()} y ${largo}`;
  return `${fechaEvento(inicio, { day: "numeric", month: "long" })} y ${largo}`;
}

/** Número que sube de a poco hasta el valor (se nota cuando gana EXP) */
export function Contador({ valor }: { valor: number }) {
  const [visto, setVisto] = useState(valor);
  const previo = useRef(valor);
  useEffect(() => {
    const desde = previo.current;
    previo.current = valor;
    if (desde === valor) { setVisto(valor); return; }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setVisto(valor); return; }
    const inicio = performance.now();
    let raf = 0;
    const paso = (t: number) => {
      const k = Math.min(1, (t - inicio) / 900);
      setVisto(Math.round(desde + (valor - desde) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(paso);
    };
    raf = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(raf);
  }, [valor]);
  return <>{visto.toLocaleString("es-VE")}</>;
}

/** Sello del rango con un anillo que marca el avance hacia el siguiente */
export function SelloRango({ rango, progreso, tamano = 150 }: { rango: string; progreso: number; tamano?: number }) {
  const color = colorDe(rango);
  const R = 62, C = 2 * Math.PI * R;
  return (
    <div className="relative shrink-0" style={{ width: tamano, height: tamano }} role="img" aria-label={`Rango ${rango}, ${Math.round(progreso)}% hacia el siguiente`}>
      <svg viewBox="0 0 150 150" className="absolute inset-0 -rotate-90" aria-hidden>
        <defs>
          <linearGradient id={`anillo-${rango}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="55%" stopColor={color} />
            <stop offset="100%" stopColor="#e5007d" />
          </linearGradient>
        </defs>
        <circle cx="75" cy="75" r={R} fill="none" stroke="rgba(237,233,255,0.08)" strokeWidth="6" />
        <circle cx="75" cy="75" r={R} fill="none" stroke={`url(#anillo-${rango})`} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(100, Math.max(0, progreso)) / 100)}
          style={{ transition: "stroke-dashoffset 1.1s cubic-bezier(.16,1,.3,1)" }} />
      </svg>
      <div className="absolute inset-[16%] flex items-center justify-center rounded-full"
        style={{ background: `radial-gradient(circle at 50% 32%, color-mix(in srgb, ${color} 26%, transparent), var(--pt-hundido) 72%)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 35%, transparent), 0 0 40px -8px ${color}` }}>
        <span className="pt-cifra" style={{ color, fontSize: tamano * 0.37, fontStretch: "112%" }}>{rango}</span>
      </div>
    </div>
  );
}
