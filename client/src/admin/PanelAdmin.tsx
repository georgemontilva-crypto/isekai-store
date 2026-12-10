import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearch } from "wouter";
import { ChevronRight, FileText, Globe, LayoutGrid, LogOut, Menu, Package, Settings, ShoppingBag, Sparkles, Ticket, Users, X } from "lucide-react";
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
 * Se rehace por partes. Lo que falta abre todavía la pantalla del panel
 * anterior, y se va quitando de POR_REHACER a medida que queda lista.
 */
type Area = "inicio" | "pedidos" | "tienda" | "cotizaciones" | "fest" | "guild" | "comunidad" | "web" | "ajustes";
const AREAS: { id: Area; texto: string; Icono: typeof LayoutGrid; barra?: true }[] = [
  { id: "inicio", texto: "Inicio", Icono: LayoutGrid, barra: true },
  { id: "pedidos", texto: "Pedidos", Icono: ShoppingBag, barra: true },
  { id: "tienda", texto: "Tienda", Icono: Package },
  { id: "cotizaciones", texto: "Cotizaciones", Icono: FileText },
  { id: "fest", texto: "World Fest", Icono: Ticket, barra: true },
  { id: "guild", texto: "Cosplay Guild", Icono: Sparkles, barra: true },
  { id: "comunidad", texto: "Comunidad", Icono: Users },
  { id: "web", texto: "Web", Icono: Globe },
  { id: "ajustes", texto: "Ajustes", Icono: Settings },
];
const esArea = (v: string | null): v is Area => AREAS.some(a => a.id === v);
/** Los avisos y correos viejos enlazan con ?tab=…: se traduce al área nueva */
function areaDeUrl(q: URLSearchParams): Area {
  const a = q.get("area");
  if (esArea(a)) return a;
  const t = q.get("tab");
  return t === "orders" || t === "payments" ? "pedidos" : t === "products" || t === "categories" ? "tienda" : t === "quotes" ? "cotizaciones"
    : t === "stands" || t === "patrocinantes" ? "fest" : t === "cosplay" ? "guild" : t === "feedback" ? "comunidad" : "inicio";
}

/** Secciones que todavía abren en el panel anterior. «tel» es su nombre en el panel de teléfono (si existía allí) */
type Vieja = { texto: string; detalle: string; pc: string; tel?: string; href?: string };
const POR_REHACER: Partial<Record<Area, Vieja[]>> = {
  pedidos: [{ texto: "Crear un pedido a mano", detalle: "Para ventas por WhatsApp o en persona", pc: "orders", tel: "newOrder" }],
  tienda: [
    { texto: "Imágenes y video", detalle: "Lo que se ve en la portada y las vitrinas", pc: "media", tel: "media" },
    { texto: "Tarjetas de regalo", detalle: "Crear y consultar tarjetas", pc: "giftcards", tel: "giftcards" },
  ],
  comunidad: [
    { texto: "Usuarios", detalle: "Las cuentas registradas", pc: "users", tel: "users" },
    { texto: "Suscriptores", detalle: "Quienes dejaron su correo", pc: "subscribers", tel: "subscribers" },
    { texto: "Campañas", detalle: "Correos a clientes y suscriptores", pc: "campanas", tel: "campanas" },
  ],
  web: [
    { texto: "Blog", detalle: "Artículos y comentarios", pc: "blog", tel: "blog" },
    { texto: "Preguntas frecuentes", detalle: "Lo que responde la página de ayuda", pc: "faq", tel: "faq" },
    { texto: "Popups", detalle: "Avisos emergentes de la tienda", pc: "popups" },
    { texto: "LinkBio", detalle: "Los enlaces de la bio de Instagram", pc: "linkbio" },
  ],
  ajustes: [
    { texto: "Configuración", detalle: "Tasa del día, datos de la tienda, portada y redes", pc: "settings" },
    { texto: "Pagos y finanzas", detalle: "Movimientos y resumen de lo cobrado", pc: "payments", tel: "finanzas" },
  ],
};

function enlaceViejo(v: Vieja, telefono: boolean) {
  if (v.href) return v.href;
  return telefono && v.tel ? `/admin?clasico=1&tab=${v.tel}` : `/admin?clasico=1&tab=${v.pc}${telefono ? "&pc=1" : ""}`;
}

