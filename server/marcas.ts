import { createHmac, timingSafeEqual } from "crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { ENV } from "./_core/env";
import { fechaVE } from "@shared/diaEvento";

/**
 * Portal de las marcas patrocinantes (marcas.isekaiworld.co).
 *
 * Cada marca entra con el correo de contacto que el equipo le puso en el
 * panel. Desde su portal:
 *   · edita su perfil (se publica al momento: logo, banner, redes…);
 *   · PROPONE sus beneficios, uno para los asistentes del Level Pass y otro
 *     para los cosplayers del Guild. No salen hasta que el equipo los
 *     aprueba; una vez aprobados, la marca los activa o los pausa;
 *   · valida el beneficio en su stand escaneando el QR del cosplayer (o el
 *     boleto del asistente). Cada canje queda contado.
 *
 * Tablas:
 *   marcaBeneficios  una fila por marca y público ('pass' | 'guild'):
 *                    texto (aprobado, el que se ve), propuesta (pendiente),
 *                    estado de la propuesta, motivo si se rechazó y activo.
 *   marcaCanjes      cada beneficio usado: una vez por persona, marca y día.
 */

export type Publico = "pass" | "guild";
const filas = <T,>(r: unknown) => ((r as any)?.[0] ?? []) as T[];
const correoLimpio = (c: string | null | undefined) => (c ?? "").trim().toLowerCase();

