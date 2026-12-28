import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { DIAS_SALDO, diasRestantes, fechaLimite } from "@shared/stands";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { useStandsSocket } from "@/hooks/useStandsSocket";
import MapaStands, { type MesaPlano } from "@/components/fest/MapaStands";
import { Panel, Badge, Confirmar, dinero, fecha, paraWhatsApp } from "./ui";
import AvisosTelegram from "./AvisosTelegram";
import ConexionBinance from "./ConexionBinance";

/**
 * Stands del World Fest.
 *
 *   Por hacer        lo que espera una decisión: pagos que reportaron en la
 *                    web, tiendas que piden Cashea por WhatsApp y plazos vencidos
 *   Deben saldo      apartaron con el primer pago y les falta el resto
 *   Pagados          no deben nada: ya tienen acceso a la boletería
 *   Mesas y ajustes  qué mesas se venden, el plano y el WhatsApp de Cashea
 */
const TIPO: Record<string, string> = { mercader: "Mercader", gremio: "Gremio", gran_gremio: "Gran Gremio" };
const PRECIO: Record<string, number> = { mercader: 299, gremio: 399, gran_gremio: 499 };
const METODO: Record<string, string> = { pago_movil: "Pago Móvil", crypto: "Binance Pay", efectivo: "Efectivo", transferencia: "Transferencia", zelle: "Zelle", cashea: "Cashea", otro: "Otro" };
const aMonto = (t: string) => { const n = parseFloat(t.trim().replace(",", ".")); return n > 0 ? n : null; };

type Mesa = { id: number; numero: string; tipo: string; estado: string; reservaId: number | null; x: number | null; y: number | null };
type Reserva = { id: number; standId: number; numero: string; tipo: string; negocio: string; contacto: string; email: string; whatsapp: string; rif?: string | null; precio: number; pagado: number; estado: string; modalidad: string; notas?: string | null; creadoEn: string; venceEn: string | null; casheaPedidaEn: string | null; facturaClave?: string | null; facturaNumero?: number | null; enlaceSaldo?: string };
type Pago = { binance: { tipo: "invalida" | "usada" | "repetida"; por: string; liberable?: unknown } | null; referenciaRevisada: string | null; id: number; reservaId: number; monto: number; metodo: string; referencia: string | null; comprobanteUrl: string | null; estado: string; creadoEn: string };
/** Órdenes que esperan algo de nosotros. Una confirmada con el stand sin pagar se quedó a medias: hay que terminarla */
const ordenPorHacer = (o: OrdenCashea) => ["por_confirmar", "error", "confirmando", "aceptada", "cancelando"].includes(o.estado) || sinAnotar(o);
const sinAnotar = (o: OrdenCashea) => o.estado === "aceptada" || (o.estado === "confirmada" && o.estadoReserva === "apartado");
type OrdenCashea = { id: number; reservaId: number; numero: string; negocio: string; cedula: string; total: number; inicial: number; pagado: number; precio: number; orderId: string | null; estado: string; detalle: string | null; creadoEn: string; estadoReserva?: string };

/** Los stands, sus pagos y lo que espera una decisión. Es la misma cuenta en el menú, en «Hoy» y en esta pantalla */
export function useStands(activo = true) {
  const panel = trpc.stands.panel.useQuery(undefined, { refetchInterval: 30_000, enabled: activo });
  return useMemo(() => {
    const d = panel.data as unknown as { stands: Mesa[]; reservas: Reserva[]; pagos: Pago[]; whatsapp: string; cashea: { activo: boolean; ordenes: OrdenCashea[] } } | undefined;
    const mesas = d?.stands ?? [], reservas = d?.reservas ?? [], ordenes = d?.cashea.ordenes ?? [];
    const reserva = new Map(reservas.map(r => [r.id, r]));
    const porRevisar = (d?.pagos ?? []).filter(p => p.estado === "pendiente" && reserva.get(p.reservaId) && reserva.get(p.reservaId)!.estado !== "rechazada");
    const revisando = new Set(porRevisar.map(p => p.reservaId));
    // Primero a quien se le acaba el tiempo; sin fecha límite, al final
    const deben = reservas.filter(r => r.estado === "apartado").sort((a, b) => (a.venceEn ?? "9").localeCompare(b.venceEn ?? "9"));
    const pagados = reservas.filter(r => r.estado === "pagado");
    return {
      cargando: panel.isLoading, error: panel.error, whatsapp: d?.whatsapp ?? "", casheaActivo: d?.cashea.activo ?? false,
      mesas, reserva, porRevisar, deben, pagados, ordenes,
      ordenesPorConfirmar: ordenes.filter(ordenPorHacer),
      piden: reservas.filter(r => r.casheaPedidaEn && (r.estado === "pendiente" || r.estado === "apartado")),
      // Con un pago en revisión no se cuenta como vencido: ya cumplió, falta que lo confirmen
      vencidos: deben.filter(r => r.venceEn && diasRestantes(r.venceEn) < 0 && !revisando.has(r.id) && !r.casheaPedidaEn),
      cobrado: [...deben, ...pagados].reduce((a, r) => a + r.pagado, 0),
      saldo: deben.reduce((a, r) => a + falta(r), 0),
    };
  }, [panel.data, panel.isLoading, panel.error]);
}
const falta = (r: Reserva) => Math.max(0, Math.round((r.precio - r.pagado) * 100) / 100);
const dias = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;
const canal = (r: Reserva) => (r.modalidad === "cashea" ? "Cashea por WhatsApp" : r.notas === "Venta registrada en el admin" ? "anotada a mano" : "por la web");
const enlaceWa = (r: Reserva, texto: string) => { const n = paraWhatsApp(r.whatsapp); return n ? `https://wa.me/${n}?text=${encodeURIComponent(texto)}` : ""; };
const saludo = (r: Reserva) => `Hola, ${r.contacto}. Te escribimos de Isekai World`;

