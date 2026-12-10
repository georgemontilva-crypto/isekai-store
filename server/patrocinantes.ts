import { asc, eq, inArray, like, or, sql } from "drizzle-orm";
import { getDb, upsertSetting } from "./db";
import { patrocinantes, siteSettings } from "../drizzle/schema";

/**
 * Patrocinantes del Isekai World Fest: banners que rotan en un carrusel
 * dentro de la zona del cazador. Se cuentan las veces que se ven y que se
 * tocan, para poder mostrarle resultados a cada marca.
 */

export type Patrocinante = typeof patrocinantes.$inferSelect;

/** Columnas del perfil de marca: se crean solas al arrancar */
const COLUMNAS_PERFIL: [string, string][] = [
  ["logoUrl", "varchar(500) NULL"], ["descripcion", "text NULL"], ["categoria", "varchar(60) NULL"],
  ["beneficio", "varchar(200) NULL"], ["ubicacion", "varchar(120) NULL"],
  ["instagram", "varchar(300) NULL"], ["tiktok", "varchar(300) NULL"], ["facebook", "varchar(300) NULL"],
  ["youtube", "varchar(300) NULL"], ["x", "varchar(300) NULL"], ["whatsapp", "varchar(300) NULL"],
  ["enTienda", "tinyint(1) NOT NULL DEFAULT 0"],
];
export async function asegurarColumnasPatrocinantes() {
  const db = await getDb();
  if (!db) return;
  try {
    const [f] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'patrocinantes'`) as unknown as [{ c: string }[]];
    const hay = new Set((f ?? []).map(x => x.c));
    if (hay.size === 0) return; // la tabla aún no existe: la crea la migración
    for (const [c, tipo] of COLUMNAS_PERFIL) {
      if (!hay.has(c)) {
        await db.execute(sql.raw(`ALTER TABLE patrocinantes ADD COLUMN \`${c}\` ${tipo}`));
        console.log(`[Patrocinantes] columna creada: ${c}`);
      }
    }
    await importarAliadosTienda();
  } catch (e) {
    console.error("[Patrocinantes] No se pudieron preparar las columnas del perfil:", e);
  }
}

/**
 * Los aliados de la tienda eran una lista aparte (ajustes aliado_N_*). Ahora
 * son patrocinantes con «Mostrar en la tienda»: se pasan una sola vez. Los
 * que no estaban en el Fest entran ocultos en el Fest.
 */
