import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Facebook, Gift, Globe, Instagram, MapPin, MessageCircle, Music2, Search, Store, Twitter, Youtube } from "lucide-react";
import { Aviso, Chip, Encabezado, Vacio } from "@/components/portal";
import { trpc } from "@/lib/trpc";

/**
 * Las marcas aliadas del Fest, dentro del Level Pass.
 *
 * La lista muestra cada marca con su logo, su categoría y, si tiene, el
 * beneficio para los asistentes. Al tocarla se abre su perfil: portada,
 * qué hacen, dónde encontrarlas en el evento y sus redes.
 *
 * Cada perfil abierto cuenta como un toque para la marca (con el mismo
 * límite por red que los banners: nadie puede inflar sus números).
 */

export type Marca = {
  id: number; nombre: string; imagenUrl: string; enlace: string | null;
  logoUrl?: string | null; descripcion?: string | null; categoria?: string | null; beneficio?: string | null; ubicacion?: string | null;
  instagram?: string | null; tiktok?: string | null; facebook?: string | null; youtube?: string | null; x?: string | null; whatsapp?: string | null;
};

const REDES = [
  { k: "instagram", t: "Instagram", Icono: Instagram },
  { k: "tiktok", t: "TikTok", Icono: Music2 },
  { k: "facebook", t: "Facebook", Icono: Facebook },
  { k: "youtube", t: "YouTube", Icono: Youtube },
  { k: "x", t: "X", Icono: Twitter },
  { k: "whatsapp", t: "WhatsApp", Icono: MessageCircle },
] as const;

/** Logo cuadrado; si la marca no subió uno, el banner recortado; si tampoco, su inicial */
function Logo({ m, tamano }: { m: Marca; tamano: number }) {
  const src = m.logoUrl || m.imagenUrl;
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-pt border border-pt-linea bg-pt-hundido" style={{ width: tamano, height: tamano }}>
      {src ? <img src={src} alt="" className={`h-full w-full ${m.logoUrl ? "object-contain p-[10%]" : "object-cover"}`} loading="lazy" />
        : <span className="pt-cifra text-pt-tenue" style={{ fontSize: tamano * 0.4 }}>{m.nombre.trim().charAt(0).toUpperCase()}</span>}
    </span>
  );
}

