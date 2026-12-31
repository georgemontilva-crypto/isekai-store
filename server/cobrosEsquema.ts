import { sql } from "drizzle-orm";
import type { Ejecutor } from "./conexion";
import { DE_SIEMPRE, NUEVAS, PROBLEMAS_DE_CONTROL, problemasDeEsquema } from "./cobrosReglas";
import { getDb } from "./db";
import { CobrosCerrados } from "./errores";
import { mueveDinero } from "./mantenimiento";

/**
 * ¿Se puede mover dinero ahora? Solo si la base está exactamente como cobros.ts la
 * necesita Y una persona abrió los cobros. Ante cualquier duda, cerrado.
 *
 * Este archivo solo lee. Las tablas las crea una persona con scripts/cobros/1-tablas.sql:
 * la web no crea, no cambia y no repara nada. Se comprueba en CADA escritura, no una vez
 * al arrancar: así vale igual para todos los procesos y nota lo que cambie después.
 */
type Fila = Record<string, any>;
const filas = (r: unknown): Fila[] => ((r as [Fila[]])?.[0] ?? []) as Fila[];
const ESQUEMA = problemasDeEsquema({ ...DE_SIEMPRE, ...NUEVAS });

export type EstadoCobros = { estado: "abiertos" | "cerrados" | "sin_preparar"; /** Nombres de tablas y columnas, nunca datos */ problemas: string[] };

/** Compara la base con lo que se necesita. No escribe nada */
export async function revisarCobros(ex: Ejecutor): Promise<EstadoCobros> {
  const problemas = filas(await ex.execute(sql.raw(ESQUEMA))).map(x => String(x.problema));
  if (problemas.length) return { estado: "sin_preparar", problemas };
  const [c] = filas(await ex.execute(sql.raw(`SELECT (${PROBLEMAS_DE_CONTROL}) AS mal, (SELECT cobros FROM comisionesControl WHERE id = 1) AS cobros`)));
  if (c?.mal == null || Number(c.mal) !== 0) return { estado: "sin_preparar", problemas: ["la fila de control no es coherente"] };
  return { estado: c.cobros === "abiertos" ? "abiertos" : "cerrados", problemas };
}

/** ¿Esta versión tiene los cobros en pausa? Va en el código (mantenimiento.ts): ni la base ni el entorno la levantan */
export const enPausa = () => mueveDinero("orders.verifyPayment");

let ultimoAviso = "", reciente: { r: EstadoCobros; hasta: number } | null = null;
export async function estadoCobros(): Promise<EstadoCobros> {
  let r: EstadoCobros;
  try {
    const db = await getDb();
    r = db ? await revisarCobros(db) : { estado: "sin_preparar", problemas: ["sin conexión a la base"] };
  } catch { r = { estado: "sin_preparar", problemas: ["no se pudo comprobar la base"] }; }
  // Todo lo que pregunta «¿abiertos?» pasa por aquí: en pausa la respuesta nunca es sí
  if (r.estado === "abiertos" && enPausa()) r = { estado: "cerrados", problemas: [] };
  // Al registro, solo cuando cambia: nombres de tablas y columnas, sin datos
  const aviso = `${enPausa() ? "en pausa · " : ""}${r.estado}${r.problemas.length ? `: ${r.problemas.slice(0, 6).join("; ")}` : ""}`;
  if (aviso !== ultimoAviso) { ultimoAviso = aviso; (r.estado === "sin_preparar" ? console.error : console.log)(`[Cobros] ${aviso}`); }
  reciente = { r, hasta: Date.now() + 10_000 };
  return r;
}
/** Para mostrar algo en una página pública: vale lo de hace unos segundos. Para cobrar, nunca: eso usa exigirCobros */
export const estadoReciente = async () => (reciente && reciente.hasta > Date.now() ? reciente.r : estadoCobros());

/** Deja pasar solo con la base comprobada y los cobros abiertos */
export async function exigirCobros() {
  const { estado } = await estadoCobros();
  if (estado !== "abiertos") throw new CobrosCerrados(estado);
}
