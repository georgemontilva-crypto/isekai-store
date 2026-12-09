import { useState, type ReactNode } from "react";
import { Encabezado } from "@/components/portal";
import { CalendarClock, Check, Clock, ExternalLink, Link2, Plus, RotateCcw, Ticket, X, Zap } from "lucide-react";

/**
 * Actividades del cosplayer, en tres vistas:
 *   · Disponibles: lo que puede hacer ahora, con el enlace y el botón en la
 *     propia tarjeta (sin abrir ventanas).
 *   · En revisión: lo que envió y el equipo aún no evalúa; aquí puede
 *     añadir otro enlace a una entrega.
 *   · Historial: lo aprobado (con los tickets que dio) y lo rechazado (con
 *     un acceso para volver a entregarlo si la actividad sigue abierta).
 *
 * Antes era una sola lista larga de actividades y, debajo, «Mis envíos» con
 * solo enlaces, sin decir de qué actividad era cada uno.
 */

type Actividad = { id: number; title: string; description?: string | null; type?: string | null; basePoints: number; phases?: number | null; deadline?: string | Date | null };
type Entrega = {
  id: number; activityId: number; evidenceUrl: string; phase?: number | null; status?: string | null;
  pointsAwarded?: number | null; createdAt?: string | Date | null; evaluatedAt?: string | Date | null;
  activityTitle?: string | null; activityPhases?: number | null; rejectionReason?: string | null;
};

type Props = {
  actividades: Actividad[];
  entregas: Entrega[];
  multiplier: number;
  tierColor: string;
  enviando: boolean;
  enviar: (activityId: number, url: string, phase: number) => Promise<unknown>;
  agregando: boolean;
  agregarEnlace: (submissionId: number, url: string) => Promise<unknown>;
  renderDescripcion: (texto: string) => ReactNode;
};

type Vista = "disponibles" | "revision" | "historial";

const tarjeta = "pt-tarjeta";
const fechaCorta = (d?: string | Date | null) => (d ? new Date(d).toLocaleDateString("es-VE", { day: "numeric", month: "short" }) : "");
const esUrl = (u: string) => /^https?:\/\/\S+\.\S+/i.test(u.trim());
const enlaces = (e: Entrega): string[] => {
  try { const v = JSON.parse(e.evidenceUrl); return Array.isArray(v) ? v : [String(v)]; } catch { return [e.evidenceUrl]; }
};
const NOMBRE_TIPO: Record<string, string> = { post: "Publicación", reel: "Reel", tiktok: "TikTok", story: "Historia", event: "Evento", video: "Video", evento: "Evento", grupo: "Grupo" };

