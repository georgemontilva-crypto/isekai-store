import { useCallback, useEffect, useRef, useState, Component, type ReactNode } from "react";
import { BarChart3, Camera, Check, Clock, ExternalLink, Eye, Gift, IdCard, ImagePlus, LayoutGrid, Loader2, LogIn, MousePointerClick, Pause, Play, QrCode, ScanLine, Smartphone, Store, Ticket, Users, XCircle } from "lucide-react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { openLoginModal } from "@/const";
import { enLaWeb } from "@/lib/appActual";
import { comprimirImagen } from "@/lib/comprimirImagen";
import QrScanner from "@/components/admin/QrScanner";
import { Aviso, Cargando, Chip, Encabezado, Vacio } from "@/components/portal";

/**
 * Portal de las marcas patrocinantes (marcas.isekaiworld.co).
 *
 *   · Inicio: cómo va su marca y qué le falta.
 *   · Mi marca: su perfil (se publica al momento en la web, el Level Pass y el Guild).
 *   · Beneficios: los propone; salen cuando el equipo los aprueba; luego los activa o pausa.
 *   · Validar: al cosplayer, su carnet y luego el QR de su teléfono; al asistente, su boleto.
 *   · Resultados: vistas, toques y canjes.
 */

type Seccion = "inicio" | "perfil" | "beneficios" | "validar" | "resultados";
type Publico = "pass" | "guild";
const SECCIONES: { id: Seccion; texto: string; corto: string; Icono: typeof LayoutGrid }[] = [
  { id: "inicio", texto: "Inicio", corto: "Inicio", Icono: LayoutGrid },
  { id: "perfil", texto: "Mi marca", corto: "Marca", Icono: Store },
  { id: "beneficios", texto: "Beneficios", corto: "Beneficios", Icono: Gift },
  { id: "validar", texto: "Validar", corto: "Validar", Icono: ScanLine },
  { id: "resultados", texto: "Resultados", corto: "Resultados", Icono: BarChart3 },
];
const seccionDeHash = (): Seccion => (SECCIONES.find(s => `#${s.id}` === window.location.hash)?.id ?? "inicio");
const PARA: Record<Publico, { titulo: string; quien: string; Icono: typeof Ticket; como: string }> = {
  pass: { titulo: "Asistentes del Level Pass", quien: "Quien va al Isekai World Fest", Icono: Ticket, como: "Lo validas escaneando su boleto." },
  guild: { titulo: "Cosplayers del Guild", quien: "Los cosplayers del Isekai Cosplay Guild", Icono: Users, como: "Lo validas escaneando su carnet y luego el QR que cambia cada 30 s en su Guild." },
};

/** Si la cámara falla, la pantalla sigue viva y se escribe el código */
class EscanerSeguro extends Component<{ children: ReactNode; onFallo: () => void }, { roto: boolean }> {
  state = { roto: false };
  static getDerivedStateFromError() { return { roto: true }; }
  componentDidCatch() { this.props.onFallo(); }
  render() { return this.state.roto ? null : this.props.children; }
}

/** Los errores de validación llegan como JSON: se muestra el primer motivo en texto simple */
const textoError = (e: { message?: string }) => {
  const m = String(e?.message ?? "").trim();
  if (m.startsWith("[")) { try { return JSON.parse(m)[0]?.message ?? "Revisa los datos"; } catch { return "Revisa los datos"; } }
  return m || "Algo salió mal. Inténtalo de nuevo.";
};

const enBase64 = (f: File) => new Promise<string>((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] ?? "");
  r.onerror = () => mal(new Error("No se pudo leer la imagen"));
  r.readAsDataURL(f);
});

