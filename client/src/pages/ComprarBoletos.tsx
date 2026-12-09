import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Clock, Loader2, Minus, Plus, ShieldCheck, Ticket, Upload } from "lucide-react";
import { Link, useSearch } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { ES_PASS } from "@/lib/appActual";
import { BINANCE_PAY_ID, PAGO_MOVIL } from "@shared/payment";

/**
 * Compra de boletos por la web (/boletos). Elige el boleto, paga y reporta el
 * pago. Con Binance Pay se verifica solo con el número de transacción; con
 * Pago Móvil lo confirma el equipo. Al aprobarse, el boleto llega por correo.
 */
const campo = "pt-entrada !text-[16px]";
const etiqueta = "pt-etiqueta";
const dinero = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const fecha = (d: any) => new Date(d).toLocaleDateString("es-VE", { timeZone: "UTC", day: "numeric", month: "long" });

function Marco({ children }: { children: React.ReactNode }) {
  // En la app del Level Pass la cabecera ya la pone la app
  if (ES_PASS) return <div className="mx-auto max-w-xl px-4 pb-24 pt-8">{children}</div>;
  return (
    <main className="pt pb-20">
      <header className="pt-cabecera flex items-center gap-3 px-4 py-3" style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.75rem)" }}>
        <Link href="/" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06]" aria-label="Volver"><ArrowLeft size={18} /></Link>
        <p className="font-pt-display font-bold" style={{ fontStretch: "106%" }}>Boletos · Isekai World Fest</p>
      </header>
      <div className="mx-auto max-w-xl px-4 pt-6">{children}</div>
    </main>
  );
}

export default function ComprarBoletos() {
  const claveUrl = new URLSearchParams(useSearch()).get("orden");
  const [clave, setClave] = useState<string | null>(claveUrl);
  useEffect(() => { setClave(claveUrl); }, [claveUrl]);
  if (clave) return <Marco><Orden clave={clave} /></Marco>;
  return <Marco><Compra onListo={c => { setClave(c); try { window.history.replaceState(null, "", `/boletos?orden=${c}`); } catch { /* */ } window.scrollTo({ top: 0 }); }} /></Marco>;
}