export async function asegurarTablasMarcas() {
  const db = await getDb();
  if (!db) return;
  try {
    const [f] = await db.execute(sql`SELECT COLUMN_NAME AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'patrocinantes'`) as unknown as [{ c: string }[]];
    const hay = new Set((f ?? []).map(x => x.c));
    if (hay.size > 0 && !hay.has("correoContacto")) {
      await db.execute(sql`ALTER TABLE patrocinantes ADD COLUMN correoContacto varchar(320) NULL, ADD INDEX idx_patro_correo (correoContacto)`);
      console.log("[Marcas] columna creada: patrocinantes.correoContacto");
    }
    await db.execute(sql`CREATE TABLE IF NOT EXISTS marcaBeneficios (
      id int AUTO_INCREMENT PRIMARY KEY,
      patrocinanteId int NOT NULL,
      publico varchar(10) NOT NULL,
      texto varchar(200) NULL,
      propuesta varchar(200) NULL,
      estado varchar(12) NOT NULL DEFAULT 'ninguno',
      motivo varchar(300) NULL,
      activo boolean NOT NULL DEFAULT false,
      actualizadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_beneficio (patrocinanteId, publico),
      INDEX idx_beneficio_estado (estado)
    )`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS marcaCanjes (
      id int AUTO_INCREMENT PRIMARY KEY,
      patrocinanteId int NOT NULL,
      publico varchar(10) NOT NULL,
      quien varchar(40) NOT NULL,
      nombre varchar(200) NULL,
      dia date NOT NULL,
      porUserId int NULL,
      creadoEn timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_canje_dia (patrocinanteId, publico, quien, dia),
      INDEX idx_canje_marca (patrocinanteId, creadoEn)
    )`);
  } catch (e) {
    console.error("[Marcas] No se pudieron preparar las tablas:", e);
  }
}

// ── Quién es la marca ─────────────────────────────────────────────────────

/** Las marcas cuyo contacto es este correo (normalmente una) */
export async function marcasDeCorreo(email: string) {
  const db = await getDb();
  const c = correoLimpio(email);
  if (!db || !c) return [];
  return filas<{ id: number; nombre: string }>(await db.execute(sql`SELECT id, nombre FROM patrocinantes WHERE correoContacto = ${c} ORDER BY id`));
}

export async function todasLasMarcas() {
  const db = await getDb();
  if (!db) return [];
  return filas<{ id: number; nombre: string }>(await db.execute(sql`SELECT id, nombre FROM patrocinantes ORDER BY orden, id`));
}

// ── Beneficios ────────────────────────────────────────────────────────────

export type FilaBeneficio = { id: number; patrocinanteId: number; publico: Publico; texto: string | null; propuesta: string | null; estado: "ninguno" | "pendiente" | "rechazado"; motivo: string | null; activo: boolean };

async function beneficiosDe(patrocinanteId: number): Promise<Record<Publico, FilaBeneficio | null>> {
  const db = await getDb();
  const r: Record<Publico, FilaBeneficio | null> = { pass: null, guild: null };
  if (!db) return r;
  for (const f of filas<any>(await db.execute(sql`SELECT * FROM marcaBeneficios WHERE patrocinanteId = ${patrocinanteId}`))) {
    r[f.publico as Publico] = { ...f, activo: Boolean(f.activo) };
  }
  return r;
}

/** La marca propone (o cambia) su beneficio: queda pendiente hasta que el equipo lo apruebe */
export async function proponerBeneficio(patrocinanteId: number, publico: Publico, texto: string) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const t = texto.trim().replace(/\s+/g, " ");
  if (t.length < 4) throw new Error("Describe el beneficio en al menos unas palabras");
  if (t.length > 200) throw new Error("El beneficio admite hasta 200 caracteres");
  await db.execute(sql`INSERT INTO marcaBeneficios (patrocinanteId, publico, propuesta, estado, motivo)
    VALUES (${patrocinanteId}, ${publico}, ${t}, 'pendiente', NULL)
    ON DUPLICATE KEY UPDATE propuesta = VALUES(propuesta), estado = 'pendiente', motivo = NULL`);
  try {
    const [m] = filas<{ nombre: string }>(await db.execute(sql`SELECT nombre FROM patrocinantes WHERE id = ${patrocinanteId}`));
    const { insertAdminNotification } = await import("./db");
    await insertAdminNotification({
      type: "new_order",
      title: `${m?.nombre ?? "Una marca"} propone un beneficio`,
      body: `${publico === "guild" ? "Para cosplayers" : "Para asistentes"}: ${t}`,
    });
  } catch { /* avisar es secundario */ }
  return { ok: true };
}

/** La marca enciende o pausa un beneficio ya aprobado */
export async function activarBeneficio(patrocinanteId: number, publico: Publico, activo: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [res] = await db.execute(sql`UPDATE marcaBeneficios SET activo = ${activo} WHERE patrocinanteId = ${patrocinanteId} AND publico = ${publico} AND texto IS NOT NULL`) as any;
  if (!res?.affectedRows) throw new Error("Ese beneficio todavía no está aprobado");
  return { ok: true };
}

/** Equipo: propuestas por revisar */
export async function beneficiosPendientes() {
  const db = await getDb();
  if (!db) return [];
  return filas<any>(await db.execute(sql`SELECT b.id, b.publico, b.propuesta, b.texto, b.actualizadoEn, p.id AS patrocinanteId, p.nombre, p.correoContacto
    FROM marcaBeneficios b JOIN patrocinantes p ON p.id = b.patrocinanteId
    WHERE b.estado = 'pendiente' ORDER BY b.actualizadoEn`)).map(f => ({
    id: Number(f.id), publico: f.publico as Publico, propuesta: f.propuesta as string, vigente: (f.texto ?? null) as string | null,
    patrocinanteId: Number(f.patrocinanteId), marca: f.nombre as string, correo: (f.correoContacto ?? null) as string | null, fecha: f.actualizadoEn,
  }));
}

/** Equipo: aprobar. Una sola vez: solo si sigue pendiente. Queda activo al momento */
export async function aprobarBeneficio(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [res] = await db.execute(sql`UPDATE marcaBeneficios SET texto = propuesta, propuesta = NULL, estado = 'ninguno', motivo = NULL, activo = true
    WHERE id = ${id} AND estado = 'pendiente'`) as any;
  if (!res?.affectedRows) throw new Error("Esta propuesta ya fue revisada");
  void avisarMarca(id, "aprobado");
  return { ok: true };
}

export async function rechazarBeneficio(id: number, motivo: string) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [res] = await db.execute(sql`UPDATE marcaBeneficios SET estado = 'rechazado', motivo = ${motivo.trim().slice(0, 300)} WHERE id = ${id} AND estado = 'pendiente'`) as any;
  if (!res?.affectedRows) throw new Error("Esta propuesta ya fue revisada");
  void avisarMarca(id, "rechazado");
  return { ok: true };
}

const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

async function avisarMarca(beneficioId: number, como: "aprobado" | "rechazado") {
  try {
    const db = await getDb();
    if (!db) return;
    const [f] = filas<any>(await db.execute(sql`SELECT b.publico, b.texto, b.propuesta, b.motivo, p.nombre, p.correoContacto
      FROM marcaBeneficios b JOIN patrocinantes p ON p.id = b.patrocinanteId WHERE b.id = ${beneficioId}`));
    if (!f?.correoContacto) return;
    const { sendEmail } = await import("./_core/notification");
    const { enlaceDeApp } = await import("./_core/apps");
    const para = f.publico === "guild" ? "los cosplayers del Isekai Cosplay Guild" : "los asistentes del Level Pass";
    const html = como === "aprobado"
      ? `<h1>Tu beneficio fue aprobado</h1>
         <p>El beneficio de <strong>${esc(f.nombre)}</strong> para ${para} ya está publicado:</p>
         <div class="order-box"><p><strong>${esc(f.texto ?? "")}</strong></p></div>
         <p>Puedes pausarlo cuando quieras desde tu portal.</p>`
      : `<h1>Tu beneficio necesita cambios</h1>
         <p>El equipo revisó el beneficio de <strong>${esc(f.nombre)}</strong> para ${para}:</p>
         <div class="order-box"><p>${esc(f.propuesta ?? "")}</p><p><strong>Motivo:</strong> ${esc(f.motivo ?? "Sin motivo")}</p></div>
         <p>Puedes corregirlo y volver a enviarlo desde tu portal.</p>`;
    await sendEmail(f.correoContacto, como === "aprobado" ? `Beneficio aprobado · ${f.nombre}` : `Tu beneficio necesita cambios · ${f.nombre}`,
      `${html}<div style="text-align:center"><a href="${enlaceDeApp("marcas", "/#beneficios")}" class="btn">Abrir mi portal →</a></div>`);
  } catch (e) { console.warn("[Marcas] No se pudo avisar a la marca:", e); }
}

/** Invitación al portal: el correo de contacto recibe el enlace para entrar */
export async function invitarMarca(patrocinanteId: number) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [m] = filas<any>(await db.execute(sql`SELECT nombre, correoContacto FROM patrocinantes WHERE id = ${patrocinanteId}`));
  if (!m) throw new Error("No existe esa marca");
  if (!m.correoContacto) throw new Error("Primero escribe el correo de contacto de la marca");
  const { sendEmail } = await import("./_core/notification");
  const { enlaceDeApp } = await import("./_core/apps");
  const enviado = await sendEmail(m.correoContacto, `${m.nombre}: tu portal de marca en Isekai World`, `
    <h1>Bienvenidos al portal de marcas</h1>
    <p>Hola, equipo de <strong>${esc(m.nombre)}</strong>. Ya pueden administrar su presencia en el Isekai World Fest:</p>
    <div class="order-box">
      <p>· Su perfil: logo, portada, descripción y redes. Se ve en la web, el Level Pass y el Guild.</p>
      <p>· Sus beneficios para los asistentes y para los cosplayers del Guild.</p>
      <p>· Validar los beneficios en su stand y ver sus resultados.</p>
    </div>
    <p>Entren con este correo: <strong>${esc(m.correoContacto)}</strong>.</p>
    <div style="text-align:center"><a href="${enlaceDeApp("marcas", "/")}" class="btn">Entrar a mi portal →</a></div>`,
    "Administra tu marca en el Isekai World Fest");
  return { ok: true, enviado };
}

