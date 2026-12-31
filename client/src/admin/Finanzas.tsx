import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Panel, Confirmar, dinero } from "./ui";

/**
 * Tienda → Finanzas: cuánto dinero entró y cuánto falta por cobrar.
 * Verificar comprobantes y abonos se hace en Pedidos → «Por atender»: aquí
 * solo se mira el dinero, mes a mes, y se descarga para la contabilidad.
 */

type Mes = { mes: string; etiqueta: string; pedidos: number; ingresos: number; pendiente: number; kits: number; cancelados: number; promedio: number };
type Movimiento = { fecha: string | Date; concepto: string; referencia: string; cliente: string; metodo: string; importe: number; tipo: string };

const METODO: Record<string, string> = { pago_movil: "Pago Móvil", zelle: "Zelle", binance: "Binance", paypal: "PayPal", efectivo: "Efectivo", transferencia: "Transferencia", tarjeta: "Tarjeta", cashea: "Cashea" };
const metodo = (m: string) => METODO[m] ?? m;

/** CSV para la contabilidad (se abre en Excel con acentos bien) */
function descargarCsv(nombre: string, filas: Movimiento[]) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const cuerpo = filas.map(m => [new Date(m.fecha).toLocaleDateString("es-VE"), m.concepto, m.referencia, m.cliente, metodo(m.metodo), m.importe.toFixed(2)].map(esc).join(","));
  const csv = "﻿" + ["fecha,concepto,referencia,cliente,metodo,importe_usd", ...cuerpo].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function DetalleMes({ mes, etiqueta, alCerrar }: { mes: string; etiqueta: string; alCerrar: () => void }) {
  const q = trpc.finance.movimientosMes.useQuery({ mes }, { refetchOnMount: "always" });
  const lista = ((q.data?.movimientos ?? []) as Movimiento[]);
  return (
    <Panel title={`Movimientos de ${etiqueta}`} lead="Cada venta pagada y cada abono verificado, con su fecha." action={<button type="button" className="pa-accion" onClick={alCerrar}>Cerrar</button>}>
      {q.isLoading ? <p className="empty">Cargando…</p> : lista.length === 0 ? <p className="empty">No entró dinero este mes.</p> : (
        <>
          <dl className="stats stats--wide">
            <div><dt>Entró</dt><dd>{dinero(q.data?.total)}</dd></div>
            <div><dt>Movimientos</dt><dd>{q.data?.cantidad}</dd></div>
          </dl>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => descargarCsv(`movimientos-${mes}.csv`, lista)}>Descargar CSV</button>
          <ul className="rows fin-movs">
            {lista.map((m, i) => (
              <li key={`${m.referencia}-${i}`} className="fin-mov">
                <span className="rows__main"><strong>{m.cliente || "—"}</strong><small>{new Date(m.fecha).toLocaleDateString("es-VE", { day: "numeric", month: "short" })} · {m.concepto} · {metodo(m.metodo)}{m.referencia ? ` · ${m.referencia}` : ""}</small></span>
                <strong className="fin-mov__monto">{dinero(m.importe)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

export function Finanzas({ verPedidos }: { verPedidos: () => void }) {
  const utils = trpc.useUtils();
  const resumen = trpc.finance.summary.useQuery(undefined, { refetchOnMount: "always", refetchInterval: 60_000 });
  const meses = trpc.finance.porMes.useQuery({ meses: 12 }, { refetchOnMount: "always", refetchInterval: 60_000 });
  const top = trpc.admin.metrics.useQuery();
  const [abierto, setAbierto] = useState<Mes | null>(null);
  const r = resumen.data;
  const lista = (meses.data ?? []) as Mes[];
  const max = Math.max(1, ...lista.map(m => m.ingresos));
  const masVendidos = ((top.data?.topProducts ?? []) as { productName: string; totalSold: number }[]).slice(0, 5);

  return (
    <>
      <Panel title="Pagos y finanzas" lead="El dinero de la tienda: lo cobrado y lo que falta. Un pago cuenta como cobrado cuando lo apruebas en Pedidos.">
        {resumen.isLoading ? <p className="empty">Cargando…</p> : (
          <dl className="stats stats--wide fin-resumen">
            <div><dt>Cobrado</dt><dd className="fin-verde">{dinero(r?.cobrado)}</dd><small>Pagos confirmados, abonos incluidos</small></div>
            <div><dt>Por verificar</dt><dd className="fin-oro">{dinero(r?.porVerificar)}</dd><small>{r?.cantidadPorVerificar ?? 0} con comprobante · <button type="button" className="pa-accion" onClick={verPedidos}>Revisar en Pedidos</button></small></div>
            <div><dt>Por cobrar</dt><dd>{dinero(r?.pendiente)}</dd><small>Pedidos sin pagar y saldos de abonos{r?.sinEstado ? ` · ${r.sinEstado} por conciliar, fuera de estas sumas` : ""}</small></div>
            <div><dt>En abonos parciales</dt><dd>{dinero(r?.parcial)}</dd><small>Ya incluido en cobrado</small></div>
          </dl>
        )}
      </Panel>


      <Panel title="Ventas por mes" lead="Los últimos 12 meses, sin kits de cosplayer ni cancelados. Toca un mes para ver sus movimientos.">
        {meses.isLoading ? <p className="empty">Cargando…</p> : lista.length === 0 ? <p className="empty">Todavía no hay ventas.</p> : (
          <ul className="rows fin-meses">
            {lista.map(m => (
              <li key={m.mes}>
                <button type="button" className="rows__open" aria-expanded={abierto?.mes === m.mes} onClick={() => setAbierto(abierto?.mes === m.mes ? null : m)}>
                  <span className="rows__main">
                    <strong className="fin-mes">{m.etiqueta}</strong>
                    <small>{m.pedidos} {m.pedidos === 1 ? "pedido" : "pedidos"}{m.pendiente > 0 ? ` · ${dinero(m.pendiente)} por cobrar` : ""}{m.kits ? ` · ${m.kits} kits` : ""}</small>
                    <span className="fin-barra" aria-hidden><span style={{ width: `${Math.max(2, (m.ingresos / max) * 100)}%` }} /></span>
                  </span>
                  <strong className="fin-mov__monto">{dinero(m.ingresos)}</strong>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {masVendidos.length > 0 && (
        <Panel title="Lo más vendido" lead="Los productos con más unidades vendidas.">
          <ol className="pa-top">{masVendidos.map(p => <li key={p.productName}><span>{p.productName}</span><strong>{Number(p.totalSold)}</strong></li>)}</ol>
        </Panel>
      )}
      {abierto && <DetalleMes key={abierto.mes} mes={abierto.mes} etiqueta={abierto.etiqueta} alCerrar={() => setAbierto(null)} />}
    </>
  );
}


/** Comisiones de referido sin acreditar: del Guild, aunque salgan de ventas de la tienda */
type Comision = { orderNumber: string; cliente: string; comision: number; cosplayer: string | null; motivo: string | null; codigo: string | null; retenida?: boolean };

export function ComisionesGuild() {
  const utils = trpc.useUtils();
  const comisiones = trpc.comisiones.revisar.useQuery(undefined, { refetchOnMount: "always", refetchInterval: 60_000 });
  const listo = () => { void utils.comisiones.revisar.invalidate(); void utils.cosplay.invalidate(); };
  const pagar = trpc.comisiones.pagar.useMutation({
    onSuccess: r => {
      listo();
      const no = r.noPagadas ?? [];
      if (r.pagadas > 0) toast.success(r.pagadas === 1 ? "1 comisión acreditada al saldo del cosplayer" : `${r.pagadas} comisiones acreditadas a los cosplayers`);
      if (no.length) toast.error(no.length === 1 ? `${no[0].orderNumber}: ${no[0].motivo}` : `${no.length} no se pudieron acreditar. El motivo está en cada una.`, { duration: 9000 });
      if (r.pagadas === 0 && !no.length) toast.success("No había comisiones por acreditar");
    },
    onError: e => toast.error(e.message),
  });
  const descartar = trpc.comisiones.descartar.useMutation({
    onSuccess: () => { toast.success("Quitada de la lista: esa comisión no se pagará"); listo(); },
    onError: e => { toast.error(e.message); listo(); },
  });
  const pend = (comisiones.data?.pendientes ?? []) as Comision[];
  const pagables = pend.filter(c => !c.motivo);
  if (comisiones.isLoading) return <Panel title="Comisiones"><p className="empty">Cargando…</p></Panel>;
  if (comisiones.data?.cerrado && pend.length === 0) return <Panel title="Comisiones"><p className="notice notice--info">Los cobros y las comisiones están en mantenimiento. No se acredita ninguna hasta que se abran.</p></Panel>;
  if (pend.length === 0) return <Panel title="Comisiones" lead="Las comisiones de referido se acreditan solas cuando un pedido con código de cosplayer queda pagado."><p className="empty">Todas las comisiones están acreditadas.</p></Panel>;
  return (
    <Panel title={`Comisiones sin acreditar (${pend.length})`} lead={pagables.length
      ? `Pedidos pagados con código de un cosplayer cuya comisión todavía no se le sumó al saldo. Por acreditar: ${dinero(comisiones.data?.total)}.`
      : "Estos pedidos tienen código de cosplayer pero su comisión no se acredita ahora. Abajo está el motivo de cada uno."}>
      <ul className="rows">
        {pend.map(c => (
          <li key={c.orderNumber} className="fin-mov">
            <span className="rows__main">
              <strong>{c.orderNumber}</strong>
              <small>Compró {c.cliente}{c.cosplayer ? ` · código de ${c.cosplayer}` : ""}</small>
              {c.motivo && <small className="com-motivo">{c.retenida ? "" : "No se paga: "}{c.motivo}</small>}
              {c.motivo && !c.retenida && <span className="com-quitar"><Confirmar texto="Quitar de la lista" pregunta="¿Quitarla? Esta comisión no se pagará, tampoco si el pedido se reabre." si="Sí, quitar" disabled={descartar.isPending} onSi={() => descartar.mutate({ orderNumber: c.orderNumber, codigo: c.codigo ?? "" })} /></span>}
            </span>
            <strong className="fin-mov__monto">{dinero(c.comision)}</strong>
          </li>
        ))}
      </ul>
      {comisiones.data?.cerrado && <p className="notice notice--info">Los cobros están en mantenimiento: por ahora solo se pueden consultar.</p>}
      {pagables.length > 0 && !comisiones.data?.cerrado && (
        <button type="button" className="btn" disabled={pagar.isPending} onClick={() => { if (window.confirm(`¿Acreditar ${pagables.length === 1 ? "1 comisión" : `${pagables.length} comisiones`} por ${dinero(comisiones.data?.total)} a los cosplayers?`)) pagar.mutate(); }}>
          {pagar.isPending ? "Acreditando…" : pagables.length === 1 ? "Acreditar la comisión" : `Acreditar ${pagables.length} comisiones`}
        </button>
      )}
    </Panel>
  );
}
