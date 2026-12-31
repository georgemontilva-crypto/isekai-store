import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Panel, Badge, Confirmar, num, dinero, fecha, paraWhatsApp } from "./ui";
import { AvisoParecido, motivoDe, parecidoDe, useClaveDeCobro, type Parecido, type Resolver } from "./cobro";
import { aPrecio, useSubirComprobante, useSubirImagen } from "./Tienda";

/**
 * Encargos: piezas a medida que se cobran por partes.
 *
 * Un encargo nace en un paso (cliente, qué es, precio y cuánto de inicial).
 * Cada pago que llega —por el enlace o por WhatsApp— queda anotado y el
 * saldo se calcula solo; el equipo lo mueve a producción, listo y entregado
 * cuando corresponde. Por debajo es una cotización con su pedido, así que
 * todo cuadra también en Pedidos y en Finanzas.
 */
type Linea = { concepto: string; cantidad: number; precio: string };
type Cotizacion = {
  id: number; token: string; quoteNumber: string; customerName: string | null; customerEmail: string | null; customerPhone: string | null;
  title: string; description: string | null; items: unknown; referenceImages: unknown; subtotal: string; total: string; notes: string | null;
  depositAmount: string | null; couponCode: string | null; couponPercent: number | null; status: string; orderId: number | null; expiresAt: string | Date | null; createdAt: string | Date;
};
const lista = <T,>(v: unknown): T[] => { if (Array.isArray(v)) return v as T[]; if (typeof v === "string") { try { const j = JSON.parse(v); return Array.isArray(j) ? j : []; } catch { return []; } } return []; };

const enlace = (c: Cotizacion) => `https://www.isekaiworld.co/cotizacion/${c.token}`;

// ── Formulario (crear y corregir) ────────────────────────────────────────────
type Borrador = { customerName: string; customerPhone: string; customerEmail: string; title: string; description: string; lineas: { concepto: string; cantidad: string; precio: string }[]; abono: string; dias: string; notes: string };
const VACIO: Borrador = { customerName: "", customerPhone: "", customerEmail: "", title: "", description: "", lineas: [{ concepto: "", cantidad: "1", precio: "" }], abono: "", dias: "", notes: "" };

function Formulario({ inicial, cotizacion, alTerminar }: { inicial: Borrador; cotizacion?: Cotizacion; alTerminar: (id?: number) => void }) {
  const utils = trpc.useUtils();
  const [b, setB] = useState<Borrador>(inicial);
  const [fotos, setFotos] = useState<string[]>([]);
  const [subiendo, setSubiendo] = useState(false);
  const subir = useSubirImagen();
  const alFallar = (e: { message: string }) => toast.error(e.message);
  const crear = trpc.quotes.create.useMutation({ onError: alFallar });
  const editar = trpc.quotes.edit.useMutation({ onError: alFallar });

  const lineas = b.lineas.filter(l => l.concepto.trim() || l.precio.trim());
  const total = lineas.reduce((s, l) => s + (parseFloat(aPrecio(l.precio) ?? "0") || 0) * (parseInt(l.cantidad, 10) || 0), 0);
  const cambia = (i: number, dato: Partial<Borrador["lineas"][number]>) => setB({ ...b, lineas: b.lineas.map((l, j) => (j === i ? { ...l, ...dato } : l)) });
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!b.title.trim()) { toast.error("Ponle un título a la cotización"); return; }
    if (lineas.length === 0) { toast.error("Agrega al menos una línea con su precio"); return; }
    const items: Linea[] = [];
    for (const l of lineas) {
      const p = aPrecio(l.precio), n = parseInt(l.cantidad, 10);
      if (!l.concepto.trim() || p === null || !(n >= 1)) { toast.error(`Revisa la línea «${l.concepto.trim() || "sin nombre"}»: concepto, cantidad y precio (12 o 12,50)`); return; }
      items.push({ concepto: l.concepto.trim(), cantidad: n, precio: p });
    }
    const abono = b.abono.trim() ? aPrecio(b.abono) : "";
    if (abono === null) { toast.error("El abono no es un monto válido"); return; }
    if (abono && parseFloat(abono) > total) { toast.error("El abono no puede ser mayor que el total"); return; }
    if (b.customerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.customerEmail.trim())) { toast.error("Ese correo no parece válido"); return; }
    const dias = parseInt(b.dias, 10);
    const comun = {
      ...(b.customerName.trim() ? { customerName: b.customerName.trim() } : {}), ...(b.customerPhone.trim() ? { customerPhone: b.customerPhone.trim() } : {}),
      ...(b.customerEmail.trim() ? { customerEmail: b.customerEmail.trim().toLowerCase() } : {}),
      title: b.title.trim(), description: b.description, items, notes: b.notes, ...(dias >= 1 ? { expiresInDays: Math.min(dias, 365) } : {}),
    };
    if (cotizacion) {
      await editar.mutateAsync({ id: cotizacion.id, ...comun, depositAmount: abono || "" });
      toast.success("Cotización corregida. El enlace del cliente sigue siendo el mismo.");
      await utils.quotes.invalidate(); alTerminar(cotizacion.id);
    } else {
      const r = await crear.mutateAsync({ ...comun, ...(abono ? { depositAmount: abono } : {}), ...(fotos.length ? { referenceImages: fotos } : {}) });
      toast.success("Cotización creada");
      await utils.quotes.invalidate(); alTerminar((r as { id?: number } | undefined)?.id);
    }
  };
  const alElegir = async (archivos: FileList | null) => {
    const a = Array.from(archivos ?? []).slice(0, 10 - fotos.length);
    if (!a.length) return;
    setSubiendo(true);
    try { const nuevas: string[] = []; for (const f of a) nuevas.push((await subir(f)).url); setFotos(x => [...x, ...nuevas]); }
    catch (e: any) { toast.error(e?.message ?? "No se pudo subir la imagen"); } finally { setSubiendo(false); }
  };
  const ocupado = crear.isPending || editar.isPending;

  return (
    <form className="form cot__form" onSubmit={e => void enviar(e).catch(() => {})}>
      <label className="field"><span className="field__label">Qué se cotiza</span><input value={b.title} onChange={e => setB({ ...b, title: e.target.value })} placeholder="Casco de Beru a escala real" maxLength={300} required /></label>
      <div className="form form--inline">
        <label className="field"><span className="field__label">Cliente</span><input value={b.customerName} onChange={e => setB({ ...b, customerName: e.target.value })} placeholder="Nombre" maxLength={200} /></label>
        <label className="field"><span className="field__label">WhatsApp</span><input value={b.customerPhone} onChange={e => setB({ ...b, customerPhone: e.target.value })} inputMode="tel" placeholder="0414 555 1234" maxLength={50} /></label>
        <label className="field"><span className="field__label">Correo</span><input value={b.customerEmail} onChange={e => setB({ ...b, customerEmail: e.target.value })} type="email" placeholder="Opcional" maxLength={320} /></label>
      </div>
      <label className="field"><span className="field__label">Descripción</span><textarea value={b.description} onChange={e => setB({ ...b, description: e.target.value })} rows={3} maxLength={5000} placeholder="Medidas, materiales, acabado, tiempo de entrega…" /></label>

      <fieldset className="cot__lineas">
        <legend className="field__label">Lo que se cobra</legend>
        {b.lineas.map((l, i) => (
          <div className="cot__linea" key={i}>
            <label className="field"><span className="field__label">Concepto</span><input value={l.concepto} onChange={e => cambia(i, { concepto: e.target.value })} placeholder="Impresión y pintura" maxLength={300} /></label>
            <label className="field"><span className="field__label">Cant.</span><input value={l.cantidad} onChange={e => cambia(i, { cantidad: e.target.value })} inputMode="numeric" /></label>
            <label className="field"><span className="field__label">Precio c/u</span><input value={l.precio} onChange={e => cambia(i, { precio: e.target.value })} inputMode="decimal" placeholder="0,00" /></label>
            {b.lineas.length > 1 && <button type="button" className="pa-accion" onClick={() => setB({ ...b, lineas: b.lineas.filter((_, j) => j !== i) })}>Quitar</button>}
          </div>
        ))}
        <div className="cot__total"><button type="button" className="pa-accion" disabled={b.lineas.length >= 50} onClick={() => setB({ ...b, lineas: [...b.lineas, { concepto: "", cantidad: "1", precio: "" }] })}>Agregar otra línea</button><span>Total <strong>{dinero(total)}</strong></span></div>
      </fieldset>

      <div className="form form--inline">
        <label className="field"><span className="field__label">Abono para empezar (USD)</span><input value={b.abono} onChange={e => setB({ ...b, abono: e.target.value })} inputMode="decimal" placeholder="Vacío: se cobra todo" /></label>
        <label className="field"><span className="field__label">Vence en (días)</span><input value={b.dias} onChange={e => setB({ ...b, dias: e.target.value })} inputMode="numeric" placeholder={cotizacion ? "Sin cambiar" : "Opcional"} /></label>
      </div>
      <label className="field"><span className="field__label">Nota para el cliente</span><textarea value={b.notes} onChange={e => setB({ ...b, notes: e.target.value })} rows={2} maxLength={2000} /></label>
      {!cotizacion && (
        <div className="cot__fotos">
          {fotos.map(u => <span key={u} className="cot__foto"><img src={u} alt="" /><button type="button" className="pa-accion" onClick={() => setFotos(fotos.filter(x => x !== u))}>Quitar</button></span>)}
          <input id="cot-fotos" type="file" accept="image/*" multiple hidden onChange={e => { void alElegir(e.target.files); e.target.value = ""; }} />
          {fotos.length < 10 && <label htmlFor="cot-fotos" className={`btn btn--ghost btn--small${subiendo ? " is-off" : ""}`}>{subiendo ? "Subiendo…" : "Agregar imágenes de referencia"}</label>}
        </div>
      )}
      <div className="eq-acciones">
        <button className="btn btn--small" type="submit" disabled={ocupado || subiendo}>{ocupado ? "Guardando…" : cotizacion ? "Guardar corrección" : "Crear cotización"}</button>
        <button type="button" className="pa-accion" onClick={() => alTerminar()}>Cancelar</button>
      </div>
    </form>
  );
}

