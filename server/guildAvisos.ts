import { eq, sql } from "drizzle-orm";
import { getDb } from "./db";
import { cosplayApplications, cosplayers, users } from "../drizzle/schema";
import { sendEmail } from "./_core/notification";
import { io } from "./_core/socket";
import { enviarPushAUsuarios } from "./push";
import { appActiva, direccionDeApp } from "./_core/apps";

/**
 * Avisos al cosplayer cuando el equipo decide algo suyo: una entrega
 * aprobada o rechazada, un retiro pagado o devuelto.
 *
 * Cada aviso sale por los tres caminos que tenga: correo, notificación push
 * (si activó las notificaciones en su teléfono) y el aviso en vivo si tiene
 * el portal abierto. Ninguno es obligatorio: si uno falla, la decisión del
 * equipo igual queda guardada.
 */

/** Columnas nuevas del Guild; se crean solas al arrancar */
export async function asegurarColumnasGuild() {
  const db = await getDb();
  if (!db) return;
  try {
    const [f] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cosplaySubmissions'`) as unknown as [{ c: string }[]];
    const hay = new Set((f ?? []).map(x => x.c));
    if (hay.size > 0 && !hay.has("rejectionReason")) {
      await db.execute(sql`ALTER TABLE cosplaySubmissions ADD COLUMN rejectionReason text NULL`);
      console.log("[Guild] columna creada: cosplaySubmissions.rejectionReason");
    }
  } catch (e) {
    console.error("[Guild] No se pudo preparar la columna del motivo de rechazo:", e);
  }
}

/** Texto del equipo dentro de un correo: nunca como HTML */
export function escaparHtml(v: string): string {
  return v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** Enlace a una sección del portal: en el Guild si ya responde, si no en la web */
export function enlaceGuild(seccion: "actividades" | "billetera" | "inicio"): string {
  const ancla = seccion === "inicio" ? "" : `#${seccion}`;
  return appActiva("guild") ? `${direccionDeApp("guild")}/${ancla}` : `https://www.isekaiworld.co/cosplay/dashboard${ancla}`;
}

export type AvisoGuild = {
  asunto: string;
  /** Cuerpo del correo en HTML (ya escapado donde haga falta) */
  html: string;
  /** Una línea: vista previa del correo y texto de la notificación */
  resumen: string;
  /** Título corto de la notificación push */
  titulo: string;
  seccion: "actividades" | "billetera" | "inicio";
};

async function correoDelCosplayer(cosplayerId: number): Promise<{ userId: number | null; email: string | null; nombre: string } | null> {
  const db = await getDb();
  if (!db) return null;
  const [c] = await db.select({ userId: cosplayers.userId, nombre: cosplayers.artisticName, applicationId: cosplayers.applicationId })
    .from(cosplayers).where(eq(cosplayers.id, cosplayerId)).limit(1);
  if (!c) return null;
  let email: string | null = null;
  if (c.userId) {
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, c.userId)).limit(1);
    email = u?.email ?? null;
  }
  // Sin cuenta o sin correo en la cuenta: el de su solicitud
  if (!email && c.applicationId) {
    const [s] = await db.select({ email: cosplayApplications.email }).from(cosplayApplications).where(eq(cosplayApplications.id, c.applicationId)).limit(1);
    email = s?.email ?? null;
  }
  return { userId: c.userId ?? null, email, nombre: c.nombre };
}

/** Envía el aviso por correo, push y en vivo. Nunca lanza error. */
export async function avisarCosplayer(cosplayerId: number, armar: (nombre: string) => AvisoGuild): Promise<void> {
  try {
    const quien = await correoDelCosplayer(cosplayerId);
    if (!quien) return;
    const a = armar(escaparHtml(quien.nombre));
    const enlace = enlaceGuild(a.seccion);
    const tareas: Promise<unknown>[] = [];
    if (quien.email) {
      tareas.push(sendEmail(quien.email, a.asunto, `${a.html}
        <div style="text-align:center"><a href="${enlace}" class="btn">Abrir mi portal →</a></div>`, a.resumen));
    }
    if (quien.userId) {
      tareas.push(enviarPushAUsuarios([quien.userId], {
        titulo: a.titulo,
        cuerpo: a.resumen,
        // Sirve en las dos casas: en la web abre el portal y en el Guild lleva a su inicio
        url: `/cosplay/dashboard${a.seccion === "inicio" ? "" : `#${a.seccion}`}`,
        etiqueta: `guild-${a.seccion}`,
      }));
      try { io.to(`user:${quien.userId}`).emit("notification:new"); } catch { /* sin socket */ }
    }
    await Promise.allSettled(tareas);
  } catch (e) {
    console.warn("[Guild] No se pudo avisar al cosplayer:", e);
  }
}

const dinero = (v: number | string) => `$${Number(v).toFixed(2)}`;

// ── Los avisos ───────────────────────────────────────────────────────────────

export function avisoEntregaAprobada(d: { mision: string; fase: number; fases: number; tickets: number; base: number; multiplicador: number; nivel: string; balance: number }) {
  const mision = escaparHtml(d.mision);
  return (nombre: string): AvisoGuild => ({
    asunto: "🎫 ¡Misión aprobada! Tickets acreditados",
    titulo: "Misión aprobada",
    resumen: `+${d.tickets} tickets por «${d.mision}»`,
    seccion: "billetera",
    html: `
      <h1>¡Tu misión fue aprobada!</h1>
      <p>Hola <strong>${nombre}</strong>, el equipo de Isekai World aprobó tu entrega de <strong>${mision}</strong>${d.fases > 1 ? ` y con ella completaste las ${d.fases} fases` : ""}.</p>
      <div class="order-box">
        <p><strong>Tickets acreditados:</strong> <span class="highlight">${d.tickets} tickets</span></p>
        <p><strong>Cálculo:</strong> ${d.base} puntos × ${d.multiplicador} (nivel ${escaparHtml(d.nivel)})</p>
        <p><strong>Tu balance:</strong> ${d.balance} tickets</p>
      </div>
      <p>Puedes canjearlos por descuentos desde tu portal.</p>`,
  });
}