function Enlaces({ e }: { e: Entrega }) {
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {enlaces(e).map((u, i) => (
        <li key={i} className="min-w-0">
          <a href={u} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1.5 text-xs text-pt-tenue hover:text-pt-texto">
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
            <span className="truncate">{u.replace(/^https?:\/\/(www\.)?/, "")}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export default function ActividadesGuild(p: Props) {
  const [vista, setVista] = useState<Vista>("disponibles");
  const [enlace, setEnlace] = useState<Record<number, string>>({});
  const [desplegada, setDesplegada] = useState<number | null>(null);
  const [anadiendo, setAnadiendo] = useState<number | null>(null);
  const [extra, setExtra] = useState("");

  const hechasDe = (actId: number) => p.entregas.filter(s => s.activityId === actId && s.status !== "rejected").length;
  const disponibles = p.actividades.filter(a => {
    const vencida = a.deadline ? new Date(a.deadline).getTime() < Date.now() : false;
    return !vencida && hechasDe(a.id) < (a.phases ?? 1);
  });
  const enRevision = p.entregas.filter(s => s.status === "pending");
  const historial = p.entregas.filter(s => s.status === "approved" || s.status === "rejected");
  const abiertaPorId = new Set(disponibles.map(a => a.id));

  const vistas: { id: Vista; etiqueta: string; n: number }[] = [
    { id: "disponibles", etiqueta: "Abiertas", n: disponibles.length },
    { id: "revision", etiqueta: "En revisión", n: enRevision.length },
    { id: "historial", etiqueta: "Historial", n: historial.length },
  ];

  const enviar = async (a: Actividad, fase: number) => {
    const url = (enlace[a.id] ?? "").trim();
    try {
      await p.enviar(a.id, url, fase);
      setEnlace(prev => ({ ...prev, [a.id]: "" }));
    } catch { /* el aviso de error lo da el portal */ }
  };

  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Cosplay Guild" titulo="Actividades">
        Publica, pega el enlace y gana tickets. Por tu rango, cada actividad te vale <strong className="text-pt-oro">×{p.multiplier}</strong>.
      </Encabezado>

      {/* Vistas */}
      <div role="tablist" aria-label="Ver actividades" className="pt-pestanas">
        {vistas.map(v => {
          const activa = vista === v.id;
          return (
            <button key={v.id} type="button" role="tab" aria-selected={activa} onClick={() => setVista(v.id)} className="!px-3 !text-[13.5px]">
              <span className="truncate">{v.etiqueta}</span>
              {v.n > 0 && <span className={`pt-contador ${v.id === "disponibles" ? "pt-contador--vivo" : ""}`}>{v.n}</span>}
            </button>
          );
        })}
      </div>

      {/* ── Disponibles ── */}
      {vista === "disponibles" && (
        disponibles.length === 0 ? (
          <div className="pt-tarjeta pt-vacio">
            <Zap aria-hidden />
            <p className="mt-3 text-sm font-semibold text-pt-texto">No tienes actividades abiertas</p>
            <p className="mt-1 text-sm text-pt-tenue">Cuando el equipo publique una nueva, aparecerá aquí.</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-4">
            {disponibles.map(a => {
              const total = a.phases ?? 1;
              const hechas = hechasDe(a.id);
              const fase = hechas + 1;
              const gana = Math.round(a.basePoints * p.multiplier);
              const vence = a.deadline ? new Date(a.deadline) : null;
              const diasQuedan = vence ? Math.ceil((vence.getTime() - Date.now()) / 86_400_000) : null;
              const desc = a.description ?? "";
              const larga = desc.length > 160;
              const abierta = desplegada === a.id;
              const url = enlace[a.id] ?? "";
              const urlMala = url.trim().length > 0 && !esUrl(url);
              // La última entrega rechazada de esta fase, para decir por qué
              const rechazadaAntes = p.entregas.find(s => s.activityId === a.id && s.status === "rejected" && (s.phase ?? 1) === fase);
              return (
                <li key={a.id} className={`pt-tarjeta overflow-hidden ${total > 1 ? "pt-tarjeta--portal" : ""}`}>
                  <div className="p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="pt-eyebrow flex flex-wrap items-center gap-2">
                          <span>{NOMBRE_TIPO[a.type ?? ""] ?? a.type ?? "Actividad"}</span>
                          {total > 1 && <span className="text-pt-magenta-texto">· {total} fases</span>}
                        </p>
                        <h3 className="pt-titulo mt-1.5 text-[18px]">{a.title}</h3>
                      </div>
                      <p className="pt-chip pt-chip--magenta pt-cifra shrink-0 !h-8 !px-3 !text-[15px]">
                        +{gana.toLocaleString("es-VE")}
                      </p>
                    </div>

                    {desc && (
                      <div className="mt-2">
                        <p className={`text-sm leading-relaxed text-pt-texto-2 ${!abierta && larga ? "line-clamp-3" : ""}`} style={{ overflowWrap: "anywhere" }}>
                          {p.renderDescripcion(desc)}
                        </p>
                        {larga && (
                          <button type="button" onClick={() => setDesplegada(abierta ? null : a.id)} className="pt-boton pt-boton--fantasma pt-boton--chico !min-h-[34px] !px-0">
                            {abierta ? "Ver menos" : "Ver más"}
                          </button>
                        )}
                      </div>
                    )}

                    <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-pt-tenue">
                      <span className="flex items-center gap-1"><Ticket className="h-3.5 w-3.5" aria-hidden /> {gana.toLocaleString("es-VE")} tickets{total > 1 ? " al completar todas las fases" : ""}</span>
                      <span className="flex items-center gap-1" style={diasQuedan !== null && diasQuedan <= 3 ? { color: "var(--pt-oro)" } : undefined}>
                        <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                        {vence ? (diasQuedan! <= 1 ? "Vence hoy" : `Hasta el ${fechaCorta(vence)} · quedan ${diasQuedan} días`) : "Sin fecha límite"}
                      </span>
                    </p>
                  </div>

                  <div className="border-t border-pt-linea bg-pt-fondo-2/60 p-4 sm:p-5">
                    {total > 1 && (
                      <div className="mb-3">
                        <div className="mb-1.5 flex items-center justify-between text-xs">
                          <span className="font-bold text-pt-texto">Fase {fase} de {total}</span>
                          <span className="text-pt-tenue">{hechas} enviada{hechas === 1 ? "" : "s"}</span>
                        </div>
                        <div className="pt-segmentos" aria-hidden>
                          {Array.from({ length: total }, (_, i) => <span key={i} data-lleno={i < hechas} />)}
                        </div>
                        {vence && <p className="mt-2 text-xs text-pt-tenue">Completa todas las fases antes del plazo: si no, la actividad no paga.</p>}
                      </div>
                    )}
                    {rechazadaAntes && (
                      <div className="pt-aviso pt-aviso--error mb-4">
                        <RotateCcw aria-hidden />
                        <div className="min-w-0">
                          <p>Tu entrega anterior de esta fase fue rechazada. Corrígela y envía un enlace nuevo.</p>
                          {rechazadaAntes.rejectionReason && (
                            <p className="mt-1 text-pt-texto" style={{ overflowWrap: "anywhere" }}><span className="font-bold">Motivo:</span> {rechazadaAntes.rejectionReason}</p>
                          )}
                        </div>
                      </div>
                    )}
                    <label htmlFor={`enlace-${a.id}`} className="pt-etiqueta">
                      {total > 1 ? `Enlace de la fase ${fase}` : "Enlace de tu publicación"}
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id={`enlace-${a.id}`}
                        type="url"
                        inputMode="url"
                        autoComplete="off"
                        value={url}
                        onChange={e => setEnlace(prev => ({ ...prev, [a.id]: e.target.value }))}
                        onKeyDown={e => { if (e.key === "Enter" && esUrl(url) && !p.enviando) enviar(a, fase); }}
                        placeholder="https://instagram.com/p/…"
                        aria-invalid={urlMala || undefined}
                        aria-describedby={urlMala ? `enlace-err-${a.id}` : undefined}
                        className="pt-entrada min-w-0 flex-1"
                      />
                      <button type="button" onClick={() => enviar(a, fase)} disabled={!esUrl(url) || p.enviando} className="pt-boton pt-boton--primario shrink-0">
                        {p.enviando ? "Enviando…" : total > 1 ? `Enviar fase ${fase}` : "Enviar"}
                      </button>
                    </div>
                    {urlMala && <p id={`enlace-err-${a.id}`} className="pt-error" role="alert">Pega el enlace completo, empezando por https://</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )
      )}

      {/* ── En revisión ── */}
      {vista === "revision" && (
        enRevision.length === 0 ? (
          <div className="pt-tarjeta pt-vacio">
            <Clock aria-hidden />
            <p className="mt-3 text-sm font-semibold text-pt-texto">Nada en revisión</p>
            <p className="mt-1 text-sm text-pt-tenue">Lo que envíes aparecerá aquí hasta que el equipo lo revise.</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {enRevision.map(s => (
              <li key={s.id} className={`${tarjeta} p-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-pt-texto">{s.activityTitle ?? "Actividad"}</p>
                    <p className="mt-0.5 text-xs text-pt-tenue">
                      {(s.activityPhases ?? 1) > 1 ? `Fase ${s.phase ?? 1} · ` : ""}Enviada el {fechaCorta(s.createdAt)}
                    </p>
                  </div>
                  <span className="pt-chip pt-chip--oro shrink-0">En revisión</span>
                </div>
                <Enlaces e={s} />
                {anadiendo === s.id ? (
                  <form className="mt-3 flex gap-2" onSubmit={async ev => {
                    ev.preventDefault();
                    if (!esUrl(extra)) return;
                    try { await p.agregarEnlace(s.id, extra.trim()); setAnadiendo(null); setExtra(""); } catch { /* aviso del portal */ }
                  }}>
                    <label htmlFor={`extra-${s.id}`} className="sr-only">Otro enlace para esta entrega</label>
                    <input id={`extra-${s.id}`} type="url" inputMode="url" autoFocus value={extra} onChange={e => setExtra(e.target.value)} placeholder="https://…"
                      className="pt-entrada min-w-0 flex-1 !min-h-[42px]" />
                    <button type="submit" disabled={!esUrl(extra) || p.agregando} className="pt-boton pt-boton--secundario pt-boton--chico !min-h-[42px]">
                      {p.agregando ? "…" : "Añadir"}
                    </button>
                    <button type="button" onClick={() => { setAnadiendo(null); setExtra(""); }} aria-label="Cancelar"
                      className="min-h-[42px] rounded-xl px-3 text-pt-tenue hover:text-pt-texto"><X className="h-4 w-4" aria-hidden /></button>
                  </form>
                ) : (
                  <button type="button" onClick={() => { setAnadiendo(s.id); setExtra(""); }}
                    className="pt-boton pt-boton--fantasma pt-boton--chico mt-1 !px-0">
                    <Plus className="h-3.5 w-3.5" aria-hidden /> Añadir otro enlace
                  </button>
                )}
              </li>
            ))}
          </ul>
        )
      )}

      {/* ── Historial ── */}
      {vista === "historial" && (
        historial.length === 0 ? (
          <div className="pt-tarjeta pt-vacio">
            <Link2 aria-hidden />
            <p className="mt-3 text-sm font-semibold text-pt-texto">Aún no hay entregas evaluadas</p>
            <p className="mt-1 text-sm text-pt-tenue">Aquí verás lo aprobado y los tickets que te dio.</p>
          </div>
        ) : (
          <ul className={`${tarjeta} divide-y divide-pt-linea overflow-hidden`}>
            {historial.map(s => {
              const aprobada = s.status === "approved";
              const reintentable = !aprobada && abiertaPorId.has(s.activityId);
              return (
                <li key={s.id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-pt-s" style={{ background: aprobada ? "rgba(74,222,128,0.12)" : "rgba(248,113,113,0.12)" }}>
                    {aprobada ? <Check className="h-4 w-4 text-pt-exito" aria-hidden /> : <X className="h-4 w-4 text-pt-error-texto" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-pt-texto">{s.activityTitle ?? "Actividad"}</span>
                    <span className="block truncate text-xs text-pt-tenue">
                      {aprobada ? "Aprobada" : "Rechazada"}
                      {(s.activityPhases ?? 1) > 1 ? ` · fase ${s.phase ?? 1}` : ""}
                      {s.evaluatedAt ? ` · ${fechaCorta(s.evaluatedAt)}` : ""}
                    </span>
                    {!aprobada && s.rejectionReason && (
                      <span className="mt-1 block text-xs leading-relaxed text-pt-error-texto" style={{ overflowWrap: "anywhere" }}>
                        Motivo: {s.rejectionReason}
                      </span>
                    )}
                  </span>
                  {aprobada && (s.pointsAwarded ?? 0) > 0 && (
                    <span className="pt-cifra shrink-0 text-[15px] text-pt-exito">+{(s.pointsAwarded ?? 0).toLocaleString("es-VE")}</span>
                  )}
                  {reintentable && (
                    <button type="button" onClick={() => setVista("disponibles")} className="pt-boton pt-boton--secundario pt-boton--chico shrink-0">
                      Reenviar
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )
      )}
    </div>
  );
}
