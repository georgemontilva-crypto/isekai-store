import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearch } from "wouter";
import {
  ArrowLeft, Bell, Briefcase, CalendarDays, ChevronDown, ChevronRight, FileText, FolderTree, Gift, Globe, HelpCircle, Image, Inbox, LayoutGrid, Link as IcoLink,
  LogOut, Mail, Megaphone, Menu, MessageSquare, Newspaper, Package, Percent, ScanLine, Settings, ShoppingBag, SquareCheck, Sparkles, Store, Target,
  Ticket, Trophy, UserCog, UserPlus, Users, Wallet, X, Handshake, type LucideIcon,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { openLoginModal } from "@/const";
import { APP } from "@/lib/appActual";
import { Panel } from "./ui";
import Pedidos from "./Pedidos";
import Tienda from "./Tienda";
import Cotizaciones from "./Cotizaciones";
import Fest, { useAvisosFest, type VistaFest } from "./Fest";
import Guild, { usePendientesGuild, type VistaGuild } from "./Guild";
import Sugerencias, { useSugerenciasNuevas } from "./Sugerencias";
import ActivarNotificaciones from "@/components/admin/ActivarNotificaciones";
import NotificationsDrawer from "@/components/NotificationsDrawer";
import { AjustesGenerales, AjustesTienda } from "./Ajustes";
import { Finanzas } from "./Finanzas";
import { Usuarios, Suscriptores } from "./Comunidad";
import CampanasSection from "@/components/admin/CampanasSection";
import { ModalConfirmar } from "@/components/admin/ui";
import MediaLibrary from "@/components/admin/MediaLibrary";
import GiftCardsSection from "@/components/admin/GiftCardsSection";
import NuevaVenta from "./NuevaVenta";
import { Blog, LinkBioAdmin, Popups, PreguntasFrecuentes } from "./Web";
import { appsDe, type AppAdmin } from "./permisos";
import "@fontsource-variable/saira/wdth.css";
import "@/styles/equipo.css";
import "@/styles/panel.css";

/**
 * Panel de administración: un panel por app, con la misma entrada.
 *
 * Al entrar eliges qué vas a gestionar (Tienda, World Fest, Cosplay Guild,
 * Web y comunidad o los Ajustes generales) y cada app tiene su propio menú y
 * su propio «Hoy» con lo pendiente. Quien tiene permiso para una sola app
 * entra directo a ella y no ve las demás.
 *
 * La dirección guarda dónde estás (?app=…&area=…): recargar o volver atrás no
 * te saca de ahí. Las direcciones viejas (?tab=… y ?area=… sin app) se pasan
 * a las nuevas.
 */
/** barra: lo de todos los días, siempre a la vista. Lo demás queda detrás de «Más» */
type Seccion = { id: string; texto: string; Icono: LucideIcon; barra?: true };
type DefApp = { texto: string; corto: string; Icono: LucideIcon; lead: string; secciones: Seccion[] };
const APPS: Record<AppAdmin, DefApp> = {
  tienda: { texto: "Tienda", corto: "Tienda", Icono: ShoppingBag, lead: "Pedidos, encargos, productos y el dinero de la tienda.", secciones: [
    { id: "hoy", texto: "Hoy", Icono: LayoutGrid, barra: true }, { id: "pedidos", texto: "Pedidos", Icono: ShoppingBag, barra: true },
    { id: "encargos", texto: "Encargos", Icono: FileText, barra: true }, { id: "productos", texto: "Productos", Icono: Package, barra: true },
    { id: "colecciones", texto: "Colecciones", Icono: FolderTree }, { id: "regalos", texto: "Tarjetas de regalo", Icono: Gift },
    { id: "finanzas", texto: "Finanzas", Icono: Wallet }, { id: "portada", texto: "Portada de la tienda", Icono: Store },
  ] },
  fest: { texto: "World Fest", corto: "Fest", Icono: Ticket, lead: "Stands, boletos y todo lo del evento.", secciones: [
    { id: "hoy", texto: "Hoy", Icono: LayoutGrid, barra: true }, { id: "stands", texto: "Stands", Icono: Store, barra: true },
    { id: "boletos", texto: "Boletos", Icono: Ticket, barra: true },
    { id: "equipo", texto: "Equipo y tiendas", Icono: Users }, { id: "patrocinantes", texto: "Patrocinantes", Icono: Handshake },
    { id: "evento", texto: "Fechas y precios", Icono: CalendarDays }, { id: "dia", texto: "El día del evento", Icono: ScanLine },
    { id: "levelpass", texto: "Level Pass", Icono: Trophy }, { id: "rueda", texto: "Rueda de negocios", Icono: Briefcase },
  ] },
  guild: { texto: "Cosplay Guild", corto: "Guild", Icono: Sparkles, lead: "Solicitudes, misiones, retiros y comisiones de los cosplayers.", secciones: [
    { id: "solicitudes", texto: "Solicitudes", Icono: Inbox, barra: true }, { id: "entregas", texto: "Entregas", Icono: SquareCheck, barra: true },
    { id: "retiros", texto: "Retiros", Icono: Wallet, barra: true }, { id: "cosplayers", texto: "Cosplayers", Icono: Users, barra: true },
    { id: "misiones", texto: "Misiones", Icono: Target }, { id: "comisiones", texto: "Comisiones", Icono: Percent }, { id: "ajustes", texto: "Ajustes del Guild", Icono: Settings },
  ] },
  web: { texto: "Web y comunidad", corto: "Web", Icono: Globe, lead: "Blog, imágenes, campañas y lo que escribe tu comunidad.", secciones: [
    { id: "sugerencias", texto: "Sugerencias", Icono: MessageSquare, barra: true }, { id: "blog", texto: "Blog", Icono: Newspaper, barra: true },
    { id: "imagenes", texto: "Imágenes y video", Icono: Image, barra: true }, { id: "campanas", texto: "Campañas", Icono: Mail, barra: true },
    { id: "suscriptores", texto: "Suscriptores", Icono: UserPlus }, { id: "faq", texto: "Preguntas frecuentes", Icono: HelpCircle },
    { id: "popups", texto: "Popups", Icono: Megaphone }, { id: "linkbio", texto: "LinkBio", Icono: IcoLink },
  ] },
  general: { texto: "Ajustes generales", corto: "Ajustes", Icono: Settings, lead: "Personas y permisos, la tasa del día, identidad y avisos.", secciones: [
    { id: "personas", texto: "Personas y permisos", Icono: UserCog, barra: true }, { id: "ajustes", texto: "Tasa, identidad y redes", Icono: Settings, barra: true },
    { id: "avisos", texto: "Avisos en este dispositivo", Icono: Bell, barra: true },
  ] },
};
const ORDEN_APPS: AppAdmin[] = ["tienda", "fest", "guild", "web", "general"];
type Lugar = { app: AppAdmin | null; area: string | null };

/** Direcciones viejas: ?tab=… (panel de antes) y ?area=… sin app (panel de un solo menú) */
const TAB_VIEJA: Record<string, [AppAdmin | null, string?]> = {
  dashboard: [null], orders: ["tienda", "pedidos"], payments: ["tienda", "pedidos"], products: ["tienda", "productos"], categories: ["tienda", "colecciones"],
  media: ["web", "imagenes"], giftcards: ["tienda", "regalos"], quotes: ["tienda", "encargos"], stands: ["fest", "stands"], patrocinantes: ["fest", "patrocinantes"],
  boleteria: ["fest", "boletos"], cosplay: ["guild"], feedback: ["web", "sugerencias"], users: ["general", "personas"], subscribers: ["web", "suscriptores"],
  campanas: ["web", "campanas"], blog: ["web", "blog"], faq: ["web", "faq"], popups: ["web", "popups"], linkbio: ["web", "linkbio"],
  settings: ["general", "ajustes"], finanzas: ["tienda", "finanzas"],
};
function deAreaVieja(area: string, parte: string | null): Lugar {
  switch (area) {
    case "pedidos": return { app: "tienda", area: "pedidos" };
    case "tienda": return parte === "imagenes" ? { app: "web", area: "imagenes" } : { app: "tienda", area: parte === "colecciones" || parte === "regalos" ? parte : "productos" };
    case "cotizaciones": return { app: "tienda", area: "encargos" };
    case "fest": return { app: "fest", area: "hoy" };
    case "guild": return { app: "guild", area: null };
    case "comunidad": return parte === "usuarios" ? { app: "general", area: "personas" } : { app: "web", area: parte === "suscriptores" || parte === "campanas" ? parte : "sugerencias" };
    case "web": return { app: "web", area: parte || "blog" };
    case "ajustes": return parte === "finanzas" ? { app: "tienda", area: "finanzas" } : { app: "general", area: "ajustes" };
    default: return { app: null, area: null };
  }
}
const esApp = (v: string | null): v is AppAdmin => Boolean(v && v in APPS);
function leerLugar(q: URLSearchParams): Lugar {
  const app = q.get("app");
  if (esApp(app)) return { app, area: q.get("area") };
  const tab = q.get("tab");
  if (tab && TAB_VIEJA[tab]) {
    const [a, area] = TAB_VIEJA[tab];
    const sub = q.get("sub");
    return { app: a, area: tab === "cosplay" ? (sub === "evaluations" ? "entregas" : "solicitudes") : area ?? null };
  }
  if (q.get("area")) return deAreaVieja(q.get("area")!, q.get("parte"));
  if (q.get("orden")) return { app: "tienda", area: "pedidos" };
  return { app: null, area: null };
}
/** Escribe la dirección nueva sin recargar (se queda con ?orden=… si lo trae) */
function escribirLugar(l: Lugar, modo: "push" | "replace") {
  const vieja = new URLSearchParams(window.location.search);
  const q = new URLSearchParams();
  if (l.app) q.set("app", l.app);
  if (l.app && l.area) q.set("area", l.area);
  if (vieja.get("orden") && l.area === "pedidos") q.set("orden", vieja.get("orden")!);
  const url = `/admin${q.toString() ? `?${q}` : ""}`;
  if (url === window.location.pathname + window.location.search) return;
  window.history[modo === "push" ? "pushState" : "replaceState"](null, "", url);
}


/** La campanita: avisos del panel (solicitudes, entregas, comentarios, suscriptores…) */
function BotonAvisos({ alAbrir }: { alAbrir: () => void }) {
  const n = trpc.notifications.unreadCount.useQuery(undefined, { refetchInterval: 60_000, refetchOnMount: "always" });
  const total = Number(n.data ?? 0);
  return (
    <button type="button" className="pa-campana" onClick={alAbrir} aria-label={total ? `Avisos: ${total} sin leer` : "Avisos"}>
      <Bell size={20} aria-hidden />{total > 0 && <span className="pa-nav__n">{total > 99 ? "99+" : total}</span>}
    </button>
  );
}


type Avisos = { tienda: Record<string, number>; fest: Record<string, number>; festStands: { pagos: number; cashea: number; vencidos: number }; guild: Record<string, number>; web: Record<string, number>; general: Record<string, number> };
const suma = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + (b || 0), 0);

