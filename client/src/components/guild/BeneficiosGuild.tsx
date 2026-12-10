import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download, Gift, IdCard, MapPin, QrCode, Store, Sun, X } from "lucide-react";
import { Encabezado, Vacio } from "@/components/portal";
import { trpc } from "@/lib/trpc";
import { enLaWeb } from "@/lib/appActual";
import { descargarCarnet } from "@/lib/carnet";

/**
 * Beneficios de las marcas aliadas para los cosplayers del Guild.
 *
 * Doble verificación en el stand: la marca escanea primero el CARNET del
 * cosplayer (QR fijo con un código secreto, deja de servir si se le da de
 * baja) y luego su QR de beneficios, que cambia cada 30 segundos y lleva
 * firma. Los dos tienen que ser de la misma persona.
 */

type Beneficio = { id: number; nombre: string; logoUrl: string | null; imagenUrl: string; categoria: string | null; ubicacion: string | null; beneficio: string };

const PAPEL = "#f7f5fb", TINTA = "#0b0a10", GRIS = "#57526a";

/** El QR a pantalla completa (colores en línea: la capa vieja del modo oscuro invierte los blancos) */
function QRBeneficios({ alCerrar }: { alCerrar: () => void }) {
  const qr = trpc.cosplay.qrBeneficios.useQuery(undefined, {
    // Se pide uno nuevo justo cuando el actual cambia
    refetchInterval: q => Math.max(2_000, (q.state.data?.cambiaEn ?? 30_000) + 300),
    refetchOnWindowFocus: true,
    retry: (n, e: any) => e?.data?.code !== "FORBIDDEN" && n < 2,
  });
  const bloqueado = qr.error?.data?.code === "FORBIDDEN" ? qr.error.message : null;
  const [img, setImg] = useState("");
  const [quedan, setQuedan] = useState(30);
  useEffect(() => {
    if (!qr.data) return;
    void QRCode.toDataURL(qr.data.codigo, { width: 640, margin: 1, errorCorrectionLevel: "M" }).then(setImg).catch(() => {});
    const fin = Date.now() + qr.data.cambiaEn;
    const t = window.setInterval(() => setQuedan(Math.max(0, Math.ceil((fin - Date.now()) / 1000))), 250);
    return () => window.clearInterval(t);
  }, [qr.data?.codigo]);
  useEffect(() => {
    let candado: any = null;
    (navigator as any).wakeLock?.request?.("screen").then((c: any) => { candado = c; }).catch(() => {});
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar(); };
    window.addEventListener("keydown", esc);
    const antes = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", esc); document.body.style.overflow = antes; try { candado?.release?.(); } catch { /* */ } };
  }, [alCerrar]);

  return (
    <div className="fixed inset-0 z-[120] flex flex-col" role="dialog" aria-modal="true" aria-label="Tu QR de beneficios"
      style={{ background: PAPEL, color: TINTA, colorScheme: "light", paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="flex items-center justify-between px-4 pt-3">
        <p className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: GRIS }}><Sun className="h-4 w-4" aria-hidden /> Sube el brillo de la pantalla</p>
        <button type="button" onClick={alCerrar} className="flex h-11 w-11 items-center justify-center rounded-full" style={{ background: "rgba(11,10,16,0.07)", color: TINTA }} aria-label="Cerrar" autoFocus><X className="h-5 w-5" aria-hidden /></button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="font-pt-display text-[11px] font-bold uppercase tracking-[0.2em]" style={{ fontStretch: "125%", color: "#c20065" }}>Isekai Cosplay Guild</p>
        <p className="font-pt-display mt-1.5 text-[24px] font-extrabold leading-tight" style={{ fontStretch: "112%", color: TINTA }}>Mis beneficios</p>
        <div className="mt-6 w-full max-w-[320px] rounded-[22px] p-4" style={{ background: "#ffffff", boxShadow: "0 20px 50px -20px rgba(11,10,16,0.35), 0 0 0 1px rgba(11,10,16,0.06)" }}>
          {bloqueado ? <p className="px-2 py-10 text-[15px] font-semibold leading-snug" style={{ color: TINTA }}>{bloqueado}</p>
            : img && !qr.isFetching ? <img src={img} alt="Código QR de tus beneficios" className="block w-full" style={{ imageRendering: "pixelated" }} />
            : <div className="aspect-square animate-pulse rounded-xl motion-reduce:animate-none" style={{ background: "#ece9f3" }} />}
        </div>
        <p className="mt-5 text-[14px] font-semibold tabular-nums" style={{ color: TINTA }} aria-live="polite">{bloqueado ? "" : qr.isError ? "Sin conexión: no se pudo renovar" : `Se renueva en ${quedan} s`}</p>
        <p className="mt-2 max-w-[32ch] text-[13px] leading-snug" style={{ color: GRIS }}>Muéstraselo a la marca después de que escanee tu carnet. Cambia solo para que nadie pueda usar una captura.</p>
      </div>
    </div>
  );
}

