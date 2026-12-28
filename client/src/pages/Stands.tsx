import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Check, Copy, Loader2, Map as MapaIcono, MessageCircle, Store, Upload } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useSEO } from "@/hooks/useSEO";
import { useStandsSocket } from "@/hooks/useStandsSocket";
import MapaStands, { COLOR_TIPO, type MesaPlano } from "@/components/fest/MapaStands";
import { PAGO_MOVIL, BINANCE_PAY_ID, RECARGO_CASHEA_PCT, aceptaCashea, precioCashea } from "@shared/payment";
import { DIAS_SALDO } from "@shared/stands";
import { montarBotonCashea, mensajeDeError } from "@/lib/cashea";

/**
 * Tienda de stands del Isekai World Fest (/stands).
 * Se elige el tipo (Mercader, Gremio, Gran Gremio), la mesa numerada en el
 * plano o en la lista, y se paga: completo, o la mitad ahora y el resto en 15
 * días. Quien quiere Cashea sigue por WhatsApp: ese pago se atiende a mano.
 * La mesa queda reservada cuando Isekai confirma el pago.
 */
type Tipo = "mercader" | "gremio" | "gran_gremio";
const ORDEN: Tipo[] = ["mercader", "gremio", "gran_gremio"];

const dinero = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const campo = "w-full rounded-xl border border-white/12 bg-white/[0.04] px-3.5 py-3 text-[16px] text-white outline-none placeholder:text-[#6f6878] focus:border-[#ff3d9e]/70";
const etiqueta = "mb-1.5 block text-[12px] font-semibold text-[#cfc9d8]";

/** El plano con las mesas se muestra al público solo cuando esté la distribución final */
const PLANO_DISPONIBLE = false;

