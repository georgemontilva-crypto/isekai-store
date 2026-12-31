import { COMPRAR_BOLETOS, MOSTRAR_COMPRA_PUBLICA } from "@shared/boleteria";
import { useEffect, useRef, useState, lazy, Suspense, type ReactNode } from "react";
import "@/lib/invitacion";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Redirect, Route, Switch, useLocation, useSearch } from "wouter";
import { toast } from "sonner";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { LangProvider } from "./i18n/LangContext";
import { CartProvider } from "./contexts/CartContext";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import CartDrawer from "./components/CartDrawer";
import AuthDialog from "./components/AuthDialog";
import { InstagramChat } from "./components/InstagramChat";
import { PopupManager } from "./components/PopupManager";
// La tienda se carga al visitarla: la portada es la del evento
const Home = lazy(() => import("./pages/Home"));
const Catalog = lazy(() => import("./pages/Catalog"));
const QuoteView = lazy(() => import("./pages/QuoteView"));
const PideEncargo = lazy(() => import("./pages/PideEncargo"));
const Invitacion = lazy(() => import("./pages/Invitacion"));
import PantallaCarga from "@/components/PantallaCarga";
import AccesoRapido from "@/components/AccesoRapido";
import InstalarApp from "@/components/InstalarApp";
import InsigniaApp from "@/components/InsigniaApp";
const HomeEvento = lazy(() => import("./pages/HomeEvento"));
const Jefe3DPrueba = lazy(() => import("./pages/Jefe3DPrueba"));
const KoiEnVivo = lazy(() => import("./pages/KoiEnVivo"));
const StorePortal = lazy(() => import("./pages/StorePortal"));
const GateControl = lazy(() => import("./pages/GateControl"));
const GuildFeedback = lazy(() => import("./pages/GuildFeedback"));
const SistemaPortal = lazy(() => import("./pages/SistemaPortal"));
const WorldFestPass = lazy(() => import("./pages/WorldFestPass"));
const LevelPassApp = lazy(() => import("./pages/LevelPassApp"));
const MarcasPublicas = lazy(() => import("./pages/MarcasPublicas"));
const CarnetPublico = lazy(() => import("./pages/CarnetPublico"));
const PortalMarcas = lazy(() => import("./pages/PortalMarcas"));
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const Checkout = lazy(() => import("./pages/Checkout"));
const Account = lazy(() => import("./pages/Account"));
const CheckoutSuccess = lazy(() => import("./pages/CheckoutSuccess"));
const PanelAdmin = lazy(() => import("./admin/PanelAdmin"));

/** El panel de administración: uno solo, el mismo en teléfono y computadora */
function AdminRoute() {
  return <PanelAdmin />;
}
const Nosotros = lazy(() => import("./pages/Nosotros"));
const FAQ = lazy(() => import("./pages/FAQ"));
const Politicas = lazy(() => import("./pages/Politicas"));
const LinkBio = lazy(() => import("./pages/LinkBio"));
const CosplayLanding = lazy(() => import("./pages/CosplayLanding"));
const RuedaPrensa = lazy(() => import("./pages/RuedaPrensa"));
const Stands = lazy(() => import("./pages/Stands"));
const StandSaldo = lazy(() => import("./pages/StandSaldo"));
const StaffRueda = lazy(() => import("./pages/StaffRueda"));
const Boleteria = lazy(() => import("./pages/Boleteria"));
const EquipoApp = lazy(() => import("./equipo/EquipoApp"));
const PuertaApp = lazy(() => import("./equipo/Bienvenida"));
const MisionesTienda = lazy(() => import("./pages/MisionesTienda"));
const ComprarBoletos = lazy(() => import("./pages/ComprarBoletos"));
const MiBoleto = lazy(() => import("./pages/MiBoleto"));
const CosplayApply = lazy(() => import("./pages/CosplayApply"));
const CosplayGuild = lazy(() => import("./pages/CosplayGuild"));
const CosplayProfile = lazy(() => import("./pages/CosplayProfile"));
const CosplayDashboard = lazy(() => import("./pages/CosplayDashboard"));
const Blog = lazy(() => import("./pages/Blog"));
const BlogPost = lazy(() => import("./pages/BlogPost"));
const Collections = lazy(() => import("./pages/Collections"));
import { trpc } from "@/lib/trpc";
import { useSocket } from "./hooks/useSocket";
import { APP, ES_APP, ES_GUILD, ES_MARCAS, ES_PASS, ES_TIENDA, enLaWeb } from "@/lib/appActual";
import { useApps } from "@/lib/appsAparte";
import { useAuth } from "@/_core/hooks/useAuth";
import { esGestor } from "@/admin/permisos";
import { carritoActual } from "@/contexts/CartContext";