export default function PortalMarcas() {
  const { user, isAuthenticated, loading, logout } = useAuth();
  const [seccion, setSeccionEstado] = useState<Seccion>(seccionDeHash);
  useEffect(() => {
    const alCambiar = () => setSeccionEstado(seccionDeHash());
    window.addEventListener("hashchange", alCambiar);
    window.addEventListener("popstate", alCambiar);
    return () => { window.removeEventListener("hashchange", alCambiar); window.removeEventListener("popstate", alCambiar); };
  }, []);
  const ir = useCallback((s: Seccion) => {
    if (`#${s}` !== window.location.hash) window.history.pushState(null, "", `/#${s}`);
    setSeccionEstado(s);
    window.scrollTo({ top: 0 });
  }, []);

  const [marcaId, setMarcaId] = useState<number | undefined>(undefined);
  const yo = trpc.marca.yo.useQuery(marcaId ? { marcaId } : undefined, { enabled: isAuthenticated });
  const panel = yo.data?.panel ?? null;

  if (loading) return <Cargando texto="Cargando tu portal" />;
  if (!isAuthenticated) {
    return (
      <main className="flex min-h-[78dvh] items-center justify-center px-5 py-12">
        <section className="pt-tarjeta pt-tarjeta--portal pt-entra w-full max-w-md p-6 sm:p-8" aria-labelledby="marcas-entrar">
          <p className="pt-eyebrow">Isekai World Fest</p>
          <h1 id="marcas-entrar" className="pt-titulo mt-2 text-[30px]">Portal de <span className="pt-texto-portal">marcas</span></h1>
          <p className="mt-3 text-[15px] leading-relaxed text-pt-texto-2">Administra tu marca en el Fest: tu perfil, tus beneficios para asistentes y cosplayers, y tus resultados.</p>
          <button type="button" onClick={() => openLoginModal()} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque mt-7"><LogIn aria-hidden /> Entrar</button>
          <p className="mt-3 text-center text-xs text-pt-tenue">Usa el correo que registró el equipo de Isekai World para tu marca.</p>
        </section>
      </main>
    );
  }
  if (yo.isLoading) return <Cargando texto="Cargando tu marca" />;
  if (!panel) {
    return (
      <main className="flex min-h-[70dvh] items-center justify-center px-5 py-12">
        <section className="pt-tarjeta w-full max-w-md p-6 sm:p-8">
          <p className="pt-eyebrow">Portal de marcas</p>
          <h1 className="pt-titulo mt-2 text-[26px]">Este correo no tiene una marca</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-pt-texto-2">
            Entraste como <strong className="break-all text-pt-texto">{yo.data?.correo ?? user?.email}</strong>. Si tu marca es aliada del Fest, pídele al equipo de Isekai World que registre este correo como contacto, o entra con el que registraron.
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <button type="button" onClick={() => void logout()} className="pt-boton pt-boton--secundario pt-boton--bloque">Entrar con otra cuenta</button>
            <a href="mailto:ventas@isekaiworld.co" className="pt-boton pt-boton--fantasma pt-boton--bloque">Escribir a ventas@isekaiworld.co</a>
          </div>
        </section>
      </main>
    );
  }

  const m = panel.marca;
  const nav = (movil: boolean) => SECCIONES.map(({ id, texto, corto, Icono }) => (
    <button key={id} type="button" onClick={() => ir(id)} aria-current={seccion === id ? "page" : undefined}>
      <Icono aria-hidden />{movil ? corto : <span className="flex-1">{texto}</span>}
    </button>
  ));

  return (
    <div className="pb-28 md:pb-16">
      <div className="container max-w-5xl py-6 md:py-10">
        <div className="md:grid md:grid-cols-[220px_minmax(0,1fr)] md:items-start md:gap-10">
          <aside className="sticky top-24 hidden md:block">
            <div className="pt-tarjeta pt-hud flex items-center gap-3 p-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-pt-s bg-pt-hundido">
                {(m.logoUrl || m.imagenUrl) && <img src={m.logoUrl || m.imagenUrl} alt="" className={`h-full w-full ${m.logoUrl ? "object-contain p-1" : "object-cover"}`} />}
              </span>
              <span className="min-w-0"><span className="pt-eyebrow block">Tu marca</span><span className="block truncate text-sm font-semibold text-pt-texto">{m.nombre}</span></span>
            </div>
            <nav aria-label="Secciones" className="pt-menu-lateral mt-4">{nav(false)}</nav>
          </aside>
          <div className="min-w-0">
            {yo.data?.esAdmin && (yo.data.marcas.length > 1) && (
              <label className="mb-5 block">
                <span className="pt-eyebrow mb-2 block">Vista del equipo: ver la marca</span>
                <select className="pt-entrada" value={m.id} onChange={e => setMarcaId(Number(e.target.value))}>
                  {yo.data.marcas.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                </select>
              </label>
            )}
            {seccion === "inicio" && <Inicio panel={panel} ir={ir} />}
            {seccion === "perfil" && <MiMarca key={m.id} panel={panel} />}
            {seccion === "beneficios" && <Beneficios key={m.id} panel={panel} />}
            {seccion === "validar" && <Validar marcaId={m.id} beneficios={panel.beneficios} />}
            {seccion === "resultados" && <Resultados panel={panel} />}
          </div>
        </div>
      </div>
      <nav className="pt-barra-app md:hidden" aria-label="Secciones">{nav(true)}</nav>
    </div>
  );
}

type Panel = NonNullable<inferRouterOutputs<AppRouter>["marca"]["yo"]["panel"]>;

// ── Inicio ───────────────────────────────────────────────────────────────
function Inicio({ panel, ir }: { panel: Panel; ir: (s: Seccion) => void }) {
  const m = panel.marca, r = panel.resultados;
  const pendientes: { t: string; s: Seccion }[] = [];
  if (!m.logoUrl) pendientes.push({ t: "Sube tu logo", s: "perfil" });
  if (!m.descripcion) pendientes.push({ t: "Cuéntale a la gente qué hacen", s: "perfil" });
  if (!(m.instagram || m.tiktok || m.facebook || m.youtube || m.x || m.whatsapp || m.enlace)) pendientes.push({ t: "Agrega tus redes", s: "perfil" });
  if (!panel.beneficios.pass?.texto && panel.beneficios.pass?.estado !== "pendiente") pendientes.push({ t: "Propón un beneficio para los asistentes", s: "beneficios" });
  if (!panel.beneficios.guild?.texto && panel.beneficios.guild?.estado !== "pendiente") pendientes.push({ t: "Propón un beneficio para los cosplayers", s: "beneficios" });

  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Portal de marcas" titulo={m.nombre} accion={
        <a href={enLaWeb(`/marcas/${m.id}`)} target="_blank" rel="noopener noreferrer" className="pt-boton pt-boton--secundario pt-boton--chico">Ver mi perfil público <ExternalLink aria-hidden /></a>
      }>Así va tu marca en el Isekai World Fest.</Encabezado>
      {!m.activo && <Aviso tono="oro" icono={<Eye aria-hidden />}>Tu marca está oculta por ahora: el equipo la publicará pronto. Puedes ir preparando tu perfil.</Aviso>}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Resumen">
        {[
          { n: r.vistas, t: "Vistas de tu banner", hud: "" },
          { n: r.toques, t: "Toques a tu perfil", hud: "pt-hud--cian" },
          { n: r.canjesGuild, t: "Canjes de cosplayers", hud: "pt-hud--oro" },
          { n: r.canjesPass, t: "Canjes de asistentes", hud: "pt-hud--oro" },
        ].map(c => (
          <div key={c.t} className={`pt-tarjeta pt-hud ${c.hud} p-4 sm:p-5`}>
            <p className="pt-cifra text-[28px]">{c.n.toLocaleString("es-VE")}</p>
            <p className="mt-1.5 text-[12px] text-pt-tenue">{c.t}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-3 sm:grid-cols-2" aria-label="Tus beneficios">
        {(["pass", "guild"] as Publico[]).map(p => <EstadoBeneficio key={p} publico={p} b={panel.beneficios[p]} alTocar={() => ir("beneficios")} />)}
      </section>

      {pendientes.length > 0 && (
        <section className="pt-tarjeta overflow-hidden" aria-labelledby="marca-falta">
          <h2 id="marca-falta" className="pt-titulo border-b border-pt-linea px-5 py-4 text-[17px]">Para completar tu marca</h2>
          <ul className="pt-lista">
            {pendientes.map(p => (
              <li key={p.t}><button type="button" onClick={() => ir(p.s)} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left text-sm text-pt-texto hover:bg-white/[0.03]">{p.t}<span className="text-pt-magenta-texto">→</span></button></li>
            ))}
          </ul>
        </section>
      )}
      <button type="button" onClick={() => ir("validar")} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque"><ScanLine aria-hidden /> Validar un beneficio</button>
    </div>
  );
}

function EstadoBeneficio({ publico, b, alTocar }: { publico: Publico; b: Panel["beneficios"][Publico]; alTocar: () => void }) {
  const { titulo, Icono } = PARA[publico];
  const chip = b?.texto ? (b.activo ? <Chip tono="exito">Activo</Chip> : <Chip>Pausado</Chip>) : b?.estado === "pendiente" ? <Chip tono="oro">En revisión</Chip> : b?.estado === "rechazado" ? <Chip tono="error">Necesita cambios</Chip> : <Chip>Sin beneficio</Chip>;
  return (
    <button type="button" onClick={alTocar} className="pt-tarjeta pt-tocable p-5 text-left">
      <span className="flex items-start justify-between gap-3"><span className="pt-eyebrow flex items-center gap-2"><Icono className="h-4 w-4" aria-hidden /> {titulo}</span>{chip}</span>
      <span className="mt-3 block text-[15px] font-semibold leading-snug text-pt-texto">{b?.texto ?? b?.propuesta ?? "Todavía no propones uno"}</span>
      {b?.estado === "pendiente" && b.texto && <span className="mt-1.5 block text-[12px] text-pt-oro">Cambio en revisión: «{b.propuesta}»</span>}
    </button>
  );
}

// ── Mi marca ─────────────────────────────────────────────────────────────
const REDES = [["instagram", "Instagram", "@tumarca"], ["tiktok", "TikTok", "@tumarca"], ["facebook", "Facebook", "tumarca"], ["youtube", "YouTube", "@tucanal"], ["x", "X (Twitter)", "@tumarca"], ["whatsapp", "WhatsApp", "0414 123 4567"]] as const;

function MiMarca({ panel }: { panel: Panel }) {
  const m = panel.marca;
  const utils = trpc.useUtils();
  const [f, setF] = useState(() => ({
    nombre: m.nombre, imagenUrl: m.imagenUrl, logoUrl: m.logoUrl ?? "", enlace: m.enlace ?? "", descripcion: m.descripcion ?? "",
    categoria: m.categoria ?? "", ubicacion: m.ubicacion ?? "",
    instagram: m.instagram ?? "", tiktok: m.tiktok ?? "", facebook: m.facebook ?? "", youtube: m.youtube ?? "", x: m.x ?? "", whatsapp: m.whatsapp ?? "",
  }));
  const [subiendo, setSubiendo] = useState<"banner" | "logo" | null>(null);
  const subir = trpc.marca.subirImagen.useMutation();
  const guardar = trpc.marca.guardar.useMutation({
    onSuccess: () => { toast.success("Perfil guardado: ya se ve en la web, el Level Pass y el Guild"); void utils.marca.yo.invalidate(); },
    onError: e => toast.error(textoError(e)),
  });
  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }));
  const elegir = async (archivo: File | undefined, cual: "banner" | "logo") => {
    if (!archivo) return;
    if (archivo.size > 12 * 1024 * 1024) { toast.error("La imagen supera 12 MB"); return; }
    setSubiendo(cual);
    try {
      const c = await comprimirImagen(archivo, { ladoMaximo: cual === "logo" ? 800 : 1600 });
      const { url } = await subir.mutateAsync({ marcaId: m.id, fileName: c.name, contentType: c.type, base64Data: await enBase64(c) });
      setF(x => (cual === "logo" ? { ...x, logoUrl: url } : { ...x, imagenUrl: url }));
      toast.success(cual === "logo" ? "Logo listo: guarda para publicarlo" : "Portada lista: guarda para publicarla");
    } catch (e: any) { toast.error(textoError(e ?? {})); } finally { setSubiendo(null); }
  };
  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.nombre.trim()) { toast.error("Escribe el nombre de tu marca"); return; }
    if (f.enlace.trim() && !/^https:\/\//i.test(f.enlace.trim())) { toast.error("El sitio web debe empezar con https://"); return; }
    guardar.mutate({ marcaId: m.id, ...f });
  };

  return (
    <form className="flex flex-col gap-5" onSubmit={enviar} noValidate>
      <Encabezado eyebrow="Portal de marcas" titulo="Mi marca" accion={
        <a href={enLaWeb(`/marcas/${m.id}`)} target="_blank" rel="noopener noreferrer" className="pt-boton pt-boton--secundario pt-boton--chico">Ver público <ExternalLink aria-hidden /></a>
      }>Lo que guardes aquí se publica al momento en la web del Fest, el Level Pass y el Guild.</Encabezado>

      <section className="pt-tarjeta overflow-hidden" aria-labelledby="mm-imagenes">
        <h2 id="mm-imagenes" className="sr-only">Imágenes</h2>
        <div className="relative aspect-[12/5] bg-pt-hundido">
          {f.imagenUrl && <img src={f.imagenUrl} alt="Portada" className="h-full w-full object-cover" />}
          <label className="pt-boton pt-boton--secundario pt-boton--chico absolute right-3 top-3 cursor-pointer !bg-black/60 backdrop-blur">
            {subiendo === "banner" ? <Loader2 className="animate-spin" aria-hidden /> : <Camera aria-hidden />} {f.imagenUrl ? "Cambiar portada" : "Subir portada"}
            <input type="file" accept="image/*" className="sr-only" disabled={subiendo !== null} onChange={e => { void elegir(e.target.files?.[0], "banner"); e.target.value = ""; }} />
          </label>
        </div>
        <div className="flex items-end gap-4 px-5 pb-5">
          <label className="relative z-10 -mt-10 cursor-pointer rounded-[18px] bg-pt-capa p-1.5" aria-label={f.logoUrl ? "Cambiar logo" : "Subir logo"}>
            <span className="flex h-[88px] w-[88px] items-center justify-center overflow-hidden rounded-pt border border-pt-linea bg-pt-hundido">
              {subiendo === "logo" ? <Loader2 className="h-6 w-6 animate-spin text-pt-tenue" aria-hidden /> : f.logoUrl ? <img src={f.logoUrl} alt="" className="h-full w-full object-contain p-2" /> : <ImagePlus className="h-6 w-6 text-pt-tenue" aria-hidden />}
            </span>
            <input type="file" accept="image/*" className="sr-only" disabled={subiendo !== null} onChange={e => { void elegir(e.target.files?.[0], "logo"); e.target.value = ""; }} />
          </label>
          <p className="pb-1 text-[12.5px] text-pt-tenue">Portada horizontal (1200 × 500) y logo cuadrado. Toca cada uno para cambiarlo.</p>
        </div>
      </section>

      <section className="pt-tarjeta grid gap-4 p-5 sm:grid-cols-2 sm:p-6" aria-labelledby="mm-datos">
        <h2 id="mm-datos" className="pt-titulo text-[17px] sm:col-span-2">Datos</h2>
        <label><span className="pt-etiqueta">Nombre de la marca</span><input className="pt-entrada" value={f.nombre} onChange={cambiar("nombre")} maxLength={120} /></label>
        <label><span className="pt-etiqueta">Categoría</span><input className="pt-entrada" value={f.categoria} onChange={cambiar("categoria")} maxLength={60} placeholder="Tienda, bebidas, gaming…" /></label>
        <label className="sm:col-span-2"><span className="pt-etiqueta">Sobre tu marca</span><textarea className="pt-entrada" value={f.descripcion} onChange={cambiar("descripcion")} maxLength={800} rows={4} placeholder="Qué hacen, qué venden, por qué visitarlos en el Fest." /><span className="pt-ayuda block">{f.descripcion.length}/800</span></label>
        <label><span className="pt-etiqueta">Dónde están en el evento</span><input className="pt-entrada" value={f.ubicacion} onChange={cambiar("ubicacion")} maxLength={120} placeholder="Stand 12, pasillo B" /></label>
        <label><span className="pt-etiqueta">Sitio web</span><input className="pt-entrada" value={f.enlace} onChange={cambiar("enlace")} type="url" inputMode="url" maxLength={500} placeholder="https://…" /></label>
      </section>

      <section className="pt-tarjeta grid gap-4 p-5 sm:grid-cols-2 sm:p-6" aria-labelledby="mm-redes">
        <div className="sm:col-span-2"><h2 id="mm-redes" className="pt-titulo text-[17px]">Redes</h2><p className="mt-1 text-[13px] text-pt-tenue">Basta con tu usuario; el WhatsApp, con el número.</p></div>
        {REDES.map(([k, t, ph]) => (
          <label key={k}><span className="pt-etiqueta">{t}</span><input className="pt-entrada" value={f[k]} onChange={cambiar(k)} maxLength={300} placeholder={ph} inputMode={k === "whatsapp" ? "tel" : "text"} autoCapitalize="off" /></label>
        ))}
      </section>

      <button type="submit" disabled={guardar.isPending || subiendo !== null} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque">
        {guardar.isPending ? "Guardando…" : "Guardar y publicar"}
      </button>
    </form>
  );
}

