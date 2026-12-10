import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "wouter";
import { BadgeCheck, Camera, ChevronLeft, ChevronRight, Facebook, Grid3x3, Instagram, Mail, Share2, Twitter, User, X, Youtube } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { galeriaComoLista } from "@/lib/galeria";
import { Cargando } from "@/components/portal";

/**
 * Perfil público de un cosplayer del Guild, con la estructura de un perfil
 * de Instagram: cabecera con foto y cifras, biografía, botones, redes como
 * «destacadas» y sus fotos en cuadrícula. Al tocar una foto se abre a
 * pantalla completa y se pasa de una a otra deslizando.
 *
 * El nivel del cosplayer no se muestra en público a propósito: todos son
 * «Cosplayer oficial», para que nadie se sienta por debajo de otro.
 */

type Red = "instagram" | "tiktok" | "youtube" | "facebook" | "twitter";

function TikTokIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`fill-current ${className}`} aria-hidden>
      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.18 8.18 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z" />
    </svg>
  );
}

const REDES: { key: Red; label: string; Icono: (p: { className?: string }) => React.ReactElement; base: string }[] = [
  { key: "instagram", label: "Instagram", Icono: p => <Instagram {...p} aria-hidden />, base: "https://instagram.com/" },
  { key: "tiktok", label: "TikTok", Icono: TikTokIcon, base: "https://www.tiktok.com/@" },
  { key: "youtube", label: "YouTube", Icono: p => <Youtube {...p} aria-hidden />, base: "https://www.youtube.com/@" },
  { key: "facebook", label: "Facebook", Icono: p => <Facebook {...p} aria-hidden />, base: "https://facebook.com/" },
  { key: "twitter", label: "X", Icono: p => <Twitter {...p} aria-hidden />, base: "https://x.com/" },
];

/** Acepta el enlace completo o solo el usuario («@kira», «kira») */
function enlaceDeRed(base: string, valor: string): string | null {
  const v = valor.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[\w.-]+\.(com|net|tv|be)\//i.test(v)) return `https://${v}`;
  const usuario = v.replace(/^@+/, "").replace(/[^\w.\-]/g, "");
  return usuario ? base + usuario : null;
}

const compacto = (n: number) => new Intl.NumberFormat("es-ES", { notation: "compact", maximumFractionDigits: 1 }).format(n);

function Cifra({ n, texto }: { n: string; texto: string }) {
  return (
    <li className="flex flex-col items-center sm:flex-row sm:items-baseline sm:gap-1.5">
      <span className="font-pt-display text-[17px] font-bold tabular-nums text-pt-texto sm:text-[16px]">{n}</span>
      <span className="text-[13px] text-pt-texto-2 sm:text-[15px]">{texto}</span>
    </li>
  );
}

