import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import KoiVivo from "@/components/fest/KoiVivo";
import MenuSitio from "@/components/MenuSitio";
import { Link } from "wouter";
import {
  Swords, Sparkles, Users, Store, Theater, Mic, Globe2, Gamepad2,
  Trophy, Lock, Star, ChevronLeft, ChevronRight, X, Menu, LayoutGrid, Square, ShoppingBag, Share2, Check, User, LogIn, Map as MapIcon, Instagram } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { openLoginModal } from "@/const";
import { useLang } from "@/i18n/LangContext";
import { MOSTRAR_COMPRA_PUBLICA } from "@shared/boleteria";
import { useSEO } from "@/hooks/useSEO";
import { useAntiSpam } from "@/hooks/useAntiSpam";
import IntroSistema, { introPendiente, vieneAlMapa } from "@/components/fest/IntroSistema";
import PortadaPoster from "@/components/fest/PortadaPoster";
import { FEST_ZONES } from "@/components/fest/festZones";
import FestMap from "@/components/fest/FestMap";
import MotasDoradas from "@/components/fest/MotasDoradas";
import MazmorraJefe from "@/components/fest/MazmorraJefe";
import { LLEGO_CON_INVITACION, invitacionPendiente, olvidarInvitacion } from "@/lib/invitacion";
import RaidJefe from "@/components/fest/RaidJefe";
import KoiBatalla from "@/components/fest/KoiBatalla";
import AvisoPropiedadIntelectual from "@/components/AvisoPropiedadIntelectual";
import figuraGuardian from "@/assets/evento/isekai-guardian-foreground.webp";
import fondoPortal from "@/assets/evento/isekai-portal-background.webp";
import logoPortada from "@/assets/evento/logo-isekai-oficial-blanco.png";
import "@/styles/guardian.css";
import "@/styles/home-diagramacion.css";
import "@/styles/home-magia.css";

/**
 * Isekai World Fest — portada del sitio (/), al estilo de las webs oficiales
 * de juegos.
 *
 * - Intro con el logo, cabecera propia y menú de capítulos a pantalla completa.
 * - Portada con el Guardián, el personaje propio de Isekai World: él y el portal
 *   son dos imágenes independientes que van con la web (src/assets/evento), con
 *   profundidad entre capas (PortadaGuardian). El texto encima es HTML. Los ajustes
 *   wf_hero_figura, wf_hero_bg y worldfest_hero_image ya no se usan aquí.
 * - Colores y tipografía del evento: styles/guardian.css, solo bajo .pk-guardian.
 * - Capítulos: ¿Qué es?, Concepto, Universo, Cómo funciona, El evento (mapa
 *   interactivo del recinto), Invitados, Rangos (con la recompensa de Rango
 *   S), El jefe (la mazmorra y el raid) y la lista de acceso.
 * - Barra fija abajo con el botón principal.
 *
 * Vive sola, sin la barra de la tienda: su cabecera ya enlaza a /tienda.
 */

const MUNDO_ESTILO = [
  { icono: Swords, color: "#a78bfa" },
  { icono: Star, color: "#fbbf24" },
  { icono: Sparkles, color: "#38bdf8" },
  { icono: Lock, color: "#f43f5e" },
  { icono: Trophy, color: "#e5007d" },
];
const AREAS_ESTILO = [
  { icono: Star, color: "#f43f5e" },
  { icono: Gamepad2, color: "#5db4ff" },
  { icono: Users, color: "#e5007d" },
  { icono: Sparkles, color: "#a78bfa" },
  { icono: Store, color: "#fbbf24" },
  { icono: Theater, color: "#f43f5e" },
  { icono: Mic, color: "#4ade80" },
  { icono: Globe2, color: "#7dd8ff" },
];
const RANGOS_ESTILO = [
  { r: "E", color: "#8a8a9c" },
  { r: "D", color: "#4ade80" },
  { r: "C", color: "#38bdf8" },
  { r: "B", color: "#a78bfa" },
  { r: "A", color: "#fbbf24" },
  { r: "S", color: "#f43f5e" },
];
const UMBRALES = [0, 60, 140, 240, 360, 500];
const APERTURA = new Date("2027-08-14T00:00:00-04:00").getTime();
const FOTO_RESPALDO: Record<number, string> = { 2: "/invitados/invitado-2-silueta.png", 3: "/invitados/invitado-3-silueta-v3.png" };
/**
 * Invitados ya anunciados: salen con su nombre aunque el panel no tenga nada
 * cargado. Para volver a ocultar uno, pon su ajuste wf_invitado_N_revelado en "0".
 */
const ANUNCIADOS: Record<number, { nombre: string; rango: string; foto: string; es: string; en: string }> = {
  2: { nombre: "Prince De Guzman", rango: "S", foto: "/invitados/prince-de-guzman-foto.webp", es: "Primer cosplayer invitado", en: "First guest cosplayer" },
  3: { nombre: "Lorraine", rango: "S", foto: "/invitados/lorraine-foto.webp", es: "Cosplayer invitada", en: "Guest cosplayer" },
};
const n3 = (n: number) => String(n).padStart(3, "0");

/**
 * Textos que explican la mecánica. Resumen lo que ya dice el home (boleto,
 * misiones, EXP, rangos E→S, raid y batalla final) en pasos cortos.
 */
const PASOS = {
  es: [
    ["Consigue tu boleto", "Tu entrada es tu licencia de cazador. Al escanearla en la puerta, el Sistema te registra en Rango E."],
    ["Entra a los Gates", "Cada área del Fest es un Gate: zona gamer, red carpet, stands, shows. Recórrelos todos."],
    ["Cumple misiones", "Retos, combates, desfiles y zonas ocultas. Cada misión completada te da EXP."],
    ["Sube de rango", "E → D → C → B → A → S. Tu progreso se ve en vivo en tu Level Pass."],
    ["Llega a Rango S", "Los cazadores que alcancen el Rango S entran a la batalla final por una recompensa única."],
  ],
  en: [
    ["Get your ticket", "Your ticket is your hunter license. When it's scanned at the door, the System registers you at Rank E."],
    ["Enter the Gates", "Every area of the Fest is a Gate: gaming zone, red carpet, stands, shows. Explore them all."],
    ["Complete missions", "Challenges, battles, catwalks and hidden zones. Every mission completed gives you EXP."],
    ["Rank up", "E → D → C → B → A → S. You see your progress live in your Level Pass."],
    ["Reach Rank S", "Hunters who reach Rank S enter the final battle for a unique reward."],
  ],
};