// ── Encargos ─────────────────────────────────────────────────────────────────
type Etapa = "solicitud" | "por_cobrar" | "por_producir" | "produccion" | "listo" | "entregado" | "cerrado";
type Encargo = Omit<Cotizacion, "total"> & {
  total: number; pagado: number; saldo: number; etapa: Etapa; porVerificar: number;
  /** Lo que el cliente envió desde el enlace y falta revisar en Pedidos. null = no dijo cuánto */
  reportado?: number | null;
  /** El dinero de antes no está anotado cobro por cobro */
  conciliar?: boolean;
  entrega: string | null; pedidoNumero: string | null; depositPercent: number | null; origen?: string | null;
};
const ETAPAS: { id: Etapa; texto: string; vacio: string }[] = [
  { id: "solicitud", texto: "Solicitudes", vacio: "No hay solicitudes nuevas desde la tienda (página «Pide tu encargo»)." },
  { id: "por_cobrar", texto: "Por cobrar", vacio: "Ningún encargo espera su primer pago." },
  { id: "por_producir", texto: "Por producir", vacio: "Nada pagado esperando a entrar a producción." },
  { id: "produccion", texto: "En producción", vacio: "No hay nada en producción ahora." },
  { id: "listo", texto: "Listos", vacio: "Nada listo esperando entrega." },
  { id: "entregado", texto: "Entregados", vacio: "Todavía no hay encargos entregados." },
  { id: "cerrado", texto: "Cancelados", vacio: "No hay encargos cancelados ni vencidos." },
];
const TONO: Record<Etapa, "plain" | "ok" | "warn" | "hot" | "off"> = { solicitud: "hot", por_cobrar: "warn", por_producir: "hot", produccion: "plain", listo: "ok", entregado: "ok", cerrado: "off" };
const METODOS: [string, string][] = [["pago_movil", "Pago Móvil"], ["zelle", "Zelle"], ["transferencia", "Transferencia"], ["efectivo", "Efectivo"], ["binance", "Binance"], ["paypal", "PayPal"], ["otro", "Otro"]];
const METODO = Object.fromEntries(METODOS) as Record<string, string>;
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const diaCorto = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-VE", { day: "numeric", month: "short" });
const atrasado = (e: Encargo) => Boolean(e.entrega && e.entrega < hoy() && (e.etapa === "por_producir" || e.etapa === "produccion" || e.etapa === "por_cobrar"));
const nombre = (e: Encargo) => (e.customerName ? ` ${e.customerName.split(" ")[0]}` : "");