function WelcomeToastHandler() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const { data: user, isLoading } = trpc.auth.me.useQuery();
  const utils = trpc.useUtils();
  const handled = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("welcome") !== "1") return;
    navigate("/", { replace: true });
    sessionStorage.setItem("_isekai_welcome", "1");
    utils.auth.me.invalidate();
  }, [search]);

  useEffect(() => {
    if (isLoading) return;
    if (!sessionStorage.getItem("_isekai_welcome")) return;
    if (handled.current) return;
    handled.current = true;
    sessionStorage.removeItem("_isekai_welcome");
    const first = user?.name?.split(" ")[0];
    toast.success(first ? `¡Bienvenido, ${first}!` : "¡Bienvenido de vuelta!");
  }, [isLoading, user]);

  return null;
}

function ScrollToTop() {
  const [location] = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [location]);
  return null;
}

/**
 * En la web, las pantallas de trabajo ya no se abren: cada una vive en su app.
 * La dirección vieja (un enlace guardado, un correo antiguo) lleva a la misma
 * pantalla dentro de la app, donde se entra con el correo.
 *
 * Solo aplica cuando esa app ya responde en su dirección. Mientras no lo haga,
 * la pantalla se abre aquí como siempre, para que nadie se quede sin entrada.
 *
 *   de="equipo"  → app del Equipo
 *   de="admin"   → app de Admin
 *   de="gestion" → pantallas del administrador que también están en la del Equipo
 */
function SoloEnSuApp({ de, publico, children }: { de: "equipo" | "admin" | "gestion" | "guild" | "pass" | "tienda"; publico?: boolean; children: ReactNode }) {
  const apps = useApps();
  const destino = de === "tienda" ? apps.tienda : de === "guild" ? apps.guild : de === "pass" ? apps.pass : de === "admin" ? apps.admin : de === "gestion" ? apps.admin ?? apps.equipo : apps.equipo;

  /* El QR impreso en cada boleto apunta a la web (/vender/CÓDIGO). Si lo abre
     el comprador con su cámara, sigue a su Level Pass aquí mismo; solo quien
     es del equipo pasa a la app. */
  const { isAuthenticated, loading } = useAuth();
  const { data: acceso, isLoading: viendoRol } = trpc.tickets.miAcceso.useQuery(undefined, { enabled: Boolean(publico && destino && isAuthenticated), retry: false });
  const esDelEquipo = Boolean(acceso?.esTienda || acceso?.esStaff || acceso?.rol === "admin");
  const decidiendo = apps.cargando || Boolean(publico && destino && (loading || (isAuthenticated && viendoRol)));
  const mudar = Boolean(destino) && !decidiendo && (!publico || esDelEquipo);

  useEffect(() => {
    if (!mudar || !destino) return;
    // Al Guild se llega con un pase: quien ya entró en la web no tiene que
    // volver a entrar allí (su inicio es el panel del cosplayer)
    if (de === "guild") {
      const ir = window.location.pathname.startsWith("/guild/mejoras") ? "/guild/mejoras" : "/";
      window.location.replace(`/api/auth/pasar?a=guild&ir=${encodeURIComponent(ir)}`);
      return;
    }
    // A la tienda, con su pase (quien ya entró sigue con su sesión) y a la
    // misma página: /tienda es la portada de la tienda
    if (de === "tienda") {
      const ruta = window.location.pathname.replace(/^\/tienda(?=\/|$)/, "") || "/";
      // El carrito de quien no ha entrado se lleva también
      const q = new URLSearchParams(window.location.search);
      const carrito = carritoActual();
      if (!isAuthenticated && carrito) q.set("carrito", carrito);
      const consulta = q.toString() ? `?${q}` : "";
      window.location.replace(`/api/auth/pasar?a=tienda&ir=${encodeURIComponent(ruta + consulta)}`);
      return;
    }
    // Al Level Pass también, con el boleto del enlace (?boleto=) en la ruta:
    // el pase solo acepta rutas simples
    if (de === "pass") {
      const boleto = new URLSearchParams(window.location.search).get("boleto");
      const ir = boleto && /^[A-Za-z0-9-]{4,64}$/.test(boleto) ? `/b/${boleto}` : "/";
      window.location.replace(`/api/auth/pasar?a=pass&ir=${encodeURIComponent(ir)}`);
      return;
    }
    window.location.replace(`${destino}${window.location.pathname}${window.location.search}`);
  }, [mudar, destino, de, isAuthenticated]);

  if (decidiendo || mudar) return <div className={`min-h-screen ${de === "tienda" ? "bg-white" : "bg-black"}`} />;
  return <>{children}</>;
}
/** La Boletería en la web: la gestión (?v=) es del administrador, el resto del Equipo */
function BoleteriaEnWeb() {
  const v = new URLSearchParams(useSearch()).get("v");
  const deAdmin = v === "admin" || v === "stands" || v === "tablero";
  return <SoloEnSuApp de={deAdmin ? "gestion" : "equipo"}><Boleteria /></SoloEnSuApp>;
}