function Plazo({ r }: { r: Reserva }) {
  if (r.estado !== "apartado") return <Badge tone={r.estado === "pagado" ? "ok" : "warn"}>{r.estado === "pagado" ? "Pagado" : "Sin apartar"}</Badge>;
  if (!r.venceEn) return <Badge>Sin fecha límite</Badge>;
  const n = diasRestantes(r.venceEn);
  return <Badge tone={n < 0 ? "hot" : n <= 3 ? "warn" : "plain"}>{n < 0 ? `Venció hace ${dias(-n)}` : n === 0 ? "Vence hoy" : `Vence en ${dias(n)}`}</Badge>;
}

type Pestana = "hacer" | "deben" | "pagados" | "ajustes";

export default function Stands() {
  const utils = trpc.useUtils();
  const { user: yo } = useAuth();
  const refrescar = () => { void utils.stands.invalidate(); };
  useStandsSocket(refrescar);   // cada comprobante nuevo aparece sin recargar
  const st = useStands();
  const [vista, setVista] = useState<Pestana>("hacer");
  const [venta, setVenta] = useState(false);
  const enviarEnlaces = trpc.stands.enviarEnlacesSaldo.useMutation({
    onSuccess: r => toast.success(`Correo enviado a ${r.enviados} ${r.enviados === 1 ? "tienda" : "tiendas"}${r.sinCorreo ? ` · ${r.sinCorreo} sin correo` : ""}${r.fallidos ? ` · ${r.fallidos} no se pudieron enviar` : ""}`, { duration: 9000 }),
    onError: e => toast.error(e.message),
  });
  const { mesas, porRevisar, piden, vencidos, deben, pagados, ordenes, ordenesPorConfirmar } = st;
  const porHacer = porRevisar.length + piden.length + vencidos.length + ordenesPorConfirmar.length;
  const libres = mesas.filter(m => m.estado === "libre");
  const PESTANAS: { id: Pestana; texto: string; n: number; hot?: boolean }[] = [
    { id: "hacer", texto: "Por hacer", n: porHacer, hot: true }, { id: "deben", texto: "Deben saldo", n: deben.length },
    { id: "pagados", texto: "Pagados", n: pagados.length }, { id: "ajustes", texto: "Mesas y ajustes", n: 0 },
  ];
  const lista = (rs: Reserva[]) => <ul className="ped">{rs.map(r => <FilaReserva key={`${r.id}-${r.pagado}`} r={r} mesas={mesas} enRevision={porRevisar.some(p => p.reservaId === r.id)} alCambiar={refrescar} />)}</ul>;

  return (
    <Panel title="Stands" action={<button className="btn btn--small" type="button" onClick={() => setVenta(v => !v)}>{venta ? "Cerrar" : "Registrar venta"}</button>}>
      {st.cargando ? <p className="empty">Cargando stands…</p> : st.error ? <p className="notice" role="alert">No pudimos cargar los stands. {st.error.message}</p> : (
        <>
          <dl className="stats stats--wide">
            {Object.keys(TIPO).map(t => <div key={t}><dt>{TIPO[t]}</dt><dd>{libres.filter(m => m.tipo === t).length}<small className="fes__de"> libres de {mesas.filter(m => m.tipo === t).length}</small></dd></div>)}
          </dl>
          {venta && <VentaDirecta mesas={mesas} alTerminar={() => { setVenta(false); refrescar(); }} />}
          <div className="tabs" role="tablist" aria-label="Stands">
            {PESTANAS.map(p => <button key={p.id} type="button" role="tab" aria-selected={vista === p.id} className={vista === p.id ? "is-active" : undefined} onClick={() => setVista(p.id)}>{p.texto}{p.n ? <span className={`tabs__n${p.hot ? " tabs__n--hot" : ""}`}>{p.n}</span> : null}</button>)}
          </div>

          {vista === "hacer" && (porHacer === 0 ? <p className="empty">Todo al día: no hay pagos por revisar, ni tiendas esperando su Cashea, ni plazos vencidos.</p> : (
            <>
              {porRevisar.length > 0 && <Grupo titulo="Pagos que reportaron en la web" nota="Confirma en tu banco o en Binance que llegó y apruébalo.">
                <ul className="ped">{porRevisar.map(p => <FilaPago key={p.id} p={p} r={st.reserva.get(p.reservaId)!} mesas={mesas} orden={ordenesPorConfirmar.find(o => o.reservaId === p.reservaId)?.orderId ?? null} alCambiar={refrescar} />)}</ul>
              </Grupo>}
              {piden.length > 0 && <Grupo titulo="Piden pagar con Cashea" nota="Envíales su enlace por WhatsApp. Cuando paguen, toca «Ya pagó con Cashea»: el stand queda pagado y con acceso a la boletería.">{lista(piden)}</Grupo>}
              {ordenesPorConfirmar.length > 0 && <Grupo titulo="Órdenes de Cashea por confirmar"><OrdenesCashea ordenes={ordenesPorConfirmar} alCambiar={refrescar} /></Grupo>}
              {vencidos.length > 0 && <Grupo titulo="Se les venció el plazo" nota="No pagaron el resto a tiempo. Su mesa sigue apartada hasta que tú decidas: cóbrales, dales más días o anula.">{lista(vencidos)}</Grupo>}
            </>
          ))}

          {vista === "deben" && (deben.length === 0 ? <p className="empty">Ninguna tienda debe saldo.</p> : (
            <Grupo titulo={`Faltan ${dinero(st.saldo)} por cobrar`} nota="Si alguna ya pagó el resto con Cashea, márcalo aquí mismo.">
              {lista(deben)}
              <div className="ped__otras"><Confirmar texto={enviarEnlaces.isPending ? "Enviando…" : "Enviarles a todas su enlace de pago por correo"} pregunta={`¿Enviar ahora un correo a las ${deben.length} tiendas que deben saldo?`} si="Sí, enviar" disabled={enviarEnlaces.isPending} onSi={() => enviarEnlaces.mutate()} /></div>
            </Grupo>
          ))}

          {vista === "pagados" && (pagados.length === 0 ? <p className="empty">Todavía no hay stands pagados.</p> : lista(pagados))}

          {vista === "ajustes" && (
            <>
              <WhatsappCashea numero={st.whatsapp} casheaActivo={st.casheaActivo} />
              {yo?.role === "admin" && <AvisosTelegram />}
              {yo?.role === "admin" && <ConexionBinance />}
              <details className="sta__ajuste"><summary>Mesas a la venta</summary><Mesas mesas={mesas} alCambiar={refrescar} /></details>
              <details className="sta__ajuste"><summary>Plano del recinto</summary><Plano mesas={mesas} alCambiar={refrescar} /></details>
              {ordenes.length > 0 && <details className="sta__ajuste"><summary>Órdenes de Cashea hechas en la web</summary><OrdenesCashea ordenes={ordenes} alCambiar={refrescar} /></details>}
            </>
          )}
        </>
      )}
    </Panel>
  );
}