function Compra({ onListo }: { onListo: (clave: string) => void }) {
  const { data, isLoading } = trpc.boletosOnline.catalogo.useQuery();
  const { data: settings } = trpc.settings.getAll.useQuery();
  const tasaLeida = parseFloat((settings as any)?.["bs_rate"] ?? "");
  const tasa = Number.isFinite(tasaLeida) ? tasaLeida : 0;
  const [tipoId, setTipoId] = useState<number | null>(null);
  const [cantidad, setCantidad] = useState(1);
  const [nombre, setNombre] = useState("");
  const [apellido, setApellido] = useState("");
  const [telefono, setTelefono] = useState("");
  const [email, setEmail] = useState("");
  // Con sesión: el correo y el nombre de la cuenta, para que los boletos
  // aparezcan solos en su Level Pass (se buscan por ese correo)
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    if (user.email) setEmail(e => e || user.email!);
    const partes = (user.name && !user.name.includes("@") ? user.name : "").trim().split(/\s+/);
    if (partes[0]) setNombre(n => n || partes[0]);
    if (partes.length > 1) setApellido(a => a || partes.slice(1).join(" "));
  }, [user?.email, user?.name]);
  const [metodo, setMetodo] = useState<"pago_movil" | "crypto">("pago_movil");
  const [referencia, setReferencia] = useState("");
  const [comprobanteUrl, setComprobanteUrl] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const subir = trpc.orders.uploadReceiptPublic.useMutation();
  const comprar = trpc.boletosOnline.comprar.useMutation({
    onSuccess: r => { if (r.mensaje) toast.message(r.mensaje); onListo(r.clave); },
    onError: e => toast.error(e.message.includes("email") ? "Revisa el correo" : e.message.includes("Teléfono") ? "Revisa el teléfono" : e.message),
  });

  if (isLoading) return <div className="flex justify-center py-24"><span className="pt-giro" role="status" aria-label="Cargando" /></div>;
  if (!data?.evento || data.tipos.length === 0) {
    return (
      <div className="pt-tarjeta p-7 text-center">
        <Ticket size={26} className="mx-auto text-pt-magenta-texto" />
        <p className="pt-titulo mt-3 text-[20px]">La venta en línea abre pronto</p>
        <p className="mt-2 text-[14px] leading-relaxed text-pt-tenue">Todavía no hay boletos a la venta por la web. Síguenos para enterarte cuando abra.</p>
        <a href="/" className="pt-boton pt-boton--secundario mt-5">{ES_PASS ? "Ir a mi Level Pass" : "Volver al Fest"}</a>
      </div>
    );
  }

  const tipo = data.tipos.find(t => t.id === tipoId) ?? null;
  const tope = Math.min(data.maximo, tipo?.quedan ?? data.maximo);
  const n = Math.max(1, Math.min(cantidad, tope || 1));
  const monto = tipo ? Math.round(tipo.precio * n * 100) / 100 : 0;
  const copiar = (v: string) => { void navigator.clipboard?.writeText(v).then(() => toast.success("Copiado")).catch(() => {}); };
  const refOk = metodo === "crypto" ? referencia.replace(/\s/g, "").length >= 8 : referencia.trim().length >= 4;
  const listo = Boolean(tipo) && nombre.trim().length >= 2 && apellido.trim().length >= 2 && /\S+@\S+\.\S+/.test(email) && telefono.replace(/\D/g, "").length >= 7 && refOk;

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
      const t = f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : /\.png$/i.test(f.name) ? "image/png" : "image/jpeg");
      const { url } = await subir.mutateAsync({ fileName: f.name, fileType: t, fileBase64: base64 });
      setComprobanteUrl(url);
      toast.success("Comprobante cargado");
    } catch { toast.error("No se pudo subir el comprobante"); }
    finally { setSubiendo(false); }
  };

  const Dato = ({ k, v }: { k: string; v: string }) => (
    <button type="button" onClick={() => copiar(v)} className="flex w-full items-center justify-between gap-3 py-1 text-left">
      <span className="text-pt-tenue">{k}</span><span className="font-semibold text-pt-texto">{v}</span>
    </button>
  );

  return (
    <>
      <p className="pt-eyebrow">Isekai World Fest</p>
      <h1 className="pt-titulo mt-2 text-[30px]">Compra tu boleto</h1>
      <p className="mt-2 text-[14.5px] leading-relaxed text-pt-texto-2">
        {data.evento.nombre} · {fecha(data.evento.inicio)}{fecha(data.evento.fin) !== fecha(data.evento.inicio) ? ` y ${fecha(data.evento.fin)}` : ""}{data.evento.lugar ? ` · ${data.evento.lugar}` : ""}. Tu boleto llega a tu correo con su código QR. Todos incluyen el Level Pass.
      </p>

      <div className="mt-6 flex flex-col gap-2.5">
        {data.tipos.map(t => {
          const sel = tipoId === t.id, agotado = t.quedan === 0, c = t.color ?? "var(--pt-magenta)";
          return (
            <button key={t.id} disabled={agotado} aria-pressed={sel}
              onClick={() => { setTipoId(t.id); setCantidad(1); window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 150); }}
              className="pt-tarjeta pt-tocable p-4 text-left disabled:opacity-45 sm:p-5"
              style={sel ? { borderColor: c, background: `color-mix(in srgb, ${c} 9%, var(--pt-capa))`, boxShadow: `0 0 0 1px ${c}` } : undefined}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="pt-titulo text-[18px]">{t.nombre}</p>
                  <p className="text-[12.5px] text-pt-tenue">{t.dias === 2 ? "Los dos días" : "Un día, el que elijas"}{t.cupo != null ? (agotado ? " · Agotado" : ` · Quedan ${t.quedan}`) : ""}</p>
                </div>
                <p className="pt-cifra shrink-0 text-[26px]">{dinero(t.precio)}</p>
              </div>
              {t.beneficios.length > 0 && (
                <ul className={`mt-3 flex flex-col gap-1 text-[13px] leading-snug text-pt-texto-2 ${sel ? "" : "line-clamp-2"}`}>
                  {(sel ? t.beneficios : t.beneficios.slice(0, 2)).map(b => <li key={b} className="flex gap-2"><Check size={14} className="mt-0.5 shrink-0" style={{ color: c }} />{b}</li>)}
                  {!sel && t.beneficios.length > 2 && <li className="text-[12px] text-pt-tenue">y {t.beneficios.length - 2} más</li>}
                </ul>
              )}
            </button>
          );
        })}
      </div>

      {tipo && (
        <div ref={formRef} className="pt-tarjeta pt-tarjeta--portal mt-7 scroll-mt-24 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[15px] font-bold">¿Cuántos boletos?</p>
              <p className="text-[12.5px] text-pt-tenue">Hasta {tope} por compra</p>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={() => setCantidad(Math.max(1, n - 1))} disabled={n <= 1} className="flex h-11 w-11 items-center justify-center rounded-full border border-pt-linea-fuerte disabled:opacity-30" aria-label="Uno menos"><Minus size={18} /></button>
              <span className="pt-cifra w-7 text-center text-[22px]">{n}</span>
              <button onClick={() => setCantidad(Math.min(tope, n + 1))} disabled={n >= tope} className="flex h-11 w-11 items-center justify-center rounded-full border border-pt-linea-fuerte disabled:opacity-30" aria-label="Uno más"><Plus size={18} /></button>
            </div>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <label><span className={etiqueta}>Nombre *</span><input value={nombre} onChange={e => setNombre(e.target.value)} maxLength={100} autoComplete="given-name" className={campo} /></label>
            <label><span className={etiqueta}>Apellido *</span><input value={apellido} onChange={e => setApellido(e.target.value)} maxLength={100} autoComplete="family-name" className={campo} /></label>
            <label><span className={etiqueta}>Correo * (ahí llega tu boleto)</span><input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" className={campo} />
              {user?.email && email.trim().toLowerCase() !== user.email.toLowerCase() && <span className="pt-ayuda block">Con otro correo, estos boletos no aparecerán en tu Level Pass ({user.email}).</span>}</label>
            <label><span className={etiqueta}>WhatsApp *</span><input value={telefono} onChange={e => setTelefono(e.target.value)} inputMode="tel" placeholder="0414 123 4567" className={campo} /></label>
          </div>
          {n > 1 && <p className="mt-2 text-[12.5px] text-pt-tenue">Los {n} boletos llegan a este correo, cada uno con su propio QR, para que los repartas.</p>}

          <p className={`${etiqueta} mt-6`}>Paga {dinero(monto)} por:</p>
          <div className="grid grid-cols-2 gap-2">
            {([["pago_movil", "Pago Móvil"], ["crypto", "Binance Pay"]] as const).map(([id, t]) => (
              <button key={id} type="button" role="radio" aria-checked={metodo === id} onClick={() => { setMetodo(id); setReferencia(""); }} className="pt-opcion !justify-center">{t}</button>
            ))}
          </div>
          <div className="mt-3 rounded-pt bg-pt-hundido p-4 text-[14px] leading-relaxed">
            {metodo === "pago_movil" ? (
              <>
                <Dato k="Banco" v={PAGO_MOVIL.bank} />
                <Dato k="Teléfono" v={PAGO_MOVIL.phone} />
                <Dato k="Cédula" v={PAGO_MOVIL.ci} />
                {tasa > 0 && <Dato k="Monto en Bs" v={(monto * tasa).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} />}
                <p className="mt-2 flex items-start gap-2 text-[12.5px] text-pt-tenue"><Clock size={14} className="mt-0.5 shrink-0" /> Lo confirma nuestro equipo. Tu boleto llega al correo en cuanto lo revisemos.</p>
              </>
            ) : (
              <>
                <Dato k="Binance Pay ID" v={BINANCE_PAY_ID} />
                <Dato k="Monto" v={`${monto} USDT`} />
                <p className="mt-2 flex items-start gap-2 text-[12.5px] text-[#86efac]"><ShieldCheck size={14} className="mt-0.5 shrink-0" /> {data.binanceAutomatico ? "Se verifica solo: pega el número de transacción y tu boleto llega al instante." : "Pega el número de transacción de tu pago para confirmarlo."}</p>
              </>
            )}
          </div>

          <label className="mt-4 block">
            <span className={etiqueta}>{metodo === "crypto" ? "Número de transacción de Binance *" : "Número de referencia *"}</span>
            <input value={referencia} onChange={e => setReferencia(e.target.value)} maxLength={120} inputMode={metodo === "crypto" ? "text" : "numeric"} autoCapitalize="off" autoCorrect="off" className={campo} />
            {metodo === "crypto" && <span className="mt-1.5 block text-[12px] leading-relaxed text-pt-tenue">En Binance: abre el pago que hiciste (Pay → Historial) y copia el «ID de la transacción» u «Order ID». Tiene que ser exacto.</span>}
          </label>
          {metodo === "pago_movil" && (
            <label className="mt-3 block">
              <span className={etiqueta}>Captura del pago (opcional, ayuda a confirmarlo más rápido)</span>
              <span className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-pt border border-dashed border-pt-linea-fuerte px-3 py-3 text-[14px] text-pt-texto-2 hover:border-pt-magenta-texto">
                {subiendo ? <Loader2 size={16} className="animate-spin" /> : comprobanteUrl ? <Check size={16} className="text-pt-exito" /> : <Upload size={16} />}
                {comprobanteUrl ? "Comprobante cargado" : "Subir captura"}
                <input type="file" accept="image/*,application/pdf" className="hidden" onChange={e => void archivo(e.target.files?.[0] ?? null)} />
              </span>
            </label>
          )}

          <button
            disabled={!listo || comprar.isPending || subiendo}
            onClick={() => comprar.mutate({ ticketTypeId: tipo.id, cantidad: n, nombre, apellido, telefono, email, metodo, referencia: referencia.trim(), comprobanteUrl: comprobanteUrl || undefined })}
            className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque mt-6 !justify-between"
          >
            <span className="flex items-center gap-2">{comprar.isPending ? <Loader2 size={18} className="animate-spin" /> : <Ticket size={18} />} {comprar.isPending ? "Verificando…" : "Ya pagué: enviar"}</span>
            <span className="pt-cifra text-[17px]">{dinero(monto)}</span>
          </button>
          <p className="mt-3 text-center text-[12px] text-pt-tenue">Primero haz el pago y luego envía este formulario.</p>
        </div>
      )}
    </>
  );
}