function Router() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-white" />}>
      <Switch>
        {/* El evento es la portada; la tienda vive en /tienda. La antigua
            página de World Fest desaparece: su contenido está ahora en la
            portada, así que su dirección lleva allí para no romper enlaces
            ya compartidos. */}
        <Route path="/" component={HomeEvento} />
        <Route path="/evento" component={HomeEvento} />
        {/* Enlace para compartir: abre el home directo en el mapa del evento */}
        <Route path="/mapa" component={HomeEvento} />
        {/* La propuesta ya es la portada: los enlaces viejos llevan allí */}
        <Route path="/propuesta">{() => { window.location.replace("/"); return null; }}</Route>
        {/* La vista previa del rediseño ya es la portada: los enlaces viejos
            a /fest-preview llevan a la portada */}
        <Route path="/fest-preview">{() => { window.location.replace("/"); return null; }}</Route>
        <Route path="/jefe-3d" component={Jefe3DPrueba} />
        <Route path="/koi-live" component={KoiEnVivo} />
        <Route path="/tienda">{() => <SoloEnSuApp de="tienda"><Home /></SoloEnSuApp>}</Route>
        <Route path="/world-fest">{() => { window.location.replace("/"); return null; }}</Route>
        <Route path="/catalog">{() => <SoloEnSuApp de="tienda"><Catalog /></SoloEnSuApp>}</Route>
        <Route path="/product/:slug">{() => <SoloEnSuApp de="tienda"><ProductDetail /></SoloEnSuApp>}</Route>
        <Route path="/checkout">{() => <SoloEnSuApp de="tienda"><Checkout /></SoloEnSuApp>}</Route>
        <Route path="/checkout/success">{() => <SoloEnSuApp de="tienda"><CheckoutSuccess /></SoloEnSuApp>}</Route>
        <Route path="/account">{() => <SoloEnSuApp de="tienda"><Account /></SoloEnSuApp>}</Route>
        {/* El panel vive en admin.isekaiworld.co */}
        <Route path="/admin">{() => <SoloEnSuApp de="admin"><AdminRoute /></SoloEnSuApp>}</Route>
        <Route path="/nosotros" component={Nosotros} />
        <Route path="/faq" component={FAQ} />
        <Route path="/politicas" component={Politicas} />
        <Route path="/cotizacion/:token">{() => <SoloEnSuApp de="tienda"><QuoteView /></SoloEnSuApp>}</Route>
        <Route path="/encargo">{() => <SoloEnSuApp de="tienda"><PideEncargo /></SoloEnSuApp>}</Route>
        {/* Invitación por QR: intencionalmente fuera del menú y del sitemap */}
        <Route path="/invitacion" component={Invitacion} />
        {/* Portal de tiendas: el QR del boleto apunta a /vender/TOKEN */}
        <Route path="/vender/:token">{() => <SoloEnSuApp de="equipo" publico><StorePortal /></SoloEnSuApp>}</Route>
        <Route path="/vender">{() => <SoloEnSuApp de="equipo"><StorePortal /></SoloEnSuApp>}</Route>
        {/* Control de acceso: pantalla del portero */}
        <Route path="/acceso">{() => <SoloEnSuApp de="equipo"><GateControl /></SoloEnSuApp>}</Route>
        {/* Buzón de mejoras del Guild */}
        <Route path="/guild/mejoras">{() => <SoloEnSuApp de="guild"><GuildFeedback /></SoloEnSuApp>}</Route>
        {/* Zona del evento: espacio propio, fuera de la tienda */}
        <Route path="/worldfest/pass">{() => <SoloEnSuApp de="pass"><WorldFestPass /></SoloEnSuApp>}</Route>
        {/* Invitación a la rueda de negocios del World Fest */}
        <Route path="/rueda-de-negocios" component={RuedaPrensa} />
        <Route path="/stands" component={Stands} />
        {/* Enlace personal de cada tienda para pagar el saldo de su stand */}
        <Route path="/stands/saldo/:clave/cashea" component={StandSaldo} />
        <Route path="/stands/saldo/:clave" component={StandSaldo} />
        <Route path="/boletos" component={ComprarBoletos} />
        <Route path="/boleto/:token" component={MiBoleto} />
        <Route path="/staff/rueda">{() => <SoloEnSuApp de="equipo"><StaffRueda /></SoloEnSuApp>}</Route>
        <Route path="/boleteria/misiones">{() => <SoloEnSuApp de="equipo"><MisionesTienda /></SoloEnSuApp>}</Route>
        <Route path="/boleteria" component={BoleteriaEnWeb} />
        {/* La app del Equipo vive en equipo.isekaiworld.co. Aquí solo se ve
            mientras esa dirección no funcione */}
        <Route path="/equipo">{() => <SoloEnSuApp de="equipo"><EquipoApp /></SoloEnSuApp>}</Route>
        {/* El QR de las invitaciones impresas apunta aquí: ahora lleva al inicio.
            (La invitación sigue en /rueda-de-negocios.) */}
        <Route path="/rueda-de-prensa"><Redirect to="/" replace /></Route>
        <Route path="/cosplay" component={CosplayLanding} />
        <Route path="/cosplay/apply" component={CosplayApply} />
        <Route path="/sistema" component={SistemaPortal} />
        <Route path="/marcas" component={MarcasPublicas} />
        <Route path="/marcas/:id" component={MarcasPublicas} />
        <Route path="/carnet/:secreto" component={CarnetPublico} />
        <Route path="/cosplay/guild" component={CosplayGuild} />
        <Route path="/cosplay/guild/:username" component={CosplayProfile} />
        {/* El panel del cosplayer vive en guild.isekaiworld.co. Aquí solo se
            ve mientras esa dirección no funcione */}
        <Route path="/cosplay/dashboard">{() => <SoloEnSuApp de="guild"><CosplayDashboard /></SoloEnSuApp>}</Route>
        <Route path="/blog" component={Blog} />
        <Route path="/blog/:slug" component={BlogPost} />
        <Route path="/collections">{() => <SoloEnSuApp de="tienda"><Collections /></SoloEnSuApp>}</Route>
        <Route path="/404" component={NotFound} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