// ── Lo que ve la marca ────────────────────────────────────────────────────

export async function panelDeMarca(patrocinanteId: number) {
  const db = await getDb();
  if (!db) return null;
  const [p] = filas<any>(await db.execute(sql`SELECT * FROM patrocinantes WHERE id = ${patrocinanteId}`));
  if (!p) return null;
  const beneficios = await beneficiosDe(patrocinanteId);
  const [totales] = filas<any>(await db.execute(sql`SELECT
      SUM(publico = 'guild') AS guild, SUM(publico = 'pass') AS pass,
      SUM(dia >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)) AS semana
    FROM marcaCanjes WHERE patrocinanteId = ${patrocinanteId}`));
  const recientes = filas<any>(await db.execute(sql`SELECT publico, nombre, creadoEn FROM marcaCanjes WHERE patrocinanteId = ${patrocinanteId} ORDER BY id DESC LIMIT 25`));
  return {
    marca: {
      id: Number(p.id), nombre: p.nombre as string, imagenUrl: p.imagenUrl as string, logoUrl: p.logoUrl ?? null, enlace: p.enlace ?? null,
      descripcion: p.descripcion ?? null, categoria: p.categoria ?? null, ubicacion: p.ubicacion ?? null,
      instagram: p.instagram ?? null, tiktok: p.tiktok ?? null, facebook: p.facebook ?? null, youtube: p.youtube ?? null, x: p.x ?? null, whatsapp: p.whatsapp ?? null,
      activo: Boolean(p.activo), correoContacto: p.correoContacto ?? null,
    },
    beneficios,
    resultados: {
      vistas: Number(p.vistas ?? 0), toques: Number(p.clics ?? 0),
      canjesGuild: Number(totales?.guild ?? 0), canjesPass: Number(totales?.pass ?? 0), canjesSemana: Number(totales?.semana ?? 0),
      recientes: recientes.map(r => ({ publico: r.publico as Publico, nombre: (r.nombre ?? "") as string, fecha: r.creadoEn })),
    },
  };
}

