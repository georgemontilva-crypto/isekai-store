import { COMPRAR_BOLETOS, MIS_BOLETOS, MOSTRAR_COMPRA_PUBLICA } from "@shared/boleteria";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRoute } from "wouter";
import { History, LayoutGrid, LogIn, Sparkles, Store, Swords, Ticket, Zap } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { openLoginModal } from "@/const";
import { useBoletoSocket } from "@/hooks/useBoletoSocket";
import { Cargando, Vacio } from "@/components/portal";
import BoletosPass, { QRCompleto } from "@/components/pass/BoletosPass";
import { AnuncioAscenso, HistorialPase, InicioPase, MisionesPase } from "@/components/pass/PasePass";
import { ListaMarcas, PerfilMarca, type Marca } from "@/components/pass/MarcasPass";
import { fechaEvento, rangoDeXp, siguienteDeXp, type Boleto, type EstadoPase, type Mision, type SeccionPass } from "@/components/pass/comun";

/**
 * App del Level Pass (pass.isekaiworld.co): lo de quien compró boletos para
 * el Isekai World Fest.
 *
 *   · Inicio: el rango del pase elegido, cuánto falta, próximas misiones.
 *   · Boletos: TODOS los boletos a nombre de su correo, con su QR.
 *   · Misiones y Historial del pase elegido.
 *
 * Se entra con la cuenta (el correo con el que se compró). Antes la zona del
 * evento abría un solo boleto por correo y pedía escribir el código.
 */

const SECCIONES: { id: SeccionPass; texto: string; Icono: typeof LayoutGrid }[] = [
  { id: "inicio", texto: "Inicio", Icono: LayoutGrid },
  { id: "boletos", texto: "Boletos", Icono: Ticket },
  { id: "misiones", texto: "Misiones", Icono: Swords },
  { id: "marcas", texto: "Marcas", Icono: Store },
  { id: "historial", texto: "Historial", Icono: History },
];
const CLAVE_PASE = "iw_pase_elegido";
const hashActual = () => (typeof window !== "undefined" ? window.location.hash : "").replace("#", "");
const seccionDeHash = (): SeccionPass => {
  const h = hashActual();
  if (/^marca-\d+$/.test(h)) return "marcas";
  return (SECCIONES.find(s => s.id === h)?.id ?? "inicio");
};
/** El perfil de una marca vive en #marca-ID: el botón atrás del teléfono vuelve a la lista */
const marcaDeHash = (): number | null => { const m = /^marca-(\d+)$/.exec(hashActual()); return m ? Number(m[1]) : null; };

/** Misiones de ejemplo para la demo (se enciende desde el panel: ajuste lp_demo) */
const MISIONES_DEMO: Omit<Mision, "completada" | "veces">[] = [
  { id: 1, name: "Escanea tu boleto en la entrada", description: "Muestra tu boleto en el acceso y empieza tu aventura en rango E.", ubicacion: "Acceso principal", xp: 20, tope: 1 },
  { id: 2, name: "Foto en el photocall oficial", description: "Tómate la foto en el photocall del World Fest y muéstrasela al personal.", ubicacion: "Entrada principal", xp: 30, tope: 1 },
  { id: 3, name: "Desfila en el Red Carpet Cosplayer", description: "Recorre la alfombra roja con tu personaje frente a fotógrafos y público.", ubicacion: "Red Carpet", xp: 60, tope: 1 },
  { id: 4, name: "Gana un reto en la Zona Gamer", description: "Compite en cualquiera de los retos de videojuegos y gana una partida.", ubicacion: "Zona Gamer", xp: 80, tope: 1 },
  { id: 5, name: "Compra en un stand aliado", description: "Cada compra en los stands autorizados suma experiencia. Se puede repetir.", ubicacion: "Stands comerciales", xp: 20, tope: 3 },
  { id: 6, name: "Encuentra la puerta oculta", description: "Una de las experiencias inmersivas esconde una puerta. Encuéntrala y crúzala.", ubicacion: "Experiencias inmersivas", xp: 100, tope: 1 },
  { id: 7, name: "Asiste a la obra teatral", description: "Vive la historia creada para el World Fest en el escenario principal.", ubicacion: "Escenario principal", xp: 60, tope: 1 },
  { id: 8, name: "Ataca al Guardián del Portal", description: "Únete al raid del jefe en la Zona Gate y ayuda a derribarlo.", ubicacion: "Zona Gate", xp: 120, tope: 1 },
];

