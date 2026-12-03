import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Panel, Badge, Confirmar, fecha } from "./ui";

/**
 * Sugerencias: lo que la gente escribe en el buzón de mejoras
 * (isekaiworld.co/guild/mejoras). Los envíos son anónimos: no se guarda quién
 * escribió. Los mensajes anteriores a ese cambio que sí traían nombre lo
 * siguen mostrando.
 */
type Estado = "nuevo" | "leido" | "resuelto";
type Mensaje = { id: number; categoria: string; valoracion: number | null; mensaje: string; anonimo: boolean; estado: Estado; notaInterna: string | null; createdAt: string; autorNombre: string | null };

const CATEGORIA: Record<string, string> = { experiencia: "Experiencia", actividades: "Actividades", comunicacion: "Comunicación", pagos: "Comisiones y pagos", eventos: "Eventos", otro: "Otro" };
const VISTAS: { id: Estado; texto: string; vacio: string }[] = [
  { id: "nuevo", texto: "Sin leer", vacio: "No hay sugerencias sin leer." },
  { id: "leido", texto: "Leídas", vacio: "No hay sugerencias leídas." },
  { id: "resuelto", texto: "Resueltas", vacio: "Todavía no hay sugerencias resueltas." },
];
const ENLACE = "https://www.isekaiworld.co/guild/mejoras";

/** Cuántas sugerencias hay sin leer (para las pestañas y el inicio del panel) */
export function useSugerenciasNuevas(activo: boolean) {
  const r = trpc.feedback.resumen.useQuery(undefined, { enabled: activo, refetchInterval: 60_000 });
  return r.data?.nuevos ?? 0;
}

export default function Sugerencias() {
  const utils = trpc.useUtils();
  const lista = trpc.feedback.listar.useQuery({ estado: "all" }, { refetchInterval: 60_000 });
  const resumen = trpc.feedback.resumen.useQuery(undefined, { refetchInterval: 60_000 });
  const refrescar = () => { void utils.feedback.invalidate(); };
  const alFallar = (e: { message: string }) => toast.error(e.message);
  const actualizar = trpc.feedback.actualizar.useMutation({ onSuccess: refrescar, onError: alFallar });
  const borrar = trpc.feedback.borrar.useMutation({ onSuccess: () => { toast.success("Sugerencia eliminada"); setAbierta(null); refrescar(); }, onError: alFallar });
  const [vista, setVista] = useState<Estado>("nuevo");
  const [abierta, setAbierta] = useState<number | null>(null);
  const [nota, setNota] = useState("");

  const todas = (lista.data ?? []) as unknown as Mensaje[];
  const items = todas.filter(m => m.estado === vista);
  const cuantas = (e: Estado) => todas.filter(m => m.estado === e).length;
  const mover = (m: Mensaje, estado: Estado, aviso: string) => actualizar.mutate({ id: m.id, estado }, { onSuccess: () => { toast.success(aviso); setAbierta(null); } });
  const copiar = () => { void navigator.clipboard.writeText(ENLACE).then(() => toast.success("Enlace del buzón copiado"), () => toast.error("No se pudo copiar")); };

  return (
    <Panel title="Sugerencias" lead="Lo que la gente escribe en el buzón de mejoras. Los envíos son anónimos: no se guarda quién escribió y aquí tampoco se puede ver."
      action={<button type="button" className="pa-accion" onClick={copiar}>Copiar enlace del buzón</button>}>
      {lista.isLoading ? <p className="empty">Cargando sugerencias…</p> : lista.error ? <p className="notice" role="alert">No pudimos cargar las sugerencias. {lista.error.message}</p> : (
        <>
          <dl className="stats stats--wide">
            <div><dt>Sin leer</dt><dd>{cuantas("nuevo")}</dd></div>
            <div><dt>En total</dt><dd>{todas.length}</dd></div>
            <div><dt>Valoración media</dt><dd>{resumen.data?.media ? <>{String(resumen.data.media).replace(".", ",")}<small className="fes__de"> de 5</small></> : "Sin datos"}</dd></div>
          </dl>
          <div className="tabs" role="tablist" aria-label="Sugerencias por estado">
            {VISTAS.map(v => (
              <button key={v.id} type="button" role="tab" aria-selected={vista === v.id} className={vista === v.id ? "is-active" : undefined} onClick={() => { setVista(v.id); setAbierta(null); }}>
                {v.texto}{cuantas(v.id) > 0 ? <span className={`tabs__n${v.id === "nuevo" ? " tabs__n--hot" : ""}`}>{cuantas(v.id)}</span> : null}
              </button>
            ))}
          </div>
          {items.length === 0 ? <p className="empty">{VISTAS.find(v => v.id === vista)!.vacio}</p> : (
            <ul className="ped">
              {items.map(m => {
                const esta = abierta === m.id;
                return (
                  <li key={m.id} className={esta ? "is-open" : undefined}>
                    <button type="button" className="ped__fila" aria-expanded={esta} onClick={() => { setAbierta(esta ? null : m.id); setNota(m.notaInterna ?? ""); }}>
                      <span className="ped__quien"><strong>{CATEGORIA[m.categoria] ?? m.categoria}</strong>{m.valoracion ? <span className="rows__side">{m.valoracion} de 5</span> : null}</span>
                      {!esta && <span className="sug__avance">{m.mensaje}</span>}
                      <span className="ped__pie-fila"><small>{m.anonimo || !m.autorNombre ? "Envío anónimo" : m.autorNombre} · {fecha(m.createdAt)}</small>
                        <span className="ped__insignias">{m.notaInterna ? <Badge>Con nota</Badge> : null}{m.estado === "nuevo" ? <Badge tone="hot">Sin leer</Badge> : m.estado === "resuelto" ? <Badge tone="ok">Resuelta</Badge> : null}</span></span>
                    </button>
                    {esta && (
                      <div className="ped__ficha">
                        <p className="sug__texto">{m.mensaje}</p>
                        <div className="eq-acciones">
                          {m.estado !== "resuelto" && <button className="btn btn--small" type="button" disabled={actualizar.isPending} onClick={() => mover(m, "resuelto", "Marcada como resuelta")}>Marcar resuelta</button>}
                          {m.estado === "nuevo" && <button className="btn btn--ghost btn--small" type="button" disabled={actualizar.isPending} onClick={() => mover(m, "leido", "Marcada como leída")}>Marcar leída</button>}
                        </div>
                        <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); actualizar.mutate({ id: m.id, notaInterna: nota.trim() }, { onSuccess: () => toast.success(nota.trim() ? "Nota guardada" : "Nota borrada") }); }}>
                          <label className="field"><span className="field__label">Nota para ti: qué se hizo con esto</span><textarea value={nota} onChange={e => setNota(e.target.value)} rows={2} maxLength={2000} placeholder="Solo la ves tú" /></label>
                          <div className="eq-acciones"><button className="btn btn--ghost btn--small" type="submit" disabled={actualizar.isPending || nota.trim() === (m.notaInterna ?? "")}>Guardar nota</button></div>
                        </form>
                        <div className="ped__otras">
                          {m.estado !== "nuevo" && <button type="button" className="pa-accion" disabled={actualizar.isPending} onClick={() => mover(m, "nuevo", "Volvió a «Sin leer»")}>Volver a «Sin leer»</button>}
                          <Confirmar texto="Eliminar la sugerencia" pregunta="¿Eliminar esta sugerencia? No se puede recuperar." si="Sí, eliminar" disabled={borrar.isPending} onSi={() => borrar.mutate({ id: m.id })} />
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}
