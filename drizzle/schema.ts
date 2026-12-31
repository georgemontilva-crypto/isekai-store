import {
  int,
  mysqlEnum,
  mysqlTable,
  text,
  longtext,
  timestamp,
  varchar,
  decimal,
  boolean,
  json,
  index,
  uniqueIndex,
} from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";

// ─── Users ────────────────────────────────────────────────────────────────────
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin", "store", "gate", "staff"]).default("user").notNull(),
  /** Gestor del panel: apps que puede administrar sin ser administrador («tienda,fest»). Vacío: ninguna */
  adminApps: varchar("adminApps", { length: 100 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ─── Categories ───────────────────────────────────────────────────────────────
export const categories = mysqlTable("categories", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 128 }).notNull(),
  slug: varchar("slug", { length: 128 }).notNull().unique(),
  description: text("description"),
  imageUrl: text("imageUrl"),
  featured: boolean("featured").default(false).notNull(),
  /** Orden en el carrusel del inicio: menor número aparece antes */
  sortOrder: int("sortOrder").default(0).notNull(),
  /** Si está desactivada no se muestra en la tienda, pero no se pierde */
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Category = typeof categories.$inferSelect;
export type InsertCategory = typeof categories.$inferInsert;

// ─── Products ─────────────────────────────────────────────────────────────────
export const products = mysqlTable("products", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 256 }).notNull(),
  slug: varchar("slug", { length: 256 }).notNull().unique(),
  description: text("description"),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  compareAtPrice: decimal("compareAtPrice", { precision: 10, scale: 2 }),
  categoryId: int("categoryId").references(() => categories.id),
  stock: int("stock").default(0).notNull(),
  status: mysqlEnum("status", ["draft", "published"]).default("draft").notNull(),
  featured: boolean("featured").default(false).notNull(),
  tags: json("tags").$type<string[]>(),
  installmentsEnabled: boolean("installmentsEnabled").default(false).notNull(),
  initialPayment: decimal("initialPayment", { precision: 10, scale: 2 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Product = typeof products.$inferSelect;
export type InsertProduct = typeof products.$inferInsert;

// ─── Product Images ───────────────────────────────────────────────────────────
export const productImages = mysqlTable("productImages", {
  id: int("id").autoincrement().primaryKey(),
  productId: int("productId").notNull().references(() => products.id),
  url: text("url").notNull(),
  fileKey: text("fileKey"),
  altText: varchar("altText", { length: 256 }),
  position: int("position").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ProductImage = typeof productImages.$inferSelect;
export type InsertProductImage = typeof productImages.$inferInsert;

// ─── Product Variants ─────────────────────────────────────────────────────────
export const productVariants = mysqlTable("productVariants", {
  id: int("id").autoincrement().primaryKey(),
  productId: int("productId").notNull().references(() => products.id),
  name: varchar("name", { length: 128 }).notNull(), // e.g. "Talla M / Rojo"
  options: json("options").$type<Record<string, string>>(), // { size: "M", color: "Red" }
  price: decimal("price", { precision: 10, scale: 2 }),
  stock: int("stock").default(0).notNull(),
  sku: varchar("sku", { length: 128 }),
  image: varchar("image", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ProductVariant = typeof productVariants.$inferSelect;
export type InsertProductVariant = typeof productVariants.$inferInsert;

// ─── Cart Items ───────────────────────────────────────────────────────────────
export const cartItems = mysqlTable("cartItems", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").references(() => users.id),
  sessionId: varchar("sessionId", { length: 128 }), // for guest carts
  productId: int("productId").notNull().references(() => products.id),
  variantId: int("variantId").references(() => productVariants.id),
  quantity: int("quantity").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CartItem = typeof cartItems.$inferSelect;
export type InsertCartItem = typeof cartItems.$inferInsert;

// ─── Orders ───────────────────────────────────────────────────────────────────
export const orders = mysqlTable("orders", {
  id: int("id").autoincrement().primaryKey(),
  orderNumber: varchar("orderNumber", { length: 32 }).notNull().unique(),
  userId: int("userId").references(() => users.id),
  customerName: varchar("customerName", { length: 256 }).notNull(),
  customerEmail: varchar("customerEmail", { length: 320 }).notNull(),
  customerPhone: varchar("customerPhone", { length: 32 }),
  shippingAddress: json("shippingAddress").$type<{
    street: string;
    city: string;
    state: string;
    country: string;
    zip: string;
  }>(),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  total: decimal("total", { precision: 10, scale: 2 }).notNull(),
  status: mysqlEnum("status", [
    "pending",
    "preparing",
    "printing",
    "post_printing",
    "packed",
    "shipped",
    "delivered",
    "cancelled",
  ])
    .default("pending")
    .notNull(),
  trackingNumber: varchar("trackingNumber", { length: 255 }),
  trackingCarrier: varchar("trackingCarrier", { length: 100 }),
  notes: text("notes"),
  paymentMethod: varchar("paymentMethod", { length: 64 }),
  // Admite vacío en la base: vacío no es «pending». Se lee con estadoPagoConocido (shared/cobros.ts)
  paymentStatus: mysqlEnum("paymentStatus", ["pending", "verifying", "approved", "rejected", "partial"]).default("pending"),
  amountPaid: decimal("amountPaid", { precision: 12, scale: 2 }).default("0.00"),
  paymentReference: varchar("paymentReference", { length: 200 }),
  receiptUrl: varchar("receiptUrl", { length: 500 }),
  receiptHolder: varchar("receiptHolder", { length: 200 }),
  country: varchar("country", { length: 64 }),
  referralCode: varchar("referralCode", { length: 50 }),
  referralCosplayerId: int("referralCosplayerId"),
  hasSecretGift: boolean("hasSecretGift").default(false),
  giftCardCode: varchar("giftCardCode", { length: 50 }),
  giftCardDiscount: decimal("giftCardDiscount", { precision: 10, scale: 2 }).default("0.00"),
  // Archivado: saca el pedido de la bandeja activa sin borrarlo
  archived: boolean("archived").default(false).notNull(),
  archivedAt: timestamp("archivedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Order = typeof orders.$inferSelect;
export type InsertOrder = typeof orders.$inferInsert;

// ─── Level Pass: experiencia y rangos durante el evento ───────────────────────

/** Actividades que otorgan experiencia dentro del evento */
export const levelActivities = mysqlTable("levelActivities", {
  id: int("id").autoincrement().primaryKey(),
  eventId: int("eventId").notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  description: text("description"),
  /** Puntos que otorga */
  xp: int("xp").notNull().default(10),
  /** Dónde se hace: stand, tarima, zona de juegos… */
  ubicacion: varchar("ubicacion", { length: 200 }),
  /** Si es false, solo se puede completar una vez por boleto */
  repetible: boolean("repetible").notNull().default(false),
  /** Cuántas veces como máximo, si es repetible */
  maxVeces: int("maxVeces").notNull().default(1),
  active: boolean("active").notNull().default(true),
  sortOrder: int("sortOrder").notNull().default(0),
  /** Misión puesta por una tienda con stand (null = actividad oficial del evento) */
  storeId: int("storeId"),
});

/** Cada vez que alguien completa una actividad */
export const levelGrants = mysqlTable("levelGrants", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull(),
  activityId: int("activityId").notNull(),
  xp: int("xp").notNull(),
  /** Quién la otorgó: tienda o persona autorizada */
  otorgadoPorUserId: int("otorgadoPorUserId"),
  storeId: int("storeId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/** Progreso acumulado de cada boleto */
export const levelProgress = mysqlTable("levelProgress", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull().unique(),
  eventId: int("eventId").notNull(),
  xpTotal: int("xpTotal").notNull().default(0),
  /** E, D, C, B, A, S */
  rango: varchar("rango", { length: 2 }).notNull().default("E"),
  /** Momento en que alcanzó cada rango, para el historial */
  ultimoAscenso: timestamp("ultimoAscenso"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Historial de ascensos, para que el admin vea quién subió y cuándo */
export const levelRankUps = mysqlTable("levelRankUps", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull(),
  rangoAnterior: varchar("rangoAnterior", { length: 2 }).notNull(),
  rangoNuevo: varchar("rangoNuevo", { length: 2 }).notNull(),
  xpTotal: int("xpTotal").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/** Personas autorizadas a otorgar experiencia (además de las tiendas) */
export const levelStaff = mysqlTable("levelStaff", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  email: varchar("email", { length: 320 }),
  userId: int("userId"),
  /** Puesto o zona donde trabaja */
  puesto: varchar("puesto", { length: 200 }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type LevelActivity = typeof levelActivities.$inferSelect;
export type LevelProgress = typeof levelProgress.$inferSelect;

// ─── Buzón de mejoras del Guild ───────────────────────────────────────────────
// Los cosplayers envían sugerencias sin que su nombre se muestre a nadie más.
// El admin sí ve quién escribió, salvo que el autor marque envío anónimo.
export const guildFeedback = mysqlTable("guildFeedback", {
  id: int("id").autoincrement().primaryKey(),
  /** Autor: null si eligió enviarlo de forma realmente anónima */
  cosplayerId: int("cosplayerId"),
  userId: int("userId"),
  /** El propio autor decidió no identificarse */
  anonimo: boolean("anonimo").notNull().default(false),
  /** experiencia | actividades | comunicacion | pagos | eventos | otro */
  categoria: varchar("categoria", { length: 40 }).notNull().default("otro"),
  /** 1 a 5: cómo valora su experiencia en el Guild */
  valoracion: int("valoracion"),
  mensaje: text("mensaje").notNull(),
  /** nuevo | leido | resuelto */
  estado: varchar("estado", { length: 20 }).notNull().default("nuevo"),
  notaInterna: text("notaInterna"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type GuildFeedback = typeof guildFeedback.$inferSelect;

// ─── Eventos y boletería ──────────────────────────────────────────────────────
// Todo queda agrupado por evento para conservar el historial de cada edición.
export const events = mysqlTable("events", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  /** Fechas del evento: definen los días válidos para ingresar */
  startDate: timestamp("startDate").notNull(),
  endDate: timestamp("endDate").notNull(),
  location: varchar("location", { length: 300 }),
  /** Solo un evento activo a la vez es lo normal, pero se permite más */
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/** Tipos de boleto configurables por evento, con su precio y qué incluye */
export const ticketTypes = mysqlTable("ticketTypes", {
  id: int("id").autoincrement().primaryKey(),
  eventId: int("eventId").notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  priceUsd: decimal("priceUsd", { precision: 10, scale: 2 }).notNull(),
  /** 1 = un día, 2 = ambos días */
  days: int("days").notNull().default(1),
  /** Beneficios, uno por línea (se muestran en la venta, la puerta y el correo) */
  perks: text("perks"),
  active: boolean("active").notNull().default(true),
  sortOrder: int("sortOrder").notNull().default(0),
  /** Máximo de boletos de este tipo (null = sin límite). VIP 20, Fanbox 100 */
  cupo: int("cupo"),
  /** VIP: la puerta lo destaca (zona VIP, ingreso anticipado) y entra al sorteo */
  esVip: boolean("esVip").notNull().default(false),
  /** Algo que se le entrega al llegar (p. ej. «Caja Fanbox + tote bag») */
  entregaKit: varchar("entregaKit", { length: 200 }),
  /** Bonos de consumo que puede canjear en tiendas aliadas */
  bonos: int("bonos").notNull().default(0),
  /** Color con que se reconoce el tipo en la puerta */
  color: varchar("color", { length: 20 }),
  /** Eliminado con ventas: no se muestra, pero se conserva para esos boletos */
  archivado: boolean("archivado").notNull().default(false),
});

/** Canjes de beneficios de un boleto: bonos en tiendas y entrega del kit */
export const ticketCanjes = mysqlTable("ticketCanjes", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull(),
  /** "bono" | "kit" */
  tipo: varchar("tipo", { length: 20 }).notNull(),
  storeId: int("storeId"),
  userId: int("userId"),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
  /** Entrega de kit repetida de antes de la clave única: el id de la que vale */
  repetidoDe: int("repetidoDe"),
  /** Calculada por MySQL: el boleto, solo en la entrega de kit que vale. Su clave única impide entregar dos */
  kitDe: int("kitDe").generatedAlwaysAs(sql`(CASE WHEN tipo = 'kit' AND repetidoDe IS NULL THEN ticketId END)`, { mode: "virtual" }),
}, t => [index("idx_canje_boleto").on(t.ticketId), uniqueIndex("uniq_canje_kit").on(t.kitDe)]);

/** Tiendas autorizadas a vender. Cada una tiene su usuario con rol `store`. */
export const stores = mysqlTable("stores", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  userId: int("userId"),
  contactName: varchar("contactName", { length: 200 }),
  phone: varchar("phone", { length: 50 }),
  email: varchar("email", { length: 320 }),
  active: boolean("active").notNull().default(true),
  /** Autorizada a otorgar experiencia del Level Pass durante el evento */
  puedeOtorgarXp: boolean("puedeOtorgarXp").notNull().default(false),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  /** Eliminada con ventas: sale del equipo, pero sus ventas se conservan */
  archivado: boolean("archivado").notNull().default(false),
  /** Tienda nacida de un stand del Fest: mercader | gremio | gran_gremio */
  plan: varchar("plan", { length: 20 }),
  /** Reserva del stand que le dio el acceso */
  standReservaId: int("standReservaId"),
  /** Boletos que puede vender como máximo (null = sin tope) */
  cupoBoletos: int("cupoBoletos"),
  /** Si es false (plan Mercader) no vende boletos: solo da EXP de sus misiones */
  vendeBoletos: boolean("vendeBoletos").notNull().default(true),
});

/**
 * Boletos. Se generan EN BLANCO (solo token) y la tienda los activa al
 * venderlos, eligiendo el tipo y registrando al comprador.
 * Estados: blank (sin vender) | sold (vendido) | void (anulado)
 */
export const eventTickets = mysqlTable("eventTickets", {
  id: int("id").autoincrement().primaryKey(),
  eventId: int("eventId").notNull(),
  /** Lo que lleva el QR: aleatorio y no secuencial */
  token: varchar("token", { length: 64 }).notNull().unique(),
  /** Código corto legible, para buscarlo a mano */
  code: varchar("code", { length: 20 }).notNull().unique(),

  status: varchar("status", { length: 20 }).notNull().default("blank"),

  /** Se rellenan al venderlo */
  ticketTypeId: int("ticketTypeId"),
  storeId: int("storeId"),
  buyerName: varchar("buyerName", { length: 200 }),
  buyerLastName: varchar("buyerLastName", { length: 200 }),
  buyerPhone: varchar("buyerPhone", { length: 50 }),
  /** Correo del asistente: con él reclama su boleto en el Level Pass */
  buyerEmail: varchar("buyerEmail", { length: 320 }),
  /** Precio y tasa congelados en el momento de la venta */
  priceUsd: decimal("priceUsd", { precision: 10, scale: 2 }),
  rateBs: decimal("rateBs", { precision: 12, scale: 2 }),
  priceBs: decimal("priceBs", { precision: 14, scale: 2 }),
  /** Vendido con Cashea (cuotas): el precio lleva el recargo */
  cashea: boolean("cashea").notNull().default(false),
  soldAt: timestamp("soldAt"),
  soldByUserId: int("soldByUserId"),

  batch: varchar("batch", { length: 40 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/** Un registro por cada ingreso: permite bloquear el reingreso por día */
export const ticketCheckins = mysqlTable("ticketCheckins", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull(),
  /** Día del evento: 1 o 2 */
  eventDay: int("eventDay").notNull(),
  checkedAt: timestamp("checkedAt").defaultNow().notNull(),
  checkedByUserId: int("checkedByUserId"),
  /** Se registró sin conexión y se sincronizó después */
  offline: boolean("offline").notNull().default(false),
});

/** Porteros autorizados a validar entradas */
export const gateUsers = mysqlTable("gateUsers", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  email: varchar("email", { length: 320 }),
  userId: int("userId"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type EventRow = typeof events.$inferSelect;
export type TicketType = typeof ticketTypes.$inferSelect;
export type Store = typeof stores.$inferSelect;
export type EventTicket = typeof eventTickets.$inferSelect;

// ─── Abonos ───────────────────────────────────────────────────────────────────
// Cada pago parcial de un pedido, con su comprobante. Antes solo se guardaba
// el acumulado en orders.amountPaid, sin rastro de cada abono ni su captura.
export const orderPayments = mysqlTable("orderPayments", {
  id: int("id").autoincrement().primaryKey(),
  orderId: int("orderId").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: varchar("method", { length: 50 }),
  reference: varchar("reference", { length: 256 }),
  holder: varchar("holder", { length: 256 }),
  receiptUrl: text("receiptUrl"),
  /** pending | approved | rejected */
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  /** Quién lo registró: "cliente" o "admin" */
  source: varchar("source", { length: 20 }).notNull().default("cliente"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type OrderPayment = typeof orderPayments.$inferSelect;

// ─── Cotizaciones ─────────────────────────────────────────────────────────────
// Piezas encargadas a medida: el admin arma la cotización y comparte un enlace
// único. El cliente la abre sin iniciar sesión, la paga y sube su comprobante,
// y a partir de ahí el pedido vive dentro del sistema como cualquier otro.
export const quotes = mysqlTable("quotes", {
  id: int("id").autoincrement().primaryKey(),
  /** Token del enlace público. Largo y aleatorio: es la única llave. */
  token: varchar("token", { length: 64 }).notNull().unique(),
  quoteNumber: varchar("quoteNumber", { length: 32 }).notNull().unique(),

  customerName: varchar("customerName", { length: 200 }),
  customerEmail: varchar("customerEmail", { length: 320 }),
  customerPhone: varchar("customerPhone", { length: 50 }),

  title: varchar("title", { length: 300 }).notNull(),
  description: text("description"),
  /** Líneas de la cotización: [{ concepto, cantidad, precio }] */
  items: json("items"),
  referenceImages: json("referenceImages"),

  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  total: decimal("total", { precision: 10, scale: 2 }).notNull(),
  notes: text("notes"),

  /** Porcentaje mínimo a abonar (se conserva por compatibilidad) */
  depositPercent: int("depositPercent").notNull().default(100),
  /** Monto fijo del abono en USD. Si es null, se cobra el total. */
  depositAmount: decimal("depositAmount", { precision: 10, scale: 2 }),
  /** Cupón que aplicó el cliente sobre este enlace de pago */
  couponCode: varchar("couponCode", { length: 64 }),
  couponPercent: int("couponPercent"),
  /** draft | sent | paid | cancelled | expired */
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  /** Pedido generado cuando el cliente paga */
  orderId: int("orderId"),

  expiresAt: timestamp("expiresAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Quote = typeof quotes.$inferSelect;

// ─── Suscriptores ─────────────────────────────────────────────────────────────
// Registro propio de los correos que deja la gente. Antes solo iban a Mailchimp
// y al correo del dueño, así que no había forma de consultarlos desde el panel.
export const subscribers = mysqlTable("subscribers", {
  id: int("id").autoincrement().primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  // "worldfest" o "newsletter"
  source: varchar("source", { length: 32 }).notNull().default("newsletter"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Subscriber = typeof subscribers.$inferSelect;

// ─── Media Library ────────────────────────────────────────────────────────────
// Depósito central de archivos subidos a R2. Subir aquí NO publica nada:
// después hay que asignar el archivo a su espacio desde el gestor de imágenes.
export const mediaAssets = mysqlTable("mediaAssets", {
  id: int("id").autoincrement().primaryKey(),
  url: text("url").notNull(),
  storageKey: varchar("storageKey", { length: 512 }).notNull(),
  fileName: varchar("fileName", { length: 256 }).notNull(),
  mimeType: varchar("mimeType", { length: 100 }).notNull(),
  sizeBytes: int("sizeBytes").notNull().default(0),
  altText: varchar("altText", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type MediaAsset = typeof mediaAssets.$inferSelect;

// ─── Order Items ──────────────────────────────────────────────────────────────
export const orderItems = mysqlTable("orderItems", {
  id: int("id").autoincrement().primaryKey(),
  orderId: int("orderId").notNull().references(() => orders.id),
  productId: int("productId").references(() => products.id),
  variantId: int("variantId").references(() => productVariants.id),
  productName: varchar("productName", { length: 256 }).notNull(),
  variantName: varchar("variantName", { length: 128 }),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  quantity: int("quantity").notNull(),
  imageUrl: text("imageUrl"),
});

export type OrderItem = typeof orderItems.$inferSelect;
export type InsertOrderItem = typeof orderItems.$inferInsert;

// ─── Site Settings ─────────────────────────────────────────────────────────────────────────────────
export const siteSettings = mysqlTable("siteSettings", {
  id: int("id").autoincrement().primaryKey(),
  key: varchar("key", { length: 128 }).notNull().unique(),
  value: text("value"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SiteSetting = typeof siteSettings.$inferSelect;
export type InsertSiteSetting = typeof siteSettings.$inferInsert;

// ─── Auth Tokens (Magic Link / Verificación de email) ─────────────────────────
export const authTokens = mysqlTable("authTokens", {
  id:        int("id").autoincrement().primaryKey(),
  token:     varchar("token", { length: 128 }).notNull().unique(),
  email:     varchar("email", { length: 320 }).notNull(),
  type:      mysqlEnum("type", ["magic_link", "email_verify"]).notNull(),
  used:      boolean("used").default(false).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type AuthToken = typeof authTokens.$inferSelect;
export type InsertAuthToken = typeof authTokens.$inferInsert;

// ─── Admin Notifications ───────────────────────────────────────────────────────
export const adminNotifications = mysqlTable("adminNotifications", {
  id: int("id").autoincrement().primaryKey(),
  type: mysqlEnum("type", ["new_order", "new_subscriber", "new_user"]).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  body: varchar("body", { length: 500 }).notNull(),
  read: boolean("read").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type AdminNotification = typeof adminNotifications.$inferSelect;
export type InsertAdminNotification = typeof adminNotifications.$inferInsert;

// ─── Order Notifications (customer) ──────────────────────────────────────────
export const orderNotifications = mysqlTable("orderNotifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  orderId: int("orderId").notNull(),
  orderNumber: varchar("orderNumber", { length: 100 }).notNull(),
  type: varchar("type", { length: 50 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  body: varchar("body", { length: 500 }).notNull(),
  read: boolean("read").default(false),
  createdAt: timestamp("createdAt").defaultNow(),
});

export type OrderNotification = typeof orderNotifications.$inferSelect;
export type InsertOrderNotification = typeof orderNotifications.$inferInsert;

// ─── Wishlist ──────────────────────────────────────────────────────────────────
export const wishlist = mysqlTable("wishlist", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id),
  productId: int("productId").notNull().references(() => products.id),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// ─── FAQ Items ────────────────────────────────────────────────────────────────
export const faqItems = mysqlTable("faqItems", {
  id: int("id").autoincrement().primaryKey(),
  question: varchar("question", { length: 500 }).notNull(),
  answer: text("answer").notNull(),
  category: varchar("category", { length: 100 }).default("General"),
  position: int("position").default(0),
  active: boolean("active").default(true),
  createdAt: timestamp("createdAt").defaultNow(),
});

export type FaqItem = typeof faqItems.$inferSelect;
export type InsertFaqItem = typeof faqItems.$inferInsert;

// ─── Installment Plans ────────────────────────────────────────────────────────
export const installmentPlans = mysqlTable("installmentPlans", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id),
  productId: int("productId").notNull().references(() => products.id),
  productName: varchar("productName", { length: 256 }).notNull(),
  totalAmount: decimal("totalAmount", { precision: 10, scale: 2 }).notNull(),
  amountPaid: decimal("amountPaid", { precision: 10, scale: 2 }).default("0").notNull(),
  installments: int("installments").default(3).notNull(),
  status: mysqlEnum("status", ["active", "completed", "cancelled"]).default("active").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type InstallmentPlan = typeof installmentPlans.$inferSelect;
export type InsertInstallmentPlan = typeof installmentPlans.$inferInsert;

// ─── Installment Payments ─────────────────────────────────────────────────────
export const installmentPayments = mysqlTable("installmentPayments", {
  id: int("id").autoincrement().primaryKey(),
  planId: int("planId").notNull().references(() => installmentPlans.id),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  paymentReference: varchar("paymentReference", { length: 256 }),
  receiptUrl: text("receiptUrl"),
  receiptHolder: varchar("receiptHolder", { length: 256 }),
  paymentMethod: varchar("paymentMethod", { length: 64 }),
  status: mysqlEnum("status", ["pending", "verifying", "approved", "rejected"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type InstallmentPayment = typeof installmentPayments.$inferSelect;
export type InsertInstallmentPayment = typeof installmentPayments.$inferInsert;

// ─── LinkBio Items ────────────────────────────────────────────────────────────
export const linkBioItems = mysqlTable("linkBioItems", {
  id: int("id").autoincrement().primaryKey(),
  label: varchar("label", { length: 200 }).notNull(),
  url: varchar("url", { length: 500 }).notNull(),
  position: int("position").default(0),
  active: boolean("active").default(true),
  createdAt: timestamp("createdAt").defaultNow(),
});

export type LinkBioItem = typeof linkBioItems.$inferSelect;
export type InsertLinkBioItem = typeof linkBioItems.$inferInsert;

// ─── Popups ───────────────────────────────────────────────────────────────────
export const popups = mysqlTable('popups', {
  id: int('id').autoincrement().primaryKey(),
  name: varchar('name', { length: 200 }).notNull(),
  active: boolean('active').default(false),
  title: varchar('title', { length: 300 }),
  subtitle: varchar('subtitle', { length: 500 }),
  bodyText: text('bodyText'),
  buttonText: varchar('buttonText', { length: 200 }),
  buttonUrl: varchar('buttonUrl', { length: 500 }),
  image: varchar('image', { length: 500 }),
  showEmail: boolean('showEmail').default(false),
  couponCode: varchar('couponCode', { length: 100 }),
  triggerType: varchar('triggerType', { length: 50 }).default('time'),
  triggerDelay: int('triggerDelay').default(3),
  triggerPage: varchar('triggerPage', { length: 200 }),
  triggerProductId: int('triggerProductId'),
  showOnce: boolean('showOnce').default(true),
  startDate: timestamp('startDate'),
  endDate: timestamp('endDate'),
  position: varchar('position', { length: 50 }).default('center'),
  audience: varchar('audience', { length: 20 }).default('all'),
  createdAt: timestamp('createdAt').defaultNow(),
});

export type Popup = typeof popups.$inferSelect;
export type InsertPopup = typeof popups.$inferInsert;

// ─── Cosplay Guild ────────────────────────────────────────────────────────────
export const cosplayApplications = mysqlTable('cosplayApplications', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId'),
  artisticName: varchar('artisticName', { length: 200 }),
  photo: varchar('photo', { length: 500 }),
  bannerImage: varchar('bannerImage', { length: 500 }),
  gallery: json('gallery'),
  bio: text('bio'),
  fullName: varchar('fullName', { length: 200 }).notNull(),
  lastName: varchar('lastName', { length: 200 }).notNull(),
  age: int('age').notNull(),
  city: varchar('city', { length: 200 }).notNull(),
  country: varchar('country', { length: 200 }).notNull(),
  address: text('address').notNull(),
  phone: varchar('phone', { length: 50 }).notNull(),
  email: varchar('email', { length: 200 }).notNull(),
  experience: int('experience').notNull(),
  instagram: varchar('instagram', { length: 200 }),
  tiktok: varchar('tiktok', { length: 200 }),
  youtube: varchar('youtube', { length: 200 }),
  facebook: varchar('facebook', { length: 200 }),
  twitter: varchar('twitter', { length: 200 }),
  whyIsekai: text('whyIsekai').notNull(),
  status: varchar('status', { length: 20 }).default('pending'),
  rejectionReason: text('rejectionReason'),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const cosplayers = mysqlTable('cosplayers', {
  id: int('id').autoincrement().primaryKey(),
  userId: int('userId'),
  applicationId: int('applicationId').notNull(),
  artisticName: varchar('artisticName', { length: 200 }).notNull(),
  bio: text('bio'),
  photo: varchar('photo', { length: 500 }),
  bannerImage: varchar('bannerImage', { length: 500 }),
  gallery: json('gallery').$type<string[]>(),
  tier: varchar('tier', { length: 20 }).default('bronce'),
  totalFollowers: int('totalFollowers').default(0),
  ticketBalance: int('ticketBalance').default(0),
  cashBalance: decimal('cashBalance', { precision: 10, scale: 2 }).default('0.00'),
  referralCode: varchar('referralCode', { length: 50 }),
  username: varchar('username', { length: 100 }),
  kitOrderId: int('kitOrderId'),
  isActive: boolean('isActive').default(true),
  instagram: varchar('instagram', { length: 200 }),
  tiktok: varchar('tiktok', { length: 200 }),
  youtube: varchar('youtube', { length: 200 }),
  facebook: varchar('facebook', { length: 200 }),
  twitter: varchar('twitter', { length: 200 }),
  approvedAt: timestamp('approvedAt').defaultNow(),
});

export const cosplayActivities = mysqlTable('cosplayActivities', {
  id: int('id').autoincrement().primaryKey(),
  title: varchar('title', { length: 300 }).notNull(),
  description: text('description'),
  basePoints: int('basePoints').notNull(),
  type: varchar('type', { length: 50 }).default('post'),
  // Fecha límite opcional: null = la misión no caduca
  deadline: timestamp('deadline'),
  // Cuántas entregas hacen falta para completarla (1 = misión simple)
  phases: int('phases').notNull().default(1),
  active: boolean('active').default(true),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const cosplaySubmissions = mysqlTable('cosplaySubmissions', {
  id: int('id').autoincrement().primaryKey(),
  cosplayerId: int('cosplayerId').notNull(),
  activityId: int('activityId').notNull(),
  evidenceUrl: varchar('evidenceUrl', { length: 500 }).notNull(),
  // Qué fase de la misión cubre esta entrega (1 en misiones simples)
  phase: int('phase').notNull().default(1),
  status: varchar('status', { length: 20 }).default('pending'),
  pointsAwarded: int('pointsAwarded'),
  evaluationDeadline: timestamp('evaluationDeadline'),
  evaluatedAt: timestamp('evaluatedAt'),
  // Por qué el equipo la rechazó: se le muestra al cosplayer para que corrija
  rejectionReason: text('rejectionReason'),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const cosplayTicketLedger = mysqlTable('cosplayTicketLedger', {
  id: int('id').autoincrement().primaryKey(),
  cosplayerId: int('cosplayerId').notNull(),
  amount: int('amount').notNull(),
  cashAmount: decimal('cashAmount', { precision: 10, scale: 2 }),
  type: varchar('type', { length: 20 }).notNull(),
  ledgerType: varchar('ledgerType', { length: 20 }).default('ticket'),
  description: varchar('description', { length: 500 }),
  submissionId: int('submissionId'),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const cosplayDiscountCodes = mysqlTable('cosplayDiscountCodes', {
  id: int('id').autoincrement().primaryKey(),
  cosplayerId: int('cosplayerId').notNull(),
  code: varchar('code', { length: 50 }).notNull(),
  discountPercent: int('discountPercent').notNull(),
  ticketCost: int('ticketCost').notNull(),
  used: boolean('used').default(false),
  usedAt: timestamp('usedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const cosplayCashWithdrawals = mysqlTable('cosplayCashWithdrawals', {
  id: int('id').autoincrement().primaryKey(),
  cosplayerId: int('cosplayerId').notNull(),
  amount: decimal('amount', { precision: 10, scale: 2 }).notNull(),
  status: varchar('status', { length: 20 }).default('pending'),
  paymentMethod: varchar('paymentMethod', { length: 100 }),
  paymentDetails: text('paymentDetails'),
  notes: text('notes'),
  processedAt: timestamp('processedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
});

// ─── Blog ─────────────────────────────────────────────────────────────────────
export const blogPosts = mysqlTable('blogPosts', {
  id: int('id').autoincrement().primaryKey(),
  title: varchar('title', { length: 500 }).notNull(),
  slug: varchar('slug', { length: 500 }).notNull(),
  excerpt: text('excerpt'),
  content: longtext('content'),
  coverImage: varchar('coverImage', { length: 500 }),
  category: varchar('category', { length: 100 }),
  tags: json('tags').$type<string[]>(),
  status: varchar('status', { length: 20 }).default('draft'),
  authorName: varchar('authorName', { length: 200 }).default('Isekai World'),
  metaTitle: varchar('metaTitle', { length: 500 }),
  metaDescription: text('metaDescription'),
  metaKeywords: text('metaKeywords'),
  views: int('views').default(0),
  publishedAt: timestamp('publishedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow().onUpdateNow(),
});

export const blogCategories = mysqlTable('blogCategories', {
  id: int('id').autoincrement().primaryKey(),
  name: varchar('name', { length: 200 }).notNull(),
  slug: varchar('slug', { length: 200 }).notNull(),
  description: text('description'),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const blogComments = mysqlTable('blogComments', {
  id: int('id').autoincrement().primaryKey(),
  postId: int('postId').notNull(),
  userId: int('userId'),
  guestName: varchar('guestName', { length: 200 }),
  guestEmail: varchar('guestEmail', { length: 200 }),
  content: text('content').notNull(),
  status: varchar('status', { length: 20 }).default('pending'),
  createdAt: timestamp('createdAt').defaultNow(),
});

// ─── Gift Cards ───────────────────────────────────────────────────────────────
export const giftCards = mysqlTable('giftCards', {
  id: int('id').autoincrement().primaryKey(),
  code: varchar('code', { length: 50 }).notNull(),
  amount: decimal('amount', { precision: 10, scale: 2 }).notNull(),
  currency: varchar('currency', { length: 10 }).default('USD'),
  status: varchar('status', { length: 20 }).default('active'),
  discountType: varchar('discountType', { length: 20 }).default('fixed'),
  discountPercent: decimal('discountPercent', { precision: 5, scale: 2 }).default('0'),
  maxUses: int('maxUses').default(1),
  currentUses: int('currentUses').default(0),
  minOrderAmount: decimal('minOrderAmount', { precision: 10, scale: 2 }).default('0'),
  expiresAt: timestamp('expiresAt'),
  onlyNewUsers: boolean('onlyNewUsers').default(false),
  oncePerUser: boolean('oncePerUser').default(false),
  usedBy: int('usedBy'),
  usedAt: timestamp('usedAt'),
  orderId: int('orderId'),
  notes: text('notes'),
  createdAt: timestamp('createdAt').defaultNow(),
});

export type GiftCard = typeof giftCards.$inferSelect;
export type InsertGiftCard = typeof giftCards.$inferInsert;

// ─── Gift Card Usages ─────────────────────────────────────────────────────────
export const giftCardUsages = mysqlTable('giftCardUsages', {
  id: int('id').autoincrement().primaryKey(),
  giftCardId: int('giftCardId').notNull(),
  userId: int('userId').notNull(),
  orderId: int('orderId'),
  usedAt: timestamp('usedAt').defaultNow(),
});

// ─── World Fest: raid comunitario ──────────────────────────────────────────────
/**
 * Jefe con una sola barra de vida para todos los visitantes de la landing.
 * Solo uno está activo a la vez (el más reciente con activo = true).
 */
export const wfRaid = mysqlTable("wfRaid", {
  id: int("id").autoincrement().primaryKey(),
  nombre: varchar("nombre", { length: 80 }).notNull(),
  vidaMax: int("vidaMax").notNull(),
  danio: int("danio").default(0).notNull(),
  activo: boolean("activo").default(true).notNull(),
  derrotadoEn: timestamp("derrotadoEn"),
  /** Cuándo se envió el correo del premio a todos los participantes */
  premioEnviadoEn: timestamp("premioEnviadoEn"),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});

/** Usuarios que pidieron no recibir el recordatorio diario del raid */
export const wfRaidBajas = mysqlTable("wfRaidBajas", {
  userId: int("userId").primaryKey(),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});

/**
 * Un ataque por visitante y por día (hora de Venezuela). La clave es un
 * identificador anónimo que guarda el navegador; la IP limita a quien
 * intente saltárselo borrando datos.
 */
export const wfRaidAtaques = mysqlTable("wfRaidAtaques", {
  id: int("id").autoincrement().primaryKey(),
  raidId: int("raidId").notNull(),
  clave: varchar("clave", { length: 64 }).notNull(),
  ip: varchar("ip", { length: 64 }).notNull(),
  dia: varchar("dia", { length: 10 }).notNull(),
  golpes: int("golpes").notNull(),
  /** Si el ataque se anuló por trampa (auto clicker): el motivo; si no, vacío */
  motivo: varchar("motivo", { length: 40 }),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});

// ─── World Fest: confirmaciones a la rueda de prensa ───────────────────────────
/**
 * Una fila por navegador que confirmó asistencia. No hay registro: la clave
 * es un identificador anónimo que guarda el navegador. Sirve solo para
 * contar cuántos vendrán.
 */
export const wfPrensaConfirmaciones = mysqlTable("wfPrensaConfirmaciones", {
  id: int("id").autoincrement().primaryKey(),
  clave: varchar("clave", { length: 64 }).notNull().unique(),
  ip: varchar("ip", { length: 64 }).notNull(),
  /** Datos que la persona deja después de confirmar (opcionales) */
  tienda: varchar("tienda", { length: 150 }),
  /** «tienda» (tienda o marca) o «medio» (medio de comunicación) */
  tipo: varchar("tipo", { length: 20 }),
  email: varchar("email", { length: 320 }),
  whatsapp: varchar("whatsapp", { length: 30 }),
  datosEn: timestamp("datosEn"),
  /** El día de la rueda: cuándo llegó y quién del staff la marcó */
  asistioEn: timestamp("asistioEn"),
  asistioPor: varchar("asistioPor", { length: 150 }),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});

// ─── Patrocinantes: banners del carrusel de la zona del cazador ────────────────
export const patrocinantes = mysqlTable("patrocinantes", {
  id: int("id").autoincrement().primaryKey(),
  nombre: varchar("nombre", { length: 120 }).notNull(),
  imagenUrl: varchar("imagenUrl", { length: 500 }).notNull(),
  /** A dónde lleva el banner al tocarlo (opcional) */
  enlace: varchar("enlace", { length: 500 }),
  orden: int("orden").default(0).notNull(),
  /** Se muestra en el Fest (Level Pass y portada del Fest) */
  activo: boolean("activo").default(true).notNull(),
  /** Se muestra en el carrusel de aliados de la tienda */
  enTienda: boolean("enTienda").default(false).notNull(),
  /** Perfil de la marca en el Level Pass (todo opcional) */
  logoUrl: varchar("logoUrl", { length: 500 }),
  descripcion: text("descripcion"),
  categoria: varchar("categoria", { length: 60 }),
  /** Lo que ofrece a los asistentes, p. ej. «10% mostrando tu Level Pass» */
  beneficio: varchar("beneficio", { length: 200 }),
  /** Dónde encontrarla en el evento, p. ej. «Stand 12, pasillo B» */
  ubicacion: varchar("ubicacion", { length: 120 }),
  /** Redes, ya como enlaces completos */
  instagram: varchar("instagram", { length: 300 }),
  tiktok: varchar("tiktok", { length: 300 }),
  facebook: varchar("facebook", { length: 300 }),
  youtube: varchar("youtube", { length: 300 }),
  x: varchar("x", { length: 300 }),
  whatsapp: varchar("whatsapp", { length: 300 }),
  /** Correo con el que la marca entra a su portal (marcas.isekaiworld.co) */
  correoContacto: varchar("correoContacto", { length: 320 }),
  /** Veces que se mostró y que se tocó: para rendirle cuentas al patrocinante */
  vistas: int("vistas").default(0).notNull(),
  clics: int("clics").default(0).notNull(),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});

// ─── Campañas de correo (el «Mailchimp propio» del panel) ──────────────────────
export const campanas = mysqlTable("campanas", {
  id: int("id").autoincrement().primaryKey(),
  asunto: varchar("asunto", { length: 150 }).notNull(),
  preheader: varchar("preheader", { length: 150 }),
  titulo: varchar("titulo", { length: 120 }).notNull(),
  cuerpo: text("cuerpo").notNull(),
  imagenUrl: varchar("imagenUrl", { length: 500 }),
  botonTexto: varchar("botonTexto", { length: 40 }),
  botonUrl: varchar("botonUrl", { length: 500 }),
  segmento: varchar("segmento", { length: 20 }).notNull(),
  /** borrador · enviando · enviada · interrumpida */
  estado: varchar("estado", { length: 20 }).default("borrador").notNull(),
  total: int("total").default(0).notNull(),
  enviados: int("enviados").default(0).notNull(),
  fallidos: int("fallidos").default(0).notNull(),
  ultimoError: varchar("ultimoError", { length: 300 }),
  creadoPor: int("creadoPor"),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
  enviadoEn: timestamp("enviadoEn"),
});

/** A quién ya le llegó cada campaña: evita repetir el correo al reanudar */
export const campanaEnvios = mysqlTable("campanaEnvios", {
  id: int("id").autoincrement().primaryKey(),
  campanaId: int("campanaId").notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});

/** Personas que pidieron no recibir campañas (lista de supresión) */
export const bajasMarketing = mysqlTable("bajasMarketing", {
  id: int("id").autoincrement().primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});

// ─── Notificaciones push (app instalada) ───────────────────────────────────────
/** Un registro por dispositivo que aceptó recibir notificaciones */
export const pushSuscripciones = mysqlTable("pushSuscripciones", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  endpoint: varchar("endpoint", { length: 600 }).notNull().unique(),
  p256dh: varchar("p256dh", { length: 200 }).notNull(),
  auth: varchar("auth", { length: 100 }).notNull(),
  dispositivo: varchar("dispositivo", { length: 200 }),
  creadoEn: timestamp("creadoEn").defaultNow().notNull(),
});
