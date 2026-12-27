import { randomBytes } from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { origenParaEnlace, appDeHost, esAppCerrada, direccionDeApp, type AppAparte } from "./apps";
import { correoTieneAcceso, esAdminPorCorreo } from "../accesoApp";
import type { Express, Request, Response } from "express";
import axios from "axios";
import { COOKIE_NAME } from "@shared/const";
import { signSession, authenticateRequest } from "./sdk";
import { getSessionCookieOptions } from "./cookies";
import { ENV } from "./env";
import { notifyWelcome, sendMagicLinkEmail } from "./notification";
import * as db from "../db";
import { rolPorCorreo, vincularUsuarioTienda, esPorteroPorCorreo } from "../tickets";
import { esStaffPorCorreo } from "../levelPass";

const GOOGLE_AUTH_URL  = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_INFO_URL  = "https://www.googleapis.com/oauth2/v2/userinfo";
const SESSION_MAX_AGE  = 365 * 24 * 60 * 60 * 1000; // 1 year

function callbackUrl() {
  return `${ENV.appUrl}/api/auth/google/callback`;
}

/**
 * Pase entre direcciones propias.
 *
 * La sesión se guarda por dirección: quien entró en www no está dentro en
 * guild.… . Para no pedirle que entre dos veces, la web le da un pase firmado
 * que dura un minuto y sirve una sola vez; la app lo recibe y abre la sesión
 * de ESA MISMA cuenta. El destino nunca viene del navegador: solo se puede
 * pasar a las apps abiertas de esta lista (las de Equipo y Admin tienen su
 * propia puerta y no aceptan pases).
 */
const APPS_CON_PASE: AppAparte[] = ["guild", "pass", "marcas", "tienda"];
const PASE_MS = 60_000;
const pasesUsados = new Map<string, number>();
const secretoPase = () => new TextEncoder().encode(ENV.cookieSecret);

async function crearPase(openId: string, app: AppAparte): Promise<string> {
  return new SignJWT({ openId, uso: "pase", app })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setJti(randomBytes(16).toString("hex"))
    .setExpirationTime(Math.floor((Date.now() + PASE_MS) / 1000))
    .sign(secretoPase());
}

async function leerPase(pase: string, app: AppAparte): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(pase, secretoPase(), { algorithms: ["HS256"] });
    if (payload.uso !== "pase" || payload.app !== app) return null;
    if (typeof payload.openId !== "string" || typeof payload.jti !== "string") return null;
    // Una sola vez: se anota hasta que caduque
    const ahora = Date.now();
    pasesUsados.forEach((vence, id) => { if (vence < ahora) pasesUsados.delete(id); });
    if (pasesUsados.has(payload.jti)) return null;
    pasesUsados.set(payload.jti, ahora + PASE_MS + 5_000);
    return payload.openId;
  } catch { return null; }
}

/** Ruta interna segura para volver tras entrar (nunca otra web) */
/** Solo rutas propias y simples; se aceptan parámetros sencillos (?pedido=IW-123&x=1) */
function rutaInterna(valor: unknown): string {
  return typeof valor === "string" && /^\/[A-Za-z0-9\-_/]{0,120}(\?[A-Za-z0-9\-_=&.%]{0,200})?$/.test(valor) && !valor.startsWith("//") ? valor : "/";
}

function isOwner(email: string | null | undefined): boolean {
  return Boolean(ENV.ownerEmail && email && email.toLowerCase() === ENV.ownerEmail.toLowerCase());
}

async function setSessionCookie(req: Request, res: Response, openId: string, name: string) {
  const token = await signSession({ openId, name });
  res.cookie(COOKIE_NAME, token, {
    ...getSessionCookieOptions(req),
    maxAge: SESSION_MAX_AGE,
  });
}

/**
 * Abre la sesión de la cuenta de ese correo (la misma con el enlace, con la
 * clave o con Face ID / huella). El correo ya viene comprobado por quien llama.
 */
