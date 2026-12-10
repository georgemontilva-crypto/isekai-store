import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearch } from "wouter";
import { Bell, ChevronRight, FileText, Globe, LayoutGrid, LogOut, Menu, Package, Settings, ShoppingBag, Sparkles, Ticket, Users, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { openLoginModal } from "@/const";
import { APP } from "@/lib/appActual";
import { Panel } from "./ui";
import Pedidos from "./Pedidos";
import Tienda from "./Tienda";
import Cotizaciones from "./Cotizaciones";
import Fest from "./Fest";
import Guild, { usePendientesGuild } from "./Guild";
import Sugerencias, { useSugerenciasNuevas } from "./Sugerencias";
import TarjetaRuedaPrensa from "@/components/admin/TarjetaRuedaPrensa";
import TarjetaDemoLevelPass from "@/components/admin/TarjetaDemoLevelPass";
import ActivarNotificaciones from "@/components/admin/ActivarNotificaciones";
import TasaDelDia from "./TasaDelDia";
import NotificationsDrawer from "@/components/NotificationsDrawer";
import { Configuracion } from "./Ajustes";
import { Finanzas } from "./Finanzas";
import { Usuarios, Suscriptores } from "./Comunidad";
import CampanasSection from "@/components/admin/CampanasSection";
import { ModalConfirmar } from "@/components/admin/ui";
import MediaLibrary from "@/components/admin/MediaLibrary";
import GiftCardsSection from "@/components/admin/GiftCardsSection";
import PedidoManual from "./PedidoManual";
import { Blog, LinkBioAdmin, Popups, PreguntasFrecuentes } from "./Web";
import "@fontsource-variable/saira/wdth.css";
import "@/styles/equipo.css";
import "@/styles/panel.css";

/**
 * Panel de administración, rehecho desde cero con el esqueleto del panel de
 * Arena Panter: barra arriba, pestañas de página y paneles. El mismo código
 * sirve en teléfono y en PC.
 *
 * Navegación: menú lateral en la computadora; en el teléfono, barra abajo
 * con lo de todos los días y «Más» con el resto. El área va en la dirección
 * (?area=…): recargar o volver atrás no te saca de donde estabas.
 *
 * Es el único panel: el anterior (de computadora y de teléfono) se retiró
 * cuando todas sus pantallas quedaron rehechas aquí.
 */
type Area = "inicio" | "pedidos" | "tienda" | "cotizaciones" | "fest" | "guild" | "comunidad" | "web" | "ajustes";
const AREAS: { id: Area; texto: string; Icono: typeof LayoutGrid; barra?: true }[] = [
  { id: "inicio", texto: "Inicio", Icono: LayoutGrid, barra: true },
  { id: "pedidos", texto: "Pedidos", Icono: ShoppingBag, barra: true },
  { id: "tienda", texto: "Tienda", Icono: Package },
  { id: "cotizaciones", texto: "Encargos", Icono: FileText },
  { id: "fest", texto: "World Fest", Icono: Ticket, barra: true },
  { id: "guild", texto: "Cosplay Guild", Icono: Sparkles, barra: true },
  { id: "comunidad", texto: "Comunidad", Icono: Users },
  { id: "web", texto: "Web", Icono: Globe },
  { id: "ajustes", texto: "Ajustes", Icono: Settings },
];
const esArea = (v: string | null): v is Area => AREAS.some(a => a.id === v);
/** Los avisos, correos y enlaces viejos usan ?tab=… del panel anterior: cada uno con su área y su pestaña nuevas */
const TAB_VIEJA: Record<string, [Area, string?]> = {
  dashboard: ["inicio"], orders: ["pedidos"], payments: ["pedidos"], products: ["tienda", "productos"], categories: ["tienda", "colecciones"],
  media: ["tienda", "imagenes"], giftcards: ["tienda", "regalos"], quotes: ["cotizaciones"], stands: ["fest"], patrocinantes: ["fest"], boleteria: ["fest"],
  cosplay: ["guild"], feedback: ["comunidad", "sugerencias"], users: ["comunidad", "usuarios"], subscribers: ["comunidad", "suscriptores"],
  campanas: ["comunidad", "campanas"], blog: ["web", "blog"], faq: ["web", "faq"], popups: ["web", "popups"], linkbio: ["web", "linkbio"],
  settings: ["ajustes", "config"], finanzas: ["ajustes", "finanzas"],
};
function areaDeUrl(q: URLSearchParams): Area {
  const a = q.get("area");
  if (esArea(a)) return a;
  return TAB_VIEJA[q.get("tab") ?? ""]?.[0] ?? "inicio";
}
/** Pasa una dirección vieja (?tab=…) a la nueva (?area=…&parte=…) sin recargar */
function normalizarUrl() {
  const q = new URLSearchParams(window.location.search);
  const t = q.get("tab");
  if (!t || !TAB_VIEJA[t]) return;
  const [area, parte] = TAB_VIEJA[t];
  q.delete("tab");
  if (area !== "inicio") q.set("area", area);
  if (parte) q.set("parte", parte);
  window.history.replaceState(null, "", `/admin${q.toString() ? `?${q}` : ""}`);
}


const hoyCaracas = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
const dinero = (n: number) => "$" + (Number(n) || 0).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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

/** Pestañas dentro de un área, recordadas en la dirección (?parte=…) */
function SubAreas({ id, partes }: { id: string; partes: [string, string, React.ReactNode][] }) {
  const leer = () => { const v = new URLSearchParams(window.location.search).get("parte"); return partes.some(p => p[0] === v) ? v! : partes[0][0]; };
  const [parte, setParte] = useState(leer);
  useEffect(() => { const f = () => setParte(leer()); window.addEventListener("popstate", f); return () => window.removeEventListener("popstate", f); }); // eslint-disable-line react-hooks/exhaustive-deps
  const elegir = (v: string) => {
    setParte(v);
    const q = new URLSearchParams(window.location.search); q.set("parte", v);
    window.history.replaceState(null, "", `/admin?${q}`);
  };
  return (
    <>
      <div className="tabs" role="tablist" aria-label={`Partes de ${id}`}>
        {partes.map(([v, t]) => <button key={v} type="button" role="tab" aria-selected={parte === v} className={parte === v ? "is-active" : undefined} onClick={() => elegir(v)}>{t}</button>)}
      </div>
      {partes.find(p => p[0] === parte)?.[2]}
    </>
  );
}

/** Ventas de la tienda: este mes contra el anterior (dinero recibido, sin kits) */
function Ventas() {
  const meses = trpc.finance.porMes.useQuery({ meses: 1 }, { refetchOnMount: "always" });
  const top = trpc.admin.metrics.useQuery();
  const filas = (meses.data ?? []) as { mes: string; pedidos: number; ingresos: number }[];
  const hoy = hoyCaracas().slice(0, 7);
  const f = new Date(); f.setMonth(f.getMonth() - 1);
  const anterior = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}`;
  const este = filas.find(x => x.mes === hoy) ?? { ingresos: 0, pedidos: 0 };
  const antes = filas.find(x => x.mes === anterior) ?? { ingresos: 0, pedidos: 0 };
  const cambio = antes.ingresos > 0 ? Math.round(((este.ingresos - antes.ingresos) / antes.ingresos) * 100) : null;
  const masVendidos = ((top.data?.topProducts ?? []) as { productName: string; totalSold: number }[]).slice(0, 3);
  const nombreMes = new Date().toLocaleDateString("es-VE", { month: "long" });
  return (
    <Panel title="Ventas de la tienda" lead={`Dinero recibido en ${nombreMes}, sin contar los kits de cosplayer.`}>
      {meses.isLoading ? <p className="empty">Cargando…</p> : (
        <dl className="stats">
          <div><dt>Este mes</dt><dd>{dinero(este.ingresos)}</dd><small>{cambio === null ? "Sin ventas el mes pasado" : `${cambio >= 0 ? "+" : ""}${cambio}% que el mes pasado`}</small></div>
          <div><dt>Pedidos hechos este mes</dt><dd>{este.pedidos}</dd><small>Pagados o no · {antes.pedidos} el mes pasado</small></div>
          <div><dt>Mes pasado</dt><dd>{dinero(antes.ingresos)}</dd></div>
        </dl>
      )}
      {masVendidos.length > 0 && (
        <>
          <h3 className="ped__sub">Lo más vendido</h3>
          <ol className="pa-top">{masVendidos.map(p => <li key={p.productName}><span>{p.productName}</span><strong>{Number(p.totalSold)}</strong></li>)}</ol>
        </>
      )}
    </Panel>
  );
}

function Inicio({ ir }: { ir: (a: Area) => void }) {
  const resumen = trpc.orders.resumenPendientes.useQuery(undefined, { refetchInterval: 30_000 });
  const pedidos = { data: resumen.data?.empezar };
  const guild = usePendientesGuild(true);
  const sugerencias = useSugerenciasNuevas(true);
  const porRevisar = resumen.data?.pagos ?? 0;
  const solicitudes = guild.total;
  const encargos = resumen.data?.encargos ?? 0;
  const nada = !porRevisar && !(pedidos.data ?? 0) && !encargos && !solicitudes && !sugerencias;
  const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
  const Fila = ({ a, titulo, detalle }: { a: Area; titulo: string; detalle: string }) => (
    <li><button type="button" className="rows__open" onClick={() => ir(a)}>
      <span className="rows__main"><strong>{titulo}</strong><small>{detalle}</small></span><ChevronRight size={18} className="rows__side" aria-hidden="true" /></button></li>
  );
  return (
    <>
      <Panel title="Lo que espera por ti">
        {resumen.isLoading ? <p className="empty">Cargando…</p> : nada ? <p className="empty">Todo al día: no hay pagos por revisar, pedidos o encargos pagados sin empezar, asuntos del Guild ni sugerencias sin leer.</p> : (
          <ul className="rows">
            {porRevisar > 0 && <Fila a="pedidos" titulo={plural(porRevisar, "pago por revisar", "pagos por revisar")} detalle="Comprobantes y abonos que enviaron los clientes: apruébalos o recházalos" />}
            {(pedidos.data ?? 0) > 0 && <Fila a="pedidos" titulo={plural(pedidos.data ?? 0, "pedido pagado por preparar", "pedidos pagados por preparar")} detalle="Ya pagados, todavía sin empezar a preparar" />}
            {encargos > 0 && <Fila a="cotizaciones" titulo={plural(encargos, "encargo por producir", "encargos por producir")} detalle="Ya pagaron la inicial: mándalos a producción" />}
            {solicitudes > 0 && <Fila a="guild" titulo={plural(solicitudes, "asunto del Cosplay Guild", "asuntos del Cosplay Guild")} detalle={[guild.solicitudes && `${guild.solicitudes} solicitudes`, guild.entregas && `${guild.entregas} entregas`, guild.retiros && `${guild.retiros} retiros`].filter(Boolean).join(" · ")} />}
            {sugerencias > 0 && <Fila a="comunidad" titulo={plural(sugerencias, "sugerencia sin leer", "sugerencias sin leer")} detalle="Lo que escribieron en el buzón de mejoras" />}
          </ul>
        )}
      </Panel>
      <div className="pa-dos">
        <TasaDelDia />
        <Ventas />
      </div>
      <Panel title="Avisos en este dispositivo" lead="Recibe un aviso en el teléfono o la computadora cuando llegue un pedido o un pago.">
        <div className="pa-viejo"><ActivarNotificaciones /></div>
      </Panel>
    </>
  );
}

/** Lo que vivía solo en el Dashboard anterior y es del Fest */
function HerramientasFest() {
  return (
    <Panel title="Herramientas del Fest" lead="La invitación de la rueda de negocios y la demo del Level Pass para presentaciones.">
      <div className="pa-dos pa-viejo">
        <TarjetaRuedaPrensa />
        <TarjetaDemoLevelPass />
      </div>
    </Panel>
  );
}

export default function PanelAdmin() {
  const { user, isAuthenticated, loading, logout } = useAuth();
  const search = useSearch();
  const busqueda = new URLSearchParams(search);
  const [area, setArea] = useState<Area>(() => { const a = areaDeUrl(busqueda); normalizarUrl(); return a; });
  const [mas, setMas] = useState(false);
  // Pedido a buscar al abrir Pedidos (desde un aviso, o el que se acaba de crear a mano)
  const [buscarPedido, setBuscarPedido] = useState(() => busqueda.get("orden") ?? "");
  const [avisosAbiertos, setAvisosAbiertos] = useState(false);
  // Cambia de lugar si la dirección cambia sin recargar (al tocar un aviso de la campanita)
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    const q = new URLSearchParams(search);
    if (!q.get("tab") && !q.get("area")) return;
    normalizarUrl();
    setArea(areaDeUrl(q));
    if (q.get("orden")) setBuscarPedido(q.get("orden")!);
    setVuelta(v => v + 1);
  }, [search]);
  const cuerpo = useRef<HTMLDivElement>(null);
  useEffect(() => { document.title = "Isekai World · Admin"; }, []);
  // Atrás y adelante del navegador cambian de área
  useEffect(() => {
    const alVolver = () => setArea(areaDeUrl(new URLSearchParams(window.location.search)));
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
  }, []);
  const esAdmin = isAuthenticated && user?.role === "admin";
  // La misma cuenta que la bandeja «Por atender»
  const resumen = trpc.orders.resumenPendientes.useQuery(undefined, { enabled: esAdmin, refetchInterval: 30_000 });
  const guild = usePendientesGuild(esAdmin);
  const sugerencias = useSugerenciasNuevas(esAdmin);
  const avisos = useMemo<Partial<Record<Area, number>>>(() => ({
    pedidos: (resumen.data?.pagos ?? 0) + (resumen.data?.empezar ?? 0), cotizaciones: resumen.data?.encargos ?? 0, guild: guild.total, comunidad: sugerencias,
  }), [resumen.data, guild.total, sugerencias]);
  const ir = useCallback((a: Area) => {
    setArea(a); setMas(false);
    const q = new URLSearchParams(window.location.search);
    q.delete("tab"); q.delete("orden"); q.delete("parte");
    if (a === "inicio") q.delete("area"); else q.set("area", a);
    const url = `/admin${q.toString() ? `?${q}` : ""}`;
    if (url !== window.location.pathname + window.location.search) window.history.pushState(null, "", url);
    window.scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    if (!mas) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMas(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [mas]);
  const actual = AREAS.find(a => a.id === area)!;
  const fueraDeBarra = AREAS.filter(a => !a.barra).reduce((n, a) => n + (avisos[a.id] ?? 0), 0);
  const Numero = ({ n }: { n?: number }) => (n ? <span className="pa-nav__n">{n > 99 ? "99+" : n}</span> : null);

  return (
    <div className="eq pa">
      <div className="pa-viejo"><ModalConfirmar /></div>
      <header className="eq__bar">
        <button type="button" className="eq__brand" onClick={() => ir("inicio")} aria-label="Inicio del panel">
          <img src="/icons/isekai-admin-192.png" alt="" className="pa__marca" />
        </button>
        <span className="eq__title">{esAdmin ? actual.texto : "Panel"}</span>
        <div className="eq__right">
          {esAdmin && <BotonAvisos alAbrir={() => setAvisosAbiertos(true)} />}
          {esAdmin && <span className="eq__user">{user?.email}</span>}
          {APP === "web" && <a className="eq__link" href="/">Ver la web</a>}
          {isAuthenticated && <button className="eq__link pa-solo-pc" type="button" onClick={() => logout()}>Salir</button>}
        </div>
      </header>
      {loading ? <main className="eq__main pa__main"><p className="empty">Cargando…</p></main> : !esAdmin ? (
        <main className="eq__main pa__main">
          <Panel title="Solo para administradores" lead={isAuthenticated ? `Entraste como ${user?.email}, que no es una cuenta de administrador.` : "Entra con tu cuenta de administrador para ver el panel."}>
            {isAuthenticated ? <button className="btn" type="button" onClick={() => logout()}>Salir y usar otra cuenta</button>
              : <button className="btn" type="button" onClick={() => openLoginModal()}>Entrar</button>}
          </Panel>
        </main>
      ) : (
        <div className="pa-marco">
          <nav className="pa-nav pa-solo-pc" aria-label="Partes del panel">
            {AREAS.map(a => (
              <button key={a.id} type="button" aria-current={area === a.id ? "page" : undefined} onClick={() => ir(a.id)}>
                <a.Icono aria-hidden size={19} /><span>{a.texto}</span><Numero n={avisos[a.id]} />
              </button>
            ))}
          </nav>
          <main className="pa__main pa-contenido">
            <div className="pa__cuerpo" ref={cuerpo} key={vuelta}>
              {area === "inicio" && <Inicio ir={ir} />}
              {area === "pedidos" && <><PedidoManual alCrear={n => setBuscarPedido(n)} /><Pedidos key={buscarPedido} buscar={buscarPedido} /></>}
              {area === "tienda" && <Tienda extras={[
                { id: "imagenes", texto: "Imágenes y video", nodo: <Panel title="Imágenes y video" lead="Las imágenes y videos de la portada, las vitrinas, el Guild, la invitación y demás secciones de la web."><div className="pa-viejo"><MediaLibrary onGoToTab={t => ir(t === "products" || t === "categories" ? "tienda" : t === "blog" || t === "popups" || t === "faq" || t === "linkbio" ? "web" : t === "cosplay" ? "guild" : "ajustes")} /></div></Panel> },
                { id: "regalos", texto: "Tarjetas de regalo", nodo: <Panel title="Tarjetas de regalo" lead="Crea tarjetas con saldo para regalar o compensar a un cliente."><div className="pa-viejo"><GiftCardsSection /></div></Panel> },
              ]} />}
              {area === "cotizaciones" && <Cotizaciones verPedidos={() => ir("pedidos")} />}
              {area === "fest" && <><Fest /><HerramientasFest /></>}
              {area === "guild" && <Guild />}
              {area === "comunidad" && <SubAreas id="comunidad" partes={[["sugerencias", "Sugerencias", <Sugerencias key="s" />], ["usuarios", "Usuarios", <Usuarios key="u" />], ["suscriptores", "Suscriptores", <Suscriptores key="n" />], ["campanas", "Campañas", <Panel key="c" title="Campañas" lead="Correos a tus clientes y suscriptores. Envíate una prueba antes de mandarla a todos."><div className="pa-viejo"><CampanasSection /></div></Panel>]]} />}
              {area === "web" && <SubAreas id="web" partes={[["blog", "Blog", <Blog key="b" />], ["faq", "Preguntas frecuentes", <PreguntasFrecuentes key="f" />], ["popups", "Popups", <Popups key="p" />], ["linkbio", "LinkBio", <LinkBioAdmin key="l" />]]} />}
              {area === "ajustes" && <SubAreas id="ajustes" partes={[["finanzas", "Pagos y finanzas", <Finanzas key="f" verPedidos={() => ir("pedidos")} />], ["config", "Configuración", <Configuracion key="c" />]]} />}
            </div>
          </main>
          <nav className="pa-barra pa-solo-tel" aria-label="Partes del panel">
            {AREAS.filter(a => a.barra).map(a => (
              <button key={a.id} type="button" aria-current={area === a.id ? "page" : undefined} onClick={() => ir(a.id)}>
                <span className="pa-barra__ico"><a.Icono aria-hidden size={21} /><Numero n={avisos[a.id]} /></span>{a.id === "guild" ? "Guild" : a.id === "fest" ? "Fest" : a.texto}
              </button>
            ))}
            <button type="button" aria-expanded={mas} aria-haspopup="dialog" onClick={() => setMas(true)} aria-current={!actual.barra ? "page" : undefined}>
              <span className="pa-barra__ico"><Menu aria-hidden size={21} /><Numero n={fueraDeBarra} /></span>Más
            </button>
          </nav>
          {avisosAbiertos && <div className="pa-viejo"><NotificationsDrawer open={avisosAbiertos} onClose={() => setAvisosAbiertos(false)} /></div>}
          {mas && (
            <div className="pa-hoja" role="dialog" aria-modal="true" aria-label="Todas las partes del panel" onClick={e => { if (e.target === e.currentTarget) setMas(false); }}>
              <div className="pa-hoja__caja">
                <div className="pa-hoja__cabeza"><strong>Todo el panel</strong><button type="button" onClick={() => setMas(false)} aria-label="Cerrar" autoFocus><X size={22} aria-hidden /></button></div>
                <div className="pa-hoja__lista">
                  {AREAS.map(a => (
                    <button key={a.id} type="button" aria-current={area === a.id ? "page" : undefined} onClick={() => ir(a.id)}>
                      <a.Icono aria-hidden size={22} /><span>{a.texto}</span><Numero n={avisos[a.id]} />
                    </button>
                  ))}
                </div>
                <button type="button" className="pa-hoja__salir" onClick={() => logout()}><LogOut size={18} aria-hidden /> Salir ({user?.email})</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