/**
 * La tienda en su propia dirección (tienda.isekaiworld.co): su portada en
 * «/», el catálogo, los productos, el pago, la cuenta y las cotizaciones,
 * más las páginas de ayuda. Cualquier otra ruta (el evento, el Guild, el
 * blog) es de la web y se abre allá.
 */
function RouterTienda() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-white" />}>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/tienda"><Redirect to="/" replace /></Route>
        <Route path="/catalog" component={Catalog} />
        <Route path="/product/:slug" component={ProductDetail} />
        <Route path="/checkout" component={Checkout} />
        <Route path="/checkout/success" component={CheckoutSuccess} />
        <Route path="/account" component={Account} />
        <Route path="/collections" component={Collections} />
        <Route path="/cotizacion/:token" component={QuoteView} />
        <Route path="/encargo" component={PideEncargo} />
        <Route path="/nosotros" component={Nosotros} />
        <Route path="/faq" component={FAQ} />
        <Route path="/politicas" component={Politicas} />
        <Route path="/sistema" component={SistemaPortal} />
        <Route component={IrALaWeb} />
      </Switch>
    </Suspense>
  );
}

function Layout() {
  useSocket(); // inicializar conexión global al autenticarse
  const [location] = useLocation();
  const isAdmin = location.startsWith("/admin");

  /**
   * Página en blanco: la invitación por QR va sola, sin navegación ni pie.
   * Quien llega ahí fue invitado a leer algo concreto, y cualquier elemento
   * del sitio alrededor le resta fuerza y lo saca del momento.
   */
  /** Páginas sin navbar: viven solas, se llega a ellas por enlace directo */
  const esPaginaSola =
    location.startsWith("/jefe-3d") ||
    location.startsWith("/koi-live") ||
    location.startsWith("/invitacion") ||
    location.startsWith("/rueda-de-prensa") ||
    location.startsWith("/rueda-de-negocios") ||
    location.startsWith("/stands") ||
    location.startsWith("/boletos") ||
    location.startsWith("/boleto/") ||
    location.startsWith("/guild/mejoras") ||
    location.startsWith("/worldfest/pass") ||
    location.startsWith("/vender") ||
    location.startsWith("/staff/") ||
    location.startsWith("/equipo") ||
    location.startsWith("/boleteria") ||
    location.startsWith("/acceso");

  // En la tienda aparte, «/» es la portada de la tienda, no la del Fest
  const esPortadaFest = !ES_TIENDA && (location === "/" || location === "/evento" || location === "/mapa");

  /**
   * Pantallas que funcionan como app (paneles con su propia barra inferior):
   * no llevan footer ni burbuja de Instagram, porque estorban a la barra fija
   * y no aportan nada dentro de un panel privado.
   */
  const esPanelApp =
    isAdmin ||
    location.startsWith("/rueda-de-prensa") ||
    location.startsWith("/rueda-de-negocios") ||
    location.startsWith("/stands") ||
    location.startsWith("/boletos") ||
    location.startsWith("/boleto/") ||
    location.startsWith("/cosplay/dashboard") ||
    location.startsWith("/account") ||
    location.startsWith("/cotizacion/") ||
    location.startsWith("/invitacion") ||
    location.startsWith("/vender") ||
    location.startsWith("/acceso") ||
    location.startsWith("/staff/") ||
    location.startsWith("/equipo") ||
    location.startsWith("/boleteria") ||
    location.startsWith("/guild/mejoras") ||
    location.startsWith("/worldfest/pass");

  return (
    <>
      <PantallaCarga />
      <AccesoRapido />
      <InstalarApp />
      <InsigniaApp />
      <ScrollToTop />
      <WelcomeToastHandler />
      {/* La portada del Fest trae su propia cabecera */}
      {!esPaginaSola && !esPortadaFest && <Navbar />}
      <main className="min-h-screen">
        {ES_TIENDA ? <RouterTienda /> : <Router />}
      </main>
      {!esPanelApp && <Footer />}
      {!isAdmin && !esPaginaSola && location !== '/links' && <PopupManager />}
      {!esPanelApp && <InstagramChat />}
      <AuthDialog />
    </>
  );
}