function Grupo({ titulo, nota, children }: { titulo: string; nota?: string; children: ReactNode }) {
  return <section className="sta__grupo"><h3 className="ped__sub">{titulo}</h3>{nota && <p>{nota}</p>}{children}</section>;
}

function Contacto({ r }: { r: Reserva }) {
  const tel = paraWhatsApp(r.whatsapp);
  return (
    <dl className="ped__datos">
      <div><dt>Tienda</dt><dd>{r.negocio}<small>{r.contacto}</small>{r.rif && <small>{r.rif}</small>}</dd></div>
      <div><dt>Contacto</dt><dd>{r.email || <span className="pa-tenue">Sin correo</span>}{tel && <small><a href={`https://wa.me/${tel}`} target="_blank" rel="noreferrer">WhatsApp {r.whatsapp}</a></small>}</dd></div>
      <div><dt>Stand</dt><dd>{r.numero} · {TIPO[r.tipo] ?? r.tipo}<small>Pagado {dinero(r.pagado)} de {dinero(r.precio)}</small>
        {r.facturaClave && <small><a href={`/api/factura-stand/${r.facturaClave}`} target="_blank" rel="noreferrer">Factura N.º IWF-{String(r.facturaNumero ?? "").padStart(4, "0")}</a></small>}</dd></div>
    </dl>
  );
}

/** Dar otra mesa a una solicitud: la que pidió ya la tomó otra tienda */
function OtraMesa({ r, mesas, alCambiar }: { r: Reserva; mesas: Mesa[]; alCambiar: () => void }) {
  const cambiar = trpc.stands.cambiarMesa.useMutation({ onSuccess: () => { toast.success("Mesa cambiada"); alCambiar(); }, onError: e => toast.error(e.message, { duration: 8000 }) });
  return (
    <label className="pa-select fes__aviso">La mesa {r.numero} ya la tomó otra tienda. Dale otra para poder seguir:
      <select defaultValue="" disabled={cambiar.isPending} onChange={e => e.target.value && cambiar.mutate({ reservaId: r.id, standId: Number(e.target.value) })}>
        <option value="">Elegir mesa libre…</option>{mesas.filter(m => m.tipo === r.tipo && m.estado === "libre").map(m => <option key={m.id} value={m.id}>{m.numero}</option>)}
      </select></label>
  );
}
const laTomoOtra = (r: Reserva, mesas: Mesa[]) => { const m = mesas.find(x => x.id === r.standId); return Boolean(r.estado === "pendiente" && m && m.estado !== "libre" && m.reservaId !== r.id); };

/** Un pago de Binance cuyo número no sirve, ya pagó otra cosa o lo reportó también otra tienda */
function TransaccionBinance({ p, alCambiar }: { p: Pago; alCambiar: () => void }) {
  const { user } = useAuth();
  const [ref, setRef] = useState(""), [motivo, setMotivo] = useState("");
  const corregir = trpc.stands.conciliarBinance.useMutation({ onSuccess: () => { toast.success("Corregido. Ahora revisa el pago y apruébalo"); alCambiar(); }, onError: e => toast.error(e.message, { duration: 8000 }) });
  const b = p.binance!, libera = Boolean(b.liberable);
  return (
    <div className="notice" role="alert">
      <p>{b.tipo === "invalida" ? "El número de transacción de Binance falta o está incompleto. Así no se puede aprobar."
        : b.tipo === "repetida" ? `Otra tienda reportó la misma transacción: ${b.por}. Solo se puede aprobar una: comprueba en Binance de quién es.`
        : libera ? `Esta transacción quedó anotada en un pago rechazado: ${b.por}. Si de verdad es de esta tienda, pásala aquí.`
        : `Esta transacción ya pagó otra cosa: ${b.por}. No se puede aprobar otra vez.`}</p>
      {b.tipo !== "repetida" && user?.role === "admin" && (
        <form className="form form--inline" onSubmit={(e: FormEvent) => { e.preventDefault(); if (!libera && ref.trim().length < 8) { toast.error("Escribe el número de transacción completo"); return; } if (motivo.trim().length < 5) { toast.error("Escribe el motivo"); return; } corregir.mutate({ pagoId: p.id, referencia: ref.trim() || undefined, motivo: motivo.trim() }); }}>
          <label className="field"><span className="field__label">Número de transacción correcto</span><input value={ref} onChange={e => setRef(e.target.value)} placeholder={libera ? "Déjalo vacío si es el mismo" : "Como sale en Binance"} maxLength={120} /></label>
          <label className="field"><span className="field__label">Motivo</span><input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Queda anotado con tu nombre" maxLength={300} /></label>
          <button className="btn btn--ghost btn--small" type="submit" disabled={corregir.isPending}>{libera ? "Pasarla a este pago" : "Corregir"}</button>
        </form>
      )}
    </div>
  );
}

