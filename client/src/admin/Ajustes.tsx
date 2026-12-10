import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Panel } from "./ui";
import TasaDelDia from "./TasaDelDia";

/**
 * Los textos y opciones de la web que se cambian a mano, repartidos por app:
 * lo general (identidad, barra de arriba, redes y la tasa) en Ajustes
 * generales, la portada en la Tienda y el kit de bienvenida en el Guild. Las
 * imágenes y videos de esas secciones están en Web → Imágenes y video.
 *
 * Cada bloque se guarda por separado y solo envía lo que cambió. Se dejaron
 * fuera los ajustes que la web ya no usa (feed y token de Instagram, texto
 * de la barra promo, banner lateral de producto, «Filosofía» y la página
 * World Fest anterior).
 */

type Tipo = "texto" | "area" | "url" | "numero" | "interruptor" | "lista";
type Campo = { key: string; label: string; tipo?: Tipo; ph?: string; ayuda?: string; min?: number; max?: number; opciones?: { v: string; t: string }[]; ancho?: boolean };

/** Enlaces: https://… o una ruta de la web (/catalogo) */
const enlaceValido = (v: string) => !v || /^https:\/\/\S+$/i.test(v) || /^\/[\w\-/?=&#%.]*$/.test(v);

export function useAjustes() {
  const q = trpc.settings.getAdmin.useQuery();
  return { ajustes: (q.data ?? {}) as Record<string, string>, cargando: q.isLoading };
}

/** Un bloque de ajustes con su propio «Guardar» */
export function Bloque({ titulo, lead, campos, ajustes }: { titulo: string; lead?: string; campos: Campo[]; ajustes: Record<string, string> }) {
  const utils = trpc.useUtils();
  const guardar = trpc.settings.upsert.useMutation();
  const inicial = useMemo(() => Object.fromEntries(campos.map(c => [c.key, ajustes[c.key] ?? (c.tipo === "interruptor" ? "" : "")])), [campos, ajustes]);
  const [v, setV] = useState<Record<string, string>>(inicial);
  useEffect(() => { setV(inicial); }, [inicial]);
  const cambiados = campos.filter(c => (v[c.key] ?? "") !== (inicial[c.key] ?? ""));
  const [ocupado, setOcupado] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    for (const c of cambiados) {
      const val = (v[c.key] ?? "").trim();
      if (c.tipo === "url" && !enlaceValido(val)) { toast.error(`«${c.label}»: escribe un enlace que empiece con https:// o una ruta como /catalogo`); return; }
      if (c.tipo === "numero" && val && (!/^\d+$/.test(val) || (c.min !== undefined && +val < c.min) || (c.max !== undefined && +val > c.max))) { toast.error(`«${c.label}»: un número entre ${c.min} y ${c.max}`); return; }
    }
    setOcupado(true);
    try {
      for (const c of cambiados) await guardar.mutateAsync({ key: c.key, value: (v[c.key] ?? "").trim() });
      await utils.settings.invalidate();
      toast.success(`${titulo}: guardado`);
    } catch (err: any) { toast.error(err?.message ?? "No se pudo guardar"); } finally { setOcupado(false); }
  };

  return (
    <Panel title={titulo} lead={lead}>
      <form className="form aj-form" onSubmit={enviar} noValidate>
        {campos.map(c => {
          const id = `aj-${c.key}`;
          if (c.tipo === "interruptor") {
            const on = v[c.key] === "true" || (c.key === "promo_bar_enabled" && v[c.key] !== "false");
            return (
              <label key={c.key} className="aj-interruptor aj-ancho">
                <input type="checkbox" role="switch" checked={on} onChange={e => setV(x => ({ ...x, [c.key]: e.target.checked ? "true" : "false" }))} />
                <span><strong>{c.label}</strong>{c.ayuda && <small>{c.ayuda}</small>}</span>
              </label>
            );
          }
          return (
            <label key={c.key} className={`field ${c.ancho || c.tipo === "area" ? "aj-ancho" : ""}`} htmlFor={id}>
              <span className="field__label">{c.label}</span>
              {c.tipo === "area" ? <textarea id={id} rows={4} value={v[c.key] ?? ""} placeholder={c.ph} onChange={e => setV(x => ({ ...x, [c.key]: e.target.value }))} maxLength={4000} />
                : c.tipo === "lista" ? (
                  <select id={id} value={v[c.key] ?? ""} onChange={e => setV(x => ({ ...x, [c.key]: e.target.value }))}>
                    <option value="">— Ninguno —</option>
                    {c.opciones?.map(o => <option key={o.v} value={o.v}>{o.t}</option>)}
                  </select>
                ) : <input id={id} value={v[c.key] ?? ""} placeholder={c.ph} onChange={e => setV(x => ({ ...x, [c.key]: e.target.value }))}
                  inputMode={c.tipo === "numero" ? "numeric" : c.tipo === "url" ? "url" : undefined} maxLength={c.tipo === "url" ? 500 : 300} autoCapitalize={c.tipo === "url" ? "off" : undefined} />}
              {c.ayuda && <small className="field__hint">{c.ayuda}</small>}
            </label>
          );
        })}
        <div className="aj-ancho aj-acciones">
          <button className="btn" type="submit" disabled={ocupado || cambiados.length === 0}>{ocupado ? "Guardando…" : cambiados.length ? `Guardar${cambiados.length > 1 ? ` (${cambiados.length} cambios)` : ""}` : "Sin cambios"}</button>
          {cambiados.length > 0 && !ocupado && <button type="button" className="pa-accion" onClick={() => setV(inicial)}>Deshacer</button>}
        </div>
      </form>
    </Panel>
  );
}