/** Un pago: monto (con atajos para la inicial y el saldo), método, referencia y comprobante */
function RegistrarPago({ e, alTerminar }: { e: Encargo; alTerminar: () => void }) {
  const utils = trpc.useUtils();
  const subir = useSubirComprobante();
  const inicial = e.depositAmount && num(e.depositAmount) > 0 ? num(e.depositAmount) : 0;
  const sugerido = e.pagado === 0 && inicial > 0 && inicial < e.saldo ? inicial : e.saldo;
  const [monto, setMonto] = useState(sugerido.toFixed(2));
  const [metodo, setMetodo] = useState("pago_movil");
  const [ref, setRef] = useState("");
  const [comprobante, setComprobante] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const { clave, renovar } = useClaveDeCobro(`encargo:${e.id}`);
  const [parecido, setParecido] = useState<Parecido>(null);
  const pagar = trpc.encargos.registrarPago.useMutation({
    onSuccess: r => {
      renovar();
      toast.success(r.repetido ? "Ese pago ya estaba anotado: no se sumó otra vez" : r.completo ? "Pago anotado. El encargo quedó pagado por completo." : `Pago anotado. Falta ${dinero(r.saldo)}.`);
      void utils.encargos.invalidate(); void utils.orders.invalidate(); alTerminar();
    },
    onError: (x, v) => {
      const p = parecidoDe(x, resolver => pagar.mutate({ ...v, resolver }));
      if (p) { setParecido(p); return; }
      toast.error(x.message);
      if (motivoDe(x) === "clave") { renovar(); void utils.encargos.invalidate(); void utils.orders.invalidate(); }
    },
  });
  const enviar = (ev: FormEvent) => {
    ev.preventDefault();
    const m = aPrecio(monto);
    if (m === null || !(parseFloat(m) > 0)) { toast.error("Escribe el monto que pagó (12 o 12,50)"); return; }
    if (parseFloat(m) > e.saldo + 0.001) { toast.error(`Ese monto supera lo que falta (${dinero(e.saldo)})`); return; }
    pagar.mutate({ id: e.id, clave, monto: parseFloat(m), metodo, ...(ref.trim() ? { referencia: ref.trim() } : {}), ...(comprobante ? { comprobante } : {}) });
  };
  const atajos: [string, number][] = [];
  if (e.pagado === 0 && inicial > 0 && inicial < e.saldo) atajos.push([`Inicial ${dinero(inicial)}`, inicial]);
  atajos.push([e.pagado > 0 ? `Saldo ${dinero(e.saldo)}` : `Todo ${dinero(e.saldo)}`, e.saldo]);
  return (
    <form className="form enc__pago" onSubmit={enviar} aria-label="Registrar pago">
      <AvisoParecido aviso={parecido} alCerrar={() => setParecido(null)} />
      <div className="enc__atajos" role="group" aria-label="Montos rápidos">
        {atajos.map(([t, v]) => <button key={t} type="button" className={`enc__atajo${Math.abs(num(aPrecio(monto)) - v) < 0.005 ? " is-on" : ""}`} onClick={() => setMonto(v.toFixed(2))}>{t}</button>)}
      </div>
      <div className="form form--inline">
        <label className="field"><span className="field__label">Monto (USD)</span><input value={monto} onChange={x => setMonto(x.target.value)} inputMode="decimal" required /></label>
        <label className="field"><span className="field__label">Cómo pagó</span><select value={metodo} onChange={x => setMetodo(x.target.value)}>{METODOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label className="field"><span className="field__label">Referencia</span><input value={ref} onChange={x => setRef(x.target.value)} placeholder="Opcional" maxLength={250} /></label>
      </div>
      <div className="eq-acciones">
        <input id={`comp-${e.id}`} type="file" accept="image/*,application/pdf" hidden onChange={async x => {
          const f = x.target.files?.[0]; x.target.value = ""; if (!f) return;
          setSubiendo(true);
          try { setComprobante((await subir(f)).url); } catch (err: any) { toast.error(err?.message ?? "No se pudo subir el comprobante"); } finally { setSubiendo(false); }
        }} />
        <button className="btn btn--small" type="submit" disabled={pagar.isPending || subiendo}>{pagar.isPending ? "Anotando…" : "Anotar pago"}</button>
        <label htmlFor={`comp-${e.id}`} className={`pa-accion${subiendo ? " is-off" : ""}`}>{subiendo ? "Subiendo…" : comprobante ? "Comprobante adjunto ✓" : "Adjuntar comprobante"}</label>
        <button type="button" className="pa-accion" onClick={alTerminar}>Cancelar</button>
      </div>
    </form>
  );
}

/** Pagos del encargo; los que mandó el cliente desde el enlace se verifican aquí mismo */
function Pagos({ orderId }: { orderId: number }) {
  const utils = trpc.useUtils();
  const pagos = trpc.orders.abonosDe.useQuery({ orderId }, { refetchOnMount: "always" });
  const listo = () => { void utils.orders.abonosDe.invalidate({ orderId }); void utils.encargos.invalidate(); };
  const [parecido, setParecido] = useState<Parecido>(null);
  const aprobar = trpc.orders.aprobarAbono.useMutation({
    onSuccess: () => { toast.success("Pago verificado"); listo(); },
    onError: (x, v) => { const p = parecidoDe(x, resolver => aprobar.mutate({ ...v, resolver })); if (p) setParecido(p); else { toast.error(x.message); listo(); } },
  });
  const rechazar = trpc.orders.rechazarAbono.useMutation({ onSuccess: () => { toast.success("Pago rechazado"); listo(); }, onError: x => toast.error(x.message) });
  const filas = (pagos.data ?? []) as { id: number; amount: string; method: string | null; reference: string | null; receiptUrl: string | null; status: string; source: string | null; createdAt: string | Date }[];
  if (pagos.isLoading) return <p className="empty">Cargando pagos…</p>;
  if (!filas.length) return <p className="pa-tenue">Sin pagos todavía.</p>;
  return (
    <>
    <AvisoParecido aviso={parecido} alCerrar={() => setParecido(null)} />
    <ul className="rows enc__pagos">
      {filas.map(p => (
        <li key={p.id} className={p.status === "rejected" ? "is-off" : undefined}>
          <span className="rows__main">
            <strong>{dinero(p.amount)}{p.method ? ` · ${METODO[p.method] ?? p.method}` : ""}</strong>
            <small>{fecha(p.createdAt)}{p.reference ? ` · Ref. ${p.reference}` : ""}{p.source === "cliente" ? " · lo envió el cliente" : ""}{p.receiptUrl && <> · <a href={p.receiptUrl} target="_blank" rel="noreferrer">Ver comprobante</a></>}</small>
          </span>
          <span className="rows__side">
            {p.status === "pending" ? (
              <span className="eq-acciones">
                <button type="button" className="btn btn--small" disabled={aprobar.isPending} onClick={() => aprobar.mutate({ id: p.id, monto: num(p.amount) })}>Verificar {dinero(p.amount)}</button>
                <Confirmar texto="Rechazar" pregunta="¿Rechazar este pago? No se sumará al encargo." si="Sí, rechazar" disabled={rechazar.isPending} onSi={() => rechazar.mutate({ id: p.id })} />
              </span>
            ) : <Badge tone={p.status === "approved" ? "ok" : "off"}>{p.status === "approved" ? "Verificado" : "Rechazado"}</Badge>}
          </span>
        </li>
      ))}
    </ul>
    </>
  );
}

/** Una solicitud de la tienda: el equipo le pone precio y queda lista para cobrar */
function PonerPrecio({ e, alListo }: { e: Encargo; alListo: () => void }) {
  const [total, setTotal] = useState("");
  const [pct, setPct] = useState("50");
  const [entrega, setEntrega] = useState(e.entrega ?? "");
  const [nota, setNota] = useState("");
  const [avisar, setAvisar] = useState(Boolean(e.customerEmail));
  const poner = trpc.encargos.ponerPrecio.useMutation({
    onSuccess: r => { toast.success(r.avisado ? "Precio puesto y enviado por correo al cliente" : "Precio puesto. Ya puedes enviarle el enlace o anotar su pago."); alListo(); },
    onError: x => toast.error(x.message),
  });
  const t = num(aPrecio(total));
  const p = Math.min(100, Math.max(1, parseInt(pct, 10) || 50));
  const tel = paraWhatsApp(e.customerPhone);
  return (
    <form className="ped__paso form" onSubmit={ev => { ev.preventDefault(); if (!(t > 0)) { toast.error("Escribe el precio (12 o 12,50)"); return; } poner.mutate({ id: e.id, total: t, inicialPct: p, entregaEstimada: entrega || null, ...(nota.trim() ? { nota: nota.trim() } : {}), avisar }); }} aria-label="Poner precio">
      <h3>Pedido desde la tienda: ponle precio</h3>
      <p>Cuando lo guardes pasa a «Por cobrar»: le envías el enlace o anotas su pago (completo o la inicial).</p>
      <div className="form form--inline">
        <label className="field"><span className="field__label">Precio total (USD)</span><input value={total} onChange={x => setTotal(x.target.value)} inputMode="decimal" placeholder="0,00" required autoFocus /></label>
        <label className="field"><span className="field__label">Inicial</span>
          <select value={pct} onChange={x => setPct(x.target.value)}>{[30, 40, 50, 60, 70, 100].map(n => <option key={n} value={n}>{n === 100 ? "Todo de una vez" : `${n} %`}</option>)}</select></label>
        <label className="field"><span className="field__label">Entrega estimada</span><input type="date" value={entrega} min={hoy()} onChange={x => setEntrega(x.target.value)} /></label>
      </div>
      {t > 0 && p < 100 && <p className="pa-tenue">Inicial de {dinero(Math.round(t * p) / 100)} y saldo de {dinero(t - Math.round(t * p) / 100)}.</p>}
      <label className="field"><span className="field__label">Nota para el cliente</span><textarea value={nota} onChange={x => setNota(x.target.value)} rows={2} maxLength={2000} placeholder="Opcional: qué incluye, materiales, tiempo…" /></label>
      {e.customerEmail && <label className="enc__check"><input type="checkbox" checked={avisar} onChange={x => setAvisar(x.target.checked)} /> Enviarle el precio por correo ({e.customerEmail})</label>}
      <div className="eq-acciones">
        <button className="btn btn--small" type="submit" disabled={poner.isPending}>{poner.isPending ? "Guardando…" : "Poner precio"}</button>
        {tel && <a className="btn btn--ghost btn--small" target="_blank" rel="noreferrer" href={`https://wa.me/${tel}?text=${encodeURIComponent(`Hola${nombre(e)}, recibimos tu solicitud «${e.title}» en Isekai World. Te escribo para afinar detalles.`)}`}>Escribirle por WhatsApp</a>}
      </div>
    </form>
  );
}

const SIGUIENTE: Partial<Record<Etapa, { a: "produccion" | "listo" | "entregado"; texto: string; titulo: string; ayuda: string }>> = {
  por_producir: { a: "produccion", texto: "Mandar a producción", titulo: "Listo para producir", ayuda: "Ya pagó la inicial. Cuando lo mandes a imprimir, márcalo aquí." },
  produccion: { a: "listo", texto: "Marcar listo", titulo: "En producción", ayuda: "Cuando la pieza esté terminada, márcala como lista y avísale al cliente." },
  listo: { a: "entregado", texto: "Marcar entregado", titulo: "Listo para entregar", ayuda: "Cobra el saldo antes de entregarlo." },
};

function Ficha({ e, verPedidos }: { e: Encargo; verPedidos: () => void }) {
  const utils = trpc.useUtils();
  const refrescar = () => { void utils.encargos.invalidate(); void utils.quotes.invalidate(); void utils.orders.invalidate(); };
  const alFallar = (x: { message: string }) => toast.error(x.message);
  const etapa = trpc.encargos.etapa.useMutation({ onSuccess: refrescar, onError: alFallar });
  const entrega = trpc.encargos.entrega.useMutation({ onSuccess: () => { toast.success("Fecha de entrega guardada"); refrescar(); }, onError: alFallar });
  const estado = trpc.quotes.setStatus.useMutation({ onSuccess: refrescar, onError: alFallar });
  const borrar = trpc.quotes.delete.useMutation({ onSuccess: () => { toast.success("Encargo eliminado"); refrescar(); }, onError: alFallar });
  const [pagando, setPagando] = useState(false);
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [preguntaEntrega, setPreguntaEntrega] = useState(false);

  const c = e as unknown as Cotizacion;
  const lineas = lista<Linea>(e.items), fotos = lista<string>(e.referenceImages);
  const tel = paraWhatsApp(e.customerPhone);
  const wa = (texto: string) => `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
  const yaEnviada = () => { if (e.status === "draft") estado.mutate({ id: e.id, status: "sent" }); };
  const mover = (a: "pendiente" | "produccion" | "listo" | "entregado", aviso: string) => etapa.mutate({ id: e.id, etapa: a }, { onSuccess: () => toast.success(aviso) });
  const sig = SIGUIENTE[e.etapa];
  const pct = e.total > 0 ? Math.min(100, Math.round((e.pagado / e.total) * 100)) : 0;

  if (corrigiendo) {
    return <div className="ped__ficha"><Formulario cotizacion={c} alTerminar={() => { setCorrigiendo(false); refrescar(); }} inicial={{
      customerName: e.customerName ?? "", customerPhone: e.customerPhone ?? "", customerEmail: e.customerEmail ?? "", title: e.title, description: e.description ?? "",
      lineas: lineas.length ? lineas.map(l => ({ concepto: l.concepto, cantidad: String(l.cantidad), precio: num(l.precio).toFixed(2) })) : VACIO.lineas,
      abono: e.depositAmount ? num(e.depositAmount).toFixed(2) : "", dias: "", notes: e.notes ?? "" }} /></div>;
  }

  let paso: ReactNode = null;
  if (e.etapa === "solicitud") {
    paso = <PonerPrecio e={e} alListo={refrescar} />;
  } else if (e.etapa === "por_cobrar" && e.reportado !== undefined) {
    paso = (
      <div className="ped__paso">
        <h3>Revisa el primer pago</h3>
        <p>El cliente envió {e.reportado === null ? "un pago" : dinero(e.reportado)} desde el enlace. Todavía no cuenta como cobrado: míralo en Pedidos y confirma cuánto llegó.</p>
        <div className="eq-acciones"><button className="btn btn--small" type="button" onClick={verPedidos}>Revisar en Pedidos</button></div>
      </div>
    );
  } else if (e.etapa === "por_cobrar") {
    // Con el pago por conciliar no se sabe si ya pagó: no se le pide nada
    if (!e.conciliar) paso = (
      <div className="ped__paso">
        <h3>Esperando el primer pago</h3>
        <p>Mándale el enlace para que pague ahí, o si ya te pagó por WhatsApp, anótalo con «Registrar pago».</p>
        <p className="cot__enlace">{enlace(c)}</p>
        <div className="eq-acciones">
          <button className="btn btn--small" type="button" onClick={() => setPagando(true)}>Registrar pago</button>
          <a className="btn btn--ghost btn--small" href={wa(`Hola${nombre(e)}, esta es tu cotización ${e.quoteNumber} de Isekai World por ${dinero(e.total)}${e.depositAmount && num(e.depositAmount) < e.total ? `. Para empezar se abona ${dinero(e.depositAmount)}` : ""}: ${enlace(c)}`)} target="_blank" rel="noreferrer" onClick={yaEnviada}>{tel ? "Enviar enlace por WhatsApp" : "Compartir enlace"}</a>
          <button type="button" className="pa-accion" onClick={() => void navigator.clipboard.writeText(enlace(c)).then(() => { toast.success("Enlace copiado"); yaEnviada(); }, () => toast.error("No se pudo copiar"))}>Copiar enlace</button>
        </div>
      </div>
    );
  } else if (sig) {
    const debe = e.saldo > 0.009;
    paso = (
      <div className="ped__paso">
        <h3>{sig.titulo}</h3>
        <p>{e.etapa === "listo" && !debe ? "Ya está pagado por completo. Márcalo cuando se lo entregues." : sig.ayuda}</p>
        <div className="eq-acciones">
          {sig.a === "entregado" && debe
            ? (preguntaEntrega
              ? <><span className="pa-tenue">{e.conciliar ? "Su pago está por conciliar" : `Aún debe ${dinero(e.saldo)}`}. ¿Entregar igual?</span>
                  <button type="button" className="btn btn--small" disabled={etapa.isPending} onClick={() => { setPreguntaEntrega(false); mover("entregado", "Marcado como entregado"); }}>Sí, entregar</button>
                  <button type="button" className="pa-accion" onClick={() => setPreguntaEntrega(false)}>No</button></>
              : <button type="button" className="btn btn--small" disabled={etapa.isPending} onClick={() => setPreguntaEntrega(true)}>{sig.texto}</button>)
            : <button type="button" className="btn btn--small" disabled={etapa.isPending} onClick={() => mover(sig.a, sig.a === "produccion" ? "En producción" : sig.a === "listo" ? "Marcado como listo" : "Marcado como entregado")}>{etapa.isPending ? "Guardando…" : sig.texto}</button>}
          {e.etapa === "listo" && tel && <a className="btn btn--ghost btn--small" target="_blank" rel="noreferrer" href={wa(`¡Hola${nombre(e)}! Tu encargo «${e.title}» ya está listo 🎉${debe && !e.conciliar ? ` Queda un saldo de ${dinero(e.saldo)}; puedes pagarlo aquí: ${enlace(c)}` : ""}`)}>Avisar por WhatsApp</a>}
        </div>
      </div>
    );
  } else if (e.etapa === "entregado" && e.saldo > 0.009 && !e.conciliar) {
    paso = <p className="notice" role="status">Se entregó con un saldo pendiente de {dinero(e.saldo)}.</p>;
  }

  const abierto = e.etapa !== "cerrado" && e.etapa !== "entregado";
  return (
    <div className="ped__ficha">
      {paso}

      {e.etapa !== "solicitud" && <section className="enc__cuenta" aria-label="Pagos del encargo">
        <div className="enc__cifras">
          {e.conciliar && e.pagado === 0 ? <span>Pago por conciliar, de {dinero(e.total)}</span> : <><span>Pagó <strong>{dinero(e.pagado)}</strong> de {dinero(e.total)}</span>
          <span className={e.saldo > 0.009 ? "enc__falta" : "enc__listo"}>{e.saldo > 0.009 ? <>Falta <strong>{dinero(e.saldo)}</strong></> : "Pagado por completo"}</span></>}
        </div>
        <div className="enc__barra" role="progressbar" aria-label="Lo pagado" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
        {e.orderId && <Pagos orderId={e.orderId} />}
        {e.conciliar && <p className="notice" role="status">Estas cifras son de antes y no están anotadas cobro por cobro. Queda en espera de conciliación: no se le suma ni se le pide otro pago hasta resolverlo.</p>}
        {e.saldo > 0.009 && !e.conciliar && e.etapa !== "cerrado" && (pagando
          ? <RegistrarPago e={e} alTerminar={() => setPagando(false)} />
          : e.etapa !== "por_cobrar" && (
            <div className="eq-acciones">
              <button type="button" className="btn btn--small" onClick={() => setPagando(true)}>Registrar pago</button>
              {tel && <a className="btn btn--ghost btn--small" target="_blank" rel="noreferrer" href={wa(`Hola${nombre(e)}, te escribo por tu encargo «${e.title}». Abonaste ${dinero(e.pagado)} y queda un saldo de ${dinero(e.saldo)}. Puedes pagarlo aquí: ${enlace(c)}`)}>Cobrar saldo por WhatsApp</a>}
            </div>
          ))}
      </section>}

      <dl className="ped__datos">
        <div><dt>Cliente</dt><dd>{e.customerName || <span className="pa-tenue">Sin nombre</span>}{e.customerEmail && <small>{e.customerEmail}</small>}
          {tel && <small><a href={`https://wa.me/${tel}`} target="_blank" rel="noreferrer">WhatsApp {e.customerPhone}</a></small>}</dd></div>
        <div><dt>Entrega</dt><dd>
          <input className="enc__fecha" type="date" aria-label="Fecha de entrega estimada" defaultValue={e.entrega ?? ""} key={e.entrega ?? ""}
            onChange={x => entrega.mutate({ id: e.id, fecha: x.target.value || null })} />
          {atrasado(e) && <small className="enc__tarde">Ya pasó la fecha</small>}</dd></div>
        <div><dt>Encargo</dt><dd>{e.quoteNumber}<small>Creado el {fecha(e.createdAt)}</small>{e.pedidoNumero && <small>Pedido {e.pedidoNumero} · <button type="button" className="pa-accion" onClick={verPedidos}>Ver en Pedidos</button></small>}</dd></div>
        {e.description && <div className="cot__largo"><dt>Detalles</dt><dd>{e.description}</dd></div>}
        {e.notes && <div className="cot__largo"><dt>Nota para el cliente</dt><dd>{e.notes}</dd></div>}
      </dl>

      {lineas.length > 1 && <>
        <h3 className="ped__sub">Lo que se cobra</h3>
        <ul className="rows ped__items">
          {lineas.map((l, i) => <li key={i}><span className="rows__main"><strong>{l.concepto}</strong><small>{l.cantidad} × {dinero(l.precio)}</small></span><span className="rows__side">{dinero(num(l.precio) * l.cantidad)}</span></li>)}
        </ul>
      </>}
      {fotos.length > 0 && <><h3 className="ped__sub">Referencias</h3><div className="cot__fotos">{fotos.map(u => <a key={u} className="cot__foto" href={u} target="_blank" rel="noreferrer"><img src={u} alt="Referencia" loading="lazy" /></a>)}</div></>}

      <div className="ped__otras">
        {!e.orderId && e.etapa !== "cerrado" && e.etapa !== "solicitud" && <button type="button" className="pa-accion" onClick={() => setCorrigiendo(true)}>Corregir</button>}
        {e.orderId && abierto && e.etapa !== "por_producir" && (
          <label className="pa-select">Devolver a
            <select value="" disabled={etapa.isPending} onChange={x => x.target.value && mover(x.target.value as "pendiente" | "produccion" | "listo", "Etapa cambiada")}>
              <option value="" disabled>Elegir…</option>
              <option value="pendiente">Por producir</option>
              {e.etapa === "listo" && <option value="produccion">En producción</option>}
            </select></label>
        )}
        {e.etapa === "entregado" && <button type="button" className="pa-accion" onClick={() => mover("listo", "Devuelto a Listos")}>No se ha entregado</button>}
        {e.etapa === "cerrado"
          ? e.status === "cancelled" && !e.orderId && <button type="button" className="pa-accion" onClick={() => estado.mutate({ id: e.id, status: "sent" }, { onSuccess: () => toast.success("Encargo reabierto") })}>Reabrir</button>
          : e.pagado === 0 && e.reportado === undefined && <Confirmar texto={e.etapa === "solicitud" ? "Descartar solicitud" : "Cancelar encargo"} pregunta={e.etapa === "solicitud" ? "¿Descartar esta solicitud? No se le enviará precio." : "¿Cancelar este encargo? El enlace dejará de aceptar pagos."} si="Sí, cancelar" disabled={estado.isPending} onSi={() => estado.mutate({ id: e.id, status: "cancelled" }, { onSuccess: () => toast.success("Encargo cancelado") })} />}
        {!e.orderId && <Confirmar texto="Eliminar" pregunta="¿Eliminar este encargo? El enlace del cliente dejará de funcionar." si="Sí, eliminar" disabled={borrar.isPending} onSi={() => borrar.mutate({ id: e.id })} />}
      </div>
    </div>
  );
}

