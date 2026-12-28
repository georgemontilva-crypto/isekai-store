import { trpc } from "@/lib/trpc";

/** Prueba de solo lectura con la clave de Binance. No enseña pagos y no enciende nada: eso se hace en Railway */
export default function ConexionBinance() {
  const estado = trpc.stands.estadoBinance.useQuery();
  const probar = trpc.stands.probarBinance.useMutation();
  const e = estado.data, r = probar.data;
  return (
    <details className="sta__ajuste">
      <summary>Conexión con Binance</summary>
      {estado.isError ? <p className="notice">No se pudo leer el estado. Recarga la página.</p> : !e ? <p className="pa-tenue">Cargando…</p> : (
        <>
          <p>{e.automatica && e.claves ? "La aprobación automática está encendida: un pago que Binance confirma se aprueba solo." : "La aprobación automática está apagada: cada pago de Binance lo revisas tú."}</p>
          <dl className="sta__canales">
            <div><dt>Clave</dt><dd>{e.claves ? "Puesta en Railway" : "Falta en Railway (BINANCE_API_KEY y BINANCE_API_SECRET)"}</dd></div>
            <div><dt>Aprobación automática</dt><dd>{e.automatica ? "Encendida" : "Apagada (BINANCE_AUTO_APPROVAL_ENABLED)"}</dd></div>
          </dl>
          <div className="eq-acciones"><button type="button" className="pa-accion" disabled={!e.claves || probar.isPending} onClick={() => probar.mutate()}>{probar.isPending ? "Probando…" : "Probar conexión"}</button></div>
          <p className="pa-tenue">Solo comprueba que se puede leer. No aprueba ni mueve nada.</p>
          {probar.isError && <p className="notice" role="alert">{probar.error.message}</p>}
          {r && <p className={`notice${r.ok ? " notice--info" : ""}`} role="status">{r.ok ? "Funciona. " : "No funciona. "}{r.mensaje} <small>({r.codigo})</small></p>}
        </>
      )}
    </details>
  );
}