/** Un pago que la tienda reportó en la web */
function FilaPago({ p, r, mesas, orden, alCambiar }: { p: Pago; r: Reserva; mesas: Mesa[]; orden: string | null; alCambiar: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [otroMonto, setOtroMonto] = useState("");
  const alFallar = (e: { message: string }) => toast.error(e.message, { duration: 8000 });
  const aprobar = trpc.stands.aprobarPago.useMutation({ onSuccess: x => { toast.success(x.completo ? "Pago aprobado: el stand quedó pagado" : "Pago aprobado: el stand quedó apartado"); alCambiar(); }, onError: alFallar });
  const rechazar = trpc.stands.rechazarPago.useMutation({ onSuccess: () => { toast.success("Pago rechazado"); alCambiar(); }, onError: alFallar });
  const tomada = laTomoOtra(r, mesas), otro = aMonto(otroMonto), vista = p.referenciaRevisada ?? p.referencia ?? "", noVale = p.binance?.tipo === "usada" || p.binance?.tipo === "invalida";
  return (
    <li className={abierto ? "is-open" : undefined}>
      <button type="button" className="ped__fila" aria-expanded={abierto} onClick={() => setAbierto(v => !v)}>
        <span className="ped__quien"><strong>{r.negocio}</strong><span className="rows__side">{dinero(p.monto)}</span></span>
        <span className="ped__pie-fila"><small>Stand {r.numero} · {r.estado === "apartado" ? "pago del saldo" : r.modalidad === "cashea" ? "inicial de Cashea" : p.monto + 0.009 >= r.precio ? "pago completo" : "primer pago"} · {METODO[p.metodo] ?? p.metodo} · {fecha(p.creadoEn)}</small></span>
      </button>
      {abierto && (
        <div className="ped__ficha">
          <div className="ped__paso">
            <h3>Revisa el pago</h3>
            <p>Reportó {dinero(p.monto)} por {METODO[p.metodo] ?? p.metodo}{p.referencia ? <>, referencia <strong>{p.referencia}</strong></> : null}. El stand cuesta {dinero(r.precio)}.</p>
            {orden && <p className="pa-tenue">Esta tienda paga con Cashea (orden {orden}). Este pago es su inicial: después de aprobarlo, confirma la orden.</p>}
            {p.comprobanteUrl ? <a className="ped__comprobante" href={p.comprobanteUrl} target="_blank" rel="noreferrer"><img src={p.comprobanteUrl} alt="Comprobante de pago" loading="lazy" /><span>Abrir comprobante</span></a> : <span className="pa-tenue">Sin comprobante</span>}
            {tomada && <OtraMesa r={r} mesas={mesas} alCambiar={alCambiar} />}
            {p.referenciaRevisada && <p className="pa-tenue">Número corregido por el administrador: <strong>{p.referenciaRevisada}</strong>.</p>}
            {p.binance && <TransaccionBinance p={p} alCambiar={alCambiar} />}
            <div className="eq-acciones">
              <button className="btn btn--small" type="button" disabled={aprobar.isPending || tomada || noVale} onClick={() => aprobar.mutate({ pagoId: p.id, vista })}>Aprobar {dinero(p.monto)}</button>
              <Confirmar texto="Rechazar" pregunta={`¿Rechazar el pago de ${r.negocio}?`} si="Sí, rechazar" disabled={rechazar.isPending} onSi={() => rechazar.mutate({ pagoId: p.id })} />
            </div>
            <form className="form form--inline" onSubmit={e => { e.preventDefault(); if (otro) aprobar.mutate({ pagoId: p.id, monto: otro, vista }); else toast.error("Escribe el monto que llegó"); }}>
              <label className="field"><span className="field__label">¿Llegó otro monto? (USD)</span><input value={otroMonto} onChange={e => setOtroMonto(e.target.value)} inputMode="decimal" placeholder={String(p.monto)} /></label>
              <button className="btn btn--ghost btn--small" type="submit" disabled={aprobar.isPending || tomada || noVale || !otro}>Aprobar con ese monto</button>
            </form>
          </div>
          <Contacto r={r} />
        </div>
      )}
    </li>
  );
}

/** Una tienda con su stand. Lo que más se usa queda a la vista; al tocarla salen los datos y el resto */
function FilaReserva({ r, mesas, enRevision, alCambiar }: { r: Reserva; mesas: Mesa[]; enRevision: boolean; alCambiar: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [editando, setEditando] = useState(false);
  const debe = falta(r), pide = Boolean(r.casheaPedidaEn), tomada = laTomoOtra(r, mesas);
  const [cobro, setCobro] = useState({ monto: debe.toFixed(2), metodo: "pago_movil", ref: "" });
  const alFallar = (e: { message: string }) => toast.error(e.message, { duration: 8000 });
  const listo = (t: string) => () => { toast.success(t); alCambiar(); };
  const cashea = trpc.stands.pagoCashea.useMutation({ onSuccess: listo("Stand pagado con Cashea"), onError: alFallar });
  const descartar = trpc.stands.descartarCashea.useMutation({ onSuccess: listo("Quitada de la lista de Cashea"), onError: alFallar });
  const [clave, setClave] = useState(() => crypto.randomUUID());   // cada cobro lleva la suya: enviarlo dos veces no cobra dos veces
  const registrar = trpc.stands.registrarPago.useMutation({ onSuccess: x => { setClave(crypto.randomUUID()); toast.success(x.completo ? "Stand pagado por completo" : "Pago registrado"); alCambiar(); }, onError: alFallar });
  const anular = trpc.stands.anular.useMutation({ onSuccess: listo("Reserva anulada: la mesa quedó libre"), onError: alFallar });
  const plazo = trpc.stands.fijarPlazo.useMutation({ onSuccess: listo("Fecha límite guardada"), onError: alFallar });
  const monto = aMonto(cobro.monto);
  const wa = debe <= 0 ? "" : pide
    ? enlaceWa(r, `${saludo(r)} por tu stand ${r.numero}. Este es tu enlace de Cashea: `)
    : enlaceWa(r, `${saludo(r)}. Te falta ${dinero(debe)} por pagar de tu stand ${r.numero}${r.venceEn ? `; la fecha límite ${diasRestantes(r.venceEn) < 0 ? "era" : "es"} el ${fechaLimite(r.venceEn)}` : ""}. Puedes pagarlo aquí: ${r.enlaceSaldo ?? ""}`);
  const diaVence = r.venceEn ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date(r.venceEn)) : "";

  return (
    <li className={abierto ? "is-open" : undefined}>
      <button type="button" className="ped__fila" aria-expanded={abierto} onClick={() => setAbierto(v => !v)}>
        <span className="ped__quien"><strong>{r.negocio}</strong><span className="rows__side">{debe > 0 ? `Debe ${dinero(debe)}` : dinero(r.precio)}</span></span>
        <span className="ped__pie-fila"><small>Stand {r.numero} · {TIPO[r.tipo] ?? r.tipo} · {canal(r)}{debe > 0 && r.pagado > 0 ? ` · pagó ${dinero(r.pagado)}` : ""}</small>
          <span className="ped__insignias">{enRevision && <Badge tone="hot">Pago por revisar</Badge>}<Plazo r={r} /></span></span>
      </button>
      {tomada && <OtraMesa r={r} mesas={mesas} alCambiar={alCambiar} />}
      {debe > 0 && (
        <div className="sta__rapidas">
          {wa && <a className="pa-accion tie__enlace" href={wa} target="_blank" rel="noreferrer">{pide ? "Enviarle su enlace por WhatsApp" : "Cobrar por WhatsApp"}</a>}
          {!enRevision && <Confirmar texto="Ya pagó con Cashea" pregunta={`¿${r.negocio} ya pagó sus ${dinero(debe)} con Cashea?`} si="Sí, quedó pagado" disabled={cashea.isPending || tomada} onSi={() => cashea.mutate({ reservaId: r.id })} />}
          {pide && <Confirmar texto="Quitar de Cashea" pregunta={r.estado === "pendiente" ? "¿No va a pagar? Se descarta su solicitud." : "¿No va a usar Cashea? Conserva su stand apartado."} si="Sí, quitar" disabled={descartar.isPending} onSi={() => descartar.mutate({ reservaId: r.id })} />}
        </div>
      )}
      {abierto && (
        <div className="ped__ficha">
          {debe > 0 && !tomada && (
            <div className="ped__paso">
              <h3>Registrar un pago</h3>
              <form className="form form--inline" onSubmit={(e: FormEvent) => { e.preventDefault(); if (!monto) { toast.error("Escribe el monto"); return; } registrar.mutate({ reservaId: r.id, monto, metodo: cobro.metodo, referencia: cobro.ref.trim(), clave }); }}>
                <label className="field"><span className="field__label">Monto (USD)</span><input value={cobro.monto} onChange={e => setCobro({ ...cobro, monto: e.target.value })} inputMode="decimal" /></label>
                <label className="field"><span className="field__label">Cómo pagó</span><select value={cobro.metodo} onChange={e => setCobro({ ...cobro, metodo: e.target.value })}>{Object.entries(METODO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label className="field"><span className="field__label">Referencia</span><input value={cobro.ref} onChange={e => setCobro({ ...cobro, ref: e.target.value })} placeholder={cobro.metodo === "crypto" ? "N.º de transacción" : "Opcional"} maxLength={120} /></label>
                <button className="btn btn--small" type="submit" disabled={registrar.isPending}>Registrar pago</button>
              </form>
            </div>
          )}
          {r.estado === "apartado" && (
            <div className="form form--inline">
              <label className="field"><span className="field__label">Fecha límite para pagar el resto</span><input type="date" value={diaVence} disabled={plazo.isPending} onChange={e => { if (e.target.value) plazo.mutate({ reservaId: r.id, dia: e.target.value }); }} /></label>
              {!r.venceEn && <button type="button" className="pa-accion" disabled={plazo.isPending} onClick={() => plazo.mutate({ reservaId: r.id, dia: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date(Date.now() + DIAS_SALDO * 86_400_000)) })}>Darle {DIAS_SALDO} días desde hoy</button>}
              {r.venceEn && <button type="button" className="pa-accion" disabled={plazo.isPending} onClick={() => plazo.mutate({ reservaId: r.id, dia: null })}>Quitar la fecha</button>}
            </div>
          )}
          <Contacto r={r} />
          {editando && <EditarContacto r={r} alTerminar={() => { setEditando(false); alCambiar(); }} />}
          <div className="ped__otras">
            {debe > 0 && r.enlaceSaldo && <button type="button" className="pa-accion" onClick={() => { void navigator.clipboard.writeText(r.enlaceSaldo!).then(() => toast.success("Enlace copiado"), () => toast.error("No se pudo copiar")); }}>Copiar su enlace de pago</button>}
            <button type="button" className="pa-accion" onClick={() => setEditando(v => !v)}>{editando ? "Cerrar edición" : "Editar datos"}</button>
            <Confirmar texto="Anular la reserva" pregunta={`¿Anular? La mesa ${r.numero} vuelve a estar libre; lo ya pagado queda registrado.`} si="Sí, anular" disabled={anular.isPending} onSi={() => anular.mutate({ reservaId: r.id })} />
          </div>
        </div>
      )}
    </li>
  );
}

/** Con ese correo la tienda recibe sus avisos y su acceso a la boletería */
function EditarContacto({ r, alTerminar }: { r: Reserva; alTerminar: () => void }) {
  const [d, setD] = useState({ negocio: r.negocio, contacto: r.contacto, email: r.email, whatsapp: r.whatsapp });
  const guardar = trpc.stands.editarContacto.useMutation({ onSuccess: () => { toast.success("Datos guardados"); alTerminar(); }, onError: e => toast.error(e.message.startsWith("[") ? "Revisa los datos: el correo no es válido o falta un nombre" : e.message) });
  const campo = (k: keyof typeof d, texto: string, tipo = "text") => <label className="field"><span className="field__label">{texto}</span><input type={tipo} required={k !== "whatsapp"} value={d[k]} onChange={e => setD({ ...d, [k]: e.target.value })} /></label>;
  return (
    <form className="form form--inline" onSubmit={e => { e.preventDefault(); guardar.mutate({ reservaId: r.id, ...d }); }}>
      {campo("negocio", "Tienda")}{campo("contacto", "Contacto")}{campo("email", "Correo", "email")}{campo("whatsapp", "WhatsApp", "tel")}
      <button className="btn btn--small" type="submit" disabled={guardar.isPending}>Guardar datos</button>
    </form>
  );
}

/** Qué se vende por la web y qué por WhatsApp, y el número al que escriben las tiendas */
function WhatsappCashea({ numero, casheaActivo }: { numero: string; casheaActivo: boolean }) {
  const utils = trpc.useUtils();
  const [v, setV] = useState(numero ? `+${numero}` : "");
  const guardar = trpc.stands.guardarWhatsapp.useMutation({
    onSuccess: r => { toast.success(r.numero ? "Guardado: la web ya ofrece pagar con Cashea por WhatsApp" : "Guardado: la web ya no ofrece Cashea"); setV(r.numero ? `+${r.numero}` : ""); void utils.stands.invalidate(); },
    onError: e => toast.error(e.message, { duration: 8000 }),
  });
  return (
    <div className="sta__ajuste">
      <h3 className="ped__sub">Cómo se venden los stands</h3>
      <dl className="sta__canales">
        <div><dt>Por la web</dt><dd>Pago completo, o 50% ahora y el resto en {DIAS_SALDO} días. Lo reportan solos y tú lo apruebas.</dd></div>
        <div><dt>Por WhatsApp</dt><dd>{casheaActivo ? "Cashea está conectado a la web: la tienda paga desde la página." : numero ? "Cashea. La tienda te escribe, le envías su enlace y marcas cuando pagó." : "Cashea está apagado: escribe tu número para que la web lo ofrezca."}</dd></div>
      </dl>
      <form className="form form--inline" onSubmit={e => { e.preventDefault(); guardar.mutate({ numero: v }); }}>
        <label className="field"><span className="field__label">WhatsApp que recibe a las tiendas de Cashea</span><input value={v} onChange={e => setV(e.target.value)} type="tel" placeholder="+58 414 1234567" maxLength={40} /></label>
        <button className="btn btn--small" type="submit" disabled={guardar.isPending}>Guardar</button>
      </form>
    </div>
  );
}

/** Órdenes hechas con el botón de Cashea de la web (solo si esa conexión está activa) */
function OrdenesCashea({ ordenes, alCambiar }: { ordenes: OrdenCashea[]; alCambiar: () => void }) {
  const [abierto, setAbierto] = useState<number | null>(null);
  const [inicial, setInicial] = useState("");
  const alFallar = (e: { message: string }) => { toast.error(e.message, { duration: 8000 }); alCambiar(); };
  const confirmar = trpc.stands.casheaConfirmar.useMutation({ onSuccess: x => { toast.success(x.completo ? "Orden cerrada: el stand quedó pagado" : "La orden vuelve a quedar por confirmar"); setAbierto(null); alCambiar(); }, onError: alFallar });
  const cancelar = trpc.stands.casheaCancelar.useMutation({ onSuccess: () => { toast.success("Orden cancelada en Cashea"); setAbierto(null); alCambiar(); }, onError: alFallar });
  return (
    <ul className="ped">
      {ordenes.map(o => {
        const esta = abierto === o.id, porHacer = o.estado === "por_confirmar" || o.estado === "error", sinInicial = porHacer && o.pagado <= 0, monto = aMonto(inicial);
        return (
          <li key={o.id} className={esta ? "is-open" : undefined}>
            <button type="button" className="ped__fila" aria-expanded={esta} onClick={() => { setAbierto(esta ? null : o.id); setInicial(o.pagado.toFixed(2)); }}>
              <span className="ped__quien"><strong>{o.negocio}</strong><span className="rows__side">{dinero(o.total)}</span></span>
              <span className="ped__pie-fila"><small>Stand {o.numero} · orden {o.orderId ?? "sin número"} · {fecha(o.creadoEn)}</small><span className="ped__insignias"><Badge tone={sinAnotar(o) ? "hot" : o.estado === "confirmada" ? "ok" : o.estado === "cancelada" ? "off" : sinInicial ? "warn" : "hot"}>{sinAnotar(o) ? "Falta anotar el pago" : o.estado === "confirmando" ? "Sin respuesta de Cashea" : o.estado === "cancelando" ? "Cancelación a medias" : o.estado === "confirmada" ? "Confirmada" : o.estado === "cancelada" ? "Cancelada" : o.estado === "error" ? "Cashea la rechazó" : sinInicial ? "Falta la inicial" : "Por confirmar"}</Badge></span></span>
            </button>
            {esta && (
              <div className="ped__ficha">
                <div className="ped__paso">
                  <h3>{porHacer ? "Revisa la orden en tu portal de Cashea" : "Orden de Cashea"}</h3>
                  <p>Orden <strong>{o.orderId}</strong>, cédula {o.cedula}. El stand con Cashea cuesta {dinero(o.total)} ({dinero(o.precio)} más 8 %). La tienda ha pagado {dinero(o.pagado)}{o.estado === "confirmada" ? <> y se confirmó una inicial de {dinero(o.inicial)}</> : null}.</p>
                  {o.estado === "error" && o.detalle && <p className="notice" role="alert">{o.detalle}</p>}
                  {o.estado === "confirmada" && o.detalle && <p className="notice" role="alert">{o.detalle}</p>}
                  {sinAnotar(o) && (
                    <>
                      <p className="notice">Cashea ya aceptó esta orden, pero falta anotar el pago del stand. Terminarla no vuelve a llamar a Cashea.</p>
                      <button className="btn btn--small" type="button" disabled={confirmar.isPending} onClick={() => confirmar.mutate({ id: o.id })}>{confirmar.isPending ? "Terminando…" : "Terminar"}</button>
                    </>
                  )}
                  {o.estado === "confirmando" && (
                    <>
                      <p className="notice">No sabemos si Cashea recibió la confirmación. Busca la orden en tu portal de Cashea: ¿aparece con la inicial pagada?</p>
                      <div className="eq-acciones">
                        <Confirmar texto="Sí, aparece pagada" pregunta="¿La viste pagada en el portal de Cashea? El stand quedará pagado por completo." si="Sí, la vi" disabled={confirmar.isPending} onSi={() => confirmar.mutate({ id: o.id, enCashea: true })} />
                        <Confirmar texto="No aparece" pregunta="¿Seguro que no aparece pagada? La orden vuelve a quedar por confirmar." si="Seguro" disabled={confirmar.isPending} onSi={() => confirmar.mutate({ id: o.id, enCashea: false })} />
                      </div>
                    </>
                  )}
                  {o.estado === "cancelando" && <button className="btn btn--small" type="button" disabled={cancelar.isPending} onClick={() => cancelar.mutate({ id: o.id })}>{cancelar.isPending ? "Cancelando…" : "Terminar de cancelar"}</button>}
                  {sinInicial && <p className="notice">La tienda todavía no tiene la inicial pagada. Cuando la reporte, apruébala y vuelve aquí a confirmar la orden.</p>}
                  {porHacer && (
                    <>
                      <p className="pa-tenue">Antes de confirmar, comprueba en Cashea que el total sea {dinero(o.total)} y cuánta inicial pide. Al confirmar le avisas a Cashea que la inicial ya está pagada y el stand queda pagado por completo.</p>
                      <form className="form form--inline" onSubmit={(e: FormEvent) => { e.preventDefault(); if (!monto) { toast.error("Escribe la inicial"); return; } confirmar.mutate({ id: o.id, inicial: monto }); }}>
                        <label className="field"><span className="field__label">Inicial que se confirma (USD)</span><input value={inicial} onChange={e => setInicial(e.target.value)} inputMode="decimal" /></label>
                        <button className="btn btn--small" type="submit" disabled={confirmar.isPending || cancelar.isPending || sinInicial}>{confirmar.isPending ? "Confirmando…" : "Confirmar en Cashea"}</button>
                      </form>
                      <div className="ped__otras"><Confirmar texto="Cancelar la orden" pregunta={`¿Cancelar la orden ${o.orderId} en Cashea? La tienda podrá empezar de nuevo.`} si="Sí, cancelar" disabled={cancelar.isPending || confirmar.isPending} onSi={() => cancelar.mutate({ id: o.id })} /></div>
                    </>
                  )}
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Mesas({ mesas, alCambiar }: { mesas: Mesa[]; alCambiar: () => void }) {
  const bloquear = trpc.stands.bloquear.useMutation({ onSuccess: alCambiar, onError: e => toast.error(e.message) });
  return (
    <div className="fes__mesas">
      <p className="pa-tenue">Una mesa bloqueada no se ofrece en la página de venta. Solo se pueden bloquear las que están libres.</p>
      {Object.keys(TIPO).map(t => (
        <div key={t}>
          <h3 className="ped__sub">{TIPO[t]} · {dinero(PRECIO[t])}</h3>
          <ul className="fes__lista">
            {mesas.filter(m => m.tipo === t).map(m => (
              <li key={m.id}>
                <strong>{m.numero}</strong>
                <Badge tone={m.estado === "pagado" ? "ok" : m.estado === "apartado" ? "warn" : m.estado === "bloqueado" ? "off" : "plain"}>{m.estado === "libre" ? "Libre" : m.estado === "pagado" ? "Pagada" : m.estado === "apartado" ? "Apartada" : "Bloqueada"}</Badge>
                {(m.estado === "libre" || m.estado === "bloqueado") && <button type="button" className="pa-accion" disabled={bloquear.isPending} onClick={() => bloquear.mutate({ standId: m.id, bloquear: m.estado === "libre" })}>{m.estado === "libre" ? "Bloquear" : "Poner a la venta"}</button>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Dónde va cada mesa en el plano del recinto. Las mesas ubicadas son las que
 * el comprador puede elegir tocando el plano en la página de venta.
 */
function Plano({ mesas, alCambiar }: { mesas: Mesa[]; alCambiar: () => void }) {
  const [tipo, setTipo] = useState("mercader");
  const [elegida, setElegida] = useState<number | null>(null);
  const alFallar = (e: { message: string }) => toast.error(e.message);
  const ubicar = trpc.stands.ubicar.useMutation({ onSuccess: alCambiar, onError: alFallar });
  const bloquear = trpc.stands.bloquear.useMutation({ onSuccess: alCambiar, onError: alFallar });
  const enPlano: MesaPlano[] = mesas.map(m => ({ id: m.id, numero: m.numero, tipo: m.tipo, x: m.x, y: m.y, libre: m.estado === "libre" }));
  const sel = mesas.find(m => m.id === elegida);
  const deTipo = mesas.filter(m => m.tipo === tipo);
  const siguiente = (desde: number) => deTipo.find(m => m.id !== desde && m.x === null)?.id ?? null;
  return (
    <div className="fes__mesas">
      <p className="pa-tenue">Elige una mesa y toca en el plano el lugar donde va. Al ubicarla pasa sola a la siguiente sin ubicar. Tocar una mesa ya puesta en el plano la selecciona para moverla.</p>
      <div className="tabs" role="tablist" aria-label="Tipo de mesa">
        {Object.keys(TIPO).map(t => <button key={t} type="button" role="tab" aria-selected={tipo === t} className={tipo === t ? "is-active" : undefined} onClick={() => { setTipo(t); setElegida(null); }}>{TIPO[t]}<span className="tabs__n">{mesas.filter(m => m.tipo === t && m.x !== null).length} de {mesas.filter(m => m.tipo === t).length}</span></button>)}
      </div>
      <div className="fes__fichas" role="group" aria-label="Mesas de este tipo">
        {deTipo.map(m => <button key={m.id} type="button" aria-pressed={elegida === m.id} className={`fes__ficha${elegida === m.id ? " is-on" : ""}${m.x !== null ? " is-puesta" : ""}`} onClick={() => setElegida(elegida === m.id ? null : m.id)}>{m.numero}</button>)}
      </div>
      {sel ? (
        <div className="ped__paso">
          <h3>Ubicando la mesa {sel.numero}</h3>
          <p>{sel.x !== null ? "Ya está en el plano: toca otro punto para moverla." : "Toca en el plano el lugar donde va."}</p>
          <div className="eq-acciones">
            {sel.x !== null && <button type="button" className="pa-accion" disabled={ubicar.isPending} onClick={() => ubicar.mutate({ standId: sel.id, x: null, y: null })}>Quitarla del plano</button>}
            {(sel.estado === "libre" || sel.estado === "bloqueado") && <button type="button" className="pa-accion" disabled={bloquear.isPending} onClick={() => bloquear.mutate({ standId: sel.id, bloquear: sel.estado === "libre" })}>{sel.estado === "bloqueado" ? "Poner a la venta" : "Bloquear (no se vende)"}</button>}
          </div>
        </div>
      ) : <p className="notice notice--info">Elige una mesa de la lista para ubicarla.</p>}
      <div className="fes__plano">
        <MapaStands mesas={enPlano} seleccionada={elegida} modoAdmin onElegir={m => { setTipo(m.tipo); setElegida(m.id); }}
          onTocarPlano={(x, y) => { if (!sel) { toast.message("Primero elige una mesa de la lista"); return; } ubicar.mutate({ standId: sel.id, x, y }); setElegida(siguiente(sel.id)); }} />
      </div>
    </div>
  );
}

/** Para quien ya pagó (en efectivo, por ejemplo): se registra y la mesa queda tomada al momento */
function VentaDirecta({ mesas, alTerminar }: { mesas: Mesa[]; alTerminar: () => void }) {
  const [f, setF] = useState({ standId: "", negocio: "", contacto: "", whatsapp: "", email: "", monto: "", metodo: "efectivo", referencia: "" });
  const venta = trpc.stands.ventaDirecta.useMutation({ onSuccess: r => { toast.success(r.completo ? "Venta registrada: stand pagado" : "Venta registrada: stand apartado, con saldo pendiente"); alTerminar(); }, onError: e => toast.error(e.message) });
  const mesa = mesas.find(m => String(m.id) === f.standId);
  const precio = mesa ? PRECIO[mesa.tipo] ?? 0 : 0;
  const monto = aMonto(f.monto);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!mesa || f.negocio.trim().length < 2 || f.contacto.trim().length < 2 || !monto) { toast.error("Elige la mesa y escribe la tienda, el contacto y el monto"); return; }
    venta.mutate({ standId: mesa.id, negocio: f.negocio.trim(), contacto: f.contacto.trim(), whatsapp: f.whatsapp.trim() || undefined, email: f.email.trim(), monto, metodo: f.metodo, referencia: f.referencia.trim() || undefined });
  };
  return (
    <form className="form tie__nuevo" onSubmit={enviar}>
      <p className="pa-tenue">Para una venta que ya cobraste, en efectivo o por otra vía. La mesa queda tomada al momento.</p>
      <div className="form form--inline">
        <label className="field"><span className="field__label">Mesa libre</span>
          <select value={f.standId} onChange={e => { const m = mesas.find(x => String(x.id) === e.target.value); setF({ ...f, standId: e.target.value, monto: m ? String(PRECIO[m.tipo] ?? "") : f.monto }); }} required>
            <option value="">Elegir…</option>
            {Object.keys(TIPO).map(t => <optgroup key={t} label={`${TIPO[t]} · $${PRECIO[t]}`}>{mesas.filter(m => m.tipo === t && m.estado === "libre").map(m => <option key={m.id} value={m.id}>{m.numero}</option>)}</optgroup>)}
          </select></label>
        <label className="field"><span className="field__label">Tienda o marca</span><input value={f.negocio} onChange={e => setF({ ...f, negocio: e.target.value })} required /></label>
        <label className="field"><span className="field__label">Persona de contacto</span><input value={f.contacto} onChange={e => setF({ ...f, contacto: e.target.value })} required /></label>
        <label className="field"><span className="field__label">WhatsApp</span><input value={f.whatsapp} onChange={e => setF({ ...f, whatsapp: e.target.value })} inputMode="tel" /></label>
        <label className="field"><span className="field__label">Correo</span><input value={f.email} onChange={e => setF({ ...f, email: e.target.value })} type="email" placeholder="Le llega la confirmación" /></label>
        <label className="field"><span className="field__label">Monto recibido (USD)</span><input value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} inputMode="decimal" required /></label>
        <label className="field"><span className="field__label">Cómo pagó</span><select value={f.metodo} onChange={e => setF({ ...f, metodo: e.target.value })}>{Object.entries(METODO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field"><span className="field__label">{f.metodo === "efectivo" ? "Quién lo recibió" : "Referencia"}</span><input value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} placeholder="Opcional" maxLength={120} /></label>
      </div>
      {precio > 0 && (
        <p className="tie__acciones">
          <button type="button" className="pa-accion" onClick={() => setF({ ...f, monto: (Math.round(precio * 50) / 100).toFixed(2) })}>Poner el 50% ({dinero(precio * 0.5)})</button>
          <button type="button" className="pa-accion" onClick={() => setF({ ...f, monto: String(precio) })}>Poner todo ({dinero(precio)})</button>
          {monto && <span className="pa-tenue">{monto >= precio ? "Queda pagado." : `Queda apartado: debe ${dinero(precio - monto)}${f.metodo === "cashea" ? "" : `, con ${DIAS_SALDO} días para pagarlo`}.`}</span>}
        </p>
      )}
      <div className="eq-acciones"><button className="btn btn--small" type="submit" disabled={venta.isPending}>{venta.isPending ? "Guardando…" : "Registrar venta y tomar la mesa"}</button></div>
    </form>
  );
}
