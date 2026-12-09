import { useState, type ReactNode } from "react";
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

const tarjeta = "rounded-2xl border border-white/10 bg-[#16191f]";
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
          <a href={u} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1.5 text-xs text-[#8a8a96] hover:text-white">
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
      <div>
        <h2 className="text-xl font-black tracking-tight text-white">Actividades</h2>
        <p className="mt-1 text-sm text-[#8a8a96]">
          Publica, pega el enlace y gana tickets. Por tu rango, cada actividad te vale <strong style={{ color: p.tierColor }}>×{p.multiplier}</strong>.
        </p>
      </div>

      {/* Vistas */}
      <div role="tablist" aria-label="Ver actividades" className="grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-[#111317] p-1">
        {vistas.map(v => {
          const activa = vista === v.id;
          return (
            <button key={v.id} type="button" role="tab" aria-selected={activa} onClick={() => setVista(v.id)}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e5007d]"
              style={activa ? { background: "#22252d", color: "#fff" } : { color: "#8a8a96" }}>
              <span className="truncate">{v.etiqueta}</span>
              {v.n > 0 && (
                <span className="rounded-full px-1.5 text-[11px] tabular-nums" style={activa && v.id === "disponibles" ? { background: "#e5007d", color: "#fff" } : { background: "rgba(255,255,255,0.08)" }}>{v.n}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── Disponibles ── */}
      {vista === "disponibles" && (
        disponibles.length === 0 ? (
          <div className={`${tarjeta} px-6 py-12 text-center`}>
            <Zap className="mx-auto h-6 w-6 text-[#3a3a44]" aria-hidden />
            <p className="mt-3 text-sm font-semibold text-white">No tienes actividades abiertas</p>
            <p className="mt-1 text-sm text-[#8a8a96]">Cuando el equipo publique una nueva, aparecerá aquí.</p>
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
                <li key={a.id} className={`${tarjeta} overflow-hidden`}>
                  <div className="p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#8a8a96]">
                          <span>{NOMBRE_TIPO[a.type ?? ""] ?? a.type ?? "Actividad"}</span>
                          {total > 1 && <span className="text-[#ff5fb0]">· {total} fases</span>}
                        </p>
                        <h3 className="mt-1 text-[16px] font-bold leading-snug text-white">{a.title}</h3>
                      </div>
                      <p className="shrink-0 rounded-full bg-[#e5007d]/12 px-3 py-1 text-sm font-black tabular-nums text-[#ff5fb0]">
                        +{gana.toLocaleString("es-VE")}
                      </p>
                    </div>

                    {desc && (
                      <div className="mt-2">
                        <p className={`text-sm leading-relaxed text-[#a6a6b2] ${!abierta && larga ? "line-clamp-3" : ""}`} style={{ overflowWrap: "anywhere" }}>
                          {p.renderDescripcion(desc)}
                        </p>
                        {larga && (
                          <button type="button" onClick={() => setDesplegada(abierta ? null : a.id)} className="mt-1 min-h-[32px] text-xs font-bold text-[#ff5fb0]">
                            {abierta ? "Ver menos" : "Ver más"}
                          </button>
                        )}
                      </div>
                    )}

                    <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#8a8a96]">
                      <span className="flex items-center gap-1"><Ticket className="h-3.5 w-3.5" aria-hidden /> {gana.toLocaleString("es-VE")} tickets{total > 1 ? " al completar todas las fases" : ""}</span>
                      <span className="flex items-center gap-1" style={diasQuedan !== null && diasQuedan <= 3 ? { color: "#ffd60a" } : undefined}>
                        <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                        {vence ? (diasQuedan! <= 1 ? "Vence hoy" : `Hasta el ${fechaCorta(vence)} · quedan ${diasQuedan} días`) : "Sin fecha límite"}
                      </span>
                    </p>
                  </div>

                  <div className="border-t border-white/[0.08] bg-black/20 p-4 sm:p-5">
                    {total > 1 && (
                      <div className="mb-3">
                        <div className="mb-1.5 flex items-center justify-between text-xs">
                          <span className="font-bold text-white">Fase {fase} de {total}</span>
                          <span className="text-[#8a8a96]">{hechas} enviada{hechas === 1 ? "" : "s"}</span>
                        </div>
                        <div className="flex gap-1.5" aria-hidden>
                          {Array.from({ length: total }, (_, i) => (
                            <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i < hechas ? "#e5007d" : "rgba(255,255,255,0.08)" }} />
                          ))}
                        </div>
                        {vence && <p className="mt-2 text-xs text-[#8a8a96]">Completa todas las fases antes del plazo: si no, la actividad no paga.</p>}
                      </div>
                    )}
                    {rechazadaAntes && (
                      <div className="mb-3 flex items-start gap-1.5 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-300">
                        <RotateCcw className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                        <div className="min-w-0">
                          <p>Tu entrega anterior de esta fase fue rechazada. Corrígela y envía un enlace nuevo.</p>
                          {rechazadaAntes.rejectionReason && (
                            <p className="mt-1 text-red-200" style={{ overflowWrap: "anywhere" }}><span className="font-bold">Motivo:</span> {rechazadaAntes.rejectionReason}</p>
                          )}
                        </div>
                      </div>
                    )}
                    <label htmlFor={`enlace-${a.id}`} className="mb-1.5 block text-xs font-semibold text-[#b4b4c2]">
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
                        className="min-h-[46px] min-w-0 flex-1 rounded-xl border bg-[#0a0a0a] px-4 text-sm text-white outline-none transition-colors placeholder:text-[#555] focus:border-[#e5007d]"
                        style={{ borderColor: urlMala ? "#f87171" : "rgba(255,255,255,0.1)" }}
                      />
                      <button type="button" onClick={() => enviar(a, fase)} disabled={!esUrl(url) || p.enviando}
                        className="min-h-[46px] shrink-0 rounded-xl px-5 text-sm font-bold transition-colors disabled:cursor-not-allowed"
                        style={esUrl(url) && !p.enviando ? { background: "#e5007d", color: "#fff" } : { background: "rgba(255,255,255,0.05)", color: "#6f6f7a" }}>
                        {p.enviando ? "Enviando…" : total > 1 ? `Enviar fase ${fase}` : "Enviar"}
                      </button>
                    </div>
                    {urlMala && <p id={`enlace-err-${a.id}`} className="mt-1.5 text-xs text-red-300">Pega el enlace completo, empezando por https://</p>}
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
          <div className={`${tarjeta} px-6 py-12 text-center`}>
            <Clock className="mx-auto h-6 w-6 text-[#3a3a44]" aria-hidden />
            <p className="mt-3 text-sm font-semibold text-white">Nada en revisión</p>
            <p className="mt-1 text-sm text-[#8a8a96]">Lo que envíes aparecerá aquí hasta que el equipo lo revise.</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {enRevision.map(s => (
              <li key={s.id} className={`${tarjeta} p-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">{s.activityTitle ?? "Actividad"}</p>
                    <p className="mt-0.5 text-xs text-[#8a8a96]">
                      {(s.activityPhases ?? 1) > 1 ? `Fase ${s.phase ?? 1} · ` : ""}Enviada el {fechaCorta(s.createdAt)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#ffd60a]/12 px-2.5 py-1 text-xs font-bold text-[#ffd60a]">En revisión</span>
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
                      className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0a0a0a] px-3 text-sm text-white outline-none placeholder:text-[#555] focus:border-[#e5007d]" />
                    <button type="submit" disabled={!esUrl(extra) || p.agregando}
                      className="min-h-[42px] rounded-xl px-4 text-sm font-bold disabled:opacity-40" style={{ background: "#e5007d", color: "#fff" }}>
                      {p.agregando ? "…" : "Añadir"}
                    </button>
                    <button type="button" onClick={() => { setAnadiendo(null); setExtra(""); }} aria-label="Cancelar"
                      className="min-h-[42px] rounded-xl px-3 text-[#8a8a96] hover:text-white"><X className="h-4 w-4" aria-hidden /></button>
                  </form>
                ) : (
                  <button type="button" onClick={() => { setAnadiendo(s.id); setExtra(""); }}
                    className="mt-2 flex min-h-[36px] items-center gap-1.5 text-xs font-bold text-[#ff5fb0]">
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
          <div className={`${tarjeta} px-6 py-12 text-center`}>
            <Link2 className="mx-auto h-6 w-6 text-[#3a3a44]" aria-hidden />
            <p className="mt-3 text-sm font-semibold text-white">Aún no hay entregas evaluadas</p>
            <p className="mt-1 text-sm text-[#8a8a96]">Aquí verás lo aprobado y los tickets que te dio.</p>
          </div>
        ) : (
          <ul className={`${tarjeta} divide-y divide-white/[0.06] overflow-hidden`}>
            {historial.map(s => {
              const aprobada = s.status === "approved";
              const reintentable = !aprobada && abiertaPorId.has(s.activityId);
              return (
                <li key={s.id} className="flex items-start gap-3 px-4 py-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ background: aprobada ? "rgba(74,222,128,0.12)" : "rgba(248,113,113,0.12)" }}>
                    {aprobada ? <Check className="h-4 w-4 text-green-400" aria-hidden /> : <X className="h-4 w-4 text-red-400" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-white">{s.activityTitle ?? "Actividad"}</span>
                    <span className="block truncate text-xs text-[#8a8a96]">
                      {aprobada ? "Aprobada" : "Rechazada"}
                      {(s.activityPhases ?? 1) > 1 ? ` · fase ${s.phase ?? 1}` : ""}
                      {s.evaluatedAt ? ` · ${fechaCorta(s.evaluatedAt)}` : ""}
                    </span>
                    {!aprobada && s.rejectionReason && (
                      <span className="mt-1 block text-xs leading-relaxed text-red-300" style={{ overflowWrap: "anywhere" }}>
                        Motivo: {s.rejectionReason}
                      </span>
                    )}
                  </span>
                  {aprobada && (s.pointsAwarded ?? 0) > 0 && (
                    <span className="shrink-0 text-sm font-bold tabular-nums text-green-400">+{(s.pointsAwarded ?? 0).toLocaleString("es-VE")}</span>
                  )}
                  {reintentable && (
                    <button type="button" onClick={() => setVista("disponibles")} className="shrink-0 rounded-full border border-white/15 px-3 py-1.5 text-xs font-bold text-white hover:border-white/40">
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
