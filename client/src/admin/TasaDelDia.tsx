import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Panel } from "./ui";

/** Hoy en Caracas, AAAA-MM-DD */
export const hoyCaracas = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);

/** La tasa en bolívares con la que se cobran Pago Móvil y transferencias: se cambia aquí todos los días */
export default function TasaDelDia() {
  const utils = trpc.useUtils();
  const { data: ajustes } = trpc.settings.getAll.useQuery();
  const actual = parseFloat(ajustes?.["bs_rate"] ?? "");
  const cuando = ajustes?.["bs_rate_updated"] ? new Date(ajustes["bs_rate_updated"]) : null;
  const deHoy = cuando ? new Date(cuando.getTime() - 4 * 3600_000).toISOString().slice(0, 10) === hoyCaracas() : false;
  const [valor, setValor] = useState("");
  const guardar = trpc.settings.upsert.useMutation();
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const n = parseFloat(valor.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { toast.error("Escribe la tasa: por ejemplo 245,80"); return; }
    if (Number.isFinite(actual) && actual > 0 && (n > actual * 1.5 || n < actual * 0.5) && !window.confirm(`La tasa cambia mucho: de Bs ${actual.toLocaleString("es-VE")} a Bs ${n.toLocaleString("es-VE")}. ¿Es correcta?`)) return;
    try {
      await guardar.mutateAsync({ key: "bs_rate", value: String(n) });
      await guardar.mutateAsync({ key: "bs_rate_updated", value: new Date().toISOString() });
      void utils.settings.getAll.invalidate(); setValor("");
      toast.success(`Tasa del día: Bs ${n.toLocaleString("es-VE", { minimumFractionDigits: 2 })} por dólar`);
    } catch (err: any) { toast.error(err?.message ?? "No se pudo guardar"); }
  };
  return (
    <Panel title="Tasa del día" lead="Con esta tasa se calculan los precios en bolívares de Pago Móvil y transferencias.">
      <div className="pa-tasa">
        <p className="pa-tasa__valor">{Number.isFinite(actual) && actual > 0 ? <>Bs {actual.toLocaleString("es-VE", { minimumFractionDigits: 2 })} <small>por dólar</small></> : <small>Sin tasa</small>}</p>
        <p className={deHoy ? "pa-tenue" : "pa-aviso-oro"}>{cuando ? `${deHoy ? "Actualizada hoy" : "No se ha actualizado hoy"} · ${cuando.toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" })}` : "Nunca se ha guardado"}</p>
      </div>
      <form className="form form--inline" onSubmit={enviar}>
        <label className="field"><span className="field__label">Nueva tasa (Bs por dólar)</span>
          <input value={valor} onChange={e => setValor(e.target.value)} inputMode="decimal" placeholder={Number.isFinite(actual) ? String(actual).replace(".", ",") : "245,80"} /></label>
        <button className="btn" type="submit" disabled={guardar.isPending || !valor.trim()}>{guardar.isPending ? "Guardando…" : "Guardar tasa"}</button>
      </form>
    </Panel>
  );
}