export async function abrirSesionPorCorreo(req: Request, res: Response, correo: string): Promise<void> {
  const email  = correo.trim().toLowerCase();
  const name   = email.split("@")[0];

  // La cuenta que ya tiene ese correo (entró con Google, pagó una cotización…);
  // solo si no hay ninguna se crea una. Antes nacía una cuenta por cada camino.
  const existingUser = (await db.getUserByOpenId(`magic:${email}`)) ?? (await db.cuentaDeCorreo(email));
  const openId = existingUser?.openId ?? `magic:${email}`;
  await db.upsertUser({
    openId,
    email,
    name: existingUser?.name ?? name,
    loginMethod: "magic_link",
    // Quien es administrador con ese correo lo sigue siendo al entrar así
    role:        (isOwner(email) || (await esAdminPorCorreo(email))) ? "admin" : ((await rolPorCorreo(email)) ?? (await esPorteroPorCorreo(email)) ?? (await esStaffPorCorreo(email)) ?? "user"),
    lastSignedIn: new Date(),
  });
  if (!existingUser) {
    notifyWelcome(email, name).catch((e) => console.warn("[Auth] Welcome email error:", e));
  }

  // Vincular con su tienda si el correo está autorizado
  try {
    const u = await db.getUserByOpenId(openId);
    if (u) await vincularUsuarioTienda(email, u.id);
  } catch (e) { console.warn("[Auth] No se pudo vincular la tienda:", e); }

  await setSessionCookie(req, res, openId, existingUser?.name ?? name);
}