/** Foto a pantalla completa: flechas, teclado y deslizar con el dedo */
function Visor({ fotos, inicio, nombre, usuario, foto, alCerrar }: { fotos: string[]; inicio: number; nombre: string; usuario: string; foto: string | null; alCerrar: () => void }) {
  const [i, setI] = useState(inicio);
  const toque = useRef<number | null>(null);
  const cerrarRef = useRef<HTMLButtonElement>(null);
  const ir = useCallback((d: number) => setI(x => (x + d + fotos.length) % fotos.length), [fotos.length]);
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    cerrarRef.current?.focus();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") alCerrar();
      else if (e.key === "ArrowRight") ir(1);
      else if (e.key === "ArrowLeft") ir(-1);
    };
    window.addEventListener("keydown", tecla);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", tecla); document.body.style.overflow = overflow; antes?.focus?.(); };
  }, [alCerrar, ir]);
  // La siguiente foto ya cargada: deslizar no espera
  useEffect(() => { if (fotos.length > 1) { const im = new Image(); im.src = fotos[(i + 1) % fotos.length]; } }, [i, fotos]);

  return (
    <div className="fixed inset-0 z-[120] flex flex-col" role="dialog" aria-modal="true" aria-label={`Fotos de ${nombre}`}
      style={{ background: "rgba(0,0,0,0.96)", paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="h-8 w-8 shrink-0 overflow-hidden rounded-full bg-pt-hundido">{foto && <img src={foto} alt="" className="h-full w-full object-cover" />}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 truncate text-[14px] font-semibold text-pt-texto">{usuario}<BadgeCheck className="h-4 w-4 shrink-0 text-pt-magenta-texto" aria-label="Cosplayer oficial" /></span>
          <span className="block text-[12px] text-pt-tenue tabular-nums" aria-live="polite">{i + 1} de {fotos.length}</span>
        </span>
        <button ref={cerrarRef} type="button" onClick={alCerrar} className="flex h-11 w-11 items-center justify-center rounded-full text-pt-texto hover:bg-white/10" aria-label="Cerrar"><X className="h-6 w-6" aria-hidden /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center"
        onPointerDown={e => { toque.current = e.clientX; }}
        onPointerUp={e => { if (toque.current === null) return; const d = e.clientX - toque.current; toque.current = null; if (Math.abs(d) > 45) ir(d < 0 ? 1 : -1); }}
        onPointerCancel={() => { toque.current = null; }}>
        <img key={i} src={fotos[i]} alt={`${nombre}, foto ${i + 1} de ${fotos.length}`} className="pt-entra max-h-full max-w-full select-none object-contain" draggable={false} />
        {fotos.length > 1 && (
          <>
            <button type="button" onClick={() => ir(-1)} className="absolute left-2 top-1/2 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#0b0a10] shadow-lg sm:flex" aria-label="Foto anterior"><ChevronLeft className="h-6 w-6" aria-hidden /></button>
            <button type="button" onClick={() => ir(1)} className="absolute right-2 top-1/2 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#0b0a10] shadow-lg sm:flex" aria-label="Foto siguiente"><ChevronRight className="h-6 w-6" aria-hidden /></button>
          </>
        )}
      </div>
      {fotos.length > 1 && (
        <div className="flex justify-center gap-1.5 py-4" aria-hidden>
          {fotos.map((_, k) => <span key={k} className={`h-1.5 rounded-full transition-all ${k === i ? "w-4 bg-pt-magenta" : "w-1.5 bg-white/30"}`} />)}
        </div>
      )}
    </div>
  );
}

export default function CosplayProfile() {
  const params = useParams<{ username: string }>();
  const username = params.username ?? "";
  const [abierta, setAbierta] = useState<number | null>(null);
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const { data: todos = [] } = trpc.cosplay.getApprovedCosplayers.useQuery();
  const { data: c, isLoading } = trpc.cosplay.getCosplayerByUsername.useQuery({ username }, { enabled: !!username });

  useEffect(() => { if (c) document.title = `${c.artisticName} (@${c.username ?? username}) · Isekai Cosplay Guild`; }, [c, username]);

  if (isLoading) return <div className="pt"><Cargando texto="Cargando el perfil" /></div>;
  if (!c) {
    return (
      <div className="pt flex min-h-[70dvh] items-center justify-center px-5">
        <div className="text-center">
          <User className="mx-auto h-10 w-10 text-pt-tenue" aria-hidden />
          <h1 className="pt-titulo mt-4 text-[22px]">Este perfil no está disponible</h1>
          <p className="mt-2 text-[14px] text-pt-texto-2">Puede que el enlace esté mal o que el cosplayer ya no forme parte del Guild.</p>
          <Link href="/cosplay/guild" className="pt-boton pt-boton--primario mt-6">Ver todos los cosplayers</Link>
        </div>
      </div>
    );
  }

  const fotos = galeriaComoLista(c.gallery);
  const usuario = c.username ?? username;
  const redes = REDES.map(r => ({ ...r, url: enlaceDeRed(r.base, (c as any)[r.key] ?? "") })).filter((r): r is typeof r & { url: string } => !!r.url);
  const principal = redes.find(r => r.key === "instagram") ?? redes[0];
  const fondo = c.bannerImage || ajustes?.["textura_fondo"] || "";

  const compartir = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: `${c.artisticName} · Isekai Cosplay Guild`, url }); return; }
      await navigator.clipboard.writeText(url);
      toast.success("Enlace del perfil copiado");
    } catch { /* el usuario canceló */ }
  };
  const booking = `mailto:hola@isekaiworld.co?subject=${encodeURIComponent(`Booking — ${c.artisticName}`)}&body=${encodeURIComponent(`Hola, me gustaría contratar a ${c.artisticName}.\n\nTipo de evento:\nFecha:\nCiudad:\nDetalles:\n`)}`;

  // Otros miembros, al azar pero estable para este perfil (las fotos no saltan al recargar datos)
  const semilla = (c.artisticName ?? "").split("").reduce((a: number, ch: string) => a + ch.charCodeAt(0), 0);
  const otros = (todos as { id: number; artisticName: string; photo: string | null; username: string | null }[])
    .filter(o => o.id !== c.id)
    .map(o => ({ o, peso: (o.id * 9301 + semilla * 49297) % 233280 }))
    .sort((a, b) => a.peso - b.peso).slice(0, 8).map(x => x.o);

  return (
    <div className="pt relative overflow-hidden pb-16">
      {/* El fondo del cosplayer (su portada) apenas insinuado detrás de la cabecera */}
      {fondo && (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[420px]"
          style={{ backgroundImage: `url(${fondo})`, backgroundSize: "cover", backgroundPosition: "center top", opacity: 0.22, filter: "blur(2px) saturate(1.1)",
            maskImage: "linear-gradient(to bottom, #000 0%, transparent 100%)", WebkitMaskImage: "linear-gradient(to bottom, #000 0%, transparent 100%)" }} />
      )}

      <div className="relative mx-auto w-full max-w-[935px] px-4 sm:px-6">
        {/* Barra superior, como el nombre de usuario arriba en Instagram */}
        <div className="flex h-14 items-center gap-2">
          <Link href="/cosplay/guild" className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-pt-texto hover:bg-white/[0.06]" aria-label="Volver al Cosplay Guild"><ChevronLeft className="h-6 w-6" aria-hidden /></Link>
          <p className="flex min-w-0 flex-1 items-center gap-1 text-[16px] font-semibold text-pt-texto">
            <span className="truncate">{usuario}</span>
            <BadgeCheck className="h-[18px] w-[18px] shrink-0 text-pt-magenta-texto" aria-label="Cosplayer oficial del Guild" />
          </p>
          <button type="button" onClick={() => void compartir()} className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full text-pt-texto hover:bg-white/[0.06]" aria-label="Compartir perfil"><Share2 className="h-5 w-5" aria-hidden /></button>
        </div>

        {/* Cabecera */}
        <header className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-4 sm:mt-6 sm:grid-cols-[auto_1fr] sm:items-start sm:gap-x-16">
          <div className="rounded-full p-[3px] sm:row-span-3 sm:ml-8" style={{ background: "var(--pt-portal)" }}>
            <div className="rounded-full bg-pt-fondo p-[3px]">
              <div className="h-[84px] w-[84px] overflow-hidden rounded-full bg-pt-hundido sm:h-[150px] sm:w-[150px]">
                {c.photo ? <img src={c.photo} alt={`Foto de ${c.artisticName}`} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center"><User className="h-9 w-9 text-pt-tenue" aria-hidden /></div>}
              </div>
            </div>
          </div>

          <div className="min-w-0">
            <h1 className="hidden font-pt-display text-[22px] font-bold text-pt-texto sm:block" style={{ fontStretch: "105%" }}>{c.artisticName}</h1>
            <ul className="flex justify-around sm:mt-4 sm:justify-start sm:gap-10" aria-label="En cifras">
              <Cifra n={String(fotos.length)} texto={fotos.length === 1 ? "foto" : "fotos"} />
              {(c.totalFollowers ?? 0) > 0 && <Cifra n={compacto(c.totalFollowers ?? 0)} texto="seguidores" />}
              <Cifra n={String(c.misiones ?? 0)} texto={c.misiones === 1 ? "misión" : "misiones"} />
            </ul>
          </div>

          {/* Nombre y biografía */}
          <div className="col-span-2 sm:col-span-1">
            <p className="text-[14px] font-semibold text-pt-texto sm:hidden">{c.artisticName}</p>
            <p className="text-[13px] text-pt-tenue sm:text-[14px]">Cosplayer oficial · Isekai Cosplay Guild</p>
            {c.bio && <p className="mt-1.5 max-w-[60ch] whitespace-pre-line text-[14px] leading-relaxed text-pt-texto-2">{c.bio}</p>}
          </div>

          {/* Botones */}
          <div className="col-span-2 flex gap-2 sm:col-span-1">
            {principal && (
              <a href={principal.url} target="_blank" rel="noopener noreferrer" className="pt-boton pt-boton--primario pt-boton--chico flex-1 sm:flex-none sm:px-6">
                Seguir en {principal.label}
              </a>
            )}
            <a href={booking} className="pt-boton pt-boton--secundario pt-boton--chico flex-1 sm:flex-none sm:px-6"><Mail aria-hidden /> Booking</a>
          </div>
        </header>

        {/* Redes como «destacadas» */}
        {redes.length > 0 && (
          <nav aria-label="Redes sociales" className="-mx-4 mt-7 overflow-x-auto px-4 sm:mx-0 sm:mt-10 sm:px-0">
            <ul className="flex gap-4 sm:gap-10 sm:pl-8">
              {redes.map(r => (
                <li key={r.key}>
                  <a href={r.url} target="_blank" rel="noopener noreferrer" className="group flex w-[68px] flex-col items-center gap-1.5 sm:w-[86px]">
                    <span className="flex h-[64px] w-[64px] items-center justify-center rounded-full border border-pt-linea bg-pt-capa p-[3px] transition-colors group-hover:border-pt-magenta sm:h-[78px] sm:w-[78px]">
                      <span className="flex h-full w-full items-center justify-center rounded-full bg-pt-hundido text-pt-texto"><r.Icono className="h-6 w-6" /></span>
                    </span>
                    <span className="max-w-full truncate text-[12px] text-pt-texto">{r.label}</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {/* Pestaña de publicaciones */}
        <div className="mt-6 border-t border-pt-linea sm:mt-10" role="tablist" aria-label="Contenido del perfil">
          <div className="flex justify-center">
            <span role="tab" aria-selected="true" className="-mt-px flex items-center gap-2 border-t border-pt-texto px-6 py-3 text-[12px] font-semibold uppercase tracking-[0.12em] text-pt-texto">
              <Grid3x3 className="h-4 w-4" aria-hidden /> Fotos
            </span>
          </div>
        </div>

        {fotos.length === 0 ? (
          <div className="flex flex-col items-center py-16 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-pt-texto-2 text-pt-texto-2"><Camera className="h-7 w-7" aria-hidden /></span>
            <p className="mt-4 font-pt-display text-[20px] font-bold text-pt-texto">Aún no hay fotos</p>
          </div>
        ) : (
          <ul className="-mx-4 grid grid-cols-3 gap-[3px] sm:mx-0 sm:gap-1">
            {fotos.map((f, k) => (
              <li key={`${f}-${k}`}>
                <button type="button" onClick={() => setAbierta(k)} className="group relative block aspect-[3/4] w-full overflow-hidden bg-pt-hundido focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pt-magenta" aria-label={`Ver foto ${k + 1} de ${c.artisticName}`}>
                  <img src={f} alt="" loading={k < 6 ? "eager" : "lazy"} decoding="async" className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none" />
                  <span aria-hidden className="absolute inset-0 bg-black/0 transition-colors group-hover:bg-black/20" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Sugerencias, como «Sugerencias para ti» */}
        {otros.length > 0 && (
          <section className="mt-14" aria-labelledby="sugerencias">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="sugerencias" className="text-[15px] font-semibold text-pt-texto">Más cosplayers del Guild</h2>
              <Link href="/cosplay/guild" className="text-[14px] font-semibold text-pt-magenta-texto hover:underline">Ver todos</Link>
            </div>
            <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
              {otros.map(o => (
                <li key={o.id} className="snap-start">
                  <Link href={`/cosplay/guild/${o.username ?? o.id}`} className="pt-tarjeta pt-tocable flex w-[156px] flex-col items-center px-3 py-5 text-center">
                    <span className="h-[72px] w-[72px] overflow-hidden rounded-full bg-pt-hundido">
                      {o.photo ? <img src={o.photo} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center"><User className="h-7 w-7 text-pt-tenue" aria-hidden /></span>}
                    </span>
                    <span className="mt-3 flex w-full items-center justify-center gap-1 text-[14px] font-semibold text-pt-texto"><span className="truncate">{o.artisticName}</span><BadgeCheck className="h-3.5 w-3.5 shrink-0 text-pt-magenta-texto" aria-hidden /></span>
                    <span className="text-[12px] text-pt-tenue">Cosplayer oficial</span>
                    <span className="pt-boton pt-boton--secundario pt-boton--chico mt-3 w-full">Ver perfil</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {abierta !== null && fotos.length > 0 && (
        <Visor fotos={fotos} inicio={abierta} nombre={c.artisticName} usuario={usuario} foto={c.photo} alCerrar={() => setAbierta(null)} />
      )}
    </div>
  );
}