function PorRehacer({ area, telefono }: { area: Area; telefono: boolean }) {
  const filas = POR_REHACER[area];
  if (!filas?.length) return null;
  return (
    <Panel title={area === "pedidos" ? "Más de pedidos" : area === "tienda" ? "Más de la tienda" : area === "fest" ? "Más del World Fest" : "Secciones"} lead="Estas pantallas todavía son del panel anterior: se abren en su diseño viejo.">
      <ul className="rows">
        {filas.map(f => (
          <li key={f.texto}>
            <Link href={enlaceViejo(f, telefono)} className="rows__open">
              <span className="rows__main"><strong>{f.texto}</strong><small>{f.detalle}</small></span>
              <ChevronRight size={18} className="rows__side" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Hoy en Caracas, AAAA-MM-DD */
const hoyCaracas = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
const dinero = (n: number) => "$" + (Number(n) || 0).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** La tasa en bolívares con la que se cobran Pago Móvil y transferencias: se cambia aquí todos los días */
function TasaDelDia() {
  const utils = trpc.useUtils();
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const actual = parseFloat(ajustes?.["bs_rate"] ?? "");
  const cuando = ajustes?.["bs_rate_updated"] ? new Date(ajustes["bs_rate_updated"]) : null;
  const deHoy = cuando ? new Date(cuando.getTime() - 4 * 3600_000).toISOString().slice(0, 10) === hoyCaracas() : false;
  const [valor, setValor] = useState("");
  const guardar = trpc.settings.upsert.useMutation();
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const n = parseFloat(valor.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { toast.error("Escribe la tasa: por ejemplo 245,80"); return; }
    if (Number.isFinite(actual) && actual > 0 && (n > actual * 1.5 || n < actual * 0.5) && !window.confirm(`La tasa cambia mucho: de Bs ${actual.toLocaleString("es-VE")} a Bs ${n.toLocaleString("es-VE")}. ¿Es correcta?`)) return;
    try {
      await guardar.mutateAsync({ key: "bs_rate", value: String(n) });
      await guardar.mutateAsync({ key: "bs_rate_updated", value: new Date().toISOString() });
      void utils.settings.getAll.invalidate(); setValor("");
      toast.success(`Tasa del día: Bs ${n.toLocaleString("es-VE", { minimumFractionDigits: 2 })} por dólar`);
    } catch (err: any) { toast.error(err?.message ?? "No se pudo guardar"); }
  };
  return (
    <Panel title="Tasa del día" lead="Con esta tasa se calculan los precios en bolívares de Pago Móvil y transferencias.">
      <div className="pa-tasa">
        <p className="pa-tasa__valor">{Number.isFinite(actual) && actual > 0 ? <>Bs {actual.toLocaleString("es-VE", { minimumFractionDigits: 2 })} <small>por dólar</small></> : <small>Sin tasa</small>}</p>
        <p className={deHoy ? "pa-tenue" : "pa-aviso-oro"}>{cuando ? `${deHoy ? "Actualizada hoy" : "No se ha actualizado hoy"} · ${cuando.toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" })}` : "Nunca se ha guardado"}</p>
      </div>
      <form className="form form--inline" onSubmit={enviar}>
        <label className="field"><span className="field__label">Nueva tasa (Bs por dólar)</span>
          <input value={valor} onChange={e => setValor(e.target.value)} inputMode="decimal" placeholder={Number.isFinite(actual) ? String(actual).replace(".", ",") : "245,80"} /></label>
        <button className="btn" type="submit" disabled={guardar.isPending || !valor.trim()}>{guardar.isPending ? "Guardando…" : "Guardar tasa"}</button>
      </form>
    </Panel>
  );
}

/** Ventas de la tienda: este mes contra el anterior (dinero recibido, sin kits) */
function Ventas() {
  const meses = trpc.finance.porMes.useQuery({ meses: 1 });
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
  const nada = !porRevisar && !(pedidos.data ?? 0) && !solicitudes && !sugerencias;
  const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
  const Fila = ({ a, titulo, detalle }: { a: Area; titulo: string; detalle: string }) => (
    <li><button type="button" className="rows__open" onClick={() => ir(a)}>
      <span className="rows__main"><strong>{titulo}</strong><small>{detalle}</small></span><ChevronRight size={18} className="rows__side" aria-hidden="true" /></button></li>
  );
  return (
    <>
      <Panel title="Lo que espera por ti">
        {resumen.isLoading ? <p className="empty">Cargando…</p> : nada ? <p className="empty">Todo al día: no hay pagos por revisar, pedidos pagados sin empezar, asuntos del Guild ni sugerencias sin leer.</p> : (
          <ul className="rows">
            {porRevisar > 0 && <Fila a="pedidos" titulo={plural(porRevisar, "pago por revisar", "pagos por revisar")} detalle="Comprobantes y abonos que enviaron los clientes: apruébalos o recházalos" />}
            {(pedidos.data ?? 0) > 0 && <Fila a="pedidos" titulo={plural(pedidos.data ?? 0, "pedido pagado por preparar", "pedidos pagados por preparar")} detalle="Ya pagados, todavía sin empezar a preparar" />}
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
  const busqueda = new URLSearchParams(useSearch());
  const [area, setArea] = useState<Area>(() => areaDeUrl(busqueda));
  const [mas, setMas] = useState(false);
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
    pedidos: (resumen.data?.pagos ?? 0) + (resumen.data?.empezar ?? 0), guild: guild.total, comunidad: sugerencias,
  }), [resumen.data, guild.total, sugerencias]);
  const ir = useCallback((a: Area) => {
    setArea(a); setMas(false);
    const q = new URLSearchParams(window.location.search);
    q.delete("tab"); q.delete("orden");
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
      <header className="eq__bar">
        <button type="button" className="eq__brand" onClick={() => ir("inicio")} aria-label="Inicio del panel">
          <img src="/icons/isekai-admin-192.png" alt="" className="pa__marca" />
        </button>
        <span className="eq__title">{esAdmin ? actual.texto : "Panel"}</span>
        <div className="eq__right">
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
            <div className="pa__cuerpo" ref={cuerpo}>
              {area === "inicio" && <Inicio ir={ir} />}
              {area === "pedidos" && <Pedidos buscar={busqueda.get("orden") ?? ""} />}
              {area === "tienda" && <Tienda />}
              {area === "cotizaciones" && <Cotizaciones verPedidos={() => ir("pedidos")} />}
              {area === "fest" && <><Fest /><HerramientasFest /></>}
              {area === "guild" && <Guild />}
              {area === "comunidad" && <Sugerencias />}
              {area !== "inicio" && <PorRehacer area={area} telefono={typeof window !== "undefined" && window.innerWidth < 768} />}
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
