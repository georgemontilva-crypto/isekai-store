import { and, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, like, lt, lte, ne, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getReferralCash, getReferralTickets } from "@shared/referral";
import { urlSegura } from "@shared/blogHtml";
import { sanearHtmlBlog } from "./blogHtml";
import { notifyOwner, notifyCosplayApproved, notifyCosplayRejected, notifyCosplayActivity, sendEmail, notifyCosplayReferralEarned, notifyQuoteReady } from "./_core/notification";
import { io } from "./_core/socket";
import { storageDelete } from "./storage";
import { soloConsulta } from "./mantenimiento";
import { drizzle } from "drizzle-orm/mysql2";
import {
  CartItem,
  InsertUser,
  Order,
  cartItems,
  categories,
  orderItems,
  orders,
  productImages,
  productVariants,
  products,
  users,
  siteSettings,
  mediaAssets,
  subscribers,
  quotes,
  orderPayments,
  guildFeedback,
  authTokens,
  adminNotifications,
  AdminNotification,
  orderNotifications,
  wishlist,
  faqItems,
  InsertFaqItem,
  installmentPlans,
  installmentPayments,
  InstallmentPlan,
  linkBioItems,
  InsertLinkBioItem,
  popups,
  Popup,
  cosplayApplications,
  cosplayers,
  cosplayActivities,
  cosplaySubmissions,
  cosplayTicketLedger,
  cosplayDiscountCodes,
  cosplayCashWithdrawals,
  blogPosts,
  blogCategories,
  blogComments,
  giftCards,
  giftCardUsages,
} from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      // MySQL 8 y 9 piden su clave pública al conectar sin TLS, y mysql2 ya no la
      // acepta sin permiso. La conexión va por la red privada de Railway.
      _db = drizzle({ connection: { uri: process.env.DATABASE_URL, allowPublicKeyRetrieval: true } });
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// ─── Users ────────────────────────────────────────────────────────────────────
export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) { console.warn("[Database] Cannot upsert user: database not available"); return; }

  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};
    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];
    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };
    textFields.forEach(assignNullable);
    if (user.lastSignedIn !== undefined) { values.lastSignedIn = user.lastSignedIn; updateSet.lastSignedIn = user.lastSignedIn; }
    if (user.role !== undefined) { values.role = user.role; updateSet.role = user.role; }
    if (!values.lastSignedIn) values.lastSignedIn = new Date();
    if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
    await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
  } catch (error) { console.error("[Database] Failed to upsert user:", error); throw error; }
}

/**
 * Todas las cuentas de una misma persona. Hasta diciembre de 2026, entrar con
 * Google, con el enlace del correo o pagar una cotización creaba una cuenta
 * distinta para cada caso. El correo está comprobado en todas, así que lo que
 * se guardó en cualquiera de ellas es suyo.
 */
export async function cuentasDeLaPersona(userId: number): Promise<number[]> {
  const db = await getDb();
  if (!db) return [userId];
  const [yo] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const correo = (yo?.email ?? "").trim().toLowerCase();
  if (!correo) return [userId];
  const todas = await db.select({ id: users.id }).from(users).where(sql`LOWER(${users.email}) = ${correo}`);
  return Array.from(new Set([userId, ...todas.map(u => u.id)]));
}

/**
 * La cuenta con la que debe entrar quien comprobó este correo: la que ya
 * tiene, sin importar cómo la creó. Si tiene varias, la más antigua. Así no
 * nacen cuentas repetidas.
 */
export async function cuentaDeCorreo(email: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [u] = await db.select().from(users).where(sql`LOWER(${users.email}) = ${email.trim().toLowerCase()}`).orderBy(users.id).limit(1);
  return u;
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

// ─── Categories ───────────────────────────────────────────────────────────────
/**
 * Colecciones visibles en la tienda.
 *
 * Las desactivadas se ocultan del catálogo y del carrusel, pero conservan sus
 * productos: desactivar no es borrar.
 */
export async function getAllCategories(incluirOcultas = false) {
  const db = await getDb();
  if (!db) return [];
  const q = db.select().from(categories);
  const filas = await (incluirOcultas
    ? q.orderBy(categories.sortOrder, categories.name)
    : q.where(eq(categories.isActive, true)).orderBy(categories.sortOrder, categories.name));
  return filas;
}

export async function getCategoryBySlug(slug: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(categories).where(eq(categories.slug, slug)).limit(1);
  return result[0];
}

export async function createCategory(data: { name: string; slug: string; description?: string; imageUrl?: string; featured?: boolean }) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(categories).values(data);
  const result = await db.select().from(categories).where(eq(categories.slug, data.slug)).limit(1);
  return result[0];
}

export async function updateCategory(id: number, data: Partial<{ name: string; slug: string; description: string; imageUrl: string; featured: boolean; isActive: boolean }>) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(categories).set(data).where(eq(categories.id, id));
}

export async function deleteCategory(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(categories).where(eq(categories.id, id));
}

// ─── Products ─────────────────────────────────────────────────────────────────
export async function getProducts(opts: {
  categoryId?: number;
  status?: "draft" | "published";
  featured?: boolean;
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const db = await getDb();
  if (!db) return { items: [], total: 0 };

  const conditions = [];
  if (opts.categoryId) conditions.push(eq(products.categoryId, opts.categoryId));
  if (opts.status) conditions.push(eq(products.status, opts.status));
  if (opts.featured !== undefined) conditions.push(eq(products.featured, opts.featured));
  if (opts.search) conditions.push(like(products.name, `%${opts.search}%`));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const items = await db
    .select()
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .leftJoin(productImages, and(eq(productImages.productId, products.id), eq(productImages.position, 0)))
    .where(where)
    .orderBy(desc(products.createdAt))
    .limit(opts.limit ?? 50)
    .offset(opts.offset ?? 0);

  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(products)
    .where(where);

  return {
    items: items.map((r) => ({ ...r.products, category: r.categories, imageUrl: r.productImages?.url ?? null })),
    total: Number(countResult?.count ?? 0),
  };
}

export async function getProductBySlug(slug: string) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(eq(products.slug, slug))
    .limit(1);

  if (!result[0]) return undefined;

  const product = { ...result[0].products, category: result[0].categories };
  const images = await db.select().from(productImages).where(eq(productImages.productId, product.id)).orderBy(productImages.position);
  const variants = await db.select().from(productVariants).where(eq(productVariants.productId, product.id));

  return { ...product, images, variants };
}

export async function getProductById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(eq(products.id, id))
    .limit(1);

  if (!result[0]) return undefined;

  const product = { ...result[0].products, category: result[0].categories };
  const images = await db.select().from(productImages).where(eq(productImages.productId, product.id)).orderBy(productImages.position);
  const variants = await db.select().from(productVariants).where(eq(productVariants.productId, product.id));

  return { ...product, images, variants };
}

export async function createProduct(data: {
  name: string;
  slug: string;
  description?: string;
  price: string;
  compareAtPrice?: string;
  categoryId?: number;
  stock?: number;
  status?: "draft" | "published";
  featured?: boolean;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(products).values({
    name: data.name,
    slug: data.slug,
    description: data.description,
    price: data.price,
    compareAtPrice: data.compareAtPrice,
    categoryId: data.categoryId,
    stock: data.stock ?? 0,
    status: data.status ?? "draft",
    featured: data.featured ?? false,
    installmentsEnabled: false,
    initialPayment: null,
  });
  const result = await db.select().from(products).where(eq(products.slug, data.slug)).limit(1);
  return result[0];
}

export async function updateProduct(id: number, data: Partial<{
  name: string; slug: string; description: string; price: string;
  compareAtPrice: string; categoryId: number; stock: number;
  status: "draft" | "published"; featured: boolean;
}>) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(products).set(data).where(eq(products.id, id));
}

export async function deleteProduct(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(productImages).where(eq(productImages.productId, id));
  await db.delete(productVariants).where(eq(productVariants.productId, id));
  await db.delete(products).where(eq(products.id, id));
}

export async function addProductImage(productId: number, url: string, fileKey?: string, altText?: string, position?: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(productImages).values({ productId, url, fileKey, altText, position: position ?? 0 });
}

