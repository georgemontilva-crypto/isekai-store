import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { hashKey, notifyManager, useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { useSearch } from "wouter";
import {
  ArrowLeft, Bell, Briefcase, CalendarDays, ChevronDown, ChevronRight, ExternalLink, FileText, FolderTree, Gift, Globe, HelpCircle, Home, Image, Inbox, LayoutGrid, Link as IcoLink,
  ListChecks, LogOut, Mail, Megaphone, Menu, MessageSquare, Newspaper, Package, Percent, ScanLine, Settings, ShoppingBag, SquareCheck, Sparkles, Store, Target,
  Ticket, Trophy, UserCog, UserPlus, Users, Wallet, Handshake, type LucideIcon,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { openLoginModal } from "@/const";
import { APP } from "@/lib/appActual";
import { Panel } from "./ui";
import { BarraInferior, Contador, FilasPendientes, Hoja, juntar, type Cuenta, type Fiable, type FilaPendiente } from "./NavegacionAdmin";
import Pedidos from "./Pedidos";
import Tienda from "./Tienda";
import Cotizaciones from "./Cotizaciones";
import Fest, { useAvisosFest, type VistaFest } from "./Fest";
import Guild, { usePendientesGuild, type VistaGuild } from "./Guild";
import Sugerencias, { useSugerenciasNuevas } from "./Sugerencias";
import ActivarNotificaciones from "@/components/admin/ActivarNotificaciones";
import NotificationsDrawer, { AvisoDelEnlace, useAvisosDeOtrasPestanas } from "@/components/NotificationsDrawer";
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
 * Al entrar ves lo pendiente de cada módulo por separado, agrupado por área
 * (Festival, Comunidad, Tienda 3D y Administración). Agrupar es solo visual:
 * Guild y Web siguen siendo accesos independientes, y quien tiene permiso para
 * una sola app entra directo a ella y no ve las demás.
 *
 * En el teléfono la barra de abajo es siempre la misma (Inicio, Áreas,
 * Pendientes y Más). Áreas, Pendientes y Más se abren encima, sin desmontar lo
 * que estés haciendo; «atrás» y Escape las cierran.
 *
 * La dirección guarda dónde estás (?app=…&area=…): recargar o volver atrás no
 * te saca de ahí. Las direcciones viejas (?tab=… y ?area=… sin app) se pasan
 * a las nuevas.
 */
/** barra: lo de todos los días, siempre a la vista. Lo demás queda detrás de «Más» */
type Seccion = { id: string; texto: string; Icono: LucideIcon; barra?: true };
type DefApp = { texto: string; corto: string; Icono: LucideIcon; lead: string; secciones: Seccion[] };
const APPS: Record<AppAdmin, DefApp> = {
  tienda: { texto: "Tienda 3D", corto: "Tienda", Icono: ShoppingBag, lead: "Pedidos, encargos, productos y el dinero de la tienda.", secciones: [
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
  web: { texto: "Web", corto: "Web", Icono: Globe, lead: "Blog, imágenes, campañas y lo que escribe tu comunidad.", secciones: [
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
/** Áreas de marca. Agrupan a la vista; no juntan permisos: cada app se muestra solo a quien la gestiona */
const AREAS: { id: string; texto: string; apps: AppAdmin[] }[] = [
  { id: "festival", texto: "Festival", apps: ["fest"] },
  { id: "comunidad", texto: "Comunidad", apps: ["guild", "web"] },
  { id: "tienda3d", texto: "Tienda 3D", apps: ["tienda"] },
  { id: "administracion", texto: "Administración", apps: ["general"] },
];
const areasDe = (apps: AppAdmin[]) => AREAS.map(a => ({ ...a, apps: a.apps.filter(x => apps.includes(x)) })).filter(a => a.apps.length > 0);
/** Un área con un único módulo que se llama igual: no hace falta escribirlo dos veces */
const seRepite = (g: { texto: string; apps: AppAdmin[] }) => g.apps.length === 1 && APPS[g.apps[0]].texto === g.texto;
const areaDe = (app: AppAdmin) => AREAS.find(a => a.apps.includes(app))!.texto;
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
/** La dirección de un lugar (se queda con ?orden=… si lo trae) */
/** El id de ?aviso=, si es un entero positivo */
function avisoDe(busqueda: string): number | null {
  const v = Number(new URLSearchParams(busqueda).get("aviso"));
  return Number.isInteger(v) && v > 0 ? v : null;
}
/** Ya presentado: se quita de la dirección sin tocar el historial, así «atrás» o recargar no lo vuelven a abrir */
function quitarAvisoDeLaDireccion() {
  const q = new URLSearchParams(window.location.search);
  if (!q.has("aviso")) return;
  q.delete("aviso");
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${q.toString() ? `?${q}` : ""}${window.location.hash}`);
}
function direccionDe(l: Lugar): string {
  const vieja = new URLSearchParams(window.location.search);
  const q = new URLSearchParams();
  if (l.app) q.set("app", l.app);
  if (l.app && l.area) q.set("area", l.area);
  if (vieja.get("orden") && l.area === "pedidos") q.set("orden", vieja.get("orden")!);
  if (avisoDe(vieja.toString()) !== null) q.set("aviso", vieja.get("aviso")!); // hasta que el aviso se presente: al recargar se vuelve a pedir
  return `/admin${q.toString() ? `?${q}` : ""}`;
}
const yaEstaEn = (url: string) => url === window.location.pathname + window.location.search;
/** Escribe la dirección nueva sin recargar */
function escribirLugar(l: Lugar, modo: "push" | "replace") {
  const url = direccionDe(l);
  if (yaEstaEn(url)) return;
  window.history[modo === "push" ? "pushState" : "replaceState"](null, "", url);
}

/**
 * Las hojas (Áreas, Pendientes y Más) ocupan un paso del historial con la misma
 * dirección: «atrás» cierra la hoja en vez de sacarte de la sección, y al
 * recargar se vuelve a ver lo mismo.
 */
type IdHoja = "areas" | "pendientes" | "mas";
function hojaDelHistorial(): IdHoja | null {
  const h = (window.history.state as { paHoja?: unknown } | null)?.paHoja;
  return h === "areas" || h === "pendientes" || h === "mas" ? h : null;
}

/** La campanita: avisos del panel (solicitudes, entregas, comentarios, suscriptores…) */
function BotonAvisos({ alAbrir }: { alAbrir: () => void }) {
  // Avisos individuales sin leer (no las tareas pendientes): se pone al día al volver a la pestaña y
  // cuando otra pestaña marca uno como leído
  const n = trpc.notifications.unreadCount.useQuery(undefined, { refetchInterval: 60_000, refetchOnMount: "always", refetchOnWindowFocus: true });
  useAvisosDeOtrasPestanas();
  const total = Number(n.data ?? 0);
  const falla = n.isError && !total;
  return (
    <button type="button" className="pa-campana" onClick={alAbrir} aria-label={total ? `Avisos: ${total} sin leer` : falla ? "Avisos: cantidad no disponible" : "Avisos"}>
      <Bell size={20} aria-hidden />{(total > 0 || falla) && <span className={`pa-n${falla ? " pa-n--duda" : ""}`}>{falla ? "?" : total > 99 ? "99+" : total}</span>}
    </button>
  );
}


type Avisos = { tienda: Record<string, number>; fest: Record<string, number>; festStands: { pagos: number; cashea: number; vencidos: number }; guild: Record<string, number>; web: Record<string, number>; general: Record<string, number> };
const suma = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + (b || 0), 0);

/**
 * De qué consulta sale cada número de pendientes. Son las que ya hace el panel
 * (useAvisos y los contadores del Fest, el Guild y Sugerencias): aquí solo se
 * mira cómo les fue, sin pedir nada nuevo al servidor.
 */
type Fuente = { nombre: string; clave: string };
const de = (nombre: string, clave: unknown): Fuente => ({ nombre, clave: hashKey(clave as readonly unknown[]) });
const POR_ATENDER = { status: "pending" as const };
const FUENTES = {
  pedidos: de("pedidos y encargos", getQueryKey(trpc.orders.resumenPendientes, undefined, "query")),
  stands: de("stands", getQueryKey(trpc.stands.panel, undefined, "query")),
  boletos: de("boletos", getQueryKey(trpc.boletosOnline.ordenes, undefined, "query")),
  equipo: de("misiones de tiendas", getQueryKey(trpc.standTienda.extras, undefined, "query")),
  patrocinantes: de("beneficios de marcas", getQueryKey(trpc.patrocinantes.beneficiosPendientes, undefined, "query")),
  solicitudes: de("solicitudes", getQueryKey(trpc.cosplay.getApplications, POR_ATENDER, "query")),
  entregas: de("entregas", getQueryKey(trpc.cosplay.getAllSubmissions, POR_ATENDER, "query")),
  retiros: de("retiros", getQueryKey(trpc.cosplay.getWithdrawals, POR_ATENDER, "query")),
  sugerencias: de("sugerencias", getQueryKey(trpc.feedback.resumen, undefined, "query")),
};
type IdFuente = keyof typeof FUENTES;
const FUENTES_DE: Record<AppAdmin, IdFuente[]> = {
  tienda: ["pedidos"], fest: ["stands", "boletos", "equipo", "patrocinantes"], guild: ["solicitudes", "entregas", "retiros"], web: ["sugerencias"], general: [],
};
type Estados = Record<IdFuente, { estado: Fiable; http: number | null }>;

/** Cómo le fue a cada consulta de pendientes: cargando, bien, desactualizada o sin respuesta */
function useEstados(): Estados {
  const cache = useQueryClient().getQueryCache();
  const suscribir = useCallback((alCambiar: () => void) => cache.subscribe(notifyManager.batchCalls(alCambiar)), [cache]);
  const leer = () => (Object.keys(FUENTES) as IdFuente[]).map(id => {
    const q = cache.get(FUENTES[id].clave)?.state;
    if (!q || (q.status === "pending" && (q.fetchStatus === "fetching" || q.fetchStatus === "idle"))) return "cargando:"; // sin red queda en espera: cuenta como sin respuesta
    if (q.status === "success") return "ok:";
    const http = (q.error as { data?: { httpStatus?: number } } | null)?.data?.httpStatus ?? "";
    return `${q.data === undefined ? "no" : "viejo"}:${http}`;
  }).join(",");
  const foto = useSyncExternalStore(suscribir, leer);
  return useMemo(() => {
    const partes = foto.split(",");
    return Object.fromEntries((Object.keys(FUENTES) as IdFuente[]).map((id, i) => {
      const [estado, http] = partes[i].split(":");
      return [id, { estado: estado as Fiable, http: http ? Number(http) : null }];
    })) as Estados;
  }, [foto]);
}

/** Lo pendiente de cada app y de cada sección (solo de las apps que la persona gestiona) */
function useAvisos(apps: AppAdmin[]): { avisos: Avisos; resumen: ResumenTienda; estados: Estados } {
  const t = apps.includes("tienda"), f = apps.includes("fest"), g = apps.includes("guild"), w = apps.includes("web");
  const resumen = trpc.orders.resumenPendientes.useQuery(undefined, { enabled: t, refetchInterval: 30_000 });
  const fest = useAvisosFest(f);
  const guild = usePendientesGuild(g);
  const sugerencias = useSugerenciasNuevas(w);
  const estados = useEstados();
  const r = resumen.data;
  return {
    resumen: r,
    estados,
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
const estadoDe = (app: AppAdmin, estados: Estados): Fiable => juntar(FUENTES_DE[app].map(id => estados[id].estado));
/** El número de una app o de una sección, con lo que se puede confiar en él */
const cuentaApp = (app: AppAdmin, avisos: Avisos, estados: Estados): Cuenta => ({ n: suma(avisos[app]), estado: estadoDe(app, estados) });
function cuentaSeccion(app: AppAdmin, area: string, avisos: Avisos, estados: Estados): Cuenta | null {
  if (!(area in avisos[app])) return null;
  return { n: avisos[app][area] ?? 0, estado: app === "tienda" ? estados.pedidos.estado : estados[area as IdFuente].estado };
}

type Pendiente = FilaPendiente & { area: string };
type ResumenTienda = { pagos: number; empezar: number; encargos: number; solicitudes: number } | undefined;
/** Lo que espera una decisión en cada app. Lo usan la entrada del panel y el «Hoy» de cada app */
function pendientesDe(app: AppAdmin, avisos: Avisos, r: ResumenTienda, ir: (l: Lugar) => void): Pendiente[] {
  const a = (area: string) => () => ir({ app, area });
  const fila = (n: number | undefined, uno: string, varios: string, detalle: string, area: string): Pendiente => ({ n: n ?? 0, titulo: n ? (n === 1 ? uno : varios) : varios, detalle, area, ir: a(area) });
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
/** Por qué falta información de una app, en palabras: nunca se da por hecho que no hay nada */
function NotaEstado({ app, estados }: { app: AppAdmin; estados: Estados }) {
  const mal = FUENTES_DE[app].filter(id => estados[id].estado === "no" || estados[id].estado === "viejo");
  if (mal.length === 0) return estadoDe(app, estados) === "cargando" ? <p className="pa-nota">Consultando pendientes…</p> : null;
  const http = estados[mal[0]].http;
  const cuales = mal.length === FUENTES_DE[app].length ? "" : ` de ${mal.map(id => FUENTES[id].nombre).join(", ")}`;
  const causa = http === 401 ? "Tu sesión terminó: entra otra vez para verlos." : http === 403 ? "Tu cuenta no tiene permiso para consultarlos." : "No pudimos consultarlos; se vuelve a intentar solo.";
  return mal.every(id => estados[id].estado === "viejo")
    ? <p className="pa-nota pa-nota--mal">Pendientes{cuales} sin actualizar. Es el último dato que llegó.</p>
    : <p className="pa-nota pa-nota--mal"><strong>Pendientes{cuales} no disponibles.</strong> {causa}</p>;
}
/** Lo que espera una decisión en una app. «Todo al día» solo se dice si todas sus consultas respondieron */
function ListaPendientes({ app, filas, vacio, estados, max }: { app: AppAdmin; filas: Pendiente[]; vacio: string; estados: Estados; max?: { n: number; alVerMas: (origen: HTMLElement) => void } }) {
  const hay = filas.filter(f => f.n > 0), ve = max ? hay.slice(0, max.n) : hay;
  return (
    <>
      {ve.length > 0 && <FilasPendientes filas={ve} detalle={!max} />}
      {max && hay.length > ve.length && <button type="button" className="pa-mas-filas" onClick={e => max.alVerMas(e.currentTarget)}>Ver {hay.length - ve.length} más</button>}
      <NotaEstado app={app} estados={estados} />
      {hay.length === 0 && estadoDe(app, estados) === "ok" && <p className="pa-nota">{vacio}</p>}
    </>
  );
}
function Pendientes({ app, filas, vacio, estados }: { app: AppAdmin; filas: Pendiente[]; vacio: string; estados: Estados }) {
  return <Panel title="Lo que espera por ti"><ListaPendientes app={app} filas={filas} vacio={vacio} estados={estados} /></Panel>;
}

/** El titular del inicio y de Pendientes: dice el número solo cuando lo sabe */
function titularDe({ n, estado }: Cuenta): string {
  if (n > 0) return `${estado === "no" ? "Al menos " : ""}${n} ${n === 1 ? "tarea espera" : "tareas esperan"} por ti`;
  return estado === "ok" ? "Nada espera por ti" : estado === "cargando" ? "Consultando tus pendientes…" : "Pendientes no disponibles";
}

type Datos = { apps: AppAdmin[]; avisos: Avisos; resumen: ResumenTienda; estados: Estados; ir: (l: Lugar) => void };

/** La entrada: una tarjeta por módulo, con sus tareas y sus accesos de todos los días */
function Entrada({ apps, avisos, resumen, estados, ir, total, abrirPendientes }: Datos & { total: Cuenta; abrirPendientes: (origen: HTMLElement) => void }) {
  return (
    <>
      <h1 className="pa-titular" aria-live="polite">{titularDe(total)}</h1>
      {areasDe(apps).map(g => (
        <section key={g.id} className="pa-area" data-pa-area={g.id} aria-labelledby={`pa-area-${g.id}`}>
          <h2 id={`pa-area-${g.id}`} className={`pa-area__titulo${seRepite(g) ? " es-igual" : ""}`}>{g.texto}</h2>
          <div className="pa-area__modulos">
            {g.apps.map(id => { const a = APPS[id], c = cuentaApp(id, avisos, estados); return (
              <article key={id} className={`pa-modulo${c.n > 0 ? " tiene" : ""}`} data-pa-modulo={id}>
                <button type="button" className="pa-modulo__cabeza" onClick={() => ir({ app: id, area: null })}>
                  <a.Icono aria-hidden size={22} /><span><strong>{a.texto}</strong><small>{a.lead}</small></span><ChevronRight size={20} aria-hidden />
                </button>
                {id !== "general" && <ListaPendientes app={id} filas={pendientesDe(id, avisos, resumen, ir)} vacio="Todo al día." estados={estados} max={{ n: 3, alVerMas: abrirPendientes }} />}
                <ul className="pa-fichas" aria-label={`Accesos rápidos de ${a.texto}`}>
                  {a.secciones.filter(s => s.barra && s.id !== "hoy").map(s => <li key={s.id}><button type="button" onClick={() => ir({ app: id, area: s.id })}><s.Icono aria-hidden size={17} />{s.texto}</button></li>)}
                </ul>
              </article>); })}
          </div>
        </section>
      ))}
    </>
  );
}

/** Hoja «Pendientes»: todo lo que espera, separado por módulo; primero el módulo en el que estás */
function HojaPendientes({ apps, avisos, resumen, estados, ir, aqui }: Datos & { aqui: AppAdmin | null }) {
  const orden = areasDe(apps).flatMap(g => g.apps).filter(x => x !== "general").sort((x, y) => Number(y === aqui) - Number(x === aqui));
  if (orden.length === 0) return <p className="pa-nota">Tu acceso no incluye módulos con tareas pendientes.</p>;
  return <>{orden.map(id => { const a = APPS[id]; return (
    <section key={id} className="pa-grupo" aria-labelledby={`pa-pend-${id}`}>
      <h3 id={`pa-pend-${id}`}><a.Icono aria-hidden size={18} />{a.texto}{id === aqui && <small>Estás aquí</small>}</h3>
      <ListaPendientes app={id} filas={pendientesDe(id, avisos, resumen, ir)} vacio="Todo al día." estados={estados} />
    </section>); })}</>;
}

/** Hoja «Áreas»: a cualquier sección en dos toques. Del módulo en el que estás se ven todas */
function HojaAreas({ apps, avisos, estados, ir, aqui, seccion }: Omit<Datos, "resumen"> & { aqui: AppAdmin | null; seccion: string | null }) {
  const [abiertas, setAbiertas] = useState<AppAdmin[]>(() => (aqui ? [aqui] : apps.length === 1 ? apps : []));
  return <>{areasDe(apps).map(g => (
    <section key={g.id} className="pa-grupo" aria-labelledby={`pa-ir-${g.id}`}>
      <h3 id={`pa-ir-${g.id}`} className={`pa-area__titulo${seRepite(g) ? " es-igual" : ""}`}>{g.texto}</h3>
      {g.apps.map(id => { const a = APPS[id], todas = abiertas.includes(id) || a.secciones.every(s => s.barra), c = cuentaApp(id, avisos, estados); return (
        <div key={id} className="pa-destino" data-pa-destino={id}>
          <button type="button" className="pa-destino__app" aria-current={aqui === id ? "true" : undefined} onClick={() => ir({ app: id, area: null })}>
            <a.Icono aria-hidden size={20} /><strong>{a.texto}</strong><Contador {...c} /><ChevronRight size={18} aria-hidden />
          </button>
          <ul className="pa-fichas" id={`pa-sec-${id}`}>
            {a.secciones.filter(s => todas || s.barra).map(s => { const n = cuentaSeccion(id, s.id, avisos, estados); return (
              <li key={s.id}><button type="button" aria-current={aqui === id && seccion === s.id ? "page" : undefined} onClick={() => ir({ app: id, area: s.id })}><s.Icono aria-hidden size={17} />{s.texto}{n && <Contador {...n} />}</button></li>); })}
            {!todas && <li><button type="button" className="pa-fichas__mas" aria-expanded={false} aria-controls={`pa-sec-${id}`} aria-label={`Ver las ${a.secciones.length} secciones de ${a.texto}`} onClick={() => setAbiertas(v => [...v, id])}><ChevronDown aria-hidden size={17} />{a.secciones.length - a.secciones.filter(s => s.barra).length} más</button></li>}
          </ul>
        </div>); })}
    </section>
  ))}</>;
}

/** Sección de entrada de cada app cuando no se eligió otra */
function seccionInicial(app: AppAdmin, avisos: Avisos): string {
  if (app === "guild") return avisos.guild.solicitudes ? "solicitudes" : avisos.guild.entregas ? "entregas" : avisos.guild.retiros ? "retiros" : "solicitudes";
  return APPS[app].secciones[0].id;
}

function Cuerpo({ lugar, ir, avisos, resumen, estados, buscarPedido, setBuscarPedido, abrirEncargo, setAbrirEncargo }: {
  lugar: { app: AppAdmin; area: string }; ir: (l: Lugar) => void; avisos: Avisos; resumen: ResumenTienda; estados: Estados;
  buscarPedido: string; setBuscarPedido: (v: string) => void; abrirEncargo: number | null; setAbrirEncargo: (v: number | null) => void;
}) {
  const { app, area } = lugar;
  const a = (x: string) => () => ir({ app, area: x });
  if (app === "tienda") {
    switch (area) {
      case "hoy": return <Pendientes app="tienda" estados={estados} vacio="Todo al día: no hay pagos por revisar, pedidos o encargos pagados sin empezar, ni solicitudes sin precio." filas={pendientesDe("tienda", avisos, resumen, ir)} />;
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
      <Pendientes app="fest" estados={estados} vacio="Todo al día en el Fest: no hay pagos por revisar, ni tiendas esperando su Cashea, ni plazos vencidos." filas={pendientesDe("fest", avisos, resumen, ir)} />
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
  const [hoja, setHoja] = useState<IdHoja | null>(hojaDelHistorial);
  // Pedido a buscar al abrir Pedidos (desde un aviso, o el que se acaba de crear a mano)
  const [buscarPedido, setBuscarPedido] = useState(() => new URLSearchParams(window.location.search).get("orden") ?? "");
  const [avisosAbiertos, setAvisosAbiertos] = useState(false);
  // Abierto desde la notificación del teléfono (?aviso=id): se presenta ese aviso, y solo al verse queda leído
  const [avisoDelEnlace, setAvisoDelEnlace] = useState<number | null>(() => avisoDe(window.location.search));
  const cerrarAvisoDelEnlace = useCallback(() => setAvisoDelEnlace(null), []);
  // La dirección sin ?aviso la escribe el propio panel: no vuelve a montar la sección
  const avisoPresentado = useCallback(() => { quitarAvisoDeLaDireccion(); escrita.current = new URLSearchParams(window.location.search).toString(); }, []);
  const [abrirEncargo, setAbrirEncargo] = useState<number | null>(null);
  // Cambia de lugar si la dirección cambia sin recargar (al tocar un aviso de la campanita)
  const [vuelta, setVuelta] = useState(0);
  const primera = useRef(true);
  // Lo que escribió el propio panel ya está puesto: no se vuelve a montar la sección por eso
  const escrita = useRef<string | null>(null);
  useEffect(() => {
    if (primera.current) { primera.current = false; return; }
    const q = new URLSearchParams(search);
    if (avisoDe(search) !== null) setAvisoDelEnlace(avisoDe(search));
    if (escrita.current === q.toString()) return;
    if (!q.get("tab") && !q.get("area") && !q.get("app") && !q.get("orden")) return;
    setLugarUrl(leerLugar(q));
    if (q.get("orden")) setBuscarPedido(q.get("orden")!);
    setVuelta(v => v + 1);
  }, [search]);
  const escribir = (l: Lugar, modo: "push" | "replace") => { escribirLugar(l, modo); escrita.current = new URLSearchParams(window.location.search).toString(); };
  const cuerpo = useRef<HTMLDivElement>(null);
  const cerrando = useRef(false);
  useEffect(() => {
    const alVolver = () => {
      cerrando.current = false;
      escrita.current = null;
      setLugarUrl(leerLugar(new URLSearchParams(window.location.search)));
      setHoja(hojaDelHistorial());
    };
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
  const { avisos, resumen, estados } = useAvisos(puede ? apps : []);

  // Dónde se está de verdad: una app que no puede gestionar lleva a la entrada; con una sola app, entra directo
  const app: AppAdmin | null = lugarUrl.app && apps.includes(lugarUrl.app) ? lugarUrl.app : apps.length === 1 ? apps[0] : null;
  const def = app ? APPS[app] : null;
  const area = app && def ? (def.secciones.some(s => s.id === lugarUrl.area) ? lugarUrl.area! : seccionInicial(app, avisos)) : null;
  useEffect(() => { if (puede) escribir({ app, area }, "replace"); }, [puede, app, area]);
  useEffect(() => { document.title = def ? `${def.texto} · Isekai World Admin` : "Isekai World · Admin"; }, [def]);

  // ── Hojas: a quién se le devuelve el foco al cerrarlas (el botón que las abrió, o el contenido si se eligió un sitio)
  const contenido = useRef<HTMLElement>(null);
  const foco = useRef<HTMLElement | "contenido" | null>(null);
  const cerrarHoja = () => {
    if (cerrando.current) return;
    if (!hojaDelHistorial()) { setHoja(null); return; }
    cerrando.current = true;
    window.history.back(); // el resto lo hace «popstate»
  };
  const abrirHoja = (h: IdHoja, origen: HTMLElement) => {
    if (hoja === h) { cerrarHoja(); return; }
    if (cerrando.current) return;
    foco.current = origen;
    window.history[hojaDelHistorial() ? "replaceState" : "pushState"]({ paHoja: h }, "", window.location.pathname + window.location.search);
    setHoja(h);
  };
  const habiaHoja = useRef(hoja);
  useEffect(() => {
    if (habiaHoja.current && !hoja) {
      const a = foco.current;
      const el = a instanceof HTMLElement && a.isConnected && a.getClientRects().length > 0 ? a : contenido.current;
      el?.focus({ preventScroll: true });
      foco.current = null;
    }
    habiaHoja.current = hoja;
  }, [hoja]);

  const ir = (l: Lugar) => {
    // La sección se resuelve antes de escribir la dirección: así queda un solo paso en el historial
    const destino = l.app && !l.area && apps.includes(l.app) ? { app: l.app, area: seccionInicial(l.app, avisos) } : l;
    const conHoja = hojaDelHistorial() !== null;
    if (conHoja && yaEstaEn(direccionDe(destino))) { cerrarHoja(); return; } // ya estás ahí: solo se cierra
    if (hoja) foco.current = "contenido";
    setLugarUrl(destino); setHoja(null);
    escribir(destino, conHoja ? "replace" : "push"); // la hoja no deja un paso muerto al volver atrás
    window.scrollTo({ top: 0 });
  };
  const varias = apps.length > 1;
  const alInicio = () => ir(varias ? { app: null, area: null } : { app: apps[0], area: null });
  const abrirAvisos = () => { if (hoja) cerrarHoja(); setAvisosAbiertos(true); };
  useEffect(() => {
    if (!avisosAbiertos) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAvisosAbiertos(false); };
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("keydown", esc); document.querySelector<HTMLElement>(".pa-campana")?.focus({ preventScroll: true }); };
  }, [avisosAbiertos]);
  // La sección en la que estás se ve siempre en la fila de secciones
  const fila = useRef<HTMLElement>(null);
  useEffect(() => {
    const f = fila.current, b = f?.querySelector<HTMLElement>("[aria-current=page]");
    if (f && b) f.scrollLeft = b.offsetLeft - (f.clientWidth - b.offsetWidth) / 2;
  }, [app, area, puede]);

  const seccion = def?.secciones.find(s => s.id === area);
  const total: Cuenta = { n: apps.reduce((n, x) => n + suma(avisos[x]), 0), estado: juntar(apps.map(x => estadoDe(x, estados))) };
  const enInicio = varias ? !app : Boolean(def && area === def.secciones[0].id);
  const datos = { apps, avisos, estados, ir };
  // Lo urgente del módulo que se resuelve en otra sección (en «Hoy» ya está la lista completa)
  const urgente = app && app !== "general" && area !== "hoy" ? pendientesDe(app, avisos, resumen, ir).filter(f => f.n > 0 && f.area !== area) : [];
  const enSeccion = (s: Seccion) => {
    const c = app ? cuentaSeccion(app, s.id, avisos, estados) : null;
    return (
      <button key={s.id} type="button" aria-current={area === s.id ? "page" : undefined} onClick={() => ir({ app, area: s.id })}>
        <s.Icono aria-hidden size={18} /><span>{s.texto}</span>{c && <Contador {...c} />}
      </button>
    );
  };

  return (
    <div className="eq pa">
      <div className="pa-viejo"><ModalConfirmar /></div>
      <header className="eq__bar" inert={hoja !== null}>
        <button type="button" className="eq__brand" onClick={() => (puede ? alInicio() : undefined)} aria-label="Admin Isekai: ir al inicio">
          {/* Variante blanca y transparente, solo para esta cabecera: el icono de la app y el favicon no cambian */}
          <img src="/icons/isekai-admin-blanco-192.png" alt="" className="pa__marca" />
          <span className="eq__marca pa__nombre">Admin <b>Isekai</b></span>
        </button>
        {puede && def && <p className="pa-ruta pa-solo-pc">{areaDe(app!) !== def.texto && <><span>{areaDe(app!)}</span><ChevronRight size={15} aria-hidden /></>}<span>{def.texto}</span><ChevronRight size={15} aria-hidden /><strong>{seccion?.texto}</strong></p>}
        <div className="eq__right">
          {puede && <BotonAvisos alAbrir={abrirAvisos} />}
          {puede && <span className="eq__user">{user?.email}</span>}
          {APP === "web" && <a className={`eq__link${puede ? " pa-solo-pc" : ""}`} href="/">Ver la web</a>}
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
      ) : (
        <>
          {app && def && (
            <div className="pa-donde pa-solo-tel" inert={hoja !== null}>
              <div className="pa-donde__area">
                {varias && <button type="button" className="pa-donde__volver" onClick={alInicio} aria-label="Volver al inicio"><ArrowLeft size={21} aria-hidden /></button>}
                <button type="button" className="pa-donde__elegir" aria-haspopup="dialog" aria-expanded={hoja === "areas"} onClick={e => abrirHoja("areas", e.currentTarget)}>
                  <def.Icono size={20} aria-hidden /><span>{areaDe(app) !== def.texto && <small>{areaDe(app)}</small>}<strong>{def.texto}</strong></span>
                  <span className="pa-donde__cambiar">{varias ? "Cambiar" : "Secciones"}<ChevronDown size={18} aria-hidden /></span>
                </button>
              </div>
              <nav className="pa-fila" aria-label={`Secciones de ${def.texto}`} ref={fila}>{def.secciones.map(enSeccion)}</nav>
            </div>
          )}
          <div className="pa-marco" inert={hoja !== null}>
            <nav className="pa-nav pa-solo-pc" aria-label="Navegación del panel">
              <button type="button" aria-current={varias && !app ? "page" : undefined} onClick={alInicio}><Home aria-hidden size={18} /><span>Inicio</span></button>
              <button type="button" aria-haspopup="dialog" aria-expanded={hoja === "pendientes"} onClick={e => abrirHoja("pendientes", e.currentTarget)}><ListChecks aria-hidden size={18} /><span>Pendientes</span><Contador {...total} /></button>
              {areasDe(apps).map(g => (
                <div key={g.id} className="pa-nav__area" role="group" aria-label={g.texto}>
                  {!seRepite(g) && <p>{g.texto}</p>}
                  {g.apps.map(id => { const a = APPS[id], suya = id === app; return (
                    <div key={id} className={suya ? "pa-nav__modulo is-on" : "pa-nav__modulo"}>
                      <button type="button" className="pa-nav__app" aria-current={suya ? "true" : undefined} aria-expanded={suya} onClick={() => ir({ app: id, area: null })}><a.Icono aria-hidden size={18} /><span>{a.texto}</span>{!suya && <Contador {...cuentaApp(id, avisos, estados)} />}</button>
                      {suya && <div className="pa-nav__secciones">{a.secciones.map(enSeccion)}</div>}
                    </div>); })}
                </div>
              ))}
            </nav>
            <main className={app ? "pa__main pa-contenido" : "pa__main pa-contenido pa-entrada"} ref={contenido} tabIndex={-1}>
              {!app || !def || !area ? <div className="pa__cuerpo" key={vuelta}><Entrada {...datos} resumen={resumen} total={total} abrirPendientes={o => abrirHoja("pendientes", o)} /></div> : (
                <>
                  <h1 className="pa-oculto">{def.texto}: {seccion?.texto}</h1>
                  {app !== "general" && area !== "hoy" && (urgente.length > 0 || estadoDe(app, estados) !== "ok") && (
                    <aside className="pa-urgente" aria-label={`También espera en ${def.texto}`}>
                      {urgente.length > 0 && <><p>También espera en {def.texto}</p><ul className="pa-fichas">{urgente.map(f => <li key={f.titulo}><button type="button" onClick={f.ir}><b>{f.n > 99 ? "99+" : f.n}</b>{f.titulo}</button></li>)}</ul></>}
                      <NotaEstado app={app} estados={estados} />
                    </aside>
                  )}
                  <div className="pa__cuerpo" ref={cuerpo} key={`${vuelta}-${app}-${area}`}>
                    <Cuerpo lugar={{ app, area }} ir={ir} avisos={avisos} resumen={resumen} estados={estados} buscarPedido={buscarPedido} setBuscarPedido={setBuscarPedido} abrirEncargo={abrirEncargo} setAbrirEncargo={setAbrirEncargo} />
                  </div>
                </>
              )}
            </main>
          </div>
          {hoja === "areas" && <Hoja key="areas" titulo={varias ? "Áreas" : "Secciones"} alCerrar={cerrarHoja}><HojaAreas {...datos} aqui={app} seccion={area} /></Hoja>}
          {hoja === "pendientes" && <Hoja key="pendientes" titulo="Pendientes" lead={titularDe(total)} alCerrar={cerrarHoja}><HojaPendientes {...datos} resumen={resumen} aqui={app} /></Hoja>}
          {hoja === "mas" && (
            <Hoja key="mas" titulo="Más" lead={user?.email} alCerrar={cerrarHoja}>
              <ul className="pa-lista">
                <li><button type="button" onClick={abrirAvisos}><Bell size={20} aria-hidden /><span>Avisos del panel</span><ChevronRight size={18} aria-hidden /></button></li>
                {apps.includes("general") && APPS.general.secciones.map(s => <li key={s.id}><button type="button" aria-current={app === "general" && area === s.id ? "page" : undefined} onClick={() => ir({ app: "general", area: s.id })}><s.Icono size={20} aria-hidden /><span>{s.texto}</span><ChevronRight size={18} aria-hidden /></button></li>)}
                {APP === "web" && <li><a href="/"><ExternalLink size={20} aria-hidden /><span>Ver la web</span></a></li>}
                <li><button type="button" onClick={() => logout()}><LogOut size={20} aria-hidden /><span>Salir</span></button></li>
              </ul>
            </Hoja>
          )}
          <BarraInferior botones={[
            { id: "inicio", texto: "Inicio", Icono: Home, aqui: !hoja && enInicio, alTocar: alInicio },
            { id: "areas", texto: "Áreas", Icono: LayoutGrid, aqui: !hoja && !enInicio, abierta: hoja === "areas", alTocar: o => abrirHoja("areas", o) },
            { id: "pendientes", texto: "Pendientes", Icono: ListChecks, cuenta: total, abierta: hoja === "pendientes", alTocar: o => abrirHoja("pendientes", o) },
            { id: "mas", texto: "Más", Icono: Menu, abierta: hoja === "mas", alTocar: o => abrirHoja("mas", o) },
          ]} />
        </>
      )}
      {avisosAbiertos && <div className="pa-viejo"><NotificationsDrawer open={avisosAbiertos} onClose={() => setAvisosAbiertos(false)} /></div>}
      {puede && avisoDelEnlace !== null && <div className="pa-viejo"><AvisoDelEnlace key={avisoDelEnlace} id={avisoDelEnlace} onCerrar={cerrarAvisoDelEnlace} onPresentado={avisoPresentado} /></div>}
    </div>
  );
}