/** Estado de la compra: aprobada (con los boletos), en revisión o rechazada */
function Orden({ clave }: { clave: string }) {
  const utils = trpc.useUtils();
  const { data: o, isLoading } = trpc.boletosOnline.estado.useQuery({ clave }, { refetchInterval: q => (q.state.data?.estado === "pendiente" ? 15_000 : false) });
  const [tx, setTx] = useState("");
  const verificar = trpc.boletosOnline.verificar.useMutation({
    onSuccess: r => { if (r.mensaje) toast.message(r.mensaje); else toast.success("¡Pago verificado!"); void utils.boletosOnline.estado.invalidate(); },
    onError: e => toast.error(e.message),
  });

  if (isLoading) return <div className="flex justify-center py-24"><span className="pt-giro" role="status" aria-label="Cargando" /></div>;
  if (!o) return (
    <div className="pt-tarjeta p-7 text-center">
      <p className="pt-titulo text-[19px]">No encontramos esa compra</p>
      <Link href="/boletos" className="pt-boton pt-boton--primario mt-4">Comprar boletos</Link>
    </div>
  );

  if (o.estado === "aprobado") return (
    <div className="text-center">
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-pt-exito/15 text-pt-exito"><Check size={30} strokeWidth={3} /></span>
      <h1 className="pt-titulo mt-4 text-[28px]">¡{o.cantidad === 1 ? "Tu boleto está listo" : `Tus ${o.cantidad} boletos están listos`}!</h1>
      <p className="mt-2 text-[14.5px] leading-relaxed text-pt-texto-2">{o.cantidad} × {o.tipo}. También {o.cantidad === 1 ? "lo enviamos" : "los enviamos"} a <b className="text-pt-texto">{o.email}</b>.</p>
      <div className="mt-6 flex flex-col gap-2.5">
        {o.boletos.map((b, i) => (
          <Link key={b.token} href={`/boleto/${b.token}`} className="pt-tarjeta pt-tocable flex items-center justify-between gap-3 p-4 text-left">
            <span className="flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-pt bg-pt-magenta/15 text-pt-magenta-texto"><Ticket size={20} /></span>
              <span><span className="block text-[12px] text-pt-tenue">Boleto {o.boletos.length > 1 ? i + 1 : ""}</span><span className="pt-cifra block text-[18px] tracking-[0.08em]">{b.codigo}</span></span></span>
            <span className="text-[13px] font-bold text-pt-magenta-texto">Ver QR</span>
          </Link>
        ))}
      </div>
      <Link href="/" className="pt-boton pt-boton--secundario mt-7">{ES_PASS ? "Ir a mi Level Pass" : "Volver al Fest"}</Link>
    </div>
  );

  if (o.estado === "rechazado") return (
    <div className="pt-tarjeta p-7 text-center" style={{ borderColor: "rgba(248,113,113,0.35)" }}>
      <p className="pt-titulo text-[20px]">No pudimos confirmar tu pago</p>
      <p className="mt-2 text-[14px] leading-relaxed text-pt-error-texto">Revisa la referencia y vuelve a intentarlo, o escríbenos a ventas@isekaiworld.co con tu comprobante.</p>
      <a href="/boletos" className="pt-boton pt-boton--primario mt-5">Intentar de nuevo</a>
    </div>
  );

  return (
    <div className="text-center">
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-pt-oro/15 text-pt-oro"><Clock size={28} /></span>
      <h1 className="pt-titulo mt-4 text-[26px]">Estamos confirmando tu pago</h1>
      <p className="mt-2 text-[14.5px] leading-relaxed text-pt-texto-2">{o.cantidad} × {o.tipo} · {dinero(o.monto)}. En cuanto se confirme, {o.cantidad === 1 ? "tu boleto llega" : "tus boletos llegan"} a <b className="text-pt-texto">{o.email}</b>. Esta página se actualiza sola; puedes guardarla o cerrarla.</p>
      {o.metodo === "crypto" && (
        <div className="pt-tarjeta mt-6 p-5 text-left">
          <p className="text-[14.5px] font-bold">¿Ya aparece tu pago en Binance?</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-pt-tenue">Si el número que pusiste tenía un error o acabas de pagar, pégalo otra vez y lo verificamos al momento.</p>
          <input value={tx} onChange={e => setTx(e.target.value)} placeholder="Número de transacción de Binance" autoCapitalize="off" autoCorrect="off" className={`${campo} mt-3`} />
          <button disabled={verificar.isPending || tx.replace(/\s/g, "").length < 8} onClick={() => verificar.mutate({ clave, transactionId: tx.trim() })} className="pt-boton pt-boton--primario pt-boton--bloque mt-3">
            {verificar.isPending ? <Loader2 size={17} className="animate-spin" /> : <ShieldCheck size={17} />} Verificar ahora
          </button>
        </div>
      )}
      <Link href="/" className="pt-boton pt-boton--secundario mt-7">{ES_PASS ? "Ir a mi Level Pass" : "Volver al Fest"}</Link>
    </div>
  );
}
