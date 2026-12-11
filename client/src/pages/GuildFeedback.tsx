import { useState } from "react";
import { Loader2, Check, MessageSquare, Star, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { openLoginModal } from "@/const";

/**
 * Buzón de mejoras del Cosplay Guild.
 *
 * Un espacio para que los cosplayers digan qué mejorar. Todos los envíos son
 * anónimos: no se guarda quién escribió y ni la organización puede verlo.
 *
 * Se pide sesión iniciada para evitar spam, no para identificar a nadie.
 */

const CATEGORIAS = [
  { id: "experiencia",  label: "Mi experiencia en el Guild", desc: "Cómo te sientes formando parte" },
  { id: "actividades",  label: "Actividades y misiones",     desc: "Dificultad, plazos, recompensas" },
  { id: "comunicacion", label: "Comunicación",               desc: "Cómo nos explicamos y respondemos" },
  { id: "pagos",        label: "Comisiones y pagos",         desc: "Tiempos, montos, retiros" },
  { id: "eventos",      label: "Eventos",                    desc: "Organización, espacios, trato" },
  { id: "otro",         label: "Otra cosa",                  desc: "Lo que no encaje arriba" },
] as const;

export default function GuildFeedback() {
  const { user, isAuthenticated, loading } = useAuth();

  const [categoria, setCategoria] = useState<string>("");
  const [valoracion, setValoracion] = useState<number>(0);
  const [mensaje, setMensaje] = useState("");
  const [enviado, setEnviado] = useState(false);

  const enviar = trpc.feedback.enviar.useMutation({
    onSuccess: () => {
      setEnviado(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    onError: (e) => toast.error(e.message),
  });

  // Qué falta para enviar: se dice en vez de dejar el botón apagado sin explicación
  const [intentado, setIntentado] = useState(false);
  const faltaTema = !categoria;
  const faltaTexto = mensaje.trim().length < 10;
  const mandar = () => {
    setIntentado(true);
    if (faltaTema) {
      document.getElementById("mejoras-tema")?.scrollIntoView({ behavior: "smooth", block: "center" });
      (document.querySelector("#mejoras-tema + div button") as HTMLButtonElement | null)?.focus({ preventScroll: true });
      return;
    }
    if (faltaTexto) { document.getElementById("mejoras-texto")?.focus(); return; }
    enviar.mutate({ categoria: categoria as any, valoracion: valoracion || undefined, mensaje: mensaje.trim(), anonimo: true });
  };

  if (loading) {
    return (
      <div className="pt flex min-h-[70vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-pt-magenta-texto" />
      </div>
    );
  }

  // ── Enviado ──
  if (enviado) {
    return (
      <div className="pt flex min-h-[80vh] items-center justify-center px-6">
        <div className="max-w-md text-center">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-pt-magenta/15">
            <Check className="h-7 w-7 text-pt-magenta-texto" />
          </div>
          <h1 className="pt-titulo mb-3 text-[26px]">Gracias por escribir</h1>
          <p className="mb-8 text-sm leading-relaxed text-pt-texto-2">
            Lo leemos todo. No siempre podremos responder uno por uno, pero cada mensaje
            cambia cómo hacemos las cosas.
          </p>
          <div className="flex flex-col gap-2">
            <button
              onClick={() => {
                setEnviado(false); setCategoria(""); setMensaje(""); setValoracion(0);
                window.scrollTo({ top: 0 });
              }}
              className="pt-boton pt-boton--secundario pt-boton--bloque"
              style={{ minHeight: 50 }}
            >
              Escribir otra cosa
            </button>

          </div>
        </div>
      </div>
    );
  }

  // ── Sin sesión ──
  if (!isAuthenticated) {
    return (
      <div className="pt flex min-h-[80vh] items-center justify-center px-6">
        <div className="max-w-sm text-center">
          <MessageSquare className="mx-auto mb-4 h-10 w-10 text-pt-linea-fuerte" />
          <h1 className="pt-titulo mb-3 text-[24px]">Buzón de mejoras</h1>
          <p className="mb-6 text-sm leading-relaxed text-pt-texto-2">
            Entra con tu cuenta para escribirnos. Te lo pedimos solo para evitar mensajes
            automáticos: <strong className="text-pt-texto">tu mensaje es anónimo y ni la organización puede ver tu nombre</strong>.
          </p>
          <button
            onClick={openLoginModal}
            className="pt-boton pt-boton--primario pt-boton--bloque"
            style={{ minHeight: 52 }}
          >
            Iniciar sesión
          </button>
        </div>
      </div>
    );
  }

  const campo = "pt-entrada";

  return (
    <div className="pt pb-20">
      <div className="mx-auto max-w-2xl px-5 py-10 sm:px-6">

        <p className="pt-eyebrow mb-2">
          Cosplay Guild
        </p>
        <h1 className="pt-titulo mb-3 text-[30px] sm:text-[38px]">
          ¿Qué podemos hacer mejor?
        </h1>
        <p className="mb-8 text-[15px] leading-relaxed text-pt-texto-2">
          Este espacio existe para escucharte. Cuéntanos qué funciona, qué no, y qué
          cambiarías. Sin filtros.
        </p>

        {/* Cómo se trata su identidad: dicho claro y sin promesas falsas */}
        <div className="pt-tarjeta pt-tarjeta--portal mb-8 flex items-start gap-3 p-4 sm:p-5">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-pt-magenta-texto" />
          <div className="text-xs leading-relaxed text-pt-texto-2">
            <p className="font-bold text-pt-texto">Tu mensaje es anónimo</p>
            <p className="mt-1">
              Ni la organización puede ver tu nombre: no se guarda ningún dato tuyo junto al
              mensaje. Por eso no podremos responderte ni pedirte detalles; cuéntanos todo lo
              que haga falta para entenderte.
            </p>
          </div>
        </div>

        {/* Categoría */}
        <p id="mejoras-tema" className="pt-titulo mb-1 text-[17px]">¿De qué quieres hablar?</p>
        <p className={`mb-3 text-xs ${intentado && faltaTema ? "font-bold text-pt-magenta-texto" : "text-pt-tenue"}`} role={intentado && faltaTema ? "alert" : undefined}>
          {intentado && faltaTema ? "Elige un tema para poder enviar tu mensaje" : "Elige uno"}
        </p>
        <div className="mb-8 grid gap-2 sm:grid-cols-2" role="group" aria-labelledby="mejoras-tema">
          {CATEGORIAS.map(c => (
            <button
              key={c.id}
              onClick={() => setCategoria(c.id)}
              type="button"
              aria-pressed={categoria === c.id}
              className="pt-opcion !block !py-3.5"
            >
              <p className="flex items-center justify-between gap-2 text-sm font-bold text-pt-texto">
                {c.label}
                {categoria === c.id && <Check size={16} className="shrink-0 text-pt-magenta-texto" aria-hidden />}
              </p>
              <p className="mt-0.5 font-pt-cuerpo text-[12px] font-normal leading-snug text-pt-tenue">{c.desc}</p>
            </button>
          ))}
        </div>

        {/* Valoración */}
        <p className="pt-titulo mb-1 text-[17px]">¿Cómo va tu experiencia hasta ahora?</p>
        <p className="mb-3 text-xs text-pt-tenue">Opcional</p>
        <div className="mb-8 flex items-center gap-2">
          {[1, 2, 3, 4, 5].map(n => (
            <button
              key={n}
              type="button"
              onClick={() => setValoracion(valoracion === n ? 0 : n)}
              aria-label={`${n} de 5`}
              className="transition-transform active:scale-90"
            >
              <Star
                size={30}
                className={n <= valoracion ? "fill-[var(--pt-magenta)] text-pt-magenta-texto" : "text-pt-linea-fuerte"}
              />
            </button>
          ))}
          {valoracion > 0 && (
            <span className="ml-2 text-sm text-pt-texto-2">{valoracion} de 5</span>
          )}
        </div>

        {/* Mensaje */}
        <p className="pt-titulo mb-3 text-[17px]">Cuéntanos</p>
        <textarea
          id="mejoras-texto"
          aria-label="Tu mensaje"
          rows={7}
          value={mensaje}
          onChange={e => setMensaje(e.target.value)}
          placeholder="Sé todo lo directo que quieras. Lo que más ayuda son los ejemplos concretos: qué pasó, cuándo, y qué habrías esperado."
          className={`${campo} leading-relaxed`}
        />
        <p className="mb-8 mt-2 text-right text-[11px] text-pt-tenue">
          {mensaje.trim().length < 10
            ? `Escribe al menos ${10 - mensaje.trim().length} caracteres más`
            : `${mensaje.length} caracteres`}
        </p>

        <button
          type="button"
          onClick={mandar}
          disabled={enviar.isPending}
          className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque"
        >
          {enviar.isPending ? <Loader2 size={18} className="animate-spin" /> : null}
          Enviar
        </button>
        {(faltaTema || faltaTexto) && (
          <p className={`mt-3 text-center text-xs ${intentado ? "font-bold text-pt-magenta-texto" : "text-pt-tenue"}`} aria-live="polite">
            {faltaTema && faltaTexto ? "Para enviar: elige un tema arriba y escribe al menos 10 letras" : faltaTema ? "Para enviar: elige un tema arriba" : "Para enviar: escribe al menos 10 letras"}
          </p>
        )}

        <p className="mt-4 text-center text-xs leading-relaxed text-pt-tenue">
          Puedes escribir tantas veces como quieras. Si algo cambia gracias a ti, lo contaremos.
        </p>
      </div>
    </div>
  );
}