export function avisoFaseAprobada(d: { mision: string; fase: number; fases: number; aprobadas: number }) {
  const mision = escaparHtml(d.mision);
  const faltan = Math.max(0, d.fases - d.aprobadas);
  return (nombre: string): AvisoGuild => ({
    asunto: `✅ Fase ${d.fase} aprobada · ${d.mision}`,
    titulo: `Fase ${d.fase} aprobada`,
    resumen: faltan === 1 ? `Te falta 1 fase de «${d.mision}» para cobrar la misión` : `Te faltan ${faltan} fases de «${d.mision}» para cobrar la misión`,
    seccion: "actividades",
    html: `
      <h1>Fase ${d.fase} aprobada</h1>
      <p>Hola <strong>${nombre}</strong>, el equipo aprobó tu entrega de la fase ${d.fase} de <strong>${mision}</strong>.</p>
      <div class="order-box">
        <p><strong>Fases aprobadas:</strong> ${d.aprobadas} de ${d.fases}</p>
        <p>Los tickets de la misión se acreditan completos cuando se aprueba la última fase.</p>
      </div>`,
  });
}

export function avisoFueraDePlazo(d: { mision: string }) {
  const mision = escaparHtml(d.mision);
  return (nombre: string): AvisoGuild => ({
    asunto: `Misión aprobada fuera de plazo · ${d.mision}`,
    titulo: "Misión fuera de plazo",
    resumen: `«${d.mision}» se aprobó, pero no todas las fases llegaron a tiempo: no suma tickets`,
    seccion: "actividades",
    html: `
      <h1>Tu misión se aprobó, pero fuera de plazo</h1>
      <p>Hola <strong>${nombre}</strong>, el equipo revisó tu entrega de <strong>${mision}</strong>.</p>
      <div class="order-box">
        <p>No todas las fases se entregaron antes de la fecha límite, así que esta misión no suma tickets.</p>
      </div>
      <p>Revisa las misiones abiertas en tu portal: siempre hay nuevas.</p>`,
  });
}

export function avisoEntregaRechazada(d: { mision: string; fase: number; fases: number; motivo: string | null }) {
  const mision = escaparHtml(d.mision);
  const motivo = d.motivo ? escaparHtml(d.motivo) : null;
  return (nombre: string): AvisoGuild => ({
    asunto: `Tu entrega necesita cambios · ${d.mision}`,
    titulo: "Entrega rechazada",
    resumen: d.motivo ? `«${d.mision}»: ${d.motivo}` : `Revisa tu entrega de «${d.mision}» y vuelve a enviarla`,
    seccion: "actividades",
    html: `
      <h1>Tu entrega necesita cambios</h1>
      <p>Hola <strong>${nombre}</strong>, el equipo revisó tu entrega de <strong>${mision}</strong>${d.fases > 1 ? ` (fase ${d.fase} de ${d.fases})` : ""} y no la pudo aprobar.</p>
      <div class="order-box">
        <p><strong>Motivo:</strong> ${motivo ?? "El equipo no indicó un motivo. Escríbenos si tienes dudas."}</p>
      </div>
      <p>Puedes corregirla y volver a enviarla desde la sección Actividades de tu portal.</p>`,
  });
}

export function avisoRetiroPagado(d: { monto: number | string; metodo: string | null; nota: string | null }) {
  const nota = d.nota ? escaparHtml(d.nota) : null;
  return (nombre: string): AvisoGuild => ({
    asunto: `💸 Te pagamos ${dinero(d.monto)}`,
    titulo: "Retiro pagado",
    resumen: `Tu retiro de ${dinero(d.monto)} ya fue pagado${d.metodo ? ` por ${d.metodo}` : ""}`,
    seccion: "billetera",
    html: `
      <h1>Tu retiro fue pagado</h1>
      <p>Hola <strong>${nombre}</strong>, el equipo de Isekai World ya te envió el pago.</p>
      <div class="order-box">
        <p><strong>Monto:</strong> <span class="highlight">${dinero(d.monto)}</span></p>
        ${d.metodo ? `<p><strong>Método:</strong> ${escaparHtml(d.metodo)}</p>` : ""}
        ${nota ? `<p><strong>Nota del equipo:</strong> ${nota}</p>` : ""}
      </div>
      <p>Si no lo ves reflejado en unas horas, respóndenos y lo revisamos.</p>`,
  });
}

export function avisoRetiroRechazado(d: { monto: number | string; nota: string | null }) {
  const nota = d.nota ? escaparHtml(d.nota) : null;
  return (nombre: string): AvisoGuild => ({
    asunto: `Tu retiro de ${dinero(d.monto)} no se pudo pagar`,
    titulo: "Retiro devuelto",
    resumen: `${dinero(d.monto)} volvieron a tu saldo${d.nota ? `: ${d.nota}` : ""}`,
    seccion: "billetera",
    html: `
      <h1>Tu retiro no se pudo pagar</h1>
      <p>Hola <strong>${nombre}</strong>, el equipo no pudo completar tu retiro de <strong>${dinero(d.monto)}</strong>. El dinero volvió completo a tu saldo.</p>
      <div class="order-box">
        <p><strong>Motivo:</strong> ${nota ?? "El equipo no indicó un motivo. Escríbenos si tienes dudas."}</p>
      </div>
      <p>Revisa tus datos de pago y vuelve a pedirlo desde tu billetera.</p>`,
  });
}