export default function LevelPassApp() {
  const { user, isAuthenticated, loading: cargandoSesion } = useAuth();
  const [, rutaB] = useRoute("/b/:token");
  const [, rutaBoleto] = useRoute("/boleto/:token");
  const tokenDelEnlace = rutaB?.token ?? rutaBoleto?.token ?? null;

  // ── Sección (en el hash: atrás/adelante del teléfono funcionan) ──
  const [seccion, setSeccionEstado] = useState<SeccionPass>(seccionDeHash);
  const [marcaId, setMarcaId] = useState<number | null>(marcaDeHash);
  useEffect(() => {
    const alCambiar = () => { setSeccionEstado(seccionDeHash()); setMarcaId(marcaDeHash()); };
    window.addEventListener("hashchange", alCambiar);
    window.addEventListener("popstate", alCambiar);
    return () => { window.removeEventListener("hashchange", alCambiar); window.removeEventListener("popstate", alCambiar); };
  }, []);
  const ir = useCallback((s: SeccionPass) => {
    if (s !== seccionDeHash() || marcaDeHash() !== null) window.history.pushState(null, "", `/#${s}`);
    setSeccionEstado(s);
    setMarcaId(null);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, []);

  // ── Boletos de la cuenta ──
  const mios = trpc.levelPass.misBoletos.useQuery(undefined, { enabled: isAuthenticated, refetchInterval: 90_000 });
  const boletos = (mios.data?.boletos ?? []) as Boleto[];
  const ordenes = mios.data?.ordenes ?? [];
  const conPase = useMemo(() => boletos.filter(b => !b.anulado), [boletos]);

  // ── El pase a la vista: el del enlace, el último elegido, o el primero vigente ──
  const [elegido, setElegido] = useState<string | null>(() => { try { return localStorage.getItem(CLAVE_PASE); } catch { return null; } });
  useEffect(() => {
    if (!tokenDelEnlace || boletos.length === 0) return;
    const b = boletos.find(x => x.token === tokenDelEnlace || x.codigo === tokenDelEnlace.toUpperCase());
    if (b) setElegido(b.codigo);
    window.history.replaceState(null, "", "/");
  }, [tokenDelEnlace, boletos]);
  const actual = conPase.find(b => b.codigo === elegido)
    ?? conPase.find(b => b.pasActivo) ?? conPase.find(b => !b.pasado) ?? conPase[0] ?? null;
  const elegir = (codigo: string) => { setElegido(codigo); try { localStorage.setItem(CLAVE_PASE, codigo); } catch { /* */ } };

  // ── Estado del pase (rango, misiones, historial) ──
  const estado = trpc.levelPass.estado.useQuery({ codigo: actual?.codigo ?? "" }, { enabled: Boolean(actual), retry: false, refetchInterval: 60_000 });
  const utils = trpc.useUtils();
  // Los puntos llegan al instante por la conexión en vivo; la consulta cada 60 s es el respaldo
  useBoletoSocket((estado.data as any)?.codigo ?? "", aviso => {
    utils.levelPass.estado.setData({ codigo: actual?.codigo ?? "" }, (p: any) => (p ? { ...p, xpTotal: aviso.xpTotal, rango: aviso.rango, esRangoS: aviso.rango === "S" } : p));
    void utils.levelPass.estado.invalidate({ codigo: actual?.codigo ?? "" });
    void utils.levelPass.misBoletos.invalidate();
  });

  // ── Demo (sin boletos, si el panel la tiene encendida) ──
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const demoDisponible = ajustes?.["lp_demo"] === "1";
  const [demo, setDemo] = useState(false);
  const [demoVeces, setDemoVeces] = useState<Record<number, number>>({});
  const [demoHist, setDemoHist] = useState<EstadoPase["historial"]>([]);
  const datosDemo = useMemo<EstadoPase>(() => {
    const xp = MISIONES_DEMO.reduce((t, m) => t + m.xp * (demoVeces[m.id] ?? 0), 0);
    const rango = rangoDeXp(xp);
    return {
      codigo: "IW-DEMO", nombre: (user?.name && !user.name.includes("@") ? user.name : "") || "Cazador de prueba",
      xpTotal: xp, rango, siguiente: siguienteDeXp(xp), esRangoS: rango === "S",
      actividades: MISIONES_DEMO.map(m => ({ ...m, veces: demoVeces[m.id] ?? 0, completada: (demoVeces[m.id] ?? 0) >= m.tope })),
      historial: demoHist,
    };
  }, [demoVeces, demoHist, user?.name]);
  const completarDemo = (id: number) => {
    const m = MISIONES_DEMO.find(x => x.id === id);
    if (!m || (demoVeces[id] ?? 0) >= m.tope) return;
    setDemoVeces(v => ({ ...v, [id]: (v[id] ?? 0) + 1 }));
    setDemoHist(h => [{ actividad: m.name, xp: m.xp, fecha: new Date() }, ...h]);
    try { navigator.vibrate?.(30); } catch { /* */ }
  };
  const salirDemo = () => { setDemo(false); setDemoVeces({}); setDemoHist([]); ir("inicio"); };

  const d: EstadoPase | null = demo ? datosDemo : ((estado.data as EstadoPase | undefined) ?? null);

  // ── Ascenso de rango y barra que se llena ──
  const [ascenso, setAscenso] = useState<string | null>(null);
  const rangoPrevio = useRef<{ codigo: string; rango: string } | null>(null);
  useEffect(() => {
    if (!d) return;
    const previo = rangoPrevio.current;
    if (previo && previo.codigo === d.codigo && previo.rango !== d.rango && d.xpTotal > 0) {
      setAscenso(d.rango);
      try { navigator.vibrate?.([40, 60, 120]); } catch { /* */ }
    }
    rangoPrevio.current = { codigo: d.codigo, rango: d.rango };
  }, [d?.codigo, d?.rango]);
  const [progreso, setProgreso] = useState(0);
  useEffect(() => {
    if (!d || ascenso) { setProgreso(0); return; }
    const t = setTimeout(() => setProgreso(d.siguiente?.progreso ?? 100), 150);
    return () => clearTimeout(t);
  }, [d?.xpTotal, d?.rango, d?.codigo, ascenso]);

  // ── Ensayo (solo administración): sumar EXP sin salir de la pantalla ──
  const darXp = trpc.levelPass.darXpPrueba.useMutation({ onSuccess: () => utils.levelPass.estado.invalidate() });
  const ensayo = user?.role === "admin" && !demo && actual ? (
    <div className="pt-aviso pt-aviso--oro flex-wrap items-center">
      <span className="pt-eyebrow !text-pt-oro">Ensayo</span>
      {[40, 80, 200].map(n => <button key={n} type="button" disabled={darXp.isPending} onClick={() => darXp.mutate({ codigo: actual.codigo, xp: n })} className="pt-boton pt-boton--secundario pt-boton--chico">+{n} EXP</button>)}
      <button type="button" disabled={darXp.isPending} onClick={() => darXp.mutate({ codigo: actual.codigo, xp: -5000 })} className="pt-boton pt-boton--fantasma pt-boton--chico">Reiniciar</button>
    </div>
  ) : null;

  // ── QR a pantalla completa ──
  const [qrDe, setQrDe] = useState<string | null>(null);
  const indiceQR = qrDe ? Math.max(0, conPase.findIndex(b => b.codigo === qrDe)) : 0;

  const urlComprar = MOSTRAR_COMPRA_PUBLICA ? COMPRAR_BOLETOS : undefined;

  // ── Marcas aliadas ──
  const marcasQ = trpc.patrocinantes.publicos.useQuery(undefined, { staleTime: 5 * 60_000 });
  const marcas = (marcasQ.data ?? []) as Marca[];
  const abrirMarca = useCallback((id: number) => {
    window.history.pushState(null, "", `/#marca-${id}`);
    setSeccionEstado("marcas");
    setMarcaId(id);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);
  const marcaAbierta = marcaId !== null ? marcas.find(m => m.id === marcaId) ?? null : null;

  // ── Pantallas ──
  if (cargandoSesion) return <Cargando texto="Cargando tu Level Pass" />;

  if (!isAuthenticated && !demo) {
    return (
      <main className="flex min-h-[78dvh] items-center justify-center px-5 py-12">
        <section className="pt-tarjeta pt-tarjeta--portal pt-entra w-full max-w-md p-6 sm:p-8" aria-labelledby="pass-entrar">
          <p className="pt-eyebrow">Isekai World Fest</p>
          <h1 id="pass-entrar" className="pt-titulo mt-2 text-[30px]">Tu <span className="pt-texto-portal">Level Pass</span></h1>
          <p className="mt-3 text-[15px] leading-relaxed text-pt-texto-2">Tus boletos con su QR, tu rango y tus misiones del evento, en un solo lugar.</p>
          <ul className="mt-5 flex flex-col gap-3 text-sm">
            {([[Ticket, "Tus boletos", "Todos los que compraste con tu correo, listos para la entrada."], [Zap, "Misiones", "Complétalas en el evento y sube de rango."], [Sparkles, "Rango S", "Llega a la cima y entra al sorteo del cierre."]] as const).map(([Icono, t, x]) => (
              <li key={t} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-pt-s bg-white/[0.06] text-pt-magenta-texto"><Icono className="h-4 w-4" aria-hidden /></span>
                <span><strong className="block text-pt-texto">{t}</strong><span className="text-pt-tenue">{x}</span></span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => openLoginModal()} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque mt-7"><LogIn aria-hidden /> Entrar</button>
          <p className="mt-3 text-center text-xs text-pt-tenue">Usa el mismo correo con el que compraste tus boletos.</p>
          {(urlComprar || demoDisponible) && <div className="mt-5 flex flex-col gap-2 border-t border-pt-linea pt-5">
            {urlComprar && <a href={urlComprar} className="pt-boton pt-boton--secundario pt-boton--bloque">Comprar boletos</a>}
            {demoDisponible && <button type="button" onClick={() => setDemo(true)} className="pt-boton pt-boton--fantasma pt-boton--bloque">Probar la demo</button>}
          </div>}
        </section>
      </main>
    );
  }

  const sinPase = !demo && !mios.isLoading && conPase.length === 0;
  const nav = (movil: boolean) => SECCIONES.map(({ id, texto, Icono }) => (
    <button key={id} type="button" onClick={() => ir(id)} aria-current={seccion === id ? "page" : undefined} style={movil ? { WebkitTapHighlightColor: "transparent" } : undefined}>
      <Icono aria-hidden />{movil ? texto : <span className="flex-1">{texto}</span>}
      {!movil && id === "boletos" && conPase.length > 0 && <span className="pt-contador">{conPase.length}</span>}
    </button>
  ));

  let contenido: React.ReactNode;
  if (seccion === "marcas") {
    contenido = marcaAbierta
      ? <PerfilMarca m={marcaAbierta} volver={() => (window.history.length > 1 && marcaDeHash() !== null ? window.history.back() : ir("marcas"))} />
      : <ListaMarcas marcas={marcas} cargando={marcasQ.isLoading} abrir={abrirMarca} />;
  } else if (seccion === "boletos") {
    contenido = <BoletosPass boletos={boletos} ordenes={ordenes} cargando={mios.isLoading} alMostrarQR={setQrDe} urlComprar={urlComprar} />;
  } else if (sinPase) {
    contenido = (
      <Vacio icono={<Ticket aria-hidden />} titulo="Aún no tienes boletos con este correo" className="pt-entra" accion={
        <div className="flex flex-col gap-2 sm:flex-row">
          {urlComprar && <a href={urlComprar} className="pt-boton pt-boton--primario">Comprar boletos</a>}
          <a href={MIS_BOLETOS} className="pt-boton pt-boton--secundario">Ver mis boletos de la Boletería</a>
          {demoDisponible && <button type="button" onClick={() => { setDemo(true); ir("inicio"); }} className="pt-boton pt-boton--secundario">Probar la demo</button>}
        </div>
      }>
        Entraste como <strong className="text-pt-texto">{user?.email}</strong>. Si compraste con otro correo, sal y entra con ese. Si compraste en una tienda, pide que registren tu correo en el boleto.
      </Vacio>
    );
  } else if (!d) {
    contenido = estado.error
      ? <Vacio icono={<Ticket aria-hidden />} titulo="No pudimos abrir este pase">{estado.error.message}</Vacio>
      : <Cargando texto="Cargando tu pase" />;
  } else if (seccion === "misiones") {
    contenido = <MisionesPase d={d} onCompletarDemo={demo ? completarDemo : undefined} />;
  } else if (seccion === "historial") {
    contenido = <HistorialPase d={d} />;
  } else {
    contenido = (
      <InicioPase d={d} progreso={progreso} demo={demo} ir={ir}
        activo={demo || Boolean(actual?.pasActivo)}
        fechaActiva={actual && !actual.pasado ? fechaEvento(actual.inicio, { day: "numeric", month: "long" }) : null}
        alMostrarQR={!demo && actual ? () => setQrDe(actual.codigo) : undefined}
        alTocarMarca={abrirMarca} hayMarcas={marcas.length > 0}
        ensayo={ensayo} />
    );
  }

  return (
    <div className="pb-28 md:pb-16">
      {demo && (
        <div className="border-b border-pt-aviso/30 bg-pt-aviso/[0.08]">
          <div className="container flex max-w-5xl items-center gap-3 py-2.5">
            <p className="min-w-0 flex-1 text-[13px] text-[#fde68a]"><strong className="text-pt-oro">Demo.</strong> Así se verá tu Level Pass el día del evento. Toca una misión para completarla.</p>
            <button type="button" onClick={salirDemo} className="pt-boton pt-boton--secundario pt-boton--chico shrink-0">Salir de la demo</button>
          </div>
        </div>
      )}
      <div className="container max-w-5xl py-6 md:py-10">
        <div className="md:grid md:grid-cols-[220px_minmax(0,1fr)] md:items-start md:gap-10">
          <aside className="sticky top-24 hidden md:block">
            {d && seccion !== "boletos" && seccion !== "marcas" && <PaseActual nombre={d.nombre} codigo={d.codigo} rango={d.rango} />}
            <nav aria-label="Secciones" className="pt-menu-lateral mt-4">{nav(false)}</nav>
          </aside>
          <div className="min-w-0">
            {/* Varios boletos: se elige de cuál se ve el pase */}
            {!demo && seccion !== "boletos" && seccion !== "marcas" && conPase.length > 1 && (
              <div className="mb-5">
                <p className="pt-eyebrow mb-2" id="elegir-pase">Ver el pase de</p>
                <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" role="radiogroup" aria-labelledby="elegir-pase">
                  {conPase.map(b => (
                    <button key={b.codigo} type="button" role="radio" aria-checked={actual?.codigo === b.codigo} onClick={() => elegir(b.codigo)} className="pt-opcion shrink-0 !min-h-[44px] gap-2.5">
                      <span className="max-w-[16ch] truncate">{b.nombre.split(" ")[0] || b.codigo}</span>
                      <span className="pt-cifra text-[12.5px] text-pt-tenue">{b.rango}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {contenido}
          </div>
        </div>
      </div>

      <nav className="pt-barra-app md:hidden" aria-label="Secciones">{nav(true)}</nav>

      {qrDe && conPase.length > 0 && <QRCompleto boletos={conPase} inicio={indiceQR} alCerrar={() => setQrDe(null)} />}
      {ascenso && <AnuncioAscenso rango={ascenso} alCerrar={() => setAscenso(null)} />}
    </div>
  );
}

/** Quién es el pase a la vista (escritorio) */
function PaseActual({ nombre, codigo, rango }: { nombre: string; codigo: string; rango: string }) {
  return (
    <div className="pt-tarjeta pt-hud p-4">
      <p className="pt-eyebrow">Pase</p>
      <p className="mt-1.5 truncate text-[15px] font-semibold text-pt-texto">{nombre || "Cazador"}</p>
      <p className="mt-0.5 flex items-center justify-between gap-2 text-[12px] text-pt-tenue"><span className="truncate">{codigo}</span><span className="pt-cifra text-[14px]" style={{ color: "var(--pt-magenta-texto)" }}>{rango}</span></p>
    </div>
  );
}