export default function Stands() {
  useSEO({ title: "Reserva tu stand — Isekai World Fest 2027", description: "Elige tu stand Mercader, Gremio o Gran Gremio y tu mesa en el plano del Isekai World Fest 2027.", url: "https://www.isekaiworld.co/stands" });
  const { data, isLoading } = trpc.stands.publico.useQuery(undefined, { refetchInterval: 60_000 });
  const utilsPagina = trpc.useUtils();
  // En vivo: si alguien aparta una mesa, aquí se ve al instante
  useStandsSocket(() => { void utilsPagina.stands.publico.invalidate(); });
  const { data: settings } = trpc.settings.getAll.useQuery();
  const [tipo, setTipo] = useState<Tipo | null>(null);
  const [mesaId, setMesaId] = useState<number | null>(null);
  const [hecho, setHecho] = useState<Hecho | null>(null);

  const mesas = (data?.stands ?? []) as MesaPlano[];
  const mesa = mesas.find(m => m.id === mesaId) ?? null;
  const tipos = data?.tipos;
  const hayPlano = mesas.some(m => m.x !== null);
  const deTipo = useMemo(() => mesas.filter(m => !tipo || m.tipo === tipo), [mesas, tipo]);

  const elegir = (m: MesaPlano) => {
    if (!m.libre) return;
    setTipo(m.tipo as Tipo);
    setMesaId(m.id);
    window.setTimeout(() => document.getElementById("stand-formulario")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  if (hecho?.whatsapp) {
    return (
      <main className="min-h-[100svh] bg-[#06050a] px-5 py-16 text-white">
        <div className="mx-auto max-w-md text-center">
          <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-[#16a34a]/20"><MessageCircle size={28} className="text-[#4ade80]" /></div>
          <h1 className="text-[26px] font-black leading-tight">Falta un paso: escríbenos por WhatsApp</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-[#bfb8c9]">
            Anotamos que quieres el stand <b className="text-white">{hecho.numero}</b> · {hecho.tipo} con Cashea. Toca el botón, envía el mensaje y te mandamos tu enlace de Cashea por el chat.
          </p>
          <p className="mt-3 text-[15px] leading-relaxed text-[#bfb8c9]">La mesa queda <b className="text-white">reservada a tu nombre</b> cuando se confirme tu pago. Hasta entonces sigue disponible para otros.</p>
          <div className="mt-8 flex flex-col gap-3">
            <a href={hecho.whatsapp} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-full bg-[#16a34a] py-4 text-[16px] font-black"><MessageCircle size={18} /> Abrir WhatsApp</a>
            <button onClick={() => { setHecho(null); setMesaId(null); }} className="rounded-full border border-white/15 py-3.5 font-semibold">Volver a los stands</button>
          </div>
        </div>
      </main>
    );
  }

  if (hecho) {
    return (
      <main className="min-h-[100svh] bg-[#06050a] px-5 py-16 text-white">
        <div className="mx-auto max-w-md text-center">
          <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-[#16a34a]/20"><Check size={30} className="text-[#4ade80]" /></div>
          <h1 className="text-[26px] font-black leading-tight">{hecho.aprobado ? "¡Pago verificado: tu stand está reservado!" : "¡Recibimos tu solicitud!"}</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-[#bfb8c9]">
            Stand <b className="text-white">{hecho.numero}</b> · {hecho.tipo}. Reportaste un pago de <b className="text-white">{dinero(hecho.monto)}</b>.
          </p>
          <p className="mt-3 text-[15px] leading-relaxed text-[#bfb8c9]">
            {hecho.aprobado
              ? <>Verificamos tu pago de Binance y la mesa ya quedó <b className="text-white">reservada a tu nombre</b>. Te enviamos un correo con el detalle.</>
              : <>En cuanto confirmemos tu pago, la mesa queda <b className="text-white">reservada a tu nombre</b> y te llega un correo. Hasta entonces sigue disponible para otros, así que te avisaremos lo antes posible.</>}
          </p>
          <div className="mt-8 flex flex-col gap-3">
            <Link href="/" className="rounded-full bg-[#ff3d9e] py-3.5 font-bold">Volver al Fest</Link>
            <button onClick={() => { setHecho(null); setMesaId(null); }} className="rounded-full border border-white/15 py-3.5 font-semibold">Reservar otro stand</button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-[100svh] bg-[#06050a] pb-24 text-white">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.06] bg-[#06050a]/90 px-4 py-3 backdrop-blur">
        <Link href="/" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06]" aria-label="Volver"><ArrowLeft size={18} /></Link>
        <p className="font-bold">Stands · Isekai World Fest 2027</p>
      </header>

      <section className="mx-auto max-w-5xl px-5 pt-8">
        <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-[#ff3d9e]">14 y 15 de agosto 2027 · Maracaibo</p>
        <h1 className="mt-2 text-[34px] font-black leading-[1.05] sm:text-[46px]">Reserva tu stand</h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#bfb8c9]">
          Elige el tipo de stand y tu mesa en el plano. Págala completa, o paga la mitad ahora y el resto en {data?.diasSaldo ?? DIAS_SALDO} días{data?.cashea?.activo || data?.cashea?.porWhatsapp ? ", o llévala en cuotas con Cashea" : ""}. En cuanto confirmemos tu pago, esa mesa es tuya y nadie más puede tomarla.
        </p>

        <MiStand />

        {/* Tipos con su conteo de disponibles */}
        <div className="mt-7 grid gap-3 sm:grid-cols-3">
          {ORDEN.map(id => {
            const t = tipos?.[id];
            const libres = data?.disponibles?.[id] ?? 0;
            const activo = tipo === id;
            return (
              <button
                key={id}
                onClick={() => { setTipo(activo ? null : id); setMesaId(null); }}
                className="rounded-2xl border p-4 text-left transition-colors"
                style={{ borderColor: activo ? COLOR_TIPO[id] : "rgba(255,255,255,0.1)", background: activo ? `${COLOR_TIPO[id]}14` : "rgba(255,255,255,0.03)" }}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-[18px] font-black" style={{ color: COLOR_TIPO[id] }}>{t?.nombre ?? "…"}</p>
                  <p className="text-[22px] font-black">{t ? dinero(t.precio) : ""}</p>
                </div>
                <p className="mt-1 text-[13px] font-semibold" style={{ color: libres ? "#4ade80" : "#f87171" }}>
                  {isLoading ? "Cargando…" : libres ? `${libres} disponibles de ${t?.cantidad}` : "Agotado"}
                </p>
                <ul className="mt-3 space-y-1.5">
                  {(t?.incluye ?? []).map(x => (
                    <li key={x} className="flex gap-2 text-[13px] leading-snug text-[#cfc9d8]"><Check size={14} className="mt-0.5 shrink-0" style={{ color: COLOR_TIPO[id] }} />{x}</li>
                  ))}
                </ul>
                <p className="mt-3 text-[12px] font-bold uppercase tracking-[0.14em]" style={{ color: COLOR_TIPO[id] }}>{activo ? "Mostrando sus mesas ✓" : "Ver mesas →"}</p>
              </button>
            );
          })}
        </div>

        {/* Plano: oculto por ahora, mientras se termina la distribución final */}
        {!PLANO_DISPONIBLE && (
          <div className="mt-8 rounded-3xl border border-dashed border-white/15 bg-white/[0.03] px-6 py-9 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ff3d9e]/15 text-[#ff3d9e]"><MapaIcono size={22} /></span>
            <p className="mt-4 text-[18px] font-bold">Estamos trabajando en el plano</p>
            <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-[#bfb8c9]">Estamos afinando la distribución del evento para darte la mejor ubicación. El plano con las mesas estará disponible muy pronto.</p>
            <p className="mx-auto mt-3 max-w-sm text-[13px] leading-relaxed text-[#9a93a6]">Mientras tanto puedes apartar tu stand eligiendo tu número aquí abajo.</p>
          </div>
        )}
        {PLANO_DISPONIBLE && hayPlano && (
          <div className="mt-8">
            <p className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-[#cfc9d8]"><MapaIcono size={15} /> Toca una mesa libre en el plano</p>
            <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
              <div className="min-w-[640px]">
                <MapaStands mesas={mesas} seleccionada={mesaId} onElegir={elegir} resaltarTipo={tipo} />
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-[12px] text-[#9a93a6]">
              {ORDEN.map(id => <span key={id} className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-[3px]" style={{ background: COLOR_TIPO[id] }} />{tipos?.[id]?.nombre}</span>)}
              <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-[3px] bg-[#3a3542]" />Reservado</span>
            </div>
          </div>
        )}

        {/* Mesas numeradas */}
        <div className="mt-8">
          <p className="mb-3 text-[13px] font-semibold text-[#cfc9d8]">{tipo ? `Mesas ${tipos?.[tipo]?.nombre}` : "Todas las mesas"} · elige tu número</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2">
            {deTipo.map(m => {
              const activa = m.id === mesaId;
              return (
                <button
                  key={m.id}
                  onClick={() => elegir(m)}
                  disabled={!m.libre}
                  className="rounded-xl py-3 text-[13px] font-bold transition-transform active:scale-95 disabled:cursor-not-allowed"
                  style={m.libre
                    ? { background: activa ? "#fff" : `${COLOR_TIPO[m.tipo]}22`, color: activa ? "#06050a" : COLOR_TIPO[m.tipo], border: `1px solid ${COLOR_TIPO[m.tipo]}66` }
                    : { background: "rgba(255,255,255,0.04)", color: "#4e4857", textDecoration: "line-through" }}
                  aria-label={`Stand ${m.numero}${m.libre ? "" : " reservado"}`}
                >
                  {m.numero}
                </button>
              );
            })}
          </div>
        </div>

        {mesa && tipos && <Formulario mesa={mesa} tipos={tipos} abonoPct={data?.abonoPct ?? 50} dias={data?.diasSaldo ?? DIAS_SALDO} tasa={parseFloat(settings?.["bs_rate"] ?? "")} cashea={Boolean(data?.cashea?.activo)} casheaWhatsapp={Boolean(data?.cashea?.porWhatsapp)} onListo={setHecho} />}
      </section>
    </main>
  );
}

/**
 * «Ya tengo stand»: la tienda que apartó o compró llega desde aquí a su página
 * de saldo. Si entró con su cuenta, sus stands salen solos (por el correo de
 * la reserva); si no, los busca con el correo y el WhatsApp con que reservó.
 */
function MiStand() {
  const [, ir] = useLocation();
  const mios = trpc.stands.mios.useQuery(undefined, { staleTime: 60_000 });
  const [abierto, setAbierto] = useState(false);
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [sinResultado, setSinResultado] = useState(false);
  const [encontrados, setEncontrados] = useState<Encontrado[]>([]);
  const buscar = trpc.stands.buscarSaldo.useMutation({
    onSuccess: r => {
      if (r.length === 1) { ir(`/stands/saldo/${r[0].clave}`); return; }
      setEncontrados(r); setSinResultado(r.length === 0);
    },
    onError: e => toast.error(mensajeDeError(e, "Revisa el correo y el WhatsApp."), { duration: 8000 }),
  });
  const lista = encontrados.length ? encontrados : ((mios.data ?? []) as Encontrado[]);
  const listo = /\S+@\S+\.\S+/.test(email) && whatsapp.replace(/\D/g, "").length >= 7;

  return (
    <section className="mt-7 rounded-2xl border border-[#ff3d9e]/35 bg-[#ff3d9e]/[0.07] p-4 sm:p-5" aria-label="Ya tengo stand">
      {lista.length > 0 ? (
        <>
          <p className="text-[15px] font-black">{lista.length === 1 ? "Tu stand" : "Tus stands"}</p>
          <ul className="mt-3 space-y-2">
            {lista.map(r => (
              <li key={r.clave} className="flex items-center justify-between gap-3 rounded-xl bg-black/35 px-3.5 py-3">
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-bold">Stand {r.numero}</span>
                  <span className="block text-[13px] text-[#cfc9d8]">{r.plan} · {r.saldo > 0 ? `te falta ${dinero(r.saldo)}` : "pagado por completo"}</span>
                </span>
                <Link href={`/stands/saldo/${r.clave}`} className={`shrink-0 rounded-full px-4 py-2.5 text-[13px] font-black ${r.saldo > 0 ? "bg-[#ff3d9e] text-white" : "border border-white/20 text-white"}`}>{r.saldo > 0 ? "Pagar el saldo" : "Ver"}</Link>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[15px] font-black">¿Ya apartaste tu stand?</p>
              <p className="text-[13px] text-[#cfc9d8]">Paga aquí lo que te falta.</p>
            </div>
            {!abierto && <button type="button" onClick={() => setAbierto(true)} className="rounded-full bg-[#ff3d9e] px-5 py-3 text-[14px] font-black">Pagar el saldo de mi stand</button>}
          </div>
          {abierto && (
            <form className="mt-4" onSubmit={e => { e.preventDefault(); if (listo) { setSinResultado(false); buscar.mutate({ email, whatsapp }); } }}>
              <p className="mb-3 text-[13px] leading-relaxed text-[#cfc9d8]">Escribe el correo y el WhatsApp con los que hiciste la reserva.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label><span className={etiqueta}>Correo</span><input type="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={320} autoComplete="email" className={campo} /></label>
                <label><span className={etiqueta}>WhatsApp</span><input type="tel" value={whatsapp} onChange={e => setWhatsapp(e.target.value)} maxLength={40} autoComplete="tel" placeholder="0414 123 4567" className={campo} /></label>
              </div>
              {sinResultado && <p className="mt-3 rounded-xl bg-black/35 px-3.5 py-3 text-[13px] leading-relaxed text-[#fbbf24]" role="alert">No encontramos un stand apartado con esos datos. Revisa que sean el correo y el WhatsApp de tu reserva; si tu primer pago aún está en revisión, tu stand aparecerá cuando lo confirmemos. ¿Dudas? Escríbenos a ventas@isekaiworld.co.</p>}
              <button type="submit" disabled={!listo || buscar.isPending} className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[#ff3d9e] py-3.5 text-[15px] font-black disabled:opacity-40">
                {buscar.isPending && <Loader2 size={17} className="animate-spin" />} Buscar mi stand
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
type Hecho = { numero: string; monto: number; tipo: string; aprobado?: boolean; /** Pidió Cashea: enlace para seguir por WhatsApp */ whatsapp?: string };
type Encontrado = { clave: string; numero: string; plan: string; saldo: number };

function Formulario({ mesa, tipos, abonoPct, dias, tasa, cashea, casheaWhatsapp, onListo }: {
  mesa: MesaPlano; tipos: Record<string, { nombre: string; precio: number }>; abonoPct: number; dias: number; tasa: number;
  /** Cashea está activo: se puede reservar pagando todo el stand en cuotas */
  cashea: boolean;
  /** Cashea se atiende a mano: se anota la solicitud y se sigue por WhatsApp */
  casheaWhatsapp: boolean;
  onListo: (r: Hecho) => void;
}) {
  const t = tipos[mesa.tipo];
  const totalCashea = precioCashea(t.precio);
  const hayCashea = (cashea || casheaWhatsapp) && aceptaCashea(totalCashea);
  const [modalidad, setModalidad] = useState<"abono" | "completo" | "cashea">("completo");
  const conCashea = modalidad === "cashea" && hayCashea;
  const pedirCashea = trpc.stands.pedirCashea.useMutation({
    onSuccess: r => { onListo({ numero: r.numero, tipo: r.tipo, monto: 0, whatsapp: r.enlace }); window.scrollTo({ top: 0 }); },
    onError: e => { toast.error(e.message.includes("WhatsApp inválido") ? "Revisa el número de WhatsApp" : mensajeDeError(e, "No pudimos anotar tu solicitud. Revisa tus datos e intenta de nuevo."), { duration: 8000 }); void utils.stands.publico.invalidate(); },
  });
  const [cedula, setCedula] = useState("");
  const [botonListo, setBotonListo] = useState(false);
  const [preparando, setPreparando] = useState(false);
  const cajaCashea = useRef<HTMLDivElement>(null);
  const solicitarCashea = trpc.stands.solicitarCashea.useMutation();
  const [negocio, setNegocio] = useState("");
  const [contacto, setContacto] = useState("");
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [rif, setRif] = useState("");
  const [metodo, setMetodo] = useState<"pago_movil" | "crypto" | "efectivo">("pago_movil");
  const [referencia, setReferencia] = useState("");
  const [comprobanteUrl, setComprobanteUrl] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const subir = trpc.orders.uploadReceiptPublic.useMutation();
  const utils = trpc.useUtils();
  const solicitar = trpc.stands.solicitar.useMutation({
    onSuccess: r => { void utils.stands.publico.invalidate(); if (r.aviso) toast.message(r.aviso); onListo({ numero: r.numero, monto: r.monto, tipo: r.tipo, aprobado: r.aprobado }); window.scrollTo({ top: 0 }); },
    onError: e => toast.error(e.message.includes("WhatsApp") ? "Revisa el número de WhatsApp" : e.message.includes("email") ? "Revisa el correo" : e.message),
  });

  const mitad = Math.round(t.precio * abonoPct) / 100;
  const monto = modalidad === "abono" ? mitad : t.precio;
  const cedulaNumeros = cedula.replace(/\D/g, "");
  const datosListos = negocio.trim().length >= 2 && contacto.trim().length >= 2 && /\S+@\S+\.\S+/.test(email) && whatsapp.replace(/\D/g, "").length >= 7;
  const listoCashea = datosListos && cedulaNumeros.length >= 6 && cedulaNumeros.length <= 10;

  // Si cambia algún dato, el botón de Cashea se vuelve a preparar con los datos nuevos
  useEffect(() => { cajaCashea.current?.replaceChildren(); setBotonListo(false); }, [negocio, contacto, email, whatsapp, rif, cedula, modalidad, mesa.id]);

  /** Guarda la solicitud y monta el botón oficial de Cashea */
  const prepararCashea = async () => {
    if (!listoCashea || !cajaCashea.current) return;
    setPreparando(true);
    try {
      const r = await solicitarCashea.mutateAsync({ standId: mesa.id, negocio, contacto, email, whatsapp, rif: rif || undefined, cedula: cedulaNumeros });
      await montarBotonCashea(cajaCashea.current, r.publicKey, r.payload);
      setBotonListo(true);
    } catch (e: any) {
      const m = String(e?.message ?? "");
      toast.error(m.includes("WhatsApp") ? "Revisa el número de WhatsApp" : m.includes("email") ? "Revisa el correo" : mensajeDeError(e, "No pudimos preparar el pago con Cashea. Revisa tus datos e intenta de nuevo."), { duration: 8000 });
      void utils.stands.publico.invalidate();
    } finally { setPreparando(false); }
  };
  const montoBs = Number.isFinite(tasa) && tasa > 0 ? monto * tasa : 0;
  const copiar = (v: string) => { void navigator.clipboard?.writeText(v).then(() => toast.success("Copiado")).catch(() => {}); };

  const archivo = async (f: File | null) => {
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { toast.error("La imagen supera 10 MB"); return; }
    setSubiendo(true);
    try {
      const base64 = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(",")[1] ?? "");
        r.onerror = () => rej(new Error("read"));
        r.readAsDataURL(f);
      });
      const tipo = f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : /\.png$/i.test(f.name) ? "image/png" : "image/jpeg");
      const { url } = await subir.mutateAsync({ fileName: f.name, fileType: tipo, fileBase64: base64 });
      setComprobanteUrl(url);
      toast.success("Comprobante cargado");
    } catch { toast.error("No se pudo subir el comprobante"); }
    finally { setSubiendo(false); }
  };

  const listo = datosListos && (metodo === "efectivo" || referencia.trim().length >= 3);

  return (
    <div id="stand-formulario" className="mt-10 scroll-mt-20 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-7">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl text-[13px] font-black text-[#06050a]" style={{ background: COLOR_TIPO[mesa.tipo] }}>{mesa.numero}</span>
        <div>
          <p className="text-[18px] font-black">Stand {mesa.numero} · {t.nombre}</p>
          <p className="text-[13px] text-[#9a93a6]">Precio: {dinero(t.precio)}</p>
        </div>
      </div>

      {!mesa.libre && (
        <p className="mt-4 rounded-xl bg-[#7f1d1d]/40 px-4 py-3 text-[14px] font-semibold text-[#fecaca]">
          La mesa {mesa.numero} acaba de ser reservada por otra tienda. Elige otra mesa libre, por favor.
        </p>
      )}
      <p className={`${etiqueta} mt-6`}>¿Cómo quieres pagar?</p>
      <div className="grid gap-2" role="radiogroup" aria-label="Cómo quieres pagar">
        {([
          ["completo", "Pago completo", "Un solo pago y tu stand queda listo", dinero(t.precio)],
          ["abono", `${abonoPct}% ahora y ${100 - abonoPct}% después`, `Tienes ${dias} días para pagar los otros ${dinero(t.precio - mitad)}`, dinero(mitad)],
          ...(hayCashea ? [["cashea", "En cuotas con Cashea", cashea ? "Pagas una inicial y el resto en cuotas" : "Te enviamos tu enlace por WhatsApp", dinero(totalCashea)] as const] : []),
        ] as const).map(([id, titulo, detalle, precio]) => (
          <button key={id} type="button" role="radio" aria-checked={modalidad === id} onClick={() => setModalidad(id)}
            className="flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left"
            style={modalidad === id ? { borderColor: "#ff3d9e", background: "rgba(255,61,158,0.12)" } : { borderColor: "rgba(255,255,255,0.12)" }}>
            <span className="min-w-0">
              <span className="block text-[15px] font-bold">{titulo}</span>
              <span className="block text-[13px] text-[#cfc9d8]">{detalle}</span>
            </span>
            <span className="shrink-0 text-[17px] font-black">{precio}</span>
          </button>
        ))}
      </div>
      {conCashea && <p className="mt-2 text-[12px] leading-relaxed text-[#9a93a6]">Con Cashea el stand cuesta {dinero(totalCashea)}: su precio de {dinero(t.precio)} más {RECARGO_CASHEA_PCT} % por pagar en cuotas. Cashea define tu inicial y tus cuotas según tu nivel.</p>}
      {modalidad === "abono" && <p className="mt-2 text-[12px] leading-relaxed text-[#9a93a6]">Con el primer pago confirmado la mesa queda apartada a tu nombre. Los {dias} días cuentan desde ese momento y te enviamos la fecha límite por correo.</p>}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <label><span className={etiqueta}>Nombre de tu tienda o marca *</span><input value={negocio} onChange={e => setNegocio(e.target.value)} maxLength={150} className={campo} /></label>
        <label><span className={etiqueta}>Persona de contacto *</span><input value={contacto} onChange={e => setContacto(e.target.value)} maxLength={150} autoComplete="name" className={campo} /></label>
        <label><span className={etiqueta}>Correo *</span><input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" className={campo} /></label>
        <label><span className={etiqueta}>WhatsApp *</span><input value={whatsapp} onChange={e => setWhatsapp(e.target.value)} inputMode="tel" placeholder="0414 123 4567" className={campo} /></label>
        <label className="sm:col-span-2"><span className={etiqueta}>RIF o cédula (opcional)</span><input value={rif} onChange={e => setRif(e.target.value)} maxLength={40} className={campo} /></label>
      </div>

      {conCashea && !cashea ? (
        <>
          <button type="button" disabled={!datosListos || !mesa.libre || pedirCashea.isPending}
            onClick={() => pedirCashea.mutate({ standId: mesa.id, negocio, contacto, email, whatsapp, rif: rif || undefined })}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-[#16a34a] py-4 text-[16px] font-black disabled:opacity-40">
            {pedirCashea.isPending ? <Loader2 size={18} className="animate-spin" /> : <MessageCircle size={18} />} Continuar por WhatsApp
          </button>
          <p className="mt-3 text-center text-[12px] text-[#8d8697]">Te enviamos tu enlace de Cashea por WhatsApp. La mesa queda reservada cuando se confirme el pago.</p>
        </>
      ) : conCashea ? (
        <>
          <label className="mt-6 block">
            <span className={etiqueta}>Tu cédula, la misma de tu cuenta de Cashea *</span>
            <input value={cedula} onChange={e => setCedula(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={12} placeholder="Solo números" className={campo} />
          </label>
          <ol className="mt-4 list-decimal space-y-1 rounded-2xl bg-black/40 py-4 pl-9 pr-4 text-[13px] leading-relaxed text-[#bfb8c9]">
            <li>En Cashea ves tu plan (inicial y cuotas) y lo confirmas.</li>
            <li>Vuelves aquí y nos pagas la inicial por Pago Móvil, Binance Pay o efectivo.</li>
            <li>Confirmamos tu inicial y tu stand queda reservado y pagado. Las cuotas se las pagas a Cashea.</li>
          </ol>
          {!botonListo && (
            <button type="button" disabled={!listoCashea || !mesa.libre || preparando} onClick={() => void prepararCashea()}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-[#ff3d9e] py-4 text-[16px] font-black disabled:opacity-40">
              {preparando ? <Loader2 size={18} className="animate-spin" /> : <Store size={18} />} Continuar con el stand {mesa.numero}
            </button>
          )}
          {botonListo && <p className="mt-6 text-center text-[13px] text-[#cfc9d8]">Todo listo. Toca el botón para ver tu plan y confirmar en Cashea.</p>}
          <div ref={cajaCashea} className="mt-3" />
          <p className="mt-3 text-center text-[12px] text-[#8d8697]">La mesa queda reservada cuando confirmemos el pago de tu inicial. Te avisamos por correo.</p>
        </>
      ) : (
        <>
      <p className={`${etiqueta} mt-6`}>Paga {dinero(monto)} por:</p>
      <div className="grid grid-cols-3 gap-2">
        {([["pago_movil", "Pago Móvil"], ["crypto", "Binance Pay"], ["efectivo", "Efectivo"]] as const).map(([id, n]) => (
          <button key={id} type="button" onClick={() => setMetodo(id)} className="rounded-xl border px-3 py-3 text-[14px] font-bold"
            style={metodo === id ? { borderColor: "#ff3d9e", background: "rgba(255,61,158,0.12)" } : { borderColor: "rgba(255,255,255,0.12)" }}>{n}</button>
        ))}
      </div>
      <div className="mt-3 rounded-2xl bg-black/40 p-4 text-[14px] leading-relaxed">
        {metodo === "pago_movil" ? (
          <>
            <Dato k="Banco" v={PAGO_MOVIL.bank} copiar={copiar} />
            <Dato k="Teléfono" v={PAGO_MOVIL.phone} copiar={copiar} />
            <Dato k="Cédula" v={PAGO_MOVIL.ci} copiar={copiar} />
            {montoBs > 0 && <Dato k="Monto en Bs" v={montoBs.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} copiar={copiar} />}
            {montoBs > 0 && <p className="mt-1 text-[12px] text-[#9a93a6]">Tasa del día: Bs {tasa.toLocaleString("es-VE", { minimumFractionDigits: 2 })} por USD</p>}
          </>
        ) : metodo === "efectivo" ? (
          <>
            <p className="font-semibold text-white">Pago en efectivo: {dinero(monto)}</p>
            <p className="mt-1 text-[13px] text-[#bfb8c9]">Entrégalo a un agente de ventas de Isekai World o coordínalo con nosotros por WhatsApp. Si ya lo pagaste, indica abajo a quién se lo entregaste. La mesa queda reservada cuando confirmemos que recibimos el efectivo.</p>
          </>
        ) : (
          <>
            <Dato k="Binance Pay ID" v={BINANCE_PAY_ID} copiar={copiar} />
            <Dato k="Monto" v={`${monto} USDT`} copiar={copiar} />
            <p className="mt-1 text-[12px] text-[#9a93a6]">En Binance: Pagar → Enviar → Binance Pay ID. Después abre ese pago en tu historial, copia el «ID de la transacción» y pégalo abajo: con ese número verificamos tu pago solos y la mesa queda reservada al momento.</p>
          </>
        )}
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label>
          <span className={etiqueta}>{metodo === "efectivo" ? "¿A quién le entregaste el efectivo? (opcional)" : metodo === "crypto" ? "Número de transacción de Binance *" : "Número de referencia *"}</span>
          <input value={referencia} onChange={e => setReferencia(e.target.value)} maxLength={120} placeholder={metodo === "efectivo" ? "Nombre del agente o n.º de recibo" : ""} className={campo} />
        </label>
        <label>
          <span className={etiqueta}>Comprobante (opcional)</span>
          <span className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 px-3 py-3 text-[14px] text-[#cfc9d8]">
            {subiendo ? <Loader2 size={16} className="animate-spin" /> : comprobanteUrl ? <Check size={16} className="text-[#4ade80]" /> : <Upload size={16} />}
            {comprobanteUrl ? "Comprobante cargado" : "Subir captura"}
            <input type="file" accept="image/*,application/pdf" className="hidden" onChange={e => void archivo(e.target.files?.[0] ?? null)} />
          </span>
        </label>
      </div>

      <button
        disabled={!listo || !mesa.libre || solicitar.isPending || subiendo}
        onClick={() => solicitar.mutate({ standId: mesa.id, negocio, contacto, email, whatsapp, rif: rif || undefined, modalidad: modalidad === "completo" ? "completo" : "abono", metodo, referencia: referencia.trim() || (metodo === "efectivo" ? "Efectivo por entregar" : referencia), comprobanteUrl: comprobanteUrl || undefined })}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-[#ff3d9e] py-4 text-[16px] font-black disabled:opacity-40"
      >
        {solicitar.isPending ? <Loader2 size={18} className="animate-spin" /> : <Store size={18} />} Reportar pago y reservar {mesa.numero}
      </button>
      <p className="mt-3 text-center text-[12px] text-[#8d8697]">La mesa queda reservada cuando confirmemos tu pago. Te avisamos por correo.</p>
        </>
      )}

    </div>
  );
}

function Dato({ k, v, copiar }: { k: string; v: string; copiar: (v: string) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="text-[#9a93a6]">{k}</span>
      <button onClick={() => copiar(v)} className="flex min-w-0 items-center gap-1.5 font-semibold text-white"><span className="truncate">{v}</span><Copy size={13} className="shrink-0 text-[#9a93a6]" /></button>
    </div>
  );
}
