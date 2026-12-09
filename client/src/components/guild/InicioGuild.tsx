import type { ElementType, ReactNode } from "react";
import { Camera, Check, ChevronRight, Copy, ExternalLink, Package, Pencil, Tag, Ticket, Wallet, Zap } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Inicio del portal del cosplayer: el panel de control.
 *
 * Responde de un vistazo a tres preguntas, en este orden:
 *   1. ¿Quién soy aquí?  → portada, foto, nombre, rango y acceso a editar.
 *   2. ¿Cuánto tengo?    → tickets, saldo, misiones abiertas y ventas.
 *   3. ¿Qué hago ahora?  → lo pendiente, con un toque hacia su sección.
 *
 * No guarda nada por su cuenta: recibe los datos ya cargados por el portal y
 * avisa a qué sección ir. Cada cifra es un botón que lleva a donde se gestiona.
 */

export type SeccionGuild = "home" | "activities" | "wallet" | "redeem" | "kit" | "profile";

type Mision = { id: number; title: string; basePoints: number; deadline?: string | Date | null };

type Props = {
  cosplayer: any;
  tierColor: string;
  multiplier: number;
  tickets: number;
  saldo: number;
  /** Misiones que todavía puede completar */
  misiones: Mision[];
  /** Entregas enviadas que el equipo aún no revisa */
  entregasEnRevision: number;
  /** Retiros pedidos que aún no se pagan */
  retirosEnRevision: number;
  /** Compras hechas con su código (pedidos pagados) */
  ventas: number;
  /** Códigos de descuento canjeados que siguen sin usarse */
  codigosDisponibles: number;
  /** Tickets que cuesta el descuento más barato */
  costoMinimoDescuento: number;
  /** Estado del kit en palabras, o null si no tiene kit asignado */
  estadoKit: string | null;
  urlPerfilPublico: string | null;
  ir: (seccion: SeccionGuild) => void;
  /** Abre el selector para cambiar la foto o la portada */
  onCambiarImagen: (cual: "perfil" | "portada") => void;
  subiendo: "perfil" | "portada" | null;
};

const tarjeta = "rounded-2xl border border-white/10 bg-[#16191f]";

