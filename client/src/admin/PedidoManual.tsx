import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Panel, dinero } from "./ui";
import { AvisoParecido, motivoDe, parecidoDe, useClaveDeCobro, type Parecido } from "./cobro";

/**
 * Nueva venta → Producto de la tienda: ventas por WhatsApp, Instagram o en
 * persona. El total sale de los artículos (el servidor lo recalcula), y si
 * el cliente dejó un abono queda registrado como pago para la contabilidad.
 */

type Articulo = { productName: string; quantity: number; price: string };
type Pago = "pending" | "partial" | "approved";
const VACIO: Articulo = { productName: "", quantity: 1, price: "" };
const METODOS = [["pago_movil", "Pago Móvil"], ["zelle", "Zelle"], ["binance", "Binance"], ["paypal", "PayPal"], ["efectivo", "Efectivo"], ["transferencia", "Transferencia"], ["otro", "Otro"]] as const;

function useDemora<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export default function PedidoManual({ alCrear, alCerrar }: { alCrear: (numero: string) => void; alCerrar: () => void }) {
  const utils = trpc.useUtils();
  // Se abre desde «Nueva venta»; al cerrar vuelve a ella
  const abierto = true;
  const setAbierto = (v: boolean) => { if (!v) alCerrar(); };
  const [correo, setCorreo] = useState("");
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [userId, setUserId] = useState<number | undefined>();
  const [articulos, setArticulos] = useState<Articulo[]>([{ ...VACIO }]);
  const [pago, setPago] = useState<Pago>("pending");
  const [abono, setAbono] = useState("");
  const [metodo, setMetodo] = useState("");
  const [referido, setReferido] = useState("");
  const [notas, setNotas] = useState("");

  const qCorreo = useDemora(correo.trim());
  const sugerencias = trpc.users.searchByEmail.useQuery({ query: qCorreo }, { enabled: abierto && qCorreo.length >= 3 && !userId });
  const productos = trpc.products.list.useQuery({ limit: 300 }, { enabled: abierto });
  const cosplayers = trpc.cosplay.getAllCosplayers.useQuery(undefined, { enabled: abierto });
  const catalogo = (((productos.data as any)?.items ?? []) as { id: number; name: string; price: string }[]);
  const conCodigo = ((cosplayers.data ?? []) as { id: number; artisticName: string; referralCode: string | null; isActive: boolean }[]).filter(c => c.referralCode && c.isActive !== false);

  const total = useMemo(() => articulos.reduce((a, i) => a + (parseFloat(i.price) || 0) * i.quantity, 0), [articulos]);
  const { clave, renovar } = useClaveDeCobro("venta");
  const [ref, setRef] = useState("");
  const [parecido, setParecido] = useState<Parecido>(null);
  const crear = trpc.orders.createManual.useMutation({
    onSuccess: r => {
      renovar();
      toast.success(r.repetido ? `Esa venta ya estaba guardada como ${r.orderNumber}: no se creó otra.` : `Pedido ${r.orderNumber} creado. Le enviamos el resumen a ${correo.trim()}.`);
      void utils.orders.invalidate();
      reiniciar(); setAbierto(false); alCrear(r.orderNumber);
    },
    onError: (e, x) => { const p = parecidoDe(e, resolver => crear.mutate({ ...x, resolver })); if (p) { setParecido(p); return; } let m = e.message; try { m = JSON.parse(m)[0]?.message ?? m; } catch { /* texto */ } toast.error(m); if (motivoDe(e) === "clave") { renovar(); void utils.orders.invalidate(); } },
  });

  const reiniciar = () => { setCorreo(""); setNombre(""); setTelefono(""); setUserId(undefined); setArticulos([{ ...VACIO }]); setPago("pending"); setAbono(""); setMetodo(""); setRef(""); setParecido(null); setReferido(""); setNotas(""); };
  const cambiar = (i: number, campo: keyof Articulo, v: string | number) => setArticulos(a => a.map((x, j) => {
    if (j !== i) return x;
    const nuevo = { ...x, [campo]: v };
    // Si el nombre coincide con un producto de la tienda, se trae su precio
    if (campo === "productName" && !x.price) { const p = catalogo.find(c => c.name === v); if (p) nuevo.price = String(parseFloat(p.price)); }
    return nuevo;
  }));

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const items = articulos.filter(a => a.productName.trim());
    if (!nombre.trim()) return toast.error("Escribe el nombre del cliente");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) return toast.error("Revisa el correo del cliente: ahí le llega el resumen del pedido");
    if (items.length === 0 || items.some(a => !(parseFloat(a.price) > 0))) return toast.error("Cada artículo necesita nombre y precio");
    if (pago === "partial" && !(parseFloat(abono) > 0 && parseFloat(abono) < total)) return toast.error(`El abono debe ser mayor que 0 y menor que ${dinero(total)}`);
    crear.mutate({
      clave, customerName: nombre.trim(), customerEmail: correo.trim(), customerPhone: telefono.trim() || undefined, userId,
      items: items.map(a => ({ productName: a.productName.trim(), quantity: a.quantity, price: (parseFloat(a.price) || 0).toFixed(2) })),
      total: total.toFixed(2), paymentStatus: pago, amountPaid: pago === "partial" ? (parseFloat(abono) || 0).toFixed(2) : undefined,
      paymentMethod: pago !== "pending" ? metodo || undefined : undefined, paymentReference: pago !== "pending" ? ref.trim() || undefined : undefined, referralCode: referido || undefined, notes: notas.trim() || undefined,
    });
  };

  return (
    <Panel title="Nueva venta · producto de la tienda" lead="El cliente recibe el resumen por correo. Si ya pagó, el pedido entra directo a preparar." action={<button type="button" className="pa-accion" onClick={() => { renovar(); reiniciar(); setAbierto(false); }}>Cancelar</button>}>
      <form className="form pm" onSubmit={enviar} noValidate>
        <fieldset className="pm-grupo">
          <legend className="ped__sub">Cliente</legend>
          <label className="field pm-correo">
            <span className="field__label">Correo</span>
            <input type="email" inputMode="email" autoCapitalize="off" value={correo} onChange={e => { setCorreo(e.target.value); setUserId(undefined); }} placeholder="cliente@correo.com" autoComplete="off" />
            {userId ? <small className="field__hint">Vinculado a su cuenta: lo verá en «Mis pedidos»</small> : null}
            {!userId && (sugerencias.data ?? []).length > 0 && (
              <ul className="pm-sugerencias" role="listbox" aria-label="Cuentas con ese correo">
                {(sugerencias.data ?? []).map(u => (
                  <li key={u.id}><button type="button" role="option" aria-selected="false" onClick={() => { setCorreo(u.email ?? ""); if (!nombre && u.name) setNombre(u.name); setUserId(u.id); }}>
                    <strong>{u.email}</strong>{u.name ? <small>{u.name}</small> : null}</button></li>
                ))}
              </ul>
            )}
          </label>
          <label className="field"><span className="field__label">Nombre</span><input value={nombre} onChange={e => setNombre(e.target.value)} maxLength={200} /></label>
          <label className="field"><span className="field__label">Teléfono (opcional)</span><input type="tel" inputMode="tel" value={telefono} onChange={e => setTelefono(e.target.value)} placeholder="0414 123 4567" /></label>
        </fieldset>

        <fieldset className="pm-grupo">
          <legend className="ped__sub">Artículos</legend>
          <datalist id="pm-productos">{catalogo.map(p => <option key={p.id} value={p.name} />)}</datalist>
          {articulos.map((a, i) => (
            <div key={i} className="pm-articulo">
              <label className="field pm-articulo__nombre"><span className="field__label">Artículo {articulos.length > 1 ? i + 1 : ""}</span>
                <input list="pm-productos" value={a.productName} onChange={e => cambiar(i, "productName", e.target.value)} placeholder="Escribe o elige un producto" /></label>
              <label className="field"><span className="field__label">Cant.</span>
                <input type="number" inputMode="numeric" min={1} max={99} value={a.quantity} onChange={e => cambiar(i, "quantity", Math.max(1, Math.min(99, parseInt(e.target.value) || 1)))} /></label>
              <label className="field"><span className="field__label">Precio c/u ($)</span>
                <input inputMode="decimal" value={a.price} onChange={e => cambiar(i, "price", e.target.value.replace(",", ".").replace(/[^0-9.]/g, ""))} placeholder="0.00" /></label>
              {articulos.length > 1 && <button type="button" className="pa-accion pm-quitar" onClick={() => setArticulos(x => x.filter((_, j) => j !== i))} aria-label={`Quitar el artículo ${i + 1}`}>Quitar</button>}
            </div>
          ))}
          <div className="pm-total">
            <button type="button" className="pa-accion" onClick={() => setArticulos(x => [...x, { ...VACIO }])}>+ Otro artículo</button>
            <p>Total <strong>{dinero(total)}</strong></p>
          </div>
        </fieldset>

        <fieldset className="pm-grupo">
          <legend className="ped__sub">Pago</legend>
          <div className="pm-pagos" role="radiogroup" aria-label="Estado del pago">
            {([["pending", "Sin pagar", "Espera el pago del cliente"], ["partial", "Abonó una parte", "Queda saldo pendiente"], ["approved", "Pagó todo", "Pasa directo a preparar"]] as const).map(([v, t, d]) => (
              <label key={v} className={`pm-pago ${pago === v ? "is-on" : ""}`}>
                <input type="radio" name="pm-pago" value={v} checked={pago === v} onChange={() => setPago(v)} />
                <span><strong>{t}</strong><small>{d}</small></span>
              </label>
            ))}
          </div>
          {pago === "partial" && (
            <label className="field"><span className="field__label">Cuánto abonó ($)</span>
              <input inputMode="decimal" value={abono} onChange={e => setAbono(e.target.value.replace(",", ".").replace(/[^0-9.]/g, ""))} placeholder="0.00" />
              {parseFloat(abono) > 0 && parseFloat(abono) < total && <small className="field__hint">Saldo pendiente: {dinero(total - parseFloat(abono))}</small>}</label>
          )}
          {pago !== "pending" && (
            <label className="field"><span className="field__label">Cómo pagó</span>
              <select value={metodo} onChange={e => setMetodo(e.target.value)}>
                <option value="">— Elegir —</option>
                {METODOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select></label>
          )}
          {pago !== "pending" && metodo !== "efectivo" && (
            <label className="field"><span className="field__label">Referencia del pago (si la tiene)</span><input value={ref} onChange={e => setRef(e.target.value)} maxLength={250} /></label>
          )}
        </fieldset>

        <fieldset className="pm-grupo">
          <legend className="ped__sub">Más</legend>
          <label className="field"><span className="field__label">Código de un cosplayer (opcional)</span>
            <select value={referido} onChange={e => setReferido(e.target.value)}>
              <option value="">— Sin código —</option>
              {conCodigo.map(c => <option key={c.id} value={c.referralCode!}>{c.artisticName} · {c.referralCode}</option>)}
            </select>
            <small className="field__hint">El cosplayer gana su comisión cuando el pedido queda pagado</small></label>
          <label className="field"><span className="field__label">Notas (las ve el cliente en el correo)</span>
            <textarea rows={2} value={notas} onChange={e => setNotas(e.target.value)} maxLength={500} placeholder="Ej: entrega en el Fest, retira en tienda" /></label>
        </fieldset>

        <AvisoParecido aviso={parecido} alCerrar={() => setParecido(null)} />
        <button className="btn" type="submit" disabled={crear.isPending}>{crear.isPending ? "Creando…" : `Crear pedido · ${dinero(total)}`}</button>
      </form>
    </Panel>
  );
}
