import { useCallback, useState } from "react";
import { PAYMENT_METHOD_LABELS } from "@shared/payment";
import { dinero } from "./ui";

/**
 * La clave de un cobro. Es la misma mientras se reintenta —aunque la respuesta no haya
 * llegado, se cierre la ficha o se recargue la página— y cambia solo cuando el servidor
 * contestó: así, enviarlo dos veces no cobra dos veces, y un cobro nuevo sí es otro.
 */
export function useClaveDeCobro(ambito: string) {
  const donde = `cobro:${ambito}`;
  const nueva = useCallback(() => {
    const c = crypto.randomUUID();
    try { sessionStorage.setItem(donde, c); } catch { /* sin almacenamiento vale mientras la ficha esté abierta */ }
    return c;
  }, [donde]);
  const [clave, setClave] = useState(() => { try { return sessionStorage.getItem(donde) ?? nueva(); } catch { return nueva(); } });
  return { clave, renovar: () => setClave(nueva()) };
}

/** Por qué el servidor no hizo el cobro (server/errores.ts) */
export const motivoDe = (e: unknown) => (e as { data?: { motivo?: string } | null })?.data?.motivo;

type Conflicto = { huella: string; coincidencias: { pedido: string; monto: number; metodo: string | null; por: string }[] };
export type Resolver = { huella: string; motivo: "dos_pagos_verificados" | "archivo_equivocado" };
const MOTIVOS: [Resolver["motivo"], string][] = [
  ["dos_pagos_verificados", "Son dos pagos distintos y vi los dos en el banco"],
  ["archivo_equivocado", "Subió el comprobante de otro pago, pero este lo vi en el banco"],
];

/** El servidor vio otro cobro con la misma referencia o comprobante: decide una persona, y queda anotado quién y por qué */
export type Parecido = { texto: string; conflicto: Conflicto; seguir: (r: Resolver) => void } | null;
export const parecidoDe = (e: { message: string }, seguir: (r: Resolver) => void): Parecido => {
  const c = (e as { data?: { conflicto?: Conflicto } | null }).data?.conflicto;
  return motivoDe(e) === "parecido" && c ? { texto: e.message, conflicto: c, seguir } : null;
};
export function AvisoParecido({ aviso, alCerrar }: { aviso: Parecido; alCerrar: () => void }) {
  const [motivo, setMotivo] = useState<Resolver["motivo"] | "">("");
  if (!aviso) return null;
  const { coincidencias: lista, huella } = aviso.conflicto;
  return (
    <div className="notice" role="alert">
      <p>{aviso.texto}.</p>
      <ul className="rows">
        {lista.slice(0, 8).map((x, i) => <li key={i}><span className="rows__main"><strong>{x.pedido || "Pedido eliminado"}</strong><small>{dinero(x.monto)}{x.metodo ? ` · ${PAYMENT_METHOD_LABELS[x.metodo] ?? x.metodo}` : ""} · {x.por === "ambos" ? "misma referencia y mismo archivo" : x.por === "comprobante" ? "mismo archivo" : "misma referencia"}</small></span></li>)}
      </ul>
      {lista.length > 8 && <p>Y {lista.length - 8} más.</p>}
      <p>¿Es un solo pago para varios pedidos? No lo sumes: queda retenido y necesita conciliarse aparte. Para sumarlo, este pago tiene que verse por separado en el banco.</p>
      <label className="field"><span className="field__label">Si es correcto sumarlo, di por qué. Queda anotado a tu nombre</span>
        <select value={motivo} onChange={e => setMotivo(e.target.value as Resolver["motivo"])}><option value="">Elegir…</option>{MOTIVOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <div className="eq-acciones">
        <button type="button" className="btn btn--small" disabled={!motivo} onClick={() => { if (!motivo) return; setMotivo(""); alCerrar(); aviso.seguir({ huella, motivo }); }}>Sumar este pago</button>
        <button type="button" className="pa-accion" onClick={() => { setMotivo(""); alCerrar(); }}>No, es el mismo pago</button>
      </div>
    </div>
  );
}