/**
 * Apps aparte (equipo.… y admin.…): mismas pantallas y mismo servidor, pero
 * sin la web alrededor. Solo existen las rutas de esa app; cualquier otra
 * dirección vuelve a su inicio, así nadie llega a la tienda ni al home desde
 * aquí.
 */
function VolverAlInicio() {
  const [ubicacion, ir] = useLocation();
  useEffect(() => {
    // El administrador sí necesita ver la web (un producto, una página): se
    // abre en su dirección de siempre. El Equipo vuelve a su inicio.
    if (APP === "admin") window.location.replace(`https://www.isekaiworld.co${window.location.pathname}${window.location.search}`); // sin decodificar
    else ir("/", { replace: true });
  }, [ubicacion, ir]);
  return null;
}
/** En la app del Equipo, /boleteria es su inicio; la gestión (?v=) es del administrador */
function BoleteriaDeApp() {
  const v = new URLSearchParams(useSearch()).get("v");
  return v === "admin" || v === "stands" || v === "tablero" ? <Boleteria /> : <EquipoApp />;
}
function LayoutApp() {
  useSocket();
  const [location] = useLocation();
  useEffect(() => { document.title = APP === "admin" ? "Isekai World · Admin" : "Isekai World · Equipo"; }, [location]);
  const { user } = useAuth();
  // La piel de la app no se le pone al panel de administración (tiene la suya)
  const enAdmin = APP === "admin" && esGestor(user as any) && (location === "/" || location.startsWith("/admin"));
  return (
    <>
      <ScrollToTop />
      <WelcomeToastHandler />
      <InstalarApp />
      {/* Número del ícono de la app del Admin = avisos sin leer de la campana */}
      {APP === "admin" && <InsigniaApp panel />}
      <main className={`min-h-screen ${enAdmin ? "" : "eq-piel"}`}>
        <Suspense fallback={<div className="min-h-screen bg-black" />}>
          {/* Nada de la app se ve sin pasar por la puerta: correo con rol y clave, o Face ID / huella */}
          <PuertaApp app={APP === "admin" ? "admin" : "equipo"}>
          <Switch>
            <Route path="/">{() => (APP === "admin" ? <AdminRoute /> : <EquipoApp />)}</Route>
            {APP === "admin" && <Route path="/admin" component={AdminRoute} />}
            <Route path="/equipo" component={EquipoApp} />
            <Route path="/boleteria/misiones" component={MisionesTienda} />
            <Route path="/boleteria" component={BoleteriaDeApp} />
            <Route path="/vender/:token" component={StorePortal} />
            <Route path="/vender" component={StorePortal} />
            <Route path="/acceso" component={GateControl} />
            <Route path="/staff/rueda" component={StaffRueda} />
            <Route component={VolverAlInicio} />
          </Switch>
          </PuertaApp>
        </Suspense>
      </main>
      <AuthDialog />
    </>
  );
}

