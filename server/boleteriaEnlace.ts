import crypto from "crypto";
import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { claveDeLimite } from "./_core/ip";

/**
 * Conexión con la app de Boletería (repositorio boleteriaisekai).
 *
 * La Boletería pregunta cada minuto qué stands están pagados y esta web
 * contesta. Es de solo lectura: desde aquí no se crean cuentas, cupos ni
 * boletos. Allá, un administrador aprueba el acceso de cada tienda.
 *
 * Cada pregunta viene firmada (Ed25519). Aquí solo se guarda la clave PÚBLICA
 * de la Boletería (BOLETERIA_PUBLIC_KEY), que no es un secreto: sirve para
 * comprobar la firma, no para hacerla. Sin esa variable, la conexión está apagada.
 */
const RUTA = "/api/boleteria/stands";
const ASUNTO = "isekai-boleteria/stands/v1";
/** Diferencia de reloj aceptada: una pregunta copiada deja de servir a los 5 minutos */
const MARGEN_MS = 5 * 60_000;

export const boleteriaConectada = () => !!process.env.BOLETERIA_PUBLIC_KEY;

export function firmaValida(clavePublica: string, hora: unknown, firma: unknown, ahora = Date.now()): boolean {
  if (typeof hora !== "string" || typeof firma !== "string" || !/^\d{13}$/.test(hora) || !/^[A-Za-z0-9_-]{86}$/.test(firma)) return false;
  if (Math.abs(ahora - Number(hora)) > MARGEN_MS) return false;
  try {
    const clave = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: clavePublica.trim() }, format: "jwk" });
    return crypto.verify(null, Buffer.from(`${ASUNTO}\n${hora}`), clave, Buffer.from(firma, "base64url"));
  } catch { return false; }
}

type Fila = { id: number; numero: string; tipo: string; negocio: string; contacto: string; email: string | null; estado: string };
/**
 * Lo mínimo: de un stand pagado, lo que hace falta para dar el acceso; de los
 * demás, solo que no están pagados. Nunca montos, teléfonos, RIF ni cédulas.
 */
export function respuestaStands(filas: Fila[]) {
  return {
    v: 1 as const,
    stands: filas.map(f => f.estado === "pagado"
      ? { id: Number(f.id), paid: true as const, stand: f.numero, plan: f.tipo, business: f.negocio, contact: f.contacto, email: f.email || null }
      : { id: Number(f.id), paid: false as const }),
  };
}

export function registerBoleteriaEnlace(app: Express) {
  app.get(RUTA, rateLimit({ keyGenerator: claveDeLimite, windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false }), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    const clave = process.env.BOLETERIA_PUBLIC_KEY;
    if (!clave) { res.status(503).json({ error: "apagada" }); return; }
    if (!firmaValida(clave, req.headers["x-boleteria-time"], req.headers["x-boleteria-signature"])) { res.status(401).json({ error: "firma" }); return; }
    try {
      const db = await getDb();
      if (!db) throw new Error("base de datos no disponible");
      // Solo reservas con algún pago confirmado: las solicitudes sin pagar no salen de aquí
      const r = await db.execute(sql`SELECT r.id, r.tipo, r.negocio, r.contacto, r.email, r.estado, s.numero
        FROM festStandReservas r JOIN festStands s ON s.id = r.standId WHERE r.confirmadaEn IS NOT NULL ORDER BY r.id LIMIT 500`);
      res.json(respuestaStands(((r as any)?.[0] ?? []) as Fila[]));
    } catch (e: any) {
      console.error("[Boletería] stands:", e?.message ?? e);
      res.status(500).json({ error: "interno" });
    }
  });
}
