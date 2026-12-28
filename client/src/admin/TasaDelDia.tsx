import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Panel } from "./ui";

/** Hoy en Caracas, AAAA-MM-DD */
export const hoyCaracas = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);

/**
 * La tasa en bolívares con la que se cobran Pago Móvil y transferencias.
 * Por defecto se toma sola de Binance P2P cada 30 minutos (bs_rate_auto); con
 * la automática apagada se escribe a mano. Si Binance falla, se conserva la
 * última tasa válida.
 */
export default function TasaDelDia() {
  const utils = trpc.useUtils();
  const { data: ajustes } = trpc.settings.getAdmin.useQuery(undefined, { refetchOnMount: "always", refetchInterval: 5 * 60_000 });
  const actual = parseFloat(ajustes?.["bs_rate"] ?? "");
  const cuando = ajustes?.["bs_rate_updated"] ? new Date(ajustes["bs_rate_updated"]) : null;
  // El interruptor cambia al instante; el servidor confirma después
  const [autoLocal, setAutoLocal] = useState<boolean | null>(null);
  const auto = autoLocal ?? ajustes?.["bs_rate_auto"] !== "false";
  const fuente = ajustes?.["bs_rate_source"];
  const ajusteGuardado = ajustes?.["bs_rate_margin"] ?? "";
  const deHoy = cuando ? new Date(cuando.getTime() - 4 * 3600_000).toISOString().slice(0, 10) === hoyCaracas() : false;
  // Con la automática, más de 2 horas sin actualizar quiere decir que Binance no está respondiendo
  const atrasada = !cuando || (auto ? Date.now() - cuando.getTime() > 2 * 3600_000 : !deHoy);
  const [valor, setValor] = useState("");
  const [ajuste, setAjuste] = useState<string | null>(null);
  const guardar = trpc.settings.upsert.useMutation();
  const refrescar = () => { void utils.settings.invalidate(); };
  const ahora = trpc.tasa.actualizarAhora.useMutation({
    onSuccess: r => { refrescar(); toast.success(`Tasa actualizada desde Binance: Bs ${r.tasa?.toLocaleString("es-VE", { minimumFractionDigits: 2 })}`); },
    onError: e => toast.error(e.message),
  });

  const cambiarModo = async (encender: boolean) => {
    setAutoLocal(encender);
    try { await guardar.mutateAsync({ key: "bs_rate_auto", value: encender ? "true" : "false" }); await utils.settings.invalidate(); setAutoLocal(null); toast.success(encender ? "Tasa automática encendida" : "Tasa automática apagada: escríbela a mano"); if (encender) ahora.mutate(); }
    catch (err: any) { setAutoLocal(null); toast.error(err?.message ?? "No se pudo cambiar"); }
  };
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const n = parseFloat(valor.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { toast.error("Escribe la tasa: por ejemplo 245,80"); return; }
    if (Number.isFinite(actual) && actual > 0 && (n > actual * 1.5 || n < actual * 0.5) && !window.confirm(`La tasa cambia mucho: de Bs ${actual.toLocaleString("es-VE")} a Bs ${n.toLocaleString("es-VE")}. ¿Es correcta?`)) return;
    try {
      await guardar.mutateAsync({ key: "bs_rate", value: String(n) });
      await guardar.mutateAsync({ key: "bs_rate_updated", value: new Date().toISOString() });
      await guardar.mutateAsync({ key: "bs_rate_source", value: "Escrita a mano" });
      refrescar(); setValor("");
      toast.success(`Tasa del día: Bs ${n.toLocaleString("es-VE", { minimumFractionDigits: 2 })} por dólar`);
    } catch (err: any) { toast.error(err?.message ?? "No se pudo guardar"); }
  };
  const guardarAjuste = async (e: FormEvent) => {
    e.preventDefault();
    const n = parseFloat((ajuste ?? "").replace(",", ".") || "0");
    if (!Number.isFinite(n) || n < -20 || n > 20) { toast.error("El ajuste va de -20 % a 20 %"); return; }
    try { await guardar.mutateAsync({ key: "bs_rate_margin", value: n ? String(n) : "" }); setAjuste(null); toast.success(n ? `Ajuste de ${n > 0 ? "+" : ""}${n} % guardado` : "Sin ajuste"); ahora.mutate(); }
    catch (err: any) { toast.error(err?.message ?? "No se pudo guardar"); }
  };

  return (
    <Panel title="Tasa del día" lead="Con esta tasa se calculan los precios en bolívares de Pago Móvil y transferencias.">
      <div className="pa-tasa">
        <p className="pa-tasa__valor">{Number.isFinite(actual) && actual > 0 ? <>Bs {actual.toLocaleString("es-VE", { minimumFractionDigits: 2 })} <small>por dólar</small></> : <small>Sin tasa</small>}</p>
        <p className={atrasada ? "pa-aviso-oro" : "pa-tenue"}>
          {cuando ? `${atrasada ? (auto ? "Binance no responde desde" : "No se ha actualizado hoy ·") : "Actualizada"} ${cuando.toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" })}` : "Nunca se ha guardado"}
          {fuente ? ` · ${fuente}` : ""}
        </p>
      </div>
      <label className="aj-interruptor">
        <input type="checkbox" role="switch" checked={auto} disabled={guardar.isPending} onChange={e => void cambiarModo(e.target.checked)} />
        <span><strong>Automática desde Binance P2P</strong><small>Se actualiza sola cada 30 minutos. Apágala para escribirla a mano.</small></span>
      </label>
      {auto ? (
        <div className="pa-tasa__auto">
          <button type="button" className="btn btn--small" disabled={ahora.isPending} onClick={() => ahora.mutate()}>{ahora.isPending ? "Consultando Binance…" : "Actualizar ahora"}</button>
          <form className="form form--inline" onSubmit={guardarAjuste}>
            <label className="field"><span className="field__label">Ajuste sobre Binance (%)</span>
              <input value={ajuste ?? ajusteGuardado} onChange={e => setAjuste(e.target.value)} inputMode="decimal" placeholder="0" />
              <small className="field__hint">Para cuadrar con la tasa a la que compras de verdad. Ej.: -1,5</small></label>
            <button className="btn btn--ghost btn--small" type="submit" disabled={ajuste === null || guardar.isPending}>Guardar ajuste</button>
          </form>
        </div>
      ) : (
        <form className="form form--inline" onSubmit={enviar}>
          <label className="field"><span className="field__label">Nueva tasa (Bs por dólar)</span>
            <input value={valor} onChange={e => setValor(e.target.value)} inputMode="decimal" placeholder={Number.isFinite(actual) ? String(actual).replace(".", ",") : "245,80"} /></label>
          <button className="btn" type="submit" disabled={guardar.isPending || !valor.trim()}>{guardar.isPending ? "Guardando…" : "Guardar tasa"}</button>
        </form>
      )}
    </Panel>
  );
}