const UNIVERSO = {
  es: {
    intro: "Al otro lado del portal hay un mundo de fantasía oscura: mazmorras que te ponen a prueba, rangos que se ganan y un Guardián que vigila el umbral. Aquí el cazador eres tú.",
    nota: "Creación propia de Isekai World, inspirada en las historias de cazadores y mazmorras, entre ellas Solo Leveling. No está afiliada a esas obras ni a sus titulares, ni cuenta con su respaldo.",
    items: [
      ["Gates", "Las puertas a otro mundo. En el Fest, cada área es un Gate con sus propios retos."],
      ["Cazador", "Tú. Tu boleto es tu licencia y empiezas desde abajo, en Rango E."],
      ["El Sistema", "La voz que te da misiones y registra tu experiencia. En el Fest es tu Level Pass."],
      ["Rangos", "E, D, C, B, A y S. Con EXP subes; solo los mejores llegan a S."],
      ["Raid", "Un jefe tan fuerte que solo se derrota entre todos. Cada ataque de la comunidad cuenta."],
      ["Sombras", "Zonas y secretos ocultos que solo encuentran los que buscan bien."],
    ],
  },
  en: {
    intro: "Beyond the portal lies a world of dark fantasy: dungeons that test you, ranks you have to earn and a Guardian who watches the threshold. Here, the hunter is you.",
    nota: "An original Isekai World creation inspired by hunter and dungeon stories, Solo Leveling among them. It is not affiliated with or endorsed by those works or their owners.",
    items: [
      ["Gates", "Doors to another world. At the Fest, every area is a Gate with its own challenges."],
      ["Hunter", "You. Your ticket is your license and you start at the bottom, Rank E."],
      ["The System", "The voice that gives you missions and tracks your experience. At the Fest, it's your Level Pass."],
      ["Ranks", "E, D, C, B, A and S. EXP makes you rise; only the best reach S."],
      ["Raid", "A boss so strong it can only be defeated together. Every community attack counts."],
      ["Shadows", "Hidden zones and secrets that only those who search carefully will find."],
    ],
  },
};
const UNIVERSO_ICONOS = [Sparkles, Swords, Gamepad2, Star, Trophy, Lock];

/** «¿Qué es Isekai World Fest?», tomado del brochure (p. 3) */
const QUE_ES = {
  es: {
    palabra: "«otro mundo»",
    p1: "Isekai World Fest es la puerta a ese mundo: dos días en los que Maracaibo se abre a los universos que nos formaron, y cada persona que la cruza se convierte en protagonista de su propia historia.",
    p2: "Es un lugar para todos. Para el niño que ve por primera vez a un personaje gigante, para el joven que encuentra a su gente y para el adulto que vuelve a sentirse protagonista. Quien ya ama el anime viene a vivirlo en primera persona; quien nunca ha visto una serie llega a un mundo nuevo por descubrir.",
    pilares: ["Inspirar", "Conectar", "Unir", "Vivir", "Trascender"],
  },
  en: {
    palabra: "“another world”",
    p1: "Isekai World Fest is the door to that world: two days when Maracaibo opens up to the universes that shaped us, and everyone who walks through it becomes the main character of their own story.",
    p2: "It's a place for everyone. For the kid seeing a giant character for the first time, for the teen who finds their people and for the adult who feels like the hero again. Anime fans come to live it firsthand; someone who has never watched a series arrives at a new world to discover.",
    pilares: ["Inspire", "Connect", "Unite", "Live", "Transcend"],
  },
};

/* ───────────── Piezas pequeñas ───────────── */

/** Cinta que se desliza entre capítulos */
function Cinta({ items, claro = false }: { items: string[]; claro?: boolean }) {
  const linea = items.join("   ◆   ") + "   ◆   ";
  return (
    <div className={`pk-cinta ${claro ? "pk-cinta-claro" : ""}`} aria-hidden="true">
      <div className="pk-cinta-pista pk-cond"><span>{linea}</span><span>{linea}</span></div>
    </div>
  );
}

/**
 * Cuándo se muestra algo: al asomar por abajo, y también si ya quedó arriba.
 * Sin el margen superior, lo que se salta con un enlace, el teclado o un
 * desplazamiento rápido seguía oculto al volver a subir.
 */
const VISTO_O_PASADO = "100000px 0px 0px 0px";

/**
 * Anima la entrada de todo lo marcado con .pk-rev al aparecer en pantalla.
 * También vigila lo que se pinta DESPUÉS (cambiar de carril a rejilla y
 * volver, salir de la mazmorra, cambiar de idioma): antes esos elementos
 * nuevos nunca se revelaban y se quedaban invisibles.
 */
function useRevelar(dep: unknown) {
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") { document.querySelectorAll(".pk-rev").forEach(el => el.classList.add("pk-rev-on")); return; }
    const io = new IntersectionObserver(ents => {
      ents.forEach(en => { if (en.isIntersecting) { en.target.classList.add("pk-rev-on"); io.unobserve(en.target); } });
    }, { rootMargin: VISTO_O_PASADO });
    const vigilar = () => document.querySelectorAll<HTMLElement>(".pk-rev:not(.pk-rev-on)").forEach(el => io.observe(el));
    vigilar();
    let pendiente = 0;
    const mo = new MutationObserver(() => {
      if (pendiente) return;
      pendiente = requestAnimationFrame(() => { pendiente = 0; vigilar(); });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { io.disconnect(); mo.disconnect(); if (pendiente) cancelAnimationFrame(pendiente); };
  }, [dep]);
}