export function AjustesGenerales() {
  const { ajustes, cargando } = useAjustes();
  if (cargando) return <Panel title="Ajustes"><p className="empty">Cargando…</p></Panel>;
  return (
    <>
      <TasaDelDia />
      <Bloque ajustes={ajustes} titulo="Identidad" lead="El nombre y el tamaño del logo en la barra y en el pie. El logo se cambia en Web → Imágenes y video." campos={[
        { key: "store_name", label: "Nombre de la tienda", ph: "Isekai World" },
        { key: "store_logo_height", label: "Alto del logo arriba (px)", tipo: "numero", min: 16, max: 96, ph: "36" },
        { key: "store_logo_height_footer", label: "Alto del logo en el pie (px)", tipo: "numero", min: 16, max: 160, ph: "36" },
        { key: "texture_enabled", label: "Textura de fondo en la tienda", tipo: "interruptor", ayuda: "La trama sutil detrás de la portada, la cuenta y el inicio de sesión" },
      ]} />
      <Bloque ajustes={ajustes} titulo="Barra de arriba" lead="Los mensajes que corren en bucle sobre el menú de la web." campos={[
        { key: "promo_bar_enabled", label: "Mostrar la barra", tipo: "interruptor" },
        { key: "topbar_marquee_texts", label: "Mensajes", tipo: "area", ph: "Envío gratis en pedidos de más de $150\nNuevos drops cada semana", ayuda: "Uno por línea" },
      ]} />
      <Bloque ajustes={ajustes} titulo="Redes sociales" lead="Los iconos del pie de página y la burbuja de Instagram." campos={[
        { key: "social_instagram", label: "Instagram", tipo: "url", ph: "https://instagram.com/isekaiworld" },
        { key: "social_facebook", label: "Facebook", tipo: "url", ph: "https://facebook.com/…" },
        { key: "social_twitter", label: "X (Twitter)", tipo: "url", ph: "https://x.com/…" },
        { key: "social_youtube", label: "YouTube", tipo: "url", ph: "https://youtube.com/@…" },
        { key: "instagram_username", label: "Usuario de Instagram para la burbuja de chat", ph: "isekaiworld", ayuda: "Sin @. Vacío: la burbuja no se muestra" },
      ]} />
    </>
  );
}