/** Cifra del panel: toda la tarjeta es el botón que lleva a su sección */
function Cifra({ etiqueta, valor, nota, Icono, color, onClick }: {
  etiqueta: string; valor: ReactNode; nota: string; Icono: ElementType; color: string; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${tarjeta} group flex min-h-[112px] flex-col justify-between p-4 text-left transition-colors hover:border-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e5007d]`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a8a96]">{etiqueta}</span>
        <Icono className="h-4 w-4 shrink-0" style={{ color }} aria-hidden />
      </span>
      <span>
        <span className="block text-[26px] font-black leading-none tracking-tight text-white tabular-nums">{valor}</span>
        <span className="mt-1.5 flex min-h-[32px] items-start gap-1 text-xs leading-4 text-[#8a8a96]">
          {nota}
          <ChevronRight className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
        </span>
      </span>
    </button>
  );
}

/** Fila de «qué hacer ahora» */
function Pendiente({ Icono, titulo, detalle, accion, onClick }: {
  Icono: ElementType; titulo: string; detalle: string; accion: string; onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#e5007d]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e5007d]/12">
          <Icono className="h-4 w-4 text-[#ff5fb0]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white">{titulo}</span>
          <span className="block truncate text-xs text-[#8a8a96]">{detalle}</span>
        </span>
        <span className="hidden shrink-0 text-xs font-bold text-[#ff5fb0] sm:inline">{accion}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-[#555]" aria-hidden />
      </button>
    </li>
  );
}

export default function InicioGuild(p: Props) {
  const { cosplayer, tierColor } = p;
  const [copiado, setCopiado] = useState(false);
  const codigo: string | null = cosplayer.referralCode ?? null;
  const rango = String(cosplayer.tier ?? "bronce");

  const copiar = () => {
    if (!codigo) return;
    navigator.clipboard.writeText(codigo).then(() => {
      setCopiado(true);
      toast.success("Código copiado");
      setTimeout(() => setCopiado(false), 1600);
    }).catch(() => toast.error("No se pudo copiar. Mantén presionado el código para copiarlo."));
  };

  const leFaltan = Math.max(0, p.costoMinimoDescuento - p.tickets);
  const sinNadaPendiente = p.misiones.length === 0 && p.entregasEnRevision === 0 && p.retirosEnRevision === 0 && p.codigosDisponibles === 0 && !p.estadoKit;

  return (
    <div className="flex flex-col gap-5">

      {/* ── Identidad: portada, foto, nombre y rango ── */}
      <section className={`${tarjeta} overflow-hidden`} aria-label="Tu perfil">
        <div className="relative h-32 bg-[#101216] sm:h-44">
          {cosplayer.bannerImage
            ? <img src={cosplayer.bannerImage} alt="" className="h-full w-full object-cover" />
            : <div className="h-full w-full" style={{ background: `linear-gradient(120deg, ${tierColor}22, #e5007d1f 55%, #101216)` }} />}
          <button
            type="button"
            onClick={() => p.onCambiarImagen("portada")}
            disabled={p.subiendo !== null}
            className="absolute right-3 top-3 flex min-h-[36px] items-center gap-1.5 rounded-full bg-black/65 px-3 text-xs font-bold text-white backdrop-blur transition-colors hover:bg-black/85 disabled:opacity-60"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden />
            {p.subiendo === "portada" ? "Subiendo…" : cosplayer.bannerImage ? "Cambiar portada" : "Subir portada"}
          </button>
        </div>

        <div className="flex flex-col gap-4 px-4 pb-5 sm:flex-row sm:items-end sm:justify-between sm:px-6">
          <div className="flex min-w-0 items-end gap-4">
            <button
              type="button"
              onClick={() => p.onCambiarImagen("perfil")}
              disabled={p.subiendo !== null}
              aria-label={cosplayer.photo ? "Cambiar tu foto" : "Subir tu foto"}
              className="relative -mt-12 h-24 w-24 shrink-0 rounded-full border-[3px] bg-[#1b1e25] transition-opacity hover:opacity-90 disabled:opacity-60 sm:-mt-14 sm:h-28 sm:w-28"
              style={{ borderColor: tierColor }}
            >
              <span className="block h-full w-full overflow-hidden rounded-full">
                {cosplayer.photo
                  ? <img src={cosplayer.photo} alt="" className="h-full w-full object-cover" />
                  : <span className="flex h-full w-full items-center justify-center text-3xl font-black text-[#555]">{String(cosplayer.artisticName ?? "?").trim().charAt(0).toUpperCase()}</span>}
              </span>
              <span className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#16191f] bg-[#e5007d]">
                <Camera className="h-3.5 w-3.5 text-white" aria-hidden />
              </span>
            </button>
            <div className="min-w-0 pb-1">
              <h1 className="truncate text-xl font-black tracking-tight text-white sm:text-2xl">{cosplayer.artisticName}</h1>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#8a8a96]">
                <span className="rounded-full border px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider" style={{ color: tierColor, borderColor: `${tierColor}66`, background: `${tierColor}14` }}>{rango}</span>
                <span>Tus actividades valen ×{p.multiplier}</span>
                {cosplayer.username && <span className="truncate">@{cosplayer.username}</span>}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={() => p.ir("profile")} className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-opacity hover:opacity-90 sm:flex-none"
              // (Colores en línea: la capa de modo oscuro de la tienda traduce bg-white y text-black)
              style={{ background: "#ffffff", color: "#0a0a0a" }}>
              <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar perfil
            </button>
            {p.urlPerfilPublico && (
              <a href={p.urlPerfilPublico} target="_blank" rel="noopener noreferrer" className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-white/15 px-5 text-sm font-bold text-white transition-colors hover:border-white/40 sm:flex-none">
                Ver público <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            )}
          </div>
        </div>
      </section>

      {/* ── Lo que tiene ── */}
      <section aria-label="Tu resumen" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Cifra etiqueta="Tickets" valor={p.tickets.toLocaleString("es-VE")} Icono={Ticket} color={tierColor}
          nota={leFaltan > 0 ? `Faltan ${leFaltan.toLocaleString("es-VE")} para un descuento` : "Ya puedes canjear"}
          onClick={() => p.ir("redeem")} />
        <Cifra etiqueta="Saldo" valor={`$${p.saldo.toFixed(2)}`} Icono={Wallet} color="#ffd60a"
          nota={p.saldo > 0 ? "Disponible para retirar" : "Ganas con tu código"}
          onClick={() => p.ir("wallet")} />
        <Cifra etiqueta="Actividades" valor={p.misiones.length} Icono={Zap} color="#ff5fb0"
          nota={p.misiones.length === 1 ? "abierta para ti" : "abiertas para ti"}
          onClick={() => p.ir("activities")} />
        <Cifra etiqueta="Ventas" valor={p.ventas} Icono={Tag} color="#7dd3fc"
          nota={p.ventas === 1 ? "pedido con tu código" : "pedidos con tu código"}
          onClick={() => p.ir("wallet")} />
      </section>

      {/* ── Su código: lo que más comparte ── */}
      {codigo && (
        <section className={`${tarjeta} flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5`} aria-label="Tu código de referido">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#8a8a96]">Tu código</p>
            <p className="mt-1 truncate font-mono text-lg font-black tracking-wider text-[#ff5fb0] sm:text-xl">{codigo}</p>
            <p className="mt-1 text-xs text-[#8a8a96]">Quien compre con él te deja comisión en dólares y tickets.</p>
          </div>
          <button type="button" onClick={copiar} className="flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-full bg-[#e5007d] px-6 text-sm font-bold text-white transition-colors hover:bg-[#c4006b]">
            {copiado ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
            {copiado ? "Copiado" : "Copiar código"}
          </button>
        </section>
      )}

      {/* ── Qué hacer ahora ── */}
      <section className={`${tarjeta} overflow-hidden`} aria-labelledby="guild-pendientes">
        <h2 id="guild-pendientes" className="border-b border-white/[0.08] px-4 py-3.5 text-sm font-bold text-white">Qué hacer ahora</h2>
        {sinNadaPendiente ? (
          <p className="px-4 py-8 text-center text-sm text-[#8a8a96]">
            Estás al día. Cuando haya una actividad nueva aparecerá aquí.
          </p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {p.misiones.slice(0, 3).map(m => (
              <Pendiente key={m.id} Icono={Zap} titulo={m.title}
                detalle={`+${Math.round(m.basePoints * p.multiplier).toLocaleString("es-VE")} tickets${m.deadline ? ` · hasta el ${new Date(m.deadline).toLocaleDateString("es-VE", { day: "numeric", month: "short" })}` : ""}`}
                accion="Participar" onClick={() => p.ir("activities")} />
            ))}
            {p.misiones.length > 3 && (
              <Pendiente Icono={Zap} titulo={`${p.misiones.length - 3} actividades más`} detalle="Míralas todas" accion="Ver todas" onClick={() => p.ir("activities")} />
            )}
            {p.entregasEnRevision > 0 && (
              <Pendiente Icono={Check} titulo={p.entregasEnRevision === 1 ? "1 entrega en revisión" : `${p.entregasEnRevision} entregas en revisión`}
                detalle="El equipo la revisa y te acredita los tickets" accion="Ver" onClick={() => p.ir("activities")} />
            )}
            {p.codigosDisponibles > 0 && (
              <Pendiente Icono={Tag} titulo={p.codigosDisponibles === 1 ? "Tienes 1 descuento sin usar" : `Tienes ${p.codigosDisponibles} descuentos sin usar`}
                detalle="Úsalo en tu próxima compra en la tienda" accion="Ver código" onClick={() => p.ir("redeem")} />
            )}
            {p.retirosEnRevision > 0 && (
              <Pendiente Icono={Wallet} titulo={p.retirosEnRevision === 1 ? "1 retiro en revisión" : `${p.retirosEnRevision} retiros en revisión`}
                detalle="Te avisamos cuando se pague" accion="Ver" onClick={() => p.ir("wallet")} />
            )}
            {p.estadoKit && (
              <Pendiente Icono={Package} titulo="Tu kit" detalle={p.estadoKit} accion="Seguir" onClick={() => p.ir("kit")} />
            )}
          </ul>
        )}
      </section>
    </div>
  );
}
