import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { eq, desc, like } from "drizzle-orm";
import { COOKIE_NAME } from "@shared/const";
import { problemaDeEvidencia } from "@shared/cobros";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { conEsquema, conSesion, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { appsActivas, appDeHost } from "./_core/apps";
import { abrirSesionPorCorreo } from "./_core/oauth";
import * as puerta from "./accesoApp";
import { notifyMisionAceptada, notifyStaffActivated, notifyStoreActivated, notifyOwner, notifyCustomerOrderStatus, notifyCosplayReferralEarned, notifyCosplayTicketsGranted, sendEmail } from "./_core/notification";
import { orders, orderItems, orderPayments, users } from "../drizzle/schema";
import { io } from "./_core/socket";
import { ENV } from "./_core/env";
import { storagePut, storageDelete } from "./storage";
import { PAYMENT_METHOD_LABELS } from "@shared/payment";
import { mensajeSeguro, resumenDe } from "./errores";
import { antiSpamSchema, guardPublicForm, clientIp, limitarPorUsuario } from "./antiSpam";
import { validarPedido, descontarStock, devolverStock } from "./orderValidation";
import { consultarTasaBinance, actualizarTasaAutomatica } from "./binanceRate";
import {
  crearEvento, listarEventos, editarEvento,
  crearTipoBoleto, listarTipos, editarTipo, borrarTipo,
  crearTienda, listarTiendas, tiendaDeLaCasa, editarTienda, borrarTienda, tiendaDeUsuario,
  generarBoletos, boletoPorToken, venderBoleto, corregirBoleto, ordenarEventos, deshacerVenta, reenviarComprobante, listarBoletosPorId,
  listarBoletos, resumenEvento, ventasDeTienda, lotesDeEvento, boletosDeLote, ventasPorDia,
  paqueteAcceso, registrarIngreso, resumenAsistencia, miAccesoPorCorreo, diaDelEvento,
  crearPortero, listarPorteros, editarPortero, borrarPortero, esPorteroPorCorreo,
} from "./tickets";
import {
  crearActividad, listarActividades, editarActividad, borrarActividad,
  otorgarExperiencia, estadoPublico, resumenLevelPass,
  crearStaff, listarStaff, borrarStaff, esStaffPorCorreo, puedeOtorgar,
  levelPassActivo, crearEntornoPrueba, borrarEntornoPrueba, buscarBoleto, darXpDePrueba, miBoletoPorCorreo,
  misBoletos,
} from "./levelPass";
import { getReferralCash, getReferralTickets, REFERRAL_TIERS } from "@shared/referral";
import { reprocesarTanda, pendientesDeReprocesar } from "./reprocesarImagenes";
import { estadoRaid, atacarRaid, iniciarRonda, resumenAdminRaid, reiniciarRaid, jefeDerrotado } from "./raid";
import * as patro from "./patrocinantes";
import { permisosDe, esDelEquipo, limpiarPermisos } from "./permisos";
import { enlaceTienda } from "./_core/apps";
import { puedeUsarRuta, appsDeUsuario, ajustesDelPanel, APPS_GESTOR } from "./permisosAdmin";
import { ajustesPublicos } from "./ajustesPublicos";
import { listarEquipo, asignarRol, quitarDelEquipo, pausarRol } from "./equipo";
import { cargarPlantilla2027, vendidosPorTipo, beneficiosDe, canjearBono, entregarKit, participantesSorteo } from "./beneficios";
import { estadoConfirmacion, confirmarAsistencia, totalConfirmaciones, completarDatos, listaConfirmaciones, borrarConfirmacion, cambiarTipoConfirmacion, ruedaCerrada, registrarConDatos, marcarAsistencia, registrarEnPuerta, listarStaffRueda, agregarStaffRueda, quitarStaffRueda, staffRuedaPorCorreo } from "./ruedaPrensa";
import { clavePublicaPush, guardarSuscripcion, borrarSuscripcion, enviarPushAUsuarios } from "./push";
import { SEGMENTOS, estadisticasAudiencia, listarCampanas, guardarCampana, borrarCampana, vistaPrevia as vistaPreviaCampana, enviarPrueba as enviarPruebaCampana, lanzarCampana } from "./campanas";

/** Mensajes de rechazo del código de referido, en el idioma del cliente */
const MOTIVO_REFERIDO: Record<string, string> = {
  CODIGO_INVALIDO: 'Ese código de referido no existe',
  CODIGO_PROPIO: 'No puedes usar tu propio código de referido',
  CODIGO_ENTRE_COSPLAYERS: 'Los cosplayers del Guild no pueden usar códigos de referido',
};

import {
  getAllCategories, moverCategoria, getCategoryBySlug, createCategory, updateCategory, deleteCategory,
  getProducts, getProductBySlug, getProductById, createProduct, updateProduct, deleteProduct,
  addProductImage, getProductImage, getProductImages, deleteProductImage, upsertProductVariant, deleteProductVariant,
  getCartItems, upsertCartItem, removeCartItem, clearCart,
  createOrder, getOrders, articulosDePedidos, getOrderById, getOrderByNumber, updateOrderStatus, setOrderArchived, archiveOldOrders, borrarPedido, dineroDe, registrarAbono,
  crearAbono, aprobarAbono, rechazarAbono, getAbonos, getAbonosPendientes,
  listMediaAssets, insertMediaAsset, getMediaAsset, updateMediaAlt, deleteMediaAsset, findSettingsUsingUrl, importExistingMedia,
  deleteGiftCards,
  insertSubscriber, getSubscribers, deleteSubscriber,
  createQuote, getQuoteByToken, getAllQuotes, deleteQuote, editQuote, vincularCuentaPorCorreo,
  getTransactions, getFinanceSummary, ventasPorMes, movimientosDelMes, aplicarCuponACotizacion,
  crearFeedback, listarFeedback, actualizarFeedback, borrarFeedback, resumenFeedback,
  ensureOwnCosplayerProfile, setOwnCosplayerVisibility, getOwnCosplayerVisibility,
  getDashboardMetrics, getAllSettings, upsertSetting, getSetting, getCartItem,
  insertAdminNotification, getAdminNotifications, getAdminNotificationById, getAdminUnreadCount,
  markAllAdminNotificationsRead, markAdminNotificationRead,
  insertOrderNotification, getUserOrderNotifications,
  getOrderNotificationUnreadCount, markAllOrderNotificationsRead, markOrderNotificationRead,
  getWishlist, toggleWishlist, isInWishlist,
  getPublicFaqItems, getAllFaqItems, createFaqItem, updateFaqItem, deleteFaqItem,
  submitOrderReceipt, verifyOrderPayment, getOrdersByPaymentStatus,
  createInstallmentPlan, getMyInstallmentPlans, submitInstallmentPayment,
  verifyInstallmentPayment, getAllInstallmentPlans, updateProductPaymentSettings,
  getPublicLinkBioItems, getAllLinkBioItems, createLinkBioItem, updateLinkBioItem,
  deleteLinkBioItem, reorderLinkBioItems, getPendingOrdersCount, getPendingPaymentsCount,
  cuentasDeLaPersona, getUsers, updateUserRole, deleteUser, resumenPendientesPedidos,
  getActivePopups, getAllPopups, createPopup, updatePopup, deletePopup,
  getApprovedCosplayers, getCosplayerById, getCosplayerByUserId, getCosplayerByUsername, misionesCumplidas, getActiveActivities,
  createCosplayApplication, updateCosplayerProfile, submitCosplayActivity,
  getMyCosplayerSubmissions, getCosplayerTickets, redeemCosplayDiscountCode,
  getMyCosplayerDiscountCodes, getCosplayApplications, approveCosplayApplication,
  rejectCosplayApplication, getAllCosplayers, updateCosplayerTier, suspendCosplayer,
  createCosplayActivity, getAllCosplayActivities, toggleCosplayActivity,
  deleteCosplayActivity, updateCosplayActivity,
  evaluateCosplaySubmission, getAllCosplaySubmissions, addEvidenceToSubmission, getAdminUsers,
  getCosplayerByReferralCode, getCashWithdrawals, revisarComisiones, historialDeCodigo,
  checkReferralEligibility, isCosplayerEmail, getMyActivityProgress,
  processWithdrawal, getUserById, requestCashWithdrawal, miSolicitudCosplay, getCashWithdrawalsOfCosplayer,
  deleteCosplayer, resumenAntesDeEliminar, grantTicketsManually, findUserByEmail, getDb,
  getBlogPosts, getPublicBlogPosts, getPublicBlogPostBySlug, isBlogPostPublished, createBlogPost, updateBlogPost, deleteBlogPost,
  incrementBlogViews, getBlogCategories, createBlogCategory, deleteBlogCategory,
  getPublicBlogComments, getAllBlogComments, createBlogComment, updateBlogCommentStatus, deleteBlogComment,
  createGiftCard, getGiftCards, validateGiftCard, deleteGiftCard, reservarCodigo, liberarCodigo, registrarUsoDeCodigo,
} from "./db";
import { notifyWelcome } from "./_core/notification";
import { escaparHtml } from "./guildAvisos";
import { MAX_HTML_BLOG, urlSegura } from "@shared/blogHtml";
import { conCandado } from "./candado";
import { cambiarEstadoCotizacion, centavos, comprobarEstadoDePago, crearPedidoCobrado, cuentaDelCliente, pedidoDeCotizacion, PAGO_COMPARTIDO, RESOLUCIONES } from "./cobros";
import { estadoReciente } from "./cobrosEsquema";
import { CobroNoValido, CobrosCerrados } from "./errores";

/** Marca de una petición de cobro, para reconocer sus reintentos */
/** La misma en cada reintento, otra para cada cobro nuevo. Es obligatoria: sin ella no se distingue repetir de cobrar otra vez */
const claveCobro = z.string("Recarga la página e intenta de nuevo").regex(/^[A-Za-z0-9_-]{8,64}$/, "Recarga la página e intenta de nuevo");
/** Cuando un pago coincide con otro ya aprobado: qué se mostró (su huella) y por qué se aprueba igual. Quién, lo pone la sesión */
const resolver = z.object({ huella: z.string().regex(/^[0-9a-f]{64}$/), motivo: z.enum(RESOLUCIONES, PAGO_COMPARTIDO) }).optional();
const resolucionDe = (x: z.infer<typeof resolver>, user: { id: number }) => (x ? { ...x, actorId: user.id } : undefined);
/** Se mide lo que el cliente envía para demostrar su pago antes de reservar nada. El tope de aquí abajo solo evita textos enormes */
const evidencia = z.string().max(4000);
const exigirEvidencia = (d: Parameters<typeof problemaDeEvidencia>[0]) => { const no = problemaDeEvidencia(d); if (no) throw new TRPCError({ code: "BAD_REQUEST", message: no }); };
/** El nombre lleva la huella del archivo: el mismo comprobante subido dos veces se reconoce sin volver a leerlo */
async function guardarComprobante(input: { fileName: string; fileType: string; fileBase64: string }) {
  const buffer = Buffer.from(input.fileBase64, "base64");
  validateUpload(input.fileType, buffer);
  const huella = createHash("sha256").update(buffer).digest("hex");
  const { url } = await storagePut(`receipts/${Date.now()}-sha256.${huella}-${input.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80)}`, buffer, input.fileType);
  return { url };
}
const precioUsd = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, "Revisa los precios: 12 o 12.50");
/** Un cobro que no se puede hacer se explica a la persona; un fallo de verdad sigue siendo un fallo */
const cobro = <T>(p: Promise<T>) => p.catch((e: unknown) => { throw e instanceof CobroNoValido ? new TRPCError({ code: "CONFLICT", message: e.message, cause: e }) : e instanceof CobrosCerrados ? new TRPCError({ code: "SERVICE_UNAVAILABLE", message: e.message }) : e; });