export async function getProductImage(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const rows = await db.select().from(productImages).where(eq(productImages.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function getProductImages(productId: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  return db.select().from(productImages).where(eq(productImages.productId, productId)).orderBy(productImages.position);
}

export async function deleteProductImage(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(productImages).where(eq(productImages.id, id));
}

export async function upsertProductVariant(data: {
  id?: number;
  productId: number;
  name: string;
  options?: Record<string, string>;
  price?: string;
  stock?: number;
  sku?: string;
  image?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  if (data.id) {
    await db.update(productVariants).set({ name: data.name, options: data.options, price: data.price, stock: data.stock ?? 0, sku: data.sku, image: data.image }).where(eq(productVariants.id, data.id));
  } else {
    await db.insert(productVariants).values({ productId: data.productId, name: data.name, options: data.options, price: data.price, stock: data.stock ?? 0, sku: data.sku, image: data.image });
  }
}

export async function deleteProductVariant(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(productVariants).where(eq(productVariants.id, id));
}

// ─── Cart ─────────────────────────────────────────────────────────────────────
export async function getCartItems(userId?: number, sessionId?: string) {
  const db = await getDb();
  if (!db) return [];

  const condition = userId
    ? eq(cartItems.userId, userId)
    : sessionId
    ? eq(cartItems.sessionId, sessionId)
    : undefined;

  if (!condition) return [];

  const items = await db
    .select()
    .from(cartItems)
    .leftJoin(products, eq(cartItems.productId, products.id))
    .leftJoin(productVariants, eq(cartItems.variantId, productVariants.id))
    .leftJoin(productImages, and(eq(productImages.productId, cartItems.productId), eq(productImages.position, 0)))
    .where(condition);

  return items.map((r) => ({
    ...r.cartItems,
    product: r.products,
    variant: r.productVariants,
    imageUrl: r.productImages?.url,
  }));
}

export async function upsertCartItem(data: {
  userId?: number;
  sessionId?: string;
  productId: number;
  variantId?: number;
  quantity: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const condition = data.userId
    ? and(eq(cartItems.userId, data.userId), eq(cartItems.productId, data.productId), data.variantId ? eq(cartItems.variantId, data.variantId) : sql`variantId IS NULL`)
    : and(eq(cartItems.sessionId, data.sessionId!), eq(cartItems.productId, data.productId), data.variantId ? eq(cartItems.variantId, data.variantId) : sql`variantId IS NULL`);

  const existing = await db.select().from(cartItems).where(condition).limit(1);

  if (existing[0]) {
    await db.update(cartItems).set({ quantity: data.quantity }).where(eq(cartItems.id, existing[0].id));
  } else {
    await db.insert(cartItems).values({
      userId: data.userId,
      sessionId: data.sessionId,
      productId: data.productId,
      variantId: data.variantId,
      quantity: data.quantity,
    });
  }
}

export async function getCartItem(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const rows = await db.select().from(cartItems).where(eq(cartItems.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function removeCartItem(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(cartItems).where(eq(cartItems.id, id));
}

export async function clearCart(userId?: number, sessionId?: string) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  if (userId) await db.delete(cartItems).where(eq(cartItems.userId, userId));
  else if (sessionId) await db.delete(cartItems).where(eq(cartItems.sessionId, sessionId));
}

// ─── Orders ───────────────────────────────────────────────────────────────────
export async function createOrder(data: {
  userId?: number;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  shippingAddress?: { street: string; city: string; state: string; country: string; zip: string };
  subtotal: string;
  total: string;
  notes?: string;
  paymentMethod?: string;
  receiptUrl?: string;
  /** Abono recibido. Si es menor al total, el pedido queda como parcial. */
  amountPaid?: string;
  paymentReference?: string;
  receiptHolder?: string;
  country?: string;
  referralCode?: string;
  referralCosplayerId?: number;
  hasSecretGift?: boolean;
  giftCardCode?: string;
  giftCardDiscount?: string;
  items: Array<{
    /** Nulo en pedidos que no salen del catálogo, como las cotizaciones */
    productId?: number | null;
    variantId?: number | null;
    productName: string;
    variantName?: string;
    price: string;
    quantity: number;
    imageUrl?: string;
  }>;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const orderNumber = `ISK-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  await db.insert(orders).values({
    orderNumber,
    userId: data.userId,
    customerName: data.customerName,
    customerEmail: data.customerEmail,
    customerPhone: data.customerPhone,
    shippingAddress: data.shippingAddress,
    subtotal: data.subtotal,
    total: data.total,
    notes: data.notes,
    paymentMethod: data.paymentMethod,
    country: data.country,
    referralCode: data.referralCode,
    referralCosplayerId: data.referralCosplayerId,
    hasSecretGift: data.hasSecretGift ?? false,
    giftCardCode: data.giftCardCode,
    giftCardDiscount: data.giftCardDiscount ?? "0.00",
    receiptUrl: data.receiptUrl,
    paymentReference: data.paymentReference,
    receiptHolder: data.receiptHolder,
    status: "pending",
    // Si el cliente ya subió su comprobante, el pago queda en verificación
    amountPaid: data.amountPaid,
    paymentStatus: data.receiptUrl ? "verifying" : "pending",
  });

  const [orderResult] = await db.select().from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
  if (!orderResult) throw new Error("Failed to create order");

  for (const item of data.items) {
    await db.insert(orderItems).values({
      orderId: orderResult.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantName: item.variantName,
      price: item.price,
      quantity: item.quantity,
      imageUrl: item.imageUrl,
    });
  }

  return orderResult;
}

export async function getOrders(opts: { userId?: number; userIds?: number[]; status?: string; limit?: number; offset?: number; archived?: boolean }) {
  const db = await getDb();
  if (!db) return { items: [], total: 0 };

  const conditions = [];
  if (opts.userId) conditions.push(eq(orders.userId, opts.userId));
  if (opts.userIds) conditions.push(inArray(orders.userId, opts.userIds));
  if (opts.status) conditions.push(eq(orders.status, opts.status as Order["status"]));
  // Por defecto la bandeja muestra solo los pedidos activos
  if (opts.archived !== undefined) conditions.push(eq(orders.archived, opts.archived));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const items = await db.select().from(orders).where(where).orderBy(desc(orders.createdAt)).limit(opts.limit ?? 20).offset(opts.offset ?? 0);
  const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(orders).where(where);

  return { items, total: Number(countResult?.count ?? 0) };
}

/** Lo que lleva cada pedido, para mostrarlo en la bandeja sin abrir la ficha */
export async function articulosDePedidos(ids: number[]) {
  const porPedido = new Map<number, { nombre: string; variante: string | null; cantidad: number }[]>();
  const db = await getDb();
  if (!db || ids.length === 0) return porPedido;
  const filas = await db.select({ orderId: orderItems.orderId, nombre: orderItems.productName, variante: orderItems.variantName, cantidad: orderItems.quantity })
    .from(orderItems).where(inArray(orderItems.orderId, ids)).orderBy(orderItems.id);
  for (const f of filas) porPedido.set(f.orderId, [...(porPedido.get(f.orderId) ?? []), { nombre: f.nombre, variante: f.variante, cantidad: f.cantidad }]);
  return porPedido;
}

export async function getOrderById(id: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!order) return undefined;
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, id));
  return { ...order, items };
}

export async function getOrderByNumber(orderNumber: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [order] = await db.select().from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
  if (!order) return undefined;
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  return { ...order, items };
}

export async function updateOrderStatus(
  id: number,
  status: Order["status"],
  trackingNumber?: string,
  trackingCarrier?: string
) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(orders).set({
    status,
    ...(trackingNumber !== undefined ? { trackingNumber } : {}),
    ...(trackingCarrier !== undefined ? { trackingCarrier } : {}),
  }).where(eq(orders.id, id));
}

// ─── Dashboard Metrics ────────────────────────────────────────────────────────
// ─── Site Settings ─────────────────────────────────────────────────────────────────────────────────
export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const [row] = await db.select().from(siteSettings).where(eq(siteSettings.key, key)).limit(1);
  return row?.value ?? null;
}

export async function upsertSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const existing = await db.select().from(siteSettings).where(eq(siteSettings.key, key)).limit(1);
  if (existing[0]) {
    await db.update(siteSettings).set({ value }).where(eq(siteSettings.key, key));
  } else {
    await db.insert(siteSettings).values({ key, value });
  }
}

export async function getAllSettings(): Promise<Record<string, string>> {
  const db = await getDb();
  if (!db) return {};
  const rows = await db.select().from(siteSettings);
  return Object.fromEntries(rows.map((r) => [r.key, r.value ?? ""]));
}

// ─── Dashboard Metrics ───────────────────────────────────────────────────────────────────────────────
export async function getDashboardMetrics() {
  const db = await getDb();
  if (!db) return { totalRevenue: 0, totalOrders: 0, recentOrders: [], topProducts: [], revenueResetAt: null as string | null };

  // Fecha de corte del contador: si el admin lo reinició, solo se suman los
  // pedidos posteriores. No se borra ni se modifica ningún pedido.
  const [resetRow] = await db.select().from(siteSettings).where(eq(siteSettings.key, 'revenue_reset_at')).limit(1);
  const resetAt = resetRow?.value ? new Date(resetRow.value) : null;
  const desdeCorte = resetAt && !isNaN(resetAt.getTime()) ? gte(orders.createdAt, resetAt) : undefined;

  // Se cuenta el dinero REALMENTE recibido, no el importe del pedido: si hubo
  // abono, `amountPaid` manda. Solo se usa `total` cuando no se registró
  // ningún abono (pedidos pagados de una vez, donde amountPaid queda en 0).
  const [fullRevenue] = await db
    .select({ total: sql<string>`SUM(CASE WHEN amountPaid > 0 THEN amountPaid ELSE total END)` })
    .from(orders)
    .where(desdeCorte ? and(eq(orders.paymentStatus, 'approved'), desdeCorte) : eq(orders.paymentStatus, 'approved'));

  const [partialRevenue] = await db
    .select({ total: sql<string>`SUM(amountPaid)` })
    .from(orders)
    .where(desdeCorte ? and(eq(orders.paymentStatus, 'partial'), desdeCorte) : eq(orders.paymentStatus, 'partial'));

  const totalRevenue = parseFloat(fullRevenue?.total ?? '0') + parseFloat(partialRevenue?.total ?? '0');

  const [orderCount] = await db.select({ count: sql<number>`count(*)` }).from(orders).where(desdeCorte);

  const recentOrders = await db.select().from(orders).orderBy(desc(orders.createdAt)).limit(5);

  const topProducts = await db
    .select({
      productId: orderItems.productId,
      productName: orderItems.productName,
      totalSold: sql<number>`SUM(${orderItems.quantity})`,
      revenue: sql<string>`SUM(${orderItems.price} * ${orderItems.quantity})`,
    })
    .from(orderItems)
    .groupBy(orderItems.productId, orderItems.productName)
    .orderBy(desc(sql`SUM(${orderItems.quantity})`))
    .limit(5);

  return {
    totalRevenue,
    totalOrders: Number(orderCount?.count ?? 0),
    recentOrders,
    topProducts,
    revenueResetAt: resetAt ? resetAt.toISOString() : null,
  };
}

// ─── Auth Tokens ──────────────────────────────────────────────────────────────
export async function createAuthToken(data: {
  token: string;
  email: string;
  type: "magic_link" | "email_verify";
  expiresAt: Date;
}): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(authTokens).values(data);
}

export async function getAuthToken(token: string): Promise<typeof authTokens.$inferSelect | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(authTokens).where(eq(authTokens.token, token)).limit(1);
  return rows[0] ?? null;
}

/** Gasta el enlace. Devuelve false si otro ya lo gastó: solo entra el primero. */
export async function markAuthTokenUsed(token: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const [res] = await db.update(authTokens).set({ used: true }).where(and(eq(authTokens.token, token), eq(authTokens.used, false))) as any;
  return filasAfectadas(res) > 0;
}

export async function deleteExpiredAuthTokens(): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.delete(authTokens).where(sql`${authTokens.expiresAt} < NOW()`);
}

// ─── Admin Notifications ──────────────────────────────────────────────────────
export async function insertAdminNotification(data: { type: AdminNotification["type"]; title: string; body: string }): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.insert(adminNotifications).values(data);

  // Notificación push a los teléfonos de los administradores (app cerrada)
  void import("./push").then(m => m.enviarPushAdmins({ titulo: data.title, cuerpo: data.body, url: "/admin", etiqueta: data.type }));

  // Aviso en vivo al panel: sin esto había que recargar para verlo
  try {
    io?.to("admin").emit("admin:notificacion", {
      type: data.type,
      title: data.title,
      body: data.body,
    });
  } catch (e) {
    console.warn("[Notificaciones] No se pudo avisar al panel:", e);
  }
}

export async function getAdminNotifications(): Promise<AdminNotification[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(adminNotifications).orderBy(desc(adminNotifications.createdAt)).limit(50);
}

export async function getAdminUnreadCount(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select().from(adminNotifications).where(eq(adminNotifications.read, false));
  return rows.length;
}

export async function markAllAdminNotificationsRead(): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(adminNotifications).set({ read: true });
}

export async function markAdminNotificationRead(id: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(adminNotifications).set({ read: true }).where(eq(adminNotifications.id, id));
}

// ─── Order Notifications (customer) ──────────────────────────────────────────
export async function insertOrderNotification(data: {
  userId: number; orderId: number; orderNumber: string;
  type: string; title: string; body: string;
}): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.insert(orderNotifications).values(data);
}

export async function getUserOrderNotifications(userId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(orderNotifications)
    .where(inArray(orderNotifications.userId, await cuentasDeLaPersona(userId)))
    .orderBy(desc(orderNotifications.createdAt))
    .limit(15);
}

export async function getOrderNotificationUnreadCount(userId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select().from(orderNotifications)
    .where(and(inArray(orderNotifications.userId, await cuentasDeLaPersona(userId)), eq(orderNotifications.read, false)));
  return rows.length;
}

/** Marca UNA notificación como leída: se usa al tocarla en la campanita */
export async function markOrderNotificationRead(userId: number, id: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(orderNotifications)
    .set({ read: true })
    .where(and(eq(orderNotifications.id, id), inArray(orderNotifications.userId, await cuentasDeLaPersona(userId))));
}

export async function markAllOrderNotificationsRead(userId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(orderNotifications).set({ read: true }).where(inArray(orderNotifications.userId, await cuentasDeLaPersona(userId)));
}

// ─── Wishlist ──────────────────────────────────────────────────────────────────
export async function getWishlist(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(wishlist)
    .leftJoin(products, eq(wishlist.productId, products.id))
    .leftJoin(productImages, and(eq(productImages.productId, products.id), eq(productImages.position, 0)))
    .where(eq(wishlist.userId, userId));
  return rows.map(r => ({ ...r.wishlist, product: r.products ? { ...r.products, imageUrl: r.productImages?.url ?? null } : null }));
}

export async function toggleWishlist(userId: number, productId: number): Promise<{ saved: boolean }> {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const existing = await db.select().from(wishlist)
    .where(and(eq(wishlist.userId, userId), eq(wishlist.productId, productId)))
    .limit(1);
  if (existing.length) {
    await db.delete(wishlist).where(eq(wishlist.id, existing[0].id));
    return { saved: false };
  }
  await db.insert(wishlist).values({ userId, productId });
  return { saved: true };
}

export async function isInWishlist(userId: number, productId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db.select().from(wishlist)
    .where(and(eq(wishlist.userId, userId), eq(wishlist.productId, productId)))
    .limit(1);
  return rows.length > 0;
}

// ─── FAQ ──────────────────────────────────────────────────────────────────────
export async function getPublicFaqItems() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(faqItems)
    .where(eq(faqItems.active, true))
    .orderBy(faqItems.position);
}

export async function getAllFaqItems() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(faqItems).orderBy(faqItems.position);
}

export async function createFaqItem(data: Pick<InsertFaqItem, "question" | "answer" | "category" | "position">) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(faqItems).values(data);
}

export async function updateFaqItem(id: number, data: Partial<Pick<InsertFaqItem, "question" | "answer" | "category" | "position" | "active">>) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(faqItems).set(data).where(eq(faqItems.id, id));
}

export async function deleteFaqItem(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(faqItems).where(eq(faqItems.id, id));
}

// ─── Payment helpers ──────────────────────────────────────────────────────────
export async function submitOrderReceipt(
  orderId: number,
  data: { receiptUrl: string; paymentReference: string; receiptHolder: string }
) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(orders).set({
    receiptUrl: data.receiptUrl,
    paymentReference: data.paymentReference,
    receiptHolder: data.receiptHolder,
    paymentStatus: "verifying",
  }).where(eq(orders.id, orderId));
}

export async function verifyOrderPayment(
  orderId: number,
  approved: boolean
) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  if (!approved) {
    await db.update(orders).set({ paymentStatus: "rejected" }).where(eq(orders.id, orderId));
    return { completo: false };
  }

  // Verificar un pago NO significa que se pagó todo: si lo recibido es menor
  // al total, el pedido queda como PARCIAL con su saldo pendiente. Antes se
  // marcaba "approved" sin mirar el importe, y un abono de $8 sobre $15
  // aparecía como pagado por completo.
  const [pedido] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!pedido) throw new Error("El pedido no existe");

  // Todo pasa por el punto único, que además acredita la comisión
  const r = await marcarPedidoPagado(orderId);
  await db.update(orders).set({ status: "preparing" }).where(eq(orders.id, orderId));
  return r;
}

export async function updateOrderPaymentStatus(orderNumber: string, paymentStatus: string) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  // 'paid' is Bold's conceptual status; map to 'approved' for the DB enum
  const dbPaymentStatus = paymentStatus === "paid" ? "approved" : (paymentStatus as Order["paymentStatus"]);
  return db.update(orders)
    .set({
      paymentStatus: dbPaymentStatus,
      ...(paymentStatus === "paid" ? { status: "preparing" as Order["status"] } : {}),
      updatedAt: new Date(),
    })
    .where(eq(orders.orderNumber, orderNumber));
}

export async function createManualOrder(input: {
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  userId?: number | null;
  items: Array<{ productName: string; quantity: number; price: string }>;
  total: string;
  notes?: string;
  shippingAddress?: { street: string; city: string; state: string; country: string; zip: string };
}) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error('DB not available');
  const orderNumber = `IW-${Date.now()}-MAN`;
  const itemsText = input.items.map(i => `• ${i.productName} ×${i.quantity} @ $${i.price}`).join('\n');
  const fullNotes = [input.notes, itemsText].filter(Boolean).join('\n\n');
  await db.insert(orders).values({
    orderNumber,
    userId: input.userId ?? null,
    customerName: input.customerName,
    customerEmail: input.customerEmail,
    customerPhone: input.customerPhone ?? '',
    shippingAddress: input.shippingAddress ?? { street: '', city: '', state: '', country: '', zip: '' },
    total: input.total,
    subtotal: input.total,
    status: 'pending',
    paymentStatus: 'approved',
    notes: fullNotes,
  });
  const [newOrder] = await db.select().from(orders).where(eq(orders.orderNumber, orderNumber));
  return { orderNumber, id: newOrder?.id };
}

export async function findUserByEmail(email: string) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  return result[0] ?? null;
}

export async function getOrdersByPaymentStatus(paymentStatus?: string) {
  const db = await getDb();
  if (!db) return { items: [], total: 0 };
  const where = paymentStatus
    ? eq(orders.paymentStatus, paymentStatus as Order["paymentStatus"])
    : undefined;
  const items = await db.select().from(orders).where(where).orderBy(desc(orders.createdAt)).limit(50);
  const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(orders).where(where);
  return { items, total: Number(countResult?.count ?? 0) };
}

// ─── Installment Plans ────────────────────────────────────────────────────────
export async function createInstallmentPlan(data: {
  userId: number;
  productId: number;
  productName: string;
  totalAmount: string;
  amountPaid: string;
  installments: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(installmentPlans).values({ ...data, status: "active" });
  const [plan] = await db.select().from(installmentPlans)
    .where(and(eq(installmentPlans.userId, data.userId), eq(installmentPlans.productId, data.productId)))
    .orderBy(desc(installmentPlans.createdAt)).limit(1);
  return plan!;
}

export async function getMyInstallmentPlans(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const plans = await db.select().from(installmentPlans)
    .where(inArray(installmentPlans.userId, await cuentasDeLaPersona(userId)))
    .orderBy(desc(installmentPlans.createdAt));
  const result = [];
  for (const plan of plans) {
    const payments = await db.select().from(installmentPayments)
      .where(eq(installmentPayments.planId, plan.id))
      .orderBy(desc(installmentPayments.createdAt));
    result.push({ ...plan, payments });
  }
  return result;
}

export async function submitInstallmentPayment(data: {
  planId: number;
  amount: string;
  paymentReference: string;
  receiptUrl: string;
  receiptHolder: string;
  paymentMethod: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(installmentPayments).values({ ...data, status: "pending" });
}

export async function verifyInstallmentPayment(paymentId: number, approved: boolean) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const status = approved ? "approved" : "rejected";
  // Un pago se revisa una sola vez: aprobarlo dos veces lo sumaba dos veces
  const [res] = await db.update(installmentPayments).set({ status })
    .where(and(eq(installmentPayments.id, paymentId), inArray(installmentPayments.status, ["pending", "verifying"]))) as any;
  if (!filasAfectadas(res)) throw new Error("Ese pago ya fue revisado");
  if (approved) {
    const [payment] = await db.select().from(installmentPayments).where(eq(installmentPayments.id, paymentId)).limit(1);
    if (payment) {
      const [plan] = await db.select().from(installmentPlans).where(eq(installmentPlans.id, payment.planId)).limit(1);
      if (plan) {
        // La suma la hace la base: dos aprobaciones a la vez no se pisan
        await db.update(installmentPlans).set({ amountPaid: sql`${installmentPlans.amountPaid} + ${payment.amount}` }).where(eq(installmentPlans.id, plan.id));
        await db.update(installmentPlans).set({ status: "completed" })
          .where(and(eq(installmentPlans.id, plan.id), sql`${installmentPlans.amountPaid} >= ${installmentPlans.totalAmount}`));
      }
    }
  }
}

export async function getAllInstallmentPlans() {
  const db = await getDb();
  if (!db) return [];
  const plans = await db.select().from(installmentPlans).orderBy(desc(installmentPlans.createdAt));
  const result = [];
  for (const plan of plans) {
    const payments = await db.select().from(installmentPayments)
      .where(eq(installmentPayments.planId, plan.id))
      .orderBy(desc(installmentPayments.createdAt));
    result.push({ ...plan, payments });
  }
  return result;
}

export async function updateProductPaymentSettings(id: number, data: { installmentsEnabled: boolean; initialPayment?: string | null }) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(products).set({
    installmentsEnabled: data.installmentsEnabled,
    initialPayment: data.initialPayment && data.initialPayment !== '' ? data.initialPayment : null,
  }).where(eq(products.id, id));
}

export async function getPendingOrdersCount(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const result = await db.select({ count: count() }).from(orders).where(eq(orders.status, "pending"));
  return result[0]?.count ?? 0;
}

/**
 * Lo que de verdad espera al equipo, con las MISMAS reglas que la bandeja
 * «Por atender» de Pedidos (sin archivados, cancelados ni kits):
 *   · pagos: pedidos con un comprobante o un abono por revisar
 *   · empezar: pedidos ya pagados que nadie ha empezado a preparar
 * Antes el Inicio contaba como «pago por revisar» a clientes que aún no
 * habían pagado, y avisaba de trabajo que no existía.
 */
export async function resumenPendientesPedidos(): Promise<{ pagos: number; empezar: number; encargos: number; solicitudes: number }> {
  const db = await getDb();
  if (!db) return { pagos: 0, empezar: 0, encargos: 0, solicitudes: 0 };
  // Los pedidos que nacen de un encargo se cuentan aparte: se manejan en Encargos
  const [filas] = await db.execute(sql`
    SELECT
      SUM(CASE WHEN o.paymentStatus = 'verifying'
                 OR EXISTS (SELECT 1 FROM orderPayments op WHERE op.orderId = o.id AND op.status = 'pending')
               THEN 1 ELSE 0 END) AS pagos,
      SUM(CASE WHEN o.status = 'pending' AND o.paymentStatus IN ('approved', 'partial')
                AND NOT EXISTS (SELECT 1 FROM orderPayments op WHERE op.orderId = o.id AND op.status = 'pending')
                AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.orderId = o.id)
               THEN 1 ELSE 0 END) AS empezar,
      SUM(CASE WHEN o.status = 'pending' AND o.paymentStatus IN ('approved', 'partial')
                AND EXISTS (SELECT 1 FROM quotes q WHERE q.orderId = o.id)
               THEN 1 ELSE 0 END) AS encargos
    FROM orders o
    WHERE o.archived = 0 AND o.status <> 'cancelled' AND o.orderNumber NOT LIKE 'IW-KIT-%'`) as any;
  const f = filas?.[0] ?? {};
  // Encargos pedidos desde la tienda que esperan su precio
  let solicitudes = 0;
  try {
    const [[s1]] = await db.execute(sql`SELECT COUNT(*) AS n FROM quotes WHERE origen = 'web' AND status = 'draft'`) as any;
    solicitudes = Number(s1?.n ?? 0);
  } catch { /* la columna se crea al arrancar */ }
  return { pagos: Number(f.pagos ?? 0), empezar: Number(f.empezar ?? 0), encargos: Number(f.encargos ?? 0), solicitudes };
}

export async function getPendingPaymentsCount(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const result = await db.select({ count: count() })
    .from(orders)
    .where(or(eq(orders.paymentStatus, 'pending'), eq(orders.paymentStatus, 'verifying')));
  return result[0]?.count ?? 0;
}

// ─── Users (admin) ────────────────────────────────────────────────────────────
/** Gestor del panel: las apps que puede administrar quien no es administrador */
export async function setAdminApps(userId: number, apps: string[]) {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) throw new Error("La cuenta no existe");
  if (u.role === "admin") throw new Error("Es administrador: ya gestiona todo. Quítale el acceso completo primero.");
  const validas = ["tienda", "fest", "guild", "web"].filter(a => apps.includes(a));
  await db.update(users).set({ adminApps: validas.length ? validas.join(",") : null }).where(eq(users.id, userId));
  return { ok: true, apps: validas };
}

export async function getUsers({ search, role }: { search?: string; role?: string }) {
  const db = await getDb();
  if (!db) return [];
  let query = db.select({
    id: users.id,
    name: users.name,
    email: users.email,
    role: users.role,
    adminApps: users.adminApps,
    loginMethod: users.loginMethod,
    createdAt: users.createdAt,
  }).from(users);

  const conditions = [];
  if (search) {
    conditions.push(
      or(
        like(users.name, `%${search}%`),
        like(users.email, `%${search}%`)
      )
    );
  }
  if (role === 'equipo') {
    // El equipo del panel: administradores y gestores de alguna app
    conditions.push(or(eq(users.role, 'admin'), and(isNotNull(users.adminApps), ne(users.adminApps, ''))));
  } else if (role && role !== 'all') {
    conditions.push(eq(users.role, role as 'user' | 'admin'));
  }
  if (conditions.length) {
    query = query.where(and(...conditions)) as typeof query;
  }

  return query.orderBy(desc(users.createdAt));
}

/** Cuántos administradores hay: nunca se puede quedar en cero */
async function contarAdmins(db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  const [r] = await db.select({ n: count() }).from(users).where(eq(users.role, 'admin'));
  return Number(r?.n ?? 0);
}

/**
 * Cambiar el rol de una cuenta. Nadie se quita a sí mismo el acceso (se
 * quedaría fuera del panel a mitad de lo que hacía) y siempre queda al menos
 * un administrador.
 */
export async function updateUserRole(userId: number, role: 'user' | 'admin', porUserId?: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  if (porUserId === userId && role !== 'admin') throw new Error("No puedes quitarte tu propio acceso de administrador. Pídeselo a otro admin.");
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) throw new Error("Esa cuenta ya no existe");
  if (u.role === 'admin' && role !== 'admin' && (await contarAdmins(db)) <= 1) throw new Error("Es el único administrador: da acceso a otra cuenta antes de quitárselo.");
  await db.update(users).set({ role }).where(eq(users.id, userId));
}

export async function deleteUser(userId: number, porUserId?: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  if (porUserId === userId) throw new Error("No puedes borrar tu propia cuenta desde el panel.");
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) return;
  if (u.role === 'admin' && (await contarAdmins(db)) <= 1) throw new Error("Es el único administrador: no se puede borrar.");
  await db.delete(users).where(eq(users.id, userId));
}

// ─── LinkBio ──────────────────────────────────────────────────────────────────
export async function getPublicLinkBioItems() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(linkBioItems)
    .where(eq(linkBioItems.active, true))
    .orderBy(linkBioItems.position);
}

export async function getAllLinkBioItems() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(linkBioItems).orderBy(linkBioItems.position);
}

export async function createLinkBioItem(data: Pick<InsertLinkBioItem, "label" | "url" | "position">) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(linkBioItems).values(data);
}

export async function updateLinkBioItem(id: number, data: Partial<Pick<InsertLinkBioItem, "label" | "url" | "position" | "active">>) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(linkBioItems).set(data).where(eq(linkBioItems.id, id));
}

export async function deleteLinkBioItem(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(linkBioItems).where(eq(linkBioItems.id, id));
}

export async function reorderLinkBioItems(ids: number[]) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await Promise.all(ids.map((id, i) =>
    db.update(linkBioItems).set({ position: i }).where(eq(linkBioItems.id, id))
  ));
}

// ─── Popups ───────────────────────────────────────────────────────────────────
export async function getActivePopups({ page, productId }: { page?: string; productId?: number }) {
  const db = await getDb();
  if (!db) return [];
  const now = new Date();
  const result = await db.select().from(popups).where(
    and(
      eq(popups.active, true),
      or(isNull(popups.startDate), lte(popups.startDate, now)),
      or(isNull(popups.endDate), gte(popups.endDate, now))
    )
  );
  return result.filter(p => {
    if (p.triggerType === 'page' && p.triggerPage && page) {
      return page.includes(p.triggerPage);
    }
    if (p.triggerType === 'product' && p.triggerProductId && productId) {
      return p.triggerProductId === productId;
    }
    return true;
  });
}

export async function getAllPopups() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(popups).orderBy(desc(popups.createdAt));
}

export async function createPopup(data: Omit<Popup, 'id' | 'createdAt'>) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(popups).values(data as any);
}

export async function updatePopup(id: number, data: Partial<Omit<Popup, 'id' | 'createdAt'>>) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(popups).set(data as any).where(eq(popups.id, id));
}

export async function deletePopup(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.delete(popups).where(eq(popups.id, id));
}

// ─── Cosplay Guild ────────────────────────────────────────────────────────────
const TIER_MULTIPLIERS: Record<string, number> = {
  bronce: 1, plata: 1.5, oro: 2, diamante: 3, platino: 5,
};
const DISCOUNT_COSTS: Record<number, number> = {
  10: 500, 20: 1000, 30: 2000, 50: 5000,
};

export async function getApprovedCosplayers() {
  const db = await getDb();
  if (!db) return [];

  const filas = await db.select().from(cosplayers)
    .where(eq(cosplayers.isActive, true))
    .orderBy(desc(cosplayers.approvedAt));

  // El perfil interno del dueño nunca sale en el directorio público, aunque
  // quedara marcado como activo: se crea solo para previsualizar el panel de
  // cosplayers, no es un cosplayer real del Guild.
  const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, 'admin'));
  const idsAdmin = new Set(admins.map(a => a.id));

  return filas.filter(c => !c.userId || !idsAdmin.has(c.userId));
}

export async function getCosplayerByUserId(userId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select().from(cosplayers).where(eq(cosplayers.userId, userId)).limit(1);
  if (result[0]) return result[0];

  /**
   * La misma persona puede tener dos cuentas con el mismo correo: una al
   * entrar con Google y otra al entrar con el enlace del correo. El perfil de
   * cosplayer queda atado a la primera que usó, así que al entrar por la otra
   * vía veía «No eres cosplayer aún». Ambas vías comprueban el correo, por lo
   * que si otra cuenta con ESE MISMO correo tiene el perfil, es el suyo.
   */
  const [yo] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const correo = (yo?.email ?? "").trim().toLowerCase();
  if (!correo) return null;
  const gemelas = await db.select({ id: users.id }).from(users)
    .where(and(sql`LOWER(${users.email}) = ${correo}`, sql`${users.id} <> ${userId}`));
  for (const g of gemelas) {
    const r = await db.select().from(cosplayers).where(eq(cosplayers.userId, g.id)).limit(1);
    if (r[0]) return r[0];
  }
  return null;
}

/**
 * La última solicitud al Guild de quien entra sin perfil de cosplayer: por
 * su cuenta o por el correo de su cuenta (pudo postularse con otra). Sirve
 * para decirle «tu solicitud está en revisión» o por qué se rechazó, en vez
 * de un «No eres cosplayer» que no explica nada.
 */
export async function miSolicitudCosplay(userId: number) {
  const db = await getDb();
  if (!db) return null;
  const [yo] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const correo = (yo?.email ?? "").trim().toLowerCase();
  const [s] = await db.select({
    status: cosplayApplications.status,
    rejectionReason: cosplayApplications.rejectionReason,
    createdAt: cosplayApplications.createdAt,
  }).from(cosplayApplications)
    .where(correo ? or(eq(cosplayApplications.userId, userId), sql`LOWER(${cosplayApplications.email}) = ${correo}`) : eq(cosplayApplications.userId, userId))
    .orderBy(desc(cosplayApplications.id)).limit(1);
  return { correo: yo?.email ?? null, solicitud: s ?? null };
}

/**
 * Fecha límite de una misión. El panel envía solo el día («2026-12-20») y
 * antes se guardaba como la medianoche UTC: en Venezuela eso es el 19 a las
 * 8 de la noche, así que la misión cerraba un día antes de lo anunciado.
 * Ahora vale hasta el final de ese día en hora de Venezuela (UTC-4, sin
 * horario de verano).
 */
export function finDelDiaCaracas(v: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? new Date(`${v.trim()}T23:59:59-04:00`) : new Date(v);
}

export async function getCosplayerById(id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select().from(cosplayers).where(eq(cosplayers.id, id)).limit(1);
  return result[0] ?? null;
}

export async function createCosplayApplication(data: any) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(cosplayApplications).values(data);
  await insertAdminNotification({
    type: 'new_subscriber',
    title: '🎭 Nueva solicitud Cosplay Guild',
    body: `${data.fullName} ${data.lastName} de ${data.country} quiere unirse al Guild.`,
  });
  try {
    await notifyOwner({
      title: 'Nueva solicitud de cosplayer — Isekai World',
      content: `Nombre: ${data.fullName} ${data.lastName}\nPaís: ${data.country}\nEmail: ${data.email}\nInstagram: ${data.instagram ?? 'No indicado'}\nTikTok: ${data.tiktok ?? 'No indicado'}\nExperiencia: ${data.experience} años\n\nRevisa la solicitud en el panel admin → Cosplay Guild → Solicitudes.`,
    });
  } catch { /* non-critical */ }
}

export async function getAdminUsers() {
  const db = await getDb();
  if (!db) return [];
  return db.select({ id: users.id }).from(users).where(eq(users.role, 'admin'));
}

/** Misiones cumplidas (todas sus fases aprobadas): la cifra pública del perfil */
export async function misionesCumplidas(cosplayerId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  try {
    const [filas] = await db.execute(sql`
      SELECT COUNT(*) AS n FROM (
        SELECT s.activityId, COUNT(DISTINCT s.phase) AS fases, MAX(COALESCE(a.phases, 1)) AS total
        FROM cosplaySubmissions s JOIN cosplayActivities a ON a.id = s.activityId
        WHERE s.cosplayerId = ${cosplayerId} AND s.status = 'approved'
        GROUP BY s.activityId HAVING fases >= total
      ) t`) as any;
    return Number(filas?.[0]?.n ?? 0);
  } catch (e) {
    console.error("[Guild] No se pudieron contar las misiones:", e);
    return 0;
  }
}

export async function getCosplayerByUsername(username: string) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select().from(cosplayers)
    .where(and(eq(cosplayers.username, username), eq(cosplayers.isActive, true)));
  return result[0] ?? null;
}

export async function approveCosplayApplication(input: {
  applicationId: number;
  tier: string;
  totalFollowers: number;
  kitProductId?: number | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const appRows = await db.select().from(cosplayApplications)
    .where(eq(cosplayApplications.id, input.applicationId)).limit(1);
  const app = appRows[0];
  if (!app) throw new Error('Application not found');

  const artisticName = (app.artisticName ?? '').trim() || `${app.fullName} ${app.lastName}`;

  // Una solicitud se aprueba UNA sola vez: el cambio solo ocurre si sigue
  // pendiente. Antes, aprobarla dos veces (doble toque, o dos paneles
  // abiertos) creaba dos perfiles y dos kits; y se podía aprobar una ya
  // rechazada, cuyas fotos ya se habían borrado.
  const [resAprobar] = await db.update(cosplayApplications)
    .set({ status: 'approved' })
    .where(and(eq(cosplayApplications.id, input.applicationId), eq(cosplayApplications.status, 'pending'))) as any;
  if (!filasAfectadas(resAprobar)) throw new Error('Esta solicitud ya fue decidida');

  // Usuario público (/cosplay/guild/usuario) desde el nombre artístico. Debe
  // ser único: antes dos «Kira» quedaban con el mismo y el perfil del segundo
  // nunca se podía abrir.
  const base = artisticName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'cosplayer';
  let username = base;
  for (let n = 2; n < 500; n++) {
    const [ya] = await db.select({ id: cosplayers.id }).from(cosplayers).where(eq(cosplayers.username, username)).limit(1);
    if (!ya) break;
    username = `${base}-${n}`;
  }

  // Código de referido único
  const nameSlug = artisticName
    .toUpperCase()
    .normalize('NFD')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'GUILD';
  let referralCode = '';
  for (let intento = 0; intento < 20; intento++) {
    referralCode = `ISK-${nameSlug}-${Math.floor(1000 + Math.random() * 9000)}`;
    const [ya] = await db.select({ id: cosplayers.id }).from(cosplayers).where(eq(cosplayers.referralCode, referralCode)).limit(1);
    if (!ya) break;
  }

  // Crear orden del kit — si falla, continuar igual sin abortar la aprobación
  let kitOrderId: number | null = null;
  let orderNumber = '';
  try {
    const existingKitOrders = await db.select({ orderNumber: orders.orderNumber })
      .from(orders)
      .where(like(orders.orderNumber, 'IW-KIT-%'));
    const maxNumber = existingKitOrders.reduce((max, o) => {
      const num = parseInt(o.orderNumber.replace('IW-KIT-', '')) || 0;
      return Math.max(max, num);
    }, 0);
    orderNumber = `IW-KIT-${String(maxNumber + 1).padStart(4, '0')}`;

    await db.insert(orders).values({
      orderNumber,
      userId: app.userId ?? undefined,
      customerName: `${app.fullName} ${app.lastName}`,
      customerEmail: app.email,
      customerPhone: app.phone,
      shippingAddress: { street: app.address, city: app.city, state: '', country: app.country, zip: '' },
      total: '0.00',
      subtotal: '0.00',
      status: 'preparing',
      paymentStatus: 'approved',
      notes: `Kit de bienvenida Isekai Cosplay Guild — ${artisticName}`,
    });

    const [kitOrder] = await db.select().from(orders)
      .where(eq(orders.orderNumber, orderNumber)).limit(1);

    if (kitOrder) {
      kitOrderId = kitOrder.id;
      if (input.kitProductId) {
        const [kitProduct] = await db.select().from(products)
          .where(eq(products.id, input.kitProductId)).limit(1);
        await db.insert(orderItems).values({
          orderId: kitOrder.id,
          productId: input.kitProductId,
          productName: kitProduct?.name ?? 'Kit de bienvenida',
          price: kitProduct?.price ?? '0.00',
          quantity: 1,
        });
      }
    }
    console.log('[Kit] Orden creada:', orderNumber);
  } catch (kitErr) {
    console.warn('[Kit] Error creando orden del kit — continuando sin kit:', kitErr);
  }

  // Crear perfil de cosplayer independientemente del resultado del kit. Si
  // falla, la solicitud vuelve a «por decidir»: si no, quedaba aprobada y sin
  // perfil, y ya no aparecía en ninguna bandeja.
  let galeria: string[] | null = null;
  try {
    let g: unknown = app.gallery;
    // MariaDB devuelve el JSON como texto; a veces viene codificado dos veces
    for (let i = 0; i < 2 && typeof g === 'string'; i++) g = JSON.parse(g);
    galeria = Array.isArray(g) ? g.filter((u: unknown): u is string => typeof u === 'string') : null;
  } catch { galeria = null; }
  try {
  await db.insert(cosplayers).values({
    userId: app.userId,
    applicationId: input.applicationId,
    artisticName: artisticName,
    bio: app.bio ?? null,
    photo: app.photo ?? null,
    bannerImage: app.bannerImage ?? null,
    gallery: galeria,
    tier: input.tier,
    totalFollowers: input.totalFollowers,
    instagram: app.instagram,
    tiktok: app.tiktok,
    youtube: app.youtube,
    facebook: app.facebook,
    twitter: app.twitter,
    ticketBalance: 0,
    cashBalance: '0.00',
    referralCode,
    username,
    kitOrderId,
    isActive: true,
  });
  } catch (e) {
    await db.update(cosplayApplications).set({ status: 'pending' }).where(eq(cosplayApplications.id, input.applicationId));
    throw e;
  }

  try {
    await notifyCosplayApproved(app.email, app.fullName, artisticName, input.tier);
  } catch { /* non-critical */ }

  try {
    if (orderNumber) {
      await insertAdminNotification({
        type: 'new_order',
        title: `Kit ${orderNumber} generado`,
        body: `Kit de bienvenida creado para ${artisticName} (${input.tier.toUpperCase()})`,
      });
    }
  } catch { /* non-critical */ }

  return { orderNumber, kitOrderId };
}

export async function rejectCosplayApplication(input: { applicationId: number; reason: string }) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const appRows = await db.select().from(cosplayApplications)
    .where(eq(cosplayApplications.id, input.applicationId)).limit(1);
  const app = appRows[0];
  if (!app) throw new Error('Application not found');
  // Solo se rechaza lo que sigue pendiente: rechazar una ya aprobada borraba
  // las fotos que su perfil de cosplayer sigue usando.
  const [resRechazo] = await db.update(cosplayApplications)
    .set({ status: 'rejected', rejectionReason: input.reason })
    .where(and(eq(cosplayApplications.id, input.applicationId), eq(cosplayApplications.status, 'pending'))) as any;
  if (!filasAfectadas(resRechazo)) throw new Error('Esta solicitud ya fue decidida');

  // Eliminar imágenes de R2
  if (app) {
    const base = ENV.r2PublicUrl.replace(/\/+$/, '');
    const urlToKey = (url: string) => url.replace(`${base}/`, '');
    const toDelete: string[] = [];
    if (app.photo) toDelete.push(urlToKey(app.photo));
    if ((app as any).bannerImage) toDelete.push(urlToKey((app as any).bannerImage));
    if (app.gallery) {
      const gallery = Array.isArray(app.gallery) ? app.gallery : JSON.parse(app.gallery as string);
      gallery.forEach((url: string) => toDelete.push(urlToKey(url)));
    }
    for (const key of toDelete) {
      try {
        await storageDelete(key);
        console.log('[R2] Deleted:', key);
      } catch (err) {
        console.warn('[R2] Failed to delete:', key, err);
      }
    }
  }

  try {
    if (app?.email) await notifyCosplayRejected(app.email, app.fullName, input.reason);
  } catch { /* non-critical */ }
}

export async function updateCosplayerProfile(userId: number, data: {
  artisticName?: string;
  bio?: string; photo?: string; bannerImage?: string; gallery?: string[];
  instagram?: string; tiktok?: string; youtube?: string; facebook?: string; twitter?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const cosplayer = await getCosplayerByUserId(userId);
  if (!cosplayer) throw new Error('Not a cosplayer');

  const cambios: any = { ...data };

  // El nombre artístico no puede repetirse: es lo que identifica al cosplayer
  // en el directorio y en su enlace público.
  if (data.artisticName) {
    const nombre = data.artisticName.trim();
    const todos = await db.select().from(cosplayers);
    const repetido = todos.some(
      c => c.id !== cosplayer.id && c.artisticName.trim().toLowerCase() === nombre.toLowerCase(),
    );
    if (repetido) throw new Error("Ya hay otro cosplayer con ese nombre");
    cambios.artisticName = nombre;
  }

  await db.update(cosplayers).set(cambios).where(eq(cosplayers.id, cosplayer.id));
}

/** Normaliza un enlace para comparar: sin protocolo, sin www, sin barra final
    ni parámetros de campaña. Así "instagram.com/p/ABC" y
    "https://www.instagram.com/p/ABC/?igshid=x" cuentan como el MISMO enlace. */
export function normalizarEnlace(url: string): string {
  let v = url.trim().toLowerCase();
  v = v.replace(/^https?:\/\//, '').replace(/^www\./, '');
  v = v.split('#')[0];
  const [base, query] = v.split('?');
  const limpio = base.replace(/\/+$/, '');
  if (!query) return limpio;
  // Se conservan los parámetros que identifican contenido (ej. ?v= de YouTube)
  const utiles = new URLSearchParams();
  new URLSearchParams(query).forEach((val, k) => {
    if (/^(utm_|igshid|fbclid|si$|feature$)/i.test(k)) return;
    utiles.append(k, val);
  });
  const q = utiles.toString();
  return q ? `${limpio}?${q}` : limpio;
}

/**
 * Registra la entrega de UNA fase de una misión.
 *
 * Reglas que se validan en el servidor (no basta con el formulario):
 *  - el enlace es obligatorio y debe ser una URL http(s) válida
 *  - no se puede repetir un enlace ya usado por ese cosplayer en esa misión
 *  - no se puede reenviar una fase ya entregada
 *  - las fases se entregan en orden
 *  - si la misión tiene fecha límite y ya pasó, no se admite
 */
export async function submitCosplayActivity(
  userId: number,
  input: { activityId: number; evidenceUrl: string; phase?: number },
) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const cosplayer = await getCosplayerByUserId(userId);
  if (!cosplayer) throw new Error('Not a cosplayer');

  const url = (input.evidenceUrl ?? '').trim();
  if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(url)) {
    throw new Error('Debes pegar el enlace de tu publicación para completar la fase');
  }

  const [actividad] = await db.select().from(cosplayActivities)
    .where(eq(cosplayActivities.id, input.activityId)).limit(1);
  if (!actividad) throw new Error('La misión no existe');
  if (actividad.active === false) throw new Error('Esta misión ya no está activa');
  if (actividad.deadline && new Date(actividad.deadline).getTime() < Date.now()) {
    throw new Error('La fecha límite de esta misión ya pasó');
  }

  const totalFases = actividad.phases ?? 1;
  const fase = input.phase ?? 1;
  if (fase < 1 || fase > totalFases) throw new Error('Fase inválida');

  // Las entregas rechazadas no cuentan: esa fase se puede volver a entregar.
  // Antes el panel la ofrecía de nuevo pero aquí se respondía «Ya entregaste
  // la fase», y la misión quedaba bloqueada para siempre.
  const previas = (await db.select().from(cosplaySubmissions)
    .where(and(
      eq(cosplaySubmissions.cosplayerId, cosplayer.id),
      eq(cosplaySubmissions.activityId, input.activityId),
    ))).filter(p => p.status !== 'rejected');

  if (previas.some(p => (p.phase ?? 1) === fase)) {
    throw new Error(`Ya entregaste la fase ${fase} de esta misión`);
  }

  const esperada = (previas.length ?? 0) + 1;
  if (fase !== esperada) {
    throw new Error(`Debes completar primero la fase ${esperada}`);
  }

  const nuevo = normalizarEnlace(url);
  if (previas.some(p => normalizarEnlace(p.evidenceUrl) === nuevo)) {
    throw new Error('Ese enlace ya lo usaste en otra fase. Cada fase necesita una publicación distinta.');
  }

  const evalDeadline = new Date();
  evalDeadline.setDate(evalDeadline.getDate() + 30);

  await db.insert(cosplaySubmissions).values({
    cosplayerId: cosplayer.id,
    activityId: input.activityId,
    evidenceUrl: url,
    phase: fase,
    status: 'pending',
    evaluationDeadline: evalDeadline,
  });

  return {
    fase,
    totalFases,
    completada: fase >= totalFases,
    artisticName: cosplayer.artisticName,
    cosplayerId: cosplayer.id,
    tituloMision: actividad.title,
    evidenceUrl: url,
  };
}

/** Entregas del cosplayer en una misión, para dibujar la barra de progreso */
export async function getMyActivityProgress(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const cosplayer = await getCosplayerByUserId(userId);
  if (!cosplayer) return [];
  return db.select().from(cosplaySubmissions)
    .where(eq(cosplaySubmissions.cosplayerId, cosplayer.id))
    .orderBy(desc(cosplaySubmissions.id));
}

export async function evaluateCosplaySubmission(input: { submissionId: number; pointsAwarded: number; status: string; motivo?: string | null }) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const subRows = await db.select().from(cosplaySubmissions)
    .where(eq(cosplaySubmissions.id, input.submissionId)).limit(1);
  const sub = subRows[0];
  if (!sub) throw new Error('Submission not found');
  const cosplayer = await getCosplayerById(sub.cosplayerId);
  if (!cosplayer) throw new Error('Cosplayer not found');

  const multiplier = TIER_MULTIPLIERS[cosplayer.tier ?? 'bronce'] ?? 1;
  let finalPoints = Math.round(input.pointsAwarded * multiplier);

  // Misión por fases con fecha límite: la recompensa es TODO o NADA. Si la
  // fecha pasó y no entregó todas las fases, no se paga aunque haya subido
  // algunas — así el plazo significa algo.
  const [actividad] = await db.select().from(cosplayActivities)
    .where(eq(cosplayActivities.id, sub.activityId)).limit(1);

  const totalFases = actividad?.phases ?? 1;
  // Para el aviso al cosplayer
  let aprobadasMision = input.status === 'approved' ? 1 : 0;
  let fueraDePlazo = false;

  if (totalFases > 1) {
    // Estado del resto de fases (esta aún no está guardada con su nuevo estado)
    const entregas = await db.select().from(cosplaySubmissions)
      .where(and(
        eq(cosplaySubmissions.cosplayerId, sub.cosplayerId),
        eq(cosplaySubmissions.activityId, sub.activityId),
      ));

    const otras = entregas.filter(e => e.id !== sub.id);
    const aprobadasOtras = otras.filter(e => e.status === 'approved').length;
    // Contando ESTA evaluación
    const aprobadasTotal = aprobadasOtras + (input.status === 'approved' ? 1 : 0);
    const todasAprobadas = aprobadasTotal >= totalFases;
    aprobadasMision = aprobadasTotal;

    // REGLA: la recompensa se libera SOLO cuando están las N fases y TODAS
    // aprobadas. Aprobar una fase suelta no paga nada; el pago completo se
    // hace al aprobar la última que faltaba.
    if (!todasAprobadas) {
      finalPoints = 0;
      console.log(
        `[Misión] ${cosplayer.artisticName} · "${actividad?.title}": ` +
        `${aprobadasTotal}/${totalFases} fases aprobadas — aún sin recompensa.`
      );
    } else {
      // Se paga la misión completa una sola vez
      finalPoints = Math.round((actividad?.basePoints ?? input.pointsAwarded) * multiplier);
      console.log(
        `[Misión] ${cosplayer.artisticName} completó "${actividad?.title}": ` +
        `se liberan ${finalPoints} tickets.`
      );
    }

    // Con fecha límite, además, todas debieron entregarse a tiempo
    if (actividad?.deadline && new Date(actividad.deadline).getTime() < Date.now()) {
      const entregadasATiempo = entregas.filter(
        e => e.status !== 'rejected' && new Date(e.createdAt as any).getTime() <= new Date(actividad.deadline as any).getTime()
      ).length;
      if (entregadasATiempo < totalFases) {
        if (todasAprobadas) fueraDePlazo = true;
        finalPoints = 0;
        console.warn(
          `[Misión] ${cosplayer.artisticName} no completó "${actividad?.title}" dentro del plazo ` +
          `(${entregadasATiempo}/${totalFases} a tiempo): sin recompensa.`
        );
      }
    }
  }

  // Una entrega se evalúa UNA sola vez: el cambio solo ocurre si sigue
  // pendiente. Antes, aprobarla dos veces (doble toque, o desde el panel del
  // computador y el del teléfono) acreditaba los tickets dos veces.
  const [resEval] = await db.update(cosplaySubmissions).set({
    status: input.status,
    pointsAwarded: finalPoints,
    evaluatedAt: new Date(),
    rejectionReason: input.status === 'rejected' ? (input.motivo?.trim() || null) : null,
  }).where(and(eq(cosplaySubmissions.id, input.submissionId), eq(cosplaySubmissions.status, 'pending'))) as any;
  if (!filasAfectadas(resEval)) throw new Error('Esta entrega ya fue evaluada');

  if (input.status === 'approved' && finalPoints > 0) {
    await db.update(cosplayers)
      .set({ ticketBalance: sql`ticketBalance + ${finalPoints}` })
      .where(eq(cosplayers.id, cosplayer.id));
    await db.insert(cosplayTicketLedger).values({
      cosplayerId: cosplayer.id,
      amount: finalPoints,
      type: 'earned',
      description: `Actividad completada (x${multiplier} tier ${cosplayer.tier})`,
      submissionId: input.submissionId,
    });
  }

  // Aviso al cosplayer: correo, push y en vivo. Sale en segundo plano para
  // que el panel del equipo no espere al correo.
  const mision = actividad?.title ?? 'tu misión';
  const avisos = await import('./guildAvisos');
  const aviso = input.status === 'rejected'
    ? avisos.avisoEntregaRechazada({ mision, fase: sub.phase ?? 1, fases: totalFases, motivo: input.motivo?.trim() || null })
    : finalPoints > 0
      ? avisos.avisoEntregaAprobada({
          mision, fase: sub.phase ?? 1, fases: totalFases, tickets: finalPoints,
          base: totalFases > 1 ? (actividad?.basePoints ?? input.pointsAwarded) : input.pointsAwarded,
          multiplicador: multiplier, nivel: cosplayer.tier ?? 'bronce',
          balance: (cosplayer.ticketBalance ?? 0) + finalPoints,
        })
      : fueraDePlazo
        ? avisos.avisoFueraDePlazo({ mision })
        : totalFases > 1
          ? avisos.avisoFaseAprobada({ mision, fase: sub.phase ?? 1, fases: totalFases, aprobadas: aprobadasMision })
          : null;
  if (aviso) void avisos.avisarCosplayer(cosplayer.id, aviso);
}

export async function redeemCosplayDiscountCode(userId: number, discountPercent: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const cosplayer = await getCosplayerByUserId(userId);
  if (!cosplayer) throw new Error('Not a cosplayer');
  const cost = DISCOUNT_COSTS[discountPercent];
  if (!cost) throw new Error('Invalid discount');
  if ((cosplayer.ticketBalance ?? 0) < cost) {
    throw new Error(`Tickets insuficientes. Necesitas ${cost}, tienes ${cosplayer.ticketBalance}`);
  }
  const code = `ISK-${discountPercent}OFF-${nanoid(8).toUpperCase()}`;
  // Solo descuenta si los tickets alcanzan en ese momento (dos canjes a la
  // vez dejaban el saldo en negativo y entregaban dos códigos)
  const [resCanje] = await db.update(cosplayers)
    .set({ ticketBalance: sql`ticketBalance - ${cost}` })
    .where(and(eq(cosplayers.id, cosplayer.id), sql`ticketBalance >= ${cost}`)) as any;
  if (!filasAfectadas(resCanje)) throw new Error(`Tickets insuficientes. Necesitas ${cost}.`);
  await db.insert(cosplayDiscountCodes).values({ cosplayerId: cosplayer.id, code, discountPercent, ticketCost: cost });
  await db.insert(cosplayTicketLedger).values({
    cosplayerId: cosplayer.id, amount: -cost, type: 'redeemed',
    description: `Código de descuento ${discountPercent}% canjeado`,
  });
  return { code, discountPercent };
}

export async function getCosplayerTickets(userId: number) {
  const db = await getDb();
  if (!db) return null;
  const cosplayer = await getCosplayerByUserId(userId);
  if (!cosplayer) return null;
  const ledger = await db.select().from(cosplayTicketLedger)
    .where(eq(cosplayTicketLedger.cosplayerId, cosplayer.id))
    .orderBy(desc(cosplayTicketLedger.createdAt));
  return { balance: cosplayer.ticketBalance ?? 0, ledger };
}

export async function getMyCosplayerDiscountCodes(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const cosplayer = await getCosplayerByUserId(userId);
  if (!cosplayer) return [];
  return db.select().from(cosplayDiscountCodes)
    .where(eq(cosplayDiscountCodes.cosplayerId, cosplayer.id))
    .orderBy(desc(cosplayDiscountCodes.createdAt));
}

export async function getCosplayApplications(status?: string) {
  const db = await getDb();
  if (!db) return [];
  if (status && status !== 'all') {
    return db.select().from(cosplayApplications)
      .where(eq(cosplayApplications.status, status))
      .orderBy(desc(cosplayApplications.createdAt));
  }
  return db.select().from(cosplayApplications).orderBy(desc(cosplayApplications.createdAt));
}

export async function getAllCosplayers() {
  const db = await getDb();
  if (!db) return [];
  // Con sus correos (solo los ve el administrador): el que puso en la
  // solicitud y el de la cuenta con la que entra
  const filas = await db
    .select({ c: cosplayers, correoSolicitud: cosplayApplications.email, correoCuenta: users.email })
    .from(cosplayers)
    .leftJoin(cosplayApplications, eq(cosplayApplications.id, cosplayers.applicationId))
    .leftJoin(users, eq(users.id, cosplayers.userId))
    .orderBy(desc(cosplayers.approvedAt));
  return filas.map(f => ({ ...f.c, correoSolicitud: f.correoSolicitud ?? null, correoCuenta: f.correoCuenta ?? null }));
}

export async function updateCosplayerTier(input: { cosplayerId: number; tier: string; totalFollowers: number }) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(cosplayers).set({ tier: input.tier, totalFollowers: input.totalFollowers })
    .where(eq(cosplayers.id, input.cosplayerId));
}

export async function suspendCosplayer(cosplayerId: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(cosplayers).set({ isActive: false }).where(eq(cosplayers.id, cosplayerId));
}

/** Devuelve al gremio a un cosplayer suspendido (antes no había forma de deshacer la suspensión desde el panel) */
export async function reactivarCosplayer(cosplayerId: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(cosplayers).set({ isActive: true }).where(eq(cosplayers.id, cosplayerId));
}

export async function getActiveActivities() {
  const db = await getDb();
  if (!db) {
    console.log('[getActiveActivities] DB is null');
    return [];
  }

  const now = new Date();

  const result = await db.select().from(cosplayActivities)
    .where(
      and(
        eq(cosplayActivities.active, true),
        or(
          isNull(cosplayActivities.deadline),
          gt(cosplayActivities.deadline, now)
        )
      )
    )
    .orderBy(desc(cosplayActivities.createdAt));

  console.log('[getActiveActivities] result count:', result.length);
  return result;
}

/**
 * Envía una misión por correo a todos los cosplayers activos.
 * «actualizada» cambia el encabezado y el asunto («Misión actualizada»).
 * Devuelve a cuántos se les envió.
 */
async function notificarMisionACosplayers(data: any, actualizada = false): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const activeCosplayers = await db
    .select({ userId: cosplayers.userId, artisticName: cosplayers.artisticName, tier: cosplayers.tier })
    .from(cosplayers)
    .where(eq(cosplayers.isActive, true));

  let enviados = 0;
  for (const cp of activeCosplayers) {
    if (!cp.userId) continue;
    try {
      const user = await getUserById(cp.userId);
      if (!user?.email) continue;
      if (await notifyCosplayActivity(user.email, cp.artisticName, cp.tier ?? 'bronce', data, { actualizada })) enviados++;
    } catch { /* non-critical */ }
  }
  return enviados;
}

export async function createCosplayActivity(data: any) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.insert(cosplayActivities).values({
    ...data,
    deadline: data.deadline ? finDelDiaCaracas(data.deadline) : null,
  });
  await notificarMisionACosplayers(data);
}

export async function getAllCosplayActivities() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(cosplayActivities).orderBy(desc(cosplayActivities.createdAt));
}

export async function toggleCosplayActivity(id: number, active: boolean) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  await db.update(cosplayActivities).set({ active }).where(eq(cosplayActivities.id, id));
}

export async function deleteCosplayActivity(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(cosplayActivities).where(eq(cosplayActivities.id, id));
}

/**
 * Edita una misión. «deadline»: texto ISO para cambiarla, null para quitarla,
 * sin enviar para dejarla igual. Con «notificar», la misión ya guardada se
 * reenvía por correo a los cosplayers como «Misión actualizada».
 */
export async function updateCosplayActivity(
  id: number,
  data: {
    active?: boolean; title?: string; description?: string | null; basePoints?: number;
    type?: string; deadline?: string | null; phases?: number;
  },
  notificar = false,
): Promise<{ ok: true; enviados: number }> {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const { deadline, ...resto } = data;
  const cambios: Record<string, unknown> = { ...resto };
  if (deadline !== undefined) cambios.deadline = deadline ? finDelDiaCaracas(deadline) : null;
  if (Object.keys(cambios).length > 0) {
    await db.update(cosplayActivities).set(cambios).where(eq(cosplayActivities.id, id));
  }

  let enviados = 0;
  if (notificar) {
    const [mision] = await db.select().from(cosplayActivities).where(eq(cosplayActivities.id, id)).limit(1);
    if (mision) {
      enviados = await notificarMisionACosplayers({
        title: mision.title,
        description: mision.description,
        deadline: mision.deadline ? mision.deadline.toISOString() : null,
        type: mision.type ?? undefined,
        basePoints: mision.basePoints,
        phases: mision.phases,
      }, true);
    }
  }
  return { ok: true, enviados };
}

export async function getMyCosplayerSubmissions(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const cosplayer = await getCosplayerByUserId(userId);
  if (!cosplayer) return [];
  // Con el título de la actividad: el portal muestra de qué es cada entrega
  // (antes solo salía el enlace), aunque la actividad ya no esté activa.
  return db.select({
    id: cosplaySubmissions.id,
    cosplayerId: cosplaySubmissions.cosplayerId,
    activityId: cosplaySubmissions.activityId,
    evidenceUrl: cosplaySubmissions.evidenceUrl,
    phase: cosplaySubmissions.phase,
    status: cosplaySubmissions.status,
    pointsAwarded: cosplaySubmissions.pointsAwarded,
    evaluationDeadline: cosplaySubmissions.evaluationDeadline,
    evaluatedAt: cosplaySubmissions.evaluatedAt,
    rejectionReason: cosplaySubmissions.rejectionReason,
    createdAt: cosplaySubmissions.createdAt,
    activityTitle: cosplayActivities.title,
    activityPhases: cosplayActivities.phases,
  }).from(cosplaySubmissions)
    .leftJoin(cosplayActivities, eq(cosplayActivities.id, cosplaySubmissions.activityId))
    .where(eq(cosplaySubmissions.cosplayerId, cosplayer.id))
    .orderBy(desc(cosplaySubmissions.createdAt));
}

export async function getAllCosplaySubmissions(status?: string) {
  const db = await getDb();
  if (!db) return [];
  const query = db.select({
    id: cosplaySubmissions.id,
    cosplayerId: cosplaySubmissions.cosplayerId,
    activityId: cosplaySubmissions.activityId,
    evidenceUrl: cosplaySubmissions.evidenceUrl,
    status: cosplaySubmissions.status,
    pointsAwarded: cosplaySubmissions.pointsAwarded,
    evaluationDeadline: cosplaySubmissions.evaluationDeadline,
    evaluatedAt: cosplaySubmissions.evaluatedAt,
    rejectionReason: cosplaySubmissions.rejectionReason,
    createdAt: cosplaySubmissions.createdAt,
    artisticName: cosplayers.artisticName,
    tier: cosplayers.tier,
    photo: cosplayers.photo,
    activityTitle: cosplayActivities.title,
    activityBasePoints: cosplayActivities.basePoints,
    // Fase de esta entrega y total de la misión: sin esto el panel mostraba
    // cada entrega suelta y pedía premiar en cada una, cuando el premio va
    // al completar todas.
    phase: cosplaySubmissions.phase,
    activityPhases: cosplayActivities.phases,
  })
  .from(cosplaySubmissions)
  .leftJoin(cosplayers, eq(cosplaySubmissions.cosplayerId, cosplayers.id))
  .leftJoin(cosplayActivities, eq(cosplaySubmissions.activityId, cosplayActivities.id))
  .orderBy(desc(cosplaySubmissions.createdAt));

  const filas = (status && status !== 'all')
    ? await query.where(eq(cosplaySubmissions.status, status))
    : await query;

  // Cuántas fases lleva entregadas cada cosplayer en cada misión: con eso el
  // panel sabe si esta entrega completa la misión o si aún faltan.
  const todas = await db.select({
    cosplayerId: cosplaySubmissions.cosplayerId,
    activityId: cosplaySubmissions.activityId,
    status: cosplaySubmissions.status,
  }).from(cosplaySubmissions);

  return filas.map(f => {
    const delMismo = todas.filter(t => t.cosplayerId === f.cosplayerId && t.activityId === f.activityId);
    const entregadas = delMismo.filter(t => t.status !== 'rejected').length;
    const total = f.activityPhases ?? 1;
    return {
      ...f,
      entregadas,
      totalFases: total,
      /** Solo la última entrega habilita el premio */
      esUltimaFase: (f.phase ?? 1) >= total,
      misionCompleta: entregadas >= total,
    };
  });
}

export async function addEvidenceToSubmission(submissionId: number, additionalUrl: string, cosplayerId?: number) {
  const db = await getDb();
  if (!db) return null;
  const [sub] = await db.select().from(cosplaySubmissions).where(eq(cosplaySubmissions.id, submissionId));
  if (!sub) return null;
  if (cosplayerId !== undefined && sub.cosplayerId !== cosplayerId) return null;
  let urls: string[] = [];
  try { urls = JSON.parse(sub.evidenceUrl); } catch { urls = [sub.evidenceUrl]; }
  urls.push(additionalUrl);
  await db.update(cosplaySubmissions).set({ evidenceUrl: JSON.stringify(urls) }).where(eq(cosplaySubmissions.id, submissionId));
  return { success: true };
}

export async function getCosplayerByReferralCode(code: string) {
  const db = await getDb();
  if (!db) return null;

  const limpio = (code ?? "").trim();
  if (!limpio) return null;

  const result = await db.select({
    id: cosplayers.id,
    artisticName: cosplayers.artisticName,
    tier: cosplayers.tier,
  }).from(cosplayers)
    .where(and(
      eq(cosplayers.referralCode, limpio),
      eq(cosplayers.isActive, true)
    ));
  if (result[0]) return result[0];

  /**
   * Búsqueda tolerante.
   *
   * El código se dicta de viva voz o se copia a mano, así que llega en
   * minúsculas, con espacios o con guiones de más. Antes la comparación era
   * exacta: cualquier diferencia hacía que la compra se guardara sin
   * cosplayer y su comisión se perdiera sin aviso.
   */
  const normalizar = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const buscado = normalizar(limpio);
  if (buscado.length < 3) return null;

  const todos = await db.select({
    id: cosplayers.id,
    artisticName: cosplayers.artisticName,
    tier: cosplayers.tier,
    referralCode: cosplayers.referralCode,
    isActive: cosplayers.isActive,
  }).from(cosplayers);

  const hallado = todos.find(
    c => c.isActive && normalizar(c.referralCode ?? "") === buscado,
  );
  return hallado ? { id: hallado.id, artisticName: hallado.artisticName, tier: hallado.tier } : null;
}

/**
 * Acredita la recompensa de una venta referida: dólares Y tickets, según el
 * tramo del total de la orden. Ambos quedan registrados en el libro mayor
 * como dos apuntes separados, para que el cosplayer vea de dónde sale cada uno.
 */
export async function creditCashToReferrer(
  cosplayerId: number,
  amount: number,
  orderNumber: string,
  tickets: number = 0,
) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  await db.update(cosplayers)
    .set({ cashBalance: sql`cashBalance + ${amount}` })
    .where(eq(cosplayers.id, cosplayerId));

  await db.insert(cosplayTicketLedger).values({
    cosplayerId,
    amount: 0,
    cashAmount: String(amount),
    type: 'earned',
    ledgerType: 'cash',
    description: `Comisión por venta — Orden ${orderNumber}`,
  });

  if (tickets > 0) {
    await db.update(cosplayers)
      .set({ ticketBalance: sql`ticketBalance + ${tickets}` })
      .where(eq(cosplayers.id, cosplayerId));

    await db.insert(cosplayTicketLedger).values({
      cosplayerId,
      amount: tickets,
      cashAmount: '0.00',
      type: 'earned',
      ledgerType: 'tickets',
      description: `Tickets por venta — Orden ${orderNumber}`,
    });
  }
}

/** Los retiros de un cosplayer, para que vea en qué va cada uno */
export async function getCashWithdrawalsOfCosplayer(cosplayerId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select({
    id: cosplayCashWithdrawals.id,
    amount: cosplayCashWithdrawals.amount,
    status: cosplayCashWithdrawals.status,
    paymentMethod: cosplayCashWithdrawals.paymentMethod,
    // La nota del equipo al pagar o rechazar: el cosplayer la ve
    notes: cosplayCashWithdrawals.notes,
    createdAt: cosplayCashWithdrawals.createdAt,
    processedAt: cosplayCashWithdrawals.processedAt,
  }).from(cosplayCashWithdrawals)
    .where(eq(cosplayCashWithdrawals.cosplayerId, cosplayerId))
    .orderBy(desc(cosplayCashWithdrawals.id))
    .limit(50);
}

export async function getCashWithdrawals(status?: string) {
  const db = await getDb();
  if (!db) return [];
  if (status && status !== 'all') {
    return db.select().from(cosplayCashWithdrawals)
      .where(eq(cosplayCashWithdrawals.status, status))
      .orderBy(desc(cosplayCashWithdrawals.createdAt));
  }
  return db.select().from(cosplayCashWithdrawals)
    .orderBy(desc(cosplayCashWithdrawals.createdAt));
}

export async function processWithdrawal(id: number, status: string, notes?: string) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const withdrawal = (await db.select().from(cosplayCashWithdrawals)
    .where(eq(cosplayCashWithdrawals.id, id)))[0];
  if (!withdrawal) throw new Error('Not found');

  // Un retiro se procesa UNA sola vez. El cambio de estado solo ocurre si
  // sigue pendiente: así, dos toques seguidos (o dos paneles abiertos) no
  // devuelven el saldo dos veces ni devuelven un retiro que ya se pagó.
  const [res] = await db.update(cosplayCashWithdrawals).set({
    status,
    processedAt: new Date(),
    notes,
  }).where(and(eq(cosplayCashWithdrawals.id, id), eq(cosplayCashWithdrawals.status, 'pending'))) as any;
  if (!filasAfectadas(res)) throw new Error('Este retiro ya fue procesado');

  if (status === 'rejected') {
    await db.update(cosplayers)
      .set({ cashBalance: sql`cashBalance + ${withdrawal.amount}` })
      .where(eq(cosplayers.id, withdrawal.cosplayerId));
  }

  const avisos = await import('./guildAvisos');
  const nota = notes?.trim() || null;
  void avisos.avisarCosplayer(withdrawal.cosplayerId, status === 'completed'
    ? avisos.avisoRetiroPagado({ monto: withdrawal.amount, metodo: withdrawal.paymentMethod, nota })
    : avisos.avisoRetiroRechazado({ monto: withdrawal.amount, nota }));
}

export async function getUserById(id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return result[0] ?? null;
}

export async function requestCashWithdrawal(cosplayerId: number, amount: number, paymentMethod: string, paymentDetails: string) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  // El descuento solo ocurre si el saldo alcanza EN ESE MOMENTO: con dos
  // solicitudes a la vez, antes ambas pasaban la revisión y el saldo quedaba
  // en negativo.
  if (!(await descontarSaldoCosplayer(cosplayerId, amount))) throw new Error('Saldo insuficiente');
  await db.insert(cosplayCashWithdrawals).values({
    cosplayerId,
    amount: String(amount),
    paymentMethod,
    paymentDetails,
    status: 'pending',
  });
}

/** Filas que cambió un UPDATE (el controlador lo devuelve de dos formas) */
function filasAfectadas(res: any): number {
  return Number(res?.affectedRows ?? res?.[0]?.affectedRows ?? 0);
}

/**
 * Descuenta del saldo en dólares solo si alcanza, en una sola operación.
 * Devuelve false si no alcanzó (no se descuenta nada).
 */
async function descontarSaldoCosplayer(cosplayerId: number, amount: number): Promise<boolean> {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  if (!(amount > 0)) return false;
  const [res] = await db.update(cosplayers)
    .set({ cashBalance: sql`cashBalance - ${amount}` })
    .where(and(eq(cosplayers.id, cosplayerId), sql`cashBalance >= ${amount}`)) as any;
  return filasAfectadas(res) > 0;
}

export async function deductCosplayerCash(cosplayerId: number, amount: number) {
  if (!(await descontarSaldoCosplayer(cosplayerId, amount))) throw new Error('Saldo insuficiente');
}

/**
 * Lo que implica eliminar a un cosplayer, para avisar antes de hacerlo.
 *
 * Importa sobre todo el dinero: si tiene saldo o un retiro pendiente, se le
 * debe algo, y eso no desaparece al borrar su perfil.
 */
export async function resumenAntesDeEliminar(cosplayerId: number) {
  const db = await getDb();
  if (!db) return null;

  const [cp] = await db.select().from(cosplayers).where(eq(cosplayers.id, cosplayerId)).limit(1);
  if (!cp) return null;

  const retiros = await db.select().from(cosplayCashWithdrawals)
    .where(eq(cosplayCashWithdrawals.cosplayerId, cosplayerId));
  const pendientes = retiros.filter(r => r.status === "pending");

  const codigos = await db.select().from(cosplayDiscountCodes)
    .where(eq(cosplayDiscountCodes.cosplayerId, cosplayerId));

  const pedidos = (await db.select().from(orders))
    .filter(o => (o as any).referralCosplayerId === cosplayerId && o.paymentStatus !== "approved");

  return {
    nombre: cp.artisticName,
    saldo: parseFloat((cp.cashBalance as any) ?? "0") || 0,
    tickets: cp.ticketBalance ?? 0,
    retirosPendientes: pendientes.length,
    montoRetirosPendientes: pendientes.reduce((a, r) => a + (parseFloat(r.amount as any) || 0), 0),
    codigosSinUsar: codigos.filter(c => !c.used).length,
    pedidosSinPagar: pedidos.length,
  };
}

/**
 * Elimina a un cosplayer sin dejar nada colgando.
 *
 * Antes solo se borraba el perfil: sus códigos de descuento seguían sirviendo,
 * los pedidos pendientes con su código le habrían pagado comisión a alguien
 * que ya no existe, y su cuenta seguía marcada como del Guild.
 *
 * El libro de movimientos y los retiros se conservan: son el registro de lo
 * que se le pagó, y hacen falta para cuadrar cuentas.
 */
export async function deleteCosplayer(cosplayerId: number) {
  soloConsulta();
  const db = await getDb();
  if (!db) return;

  const [cp] = await db.select().from(cosplayers).where(eq(cosplayers.id, cosplayerId)).limit(1);
  if (!cp) return;

  // Sus códigos de descuento sin usar dejan de valer
  await db.delete(cosplayDiscountCodes).where(and(
    eq(cosplayDiscountCodes.cosplayerId, cosplayerId),
    eq(cosplayDiscountCodes.used, false),
  ));

  // Los pedidos aún sin pagar pierden la comisión: ya no hay a quién pagarla
  const pendientes = (await db.select().from(orders))
    .filter(o => (o as any).referralCosplayerId === cosplayerId && o.paymentStatus !== "approved");
  for (const o of pendientes) {
    await db.update(orders).set({ referralCosplayerId: null } as any).where(eq(orders.id, o.id));
  }

  // Sus entregas de misiones
  await db.delete(cosplaySubmissions).where(eq(cosplaySubmissions.cosplayerId, cosplayerId));

  await db.delete(cosplayers).where(eq(cosplayers.id, cosplayerId));
}

export async function grantTicketsManually(cosplayerId: number, basePoints: number, reason: string) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const cosplayer = await getCosplayerById(cosplayerId);
  if (!cosplayer) throw new Error('Cosplayer not found');
  const multiplier = TIER_MULTIPLIERS[cosplayer.tier ?? 'bronce'] ?? 1;
  const finalPoints = Math.round(basePoints * multiplier);
  await db.update(cosplayers)
    .set({ ticketBalance: sql`ticketBalance + ${finalPoints}` })
    .where(eq(cosplayers.id, cosplayerId));
  await db.insert(cosplayTicketLedger).values({
    cosplayerId,
    amount: finalPoints,
    type: 'earned',
    description: `Manual: ${reason} (base: ${basePoints} × ${multiplier})`,
  });
  return { finalPoints, multiplier };
}

// ============ BLOG ============

/** Para el panel y el mapa del sitio. La web pública usa getPublicBlogPosts */
export async function getBlogPosts({ status, category, limit, offset }: { status?: string; category?: string; limit?: number; offset?: number }) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [];
  if (status && status !== 'all') conditions.push(eq(blogPosts.status, status));
  if (category) conditions.push(eq(blogPosts.category, category));
  const query = conditions.length
    ? db.select().from(blogPosts).where(and(...conditions))
    : db.select().from(blogPosts);
  return query.orderBy(desc(blogPosts.publishedAt)).limit(limit ?? 20).offset(offset ?? 0);
}

const POST_EN_LISTA = {
  id: blogPosts.id, slug: blogPosts.slug, title: blogPosts.title, excerpt: blogPosts.excerpt, coverImage: blogPosts.coverImage,
  category: blogPosts.category, views: blogPosts.views, publishedAt: blogPosts.publishedAt,
};
const POST_PUBLICO = {
  ...POST_EN_LISTA, content: blogPosts.content, tags: blogPosts.tags, authorName: blogPosts.authorName,
  metaTitle: blogPosts.metaTitle, metaDescription: blogPosts.metaDescription,
};
const publicado = eq(blogPosts.status, 'published');

/** Los artículos publicados, solo con lo que muestra la lista del blog */
export async function getPublicBlogPosts({ category, limit, offset }: { category?: string; limit: number; offset: number }) {
  const db = await getDb();
  if (!db) return [];
  const filas = await db.select(POST_EN_LISTA).from(blogPosts)
    .where(category ? and(publicado, eq(blogPosts.category, category)) : publicado)
    .orderBy(desc(blogPosts.publishedAt), desc(blogPosts.id)).limit(limit).offset(offset);
  return filas.map(p => ({ ...p, coverImage: urlSegura(p.coverImage, 'imagen') }));
}

/** Un artículo publicado, con su HTML ya saneado. Un borrador es como si no existiera */
export async function getPublicBlogPostBySlug(slug: string) {
  const db = await getDb();
  if (!db) return null;
  // Para MySQL «guía» y «guia» son iguales: si están las dos, va primero la que coincide letra por letra
  const exacta = sql`CAST(CONVERT(${blogPosts.slug} USING utf8mb4) AS BINARY) = CAST(CONVERT(${slug} USING utf8mb4) AS BINARY)`;
  const [p] = await db.select(POST_PUBLICO).from(blogPosts).where(and(eq(blogPosts.slug, slug), publicado)).orderBy(desc(exacta), blogPosts.id).limit(1);
  return p ? { ...p, content: sanearHtmlBlog(p.content), coverImage: urlSegura(p.coverImage, 'imagen') } : null;
}

export async function isBlogPostPublished(id: number) {
  const db = await getDb();
  if (!db) return false;
  const [p] = await db.select({ id: blogPosts.id }).from(blogPosts).where(and(eq(blogPosts.id, id), publicado)).limit(1);
  return Boolean(p);
}

export async function getBlogPostById(id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select().from(blogPosts).where(eq(blogPosts.id, id));
  return result[0] ?? null;
}

function slugify(str: string) {
  return str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

/** El contenido se sanea al guardar; si no viene, no se toca */
const contenidoSaneado = (data: { content?: string | null }) => (data.content === undefined ? {} : { content: sanearHtmlBlog(data.content) });

export async function createBlogPost(data: any) {
  const db = await getDb();
  if (!db) return;
  const slug = data.slug || slugify(data.title);
  await db.insert(blogPosts).values({ ...data, ...contenidoSaneado(data), slug, publishedAt: data.status === 'published' ? new Date() : null });
}

export async function updateBlogPost(id: number, data: any) {
  const db = await getDb();
  if (!db) return;
  await db.update(blogPosts).set({ ...data, ...contenidoSaneado(data), publishedAt: data.status === 'published' ? (data.publishedAt ?? new Date()) : null, updatedAt: new Date() }).where(eq(blogPosts.id, id));
}

export async function deleteBlogPost(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(blogPosts).where(eq(blogPosts.id, id));
}

export async function incrementBlogViews(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.update(blogPosts).set({ views: sql`views + 1` }).where(and(eq(blogPosts.id, id), publicado));
}

export async function getBlogCategories() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(blogCategories).orderBy(blogCategories.name);
}

export async function createBlogCategory(data: any) {
  const db = await getDb();
  if (!db) return;
  const slug = slugify(data.name);
  await db.insert(blogCategories).values({ ...data, slug });
}

export async function deleteBlogCategory(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(blogCategories).where(eq(blogCategories.id, id));
}

/** Comentarios aprobados de un artículo publicado, sin el correo ni la cuenta de quien escribió */
export async function getPublicBlogComments(postId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select({ id: blogComments.id, guestName: blogComments.guestName, content: blogComments.content, createdAt: blogComments.createdAt })
    .from(blogComments).innerJoin(blogPosts, eq(blogPosts.id, blogComments.postId))
    .where(and(eq(blogComments.postId, postId), eq(blogComments.status, 'approved'), publicado))
    .orderBy(desc(blogComments.createdAt)).limit(500);
}

export async function getAllBlogComments(status?: string) {
  const db = await getDb();
  if (!db) return [];
  const where = status ? eq(blogComments.status, status) : undefined;
  const q = where ? db.select().from(blogComments).where(where) : db.select().from(blogComments);
  return q.orderBy(desc(blogComments.createdAt));
}

export async function createBlogComment(data: any) {
  const db = await getDb();
  if (!db) return;
  await db.insert(blogComments).values(data);
}

export async function updateBlogCommentStatus(id: number, status: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(blogComments).set({ status }).where(eq(blogComments.id, id));
}

export async function deleteBlogComment(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(blogComments).where(eq(blogComments.id, id));
}

// ─── Gift Cards ───────────────────────────────────────────────────────────────

function generateGiftCardCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `GR-${seg()}-${seg()}-${seg()}`;
}

export async function createGiftCard(data: {
  amount: number;
  discountType?: string;
  discountPercent?: number;
  maxUses?: number;
  minOrderAmount?: number;
  expiresAt?: Date | null;
  onlyNewUsers?: boolean;
  oncePerUser?: boolean;
  notes?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  let code = generateGiftCardCode();
  let exists = true;
  while (exists) {
    const rows = await db.select({ id: giftCards.id }).from(giftCards).where(eq(giftCards.code, code)).limit(1);
    exists = rows.length > 0;
    if (exists) code = generateGiftCardCode();
  }
  await db.insert(giftCards).values({
    code,
    amount: String(data.amount),
    discountType: data.discountType ?? 'fixed',
    discountPercent: String(data.discountPercent ?? 0),
    maxUses: data.maxUses ?? 1,
    currentUses: 0,
    minOrderAmount: String(data.minOrderAmount ?? 0),
    expiresAt: data.expiresAt ?? undefined,
    onlyNewUsers: data.onlyNewUsers ?? false,
    oncePerUser: data.oncePerUser ?? false,
    notes: data.notes,
    status: 'active',
  });
  return code;
}

export async function getGiftCards() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(giftCards).orderBy(desc(giftCards.createdAt));
}

export async function validateGiftCard(code: string, userId?: number, orderTotal?: number) {
  const db = await getDb();
  if (!db) return null;

  const limpio = code.trim().toUpperCase();

  // Descuentos canjeados por los cosplayers con sus tickets: viven en otra
  // tabla y hasta ahora no se aceptaban en ninguna pantalla.
  const [dcto] = await db.select().from(cosplayDiscountCodes)
    .where(eq(cosplayDiscountCodes.code, limpio)).limit(1);

  if (dcto) {
    if (dcto.used) return { valid: false, reason: 'Ese descuento ya se usó' };
    // Misma forma que una tarjeta (`card`): el checkout lee el descuento de
    // ahí. Antes faltaba, y el código salía como «Código no válido».
    const pct = dcto.discountPercent ?? 0;
    return {
      valid: true,
      card: {
        id: dcto.id,
        code: limpio,
        amount: '0.00',
        discountType: 'percent' as const,
        discountPercent: String(pct),
        discount: (orderTotal ? Math.min(orderTotal, orderTotal * pct / 100) : 0).toFixed(2),
      },
      esDescuentoCosplayer: true,
    };
  }

  const result = await db.select().from(giftCards)
    .where(and(eq(giftCards.code, limpio), eq(giftCards.status, 'active')));
  const card = result[0];
  if (!card) return { valid: false, reason: 'Código no válido' };

  if ((card.currentUses ?? 0) >= (card.maxUses ?? 1))
    return { valid: false, reason: 'Código agotado' };

  if (card.expiresAt && new Date(card.expiresAt) < new Date())
    return { valid: false, reason: 'Código expirado' };

  if (orderTotal && parseFloat(card.minOrderAmount ?? '0') > 0) {
    if (orderTotal < parseFloat(card.minOrderAmount ?? '0'))
      return { valid: false, reason: `Monto mínimo requerido: $${parseFloat(card.minOrderAmount ?? '0').toFixed(2)} USD` };
  }

  if (card.onlyNewUsers && userId) {
    const prev = await db.select({ id: orders.id }).from(orders).where(eq(orders.userId, userId));
    if (prev.length > 0)
      return { valid: false, reason: 'Código solo válido para nuevos clientes' };
  }

  if (card.oncePerUser && userId) {
    const userUsage = await db.select().from(giftCardUsages)
      .where(and(
        eq(giftCardUsages.giftCardId, card.id),
        eq(giftCardUsages.userId, userId)
      ));
    if (userUsage.length > 0)
      return { valid: false, reason: 'Ya usaste este código anteriormente' };
  }

  let discount = 0;
  if (card.discountType === 'percent') {
    discount = orderTotal ? (orderTotal * parseFloat(card.discountPercent ?? '0') / 100) : 0;
  } else {
    discount = parseFloat(card.amount);
  }

  return {
    valid: true,
    card: {
      id: card.id,
      code: card.code,
      amount: card.amount,
      discountType: card.discountType,
      discountPercent: card.discountPercent,
      discount: discount.toFixed(2),
      maxUses: card.maxUses,
      currentUses: card.currentUses,
    },
  };
}

/**
 * Código de descuento ya validado para un pedido: qué es y cuál.
 * Lo devuelve validarPedido (orderValidation.ts).
 */
export type CodigoDelPedido = { tipo: 'cosplay' | 'tarjeta'; id: number; code: string };

/**
 * Aparta el código para este pedido ANTES de crearlo, en una sola operación:
 * solo uno de dos pedidos simultáneos con el mismo código lo consigue. Antes
 * se marcaba como usado después de crear el pedido, y dos compras a la vez
 * recibían las dos el descuento.
 *
 * Devuelve false si ya no quedaba (el pedido no debe crearse).
 */
export async function reservarCodigo(c: CodigoDelPedido): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  if (c.tipo === 'cosplay') {
    const [r] = await db.update(cosplayDiscountCodes)
      .set({ used: true, usedAt: new Date() })
      .where(and(eq(cosplayDiscountCodes.id, c.id), eq(cosplayDiscountCodes.used, false))) as any;
    return filasAfectadas(r) > 0;
  }
  const [r] = await db.update(giftCards).set({
    currentUses: sql`COALESCE(${giftCards.currentUses}, 0) + 1`,
    status: sql`IF(COALESCE(${giftCards.currentUses}, 0) + 1 >= COALESCE(${giftCards.maxUses}, 1), 'used', 'active')`,
    usedAt: new Date(),
  }).where(and(
    eq(giftCards.id, c.id),
    eq(giftCards.status, 'active'),
    sql`COALESCE(${giftCards.currentUses}, 0) < COALESCE(${giftCards.maxUses}, 1)`,
  )) as any;
  return filasAfectadas(r) > 0;
}

/** Deshace la reserva si el pedido al final no se creó */
export async function liberarCodigo(c: CodigoDelPedido): Promise<void> {
  const db = await getDb();
  if (!db) return;
  if (c.tipo === 'cosplay') {
    await db.update(cosplayDiscountCodes).set({ used: false, usedAt: null })
      .where(eq(cosplayDiscountCodes.id, c.id));
    return;
  }
  await db.update(giftCards).set({
    currentUses: sql`GREATEST(COALESCE(${giftCards.currentUses}, 0) - 1, 0)`,
    status: 'active',
  }).where(eq(giftCards.id, c.id));
}

/** Deja constancia de qué pedido y qué cuenta usaron el código (ya reservado) */
export async function registrarUsoDeCodigo(c: CodigoDelPedido, userId: number | null, orderId: number): Promise<void> {
  const db = await getDb();
  if (!db || c.tipo !== 'tarjeta') return;
  await db.update(giftCards).set({ usedBy: userId, orderId }).where(eq(giftCards.id, c.id));
  if (userId) await db.insert(giftCardUsages).values({ giftCardId: c.id, userId, orderId });
}

export async function redeemGiftCard(code: string, userId: number | null, orderId: number) {
  const db = await getDb();
  if (!db) return false;

  const limpio = code.trim().toUpperCase();

  // Si es un descuento de cosplayer, se marca ahí y se termina
  const [dcto] = await db.select().from(cosplayDiscountCodes)
    .where(eq(cosplayDiscountCodes.code, limpio)).limit(1);
  if (dcto) {
    if (dcto.used) return;
    await db.update(cosplayDiscountCodes)
      .set({ used: true, usedAt: new Date() })
      .where(eq(cosplayDiscountCodes.id, dcto.id));
    return;
  }

  const rows = await db.select().from(giftCards).where(eq(giftCards.code, limpio));
  const card = rows[0];
  if (!card) return false;

  // El uso se suma en la base, no aquí: con dos pedidos a la vez, antes los
  // dos leían «lleva 0 usos» y la tarjeta de un solo uso servía dos veces.
  const [resUso] = await db.update(giftCards).set({
    currentUses: sql`COALESCE(${giftCards.currentUses}, 0) + 1`,
    status: sql`IF(COALESCE(${giftCards.currentUses}, 0) + 1 >= COALESCE(${giftCards.maxUses}, 1), 'used', 'active')`,
    usedBy: userId,
    usedAt: new Date(),
    orderId,
  }).where(and(
    eq(giftCards.id, card.id),
    sql`COALESCE(${giftCards.currentUses}, 0) < COALESCE(${giftCards.maxUses}, 1)`,
  )) as any;
  if (!filasAfectadas(resUso)) return false;

  if (userId) {
    await db.insert(giftCardUsages).values({
      giftCardId: card.id,
      userId,
      orderId,
    });
  }

  return true;
}

export async function deleteGiftCard(id: number) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");
  const rows = await db.select().from(giftCards).where(eq(giftCards.id, id)).limit(1);
  if (rows[0]?.status === 'used') throw new Error('No se puede eliminar una tarjeta ya usada');
  await db.delete(giftCards).where(eq(giftCards.id, id));
}

/** Archiva o desarchiva un pedido (no lo borra) */
export async function setOrderArchived(id: number, archived: boolean) {
  const db = await getDb();
  if (!db) return undefined;
  await db.update(orders)
    .set({ archived, archivedAt: archived ? new Date() : null })
    .where(eq(orders.id, id));
  return getOrderById(id);
}

/** Archiva en lote todos los pedidos entregados o cancelados anteriores a una fecha */
export async function archiveOldOrders(before: Date) {
  const db = await getDb();
  if (!db) return 0;
  const targets = await db.select({ id: orders.id }).from(orders).where(
    and(
      eq(orders.archived, false),
      inArray(orders.status, ["delivered", "cancelled"]),
      lt(orders.createdAt, before),
    )
  );
  if (targets.length === 0) return 0;
  await db.update(orders)
    .set({ archived: true, archivedAt: new Date() })
    .where(inArray(orders.id, targets.map(t => t.id)));
  return targets.length;
}

// ─── Media Library ────────────────────────────────────────────────────────────

export async function listMediaAssets(opts?: { limit?: number }) {
  const db = await getDb();
  if (!db) return [];
  // Ordenado por id: refleja el orden real de subida, lo más nuevo primero
  return db.select().from(mediaAssets).orderBy(desc(mediaAssets.id)).limit(opts?.limit ?? 200);
}

export async function insertMediaAsset(data: {
  url: string; storageKey: string; fileName: string; mimeType: string; sizeBytes: number;
}) {
  const db = await getDb();
  if (!db) return undefined;
  const [res] = await db.insert(mediaAssets).values(data);
  const [row] = await db.select().from(mediaAssets).where(eq(mediaAssets.id, res.insertId)).limit(1);
  return row;
}

export async function getMediaAsset(id: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [row] = await db.select().from(mediaAssets).where(eq(mediaAssets.id, id)).limit(1);
  return row;
}

export async function updateMediaAlt(id: number, altText: string) {
  const db = await getDb();
  if (!db) return undefined;
  await db.update(mediaAssets).set({ altText }).where(eq(mediaAssets.id, id));
  return getMediaAsset(id);
}

export async function deleteMediaAsset(id: number) {
  const db = await getDb();
  if (!db) return undefined;
  await db.delete(mediaAssets).where(eq(mediaAssets.id, id));
}

/** Devuelve las claves de siteSettings que apuntan a esta URL (dónde se está usando) */
export async function findSettingsUsingUrl(url: string) {
  const db = await getDb();
  if (!db) return [] as string[];
  const rows = await db.select().from(siteSettings).where(eq(siteSettings.value, url));
  return rows.map(r => r.key);
}

/**
 * Importa a la biblioteca las imágenes que ya están asignadas en siteSettings
 * y que todavía no figuran en mediaAssets. Sirve para poblar la biblioteca la
 * primera vez, sin volver a subir nada: los archivos ya viven en R2.
 */
export async function importExistingMedia() {
  const db = await getDb();
  if (!db) return { imported: 0 };

  const settings = await db.select().from(siteSettings);
  const existing = await db.select({ url: mediaAssets.url }).from(mediaAssets);
  const known = new Set(existing.map(e => e.url));

  const candidates = new Map<string, string>(); // url -> clave de origen
  for (const row of settings) {
    const value = (row.value ?? "").trim();
    if (!/^https?:\/\//i.test(value)) continue;
    if (!/\.(png|jpe?g|webp|gif|avif|svg)(\?|$)/i.test(value)) continue;
    if (known.has(value) || candidates.has(value)) continue;
    candidates.set(value, row.key);
  }
  if (candidates.size === 0) return { imported: 0 };

  const rows = Array.from(candidates.entries()).map(([url]) => {
    const path = url.split("?")[0];
    const fileName = decodeURIComponent(path.substring(path.lastIndexOf("/") + 1)) || "archivo";
    const ext = (fileName.split(".").pop() ?? "").toLowerCase();
    const mimeType = ext === "png" ? "image/png"
      : ext === "webp" ? "image/webp"
      : ext === "gif" ? "image/gif"
      : ext === "svg" ? "image/svg+xml"
      : ext === "avif" ? "image/avif"
      : "image/jpeg";
    // La clave de R2 es lo que sigue al dominio público
    const storageKey = path.replace(/^https?:\/\/[^/]+\//i, "");
    return { url, storageKey, fileName, mimeType, sizeBytes: 0 };
  });

  await db.insert(mediaAssets).values(rows);
  return { imported: rows.length };
}

/** Borra varias tarjetas de regalo de una vez */
export async function deleteGiftCards(ids: number[]) {
  const db = await getDb();
  if (!db || ids.length === 0) return { deleted: 0 };
  await db.delete(giftCards).where(inArray(giftCards.id, ids));
  return { deleted: ids.length };
}

// ─── Suscriptores ─────────────────────────────────────────────────────────────

/** Guarda el correo. Si ya existía, no duplica y conserva su origen original. */
export async function insertSubscriber(email: string, source: string) {
  const db = await getDb();
  if (!db) return;
  const [existing] = await db.select().from(subscribers).where(eq(subscribers.email, email)).limit(1);
  if (existing) {
    // Si ya estaba como suscriptor normal y ahora se apunta al Fest, pasa al Fest
    // (y cuenta como «nuevo» para el Fest: es su primera vez en la misión)
    if (source === "worldfest" && existing.source !== "worldfest") {
      await db.update(subscribers).set({ source }).where(eq(subscribers.id, existing.id));
      return { ...existing, source, nuevo: true };
    }
    return { ...existing, nuevo: false };
  }
  await db.insert(subscribers).values({ email, source });
  const [row] = await db.select().from(subscribers).where(eq(subscribers.email, email)).limit(1);
  return { ...row, nuevo: true };
}

export async function getSubscribers(source?: string) {
  const db = await getDb();
  if (!db) return [];
  const where = source ? eq(subscribers.source, source) : undefined;
  return db.select().from(subscribers).where(where).orderBy(desc(subscribers.id)).limit(1000);
}

export async function deleteSubscriber(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(subscribers).where(eq(subscribers.id, id));
}

/**
 * Crea (o devuelve) el perfil de cosplayer del propio admin.
 *
 * Sirve para que el dueño vea el panel de cosplayers con datos reales y pueda
 * probar cambios sin tener que postularse ni aprobarse a sí mismo. No pasa por
 * el flujo de solicitud ni genera orden de kit de bienvenida.
 */
export async function ensureOwnCosplayerProfile(userId: number, nombre: string, correo: string) {
  const db = await getDb();
  if (!db) return undefined;

  const [existente] = await db.select().from(cosplayers).where(eq(cosplayers.userId, userId)).limit(1);
  if (existente) return existente;

  const artisticName = (nombre || 'Admin').trim();
  const username = artisticName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'admin';

  const nameSlug = artisticName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'ADMIN';
  const referralCode = `ISK-${nameSlug}-${Math.floor(1000 + Math.random() * 9000)}`;

  // El esquema exige una solicitud asociada, así que se crea una interna ya
  // aprobada. No aparece como pendiente en el panel del Guild.
  const [appRes] = await db.insert(cosplayApplications).values({
    userId,
    artisticName,
    fullName: artisticName,
    lastName: '(admin)',
    age: 18,
    city: 'Maracaibo',
    country: 'Venezuela',
    address: '-',
    phone: '-',
    email: correo,
    experience: 0,
    whyIsekai: 'Perfil interno del administrador para previsualizar el panel de cosplayers.',
    status: 'approved',
  });

  await db.insert(cosplayers).values({
    userId,
    applicationId: appRes.insertId,
    artisticName,
    tier: 'bronce',
    totalFollowers: 0,
    ticketBalance: 0,
    cashBalance: '0.00',
    referralCode,
    username,
    // Nace oculto del directorio público: es un perfil interno de pruebas.
    // Se muestra con el interruptor del panel admin cuando haga falta.
    isActive: false,
  });

  const [creado] = await db.select().from(cosplayers).where(eq(cosplayers.userId, userId)).limit(1);
  return creado;
}

/**
 * Muestra u oculta el perfil de cosplayer del propio admin en el directorio
 * público. Se separa de isActive (que es para dar de baja a un cosplayer)
 * para no mezclar dos cosas distintas: aquí solo se cambia la visibilidad
 * del perfil interno del dueño.
 */
export async function setOwnCosplayerVisibility(userId: number, visible: boolean) {
  const db = await getDb();
  if (!db) return { visible };
  await db.update(cosplayers).set({ isActive: visible }).where(eq(cosplayers.userId, userId));
  return { visible };
}

/** Dice si el perfil del admin está visible en el directorio */
export async function getOwnCosplayerVisibility(userId: number) {
  const db = await getDb();
  if (!db) return { exists: false, visible: false };
  const [row] = await db.select().from(cosplayers).where(eq(cosplayers.userId, userId)).limit(1);
  if (!row) return { exists: false, visible: false };
  return { exists: true, visible: Boolean(row.isActive) };
}

/**
 * Comprueba si un usuario puede usar un código de referido.
 *
 * Regla: los cosplayers del Guild no pueden usar códigos de referido — ni el
 * propio ni el de un compañero. Sin esto, un grupo puede rotarse los códigos
 * entre ellos y generar comisiones sin traer un solo cliente nuevo.
 *
 * Devuelve el motivo del rechazo, o null si el código es válido para ese usuario.
 */
export async function checkReferralEligibility(userId: number | null | undefined, referralCode: string) {
  const db = await getDb();
  if (!db) return null;

  const codigo = referralCode.trim().toUpperCase();
  if (!codigo) return null;

  const duenio = await getCosplayerByReferralCode(codigo);
  if (!duenio) return 'CODIGO_INVALIDO';

  // Sin sesión no se puede saber quién compra: el bloqueo se apoya en el
  // correo, que se revisa aparte en el checkout.
  if (!userId) return null;

  const [comprador] = await db.select().from(cosplayers).where(eq(cosplayers.userId, userId)).limit(1);
  if (!comprador) return null; // No es cosplayer: puede usar cualquier código

  if (comprador.id === duenio.id) return 'CODIGO_PROPIO';
  return 'CODIGO_ENTRE_COSPLAYERS';
}

/** ¿El correo pertenece a un cosplayer del Guild? Se usa en compras de invitado. */
/**
 * ¿Este correo pertenece a un cosplayer del Guild?
 *
 * Se comprueba por dos vías porque no siempre coinciden: el correo de la
 * cuenta con la que inicia sesión, y el que dejó al postularse. Un cosplayer
 * que compre con el segundo pasaba desapercibido y podía usar códigos.
 */
export async function isCosplayerEmail(email: string) {
  const db = await getDb();
  if (!db || !email) return false;
  const correo = email.trim().toLowerCase();

  // Vía 1: la cuenta con la que entra
  const [usuario] = await db.select().from(users).where(eq(users.email, correo)).limit(1);
  if (usuario) {
    const [perfil] = await db.select().from(cosplayers).where(eq(cosplayers.userId, usuario.id)).limit(1);
    if (perfil) return true;
  }

  // Vía 2: el correo con el que se postuló
  const solicitudes = await db.select().from(cosplayApplications);
  const suya = solicitudes.find(a => (a.email ?? "").trim().toLowerCase() === correo);
  if (!suya) return false;

  // Solo cuenta si esa solicitud llegó a convertirse en cosplayer
  const perfiles = await db.select().from(cosplayers);
  return perfiles.some(c => c.applicationId === suya.id || (suya.userId && c.userId === suya.userId));
}

// ─── Cotizaciones ─────────────────────────────────────────────────────────────

/** Token del enlace: largo y aleatorio, es lo único que protege la cotización */
function nuevoTokenCotizacion() {
  return `${nanoid(24)}${nanoid(16)}`.replace(/[^a-zA-Z0-9]/g, "x").slice(0, 48);
}

export async function createQuote(data: {
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  title: string;
  description?: string;
  items: Array<{ concepto: string; cantidad: number; precio: string }>;
  referenceImages?: string[];
  notes?: string;
  expiresInDays?: number;
  /** Porcentaje mínimo a abonar (compatibilidad) */
  depositPercent?: number;
  /** Monto fijo del abono en USD. Vacío = se cobra el total. */
  depositAmount?: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  // El importe se calcula aquí, nunca se acepta del formulario
  const subtotal = data.items.reduce(
    (acc, i) => acc + parseFloat(i.precio || "0") * (i.cantidad || 1), 0,
  );

  const token = nuevoTokenCotizacion();
  const quoteNumber = `COT-${Date.now().toString().slice(-8)}-${nanoid(4).toUpperCase()}`;
  const expiresAt = data.expiresInDays
    ? new Date(Date.now() + data.expiresInDays * 86400000)
    : null;

  await db.insert(quotes).values({
    token,
    quoteNumber,
    customerName: data.customerName,
    customerEmail: data.customerEmail,
    customerPhone: data.customerPhone,
    title: data.title,
    description: data.description,
    items: data.items,
    referenceImages: data.referenceImages ?? [],
    subtotal: subtotal.toFixed(2),
    total: subtotal.toFixed(2),
    notes: data.notes,
    depositPercent: data.depositPercent ?? 100,
    depositAmount: data.depositAmount || null,
    status: "sent",
    expiresAt,
  });

  const [row] = await db.select().from(quotes).where(eq(quotes.token, token)).limit(1);

  // El enlace se envía solo: al crear el pedido ya se quiere cobrar
  if (data.customerEmail && row) {
    try {
      await notifyQuoteReady(data.customerEmail, data.customerName ?? "", {
        quoteNumber: row.quoteNumber,
        title: row.title,
        total: String(row.total),
        token: row.token,
        depositPercent: row.depositPercent ?? 100,
        expiresAt: row.expiresAt,
      });
    } catch (e) {
      console.error('[Cotización] No se pudo enviar el enlace:', e);
    }
  }

  return row;
}

/** Consulta pública: solo por token, y sin exponer datos internos */
export async function getQuoteByToken(token: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [row] = await db.select().from(quotes).where(eq(quotes.token, token)).limit(1);
  return row;
}

export async function getAllQuotes() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(quotes).orderBy(desc(quotes.id)).limit(200);
}

export async function updateQuote(id: number, data: Partial<{ status: string; orderId: number }>) {
  const db = await getDb();
  if (!db) return;
  await db.update(quotes).set(data).where(eq(quotes.id, id));
}

export async function deleteQuote(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(quotes).where(eq(quotes.id, id));
}

/**
 * Vincula un pedido a una cuenta a partir del correo.
 *
 * Si ya existe cuenta con ese correo, se usa. Si no, se crea en silencio: la
 * autenticación es por Google o enlace mágico, así que no hay contraseña que
 * inventar. Escribir un correo NO da acceso a esa cuenta — para entrar sigue
 * haciendo falta el enlace mágico enviado a ese buzón.
 */
export async function vincularCuentaPorCorreo(email: string, nombre?: string) {
  const db = await getDb();
  if (!db) return undefined;

  const correo = email.trim().toLowerCase();
  const [existente] = await db.select().from(users).where(eq(users.email, correo)).limit(1);
  if (existente) return { user: existente, creada: false };

  // openId es obligatorio y único; para cuentas creadas desde una cotización
  // se usa un identificador propio con prefijo, que no colisiona con Google.
  await db.insert(users).values({
    openId: `quote_${nanoid(20)}`,
    email: correo,
    name: nombre ?? correo.split("@")[0],
    role: "user",
    loginMethod: "magic_link",
  });
  const [creado] = await db.select().from(users).where(eq(users.email, correo)).limit(1);
  return { user: creado, creada: true };
}

// ─── Finanzas ─────────────────────────────────────────────────────────────────

/**
 * Historial de transacciones: todo el dinero que ha entrado, de dónde vino y
 * en qué estado está. Antes solo existía el total de ingresos en el panel, sin
 * forma de ver el detalle ni de entender por qué una venta no sumaba.
 */
export async function getTransactions(opts?: { estado?: string; limit?: number }) {
  const db = await getDb();
  if (!db) return [];

  const condiciones = [];
  if (opts?.estado && opts.estado !== 'all') {
    condiciones.push(eq(orders.paymentStatus, opts.estado as any));
  }

  const filas = await db.select().from(orders)
    .where(condiciones.length ? and(...condiciones) : undefined)
    .orderBy(desc(orders.createdAt))
    .limit(opts?.limit ?? 200);

  return filas.map(o => ({
    id: o.id,
    orderNumber: o.orderNumber,
    customerName: o.customerName,
    customerEmail: o.customerEmail,
    total: o.total,
    amountPaid: o.amountPaid,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    receiptUrl: o.receiptUrl,
    paymentReference: o.paymentReference,
    receiptHolder: o.receiptHolder,
    status: o.status,
    notes: o.notes,
    // Una cotización se reconoce por su nota: sirve para separarlas en el panel
    esCotizacion: Boolean(o.notes && o.notes.startsWith('Cotización ')),
    createdAt: o.createdAt,
  }));
}

/** Resumen de dinero: cobrado, por verificar y pendiente */
export async function getFinanceSummary() {
  const db = await getDb();
  if (!db) return { cobrado: 0, porVerificar: 0, pendiente: 0, parcial: 0, cantidadPorVerificar: 0 };

  const [resetRow] = await db.select().from(siteSettings).where(eq(siteSettings.key, 'revenue_reset_at')).limit(1);
  const resetAt = resetRow?.value ? new Date(resetRow.value) : null;
  const desdeCorte = resetAt && !isNaN(resetAt.getTime()) ? gte(orders.createdAt, resetAt) : undefined;

  const todas = await db.select().from(orders).where(desdeCorte);

  let cobrado = 0, porVerificar = 0, pendiente = 0, parcial = 0, cantidadPorVerificar = 0;

  for (const o of todas) {
    const total = parseFloat(o.total as any) || 0;
    const pagado = parseFloat((o.amountPaid as any) ?? '0') || 0;
    if (o.status === 'cancelled') continue;

    switch (o.paymentStatus) {
      // Dinero real: si hubo abonos, se cuenta lo recibido
      case 'approved': cobrado += pagado > 0 ? pagado : total; break;
      // Parcial: lo abonado ya es dinero tuyo; el resto se suma a lo pendiente
      case 'partial':
        parcial += pagado;
        cobrado += pagado;
        pendiente += Math.max(0, total - pagado);
        break;
      // Por verificar: se cuenta lo que el cliente dice haber pagado, no el
      // total del pedido. Si abonó $8 de $15, lo que se verifica son $8.
      case 'verifying':
        porVerificar += pagado > 0 ? pagado : total;
        if (pagado > 0 && pagado < total) pendiente += total - pagado;
        cantidadPorVerificar++;
        break;
      default: pendiente += total;
    }
  }

  return {
    cobrado: Math.round(cobrado * 100) / 100,
    porVerificar: Math.round(porVerificar * 100) / 100,
    pendiente: Math.round(pendiente * 100) / 100,
    parcial: Math.round(parcial * 100) / 100,
    cantidadPorVerificar,
  };
}

/**
 * Elimina un pedido y sus líneas. Se usa para limpiar duplicados o pruebas.
 *
 * Si el pedido no estaba cancelado, primero devuelve el stock reservado: de lo
 * contrario esas unidades quedarían descontadas para siempre sin venta detrás.
 */
export async function deleteOrder(id: number) {
  soloConsulta();
  const db = await getDb();
  if (!db) return { ok: false };

  const pedido = await getOrderById(id);
  if (!pedido) return { ok: false };

  if ((pedido as any).status !== 'cancelled') {
    const lineas = (((pedido as any).items) ?? [])
      .filter((i: any) => i.productId)
      .map((i: any) => ({ productId: i.productId, variantId: i.variantId ?? null, quantity: i.quantity }));
    if (lineas.length) {
      try {
        const { devolverStock } = await import('./orderValidation');
        await devolverStock(lineas);
      } catch (e) { console.error('[Pedido] No se pudo devolver el stock al eliminar:', e); }
    }
  }

  await db.delete(orderItems).where(eq(orderItems.orderId, id));
  await db.delete(orders).where(eq(orders.id, id));
  return { ok: true };
}

/**
 * Edita una cotización que aún no se ha pagado.
 *
 * Se conserva el token: el enlace que ya compartiste sigue siendo válido, así
 * no tienes que volver a mandarlo tras corregir un precio o un concepto.
 * El importe se recalcula aquí, nunca se acepta del formulario.
 */
export async function editQuote(id: number, data: {
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  title?: string;
  description?: string;
  items?: Array<{ concepto: string; cantidad: number; precio: string }>;
  notes?: string;
  depositAmount?: string | null;
  depositPercent?: number;
  expiresInDays?: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const [actual] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
  if (!actual) throw new Error("La cotización no existe");
  if (actual.status === "paid") throw new Error("No se puede editar una cotización ya pagada");

  const cambios: any = {};
  if (data.customerName !== undefined) cambios.customerName = data.customerName;
  if (data.customerEmail !== undefined) cambios.customerEmail = data.customerEmail;
  if (data.customerPhone !== undefined) cambios.customerPhone = data.customerPhone;
  if (data.title !== undefined) cambios.title = data.title;
  if (data.description !== undefined) cambios.description = data.description;
  if (data.notes !== undefined) cambios.notes = data.notes;
  if (data.depositAmount !== undefined) cambios.depositAmount = data.depositAmount || null;
  if (data.depositPercent !== undefined) cambios.depositPercent = data.depositPercent;

  if (data.items) {
    const subtotal = data.items.reduce(
      (acc, i) => acc + parseFloat(i.precio || "0") * (i.cantidad || 1), 0,
    );
    cambios.items = data.items;
    cambios.subtotal = subtotal.toFixed(2);
    cambios.total = subtotal.toFixed(2);
  }

  if (data.expiresInDays !== undefined) {
    cambios.expiresAt = data.expiresInDays
      ? new Date(Date.now() + data.expiresInDays * 86400000)
      : null;
  }

  await db.update(quotes).set(cambios).where(eq(quotes.id, id));
  const [nueva] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
  return nueva;
}

/**
 * Registra un abono sobre un pedido.
 *
 * Suma al importe ya pagado y ajusta el estado solo: si con este abono se
 * completa el total, el pedido pasa a cobrado; si no, queda como parcial.
 * Antes solo se podía cambiar el estado a mano, sin llevar la cuenta del
 * dinero recibido.
 */
export async function registrarAbono(orderId: number, monto: number, nota?: string, pago?: { metodo?: string; referencia?: string; comprobante?: string }) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const [pedido] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!pedido) throw new Error("El pedido no existe");

  const total = parseFloat(pedido.total as any) || 0;
  const yaPagado = parseFloat((pedido.amountPaid as any) ?? "0") || 0;
  const nuevoPagado = Math.round((yaPagado + monto) * 100) / 100;

  if (monto <= 0) throw new Error("El abono debe ser mayor que cero");
  if (nuevoPagado > total + 0.01) {
    throw new Error(`Ese abono supera el saldo pendiente ($${(total - yaPagado).toFixed(2)})`);
  }

  const completo = nuevoPagado >= total - 0.01;

  // Queda como pago verificado: así aparece en Finanzas → movimientos del mes
  await db.insert(orderPayments).values({
    orderId, amount: monto.toFixed(2), method: pago?.metodo ?? null, reference: pago?.referencia ?? (nota ? nota.slice(0, 250) : null),
    receiptUrl: pago?.comprobante ?? null, status: "approved", source: "admin",
  });
  await db.update(orders).set({
    amountPaid: nuevoPagado.toFixed(2),
    notes: nota
      ? `${pedido.notes ? pedido.notes + " · " : ""}Abono $${monto.toFixed(2)}: ${nota}`
      : pedido.notes,
  }).where(eq(orders.id, orderId));

  // El estado y la comisión los fija el punto único
  await marcarPedidoPagado(orderId, { montoPagado: nuevoPagado });

  return {
    pagado: nuevoPagado,
    total,
    saldo: Math.max(0, Math.round((total - nuevoPagado) * 100) / 100),
    completo,
    /** Si ya estaba cobrado, la comisión ya se pagó y no debe repetirse */
    yaEstabaAprobado: pedido.paymentStatus === "approved",
  };
}

// ─── Abonos ───────────────────────────────────────────────────────────────────

/** Registra un abono con su comprobante. Queda pendiente hasta que lo apruebes. */
export async function crearAbono(data: {
  orderId: number;
  amount: number;
  method?: string;
  reference?: string;
  holder?: string;
  receiptUrl?: string;
  source?: string;
  /** Si es del admin, se da por aprobado y suma de inmediato */
  autoAprobar?: boolean;
}) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const [pedido] = await db.select().from(orders).where(eq(orders.id, data.orderId)).limit(1);
  if (!pedido) throw new Error("El pedido no existe");

  const total = parseFloat(pedido.total as any) || 0;
  const yaPagado = parseFloat((pedido.amountPaid as any) ?? "0") || 0;
  const saldo = Math.round((total - yaPagado) * 100) / 100;

  if (data.amount <= 0) throw new Error("El abono debe ser mayor que cero");
  if (saldo <= 0.01) throw new Error("Este pedido ya está pagado por completo");
  if (data.amount > saldo + 0.01) {
    throw new Error(`Ese monto supera el saldo pendiente ($${saldo.toFixed(2)})`);
  }

  await db.insert(orderPayments).values({
    orderId: data.orderId,
    amount: data.amount.toFixed(2),
    method: data.method,
    reference: data.reference,
    holder: data.holder,
    receiptUrl: data.receiptUrl,
    source: data.source ?? "cliente",
    status: data.autoAprobar ? "approved" : "pending",
  });

  // Un abono del cliente NO suma hasta que se verifica: igual que el primer
  // pago, primero se comprueba que el dinero llegó.
  if (data.autoAprobar) {
    return aplicarAbono(data.orderId, data.amount);
  }

  return { pendiente: true, saldo, total };
}

/** Suma el abono al pedido y ajusta su estado */
export async function aplicarAbono(orderId: number, monto: number) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  // La suma la hace la base: con dos abonos aprobados a la vez, antes uno de
  // los dos se perdía porque ambos partían del mismo saldo.
  const [previo] = await db.select({ paymentStatus: orders.paymentStatus }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!previo) throw new Error("El pedido no existe");
  await db.update(orders).set({ amountPaid: sql`COALESCE(${orders.amountPaid}, 0) + ${monto.toFixed(2)}` }).where(eq(orders.id, orderId));

  const [pedido] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const total = parseFloat(pedido.total as any) || 0;
  const nuevoPagado = parseFloat((pedido.amountPaid as any) ?? "0") || 0;
  const completo = nuevoPagado >= total - 0.01;
  const yaEstabaAprobado = previo.paymentStatus === "approved";

  await marcarPedidoPagado(orderId, { montoPagado: nuevoPagado });

  // La cotización asociada sigue el mismo destino que su pedido
  if (completo) {
    await db.update(quotes).set({ status: "paid" }).where(eq(quotes.orderId, orderId));
  }

  return {
    orderId,
    pagado: nuevoPagado,
    total,
    saldo: Math.max(0, Math.round((total - nuevoPagado) * 100) / 100),
    completo,
    yaEstabaAprobado,
    pendiente: false,
  };
}

/** Aprueba un abono pendiente y lo suma al pedido */
export async function aprobarAbono(abonoId: number) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const [abono] = await db.select().from(orderPayments).where(eq(orderPayments.id, abonoId)).limit(1);
  if (!abono) throw new Error("El abono no existe");
  // Solo se suma si ESTE toque es el que lo aprueba (dos toques seguidos, o dos
  // paneles abiertos, lo sumaban dos veces)
  const [res] = await db.update(orderPayments).set({ status: "approved" })
    .where(and(eq(orderPayments.id, abonoId), sql`${orderPayments.status} <> 'approved'`)) as any;
  if (!filasAfectadas(res)) throw new Error("Ese abono ya fue aprobado");
  return aplicarAbono(abono.orderId, parseFloat(abono.amount as any));
}

export async function rechazarAbono(abonoId: number) {
  soloConsulta();
  const db = await getDb();
  if (!db) return;
  // Un abono aprobado ya se sumó al pedido: rechazarlo después dejaba el dinero contado
  const [res] = await db.update(orderPayments).set({ status: "rejected" })
    .where(and(eq(orderPayments.id, abonoId), sql`${orderPayments.status} <> 'approved'`)) as any;
  if (!filasAfectadas(res)) throw new Error("Ese abono ya fue aprobado y está sumado al pedido");
}

/** Abonos de un pedido, para ver el historial completo */
export async function getAbonos(orderId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(orderPayments)
    .where(eq(orderPayments.orderId, orderId))
    .orderBy(desc(orderPayments.id));
}

/** Abonos esperando verificación, para el panel */
export async function getAbonosPendientes() {
  const db = await getDb();
  if (!db) return [];
  return db.select({
    id: orderPayments.id,
    orderId: orderPayments.orderId,
    amount: orderPayments.amount,
    method: orderPayments.method,
    reference: orderPayments.reference,
    holder: orderPayments.holder,
    receiptUrl: orderPayments.receiptUrl,
    source: orderPayments.source,
    createdAt: orderPayments.createdAt,
    orderNumber: orders.orderNumber,
    customerName: orders.customerName,
    total: orders.total,
    amountPaid: orders.amountPaid,
  })
    .from(orderPayments)
    .leftJoin(orders, eq(orderPayments.orderId, orders.id))
    .where(eq(orderPayments.status, "pending"))
    .orderBy(desc(orderPayments.id));
}

// ─── Buzón de mejoras del Guild ───────────────────────────────────────────────

export async function crearFeedback(data: {
  userId?: number;
  cosplayerId?: number;
  anonimo: boolean;
  categoria: string;
  valoracion?: number;
  mensaje: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB no disponible");

  // Si el autor pidió anonimato, NO se guarda ninguna referencia a él: no
  // basta con ocultarlo en pantalla, no debe existir el dato.
  await db.insert(guildFeedback).values({
    userId: data.anonimo ? null : data.userId,
    cosplayerId: data.anonimo ? null : data.cosplayerId,
    anonimo: data.anonimo,
    categoria: data.categoria,
    valoracion: data.valoracion,
    mensaje: data.mensaje.trim(),
  });
}

export async function listarFeedback(estado?: string) {
  const db = await getDb();
  if (!db) return [];

  const filas = await db.select().from(guildFeedback)
    .where(estado && estado !== "all" ? eq(guildFeedback.estado, estado) : undefined)
    .orderBy(desc(guildFeedback.id))
    .limit(300);

  const cosplayersTodos = await db.select().from(cosplayers);

  return filas.map(f => {
    const autor = f.cosplayerId ? cosplayersTodos.find(c => c.id === f.cosplayerId) : undefined;
    return {
      ...f,
      autorNombre: f.anonimo ? null : (autor?.artisticName ?? null),
      autorFoto: f.anonimo ? null : (autor?.photo ?? null),
    };
  });
}

export async function actualizarFeedback(id: number, data: { estado?: string; notaInterna?: string }) {
  const db = await getDb();
  if (!db) return;
  await db.update(guildFeedback).set(data as any).where(eq(guildFeedback.id, id));
}

export async function borrarFeedback(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.delete(guildFeedback).where(eq(guildFeedback.id, id));
}

/** Resumen para el panel: cuántos hay sin leer y la valoración media */
export async function resumenFeedback() {
  const db = await getDb();
  if (!db) return { total: 0, nuevos: 0, media: 0, anonimos: 0 };

  const filas = await db.select().from(guildFeedback);
  const conNota = filas.filter(f => f.valoracion != null);

  return {
    total: filas.length,
    nuevos: filas.filter(f => f.estado === "nuevo").length,
    media: conNota.length
      ? Math.round((conNota.reduce((a, f) => a + (f.valoracion ?? 0), 0) / conNota.length) * 10) / 10
      : 0,
    anonimos: filas.filter(f => f.anonimo).length,
  };
}

/**
 * ÚNICO punto por el que un pedido pasa a estar pagado.
 *
 * Antes había cinco sitios distintos que ponían un pedido en "approved", y
 * cada uno tenía que acordarse de acreditar la comisión del cosplayer. Bastaba
 * con que uno lo olvidara para que alguien se quedara sin su dinero sin que
 * nadie lo notara — que es justo lo que pasó.
 *
 * Ahora todos pasan por aquí: se fija el estado y, si el pedido queda
 * cubierto, se paga la comisión en el mismo acto. Es seguro llamarla dos
 * veces: la comisión solo se acredita si no estaba ya en el libro.
 */
export async function marcarPedidoPagado(
  orderId: number,
  opciones: { montoPagado?: number; forzarCompleto?: boolean } = {},
) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("DB not available");

  const [pedido] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!pedido) throw new Error("El pedido no existe");

  const total = parseFloat(pedido.total as any) || 0;
  const pagado = opciones.montoPagado ?? (parseFloat((pedido.amountPaid as any) ?? "0") || 0);

  // Sin abonos registrados se entiende que se pagó de una vez
  const completo = opciones.forzarCompleto || pagado <= 0 || pagado >= total - 0.01;

  await db.update(orders).set({
    paymentStatus: completo ? "approved" : "partial",
  }).where(eq(orders.id, orderId));

  let comisionPagada = 0;

  if (completo && (pedido as any).referralCosplayerId) {
    /**
     * Última barrera: aunque el pedido llegue con cosplayer asignado, no se
     * paga si quien compró es del Guild. Entre ellos no se dan comisiones, ni
     * pueden usar su propio código. La comprobación se repite aquí porque el
     * pedido pudo crearse por una vía que no la hiciera.
     */
    if (pedido.customerEmail && await isCosplayerEmail(pedido.customerEmail)) {
      console.warn(`[Comisiones] ${pedido.orderNumber}: el comprador es del Guild, no se paga comisión`);
      return {
        completo,
        pagado,
        total,
        saldo: Math.max(0, Math.round((total - pagado) * 100) / 100),
        comisionPagada: 0,
      };
    }

    // Se comprueba en el libro para no pagar dos veces el mismo pedido
    // (Se busca solo ese pedido: antes se traía el libro ENTERO en cada
    // aprobación de pago, y con el tiempo eso hacía lento el panel.)
    const libro = await db.select({ id: cosplayTicketLedger.id }).from(cosplayTicketLedger)
      .where(and(
        eq(cosplayTicketLedger.type, "earned"),
        sql`UPPER(${cosplayTicketLedger.description}) LIKE ${"%" + pedido.orderNumber.toUpperCase() + "%"}`,
      ))
      .limit(1);
    const yaPagado = libro.length > 0;

    if (!yaPagado) {
      const comision = getReferralCash(total);
      const tickets = getReferralTickets(total);
      try {
        await creditCashToReferrer((pedido as any).referralCosplayerId, comision, pedido.orderNumber, tickets);
        comisionPagada = comision;

        await avisarComisionCosplayer((pedido as any).referralCosplayerId, comision, tickets, { id: pedido.id, orderNumber: pedido.orderNumber, total });
      } catch (e) {
        console.error(`[Comisiones] No se pudo acreditar ${pedido.orderNumber}:`, e);
      }
    }
  }

  return {
    completo,
    pagado,
    total,
    saldo: Math.max(0, Math.round((total - pagado) * 100) / 100),
    comisionPagada,
  };
}

/**
 * Aviso al cosplayer de que ganó una comisión: queda en sus notificaciones
 * de la web (la campanita), le llega al teléfono si activó los avisos y
 * recibe un correo. Ninguno de los tres frena el pago si falla.
 */
export async function avisarComisionCosplayer(
  cosplayerId: number,
  comision: number,
  tickets: number,
  pedido: { id: number; orderNumber: string; total: number },
) {
  try {
    const cosplayer = await getCosplayerById(cosplayerId);
    if (!cosplayer?.userId) return;
    const titulo = `💵 +$${comision.toFixed(2)} por tu código de referido`;
    const cuerpo = `Alguien compró con tu código (pedido de $${pedido.total.toFixed(2)}). Ganaste $${comision.toFixed(2)} USD${tickets > 0 ? ` y ${tickets} tickets` : ""}.`;
    try {
      await insertOrderNotification({ userId: cosplayer.userId, orderId: pedido.id, orderNumber: pedido.orderNumber, type: "referral", title: titulo, body: cuerpo });
    } catch (e) { console.warn("[Comisiones] aviso en la web:", e); }
    io?.to(`user:${cosplayer.userId}`).emit("notification:new");
    io?.to(`user:${cosplayer.userId}`).emit("order:updated", {});
    void import("./push").then(m => m.enviarPushAUsuarios([cosplayer.userId!], {
      titulo, cuerpo, url: "/cosplay/dashboard", etiqueta: `comision-${pedido.orderNumber}`,
    })).catch(e => console.warn("[Comisiones] push:", e));
    const usuario = await getUserById(cosplayer.userId);
    if (usuario?.email) {
      await notifyCosplayReferralEarned(usuario.email, cosplayer.artisticName, comision, pedido.orderNumber).catch(e => console.warn("[Comisiones] correo:", e));
    }
  } catch (e) {
    console.warn("[Comisiones] aviso:", e);
  }
}

/**
 * Revisa las comisiones de referido y paga las que falten.
 *
 * Un pedido genera comisión cuando está aprobado y tiene cosplayer asignado.
 * Si por cualquier motivo el pago no llegó a acreditarse —un fallo al
 * aprobar, una aprobación por otra vía, un error puntual— el dinero queda
 * debiéndose sin que nadie lo note. Esto compara los pedidos con el libro de
 * movimientos y salda la diferencia.
 */
/**
 * Por qué un pedido con código de cosplayer NO lleva comisión, o null si sí
 * la lleva. Es la misma regla que aplica marcarPedidoPagado al pagarla; aquí
 * se usa para explicarla en el panel en vez de responder «0 acreditadas».
 */
async function motivoSinComision(pedido: { customerEmail: string | null; referralCosplayerId?: number | null }): Promise<string | null> {
  const db = await getDb();
  if (!db) return "Base de datos no disponible";
  const id = pedido.referralCosplayerId;
  if (!id) return "El pedido no tiene cosplayer";
  const [c] = await db.select({ id: cosplayers.id }).from(cosplayers).where(eq(cosplayers.id, id)).limit(1);
  if (!c) return "El cosplayer de ese código ya no existe en el Guild";
  if (pedido.customerEmail && await isCosplayerEmail(pedido.customerEmail)) return "Quien compró es del Guild: entre cosplayers no se pagan comisiones";
  return null;
}

export async function revisarComisiones(soloMirar = true) {
  if (!soloMirar) soloConsulta();
  const db = await getDb();
  if (!db) return { pendientes: [], pagadas: 0, total: 0, noPagadas: [] as { orderNumber: string; motivo: string }[] };

  const aprobados = (await db.select().from(orders))
    .filter(o => o.paymentStatus === "approved" && (o as any).referralCosplayerId);

  const libro = await db.select().from(cosplayTicketLedger);
  // El número de pedido va dentro de la descripción, no en columna propia
  const yaPagados = new Set(
    libro
      .filter(l => l.type === "earned")
      .map(l => (l.description ?? "").match(/(?:ISK|IW)-[A-Z0-9-]+/i)?.[0]?.toUpperCase())
      .filter(Boolean) as string[],
  );

  const pendientes = aprobados.filter(o => !yaPagados.has(o.orderNumber.toUpperCase()));
  const nombres = new Map((await db.select({ id: cosplayers.id, nombre: cosplayers.artisticName }).from(cosplayers)).map(c => [c.id, c.nombre]));

  const detalle = await Promise.all(pendientes.map(async o => {
    const total = parseFloat(o.total as any) || 0;
    const cosplayerId = (o as any).referralCosplayerId as number;
    return {
      orderNumber: o.orderNumber,
      cliente: o.customerName,
      total,
      cosplayerId,
      cosplayer: nombres.get(cosplayerId) ?? null,
      comision: getReferralCash(total),
      tickets: getReferralTickets(total),
      // Si no se puede pagar, por qué (se muestra en el panel)
      motivo: await motivoSinComision(o as any),
    };
  }));
  const pagables = detalle.filter(d => !d.motivo);
  const totalPagable = Math.round(pagables.reduce((a, d) => a + d.comision, 0) * 100) / 100;

  if (soloMirar) return { pendientes: detalle, pagadas: 0, total: totalPagable, noPagadas: [] };

  let pagadas = 0;
  const noPagadas: { orderNumber: string; motivo: string }[] = detalle.filter(d => d.motivo).map(d => ({ orderNumber: d.orderNumber, motivo: d.motivo! }));
  for (const d of pagables) {
    try {
      const pedido = aprobados.find(o => o.orderNumber === d.orderNumber);
      if (!pedido) continue;
      const r = await marcarPedidoPagado(pedido.id, { forzarCompleto: true });
      if (r.comisionPagada > 0) pagadas++;
      else noPagadas.push({ orderNumber: d.orderNumber, motivo: "No se pudo acreditar: revisa el registro del servidor" });
    } catch (e: any) {
      console.error(`[Comisiones] No se pudo pagar ${d.orderNumber}:`, e);
      noPagadas.push({ orderNumber: d.orderNumber, motivo: `No se pudo acreditar: ${e?.message ?? "error"}` });
    }
  }

  return { pendientes: detalle, pagadas, total: totalPagable, noPagadas };
}

/**
 * Quita de la lista un pedido cuya comisión no se va a pagar (comprador del
 * Guild, cosplayer que ya no existe): se le quita el cosplayer al pedido.
 * Solo para los que no se pueden pagar.
 */
export async function descartarComision(orderNumber: string) {
  soloConsulta();
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [pedido] = await db.select().from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
  if (!pedido) throw new Error("El pedido no existe");
  const motivo = await motivoSinComision(pedido as any);
  if (!motivo) throw new Error("Esa comisión sí se puede pagar: usa «Acreditar»");
  const nota = `[Comisión descartada: ${motivo}]`;
  await db.update(orders).set({ referralCosplayerId: null, notes: pedido.notes ? `${pedido.notes}\n${nota}` : nota } as any).where(eq(orders.id, pedido.id));
  return { ok: true, motivo };
}

/**
 * Revisión periódica de comisiones.
 *
 * Un pedido puede quedar aprobado por varias vías —verificar el pago,
 * registrar un abono, confirmarlo desde finanzas— y basta con que una de
 * ellas olvide acreditar la comisión para que el cosplayer se quede sin su
 * dinero sin que nadie lo note. En lugar de confiar en que todas lo hagan
 * bien, aquí se comprueba cada pocos minutos y se salda lo que falte.
 *
 * Es seguro repetirla: solo paga lo que no tiene apunte en el libro.
 */
export function iniciarRevisionComisiones() {
  return;   // en mantenimiento no se acredita nada
  const CADA = 5 * 60 * 1000;

  const revisar = async () => {
    try {
      const r = await revisarComisiones(false);
      if (r.pagadas > 0) {
        console.log(`[Comisiones] Acreditadas ${r.pagadas} comisiones pendientes ($${r.total})`);
      }
    } catch (e) {
      console.error("[Comisiones] Fallo en la revisión periódica:", e);
    }
  };

  // Al arrancar, con margen para que la base esté lista
  setTimeout(() => { void revisar(); }, 25_000);
  setInterval(() => { void revisar(); }, CADA);

  console.log("[Comisiones] Revisión automática activada (cada 5 minutos)");
}

/**
 * Historial de usos del código de referido, para el propio cosplayer.
 *
 * Se omite deliberadamente quién compró: el cosplayer necesita comprobar que
 * su código se está usando y cuánto ha ganado, no saber quiénes son los
 * clientes de la tienda. Del pedido solo se muestran los últimos caracteres,
 * suficiente para identificarlo si hay que reclamar algo.
 */
export async function historialDeCodigo(cosplayerId: number) {
  const db = await getDb();
  if (!db) return [];

  // Solo lo que viene de una VENTA con su código (lleva el número de orden).
  // Antes salían aquí también los tickets de misiones y los dados a mano,
  // todos rotulados como «Uso de código».
  const libro = await db.select().from(cosplayTicketLedger)
    .where(and(
      eq(cosplayTicketLedger.cosplayerId, cosplayerId),
      eq(cosplayTicketLedger.type, "earned"),
      sql`${cosplayTicketLedger.description} LIKE '%Orden %'`,
    ))
    .orderBy(desc(cosplayTicketLedger.id))
    .limit(100);

  return libro.map(l => {
    const orden = (l.description ?? "").match(/(?:ISK|IW)-[A-Z0-9-]+/i)?.[0] ?? "";
    return {
      id: l.id,
      // Solo la cola del número: identifica el pedido sin exponer nada más
      referencia: orden ? `···${orden.slice(-4).toUpperCase()}` : "···",
      tickets: l.amount ?? 0,
      dinero: parseFloat((l.cashAmount as any) ?? "0") || 0,
      fecha: l.createdAt,
    };
  });
}

/**
 * Ventas agrupadas por mes.
 *
 * Cuenta el dinero REALMENTE recibido, igual que el panel de finanzas: si un
 * pedido tiene abonos, manda lo abonado; si se pagó de una vez, el total.
 * Los kits de cosplayer se separan porque valen cero y desvirtúan la media.
 */
export async function ventasPorMes(meses = 12) {
  const db = await getDb();
  if (!db) return [];

  const desde = new Date();
  desde.setMonth(desde.getMonth() - meses);
  desde.setDate(1);
  desde.setHours(0, 0, 0, 0);

  const pedidos = (await db.select().from(orders))
    .filter(o => o.createdAt && new Date(o.createdAt) >= desde);

  const porMes = new Map<string, {
    mes: string; pedidos: number; ingresos: number;
    kits: number; pendiente: number; cancelados: number;
  }>();

  for (const o of pedidos) {
    const f = new Date(o.createdAt!);
    const clave = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}`;

    const actual = porMes.get(clave) ?? {
      mes: clave, pedidos: 0, ingresos: 0, kits: 0, pendiente: 0, cancelados: 0,
    };

    const esKit = o.orderNumber.startsWith("IW-KIT-");
    const total = parseFloat(o.total as any) || 0;
    const pagado = parseFloat((o.amountPaid as any) ?? "0") || 0;

    if (esKit) {
      actual.kits++;
    } else if (o.status === "cancelled") {
      actual.cancelados++;
    } else {
      actual.pedidos++;
      // Dinero recibido, no facturado
      if (o.paymentStatus === "approved") {
        actual.ingresos += pagado > 0 ? pagado : total;
      } else if (o.paymentStatus === "partial") {
        actual.ingresos += pagado;
        actual.pendiente += Math.max(0, total - pagado);
      } else {
        actual.pendiente += total;
      }
    }

    porMes.set(clave, actual);
  }

  const nombres = ["enero", "febrero", "marzo", "abril", "mayo", "junio",
                   "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

  return Array.from(porMes.values())
    .map(m => {
      const [anio, mes] = m.mes.split("-");
      return {
        ...m,
        etiqueta: `${nombres[parseInt(mes) - 1]} ${anio}`,
        ingresos: Math.round(m.ingresos * 100) / 100,
        pendiente: Math.round(m.pendiente * 100) / 100,
        promedio: m.pedidos > 0 ? Math.round((m.ingresos / m.pedidos) * 100) / 100 : 0,
      };
    })
    .sort((a, b) => b.mes.localeCompare(a.mes));
}

/**
 * Movimientos de un mes, uno por uno, para llevar la contabilidad.
 *
 * A diferencia del resumen, aquí cada línea es un cobro real con su fecha,
 * concepto e importe. Se listan tanto los pedidos pagados de una vez como
 * cada abono por separado, porque para cuadrar cuentas importa cuándo entró
 * el dinero, no cuándo se hizo el pedido.
 */
export async function movimientosDelMes(mes: string) {
  const db = await getDb();
  if (!db) return { movimientos: [], total: 0, cantidad: 0 };

  const [anio, num] = mes.split("-").map(Number);
  const desde = new Date(anio, num - 1, 1, 0, 0, 0, 0);
  const hasta = new Date(anio, num, 1, 0, 0, 0, 0);

  const dentro = (f: Date | null | undefined) =>
    f ? new Date(f) >= desde && new Date(f) < hasta : false;

  const todosPedidos = await db.select().from(orders);
  const abonos = await db.select().from(orderPayments);

  const movimientos: Array<{
    fecha: Date; concepto: string; referencia: string; cliente: string;
    metodo: string; importe: number; tipo: string;
  }> = [];

  // Abonos verificados: cada uno es una entrada de dinero con su fecha
  for (const a of abonos) {
    if (a.status !== "approved" || !dentro(a.createdAt)) continue;
    const pedido = todosPedidos.find(o => o.id === a.orderId);
    movimientos.push({
      fecha: a.createdAt!,
      concepto: "Abono",
      referencia: pedido?.orderNumber ?? `#${a.orderId}`,
      cliente: pedido?.customerName ?? "—",
      metodo: a.method ?? "—",
      importe: parseFloat(a.amount as any) || 0,
      tipo: "abono",
    });
  }

  const conAbono = new Set(
    abonos.filter(a => a.status === "approved").map(a => a.orderId),
  );

  // Pedidos cobrados de una vez, sin abonos registrados
  for (const o of todosPedidos) {
    if (o.paymentStatus !== "approved") continue;
    if (conAbono.has(o.id)) continue;              // sus abonos ya están arriba
    if (o.orderNumber.startsWith("IW-KIT-")) continue;
    if (!dentro(o.createdAt)) continue;

    const total = parseFloat(o.total as any) || 0;
    const pagado = parseFloat((o.amountPaid as any) ?? "0") || 0;
    movimientos.push({
      fecha: o.createdAt!,
      concepto: "Venta",
      referencia: o.orderNumber,
      cliente: o.customerName,
      metodo: o.paymentMethod ?? "—",
      importe: pagado > 0 ? pagado : total,
      tipo: "venta",
    });
  }

  movimientos.sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());

  return {
    movimientos: movimientos.map(m => ({ ...m, importe: Math.round(m.importe * 100) / 100 })),
    total: Math.round(movimientos.reduce((a, m) => a + m.importe, 0) * 100) / 100,
    cantidad: movimientos.length,
  };
}

/**
 * Aplica un cupón de descuento a un enlace de pago.
 *
 * El descuento se calcula sobre el total que fijaste, y el abono —que va por
 * porcentaje— escala solo con él: si pides el 40% de 100 son 40, y con un
 * cupón del 20% el total baja a 80 y el abono pasa a 32. Así nunca puede
 * ocurrir que el abono acabe siendo mayor que lo que se debe.
 *
 * El cupón se consume al aplicarlo: si no, la misma persona podría usar el
 * mismo código en varios enlaces a la vez.
 */
export async function aplicarCuponACotizacion(token: string, codigo: string) {
  // De uno en uno: el mismo código en dos enlaces a la vez (o dos toques) daba el descuento dos veces
  const { conCandado } = await import("./candado");
  return conCandado("cupones-cotizacion", () => aplicarCupon(token, codigo));
}
async function aplicarCupon(token: string, codigo: string) {
  const db = await getDb();
  if (!db) throw new Error("DB no disponible");

  const [cot] = await db.select().from(quotes).where(eq(quotes.token, token)).limit(1);
  if (!cot) throw new Error("Ese enlace no existe");
  if (cot.status === "paid") throw new Error("Este pedido ya está pagado");
  // Con un pedido ya creado, el descuento cambiaba la cotización pero no lo que se cobra
  if (cot.orderId) throw new Error("Ya hiciste un pago de este pedido: el cupón se aplica antes del primer pago");
  if (cot.couponCode) throw new Error("Ya se aplicó un cupón a este pedido");

  const limpio = codigo.trim().toUpperCase();
  const total = parseFloat(cot.total as any) || 0;

  /**
   * Los descuentos que los cosplayers canjean con sus tickets viven en su
   * propia tabla, no en las tarjetas de regalo. Se comprueban primero: antes
   * solo se buscaba en giftCards y por eso decía que no existían.
   */
  const [dcto] = await db.select().from(cosplayDiscountCodes)
    .where(eq(cosplayDiscountCodes.code, limpio)).limit(1);

  if (dcto) {
    if (dcto.used) throw new Error("Ese descuento ya se usó");

    const pct = dcto.discountPercent;
    const nuevo = Math.round(total * (1 - pct / 100) * 100) / 100;

    // Se aparta como en la tienda, por si a la vez lo usan en el checkout
    if (!(await reservarCodigo({ tipo: 'cosplay', id: dcto.id, code: limpio }))) throw new Error("Ese descuento ya se usó");
    await db.update(quotes).set({
      couponCode: limpio,
      couponPercent: pct,
      total: nuevo.toFixed(2),
    }).where(eq(quotes.id, cot.id));

    return {
      totalAnterior: total,
      total: nuevo,
      descuento: Math.round((total - nuevo) * 100) / 100,
      porcentaje: pct,
      abono: Math.round(nuevo * ((cot.depositPercent ?? 100) / 100) * 100) / 100,
    };
  }

  const [card] = await db.select().from(giftCards)
    .where(eq(giftCards.code, limpio)).limit(1);

  if (!card) throw new Error("Ese cupón no existe");
  if (card.status !== "active") throw new Error("Ese cupón ya no está disponible");
  if (card.expiresAt && new Date(card.expiresAt) < new Date()) {
    throw new Error("Ese cupón está vencido");
  }
  if ((card.currentUses ?? 0) >= (card.maxUses ?? 1)) {
    throw new Error("Ese cupón ya se usó");
  }

  if (card.minOrderAmount && total < parseFloat(card.minOrderAmount as any)) {
    throw new Error(`Este cupón requiere un mínimo de $${parseFloat(card.minOrderAmount as any).toFixed(2)}`);
  }

  // Solo cupones por porcentaje: los de monto fijo se usan en la tienda
  if (card.discountType !== "percent" || !card.discountPercent) {
    throw new Error("Ese cupón no se puede usar en enlaces de pago");
  }

  const porcentaje = parseFloat(card.discountPercent as any) || 0;
  const nuevoTotal = Math.round(total * (1 - porcentaje / 100) * 100) / 100;

  if (!(await reservarCodigo({ tipo: 'tarjeta', id: card.id, code: limpio }))) throw new Error("Ese cupón ya se usó");
  await db.update(quotes).set({
    couponCode: limpio,
    couponPercent: Math.round(porcentaje),
    total: nuevoTotal.toFixed(2),
  }).where(eq(quotes.id, cot.id));

  const abono = Math.round(nuevoTotal * ((cot.depositPercent ?? 100) / 100) * 100) / 100;

  return {
    totalAnterior: total,
    total: nuevoTotal,
    descuento: Math.round((total - nuevoTotal) * 100) / 100,
    porcentaje: Math.round(porcentaje),
    abono,
  };
}

/**
 * Cambia el orden de una colección en el carrusel del inicio.
 *
 * Se intercambia la posición con su vecina en lugar de renumerarlo todo: así
 * el resto de colecciones no se mueve de sitio.
 */
export async function moverCategoria(id: number, direccion: "arriba" | "abajo") {
  const db = await getDb();
  if (!db) return;

  const todas = await db.select().from(categories)
    .orderBy(categories.sortOrder, categories.name);

  const i = todas.findIndex(c => c.id === id);
  if (i === -1) return;

  const j = direccion === "arriba" ? i - 1 : i + 1;
  if (j < 0 || j >= todas.length) return;

  // Si nunca se ordenaron, se numeran ahora según el orden actual
  const necesitaNumerar = todas.every(c => (c.sortOrder ?? 0) === 0);
  if (necesitaNumerar) {
    for (let k = 0; k < todas.length; k++) {
      await db.update(categories).set({ sortOrder: k + 1 }).where(eq(categories.id, todas[k].id));
    }
    todas.forEach((c, k) => { (c as any).sortOrder = k + 1; });
  }

  const a = todas[i], b = todas[j];
  await db.update(categories).set({ sortOrder: b.sortOrder ?? j + 1 }).where(eq(categories.id, a.id));
  await db.update(categories).set({ sortOrder: a.sortOrder ?? i + 1 }).where(eq(categories.id, b.id));
}