// ── Beneficios ───────────────────────────────────────────────────────────
function Beneficios({ panel }: { panel: Panel }) {
  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Portal de marcas" titulo="Beneficios">
        Propón un beneficio para cada público. El equipo de Isekai World lo revisa y, al aprobarlo, se publica activo. Después puedes pausarlo y volver a activarlo cuando quieras.
      </Encabezado>
      {(["pass", "guild"] as Publico[]).map(p => <TarjetaBeneficio key={p} marcaId={panel.marca.id} publico={p} b={panel.beneficios[p]} />)}
    </div>
  );
}

function TarjetaBeneficio({ marcaId, publico, b }: { marcaId: number; publico: Publico; b: Panel["beneficios"][Publico] }) {
  const { titulo, quien, Icono, como } = PARA[publico];
  const utils = trpc.useUtils();
  const [texto, setTexto] = useState("");
  const [editando, setEditando] = useState(false);
  const proponer = trpc.marca.proponer.useMutation({
    onSuccess: () => { toast.success("Enviado a revisión. Te avisaremos por correo."); setTexto(""); setEditando(false); void utils.marca.yo.invalidate(); },
    onError: e => toast.error(textoError(e)),
  });
  const activar = trpc.marca.activar.useMutation({
    onSuccess: (_r, v) => { toast.success(v.activo ? "Beneficio activado" : "Beneficio pausado"); void utils.marca.yo.invalidate(); },
    onError: e => toast.error(textoError(e)),
  });
  const pendiente = b?.estado === "pendiente";
  const mostrarForm = editando || (!b?.texto && !pendiente);
  const id = `beneficio-${publico}`;
  return (
    <section className={`pt-tarjeta p-5 sm:p-6 ${b?.texto && b.activo ? "pt-tarjeta--portal" : ""}`} aria-labelledby={`${id}-t`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${id}-t`} className="pt-titulo flex items-center gap-2 text-[19px]"><Icono className="h-5 w-5 text-pt-magenta-texto" aria-hidden /> {titulo}</h2>
          <p className="mt-1 text-[13px] text-pt-tenue">{quien}. {como}</p>
        </div>
        {b?.texto ? (b.activo ? <Chip tono="exito">Activo</Chip> : <Chip>Pausado</Chip>) : pendiente ? <Chip tono="oro">En revisión</Chip> : null}
      </div>

      {b?.texto && (
        <div className="mt-4 rounded-pt bg-pt-hundido p-4">
          <p className="pt-eyebrow">Publicado</p>
          <p className="mt-1.5 text-[16px] font-semibold text-pt-texto">{b.texto}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={activar.isPending} onClick={() => activar.mutate({ marcaId, publico, activo: !b.activo })} className={`pt-boton pt-boton--chico ${b.activo ? "pt-boton--secundario" : "pt-boton--oro"}`}>
              {b.activo ? <><Pause aria-hidden /> Pausar</> : <><Play aria-hidden /> Activar</>}
            </button>
            {!pendiente && !editando && <button type="button" onClick={() => { setEditando(true); setTexto(b.texto ?? ""); }} className="pt-boton pt-boton--fantasma pt-boton--chico">Proponer un cambio</button>}
          </div>
        </div>
      )}
      {pendiente && (
        <Aviso tono="oro" icono={<Clock aria-hidden />} className="mt-4">
          <span><strong className="text-pt-texto">En revisión:</strong> «{b!.propuesta}». {b?.texto ? "Mientras tanto sigue publicado el anterior." : "Te avisaremos por correo."}</span>
        </Aviso>
      )}
      {b?.estado === "rechazado" && (
        <Aviso tono="error" icono={<XCircle aria-hidden />} className="mt-4">
          <span><strong className="text-pt-texto">No se aprobó «{b.propuesta}».</strong> Motivo: {b.motivo ?? "sin motivo"}. Puedes corregirlo y enviarlo de nuevo.</span>
        </Aviso>
      )}
      {mostrarForm && !pendiente && (
        <form className="mt-4" onSubmit={e => { e.preventDefault(); proponer.mutate({ marcaId, publico, texto }); }}>
          <label htmlFor={`${id}-txt`} className="pt-etiqueta">{b?.texto ? "Nuevo beneficio" : "Tu beneficio"}</label>
          <textarea id={`${id}-txt`} className="pt-entrada !min-h-[84px]" value={texto} onChange={e => setTexto(e.target.value)} maxLength={200} rows={2}
            placeholder={publico === "guild" ? "Ej.: 20% en toda la tienda para cosplayers del Guild" : "Ej.: 10% en accesorios mostrando tu Level Pass"} />
          <p className="pt-ayuda">{texto.length}/200 · Corto y claro: es lo que verán en su teléfono.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" disabled={proponer.isPending || texto.trim().length < 4} className="pt-boton pt-boton--primario">{proponer.isPending ? "Enviando…" : "Enviar a revisión"}</button>
            {editando && <button type="button" onClick={() => setEditando(false)} className="pt-boton pt-boton--fantasma">Cancelar</button>}
          </div>
        </form>
      )}
    </section>
  );
}

// ── Validar ──────────────────────────────────────────────────────────────
type Resultado = { ok: true; publico: Publico; nombre: string; foto: string | null; beneficio: string; detalle: string } | { ok: false; error: string };
type CarnetLeido = { codigo: string; nombre: string; foto: string | null; nivel: string | null };
const esCarnet = (t: string) => /\/carnet\/[A-Za-z0-9_-]{20,40}/.test(t);
const esQrGuild = (t: string) => t.trim().startsWith("IWG-");

/**
 * Asistente: un paso (su boleto). Cosplayer: dos pasos, de la misma persona:
 * 1) su carnet (QR fijo con código secreto) y 2) el QR que cambia cada 30 s
 * en su Guild. Así no basta con una foto del carnet ni con el teléfono de otro.
 */
function Validar({ marcaId, beneficios }: { marcaId: number; beneficios: Panel["beneficios"] }) {
  const utils = trpc.useUtils();
  const [escaneando, setEscaneando] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [carnet, setCarnet] = useState<CarnetLeido | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const resRef = useRef<HTMLDivElement>(null);
  const vibrar = (p: number | number[]) => { try { navigator.vibrate?.(p); } catch { /* */ } };
  const fallo = (e: { message?: string }) => { setResultado({ ok: false, error: textoError(e) }); vibrar([40, 60, 40]); };
  const validar = trpc.marca.validar.useMutation({
    onSuccess: r => { setResultado({ ok: true, ...r }); setCodigo(""); setCarnet(null); vibrar(60); void utils.marca.yo.invalidate(); },
    onError: fallo,
  });
  const leerCarnet = trpc.marca.leerCarnet.useMutation({ onError: fallo });
  useEffect(() => { if (resultado) resRef.current?.focus(); }, [resultado]);
  const ocupado = validar.isPending || leerCarnet.isPending;
  const activos = (["pass", "guild"] as Publico[]).filter(p => beneficios[p]?.texto && beneficios[p]?.activo);

  const enviar = (crudo: string) => {
    const v = crudo.trim();
    if (v.length < 3) return;
    setResultado(null);
    if (esCarnet(v)) {
      // Paso 1 del cosplayer
      leerCarnet.mutate({ marcaId, codigo: v }, { onSuccess: c => { setCarnet({ codigo: v, ...c }); setCodigo(""); vibrar(40); } });
    } else if (esQrGuild(v) && !carnet) {
      fallo({ message: "Primero escanea el carnet del cosplayer; después, este QR de su teléfono." });
    } else {
      validar.mutate({ marcaId, codigo: v, ...(esQrGuild(v) && carnet ? { carnet: carnet.codigo } : {}) });
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Portal de marcas" titulo="Validar un beneficio">
        {carnet ? "Paso 2: escanea el QR de beneficios que el cosplayer abre en su teléfono." : "Cosplayer: escanea su carnet y luego el QR de su teléfono. Asistente: escanea su boleto."}
      </Encabezado>
      {activos.length === 0 && <Aviso tono="oro" icono={<Gift aria-hidden />}>No tienes beneficios activos. Propón uno en Beneficios: cuando se apruebe, podrás validarlo aquí.</Aviso>}

      {carnet && (
        <section className="pt-tarjeta pt-tarjeta--portal pt-entra p-5" aria-labelledby="carnet-leido">
          <ol className="mb-4 flex items-center gap-2 text-[12px] font-semibold" aria-label="Pasos">
            <li className="flex items-center gap-1.5 text-pt-exito"><Check className="h-4 w-4" aria-hidden /> Carnet</li>
            <li aria-hidden className="h-px flex-1 bg-pt-linea" />
            <li className="flex items-center gap-1.5 text-pt-texto" aria-current="step"><Smartphone className="h-4 w-4" aria-hidden /> QR del teléfono</li>
          </ol>
          <div className="flex items-center gap-4">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-pt-hundido">
              {carnet.foto ? <img src={carnet.foto} alt="" className="h-full w-full object-cover" /> : <IdCard className="h-6 w-6 text-pt-tenue" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="pt-eyebrow !text-pt-exito">Carnet vigente</p>
              <p id="carnet-leido" className="truncate text-[18px] font-semibold text-pt-texto">{carnet.nombre}</p>
              <p className="text-[12.5px] text-pt-tenue">Pídele que abra «Mostrar mi QR de beneficios» en su Guild.</p>
            </div>
          </div>
          <button type="button" onClick={() => { setCarnet(null); setResultado(null); }} className="pt-boton pt-boton--fantasma pt-boton--chico mt-3 !px-0">Empezar de nuevo</button>
        </section>
      )}

      {escaneando && (
        <EscanerSeguro onFallo={() => { setEscaneando(false); toast.error("No se pudo abrir la cámara. Escribe el código."); }}>
          <QrScanner onDetectado={t => { setEscaneando(false); enviar(t); }} onCerrar={() => setEscaneando(false)} />
        </EscanerSeguro>
      )}
      <button type="button" onClick={() => { setResultado(null); setEscaneando(true); }} disabled={ocupado} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque">
        {ocupado ? <Loader2 className="animate-spin" aria-hidden /> : <QrCode aria-hidden />} {ocupado ? "Revisando…" : carnet ? "Escanear el QR del teléfono" : "Escanear QR"}
      </button>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); enviar(codigo); }}>
        <label htmlFor="validar-codigo" className="sr-only">{carnet ? "Código del QR del teléfono" : "Código del boleto"}</label>
        <input id="validar-codigo" className="pt-entrada" value={codigo} onChange={e => setCodigo(e.target.value)} placeholder={carnet ? "O escribe el código de su QR" : "O el código del boleto: IW-…"} autoCapitalize="off" autoComplete="off" />
        <button type="submit" disabled={ocupado || codigo.trim().length < 3} className="pt-boton pt-boton--secundario shrink-0">Validar</button>
      </form>

      {resultado && (
        <div ref={resRef} tabIndex={-1} role="status" aria-live="assertive" className="pt-entra outline-none">
          {resultado.ok ? (
            <div className="pt-tarjeta pt-hud p-6 text-center" style={{ borderColor: "rgba(74,222,128,0.5)", ["--pt-hud-c" as string]: "var(--pt-exito)" } as React.CSSProperties}>
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-pt-exito/15 text-pt-exito"><Check className="h-7 w-7" strokeWidth={3} aria-hidden /></span>
              <p className="pt-eyebrow mt-4 !text-pt-exito">Beneficio válido</p>
              {resultado.foto && <img src={resultado.foto} alt="" className="mx-auto mt-4 h-20 w-20 rounded-full object-cover" />}
              <p className="pt-titulo mt-3 text-[24px]">{resultado.nombre}</p>
              <p className="mt-1 text-[13px] text-pt-tenue">{resultado.detalle}</p>
              <p className="mt-4 rounded-pt bg-pt-hundido px-4 py-3 text-[16px] font-semibold text-pt-texto">Aplica: {resultado.beneficio}</p>
            </div>
          ) : (
            <Aviso tono="error" icono={<XCircle aria-hidden />}><strong className="text-pt-texto">No se puede aplicar.</strong> {resultado.error}</Aviso>
          )}
        </div>
      )}
      <p className="text-center text-[12.5px] text-pt-tenue">Cada persona puede usar tu beneficio una vez por día. Cada canje queda en tus resultados.</p>
    </div>
  );
}

// ── Resultados ───────────────────────────────────────────────────────────
function Resultados({ panel }: { panel: Panel }) {
  const r = panel.resultados;
  const fecha = (d: any) => new Date(d).toLocaleString("es-VE", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Portal de marcas" titulo="Resultados">Cuánta gente vio tu marca, abrió tu perfil y usó tus beneficios.</Encabezado>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3" aria-label="Cifras">
        {[
          { n: r.vistas, t: "Vistas de tu banner", Icono: Eye },
          { n: r.toques, t: "Toques a tu perfil", Icono: MousePointerClick },
          { n: r.canjesSemana, t: "Canjes en 7 días", Icono: Gift },
          { n: r.canjesGuild, t: "Canjes de cosplayers", Icono: Users },
          { n: r.canjesPass, t: "Canjes de asistentes", Icono: Ticket },
        ].map(c => (
          <div key={c.t} className="pt-tarjeta pt-hud p-4 sm:p-5">
            <c.Icono className="h-4 w-4 text-pt-tenue" aria-hidden />
            <p className="pt-cifra mt-2 text-[28px]">{c.n.toLocaleString("es-VE")}</p>
            <p className="mt-1.5 text-[12px] text-pt-tenue">{c.t}</p>
          </div>
        ))}
      </section>
      <section aria-labelledby="res-ultimos">
        <h2 id="res-ultimos" className="pt-titulo mb-3 text-[19px]">Últimos canjes</h2>
        {r.recientes.length === 0 ? <Vacio icono={<Gift aria-hidden />} titulo="Aún no hay canjes">Cuando valides un beneficio en tu stand, aparecerá aquí.</Vacio> : (
          <ul className="pt-tarjeta pt-lista overflow-hidden">
            {r.recientes.map((c, i) => (
              <li key={i} className="flex items-center justify-between gap-3 px-5 py-3.5">
                <span className="min-w-0"><span className="block truncate text-sm font-semibold text-pt-texto">{c.nombre || "—"}</span><span className="block text-xs text-pt-tenue">{fecha(c.fecha)}</span></span>
                <Chip tono={c.publico === "guild" ? "magenta" : "cian"}>{c.publico === "guild" ? "Cosplayer" : "Asistente"}</Chip>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