/** El carnet: QR fijo con su código secreto. Es el primer paso en el stand */
function MiCarnet() {
  const { data, isLoading } = trpc.cosplay.miCarnet.useQuery(undefined, { staleTime: 5 * 60_000 });
  const [img, setImg] = useState("");
  useEffect(() => {
    if (data?.url) void QRCode.toDataURL(data.url, { width: 480, margin: 1, errorCorrectionLevel: "M" }).then(setImg).catch(() => {});
  }, [data?.url]);
  if (isLoading) return <div className="pt-esqueleto h-[176px] !rounded-pt-l" />;
  if (!data) return null;
  return (
    <section className="pt-tarjeta pt-hud flex flex-col gap-4 p-5 sm:flex-row sm:items-center" aria-labelledby="mi-carnet">
      <div className="mx-auto w-[148px] shrink-0 rounded-[14px] p-2.5 sm:mx-0" style={{ background: "#ffffff" }}>
        {img && data.activo ? <img src={img} alt="Código QR de tu carnet" className="block w-full" style={{ imageRendering: "pixelated" }} />
          : <div className="flex aspect-square items-center justify-center rounded-lg" style={{ background: "#ece9f3" }}><IdCard className="h-8 w-8" style={{ color: GRIS }} aria-hidden /></div>}
      </div>
      <div className="min-w-0 flex-1">
        <p className="pt-eyebrow">Mi carnet</p>
        <h2 id="mi-carnet" className="pt-titulo mt-1 text-[20px]">{data.nombre}</h2>
        {data.activo ? (
          <>
            <p className="mt-1.5 text-[13.5px] leading-snug text-pt-texto-2">En el stand, la marca escanea <strong className="text-pt-texto">primero tu carnet</strong> y <strong className="text-pt-texto">después tu QR de beneficios</strong>. Los dos tienen que ser tuyos.</p>
            <button type="button" onClick={() => void descargarCarnet(data.url, data.nombre)} className="pt-boton pt-boton--secundario pt-boton--chico mt-3"><Download aria-hidden /> Descargar para imprimir</button>
          </>
        ) : (
          <p className="mt-1.5 text-[13.5px] leading-snug text-pt-error">Tu carnet está dado de baja. Escríbenos para reactivar tu cuenta del Guild.</p>
        )}
      </div>
    </section>
  );
}

export default function BeneficiosGuild() {
  const { data = [], isLoading } = trpc.cosplay.beneficiosMarcas.useQuery(undefined, { staleTime: 60_000 });
  const lista = data as Beneficio[];
  const [mostrando, setMostrando] = useState(false);
  return (
    <div className="flex flex-col gap-5">
      <Encabezado eyebrow="Cosplay Guild" titulo="Beneficios">Lo que las marcas aliadas del Fest ofrecen a los cosplayers del Guild. Para usarlo, muestra tu carnet y tu QR de beneficios en su stand.</Encabezado>
      <MiCarnet />
      <button type="button" onClick={() => setMostrando(true)} disabled={lista.length === 0} className="pt-boton pt-boton--primario pt-boton--grande pt-boton--bloque">
        <QrCode aria-hidden /> Mostrar mi QR de beneficios
      </button>
      {isLoading ? (
        <div className="flex flex-col gap-3">{[0, 1].map(k => <div key={k} className="pt-esqueleto h-[96px] !rounded-pt-l" />)}</div>
      ) : lista.length === 0 ? (
        <Vacio icono={<Gift aria-hidden />} titulo="Todavía no hay beneficios">Cuando una marca aliada active un beneficio para el Guild, aparecerá aquí.</Vacio>
      ) : (
        <ul className="flex flex-col gap-3">
          {lista.map(b => (
            <li key={b.id} className="pt-tarjeta flex items-start gap-4 p-4 sm:p-5">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-pt border border-pt-linea bg-pt-hundido">
                {(b.logoUrl || b.imagenUrl) ? <img src={b.logoUrl || b.imagenUrl} alt="" className={`h-full w-full ${b.logoUrl ? "object-contain p-1.5" : "object-cover"}`} loading="lazy" /> : <Store className="h-5 w-5 text-pt-tenue" aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="pt-eyebrow block">{b.nombre}{b.categoria ? ` · ${b.categoria}` : ""}</span>
                <span className="mt-1.5 block text-[16px] font-semibold leading-snug text-pt-texto">{b.beneficio}</span>
                {b.ubicacion && <span className="mt-1.5 flex items-center gap-1 text-[12.5px] text-pt-tenue"><MapPin className="h-3.5 w-3.5" aria-hidden />{b.ubicacion}</span>}
                <a href={enLaWeb(`/marcas/${b.id}`)} target="_blank" rel="noopener noreferrer" className="pt-boton pt-boton--fantasma pt-boton--chico mt-1 !min-h-[34px] !px-0">Ver la marca</a>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-center text-[12.5px] text-pt-tenue">Cada beneficio se puede usar una vez por día en cada marca.</p>
      {mostrando && <QRBeneficios alCerrar={() => setMostrando(false)} />}
    </div>
  );
}