/**
 * App del Cosplay Guild (guild.isekaiworld.co): el portal de los cosplayers,
 * solo. Su inicio es el panel (perfil, kit, misiones, billetera y canjes);
 * también vive aquí el buzón de mejoras. Cualquier otra dirección es de la
 * web pública y se abre allá.
 */
function IrALaWeb() {
  const [ubicacion] = useLocation();
  useEffect(() => { window.location.replace(enLaWeb(`${ubicacion}${window.location.search}`)); }, [ubicacion]);
  return null;
}
function LayoutGuild() {
  useSocket();
  const [location] = useLocation();
  const { user, isAuthenticated, logout } = useAuth();
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const logo = ajustes?.["store_logo_dark_url"] || ajustes?.["store_logo_url"] || "";
  useEffect(() => { document.title = "Isekai Cosplay Guild"; }, [location]);
  return (
    <>
      <ScrollToTop />
      <WelcomeToastHandler />
      <InstalarApp />
      <div className="pt">
      <header className="pt-cabecera">
        <div className="container flex h-16 max-w-5xl items-center justify-between gap-3">
          <a href="/" className="flex min-w-0 items-center gap-3" aria-label="Inicio del Cosplay Guild">
            {logo ? <img src={logo} alt="" className="h-8 w-auto max-w-[110px] object-contain" /> : null}
            {/* En teléfono el nombre va en dos líneas (Cosplay / Guild) para
                dejar aire entre la marca y las opciones; desde tablet, en una */}
            <span className="flex flex-col font-pt-display text-[12.5px] font-extrabold uppercase leading-[1.05] tracking-[0.16em] text-pt-texto sm:flex-row sm:gap-[0.45em] sm:text-[13.5px] sm:leading-none" style={{ fontStretch: "125%" }}>
              <span>Cosplay</span>
              <span className="pt-texto-portal">Guild</span>
            </span>
          </a>
          <nav className="flex shrink-0 items-center gap-0.5 font-pt-display text-[13px] font-semibold" aria-label="Enlaces">
            <a href="/guild/mejoras" className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3">Mejoras</a>
            <a href={enLaWeb("/")} className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3"><span className="sm:hidden">Web</span><span className="hidden sm:inline">Ir a la web</span></a>
            {isAuthenticated && (
              <button type="button" onClick={() => logout()} title={user?.email ?? undefined} className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3">Salir</button>
            )}
          </nav>
        </div>
      </header>
      <main>
        <Suspense fallback={<div className="min-h-[60dvh]" />}>
          <Switch>
            <Route path="/" component={CosplayDashboard} />
            <Route path="/cosplay/dashboard"><Redirect to={`/${typeof window !== "undefined" ? window.location.hash : ""}`} replace /></Route>
            <Route path="/guild/mejoras" component={GuildFeedback} />
            <Route path="/sistema" component={SistemaPortal} />
            <Route component={IrALaWeb} />
          </Switch>
        </Suspense>
      </main>
      </div>
      <AuthDialog />
    </>
  );
}