export async function importarAliadosTienda() {
  const db = await getDb();
  if (!db) return;
  const filas = await db.select({ k: siteSettings.key, v: siteSettings.value }).from(siteSettings).where(or(like(siteSettings.key, "aliado\\_%"), eq(siteSettings.key, "aliados_migrados")));
  const a = new Map((filas ?? []).map(f => [f.k, (f.v ?? "").trim()]));
  if (a.get("aliados_migrados") === "true") return;
  const existentes = await db.select({ id: patrocinantes.id, nombre: patrocinantes.nombre }).from(patrocinantes);
  let pasados = 0;
  for (let n = 1; n <= 8; n++) {
    const logo = a.get(`aliado_${n}_logo`);
    if (!logo || !/^https:\/\//i.test(logo)) continue;
    const nombre = (a.get(`aliado_${n}_nombre`) || `Aliado ${n}`).slice(0, 120);
    const url = a.get(`aliado_${n}_url`) ?? "";
    const igual = existentes.find(e => e.nombre.trim().toLowerCase() === nombre.toLowerCase());
    if (igual) await db.update(patrocinantes).set({ enTienda: true } as any).where(eq(patrocinantes.id, igual.id));
    else {
      const [{ max }] = await db.select({ max: sql<number>`COALESCE(MAX(${patrocinantes.orden}), 0)` }).from(patrocinantes);
      await db.insert(patrocinantes).values({ nombre, imagenUrl: logo, logoUrl: logo, enlace: /^https:\/\//i.test(url) ? url.slice(0, 500) : null, activo: false, enTienda: true, orden: Number(max) + 1 } as any);
    }
    pasados++;
  }
  await upsertSetting("aliados_migrados", "true");
  if (pasados) console.log(`[Patrocinantes] ${pasados} aliados de la tienda pasados a patrocinantes`);
}

/** El carrusel de aliados de la tienda */
export async function aliadosTienda() {
  try {
    const db = await getDb();
    if (!db) return [];
    const lista = await db.select({ id: patrocinantes.id, nombre: patrocinantes.nombre, logoUrl: patrocinantes.logoUrl, imagenUrl: patrocinantes.imagenUrl, enlace: patrocinantes.enlace, instagram: patrocinantes.instagram })
      .from(patrocinantes).where(eq(patrocinantes.enTienda, true)).orderBy(asc(patrocinantes.orden));
    return lista.map(p => ({ id: p.id, nombre: p.nombre, logo: p.logoUrl || p.imagenUrl, enlace: p.enlace || p.instagram || null }));
  } catch { return []; }
}

/** Redes: se aceptan @usuario, usuario o el enlace, y se guardan como enlace completo */
type Red = "instagram" | "tiktok" | "facebook" | "youtube" | "x" | "whatsapp";
const BASE_RED: Record<Exclude<Red, "whatsapp">, string> = {
  instagram: "https://instagram.com/", tiktok: "https://tiktok.com/@", facebook: "https://facebook.com/",
  youtube: "https://youtube.com/@", x: "https://x.com/",
};
export function enlaceDeRed(red: Red, valor: string | null | undefined): string | null {
  const v = (valor ?? "").trim();
  if (!v) return null;
  if (red === "whatsapp") {
    if (/^https:\/\//i.test(v)) return v.slice(0, 300);
    let d = v.replace(/\D/g, "");
    if (d.length < 8) throw new Error("El WhatsApp debe tener el número completo, con código de país (58…)");
    // 0414… venezolano → 58414…
    if (d.startsWith("0")) d = `58${d.slice(1)}`;
    return `https://wa.me/${d}`;
  }
  if (/^https?:\/\//i.test(v)) {
    if (!/^https:\/\//i.test(v)) return v.replace(/^http:/i, "https:").slice(0, 300);
    return v.slice(0, 300);
  }
  const usuario = v.replace(/^@/, "").replace(/[^A-Za-z0-9._-]/g, "");
  if (!usuario) return null;
  return `${BASE_RED[red]}${usuario}`.slice(0, 300);
}

/** Público: solo los activos, con su perfil de marca */
export async function listarPublicos() {
  try {
    const db = await getDb();
    if (!db) return [];
    const lista = await db.select({
      id: patrocinantes.id, nombre: patrocinantes.nombre,
      imagenUrl: patrocinantes.imagenUrl, enlace: patrocinantes.enlace,
      logoUrl: patrocinantes.logoUrl, descripcion: patrocinantes.descripcion, categoria: patrocinantes.categoria,
      beneficio: patrocinantes.beneficio, ubicacion: patrocinantes.ubicacion,
      instagram: patrocinantes.instagram, tiktok: patrocinantes.tiktok, facebook: patrocinantes.facebook,
      youtube: patrocinantes.youtube, x: patrocinantes.x, whatsapp: patrocinantes.whatsapp,
    }).from(patrocinantes).where(eq(patrocinantes.activo, true))
      .orderBy(asc(patrocinantes.orden), asc(patrocinantes.id)).limit(60);
    // El beneficio del Level Pass: el que la marca propuso y el equipo aprobó
    // (si lo pausó, no se muestra). Si la marca nunca usó su portal, el del panel.
    const delPortal = await (await import("./marcas")).beneficiosPassPorMarca();
    return lista.map(m => (delPortal.has(m.id) ? { ...m, beneficio: delPortal.get(m.id) ?? null } : m));
  } catch {
    // Si la tabla todavía no existe (falta la migración), no se rompe la página
    return [];
  }
}

export async function listarTodos() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(patrocinantes).orderBy(asc(patrocinantes.orden), asc(patrocinantes.id));
}

export type DatosPatrocinante = {
  id?: number; nombre: string; imagenUrl: string; enlace?: string | null; activo?: boolean; enTienda?: boolean;
  logoUrl?: string | null; descripcion?: string | null; categoria?: string | null; beneficio?: string | null; ubicacion?: string | null;
  instagram?: string | null; tiktok?: string | null; facebook?: string | null; youtube?: string | null; x?: string | null; whatsapp?: string | null;
  /** Con este correo entra la marca a su portal */
  correoContacto?: string | null;
};

/**
 * Guarda un patrocinante. Solo cambia lo que llega: el panel viejo (que no
 * conoce el perfil de marca) puede ocultarlo o editarlo sin borrar sus redes.
 */
export async function guardar(d: DatosPatrocinante) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const valores: Record<string, unknown> = { nombre: d.nombre, imagenUrl: d.imagenUrl, enlace: d.enlace || null, activo: d.activo ?? true };
  const texto = (v: string | null | undefined) => (v ?? "").trim() || null;
  if (d.enTienda !== undefined) valores.enTienda = d.enTienda;
  if (d.logoUrl !== undefined) valores.logoUrl = texto(d.logoUrl);
  if (d.descripcion !== undefined) valores.descripcion = texto(d.descripcion);
  if (d.categoria !== undefined) valores.categoria = texto(d.categoria);
  if (d.beneficio !== undefined) valores.beneficio = texto(d.beneficio);
  if (d.ubicacion !== undefined) valores.ubicacion = texto(d.ubicacion);
  if (d.correoContacto !== undefined) valores.correoContacto = texto(d.correoContacto)?.toLowerCase() ?? null;
  for (const red of ["instagram", "tiktok", "facebook", "youtube", "x", "whatsapp"] as const) {
    if (d[red] !== undefined) valores[red] = enlaceDeRed(red, d[red]);
  }
  if (d.id) {
    // Editar sin decir si está activo no lo cambia (antes, editar una marca oculta la volvía a mostrar)
    if (d.activo === undefined) delete valores.activo;
    await db.update(patrocinantes).set(valores as any).where(eq(patrocinantes.id, d.id));
    return { id: d.id };
  }
  const [{ max }] = await db.select({ max: sql<number>`COALESCE(MAX(${patrocinantes.orden}), 0)` }).from(patrocinantes);
  const [r] = await db.insert(patrocinantes).values({ ...(valores as any), orden: Number(max) + 1 }).$returningId();
  return { id: r.id };
}

export async function borrar(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  await db.delete(patrocinantes).where(eq(patrocinantes.id, id));
  return { ok: true };
}

/** Guarda el orden que quedó en el panel (lista de ids de arriba a abajo) */
export async function ordenar(ids: number[]) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  for (let i = 0; i < ids.length; i++) {
    await db.update(patrocinantes).set({ orden: i + 1 }).where(eq(patrocinantes.id, ids[i]));
  }
  return { ok: true };
}

export async function reiniciarEstadisticas(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  await db.update(patrocinantes).set({ vistas: 0, clics: 0 }).where(eq(patrocinantes.id, id));
  return { ok: true };
}

/**
 * Vistas y clics. Para que nadie infle los números, cada red (IP) cuenta como
 * máximo una vista y un clic por banner cada 30 minutos.
 */
const VENTANA_MS = 30 * 60 * 1000;
const visto = new Map<string, number>();

export async function registrar(tipo: "vista" | "clic", ids: number[], ip: string) {
  const ahora = Date.now();
  if (visto.size > 50_000) {
    visto.forEach((t, k) => { if (ahora - t > VENTANA_MS) visto.delete(k); });
  }
  const validos = Array.from(new Set(ids)).slice(0, 20).filter(id => {
    const k = `${tipo}:${id}:${ip}`;
    const t = visto.get(k);
    if (t && ahora - t < VENTANA_MS) return false;
    visto.set(k, ahora);
    return true;
  });
  if (validos.length === 0) return { ok: true };
  try {
    const db = await getDb();
    if (!db) return { ok: true };
    const col = tipo === "vista" ? patrocinantes.vistas : patrocinantes.clics;
    await db.update(patrocinantes)
      .set(tipo === "vista" ? { vistas: sql`${col} + 1` } : { clics: sql`${col} + 1` })
      .where(inArray(patrocinantes.id, validos));
  } catch { /* contar es secundario: nunca debe romper nada */ }
  return { ok: true };
}