/** La portada de /tienda. Los aliados del carrusel salen de World Fest → Patrocinantes. */
export function AjustesTienda() {
  const { ajustes, cargando } = useAjustes();
  const categorias = trpc.categories.listAdmin.useQuery();
  const catOpciones = ((categorias.data ?? []) as { id: number; name: string }[]).map(c => ({ v: String(c.id), t: c.name }));
  if (cargando) return <Panel title="Portada de la tienda"><p className="empty">Cargando…</p></Panel>;
  const slides: Campo[] = [1, 2, 3].flatMap(n => [
    { key: `hero_slide_${n}_title`, label: `Diapositiva ${n} · título` },
    { key: `hero_slide_${n}_subtitle`, label: `Diapositiva ${n} · subtítulo` },
    { key: `hero_slide_${n}_cta`, label: `Diapositiva ${n} · texto del botón`, ph: "Ver colección" },
    { key: `hero_slide_${n}_cta_url`, label: `Diapositiva ${n} · enlace del botón`, tipo: "url" as Tipo, ph: "/catalogo" },
  ]);
  const vitrinas: Campo[] = [1, 2, 3].flatMap(n => [
    { key: `showcase_${n}_category`, label: `Vitrina ${n} · colección`, tipo: "lista" as Tipo, opciones: catOpciones },
    { key: `showcase_${n}_title`, label: `Vitrina ${n} · título`, ayuda: "Vacío: usa el nombre de la colección" },
    { key: `showcase_${n}_cta`, label: `Vitrina ${n} · texto del botón`, ph: "Ver todo" },
  ]);
  return (
    <>
      <Bloque ajustes={ajustes} titulo="Portada · diapositivas" lead="Los textos de las 3 diapositivas grandes de /tienda. Las imágenes van en Web → Imágenes y video." campos={slides} />
      <Bloque ajustes={ajustes} titulo="Portada · vitrinas" lead="Las 3 franjas de productos destacados por colección." campos={vitrinas} />
      <Bloque ajustes={ajustes} titulo="Portada · banner de video" campos={[
        { key: "video_banner_title", label: "Título", ph: "Sumérgete en el anime" },
        { key: "video_banner_subtitle", label: "Subtítulo" },
        { key: "video_banner_cta", label: "Texto del botón", ph: "Ver más" },
        { key: "video_banner_cta_url", label: "Enlace del botón", tipo: "url", ph: "/catalogo" },
        { key: "video_banner_video_url", label: "Video (enlace .mp4)", tipo: "url", ancho: true, ayuda: "Súbelo en Web → Imágenes y video y pega aquí su enlace. Vacío: no se muestra el banner" },
      ]} />
      <Panel title="Portada · aliados" lead="El carrusel de aliados muestra las marcas de World Fest → Patrocinantes que tengan marcado «Mostrar en la tienda»."><p className="pa-tenue">Una sola lista de marcas para la tienda y el Fest.</p></Panel>
    </>
  );
}

export function AjustesGuild() {
  const { ajustes, cargando } = useAjustes();
  const productos = trpc.products.list.useQuery({ limit: 300 });
  const prodOpciones = (((productos.data as any)?.items ?? []) as { id: number; name: string }[]).map(p => ({ v: String(p.id), t: `${p.name} (#${p.id})` }));
  if (cargando) return <Panel title="Ajustes del Guild"><p className="empty">Cargando…</p></Panel>;
  return (
    <Bloque ajustes={ajustes} titulo="Ajustes del Guild" campos={[
      { key: "cosplay_kit_product_id", label: "Producto del kit de bienvenida", tipo: "lista", opciones: prodOpciones, ancho: true, ayuda: "El que se aparta al aprobar a un cosplayer con kit" },
    ]} />
  );
}