// ── QR del cosplayer para los beneficios ──────────────────────────────────

/**
 * El QR cambia cada 30 segundos y lleva una firma: una captura vieja no
 * sirve, y nadie puede fabricar el de otro cosplayer.
 */
const VENTANA_MS = 30_000;
const firma = (cosplayerId: number, ventana: number) =>
  createHmac("sha256", `${ENV.cookieSecret}:beneficios-guild`).update(`${cosplayerId}.${ventana}`).digest("base64url").slice(0, 16);

export function qrBeneficios(cosplayerId: number, ahora = Date.now()) {
  const ventana = Math.floor(ahora / VENTANA_MS);
  return { codigo: `IWG-${cosplayerId}-${ventana}-${firma(cosplayerId, ventana)}`, cambiaEn: (ventana + 1) * VENTANA_MS - ahora };
}

/** null si no es un QR de cosplayer; si lo es: su id, o un error si venció o es falso */
export function leerQrBeneficios(codigo: string, ahora = Date.now()): { cosplayerId: number } | { error: string } | null {
  const m = /^IWG-(\d+)-(\d+)-([A-Za-z0-9_-]{16})$/.exec(codigo.trim());
  if (!m) return null;
  const id = Number(m[1]), ventana = Number(m[2]);
  const esperada = firma(id, ventana);
  const a = Buffer.from(m[3]), b = Buffer.from(esperada);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { error: "Este QR no es válido" };
  const actual = Math.floor(ahora / VENTANA_MS);
  // Vale la ventana actual y las dos anteriores (hasta ~90 s): da tiempo a escanear
  if (ventana > actual + 1 || ventana < actual - 2) return { error: "Este QR ya venció. Pídele que abra su QR de nuevo en el Guild." };
  return { cosplayerId: id };
}

// ── Validar un beneficio en el stand ──────────────────────────────────────

export type ResultadoCanje = { publico: Publico; nombre: string; foto: string | null; beneficio: string; detalle: string };

