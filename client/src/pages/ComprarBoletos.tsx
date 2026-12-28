import { useState } from "react";
import { ArrowLeft, Check, Clock, Loader2, ShieldCheck, Ticket } from "lucide-react";
import { Link, useSearch } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { ES_PASS } from "@/lib/appActual";
import { useLang } from "@/i18n/LangContext";
import { COMPRAR_BOLETOS, MIS_BOLETOS, MOSTRAR_COMPRA_PUBLICA } from "@shared/boleteria";

/**
 * Boletos (/boletos). La venta está en la app de Boletería: aquí queda el botón
 * que lleva a ella y el estado de las compras hechas antes en esta web
 * (/boletos?orden=…). Con la compra pública oculta, avisa que aún no está a la venta.
 */
const campo = "pt-entrada !text-[16px]";
const dinero = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

function Marco({ titulo = "Boletos", children }: { titulo?: string; children: React.ReactNode }) {
  // En la app del Level Pass la cabecera ya la pone la app
  if (ES_PASS) return <div className="mx-auto max-w-xl px-4 pb-24 pt-8">{children}</div>;
  return (
    <main className="pt pb-20">
      <header className="pt-cabecera flex items-center gap-3 px-4 py-3" style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.75rem)" }}>
        <Link href="/" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06]" aria-label="Volver"><ArrowLeft size={18} /></Link>
        <p className="font-pt-display font-bold" style={{ fontStretch: "106%" }}>{titulo} · Isekai World Fest</p>
      </header>
      <div className="mx-auto max-w-xl px-4 pt-6">{children}</div>
    </main>
  );
}

export default function ComprarBoletos() {
  const claveUrl = new URLSearchParams(useSearch()).get("orden");
  if (claveUrl) return <Marco><Orden clave={claveUrl} /></Marco>;
  return MOSTRAR_COMPRA_PUBLICA ? <Marco><IrABoleteria /></Marco> : <Proximamente />;
}

/** Los boletos se compran en la app de Boletería. Esta página queda para quien llega con el enlace de siempre */
function IrABoleteria() {
  return (
    <div className="pt-tarjeta pt-tarjeta--portal p-7 text-center">
      <Ticket size={28} className="mx-auto text-pt-magenta-texto" />
      <h1 className="pt-titulo mt-3 text-[26px]">Compra tu boleto</h1>
      <p className="mt-2 text-[14.5px] leading-relaxed text-pt-texto-2">Los boletos del Isekai World Fest se compran en nuestra app de Boletería. Eliges, pagas y te llegan por correo con su código QR.</p>
      <a href={COMPRAR_BOLETOS} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque mt-6">Ir a comprar boletos</a>
      <a href={MIS_BOLETOS} className="pt-boton pt-boton--fantasma pt-boton--bloque mt-2">Ya compré: ver mis boletos</a>
    </div>
  );
}

/** Mientras la compra pública está oculta. Quien ya compró conserva el acceso a sus boletos */
function Proximamente() {
  const en = useLang().lang === "en";
  return (
    <Marco titulo={en ? "Tickets" : undefined}><div className="pt-tarjeta pt-tarjeta--portal p-7 text-center">
      <Ticket size={28} className="mx-auto text-pt-magenta-texto" />
      <h1 className="pt-titulo mt-3 text-[26px]">{en ? "Tickets coming soon" : "Boletería próximamente"}</h1>
      <p className="mt-2 text-[14.5px] leading-relaxed text-pt-texto-2">{en ? "Tickets aren't on sale yet." : "Las entradas aún no están a la venta."}</p>
      <a href={MIS_BOLETOS} className="pt-boton pt-boton--fantasma pt-boton--bloque mt-6">{en ? "Already bought? See my tickets" : "Ya compré: ver mis boletos"}</a>
    </div></Marco>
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
      {MOSTRAR_COMPRA_PUBLICA && <a href={COMPRAR_BOLETOS} className="pt-boton pt-boton--primario mt-4">Comprar boletos</a>}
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
      <p className="mt-2 text-[14px] leading-relaxed text-pt-error-texto">{MOSTRAR_COMPRA_PUBLICA ? "Revisa la referencia y vuelve a intentarlo, o escríbenos" : "Escríbenos"} a ventas@isekaiworld.co con tu comprobante.</p>
      {MOSTRAR_COMPRA_PUBLICA && <a href={COMPRAR_BOLETOS} className="pt-boton pt-boton--primario mt-5">Volver a comprar</a>}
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
