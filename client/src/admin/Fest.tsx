import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import TableroFest from "@/components/admin/TableroFest";
import TarjetaRuedaPrensa from "@/components/admin/TarjetaRuedaPrensa";
import { Panel, Badge, Confirmar, dinero } from "./ui";
import Stands, { useStands } from "./Stands";
import { BOLETERIA, COMPRAR_BOLETOS } from "@shared/boleteria";
import { useSubirImagen } from "./Tienda";
import { useEvento, ComprasWeb, Boletos, Tipos, Equipo, Codigos, Eventos, PuestaAPunto, LevelPass, DiaDelEvento, TiendasConStand, type Tipo, type Orden, type Extra } from "./Boleteria";

/**
 * Panel del World Fest: resumen, boletería, evento, equipo, Level Pass,
 * patrocinantes y rueda de negocios. Los stands están en Stands.tsx.
 */
// ── Patrocinantes ────────────────────────────────────────────────────────────
const REDES_MARCA = [
  ["instagram", "Instagram", "@marca o enlace"], ["tiktok", "TikTok", "@marca o enlace"], ["facebook", "Facebook", "usuario o enlace"],
  ["youtube", "YouTube", "@canal o enlace"], ["x", "X (Twitter)", "@marca o enlace"], ["whatsapp", "WhatsApp", "0414 123 4567"],
] as const;
type RedMarca = typeof REDES_MARCA[number][0];
type Patro = { id: number; nombre: string; imagenUrl: string; enlace: string | null; activo: boolean; enTienda?: boolean; vistas?: number; clics?: number;
  logoUrl?: string | null; descripcion?: string | null; categoria?: string | null; beneficio?: string | null; ubicacion?: string | null; correoContacto?: string | null } & Partial<Record<RedMarca, string | null>>;
type FormPatro = { id: number; nombre: string; enlace: string; imagenUrl: string; logoUrl: string; descripcion: string; categoria: string; beneficio: string; ubicacion: string; correoContacto: string } & Record<RedMarca, string>;
const PATRO_VACIO: FormPatro = { id: 0, nombre: "", enlace: "", imagenUrl: "", logoUrl: "", descripcion: "", categoria: "", beneficio: "", ubicacion: "", correoContacto: "", instagram: "", tiktok: "", facebook: "", youtube: "", x: "", whatsapp: "" };
const formDe = (p: Patro): FormPatro => ({
  id: p.id, nombre: p.nombre, enlace: p.enlace ?? "", imagenUrl: p.imagenUrl, logoUrl: p.logoUrl ?? "", descripcion: p.descripcion ?? "",
  categoria: p.categoria ?? "", beneficio: p.beneficio ?? "", ubicacion: p.ubicacion ?? "", correoContacto: p.correoContacto ?? "",
  instagram: p.instagram ?? "", tiktok: p.tiktok ?? "", facebook: p.facebook ?? "", youtube: p.youtube ?? "", x: p.x ?? "", whatsapp: p.whatsapp ?? "",
});

const PUBLICO_BENEFICIO = { pass: "Asistentes (Level Pass)", guild: "Cosplayers del Guild" } as const;