export function ListaMarcas({ marcas, cargando, abrir }: { marcas: Marca[]; cargando: boolean; abrir: (id: number) => void }) {
  const [categoria, setCategoria] = useState<string | null>(null);
  const [buscar, setBuscar] = useState("");
  const categorias = useMemo(() => Array.from(new Set(marcas.map(m => m.categoria?.trim()).filter(Boolean) as string[])).sort((a, b) => a.localeCompare(b, "es")), [marcas]);
  const q = buscar.trim().toLowerCase();
  const visibles = marcas.filter(m => (!categoria || m.categoria?.trim() === categoria) && (!q || `${m.nombre} ${m.categoria ?? ""} ${m.descripcion ?? ""}`.toLowerCase().includes(q)));
  const conBeneficio = marcas.filter(m => m.beneficio).length;

  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Isekai World Fest" titulo="Marcas aliadas">
        Las marcas que hacen posible el Fest. Toca una para ver qué ofrecen, dónde están y sus redes.
        {conBeneficio > 0 && <> <strong className="text-pt-oro">{conBeneficio} {conBeneficio === 1 ? "tiene un beneficio" : "tienen beneficios"} para ti.</strong></>}
      </Encabezado>

      {marcas.length > 6 && (
        <label className="relative block">
          <span className="sr-only">Buscar una marca</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-pt-tenue" aria-hidden />
          <input type="search" value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Buscar una marca" className="pt-entrada !pl-11" />
        </label>
      )}
      {categorias.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Filtrar por categoría">
          {[null, ...categorias].map(c => (
            <button key={c ?? "todas"} type="button" aria-pressed={categoria === c} onClick={() => setCategoria(c)} className="pt-opcion shrink-0 !min-h-[40px] !py-0">{c ?? "Todas"}</button>
          ))}
        </div>
      )}

      {cargando ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[0, 1, 2, 3].map(k => <div key={k} className="pt-esqueleto h-[190px] !rounded-pt-l" />)}</div>
      ) : marcas.length === 0 ? (
        <Vacio icono={<Store aria-hidden />} titulo="Pronto conocerás a las marcas aliadas">Aquí aparecerán con sus beneficios para ti y sus redes.</Vacio>
      ) : visibles.length === 0 ? (
        <Vacio icono={<Search aria-hidden />} titulo="Ninguna marca coincide">Prueba con otra palabra u otra categoría.</Vacio>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {visibles.map(m => (
            <li key={m.id}>
              <button type="button" onClick={() => abrir(m.id)} className="pt-tarjeta pt-tocable flex h-full w-full flex-col items-center p-4 text-center sm:p-5">
                <Logo m={m} tamano={76} />
                <span className="pt-titulo mt-3 text-[16px]" style={{ overflowWrap: "anywhere" }}>{m.nombre}</span>
                {m.categoria && <span className="mt-1 text-[12px] text-pt-tenue">{m.categoria}</span>}
                {m.beneficio && <Chip tono="oro" icono={<Gift aria-hidden />} className="mt-3 max-w-full"><span className="truncate">Beneficio</span></Chip>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PerfilMarca({ m, volver }: { m: Marca; volver: () => void }) {
  // Abrir el perfil cuenta como un toque para la marca (una vez por visita)
  const registrar = trpc.patrocinantes.registrar.useMutation();
  const contado = useRef<number | null>(null);
  useEffect(() => {
    if (contado.current === m.id) return;
    contado.current = m.id;
    registrar.mutate({ tipo: "clic", ids: [m.id] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.id]);

  const redes = REDES.filter(r => m[r.k]);
  return (
    <article className="flex flex-col gap-4" aria-labelledby="marca-nombre">
      <button type="button" onClick={volver} className="pt-boton pt-boton--fantasma pt-boton--chico self-start !px-0"><ArrowLeft aria-hidden /> Marcas</button>

      <section className="pt-tarjeta overflow-hidden">
        <div className="relative aspect-[12/5] bg-pt-hundido">
          {m.imagenUrl
            ? <img src={m.imagenUrl} alt="" className="h-full w-full object-cover" />
            : <div className="h-full w-full" style={{ background: "radial-gradient(60% 120% at 10% 0%, rgba(56,189,248,0.22), transparent 60%), radial-gradient(60% 120% at 90% 10%, rgba(229,0,125,0.28), transparent 60%)" }} />}
        </div>
        <div className="flex flex-col gap-4 px-5 pb-6 sm:flex-row sm:items-end sm:px-7">
          <div className="relative z-10 -mt-10 self-start rounded-[18px] bg-pt-capa p-1.5 sm:-mt-12"><Logo m={m} tamano={92} /></div>
          <div className="min-w-0 pb-1">
            {m.categoria && <p className="pt-eyebrow">{m.categoria}</p>}
            <h1 id="marca-nombre" className="pt-titulo mt-1.5 text-[26px] sm:text-[30px]" style={{ overflowWrap: "anywhere" }}>{m.nombre}</h1>
          </div>
        </div>
      </section>

      {m.beneficio && (
        <section className="pt-tarjeta pt-hud pt-hud--oro p-5" aria-label="Beneficio para ti">
          <p className="pt-eyebrow flex items-center gap-2 !text-pt-oro"><Gift className="h-4 w-4" aria-hidden /> Beneficio para ti</p>
          <p className="mt-2 text-[16px] font-semibold leading-snug text-pt-texto">{m.beneficio}</p>
          <p className="mt-1.5 text-[12.5px] text-pt-tenue">Muestra tu Level Pass en su stand.</p>
        </section>
      )}

      {m.ubicacion && <Aviso icono={<MapPin aria-hidden />}><span>Encuéntralos en el Fest: <strong className="text-pt-texto">{m.ubicacion}</strong></span></Aviso>}

      {m.descripcion && (
        <section className="pt-tarjeta p-5 sm:p-6" aria-labelledby="marca-sobre">
          <h2 id="marca-sobre" className="pt-titulo text-[17px]">Sobre {m.nombre}</h2>
          <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-pt-texto-2">{m.descripcion}</p>
        </section>
      )}

      {(redes.length > 0 || m.enlace) && (
        <section className="pt-tarjeta p-5 sm:p-6" aria-labelledby="marca-redes">
          <h2 id="marca-redes" className="pt-titulo text-[17px]">Síguelos</h2>
          <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {redes.map(({ k, t, Icono }) => (
              <li key={k}>
                <a href={m[k]!} target="_blank" rel="noopener noreferrer" className="pt-boton pt-boton--secundario pt-boton--bloque !justify-start">
                  <Icono aria-hidden /> <span className="truncate">{t}</span>
                </a>
              </li>
            ))}
            {m.enlace && (
              <li className={redes.length % 2 === 0 ? "col-span-2 sm:col-span-1" : ""}>
                <a href={m.enlace} target="_blank" rel="noopener noreferrer" className="pt-boton pt-boton--secundario pt-boton--bloque !justify-start">
                  <Globe aria-hidden /> <span className="truncate">Sitio web</span> <ExternalLink className="ml-auto !h-3.5 !w-3.5 opacity-60" aria-hidden />
                </a>
              </li>
            )}
          </ul>
        </section>
      )}

      {!m.descripcion && !m.beneficio && redes.length === 0 && !m.enlace && !m.ubicacion && (
        <p className="text-center text-sm text-pt-tenue">Pronto tendremos más información de {m.nombre}.</p>
      )}
    </article>
  );
}
