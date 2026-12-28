import "dotenv/config";
import { appDeHost, appActiva, direccionDeApp, vigilarApps, RUTAS_TIENDA, RUTAS_TIENDA_CON_SESION, rutaEnTienda } from "./apps";
import { validateEnv } from "./env";
validateEnv();
import crypto from "crypto";
import fsVersion from "fs";
import pathVersion from "path";
import express from "express";
import compression from "compression";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { iniciarTasaAutomatica } from "../binanceRate";
import { iniciarRevisionComisiones } from "../db";
import { iniciarCorreosRaid, registerRaidCorreos } from "../raidCorreos";
import { registerBajaCampanas, recuperarCampanasInterrumpidas } from "../campanas";
import { registerBoleteriaEnlace } from "../boleteriaEnlace";
import { iniciarOptimizacionImagenes } from "../reprocesarImagenes";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { initSocket, io } from "./socket";
import { ENV } from "./env";
import { claveDeLimite } from "./ip";
import * as db from "../db";
import { esDeBase, resumenDe } from "../errores";
import { notifyCustomerOrderStatus } from "./notification";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  // Columnas y tablas nuevas de la boletería: se crean solas antes de atender
  try {
    const { asegurarEsquemaBeneficios } = await import("../beneficios");
    await asegurarEsquemaBeneficios();
  } catch (e) { console.error("[Arranque] Esquema de boletería:", e); }
  // Perfil de marca de los patrocinantes (antes de atender: la lista pública las lee)
  try {
    const { asegurarColumnasPatrocinantes } = await import("../patrocinantes");
    await asegurarColumnasPatrocinantes();
    const { asegurarTablasMarcas } = await import("../marcas");
    await asegurarTablasMarcas();
    const { asegurarColumnasEncargos } = await import("../encargos");
    await asegurarColumnasEncargos();
    const { asegurarColumnaGestores } = await import("../permisosAdmin");
    await asegurarColumnaGestores();
    const { asegurarTablasCuotas } = await import("../cuotas");
    await asegurarTablasCuotas();
  } catch (e) { console.error("[Arranque] Patrocinantes:", e); }
  // Columnas nuevas del Cosplay Guild (antes de atender: la lista de entregas las lee)
  try {
    const { asegurarColumnasGuild } = await import("../guildAvisos");
    await asegurarColumnasGuild();
  } catch (e) { console.error("[Arranque] Esquema del Guild:", e); }
  // Pagos de stands y sus avisos: se preparan y se comprueban ANTES de atender. Si la base
  // no queda lista, esas rutas responden 503 y se reintenta solo; el resto de la web abre
  const { arrancarEsquema, estadoEsquema } = await import("../esquemaStands");
  await arrancarEsquema([
    async () => (await import("../facturaStand")).emitirFacturasPendientes(),
    async () => (await import("../standTiendas")).sincronizarTiendasDeStands(),
    // Avisos privados por Telegram (apagados salvo PAYMENTS_ALERTS_ENABLED=true)
    async () => (await import("../avisosTelegram")).iniciarAvisos(),
  ]);
  void import("../bossKoi").then(m => m.asegurarBossKoi()).catch(e => console.error("[Arranque] Boss:", e));
  void import("../accesoApp").then(m => m.asegurarTablasAcceso()).catch(e => console.error("[Arranque] Acceso:", e));
  // Índices para la puerta y las estaciones de EXP (en segundo plano)
  void import("../indices").then(m => m.asegurarIndices()).catch(e => console.error("[Arranque] Índices:", e));
  const app = express();

  /**
   * isekaiworld.co (sin www) → www.isekaiworld.co. La web oficial vive en www:
   * así todos los enlaces viejos, los QR impresos y los correos terminan en
   * la misma dirección. Se conserva la ruta y los parámetros (?boleto=…).
   * 301 para abrir páginas; 308 para envíos (POST) para no perder el cuerpo.
   */
  app.use((req, res, next) => {
    const host = (req.headers.host ?? '').toLowerCase().split(':')[0];
    if (host === 'isekaiworld.co') {
      const codigo = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
      return res.redirect(codigo, `https://www.isekaiworld.co${req.originalUrl}`);
    }
    next();
  });
  /**
   * La tienda vive en tienda.isekaiworld.co. En cuanto esa dirección
   * responde, las rutas de la tienda en la web llevan allá: con 301 las que
   * se indexan (portada, catálogo, productos, colecciones) para no perder lo
   * ganado en buscadores, y con un pase las que usan la sesión (cuenta,
   * pago, cotización) para no tener que volver a entrar.
   */
  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || appDeHost(req) !== 'web' || !appActiva('tienda')) return next();
    const ruta = req.path;
    if (!RUTAS_TIENDA.test(ruta)) return next();
    const consulta = req.originalUrl.slice(req.path.length);
    if (RUTAS_TIENDA_CON_SESION.test(ruta)) {
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, `/api/auth/pasar?a=tienda&ir=${encodeURIComponent(rutaEnTienda(ruta) + consulta)}`);
    }
    return res.redirect(301, `${direccionDeApp('tienda')}${rutaEnTienda(ruta)}${consulta}`);
  });
  const server = createServer(app);
  // Para un vigilante externo: 503 mientras los pagos de stands estén cerrados
  app.get("/api/salud/stands", (_req, res) => { const { estado } = estadoEsquema(); res.setHeader("Cache-Control", "no-store"); res.status(estado === "listo" ? 200 : 503).json({ stands: estado }); });

  // Security headers
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }));
  app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // La cámara se permite solo a nuestras propias páginas: la usan los
    // lectores de QR (vender, puerta, dar EXP). Con «camera=()» Chrome en
    // Android la bloqueaba del todo.
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    // Las apps aparte (equipo.… y admin.…) no se indexan en buscadores; la tienda sí
    const deApp = appDeHost(req);
    if (deApp !== 'web' && deApp !== 'tienda') res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  app.use((req, res, next) => {
    const proto = req.headers['x-forwarded-proto'];
    const isHttps = req.secure || proto === 'https' || (Array.isArray(proto) && proto[0] === 'https');
    if (isHttps) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // Rate limiting
  app.use('/api/auth/magic-link', rateLimit({
    keyGenerator: claveDeLimite,
    windowMs: 15 * 60 * 1000,
    // Varias personas de un mismo local comparten conexión al crear su clave
    max: 12,
    message: { error: 'Demasiados intentos. Espera 15 minutos.' },
    standardHeaders: true,
    legacyHeaders: false,
  }));
  // Solicitudes de encargo desde la tienda: freno por conexión contra el abuso
  // (con expresión: el cliente puede juntar varias llamadas en una sola dirección)
  app.use(/^\/api\/trpc\/[^?]*encargos\.solicitar/, rateLimit({
    keyGenerator: claveDeLimite,
    windowMs: 60 * 60 * 1000,
    max: 6,
    message: { error: 'Ya enviaste varias solicitudes. Espera un rato o escríbenos por WhatsApp.' },
    standardHeaders: true,
    legacyHeaders: false,
  }));
  // Entrada con clave a las apps: freno por conexión (además del freno por correo)
  app.use(['/api/trpc/acceso.entrar', '/api/trpc/acceso.consultar', '/api/trpc/acceso.llaveEntrar'], rateLimit({
    keyGenerator: claveDeLimite,
    windowMs: 15 * 60 * 1000,
    max: 60,
    message: { error: 'Demasiados intentos. Espera 15 minutos.' },
    standardHeaders: true,
    legacyHeaders: false,
  }));
  app.use('/api/auth', rateLimit({
    keyGenerator: claveDeLimite,
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    // El pase entre la web y la app del Guild ocurre en cada visita al panel:
    // no es un intento de entrada y no debe gastar el límite (va firmado,
    // dura un minuto y solo abre la sesión que ya existía)
    skip: req => req.path === '/pasar' || req.path === '/recibir',
  }));
  // Subida de comprobantes sin sesión (checkout de invitados)
  app.use('/api/trpc/orders.uploadReceiptPublic', rateLimit({
    keyGenerator: claveDeLimite,
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: { error: 'Demasiadas subidas. Espera unos minutos.' },
    standardHeaders: true,
    legacyHeaders: false,
  }));

  // Gzip compression
  app.use(compression());

  // Cache headers for static file extensions
  app.use((req, res, next) => {
    // El service worker y la pantalla sin conexión no se guardan: así cada
    // arreglo en ellos llega enseguida a todos los teléfonos
    if (req.path === '/sw.js' || req.path === '/offline.html') {
      res.setHeader('Cache-Control', 'no-cache');
    } else if (req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|webp|woff|woff2)$/)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    next();
  });

  /**
   * Iconos configurables desde el admin.
   *
   * El favicon (la pestaña del navegador) y el icono de la app instalada se
   * suben en Medios. Estas rutas los sirven redirigiendo a la imagen subida;
   * si no hay ninguna, se usan los que vienen con la web.
   */
  const redirigirIcono = (clave: string, respaldo: string) =>
    async (req: any, res: any) => {
      // Las apps aparte llevan su propio ícono, de otro color, para que en la
      // pantalla del teléfono no se confundan con la web: Equipo en cian y
      // Admin en morado (la web, en magenta)
      const deApp = appDeHost(req);
      // (El Guild usa el ícono de la marca, en magenta, como la web)
      if (deApp === 'equipo' || deApp === 'admin') {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Vary', 'Host');
        return res.redirect(302, `/icons/isekai-${deApp}-192.png`);
      }
      try {
        const url = await db.getSetting(clave);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.redirect(302, url || respaldo);
      } catch {
        return res.redirect(302, respaldo);
      }
    };

  // Respaldo: el favicon que ya tenía la web, para no perderlo si aún no se
  // ha cargado uno desde el admin.
  const FAVICON_ACTUAL = 'https://pub-c4fd9395c33848c3be4160fe5f9532a4.r2.dev/isekai-world/banner/Favicon-11%20grande-11.png';
  // Versión publicada: huella del index.html de esta compilación (cambia en
  // cada despliegue). La app instalada la compara al volver a primer plano.
  const VERSION_SITIO = (() => {
    try {
      const ruta = pathVersion.resolve(import.meta.dirname, "public", "index.html");
      return crypto.createHash("sha1").update(fsVersion.readFileSync(ruta)).digest("hex").slice(0, 12);
    } catch { return "dev"; }
  })();
  // Cada dirección dice qué app es: así se sabe si equipo.… y admin.… ya funcionan
  app.get('/api/app-ping', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ app: appDeHost(req) });
  });

  // La app de Boletería consulta aquí los stands pagados (firmado, solo lectura)
  registerBoleteriaEnlace(app);

  // Factura de un stand pagado: página lista para imprimir o guardar en PDF
  app.get('/api/factura-stand/:clave', async (req, res) => {
    try {
      const html = await (await import("../facturaStand")).htmlFactura(String(req.params.clave ?? ""));
      if (!html) { res.status(404).type("text/plain").send("Factura no encontrada"); return; }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      res.end(html);
    } catch (e) { console.error("[Factura]", e); res.status(500).type("text/plain").send("No se pudo generar la factura"); }
  });

  // QR de un boleto como imagen: lo usa el correo que lleva el boleto
  app.get('/api/boleto-qr/:archivo', async (req, res) => {
    const token = String(req.params.archivo ?? "").replace(/\.png$/i, "");
    if (!/^[A-Za-z0-9]{20,64}$/.test(token)) { res.status(404).end(); return; }
    try {
      const QRCode = (await import("qrcode")).default;
      const png = await QRCode.toBuffer(`https://www.isekaiworld.co/vender/${token}`, { width: 380, margin: 1 });
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.end(png);
    } catch { res.status(500).end(); }
  });

  // El QR de las invitaciones impresas apunta a /rueda-de-prensa. El evento ya
  // pasó: ahora lleva al inicio. (302 y no 301, para poder cambiar el destino
  // después sin que los teléfonos lo recuerden.) La invitación sigue en
  // /rueda-de-negocios.
  app.get('/rueda-de-prensa', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, '/');
  });

  app.get('/api/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ v: VERSION_SITIO });
  });
  app.get('/favicon.ico', redirigirIcono('favicon_url', FAVICON_ACTUAL));
  app.get('/favicon-web', redirigirIcono('favicon_url', FAVICON_ACTUAL));
  app.get('/apple-touch-icon.png', redirigirIcono('pwa_icon_url', '/icons/isekai-192.png'));

  /**
   * Manifiesto de la app, generado al vuelo para que el icono y los textos
   * salgan de los ajustes en lugar de un archivo fijo.
   */
  app.get('/manifest.json', async (req, res) => {
    try {
      const ajustes = await db.getAllSettings();
      // Cada app aparte se instala con su propio nombre y abre en su inicio
      const deApp = appDeHost(req);
      if (deApp === 'tienda') {
        const icono = ajustes['pwa_icon_url'];
        res.setHeader('Content-Type', 'application/manifest+json');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Vary', 'Host');
        return res.json({
          id: '/',
          name: 'Isekai World Tienda',
          short_name: 'Tienda',
          description: 'Figuras, coleccionables y piezas a medida de Isekai World.',
          start_url: '/?origen=app',
          scope: '/',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          background_color: '#ffffff',
          theme_color: '#ffffff',
          orientation: 'portrait-primary',
          icons: icono
            ? [{ src: icono, sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: icono, sizes: '512x512', type: 'image/png', purpose: 'any' }]
            : [{ src: '/icons/isekai-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icons/isekai-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
          lang: 'es',
          dir: 'ltr',
          categories: ['shopping'],
          shortcuts: [
            { name: 'Catálogo', short_name: 'Catálogo', url: '/catalog', icons: [{ src: '/icons/isekai-192.png', sizes: '192x192' }] },
            { name: 'Mis pedidos', short_name: 'Pedidos', url: '/account', icons: [{ src: '/icons/isekai-192.png', sizes: '192x192' }] },
          ],
        });
      }
      if (deApp === 'guild') {
        const icono = ajustes['pwa_icon_url'];
        res.setHeader('Content-Type', 'application/manifest+json');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Vary', 'Host');
        return res.json({
          id: '/',
          name: 'Isekai Cosplay Guild',
          short_name: 'Guild',
          description: 'Tus misiones, tu billetera y tu perfil del Isekai Cosplay Guild.',
          start_url: '/?origen=app',
          scope: '/',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          background_color: '#0a0a0a',
          theme_color: '#0a0a0a',
          orientation: 'portrait-primary',
          icons: icono
            ? [{ src: icono, sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: icono, sizes: '512x512', type: 'image/png', purpose: 'any' }]
            : [{ src: '/icons/isekai-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icons/isekai-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
          lang: 'es',
          dir: 'ltr',
          categories: ['entertainment', 'social'],
        });
      }
      if (deApp === 'pass') {
        const icono = ajustes['pwa_icon_url'];
        res.setHeader('Content-Type', 'application/manifest+json');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Vary', 'Host');
        return res.json({
          id: '/',
          name: 'Level Pass · Isekai World Fest',
          short_name: 'Level Pass',
          description: 'Tus boletos, tu rango y tus misiones del Isekai World Fest.',
          start_url: '/?origen=app',
          scope: '/',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          background_color: '#08070c',
          theme_color: '#08070c',
          orientation: 'portrait-primary',
          icons: icono
            ? [{ src: icono, sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: icono, sizes: '512x512', type: 'image/png', purpose: 'any' }]
            : [{ src: '/icons/isekai-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icons/isekai-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
          lang: 'es',
          dir: 'ltr',
          categories: ['entertainment', 'social'],
        });
      }
      if (deApp === 'marcas') {
        const icono = ajustes['pwa_icon_url'];
        res.setHeader('Content-Type', 'application/manifest+json');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Vary', 'Host');
        return res.json({
          id: '/',
          name: 'Marcas · Isekai World Fest',
          short_name: 'Marcas',
          description: 'El portal de las marcas aliadas del Isekai World Fest.',
          start_url: '/?origen=app',
          scope: '/',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          background_color: '#08070c',
          theme_color: '#08070c',
          orientation: 'portrait-primary',
          icons: icono
            ? [{ src: icono, sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: icono, sizes: '512x512', type: 'image/png', purpose: 'any' }]
            : [{ src: '/icons/isekai-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icons/isekai-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
          lang: 'es',
          dir: 'ltr',
          categories: ['business'],
        });
      }
      if (deApp !== 'web') {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Vary', 'Host');
        return res.json({
          id: '/',
          name: deApp === 'equipo' ? 'Isekai World Equipo' : 'Isekai World Admin',
          short_name: deApp === 'equipo' ? 'Equipo' : 'Admin',
          description: deApp === 'equipo' ? 'App de las tiendas y del personal del Isekai World Fest.' : 'Administración de Isekai World.',
          start_url: '/?origen=app',
          scope: '/',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          background_color: '#000000',
          theme_color: '#000000',
          orientation: deApp === 'equipo' ? 'portrait-primary' : 'any',
          // Ícono propio de cada app: Equipo en cian, Admin en morado
          icons: [
            { src: `/icons/isekai-${deApp}-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
            { src: `/icons/isekai-${deApp}-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          ],
          lang: 'es',
          dir: 'ltr',
          categories: ['business', 'productivity'],
        });
      }
      const icono = ajustes['pwa_icon_url'];
      const iconos = icono
        ? [
            { src: icono, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: icono, sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: icono, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ]
        : [
            { src: '/icons/isekai-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
            { src: '/icons/isekai-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          ];

      res.setHeader('Content-Type', 'application/manifest+json');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Vary', 'Host');
      res.json({
        id: '/',
        name: ajustes['store_name'] || 'Isekai World',
        short_name: ajustes['pwa_short_name'] || 'Isekai',
        description: 'Eventos temáticos y experiencias inmersivas de anime, gaming y cosplay.',
        start_url: '/?origen=app',
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        // Oscuro como la app: la barra del sistema no corta la pantalla en rosa
        background_color: '#050507',
        theme_color: '#050507',
        orientation: 'portrait-primary',
        icons: iconos,
        lang: 'es',
        dir: 'ltr',
        categories: ['entertainment', 'events', 'shopping'],
        // Atajos al mantener presionado el ícono de la app
        shortcuts: [
          { name: 'Mi Level Pass', short_name: 'Level Pass', description: 'Tu rango, tu EXP y tus misiones', url: '/worldfest/pass', icons: [{ src: '/icons/isekai-192.png', sizes: '192x192' }] },
          { name: 'Isekai World Fest', short_name: 'World Fest', description: 'El evento', url: '/', icons: [{ src: '/icons/isekai-192.png', sizes: '192x192' }] },
          { name: 'Tienda', short_name: 'Tienda', description: 'Figuras y coleccionables', url: '/tienda', icons: [{ src: '/icons/isekai-192.png', sizes: '192x192' }] },
          { name: 'Mi cuenta', short_name: 'Cuenta', description: 'Tus pedidos y boletos', url: '/account', icons: [{ src: '/icons/isekai-192.png', sizes: '192x192' }] },
        ],
      });
    } catch {
      res.redirect(302, '/manifest-base.json');
    }
  });

  /**
   * robots.txt de la tienda: se indexa, sin pago ni cuenta, con su sitemap.
   * La web y las demás apps usan el archivo de siempre.
   */
  app.get('/robots.txt', (req, res, next) => {
    if (appDeHost(req) !== 'tienda') return next();
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api\nDisallow: /checkout\nDisallow: /account\nDisallow: /cotizacion\n\nSitemap: ${direccionDeApp('tienda')}/sitemap.xml\n`);
  });

  // Sitemap: cada dirección lista lo suyo. Con la tienda en su dirección, sus páginas salen de su sitemap
  app.get('/sitemap.xml', async (req, res) => {
    try {
      const enTienda = appDeHost(req) === 'tienda';
      const tiendaAparte = enTienda || appActiva('tienda');
      const [products, categories, blogPostsData] = await Promise.all([
        tiendaAparte && !enTienda ? { items: [] } : db.getProducts({ limit: 1000 }).catch(() => ({ items: [] })),
        tiendaAparte && !enTienda ? [] : db.getAllCategories().catch(() => []),
        enTienda ? [] : db.getBlogPosts({ status: 'published', limit: 500 }).catch(() => []),
      ]);
      const items = (products as any)?.items ?? products ?? [];
      const cats = Array.isArray(categories) ? categories : [];
      const www = 'https://www.isekaiworld.co';
      const tienda = enTienda ? direccionDeApp('tienda') : www;
      const urls = enTienda ? [
        { loc: `${tienda}/`, priority: '1.0' },
        { loc: `${tienda}/catalog`, priority: '0.9' },
        { loc: `${tienda}/collections`, priority: '0.8' },
        ...items.map((p: any) => ({ loc: `${tienda}/product/${p.slug}`, priority: '0.8' })),
        ...cats.map((c: any) => ({ loc: `${tienda}/catalog?category=${c.slug}`, priority: '0.7' })),
      ] : [
        { loc: `${www}/`, priority: '1.0' },
        ...(tiendaAparte ? [] : [{ loc: `${www}/tienda`, priority: '0.9' }, { loc: `${www}/catalog`, priority: '0.9' }]),
        { loc: `${www}/blog`, priority: '0.8' },
        { loc: `${www}/nosotros`, priority: '0.7' },
        { loc: `${www}/faq`, priority: '0.6' },
        ...items.map((p: any) => ({ loc: `${www}/product/${p.slug}`, priority: '0.8' })),
        ...cats.map((c: any) => ({ loc: `${www}/catalog?category=${c.slug}`, priority: '0.7' })),
        ...(blogPostsData as any[]).map((p: any) => ({ loc: `${www}/blog/${encodeURIComponent(p.slug)}`, priority: '0.7' })),
      ];
      const esc = (u: string) => u.replace(/&/g, '&amp;');
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url>\n    <loc>${esc(u.loc)}</loc>\n    <priority>${u.priority}</priority>\n    <changefreq>weekly</changefreq>\n  </url>`).join('\n')}\n</urlset>`;
      res.header('Content-Type', 'application/xml');
      res.setHeader('Vary', 'Host');
      res.send(xml);
    } catch {
      res.status(500).send('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>');
    }
  });

  // Long-lived cache for hashed static assets
  app.use('/assets', (_req, res, next) => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    next();
  });

  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  initSocket(server);
  registerStorageProxy(app);
  registerRaidCorreos(app);
  registerBajaCampanas(app);
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      // Los fallos inesperados quedan en los registros (los avisos normales a la persona, no)
      onError: ({ error, path }) => { if (error.code === "INTERNAL_SERVER_ERROR") console.error(`[API] ${path}:`, esDeBase(error) || esDeBase(error.cause) ? resumenDe(error.cause ?? error) : error.cause ?? error); },
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
    // Tasa Bs/USD desde Binance P2P
    iniciarTasaAutomatica();
    // Comisiones de referido: se acreditan las que hayan quedado sin pagar
    iniciarRevisionComisiones();
    // Raid del Fest: recordatorio diario y correo del premio
    iniciarCorreosRaid();
    // Campañas: lo que quedó a medias por un reinicio se puede reanudar
    void recuperarCampanasInterrumpidas();
    // Reduce poco a poco las imágenes que se subieron sin optimizar
    iniciarOptimizacionImagenes();
    // Apps aparte: revisa si ya responden en su dirección
    vigilarApps();
    // Reinicio único del jefe del raid (2.000.000 de vida, todos en cero)
    void import("../raid").then(m => m.reinicioUnaVez()).catch(e => console.error("[Raid] reinicio único:", e));
  });
}

startServer().catch(console.error);