export async function validarCanje(patrocinanteId: number, codigoCrudo: string, porUserId: number | null): Promise<ResultadoCanje> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const codigo = codigoCrudo.trim();
  const ben = await beneficiosDe(patrocinanteId);
  const hoy = fechaVE(new Date());

  const registrar = async (publico: Publico, quien: string, nombre: string) => {
    const [res] = await db.execute(sql`INSERT IGNORE INTO marcaCanjes (patrocinanteId, publico, quien, nombre, dia, porUserId)
      VALUES (${patrocinanteId}, ${publico}, ${quien}, ${nombre.slice(0, 200)}, ${hoy}, ${porUserId})`) as any;
    if (!res?.affectedRows) throw new Error(`${nombre} ya usó este beneficio hoy`);
  };

  // 1. QR del Guild
  const qr = leerQrBeneficios(codigo);
  if (qr) {
    if ("error" in qr) throw new Error(qr.error);
    const b = ben.guild;
    if (!b?.texto || !b.activo) throw new Error("Tu beneficio para cosplayers no está activo");
    const [c] = filas<any>(await db.execute(sql`SELECT id, artisticName, photo, isActive FROM cosplayers WHERE id = ${qr.cosplayerId}`));
    if (!c || c.isActive === 0 || c.isActive === false) throw new Error("Este cosplayer no está activo en el Guild");
    await registrar("guild", `c:${c.id}`, c.artisticName);
    return { publico: "guild", nombre: c.artisticName, foto: c.photo ?? null, beneficio: b.texto, detalle: "Cosplayer del Isekai Cosplay Guild" };
  }

  // 2. Boleto del Level Pass (el QR lleva …/vender/TOKEN; también vale el código impreso)
  const token = /\/vender\/([A-Za-z0-9]+)/.exec(codigo)?.[1] ?? codigo;
  const { buscarBoleto } = await import("./levelPass");
  const t = token.length >= 4 ? await buscarBoleto(token) : undefined;
  if (!t) throw new Error("No reconocemos este código. Escanea el QR del Guild o del boleto.");
  if (t.status !== "sold") throw new Error(t.status === "void" ? "Ese boleto está anulado" : "Ese boleto no se ha vendido");
  const [p] = filas<any>(await db.execute(sql`SELECT beneficio FROM patrocinantes WHERE id = ${patrocinanteId}`));
  // El beneficio del Level Pass: el aprobado en el portal; si la marca nunca usó el portal, el que puso el equipo
  const texto = ben.pass ? (ben.pass.activo ? ben.pass.texto : null) : (p?.beneficio ?? null);
  if (!texto) throw new Error("Tu beneficio para asistentes no está activo");
  const nombre = `${t.buyerName ?? ""} ${(t.buyerLastName ?? "").charAt(0)}${t.buyerLastName ? "." : ""}`.trim() || t.code;
  await registrar("pass", `t:${t.id}`, nombre);
  return { publico: "pass", nombre, foto: null, beneficio: texto, detalle: `Asistente · boleto ${t.code}` };
}

// ── Lo que ven el Guild y el Level Pass ───────────────────────────────────

/** Beneficios aprobados y activos para los cosplayers del Guild */
export async function beneficiosParaGuild() {
  const db = await getDb();
  if (!db) return [];
  try {
    return filas<any>(await db.execute(sql`SELECT p.id, p.nombre, p.logoUrl, p.imagenUrl, p.categoria, p.ubicacion, b.texto
      FROM marcaBeneficios b JOIN patrocinantes p ON p.id = b.patrocinanteId
      WHERE b.publico = 'guild' AND b.activo = true AND b.texto IS NOT NULL AND p.activo = true
      ORDER BY p.orden, p.id`)).map(f => ({
      id: Number(f.id), nombre: f.nombre as string, logoUrl: (f.logoUrl ?? null) as string | null, imagenUrl: f.imagenUrl as string,
      categoria: (f.categoria ?? null) as string | null, ubicacion: (f.ubicacion ?? null) as string | null, beneficio: f.texto as string,
    }));
  } catch { return []; }
}

/** Beneficio vigente del Level Pass por marca: el del portal manda; si no lo usa, el del panel */
export async function beneficiosPassPorMarca(): Promise<Map<number, string | null>> {
  const db = await getDb();
  const m = new Map<number, string | null>();
  if (!db) return m;
  try {
    for (const f of filas<any>(await db.execute(sql`SELECT patrocinanteId, texto, activo FROM marcaBeneficios WHERE publico = 'pass'`))) {
      m.set(Number(f.patrocinanteId), f.activo && f.texto ? f.texto : null);
    }
  } catch { /* tabla aún sin crear */ }
  return m;
}
