import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { comprimirImagen } from "@/lib/comprimirImagen";
import MediaPickerModal from "@/components/admin/MediaPickerModal";
import { Badge, Confirmar, Panel, fecha } from "./ui";
import { rutaDeArticulo } from "@shared/rutas";

/**
 * Área Web: Blog, Preguntas frecuentes, Popups y LinkBio.
 * Todo lo que se guarda aquí se publica al momento en la web.
 */

const textoError = (e: { message?: string }) => { const m = String(e?.message ?? ""); if (m.startsWith("[")) { try { return JSON.parse(m)[0]?.message ?? "Revisa los datos"; } catch { /* */ } } return m || "No se pudo guardar"; };
/** Enlaces: https://…, una ruta de la web (/catalogo), mailto: o tel: */
const enlaceValido = (v: string) => !v || /^https:\/\/\S+$/i.test(v) || /^\/[\w\-/?=&#%.]*$/.test(v) || /^(mailto|tel):\S+$/i.test(v);
const aSlug = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
const useRefrescar = () => { const u = trpc.useUtils(); return () => { void u.invalidate(); }; };

/** Campo de imagen: pegar enlace, elegir de la biblioteca o subir */
function CampoImagen({ label, valor, alCambiar }: { label: string; valor: string; alCambiar: (v: string) => void }) {
  const [biblioteca, setBiblioteca] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const subir = trpc.products.uploadImage.useMutation();
  const elegir = async (f?: File) => {
    if (!f) return;
    setSubiendo(true);
    try {
      const c = await comprimirImagen(f);
      const b64 = await new Promise<string>((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => mal(new Error("No se pudo leer la imagen")); r.readAsDataURL(c); });
      const { url } = await subir.mutateAsync({ fileName: c.name, contentType: c.type, base64Data: b64 });
      alCambiar(url); toast.success("Imagen subida");
    } catch (e: any) { toast.error(textoError(e)); } finally { setSubiendo(false); }
  };
  return (
    <div className="field web-imagen">
      <span className="field__label">{label}</span>
      <div className="web-imagen__fila">
        {valor ? <img src={valor} alt="" className="web-imagen__vista" /> : <span className="web-imagen__vista web-imagen__vista--vacia" aria-hidden />}
        <input value={valor} onChange={e => alCambiar(e.target.value)} placeholder="https://… o elige una" aria-label={`${label}: enlace`} />
      </div>
      <span className="web-imagen__acciones">
        <button type="button" className="pa-accion" onClick={() => setBiblioteca(true)}>Elegir de la biblioteca</button>
        <label className="pa-accion web-subir">{subiendo ? "Subiendo…" : "Subir"}<input type="file" accept="image/*" className="sr-only" disabled={subiendo} onChange={e => { void elegir(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {valor && <button type="button" className="pa-accion" onClick={() => alCambiar("")}>Quitar</button>}
      </span>
      {biblioteca && <div className="pa-viejo"><MediaPickerModal onPick={item => { alCambiar(item.url); setBiblioteca(false); }} onClose={() => setBiblioteca(false)} /></div>}
    </div>
  );
}

// ─── Preguntas frecuentes ─────────────────────────────────────────────────
type Faq = { id: number; question: string; answer: string; category: string | null; position: number | null; active: boolean | null };

export function PreguntasFrecuentes() {
  const refrescar = useRefrescar();
  const lista = trpc.faq.adminList.useQuery();
  const items = useMemo(() => [...((lista.data ?? []) as Faq[])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id), [lista.data]);
  const [editando, setEditando] = useState<Partial<Faq> | null>(null);
  const crear = trpc.faq.create.useMutation({ onSuccess: () => { toast.success("Pregunta agregada"); setEditando(null); refrescar(); }, onError: e => toast.error(textoError(e)) });
  const actualizar = trpc.faq.update.useMutation({ onSuccess: refrescar, onError: e => toast.error(textoError(e)) });
  const borrar = trpc.faq.delete.useMutation({ onSuccess: () => { toast.success("Pregunta borrada"); refrescar(); }, onError: e => toast.error(textoError(e)) });

  const mover = async (i: number, d: -1 | 1) => {
    const j = i + d; if (j < 0 || j >= items.length) return;
    const orden = [...items]; [orden[i], orden[j]] = [orden[j], orden[i]];
    await Promise.all(orden.map((x, k) => (x.position ?? -1) === k ? null : actualizar.mutateAsync({ id: x.id, position: k })));
  };
  const guardar = (e: FormEvent) => {
    e.preventDefault();
    const q = (editando?.question ?? "").trim(), a = (editando?.answer ?? "").trim();
    if (!q || !a) { toast.error("Escribe la pregunta y la respuesta"); return; }
    const datos = { question: q, answer: a, category: (editando?.category ?? "").trim() || undefined };
    if (editando?.id) actualizar.mutate({ id: editando.id, ...datos }, { onSuccess: () => { toast.success("Pregunta guardada"); setEditando(null); } });
    else crear.mutate({ ...datos, position: items.length });
  };

  return (
    <Panel title="Preguntas frecuentes" lead="Lo que responde la página de ayuda (/faq), en este orden." action={!editando ? <button type="button" className="btn btn--small" onClick={() => setEditando({ question: "", answer: "", category: "" })}>Nueva pregunta</button> : undefined}>
      {editando && (
        <form className="form web-form" onSubmit={guardar} noValidate>
          <label className="field web-ancho"><span className="field__label">Pregunta</span><input value={editando.question ?? ""} onChange={e => setEditando(x => ({ ...x, question: e.target.value }))} maxLength={500} autoFocus /></label>
          <label className="field web-ancho"><span className="field__label">Respuesta</span><textarea rows={5} value={editando.answer ?? ""} onChange={e => setEditando(x => ({ ...x, answer: e.target.value }))} maxLength={5000} /></label>
          <label className="field"><span className="field__label">Categoría (opcional)</span><input value={editando.category ?? ""} onChange={e => setEditando(x => ({ ...x, category: e.target.value }))} maxLength={100} placeholder="Envíos, Pagos, World Fest…" /></label>
          <div className="web-ancho web-botones">
            <button className="btn" type="submit" disabled={crear.isPending || actualizar.isPending}>{editando.id ? "Guardar cambios" : "Agregar pregunta"}</button>
            <button type="button" className="pa-accion" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
        </form>
      )}
      {lista.isLoading ? <p className="empty">Cargando…</p> : items.length === 0 ? <p className="empty">Todavía no hay preguntas.</p> : (
        <ul className="rows">
          {items.map((f, i) => (
            <li key={f.id} className="com-fila">
              <span className="rows__main"><strong>{f.question}</strong><small>{f.category ? `${f.category} · ` : ""}{f.answer.slice(0, 110)}{f.answer.length > 110 ? "…" : ""}</small></span>
              <span className="com-acciones">
                {f.active === false && <Badge tone="off">Oculta</Badge>}
                <button type="button" className="pa-accion" disabled={i === 0} onClick={() => void mover(i, -1)} aria-label={`Subir «${f.question}»`}>Subir</button>
                <button type="button" className="pa-accion" disabled={i === items.length - 1} onClick={() => void mover(i, 1)} aria-label={`Bajar «${f.question}»`}>Bajar</button>
                <button type="button" className="pa-accion" onClick={() => setEditando(f)}>Editar</button>
                <button type="button" className="pa-accion" onClick={() => actualizar.mutate({ id: f.id, active: f.active === false })}>{f.active === false ? "Mostrar" : "Ocultar"}</button>
                <Confirmar texto="Borrar" pregunta="¿Borrar esta pregunta?" si="Sí, borrar" onSi={() => borrar.mutate({ id: f.id })} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ─── LinkBio ──────────────────────────────────────────────────────────────
type Enlace = { id: number; label: string; url: string; position: number | null; active: boolean | null };

export function LinkBioAdmin() {
  const refrescar = useRefrescar();
  const lista = trpc.linkBio.adminList.useQuery();
  const visitas = trpc.linkBio.getVisitCount.useQuery();
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const items = useMemo(() => [...((lista.data ?? []) as Enlace[])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id), [lista.data]);
  const [editando, setEditando] = useState<Partial<Enlace> | null>(null);
  const [bio, setBio] = useState<string | null>(null);
  const crear = trpc.linkBio.create.useMutation({ onSuccess: () => { toast.success("Enlace agregado"); setEditando(null); refrescar(); }, onError: e => toast.error(textoError(e)) });
  const actualizar = trpc.linkBio.update.useMutation({ onSuccess: refrescar, onError: e => toast.error(textoError(e)) });
  const ordenar = trpc.linkBio.reorder.useMutation({ onSuccess: refrescar, onError: e => toast.error(textoError(e)) });
  const borrar = trpc.linkBio.delete.useMutation({ onSuccess: () => { toast.success("Enlace borrado"); refrescar(); }, onError: e => toast.error(textoError(e)) });
  const guardarBio = trpc.settings.upsert.useMutation({ onSuccess: () => { toast.success("Texto guardado"); setBio(null); refrescar(); }, onError: e => toast.error(textoError(e)) });

  const mover = (i: number, d: -1 | 1) => {
    const j = i + d; if (j < 0 || j >= items.length) return;
    const ids = items.map(x => x.id); [ids[i], ids[j]] = [ids[j], ids[i]];
    ordenar.mutate({ ids });
  };
  const guardar = (e: FormEvent) => {
    e.preventDefault();
    const label = (editando?.label ?? "").trim(), url = (editando?.url ?? "").trim();
    if (!label || !url) { toast.error("Escribe el texto y el enlace"); return; }
    if (!enlaceValido(url) && !/^https?:\/\//i.test(url)) { toast.error("El enlace debe empezar con https:// o ser una ruta de la web, como /tienda"); return; }
    if (editando?.id) actualizar.mutate({ id: editando.id, label, url }, { onSuccess: () => { toast.success("Enlace guardado"); setEditando(null); } });
    else crear.mutate({ label, url, position: items.length });
  };
  const textoBio = bio ?? ajustes?.["linkbio_bio_text"] ?? "";

  return (
    <>
      <Panel title="LinkBio" lead="La página de enlaces de la bio de Instagram." action={<a className="pa-accion" href="/links" target="_blank" rel="noreferrer">Ver la página</a>}>
        <dl className="stats"><div><dt>Visitas</dt><dd>{(visitas.data as any)?.count ?? visitas.data ?? 0}</dd></div><div><dt>Enlaces activos</dt><dd>{items.filter(x => x.active !== false).length}</dd></div></dl>
        <form className="form web-form" onSubmit={e => { e.preventDefault(); guardarBio.mutate({ key: "linkbio_bio_text", value: textoBio.trim() }); }}>
          <label className="field web-ancho"><span className="field__label">Texto bajo el nombre</span><textarea rows={2} value={textoBio} onChange={e => setBio(e.target.value)} maxLength={300} placeholder="Tienda de props y cosplay · Isekai World Fest" /></label>
          <div className="web-ancho"><button className="btn btn--small" type="submit" disabled={bio === null || guardarBio.isPending}>Guardar texto</button></div>
        </form>
      </Panel>
      <Panel title="Enlaces" lead="En el orden en que aparecen. Las imágenes de la página se cambian en Web y comunidad → Imágenes y video." action={!editando ? <button type="button" className="btn btn--small" onClick={() => setEditando({ label: "", url: "" })}>Nuevo enlace</button> : undefined}>
        {editando && (
          <form className="form web-form" onSubmit={guardar} noValidate>
            <label className="field"><span className="field__label">Texto del botón</span><input value={editando.label ?? ""} onChange={e => setEditando(x => ({ ...x, label: e.target.value }))} maxLength={120} autoFocus placeholder="Compra tu entrada" /></label>
            <label className="field"><span className="field__label">Enlace</span><input value={editando.url ?? ""} onChange={e => setEditando(x => ({ ...x, url: e.target.value }))} inputMode="url" autoCapitalize="off" placeholder="https://… o /tienda" /></label>
            <div className="web-ancho web-botones">
              <button className="btn" type="submit" disabled={crear.isPending || actualizar.isPending}>{editando.id ? "Guardar cambios" : "Agregar enlace"}</button>
              <button type="button" className="pa-accion" onClick={() => setEditando(null)}>Cancelar</button>
            </div>
          </form>
        )}
        {lista.isLoading ? <p className="empty">Cargando…</p> : items.length === 0 ? <p className="empty">Todavía no hay enlaces.</p> : (
          <ul className="rows">
            {items.map((l, i) => (
              <li key={l.id} className="com-fila">
                <span className="rows__main"><strong>{l.label}</strong><small>{l.url}</small></span>
                <span className="com-acciones">
                  {l.active === false && <Badge tone="off">Oculto</Badge>}
                  <button type="button" className="pa-accion" disabled={i === 0 || ordenar.isPending} onClick={() => mover(i, -1)} aria-label={`Subir «${l.label}»`}>Subir</button>
                  <button type="button" className="pa-accion" disabled={i === items.length - 1 || ordenar.isPending} onClick={() => mover(i, 1)} aria-label={`Bajar «${l.label}»`}>Bajar</button>
                  <button type="button" className="pa-accion" onClick={() => setEditando(l)}>Editar</button>
                  <button type="button" className="pa-accion" onClick={() => actualizar.mutate({ id: l.id, active: l.active === false })}>{l.active === false ? "Mostrar" : "Ocultar"}</button>
                  <Confirmar texto="Borrar" pregunta={`¿Borrar «${l.label}»?`} si="Sí, borrar" onSi={() => borrar.mutate({ id: l.id })} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

// ─── Popups ───────────────────────────────────────────────────────────────
type Popup = {
  id?: number; name: string; active?: boolean | null; title?: string | null; subtitle?: string | null; bodyText?: string | null; buttonText?: string | null; buttonUrl?: string | null;
  image?: string | null; showEmail?: boolean | null; couponCode?: string | null; triggerType?: string | null; triggerDelay?: number | null; triggerPage?: string | null;
  showOnce?: boolean | null; startDate?: string | Date | null; endDate?: string | Date | null; position?: string | null; audience?: string | null;
};
const POPUP_VACIO: Popup = { name: "", title: "", subtitle: "", bodyText: "", buttonText: "", buttonUrl: "", image: "", showEmail: false, couponCode: "", triggerType: "time", triggerDelay: 5, triggerPage: "", showOnce: true, position: "center", audience: "all", startDate: "", endDate: "" };
const CUANDO: Record<string, string> = { time: "A los segundos de entrar", entry: "Al entrar", page: "En una página", exit: "Al intentar salir", product: "En un producto" };
const PUBLICO: Record<string, string> = { all: "Todos", guests: "Visitantes sin cuenta", users: "Clientes con cuenta", cosplayers: "Cosplayers del Guild" };
const aFechaInput = (v: unknown) => { if (!v) return ""; const d = new Date(v as string); return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10); };

function EditorPopup({ inicial, alCerrar }: { inicial: Popup; alCerrar: () => void }) {
  const refrescar = useRefrescar();
  const [f, setF] = useState<Popup>({ ...POPUP_VACIO, ...inicial, startDate: aFechaInput(inicial.startDate), endDate: aFechaInput(inicial.endDate) });
  const crear = trpc.popups.create.useMutation({ onSuccess: () => { toast.success("Popup creado"); refrescar(); alCerrar(); }, onError: e => toast.error(textoError(e)) });
  const actualizar = trpc.popups.update.useMutation({ onSuccess: () => { toast.success("Popup guardado"); refrescar(); alCerrar(); }, onError: e => toast.error(textoError(e)) });
  const set = (k: keyof Popup) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }));
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { toast.error("Ponle un nombre interno al popup"); return; }
    if (f.buttonUrl && !enlaceValido(f.buttonUrl.trim())) { toast.error("El enlace del botón debe empezar con https:// o ser una ruta como /tienda"); return; }
    if (f.startDate && f.endDate && String(f.endDate) < String(f.startDate)) { toast.error("La fecha de fin es anterior a la de inicio"); return; }
    const datos = {
      name: f.name.trim(), title: f.title?.trim() || undefined, subtitle: f.subtitle?.trim() || undefined, bodyText: f.bodyText?.trim() || undefined,
      buttonText: f.buttonText?.trim() || undefined, buttonUrl: f.buttonUrl?.trim() || undefined, image: f.image?.trim() || undefined,
      showEmail: !!f.showEmail, couponCode: f.couponCode?.trim() || undefined, triggerType: (f.triggerType ?? "time") as any,
      triggerDelay: f.triggerType === "time" ? Math.max(0, Number(f.triggerDelay) || 0) : undefined, triggerPage: f.triggerType === "page" ? f.triggerPage?.trim() || undefined : undefined,
      showOnce: !!f.showOnce, position: (f.position ?? "center") as any, audience: (f.audience ?? "all") as any,
      startDate: f.startDate ? String(f.startDate) : undefined, endDate: f.endDate ? String(f.endDate) : undefined,
    };
    if (f.id) actualizar.mutate({ id: f.id, ...datos }); else crear.mutate(datos);
  };
  return (
    <Panel title={f.id ? `Editar «${inicial.name}»` : "Nuevo popup"} action={<button type="button" className="pa-accion" onClick={alCerrar}>Cancelar</button>}>
      <form className="form web-form" onSubmit={enviar} noValidate>
        <label className="field web-ancho"><span className="field__label">Nombre interno</span><input value={f.name} onChange={set("name")} maxLength={200} placeholder="Preventa del Fest · diciembre" autoFocus /></label>
        <label className="field"><span className="field__label">Título</span><input value={f.title ?? ""} onChange={set("title")} maxLength={300} /></label>
        <label className="field"><span className="field__label">Subtítulo</span><input value={f.subtitle ?? ""} onChange={set("subtitle")} maxLength={500} /></label>
        <label className="field web-ancho"><span className="field__label">Texto</span><textarea rows={3} value={f.bodyText ?? ""} onChange={set("bodyText")} maxLength={5000} /></label>
        <label className="field"><span className="field__label">Texto del botón</span><input value={f.buttonText ?? ""} onChange={set("buttonText")} maxLength={200} placeholder="Comprar entrada" /></label>
        <label className="field"><span className="field__label">Enlace del botón</span><input value={f.buttonUrl ?? ""} onChange={set("buttonUrl")} inputMode="url" autoCapitalize="off" placeholder="https://… o /boletos" /></label>
        <div className="web-ancho"><CampoImagen label="Imagen" valor={f.image ?? ""} alCambiar={v => setF(x => ({ ...x, image: v }))} /></div>
        <label className="field"><span className="field__label">Cupón que se muestra (opcional)</span><input value={f.couponCode ?? ""} onChange={set("couponCode")} maxLength={100} autoCapitalize="characters" /></label>
        <label className="aj-interruptor"><input type="checkbox" role="switch" checked={!!f.showEmail} onChange={e => setF(x => ({ ...x, showEmail: e.target.checked }))} /><span><strong>Pedir el correo</strong><small>Quien lo deje queda en Suscriptores</small></span></label>
        <label className="field"><span className="field__label">Cuándo aparece</span>
          <select value={f.triggerType ?? "time"} onChange={set("triggerType")}>{Object.entries(CUANDO).filter(([k]) => k !== "product").map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        {f.triggerType === "time" && <label className="field"><span className="field__label">Segundos</span><input type="number" min={0} max={600} value={f.triggerDelay ?? 5} onChange={e => setF(x => ({ ...x, triggerDelay: parseInt(e.target.value) || 0 }))} /></label>}
        {f.triggerType === "page" && <label className="field"><span className="field__label">Página</span><input value={f.triggerPage ?? ""} onChange={set("triggerPage")} placeholder="/tienda" /></label>}
        <label className="field"><span className="field__label">Para quién</span>
          <select value={f.audience ?? "all"} onChange={set("audience")}>{Object.entries(PUBLICO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label className="field"><span className="field__label">Dónde se ve</span>
          <select value={f.position ?? "center"} onChange={set("position")}><option value="center">Al centro</option><option value="bottom-right">Abajo a la derecha</option><option value="bottom-left">Abajo a la izquierda</option><option value="top">Barra arriba</option></select></label>
        <label className="field"><span className="field__label">Desde (opcional)</span><input type="date" value={String(f.startDate ?? "")} onChange={set("startDate")} /></label>
        <label className="field"><span className="field__label">Hasta (opcional)</span><input type="date" value={String(f.endDate ?? "")} onChange={set("endDate")} /></label>
        <label className="aj-interruptor web-ancho"><input type="checkbox" role="switch" checked={!!f.showOnce} onChange={e => setF(x => ({ ...x, showOnce: e.target.checked }))} /><span><strong>Mostrar una sola vez por persona</strong><small>Si lo apagas, aparece en cada visita</small></span></label>
        <div className="web-ancho web-botones"><button className="btn" type="submit" disabled={crear.isPending || actualizar.isPending}>{f.id ? "Guardar popup" : "Crear popup"}</button></div>
      </form>
    </Panel>
  );
}

export function Popups() {
  const refrescar = useRefrescar();
  const lista = trpc.popups.list.useQuery();
  const [editando, setEditando] = useState<Popup | null>(null);
  const activar = trpc.popups.toggleActive.useMutation({ onSuccess: refrescar, onError: e => toast.error(textoError(e)) });
  const borrar = trpc.popups.delete.useMutation({ onSuccess: () => { toast.success("Popup borrado"); refrescar(); }, onError: e => toast.error(textoError(e)) });
  if (editando) return <EditorPopup key={editando.id ?? "nuevo"} inicial={editando} alCerrar={() => setEditando(null)} />;
  const items = (lista.data ?? []) as Popup[];
  return (
    <Panel title="Popups" lead="Avisos emergentes de la web: preventas, cupones o pedir el correo. Solo se muestran los activos y dentro de sus fechas." action={<button type="button" className="btn btn--small" onClick={() => setEditando({ ...POPUP_VACIO })}>Nuevo popup</button>}>
      {lista.isLoading ? <p className="empty">Cargando…</p> : items.length === 0 ? <p className="empty">Todavía no hay popups.</p> : (
        <ul className="rows">
          {items.map(pp => (
            <li key={pp.id} className="com-fila">
              <span className="rows__main"><strong>{pp.name}</strong>
                <small>{CUANDO[pp.triggerType ?? "time"]}{pp.triggerType === "time" ? ` (${pp.triggerDelay ?? 0} s)` : pp.triggerType === "page" ? ` ${pp.triggerPage ?? ""}` : ""} · {PUBLICO[pp.audience ?? "all"]}{pp.startDate || pp.endDate ? ` · ${pp.startDate ? fecha(pp.startDate) : "…"} – ${pp.endDate ? fecha(pp.endDate) : "…"}` : ""}</small></span>
              <span className="com-acciones">
                {pp.active ? <Badge tone="ok">Activo</Badge> : <Badge tone="off">Apagado</Badge>}
                <button type="button" className="pa-accion" disabled={activar.isPending} onClick={() => activar.mutate({ id: pp.id!, active: !pp.active })}>{pp.active ? "Apagar" : "Activar"}</button>
                <button type="button" className="pa-accion" onClick={() => setEditando(pp)}>Editar</button>
                <Confirmar texto="Borrar" pregunta={`¿Borrar «${pp.name}»?`} si="Sí, borrar" onSi={() => borrar.mutate({ id: pp.id! })} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ─── Blog ─────────────────────────────────────────────────────────────────
type Post = { id?: number; title: string; slug: string; excerpt: string; content: string; coverImage: string; category: string; tags: string; status: "draft" | "published"; authorName: string; metaTitle: string; metaDescription: string; metaKeywords: string; views?: number; publishedAt?: string | null; createdAt?: string };
const POST_VACIO: Post = { title: "", slug: "", excerpt: "", content: "", coverImage: "", category: "", tags: "", status: "draft", authorName: "Isekai World", metaTitle: "", metaDescription: "", metaKeywords: "" };

function EditorPost({ inicial, alCerrar }: { inicial: Post; alCerrar: () => void }) {
  const refrescar = useRefrescar();
  const cats = trpc.blog.getCategories.useQuery();
  const [p, setP] = useState<Post>(inicial);
  const [slugTocado, setSlugTocado] = useState(!!inicial.id);
  const crear = trpc.blog.createPost.useMutation({ onSuccess: (_r, v) => { toast.success(v.status === "published" ? "Artículo publicado" : "Borrador guardado"); refrescar(); alCerrar(); }, onError: e => toast.error(textoError(e)) });
  const actualizar = trpc.blog.updatePost.useMutation({ onSuccess: (_r, v) => { toast.success(v.status === "published" ? "Artículo publicado" : "Cambios guardados"); refrescar(); alCerrar(); }, onError: e => toast.error(textoError(e)) });
  const set = (k: keyof Post) => (e: { target: { value: string } }) => setP(x => ({ ...x, [k]: e.target.value, ...(k === "title" && !slugTocado ? { slug: aSlug(e.target.value) } : {}) }));
  const guardar = (estado: "draft" | "published") => {
    if (!p.title.trim()) { toast.error("Escribe el título"); return; }
    if (estado === "published" && !p.content.trim()) { toast.error("Escribe el contenido antes de publicar"); return; }
    const datos = {
      title: p.title.trim(), slug: aSlug(p.slug || p.title), excerpt: p.excerpt.trim() || undefined, content: p.content, coverImage: p.coverImage.trim() || undefined,
      category: p.category || undefined, tags: p.tags.split(",").map(t => t.trim()).filter(Boolean), status: estado, authorName: p.authorName.trim() || undefined,
      metaTitle: p.metaTitle.trim() || undefined, metaDescription: p.metaDescription.trim() || undefined, metaKeywords: p.metaKeywords.trim() || undefined,
    };
    if (p.id) actualizar.mutate({ id: p.id, ...datos }); else crear.mutate(datos);
  };
  const ocupado = crear.isPending || actualizar.isPending;
  return (
    <Panel title={p.id ? "Editar artículo" : "Nuevo artículo"} action={<button type="button" className="pa-accion" onClick={alCerrar}>Cancelar</button>}>
      <form className="form web-form" onSubmit={e => { e.preventDefault(); guardar(p.status); }} noValidate>
        <label className="field web-ancho"><span className="field__label">Título</span><input value={p.title} onChange={set("title")} maxLength={500} autoFocus /></label>
        <label className="field"><span className="field__label">Dirección</span><input value={p.slug} onChange={e => { setSlugTocado(true); setP(x => ({ ...x, slug: e.target.value })); }} autoCapitalize="off" /><small className="field__hint">isekaiworld.co/blog/{aSlug(p.slug || p.title) || "…"}</small></label>
        <label className="field"><span className="field__label">Categoría</span>
          <select value={p.category} onChange={set("category")}><option value="">— Sin categoría —</option>{((cats.data ?? []) as { id: number; name: string; slug: string }[]).map(c => <option key={c.id} value={c.slug}>{c.name}</option>)}</select></label>
        <div className="web-ancho"><CampoImagen label="Imagen de portada" valor={p.coverImage} alCambiar={v => setP(x => ({ ...x, coverImage: v }))} /></div>
        <label className="field web-ancho"><span className="field__label">Resumen</span><textarea rows={2} value={p.excerpt} onChange={set("excerpt")} maxLength={500} /><small className="field__hint">Se ve en la lista del blog y al compartir</small></label>
        <label className="field web-ancho"><span className="field__label">Contenido</span><textarea rows={14} value={p.content} onChange={set("content")} className="web-codigo" />
          <small className="field__hint">Admite HTML: &lt;h2&gt;, &lt;p&gt;, &lt;strong&gt;, &lt;a href&gt;, &lt;img src&gt;…</small></label>
        <label className="field"><span className="field__label">Autor</span><input value={p.authorName} onChange={set("authorName")} maxLength={200} /></label>
        <label className="field"><span className="field__label">Etiquetas</span><input value={p.tags} onChange={set("tags")} placeholder="anime, cosplay, eventos" /><small className="field__hint">Separadas por comas</small></label>
        <details className="web-ancho web-seo"><summary>Para Google (SEO)</summary>
          <div className="web-form">
            <label className="field web-ancho"><span className="field__label">Título para Google</span><input value={p.metaTitle} onChange={set("metaTitle")} maxLength={500} placeholder={p.title} /><small className="field__hint">{(p.metaTitle || p.title).length}/60 recomendados</small></label>
            <label className="field web-ancho"><span className="field__label">Descripción para Google</span><textarea rows={2} value={p.metaDescription} onChange={set("metaDescription")} placeholder={p.excerpt} /><small className="field__hint">{(p.metaDescription || p.excerpt).length}/160 recomendados</small></label>
            <label className="field web-ancho"><span className="field__label">Palabras clave</span><input value={p.metaKeywords} onChange={set("metaKeywords")} /></label>
          </div>
        </details>
        <div className="web-ancho web-botones">
          <button type="button" className="btn" disabled={ocupado} onClick={() => guardar("published")}>{p.status === "published" ? "Guardar y mantener publicado" : "Publicar"}</button>
          <button type="button" className="btn btn--ghost" disabled={ocupado} onClick={() => guardar("draft")}>{p.status === "published" ? "Pasar a borrador" : "Guardar borrador"}</button>
        </div>
      </form>
    </Panel>
  );
}

function Articulos() {
  const refrescar = useRefrescar();
  const [estado, setEstado] = useState<"" | "published" | "draft">("");
  const lista = trpc.blog.getAllPosts.useQuery({ status: estado || undefined });
  const [editando, setEditando] = useState<Post | null>(null);
  const borrar = trpc.blog.deletePost.useMutation({ onSuccess: () => { toast.success("Artículo borrado"); refrescar(); }, onError: e => toast.error(textoError(e)) });
  if (editando) return <EditorPost key={editando.id ?? "nuevo"} inicial={editando} alCerrar={() => setEditando(null)} />;
  const posts = ((lista.data as any)?.items ?? lista.data ?? []) as any[];
  const aPost = (x: any): Post => ({ ...POST_VACIO, ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v ?? ""])), tags: Array.isArray(x.tags) ? x.tags.join(", ") : typeof x.tags === "string" ? (() => { try { return JSON.parse(x.tags).join(", "); } catch { return x.tags; } })() : "", status: x.status === "published" ? "published" : "draft" } as Post);
  return (
    <Panel title="Artículos" action={<button type="button" className="btn btn--small" onClick={() => setEditando({ ...POST_VACIO })}>Nuevo artículo</button>}>
      <div className="tabs" role="tablist" aria-label="Filtrar artículos">
        {([["", "Todos"], ["published", "Publicados"], ["draft", "Borradores"]] as const).map(([v, t]) => <button key={v} type="button" role="tab" aria-selected={estado === v} className={estado === v ? "is-active" : undefined} onClick={() => setEstado(v)}>{t}</button>)}
      </div>
      {lista.isLoading ? <p className="empty">Cargando…</p> : posts.length === 0 ? <p className="empty">No hay artículos aquí.</p> : (
        <ul className="rows">
          {posts.map(x => (
            <li key={x.id} className="com-fila">
              <span className="rows__main"><strong>{x.title}</strong><small>{x.status === "published" ? `Publicado ${x.publishedAt ? fecha(x.publishedAt) : ""}` : `Borrador · ${fecha(x.updatedAt ?? x.createdAt)}`} · {x.views ?? 0} lecturas</small></span>
              <span className="com-acciones">
                {x.status === "published" ? <Badge tone="ok">Publicado</Badge> : <Badge>Borrador</Badge>}
                {x.status === "published" && (rutaDeArticulo(x.slug) ? <a className="pa-accion" href={rutaDeArticulo(x.slug)!} target="_blank" rel="noreferrer">Ver</a> : <small className="pa-tenue">Dirección no válida: edítala para verlo</small>)}
                <button type="button" className="pa-accion" onClick={() => setEditando(aPost(x))}>Editar</button>
                <Confirmar texto="Borrar" pregunta={`¿Borrar «${x.title}»? Se pierde también su dirección.`} si="Sí, borrar" onSi={() => borrar.mutate({ id: x.id })} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Comentarios() {
  const refrescar = useRefrescar();
  const [estado, setEstado] = useState<"pending" | "approved" | "rejected">("pending");
  const lista = trpc.blog.getAllComments.useQuery({ status: estado }, { refetchOnMount: "always", refetchInterval: 60_000 });
  const cambiar = trpc.blog.updateCommentStatus.useMutation({ onSuccess: (_r, v) => { toast.success(v.status === "approved" ? "Comentario publicado" : "Comentario rechazado"); refrescar(); }, onError: e => toast.error(textoError(e)) });
  const borrar = trpc.blog.deleteComment.useMutation({ onSuccess: () => { toast.success("Comentario borrado"); refrescar(); }, onError: e => toast.error(textoError(e)) });
  const items = (lista.data ?? []) as any[];
  return (
    <Panel title="Comentarios" lead="Los comentarios no se ven en el blog hasta que los apruebas.">
      <div className="tabs" role="tablist" aria-label="Filtrar comentarios">
        {([["pending", "Por revisar"], ["approved", "Publicados"], ["rejected", "Rechazados"]] as const).map(([v, t]) => <button key={v} type="button" role="tab" aria-selected={estado === v} className={estado === v ? "is-active" : undefined} onClick={() => setEstado(v)}>{t}</button>)}
      </div>
      {lista.isLoading ? <p className="empty">Cargando…</p> : items.length === 0 ? <p className="empty">{estado === "pending" ? "No hay comentarios por revisar." : "No hay comentarios aquí."}</p> : (
        <ul className="rows">
          {items.map(c => (
            <li key={c.id} className="com-fila">
              <span className="rows__main"><strong>{c.guestName || c.userName || "Anónimo"}{c.postTitle ? <span className="pa-tenue"> en «{c.postTitle}»</span> : null}</strong><small className="web-comentario">{c.content}</small><small>{fecha(c.createdAt)}</small></span>
              <span className="com-acciones">
                {estado !== "approved" && <button type="button" className="pa-accion" disabled={cambiar.isPending} onClick={() => cambiar.mutate({ id: c.id, status: "approved" })}>Aprobar</button>}
                {estado !== "rejected" && <button type="button" className="pa-accion" disabled={cambiar.isPending} onClick={() => cambiar.mutate({ id: c.id, status: "rejected" })}>Rechazar</button>}
                <Confirmar texto="Borrar" pregunta="¿Borrar este comentario?" si="Sí, borrar" onSi={() => borrar.mutate({ id: c.id })} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function CategoriasBlog() {
  const refrescar = useRefrescar();
  const lista = trpc.blog.getCategories.useQuery();
  const [nombre, setNombre] = useState("");
  const crear = trpc.blog.createCategory.useMutation({ onSuccess: () => { toast.success("Categoría creada"); setNombre(""); refrescar(); }, onError: e => toast.error(textoError(e)) });
  const borrar = trpc.blog.deleteCategory.useMutation({ onSuccess: () => { toast.success("Categoría borrada"); refrescar(); }, onError: e => toast.error(textoError(e)) });
  const items = (lista.data ?? []) as { id: number; name: string; slug: string }[];
  return (
    <Panel title="Categorías del blog">
      <form className="form form--inline" onSubmit={e => { e.preventDefault(); if (nombre.trim()) crear.mutate({ name: nombre.trim() }); }}>
        <label className="field"><span className="field__label">Nueva categoría</span><input value={nombre} onChange={e => setNombre(e.target.value)} maxLength={200} placeholder="Guías de cosplay" /></label>
        <button className="btn" type="submit" disabled={!nombre.trim() || crear.isPending}>Crear</button>
      </form>
      {items.length === 0 ? <p className="empty">Todavía no hay categorías.</p> : (
        <ul className="rows">
          {items.map(c => (
            <li key={c.id} className="com-fila"><span className="rows__main"><strong>{c.name}</strong><small>/{c.slug}</small></span>
              <span className="com-acciones"><Confirmar texto="Borrar" pregunta={`¿Borrar la categoría «${c.name}»? Sus artículos quedan sin categoría.`} si="Sí, borrar" onSi={() => borrar.mutate({ id: c.id })} /></span></li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function Blog() {
  // Los avisos de comentarios llegan con ?sub=comments
  const [parte, setParte] = useState<"articulos" | "comentarios" | "categorias">(() => new URLSearchParams(window.location.search).get("sub") === "comments" ? "comentarios" : "articulos");
  const pendientes = trpc.blog.getAllComments.useQuery({ status: "pending" }, { refetchOnMount: "always", refetchInterval: 60_000 });
  const n = ((pendientes.data ?? []) as unknown[]).length;
  useEffect(() => { /* al cambiar de parte se vuelve arriba */ window.scrollTo({ top: 0 }); }, [parte]);
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Partes del blog">
        <button type="button" role="tab" aria-selected={parte === "articulos"} className={parte === "articulos" ? "is-active" : undefined} onClick={() => setParte("articulos")}>Artículos</button>
        <button type="button" role="tab" aria-selected={parte === "comentarios"} className={parte === "comentarios" ? "is-active" : undefined} onClick={() => setParte("comentarios")}>Comentarios{n ? <span className="tabs__n tabs__n--hot">{n}</span> : null}</button>
        <button type="button" role="tab" aria-selected={parte === "categorias"} className={parte === "categorias" ? "is-active" : undefined} onClick={() => setParte("categorias")}>Categorías</button>
      </div>
      {parte === "articulos" ? <Articulos /> : parte === "comentarios" ? <Comentarios /> : <CategoriasBlog />}
    </>
  );
}
