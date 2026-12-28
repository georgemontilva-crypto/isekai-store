import { useRef, useState } from "react";

/**
 * El número de transacción que la persona vio en pantalla. El servidor solo aprueba un
 * pago de Binance si le llega el mismo que tiene guardado; si otra persona lo corrigió
 * mientras tanto, contesta 409 y no aprueba. La lista se refresca sola, así que el número
 * nuevo aparece sin avisar: aquí se recuerda el primero y se pide mirarlo antes de seguir.
 */
export function useNumeroVisto() {
  const vistos = useRef(new Map<number, string>());
  const [, repintar] = useState(0);
  return (id: number, numero: string) => {
    if (!vistos.current.has(id)) vistos.current.set(id, numero);
    const antes = vistos.current.get(id)!;
    return { antes, cambio: antes !== numero, revisado: () => { vistos.current.set(id, numero); repintar(n => n + 1); } };
  };
}

export function AvisoNumeroCambiado({ antes, ahora, onRevisado, className }: { antes: string; ahora: string; onRevisado: () => void; className: string }) {
  return (
    <div role="alert" className={`mt-3 rounded-xl p-3 text-[13px] ${className}`}>
      <p>El número de transacción cambió: antes <b className="break-all">{antes || "vacío"}</b>, ahora <b className="break-all">{ahora || "vacío"}</b>. Compáralo con el comprobante antes de aprobar.</p>
      <button type="button" onClick={onRevisado} className="mt-2 min-h-[40px] rounded-full border border-current px-4 py-2 font-semibold">Ya revisé el número nuevo</button>
    </div>
  );
}