/** Beneficios que las marcas propusieron desde su portal: el equipo los aprueba o los devuelve con un motivo */
function BeneficiosPorAprobar() {
  const utils = trpc.useUtils();
  const pendientes = trpc.patrocinantes.beneficiosPendientes.useQuery(undefined, { refetchInterval: 60_000 });
  const listo = (t: string) => () => { toast.success(t); void utils.patrocinantes.beneficiosPendientes.invalidate(); };
  const aprobar = trpc.patrocinantes.aprobarBeneficio.useMutation({ onSuccess: listo("Aprobado: ya está activo y la marca recibió un correo"), onError: e => toast.error(e.message) });
  const rechazar = trpc.patrocinantes.rechazarBeneficio.useMutation({ onSuccess: listo("Devuelto a la marca con tu motivo"), onError: e => toast.error(e.message) });
  const [motivo, setMotivo] = useState<Record<number, string>>({});
  const [devolviendo, setDevolviendo] = useState<number | null>(null);
  const lista = pendientes.data ?? [];
  if (lista.length === 0) return null;
  return (
    <section className="tie__nuevo" aria-labelledby="ben-pend">
      <h3 id="ben-pend" className="ped__sub">Beneficios por aprobar ({lista.length})</h3>
      <p className="field__hint">Las marcas los proponen desde su portal. Al aprobarlo queda activo al momento; si lo devuelves, la marca recibe tu motivo por correo.</p>
      <ul className="ped">
        {lista.map(b => (
          <li key={b.id} className="tie__coleccion">
            <div className="tie__texto">
              <span className="ped__quien"><strong>{b.marca}</strong><span className="ped__insignias"><Badge tone="warn">{PUBLICO_BENEFICIO[b.publico]}</Badge></span></span>
              <span>«{b.propuesta}»</span>
              {b.vigente && <small className="pa-tenue">Reemplazaría al actual: «{b.vigente}»</small>}
              {devolviendo === b.id ? (
                <form className="form form--inline" onSubmit={e => { e.preventDefault(); rechazar.mutate({ id: b.id, motivo: motivo[b.id] ?? "" }, { onSuccess: () => setDevolviendo(null) }); }}>
                  <label className="field tie__ancho"><span className="field__label">Motivo (se le envía a la marca)</span>
                    <input autoFocus value={motivo[b.id] ?? ""} onChange={e => setMotivo(m => ({ ...m, [b.id]: e.target.value }))} maxLength={300} placeholder="Ej.: indica el porcentaje exacto del descuento" /></label>
                  <span className="tie__acciones">
                    <button className="btn btn--small" type="submit" disabled={rechazar.isPending || (motivo[b.id] ?? "").trim().length < 5}>Devolver</button>
                    <button type="button" className="pa-accion" onClick={() => setDevolviendo(null)}>Cancelar</button>
                  </span>
                </form>
              ) : (
                <span className="tie__acciones">
                  <button type="button" className="btn btn--small" disabled={aprobar.isPending} onClick={() => aprobar.mutate({ id: b.id })}>Aprobar</button>
                  <button type="button" className="pa-accion" onClick={() => setDevolviendo(b.id)}>Devolver con motivo</button>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Patrocinantes() {
  const utils = trpc.useUtils();
  const todos = trpc.patrocinantes.todos.useQuery();
  const refrescar = () => { void utils.patrocinantes.invalidate(); };
  const alFallar = (e: { message: string }) => toast.error(e.message);
  const guardar = trpc.patrocinantes.guardar.useMutation({ onSuccess: refrescar, onError: alFallar });
  const borrar = trpc.patrocinantes.borrar.useMutation({ onSuccess: () => { toast.success("Patrocinante eliminado"); refrescar(); }, onError: alFallar });
  const ordenar = trpc.patrocinantes.ordenar.useMutation({ onSuccess: refrescar, onError: alFallar });
  const invitar = trpc.patrocinantes.invitar.useMutation({ onSuccess: () => toast.success("Invitación enviada al correo de la marca"), onError: alFallar });
  const reiniciar = trpc.patrocinantes.reiniciar.useMutation({ onSuccess: () => { toast.success("Contadores en cero"); refrescar(); }, onError: alFallar });
  const subir = useSubirImagen();
  const [f, setF] = useState<FormPatro>(PATRO_VACIO);
  const [subiendo, setSubiendo] = useState<"banner" | "logo" | null>(null);

  const lista = (todos.data ?? []) as unknown as Patro[];
  const mover = (i: number, d: -1 | 1) => { const ids = lista.map(p => p.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; ordenar.mutate({ ids }); };
  const alElegir = async (a: File | undefined, cual: "banner" | "logo") => {
    if (!a) return;
    setSubiendo(cual);
    try { const { url } = await subir(a); setF(x => (cual === "banner" ? { ...x, imagenUrl: url } : { ...x, logoUrl: url })); }
    catch (e: any) { toast.error(e?.message ?? "No se pudo subir la imagen"); } finally { setSubiendo(null); }
  };
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const enlace = f.enlace.trim();
    if (!f.nombre.trim() || !f.imagenUrl) { toast.error("Escribe el nombre y sube el banner"); return; }
    if (enlace && !/^https:\/\//i.test(enlace)) { toast.error("El sitio web debe empezar con https://"); return; }
    if (f.correoContacto.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.correoContacto.trim())) { toast.error("Revisa el correo de la marca"); return; }
    const { id, ...resto } = f;
    guardar.mutate({ ...(id ? { id } : {}), ...resto, nombre: f.nombre.trim(), enlace },
      { onSuccess: () => { toast.success(id ? "Patrocinante guardado" : "Patrocinante agregado"); setF(PATRO_VACIO); } });
  };
  const campo = (k: keyof FormPatro) => ({ value: String(f[k]), onChange: (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value })) });

  return (
    <Panel title="Patrocinantes" lead="Las marcas aliadas, en este orden: una sola lista para el Fest y la tienda. En el Fest su banner rota en el Level Pass y en la portada; con «Mostrar en la tienda» su logo sale en el carrusel de aliados de la tienda. Con un correo de contacto, la marca entra a su propio portal (marcas.isekaiworld.co) para editar su perfil y proponer beneficios.">
      <BeneficiosPorAprobar />
      <form className="form tie__nuevo" onSubmit={enviar}>
        <h3 className="ped__sub">{f.id ? `Editar ${f.nombre || "patrocinante"}` : "Nuevo patrocinante"}</h3>
        <div className="form form--inline">
          <label className="field"><span className="field__label">Nombre de la marca</span><input {...campo("nombre")} maxLength={120} placeholder="Marca" /></label>
          <label className="field"><span className="field__label">Categoría</span><input {...campo("categoria")} maxLength={60} placeholder="Tienda, bebidas, gaming…" /></label>
          <label className="field"><span className="field__label">Sitio web</span><input {...campo("enlace")} type="url" placeholder="https://… (opcional)" maxLength={500} /></label>
        </div>
        <div className="form form--inline">
          <label className="field tie__ancho"><span className="field__label">Beneficio para los asistentes</span><input {...campo("beneficio")} maxLength={200} placeholder="Ej.: 10% de descuento mostrando tu Level Pass" /></label>
          <label className="field"><span className="field__label">Dónde está en el evento</span><input {...campo("ubicacion")} maxLength={120} placeholder="Stand 12, pasillo B" /></label>
        </div>
        <label className="field"><span className="field__label">Correo de la marca (para su portal)</span><input {...campo("correoContacto")} type="email" inputMode="email" autoCapitalize="off" maxLength={190} placeholder="contacto@marca.com" />
          <span className="field__hint">Con este correo la marca entra a marcas.isekaiworld.co. El beneficio que apruebes desde su portal reemplaza al que escribas arriba.</span></label>
        <label className="field"><span className="field__label">Sobre la marca</span><textarea {...campo("descripcion")} rows={3} maxLength={800} placeholder="Qué hacen, qué venden, por qué visitarlos." /><span className="field__hint">{f.descripcion.length}/800 · se ve en su perfil del Level Pass.</span></label>
        <div className="form form--inline">
          {REDES_MARCA.map(([k, t, ph]) => (
            <label key={k} className="field"><span className="field__label">{t}</span><input {...campo(k)} maxLength={300} placeholder={ph} /></label>
          ))}
        </div>
        <p className="field__hint">Las redes aceptan el usuario o el enlace completo; el WhatsApp, el número.</p>
        <div className="tie__acciones">
          {f.imagenUrl && <img className="fes__logo" src={f.imagenUrl} alt="Banner" />}
          <input id="patro-banner" type="file" accept="image/*" hidden onChange={e => { void alElegir(e.target.files?.[0], "banner"); e.target.value = ""; }} />
          <label htmlFor="patro-banner" className={`btn btn--ghost btn--small${subiendo ? " is-off" : ""}`}>{subiendo === "banner" ? "Subiendo…" : f.imagenUrl ? "Cambiar banner" : "Subir banner (1200 × 500)"}</label>
          {f.logoUrl && <img className="fes__logo" src={f.logoUrl} alt="Logo" />}
          <input id="patro-logo" type="file" accept="image/*" hidden onChange={e => { void alElegir(e.target.files?.[0], "logo"); e.target.value = ""; }} />
          <label htmlFor="patro-logo" className={`btn btn--ghost btn--small${subiendo ? " is-off" : ""}`}>{subiendo === "logo" ? "Subiendo…" : f.logoUrl ? "Cambiar logo" : "Subir logo (cuadrado)"}</label>
          <button className="btn btn--small" type="submit" disabled={guardar.isPending || subiendo !== null}>{f.id ? "Guardar" : "Agregar patrocinante"}</button>
          {f.id > 0 && <button type="button" className="pa-accion" onClick={() => setF(PATRO_VACIO)}>Cancelar</button>}
        </div>
      </form>
      {todos.isLoading ? <p className="empty">Cargando…</p> : lista.length === 0 ? <p className="empty">Todavía no hay patrocinantes.</p> : (
        <ul className="ped">
          {lista.map((p, i) => {
            const redes = REDES_MARCA.filter(([k]) => p[k]).length;
            return (
              <li key={p.id} className="tie__coleccion">
                <span className="tie__mini fes__mini">{(p.logoUrl || p.imagenUrl) ? <img src={p.logoUrl || p.imagenUrl} alt="" loading="lazy" /> : null}</span>
                <div className="tie__texto">
                  <span className="ped__quien"><strong>{p.nombre}</strong><span className="ped__insignias">{p.activo === false ? <Badge tone="off">Oculto en el Fest</Badge> : <Badge tone="plain">En el Fest</Badge>}{p.enTienda && <Badge tone="ok">En la tienda</Badge>}</span></span>
                  <small className="pa-tenue">{p.correoContacto ? `Portal: ${p.correoContacto} · ` : "Sin correo de portal · "}{p.vistas ?? 0} vistas · {p.clics ?? 0} toques{p.categoria ? ` · ${p.categoria}` : ""} · {redes ? `${redes} red${redes === 1 ? "" : "es"}` : "sin redes"}{p.descripcion ? "" : " · sin descripción"}</small>
                  <span className="tie__acciones">
                    <button type="button" className="pa-accion" disabled={i === 0 || ordenar.isPending} onClick={() => mover(i, -1)}>Subir</button>
                    <button type="button" className="pa-accion" disabled={i === lista.length - 1 || ordenar.isPending} onClick={() => mover(i, 1)}>Bajar</button>
                    <button type="button" className="pa-accion" disabled={guardar.isPending} onClick={() => guardar.mutate({ id: p.id, nombre: p.nombre, imagenUrl: p.imagenUrl, enlace: p.enlace ?? "", activo: p.activo === false })}>{p.activo === false ? "Mostrar en el Fest" : "Ocultar del Fest"}</button>
                    <button type="button" className="pa-accion" disabled={guardar.isPending} onClick={() => guardar.mutate({ id: p.id, nombre: p.nombre, imagenUrl: p.imagenUrl, enlace: p.enlace ?? "", enTienda: !p.enTienda }, { onSuccess: () => toast.success(p.enTienda ? "Quitado del carrusel de la tienda" : "Ahora sale en el carrusel de aliados de la tienda") })}>{p.enTienda ? "Quitar de la tienda" : "Mostrar en la tienda"}</button>
                    <button type="button" className="pa-accion" onClick={() => { setF(formDe(p)); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Editar</button>
                    {p.correoContacto && <Confirmar texto="Invitar a su portal" pregunta={`¿Enviar a ${p.correoContacto} el enlace de su portal?`} si="Sí, enviar" disabled={invitar.isPending} onSi={() => invitar.mutate({ id: p.id })} />}
                    <Confirmar texto="Poner contadores en cero" pregunta="¿Borrar las vistas y toques de este patrocinante?" si="Sí" disabled={reiniciar.isPending} onSi={() => reiniciar.mutate({ id: p.id })} />
                    <Confirmar texto="Eliminar" pregunta="¿Eliminar este patrocinante?" si="Sí, eliminar" disabled={borrar.isPending} onSi={() => borrar.mutate({ id: p.id })} />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** El Guardián del Portal: cómo va y reiniciarlo con la vida que se elija */
function JefeRaid() {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.raid.adminResumen.useQuery(undefined, { refetchInterval: 15_000 });
  const [vida, setVida] = useState("2000000");
  const reiniciar = trpc.raid.reiniciar.useMutation({
    onSuccess: () => { toast.success("Jefe reiniciado: todos empiezan en cero"); utils.raid.adminResumen.invalidate(); },
    onError: e => toast.error(e.message),
  });
  const n = parseInt(vida, 10) || 0;
  const num = (v: number) => v.toLocaleString("es-VE");
  return (
    <Panel title="Jefe del raid" lead="El Guardián del Portal, el jefe que todos golpean desde la web.">
      {isLoading ? <p className="empty">Cargando…</p> : !data ? <p className="empty">No hay un jefe activo. Reinícialo abajo para crear uno.</p> : (
        <dl className="stats stats--wide">
          <div><dt>Vida</dt><dd>{num(data.vida)} / {num(data.vidaMax)}</dd></div>
          <div><dt>Daño recibido</dt><dd>{num(data.danio)}</dd></div>
          <div><dt>Cazadores</dt><dd>{num(data.cazadores)}</dd></div>
          <div><dt>Estado</dt><dd>{data.derrotado ? "Derrotado" : data.sinLimite ? "Vivo · hoy sin límite" : "Vivo"}</dd></div>
        </dl>
      )}
      <form className="form form--inline" onSubmit={(e: FormEvent) => e.preventDefault()}>
        <label className="field"><span className="field__label">Vida del jefe nuevo</span><input value={vida} onChange={e => setVida(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="2000000" /></label>
      </form>
      <p className="pa-lead">Reiniciar archiva al jefe actual con todo su historial y pone uno nuevo con esa vida. Todos los cazadores empiezan en cero: su daño, la tabla de los 10, el progreso de veterano y la vida completa. Los bonos por invitar se conservan.</p>
      <p className="ped__pie">
        <Confirmar texto="Reiniciar jefe" pregunta={`¿Reiniciar al jefe con ${num(n)} de vida? Los contadores de todos quedan en cero.`} si="Sí, reiniciar" disabled={reiniciar.isPending || n < 1000} onSi={() => reiniciar.mutate({ vidaMax: n })} />
      </p>
    </Panel>
  );
}

export type VistaFest = "hoy" | "boletos" | "evento" | "dia" | "stands" | "equipo" | "levelpass" | "patrocinantes" | "rueda";

/** Lo pendiente de cada parte del Fest, para el menú y el inicio del panel */
export function useAvisosFest(activo = true) {
  const ops = { refetchInterval: 60_000, enabled: activo };
  const ordenes = trpc.boletosOnline.ordenes.useQuery(undefined, ops);
  const beneficiosPend = trpc.patrocinantes.beneficiosPendientes.useQuery(undefined, ops);
  const extras = trpc.standTienda.extras.useQuery(undefined, ops);
  const { porRevisar, piden, vencidos, ordenesPorConfirmar } = useStands(activo);
  const boletos = ((ordenes.data ?? []) as unknown as Orden[]).filter(o => o.estado === "pendiente").length;
  const equipo = ((extras.data ?? []) as unknown as Extra[]).filter(e => e.estado === "pendiente").length;
  const patrocinantes = (beneficiosPend.data ?? []).length;
  const pagosStand = porRevisar.length + ordenesPorConfirmar.length;
  return { boletos, equipo, patrocinantes, pagosStand, cashea: piden.length, vencidos: vencidos.length, stands: pagosStand + piden.length + vencidos.length };
}

/** Lo esencial de un vistazo; las gráficas y el detalle, solo si se piden */
function Resumen({ ir }: { ir: (v: VistaFest) => void }) {
  const [todo, setTodo] = useState(false);
  const { mesas, deben, cobrado, saldo, cargando } = useStands();
  const libres = mesas.filter(m => m.estado === "libre").length, vendibles = mesas.filter(m => m.estado !== "bloqueado").length;
  return (
    <Panel title="Cómo va el Fest" action={<button type="button" className="btn btn--ghost btn--small" aria-expanded={todo} onClick={() => setTodo(v => !v)}>{todo ? "Ver menos" : "Ver el detalle"}</button>}>
      {cargando ? <p className="empty">Cargando…</p> : (
        <dl className="stats stats--wide">
          <div><dt>Stands vendidos</dt><dd>{vendibles - libres}<small className="fes__de"> de {vendibles}</small></dd></div>
          <div><dt>Cobrado en stands</dt><dd>{dinero(cobrado)}</dd></div>
          <div><dt>Por cobrar</dt><dd>{dinero(saldo)}<small className="fes__de"> de {deben.length} {deben.length === 1 ? "tienda" : "tiendas"}</small></dd></div>
        </dl>
      )}
      {todo && <TableroFest alRevisarStands={() => ir("stands")} />}
    </Panel>
  );
}

/**
 * Cada parte del World Fest. La elige el menú del panel del Fest; aquí solo
 * se arma lo que va en cada una.
 */
export default function Fest({ vista, ir }: { vista: VistaFest; ir: (v: VistaFest) => void }) {
  const { evento, eventos, elegir } = useEvento();
  const tipos = trpc.tickets.tipos.useQuery({ eventId: evento?.id ?? 0 }, { enabled: Boolean(evento) });
  const listaTipos = (tipos.data ?? []) as unknown as Tipo[];
  const sinEvento = <Panel title="Sin evento"><p className="empty">Todavía no hay un evento creado. Créalo en «Evento».</p></Panel>;
  return (
    <>
      {eventos.length > 1 && evento && ["boletos", "evento", "levelpass", "dia"].includes(vista) && <label className="pa-select bol__evento">Evento<select value={evento.id} onChange={e => elegir(Number(e.target.value))}>{eventos.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
      {vista === "hoy" && <Resumen ir={ir} />}
      {vista === "boletos" && <>
        <Panel title="Boletos" lead="La venta, los pagos y los QR están en la app de Boletería. La web solo tiene el botón que lleva a comprar.">
          <div className="eq-acciones"><a className="btn btn--small" href={`${BOLETERIA}/admin/pedidos`} target="_blank" rel="noreferrer">Abrir la Boletería</a><a className="btn btn--ghost btn--small" href={COMPRAR_BOLETOS} target="_blank" rel="noreferrer">Ver la página de compra</a></div>
        </Panel>
        <details className="sta__ajuste"><summary>Boletería anterior de la web</summary><ComprasWeb />{evento ? <><Boletos evento={evento} tipos={listaTipos} /><Codigos evento={evento} /></> : sinEvento}</details>
      </>}
      {vista === "evento" && <>{evento ? <Tipos evento={evento} tipos={listaTipos} /> : null}<Eventos eventos={eventos} actual={evento} /><PuestaAPunto evento={evento} /></>}
      {vista === "equipo" && <><Equipo /><TiendasConStand /></>}
      {vista === "levelpass" && <>{evento ? <LevelPass evento={evento} /> : sinEvento}<JefeRaid /></>}
      {vista === "dia" && (evento ? <DiaDelEvento evento={evento} /> : sinEvento)}
      {vista === "stands" && <Stands />}
      {vista === "patrocinantes" && <Patrocinantes />}
      {vista === "rueda" && <Panel title="Rueda de negocios" lead="La invitación y el registro de la rueda de negocios y de prensa."><div className="pa-viejo"><TarjetaRuedaPrensa /></div></Panel>}
    </>
  );
}
