import type { ReactNode } from "react";
import { Clock, LogIn, Sparkles, Tag, Wallet, XCircle, Zap } from "lucide-react";

/**
 * Lo que ve quien llega al portal sin poder entrar todavía:
 *   · Sin sesión: qué es el portal y un botón para entrar.
 *   · Con sesión pero sin perfil de cosplayer: cómo va su solicitud (en
 *     revisión, o rechazada y por qué) o, si no hay ninguna, que el Guild es
 *     por invitación. Siempre dice con qué correo entró, porque lo más común
 *     es haberse unido con otro correo.
 *
 * El formulario para postularse llega por invitación (QR), así que aquí no se
 * enlaza a propósito.
 */

const ROSA = "#e5007d";

function Marco({ icono, tono = ROSA, eyebrow, titulo, children }: { icono: ReactNode; tono?: string; eyebrow: string; titulo: string; children: ReactNode }) {
  return (
    <main className="flex min-h-[70dvh] items-center justify-center px-5 py-12">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-[#16191f] p-6 sm:p-8" aria-labelledby="entrada-titulo">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: `${tono}1f`, color: tono }} aria-hidden>{icono}</span>
        <p className="mt-5 text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: tono }}>{eyebrow}</p>
        <h1 id="entrada-titulo" className="mt-1.5 text-[26px] font-black leading-tight text-white">{titulo}</h1>
        {children}
      </section>
    </main>
  );
}

const BotonPrincipal = ({ children, onClick, href }: { children: ReactNode; onClick?: () => void; href?: string }) => {
  const clase = "flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl text-[15px] font-black transition-opacity hover:opacity-90";
  const estilo = { background: ROSA, color: "#ffffff" };
  return href ? <a href={href} className={clase} style={estilo}>{children}</a> : <button type="button" onClick={onClick} className={clase} style={estilo}>{children}</button>;
};
const BotonSecundario = ({ children, onClick, href }: { children: ReactNode; onClick?: () => void; href?: string }) => {
  const clase = "flex min-h-[48px] w-full items-center justify-center rounded-xl border border-white/15 text-sm font-bold text-white transition-colors hover:border-white/40";
  return href ? <a href={href} className={clase}>{children}</a> : <button type="button" onClick={onClick} className={clase}>{children}</button>;
};

export function SinSesionGuild({ entrar }: { entrar: () => void }) {
  const puntos: [ReactNode, string, string][] = [
    [<Zap key="a" className="h-4 w-4" />, "Actividades", "Publica, envía el enlace y gana tickets."],
    [<Wallet key="b" className="h-4 w-4" />, "Billetera", "Tus tickets y las comisiones de tu código."],
    [<Tag key="c" className="h-4 w-4" />, "Descuentos", "Cambia tus tickets por códigos para la tienda."],
  ];
  return (
    <Marco icono={<Sparkles className="h-6 w-6" />} eyebrow="Isekai Cosplay Guild" titulo="Entra a tu portal">
      <p className="mt-2 text-[15px] leading-relaxed text-[#a6a6b2]">Aquí gestionas todo lo tuyo como cosplayer del Guild.</p>
      <ul className="mt-5 flex flex-col gap-3">
        {puntos.map(([icono, titulo, texto]) => (
          <li key={titulo} className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-[#ff5fb0]" aria-hidden>{icono}</span>
            <span className="text-sm leading-snug"><strong className="block text-white">{titulo}</strong><span className="text-[#8a8a96]">{texto}</span></span>
          </li>
        ))}
      </ul>
      <div className="mt-7"><BotonPrincipal onClick={entrar}><LogIn className="h-4 w-4" aria-hidden /> Entrar</BotonPrincipal></div>
      <p className="mt-3 text-center text-xs text-[#6f6f7a]">Usa el mismo correo con el que te uniste al Guild.</p>
    </Marco>
  );
}

type Solicitud = { status: string | null; rejectionReason: string | null; createdAt: string | Date | null } | null;

export function SinPerfilGuild({ correo, solicitud, cargando, salir, irALaWeb, textoWeb }: {
  correo: string | null; solicitud: Solicitud; cargando: boolean; salir: () => void; irALaWeb: string; textoWeb: string;
}) {
  if (cargando) {
    return <div className="flex min-h-[60dvh] items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-white/10 border-t-[#e5007d] motion-reduce:animate-none" role="status" aria-label="Cargando" /></div>;
  }
  const comoEntraste = correo && (
    <p className="mt-5 rounded-xl bg-black/25 px-4 py-3 text-xs leading-relaxed text-[#8a8a96]">
      Entraste como <strong className="break-all text-white">{correo}</strong>. Si te uniste al Guild con otro correo, sal y entra con ese.
    </p>
  );
  const acciones = (
    <div className="mt-6 flex flex-col gap-2">
      <BotonSecundario onClick={salir}>Entrar con otra cuenta</BotonSecundario>
      <a href={irALaWeb} className="flex min-h-[44px] items-center justify-center text-sm font-bold text-[#ff5fb0]">{textoWeb}</a>
    </div>
  );
  const fecha = solicitud?.createdAt ? new Date(solicitud.createdAt).toLocaleDateString("es-VE", { day: "numeric", month: "long" }) : null;

  if (solicitud?.status === "pending") {
    return (
      <Marco icono={<Clock className="h-6 w-6" />} tono="#ffd60a" eyebrow="Solicitud en revisión" titulo="Ya casi estás dentro">
        <p className="mt-2 text-[15px] leading-relaxed text-[#a6a6b2]">
          Recibimos tu solicitud{fecha ? ` del ${fecha}` : ""} y el equipo la está revisando. Te avisaremos por correo cuando tengamos respuesta; al aprobarla, tu portal se abre aquí mismo.
        </p>
        {comoEntraste}
        {acciones}
      </Marco>
    );
  }
  if (solicitud?.status === "rejected") {
    return (
      <Marco icono={<XCircle className="h-6 w-6" />} tono="#f87171" eyebrow="Solicitud no aprobada" titulo="Esta vez no fue posible">
        <p className="mt-2 text-[15px] leading-relaxed text-[#a6a6b2]">El equipo revisó tu solicitud{fecha ? ` del ${fecha}` : ""} y no pudo aprobarla.</p>
        {solicitud.rejectionReason && (
          <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm leading-relaxed text-red-200" style={{ overflowWrap: "anywhere" }}>
            <strong className="text-red-100">Motivo:</strong> {solicitud.rejectionReason}
          </p>
        )}
        <p className="mt-4 text-sm text-[#8a8a96]">Si crees que es un error, escríbenos por Instagram y lo revisamos.</p>
        {comoEntraste}
        {acciones}
      </Marco>
    );
  }
  return (
    <Marco icono={<Sparkles className="h-6 w-6" />} eyebrow="Isekai Cosplay Guild" titulo="Aún no eres parte del Guild">
      <p className="mt-2 text-[15px] leading-relaxed text-[#a6a6b2]">
        El Guild es por invitación. Si recibiste una, escanea tu código QR para llenar el formulario; cuando te aprueben, tu portal se abre aquí.
      </p>
      {comoEntraste}
      {acciones}
    </Marco>
  );
}