/**
 * App del Level Pass (pass.isekaiworld.co): boletos, rango y misiones de
 * quien va al Isekai World Fest. También vive aquí la compra de boletos.
 * Cualquier otra dirección es de la web pública y se abre allá.
 */
/** El enlace del correo: con sesión abre el boleto en la app; sin ella, el boleto público (como en la web) */
function BoletoEnPass() {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <div className="min-h-[60dvh]" />;
  return isAuthenticated ? <LevelPassApp /> : <MiBoleto />;
}
function LayoutPass() {
  const [location] = useLocation();
  const { user, isAuthenticated, logout } = useAuth();
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const logo = ajustes?.["store_logo_dark_url"] || ajustes?.["store_logo_url"] || "";
  useEffect(() => { document.title = "Level Pass · Isekai World Fest"; }, [location]);
  return (
    <>
      <ScrollToTop />
      <WelcomeToastHandler />
      <InstalarApp />
      <div className="pt">
      <header className="pt-cabecera">
        <div className="container flex h-16 max-w-5xl items-center justify-between gap-3">
          <a href="/" className="flex min-w-0 items-center gap-3" aria-label="Inicio del Level Pass">
            {logo ? <img src={logo} alt="" className="h-8 w-auto max-w-[110px] object-contain" /> : null}
            <span className="flex flex-col font-pt-display text-[12.5px] font-extrabold uppercase leading-[1.05] tracking-[0.16em] text-pt-texto sm:flex-row sm:gap-[0.45em] sm:text-[13.5px] sm:leading-none" style={{ fontStretch: "125%" }}>
              <span>Level</span>
              <span className="pt-texto-portal">Pass</span>
            </span>
          </a>
          <nav className="flex shrink-0 items-center gap-0.5 font-pt-display text-[13px] font-semibold" aria-label="Enlaces">
            {MOSTRAR_COMPRA_PUBLICA && <a href={COMPRAR_BOLETOS} className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3"><span className="sm:hidden">Comprar</span><span className="hidden sm:inline">Comprar boletos</span></a>}
            <a href={enLaWeb("/")} className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3"><span className="sm:hidden">Web</span><span className="hidden sm:inline">Ir a la web</span></a>
            {isAuthenticated && (
              <button type="button" onClick={() => logout()} title={user?.email ?? undefined} className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3">Salir</button>
            )}
          </nav>
        </div>
      </header>
      <main>
        <Suspense fallback={<div className="min-h-[60dvh]" />}>
          <Switch>
            <Route path="/" component={LevelPassApp} />
            <Route path="/b/:token" component={LevelPassApp} />
            <Route path="/boleto/:token" component={BoletoEnPass} />
            <Route path="/worldfest/pass">{() => { const b = new URLSearchParams(window.location.search).get("boleto"); return <Redirect to={b && /^[A-Za-z0-9-]{4,64}$/.test(b) ? `/b/${b}` : "/"} replace />; }}</Route>
            <Route path="/boletos" component={ComprarBoletos} />
            <Route path="/sistema" component={SistemaPortal} />
            <Route component={IrALaWeb} />
          </Switch>
        </Suspense>
      </main>
      </div>
      <AuthDialog />
    </>
  );
}

/** Portal de las marcas patrocinantes (marcas.isekaiworld.co) */
function LayoutMarcas() {
  const [location] = useLocation();
  const { user, isAuthenticated, logout } = useAuth();
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const logo = ajustes?.["store_logo_dark_url"] || ajustes?.["store_logo_url"] || "";
  useEffect(() => { document.title = "Marcas · Isekai World Fest"; }, [location]);
  return (
    <>
      <ScrollToTop />
      <WelcomeToastHandler />
      <InstalarApp />
      <div className="pt">
      <header className="pt-cabecera">
        <div className="container flex h-16 max-w-5xl items-center justify-between gap-3">
          <a href="/" className="flex min-w-0 items-center gap-3" aria-label="Inicio del portal de marcas">
            {logo ? <img src={logo} alt="" className="h-8 w-auto max-w-[110px] object-contain" /> : null}
            <span className="font-pt-display text-[12.5px] font-extrabold uppercase tracking-[0.16em] text-pt-texto sm:text-[13.5px]" style={{ fontStretch: "125%" }}>
              <span className="pt-texto-portal">Marcas</span>
            </span>
          </a>
          <nav className="flex shrink-0 items-center gap-0.5 font-pt-display text-[13px] font-semibold" aria-label="Enlaces">
            <a href={enLaWeb("/marcas")} className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3"><span className="sm:hidden">Web</span><span className="hidden sm:inline">Ver en la web</span></a>
            {isAuthenticated && (
              <button type="button" onClick={() => logout()} title={user?.email ?? undefined} className="rounded-full px-2.5 py-2 text-pt-texto-2 transition-colors hover:text-pt-texto sm:px-3">Salir</button>
            )}
          </nav>
        </div>
      </header>
      <main>
        <Suspense fallback={<div className="min-h-[60dvh]" />}>
          <Switch>
            <Route path="/" component={PortalMarcas} />
            <Route path="/sistema" component={SistemaPortal} />
            <Route component={IrALaWeb} />
          </Switch>
        </Suspense>
      </main>
      </div>
      <AuthDialog />
    </>
  );
}

function AppRoot() {
  const [location] = useLocation();
  if (ES_GUILD) return <LayoutGuild />;
  if (ES_PASS) return <LayoutPass />;
  if (ES_MARCAS) return <LayoutMarcas />;
  if (ES_APP) return <LayoutApp />;
  if (location.startsWith("/links")) return (
    <Suspense fallback={<div className="min-h-screen bg-[#0a0a0a]" />}>
      <LinkBio />
    </Suspense>
  );
  return <Layout />;
}

function App() {
  return (
    <ErrorBoundary>
      <LangProvider>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <CartProvider>
            <Toaster />
            <AppRoot />
          </CartProvider>
        </TooltipProvider>
      </ThemeProvider>
      </LangProvider>
    </ErrorBoundary>
  );
}

export default App;