/** Enlaces que llegan del navegador: solo http(s). «javascript:…» también es una URL válida y se ejecutaría al tocarla en el panel */
const enlaceWeb = z.string().url().refine(u => /^https?:\/\//i.test(u), "El enlace no es válido");

/** Lo que se guarda de un artículo del blog. El HTML se sanea en db.ts (ver shared/blogHtml.ts) */
const slugBlog = z.string().max(500).regex(/^[a-z0-9-]*$/, "La dirección solo lleva letras sin acento, números y guiones").optional();
const contenidoBlog = z.string().max(MAX_HTML_BLOG, "El artículo es demasiado largo").optional();
const portadaBlog = z.string().max(500, "El enlace de la portada es demasiado largo").refine(v => !v.trim() || urlSegura(v, "imagen") !== null, "El enlace de la portada no es válido").optional();

// ─── File upload validation ───────────────────────────────────────────────────
const ALLOWED_MIME_TYPES = ['image/jpeg','image/jpg','image/png','image/webp','image/gif','image/svg+xml','image/heic','image/heif','image/avif','application/pdf','video/mp4','video/webm'];
const VIDEO_MIME_TYPES = ['video/mp4','video/webm'];
const MAGIC_BYTES: Record<string, Buffer[]> = {
  'image/jpeg': [Buffer.from([0xFF, 0xD8, 0xFF])],
  'image/png':  [Buffer.from([0x89, 0x50, 0x4E, 0x47])],
  'image/webp': [Buffer.from('RIFF')],
  'application/pdf': [Buffer.from('%PDF')],
};
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;       // 10 MB para imágenes
const MAX_VIDEO_UPLOAD_BYTES = 60 * 1024 * 1024; // 60 MB para video de fondo

function validateUpload(contentType: string, buffer: Buffer, { svg = false }: { svg?: boolean } = {}) {
  if (!ALLOWED_MIME_TYPES.includes(contentType))
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Formato no admitido${contentType ? ` (${contentType})` : ''}. Usa una imagen JPG, PNG o un PDF.`,
    });
  // Un SVG puede llevar código: solo lo sube la administración
  if (contentType === 'image/svg+xml' && !svg)
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Los SVG no se admiten aquí. Usa una imagen JPG, PNG o un PDF.' });
  const isVideo = VIDEO_MIME_TYPES.includes(contentType);
  const limit = isVideo ? MAX_VIDEO_UPLOAD_BYTES : MAX_UPLOAD_BYTES;
  if (buffer.length > limit)
    throw new TRPCError({ code: 'BAD_REQUEST', message: `El archivo no puede superar ${limit / 1024 / 1024} MB` });
  const magic = MAGIC_BYTES[contentType];
  if (magic) {
    const valid = magic.some(m => buffer.subarray(0, m.length).equals(m));
    if (!valid) throw new TRPCError({ code: 'BAD_REQUEST', message: 'El archivo no corresponde al tipo declarado' });
  }
}

// Admin guard middleware
// El administrador puede todo; un gestor, solo las rutas de sus apps (server/permisosAdmin.ts)
const adminProcedure = conSesion.use(async ({ ctx, next, type, path, getRawInput }) => {
  if (ctx.user.role !== "admin") {
    const input = path === "settings.upsert" ? await getRawInput().catch(() => undefined) : undefined;
    if (!puedeUsarRuta(ctx.user as any, path, input)) throw new TRPCError({ code: "FORBIDDEN", message: "No tienes permiso para esta parte del panel" });
  }
  const r = await next({ ctx });
  // Cualquier cambio del admin (tiendas, porteros, personal…) se aplica al
  // instante: se olvidan los permisos guardados de todo el equipo
  if (type === "mutation") limpiarPermisos();
  return r;
}).use(conEsquema);

/**
 * Permisos del equipo: se comprueban en cada uso con los datos actuales (ver
 * server/permisos.ts). Un portero desactivado o una tienda borrada pierden el
 * acceso al momento, aunque tengan la sesión abierta.
 */
/** Portal de porteros: valida entradas, no vende ni ve dinero */
const gateProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  const p = await permisosDe(ctx.user);
  if (!p.portero) throw new TRPCError({ code: "FORBIDDEN", message: "Solo para el personal de acceso" });
  return next({ ctx: { ...ctx, permisos: p } });
});

/** Portal de tiendas: admin también entra, para poder probarlo */
const storeProcedure = conSesion.use(async ({ ctx, next }) => {
  const p = await permisosDe(ctx.user);
  if (!p.admin && !p.tienda) throw new TRPCError({ code: "FORBIDDEN", message: "Solo para tiendas autorizadas" });
  return next({ ctx: { ...ctx, permisos: p } });
}).use(conEsquema);

/** Rueda de negocios: el administrador y el staff que él autoriza por correo */
const ruedaProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role === "admin") return next({ ctx: { ...ctx, nombreStaff: ctx.user.name || "Administrador" } });
  const s = await staffRuedaPorCorreo(ctx.user.email);
  if (!s) throw new TRPCError({ code: "FORBIDDEN", message: "Tu cuenta no tiene acceso a la rueda de negocios" });
  return next({ ctx: { ...ctx, nombreStaff: s.nombre || ctx.user.name || s.email } });
});

/** ¿Puede dar EXP? Personal activo o tienda activa autorizada (o el admin) */
async function accesoXp(u: { id: number; email?: string | null; role: string }) {
  const p = await permisosDe(u);
  const storeId = !p.admin && p.tienda?.active && p.tienda.puedeOtorgarXp ? p.tienda.id : undefined;
  // Una tienda con stand solo entrega la EXP de sus propias misiones (salvo
  // que además sea personal del evento)
  const soloTienda = !p.admin && !p.personalXp && p.tienda?.plan ? p.tienda.id : undefined;
  return { puede: p.xp, storeId, soloTienda };
}

/** Tienda de la sesión, leída completa con los datos actuales */
async function tiendaDeSesion(p: { tienda: { id: number } | null }) {
  if (!p.tienda) return undefined;
  return (await listarTiendas()).find(t => t.id === p.tienda!.id);
}

/** Solo enlaces https (o vacío) */
const httpsOVacio = z.string().trim().max(500).refine(v => v === "" || /^https:\/\//i.test(v), "El enlace debe empezar por https://");
const campanaInput = z.object({
  asunto: z.string().trim().min(3).max(150),
  preheader: z.string().trim().max(150).optional().nullable(),
  titulo: z.string().trim().min(2).max(120),
  cuerpo: z.string().trim().min(2).max(5000),
  imagenUrl: httpsOVacio.optional().nullable(),
  botonTexto: z.string().trim().max(40).optional().nullable(),
  botonUrl: httpsOVacio.optional().nullable(),
  segmento: z.enum(SEGMENTOS),
});
const pruebasRecientes = new Map<number, number[]>();

/** Solo la marca dueña (su correo de contacto) o un administrador */
async function exigirMarca(user: { role?: string | null; email?: string | null }, marcaId: number) {
  if (user.role === "admin") return;
  const mias = await (await import("./marcas")).marcasDeCorreo(user.email ?? "");
  if (!mias.some(m => m.id === marcaId)) throw new TRPCError({ code: "FORBIDDEN", message: "Esta marca no está a tu nombre" });
}

/** Lo que cualquiera puede ver de un cosplayer */
type FilaCosplayer = NonNullable<Awaited<ReturnType<typeof getCosplayerById>>>;
function perfilPublicoCosplayer(c: FilaCosplayer) {
  return {
    id: c.id, artisticName: c.artisticName, bio: c.bio, photo: c.photo, bannerImage: c.bannerImage,
    gallery: c.gallery, tier: c.tier, totalFollowers: c.totalFollowers, username: c.username,
    instagram: c.instagram, tiktok: c.tiktok, youtube: c.youtube, facebook: c.facebook, twitter: c.twitter,
    approvedAt: c.approvedAt,
  };
}

/** Cosplayer vigente. El perfil interno del admin (oculto) puede seguir probando el panel */
async function exigirCosplayerActivo(user: { id: number; role?: string | null }) {
  const c = await getCosplayerByUserId(user.id);
  if (!c) throw new TRPCError({ code: 'FORBIDDEN', message: 'No eres cosplayer del Guild' });
  if (c.isActive === false && user.role !== 'admin') throw new TRPCError({ code: 'FORBIDDEN', message: 'Tu cuenta del Guild está suspendida. Escríbenos si crees que es un error.' });
  return c;
}

export const appRouter = router({
  system: systemRouter,

  // Apps aparte (Equipo y Admin): su dirección si ya funcionan, o null
  apps: router({
    activas: publicProcedure.query(() => appsActivas()),
  }),

  /**
   * Entrada a las apps del Equipo y de Admin: correo + clave, o Face ID /
   * huella. Solo para los correos con rol; la primera vez se confirma el
   * correo con el enlace y se crea la clave.
   */
  acceso: router({
    consultar: publicProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email().max(254) }))
      .mutation(({ input, ctx }) => puerta.consultarCorreo(input.email, appDeHost(ctx.req) === "admin" ? "admin" : "equipo")),
    entrar: publicProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email().max(254), clave: z.string().min(1).max(200) }))
      .mutation(async ({ input, ctx }) => {
        const r = await puerta.entrarConClave(input.email, input.clave, appDeHost(ctx.req) === "admin" ? "admin" : "equipo");
        if (r.ok) await abrirSesionPorCorreo(ctx.req, ctx.res, r.email);
        return r.ok ? { ok: true as const } : r;
      }),
    estado: protectedProcedure.query(async ({ ctx }) => ({
      ...(await puerta.estadoDeCuenta(ctx.user.email ?? "")),
      biometria: puerta.hayBiometria(ctx.req),
    })),
    crearClave: protectedProcedure
      .input(z.object({ clave: z.string().min(8, "La clave debe tener al menos 8 caracteres").max(200) }))
      .mutation(async ({ input, ctx }) => {
        if (!ctx.user.email) throw new TRPCError({ code: "BAD_REQUEST", message: "Tu cuenta no tiene un correo" });
        await puerta.guardarClave(ctx.user.email, input.clave);
        return { ok: true as const };
      }),
    llaveOpcionesRegistro: protectedProcedure.mutation(({ ctx }) => {
      if (!ctx.user.email) throw new TRPCError({ code: "BAD_REQUEST", message: "Tu cuenta no tiene un correo" });
      return puerta.opcionesDeRegistro(ctx.req, ctx.user.email);
    }),
    llaveRegistrar: protectedProcedure
      .input(z.object({ respuesta: z.any(), dispositivo: z.string().max(80).default("") }))
      .mutation(async ({ input, ctx }) => {
        try { await puerta.registrarLlave(ctx.req, ctx.user.email ?? "", input.respuesta, input.dispositivo); }
        catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message }); }
        return { ok: true as const };
      }),
    llaveOpcionesEntrada: publicProcedure.mutation(({ ctx }) => puerta.opcionesDeEntrada(ctx.req)),
    llaveEntrar: publicProcedure
      .input(z.object({ id: z.string().min(8).max(60), respuesta: z.any() }))
      .mutation(async ({ input, ctx }) => {
        const r = await puerta.entrarConLlave(ctx.req, input.id, input.respuesta, appDeHost(ctx.req) === "admin" ? "admin" : "equipo");
        if (r.ok) await abrirSesionPorCorreo(ctx.req, ctx.res, r.email);
        return r.ok ? { ok: true as const } : r;
      }),
  }),

  auth: router({
    me: publicProcedure.query(({ ctx }) => {
      return ctx.user ?? null;
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  // ─── Categories ─────────────────────────────────────────────────────────────
  categories: router({
    list: publicProcedure.query(() => getAllCategories()),

    /** Para el panel: incluye también las desactivadas */
    listAdmin: adminProcedure.query(() => getAllCategories(true)),

    bySlug: publicProcedure
      .input(z.object({ slug: z.string() }))
      .query(({ input }) => getCategoryBySlug(input.slug)),

    /** Cambia el orden en el carrusel del inicio */
    mover: adminProcedure
      .input(z.object({ id: z.number(), direccion: z.enum(["arriba", "abajo"]) }))
      .mutation(({ input }) => moverCategoria(input.id, input.direccion)),

    create: adminProcedure
      .input(z.object({ name: z.string().min(1).max(256), slug: z.string().min(1).max(256), description: z.string().max(2000).optional(), imageUrl: enlaceWeb.optional(), featured: z.boolean().optional() }))
      .mutation(({ input }) => createCategory(input)),

    update: adminProcedure
      .input(z.object({ id: z.number(), name: z.string().min(1).max(256).optional(), slug: z.string().min(1).max(256).optional(), description: z.string().max(2000).optional(), imageUrl: enlaceWeb.optional(), featured: z.boolean().optional(),
        // Mostrar u ocultar la colección en la tienda (antes el panel lo enviaba y aquí se descartaba: el interruptor no hacía nada)
        isActive: z.boolean().optional() }))
      .mutation(({ input }) => { const { id, ...data } = input; return updateCategory(id, data); }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteCategory(input.id)),
  }),

  // ─── Products ────────────────────────────────────────────────────────────────
  products: router({
    list: publicProcedure
      .input(z.object({
        categoryId: z.number().optional(),
        status: z.enum(["draft", "published"]).optional(),
        featured: z.boolean().optional(),
        search: z.string().optional(),
        limit: z.number().optional(),
        offset: z.number().optional(),
      }).optional())
      .query(({ input }) => getProducts({ ...input, status: input?.status ?? "published" })),

    adminList: adminProcedure
      .input(z.object({
        categoryId: z.number().optional(),
        status: z.enum(["draft", "published"]).optional(),
        search: z.string().optional(),
        limit: z.number().optional(),
        offset: z.number().optional(),
      }).optional())
      .query(({ input }) => getProducts({ ...input })),

    bySlug: publicProcedure
      .input(z.object({ slug: z.string() }))
      .query(({ input }) => getProductBySlug(input.slug)),

    byId: adminProcedure
      .input(z.object({ id: z.number() }))
      .query(({ input }) => getProductById(input.id)),

    create: adminProcedure
      .input(z.object({
        name: z.string().min(1).max(256),
        slug: z.string().min(1).max(256),
        description: z.string().max(10000).optional(),
        price: z.string().regex(/^\d+(\.\d{1,2})?$/),
        compareAtPrice: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        categoryId: z.number().optional(),
        stock: z.number().min(0).max(999999).optional(),
        status: z.enum(["draft", "published"]).optional(),
        featured: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          return await createProduct(input);
        } catch (err) {
          console.error('[products.create] Error:', err);
          throw err;
        }
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().min(1).max(256).optional(),
        slug: z.string().min(1).max(256).optional(),
        description: z.string().max(10000).optional(),
        price: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        compareAtPrice: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        categoryId: z.number().optional(),
        stock: z.number().min(0).max(999999).optional(),
        status: z.enum(["draft", "published"]).optional(),
        featured: z.boolean().optional(),
      }))
      .mutation(({ input }) => { const { id, ...data } = input; return updateProduct(id, data); }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteProduct(input.id)),

    addImage: adminProcedure
      .input(z.object({ productId: z.number(), url: z.string(), fileKey: z.string().optional(), altText: z.string().optional(), position: z.number().optional() }))
      .mutation(({ input }) => addProductImage(input.productId, input.url, input.fileKey, input.altText, input.position)),

    deleteImage: adminProcedure
      .input(z.object({ imageId: z.number() }))
      .mutation(async ({ input }) => {
        const image = await getProductImage(input.imageId);
        if (image?.url) {
          const R2_PREFIX = "https://pub-c4fd9395c33848c3be4160fe5f9532a4.r2.dev/";
          const key = image.url.startsWith(R2_PREFIX) ? image.url.slice(R2_PREFIX.length) : null;
          if (key) await storageDelete(key).catch(() => {});
        }
        await deleteProductImage(input.imageId);
      }),

    getImages: adminProcedure
      .input(z.object({ productId: z.number() }))
      .query(({ input }) => getProductImages(input.productId)),

    upsertVariant: adminProcedure
      .input(z.object({
        id: z.number().optional(),
        productId: z.number(),
        name: z.string(),
        options: z.record(z.string(), z.string()).optional(),
        price: z.string().optional(),
        stock: z.number().optional(),
        sku: z.string().optional(),
        image: z.string().optional(),
      }))
      .mutation(({ input }) => upsertProductVariant(input)),

    deleteVariant: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteProductVariant(input.id)),

    uploadImage: adminProcedure
      .input(z.object({ fileName: z.string().max(256), contentType: z.string().max(100), base64Data: z.string() }))
      .mutation(async ({ input }) => {
        const buffer = Buffer.from(input.base64Data, "base64");
        validateUpload(input.contentType, buffer, { svg: true });
        const key = `products/${Date.now()}-${input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const { url } = await storagePut(key, buffer, input.contentType);
        return { url, key };
      }),

    updatePaymentSettings: adminProcedure
      .input(z.object({
        id: z.number(),
        installmentsEnabled: z.boolean(),
        initialPayment: z.string().optional(),
      }))
      .mutation(({ input }) => updateProductPaymentSettings(input.id, { installmentsEnabled: input.installmentsEnabled, initialPayment: input.initialPayment && input.initialPayment !== '' ? input.initialPayment : null })),
  }),

  // ─── Cart ────────────────────────────────────────────────────────────────────
  cart: router({
    get: publicProcedure
      .input(z.object({ sessionId: z.string().optional() }).optional())
      .query(({ ctx, input }) => getCartItems(ctx.user?.id, input?.sessionId)),

    upsert: publicProcedure
      .input(z.object({
        sessionId: z.string().optional(),
        productId: z.number(),
        variantId: z.number().optional(),
        quantity: z.number().min(0),
      }))
      .mutation(({ ctx, input }) =>
        upsertCartItem({ userId: ctx.user?.id, sessionId: input.sessionId, productId: input.productId, variantId: input.variantId, quantity: input.quantity })
      ),

    remove: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const item = await getCartItem(input.id);
        if (!item) throw new TRPCError({ code: 'NOT_FOUND' });
        if (item.userId && item.userId !== ctx.user?.id) throw new TRPCError({ code: 'FORBIDDEN' });
        return removeCartItem(input.id);
      }),

    clear: publicProcedure
      .input(z.object({ sessionId: z.string().optional() }).optional())
      .mutation(({ ctx, input }) => clearCart(ctx.user?.id, input?.sessionId)),
  }),

  // ─── Orders ──────────────────────────────────────────────────────────────────
  orders: router({
    create: publicProcedure
      .input(z.object({
        sessionId: z.string().optional(),
        customerName: z.string().min(2).max(200),
        customerEmail: z.string().email().max(254),
        customerPhone: z.string().max(30).optional(),
        shippingAddress: z.object({ street: z.string().max(300), city: z.string().max(100), state: z.string().max(100), country: z.string().max(100), zip: z.string().max(20) }).optional(),
        subtotal: z.string().regex(/^\d+(\.\d{1,2})?$/),
        total: z.string().regex(/^\d+(\.\d{1,2})?$/),
        notes: z.string().max(1000).optional(),
        paymentMethod: z.string().max(50).optional(),
        // Comprobante enviado desde el checkout (Pago Móvil / Cripto)
        receiptUrl: enlaceWeb.max(4000).optional(),
        paymentReference: evidencia.optional(),
        receiptHolder: evidencia.optional(),
        country: z.string().max(100).optional(),
        referralCode: z.string().max(50).optional(),
        referralCosplayerId: z.number().optional(),
        hasSecretGift: z.boolean().optional(),
        giftCardCode: z.string().max(50).optional(),
        giftCardDiscount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        items: z.array(z.object({
          productId: z.number(),
          variantId: z.number().nullable().optional(),
          productName: z.string().max(256),
          variantName: z.string().max(256).optional(),
          price: z.string().regex(/^\d+(\.\d{1,2})?$/),
          quantity: z.number().min(1).max(999),
          imageUrl: enlaceWeb.max(2048).optional(),
        })).min(1).max(100),
      }))
      .mutation(async ({ ctx, input }) => {
        exigirEvidencia(input);
        // Un cosplayer no puede usar códigos de referido: ni el suyo ni el de
        // un compañero. Si el código no es elegible se descarta y la compra
        // sigue normalmente, sin comisión para nadie.
        let referralCode = input.referralCode;
        if (referralCode) {
          const motivo = await checkReferralEligibility(ctx.user?.id ?? null, referralCode);
          const compradorEsCosplayer = !ctx.user?.id && input.customerEmail
            ? await isCosplayerEmail(input.customerEmail)
            : false;
          if (motivo || compradorEsCosplayer) {
            console.warn(`[Referido] Código descartado (${motivo ?? 'CORREO_DE_COSPLAYER'}) en compra de ${input.customerEmail}`);
            referralCode = undefined;
          }
        }

        // ── Blindaje del checkout ────────────────────────────────────────
        // El precio, el subtotal, el descuento y el total se recalculan contra
        // la base de datos. Lo que manda el navegador NO se usa para dinero:
        // antes se podía enviar un pedido de $48 con total "1.00".
        const validado = await validarPedido({
          items: input.items.map(i => ({
            productId: i.productId,
            variantId: i.variantId ?? undefined,
            quantity: i.quantity,
          })),
          giftCardCode: input.giftCardCode,
          userId: ctx.user?.id ?? null,
        });

        // Se avisa si el importe no coincide con lo que vio el cliente: puede
        // ser un cambio de precio legítimo mientras compraba, o un intento.
        if (Math.abs(parseFloat(input.total) - parseFloat(validado.total)) > 0.01) {
          console.warn(
            `[Checkout] Total distinto al del cliente: enviado ${input.total}, ` +
            `real ${validado.total} — ${input.customerEmail}`
          );
        }

        // El código de descuento se aparta ANTES del pedido: con dos compras a
        // la vez, solo una lo consigue y la otra recibe un error claro (antes
        // se marcaba como usado después y las dos recibían el descuento).
        const codigo = validado.codigo;
        if (codigo && !(await reservarCodigo(codigo))) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Ese código acaba de usarse en otra compra' });
        }

        // Reserva de stock antes de crear el pedido: si algo se agotó en el
        // camino, se falla aquí y no queda un pedido de algo inexistente.
        try {
          await descontarStock(validado.items);
        } catch (e) {
          if (codigo) await liberarCodigo(codigo).catch(() => {});
          throw e;
        }

        // El cosplayer se saca del código ya validado en el servidor. Antes se
        // usaba el id que mandaba el navegador: si el código se descartaba,
        // la comisión se pagaba igual, y cualquiera podía poner otro id.
        const referidor = referralCode ? await getCosplayerByReferralCode(referralCode) : null;
        if (!referidor) referralCode = undefined;

        let order;
        try {
          order = await createOrder({
            ...input,
            referralCode,
            referralCosplayerId: referidor?.id,
            hasSecretGift: !!referidor,
            userId: ctx.user?.id,
            items: validado.items,
            subtotal: validado.subtotal,
            total: validado.total,
            giftCardDiscount: validado.giftCardDiscount,
          });
        } catch (e) {
          // Si el pedido no se pudo guardar, el stock y el código vuelven a su sitio
          await devolverStock(validado.items).catch(() => {});
          if (codigo) await liberarCodigo(codigo).catch(() => {});
          throw e;
        }
        // Constancia de quién usó el código y en qué pedido
        if (codigo) {
          try { await registrarUsoDeCodigo(codigo, ctx.user?.id ?? null, order.id); } catch (e) { console.error('[Checkout] Uso de código:', e); }
        }
        // Clear cart after order
        await clearCart(ctx.user?.id, input.sessionId);
        // Notify owner
        try {
          await notifyOwner({
            title: `Nueva orden — ${order.orderNumber}`,
            content: `
    <h1>Nueva orden recibida</h1>
    <p>Se ha recibido una nueva orden en Isekai World.</p>
    <div class="order-box">
      <p><strong>N° de orden:</strong> ${order.orderNumber}</p>
      <p><strong>Cliente:</strong> ${escaparHtml(input.customerName)}</p>
      <p><strong>Email:</strong> ${escaparHtml(input.customerEmail)}</p>
      <p><strong>Teléfono:</strong> ${escaparHtml(input.customerPhone ?? '—')}</p>
      <p><strong>Total:</strong> $${validado.total} USD</p>
      <p><strong>Método de pago:</strong> ${escaparHtml(PAYMENT_METHOD_LABELS[input.paymentMethod ?? ''] ?? input.paymentMethod ?? '—')}</p>
      ${input.paymentReference ? `<p><strong>Referencia:</strong> ${escaparHtml(input.paymentReference)}</p>` : ''}
      ${input.receiptHolder ? `<p><strong>Titular:</strong> ${escaparHtml(input.receiptHolder)}</p>` : ''}
      ${input.receiptUrl ? `<p><strong>Comprobante:</strong> <a href="${escaparHtml(input.receiptUrl)}">Ver comprobante</a></p>` : ''}
      ${referralCode ? `<p><strong>Código referido:</strong> ${referralCode}</p>` : ''}
    </div>
    <div style="text-align:center">
      <a href="https://www.isekaiworld.co/admin" class="btn">Ver en el panel →</a>
    </div>
  `,
          });
        } catch (e) { console.error("Failed to notify owner:", e); }
        // Admin notification
        try {
          await insertAdminNotification({ type: "new_order", title: "Nuevo pedido", body: `${order.orderNumber} · ${input.customerName} · $${validado.total} USD${input.receiptUrl ? ' · con comprobante' : ''}` });
        } catch (e) { console.error("Failed to insert order notification:", e); }

        // Pagos: Pago Móvil y Cripto (USDT/TRC20) con carga de comprobante — ver shared/payment.ts
        return { ...order, paymentUrl: null as string | null };
      }),

    myOrders: protectedProcedure
      .input(z.object({ limit: z.number().optional(), offset: z.number().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const r = await getOrders({ ...input, userIds: await cuentasDeLaPersona(ctx.user.id) }), dinero = await dineroDe(r.items);
        return { ...r, items: r.items.map(o => ({ ...o, conciliar: dinero.get(o.id)?.conciliar ?? true })) };
      }),

    byNumber: protectedProcedure
      .input(z.object({ orderNumber: z.string().max(64) }))
      .query(async ({ ctx, input }) => {
        const order = await getOrderByNumber(input.orderNumber);
        if (!order) throw new TRPCError({ code: 'NOT_FOUND' });
        if (ctx.user.role !== 'admin' && !(order.userId && (await cuentasDeLaPersona(ctx.user.id)).includes(order.userId))) throw new TRPCError({ code: 'FORBIDDEN' });
        return order;
      }),

    // Admin routes
    adminList: adminProcedure
      .input(z.object({
        status: z.string().optional(),
        limit: z.number().optional(),
        offset: z.number().optional(),
        archived: z.boolean().optional(),
      }).optional())
      .query(async ({ input }) => {
        const r = await getOrders({ limit: 100, ...input });
        // Cada pedido lleva el nombre de lo que pidió el cliente
        const [articulos, dinero] = await Promise.all([articulosDePedidos(r.items.map(o => o.id)), dineroDe(r.items)]);
        return { ...r, items: r.items.map(o => ({ ...o, articulos: articulos.get(o.id) ?? [], dinero: dinero.get(o.id) ?? null })) };
      }),

    /** Archiva o desarchiva un pedido (sigue existiendo, sale de la bandeja activa) */
    /** Elimina para siempre un pedido sin rastro de dinero (duplicados, pruebas). Los demás se archivan */
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => cobro(borrarPedido(input.id))),

    setArchived: adminProcedure
      .input(z.object({ id: z.number(), archived: z.boolean() }))
      .mutation(({ input }) => setOrderArchived(input.id, input.archived)),

    /** Archiva en lote los pedidos entregados o cancelados con cierta antigüedad */
    archiveOld: adminProcedure
      .input(z.object({ days: z.number().min(1).max(3650) }))
      .mutation(async ({ input }) => {
        const before = new Date(Date.now() - input.days * 24 * 60 * 60 * 1000);
        const count = await archiveOldOrders(before);
        return { count };
      }),

    adminById: adminProcedure
      .input(z.object({ id: z.number() }))
      .query(({ input }) => getOrderById(input.id)),

    updateStatus: adminProcedure
      .input(z.object({
        id: z.number(),
        status: z.enum(["pending","preparing","printing","post_printing","packed","shipped","delivered","cancelled"]),
        trackingNumber: z.string().optional(),
        trackingCarrier: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        // Al cancelar, el stock reservado vuelve al inventario
        if (input.status === 'cancelled') {
          try {
            const anterior = await getOrderById(input.id);
            if (anterior && (anterior as any).status !== 'cancelled') {
              // Se excluyen las líneas sin producto del catálogo (cotizaciones
              // a medida): no tienen inventario que devolver.
              const lineas = ((anterior as any).items ?? [])
                .filter((i: any) => i.productId)
                .map((i: any) => ({
                  productId: i.productId,
                  variantId: i.variantId ?? null,
                  quantity: i.quantity,
                }));
              if (lineas.length) await devolverStock(lineas);
            }
          } catch (e) { console.error('[Pedido] No se pudo devolver el stock:', e); }
        }

        await updateOrderStatus(input.id, input.status, input.trackingNumber, input.trackingCarrier);

        const STATUS_MESSAGES: Record<string, { title: string; body: string }> = {
          pending:       { title: "Orden recibida",    body: "Hemos recibido tu pedido" },
          preparing:     { title: "En preparación",    body: "Tu pedido está siendo preparado" },
          printing:      { title: "En impresión 3D",   body: "Tu pedido está en proceso de impresión" },
          post_printing: { title: "Post impresión",    body: "Tu pedido completó la impresión" },
          packed:        { title: "Empacado",          body: "Tu pedido está listo para envío" },
          shipped:       { title: "¡Enviado!",         body: `Tu pedido está en camino. Guía: ${input.trackingNumber ?? "—"} — ${input.trackingCarrier ?? "—"}` },
          delivered:     { title: "¡Entregado!",       body: "Tu pedido fue entregado exitosamente" },
        };

        const msg = STATUS_MESSAGES[input.status];
        if (!msg) return;

        const order = await getOrderById(input.id);
        if (!order) return;

        if (order.userId) {
          try {
            await insertOrderNotification({
              userId: order.userId,
              orderId: order.id,
              orderNumber: order.orderNumber,
              type: input.status,
              title: msg.title,
              body: msg.body,
            });
          } catch (e) { console.error("Failed to insert order notification:", e); }
        }

        try {
          await notifyCustomerOrderStatus(order.customerEmail, order.customerName, order.orderNumber, msg.title, msg.body);
        } catch (e) { console.error("Failed to send customer email:", e); }

        if (order.userId && io) {
          io.to(`user:${order.userId}`).emit("order:updated", {
            orderId: order.id,
            status: input.status,
          });
          io.to(`user:${order.userId}`).emit("notification:new");
        }
      }),

    submitReceipt: protectedProcedure
      .input(z.object({
        orderId: z.number(),
        receiptUrl: enlaceWeb.max(4000),
        paymentReference: evidencia.min(1),
        receiptHolder: evidencia.min(1),
      }))
      .mutation(async ({ ctx, input }) => {
        exigirEvidencia(input);
        const order = await getOrderById(input.orderId);
        if (!order) throw new TRPCError({ code: "NOT_FOUND" });
        if (!order.userId || !(await cuentasDeLaPersona(ctx.user.id)).includes(order.userId)) throw new TRPCError({ code: "FORBIDDEN" });
        // Un pago ya aprobado no vuelve a «en revisión» por subir otro comprobante
        if (order.paymentStatus === "approved") throw new TRPCError({ code: "BAD_REQUEST", message: "Este pedido ya está pagado" });
        const { repetido } = await cobro(submitOrderReceipt(input.orderId, input));
        if (repetido) return { success: true };   // el mismo comprobante otra vez: sin avisar de nuevo
        try {
          await insertAdminNotification({ type: "new_order", title: "Comprobante recibido", body: `Pedido ${order.orderNumber} · ${ctx.user.name ?? ctx.user.email}` });
        } catch { /* non-critical */ }
        try {
          await notifyOwner({ title: `Comprobante: ${order.orderNumber}`, content: `${ctx.user.name ?? ctx.user.email} subió su comprobante de pago. Ref: ${escaparHtml(input.paymentReference)}` });
        } catch { /* non-critical */ }
        return { success: true };
      }),

    verifyPayment: adminProcedure
      .input(z.object({
        orderId: z.number(), approved: z.boolean(),
        /** La que vino con lo que se mostró: si el pago cambió desde entonces, no se decide nada */
        revision: z.string("Recarga la página para revisar este pago").regex(/^[0-9a-f]{64}$/, "Recarga la página para revisar este pago"),
        /** Lo que de verdad llegó, confirmado por quien aprueba */
        monto: z.number().nonnegative().finite().optional(),
        resolver,
      }))
      .mutation(async ({ input, ctx }) => {
        const order = await getOrderById(input.orderId);
        if (!order) throw new TRPCError({ code: "NOT_FOUND" });
        // Aprueba el monto confirmado y, si completa el pedido, acredita la comisión: todo junto
        const resultado = await cobro(verifyOrderPayment(input.orderId, input.approved, { ...input, resolucion: resolucionDe(input.resolver, ctx.user) }));
        if (resultado.repetido) return { success: true, repetido: true };   // ya estaba resuelto: sin avisar otra vez
        const title = input.approved ? "Pago aprobado" : "Pago rechazado";
        const body = input.approved
          ? "Tu pago fue verificado. ¡Estamos preparando tu pedido!"
          : "Tu pago fue rechazado. Contáctanos para más información.";
        if (order.userId) {
          try {
            await insertOrderNotification({ userId: order.userId, orderId: order.id, orderNumber: order.orderNumber, type: "payment", title, body });
          } catch { /* non-critical */ }
          if (io) {
            io.to(`user:${order.userId}`).emit("order:updated", { orderId: order.id, status: input.approved && order.status === "pending" ? "preparing" : order.status });
            io.to(`user:${order.userId}`).emit("notification:new");
          }
        }
        try {
          await notifyCustomerOrderStatus(order.customerEmail, order.customerName, order.orderNumber, title, body);
        } catch { /* non-critical */ }

        return { success: true, repetido: false };
      }),

    pendingCount: adminProcedure.query(() => getPendingOrdersCount()),
    pendingPaymentsCount: adminProcedure.query(() => getPendingPaymentsCount()),
    /** Lo que espera al equipo, con las reglas de la bandeja «Por atender» */
    resumenPendientes: adminProcedure.query(() => resumenPendientesPedidos()),

    adminPayments: adminProcedure
      .input(z.object({ paymentStatus: z.string().optional() }).optional())
      .query(({ input }) => getOrdersByPaymentStatus(input?.paymentStatus)),

    createManual: adminProcedure
      .input(z.object({
        customerName: z.string().min(1).max(256),
        customerEmail: z.string().email(),
        customerPhone: z.string().optional(),
        userId: z.number().optional(),
        items: z.array(z.object({
          productName: z.string().min(1).max(256),
          quantity: z.number().int().min(1).max(999),
          price: precioUsd,
        })).max(100),
        total: z.string(),
        notes: z.string().optional(),
        paymentStatus: z.enum(['pending', 'partial', 'approved']).default('approved'),
        amountPaid: precioUsd.optional(),
        clave: claveCobro,
        /** Cómo pagó (para el registro del abono y la contabilidad) */
        paymentMethod: z.string().max(50).optional(),
        paymentReference: z.string().max(250).optional(),
        resolver,
        referralCode: z.string().optional(),
      }))
      .mutation(async ({ input: entrada, ctx }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' });
        // El total sale de los artículos, no de lo que diga el navegador
        const totalCalculado = entrada.items.reduce((a, i) => a + centavos(i.price) * i.quantity, 0) / 100;
        if (entrada.items.length === 0 || totalCalculado <= 0) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Agrega al menos un artículo con precio' });
        const pagadoNum = parseFloat(entrada.amountPaid ?? '0') || 0;
        if (entrada.paymentStatus === 'partial' && (pagadoNum <= 0 || pagadoNum >= totalCalculado)) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `El abono debe ser mayor que 0 y menor que el total ($${totalCalculado.toFixed(2)})` });
        }
        const input = { ...entrada, total: totalCalculado.toFixed(2), amountPaid: entrada.paymentStatus === 'partial' ? pagadoNum.toFixed(2) : entrada.paymentStatus === 'approved' ? totalCalculado.toFixed(2) : '0' };

        // Pre-resolver cosplayer referidor (evita doble lookup)
        // Misma regla en las órdenes creadas a mano desde el panel
        let referralCosplayer = input.referralCode
          ? await getCosplayerByReferralCode(input.referralCode)
          : null;
        if (referralCosplayer && input.customerEmail && await isCosplayerEmail(input.customerEmail)) {
          console.warn(`[Referido] Código descartado: ${input.customerEmail} es cosplayer del Guild`);
          referralCosplayer = null;
        }

        // El pedido, sus artículos, su cobro y la comisión se guardan juntos: si algo falla, no queda nada
        let creado: Awaited<ReturnType<typeof crearPedidoCobrado>>;
        try {
          creado = await crearPedidoCobrado({
            clave: input.clave,
            pedido: {
              userId: input.userId ?? null,
              customerName: input.customerName,
              customerEmail: input.customerEmail,
              customerPhone: input.customerPhone ?? '',
              // Objeto, no texto: la columna es JSON y un texto quedaba guardado dos veces codificado
              shippingAddress: { street: '', city: '', state: '', country: '', zip: '' },
              subtotal: input.total,
              total: input.total,
              status: 'pending',
              notes: input.notes ?? '',
              referralCode: input.referralCode ?? null,
              referralCosplayerId: referralCosplayer?.id ?? null,
              hasSecretGift: !!input.referralCode,
            },
            cobrado: centavos(input.amountPaid),
            metodo: input.paymentMethod,
            referencia: input.paymentReference,
            resolucion: resolucionDe(input.resolver, ctx.user),
            articulos: input.items.map(item => ({ productName: item.productName, quantity: item.quantity, price: item.price })),
          });
        } catch (err) {
          if (err instanceof CobroNoValido || err instanceof CobrosCerrados) return cobro(Promise.reject(err));
          console.error('[createManual] Error insertando orden:', (err as Error)?.message);
          throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Error al crear la orden' });
        }

        const { orderNumber, id: newOrderId } = creado;
        // La misma venta enviada otra vez: ya está guardada y ya se avisó
        if (creado.repetido) return { success: true, orderNumber, id: newOrderId, repetido: true };

        // Email al cliente
        const { escaparHtml } = await import('./guildAvisos');
        const itemsList = input.items
          .map(i => `<p>• ${escaparHtml(i.productName)} ×${i.quantity} — $${parseFloat(i.price).toFixed(2)} USD</p>`)
          .join('');

        await sendEmail(
          input.customerEmail,
          `Tu pedido ${orderNumber} ha sido creado — Isekai World`,
          `
        <h1>¡Tu pedido está confirmado!</h1>
        <p>Hola <strong>${escaparHtml(input.customerName)}</strong>, hemos creado tu pedido en Isekai World.</p>
        <div class="order-box">
          <p><strong>N° de orden:</strong> <span class="highlight">${orderNumber}</span></p>
          <p><strong>Productos:</strong></p>
          ${itemsList}
          <p style="margin-top:8px"><strong>Total:</strong> $${parseFloat(input.total).toFixed(2)} USD</p>
          ${input.notes ? `<p><strong>Notas:</strong> ${escaparHtml(input.notes)}</p>` : ''}
        </div>
        <p>Puedes seguir el estado de tu pedido en tiempo real desde tu cuenta.</p>
        <div style="text-align:center">
          <a href="${enlaceTienda("/account")}" class="btn">Ver mi pedido →</a>
        </div>
      `,
          `Tu pedido ${orderNumber} fue confirmado`
        );

        // Notificación interna admin
        await insertAdminNotification({
          type: 'new_order',
          title: `Pedido manual creado`,
          body: `${orderNumber} — ${input.customerName} · $${parseFloat(input.total).toFixed(2)} USD`,
        });

        return { success: true, orderNumber, id: newOrderId, repetido: false };
      }),

    /** El estado del pago ya no se marca a mano: sale de los cobros anotados. La ruta explica qué hacer */
    updatePaymentStatus: adminProcedure
      .input(z.object({ orderId: z.number(), paymentStatus: z.enum(['pending', 'partial', 'approved']) }))
      .mutation(async ({ input }) => {
        await cobro(comprobarEstadoDePago(input.orderId, input.paymentStatus));
        return { success: true };
      }),

    /** Abonos pendientes de verificar (los que sube el cliente) */
    abonosPendientes: adminProcedure.query(() => getAbonosPendientes()),

    /** Historial de abonos de un pedido */
    abonosDe: adminProcedure
      .input(z.object({ orderId: z.number() }))
      .query(({ input }) => getAbonos(input.orderId)),

    /** Aprueba un abono que subió el cliente. La comisión, si completa el pago, la acredita cobros.ts */
    aprobarAbono: adminProcedure
      .input(z.object({ id: z.number(), monto: z.number("Recarga la página para revisar este abono").positive().finite(), resolver }))
      .mutation(({ input, ctx }) => cobro(aprobarAbono(input.id, { monto: input.monto, resolucion: resolucionDe(input.resolver, ctx.user) }))),

    rechazarAbono: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => cobro(rechazarAbono(input.id))),

    /** Suma un abono al pedido y ajusta el estado automáticamente */
    registrarAbono: adminProcedure
      .input(z.object({
        orderId: z.number(),
        monto: z.number().positive().finite(),
        nota: z.string().max(200).optional(),
        metodo: z.string().max(50).optional(),
        referencia: z.string().max(250).optional(),
        clave: claveCobro,
        resolver,
      }))
      .mutation(({ input: { orderId, monto, resolver: x, ...d }, ctx }) => cobro(registrarAbono(orderId, monto, { ...d, resolucion: resolucionDe(x, ctx.user) }))),

    uploadReceipt: protectedProcedure
      .input(z.object({ fileName: z.string().max(256), fileType: z.string().max(100), fileBase64: z.string() }))
      .mutation(({ input }) => guardarComprobante(input)),

    /**
     * Subida de comprobante desde el checkout, sin sesión iniciada.
     * El checkout permite comprar como invitado, así que no puede exigir login.
     * Protegido por validateUpload (tipo MIME + magic bytes + 10 MB) y por el
     * rate limit de /api/trpc en server/_core/index.ts.
     */
    uploadReceiptPublic: publicProcedure
      .input(z.object({ fileName: z.string().max(256), fileType: z.string().max(100), fileBase64: z.string().max(15_000_000) }))
      .mutation(({ input }) => guardarComprobante(input)),
  }),

  // ─── Installments ────────────────────────────────────────────────────────────
  installments: router({
    createPlan: protectedProcedure
      .input(z.object({
        productId: z.number(),
        productName: z.string(),
        totalAmount: z.string().refine(v => parseFloat(v) >= 150, { message: "CredIsekai solo aplica para montos ≥ $150 USD" }),
        amountPaid: z.string(),
        installments: z.union([z.literal(2), z.literal(3)]),
      }))
      .mutation(async ({ ctx, input }) => {
        // El precio sale del catálogo y nada cuenta como pagado hasta que se verifica
        const p = await getProductById(input.productId);
        if (!p || !p.installmentsEnabled) throw new TRPCError({ code: "BAD_REQUEST", message: "Este producto no se puede pagar en cuotas" });
        if (parseFloat(String(p.price)) < 150) throw new TRPCError({ code: "BAD_REQUEST", message: "CredIsekai solo aplica para montos desde $150 USD" });
        return createInstallmentPlan({ productId: p.id, productName: p.name, totalAmount: String(p.price), amountPaid: "0.00", installments: input.installments, userId: ctx.user.id });
      }),

    submitPayment: protectedProcedure
      .input(z.object({
        planId: z.number(),
        amount: z.string(),
        paymentReference: z.string().min(1),
        receiptUrl: enlaceWeb,
        receiptHolder: z.string().min(1),
        paymentMethod: z.string().min(1),
      }))
      .mutation(async ({ ctx, input }) => {
        const plans = await getMyInstallmentPlans(ctx.user.id);
        const plan = plans.find(p => p.id === input.planId);
        if (!plan) throw new TRPCError({ code: "NOT_FOUND" });
        await submitInstallmentPayment(input);
        try {
          await insertAdminNotification({ type: "new_order", title: "Cuota recibida", body: `${ctx.user.name ?? ctx.user.email} · ${plan.productName}` });
        } catch { /* non-critical */ }
        return { success: true };
      }),

    getMyPlans: protectedProcedure
      .query(({ ctx }) => getMyInstallmentPlans(ctx.user.id)),

    verifyPayment: adminProcedure
      .input(z.object({ paymentId: z.number(), approved: z.boolean() }))
      .mutation(({ input }) => verifyInstallmentPayment(input.paymentId, input.approved)),

    adminList: adminProcedure
      .query(() => getAllInstallmentPlans()),
  }),

  // ─── Contador de ganancias ───────────────────────────────────────────────────
  revenue: router({
    /** Marca desde cuándo cuenta el dashboard. No borra ni altera pedidos. */
    reset: adminProcedure.mutation(async () => {
      await upsertSetting('revenue_reset_at', new Date().toISOString());
      return { resetAt: new Date().toISOString() };
    }),
    /** Vuelve a contar desde el principio */
    undoReset: adminProcedure.mutation(async () => {
      await upsertSetting('revenue_reset_at', '');
      return { resetAt: null };
    }),
  }),

  // ─── Media Library ───────────────────────────────────────────────────────────
  media: router({
    list: adminProcedure.query(() => listMediaAssets({ limit: 200 })),

    /** Puebla la biblioteca con las imágenes ya asignadas en el sitio */
    importExisting: adminProcedure.mutation(() => importExistingMedia()),

    upload: adminProcedure
      .input(z.object({ fileName: z.string().max(256), contentType: z.string().max(100), base64Data: z.string() }))
      .mutation(async ({ input }) => {
        const buffer = Buffer.from(input.base64Data, "base64");
        validateUpload(input.contentType, buffer, { svg: true });
        const storageKey = `media/${Date.now()}-${input.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { url } = await storagePut(storageKey, buffer, input.contentType);
        return insertMediaAsset({
          url,
          storageKey,
          fileName: input.fileName,
          mimeType: input.contentType,
          sizeBytes: buffer.length,
        });
      }),

    updateAlt: adminProcedure
      .input(z.object({ id: z.number(), altText: z.string().max(512) }))
      .mutation(({ input }) => updateMediaAlt(input.id, input.altText)),

    /** Dónde se está usando este archivo (para avisar antes de borrarlo) */
    usage: adminProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => {
        const asset = await getMediaAsset(input.id);
        if (!asset) return { keys: [] as string[] };
        return { keys: await findSettingsUsingUrl(asset.url) };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const asset = await getMediaAsset(input.id);
        if (!asset) throw new TRPCError({ code: "NOT_FOUND", message: "Archivo no encontrado" });
        let storageDeleted = true;
        try {
          await storageDelete(asset.storageKey);
        } catch (e) {
          console.error("[Media] No se pudo borrar de R2:", e);
          storageDeleted = false;
        }
        await deleteMediaAsset(input.id);
        return { storageDeleted };
      }),
  }),

  // ─── Site Settings ────────────────────────────────────────────────────────────────────────────────────────
  settings: router({
    // Para cualquiera, sin sesión: solo lo que la web dibuja, y cuando toca (ajustesPublicos.ts)
    getAll: publicProcedure.query(async () => ajustesPublicos(await getAllSettings(), jefeDerrotado)),

    // El administrador los ve todos, con los privados; un gestor, solo los de sus apps
    getAdmin: adminProcedure.query(async ({ ctx }) => ajustesDelPanel(ctx.user, await getAllSettings())),

    // Admin: update a setting key/value pair (validates non-empty value)
    upsert: adminProcedure
      // El valor puede ir VACÍO: es la forma de quitar una imagen asignada
      // (banners, slides del hero, etc.). Antes se exigía min(1) y el botón
      // "Quitar" del gestor de medios no hacía nada.
      .input(z.object({ key: z.string().min(1), value: z.string().max(4096) }))
      .mutation(({ input }) => upsertSetting(input.key, input.value)),

    // Proxy Instagram Basic Display API to avoid CORS (token stays server-side)
    instagramFeed: publicProcedure.query(async () => {
      const settings = await getAllSettings();
      const token = settings["instagram_access_token"];
      if (!token) return { posts: [], configured: false };
      try {
        const res = await fetch(
          `https://graph.instagram.com/me/media?fields=id,media_type,media_url,thumbnail_url,permalink,caption&limit=8&access_token=${token}`
        );
        if (!res.ok) return { posts: [], configured: true, error: "Token invalid or expired" };
        const data = await res.json() as { data?: Array<{ id: string; media_type: string; media_url: string; thumbnail_url?: string; permalink: string; caption?: string }> };
        const posts = (data.data ?? []).filter((p) => p.media_type === "IMAGE" || p.media_type === "CAROUSEL_ALBUM");
        return { posts, configured: true };
      } catch (e) {
        return { posts: [], configured: true, error: "Failed to fetch feed" };
      }
    }),
  }),

  // ─── Notificaciones push de la app instalada ─────────────────────────────────
  push: router({
    clave: publicProcedure.query(() => clavePublicaPush()),
    suscribir: protectedProcedure
      .input(z.object({
        endpoint: enlaceWeb.max(600).refine(u => u.startsWith("https://"), "Endpoint no válido"),
        keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
      }))
      .mutation(({ input, ctx }) => guardarSuscripcion(ctx.user.id, input, String(ctx.req.headers["user-agent"] ?? ""))),
    desuscribir: protectedProcedure
      .input(z.object({ endpoint: z.string().max(600) }))
      .mutation(({ input, ctx }) => borrarSuscripcion(ctx.user.id, input.endpoint)),
    /** Envía una notificación de prueba a los dispositivos de quien la pide */
    probar: protectedProcedure.mutation(async ({ ctx }) => ({
      enviados: await enviarPushAUsuarios([ctx.user.id], {
        titulo: "✅ Notificaciones activadas",
        cuerpo: "Así te llegarán los avisos de Isekai World, aunque la app esté cerrada.",
        url: ctx.user.role === "admin" ? "/admin" : "/",
        etiqueta: "prueba",
      }),
    })),
  }),

  // ─── Campañas de correo (solo administradores) ──────────────────────────────
  campanas: router({
    estadisticas: adminProcedure.query(() => estadisticasAudiencia()),
    listar: adminProcedure.query(() => listarCampanas()),
    guardar: adminProcedure
      .input(campanaInput.extend({ id: z.number().int().positive().optional() }))
      .mutation(({ input, ctx }) => guardarCampana(input, ctx.user.id)),
    borrar: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(({ input }) => borrarCampana(input.id)),
    vistaPrevia: adminProcedure
      .input(campanaInput)
      .query(({ input }) => vistaPreviaCampana(input)),
    enviarPrueba: adminProcedure
      .input(campanaInput)
      .mutation(async ({ input, ctx }) => {
        // Máximo 10 pruebas por minuto por administrador
        const ahora = Date.now();
        const lista = (pruebasRecientes.get(ctx.user.id) ?? []).filter(t => ahora - t < 60_000);
        if (lista.length >= 10) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Espera un minuto antes de enviar otra prueba" });
        pruebasRecientes.set(ctx.user.id, [...lista, ahora]);
        try {
          return await enviarPruebaCampana(input, ctx.user.email ?? "");
        } catch (e: any) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e?.message ?? "No se pudo enviar la prueba" });
        }
      }),
    enviar: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(({ input }) => lanzarCampana(input.id)),
  }),

  // ─── Patrocinantes: carrusel de banners en la zona del cazador ──────────────
  patrocinantes: router({
    publicos: publicProcedure.query(() => patro.listarPublicos()),
    /** Carrusel de aliados de la tienda: los patrocinantes con «Mostrar en la tienda» */
    aliadosTienda: publicProcedure.query(() => patro.aliadosTienda()),
    todos: adminProcedure.query(() => patro.listarTodos()),
    guardar: adminProcedure
      .input(z.object({
        id: z.number().int().positive().optional(),
        nombre: z.string().trim().min(1).max(120),
        imagenUrl: z.string().trim().url().max(500).refine(u => /^https:\/\//i.test(u), "La imagen debe ser https"),
        enlace: z.string().trim().max(500).refine(u => u === "" || /^https:\/\//i.test(u), "El enlace debe empezar con https://").optional().nullable(),
        activo: z.boolean().optional(),
        enTienda: z.boolean().optional(),
        // Perfil de la marca en el Level Pass
        logoUrl: z.string().trim().max(500).refine(u => u === "" || /^https:\/\//i.test(u), "El logo debe ser https").optional().nullable(),
        descripcion: z.string().trim().max(800).optional().nullable(),
        categoria: z.string().trim().max(60).optional().nullable(),
        beneficio: z.string().trim().max(200).optional().nullable(),
        ubicacion: z.string().trim().max(120).optional().nullable(),
        instagram: z.string().trim().max(300).optional().nullable(),
        tiktok: z.string().trim().max(300).optional().nullable(),
        facebook: z.string().trim().max(300).optional().nullable(),
        youtube: z.string().trim().max(300).optional().nullable(),
        x: z.string().trim().max(300).optional().nullable(),
        whatsapp: z.string().trim().max(300).optional().nullable(),
        correoContacto: z.string().trim().toLowerCase().email("Revisa el correo de contacto").max(320).optional().nullable().or(z.literal("").transform(() => null)),
      }))
      .mutation(async ({ input }) => {
        try { return await patro.guardar(input); }
        catch (e: any) { if (/WhatsApp/.test(e?.message ?? "")) throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); throw e; }
      }),
    borrar: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ input }) => patro.borrar(input.id)),
    ordenar: adminProcedure.input(z.object({ ids: z.array(z.number().int().positive()).max(100) })).mutation(({ input }) => patro.ordenar(input.ids)),
    reiniciar: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ input }) => patro.reiniciarEstadisticas(input.id)),
    registrar: publicProcedure
      .input(z.object({ tipo: z.enum(["vista", "clic"]), ids: z.array(z.number().int().positive()).max(20) }))
      .mutation(({ input, ctx }) => patro.registrar(input.tipo, input.ids, clientIp(ctx.req))),

    // Equipo: los beneficios que proponen las marcas desde su portal
    beneficiosPendientes: adminProcedure.query(async () => (await import("./marcas")).beneficiosPendientes()),
    aprobarBeneficio: adminProcedure.input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./marcas")).aprobarBeneficio(input.id); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    rechazarBeneficio: adminProcedure.input(z.object({ id: z.number().int().positive(), motivo: z.string().trim().min(5, "Escribe el motivo: se le envía a la marca").max(300) }))
      .mutation(async ({ input }) => {
        try { return await (await import("./marcas")).rechazarBeneficio(input.id, input.motivo); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    invitar: adminProcedure.input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./marcas")).invitarMarca(input.id); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
  }),

  /**
   * Portal de las marcas (marcas.isekaiworld.co). Entra quien sea el correo
   * de contacto de una marca; el administrador puede ver cualquiera.
   */
  marca: router({
    yo: protectedProcedure
      .input(z.object({ marcaId: z.number().int().positive().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const m = await import("./marcas");
        const esAdmin = ctx.user.role === "admin";
        const mias = esAdmin ? await m.todasLasMarcas() : await m.marcasDeCorreo(ctx.user.email ?? "");
        if (mias.length === 0) return { marcas: [], panel: null, esAdmin, correo: ctx.user.email ?? null };
        const id = mias.some(x => x.id === input?.marcaId) ? input!.marcaId! : mias[0].id;
        return { marcas: mias, panel: await m.panelDeMarca(id), esAdmin, correo: ctx.user.email ?? null };
      }),
    guardar: protectedProcedure
      .input(z.object({
        marcaId: z.number().int().positive(),
        nombre: z.string().trim().min(1).max(120),
        imagenUrl: z.string().trim().url().max(500).refine(u => /^https:\/\//i.test(u), "El banner debe ser https"),
        logoUrl: z.string().trim().max(500).refine(u => u === "" || /^https:\/\//i.test(u), "El logo debe ser https").optional().nullable(),
        enlace: z.string().trim().max(500).refine(u => u === "" || /^https:\/\//i.test(u), "El sitio web debe empezar con https://").optional().nullable(),
        descripcion: z.string().trim().max(800).optional().nullable(),
        categoria: z.string().trim().max(60).optional().nullable(),
        ubicacion: z.string().trim().max(120).optional().nullable(),
        instagram: z.string().trim().max(300).optional().nullable(),
        tiktok: z.string().trim().max(300).optional().nullable(),
        facebook: z.string().trim().max(300).optional().nullable(),
        youtube: z.string().trim().max(300).optional().nullable(),
        x: z.string().trim().max(300).optional().nullable(),
        whatsapp: z.string().trim().max(300).optional().nullable(),
      }))
      .mutation(async ({ ctx, input }) => {
        const { marcaId, ...datos } = input;
        await exigirMarca(ctx.user, marcaId);
        // La marca edita su perfil; el beneficio del panel y si está visible los decide el equipo
        try { return await patro.guardar({ id: marcaId, ...datos, enlace: datos.enlace || null }); }
        catch (e: any) { if (/WhatsApp/.test(e?.message ?? "")) throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); throw e; }
      }),
    subirImagen: protectedProcedure
      .input(z.object({ marcaId: z.number().int().positive(), fileName: z.string().max(256), contentType: z.string().max(100), base64Data: z.string().max(14_000_000) }))
      .mutation(async ({ ctx, input }) => {
        await exigirMarca(ctx.user, input.marcaId);
        const buffer = Buffer.from(input.base64Data, "base64");
        validateUpload(input.contentType, buffer);
        if (!input.contentType.startsWith("image/")) throw new TRPCError({ code: "BAD_REQUEST", message: "Sube una imagen" });
        const key = `marcas/${input.marcaId}/${Date.now()}-${input.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { url } = await storagePut(key, buffer, input.contentType);
        return { url };
      }),
    proponer: protectedProcedure
      .input(z.object({ marcaId: z.number().int().positive(), publico: z.enum(["pass", "guild"]), texto: z.string().max(200) }))
      .mutation(async ({ ctx, input }) => {
        await exigirMarca(ctx.user, input.marcaId);
        try { return await (await import("./marcas")).proponerBeneficio(input.marcaId, input.publico, input.texto); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    activar: protectedProcedure
      .input(z.object({ marcaId: z.number().int().positive(), publico: z.enum(["pass", "guild"]), activo: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        await exigirMarca(ctx.user, input.marcaId);
        try { return await (await import("./marcas")).activarBeneficio(input.marcaId, input.publico, input.activo); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    validar: protectedProcedure
      .input(z.object({ marcaId: z.number().int().positive(), codigo: z.string().trim().min(3).max(300), carnet: z.string().trim().max(300).optional() }))
      .mutation(async ({ ctx, input }) => {
        await exigirMarca(ctx.user, input.marcaId);
        if (!limitarPorUsuario(`marca-validar:${ctx.user.id}`, 120, 60 * 60 * 1000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Espera unos minutos." });
        try { return await (await import("./marcas")).validarCanje(input.marcaId, input.codigo, ctx.user.id, input.carnet); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Paso 1 con un cosplayer: escanear su carnet */
    leerCarnet: protectedProcedure
      .input(z.object({ marcaId: z.number().int().positive(), codigo: z.string().trim().min(3).max(300) }))
      .mutation(async ({ ctx, input }) => {
        await exigirMarca(ctx.user, input.marcaId);
        if (!limitarPorUsuario(`marca-validar:${ctx.user.id}`, 120, 60 * 60 * 1000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Espera unos minutos." });
        try { return await (await import("./marcas")).leerCarnetEnStand(input.marcaId, input.codigo); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
  }),

  // ─── World Fest: rueda de prensa (confirmar asistencia sin registro) ─────────
  // ─── Venta de stands del Fest ─────────────────────────────────────────────
  /** Compra de boletos por la web */
  boletosOnline: router({
    // La venta está en la app de Boletería. Aquí quedan las compras hechas antes en esta web
    estado: publicProcedure
      .input(z.object({ clave: z.string().regex(/^[A-Za-z0-9]{16,40}$/) }))
      .query(async ({ input }) => (await import("./boletosOnline")).estadoOrden(input.clave)),
    verificar: publicProcedure
      .input(z.object({ clave: z.string().regex(/^[A-Za-z0-9]{16,40}$/), transactionId: z.string().trim().min(8).max(80).transform(v => v.replace(/[<>\s]/g, "")) }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`boleto-verif:${clientIp(ctx.req)}`, 20, 30 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Espera unos minutos." });
        }
        try { return await (await import("./boletosOnline")).reintentarVerificacion(input.clave, input.transactionId); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    boleto: publicProcedure
      .input(z.object({ token: z.string().regex(/^[A-Za-z0-9]{20,64}$/) }))
      .query(async ({ input }) => (await import("./boletosOnline")).boletoPublico(input.token)),
    // ── Administrador ──
    ordenes: adminProcedure.query(async () => (await import("./boletosOnline")).panelOrdenes()),
    revisar: adminProcedure
      .input(z.object({ id: z.number().int().positive(), aprobar: z.boolean(), vista: z.string().max(120).default("") }))
      .mutation(async ({ input }) => {
        const m = await import("./boletosOnline");
        try { return input.aprobar ? await m.aprobarOrden(input.id, { vista: input.vista }) : await m.rechazarOrden(input.id); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
  }),

  /** Tiendas con stand: cupo de boletos, comisión y misiones del Level Pass */
  standTienda: router({
    miPanel: protectedProcedure.query(async ({ ctx }) => {
      const p = await permisosDe(ctx.user);
      const t = await tiendaDeSesion(p);
      if (!t || !t.plan) return null;
      const m = await import("./standTiendas");
      return { cupo: await m.estadoCupo(t), misiones: await m.misMisiones(t), parteParaS: m.PARTE_PARA_RANGO_S };
    }),
    crearMision: protectedProcedure
      .input(z.object({
        nombre: z.string().trim().min(4).max(80).transform(v => v.replace(/[<>]/g, "")),
        descripcion: z.string().trim().min(10).max(300).transform(v => v.replace(/[<>]/g, "")),
        confirmo: z.literal(true),
      }))
      .mutation(async ({ ctx, input }) => {
        const t = await tiendaDeSesion(await permisosDe(ctx.user));
        if (!t || !t.plan) throw new TRPCError({ code: "FORBIDDEN", message: "Solo para tiendas con stand en el Fest" });
        try { return await (await import("./standTiendas")).crearMision(t, input); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    comprarExtra: protectedProcedure
      .input(z.object({
        cantidad: z.number().int().min(1).max(4),
        metodo: z.enum(["pago_movil", "crypto", "efectivo"]),
        referencia: z.string().trim().min(3).max(120).transform(v => v.replace(/[<>]/g, "")),
        comprobanteUrl: enlaceWeb.max(600).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!limitarPorUsuario(`mision-extra:${ctx.user.id}`, 10, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiadas solicitudes. Intenta más tarde." });
        }
        const t = await tiendaDeSesion(await permisosDe(ctx.user));
        if (!t || !t.plan) throw new TRPCError({ code: "FORBIDDEN", message: "Solo para tiendas con stand en el Fest" });
        try { return await (await import("./standTiendas")).comprarMisionesExtra(t, input); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    // ── Administrador ──
    comisiones: adminProcedure.query(async () => (await import("./standTiendas")).comisionesPorTienda()),
    extras: adminProcedure.query(async () => (await import("./standTiendas")).panelExtras()),
    revisarExtra: adminProcedure
      .input(z.object({ id: z.number().int().positive(), aprobar: z.boolean() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./standTiendas")).revisarExtra(input.id, input.aprobar); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    sincronizar: adminProcedure.mutation(async () => { await (await import("./standTiendas")).sincronizarTiendasDeStands(); return { ok: true }; }),
    reenviarAviso: adminProcedure.input(z.object({ storeId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./standTiendas")).reenviarAviso(input.storeId); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
  }),

  // ─── Avisos de pagos por Telegram ──────────────────────────────────────────
  // Este grupo no está en permisosAdmin.ts a propósito: solo lo usa el
  // administrador con acceso completo, nunca un gestor.
  avisosPagos: router({
    estado: adminProcedure.query(async () => (await import("./avisosTelegram")).estadoAvisos()),
    enlazar: adminProcedure.mutation(async ({ ctx }) => {
      if (!limitarPorUsuario(`telegram-enlace:${ctx.user.id}`, 10, 60 * 60 * 1000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Intenta más tarde." });
      try { return await (await import("./telegramEnlace")).iniciarEnlace(ctx.user.id); }
      catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: mensajeSeguro(e) }); }
    }),
    comprobar: adminProcedure.mutation(async ({ ctx }) => {
      try { return await (await import("./telegramEnlace")).comprobarEnlace(ctx.user.id); }
      catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: mensajeSeguro(e) }); }
    }),
    probar: adminProcedure.mutation(async ({ ctx }) => {
      if (!limitarPorUsuario(`telegram-prueba:${ctx.user.id}`, 5, 60 * 60 * 1000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiadas pruebas. Intenta más tarde." });
      try { return await (await import("./avisosTelegram")).enviarPrueba(); }
      catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: mensajeSeguro(e) }); }
    }),
  }),

  stands: router({
    /** Mapa y disponibles (público, sin datos de compradores) */
    publico: publicProcedure.query(async () => {
      const { standsPublicos, TIPOS_STAND, ABONO_PCT } = await import("./stands");
      const { DIAS_SALDO } = await import("../shared/stands");
      const r = await standsPublicos();
      const { casheaConfig } = await import("./standSaldo");
      const { whatsappDeVentas } = await import("./standCashea");
      const activo = casheaConfig().activo;
      return { ...r, tipos: TIPOS_STAND, abonoPct: ABONO_PCT, diasSaldo: DIAS_SALDO, cashea: { activo, porWhatsapp: !activo && Boolean(await whatsappDeVentas()) } };
    }),
    solicitar: publicProcedure
      .input(z.object({
        standId: z.number().int().positive(),
        negocio: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        contacto: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        email: z.string().trim().toLowerCase().email().max(320),
        whatsapp: z.string().trim().max(40).transform(v => (v.trim().startsWith("+") ? "+" : "") + v.replace(/[^0-9]/g, ""))
          .refine(v => { const d = v.replace(/\D/g, "").length; return d >= 7 && d <= 20; }, "WhatsApp inválido"),
        rif: z.string().trim().max(40).optional(),
        modalidad: z.enum(["abono", "completo"]),
        metodo: z.enum(["pago_movil", "crypto", "efectivo", "otro"]),
        referencia: z.string().trim().min(3).max(120).transform(v => v.replace(/[<>]/g, "")),
        comprobanteUrl: enlaceWeb.max(600).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand:${clientIp(ctx.req)}`, 10, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiadas solicitudes. Intenta más tarde." });
        }
        const { crearSolicitud } = await import("./stands");
        try { return await crearSolicitud(input); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Cashea a mano: deja la solicitud anotada y devuelve el enlace para seguir por WhatsApp */
    pedirCashea: publicProcedure
      .input(z.object({
        standId: z.number().int().positive(),
        negocio: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        contacto: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        email: z.string().trim().toLowerCase().email().max(320),
        whatsapp: z.string().trim().max(40).transform(v => (v.trim().startsWith("+") ? "+" : "") + v.replace(/[^0-9]/g, ""))
          .refine(v => { const d = v.replace(/\D/g, "").length; return d >= 7 && d <= 20; }, "WhatsApp inválido"),
        rif: z.string().trim().max(40).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand:${clientIp(ctx.req)}`, 10, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiadas solicitudes. Intenta más tarde." });
        }
        try { return await (await import("./standCashea")).pedirCasheaNueva(input); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    pedirCasheaSaldo: publicProcedure.input(z.object({ clave: z.string().trim().max(40) }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand-saldo:${clientIp(ctx.req)}`, 10, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Intenta más tarde." });
        }
        try { return await (await import("./standCashea")).pedirCasheaSaldo(input.clave); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Reserva nueva pagando todo con Cashea: guarda la solicitud y prepara el botón */
    solicitarCashea: publicProcedure
      .input(z.object({
        standId: z.number().int().positive(),
        negocio: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        contacto: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        email: z.string().trim().toLowerCase().email().max(320),
        whatsapp: z.string().trim().max(40).transform(v => (v.trim().startsWith("+") ? "+" : "") + v.replace(/[^0-9]/g, ""))
          .refine(v => { const d = v.replace(/\D/g, "").length; return d >= 7 && d <= 20; }, "WhatsApp inválido"),
        rif: z.string().trim().max(40).optional(),
        cedula: z.string().trim().max(20).transform(v => v.replace(/\D/g, ""))
          .refine(v => /^\d{6,10}$/.test(v), "Escribe tu cédula, solo números"),
      }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand:${clientIp(ctx.req)}`, 10, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiadas solicitudes. Intenta más tarde." });
        }
        const host = ctx.req.get("host") ?? "";
        const origen = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? `http://${host}` : "https://www.isekaiworld.co";
        try { return await (await import("./standSaldo")).crearReservaCashea(input, origen); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    panel: adminProcedure.query(async () => (await import("./stands")).panelStands()),
    aprobarPago: adminProcedure
      .input(z.object({ pagoId: z.number().int().positive(), monto: z.number().positive().max(100000).optional(), vista: z.string().max(120).default("") }))
      .mutation(async ({ input }) => {
        try { return await (await import("./stands")).aprobarPago(input.pagoId, input.monto, { vista: input.vista }); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    rechazarPago: adminProcedure.input(z.object({ pagoId: z.number().int().positive() }))
      .mutation(async ({ input }) => (await import("./stands")).rechazarPago(input.pagoId)),
    /** ¿Está puesta la conexión con Binance? Solo dice sí o no, nunca el valor */
    estadoBinance: adminProcedure.query(async ({ ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Solo para el administrador con acceso completo" });
      const b = await import("./binancePay");
      return { claves: b.binanceConfigurado(), automatica: b.automaticaEncendida() };
    }),
    /** Prueba de solo lectura: no toca pagos ni enciende la aprobación automática */
    probarBinance: adminProcedure.mutation(async ({ ctx }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Solo para el administrador con acceso completo" });
      if (!limitarPorUsuario("binance-prueba", 6, 60 * 60 * 1000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiadas pruebas. Espera una hora." });
      return (await import("./binancePay")).probarBinance();
    }),
    /** Corregir el número de transacción de un pago de Binance que no se puede aprobar. Queda anotado quién y por qué */
    conciliarBinance: adminProcedure
      .input(z.object({ pagoId: z.number().int().positive(), referencia: z.string().trim().min(8).max(120).optional(), motivo: z.string().trim().min(5).max(300) }))
      .mutation(async ({ input: { pagoId, ...d }, ctx }) => {
        if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Solo el administrador puede corregir una transacción de Binance" });
        try { return await (await import("./stands")).conciliarBinance(pagoId, d, ctx.user.id); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    registrarPago: adminProcedure
      .input(z.object({ reservaId: z.number().int().positive(), monto: z.number().positive().max(100000), metodo: z.string().trim().min(2).max(30), referencia: z.string().trim().max(120).default(""), clave: z.string().uuid().optional() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./stands")).registrarPagoAdmin(input.reservaId, input.monto, input.metodo, input.referencia, { clave: input.clave }); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    /** «Pagó con Cashea»: cierra lo que falta de una reserva que pagó por fuera de la web */
    pagoCashea: adminProcedure
      .input(z.object({ reservaId: z.number().int().positive(), orden: z.string().trim().max(60).default("") }))
      .mutation(async ({ input }) => {
        try { return await (await import("./standCashea")).pagoCashea(input.reservaId, input.orden); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    descartarCashea: adminProcedure.input(z.object({ reservaId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./standCashea")).descartarCashea(input.reservaId); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    /** Fecha límite del saldo; vacía la quita */
    fijarPlazo: adminProcedure
      .input(z.object({ reservaId: z.number().int().positive(), dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./stands")).fijarPlazo(input.reservaId, input.dia); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    /** El WhatsApp al que escriben las tiendas para pagar con Cashea; vacío apaga la opción */
    guardarWhatsapp: adminProcedure.input(z.object({ numero: z.string().trim().max(40) }))
      .mutation(async ({ input }) => {
        try { return await (await import("./standCashea")).guardarWhatsapp(input.numero); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Corregir negocio, contacto, correo o WhatsApp de una reserva */
    editarContacto: adminProcedure
      .input(z.object({
        reservaId: z.number().int().positive(),
        negocio: z.string().trim().min(2).max(150),
        contacto: z.string().trim().min(2).max(150),
        email: z.string().trim().toLowerCase().email().max(200),
        whatsapp: z.string().trim().max(40),
      }))
      .mutation(async ({ input: { reservaId, ...datos } }) => {
        try { return await (await import("./stands")).editarContacto(reservaId, datos); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    /** Venta registrada a mano (ya pagó, por ejemplo en efectivo) */
    ventaDirecta: adminProcedure
      .input(z.object({
        standId: z.number().int().positive(),
        negocio: z.string().trim().min(2).max(150),
        contacto: z.string().trim().min(2).max(150),
        email: z.string().trim().toLowerCase().email().max(320).optional().or(z.literal("")),
        whatsapp: z.string().trim().max(40).optional(),
        monto: z.number().positive().max(100000),
        metodo: z.string().trim().min(2).max(30),
        referencia: z.string().trim().max(120).optional(),
      }))
      .mutation(async ({ input }) => {
        try { return await (await import("./stands")).ventaDirecta({ ...input, email: input.email || undefined }); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    cambiarMesa: adminProcedure.input(z.object({ reservaId: z.number().int().positive(), standId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./stands")).cambiarMesa(input.reservaId, input.standId); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    anular: adminProcedure.input(z.object({ reservaId: z.number().int().positive() }))
      .mutation(async ({ input }) => (await import("./stands")).anularReserva(input.reservaId)),
    ubicar: adminProcedure
      .input(z.object({ standId: z.number().int().positive(), x: z.number().min(0).max(100).nullable(), y: z.number().min(0).max(100).nullable() }))
      .mutation(async ({ input }) => (await import("./stands")).ubicarStand(input.standId, input.x, input.y)),
    bloquear: adminProcedure.input(z.object({ standId: z.number().int().positive(), bloquear: z.boolean() }))
      .mutation(async ({ input }) => (await import("./stands")).bloquearStand(input.standId, input.bloquear)),

    // ─── Saldo del stand: la tienda paga lo que le falta desde su enlace ───
    saldo: publicProcedure.input(z.object({ clave: z.string().trim().max(40) }))
      .query(async ({ input }) => {
        try { return await (await import("./standSaldo")).estadoSaldo(input.clave); }
        catch (e: any) { throw new TRPCError({ code: "NOT_FOUND", message: e.message }); }
      }),
    pagarSaldo: publicProcedure
      .input(z.object({
        clave: z.string().trim().max(40),
        monto: z.number().positive().max(100000),
        metodo: z.enum(["pago_movil", "crypto", "efectivo"]),
        referencia: z.string().trim().min(3).max(120).transform(v => v.replace(/[<>]/g, "")),
        comprobanteUrl: enlaceWeb.max(600).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand-saldo:${clientIp(ctx.req)}`, 10, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Intenta más tarde." });
        }
        try { const { clave, ...d } = input; return await (await import("./standSaldo")).reportarPagoSaldo(clave, d); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Los stands de quien entró con su cuenta (por el correo de la reserva) */
    mios: publicProcedure.query(async ({ ctx }) => (ctx.user?.email ? (await import("./standSaldo")).reservasDeCorreo(ctx.user.email) : [])),
    /** Sin cuenta: la tienda busca su stand con el correo y el WhatsApp de la reserva */
    buscarSaldo: publicProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email().max(320), whatsapp: z.string().trim().min(7).max(40) }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand-buscar:${clientIp(ctx.req)}`, 8, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Intenta más tarde o escríbenos a ventas@isekaiworld.co." });
        }
        return (await import("./standSaldo")).buscarReservas(input.email, input.whatsapp);
      }),
    enviarEnlacesSaldo: adminProcedure.mutation(async () => {
      try { return await (await import("./standSaldo")).enviarEnlacesDeSaldo(); }
      catch (e: any) { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: e.message }); }
    }),
    /** Cashea, paso 1: datos para el botón oficial (solo viaja la llave pública) */
    casheaIniciar: publicProcedure
      .input(z.object({
        clave: z.string().trim().max(40),
        cedula: z.string().trim().max(20).transform(v => v.replace(/\D/g, ""))
          .refine(v => /^\d{6,10}$/.test(v), "Escribe tu cédula, solo números"),
      }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand-cashea:${clientIp(ctx.req)}`, 12, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Intenta más tarde." });
        }
        // Cashea devuelve a la tienda a esta dirección (en pruebas locales, a localhost)
        const host = ctx.req.get("host") ?? "";
        const origen = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? `http://${host}` : "https://www.isekaiworld.co";
        try { return await (await import("./standSaldo")).casheaIniciar(input.clave, input.cedula, origen); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Cashea, paso 2: la tienda vuelve con el número de su orden */
    casheaVolver: publicProcedure
      .input(z.object({ clave: z.string().trim().max(40), orderId: z.string().trim().regex(/^[A-Za-z0-9_-]{1,40}$/, "Número de orden inválido") }))
      .mutation(async ({ input, ctx }) => {
        if (!limitarPorUsuario(`stand-cashea-v:${clientIp(ctx.req)}`, 20, 60 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados intentos. Intenta más tarde." });
        }
        try { return await (await import("./standSaldo")).casheaVolver(input.clave, input.orderId); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    casheaConfirmar: adminProcedure.input(z.object({ id: z.number().int().positive(), inicial: z.number().positive().max(100000).optional(), enCashea: z.boolean().optional() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./standSaldo")).casheaConfirmar(input.id, input.inicial, input.enCashea); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
    casheaCancelar: adminProcedure.input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        try { return await (await import("./standSaldo")).casheaCancelar(input.id); }
        catch (e: any) { throw new TRPCError({ code: "CONFLICT", message: e.message }); }
      }),
  }),

  prensa: router({
    estado: publicProcedure
      .input(z.object({ clave: z.string().regex(/^[A-Za-z0-9]{12,64}$/).optional() }).optional())
      .query(async ({ input }) => ({ ...(await estadoConfirmacion(input?.clave)), cerrada: ruedaCerrada() })),
    confirmar: publicProcedure
      .input(z.object({ clave: z.string().regex(/^[A-Za-z0-9]{12,64}$/) }))
      .mutation(({ input, ctx }) => { if (ruedaCerrada()) throw new TRPCError({ code: "FORBIDDEN", message: "Las inscripciones de la rueda de negocios ya cerraron" }); return confirmarAsistencia(input.clave, clientIp(ctx.req)); }),
    /** Confirmar con los datos en un solo paso (nada se guarda sin datos) */
    registrar: publicProcedure
      .input(z.object({
        clave: z.string().regex(/^[A-Za-z0-9]{12,64}$/),
        tienda: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        tipo: z.enum(["tienda", "medio"]).default("tienda"),
        email: z.string().trim().toLowerCase().email().max(320),
        // Tolerante: se aceptan puntos, guiones y espacios; cuentan los dígitos
        whatsapp: z.string().trim().max(40).transform(v => (v.trim().startsWith("+") ? "+" : "") + v.replace(/[^0-9]/g, ""))
          .refine(v => { const d = v.replace(/\D/g, "").length; return d >= 7 && d <= 20; }, "WhatsApp inválido"),
      }))
      .mutation(({ input, ctx }) => { if (ruedaCerrada()) throw new TRPCError({ code: "FORBIDDEN", message: "Las inscripciones de la rueda de negocios ya cerraron" }); return registrarConDatos(input.clave, clientIp(ctx.req), { tienda: input.tienda, tipo: input.tipo, email: input.email, whatsapp: input.whatsapp }); }),
    /** Quien ya confirmó deja su tienda, correo y WhatsApp */
    completarDatos: publicProcedure
      .input(z.object({
        clave: z.string().regex(/^[A-Za-z0-9]{12,64}$/),
        tienda: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        email: z.string().trim().toLowerCase().email().max(320),
        whatsapp: z.string().trim().regex(/^\+?[0-9 ()-]{7,24}$/).transform(v => v.replace(/[^0-9+]/g, "")),
      }))
      .mutation(({ input, ctx }) => { if (ruedaCerrada()) throw new TRPCError({ code: "FORBIDDEN", message: "Las inscripciones de la rueda de negocios ya cerraron" }); return completarDatos(input.clave, { tienda: input.tienda, email: input.email, whatsapp: input.whatsapp }, clientIp(ctx.req)); }),
    total: ruedaProcedure.query(() => totalConfirmaciones()),
    lista: ruedaProcedure.query(() => listaConfirmaciones()),
    /** ¿Esta cuenta puede entrar a la lista? (para mostrarle el acceso) */
    miAcceso: protectedProcedure.query(async ({ ctx }) => {
      if (ctx.user.role === "admin") return { puede: true, esAdmin: true };
      return { puede: Boolean(await staffRuedaPorCorreo(ctx.user.email)), esAdmin: false };
    }),
    marcarAsistencia: ruedaProcedure
      .input(z.object({ id: z.number().int().positive(), asistio: z.boolean() }))
      .mutation(({ input, ctx }) => marcarAsistencia(input.id, input.asistio, ctx.nombreStaff)),
    registrarEnPuerta: ruedaProcedure
      .input(z.object({
        tienda: z.string().trim().min(2).max(150).transform(v => v.replace(/[<>]/g, "")),
        email: z.string().trim().toLowerCase().email().max(320).optional().or(z.literal("")),
        whatsapp: z.string().trim().regex(/^\+?[0-9 ()-]{7,24}$/).transform(v => v.replace(/[^0-9+]/g, "")).optional().or(z.literal("")),
      }))
      .mutation(({ input, ctx }) => registrarEnPuerta({ tienda: input.tienda, email: input.email || undefined, whatsapp: input.whatsapp || undefined }, ctx.nombreStaff)),
    staff: adminProcedure.query(() => listarStaffRueda()),
    agregarStaff: adminProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email().max(320), nombre: z.string().trim().max(80).default("") }))
      .mutation(({ input }) => agregarStaffRueda(input.email, input.nombre)),
    quitarStaff: adminProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email() }))
      .mutation(({ input }) => quitarStaffRueda(input.email)),
    borrar: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ input }) => borrarConfirmacion(input.id)),
    // Marcar a alguien como prensa o tienda (los registrados antes de existir la opción)
    cambiarTipo: adminProcedure
      .input(z.object({ id: z.number().int().positive(), tipo: z.enum(["tienda", "medio"]) }))
      .mutation(({ input }) => cambiarTipoConfirmacion(input.id, input.tipo)),
  }),

  // ─── Equipo del evento: todas las funciones en un solo lugar ───────────────
  equipo: router({
    lista: adminProcedure.query(() => listarEquipo()),
    asignar: adminProcedure
      .input(z.object({
        email: z.string().trim().toLowerCase().email().max(320),
        nombre: z.string().trim().max(200).default(""),
        rol: z.enum(["tienda", "portero", "xp", "rueda"]),
        activo: z.boolean(),
        telefono: z.string().trim().max(50).optional(),
        nombreTienda: z.string().trim().max(200).optional(),
        daXp: z.boolean().optional(),
        puesto: z.string().trim().max(200).optional(),
      }))
      .mutation(async ({ input }) => {
        try { return await asignarRol(input); } catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    pausar: adminProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email(), rol: z.enum(["tienda", "portero", "xp"]), activo: z.boolean() }))
      .mutation(({ input }) => pausarRol(input.email, input.rol, input.activo)),
    quitar: adminProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email() }))
      .mutation(({ input }) => quitarDelEquipo(input.email)),
    /** Mis funciones en el equipo: qué herramientas le tocan a esta cuenta */
    mio: protectedProcedure.query(async ({ ctx }) => {
      const p = await permisosDe(ctx.user);
      return {
        admin: p.admin,
        tienda: p.tienda ? { nombre: p.tienda.name, activa: p.tienda.active } : null,
        portero: p.portero,
        xp: p.xp,
        rueda: p.rueda,
      };
    }),
  }),

  // ─── World Fest: raid comunitario (landing) ─────────────────────────────────
  raid: router({
    /** Público: cualquiera ve al jefe. «yaAtaco» solo aplica con sesión */
    estado: publicProcedure
      .query(({ ctx }) => estadoRaid(ctx.user ? `u${ctx.user.id}` : undefined)),
    /** Atacar exige cuenta: un ataque por usuario y día */
    /** Ticket firmado para una ronda: sin él no se acepta el ataque */
    iniciar: protectedProcedure.mutation(({ ctx }) => iniciarRonda(ctx.user.id)),
    // ── Administrador: ver y reiniciar al jefe ──
    adminResumen: adminProcedure.query(() => resumenAdminRaid()),
    reiniciar: adminProcedure
      .input(z.object({ vidaMax: z.number().int().min(1_000).max(100_000_000) }))
      .mutation(({ input }) => reiniciarRaid(input.vidaMax)),
    /** Cuenta nueva que llegó con el enlace de otro cazador: activa su bono x2 por 24 h */
    unirme: protectedProcedure
      .input(z.object({ codigo: z.string().regex(/^[a-z0-9]{5,14}$/) }))
      .mutation(async ({ ctx, input }) => {
        try { return await (await import("./raidInvitaciones")).unirConInvitacion(ctx.user.id, input.codigo); }
        catch (e) { console.error("[Raid] unirme:", e); return { ok: false as const, motivo: "codigo" as const }; }
      }),
    atacar: protectedProcedure
      .input(z.object({
        // El tope real lo pone el servidor según el día (ver atacarRaid)
        golpes: z.number().int().min(0).max(100_000),
        /** Marca aleatoria del navegador para reconocer su propio aviso en vivo */
        ref: z.string().regex(/^[A-Za-z0-9]{4,16}$/).optional(),
        ticket: z.string().max(120),
        /** Milisegundos entre toques (para detectar auto clickers) */
        intervalos: z.array(z.number().int().min(0).max(60_000)).max(2000),
        /** Clics generados por programa (no son toques reales) */
        sinteticos: z.number().int().min(0).max(10_000),
        /** Cuántos puntos distintos de la pantalla se tocaron */
        posiciones: z.number().int().min(0).max(10_000),
      }))
      .mutation(({ input, ctx }) =>
        atacarRaid(`u${ctx.user.id}`, input.golpes, clientIp(ctx.req), input.ref ?? "", {
          userId: ctx.user.id,
          ticket: input.ticket,
          analisis: { intervalos: input.intervalos, sinteticos: input.sinteticos, posiciones: input.posiciones },
        })),
  }),

  /** Koi-sama: batalla en vivo (todos golpean a la vez; gana el golpe final) */
  koi: router({
    estado: publicProcedure.query(async ({ ctx }) => {
      const m = await import("./bossKoi");
      return { ...m.estadoPublico(), yo: m.miEstado(ctx.user?.id), combos: m.NIVELES_COMBO, admin: ctx.user?.role === "admin", visor: await m.esVisor(ctx.user?.email) };
    }),
    unirme: protectedProcedure
      .input(z.object({ nombre: z.string().trim().min(2).max(40) }))
      .mutation(async ({ ctx, input }) => {
        const koi = await import("./bossKoi");
        if (await koi.esVisor(ctx.user.email)) throw new TRPCError({ code: "FORBIDDEN", message: "Esta cuenta es solo para mirar la batalla" });
        try { return await koi.unirse(ctx.user.id, input.nombre); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Respaldo si el canal en vivo no conecta: los golpes llegan por aquí */
    golpear: protectedProcedure
      .input(z.object({ n: z.number().int().min(1).max(200) }))
      .mutation(async ({ ctx, input }) => {
        const koi = await import("./bossKoi");
        if (await koi.esVisor(ctx.user.email)) return { ok: false as const, estado: koi.estadoPublico().estado };
        return koi.golpear(ctx.user.id, input.n);
      }),
    // ── Administrador ──
    resultado: adminProcedure.query(async () => (await import("./bossKoi")).resultado()),
    control: adminProcedure
      .input(z.object({ accion: z.enum(["iniciar", "pausar", "reiniciar", "vida"]), vidaMax: z.number().int().min(100).max(50_000_000).optional() }))
      .mutation(async ({ input }) => {
        const m = await import("./bossKoi");
        try {
          if (input.accion === "iniciar") return await m.iniciar();
          if (input.accion === "pausar") return await m.pausar();
          if (input.accion === "reiniciar") return await m.reiniciar(input.vidaMax);
          return await m.configurar(input.vidaMax ?? m.VIDA_POR_DEFECTO);
        } catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
  }),

  // ─── Newsletter ─────────────────────────────────────────────────────────────
  newsletter: router({
    subscribe: publicProcedure
      .input(z.object({
        email: z.string().email(),
        /** De dónde vino el registro: cambia el aviso que recibe el dueño */
        source: z.enum(["newsletter", "worldfest"]).default("newsletter"),
        ...antiSpamSchema,
      }))
      .mutation(async ({ input, ctx }) => {
        await guardPublicForm(input, clientIp(ctx.req), { form: "newsletter", max: 5 });
        const esWorldFest = input.source === "worldfest";
        const etiqueta = esWorldFest ? "World Fest" : "Newsletter";

        // Se guarda SIEMPRE en nuestra base: es la lista que se consulta
        // desde el panel, independiente de Mailchimp.
        let nuevo = false;
        try {
          const r = await insertSubscriber(input.email, input.source);
          nuevo = !!r?.nuevo;
        } catch (e) { console.error("Failed to store subscriber:", e); }

        // Confirmación a quien acepta la misión (solo la primera vez)
        if (esWorldFest && nuevo) {
          try { await notifyMisionAceptada(input.email); }
          catch (e) { console.error("Failed to send mission confirmation:", e); }
        }

        // El aviso al dueño va PRIMERO y por separado: si Mailchimp falla o no
        // está configurado, el registro no se pierde silenciosamente.
        try {
          await insertAdminNotification({
            type: "new_subscriber",
            title: esWorldFest ? "Registro en World Fest" : "Nuevo suscriptor",
            body: input.email,
          });
        } catch (e) { console.error("Failed to insert subscriber notification:", e); }

        try {
          await notifyOwner({
            title: esWorldFest ? `Registro en World Fest — ${input.email}` : `Nuevo suscriptor — ${input.email}`,
            content: `
              <p><strong>Correo:</strong> ${escaparHtml(input.email)}</p>
              <p><strong>Origen:</strong> ${etiqueta}</p>
              <p><strong>Fecha:</strong> ${new Date().toLocaleString("es-VE")}</p>
            `,
          });
        } catch (e) { console.error("Failed to email owner about subscriber:", e); }

        console.log("[Mailchimp] apiKey:", ENV.mailchimpApiKey ? "SET" : "EMPTY");
        console.log("[Mailchimp] listId:", ENV.mailchimpListId ? "SET" : "EMPTY");
        console.log("[Mailchimp] dc:", ENV.mailchimpDc ? "SET" : "EMPTY");
        if (!ENV.mailchimpApiKey || !ENV.mailchimpListId || !ENV.mailchimpDc) {
          // Sin Mailchimp el registro igual vale: ya quedó el aviso al dueño
          console.warn("[Mailchimp] No configurado — se omite el alta en la lista");
          return { success: true, mailchimp: false };
        }
        const url = `https://${ENV.mailchimpDc}.api.mailchimp.com/3.0/lists/${ENV.mailchimpListId}/members`;
        const res = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`anystring:${ENV.mailchimpApiKey}`).toString("base64")}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email_address: input.email, status: "subscribed" }),
        });
        if (!res.ok) {
          const err = await res.json() as { title?: string; detail?: string };
          if (err.title === "Member Exists") return { success: true, mailchimp: true };
          // El correo al dueño ya salió, así que no se pierde el registro
          console.error("[Mailchimp] Error al dar de alta:", err.detail);
          return { success: true, mailchimp: false };
        }
        return { success: true, mailchimp: true };
      }),
  }),

  /** Reducir las imágenes que ya estaban subidas al tamaño original */
  imagenes: router({
    pendientes: adminProcedure.query(() => pendientesDeReprocesar()),
    reprocesar: adminProcedure
      .input(z.object({ tanda: z.number().int().min(1).max(20).optional() }).optional())
      .mutation(({ input }) => reprocesarTanda(input?.tanda ?? 8)),
  }),

  /** Revisión de comisiones de referido: detecta y paga las que falten */
  comisiones: router({
    revisar: adminProcedure.query(() => revisarComisiones(true)),
    pagar: adminProcedure.mutation(() => cobro(revisarComisiones(false))),
    descartar: adminProcedure
      .input(z.object({ orderNumber: z.string().min(3).max(64), codigo: z.string("Recarga la página e intenta de nuevo").max(40) }))
      .mutation(async ({ input }) => {
        const { descartarComision } = await import("./db");
        return cobro(descartarComision(input.orderNumber, input.codigo));
      }),
  }),

  // ─── Level Pass ──────────────────────────────────────────────────────────────
  levelPass: router({
    /**
     * Estado del boleto: el asistente consulta con su número.
     *
     * TEMPORAL: mientras el Level Pass no sea público, solo responde al
     * dueño. Ocultarlo únicamente en la interfaz no bastaría: cualquiera
     * con un código podría consultarlo directamente.
     */
    estado: publicProcedure
      .input(z.object({ codigo: z.string().min(4).max(64) }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Entra con tu cuenta para ver tu Level Pass.",
          });
        }

        /**
         * Un boleto solo lo consulta su dueño: se compara el correo de la
         * sesión con el que registró la tienda al venderlo. El personal del
         * evento y el dueño pueden ver cualquiera, porque lo necesitan para
         * resolver incidencias.
         */
        const delEquipo = esDelEquipo(await permisosDe(ctx.user));

        if (!delEquipo) {
          const boleto = await buscarBoleto(input.codigo);
          const correoBoleto = (boleto?.buyerEmail ?? "").trim().toLowerCase();
          const correoSesion = (ctx.user.email ?? "").trim().toLowerCase();

          if (!correoBoleto) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Este boleto no tiene un correo asociado. Pídele al punto de venta que lo registre.",
            });
          }
          if (correoBoleto !== correoSesion) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Ese boleto está a nombre de otra persona. Entra con el correo con el que lo compraste.",
            });
          }
        }
        const r = await estadoPublico(input.codigo);
        if (!r) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: `No encontramos el boleto ${input.codigo.toUpperCase()}. Revisa el código impreso, incluidos los ceros.`,
          });
        }
        return r;
      }),

    /** Actividades visibles del evento activo, para la página pública */
    /** TEMPORAL: cerrado al público hasta que se abra el Level Pass */
    actividadesPublicas: protectedProcedure
      .input(z.object({ eventId: z.number() }))
      .query(async ({ ctx, input }) => {
        const lista = await listarActividades(input.eventId, true);
        const { soloTienda } = await accesoXp(ctx.user);
        return soloTienda ? lista.filter(a => a.storeId === soloTienda) : lista;
      }),

    /** ¿Puede este usuario otorgar experiencia, y está el evento en curso? */
    miAcceso: protectedProcedure.query(async ({ ctx }) => {
      const acceso = await accesoXp(ctx.user);
      /**
       * Manda el evento que está ocurriendo hoy, no el primero de la lista.
       * Con un evento futuro activo —el de 2027— el sistema daba por hecho
       * que no había nada en curso y ocultaba el bloque de experiencia.
       */
      const eventos = ordenarEventos(await listarEventos());
      const evento = eventos[0];
      const activo = Boolean(evento && diaDelEvento(evento) !== null);
      return {
        puede: acceso.puede,
        storeId: acceso.storeId,
        eventId: evento?.id ?? null,
        eventName: evento?.name ?? null,
        // El Level Pass se abre solo durante los días del evento
        enCurso: activo,
      };
    }),

    /** Otorgar experiencia escaneando el QR del boleto */
    otorgar: protectedProcedure
      .input(z.object({ token: z.string().min(4).max(64), activityId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const acceso = await accesoXp(ctx.user);
        if (!acceso.puede) {
          throw new TRPCError({ code: "FORBIDDEN", message: "No tienes permiso para otorgar experiencia" });
        }
        // Holgado: una estación con fila (photocall, tienda) escanea seguido
        if (!limitarPorUsuario(`xp:${ctx.user.id}`, 900, 10 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados registros seguidos" });
        }
        if (acceso.soloTienda) {
          const propias = (await listarActividades(0, false, acceso.soloTienda)).some(a => a.id === input.activityId);
          if (!propias) throw new TRPCError({ code: "FORBIDDEN", message: "Solo puedes dar la EXP de las misiones de tu tienda" });
        }
        const r = await otorgarExperiencia({
          token: input.token,
          activityId: input.activityId,
          userId: ctx.user.id,
          storeId: acceso.storeId,
        });

        // Aviso instantáneo a la pantalla del asistente: sin esto tendría que
        // esperar a que su pantalla volviera a consultar.
        try {
          io.to(`boleto:${r.codigo?.toUpperCase() ?? ""}`).emit("levelpass:xp", {
            xpGanada: r.xpGanada,
            xpTotal: r.xpTotal,
            rango: r.rango,
            subioDeRango: r.subioDeRango,
          });
        } catch (e) { console.warn("[LevelPass] No se pudo avisar al asistente:", e); }

        return r;
      }),

    // ── Admin ──
    actividades: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .query(({ input }) => listarActividades(input.eventId)),

    crearActividad: adminProcedure
      .input(z.object({
        eventId: z.number(),
        name: z.string().min(1).max(200),
        description: z.string().max(1000).optional(),
        xp: z.number().int().min(1).max(1000),
        ubicacion: z.string().max(200).optional(),
        repetible: z.boolean().optional(),
        maxVeces: z.number().int().min(1).max(20).optional(),
      }))
      .mutation(({ input }) => crearActividad(input)),

    editarActividad: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().max(200).optional(),
        description: z.string().max(1000).optional(),
        xp: z.number().int().min(1).max(1000).optional(),
        ubicacion: z.string().max(200).optional(),
        repetible: z.boolean().optional(),
        maxVeces: z.number().int().min(1).max(20).optional(),
        active: z.boolean().optional(),
      }))
      .mutation(({ input }) => { const { id, ...d } = input; return editarActividad(id, d); }),

    borrarActividad: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => borrarActividad(input.id)),

    resumen: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .query(({ input }) => resumenLevelPass(input.eventId)),

    /** TEMPORAL: monta un evento completo para ensayar */
    crearPrueba: adminProcedure.mutation(({ ctx }) => crearEntornoPrueba(ctx.user.email ?? undefined)),

    /** ¿Tiene boleto este usuario? Para ofrecerle el acceso directo */
    miBoleto: protectedProcedure.query(({ ctx }) => miBoletoPorCorreo(ctx.user.email ?? "")),

    /** App del Level Pass: todos los boletos a nombre del correo de la cuenta */
    misBoletos: protectedProcedure.query(({ ctx }) => misBoletos(ctx.user.email ?? "")),

    /** TEMPORAL: sumar puntos a mano para ensayar la subida de rango */
    darXpPrueba: adminProcedure
      .input(z.object({ codigo: z.string().min(3).max(64), xp: z.number().int().min(-5000).max(5000) }))
      .mutation(async ({ input }) => {
        const r = await darXpDePrueba(input.codigo, input.xp);
        // Aviso en vivo, igual que en el flujo real
        try {
          io.to(`boleto:${r.codigo.toUpperCase()}`).emit("levelpass:xp", {
            xpGanada: r.xpGanada,
            xpTotal: r.xpTotal,
            rango: r.rango,
            subioDeRango: r.subioDeRango,
          });
        } catch { /* no crítico */ }
        return r;
      }),
    borrarPrueba: adminProcedure.mutation(() => borrarEntornoPrueba()),

    // ── Personal autorizado ──
    staff: adminProcedure.query(() => listarStaff()),
    crearStaff: adminProcedure
      .input(z.object({
        name: z.string().min(1).max(200),
        email: z.string().email().max(320).optional(),
        puesto: z.string().max(200).optional(),
      }))
      .mutation(async ({ input }) => {
        const r = await crearStaff(input);
        // Aviso con su enlace: sin esto habría que explicárselo a mano
        if (input.email) {
          try {
            const activos = (await listarEventos()).filter(e => e.active);
            await notifyStaffActivated(input.email, input.name, "xp", activos[0]?.name);
          } catch (e) { console.error("[Staff] Aviso fallido:", e); }
        }
        return r;
      }),
    borrarStaff: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => borrarStaff(input.id)),
  }),

  // ─── Buzón de mejoras del Guild ──────────────────────────────────────────────
  feedback: router({
    /**
     * Enviar una sugerencia. Requiere sesión solo para evitar spam: todos los
     * envíos son anónimos, no se guarda quién escribió y ni la organización
     * puede verlo. (`anonimo` se sigue aceptando por compatibilidad; se ignora.)
     */
    enviar: protectedProcedure
      .input(z.object({
        categoria: z.enum(["experiencia", "actividades", "comunicacion", "pagos", "eventos", "otro"]),
        valoracion: z.number().int().min(1).max(5).optional(),
        mensaje: z.string().min(10).max(4000),
        anonimo: z.boolean().default(false),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!limitarPorUsuario(`feedback:${ctx.user.id}`, 5, 60 * 60 * 1000)) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Ya enviaste varias sugerencias. Espera un rato antes de mandar otra.",
          });
        }

        await crearFeedback({
          anonimo: true,
          categoria: input.categoria,
          valoracion: input.valoracion,
          mensaje: input.mensaje,
        });

        // Aviso al dueño, sin autor: el envío es anónimo
        try {
          const quien = "Alguien";
          await insertAdminNotification({
            type: "new_user",
            title: `${quien} dejó una sugerencia`,
            body: input.mensaje.length > 120 ? input.mensaje.slice(0, 120) + "…" : input.mensaje,
          });
          await notifyOwner({
            title: `Nueva sugerencia del Guild — ${input.categoria}`,
            content: `
              <p><strong>De:</strong> envío anónimo</p>
              ${input.valoracion ? `<p><strong>Valoración:</strong> ${input.valoracion} de 5</p>` : ""}
              <p><strong>Mensaje:</strong></p>
              <blockquote>${escaparHtml(input.mensaje)}</blockquote>
              <p style="margin-top:16px"><a href="https://www.isekaiworld.co/admin?tab=feedback">Ver en el panel</a></p>
            `,
          });
          const admins = await getAdminUsers();
          for (const a of admins) io.to(`user:${a.id}`).emit("notification:new");
        } catch (e) { console.error("[Feedback] Aviso fallido:", e); }

        return { ok: true };
      }),

    // ── Admin ──
    listar: adminProcedure
      .input(z.object({ estado: z.string().optional() }).optional())
      .query(({ input }) => listarFeedback(input?.estado)),

    resumen: adminProcedure.query(() => resumenFeedback()),

    actualizar: adminProcedure
      .input(z.object({
        id: z.number(),
        estado: z.enum(["nuevo", "leido", "resuelto"]).optional(),
        notaInterna: z.string().max(2000).optional(),
      }))
      .mutation(({ input }) => { const { id, ...d } = input; return actualizarFeedback(id, d); }),

    borrar: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => borrarFeedback(input.id)),
  }),

  // ─── Boletería de eventos ────────────────────────────────────────────────────
  tickets: router({
    // ── Eventos (admin) ──
    eventos: adminProcedure.query(() => listarEventos()),
    crearEvento: adminProcedure
      .input(z.object({
        name: z.string().min(1).max(200),
        startDate: z.string(),
        endDate: z.string(),
        location: z.string().max(300).optional(),
      }))
      .mutation(({ input }) => crearEvento(input)),
    editarEvento: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().max(200).optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        location: z.string().max(300).optional(),
        active: z.boolean().optional(),
      }))
      .mutation(({ input }) => { const { id, ...d } = input; return editarEvento(id, d); }),

    // ── Tipos de boleto ──
    /** Tipos con lo vendido y lo que queda de cada cupo */
    tipos: protectedProcedure
      .input(z.object({ eventId: z.number() }))
      .query(async ({ input }) => {
        const [tipos, vendidos] = await Promise.all([listarTipos(input.eventId), vendidosPorTipo(input.eventId)]);
        return tipos.map(t => ({ ...t, vendidos: vendidos[t.id] ?? 0, quedan: t.cupo != null ? Math.max(0, t.cupo - (vendidos[t.id] ?? 0)) : null }));
      }),
    crearTipo: adminProcedure
      .input(z.object({
        eventId: z.number(),
        name: z.string().min(1).max(200),
        priceUsd: z.string().regex(/^\d+(\.\d{1,2})?$/),
        days: z.number().int().min(1).max(7),
        perks: z.string().max(1000).optional(),
        sortOrder: z.number().int().optional(),
        cupo: z.number().int().min(1).max(100000).nullable().optional(),
        esVip: z.boolean().optional(),
        entregaKit: z.string().trim().max(200).nullable().optional(),
        bonos: z.number().int().min(0).max(50).optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
      }))
      .mutation(({ input }) => crearTipoBoleto(input)),
    editarTipo: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().max(200).optional(),
        priceUsd: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        days: z.number().int().min(1).max(7).optional(),
        perks: z.string().max(1000).optional(),
        active: z.boolean().optional(),
        cupo: z.number().int().min(1).max(100000).nullable().optional(),
        esVip: z.boolean().optional(),
        entregaKit: z.string().trim().max(200).nullable().optional(),
        bonos: z.number().int().min(0).max(50).optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
        archivado: z.boolean().optional(),
      }))
      .mutation(({ input }) => { const { id, ...d } = input; return editarTipo(id, d).catch(e => { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }); }),
    /** Carga en un toque los cuatro boletos del Isekai World Fest 2027 */
    plantilla2027: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .mutation(({ input }) => cargarPlantilla2027(input.eventId).catch(e => { throw new TRPCError({ code: "BAD_REQUEST", message: mensajeSeguro(e) }); })),
    /** Conteo de lo que hay en la boletería. Solo lee; se conserva por compatibilidad */
    conteoReinicio: adminProcedure.query(async () => (await import("./beneficios")).conteoReinicio()),
    /** Deshabilitado para todos los roles: la ruta sigue solo para responder a clientes antiguos, y no borra nada */
    reiniciar2027: adminProcedure
      .input(z.object({ confirmo: z.literal("BORRAR") }))
      .mutation(() => { throw new TRPCError({ code: "FORBIDDEN", message: "El reinicio masivo está deshabilitado para proteger el historial del evento." }); }),
    /** Participantes del sorteo VIP */
    sorteo: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .query(({ input }) => participantesSorteo(input.eventId)),
    borrarTipo: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => borrarTipo(input.id)),

    // ── Tiendas ──
    tiendas: adminProcedure.query(() => listarTiendas()),
    crearTienda: adminProcedure
      .input(z.object({
        name: z.string().min(1).max(200),
        email: z.string().email().max(320).optional(),
        contactName: z.string().max(200).optional(),
        phone: z.string().max(50).optional(),
      }))
      .mutation(async ({ input }) => {
        const r = await crearTienda(input);

        // Correo de activación con el enlace y las instrucciones
        if (input.email) {
          try {
            const activos = (await listarEventos()).filter(e => e.active);
            await notifyStoreActivated(input.email, input.name, activos[0]?.name);
          } catch (e) {
            console.error("[Tienda] No se pudo enviar el correo de activación:", e);
          }
        }
        return r;
      }),
    /** Reenviar el correo de acceso, por si la tienda lo perdió */
    reenviarAcceso: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const tiendas = await listarTiendas();
        const t = tiendas.find(x => x.id === input.id);
        if (!t?.email) throw new TRPCError({ code: "BAD_REQUEST", message: "Esa tienda no tiene correo registrado" });
        const activos = (await listarEventos()).filter(e => e.active);
        await notifyStoreActivated(t.email, t.name, activos[0]?.name);
        return { enviado: true };
      }),

    borrarTienda: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => borrarTienda(input.id)),

    editarTienda: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().max(200).optional(),
        contactName: z.string().max(200).optional(),
        phone: z.string().max(50).optional(),
        active: z.boolean().optional(),
        /** Autorizada a otorgar experiencia del Level Pass */
        puedeOtorgarXp: z.boolean().optional(),
      }))
      .mutation(({ input }) => { const { id, ...d } = input; return editarTienda(id, d); }),

    // ── Generación de boletos (solo el dueño) ──
    generar: adminProcedure
      .input(z.object({ eventId: z.number(), cantidad: z.number().int().min(1).max(1000) }))
      .mutation(({ input }) => generarBoletos(input.eventId, input.cantidad)),

    listar: adminProcedure
      .input(z.object({ eventId: z.number(), status: z.string().optional(), storeId: z.number().optional() }))
      .query(({ input }) => listarBoletos(input.eventId, { status: input.status, storeId: input.storeId })),

    lotes: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .query(({ input }) => lotesDeEvento(input.eventId)),

    boletosDeLote: adminProcedure
      .input(z.object({ eventId: z.number(), lote: z.string().max(40) }))
      .query(({ input }) => boletosDeLote(input.eventId, input.lote)),

    ventasPorDia: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .query(({ input }) => ventasPorDia(input.eventId)),

    resumen: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .query(({ input }) => resumenEvento(input.eventId)),

    corregir: adminProcedure
      .input(z.object({
        id: z.number(),
        buyerName: z.string().trim().min(1).max(200).optional(),
        buyerLastName: z.string().trim().min(1).max(200).optional(),
        buyerPhone: z.string().trim().min(4).max(50).optional(),
        buyerEmail: z.string().trim().email().max(320).nullable().optional().or(z.literal("").transform(() => null)),
        ticketTypeId: z.number().optional(),
        status: z.enum(["sold", "void"]).optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...d } = input;
        try { return await corregirBoleto(id, d); } catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    deshacerVenta: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        try { return await deshacerVenta(input.id); } catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    reenviarComprobante: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        try { return await reenviarComprobante(input.id); } catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Detalle de un boleto: ingresos por día y EXP, para resolver incidencias */
    detalle: adminProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => {
        const lista = await listarBoletosPorId(input.id);
        if (!lista) throw new TRPCError({ code: "NOT_FOUND", message: "Ese boleto no existe" });
        return lista;
      }),

    // ── Portal de la tienda ──
    /** Datos del boleto escaneado. Exige sesión de tienda: un QR suelto no
        revela nada ni puede activarlo cualquiera que lo fotografíe. */
    escanear: storeProcedure
      // Acepta tanto el token del QR (largo) como el código impreso (corto)
      .input(z.object({ token: z.string().min(4).max(64) }))
      .query(async ({ ctx, input }) => {
        if (!ctx.permisos.admin && !ctx.permisos.tienda?.active) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Esta tienda está suspendida. Escríbenos para reactivarla." });
        }
        // Freno al sondeo de tokens, holgado para una taquilla con fila
        if (!limitarPorUsuario(`scan:${ctx.user.id}`, 300, 10 * 60 * 1000)) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Demasiados escaneos seguidos. Espera un momento.",
          });
        }
        try {
          const r = await boletoPorToken(input.token);
          if (!r) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: `No encontramos ningún boleto con ese código (${input.token.slice(0, 24)})`,
            });
          }
          // Un boleto vendido por OTRA tienda: solo lo necesario para ver que
          // ya está vendido. Sin correo, teléfono, precio ni el token del QR.
          const ajeno = !ctx.permisos.admin && r.ticket.status !== "blank" && r.ticket.storeId !== ctx.permisos.tienda?.id;
          if (ajeno) {
            const t = r.ticket;
            return {
              ticket: { id: t.id, code: t.code, status: t.status, eventId: t.eventId, ticketTypeId: t.ticketTypeId, buyerName: t.buyerName, buyerLastName: t.buyerLastName, soldAt: t.soldAt } as typeof r.ticket,
              evento: r.evento, tipo: r.tipo, tienda: r.tienda ? { id: r.tienda.id, name: r.tienda.name } : undefined, ingresos: [],
            };
          }
          return r;
        } catch (e: any) {
          if (e instanceof TRPCError) throw e;
          // Cualquier otro fallo se registra y se explica, en vez de dejar
          // el "error inesperado" que no dice nada.
          console.error("[Boleto] Error al escanear:", e);
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "No se pudo leer el boleto. Avísanos para revisarlo.",
          });
        }
      }),

    vender: storeProcedure
      .input(z.object({
        token: z.string().min(4).max(64),
        ticketTypeId: z.number(),
        buyerName: z.string().min(1).max(200),
        buyerLastName: z.string().min(1).max(200),
        buyerPhone: z.string().min(4).max(50),
        /** Con este correo el asistente entra luego a ver su rango */
        buyerEmail: z.string().email().max(320).optional().or(z.literal("")),
        /** Pagó con Cashea (cuotas): el precio lleva el recargo */
        cashea: z.boolean().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        // Holgado: una taquilla con fila el día del evento vende sin parar
        if (!limitarPorUsuario(`venta:${ctx.user.id}`, 400, 10 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiadas ventas seguidas. Espera un momento." });
        }

        // El administrador que no tiene tienda propia vende por la taquilla
        // de la casa: antes le salía «no está asociado a una tienda»
        const tienda = (await tiendaDeSesion(ctx.permisos)) ?? (ctx.permisos.admin ? await tiendaDeLaCasa() : undefined);
        if (!tienda) throw new TRPCError({ code: "FORBIDDEN", message: "Tu usuario no está asociado a una tienda" });
        if (!tienda.active) throw new TRPCError({ code: "FORBIDDEN", message: "Esta tienda está desactivada" });

        let r: Awaited<ReturnType<typeof venderBoleto>>;
        try { r = await venderBoleto({ ...input, storeId: tienda.id, userId: ctx.user.id }); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }

        // Aviso en vivo al panel: la venta aparece sin recargar
        try {
          const admins = await getAdminUsers();
          for (const a of admins) io.to(`user:${a.id}`).emit("ticket:sold");
        } catch { /* no crítico */ }

        return r;
      }),

    /** Permisos al vuelo: evita tener que cerrar sesión y volver a entrar */
    miAcceso: protectedProcedure.query(({ ctx }) =>
      miAccesoPorCorreo(ctx.user.id, ctx.user.email ?? "", ctx.user.role)),

    miTienda: storeProcedure.query(async ({ ctx }) => {
      const tienda = await tiendaDeSesion(ctx.permisos);
      return tienda ?? null;
    }),

    misVentas: storeProcedure
      .input(z.object({ eventId: z.number() }))
      .query(async ({ ctx, input }) => {
        const tienda = (await tiendaDeSesion(ctx.permisos)) ?? (ctx.permisos.admin ? await tiendaDeLaCasa() : undefined);
        if (!tienda) return { cantidad: 0, totalUsd: 0, totalBs: 0, boletos: [] };
        return ventasDeTienda(tienda.id, input.eventId);
      }),

    // ── Beneficios: bonos de consumo y entrega del kit ──
    /** Qué beneficios le quedan a un boleto (lo ve la tienda al escanearlo) */
    beneficios: storeProcedure
      .input(z.object({ token: z.string().min(4).max(64) }))
      .query(async ({ input }) => {
        const r = await boletoPorToken(input.token);
        if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "No encontramos ese boleto" });
        const b = await beneficiosDe(r.ticket.id, r.tipo);
        return {
          codigo: r.ticket.code, estado: r.ticket.status,
          nombre: `${r.ticket.buyerName ?? ""} ${r.ticket.buyerLastName ?? ""}`.trim(),
          tipo: r.tipo?.name ?? null, color: r.tipo?.color ?? null, ...b,
        };
      }),
    /** Una tienda aliada canjea un bono de consumo del boleto */
    canjearBono: storeProcedure
      .input(z.object({ token: z.string().min(4).max(64) }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.permisos.admin && !ctx.permisos.tienda?.active) throw new TRPCError({ code: "FORBIDDEN", message: "Esta tienda está suspendida" });
        const r = await boletoPorToken(input.token);
        if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "No encontramos ese boleto" });
        try { return await canjearBono(r.ticket, ctx.user.id, ctx.permisos.tienda?.id); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** En la puerta (o en el puesto de entrega): la caja Fanbox ya se entregó */
    entregarKit: protectedProcedure
      .input(z.object({ token: z.string().min(4).max(64) }))
      .mutation(async ({ ctx, input }) => {
        const p = await permisosDe(ctx.user);
        if (!p.portero && !p.tienda?.active) throw new TRPCError({ code: "FORBIDDEN", message: "Solo el personal del evento puede entregar el kit" });
        const r = await boletoPorToken(input.token);
        if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "No encontramos ese boleto" });
        try { return await entregarKit(r.ticket, ctx.user.id); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),

    // ── Control de acceso (porteros) ──
    /** Paquete completo para validar sin conexión */
    paqueteAcceso: gateProcedure
      .input(z.object({ eventId: z.number() }))
      .query(async ({ input }) => {
        const r = await paqueteAcceso(input.eventId);
        if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "Ese evento no existe" });
        return r;
      }),

    eventosParaAcceso: gateProcedure.query(async () => ordenarEventos(await listarEventos())),

    /** Registra un ingreso. Devuelve el motivo si no procede, sin lanzar. */
    validarIngreso: gateProcedure
      .input(z.object({
        token: z.string().min(4).max(64),
        offline: z.boolean().optional(),
        diaForzado: z.number().int().min(1).max(7).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        // Holgado para la apertura de puertas: una puerta con fila puede pasar
        // ~2 personas por minuto por portero, y a veces se comparte la cuenta
        if (!limitarPorUsuario(`acceso:${ctx.user.id}`, 2000, 10 * 60 * 1000)) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Demasiados escaneos seguidos" });
        }
        // El día forzado es solo para sincronizar lo guardado sin conexión
        return registrarIngreso({ token: input.token, userId: ctx.user.id });
      }),

    /**
     * Sincroniza los ingresos que el portero registró sin conexión.
     * Cada uno se procesa por separado: si alguno resulta duplicado, se informa
     * pero no bloquea a los demás.
     */
    sincronizarIngresos: gateProcedure
      .input(z.object({
        ingresos: z.array(z.object({
          token: z.string().min(4).max(64),
          dia: z.number().int().min(1).max(7),
        })).max(500),
      }))
      .mutation(async ({ ctx, input }) => {
        const resultados = [];
        for (const i of input.ingresos) {
          try {
            const r = await registrarIngreso({
              token: i.token,
              userId: ctx.user.id,
              offline: true,
              diaForzado: i.dia,
            });
            resultados.push({ token: i.token, ...r });
          } catch (e: any) {
            resultados.push({ token: i.token, ok: false, motivo: "error", mensaje: String(e?.message ?? e) });
          }
        }
        return {
          total: resultados.length,
          aceptados: resultados.filter(r => r.ok).length,
          rechazados: resultados.filter(r => !r.ok),
          // Lo que contestó el servidor para cada uno: la puerta borra de su
          // cola solo los resueltos y reintenta los que fallaron
          resultados: resultados.map(r => ({ token: r.token, ok: r.ok, motivo: r.motivo })),
        };
      }),

    // ── Porteros (admin) ──
    porteros: adminProcedure.query(() => listarPorteros()),
    crearPortero: adminProcedure
      .input(z.object({ name: z.string().min(1).max(200), email: z.string().email().max(320).optional() }))
      .mutation(async ({ input }) => {
        const r = await crearPortero(input);
        if (input.email) {
          try {
            const activos = (await listarEventos()).filter(e => e.active);
            await notifyStaffActivated(input.email, input.name, "puerta", activos[0]?.name);
          } catch (e) { console.error("[Portero] Aviso fallido:", e); }
        }
        return r;
      }),
    editarPortero: adminProcedure
      .input(z.object({ id: z.number(), name: z.string().max(200).optional(), active: z.boolean().optional() }))
      .mutation(({ input }) => { const { id, ...d } = input; return editarPortero(id, d); }),
    borrarPortero: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => borrarPortero(input.id)),

    asistencia: adminProcedure
      .input(z.object({ eventId: z.number() }))
      .query(({ input }) => resumenAsistencia(input.eventId)),

    eventosActivos: storeProcedure.query(async () => ordenarEventos(await listarEventos())),
  }),

  // ─── Tasa automática ─────────────────────────────────────────────────────────
  tasa: router({
    /** Consulta Binance ahora mismo, sin guardar: para previsualizar */
    consultar: adminProcedure
      .input(z.object({ montoBs: z.number().optional() }).optional())
      .query(async ({ input }) => {
      const r = await consultarTasaBinance(input?.montoBs);
      if (!r) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Binance no respondió. Se conserva la tasa actual." });
      return r;
    }),

    /** Fuerza la actualización sin esperar a la hora */
    actualizarAhora: adminProcedure.mutation(async () => {
      const r = await actualizarTasaAutomatica();
      if (!r.actualizada) {
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "No se pudo obtener la tasa. Se conserva la anterior." });
      }
      return r;
    }),
  }),

  // ─── Finanzas ────────────────────────────────────────────────────────────────
  finance: router({
    summary: adminProcedure.query(() => getFinanceSummary()),
    /** Ventas mes a mes, contando el dinero recibido */
    porMes: adminProcedure
      .input(z.object({ meses: z.number().int().min(1).max(36).optional() }).optional())
      .query(({ input }) => ventasPorMes(input?.meses ?? 12)),

    /** El cliente aplica su cupón sobre el enlace de pago */
    aplicarCupon: publicProcedure
      .input(z.object({
        token: z.string().min(10).max(64),
        codigo: z.string().min(3).max(64),
      }))
      .mutation(async ({ input }) => {
        try {
          return await aplicarCuponACotizacion(input.token, input.codigo);
        } catch (e: any) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e?.message ?? "No se pudo aplicar el cupón" });
        }
      }),

    /** Detalle contable de un mes concreto */
    movimientosMes: adminProcedure
      .input(z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/) }))
      .query(({ input }) => movimientosDelMes(input.mes)),

    transactions: adminProcedure
      .input(z.object({ estado: z.string().optional() }).optional())
      .query(({ input }) => getTransactions({ estado: input?.estado })),
  }),

  // ─── Encargos: trabajos a medida cobrados por partes ──────────────────────
  encargos: router({
    lista: adminProcedure.query(async () => (await import("./encargos")).listarEncargos()),
    /** Pedido de encargo desde la tienda (con o sin cuenta) */
    solicitar: publicProcedure
      .input(z.object({
        nombre: z.string().trim().min(2).max(120),
        correo: z.string().trim().max(320),
        telefono: z.string().trim().min(7).max(40),
        titulo: z.string().trim().min(3).max(200),
        detalles: z.string().trim().max(3000).optional(),
        fotos: z.array(z.object({ tipo: z.string().max(40), base64: z.string().max(9_000_000) })).max(4).optional(),
        acepta: z.boolean(),
      }))
      .mutation(async ({ ctx, input }) => {
        const { origenParaEnlace } = await import("./_core/apps");
        try { return await (await import("./encargos")).solicitarEncargo(input, ctx.user ? { id: ctx.user.id, email: ctx.user.email, name: ctx.user.name } : null, origenParaEnlace(ctx.req)); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    /** Los encargos de quien entró, para «Mi cuenta» */
    mios: protectedProcedure.query(async ({ ctx }) => (await import("./encargos")).misEncargos(ctx.user.email)),
    ponerPrecio: adminProcedure
      .input(z.object({
        id: z.number().int().positive(), total: z.number().positive().max(100000), inicialPct: z.number().int().min(1).max(100).optional(),
        entregaEstimada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), nota: z.string().max(2000).optional(), avisar: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        try { const { id, ...d } = input; return await (await import("./encargos")).ponerPrecioSolicitud(id, d); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    crear: adminProcedure
      .input(z.object({
        customerName: z.string().trim().min(1).max(200),
        customerPhone: z.string().trim().max(50).optional(),
        customerEmail: z.string().trim().email().max(320).optional(),
        title: z.string().trim().min(1).max(300),
        total: z.number().positive().max(100000),
        inicialPct: z.number().int().min(1).max(100).optional(),
        description: z.string().max(5000).optional(),
        referenceImages: z.array(enlaceWeb).max(10).optional(),
        entregaEstimada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        expiresInDays: z.number().int().min(1).max(365).optional(),
        pagoInicial: z.object({ monto: z.number().positive().finite(), metodo: z.string().max(50).optional(), referencia: z.string().max(250).optional(), comprobante: enlaceWeb.max(2048).optional() }).optional(),
        resolver,
        clave: claveCobro.optional(),
      }).refine(x => !x.pagoInicial || x.clave, "Recarga la página e intenta de nuevo"))
      .mutation(async ({ input: { resolver: x, ...input }, ctx }) => {
        try { return await cobro((await import("./encargos")).crearEncargo({ ...input, pagoInicial: input.pagoInicial && { ...input.pagoInicial, resolucion: resolucionDe(x, ctx.user) } })); }
        catch (e: any) { throw e instanceof TRPCError ? e : new TRPCError({ code: "BAD_REQUEST", message: mensajeSeguro(e) }); }
      }),
    registrarPago: adminProcedure
      .input(z.object({ id: z.number().int().positive(), monto: z.number().positive().finite(), metodo: z.string().max(50).optional(), referencia: z.string().max(250).optional(), comprobante: enlaceWeb.max(2048).optional(), clave: claveCobro, resolver }))
      .mutation(async ({ input, ctx }) => {
        const { id, resolver: x, ...pago } = input;
        return cobro((await import("./encargos")).registrarPagoEncargo(id, { ...pago, resolucion: resolucionDe(x, ctx.user) }));
      }),
    etapa: adminProcedure
      .input(z.object({ id: z.number().int().positive(), etapa: z.enum(["pendiente", "produccion", "listo", "entregado"]) }))
      .mutation(async ({ input }) => {
        try { return await (await import("./encargos")).cambiarEtapaEncargo(input.id, input.etapa); }
        catch (e: any) { throw new TRPCError({ code: "BAD_REQUEST", message: e.message }); }
      }),
    entrega: adminProcedure
      .input(z.object({ id: z.number().int().positive(), fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }))
      .mutation(async ({ input }) => (await import("./encargos")).cambiarEntregaEncargo(input.id, input.fecha)),
  }),

  // ─── Cotizaciones ────────────────────────────────────────────────────────────
  quotes: router({
    /** Vista pública: solo con el token del enlace */
    byToken: publicProcedure
      .input(z.object({ token: z.string().min(10).max(64) }))
      .query(async ({ input }) => {
        const q = await getQuoteByToken(input.token);
        if (!q) throw new TRPCError({ code: "NOT_FOUND", message: "Esta cotización no existe o el enlace no es válido" });
        if (q.expiresAt && new Date(q.expiresAt as any).getTime() < Date.now() && !q.orderId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Esta cotización venció. Escríbenos para renovarla." });
        }
        // Saldo pendiente: el cliente vuelve al mismo enlace a pagar lo que
        // falta, así que necesita ver cuánto es.
        const pedido = q.orderId ? await getOrderById(q.orderId) : undefined;
        const { pagado, saldoPendiente, enRevision, conciliar } = pedido ? await cuentaDelCliente(pedido) : { pagado: 0, saldoPendiente: 0, enRevision: null, conciliar: null };

        // No se exponen campos internos
        return {
          pagado,
          saldoPendiente,
          enRevision,
          conciliar,
          // Cerrados, la página no muestra a dónde pagar: el pago no se podría enviar
          pagosAbiertos: (await estadoReciente()).estado === "abiertos",
          conPedido: Boolean(q.orderId),
          quoteNumber: q.quoteNumber,
          title: q.title,
          description: q.description,
          items: q.items,
          referenceImages: q.referenceImages,
          subtotal: q.subtotal,
          total: q.total,
          notes: q.notes,
          depositAmount: q.depositAmount,
          depositPercent: q.depositPercent ?? 100,
          couponCode: q.couponCode,
          couponPercent: q.couponPercent,
          status: q.status,
          customerName: q.customerName,
          customerEmail: q.customerEmail,
          expiresAt: q.expiresAt,
        };
      }),

    /** El cliente acepta y paga: crea el pedido y vincula (o crea) su cuenta */
    pay: publicProcedure
      .input(z.object({
        token: z.string().min(10).max(64),
        customerName: z.string().min(2).max(200),
        customerEmail: z.string().email().max(254),
        customerPhone: z.string().max(30).optional(),
        shippingAddress: z.object({
          street: z.string().max(300), city: z.string().max(100),
          state: z.string().max(100), country: z.string().max(100), zip: z.string().max(20),
        }).optional(),
        paymentMethod: z.string().max(50).optional(),
        receiptUrl: enlaceWeb.max(4000).optional(),
        paymentReference: evidencia.optional(),
        receiptHolder: evidencia.optional(),
        /** Cuánto abonó realmente. Si no viene, se asume el total. */
        amountPaid: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        /** Código del cosplayer que refirió al cliente */
        referralCode: z.string().max(50).optional(),
        ...antiSpamSchema,
      }))
      .mutation(async ({ ctx, input }) => {
        await guardPublicForm(input, clientIp(ctx.req), { form: "quote-pay", max: 6 });
        exigirEvidencia(input);
        // De uno en uno: dos toques en «Pagar» creaban dos pedidos de la misma cotización
        return conCandado(`cotizacion:${input.token}`, async () => {

        const q = await getQuoteByToken(input.token);
        if (!q) throw new TRPCError({ code: "NOT_FOUND", message: "Cotización no encontrada" });
        if (q.status === "paid") throw new TRPCError({ code: "BAD_REQUEST", message: "Esta cotización ya fue pagada" });
        if (q.orderId) throw new TRPCError({ code: "BAD_REQUEST", message: "Ya enviaste un pago de esta cotización. Recarga la página para ver cómo va." });
        if (q.status === "partial") throw new TRPCError({ code: "BAD_REQUEST", message: "Ya abonaste esta cotización. Recarga la página para pagar el saldo." });
        if (q.status === "cancelled") throw new TRPCError({ code: "BAD_REQUEST", message: "Esta cotización fue cancelada" });
        if (q.status === "draft" || !(parseFloat(String(q.total)) > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "Esta solicitud todavía no tiene precio. Te avisamos cuando esté lista para pagar." });
        if (q.expiresAt && new Date(q.expiresAt as any).getTime() < Date.now()) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Esta cotización venció" });
        }

        // Cuenta: si el correo ya existe se usa; si no, se crea en silencio.
        // Entrar sigue exigiendo enlace mágico, así que escribir un correo
        // ajeno no da acceso a esa cuenta.
        let userId: number | undefined = ctx.user?.id;
        let cuentaCreada = false;
        if (!userId) {
          const r = await vincularCuentaPorCorreo(input.customerEmail, input.customerName);
          userId = r?.user?.id;
          cuentaCreada = Boolean(r?.creada);
        }

        // El importe sale de la cotización guardada, nunca del formulario
        // Las líneas de una cotización NO son productos del catálogo, así que
        // productId va nulo. Antes iba 0 y la base lo rechazaba: la columna
        // tiene clave foránea a products y no existe ningún producto con id 0.
        const lineas = ((q.items as any[]) ?? []).map((i: any) => ({
          productId: null,
          variantId: null,
          productName: String(i.concepto).slice(0, 250),
          price: String(i.precio),
          quantity: Number(i.cantidad) || 1,
        }));

        // Abono: el cliente puede pagar solo una parte si la cotización lo
        // permite. El pedido queda como pago parcial con el saldo pendiente.
        const totalCot = parseFloat(String(q.total));
        // El mínimo es el abono que fijó el admin; si no hay, se cobra todo
        /**
         * El abono mínimo puede fijarse de dos formas: un monto exacto o un
         * porcentaje. El monto manda si está puesto, y siempre se limita al
         * total: con un cupón el total baja y el abono no puede superarlo.
         */
        const fijo = q.depositAmount ? parseFloat(String(q.depositAmount)) : 0;
        const pct = q.depositPercent ?? 100;
        const minimo = fijo > 0
          ? Math.min(fijo, totalCot)
          : pct < 100
            ? Math.min(Math.round(totalCot * (pct / 100) * 100) / 100, totalCot)
            : totalCot;
        const abonado = input.amountPaid != null
          ? Math.min(Math.max(parseFloat(input.amountPaid), 0), totalCot)
          : totalCot;

        if (abonado < minimo - 0.01) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `El abono mínimo para esta cotización es $${minimo.toFixed(2)} USD`,
          });
        }

        const esAbono = abonado < totalCot - 0.01;

        // Código de referido: mismas reglas que el checkout. Un cosplayer no
        // puede usar códigos, ni el suyo ni el de un compañero.
        let referralCode = input.referralCode?.trim().toUpperCase() || undefined;
        let referralCosplayer = referralCode ? await getCosplayerByReferralCode(referralCode) : null;

        if (referralCosplayer) {
          const motivo = await checkReferralEligibility(userId ?? null, referralCode!);
          const compradorEsCosplayer = await isCosplayerEmail(input.customerEmail);
          if (motivo || compradorEsCosplayer) {
            console.warn(`[Cotización] Código descartado (${motivo ?? 'CORREO_DE_COSPLAYER'}) — ${input.customerEmail}`);
            referralCode = undefined;
            referralCosplayer = null;
          }
        }

        // El pedido y la cotización se guardan juntos: una cotización tiene un solo pedido
        const order = await cobro(pedidoDeCotizacion(q, tx => createOrder({
          userId,
          amountPaid: String(abonado.toFixed(2)),
          referralCode,
          referralCosplayerId: referralCosplayer?.id,
          customerName: input.customerName,
          customerEmail: input.customerEmail,
          customerPhone: input.customerPhone,
          shippingAddress: input.shippingAddress,
          subtotal: String(q.subtotal),
          total: String(q.total),
          notes: `Cotización ${q.quoteNumber}: ${q.title}${input.paymentReference ? ` · Ref. ${input.paymentReference}` : ""}`,
          paymentMethod: input.paymentMethod,
          receiptUrl: input.receiptUrl,
          paymentReference: input.paymentReference,
          receiptHolder: input.receiptHolder,
          items: lineas as any,
        }, tx)));
        // Lo que el cliente dice que pagó no es un cobro: la cotización queda por revisar

        try {
          await insertAdminNotification({
            type: "new_order",
            title: "Pago de cotización por revisar",
            body: `${order.orderNumber} · ${q.title} · $${abonado.toFixed(2)}${esAbono ? ` de $${q.total}` : ""} USD`,
          });
          await notifyOwner({
            title: `Pago por revisar — ${q.quoteNumber}`,
            content: `
              <p><strong>Pedido:</strong> ${order.orderNumber}</p>
              <p><strong>Cliente:</strong> ${escaparHtml(input.customerName)} (${escaparHtml(input.customerEmail)})</p>
              <p><strong>Trabajo:</strong> ${q.title}</p>
              <p><strong>Total:</strong> $${q.total} USD</p>
              ${esAbono
                ? `<p><strong>Dice que abonó:</strong> $${abonado.toFixed(2)} USD · <strong>Quedaría por pagar:</strong> $${(totalCot - abonado).toFixed(2)} USD</p>`
                : "<p><strong>Dice que pagó el total</strong></p>"}
              ${input.receiptUrl ? `<p><a href="${escaparHtml(input.receiptUrl)}">Ver comprobante</a></p>` : "<p>Sin comprobante adjunto</p>"}
            `,
          });
          const admins = await getAdminUsers();
          for (const a of admins) io.to(`user:${a.id}`).emit("notification:new");
        } catch (e) { console.error("[Cotización] Aviso fallido:", e); }

        return { orderNumber: order.orderNumber, cuentaCreada };
        });
      }),

    /**
     * Abonar el saldo pendiente desde el enlace de la cotización.
     * El cliente vuelve a abrir su enlace, ve cuánto debe y sube el
     * comprobante del nuevo pago. Queda pendiente hasta que se verifique.
     */
    payBalance: publicProcedure
      .input(z.object({
        token: z.string().min(10).max(64),
        amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
        clave: claveCobro,
        paymentMethod: z.string().max(50).optional(),
        receiptUrl: enlaceWeb.max(2048).optional(),
        paymentReference: z.string().max(256).optional(),
        receiptHolder: z.string().max(256).optional(),
        ...antiSpamSchema,
      }))
      .mutation(async ({ ctx, input }) => {
        await guardPublicForm(input, clientIp(ctx.req), { form: "quote-balance", max: 6 });

        const q = await getQuoteByToken(input.token);
        if (!q || !q.orderId) throw new TRPCError({ code: "NOT_FOUND", message: "Cotización no encontrada" });

        const r = await cobro(crearAbono({
          orderId: q.orderId,
          amount: parseFloat(input.amount),
          method: input.paymentMethod,
          reference: input.paymentReference,
          holder: input.receiptHolder,
          receiptUrl: input.receiptUrl,
          clave: input.clave,
        }));
        if (r.repetido) return r;   // el mismo pago enviado otra vez: ya está anotado y ya se avisó

        try {
          await insertAdminNotification({
            type: "new_order",
            title: "Abono por revisar",
            body: `${q.quoteNumber} · ${q.title} · $${parseFloat(input.amount).toFixed(2)} USD`,
          });
          await notifyOwner({
            title: `Abono por revisar — ${q.quoteNumber}`,
            content: `
              <p><strong>Trabajo:</strong> ${q.title}</p>
              <p><strong>Dice que abonó:</strong> $${parseFloat(input.amount).toFixed(2)} USD</p>
              ${input.paymentReference ? `<p><strong>Referencia:</strong> ${escaparHtml(input.paymentReference)}</p>` : ""}
              ${input.receiptUrl ? `<p><a href="${escaparHtml(input.receiptUrl)}">Ver comprobante</a></p>` : "<p>Sin comprobante adjunto</p>"}
              <p style="margin-top:16px"><a href="https://www.isekaiworld.co/admin?tab=finanzas">Verificar en Finanzas</a></p>
            `,
          });
          const admins = await getAdminUsers();
          for (const a of admins) io.to(`user:${a.id}`).emit("notification:new");
        } catch (e) { console.error("[Abono] Aviso fallido:", e); }

        return r;
      }),

    // ── Admin ──
    list: adminProcedure.query(() => getAllQuotes()),

    create: adminProcedure
      .input(z.object({
        customerName: z.string().max(200).optional(),
        customerEmail: z.string().email().max(320).optional(),
        customerPhone: z.string().max(50).optional(),
        title: z.string().min(1).max(300),
        description: z.string().max(5000).optional(),
        items: z.array(z.object({
          concepto: z.string().min(1).max(300),
          cantidad: z.number().int().min(1).max(999),
          precio: z.string().regex(/^\d+(\.\d{1,2})?$/),
        })).min(1).max(50),
        referenceImages: z.array(enlaceWeb).max(10).optional(),
        notes: z.string().max(2000).optional(),
        expiresInDays: z.number().int().min(1).max(365).optional(),
        /** Monto del abono en USD. Vacío = se cobra el total. */
        depositAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
        /** Porcentaje que se cobra por adelantado; 100 = todo */
        depositPercent: z.number().int().min(1).max(100).optional(),
      }))
      .mutation(({ input }) => createQuote(input)),

    /** Corregir una cotización sin invalidar el enlace ya compartido */
    edit: adminProcedure
      .input(z.object({
        id: z.number(),
        customerName: z.string().max(200).optional(),
        customerEmail: z.string().email().max(320).optional(),
        customerPhone: z.string().max(50).optional(),
        title: z.string().min(1).max(300).optional(),
        description: z.string().max(5000).optional(),
        items: z.array(z.object({
          concepto: z.string().min(1).max(300),
          cantidad: z.number().int().min(1).max(999),
          precio: z.string().regex(/^\d+(\.\d{1,2})?$/),
        })).min(1).max(50).optional(),
        notes: z.string().max(2000).optional(),
        depositAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().or(z.literal("")),
        depositPercent: z.number().int().min(1).max(100).optional(),
        expiresInDays: z.number().int().min(1).max(365).optional(),
      }))
      .mutation(({ input }) => {
        const { id, ...datos } = input;
        return cobro(editQuote(id, datos));
      }),

    setStatus: adminProcedure
      .input(z.object({ id: z.number(), status: z.enum(["draft", "sent", "partial", "paid", "cancelled"]) }))
      .mutation(({ input }) => cobro(cambiarEstadoCotizacion(input.id, input.status))),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteQuote(input.id).catch(e => { throw new TRPCError({ code: "BAD_REQUEST", message: mensajeSeguro(e) }); })),
  }),

  // ─── Suscriptores (admin) ────────────────────────────────────────────────────
  subscribers: router({
    list: adminProcedure
      .input(z.object({ source: z.enum(["newsletter", "worldfest"]).optional() }).optional())
      .query(({ input }) => getSubscribers(input?.source)),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteSubscriber(input.id)),
  }),

  // ─── Wishlist ────────────────────────────────────────────────────────────────
  wishlist: router({
    getAll: protectedProcedure.query(({ ctx }) => getWishlist(ctx.user.id)),

    isSaved: protectedProcedure
      .input(z.object({ productId: z.number() }))
      .query(({ ctx, input }) => isInWishlist(ctx.user.id, input.productId)),

    toggle: protectedProcedure
      .input(z.object({ productId: z.number() }))
      .mutation(({ ctx, input }) => toggleWishlist(ctx.user.id, input.productId)),
  }),

  // ─── FAQ ─────────────────────────────────────────────────────────────────────
  faq: router({
    list: publicProcedure.query(async () => {
      try { return await getPublicFaqItems(); } catch { return []; }
    }),

    adminList: adminProcedure.query(async () => {
      try { return await getAllFaqItems(); } catch { return []; }
    }),

    create: adminProcedure
      .input(z.object({
        question: z.string().min(1).max(500),
        answer: z.string().min(1).max(5000),
        category: z.string().max(100).optional(),
        position: z.number().optional(),
      }))
      .mutation(({ input }) => createFaqItem(input)),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        question: z.string().min(1).max(500).optional(),
        answer: z.string().min(1).max(5000).optional(),
        category: z.string().max(100).optional(),
        position: z.number().optional(),
        active: z.boolean().optional(),
      }))
      .mutation(({ input }) => { const { id, ...data } = input; return updateFaqItem(id, data); }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteFaqItem(input.id)),
  }),

  // ─── Users (admin) ───────────────────────────────────────────────────────────
  users: router({
    list: adminProcedure
      .input(z.object({
        search: z.string().optional(),
        role: z.enum(['user', 'admin', 'equipo', 'all']).optional(),
      }))
      .query(async ({ input }) => {
        return await getUsers(input);
      }),

    /** Apps que gestiona alguien que no es administrador (solo el administrador lo cambia) */
    setApps: adminProcedure
      .input(z.object({ userId: z.number().int().positive(), apps: z.array(z.enum(["tienda", "fest", "guild", "web"])).max(4) }))
      .mutation(async ({ input }) => {
        try { const { setAdminApps } = await import("./db"); return await setAdminApps(input.userId, input.apps); }
        catch (e: any) { throw new TRPCError({ code: 'BAD_REQUEST', message: e.message }); }
      }),

    updateRole: adminProcedure
      .input(z.object({
        userId: z.number(),
        role: z.enum(['user', 'admin']),
      }))
      .mutation(async ({ ctx, input }) => {
        try { return await updateUserRole(input.userId, input.role, ctx.user.id); }
        catch (e: any) { throw new TRPCError({ code: 'BAD_REQUEST', message: e.message }); }
      }),

    delete: adminProcedure
      .input(z.object({ userId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        try { return await deleteUser(input.userId, ctx.user.id); }
        catch (e: any) { throw new TRPCError({ code: 'BAD_REQUEST', message: e.message }); }
      }),

    findByEmail: adminProcedure
      .input(z.object({ email: z.string().email() }))
      .query(({ input }) => findUserByEmail(input.email)),

    searchByEmail: adminProcedure
      .input(z.object({ query: z.string().min(2) }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return [];
        return db.select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(like(users.email, `%${input.query}%`))
          .limit(5);
      }),
  }),

  // ─── Popups ──────────────────────────────────────────────────────────────────
  popups: router({
    getActive: publicProcedure
      .input(z.object({
        page: z.string().optional(),
        productId: z.number().optional(),
        isCosplayer: z.boolean().optional(),
      }))
      .query(async ({ input }) => {
        const all = await getActivePopups(input);
        return all.filter(p => {
          const aud = (p as any).audience ?? 'all';
          if (aud === 'all') return true;
          if (aud === 'cosplayers') return input.isCosplayer === true;
          if (aud === 'users') return input.isCosplayer !== undefined;
          if (aud === 'guests') return !input.isCosplayer;
          return true;
        });
      }),

    list: adminProcedure.query(() => getAllPopups()),

    create: adminProcedure
      .input(z.object({
        name: z.string().min(1).max(200),
        title: z.string().max(300).optional(),
        subtitle: z.string().max(500).optional(),
        bodyText: z.string().max(5000).optional(),
        buttonText: z.string().max(200).optional(),
        buttonUrl: z.string().max(500).optional(),
        image: z.string().max(500).optional(),
        showEmail: z.boolean().optional(),
        couponCode: z.string().max(100).optional(),
        triggerType: z.enum(['time', 'entry', 'page', 'product', 'exit']).optional(),
        triggerDelay: z.number().optional(),
        triggerPage: z.string().max(200).optional(),
        triggerProductId: z.number().optional(),
        showOnce: z.boolean().optional(),
        position: z.enum(['center', 'bottom-left', 'bottom-right', 'top']).optional(),
        audience: z.enum(['all', 'cosplayers', 'users', 'guests']).optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
      }))
      .mutation(({ input }) => {
        const data: any = { ...input };
        if (input.startDate) data.startDate = new Date(input.startDate);
        else delete data.startDate;
        if (input.endDate) data.endDate = new Date(input.endDate);
        else delete data.endDate;
        return createPopup(data);
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().max(200).optional(),
        active: z.boolean().optional(),
        title: z.string().max(300).optional(),
        subtitle: z.string().max(500).optional(),
        bodyText: z.string().max(5000).optional(),
        buttonText: z.string().max(200).optional(),
        buttonUrl: z.string().max(500).optional(),
        image: z.string().max(500).optional(),
        showEmail: z.boolean().optional(),
        couponCode: z.string().max(100).optional(),
        triggerType: z.enum(['time', 'entry', 'page', 'product', 'exit']).optional(),
        triggerDelay: z.number().optional(),
        triggerPage: z.string().max(200).optional(),
        triggerProductId: z.number().optional(),
        showOnce: z.boolean().optional(),
        position: z.enum(['center', 'bottom-left', 'bottom-right', 'top']).optional(),
        audience: z.enum(['all', 'cosplayers', 'users', 'guests']).optional(),
        startDate: z.string().optional().nullable(),
        endDate: z.string().optional().nullable(),
      }))
      .mutation(({ input }) => {
        const { id, ...rest } = input;
        const data: any = { ...rest };
        if (rest.startDate) data.startDate = new Date(rest.startDate);
        else if (rest.startDate === null) data.startDate = null;
        else delete data.startDate;
        if (rest.endDate) data.endDate = new Date(rest.endDate);
        else if (rest.endDate === null) data.endDate = null;
        else delete data.endDate;
        return updatePopup(id, data);
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deletePopup(input.id)),

    toggleActive: adminProcedure
      .input(z.object({ id: z.number(), active: z.boolean() }))
      .mutation(({ input }) => updatePopup(input.id, { active: input.active })),
  }),

  // ─── Cosplay Guild ───────────────────────────────────────────────────────────
  cosplay: router({
    // Lo público del cosplayer: nunca su saldo, sus tickets, su código de
    // referido ni ids internos. Antes el directorio devolvía la fila entera.
    getApprovedCosplayers: publicProcedure.query(async () => (await getApprovedCosplayers()).map(perfilPublicoCosplayer)),

    getCosplayerProfile: publicProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ input }) => {
        const c = await getCosplayerById(input.id);
        return c && c.isActive !== false ? perfilPublicoCosplayer(c) : null;
      }),

    getCosplayerByUsername: publicProcedure
      .input(z.object({ username: z.string().max(100) }))
      .query(async ({ input }) => {
        const c = await getCosplayerByUsername(input.username);
        return c ? { ...perfilPublicoCosplayer(c), misiones: await misionesCumplidas(c.id) } : null;
      }),

    getActivities: publicProcedure.query(() => getActiveActivities()),

    submitApplication: publicProcedure
      .input(z.object({
        userId: z.number().optional(),
        artisticName: z.string().min(1).max(200),
        photo: z.string().optional(),
        bannerImage: z.string().optional(),
        gallery: z.array(z.string()).optional(),
        bio: z.string().max(2000).optional(),
        fullName: z.string().min(1).max(200),
        lastName: z.string().min(1).max(200),
        age: z.number().min(16).max(99),
        city: z.string().min(1).max(200),
        country: z.string().min(1).max(200),
        address: z.string().min(5),
        phone: z.string().min(7).max(50),
        email: z.string().email(),
        experience: z.number().min(0).max(50),
        instagram: z.string().optional(),
        tiktok: z.string().optional(),
        youtube: z.string().optional(),
        facebook: z.string().optional(),
        twitter: z.string().optional(),
        whyIsekai: z.string().min(50).max(2000),
        ...antiSpamSchema,
      }).refine(
        data => data.instagram || data.tiktok || data.youtube || data.facebook || data.twitter,
        { message: 'Debes incluir al menos una red social' }
      ))
      .mutation(async ({ input, ctx }) => {
        await guardPublicForm(input, clientIp(ctx.req), { form: 'cosplay-apply', max: 3 });
        const { hp, elapsedMs, captchaToken, ...datos } = input;
        // La cuenta es la de la sesión, nunca la que diga el navegador: antes
        // cualquiera podía enviar la solicitud a nombre de la cuenta de otro.
        await createCosplayApplication({ ...datos, userId: ctx.user?.id });
        try {
          const admins = await getAdminUsers();
          for (const admin of admins) {
            io.to(`user:${admin.id}`).emit('notification:new');
          }
        } catch { /* non-critical */ }
      }),

    /** El admin se activa a sí mismo como cosplayer para poder ver el panel */
    enableMyCosplayerProfile: adminProcedure.mutation(async ({ ctx }) => {
      const perfil = await ensureOwnCosplayerProfile(ctx.user.id, ctx.user.name ?? 'Admin', ctx.user.email ?? '-');
      return { ok: Boolean(perfil) };
    }),

    /** Estado de visibilidad del perfil interno del admin */
    myCosplayerVisibility: adminProcedure.query(({ ctx }) => getOwnCosplayerVisibility(ctx.user.id)),

    /** Mostrar u ocultar mi tarjeta en el directorio público */
    setMyCosplayerVisibility: adminProcedure
      .input(z.object({ visible: z.boolean() }))
      .mutation(({ ctx, input }) => setOwnCosplayerVisibility(ctx.user.id, input.visible)),

    getMyProfile: protectedProcedure.query(async ({ ctx }) => {
      return getCosplayerByUserId(ctx.user.id);
    }),

    /** Historial de usos del código, sin datos de los compradores */
    miHistorialCodigo: protectedProcedure.query(async ({ ctx }) => {
      const cosplayer = await getCosplayerByUserId(ctx.user.id);
      if (!cosplayer) return [];
      return historialDeCodigo(cosplayer.id);
    }),

    updateMyProfile: protectedProcedure
      .input(z.object({
        /** Nombre artístico: el cosplayer puede cambiarlo cuando quiera */
        artisticName: z.string().min(2).max(100).optional(),
        bio: z.string().max(1000).optional(),
        photo: z.string().optional(),
        bannerImage: z.string().optional(),
        gallery: z.array(z.string()).optional(),
        instagram: z.string().optional(),
        tiktok: z.string().optional(),
        youtube: z.string().optional(),
        facebook: z.string().optional(),
        twitter: z.string().optional(),
      }))
      .mutation(({ ctx, input }) => updateCosplayerProfile(ctx.user.id, input)),

    submitActivity: protectedProcedure
      .input(z.object({
        activityId: z.number(),
        evidenceUrl: z.string().min(1).max(500),
        phase: z.number().int().min(1).max(20).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        await exigirCosplayerActivo(ctx.user);
        const r = await submitCosplayActivity(ctx.user.id, input);

        const etiquetaFase = r.totalFases > 1
          ? `fase ${r.fase} de ${r.totalFases}`
          : 'la misión';

        // Aviso en la campanita del panel, con enlace a Evaluaciones
        try {
          await insertAdminNotification({
            type: 'new_user',
            title: r.completada && r.totalFases > 1
              ? `${r.artisticName} completó "${r.tituloMision}"`
              : `${r.artisticName} entregó ${etiquetaFase}`,
            body: `${r.tituloMision} · ${r.evidenceUrl}`,
          });
        } catch (e) { console.error('[Misión] No se pudo crear la notificación:', e); }

        // Correo al dueño, con el enlace de la publicación pinchable.
        // Nombre y enlace los escribe el cosplayer: se escapan, y solo se enlaza http(s)
        try {
          const { escaparHtml } = await import('./guildAvisos');
          const enlace = /^https?:\/\//i.test(r.evidenceUrl) ? escaparHtml(r.evidenceUrl) : '';
          const nombre = escaparHtml(r.artisticName), mision = escaparHtml(r.tituloMision);
          await notifyOwner({
            title: `${r.artisticName} entregó ${etiquetaFase} — ${r.tituloMision}`,
            content: `
              <p><strong>Cosplayer:</strong> ${nombre}</p>
              <p><strong>Misión:</strong> ${mision}</p>
              <p><strong>Progreso:</strong> ${r.fase} de ${r.totalFases}${r.completada ? ' — COMPLETADA' : ''}</p>
              <p><strong>Publicación:</strong> ${enlace ? `<a href="${enlace}">${enlace}</a>` : escaparHtml(r.evidenceUrl)}</p>
              <p style="margin-top:16px">
                <a href="https://www.isekaiworld.co/admin?tab=cosplay&sub=evaluations">Revisar en el panel</a>
              </p>
            `,
          });
        } catch (e) { console.error('[Misión] No se pudo enviar el correo:', e); }

        try {
          const admins = await getAdminUsers();
          for (const admin of admins) io.to(`user:${admin.id}`).emit('notification:new');
        } catch { /* no crítico */ }

        return r;
      }),

    /** Entregas del cosplayer, para pintar la barra de progreso */
    getMyProgress: protectedProcedure.query(({ ctx }) => getMyActivityProgress(ctx.user.id)),

    getMySubmissions: protectedProcedure.query(({ ctx }) => getMyCosplayerSubmissions(ctx.user.id)),

    getMyTickets: protectedProcedure.query(({ ctx }) => getCosplayerTickets(ctx.user.id)),

    redeemDiscount: protectedProcedure
      .input(z.object({ discountPercent: z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(50)]) }))
      .mutation(async ({ ctx, input }) => {
        await exigirCosplayerActivo(ctx.user);
        return redeemCosplayDiscountCode(ctx.user.id, input.discountPercent);
      }),

    getMyDiscountCodes: protectedProcedure.query(({ ctx }) => getMyCosplayerDiscountCodes(ctx.user.id)),

    /** Beneficios de las marcas aliadas para los cosplayers */
    beneficiosMarcas: protectedProcedure.query(async ({ ctx }) => {
      if (!(await getCosplayerByUserId(ctx.user.id))) return [];
      return (await import("./marcas")).beneficiosParaGuild();
    }),
    /** Su carnet: QR fijo con un código secreto (el primer paso para usar beneficios) */
    miCarnet: protectedProcedure.query(async ({ ctx }) => {
      const c = await getCosplayerByUserId(ctx.user.id);
      if (!c) throw new TRPCError({ code: "FORBIDDEN", message: "No eres cosplayer del Guild" });
      const { url } = await (await import("./marcas")).carnetDe(c.id);
      return { url, nombre: c.artisticName, foto: c.photo ?? null, nivel: c.tier ?? null, activo: !((c as any).isActive === false || (c as any).isActive === 0) };
    }),
    /** Equipo: ver el carnet de un cosplayer para imprimirlo */
    carnetAdmin: adminProcedure.input(z.object({ cosplayerId: z.number().int().positive() }))
      .query(async ({ input }) => (await import("./marcas")).carnetDe(input.cosplayerId)),
    /** Equipo: carnet perdido. El impreso deja de servir */
    regenerarCarnet: adminProcedure.input(z.object({ cosplayerId: z.number().int().positive() }))
      .mutation(async ({ input }) => (await import("./marcas")).regenerarCarnet(input.cosplayerId)),
    /** Página pública /carnet/:secreto: dice si el carnet está vigente */
    carnetPublico: publicProcedure.input(z.object({ secreto: z.string().trim().min(20).max(40) }))
      .query(async ({ input }) => {
        const c = await (await import("./marcas")).buscarCarnet(input.secreto);
        return c ? { nombre: c.nombre, foto: c.foto, nivel: c.nivel, usuario: c.activo ? c.usuario : null, activo: c.activo } : null;
      }),
    /** El QR para usar los beneficios: cambia cada 30 segundos */
    qrBeneficios: protectedProcedure.query(async ({ ctx }) => {
      const c = await getCosplayerByUserId(ctx.user.id);
      if (!c) throw new TRPCError({ code: "FORBIDDEN", message: "No eres cosplayer del Guild" });
      // Mismo criterio que la marca al validar: una cuenta pausada no puede usar beneficios
      if ((c as any).isActive === false || (c as any).isActive === 0) throw new TRPCError({ code: "FORBIDDEN", message: "Tu cuenta del Guild está pausada: escríbenos para reactivarla y usar los beneficios" });
      return (await import("./marcas")).qrBeneficios(c.id);
    }),

    uploadImage: protectedProcedure
      .input(z.object({ fileName: z.string().max(256), contentType: z.string().max(100), base64Data: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if (!limitarPorUsuario(`cosplay-subir:${ctx.user.id}`, 60, 60 * 60 * 1000)) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Subiste muchas imágenes seguidas. Espera unos minutos.' });
        const buffer = Buffer.from(input.base64Data, 'base64');
        validateUpload(input.contentType, buffer);
        const key = `cosplay/${Date.now()}-${input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const { url } = await storagePut(key, buffer, input.contentType);
        return { url };
      }),

    // Admin
    getApplications: adminProcedure
      .input(z.object({ status: z.string().optional() }))
      .query(({ input }) => getCosplayApplications(input.status)),

    approveApplication: adminProcedure
      .input(z.object({
        applicationId: z.number(),
        tier: z.enum(['bronce', 'plata', 'oro', 'diamante', 'platino']),
        totalFollowers: z.number().int().min(0),
      }))
      .mutation(async ({ input }) => {
        const kitSetting = await getSetting('cosplay_kit_product_id');
        const kitProductId = kitSetting ? parseInt(kitSetting) : null;
        try { return await approveCosplayApplication({ ...input, kitProductId }); }
        catch (e: any) { if (/ya fue decidida/.test(e?.message ?? '')) throw new TRPCError({ code: 'CONFLICT', message: e.message }); throw e; }
      }),

    rejectApplication: adminProcedure
      .input(z.object({ applicationId: z.number(), reason: z.string().trim().min(1).max(500) }))
      .mutation(async ({ input }) => {
        try { return await rejectCosplayApplication(input); }
        catch (e: any) { if (/ya fue decidida/.test(e?.message ?? '')) throw new TRPCError({ code: 'CONFLICT', message: e.message }); throw e; }
      }),

    getAllCosplayers: adminProcedure.query(async () => {
      const result = await getAllCosplayers();
      console.log('[getAllCosplayers]', result.length, 'cosplayers');
      return result;
    }),

    updateCosplayerTier: adminProcedure
      .input(z.object({
        cosplayerId: z.number(),
        tier: z.enum(['bronce', 'plata', 'oro', 'diamante', 'platino']),
        totalFollowers: z.number(),
      }))
      .mutation(({ input }) => updateCosplayerTier(input)),

    suspendCosplayer: adminProcedure
      .input(z.object({ cosplayerId: z.number() }))
      .mutation(({ input }) => suspendCosplayer(input.cosplayerId)),

    /** Qué implica eliminarlo: saldo, retiros, códigos y pedidos pendientes */
    reactivarCosplayer: adminProcedure
      .input(z.object({ cosplayerId: z.number() }))
      .mutation(async ({ input }) => { await (await import("./db")).reactivarCosplayer(input.cosplayerId); return { success: true }; }),
    resumenEliminar: adminProcedure
      .input(z.object({ cosplayerId: z.number() }))
      .query(({ input }) => resumenAntesDeEliminar(input.cosplayerId)),

    deleteCosplayer: adminProcedure
      .input(z.object({ cosplayerId: z.number() }))
      .mutation(async ({ input }) => {
        await deleteCosplayer(input.cosplayerId);
        return { success: true };
      }),

    createActivity: adminProcedure
      .input(z.object({
        title: z.string().min(1).max(300),
        description: z.string().max(5000).optional(),
        basePoints: z.number().min(1),
        type: z.enum(['post', 'reel', 'tiktok', 'story', 'event']),
        /** Vacío = la misión no caduca */
        deadline: z.string().optional(),
        /** Entregas necesarias para completarla */
        phases: z.number().int().min(1).max(20).default(1),
      }))
      .mutation(({ input }) => createCosplayActivity(input)),

    getAllActivities: adminProcedure.query(() => getAllCosplayActivities()),

    toggleActivity: adminProcedure
      .input(z.object({ id: z.number(), active: z.boolean() }))
      .mutation(({ input }) => toggleCosplayActivity(input.id, input.active)),

    deleteActivity: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteCosplayActivity(input.id)),

    updateActivity: adminProcedure
      .input(z.object({
        id: z.number(),
        active: z.boolean().optional(),
        title: z.string().min(1).max(300).optional(),
        description: z.string().max(5000).nullable().optional(),
        basePoints: z.number().min(1).optional(),
        type: z.enum(['post', 'reel', 'tiktok', 'story', 'event']).optional(),
        /** Texto ISO para cambiarla, null para quitar la fecha límite */
        deadline: z.string().nullable().optional(),
        phases: z.number().int().min(1).max(20).optional(),
        /** Reenviar la misión por correo a los cosplayers al guardar */
        notificar: z.boolean().optional(),
      }))
      .mutation(({ input }) => {
        const { id, notificar, ...data } = input;
        return updateCosplayActivity(id, data, notificar ?? false);
      }),

    evaluateSubmission: adminProcedure
      .input(z.object({
        submissionId: z.number(),
        pointsAwarded: z.number().min(0),
        status: z.enum(['approved', 'rejected']),
        // Por qué se rechaza: se le envía al cosplayer y lo ve en su portal
        motivo: z.string().max(500).optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          await evaluateCosplaySubmission(input);
          return { success: true };
        } catch (e: any) {
          if (/ya fue evaluada/.test(e?.message ?? '')) throw new TRPCError({ code: 'CONFLICT', message: e.message });
          throw e;
        }
      }),

    grantTickets: adminProcedure
      .input(z.object({
        cosplayerId: z.number(),
        basePoints: z.number().min(1),
        reason: z.string().min(1).max(500),
      }))
      .mutation(async ({ input }) => {
        const result = await grantTicketsManually(input.cosplayerId, input.basePoints, input.reason);
        const cosplayer = await getCosplayerById(input.cosplayerId);
        if (cosplayer) {
          const user = cosplayer.userId ? await getUserById(cosplayer.userId) : null;
          if (user?.email) {
            notifyCosplayTicketsGranted(
              user.email,
              cosplayer.artisticName,
              result.finalPoints,
              input.basePoints,
              result.multiplier,
              cosplayer.tier ?? 'bronce',
              cosplayer.ticketBalance ?? 0,
              input.reason,
            ).catch(() => {});
          }
          if (cosplayer.userId) {
            io.to(`user:${cosplayer.userId}`).emit('notification:new');
          }
        }
        return result;
      }),

    getAllSubmissions: adminProcedure
      .input(z.object({ status: z.string().optional() }))
      .query(({ input }) => getAllCosplaySubmissions(input.status)),

    addEvidence: protectedProcedure
      .input(z.object({ submissionId: z.number(), url: z.string().min(1).max(500) }))
      .mutation(async ({ ctx, input }) => {
        const cosplayer = await exigirCosplayerActivo(ctx.user);
        const result = await addEvidenceToSubmission(input.submissionId, input.url, cosplayer.id);
        if (!result) throw new TRPCError({ code: 'FORBIDDEN' });
        return result;
      }),

    // ── Referral & Cash ──────────────────────────────────────────────────────
    validateReferralCode: publicProcedure
      .input(z.object({ code: z.string() }))
      .query(async ({ ctx, input }) => {
        const codigo = input.code.toUpperCase();
        // Se avisa en el momento, no al confirmar la compra
        const motivo = await checkReferralEligibility(ctx.user?.id ?? null, codigo);
        if (motivo && motivo !== 'CODIGO_INVALIDO') {
          throw new TRPCError({ code: 'BAD_REQUEST', message: MOTIVO_REFERIDO[motivo] });
        }
        return getCosplayerByReferralCode(codigo);
      }),

    requestWithdrawal: protectedProcedure
      .input(z.object({
        amount: z.number().min(20).transform(v => Math.round(v * 100) / 100),
        paymentMethod: z.enum(['pago_movil', 'zelle', 'binance', 'paypal']),
        paymentDetails: z.string().trim().min(5).max(500),
      }))
      .mutation(async ({ ctx, input }) => {
        const cosplayer = await getCosplayerByUserId(ctx.user.id);
        if (!cosplayer) throw new TRPCError({ code: 'FORBIDDEN' });
        // El saldo del cosplayer se acredita en dólares por tramo de venta
        const MIN_WITHDRAWAL_USD = 20;
        if (input.amount < MIN_WITHDRAWAL_USD) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `El mínimo de retiro es $${MIN_WITHDRAWAL_USD.toFixed(2)} USD` });
        }
        if (parseFloat(cosplayer.cashBalance ?? '0') < input.amount) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `Saldo insuficiente. Tienes $${parseFloat(cosplayer.cashBalance ?? '0').toFixed(2)} USD` });
        }
        try { await requestCashWithdrawal(cosplayer.id, input.amount, input.paymentMethod, input.paymentDetails); }
        catch (e) {
          if ((e as Error).message === 'Saldo insuficiente') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Saldo insuficiente' });
          throw e;
        }
        try {
          const { escaparHtml } = await import('./guildAvisos');
          await notifyOwner({
            title: `Solicitud de retiro — ${cosplayer.artisticName}`,
            content: `Monto: $${input.amount} USD\nMétodo: ${escaparHtml(input.paymentMethod)}\nDetalles: ${escaparHtml(input.paymentDetails)}`,
          });
        } catch { /* non-critical */ }
        return { success: true };
      }),

    /** Los retiros del propio cosplayer, con su estado */
    /** Para quien entra sin perfil: con qué correo entró y cómo va su solicitud */
    miSolicitud: protectedProcedure.query(({ ctx }) => miSolicitudCosplay(ctx.user.id)),

    getMyWithdrawals: protectedProcedure.query(async ({ ctx }) => {
      const cosplayer = await getCosplayerByUserId(ctx.user.id);
      return cosplayer ? getCashWithdrawalsOfCosplayer(cosplayer.id) : [];
    }),

    getWithdrawals: adminProcedure
      .input(z.object({ status: z.string().optional() }))
      .query(({ input }) => getCashWithdrawals(input.status)),

    processWithdrawal: adminProcedure
      .input(z.object({
        withdrawalId: z.number(),
        status: z.enum(['completed', 'rejected']),
        notes: z.string().max(500).optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          await processWithdrawal(input.withdrawalId, input.status, input.notes);
        } catch (e: any) {
          if (/ya fue procesado/.test(e?.message ?? '')) throw new TRPCError({ code: 'CONFLICT', message: e.message });
          throw e;
        }
        return { success: true };
      }),

  }),

  // ─── Admin Dashboard ────────────────────────────────────────────────────────────────────────────────
  admin: router({
    metrics: adminProcedure.query(() => getDashboardMetrics()),
  }),

  // ─── User Notifications (customer) ──────────────────────────────────────────
  userNotifications: router({
    list: protectedProcedure.query(({ ctx }) => getUserOrderNotifications(ctx.user.id)),

    unreadCount: protectedProcedure.query(({ ctx }) => getOrderNotificationUnreadCount(ctx.user.id)),

    /** Al tocar una notificación se marca solo esa como leída */
    markRead: protectedProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ ctx, input }) => markOrderNotificationRead(ctx.user.id, input.id)),

    markAllRead: protectedProcedure.mutation(({ ctx }) => markAllOrderNotificationsRead(ctx.user.id)),
  }),

  // ─── Admin Notifications ─────────────────────────────────────────────────────
  notifications: router({
    // Con id: solo ese aviso (o ninguno), para presentar el que abrió el enlace del teléfono. Mismo permiso que la lista
    getAll: adminProcedure
      .input(z.object({ id: z.number().int().positive() }).optional())
      .query(async ({ input }) => {
        if (!input) return getAdminNotifications();
        const n = await getAdminNotificationById(input.id);
        return n ? [n] : [];
      }),

    unreadCount: adminProcedure.query(() => getAdminUnreadCount()),

    markAllRead: adminProcedure.mutation(() => markAllAdminNotificationsRead()),

    // Un aviso, el que se abrió. Abrir la campana ya no llama a markAllRead
    markRead: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(({ input }) => markAdminNotificationRead(input.id)),
  }),

  // ─── LinkBio ──────────────────────────────────────────────────────────────────
  linkBio: router({
    list: publicProcedure.query(async () => {
      try { return await getPublicLinkBioItems(); } catch { return []; }
    }),

    adminList: adminProcedure.query(async () => {
      try { return await getAllLinkBioItems(); } catch { return []; }
    }),

    create: adminProcedure
      .input(z.object({ label: z.string().min(1), url: z.string().min(1), position: z.number().optional() }))
      .mutation(({ input }) => createLinkBioItem({ label: input.label, url: input.url, position: input.position ?? 0 })),

    update: adminProcedure
      .input(z.object({ id: z.number(), label: z.string().optional(), url: z.string().optional(), position: z.number().optional(), active: z.boolean().optional() }))
      .mutation(({ input }) => { const { id, ...data } = input; return updateLinkBioItem(id, data); }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteLinkBioItem(input.id)),

    reorder: adminProcedure
      .input(z.object({ ids: z.array(z.number()) }))
      .mutation(({ input }) => reorderLinkBioItems(input.ids)),

    trackVisit: publicProcedure.mutation(async () => {
      const current = await getSetting('linkbio_visit_count');
      const count = parseInt(current ?? '0') + 1;
      await upsertSetting('linkbio_visit_count', String(count));
      return { count };
    }),

    getVisitCount: adminProcedure.query(async () => {
      const count = await getSetting('linkbio_visit_count');
      return { count: parseInt(count ?? '0') };
    }),
  }),

  // ─── Blog ──────────────────────────────────────────────────────────────────
  blog: router({
    getPosts: publicProcedure
      // Siempre publicados: un «status» que llegue del navegador se ignora
      .input(z.object({ category: z.string().max(100).optional(), limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).max(10_000).default(0) }))
      .query(({ input }) => getPublicBlogPosts(input)),

    getPostBySlug: publicProcedure
      .input(z.object({ slug: z.string().max(500) }))
      .query(async ({ input }) => {
        const post = await getPublicBlogPostBySlug(input.slug);
        if (post) await incrementBlogViews(post.id);
        return post;
      }),

    getCategories: publicProcedure.query(() => getBlogCategories()),

    getComments: publicProcedure
      .input(z.object({ postId: z.number().int() }))
      .query(({ input }) => getPublicBlogComments(input.postId)),

    addComment: publicProcedure
      .input(z.object({
        postId: z.number().int(),
        guestName: z.string().max(200).optional(),
        guestEmail: z.string().email().max(200).optional(),
        content: z.string().min(1).max(2000),
        ...antiSpamSchema,
      }))
      .mutation(async ({ ctx, input }) => {
        // Mismo antispam que el resto de formularios públicos
        await guardPublicForm(input, clientIp(ctx.req), { form: 'blog-comment', max: 4 });

        if (!(await isBlogPostPublished(input.postId))) throw new TRPCError({ code: 'NOT_FOUND', message: 'Este artículo ya no está disponible' });
        // Quién comenta lo dice la sesión, nunca el formulario
        await createBlogComment({ postId: input.postId, userId: ctx.user?.id ?? null, guestName: input.guestName, guestEmail: input.guestEmail, content: input.content, status: 'pending' });

        // Los comentarios nacen pendientes: sin aviso se quedaban sin publicar
        const autor = input.guestName ?? 'Alguien';
        const extracto = input.content.length > 120 ? input.content.slice(0, 120) + '…' : input.content;

        try {
          await insertAdminNotification({
            type: 'new_user',
            title: `${autor} comentó en el blog`,
            body: extracto,
          });
        } catch (e) { console.error('[Blog] No se pudo crear la notificación:', resumenDe(e)); }

        try {
          await notifyOwner({
            title: `Nuevo comentario en el blog — ${autor}`,
            content: `
              <p><strong>De:</strong> ${escaparHtml(autor)}${input.guestEmail ? ` (${escaparHtml(input.guestEmail)})` : ''}</p>
              <p><strong>Comentario:</strong></p>
              <blockquote>${escaparHtml(input.content)}</blockquote>
              <p style="margin-top:16px">
                <a href="https://www.isekaiworld.co/admin?tab=blog&sub=comments">Revisar y publicar</a>
              </p>
              <p style="color:#888;font-size:13px">Queda pendiente hasta que lo apruebes.</p>
            `,
          });
        } catch (e) { console.error('[Blog] No se pudo enviar el correo:', resumenDe(e)); }

        try {
          const admins = await getAdminUsers();
          for (const admin of admins) io.to(`user:${admin.id}`).emit('notification:new');
        } catch { /* no crítico */ }
      }),

    getAllPosts: adminProcedure
      .input(z.object({ status: z.string().optional() }))
      .query(({ input }) => getBlogPosts({ status: input.status })),

    createPost: adminProcedure
      .input(z.object({ title: z.string().min(1).max(500), slug: slugBlog, excerpt: z.string().max(500).optional(), content: contenidoBlog, coverImage: portadaBlog, category: z.string().optional(), tags: z.array(z.string()).optional(), status: z.enum(['draft', 'published']), authorName: z.string().optional(), metaTitle: z.string().max(500).optional(), metaDescription: z.string().optional(), metaKeywords: z.string().optional() }))
      .mutation(({ input }) => createBlogPost(input)),

    updatePost: adminProcedure
      .input(z.object({ id: z.number(), title: z.string().optional(), slug: slugBlog, excerpt: z.string().optional(), content: contenidoBlog, coverImage: portadaBlog, category: z.string().optional(), tags: z.array(z.string()).optional(), status: z.enum(['draft', 'published']).optional(), authorName: z.string().optional(), metaTitle: z.string().optional(), metaDescription: z.string().optional(), metaKeywords: z.string().optional() }))
      .mutation(({ input }) => updateBlogPost(input.id, input)),

    deletePost: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteBlogPost(input.id)),

    createCategory: adminProcedure
      .input(z.object({ name: z.string().min(1).max(200), description: z.string().optional() }))
      .mutation(({ input }) => createBlogCategory(input)),

    deleteCategory: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteBlogCategory(input.id)),

    getAllComments: adminProcedure
      .input(z.object({ status: z.string().optional() }))
      .query(({ input }) => getAllBlogComments(input.status)),

    updateCommentStatus: adminProcedure
      .input(z.object({ id: z.number(), status: z.enum(['approved', 'rejected']) }))
      .mutation(({ input }) => updateBlogCommentStatus(input.id, input.status)),

    deleteComment: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteBlogComment(input.id)),
  }),

  // ─── Gift Cards ───────────────────────────────────────────────────────────────
  giftCards: router({
    validate: publicProcedure
      .input(z.object({ code: z.string().min(1).max(50), orderTotal: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        return await validateGiftCard(input.code, ctx.user?.id, input.orderTotal);
      }),

    create: adminProcedure
      .input(z.object({
        // De monto fijo: el monto. De porcentaje: el porcentaje (el monto va en 0)
        amount: z.number().min(0),
        discountType: z.enum(['fixed', 'percent']).default('fixed'),
        discountPercent: z.number().min(0).max(100).optional(),
        maxUses: z.number().min(1).default(1),
        minOrderAmount: z.number().min(0).default(0),
        expiresAt: z.string().optional(),
        onlyNewUsers: z.boolean().default(false),
        oncePerUser: z.boolean().default(false),
        notes: z.string().optional(),
        quantity: z.number().min(1).max(500).default(1),
      }).refine(d => d.discountType === 'percent' ? (d.discountPercent ?? 0) > 0 : d.amount >= 0.01, { message: 'Indica el monto (fijo) o el porcentaje de la tarjeta' }))
      .mutation(async ({ input }) => {
        const codes: string[] = [];
        for (let i = 0; i < input.quantity; i++) {
          const code = await createGiftCard({
            amount: input.amount,
            discountType: input.discountType,
            discountPercent: input.discountPercent ?? 0,
            maxUses: input.maxUses,
            minOrderAmount: input.minOrderAmount,
            expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
            onlyNewUsers: input.onlyNewUsers,
            oncePerUser: input.oncePerUser,
            notes: input.notes,
          });
          if (code) codes.push(code);
        }
        return { codes };
      }),

    list: adminProcedure
      .query(() => getGiftCards()),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(({ input }) => deleteGiftCard(input.id)),

    /** Borrado en lote desde la selección del panel */
    deleteMany: adminProcedure
      .input(z.object({ ids: z.array(z.number()).min(1).max(500) }))
      .mutation(({ input }) => deleteGiftCards(input.ids)),
  }),
});

export type AppRouter = typeof appRouter;