/** Línea de tiempo «Cómo funciona»: la línea de energía se llena al bajar */
function ComoFunciona({ pasos }: { pasos: string[][] }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const f = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (window.innerHeight * 0.75 - r.top) / r.height));
      el.style.setProperty("--avance", String(p));
      el.querySelectorAll<HTMLElement>("li").forEach((li, i) => li.classList.toggle("pk-paso-on", p >= (i + 0.35) / pasos.length));
    };
    const alBajar = () => { if (!raf) raf = requestAnimationFrame(f); };
    f();
    window.addEventListener("scroll", alBajar, { passive: true });
    return () => { window.removeEventListener("scroll", alBajar); if (raf) cancelAnimationFrame(raf); };
  }, [pasos.length]);
  return (
    <ol ref={ref} className="pk-pasos">
      {pasos.map(([t, d], i) => (
        <li key={i}>
          <span className="pk-paso-num pk-cond">{String(i + 1).padStart(2, "0")}</span>
          <div>
            <b className="pk-cond">{t}</b>
            <p className="pk-mono">{d}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Título de capítulo: un bloque de color lo barre y queda escrito, con cursor */
function Titulo({ children, claro = false, n, intro }: { children: React.ReactNode; claro?: boolean; n?: number; intro?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { setOn(true); return; }
    const io = new IntersectionObserver(ents => { if (ents.some(en => en.isIntersecting)) { setOn(true); io.disconnect(); } }, { rootMargin: VISTO_O_PASADO });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div className={`pk-cap ${on ? "pk-cap-on" : ""} ${claro ? "pk-cap-claro" : ""}`}>
      {n !== undefined && <span className="pk-cap-num pk-cond" aria-hidden="true">{n3(n)}</span>}
      <h2 ref={ref} className={`pk-titulo ${claro ? "pk-titulo-claro" : ""} ${on ? "pk-titulo-on" : ""}`}>
        <span>{children}</span>
      </h2>
      {intro && <p className="pk-cap-intro pk-mono">{intro}</p>}
    </div>
  );
}

/** Marco de visor: cuatro esquinas */
function Visor() {
  return <span className="pk-visor" aria-hidden="true"><i /><i /><i /><i /></span>;
}

/** Nombre que el Sistema todavía está descifrando */
function Descifrando({ etiqueta, semilla }: { etiqueta: string; semilla: number }) {
  const [txt, setTxt] = useState("████████");
  useEffect(() => {
    const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZ#$%&?";
    let k = semilla;
    const id = window.setInterval(() => {
      k++;
      setTxt(Array.from({ length: 9 }, (_, i) => abc[(k * 7 + i * 13 + semilla * 5) % abc.length]).join(""));
    }, 110);
    return () => window.clearInterval(id);
  }, [semilla]);
  return (
    <span className="block">
      <span className="pk-mono block text-[10px] uppercase tracking-[0.22em] opacity-70">{etiqueta}</span>
      <span className="pk-cond block text-[26px] leading-none tracking-wide" aria-hidden="true">{txt}</span>
    </span>
  );
}

function Cuenta({ et }: { et: [string, string, string, string] }) {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setAhora(Date.now()), 1000); return () => window.clearInterval(id); }, []);
  const r = Math.max(0, APERTURA - ahora);
  const v = [Math.floor(r / 864e5), Math.floor(r / 36e5) % 24, Math.floor(r / 6e4) % 60, Math.floor(r / 1e3) % 60];
  return (
    <div className="grid grid-cols-4 gap-2">
      {v.map((x, i) => (
        <div key={i} className={`pk-reloj ${i === 3 ? "pk-reloj-seg" : ""}`}>
          <b>{String(x).padStart(i === 0 ? 3 : 2, "0")}</b>
          <span>{et[i]}</span>
        </div>
      ))}
    </div>
  );
}

/* ───────────── Página ───────────── */

/** El mapa del evento se muestra al público solo cuando esté la distribución final */
const MAPA_DISPONIBLE: boolean = false;

export default function HomeEvento() {
  const { t, lang, setLang } = useLang();
  const e = t.evento;
  const en = lang === "en";
  const { data: settings, isLoading } = trpc.settings.getAll.useQuery();
  const s = (k: string) => settings?.[k] ?? "";

  const MUNDO = MUNDO_ESTILO.map((x, i) => ({ ...x, ...e.mundoItems[i] }));
  const AREAS = AREAS_ESTILO.map((x, i) => ({ ...x, ...e.areasItems[i] }));
  const RANGOS = RANGOS_ESTILO.map((x, i) => ({ ...x, ...e.rangosItems[i] }));

  const logo = settings ? (s("store_logo_dark_url") || s("store_logo_url") || null) : undefined;
  const mundoBg = s("wf_mundo_bg");
  const premioImg = s("wf_premio_image");
  /* Cotizar por Instagram: el botón flotante del resto de la web tapaba la lectura,
     así que en el home va dentro de la barra fija y, al final, en el pie. */
  const instagram = s("instagram_username").trim().replace(/^@/, "");
  const cotizar = en ? "Get your piece quoted" : "Cotiza tu pieza aquí";
  useEffect(() => {
    document.documentElement.classList.add("iw-home-evento");
    return () => document.documentElement.classList.remove("iw-home-evento");
  }, []);

  useSEO({
    title: en ? "Isekai World Fest 2027 — Cross the portal" : "Isekai World Fest 2027 — Cruza el portal",
    description: en
      ? "August 14–15, 2027 in Maracaibo, Venezuela. Two days where anime, video games and cosplay come to life."
      : "14 y 15 de agosto de 2027 en Maracaibo, Venezuela. Dos días donde el anime, los videojuegos y el cosplay cobran vida.",
    url: "https://www.isekaiworld.co/",
  });
  /* Intro con el logo: una vez por sesión */
  const [intro, setIntro] = useState(introPendiente);
  const [lista, setLista] = useState(() => !introPendiente());
  const { user, isAuthenticated } = useAuth();
  const primerNombre = (user?.name ?? "").trim().split(/\s+/)[0] || (en ? "Profile" : "Perfil");

  /* Enlace directo al mapa (isekaiworld.co/mapa): baja a la sección sola.
     Se reajusta un par de veces mientras cargan las imágenes de arriba,
     salvo que la persona ya se haya movido. */
  useEffect(() => {
    if (!vieneAlMapa()) return;
    try { sessionStorage.setItem("iw_intro_visto", "1"); } catch { /* */ }
    let tocado = false;
    const marca = () => { tocado = true; };
    window.addEventListener("wheel", marca, { passive: true, once: true });
    window.addEventListener("touchstart", marca, { passive: true, once: true });
    const bajar = () => { if (!tocado) document.getElementById("pk-evento")?.scrollIntoView({ block: "start" }); };
    const ts = [60, 500, 1200, 2200].map(ms => window.setTimeout(bajar, ms));
    return () => { ts.forEach(clearTimeout); window.removeEventListener("wheel", marca); window.removeEventListener("touchstart", marca); };
  }, []);

  /* Invitación al raid (isekaiworld.co/?inv=código): baja sola hasta el jefe.
     Al crear la cuenta se canjea por el bono de bienvenida. */
  const [invitado, setInvitado] = useState(() => !!invitacionPendiente());
  const utilsRaid = trpc.useUtils();
  const unirme = trpc.raid.unirme.useMutation();
  // Día sin límite de ataques: se avisa en la puerta y en la tarjeta del jefe
  const { data: raidEstado } = trpc.raid.estado.useQuery(undefined, { refetchInterval: 60_000 });
  const raidLibre = !!(raidEstado && raidEstado.activo && raidEstado.sinLimite && !raidEstado.derrotado);
  const canjeando = useRef(false);
  useEffect(() => {
    if (!LLEGO_CON_INVITACION) return;
    let tocado = false;
    const marca = () => { tocado = true; };
    window.addEventListener("wheel", marca, { passive: true, once: true });
    window.addEventListener("touchstart", marca, { passive: true, once: true });
    const bajar = () => { if (!tocado) document.getElementById("pk-raid")?.scrollIntoView({ block: "start" }); };
    const ts = [60, 500, 1200, 2200, 3600].map(ms => window.setTimeout(bajar, ms));
    return () => { ts.forEach(clearTimeout); window.removeEventListener("wheel", marca); window.removeEventListener("touchstart", marca); };
  }, []);
  useEffect(() => {
    const codigo = invitacionPendiente();
    if (!isAuthenticated || !codigo || canjeando.current) return;
    canjeando.current = true;
    unirme.mutateAsync({ codigo })
      .then(r => {
        // Canjeada o no (cuenta antigua, enlace propio…), el código no se vuelve a usar
        olvidarInvitacion();
        setInvitado(false);
        if (r.ok) { toast.success(e.v2.raidInvBienvenida); void utilsRaid.raid.estado.invalidate(); }
      })
      .catch(() => { canjeando.current = false; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  /* Compartir el enlace del mapa */
  const [mapaCopiado, setMapaCopiado] = useState(false);
  const compartirMapa = async () => {
    const url = "https://www.isekaiworld.co/mapa";
    const titulo = en ? "Isekai World Fest map" : "Mapa del Isekai World Fest";
    try {
      if (navigator.share) { await navigator.share({ title: titulo, url }); return; }
    } catch { return; /* canceló */ }
    try { await navigator.clipboard.writeText(url); setMapaCopiado(true); window.setTimeout(() => setMapaCopiado(false), 2200); } catch { /* */ }
  };

  // Koi-sama ya liberado: su tarjeta queda en gris, como misión completada
  const { data: koiEstado } = trpc.koi.estado.useQuery(undefined, { refetchInterval: 20000, staleTime: 5000 });
  const koiLibre = koiEstado?.estado === "derrotado";

  /* Cabecera: se vuelve sólida al bajar */
  const [bajo, setBajo] = useState(false);
  const [menu, setMenu] = useState(false);
  const [barra, setBarra] = useState(false);
  useEffect(() => {
    const f = () => {
      setBajo(window.scrollY > 40);
      const acc = document.getElementById("pk-acceso");
      setBarra(!acc || acc.getBoundingClientRect().top > window.innerHeight * 0.85);
    };
    f();
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("iw-barra-fija", barra && lista);
    return () => document.documentElement.classList.remove("iw-barra-fija");
  }, [barra, lista]);

  const capitulos = useMemo(() => ([
    ["pk-que-es", en ? "WHAT IS IT" : "¿QUÉ ES?"],
    ["pk-concepto", en ? "CONCEPT" : "CONCEPTO"],
    ["pk-universo", en ? "UNIVERSE" : "UNIVERSO"],
    ["pk-como", en ? "HOW IT WORKS" : "CÓMO FUNCIONA"],
    ["pk-evento", en ? "THE EVENT" : "EL EVENTO"],
    ["pk-invitados", en ? "GUESTS" : "INVITADOS"],
    ["pk-rangos", en ? "RANKS" : "RANGOS"],
    ["pk-raid", en ? "THE BOSS" : "EL JEFE"],
    ["pk-acceso", en ? "ACCESS" : "ACCESO"],
  ] as const), [en]);
  const ir = (id: string) => { setMenu(false); document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }); };

  useRevelar(lista);

  /* Las motas de cada sección solo se mueven mientras se ven */
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(ents => ents.forEach(en => { (en.target as HTMLElement).dataset.vista = en.isIntersecting ? "si" : "no"; }));
    document.querySelectorAll(".pk-motas-seccion").forEach(el => io.observe(el));
    return () => io.disconnect();
  }, []);

  /* Invitados: carril o rejilla, y ficha abierta */
  const [vistaRejilla, setVistaRejilla] = useState(false);
  const [ficha, setFicha] = useState<number | null>(null);
  const invitados = [1, 2, 3].map(n => {
    // Si el panel anuncia a otra persona en este lugar, nada de la anterior se mezcla con ella
    const delPanelNombre = s(`wf_invitado_${n}_nombre`), mismo = !delPanelNombre || delPanelNombre === ANUNCIADOS[n]?.nombre;
    const anunciado = mismo ? ANUNCIADOS[n] : undefined;
    const nombre = delPanelNombre || anunciado?.nombre || "";
    const ajuste = s(`wf_invitado_${n}_revelado`);
    return {
      n,
      // Ya anunciado: su foto real. La del panel manda solo si se subió una
      // distinta de la silueta que había mientras estaba oculto.
      foto: (() => {
        const delPanel = s(`wf_invitado_${n}_foto`);
        if (anunciado && ajuste !== "0") return delPanel && !/silueta|sombra|silhouette/i.test(delPanel) && delPanel !== FOTO_RESPALDO[n] ? delPanel : anunciado.foto;
        return delPanel || (mismo && FOTO_RESPALDO[n]) || "";
      })(),
      revelado: (ajuste === "1" || (!!anunciado && ajuste !== "0")) && !!nombre,
      nombre,
      /** Cómo se presenta: «Primer cosplayer invitado» o el genérico */
      titulo: anunciado && ajuste !== "0" ? (en ? anunciado.en : anunciado.es) : "",
      rango: String(s(`wf_invitado_${n}_rango`)).trim().toUpperCase().slice(0, 2) || (anunciado && ajuste !== "0" ? anunciado.rango : "") || "?",
    };
  });
  // Oculto queda uno: el invitado 01, en silueta. La casilla
  // «Clasificado» ya no hace falta: su sitio lo ocupa la silueta del 03.
  const bloqueados = 0;

  /* Rangos: simulación con las misiones de ejemplo */
  const [hechas, setHechas] = useState<number[]>([]);
  const xp = hechas.reduce((a, i) => a + (e.listaMisiones.items[i]?.xp ?? 0), 0);
  const nivel = UMBRALES.reduce((acc, u, k) => (xp >= u ? k : acc), 0);
  const sig = UMBRALES[nivel + 1];
  const progreso = sig ? Math.round(((xp - UMBRALES[nivel]) / (sig - UMBRALES[nivel])) * 100) : 100;

  /* Lista de acceso */
  const [email, setEmail] = useState("");
  const [suscrito, setSuscrito] = useState(false);
  const antiSpam = useAntiSpam();
  const suscribir = trpc.newsletter.subscribe.useMutation({ onSuccess: () => { setSuscrito(true); setEmail(""); } });

  // Bloquea el fondo con un panel abierto
  useEffect(() => {
    const abierto = menu || ficha !== null;
    document.body.style.overflow = abierto ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [menu, ficha]);

  return (
    <div className="pk pk-guardian">
      {intro && (
        <IntroSistema
          logo={logo}
          cargando={isLoading}
          textoCarga={en ? "Loading" : "Cargando"}
          onAbre={() => setLista(true)}
          onFin={() => setIntro(false)}
        />
      )}

      {/* ═══ Cabecera ═══ */}
      <header className={`pk-cab ${bajo ? "pk-cab-solida" : ""}`}>
        <button className="pk-cab-btn" onClick={() => setMenu(true)} aria-label={en ? "Menu" : "Menú"}><Menu size={20} /></button>
        <button className="pk-cab-idioma" onClick={() => setLang(en ? "es" : "en")}>{en ? "ES" : "EN"}</button>
        <div className="flex-1" />
        <Link href="/tienda" className="pk-cab-tienda" aria-label={en ? "Store" : "Tienda"}><ShoppingBag size={14} /> <span className="pk-cab-txt">{en ? "Store" : "Tienda"}</span></Link>
        {/* Sesión: entrar, o ir a tu perfil si ya entraste */}
        {isAuthenticated ? (
          <Link href="/account" className="pk-cab-sesion" aria-label={en ? "My profile" : "Mi perfil"}>
            <User size={14} /> <span className="pk-cab-txt">{primerNombre}</span>
          </Link>
        ) : (
          <button onClick={openLoginModal} className="pk-cab-sesion pk-cab-entrar">
            <LogIn size={14} /> <span>{en ? "Sign in" : "Entrar"}</span>
          </button>
        )}
        <button onClick={() => ir("pk-acceso")} className="pk-cab-cta">
          <span className="pk-cta-largo">{en ? "Access list" : "Lista de acceso"}</span>
          <span className="pk-cta-corto">{en ? "List" : "Lista"}</span>
          <ChevronRight size={13} />
        </button>
      </header>

      {/* Menú del sitio: el mismo que en el resto de la web */}
      <MenuSitio abierto={menu} onCerrar={() => setMenu(false)} pie={`${e.heroFecha} · ${e.heroLugar}`} />

      {/* ═══ Portada: póster a pantalla completa ═══ */}
      <PortadaPoster
        guardian={{ fondo: fondoPortal, figura: figuraGuardian, alt: e.heroAlt, presentacion: e.heroPresentacion }}
        logo={logoPortada}
        lema1={e.heroTitulo1}
        lema2={e.heroTitulo2}
        fecha={e.heroFecha}
        lugar={e.heroLugar}
        etiqueta={e.etiquetaAnio}
        lista={lista}
        textoBoletos={MOSTRAR_COMPRA_PUBLICA ? (en ? "Buy tickets" : "Comprar boletos") : undefined}
        onMapa={MAPA_DISPONIBLE ? () => ir("pk-evento") : undefined}
        textoMapa={MAPA_DISPONIBLE ? (en ? "See the event map" : "Ver el mapa del evento") : undefined}
      />

      {/* ═══ 001 ¿QUÉ ES? (del brochure) ═══ */}
      <section id="pk-que-es" className="pk-sec pk-oscuro pk-que-es">
        <MotasDoradas donde="seccion" />
        <div className="pk-ancho">
          <Titulo n={1}>{capitulos[0][1]}</Titulo>
          <p className="pk-cond pk-que-es-palabra pk-rev"><span>ISEKAI</span> = {QUE_ES[en ? "en" : "es"].palabra}</p>
          <div className="pk-que-es-cuerpo">
            <div>
              <p className="pk-texto pk-rev mb-5 text-[15px] text-[#ece8f7]" style={{ ["--d" as string]: "120ms" }}>{QUE_ES[en ? "en" : "es"].p1}</p>
              <p className="pk-texto pk-rev mb-9" style={{ ["--d" as string]: "220ms" }}>{QUE_ES[en ? "en" : "es"].p2}</p>
              <div className="pk-pilares pk-rev pk-rev-hijos">
                {QUE_ES[en ? "en" : "es"].pilares.map((x, i) => (
                  <span key={x} className="pk-cond" style={{ ["--d" as string]: `${i * 120}ms` }}>{x}</span>
                ))}
              </div>
            </div>
            <div className="pk-ventana pk-rev">
              <Visor />
              <p className="pk-mono pk-ventana-cab">! {e.v2.sistemaAlerta}</p>
              <p className="pk-texto mb-7">{e.heroTexto}</p>
              <p className="pk-mono pk-etq mb-3">{e.v2.cuentaEtiqueta}</p>
              <Cuenta et={[e.v2.dias, e.v2.horas, e.v2.minutos, e.v2.segundos]} />
            </div>
          </div>
        </div>
      </section>

      {/* ═══ 002 CONCEPTO ═══ */}
      <section id="pk-concepto" className="pk-sec pk-concepto">
        {mundoBg && <img src={mundoBg} alt="" loading="lazy" className="pk-concepto-fondo" aria-hidden="true" />}
        <div className="pk-ancho relative">
          <Titulo n={2}>{capitulos[1][1]}</Titulo>
          <div className="pk-concepto-dos">
          <p className="pk-cond pk-concepto-titular pk-rev">{e.bienvenidaT1}<br /><span>{e.bienvenidaT2}</span></p>
          <div className="pk-concepto-cuerpo pk-rev" style={{ ["--d" as string]: "150ms" }}>
            <p className="pk-texto">{e.bienvenidaP1}</p>
            <p className="pk-texto">{e.bienvenidaP2}</p>
            <p className="pk-texto pk-concepto-frase">{e.bienvenidaFrase1} <b>{e.bienvenidaFrase2}</b></p>
          </div>
          </div>
        </div>
      </section>

      <Cinta items={en ? ["GATE OPEN", "RANK E → S", "+EXP", "RAID BOSS", "SHADOW ZONES", "AUG 14—15 2027"] : ["GATE ABIERTO", "RANGO E → S", "+EXP", "JEFE DE RAID", "ZONAS DE SOMBRA", "14—15 AGO 2027"]} />

      {/* ═══ 003 UNIVERSO: las reglas del mundo del Fest ═══ */}
      <section id="pk-universo" className="pk-sec pk-universo">
        <MotasDoradas donde="seccion" />
        <div className="pk-ancho">
          <div className="pk-cabeza">
          <Titulo n={3} intro={en ? "The rules on the other side of the portal." : "Las reglas al otro lado del portal."}>{capitulos[2][1]}</Titulo>
          <p className="pk-texto pk-rev text-[14.5px] text-[#e5e0f2]">{UNIVERSO[en ? "en" : "es"].intro}</p>
          </div>
          <div className="pk-glosario pk-rev pk-rev-hijos">
            {UNIVERSO[en ? "en" : "es"].items.map(([t, d], i) => {
              const Ico = UNIVERSO_ICONOS[i];
              return (
                <div key={i} className="pk-glosa" style={{ ["--d" as string]: `${i * 90}ms` }}>
                  <Visor />
                  <span className="pk-glosa-ico"><Ico size={22} /></span>
                  <span className="pk-mono pk-glosa-num">{n3(i + 1)}</span>
                  <b className="pk-cond">{t}</b>
                  <p className="pk-mono">{d}</p>
                  {/* Los Gates del Fest: las zonas del mapa del evento */}
                  {i === 0 && (
                    <div className="pk-glosa-zonas">
                      {FEST_ZONES.map((z, k) => (
                        <button key={z.id} onClick={() => ir("pk-evento")} style={{ ["--c" as string]: k % 2 ? "#c6a06a" : "#b51b43" }}>
                          <span className="pk-mono">{String(k + 1).padStart(2, "0")}</span>
                          {z.nombre}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="pk-g-nota">{UNIVERSO[en ? "en" : "es"].nota}</p>
        </div>
      </section>

      {/* ═══ 004 CÓMO FUNCIONA ═══ */}
      <section id="pk-como" className="pk-sec pk-oscuro">
        <div className="pk-ancho">
          <Titulo n={4} intro={en ? "Your ticket, the Gates, missions, ranks and the final battle, step by step." : "Tu boleto, los Gates, las misiones, los rangos y la batalla final, paso a paso."}>{capitulos[3][1]}</Titulo>
          <ComoFunciona pasos={PASOS[en ? "en" : "es"]} />
        </div>
      </section>

      <Cinta claro items={FEST_ZONES.map(z => z.nombre.toUpperCase())} />

      {/* ═══ 005 EL EVENTO: el mapa del Fest (plano real del recinto) ═══
          Toca una zona y se abre su ficha con el render, lo que se vive ahí y
          cómo puede sumar una marca. */}
      <section id="pk-evento" className="pk-sec pk-oscuro pk-evento">
        <div className={`pk-ancho ${MAPA_DISPONIBLE ? "" : "pk-evento-cuerpo"}`}>
          <div>
          <Titulo n={5} intro={MAPA_DISPONIBLE ? (en ? "Tap a zone on the map to see what it will look like." : "Toca una zona del mapa para ver cómo se verá.") : undefined}>{capitulos[4][1]}</Titulo>
          <a href="/stands" className="pk-hero-stands pk-stands-seccion">
            <Store size={17} strokeWidth={2} /> {MAPA_DISPONIBLE ? (en ? "Book your stand on the map" : "Reserva tu stand en el plano") : (en ? "Book your stand" : "Reserva tu stand")} <ChevronRight size={16} />
          </a>
          {MAPA_DISPONIBLE && (
            <button className="pk-mono pk-compartir-mapa" onClick={compartirMapa}>
              {mapaCopiado ? <Check size={14} /> : <Share2 size={14} />}
              {mapaCopiado ? (en ? "Link copied" : "Enlace copiado") : (en ? "Share the map" : "Compartir el mapa")}
            </button>
          )}
          </div>
          {!MAPA_DISPONIBLE && (
            <div className="pk-mapa-aviso pk-rev rounded-3xl border border-dashed border-white/20 bg-white/[0.04]">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ff3d9e]/15 text-[#ff3d9e]"><MapIcon size={22} /></span>
              <div>
                <p className="text-[19px] font-bold text-white">{en ? "We're working on the map" : "Estamos trabajando en el mapa"}</p>
                <p className="mt-2 text-[14.5px] leading-relaxed text-[#cfc9d8]">{en ? "We're fine-tuning the layout of the event to give you the best experience. The map with every zone will be available very soon." : "Estamos afinando la distribución del evento para darte la mejor experiencia. El mapa con todas las zonas estará disponible muy pronto."}</p>
              </div>
            </div>
          )}
        </div>
        {MAPA_DISPONIBLE && <div className="pk-rev"><FestMap /></div>}
      </section>

      {/* ═══ 005 INVITADOS: fichas de personaje ═══ */}
      <section id="pk-invitados" className="pk-sec pk-claro">
        <div className="pk-ancho">
          <div className="pk-cabeza">
          <Titulo claro n={6} intro={en ? "Tap a card to see their file." : "Toca una ficha para ver su información."}>{capitulos[5][1]}</Titulo>
          <div>
          <p className="pk-mono pk-etq-claro mb-2">● {e.invitadosTransmision}</p>
          <p className="pk-cond mb-3 text-[30px] leading-[0.95] text-[#0b0814] sm:text-5xl">{e.invitadosTitulo}</p>
          <p className="pk-mono text-[13px] leading-relaxed text-[#4b4460]">{e.invitadosTexto}</p>
          </div>
          </div>
          <div className="pk-vistas mb-4 flex items-center gap-3">
            <span className="pk-mono text-[11px] font-bold text-[#3b3450]">{en ? "CHANGE VIEW:" : "CAMBIAR VISTA:"}</span>
            <button className={`pk-vista ${!vistaRejilla ? "pk-vista-on" : ""}`} onClick={() => setVistaRejilla(false)} aria-label="Carril"><Square size={14} /></button>
            <button className={`pk-vista ${vistaRejilla ? "pk-vista-on" : ""}`} onClick={() => setVistaRejilla(true)} aria-label="Rejilla"><LayoutGrid size={14} /></button>
          </div>

          {!vistaRejilla ? (
            <div className="pk-cartas pk-rev">
              {invitados.map((g, i) => (
                <button key={g.n} className="pk-carta" onClick={() => setFicha(i)}>
                  <span className="pk-carta-arte">
                    {g.foto ? <img src={g.foto} alt={g.revelado ? g.nombre : ""} className={g.revelado ? "pk-foto-completa" : undefined} /> : <span className="pk-cond pk-carta-q">?</span>}
                    <span className="pk-carta-rango pk-cond">{g.rango}</span>
                  </span>
                  <span className="pk-carta-nombre pk-cond">{g.revelado ? g.nombre : `${e.artistaInvitado} ${String(g.n).padStart(2, "0")}`}</span>
                </button>
              ))}
              {Array.from({ length: bloqueados }, (_, i) => (
                <div key={`b${i}`} className="pk-carta pk-carta-bloq" aria-hidden="true">
                  <span className="pk-carta-arte"><Lock size={34} /></span>
                  <span className="pk-carta-nombre pk-cond">{e.clasificado}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="pk-rejilla">
              {invitados.map((g, i) => (
                <button key={g.n} className="pk-celda" onClick={() => setFicha(i)}>
                  {g.foto ? <img src={g.foto} alt="" /> : <span className="pk-cond">?</span>}
                </button>
              ))}
              {Array.from({ length: bloqueados }, (_, i) => <div key={i} className="pk-celda pk-celda-bloq" aria-hidden="true"><Lock size={16} /></div>)}
            </div>
          )}
          <p className="pk-mono mt-6 text-[12px] text-[#4b4460]">{e.nombresOcultos1} <b className="text-[#6d28d9]">{e.nombresOcultos2}</b></p>
        </div>
      </section>

      {ficha !== null && (() => {
        const g = invitados[ficha];
        return (
          <div className="pk-ficha">
            <div className="pk-ficha-cuerpo">
              <span className="pk-ficha-rayas" aria-hidden="true" />
              <div className={`pk-ficha-arte${g.revelado && g.foto ? " pk-ficha-arte-completa" : ""}`}>{g.foto ? <img src={g.foto} alt={g.revelado ? g.nombre : ""} /> : <span className="pk-cond">?</span>}</div>
              <div className="pk-ficha-info">
                {g.revelado
                  ? <p className="pk-cond pk-ficha-nombre text-[38px] leading-none text-[#6ff0ff]">{g.nombre}</p>
                  : <div className="text-[#6ff0ff]"><Descifrando etiqueta={e.descifrandoNombre} semilla={g.n} /></div>}
                <p className="pk-mono pk-ficha-chip">{g.titulo || e.artistaInvitado}</p>
                <p className="pk-mono mt-5 text-[11px] text-[#b9b2cc]">[ {e.v2.rango} ]</p>
                <p className="pk-cond pk-ficha-rango text-[30px] text-white">{g.rango}</p>
                <p className="pk-mono mt-4 text-[11px] text-[#b9b2cc]">[ {e.v2.estadoCazador} ]</p>
                <p className="pk-mono text-[13px] text-[#4ade80]">{e.v2.confirmado}</p>
                <p className="pk-mono pk-ficha-texto mt-5 text-[12.5px] leading-relaxed text-[#d8d2e8]">{e.invitadosTexto}</p>
              </div>
            </div>
            <div className="pk-ficha-nav">
              <button onClick={() => setFicha((ficha - 1 + invitados.length) % invitados.length)}><ChevronLeft size={16} /> {en ? "PREV" : "ANTERIOR"}</button>
              <button onClick={() => setFicha(null)} aria-label={en ? "Close" : "Cerrar"}><X size={18} /></button>
              <button onClick={() => setFicha((ficha + 1) % invitados.length)}>{en ? "NEXT" : "SIGUIENTE"} <ChevronRight size={16} /></button>
            </div>
          </div>
        );
      })()}

      {/* ═══ 006 RANGOS: metas con sello CLEAR! ═══ */}
      <section id="pk-rangos" className="pk-sec pk-oscuro">
        <MotasDoradas donde="seccion" />
        <div className="pk-ancho">
          <div className="pk-cabeza">
          <Titulo n={7} intro={en ? "Try it: tap the missions and watch your rank go up." : "Pruébalo: toca las misiones y mira cómo subes de rango."}>{capitulos[6][1]}</Titulo>
          <div>
          <p className="pk-mono pk-etq mb-2">{e.sistemaEtiqueta}</p>
          <p className="pk-cond mb-3 text-[30px] leading-[0.95] text-white sm:text-5xl">{e.sistemaTitulo}</p>
          <p className="pk-texto">{e.sistemaTexto}</p>
          </div>
          </div>

          <div className="pk-rangos-cuerpo">
          <div className="pk-sim pk-rev">
            <div className="pk-sim-cab">
              <span className="pk-cond pk-sim-letra" style={{ color: RANGOS[nivel].color }}>{RANGOS[nivel].r}</span>
              <div className="min-w-0 flex-1">
                <p className="pk-mono text-[10px] uppercase tracking-[0.2em] text-[#8b84a3]">{e.pruebalo}</p>
                <p className="pk-cond text-[22px] leading-tight text-white">{RANGOS[nivel].nombre} · {xp} EXP</p>
                <span className="pk-sim-barra"><i style={{ width: `${progreso}%`, background: RANGOS[nivel].color }} /></span>
              </div>
            </div>
            <ul className="pk-misiones">
              {e.listaMisiones.items.map((m, i) => {
                const h = hechas.includes(i);
                return (
                  <li key={i}>
                    <button disabled={h} onClick={() => setHechas(x => [...x, i])} className={h ? "pk-mision-hecha" : ""}>
                      <span className="pk-mono pk-mision-xp">+{m.xp}</span>
                      <span className="min-w-0 flex-1 text-left">
                        <b>{m.t}</b>
                        <span className="pk-mono">{e.listaMisiones.estacion}: {m.z}</span>
                      </span>
                      <span className="pk-mono pk-mision-estado">{h ? e.listaMisiones.hecha : e.listaMisiones.completar}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {hechas.length > 0 && <button className="pk-mono pk-reiniciar" onClick={() => setHechas([])}>{e.reiniciar}</button>}
          </div>

          <div className="pk-metas pk-rev pk-rev-hijos">
            {RANGOS.map((x, i) => (
              <div key={x.r} className={`pk-meta ${xp >= UMBRALES[i] && i > 0 ? "pk-meta-ok" : ""}`} style={{ ["--c" as string]: x.color, ["--d" as string]: `${i * 80}ms` }}>
                {xp >= UMBRALES[i] && i > 0 && <span className="pk-clear pk-cond">CLEAR!</span>}
                <span className="pk-cond pk-meta-letra">{x.r}</span>
                <span className="min-w-0 flex-1">
                  <b className="pk-cond">{x.nombre}</b>
                  <span className="pk-mono">{x.desc}</span>
                </span>
                <span className="pk-mono pk-meta-xp">{UMBRALES[i]} EXP</span>
              </div>
            ))}
          </div>
          </div>
          {/* Lo que se llevan al llegar al último rango */}
          <div className="pk-recompensa pk-rev">
            <Visor />
            <p className="pk-mono pk-recompensa-etq">{en ? "[ WHAT YOU GET AT RANK S ]" : "[ LO QUE TE LLEVAS EN RANGO S ]"}</p>
            <div className="pk-recompensa-grid">
              <div className="pk-premio-caja">
                {premioImg && <img src={premioImg} alt="" loading="lazy" />}
                <span className="pk-premio-candado"><Lock size={28} /></span>
                <span className="pk-mono pk-premio-clas">{e.clasificado}</span>
              </div>
              <div>
                <p className="pk-cond mb-3 text-[28px] leading-[0.95] text-white sm:text-4xl">{e.premioTitulo1} {e.premioTitulo2}</p>
                <p className="pk-texto mb-5">{e.premioTexto}</p>
                <dl className="pk-spec">
                  <div><dt>{en ? "Piece" : "Pieza"}</dt><dd>{e.premioPieza} — {e.premioPiezaTexto}</dd></div>
                  <div><dt>{en ? "Value" : "Valor"}</dt><dd className="text-[#ff5d7a]">{e.premioValor}</dd></div>
                  <div><dt>{en ? "Which one?" : "¿Cuál?"}</dt><dd>{e.premioQue} <b className="text-[#ff5d7a]">{e.premioSistema}</b></dd></div>
                </dl>
              </div>
            </div>
          </div>

          <p className="pk-cond pk-reto text-center text-[34px] leading-none text-white sm:text-6xl">{e.serasCapaz1} <span className="text-[#ff3d5e]">{e.serasCapaz2}</span>?</p>
        </div>
      </section>

      {/* ═══ 008 EL JEFE: entrar a la mazmorra ═══ */}
      <div id="pk-raid" className="pk-raid">
        <div className="pk-sec pk-oscuro pb-0">
          <div className="pk-ancho">
            <Titulo n={8} intro={en ? "Enter the dungeon and choose your boss: the Gate Guardian or Koi-sama." : "Entra a la mazmorra y elige a tu jefe: el Guardián del Portal o Koi-sama."}>{capitulos[7][1]}</Titulo>
          </div>
        </div>
        <MazmorraJefe en={en} avisos={[...(raidLibre ? [e.v2.raidLibrePuerta] : []), ...(invitado && !isAuthenticated ? [e.v2.raidInvInvitado] : [])]} jefes={[
          {
            clave: "guardian", nombre: en ? "The Gate Guardian" : "El Guardián del Portal", rango: "S", color: "#f43f5e",
            tipo: en ? "Community raid" : "Raid comunitario",
            detalle: raidLibre
              ? (en ? "Today only: no attack limit and no timer. Everyone's hits add up." : "Solo por hoy: sin límite de ataques ni de tiempo. Los golpes de todos se suman.")
              : (en ? "One attack a day. Everyone's hits add up." : "Un ataque al día. Los golpes de todos se suman."),
            aparicion: en ? "BOSS DETECTED" : "JEFE DETECTADO",
            imagen: s("wf_raid_jefe"),
            render: onEstado => <RaidJefe
              onEstado={onEstado}
              t={e.v2}
              imagen={s("wf_raid_jefe")}
              recompensa={(en ? s("wf_raid_recompensa_en") : s("wf_raid_recompensa"))}
              recompensaImg={s("wf_raid_recompensa_img")}
              numero={<span className="pk-mono text-[10px] text-[#8b84a3]">008</span>}
            />,
          },
          {
            clave: "koi", nombre: "Koi-sama", rango: "A", color: "#22d3ee",
            tipo: en ? "Live battle" : "Batalla en vivo",
            detalle: koiLibre
              ? (en ? "Freed from corruption. See who landed the final blow." : "Liberado de la corrupción. Mira quién dio el golpe final.")
              : (en ? "A corrupted koi. Everyone at once, no hit limit: free it with the final blow." : "Un koi corrompido. Todos a la vez, sin límite de golpes: libéralo con el golpe final."),
            completado: koiLibre,
            historia: en ? {
              titulo: "The corrupted koi",
              lineas: [
                "An unknown portal opened above the sacred pond.",
                "An evil spirit came out of it, seized the spirit koi and corrupted it.",
                "Its light went out. Now it swims bound to the darkness.",
                "Hunters: our duty is to fight the evil spirit and free the koi from its chains.",
              ],
              aceptar: "Accept the mission",
            } : {
              titulo: "El koi corrompido",
              lineas: [
                "Un portal desconocido se abrió sobre el estanque sagrado.",
                "De él salió un espíritu maligno que se apoderó del koi espiritual y lo corrompió.",
                "Su luz se apagó. Ahora nada atado a la oscuridad.",
                "Cazadores: nuestro deber es luchar contra ese espíritu maligno y liberar al koi de sus ataduras.",
              ],
              aceptar: "Aceptar la misión",
            },
            aparicion: en ? "KOI-SAMA AWAKENS" : "KOI-SAMA DESPIERTA",
            imagen: s("wf_boss_koi"),
            arte: <KoiVivo posa corrupto className="pk-koi-dibujo" />,
            render: onEstado => <KoiBatalla en={en} imagen={s("wf_boss_koi")} onEstado={onEstado} />,
          },
        ]} />
      </div>

      {/* ═══ MARCAS ALIADAS: cada una abre su perfil ═══ */}
      <MarcasAliadas en={en} />

      {/* ═══ 009 ACCESO ═══ */}
      <section id="pk-acceso" className="pk-sec pk-acceso">
        <MotasDoradas donde="seccion" />
        <div className="pk-ancho">
          <Titulo n={9}>{capitulos[8][1]}</Titulo>
          <div className="pk-ventana pk-rev">
            <Visor />
            <p className="pk-mono pk-ventana-cab">{e.listaEtiqueta}</p>
            <div className="pk-acceso-cuerpo">
            <div>
            <p className="pk-cond mb-3 text-[30px] leading-[0.95] text-white sm:text-5xl">{e.listaTitulo}</p>
            <p className="pk-texto">{e.listaTexto}</p>
            </div>
            {suscrito ? (
              <p className="pk-mono rounded border border-[#4ade80]/40 bg-[#4ade80]/10 px-4 py-3 text-[13px] text-[#bbf7d0]">{e.listaHecho}</p>
            ) : (
              <form className="pk-form" onSubmit={ev => { ev.preventDefault(); suscribir.mutate({ email: email.trim(), source: "worldfest", ...antiSpam.fields() }); }}>
                <antiSpam.HoneyPot />
                <input type="email" required value={email} onChange={ev => setEmail(ev.target.value)} placeholder={e.v2.correo} />
                <button type="submit" disabled={suscribir.isPending}>{suscribir.isPending ? "..." : e.listaBoton}</button>
              </form>
            )}
            </div>
          </div>
        </div>
      </section>

      {/* Pie con enlaces en bloques */}
      <footer className="pk-pie">
        <div className="pk-ancho pk-pie-cab">
          {logo ? <img src={logo} alt="Isekai World" className="h-10 w-auto" /> : <p className="pk-cond text-3xl">ISEKAI WORLD</p>}
          <p className="pk-mono text-[11px] text-[#8b84a3]">{e.heroFecha} · {e.heroLugar}</p>
        </div>
        <div className="pk-pie-enlaces">
          <Link href="/tienda">{en ? "Isekai World Store" : "Tienda Isekai World"} <ChevronRight size={14} /></Link>
          <a href="/worldfest/pass">{en ? "Try the Level Pass" : "Probar el Level Pass"} <ChevronRight size={14} /></a>
          {instagram && <a href={`https://ig.me/m/${instagram}`} target="_blank" rel="noopener noreferrer"><span><Instagram size={15} /> {cotizar}</span> <ChevronRight size={14} /></a>}
        </div>
        <AvisoPropiedadIntelectual />
      </footer>

      {/* Barra fija abajo */}
      <div className={`pk-barra ${barra && lista ? "pk-barra-on" : ""}`}>
        <span className="pk-mono pk-barra-etq">{en ? "EARLY ACCESS" : "ACCESO ANTICIPADO"}</span>
        <Link href="/stands" className="pk-barra-stand"><Store size={15} strokeWidth={2.2} /> {en ? "Book your stand" : "Reserva tu stand"}</Link>
        <button onClick={() => ir("pk-acceso")}>{e.ctaAviso}</button>
        {instagram && (
          <a href={`https://ig.me/m/${instagram}`} target="_blank" rel="noopener noreferrer" className="pk-barra-ig" aria-label={en ? "Get a quote on Instagram" : "Cotizar por Instagram"}>
            <Instagram size={20} /> <span>{cotizar}</span>
          </a>
        )}
      </div>
    </div>
  );
}

/** Franja de marcas aliadas: logos que llevan a su perfil (/marcas/ID). Sin marcas no se muestra */
function MarcasAliadas({ en }: { en: boolean }) {
  const { data = [] } = trpc.patrocinantes.publicos.useQuery(undefined, { staleTime: 5 * 60_000 });
  if (data.length === 0) return null;
  const conBeneficio = data.filter((m: any) => m.beneficio).length;
  return (
    <section id="pk-marcas" className="pk-sec pk-oscuro" aria-labelledby="pk-marcas-titulo">
      <div className="pk-ancho pk-marcas-cuerpo">
        <p className="pk-mono pk-etq mb-2">{en ? "ALLIED BRANDS" : "MARCAS ALIADAS"}</p>
        <h2 id="pk-marcas-titulo" className="pk-cond mb-3 text-[30px] leading-[0.95] text-white sm:text-5xl">{en ? "They make the Fest possible" : "Hacen posible el Fest"}</h2>
        <p className="pk-texto">
          {en ? "Tap a brand to see what they do, where to find them and their socials." : "Toca una marca para ver qué hacen, dónde encontrarlas y sus redes."}
          {conBeneficio > 0 && (en ? ` ${conBeneficio} with perks for Level Pass holders.` : ` ${conBeneficio} con beneficios para quien tiene su Level Pass.`)}
        </p>
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {data.slice(0, 12).map((m: any) => (
            <li key={m.id}>
              <Link href={`/marcas/${m.id}`} className="group flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-center transition-colors hover:border-white/30">
                <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl bg-black/40">
                  {(m.logoUrl || m.imagenUrl) ? <img src={m.logoUrl || m.imagenUrl} alt="" loading="lazy" className={`h-full w-full ${m.logoUrl ? "object-contain p-[12%]" : "object-cover"}`} /> : <span className="pk-cond text-3xl text-white/60">{m.nombre.charAt(0)}</span>}
                </span>
                <span className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-white">{m.nombre}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/marcas" className="pk-mono mt-6 inline-flex items-center gap-1.5 text-[12px] font-bold text-[#6ff0ff] hover:underline">{en ? "SEE ALL BRANDS" : "VER TODAS LAS MARCAS"} <ChevronRight size={14} /></Link>
      </div>
    </section>
  );
}
