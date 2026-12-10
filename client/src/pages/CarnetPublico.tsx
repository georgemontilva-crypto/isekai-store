import { useEffect } from "react";
import { useRoute } from "wouter";
import { BadgeCheck, IdCard, XCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Cargando } from "@/components/portal";

/**
 * Lo que se ve al escanear un carnet con la cámara del teléfono:
 * si es un cosplayer vigente del Guild o si el carnet ya no sirve.
 * El canje de beneficios se hace desde el portal de cada marca.
 */
const NIVEL: Record<string, string> = { bronce: "Bronce", plata: "Plata", oro: "Oro", diamante: "Diamante", leyenda: "Leyenda" };

export default function CarnetPublico() {
  const [, params] = useRoute("/carnet/:secreto");
  const secreto = params?.secreto ?? "";
  const valido = /^[A-Za-z0-9_-]{20,40}$/.test(secreto);
  const { data, isLoading } = trpc.cosplay.carnetPublico.useQuery({ secreto }, { enabled: valido, retry: false });
  useEffect(() => { document.title = "Carnet · Isekai Cosplay Guild"; }, []);

  if (valido && isLoading) return <div className="pt"><Cargando texto="Revisando el carnet" /></div>;
  const vigente = data?.activo === true;
  return (
    <div className="pt">
      <main className="flex min-h-[78dvh] items-center justify-center px-5 py-12">
        <section className={`pt-tarjeta pt-entra w-full max-w-sm p-7 text-center ${vigente ? "pt-tarjeta--portal" : ""}`} aria-labelledby="carnet-titulo">
          <p className="pt-eyebrow">Isekai Cosplay Guild · Carnet</p>
          {data ? (
            <>
              <span className="mx-auto mt-5 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-pt-hundido">
                {data.foto ? <img src={data.foto} alt="" className="h-full w-full object-cover" /> : <IdCard className="h-9 w-9 text-pt-tenue" aria-hidden />}
              </span>
              <h1 id="carnet-titulo" className="pt-titulo mt-4 text-[26px]">{data.nombre}</h1>
              {vigente ? (
                <>
                  <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-pt-exito/15 px-3 py-1.5 text-[13px] font-semibold text-pt-exito"><BadgeCheck className="h-4 w-4" aria-hidden /> Cosplayer vigente{data.nivel && NIVEL[data.nivel] ? ` · ${NIVEL[data.nivel]}` : ""}</p>
                  <p className="mt-4 text-[13.5px] leading-snug text-pt-texto-2">¿Eres una marca aliada? Para aplicar su beneficio escanea este carnet desde tu portal de marcas y luego el QR de su teléfono.</p>
                  {data.usuario && <a href={`/cosplay/guild/${data.usuario}`} className="pt-boton pt-boton--secundario pt-boton--bloque mt-5">Ver su perfil</a>}
                </>
              ) : (
                <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-pt-error/15 px-3 py-1.5 text-[13px] font-semibold text-pt-error"><XCircle className="h-4 w-4" aria-hidden /> Carnet dado de baja</p>
              )}
            </>
          ) : (
            <>
              <span className="mx-auto mt-5 flex h-16 w-16 items-center justify-center rounded-full bg-pt-error/15 text-pt-error"><XCircle className="h-8 w-8" aria-hidden /></span>
              <h1 id="carnet-titulo" className="pt-titulo mt-4 text-[24px]">Carnet no válido</h1>
              <p className="mt-3 text-[14px] leading-snug text-pt-texto-2">Este carnet no existe o fue reemplazado por uno nuevo.</p>
            </>
          )}
          <a href="/cosplay/guild" className="pt-boton pt-boton--fantasma pt-boton--bloque mt-3">Conoce el Guild</a>
        </section>
      </main>
    </div>
  );
}