/** Lo pendiente de cada app y de cada sección (solo de las apps que la persona gestiona) */
function useAvisos(apps: AppAdmin[]): { avisos: Avisos; resumen: ResumenTienda; cargando: boolean } {
  const t = apps.includes("tienda"), f = apps.includes("fest"), g = apps.includes("guild"), w = apps.includes("web");
  const resumen = trpc.orders.resumenPendientes.useQuery(undefined, { enabled: t, refetchInterval: 30_000 });
  const fest = useAvisosFest(f);
  const guild = usePendientesGuild(g);
  const sugerencias = useSugerenciasNuevas(w);
  const r = resumen.data;
  return {
    resumen: r,
    cargando: t && resumen.isLoading,
    avisos: {
      tienda: { pedidos: (r?.pagos ?? 0) + (r?.empezar ?? 0), encargos: (r?.encargos ?? 0) + (r?.solicitudes ?? 0) },
      fest: f ? { boletos: fest.boletos, stands: fest.stands, equipo: fest.equipo, patrocinantes: fest.patrocinantes } : {},
      festStands: { pagos: fest.pagosStand, cashea: fest.cashea, vencidos: fest.vencidos },
      guild: g ? { solicitudes: guild.solicitudes, entregas: guild.entregas, retiros: guild.retiros } : {},
      web: w ? { sugerencias } : {},
      general: {},
    },
  };
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
type Pendiente = { n: number; titulo: string; detalle: string; ir: () => void };
type ResumenTienda = { pagos: number; empezar: number; encargos: number; solicitudes: number } | undefined;
/** Lo que espera una decisión en cada app. Lo usan la entrada del panel y el «Hoy» de cada app */
function pendientesDe(app: AppAdmin, avisos: Avisos, r: ResumenTienda, ir: (l: Lugar) => void): Pendiente[] {
  const a = (area: string) => () => ir({ app, area });
  const fila = (n: number | undefined, uno: string, varios: string, detalle: string, area: string): Pendiente => ({ n: n ?? 0, titulo: plural(n ?? 0, uno, varios), detalle, ir: a(area) });
  switch (app) {
    case "tienda": return [
      fila(r?.pagos, "pago por revisar", "pagos por revisar", "Comprobantes y abonos que enviaron los clientes: apruébalos o recházalos", "pedidos"),
      fila(r?.empezar, "pedido pagado por preparar", "pedidos pagados por preparar", "Ya pagados, todavía sin empezar a preparar", "pedidos"),
      fila(r?.solicitudes, "solicitud de encargo sin precio", "solicitudes de encargo sin precio", "Las pidieron desde la tienda: ponles precio", "encargos"),
      fila(r?.encargos, "encargo por producir", "encargos por producir", "Ya pagaron la inicial: mándalos a producción", "encargos"),
    ];
    case "fest": return [
      fila(avisos.festStands.pagos, "pago de stand por revisar", "pagos de stands por revisar", "Lo reportaron en la web: confirma que llegó", "stands"),
      fila(avisos.festStands.cashea, "tienda pide Cashea", "tiendas piden Cashea", "Quieren pagar en cuotas: envía el enlace por WhatsApp", "stands"),
      fila(avisos.festStands.vencidos, "stand con el plazo vencido", "stands con el plazo vencido", "No pagaron el resto a tiempo: cóbrales, dales más días o anula", "stands"),
      fila(avisos.fest.boletos, "compra de boletos por revisar", "compras de boletos por revisar", "Pagos de boletos hechos por la web", "boletos"),
      fila(avisos.fest.equipo, "misión de tienda por revisar", "misiones de tiendas por revisar", "Lo que entregaron las tiendas con stand", "equipo"),
      fila(avisos.fest.patrocinantes, "beneficio de marca por aprobar", "beneficios de marcas por aprobar", "Propuestas de los patrocinantes desde su portal", "patrocinantes"),
    ];
    case "guild": return [
      fila(avisos.guild.solicitudes, "solicitud para entrar al Guild", "solicitudes para entrar al Guild", "Acéptalas o recházalas", "solicitudes"),
      fila(avisos.guild.entregas, "entrega de misión por revisar", "entregas de misiones por revisar", "Lo que subieron los cosplayers", "entregas"),
      fila(avisos.guild.retiros, "retiro por pagar", "retiros por pagar", "Cosplayers que pidieron su dinero", "retiros"),
    ];
    case "web": return [fila(avisos.web.sugerencias, "sugerencia sin leer", "sugerencias sin leer", "Lo que escribe tu comunidad", "sugerencias")];
    default: return [];
  }
}
/** Lista de lo que espera una decisión; cada fila lleva a donde se resuelve */
function Pendientes({ filas, vacio, cargando }: { filas: Pendiente[]; vacio: string; cargando?: boolean }) {
  const hay = filas.filter(f => f.n > 0);
  return (
    <Panel title="Lo que espera por ti">
      {cargando ? <p className="empty">Cargando…</p> : hay.length === 0 ? <p className="empty">{vacio}</p> : (
        <ul className="rows">
          {hay.map(f => (
            <li key={f.titulo}><button type="button" className="rows__open" onClick={f.ir}>
              <span className="rows__main"><strong>{f.titulo}</strong><small>{f.detalle}</small></span><ChevronRight size={18} className="rows__side" aria-hidden="true" /></button></li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** La entrada: primero lo pendiente de todo el panel, con enlace directo; después, las apps */
function Entrada({ apps, avisos, resumen, cargando, ir }: { apps: AppAdmin[]; avisos: Avisos; resumen: ResumenTienda; cargando: boolean; ir: (l: Lugar) => void }) {
  return (
    <>
      <Pendientes cargando={cargando} vacio="Todo al día: no hay nada esperando por ti."
        filas={apps.flatMap(x => pendientesDe(x, avisos, resumen, ir).map(f => ({ ...f, detalle: `${APPS[x].texto} · ${f.detalle}` })))} />
      <Panel title="Ir a">
        <ul className="pa-apps">
          {apps.map(id => { const a = APPS[id]; const n = suma(avisos[id]); return (
            <li key={id}>
              <button type="button" className="pa-app" onClick={() => ir({ app: id, area: null })}>
                <a.Icono aria-hidden size={26} className="pa-app__ico" />
                <span className="pa-app__texto"><strong>{a.texto}</strong><small>{a.lead}</small></span>
                {n > 0 ? <span className="pa-nav__n" aria-label={`${n} pendientes`}>{n > 99 ? "99+" : n}</span> : <ChevronRight size={20} aria-hidden className="pa-app__ir" />}
              </button>
            </li>); })}
        </ul>
      </Panel>
    </>
  );
}

/** Sección de entrada de cada app cuando no se eligió otra */
function seccionInicial(app: AppAdmin, avisos: Avisos): string {
  if (app === "guild") return avisos.guild.solicitudes ? "solicitudes" : avisos.guild.entregas ? "entregas" : avisos.guild.retiros ? "retiros" : "solicitudes";
  return APPS[app].secciones[0].id;
}

function Cuerpo({ lugar, ir, avisos, resumen, cargando, buscarPedido, setBuscarPedido, abrirEncargo, setAbrirEncargo }: {
  lugar: { app: AppAdmin; area: string }; ir: (l: Lugar) => void; avisos: Avisos; resumen: ResumenTienda; cargando: boolean;
  buscarPedido: string; setBuscarPedido: (v: string) => void; abrirEncargo: number | null; setAbrirEncargo: (v: number | null) => void;
}) {
  const { app, area } = lugar;
  const a = (x: string) => () => ir({ app, area: x });
  if (app === "tienda") {
    switch (area) {
      case "hoy": return <Pendientes cargando={cargando} vacio="Todo al día: no hay pagos por revisar, pedidos o encargos pagados sin empezar, ni solicitudes sin precio." filas={pendientesDe("tienda", avisos, resumen, ir)} />;
      case "pedidos": return <><NuevaVenta alPedido={n => setBuscarPedido(n)} alEncargo={id => { setAbrirEncargo(id); ir({ app, area: "encargos" }); }} /><Pedidos key={buscarPedido} buscar={buscarPedido} /></>;
      case "encargos": return <><NuevaVenta alPedido={n => { setBuscarPedido(n); ir({ app, area: "pedidos" }); }} alEncargo={id => setAbrirEncargo(id)} /><Cotizaciones verPedidos={a("pedidos")} abrir={abrirEncargo} /></>;
      case "productos": return <Tienda vista="productos" />;
      case "colecciones": return <Tienda vista="colecciones" />;
      case "regalos": return <Panel title="Tarjetas de regalo" lead="Crea tarjetas con saldo para regalar o compensar a un cliente."><div className="pa-viejo"><GiftCardsSection /></div></Panel>;
      case "finanzas": return <Finanzas verPedidos={a("pedidos")} />;
      case "portada": return <AjustesTienda />;
    }
  }
  if (app === "fest") {
    if (area === "hoy") return <>
      <Pendientes vacio="Todo al día en el Fest: no hay pagos por revisar, ni tiendas esperando su Cashea, ni plazos vencidos." filas={pendientesDe("fest", avisos, resumen, ir)} />
      <Fest vista="hoy" ir={v => ir({ app, area: v })} />
    </>;
    return <Fest vista={area as VistaFest} ir={v => ir({ app, area: v })} />;
  }
  if (app === "guild") return <Guild vista={area as VistaGuild} />;
  if (app === "web") {
    switch (area) {
      case "sugerencias": return <Sugerencias />;
      case "blog": return <Blog />;
      case "imagenes": return <Panel title="Imágenes y video" lead="Las imágenes y videos de la portada, las vitrinas, el Guild, la invitación y demás secciones de la web."><div className="pa-viejo"><MediaLibrary onGoToTab={t => ir(t === "products" || t === "categories" ? { app: "tienda", area: "productos" } : t === "cosplay" ? { app: "guild", area: null } : { app: "web", area: t === "faq" || t === "popups" || t === "linkbio" ? t : "blog" })} /></div></Panel>;
      case "campanas": return <Panel title="Campañas" lead="Correos a tus clientes y suscriptores. Envíate una prueba antes de mandarla a todos."><div className="pa-viejo"><CampanasSection /></div></Panel>;
      case "suscriptores": return <Suscriptores />;
      case "faq": return <PreguntasFrecuentes />;
      case "popups": return <Popups />;
      case "linkbio": return <LinkBioAdmin />;
    }
  }
  if (app === "general") {
    switch (area) {
      case "personas": return <Usuarios />;
      case "ajustes": return <AjustesGenerales />;
      case "avisos": return <Panel title="Avisos en este dispositivo" lead="Recibe un aviso en el teléfono o la computadora cuando llegue un pedido o un pago."><div className="pa-viejo"><ActivarNotificaciones /></div></Panel>;
    }
  }
  return null;
}

export default function PanelAdmin() {
  const { user, isAuthenticated, loading, logout } = useAuth();
  const search = useSearch();
  const apps = useMemo(() => appsDe(user as any), [user]);
  const puede = isAuthenticated && apps.length > 0;
  const [lugarUrl, setLugarUrl] = useState<Lugar>(() => leerLugar(new URLSearchParams(window.location.search)));
  const [mas, setMas] = useState(false);
  const [menuAbierto, setMenuAbierto] = useState(false);
  // Pedido a buscar al abrir Pedidos (desde un aviso, o el que se acaba de crear a mano)
  const [buscarPedido, setBuscarPedido] = useState(() => new URLSearchParams(window.location.search).get("orden") ?? "");
  const [avisosAbiertos, setAvisosAbiertos] = useState(false);
  const [abrirEncargo, setAbrirEncargo] = useState<number | null>(null);
  // Cambia de lugar si la dirección cambia sin recargar (al tocar un aviso de la campanita)
  const [vuelta, setVuelta] = useState(0);
  const primera = useRef(true);
  useEffect(() => {
    if (primera.current) { primera.current = false; return; }
    const q = new URLSearchParams(search);
    if (!q.get("tab") && !q.get("area") && !q.get("app") && !q.get("orden")) return;
    setLugarUrl(leerLugar(q));
    if (q.get("orden")) setBuscarPedido(q.get("orden")!);
    setVuelta(v => v + 1);
  }, [search]);
  const cuerpo = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const alVolver = () => setLugarUrl(leerLugar(new URLSearchParams(window.location.search)));
    window.addEventListener("popstate", alVolver);
    return () => window.removeEventListener("popstate", alVolver);
  }, []);
  // La pestaña elegida no queda escondida fuera de la fila
  useEffect(() => {
    const el = cuerpo.current;
    if (!el) return;
    const alTocar = (e: Event) => { const b = (e.target as HTMLElement).closest(".tabs [role=tab]"); if (b) (b as HTMLElement).scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" }); };
    el.addEventListener("click", alTocar);
    return () => el.removeEventListener("click", alTocar);
  });
  const { avisos, resumen, cargando } = useAvisos(puede ? apps : []);

  // Dónde se está de verdad: una app que no puede gestionar lleva a la entrada; con una sola app, entra directo
  const app: AppAdmin | null = lugarUrl.app && apps.includes(lugarUrl.app) ? lugarUrl.app : apps.length === 1 ? apps[0] : null;
  const def = app ? APPS[app] : null;
  const area = app && def ? (def.secciones.some(s => s.id === lugarUrl.area) ? lugarUrl.area! : seccionInicial(app, avisos)) : null;
  useEffect(() => { if (puede) escribirLugar({ app, area }, "replace"); }, [puede, app, area]);
  useEffect(() => { document.title = def ? `${def.texto} · Isekai World Admin` : "Isekai World · Admin"; }, [def]);

  const ir = useCallback((l: Lugar) => {
    setLugarUrl(l); setMas(false);
    escribirLugar(l, "push");
    window.scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    if (!mas) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMas(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [mas]);
  const Numero = ({ n }: { n?: number }) => (n ? <span className="pa-nav__n">{n > 99 ? "99+" : n}</span> : null);
  const varias = apps.length > 1;
  const seccion = def?.secciones.find(s => s.id === area);
  const avisosApp = app ? avisos[app] : {};
  const resto = def ? def.secciones.filter(s => !s.barra) : [];
  // Si se está en una de las de «Más», el grupo se queda abierto
  const verResto = menuAbierto || Boolean(seccion && !seccion.barra);
  const enMenu = (s: Seccion) => (
    <button key={s.id} type="button" aria-current={area === s.id ? "page" : undefined} onClick={() => app && ir({ app, area: s.id })}>
      <s.Icono aria-hidden size={19} /><span>{s.texto}</span><Numero n={avisosApp[s.id]} />
    </button>
  );
  const fueraDeBarra = def ? def.secciones.filter(s => !s.barra).reduce((n, s) => n + (avisosApp[s.id] ?? 0), 0) + (varias ? ORDEN_APPS.filter(x => x !== app && apps.includes(x)).reduce((n, x) => n + suma(avisos[x]), 0) : 0) : 0;

  return (
    <div className="eq pa">
      <div className="pa-viejo"><ModalConfirmar /></div>
      <header className="eq__bar">
        <button type="button" className="eq__brand" onClick={() => ir({ app: null, area: null })} aria-label={varias ? "Todas las apps del panel" : "Inicio del panel"}>
          <img src="/icons/isekai-admin-192.png" alt="" className="pa__marca" />
        </button>
        <span className="eq__title">{!puede ? "Panel" : def ? <>{def.texto}{seccion && <span className="pa-solo-tel pa-titulo__sec"> · {seccion.texto}</span>}</> : "Panel"}</span>
        <div className="eq__right">
          {puede && <BotonAvisos alAbrir={() => setAvisosAbiertos(true)} />}
          {puede && <span className="eq__user">{user?.email}</span>}
          {APP === "web" && <a className="eq__link" href="/">Ver la web</a>}
          {isAuthenticated && <button className="eq__link pa-solo-pc" type="button" onClick={() => logout()}>Salir</button>}
        </div>
      </header>
      {loading ? <main className="eq__main pa__main"><p className="empty">Cargando…</p></main> : !puede ? (
        <main className="eq__main pa__main">
          <Panel title="Solo para el equipo de administración" lead={isAuthenticated ? `Entraste como ${user?.email}, que no tiene acceso al panel.` : "Entra con tu cuenta para ver el panel."}>
            {isAuthenticated ? <button className="btn" type="button" onClick={() => logout()}>Salir y usar otra cuenta</button>
              : <button className="btn" type="button" onClick={() => openLoginModal()}>Entrar</button>}
          </Panel>
        </main>
      ) : !app || !def || !area ? (
        <main className="eq__main pa__main pa-entrada"><div className="pa__cuerpo" key={vuelta}><Entrada apps={apps} avisos={avisos} resumen={resumen} cargando={cargando} ir={ir} /></div></main>
      ) : (
        <div className="pa-marco">
          <nav className="pa-nav pa-solo-pc" aria-label={`Menú de ${def.texto}`}>
            {varias && <button type="button" className="pa-nav__volver" onClick={() => ir({ app: null, area: null })}><ArrowLeft aria-hidden size={17} /><span>Todas las apps</span></button>}
            <p className="pa-nav__app"><def.Icono aria-hidden size={18} />{def.texto}</p>
            {def.secciones.filter(s => s.barra).map(enMenu)}
            {resto.length > 0 && (
              <>
                <button type="button" className="pa-nav__mas" aria-expanded={verResto} onClick={() => setMenuAbierto(v => !v)} disabled={!seccion?.barra}>
                  <ChevronDown aria-hidden size={18} /><span>Más</span>{!verResto && <Numero n={resto.reduce((n, s) => n + (avisosApp[s.id] ?? 0), 0)} />}
                </button>
                {verResto && resto.map(enMenu)}
              </>
            )}
          </nav>
          <main className="pa__main pa-contenido">
            <div className="pa__cuerpo" ref={cuerpo} key={`${vuelta}-${app}-${area}`}>
              <Cuerpo lugar={{ app, area }} ir={ir} avisos={avisos} resumen={resumen} cargando={cargando} buscarPedido={buscarPedido} setBuscarPedido={setBuscarPedido} abrirEncargo={abrirEncargo} setAbrirEncargo={setAbrirEncargo} />
            </div>
          </main>
          <nav className="pa-barra pa-solo-tel" aria-label={`Menú de ${def.texto}`}>
            {def.secciones.filter(s => s.barra).map(s => (
              <button key={s.id} type="button" aria-current={area === s.id ? "page" : undefined} onClick={() => ir({ app, area: s.id })}>
                <span className="pa-barra__ico"><s.Icono aria-hidden size={21} /><Numero n={avisosApp[s.id]} /></span>{s.texto.split(" ")[0]}
              </button>
            ))}
            <button type="button" aria-expanded={mas} aria-haspopup="dialog" onClick={() => setMas(true)} aria-current={!seccion?.barra ? "page" : undefined}>
              <span className="pa-barra__ico"><Menu aria-hidden size={21} /><Numero n={fueraDeBarra} /></span>Más
            </button>
          </nav>
        </div>
      )}
      {avisosAbiertos && <div className="pa-viejo"><NotificationsDrawer open={avisosAbiertos} onClose={() => setAvisosAbiertos(false)} /></div>}
      {mas && def && app && (
        <div className="pa-hoja" role="dialog" aria-modal="true" aria-label={`Todo ${def.texto}`} onClick={e => { if (e.target === e.currentTarget) setMas(false); }}>
          <div className="pa-hoja__caja">
            <div className="pa-hoja__cabeza"><strong>{def.texto}</strong><button type="button" onClick={() => setMas(false)} aria-label="Cerrar" autoFocus><X size={22} aria-hidden /></button></div>
            <div className="pa-hoja__lista">
              {def.secciones.map(s => (
                <button key={s.id} type="button" aria-current={area === s.id ? "page" : undefined} onClick={() => ir({ app, area: s.id })}>
                  <s.Icono aria-hidden size={22} /><span>{s.texto}</span><Numero n={avisosApp[s.id]} />
                </button>
              ))}
            </div>
            {varias && <>
              <p className="pa-hoja__titulo">Otras apps</p>
              <div className="pa-hoja__lista">
                {ORDEN_APPS.filter(x => x !== app && apps.includes(x)).map(x => { const o = APPS[x]; return (
                  <button key={x} type="button" onClick={() => ir({ app: x, area: null })}><o.Icono aria-hidden size={22} /><span>{o.texto}</span><Numero n={suma(avisos[x])} /></button>); })}
              </div>
            </>}
            <button type="button" className="pa-hoja__salir" onClick={() => logout()}><LogOut size={18} aria-hidden /> Salir ({user?.email})</button>
          </div>
        </div>
      )}
    </div>
  );
}