/** Alta en un paso: lo mínimo para no dejar de anotar un encargo */
export function NuevoEncargo({ alTerminar }: { alTerminar: (id?: number) => void }) {
  const utils = trpc.useUtils();
  const subir = useSubirImagen();
  const [d, setD] = useState({ titulo: "", cliente: "", tel: "", total: "", pct: "50", entrega: "", detalles: "" });
  const [yaPago, setYaPago] = useState(false);
  const [metodo, setMetodo] = useState("pago_movil");
  const [ref, setRef] = useState("");
  const [fotos, setFotos] = useState<string[]>([]);
  const [subiendo, setSubiendo] = useState(false);
  const [completa, setCompleta] = useState(false);
  const { clave, renovar } = useClaveDeCobro("encargo-nuevo");
  const [parecido, setParecido] = useState<Parecido>(null);
  const crear = trpc.encargos.crear.useMutation({ onError: x => { if (motivoDe(x) !== "parecido") toast.error(x.message); if (motivoDe(x) === "clave") { renovar(); void utils.encargos.invalidate(); } } });
  const total = num(aPrecio(d.total));
  const pct = Math.min(100, Math.max(1, parseInt(d.pct, 10) || 50));
  const inicial = Math.round(total * pct) / 100;

  if (completa) return <Formulario inicial={{ ...VACIO, title: d.titulo, customerName: d.cliente, customerPhone: d.tel, description: d.detalles }} alTerminar={id => { void utils.encargos.invalidate(); alTerminar(id); }} />;

  const enviar = async (ev?: FormEvent, resolver?: Resolver) => {
    ev?.preventDefault();
    if (!d.titulo.trim()) { toast.error("Escribe qué es el encargo"); return; }
    if (!d.cliente.trim()) { toast.error("Escribe el nombre del cliente"); return; }
    if (!(total > 0)) { toast.error("Escribe el precio total (12 o 12,50)"); return; }
    const r = await crear.mutateAsync({
      clave, customerName: d.cliente.trim(), ...(d.tel.trim() ? { customerPhone: d.tel.trim() } : {}),
      title: d.titulo.trim(), total, inicialPct: pct, ...(d.detalles.trim() ? { description: d.detalles.trim() } : {}),
      ...(d.entrega ? { entregaEstimada: d.entrega } : {}), ...(fotos.length ? { referenceImages: fotos } : {}),
      ...(yaPago ? { pagoInicial: { monto: inicial, metodo, ...(ref.trim() ? { referencia: ref.trim() } : {}) } } : {}), ...(resolver ? { resolver } : {}),
    }).catch(x => { const p = parecidoDe(x, y => void enviar(undefined, y).catch(() => {})); if (p) setParecido(p); throw x; });
    renovar();
    toast.success(r.pago?.repetido ? "Ese encargo ya estaba creado: no se duplicó" : yaPago ? `Encargo creado con la inicial de ${dinero(inicial)}` : "Encargo creado. Mándale el enlace o anota el pago cuando llegue.");
    await utils.encargos.invalidate();
    alTerminar(r.id);
  };
  return (
    <form className="form enc__nuevo" onSubmit={ev => void enviar(ev).catch(() => {})} aria-label="Nuevo encargo">
      <AvisoParecido aviso={parecido} alCerrar={() => setParecido(null)} />
      <label className="field"><span className="field__label">Qué es</span><input value={d.titulo} onChange={x => setD({ ...d, titulo: x.target.value })} placeholder="Casco de Mandaloriano impreso y pintado" maxLength={300} required autoFocus /></label>
      <div className="form form--inline">
        <label className="field"><span className="field__label">Cliente</span><input value={d.cliente} onChange={x => setD({ ...d, cliente: x.target.value })} placeholder="Nombre" maxLength={200} required /></label>
        <label className="field"><span className="field__label">WhatsApp</span><input value={d.tel} onChange={x => setD({ ...d, tel: x.target.value })} inputMode="tel" placeholder="0414 555 1234" maxLength={50} /></label>
      </div>
      <div className="form form--inline">
        <label className="field"><span className="field__label">Precio total (USD)</span><input value={d.total} onChange={x => setD({ ...d, total: x.target.value })} inputMode="decimal" placeholder="0,00" required /></label>
        <label className="field"><span className="field__label">Inicial</span>
          <select value={d.pct} onChange={x => setD({ ...d, pct: x.target.value })}>{[30, 40, 50, 60, 70, 100].map(n => <option key={n} value={n}>{n === 100 ? "Todo de una vez" : `${n} %`}</option>)}</select></label>
        <label className="field"><span className="field__label">Entrega estimada</span><input type="date" value={d.entrega} min={hoy()} onChange={x => setD({ ...d, entrega: x.target.value })} /></label>
      </div>
      {total > 0 && pct < 100 && <p className="pa-tenue">Inicial de {dinero(inicial)} y saldo de {dinero(total - inicial)} al entregar.</p>}
      <label className="field"><span className="field__label">Detalles</span><textarea value={d.detalles} onChange={x => setD({ ...d, detalles: x.target.value })} rows={2} maxLength={5000} placeholder="Medidas, material, colores… (opcional)" /></label>

      <label className="enc__check"><input type="checkbox" checked={yaPago} onChange={x => setYaPago(x.target.checked)} /> Ya pagó {pct < 100 ? "la inicial" : "el total"}{total > 0 ? ` (${dinero(pct < 100 ? inicial : total)})` : ""}</label>
      {yaPago && (
        <div className="form form--inline">
          <label className="field"><span className="field__label">Cómo pagó</span><select value={metodo} onChange={x => setMetodo(x.target.value)}>{METODOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
          <label className="field"><span className="field__label">Referencia</span><input value={ref} onChange={x => setRef(x.target.value)} placeholder="Opcional" maxLength={250} /></label>
        </div>
      )}
      <div className="cot__fotos">
        {fotos.map(u => <span key={u} className="cot__foto"><img src={u} alt="" /><button type="button" className="pa-accion" onClick={() => setFotos(fotos.filter(x => x !== u))}>Quitar</button></span>)}
        <input id="enc-fotos" type="file" accept="image/*" multiple hidden onChange={async x => {
          const a = Array.from(x.target.files ?? []).slice(0, 10 - fotos.length); x.target.value = ""; if (!a.length) return;
          setSubiendo(true);
          try { const n: string[] = []; for (const f of a) n.push((await subir(f)).url); setFotos(v => [...v, ...n]); }
          catch (err: any) { toast.error(err?.message ?? "No se pudo subir la imagen"); } finally { setSubiendo(false); }
        }} />
        {fotos.length < 10 && <label htmlFor="enc-fotos" className={`pa-accion${subiendo ? " is-off" : ""}`}>{subiendo ? "Subiendo…" : "Agregar referencias"}</label>}
      </div>
      <div className="eq-acciones">
        <button className="btn btn--small" type="submit" disabled={crear.isPending || subiendo}>{crear.isPending ? "Guardando…" : "Crear encargo"}</button>
        <button type="button" className="pa-accion" onClick={() => setCompleta(true)}>Cotización con varias líneas</button>
        <button type="button" className="pa-accion" onClick={() => alTerminar()}>Cancelar</button>
      </div>
    </form>
  );
}

export default function Cotizaciones({ verPedidos, abrir }: { verPedidos: () => void; abrir?: number | null }) {
  const todos = trpc.encargos.lista.useQuery(undefined, { refetchInterval: 60_000, refetchOnMount: "always" });
  const [etapa, setEtapa] = useState<Etapa>("por_cobrar");
  const [buscar, setBuscar] = useState("");
  const [abierto, setAbierto] = useState<number | null>(null);
  // Si hay solicitudes de la tienda esperando precio, se empieza por ellas
  const [primeraVez, setPrimeraVez] = useState(true);
  useEffect(() => {
    if (!primeraVez || !todos.data) return;
    setPrimeraVez(false);
    if (!abrir && ((todos.data ?? []) as unknown as Encargo[]).some(x => x.etapa === "solicitud")) setEtapa("solicitud");
  }, [todos.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // Un encargo recién creado (o pedido desde fuera) se abre en su pestaña
  const [porAbrir, setPorAbrir] = useState<number | null>(abrir ?? null);
  useEffect(() => { if (abrir) setPorAbrir(abrir); }, [abrir]);
  useEffect(() => {
    if (!porAbrir) return;
    const x = ((todos.data ?? []) as unknown as Encargo[]).find(v => v.id === porAbrir);
    if (x) { setBuscar(""); setEtapa(x.etapa); setAbierto(x.id); setPorAbrir(null); }
    else if (!todos.isFetching) void todos.refetch();
  }, [porAbrir, todos.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = (todos.data ?? []) as unknown as Encargo[];
  const q = buscar.trim().toLowerCase();
  const visibles = useMemo(() => items.filter(e => (q
    ? [e.title, e.quoteNumber, e.pedidoNumero ?? "", e.customerName ?? "", e.customerPhone ?? ""].some(v => v.toLowerCase().includes(q))
    : e.etapa === etapa || e.id === abierto)), [items, etapa, q, abierto]);
  const cuenta = (x: Etapa) => items.filter(e => e.etapa === x).length;
  const conSaldo = items.filter(e => e.etapa !== "cerrado" && e.pagado > 0 && e.saldo > 0.009);
  const debido = conSaldo.reduce((s, e) => s + e.saldo, 0);
  const tarde = items.filter(atrasado).length;

  return (
    <Panel title="Encargos" lead="Piezas a medida que se pagan por partes. Anota cada pago y mueve el encargo hasta entregarlo. Para anotar uno nuevo usa «Nueva venta».">

      {items.length > 0 && (
        <div className="enc__resumen" role="status">
          <span><strong>{dinero(debido)}</strong> en saldos por cobrar{conSaldo.length ? ` (${conSaldo.length} ${conSaldo.length === 1 ? "encargo" : "encargos"})` : ""}</span>
          <span><strong>{cuenta("por_producir")}</strong> por producir · <strong>{cuenta("produccion")}</strong> en producción · <strong>{cuenta("listo")}</strong> listos</span>
          {tarde > 0 && <span className="enc__tarde">{tarde} con la fecha de entrega vencida</span>}
        </div>
      )}

      <label className="field ped__buscar"><span className="field__label">Buscar</span><input value={buscar} onChange={x => setBuscar(x.target.value)} type="search" placeholder="Qué es, cliente, teléfono o número" /></label>
      {!q && (
        <div className="tabs" role="tablist" aria-label="Encargos por etapa">
          {ETAPAS.map(f => { const n = cuenta(f.id); return (
            <button key={f.id} type="button" role="tab" aria-selected={etapa === f.id} className={etapa === f.id ? "is-active" : undefined} onClick={() => { setEtapa(f.id); setAbierto(null); }}>
              {f.texto}{n > 0 && f.id !== "entregado" && f.id !== "cerrado" ? <span className={`tabs__n${f.id === "por_producir" ? " tabs__n--hot" : ""}`}>{n}</span> : null}</button>); })}
        </div>
      )}
      {todos.isLoading ? <p className="empty">Cargando encargos…</p>
        : todos.error ? <p className="notice" role="alert">No pudimos cargar los encargos. {todos.error.message}</p>
        : visibles.length === 0 ? <p className="empty">{q ? `Ningún encargo coincide con «${buscar.trim()}».` : ETAPAS.find(f => f.id === etapa)!.vacio}</p>
        : (
          <ul className="ped">
            {visibles.map(e => {
              const esta = abierto === e.id;
              const etq = ETAPAS.find(f => f.id === e.etapa)!;
              return (
                <li key={e.id} className={esta ? "is-open" : undefined}>
                  <button type="button" className="ped__fila" aria-expanded={esta} onClick={() => setAbierto(esta ? null : e.id)}>
                    <span className="ped__quien"><strong>{e.title}</strong><span className="rows__side">{e.etapa === "solicitud" ? "Sin precio" : dinero(e.total)}</span></span>
                    <span className="ped__pie-fila">
                      <small>{e.customerName || "Sin cliente"} · {e.quoteNumber}{e.entrega ? ` · entrega ${diaCorto(e.entrega)}` : ""}</small>
                      <span className="ped__insignias">
                        {e.porVerificar > 0 && <Badge tone="hot">Pago por verificar</Badge>}
                        {e.conciliar && <Badge tone="warn">Por conciliar</Badge>}
                        {atrasado(e) && <Badge tone="warn">Atrasado</Badge>}
                        {e.pagado > 0 && e.saldo > 0.009 && <Badge tone="plain">Debe {dinero(e.saldo)}</Badge>}
                        {q && <Badge tone={TONO[e.etapa]}>{etq.texto}</Badge>}
                        {!q && e.etapa === "por_cobrar" && e.status === "draft" && <Badge tone="off">Sin enviar</Badge>}
                        {e.origen === "web" && e.etapa !== "solicitud" && <Badge tone="plain">Pedido desde la tienda</Badge>}
                      </span>
                    </span>
                  </button>
                  {esta && <Ficha key={e.id} e={e} verPedidos={verPedidos} />}
                </li>
              );
            })}
          </ul>
        )}
    </Panel>
  );
}