export function registerOAuthRoutes(app: Express): void {

  // ── GET /api/auth/google ─────────────────────────────────────────────────────
  app.get("/api/auth/google", (req: Request, res: Response) => {
    if (!ENV.googleClientId || !ENV.googleClientSecret) {
      return res.status(503).json({ error: "Google OAuth no configurado" });
    }
    const params = new URLSearchParams({
      client_id:     ENV.googleClientId,
      redirect_uri:  callbackUrl(),
      response_type: "code",
      scope:         "openid email profile",
      access_type:   "offline",
      prompt:        "select_account",
    });
    // Si se pidió desde una app abierta (el Guild), Google devuelve esta
    // marca y al terminar se vuelve a esa app con un pase
    const volver = appDeHost(req);
    if ((APPS_CON_PASE as string[]).includes(volver)) params.set("state", volver);
    res.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`);
  });

  // ── GET /api/auth/google/callback ────────────────────────────────────────────
  app.get("/api/auth/google/callback", async (req: Request, res: Response) => {
    const { code } = req.query;
    if (!code || typeof code !== "string") return res.redirect("/?auth=error");

    try {
      const { data: tokens } = await axios.post(GOOGLE_TOKEN_URL, {
        code,
        client_id:     ENV.googleClientId,
        client_secret: ENV.googleClientSecret,
        redirect_uri:  callbackUrl(),
        grant_type:    "authorization_code",
      });

      const { data: profile } = await axios.get(GOOGLE_INFO_URL, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });

      const { id, email: correoGoogle, name, verified_email } = profile as { id: string; email: string; name: string; verified_email?: boolean };
      // Los permisos dependen del correo: solo vale si Google lo tiene comprobado
      if (!id || !correoGoogle || verified_email === false) return res.redirect("/?auth=error");
      const email = correoGoogle.trim().toLowerCase();
      const existingUser = (await db.getUserByOpenId(`google:${id}`)) ?? (await db.cuentaDeCorreo(email));
      const openId = existingUser?.openId ?? `google:${id}`;
      await db.upsertUser({
        openId,
        email,
        name,
        loginMethod: "google",
        role:        (isOwner(email) || (await esAdminPorCorreo(email))) ? "admin" : ((await rolPorCorreo(email)) ?? (await esPorteroPorCorreo(email)) ?? (await esStaffPorCorreo(email)) ?? "user"),
        lastSignedIn: new Date(),
      });
      if (!existingUser) {
        notifyWelcome(email, name).catch((e) => console.warn("[Auth] Welcome email error:", e));
      }

      // Si el correo pertenece a una tienda autorizada, se vincula su usuario
      try {
        const u = await db.getUserByOpenId(openId);
        if (u) await vincularUsuarioTienda(email, u.id);
      } catch (e) { console.warn("[Auth] No se pudo vincular la tienda:", e); }

      await setSessionCookie(req, res, openId, name ?? "");
      const volver = APPS_CON_PASE.find(a => a === req.query.state);
      if (volver) {
        return res.redirect(`${direccionDeApp(volver)}/api/auth/recibir?p=${await crearPase(openId, volver)}&bienvenida=1`);
      }
      res.redirect("/?welcome=1");
    } catch (err) {
      console.error("[Auth] Google callback error:", err);
      res.redirect("/?auth=error");
    }
  });

  // ── POST /api/auth/magic-link ────────────────────────────────────────────────
  app.post("/api/auth/magic-link", async (req: Request, res: Response) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : null;
    if (!email || !email.includes("@")) {
      return res.status(400).json({ error: "Email inválido" });
    }

    try {
      // En las apps solo entra el correo al que se le asignó el rol
      const deHost = appDeHost(req);
      const paraApp = esAppCerrada(deHost) ? deHost : (req.body?.app === "equipo" || req.body?.app === "admin" ? req.body.app : null);
      if (paraApp && !(await correoTieneAcceso(email, paraApp))) {
        return res.status(403).json({ error: "sin_acceso" });
      }
      const paraClave = Boolean(paraApp) && req.body?.clave === true;

      const token     = randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 min
      await db.createAuthToken({ token, email, type: "magic_link", expiresAt });

      // El enlace vuelve a la dirección desde la que se pidió: la web (siempre
      // con www, la que nunca falla) o la app del Equipo / de Admin
      // Invitación al raid: viaja en el enlace por si el correo se abre en
      // otro navegador que el que recibió la invitación
      const inv = typeof req.body?.inv === "string" && /^[a-z0-9]{5,14}$/.test(req.body.inv) ? req.body.inv : "";
      const verifyUrl = `${origenParaEnlace(req)}/api/auth/verify?token=${token}${paraClave ? "&clave=1" : ""}${inv ? `&inv=${inv}` : ""}`;

      if (!ENV.resendApiKey) {
        return res.status(503).json({ error: "El servicio de email no está disponible en este momento" });
      }

      await sendMagicLinkEmail(email, verifyUrl);

      res.json({ success: true });
    } catch (err) {
      console.error("[Auth] Magic link error:", err);
      res.status(500).json({ error: "Error al enviar el correo" });
    }
  });

  // ── GET /api/auth/verify ─────────────────────────────────────────────────────
  app.get("/api/auth/verify", async (req: Request, res: Response) => {
    const { token } = req.query;
    if (!token || typeof token !== "string") return res.redirect("/?auth=error");

    try {
      const record = await db.getAuthToken(token);
      if (!record || record.used || new Date() > record.expiresAt) {
        return res.redirect("/?auth=expired");
      }
      if (!(await db.markAuthTokenUsed(token))) return res.redirect("/?auth=expired");

      await abrirSesionPorCorreo(req, res, record.email);
      // «clave=1»: llegó para crear su clave (primera vez o la olvidó)
      const inv = typeof req.query.inv === "string" && /^[a-z0-9]{5,14}$/.test(req.query.inv) ? req.query.inv : "";
      res.redirect(`${req.query.clave === "1" ? "/?welcome=1&clave=1" : "/?welcome=1"}${inv ? `&inv=${inv}` : ""}`);
    } catch (err) {
      console.error("[Auth] Verify error:", err);
      res.redirect("/?auth=error");
    }
  });

  // ── GET /api/auth/pasar?a=guild&ir=/ruta ─────────────────────────────────────
  // La web manda a una app abierta: si hay sesión, va con su pase
  app.get("/api/auth/pasar", async (req: Request, res: Response) => {
    const destino = APPS_CON_PASE.find(a => a === req.query.a);
    if (!destino) return res.redirect("/");
    const ir = rutaInterna(req.query.ir);
    res.setHeader("Cache-Control", "no-store");
    try {
      const usuario = await authenticateRequest(req).catch(() => null);
      if (!usuario) return res.redirect(`${direccionDeApp(destino)}${ir}`);
      res.redirect(`${direccionDeApp(destino)}/api/auth/recibir?p=${await crearPase(usuario.openId, destino)}&ir=${encodeURIComponent(ir)}`);
    } catch (err) {
      console.error("[Auth] Pase:", err);
      res.redirect(`${direccionDeApp(destino)}${ir}`);
    }
  });

  // ── GET /api/auth/recibir?p=pase ─────────────────────────────────────────────
  // La app abierta recibe el pase y abre la sesión de esa misma cuenta
  app.get("/api/auth/recibir", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const aqui = appDeHost(req);
    const ir = rutaInterna(req.query.ir);
    const destino = APPS_CON_PASE.find(a => a === aqui);
    if (!destino || typeof req.query.p !== "string") return res.redirect(ir);
    try {
      const openId = await leerPase(req.query.p, destino);
      const usuario = openId ? await db.getUserByOpenId(openId) : null;
      if (usuario) await setSessionCookie(req, res, usuario.openId, usuario.name ?? "");
    } catch (err) { console.error("[Auth] Recibir pase:", err); }
    res.redirect(req.query.bienvenida === "1" ? "/?welcome=1" : ir);
  });

  // ── POST /api/auth/logout ────────────────────────────────────────────────────
  app.post("/api/auth/logout", (req: Request, res: Response) => {
    res.clearCookie(COOKIE_NAME, { ...getSessionCookieOptions(req), maxAge: -1 });
    res.json({ success: true });
  });
}
